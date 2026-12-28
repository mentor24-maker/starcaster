// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  countLine,
  emptyMessage,
  listQuery,
  NO_FILTERS,
  type ActivityTag,
} from "./activity-list-panel";

/**
 * SC-1136. The shared helpers Acquire › YouTube › Feed reads. The CRM
 * Activity screen these once also tested was removed (SC-1186).
 */

describe("helpers", () => {
  it("the query carries only the filters that are set", () => {
    expect(listQuery(NO_FILTERS, 0)).toBe("limit=50&offset=0");
    const q = new URLSearchParams(listQuery({ kind: "video", from: "2026-12-01", to: "", tag: "t1", q: " cats " }, 50, "America/Denver"));
    expect(q.get("kind")).toBe("video");
    expect(q.get("tag")).toBe("t1");
    expect(q.get("q")).toBe("cats");
    expect(q.get("offset")).toBe("50");
    expect(q.has("to")).toBe(false);
  });

  it("empty states say why and name the filter", () => {
    const tags: ActivityTag[] = [{ id: "t1", tag: "junior tennis" }];
    expect(emptyMessage(NO_FILTERS, tags)).toMatch(/No activity items yet\. Phoebe sends them once 'project\.activity\.add' is turned on/);
    expect(emptyMessage({ ...NO_FILTERS, tag: "t1" }, tags)).toBe("No items tagged 'junior tennis'.");
    expect(emptyMessage({ ...NO_FILTERS, kind: "video" }, tags)).toBe("No items match those filters.");
  });

  it("the count says what is shown", () => {
    expect(countLine(50, 60, 2)).toBe("50 of 60 items · 2 ticked");
    expect(countLine(1, 1, 0)).toBe("1 of 1 item · 0 ticked");
  });
});
