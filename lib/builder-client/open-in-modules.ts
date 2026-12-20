/**
 * "Open in Modules" on a canonical section of the page editor.
 *
 * Two small rules, kept pure so a test can reach them:
 *
 *  - the link is offered only for a section that FOLLOWS a master (canonical)
 *    AND whose master still exists. A copy whose saved section was deleted has
 *    nothing to open, so offering the link would open an editor on nothing.
 *  - after the dialog saves the master, the page editor holds its OWN copy of
 *    the page, and the server has already rewritten the copies it follows. The
 *    editor takes the server's result (see takeServerRewrites) instead of
 *    rebuilding copies itself, so a copy the server left alone stays alone.
 *
 * "Follows" is the server's own rule (canonical-follow.ts mirrors followsMaster
 * in lib/canonicalPropagation.js), including the old canonicalLocked flag.
 */
import { sectionFollowsMaster, setFollowsMaster, type CanonicalFollowFlags } from "./canonical-follow";
import type { BuilderSavedSectionRecord, BuilderTemplateSection } from "./builder-template";

type Lineage = { savedSectionId?: string };

export function findOpenableMaster(
  section: BuilderTemplateSection,
  savedSections: BuilderSavedSectionRecord[]
): BuilderSavedSectionRecord | null {
  const { savedSectionId } = section as BuilderTemplateSection & Lineage;
  if (!sectionFollowsMaster(section as BuilderTemplateSection & CanonicalFollowFlags) || !savedSectionId) return null;
  return savedSections.find((candidate) => candidate.id === savedSectionId) ?? null;
}

type Section = BuilderTemplateSection & Lineage & CanonicalFollowFlags;

function isCopyOfMaster(section: BuilderTemplateSection, masterId: string): boolean {
  const s = section as Section;
  return s.savedSectionId === masterId && sectionFollowsMaster(s);
}

export type MasterSaveRefresh = {
  /** The draft's sections after taking in what the dialog's save changed. */
  sections: BuilderTemplateSection[];
  /**
   * True when it is safe to move the page's stale-edit stamp to the fresh
   * updatedAt. False means something besides this master's copies changed on
   * the server (another tab saved the page): keep the old stamp so the next
   * page save is refused instead of overwriting that work.
   */
  advanceStamp: boolean;
};

/**
 * After the dialog saved the master, the SERVER rewrote the copies that follow
 * it (and left alone any hand-edited copy it judged drifted). Compare the page
 * as the editor last held it (`before`) with the page as the server holds it
 * now (`after`) and take over ONLY copies of THIS master that changed there.
 * Everything else in the draft -- unsaved typing, drifted copies the server
 * skipped, sections another tab changed -- stays exactly as it is.
 *
 * A copy inserted into the draft but never saved has no counterpart on the
 * server, so the fan-out could not reach it: it takes the new master's content
 * directly, keeping its own id, the way the server does for a saved copy.
 */
export function refreshAfterMasterSave(input: {
  draft: BuilderTemplateSection[];
  before: { updatedAt?: string; sections: BuilderTemplateSection[]; rest: unknown };
  after: { updatedAt?: string; sections: BuilderTemplateSection[]; rest: unknown };
  loadedUpdatedAt: string;
  masterId: string;
  masterSection: BuilderTemplateSection;
}): MasterSaveRefresh {
  const { draft, before, after, loadedUpdatedAt, masterId, masterSection } = input;
  const beforeById = new Map(before.sections.map((s) => [s.id, JSON.stringify(s)]));
  const afterById = new Map(after.sections.map((s) => [s.id, s]));

  // Did anything change on the server other than copies of this master?
  let onlyThisMaster = before.updatedAt === loadedUpdatedAt && JSON.stringify(before.rest) === JSON.stringify(after.rest);
  if (onlyThisMaster && before.sections.length !== after.sections.length) onlyThisMaster = false;
  const rewritten = new Map<string, BuilderTemplateSection>();
  if (onlyThisMaster) {
    for (const s of after.sections) {
      const was = beforeById.get(s.id);
      if (was === undefined) { onlyThisMaster = false; break; }
      if (was === JSON.stringify(s)) continue;
      if (!isCopyOfMaster(s, masterId)) { onlyThisMaster = false; break; }
      rewritten.set(s.id, s);
    }
  }
  if (!onlyThisMaster) {
    // Another save landed on this page. Take in nothing we cannot vouch for
    // beyond this master's own changed copies, and do not move the stamp.
    for (const s of after.sections) {
      const was = beforeById.get(s.id);
      if (was !== undefined && was !== JSON.stringify(s) && isCopyOfMaster(s, masterId)) rewritten.set(s.id, s);
    }
  }

  const sections = draft.map((s) => {
    // Only a draft copy that still follows this master takes the server's copy:
    // one the user unlocked or edited here and has not saved stays as it is.
    if (rewritten.has(s.id) && isCopyOfMaster(s, masterId)) return rewritten.get(s.id) as BuilderTemplateSection;
    if (!beforeById.has(s.id) && !afterById.has(s.id) && isCopyOfMaster(s, masterId)) {
      return setFollowsMaster({ ...masterSection, id: s.id, savedSectionId: masterId } as Section, true) as BuilderTemplateSection;
    }
    return s;
  });
  return { sections, advanceStamp: onlyThisMaster };
}
