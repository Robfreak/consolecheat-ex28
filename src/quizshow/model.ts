// Couch-Quizshow game logic. Pure functions with an explicit clock (performance.now() in ms),
// so every rule can be tested with a fake clock.
//
// Phases of a game:
//   reading   question is shown, buzzers are NOT free yet (reading delay)
//   armed     "Buzzer frei": the first valid buzz wins
//   answering one player buzzed; the answer timer counts down; the host judges
//   revealed  the answer is shown; the host goes to the next question
//   finished  all questions played (or the host ended the game); final ranking
//   (paused is a flag on top of reading/armed/answering; time stands still while paused)
//
// Tie rule (documented): every buzz carries a timestamp (ms, performance.now() of the
// keydown event or of the gamepad poll frame that saw the rising edge) and a sequence
// number that the app assigns in arrival order. Buzzes collected in the same frame are
// resolved together: the earliest timestamp wins; if the timestamps are equal, the lower
// sequence number wins; if that is equal too, the lower player index wins.
// A buzz that happened before "Buzzer frei" (timestamp < armedAt) is always a false start,
// even if it is only processed after the buzzers were armed.

export type Player = { name: string; color: string };
export type Phase = "reading" | "armed" | "answering" | "revealed" | "finished";
export type FalseStartMode = "seconds" | "question";

export type Settings = {
  /** Reading delay in seconds before the buzzers are free automatically (0 = only the host arms them). */
  readingDelay: number;
  /** Answer time in seconds, 3–60. */
  answerSeconds: number;
  pointsCorrect: number;
  /** Points taken away for a wrong answer (0 or more; stored as a positive number). */
  penaltyWrong: number;
  falseStartMode: FalseStartMode;
  /** False-start lock in seconds when falseStartMode is "seconds". */
  falseStartSeconds: number;
  shuffle: boolean;
  sound: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  readingDelay: 3,
  answerSeconds: 10,
  pointsCorrect: 1,
  penaltyWrong: 0,
  falseStartMode: "seconds",
  falseStartSeconds: 1.5,
  shuffle: false,
  sound: true,
};

export const LIMITS = {
  readingDelay: [0, 30],
  answerSeconds: [3, 60],
  pointsCorrect: [1, 10],
  penaltyWrong: [0, 10],
  falseStartSeconds: [0.5, 10],
} as const;

export const PLAYER_COLORS = ["#e5484d", "#3e8ef7", "#f5b700", "#30a46c"] as const;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
export const PLAYER_NAME_MAX = 24;

export function cleanPlayerName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, PLAYER_NAME_MAX).trim();
}

function clampNum(value: unknown, range: readonly [number, number], fallback: number, step = 1): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(range[1], Math.max(range[0], n));
  return Math.round(clamped / step) * step;
}

export function sanitizeSettings(raw: unknown): Settings {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    readingDelay: clampNum(r.readingDelay, LIMITS.readingDelay, d.readingDelay),
    answerSeconds: clampNum(r.answerSeconds, LIMITS.answerSeconds, d.answerSeconds),
    pointsCorrect: clampNum(r.pointsCorrect, LIMITS.pointsCorrect, d.pointsCorrect),
    penaltyWrong: clampNum(r.penaltyWrong, LIMITS.penaltyWrong, d.penaltyWrong),
    falseStartMode: r.falseStartMode === "question" ? "question" : "seconds",
    falseStartSeconds: Math.round(clampNum(r.falseStartSeconds, LIMITS.falseStartSeconds, d.falseStartSeconds, 0.5) * 10) / 10,
    shuffle: r.shuffle === true,
    sound: r.sound !== false,
  };
}

export type Buzz = { player: number; t: number; seq: number };

export type PlayerState = {
  /** Locked out for the rest of this question (wrong answer, timeout or false start "question"). */
  out: boolean;
  /** False-start lock until this time (only while not paused). */
  lockUntil: number | null;
  falseStart: boolean;
};

export type Game = {
  phase: Phase;
  paused: boolean;
  /** Phase to return to after a pause. */
  pausedFrom: Phase | null;
  players: Player[];
  order: number[];
  index: number;
  scores: number[];
  states: PlayerState[];
  readingEndsAt: number | null;
  armedAt: number | null;
  buzzed: number | null;
  answerEndsAt: number | null;
  /** Remaining ms of a running countdown, saved while paused. */
  pausedRemaining: number | null;
  settings: Settings;
  /** History of judgements for the current question. */
  log: { player: number; result: "correct" | "wrong" | "timeout" }[];
};

function freshStates(n: number): PlayerState[] {
  return Array.from({ length: n }, () => ({ out: false, lockUntil: null, falseStart: false }));
}

/** Deterministic shuffle (mulberry32). */
export function shuffled<T>(list: readonly T[], seed: number): T[] {
  const out = list.slice();
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function beginQuestion(g: Game, now: number): Game {
  const delay = g.settings.readingDelay * 1000;
  return {
    ...g,
    // A reading delay of 0 means "manual only": the question waits in "reading" with no end
    // time, so tick() never arms it; only the host arms (Space, × or the button).
    phase: "reading",
    paused: false,
    pausedFrom: null,
    states: freshStates(g.players.length),
    readingEndsAt: delay > 0 ? now + delay : null,
    armedAt: null,
    buzzed: null,
    answerEndsAt: null,
    pausedRemaining: null,
    log: [],
  };
}

export function startGame(players: Player[], questionCount: number, settings: Settings, now: number, seed = 1): Game {
  const order = Array.from({ length: questionCount }, (_, i) => i);
  const g: Game = {
    phase: "reading",
    paused: false,
    pausedFrom: null,
    players,
    order: settings.shuffle ? shuffled(order, seed) : order,
    index: 0,
    scores: players.map(() => 0),
    states: freshStates(players.length),
    readingEndsAt: null,
    armedAt: null,
    buzzed: null,
    answerEndsAt: null,
    pausedRemaining: null,
    settings,
    log: [],
  };
  if (questionCount <= 0) return { ...g, phase: "finished" };
  return beginQuestion(g, now);
}

/** True if the player may buzz right now (not out, no false-start lock running). */
export function canBuzz(g: Game, player: number, now: number): boolean {
  const s = g.states[player];
  if (!s || s.out) return false;
  if (s.lockUntil !== null && now < s.lockUntil) return false;
  return true;
}

export function lockRemaining(g: Game, player: number, now: number): number {
  const s = g.states[player];
  if (!s || s.lockUntil === null) return 0;
  // While paused, lockUntil holds the remaining lock time instead of an absolute time.
  if (g.paused) return Math.max(0, s.lockUntil);
  return Math.max(0, s.lockUntil - now);
}

function applyFalseStart(g: Game, player: number, now: number): Game {
  const states = g.states.map((s, i) =>
    i !== player
      ? s
      : g.settings.falseStartMode === "question"
        ? { ...s, out: true, falseStart: true, lockUntil: null }
        : { ...s, falseStart: true, lockUntil: now + g.settings.falseStartSeconds * 1000 },
  );
  return { ...g, states };
}

export type BuzzOutcome = {
  game: Game;
  /** Player who won the buzz, or null. */
  winner: number | null;
  falseStarts: number[];
  ignored: number[];
};

/** Resolves a batch of buzzes collected in one frame. See the tie rule at the top. */
export function resolveBuzzes(g: Game, buzzes: readonly Buzz[], now: number): BuzzOutcome {
  const sorted = buzzes
    .filter((b) => Number.isInteger(b.player) && b.player >= 0 && b.player < g.players.length && Number.isFinite(b.t))
    .slice()
    .sort((a, b) => a.t - b.t || a.seq - b.seq || a.player - b.player);
  let cur = g;
  let winner: number | null = null;
  const falseStarts: number[] = [];
  const ignored: number[] = [];
  for (const b of sorted) {
    const p = b.player;
    if (cur.paused || cur.phase === "revealed" || cur.phase === "finished" || cur.phase === "answering" || winner !== null) {
      ignored.push(p);
      continue;
    }
    if (cur.phase === "reading") {
      if (!canBuzz(cur, p, now)) {
        ignored.push(p);
        continue;
      }
      cur = applyFalseStart(cur, p, now);
      falseStarts.push(p);
      continue;
    }
    // armed
    const early = cur.armedAt !== null && b.t < cur.armedAt;
    if (early) {
      if (!canBuzz(cur, p, now)) {
        ignored.push(p);
        continue;
      }
      cur = applyFalseStart(cur, p, now);
      falseStarts.push(p);
      continue;
    }
    if (!canBuzz(cur, p, now)) {
      ignored.push(p);
      continue;
    }
    winner = p;
    cur = { ...cur, phase: "answering", buzzed: p, answerEndsAt: b.t + cur.settings.answerSeconds * 1000 };
  }
  return { game: cur, winner, falseStarts, ignored };
}

function allOut(g: Game): boolean {
  return g.states.every((s) => s.out);
}

/** Advances time-based transitions: reading delay end, expired false-start locks, answer timeout. */
export function tick(g: Game, now: number): { game: Game; events: ("armed" | "timeout" | "unlocked")[] } {
  const events: ("armed" | "timeout" | "unlocked")[] = [];
  if (g.paused) return { game: g, events };
  let cur = g;
  if (cur.phase === "reading" && cur.readingEndsAt !== null && now >= cur.readingEndsAt) {
    cur = { ...cur, phase: "armed", armedAt: cur.readingEndsAt, readingEndsAt: null };
    events.push("armed");
  }
  if (cur.states.some((s) => s.lockUntil !== null && now >= s.lockUntil)) {
    cur = {
      ...cur,
      states: cur.states.map((s) => (s.lockUntil !== null && now >= s.lockUntil ? { ...s, lockUntil: null, falseStart: false } : s)),
    };
    events.push("unlocked");
  }
  if (cur.phase === "answering" && cur.answerEndsAt !== null && now >= cur.answerEndsAt && cur.buzzed !== null) {
    cur = judgeWrong(cur, now, "timeout");
    events.push("timeout");
  }
  return { game: cur, events };
}

/** Host arms the buzzers by hand ("Buzzer frei"). */
export function arm(g: Game, now: number): Game {
  if (g.paused || g.phase !== "reading") return g;
  return { ...g, phase: "armed", armedAt: now, readingEndsAt: null };
}

export function judgeCorrect(g: Game, now: number): Game {
  if (g.paused || g.phase !== "answering" || g.buzzed === null) return g;
  void now;
  const p = g.buzzed;
  const scores = g.scores.map((s, i) => (i === p ? s + g.settings.pointsCorrect : s));
  return { ...g, phase: "revealed", scores, answerEndsAt: null, log: [...g.log, { player: p, result: "correct" }] };
}

/** Wrong answer or timeout: the player is locked for this question and the others may buzz again. */
export function judgeWrong(g: Game, now: number, result: "wrong" | "timeout" = "wrong"): Game {
  if (g.phase !== "answering" || g.buzzed === null) return g;
  const p = g.buzzed;
  const scores = g.scores.map((s, i) => (i === p ? s - g.settings.penaltyWrong : s));
  const states = g.states.map((s, i) => (i === p ? { ...s, out: true, lockUntil: null } : s));
  const next: Game = { ...g, scores, states, buzzed: null, answerEndsAt: null, log: [...g.log, { player: p, result }] };
  if (allOut(next)) return { ...next, phase: "revealed" };
  return { ...next, phase: "armed", armedAt: now };
}

/** Host reveals the answer (nobody answered correctly). */
export function reveal(g: Game): Game {
  if (g.phase === "revealed" || g.phase === "finished") return g;
  return { ...g, phase: "revealed", paused: false, pausedFrom: null, buzzed: null, answerEndsAt: null, readingEndsAt: null };
}

export function nextQuestion(g: Game, now: number): Game {
  if (g.phase !== "revealed") return g;
  if (g.index + 1 >= g.order.length) return { ...g, phase: "finished", paused: false, pausedFrom: null };
  return beginQuestion({ ...g, index: g.index + 1 }, now);
}

export function endGame(g: Game): Game {
  return { ...g, phase: "finished", paused: false, pausedFrom: null, buzzed: null, answerEndsAt: null };
}

export function pause(g: Game, now: number): Game {
  if (g.paused || (g.phase !== "reading" && g.phase !== "armed" && g.phase !== "answering")) return g;
  let remaining: number | null = null;
  if (g.phase === "reading" && g.readingEndsAt !== null) remaining = Math.max(0, g.readingEndsAt - now);
  if (g.phase === "answering" && g.answerEndsAt !== null) remaining = Math.max(0, g.answerEndsAt - now);
  return {
    ...g,
    paused: true,
    pausedFrom: g.phase,
    pausedRemaining: remaining,
    states: g.states.map((s) => (s.lockUntil !== null ? { ...s, lockUntil: Math.max(0, s.lockUntil - now) } : s)),
  };
}

export function resume(g: Game, now: number): Game {
  if (!g.paused) return g;
  return {
    ...g,
    paused: false,
    pausedFrom: null,
    pausedRemaining: null,
    readingEndsAt: g.phase === "reading" && g.pausedRemaining !== null ? now + g.pausedRemaining : g.readingEndsAt,
    answerEndsAt: g.phase === "answering" && g.pausedRemaining !== null ? now + g.pausedRemaining : g.answerEndsAt,
    armedAt: g.phase === "armed" ? now : g.armedAt,
    states: g.states.map((s) => (s.lockUntil !== null ? { ...s, lockUntil: now + s.lockUntil } : s)),
  };
}

export function togglePause(g: Game, now: number): Game {
  return g.paused ? resume(g, now) : pause(g, now);
}

/** Remaining answer time in ms (null if no answer timer runs). */
export function answerRemaining(g: Game, now: number): number | null {
  if (g.phase !== "answering") return null;
  if (g.paused) return g.pausedRemaining;
  return g.answerEndsAt === null ? null : Math.max(0, g.answerEndsAt - now);
}

export function readingRemaining(g: Game, now: number): number | null {
  if (g.phase !== "reading") return null;
  if (g.paused) return g.pausedRemaining;
  return g.readingEndsAt === null ? null : Math.max(0, g.readingEndsAt - now);
}

export type RankRow = { player: number; score: number; rank: number };

/** Final ranking: highest score first; equal scores share a rank (1, 2, 2, 4); ties keep player order. */
export function ranking(scores: readonly number[]): RankRow[] {
  const rows = scores.map((score, player) => ({ player, score, rank: 0 }));
  rows.sort((a, b) => b.score - a.score || a.player - b.player);
  rows.forEach((row, i) => {
    row.rank = i > 0 && rows[i - 1].score === row.score ? rows[i - 1].rank : i + 1;
  });
  return rows;
}
