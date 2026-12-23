// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import CrmImportPanel, { IMPORT_OPENED_EVENT, describeCounts, groupSkips, mappingToPayload } from "./crm-import-panel";

/** SC-1145. The screen runs against a fake /api/crm/import. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("helpers", () => {
  it("says what would happen in a sentence, and never an empty one", () => {
    expect(describeCounts({ rows: 6, added: 3, updated: 2, skipped: 1 })).toBe("6 rows in the file: 3 will be added, 2 will be updated, 1 will be skipped.");
    expect(describeCounts({ rows: 2, added: 2, updated: 0, skipped: 0 }, true)).toBe("2 rows in the file: 2 added.");
    expect(describeCounts({ rows: 0, added: 0, updated: 0, skipped: 0 })).toBe("Nothing would be added or changed.");
  });

  it("groups skips by reason so 150 identical lines read as one", () => {
    const g = groupSkips([
      { line: 2, email: "", reason: "no email address on this line" },
      { line: 3, email: "", reason: "no email address on this line" },
      { line: 4, email: "x", reason: 'the same person as line 2 of this file' },
    ]);
    expect(g[0]).toMatchObject({ count: 2, lines: [2, 3] });
    expect(g).toHaveLength(2);
  });

  it("sends only the columns that were chosen", () => {
    expect(mappingToPayload({ email: 0, phone: "", tags: 3 })).toEqual({ email: 0, tags: 3 });
  });
});

describe("the panel", () => {
  let host: HTMLDivElement;
  let root: Root;
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let groups: unknown[] = [];

  const info = {
    headers: ["Email", "Name"], rowCount: 2, sampleRows: [["a@x.com", "Ann"]],
    targets: [{ key: "email", label: "Email" }, { key: "name", label: "Name" }],
    suggestedMapping: { email: 0, name: 1 }, preview: null as unknown,
  };

  beforeEach(() => {
    calls.length = 0;
    groups = [{
      contactIds: ["k", "d"], reasons: ["email"], reasonText: "the same email address", strong: true,
      contacts: [
        { id: "k", email: "a@x.com", name: "Ann", phone: "", createdAt: "2026-01-01T00:00:00Z", source: "", tags: [] },
        { id: "d", email: "A@x.com", name: "Ann B", phone: "555", createdAt: "2026-02-01T00:00:00Z", source: "", tags: [] },
      ],
    }];
    (window as unknown as { App: unknown }).App = {
      api: async (path: string, options?: { body?: string }) => {
        const body = options?.body ? JSON.parse(options.body) : {};
        calls.push({ path, body });
        if (path.startsWith("/api/crm/import/duplicates")) return { data: { total: 5, groups } };
        if (path === "/api/crm/import/preview") {
          return { data: body.mapping
            ? { ...info, preview: { counts: { rows: 2, added: 1, updated: 0, skipped: 1 }, sampleAdds: [{ line: 2, email: "a@x.com", fields: ["Name"], tags: [] }], sampleUpdates: [], skips: [{ line: 3, email: "", reason: "no email address on this line" }], skipsHidden: 0 } }
            : info };
        }
        if (path === "/api/crm/import/run") return { data: { added: 1, updated: 0, skipped: 1, failed: 0, skips: [{ line: 3, email: "", reason: "no email address on this line" }], skipsHidden: 0, failures: [] } };
        if (path === "/api/crm/import/merge") { groups = []; return { data: { merged: 1, steps: [{ label: "Notes", ok: true, moved: 3 }] } }; }
        throw new Error(`unexpected ${path}`);
      },
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  async function open() {
    await act(async () => { root.render(<CrmImportPanel />); });
    await act(async () => { window.dispatchEvent(new CustomEvent(IMPORT_OPENED_EVENT, { detail: { configId: "c1" } })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  }
  const button = (text: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.startsWith(text)) as HTMLButtonElement;

  async function chooseFile() {
    const input = host.querySelector("input[type='file']") as HTMLInputElement;
    const file = { name: "people.csv", size: 40, text: async () => "Email,Name\na@x.com,Ann\n,Bo\n" };
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  }

  it("asks for a CRM list before anything else", async () => {
    await act(async () => { root.render(<CrmImportPanel />); });
    expect(host.textContent).toMatch(/Open a CRM list/);
  });

  it("matches columns, previews, imports, and says what was skipped and why", async () => {
    await open();
    await chooseFile();
    expect((host.querySelector("#crmImportMap_email") as HTMLSelectElement).value).toBe("0");
    await act(async () => { button("Preview").click(); });
    expect(calls.find((c) => c.path === "/api/crm/import/preview" && c.body.mapping)!.body.mapping).toEqual({ email: 0, name: 1 });
    expect(host.textContent).toContain("1 will be added, 1 will be skipped");
    expect(host.textContent).toContain("no email address on this line");
    await act(async () => { button("Import 1 person").click(); });
    const run = calls.find((c) => c.path === "/api/crm/import/run")!;
    expect(run.body).toMatchObject({ configId: "c1", fileName: "people.csv" });
    expect(host.textContent).toContain("1 added, 1 skipped");
  });

  it("will not preview until the email column is chosen", async () => {
    await open();
    await chooseFile();
    await act(async () => {
      const sel = host.querySelector("#crmImportMap_email") as HTMLSelectElement;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(sel, "");
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.textContent).toMatch(/Choose the column that holds the email address/);
    expect(button("Preview").disabled).toBe(true);
  });

  it("lists duplicates with the reason, merges the chosen one, and reports what moved", async () => {
    await open();
    expect(host.textContent).toContain("Same person: the same email address");
    await act(async () => { button("Merge into").click(); });
    const m = calls.find((c) => c.path === "/api/crm/import/merge")!;
    expect(m.body).toMatchObject({ configId: "c1", keepId: "k", mergeIds: ["d"] });
    expect(host.textContent).toMatch(/Merged 1 duplicate into one contact. 3 History records were moved across; none were lost./);
    expect(host.textContent).toMatch(/No duplicates found among 5 contacts/);
  });
});
