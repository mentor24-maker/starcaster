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
  // A name whose opener has no closer left is dropped for good: every opener after
  // it ends at or after this one's end, so none of them can find a closer either.
  // Without this, `<script ` repeated 100,000 times with one `>` at the end scanned
  // to that `>` from every one of them.
  let alive = names.slice();
  const openerFor = () => new RegExp(`<(${alive.join('|')})${opening}`, 'gi');
  let opener = openerFor();
  let out = '';
  let copied = 0;
  let at = 0;
  while (alive.length && at <= head.length) {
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
      alive = alive.filter((n) => n.toLowerCase() !== name);
      opener = openerFor();
      at = m.index + 1;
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

/**
 * Same result as `text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')`. Nothing after
 * the last `]]>` can be part of a match, and every opener before it has a closer,
 * so the ordinary pattern runs on that part only.
 */
function unwrapCdata(text) {
  const at = text.lastIndexOf(']]>');
  if (at < 0) return text;
  const end = at + 3;
  return text.slice(0, end).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1') + text.slice(end);
}

/**
 * Each match of `opener` + lazy body + closer, in order, as
 * `{ index, end, bodyStart, bodyEnd, key }`: what `/opener[\s\S]*?closer/gi`
 * finds, without the rescanning. Patterns are given as source strings.
 *
 * - `candidate`: finds where an opener might start; its group 1, lowercased, is
 *   the `key` (a tag name when the closer depends on it, as in `<\/\1>`).
 * - `opener`: the whole opener, tried at each candidate.
 * - `closer(key)`: the closer's source.
 * - `exactEnd`: true when the opener can end only one way (a `[^>]*>` tag), so a
 *   later opener never ends before an earlier one.
 *
 * Two facts make it linear. (1) When an opener fails at one candidate, every
 * other candidate before the next `>` fails too, because the failed attempt
 * could reach anything they could. (2) When no closer is left after an opener,
 * none is left after any later opener of that key.
 */
function* lazySpans(text, { candidate, opener, closer, exactEnd = false }) {
  const candidates = new RegExp(candidate, 'gi');
  const open = new RegExp(opener, 'iy');
  const lastCloserStart = new Map();
  const lastStartFor = (key) => {
    if (!lastCloserStart.has(key)) {
      const re = new RegExp(closer(key), 'gi');
      let start = -1;
      let m;
      while ((m = re.exec(text)) !== null) start = m.index;
      lastCloserStart.set(key, start);
    }
    return lastCloserStart.get(key);
  };
  const dead = new Set();
  // Where the ordinary pattern failed at an opener of a key: every later opener of that key
  // that starts before this position fails too (see below), so the scan steps past them.
  const failedUntil = new Map();
  // The nearest `>` at or after a position (the end of the text when none), remembered
  // because the answer only moves forward as the scan does.
  let gtAt = -1;
  const nearestGt = (from) => {
    if (gtAt < from) {
      gtAt = text.indexOf('>', from);
      if (gtAt < 0) gtAt = text.length;
    }
    return gtAt;
  };
  let at = 0;
  while (at <= text.length) {
    candidates.lastIndex = at;
    const c = candidates.exec(text);
    if (!c) return;
    const key = (c[1] || '').toLowerCase();
    const index = c.index;
    if (dead.has(key) || index > lastStartFor(key) || index < (failedUntil.get(key) || 0)) {
      at = index + 1;
      continue;
    }
    open.lastIndex = index;
    const o = open.exec(text);
    if (!o) {
      const gt = text.indexOf('>', index);
      if (gt < 0) return;
      at = gt + 1;
      continue;
    }
    const bodyStart = index + o[0].length;
    if (exactEnd && bodyStart > lastStartFor(key)) {
      dead.add(key);
      at = index + 1;
      continue;
    }
    const closing = new RegExp(closer(key), 'gi');
    closing.lastIndex = bodyStart;
    let m = closing.exec(text);
    if (!m && !exactEnd) {
      // The opener can end in more than one place, and the ordinary pattern backs up to a
      // shorter one when the longest has nothing to close it. Every opener ends in a `>`,
      // so when even the nearest `>` is past the last closer, no end can work for this
      // opener or any later one (the nearest `>` only moves forward): drop the key.
      if (nearestGt(index) + 1 > lastStartFor(key)) {
        dead.add(key);
        at = index + 1;
        continue;
      }
      // Otherwise let the ordinary pattern try each end, from this one place only. A span found
      // this way has no single body start (the opener's end is whichever one worked).
      const whole = new RegExp(`${opener}[\\s\\S]*?(${closer(key)})`, 'iyd');
      whole.lastIndex = index;
      const w = whole.exec(text);
      if (w) {
        const end = w.index + w[0].length;
        yield { index, end, bodyStart: undefined, bodyEnd: w.indices[w.length - 1][0], key };
        at = end;
        continue;
      }
      // Nothing worked from here. An opener of the same key that starts before the nearest `>`
      // is inside this one's `[^>]*` reach, so anything it could match this one could have
      // matched too: it fails as well, and is stepped over rather than tried.
      failedUntil.set(key, nearestGt(index));
    }
    if (!m) {
      at = index + 1;
      continue;
    }
    const end = m.index + m[0].length;
    yield { index, end, bodyStart, bodyEnd: m.index, key };
    at = end;
  }
}

/** `text.replace(/opener[\s\S]*?closer/gi, replacement)` through `lazySpans`. */
function replaceSpans(text, spec, replacement = '') {
  let out = '';
  let copied = 0;
  for (const span of lazySpans(text, spec)) {
    out += text.slice(copied, span.index) + replacement;
    copied = span.end;
  }
  return copied === 0 && out === '' ? text : out + text.slice(copied);
}

/**
 * `text.replace(pattern, replacement)` for a pattern that sits inside one tag
 * and has no closer (`<img ... src="...">`). When it fails at one `<img`, it
 * fails at every other one before the next `>`, so the scan jumps past that `>`.
 */
function replaceTagPattern(text, { candidate, pattern, replacement = '' }) {
  const candidates = new RegExp(candidate, 'gi');
  const whole = new RegExp(pattern, 'iy');
  let out = '';
  let copied = 0;
  let at = 0;
  while (at <= text.length) {
    candidates.lastIndex = at;
    const c = candidates.exec(text);
    if (!c) break;
    // The pattern ends in a `>`, so with none left it cannot match here or anywhere after.
    // (Without this, an `<img` whose quotes all fail tried every `src="` in turn to the end.)
    if (text.indexOf('>', c.index) < 0) break;
    whole.lastIndex = c.index;
    const m = whole.exec(text);
    if (m) {
      out += text.slice(copied, c.index) + replacement;
      copied = c.index + m[0].length;
      at = copied;
      continue;
    }
    const gt = text.indexOf('>', c.index);
    if (gt < 0) break;
    at = gt + 1;
  }
  return out + text.slice(copied);
}

module.exports = { replaceTags, replaceBlocks, replaceBlock, trimBlanksBeforeNewlines, unwrapCdata, lazySpans, replaceSpans, replaceTagPattern };
