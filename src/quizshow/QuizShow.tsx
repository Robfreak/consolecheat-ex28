import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_NAME_MAX,
  answerRemaining,
  arm,
  cleanPlayerName,
  endGame,
  judgeCorrect,
  judgeWrong,
  lockRemaining,
  nextQuestion,
  ranking,
  readingRemaining,
  resolveBuzzes,
  reveal,
  sanitizeSettings,
  startGame,
  tick,
  togglePause,
  type Buzz,
  type Game,
  type Settings,
} from "./model.ts";
import {
  DEFAULT_KEYS,
  assignPad,
  checkKey,
  keyDuplicates,
  playerForKey,
  playerForPad,
  pollPads,
  type PadLike,
  type PadMap,
  type PadsMemory,
} from "./buzzers.ts";
import { buzzerKeyAllowed, hostShortcut, isFormControl } from "./input.ts";
import { fill, formatSeconds, keyName, type Copy, type Lang } from "./messages.ts";
import {
  DEMO_QUESTIONS,
  DEMO_SET_ID,
  IMPORT_MAX_BYTES,
  MAX_SETS,
  exportSets,
  parseImport,
  validateSetDraft,
  type Issue,
  type Question,
  type QuestionSet,
} from "./sets.ts";
import { STORE_KEY, loadState, newId, saveState, type LoadStatus, type StorageLike, type StoreState, type StoredPlayer } from "./storage.ts";
import { playCue, unlockAudio, type Cue } from "./sound.ts";

type AnyPad = PadLike;

function localStore(): StorageLike | null {
  try {
    localStorage.getItem("consolecheat-theme");
    return localStorage;
  } catch {
    return null;
  }
}

function readPads(): (AnyPad | null)[] {
  try {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return [];
    return Array.from(navigator.getGamepads() ?? []) as unknown as (AnyPad | null)[];
  } catch {
    return [];
  }
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function padIndexOf(key: string): string {
  return key.split(":")[0];
}
function padIdOf(key: string): string {
  return key.slice(key.indexOf(":") + 1);
}

type Draft = { id: string | null; name: string; questions: { question: string; answer: string; choices: string }[] };

type View = "setup" | "game" | "editor" | "import";

const HOST_PAD_BUTTONS: Record<number, "space" | "correct" | "wrong" | "pause"> = { 0: "space", 1: "correct", 2: "wrong", 3: "pause" };

export function QuizShow({ text, lang, generation }: { text: Copy; lang: Lang; generation: number }) {
  const store = useMemo(localStore, []);
  const initial = useMemo(() => loadState(store), [store]);
  const [data, setData] = useState<StoreState>(initial.state);
  const [status, setStatus] = useState<LoadStatus>(initial.status);
  const [view, setView] = useState<View>("setup");
  const [pads, setPads] = useState<PadMap>([null, null, null, null]);
  const [hostPad, setHostPad] = useState<string | null>(null);
  const [assigning, setAssigning] = useState<number | "host" | null>(null);
  const [connected, setConnected] = useState<{ index: number; key: string; id: string }[]>([]);
  const [keyCapture, setKeyCapture] = useState<number | null>(null);
  const [keyError, setKeyError] = useState<{ player: number; msg: string } | null>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [now, setNow] = useState(() => performance.now());
  const [announce, setAnnounce] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftIssues, setDraftIssues] = useState<Issue[]>([]);
  const [importText, setImportText] = useState("");
  const [importIssues, setImportIssues] = useState<Issue[]>([]);
  const [importMsg, setImportMsg] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [gameQuestions, setGameQuestions] = useState<Question[]>([]);

  const gameRef = useRef<Game | null>(null);
  gameRef.current = game;
  const viewRef = useRef(view);
  viewRef.current = view;
  const padsRef = useRef(pads);
  padsRef.current = pads;
  const hostPadRef = useRef(hostPad);
  hostPadRef.current = hostPad;
  const assigningRef = useRef(assigning);
  assigningRef.current = assigning;
  const dataRef = useRef(data);
  dataRef.current = data;
  const keyCaptureRef = useRef(keyCapture);
  keyCaptureRef.current = keyCapture;
  const memoryRef = useRef<PadsMemory>({});
  const pendingRef = useRef<Buzz[]>([]);
  const seqRef = useRef(0);
  const questionsRef = useRef<Question[]>([]);
  questionsRef.current = gameQuestions;
  const textRef = useRef(text);
  textRef.current = text;

  // Reset from Datenschutz: reload state.
  const firstGen = useRef(generation);
  useEffect(() => {
    if (generation === firstGen.current) return;
    firstGen.current = generation;
    const loaded = loadState(store);
    setData(loaded.state);
    setStatus(loaded.status);
    setGame(null);
    setView("setup");
  }, [generation, store]);

  // Persist.
  const loadedOnce = useRef(false);
  useEffect(() => {
    if (!loadedOnce.current) {
      loadedOnce.current = true;
      return;
    }
    saveState(store, data);
  }, [data, store]);

  const count = data.playerCount;
  const keys = data.players.map((p) => p.key);
  const nameOf = useCallback(
    (i: number) => dataRef.current.players[i]?.name || fill(textRef.current.playerDefault, { n: i + 1 }),
    [],
  );

  const say = useCallback((msg: string) => setAnnounce(msg), []);

  const cue = useCallback((c: Cue) => playCue(c, dataRef.current.settings.sound), []);

  const applyGame = useCallback((next: Game | null) => {
    gameRef.current = next;
    setGame(next);
  }, []);

  const scoreList = useCallback(
    (g: Game) => g.scores.map((s, i) => nameOf(i) + " " + s).join(", "),
    [nameOf],
  );

  const announceEnd = useCallback(
    (g: Game) => {
      const rows = ranking(g.scores).map((r) => r.rank + ". " + g.players[r.player].name + " " + r.score);
      say(fill(textRef.current.announceEnd, { list: rows.join(", ") }));
      cue("end");
    },
    [say, cue, nameOf],
  );

  const afterWrong = useCallback(
    (before: Game, after: Game, timeout: boolean) => {
      const p = before.buzzed ?? 0;
      const t = textRef.current;
      const d = -before.settings.penaltyWrong;
      const prefix = timeout ? fill(t.announceTimeout, { name: nameOf(p) }) + " " : "";
      const msg = fill(after.phase === "revealed" ? t.announceWrongEnd : t.announceWrong, { name: nameOf(p), d });
      const q = questionsRef.current[after.order[after.index]];
      say(prefix + msg + (after.phase === "revealed" && q ? " " + fill(t.announceRevealed, { answer: q.answer }) : ""));
      cue(timeout ? "timeout" : "wrong");
    },
    [say, cue, nameOf],
  );

  // ---- actions ------------------------------------------------------------
  const doSpace = useCallback(() => {
    const g = gameRef.current;
    const t = performance.now();
    if (viewRef.current !== "game" || !g || g.paused) return;
    if (g.phase === "reading") {
      applyGame(arm(g, t));
      say(textRef.current.announceArmed);
      cue("armed");
    } else if (g.phase === "revealed") {
      const n = nextQuestion(g, t);
      applyGame(n);
      if (n.phase === "finished") announceEnd(n);
      else {
        const q = questionsRef.current[n.order[n.index]];
        say(fill(textRef.current.announceQuestion, { i: n.index + 1, question: q?.question ?? "" }) + (n.phase === "armed" ? " " + textRef.current.announceArmed : ""));
      }
    }
  }, [applyGame, say, cue, announceEnd]);

  const doCorrect = useCallback(() => {
    const g = gameRef.current;
    if (viewRef.current !== "game" || !g || g.paused || g.phase !== "answering" || g.buzzed === null) return;
    const n = judgeCorrect(g, performance.now());
    applyGame(n);
    const p = g.buzzed;
    const q = questionsRef.current[n.order[n.index]];
    say(
      fill(textRef.current.announceCorrect, { name: nameOf(p), p: g.settings.pointsCorrect, score: scoreList(n) }) +
        (q ? " " + fill(textRef.current.announceRevealed, { answer: q.answer }) : ""),
    );
    cue("correct");
  }, [applyGame, say, cue, nameOf, scoreList]);

  const doWrong = useCallback(() => {
    const g = gameRef.current;
    if (viewRef.current !== "game" || !g || g.paused || g.phase !== "answering") return;
    const n = judgeWrong(g, performance.now());
    applyGame(n);
    afterWrong(g, n, false);
  }, [applyGame, afterWrong]);

  const doPause = useCallback(() => {
    const g = gameRef.current;
    if (viewRef.current !== "game" || !g) return;
    const n = togglePause(g, performance.now());
    if (n === g) return;
    applyGame(n);
    say(n.paused ? textRef.current.announcePaused : textRef.current.announceResumed);
  }, [applyGame, say]);

  const doReveal = useCallback(() => {
    const g = gameRef.current;
    if (!g || g.phase === "revealed" || g.phase === "finished") return;
    const n = reveal(g);
    applyGame(n);
    const q = questionsRef.current[n.order[n.index]];
    if (q) say(fill(textRef.current.announceRevealed, { answer: q.answer }));
  }, [applyGame, say]);

  const actionsRef = useRef({ doSpace, doCorrect, doWrong, doPause });
  actionsRef.current = { doSpace, doCorrect, doWrong, doPause };

  const flushBuzzes = useCallback(
    (t: number) => {
      const list = pendingRef.current;
      pendingRef.current = [];
      const g = gameRef.current;
      if (!list.length || !g || viewRef.current !== "game") return;
      const r = resolveBuzzes(g, list, t);
      if (r.game === g) return;
      applyGame(r.game);
      const parts: string[] = [];
      for (const p of r.falseStarts) parts.push(fill(textRef.current.announceFalseStart, { name: nameOf(p) }));
      if (r.winner !== null) parts.push(fill(textRef.current.announceBuzz, { name: nameOf(r.winner) }));
      if (parts.length) say(parts.join(" "));
      if (r.falseStarts.length) cue("falseStart");
      else if (r.winner !== null) cue("buzz");
    },
    [applyGame, say, cue, nameOf],
  );

  // ---- keyboard -----------------------------------------------------------
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      unlockAudio();
      const target = event.target as HTMLElement | null;
      // Key capture for buzzer mapping.
      if (keyCaptureRef.current !== null) {
        if (event.key === "Escape") {
          setKeyCapture(null);
          event.preventDefault();
          return;
        }
        if (event.key === "Tab") {
          setKeyCapture(null);
          return;
        }
        event.preventDefault();
        const i = keyCaptureRef.current;
        const d = dataRef.current;
        const res = checkKey(d.players.map((p) => p.key), i, event.key);
        if (res.result !== "ok" || !res.key) {
          const msg = res.result === "duplicate" ? textRef.current.keyDuplicate : res.result === "host" ? textRef.current.keyHost : textRef.current.keyInvalid;
          setKeyError({ player: i, msg });
          return;
        }
        const key = res.key;
        setData({ ...d, players: d.players.map((p, j) => (j === i ? { ...p, key } : p)) });
        setKeyError(null);
        setKeyCapture(null);
        setNotice(fill(textRef.current.keyChanged, { name: nameOf(i), key: keyName(key, textRef.current) }));
        return;
      }
      if (assigningRef.current !== null && event.key === "Escape") {
        setAssigning(null);
        return;
      }
      const d = dataRef.current;
      // Player buzzers.
      if (event.key.length === 1 && buzzerKeyAllowed(event, target)) {
        const p = playerForKey(d.players.map((x) => x.key), d.playerCount, event.key);
        if (p >= 0) {
          if (viewRef.current === "game") {
            pendingRef.current.push({ player: p, t: event.timeStamp || performance.now(), seq: seqRef.current++ });
          }
          return;
        }
      }
      const sc = hostShortcut(event, target);
      if (!sc) return;
      if (viewRef.current !== "game") return;
      event.preventDefault();
      const a = actionsRef.current;
      if (sc === "space") a.doSpace();
      else if (sc === "correct") a.doCorrect();
      else if (sc === "wrong") a.doWrong();
      else if (sc === "pause") a.doPause();
    };
    const unlock = () => unlockAudio();
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", unlock);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", unlock);
    };
  }, [nameOf]);

  // ---- gamepad polling + clock -------------------------------------------
  useEffect(() => {
    let raf = 0;
    let lastSig = "";
    const loop = () => {
      const t = performance.now();
      const polled = pollPads(readPads(), memoryRef.current);
      memoryRef.current = polled.memory;
      const sig = polled.connected.map((c) => c.key).join("|");
      if (sig !== lastSig) {
        lastSig = sig;
        setConnected(polled.connected);
      }
      const active = document.activeElement as HTMLElement | null;
      const inControl = isFormControl(active);
      for (const edge of polled.edges) {
        const target = assigningRef.current;
        if (target !== null) {
          if (target === "host") {
            setHostPad(edge.key);
            setPads((m) => m.map((k) => (k === edge.key ? null : k)));
          } else {
            setPads((m) => assignPad(m, target, edge.key));
            setHostPad((h) => (h === edge.key ? null : h));
          }
          setAssigning(null);
          continue;
        }
        if (inControl) continue;
        const hp = hostPadRef.current;
        const d = dataRef.current;
        if (hp && edge.key === hp) {
          // Host pad: any of its buttons acts by index; find which button rose is not needed for "any".
          const pad = readPads().find((p) => p && (p.index ?? 0) + ":" + (p.id ?? "") === hp);
          const idx = pad ? pad.buttons.findIndex((b) => b && (b.pressed || (b.value ?? 0) > 0.5)) : -1;
          const act = HOST_PAD_BUTTONS[idx];
          if (viewRef.current === "game" && act) {
            const a = actionsRef.current;
            if (act === "space") a.doSpace();
            else if (act === "correct") a.doCorrect();
            else if (act === "wrong") a.doWrong();
            else a.doPause();
          }
          continue;
        }
        const p = playerForPad(padsRef.current, d.playerCount, edge.key);
        if (p >= 0 && viewRef.current === "game") pendingRef.current.push({ player: p, t, seq: seqRef.current++ });
      }
      // End the reading delay first, so a reading delay that ended before this frame arms the buzzers
      // at its exact end time before the queued buzzes are resolved. resolveBuzzes then
      // compares each buzz timestamp with armedAt: at or after it is valid, before it is a false start.
      const before = gameRef.current;
      if (before && viewRef.current === "game" && before.phase === "reading") {
        const r = tick(before, t);
        if (r.game !== before) {
          applyGame(r.game);
          if (r.events.includes("armed")) {
            say(textRef.current.announceArmed);
            cue("armed");
          }
        }
      }
      flushBuzzes(t);
      const g = gameRef.current;
      if (g && viewRef.current === "game") {
        const r = tick(g, t);
        if (r.game !== g) {
          applyGame(r.game);
          if (r.events.includes("timeout")) afterWrong(g, r.game, true);
          else if (r.events.includes("armed")) {
            say(textRef.current.announceArmed);
            cue("armed");
          }
        }
        setNow(t);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [flushBuzzes, applyGame, afterWrong, say, cue]);

  // ---- sets ---------------------------------------------------------------
  const demoSet: QuestionSet = { id: DEMO_SET_ID, name: text.demoName, questions: DEMO_QUESTIONS[lang], demo: true };
  const allSets = [demoSet, ...data.sets];
  const activeSet = allSets.find((s) => s.id === data.activeSet) ?? demoSet;

  function updateSettings(patch: Partial<Settings>) {
    setData((d) => ({ ...d, settings: sanitizeSettings({ ...d.settings, ...patch }) }));
  }

  function updatePlayer(i: number, patch: Partial<StoredPlayer>) {
    setData((d) => ({ ...d, players: d.players.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));
  }

  const dupKeys = keyDuplicates(keys.slice(0, count));

  function start() {
    if (dupKeys.length) return;
    unlockAudio();
    const players = data.players.slice(0, count).map((p, i) => ({ name: p.name || fill(text.playerDefault, { n: i + 1 }), color: p.color }));
    setGameQuestions(activeSet.questions);
    const g = startGame(players, activeSet.questions.length, data.settings, performance.now(), Math.floor(Math.random() * 1e9));
    applyGame(g);
    setView("game");
    setConfirmEnd(false);
    pendingRef.current = [];
    const q = activeSet.questions[g.order[0]];
    say(fill(text.announceQuestion, { i: 1, question: q?.question ?? "" }) + (g.phase === "armed" ? " " + text.announceArmed : ""));
  }

  function openEditor(set: QuestionSet | null) {
    setDraftIssues([]);
    setDraft(
      set
        ? { id: set.id, name: set.name, questions: set.questions.map((q) => ({ question: q.question, answer: q.answer, choices: (q.choices ?? []).join(" | ") })) }
        : { id: null, name: "", questions: [{ question: "", answer: "", choices: "" }] },
    );
    setView("editor");
  }

  function draftToQuestions(d: Draft): Question[] {
    return d.questions.map((q) => {
      const choices = q.choices.split("|").map((c) => c.trim()).filter(Boolean);
      return choices.length ? { question: q.question, answer: q.answer, choices } : { question: q.question, answer: q.answer };
    });
  }

  function saveDraft() {
    if (!draft) return;
    const questions = draftToQuestions(draft);
    const issues = validateSetDraft(draft.name, questions);
    if (!draft.id && data.sets.length >= MAX_SETS) {
      setNotice(fill(text.setsFull, { n: MAX_SETS }));
      return;
    }
    if (issues.length) {
      setDraftIssues(issues);
      return;
    }
    const clean = parseImport(JSON.stringify({ name: draft.name, questions }));
    if (!clean.ok) {
      setDraftIssues(clean.issues);
      return;
    }
    const s = clean.sets[0];
    const id = draft.id ?? newId();
    setData((d) => ({
      ...d,
      sets: draft.id ? d.sets.map((x) => (x.id === draft.id ? { ...x, name: s.name, questions: s.questions } : x)) : [...d.sets, { id, name: s.name, questions: s.questions }],
      activeSet: id,
    }));
    setNotice(fill(text.setSaved, { name: s.name }));
    setDraft(null);
    setView("setup");
  }

  function runImport(raw: string, size?: number) {
    const r = parseImport(raw, size);
    if (!r.ok) {
      setImportIssues(r.issues);
      setImportMsg("");
      return;
    }
    if (data.sets.length + r.sets.length > MAX_SETS) {
      setImportIssues([]);
      setImportMsg(fill(text.setsFull, { n: MAX_SETS }));
      return;
    }
    const added = r.sets.map((s) => ({ id: newId(), name: s.name, questions: s.questions }));
    setData((d) => ({ ...d, sets: [...d.sets, ...added], activeSet: added[0].id }));
    setImportIssues([]);
    setImportMsg(fill(text.importOk, { s: added.length, q: added.reduce((n, s) => n + s.questions.length, 0) }));
    setImportText("");
  }

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > IMPORT_MAX_BYTES) {
      setImportIssues([{ path: "", code: "size" }]);
      setImportMsg("");
      return;
    }
    try {
      runImport(await file.text(), file.size);
    } catch {
      setImportIssues([]);
      setImportMsg(text.importReadError);
    }
  }

  function issueText(i: Issue): string {
    const msg = text.issues[i.code];
    return i.path ? fill(text.issueAt, { path: i.path, msg }) : msg;
  }

  const disconnectedPlayers = game
    ? pads.slice(0, count).map((k, i) => (k && !connected.some((c) => c.key === k) ? i : -1)).filter((i) => i >= 0)
    : [];

  // ---- render -------------------------------------------------------------
  const section = "panel rounded-xl px-4 py-4 sm:px-5";
  const h2 = "font-display text-xl font-semibold tracking-tight";

  const scoreboard = (g: Game | null) => (
    <section className={section + " qs-score"} aria-labelledby="qs-score-heading" data-testid="scoreboard">
      <h2 id="qs-score-heading" className={h2}>
        {text.scoreboard}
      </h2>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {data.players.slice(0, count).map((p, i) => {
          const st = g?.states[i];
          const locked = g && st ? lockRemaining(g, i, now) : 0;
          let state = text.statusReady;
          let cls = "";
          if (g && st) {
            if (g.buzzed === i) {
              state = text.statusBuzzed;
              cls = "is-buzzed";
            } else if (st.out && st.falseStart) {
              state = text.statusFalseStartQuestion;
              cls = "is-locked";
            } else if (st.out) {
              state = text.statusOut;
              cls = "is-locked";
            } else if (locked > 0) {
              state = fill(text.statusFalseStart, { s: formatSeconds(locked) });
              cls = "is-locked";
            }
          }
          const padKey = pads[i];
          const gone = !!padKey && !connected.some((c) => c.key === padKey);
          return (
            <li
              key={i}
              data-testid={"score-" + i}
              data-state={cls || "ready"}
              className={"qs-player rounded-lg border border-line px-3 py-2 " + cls}
              style={{ borderTopColor: p.color, borderTopWidth: 6 }}
            >
              <p className="truncate font-semibold">{p.name || fill(text.playerDefault, { n: i + 1 })}</p>
              <p className="qs-points font-display text-3xl font-semibold tabular-nums" data-testid={"points-" + i}>
                {g ? g.scores[i] : 0}
              </p>
              <p className="text-sm text-muted">
                {text.buzzerOf}: {keyName(p.key, text)}
                {padKey ? " · " + fill(text.padLabel, { n: Number(padIndexOf(padKey)) + 1 }) : ""}
              </p>
              {g ? (
                <p className="text-sm font-medium" data-testid={"pstate-" + i}>
                  {state}
                </p>
              ) : null}
              {gone ? <p className="text-sm text-warn">{text.statusDisconnected}</p> : null}
            </li>
          );
        })}
      </ul>
      {disconnectedPlayers.length ? (
        <div className="notice-warn mt-3 rounded-lg px-3 py-2 text-sm" role="status" data-testid="disconnect-notice">
          {disconnectedPlayers.map((i) => (
            <p key={i}>{fill(text.padDisconnected, { name: nameOf(i) })}</p>
          ))}
          <button
            type="button"
            className="btn btn-ghost mt-2"
            onClick={() => {
              applyGame(null);
              setView("setup");
            }}
          >
            {text.backToSetup}
          </button>
        </div>
      ) : null}
    </section>
  );

  if (view === "game" && game) {
    const g = game;
    const q = gameQuestions[g.order[g.index]];
    const remaining = answerRemaining(g, now);
    const reading = readingRemaining(g, now);
    let phaseText = "";
    if (g.paused) phaseText = text.phasePaused;
    else if (g.phase === "reading") phaseText = reading !== null && g.settings.readingDelay > 0 ? fill(text.phaseReading, { s: formatSeconds(reading) }) : text.phaseReadingManual;
    else if (g.phase === "armed") phaseText = text.phaseArmed;
    else if (g.phase === "answering") phaseText = fill(text.phaseAnswering, { name: nameOf(g.buzzed ?? 0) });
    else if (g.phase === "revealed") phaseText = text.phaseRevealed;
    else phaseText = text.phaseFinished;

    if (g.phase === "finished") {
      const rows = ranking(g.scores);
      return (
        <div className="flex flex-col gap-4" data-testid="quizshow" data-phase="finished">
          <section className={section} aria-labelledby="qs-final">
            <h2 id="qs-final" className="font-display text-3xl font-semibold tracking-tight">
              {text.phaseFinished}
            </h2>
            <ol className="mt-4 flex flex-col gap-2" data-testid="ranking">
              {rows.map((r) => (
                <li key={r.player} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2" style={{ borderLeftColor: g.players[r.player].color, borderLeftWidth: 8 }} data-testid={"rank-" + r.player}>
                  <span className="font-display text-2xl font-semibold tabular-nums">
                    {r.rank}.<span className="sr-only"> {text.rank}</span>
                  </span>
                  <span className="flex-1 truncate text-lg font-semibold">{g.players[r.player].name}</span>
                  {rows.filter((x) => x.rank === r.rank).length > 1 ? <span className="text-sm text-muted">{text.tieNote}</span> : null}
                  <span className="font-display text-2xl font-semibold tabular-nums">{r.score}</span>
                </li>
              ))}
            </ol>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary" onClick={start} data-testid="again">
                {text.playAgain}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  applyGame(null);
                  setView("setup");
                }}
                data-testid="back-setup"
              >
                {text.backToSetup}
              </button>
            </div>
          </section>
          <p className="sr-only" aria-live="polite" data-testid="live">
            {announce}
          </p>
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-4" data-testid="quizshow" data-phase={g.paused ? "paused" : g.phase}>
        {scoreboard(g)}
        <section className={section + " qs-stage"} aria-labelledby="qs-round">
          <p id="qs-round" className="text-sm font-semibold uppercase text-steel eyebrow" data-testid="round">
            {fill(text.round, { i: g.index + 1, n: g.order.length })}
          </p>
          <p
            className={"qs-phase mt-2 inline-block rounded-lg px-3 py-1 text-lg font-semibold " + (g.phase === "armed" && !g.paused ? "is-armed" : "")}
            data-testid="phase"
          >
            {phaseText}
          </p>
          <p className="qs-question mt-4 font-display font-semibold" data-testid="question">
            {q?.question}
          </p>
          {q?.choices ? (
            <ul className="mt-4 grid gap-2 sm:grid-cols-2" data-testid="choices">
              {q.choices.map((c, i) => (
                <li key={i} className="rounded-lg border border-line px-3 py-2 text-lg">
                  <span className="font-semibold">{String.fromCharCode(65 + i)}:</span> {c}
                </li>
              ))}
            </ul>
          ) : null}
          {remaining !== null ? (
            <div className="mt-4" data-testid="timer">
              <p className="text-sm text-muted">{text.timeLeft}</p>
              <p className="font-display text-4xl font-semibold tabular-nums" data-testid="timer-value">
                {formatSeconds(remaining)}
              </p>
              <div className="mt-1 h-3 w-full overflow-hidden rounded-full bg-raised" aria-hidden="true">
                <div className="qs-bar h-full" style={{ width: Math.max(0, Math.min(100, (remaining / (g.settings.answerSeconds * 1000)) * 100)) + "%" }} />
              </div>
            </div>
          ) : null}
          {g.phase === "revealed" && q ? (
            <p className="mt-4 rounded-lg border border-line px-3 py-3 text-2xl font-semibold" data-testid="answer">
              {text.answer}: {q.answer}
            </p>
          ) : null}
          {g.log.length ? (
            <ul className="mt-3 text-sm text-muted" data-testid="log">
              {g.log.map((l, i) => (
                <li key={i}>
                  {nameOf(l.player)}: {l.result === "correct" ? text.correctBtn.replace(/ \(R\)/, "") : l.result === "timeout" ? fill(text.announceTimeout, { name: "" }).trim() : text.wrongBtn.replace(/ \(F\)/, "")}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="mt-5 flex flex-wrap gap-2" data-testid="host-controls">
            {g.phase === "reading" && !g.paused ? (
              <button type="button" className="btn btn-primary" onClick={doSpace} data-testid="arm">
                {text.armBtn}
              </button>
            ) : null}
            {g.phase === "answering" && !g.paused ? (
              <>
                <button type="button" className="btn btn-primary" onClick={doCorrect} data-testid="correct">
                  {text.correctBtn}
                </button>
                <button type="button" className="btn btn-bad" onClick={doWrong} data-testid="wrong">
                  {text.wrongBtn}
                </button>
              </>
            ) : null}
            {(g.phase === "reading" || g.phase === "armed") && !g.paused ? (
              <button type="button" className="btn btn-ghost" onClick={doReveal} data-testid="reveal">
                {text.revealBtn}
              </button>
            ) : null}
            {g.phase === "revealed" ? (
              <button type="button" className="btn btn-primary" onClick={doSpace} data-testid="next">
                {g.index + 1 >= g.order.length ? text.showResultBtn : text.nextBtn}
              </button>
            ) : null}
            {g.phase !== "revealed" ? (
              <button type="button" className="btn btn-ghost" onClick={doPause} data-testid="pause">
                {g.paused ? text.resumeBtn : text.pauseBtn}
              </button>
            ) : null}
            {confirmEnd ? (
              <span className="flex flex-wrap items-center gap-2">
                <span>{text.endAsk}</span>
                <button
                  type="button"
                  className="btn btn-bad"
                  onClick={() => {
                    const n = endGame(g);
                    applyGame(n);
                    setConfirmEnd(false);
                    announceEnd(n);
                  }}
                >
                  {text.yes}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmEnd(false)}>
                  {text.no}
                </button>
              </span>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmEnd(true)} data-testid="end">
                {text.endBtn}
              </button>
            )}
          </div>
        </section>
        <p className="sr-only" aria-live="polite" data-testid="live">
          {announce}
        </p>
      </div>
    );
  }

  if (view === "editor" && draft) {
    const upd = (i: number, patch: Partial<Draft["questions"][number]>) =>
      setDraft({ ...draft, questions: draft.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
    const move = (i: number, d: number) => {
      const j = i + d;
      if (j < 0 || j >= draft.questions.length) return;
      const qs = draft.questions.slice();
      [qs[i], qs[j]] = [qs[j], qs[i]];
      setDraft({ ...draft, questions: qs });
    };
    return (
      <section className={section} aria-labelledby="qs-editor" data-testid="editor">
        <h2 id="qs-editor" className={h2}>
          {text.editorHeading}
        </h2>
        <label className="mt-3 block text-sm font-medium" htmlFor="qs-setname">
          {text.setName}
        </label>
        <input id="qs-setname" className="field mt-1 w-full" maxLength={60} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} data-testid="set-name" />
        <ol className="mt-4 flex flex-col gap-4">
          {draft.questions.map((q, i) => (
            <li key={i} className="rounded-lg border border-line px-3 py-3" data-testid={"draft-q-" + i}>
              <p className="font-semibold">{fill(text.questionN, { n: i + 1 })}</p>
              <label className="mt-2 block text-sm" htmlFor={"dq-" + i}>
                {text.questionText}
              </label>
              <textarea id={"dq-" + i} className="field mt-1 w-full" rows={2} value={q.question} onChange={(e) => upd(i, { question: e.target.value })} data-testid={"draft-question-" + i} />
              <label className="mt-2 block text-sm" htmlFor={"da-" + i}>
                {text.answerText}
              </label>
              <input id={"da-" + i} className="field mt-1 w-full" value={q.answer} onChange={(e) => upd(i, { answer: e.target.value })} data-testid={"draft-answer-" + i} />
              <label className="mt-2 block text-sm" htmlFor={"dc-" + i}>
                {text.choicesText}
              </label>
              <input id={"dc-" + i} className="field mt-1 w-full" value={q.choices} onChange={(e) => upd(i, { choices: e.target.value })} data-testid={"draft-choices-" + i} />
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className="btn btn-ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label={text.moveUp + ": " + fill(text.questionN, { n: i + 1 })}>
                  ↑
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => move(i, 1)} disabled={i === draft.questions.length - 1} aria-label={text.moveDown + ": " + fill(text.questionN, { n: i + 1 })}>
                  ↓
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={draft.questions.length <= 1}
                  onClick={() => setDraft({ ...draft, questions: draft.questions.filter((_, j) => j !== i) })}
                >
                  {text.removeQuestion}
                </button>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={draft.questions.length >= 500}
            onClick={() => setDraft({ ...draft, questions: [...draft.questions, { question: "", answer: "", choices: "" }] })}
            data-testid="add-question"
          >
            {text.addQuestion}
          </button>
          <button type="button" className="btn btn-primary" onClick={saveDraft} data-testid="save-set">
            {text.saveSet}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setDraft(null);
              setView("setup");
            }}
          >
            {text.cancel}
          </button>
        </div>
        {draftIssues.length ? (
          <ul className="notice-bad mt-3 rounded-lg px-3 py-2 text-sm" role="alert" data-testid="draft-issues">
            {draftIssues.map((x, i) => (
              <li key={i}>{issueText(x)}</li>
            ))}
          </ul>
        ) : null}
      </section>
    );
  }

  if (view === "import") {
    return (
      <section className={section} aria-labelledby="qs-import" data-testid="import">
        <h2 id="qs-import" className={h2}>
          {text.importHeading}
        </h2>
        <p className="mt-2 break-words text-sm text-muted">{text.importHint}</p>
        <label className="mt-3 block text-sm font-medium" htmlFor="qs-file">
          {text.importFile}
        </label>
        <input id="qs-file" type="file" accept="application/json,.json" className="mt-1 block max-w-full text-sm" onChange={onFile} data-testid="import-file" />
        <label className="mt-3 block text-sm font-medium" htmlFor="qs-paste">
          {text.importPaste}
        </label>
        <textarea id="qs-paste" className="field mt-1 w-full font-mono text-sm" rows={6} value={importText} onChange={(e) => setImportText(e.target.value)} data-testid="import-paste" />
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" onClick={() => runImport(importText)} data-testid="import-run">
            {text.importRun}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setView("setup")}>
            {text.close}
          </button>
        </div>
        {importIssues.length ? (
          <div className="notice-bad mt-3 rounded-lg px-3 py-2 text-sm" role="alert">
            <p>{text.importFailed}</p>
            <ul className="mt-1 list-disc pl-5" data-testid="import-issues">
              {importIssues.map((x, i) => (
                <li key={i}>{issueText(x)}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {importMsg ? (
          <p className="notice-ok mt-3 rounded-lg px-3 py-2 text-sm" role="status" data-testid="import-msg">
            {importMsg}
          </p>
        ) : null}
      </section>
    );
  }

  // setup
  const padList = connected.map((c) => fill(text.padLabel, { n: c.index + 1 }) + (c.id ? " (" + c.id + ")" : "")).join(", ");
  return (
    <div className="flex flex-col gap-4" data-testid="quizshow" data-phase="setup">
      {status === "corrupt" ? <p className="notice-warn rounded-lg px-3 py-2 text-sm">{text.storageCorrupt}</p> : null}
      {status === "blocked" ? <p className="notice-warn rounded-lg px-3 py-2 text-sm">{text.storageBlocked}</p> : null}
      <section className={section} aria-labelledby="qs-setup">
        <h2 id="qs-setup" className={h2}>
          {text.setupHeading}
        </h2>
        <label className="mt-3 block text-sm font-medium" htmlFor="qs-count">
          {text.playerCount}
        </label>
        <select id="qs-count" className="field mt-1 w-24" value={count} onChange={(e) => setData({ ...data, playerCount: Number(e.target.value) })} data-testid="player-count">
          {Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, i) => MIN_PLAYERS + i).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <p className="mt-3 text-sm text-muted" data-testid="pads-seen">
          {connected.length ? fill(text.padsSeen, { list: padList }) : text.padsNoneSeen}
        </p>
        <ul className="mt-3 grid gap-3 md:grid-cols-2">
          {data.players.slice(0, count).map((p, i) => {
            const padKey = pads[i];
            const gone = !!padKey && !connected.some((c) => c.key === padKey);
            const nm = p.name || fill(text.playerDefault, { n: i + 1 });
            return (
              <li key={i} className="rounded-lg border border-line px-3 py-3" style={{ borderTopColor: p.color, borderTopWidth: 6 }} data-testid={"player-" + i}>
                <label className="block text-sm font-medium" htmlFor={"qs-name-" + i}>
                  {fill(text.playerName, { n: i + 1 })}
                </label>
                <input
                  id={"qs-name-" + i}
                  className="field mt-1 w-full"
                  maxLength={PLAYER_NAME_MAX}
                  value={p.name}
                  placeholder={fill(text.playerDefault, { n: i + 1 })}
                  onChange={(e) => updatePlayer(i, { name: e.target.value.slice(0, PLAYER_NAME_MAX) })}
                  onBlur={(e) => updatePlayer(i, { name: cleanPlayerName(e.target.value) })}
                  data-testid={"name-" + i}
                />
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="text-sm">{text.keyLabel}:</span>
                  <button
                    type="button"
                    className="btn btn-ghost min-w-16"
                    aria-label={fill(text.keyFor, { name: nm })}
                    aria-pressed={keyCapture === i}
                    onClick={() => {
                      setKeyError(null);
                      setKeyCapture(keyCapture === i ? null : i);
                    }}
                    data-testid={"key-" + i}
                  >
                    {keyName(p.key, text)}
                  </button>
                </div>
                {dupKeys.includes(i) ? <p className="text-sm text-bad">{text.keyDuplicate}</p> : null}
                {keyError && keyError.player === i ? (
                  <p className="text-sm text-bad" role="alert" data-testid={"key-error-" + i}>
                    {keyError.msg}
                  </p>
                ) : null}
                <p className="mt-2 text-sm" data-testid={"pad-" + i}>
                  {padKey ? fill(text.padAssigned, { n: Number(padIndexOf(padKey)) + 1, id: padIdOf(padKey) || "–" }) : text.padNone}
                </p>
                {gone ? <p className="text-sm text-warn">{fill(text.padDisconnected, { name: nm })}</p> : null}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    aria-pressed={assigning === i}
                    onClick={() => setAssigning(assigning === i ? null : i)}
                    data-testid={"assign-" + i}
                  >
                    {assigning === i ? text.padCancel : text.padAssign}
                  </button>
                  {padKey ? (
                    <button type="button" className="btn btn-ghost" onClick={() => setPads(pads.map((k, j) => (j === i ? null : k)))}>
                      {text.padClear}
                    </button>
                  ) : null}
                </div>
                {assigning === i ? (
                  <p className="mt-1 text-sm font-medium" role="status">
                    {text.padAssigning}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{text.hostPad}:</span>
          <span className="text-sm" data-testid="host-pad">
            {hostPad ? fill(text.padAssigned, { n: Number(padIndexOf(hostPad)) + 1, id: padIdOf(hostPad) || "–" }) : text.hostPadNone}
          </span>
          <button type="button" className="btn btn-ghost" aria-pressed={assigning === "host"} onClick={() => setAssigning(assigning === "host" ? null : "host")} data-testid="assign-host">
            {assigning === "host" ? text.padCancel : text.padAssign}
          </button>
          {hostPad ? (
            <button type="button" className="btn btn-ghost" onClick={() => setHostPad(null)}>
              {text.padClear}
            </button>
          ) : null}
        </div>
        {assigning === "host" ? (
          <p className="mt-1 text-sm font-medium" role="status">
            {text.padAssigning}
          </p>
        ) : null}
      </section>

      <section className={section} aria-labelledby="qs-sets">
        <h2 id="qs-sets" className={h2}>
          {text.setsHeading}
        </h2>
        <label className="mt-3 block text-sm font-medium" htmlFor="qs-set">
          {text.setSelect}
        </label>
        <select id="qs-set" className="field mt-1 w-full max-w-md" value={activeSet.id} onChange={(e) => setData({ ...data, activeSet: e.target.value })} data-testid="set-select">
          {allSets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({fill(text.questionsShort, { n: s.questions.length })})
            </option>
          ))}
        </select>
        {activeSet.demo ? (
          <p className="mt-2 text-sm text-muted" data-testid="demo-note">
            {text.demoNote}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn btn-ghost" onClick={() => openEditor(null)} disabled={data.sets.length >= MAX_SETS} data-testid="new-set">
            {text.newSet}
          </button>
          {!activeSet.demo ? (
            <button type="button" className="btn btn-ghost" onClick={() => openEditor(activeSet)} data-testid="edit-set">
              {text.editSets}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setImportIssues([]);
              setImportMsg("");
              setView("import");
            }}
            data-testid="open-import"
          >
            {text.importSet}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => download("quizshow-set.json", exportSets([activeSet]))} data-testid="export-set">
            {text.exportSet}
          </button>
          {data.sets.length ? (
            <button type="button" className="btn btn-ghost" onClick={() => download("quizshow-sets.json", exportSets(data.sets))} data-testid="export-all">
              {text.exportAll}
            </button>
          ) : null}
          {!activeSet.demo ? (
            confirmDelete ? (
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-sm">{text.deleteSetAsk}</span>
                <button
                  type="button"
                  className="btn btn-bad"
                  data-testid="delete-yes"
                  onClick={() => {
                    setData((d) => ({ ...d, sets: d.sets.filter((s) => s.id !== activeSet.id), activeSet: DEMO_SET_ID }));
                    setConfirmDelete(false);
                    setNotice(text.setDeleted);
                  }}
                >
                  {text.yes}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)}>
                  {text.no}
                </button>
              </span>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(true)} data-testid="delete-set">
                {text.deleteSet}
              </button>
            )
          ) : null}
        </div>
      </section>

      <section className={section} aria-labelledby="qs-rules">
        <h2 id="qs-rules" className={h2}>
          {text.settingsHeading}
        </h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {(
            [
              ["readingDelay", text.readingDelay, 0, 30, 1],
              ["answerSeconds", text.answerSeconds, 3, 60, 1],
              ["pointsCorrect", text.pointsCorrect, 1, 10, 1],
              ["penaltyWrong", text.penaltyWrong, 0, 10, 1],
            ] as const
          ).map(([k, label, min, max, step]) => (
            <div key={k}>
              <label className="block text-sm font-medium" htmlFor={"qs-" + k}>
                {label}
              </label>
              <input
                id={"qs-" + k}
                type="number"
                className="field mt-1 w-28"
                min={min}
                max={max}
                step={step}
                value={data.settings[k]}
                onChange={(e) => updateSettings({ [k]: Number(e.target.value) } as Partial<Settings>)}
                data-testid={k}
              />
            </div>
          ))}
          <div>
            <label className="block text-sm font-medium" htmlFor="qs-fsmode">
              {text.falseStartMode}
            </label>
            <select
              id="qs-fsmode"
              className="field mt-1 w-full max-w-xs"
              value={data.settings.falseStartMode}
              onChange={(e) => updateSettings({ falseStartMode: e.target.value === "question" ? "question" : "seconds" })}
              data-testid="falseStartMode"
            >
              <option value="seconds">{text.falseStartSecondsMode}</option>
              <option value="question">{text.falseStartQuestionMode}</option>
            </select>
          </div>
          {data.settings.falseStartMode === "seconds" ? (
            <div>
              <label className="block text-sm font-medium" htmlFor="qs-fssec">
                {text.falseStartSeconds}
              </label>
              <input
                id="qs-fssec"
                type="number"
                className="field mt-1 w-28"
                min={0.5}
                max={10}
                step={0.5}
                value={data.settings.falseStartSeconds}
                onChange={(e) => updateSettings({ falseStartSeconds: Number(e.target.value) })}
                data-testid="falseStartSeconds"
              />
            </div>
          ) : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={data.settings.shuffle} onChange={(e) => updateSettings({ shuffle: e.target.checked })} data-testid="shuffle" />
            {text.shuffle}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={data.settings.sound} onChange={(e) => updateSettings({ sound: e.target.checked })} data-testid="sound" />
            {text.sound}
          </label>
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary px-6 text-base" onClick={start} disabled={dupKeys.length > 0} data-testid="start">
          {text.start}
        </button>
        {dupKeys.length ? <span className="text-sm text-bad">{text.startBlocked}</span> : null}
      </div>
      <p className="text-sm text-fg" role="status" data-testid="notice">
        {notice}
      </p>
      <p className="sr-only" aria-live="polite" data-testid="live">
        {announce}
      </p>
      <span hidden data-store-key={STORE_KEY} />
    </div>
  );
}

export { DEFAULT_KEYS };
