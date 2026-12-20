/**
 * "Open in Modules" on a canonical section of the page editor.
 *
 * Two small rules, kept pure so a test can reach them:
 *
 *  - the link is offered only for a section that FOLLOWS a master (canonical)
 *    AND whose master still exists. A copy whose saved section was deleted has
 *    nothing to open, so offering the link would open an editor on nothing.
 *  - after the dialog saves the master, the page editor holds its OWN copy of
 *    the page. Every canonical copy of that master in the draft must take the
 *    new content at once, or a later page save writes the old content back over
 *    the master's fan-out. Only copies that follow (`canonical === true`) are
 *    touched; a hand-edited, unlocked copy keeps its edits.
 */
import type { BuilderSavedSectionRecord, BuilderTemplateSection } from "./builder-template";

type Lineage = { savedSectionId?: string; canonical?: boolean };

export function findOpenableMaster(
  section: BuilderTemplateSection,
  savedSections: BuilderSavedSectionRecord[]
): BuilderSavedSectionRecord | null {
  const { savedSectionId, canonical } = section as BuilderTemplateSection & Lineage;
  if (canonical !== true || !savedSectionId) return null;
  return savedSections.find((candidate) => candidate.id === savedSectionId) ?? null;
}

export function applyMasterToFollowers(
  sections: BuilderTemplateSection[],
  master: BuilderSavedSectionRecord
): BuilderTemplateSection[] {
  return sections.map((section) => {
    const lineage = section as BuilderTemplateSection & Lineage;
    if (lineage.canonical !== true || lineage.savedSectionId !== master.id) return section;
    return {
      ...master.section,
      id: section.id,
      savedSectionId: master.id,
      canonical: true,
      background: { ...master.section.background },
      modules: master.section.modules.map((m) => ({ ...m, settings: { ...m.settings } }))
    } as BuilderTemplateSection;
  });
}
