import { describe, expect, it } from "vitest";
import { parseQuizQuestions, playableQuestions, questionProblem, safeSourceUrl, scoreLine, serializeQuizQuestions } from "./quiz";

const q = (over: Record<string, unknown> = {}) => ({ id: "a", question: "Q?", answers: ["x", "y", "z"], correct: 1, explanation: "", sourceLabel: "", sourceUrl: "", ...over });

describe("quiz questions", () => {
  it("reads bad input as an empty list", () => {
    expect(parseQuizQuestions("not json")).toEqual([]);
    expect(parseQuizQuestions(undefined)).toEqual([]);
    expect(parseQuizQuestions("{}")).toEqual([]);
  });

  it("round-trips and keeps the right answer", () => {
    const list = parseQuizQuestions(serializeQuizQuestions([q()]));
    expect(list[0].correct).toBe(1);
    expect(list[0].answers).toEqual(["x", "y", "z"]);
  });

  it("repairs an out-of-range right answer and a short answer list", () => {
    const [a] = parseQuizQuestions([{ question: "Q", answers: ["only"], correct: 9 }]);
    expect(a.answers.length).toBe(2);
    expect(a.correct).toBe(0);
  });

  it("drops blank answers and moves the right-answer pointer with them", () => {
    const [p] = playableQuestions([q({ answers: ["", "a", "", "b"], correct: 3 })]);
    expect(p.answers).toEqual(["a", "b"]);
    expect(p.correct).toBe(1);
  });

  it("leaves out a question that cannot be answered or marked", () => {
    expect(playableQuestions([q({ question: " " })])).toHaveLength(0);
    expect(playableQuestions([q({ answers: ["a", ""], correct: 0 })])).toHaveLength(0);
    expect(playableQuestions([q({ answers: ["a", "", "b"], correct: 1 })])).toHaveLength(0);
  });

  it("says why a question will not be shown", () => {
    expect(questionProblem(q())).toBeNull();
    expect(questionProblem(q({ question: "" }))).toMatch(/no question text/);
  });

  it("only links to web addresses or paths on the site", () => {
    expect(safeSourceUrl("https://a.test/x")).toBe("https://a.test/x");
    expect(safeSourceUrl("/about")).toBe("/about");
    expect(safeSourceUrl("javascript:alert(1)")).toBe("");
    expect(safeSourceUrl("//evil.test")).toBe("");
  });

  it("words the score", () => {
    expect(scoreLine(4, 5)).toBe("You got 4 of 5");
  });
});
