/**
 * Questions and answers module (`faq`, SC-1122) — the saved item list and the
 * open/closed rules, shared by the settings panel and the page module.
 *
 * Nothing here talks to a server. The saved list is one JSON string in the
 * module's `items` setting (a key site search already walks).
 */

export const FAQ_MAX_ITEMS = 100;

export type FaqItem = {
  id: string;
  question: string;
  /** Rich text (HTML). Sanitized again wherever it is shown. */
  answer: string;
};

let counter = 0;
function newId(): string {
  counter += 1;
  return `f${Date.now().toString(36)}${counter}`;
}

export function blankFaqItem(): FaqItem {
  return { id: newId(), question: "", answer: "" };
}

/** The saved list as rows. Bad input is an empty list. */
export function parseFaqItems(raw: unknown): FaqItem[] {
  let list: unknown = raw;
  if (typeof list === "string") {
    try { list = JSON.parse(list); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list
    .filter((row): row is Record<string, unknown> => !!row && typeof row === "object")
    .slice(0, FAQ_MAX_ITEMS)
    .map((row, index) => {
      // Two items sharing an id would open together, so a repeat gets another.
      // The replacement depends only on the input (never a clock or counter):
      // the page re-parses on every render, and an id that changed each time
      // would leave the item unable to stay open.
      const given = String(row.id ?? "") || `f-${index}`;
      let id = given;
      for (let n = 1; seen.has(id); n += 1) id = `${given}-${index}${n > 1 ? `-${n}` : ""}`;
      seen.add(id);
      return { id, question: String(row.question ?? ""), answer: String(row.answer ?? "") };
    });
}

export function serializeFaqItems(items: FaqItem[]): string {
  return JSON.stringify(items.slice(0, FAQ_MAX_ITEMS));
}

/** An item with no question has nothing to click, so it is not shown. */
export function shownFaqItems(items: FaqItem[]): FaqItem[] {
  return items.filter((item) => item.question.trim());
}

/** Settings are strings; "true" is on. */
export function faqFlag(value: unknown): boolean {
  return String(value ?? "").trim().toLowerCase() === "true";
}

/** Which items are open when the page loads. */
export function initialOpenIds(items: FaqItem[], firstOpen: boolean): string[] {
  return firstOpen && items.length > 0 ? [items[0].id] : [];
}

/** The open list after one item is toggled. With `single`, opening one closes the rest. */
export function toggleOpen(open: string[], id: string, single: boolean): string[] {
  if (open.includes(id)) return open.filter((x) => x !== id);
  return single ? [id] : [...open, id];
}

/** What is wrong with an item, in words for the person building it. Null when fine. */
export function faqItemProblem(item: FaqItem): string | null {
  if (!item.question.trim()) return "has no question, so it will not be shown";
  return null;
}
