// Buzzer assignment helpers: keyboard keys per player and the multi-pad poll.

export const DEFAULT_KEYS = ["a", "l", "z", "m"] as const;

/** Keys reserved for the host: Space (arm/next), R (correct), F (wrong), Escape (pause). */
export const HOST_KEYS = [" ", "r", "f", "escape"] as const;

/** Normalizes a keyboard key to a lowercase single character, or null if not allowed. */
export function normalizeKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const k = value.length === 1 ? value.toLowerCase() : value === "Spacebar" ? " " : "";
  if (!k) return null;
  if (/[\u0000-\u001f\u007f]/.test(k)) return null;
  return k;
}

/** Indices of players whose key is used by another player (case-insensitive). */
export function keyDuplicates(keys: readonly string[]): number[] {
  const out: number[] = [];
  keys.forEach((k, i) => {
    const n = k.toLowerCase();
    if (keys.some((o, j) => j !== i && o.toLowerCase() === n)) out.push(i);
  });
  return out;
}

export function isHostKey(key: string): boolean {
  return (HOST_KEYS as readonly string[]).includes(key.toLowerCase());
}

export type KeyCheck = "ok" | "invalid" | "duplicate" | "host";

/** Checks a new key for player index, against the keys of all players. */
export function checkKey(keys: readonly string[], index: number, value: string): { result: KeyCheck; key: string | null } {
  const key = normalizeKey(value);
  if (!key) return { result: "invalid", key: null };
  if (isHostKey(key)) return { result: "host", key };
  if (keys.some((k, i) => i !== index && k.toLowerCase() === key)) return { result: "duplicate", key };
  return { result: "ok", key };
}

/** Which player owns this keyboard key (only among the active players). */
export function playerForKey(keys: readonly string[], count: number, key: string): number {
  const n = key.toLowerCase();
  for (let i = 0; i < Math.min(count, keys.length); i += 1) if (keys[i].toLowerCase() === n) return i;
  return -1;
}

// ---- Gamepads -------------------------------------------------------------

export type PadLike = {
  connected?: boolean;
  index?: number;
  id?: string;
  buttons: readonly { pressed: boolean; value?: number }[];
  axes?: readonly number[];
};

export function padKey(pad: PadLike): string {
  return (pad.index ?? 0) + ":" + (pad.id ?? "");
}

/** Any button pressed (value > 0.5 counts too). Sticks are not buzzers. */
export function anyPressed(pad: PadLike): boolean {
  return pad.buttons.some((b) => !!b && (b.pressed || (b.value ?? 0) > 0.5));
}

/** Pad assignment per player: the pad key ("index:id") or null. */
export type PadMap = (string | null)[];

/**
 * Memory per pad slot: which pad was seen there and whether any button was down.
 * Same pattern as pollPad in consolecheat-ex15 (src/chiptune/gamepad.ts), kept per pad.
 */
export type PadsMemory = Record<number, { key: string; down: boolean }>;

export type PadEdge = { index: number; key: string; id: string };

/**
 * Polls every pad slot. Returns the pads with a fresh press edge (released -> any button down).
 * The first poll of a pad, the first poll after a disconnect/reconnect, and the first poll
 * after a different pad appears in that slot only record the state and emit nothing, so a
 * button held while connecting or loading never buzzes or assigns.
 */
export function pollPads(pads: readonly (PadLike | null | undefined)[] | null | undefined, memory: PadsMemory): { edges: PadEdge[]; memory: PadsMemory; connected: { index: number; key: string; id: string }[] } {
  const next: PadsMemory = {};
  const edges: PadEdge[] = [];
  const connected: { index: number; key: string; id: string }[] = [];
  (pads ?? []).forEach((pad, slot) => {
    if (!pad || pad.connected === false) return;
    const index = pad.index ?? slot;
    const key = padKey({ ...pad, index });
    const down = anyPressed(pad);
    next[index] = { key, down };
    connected.push({ index, key, id: pad.id ?? "" });
    const prev = memory[index];
    if (!prev || prev.key !== key) return;
    if (down && !prev.down) edges.push({ index, key, id: pad.id ?? "" });
  });
  return { edges, memory: next, connected };
}

/** Player whose assigned pad has this pad key, or -1. */
export function playerForPad(map: PadMap, count: number, key: string): number {
  for (let i = 0; i < Math.min(count, map.length); i += 1) if (map[i] === key) return i;
  return -1;
}

/** Assigns a pad to a player; a pad can only belong to one player. */
export function assignPad(map: PadMap, player: number, key: string): PadMap {
  return map.map((k, i) => (i === player ? key : k === key ? null : k));
}
