"use client";

import { useState } from "react";
import { playableQuestions, parseQuizQuestions, safeSourceUrl, scoreLine } from "@/lib/quiz";
import { BuilderOnlyNote } from "./builder-only-note";

/**
 * Quiz (SC-1121): questions asked one at a time, the right answer marked after
 * a pick, an explanation and source link, and a score at the end.
 *
 * Everything happens in this component's own state. A pick is never sent,
 * saved or counted anywhere: no request, no CRM entry, no form submission.
 *
 * LIVE SITE: a quiz with nothing playable renders nothing at all (landmine 16).
 * BUILDER: says what is missing, inside BuilderOnlyNote.
 *
 * Right and wrong are shown with a word and a symbol as well as colour.
 */

type Props = {
  settings: Record<string, string>;
  liveSite?: boolean;
};

export function QuizModule({ settings, liveSite = false }: Props) {
  const all = parseQuizQuestions(settings.questions);
  const questions = playableQuestions(all);
  const title = (settings.title || "").trim();
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState(0);

  if (questions.length === 0) {
    return (
      <BuilderOnlyNote liveSite={liveSite}>
        {all.length === 0
          ? "Add questions in this module's settings to build the quiz."
          : "None of this quiz's questions can be shown yet: each needs question text, at least two answers and a right answer."}
      </BuilderOnlyNote>
    );
  }

  const total = questions.length;
  // The builder can remove questions while one is open; never read past the end.
  const finished = index >= total;
  const skipped = all.length - total;

  const restart = () => {
    setIndex(0);
    setPicked(null);
    setScore(0);
  };

  const heading = title ? <h3 className="builder-quiz-title">{title}</h3> : null;

  if (finished) {
    return (
      <div className="builder-quiz" data-state="done">
        {heading}
        <p className="builder-quiz-score" role="status">{scoreLine(score, total)}</p>
        <button type="button" className="builder-quiz-button" onClick={restart}>Play again</button>
      </div>
    );
  }

  const q = questions[index];
  const answered = picked !== null;
  const source = safeSourceUrl(q.sourceUrl);

  const choose = (answerIndex: number) => {
    if (answered) return;
    setPicked(answerIndex);
    if (answerIndex === q.correct) setScore((s) => s + 1);
  };

  return (
    <div className="builder-quiz" data-state={answered ? "answered" : "asking"}>
      {heading}
      <p className="builder-quiz-progress">Question {index + 1} of {total}</p>
      <p className="builder-quiz-question" id={`${q.id}-text`}>{q.question}</p>
      <div className="builder-quiz-answers" role="group" aria-labelledby={`${q.id}-text`}>
        {q.answers.map((answer, answerIndex) => {
          const isRight = answerIndex === q.correct;
          const isPicked = answerIndex === picked;
          const mark = !answered ? "" : isRight ? "right" : isPicked ? "wrong" : "";
          return (
            <button
              key={answerIndex}
              type="button"
              className={`builder-quiz-answer${mark ? ` is-${mark}` : ""}`}
              data-mark={mark || undefined}
              aria-disabled={answered || undefined}
              onClick={() => choose(answerIndex)}
            >
              <span className="builder-quiz-answer-text">{answer}</span>
              {mark === "right" ? <span className="builder-quiz-flag">✓ Right</span> : null}
              {mark === "wrong" ? <span className="builder-quiz-flag">✗ Wrong</span> : null}
            </button>
          );
        })}
      </div>
      {answered ? (
        <div className="builder-quiz-after" role="status">
          {q.explanation.trim() ? <p className="builder-quiz-explanation">{q.explanation}</p> : null}
          {source ? (
            <p className="builder-quiz-source">
              <a href={source} target="_blank" rel="noopener noreferrer">{q.sourceLabel.trim() || "Source"}</a>
            </p>
          ) : null}
          <button type="button" className="builder-quiz-button" onClick={() => { setIndex(index + 1); setPicked(null); }}>
            Next question
          </button>
        </div>
      ) : null}
      {skipped > 0 ? (
        <BuilderOnlyNote liveSite={liveSite}>
          {skipped} unfinished question{skipped === 1 ? " is" : "s are"} not shown. Each needs question text, at least two answers and a right answer.
        </BuilderOnlyNote>
      ) : null}
    </div>
  );
}
