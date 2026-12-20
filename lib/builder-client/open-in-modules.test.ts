import { describe, expect, it } from "vitest";
import { takeServerRewrites, findOpenableMaster } from "./open-in-modules";
import type { BuilderSavedSectionRecord, BuilderTemplateSection } from "./builder-template";

function section(over: Record<string, unknown>): BuilderTemplateSection {
  return { id: "s1", title: "Footer", background: {}, modules: [], ...over } as unknown as BuilderTemplateSection;
}
function master(id: string, text: string): BuilderSavedSectionRecord {
  return {
    id,
    name: "Footer",
    isPrivate: false,
    createdAt: "",
    updatedAt: "",
    section: section({
      id: "master",
      modules: [{ id: "m1", type: "text", column: "main", settings: { text } }]
    })
  } as unknown as BuilderSavedSectionRecord;
}

describe("findOpenableMaster", () => {
  const masters = [master("ss1", "new")];
  it("returns the master for a canonical section whose master exists", () => {
    expect(findOpenableMaster(section({ canonical: true, savedSectionId: "ss1" }), masters)?.id).toBe("ss1");
  });
  it("returns null for a section that does not follow its master", () => {
    expect(findOpenableMaster(section({ canonical: false, savedSectionId: "ss1" }), masters)).toBeNull();
    expect(findOpenableMaster(section({}), masters)).toBeNull();
  });
  it("returns null when the saved section was deleted", () => {
    expect(findOpenableMaster(section({ canonical: true, savedSectionId: "gone" }), masters)).toBeNull();
  });
});

describe("findOpenableMaster and the old canonicalLocked flag", () => {
  it("offers nothing for a copy the server treats as locked", () => {
    const masters = [master("ss1", "new")];
    expect(findOpenableMaster(section({ canonical: true, canonicalLocked: true, savedSectionId: "ss1" }), masters)).toBeNull();
  });
});

describe("takeServerRewrites", () => {
  const withText = (id: string, text: string) =>
    section({ id, canonical: true, savedSectionId: "ss1", modules: [{ id: "m", type: "text", column: "main", settings: { text } }] });

  it("takes over only sections the server changed, keeping the draft's own", () => {
    const before = [withText("a", "old"), withText("drifted", "hand edit"), section({ id: "x", title: "Saved" })];
    const after = [withText("a", "new"), withText("drifted", "hand edit"), section({ id: "x", title: "Saved" })];
    const draft = [withText("a", "old"), withText("drifted", "unsaved edit"), section({ id: "x", title: "Typing" })];
    const out = takeServerRewrites(draft, before, after);
    expect(out[0].modules[0].settings.text).toBe("new");
    expect(out[1]).toBe(draft[1]);
    expect(out[2]).toBe(draft[2]);
  });
  it("leaves a copy locked with canonicalLocked alone when the server did", () => {
    const locked = section({ id: "l", canonical: true, canonicalLocked: true, savedSectionId: "ss1" });
    const draft = [locked];
    expect(takeServerRewrites(draft, [locked], [locked])).toBe(draft);
  });
});
