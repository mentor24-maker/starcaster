"use client";

import { Fragment } from "react";
import type { BuilderTemplateModule } from "@/lib/builder-template";
import { BuilderModuleField } from "./builder-module-field";
import { BuilderSchemaModuleSettings, type BuilderSettingsSchema } from "./builder-settings-schema";
import {
  QUIZ_MAX_ANSWERS,
  QUIZ_MAX_QUESTIONS,
  QUIZ_MIN_ANSWERS,
  blankQuestion,
  parseQuizQuestions,
  questionProblem,
  serializeQuizQuestions,
  type QuizQuestion
} from "@/lib/quiz";

type Props = {
  module: BuilderTemplateModule;
  onUpdateModule: (updater: (current: BuilderTemplateModule) => BuilderTemplateModule) => void;
};

/**
 * Settings for Quiz (SC-1121): an optional title and the question list. Each
 * question has its text, two to six answers with one marked right, an
 * explanation and an optional source link. The list is kept as one JSON string
 * in the module's settings and can be added to, removed from and reordered.
 *
 * Built like News Headlines' feed list: a bare item manager on the lattice
 * (`data-lattice-pairs`) inside the schema generator.
 */
const RENDERS_VIA = "QuizModule (builder-quiz-module.tsx)";

export function BuilderQuizModuleSettings({ module, onUpdateModule }: Props) {
  const questions = parseQuizQuestions(module.settings.questions);

  // Build the next list from the module as the updater receives it, not from
  // the list captured at render, so two quick edits cannot undo each other.
  const change = (edit: (list: QuizQuestion[]) => QuizQuestion[]) =>
    onUpdateModule((current) => ({
      ...current,
      settings: { ...current.settings, questions: serializeQuizQuestions(edit(parseQuizQuestions(current.settings.questions))) }
    }));
  const editQuestion = (index: number, patch: Partial<QuizQuestion>) =>
    change((list) => list.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  const editAnswer = (index: number, answerIndex: number, text: string) =>
    change((list) => list.map((q, i) => (i === index ? { ...q, answers: q.answers.map((a, j) => (j === answerIndex ? text : a)) } : q)));
  const addAnswer = (index: number) =>
    change((list) => list.map((q, i) => (i === index && q.answers.length < QUIZ_MAX_ANSWERS ? { ...q, answers: [...q.answers, ""] } : q)));
  const removeAnswer = (index: number, answerIndex: number) =>
    change((list) =>
      list.map((q, i) => {
        if (i !== index || q.answers.length <= QUIZ_MIN_ANSWERS) return q;
        const answers = q.answers.filter((_, j) => j !== answerIndex);
        // The right-answer pointer follows its answer; removing it falls back to the first.
        const correct = answerIndex === q.correct ? 0 : answerIndex < q.correct ? q.correct - 1 : q.correct;
        return { ...q, answers, correct };
      })
    );
  const move = (index: number, by: number) =>
    change((list) => {
      const to = index + by;
      if (to < 0 || to >= list.length) return list;
      const next = list.slice();
      [next[index], next[to]] = [next[to], next[index]];
      return next;
    });

  const schema: BuilderSettingsSchema = {
    axes: [
      {
        title: "Content",
        strips: [
          [
            {
              key: "title",
              label: "Quiz Title",
              width: "text-md",
              control: "text",
              fallback: "",
              rendersVia: RENDERS_VIA
            }
          ],
          [
            {
              key: "questions",
              label: "Questions",
              width: "full",
              control: "custom",
              bare: true,
              render: () => (
                <>
                  <div className="builder-schema-group-title">Questions</div>
                  {questions.length === 0 ? (
                    <p className="builder-quiz-settings__hint">
                      No questions yet. Add one, type the question and its answers, and tick the right one.
                    </p>
                  ) : null}
                  <div className="builder-cards-panel-fields builder-cards-panel-fields--stacked" data-lattice-pairs="1">
                    {questions.map((q, index) => {
                      const problem = questionProblem(q);
                      return (
                        <Fragment key={q.id}>
                          <div className="builder-card-editor-head">
                            <span className="builder-card-editor-name">Question {index + 1}</span>
                            <div className="builder-item-grid-actions">
                              <button type="button" className="builder-icon-button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move question ${index + 1} up`} title="Move up">↑</button>
                              <button type="button" className="builder-icon-button" onClick={() => move(index, 1)} disabled={index === questions.length - 1} aria-label={`Move question ${index + 1} down`} title="Move down">↓</button>
                              <button type="button" className="builder-icon-button builder-icon-button-danger" onClick={() => change((list) => list.filter((_, i) => i !== index))} aria-label={`Remove question ${index + 1}`} title="Remove">✕</button>
                            </div>
                          </div>
                          {problem ? <p className="builder-quiz-settings__hint">Question {index + 1} {problem}.</p> : null}
                          <BuilderModuleField label="Question" width="text-md" className="builder-card-field--a">
                            <input
                              type="text"
                              aria-label={`Question ${index + 1} text`}
                              placeholder="The question"
                              value={q.question}
                              onChange={(event) => editQuestion(index, { question: event.target.value })}
                            />
                          </BuilderModuleField>
                          {q.answers.map((answer, answerIndex) => (
                            <BuilderModuleField key={answerIndex} label={`Answer ${answerIndex + 1}`} width="text-md" className="builder-card-field--b">
                              <div className="builder-quiz-settings__answer">
                                <input
                                  type="radio"
                                  name={`${module.id}-${q.id}-right`}
                                  aria-label={`Answer ${answerIndex + 1} of question ${index + 1} is the right one`}
                                  title="The right answer"
                                  checked={q.correct === answerIndex}
                                  onChange={() => editQuestion(index, { correct: answerIndex })}
                                />
                                <input
                                  type="text"
                                  aria-label={`Question ${index + 1} answer ${answerIndex + 1}`}
                                  placeholder={q.correct === answerIndex ? "The right answer" : "A wrong answer"}
                                  value={answer}
                                  onChange={(event) => editAnswer(index, answerIndex, event.target.value)}
                                />
                                <button
                                  type="button"
                                  className="builder-icon-button"
                                  disabled={q.answers.length <= QUIZ_MIN_ANSWERS}
                                  onClick={() => removeAnswer(index, answerIndex)}
                                  aria-label={`Remove answer ${answerIndex + 1} of question ${index + 1}`}
                                  title="Remove answer"
                                >
                                  ✕
                                </button>
                              </div>
                            </BuilderModuleField>
                          ))}
                          <button
                            type="button"
                            className="secondary-button"
                            disabled={q.answers.length >= QUIZ_MAX_ANSWERS}
                            onClick={() => addAnswer(index)}
                          >
                            Add Answer
                          </button>
                          <BuilderModuleField label="Explanation" width="text-md" className="builder-card-field--b">
                            <input
                              type="text"
                              aria-label={`Question ${index + 1} explanation`}
                              placeholder="Shown after the visitor answers"
                              value={q.explanation}
                              onChange={(event) => editQuestion(index, { explanation: event.target.value })}
                            />
                          </BuilderModuleField>
                          <BuilderModuleField label="Source Label" width="text-md" className="builder-card-field--b">
                            <input
                              type="text"
                              aria-label={`Question ${index + 1} source label`}
                              placeholder="Optional, e.g. BBC News"
                              value={q.sourceLabel}
                              onChange={(event) => editQuestion(index, { sourceLabel: event.target.value })}
                            />
                          </BuilderModuleField>
                          <BuilderModuleField label="Source Address" width="text-md" className="builder-card-field--b">
                            <input
                              type="text"
                              aria-label={`Question ${index + 1} source address`}
                              placeholder="Optional, https://…"
                              value={q.sourceUrl}
                              onChange={(event) => editQuestion(index, { sourceUrl: event.target.value })}
                            />
                          </BuilderModuleField>
                        </Fragment>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={questions.length >= QUIZ_MAX_QUESTIONS}
                    onClick={() => change((list) => [...list, blankQuestion()])}
                  >
                    Add Question
                  </button>
                </>
              )
            }
          ]
        ]
      }
    ]
  };

  return (
    <div className="builder-quiz-settings">
      <BuilderSchemaModuleSettings schema={schema} module={module} onUpdateModule={onUpdateModule} />
    </div>
  );
}
