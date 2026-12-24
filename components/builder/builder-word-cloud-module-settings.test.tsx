// @vitest-environment jsdom
import { act } from "react-dom/test-utils";
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/builder-admin-fetch", () => ({ builderAdminFetch: fetchMock }));
import { BuilderWordCloudModuleSettings } from "./builder-word-cloud-module-settings";
import { WordCloudModule } from "./builder-word-cloud-module";
import { createEmptyModule } from "@/lib/builder-template";

const panelHtml = (settings: Record<string, string> = {}) => {
  const m = createEmptyModule("word-cloud");
  return renderToStaticMarkup(
    <BuilderWordCloudModuleSettings module={{ ...m, settings: { ...m.settings, ...settings } } as never} onUpdateModule={() => {}} />
  );
};

describe("Word cloud settings panel", () => {
  it("declares its word manager so check_panels measures it", () => {
    expect(panelHtml()).toContain('data-lattice-pairs="1"');
  });

  it("names each word's controls", () => {
    const html = panelHtml();
    expect(html).toContain('aria-label="Word 1 text"');
    expect(html).toContain('aria-label="Weight of word 5"');
    expect(html).toContain('aria-label="Move word 1 up"');
    expect(html).toContain('aria-label="Remove word 2"');
  });

  it("offers the paste box and the look controls", () => {
    const html = panelHtml();
    expect(html).toContain("Paste many words");
    expect(html).toContain('aria-label="Font"');
    expect(html).toContain('aria-label="Thickness"');
    expect(html).toContain('aria-label="Word colour 1"');
  });
});

describe("Word cloud drawing", () => {
  const draw = (settings: Record<string, string>, liveSite = false) =>
    renderToStaticMarkup(<WordCloudModule settings={settings} liveSite={liveSite} />);

  it("draws a heavier word larger", () => {
    const html = draw(createEmptyModule("word-cloud").settings);
    expect(html).toContain("Community");
    expect(html).toContain("data-weight-size=\"80\"");
  });

  it("shows words as text, never as HTML", () => {
    const html = draw({ words: JSON.stringify([{ id: "a", text: "<b>x</b>", weight: 5 }]) });
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).not.toContain("<b>x</b>");
  });

  it("never loads a font outside the list or paints a colour that is not #rrggbb", () => {
    const html = draw({
      words: JSON.stringify([{ id: "a", text: "x", weight: 5 }]),
      font: "evil&x=1",
      colors: JSON.stringify(["red", "url(x)"])
    });
    expect(html).toContain("family=Montserrat:");
    expect(html).not.toContain("evil");
    expect(html).not.toContain("url(x)");
  });

  it("renders nothing at all on a live site with no words, and a note to the builder otherwise", () => {
    expect(draw({ words: "[]" }, true)).toBe("");
    expect(draw({ words: "[]" }, false)).toContain("Add words");
  });
});

describe("Word cloud word field typing", () => {
  it("keeps the space when a two-word phrase is typed one key at a time", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let latest: Record<string, unknown> = {};
    function Harness() {
      const [mod, setMod] = useState(() => {
        const m = createEmptyModule("word-cloud");
        return { ...m, settings: { ...m.settings, words: JSON.stringify([{ id: "word-1", text: "", weight: 5 }]) } };
      });
      latest = mod.settings;
      return <BuilderWordCloudModuleSettings module={mod as never} onUpdateModule={(fn) => setMod((cur) => fn(cur as never) as never)} />;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness />));
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    for (const ch of "Ice cream") {
      const input = container.querySelector('input[aria-label="Word 1 text"]') as HTMLInputElement;
      await act(async () => {
        setter.call(input, input.value + ch);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    const input = container.querySelector('input[aria-label="Word 1 text"]') as HTMLInputElement;
    expect(input.value).toBe("Ice cream");
    expect(JSON.parse(String(latest.words))[0].text).toBe("Ice cream");
    await act(async () => root.unmount());
    container.remove();
  });
});

describe("Word cloud Suggest weights with AI", () => {
  async function mount(answer: Promise<Response>, startWords: unknown[] = [{ id: "a", text: "Alpha", weight: 5 }, { id: "b", text: "Beta", weight: 5 }]) {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    fetchMock.mockReturnValue(answer);
    let latest: Record<string, unknown> = {};
    let updates = 0;
    function Harness() {
      const [mod, setMod] = useState(() => {
        const m = createEmptyModule("word-cloud");
        return { ...m, settings: { ...m.settings, words: JSON.stringify(startWords) } };
      });
      latest = mod.settings;
      return <BuilderWordCloudModuleSettings module={mod as never} onUpdateModule={(fn) => { updates += 1; setMod((cur) => fn(cur as never) as never); }} />;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness />));
    const button = () => Array.from(container.querySelectorAll("button")).find((b) => /Suggest Weights/i.test(b.textContent ?? "")) as HTMLButtonElement;
    return { container, root, button, updates: () => updates, weights: () => JSON.parse(String(latest.words)).map((w: { weight: number }) => w.weight) };
  }
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it("locks the word and weight fields while the AI answers, then fills the weights", async () => {
    let release!: (r: Response) => void;
    const { container, root, button, weights } = await mount(new Promise<Response>((r) => (release = r)));
    expect(button()).toBeTruthy();
    await act(async () => button().click());
    expect((container.querySelector('input[aria-label="Word 1 text"]') as HTMLInputElement).disabled).toBe(true);
    expect((container.querySelector('select[aria-label="Weight of word 1"]') as HTMLSelectElement).disabled).toBe(true);
    expect(container.textContent).toContain("The AI is working");
    await act(async () => release(json(200, { ok: true, data: { weights: [9, 2] } })));
    expect((container.querySelector('input[aria-label="Word 1 text"]') as HTMLInputElement).disabled).toBe(false);
    expect(weights()).toEqual([9, 2]);
    await act(async () => root.unmount());
    container.remove();
  });

  it("changes nothing and says why when the call fails or the answer misses a word", async () => {
    for (const reply of [json(502, { error: "The AI said no." }), json(200, { ok: true, data: { weights: [9] } })]) {
      const { container, root, button, weights } = await mount(Promise.resolve(reply));
      await act(async () => button().click());
      expect(weights()).toEqual([5, 5]);
      expect(container.querySelector('[role="alert"]')?.textContent ?? "").toMatch(/AI/);
      expect((container.querySelector('select[aria-label="Weight of word 1"]') as HTMLSelectElement).disabled).toBe(false);
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("locks Add, Remove, reorder and paste too while the AI answers", async () => {
    let release!: (r: Response) => void;
    const { container, root, button } = await mount(new Promise<Response>((r) => (release = r)));
    await act(async () => button().click());
    const labelled = (re: RegExp) => Array.from(container.querySelectorAll("button")).filter((b) => re.test(`${b.textContent} ${b.getAttribute("aria-label")}`));
    for (const b of [...labelled(/Add Word/), ...labelled(/Remove word/), ...labelled(/Move word/), ...labelled(/Replace All|Add These/)]) expect(b.disabled).toBe(true);
    expect(labelled(/Remove word/).length).toBe(2);
    await act(async () => release(json(200, { ok: true, data: { weights: [4, 4] } })));
    await act(async () => root.unmount());
    container.remove();
  });

  it("sends only words that have text, and weighs them by id (a blank row keeps its weight)", async () => {
    fetchMock.mockClear();
    const { container, root, button, weights } = await mount(Promise.resolve(json(200, { ok: true, data: { weights: [9, 2] } })), [
      { id: "a", text: "Alpha", weight: 5 }, { id: "blank", text: "", weight: 6 }, { id: "b", text: "Beta", weight: 5 }
    ]);
    await act(async () => button().click());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ words: ["Alpha", "Beta"] });
    expect(weights()).toEqual([9, 6, 2]);
    await act(async () => root.unmount());
    container.remove();
  });

  it("drops an answer that arrives after the panel has closed", async () => {
    let release!: (r: Response) => void;
    const { container, root, button, updates } = await mount(new Promise<Response>((r) => (release = r)));
    await act(async () => button().click());
    await act(async () => root.unmount());
    await act(async () => release(json(200, { ok: true, data: { weights: [9, 9] } })));
    expect(updates()).toBe(0);
    container.remove();
  });
});

describe("Word cloud Discovery", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  async function mount(startWords: unknown[] = [{ id: "a", text: "Reef", weight: 9 }]) {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let latest: Record<string, unknown> = {};
    function Harness() {
      const [mod, setMod] = useState(() => {
        const m = createEmptyModule("word-cloud");
        return { ...m, settings: { ...m.settings, words: JSON.stringify(startWords) } };
      });
      latest = mod.settings;
      return <BuilderWordCloudModuleSettings module={mod as never} onUpdateModule={(fn) => setMod((cur) => fn(cur as never) as never)} />;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness />));
    return { container, root, words: () => JSON.parse(String(latest.words)) as { text: string; weight: number }[] };
  }
  const type = async (el: HTMLTextAreaElement | HTMLInputElement, value: string) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const button = (c: HTMLElement, re: RegExp) => Array.from(c.querySelectorAll("button")).find((b) => re.test(b.textContent ?? "")) as HTMLButtonElement;

  it("shows the Discovery section with its limits", () => {
    const html = panelHtml();
    expect(html).toContain("Find keywords");
    expect(html).toContain('aria-label="Choose documents"');
    expect(html).toContain('aria-label="Web addresses"');
    expect(html).toContain("How Many Keywords");
    expect(html).toContain("Find Keywords");
    expect(html).toContain("never uploaded");
  });

  it("finds keywords on a web page, adds the ticked ones at weight 5, and never twice", async () => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(json(200, { ok: true, data: { pages: [{ address: "https://example.org/", text: "tide pool. Tide pool. reef reef. kelp kelp kelp" }] } }));
    const { container, root, words } = await mount();
    expect(button(container, /Find Keywords/).disabled).toBe(true);
    await type(container.querySelector('textarea[aria-label="Web addresses"]') as HTMLTextAreaElement, "example.org");
    await act(async () => button(container, /Find Keywords/).click());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ addresses: ["https://example.org/"] });
    const list = container.querySelector('[aria-label="Keywords found, most used first"]')!;
    expect(list.textContent).toMatch(/kelp.*3 times/);
    expect(list.textContent).toMatch(/reef.*already in the cloud/);
    const box = (name: string) => Array.from(list.querySelectorAll("label")).find((l) => l.textContent?.startsWith(name))!.querySelector("input") as HTMLInputElement;
    await act(async () => box("kelp").click());
    await act(async () => box("reef").click());
    await act(async () => button(container, /Add Ticked Words/).click());
    expect(words().map((w) => [w.text, w.weight])).toEqual([["Reef", 9], ["kelp", 5]]);
    expect(container.textContent).toContain("Added 1 word");
    await act(async () => root.unmount());
    container.remove();
  });

  it("names an address that could not be read, and says nothing could be read rather than 'no keywords'", async () => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(json(200, { ok: true, data: { pages: [{ address: "http://localhost:3001/", problem: "points to a private or local machine, so it was not read" }] } }));
    const { container, root } = await mount();
    await type(container.querySelector('textarea[aria-label="Web addresses"]') as HTMLTextAreaElement, "http://localhost:3001/");
    await act(async () => button(container, /Find Keywords/).click());
    expect(container.querySelector('[aria-label="What was read"]')!.textContent).toContain("private or local machine");
    expect(container.textContent).toContain("Nothing could be read");
    expect(container.querySelector('[aria-label="Keywords found, most used first"]')).toBeNull();
    await act(async () => root.unmount());
    container.remove();
  });

  it("refuses an address that is not one without asking the server, and a failed call names the reason", async () => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(json(401, { error: "Sign in to read web pages." }));
    const { container, root } = await mount();
    await type(container.querySelector('textarea[aria-label="Web addresses"]') as HTMLTextAreaElement, "ftp://x.org\nexample.org");
    await act(async () => button(container, /Find Keywords/).click());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ addresses: ["https://example.org/"] });
    const read = container.querySelector('[aria-label="What was read"]')!.textContent!;
    expect(read).toContain("ftp://x.org");
    expect(read).toContain("Sign in to read web pages.");
    await act(async () => root.unmount());
    container.remove();
  });

  it("names a mistyped address once, with its reason and without repeating it", async () => {
    fetchMock.mockReset();
    const { container, root } = await mount();
    await type(container.querySelector('textarea[aria-label="Web addresses"]') as HTMLTextAreaElement, "foo bar");
    await act(async () => button(container, /Find Keywords/).click());
    expect(container.querySelector('[aria-label="What was read"]')!.textContent).toBe("foo bar is not a web address.");
    await act(async () => root.unmount());
    container.remove();
  });

  it("will not take more than 100 words in total", async () => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(json(200, { ok: true, data: { pages: [{ address: "https://example.org/", text: "tide tide kelp kelp" }] } }));
    const full = Array.from({ length: 99 }, (_, i) => ({ id: `w${i}`, text: `word${i}`, weight: 1 }));
    const { container, root, words } = await mount(full);
    await type(container.querySelector('textarea[aria-label="Web addresses"]') as HTMLTextAreaElement, "example.org");
    await act(async () => button(container, /Find Keywords/).click());
    for (const input of Array.from(container.querySelectorAll('[aria-label="Keywords found, most used first"] input'))) await act(async () => (input as HTMLInputElement).click());
    await act(async () => button(container, /Add Ticked Words/).click());
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/at most 100.*No words were added/);
    expect(words()).toHaveLength(99);
    await act(async () => root.unmount());
    container.remove();
  });
});

describe("Word cloud web search (SC-1150)", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  async function mount() {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let latest: Record<string, unknown> = {};
    function Harness() {
      const [mod, setMod] = useState(() => {
        const m = createEmptyModule("word-cloud");
        return { ...m, settings: { ...m.settings, words: JSON.stringify([{ id: "a", text: "tennis", weight: 9 }, { id: "b", text: "coaching", weight: 5 }]) } };
      });
      latest = mod.settings;
      return <BuilderWordCloudModuleSettings module={mod as never} onUpdateModule={(fn) => setMod((cur) => fn(cur as never) as never)} />;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness />));
    return { container, root, words: () => JSON.parse(String(latest.words)) as { text: string; weight: number }[] };
  }
  const button = (c: HTMLElement, re: RegExp) => Array.from(c.querySelectorAll("button")).find((b) => re.test(b.textContent ?? "")) as HTMLButtonElement;
  const box = (c: Element, name: string) => Array.from(c.querySelectorAll("label")).find((l) => l.textContent?.startsWith(name))!.querySelector("input") as HTMLInputElement;

  it("searches only from the ticked words, lists the related ones, and adds the ticked at weight 5", async () => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(json(200, { ok: true, data: { terms: ["junior tennis", "Tennis", "serve tips"], searches: 2 } }));
    const { container, root, words } = await mount();
    expect(button(container, /Search the Web/).disabled).toBe(true);
    await act(async () => box(container.querySelector('[aria-label="Cloud words to search from"]')!, "tennis").click());
    await act(async () => button(container, /Search the Web/).click());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ words: ["tennis"], count: 20 });
    const list = container.querySelector('[aria-label="Related words found, most related first"]')!;
    expect(list.textContent).toBe("junior tennisserve tips");
    await act(async () => box(list, "serve tips").click());
    await act(async () => button(container, /Add Ticked Words/).click());
    expect(words().map((w) => [w.text, w.weight])).toEqual([["tennis", 9], ["coaching", 5], ["serve tips", 5]]);
    await act(async () => root.unmount());
    container.remove();
  });

  it("Select All and Clear All tick every cloud word, and a failed search lists nothing", async () => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(json(502, { error: "The web search did not work, so no words were suggested. Try again in a minute. Nothing was changed." }));
    const { container, root } = await mount();
    await act(async () => button(container, /Select All/).click());
    expect(JSON.parse(JSON.stringify(Array.from(container.querySelectorAll('[aria-label="Cloud words to search from"] input')).map((i) => (i as HTMLInputElement).checked)))).toEqual([true, true]);
    await act(async () => button(container, /Clear All/).click());
    expect(button(container, /Search the Web/).disabled).toBe(true);
    await act(async () => button(container, /Select All/).click());
    await act(async () => button(container, /Search the Web/).click());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).words).toEqual(["tennis", "coaching"]);
    expect(container.querySelector('[role="alert"]')!.textContent).toMatch(/web search did not work/);
    expect(container.querySelector('[aria-label="Related words found, most related first"]')).toBeNull();
    await act(async () => root.unmount());
    container.remove();
  });
});


describe("Word cloud tabs (SC-1151)", () => {
  async function mount() {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    function Harness() {
      const [mod, setMod] = useState(() => createEmptyModule("word-cloud"));
      return <BuilderWordCloudModuleSettings module={mod as never} onUpdateModule={(fn) => setMod((c) => fn(c as never) as never)} />;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness />));
    const tabs = () => Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const key = (el: Element, k: string) =>
      act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    const close = async () => { await act(async () => root.unmount()); container.remove(); };
    return { container, tabs, key, close };
  }

  it("shows Keywords, Discovery, Settings and Style, with Keywords open first", async () => {
    const { container, tabs, close } = await mount();
    expect(tabs().map((t) => t.textContent)).toEqual(["Keywords", "Discovery", "Settings", "Style"]);
    expect(tabs().map((t) => t.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false"]);
    expect(container.querySelector("[data-tab]")?.getAttribute("data-tab")).toBe("keywords");
    await close();
  });

  it("keeps every tab's controls in the page, so typed text survives a switch", async () => {
    const { container, tabs, close } = await mount();
    const paste = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Paste words"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(paste(), "Ideas, 7");
      paste().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(paste().value).toBe("Ideas, 7");
    await act(async () => tabs()[3].click());
    expect(container.querySelector("[data-tab]")?.getAttribute("data-tab")).toBe("style");
    // The other tabs' controls are still mounted, only hidden by the stylesheet.
    expect(container.querySelector('select[aria-label="Font"]')).not.toBeNull();
    // Spacing is the one dropdown whose options are Tight / Normal / Loose.
    const spacing = Array.from(container.querySelectorAll("select")).find((sel) => Array.from(sel.options).map((o) => o.value).join() === "tight,normal,loose");
    expect(spacing).toBeTruthy();
    await act(async () => tabs()[0].click());
    expect(paste().value).toBe("Ideas, 7");
    await close();
  });

  it("keeps a Discovery result list on screen after switching tabs and back", async () => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true, data: { pages: [{ address: "https://example.org/", text: "tide pool. Tide pool. reef reef. kelp kelp kelp" }] } }), { status: 200 }));
    const { container, tabs, close } = await mount();
    await act(async () => tabs()[1].click());
    const addresses = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Web addresses"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(addresses, "example.org");
      addresses.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const find = Array.from(container.querySelectorAll("button")).find((b) => /Find Keywords/.test(b.textContent ?? ""))!;
    await act(async () => find.click());
    const listText = () => container.querySelector('[aria-label="Keywords found, most used first"]')?.textContent ?? "";
    expect(listText()).toMatch(/kelp.*3 times/);
    const before = listText();
    await act(async () => tabs()[3].click());
    await act(async () => tabs()[1].click());
    expect(listText()).toBe(before);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await close();
  });

  it("moves between tabs with the arrow keys, Home and End, and focus follows", async () => {
    const { tabs, key, close } = await mount();
    await key(tabs()[0], "ArrowRight");
    expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs()[1]);
    await key(tabs()[1], "End");
    expect(tabs()[3].getAttribute("aria-selected")).toBe("true");
    await key(tabs()[3], "ArrowRight");
    expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
    await key(tabs()[0], "ArrowLeft");
    expect(tabs()[3].getAttribute("aria-selected")).toBe("true");
    await key(tabs()[3], "Home");
    expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
    // Only the open tab is in the Tab order.
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1, -1]);
    await close();
  });

  it("puts each control on the tab the ticket names", () => {
    const html = panelHtml();
    const at = (s: string) => html.indexOf(s);
    const cols = [at("Words and weights"), at("How Many Keywords"), at("Turned Words"), at('aria-label="Font"')];
    expect(cols.every((n) => n >= 0)).toBe(true);
    expect(cols).toEqual([...cols].sort((a, b) => a - b));
    expect(at("Spacing")).toBeGreaterThan(cols[2]);
    expect(at("Spacing")).toBeLessThan(cols[3]);
  });
});
