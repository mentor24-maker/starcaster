/**
 * Quiz module (`quiz`, SC-1121) — the saved question list, the limits, and
 * the scoring, shared by the settings panel and the playable module.
 *
 * Nothing here talks to a server: a visitor's picks and score live only in
 * the page they are looking at.
 */

export const QUIZ_MAX_QUESTIONS = 50;
export const QUIZ_MIN_ANSWERS = 2;
export const QUIZ_MAX_ANSWERS = 6;

export type QuizQuestion = {
  id: string;
  question: string;
  answers: string[];
  /** Index into `answers` of the one right answer. */
  correct: number;
  explanation: string;
  sourceLabel: string;
  sourceUrl: string;
};

let counter = 0;
function newId(): string {
  counter += 1;
  return `q${Date.now().toString(36)}${counter}`;
}

export function blankQuestion(): QuizQuestion {
  return { id: newId(), question: "", answers: ["", ""], correct: 0, explanation: "", sourceLabel: "", sourceUrl: "" };
}

/** The saved list (a JSON string in module settings) as rows. Bad input is an empty list. */
export function parseQuizQuestions(raw: unknown): QuizQuestion[] {
  let list: unknown = raw;
  if (typeof list === "string") {
    try { list = JSON.parse(list); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((row): row is Record<string, unknown> => !!row && typeof row === "object")
    .slice(0, QUIZ_MAX_QUESTIONS)
    .map((row, index) => {
      const answers = (Array.isArray(row.answers) ? row.answers : [])
        .slice(0, QUIZ_MAX_ANSWERS)
        .map((a) => String(a ?? ""));
      while (answers.length < QUIZ_MIN_ANSWERS) answers.push("");
      const asNumber = Number(row.correct);
      const correct = Number.isInteger(asNumber) && asNumber >= 0 && asNumber < answers.length ? asNumber : 0;
      return {
        id: String(row.id ?? "") || `q-${index}`,
        question: String(row.question ?? ""),
        answers,
        correct,
        explanation: String(row.explanation ?? ""),
        sourceLabel: String(row.sourceLabel ?? ""),
        sourceUrl: String(row.sourceUrl ?? "")
      };
    });
}

export function serializeQuizQuestions(questions: QuizQuestion[]): string {
  return JSON.stringify(questions.slice(0, QUIZ_MAX_QUESTIONS));
}

/**
 * Questions a visitor can actually be asked: it has words, and at least two
 * answers with words. Empty answers are dropped and the right-answer pointer
 * moves with them; a question whose right answer is blank cannot be marked,
 * so it is left out rather than shown unanswerable.
 */
export function playableQuestions(questions: QuizQuestion[]): QuizQuestion[] {
  const out: QuizQuestion[] = [];
  for (const q of questions) {
    if (!q.question.trim()) continue;
    const kept: string[] = [];
    let correct = -1;
    q.answers.forEach((answer, index) => {
      if (!answer.trim()) return;
      if (index === q.correct) correct = kept.length;
      kept.push(answer);
    });
    if (kept.length < QUIZ_MIN_ANSWERS || correct < 0) continue;
    out.push({ ...q, answers: kept, correct });
  }
  return out;
}

/** What is wrong with a question, in words for the person building it. Null when fine. */
export function questionProblem(q: QuizQuestion): string | null {
  if (!q.question.trim()) return "has no question text, so it will not be shown";
  const filled = q.answers.filter((a) => a.trim()).length;
  if (filled < QUIZ_MIN_ANSWERS) return "needs at least two answers, so it will not be shown";
  if (!q.answers[q.correct]?.trim()) return "has a blank right answer, so it will not be shown";
  return null;
}

/** A link a visitor may be sent to: a web address or a path on this site. Anything else is dropped. */
export function safeSourceUrl(raw: string): string {
  const value = String(raw || "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  return "";
}

export function scoreLine(score: number, total: number): string {
  return `You got ${score} of ${total}`;
}
