import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { copy, fill, initialLang, isLang } from "./messages.ts";

function shape(value: unknown, path = ""): string[] {
  if (typeof value === "string") return [path + ":" + [...value.matchAll(/\{([A-Za-z0-9]+)\}/g)].map((m) => m[1]).sort().join(",")];
  if (value && typeof value === "object") return Object.keys(value).sort().flatMap((key) => shape((value as Record<string, unknown>)[key], path + "." + key));
  return [path + ":?"];
}

test("German and English have the same keys and placeholders", () => {
  assert.deepEqual(shape(copy.de), shape(copy.en));
  for (const lang of ["de", "en"] as const) for (const line of shape(copy[lang])) assert.ok(!line.endsWith(":?"), line);
});

test("German is the default language", () => {
  assert.equal(initialLang(null), "de");
  assert.equal(initialLang("fr"), "de");
  assert.equal(initialLang("en"), "en");
  assert.ok(isLang("de"));
  assert.equal(fill("{a} und {b}", { a: 1 }), "1 und {b}");
});

test("import errors and storage note are complete", () => {
  for (const lang of ["de", "en"] as const) {
    assert.equal(Object.keys(copy[lang].issues).length, 12);
    assert.equal(new Set(Object.values(copy[lang].issues)).size, 12, "every import error has its own message");
    assert.match(copy[lang].storageNote, /consolecheat-quizshow-v1/);
    assert.match(copy[lang].demoName, /Beispiel|example/);
  }
});

test("the quiz show wires a11y, pad polling and shortcut guards as specified", () => {
  const ui = readFileSync(new URL("./QuizShow.tsx", import.meta.url), "utf8");
  assert.match(ui, /aria-live="polite"/);
  assert.match(ui, /role="alert"/);
  assert.match(ui, /pollPads\(readPads\(\), memoryRef\.current\)/);
  assert.match(ui, /isFormControl\(active/);
  assert.match(ui, /hostShortcut\(event, target/);
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  assert.match(css, /prefers-reduced-motion/);
  const sound = readFileSync(new URL("./sound.ts", import.meta.url), "utf8");
  assert.match(sound, /export function unlockAudio/);
});
