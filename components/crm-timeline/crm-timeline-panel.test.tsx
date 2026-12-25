// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import CrmTimelinePanel, { CONTACT_OPENED_EVENT, eventTitle, safeHref, unreadSources, type Timeline } from "./crm-timeline-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("helpers", () => {
  it("only http(s) addresses become links", () => {
    expect(safeHref("https://a.test/x")).toBe("https://a.test/x");
    expect(safeHref("javascript:alert(1)")).toBe("");
    expect(safeHref(undefined)).toBe("");
  });
  it("a site path becomes a link, a protocol-relative address does not", () => {
    expect(safeHref("/contact-us")).toBe("/contact-us");
    expect(safeHref("//evil.test/x")).toBe("");
  });
  it("a skipped source is not unreadable", () => {
    expect(unreadSources([{ key: "a", label: "A", ok: false, skipped: true }, { key: "b", label: "B", ok: false }, { key: "c", label: "C", ok: true }]).map((s) => s.key)).toEqual(["b"]);
  });
});

describe("eventTitle", () => {
  it("writes a meeting time for a person, not as a raw timestamp", () => {
    const t = eventTitle({ id: "b", type: "booking", at: "2026-12-01T00:00:00Z", title: "Booked a meeting", startsAt: "2026-11-25T20:00:00.000Z", startsAtJoin: " for " });
    expect(t).toContain("Booked a meeting for ");
    expect(t).not.toContain("T20:00:00");
  });
  it("leaves a title with no time alone", () => {
    expect(eventTitle({ id: "b", type: "booking", at: "x", title: "Cancelled the meeting" })).toBe("Cancelled the meeting");
  });
});

describe("panel", () => {
  let host: HTMLDivElement;
  let root: Root;
  let notes: Array<{ id: string; kind: string; body: string }>;
  let calls: string[];
  let reply: (id: string) => Timeline;

  const open = async (contactId: string | null) => {
    await act(async () => { window.dispatchEvent(new CustomEvent(CONTACT_OPENED_EVENT, { detail: { contactId } })); });
    await act(async () => { await Promise.resolve(); });
  };

  beforeEach(() => {
    notes = [];
    calls = [];
    reply = () => ({
      events: notes.map((n) => ({ id: `note:${n.id}`, noteId: n.id, type: "note", at: "2026-12-22T10:00:00Z", title: "Note", detail: n.body, deletable: true })),
      sources: [{ key: "forms", label: "Form submissions", ok: true }],
      emptyReason: "No activity yet: this contact was added on 2026-11-02.",
    });
    (window as unknown as { App: unknown }).App = {
      api: async (path: string, options?: { method?: string; body?: string }) => {
        calls.push(`${options?.method || "GET"} ${path}`);
        if (path.endsWith("/timeline/notes") && options?.method === "POST") {
          const b = JSON.parse(options.body!);
          notes.push({ id: `n${notes.length + 1}`, kind: b.kind, body: b.body });
          return { data: {} };
        }
        if (/\/timeline\/notes\//.test(path) && options?.method === "DELETE") {
          notes = notes.filter((n) => !path.endsWith(`/${n.id}`));
          return { data: {} };
        }
        return { data: reply("c1") };
      },
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => { root.render(<CrmTimelinePanel />); });
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it("shows nothing for a new contact", async () => {
    await open(null);
    expect(host.textContent).toBe("");
  });

  it("explains an empty history", async () => {
    await open("c1");
    expect(host.textContent).toContain("No activity yet: this contact was added on 2026-11-02.");
  });

  it("a saved note appears because the timeline was re-read", async () => {
    await open("c1");
    const area = host.querySelector("textarea")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(area, "Called, will call back");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await act(async () => { await Promise.resolve(); });
    expect(host.textContent).toContain("Called, will call back");
    expect(calls.filter((c) => c.startsWith("GET")).length).toBe(2);
  });

  it("an empty entry is refused without calling the server", async () => {
    await open("c1");
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/empty/);
    expect(calls.some((c) => c.startsWith("POST"))).toBe(false);
  });

  it("names a source it could not read", async () => {
    reply = () => ({
      events: [{ id: "x", type: "note", at: "2026-12-22T10:00:00Z", title: "Note", detail: "hi" }],
      sources: [{ key: "bookings", label: "Bookings", ok: false }],
      emptyReason: "",
    });
    await open("c1");
    expect(host.textContent).toContain("Could not read Bookings");
  });

  it("a slow reply for a contact that was closed does not replace the open one", async () => {
    const resolvers: Record<string, (v: unknown) => void> = {};
    (window as unknown as { App: unknown }).App = {
      api: (path: string) => new Promise((resolve) => { resolvers[path.includes("/cA/") ? "A" : "B"] = resolve; }),
    };
    const tl = (title: string): { data: Timeline } => ({ data: { events: [{ id: title, type: "note", at: "2026-12-22T10:00:00Z", title }], sources: [], emptyReason: "" } });
    await open("cA");
    await open("cB");
    await act(async () => { resolvers.B(tl("B history")); });
    await act(async () => { resolvers.A(tl("A history")); });
    expect(host.textContent).toContain("B history");
    expect(host.textContent).not.toContain("A history");
  });

  it("opening the same contact a second time loads its history again", async () => {
    notes.push({ id: "n1", kind: "note", body: "First visit note" });
    await open("c1");
    expect(host.textContent).toContain("First visit note");
    await open("c1");
    expect(host.textContent).toContain("First visit note");
    expect(calls.filter((c) => c.startsWith("GET")).length).toBe(2);
  });

  it("a slow save for a closed contact does not erase what is typed for the open one", async () => {
    let finishSave: () => void = () => {};
    (window as unknown as { App: unknown }).App = {
      api: (path: string, options?: { method?: string }) => {
        if (options?.method === "POST") return new Promise((resolve) => { finishSave = () => resolve({ data: {} }); });
        return Promise.resolve({ data: { events: [], sources: [], emptyReason: "none" } });
      },
    };
    const type = async (text: string) => {
      const area = host.querySelector("textarea")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
        area.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await open("cA");
    await type("note for A");
    await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await open("cB");
    await type("typing for B");
    await act(async () => { finishSave(); });
    await act(async () => { await Promise.resolve(); });
    expect(host.querySelector("textarea")!.value).toBe("typing for B");
  });

  it("says plainly when hand-typed history is not set up on this site", async () => {
    reply = () => ({
      events: [{ id: "x", type: "form", at: "2026-12-22T10:00:00Z", title: "Sent a form" }],
      sources: [{ key: "notes", label: "Notes", ok: false, notSetUp: true, error: "Hand-typed history is not set up on this site yet" }],
      emptyReason: "",
    });
    await open("c1");
    expect(host.textContent).toContain("Hand-typed history is not set up on this site yet");
    expect(host.textContent).not.toContain("Could not read Notes");
  });
});

describe("email this contact (SC-1143)", () => {
  let host: HTMLDivElement;
  let root: Root;
  let calls: Array<{ path: string; body?: string }>;
  let unsubscribed: boolean | null;
  let bounce: { email: string; at: string; reason: string } | null;
  let emailDesigns: Array<{ id: string; name: string; subject: string }> | null | undefined;
  let bounceChecked: boolean;
  let sendResult: Record<string, unknown>;

  const open = async () => {
    await act(async () => { window.dispatchEvent(new CustomEvent(CONTACT_OPENED_EVENT, { detail: { contactId: "c1" } })); });
    await act(async () => { await Promise.resolve(); });
  };
  const setValue = async (el: Element, value: string) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  beforeEach(() => {
    calls = [];
    unsubscribed = false;
    bounce = null;
    bounceChecked = true;
    sendResult = { logged: true, tracked: true };
    (window as unknown as { App: unknown }).App = {
      api: async (path: string, options?: { body?: string }) => {
        calls.push({ path, body: options?.body });
        if (path.endsWith("/email")) return { data: sendResult };
        return { data: { events: [], sources: [], emptyReason: "none", unsubscribed, bounce, bounceChecked, emailTemplates: [{ id: "t1", name: "Follow up", subject: "Hi {{firstName}}", body: "Body text" }], emailDesigns } };
      },
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => { root.render(<CrmTimelinePanel />); });
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it("a template fills the subject and message, and sending posts them", async () => {
    await open();
    const select = host.querySelector('select[aria-label="Start from a template"]') as HTMLSelectElement;
    await act(async () => { select.value = "t1"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect((host.querySelector('input[aria-label="Subject"]') as HTMLInputElement).value).toBe("Hi {{firstName}}");
    await act(async () => { host.querySelectorAll("form")[1].dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await act(async () => { await Promise.resolve(); });
    const post = calls.find((c) => c.path === "/api/crm/contacts/c1/email");
    expect(JSON.parse(post!.body!)).toEqual({ subject: "Hi {{firstName}}", body: "Body text" });
    expect(host.textContent).toContain("Email sent and added to the history.");
  });

  it("an unsubscribed contact cannot be emailed, and it says why", async () => {
    unsubscribed = true;
    await open();
    expect(host.textContent).toContain("has unsubscribed");
    expect((Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Send email") as HTMLButtonElement).disabled).toBe(true);
  });

  it("when the unsubscribe list cannot be read, sending is off and it says so", async () => {
    unsubscribed = null;
    await open();
    expect(host.textContent).toContain("Could not check whether this contact has unsubscribed");
    expect((Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Send email") as HTMLButtonElement).disabled).toBe(true);
  });

  it("a contact whose address bounced shows the date and reason above the Send button", async () => {
    bounce = { email: "maria@example.com", at: "2026-12-20T10:00:00Z", reason: "The address does not exist or does not accept email." };
    await open();
    const warning = host.querySelector(".crm-timeline-bounce") as HTMLElement;
    expect(warning.textContent).toContain("maria@example.com bounced");
    expect(warning.textContent).toContain("does not exist");
    const send = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Send email") as HTMLButtonElement;
    expect(warning.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(send.disabled).toBe(false); // it warns; it does not refuse
  });

  it("a contact with no bounce shows nothing extra", async () => {
    await open();
    expect(host.querySelector(".crm-timeline-bounce")).toBeNull();
  });

  it("when the bounce record cannot be read it says so, never 'fine'", async () => {
    bounceChecked = false;
    await open();
    expect(host.querySelector(".crm-timeline-bounce")!.textContent).toContain("Could not check whether the last email");
  });

  it("a send whose delivery record was not kept says so", async () => {
    sendResult = { logged: true, tracked: false, trackError: "Email delivery tracking is not set up on this site yet" };
    await open();
    const select = host.querySelector('select[aria-label="Start from a template"]') as HTMLSelectElement;
    await act(async () => { select.value = "t1"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { host.querySelectorAll("form")[1].dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await act(async () => { await Promise.resolve(); });
    expect(host.textContent).toContain("delivery record was not kept");
  });

  const pick = async (value: string) => {
    const select = host.querySelector('select[aria-label="Start from a template"]') as HTMLSelectElement;
    await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  };

  it("SC-1169: choosing a design sends the design, not a typed message", async () => {
    emailDesigns = [{ id: "7", name: "Gift", subject: "For you" }];
    await open();
    await pick("design:7");
    expect(host.querySelector('textarea[aria-label="Message"]')).toBeNull();
    expect(host.textContent).toContain("Gift");
    await act(async () => { host.querySelectorAll("form")[1].dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const post = calls.find((c) => c.path.endsWith("/email"));
    expect(JSON.parse(post!.body!)).toEqual({ subject: "For you", designId: "7" });
  });

  it("SC-1169: a design chosen for one contact is not carried to the next", async () => {
    emailDesigns = [{ id: "7", name: "Gift", subject: "For you" }];
    await open();
    await pick("design:7");
    await open();
    expect(host.querySelector('textarea[aria-label="Message"]')).not.toBeNull();
  });

  it("SC-1169: designs that could not be read are said, not shown as none", async () => {
    emailDesigns = null;
    await open();
    expect(host.textContent).toContain("Could not read the emails designed in the Builder");
  });
});
