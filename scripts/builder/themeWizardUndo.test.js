'use strict';

/**
 * Undo in the Theme Wizard puts back what the Wizard changed, and nothing else
 * (SC-1102). These run Apply, change the site the way an operator would, then
 * run Undo, against a small in-memory site whose updatePage writes only the
 * fields it is given, as the real one does.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { writeLayoutSectionsToRow, readLayoutSectionsFromRow } = require('../../lib/builder/document');

const P = {
  http: require.resolve('../../routes/http.js'),
  scope: require.resolve('../../lib/requestProjectScope.js'),
  limiter: require.resolve('../../lib/rateLimiter.js'),
  pages: require.resolve('../../lib/builderPagesStore.js'),
  themes: require.resolve('../../lib/builderThemesStore.js'),
  store: require.resolve('../../lib/themeWizardStore.js'),
  route: require.resolve('../../routes/themeWizard.js'),
};

const LOOK = {
  primaryColor: '#111111',
  typography: {
    colors: { text: '#111111' },
    scale: { baseSize: 18 },
    elements: { h1: { color: '#111111' }, p: { color: '#222222' } },
  },
};
const clone = (value) => JSON.parse(JSON.stringify(value));

const reversed = (value) => (value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).reverse().map(([key, inner]) => [key, reversed(inner)]))
  : value);

/** What the database hands back: normalised, with stored keys rearranged. */
function storedTheme(theme) {
  const row = { layout_sections: writeLayoutSectionsToRow({ theme, layoutSections: [] }) };
  const read = readLayoutSectionsFromRow(row).theme;
  return { typography: reversed(read.typography) };
}

function page(id, name, text, typography = {}) {
  return {
    id, name, slug: name.toLowerCase(), isPublished: true, isPrivate: false, themeId: '',
    pageBackground: { color: '#EEEEEE' },
    layoutSections: [{ id: `s${id}`, modules: [{ id: `m${id}`, text }] }],
    theme: storedTheme({ typography }),
    updatedAt: '2026-12-16T10:00:00.000001+00:00',
  };
}

function site(options = {}) {
  let tick = 1;
  const s = {
    pages: options.pages || [
      page('1', 'Home', 'Welcome', { colors: { text: '#222222' } }),
      page('2', 'About', 'Who we are'),
      page('3', 'Offer', 'Half price'),
    ],
    themes: options.themes || [{ id: 'old', name: 'House', createdAt: 'a', updatedAt: 'a' }],
    session: { id: 'twiz_1', status: 'active', appliedCandidateId: '', applySnapshotId: '' },
    snapshots: {},
    look: options.look || LOOK,
    failIds: [],
    breaks: {},
    beforeWrite: null,
    writes: [],
    body: {},
  };
  const broken = (what) => (s.breaks[what] ? { ok: false, status: 503, error: `${what} down` } : null);
  const stubs = {
    http: {
      parseJsonBody: async () => s.body,
      sendOk: (res, status, data) => { s.answer = { ok: true, ...data }; },
      sendErr: (res, status, message, extra) => { s.answer = { ok: false, status, message, code: extra?.code }; },
    },
    scope: { requestProjectScope: () => ({ projectId: 'proj_1', userId: 'u', projectIds: ['proj_1'] }) },
    limiter: { checkEndpointLimit: () => false, checkLimit: () => false, LIMITS: {} },
    pages: {
      listPages: async () => broken('pages') || { ok: true, status: 200, data: clone(s.pages) },
      updatePage: async (id, input, scope, opts = {}) => {
        s.writes.push({ id, fields: Object.keys(input).sort() });
        if (s.beforeWrite) s.beforeWrite(id);
        const target = s.pages.find((item) => item.id === String(id));
        if (!target) return { ok: false, status: 404, error: 'Page not found' };
        if (s.failIds.includes(String(id))) return { ok: false, status: 500, error: 'write failed' };
        if (opts.expectedUpdatedAt && opts.expectedUpdatedAt !== target.updatedAt) {
          return { ok: false, status: 409, error: 'saved by someone else' };
        }
        Object.assign(target, clone(input));
        if (input.theme) target.theme = storedTheme(input.theme);
        target.updatedAt = `2026-12-16T11:00:00.${String(tick += 1).padStart(6, '0')}+00:00`;
        return { ok: true, status: 200, data: clone(target) };
      },
    },
    themes: {
      listThemes: async () => broken('themes') || { ok: true, status: 200, data: clone(s.themes) },
      createTheme: async (input) => {
        const theme = { id: input.id, name: input.name, createdAt: 'b', updatedAt: 'b' };
        s.themes.push(theme);
        return { ok: true, status: 201, data: theme };
      },
      deleteTheme: async (id) => {
        s.themes = s.themes.filter((theme) => theme.id !== id);
        return { ok: true, status: 200, data: {} };
      },
    },
    store: {
      getCandidate: async (id) => broken('look')
        || { ok: true, status: 200, data: { id, sessionId: 'twiz_1', direction: 'Coastal', themePatch: s.look } },
      getSession: async () => ({ ok: true, status: 200, data: s.session }),
      createApplySnapshot: async ({ pages }) => {
        const id = String(Object.keys(s.snapshots).length + 41);
        s.snapshots[id] = clone(pages);
        return { ok: true, status: 201, data: { id } };
      },
      getApplySnapshot: async (id) => (s.snapshots[id]
        ? { ok: true, status: 200, data: { id, pages: s.snapshots[id] } }
        : { ok: false, status: 404, error: 'no snapshot' }),
      updateSession: async (id, input) => { Object.assign(s.session, input); return { ok: true, status: 200, data: s.session }; },
    },
  };

  const call = async (pathname, body) => {
    const saved = Object.entries(P).map(([, path]) => [path, require.cache[path]]);
    try {
      for (const [key, exports] of Object.entries(stubs)) {
        require.cache[P[key]] = { id: P[key], filename: P[key], loaded: true, exports };
      }
      delete require.cache[P.route];
      s.body = body || {};
      s.writes = [];
      await require(P.route).handle({ headers: {}, authUser: { id: 'u', role: 'owner' } }, {}, pathname, 'POST');
      return s.answer;
    } finally {
      for (const [path, mod] of saved) { if (mod) require.cache[path] = mod; else delete require.cache[path]; }
    }
  };
  s.apply = () => call('/api/builder/theme-wizard/candidates/twcd_1/apply');
  s.undo = (body) => call('/api/builder/theme-wizard/sessions/twiz_1/revert', body);
  s.page = (id) => s.pages.find((item) => item.id === id);
  s.textColour = (id) => s.page(id).theme.typography.colors.text;
  s.edit = (id, change) => Object.assign(s.page(id), change, { updatedAt: `2026-12-16T12:00:00.00000${id}+00:00` });
  return s;
}

test('apply, then undo: every page has its own type settings back, and the saved theme is gone', async () => {
  const s = site();
  const before = clone(s.pages);
  await s.apply();
  assert.equal(s.textColour('1'), '#111111', 'the look has to reach the page for this to prove anything');
  assert.equal(s.themes.length, 2);

  const answer = await s.undo();
  assert.equal(answer.restored, 3);
  assert.equal(answer.sessionStatus, 'active');
  for (const was of before) assert.deepEqual({ ...clone(s.page(was.id)), updatedAt: '' }, { ...was, updatedAt: '' });
  assert.deepEqual(s.themes.map((t) => t.id), ['old']);
  assert.match(answer.themeRemoved.name, /Coastal/);
});

test('apply, edit a page’s text, undo: the new text is still there', async () => {
  const s = site();
  await s.apply();
  s.edit('2', { layoutSections: [{ id: 's2', modules: [{ id: 'm2', text: 'Rewritten since' }] }], name: 'About us', slug: 'about-us' });

  const answer = await s.undo();
  assert.equal(s.page('2').layoutSections[0].modules[0].text, 'Rewritten since');
  assert.equal(s.page('2').name, 'About us');
  assert.equal(s.page('2').slug, 'about-us');
  assert.equal(s.textColour('2'), '', 'its type settings still go back');
  assert.equal(answer.sessionStatus, 'active');
});

test('apply, make a page private and unpublish another, undo: both stay hidden', async () => {
  const s = site();
  await s.apply();
  s.edit('2', { isPrivate: true });
  s.edit('3', { isPublished: false });

  await s.undo();
  assert.equal(s.page('2').isPrivate, true);
  assert.equal(s.page('3').isPublished, false);
});

test('undo sends only the layout column’s own parts, never a name, address or visibility', async () => {
  const s = site();
  s.page('1').pageOptions = { backToTop: true };
  await s.apply();
  await s.undo();
  assert.deepEqual(s.writes.map((w) => w.fields), [
    ['layoutSections', 'pageBackground', 'pageOptions', 'theme'],
    ['layoutSections', 'pageBackground', 'theme'],
    ['layoutSections', 'pageBackground', 'theme'],
  ]);
});

test('a page restyled since is named and left alone, and the run waits for an answer', async () => {
  const s = site();
  await s.apply();
  s.edit('2', { theme: storedTheme({ typography: { colors: { text: '#abcdef' } } }) });

  const answer = await s.undo();
  assert.deepEqual(answer.changed, [{ id: '2', name: 'About' }]);
  assert.equal(answer.restored, 2);
  assert.equal(s.textColour('2'), '#abcdef');
  assert.equal(s.textColour('1'), '#222222');
  assert.equal(answer.sessionStatus, 'applied');
  assert.equal(s.session.applySnapshotId, '41', 'the snapshot is still needed');
  assert.equal(s.themes.length, 2, 'the theme waits too');
});

test('told to leave it, undo finishes with the page as the operator made it', async () => {
  const s = site();
  await s.apply();
  s.edit('2', { theme: storedTheme({ typography: { colors: { text: '#abcdef' } } }) });
  await s.undo();

  const answer = await s.undo({ keepChanged: ['2'] });
  assert.equal(s.textColour('2'), '#abcdef');
  assert.deepEqual(answer.kept, [{ id: '2', name: 'About' }]);
  assert.deepEqual(s.writes, [], 'the other pages are already back, so nothing is written');
  assert.equal(answer.sessionStatus, 'active');
});

test('told to put it back, undo restores its type settings and keeps its other edits', async () => {
  const s = site();
  await s.apply();
  s.edit('2', { name: 'About us', theme: storedTheme({ typography: { colors: { text: '#abcdef' } } }) });
  await s.undo();

  const answer = await s.undo({ restoreChanged: ['2'] });
  assert.equal(s.textColour('2'), '');
  assert.equal(s.page('2').name, 'About us');
  assert.equal(answer.sessionStatus, 'active');
});

test('an answer about one page is not an answer about another, and an empty list is not "all"', async () => {
  const s = site();
  await s.apply();
  for (const id of ['2', '3']) s.edit(id, { theme: storedTheme({ typography: { colors: { text: '#abcdef' } } }) });

  const none = await s.undo({ restoreChanged: [], keepChanged: [] });
  assert.equal(none.changed.length, 2);
  const one = await s.undo({ restoreChanged: ['2'] });
  assert.deepEqual(one.changed.map((p) => p.id), ['3']);
  assert.equal(s.textColour('3'), '#abcdef');
  assert.equal(one.sessionStatus, 'applied');
});

test('a page saved while undo is running is not written over', async () => {
  const s = site();
  await s.apply();
  s.beforeWrite = (id) => { if (id === '2') s.edit('2', { layoutSections: [{ id: 's2', modules: [{ id: 'm2', text: 'Just saved' }] }] }); };

  const first = await s.undo();
  assert.equal(s.page('2').layoutSections[0].modules[0].text, 'Just saved');
  assert.deepEqual(first.failures.map((f) => f.name), ['About']);
  assert.equal(first.sessionStatus, 'applied');

  s.beforeWrite = null;
  const second = await s.undo();
  assert.equal(second.sessionStatus, 'active', 'pressing Undo again finishes it');
  assert.equal(s.page('2').layoutSections[0].modules[0].text, 'Just saved');
  assert.equal(s.textColour('2'), '');
});

test('a page deleted since is named and does not hold the undo open', async () => {
  const s = site();
  await s.apply();
  s.pages = s.pages.filter((item) => item.id !== '3');
  const answer = await s.undo();
  assert.deepEqual(answer.gone, [{ id: '3', name: 'Offer' }]);
  assert.equal(answer.sessionStatus, 'active');
});

test('a look with no type settings changed no page, so undo writes none', async () => {
  const s = site({ look: { primaryColor: '#111111' } });
  await s.apply();
  s.edit('2', { theme: storedTheme({ typography: { colors: { text: '#abcdef' } } }) });
  const answer = await s.undo();
  assert.deepEqual(s.writes, []);
  assert.equal(s.textColour('2'), '#abcdef');
  assert.equal(answer.sessionStatus, 'active');
});

test('if the look or the pages cannot be read, nothing is written', async () => {
  for (const what of ['look', 'pages']) {
    const s = site();
    await s.apply();
    s.breaks[what] = true;
    const answer = await s.undo();
    assert.equal(answer.ok, false);
    assert.match(answer.message, /Nothing was changed/);
    assert.deepEqual(s.writes, []);
    assert.equal(s.session.status, 'applied');
  }
});

test('the saved theme stays, with the reason, when something still depends on it', async () => {
  const cases = [
    [(s, theme) => { s.page('1').themeId = theme.id; }, /1 page uses it/],
    [(s, theme) => { theme.isDefault = true; }, /default theme/],
    [(s) => { s.themes.reverse(); }, /default theme/],
    [(s, theme) => { theme.updatedAt = 'later'; }, /edited since/],
  ];
  for (const [change, reason] of cases) {
    const s = site();
    await s.apply();
    change(s, s.themes.find((t) => t.id === 'dtheme_wizard_41'));
    const answer = await s.undo();
    assert.match(answer.themeKept?.reason || '', reason);
    assert.equal(s.themes.length, 2);
    assert.equal(answer.sessionStatus, 'active', 'a theme left behind does not stop the undo');
  }
});

test('the only theme in the project goes too, since the site had none before', async () => {
  const s = site({ themes: [] });
  await s.apply();
  const answer = await s.undo();
  assert.deepEqual(s.themes, []);
  assert.ok(answer.themeRemoved);
});

test('an unreadable Themes list is said out loud, and the pages are still back', async () => {
  const s = site();
  await s.apply();
  s.breaks.themes = true;
  const answer = await s.undo();
  assert.equal(answer.restored, 3);
  assert.match(answer.themeProblem, /could not read/);
  assert.equal(s.themes.length, 2);
});
