'use strict';

/**
 * Linear-time versions of the two patterns that strip HTML from text taken
 * from outside (SC-1164): `/<[^>]*>/g` and `/<script[\s\S]*?<\/script>/gi`.
 *
 * Why they exist: both patterns are quadratic on a page built to be slow. A
 * page with 200,000 `<div ` and no `>` makes the first pattern scan to the end
 * of the text from every `<`; a page with 100,000 `<script>` and no closer
 * makes the second do the same. A pure function on the server cannot be
 * interrupted, so one such page freezes it (the same defect SC-1149 found in
 * the Word cloud's page reader).
 *
 * The trick, used by every function here: an opener with nothing after it to
 * close it fails, and so does every opener after it. So the text is cut at the
 * last place a match could END, the ordinary pattern runs on the part before
 * it (where every opener has a closer, so each match is found once and the
 * scan resumes after it), and the rest is copied through untouched. The result
 * is identical to the ordinary pattern's, only without the repeated scanning.
 */

/**
 * Same result as `text.replace(/<[^>]*>/g, replacement)`, or with `nonEmpty`
 * as `text.replace(/<[^>]+>/g, replacement)` (which leaves a bare `<>` alone).
 */
function replaceTags(text, replacement = ' ', nonEmpty = false) {
  const end = text.lastIndexOf('>') + 1;
  if (end === 0) return text;
  const pattern = nonEmpty ? /<[^>]+>/g : /<[^>]*>/g;
  return text.slice(0, end).replace(pattern, replacement) + text.slice(end);
}

/**
 * Same result as `text.replace(/<(script|style)[\s\S]*?<\/\1>/gi, replacement)`
 * for the given tag names, where `opening` is what must follow `<name`
 * (default nothing) and `closing` what must follow `</name` (default `>`).
 *
 * Each name is handled by finding the last place its closer ends: an opener
 * after that point can never match. With several names, an opener of one name
 * is only dropped when no closer of THAT name is left, so the names are kept
 * apart by one scan that jumps from opener to opener.
 */
function replaceBlocks(text, names, { opening = '', closing = '>', replacement = ' ' } = {}) {
  // A match always ends in the closer's `>`, so nothing after the last `>` can be part of one.
  const limit = text.lastIndexOf('>') + 1;
  const head = text.slice(0, limit);
  const opener = new RegExp(`<(${names.join('|')})${opening}`, 'gi');
  const closerFor = (name) => new RegExp(`<\\/${name}${closing}`, 'gi');
  // Where the last closer of each name STARTS: an opener that begins after it can never match.
  const lastCloserStart = new Map();
  for (const name of names) {
    const closer = closerFor(name);
    let start = -1;
    let m;
    while ((m = closer.exec(head)) !== null) start = m.index;
    lastCloserStart.set(name.toLowerCase(), start);
  }
  let out = '';
  let copied = 0;
  let at = 0;
  while (at <= head.length) {
    opener.lastIndex = at;
    const m = opener.exec(head);
    if (!m) break;
    const name = m[1].toLowerCase();
    const bodyStart = m.index + m[0].length;
    let found = null;
    if (bodyStart <= lastCloserStart.get(name)) {
      const closer = closerFor(name);
      closer.lastIndex = bodyStart;
      found = closer.exec(head);
    }
    if (!found) {
      at = m.index + 1; // no closer left for this opener; try the next one
      continue;
    }
    out += head.slice(copied, m.index) + replacement;
    copied = found.index + found[0].length;
    at = copied;
  }
  return out + head.slice(copied) + text.slice(limit);
}

/** Same result as `text.replace(/<name[\s\S]*?<\/name>/gi, replacement)`. */
function replaceBlock(text, name, replacement = ' ') {
  return replaceBlocks(text, [name], { replacement });
}

/** Same result as `text.replace(/[ \t]+\n/g, '\n')`, without re-scanning a long run of blanks. */
function trimBlanksBeforeNewlines(text) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length - 1; i++) {
    let end = lines[i].length;
    while (end > 0 && (lines[i].charCodeAt(end - 1) === 32 || lines[i].charCodeAt(end - 1) === 9)) end--;
    if (end !== lines[i].length) lines[i] = lines[i].slice(0, end);
  }
  return lines.join('\n');
}

module.exports = { replaceTags, replaceBlocks, replaceBlock, trimBlanksBeforeNewlines };
