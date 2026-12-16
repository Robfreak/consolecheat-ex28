// Own localStorage key for the Couch-Quizshow: sets, settings, player names and buzzer mapping.
import { DEFAULT_SETTINGS, MAX_PLAYERS, MIN_PLAYERS, PLAYER_COLORS, sanitizeSettings, cleanPlayerName, type Settings } from "./model.ts";
import { DEFAULT_KEYS, normalizeKey, keyDuplicates } from "./buzzers.ts";
import { DEMO_SET_ID, MAX_SETS, cleanSetName, sanitizeQuestion, validateSetDraft, type Question, type QuestionSet } from "./sets.ts";

export const STORE_KEY = "consolecheat-quizshow-v1";
export const STORE_SCHEMA = "consolecheat-quizshow";
export const STORE_VERSION = 1;
export const LANG_KEY = "consolecheat-lang";
export const THEME_KEY = "consolecheat-theme";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type StoredPlayer = { name: string; color: string; key: string };

export type StoreState = {
  sets: QuestionSet[];
  /** Selected set id (demo or a saved set). */
  activeSet: string;
  settings: Settings;
  playerCount: number;
  players: StoredPlayer[];
};

export type LoadStatus = "ok" | "empty" | "corrupt" | "blocked";

export function defaultPlayers(): StoredPlayer[] {
  return DEFAULT_KEYS.map((key, i) => ({ name: "", color: PLAYER_COLORS[i], key }));
}

export function emptyState(): StoreState {
  return { sets: [], activeSet: DEMO_SET_ID, settings: { ...DEFAULT_SETTINGS }, playerCount: 2, players: defaultPlayers() };
}

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9-]{1,40}$/.test(value) && value !== DEMO_SET_ID ? value : null;
}

function cleanQuestions(raw: unknown): Question[] {
  if (!Array.isArray(raw)) return [];
  const out: Question[] = [];
  for (const q of raw) {
    if (!plain(q)) continue;
    const choices = Array.isArray(q.choices) ? q.choices.filter((c): c is string => typeof c === "string") : undefined;
    const cand: Question = choices ? { question: String(q.question ?? ""), answer: String(q.answer ?? ""), choices } : { question: String(q.question ?? ""), answer: String(q.answer ?? "") };
    if (validateSetDraft("x", [cand]).length) continue;
    out.push(sanitizeQuestion(cand));
  }
  return out.slice(0, 500);
}

/** Parses the stored state. Strict on schema and version; tolerant per set. */
export function parseState(raw: string): StoreState | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!plain(data) || data.schema !== STORE_SCHEMA || data.version !== STORE_VERSION) return null;
  const base = emptyState();
  const ids = new Set<string>();
  if (Array.isArray(data.sets)) {
    for (const s of data.sets) {
      if (base.sets.length >= MAX_SETS) break;
      if (!plain(s)) continue;
      const questions = cleanQuestions(s.questions);
      const name = cleanSetName(s.name);
      if (!questions.length || !name) continue;
      let id = cleanId(s.id) ?? "s" + base.sets.length;
      while (ids.has(id)) id += "x";
      ids.add(id);
      base.sets.push({ id, name, questions });
    }
  }
  if (typeof data.activeSet === "string" && (data.activeSet === DEMO_SET_ID || ids.has(data.activeSet))) base.activeSet = data.activeSet;
  base.settings = sanitizeSettings(data.settings);
  const count = typeof data.playerCount === "number" ? Math.round(data.playerCount) : 2;
  base.playerCount = Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, count));
  if (Array.isArray(data.players)) {
    const players = base.players.map((p, i) => {
      const r = data.players as unknown[];
      const q = plain(r[i]) ? (r[i] as Record<string, unknown>) : {};
      const key = normalizeKey(q.key);
      return { name: cleanPlayerName(q.name), color: p.color, key: key ?? p.key };
    });
    if (keyDuplicates(players.map((p) => p.key)).length === 0) base.players = players;
    else base.players = players.map((p, i) => ({ ...p, key: DEFAULT_KEYS[i] }));
  }
  return base;
}

export function serializeState(state: StoreState): string {
  return JSON.stringify({
    schema: STORE_SCHEMA,
    version: STORE_VERSION,
    activeSet: state.activeSet,
    settings: state.settings,
    playerCount: state.playerCount,
    players: state.players.map(({ name, key }) => ({ name, key })),
    sets: state.sets.map((s) => ({ id: s.id, name: s.name, questions: s.questions })),
  });
}

export function loadState(storage: Pick<Storage, "getItem"> | null): { state: StoreState; status: LoadStatus } {
  if (!storage) return { state: emptyState(), status: "blocked" };
  let raw: string | null;
  try {
    raw = storage.getItem(STORE_KEY);
  } catch {
    return { state: emptyState(), status: "blocked" };
  }
  if (raw === null) return { state: emptyState(), status: "empty" };
  const state = parseState(raw);
  return state ? { state, status: "ok" } : { state: emptyState(), status: "corrupt" };
}

export function saveState(storage: Pick<Storage, "setItem"> | null, state: StoreState): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORE_KEY, serializeState(state));
    return true;
  } catch {
    return false;
  }
}

/** Removes only consolecheat-quizshow-v1. */
export function resetStore(storage: Pick<Storage, "removeItem">): boolean {
  try {
    storage.removeItem(STORE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function newId(): string {
  return "s" + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
}
