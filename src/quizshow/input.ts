// Host keyboard shortcuts with guards for form controls.

export type KeyTarget = { tagName?: string; isContentEditable?: boolean; type?: string } | null | undefined;

function tag(el: KeyTarget): string {
  return el?.tagName ? el.tagName.toUpperCase() : "";
}

/** Text fields, textareas, selects, sliders and editable content: no shortcuts and no keyboard buzzers. */
export function isFormControl(el: KeyTarget): boolean {
  if (!el || !el.tagName) return false;
  const t = tag(el);
  if (el.isContentEditable) return true;
  if (t === "TEXTAREA" || t === "SELECT") return true;
  if (t !== "INPUT") return false;
  const type = (el.type ?? "text").toLowerCase();
  return !["checkbox", "radio", "button", "submit", "reset", "file", "color"].includes(type);
}

export type ShortcutKey = {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
};

export type HostShortcut = "space" | "correct" | "wrong" | "pause" | null;

/**
 * Host shortcuts: Space = arm / next, R = correct, F = wrong, Esc = pause/resume.
 * Nothing fires in text fields, selects or sliders, with Ctrl/Cmd/Alt, or on key repeat.
 * On a focused button or link, Space activates that control instead.
 */
export function hostShortcut(e: ShortcutKey, target: KeyTarget): HostShortcut {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return null;
  if (isFormControl(target)) return null;
  if (e.key === " " || e.code === "Space") return tag(target) === "BUTTON" || tag(target) === "A" || tag(target) === "SUMMARY" ? null : "space";
  const k = e.key.toLowerCase();
  if (k === "r") return "correct";
  if (k === "f") return "wrong";
  if (e.key === "Escape" || e.key === "Esc") return "pause";
  return null;
}

/** True if a keyboard buzzer press may count (not in a form control, no modifier, no auto-repeat). */
export function buzzerKeyAllowed(e: ShortcutKey, target: KeyTarget): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return false;
  return !isFormControl(target);
}
