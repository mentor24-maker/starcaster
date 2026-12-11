// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TeleprompterPanel from "./teleprompter-panel";
import { SCRIPT_KEY } from "./teleprompter-settings";

/**
 * Saved scripts on Assets › Teleprompter (SC-984): a script saved on one
 * browser is in the list on another, rename and delete work (delete asks
 * first), the screen says in words when the table has not been created, and a
 * save the server REFUSED is reported as failed with the text still in the box
 * — never as saved.
 *
 * The server is a small in-memory stand-in behind App.api, shaped like the
 * real one: an error carries `.status` and `.code`, as App.api's does.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Row = { id: string; title: string; body: string; createdAt: string; updatedAt: string };

let host: HTMLDivElement;
let root: Root;
let rows: Row[];
let mode: "ok" | "not-set-up" | "refuse-writes" | "offline";
let writes: string[];
let counter: number;

function fail(status: number, message: string, code?: string): never {
  throw Object.assign(new Error(message), { status, code });
}

async function fakeApi(path: string, options: RequestInit = {}) {
  const method = (options.method || "GET").toUpperCase();
  if (mode === "offline") throw new Error("Failed to fetch");
  if (mode === "not-set-up") {
    fail(503, "Saved scripts are not set up on this database yet — docs/SQL/teleprompter_scripts_setup.sql has not been run.", "NOT_SET_UP");
  }
  if (method !== "GET") {
    writes.push(`${method} ${path}`);
    if (mode === "refuse-writes") fail(500, "permission denied for table teleprompter_scripts");
  }
  const one = path.match(/\/teleprompter-scripts\/([^/]+)$/);
  const body = options.body ? JSON.parse(String(options.body)) : {};
  if (method === "GET") return { ok: true, data: { scripts: [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) } };
  if (method === "DELETE") {
    rows = rows.filter((r) => r.id !== one![1]);
    return { ok: true, data: { id: one![1] } };
  }
  counter += 1;
  const stamp = `2030-01-01T00:00:${String(counter).padStart(2, "0")}Z`;
  if (one) {
    const row = rows.find((r) => r.id === one[1])!;
    if (body.title !== undefined) row.title = String(body.title).trim() || "Untitled script";
    if (body.body !== undefined) row.body = body.body;
    row.updatedAt = stamp;
    return { ok: true, data: { ...row } };
  }
  const row = { id: `id-${counter}`, title: String(body.title || "").trim() || "Untitled script", body: body.body, createdAt: stamp, updatedAt: stamp };
  rows.push(row);
  return { ok: true, data: { ...row } };
}

function q<T extends Element = HTMLElement>(testid: string): T | null {
  return document.body.querySelector<T>(`[data-testid="${testid}"]`);
}
function must<T extends Element = HTMLElement>(testid: string): T {
  const el = q<T>(testid);
  if (!el) throw new Error(`nothing on the screen is marked ${testid}`);
  return el;
}
const titlesInList = () =>
  Array.from(document.body.querySelectorAll('[data-testid="studio-prompter-saved-row"] .studio-prompter-saved-title')).map((el) =>
    (el.textContent || "").replace(" (open)", ""),
  );

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<TeleprompterPanel />);
  });
  await settle();
}
async function unmount() {
  await act(async () => {
    root.unmount();
  });
  host.remove();
}
async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await settle();
}
/** Another browser on another device: same project's server, nothing remembered locally. */
async function secondBrowser() {
  await unmount();
  window.localStorage.clear();
  await mount();
}
async function write(title: string, text: string) {
  await type(must<HTMLInputElement>("studio-prompter-title"), title);
  await type(must<HTMLTextAreaElement>("studio-prompter-script"), text);
}

beforeEach(() => {
  window.localStorage.clear();
  // The one-time offer is its own test; the others start with it already answered.
  window.localStorage.setItem("starcaster.teleprompter.offered.v1", "true");
  rows = [];
  writes = [];
  counter = 0;
  mode = "ok";
  (window as unknown as { App: unknown }).App = { api: fakeApi };
});

afterEach(async () => {
  await unmount();
  vi.restoreAllMocks();
  delete (window as unknown as { App?: unknown }).App;
});

describe("saved scripts", () => {
  it("with none saved, says so and says where they will appear", async () => {
    await mount();
    expect(must("studio-prompter-library-empty").textContent).toContain("No scripts saved to this project yet");
  });

  it("Save puts the script in the list; the title shows above the box and says it is saved", async () => {
    await mount();
    await write("Test take", "one two three four");
    expect(must("studio-prompter-open").textContent).toContain("Not saved to the project yet");
    await click(must("studio-prompter-save-btn"));
    expect(titlesInList()).toEqual(["Test take"]);
    expect(rows[0].body).toBe("one two three four");
    expect(must("studio-prompter-save-note").textContent).toBe('Saved "Test take" to the project.');
    expect(must("studio-prompter-open").textContent).toContain("Test take — saved to the project");
    expect(q("studio-prompter-unsaved")).toBeNull();
  });

  it("an unsaved change says so, and Save keeps it", async () => {
    await mount();
    await write("Test take", "one two");
    await click(must("studio-prompter-save-btn"));
    await type(must<HTMLTextAreaElement>("studio-prompter-script"), "one two three");
    expect(must("studio-prompter-unsaved").textContent).toContain("changed since it was saved");
    await click(must("studio-prompter-save-btn"));
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toBe("one two three");
    expect(q("studio-prompter-unsaved")).toBeNull();
  });

  it("a script saved here is in the list on another browser, and opens with the same words", async () => {
    await mount();
    await write("Test take", "the same words");
    await click(must("studio-prompter-save-btn"));
    await secondBrowser();
    expect(titlesInList()).toEqual(["Test take"]);
    expect(must<HTMLTextAreaElement>("studio-prompter-script").value).toBe("");
    await click(must("studio-prompter-saved-open"));
    expect(must<HTMLTextAreaElement>("studio-prompter-script").value).toBe("the same words");
    expect(must<HTMLInputElement>("studio-prompter-title").value).toBe("Test take");
  });

  it("loading a new script no longer loses the last one: Save as New keeps both", async () => {
    await mount();
    await write("First", "alpha beta");
    await click(must("studio-prompter-save-btn"));
    await write("Second", "gamma delta");
    await click(must("studio-prompter-save-new"));
    expect(titlesInList().sort()).toEqual(["First", "Second"]);
    expect(rows.map((r) => r.body).sort()).toEqual(["alpha beta", "gamma delta"]);
  });

  it("Open asks first when the box holds changes that are not saved, and keeps the box on No", async () => {
    rows = [{ id: "id-0", title: "Kept", body: "kept words", createdAt: "2030-01-01T00:00:00Z", updatedAt: "2030-01-01T00:00:00Z" }];
    await mount();
    await write("Draft", "unsaved draft words");
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    await click(must("studio-prompter-saved-open"));
    expect(ask).toHaveBeenCalledOnce();
    expect(must<HTMLTextAreaElement>("studio-prompter-script").value).toBe("unsaved draft words");
    ask.mockReturnValue(true);
    await click(must("studio-prompter-saved-open"));
    expect(must<HTMLTextAreaElement>("studio-prompter-script").value).toBe("kept words");
  });

  it("Rename changes the name in the project and survives a reload", async () => {
    await mount();
    await write("Old name", "some words here");
    await click(must("studio-prompter-save-btn"));
    vi.spyOn(window, "prompt").mockReturnValue("New name");
    await click(must("studio-prompter-saved-rename"));
    expect(rows[0].title).toBe("New name");
    expect(must<HTMLInputElement>("studio-prompter-title").value).toBe("New name");
    await secondBrowser();
    expect(titlesInList()).toEqual(["New name"]);
  });

  it("Delete asks first; No leaves it, Yes removes it", async () => {
    await mount();
    await write("Doomed", "some words here");
    await click(must("studio-prompter-save-btn"));
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    await click(must("studio-prompter-saved-delete"));
    expect(ask).toHaveBeenCalledWith(expect.stringContaining('Delete "Doomed"'));
    expect(rows).toHaveLength(1);
    ask.mockReturnValue(true);
    await click(must("studio-prompter-saved-delete"));
    expect(rows).toHaveLength(0);
    expect(must("studio-prompter-library-empty")).toBeTruthy();
    // The words in the box are not touched, but it is no longer the saved script.
    expect(must<HTMLTextAreaElement>("studio-prompter-script").value).toBe("some words here");
    expect(must("studio-prompter-open").textContent).toContain("Not saved to the project yet");
  });
});

describe("when the project cannot keep it", () => {
  it("table absent: says so in words, turns Save off, and the teleprompter still reads from the box", async () => {
    mode = "not-set-up";
    await mount();
    expect(must("studio-prompter-library-unavailable").textContent).toContain("teleprompter_scripts_setup.sql");
    expect(must("studio-prompter-library-unavailable").textContent).toContain("still works");
    await write("Local", "words in the box");
    expect(must<HTMLButtonElement>("studio-prompter-save-btn").disabled).toBe(true);
    expect(must<HTMLButtonElement>("studio-prompter-start").disabled).toBe(false);
    expect(JSON.parse(window.localStorage.getItem(SCRIPT_KEY) as string).text).toBe("words in the box");
  });

  it("a save the server REFUSED says it failed, keeps the text, and is never shown as saved", async () => {
    await mount();
    await write("Important", "words I cannot lose");
    mode = "refuse-writes";
    await click(must("studio-prompter-save-btn"));
    expect(must("studio-prompter-save-error").textContent).toContain("was NOT saved to the project");
    expect(must("studio-prompter-save-error").textContent).toContain("permission denied");
    expect(q("studio-prompter-save-note")).toBeNull();
    expect(must<HTMLTextAreaElement>("studio-prompter-script").value).toBe("words I cannot lose");
    expect(must("studio-prompter-open").textContent).toContain("Not saved to the project yet");
    expect(rows).toHaveLength(0);
  });

  it("a refused rename and a refused delete say so, and change nothing", async () => {
    await mount();
    await write("Keep", "words to keep here");
    await click(must("studio-prompter-save-btn"));
    mode = "refuse-writes";
    vi.spyOn(window, "prompt").mockReturnValue("Other");
    await click(must("studio-prompter-saved-rename"));
    expect(must("studio-prompter-save-error").textContent).toContain("NOT renamed");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await click(must("studio-prompter-saved-delete"));
    expect(must("studio-prompter-save-error").textContent).toContain("NOT deleted");
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe("Keep");
  });

  it("no network: names it, offers Try Again, and the box still works", async () => {
    mode = "offline";
    await mount();
    expect(must("studio-prompter-library-unavailable").textContent).toContain("Could not reach the server");
    mode = "ok";
    await click(must("studio-prompter-library-retry"));
    expect(q("studio-prompter-library-unavailable")).toBeNull();
    expect(must("studio-prompter-library-empty")).toBeTruthy();
  });
});

describe("the script already in this browser", () => {
  beforeEach(() => {
    window.localStorage.removeItem("starcaster.teleprompter.offered.v1");
    window.localStorage.setItem(SCRIPT_KEY, JSON.stringify({ title: "Old one", text: "a script from before" }));
  });

  it("is offered to the project once; Yes saves it, and it is not offered again", async () => {
    await mount();
    expect(must("studio-prompter-offer").textContent).toContain("Save the script in this browser to the project?");
    await click(must("studio-prompter-offer-yes"));
    expect(rows.map((r) => r.title)).toEqual(["Old one"]);
    expect(q("studio-prompter-offer")).toBeNull();
    await unmount();
    await mount();
    expect(q("studio-prompter-offer")).toBeNull();
  });

  it("No Thanks leaves the project alone and does not ask again", async () => {
    await mount();
    await click(must("studio-prompter-offer-no"));
    expect(writes).toEqual([]);
    await unmount();
    await mount();
    expect(q("studio-prompter-offer")).toBeNull();
  });

  it("is not offered while the table is absent, so the offer is not used up", async () => {
    mode = "not-set-up";
    await mount();
    expect(q("studio-prompter-offer")).toBeNull();
    await unmount();
    mode = "ok";
    await mount();
    expect(must("studio-prompter-offer")).toBeTruthy();
  });
});
