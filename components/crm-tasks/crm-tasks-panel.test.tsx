// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import CrmTasksPanel, {
  TASKS_OPENED_EVENT,
  bucketTasks,
  emptyMessage,
  localToday,
  overdueWords,
  type Task,
} from "./crm-tasks-panel";

/** SC-1142. The screen runs against a fake /api/crm/tasks that keeps the tasks; "done" is read back from the fake. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const task = (id: string, dueDate: string, extra: Partial<Task> = {}): Task => ({
  id, crmContactId: "k1", title: `Task ${id}`, dueDate, assignedTo: "", status: "open", source: "By hand", ...extra,
});

describe("helpers", () => {
  it("sorts open tasks into overdue, today and later, each by day", () => {
    const b = bucketTasks([task("c", "2026-12-30"), task("a", "2026-12-20"), task("t", "2026-12-23"), task("b", "2026-12-21")], "2026-12-23");
    expect(b.overdue.map((t) => t.id)).toEqual(["a", "b"]);
    expect(b.today.map((t) => t.id)).toEqual(["t"]);
    expect(b.upcoming.map((t) => t.id)).toEqual(["c"]);
  });

  it("a finished task is never overdue", () => {
    expect(bucketTasks([task("a", "2026-12-01", { status: "done" })], "2026-12-23").overdue).toEqual([]);
  });

  it("'just me' keeps my tasks and nobody's, and hides someone else's", () => {
    const list = [task("a", "2026-12-24", { assignedTo: "Me@x.com" }), task("b", "2026-12-24"), task("c", "2026-12-24", { assignedTo: "bo@x.com" })];
    expect(bucketTasks(list, "2026-12-23", "me@x.com").upcoming.map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("says how late a task is, and nothing when it is not late", () => {
    expect(overdueWords("2026-12-22", "2026-12-23")).toBe("1 day overdue");
    expect(overdueWords("2026-12-18", "2026-12-23")).toBe("5 days overdue");
    expect(overdueWords("2026-12-23", "2026-12-23")).toBe("");
  });

  it("uses the reader's own calendar day", () => {
    expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("an empty list says why, and a filtered-out list says what was hidden", () => {
    const base = { tasks: [] as Task[], contacts: [], me: "me@x.com", settings: { bookingFollowUpDays: 0 } };
    expect(emptyMessage(base, false)).toMatch(/no contacts yet/);
    expect(emptyMessage({ ...base, contacts: [{ id: "k1", label: "Ada", email: "" }] }, false)).toMatch(/no open follow-ups/);
    expect(emptyMessage({ ...base, tasks: [task("a", "2026-12-24", { assignedTo: "bo@x.com" })] }, true)).toMatch(/1 open follow-up is for someone else/);
  });
});

describe("the panel", () => {
  let host: HTMLDivElement;
  let root: Root;
  let tasks: Task[];
  let failTick: boolean;
  let failForms = false;
  let bookingDays = 0;
  const calls: string[] = [];

  beforeEach(() => {
    tasks = [task("late", "2000-01-01"), task("future", "2999-01-01")];
    failTick = false;
    failForms = false;
    bookingDays = 0;
    calls.length = 0;
    (window as unknown as { App: unknown }).App = {
      api: async (path: string, options?: { method?: string; body?: string }) => {
        calls.push(`${options?.method || "GET"} ${path}`);
        if (path.startsWith("/api/crm/tasks?")) {
          return { data: { tasks: tasks.map((t) => ({ ...t })), contacts: [{ id: "k1", label: "Ada Lovelace", email: "" }], me: "me@x.com", settings: { bookingFollowUpDays: bookingDays } } };
        }
        if (path.startsWith("/api/crm/forms") && failForms) throw new Error("forms down");
        if (path.startsWith("/api/crm/forms")) return { data: [{ id: "f1", name: "Contact", handling: {} }] };
        const m = path.match(/^\/api\/crm\/tasks\/([^/]+)$/);
        if (m && options?.method === "PATCH") {
          if (failTick) throw new Error("That follow-up does not exist");
          const t = tasks.find((x) => x.id === m[1])!;
          t.status = JSON.parse(options.body || "{}").done ? "done" : "open";
          return { data: {} };
        }
        if (path === "/api/crm/forms/f1" && options?.method === "PUT") return { data: {} };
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
    await act(async () => { root.render(<CrmTasksPanel />); });
    await act(async () => { window.dispatchEvent(new CustomEvent(TASKS_OPENED_EVENT, { detail: { configId: "c1" } })); });
  }

  it("lists the overdue task first, under its own heading, with a warning count", async () => {
    await open();
    expect(host.querySelector('section[aria-label="Overdue"]')?.textContent).toContain("Task late");
    expect(host.querySelector('section[aria-label="Coming up"]')?.textContent).toContain("Task future");
    expect(host.textContent).toMatch(/1 overdue\./);
    expect(host.querySelector('section[aria-label="Overdue"]')?.textContent).toMatch(/days? overdue/);
  });

  it("lays out with the standard radio group, a natural-size tick box and permanent labels (CSS measured in a browser, round 3)", async () => {
    await open();
    expect(host.querySelectorAll(".crm-tasks-filter.sc-radio-group .sc-radio-option input[type='radio']").length).toBe(2);
    expect(host.querySelector("input[type='checkbox'].crm-task-tick")).not.toBeNull();
    expect(host.querySelectorAll(".crm-tasks-add label.crm-tasks-field").length).toBe(4);
    expect(host.querySelector(".crm-tasks-add button")?.textContent).toBe("Add Follow-up");
    expect(host.querySelector(".crm-tasks-small")).toBeNull();
  });

  it("ticking a task reloads from the server's copy and it leaves the list", async () => {
    await open();
    const box = host.querySelector("input[aria-label='Mark done: Task late']") as HTMLInputElement;
    await act(async () => { box.click(); });
    expect(tasks.find((t) => t.id === "late")?.status).toBe("done");
    expect(host.querySelector('section[aria-label="Overdue"]')).toBeNull();
  });

  it("a refused tick says so and leaves the task where the server has it", async () => {
    await open();
    failTick = true;
    const box = host.querySelector("input[aria-label='Mark done: Task late']") as HTMLInputElement;
    await act(async () => { box.click(); });
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/does not exist/);
    expect(host.querySelector('section[aria-label="Overdue"]')?.textContent).toContain("Task late");
  });

  it("a form's follow-up days sends only that setting", async () => {
    await open();
    const select = host.querySelector("select[aria-label^='Days until a follow-up after Contact']") as HTMLSelectElement;
    await act(async () => { select.value = "3"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(calls).toContain("PUT /api/crm/forms/f1");
  });

  it("a stored booking setting the menu does not list is still shown", async () => {
    bookingDays = 10;
    await open();
    const select = host.querySelector("select[aria-label='Days after a booking']") as HTMLSelectElement;
    expect(select.value).toBe("10");
  });

  it("a failed forms read says so instead of showing nothing, and switching lists clears the old forms", async () => {
    await open();
    expect(host.textContent).toContain("Contact");
    failForms = true;
    await act(async () => { window.dispatchEvent(new CustomEvent(TASKS_OPENED_EVENT, { detail: { configId: "c2" } })); });
    expect(host.querySelector("select[aria-label^='Days until a follow-up after Contact']")).toBeNull();
    expect(host.textContent).toMatch(/forms could not be loaded \(forms down\)/);
  });
});
