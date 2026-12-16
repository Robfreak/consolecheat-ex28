# Couch-Quizshow mit Gamepad-Buzzern · consolecheat-ex28

Quizshow für die Couch: 2 bis 4 Spieler oder Teams buzzern mit Controller oder Tastatur. Wer zuerst drückt, antwortet, und der Spielleiter wertet aus. Teil der consolecheat-Werkzeuge. Inoffiziell, nicht von Sony.

**Live:** https://robfreak.github.io/consolecheat-ex28/ (nachdem GitHub Pages eingeschaltet ist, siehe unten)

## Spieler und Buzzer

- 2–4 Spieler oder Teams, je mit Name (getrimmt, höchstens 24 Zeichen) und fester Farbe.
- Jeder Spieler hat eine Tastatur-Taste. Standard: **A, L, Z, M**. Zum Ändern den Tasten-Knopf drücken und dann die neue Taste. Doppelte Tasten und die Tasten des Spielleiters (Leertaste, R, F, Esc) werden abgelehnt.
- Alternativ ein Controller: **„Controller zuordnen“** drücken und dann eine beliebige Taste am Controller. Angezeigt werden Index und ID des Controllers. Ein Controller gehört nur einem Spieler. Die Tastatur-Taste bleibt zusätzlich nutzbar.
- Optional ein eigener Controller für den Spielleiter: × = frei/weiter, ○ = richtig, □ = falsch, △ = Pause.
- Wird ein zugeordneter Controller getrennt, erscheint ein Hinweis; der Spieler kann neu zugeordnet werden oder die Taste nutzen.

## Ablauf

1. Der Spielleiter startet das Spiel. Die Frage wird gezeigt; die Buzzer sind während der **Lesezeit** gesperrt (Standard **3 s**, 0–30 s, 0 = nur per Hand).
2. Nach der Lesezeit oder wenn der Spielleiter „Buzzer frei“ drückt (Leertaste), sind die Buzzer frei.
3. Der erste gültige Buzz gewinnt. Zeitstempel: `performance.now()` bzw. `event.timeStamp` bei Tastendrücken. Alle Buzzes eines Frames werden gemeinsam ausgewertet.
4. Die **Antwortzeit** läuft (Standard **10 s**, 3–60 s). Der Spielleiter wertet **richtig** (Standard +1, 1–10) oder **falsch** (Standard 0 Abzug, 0–10). Läuft die Zeit ab, zählt das als falsch.
5. Bei falsch ist dieser Spieler für die restliche Frage gesperrt, die anderen dürfen wieder buzzern („Buzzer frei“). Sind alle gesperrt, wird die Antwort aufgelöst.
6. Die Antwort wird gezeigt; weiter zur nächsten Frage. Am Ende gibt es die Rangliste.

**Gleichstandsregel:** Gewinnt der Buzz mit dem frühesten Zeitstempel. Sind die Zeitstempel gleich, gewinnt die kleinere laufende Nummer (Reihenfolge des Eintreffens). Ist auch die gleich, gewinnt der kleinere Spielerindex. Gesperrte Spieler werden ignoriert.

**Fehlstart:** Wer vor „Buzzer frei“ buzzert, wird gesperrt: Standard **1,5 s** (0,5–10 s) oder für die ganze Frage (einstellbar). Die Sperre wird sichtbar angezeigt. Ein Buzz, dessen Zeitstempel vor „Buzzer frei“ liegt, zählt auch dann als Fehlstart, wenn er erst danach verarbeitet wird.

**Rangliste:** Höchste Punktzahl zuerst. Gleiche Punktzahlen teilen sich den Platz (1, 2, 2, 4); bei Gleichstand bleibt die Spielerreihenfolge.

**Pause:** Esc pausiert und setzt fort; Uhren stehen während der Pause still. Buzzes in der Pause zählen nicht.

**Ton:** Optional, lokal per WebAudio erzeugt, abschaltbar. Der AudioContext entsteht erst bei der ersten Nutzergeste.

## Fragensets

- Mitgeliefert ist ein **Demo-Set mit 10 eigenen Beispielfragen** (DE/EN), sichtbar so gekennzeichnet.
- Fragen mit offener Antwort (der Spielleiter entscheidet) oder mit 2–4 Antwortmöglichkeiten.
- Editor: Sets anlegen, bearbeiten, Fragen verschieben und löschen (höchstens 20 eigene Sets).
- Fragen mischen (optional).
- JSON-Import/-Export. Schema:

```json
{
  "schema": "consolecheat-quizshow-set",
  "version": 1,
  "sets": [
    {
      "name": "Mein Set",
      "questions": [
        { "question": "Frage?", "answer": "Antwort" },
        { "question": "Frage?", "answer": "B", "choices": ["A", "B", "C"] }
      ]
    }
  ]
}
```

Angenommen werden auch ein einzelnes Set `{ "name"?, "questions": [...] }` und eine reine Fragenliste `[...]`. Grenzen: **1 MB** pro Datei, **500 Fragen** pro Import. Name höchstens 60, Frage höchstens 300, Antwort höchstens 200 Zeichen. Bei Antwortmöglichkeiten muss die richtige Antwort enthalten sein. Fehler nennen den Pfad (z. B. `sets[0].questions[2].answer`). Der Import ist atomar: Bei einem Fehler wird nichts übernommen.

## Speicher

Eigener Schlüssel `consolecheat-quizshow-v1`: `{ schema: "consolecheat-quizshow", version: 1, activeSet, settings, playerCount, players: [{ name, key }], sets: [{ id, name, questions }] }`. Controller-Zuordnungen gelten nur für die Sitzung. Unlesbares oder eine andere Version fällt auf die Standardwerte zurück (mit Hinweis). Der Löschknopf unter Datenschutz entfernt nur diesen Schlüssel.

## Steuerung

- Spielleiter: Leertaste = Buzzer frei / nächste Frage, R = richtig, F = falsch, Esc = Pause.
- In Textfeldern, Textareas, Auswahllisten und Schiebereglern lösen Tasten nichts aus (weder Kürzel noch Buzzer). Auf Knöpfen löst die Leertaste den Knopf aus.
- Controller: Der erste Abruf eines Controllers (beim Laden, nach Reconnect oder bei einem anderen Controller im selben Slot) löst nichts aus, auch wenn eine Taste gehalten wird (`pollPads`, gleiches Muster wie `pollPad` in consolecheat-ex15). Ein Buzz braucht einen frischen Tastendruck. Solange ein Formularfeld den Fokus hat, wirken keine Controller-Buzzes.

## Offline

Keine Anfragen an Dritte: Schriften kommen per `@fontsource` (nur woff2) vom selben Host. `scripts/check-dist.mjs` prüft den Build.

## Entwickeln

```
npm ci
npm test        # node --experimental-strip-types --test src/quizshow/*.test.ts
npm run build   # tsc, vite build, check-dist
npm run preview # http://localhost:4280/consolecheat-ex28/
```

Code in `src/quizshow/`. Base-Pfad `/consolecheat-ex28/`.

## GitHub Pages

Der Workflow `.github/workflows/pages.yml` testet, baut und veröffentlicht `dist/` auf den Branch `gh-pages`. Einmalig in den Repo-Einstellungen: **Settings → Pages → Deploy from a branch → `gh-pages` / `(root)`**.
