// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TeleprompterPanel from "./teleprompter-panel";
import { SCRIPT_KEY, SETTINGS_KEY } from "./teleprompter-settings";

/**
 * Assets › Teleprompter (SC-982): the empty screen says why Start is off, the
 * prompter opens stopped and answers the keys, mirror turns the text and not
 * the controls, and a reload brings the script back.
 *
 * What jsdom CANNOT show is the text actually moving — it lays nothing out, so
 * every height is 0. That is covered as arithmetic in
 * teleprompter-settings.test.ts and was watched in a real browser.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

function q<T extends Element = HTMLElement>(testid: string): T | null {
  return document.body.querySelector<T>(`[data-testid="${testid}"]`);
}

function must<T extends Element = HTMLElement>(testid: string): T {
  const el = q<T>(testid);
  if (!el) throw new Error(`nothing on the screen is marked ${testid}`);
  return el;
}

async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<TeleprompterPanel />);
  });
}

async function unmount() {
  await act(async () => {
    root.unmount();
  });
  host.remove();
}

/** React tracks an input's value itself, so a typed value goes in through the native setter. */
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
}

async function key(k: string) {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  });
}

async function choose(file: File) {
  const input = must<HTMLInputElement>("studio-prompter-file");
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  // Reading a file is a promise or two away.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

const SCRIPT = "Hello and welcome. This is the first line of the script.\n\nAnd this is the second.";

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(async () => {
  await unmount();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the setup screen", () => {
  it("with nothing loaded, says so and says why Start is off", async () => {
    await mount();
    expect(must("studio-prompter-empty").textContent).toContain("Nothing to read yet");
    expect(must<HTMLButtonElement>("studio-prompter-start").disabled).toBe(true);
    expect(host.textContent).toContain("Off because there is no script to read.");
    expect(q("studio-prompter-length")).toBeNull();
  });

  it("with a script, counts the words, tells the time and turns Start on", async () => {
    await mount();
    await type(must<HTMLTextAreaElement>("studio-prompter-script"), SCRIPT);
    expect(must("studio-prompter-length").textContent).toBe("16 words, about 7 seconds at 140 words a minute.");
    expect(must<HTMLButtonElement>("studio-prompter-start").disabled).toBe(false);
    expect(q("studio-prompter-empty")).toBeNull();
  });

  it("a reload brings back the script and the settings", async () => {
    await mount();
    await type(must<HTMLInputElement>("studio-prompter-title"), "Opening");
    await type(must<HTMLTextAreaElement>("studio-prompter-script"), SCRIPT);
    await click(must("studio-prompter-set-mirror"));
    await unmount();
    await mount();
    expect(must<HTMLInputElement>("studio-prompter-title").value).toBe("Opening");
    expect(must<HTMLTextAreaElement>("studio-prompter-script").value).toBe(SCRIPT);
    expect(must<HTMLInputElement>("studio-prompter-set-mirror").checked).toBe(true);
  });

  it("says so when the browser could not keep the script", async () => {
    await mount();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    await type(must<HTMLTextAreaElement>("studio-prompter-script"), SCRIPT);
    expect(must("studio-prompter-not-kept").textContent).toContain("will be gone");
  });

  it("a typed speed is kept as typed until he leaves the box, then pulled inside the limits", async () => {
    await mount();
    const speed = must<HTMLInputElement>("studio-prompter-set-wpm");
    await type(speed, "1");
    expect(speed.value).toBe("1");
    await act(async () => {
      speed.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(must<HTMLInputElement>("studio-prompter-set-wpm").value).toBe("60");
    expect(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) as string).wpm).toBe(60);
  });

  it("loads a text file into the box and says which file", async () => {
    await mount();
    await choose(new File(["From a file.\n\nSecond paragraph."], "Opening.txt", { type: "text/plain" }));
    expect(must<HTMLTextAreaElement>("studio-prompter-script").value).toBe("From a file.\n\nSecond paragraph.");
    expect(must<HTMLInputElement>("studio-prompter-title").value).toBe("Opening");
    expect(must("studio-prompter-loaded").textContent).toBe('Loaded "Opening.txt".');
    expect(JSON.parse(window.localStorage.getItem(SCRIPT_KEY) as string).title).toBe("Opening");
  });

  it("refuses a PDF in words, and leaves the script that was there alone", async () => {
    await mount();
    await type(must<HTMLTextAreaElement>("studio-prompter-script"), SCRIPT);
    await choose(new File(["%PDF"], "talk.pdf", { type: "application/pdf" }));
    expect(must("studio-prompter-load-error").textContent).toContain("A PDF cannot be read here yet");
    expect(must<HTMLTextAreaElement>("studio-prompter-script").value).toBe(SCRIPT);
  });

  it("asks before a file replaces a script already in the box, and keeps it on No", async () => {
    await mount();
    await type(must<HTMLTextAreaElement>("studio-prompter-script"), SCRIPT);
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    await choose(new File(["Something else."], "other.txt", { type: "text/plain" }));
    expect(ask).toHaveBeenCalledWith('Replace the script in the box with "other.txt"?');
    expect(must<HTMLTextAreaElement>("studio-prompter-script").value).toBe(SCRIPT);
  });
});

describe("the prompter", () => {
  async function open(settings: Record<string, unknown> = {}) {
    window.localStorage.setItem(SCRIPT_KEY, JSON.stringify({ title: "Opening", text: SCRIPT }));
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    await mount();
    await click(must("studio-prompter-start"));
  }

  it("opens over the whole window, stopped, showing the script and how to start", async () => {
    await open();
    const stage = must("studio-prompter-stage");
    expect(stage.parentElement).toBe(document.body);
    expect(stage.getAttribute("data-phase")).toBe("ready");
    expect(stage.getAttribute("aria-label")).toBe("Teleprompter: Opening");
    expect(must("studio-prompter-text").textContent).toBe(SCRIPT);
    expect(must("studio-prompter-hint").textContent).toBe("Press Space, or tap, to start");
    expect(must("studio-prompter-clock").textContent).toBe("0:00 of 0:07");
  });

  it("Space counts down, then starts; Space again pauses", async () => {
    vi.useFakeTimers();
    await open({ countdownS: 3 });
    await key(" ");
    expect(must("studio-prompter-stage").getAttribute("data-phase")).toBe("counting");
    expect(must("studio-prompter-count").textContent).toBe("3");
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(must("studio-prompter-count").textContent).toBe("2");
    // Each second sets the next one's timer, so they are walked one at a time.
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(must("studio-prompter-count").textContent).toBe("1");
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(must("studio-prompter-stage").getAttribute("data-phase")).toBe("playing");
    expect(q("studio-prompter-count")).toBeNull();
    expect(must("studio-prompter-toggle").textContent).toBe("Pause");
    await key(" ");
    expect(must("studio-prompter-stage").getAttribute("data-phase")).toBe("paused");
    expect(must("studio-prompter-hint").textContent).toContain("Paused");
  });

  it("with no countdown, Space starts at once", async () => {
    await open({ countdownS: 0 });
    await key(" ");
    expect(must("studio-prompter-stage").getAttribute("data-phase")).toBe("playing");
  });

  it("the arrow keys change the speed, = and - the text size, and both are remembered", async () => {
    await open();
    await key("ArrowUp");
    await key("ArrowUp");
    expect(must("studio-prompter-wpm").textContent).toBe("150 words a minute");
    await key("ArrowDown");
    expect(must("studio-prompter-wpm").textContent).toBe("145 words a minute");
    await key("=");
    expect(must("studio-prompter-size").textContent).toBe("60");
    expect(must("studio-prompter-text").style.fontSize).toBe("60px");
    await key("-");
    await key("-");
    expect(must("studio-prompter-size").textContent).toBe("52");
    const kept = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) as string);
    expect(kept.wpm).toBe(145);
    expect(kept.fontPx).toBe(52);
  });

  it("mirror turns the reading area and leaves the controls readable", async () => {
    await open();
    const view = must("studio-prompter-view");
    expect(view.style.transform).toBe("scale(1, 1)");
    await key("m");
    expect(must("studio-prompter-view").style.transform).toBe("scale(-1, 1)");
    expect(must("studio-prompter-mirror").getAttribute("aria-pressed")).toBe("true");
    // The bar is beside the reading area, not inside it, so it is not turned.
    expect(must("studio-prompter-view").contains(must("studio-prompter-bar"))).toBe(false);
    expect(must("studio-prompter-bar").style.transform).toBe("");
    await key("v");
    expect(must("studio-prompter-view").style.transform).toBe("scale(-1, -1)");
  });

  it("G takes the reading line away and brings it back", async () => {
    await open();
    expect(q("studio-prompter-guide")).not.toBeNull();
    await key("g");
    expect(q("studio-prompter-guide")).toBeNull();
    await key("g");
    expect(q("studio-prompter-guide")).not.toBeNull();
  });

  it("a key with Command or Control held is left for the browser", async () => {
    await open();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", metaKey: true, bubbles: true, cancelable: true }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "=", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(must("studio-prompter-size").textContent).toBe("56");
  });

  it("Esc closes it and the setup screen is still there with the script", async () => {
    await open();
    await key("Escape");
    expect(q("studio-prompter-stage")).toBeNull();
    expect(must<HTMLTextAreaElement>("studio-prompter-script").value).toBe(SCRIPT);
    expect(document.body.style.overflow).toBe("");
  });

  it("the buttons do what the keys do", async () => {
    await open({ countdownS: 0 });
    await click(must("studio-prompter-faster"));
    expect(must("studio-prompter-wpm").textContent).toBe("145 words a minute");
    await click(must("studio-prompter-bigger"));
    expect(must("studio-prompter-size").textContent).toBe("60");
    await click(must("studio-prompter-toggle"));
    expect(must("studio-prompter-stage").getAttribute("data-phase")).toBe("playing");
    await click(must("studio-prompter-top"));
    expect(must("studio-prompter-stage").getAttribute("data-phase")).toBe("ready");
    await click(must("studio-prompter-close"));
    expect(q("studio-prompter-stage")).toBeNull();
  });
});
