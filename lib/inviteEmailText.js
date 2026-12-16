'use strict';

/**
 * Names that someone typed (a contact's name, a project's name, an inviter's
 * name) go into invitation emails sent from the platform's own address, so
 * they must arrive as text, never as markup.
 */

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A subject line is plain text: no markup, no line breaks. */
function plainSubjectText(value) {
  return String(value == null ? '' : value)
    .replace(/[\r\n]+/g, ' ')
    .replace(/<[^>]*>/g, '')
    .trim();
}

module.exports = { escapeHtml, plainSubjectText };
