// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import CrmFindPanel, { FIND_OPENED_EVENT, toCsv, lastActivityCell, unfinishedRule, describeFilter, type Row } from "./crm-find-panel";

/** SC-1144. The screen runs against a fake /api/crm/find that applies the filter it is sent. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (id: string, tags: string[] = []): Row => ({ id, label: `Person ${id}`, email: `${id}@x.com`, phone: "", source: "", tags, stageId: "", stageName: "", createdAt: "2026-12-01T00:00:00Z" });
const fields = [
  { key: "tags", label: "Tags", ops: ["has_tag", "not_has_tag", "is_empty", "is_known"], kind: "tags" },
  { key: "email", label: "Email", ops: ["contains", "is_empty"], kind: "email" },
];

describe("helpers", () => {
  it("defuses spreadsheet formulas and quotes commas in an export", () => {
    const csv = toCsv([{ ...row("a", ["x", "y"]), label: "=SUM(A1)" }, { ...row("b"), label: 'Smith, "Jo"' }]);
    expect(csv).toContain("'=SUM(A1)");
    expect(csv).toContain('"Smith, ""Jo"""');
    expect(csv).toContain("x; y");
  });

  it("adds field columns and a last-activity column when the server supplies them", () => {
    const extras = {
      columns: [{ key: "company", label: "Company" }],
      people: {
        a: { values: { company: "Acme" }, lastActivity: "2026-12-10T15:00:00.000Z", unread: [] },
        b: { values: { company: "" }, lastActivity: "", unread: [] },
        c: { values: { company: "" }, lastActivity: "", unread: ["Notes"] },
      },
    };
    const lines = toCsv([row("a"), row("b"), row("c")], extras).split("\r\n");
    expect(lines[0]).toBe("Name,Email,Phone,Tags,Pipeline stage,Source,Added,Company,Last activity");
    expect(lines[1]).toBe("Person a,a@x.com,,,,,2026-12-01,Acme,2026-12-10");
    expect(lines[2]).toMatch(/,No activity$/);
    expect(lines[3]).toMatch(/,could not be read \(Notes\)$/);
  });

  it("never reads unreadable History as no activity", () => {
    expect(lastActivityCell(undefined)).toBe("could not be read");
    expect(lastActivityCell({ values: {}, lastActivity: "2026-12-10T00:00:00Z", unread: ["Bookings"] })).toContain("may be later");
  });

  it("names the first unfinished condition", () => {
    expect(unfinishedRule([{ field: "tags", op: "has_tag", value: "" }])).toMatch(/Condition 1 .* needs a value/);
    expect(unfinishedRule([{ field: "tags", op: "is_empty", value: "" }])).toBe("");
  });

  it("describes a filter in words", () => {
    expect(describeFilter({ search: "", match: "all", rules: [] }, fields, [])).toBe("everyone");
    expect(describeFilter({ search: "ada", match: "any", rules: [{ field: "tags", op: "has_tag", value: "vip" }] }, fields, [])).toBe('matches "ada" and Tags has the tag "vip"');
  });
});

describe("the panel", () => {
  let host: HTMLDivElement;
  let root: Root;
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const people = [row("a", ["vip"]), row("b"), row("c", ["vip"])];

  beforeEach(() => {
    calls.length = 0;
    (window as unknown as { App: unknown }).App = {
      api: async (path: string, options?: { method?: string; body?: string }) => {
        const body = options?.body ? JSON.parse(options.body) : {};
        calls.push({ path, body });
        if (path.startsWith("/api/crm/find/lists?")) return { data: { lists: [] } };
        if (path === "/api/crm/find/query") {
          const tag = body.filter?.rules?.[0]?.value;
          const rows = tag ? people.filter((p) => p.tags.includes(tag)) : people;
          return { data: { rows, total: 3, matched: rows.length, explanation: rows.length ? "" : `Nobody matches: Tags has the tag "${tag}".`, stages: [], tags: [{ tag: "vip", count: 2 }], fields, notes: [], pipelineError: "" } };
        }
        if (path === "/api/crm/find/bulk") return { data: { results: body.contactIds.map((id: string) => ({ id, label: id, ok: true, detail: "" })), succeeded: body.contactIds.length, failed: 0 } };
        throw new Error(`unexpected ${path}`);
      },
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  async function open() {
    await act(async () => { root.render(<CrmFindPanel />); });
    await act(async () => { window.dispatchEvent(new CustomEvent(FIND_OPENED_EVENT, { detail: { configId: "c1" } })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  }

  it("shows everyone first and says how many", async () => {
    await open();
    expect(host.querySelectorAll("tbody tr").length).toBe(3);
    expect(host.querySelector(".crm-find-count")?.textContent).toContain("3 of 3 people match: everyone");
  });

  it("an empty result names the value that matched nobody", async () => {
    await open();
    await act(async () => { (Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Add Condition") as HTMLButtonElement).click(); });
    const input = host.querySelector("input[aria-label='Condition 1 value']") as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "golf");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(host.querySelector(".crm-find-empty")?.textContent).toContain('Tags has the tag "golf"');
  });

  it("an unfinished condition pauses the search and says why", async () => {
    await open();
    const before = calls.filter((c) => c.path === "/api/crm/find/query").length;
    await act(async () => { (Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Add Condition") as HTMLButtonElement).click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(host.textContent).toMatch(/Condition 1 is not finished/);
    expect(calls.filter((c) => c.path === "/api/crm/find/query").length).toBe(before);
  });

  it("tags the chosen people and reads the list back", async () => {
    await open();
    await act(async () => { (host.querySelector("input[aria-label='Choose Person b']") as HTMLInputElement).click(); });
    const tag = host.querySelector("input[aria-label='Tag to add or remove']") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(tag, "lead");
      tag.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { (Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Add Tag") as HTMLButtonElement).click(); });
    const bulk = calls.find((c) => c.path === "/api/crm/find/bulk")!;
    expect(bulk.body).toMatchObject({ action: "add_tag", tag: "lead", contactIds: ["b"], configId: "c1" });
    expect(host.textContent).toMatch(/Add tag: 1 done/);
  });
});
