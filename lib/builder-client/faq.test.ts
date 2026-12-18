import { describe, expect, it } from "vitest";
import { faqFlag, initialOpenIds, parseFaqItems, serializeFaqItems, shownFaqItems, toggleOpen } from "./faq";

describe("faq items", () => {
  it("round-trips and treats bad input as empty", () => {
    const items = [{ id: "a", question: "Q?", answer: "<p>A</p>" }];
    expect(parseFaqItems(serializeFaqItems(items))).toEqual(items);
    expect(parseFaqItems("nope")).toEqual([]);
    expect(parseFaqItems(undefined)).toEqual([]);
    expect(parseFaqItems('{"a":1}')).toEqual([]);
  });
  it("hides items with no question", () => {
    const items = parseFaqItems([{ id: "a", question: "  ", answer: "x" }, { id: "b", question: "Q", answer: "" }]);
    expect(shownFaqItems(items).map((i) => i.id)).toEqual(["b"]);
  });
  it("opens the first item only when asked", () => {
    const items = parseFaqItems([{ id: "a", question: "Q" }, { id: "b", question: "R" }]);
    expect(initialOpenIds(items, true)).toEqual(["a"]);
    expect(initialOpenIds(items, false)).toEqual([]);
    expect(initialOpenIds([], true)).toEqual([]);
  });
  it("toggles, and closes the others when only one may be open", () => {
    expect(toggleOpen([], "a", false)).toEqual(["a"]);
    expect(toggleOpen(["a"], "b", false)).toEqual(["a", "b"]);
    expect(toggleOpen(["a"], "b", true)).toEqual(["b"]);
    expect(toggleOpen(["a", "b"], "a", true)).toEqual(["b"]);
  });
  it("reads settings flags", () => {
    expect(faqFlag("true")).toBe(true);
    expect(faqFlag("false")).toBe(false);
    expect(faqFlag(undefined)).toBe(false);
  });
  it("gives a repeated id a fresh one so two items never open together", () => {
    const rows = parseFaqItems(JSON.stringify([
      { id: "x", question: "A", answer: "" },
      { id: "x", question: "B", answer: "" }
    ]));
    expect(rows[0].id).toBe("x");
    expect(rows[1].id).not.toBe("x");
    // The page re-parses on every render, so the replacement must not change.
    const raw = JSON.stringify([
      { id: "a", question: "A", answer: "" },
      { id: "a", question: "B", answer: "" },
      { id: "c", question: "C", answer: "" }
    ]);
    const first = parseFaqItems(raw).map((i) => i.id);
    expect(parseFaqItems(raw).map((i) => i.id)).toEqual(first);
    expect(new Set(first).size).toBe(3);
  });
});
