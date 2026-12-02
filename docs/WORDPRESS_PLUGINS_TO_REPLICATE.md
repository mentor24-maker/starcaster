# WordPress plugins worth turning into StarCaster modules

Written 2026-12-01 for ticket SC-951, as a guide for choosing which modules to
build next. Nothing here is a commitment and nothing here is built yet. Every
row is a *capability* to build our own way, never a plugin's code, name or look
to copy.

## How the ranking was done

1. **Popularity.** The install figure is wordpress.org's own "active
   installations" count for that plugin, read from the plugin directory on
   2026-12-01. wordpress.org rounds it down to a floor, so "1,000,000+" means
   "at least a million sites". The starting pool was the 300 most-installed
   plugins in the directory, plus a handful of well-known single-purpose
   plugins looked up by name.
2. **Usefulness on a client site.** Our clients are small businesses and
   clubs: a tennis centre, a coach's personal site, a local service company.
   A plugin ranks higher when one of those sites would plausibly use it this
   year.
3. **Does it fit as a page module at all?** A module is something placed on a
   page that a visitor sees or uses. A plugin that only works behind the scenes
   (speed, backups, email delivery) cannot be a module, so it was cut — see
   "Left out, and why" below.
4. **Do we already have it?** Plugins StarCaster already covers well were cut
   too. Where we have something close but are missing the thing the plugin is
   famous for, the row stays and the last column names the gap.

Popularity breaks ties, but it does not decide the order on its own. A
plugin with fewer installs ranks above a bigger one when more of our clients
would use it. Rows 8 and 20 are examples: the single-purpose plugins are small,
but the same feature ships inside "add-on packs" for Elementor (a popular page
builder for WordPress) that sit on over a million sites each.

## The list

"Closest StarCaster module" names a module type from `BUILDER_MODULE_TYPES`
in `lib/builder-client/builder-template.ts`, or says "nothing yet".

| # | Plugin | What it does | How popular (wordpress.org, read 2026-12-01) | Why it ranks here | Closest StarCaster module |
|---|---|---|---|---|---|
| 1 | WooCommerce | Turns a site into an online shop: product pages, a shopping cart, checkout and card payments. | 7,000,000+ | Selling things is the most common thing a small-business site wants after "tell people about us", and it is the plugin most WordPress shops run on. | `merch`. It shows product cards that link elsewhere; there is no cart, checkout, payment or stock count. |
| 2 | WPForms Lite | A drag-and-drop form builder for any kind of form. | 5,000,000+ | Forms are on nearly every client site. We already have plain contact and lead forms, so this row is about the gap. | `crm-form`. Missing what WPForms is known for: questions that appear depending on an earlier answer, forms split over several steps, file uploads and payment fields. |
| 3 | NextGEN Gallery | Photo galleries in a grid or albums, where clicking a photo opens it full-screen and lets you step through the rest. | 300,000+ | Clubs and coaches live on photos of events and players. Galleries also ship in every Elementor add-on pack, so real demand is far above this one plugin's number. | `carousel` shows photos one at a time. There is no grid, no albums and no click-to-enlarge view. |
| 4 | Widgets for Google Reviews | Shows a business's Google reviews and star rating on its own site. | 1,000,000+ | Reviews are the strongest trust signal a local business has, and they update themselves once connected. | `quote` (its Testimonial preset), which is typed in by hand and never updates. |
| 5 | Smash Balloon Social Photo Feed | Shows a live grid of a business's latest Instagram posts. | 1,000,000+ | Keeps a page fresh with no work from the client, and most of our clients post on Instagram more than they update their site. | `social`, which only links to the profile and shows no posts. |
| 6 | OptinMonster | Pop-up boxes: a signup offer, a sale notice or an announcement that appears over the page at a chosen moment. | 1,000,000+ | The usual way sites grow an email list or announce something time-sensitive. Popup Maker (600,000+) does the same job. | nothing yet |
| 7 | Joinchat | A floating button in the corner that opens a WhatsApp chat with the business. | 700,000+ | A cheap, direct way for a visitor to reach a small business from a phone. Call Now Button (200,000+) is the same idea for a phone call, and one module could do both. | nothing yet. `bug-report` already shows a floating corner icon, so the placement is a solved problem. |
| 8 | Easy Accordion | Questions and answers where each answer opens when you click its question, usually for an FAQ. | 70,000+ alone; shipped inside Essential Addons for Elementor (1,000,000+) and similar packs | Almost every service business has an FAQ, and an accordion keeps a long one readable. Small as a single plugin, everywhere as part of the packs. | nothing yet |
| 9 | WP Go Maps | An interactive map showing one or more locations, with directions. | 300,000+ | "Where are you?" is one of the first questions a local visitor has. | `code`, by pasting a map provider's embed snippet by hand. There is no map module with its own settings. |
| 10 | Complianz | The cookie notice that asks visitors' permission before tracking them, as European and California privacy rules require. | 1,000,000+ | Becomes required the moment a site runs analytics or ads for visitors from those places. It is a banner on every page rather than a page section, so it is lower than its popularity alone suggests. | nothing yet |
| 11 | MC4WP: Mailchimp for WordPress | A signup form that adds the visitor straight to the business's Mailchimp email list. | 1,000,000+ | Many clients already keep their list in an outside email service. Our signup only feeds our own list. | `blog-newsletter-subscribe`, which does not connect to Mailchimp or any other outside email service. |
| 12 | TablePress | Tables that visitors can sort by clicking a column, search, and page through. | 600,000+ | Schedules, results, price lists and rosters are tables, and a long one is unusable without sorting and search. | `table`, which shows the data but does not let visitors sort, search or page through it. |
| 13 | GiveWP | A donation form, with a goal bar showing how much has been raised. | 100,000+ | Clubs, charities and youth programmes raise money. A small number of sites, but for those sites it is the most important page. | nothing yet |
| 14 | Polylang | Makes a site available in more than one language, with a switcher for the visitor. | 900,000+ | Matters a great deal for clients serving more than one language community, such as Spanish speakers in Florida. A module can only be the language switcher, though. Translating the pages themselves is a much bigger platform job, which is why it is not higher. GTranslate (900,000+) does machine translation instead. | nothing yet |
| 15 | Ultimate Member | Member sign-up, member profiles, and pages only signed-in members can see. | 200,000+ | Clubs want a members' area. We already have sign-in, so this row is about what comes after it. | `player-portal`. It signs people in and registers them, but has no public member profiles, member directory or members-only pages. |
| 16 | PDF Embedder | Shows a PDF inside the page instead of forcing a download. | 300,000+ | Clubs and businesses publish schedules, menus, waivers and newsletters as PDFs. Small to build. | nothing yet |
| 17 | Strong Testimonials | Lets customers submit a testimonial on the site, then shows approved ones as a list or rotating slider. | 80,000+ | Complements row 4 for businesses whose praise is not on Google. The collecting part is what we lack. | `quote`, which shows one testimonial typed in by hand and has no way for customers to submit one. |
| 18 | Tutor LMS | Online courses: lessons in order, quizzes and progress tracking. | 90,000+ | Coaches and trainers increasingly sell lessons online. Fewer sites need it, and it is a large build. | nothing yet |
| 19 | bbPress | A discussion forum where members start topics and reply. | 100,000+ | Gives a club's members a place to talk on its own site. Fewer clubs use forums than social media, so it ranks low. | nothing yet |
| 20 | HurryTimer | A countdown clock to a date, such as an event, a registration deadline or the end of a sale. | 20,000+ alone; shipped inside Essential Addons for Elementor (1,000,000+) and similar packs | Small and useful for events and sign-up deadlines. Cheap to build, so it is a good first module even though it ranks last. | nothing yet |

## Left out, and why

**Not something a page module can stand in for.** These run behind the scenes
or across the whole site, so there is nothing for a visitor to see on a page.

- **Security:** Wordfence (5,000,000+), Really Simple Security (3,000,000+),
  Limit Login Attempts Reloaded, All-In-One Security, Sucuri, WPS Hide Login.
- **Caching and speed:** LiteSpeed Cache (7,000,000+), WP Super Cache, WP
  Fastest Cache, W3 Total Cache, Autoptimize, WP-Optimize.
- **Backups and moving a site:** All-in-One WP Migration (5,000,000+),
  UpdraftPlus (4,000,000+), Duplicator, WPvivid.
- **Database tools:** Better Search Replace, WP-Optimize's database cleanup,
  WP Migrate.
- **The WordPress editor itself:** Classic Editor (8,000,000+), Gutenberg,
  Classic Widgets, Advanced Editor Tools, Disable Gutenberg. The Builder is our
  editor.
- **Page builders and their template kits:** Elementor (10,000,000+),
  Starter Templates, Kadence Blocks, Spectra and the like. These are the same
  kind of thing as the Builder, not something to place inside it. Their add-on
  packs are where rows 3, 8 and 20 come from.
- **Also not a page section, though not in the four groups the brief named:**
  search-engine settings (Yoast SEO, Rank Math, All in One SEO), email delivery
  (WP Mail SMTP, FluentSMTP), traffic analytics (Site Kit by Google,
  MonsterInsights), spam filtering (Akismet), redirects, image compression,
  and admin-screen tools (Duplicate Post, Code Snippets, Custom Post Type UI,
  Advanced Custom Fields). Some of these are worth having as StarCaster
  *features*, but none of them is a module.

**Already covered well by a StarCaster module:**

- Contact Form 7 (10,000,000+): plain contact forms are `contact-form` and
  `crm-form`. The gap that remains is row 2.
- Smart Slider 3 (800,000+) and MetaSlider (500,000+): `carousel`.
- Easy Table of Contents (600,000+): `table-of-contents` and `blog-toc`.
- Breadcrumb NavXT (700,000+): `breadcrumb`.
- The Events Calendar (600,000+): `event-calendar` and `event-detail`.
- Amelia booking (90,000+): `booking-calendar`.
- Max Mega Menu (300,000+): `navigation` already has a mega-menu style.
- AddToAny Share Buttons (300,000+): `social-share`.

**Just missed the cut:** WP Job Manager (70,000+, job listings) and WP Store
Locator (40,000+, a "find the nearest branch" map). Both are real, but few of
our clients have job openings or more than one location.
