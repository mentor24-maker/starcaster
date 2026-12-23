#!/usr/bin/env node
/**
 * `npm run crm:inventory` — CRM overhaul 1 of 7, slice A (SC-1139).
 *
 * Two contact systems exist side by side: the CRM's own list (`crm_contacts`,
 * fed by lead-capture forms and the booking calendar) and the older main
 * Contacts list (`contacts`, which owns segments and campaigns). Before any of
 * it is merged this answers, changing nothing:
 *   1. which files read or write each list (the code map), and
 *   2. per client site, how many people each list holds and how many of them
 *      are the SAME person (same e-mail address) in both.
 *
 *   npm run crm:inventory                     code map + production counts
 *   npm run crm:inventory -- --local          counts from this machine's database
 *   npm run crm:inventory -- --code-only      just the code map, no database
 *   npm run crm:inventory -- --project <id|slug>   one site only
 *
 * READ-ONLY. Production is read through PROD_DB_READONLY_URL with psql inside
 * the local Supabase container (the way scripts/context.mjs does). E-mail
 * addresses are used to count matches and are never printed.
 *
 * Exit: 0 everything was read, 2 CANNOT TELL (some table or site could not be
 * read — named in the output, never counted as zero). It never exits 1: it
 * judges no change of yours.
 */
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const inv = require('../lib/crmContactsInventory.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB_CONTAINER = 'supabase_db_starcaster';
const argv = process.argv.slice(2);
const LOCAL = argv.includes('--local');
const CODE_ONLY = argv.includes('--code-only');
const ONLY = argv.includes('--project') ? String(argv[argv.indexOf('--project') + 1] || '') : '';
if (argv.includes('--project') && (!ONLY || ONLY.startsWith('--'))) {
  console.error('--project needs a site id or slug. Leave it out to cover every site.');
  process.exit(2);
}

// Only tables the report actually counts: a table listed here that is blind
// forces exit 2 on an otherwise complete report.
const TABLES = ['app_projects', 'crm_contacts', 'crm_forms', 'crm_form_submissions',
  'contacts', 'people', 'contact_personas', 'social_contacts', 'bookings', 'activity_items'];

// ------------------------------------------------------------ the code map

function printCodeMap() {
  const scan = inv.scanSources(ROOT);
  const by = inv.groupByTouch(scan);
  const sideTitle = { crm: 'THE CRM LIST', legacy: 'THE OLDER CONTACTS LIST', link: 'ALREADY POINTS AT A CRM CONTACT' };
  console.log('=== CODE MAP: which files touch each contact table ===');
  for (const side of ['crm', 'legacy', 'link']) {
    console.log(`\n--- ${sideTitle[side]} ---`);
    for (const [name, def] of Object.entries(inv.TOUCHES)) {
      if (def.side !== side) continue;
      const files = by[name];
      console.log(`\n${name}  (${files.length} file${files.length === 1 ? '' : 's'})`);
      for (const f of files) console.log(`  ${f.layer.padEnd(40)} ${f.file}  (${f.lines} lines)`);
    }
  }
  const unique = new Set(scan.files.map((f) => f.file)).size;
  console.log(`\n${unique} distinct files touch at least one contact table.`);
  if (scan.unreadable.length) console.log(`COULD NOT READ (not counted): ${scan.unreadable.join(', ')}`);
  return scan.unreadable.length === 0;
}

// ------------------------------------------------------------ the database

function connection() {
  if (LOCAL) return { env: { PGUSER: 'postgres', PGDATABASE: 'postgres' } };
  const url = String(process.env.PROD_DB_READONLY_URL || '').trim();
  if (!url) return { error: 'PROD_DB_READONLY_URL is not set (it comes from the Doppler dev config; run this through npm run crm:inventory)' };
  try {
    const p = new URL(url);
    return { env: {
      PGHOST: p.hostname, PGPORT: p.port || '5432',
      PGUSER: decodeURIComponent(p.username), PGPASSWORD: decodeURIComponent(p.password),
      PGDATABASE: p.pathname.replace(/^\//, '') || 'postgres',
    } };
  } catch {
    return { error: 'PROD_DB_READONLY_URL is not a valid URL' };
  }
}

function psqlJson(conn, sql, vars = {}) {
  if (conn.error) return { error: conn.error };
  const args = ['exec', '-i'];
  for (const key of Object.keys(conn.env)) args.push('-e', key);
  args.push(DB_CONTAINER, 'psql', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1');
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`);
  args.push('-f', '-');
  try {
    const out = execFileSync('docker', args, {
      input: sql, encoding: 'utf8', env: { ...process.env, ...conn.env },
      stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000, maxBuffer: 1024 * 1024 * 64,
    });
    return { data: JSON.parse(out.trim() || 'null') };
  } catch (err) {
    const stderr = String(err?.stderr || '');
    const detail = (stderr.split('\n').find((l) => /ERROR|error|No such container|Cannot connect/.test(l))
      || stderr.split('\n').find((l) => l.trim()) || err?.message || String(err)).trim();
    if (/No such container|Cannot connect to the Docker daemon|ENOENT/.test(detail)) {
      return { error: `psql runs inside the local Supabase container (${DB_CONTAINER}), which is not running here: ${detail.slice(0, 200)}. Start it with: supabase start` };
    }
    return { error: detail.slice(0, 300) };
  }
}

const tableList = TABLES.map((t) => `'${t}'`).join(',');
const FACTS_SQL = `select coalesce(json_agg(json_build_object(
    'table', t.name,
    'exists', c.oid is not null,
    'rls', coalesce(c.relrowsecurity, false),
    'hasPolicy', exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.name and p.cmd in ('SELECT','ALL')
                          
                          and (p.roles @> array[current_user::name] or p.roles @> array['public'::name])),
    'bypass', coalesce((select rolbypassrls or rolsuper from pg_roles where rolname = current_user), false),
    'columns', (select coalesce(json_agg(column_name), '[]'::json) from information_schema.columns
                 where table_schema = 'public' and table_name = t.name))), '[]'::json)
  from unnest(array[${tableList}]) as t(name)
  left join pg_class c on c.relname = t.name and c.relnamespace = 'public'::regnamespace;`;

/** One query per project, built only from tables this login can really see. */
function projectSql(facts) {
  const ok = (t) => facts[t]?.countable && facts[t].columns.includes('project_id');
  const parts = [];
  for (const t of ['crm_forms', 'crm_form_submissions', 'contact_personas', 'social_contacts', 'bookings', 'activity_items']) {
    if (ok(t)) parts.push(`'${t}', (select count(*) from public.${t} where project_id::text = :'pid')`);
  }
  if (ok('crm_contacts')) parts.push(`'crm_emails', (select coalesce(json_agg(email), '[]'::json) from public.crm_contacts where project_id::text = :'pid')`);
  // The older list keeps the address on `people` when a row has a person_id
  // (lib/ContactsStore.js writes contacts.email = null then), so read both.
  // Without a readable `people` table the older side is blind, never undercounted.
  if (ok('contacts') && facts.contacts.columns.includes('email')) {
    if (!facts.contacts.columns.includes('person_id')) {
      parts.push(`'legacy_rows', (select coalesce(json_agg(json_build_object('email', c.email, 'person_email', null)), '[]'::json) from public.contacts c where c.project_id::text = :'pid')`);
    } else if (facts.people?.countable && facts.people.columns.includes('email')) {
      parts.push(`'legacy_rows', (select coalesce(json_agg(json_build_object('email', c.email, 'person_email', p.email)), '[]'::json) from public.contacts c left join public.people p on p.id = c.person_id where c.project_id::text = :'pid')`);
    }
  }
  if (ok('activity_items') && facts.activity_items.columns.includes('linked_crm_contact_id')) {
    parts.push(`'activity_linked_to_crm', (select count(*) from public.activity_items where project_id::text = :'pid' and linked_crm_contact_id is not null)`);
  }
  if (ok('bookings') && facts.bookings.columns.includes('crm_contact_id')) {
    parts.push(`'bookings_linked_to_crm', (select count(*) from public.bookings where project_id::text = :'pid' and crm_contact_id is not null)`);
  }
  return parts.length ? `select json_build_object(${parts.join(', ')});` : null;
}

function printCounts() {
  const conn = connection();
  console.log(`\n=== PEOPLE PER CLIENT SITE (${LOCAL ? 'this machine\'s database' : 'production, read-only'}) ===`);
  const f = psqlJson(conn, FACTS_SQL);
  if (f.error) { console.log(`CANNOT TELL: ${f.error}`); return false; }
  const facts = {};
  let clean = true;
  for (const row of f.data) {
    const v = inv.visibility(row);
    facts[row.table] = { ...row, ...v };
    if (!v.countable) { clean = false; console.log(`CANNOT COUNT ${row.table}: ${v.why}`); }
  }
  if (!facts.app_projects?.countable) { console.log('CANNOT TELL: the list of sites could not be read, so nothing can be split per site.'); return false; }
  if (facts.contacts?.countable && !facts.contacts.columns.includes('project_id')) {
    clean = false;
    console.log('CANNOT SPLIT contacts PER SITE: the older Contacts table has no project_id column here.');
  }

  const p = psqlJson(conn, `select coalesce(json_agg(json_build_object('id', id::text, 'slug', slug, 'name', name) order by name), '[]'::json) from public.app_projects;`);
  if (p.error) { console.log(`CANNOT TELL: ${p.error}`); return false; }
  const projects = p.data.filter((x) => !ONLY || x.id === ONLY || x.slug === ONLY);
  if (!projects.length) { console.log(`No site matches "${ONLY}".`); return false; }

  const sql = projectSql(facts);
  const cols = ['site', 'crm rows', 'crm people', 'crm no address', 'older rows', 'older people', 'older no address', 'same person in both', 'repeats in crm', 'repeats in older', 'forms', 'submissions', 'bookings', 'booking→crm', 'personas', 'social', 'activity', 'activity→crm'];
  const rows = [];
  const couldNot = [];
  for (const pr of projects) {
    if (!sql) { couldNot.push(`${pr.name} (no table could be counted)`); continue; }
    const r = psqlJson(conn, sql, { pid: pr.id });
    if (r.error) { couldNot.push(`${pr.name}: ${r.error}`); continue; }
    const d = r.data;
    // Each side is tallied on its own: a blind table makes only ITS columns '?'.
    const mc = d.crm_emails ? inv.matchPeople(d.crm_emails, []) : null;
    const legacyEmails = d.legacy_rows ? inv.legacyAddresses(d.legacy_rows) : null;
    const ml = legacyEmails ? inv.matchPeople([], legacyEmails) : null;
    const m = d.crm_emails && legacyEmails ? inv.matchPeople(d.crm_emails, legacyEmails) : null;
    const n = (v) => (v === undefined ? '?' : String(v));
    rows.push([pr.slug || pr.name,
      mc ? mc.crmRows : '?', mc ? mc.crmPeople : '?', mc ? mc.noAddressCrm : '?',
      ml ? ml.legacyRows : '?', ml ? ml.legacyPeople : '?', ml ? ml.noAddressLegacy : '?',
      m ? m.inBoth : '?', mc ? mc.repeatedInCrm : '?', ml ? ml.repeatedInLegacy : '?',
      n(d.crm_forms), n(d.crm_form_submissions), n(d.bookings), n(d.bookings_linked_to_crm),
      n(d.contact_personas), n(d.social_contacts), n(d.activity_items), n(d.activity_linked_to_crm)].map(String));
  }
  const width = cols.map((c, i) => Math.max(c.length, ...rows.map((r) => r[i].length)));
  const line = (r) => r.map((c, i) => c.padEnd(width[i])).join('  ');
  console.log(`\n${line(cols)}\n${line(width.map((w) => '-'.repeat(w)))}`);
  for (const r of rows) console.log(line(r));
  console.log('\n"Same person" = the same e-mail address, ignoring capitals and spaces, inside one site. "?" = that column could not be counted (see above). People with no usable e-mail address cannot be matched; they are counted in the "no address" columns, so rows = people + no address + the extra copies. \"Repeats\" counts ADDRESSES that sit on more than one row, not the extra rows (one address on three rows is one repeat). For the older list the address is read from the linked person when the row has one. Addresses are never printed.');
  if (couldNot.length) { clean = false; console.log(`\nCOULD NOT READ (not counted as empty): ${couldNot.join('; ')}`); }
  return clean && rows.length > 0;
}

const codeOk = printCodeMap();
const dataOk = CODE_ONLY ? true : printCounts();
process.exitCode = codeOk && dataOk ? 0 : 2;
