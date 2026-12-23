// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import CrmPipelineBoard, {
  PIPELINE_OPENED_EVENT,
  contactsNotOnBoard,
  emptyBoardMessage,
  groupDeals,
  type Board,
} from "./crm-pipeline-board";

/** SC-1141. The screen runs against a fake /api/crm/pipeline that keeps the cards; "moved" is read back from the fake. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STAGES = [
  { id: "s1", name: "New lead", position: 0, outcome: "open" as const },
  { id: "s2", name: "Won", position: 1, outcome: "won" as const },
];

describe("helpers", () => {
  it("groups cards by column and never drops one whose column is gone", () => {
    const { byStage, orphans } = groupDeals(STAGES, [
      { id: "d1", crmContactId: "k1", stageId: "s1", title: "", updatedAt: "" },
      { id: "d2", crmContactId: "k2", stageId: "gone", title: "", updatedAt: "" },
    ]);
    expect(byStage.s1.map((d) => d.id)).toEqual(["d1"]);
    expect(orphans.map((d) => d.id)).toEqual(["d2"]);
  });

  it("offers only contacts with no card", () => {
    const left = contactsNotOnBoard(
      [{ id: "k1", label: "Ada", email: "" }, { id: "k2", label: "Bo", email: "" }],
      [{ id: "d1", crmContactId: "k1", stageId: "s1", title: "", updatedAt: "" }],
    );
    expect(left.map((c) => c.id)).toEqual(["k2"]);
  });

  it("an empty board says why", () => {
    const empty: Board = { stages: STAGES, deals: [], contacts: [] };
    expect(emptyBoardMessage(empty)).toMatch(/has no contacts/);
    expect(emptyBoardMessage({ ...empty, contacts: [{ id: "k", label: "A", email: "" }] })).toMatch(/Add a contact below/);
  });
});

describe("the board", () => {
  let host: HTMLDivElement;
  let root: Root;
  let deals: Array<{ id: string; crmContactId: string; stageId: string; title: string; updatedAt: string }>;
  let failMove: boolean;

  beforeEach(() => {
    deals = [{ id: "d1", crmContactId: "k1", stageId: "s1", title: "", updatedAt: "" }];
    failMove = false;
    (window as unknown as { App: unknown }).App = {
      api: async (path: string, options?: { method?: string; body?: string }) => {
        if (path.startsWith("/api/crm/pipeline?")) {
          return { data: { stages: STAGES, deals: deals.map((d) => ({ ...d })), contacts: [{ id: "k1", label: "Ada Lovelace", email: "" }] } };
        }
        if (path.startsWith("/api/crm/forms")) return { data: [] };
        if (path === "/api/crm/pipeline/deals/d1" && options?.method === "PATCH") {
          if (failMove) throw new Error("That column does not exist on this board");
          deals[0].stageId = JSON.parse(options.body || "{}").stageId;
          return { data: { historyRecorded: true } };
        }
        throw new Error(`unexpected ${path}`);
      },
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  async function open() {
    await act(async () => { root.render(<CrmPipelineBoard />); });
    await act(async () => { window.dispatchEvent(new CustomEvent(PIPELINE_OPENED_EVENT, { detail: { configId: "c1" } })); });
  }

  async function chooseColumn(stageId: string) {
    const select = host.querySelector("select[aria-label^='Move Ada Lovelace']") as HTMLSelectElement;
    await act(async () => {
      select.value = stageId;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  it("shows each card in its column, by the contact's name", async () => {
    await open();
    expect(host.querySelector('section[aria-label="New lead"]')?.textContent).toContain("Ada Lovelace");
    expect(host.querySelector('section[aria-label="Won"]')?.textContent).not.toContain("Ada Lovelace");
  });

  it("moving a card reloads it from the server's copy", async () => {
    await open();
    await chooseColumn("s2");
    expect(deals[0].stageId).toBe("s2");
    expect(host.querySelector('section[aria-label="Won"]')?.textContent).toContain("Ada Lovelace");
  });

  it("a refused move says so and leaves the card where the server has it", async () => {
    await open();
    failMove = true;
    await chooseColumn("s2");
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/does not exist on this board/);
    expect(host.querySelector('section[aria-label="New lead"]')?.textContent).toContain("Ada Lovelace");
  });
});
