#!/usr/bin/env node
/**
 * Seed the LOCAL database with a project whose content is deliberately
 * hostile to layout, so the screen checks exercise something.
 *
 * WHY THE DATA IS UGLY ON PURPOSE
 * Every layout bug found on 2026-08-09/10 needed real content to appear.
 * An empty table fits any viewport, so a check run against an empty local
 * database reports a confident pass and means nothing — that happened, and
 * cost a rerun. The fixture therefore carries the shapes that actually
 * broke things: 100-character page titles, hyphen-monster slugs, accented
 * characters, and rows with fields left empty.
 *
 * The project is created through the same store the app uses, so the owner
 * membership is created too. Seeding rows into a project the signed-in user
 * is not a member of leaves every screen empty — also learned the hard way.
 *
 * SAFETY
 * Refuses to run unless SUPABASE_URL points at localhost. This writes rows;
 * it must never touch the cloud database.
 *
 * USAGE
 *   node scripts/ui/seed_fixture.mjs            # create or refresh
 *   node scripts/ui/seed_fixture.mjs --clean    # delete the fixture project's pages
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(path.join(ROOT, 'package.json'));

require('dotenv').config({ path: path.join(ROOT, '.env.local'), quiet: true });

const { sbQuery, tableConfig } = require(path.join(ROOT, 'lib/supabase.js'));
const { BUILDER_MODULE_TYPES, createEmptyModule } = require(path.join(ROOT, 'lib/builder/template.js'));
const projectsStore = require(path.join(ROOT, 'lib/projectsStore.js'));
const crmConfigStore = require(path.join(ROOT, 'lib/crmConfigStore.js'));
const crmFormsStore = require(path.join(ROOT, 'lib/crmFormsStore.js'));
const videoSessionsStore = require(path.join(ROOT, 'lib/videoSessionsStore.js'));
const videoSourcesStore = require(path.join(ROOT, 'lib/videoSourcesStore.js'));
const videoHandEditsStore = require(path.join(ROOT, 'lib/videoHandEditsStore.js'));
const videoTranscriptsStore = require(path.join(ROOT, 'lib/videoTranscriptsStore.js'));
const videoMomentsStore = require(path.join(ROOT, 'lib/videoMomentsStore.js'));
const videoAudioPairsStore = require(path.join(ROOT, 'lib/videoAudioPairsStore.js'));
const videoEditsStore = require(path.join(ROOT, 'lib/videoEditsStore.js'));
const youtubeOutreachStore = require(path.join(ROOT, 'lib/youtubeOutreachStore.js'));
const substackNotesStore = require(path.join(ROOT, 'lib/substackNotesStore.js'));
const substackMinerStore = require(path.join(ROOT, 'lib/substackMinerStore.js'));
const youtubeCreatorsStore = require(path.join(ROOT, 'lib/youtubeCreatorsStore.js'));
const redditWatchStore = require(path.join(ROOT, 'lib/redditWatchStore.js'));
const assetsStore = require(path.join(ROOT, 'lib/assetsStore.js'));
const bookingStore = require(path.join(ROOT, 'lib/bookingStore.js'));
const inboundEmailStore = require(path.join(ROOT, 'lib/inboundEmailStore.js'));
const substackContactCapture = require(path.join(ROOT, 'lib/acquire/SubstackContactCapture.js'));
const blogPostsStore = require(path.join(ROOT, 'lib/blogPostsStore.js'));
const youtubeOutreachCommentsStore = require(path.join(ROOT, 'lib/youtubeOutreachCommentsStore.js'));

const CLEAN = process.argv.includes('--clean');
const PROJECT_NAME = process.env.UI_HARNESS_PROJECT || 'UI Harness Fixture';
const OWNER_EMAIL = process.env.UI_HARNESS_EMAIL || 'mentor24@gmail.com';

const supabaseUrl = String(process.env.SUPABASE_URL || '');
if (!/localhost|127\.0\.0\.1/.test(supabaseUrl)) {
  console.error(
    `Refusing to seed: SUPABASE_URL is "${supabaseUrl || '(unset)'}", which is not local.\n` +
    'This script writes rows and must only ever touch the local stack. Run `npm run env:local` in this folder first.'
  );
  process.exit(1);
}

const must = (res, what) => {
  if (!res || res.ok === false) throw new Error(`${what}: ${res?.error || 'failed'}`);
  return res.data ?? res;
};

/**
 * The page `check_panels.mjs` measures. It has to be SEEDED, not hand-built:
 * until 2026-08-11 the lattice check ran against a page somebody had made by
 * hand in their own local database, so "does Heading obey W0?" could only be
 * answered on that one machine — and when Heading joined the lattice the
 * check reported a confident pass across six Table panels while measuring no
 * heading at all. A browser-checked rule with an unreproducible fixture is
 * the honour system with extra steps.
 *
 * BUILT FROM THE TYPE LIST, not hand-listed (2026-08-13). The lattice is
 * universal now, so the fixture must carry one module of EVERY type — and a
 * hand-maintained roster is the same failure one step later: add a module
 * type, forget the fixture, and the check passes on a panel it never saw.
 * `BUILDER_MODULE_TYPES` is the single source; a type cannot exist without
 * appearing here.
 *
 * TUNED[type] overrides the factory defaults where a module needs awkward
 * content to be worth measuring — the longest labels, a shadow turned on,
 * an offsets block. Everything else takes `createEmptyModule`.
 *
 * EVERY PANEL GETS CONTENT, not just the ones with an obvious list (added
 * 2026-08-22). Two things kept panels invisible to `check_panels`:
 *   1. an item manager with no items renders no fields, so the check found
 *      the group, measured nothing and passed — the exact hole that let the
 *      Feature Cards and Programs panels ship staggered in August; and
 *   2. a `visibleWhen` gate left at its default hides whole strips, so a
 *      green run is a green run over half a panel.
 * So the rule here is: seed the list, AND open the gate. Where a panel's
 * fields live behind a database row rather than a setting (the two CRM
 * panels), `ensureCrm` below creates the row and its id is threaded in.
 */
const LONG = 'Delray Beach Tennis Center — Junior High Performance Academy, Adult Clinics & Sunday Mixers';

/**
 * `ids` carries the database rows the fixture had to create before the page
 * could reference them: `{ crmConfigId, crmFormId, relatedPostId }`. A module whose panel
 * gates on one of these gets it from here rather than from a hard-coded
 * string, because the ids are generated per machine.
 */
const buildTuned = (ids) => ({
  // Navigation's "Dropdown" sub-section is where the axis-section lattice
  // broke when the menu joined it (its six fields started at x=0 while the
  // rest of Structure started at 125). Also the widest labels in the app:
  // "Horizontal Padding" and "Shadow Opacity".
  navigation: {
    name: 'Top Menu',
    settings: {
      navItems: JSON.stringify([
        { id: 'home', label: 'Home', href: '/' },
        { id: 'play', label: 'Play', href: '/play' },
        { id: 'book', label: 'Book a Court', href: '/book', parentId: 'play' },
        // One New tab row, so the Opens In column holds both choices (86bcxur55).
        { id: 'about', label: 'About', href: '/about', target: '_blank' },
      ]),
      navDirection: 'horizontal', navDropdownStyle: 'list', navLevels: '2',
      navItemSizing: 'auto', menuName: 'Main Menu', menuLocation: 'primary',
    },
  },
  // The card manager runs its own lattice (L6a) and is measured as a group
  // by check_panels. It ships EMPTY from createEmptyModule, so without cards
  // here the check finds the group, measures nothing and passes — which is
  // precisely what happened on 2026-08-12: a clean run was read as proof the
  // new card layout obeyed W0, and it had never been measured at all. Two
  // cards, with the longest labels the manager has, so the tracks are real.
  'feature-cards': {
    name: 'Feature Cards',
    settings: {
      iconType: 'image',
      // Plain text style, so Title Size (SC-1096) is on screen to be measured.
      imageFit: 'edge', textStyle: 'plain', titleSize: '23', titleColor: '#162536',
      cards: JSON.stringify([
        {
          eyebrow: 'Rates and reservations', background: '#fff6e5',
          id: 'card-1', title: 'Court Fees & Lesson Prices', body: 'Rates, resident and guest.',
          // newTab ticked (SC-908): the box only renders on a linked card,
          // and an unticked fixture never draws the ticked state.
          linkUrl: '/delray-beach-tennis-center-court-fees', linkLabel: 'See Prices', newTab: 'true',
          imageUrl: '/images/courts.jpg', imageAlt: 'Clay courts at sunrise',
          icon: '★', iconImageUrl: '/images/icon-racquet.svg',
        },
        {
          id: 'card-2', title: 'Junior Tennis Programs', body: 'Camps and lessons.',
          linkUrl: '/juniors', linkLabel: 'Learn More',
          imageUrl: '/images/juniors.jpg', imageAlt: 'Junior players gathered at the net',
          icon: '●', iconImageUrl: '/images/icon-ball.svg',
        },
      ]),
    },
  },
  // The platform list joined the manager family on 2026-08-15, and it is the
  // third module to need real rows here for the same reason: an empty list
  // renders no fields, so its lattice would be measured across nothing at all.
  // Two platforms, one of them missing its icon and its link, so the "Choose
  // From Gallery" button (the widest control in the grid) is on screen and the
  // tracks are measured against it.
  social: {
    name: 'Social',
    settings: {
      socialIconSize: '44',
      socialGap: '14',
      socialShowLabels: 'true',
      socialItems: JSON.stringify([
        {
          id: 'facebook', label: 'Facebook', href: 'https://facebook.com/delraytennis',
          iconUrl: '/images/icon-facebook.svg', backgroundColor: '#1877f2',
        },
        {
          id: 'instagram', label: 'Instagram', href: '', iconUrl: '', backgroundColor: '#c13584',
        },
      ]),
    },
  },
  // Same lesson as feature-cards, learned again on 2026-08-13: the Programs
  // manager shipped with a staggered, overlapping panel while `check:panels`
  // reported clean, because an empty module renders no fields and a group
  // with no pairs measured nothing. Two programs, carrying the longest
  // labels the manager has and both repeating grids populated, so the tracks
  // are real. `check_panels` now FAILS on an empty manager rather than
  // passing it, so this seed cannot quietly rot either.
  'program-list': {
    name: 'Programs',
    settings: {
      reservePhone: '(561) 243-7360',
      policyNote: 'All programs carry a 24-hour cancellation policy.',
      programs: JSON.stringify([
        {
          id: 'program-1', title: 'Back to Basics',
          subtitle: 'Drills and intermediate king of the court',
          levelBadge: '3.0 - 3.5 Players',
          sessions: [
            { id: 's1', day: 'Tuesday', startTime: '7:00 PM', endTime: '8:30 PM', instructor: 'Zach Schneider' },
            { id: 's2', day: 'Thursday', startTime: '7:00 PM', endTime: '8:30 PM', instructor: 'Vincent Williams' },
          ],
          pricing: [{ id: 'p1', amount: '$30', appliesTo: 'members & non-members' }],
          bullets: [],
        },
        {
          id: 'program-2', title: 'Sunday Morning Mixer',
          subtitle: 'with Jeff Kantor',
          levelBadge: '3.0 - 5.0 Players',
          sessions: [{ id: 's1', day: 'Sunday', startTime: '10:00 AM', endTime: '12:00 PM' }],
          pricing: [
            { id: 'p1', amount: '$20', appliesTo: 'members' },
            { id: 'p2', amount: '$25', appliesTo: 'non-members' },
          ],
          bullets: ['Progressive mixed doubles', 'Winners move up, losers move down'],
        },
      ]),
    },
  },
  // The carousel, both formats. Same lesson as feature-cards and
  // program-list: its item manager ships EMPTY from createEmptyModule, so
  // without real items here the check finds the grid, measures nothing and
  // passes. Captions ON, because the item sub-row's other four fields are
  // gated behind that toggle and would otherwise never be measured — the
  // exact "a control the check cannot see is a control the rule does not
  // cover" hole. Two items, one missing its link, so the widest control in
  // the grid (Choose From Gallery) is on screen against a real track.
  // Drop shadow ON for the same reason captions are: the six shadow controls
  // added 2026-08-16 only render once the box is ticked, so an unticked
  // fixture measures the Image Border strip at half its width and reports OK
  // on controls it never saw.
  carousel: {
    name: 'Slideshow',
    settings: {
      format: 'slideshow',
      showCaptions: 'true',
      captionPosition: 'bottom-left',
      heightPx: '420',
      imageBorderWidth: '6',
      imageShadow: 'true',
      items: JSON.stringify([
        {
          id: 'item-1', title: 'Junior Tennis Programs', body: 'Camps, clinics and private lessons all summer.',
          // Real files in public/, not the plausible-looking paths the older
          // seeds use: a 404 image collapses to a 20px broken icon, so a frame
          // that takes its height from its picture measures nothing.
          imageUrl: '/images/Gemini_Generated_starcaster_banner.png', imageAlt: 'Junior players gathered at the net',
          linkUrl: '/delray-champions-junior-tennis-high-performance', linkLabel: 'See the schedule',
          newTab: 'true',
          icon: '', iconImageUrl: '',
        },
        {
          id: 'item-2', title: 'Court Fees & Lesson Prices', body: 'Resident and guest rates.',
          imageUrl: '/images/background_galaxy_1920x1080.jpg', imageAlt: 'Clay courts at sunrise',
          linkUrl: '', linkLabel: '', icon: '', iconImageUrl: '',
        },
      ]),
    },
  },
  // The standalone image module. It was seeded before 2026-08-16 the way
  // every type is — straight out of `createEmptyModule`, so with no picture,
  // no link and no effect. That is how its panel drifted into five separate
  // mini-layouts stacked above its axis columns with every check green: an
  // empty module renders half its controls, and a control the check cannot
  // see is a control the rule does not cover.
  // `effect: 'tumbleweed'` is the same point at field level — Rotation Rate
  // is visibleWhen-gated behind a rotating effect and would never be measured
  // with the effect left at None.
  image: {
    name: 'Court Photo',
    settings: {
      url: '/images/Gemini_Generated_starcaster_banner.png',
      alt: 'Clay courts at sunrise',
      linkUrl: '/delray-champions-junior-tennis-high-performance',
      newTab: 'true',
      size: '50', imageCrop: '7-6',
      alignment: 'center',
      paddingTop: '10', paddingBottom: '10', paddingLeft: '20', paddingRight: '20',
      marginTop: '10', marginBottom: '10', marginLeft: '5', marginRight: '5',
      horizontalOffset: '4', verticalOffset: '-4',
      borderThickness: '4', borderColor: '#0f4f8f', borderRadius: '20',
      effect: 'tumbleweed', effectRotationRate: '40', effectFrequency: '6',
      effectBounceHeight: '150', effectDirection: 'rtl',
      effectSpeed: '16', effectRepeat: 'once', effectDelay: '2',
      // Drop shadow ON for the same reason the carousel's is: the shadow
      // controls are visibleWhen-gated behind the tickbox, so an unticked
      // fixture measures the Frame axis without them and reports OK on rows
      // it never saw. Shadow Angle and Shadow Distance joined that run on
      // 2026-08-25, which is two more rows nothing would otherwise look at.
      // 12 / -9 is deliberately OFF the 15-degree grid — it derives to 37
      // degrees at a distance of 15, which is the case where the Angle
      // control has to show a value its own option list does not contain
      // rather than snap it and rewrite the page.
      imageShadow: 'true',
      imageShadowX: '12', imageShadowY: '-9',
      imageShadowBlur: '24', imageShadowSpread: '2', imageShadowOpacity: '40',
    },
  },
  // The rich-text module's Structure / Text / Placement / Frame axes
  // (2026-08-15). Every frame and spacing setting is non-default and no field
  // is visibleWhen-gated, so all four columns render every control the panel
  // has — including "Paragraph Gap", which is the longest label on the Text
  // axis and therefore the one that sets its track. Real body copy, because
  // an empty module measures nothing and passes.
  text: {
    name: 'Pro Shop',
    text: '<p><strong>Visit our <a href="/pro-shop">Pro Shop</a> for racket stringing and all your tennis and pickleball needs.</strong></p><p>Stringing, grips, demo racquets and a full pickleball wall.</p>',
    settings: {
      size: '66', alignment: 'center',
      lineHeight: '1.2', paragraphGap: '4',
      marginTop: '10', marginBottom: '10', marginLeft: '5', marginRight: '5',
      paddingTop: '15', paddingBottom: '15', paddingLeft: '20', paddingRight: '20',
      horizontalOffset: '4', verticalOffset: '-4',
      borderStyle: 'dashed', borderWidth: '2', borderColor: '#0f4f8f', borderRadius: '10',
      backgroundColor: '#eaf3e2',
    },
  },
  // An EYEBROW heading with its shadow on: the longest labels in the panel
  // ("Horizontal Margin", "Shadow Blur") and the offsets block, which is
  // where the lattice broke when Heading first joined it.
  heading: {
    name: 'Eyebrow Heading',
    text: 'Delray Beach • Public Tennis • Two Locations',
    settings: {
      variant: 'eyebrow', level: 'h6', fontSize: '14', fontWeight: '800',
      textAlign: 'left', textTransform: 'uppercase', lineHeight: '1.2', letterSpacing: '0',
      dropShadow: 'true', dropShadowColor: '#0b2a4a',
      dropShadowX: '3', dropShadowY: '3', dropShadowBlur: '2',
    },
  },
  // Bug Report module (task 4/5): the floating icon + popup. Every setting
  // non-default and nothing visibleWhen-gated except the block colour, which
  // is ON here so the Frame strip renders its full width. The label text is
  // the longest control on the Content axis and sets that track.
  'bug-report': {
    name: 'Bug Report (floating, staff only)',
    settings: {
      // showOn 'site' (SC-804) so the gated "Every page" note row renders and is measured.
      visibility: 'staff', emailReports: 'true', icon: 'ladybug', corner: 'bottom-left', showOn: 'site', iconSize: '55',
      iconBlock: 'true', blockColor: '#7a1f3d', iconColor: '#fff4e6', labelText: 'Report a problem',
      popupTitle: 'Tell us what broke', promptPlaceholder: 'What happened, and what did you expect?',
      thankYouMessage: 'Got it — thank you for helping us fix this.',
    },
  },

  // ---------------------------------------------------------------------
  // The rest of the sweep (2026-08-22). Everything below was previously
  // seeded straight out of `createEmptyModule`, which meant its panel was
  // measured with empty text boxes and every gated strip hidden.
  // ---------------------------------------------------------------------

  // A cell with a module in it: the cell editor is its own lattice surface
  // (a modal), and it is where the `label.field` pairs live — the shape that
  // hid from the check until 2026-08-12. THREE cells now, of three different
  // types and in three different columns: the editor only exists where a
  // cell HAS a module, and one empty-settings image module measured a cell
  // editor full of blank boxes. Four columns and three rows, so the grid the
  // Rows/Columns selects report is not the 1×3 minimum either.
  table: {
    name: 'Contact Strip',
    settings: {
      columns: '4', columnsCount: '4', rowsCount: '3', alignment: 'center',
      showColumnHeads: 'true',
      tableData: JSON.stringify({
        headers: ['Phone', 'Hours', 'Status', 'Court Fees & Guest Rates'],
        rowCount: 3,
        cells: {
          '0-0': [{
            id: 'cell-image', type: 'image', column: '0-0', name: 'Cell Image', text: '',
            settings: {
              url: '/images/Gemini_Generated_starcaster_banner.png',
              alt: 'Clay courts at sunrise', size: '100',
              linkUrl: '/delray-champions-junior-tennis-high-performance', newTab: 'true',
            },
          }],
          '1-2': [{
            id: 'cell-heading', type: 'heading', column: '1-2', name: 'Cell Heading',
            text: LONG,
            settings: { variant: 'eyebrow', level: 'h6', fontSize: '14', textAlign: 'left' },
          }],
          '2-3': [{
            id: 'cell-text', type: 'text', column: '2-3', name: 'Cell Text',
            text: '<p>Resident and guest rates, posted at the desk.</p>',
            settings: { size: '100', alignment: 'left' },
          }],
        },
      }),
      borderColor: '#cccccc', borderWidth: '1', borderThickness: '1',
      cellPadding: '8', tableMaxWidth: '600', verticalMargin: '0',
      backgroundColor: '#ffffff',
    },
  },

  breadcrumb: {
    name: 'Breadcrumb',
    settings: {
      separator: '›', alignment: 'left', bold: 'true', fontSize: '13',
      items: JSON.stringify([
        { id: 'crumb-1', label: 'Home', url: '/' },
        { id: 'crumb-2', label: LONG, url: '/delray-champions-junior-tennis-high-performance' },
        { id: 'crumb-3', label: 'Court Fees', url: '/delray-beach-tennis-center-court-fees' },
      ]),
    },
  },

  // No heading list to seed: the module reads the page's headings (SC-863).
  // A long title and non-default levels so every field in the panel is filled.
  'table-of-contents': {
    name: 'Table of Contents',
    settings: {
      title: LONG, headingLevels: 'all', indentSubheadings: 'false', alignment: 'center',
      fontSize: '18', color: '#1d4ed8',
    },
  },

  'blog-toc': {
    name: 'On This Page',
    settings: {
      showTitle: 'true', title: 'On This Page', style: 'numbered',
      indentSubheadings: 'true', fontSize: '14',
      items: JSON.stringify([
        { id: 'toc-1', label: LONG, anchor: 'junior-high-performance-academy', depth: 1 },
        { id: 'toc-2', label: 'Court fees', anchor: 'court-fees', depth: 2 },
        { id: 'toc-3', label: 'Booking a court', anchor: 'booking', depth: 1 },
      ]),
    },
  },

  'blog-category-filter': {
    name: 'Category Filter',
    settings: {
      showAll: 'true', allLabel: 'All Programs', filterParam: 'category',
      targetPageUrl: '/blog', layout: 'pills', alignment: 'left', gap: '8',
      categories: JSON.stringify([
        { id: 'cat-1', label: LONG, slug: 'junior-high-performance-academy' },
        { id: 'cat-2', label: 'Adult Clinics', slug: 'adult-clinics' },
      ]),
    },
  },

  'blog-tag-cloud': {
    name: 'Tag Cloud',
    settings: {
      title: 'Browse by tag',
      filterParam: 'tag', targetPageUrl: '/blog', showCounts: 'true',
      layout: 'cloud', alignment: 'left', minFontSize: '11', maxFontSize: '22',
      tags: JSON.stringify([
        { id: 'tag-1', label: LONG, slug: 'junior-high-performance-academy', count: 12 },
        { id: 'tag-2', label: 'Pickleball', slug: 'pickleball', count: 3 },
      ]),
    },
  },

  // `tags` here is a comma-separated string, not JSON — the two tag panels
  // do NOT share a shape, and seeding JSON into this one renders one tag
  // named `[{"id":...`. Worth the second look before copying the line above.
  'blog-post-tags': {
    name: 'Post Tags',
    settings: {
      linkToFilter: 'true', filterParam: 'tag', targetPageUrl: '/blog',
      showPrefix: 'true', prefix: 'Filed under',
      tags: `${LONG}, pickleball, junior tennis, round robin`,
      layout: 'pills', fontSize: '13', gap: '8',
    },
  },

  // `latestPosts: false` is the gate on the tag and category checklists; left
  // at its default the panel is two strips shorter and they are not measured.
  'blog-latest-posts': {
    name: 'Latest Blog Posts',
    settings: {
      title: LONG, latestPosts: 'false', filterTags: JSON.stringify(['junior tennis']),
      filterCategories: JSON.stringify([]), count: '4', columns: '4', cardGap: '24',
    },
  },

  // `matchBy: manual` is the gate on the whole manual-post list; left at its
  // default the list does not render and the panel is three strips shorter.
  'blog-related-posts': {
    name: 'Related Posts',
    settings: {
      showTitle: 'true', title: LONG, matchBy: 'manual',
      layout: 'grid', columns: '3', cardGap: '16',
      showFeaturedImage: 'true', showExcerpt: 'true', showAuthor: 'true',
      showDate: 'true', showCategories: 'true',
      imageAspectRatio: '16:9', cardStyle: 'shadow',
      // One picked row (saved by post id, SC-1035) and one typed row from
      // before it, so the panel is measured with both shapes on screen.
      manualPosts: JSON.stringify([
        { id: 'rel-1', postId: ids.relatedPostId },
        { id: 'rel-2', title: 'Sunday Morning Mixer', url: '/sunday-mixer' },
      ]),
    },
  },

  'blog-author-bio': {
    name: 'Author Bio',
    settings: {
      name: 'Brent Wellman', title: LONG,
      bio: 'Junior Tennis Director. Twenty years on clay, three USTA sectional titles.',
      avatarUrl: '/images/Gemini_Generated_starcaster_banner.png',
      avatarShape: 'circle', avatarSize: '96', layout: 'horizontal',
      socialLinks: JSON.stringify([
        { id: 'link-1', platform: 'website', url: 'https://delraybeachtenniscenter.com/coaches/brent-wellman' },
        { id: 'link-2', platform: 'instagram', url: 'https://instagram.com/delraytennis' },
      ]),
    },
  },

  'blog-post-card': {
    name: 'Post Card',
    settings: {
      title: LONG,
      excerpt: 'Camps, clinics and private lessons all summer, on eight clay courts.',
      author: 'Brent Wellman', date: 'Jun 20, 2026',
      categories: 'Juniors, High Performance, Clay',
      url: '/delray-champions-junior-tennis-high-performance',
      imageUrl: '/images/Gemini_Generated_starcaster_banner.png',
      cardLayout: 'vertical', imageAspectRatio: '16:9',
      showFeaturedImage: 'true', showExcerpt: 'true', showAuthor: 'true',
      showDate: 'true', showCategories: 'true',
      showReadMore: 'true', readMoreLabel: 'Read the whole programme',
      cardStyle: 'shadow', cardBorderRadius: '12',
    },
  },

  // `postSlug` is deliberately a value no fixture page carries, which puts
  // the shared Post Page picker into its CUSTOM mode — a select AND a text
  // input side by side, ~846px wide. That is the one state in which the
  // picker sizes the column's `max-content` control track and notches every
  // 560px-capped row beside it (L8), and left resolving to a real page the
  // check could never see it. Panel sweep 12/15, ticket 86bbjt1bc.
  'blog-post-list': {
    name: LONG,
    settings: {
      postTitle: LONG, postsPerPage: '9', layout: 'grid', columns: '3', cardGap: '16',
      postSlug: 'a-post-page-that-is-not-in-this-project',
      showSearch: 'true', showCategoryFilter: 'true', showTagFilter: 'true',
      showAuthorFilter: 'true', showDateFilter: 'true',
    },
  },

  'blog-post': {
    name: 'Blog Post',
    text: LONG,
    settings: { title: LONG, slug: 'junior-high-performance-academy' },
  },

  'blog-post-create': {
    name: 'New Post Form',
    settings: {
      showFormTitle: 'true', formTitle: LONG,
      submitLabel: 'Publish this post', draftLabel: 'Save as draft',
      afterSubmitHeader: 'Posted', successMessage: 'Your post is live.',
      redirectAfterCreate: '/blog', defaultStatus: 'draft', allowStatusChange: 'true',
      fieldsHeader: 'Fields on the form',
      showSlug: 'true', showFeaturedImage: 'true', showExcerpt: 'true',
      showAuthorField: 'true', showCategories: 'true', showTags: 'true',
      showRelatedPosts: 'true', showSeoFields: 'true',
    },
  },

  'blog-post-manager': {
    name: 'Post Manager',
    settings: {
      viewPageUrl: '/blog', editPageUrl: '/blog-post-edit',
      showStatus: 'true', showDate: 'true', showDelete: 'true',
      accentColor: '#0f4f8f',
    },
  },

  // The Event Page panel with a back link SET, because Back Label is
  // `visibleWhen` there is somewhere to go back to — an unseeded panel hides
  // it and the check would pass having never measured it.
  'event-detail': {
    name: 'Event Page',
    settings: {
      backLinkUrl: '/whats-on', backLinkLabel: LONG, ctaLabel: 'Book your place',
      showImage: 'true', showDescription: 'true', showLocation: 'true',
      showOrganizer: 'true', notFoundMessage: LONG, accentColor: '#0f4f8f',
    },
  },

  // The Event Calendar panel in CARDS layout, not the month default: Columns,
  // How Many, Images and Summary are all `visibleWhen` a card layout, so the
  // default month grid hides four of the nine controls and a check over it
  // would report a confident green having never measured them. A second
  // module below covers the month-only field.
  'event-calendar': {
    name: 'Event Calendar',
    settings: {
      calendarTitle: LONG, eventPageUrl: '/event', layout: 'cards',
      columns: '3', limit: '12', showPast: 'false', showImages: 'true',
      showLocation: 'true', showExcerpt: 'true', emptyMessage: LONG,
      accentColor: '#0f4f8f',
    },
  },

  // The Media Manager panel: a kind chosen, every column toggle on, and an
  // accent set. With `kinds` unset the select renders its placeholder width
  // rather than its longest option ("Images and video"), which is the width
  // the lattice actually has to hold.
  'media-manager': {
    name: 'Media Manager',
    settings: {
      kinds: 'all', showFilters: 'true', showSize: 'true', showDate: 'true',
      showTags: 'true', showDelete: 'true', accentColor: '#0f4f8f',
    },
  },

  // The Event Manager panel: the picker filled, every column toggle on, and an
  // accent set. An empty picker and unset toggles render the same rectangle as
  // each other, so an unseeded panel would be measured without ever showing
  // the shapes an operator actually works in.
  'event-manager': {
    name: 'Event Manager',
    settings: {
      viewPageUrl: '/event', showStatus: 'true', showDate: 'true',
      showLocation: 'true', showDelete: 'true', accentColor: '#0f4f8f',
    },
  },

  'blog-category-manager': {
    name: 'Category Manager',
    settings: {
      showDescription: 'true', showColor: 'true', showSortOrder: 'true',
      showDelete: 'true', accentColor: '#0f4f8f',
    },
  },

  'blog-search': {
    name: 'Blog Search',
    settings: {
      placeholder: LONG, buttonLabel: 'Search the blog',
      searchParam: 'q', targetPageUrl: '/blog-search-results', borderRadius: '20',
    },
  },

  'blog-search-results': {
    name: 'Blog Search Results',
    settings: {
      searchParam: 'q', postPageUrl: '/blog-post-view', limit: '20',
      thumbWidth: '120', emptyMessage: LONG,
    },
  },

  'blog-newsletter-subscribe': {
    name: 'Newsletter',
    settings: {
      headline: LONG,
      description: 'One email a month: court closures, clinic dates, league sign-ups.',
      showImage: 'true', imageUrl: '/images/Gemini_Generated_starcaster_banner.png',
      layout: 'inline',
    },
  },

  'site-search': {
    name: 'Site Search',
    settings: {
      placeholder: LONG, showButton: 'true', buttonLabel: 'Search this site',
      searchParam: 'q', targetPageUrl: '/site-search-results',
    },
  },

  'site-search-results': {
    name: 'Site Search Results',
    settings: {
      searchParam: 'q', limit: '25', showSearchField: 'true',
      placeholder: LONG, buttonLabel: 'Search again',
      showResultCount: 'true', showMatchLocation: 'true', showOtherMatches: 'true',
      emptyMessage: 'Nothing matched. Try a court name or a coach.',
    },
  },

  // `destinationType: custom` is what reveals BOTH the target page and the
  // filter-parameter field; at the default only one of the two renders.
  'messaging-tag-list': {
    name: 'Message Tags',
    settings: {
      destinationType: 'custom', targetPageUrl: '/messages',
      filterParam: 'tag', layout: 'cloud', gap: '8', maxTags: '24',
      minFontSize: '11', maxFontSize: '22',
    },
  },

  'messaging-topic-list': {
    name: 'Message Topics',
    settings: {
      showAll: 'true', allLabel: LONG, filterParam: 'topic',
      targetPageUrl: '/messages', layout: 'pills', gap: '8',
      fontSize: '14', borderRadius: '20', moduleBorderWidth: '2',
    },
  },

  // The two CRM panels gate on a DATABASE row, not a setting: with no form
  // id the whole "Form Appearance" block is absent and the panel measures
  // four controls. `ensureCrm` creates the row; the id arrives via `ids`.
  'crm-form': {
    name: 'Contact Form',
    settings: { crmFormId: ids.crmFormId, alignment: 'center' },
  },

  'crm-contacts-table': {
    name: 'Contacts',
    settings: {
      crmConfigId: ids.crmConfigId,
      showTitle: 'true', tableTitle: LONG,
      showAddButton: 'true', addButtonLabel: 'Add a new contact record',
      rowsPerPage: '25', showSearch: 'true',
      showViewButton: 'true', showEditButton: 'true', showDeleteButton: 'true',
    },
  },

  // `sound` off hides the volume control — the one gated field in the panel.
  confetti: {
    name: 'Confetti',
    settings: {
      particleCount: '120', spread: '70', originX: '50', originY: '40',
      zIndex: '60', sound: 'pop', popVolume: '70',
    },
  },

  // `flips` on purpose, NOT the image module's `tumbleweed`. Tumbleweed
  // travels, rotates and hops, so it reveals every effect field at once and
  // the panel is never measured with any of them hidden. Flips hops and spins
  // without travelling, so Direction / Speed / Repeat / Delay are absent here
  // — the half of the panel the image module above cannot show.
  'floating-image': {
    name: 'Floating Image',
    settings: {
      url: '/images/background_galaxy_1920x1080.jpg',
      alt: LONG,
      size: '40', overlayAnchor: 'bottom-right', offsetX: '24',
      effect: 'flips', effectRotationRate: '20',
      effectFrequency: '5', effectBounceHeight: '120',
      borderThickness: '3', borderColor: '#0f4f8f', borderRadius: '16',
    },
  },

  button: {
    name: 'Book a Court',
    settings: {
      text: 'Book a court on the reservation system',
      // This page, so the Link picker also shows its Section list (SC-853).
      href: '/panel-lattice-check',
      buttonSize: 'large', fontSize: '18', bold: 'true', underline: 'true', besidePrevious: 'true',
      alignment: 'center', textColor: '#ffffff', buttonHoverColor: '#0b3a6b',
      borderStyle: 'solid', borderWidth: '2', borderColor: '#0f4f8f', borderRadius: '24',
    },
  },

  'speech-bubble': {
    name: 'Speech Bubble',
    text: LONG,
    settings: {
      text: LONG,
      containerWidth: '420', containerHeight: '180',
      offsetX: '12', offsetY: '-8', zIndex: '40',
      backgroundColor: '#ffffff', borderColor: '#0f4f8f', borderThickness: '3',
      textColor: '#0b2a4a',
    },
  },

  // `tractor-nav` already gets a second, CONTINUOUS module below; this is
  // the rings default with every ring control turned up so the linear-sizing
  // branch renders rather than the curve one.
  'tractor-nav': {
    name: 'Proximity Effect (Rings)',
    settings: {
      dotUrl: '/delray-champions-junior-tennis-high-performance',
      dotNewTab: 'true', effect: 'rings', dotSize: '18',
      ringCount: '4', sizingMode: 'linear', ringStep: '14',
      placement: 'anchored', posX: '30', posY: '60', zIndex: '35',
      innerOpacity: '80', opacityStep: '12', transition: '200',
    },
  },

  // Galaxy (task 86bc7f5hg). This one is WINDOW placement, so Height is
  // hidden (`visibleWhen` In Place); the second galaxy below is In Place, so
  // Height is measured too — the TractorNav trap of a panel checked two
  // fields short while reporting clean. A poster is set so the Content
  // axis's image picker has something in it.
  galaxy: {
    name: 'Galaxy (Window)',
    settings: {
      placement: 'window', interaction: 'tilt', posX: '40', posY: '-20', zIndex: '-9999',
      particleCount: '3000', arms: '3', turns: '2', spinDirection: 'counterclockwise',
      c1: '#FFFFFF', c3: '#88AAFF', haze: '#335577', hazeStrength: '40',
      // The flare streak's two sliders (task 86bc7f5hm) — shown only while
      // there are flare stars, so this galaxy keeps some.
      flareStars: '7', flareSize: '55', flareIntensity: '35',
      posterUrl: '/images/Gemini_Generated_starcaster_banner.png',
    },
  },

  'headline-rotator': {
    name: 'Headline Rotator',
    text: [LONG, 'Eight clay courts, open to the public', 'Junior camps all summer'].join('\n'),
    settings: {
      fontSize: '34', bold: 'true', color: '#0b2a4a',
      displaySpeed: '2600', fadeDuration: '400', minHeight: '120',
      verticalAlignment: 'center',
      dropShadow: 'true', dropShadowColor: '#0b2a4a',
      dropShadowX: '2', dropShadowY: '2', dropShadowBlur: '4',
      // The editor reads `settings.headlines`, not `text` — without this the
      // panel showed "No headlines yet" and check:panels never saw the table
      // (task 86bcxu518, review round 1). One headline links to the fixture's
      // longest-named page (does the name squeeze the Headline column?), one
      // to a short page, and one is a typed address, so the Custom… box is on
      // screen.
      headlines: JSON.stringify([
        { id: 'hl-long', label: LONG, href: '/meet-brent-wellman-junior-tennis-director-of-delray-champions-junior-tennis-high-performance-in-delray', color: '#0b2a4a' },
        { id: 'hl-page', label: 'Eight clay courts, open to the public', href: '/course-fees', color: '#0b2a4a' },
        { id: 'hl-typed', label: 'Junior camps all summer', href: 'https://shop.example.com/summer-camps', color: '#0b2a4a' },
      ]),
    },
  },

  'poll-category-list': {
    name: 'Poll Categories',
    text: LONG,
    settings: {
      listTitle: LONG, categoryListFlow: 'horizontal', categorySort: 'alpha',
      itemGap: '12', fontSize: '16', bold: 'true',
      color: '#0b2a4a', panelBorderColor: '#0f4f8f',
    },
  },

  'social-share': {
    name: 'Share',
    text: LONG,
    settings: {
      shareLabel: 'Share this page with a partner',
      shareTemplate: LONG,
      shareFallbackQuestion: 'Which court do you want?',
      shareHashtags: 'delraytennis,claycourts,juniortennis',
      shareVia: 'delraytennis',
      shareUrl: 'https://delraybeachtenniscenter.com/junior-high-performance',
      shareIconSize: '40', shareGlyphSize: '20', shareIconGap: '12',
      shareLabelSize: '15', shareIconBackground: '#0f4f8f',
    },
  },

  quote: { name: 'Quote', text: LONG },
  video: {
    name: 'Court Cam',
    text: LONG,
    settings: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', variant: 'video' },
  },
  code: {
    name: 'Embed',
    text: '<iframe src="https://example.com/court-availability" title="Court availability"></iframe>',
    settings: { label: LONG },
  },
  merch: { name: 'Merch', text: LONG },
  'contact-form': { name: 'Contact Form (legacy)', text: LONG },
  // A typed Redirect path (the default, which no page has), so the picker's
  // Custom… box is on screen (task 86bcxu518, review round 1).
  'player-portal': { name: 'Player Portal', text: LONG, settings: { redirectPath: '/portal/dashboard' } },
  'previous-results': { name: 'Previous Results', text: LONG },
  'current-poll': {
    name: 'Current Poll',
    text: LONG,
    settings: { alignment: 'center', size: '80' },
  },

  // TWO reminder records, and this one comes with a caveat worth reading
  // before ticket 11/15 trusts a green run: the record cards are COLLAPSED by
  // default (`isRecordCollapsed` returns true until clicked) and
  // `check_panels.openPanels` does not click them, so seeding here makes the
  // panel real for a person opening it and does NOT make it measurable. The
  // reminder panel is still the one panel in the sweep the checker sees only
  // one field of. Making it measurable means teaching openPanels to expand a
  // record card, which is a change to the checker rather than the fixture.
  reminder: {
    name: 'Reminders',
    settings: {
      reminderRecordsJson: JSON.stringify([
        {
          id: 'reminder-signup-nudge', name: LONG,
          messageHtml: '<p>Create a free account to save your picks and earn points.</p>',
          appearance: 'speech_bubble', gameAudience: 'both', isActive: true, sortOrder: 0,
          criteriaLogic: 'and',
          criteria: [
            { id: 'polls-taken', type: 'polls_taken', value: { operator: 'gte', count: 1 } },
            { id: 'not-registered', type: 'registered', value: { registered: false } },
          ],
          backgroundColor: '#ffffff', borderColor: '#4cbb17', borderThickness: '2',
          containerWidth: '520', offsetX: '12', offsetY: '-8', zIndex: '46',
          stripPlacement: 'top',
        },
        {
          id: 'reminder-court-fees', name: 'Court Fees Reminder',
          messageHtml: '<p>Guest rates apply after your third visit this month.</p>',
          appearance: 'strip', gameAudience: 'registered', isActive: true, sortOrder: 1,
          criteriaLogic: 'or',
          criteria: [{ id: 'polls-taken-3', type: 'polls_taken', value: { operator: 'gte', count: 3 } }],
          backgroundColor: '#eaf3e2', borderColor: '#0f4f8f', borderThickness: '3',
          containerWidth: '640', offsetX: '0', offsetY: '0', zIndex: '48',
          stripPlacement: 'bottom',
        },
      ]),
    },
  },

  'admin-team-users': {
    name: 'Team',
    settings: {
      showTitle: 'true', tableTitle: LONG,
      showAddButton: 'true', addButtonLabel: 'Invite somebody to the team',
      showEditButton: 'true', showDeleteButton: 'true',
    },
  },
  'admin-modules': {
    name: 'Admin Modules',
    settings: { showTitle: 'true', tableTitle: LONG, showToggle: 'true' },
  },
  'admin-site-settings': {
    name: 'Site Settings',
    settings: { showTitle: 'true', panelTitle: LONG },
  },
  /*
   * Every gating toggle is ON deliberately. Two of this panel's fields are
   * `visibleWhen`-gated — `panelTitle` behind `showTitle`, and
   * `autoTagButtonLabel` behind `showAutoTag` — so seeding either toggle off
   * would measure the panel two controls short and still report green. That is
   * exactly how the proximity-effects panel passed while two gated fields went
   * unseen.
   *
   * The tag NAMES here are long on purpose, and they are the real ones from
   * the Delray blog. The first version of this module truncated them with an
   * ellipsis ("Delray Te…", "advanced…"), which is the defect 86bbue8ux was
   * filed for — a fixture of short words could not have shown it.
   *
   * The relate settings moved to `admin-related-articles` (86bbuhph0) and are
   * seeded there now. `showAutoTag` arrived with the Auto-tag extension
   * (86bbw4dcp) and had never been seeded, so its gated label field was one of
   * the unseen ones this comment warns about.
   */
  'admin-blog-links': {
    name: 'Blog Links',
    settings: {
      showTitle: 'true', panelTitle: LONG,
      showTags: 'true',
      showAutoTag: 'true', autoTagButtonLabel: 'Auto-tag every untagged post',
    },
  },

  /*
   * The Related Articles half, its own module since 86bbuhph0.
   *
   * `panelTitle` is gated behind `showTitle`, so that toggle is on for the
   * same reason as above. The other three fields are ungated here — on the
   * combined module `relateButtonLabel` and `articleStatus` sat behind
   * `showRelate`, and this module has no such toggle: it IS the relate
   * feature, so hiding its contents would leave a heading over empty space.
   */
  'admin-related-articles': {
    name: 'Related Articles',
    settings: {
      showTitle: 'true', panelTitle: LONG,
      relateButtonLabel: 'Relate the checked articles',
      articleStatus: 'published',
      showCategories: 'true',
    },
  },
  // Booking Manager (SC-910): the title on, a long title, and a custom
  // contacts page, so every field in its panel shows and has content.
  'admin-booking-manager': {
    name: 'Booking Manager',
    settings: { showTitle: 'true', panelTitle: LONG, contactsPageUrl: '/admin-contact-manager' },
  },
  // Booking Calendar (SC-911): every field filled, so the panel measures
  // real content — a heading, Monday weeks and a set accent colour. The
  // calendar stays the project's first (empty id) because the fixture's
  // calendar id is only known after seedBookingCalendar runs.
  'booking-calendar': {
    name: 'Booking Calendar',
    settings: { calendarId: '', heading: LONG, weekStartsOn: '1', accentColor: '#0f4f8f' },
  },
  'admin-login': {
    name: 'Admin Login',
    settings: {
      formTitle: LONG, buttonText: 'Sign in to the tenant admin',
      showForgotPassword: 'true', successRedirect: '/admin',
    },
  },
  // Spirality Tasks (86bczt5t4): every setting non-default — a long heading
  // sets the Content track, a named project, Submit Task OFF.
  'spirality-tasks': {
    name: 'Spirality Tasks (team page)',
    settings: { heading: LONG, defaultProject: 'spirality', showSubmitTask: 'false' },
  },
  'admin-nav-link': {
    name: 'Admin Link',
    settings: { linkText: LONG, linkHref: '/admin' },
  },
  'admin-support-form': {
    name: 'Support',
    settings: {
      showContact: 'true', contactHeading: LONG,
      contactIntro: 'Reach the desk between 8am and 8pm, seven days.',
      showTitle: 'true', formTitle: 'Tell us what went wrong',
      buttonText: 'Send it to the desk', defaultPriority: 'normal',
      showHistory: 'true', historyTitle: 'Your previous requests',
      showScreenshot: 'true', layout: 'stacked',
    },
  },
});

const buildPanelCheckSection = (ids) => {
  const TUNED = buildTuned(ids);
  return {
  id: 'section-panel-lattice-check',
  title: 'Panel Lattice Check',
  /*
   * An anchor name (task SC-853), so every page picker on this page that
   * points at this page shows its "a section on that page" list — the Button
   * below links here. With no named section the list never renders, and the
   * check would pass over a control it never saw.
   */
  anchorName: 'panel-check-section-anchor-name-long-enough-to-measure',
  layout: 'single',
  locked: false,
  alignment: 'left',
  widthMode: 'contained',
  /*
   * A VIDEO row background, so the Video sub-panel in Row Background actually
   * renders and gets measured. Its controls only exist while the mode is
   * "video", so on any other background this check would report a confident
   * green having never seen them — the exact hole that let two staggered
   * panels reach the operator in August 2026.
   */
  background: {
    mode: 'video',
    videoUrl: '/images/render-fixture-background.mp4',
    posterUrl: '/images/render-fixture-background-poster.jpg',
    /*
     * Over the 10MB advisory threshold, so the file-size warning RENDERS and
     * gets measured. It is a wrapping sentence in a narrow settings column —
     * the shape most likely to push its column's shared track wider than its
     * siblings and stagger the panel — and seeding a comfortable size instead
     * would report a confident green over a row the check never saw.
     */
    videoBytes: 34_000_000,
    videoSpeed: 1,
    videoLoop: true,
    /*
     * Parallax ON, for the same reason the mode is "video": the Motion
     * sub-panel's Speed box is DISABLED until the checkbox is ticked, and a
     * disabled input is a different rectangle from an enabled one. Seeding it
     * off would measure the panel in the state an operator only ever sees for
     * a moment, and report green over the one he actually works in.
     */
    parallax: true,
    parallaxSpeed: 0.3,
  },
  /*
   * AND AN OVERLAY SCREEN, for exactly the reason above one level along.
   *
   * The Overlay group's dependent controls — the colour picker, the opacity
   * select — only exist while the type is something other than "none", so on
   * an unseeded row the whole group is ONE label/field pair. A group of one
   * always agrees with itself, which means `check_panels` would measure it,
   * find nothing to disagree, and report a confident green over a lattice it
   * had never actually tested (the same shape as #432). Breaking the group's
   * layout on purpose passes without this; with it, it fails.
   *
   * GRADIENT rather than a flat colour so the gradient branch is measured
   * too. It still renders the Color picker this comment was written for — that
   * field shows for "color" and "gradient" alike — and adds the two controls
   * that exist ONLY here: Color 2 and Angle. Those are in exactly the position
   * the video sub-panel was in before this fixture seeded a video: present in
   * the code, rendered for nobody, and reported green by a check that never
   * saw them. A gradient needs no seeded asset either, so the reason the
   * original said colour-rather-than-image still holds.
   *
   * The angle is left UNSET on purpose. Absent is the state every background
   * in production is in, and it is the state whose fallback the whole change
   * rests on — seeding a value here would measure the one case that cannot
   * regress.
   */
  overlayScreen: {
    background: { mode: 'gradient', color: '#1b2a4a', color2: '#4cbb17' },
    opacity: 45,
  },
  /*
   * A SHAPE (task SC-859), for the Overlay group's reason above: with no
   * shape the Shape group renders one "None" dropdown and its Side, Color and
   * Opacity rows are never measured.
   */
  shapeLayer: { shape: 'curve', side: 'left', color: '#ffffff', opacity: 71 },
  /*
   * AND A VIDEO CELL FILL, which is a THIRD panel again — and the one that
   * reached the operator staggered.
   *
   * The row background above seeds the SECTION editor's Video sub-panel. The
   * CELL editor renders the same shared picker in its own Frame group, and
   * seeding one does nothing for the other: with this key absent the cell
   * panel was always measured on Background = "None", so the fourteen video
   * controls never rendered and `check_panels` reported a confident green
   * over zero of them. That is how nine W0 violations reached review in PR #665
   * with a 681-panel pass attached — the exact hole Definition-of-done #7
   * names, one panel along from the cell Overlay note below.
   *
   * Measured, not assumed: with this seed removed, reverting the nested-column
   * rule in `_builder-react-overrides.css` reports a clean pass at all three
   * widths. With it, the same revert fails nine ways.
   *
   * `main` because this section is single-column, and the same clip and poster
   * the row background uses — a second asset would prove nothing the first does
   * not, and these two already exist for `check:render`.
   */
  cellBackgrounds: {
    main: {
      mode: 'video',
      videoUrl: '/images/render-fixture-background.mp4',
      posterUrl: '/images/render-fixture-background-poster.jpg',
      videoSpeed: 1,
      videoLoop: true,
      /*
       * A non-zero fade, because it is the shipped default (0.6) and so the
       * state every operator opens the panel in. Zero would measure the one
       * value the control is almost never on.
       */
      videoLoopFade: 0.6,
    },
  },
  /*
   * AND THE SAME THING ON THE CELL, which is a different panel.
   *
   * The row overlay above seeds the SECTION editor's Overlay group. The cell
   * editor is its own lattice with its own Overlay group, and it is gated the
   * same way — the colour picker and the opacity select exist only while the
   * type is not "none". Seeding one does nothing for the other.
   *
   * Measured, not assumed: with the cell left unseeded, wrapping the cell
   * Overlay group's Opacity row in a grid of its own — a flat W0 violation —
   * still reported a clean 660-panel pass, because that control was never on
   * the page. With this here it fails. That is the whole reason the fixture
   * carries content rather than an empty row.
   *
   * `main` because this section is single-column; a gradient for the same
   * reason the row above uses one, and the angle left unset for the same
   * reason too.
   */
  cellOverlayScreens: {
    main: {
      background: { mode: 'gradient', color: '#2a1b4a', color2: '#bb4c17' },
      opacity: 55,
    },
  },
  modules: [
    ...BUILDER_MODULE_TYPES.map((type) => {
      const base = createEmptyModule(type, 'main');
      const tuned = TUNED[type] || {};
      return {
        ...base,
        id: `module-panel-check-${type}`,
        name: tuned.name ?? type,
        text: tuned.text ?? base.text ?? '',
        settings: { ...base.settings, ...(tuned.settings || {}) },
      };
    }),
    // A SECOND picture, on a CUSTOM shape. Corner Radii is `visibleWhen`
    // Shape is Custom, so the plain image above hides it and the check would
    // pass over a field it never measured (task 86bctde2b). The value is the
    // Alphire hero blob, the longest radii string Site Import writes.
    (() => {
      const base = createEmptyModule('image', 'main');
      return {
        ...base,
        id: 'module-panel-check-image-custom-shape',
        name: 'Image (Custom Shape)',
        settings: {
          ...base.settings,
          ...(TUNED.image?.settings || {}),
          imageShape: 'custom',
          imageShapeRadii: '50% 45% 52% 48% / 48% 52% 48% 52%',
        },
      };
    })(),
    // A SECOND calendar, in MONTH layout. `weekStartsOn` is `visibleWhen` the
    // month grid, so the cards-layout module above hides it — the same hole
    // the mega menu below covers, one module along. One per type is the
    // floor, not the ceiling.
    (() => {
      const base = createEmptyModule('event-calendar', 'main');
      return {
        ...base,
        id: 'module-panel-check-event-calendar-month',
        name: 'Event Calendar (Month)',
        settings: { ...base.settings, layout: 'month', weekStartsOn: '1', calendarTitle: LONG },
      };
    })(),
    // A SECOND menu, in Mega Panel mode. Half the Panel controls (Columns,
    // Width, Placement) are `visibleWhen: isMegaMenu`, so the list-mode menu
    // above hides them and the check would report a pass over fields it never
    // measured — the exact hole this file exists to close. One module per
    // type is the floor, not the ceiling.
    (() => {
      const base = createEmptyModule('navigation', 'main');
      return {
        ...base,
        id: 'module-panel-check-navigation-mega',
        name: 'Top Menu (Mega Panel)',
        settings: {
          ...base.settings,
          ...TUNED.navigation.settings,
          navDropdownStyle: 'mega',
          navMegaPlacement: 'menu',
        },
      };
    })(),
    // A THIRD menu, on CUSTOM sizing. The Links list grows a fifth column
    // ("Width") only under this setting, so the two menus above render the
    // four-column shape and a check over them says nothing at all about the
    // five-column one. Same hole as the mega panel above it: a variant that
    // never renders is a variant nobody is measuring. Widths that sum under
    // 100 so the manager is not also showing its over-budget warning.
    (() => {
      const base = createEmptyModule('navigation', 'main');
      return {
        ...base,
        id: 'module-panel-check-navigation-custom-width',
        name: 'Top Menu (Custom Widths)',
        settings: {
          ...base.settings,
          ...TUNED.navigation.settings,
          navItemSizing: 'custom',
          navItems: JSON.stringify([
            { id: 'home', label: 'Home', href: '/', width: '25' },
            { id: 'play', label: 'Play', href: '/play', width: '25' },
            { id: 'book', label: 'Book a Court', href: '/book', parentId: 'play' },
            { id: 'about', label: 'About', href: '/about', width: '25', target: '_blank' },
          ]),
        },
      };
    })(),
    // A SECOND proximity-effect module, on a CONTINUOUS preset. Rings is the
    // default, and Reach and Falloff are `visibleWhen: isContinuous`, so the
    // module above renders neither and the check measured a panel two fields
    // short while reporting a clean pass. Caught by dumping the field names
    // the run actually saw rather than by trusting the green line — same hole
    // as the mega-panel menu and the cards carousel around it.
    (() => {
      const base = createEmptyModule('tractor-nav', 'main');
      return {
        ...base,
        id: 'module-panel-check-tractor-nav-glow',
        name: 'Proximity Effect (Glow)',
        settings: {
          ...base.settings,
          effect: 'glow',
          reach: '460',
          falloff: '2',
        },
      };
    })(),
    // A SECOND galaxy, In Place. Height is `visibleWhen` In Place, so the
    // Window galaxy above never renders it and the check would measure the
    // Placement axis one field short (the TractorNav trap, task 86bc7f5hg).
    (() => {
      const base = createEmptyModule('galaxy', 'main');
      return {
        ...base,
        id: 'module-panel-check-galaxy-inline',
        name: 'Galaxy (In Place)',
        settings: {
          ...base.settings,
          placement: 'inline',
          interaction: 'rotate',
          height: '360',
          particleCount: '2000',
          // The intro and scroll fields (task 86bc7f5hj). An intro and Scroll
          // Away both on, so every field they gate is showing and measured.
          intro: 'unfurl',
          // A View Angle, so Oval Direction (hidden at 0) is showing too
          // (task 86bcd9qtc).
          viewAngle: '30',
          ovalDirection: '0',
          introDelay: '0',
          introDuration: '5',
          scrollDisperse: 'true',
          scrollDistance: '800',
          // A link (task 86bcgef6g), so every field of the Link section —
          // hidden until there is an address — is showing and measured.
          linkUrl: '/about',
          linkLabel: 'About',
          linkNewTab: 'false',
          linkX: '40',
          linkY: '55',
          linkRadius: '90',
        },
      };
    })(),
    // News Headlines (SC-1113 review): TWO feeds, so the per-feed strip
    // (address, source, topic, remove) is measured more than once, plus the
    // count / columns / four-switch strip. The first review's panel passed
    // every gate because no fixture module existed to measure.
    (() => {
      const base = createEmptyModule('news-headlines', 'main');
      return {
        ...base,
        id: 'module-panel-check-news-headlines',
        name: 'News Headlines',
        settings: {
          ...base.settings,
          feeds: JSON.stringify([
            { url: 'https://feeds.bbci.co.uk/news/rss.xml', source: 'BBC', topic: 'World' },
            { url: 'https://www.espn.com/espn/rss/news', source: 'ESPN', topic: 'Sports' },
          ]),
          count: '6',
          columns: '2',
        },
      };
    })(),
    // Questions and answers (SC-1122): THREE items with different answer
    // lengths, so the item list (question box, answer editor) is measured more than once.
    (() => {
      const base = createEmptyModule('faq', 'main');
      return {
        ...base,
        id: 'module-panel-check-faq',
        name: 'Questions and answers',
        settings: {
          ...base.settings,
          items: JSON.stringify([
            { id: 'fa', question: 'Who can join?', answer: '<p>Anyone.</p>' },
            { id: 'fb', question: 'What does it cost?', answer: '<p>Nothing for the first month, then a small fee.</p>' },
            { id: 'fc', question: 'How do I cancel?', answer: '<p>Open settings and press cancel.</p>' },
          ]),
        },
      };
    })(),
    // Audio player (SC-1125): a file, a title and a transcript, so every field of the panel is measured.
    (() => {
      const base = createEmptyModule('audio', 'main');
      return {
        ...base,
        id: 'module-panel-check-audio',
        name: 'Audio player',
        settings: {
          ...base.settings,
          audioUrl: 'https://example.com/recording.mp3',
          title: 'Listen to the article',
          transcript: '<p>The words spoken in the recording.</p>',
        },
      };
    })(),
    // Quiz (SC-1121): TWO questions with different answer counts, so the
    // per-question strip (text, answers with a right-answer tick, explanation,
    // source label and address) is measured more than once.
    (() => {
      const base = createEmptyModule('quiz', 'main');
      return {
        ...base,
        id: 'module-panel-check-quiz',
        name: 'Quiz',
        settings: {
          ...base.settings,
          title: 'Today\'s news quiz',
          questions: JSON.stringify([
            { id: 'qa', question: 'Which city hosted the 2024 Summer Olympics?', answers: ['Paris', 'Tokyo', 'Los Angeles'], correct: 0, explanation: 'Paris hosted the 2024 Games.', sourceLabel: 'Olympics', sourceUrl: 'https://olympics.com' },
            { id: 'qb', question: 'Which planet is closest to the Sun?', answers: ['Venus', 'Mercury', 'Mars', 'Earth'], correct: 1, explanation: 'Mercury orbits closest.', sourceLabel: 'NASA', sourceUrl: 'https://nasa.gov' },
          ]),
        },
      };
    })(),
    // A SECOND carousel, in the cards format. `format` decides which controls
    // exist — Card Width appears, Transition and the whole Captions group
    // vanish — so the slideshow module above can only ever measure half of
    // this panel. Same reasoning as the mega-panel menu directly above.
    (() => {
      const base = createEmptyModule('carousel', 'main');
      return {
        ...base,
        id: 'module-panel-check-carousel-cards',
        name: 'Card Slider',
        settings: {
          ...base.settings,
          ...TUNED.carousel.settings,
          format: 'cards',
          cardWidth: '280',
          gap: '16',
        },
      };
    })(),
    // A THIRD carousel: slideshow with captions OFF (SC-908 review). With
    // captions off the item column is just Link, New Tab (on a linked item)
    // and Alt Text, and the thumbnail has to sit straight after Link — the
    // one arrangement the captions-on carousel above can never draw. Item 1
    // linked and ticked, item 2 unlinked, so a linked and an unlinked item
    // are measured in the same panel.
    (() => {
      const base = createEmptyModule('carousel', 'main');
      return {
        ...base,
        id: 'module-panel-check-carousel-no-captions',
        name: 'Plain Slideshow',
        settings: {
          ...base.settings,
          ...TUNED.carousel.settings,
          format: 'slideshow',
          showCaptions: 'false',
        },
      };
    })(),
    // A SECOND text module, in the PLAIN variant. `variant: 'plain'` swaps
    // the whole editor — BuilderSimpleTextModuleSettings instead of the rich
    // one — so the module above could never measure it, and it is the only
    // panel in the app that declares an `advanced` region. That region is
    // gated on having at least one visible advanced strip, so an unseeded
    // plain-text module is two whole columns the check has never opened.
    (() => {
      const base = createEmptyModule('text', 'main');
      return {
        ...base,
        id: 'module-panel-check-text-plain',
        name: 'Pro Shop (Plain Text)',
        text: LONG,
        settings: {
          ...base.settings,
          variant: 'plain',
          fontSize: '18', fontWeight: '600',
          lineHeight: '1.5', letterSpacing: '0.5',
          color: '#0b2a4a',
          alignment: 'left', size: '80',
        },
      };
    })(),
  ],
  };
};

/**
 * A SHARED SECTION AND ITS COPIES — so the block-state chip has something to
 * be, on screen, where a check and a person can both see it.
 *
 * Three of the chip's four states need real data behind them: a master to
 * follow, a copy whose content matches it, and a copy whose content does not.
 * Without this the fixture holds nothing canonical at all and every header in
 * it reads "Independent" — a clean pass over the one state that needs no data
 * to get right, which is the same hole that let two panels ship measured-but-
 * unseen (see PANEL_CHECK_SECTION above).
 *
 * The master and the Following copy are built from ONE function so their
 * content is byte-identical. `hasSectionDrifted` compares
 * `JSON.stringify(getSectionContent(...))`, so key ORDER decides the answer —
 * two hand-written literals that merely look alike would read as drifted.
 */
const SHARED_SECTION_ID = 'saved-section-fixture-menu-banner';
const SHARED_SECTION_NAME = '2 - Menu Banner';
const SHARED_SECTION_TEXT = '<p>Book a court, join a clinic, or meet the pros.</p>';

function sharedSectionBody(text) {
  return {
    title: 'Menu Banner',
    layout: 'single',
    locked: false,
    alignment: 'left',
    widthMode: 'contained',
    modules: [
      {
        ...createEmptyModule('text', 'main'),
        id: 'module-shared-banner-text',
        name: 'Banner copy',
        text,
      },
    ],
  };
}

/** A copy on a page. `canonical: true` is what makes it Following. */
function sharedSectionCopy(id, text) {
  return { id, savedSectionId: SHARED_SECTION_ID, canonical: true, ...sharedSectionBody(text) };
}

const SHARED_SECTION_MASTER = { id: SHARED_SECTION_ID, ...sharedSectionBody(SHARED_SECTION_TEXT) };

/** Chip: Independent. Same shape, linked to nothing. */
const UNLINKED_SECTION = {
  id: 'section-independent-copy',
  ...sharedSectionBody('<p>This block belongs to this page and nothing else.</p>'),
  title: 'Local Notice',
};

/**
 * A SECOND row on the panel page, and the only thing it is for is having more
 * than one column.
 *
 * Several row controls exist only on a multi-column row — Column Gap, Column
 * Widths, Match Column Heights, and since 2026-09-15 Mobile Layout on the
 * Phone panel (task 86bc14pgq). The fixture's other row is `layout: 'single'`,
 * so every one of them was invisible to `check:panels`: it opened a Phone
 * panel, measured what it found, and reported a confident green over controls
 * the page could not render. That is the 2026-08-12 shape exactly — the check
 * measures what it can see, and what it cannot see it calls fine.
 *
 * Plain otherwise, with ONE exception: the right cell's heading is a single
 * unbroken word, because a cell's controls running off the row card only
 * shows when something in the cell is wider than the cell (task 86bcgjy02).
 */
/*
 * A LAYERED GRADIENT on the row and on its cell (task 86bctde1m), so the
 * Gradient Layers group renders in both editors and gets measured. Its rows —
 * a layer's type, a radial's shape, size and centre, every stop's colour and
 * position — exist only while the background is a gradient that HAS layers;
 * on the two-colour gradients above the group is one "Use Layers" button,
 * which always agrees with itself. Two layers, one radial and one linear, so
 * both kinds of row are on the page at once.
 */
const PANEL_CHECK_GRADIENT_LAYERS = [
  {
    kind: 'radial', shape: 'circle', x: 80, y: 18,
    stops: [{ color: '#00e5ff', alpha: 16, position: 0 }, { color: '#000000', alpha: 0, position: 42 }],
  },
  {
    kind: 'linear', angle: 110,
    stops: [
      { color: '#020307', alpha: 100, position: 0 },
      { color: '#030a13', alpha: 100, position: 46 },
      { color: '#03111e', alpha: 100, position: 100 },
    ],
  },
];

const PANEL_CHECK_GRADIENT_LAYERS_SECTION = {
  id: 'section-panel-lattice-check-gradient-layers',
  title: 'Panel Lattice Check — gradient layers',
  layout: 'single',
  locked: false,
  alignment: 'left',
  widthMode: 'contained',
  background: { mode: 'gradient', color: '#020307', color2: '#03111e', gradientAngle: 110, gradientLayers: PANEL_CHECK_GRADIENT_LAYERS },
  cellBackgrounds: {
    main: { mode: 'gradient', color: '#020307', color2: '#03111e', gradientAngle: 110, gradientLayers: PANEL_CHECK_GRADIENT_LAYERS },
  },
  modules: [
    { id: 'panel-gradient-layers-text', type: 'text', text: '<p>Over a layered gradient</p>', column: 'main', settings: {} },
  ],
};

const PANEL_CHECK_MULTI_COLUMN_SECTION = {
  id: 'section-panel-lattice-check-columns',
  title: 'Panel Lattice Check — two columns',
  layout: 'two-column',
  locked: false,
  alignment: 'left',
  widthMode: 'contained',
  // Non-default, so the Phone panel has something to show as a per-device
  // override chip beside the controls being measured.
  columnGap: '24',
  // A text module beside a heading, the shape of the Normie row whose right
  // cell ran off the row card (task 86bcgjy02). The heading is one unbroken
  // word, wider than the cell at every width the check runs: a bare `auto`
  // track anywhere between the cell and the module grows to it, and takes the
  // Content bar, Save Cell, Saved Modules and the module's toolbar with it.
  // `check:panels` measures that those controls stay inside the cell.
  modules: [
    { id: 'panel-columns-left', type: 'text', text: '<p>Left column</p>', column: 'left', settings: {} },
    // A Button in a half-width cell, linked to an outside address so its
    // Link picker opens in Custom mode with its address box showing. In a
    // column this narrow the panel used to stay full width: Link and Text ran
    // past the cell and the address box was drawn wholly outside it, where
    // the operator could not see it (task 86bchyhje). check:panels measures
    // that every settings control here stays inside the cell.
    {
      id: 'panel-columns-left-button', type: 'button', column: 'left', name: 'Outside Link',
      text: 'Reserve a court',
      // Glow ticked so check:panels measures its Colour / Size / Strength
      // fields, which only show while it is on (task 86bctde3a).
      settings: {
        href: 'https://www.example.com/reservations', alignment: 'left',
        buttonGlow: 'true', buttonGlowColor: '#00d9ff', buttonGlowSize: '22', buttonGlowStrength: '40',
      },
    },
    {
      id: 'panel-columns-right', type: 'heading', column: 'right', settings: {},
      text: 'Rightcolumnheadingwithoneunbrokenwordthatcannotwrapanywhereatallsoitiswiderthananycellcanbe',
    },
  ],
};

/** Content chosen to break layouts, not to look plausible. */
const buildPages = (ids) => [
  ['Meet Brent Wellman, Junior Tennis Director of Delray Champions Junior Tennis & High Performance in Delray',
   'meet-brent-wellman-junior-tennis-director-of-delray-champions-junior-tennis-high-performance-in-delray'],
  ['The Delray Tennis Center is Looking for Players for our Women’s Team Tennis in all Divisions from 1-7',
   'the-delray-tennis-center-is-looking-for-players-for-our-womens-team-tennis-in-all-divisions-from-1-7'],
  ['Ürün Kataloğu — Übergrößen & Zubehör für Frühjahr', 'urun-katalogu-ubergrossen-zubehor-fur-fruhjahr'],
  ['Averyveryveryverylongunbrokenwordthatcannotwrapanywhere', 'unbrokenwordslugthatcannotwrapanywhereatall'],
  ['', 'empty-name-row'],
  ['Short', 's'],
  ['Court Fees', 'course-fees'],
  ['Panel Lattice Check', 'panel-lattice-check', [
    buildPanelCheckSection(ids),
    // Before the two-column row, never after it: check_panels switches the
    // LAST row to its Phone panel and relies on that row having two columns.
    PANEL_CHECK_GRADIENT_LAYERS_SECTION,
    PANEL_CHECK_MULTI_COLUMN_SECTION,
  ]],
  // Two pages follow the same master, so the lineage line reads "2 pages" and
  // exercises the plural path rather than the "1 page" special case.
  ['Block States', 'block-states', [
    sharedSectionCopy('section-following-copy', SHARED_SECTION_TEXT),
    sharedSectionCopy('section-changed-copy', '<p>Hand-edited here, on this page only.</p>'),
    UNLINKED_SECTION,
  ]],
  ['Block States (second follower)', 'block-states-second', [
    sharedSectionCopy('section-following-copy-2', SHARED_SECTION_TEXT),
  ]],
];

async function findOwnerUserId() {
  const table = String(process.env.SUPABASE_AUTH_USERS_TABLE || 'app_auth_users').trim();
  const res = await sbQuery({
    method: 'GET', table,
    query: `select=id,email&email=eq.${encodeURIComponent(OWNER_EMAIL)}&limit=1`,
  });
  if (!res.ok) throw new Error(`look up ${OWNER_EMAIL}: ${res.error}`);
  const row = (res.data || [])[0];
  if (!row) throw new Error(`No local user ${OWNER_EMAIL}. Sign in once against the local app first.`);
  return String(row.id);
}

async function findFixtureProject(userId) {
  const res = must(await projectsStore.listProjectsForUser(userId), 'list projects');
  const list = Array.isArray(res) ? res : res.projects || [];
  return list.find((p) => p.name === PROJECT_NAME) || null;
}

const userId = await findOwnerUserId();
let project = await findFixtureProject(userId);

if (!project) {
  project = must(
    await projectsStore.createProjectForUser(
      { name: PROJECT_NAME, description: 'Deliberately awful content for the UI layout checks.' },
      userId
    ),
    'create fixture project'
  );
  // createProjectForUser may return {project} or the row itself.
  project = project.project || project;
  console.log(`created fixture project ${project.id}`);
} else {
  console.log(`reusing fixture project ${project.id}`);
}

/**
 * The two CRM panels are the only ones in the sweep whose fields live behind
 * a DATABASE row instead of a setting. `crm-form` renders its whole "Form
 * Appearance" block only once `crmFormId` names a form that exists, and
 * `crm-contacts-table` needs a config id for the same reason — so a fixture
 * that seeds neither leaves both panels at four visible controls and the
 * check reports a confident pass over the empty box.
 *
 * Written through the same stores the app uses, so the rows are tenanted the
 * way `scopedInsertRow` tenants them; the id is read back rather than assumed
 * (CLAUDE.md landmine 12 — an insert reporting success is not evidence the
 * row carries a project).
 */
async function ensureCrm(projectId, userId) {
  const scope = { projectId, userId };
  const CONFIG_NAME = 'UI Harness CRM';
  const FORM_NAME = 'UI Harness Contact Form';

  const configs = await crmConfigStore.listConfigs(scope);
  let config = (configs || []).find((c) => c.name === CONFIG_NAME) || null;
  if (!config) {
    config = await crmConfigStore.createConfig({
      name: CONFIG_NAME,
      standardFields: ['email', 'first_name', 'last_name', 'phone'],
      customFields: [
        { key: 'ntrp_rating', label: 'NTRP Rating', type: 'text', required: false },
        { key: 'preferred_court_surface', label: 'Preferred Court Surface', type: 'text', required: false },
      ],
    }, scope);
  }
  if (!config?.id) {
    console.error('  could not create the fixture CRM config — the two CRM panels will seed empty.');
    return { crmConfigId: '', crmFormId: '' };
  }

  const forms = await crmFormsStore.listForms(config.id, scope);
  let form = (forms || []).find((f) => f.name === FORM_NAME) || null;
  if (!form) {
    form = await crmFormsStore.createForm({
      crmConfigId: config.id,
      name: FORM_NAME,
      heading: LONG,
      submitLabel: 'Send it to the front desk',
      successMessage: 'Thank you — the desk has your details.',
      accentColor: '#0f4f8f',
      styles: { labelPosition: 'above' },
      fields: [
        { key: 'email', label: 'Email', type: 'email', required: true },
        { key: 'first_name', label: 'First Name', type: 'text', required: true, width: 'half' },
        { key: 'ntrp_rating', label: 'NTRP Rating', type: 'text', required: false },
      ],
    }, scope);
  }
  if (!form?.id) {
    console.error('  could not create the fixture CRM form — the crm-form panel will seed empty.');
    return { crmConfigId: config.id, crmFormId: '' };
  }
  // Labels above (SC-860): the panel lists a Full / Half width row per
  // question only in that layout, so a fixture left with labels beside would
  // measure the Form Appearance column without them and report OK on rows it
  // never saw. Patched onto an existing fixture form, and read back.
  if (form.styles?.labelPosition !== 'above') {
    const patched = await crmFormsStore.updateForm(form.id, { stylesPatch: { labelPosition: 'above' } }, scope);
    if (patched?.styles?.labelPosition !== 'above') {
      console.error('  could not set the fixture CRM form\'s labels above — the question width rows will not be measured.');
    }
  }
  return { crmConfigId: config.id, crmFormId: form.id };
}

/**
 * A published post for the Related Posts picker row to point at (SC-1035).
 * Without one the picked row resolves "unavailable" and the sweep never sees a
 * resolved card. Looked up by title first so a re-run does not add another.
 */
async function ensureRelatedPost(projectId, userId) {
  const scope = { projectId, userId };
  const TITLE = 'UI Harness Related Post';
  const listed = await blogPostsStore.listPosts({ status: 'published', limit: 100 }, scope);
  const rows = Array.isArray(listed) ? listed : listed?.posts || listed?.data || [];
  let post = rows.find((p) => p.title === TITLE) || null;
  if (!post) {
    post = await blogPostsStore.createPost({ title: TITLE, status: 'published', body: '<p>Seeded for the layout checks.</p>' }, scope);
    post = post?.post || post?.data || post;
  }
  if (!post?.id) console.error('  could not create the fixture blog post — the Related Posts picker row will seed as unavailable.');
  return post?.id || '';
}

const ids = CLEAN
  ? { crmConfigId: '', crmFormId: '', relatedPostId: '' }
  : { ...(await ensureCrm(project.id, userId)), relatedPostId: await ensureRelatedPost(project.id, userId) };
if (!CLEAN) console.log(`CRM fixture: config ${ids.crmConfigId || '(none)'}, form ${ids.crmFormId || '(none)'}`);

const pagesTable = tableConfig().builderPages;
const savedSectionsTable = tableConfig().builderSavedSections;
const existing = must(
  await sbQuery({
    method: 'GET', table: pagesTable,
    query: `select=id,slug&project_id=eq.${encodeURIComponent(project.id)}&limit=500`,
  }),
  'list fixture pages'
);

if (CLEAN) {
  for (const row of existing) {
    await sbQuery({ method: 'DELETE', table: pagesTable, query: `id=eq.${row.id}` });
  }
  console.log(`deleted ${existing.length} fixture page(s). Done.`);
  process.exit(0);
}

/**
 * The saved-section master the Block States page follows.
 *
 * Rewritten on every seed for the same reason the check page is: a master
 * somebody hand-edited locally would make the Following copy read as Changed,
 * and the fixture would then be measuring the opposite of what it claims.
 *
 * BOTH project_id and owner_user_id are stamped — a tenant-scoped table that
 * carries only one of them takes rows with no tenant at all (CLAUDE.md
 * landmine 12), and this table has both columns precisely so it does not.
 */
async function seedSharedSectionMaster() {
  const row = {
    id: SHARED_SECTION_ID,
    name: SHARED_SECTION_NAME,
    section: SHARED_SECTION_MASTER,
    project_id: project.id,
    owner_user_id: userId,
    updated_at: new Date().toISOString(),
  };
  const found = await sbQuery({
    method: 'GET', table: savedSectionsTable,
    query: `select=id&id=eq.${encodeURIComponent(SHARED_SECTION_ID)}&limit=1`,
  });
  if (!found.ok) {
    console.error(`  failed to look up the shared section master: ${found.error}`);
    return false;
  }
  const res = (found.data || []).length
    ? await sbQuery({
        method: 'PATCH', table: savedSectionsTable,
        query: `id=eq.${encodeURIComponent(SHARED_SECTION_ID)}`, body: row,
      })
    : await sbQuery({ method: 'POST', table: savedSectionsTable, body: row });
  if (!res.ok) {
    console.error(`  failed to seed the shared section master: ${res.error}`);
    return false;
  }
  return true;
}

const sharedSectionSeeded = await seedSharedSectionMaster();

/**
 * Pages are written as `{ sections: [...] }`, NOT as a bare array.
 *
 * Both shapes load and render, which is what makes the bare one dangerous:
 * `coerceLayoutInput` (lib/builder/document.js) only rescues the fields
 * `normalizeLayoutSections` whitelists away — `savedSectionId`, `canonical`,
 * `locked`, the saved-module links — when the input is the wrapped shape.
 * Seeded as a bare array, a section written here as a canonical copy comes
 * back from the server with no lineage at all and every block header reads
 * "Independent". The fixture has to be the shape production actually stores.
 */
const bySlug = new Map(existing.map((r) => [r.slug, r]));
let created = 0;
let refreshed = 0;
for (const [name, slug, sections = []] of buildPages(ids)) {
  const row = bySlug.get(slug);
  if (row) {
    // A page that carries modules is REWRITTEN on every seed. The empty
    // pages exist only to be listed, so leaving them alone protects any
    // hand-made edits; the check page is a fixture and must be exactly
    // what this file says, or the panel check silently measures something
    // else — which is how Heading went unmeasured on 2026-08-11.
    if (!sections.length) continue;
    const res = await sbQuery({
      method: 'PATCH', table: pagesTable, query: `id=eq.${row.id}`,
      body: { layout_sections: { sections }, updated_at: new Date().toISOString() },
    });
    if (!res.ok) { console.error(`  failed to refresh ${slug}: ${res.error}`); continue; }
    refreshed += 1;
    continue;
  }
  const res = await sbQuery({
    method: 'POST', table: pagesTable, query: 'select=id',
    body: {
      name, slug, project_id: project.id, template_kind: 'modular',
      is_published: true, layout_sections: { sections }, updated_at: new Date().toISOString(),
    },
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) { console.error(`  failed ${slug}: ${res.error}`); continue; }
  created += 1;
}

/**
 * Studio footage for Assets › Footage (Studio 8/8, 86bbjv68z).
 *
 * Without rows the screen renders its "No footage yet" sentence, which fits
 * any viewport — so check:screens would pass without ever measuring a table.
 * The content is shaped the way the pipeline really leaves it: a long session
 * title that has to wrap, files with no device lane yet (5/8 has not probed
 * them), files with no recording date (the screen falls back and marks it),
 * one with no Drive id at all, and a Drive id that will not resolve locally —
 * both of which must render the placeholder, never a broken image.
 *
 * The File column (86bcdejzy) gets every shape it has: a long name that must
 * wrap rather than push the table off the screen, a name with no Drive copy
 * (plain text and "not from Drive", never a dead link), a Drive file not
 * downloaded yet ("Open in Drive"), and a file with neither.
 *
 * Transcripts (86bcdek0e): the hour-long file gets ~1,000 lines — what an hour
 * of speech really is — including one unbroken run of characters that must
 * wrap rather than widen the page; one file failed with a reason, one has no
 * sound. Plates and the rest have none, so every state the column can say is
 * on screen. check:screens opens the long one at every width (its
 * `open` step), so the transcript view is measured, not just the table.
 * Its line 8 is also the only one that says "link": check:screens searches
 * for it (86bcdek0z), so the search results are measured with the longest
 * file name and the unbroken URL line together.
 *
 * Idempotent by content hash: the hash is unique per project, so a re-seed
 * finds each file instead of duplicating it. A transcript write is a full
 * replacement, so re-seeding it changes nothing either.
 */
const FIXTURE_TRANSCRIPTS = {
  'fixture-footage-01': () => {
    const segments = [];
    for (let i = 0; i < 1000; i += 1) {
      const start = i * 3.7;
      const text = i === 7
        ? `Here is the link we read out: ${'https://example.com/'.concat('a'.repeat(180))}`
        : `Line ${i + 1}: keep the racket face square through contact, then let the follow-through finish high over the shoulder.`;
      segments.push({ start, end: start + 3.6, text });
    }
    return { state: 'done', language: 'en', model: 'fixture', text: segments.map((x) => x.text).join(' '), segments };
  },
  'fixture-footage-02': () => ({ state: 'no_audio' }),
  'fixture-footage-05': () => ({
    state: 'failed',
    reason: 'whisper-cli exited 1: the audio track could not be decoded (fixture)',
  }),
};

/**
 * Reel Spinner's scored moments (Reel Spinner 2e, SC-830), on the hour-long
 * file: a summary, a long unbroken quote that must wrap, and a fingerprint no
 * current notes can match, so the Moments view shows its "scored against older
 * notes" line and the Score again button — the states worth measuring.
 * A full replacement, so a re-seed changes nothing.
 */
const FIXTURE_MOMENTS = {
  'fixture-footage-01': () => ({
    status: 'done',
    summary: 'Saturday match-play: the tiebreak call-out and the follow-through drill are the two clips worth sharing.',
    briefFingerprint: 'fixture-older-notes',
    model: 'fixture',
    runStartedAt: new Date(Date.now() - 60 * 1000).toISOString(),
    moments: [
      { start_s: 754, end_s: 790.5, score: 91, project: 'Delray Beach Tennis Center', mood: 'warm', reasons: ['Says the junior programme\'s promise in one sentence.', 'Clear sound, no one talking over it.'], quote: 'Every kid who walks onto court one gets the same coaching we give the ranked players.' },
      { start_s: 25.9, end_s: 52, score: 74, project: 'Delray Beach Tennis Center', mood: 'light', reasons: ['A visible before-and-after on the forehand.'], quote: `Watch the follow-through here: ${'finish-high-over-the-shoulder-'.repeat(6)}` },
      { start_s: 3100, end_s: 3108, score: 42, project: '', mood: '', reasons: [], quote: '' },
    ],
  }),
};

async function seedStudioFootage(scope) {
  // Not `must`: a lookup's miss is `data: null`, and `must` answers
  // `res.data ?? res` — the whole envelope, which is truthy, so every miss
  // would read as a hit and nothing would ever be created.
  const lookup = (res, what) => {
    if (!res || res.ok === false) throw new Error(`${what}: ${res?.error || 'failed'}`);
    return res.data || null;
  };
  const shoots = [
    {
      title: `${LONG} — Saturday match-play filming, all three courts, two iPhones and the MacBook screen`,
      recordedAt: '2026-09-13T14:00:00Z',
      files: [
        { hash: 'fixture-footage-01', deviceLane: 'iphone', layerRole: 'subject', durationS: 3725.4, width: 3840, height: 2160, recordedAt: '2026-09-13T14:02:00Z', state: 'proxied', driveFileId: 'fixture-missing-drive-file-1', localPath: '/fixture/studio-cache/iphone/fixture-missing-drive-file-1/IMG_1962 — Saturday match-play, court one wide, full set with the warm-up and the tiebreak.MOV' },
        { hash: 'fixture-footage-02', deviceLane: 'iphone', layerRole: 'background', durationS: 3690, width: 1920, height: 1080, recordedAt: '2026-09-13T14:01:30Z', state: 'probed', localPath: '/fixture/studio-cache/iphone/local-only/IMG_1963.MOV' },
        { hash: 'fixture-footage-03', deviceLane: 'macbook', layerRole: 'plate', durationS: 612.25, width: 2880, height: 1800, state: 'downloaded', driveFileId: 'fixture-missing-drive-file-2' },
        { hash: 'fixture-footage-04', layerRole: 'reference', state: 'new' },
      ],
    },
    {
      title: 'Adult clinic — coach cam',
      recordedAt: '2026-09-06T09:30:00Z',
      files: [
        { hash: 'fixture-footage-05', deviceLane: 'ipad', layerRole: 'subject', durationS: 45.9, width: 1080, height: 1920, recordedAt: '2026-09-06T09:31:00Z', state: 'ready', driveFileId: 'fixture-missing-drive-file-3', localPath: '/fixture/studio-cache/ipad/fixture-missing-drive-file-3/coach-cam.mov' },
        { hash: 'fixture-footage-06', deviceLane: 'screen', layerRole: 'plate', durationS: 128, width: 1440, height: 900, state: 'failed' },
      ],
    },
  ];
  let made = 0;
  let found = 0;
  const idByHash = {};
  for (const shoot of shoots) {
    let session = lookup(await videoSessionsStore.findSessionByTitle(shoot.title, scope), 'find footage session');
    if (!session) {
      session = must(
        await videoSessionsStore.createSession({ title: shoot.title, recordedAt: shoot.recordedAt }, scope),
        'create footage session'
      );
    }
    for (const file of shoot.files) {
      const existing = lookup(await videoSourcesStore.findSourceByContentHash(file.hash, scope), 'find footage file');
      const transcript = FIXTURE_TRANSCRIPTS[file.hash];
      if (existing) {
        found += 1;
        idByHash[file.hash] = existing.id;
        if (transcript) {
          must(await videoTranscriptsStore.upsertTranscript(existing.id, transcript(), scope), 'transcript footage file');
        }
        if (FIXTURE_MOMENTS[file.hash]) {
          must(await videoMomentsStore.upsertMoments(existing.id, FIXTURE_MOMENTS[file.hash](), scope), 'score footage file');
        }
        // A fixture seeded before the File column existed has no localPath,
        // so the column would only ever measure its fallbacks. Fill it in.
        if (file.localPath && !existing.localPath) {
          must(await videoSourcesStore.updateSource(existing.id, { localPath: file.localPath }, scope), 'name footage file');
        }
        continue;
      }
      const { hash, ...rest } = file;
      const created = must(
        await videoSourcesStore.createSource({ sessionId: session.id, contentHash: hash, ...rest }, scope),
        'create footage file'
      );
      idByHash[hash] = created.id;
      if (transcript) {
        must(await videoTranscriptsStore.upsertTranscript(created.id, transcript(), scope), 'transcript footage file');
      }
      if (FIXTURE_MOMENTS[hash]) {
        must(await videoMomentsStore.upsertMoments(created.id, FIXTURE_MOMENTS[hash](), scope), 'score footage file');
      }
      made += 1;
    }
  }
  // What a recording cost in AI (SC-969): three calls on the long-named file,
  // one on a model with no rate, so the cell and its list are measured with a
  // real total and a "not priced" line. Added once.
  const costId = idByHash['fixture-footage-01'];
  const { readRecordingCosts } = require(path.join(ROOT, 'lib/studioRecordingCostStore.js'));
  const costs = lookup(await readRecordingCosts(scope), 'read recording costs');
  if (costId && !costs.bySource[String(costId).toLowerCase()]) {
    const { recordAiUsage } = require(path.join(ROOT, 'lib/aiUsage.js'));
    for (const [feature, model, promptTokens] of [
      ['studio_reel_moments', 'claude-sonnet-5-5', 21000],
      ['studio_youtube_copy', 'claude-sonnet-5-5', 1800],
      ['studio_recut', 'fixture-model-with-no-price-and-a-rather-long-name', 9000],
    ]) {
      const wrote = await recordAiUsage({
        provider: 'anthropic', model, feature, scope, subject: { sourceId: costId },
        usage: { promptTokens, completionTokens: 600, totalTokens: promptTokens + 600 },
      });
      if (!wrote?.recorded) throw new Error(`seed: the ${feature} usage row was not recorded`);
    }
  }
  // Reel Spinner 3b (SC-832): one pair lined up, one refused with its reason,
  // so the File column measures the long "recorded together with" lines.
  // Upserts, so a re-seed changes nothing.
  for (const [a, b, data] of FIXTURE_PAIRS) {
    if (!idByHash[a] || !idByHash[b]) continue;
    const pairData = typeof data === 'function' ? data(idByHash) : data;
    must(await videoAudioPairsStore.upsertAudioPair(idByHash[a], idByHash[b], pairData, scope), 'pair footage files');
  }
  // Reel Spinner 4c (SC-835): rough cuts for Footage › Rough cuts — a full
  // edit and a short waiting (the long file name, a moment with reasons),
  // and one already sent back with a long note, so the screen measures every
  // line it can draw. Found by kind and moment, so a re-seed changes nothing.
  for (const [hash, plans] of FIXTURE_EDITS) {
    if (!idByHash[hash]) continue;
    const have = lookup(await videoEditsStore.listEditsForSource(idByHash[hash], scope), 'list rough cuts') || [];
    for (const plan of plans) {
      if (have.some((e) => e.kind === plan.kind && (plan.kind === 'full' || e.momentIndex === plan.momentIndex))) continue;
      const created = must(await videoEditsStore.createEdit(idByHash[hash], {
        kind: plan.kind,
        keepRanges: plan.keepRanges,
        ...(plan.kind === 'short' ? { momentIndex: plan.momentIndex } : {}),
      }, scope), 'create rough cut');
      must(await videoEditsStore.moveEdit(created.id, 'rendering', {}, scope), 'render rough cut');
      must(await videoEditsStore.moveEdit(created.id, 'review', {
        roughCutDriveFileId: `fixture-rough-cut-${plan.kind}-${plan.momentIndex ?? 'full'}`,
        // The full edit carries a track so the card's music line has words to
        // show; the short has none, so "No music picked" is drawn too.
        ...(plan.kind === 'full' ? { musicTrack: 'inspired' } : {}),
      }, scope), 'review rough cut');
      if (plan.sendBack) {
        must(await videoEditsStore.reviewEdit(created.id, { status: 'sent_back', daneNote: plan.sendBack }, scope), 'send back rough cut');
      }
    }
  }
  // Video editor 2 of 6 (SC-974): one hand-made edit for Footage › Editor, with
  // the long file name, an overlay and a title card, so the timeline draws
  // every kind of row. Found by name, so a re-seed changes nothing.
  const handEditName = 'Match-play highlights — the tiebreak, the follow-through drill and the coach cam outro';
  const handEdits = lookup(await videoHandEditsStore.listHandEdits(200, scope), 'list hand-made edits') || [];
  if (idByHash['fixture-footage-01'] && idByHash['fixture-footage-05'] && !handEdits.some((e) => e.name === handEditName)) {
    must(await videoHandEditsStore.createHandEdit({
      name: handEditName,
      items: [
        { type: 'clip', source_id: idByHash['fixture-footage-01'], in_s: 754, out_s: 790.5 },
        { type: 'title_card', text: 'Delray Beach Tennis Center', seconds: 3 },
        { type: 'clip', source_id: idByHash['fixture-footage-05'], in_s: 2, out_s: 45.9, overlays: [{ text: 'Coach cam', start_s: 1, end_s: 5, position: 'bottom' }] },
      ],
    }, scope), 'create hand-made edit');
  }
  return { made, found };
}

const FIXTURE_EDITS = [
  ['fixture-footage-01', [
    { kind: 'full', keepRanges: [{ start_s: 0, end_s: 1800 }, { start_s: 1812.5, end_s: 3600 }] },
    { kind: 'short', momentIndex: 0, keepRanges: [{ start_s: 40, end_s: 70 }, { start_s: 71.5, end_s: 80 }] },
  ]],
  ['fixture-footage-05', [
    {
      kind: 'full',
      keepRanges: [{ start_s: 0, end_s: 40 }],
      sendBack: 'Start at the second sentence, take out the part about the weather, and keep the last laugh in — it is the best bit of the whole clip.',
    },
  ]],
];

const FIXTURE_PAIRS = [
  ['fixture-footage-01', 'fixture-footage-02', (ids) => ({
    status: 'done', offsetS: -30.12, driftS: 0.02, confidence: 0.88, audioSourceId: ids['fixture-footage-02'],
  })],
  ['fixture-footage-01', 'fixture-footage-05', { status: 'failed', error: 'drift', offsetS: 12.5, driftS: 0.31, confidence: 0.7 }],
];

let footageSeeded = null;
try {
  footageSeeded = await seedStudioFootage({ projectId: project.id, userId });
} catch (err) {
  console.error(`  failed to seed Studio footage: ${err.message}`);
}

/**
 * Target videos for Engage › YouTube Outreach (YouTube outreach 2/7,
 * 86bcda63z). Without rows the screen shows its "No target videos yet"
 * sentence, which fits any viewport — so check:screens would pass without
 * measuring a table. One row carries a title long enough to have to wrap and
 * a repeat schedule; the other is the minimal paste-and-save shape, paused.
 *
 * The YouTube lookup is replaced: the fixture must not depend on an API key
 * or the network. Idempotent by video id — a re-seed finds each one.
 */
async function seedYoutubeOutreach(scope) {
  const listed = await youtubeOutreachStore.listTargets(200, scope);
  if (!listed.ok) throw new Error(`list outreach targets: ${listed.error}`);
  const have = new Set(listed.data.map((t) => t.videoId));
  const videos = [
    {
      input: {
        videoUrl: 'https://www.youtube.com/watch?v=fixtureYT01',
        objective: 'drive_link', linkPolicy: 'if_natural', linkUrl: 'https://example.com/clinics',
        repeatMode: 'repeat', repeatEveryDays: 7, repeatMaxTimes: 4, priority: 'high',
      },
      details: { title: `${LONG} — full match highlights and coaching commentary`, channelName: 'Delray Beach Tennis Center Official Channel' },
    },
    {
      input: { videoUrl: 'https://www.youtube.com/watch?v=fixtureYT02', status: 'paused', priority: 'low' },
      details: { title: 'Serve clinic in five minutes', channelName: 'Coach cam' },
    },
  ];
  let made = 0;
  let found = 0;
  for (const video of videos) {
    const id = video.input.videoUrl.split('v=')[1];
    if (have.has(id)) { found += 1; continue; }
    const lookup = async () => ({ ok: true, data: { ...video.details, channelId: 'fixture', publishedAt: null, viewCount: 1234 } });
    must(await youtubeOutreachStore.createTarget(video.input, scope, { lookup }), 'create outreach target');
    made += 1;
  }

  // One draft waiting on the Approvals tab (YouTube outreach 4/7, 86bcda661),
  // long enough that its box and the "Followed" line must wrap. The AI and
  // YouTube reads are stand-ins, like the lookup above. Idempotent: skipped
  // when the target already has any comment.
  const relisted = must(await youtubeOutreachStore.listTargets(200, scope), 'relist outreach targets');
  const active = relisted.find((t) => t.videoId === 'fixtureYT01');
  let drafts = 0;
  if (active) {
    const history = await youtubeOutreachCommentsStore.listComments(200, scope, { targetId: active.id });
    if (!history.ok) throw new Error(`list outreach comments: ${history.error}`);
    if (!history.data.length) {
      const words = 'The way the second set turned on that one return game is exactly what we keep telling our junior players: '
        + 'the score matters less than the next ball. Which drill do you use to practise staying calm on break points?';
      must(await youtubeOutreachCommentsStore.writeDraftForTarget(active.id, scope, {
        generate: async () => ({ ok: true, text: JSON.stringify({ comment: words }) }),
        readVideo: async () => ({ description: '', topComments: [], note: '' }),
      }), 'write outreach draft');
      drafts = 1;
    }
  }
  // What the Mini posted (YouTube outreach 5/7, 86bcda68h): one comment of each
  // shape the Posted section draws — posted with a link and a screenshot,
  // failed with a reason, stuck mid-post for a hand check — plus an approved
  // one the worker is holding, with its reason. Driven through the same guarded
  // moves the worker makes, so a fixture row cannot be a shape the worker could
  // never write. Idempotent: skipped when the target already has comments.
  const sentTarget = relisted.find((t) => t.videoId === 'fixtureYT03')
    || must(await youtubeOutreachStore.createTarget(
      { videoUrl: 'https://www.youtube.com/watch?v=fixtureYT03', priority: 'normal' },
      scope,
      { lookup: async () => ({ ok: true, data: { title: 'Footwork ladder drills for club players', channelName: 'Coach cam', channelId: 'fixture', publishedAt: null, viewCount: 99 } }) }
    ), 'create posted-comments target');
  let sent = 0;
  const sentHistory = await youtubeOutreachCommentsStore.listComments(200, scope, { targetId: sentTarget.id });
  if (!sentHistory.ok) throw new Error(`list outreach comments: ${sentHistory.error}`);
  if (!sentHistory.data.length) {
    const approve = async (words) => {
      const draft = must(await youtubeOutreachCommentsStore.writeDraftForTarget(sentTarget.id, scope, {
        generate: async () => ({ ok: true, text: JSON.stringify({ comment: words }) }),
        readVideo: async () => ({ description: '', topComments: [], note: '' }),
      }), 'write outreach draft');
      return must(await youtubeOutreachCommentsStore.approveComment(draft.id, {}, scope), 'approve outreach draft');
    };
    const posted = await approve('The ladder pattern at the two minute mark is the one our juniors find hardest. Do you run it before or after hitting?');
    must(await youtubeOutreachCommentsStore.markPosting(posted.id, scope), 'take outreach comment');
    must(await youtubeOutreachCommentsStore.markPosted(posted.id, {
      url: 'https://www.youtube.com/watch?v=fixtureYT03&lc=UgxFixturePostedCommentAaABAg',
      screenshotUrl: '/images/logo_starcaster_600x200.png',
    }, scope), 'settle outreach comment posted');
    const failed = await approve('Great breakdown of the split step timing. We use a metronome app for this with our adult beginners.');
    must(await youtubeOutreachCommentsStore.markPosting(failed.id, scope), 'take outreach comment');
    must(await youtubeOutreachCommentsStore.markFailed(failed.id, {
      error: 'OpenClaw did not post it: The comment box was disabled on this video, so there was nowhere to type.',
    }, scope), 'settle outreach comment failed');
    const stuck = await approve('Thank you for filming this from behind the baseline, it makes the footwork so much easier to follow.');
    must(await youtubeOutreachCommentsStore.markPosting(stuck.id, scope), 'take outreach comment');
    must(await youtubeOutreachCommentsStore.flagForHandCheck(stuck.id, {
      error: 'OpenClaw: OpenClaw /v1/responses timed out after 300000ms — it may or may not have posted, so it will not be tried again. Check the video by hand.',
    }, scope), 'flag outreach comment for a hand check');
    const waiting = await approve('The recovery step after the wide forehand is the part I never see coached. Is that a drill you could film next?');
    must(await youtubeOutreachCommentsStore.noteWaiting(waiting.id,
      "Waiting for tomorrow's allowance — 1 of 1 comment a day already posted today (America/New_York).", scope), 'note why an outreach comment waits');
    sent = 4;
  }
  return { made, found, drafts, sent };
}

let outreachSeeded = null;
try {
  outreachSeeded = await seedYoutubeOutreach({ projectId: project.id, userId });
} catch (err) {
  console.error(`  failed to seed YouTube outreach targets: ${err.message}`);
}

/**
 * Ideas, Notes to engage with, and settings for Engage › Substack Notes
 * (Substack Notes 2/7, 86bcet6g7). Without rows both tabs show their empty
 * sentence and check:screens measures no table. One idea is long enough to
 * have to wrap; the engage rows cover all three choices. Idempotent by text
 * and link — a re-seed finds each one.
 */
async function seedSubstackNotes(scope) {
  const listed = await substackNotesStore.listItems(200, scope);
  if (!listed.ok) throw new Error(`list Substack Notes items: ${listed.error}`);
  const have = new Set(listed.data.map((i) => `${i.kind}|${i.ideaText}|${i.targetUrl}`));
  const items = [
    { kind: 'note', source: 'jotted', ideaText: 'Why the stars feel closer in winter' },
    { kind: 'note', source: 'topic', ideaText: `${LONG} — and what a winter night sky teaches about patience` },
    { kind: 'reply', targetUrl: 'https://substack.com/@fixture/note/c-1001', ideaText: 'Agree, and add the winter angle' },
    { kind: 'restack', targetUrl: 'https://substack.com/@fixture/note/c-1002' },
    { kind: 'like', targetUrl: 'https://substack.com/@fixture/note/c-1003' },
    // A draft waiting on the Approvals tab (3/7, 86bcet6pa), so the card has a box to measure.
    { kind: 'note', source: 'jotted', ideaText: 'Fixture: a drafted Note', draft: `${LONG}. Winter air is drier, so the stars look sharper tonight.` },
  ];
  let made = 0;
  let found = 0;
  for (const input of items) {
    if (have.has(`${input.kind}|${input.ideaText || ''}|${input.targetUrl || ''}`)) { found += 1; continue; }
    const { draft, ...create } = input;
    const created = must(await substackNotesStore.createItem(create, scope), 'create Substack Notes item');
    if (draft) {
      must(await substackNotesStore.updateItem(created.id, { draftText: draft, status: 'draft' }, scope), 'draft Substack Notes item');
    }
    made += 1;
  }
  must(await substackNotesStore.saveSettings({
    substackUrl: 'https://daneofearth.substack.com',
    topics: ['Night skies', 'Making music slowly'],
    avoidWords: ['hustle'],
  }, scope), 'save Substack Notes settings');
  return { made, found };
}

let substackSeeded = null;
try {
  substackSeeded = await seedSubstackNotes({ projectId: project.id, userId });
} catch (err) {
  console.error(`  failed to seed Substack Notes: ${err.message}`);
}

/**
 * Writers in every status for Acquire › Substack Miner (Substack Miner 4/7,
 * 86bcfprxq), so each filter has a table to measure: candidates with a long
 * name and many keywords (the row that has to wrap), one recommended by
 * several writers, one approved through the real approve path (so it has a
 * contact), and one rejected. Idempotent by handle — the store merges a
 * second find, and a status already reached is left alone.
 */
async function seedSubstackMiner(scope) {
  const writers = [
    { handle: 'fixture-night-skies', name: `${LONG} Newsletter`, description: 'Writes about the night sky, slowly.', keywordsHit: ['night skies', 'astronomy', 'slow living', 'stargazing', 'winter'], foundVia: 'web_search' },
    { handle: 'fixture-recommended', name: 'Much Recommended', keywordsHit: ['notes'], foundVia: 'recommendations', recommendedBy: ['fixture-night-skies', 'fixture-approved', 'someone-else'] },
    { handle: 'fixture-approved', name: 'Approved Writer', description: 'Seed: writes about how the Substack algorithm works', foundVia: 'seed' },
    { handle: 'fixture-rejected', name: 'Rejected Writer', foundVia: 'seed' },
  ];
  for (const input of writers) {
    must(await substackMinerStore.upsertCandidate(input, scope), 'save Substack Miner writer');
  }
  const listed = must(await substackMinerStore.listCandidates(1000, scope), 'list Substack Miner writers');
  const byHandle = new Map(listed.map((c) => [c.handle, c]));
  // The long row needs posts too, or the Latest posts / Also mentions columns
  // render empty and the table's 1280px fit is never measured with real
  // content in them (round-1 review of task 86bcuxwn5).
  const nightSkies = byHandle.get('fixture-night-skies');
  if (nightSkies) {
    must(await substackMinerStore.recordRecentPosts(nightSkies.id, {
      posts: [
        { title: `${LONG}: what the winter sky over the marsh taught me about patience, stargazing and slow living`, url: 'https://fixture-night-skies.substack.com/p/winter-sky', postedAt: '2026-10-21T12:00:00Z', subtitle: 'Notes on substack growth and astronomy' },
        { title: 'A short one', url: 'https://fixture-night-skies.substack.com/p/short', postedAt: '2026-10-14T12:00:00Z' },
        { title: 'Counting meteors from the porch', url: 'https://fixture-night-skies.substack.com/p/meteors', postedAt: '2026-10-07T12:00:00Z' },
      ],
    }, scope), 'save Substack Miner posts');
  }
  const approved = byHandle.get('fixture-approved');
  if (approved && approved.status === 'candidate') {
    must(await substackContactCapture.approveCandidate(approved.id, { status: 'approved' }, scope), 'approve Substack Miner writer');
  }
  const rejected = byHandle.get('fixture-rejected');
  if (rejected && rejected.status === 'candidate') {
    must(await substackMinerStore.updateCandidate(rejected.id, { status: 'rejected' }, scope), 'reject Substack Miner writer');
  }
  // Notes for the Outreach page's Find conversations table (SC-889), so it
  // has rows to measure at 1280/1440/1920: the approved writer's own Notes
  // (a long one cut between words, an unbroken run with no space in it) and
  // a Note a keyword search found on the long-named writer, who is not
  // approved, so its row carries all four icons. The writer's own Notes are
  // dated hours ago on EVERY run, because the list drops a Note older than 14
  // days; the found one keeps the date it was first found (the store ignores
  // a link it already has), so after two weeks only the approved rows remain.
  const ago = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();
  const approvedNow = must(await substackMinerStore.listCandidates(1000, scope), 'list Substack Miner writers').find((c) => c.handle === 'fixture-approved');
  if (approvedNow) {
    must(await substackMinerStore.recordRecentNotes(approvedNow.id, [
      { url: 'https://substack.com/@fixture-approved/note/c-900001', text: `How the Substack algorithm decides who sees a Note in the first hour, and why ${'replying early to the people who already read you matters more than posting more often. '.repeat(3)}`, postedAt: ago(4), replies: 3, likes: 20 },
      { url: 'https://substack.com/@fixture-approved/note/c-900002', text: '#substackgrowth/notes-algorithm/attention/slow-writing/reply-guy-energy-done-right', postedAt: ago(30), replies: 0, likes: 2 },
    ], scope), 'save Substack Notes for Find conversations');
  }
  if (nightSkies) {
    must(await substackMinerStore.recordFoundNotes(nightSkies.id, [
      { url: 'https://substack.com/@fixture-night-skies/note/c-900003', text: 'Tonight the marsh was so dark I could see the winter Milky Way for the first time in years.' },
    ], 'night skies', scope), 'save a keyword-found Substack Note');
  }
  must(await substackMinerStore.saveSettings({ keywords: ['night skies', 'substack growth'] }, scope), 'save Substack Miner keywords');
  return { total: writers.length };
}

/**
 * Rows for the Assets screen (86bcgjqeb). Without them the table holds no
 * data, every column is as narrow as its heading, and check:screens reports
 * a fit it never had to earn. The names are the shapes that broke it on
 * 2026-10-10: one unbroken filename joined with underscores (Dane's real
 * logo file, which is the one that pushed Size and Actions off the card),
 * one longer than 60 characters, and one with spaces. The first is a link,
 * the way a row with a stored URL renders. Idempotent by name.
 */
async function seedAssets(scope) {
  const assets = [
    { assetName: 'logo_starcaster_digital_presence_manager900x300.png', assetType: 'Image', category: 'Website Banner Image', location: 'https://www.starcaster.pro/images/alphire-wordmark.png', imageWidth: 900, imageHeight: 300, size: 48213, topic: 'Branding' },
    { assetName: 'delray_beach_tennis_center_junior_high_performance_academy_hero_banner_final_v3.jpg', assetType: 'Image', category: 'Feature Image', imageWidth: 3840, imageHeight: 2160, size: 2381904 },
    { assetName: `${LONG} — clinic flyer.pdf`, assetType: 'Lead Magnet', size: 912345 },
  ];
  const listed = await assetsStore.listAssets(scope);
  if (!listed.ok) throw new Error(`list assets: ${listed.error}`);
  const have = new Set((listed.data || []).map((row) => row.asset_name));
  let made = 0;
  for (const asset of assets) {
    if (have.has(asset.assetName)) continue;
    must(await assetsStore.createAsset(asset, scope), 'create asset');
    made += 1;
  }
  // Landmine 12: an insert can succeed with no tenant on it, and then the
  // screen reads empty. Read the rows back through the project scope.
  const after = await assetsStore.listAssets(scope);
  const seen = new Set((after.data || []).map((row) => row.asset_name));
  const missing = assets.filter((a) => !seen.has(a.assetName)).length;
  if (missing) throw new Error(`${missing} asset(s) were written but do not read back in this project`);
  return { made, found: assets.length - made };
}

let assetsSeeded = null;
try {
  assetsSeeded = await seedAssets({ projectId: project.id, userId });
} catch (err) {
  console.error(`  failed to seed assets: ${err.message}`);
}

/**
 * Channels for Engage › Outreach › YouTube › Find creators (SC-887), so its
 * table has rows to measure at 1280/1440/1920: the longest name the fixture
 * has (T-1 says it wraps, never truncates), a channel with a hidden
 * subscriber count, one with three videos (the "+2 more"), each kind of
 * suggestion, and one approved and two rejected, plus text with no space to break at in
 * a name, keyword, title and note. Idempotent by channel id —
 * the store merges a second find, and a decided channel is left alone.
 */
async function seedYoutubeCreators(scope) {
  const id = (n) => `UCfixture${String(n).padStart(15, '0')}`;
  const channels = [
    { channelId: id(1), name: `${LONG} Channel`, subscriberCount: 128400, keywordsHit: ['tennis', 'junior tennis', 'coaching', 'fitness'],
      latestVideos: [{ videoId: 'fixtureVid1', title: `${LONG}: a whole morning of junior drills, start to finish` }, { videoId: 'fixtureVid2', title: 'Serve practice' }, { videoId: 'fixtureVid3', title: 'Footwork' }],
      suggestion: { action: 'approved', reasons: [], confidence: 'high', why: 'Every recent video is about coaching juniors.' } },
    { channelId: id(2), name: 'Hidden Count Tennis', subscriberCount: null, keywordsHit: ['tennis'], latestVideos: [{ videoId: 'fixtureVid4', title: 'Rally' }],
      suggestion: { action: 'rejected', reasons: [], confidence: 'low', why: 'Mostly product reviews.' } },
    { channelId: id(3), name: 'No Suggestion Yet', subscriberCount: 950, keywordsHit: ['coaching'], latestVideos: [] },
    { channelId: id(4), name: 'Approved Channel', subscriberCount: 5200, keywordsHit: ['tennis'], latestVideos: [], decide: 'approved' },
    { channelId: id(5), name: 'Rejected Channel', subscriberCount: 40, keywordsHit: ['fitness'], latestVideos: [], decide: 'rejected' },
    // Text with no spaces to break at, the shape real decisions and titles
    // take ("self-help/men's advice framing", a #hashtag in a title). Before SC-887's third round a
    // slash-joined run like this could not wrap, held its column open, and
    // pushed the Actions icons out of the card at 1280.
    // One undecided (the table opens on Undecided, so this is the one the
    // screen check sees) and one rejected whose note lands in Status.
    { channelId: id(8), name: 'Consciousness/Nonduality/Awakening Collective', subscriberCount: 3100, keywordsHit: ['consciousness/nonduality/awakening'],
      latestVideos: [{ videoId: 'fixtureVid5', title: 'Nonduality explained #NondualityConsciousnessSelfInquiryAwakening' }],
      suggestion: { action: 'rejected', reasons: [], confidence: 'medium', why: 'Self-help/men\'s-advice framing.' } },
    { channelId: id(7), name: 'Rejected With A Note', subscriberCount: 870, keywordsHit: ['fitness'], latestVideos: [], decide: 'rejected',
      note: "self-help/men's-advice/consciousness/nonduality framing, not a fit" },
  ];
  for (const c of channels) {
    const { suggestion, decide, note, ...input } = c;
    const saved = must(await youtubeCreatorsStore.upsertCreator({ ...input, channelUrl: `https://www.youtube.com/channel/${c.channelId}`, foundVia: 'keyword_search' }, scope), 'save YouTube creator');
    if (saved.status !== 'candidate') continue;
    if (suggestion) must(await youtubeCreatorsStore.recordSuggestion(saved.id, suggestion, scope), 'save YouTube creator suggestion');
    if (decide) must(await youtubeCreatorsStore.decideCreator(saved.id, { status: decide, ...(note ? { note } : {}) }, scope), 'decide YouTube creator');
  }
  // Landmine 12: read the rows back through the project scope.
  const listed = must(await youtubeCreatorsStore.listCreators(1000, scope), 'list YouTube creators');
  const seen = new Set(listed.map((c) => c.channelId));
  const missing = channels.filter((c) => !seen.has(c.channelId)).length;
  if (missing) throw new Error(`${missing} YouTube creator(s) were written but do not read back in this project`);
  // Comments on the approved channel's videos, for Find conversations
  // (SC-888), so its table has rows to measure at 1280/1440/1920: a long
  // comment (cut between words, full text on hover), an unbroken run with no
  // space in it, a long video title, and a video with no comments (its row
  // keeps Comment on the video reachable). Dated hours ago on EVERY run,
  // because the list drops a comment older than 14 days.
  const approved = listed.find((c) => c.channelId === id(4));
  if (approved) {
    const ago = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();
    const author = (n, name) => ({ authorName: name, authorChannelUrl: `https://www.youtube.com/channel/UCfixtureAuthor${n}`, authorChannelId: `UCfixtureAuthor${n}` });
    must(await youtubeCreatorsStore.recordCommentsRead(approved.id, { videos: [
      { videoId: 'fixtureCnv1', title: `${LONG}: what junior players ask about their first tournament, answered #JuniorTennisTournamentPrep`, publishedAt: ago(30), comments: [
        { commentId: 'UgxFixture1', text: `Where does a nervous twelve-year-old put their attention between points? ${'My daughter freezes every time she loses a long rally and I never know what to tell her afterwards. '.repeat(3)}`, likes: 41, replies: 0, publishedAt: ago(5), ...author(1, `${LONG} Parent`) },
        { commentId: 'UgxFixture2', text: '#consciousness/nonduality/awakening/self-inquiry/presence-in-sport-and-everyday-life', likes: 2, replies: 1, publishedAt: ago(9), ...author(2, 'Unbroken/Text/Viewer') },
        { commentId: 'UgxFixture3', text: 'Great drills, thank you.', likes: 7, replies: 0, publishedAt: ago(20), ...author(3, 'Short Comment') },
      ] },
      { videoId: 'fixtureCnv2', title: 'Serve practice', publishedAt: ago(50), comments: [] },
    ] }, scope), 'save YouTube conversations');
  }
  return { total: channels.length };
}

/**
 * Reddit's Find conversations (SC-891): two approved subreddits and posts in
 * them, so the table has rows to measure at 1280/1440/1920 — a long title, an
 * unbroken run with no space in it, a post with comments read (its expand
 * icon shows rows beneath it) and one not read yet. Dated hours ago on EVERY
 * run, because the list drops a post older than 14 days.
 */
async function seedRedditConversations(scope) {
  const added = must(await redditWatchStore.addSubreddits([
    { name: 'polymath', why: 'Generalists comparing notes.' },
    { name: 'consciousness_studies', why: 'Long name, to fill the Subreddit column.' },
  ], scope), 'add fixture subreddits');
  const subs = must(await redditWatchStore.listSubreddits(1000, scope), 'list subreddits');
  for (const name of ['polymath', 'consciousness_studies']) {
    const sub = subs.find((x) => x.name === name);
    if (!sub) throw new Error(`r/${name} was added but does not read back in this project (added: ${added.added.length})`);
    if (sub.status !== 'approved') must(await redditWatchStore.decideSubreddit(sub.id, 'approved', scope), `approve r/${name}`);
  }
  const ago = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();
  const posts = [
    { postId: 'fixrd1', subreddit: 'polymath', title: `${LONG}: how do generalists decide what to learn next when everything is interesting?`, body: 'I keep starting things. '.repeat(20), author: 'curious_generalist', postedAt: ago(3), score: 214, numComments: 57, keyword: 'generalist' },
    { postId: 'fixrd2', subreddit: 'consciousness_studies', title: '#consciousness/nonduality/awakening/self-inquiry/presence-in-everyday-life', body: '', author: 'Unbroken_Text_Poster_With_A_Long_Name', postedAt: ago(20), score: 9, numComments: 3, keyword: 'consciousness/nonduality/awakening' },
    { postId: 'fixrd3', subreddit: 'polymath', title: 'Short one', body: 'Comments not read yet.', author: 'quiet', postedAt: ago(40), score: 1, numComments: 4, keyword: 'polymath' },
  ];
  must(await redditWatchStore.savePosts(posts, scope), 'save Reddit posts');
  must(await redditWatchStore.saveComments('fixrd1', [
    { id: 'fixc1', author: 'LongWindedCommenter', body: `Pick the thing that makes the other things easier. ${'Writing did that for me, because it forced me to notice what I actually understood. '.repeat(3)}`, score: 88 },
    { id: 'fixc2', author: 'brief', body: 'Follow the itch.', score: 12 },
  ], scope), 'save Reddit comments');
  // Landmine 12: read the rows back through the project scope.
  const listed = must(await redditWatchStore.listPosts(1000, scope), 'list Reddit posts');
  const missing = posts.filter((p) => !listed.some((r) => r.postId === p.postId)).length;
  if (missing) throw new Error(`${missing} Reddit post(s) were written but do not read back in this project`);
  return { total: posts.length };
}

let redditSeeded = null;
try {
  redditSeeded = await seedRedditConversations({ projectId: project.id, userId });
} catch (err) {
  console.error(`  failed to seed Reddit conversations: ${err.message}`);
}

let creatorsSeeded = null;
try {
  creatorsSeeded = await seedYoutubeCreators({ projectId: project.id, userId });
} catch (err) {
  console.error(`  failed to seed YouTube creators: ${err.message}`);
}

/**
 * Subreddits for Engage › Outreach › Reddit › Find creators (SC-890), so its
 * table has rows to measure at 1280/1440/1920: the longest name a subreddit
 * can have (21 characters), a long reason and a long self-promotion rule
 * (both cut at three lines), one watched with a good read, one whose read
 * failed, one signed out, and one rejected. Idempotent by name — the store
 * keeps a subreddit already on the list, decision included.
 */
async function seedRedditSubreddits(scope) {
  const rows = [
    { name: 'abcdefghijklmnopqrstu', why: `${LONG} — generalists and polymaths compare notes on learning many fields at once, and long-form self-posts do well here.` },
    { name: 'polymath', why: 'Generalists talk here.', decide: 'approved',
      read: { state: 'read', seen: 25, kept: 4, promotionRule: 'No self-promotion outside the weekly Share Your Work thread; links to your own blog, newsletter or channel are removed and repeat posters are banned without warning.' } },
    { name: 'philosophy', why: 'Long discussions about consciousness.', decide: 'approved', read: { state: 'failed', error: 'Reddit answered 429 Too Many Requests; the Mini tries again on its next pass.' } },
    { name: 'nonduality', why: 'Exactly the topic.', decide: 'approved', read: { state: 'signed_out' } },
    { name: 'getrichquick', why: 'Mostly spam.', decide: 'rejected' },
  ];
  must(await redditWatchStore.addSubreddits(rows.map(({ name, why }) => ({ name, why })), scope, { suggestedBy: 'ai' }), 'add subreddits');
  const listed = must(await redditWatchStore.listSubreddits(1000, scope), 'list subreddits');
  const byName = new Map(listed.map((r) => [r.name, r]));
  for (const r of rows) {
    const saved = byName.get(r.name);
    if (!saved) throw new Error(`r/${r.name} was written but does not read back in this project`);
    if (r.decide && saved.status === 'candidate') must(await redditWatchStore.decideSubreddit(saved.id, r.decide, scope), `decide r/${r.name}`);
    if (r.read && !saved.lastReadState) must(await redditWatchStore.recordRead(saved.id, r.read, scope), `record a read of r/${r.name}`);
  }
  return { total: rows.length };
}

let subredditsSeeded = null;
try {
  subredditsSeeded = await seedRedditSubreddits({ projectId: project.id, userId });
} catch (err) {
  console.error(`  failed to seed Reddit subreddits: ${err.message}`);
}

/**
 * A booking calendar for the Booking Manager (SC-910), so the screen opens on
 * real content rather than "No booking calendar yet": two ranges on one day,
 * a day off, a blocked date, and two upcoming bookings — one linked to a CRM
 * contact id, one with the longest visitor name the fixture has and no
 * contact. Idempotent: one calendar per project; bookings only when it has
 * none still to come.
 */
async function seedBookingCalendar(scope) {
  const listed = must(await bookingStore.listCalendars(10, scope), 'list booking calendars');
  let calendar = listed[0];
  if (!calendar) {
    calendar = must(await bookingStore.createCalendar({
      name: 'Strategy call',
      weeklyHours: {
        mon: [{ start: '09:00', end: '12:00' }, { start: '13:00', end: '17:00' }],
        tue: [{ start: '09:00', end: '17:00' }], wed: [{ start: '09:00', end: '17:00' }],
        thu: [{ start: '09:00', end: '17:00' }], fri: [],
      },
      blockedDates: ['2026-12-25'],
      messaging: { heading: 'Book a call', intro: 'Pick a time that suits you.', confirmation: 'See you then!' },
    }, scope), 'create booking calendar');
  }
  const now = Date.now();
  const upcoming = must(await bookingStore.listBookings(50, calendar.id, { from: new Date(now).toISOString(), status: 'booked' }, scope), 'list bookings');
  let made = 0;
  if (!upcoming.length) {
    const at = (days, hourUtc) => {
      const d = new Date(now + days * 86400000);
      d.setUTCHours(hourUtc, 0, 0, 0);
      return d;
    };
    const rows = [
      { start: at(3, 16), name: 'Ada Lovelace', email: 'ada@example.test', crmContactId: 'fixture-contact-ada' },
      { start: at(5, 17), name: LONG, email: 'a.very.long.address.with.no.space.to.break.at@an-example-domain.test', crmContactId: '' },
    ];
    for (const r of rows) {
      must(await bookingStore.createBooking(calendar.id, {
        startsAt: r.start.toISOString(),
        endsAt: new Date(r.start.getTime() + 30 * 60000).toISOString(),
        visitorName: r.name, visitorEmail: r.email, crmContactId: r.crmContactId,
        visitorNote: 'Would like to talk about the spring programme.',
      }, scope), 'create booking');
      made += 1;
    }
  }
  // Landmine 12: read back through the project scope, not the insert's word.
  const after = must(await bookingStore.listBookings(50, calendar.id, {}, scope), 'read bookings back');
  if (after.length < made) throw new Error('bookings were written but do not read back in this project');
  return { calendarId: calendar.id, made, total: after.length };
}

let bookingSeeded = null;
try {
  bookingSeeded = await seedBookingCalendar({ projectId: project.id, userId });
} catch (err) {
  console.error(`  failed to seed the booking calendar: ${err.message}`);
}

/**
 * Settings › Projects › (fixture) › Email (SC-928): two received addresses,
 * one on with an address long enough to wrap and one switched off, and a
 * delivery on each, forwarded and refused, so the card has a list and a log
 * to lay out rather than its empty sentence. Through the store the webhook
 * uses; each route is read back by address rather than assumed.
 */
async function seedInboundEmail({ projectId, userId }) {
  // No domain is set on the fixture project on purpose: with one, the
  // Builder Pages screen stopped listing "Panel Lattice Check" and
  // check:panels went blind (found building SC-928). So the card's add form
  // shows its "no domain set" sentence here; the form is covered by
  // components/settings/inbound-email-panel.test.tsx.
  const routes = [
    { address: 'a-deliberately-very-long-mailbox-name-for-wrapping@ui-harness-fixture.example', forwardTo: 'someone.with.a.long.inbox.name@gmail.example', enabled: true },
    { address: 'switched-off@ui-harness-fixture.example', forwardTo: 'fixture@gmail.example', enabled: false },
  ];
  let made = 0;
  for (const r of routes) {
    const existing = must(await inboundEmailStore.listRoutes(200, projectId), 'list inbound routes');
    if (existing.some((row) => row.address === r.address)) continue;
    must(await inboundEmailStore.addRoute(r, { projectId, userId }), `add inbound route ${r.address}`);
    made += 1;
  }
  const log = [
    { svix: 'msg_ui_fixture_forwarded', to: routes[0].address, outcome: 'forwarded', error: '', subject: 'A subject line long enough to have to wrap inside the narrow right-hand column of the project screen' },
    { svix: 'msg_ui_fixture_refused', to: routes[1].address, outcome: 'refused', error: `the route for ${routes[1].address} is switched off`, subject: 'Hello' },
  ];
  for (const d of log) {
    const claim = must(await inboundEmailStore.claimDelivery(d.svix, { resendEmailId: 'em_fixture', toAddress: d.to, fromAddress: 'Ann Example <ann@outside.example>', subject: d.subject, receivedAt: new Date().toISOString() }), `record delivery ${d.svix}`);
    if (claim.action !== 'handle') continue;
    must(await inboundEmailStore.finishDelivery(claim.row, { outcome: d.outcome, error: d.error, projectId, ownerUserId: userId }), `finish delivery ${d.svix}`);
  }
  const total = must(await inboundEmailStore.listRoutes(200, projectId), 'list inbound routes').length;
  return { made, total };
}

let inboundSeeded = null;
try {
  inboundSeeded = await seedInboundEmail({ projectId: project.id, userId });
} catch (err) {
  console.error(`  failed to seed received email routes: ${err.message}`);
}

let minerSeeded = null;
try {
  minerSeeded = await seedSubstackMiner({ projectId: project.id, userId });
} catch (err) {
  console.error(`  failed to seed the Substack Miner: ${err.message}`);
}

console.log(
  `fixture ready: ${PROJECT_NAME} (${project.id}) — ${created} page(s) created, ` +
  `${refreshed} refreshed, ${existing.length} already present.`
);
// Said out loud rather than swallowed: without the master, the Block States
// page shows three Independent headers and a check over it proves nothing.
console.log(
  sharedSectionSeeded
    ? `shared section "${SHARED_SECTION_NAME}" seeded — Block States shows Following / Changed / Independent.`
    : 'WARNING: the shared section master was NOT seeded; every block header will read Independent.'
);
// Said out loud for the same reason: without these rows Assets › Footage shows
// its empty sentence and check:screens measures no table there at all.
console.log(
  footageSeeded
    ? `Studio footage seeded — ${footageSeeded.made} file(s) created, ${footageSeeded.found} already present.`
    : 'WARNING: Studio footage was NOT seeded; Assets › Footage will show its empty state and check:screens proves nothing there.'
);
console.log(
  outreachSeeded
    ? `YouTube outreach seeded — ${outreachSeeded.made} target(s) created, ${outreachSeeded.found} already present, ${outreachSeeded.drafts} draft(s) written, ${outreachSeeded.sent} posting-history comment(s) written.`
    : 'WARNING: YouTube outreach targets were NOT seeded; Engage › YouTube Outreach will show its empty state and check:screens proves nothing there.'
);
console.log(
  substackSeeded
    ? `Substack Notes seeded — ${substackSeeded.made} item(s) created, ${substackSeeded.found} already present, settings saved.`
    : 'WARNING: Substack Notes was NOT seeded; Engage › Substack Notes will show its empty states and check:screens proves nothing there.'
);
console.log(
  minerSeeded
    ? `Substack Miner seeded — ${minerSeeded.total} writer(s) across candidate / approved / rejected, keywords saved.`
    : 'WARNING: the Substack Miner was NOT seeded; Acquire › Substack Miner will show its empty states and check:screens proves nothing there.'
);
console.log(
  assetsSeeded
    ? `Assets seeded — ${assetsSeeded.made} created, ${assetsSeeded.found} already present.`
    : 'WARNING: assets were NOT seeded; the Assets table will be empty and check:screens proves nothing there.'
);
console.log(
  creatorsSeeded
    ? `YouTube creators seeded — ${creatorsSeeded.total} channel(s): undecided with each kind of suggestion, one approved, two rejected, one with no space to break at.`
    : 'WARNING: YouTube creators were NOT seeded; Engage › Outreach › Find creators will be empty and check:screens proves nothing there.'
);
console.log(
  redditSeeded
    ? `Reddit conversations seeded — ${redditSeeded.total} post(s) in two approved subreddits: a long title, an unbroken one, one with comments read.`
    : 'WARNING: Reddit conversations were NOT seeded; Engage › Outreach › Reddit › Find conversations will be empty and check:screens proves nothing there.'
);
console.log(
  subredditsSeeded
    ? `Reddit subreddits seeded — ${subredditsSeeded.total}: one suggested with the longest name, three watched (read, failed, signed out), one rejected.`
    : 'WARNING: Reddit subreddits were NOT seeded; Engage › Outreach › Reddit › Find creators will be empty and check:screens proves nothing there.'
);
console.log(
  bookingSeeded
    ? `Booking calendar seeded — ${bookingSeeded.made} booking(s) created, ${bookingSeeded.total} on the calendar.`
    : 'WARNING: the booking calendar was NOT seeded; the Booking Manager will open on "No booking calendar yet".'
);
console.log(
  inboundSeeded
    ? `Received email seeded — ${inboundSeeded.made} route(s) created, ${inboundSeeded.total} on the project (one switched off), with a forwarded and a refused delivery.`
    : 'WARNING: received email routes were NOT seeded; Settings › Projects › Email will show its empty state.'
);
console.log(`export UI_HARNESS_PROJECT_ID=${project.id}`);
