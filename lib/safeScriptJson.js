'use strict';

/**
 * JSON that is safe to paste inside an inline <script> block.
 *
 * JSON.stringify leaves `<`, `>` and `&` alone, so a value containing
 * `</script>` ends the block early and whatever follows is read as HTML. It
 * also leaves U+2028 / U+2029 alone, which older engines treat as line breaks
 * inside a string. Each is replaced with its \uXXXX escape, which means the
 * same thing to the JSON/JS parser. Use this wherever a value is written into
 * a script block.
 */
function safeScriptJson(value) {
  const json = JSON.stringify(value);
  if (json === undefined) return 'null';
  return json
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

module.exports = { safeScriptJson };
