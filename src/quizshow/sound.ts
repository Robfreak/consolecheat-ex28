// Locally generated sound cues (WebAudio). The AudioContext is created only on the first user gesture.

export type Cue = "armed" | "buzz" | "falseStart" | "correct" | "wrong" | "timeout" | "end";

let ctx: AudioContext | null = null;

type AudioCtor = typeof AudioContext;

function ctor(): AudioCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Call from a user gesture (click or keydown). Safe to call repeatedly. */
export function unlockAudio(): void {
  try {
    if (!ctx) {
      const C = ctor();
      if (!C) return;
      ctx = new C();
    }
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  } catch {
    ctx = null;
  }
}

export function audioReady(): boolean {
  return !!ctx;
}

const NOTES: Record<Cue, { f: number; d: number; type: OscillatorType; gap?: number }[]> = {
  armed: [{ f: 880, d: 0.12, type: "square" }],
  buzz: [{ f: 520, d: 0.18, type: "sawtooth" }],
  falseStart: [{ f: 180, d: 0.3, type: "sawtooth" }],
  correct: [
    { f: 660, d: 0.1, type: "triangle" },
    { f: 990, d: 0.18, type: "triangle" },
  ],
  wrong: [{ f: 220, d: 0.3, type: "square" }],
  timeout: [
    { f: 440, d: 0.1, type: "square" },
    { f: 330, d: 0.2, type: "square" },
  ],
  end: [
    { f: 523, d: 0.12, type: "triangle" },
    { f: 659, d: 0.12, type: "triangle" },
    { f: 784, d: 0.25, type: "triangle" },
  ],
};

export function playCue(cue: Cue, enabled: boolean): void {
  if (!enabled || !ctx) return;
  try {
    let t = ctx.currentTime;
    for (const n of NOTES[cue]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type;
      osc.frequency.value = n.f;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + n.d);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + n.d + 0.02);
      t += n.d + 0.03;
    }
  } catch {
    // Sound is optional; ignore audio errors.
  }
}
