import { describe, expect, it } from "vitest";
import { aiCostText, dollars, mountainTime } from "./ai-cost";
import { recordingSpendText } from "../observe/ai-spend-summary";

const costs = {
  since: "2026-12-10T12:00:00Z",
  bySource: {
    a: { calls: 3, costUsd: 0.04, unpricedCalls: 0, items: [] },
    b: { calls: 2, costUsd: 0.004, unpricedCalls: 1, items: [] },
    c: { calls: 1, costUsd: 0, unpricedCalls: 1, items: [] },
  },
};

describe("AI cost per recording (SC-969)", () => {
  it("says dollars and calls, and names what has no price", () => {
    expect(aiCostText(costs, "A")).toBe("AI cost: $0.04 (3 calls)");
    expect(aiCostText(costs, "b")).toBe("AI cost: $0.004 (2 calls, 1 not priced)");
    expect(aiCostText(costs, "c")).toBe("AI cost: not priced (1 call)");
  });

  it("never reads as $0 for a recording with no tagged calls", () => {
    expect(aiCostText(costs, "z", "2026-12-01T00:00:00Z")).toBe("AI cost: not tracked before Dec 10, 2026");
    expect(aiCostText(costs, "z", "2026-12-11T00:00:00Z")).toBe("AI cost: no AI calls yet");
    expect(aiCostText({ since: "", bySource: {} }, "z", "2026-12-01T00:00:00Z")).toBe("AI cost: none recorded yet");
    expect(aiCostText(null, "z")).toBe("AI cost could not be read");
  });

  it("gives times in Mountain time", () => {
    expect(mountainTime("2026-12-10T19:30:00Z")).toBe("Dec 10, 12:30 PM Mountain");
    expect(dollars(0)).toBe("$0.00");
  });

  it("names a recording on the Observe line, or its id when the name is unknown", () => {
    const row = { sourceId: "abcdef0123", fileName: "", calls: 1, costUsd: 0, unpricedCalls: 1 };
    expect(recordingSpendText(row)).toBe("recording abcdef01: not priced (1 call)");
    expect(recordingSpendText({ ...row, fileName: "clip.MOV", costUsd: 0.12, unpricedCalls: 0 })).toBe("clip.MOV: $0.12 (1 call)");
  });
});
