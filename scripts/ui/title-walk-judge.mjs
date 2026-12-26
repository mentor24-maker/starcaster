/**
 * The verdict on ONE admin screen's headings, kept apart from the browser so a
 * test can feed it numbers (scripts/builder/titleWalkJudge.test.js).
 *
 * `m` is what `check_titles.mjs` measured on the screen that was showing:
 *   h1s     font sizes (px) of every visible <h1> that is not a client-page preview
 *   others  font sizes (px) of every visible <h2>..<h6> under it, same filter
 *
 * Alphire UX 4.1: one visible <h1> per screen. 4.4: nothing under it is bigger.
 */

/** Screens whose title is deliberately not the admin's: a client's design. */
export const EXEMPT = {
  builderLandingPageThankYouPage: 'the Thank You preview is the client\'s own page design',
  projectAdminPage: 'the Project Admin sign-in card is a sign-in form, not a screen with a title',
};

export function judgeScreen(id, m) {
  if (EXEMPT[id]) return { ok: true, exempt: EXEMPT[id], problems: [] };
  const problems = [];
  const h1s = m.h1s || [];
  if (h1s.length === 0) problems.push('no visible <h1>: the screen has no title');
  if (h1s.length > 1) problems.push(`${h1s.length} visible <h1>s: a screen has exactly one title`);
  if (h1s.length >= 1) {
    const title = Math.min(...h1s);
    const bigger = (m.others || []).filter((px) => px > title);
    if (bigger.length) {
      problems.push(`a heading under the title is ${Math.max(...bigger)}px, bigger than the ${title}px title`);
    }
  }
  return { ok: problems.length === 0, problems };
}
