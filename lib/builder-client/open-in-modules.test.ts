import { describe, expect, it } from "vitest";
import { applyMasterToFollowers, findOpenableMaster } from "./open-in-modules";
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

describe("applyMasterToFollowers", () => {
  it("replaces only canonical copies of that master, keeping their ids", () => {
    const follower = section({ id: "a", canonical: true, savedSectionId: "ss1" });
    const unlocked = section({ id: "b", canonical: false, savedSectionId: "ss1", title: "Edited" });
    const other = section({ id: "c", canonical: true, savedSectionId: "ss2" });
    const out = applyMasterToFollowers([follower, unlocked, other], master("ss1", "new"));
    expect(out[0].id).toBe("a");
    expect(out[0].modules[0].settings.text).toBe("new");
    expect((out[0] as unknown as { canonical: boolean }).canonical).toBe(true);
    expect(out[1]).toBe(unlocked);
    expect(out[2]).toBe(other);
  });
});
