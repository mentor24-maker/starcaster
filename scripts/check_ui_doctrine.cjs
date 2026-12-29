#!/usr/bin/env node
/**
 * UI doctrine checks — the mechanical half of docs/MODULE_UI_DOCTRINE.md.
 *
 * Every UI rule in this repo was honour-system until 2026-08-08, and the
 * measurement was brutal: 5 of 37 settings editors followed the field-strip
 * rule that had been written down for months. Meanwhile the build-artifact
 * rules — the ones with a pre-commit hook — held perfectly. The difference
 * was the hook. This file is that hook for UI.
 *
 * Modes:
 *   (default)  staged mode — only your staged changes. Runs at pre-commit.
 *   --all      whole repo. Runs in CI. Only rules that are currently CLEAN
 *              repo-wide live here, so CI is green today and any NEW
 *              violation fails it.
 *   --report   whole-repo debt report for rules too far gone to gate on
 *              (e.g. field-strip adoption). Never exits non-zero.
 *
 * Bypass: SKIP_CONVENTIONS=1, with a stated reason (repo convention).
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const CSS_DIR = 'src/css';
// Files whose whole job is to define tokens, so a literal there is the definition.
// _alphire-admin.css holds the Alphire UX values, fenced and pinned by check_alphire_ux.cjs.
const TOKEN_FILES = ['_variables.css', '_alphire-admin.css'];
const SETTINGS_GLOB = /components\/builder\/.*-module-settings\.tsx$/;

// ---------------------------------------------------------------------------
// R1 allowlist — selectors that are LEGITIMATELY breakpoint-only.
//
// These live here rather than as a comment marker in the CSS because
// _builder-react.css is regenerated wholesale by extract_builder_css.mjs; a
// marker in that file would not survive the next regeneration.
// Every entry needs a reason. "It was already like that" is not a reason.
// ---------------------------------------------------------------------------
const R1_ALLOW = new Map([
  ['.builder-react-root .builder-preview-column-phone-hidden',
    'the class exists only to hide a column on a phone — a base rule would hide it everywhere'],
  ['.builder-react-root .builder-preview-module-phone-hidden',
    'same: mobile-only visibility toggle, meaningless above the breakpoint'],
  // The retired 900px pair. The renderer writes the -phone- names above since
  // 86bc1ecxx, so these match nothing — but they live in the regenerated
  // _builder-react.css, which may not be edited, so they stay until the
  // extractor stops emitting them.
  ['.builder-react-root .builder-preview-column-mobile-hidden',
    'retired 900px phone-hide rule, still emitted by the extractor; matches no markup'],
  ['.builder-react-root .builder-preview-module-mobile-hidden',
    'same: retired 900px phone-hide rule; matches no markup'],
  ['.site-nav:not(.site-nav--vertical)',
    'Top Menu hamburger collapse — the collapsed nav is a state that only exists below the breakpoint'],
  ['.site-nav:not(.site-nav--vertical) .site-nav-toggle',
    'hamburger button is not rendered as a control above the breakpoint'],
  ['.site-nav:not(.site-nav--vertical).site-nav--open .site-nav-items',
    'the open/closed drawer state only exists in the collapsed nav'],
  ['.site-nav:not(.site-nav--vertical) .site-nav-items .site-nav-link',
    'stacked drawer link layout applies only to the collapsed nav'],
  ['.site-nav:not(.site-nav--vertical) .site-nav-dropdown',
    'dropdowns become inline accordions only in the collapsed nav'],
  ['.site-nav:not(.site-nav--vertical) .site-nav-dropdown-menu',
    'same accordion behaviour; above the breakpoint this is a hover flyout'],
]);

// Structural properties. A media query may ADJUST these; it may not be the
// only place they are ever set. (Doctrine 1b.R1.)
const LAYOUT_PROP =
  /(?:^|;)\s*(display|position|flex|flex-\w+|grid|grid-\w+|width|height|min-width|max-width|min-height|max-height|top|right|bottom|left|inset|gap|row-gap|column-gap|float|align-items|justify-content|overflow|overflow-x|overflow-y)\s*:/;

const failures = [];
const notes = [];

function sh(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

function stagedFiles() {
  return sh('git diff --cached --name-only --diff-filter=ACMR').split('\n').filter(Boolean);
}

/**
 * True while a merge is in progress.
 *
 * Added-line checks must not run on a merge commit: the incoming branch's
 * lines all look "added" to `git diff --cached`, so merging main would fail on
 * work that is already reviewed and on main. Blocking a merge on someone
 * else's committed code is how a gate teaches people to reach for
 * SKIP_CONVENTIONS — and a gate that is routinely bypassed is not a gate.
 * (Found 2026-08-08 merging the Theme Wizard, #106.)
 */
function isMerging() {
  return sh('git rev-parse -q --verify MERGE_HEAD').trim() !== '';
}

function addedLines(pathspec) {
  return sh(`git diff --cached --unified=0 -- ${pathspec}`)
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1));
}

// ---------------------------------------------------------------------------
// CSS corpus parser.
//
// All of src/css is parsed as ONE corpus on purpose: a selector's base rules
// may live in a different file from its media rules. The Card Slider fix
// landed in _builder-react-overrides.css while its media rules stayed in
// _builder-react.css — a per-file check would report it as still broken.
// ---------------------------------------------------------------------------
function parseCssInto(file, base, media) {
  const raw = fs.readFileSync(file, 'utf8');
  // Blank comments out rather than deleting, so line numbers stay truthful.
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  const stack = [];
  let buf = '';
  let mediaDepth = 0;
  let line = 1;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\n') line++;
    if (ch === '{') {
      const head = buf.trim();
      buf = '';
      if (/^@(media|supports|container)\b/.test(head)) {
        stack.push('at-conditional');
        if (/^@media\b/.test(head)) mediaDepth++;
      } else if (head.startsWith('@')) {
        stack.push('at-other');
      } else {
        stack.push({ sel: head, line });
      }
      continue;
    }
    if (ch === '}') {
      const top = stack.pop();
      if (top === 'at-conditional') {
        if (mediaDepth > 0) mediaDepth--;
      } else if (top && top.sel) {
        for (const sel of top.sel.split(',').map((s) => s.trim()).filter(Boolean)) {
          const rec = { file, line: top.line, body: buf };
          const target = mediaDepth > 0 ? media : base;
          if (!target.has(sel)) target.set(sel, []);
          target.get(sel).push(rec);
        }
      }
      buf = '';
      continue;
    }
    buf += ch;
  }
}

function cssCorpus() {
  const base = new Map();
  const media = new Map();
  if (!fs.existsSync(CSS_DIR)) return { base, media };
  for (const f of fs.readdirSync(CSS_DIR).filter((n) => n.endsWith('.css'))) {
    parseCssInto(path.join(CSS_DIR, f), base, media);
  }
  return { base, media };
}

/** Selectors that set a layout property inside a media query and nowhere outside one. */
function breakpointOnlyLayout() {
  const { base, media } = cssCorpus();
  const out = [];
  for (const [sel, entries] of media) {
    if (base.has(sel)) continue;
    if (R1_ALLOW.has(sel)) continue;
    const offending = entries.filter((e) => LAYOUT_PROP.test(e.body));
    if (offending.length) out.push({ sel, ...offending[0] });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/** R1 — no layout CSS that exists only inside a breakpoint. */
function checkBreakpointOnlyLayout({ all }) {
  const offenders = breakpointOnlyLayout();
  if (!offenders.length) return;

  let relevant = offenders;
  if (!all) {
    // Staged mode: only complain about selectors this commit actually touched.
    const added = addedLines('src/css').join('\n');
    relevant = offenders.filter((o) => added.includes(o.sel.replace(/^\s+/, '')));
  }
  for (const o of relevant) {
    failures.push(
      `[R1] Layout CSS lives only inside a @media block: "${o.sel}"\n` +
        `      ${o.file}:${o.line}\n` +
        `      Structural rules belong in the BASE layer; media queries may only adjust them.\n` +
        `      Above the breakpoint this selector has no layout at all. (Card Slider, 2026-08-06.)\n` +
        `      Genuinely mobile-only? Add it to R1_ALLOW in scripts/check_ui_doctrine.cjs WITH A REASON.`
    );
  }
}

/** R2 — the regenerated CSS layer is not hand-edited. */
function checkRegeneratedCssLayer(files) {
  if (!files.includes('src/css/_builder-react.css')) return;
  if (String(process.env.ALLOW_BUILDER_CSS_REGEN || '') === '1') {
    notes.push('[R2] _builder-react.css staged with ALLOW_BUILDER_CSS_REGEN=1 — treated as a regeneration.');
    return;
  }
  failures.push(
    `[R2] src/css/_builder-react.css is staged.\n` +
      `      That file is REGENERATED wholesale by extract_builder_css.mjs — hand edits are erased,\n` +
      `      and commit 2bd3018 silently deleted the CRM modal styles this way, breaking Contacts\n` +
      `      delete for a month. Put hand-written rules in src/css/_builder-react-overrides.css.\n` +
      `      If this genuinely IS a regeneration, re-run with ALLOW_BUILDER_CSS_REGEN=1.`
  );
}

/** R3 — colour comes from tokens, not hex literals (added lines only). */
function checkHexLiterals(files) {
  const cssFiles = files.filter(
    (f) => f.startsWith('src/css/') && f.endsWith('.css') && !TOKEN_FILES.some((t) => f.endsWith(t))
  );
  if (!cssFiles.length) return;
  for (const file of cssFiles) {
    for (const raw of addedLines(file)) {
      // Ignore url(#...) fragments and hex inside data: URIs.
      if (/data:|url\(/.test(raw)) continue;
      // A hex inside var(--token, #fallback) is the CORRECT pattern — the
      // token wins when it is defined and the literal is only the fallback.
      // Flagging it would punish exactly the behaviour this rule wants.
      const line = raw.replace(/var\(\s*--[\w-]+\s*,[^)]*\)/g, 'var(--token)');
      const hits = line.match(/#[0-9a-fA-F]{3,8}\b/g);
      if (!hits) continue;
      failures.push(
        `[R3] Hardcoded colour ${hits.join(', ')} added in ${file}:\n` +
          `        ${raw.trim().slice(0, 100)}\n` +
          `      Use a token from src/css/_variables.css (var(--ink-primary), var(--border-strong),\n` +
          `      var(--btn-bg), var(--accent), var(--bg-page)). A hex literal is a module that\n` +
          `      will not follow a tenant's theme.`
      );
    }
  }
}

/** R8 — type sizes come from the scale, not literals (added lines only). */
function checkTypeScaleLiterals(files) {
  const cssFiles = files.filter(
    (f) => f.startsWith('src/css/') && f.endsWith('.css') && !TOKEN_FILES.some((t) => f.endsWith(t))
  );
  if (!cssFiles.length) return;
  for (const file of cssFiles) {
    for (const raw of addedLines(file)) {
      // A literal inside var(--text-sm, 0.82rem) is the fallback pattern and
      // is correct — same treatment as R3's hex-in-fallback.
      const line = raw.replace(/var\(\s*--[\w-]+\s*,[^)]*\)/g, 'var(--token)');
      const hit = line.match(/font-size\s*:\s*([0-9.]+(?:px|rem))/);
      if (!hit) continue;
      failures.push(
        `[R8] Literal font-size ${hit[1]} added in ${file}:\n` +
          `        ${raw.trim().slice(0, 100)}\n` +
          `      Use the type scale in src/css/_variables.css (--text-xs … --text-3xl).\n` +
          `      20+ one-off sizes accumulated exactly this way; the scale exists so the\n` +
          `      count goes down, not up. Nearest step wins — the scale canonizes the\n` +
          `      sizes already in majority use, so substitution rarely changes pixels.`
      );
    }
  }
}

/**
 * True when an editor is built to E1: either directly from field strips, or
 * from the schema generator (which renders field strips itself — an editor
 * using it never touches the markup at all, which is the stronger position).
 */
function usesFieldStrips(src) {
  return src.includes('BuilderModuleFieldStrip') || src.includes('BuilderSchemaModuleSettings');
}

/** E1 — module settings editors are built from field strips. */
function checkFieldStripAdoption(files) {
  for (const file of files.filter((f) => SETTINGS_GLOB.test(f))) {
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    if (usesFieldStrips(src)) continue;
    failures.push(
      `[E1] ${file} does not use BuilderModuleFieldStrip.\n` +
        `      Settings editors are built from BuilderModuleFieldStrip + BuilderModuleField —\n` +
        `      or declared as a schema and generated (builder-schema-module-settings.tsx) —\n` +
        `      never a hand-rolled grid or a bespoke flex row. Reference implementation:\n` +
        `      components/builder/builder-image-module-settings.tsx\n` +
        `      (Boy-scout rule: a module you touch comes up to standard in the same PR.)`
    );
  }
}

/**
 * E4 — a spacing box is offered as FOUR sides or not at all.
 *
 * Widened from the H+V pair on 2026-08-11 (W7, operator: "standardize all
 * objects on the Top/Bottom/Left/Right model"). A panel that names one side
 * names all four, in one order — anything less sends an operator hunting for
 * a control that is not there, which is the whole reason the pair failed:
 * the one number that could close the gap above a banner logo also threw
 * away the padding holding it off the left edge.
 *
 * Detection matches SETTINGS-KEY usage only (quoted key or `settings.`
 * access) — a bare `marginTop:` is an inline style, and counting those
 * flagged two innocent files the day the pair version was written.
 *
 * A panel that reaches the sides through the shared `MODULE_MARGIN_SIDES` /
 * `MODULE_PADDING_SIDES` tables satisfies this by construction; naming the
 * table counts as naming every side in it.
 */
function usesSettingsKey(src, key) {
  return new RegExp(`["'\`]${key}["'\`]|settings\\.${key}`).test(src);
}

const SPACING_BOXES = [
  { name: 'margin', table: 'MODULE_MARGIN_SIDES', legacy: ['verticalMargin', 'horizontalMargin'] },
  { name: 'padding', table: 'MODULE_PADDING_SIDES', legacy: ['verticalPadding', 'horizontalPadding'] }
];

/**
 * Ways a panel can reach all four sides of ONE box by construction, beyond the
 * side table and the `marginFields()`/`paddingFields()` helpers. Added with
 * E4b (2026-08-15): the matched V/H rows are a display mode over these same
 * four keys, so a panel that uses one of these still satisfies E4 and must not
 * be asked for four labels it no longer renders.
 *
 * Deliberately PER BOX, like the two older forms. A blanket "this file
 * mentions the spacing component anywhere" would let a panel that pairs its
 * margins offer one lone padding side, which is the exact failure E4 exists
 * to catch.
 */
function spacingConstructs(name) {
  return [`spacingFields("${name}"`, `box="${name}"`];
}

function checkMarginPairing(files) {
  for (const file of files.filter((f) => SETTINGS_GLOB.test(f))) {
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');

    for (const box of SPACING_BOXES) {
      // The shared table, the helper built from it, or the matched-rows
      // control — each offers all four sides.
      if (src.includes(box.table) || src.includes(`${box.name}Fields(`)) continue;
      if (spacingConstructs(box.name).some((construct) => src.includes(construct))) continue;

      const sides = ['Top', 'Bottom', 'Left', 'Right'];
      const present = sides.filter((side) => usesSettingsKey(src, `${box.name}${side}`));
      if (present.length === 0 || present.length === 4) {
        // Still catch the retired pair, which is what four sides replaced.
        const stale = box.legacy.filter((key) => usesSettingsKey(src, key));
        if (!stale.length || present.length === 4) continue;
        failures.push(
          `[E4/W7] ${file} still offers ${stale.join(' / ')}.\n` +
            `      Spacing is four sides now — Top, Bottom, Left, Right — on every object.\n` +
            `      Use MODULE_${box.name.toUpperCase()}_SIDES (or ${box.name}Fields()) from the settings schema.`
        );
        continue;
      }

      failures.push(
        `[E4/W7] ${file} offers ${present.length} of the four ${box.name} sides ` +
          `(${present.join(', ')}).\n` +
          `      Name one side and you name all four, in Top/Bottom/Left/Right order. An operator who\n` +
          `      needs the missing one goes hunting for a control that isn't there.`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// W8 — a size dropdown that spans past 100px counts in at least fives.
//
// Operator, 2026-08-12: "update any dropdown that lets you set the field width
// of something that would typically be more than 100px to increment by 5px
// instead of 1px." Site Search's Field Width ran 0–1200 in ones — 1,201
// options, and scrolling it to 400 was the worst control in the panel.
//
// The rule is keyed on the KEY NAME rather than on the option count, because
// a long list is not the problem by itself: `particleCount` (1–500) and
// `spread` (0–180) are a count and an angle, where every value is meaningful.
// Pixels above 100 are not — nobody sets a field width to the nearest pixel.
//
// Both steps that satisfy this today were set by hand, which is exactly why
// the check exists: the next width control would have started at 1 again.
// ---------------------------------------------------------------------------

/**
 * Keys that name a pixel measurement rather than a count, angle, or index.
 *
 * Spacing joined the list on 2026-08-12. The rule was written for `*Width`
 * and shipped against Site Search, but the operator hit the same control the
 * same night on the Slideshow module — a margin running 0–160 in ones, 161
 * options, scrolled past 74 numbers to reach 75: "sizes incremented by 1 that
 * should be 5". A margin is a pixel measurement like any other.
 */
const W8_SIZE_KEY = /(width|height|size|gap|margin|padding)(top|bottom|left|right)?$/i;

/** Where the schema declares fields — editors, plus shared field modules. */
const W8_GLOB = /components\/builder\/.*\.tsx$/;

/** Smallest acceptable step once a size dropdown reaches past 100px. */
const W8_MIN_STEP = 5;

// Every entry needs a reason. "It was already like that" is not a reason.
const W8_ALLOW = new Map([]);

/**
 * Every `control: "number"` field in a source file, parsed from its OWN
 * object literal.
 *
 * Brace-matched rather than regex-scanned: a flat regex reading forward from
 * a `key:` happily walks past the end of its object and pairs a key with the
 * next field's min/max. That is not hypothetical — it is how a first pass at
 * this reported a Search Param with a range of 1–200.
 */
function w8NumberFields(src) {
  const fields = [];
  const marker = /control:\s*["']number["']/g;
  let m;

  while ((m = marker.exec(src))) {
    // Walk back to the `{` that opens this field's object.
    let depth = 0;
    let start = -1;
    for (let i = m.index; i >= 0; i--) {
      const ch = src[i];
      if (ch === '}') depth++;
      else if (ch === '{') {
        if (depth === 0) { start = i; break; }
        depth--;
      }
    }
    if (start < 0) continue;

    // ...and forward to its matching `}`.
    depth = 0;
    let end = -1;
    for (let i = start; i < src.length; i++) {
      const ch = src[i];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) { end = i; break; }
      }
    }
    if (end < 0) continue;

    const body = src.slice(start, end + 1);
    const consts = w8FileConstants(src);
    const read = (name) => {
      const hit = new RegExp(`\\b${name}:\\s*(-?\\d+|[A-Z][A-Z0-9_]*)`).exec(body);
      if (!hit) return null;
      return /^-?\d+$/.test(hit[1]) ? Number(hit[1]) : (consts.get(hit[1]) ?? null);
    };
    const key = /\bkey:\s*["']([\w-]+)["']/.exec(body)?.[1];
    const max = read('max');
    if (!key || max === null) continue;

    fields.push({ key, min: read('min') ?? 0, max, step: read('step') ?? 1 });
  }

  return fields;
}

/**
 * `const NAME = 5` declarations, so a step written as a shared constant reads
 * as its number.
 *
 * `marginFields()` and `paddingFields()` pass `step: MODULE_SPACING_STEP`
 * rather than a literal — that is the point of the constant, one place to
 * change the spacing grid. Without this the parser saw no digits, fell back
 * to the default of 1, and failed the two helpers that had just been fixed.
 */
function w8FileConstants(src) {
  const consts = new Map();
  const re = /\bconst\s+([A-Z][A-Z0-9_]*)\s*=\s*(-?\d+)\s*;/g;
  let m;
  while ((m = re.exec(src))) consts.set(m[1], Number(m[2]));
  return consts;
}

/**
 * Every `<BuilderNumberSelectControl>` written directly as JSX.
 *
 * The schema parser above could not see these, and that is where all sixteen
 * of the 2026-08-12 offenders lived: the shared module chrome's four margins,
 * the row editor's margins, paddings and column gap, and the cell, CRM,
 * social, button, heading and feature-card panels. The rule existed, the
 * check ran green, and the operator was still scrolling a 161-option margin.
 *
 * A JSX prop has no `key:` to read, so these are judged by RANGE alone: past
 * 100px, in this codebase, is always a pixel measurement. A control that
 * genuinely needs every value says so in its own body with a `w8-allow:`
 * comment and the reason.
 */
function w8JsxControls(src) {
  const controls = [];
  const consts = w8FileConstants(src);
  const marker = /<BuilderNumberSelectControl\b/g;
  let m;

  while ((m = marker.exec(src))) {
    // Forward to this element's own `/>`, ignoring any inside a prop
    // expression — `onChange={(next) => ...}` nests braces, not elements.
    let depth = 0;
    let end = -1;
    for (let i = m.index; i < src.length; i++) {
      const ch = src[i];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (depth === 0 && ch === '/' && src[i + 1] === '>') { end = i; break; }
    }
    if (end < 0) continue;

    const body = src.slice(m.index, end);
    if (/w8-allow:/.test(body)) continue;

    const read = (name) => {
      const hit = new RegExp(`\\b${name}=\\{\\s*(-?\\d+|[A-Z][A-Z0-9_]*)\\s*\\}`).exec(body);
      if (!hit) return null;
      return /^-?\d+$/.test(hit[1]) ? Number(hit[1]) : (consts.get(hit[1]) ?? null);
    };
    const max = read('max');
    if (max === null) continue;

    controls.push({
      line: src.slice(0, m.index).split('\n').length,
      min: read('min') ?? 0,
      max,
      step: read('step') ?? 1
    });
  }

  return controls;
}

function checkSizeSelectStep(files) {
  for (const file of files.filter((f) => W8_GLOB.test(f))) {
    if (!fs.existsSync(file)) continue;

    for (const field of w8NumberFields(fs.readFileSync(file, 'utf8'))) {
      if (!W8_SIZE_KEY.test(field.key)) continue;
      if (field.max <= 100) continue;
      if (field.step >= W8_MIN_STEP) continue;
      if (W8_ALLOW.has(field.key)) continue;

      const options = Math.floor((field.max - field.min) / field.step) + 1;
      failures.push(
        `[W8] ${file} — \`${field.key}\` spans ${field.min}–${field.max}px in steps of ` +
          `${field.step}, so its dropdown holds ${options} options.\n` +
          `      A size past 100px counts in ${W8_MIN_STEP}s or coarser: add \`step: ${W8_MIN_STEP}\` ` +
          `(that would be ${Math.floor((field.max - field.min) / W8_MIN_STEP) + 1} options).\n` +
          `      Nobody sets a width to the nearest pixel. If this one genuinely needs every\n` +
          `      value, add it to W8_ALLOW in this file with the reason.`
      );
    }

    for (const control of w8JsxControls(fs.readFileSync(file, 'utf8'))) {
      if (control.max <= 100) continue;
      if (control.step >= W8_MIN_STEP) continue;

      const options = Math.floor((control.max - control.min) / control.step) + 1;
      failures.push(
        `[W8] ${file}:${control.line} — a <BuilderNumberSelectControl> spans ` +
          `${control.min}–${control.max}px in steps of ${control.step}, so its dropdown ` +
          `holds ${options} options.\n` +
          `      Add \`step={${W8_MIN_STEP}}\` (that would be ` +
          `${Math.floor((control.max - control.min) / W8_MIN_STEP) + 1} options).\n` +
          `      Past 100px a single pixel is noise. If this one genuinely needs every value,\n` +
          `      put a \`{/* w8-allow: <reason> */}\` comment inside the control.`
      );
    }
  }
}

/** E6 — universal chrome is not duplicated inside a per-type editor. */
function checkNoDuplicatedChrome(files) {
  for (const file of files.filter((f) => SETTINGS_GLOB.test(f))) {
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    const hits = ['mobileHidden', 'desktopHidden'].filter((k) => src.includes(k));
    if (!hits.length) continue;
    failures.push(
      `[E6] ${file} defines universal chrome (${hits.join(', ')}).\n` +
        `      Mobile/desktop visibility and vertical margin come from the SHARED module chrome.\n` +
        `      Duplicating them gives one setting two controls, and the operator learns that\n` +
        `      changing the wrong one does nothing.`
    );
  }
}

// ---------------------------------------------------------------------------
// B1 — every Save button on the admin screens wears `.btn-save`.
//
// Green means "commit this work" (_variables.css). Until 2026-11-04 the admin
// screens had no green class at all, so Save was blue on one screen, black on
// the next and green on a third, and Project Settings' Save stretched the full
// width of the form because the one rule sizing it named a class nothing
// carried (task 86bcyjag0). One class now carries colour AND width, so the
// rule is just "a Save button wears it".
//
// Scope is the `btn` family only — a button whose classes include the bare
// token `btn`. That keeps it off client-site modules, which use their own
// class families and keep the client's theme colours, and off the Builder's
// `submit-button` toolbar, which has its own green (`.admin-save-button`).
// A label is matched when it is literally "Save…" — `{busy ? 'Saving…' : 'Save'}`
// counts, a choice like "Save & Publish" in a `submit-button` dialog does not
// reach this rule at all.
// ---------------------------------------------------------------------------
// Attributes are read quote- and brace-aware: a JSX `onClick={() => …}` holds
// a `>` that would otherwise end the tag early and read the handler as the label.
const B1_BUTTON = /<button\b((?:[^>"'{]|"[^"]*"|'[^']*'|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*)>([\s\S]{0,300}?)<\/button>/g;

function b1SaveButtonsMissingClass(src) {
  const misses = [];
  for (const m of src.matchAll(B1_BUTTON)) {
    const attrs = m[1];
    const label = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    if (!/(^|[>'"`]|\s)Save\b/.test(label)) continue;
    const cls = (attrs.match(/\bclass(?:Name)?=(["'])([^"']*)\1/) || [])[2];
    if (cls === undefined) continue;
    const tokens = cls.split(/\s+/);
    if (!tokens.includes('btn') || tokens.includes('btn-save')) continue;
    const line = src.slice(0, m.index).split('\n').length;
    misses.push({ line, cls, label: label.trim().slice(0, 60) });
  }
  return misses;
}

function checkSaveButtonClass(files) {
  for (const file of files.filter((f) => /^(src\/pages\/.*\.html|public\/js\/[^/]+\.js|components\/.*\.tsx)$/.test(f))) {
    if (/\.test\.tsx$/.test(file) || !fs.existsSync(file)) continue;
    for (const miss of b1SaveButtonsMissingClass(fs.readFileSync(file, 'utf8'))) {
      failures.push(
        `[B1] ${file}:${miss.line} — "${miss.label}" is class="${miss.cls}".\n` +
          `      A Save button wears \`btn btn-save\` (green, sized to its label). In a\n` +
          `      Modal/Card action list, pass \`save: true\` instead of \`primary: true\`.`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// B2 — every button on an admin screen is `btn` plus at most one kind
// (Alphire UX 3.11).
//
// The four kinds: a white `btn`, a blue `btn-primary`, a green `btn-save`, a red
// `btn-danger`. Before this rule the admin screens carried three older
// spellings of "white" (`btn-ghost`, `white-btn`, `secondary-btn`), about
// twenty blue "Update" buttons that save, and buttons with their colour and
// size written inline (docs/UI_NORMALIZATION.md, task SC-1173).
//
// Scope: the admin shell and its screens — src/pages/**, src/layout.html,
// public/js/*.js, and the React admin panels in components/<folder>/ (the folders
// named in B2_REACT_ADMIN_DIRS). The Builder's own editor (components/builder/**
// and the builder-*.tsx files beside it) and the renderers of published pages keep
// their own button families and are not judged here. A button that really is not one of the four
// (a tab, a colour swatch, the top bar) is a NAMED exception: either its class
// is in B2_EXCEPT below with a reason, or the tag carries
// `data-btn-exception="<reason>"`. "It was already like that" is not a reason.
// ---------------------------------------------------------------------------
const B2_KINDS = ['btn-primary', 'btn-save', 'btn-danger'];
const B2_RETIRED = ['btn-ghost', 'white-btn', 'secondary-btn', 'standard-btn'];
const B2_EXCEPT = new Map([
  ['tab-btn', 'a tab, not a button (rule 7: switching views is a tab)'],
  ['crm-tab-btn', 'a tab inside the CRM screen'],
  ['source-inspector-tab', 'a tab inside the source inspector'],
  ['crm-form-color-swatch', 'a colour swatch: its whole face is the colour it picks'],
  ['builder-theme-asset-picker-btn', 'a picture tile in the theme asset picker, not a command'],
  ['builder-preview-device-btn', 'a segmented device switch (phone / tablet / desktop) in the page preview'],
  ['carousel-nav-btn', 'a left / right arrow overlaid on the video carousel picture'],
  ['youtube-top-btn', 'a floating "back to top" arrow'],
  ['brand-profile-button', 'the project switcher in the top bar'],
  ['admin-menu-toggle', 'the hamburger in the top bar'],
  ['auth-logout-link', 'a text link in the top bar'],
  ['builder-page-template-module-pill-action', 'a control inside a module pill in the template editor'],
  ['builder-content-preview-btn', 'a link-styled "preview" word inside a table cell'],
  ['builder-layout-tile', 'a layout picture tile in the row layout picker'],
  ['builder-preview-page__close', 'chrome of the standalone preview window, which is the client-page frame'],
  ['builder-template-secondary-btn', 'drawn INSIDE a sample landing page: the client\'s design, not admin chrome'],
  ['crm-form-preview-submit', 'a preview of the client\'s own form button'],
  ['crm-embed-submit', 'a preview of the client\'s own form button'],
  ['c-modal__close', 'the modal frame\'s close X, drawn the same on every dialog'],
  ['assoc-panel-candidate', 'a row in a pick-one list: choosing it is the whole row'],
  ['fonts-manager-chip-filter', 'a filter chip: it switches a list view, like a tab'],
  ['fonts-manager-chip-remove', 'the x inside a filter chip'],
  ['outreach-wizard-stage-toggle', 'a disclosure arrow that opens and closes a section'],
  ['reason-picker-chip', 'a pick-one chip in the reason list'],
  ['project-share-toggle', 'a section heading that opens and closes its panel'],
  ['project-share-pages-button', 'the face of a drop-down list: it shows the choice made'],
  ['substack-miner-suggested-word', 'a suggested word shown as a chip'],
  ['section-settings-nav-btn', 'a left-hand navigation item inside a settings screen'],
  ['asset-associations-crumb-btn', 'a breadcrumb step: a link, not a command'],
  ['asset-associations-picker-row', 'a row in a pick-one list'],
  ['builder-theme-picker-group-heading', 'a group heading that opens and closes its group'],
  ['builder-theme-picker-card-image-btn', 'a picture tile: the picture is the button'],
  ['link-button', 'a number drawn as a link inside a table cell'],
  ['builder-inline-asset-status-btn', 'a status pill that opens the asset details'],
  ['builder-richtext-tool', 'a button in the rich-text toolbar'],
  ['builder-extension-name-link', 'a name drawn as a link'],
  ['builder-template-picker-row', 'a row in a pick-one list'],
  ['builder-module-picker-tile', 'a picture tile in the module picker'],
  ['builder-page-template-row-action', 'a control on a row inside the page-template editor preview'],
  ['builder-page-template-cell-settings', 'a control on a cell inside the page-template editor preview'],
  ['builder-page-template-cell-add', 'a control on a cell inside the page-template editor preview'],
  ['campaign-combobox-option', 'an option in a drop-down list'],
  ['messaging-hashtag-picker-item', 'a pick-many chip in the hashtag picker'],
  ['messaging-content-node', 'a node in the content tree'],
  ['status-pill', 'a status word drawn as a pill that opens the failure reason'],
  ['settings-project-list-item', 'a row in the project list'],
  ['settings-project-table-link', 'a project name drawn as a link in a table'],
  ['yt-miner-rte-btn', 'a button in the rich-text toolbar'],
  ['youtube-miner-feedback-icon', 'a small star-like marker that opens feedback'],
  ['fonts-manager-star', 'a star toggle: favourite or not, drawn as the star itself'],
  ['draft-chooser-option', 'a card in a pick-one list of draft replies: choosing it is the whole card'],
  ...['intake', 'structure', 'build', 'launch', 'execute', 'measure', 'support']
    .map((k) => [`docs-flow-node-${k}`, 'a tinted box in the Docs flow diagram: a labelled node, not a command']),
  ['accordion-header', 'a section bar that opens and closes its section: it looks like a heading, not a button'],
  ['builder-flow-node', 'a box in the Builder start-page flow diagram: a labelled node, not a command'],
  ['docs-flow-node', 'a box in the Docs flow diagram: a labelled node, not a command'],
]);
// Files whose template renderers draw SAMPLE CLIENT PAGES inside the admin
// (rulebook 11.2: a client's design is not Alphire UX). Their unclassed
// `<button>` tags are the client's buttons, so only the retired names and the
// two-kinds rule are judged there. The admin buttons in the same file are still
// judged, because they carry a class.
const B2_CLIENT_DRAWN = new Map([
  ['public/js/builder.js', 'its landing-page template renderers draw sample client pages'],
]);
const B2_TAG = /<button\b((?:[^>"'{]|"[^"]*"|'[^']*'|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*)>/g;
const B2_JSX_INLINE_LOOK = /\b(width|minWidth|maxWidth|height|minHeight|padding\w*|fontSize|fontWeight|background\w*|color|border\w*|boxShadow|opacity)\s*:/;
const B2_INLINE_LOOK = /(^|;)\s*(width|min-width|max-width|height|min-height|padding[\w-]*|font-size|font-weight|background[\w-]*|color|border[\w-]*|border-radius|box-shadow|opacity)\s*:/i;

function b2Problems(src, file) {
  const out = [];
  const clientDrawn = B2_CLIENT_DRAWN.has(file);
  for (const m of src.matchAll(B2_TAG)) {
    const attrs = m[1];
    const line = src.slice(0, m.index).split('\n').length;
    // A comment that talks about `<button>` is not a button.
    const before = src.slice(src.lastIndexOf('\n', m.index) + 1, m.index);
    if (/^\s*(\/\/|\*|\/\*)/.test(before)) continue;
    // A class written as a template (class="a ${cond ? 'b' : ''}") is judged on
    // the words before the first `${`; the part that varies is not read.
    const clsMatch = attrs.match(/\bclass(?:Name)?="([^"]*)"/) || attrs.match(/\bclass(?:Name)?='([^']*)'/) ||
      attrs.match(/\bclass(?:Name)?="([^"$]*)\$\{/);
    const cls = clsMatch ? clsMatch[1] : undefined;
    const dynamicClass = /\bclassName=\{/.test(attrs) || (cls !== undefined && /^\s*\$\{/.test(cls));
    const tokens = (cls || '').split(/\s+/).filter(Boolean);
    const exception = /\bdata-btn-exception="[^"]{8,}"/.test(attrs) ||
      tokens.some((t) => B2_EXCEPT.has(t));
    for (const t of tokens) {
      if (B2_RETIRED.includes(t)) {
        out.push({ line, why: `uses \`${t}\`, retired: a white button is plain \`btn\`` });
      }
    }
    const kinds = tokens.filter((t) => B2_KINDS.includes(t));
    if (kinds.length > 1) {
      out.push({ line, why: `has ${kinds.length} kinds (${kinds.join(' + ')}): a button is one of the four` });
    }
    const style = (attrs.match(/\bstyle=(["'])([^"']*)\1/) || [])[2];
    if (style && !exception && !(clientDrawn && cls === undefined) && B2_INLINE_LOOK.test(style) && (tokens.includes('btn') || cls === undefined)) {
      out.push({ line, why: 'carries its size or colour inline: the kind and size come from the class' });
    }
    const jsxStyle = (attrs.match(/\bstyle=\{\{([^}]*)\}\}/) || [])[1];
    if (jsxStyle && !exception && B2_JSX_INLINE_LOOK.test(jsxStyle) && (tokens.includes('btn') || cls === undefined || dynamicClass)) {
      out.push({ line, why: 'carries its size or colour inline (style={{ ... }}): the kind and size come from the class' });
    }
    // className={on ? "foo" : "bar"}: judged on the words it can be. With no
    // `btn` in any of them the button is never an admin button.
    const exprMatch = attrs.match(/\bclassName=\{((?:[^{}]|\{[^{}]*\})*)\}/);
    if (exprMatch && !exception) {
      const words = [...exprMatch[1].matchAll(/(['"`])((?:(?!\1)[^\\])*)\1/g)].flatMap((l) => l[2].split(/\s+/)).filter(Boolean);
      // A template literal's own pieces: `foo${x ? ' on' : ''}` is the word foo.
      for (let i = 0; i < words.length; i += 1) words[i] = words[i].replace(/\$\{.*$/, '');
      if (words.length && !words.includes('btn') && !words.some((t) => B2_EXCEPT.has(t))) {
        out.push({ line, why: `has a className built from "${words.slice(0, 4).join(' ')}" with no \`btn\` in it: an admin button is \`btn\` plus at most one kind` });
      }
    }
    // className={someVariable}: when the variable is defined in this file, read
    // what it holds. One that holds no `btn` is no admin button. A name defined
    // elsewhere (a prop, an import) cannot be read here and is left alone.
    const varMatch = attrs.match(/\bclassName=\{\s*([A-Za-z_$][\w$]*)\s*\}/);
    if (varMatch && !exception) {
      const name = varMatch[1].replace(/\$/g, '\\$');
      const defs = [...src.matchAll(new RegExp(`(?:const|let|var)\\s+${name}\\b[^=\\n]*=\\s*([^;]*);`, 'g'))].map((d) => d[1]);
      const words = defs.flatMap((d) => [...d.matchAll(/(['"`])((?:(?!\1)[^\\])*)\1/g)].flatMap((l) => l[2].split(/\s+/)));
      if (words.length && !words.includes('btn') && !words.some((t) => B2_EXCEPT.has(t))) {
        out.push({ line, why: `has className={${varMatch[1]}}, and ${varMatch[1]} holds "${words.filter(Boolean).slice(0, 4).join(' ')}" with no \`btn\` in it: an admin button is \`btn\` plus at most one kind` });
      }
    }
    if (dynamicClass || exception) continue;
    if (clientDrawn && cls === undefined) continue;
    if (!tokens.includes('btn')) {
      out.push({ line, why: cls === undefined
        ? 'has no class: an admin button is `btn` plus at most one kind'
        : `is class="${cls}", not \`btn\`: an admin button is \`btn\` plus at most one kind` });
    }
  }
  return out;
}

// Folders under components/ that hold ADMIN screens rather than the Builder's
// editor or a published page's renderers. Named, not inferred, so a new folder
// is a decision (add it here) rather than a silent gap.
const B2_REACT_ADMIN_DIRS = [
  'acquire', 'activity-list', 'assets', 'associations', 'campaigns', 'connections',
  'context', 'crm-find', 'crm-import', 'crm-pipeline', 'crm-tasks', 'crm-timeline',
  'dm-list', 'fonts', 'invitations', 'observe', 'outreach-wizard', 'reddit-comments',
  'settings', 'substack-miner', 'substack-notes', 'youtube-outreach',
];

// A button with no words on it (an x, an arrow, a picture) is named by its
// aria-label (Alphire UX 3.8).
const B2_BUTTON_FULL = /<button\b((?:[^>"'{]|"[^"]*"|'[^']*'|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*)>([\s\S]*?)<\/button>/g;
function b2IconOnlyProblems(src) {
  const out = [];
  for (const m of src.matchAll(B2_BUTTON_FULL)) {
    const attrs = m[1];
    if (/\baria-label(?:ledby)?=/.test(attrs)) continue;
    const before = src.slice(src.lastIndexOf('\n', m.index) + 1, m.index);
    if (/^\s*(\/\/|\*|\/\*)/.test(before)) continue;
    const inner = m[2];
    if (/[{$]/.test(inner.replace(/<svg[\s\S]*?<\/svg>/g, ''))) continue; // has computed text
    const words = inner
      .replace(/<svg[\s\S]*?<\/svg>/g, '')
      .replace(/<[^>]*>/g, '')
      .replace(/&(?:times|#215|#10005|#x2715|#8250|#8249|[a-z]+);/gi, 'x')
      .trim();
    const hasPicture = /<svg\b|<i\b|<img\b/.test(inner);
    if ((hasPicture && words.length === 0) || (!hasPicture && words.length > 0 && words.length <= 2 && !/[A-Za-z0-9]{2}/.test(words))) {
      out.push({ line: src.slice(0, m.index).split('\n').length, why: 'has no words on it and no aria-label: an icon-only button is named by its aria-label (rule 3.8)' });
    }
  }
  return out;
}

// A button made in code: `const b = document.createElement('button')`, then the
// lines that dress it. The class it is given is judged the way a written
// `<button>` tag's is. Looks 30 lines ahead, which is where every dressing in
// public/js/ happens today.
const B2_CREATE = /(?:(?:const|let|var)\s+)?([\w$]+)\s*=\s*document\.createElement\(\s*(['"`])button\2\s*\)/g;
const B2_CREATE_BARE = /document\.createElement\(\s*(['"`])button\1\s*\)/g;
function b2CreatedProblems(src, file) {
  const out = [];
  const clientDrawn = B2_CLIENT_DRAWN.has(file);
  for (const m of src.matchAll(B2_CREATE)) {
    const v = m[1];
    const line = src.slice(0, m.index).split('\n').length;
    const lines = src.split('\n').slice(line - 1, line + 30);
    // stop at the next declaration of the same name
    let end = lines.length;
    for (let i = 1; i < lines.length; i += 1) {
      if (new RegExp(`(?:(?:const|let|var)\\s+${v}\\b|\\b${v}\\s*=\\s*document\\.createElement)`).test(lines[i])) { end = i; break; }
    }
    const body = lines.slice(0, end).join('\n');
    if (/data-btn-exception/.test(body) || new RegExp(`${v}\\.dataset\\.btnException\\s*=`).test(body)) continue;
    const assigns = [
      ...body.matchAll(new RegExp(`${v}\\.(?:className\\s*\\+?=|classList\\.add\\()\\s*([^;\\n]*)`, 'g')),
      ...body.matchAll(new RegExp(`${v}\\.setAttribute\\(\\s*['"]class['"]\\s*,\\s*([^;\\n]*)`, 'g')),
    ].map((a) => a[1]);
    const joined = assigns.join(' ');
    if (/\$\{|[+]\s*\w|\w\s*\+/.test(joined) && !/['"`]\s*btn\b/.test(joined) && assigns.length) continue; // built from a variable
    const tokens = (joined.match(/[\w-]+/g) || []);
    for (const t of tokens) {
      if (B2_RETIRED.includes(t)) out.push({ line, why: `uses \`${t}\`, retired: a white button is plain \`btn\`` });
    }
    const kinds = tokens.filter((t) => B2_KINDS.includes(t));
    if (kinds.length > 1) out.push({ line, why: `has ${kinds.length} kinds (${kinds.join(' + ')}): a button is one of the four` });
    if (tokens.some((t) => B2_EXCEPT.has(t))) continue;
    const inline = new RegExp(`${v}\\.style\\.(?:width|minWidth|maxWidth|height|minHeight|padding\\w*|fontSize|fontWeight|background\\w*|color|border\\w*|borderRadius|boxShadow|opacity)\\s*=|${v}\\.style\\.cssText\\s*=|${v}\\.style\\.setProperty\\(|${v}\\.setAttribute\\(\\s*['"]style['"]|Object\\.assign\\(\\s*${v}\\.style`).test(body);
    if (inline && !(clientDrawn && !assigns.length)) {
      out.push({ line, why: 'carries its size or colour inline: the kind and size come from the class' });
    }
    if (!tokens.includes('btn') && !(clientDrawn && !assigns.length)) {
      out.push({ line, why: assigns.length
        ? `is class="${joined.replace(/[;'"`]/g, '').trim()}", not \`btn\`: an admin button is \`btn\` plus at most one kind`
        : 'has no class: an admin button is `btn` plus at most one kind' });
    }
  }
  // A button made and used in one expression, never held in a name:
  // appendChild(document.createElement('button')) or Object.assign(
  // document.createElement('button'), { className: ... }). Judged on the
  // statement it sits in, which is the only place its class can be given.
  const held = [...src.matchAll(B2_CREATE)].map((m) => [m.index, m.index + m[0].length]);
  for (const m of src.matchAll(B2_CREATE_BARE)) {
    if (held.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const line = src.slice(0, m.index).split('\n').length;
    const win = src.slice(m.index, m.index + 600).split(';')[0];
    if (/data-btn-exception|btnException/.test(win)) continue;
    const given = win.match(/\bclass(?:Name)?\s*:\s*(['"`])([^'"`]*)\1/);
    const tokens = given ? given[2].split(/\s+/).filter(Boolean) : [];
    for (const t of tokens) {
      if (B2_RETIRED.includes(t)) out.push({ line, why: `uses \`${t}\`, retired: a white button is plain \`btn\`` });
    }
    const kinds = tokens.filter((t) => B2_KINDS.includes(t));
    if (kinds.length > 1) out.push({ line, why: `has ${kinds.length} kinds (${kinds.join(' + ')}): a button is one of the four` });
    if (tokens.some((t) => B2_EXCEPT.has(t))) continue;
    if (/\bstyle\s*:|cssText|setAttribute\(\s*['"]style['"]/.test(win) && !(clientDrawn && !given)) {
      out.push({ line, why: 'carries its size or colour inline: the kind and size come from the class' });
    }
    if (!tokens.includes('btn') && !(clientDrawn && !given)) {
      out.push({ line, why: given
        ? `is class="${given[2]}", not \`btn\`: an admin button is \`btn\` plus at most one kind`
        : 'has no class: an admin button is `btn` plus at most one kind' });
    }
  }
  return out;
}

// A button's words say which kind it is (Alphire UX 3.1): one that removes is
// red, one that saves, updates or approves is green. Judged on the first words
// of a written `<button>`, a created button's textContent, and a Modal action's
// `label:`. A button that is truly neither names itself a data-btn-exception.
const B2_REMOVES = /^(?:yes,?\s+)?(?:delete|remove|revoke|disconnect)\b/i;
const B2_SAVES = /^(?:save|update|approve|agree)\b/i;
function b2WantedKind(label) {
  const w = String(label || '').trim();
  if (B2_REMOVES.test(w)) return 'btn-danger';
  if (B2_SAVES.test(w)) return 'btn-save';
  return null;
}
function b2KindProblems(src) {
  const out = [];
  const lineOf = (i) => src.slice(0, i).split('\n').length;
  const skipComment = (i) => /^\s*(\/\/|\*|\/\*)/.test(src.slice(src.lastIndexOf('\n', i) + 1, i));
  for (const m of src.matchAll(B2_BUTTON_FULL)) {
    if (skipComment(m.index) || m[2].includes('<button')) continue;
    const attrs = m[1];
    if (/data-btn-exception=/.test(attrs)) continue;
    const words = (m[2].replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, '').match(/^\s*(?:\{[^'"`{}]*(['"`])([^'"`]*)\1)?/) || [])[0];
    const lit = (m[2].match(/(?:^|[>}])\s*([A-Za-z][^<{}]*)/) || [])[1] || (m[2].match(/\?\s*(['"`])[^'"`]*\1\s*:\s*(['"`])([^'"`]*)\2/) || [])[3] || '';
    const label = lit || (words || '');
    const want = b2WantedKind(label);
    if (!want) continue;
    const cls = (attrs.match(/\bclass(?:Name)?="([^"]*)"/) || [])[1];
    const expr = (attrs.match(/\bclassName=\{([\s\S]*)\}/) || [])[1] || '';
    const tokens = (cls !== undefined ? cls : expr).split(/[^\w-]+/).filter(Boolean);
    if (cls === undefined && !expr) continue;
    if (tokens.some((t) => B2_EXCEPT.has(t)) || tokens.includes(want)) continue;
    if (cls === undefined && /\$\{|\?/.test(expr) && tokens.some((t) => B2_KINDS.includes(t))) continue;
    out.push({ line: lineOf(m.index), why: `says "${label.trim().slice(0, 30)}" but is not \`${want}\`: a button that ${want === 'btn-danger' ? 'removes something is red' : 'saves, updates or approves is green'}` });
  }
  // A Modal action: { label: 'Delete Project', primary: true } must say danger: true.
  for (const m of src.matchAll(/\{\s*label:\s*(['"`])([^'"`\n]+)\1([^{}\n]*)\}/g)) {
    if (skipComment(m.index)) continue;
    const want = b2WantedKind(m[2]);
    if (!want) continue;
    const flag = want === 'btn-danger' ? 'danger' : 'save';
    if (new RegExp(`\\b${flag}\\s*:\\s*true`).test(m[3])) continue;
    out.push({ line: lineOf(m.index), why: `is a dialog action "${m[2]}" without \`${flag}: true\`: a button that ${flag === 'danger' ? 'removes something is red' : 'saves, updates or approves is green'}` });
  }
  // A created button: b.textContent = 'Delete' beside b.className = 'btn ...'.
  for (const m of src.matchAll(B2_CREATE)) {
    const v = m[1];
    const line = lineOf(m.index);
    const body = src.split('\n').slice(line - 1, line + 30).join('\n');
    const text = body.match(new RegExp(`${v}\\.(?:textContent|innerText)\\s*=\\s*(['"\`])([^'"\`]+)\\1`));
    if (!text || /data-btn-exception|btnException/.test(body)) continue;
    const want = b2WantedKind(text[2]);
    if (!want) continue;
    const given = body.match(new RegExp(`${v}\\.(?:className\\s*\\+?=|classList\\.add\\()\\s*([^;\\n]*)`));
    if (!given) continue;
    const tokens = given[1].match(/[\w-]+/g) || [];
    if (tokens.includes(want) || tokens.some((t) => B2_EXCEPT.has(t))) continue;
    if (/\$\{|\+/.test(given[1])) continue;
    out.push({ line, why: `says "${text[2].slice(0, 30)}" but is not \`${want}\`: a button that ${want === 'btn-danger' ? 'removes something is red' : 'saves, updates or approves is green'}` });
  }
  return out;
}

// A button from App.makeIconButton arrives as `btn tiny-btn icon-btn`. Assigning
// `.className = ...` to it throws that away, and the button stops being a `btn`
// (the black 42px Settings gear on Contacts, SC-1173 round 4). Add with classList.
function b2IconClassReplacedProblems(src) {
  const out = [];
  for (const m of src.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*App\.makeIconButton\(/g)) {
    const name = m[1];
    const rest = src.slice(m.index);
    const re = new RegExp('\\b' + name + '\\.className\\s*=(?!=)');
    const hit = re.exec(rest);
    if (!hit || rest.slice(0, hit.index).split('\n').length > 40) continue;
    out.push({ line: src.slice(0, m.index + hit.index).split('\n').length, why: `replaces the whole class of an App.makeIconButton button (\`${name}.className =\`), so it is no longer a \`btn\`: add with classList.add instead` });
  }
  return out;
}

function b2AllProblems(src, file) {
  return [...b2Problems(src, file), ...b2CreatedProblems(src, file), ...b2IconOnlyProblems(src), ...b2KindProblems(src), ...b2IconClassReplacedProblems(src)]
    .sort((a, b) => a.line - b.line);
}

// ---------------------------------------------------------------------------
// B2, second half: a CSS rule must not repaint a class that sits beside `btn`.
//
// The class check above reads only class names, so it cannot see that
// `.youtube-miner-inline-action { background: #000 }` turns a `btn` black, which
// is how the same fault came back after SC-1173's first and second pass. A
// class written next to `btn` (`btn tiny-btn some-thing`) may position and size
// its button; it may not set a fill, a colour, a border colour or a fade
// (Alphire UX 3.1, 3.3, 3.4). The colour of a button is its kind, and nothing
// else draws it.
//
// Not judged: the Builder's own editor (selectors under .builder-react-root),
// the named exceptions in B2_EXCEPT, and the classes in B2_PAINT_OK below,
// each with the reason its paint is the point of the control.
// ---------------------------------------------------------------------------
const B2_PAINT_OK = new Map([
  ['crm-form-editor-save-btn', 'a Save kind (green) that the operator asked to hover LIGHTER than other Saves, 2026-11-03: the rule keeps the kind and changes only that'],
  ['icon-btn', 'the square icon-only family (Alphire UX 3.8) draws its own face, and its danger kind through body.alphire-admin'],
  ['icon-btn-danger', 'the red kind of the square icon-only family'],
  ['tiny-btn', 'a size class; the colour rules written with it are the kind rules'],
  ['btn-sm', 'a size class'],
]);
const B2_PAINT_PROPS = /(^|;|\s)(background(?:-color|-image)?|color|border(?:-(?:top|right|bottom|left))?(?:-color)?|border-radius|box-shadow)\s*:/;

function b2CompanionClasses(src) {
  const found = new Set();
  const quoted = [/"([^"\n]*)"/g, /'([^'\n]*)'/g, /`([^`\n]*)`/g];
  for (const re of quoted) {
    for (const m of src.matchAll(re)) {
      const parts = m[1].split(/\s+/).filter(Boolean).map((t) => t.replace(/\$\{.*$/, '')).filter(Boolean);
      if (!parts.includes('btn')) continue;
      if (!parts.every((t) => /^[a-z][\w-]*$/.test(t))) continue;
      for (const t of parts) found.add(t);
    }
  }
  return found;
}

function b2PaintProblems(adminSources, cssSources) {
  const skip = new Set(['btn', ...B2_KINDS, ...B2_RETIRED, 'hidden']);
  const classes = new Map();
  for (const [file, text] of adminSources) {
    for (const t of b2CompanionClasses(text)) {
      if (skip.has(t) || B2_EXCEPT.has(t) || B2_PAINT_OK.has(t)) continue;
      if (!classes.has(t)) classes.set(t, file);
    }
  }
  const out = [];
  for (const [cssFile, raw] of cssSources) {
    const text = raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const body = m[2];
      const paints = B2_PAINT_PROPS.test(body);
      const fades = /(^|;|\s)opacity\s*:\s*0?\.\d+/.test(body);
      if (!paints && !fades) continue;
      const line = text.slice(0, m.index + m[1].match(/^\s*/)[0].length).split('\n').length;
      let sel = m[1];
      while (/:(?:not|where|is|has)\([^()]*\)/.test(sel)) sel = sel.replace(/:(?:not|where|is|has)\([^()]*\)/g, '');
      for (const part of sel.split(',')) {
        if (/builder-react-root/.test(part)) continue;
        const subject = part.trim().split(/\s*[>+~]\s*|\s+/).pop();
        const onDisabled = /:disabled|\[disabled\]/.test(subject);
        if (!paints && !(fades && onDisabled)) continue;
        for (const c of [...subject.matchAll(/\.([\w-]+)/g)].map((x) => x[1])) {
          if (!classes.has(c)) continue;
          out.push({ file: cssFile, line, cls: c, selector: part.trim(), usedIn: classes.get(c) });
        }
      }
    }
  }
  return out;
}

// A rule that paints a button THROUGH ITS PARENT: `.bar > button { background:
// #000 }` or `#table .btn { color: #fff }`. It names the container, not a class
// worn beside `btn`, which is why the class check above cannot see it, and it
// is how every black YouTube toolbar button survived two send-backs. A rule
// whose subject is a bare `button` or `.btn` and that has a container before it
// may place and size the button; it may not paint it. The kind rules are not
// judged: their subject carries a kind (`.btn-primary`, `.icon-btn`) or a
// state (`[aria-pressed]`), and a lone `body.alphire-admin` is the admin scope.
// B2_PARENT_PAINT_OK names the rest, each with its reason.
const B2_PARENT_PAINT_OK = new Map([
  ['.activity-list-chip button', 'the x inside a tag chip: it has no face of its own'],
  ['.auth-mode-toggle button', 'the Sign In / Create Account switch on the sign-in screen: a two-way toggle like a tab'],
  ['.auth-mode-toggle button.active', 'the chosen side of that toggle'],
  ['.auth-mode-toggle button:not(.active):hover', 'the hover of that toggle'],
  ['.messaging-richtext-toolbar button', 'a button in the rich-text toolbar'],
  ['.builder-theme-picker-view-toggle button', 'the Gallery / List switch: a segmented control, its chosen side is its colour'],
  ['.builder-theme-picker-view-toggle button + button', 'the divider between the two sides of that switch'],
  ['.builder-theme-picker-view-toggle button.is-active', 'the chosen side of that switch'],
  ['body.dev-linking-mode button[onclick^="App.devAgent.openTaskEditor"]:hover', 'a highlight on a row while linking tasks, not a button colour'],
]);
function b2ParentPaintProblems(cssSources) {
  const out = [];
  for (const [cssFile, raw] of cssSources) {
    const text = raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!B2_PAINT_PROPS.test(m[2])) continue;
      const line = text.slice(0, m.index + m[1].match(/^\s*/)[0].length).split('\n').length;
      for (const part of m[1].split(',')) {
        const sel = part.trim();
        if (!sel || /builder-react-root|builder-public-site/.test(sel) || B2_PARENT_PAINT_OK.has(sel)) continue;
        const compounds = sel.replace(/\s*([>+~])\s*/g, ' $1 ').split(/\s+/).filter((c) => c && !/^[>+~]$/.test(c));
        const rest = compounds.filter((c) => !/^body(?:\.alphire-admin)?$/.test(c) && c !== 'html');
        if (rest.length < 2) continue;
        const subject = rest[rest.length - 1];
        const bare = /^button(?![\w-])/.test(subject) || /\.btn(?![\w-])/.test(subject);
        if (!bare) continue;
        if (/\.(?:btn-primary|btn-save|btn-danger|btn-sm|icon-btn\S*|tiny-btn|btn-ghost)(?![\w-])|\[aria-|\[data-/.test(subject)) continue;
        out.push({ file: cssFile, line, selector: sel });
      }
    }
  }
  return out;
}

function checkAdminButtonPaint(files) {
  const reactDirs = B2_REACT_ADMIN_DIRS.join('|');
  const isAdmin = (f) => new RegExp(`^(src/pages/.*\\.html|src/layout\\.html|public/js/[^/]+\\.js|components/(?:${reactDirs})/[^/]+\\.tsx)$`).test(f) &&
    !/\.test\.tsx?$/.test(f);
  const admin = new Map();
  for (const f of files.filter(isAdmin)) if (fs.existsSync(f)) admin.set(f, fs.readFileSync(f, 'utf8'));
  const css = new Map();
  for (const f of files.filter((x) => /^src\/css\/[^/]+\.css$/.test(x))) if (fs.existsSync(f)) css.set(f, fs.readFileSync(f, 'utf8'));
  for (const p of b2ParentPaintProblems(css)) {
    failures.push(
      `[B2] ${p.file}:${p.line} — \`${p.selector}\` paints every button inside a container.\n` +
        `      Alphire UX 3.11. A button's colour is its kind (btn-primary, btn-save, btn-danger or\n` +
        `      white): keep only layout in this rule, or add the selector to B2_PARENT_PAINT_OK in\n` +
        `      scripts/check_ui_doctrine.cjs with the reason its paint is the point.`
    );
  }
  for (const p of b2PaintProblems(admin, css)) {
    failures.push(
      `[B2] ${p.file}:${p.line} — \`${p.selector}\` paints \`.${p.cls}\`, a class worn beside \`btn\` (${p.usedIn}).\n` +
        `      Alphire UX 3.11. A button's colour is its kind (btn-primary, btn-save, btn-danger or\n` +
        `      white): keep only layout in this rule, or name the class in B2_EXCEPT / B2_PAINT_OK\n` +
        `      in scripts/check_ui_doctrine.cjs with the reason its paint is the point.`
    );
  }
}

function checkAdminButtons(files) {
  const reactDirs = B2_REACT_ADMIN_DIRS.join('|');
  const inScope = (f) => new RegExp(`^(src/pages/.*\\.html|src/layout\\.html|public/js/[^/]+\\.js|components/(?:${reactDirs})/[^/]+\\.tsx)$`).test(f) &&
    !/\.test\.tsx?$/.test(f);
  for (const file of files.filter(inScope)) {
    if (!fs.existsSync(file)) continue;
    for (const p of b2AllProblems(fs.readFileSync(file, 'utf8'), file)) {
      failures.push(
        `[B2] ${file}:${p.line} — a button ${p.why}.\n` +
          `      Alphire UX 3.11. Use \`btn\` plus one of btn-primary (blue, the screen's one main\n` +
          `      action), btn-save (green), btn-danger (red) — or none (white). A button that is\n` +
          `      truly none of the four is a named exception: add data-btn-exception="<reason>"\n` +
          `      or an entry with a reason to B2_EXCEPT in scripts/check_ui_doctrine.cjs.`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// D7 — dialogs and popup editors size to their content.
//
// A dialog declares a floor, grows to fit what is inside it, and stops at 75%
// of the screen. A lone px width or max-width on a dialog shell is a guess
// about content someone made once — the operator has now reported a cramped
// editor four times, most recently a popped-out module panel capped at 680px
// with two thirds of the screen empty (2026-08-11 sweep).
//
// Allowlist entries need a reason. "It was already like that" is not one.
// ---------------------------------------------------------------------------
const DIALOG_SELECTOR = /(-modal|-popup|-dialog)\s*$/;

const D7_ALLOW = new Map([
  ['.builder-react-root .builder-gallery-modal.builder-module-palette-modal',
    'a picker grid of fixed-size cards, not an editor — 1200 is exactly four card columns'],
  ['.c-modal__dialog.builder-theme-picker-modal',
    'already opens at 98vw; the px value is only the ceiling on an ultrawide screen'],
  ['.c-modal__dialog.builder-theme-picker-modal.builder-module-image-picker-modal',
    'image picker grid, sized to its thumbnails, and it docks to one side rather than centring'],
  ['.c-modal__dialog.builder-theme-image-preview-modal',
    'a single preview image at 96vw — content sizing would shrink to the image, not grow'],
  ['.c-modal__dialog.campaign-preview-modal',
    'renders a post preview at its real posted width; growing it would misrepresent the post'],
  ['.c-modal__dialog.campaign-hashtag-modal', 'hashtag list, already 94vw'],
  ['.c-modal__dialog.peer-keyword-archive-dialog', 'confirmation, prose only'],
  ['.c-modal__dialog.peer-keyword-harvest-dialog', 'confirmation, prose only'],
  ['.promote-social-post-failure-dialog', 'an error message, prose only'],
  ['.youtube-miner-replies-modal', 'reply list, already min(1120px, 96vw)'],
  ['.builder-react-root .admin-image-preview-modal',
    'a single preview image; content sizing would shrink it to the intrinsic image width'],
]);

/**
 * Selectors the hand-authored overrides layer already content-sizes.
 *
 * A dialog defined in the REGENERATED layer cannot be fixed in place — the
 * next `extract_builder_css.mjs` run erases the edit (R2) — so its floor and
 * ceiling live in `_builder-react-overrides.css`, imported after and winning
 * by cascade. What ships is the override, so that is what D7 judges.
 */
function overriddenDialogSelectors() {
  const file = path.join(CSS_DIR, '_builder-react-overrides.css');
  if (!fs.existsSync(file)) return new Set();
  const src = fs.readFileSync(file, 'utf8');
  const fixed = new Set();
  for (const block of src.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!/width\s*:\s*max-content/.test(block[2])) continue;
    for (const sel of block[1].split(',')) fixed.add(sel.trim().split('\n').pop().trim());
  }
  return fixed;
}

function checkDialogWidths(files) {
  const overridden = overriddenDialogSelectors();

  // CSS: a dialog shell may declare min-width in px (a floor) but not a bare
  // width/max-width in px (a cap).
  for (const file of files.filter((f) => f.startsWith(CSS_DIR) && f.endsWith('.css'))) {
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    const lines = src.split('\n');
    for (const block of src.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const selector = block[1].trim().split('\n').pop().trim();
      if (!DIALOG_SELECTOR.test(selector) || D7_ALLOW.has(selector)) continue;
      if (overridden.has(selector)) continue;
      for (const decl of block[2].matchAll(/(?:^|;)\s*(max-width|width)\s*:\s*([^;]+)/g)) {
        const value = decl[2].trim();
        if (!/\d+(?:\.\d+)?px/.test(value)) continue;
        if (/\b(?:75|80)vw\b/.test(value)) continue;
        const line = lines.findIndex((l) => l.includes(selector.split(' ').pop())) + 1;
        failures.push(
          `[D7] ${file}:${line || '?'} ${selector} caps itself: ${decl[1]}: ${value}\n` +
            `      A dialog sizes to its content. Use a floor, not a cap:\n` +
            `        width: max-content;\n` +
            `        min-width: min(${value.match(/(\d+)px/)?.[1] || '520'}px, 100%);\n` +
            `        max-width: min(75vw, 100%);\n` +
            `      If this one genuinely should not grow, add it to D7_ALLOW with the reason.`
        );
      }
    }
  }

  // Components: no call site hands a modal a width number. The shell owns it.
  for (const file of files.filter((f) => f.endsWith('.tsx'))) {
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    for (const hit of src.matchAll(/<Builder(\w*Modal|EditorPopup)\b[^>]*?\b(maxWidth|minWidth)=\{(\d+)\}/gs)) {
      failures.push(
        `[D7] ${file} passes ${hit[2]}={${hit[3]}} to <Builder${hit[1]}>.\n` +
          `      Call sites do not size dialogs — the shell sizes itself to its content\n` +
          `      and stops at 75% of the screen. Drop the prop.`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Debt report (never gates — these are too far gone to block on today)
// ---------------------------------------------------------------------------
function report() {
  const dir = 'components/builder';
  const settings = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith('-module-settings.tsx'))
    : [];
  const adopted = settings.filter((f) => usesFieldStrips(fs.readFileSync(path.join(dir, f), 'utf8')));
  const offenders = breakpointOnlyLayout();
  // Editors still spelling spacing as a vertical/horizontal pair rather than
  // the four sides every object uses (W7).
  const unpaired = settings.filter((f) => {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    return ['verticalMargin', 'horizontalMargin', 'verticalPadding', 'horizontalPadding']
      .some((key) => usesSettingsKey(src, key));
  });

  // R8 debt: distinct literal font sizes still in the hand-authored CSS.
  const sizeLiterals = new Set();
  if (fs.existsSync(CSS_DIR)) {
    for (const f of fs.readdirSync(CSS_DIR).filter((n) => n.endsWith('.css') && !TOKEN_FILES.includes(n))) {
      const src = fs.readFileSync(path.join(CSS_DIR, f), 'utf8')
        .replace(/var\(\s*--[\w-]+\s*,[^)]*\)/g, 'var(--token)');
      for (const m of src.matchAll(/font-size\s*:\s*([0-9.]+(?:px|rem))/g)) sizeLiterals.add(m[1]);
    }
  }

  console.log('\nUI doctrine — whole-repo debt (docs/MODULE_UI_DOCTRINE.md)\n');
  console.log(`  [E1] field-strip adoption ....... ${adopted.length}/${settings.length} editors`);
  console.log(`  [E4] spacing still a V/H pair ... ${unpaired.length} editors`);
  for (const f of unpaired) console.log(`         ${f}`);
  console.log(`  [R1] breakpoint-only layout ..... ${offenders.length} selectors (excl. ${R1_ALLOW.size} allowlisted)`);
  for (const o of offenders) console.log(`         ${o.file}:${o.line}  ${o.sel}`);
  console.log(`  [R8] distinct literal font sizes  ${sizeLiterals.size} (scale has 8 steps)`);
  console.log('\n  These numbers should only ever go down.\n');
  console.log('  Not yet adopted:');
  for (const f of settings.filter((x) => !adopted.includes(x))) console.log(`    - ${f}`);
  console.log('');
}

// ---------------------------------------------------------------------------
// H1: an admin screen's title (Alphire UX 4.1 to 4.3, SC-1174).
//
// The title row is `.page-heading-row`, its title an <h1> with the screen's
// plain name; where the screen sits inside another, the parent goes in a trail
// (`.page-trail`) above it, never in the title as "Contacts: Settings". The
// line under it is one sentence of 150 characters or fewer. Before this the
// titles were <h2>s and the page had no <h1> at all, so a bare <h3> at 24px
// was the same size as the title.
//
// Reads the markup the screens are written in: src/pages/**, src/layout.html
// and the pages `public/js/*.js` builds. A title written with a mid-word colon
// in code (`'Channels: ' + x`) is not seen here; the browser walk is
// `npm run check:titles` (scripts/ui/check_titles.mjs), which also counts the
// <h1>s a screen really shows: this reader cannot see a screen with none.
function h1Problems(src) {
  const out = [];
  const lineOf = (i) => src.slice(0, i).split('\n').length;
  const rowH2 = /<div\b[^>]*class="[^"]*\bpage-heading-row\b[^"]*"[^>]*>\s*(?:<div class="page-heading-title">\s*(?:<nav[\s\S]*?<\/nav>\s*)?)?<h2\b/g;
  let m;
  while ((m = rowH2.exec(src))) {
    out.push({ line: lineOf(m.index), why: 'the screen title is an <h2>: a screen title is the <h1> (Alphire UX 4.1)' });
  }
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/g;
  while ((m = h1.exec(src))) {
    const text = m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (/^[^:]{1,40}: \S/.test(text) && !/\$\{/.test(text)) {
      out.push({ line: lineOf(m.index), why: `title "${text}" reads "Parent: Child": the title is the plain name and the parent goes in a trail above it (Alphire UX 4.2)` });
    }
    if (/^[A-Z0-9 &]{6,}$/.test(text) && /[A-Z]{3}/.test(text) && text !== text.toLowerCase() && /\s/.test(text)) {
      out.push({ line: lineOf(m.index), why: `title "${text}" is in capitals (Alphire UX 4.5)` });
    }
  }
  const desc = /<p\b[^>]*class="[^"]*\bpage-heading-desc\b[^"]*"[^>]*>([\s\S]*?)<\/p>/g;
  while ((m = desc.exec(src))) {
    const text = m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (text.length > 150) {
      out.push({ line: lineOf(m.index), why: `the line under the title is ${text.length} characters; 150 at most (Alphire UX 4.3)` });
    }
  }
  return out;
}

function checkScreenTitles(files) {
  for (const f of files) {
    if (!/^(src\/pages\/.*\.html|src\/layout\.html|public\/js\/[^/]+\.js)$/.test(f)) continue;
    if (/richtext-vendor/.test(f)) continue;
    const src = fs.readFileSync(f, 'utf8');
    for (const p of h1Problems(src)) {
      failures.push(
        `[H1] ${f}:${p.line}  ${p.why}\n` +
        `      (docs/ALPHIRE_UX.md, "Titles and headings"; the markup is src/pages/*.html)`
      );
    }
  }
}


// ---------------------------------------------------------------------------
// F1: every box on an admin screen has a permanent label (Alphire UX 6.1,
// SC-1175).
//
// A box is labelled when a `<label for="its-id">` names it, when it sits inside
// a `<label>`, or when it carries `aria-label` / `aria-labelledby`. Text shown
// inside an empty box is an example, never the label. Hidden boxes and buttons
// are not boxes.
//
// Every page under src/pages is enforced (SC-1177 finished the set; no list of
// screens left to do). Boxes a script builds with document.createElement are
// checked in every hand-written script (see isF1ScriptFile).
// Every hand-written file in public/js, except the Builder's (rule 11.1) and
// the generated or vendored ones.
const F1_SCRIPT_SKIP = /^public\/js\/(builder[^/]*|richtext[^/]*|CLAUDE\.md)$/;
function isF1ScriptFile(f) {
  return /^public\/js\/[^/]+\.js$/.test(f) && !F1_SCRIPT_SKIP.test(f);
}
// Text of the matching close of an opener at `i` (a "(" or "{"), or '' if none.
function f1Balanced(src, i) {
  const open = src[i];
  const close = open === '(' ? ')' : '}';
  let depth = 0;
  for (let j = i; j < src.length; j += 1) {
    if (src[j] === open) depth += 1;
    else if (src[j] === close) { depth -= 1; if (!depth) return src.slice(i, j + 1); }
  }
  return '';
}
// Read a script once: blank its comments (keeping line numbers) and list every
// string and template literal, nested ones included. A "/*" inside a string
// (accept="image/*") is text, not a comment, so a regex over the raw source
// cannot do this; it takes a reader that knows where strings begin and end.
function f1Scan(source) {
  const lits = [];
  const blank = (t) => t.replace(/[^\n]/g, ' ');
  const REGEX_OK = /[(,=:[!&|?{};+\-*%<>~^]$/;
  // out is the code with comments blanked; scanning an expression inside a
  // template appends to the same output so positions stay aligned.
  let out = '';
  // Reads code from i until the "}" that closes a "${" (when inExpr) or the end.
  // Returns the index of that "}" (or the length).
  function scanCode(i, inExpr) {
    let depth = 0;
    while (i < source.length) {
      const c = source[i];
      const n = source[i + 1];
      if (c === '/' && n === '/') {
        let j = source.indexOf('\n', i); if (j < 0) j = source.length;
        out += blank(source.slice(i, j)); i = j; continue;
      }
      if (c === '/' && n === '*') {
        let j = source.indexOf('*/', i + 2); j = j < 0 ? source.length : j + 2;
        out += blank(source.slice(i, j)); i = j; continue;
      }
      if (c === '"' || c === "'") { const j = readQuoted(i + 1, c); out += source.slice(i, j); i = j; continue; }
      if (c === '`') { const j = readTemplate(i + 1); out += source.slice(i, j); i = j; continue; }
      if (c === '/') {
        const prev = out.replace(/\s+$/, '');
        if (!prev || REGEX_OK.test(prev) || /\b(?:return|typeof|case)$/.test(prev)) {
          // a regular-expression literal: its quotes are not strings
          let j = i + 1; let cls = false;
          for (; j < source.length; j += 1) {
            const e = source[j];
            if (e === '\\') { j += 1; continue; }
            if (e === '[') cls = true; else if (e === ']') cls = false;
            else if (e === '/' && !cls) break;
            else if (e === '\n') break;
          }
          out += source.slice(i, j + 1); i = j + 1; continue;
        }
      }
      if (inExpr) {
        if (c === '{') depth += 1;
        else if (c === '}') { if (!depth) return i; depth -= 1; }
      }
      out += c; i += 1;
    }
    return i;
  }
  function readTemplate(i) {
    // i is just past the opening backtick. Returns the index after the closing one.
    const start = i;
    let text = '';
    while (i < source.length) {
      const c = source[i];
      if (c === '\\') { text += c + (source[i + 1] || ''); i += 2; continue; }
      if (c === '`') { lits.push({ start, text, end: i + 1 }); return i + 1; }
      if (c === '$' && source[i + 1] === '{') {
        const saved = out; out = '';
        const close = scanCode(i + 2, true);
        out = saved;
        // keep which expression it was, so a label and a box match only when
        // they name the same value (`for="${a}"` does not name `id="${b}"`)
        const expr = source.slice(i + 2, close);
        text += 'X_' + expr.replace(/\s+/g, '').replace(/\W+/g, '_') + expr.replace(/[^\n]/g, '');
        i = close + 1;
        continue;
      }
      text += c; i += 1;
    }
    return i;
  }
  function readQuoted(i, q) {
    const start = i;
    for (; i < source.length; i += 1) {
      if (source[i] === '\\') { i += 1; continue; }
      if (source[i] === q) { lits.push({ start, text: source.slice(start, i), end: i + 1 }); return i + 1; }
      if (source[i] === '\n') return i;
    }
    return i;
  }
  scanCode(0, false);
  return { src: out, lits };
}
// `box.id = X` is a name only when a label's `.htmlFor = X` (or its for
// attribute) carries the same value: a label for some other box does not count.
function f1IdPaired(v, win, nearby) {
  const idm = new RegExp(`(?:^|[^\\w$.])${v}\\.id\\s*=\\s*([^;\\n]+)`).exec(win);
  if (!idm) return false;
  // a label made from the box's own id: `label.htmlFor = box.id`
  if (new RegExp(`\\.htmlFor\\s*=\\s*${v}\\.id\\b|setAttribute\\(\\s*['"]for['"]\\s*,\\s*${v}\\.id\\s*\\)`).test(nearby)) return true;
  // `box.id = label.htmlFor = X` names both in one statement
  const chained = /([\w$]+)\.htmlFor\s*=/.exec(idm[1]);
  if (chained && new RegExp(`${chained[1].replace(/\$/g, '\\$')}\\s*=\\s*document\\.createElement\\(\\s*['"\`]label`).test(nearby)) return true;
  const val = idm[1].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\.htmlFor\\s*=\\s*${val}\\s*[;\n]|setAttribute\\(\\s*['"]for['"]\\s*,\\s*${val}\\s*\\)`).test(nearby);
}
function f1ScriptProblems(source) {
  const out = [];
  // Comments are not code: blank them out, keeping line numbers.
  const { src, lits } = f1Scan(source);
  const lineOf = (i) => src.slice(0, i).split('\n').length;
  // 1. A box made with document.createElement: the label must be set on THAT
  //    variable, from its creation until the same name is created again.
  const re = /document\.createElement\(\s*(['"`])(input|select|textarea)\1\s*\)/g;
  let m;
  while ((m = re.exec(src))) {
    const lineStart = src.lastIndexOf('\n', m.index) + 1;
    const head = src.slice(lineStart, m.index);
    const asg = /([\w$.]+)\s*=(?!=)[^=;]*$/.exec(head);
    const after = src.slice(m.index + m[0].length);
    if (!asg) {
      if (/^\s*\.setAttribute\(\s*['"]aria-label(ledby)?['"]\s*,(?!\s*(?:''|"")\s*\))/.test(after)) continue;
      out.push({ line: lineOf(m.index), why: `${m[2]} built by script has no variable to label: assign it to a name and set its aria-label (Alphire UX 6.1)` });
      continue;
    }
    const v = asg[1].replace(/[.$]/g, '\\$&');
    const next = new RegExp(`(?:^|[^\\w$.])${v}\\s*=\\s*document\\.createElement\\(`).exec(after);
    // The box lives in the block that made it: stop reading where that block closes.
    let depth = 0; let blockEnd = after.length;
    for (let k = 0; k < after.length; k += 1) {
      if (after[k] === '{') depth += 1;
      else if (after[k] === '}') { depth -= 1; if (depth < 0) { blockEnd = k; break; } }
    }
    const win = after.slice(0, Math.min(next ? next.index : after.length, blockEnd));
    if (new RegExp(`(?:^|[^\\w$.])${v}\\.type\\s*=\\s*['"\`]hidden`).test(win)) continue;
    const nearby = src.slice(Math.max(0, m.index - 900), m.index) + win.slice(0, 900);
    // A label name counts only while it still IS that label here: its latest
    // assignment before this box is createElement('label'), and the block that made
    // it has not closed. A `row` label in another function is not this `row`.
    const before = src.slice(0, m.index);
    const labelVars = [...new Set([...before.matchAll(/([\w$]+)\s*=\s*document\.createElement\(\s*['"`]label['"`]\s*\)/g)].map((x) => x[1]))].filter((name) => {
      const esc = name.replace(/\$/g, '\\$');
      const last = [...before.matchAll(new RegExp(`(?:^|[^\\w$.])${esc}\\s*=(?!=)`, 'g'))].pop();
      if (!last || !new RegExp(`^\\s*=\\s*document\\.createElement\\(\\s*['"\`]label['"\`]`).test(before.slice(last.index + last[0].length - 1))) return false;
      let depth = 0;
      for (const ch of before.slice(last.index)) { if (ch === '{') depth += 1; else if (ch === '}') { depth -= 1; if (depth < 0) return false; } }
      return true;
    });
    const labelHost = `(?:${labelVars.map((x) => x.replace(/\$/g, '\\$')).join('|') || '(?!)'})`;
    // an empty name ('' or "") names nothing
    const named = new RegExp(`(?:^|[^\\w$.])${v}\\.setAttribute\\(\\s*['"\`]aria-label(?:ledby)?['"\`]\\s*,(?!\\s*(?:''|""|\`\`)\\s*\\))`).test(win)
      || new RegExp(`(?:^|[^\\w$.])${v}\\.ariaLabel\\s*=(?!\\s*(?:''|""|\`\`)\\s*[;\\n])`).test(win)
      || f1IdPaired(v, win, nearby)
      || new RegExp(`(?:^|[^\\w$.])${labelHost}\\.(?:appendChild|append|prepend)\\(\\s*${v}\\s*\\)`).test(win);
    if (!named) out.push({ line: lineOf(m.index), why: `${m[2]} "${asg[1]}" built by script has no label: call ${asg[1]}.setAttribute('aria-label', '...') or put it inside a <label> (Alphire UX 6.1)` });
  }
  // 2. A box made with the shared h('input', { ... }) helper.
  const hre = /\bh\(\s*(['"`])(input|select|textarea)\1\s*(,|\))/g;
  while ((m = hre.exec(src))) {
    if (m[3] === ')') { out.push({ line: lineOf(m.index), why: `${m[2]} built with h() has no props, so no aria-label (Alphire UX 6.1)` }); continue; }
    const rest = src.slice(m.index + m[0].length);
    const brace = /^\s*\{/.exec(rest);
    const props = brace ? f1Balanced(rest, brace[0].length - 1) : '';
    if (/type\s*:\s*['"]hidden['"]/.test(props)) continue;
    if (/['"]?aria-label(ledby)?['"]?\s*:/.test(props)) continue;
    out.push({ line: lineOf(m.index), why: `${m[2]} built with h() has no 'aria-label' prop (Alphire UX 6.1)` });
  }
  // 3. Boxes written inside any string or template literal: the same reading as a page.
  //    Strings joined with "," or "+" (an array of lines, a concatenation) are one
  //    piece of markup, so a label in one line names a box in the next.
  const sorted = [...lits].sort((a, b) => a.start - b.start);
  const groups = [];
  for (const lit of sorted) {
    const last = [...groups].reverse().find((g) => !g.nested);
    if (last && lit.start < last.end) { groups.push({ start: lit.start, end: lit.end, text: lit.text, parts: [lit], nested: true }); continue; }
    const gap = last ? src.slice(last.end, lit.start - 1) : '';
    // A string inside the call that sits between two pieces (`esc(x || '')` in
    // `'<input value="' + esc(x || '') + '">'`) belongs to that call, not to the
    // markup: leave it out so the pieces either side stay one tag (SC-1182). Only a
    // string with no tag in it: one that holds a box is markup and is still read.
    if (last && lit.start - 1 >= last.end && !/</.test(lit.text) && /^\s*\+\s*[\w$.]+\([^()\n]*$/.test(gap)) continue;
    // `'<input id="' + id + '">'`: a variable between two pieces is one value inside
    // one tag, so the pieces stay joined and the value is kept by name (a label's
    // `for` and a box's `id` must name the same one), as a template literal does.
    const splice = last && lit.start - 1 >= last.end ? /^\s*\+\s*([\w$.]+(?:\([^()\n]*\))?)\s*\+\s*$/.exec(gap) : null;
    if (splice) {
      last.text += 'X_' + splice[1].replace(/\W+/g, '_') + lit.text; last.end = lit.end; last.parts.push(lit);
    } else if (last && lit.start - 1 >= last.end && /^\s*[,+]\s*$/.test(gap)) {
      last.text += '\n' + lit.text; last.end = lit.end; last.parts.push(lit);
    } else groups.push({ start: lit.start, end: lit.end, text: lit.text, parts: [lit] });
  }
  // A label elsewhere in the same file that names this very id also counts (a form
  // built in one string and its labels in another): the two values must be equal.
  const fileFors = new Set();
  for (const lit of lits) for (const mm of lit.text.matchAll(/<label\b[^>]*\bfor=["']([^"']+)["']/gi)) fileFors.add(mm[1]);
  for (const g of groups) {
    if (!/<(?:input|select|textarea)\b/i.test(g.text)) continue;
    for (const p of f1Problems(g.text.replace(/\$\{[^}]*\}/g, 'X'), fileFors)) {
      // the line inside the joined text; each part started on its own source line
      let rest = p.line - 1; let idx = g.start;
      for (const part of g.parts) {
        const n = part.text.split('\n').length;
        if (rest < n) { idx = part.start + part.text.split('\n').slice(0, rest).join('\n').length + (rest ? 1 : 0); break; }
        rest -= n;
      }
      out.push({ line: lineOf(idx), why: p.why });
    }
  }
  return out;
}
// Ids that more than one box carries across the page sources that end up in
// public/app-shell.html (a `for` can only reach the first of them).
function f1DuplicateBoxIds(sources) {
  const seen = new Map();
  for (const src of sources) {
    for (const m of src.matchAll(/<(?:input|select|textarea)\b((?:[^>"'{]|"[^"]*"|'[^']*')*)>/gi)) {
      const id = (/\bid=["']([^"'$]+)["']/i.exec(m[1]) || [])[1];
      if (id) seen.set(id, (seen.get(id) || 0) + 1);
    }
  }
  return new Set([...seen].filter(([, n]) => n > 1).map(([id]) => id));
}
function f1Problems(src, knownFors = new Set(), dupIds = new Set()) {
  const out = [];
  const lineOf = (i) => src.slice(0, i).split('\n').length;
  const re = /<(input|select|textarea)\b((?:[^>"'{]|"[^"]*"|'[^']*')*)>/gi;
  let m;
  while ((m = re.exec(src))) {
    const a = m[2];
    const type = (/\btype=["']([^"']+)/i.exec(a) || [])[1] || 'text';
    if (/^(hidden|submit|button|reset|image)$/i.test(type)) continue;
    // an empty aria-label names nothing
    if (/\baria-label(ledby)?\s*=\s*(?!["']\s*["'])/i.test(a)) continue;
    const id = (/\bid=["']([^"']+)/i.exec(a) || [])[1];
    // an id that two boxes in the built page share is not a name: `for` finds the first one
    const shared = !!(id && dupIds.has(id));
    if (id && !shared && knownFors.has(id)) continue;
    if (id && !shared && new RegExp(`<label\\b[^>]*\\bfor=["']${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i').test(src)) continue;
    const before = src.slice(0, m.index);
    if (before.lastIndexOf('<label') > before.lastIndexOf('</label>')) {
      // a wrapping label names the box only if it has words: a switch drawn from
      // a box and an empty span sits in a label that says nothing
      const open = before.lastIndexOf('<label');
      const close = src.indexOf('</label>', m.index);
      const words = src.slice(open, close < 0 ? src.length : close)
        .replace(/<(?:input|select|textarea)\b(?:[^>"'{]|"[^"]*"|'[^']*')*>/gi, ' ')
        .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|\s+/g, ' ').trim();
      if (words || close < 0) continue;
    }
    out.push({ line: lineOf(m.index), why: `<${m[1]}${id ? ` id="${id}"` : ''}> has no label: add <label for="...">, wrap it in a <label>, or give it an aria-label (Alphire UX 6.1)` });
  }
  return out;
}


// React panels (SC-1177): the same rule over JSX. A box is labelled when it has
// aria-label / aria-labelledby, when it sits inside a <label>, or when a
// htmlFor names its id. The Builder's own components (rule 11.1) and tests are
// not read.
// gallery-media-filter-bar.tsx and reminder-criteria-editor.tsx sit at the top of
// components/ but are imported only by Builder panels (builder-gallery-modal,
// builder-reminder-module-settings), so they are Builder files (rule 11.1).
function isF1JsxFile(f) {
  return /^components\/.+\.tsx$/.test(f) && !/\.test\.tsx$/.test(f)
    && !/^components\/(builder[^/]*|admin-builder[^/]*|BuilderPublicSitePage\.tsx|gallery-media-filter-bar\.tsx|reminder-criteria-editor\.tsx)/.test(f);
}
// A `{...props}` that is itself an attribute (top level of the tag), not one
// inside a handler or a style object.
function f1HasSpreadAttr(attrs) {
  let depth = 0; let quote = '';
  for (let i = 0; i < attrs.length; i += 1) {
    const c = attrs[i];
    if (quote) { if (c === quote && attrs[i - 1] !== '\\') quote = ''; continue; }
    if (depth === 0 && (c === '"' || c === "'")) { quote = c; continue; }
    if (c === '{') { if (depth === 0 && /^\{\s*\.\.\./.test(attrs.slice(i))) return true; depth += 1; }
    else if (c === '}') depth -= 1;
  }
  return false;
}
function f1JsxProblems(source) {
  const out = [];
  // A quoted string is kept whole, so `accept="image/*"` is not read as the start
  // of a comment that swallows every box up to the next `*/` in the file.
  const src = source
    .replace(/("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|\/\*[\s\S]*?\*\//g, (c, str) => (str ? c : c.replace(/[^\n]/g, ' ')))
    .replace(/^(\s*)\/\/.*$/gm, (c) => c.replace(/[^\n]/g, ' '));
  const lineOf = (i) => src.slice(0, i).split('\n').length;
  const re = /<(input|select|textarea)(?=[\s/>])/g;
  let m;
  while ((m = re.exec(src))) {
    let depth = 0; let j = m.index + m[0].length; let quote = '';
    for (; j < src.length; j += 1) {
      const c = src[j];
      if (quote) { if (c === quote && src[j - 1] !== '\\') quote = ''; continue; }
      if (depth === 0 && (c === '"' || c === "'")) { quote = c; continue; }
      if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      else if (c === '>' && depth === 0) break;
    }
    const attrs = src.slice(m.index + m[0].length, j);
    if (/\btype=["']hidden["']/.test(attrs) || /(?:^|\s)hidden(?=\s|\/|$)/.test(attrs)) continue;
    if (/\baria-label(ledby)?\s*=\s*(?!(?:""|''|\{\s*(?:""|'')\s*\}))/.test(attrs) || f1HasSpreadAttr(attrs)) continue;
    const before = src.slice(0, m.index);
    if (before.lastIndexOf('<label') > before.lastIndexOf('</label>')) {
      // a wrapping label names the box only if it has words: a box and nothing
      // else inside it says nothing (SC-1182). `{label}` counts as words.
      const open = before.lastIndexOf('<label');
      const close = src.indexOf('</label>', m.index);
      const inner = src.slice(open, close < 0 ? src.length : close)
        .replace(/<label\b(?:[^>"'{]|"[^"]*"|'[^']*'|\{[^}]*\})*>/i, ' ')
        .replace(/<(?:input|select|textarea)(?=[\s/>])(?:[^>"'{]|"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\})*>/gi, ' ')
        .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      if (inner || close < 0 || /\baria-label/.test(src.slice(open, m.index))) continue;
    }
    const idMatch = /\bid=(?:"([^"]+)"|'([^']+)'|\{([^}]+)\})/.exec(attrs);
    if (idMatch) {
      const lit = idMatch[1] || idMatch[2];
      const expr = idMatch[3];
      if (lit && new RegExp(`htmlFor=(?:"${lit}"|'${lit}'|\\{\\s*['"\`]${lit}['"\`]\\s*\\})`).test(src)) continue;
      if (expr && src.includes(`htmlFor={${expr.trim()}}`)) continue;
      // A helper that takes its id as a prop (`<select id={id}>`) is named by its
      // callers: every `<Helper id="x">` must have a `htmlFor="x"` of its own.
      if (expr && /^[A-Za-z_]\w*$/.test(expr.trim())) {
        const fn = [...src.slice(0, m.index).matchAll(/function\s+([A-Z]\w*)\s*\(/g)].pop();
        if (fn) {
          const calls = [...src.matchAll(new RegExp(`<${fn[1]}\\b[^>]*?\\bid=["']([^"']+)["']`, 'g'))].map((x) => x[1]);
          if (calls.length && calls.every((cid) => new RegExp(`htmlFor=(?:"${cid}"|'${cid}'|\\{\\s*['"\`]${cid}['"\`]\\s*\\})`).test(src))) continue;
        }
      }
    }
    out.push({ line: lineOf(m.index), why: `<${m[1]}> in a React panel has no label: give it an aria-label, wrap it in a <label>, or point a htmlFor at its id (Alphire UX 6.1)` });
  }
  return out;
}

function isF1PageFile(f) {
  return /^src\/pages\/(?:builder\/)?[^/]+\.html$/.test(f) || f === 'src/layout.html';
}
function checkBoxLabels(files) {
  // Ids are compared across every page source, however many of them changed.
  const allPages = sh("git ls-files 'src/pages' src/layout.html").split('\n').filter((f) => isF1PageFile(f) && fs.existsSync(f));
  const dupIds = f1DuplicateBoxIds(allPages.map((f) => fs.readFileSync(f, 'utf8')));
  for (const f of files) {
    if (!isF1PageFile(f)) continue;
    const src = fs.readFileSync(f, 'utf8');
    const problems = f1Problems(src, new Set(), dupIds);
    if (!problems.length) continue;
    for (const p of problems) {
      failures.push(`[F1] ${f}:${p.line}  ${p.why}\n      (docs/ALPHIRE_UX.md, "Forms")`);
    }
  }
  for (const f of files) {
    if (isF1JsxFile(f)) {
      for (const p of f1JsxProblems(fs.readFileSync(f, 'utf8'))) {
        failures.push(`[F1] ${f}:${p.line}  ${p.why}\n      (docs/ALPHIRE_UX.md, "Forms")`);
      }
      continue;
    }
    if (!isF1ScriptFile(f)) continue;
    for (const p of f1ScriptProblems(fs.readFileSync(f, 'utf8'))) {
      failures.push(`[F1] ${f}:${p.line}  ${p.why}\n      (docs/ALPHIRE_UX.md, "Forms")`);
    }
  }
}

// ---------------------------------------------------------------------------
// M1 (SC-1178, Alphire UX 7.1): ONE place shows, keeps and takes back a
// message — the strip's own script, public/js/components.js. A screen that
// keeps its own copy is how Phoebe's 26 copies hid an error in every review
// round. So: nothing else draws a strip, and a React panel never calls
// App.notify itself — it goes through components/admin-messages.ts, which
// names the action with an id so a message is taken back by id, not words.
// ---------------------------------------------------------------------------
function m1Problems(file, src) {
  const out = [];
  const lines = src.split('\n');
  const isScript = /^public\/js\/[^/]+\.js$/.test(file) && !/\/(components|core)\.js$/.test(file);
  const isPanel = /^components\/.+\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && file !== 'components/admin-messages.ts';
  lines.forEach((l, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
    if ((isScript || isPanel) && /['"`]appMessageStrip['"`]|c-message-strip/.test(l)) {
      out.push({ line: i + 1, why: 'draws or styles its own message strip; the strip belongs to App.components.Toast alone' });
    }
    if (isPanel && /\b(?:app|App|getApp\(\))\??\.notify\b/.test(l)) {
      out.push({ line: i + 1, why: 'calls App.notify itself; use components/admin-messages.ts (done / saved / failed with an action id)' });
    }
  });
  return out;
}
function checkOneMessageRule(files) {
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    if (!/^(public\/js\/[^/]+\.js|components\/.+\.tsx?)$/.test(f)) continue;
    for (const p of m1Problems(f, fs.readFileSync(f, 'utf8'))) {
      failures.push(`[M1] ${f}:${p.line}  ${p.why}\n      (docs/ALPHIRE_UX.md, "Messages")`);
    }
  }
}

// ---------------------------------------------------------------------------
// P1 — no browser pop-up in an admin file (Alphire UX 9, SC-1180, SC-1181).
//
// alert(), confirm() and prompt() draw the browser's own box, which no
// stylesheet reaches. Admin questions go through App.components.confirmDialog /
// promptDialog (components/admin-dialog.ts in React), and messages through the
// strip. NOT COVERED: the Builder's own questions (rule 11.1) — builder.js,
// richtext.js, and everything under components/builder/ or named builder-*.
// ---------------------------------------------------------------------------
const P1_NOT_COVERED = /^(public\/js\/(builder|richtext)\.js|components\/builder\/.+|components\/builder-[^/]+|components\/admin-builder-editor\.tsx|components\/.+\.test\.tsx?)$/;
function p1Problems(file, src) {
  const out = [];
  if (P1_NOT_COVERED.test(file)) return out;
  if (!/^(public\/js\/[^/]+\.js|components\/.+\.tsx?)$/.test(file)) return out;
  src.split('\n').forEach((l, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
    const code = l.replace(/\/\/.*$/, '');
    if (/(^|[^.\w$])(?:window\.)?(alert|confirm|prompt)\s*\(/.test(code)) {
      out.push({ line: i + 1, why: 'opens a browser pop-up; use App.components.confirmDialog / promptDialog (components/admin-dialog.ts in React) or a message in the strip' });
    }
  });
  return out;
}
function checkNoBrowserPopups(files) {
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    for (const p of p1Problems(f, fs.readFileSync(f, 'utf8'))) {
      failures.push(`[P1] ${f}:${p.line}  ${p.why}\n      (docs/ALPHIRE_UX.md, "Dialogs")`);
    }
  }
}

// ---------------------------------------------------------------------------

function run({ all = false } = {}) {
  failures.length = 0;
  notes.length = 0;

  if (all) {
    // Repo-wide: only rules that are clean today, so CI is green and any NEW
    // violation fails it. E1/E3 are staged-only until the backlog is worked
    // down — see --report for the standing debt.
    checkBreakpointOnlyLayout({ all: true });
    const tracked = sh("git ls-files 'components/builder/*-module-settings.tsx'").split('\n').filter(Boolean);
    checkNoDuplicatedChrome(tracked);
    // D7 is gated repo-wide from day one: the 2026-08-11 sweep left it clean,
    // so anything this catches is new.
    checkDialogWidths([
      ...sh("git ls-files 'src/css/*.css'").split('\n').filter(Boolean),
      ...sh("git ls-files 'components/*.tsx'").split('\n').filter(Boolean),
    ]);
    // E4 gated repo-wide since 2026-08-09: the two original violators are
    // fixed — current-poll's renderer honours both margins and pairs the
    // controls; heading gained horizontal margin capability by operator
    // ruling (its Top/Bottom split satisfies the vertical side).
    checkMarginPairing(tracked);
    // W8 is gated repo-wide from day one: the two controls that violated it
    // were fixed in the same change that added this, so anything it catches
    // is new.
    checkSizeSelectStep(sh("git ls-files 'components/builder/*.tsx'").split('\n').filter(Boolean));
    // B1 is gated repo-wide from day one: the change that added it moved every
    // Save button onto `.btn-save`, so anything it catches is new.
    checkSaveButtonClass(sh("git ls-files 'src/pages/*.html' 'public/js/*.js' 'components/*.tsx'").split('\n').filter(Boolean));
    // B2 is gated repo-wide from day one: SC-1173 moved every admin button onto
    // the four kinds, so anything it catches is new.
    checkAdminButtons(sh("git ls-files 'src/pages' src/layout.html 'public/js/*.js' 'components/*.tsx'").split('\n').filter(Boolean));
    checkAdminButtonPaint(sh("git ls-files 'src/pages' src/layout.html 'public/js/*.js' 'components/*.tsx' 'src/css/*.css'").split('\n').filter(Boolean));
    // H1 is gated repo-wide from day one: SC-1174 gave every admin screen one
    // plain <h1>, so anything it catches is new.
    checkScreenTitles(sh("git ls-files 'src/pages' src/layout.html 'public/js/*.js'").split('\n').filter(Boolean));
    checkBoxLabels(sh("git ls-files 'src/pages' src/layout.html 'public/js/*.js' 'components/*.tsx'").split('\n').filter(Boolean));
    // M1 is gated repo-wide from day one: SC-1178 moved every panel onto the one
    // message script, so anything it catches is new.
    checkOneMessageRule(sh("git ls-files 'public/js/*.js' 'components/*.tsx' 'components/*.ts'").split('\n').filter(Boolean));
    // P1 is gated repo-wide from day one: SC-1180 and SC-1181 moved every admin
    // question onto the one dialog, so anything it catches is new.
    checkNoBrowserPopups(sh("git ls-files 'public/js/*.js' 'components/*.tsx' 'components/*.ts'").split('\n').filter(Boolean));
  } else {
    const files = stagedFiles();
    if (!files.length) return { failures, notes };

    // Whole-file checks are safe during a merge: they judge the RESULT, which
    // is what actually ships. R1 in particular is the reason the broken
    // Theme Wizard merge was caught at all.
    checkBreakpointOnlyLayout({ all: false });
    checkFieldStripAdoption(files);
    checkMarginPairing(files);
    checkNoDuplicatedChrome(files);
    checkDialogWidths(files);
    checkSizeSelectStep(files);
    checkSaveButtonClass(files);
    checkAdminButtons(files);
    checkScreenTitles(files);
    checkBoxLabels(files);
    checkOneMessageRule(files);
    checkNoBrowserPopups(files);
    // The paint check reads the css and the admin files together, so a change to
    // either side re-reads both.
    if (files.some((f) => /^(src\/css\/|src\/pages\/|src\/layout\.html|public\/js\/|components\/)/.test(f))) {
      checkAdminButtonPaint(sh("git ls-files 'src/pages' src/layout.html 'public/js/*.js' 'components/*.tsx' 'src/css/*.css'").split('\n').filter(Boolean));
    }

    if (isMerging()) {
      notes.push(
        'merge in progress — added-line checks (R2, R3) skipped; the incoming ' +
          'branch\'s lines are already reviewed on its own PR. Whole-file checks still ran.'
      );
    } else {
      checkRegeneratedCssLayer(files);
      checkHexLiterals(files);
      checkTypeScaleLiterals(files);
    }
  }
  return { failures, notes };
}

// w8NumberFields is exported for scripts/builder/uiDoctrineSizeStep.test.js —
// the parser is the part with edge cases, and a checker nobody tests is a
// checker that can silently stop catching things.
module.exports = { run, w8NumberFields, b1SaveButtonsMissingClass, b2Problems, b2CreatedProblems, b2IconOnlyProblems, b2KindProblems, b2AllProblems, b2IconClassReplacedProblems, b2PaintProblems, b2ParentPaintProblems, h1Problems, p1Problems, f1Problems, f1ScriptProblems, f1JsxProblems, f1DuplicateBoxIds };

if (require.main === module) {
  if (String(process.env.SKIP_CONVENTIONS || '') === '1') {
    console.log('[ui-doctrine] SKIP_CONVENTIONS=1 — checks bypassed.');
    process.exit(0);
  }
  if (process.argv.includes('--report')) {
    report();
    process.exit(0);
  }
  const { failures: f, notes: n } = run({ all: process.argv.includes('--all') });
  for (const note of n) console.log(`[ui-doctrine] ${note}`);
  if (f.length) {
    console.error('\n[ui-doctrine] Blocked — docs/MODULE_UI_DOCTRINE.md:\n');
    for (const x of f) console.error(`  ✗ ${x}\n`);
    process.exit(1);
  }
  console.log('[ui-doctrine] All UI checks passed.');
}
