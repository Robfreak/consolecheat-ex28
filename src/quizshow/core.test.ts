import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_KEYS, assignPad, checkKey, keyDuplicates, playerForKey, playerForPad, pollPads, type PadLike, type PadsMemory } from "./buzzers.ts";
import { hostShortcut, isFormControl, buzzerKeyAllowed } from "./input.ts";
import { DEMO_QUESTIONS, IMPORT_MAX_BYTES, exportSets, parseImport, validateSetDraft } from "./sets.ts";
import { STORE_KEY, emptyState, loadState, parseState, resetStore, saveState, serializeState } from "./storage.ts";

const pad = (index: number, id: string, down: number[] = []): PadLike => ({
  index,
  id,
  connected: true,
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })),
});

test("first poll per pad only stores state: a button held on connect or load never buzzes", () => {
  let mem: PadsMemory = {};
  let r = pollPads([pad(0, "Pad A", [0])], mem);
  assert.deepEqual(r.edges, []);
  mem = r.memory;
  r = pollPads([pad(0, "Pad A", [0])], mem); // still held
  assert.deepEqual(r.edges, []);
  mem = r.memory;
  r = pollPads([pad(0, "Pad A", [])], mem);
  mem = r.memory;
  r = pollPads([pad(0, "Pad A", [5])], mem); // fresh press of any button
  assert.deepEqual(r.edges.map((e) => e.key), ["0:Pad A"]);
  mem = r.memory;
  r = pollPads([pad(0, "Pad A", [5])], mem); // held: no repeat
  assert.deepEqual(r.edges, []);
});

test("reconnect and pad change are inert on their first poll", () => {
  let mem: PadsMemory = {};
  mem = pollPads([pad(1, "Pad B", [])], mem).memory;
  // disconnect
  let r = pollPads([null, null], mem);
  assert.deepEqual(r.edges, []);
  mem = r.memory;
  // reconnect with a held button
  r = pollPads([null, pad(1, "Pad B", [0])], mem);
  assert.deepEqual(r.edges, []);
  mem = r.memory;
  r = pollPads([null, pad(1, "Pad B", [0])], mem);
  assert.deepEqual(r.edges, []);
  mem = pollPads([null, pad(1, "Pad B", [])], r.memory).memory;
  // different pad in the same slot, button held
  r = pollPads([null, pad(1, "Pad C", [2])], mem);
  assert.deepEqual(r.edges, []);
  mem = pollPads([null, pad(1, "Pad C", [])], r.memory).memory;
  r = pollPads([null, pad(1, "Pad C", [2])], mem);
  assert.equal(r.edges.length, 1);
});

test("four pads are tracked independently and a new pad does not disturb the others", () => {
  let mem: PadsMemory = {};
  mem = pollPads([pad(0, "A"), pad(1, "B")], mem).memory;
  let r = pollPads([pad(0, "A", [0]), pad(1, "B"), pad(2, "C", [0])], mem);
  assert.deepEqual(r.edges.map((e) => e.index), [0]);
  mem = r.memory;
  r = pollPads([pad(0, "A", [0]), pad(1, "B", [1]), pad(2, "C", [0]), pad(3, "D", [3])], mem);
  assert.deepEqual(r.edges.map((e) => e.index), [1]);
  assert.equal(r.connected.length, 4);
});

test("pad assignment: one pad per player", () => {
  let map = assignPad([null, null, null, null], 0, "0:A");
  map = assignPad(map, 1, "1:B");
  assert.equal(playerForPad(map, 4, "1:B"), 1);
  map = assignPad(map, 2, "0:A");
  assert.deepEqual(map, [null, "1:B", "0:A", null]);
  assert.equal(playerForPad(map, 2, "0:A"), -1, "player 2 is not active with 2 players");
});

test("key mapping: defaults, duplicates, host keys and lookup", () => {
  assert.deepEqual([...DEFAULT_KEYS], ["a", "l", "z", "m"]);
  assert.deepEqual(keyDuplicates(["a", "l", "z", "m"]), []);
  assert.deepEqual(keyDuplicates(["a", "L", "A", "m"]), [0, 2]);
  assert.deepEqual(checkKey(["a", "l", "z", "m"], 1, "A"), { result: "duplicate", key: "a" });
  assert.deepEqual(checkKey(["a", "l", "z", "m"], 1, "Q"), { result: "ok", key: "q" });
  assert.equal(checkKey(["a", "l", "z", "m"], 1, "L").result, "ok", "own key is fine");
  for (const k of [" ", "r", "F", "Escape"]) assert.equal(checkKey(["a", "l", "z", "m"], 1, k).result, k === "Escape" ? "invalid" : "host", k);
  assert.equal(checkKey(["a", "l", "z", "m"], 1, "ArrowUp").result, "invalid");
  assert.equal(playerForKey(["a", "l", "z", "m"], 2, "A"), 0);
  assert.equal(playerForKey(["a", "l", "z", "m"], 2, "z"), -1);
  assert.equal(playerForKey(["a", "l", "z", "m"], 4, "M"), 3);
});

test("host shortcuts and guards: nothing in text fields, selects or sliders", () => {
  const body = { tagName: "BODY" };
  assert.equal(hostShortcut({ key: " " }, body), "space");
  assert.equal(hostShortcut({ key: "r" }, body), "correct");
  assert.equal(hostShortcut({ key: "F" }, body), "wrong");
  assert.equal(hostShortcut({ key: "Escape" }, body), "pause");
  assert.equal(hostShortcut({ key: " " }, { tagName: "BUTTON" }), null, "Space on a button activates the button");
  assert.equal(hostShortcut({ key: "r", repeat: true }, body), null);
  assert.equal(hostShortcut({ key: "r", ctrlKey: true }, body), null);
  for (const el of [{ tagName: "INPUT", type: "text" }, { tagName: "INPUT", type: "number" }, { tagName: "TEXTAREA" }, { tagName: "SELECT" }, { tagName: "INPUT", type: "range" }, { tagName: "DIV", isContentEditable: true }]) {
    assert.equal(isFormControl(el), true, el.tagName);
    for (const key of [" ", "r", "f", "Escape"]) assert.equal(hostShortcut({ key }, el), null, key + " in " + el.tagName);
    assert.equal(buzzerKeyAllowed({ key: "a" }, el), false);
  }
  assert.equal(isFormControl({ tagName: "INPUT", type: "checkbox" }), false);
  assert.equal(buzzerKeyAllowed({ key: "a" }, body), true);
  assert.equal(buzzerKeyAllowed({ key: "a", repeat: true }, body), false);
});

const codes = (r: ReturnType<typeof parseImport>) => (r.ok ? "ok" : r.issues.map((i) => i.path + ":" + i.code).join(","));
const wrap = (sets: unknown) => JSON.stringify({ schema: "consolecheat-quizshow-set", version: 1, sets });

test("question set import: accepted formats and round trip", () => {
  const sets = [{ name: "Eigen", questions: [{ question: "Q1?", answer: "A1" }, { question: "Q2?", answer: "B", choices: ["A", "B"] }] }];
  const r = parseImport(exportSets(sets));
  assert.ok(r.ok && r.sets.length === 1 && r.sets[0].questions.length === 2 && r.sets[0].questions[1].choices?.length === 2);
  const single = parseImport(JSON.stringify({ name: "Einzeln", questions: [{ question: "Q?", answer: "A" }] }));
  assert.ok(single.ok && single.sets[0].name === "Einzeln");
  const bare = parseImport(JSON.stringify([{ question: "Q?", answer: "A" }]));
  assert.ok(bare.ok && bare.sets[0].questions.length === 1);
  assert.ok(parseImport("\uFEFF" + exportSets(sets)).ok);
});

test("question set import: path-specific errors and limits", () => {
  assert.equal(codes(parseImport("{nope")), ":json");
  assert.equal(codes(parseImport("   ")), ":empty");
  assert.equal(codes(parseImport("42")), ":format");
  assert.equal(codes(parseImport(JSON.stringify({ schema: "consolecheat-quizshow-set", version: 2, sets: [] }))), ":format");
  assert.equal(codes(parseImport(wrap([]))), "sets:sets");
  assert.equal(codes(parseImport(wrap([{ name: "", questions: [{ question: "Q", answer: "A" }] }]))), "sets[0].name:name");
  assert.equal(codes(parseImport(wrap([{ name: "S", questions: [] }]))), "sets[0].questions:questions");
  assert.equal(codes(parseImport(wrap([{ name: "S", questions: [{ question: "Q", answer: "A" }, { question: "", answer: "A" }] }]))), "sets[0].questions[1].question:question");
  assert.equal(codes(parseImport(wrap([{ name: "S", questions: [{ question: "Q", answer: 7 }] }]))), "sets[0].questions[0].answer:answer");
  assert.equal(codes(parseImport(wrap([{ name: "S", questions: [{ question: "x".repeat(301), answer: "A" }] }]))), "sets[0].questions[0].question:question");
  assert.equal(codes(parseImport(wrap([{ name: "S", questions: [{ question: "Q", answer: "A", choices: ["B", "C"] }] }]))), "sets[0].questions[0].choices:choices");
  assert.equal(codes(parseImport(wrap([{ name: "S", questions: [{ question: "Q", answer: "A", choices: ["A"] }] }]))), "sets[0].questions[0].choices:choices");
  assert.equal(codes(parseImport(wrap([{ name: "S", questions: [{ question: "Q", answer: "A", choices: ["A", "a"] }] }]))), "sets[0].questions[0].choices:choices");
  assert.equal(codes(parseImport(JSON.stringify([{ question: "Q", answer: "A" }, { question: "Q2" }]))), "questions[1].answer:answer");
  const many = Array.from({ length: 501 }, (_, i) => ({ question: "Q" + i, answer: "A" }));
  assert.equal(codes(parseImport(JSON.stringify(many))), ":tooMany");
  assert.ok(parseImport(JSON.stringify(many.slice(0, 500))).ok);
  assert.equal(codes(parseImport("[]", IMPORT_MAX_BYTES + 1)), ":size");
  assert.equal(codes(parseImport(wrap(Array.from({ length: 21 }, (_, i) => ({ name: "S" + i, questions: [{ question: "Q", answer: "A" }] }))))), "sets:tooManySets");
  // atomic: one bad question among good ones -> nothing imported
  const mixed = parseImport(wrap([{ name: "Gut", questions: [{ question: "Q", answer: "A" }] }, { name: "Schlecht", questions: [{ question: "Q", answer: "" }] }]));
  assert.equal(mixed.ok, false);
});

test("demo set: about 10 own example questions, valid in DE and EN", () => {
  for (const lang of ["de", "en"] as const) {
    assert.equal(DEMO_QUESTIONS[lang].length, 10);
    assert.deepEqual(validateSetDraft("Demo", DEMO_QUESTIONS[lang]), []);
  }
});

function memStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

test("storage: save and load round trip under consolecheat-quizshow-v1", () => {
  const s = memStorage();
  assert.equal(STORE_KEY, "consolecheat-quizshow-v1");
  assert.equal(loadState(s).status, "empty");
  const st = emptyState();
  st.sets = [{ id: "s1", name: "Meins", questions: [{ question: "Q?", answer: "A" }] }];
  st.activeSet = "s1";
  st.playerCount = 3;
  st.players[0].name = "Rot";
  st.players[1].key = "q";
  st.settings.answerSeconds = 20;
  assert.ok(saveState(s, st));
  const back = loadState(s);
  assert.equal(back.status, "ok");
  assert.deepEqual(back.state.sets, st.sets);
  assert.equal(back.state.activeSet, "s1");
  assert.equal(back.state.playerCount, 3);
  assert.equal(back.state.players[0].name, "Rot");
  assert.equal(back.state.players[1].key, "q");
  assert.equal(back.state.settings.answerSeconds, 20);
});

test("storage: corrupt data or another version falls back to defaults; bad sets are dropped", () => {
  assert.equal(loadState(memStorage({ [STORE_KEY]: "{oops" })).status, "corrupt");
  assert.equal(loadState(memStorage({ [STORE_KEY]: JSON.stringify({ schema: "consolecheat-quizshow", version: 9 }) })).status, "corrupt");
  assert.equal(loadState(memStorage({ [STORE_KEY]: JSON.stringify({ schema: "other", version: 1 }) })).status, "corrupt");
  assert.deepEqual(loadState(memStorage({ [STORE_KEY]: "null" })).state, emptyState());
  assert.equal(loadState(null).status, "blocked");
  const odd = parseState(JSON.stringify({ schema: "consolecheat-quizshow", version: 1, sets: [{ id: "a", name: "Ok", questions: [{ question: "Q", answer: "A" }, { question: "" }] }, { name: 5 }, "x"], players: [{ key: "a" }, { key: "a" }], playerCount: 9, activeSet: "missing" }));
  assert.ok(odd);
  assert.equal(odd?.sets.length, 1);
  assert.equal(odd?.sets[0].questions.length, 1);
  assert.deepEqual(odd?.players.map((p) => p.key), ["a", "l", "z", "m"], "duplicate keys fall back to defaults");
  assert.equal(odd?.playerCount, 4);
  assert.equal(odd?.activeSet, "demo");
  const many = parseState(JSON.stringify({ schema: "consolecheat-quizshow", version: 1, sets: Array.from({ length: 30 }, (_, i) => ({ id: "s" + i, name: "S" + i, questions: [{ question: "Q", answer: "A" }] })) }));
  assert.equal(many?.sets.length, 20);
  assert.match(serializeState(emptyState()), /"schema":"consolecheat-quizshow","version":1/);
});

test("reset removes only consolecheat-quizshow-v1", () => {
  const s = memStorage({ [STORE_KEY]: "{}", "consolecheat-lang": "en", "consolecheat-theme": "light", "consolecheat-rumble-v1": "x" });
  assert.ok(resetStore(s));
  assert.deepEqual([...s.m.keys()].sort(), ["consolecheat-lang", "consolecheat-rumble-v1", "consolecheat-theme"]);
});
