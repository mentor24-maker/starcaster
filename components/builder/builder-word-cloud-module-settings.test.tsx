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
