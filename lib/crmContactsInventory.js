'use strict';

/**
 * CRM overhaul 1 of 7, slice A: who reads which contact list, and how many
 * people sit in each, per client site. READ-ONLY, changes nothing (SC-1139).
 *
 * StarCaster has two separate contact systems (the CRM's own `crm_contacts`
 * and the older `contacts` list that owns segments and campaigns). Before any
 * of them is merged, the first question is "what touches each, and how many
 * people would a merge actually combine?". This file is the pure half: the
 * code scan, the "can this table be counted at all?" check, and the
 * duplicate-matching rule. scripts/crm_contacts_inventory.mjs does the
 * reading and printing.
 *
 * TWO SAFEGUARDS, both from incidents in this repo:
 *  - A table is only counted if the database login can really SEE it. Every
 *    table has row-level security on with no policies, so the read-only login
 *    sees zero rows and no error, and "0 contacts" would be printed for every
 *    site (docs/DOCTRINE.md section 3.11; the Context command had the same
 *    trap). A table the login cannot see is reported CANNOT TELL, never 0.
 *  - A person is matched by lower-cased, trimmed e-mail address, and the
 *    report says that is what "same person" meant here. Per project only:
 *    uniqueness is per project, never global (API conventions).
 */

const fs = require('fs');
const path = require('path');

/** What a source file can mention, and the pattern that proves it does. */
const TOUCHES = Object.freeze({
  // The CRM's own list.
  crm_contacts:         { side: 'crm',    pattern: /\bcrm_contacts\b|\bcrmContactsStore\b/ },
  crm_forms:            { side: 'crm',    pattern: /\bcrm_forms\b|\bcrmFormsStore\b/ },
  crm_form_submissions: { side: 'crm',    pattern: /\bcrm_form_submissions\b|\bcrmFormSubmissionsStore\b/ },
  crm_contact_notes:    { side: 'crm',    pattern: /\bcrm_contact_notes\b|\bcrmContactNotesStore\b/ },
  crm_configs:          { side: 'crm',    pattern: /\bcrm_configs\b|\bcrmConfigStore\b/ },
  // Screens reach the lists by web address, not by table name.
  'api:/api/crm':       { side: 'crm',    pattern: /['"`]\/api\/crm\// },
  // The older main Contacts list and what hangs off it.
  contacts:             { side: 'legacy', pattern: /\bContactsStore\b|SUPABASE_CONTACTS_TABLE|CONTACTS_TABLE\s*=\s*['"]contacts['"]|['"]contacts['"]\s*,\s*table|\/rest\/v1\/contacts\b/ },
  segments:             { side: 'legacy', pattern: /SUPABASE_SEGMENTS_TABLE|\/rest\/v1\/segments\b|\bSegmentsStore\b|\bsegmentsStore\b|['"`]\/api\/segments\b/ },
  campaigns:            { side: 'legacy', pattern: /SUPABASE_CAMPAIGNS_TABLE|\/rest\/v1\/campaigns\b|\bCampaignsStore\b|\bcampaignsStore\b|['"`]\/api\/campaigns\b/ },
  campaign_events:      { side: 'legacy', pattern: /\bcampaign_events\b/ },
  contact_personas:     { side: 'legacy', pattern: /\bcontact_personas\b|\bcontactPersonasStore\b/ },
  social_contacts:      { side: 'legacy', pattern: /\bsocial_contacts\b|\bsocialContactsStore\b/ },
  'api:/api/contacts':  { side: 'legacy', pattern: /['"`]\/api\/(contacts|segments|campaigns|social-contacts)\b/ },
  // Things that already point at a contact.
  bookings:             { side: 'link',   pattern: /\bbookingStore\b|\bbooking_calendars\b|\bbookingsTable\b|\bbookings\b.*\bcrm_contact_id\b/ },
  activity_items:       { side: 'link',   pattern: /\bactivityItemsStore\b|\blinked_crm_contact_id\b|\blinked_social_contact_id\b/ },
});

const SCAN_DIRS = Object.freeze(['lib', 'routes', 'public/js', 'components', 'lib/builder-client', 'api']);
const SCAN_EXT = /\.(js|mjs|cjs|ts|tsx|jsx)$/;
// Generated or vendored: not a place a person edits, so not a reader to count.
const SKIP = /^lib\/crmContactsInventory\.js$|(^|\/)(node_modules|dist|\.next)(\/|$)|richtext-vendor|builder-bundle|\.test\.|\.d\.ts$|^lib\/builder\/(template|email-template|template-frame|email-render|document)\.js$|^lib\/site-import\/dist\//;

function layerOf(rel) {
  if (rel.startsWith('public/js/')) return 'admin screen (older, frozen JavaScript)';
  if (rel.startsWith('components/') || rel.startsWith('lib/builder-client/')) return 'admin screen (React)';
  if (rel.startsWith('routes/') || rel.startsWith('api/')) return 'server route';
  return 'server library';
}

function listFiles(root) {
  const seen = new Set();
  const out = [];
  const walk = (dirRel) => {
    let entries;
    try { entries = fs.readdirSync(path.join(root, dirRel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const rel = path.posix.join(dirRel, e.name);
      if (SKIP.test(rel)) continue;
      if (e.isDirectory()) { walk(rel); continue; }
      if (!SCAN_EXT.test(e.name) || seen.has(rel)) continue;
      seen.add(rel);
      out.push(rel);
    }
  };
  for (const d of SCAN_DIRS) walk(d);
  return out.sort();
}

/**
 * Which files mention which contact tables or stores. Returns
 * { files: [{ file, layer, touches: [name...], lines }], unreadable: [file...] }.
 * A file that could not be read is named, never skipped quietly.
 */
function scanSources(root) {
  const files = [];
  const unreadable = [];
  for (const rel of listFiles(root)) {
    let text;
    try { text = fs.readFileSync(path.join(root, rel), 'utf8'); } catch { unreadable.push(rel); continue; }
    const touches = Object.keys(TOUCHES).filter((name) => TOUCHES[name].pattern.test(text));
    if (!touches.length) continue;
    files.push({ file: rel, layer: layerOf(rel), touches, lines: text.split('\n').length });
  }
  return { files, unreadable };
}

/** Group the scan by what each file touches, for the report. */
function groupByTouch(scan) {
  const out = {};
  for (const name of Object.keys(TOUCHES)) out[name] = [];
  for (const f of scan.files) for (const t of f.touches) out[t].push(f);
  return out;
}

/**
 * Can this login really see this table? `facts` is one row from the
 * database: { exists, rls, hasPolicy, bypass }. `hasPolicy` means a policy that lets this login SELECT (command SELECT or ALL); an INSERT-only policy does not count. Returns
 * { countable: boolean, why }. Row-level security on, no policy for this
 * login and no bypass means every count would be 0 for the wrong reason.
 */
function visibility(facts) {
  if (!facts || facts.exists !== true) {
    return { countable: false, why: 'the table does not exist in this database' };
  }
  if (facts.rls && !facts.hasPolicy && !facts.bypass) {
    return { countable: false, why: 'row-level security is on and this login has no read rule, so it would see zero rows and no error' };
  }
  return { countable: true, why: '' };
}

/** The one definition of "same person" in this report. */
function normaliseEmail(value) {
  const e = String(value == null ? '' : value).trim().toLowerCase();
  return e.includes('@') ? e : '';
}

/**
 * Per-project people counts from two lists of addresses. Pure, so it can be
 * tested; the script gives it the lists, or (for large projects) counts done
 * in SQL by the same rule.
 *   crmEmails / legacyEmails: arrays of raw address strings (may be repeated)
 * Returns { crmRows, legacyRows, crmPeople, legacyPeople, inBoth,
 *           repeatedInCrm, repeatedInLegacy, noAddressCrm, noAddressLegacy }
 */
function matchPeople(crmEmails, legacyEmails) {
  const tally = (list) => {
    const seen = new Map();
    let none = 0;
    for (const raw of list) {
      const e = normaliseEmail(raw);
      if (!e) { none += 1; continue; }
      seen.set(e, (seen.get(e) || 0) + 1);
    }
    return { seen, none };
  };
  const crm = tally(crmEmails);
  const legacy = tally(legacyEmails);
  let inBoth = 0;
  for (const e of crm.seen.keys()) if (legacy.seen.has(e)) inBoth += 1;
  const repeated = (m) => [...m.values()].filter((n) => n > 1).length;
  return {
    crmRows: crmEmails.length,
    legacyRows: legacyEmails.length,
    crmPeople: crm.seen.size,
    legacyPeople: legacy.seen.size,
    inBoth,
    repeatedInCrm: repeated(crm.seen),
    repeatedInLegacy: repeated(legacy.seen),
    noAddressCrm: crm.none,
    noAddressLegacy: legacy.none,
  };
}

/**
 * The older Contacts list stores the address on the linked `people` row and
 * writes contacts.email = null when a row has a person_id
 * (emailForMembershipContactRow in lib/ContactsStore.js). So the address of an
 * older contact is the person's, falling back to the row's own.
 *   rows: [{ email, person_email }]  ->  array of raw addresses, one per row
 */
function legacyAddresses(rows) {
  return rows.map((r) => (normaliseEmail(r && r.person_email) ? r.person_email : (r ? r.email : null)));
}

module.exports = { legacyAddresses, TOUCHES, scanSources, groupByTouch, visibility, normaliseEmail, matchPeople, layerOf };
