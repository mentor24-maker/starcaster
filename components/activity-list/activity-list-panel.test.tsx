// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { isShown, tagResultMessage } from "./activity-list-panel";

/**
 * SC-1136. The shared helpers Acquire › YouTube › Feed reads. The CRM
 * Activity screen these once also tested was removed (SC-1186).
 */

describe("tagResultMessage", () => {
  it("reports what the server did, not what was asked", () => {
    expect(tagResultMessage({ tagged: 2 }, { add: ["cats"], remove: [] })).toBe('Tagged 2 items "cats".');
    expect(tagResultMessage({ untagged: 1 }, { add: [], remove: ["cats"] })).toBe('Took "cats" off 1 item.');
  });

  it("says when nothing changed and names an unknown tag", () => {
    const m = tagResultMessage({ unknownTags: ["catz"] }, { add: [], remove: ["catz"] });
    expect(m).toMatch(/^Nothing changed\./);
    expect(m).toMatch(/There is no tag "catz"/);
  });
});

describe("isShown", () => {
  it("is false when the host or an ancestor up to the page is hidden", () => {
    const page = document.createElement("div");
    page.className = "app-page";
    const tab = document.createElement("div");
    const host = document.createElement("div");
    page.append(tab);
    tab.append(host);
    expect(isShown(host)).toBe(true);
    tab.classList.add("hidden");
    expect(isShown(host)).toBe(false);
  });
});
