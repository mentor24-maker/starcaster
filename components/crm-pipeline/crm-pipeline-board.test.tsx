// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

  it("offers every contact, even one who already has a card (several deals per person)", () => {
    const left = contactsNotOnBoard(
      [{ id: "k1", label: "Ada", email: "" }, { id: "k2", label: "Bo", email: "" }],
      [{ id: "d1", crmContactId: "k1", stageId: "s1", title: "", updatedAt: "" }],
    );
    expect(left.map((c) => c.id)).toEqual(["k1", "k2"]);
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

  it("starting a drag sets data, which Firefox requires", async () => {
    await open();
    const card = host.querySelector(".crm-pipeline-card") as HTMLElement;
    const setData = vi.fn();
    const ev = new Event("dragstart", { bubbles: true }) as Event & { dataTransfer?: unknown };
    ev.dataTransfer = { setData, effectAllowed: "" };
    await act(async () => { card.dispatchEvent(ev); });
    expect(setData).toHaveBeenCalledWith("text/plain", "d1");
  });

  it("a board whose contacts cannot be read says so instead of looking empty", async () => {
    const original = (window as unknown as { App: { api: (p: string) => Promise<unknown> } }).App.api;
    (window as unknown as { App: { api: unknown } }).App.api = async (path: string) => {
      if (path.startsWith("/api/crm/pipeline?")) throw new Error("The board's contacts could not be read");
      return original(path);
    };
    await open();
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/contacts could not be read/);
    expect(host.querySelector(".crm-pipeline-card")).toBeNull();
  });
});
