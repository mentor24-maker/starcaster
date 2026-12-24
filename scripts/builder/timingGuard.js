'use strict';

/**
 * Timing guard (SC-1160): runs a text-processing function on large, hostile
 * inputs and fails when a run goes over a limit.
 *
 * Why it exists: the first review of SC-1149 found that a page with 230,000
 * footnote markers took 28.2 seconds to read and froze the server. Nothing but
 * a reviewer trying it by hand caught that. A function that is fine on every
 * ordinary page can still be quadratic on one odd page, and a pure function on
 * the server cannot be interrupted, so the only defence is to feed it the odd
 * page in a test.
 *
 * How the limit was chosen: the healthy reader takes about 0.36 s on the
 * footnote page and the broken one 28.2 s. The Mini has run this suite at
 * load 20, where a test that passes alone can run several times slower, so the
 * limit sits well above healthy-under-load and far below broken. Several
 * seconds per input is plenty. Do not tighten it to "about a second": that is
 * a test that fails by chance and blocks unrelated pull requests.
 *
 * A synchronous function cannot be stopped mid-run, so a function that is
 * slow enough is measured after it finishes. Keep each input size modest
 * enough that a broken function ends in under a minute.
 */

const assert = require('node:assert/strict');

/** Seconds a single run may take. See the note above before changing it. */
const LIMIT_MS = 5000;

/** The standard hostile HTML inputs. Each `build(n)` makes a string; `size` is the default n. */
const HOSTILE_HTML = [
  { name: 'footnote markers (<sup>[1]</sup> after a word)', size: 230000, build: (n) => 'ab<sup>[1]</sup> '.repeat(n) },
  { name: 'footnote markers without brackets', size: 230000, build: (n) => 'ab<sup>1</sup> '.repeat(n) },
  { name: 'unclosed tags', size: 200000, build: (n) => '<div '.repeat(n) },
  { name: 'unclosed quote inside a tag', size: 200000, build: (n) => `<a href="${'x '.repeat(n)}` },
  { name: 'many unclosed quoted tags', size: 100000, build: (n) => '<a href="x '.repeat(n) },
  { name: 'unclosed <script> openers', size: 100000, build: (n) => '<script>var a=1;'.repeat(n) },
  { name: 'comment openers never closed', size: 200000, build: (n) => '<!-- x '.repeat(n) },
  { name: 'comment flood', size: 200000, build: (n) => '<!-- c -->w'.repeat(n) },
  { name: 'entity flood', size: 200000, build: (n) => '&amp;&eacute;&#x41;&#66;&bogus;'.repeat(n) },
  { name: 'entity openers never closed', size: 300000, build: (n) => '&'.repeat(n) },
  { name: 'long runs of spaces', size: 2000000, build: (n) => `a${' '.repeat(n)}b` },
  { name: 'alternating spaces and newlines', size: 500000, build: (n) => ' \n'.repeat(n) },
];

/** Runs `fn` on `text`; returns the milliseconds it took. A throw from `fn` is a failure of its own and is not swallowed. */
function timeOnce(fn, text) {
  const started = process.hrtime.bigint();
  fn(text);
  return Number(process.hrtime.bigint() - started) / 1e6;
}

/**
 * Fails, naming the function, the input and the seconds taken, when `fn` takes
 * longer than `limitMs` on any input. Returns the times it measured.
 *
 * @param {(text: string) => unknown} fn the function under test
 * @param {{ name: string, inputs?: Array<{name: string, size: number, build: (n: number) => string}>, limitMs?: number }} options
 */
function assertFastOnHostileInput(fn, { name, inputs = HOSTILE_HTML, limitMs = LIMIT_MS }) {
  const times = [];
  for (const input of inputs) {
    const text = input.build(input.size);
    const ms = timeOnce(fn, text);
    times.push({ input: input.name, ms });
    assert.ok(
      ms <= limitMs,
      `${name} took ${(ms / 1000).toFixed(2)} s on "${input.name}" (${input.size.toLocaleString('en-US')} repeats, ${text.length.toLocaleString('en-US')} characters); the limit is ${(limitMs / 1000).toFixed(2)} s`,
    );
  }
  return times;
}

module.exports = { assertFastOnHostileInput, timeOnce, HOSTILE_HTML, LIMIT_MS };
