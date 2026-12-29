#!/usr/bin/env node
/**
 * Alphire UX check: do the admin screens carry the recorded Alphire base
 * values, and is every one of them fenced off from clients' published pages?
 * (SC-1172. How it fits together: docs/ALPHIRE_UX.md.)
 *
 *   node scripts/check_alphire_ux.cjs            check (part of `npm run verify`)
 *   node scripts/check_alphire_ux.cjs --update   re-record scripts/alphire-ux.lock.json
 *                                                from a checkout of alphire-ux
 *
 * The lock records the alphire-ux commit, the SHA-256 of its css/tokens.css and
 * every token's value. This repository is public and alphire-ux is private, so
 * the check never needs it: it compares the stylesheet with the lock. When a
 * checkout is on this machine (ALPHIRE_UX_DIR, or ~/WebApps/alphire-ux) and has
 * the recorded commit, it also proves the lock matches the real file.
 *
 * Exit 0 passed, 1 a value or the fence is wrong, 2 could not take a reading.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LOCK = path.join(__dirname, 'alphire-ux.lock.json');
const CSS_DIR = path.join(ROOT, 'src/css');
const VARIABLES = path.join(CSS_DIR, '_variables.css');
const ADMIN = path.join(CSS_DIR, '_alphire-admin.css');
const ADMIN_SELECTOR = 'body.alphire-admin';
const PUBLIC_SELECTOR = '.builder-public-site';
const ADMIN_CLASS = 'alphire-admin';
// The admin's previews of a client's page, form or email show what a visitor
// will see, so they put the border names back too (SC-1189). Only these two
// selectors may, and only with the published value.
const PREVIEW_SELECTORS = ['body.alphire-admin .client-page-preview', 'body.alphire-admin .crm-form-preview-form'];

// What `main` served published pages before this ticket, for each name an
// admin screen now reads differently. The bare :root must keep saying this.
const PUBLISHED_ROOT = {
  '--border-strong': '#cbd5e1',
  '--border-line': '#e2e8f0',
  '--btn-secondary-border': 'var(--border-strong)',
  '--btn-secondary-hover-border': 'var(--ink-secondary)',
  '--btn-secondary-disabled-border': 'var(--border-line)',
  '--ink-muted': '#94a3b8',
  '--btn-height': '2rem',
  '--btn-height-sm': '1.5rem',
  '--btn-secondary-disabled-ink': 'var(--ink-muted)',
  '--field-w-number': '6ch',
  '--field-w-short': '24ch',
  '--field-w-long': '48ch',
};
// Pages that must never carry the admin class.
const PUBLISHED_PAGES = [
  'src/static-pages/site.html',
  'src/static-pages/builder-preview.html',
  'src/static-pages/about.html',
  'src/static-pages/explore.html',
];

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function rules(css) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(stripComments(css)))) out.push({ selector: m[1].trim().replace(/\s+/g, ' '), body: m[2] });
  return out;
}
function declarations(body) {
  const out = {};
  const re = /(--[\w-]+)\s*:\s*([^;]+);?/g;
  let m;
  while ((m = re.exec(body))) out[m[1]] = m[2].trim().replace(/\s+/g, ' ');
  return out;
}
function tokensFromCss(css) {
  // Every bare :root block, the later one winning, as the browser reads them
  // (SC-1172 review: a name set again in a second block used to pass unseen).
  const roots = rules(css).filter((r) => r.selector === ':root');
  if (!roots.length) throw new Error('no :root block');
  return Object.assign({}, ...roots.map((r) => declarations(r.body)));
}
const canonical = (tokens) => JSON.stringify(Object.keys(tokens).sort().map((k) => [k, tokens[k]]));

function findUxDir() {
  const candidates = [process.env.ALPHIRE_UX_DIR, path.join(os.homedir(), 'WebApps/alphire-ux')].filter(Boolean);
  return candidates.find((d) => fs.existsSync(path.join(d, 'css/tokens.css')));
}
const git = (dir, args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function update() {
  const dir = findUxDir();
  if (!dir) { console.error('check:alphire-ux --update: no alphire-ux checkout found (set ALPHIRE_UX_DIR)'); return 2; }
  const text = git(dir, ['show', 'HEAD:css/tokens.css']);
  const commit = git(dir, ['rev-parse', 'HEAD']).trim();
  const tokens = tokensFromCss(text);
  fs.writeFileSync(LOCK, JSON.stringify({ commit, tokensFileSha256: sha256(text), fingerprint: sha256(canonical(tokens)), tokens }, null, 2) + '\n');
  console.log(`recorded alphire-ux ${commit.slice(0, 8)}: ${Object.keys(tokens).length} values. Now make the check pass.`);
  return 0;
}

// Resolve var(--x) and var(--x, fallback) against a token map, for comparing.
function resolve(value, map, depth = 0) {
  if (depth > 6) return value;
  return value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g, (all, name, fallback) =>
    map[name] !== undefined ? resolve(map[name], map, depth + 1) : (fallback !== undefined ? fallback.trim() : all));
}
const norm = (v) => v.replace(/\s+/g, '').toLowerCase();

function check() {
  const problems = [];
  const notes = [];
  if (!fs.existsSync(LOCK)) { console.error('check:alphire-ux: scripts/alphire-ux.lock.json is missing'); return 2; }
  const lock = JSON.parse(fs.readFileSync(LOCK, 'utf8'));

  // 1. The lock has not been edited by hand.
  if (sha256(canonical(lock.tokens)) !== lock.fingerprint) {
    problems.push('scripts/alphire-ux.lock.json: the values do not match its fingerprint. Re-record it with --update; never edit it by hand.');
  }
  // 2. The lock is the real alphire-ux file, when a checkout is here.
  const dir = findUxDir();
  if (dir) {
    try {
      const text = git(dir, ['show', `${lock.commit}:css/tokens.css`]);
      if (sha256(text) !== lock.tokensFileSha256) problems.push(`alphire-ux ${lock.commit.slice(0, 8)}: css/tokens.css does not match the recorded SHA-256.`);
    } catch {
      notes.push(`alphire-ux commit ${lock.commit.slice(0, 8)} is not in the checkout at ${dir}; lock not compared with the real file.`);
    }
  } else notes.push('no alphire-ux checkout on this machine; lock not compared with the real file (the CSS is still compared with the lock).');

  // 3. The effective admin values are the recorded ones.
  const rootTokens = tokensFromCss(fs.readFileSync(VARIABLES, 'utf8'));
  const adminRule = rules(fs.readFileSync(ADMIN, 'utf8')).find((r) => r.selector === ADMIN_SELECTOR);
  if (!adminRule) { console.error(`check:alphire-ux: no "${ADMIN_SELECTOR}" rule in src/css/_alphire-admin.css`); return 2; }
  const adminTokens = declarations(adminRule.body);
  const effective = { ...rootTokens, ...adminTokens };
  for (const [name, want] of Object.entries(lock.tokens)) {
    const have = effective[name];
    if (have === undefined) { problems.push(`${name}: not set for the admin screens (Alphire UX says ${want}).`); continue; }
    if (norm(resolve(have, effective)) !== norm(resolve(want, lock.tokens))) {
      problems.push(`${name}: the admin screens have ${have}, Alphire UX ${lock.commit.slice(0, 8)} says ${want}.`);
    }
  }

  // 4. The fence: no Alphire value where a published page can read it.
  for (const [name, was] of Object.entries(PUBLISHED_ROOT)) {
    if (rootTokens[name] !== was) problems.push(`${name}: the bare :root says ${rootTokens[name]}, but published pages must keep ${was}. Set Alphire values under ${ADMIN_SELECTOR} only.`);
  }
  const published = new Set(Object.keys(PUBLISHED_ROOT));
  for (const file of fs.readdirSync(CSS_DIR).filter((f) => f.endsWith('.css'))) {
    for (const r of rules(fs.readFileSync(path.join(CSS_DIR, file), 'utf8'))) {
      for (const [name, value] of Object.entries(declarations(r.body))) {
        // Every recorded name, not only the ones the admin block sets: a later
        // file (legacy.css loads last) could otherwise change any of them unseen.
        if (!(name in lock.tokens) && !(name in adminTokens)) continue;
        const where = `src/css/${file} "${r.selector}"`;
        const inAdmin = file === '_alphire-admin.css' && r.selector === ADMIN_SELECTOR;
        const inPreviewReset = r.selector.split(',').map((s) => s.trim()).includes(PUBLIC_SELECTOR);
        const inRoot = file === '_variables.css' && r.selector === ':root';
        const sel = r.selector.split(',').map((x) => x.trim());
        const inClientPreview = file === '_alphire-admin.css' && sel.every((x) => PREVIEW_SELECTORS.includes(x))
          && name in PUBLISHED_ROOT && value === PUBLISHED_ROOT[name];
        // These hold var(): the same text as the bare :root, resolved on the preview itself.
        if (inAdmin || inPreviewReset || inClientPreview) continue;
        if (inRoot) continue; // the bare :root is compared in step 3 and, for published names, above
        problems.push(`${name} (${value}) is set in ${where}, where a published page can read it. An Alphire value goes under ${ADMIN_SELECTOR} only.`);
      }
    }
  }
  // The preview reset must hand back today's value or "never defined".
  const reset = rules(fs.readFileSync(ADMIN, 'utf8')).find((r) => r.selector === PUBLIC_SELECTOR);
  const resetDecl = reset ? declarations(reset.body) : {};
  for (const name of Object.keys(adminTokens)) {
    const want = name in PUBLISHED_ROOT ? PUBLISHED_ROOT[name] : null;
    const have = resetDecl[name] ?? (/^--(btn-height(-sm)?)$/.test(name) ? 'set in _variables.css' : undefined);
    if (have === undefined) problems.push(`${name}: ${PUBLIC_SELECTOR} does not put today's value back, so the Builder's preview of a page would read the admin value.`);
    else if (want !== null && resetDecl[name] !== undefined && name !== '--btn-secondary-disabled-ink' && resetDecl[name] !== want) {
      problems.push(`${name}: ${PUBLIC_SELECTOR} sets ${resetDecl[name]}, today's value is ${want}.`);
    } else if (want === null && resetDecl[name] !== undefined && resetDecl[name] !== 'initial') {
      problems.push(`${name}: a name that did not exist before must be "initial" under ${PUBLIC_SELECTOR}, not ${resetDecl[name]}.`);
    }
  }
  // --btn-height and --btn-height-sm are handed back by the .builder-public-site
  // block in _variables.css; read that block instead of trusting it is there.
  const handBack = Object.assign({}, ...rules(fs.readFileSync(VARIABLES, 'utf8'))
    .filter((r) => r.selector.split(',').map((x) => x.trim()).includes(PUBLIC_SELECTOR))
    .map((r) => declarations(r.body)));
  for (const [name, today] of [['--btn-height', '2.25rem'], ['--btn-height-sm', '1.75rem']]) {
    if (handBack[name] !== today) problems.push(`${name}: ${PUBLIC_SELECTOR} in _variables.css says ${handBack[name] ?? 'nothing'}, today's published value is ${today}.`);
  }
  // The admin-only `input.field-w-*` rules would also match a box inside a
  // published page drawn in the Builder, so the published renderers must not use those classes.
  for (const rel of ['lib/builder-client/builder-template.ts', 'components/builder-template-preview.tsx']) {
    const p = path.join(ROOT, rel);
    if (fs.existsSync(p) && /field-w-(number|short|long)/.test(fs.readFileSync(p, 'utf8'))) problems.push(`${rel}: uses a field-w-* class, which the admin shell sizes differently inside the Builder's page drawing.`);
  }
  // The class sits on the admin shell and on nothing a visitor sees.
  const layout = fs.readFileSync(path.join(ROOT, 'src/layout.html'), 'utf8');
  if (!new RegExp(`<body[^>]*class="[^"]*\\b${ADMIN_CLASS}\\b`).test(layout)) problems.push(`src/layout.html: <body> does not carry class "${ADMIN_CLASS}".`);
  for (const rel of PUBLISHED_PAGES) {
    const p = path.join(ROOT, rel);
    if (fs.existsSync(p) && new RegExp(`class="[^"]*\\b${ADMIN_CLASS}\\b`).test(fs.readFileSync(p, 'utf8'))) problems.push(`${rel}: carries class "${ADMIN_CLASS}", so a visitor would see admin values.`);
  }

  notes.forEach((n) => console.log(`note: ${n}`));
  if (problems.length) {
    console.error(`check:alphire-ux FAILED (${problems.length}):`);
    problems.forEach((p) => console.error(`  - ${p}`));
    return 1;
  }
  console.log(`check:alphire-ux: ${Object.keys(lock.tokens).length} Alphire values match alphire-ux ${lock.commit.slice(0, 8)}; none is readable by a published page.`);
  return 0;
}

process.exit(process.argv.includes('--update') ? update() : check());
