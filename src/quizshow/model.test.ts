import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SETTINGS,
  answerRemaining,
  arm,
  cleanPlayerName,
  judgeCorrect,
  judgeWrong,
  lockRemaining,
  nextQuestion,
  pause,
  ranking,
  resolveBuzzes,
  resume,
  reveal,
  sanitizeSettings,
  startGame,
  tick,
  type Game,
  type Settings,
} from "./model.ts";

const P = [
  { name: "A", color: "#1" },
  { name: "B", color: "#2" },
  { name: "C", color: "#3" },
  { name: "D", color: "#4" },
];
const S = (patch: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...patch });
const b = (player: number, t: number, seq = player) => ({ player, t, seq });

function armedGame(settings = S(), n = 4): Game {
  const g = startGame(P, n, settings, 0);
  return arm(g, 1000);
}

test("reading delay: buzzers are locked until the delay ends, then armed automatically", () => {
  let g = startGame(P, 3, S({ readingDelay: 3 }), 0);
  assert.equal(g.phase, "reading");
  assert.equal(g.readingEndsAt, 3000);
  g = tick(g, 2999).game;
  assert.equal(g.phase, "reading");
  const r = tick(g, 3000);
  assert.equal(r.game.phase, "armed");
  assert.equal(r.game.armedAt, 3000);
  assert.deepEqual(r.events, ["armed"]);
  const manual = startGame(P, 3, S({ readingDelay: 0 }), 0);
  assert.equal(manual.phase, "reading");
  assert.equal(manual.readingEndsAt, null);
  assert.equal(manual.armedAt, null);
});

test("buzz resolution: the first valid buzz wins and starts the answer timer", () => {
  const g = armedGame(S({ answerSeconds: 10 }));
  const r = resolveBuzzes(g, [b(2, 1500), b(0, 1200), b(1, 1800)], 1900);
  assert.equal(r.winner, 0);
  assert.equal(r.game.phase, "answering");
  assert.equal(r.game.buzzed, 0);
  assert.equal(r.game.answerEndsAt, 1200 + 10000);
  assert.deepEqual(r.ignored.sort(), [1, 2]);
  // later buzzes while answering are ignored
  const r2 = resolveBuzzes(r.game, [b(3, 2000)], 2000);
  assert.equal(r2.winner, null);
  assert.equal(r2.game.buzzed, 0);
});

test("ties: equal timestamps are decided by arrival order (seq), then by player index", () => {
  const g = armedGame();
  assert.equal(resolveBuzzes(g, [b(3, 1200, 5), b(1, 1200, 4)], 1300).winner, 1);
  assert.equal(resolveBuzzes(g, [b(1, 1200, 4), b(3, 1200, 5)], 1300).winner, 1);
  assert.equal(resolveBuzzes(g, [b(2, 1200, 7), b(0, 1200, 7)], 1300).winner, 0);
  // a later-arriving but earlier-timestamped buzz wins
  assert.equal(resolveBuzzes(g, [b(2, 1250, 1), b(3, 1100, 2)], 1300).winner, 3);
});

test("false start: buzzing before 'Buzzer frei' locks the player for 1.5 s by default", () => {
  let g = startGame(P, 3, S({ readingDelay: 3 }), 0);
  const r = resolveBuzzes(g, [b(1, 500)], 500);
  assert.deepEqual(r.falseStarts, [1]);
  assert.equal(r.game.states[1].lockUntil, 2000);
  assert.equal(r.game.states[1].falseStart, true);
  g = tick(r.game, 3000).game;
  assert.equal(g.phase, "armed");
  // lock already expired at 2000
  assert.equal(resolveBuzzes(g, [b(1, 3100)], 3100).winner, 1);

  // lock still running after arming
  let h = startGame(P, 3, S({ readingDelay: 1 }), 0);
  h = resolveBuzzes(h, [b(2, 800)], 800).game; // locked until 2300
  h = arm(h, 900);
  const blocked = resolveBuzzes(h, [b(2, 1000)], 1000);
  assert.equal(blocked.winner, null);
  assert.deepEqual(blocked.ignored, [2]);
  assert.equal(resolveBuzzes(h, [b(2, 2300)], 2300).winner, 2);
  // another player can buzz meanwhile
  assert.equal(resolveBuzzes(h, [b(0, 1000)], 1000).winner, 0);
});

test("false start for the whole question locks the player until the next question", () => {
  let g = startGame(P, 3, S({ readingDelay: 3, falseStartMode: "question" }), 0);
  g = resolveBuzzes(g, [b(0, 100)], 100).game;
  assert.equal(g.states[0].out, true);
  g = resolveBuzzes(g, [b(0, 200)], 200).game;
  g = arm(g, 500);
  assert.equal(resolveBuzzes(g, [b(0, 60000)], 60000).winner, null);
  const won = resolveBuzzes(g, [b(1, 700)], 700).game;
  const rev = judgeCorrect(won, 800);
  const next = nextQuestion(rev, 900);
  assert.equal(next.states[0].out, false);
});

test("a buzz stamped before armedAt counts as a false start even if processed later", () => {
  const g = armedGame(); // armed at 1000
  const r = resolveBuzzes(g, [b(2, 999)], 1100);
  assert.deepEqual(r.falseStarts, [2]);
  assert.equal(r.game.phase, "armed");
});

test("wrong answer: the player is locked for the question and the others may buzz again", () => {
  let g = armedGame(S({ penaltyWrong: 1, pointsCorrect: 2 }));
  g = resolveBuzzes(g, [b(0, 1100)], 1100).game;
  g = judgeWrong(g, 2000);
  assert.equal(g.phase, "armed");
  assert.equal(g.armedAt, 2000);
  assert.equal(g.scores[0], -1);
  assert.equal(g.states[0].out, true);
  const again = resolveBuzzes(g, [b(0, 2100), b(1, 2200)], 2300);
  assert.deepEqual(again.ignored, [0]);
  assert.equal(again.winner, 1);
  g = judgeWrong(again.game, 3000);
  g = resolveBuzzes(g, [b(2, 3100)], 3100).game;
  g = judgeCorrect(g, 3200);
  assert.equal(g.phase, "revealed");
  assert.deepEqual(g.scores, [-1, -1, 2, 0]);
  assert.deepEqual(g.log.map((l) => l.result), ["wrong", "wrong", "correct"]);
});

test("when everyone is locked out after wrong answers, the answer is revealed", () => {
  let g = armedGame(S(), 2);
  g = { ...g, players: g.players.slice(0, 2), states: g.states.slice(0, 2), scores: [0, 0] };
  g = resolveBuzzes(g, [b(0, 1100)], 1100).game;
  g = judgeWrong(g, 1500);
  assert.equal(g.phase, "armed");
  g = resolveBuzzes(g, [b(1, 1600)], 1600).game;
  g = judgeWrong(g, 1700);
  assert.equal(g.phase, "revealed");
});

test("answer timer with a fake clock: counts down and a timeout counts as wrong", () => {
  let g = armedGame(S({ answerSeconds: 5 }));
  g = resolveBuzzes(g, [b(1, 2000)], 2000).game;
  assert.equal(answerRemaining(g, 2000), 5000);
  assert.equal(answerRemaining(g, 4500), 2500);
  g = tick(g, 6999).game;
  assert.equal(g.phase, "answering");
  const r = tick(g, 7000);
  assert.deepEqual(r.events, ["timeout"]);
  assert.equal(r.game.phase, "armed");
  assert.equal(r.game.states[1].out, true);
  assert.equal(r.game.log[0].result, "timeout");
  assert.equal(answerRemaining(r.game, 7000), null);
});

test("pause freezes the timers and buzzes are ignored while paused", () => {
  let g = armedGame(S({ answerSeconds: 10 }));
  g = resolveBuzzes(g, [b(1, 2000)], 2000).game;
  g = pause(g, 3000);
  assert.equal(g.paused, true);
  assert.equal(answerRemaining(g, 9000), 9000);
  assert.equal(tick(g, 60000).game.phase, "answering");
  g = resume(g, 10000);
  assert.equal(g.paused, false);
  assert.equal(answerRemaining(g, 10000), 9000);
  assert.equal(tick(g, 18999).game.phase, "answering");
  assert.equal(tick(g, 19000).game.log[0].result, "timeout");

  let h = pause(armedGame(), 1500);
  assert.equal(resolveBuzzes(h, [b(0, 1600)], 1600).winner, null);
});

test("reveal, next question and finish", () => {
  let g = armedGame(S(), 2);
  g = reveal(g);
  assert.equal(g.phase, "revealed");
  g = nextQuestion(g, 5000);
  assert.equal(g.index, 1);
  assert.equal(g.phase, "reading");
  g = reveal(g);
  g = nextQuestion(g, 6000);
  assert.equal(g.phase, "finished");
});

test("ranking: equal scores share a rank (1, 2, 2, 4), ties keep player order", () => {
  assert.deepEqual(ranking([3, 5, 5, 1]), [
    { player: 1, score: 5, rank: 1 },
    { player: 2, score: 5, rank: 1 },
    { player: 0, score: 3, rank: 3 },
    { player: 3, score: 1, rank: 4 },
  ]);
  assert.deepEqual(ranking([2, 2, 2]).map((r) => r.rank), [1, 1, 1]);
  assert.deepEqual(ranking([0, 1]).map((r) => r.player), [1, 0]);
  assert.deepEqual(ranking([-2, 0, -1]).map((r) => [r.player, r.rank]), [[1, 1], [2, 2], [0, 3]]);
});

test("settings are clamped to their limits and names are trimmed to 24 characters", () => {
  const s = sanitizeSettings({ readingDelay: 99, answerSeconds: 1, pointsCorrect: 0, penaltyWrong: -3, falseStartSeconds: 0.1, falseStartMode: "x" });
  assert.equal(s.readingDelay, 30);
  assert.equal(s.answerSeconds, 3);
  assert.equal(s.pointsCorrect, 1);
  assert.equal(s.penaltyWrong, 0);
  assert.equal(s.falseStartSeconds, 0.5);
  assert.equal(s.falseStartMode, "seconds");
  assert.equal(sanitizeSettings({ answerSeconds: 500 }).answerSeconds, 60);
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
  assert.equal(cleanPlayerName("  Team   Rot  "), "Team Rot");
  assert.equal(cleanPlayerName("x".repeat(40)).length, 24);
  assert.equal(cleanPlayerName(5), "");
});

test("shuffle keeps every question exactly once", () => {
  const g = startGame(P, 10, S({ shuffle: true }), 0, 42);
  assert.deepEqual(g.order.slice().sort((a, b2) => a - b2), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(startGame(P, 10, S(), 0).order, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test("reading delay 0: manual only, never auto-arms, even after a long time", () => {
  let g = startGame(P, 3, S({ readingDelay: 0 }), 0);
  for (const t of [0, 1, 3000, 60000, 3600000]) {
    const r = tick(g, t);
    assert.equal(r.game.phase, "reading", "t=" + t);
    assert.deepEqual(r.events, []);
    g = r.game;
  }
  // a buzz while waiting for the host is a false start
  const fs = resolveBuzzes(g, [b(1, 5000)], 5000);
  assert.deepEqual(fs.falseStarts, [1]);
  assert.equal(fs.winner, null);
  assert.equal(fs.game.phase, "reading");
  // pause and resume keep waiting
  const paused = resume(pause(g, 7000), 9000);
  assert.equal(tick(paused, 100000).game.phase, "reading");
  // the next question with delay 0 also waits for the host
  const n = nextQuestion(reveal(arm(g, 8000)), 8500);
  assert.equal(n.phase, "reading");
  assert.equal(tick(n, 99999).game.phase, "reading");
});

test("reading delay 0: the host arms by hand, then buzzes are valid", () => {
  const g = startGame(P, 3, S({ readingDelay: 0 }), 0);
  assert.equal(arm({ ...g, paused: true }, 2000).phase, "reading", "no arming while paused");
  const a = arm(g, 2000);
  assert.equal(a.phase, "armed");
  assert.equal(a.armedAt, 2000);
  assert.equal(resolveBuzzes(a, [b(2, 2000)], 2010).winner, 2);
  assert.deepEqual(resolveBuzzes(a, [b(2, 1999)], 2010).falseStarts, [2]);
  assert.equal(arm(a, 3000), a, "arming an armed game does nothing");
});

test("pause: a locked player shows the remaining lock during the pause and the lock continues after resume", () => {
  let g = startGame(P, 3, S({ readingDelay: 3, falseStartSeconds: 1.5 }), 0);
  g = resolveBuzzes(g, [b(1, 500)], 500).game; // locked until 2000
  assert.equal(lockRemaining(g, 1, 800), 1200);
  const p = pause(g, 1000);
  assert.equal(lockRemaining(p, 1, 1000), 1000);
  assert.equal(lockRemaining(p, 1, 50000), 1000, "the displayed lock does not change while paused");
  assert.equal(lockRemaining(p, 0, 50000), 0);
  assert.equal(tick(p, 50000).game, p);
  const r = resume(p, 60000);
  assert.equal(lockRemaining(r, 1, 60000), 1000);
  assert.equal(lockRemaining(r, 1, 60500), 500);
  assert.equal(tick(r, 60999).game.states[1].lockUntil, 61000);
  assert.equal(lockRemaining(tick(r, 61000).game, 1, 61000), 0);
  // pause after the lock already expired stores 0
  const late = pause(tick(g, 1500).game, 2500);
  assert.equal(lockRemaining(late, 1, 2500), 0);
});

test("boundary: a buzz at or after the exact arm time is valid, before it is a false start", () => {
  const g = startGame(P, 3, S({ readingDelay: 3 }), 0); // arms at 3000
  // same frame at 3010: the reading delay is ended first, then the buzzes are resolved
  const frame = tick(g, 3010).game;
  assert.equal(frame.phase, "armed");
  assert.equal(frame.armedAt, 3000);
  const at = resolveBuzzes(frame, [b(0, 3000)], 3010);
  assert.equal(at.winner, 0);
  assert.deepEqual(at.falseStarts, []);
  const after = resolveBuzzes(frame, [b(1, 3000.5)], 3010);
  assert.equal(after.winner, 1);
  const before = resolveBuzzes(frame, [b(2, 2999.9)], 3010);
  assert.deepEqual(before.falseStarts, [2]);
  assert.equal(before.winner, null);
  // mixed batch: the early buzz is a false start, the later one wins
  const mixed = resolveBuzzes(frame, [b(3, 2990), b(1, 3005)], 3010);
  assert.deepEqual(mixed.falseStarts, [3]);
  assert.equal(mixed.winner, 1);
});
