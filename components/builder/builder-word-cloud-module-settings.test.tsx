import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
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
