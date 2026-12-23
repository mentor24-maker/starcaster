# CRM overhaul 1 of 7, slice A: what touches each contact list

Ticket SC-1139. Read-only. Nothing here changes data or code that runs.

Run it yourself: `npm run crm:inventory` (code map plus per-site people
counts from production), `-- --code-only` (code map only, no database),
`-- --local` (counts from this machine's database), `-- --project <id|slug>`
(one site). The code scan and the matching rule are `lib/crmContactsInventory.js`
and are tested in `scripts/builder/crmContactsInventory.test.js`.

## The two lists

| | CRM list | Older Contacts list |
|---|---|---|
| Tables | `crm_configs`, `crm_contacts`, `crm_forms`, `crm_form_submissions` | `contacts`, `segments`, `campaigns`, `campaign_events`, `contact_personas`, plus `social_contacts` |
| Server | `lib/crmContactsStore.js`, `crmFormsStore.js`, `crmFormSubmissionsStore.js`, `crmConfigStore.js`, `routes/crm.js`, `routes/bookingPublic.js` | `lib/ContactsStore.js`, `lib/store.js` (segments, campaigns), `routes/contacts.js`, `routes/socialContacts.js`, `routes/promoLeads.js` |
| Screens | `public/js/crm.js` (frozen), builder CRM modules (`components/builder/builder-crm-*`) | `public/js/contacts.js`, `segments.js`, `campaigns.js` (frozen), `components/campaigns/`, `components/dm-list/`, `components/substack-miner/` |
| Fed by | lead-capture forms, the booking calendar | imports, Substack and YouTube capture, Reddit, team invitations, promo leads |

Other code that reads the older list directly (not through its screens):
`lib/peopleStore.js`, `authPersonLink.js`, `devTeamStore.js`,
`teamInvitationsStore.js`, `messagingPostTagMeta.js`, `redditConversations.js`,
`youtubeConversationFinder.js`, `apiSettings.js`, `routes/builder.js`,
`routes/settings.js`.

## What already points at a CRM contact, by id

- `bookings.crm_contact_id` (`lib/bookingStore.js`)
- `crm_form_submissions.crm_contact_id`
- `activity_items.linked_crm_contact_id` (the Activity list)

Nothing in the older list points at a CRM contact, and nothing in the CRM list
points at the older list. `campaign_events.contact_id` and every segment rule
point at the older `contacts` table, so campaigns and segments cannot reach a
person who exists only in the CRM list.

## Things that matter for the merge slices

- `crm_contacts` is unique per CRM config on lower-cased e-mail; `contacts` was
  made unique per project on e-mail (`contacts_project_unique_email_migration.sql`).
  "Same person" in the report means the same e-mail inside one site, ignoring
  capitals and spaces. People with no e-mail cannot be matched at all and are
  shown in the report's "no address" columns, one per list.
- Two lists that hold people with no shared key mean a merge has to choose one
  record to survive and re-point everything that referenced the other by id.
- The three admin screens that read the older list are frozen JavaScript
  (`public/js/`), so any change that must reach them is a bug-fix-sized edit,
  and any new screen is React.
- Every one of these tables has row-level security on with no policies. The
  read-only database login therefore reads zero rows from them unless it has
  a read rule. The tool checks this first and prints CANNOT COUNT instead of 0.

The older list's address comes from the linked person (`people.email`) when the
row has a `person_id`, because the store writes `contacts.email = null` then.

## Live counts

Not in this file on purpose: this repository is public, and per-site counts
name client sites. The per-site table is the tool's output. It was run read-only
against production from an agent session during review and read every site;
`activity_items` did not exist in production yet (SC-1133's SQL was unapplied),
and the tool correctly printed CANNOT COUNT for it. Run it any time with
`npm run crm:inventory`.
