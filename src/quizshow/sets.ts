// Question sets: built-in demo set, validation of imported JSON, export.
//
// Import/export schema (documented in the README):
// {
//   "schema": "consolecheat-quizshow-set",
//   "version": 1,
//   "sets": [
//     { "name": "Mein Set", "questions": [
//       { "question": "…", "answer": "…", "choices": ["…", "…"] }   // choices optional: 2–4 entries incl. the answer
//     ] }
//   ]
// }
// Also accepted: a single set { "name": …, "questions": [...] } or a bare list of questions [...].
// Limits: 1 MB per file, 500 questions per import, 20 saved sets.

export type Question = { question: string; answer: string; choices?: string[] };
export type QuestionSet = { id: string; name: string; questions: Question[]; demo?: boolean };

export const SET_SCHEMA = "consolecheat-quizshow-set";
export const SET_VERSION = 1;
export const IMPORT_MAX_BYTES = 1024 * 1024;
export const IMPORT_MAX_QUESTIONS = 500;
export const MAX_SETS = 20;
export const SET_NAME_MAX = 60;
export const QUESTION_MAX = 300;
export const ANSWER_MAX = 200;
export const MAX_CHOICES = 4;

export type IssueCode =
  | "size"
  | "empty"
  | "json"
  | "format"
  | "sets"
  | "name"
  | "questions"
  | "question"
  | "answer"
  | "choices"
  | "tooMany"
  | "tooManySets";

export type Issue = { path: string; code: IssueCode };

export type ImportResult = { ok: true; sets: { name: string; questions: Question[] }[] } | { ok: false; issues: Issue[] };

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

export function cleanSetName(value: unknown): string {
  return cleanText(value, SET_NAME_MAX);
}

/** Validates one question. Returns the cleaned question or pushes issues with paths. */
function checkQuestion(raw: unknown, path: string, issues: Issue[]): Question | null {
  if (!plain(raw)) {
    issues.push({ path, code: "question" });
    return null;
  }
  const before = issues.length;
  const question = typeof raw.question === "string" ? cleanText(raw.question, QUESTION_MAX + 1) : "";
  if (!question || question.length > QUESTION_MAX) issues.push({ path: path + ".question", code: "question" });
  const answer = typeof raw.answer === "string" ? cleanText(raw.answer, ANSWER_MAX + 1) : "";
  if (!answer || answer.length > ANSWER_MAX) issues.push({ path: path + ".answer", code: "answer" });
  let choices: string[] | undefined;
  if (raw.choices !== undefined && raw.choices !== null) {
    if (!Array.isArray(raw.choices) || raw.choices.length < 2 || raw.choices.length > MAX_CHOICES) {
      issues.push({ path: path + ".choices", code: "choices" });
    } else {
      const list = raw.choices.map((c) => (typeof c === "string" ? cleanText(c, ANSWER_MAX + 1) : ""));
      const norm = list.map((c) => c.toLocaleLowerCase());
      if (list.some((c) => !c || c.length > ANSWER_MAX) || new Set(norm).size !== list.length || (answer && !norm.includes(answer.toLocaleLowerCase()))) {
        issues.push({ path: path + ".choices", code: "choices" });
      } else {
        choices = list;
      }
    }
  }
  if (issues.length !== before) return null;
  return choices ? { question, answer, choices } : { question, answer };
}

function checkQuestions(raw: unknown, path: string, issues: Issue[]): Question[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    issues.push({ path, code: "questions" });
    return [];
  }
  const out: Question[] = [];
  raw.forEach((q, i) => {
    const c = checkQuestion(q, path + "[" + i + "]", issues);
    if (c) out.push(c);
  });
  return out;
}

function checkSet(raw: unknown, path: string, fallbackName: string, issues: Issue[]): { name: string; questions: Question[] } | null {
  if (!plain(raw)) {
    issues.push({ path, code: "format" });
    return null;
  }
  const before = issues.length;
  let name = fallbackName;
  if (raw.name !== undefined) {
    name = typeof raw.name === "string" ? cleanSetName(raw.name) : "";
    if (!name) issues.push({ path: path + ".name", code: "name" });
  }
  const questions = checkQuestions(raw.questions, path + ".questions", issues);
  if (issues.length !== before) return null;
  return { name, questions };
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Parses imported JSON. Atomic: any issue means nothing is imported. */
export function parseImport(text: string, size = byteLength(text)): ImportResult {
  if (size > IMPORT_MAX_BYTES) return { ok: false, issues: [{ path: "", code: "size" }] };
  const body = text.replace(/^\uFEFF/, "");
  if (!body.trim()) return { ok: false, issues: [{ path: "", code: "empty" }] };
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return { ok: false, issues: [{ path: "", code: "json" }] };
  }
  const issues: Issue[] = [];
  let sets: { name: string; questions: Question[] }[] = [];
  if (Array.isArray(data)) {
    sets = [{ name: "Import", questions: checkQuestions(data, "questions", issues) }];
  } else if (plain(data) && (data.schema !== undefined || data.sets !== undefined)) {
    if (data.schema !== SET_SCHEMA || data.version !== SET_VERSION || !Array.isArray(data.sets)) {
      return { ok: false, issues: [{ path: "", code: "format" }] };
    }
    if (data.sets.length === 0) return { ok: false, issues: [{ path: "sets", code: "sets" }] };
    if (data.sets.length > MAX_SETS) return { ok: false, issues: [{ path: "sets", code: "tooManySets" }] };
    data.sets.forEach((s, i) => {
      const c = checkSet(s, "sets[" + i + "]", "Import " + (i + 1), issues);
      if (c) sets.push(c);
    });
  } else if (plain(data)) {
    if (data.version !== undefined && data.version !== SET_VERSION) return { ok: false, issues: [{ path: "", code: "format" }] };
    const c = checkSet(data, "", "Import", issues);
    if (c) sets = [c];
  } else {
    return { ok: false, issues: [{ path: "", code: "format" }] };
  }
  const total = sets.reduce((n, s) => n + s.questions.length, 0);
  if (total > IMPORT_MAX_QUESTIONS) issues.push({ path: "", code: "tooMany" });
  if (issues.length) return { ok: false, issues: issues.slice(0, 50) };
  return { ok: true, sets };
}

export function exportSets(sets: readonly { name: string; questions: readonly Question[] }[]): string {
  return (
    JSON.stringify(
      {
        schema: SET_SCHEMA,
        version: SET_VERSION,
        sets: sets.map((s) => ({
          name: s.name,
          questions: s.questions.map((q) => (q.choices ? { question: q.question, answer: q.answer, choices: q.choices } : { question: q.question, answer: q.answer })),
        })),
      },
      null,
      2,
    ) + "\n"
  );
}

/** Checks a set from the editor before saving. */
export function validateSetDraft(name: string, questions: readonly { question: string; answer: string; choices?: string[] }[]): Issue[] {
  const issues: Issue[] = [];
  if (!cleanSetName(name)) issues.push({ path: "name", code: "name" });
  checkQuestions(questions, "questions", issues);
  if (questions.length > IMPORT_MAX_QUESTIONS) issues.push({ path: "questions", code: "tooMany" });
  return issues;
}

export function sanitizeQuestion(q: Question): Question {
  return q.choices ? { question: cleanText(q.question, QUESTION_MAX), answer: cleanText(q.answer, ANSWER_MAX), choices: q.choices.map((c) => cleanText(c, ANSWER_MAX)) } : { question: cleanText(q.question, QUESTION_MAX), answer: cleanText(q.answer, ANSWER_MAX) };
}

export const DEMO_SET_ID = "demo";

/**
 * Built-in demo set: own example questions, written for this tool. Only well-established,
 * easily checkable facts. Clearly marked as example questions in the UI.
 */
export const DEMO_QUESTIONS: Record<"de" | "en", Question[]> = {
  de: [
    { question: "Welche Firma stellt die PlayStation her?", answer: "Sony", choices: ["Sony", "Microsoft", "Nintendo", "Sega"] },
    { question: "Wie heißt der blaue Igel aus den Sega-Spielen?", answer: "Sonic" },
    { question: "Wie viele Felder hat ein klassisches Tic-Tac-Toe-Brett?", answer: "9", choices: ["6", "8", "9", "12"] },
    { question: "Aus wie vielen Quadraten besteht ein Tetromino in Tetris?", answer: "4" },
    { question: "Welche Firma hat die Xbox entwickelt?", answer: "Microsoft" },
    { question: "Wie heißt der Klempner mit der roten Mütze in den Mario-Spielen?", answer: "Mario" },
    { question: "Welche Farbe hat Pac-Man?", answer: "Gelb", choices: ["Rot", "Blau", "Gelb", "Grün"] },
    { question: "Wie heißt Nintendos Konsole, die sich als Handheld und am Fernseher nutzen lässt und 2017 erschien?", answer: "Nintendo Switch" },
    { question: "Wie viele Seiten hat ein normaler Spielwürfel?", answer: "6" },
    { question: "Wie heißt der grüne Dinosaurier aus den Mario-Spielen, auf dem Mario manchmal reitet?", answer: "Yoshi" },
  ],
  en: [
    { question: "Which company makes the PlayStation?", answer: "Sony", choices: ["Sony", "Microsoft", "Nintendo", "Sega"] },
    { question: "What is the name of the blue hedgehog in the Sega games?", answer: "Sonic" },
    { question: "How many squares does a classic tic-tac-toe board have?", answer: "9", choices: ["6", "8", "9", "12"] },
    { question: "How many squares make up a tetromino in Tetris?", answer: "4" },
    { question: "Which company developed the Xbox?", answer: "Microsoft" },
    { question: "What is the name of the plumber with the red cap in the Mario games?", answer: "Mario" },
    { question: "What colour is Pac-Man?", answer: "Yellow", choices: ["Red", "Blue", "Yellow", "Green"] },
    { question: "What is the name of Nintendo's console, released in 2017, that works as a handheld and on a TV?", answer: "Nintendo Switch" },
    { question: "How many sides does a standard game die have?", answer: "6" },
    { question: "Which Nintendo character is a green dinosaur that Mario sometimes rides?", answer: "Yoshi" },
  ],
};
