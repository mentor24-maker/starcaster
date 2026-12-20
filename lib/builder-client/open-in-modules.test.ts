import { describe, expect, it } from "vitest";
import { refreshAfterMasterSave, findOpenableMaster } from "./open-in-modules";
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

describe("refreshAfterMasterSave", () => {
  const copy = (id: string, text: string, over: Record<string, unknown> = {}) =>
    section({ id, canonical: true, savedSectionId: "ss1", modules: [{ id: "m", type: "text", column: "main", settings: { text } }], ...over });
  const page = (sections: BuilderTemplateSection[], updatedAt = "t1", rest: unknown = { title: "P" }) => ({ updatedAt, sections, rest });
  const masterSection = master("ss1", "new").section;
  const run = (over: Record<string, unknown>) =>
    refreshAfterMasterSave({ draft: [], before: page([]), after: page([]), loadedUpdatedAt: "t1", masterId: "ss1", masterSection, ...over } as never);

  it("takes only this master's rewritten copies and advances the stamp", () => {
    const draft = [copy("a", "old"), copy("drifted", "unsaved"), section({ id: "x", title: "Typing" })];
    const out = run({
      draft,
      before: page([copy("a", "old"), copy("drifted", "hand"), section({ id: "x" })]),
      after: page([copy("a", "new"), copy("drifted", "hand"), section({ id: "x" })], "t2")
    });
    expect(out.advanceStamp).toBe(true);
    expect((out.sections[0].modules[0].settings as { text: string }).text).toBe("new");
    expect(out.sections[1]).toBe(draft[1]);
    expect(out.sections[2]).toBe(draft[2]);
  });

  it("leaves a canonicalLocked copy alone", () => {
    const locked = copy("l", "old", { canonicalLocked: true });
    const draft = [locked];
    const out = run({ draft, before: page([locked]), after: page([locked], "t2") });
    expect(out.sections[0]).toBe(draft[0]);
  });

  it("does not take another tab's change to an unrelated section, and keeps the old stamp", () => {
    const draft = [copy("a", "old"), section({ id: "x", title: "My typing" })];
    const out = run({
      draft,
      before: page([copy("a", "old"), section({ id: "x", title: "Orig" })]),
      after: page([copy("a", "new"), section({ id: "x", title: "Other tab" })], "t2")
    });
    expect(out.advanceStamp).toBe(false);
    expect(out.sections[1]).toBe(draft[1]);
    expect((out.sections[0].modules[0].settings as { text: string }).text).toBe("new");
  });

  it("keeps the old stamp when the editor's page was already stale or other page fields changed", () => {
    const s = [copy("a", "old")];
    expect(run({ draft: s, before: page(s, "t0"), after: page(s, "t2") }).advanceStamp).toBe(false);
    expect(run({ draft: s, before: page(s), after: page(s, "t2", { title: "Renamed" }) }).advanceStamp).toBe(false);
  });

  it("gives an unsaved copy the new master content, keeping its id", () => {
    const draft = [copy("fresh", "old")];
    const out = run({ draft, before: page([]), after: page([], "t2") });
    expect(out.sections[0].id).toBe("fresh");
    expect((out.sections[0] as unknown as { savedSectionId: string }).savedSectionId).toBe("ss1");
    expect(JSON.stringify(out.sections[0].modules)).toContain("new");
  });

  it("does not touch an unsaved section that does not follow this master", () => {
    const other = section({ id: "o", canonical: true, savedSectionId: "ss2" });
    const out = run({ draft: [other] });
    expect(out.sections[0]).toBe(other);
  });
  it("keeps a copy the user unlocked and edited here, though the server still rewrote it", () => {
    const unlocked = copy("a", "typed", { canonical: false });
    const out = run({
      draft: [unlocked, copy("b", "old")],
      before: page([copy("a", "old"), copy("b", "old")]),
      after: page([copy("a", "new"), copy("b", "new")], "t2")
    });
    expect(out.sections[0]).toBe(unlocked);
    expect((out.sections[1].modules[0].settings as { text: string }).text).toBe("new");
  });

  it("on a page never saved (empty before/after), gives every following copy the master content", () => {
    const out = run({ draft: [copy("n1", "old"), section({ id: "x" })] });
    expect((out.sections[0].modules[0].settings as { text: string }).text).toBe("new");
    expect(out.sections[0].id).toBe("n1");
    expect(out.sections[1].id).toBe("x");
  });
});
