#!/usr/bin/env node
'use strict';

/**
 * scripts/check_innerhtml_escape.cjs — stop new unescaped values going into
 * innerHTML in the old admin screens (public/js/).
 *
 * Those screens build HTML as text. A name a client types (an asset name, a
 * form-field label) that is placed in unescaped runs as script on the screen of
 * whoever opens that client's project in the admin app — including Dane.
 *
 * The old code has many such places, so this is a RATCHET: each file may hold
 * no more unescaped expressions than the number recorded in
 * scripts/innerhtml-escape-baseline.json. Fix some and the number can go down
 * (run with --write-baseline); add one and the check fails, naming the lines.
 *
 * What counts as safe inside an innerHTML assignment: a whole-expression call
 * to escHtml / escapeHtml / App.escHtml / App.safeId / App.safeUrl (and the
 * like), a plain number or .length, an icon from App.ACTION_ICONS, or a
 * variable whose name ends in Html / HTML / Markup (built elsewhere, and
 * checked where it is built if it is also assigned to innerHTML).
 *
 *   node scripts/check_innerhtml_escape.cjs
 *   node scripts/check_innerhtml_escape.cjs --write-baseline
 *   node scripts/check_innerhtml_escape.cjs --list     every remaining hit, file:line and expression
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'public', 'js');
const BASELINE = path.join(__dirname, 'innerhtml-escape-baseline.json');
const SKIP = new Set(['richtext-vendor.js']);

// True when the whole expression is ONE call to an escaper, e.g. escHtml(a + b),
// not escHtml(a) + b.
function isWholeEscaperCall(e) {
  const m = /^(?:App\.)?(?:escHtml|escapeHtml|escHTML|escapeAttr|esc|safeId|safeUrl)\(/.exec(e);
  if (!m) return false;
  let depth = 1;
  for (let k = m[0].length; k < e.length; k += 1) {
    const c = e[k];
    if (c === '"' || c === "'" || c === '`') { k = readString(e, k, null) - 1; continue; }
    if (c === '(') depth += 1;
    else if (c === ')') { depth -= 1; if (depth === 0) return k === e.length - 1; }
  }
  return false;
}

const SAFE_WHOLE = [
  /^App\.ACTION_ICONS\.\w+$/,
  /^[\w.]*\.length$/,
  /^-?\d+(?:\.\d+)?$/,
  /^\[\s*\]$/,
  /^[\w.]*(?:Html|HTML|Markup)$/,
  /^(?:index|idx|i|n|count)$/,
];

function isSafe(expr) {
  const e = expr.trim();
  if (!e) return true;
  if (/^(['"])[^'"]*\1$/.test(e)) return true;
  if (isWholeEscaperCall(e)) return true;
  return SAFE_WHOLE.some((re) => re.test(e));
}

// Read a quoted string starting at i (quote char at s[i]); returns end index
// (just past the closing quote) and the top-level ${} expressions for backticks.
function readString(s, i, exprs) {
  const q = s[i];
  let j = i + 1;
  while (j < s.length) {
    const c = s[j];
    if (c === '\\') { j += 2; continue; }
    if (c === q) return j + 1;
    if (q === '`' && c === '$' && s[j + 1] === '{') {
      let depth = 1;
      let k = j + 2;
      while (k < s.length && depth > 0) {
        const d = s[k];
        if (d === '"' || d === "'" || d === '`') { k = readString(s, k, null); continue; }
        if (d === '{') depth += 1;
        else if (d === '}') depth -= 1;
        k += 1;
      }
      if (exprs) exprs.push(s.slice(j + 2, k - 1));
      j = k;
      continue;
    }
    if (q !== '`' && c === '\n') return j; // unterminated; bail
    j += 1;
  }
  return j;
}

function scan(file) {
  const src = fs.readFileSync(file, 'utf8');
  const found = [];
  // Sinks: .innerHTML / .outerHTML assignment, insertAdjacentHTML(pos, expr), and
  // any variable named *Html / *HTML / *Markup being built (those names are
  // trusted at the point of use, so what is put into them is what gets checked).
  const re = /\.(?:inner|outer)HTML\s*\+?=(?!=)|\binsertAdjacentHTML\(\s*[^,()]+,|(?<![.\w])\w*(?:Html|HTML|Markup)\s*\+?=(?!=)|\b\w*(?:Html|HTML|Markup)\.push\(/g;
  let m;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length;
    const exprs = [];
    let outside = '';
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === '"' || c === "'" || c === '`') {
        const end = readString(src, i, c === '`' ? exprs : null);
        i = end;
        outside += ' S ';
        continue;
      }
      if (c === '(' || c === '[' || c === '{') depth += 1;
      else if (c === ')' || c === ']' || c === '}') {
        if (depth === 0) break;
        depth -= 1;
      } else if (c === ';' && depth === 0) break;
      outside += c;
      i += 1;
    }
    // Bare identifiers joined with + outside any string: 'a' + name + 'b'.
    for (const part of outside.split('+')) {
      const t = part.trim();
      // `x.map(...).join('')` / `[a, b].join('')` is a container: the templates inside it are judged on their own.
      if (/[)\]]\s*\.join\(\s*S?\s*\)$/.test(t)) continue;
      // `rowsHtml.join('')` is trusted by its name (its build site is scanned). Any OTHER
      // `name.join('')` hides where it was built, so it counts as unescaped: rename it
      // to end in Html so the build site gets checked.
      if (/^[\w.$]*(?:Html|HTML|Markup)\.join\(\s*S?\s*\)$/.test(t)) continue;
      if (t && t !== 'S' && !/^S\s*$/.test(t)) exprs.push(t.replace(/\bS\b/g, '').trim());
    }
    const line = src.slice(0, m.index).split('\n').length;
    // `partsHtml.push(\`...\`)` ends at the closing paren, leaving the template in exprs.
    const flat = [];
    const expand = (list) => {
      for (const e of list) {
        if (e.includes('`')) {
          // A container (e.g. rows.map(r => `...${x}...`)): judge the pieces inside it.
          const inner = [];
          for (let k = 0; k < e.length; k += 1) {
            if (e[k] === '"' || e[k] === "'") { k = readString(e, k, null) - 1; continue; }
            if (e[k] === '`') { const end = readString(e, k, inner); k = end - 1; }
          }
          expand(inner);
        } else flat.push(e);
      }
    };
    expand(exprs);
    for (const e of flat) {
      if (e && !isSafe(e)) found.push({ line, expr: e.replace(/\s+/g, ' ').slice(0, 80) });
    }
  }
  return found;
}

function main() {
  if (process.argv.includes('--list')) {
    for (const f of fs.readdirSync(DIR).filter((n) => n.endsWith('.js') && !SKIP.has(n)).sort()) {
      for (const h of scan(path.join(DIR, f))) console.log(`${f}:${h.line}\t${h.expr}`);
    }
    return 0;
  }
  const counts = {};
  const detail = {};
  for (const f of fs.readdirSync(DIR).filter((n) => n.endsWith('.js') && !SKIP.has(n)).sort()) {
    const hits = scan(path.join(DIR, f));
    if (hits.length) { counts[f] = hits.length; detail[f] = hits; }
  }
  if (process.argv.includes('--write-baseline')) {
    fs.writeFileSync(BASELINE, JSON.stringify(counts, null, 2) + '\n');
    console.log(`[check:innerhtml] baseline written: ${Object.values(counts).reduce((a, b) => a + b, 0)} unescaped expression(s) in ${Object.keys(counts).length} file(s).`);
    return 0;
  }
  if (!fs.existsSync(BASELINE)) {
    console.error('[check:innerhtml] no baseline file; run with --write-baseline.');
    return 2;
  }
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  let bad = 0;
  for (const [f, n] of Object.entries(counts)) {
    const allowed = base[f] || 0;
    if (n > allowed) {
      bad += 1;
      console.error(`[check:innerhtml] FAIL ${f}: ${n} unescaped value(s) placed into innerHTML, ${allowed} allowed. Wrap each in App.escHtml(...):`);
      for (const h of detail[f]) console.error(`    line ${h.line}: \${${h.expr}}`);
    }
  }
  if (bad) return 1;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`[check:innerhtml] OK — ${total} older unescaped expression(s) remain in the baseline; none added.`);
  return 0;
}

if (require.main === module) process.exit(main());
module.exports = { scan };
