// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SessionScript, { SessionScriptNotice, scriptLineSentence, type ScriptLink } from "./session-script";

/**
 * SC-985: a recording session's "Script:" line. Three states must read
 * differently — ready, the database update not run, and the scripts unreadable
 * — and a failed save must say so rather than look chosen.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const READY: ScriptLink = {
  state: "ready",
  scripts: [{ id: "s1", title: "Test take" }, { id: "s2", title: "Second" }],
  error: "",
};

let host: HTMLDivElement;
let root: Root;
const api = vi.fn();

function render(props: Partial<Parameters<typeof SessionScript>[0]> = {}, onChanged = vi.fn()) {
  act(() => {
    root.render(
      <SessionScript sessionId="x1" scriptId="" scriptTitle="" link={READY} onChanged={onChanged} {...props} />,
    );
  });
  return onChanged;
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  api.mockReset();
  (window as unknown as { App: { api: typeof api } }).App = { api };
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("SessionScript", () => {
  it("shows the script's current title, or none", () => {
    render({ scriptId: "s1", scriptTitle: "Test take 2" });
    expect(host.textContent).toContain("Script: Test take 2");
    render({ scriptId: "", scriptTitle: "" });
    expect(host.textContent).toContain("Script: none");
    expect(host.textContent).not.toContain("Clear");
  });

  it("picking a script posts its id and asks the screen to reload", async () => {
    api.mockResolvedValue({ ok: true, data: {} });
    const changed = render();
    const select = host.querySelector("select") as HTMLSelectElement;
    await act(async () => {
      select.value = "s2";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(api).toHaveBeenCalledWith("/api/studio/sessions/x1/script", {
      method: "POST",
      body: JSON.stringify({ scriptId: "s2" }),
    });
    expect(changed).toHaveBeenCalled();
  });

  it("Clear posts null", async () => {
    api.mockResolvedValue({ ok: true, data: {} });
    const changed = render({ scriptId: "s1", scriptTitle: "Test take" });
    const clear = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Clear") as HTMLButtonElement;
    await act(async () => { clear.click(); });
    expect(api.mock.calls[0][1].body).toBe(JSON.stringify({ scriptId: null }));
    expect(changed).toHaveBeenCalled();
  });

  it("a refused save says so and does not reload as if it worked", async () => {
    api.mockResolvedValue({ ok: false, error: { message: "That script does not exist in this project" } });
    const changed = render();
    const select = host.querySelector("select") as HTMLSelectElement;
    await act(async () => {
      select.value = "s1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("does not exist in this project");
    expect(changed).not.toHaveBeenCalled();
  });

  it("column missing: no picker per session, and the notice names video_session_script_link.sql", () => {
    const link: ScriptLink = { state: "not-set-up", scripts: [], error: "Tying a recording to a script needs a database update that has not been run yet — docs/SQL/video_session_script_link.sql." };
    render({ link });
    expect(host.textContent).toBe("");
    act(() => { root.render(<SessionScriptNotice link={link} />); });
    expect(host.textContent).toContain("video_session_script_link.sql");
    expect(host.textContent).not.toContain("teleprompter_scripts_setup.sql");
    expect(host.textContent).toContain("Everything else here works as usual");
  });

  it("scripts table missing: the notice names teleprompter_scripts_setup.sql, not the column file", () => {
    const link: ScriptLink = { state: "not-set-up", scripts: [], error: "Saved scripts are not set up on this database yet — docs/SQL/teleprompter_scripts_setup.sql has not been run." };
    act(() => { root.render(<SessionScriptNotice link={link} />); });
    expect(host.textContent).toContain("teleprompter_scripts_setup.sql");
    expect(host.textContent).not.toContain("video_session_script_link.sql");
  });

  it("the Clear button uses the app's real button classes", () => {
    render({ scriptId: "s1", scriptTitle: "Test take" });
    const clear = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Clear") as HTMLButtonElement;
    expect(clear.className).toBe("btn btn-sm");
  });

  it("when the only saved script is the linked one there is no empty picker", () => {
    render({ scriptId: "s1", scriptTitle: "Test take", link: { state: "ready", scripts: [{ id: "s1", title: "Test take" }], error: "" } });
    expect(host.querySelector("select")).toBeNull();
    expect(host.textContent).not.toContain("No saved scripts yet");
  });

  it("unreadable scripts are not reported as 'not set up'", () => {
    expect(scriptLineSentence({ state: "unreadable", scripts: [], error: "timeout" })).toBe("The saved scripts could not be read: timeout");
    render({ link: { state: "unreadable", scripts: [], error: "timeout" } });
    expect(host.textContent).not.toContain("database update");
  });

  it("with no saved scripts it says where to make one", () => {
    render({ link: { state: "ready", scripts: [], error: "" } });
    expect(host.querySelector("select")).toBeNull();
    expect(host.textContent).toContain("save one on the Teleprompter screen");
  });
});
