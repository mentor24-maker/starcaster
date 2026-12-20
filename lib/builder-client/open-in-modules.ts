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
import { sectionFollowsMaster, type CanonicalFollowFlags } from "./canonical-follow";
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

/**
 * After the dialog saved, the SERVER rewrote the copies that follow the master
 * (and left alone any hand-edited copy it judged drifted). Rather than guess
 * which copies it touched, compare the page as the server held it BEFORE with
 * the page as it holds it NOW, and take over only the sections whose content
 * actually changed there, matched by section id. The draft's other sections --
 * unsaved edits, drifted copies the server skipped -- stay exactly as they are.
 */
export function takeServerRewrites(
  draft: BuilderTemplateSection[],
  serverBefore: BuilderTemplateSection[],
  serverAfter: BuilderTemplateSection[]
): BuilderTemplateSection[] {
  const before = new Map(serverBefore.map((s) => [s.id, JSON.stringify(s)]));
  const rewritten = new Map<string, BuilderTemplateSection>();
  for (const s of serverAfter) {
    if (before.has(s.id) && before.get(s.id) !== JSON.stringify(s)) rewritten.set(s.id, s);
  }
  if (!rewritten.size) return draft;
  return draft.map((s) => rewritten.get(s.id) ?? s);
}
