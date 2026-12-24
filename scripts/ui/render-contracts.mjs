/**
 * WHAT A RENDERED MODULE MUST DO — the registry `check_render.mjs` drives.
 *
 * Each entry renders ONE module on an otherwise empty page and asserts facts
 * read out of a real browser. One module per page is deliberate: the rendered
 * DOM carries no module-type attribute, so a page with four modules on it has
 * four indistinguishable `.builder-preview-module` wrappers and a failure
 * cannot say which one broke.
 *
 * ADDING A CONTRACT
 *   1. Add an entry here.
 *   2. Run `npm run check:render` and watch it pass.
 *   3. BREAK THE THING ON PURPOSE and watch it fail. A contract that has
 *      never failed has not been tested, only written — every check in this
 *      repo that skipped this step went on to report clean over something
 *      broken (see check:panels, three times).
 *
 * The `why` line is not decoration. Every contract here exists because
 * something shipped broken and nobody could see it; when one of these fails
 * in two years, that line is what explains why anyone cared.
 */

import { createRequire } from 'node:module';

// The importer's own lockup markup, so the contract renders exactly what an
// import writes (lib/site-import/map.ts, task 86bcv0fhh).
const { lockupHtml } = createRequire(import.meta.url)('../../lib/site-import/dist/map.js');

const BANNER = '/images/Gemini_Generated_starcaster_banner.png';

/** Settings shared by the image contracts, so a change of picture is one edit. */
const PICTURE = { url: BANNER, alt: 'Contract fixture picture', size: '40' };

/**
 * The least the Galaxy's flare streaks must add to a canvas's mean luminance (0..255) — seven streaked
 * flare stars against the same seven at Flare Intensity 0 (task 86bc7f5hm). Measured 2026-10-04: 0.063 at Flare Size 100, Intensity 100 against 0 on a 300px
 * card (the same seven at the defaults: 0.009). Both canvases share a seed and draw one still frame,
 * so the difference is the streaks and nothing else — a third of the measurement leaves room.
 */
const FLARE_STREAK_MIN_LUMA = 0.02;

/**
 * The video-background fixture. Six seconds, 128KB, generated with ffmpeg and
 * committed so this needs no database, no upload and no network — the same
 * bargain the rest of `builder-preview.html` makes.
 *
 * The poster is the SAME frame in greyscale, on purpose: when the fallback is
 * showing, the row is visibly grey and still, so "the poster is up" is a thing
 * a person can see across the room rather than something to squint at.
 */
/**
 * The parallax fixture — the same banner every image contract uses, on a
 * section tall enough to be worth drifting, with spacer sections above and
 * below so the page can actually scroll. `spacers` is what makes that page
 * tall; without them there is nothing to scroll and the whole effect is
 * unobservable.
 */
/*
 * A computed colour as numbers, and the WCAG contrast between two of them —
 * shared by the two drop-down readability contracts (86bcgddcy).
 */
const parseRgb = (value) => {
  const m = String(value).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/);
  return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
};
const contrastRatio = (a, b) => {
  const lum = ({ r, g, b }) => {
    const c = [r, g, b].map((v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const NAV_SUBMENU_ITEMS = JSON.stringify([
  { id: 'home', label: 'Home', href: '/' },
  { id: 'proj', label: 'Projects', href: '/projects' },
  { id: 'p1', label: 'WaveCenter', href: '/wavecenter', parentId: 'proj' },
  { id: 'p2', label: 'Normie', href: '/normie', parentId: 'proj' },
]);

/**
 * Judge for the Opens In contracts (86bcxur55): each named link either opens
 * in a new tab (target="_blank" AND rel="noopener noreferrer") or carries no
 * target at all. A link that did not render is a failure, never a pass.
 */
function expectMenuTargets(want) {
  return (sample) => {
    const frame = sample.series?.[0] || {};
    const wrong = [];
    for (const [name, newTab] of Object.entries(want)) {
      const link = frame[name];
      if (!link) { wrong.push(`the "${name}" link did not render, so how it opens could not be read`); continue; }
      if (newTab) {
        if (link.target !== '_blank') wrong.push(`the "${name}" item is set to New tab but its link has target=${JSON.stringify(link.target)}`);
        else if (link.rel !== 'noopener noreferrer') wrong.push(`the "${name}" item opens a new tab without rel="noopener noreferrer" (rel=${JSON.stringify(link.rel)})`);
      } else if (link.target != null || link.rel != null) {
        wrong.push(`the "${name}" item is Same tab but its link carries target=${JSON.stringify(link.target)} rel=${JSON.stringify(link.rel)}`);
      }
    }
    return wrong.length ? `${wrong.join('; ')}.` : null;
  };
}

/** A theme with a button pair per ground (86bctakk0). The plain pair is navy,
 *  which vanishes on a dark row — so only the per-ground pair can pass there. */
const SURFACE_BUTTON_PALETTE = {
  surface: '#ffffff', surfaceText: '#12294d',
  inverse: '#0b1020', inverseText: '#ffffff',
  button: '#12294d', buttonText: '#ffffff',
  surfaceButton: '#12294d', surfaceButtonText: '#ffffff',
  inverseButton: '#ffffff', inverseButtonText: '#12294d',
};

/** A Button that follows the theme: every colour left empty ("theme", A2). A
 *  new Button arrives with #214c71 filled in, which never reads the theme. */
const THEME_FOLLOWING_BUTTON = {
  buttonColor: '', buttonHoverColor: '', textColor: '', textHoverColor: '', borderColor: '',
};

const PARALLAX_IMAGE_SECTION = {
  layout: 'single',
  spacers: 2,
  background: {
    mode: 'image',
    imageUrl: BANNER,
    parallax: true,
    parallaxSpeed: 0.3,
  },
  modules: [{ type: 'heading', text: 'Text over a drifting picture', settings: {} }],
};

/**
 * THE SAME SECTION, ON A THEMED PAGE.
 *
 * A theme's "Photo overlay tint" is composited onto the section element itself
 * as `linear-gradient(tint, tint), url(photo)`, together with the inverse
 * (white) text colour — the tint is the only thing making that text readable.
 * Every parallax contract above uses an UNTINTED section, which is exactly why
 * they all reported green while switching parallax on wiped the tint off a
 * themed row and left white text on a bare photo (review round 3 of #481,
 * measured at mean RGB [166, 11, 17] -> [44, 53, 63]).
 *
 * Red at three-quarter strength is not a design choice — it is the loudest
 * value available, so a failure here is unmistakable in a screenshot.
 */
const PARALLAX_THEMED_SECTION = {
  ...PARALLAX_IMAGE_SECTION,
  themeTreatments: { heroOverlay: '#ff0000', heroOverlayOpacity: 0.75 },
};

/** A row with its own Tablet (30) and Phone (60) top padding over a desktop 18. */
const DEVICE_STYLED_SECTION = {
  layout: 'single',
  paddingTop: '18',
  // A background of its own, so the theme's band spacing (which replaces a
  // backgroundless row's padding) stays out of the measurement.
  background: { mode: 'color', color: '#eeeeee' },
  deviceOverrides: { tablet: { paddingTop: '30' }, phone: { paddingTop: '60' } },
  modules: [{ type: 'heading', text: 'A row styled per device', settings: {} }],
};

/**
 * THE SAME ROW WITHOUT A BACKGROUND OF ITS OWN — which is the ordinary case.
 *
 * `DEVICE_STYLED_SECTION` above gives itself a grey fill on purpose, and the
 * comment says why: the theme band's spacing "replaces a backgroundless row's
 * padding". That was true, and it was the bug (86bc14qwy) — the band wrote an
 * inline `padding-top`, which outranks the stylesheet rule reading the
 * operator's own number, so Top and Bottom Padding did nothing at all on any
 * row he had not given a background. A contract that works around a defect
 * keeps the defect invisible, so this one takes the fill away.
 */
const PLAIN_DEVICE_SECTION = { ...DEVICE_STYLED_SECTION, background: undefined };

/**
 * A row whose ONE column has its own Tablet (20) and Phone (40) top padding
 * over a desktop 10 (device styles 2 of 4, task 86bc14pey).
 *
 * Padding rather than anything prettier because it is measurable to the pixel
 * from a computed style, and because it is the setting the operator's own
 * test steps use.
 */
const CELL_DEVICE_STYLED_SECTION = {
  layout: 'single',
  background: { mode: 'color', color: '#eeeeee' },
  cellPaddingTop: { main: '10' },
  cellDeviceOverrides: {
    tablet: { main: { cellPaddingTop: '20' } },
    phone: { main: { cellPaddingTop: '40' } },
  },
  modules: [{ type: 'heading', text: 'A column styled per device', settings: {} }],
};

/** How the parallax contracts watch: scroll a fixed step, read, repeat. */
const PARALLAX_SERIES = {
  count: 14,
  everyMs: 60,
  scrollBy: 90,
  read: ['transform'],
  selectors: {
    layer: '.builder-preview-image-background',
    section: '.builder-preview-section-layered',
  },
};

const VIDEO_SECTION = {
  layout: 'single',
  background: {
    mode: 'video',
    videoUrl: '/images/render-fixture-background.mp4',
    posterUrl: '/images/render-fixture-background-poster.jpg',
    videoSpeed: 1,
    videoLoop: true,
  },
  modules: [{ type: 'heading', text: 'Text over video', settings: {} }],
};

/*
 * A video in the LEFT cell of a two-column row, and nothing in the right one.
 *
 * The asymmetry is the whole scene. A per-cell background that leaked would
 * leak sideways, so a row with footage in both cells could not tell a working
 * layer from one bleeding across the gap — both would look like video
 * everywhere. The right cell is the control, and it carries a module of its
 * own so there is something visible for stray footage to land on.
 */
const CELL_VIDEO_SECTION = {
  layout: 'two-column',
  cellBackgrounds: {
    left: {
      mode: 'video',
      videoUrl: '/images/render-fixture-background.mp4',
      posterUrl: '/images/render-fixture-background-poster.jpg',
      videoSpeed: 1,
      videoLoop: true,
    },
  },
  modules: [
    { type: 'heading', text: 'Text over cell video', settings: {}, column: 'left' },
    { type: 'heading', text: 'Plain neighbour', settings: {}, column: 'right' },
  ],
};

/**
 * THE PAGE-LEVEL video background — the same clip, set on the PAGE rather than
 * on a row, with two spacer sections so the page is tall enough to scroll past
 * it. The subject row carries no background of its own, which is what lets the
 * clip show through it; the contracts below check both halves of that.
 */
const VIDEO_PAGE = {
  layout: 'single',
  spacers: 2,
  pageBackground: {
    mode: 'video',
    videoUrl: '/images/render-fixture-background.mp4',
    posterUrl: '/images/render-fixture-background-poster.jpg',
    videoSpeed: 1,
    videoLoop: true,
  },
  modules: [{ type: 'heading', text: 'Text over a page video', settings: {} }],
};

/**
 * ─────────────────────────────────────────────────────────────────────────
 * THE SETTINGS SWEEP — coverage nobody has to remember to write.
 *
 * Everything above is a hand-written contract: it exists because a specific
 * thing broke and someone encoded it. That only ever covers the bugs we have
 * already had. The two sweeps below are driven from the option lists and the
 * stylesheet instead, so a setting added tomorrow is covered tomorrow.
 *
 * They answer two different questions, and the difference matters:
 *
 *   EFFECT SWEEP  — does every effect the panels OFFER actually animate?
 *     This is the one that would have caught the dead Tumbleweed on the day
 *     it shipped, with no foresight required.
 *
 *   DIFFERENTIAL  — does changing a setting change what renders at all?
 *     A control that moves nothing fails by construction.
 *
 * WHAT THE DIFFERENTIAL CANNOT DO, stated plainly so nobody reads more into a
 * green run than it earns: it proves something changed, not that it changed
 * CORRECTLY. It cannot tell a bounce from a wobble. It is a dead-control
 * detector, not a design reviewer — the operator's eye is still the judge of
 * whether a thing looks right (docs/DOCTRINE.md §5.14).
 * ─────────────────────────────────────────────────────────────────────────
 */

/**
 * The effect values the panels offer, read from the source of truth rather
 * than copied. A hand-listed roster is the same failure one step later: add an
 * effect, forget the list, and the sweep passes without ever seeing it.
 */
export function imageEffectOptionsFromSource(text) {
  const block = text.match(/IMAGE_EFFECT_OPTIONS[^=]*=\s*\[([\s\S]*?)\];/);
  if (!block) return [];
  return [...block[1].matchAll(/value:\s*["']([^"']+)["']/g)]
    .map((m) => m[1])
    .filter((value) => value !== 'none');
}

/**
 * The Builder's Phone/Tablet preview pop-up sizes, read out of
 * `components/builder/builder-device-preview.tsx` rather than copied here, so
 * the check and the pop-up can never measure two different phones
 * (86bc3yyn0). Returns {} when the block cannot be found — the harness then
 * FAILS the embed contracts rather than measuring at a guessed width.
 */
export function previewDeviceFramesFromSource(text) {
  const block = text.match(/PREVIEW_DEVICE_FRAMES[^=]*=\s*\{([\s\S]*?)\n\};/);
  if (!block) return {};
  const frames = {};
  for (const m of block[1].matchAll(/(\w+):\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/g)) {
    frames[m[1]] = { width: Number(m[2]), height: Number(m[3]) };
  }
  return frames;
}

/** Structural wrappers, not effects — they carry no `starcaster-effect-<name>` meaning. */
const EFFECT_STRUCTURE_CLASSES = new Set(['motion-clip', 'motion-stage', 'hop-stage']);

/**
 * Effect classes the stylesheet defines. Compared against the offered list to
 * surface the OPPOSITE gap from the dead Tumbleweed: keyframes that exist and
 * appear in no panel, reachable only by hand-editing a setting.
 */
export function effectClassesInCss(text) {
  const found = new Set();
  for (const match of text.matchAll(/\.starcaster-effect-([a-z0-9-]+)/g)) {
    if (!EFFECT_STRUCTURE_CLASSES.has(match[1])) found.add(match[1]);
  }
  return found;
}

/**
 * classSuffix → effect value, read from getImageEffectClassName in the source.
 *
 * Most effects emit `starcaster-effect-<value>`, but Slide deliberately does
 * not: its class is `starcaster-effect-slide-motion`, to dodge the buried
 * effect's dead `:has(.starcaster-effect-slide)` layout rules. So the orphan
 * sweep must compare the stylesheet against the CLASSES effects emit, not their
 * raw values — otherwise a renamed-but-offered effect reads as an unstyled
 * orphan. Parsed from the same source file as the option list so the two can
 * never drift.
 */
export function imageEffectClassMapFromSource(text) {
  const fn = text.match(/getImageEffectClassName[\s\S]*?\n\}/);
  const body = fn ? fn[0] : text;
  const map = new Map();
  for (const m of body.matchAll(/effect === ["']([^"']+)["']\s*\)\s*return\s*["']\s*starcaster-effect-([a-z0-9-]+)["']/g)) {
    map.set(m[2], m[1]); // classSuffix -> effect value
  }
  return map;
}

/** One image module carrying the effect under test. */
export function effectSweepModule(effect) {
  return { type: 'image', settings: { ...PICTURE, effect, effectSpeed: '8', effectRotationRate: '30' } };
}

/**
 * A FLOATING image carrying an effect — the one place the buried effects' dead
 * `!important` overlay-layout rules can bite. A `floating-image` renders as
 * section-scoped overlay decor: normalizeModuleTrigger defaults its trigger to
 * `button`, which isSectionScopedOverlayDecor looks for, so the
 * `.builder-preview-image-shell-overlay` shell appears with no trigger set.
 * Used by the Slide-shell comparison in check_render.mjs.
 */
export function floatingImageModule(effect) {
  return { type: 'floating-image', settings: { ...PICTURE, effect } };
}

/**
 * Settings whose only consumer is a stylesheet, and the two values that must
 * render differently. `from` is the default; `to` is far enough away that the
 * difference cannot be a rounding artefact.
 *
 * GROWS BY BOY-SCOUT CONVERGENCE, the way the module standards did: when you
 * touch a module's panel, add its CSS-only settings here. A setting absent
 * from this list is a setting nothing proves is alive.
 */
export const RENDER_DIFFERENTIALS = [
  {
    id: 'image-speed',
    module: { type: 'image', settings: { ...PICTURE, effect: 'tumbleweed' } },
    setting: 'effectSpeed', from: '8', to: '30',
    why: 'Speed is the crossing duration; if it stops reaching the stylesheet every crossing takes 8s forever.',
  },
  {
    id: 'image-rotation-rate',
    module: { type: 'image', settings: { ...PICTURE, effect: 'spin' } },
    setting: 'effectRotationRate', from: '25', to: '120',
    why: 'Rotation Rate was the first control added to this feature; it is the shape every later one copied.',
  },
  {
    id: 'image-bounce-height',
    module: { type: 'image', settings: { ...PICTURE, effect: 'tumbleweed' } },
    setting: 'effectBounceHeight', from: '50', to: '400',
    why: 'The hop height rides a CSS variable on a wrapper element — a hop of the wrong size looks deliberate.',
  },
  {
    id: 'image-frequency',
    module: { type: 'image', settings: { ...PICTURE, effect: 'tumbleweed' } },
    setting: 'effectFrequency', from: '4', to: '14',
    why: 'Frequency is per CROSSING rather than per second, so it is computed rather than passed straight through.',
  },
  {
    id: 'image-direction',
    module: { type: 'image', settings: { ...PICTURE, effect: 'slide' } },
    setting: 'effectDirection', from: 'ltr', to: 'rtl',
    why: 'Left-to-right is the ABSENCE of a variable rather than a second keyword, which is easy to break silently.',
  },
  {
    id: 'image-delay',
    module: { type: 'image', settings: { ...PICTURE, effect: 'slide' } },
    setting: 'effectDelay', from: '0', to: '9',
    why: 'Start Delay is only written when non-zero — a conditional emit is exactly where a control goes dead.',
  },
  /*
   * THE SAME FOUR CONTROLS, ON THE THREE EFFECTS ADDED 2026-08-22.
   *
   * Every differential above is pinned to slide, spin or tumbleweed, and that
   * is exactly how Slide, Axis Rotate and Flips shipped a review round with
   * SEVEN DEAD CONTROLS. `normalizeImageEffectSettings` matched effects by
   * name, the three new names were not in its lists, and it deleted every
   * value on the way to the page. The picture animated the whole time — at the
   * built-in default, forever — so the "does it animate" sweep, the named
   * animation contracts and the tumbleweed differentials were all green
   * together while nothing the operator touched did anything.
   *
   * The task's own non-goal said a new effect needs no differential because
   * the sweep already requires it to animate. That reasoning is what let this
   * through: animating and obeying are different claims, and only the second
   * one is what a control is for. A NEW EFFECT NEEDS A DIFFERENTIAL ON EVERY
   * CONTROL ITS PANEL OFFERS — one per motion is enough, since the three
   * motions are what the keep-rule is grouped by.
   */
  {
    id: 'image-slide-speed',
    module: { type: 'image', settings: { ...PICTURE, effect: 'slide' } },
    setting: 'effectSpeed', from: '8', to: '30',
    why: 'Slide travels, so it offers Speed. It was deleted before it reached the page for a whole review round.',
  },
  {
    id: 'image-axis-rotate-rotation-rate',
    module: { type: 'image', settings: { ...PICTURE, effect: 'axis-rotate' } },
    setting: 'effectRotationRate', from: '25', to: '120',
    why: 'Rotation Rate is the ONLY control Axis Rotate offers — dead, it has no working control at all.',
  },
  {
    id: 'image-flips-frequency',
    module: { type: 'image', settings: { ...PICTURE, effect: 'flips' } },
    setting: 'effectFrequency', from: '4', to: '14',
    why: 'Flips hops in place, so Frequency rides the figure rather than a stage wrapper — a different path to tumbleweed.',
  },
  {
    id: 'image-flips-bounce-height',
    module: { type: 'image', settings: { ...PICTURE, effect: 'flips' } },
    setting: 'effectBounceHeight', from: '50', to: '400',
    why: 'The other half of the hop, on the same in-place path; height and frequency reach the element separately.',
  },
  {
    id: 'image-border-radius',
    module: { type: 'image', settings: { ...PICTURE } },
    setting: 'borderRadius', from: '0', to: '40',
    why: 'A frame setting with no effect involved, so the sweep is not only ever measuring animations.',
  },
  {
    id: 'image-max-width',
    module: { type: 'image', settings: { ...PICTURE, size: '100' } },
    setting: 'maxWidthPx', from: '', to: '60',
    why: 'Max Width rides on `width` as a min() beside the natural-size cap on `max-width` (task 86bcebvg9). Site Import fills it so a 1600px wordmark shown at 150px stays 150px; if the renderer stops reading it, every imported icon fills its column again and the panel still shows the number.',
  },
  {
    id: 'button-glow',
    module: { type: 'button', settings: { buttonColor: '#12294d' } },
    setting: 'buttonGlow', from: 'false', to: 'true',
    why: 'The Button glow behind one checkbox (task 86bctde3a). A conditional emit is where a control goes dead — if getButtonModuleStyle stops reading it, the box still ticks and saves and no glow appears.',
  },
  {
    id: 'button-glow-size',
    module: { type: 'button', settings: { buttonColor: '#12294d', buttonGlow: 'true' } },
    setting: 'buttonGlowSize', from: '4', to: '60',
    why: 'Proves Glow Size reaches the shadow rather than decorating a hardcoded one; the checkbox differential passes even if every number is ignored.',
  },
  {
    id: 'image-drop-shadow',
    module: { type: 'image', settings: { ...PICTURE } },
    setting: 'imageShadow', from: 'false', to: 'true',
    why: 'The whole feature behind one checkbox (operator, 2026-08-25). A conditional emit is exactly where a control goes dead, and this one is emitted by a helper written for a different module — if the image renderer ever stops calling it, the box still ticks and saves and nothing appears.',
  },
  {
    id: 'image-drop-shadow-blur',
    module: { type: 'image', settings: { ...PICTURE, imageShadow: 'true' } },
    setting: 'imageShadowBlur', from: '0', to: '60',
    why: 'Proves the five detail controls reach the shadow and are not decoration around a hardcoded one — the checkbox differential above passes even if every number is ignored.',
  },
  /*
   * THE ANGLE CONTROL'S OUTPUT (2026-08-25, "add the angle of dropshadow").
   *
   * Shadow Angle and Shadow Distance store NOTHING of their own — they are a
   * second view of `imageShadowX` and `imageShadowY`, so a differential named
   * after the angle would be varying a key no renderer reads and would fail
   * for the wrong reason. What the angle actually does is move the offsets,
   * and these are the offsets. If either goes dead, the whole dial is dead
   * with it while both panels keep swinging convincingly.
   */
  {
    id: 'image-drop-shadow-x',
    module: { type: 'image', settings: { ...PICTURE, imageShadow: 'true' } },
    setting: 'imageShadowX', from: '0', to: '40',
    why: 'Half of where the shadow falls, and the half the angle moves first. 0 is the default, so a dead X reads as a shadow that simply never swings sideways.',
  },
  {
    id: 'image-drop-shadow-y',
    module: { type: 'image', settings: { ...PICTURE, imageShadow: 'true' } },
    setting: 'imageShadowY', from: '6', to: '-40',
    why: 'The other half, and the one that carries the sign convention: 0 degrees is right and 90 is UP, which a CSS shadow reaches on a NEGATIVE y. Crossing the default rather than starting at it, so a renderer that ignored the setting could not pass by accident.',
  },
  {
    id: 'text-line-height',
    module: { type: 'text', text: '<p>Two lines of body copy for the differential to measure against.</p>', settings: {} },
    setting: 'lineHeight', from: '1.2', to: '2.4',
    why: 'A non-image module, so a regression in the shared spacing pipeline is visible here too.',
  },
  {
    id: 'bug-report-icon-size',
    module: { type: 'bug-report', settings: { iconSize: '40', labelText: 'Report a problem' } },
    setting: 'iconSize', from: '40', to: '70',
    why: 'The icon size is the one number the operator will tune first; it rides a CSS variable on the trigger and a dead variable renders a fixed 40px forever.',
  },
  {
    id: 'bug-report-block-color',
    module: { type: 'bug-report', settings: { iconBlock: 'true', blockColor: '#0f4f8f' } },
    setting: 'blockColor', from: '#0f4f8f', to: '#c0392b',
    why: 'The background block colour is only emitted while the block toggle is on — a conditional emit is exactly where a control goes dead.',
  },
];

/*
 * The visitor's booking calendar (SC-911). The free times are served, so this
 * needs no database. The served times sit in January 2027 on purpose: the
 * module must OPEN on the month of the first free day, not on today's month.
 * They are UTC instants; the module must show each on the browser's own clock
 * and name the browser's zone, so the expected strings are worked out here
 * with the same zone the browser on this machine uses.
 */
const BOOKING_SLOTS = [
  { startsAt: '2027-01-12T16:00:00.000Z', endsAt: '2027-01-12T16:30:00.000Z' },
  { startsAt: '2027-01-12T16:30:00.000Z', endsAt: '2027-01-12T17:00:00.000Z' },
  { startsAt: '2027-01-19T17:00:00.000Z', endsAt: '2027-01-19T17:30:00.000Z' },
];
const bookingCalendarReply = (slots, days = 61) => ({
  ok: true,
  data: {
    calendar: { id: 'cal_contract', name: 'Calls', timeZone: 'Pacific/Auckland', meetingMinutes: 30, heading: 'Book a call', intro: '' },
    from: '2027-01-01T00:00:00.000Z',
    to: '2027-03-01T00:00:00.000Z',
    days,
    slots,
  },
});
const BOOKING_URL = /\/api\/public\/booking\/calendar/;

function bookingCalendarContracts() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const clock = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  const dayOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  const firstDay = dayOf(BOOKING_SLOTS[0].startsAt);
  const timesThatDay = BOOKING_SLOTS.filter((s) => dayOf(s.startsAt) === firstDay).map((s) => clock(s.startsAt));
  return [
    {
      id: 'booking-calendar-month-grid-is-seven-columns-and-opens-on-the-first-free-month',
      why:
        'The booking calendar is a month of whole weeks, seven to a row (SC-911): an off-by-one ' +
        'puts every date under the wrong weekday, and a visitor books the wrong day. The served free ' +
        'times are months ahead, so this also proves the calendar opens where the times are instead ' +
        'of on an empty current month that reads as "nothing available".',
      module: { type: 'booking-calendar', settings: {} },
      serve: [{ url: BOOKING_URL, json: bookingCalendarReply(BOOKING_SLOTS) }],
      emulate: { liveSite: true },
      selector: '.builder-booking-calendar-grid',
      read: ['display', 'gridTemplateColumns'],
      expect(sample) {
        if (sample.styles.display !== 'grid') return `the month renders as ${sample.styles.display}, not a grid — its CSS is not reaching the page.`;
        const columns = String(sample.styles.gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean);
        if (columns.length !== 7) return `the month has ${columns.length} columns, not 7 — dates will sit under the wrong weekdays.`;
        if (!/^\s*Sun/.test(sample.text)) return `the week begins "${sample.text.slice(0, 12)}", not Sunday (the default).`;
        return null;
      },
    },
    {
      id: 'booking-calendar-shows-the-chosen-days-times-on-the-visitors-clock',
      why:
        'A visitor in another time zone must see the free times converted to their own clock (SC-911 ' +
        'acceptance). Unit tests cover the arithmetic in lib/builder-client/booking-calendar.ts; this ' +
        'proves a real click on a free day reaches the page as that day\'s times, on the browser\'s ' +
        'own clock, and nothing addressed to the builder shows on the live page.',
      module: { type: 'booking-calendar', settings: {} },
      serve: [{ url: BOOKING_URL, json: bookingCalendarReply(BOOKING_SLOTS) }],
      emulate: { liveSite: true },
      click: [`.builder-booking-calendar-day.is-bookable[data-day="${firstDay}"]`],
      selector: '.builder-booking-calendar-times',
      read: ['display'],
      expect(sample) {
        // Intl puts a narrow no-break space before "AM" in some builds and a
        // plain space in others; Node and Chromium need not agree.
        const text = sample.text.replace(/\s+/g, ' ');
        const missing = timesThatDay.map((t) => t.replace(/\s+/g, ' ')).filter((t) => !text.includes(t));
        if (missing.length) return `after choosing ${firstDay}, the times ${missing.join(', ')} are missing — the list reads "${text}".`;
        if (/Choose a day/.test(text)) return 'the click on a free day did not open its times.';
        return null;
      },
    },
    {
      id: 'booking-calendar-names-the-visitors-time-zone',
      why: 'The zone the times are shown in must be named on screen (SC-911 acceptance), and it must be the visitor\'s, not the operator\'s.',
      module: { type: 'booking-calendar', settings: {} },
      serve: [{ url: BOOKING_URL, json: bookingCalendarReply(BOOKING_SLOTS) }],
      emulate: { liveSite: true },
      selector: '.builder-booking-calendar-zone',
      read: ['display'],
      expect(sample) {
        if (!sample.text.includes(`(${zone})`)) return `the zone line reads "${sample.text}" — it does not name the visitor's zone (${zone}).`;
        return null;
      },
    },
    {
      id: 'booking-calendar-heading-setting-reaches-the-page',
      why: 'The Heading setting overrides the calendar\'s own heading; a setting that never reaches the renderer is a dead control (E7).',
      module: { type: 'booking-calendar', settings: { heading: 'Book a call with us' } },
      serve: [{ url: BOOKING_URL, json: bookingCalendarReply(BOOKING_SLOTS) }],
      emulate: { liveSite: true },
      selector: '.builder-booking-calendar-heading',
      read: ['display'],
      expect(sample) {
        if (sample.text !== 'Book a call with us') return `the heading reads "${sample.text}", not the Heading setting.`;
        return null;
      },
    },
    {
      id: 'booking-calendar-with-no-free-time-says-how-far-ahead-it-looked',
      why:
        'An empty screen that does not say why reads as a broken one (landmine 17). A calendar with ' +
        'no free time must tell the visitor so in their words — "No times available in the next N ' +
        'days" — and never show them a note addressed to the builder (landmine 16).',
      module: { type: 'booking-calendar', settings: {} },
      serve: [{ url: BOOKING_URL, json: bookingCalendarReply([], 31) }],
      emulate: { liveSite: true },
      selector: '.builder-booking-calendar-empty',
      read: ['display'],
      expect(sample) {
        if (!/No times available in the next 31 days\./.test(sample.text)) return `the empty state reads "${sample.text.slice(0, 80)}".`;
        if (sample.box.height < 20) return `the empty state is ${sample.box.height}px tall — it renders as a blank box.`;
        return null;
      },
    },
    {
      id: 'booking-calendar-with-no-free-time-shows-no-builder-note-on-the-live-page',
      why: 'The partner of the contract above: on a live page the Booking Manager hint must not render (landmine 16).',
      module: { type: 'booking-calendar', settings: {} },
      serve: [{ url: BOOKING_URL, json: bookingCalendarReply([], 31) }],
      emulate: { liveSite: true },
      selector: '.builder-booking-calendar .builder-only-note',
      absent: true,
    },
    {
      id: 'booking-calendar-in-a-project-with-no-calendar-renders-nothing-live',
      why:
        'A project with no booking calendar has nothing to offer a visitor, so on a live page the ' +
        'module renders nothing at all — not a heading over empty space, and not the Builder\'s ' +
        '"create one on the Booking Manager" note (landmine 16). Paired with the Builder contract below.',
      module: { type: 'booking-calendar', settings: { heading: 'Book a call' } },
      serve: [{ url: BOOKING_URL, status: 404, json: { ok: false, error: { message: 'none', code: 'NO_CALENDAR' } } }],
      emulate: { liveSite: true },
      selector: '.builder-booking-calendar, .builder-only-note',
      absent: true,
    },
    {
      id: 'booking-calendar-in-a-project-with-no-calendar-tells-the-builder-why',
      why: 'The same project in the Builder: the module must explain that there is no calendar yet and where to make one (landmine 17).',
      module: { type: 'booking-calendar', settings: {} },
      serve: [{ url: BOOKING_URL, status: 404, json: { ok: false, error: { message: 'none', code: 'NO_CALENDAR' } } }],
      selector: '.builder-only-note',
      read: ['display'],
      expect(sample) {
        if (!/no booking calendar yet/.test(sample.text)) return `the Builder note reads "${sample.text.slice(0, 80)}".`;
        return null;
      },
    },
  ];
}

/*
 * "Add to calendar" on an event page (SC-930). The event page renders the
 * event its ADDRESS names, so these contracts set `?event=` (and `&date=`)
 * with `emulate.query` and answer the event read with `serve` — no database.
 */
const CAL_EVENT_URL = /\/api\/events\/contract-[a-z-]+\?by=slug/;
function calendarEvent(overrides = {}) {
  return {
    id: 'evt_contract', title: 'Contract clinic', slug: 'contract-clinic', status: 'published',
    description: '<p>Bring <strong>water</strong>.</p>', excerpt: '', imageUrl: '', imageAlt: '', url: '',
    startsAt: '2026-12-01T17:00:00.000Z', endsAt: '2026-12-01T18:30:00.000Z', allDay: false,
    timezone: 'America/New_York', locationName: 'Contract Courts', locationAddress: '1 Court Way',
    locationUrl: '', organizerName: '', organizerContact: '', seoTitle: '', seoDescription: '',
    recurrence: null, recurrenceOverrides: [],
    ...overrides,
  };
}
/** Tuesdays at 5:30pm New York, with 2027-03-02 moved to 6:00–7:30pm for that day only. */
const CAL_REPEATING = calendarEvent({
  slug: 'contract-weekly', title: 'Contract weekly',
  startsAt: '2026-11-03T22:30:00.000Z', endsAt: '2026-11-04T00:00:00.000Z',
  recurrence: { freq: 'weekly', interval: 1, weekdays: [2] },
  recurrenceOverrides: [
    { date: '2027-03-02', startTime: '18:00', endTime: '19:30' },
    { date: '2027-03-09', cancelled: true },
  ],
});
const CAL_SERVE = (event) => [{ url: CAL_EVENT_URL, json: { ok: true, data: event } }];
const CAL_LINKS = {
  count: 1, everyMs: 0, read: ['display'], attrs: ['href', 'download'],
  selectors: {
    ics: '.builder-event-detail-add-calendar-menu a[download]',
    google: '.builder-event-detail-add-calendar-menu a[href*="calendar.google.com"]',
    outlook: '.builder-event-detail-add-calendar-menu a[href*="outlook.live.com"]',
  },
};

/*
 * The phone month grid's tapped-day list (SC-931). The grid opens on the month
 * the browser is IN, so the sample events are dated in the current month —
 * the 15th, at times that fall on the 15th in every US zone — and the list
 * read is served with `serve`, no database. The 20th carries a third event so
 * a list that showed the whole month instead of the tapped day would fail.
 */
const DAYLIST_NOW = new Date();
const DAYLIST_MONTH = `${DAYLIST_NOW.getFullYear()}-${String(DAYLIST_NOW.getMonth() + 1).padStart(2, '0')}`;
const DAYLIST_DAY = `${DAYLIST_MONTH}-15`;
const DAYLIST_VENUE = '#c0392b';
const DAYLIST_EVENTS = [
  calendarEvent({ id: 'evt_dl_1', slug: 'contract-morning-drill', title: 'Contract morning drill', categoryId: 'cat_dl',
    startsAt: `${DAYLIST_DAY}T14:00:00.000Z`, endsAt: `${DAYLIST_DAY}T15:00:00.000Z` }),
  calendarEvent({ id: 'evt_dl_2', slug: 'contract-evening-social', title: 'Contract evening social',
    startsAt: `${DAYLIST_DAY}T23:00:00.000Z`, endsAt: `${DAYLIST_MONTH}-16T00:30:00.000Z` }),
  calendarEvent({ id: 'evt_dl_3', slug: 'contract-other-day', title: 'Contract other day',
    startsAt: `${DAYLIST_MONTH}-20T16:00:00.000Z`, endsAt: `${DAYLIST_MONTH}-20T17:00:00.000Z` }),
];
const DAYLIST_SERVE = [
  { url: /\/api\/events\?status=published/, json: { ok: true, events: DAYLIST_EVENTS } },
  { url: /\/api\/event-categories/, json: { ok: true, categories: [{ id: 'cat_dl', name: 'North Courts', color: DAYLIST_VENUE }] } },
];
const DAYLIST_MODULE = { type: 'event-calendar', settings: { layout: 'month', eventPageUrl: '/event' } };
const DAYLIST_PHONE = { viewport: { width: 390, height: 844 } };
const DAYLIST_TAP = `.builder-event-calendar-day[data-date="${DAYLIST_DAY}"] .builder-event-calendar-daybtn`;

export const RENDER_CONTRACTS = [

  /*
   * THE THEME'S BASE SIZE REACHES BODY COPY (task 86bczr7x7).
   *
   * `--bx-size-base` was emitted onto the page from the day themes shipped and
   * no stylesheet read it, so "Base size (px)" only ever moved the headings.
   * Paragraphs are the half that is easy to miss: the admin-wide
   * `p { font-size: 1.1rem }` pins every <p>, so a rule on the text container
   * alone moves the list and the quote and leaves the paragraph where it was.
   * The contract reads all three, and its partner pins the no-theme sizes so a
   * theme with no Base size stays exactly what every client site renders now.
   */
  ...[
    { label: 'follows-the-theme-base-size', baseSize: 20, want: '20px' },
    { label: 'is-unchanged-with-no-base-size', baseSize: 0, want: null },
  ].map(({ label, baseSize, want }) => ({
    id: `paragraph-text-${label}`,
    why:
      'Builder › Themes "Base size (px)" did nothing to paragraph text on client sites — only the ' +
      'headings changed (86bczr7x7). Set, it must size the paragraph, the list and the quote; unset, ' +
      'body copy must render exactly as it did before the fix.',
    section: {
      layout: 'single',
      documentTheme: {
        typography: {
          fonts: { heading: '', body: '', mono: '' },
          scale: { baseSize, ratio: 0, baseLineHeight: 0 },
          colors: { text: '', heading: '', muted: '', link: '', linkHover: '', selection: '' },
          elements: {},
        },
      },
      modules: [{
        type: 'text',
        text: '<p>Body copy paragraph.</p><ul><li>A list item.</li></ul><blockquote>A quoted line.</blockquote>',
        settings: { variant: 'paragraph' },
      }],
    },
    selector: '.builder-preview-text p',
    read: ['fontSize'],
    series: {
      count: 1, everyMs: 0, read: ['fontSize'],
      selectors: { li: '.builder-preview-text li', quote: '.builder-preview-text blockquote' },
    },
    expect(sample) {
      const frame = sample.series?.[0] || {};
      const sizes = { paragraph: sample.styles.fontSize, 'list item': frame.li?.fontSize, quote: frame.quote?.fontSize };
      const missing = Object.entries(sizes).filter(([, v]) => !v).map(([k]) => k);
      if (missing.length) return `the ${missing.join(' and ')} did not render, so its size could not be read.`;
      if (want) {
        const wrong = Object.entries(sizes).filter(([, v]) => v !== want);
        return wrong.length
          ? `with Base size ${baseSize}px the ${wrong.map(([k, v]) => `${k} is ${v}`).join(', ')} — not the theme's ${want}.`
          : null;
      }
      // No Base size: the sizes every client site renders today — the global
      // 1.1rem paragraph and the 16px the list and quote inherit.
      const before = { paragraph: '17.6px', 'list item': '16px', quote: '16px' };
      const wrong = Object.entries(sizes).filter(([k, v]) => v !== before[k]);
      return wrong.length
        ? `with no Base size set, body copy changed size: ${wrong.map(([k, v]) => `${k} is ${v}, was ${before[k]}`).join('; ')}.`
        : null;
    },
  })),


  /*
   * A PADDED COLUMN IN A STACKED ROW FITS THE SCREEN (task 86bc3y0ue).
   *
   * Stacked columns get `width: 100%` below 1024px. As content-box, the
   * column's own padding went on top of that, so every padded column was
   * twice its side padding wider than the phone — the Delray home hero's
   * paragraph ran off the right edge at 390px. The wide table beside it was
   * the obvious suspect and was innocent: it already scrolls in its own
   * wrapper. It rides along here so that stays true.
   */
  ...[390, 900].map((width) => ({
    id: `stacked-padded-column-fits-the-screen-at-${width}`,
    why:
      'A two-column row stacks below 1024px and each column fills the width. With 24px of column ' +
      'padding the column must still be no wider than the screen, or its text runs off the edge.',
    section: {
      layout: 'two-column',
      mobileLayout: 'stack',
      cellPadding: { left: '24', right: '24' },
      modules: [
        {
          type: 'text',
          column: 'left',
          text: '<p>Public courts, expert coaching, junior development, leagues and pickleball — all in the heart of Delray Beach.</p>',
          settings: {},
        },
        { type: 'table', column: 'right', settings: { columns: '6', columnsCount: '6' } },
      ],
    },
    selector: '.builder-preview-section-layout-two-column > .builder-preview-column',
    read: ['boxSizing'],
    emulate: { viewport: { width, height: 900 } },
    expect(sample) {
      const { clientWidth, scrollWidth } = sample.page;
      if (sample.box.width > clientWidth) {
        return `a stacked column with 24px padding measured ${sample.box.width}px on a ${clientWidth}px screen ` +
          `(box-sizing ${sample.styles.boxSizing}) — its padding is being added on top of the full width.`;
      }
      return scrollWidth > clientWidth
        ? `the page is ${scrollWidth}px wide on a ${clientWidth}px screen — something in the stacked row is wider than the phone.`
        : null;
    },
  })),

  /*
   * THE SAME, INSIDE THE BUILDER'S PHONE FRAME (round 2 of 86bc3y0ue).
   *
   * The Phone frame is a 390px box in a WIDE window, so the media query the
   * contracts above exercise is false inside it and the frame has its own
   * class-keyed column rule. Round 1 fixed the media-query path only; the
   * frame still measured a 394px column in a 390px box, and the frame is
   * exactly where the ticket told Dane to look. The window is left at its
   * default desktop width on purpose — that is the case being tested.
   */
  {
    id: 'stacked-padded-column-fits-the-phone-frame',
    why:
      'The Builder\'s Phone preview is a class-keyed frame in a desktop-width window. A padded ' +
      'stacked column inside it must fit the frame, or the preview shows text running off the edge ' +
      'that the live phone site no longer has.',
    section: {
      layout: 'two-column',
      mobileLayout: 'stack',
      cellPadding: { left: '24', right: '24' },
      modules: [
        {
          type: 'text',
          column: 'left',
          text: '<p>Public courts, expert coaching, junior development, leagues and pickleball — all in the heart of Delray Beach.</p>',
          settings: {},
        },
        { type: 'table', column: 'right', settings: { columns: '6', columnsCount: '6' } },
      ],
    },
    selector: '.builder-preview-device-mobile .builder-preview-section-layout-two-column > .builder-preview-column',
    read: ['boxSizing'],
    emulate: { previewDevice: 'mobile' },
    probes: {
      fit: {
        subject: '.builder-preview-device-mobile .builder-preview-section-layout-two-column > .builder-preview-column',
        against: '.builder-preview-device-mobile .builder-preview-section-layout-two-column',
      },
    },
    expect(sample) {
      const probe = sample.probes?.fit;
      if (!probe) return 'no probe was taken — the contract measured nothing, which cannot verify anything.';
      if (probe.missing) {
        return `the probe could not find \`${probe.missing}\` — the Phone frame did not render the stacked row, ` +
          'so this contract can no longer fail for the right reason.';
      }
      if (!(probe.overlap > 0)) {
        return 'the column and its row do not overlap at all, so the comparison below would mean nothing.';
      }
      const over = probe.subjectBox.right - probe.againstBox.right;
      return over > 0
        ? `a stacked column with 24px padding reaches ${over}px past the right edge of its row in the Phone ` +
          `frame (column ${probe.subjectBox.left}-${probe.subjectBox.right}, row ${probe.againstBox.left}-` +
          `${probe.againstBox.right}, box-sizing ${sample.styles.boxSizing}) — the frame's column rule is adding ` +
          'its padding on top of the full width.'
        : null;
    },
  },

  /*
   * TABLET AND PHONE ROW STYLES (device styles 1 of 6, task 86bc13a6v).
   *
   * A row's styles are inline, and an inline style cannot say "on phones
   * only" — so a row with device settings carries its own <style> of media
   * rules marked !important. Every one of these asks a real browser at a real
   * width, because the failure modes are all invisible in the markup: a rule
   * that loses to the inline style, a query at the wrong width, or a style
   * element that renumbers the row's columns.
   */
  {
    id: 'device-styles-phone-padding-applies-on-a-phone',
    why:
      'The feature itself. A row set to 60px of top padding on Phone must get it at phone width. ' +
      'Without !important the inline desktop 18px wins and the Phone panel silently does nothing.',
    section: { ...DEVICE_STYLED_SECTION },
    selector: '.builder-preview-section[data-builder-device-scope]',
    read: ['paddingTop'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return sample.styles.paddingTop === '60px'
        ? null
        : `a row with Phone padding-top 60 rendered padding-top ${sample.styles.paddingTop} at 420px — the phone rule is not reaching the row.`;
    },
  },
  {
    id: 'device-styles-tablet-padding-applies-on-a-tablet-and-not-phone-value',
    why:
      'Tablet has its own value (30) and Phone its own (60). At 900px only the tablet rule may match; ' +
      'getting 60 means the phone query is too wide, getting 18 means the tablet rule is missing.',
    section: { ...DEVICE_STYLED_SECTION },
    selector: '.builder-preview-section[data-builder-device-scope]',
    read: ['paddingTop'],
    emulate: { viewport: { width: 900, height: 900 } },
    expect(sample) {
      return sample.styles.paddingTop === '30px'
        ? null
        : `a row with Tablet padding-top 30 rendered padding-top ${sample.styles.paddingTop} at 900px.`;
    },
  },
  {
    id: 'device-styles-leave-desktop-alone',
    why:
      'The other direction, so the two contracts above cannot pass by breaking every width: on a ' +
      'desktop screen the same row keeps its own 18px.',
    section: { ...DEVICE_STYLED_SECTION },
    selector: '.builder-preview-section[data-builder-device-scope]',
    read: ['paddingTop'],
    expect(sample) {
      return sample.styles.paddingTop === '18px'
        ? null
        : `a row whose desktop padding-top is 18 rendered ${sample.styles.paddingTop} on a desktop screen — a device rule is leaking to desktop.`;
    },
  },
  {
    id: 'device-styles-hide-on-phone-hides-the-row',
    why: '"Hide on Phone" must take the row out at phone width — and only there (the desktop contract above reads the same row visible).',
    section: { ...DEVICE_STYLED_SECTION, deviceOverrides: { phone: { hidden: 'true' } } },
    selector: '.builder-preview-section[data-builder-device-scope]',
    read: ['display'],
    emulate: { viewport: { width: 420, height: 900 } },
    hidden: true,
  },
  {
    id: 'row-padding-applies-on-a-row-with-no-background',
    why:
      'Task 86bc14qwy: a row with no background of its own took the theme band\'s spacing as an ' +
      'INLINE padding, and an inline padding beats the stylesheet rule that reads the operator\'s ' +
      'Top/Bottom Padding — so his setting did nothing on those rows, on every site. Measured ' +
      '2026-09-15 at 1440px: --builder-section-padding-top 18px, computed padding-top 0px.',
    section: { ...PLAIN_DEVICE_SECTION, paddingTop: '40', deviceOverrides: undefined },
    selector: '.builder-preview-section:not([data-builder-device-scope])',
    read: ['paddingTop'],
    expect(sample) {
      return sample.styles.paddingTop === '40px'
        ? null
        : `a row with no background and Top Padding 40 rendered padding-top ${sample.styles.paddingTop} — the band's spacing is still overriding it.`;
    },
  },
  {
    id: 'device-styles-phone-padding-applies-on-a-row-with-no-background',
    why:
      'The same row at phone width. The device rules write the row\'s padding CUSTOM PROPERTY, so ' +
      'while the band held an inline padding they could not reach a backgroundless row either — ' +
      'the Phone panel was dead on exactly the rows most pages are made of.',
    section: { ...PLAIN_DEVICE_SECTION },
    selector: '.builder-preview-section[data-builder-device-scope]',
    read: ['paddingTop'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return sample.styles.paddingTop === '60px'
        ? null
        : `a backgroundless row with Phone padding-top 60 rendered padding-top ${sample.styles.paddingTop} at 420px.`;
    },
  },
  {
    id: 'device-styles-keep-reverse-stack-column-order',
    why:
      'The rules element lives INSIDE the row, and the phone Reverse stack rules count the row\'s ' +
      'children with :nth-child(1..6). Placed first it would renumber every column and show the ' +
      'sixth one fourth. It is placed last; this holds that.',
    section: {
      layout: 'six-column',
      mobileLayout: 'reverse-stack',
      deviceOverrides: { phone: { columnGap: '4' } },
      modules: [
        { type: 'heading', text: 'One', settings: {}, column: 'left' },
        { type: 'heading', text: 'Two', settings: {}, column: 'center' },
        { type: 'heading', text: 'Three', settings: {}, column: 'right' },
        { type: 'heading', text: 'Four', settings: {}, column: 'col4' },
        { type: 'heading', text: 'Five', settings: {}, column: 'col5' },
        { type: 'heading', text: 'Six', settings: {}, column: 'col6' },
      ],
    },
    selector: '.builder-preview-section[data-builder-device-scope] > .builder-preview-column:nth-of-type(6)',
    read: ['order'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return Number(sample.styles.order) === -2
        ? null
        : `the sixth column of a Reverse stack row with phone settings resolved order ${sample.styles.order}, not -2 — the rules element is renumbering the columns.`;
    },
  },
  /*
   * PER-DEVICE MODULE STYLES (86bc14pfq), the module half of the row
   * contracts above. Same reason for reading a browser rather than the
   * markup: every failure mode here is invisible in the DOM — a rule that
   * loses to the inline style, a rule that loses to the pre-device mobile
   * stylesheet, or a query at the wrong width.
   */
  {
    id: 'module-device-styles-phone-margin-applies-on-a-phone',
    why:
      'The feature itself. A heading set to 40px of top margin on Phone must get it at phone width. ' +
      'Without !important the inline desktop 0 wins and the Phone panel silently does nothing.',
    section: {
      layout: 'single',
      modules: [{ type: 'heading', text: 'A module styled per device', settings: { marginTop: '0', 'phone.marginTop': '40' } }],
    },
    selector: '.builder-preview-module[data-builder-module-device-scope]',
    read: ['marginTop'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return sample.styles.marginTop === '40px'
        ? null
        : `a module with Phone margin-top 40 rendered margin-top ${sample.styles.marginTop} at 420px — the phone rule is not reaching the module.`;
    },
  },
  /*
   * A BUTTON PER GROUND — task 86bctakk0.
   *
   * Alphire (2026-10-27) puts light buttons on dark sections and dark ones on
   * white. A theme had one button pair, so whichever it chose vanished on the
   * other ground. The theme now carries a pair per ground and each section
   * hands its own to the buttons in it. The same theme, the same Button with
   * no colour of its own, on a dark row and on a white one: it must read on
   * both. The plain pair here is the navy that vanishes on the dark row, so
   * a renderer that ignores the per-ground pairs fails the first contract.
   */
  ...[
    { ground: 'dark', fill: '#0b1020', expectBg: 'rgb(255, 255, 255)' },
    { ground: 'white', fill: '#ffffff', expectBg: 'rgb(18, 41, 77)' },
  ].map(({ ground, fill, expectBg }) => ({
    id: `button-follows-the-theme-pair-for-a-${ground}-section`,
    why:
      'One theme button colour cannot suit both a dark band and a white section: Alphire\'s light ' +
      'buttons vanished on its white sections and any single choice was wrong somewhere (86bctakk0). ' +
      'A Button following the theme must take the pair for the ground it actually sits on.',
    section: {
      layout: 'single',
      background: { mode: 'color', color: fill },
      themeRolePalette: SURFACE_BUTTON_PALETTE,
      modules: [{ type: 'button', text: 'Book a call', settings: THEME_FOLLOWING_BUTTON }],
    },
    selector: '.builder-preview-button',
    read: ['backgroundColor', 'color'],
    series: { count: 1, everyMs: 0, read: ['backgroundColor'], selectors: { row: '.builder-preview-section' } },
    expect(sample) {
      const row = sample.series?.[0]?.row;
      if (!row) return 'the row was not found, so there is no ground to measure the button against.';
      const button = parseRgb(sample.styles.backgroundColor);
      const label = parseRgb(sample.styles.color);
      const behind = parseRgb(row.backgroundColor);
      if (!button || !label || !behind) {
        return `could not read the colours (button ${sample.styles.backgroundColor}, label ${sample.styles.color}, row ${row.backgroundColor}).`;
      }
      if (behind.a < 0.5) return `the row reads as ${row.backgroundColor}, see-through, so the scene is not the ${ground} ground it claims. Fix the scene.`;
      const against = contrastRatio(button, behind);
      if (against < 2) {
        return `on a ${ground} row (${row.backgroundColor}) the theme button is ${sample.styles.backgroundColor} — ` +
          `${against.toFixed(2)}:1, a button that is not there. The section is not handing its buttons the ${ground}-ground pair.`;
      }
      if (sample.styles.backgroundColor !== expectBg) {
        return `the button is ${sample.styles.backgroundColor}, not the theme's ${ground}-ground button ${expectBg}.`;
      }
      const readable = contrastRatio(label, button);
      return readable >= 4.5 ? null : `the label ${sample.styles.color} on ${sample.styles.backgroundColor} is ${readable.toFixed(2)}:1.`;
    },
  })),
  {
    id: 'button-on-a-theme-with-one-pair-is-unchanged',
    why:
      'Existing themes carry one button pair and must render exactly as before (86bctakk0): with no ' +
      'per-ground pair, a dark row\'s button is still the plain theme button.',
    section: {
      layout: 'single',
      background: { mode: 'color', color: '#0b1020' },
      themeRolePalette: { button: '#d9e62e', buttonText: '#12294d' },
      modules: [{ type: 'button', text: 'Book a call', settings: THEME_FOLLOWING_BUTTON }],
    },
    selector: '.builder-preview-button',
    read: ['backgroundColor', 'color'],
    expect(sample) {
      if (sample.styles.backgroundColor !== 'rgb(217, 230, 46)') {
        return `a theme with one button pair painted its button ${sample.styles.backgroundColor}, not its own #d9e62e — an existing theme changed.`;
      }
      return sample.styles.color === 'rgb(18, 41, 77)' ? null : `its label is ${sample.styles.color}, not the theme's #12294d.`;
    },
  },
  {
    id: 'button-on-an-outline-theme-stays-outlined-in-the-dark-section-pair',
    why:
      'A section hands its buttons the pair for its ground (86bctakk0) and a theme can draw its buttons ' +
      'as outlines (86bctakhj). When both landed, the section\'s pair wrote a solid fill over the ' +
      'theme\'s transparent one, so every outline button on a light or dark section became a block ' +
      'again. On a dark row it must be transparent with the dark-ground colour (#ffffff) as border and label.',
    section: {
      layout: 'single',
      background: { mode: 'color', color: '#0b1020' },
      themeRolePalette: SURFACE_BUTTON_PALETTE,
      themeTreatments: { buttonStyle: 'outline' },
      modules: [{ type: 'button', text: 'Book a call', settings: THEME_FOLLOWING_BUTTON }],
    },
    selector: '.builder-preview-button-styled',
    read: ['backgroundColor', 'borderTopColor', 'borderTopStyle', 'borderTopWidth', 'color'],
    expect(sample) {
      const s = sample.styles;
      if (s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent') {
        return `an outline-theme button on a dark row is filled with ${s.backgroundColor} — the section's button pair painted over the theme's outline style.`;
      }
      if (s.borderTopColor !== 'rgb(255, 255, 255)' || s.borderTopStyle === 'none' || !(parseFloat(s.borderTopWidth) > 0)) {
        return `its border is ${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}, not the dark-ground colour #ffffff.`;
      }
      return s.color === 'rgb(255, 255, 255)' ? null : `its label is ${s.color}, not #ffffff — unreadable on a transparent button over a dark row.`;
    },
  },
  /*
   * THE BUTTON'S GLOW (task 86bctde3a). Alphire's buttons wear a cyan haze
   * round the pill — `0 0 22px rgba(0, 217, 255, .18)` — and the Button had
   * only a text-shadow on its letters. A box-shadow lives in no element's box
   * and an ancestor's `overflow: hidden` clips it while getComputedStyle still
   * reports it whole, so these read the PIXELS just outside the button
   * (`pixels`, check_render.mjs) against the same band 120px away.
   * The pair is the point: with the glow off, the bands must read as the
   * ground, or the "glow on" reading proves nothing about the glow.
   */
  ...[
    { glow: true, id: 'button-glow-paints-cyan-outside-the-button' },
    { glow: false, id: 'button-without-glow-paints-nothing-outside-the-button' },
  ].map(({ glow, id }) => ({
    id,
    why: glow
      ? 'A Glow on a Button must reach the screen round all four sides of the pill, on a dark section like ' +
        'Alphire\'s — a glow clipped by its column, or never emitted, leaves the setting ticked and nothing there.'
      : 'Control for the glow contract, and the "existing buttons unchanged" half of 86bctde3a: a Button with ' +
        'no glow paints only the ground just outside its box.',
    section: {
      layout: 'single',
      background: { mode: 'color', color: '#0b1020' },
      modules: [{
        type: 'button',
        text: 'Let\'s Build Something Great',
        settings: {
          buttonColor: '#12294d', borderStyle: 'none', alignment: 'center',
          ...(glow ? { buttonGlow: 'true', buttonGlowColor: '#00d9ff', buttonGlowSize: '22', buttonGlowStrength: '60' } : {}),
        },
      }],
    },
    selector: '.builder-preview-button',
    read: ['boxShadow'],
    pixels: { gap: 2, band: 6, far: 160 },
    expect(sample) {
      const px = sample.pixels;
      if (!px || !px.far || !px.above || !px.below || !px.left || !px.right) {
        return 'the pixels round the button could not be read (off-screen, or the screenshot failed) — nothing was measured.';
      }
      const ground = px.far;
      if (ground.r + ground.g + ground.b > 120) {
        return `the ground 160px away reads rgb(${ground.r}, ${ground.g}, ${ground.b}), not the dark section — fix the scene.`;
      }
      const sides = ['above', 'below', 'left', 'right'];
      const lift = (c) => Math.min(c.g - ground.g, c.b - ground.b);
      if (glow) {
        const dull = sides.filter((side) => lift(px[side]) < 20 || px[side].g - px[side].r < 20);
        return dull.length
          ? `no cyan glow ${dull.map((side) => `${side} (rgb(${px[side].r}, ${px[side].g}, ${px[side].b}))`).join(', ')} the button ` +
            `against the ground rgb(${ground.r}, ${ground.g}, ${ground.b}); its box-shadow reads "${sample.styles.boxShadow}".`
          : null;
      }
      const lit = sides.filter((side) => Math.abs(lift(px[side])) > 6);
      return lit.length
        ? `a button with no glow painted something ${lit.join(', ')} its box (box-shadow "${sample.styles.boxShadow}").`
        : null;
    },
  })),
  {
    id: 'imported-logo-sits-left-of-its-brand-name',
    why:
      'Alphire\'s star logo sits beside "Alphire / AI Agency" in its hero, and an import could ' +
      'only stack it above the name: Builder has no rows inside a column, and a text module ' +
      'stripped any picture not from the gallery (task 86bcv0fhh). The importer now writes the ' +
      'pair as one text module that sets the logo beside the words, with the picture from Site ' +
      'Import\'s own Blob folder (decision A1). This measures the logo LEFT of the words and on ' +
      'the same line — if the allowlist narrows again the picture is stripped and the probe ' +
      'finds nothing; if the flex row is lost the logo stacks above and the boxes stop sharing a line.',
    section: {
      layout: 'single',
      modules: [{
        type: 'text',
        text: lockupHtml({
          src: 'https://astujhe2hvjqd0kf.public.blob.vercel-storage.com/SiteImportApplied/proj_contract/assets/logo.png',
          alt: 'Contract logo',
          widthPx: 86,
          gapPx: 24,
          wordsHtml: '<p>Alphire</p><p>AI Agency</p>',
        }),
        settings: {},
      }],
    },
    serve: [{
      url: 'https://astujhe2hvjqd0kf.public.blob.vercel-storage.com/SiteImportApplied/proj_contract/assets/logo.png',
      file: '../../public/images/Gemini_Generated_starcaster_banner.png',
      contentType: 'image/png',
    }],
    selector: '.builder-preview-module img[src*="/SiteImportApplied/"]',
    read: ['display'],
    probes: {
      beside: {
        subject: '.builder-preview-module img[src*="/SiteImportApplied/"]',
        against: '.builder-preview-module div[style*="min-width"]',
      },
    },
    expect(sample) {
      if (!sample.found) return 'the imported logo is not on the page — a text module stripped its picture, so it can no longer sit beside anything.';
      const probe = sample.probes?.beside;
      if (!probe) return 'no probe was taken — the contract measured nothing, which cannot verify anything.';
      if (probe.missing) return `the probe could not find \`${probe.missing}\` — the logo or its words did not render, so this contract can no longer fail for the right reason.`;
      const logo = probe.subjectBox;
      const words = probe.againstBox;
      if (logo.right - logo.left < 20) return `the logo is ${logo.right - logo.left}px wide — it did not load or was squeezed away, so "beside" proves nothing.`;
      if (logo.right > words.left) {
        return `the logo (${logo.left}-${logo.right}) is not left of its words (${words.left}-${words.right}) — they overlap or the words come first.`;
      }
      if (!(probe.overlapY > 0)) {
        return `the logo and its words do not share a line (vertical overlap ${probe.overlapY}px) — the logo has stacked above the name again.`;
      }
      return null;
    },
  },
  ...[
    { width: 1280, phone: false },
    { width: 420, phone: true },
  ].map(({ width, phone }) => ({
    id: phone
      ? 'crm-form-half-width-questions-stack-on-a-phone'
      : 'crm-form-labels-above-and-two-half-questions-share-a-row',
    why:
      'Label Position "Above" and half-width questions (task SC-860) exist so an imported contact form ' +
      'comes out the shape of the original: Bayside\'s has every label over its box and First and Last ' +
      'side by side. jsdom checks the classes; only a browser can say the two boxes really sit on one ' +
      'line, at about half the width of a full question, with each label above its box — and that on a ' +
      'phone they take a whole row each again, because two half boxes at 420px are too narrow to type in. ' +
      'The form is served from a fixture, so this needs no database.',
    section: {
      layout: 'single',
      modules: [{ type: 'crm-form', text: '', settings: { crmFormId: 'form_contract_layout' } }],
    },
    serve: [{
      url: /\/api\/crm\/forms\/form_contract_layout/,
      json: {
        ok: true,
        data: {
          id: 'form_contract_layout',
          heading: '',
          submitLabel: 'Send',
          successMessage: 'Thanks',
          errorMessage: 'Sorry',
          crmConfigId: 'crm_contract',
          styles: { labelPosition: 'above', fieldWidth: '100%' },
          fields: [
            { key: 'first_name', label: 'First', type: 'text', required: true, width: 'half' },
            { key: 'last_name', label: 'Last', type: 'text', required: true, width: 'half' },
            { key: 'email', label: 'Email', type: 'email', required: true },
          ],
        },
      },
    }],
    emulate: { liveSite: true, viewport: { width, height: 900 } },
    selector: 'form.builder-crm-form',
    read: ['display'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['display'],
      selectors: {
        first: 'input[name="first_name"]',
        last: 'input[name="last_name"]',
        email: 'input[name="email"]',
        firstLabel: 'label:has(> input[name="first_name"]) > span',
        mark: 'label:has(> input[name="first_name"]) .builder-crm-form-required',
      },
    },
    expect(sample) {
      if (!sample.found) return 'no CRM form rendered — the fixture form was not served or the module drew nothing.';
      const f = sample.series?.[0];
      if (!f) return 'no series frame was taken — the contract measured nothing.';
      if (!f.first || !f.last || !f.email) return 'a question\'s box is missing — First, Last and Email must all render.';
      if (!f.firstLabel) return 'First has no label span.';
      if (!f.mark) return 'First is required but its label carries no asterisk.';
      if (f.email.width < 100) return `the Email box is ${Math.round(f.email.width)}px wide — too narrow to judge anything against.`;
      if (!(f.firstLabel.top + f.firstLabel.height <= f.first.top + 1)) {
        return `First's label (top ${Math.round(f.firstLabel.top)}, height ${Math.round(f.firstLabel.height)}) is not above its box (top ${Math.round(f.first.top)}) — the labels are still beside.`;
      }
      if (phone) {
        if (!(f.last.top > f.first.top + f.first.height)) {
          return `at ${width}px Last (top ${Math.round(f.last.top)}) sits on First's line (top ${Math.round(f.first.top)}) — half questions must stack on a phone.`;
        }
        if (Math.abs(f.first.width - f.email.width) > 2) {
          return `at ${width}px First is ${Math.round(f.first.width)}px and Email ${Math.round(f.email.width)}px — a half question must take the whole row on a phone.`;
        }
        return null;
      }
      if (Math.abs(f.first.top - f.last.top) > 1) {
        return `First (top ${Math.round(f.first.top)}) and Last (top ${Math.round(f.last.top)}) are not on one line — two half-width questions must share a row.`;
      }
      const ratio = f.first.width / f.email.width;
      if (ratio < 0.4 || ratio > 0.6) {
        return `First is ${Math.round(f.first.width)}px against Email's ${Math.round(f.email.width)}px (${ratio.toFixed(2)}) — a half question should be about half as wide.`;
      }
      if (!(f.email.top > f.first.top + f.first.height)) return 'Email is not below First and Last — a full question must take its own row.';
      return null;
    },
  })),
  ...[
    { width: 1280, phone: false },
    { width: 420, phone: true },
  ].map(({ width, phone }) => ({
    id: phone ? 'crm-form-yes-no-tick-box-sits-beside-its-label-on-a-phone' : 'crm-form-yes-no-tick-box-sits-beside-its-label',
    why:
      'A yes/no question on a CRM form (task SC-1123) was drawn as a full-width text box: a big empty ' +
      'square in the middle of the form, far from its sentence, so a visitor took it for a stray box. ' +
      'Only a browser can say where the box sits, so this measures it: native size, at the form\'s ' +
      'left edge, level with its label text — on desktop and at phone width. Served from a fixture, ' +
      'so it needs no database.',
    section: {
      layout: 'single',
      modules: [{ type: 'crm-form', text: '', settings: { crmFormId: 'form_contract_yesno' } }],
    },
    serve: [{
      url: /\/api\/crm\/forms\/form_contract_yesno/,
      json: {
        ok: true,
        data: {
          id: 'form_contract_yesno',
          heading: '',
          submitLabel: 'Send',
          successMessage: 'Thanks',
          errorMessage: 'Sorry',
          crmConfigId: 'crm_contract',
          fields: [
            { key: 'email', label: 'Email', type: 'email', required: true },
            { key: 'consent', label: 'I have read the privacy notice.', type: 'boolean', required: false },
          ],
        },
      },
    }],
    emulate: { liveSite: true, viewport: { width, height: 900 } },
    selector: 'form.builder-crm-form',
    read: ['display'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['display'],
      selectors: {
        edge: 'label:has(> input[name="email"]) > span',
        email: 'input[name="email"]',
        box: 'input[name="consent"]',
        text: 'label:has(> input[name="consent"]) > span',
      },
    },
    expect(sample) {
      if (!sample.found) return 'no CRM form rendered — the fixture form was not served or the module drew nothing.';
      const f = sample.series?.[0];
      if (!f) return 'no series frame was taken — the contract measured nothing.';
      if (!f.box || !f.text || !f.email || !f.edge) return 'the yes/no question did not render its box and its label.';
      if (f.box.width > 24 || f.box.height > 24) {
        return `the tick box is ${Math.round(f.box.width)}x${Math.round(f.box.height)}px — it should be a normal-size box (24px or less), not a text-box-sized square.`;
      }
      if (f.box.left - f.edge.left > 6) {
        return `the tick box starts ${Math.round(f.box.left - f.edge.left)}px right of the form's left content edge (the Email label's) — it should sit at the left.`;
      }
      if (!(f.text.left >= f.box.left + f.box.width - 1) || f.text.left - (f.box.left + f.box.width) > 24) {
        return `the label (left ${Math.round(f.text.left)}) is not right beside the box (right ${Math.round(f.box.left + f.box.width)}).`;
      }
      const boxMid = f.box.top + f.box.height / 2;
      const textMid = f.text.top + f.text.height / 2;
      if (Math.abs(boxMid - textMid) > 8) {
        return `the box (centre ${Math.round(boxMid)}) is not level with its label (centre ${Math.round(textMid)}).`;
      }
      return null;
    },
  })),
  {
    id: 'crm-form-labels-above-thank-you-takes-the-whole-row-on-a-phone',
    why:
      'With Label Position "Above" the form is a two-column grid so two half questions can share a ' +
      'row (task SC-860). The older phone and narrow-column rules put the Thank-you and error banners ' +
      'in column 1, and with labels above that is only HALF the form: on a phone the visitor\'s ' +
      '"Thank you" sat squeezed into the left half beside an empty cell (SC-860 review). Only a ' +
      'browser after a real submit can see it, so this presses Send at 420px against a served reply ' +
      'and measures the banner against the form. No database.',
    section: {
      layout: 'single',
      modules: [{ type: 'crm-form', text: '', settings: { crmFormId: 'form_contract_thanks' } }],
    },
    serve: [
      {
        url: /\/api\/crm\/forms\/form_contract_thanks/,
        json: {
          ok: true,
          data: {
            id: 'form_contract_thanks',
            heading: '',
            submitLabel: 'Send',
            successMessage: 'Thanks for writing to us',
            errorMessage: 'Sorry',
            crmConfigId: 'crm_contract',
            styles: { labelPosition: 'above', fieldWidth: '100%' },
            fields: [
              { key: 'first_name', label: 'First', type: 'text', required: false, width: 'half' },
              { key: 'last_name', label: 'Last', type: 'text', required: false, width: 'half' },
            ],
          },
        },
      },
      // No stamp served, so the send does not wait out the 3-second floor.
      { url: /\/api\/crm\/form-stamp/, json: { ok: true, data: {} } },
      { url: /\/api\/crm\/contact-submit/, json: { ok: true, data: {} } },
    ],
    emulate: { liveSite: true, viewport: { width: 420, height: 900 } },
    click: ['form.builder-crm-form button[type="submit"]'],
    selector: 'form.builder-crm-form .builder-contact-form-message',
    read: ['display'],
    probes: {
      banner: {
        subject: 'form.builder-crm-form .builder-contact-form-message',
        against: 'form.builder-crm-form',
      },
    },
    expect(sample) {
      if (!sample.found) return 'no Thank-you banner appeared after pressing Send — the submit was not answered or the message did not render, so its width cannot be judged.';
      const probe = sample.probes?.banner;
      if (!probe) return 'no probe was taken — the contract measured nothing.';
      if (probe.missing) return `the probe could not find \`${probe.missing}\` — nothing to measure the banner against.`;
      const banner = probe.subjectBox.right - probe.subjectBox.left;
      const form = probe.againstBox.right - probe.againstBox.left;
      if (form < 200) return `the form is ${Math.round(form)}px wide — too narrow to tell half from whole.`;
      if (banner < form * 0.8) {
        return `the Thank-you banner is ${Math.round(banner)}px in a ${Math.round(form)}px form — it is sitting in one of the two label-above columns instead of taking the whole row.`;
      }
      return null;
    },
  },
  {
    id: 'crm-form-choose-one-draws-every-option-as-one-radio-group',
    why:
      'A "Choose one" question (task 86bcynjv7) shows every choice on the page as a round button, ' +
      'so an imported form looks like the original instead of hiding 11 choices in a dropdown. ' +
      'Three ways it fails unseen: an option missing, the buttons not sharing one `name` (then ' +
      'several can be picked and the answer is whichever posted last), or the generic form rule ' +
      'that makes every input 100% wide and 42px tall stretching each button across the column. ' +
      'The form is served from a fixture, so this needs no database.',
    section: {
      layout: 'single',
      modules: [{ type: 'crm-form', text: '', settings: { crmFormId: 'form_contract_choices' } }],
    },
    serve: [{
      url: /\/api\/crm\/forms\/form_contract_choices/,
      json: {
        ok: true,
        data: {
          id: 'form_contract_choices',
          heading: 'Join the crew',
          submitLabel: 'Send',
          successMessage: 'Thanks',
          errorMessage: 'Sorry',
          crmConfigId: 'crm_contract',
          fields: [
            { key: 'email', label: 'Email', type: 'email', required: true },
            { key: 'skill', label: 'Main skill', type: 'radio', required: true, options: ['Acting', 'Writing', 'Music', 'Camera'] },
            // After the radio group on purpose: every selector below takes the FIRST match.
            { key: 'enjoys', label: 'Also enjoys', type: 'checkboxes', required: false, options: ['Writing', 'Music', 'Film'] },
          ],
        },
      },
    }],
    emulate: { liveSite: true },
    // The fieldset itself is `display: contents` (it joins the form's grid), so
    // it has no box; the choices container is what occupies the page.
    selector: '.builder-crm-form-choice-field .builder-crm-form-choices',
    read: ['display'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['display'],
      attrs: ['type', 'name', 'value'],
      selectors: {
        legend: '.builder-crm-form-choice-field > legend',
        choices: '.builder-crm-form-choice-field .builder-crm-form-choices',
        o1: '.builder-crm-form-choices > .builder-crm-form-choice:nth-child(1) input',
        o2: '.builder-crm-form-choices > .builder-crm-form-choice:nth-child(2) input',
        o3: '.builder-crm-form-choices > .builder-crm-form-choice:nth-child(3) input',
        o4: '.builder-crm-form-choices > .builder-crm-form-choice:nth-child(4) input',
        o5: '.builder-crm-form-choices > .builder-crm-form-choice:nth-child(5) input',
      },
    },
    expect(sample) {
      if (!sample.found) return 'no "Choose one" fieldset rendered — the radio field was dropped or drawn as something else.';
      const f = sample.series?.[0];
      if (!f) return 'no series frame was taken — the contract measured nothing.';
      if (!f.legend) return 'the question has no <legend> — its label is missing, or it is not a fieldset.';
      const opts = [f.o1, f.o2, f.o3, f.o4];
      const missing = opts.findIndex((o) => !o);
      if (missing !== -1) return `option ${missing + 1} of 4 rendered no input — every configured choice must be on the page.`;
      if (f.o5) return 'a fifth input rendered for a question with four options — something is adding choices.';
      const types = opts.map((o) => o.type);
      if (types.some((t) => t !== 'radio')) return `the choices rendered as ${types.join(', ')} — expected four radio buttons.`;
      const names = new Set(opts.map((o) => o.name));
      if (names.size !== 1 || !names.has('skill')) {
        return `the four buttons carry names ${[...names].join(', ')} — they must share the field's one name ("skill") or more than one can be picked.`;
      }
      const values = opts.map((o) => o.value).join(', ');
      if (values !== 'Acting, Writing, Music, Camera') return `the buttons answer ${values} — expected the options in order.`;
      const wide = opts.find((o) => o.width > 40 || o.height > 40);
      if (wide) return `a radio button is ${Math.round(wide.width)}×${Math.round(wide.height)}px — the generic "every input fills its column" rule is stretching it.`;
      return null;
    },
  },
  {
    id: 'crm-form-choose-several-dropdown-keeps-two-choices-and-shows-both-when-closed',
    why:
      'A "Dropdown list (choose several)" question (task 86bcynpyf) is a button that opens a list of ' +
      'tick boxes. Ticking two and clicking away must leave BOTH chosen and the closed box must name ' +
      'both ("Writing, Music"). Ways it fails unseen: the list closing on the first tick (so a second ' +
      'cannot be reached — the click below then fails), the second tick replacing the first, the ' +
      'closed box still saying "Select…", or the list never closing. The form is served from a ' +
      'fixture, so this needs no database.',
    section: {
      layout: 'single',
      modules: [{ type: 'crm-form', text: '', settings: { crmFormId: 'form_contract_multiselect' } }],
    },
    serve: [{
      url: /\/api\/crm\/forms\/form_contract_multiselect/,
      json: {
        ok: true,
        data: {
          id: 'form_contract_multiselect',
          heading: 'Join the crew',
          submitLabel: 'Send',
          successMessage: 'Thanks',
          errorMessage: 'Sorry',
          crmConfigId: 'crm_contract',
          fields: [
            { key: 'email', label: 'Email', type: 'email', required: true },
            { key: 'enjoys', label: 'Also enjoys', type: 'multiselect', required: true, options: ['Writing', 'Music', 'Film'] },
          ],
        },
      },
    }],
    emulate: { liveSite: true },
    // Open it, tick the first two, then click the heading — outside the list.
    click: [
      '.builder-crm-form-multiselect-button',
      '.builder-crm-form-multiselect-list > .builder-crm-form-choice:nth-child(1) input',
      '.builder-crm-form-multiselect-list > .builder-crm-form-choice:nth-child(2) input',
      '.builder-contact-form-heading',
    ],
    selector: '.builder-crm-form-multiselect-button',
    read: ['display'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['display'],
      attrs: ['aria-expanded'],
      selectors: {
        button: '.builder-crm-form-multiselect-button',
        list: '.builder-crm-form-multiselect-list',
      },
    },
    expect(sample) {
      if (!sample.found) return 'no "choose several" dropdown rendered — the field was dropped or drawn as something else.';
      const f = sample.series?.[0];
      if (!f || !f.button) return 'no series frame was taken — the contract measured nothing.';
      if (f.list) return 'the list of tick boxes is still open after clicking outside it.';
      if (f.button['aria-expanded'] !== 'false') return `the closed button says aria-expanded="${f.button['aria-expanded']}" — it must report itself closed.`;
      if (sample.text !== 'Writing, Music') {
        return `the closed box reads "${sample.text}" after ticking Writing and Music — expected "Writing, Music" (both kept, in option order).`;
      }
      if (sample.box.height < 30 || sample.box.width < 120) {
        return `the closed box is ${sample.box.width}×${sample.box.height}px — it should be drawn like the single dropdown, filling the field column.`;
      }
      return null;
    },
  },
  {
    id: 'button-centered-sits-in-the-middle-of-its-column',
    why:
      'A Button set to Centered sat at the left edge of every page (task 86bcg6j0z, operator ' +
      '2026-10-09). The button is inline-flex inside a block wrapper; the generated centring rule ' +
      'puts justify-self on the button (a no-op outside a grid) and text-align on the button ' +
      '(which centres its label, not the button). Commit 77b0738a fixed it on the wrapper in June; ' +
      'the regeneration in 2bd30183 deleted the rule and nothing noticed for three months, because ' +
      'nothing measured WHERE the button was. This does: its box against its wrapper\'s box.',
    section: {
      layout: 'single',
      modules: [{ type: 'button', text: 'Read My Manifesto', settings: { alignment: 'center' } }],
    },
    selector: '.builder-preview-module.is-align-center > .builder-preview-button',
    read: ['display'],
    probes: {
      place: {
        subject: '.builder-preview-module.is-align-center > .builder-preview-button',
        against: '.builder-preview-module.is-align-center',
      },
    },
    expect(sample) {
      const probe = sample.probes?.place;
      if (!probe) return 'no probe was taken — the contract measured nothing, which cannot verify anything.';
      if (probe.missing) return `the probe could not find \`${probe.missing}\` — the centred button did not render, so this contract can no longer fail for the right reason.`;
      const sb = probe.subjectBox;
      const ab = probe.againstBox;
      const room = (ab.right - ab.left) - (sb.right - sb.left);
      if (room < 40) {
        return `the button is ${sb.right - sb.left}px wide in a ${ab.right - ab.left}px wrapper — a button that fills its column cannot be off-centre, so this measurement proves nothing.`;
      }
      const offset = (sb.left + sb.right) / 2 - (ab.left + ab.right) / 2;
      return Math.abs(offset) <= 2
        ? null
        : `a button set to Centered sits ${Math.round(offset)}px off the middle of its column (button ${Math.round(sb.left)}-${Math.round(sb.right)}, column ${Math.round(ab.left)}-${Math.round(ab.right)}) — its Alignment is not reaching the wrapper.`;
    },
  },
  ...[
    { width: 1200, tracks: 3, id: 'news-headlines-columns-setting-makes-that-many-columns' },
    { width: 420, tracks: 1, id: 'news-headlines-collapses-to-one-column-on-a-phone' },
  ].map(({ width, tracks, id }) => ({
    id,
    why:
      'SC-1113: the News Headlines Columns setting must reach the grid (3 here), and the grid must ' +
      'collapse to a single column on a phone. Both live in CSS nothing else measures — the inline ' +
      'grid-template-columns carries the setting and a !important media rule undoes it on a phone, so ' +
      'either one failing renders a plausible-looking list in the wrong shape. The headlines are served ' +
      'from the public address (no network, no database).',
    module: {
      id: 'news-contract',
      type: 'news-headlines',
      settings: { feeds: JSON.stringify([{ url: 'https://news.example.com/rss', source: 'Example', topic: '' }]), count: '6', columns: '3' },
    },
    serve: [{
      url: /\/api\/public\/news-headlines/,
      json: {
        ok: true,
        data: {
          items: [1, 2, 3, 4, 5, 6].map((n) => ({
            title: `Headline number ${n}`, link: `https://news.example.com/story-${n}`, source: 'Example',
            topic: '', excerpt: 'A short plain-text excerpt.', publishedAt: new Date(Date.now() - n * 3600000).toISOString(),
          })),
        },
      },
    }],
    emulate: { liveSite: true, viewport: { width, height: 900 } },
    selector: '.builder-news-headlines-list',
    read: ['display', 'gridTemplateColumns'],
    expect(sample) {
      if (sample.styles.display !== 'grid') return `the headlines render as ${sample.styles.display}, not a grid — the module's CSS is not reaching the page.`;
      const columns = String(sample.styles.gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean);
      return columns.length === tracks
        ? null
        : `the headlines have ${columns.length} column(s) at ${width}px, expected ${tracks} — ${tracks === 1 ? 'the phone rule is not collapsing the grid' : 'the Columns setting is not reaching the grid'}.`;
    },
  })),
  ...[
    { id: 'news-headlines-search-menu-and-listen-are-off-by-default', on: false },
    { id: 'news-headlines-search-menu-and-listen-appear-when-switched-on-and-listen-is-visible', on: true },
  ].map(({ id, on }) => ({
    id,
    why:
      'SC-1118: the search box, topic menu and Listen buttons are each a setting, off by default, so a ' +
      'site that never asked for them must not grow them. When they ARE on they must be visible: the ' +
      'first cut gave the Listen button no colour, background or border, so it inherited white text on a ' +
      'see-through button and every check passed over a page with blank space under each headline. ' +
      'This reads the button\'s own colours and compares them with the page behind it.',
    module: {
      id: 'news-controls-contract',
      type: 'news-headlines',
      settings: {
        feeds: JSON.stringify([{ url: 'https://news.example.com/rss', source: 'Example', topic: 'News' }]),
        count: '4', columns: '1',
        ...(on ? { showSearch: 'true', showTopicMenu: 'true', showListen: 'true' } : {}),
      },
    },
    serve: [{
      url: /\/api\/public\/news-headlines/,
      json: {
        ok: true,
        data: {
          items: [1, 2, 3, 4].map((n) => ({
            title: `Headline number ${n}`, link: `https://news.example.com/story-${n}`, source: 'Example',
            topic: n % 2 ? 'News' : 'Sports', excerpt: 'A short plain-text excerpt.', publishedAt: new Date(Date.now() - n * 3600000).toISOString(),
          })),
        },
      },
    }],
    emulate: { liveSite: true, viewport: { width: 1200, height: 900 } },
    selector: '.builder-news-headlines-list',
    read: ['display'],
    series: {
      count: 1, everyMs: 0,
      read: ['display', 'color', 'backgroundColor', 'borderTopWidth', 'borderTopStyle', 'borderTopColor'],
      selectors: {
        list: '.builder-news-headlines-list',
        search: '.builder-news-headlines-search',
        menu: '.builder-news-headlines-topic-menu',
        listen: '.builder-news-headlines-listen',
        page: 'body',
      },
    },
    expect(sample) {
      const frame = sample.series?.[0];
      if (!frame) return 'no reading was taken, so nothing was measured.';
      if (!frame.list) return 'the headline list did not render, so this contract can no longer fail for the right reason.';
      if (!on) {
        const stray = ['search', 'menu', 'listen'].filter((name) => frame[name]);
        return stray.length ? `the ${stray.join(', ')} control(s) appear with every setting off — they must be opt-in.` : null;
      }
      for (const [name, label] of [['search', 'search box'], ['menu', 'topic menu'], ['listen', 'Listen button']]) {
        if (!frame[name]) return `the ${label} is switched on and did not render.`;
      }
      const listen = frame.listen;
      const channels = (css) => (String(css).match(/[\d.]+/g) || []).map(Number);
      const text = channels(listen.color);
      const behind = channels(listen.backgroundColor);
      const page = channels(frame.page.backgroundColor);
      const clear = (rgba) => rgba.length === 4 && rgba[3] === 0;
      const fill = clear(behind) ? page : behind;
      const near = (a, b) => a.slice(0, 3).every((v, i) => Math.abs(v - (b[i] ?? 255)) < 40);
      // A border only counts if it is a different colour from what is behind the button:
      // the border is currentColor, so a white-on-white button has a white border too.
      const hasBorder = parseFloat(listen.borderTopWidth) > 0 && listen.borderTopStyle !== 'none'
        && !near(channels(listen.borderTopColor), fill);
      if (!hasBorder && clear(behind)) {
        return `the Listen button has no visible border and no background (text ${listen.color}) — it is only floating words.`;
      }
      // The words themselves must contrast with what is behind them, border or not.
      if (near(text, fill)) {
        return `the Listen button's text (${listen.color}) is the same colour as what is behind it (${clear(behind) ? frame.page.backgroundColor : listen.backgroundColor}) — it cannot be seen.`;
      }
      return null;
    },
  })),
  // Word cloud (SC-1147): a heavier word is drawn larger than a lighter one.
  {
    id: 'word-cloud-heavier-word-is-drawn-larger',
    why:
      'SC-1147: each word has a weight from 1 to 10 that sets its size. Three words here, listed lightest ' +
      'to heaviest in the order listed; the font size of each is read from the page and must rise with the weight.',
    module: {
      id: 'word-cloud-contract',
      type: 'word-cloud',
      settings: {
        words: JSON.stringify([
          { id: 'a', text: 'light', weight: 2 },
          { id: 'b', text: 'middle', weight: 6 },
          { id: 'c', text: 'heavy', weight: 10 },
        ]),
        arrangement: 'listed',
      },
    },
    emulate: { liveSite: true },
    selector: '.builder-word-cloud',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['fontSize'],
      selectors: {
        root: '.builder-word-cloud',
        light: '.builder-word-cloud-word:nth-child(1)',
        middle: '.builder-word-cloud-word:nth-child(2)',
        heavy: '.builder-word-cloud-word:nth-child(3)',
      },
    },
    expect(sample) {
      const f = sample.series?.[0];
      if (!f || !f.root) return 'the word cloud did not render, so nothing was measured.';
      if (!f.light || !f.middle || !f.heavy) return 'one of the three words did not render.';
      const [a, b, c] = [f.light, f.middle, f.heavy].map((w) => parseFloat(w.fontSize));
      if (!(a < b && b < c)) return `the words are drawn at ${a}px, ${b}px and ${c}px for weights 2, 6 and 10 — a heavier word is not larger.`;
      return null;
    },
  },
  // Word cloud (SC-1147 rework): a 40-character word at the heaviest weight must not widen the page.
  {
    id: 'word-cloud-long-word-stays-inside-the-page',
    why:
      'SC-1147 review: a 40-character word at weight 10 measured 1715px inside a 640px cloud and gave the page a ' +
      'sideways scrollbar (white-space: nowrap). A long word must break inside the cloud, as WaveCenter does.',
    module: {
      id: 'word-cloud-long-contract',
      type: 'word-cloud',
      settings: {
        words: JSON.stringify([
          { id: 'a', text: 'A rather long word cloud phrase here ok!', weight: 10 },
          { id: 'b', text: 'short', weight: 3 },
        ]),
        arrangement: 'listed',
      },
    },
    emulate: { liveSite: true, viewport: { width: 375, height: 800 } },
    selector: '.builder-word-cloud',
    read: ['display'],
    expect(sample) {
      if (sample.page.scrollWidth > sample.page.clientWidth) {
        return `the page is ${sample.page.scrollWidth}px wide on a ${sample.page.clientWidth}px screen — a long word runs off the side.`;
      }
      return null;
    },
  },
  // Questions and answers (SC-1122)
  ...[
    { id: 'faq-starts-folded-shut', clicks: [], settings: {}, expect: { open: 0, expanded: ['false', 'false', 'false'] } },
    { id: 'faq-clicking-a-question-opens-its-answer', clicks: [1], settings: {}, expect: { open: 1, expanded: ['false', 'true', 'false'] } },
    { id: 'faq-clicking-twice-closes-it-again', clicks: [1, 1], settings: {}, expect: { open: 0, expanded: ['false', 'false', 'false'] } },
    { id: 'faq-first-item-open-when-asked', clicks: [], settings: { firstOpen: 'true' }, expect: { open: 1, expanded: ['true', 'false', 'false'] } },
    { id: 'faq-only-one-open-at-a-time-closes-the-other', clicks: [0, 2], settings: { onlyOneOpen: 'true' }, expect: { open: 1, expanded: ['false', 'false', 'true'] } },
    { id: 'faq-several-can-be-open-without-the-switch', clicks: [0, 2], settings: {}, expect: { open: 2, expanded: ['true', 'false', 'true'] } },
  ].map(({ id, clicks, settings, expect: want }) => ({
    id,
    why:
      'SC-1122: each question is a button that opens and closes its answer, announces whether it is open ' +
      '(aria-expanded), starts shut unless "first open" is on, and with "only one open" opening a second ' +
      'closes the first. Three items here; clicks are by position.',
    module: {
      id: 'faq-contract',
      type: 'faq',
      settings: {
        items: JSON.stringify([
          { id: 'a', question: 'First question?', answer: '<p>First answer.</p>' },
          { id: 'b', question: 'Second question?', answer: '<p>Second answer.</p>' },
          { id: 'c', question: 'Third question?', answer: '<p>Third answer.</p>' },
        ]),
        ...settings,
      },
    },
    emulate: { liveSite: true },
    click: clicks.map((n) => `.builder-fold:nth-child(${n + 1}) .builder-fold-button`),
    selector: '.builder-faq',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'],
      selectors: {
        root: '.builder-faq',
        b1: '.builder-fold:nth-child(1) .builder-fold-button',
        b2: '.builder-fold:nth-child(2) .builder-fold-button',
        b3: '.builder-fold:nth-child(3) .builder-fold-button',
        p1: '.builder-fold:nth-child(1) .builder-fold-panel',
        p2: '.builder-fold:nth-child(2) .builder-fold-panel',
        p3: '.builder-fold:nth-child(3) .builder-fold-panel',
      },
      attrs: ['aria-expanded', 'hidden'],
    },
    expect(sample) {
      const f = sample.series?.[0];
      if (!f || !f.root) return 'the questions list did not render, so nothing was measured.';
      const buttons = [f.b1, f.b2, f.b3];
      if (buttons.some((b) => !b)) return 'one of the three questions did not render as a button.';
      const got = buttons.map((b) => b['aria-expanded']);
      if (got.join() !== want.expanded.join()) return `aria-expanded reads [${got.join(', ')}], expected [${want.expanded.join(', ')}].`;
      const shown = [f.p1, f.p2, f.p3].filter((p) => p && p.display !== 'none').length;
      if (shown !== want.open) return `${shown} answer(s) are visible, expected ${want.open}.`;
      return null;
    },
  })),
  // Audio player (SC-1125)
  ...[
    { id: 'audio-plays-in-place-with-controls-and-no-autoplay', clicks: [], expect: { player: true, expanded: 'false', shown: false } },
    { id: 'audio-transcript-opens-when-its-control-is-pressed', clicks: [0], expect: { player: true, expanded: 'true', shown: true } },
    { id: 'audio-transcript-closes-when-pressed-again', clicks: [0, 0], expect: { player: true, expanded: 'false', shown: false } },
  ].map(({ id, clicks, expect: want }) => ({
    id,
    why:
      'SC-1125: the chosen recording plays on the page in the browser\'s own player (controls, no autoplay, ' +
      'metadata only), and the transcript sits folded under a "Show transcript" button that opens and closes it.',
    module: {
      id: 'audio-contract',
      type: 'audio',
      settings: { audioUrl: '/media/contract.mp3', title: 'Listen to this', transcript: '<p>The words spoken.</p>' },
    },
    emulate: { liveSite: true },
    click: clicks.map(() => '.builder-audio .builder-fold-button'),
    selector: '.builder-audio',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'],
      selectors: {
        root: '.builder-audio',
        player: '.builder-audio audio.builder-audio-player',
        button: '.builder-audio .builder-fold-button',
        panel: '.builder-audio .builder-fold-panel',
      },
      attrs: ['controls', 'autoplay', 'preload', 'src', 'aria-expanded', 'hidden'],
    },
    expect(sample) {
      const f = sample.series?.[0];
      if (!f || !f.root) return 'the audio module did not render, so nothing was measured.';
      if (!f.player) return 'no <audio> player rendered, so the recording cannot play on the page.';
      if (f.player.controls == null) return 'the player has no controls.';
      if (f.player.autoplay != null) return 'the player autoplays; it must wait for the visitor.';
      if (!String(f.player.src || '').includes('contract.mp3')) return `the player points at "${f.player.src}", not the chosen file.`;
      if (!f.button) return 'no "Show transcript" control rendered.';
      if (f.button['aria-expanded'] !== want.expanded) return `aria-expanded reads ${f.button['aria-expanded']}, expected ${want.expanded}.`;
      const shown = Boolean(f.panel) && f.panel.display !== 'none';
      if (shown !== want.shown) return `the transcript is ${shown ? 'visible' : 'hidden'}, expected ${want.shown ? 'visible' : 'hidden'}.`;
      return null;
    },
  })),
  {
    id: 'audio-with-no-file-shows-nothing-on-a-live-site',
    why: 'SC-1125 (landmine 16): with no file chosen, the live page must not show an empty box or a builder-facing note.',
    module: { id: 'audio-empty-contract', type: 'audio', settings: { audioUrl: '', title: '', transcript: '' } },
    emulate: { liveSite: true },
    selector: '.builder-audio, .builder-only-note',
    absent: true,
  },
  {
    id: 'audio-with-no-file-tells-the-builder-to-pick-one',
    why: 'SC-1125 (landmine 17): the same empty module in the Builder says why nothing plays.',
    module: { id: 'audio-empty-builder-contract', type: 'audio', settings: { audioUrl: '' } },
    selector: '.builder-only-note',
    read: ['display'],
    expect(sample) {
      if (!/Pick an audio file/.test(sample.text)) return `the Builder note reads "${sample.text.slice(0, 80)}".`;
      return null;
    },
  },
  ...[
    { id: 'quiz-wrong-pick-marks-both-answers-and-shows-the-explanation', picks: [2], expectState: 'answered', wrong: true },
    { id: 'quiz-playing-to-the-end-shows-the-score', picks: [0, 'next', 0, 'next', 0, 'next'], expectState: 'done' },
    { id: 'quiz-play-again-starts-over-with-nothing-picked', picks: [0, 'next', 0, 'next', 0, 'next', 'next'], expectState: 'asking', again: true },
  ].map(({ id, picks, expectState, wrong, again }) => {
    const seq = picks.map((p) => (p === 'next' ? '.builder-quiz-button' : `.builder-quiz-answer:nth-child(${p + 1})`));
    return {
      id,
      why:
        'SC-1121: a visitor picks an answer and must see, at once, which was right and which was wrong ' +
        '(by a word as well as colour), the explanation and the source link; Next moves on; the last ' +
        'one ends in a score. Three questions here, the right answers being 2nd, 1st, 1st. Picking ' +
        '[wrong, right, right] must read "You got 2 of 3". Nothing is served or saved: the quiz runs on ' +
        'the page alone.',
      module: {
        id: 'quiz-contract',
        type: 'quiz',
        settings: {
          questions: JSON.stringify([
            { id: 'a', question: 'First question?', answers: ['Wrong one', 'Right one', 'Wrong two'], correct: 1, explanation: 'Because it is the second.', sourceLabel: 'The source', sourceUrl: 'https://example.com/a' },
            { id: 'b', question: 'Second question?', answers: ['Right one', 'Wrong one'], correct: 0, explanation: 'Because it is the first.', sourceLabel: '', sourceUrl: '' },
            { id: 'c', question: 'Third question?', answers: ['Right one', 'Wrong one'], correct: 0, explanation: 'Still the first.', sourceLabel: '', sourceUrl: '' },
          ]),
        },
      },
      emulate: { liveSite: true },
      click: seq,
      selector: '.builder-quiz',
      read: ['display'],
      series: {
        count: 1, everyMs: 0, read: ['display'],
        attrs: ['data-state', 'data-mark'],
        selectors: {
          root: '.builder-quiz',
          right: '.builder-quiz-answer.is-right',
          wrongMark: '.builder-quiz-answer.is-wrong',
          explanation: '.builder-quiz-explanation',
          source: '.builder-quiz-source a',
          score: '.builder-quiz-score',
        },
      },
      expect(sample) {
        const f = sample.series?.[0];
        if (!f || !f.root) return 'the quiz did not render, so nothing was measured.';
        const state = f.root['data-state'];
        if (state !== expectState) return `the quiz is in state "${state}", expected "${expectState}" after those clicks.`;
        if (again) {
          if (!/Question 1 of 3/.test(sample.text)) return `after Play again the quiz reads "${sample.text.slice(0, 60)}", expected it back at "Question 1 of 3".`;
          if (f.right || f.wrongMark) return 'after Play again an answer is still marked from the last game.';
          return null;
        }
        if (wrong) {
          if (!f.right || !/Right/.test(sample.text)) return 'after a pick, the right answer is not marked right (with the word "Right").';
          if (!f.wrongMark || !/Wrong/.test(sample.text)) return 'after a wrong pick, that answer is not marked wrong (with the word "Wrong").';
          if (!f.explanation) return 'the explanation did not appear after answering.';
          if (!f.source) return 'the source link did not appear after answering.';
          if (!/Question 1 of 3/.test(sample.text)) return 'the progress line does not read "Question 1 of 3".';
          return null;
        }
        if (!f.score) return 'no score appeared after the last question.';
        if (!/You got 2 of 3/.test(sample.text)) return `the score screen reads "${sample.text.slice(0, 80)}", expected "You got 2 of 3".`;
        return null;
      },
    };
  }),
  {
    id: 'feature-card-edge-to-edge-picture-touches-the-card-sides',
    why:
      'Press Play\'s home page needed cards whose picture runs to the card\'s edges (SC-1096); Feature ' +
      'Cards could only inset it. The first cut padded the words without border-box, so they ran out ' +
      'of the right side of the card. This measures both: the picture fills the card, the words stay in.',
    section: {
      layout: 'single',
      modules: [{
        type: 'feature-cards',
        settings: {
          imageFit: 'edge', textStyle: 'plain', cardAlign: 'left', showIcons: 'false',
          cards: JSON.stringify([
            { id: 'a', eyebrow: 'Daily knowledge', title: 'A title long enough to reach the far side of its card', body: 'Words long enough to wrap, so a box wider than the card would show past its right-hand side.', imageUrl: '/images/Gemini_Generated_starcaster_banner.png' },
          ]),
        },
      }],
    },
    selector: '.builder-preview-feature-card-eyebrow',
    read: ['display'],
    probes: {
      picture: { subject: '.builder-preview-feature-card-media', against: '.builder-preview-feature-card' },
      words: { subject: '.builder-preview-feature-card-copy', against: '.builder-preview-feature-card' },
    },
    expect(sample) {
      for (const name of ['picture', 'words']) {
        const probe = sample.probes?.[name];
        if (!probe) return `no ${name} probe was taken, so nothing was measured.`;
        if (probe.missing) return `the ${name} probe could not find \`${probe.missing}\`.`;
      }
      const { picture, words } = sample.probes;
      const gap = (picture.subjectBox.left - picture.againstBox.left) + (picture.againstBox.right - picture.subjectBox.right);
      if (gap > 4) return `the edge-to-edge picture leaves ${Math.round(gap)}px of card beside it.`;
      const over = words.subjectBox.right - words.againstBox.right;
      return over > 1 ? `the card's words run ${Math.round(over)}px past its right side.` : null;
    },
  },
  {
    id: 'button-beside-previous-shares-its-line',
    why:
      'Two buttons in one column always stacked, so a hero\'s pair of buttons could not sit side by ' +
      'side (SC-1096). The second is ticked "Same Line"; the third is not, and must ' +
      'still start its own line.',
    section: {
      layout: 'single',
      modules: [
        { type: 'button', text: 'First', settings: { href: '/first', alignment: 'left' } },
        { type: 'button', text: 'Second', settings: { href: '/second', alignment: 'left', besidePrevious: 'true' } },
        { type: 'button', text: 'Third', settings: { href: '/third', alignment: 'left' } },
      ],
    },
    selector: '.builder-preview-button',
    read: ['display'],
    probes: {
      beside: { subject: '.builder-preview-button[href*="second"]', against: '.builder-preview-button[href*="first"]' },
      below: { subject: '.builder-preview-button[href*="third"]', against: '.builder-preview-button[href*="first"]' },
    },
    expect(sample) {
      for (const name of ['beside', 'below']) {
        const probe = sample.probes?.[name];
        if (!probe) return `no ${name} probe was taken, so nothing was measured.`;
        if (probe.missing) return `the ${name} probe could not find \`${probe.missing}\`.`;
      }
      const { beside, below } = sample.probes;
      if (beside.subjectBox.left < beside.againstBox.right || Math.abs(beside.subjectBox.top - beside.againstBox.top) > 2) {
        return 'the button ticked "Same Line" is not on the same line as the one before it.';
      }
      return below.subjectBox.top >= below.againstBox.bottom ? null : 'an unticked button joined the line above it.';
    },
  },
  {
    id: 'image-crop-sets-the-picture-frame-proportions',
    why:
      'Press Play\'s hero shows a wide photo cropped nearly square, and the Image module could only ' +
      'show a picture at its own proportions (SC-1096). Crop 1:1 on a wide banner must measure square.',
    section: {
      layout: 'single',
      modules: [{ type: 'image', settings: { url: '/images/Gemini_Generated_starcaster_banner.png', size: '50', imageCrop: '1-1', borderThickness: '0' } }],
    },
    selector: 'figure.builder-preview-image',
    read: ['display'],
    probes: { frame: { subject: 'figure.builder-preview-image img', against: 'figure.builder-preview-image' } },
    expect(sample) {
      const probe = sample.probes?.frame;
      if (!probe) return 'no probe was taken, so nothing was measured.';
      if (probe.missing) return `the probe could not find \`${probe.missing}\`.`;
      for (const [what, box] of [['picture', probe.subjectBox], ['frame', probe.againstBox]]) {
        const w = box.right - box.left, h = box.bottom - box.top;
        if (w < 50) return `the ${what} is ${Math.round(w)}px wide, too small to measure.`;
        if (Math.abs(w - h) > 2) return `Crop 1:1 drew the ${what} ${Math.round(w)} by ${Math.round(h)}.`;
      }
      return null;
    },
  },
  {
    id: 'menu-link-to-a-named-section-lands-on-it',
    why:
      'On baysidepartners.com the menu\'s About Us, Services and Contact Us did nothing: they were ' +
      '`/#about-us`-style jump links and no section on any StarCaster page could carry a name ' +
      '(task SC-852, operator 2026-11-17). A section now has an Anchor name, rendered as its id, ' +
      'and a menu item stores the section by its id — so the name in the address is looked up at ' +
      'render time and renaming the anchor breaks nothing. This puts a menu at the top of a page ' +
      'that scrolls, links one item to the subject section by REFERENCE with a stale saved name ' +
      '("old-name"), says the section is now named "contact-us", clicks the item and measures ' +
      'where the section ended up: at the top of the window, with the link pointing at #contact-us.',
    section: {
      layout: 'single',
      anchorName: 'contact-us',
      spacers: 3,
      leadSections: [{
        modules: [{
          type: 'navigation',
          settings: {
            navItems: JSON.stringify([
              { id: 'jump', label: 'Contact Us', href: 'page:4242#section-render-contract|/old-page#old-name' },
            ]),
          },
        }],
      }],
      modules: [{ type: 'heading', text: 'Contact Us', settings: {} }],
    },
    // The page the preview is drawn on, and the section's name NOW.
    pageAddresses: { 4242: 'builder-preview.html', '4242#section-render-contract': 'contact-us' },
    emulate: { reducedMotion: 'reduce' },
    click: '.site-nav-link[href*="#"]',
    selector: '#contact-us',
    read: ['display'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['display'],
      attrs: ['href', 'id'],
      selectors: { link: '.site-nav-link[href*="#"]', section: 'section#contact-us' },
    },
    expect(sample) {
      if (!sample.found) return 'no section carries the id "contact-us" — the Anchor name did not reach the rendered page.';
      const frame = sample.series?.[0];
      if (!frame?.link) return 'the menu item did not render as a link, so where it points could not be read.';
      if (!frame.section) return 'the named section was not found after the click, so where it landed could not be measured.';
      const href = String(frame.link.href || '');
      if (href.endsWith('#old-name')) return `the menu link still points at the name saved when it was picked (${href}) — the section reference was not resolved to its current anchor name.`;
      if (!href.endsWith('#contact-us')) return `the menu link points at ${JSON.stringify(href)}, expected the section's current name (#contact-us).`;
      if (Math.abs(frame.section.top) > 4) {
        return `after clicking the menu item the section sits ${Math.round(frame.section.top)}px from the top of the window — the page did not jump to it.`;
      }
      return null;
    },
  },
  {
    id: 'back-to-top-appears-after-a-screen-and-returns-to-the-top',
    why:
      'A reader at the bottom of a long page had no quick way back up (task SC-864, slice 3 of the ' +
      '2026-11-17 anchor sweep). A page can now turn on a round Back to top button. It must be ' +
      'hidden at the top of the page, show once the reader is more than a screen down, and bring ' +
      'them back to the top when pressed. This reads it at the top (hidden), scrolls 3000px down ' +
      '(shown), presses it and measures where the page ended up: at the top.',
    section: {
      layout: 'single',
      spacers: 4,
      pageOptions: { backToTop: true },
      modules: [{ type: 'text', text: '<p>A long page.</p>' }],
    },
    emulate: { reducedMotion: 'reduce' },
    selector: 'a.site-back-to-top',
    read: ['visibility'],
    series: {
      count: 4,
      everyMs: 300,
      scrollTo: [0, 3000, 3000, 3000],
      clickAt: { 3: 'a.site-back-to-top' },
      read: ['visibility', 'opacity', 'position'],
      attrs: ['href', 'aria-label'],
      selectors: { button: 'a.site-back-to-top' },
    },
    expect(sample) {
      if (!sample.found) return 'no Back to top button rendered on a page that turned it on.';
      const [top, , down, after] = sample.series || [];
      if (!top?.button || !down?.button || !after) return 'the series did not record the button at every step, so its behaviour could not be read.';
      if (top.button.href !== '#top') return `the button links to ${JSON.stringify(top.button.href)}, expected "#top" (a real link, so it works from the keyboard).`;
      if (top.button['aria-label'] !== 'Back to top') return `a screen reader would announce ${JSON.stringify(top.button['aria-label'])}, expected "Back to top".`;
      if (top.button.position !== 'fixed') return `the button is position: ${top.button.position}, so it does not stay in the corner as the page scrolls.`;
      if (top.button.visibility !== 'hidden') return `at the top of the page the button is visibility: ${top.button.visibility} — it should stay hidden until the reader scrolls a screen.`;
      if (!(down.scrollY > 1000)) return `the page only scrolled to ${down.scrollY}px, so "after a screen" was never reached and the test proves nothing.`;
      if (down.button.visibility !== 'visible' || Number(down.button.opacity) < 0.9) {
        return `${down.scrollY}px down the button is visibility: ${down.button.visibility}, opacity ${down.button.opacity} — it did not appear after scrolling.`;
      }
      if (after.clickMissing) return `the button (${after.clickMissing}) could not be found to press.`;
      if (after.scrollY > 4) return `after pressing Back to top the page is still ${after.scrollY}px down — it did not return to the top.`;
      return null;
    },
  },
  {
    id: 'back-to-top-clears-a-bug-report-button-in-the-same-corner',
    why:
      'Back to top and the floating Bug Report button both default to the bottom-right corner, and ' +
      'review of PR #1067 found the new button sitting on top of Bug Report and taking its clicks ' +
      '(SC-864). This puts a floating Bug Report trigger in that corner, turns Back to top on, scrolls ' +
      '3000px down so it shows, and measures the two ' +
      'boxes: they must not overlap, and Back to top must be the one above.',
    section: {
      layout: 'single',
      spacers: 4,
      pageOptions: { backToTop: true },
      modules: [{ type: 'text', text: '<p>A long page with a Bug Report button.</p>' }],
    },
    emulate: { reducedMotion: 'reduce' },
    /*
     * The preview page draws Bug Report inline, never floating (so trying it
     * there never files a report), so the floating trigger is placed by hand:
     * its real classes, a 50px glyph, positioned by the site's own CSS.
     */
    inject: {
      html:
        '<button type="button" class="builder-bug-report-trigger builder-bug-report-trigger--bottom-right is-block is-floating" ' +
        'style="--bug-report-size:50px"><span class="builder-bug-report-glyph"></span></button>',
    },
    selector: 'a.site-back-to-top',
    read: ['visibility'],
    series: {
      count: 3,
      everyMs: 300,
      scrollTo: [3000, 3000, 3000],
      read: ['visibility'],
      selectors: { top: 'a.site-back-to-top', bug: '.builder-bug-report-trigger.is-floating' },
    },
    expect(sample) {
      if (!sample.found) return 'no Back to top button rendered on a page that turned it on.';
      const last = (sample.series || []).at(-1);
      if (!last?.top) return 'the Back to top button was not found after scrolling, so the overlap could not be measured.';
      if (!last.bug || !(last.bug.height > 0)) return 'no floating Bug Report button was on the page, so this check measured nothing — the injected stand-in did not render.';
      if (last.top.visibility !== 'visible') return `${last.scrollY}px down Back to top is visibility: ${last.top.visibility}; it never appeared, so the overlap was not tested.`;
      const a = last.top;
      const b = last.bug;
      const overlapX = a.left < b.left + b.width && b.left < a.left + a.width;
      const overlapY = a.top < b.top + b.height && b.top < a.top + a.height;
      if (overlapX && overlapY) {
        return `Back to top (top ${a.top}, left ${a.left}, ${a.width}×${a.height}) overlaps the Bug Report button ` +
          `(top ${b.top}, left ${b.left}, ${b.width}×${b.height}) — one covers the other and takes its clicks.`;
      }
      if (!(a.top + a.height <= b.top)) return `Back to top (top ${a.top}) is not above the Bug Report button (top ${b.top}).`;
      return null;
    },
  },
  {
    id: 'back-to-top-off-renders-nothing',
    why:
      'Back to top is off by default, and off must change NOTHING on an existing page — no hidden ' +
      'button in the markup (task SC-864). Paired with the presence contract above, which proves ' +
      'the button renders at all when it is on.',
    section: {
      layout: 'single',
      spacers: 4,
      modules: [{ type: 'text', text: '<p>A long page.</p>' }],
    },
    selector: '.site-back-to-top',
    absent: true,
  },
  {
    id: 'table-of-contents-lists-the-pages-headings-and-jumps-to-one',
    why:
      'Long pages gave a reader no way to jump between headings (task SC-863, slice 2 of the ' +
      '2026-11-17 anchor sweep). The Table of Contents module reads the headings the page SHOWS, ' +
      'with the anchors SC-856 gives them, so nothing stored can go stale. On a live page this puts ' +
      'the module at the top and three H2s with two H3s three screens below; counts the links (five, ' +
      'in page order), reads that an H3 sits a step in, clicks "Adults" and measures that the page ' +
      'landed on that heading.',
    section: {
      layout: 'single',
      spacers: 3,
      leadSections: [{ modules: [{ type: 'table-of-contents', settings: {} }] }],
      modules: [{
        type: 'text',
        text: '<h2>Juniors</h2><p>Kids.</p><h3>Ages 5 to 8</h3><h3>Ages 9 to 12</h3>' +
          '<h2>Adults</h2><p>Grown-ups.</p><h2>Private Lessons</h2>',
      }],
    },
    emulate: { liveSite: true, reducedMotion: 'reduce' },
    click: 'nav.builder-preview-toc a[href="#adults"]',
    selector: 'nav.builder-preview-toc li',
    read: ['display'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['paddingInlineStart'],
      attrs: ['href', 'data-toc-depth'],
      selectors: {
        first: 'nav.builder-preview-toc li:nth-child(1)',
        sub: 'nav.builder-preview-toc li:nth-child(2)',
        firstLink: 'nav.builder-preview-toc li:nth-child(1) a',
        lastLink: 'nav.builder-preview-toc li:nth-child(5) a',
        heading: 'h2#adults',
      },
    },
    expect(sample) {
      if (!sample.found) return 'no Table of Contents list rendered on a live page that has five headings.';
      if (sample.matches !== 5) return `the list has ${sample.matches} links; the page has three H2s and two H3s, so five were expected.`;
      const frame = sample.series?.[0] || {};
      if (!frame.firstLink || frame.firstLink.href !== '#juniors') return `the first link points at ${JSON.stringify(frame.firstLink?.href)}, expected #juniors (page order).`;
      if (!frame.lastLink || frame.lastLink.href !== '#private-lessons') return `the last link points at ${JSON.stringify(frame.lastLink?.href)}, expected #private-lessons.`;
      if (frame.sub?.['data-toc-depth'] !== '1') return `the H3 "Ages 5 to 8" is at depth ${JSON.stringify(frame.sub?.['data-toc-depth'])}, expected 1 (indented).`;
      if (parseFloat(frame.sub.paddingInlineStart) <= parseFloat(frame.first?.paddingInlineStart || '0')) {
        return `the H3 link is not indented: it starts ${frame.sub.paddingInlineStart} in, the H2 above it ${frame.first?.paddingInlineStart}.`;
      }
      if (!frame.heading) return 'no h2#adults on the page after the click, so where it landed could not be measured.';
      if (Math.abs(frame.heading.top) > 4) {
        return `after clicking "Adults" the heading sits ${Math.round(frame.heading.top)}px from the top of the window — the page did not jump to it.`;
      }
      return null;
    },
  },
  {
    id: 'table-of-contents-on-a-live-page-with-no-headings-renders-nothing',
    why:
      'A Table of Contents on a page with no headings must leave nothing on the live site — no lone ' +
      '"On this page" title over empty space (landmine 16, task SC-863). Paired with the presence ' +
      'contract above, which proves the list renders at all when there is something to list.',
    section: {
      layout: 'single',
      modules: [
        { type: 'table-of-contents', settings: {} },
        { type: 'text', text: '<p>A page with no headings at all.</p>' },
      ],
    },
    emulate: { liveSite: true },
    selector: '.builder-preview-toc, .builder-only-note',
    absent: true,
  },
  {
    id: 'table-of-contents-in-the-builder-says-why-it-is-empty',
    why:
      'In the Builder, an empty Table of Contents must say WHY it is empty (landmine 17), and only ' +
      'there (task SC-863). The same page as the contract above, not live.',
    section: {
      layout: 'single',
      modules: [
        { type: 'table-of-contents', settings: {} },
        { type: 'text', text: '<p>A page with no headings at all.</p>' },
      ],
    },
    selector: '.builder-only-note',
    read: ['display'],
    expect(sample) {
      if (!sample.found) return 'the Builder showed nothing where an empty Table of Contents sits; it should name why it is empty.';
      return sample.text.startsWith('No headings on this page yet')
        ? null
        : `the Builder note reads ${JSON.stringify(sample.text)}, not the sentence naming why the list is empty.`;
    },
  },
  {
    id: 'button-link-to-a-named-section-lands-on-it',
    why:
      'SC-852 let a menu link to a section of a page; a "Contact us" button still could only send a ' +
      'visitor to the top of one (task SC-853, the 2026-11-17 anchor sweep). Every page picker now ' +
      'offers the chosen page\'s named sections and stores the section by its id. This links a Button ' +
      'at the top of a page that scrolls to the subject section by REFERENCE with a stale saved name ' +
      '("old-name"), says the section is now named "contact-us", clicks the button and measures where ' +
      'the section ended up: at the top of the window, with the button pointing at #contact-us.',
    section: {
      layout: 'single',
      anchorName: 'contact-us',
      spacers: 3,
      leadSections: [{
        modules: [{ type: 'button', text: 'Contact us', settings: { href: 'page:4242#section-render-contract|/old-page#old-name' } }],
      }],
      modules: [{ type: 'heading', text: 'Contact Us', settings: {} }],
    },
    pageAddresses: { 4242: 'builder-preview.html', '4242#section-render-contract': 'contact-us' },
    emulate: { reducedMotion: 'reduce' },
    click: 'a.builder-preview-button[href*="#"]',
    selector: '#contact-us',
    read: ['display'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['display'],
      attrs: ['href', 'id'],
      selectors: { link: 'a.builder-preview-button[href*="#"]', section: 'section#contact-us' },
    },
    expect(sample) {
      if (!sample.found) return 'no section carries the id "contact-us" — the Anchor name did not reach the rendered page.';
      const frame = sample.series?.[0];
      if (!frame?.link) return 'the button did not render as a link to a section, so where it points could not be read.';
      if (!frame.section) return 'the named section was not found after the click, so where it landed could not be measured.';
      const href = String(frame.link.href || '');
      if (href.endsWith('#old-name')) return `the button still points at the name saved when it was picked (${href}) — the section reference was not resolved to its current anchor name.`;
      if (!href.endsWith('#contact-us')) return `the button points at ${JSON.stringify(href)}, expected the section's current name (#contact-us).`;
      if (Math.abs(frame.section.top) > 4) {
        return `after clicking the button the section sits ${Math.round(frame.section.top)}px from the top of the window — the page did not jump to it.`;
      }
      return null;
    },
  },
  {
    id: 'rich-text-link-to-a-named-section-points-at-its-current-name',
    why:
      'A link typed inside rich text can now name a section of a page too (task SC-853, done-means 2). ' +
      'It keeps a working href and carries the reference beside it in data-page-link. This saves the ' +
      'href with the section\'s OLD name and says the section is now "contact-us": the rendered link ' +
      'must point at the current name.',
    section: {
      layout: 'single',
      anchorName: 'contact-us',
      modules: [{
        type: 'text',
        text: '<p><a href="/old-page#old-name" data-page-link="page:4242#section-render-contract|/old-page#old-name">Write to us</a></p>',
        settings: {},
      }],
    },
    pageAddresses: { 4242: 'builder-preview.html', '4242#section-render-contract': 'contact-us' },
    selector: '#contact-us',
    read: ['display'],
    series: { count: 1, everyMs: 0, read: ['display'], attrs: ['href'], selectors: { link: 'a[data-page-link]' } },
    expect(sample) {
      const frame = sample.series?.[0]?.link;
      if (!frame) return 'the rich-text link did not render, so where it points could not be read.';
      const href = String(frame.href || '');
      if (href.endsWith('#old-name')) return `the rich-text link still points at the name saved with it (${href}) — the section reference was not resolved.`;
      if (!href.endsWith('#contact-us')) return `the rich-text link points at ${JSON.stringify(href)}, expected the section's current name (#contact-us).`;
      return null;
    },
  },
  {
    id: 'rich-text-headings-get-anchors-numbered-across-the-page',
    why:
      'Long pages gave a reader no way to jump to a heading: the original Delray and Dane of Earth ' +
      'pages carried heading ids and StarCaster dropped them (task SC-856, from the 2026-11-17 ' +
      'anchor sweep). Every heading in a Text module now gets an id from its words as the page ' +
      'is drawn, numbered across the WHOLE page — each Text module is drawn on its own, so a ' +
      'per-module count would hand two modules the same id. This puts "Junior Programs" in two ' +
      'modules, a heading with its own id, and a "Contact Us" heading in a section already ' +
      'named contact-us; reads every id; then clicks a link to the second "Junior Programs" and ' +
      'measures that the page landed on it.',
    section: {
      layout: 'single',
      anchorName: 'contact-us',
      spacers: 3,
      modules: [
        { type: 'text', text: '<p><a href="#junior-programs-2">Jump to the second</a></p>' },
        { type: 'text', text: '<h2>Junior Programs</h2><p>First.</p>' },
        { type: 'text', text: '<h2>Junior Programs</h2><p>Second.</p>' },
        { type: 'text', text: '<h2 id="my-name">Kept Its Name</h2><h3>Contact Us</h3>' },
      ],
    },
    emulate: { reducedMotion: 'reduce' },
    click: '.builder-preview-text a[href="#junior-programs-2"]',
    selector: '#junior-programs-2',
    read: ['display'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['display'],
      attrs: ['id'],
      selectors: {
        first: '#junior-programs',
        second: '#junior-programs-2',
        kept: 'h2#my-name',
        contact: 'h3#contact-us-2',
      },
    },
    expect(sample) {
      if (!sample.found) return 'no heading carries the id "junior-programs-2" — the second "Junior Programs" was not numbered across the page.';
      const frame = sample.series?.[0] || {};
      if (!frame.first) return 'the first "Junior Programs" heading has no id "junior-programs" — headings in rich text are not getting anchors.';
      if (!frame.kept) return 'the heading written with id="my-name" lost it — an id a heading already has must be kept.';
      if (!frame.contact) return 'the "Contact Us" heading is not "contact-us-2" — it collided with (or was not numbered past) the section\'s anchor name.';
      if (!frame.second) return 'the second "Junior Programs" heading could not be found after the click, so where it landed could not be measured.';
      if (Math.abs(frame.second.top) > 4) {
        return `after clicking the link the second "Junior Programs" heading sits ${Math.round(frame.second.top)}px from the top of the window — the page did not jump to it.`;
      }
      return null;
    },
  },
  {
    id: 'button-linked-to-a-renamed-page-follows-it',
    why:
      'A Button whose Link was picked from the page list saved a COPY of the page\'s address, so ' +
      'renaming the page left the button pointing at the old address — a 404 on the live site, and ' +
      '"Custom…" in the picker (task 86bcxmrw2, operator 2026-11-03). The picker now stores the page ' +
      'by id. This stores a reference whose saved address is the OLD one and says the page now lives ' +
      'at a new address: the link must go to the new one.',
    section: {
      layout: 'single',
      modules: [{ type: 'button', text: 'See the menu', settings: { href: 'page:4242|/old-menu' } }],
    },
    pageAddresses: { 4242: 'menu-v2' },
    selector: '.builder-preview-button',
    read: ['display'],
    series: { count: 1, everyMs: 0, read: ['display'], attrs: ['href'], selectors: { button: 'a.builder-preview-button' } },
    expect(sample) {
      const frame = sample.series?.[0]?.button;
      if (!frame) return 'the button did not render as a link at all, so where it points could not be read.';
      if (frame.href === '/menu-v2') return null;
      if (frame.href === '/old-menu') return 'the button still points at the page\'s OLD address (/old-menu) — the reference was not resolved to where the page lives now.';
      return `the button points at ${JSON.stringify(frame.href)}, expected "/menu-v2" (the renamed page's current address).`;
    },
  },
  {
    id: 'button-linked-to-a-deleted-page-uses-its-saved-address',
    why:
      'The other half of the same rule: when the page a button linked to is gone, the button keeps ' +
      'the address it was saved with rather than going nowhere (task 86bcxmrw2).',
    section: {
      layout: 'single',
      modules: [{ type: 'button', text: 'Old page', settings: { href: 'page:777|/was-here' } }],
    },
    pageAddresses: { 4242: 'menu-v2' },
    selector: '.builder-preview-button',
    read: ['display'],
    series: { count: 1, everyMs: 0, read: ['display'], attrs: ['href'], selectors: { button: 'a.builder-preview-button' } },
    expect(sample) {
      const frame = sample.series?.[0]?.button;
      if (!frame) return 'the button did not render as a link at all, so where it points could not be read.';
      return frame.href === '/was-here'
        ? null
        : `a button whose page was deleted points at ${JSON.stringify(frame.href)}, expected its saved address "/was-here".`;
    },
  },
  {
    id: 'button-open-in-new-tab-opens-a-new-tab',
    why:
      'A Button had no way to open its link in a new tab, so a button pointing at another website ' +
      'took the visitor off the client\'s site (SC-907, operator 2026-11-22). A ticked button must ' +
      'carry target="_blank" WITH rel="noopener noreferrer" (or the opened page can reach back into ' +
      'the client\'s site); an unticked one and one saved before the setting existed must carry ' +
      'neither, so no live button changed behaviour.',
    section: {
      layout: 'single',
      modules: [
        { type: 'button', text: 'Shop', settings: { href: 'https://shop.example.com/', newTab: 'true' } },
        { type: 'button', text: 'About', settings: { href: '/about', newTab: 'false' } },
        { type: 'button', text: 'Old', settings: { href: '/old' } },
      ],
    },
    selector: '.builder-preview-button',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'], attrs: ['target', 'rel'],
      selectors: {
        ticked: 'a.builder-preview-button[href="https://shop.example.com/"]',
        unticked: 'a.builder-preview-button[href="/about"]',
        legacy: 'a.builder-preview-button[href="/old"]',
      },
    },
    expect: expectMenuTargets({ ticked: true, unticked: false, legacy: false }),
  },
  {
    id: 'carousel-item-open-in-new-tab-opens-a-new-tab',
    why:
      'A Carousel slide linking to another website took the visitor off the client\'s site, with no ' +
      'way to open it in its own tab (SC-908, operator 2026-11-22: "Check for any other modules that ' +
      'include the ability to link that should have an \'open in new tab\' option"). The choice is ' +
      'per item: a ticked item\'s link must carry target="_blank" WITH rel="noopener noreferrer", and ' +
      'an unticked item and one saved before the setting existed must carry neither.',
    section: {
      layout: 'single',
      modules: [{
        type: 'carousel',
        settings: {
          format: 'cards',
          items: JSON.stringify([
            { id: 'ticked', title: 'Shop', linkUrl: 'https://shop.example.com/', newTab: 'true' },
            { id: 'unticked', title: 'About', linkUrl: 'https://about.example.com/', newTab: 'false' },
            { id: 'legacy', title: 'Old', linkUrl: 'https://old.example.com/' },
          ]),
        },
      }],
    },
    selector: '.builder-preview-carousel-link',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'], attrs: ['target', 'rel'],
      selectors: {
        ticked: 'a.builder-preview-carousel-link[href="https://shop.example.com/"]',
        unticked: 'a.builder-preview-carousel-link[href="https://about.example.com/"]',
        legacy: 'a.builder-preview-carousel-link[href="https://old.example.com/"]',
      },
    },
    expect: expectMenuTargets({ ticked: true, unticked: false, legacy: false }),
  },
  {
    id: 'feature-card-open-in-new-tab-opens-a-new-tab',
    why:
      'A Feature Card\'s link had no way to open in a new tab (SC-908). Per card, like the Carousel: ' +
      'ticked carries target="_blank" with rel="noopener noreferrer"; unticked and pre-existing cards ' +
      'carry neither, so no live card changed behaviour.',
    section: {
      layout: 'single',
      modules: [{
        type: 'feature-cards',
        settings: {
          cards: JSON.stringify([
            { id: 'ticked', title: 'Shop', linkUrl: 'https://shop.example.com/', linkLabel: 'Shop', newTab: 'true' },
            { id: 'unticked', title: 'About', linkUrl: 'https://about.example.com/', linkLabel: 'About', newTab: 'false' },
            { id: 'legacy', title: 'Old', linkUrl: 'https://old.example.com/', linkLabel: 'Old' },
          ]),
        },
      }],
    },
    selector: '.builder-preview-feature-card-link',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'], attrs: ['target', 'rel'],
      selectors: {
        ticked: 'a.builder-preview-feature-card-link[href="https://shop.example.com/"]',
        unticked: 'a.builder-preview-feature-card-link[href="https://about.example.com/"]',
        legacy: 'a.builder-preview-feature-card-link[href="https://old.example.com/"]',
      },
    },
    expect: expectMenuTargets({ ticked: true, unticked: false, legacy: false }),
  },
  {
    id: 'headline-rotator-open-links-in-new-tab-opens-a-new-tab',
    why:
      'A Headline Rotator\'s links had no way to open in a new tab (SC-908). One box covers every ' +
      'headline, stored in its own key rather than inside the headlines text. A ticked rotator\'s ' +
      'links carry target="_blank" with rel="noopener noreferrer"; an unticked one and one saved ' +
      'before the setting existed carry neither.',
    section: {
      layout: 'single',
      modules: [
        { type: 'headline-rotator', settings: { linksNewTab: 'true', headlines: JSON.stringify([{ id: 'a', label: 'Shop', href: 'https://shop.example.com/' }]) } },
        { type: 'headline-rotator', settings: { linksNewTab: 'false', headlines: JSON.stringify([{ id: 'b', label: 'About', href: 'https://about.example.com/' }]) } },
        { type: 'headline-rotator', settings: { headlines: JSON.stringify([{ id: 'c', label: 'Old', href: 'https://old.example.com/' }]) } },
      ],
    },
    selector: '.builder-preview-headline-rotator',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'], attrs: ['target', 'rel'],
      selectors: {
        ticked: '.builder-preview-headline-rotator > a[href="https://shop.example.com/"]',
        unticked: '.builder-preview-headline-rotator > a[href="https://about.example.com/"]',
        legacy: '.builder-preview-headline-rotator > a[href="https://old.example.com/"]',
      },
    },
    expect: expectMenuTargets({ ticked: true, unticked: false, legacy: false }),
  },
  {
    id: 'menu-item-linked-to-a-renamed-page-follows-it',
    why:
      'A navigation menu item had only a typed address box, so renaming a page broke the site menu ' +
      'on every page (task 86bcxmt5x). Menu items now store a picked page by id, inside the menu\'s ' +
      'list of items. This saves a reference whose address is the OLD one, a typed address and an ' +
      'external link, and says the page now lives somewhere new: the picked item must follow the ' +
      'page, and the other two must be left exactly as typed.',
    section: {
      layout: 'single',
      modules: [{
        type: 'navigation',
        settings: {
          navItems: JSON.stringify([
            { id: 'picked', label: 'Menu', href: 'page:4242|/old-menu' },
            { id: 'typed', label: 'Typed', href: '/typed-path' },
            { id: 'gone', label: 'Gone', href: 'page:777|/was-here' },
            { id: 'ext', label: 'Shop', href: 'https://shop.example.com/' },
          ]),
        },
      }],
    },
    pageAddresses: { 4242: 'menu-v2' },
    selector: '.site-nav-link',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'], attrs: ['href'],
      selectors: {
        picked: '.site-nav a.site-nav-link:nth-of-type(1)',
        typed: '.site-nav a.site-nav-link:nth-of-type(2)',
        gone: '.site-nav a.site-nav-link:nth-of-type(3)',
        ext: '.site-nav a.site-nav-link:nth-of-type(4)',
      },
    },
    expect(sample) {
      const frame = sample.series?.[0];
      if (!frame?.picked) return 'the menu did not render a link at all, so where it points could not be read.';
      const want = { picked: '/menu-v2', typed: '/typed-path', gone: '/was-here', ext: 'https://shop.example.com/' };
      // The preview page serves internal links as static files ("/x.html"),
      // so the suffix is not part of what this measures.
      const seen = (name) => String(frame[name]?.href ?? '').replace(/^(\/[^:]*?)\.html$/, '$1');
      const wrong = Object.entries(want)
        .filter(([name, href]) => seen(name) !== href)
        .map(([name, href]) => `${name} item points at ${JSON.stringify(frame[name]?.href ?? null)}, expected ${JSON.stringify(href)}`);
      if (!wrong.length) return null;
      if (frame.picked.href === '/old-menu') wrong.unshift('the picked menu item still points at the page\'s OLD address — the reference inside the menu was not resolved');
      return `${wrong.join('; ')}.`;
    },
  },
  /*
   * MENU ITEMS THAT OPEN IN A NEW TAB — 86bcxur55.
   *
   * Dane, 2026-11-03: "Each menu item in the menu module needs a target
   * setting." Every link a menu draws — a plain top-level link, a drop-down
   * trigger, a drop-down child, a mega panel's heading and links — reads the
   * one helper, navLinkTargetProps. These read the attributes off the real
   * links: New tab items must carry target="_blank" WITH rel (or the opened
   * page can reach back into the client's site), and Same tab items — which
   * is every menu saved before the setting existed — must carry neither.
   */
  ...[
    { id: 'menu-item-new-tab-opens-in-a-new-tab', emulate: undefined, where: 'at desktop width', anchor: '.site-nav-link' },
    // On a phone the links sit folded behind the hamburger until it is
    // tapped, so the contract stands on the hamburger and reads the links
    // (attributes need no box) out of the same DOM the tap reveals.
    { id: 'menu-item-new-tab-opens-in-a-new-tab-on-a-phone', emulate: { viewport: { width: 390, height: 900 } }, where: 'in the phone menu', anchor: '.site-nav-toggle' },
  ].map(({ id, emulate, where, anchor }) => ({
    id,
    why:
      `A menu item set to Opens In: New tab must open in a new tab ${where}, for a top-level link, a ` +
      'drop-down trigger and a drop-down child, and an item left on Same tab must not (task 86bcxur55). ' +
      'This reads target and rel off each rendered link.',
    ...(emulate ? { emulate } : {}),
    module: {
      type: 'navigation',
      settings: {
        navItems: JSON.stringify([
          { id: 'same', label: 'Home', href: '/' },
          { id: 'ext', label: 'Shop', href: 'https://shop.example.com/', target: '_blank' },
          { id: 'proj', label: 'Projects', href: '/projects', target: '_blank' },
          { id: 'kid-new', label: 'Store', href: 'https://store.example.com/', parentId: 'proj', target: '_blank' },
          { id: 'kid-same', label: 'Normie', href: '/normie', parentId: 'proj' },
        ]),
      },
    },
    selector: anchor,
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'], attrs: ['target', 'rel'],
      selectors: {
        same: '.site-nav-items > a.site-nav-link:nth-of-type(1)',
        ext: '.site-nav-items > a.site-nav-link:nth-of-type(2)',
        trigger: '.site-nav-dropdown > .site-nav-dropdown-trigger',
        kidNew: '.site-nav-dropdown-menu .site-nav-dropdown-item:nth-of-type(1)',
        kidSame: '.site-nav-dropdown-menu .site-nav-dropdown-item:nth-of-type(2)',
      },
    },
    expect: expectMenuTargets({ same: false, ext: true, trigger: true, kidNew: true, kidSame: false }),
  })),
  {
    id: 'menu-item-new-tab-opens-in-a-new-tab-in-a-mega-panel',
    why:
      'A mega menu draws its links through a different component from the plain drop-down — its ' +
      'trigger, column headings and column links — so the Opens In setting has to reach those too ' +
      '(task 86bcxur55).',
    module: {
      type: 'navigation',
      settings: {
        navDropdownStyle: 'mega',
        navItems: JSON.stringify([
          { id: 'play', label: 'Play', href: '/play', target: '_blank' },
          { id: 'col', label: 'Courts', href: '/courts', parentId: 'play' },
          { id: 'book', label: 'Book', href: 'https://book.example.com/', parentId: 'col', target: '_blank' },
          { id: 'fees', label: 'Fees', href: '/fees', parentId: 'col' },
        ]),
      },
    },
    selector: '.site-nav-mega',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'], attrs: ['target', 'rel'],
      selectors: {
        trigger: '.site-nav-mega-trigger > a.site-nav-link',
        heading: 'a.site-nav-mega-heading',
        book: '.site-nav-mega-column a.site-nav-mega-link:nth-of-type(2)',
        fees: '.site-nav-mega-column a.site-nav-mega-link:nth-of-type(3)',
      },
    },
    expect: expectMenuTargets({ trigger: true, heading: false, book: true, fees: false }),
  },
  {
    id: 'headline-rotator-link-to-a-renamed-page-follows-it',
    why:
      'A Headline Rotator headline had only a typed link box, so renaming the page it pointed at ' +
      'broke the link on the live site (task 86bcxu518). A picked page is now stored by id inside ' +
      'the rotator\'s list of headlines. This saves a reference whose address is the OLD one, a ' +
      'typed address, a deleted page and an external link, and says the page now lives somewhere ' +
      'new: the picked headline must follow the page, and the other three must be left as saved.',
    section: {
      layout: 'single',
      modules: [{
        type: 'headline-rotator',
        settings: {
          headlines: JSON.stringify([
            { id: 'picked', label: 'Picked', href: 'page:4242|/old-menu' },
            { id: 'typed', label: 'Typed', href: '/typed-path' },
            { id: 'gone', label: 'Gone', href: 'page:777|/was-here' },
            { id: 'ext', label: 'Shop', href: 'https://shop.example.com/' },
          ]),
        },
      }],
    },
    pageAddresses: { 4242: 'menu-v2' },
    selector: '.builder-preview-headline-rotator',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'], attrs: ['href'],
      selectors: {
        picked: '.builder-preview-headline-rotator > a:nth-of-type(1)',
        typed: '.builder-preview-headline-rotator > a:nth-of-type(2)',
        gone: '.builder-preview-headline-rotator > a:nth-of-type(3)',
        ext: '.builder-preview-headline-rotator > a:nth-of-type(4)',
      },
    },
    expect(sample) {
      const frame = sample.series?.[0];
      if (!frame?.picked) return 'the rotator did not render its headlines as links, so where they point could not be read.';
      const want = { picked: '/menu-v2', typed: '/typed-path', gone: '/was-here', ext: 'https://shop.example.com/' };
      // The preview page serves internal links as static files ("/x.html").
      const seen = (name) => String(frame[name]?.href ?? '').replace(/^(\/[^:]*?)\.html$/, '$1');
      const wrong = Object.entries(want)
        .filter(([name, href]) => seen(name) !== href)
        .map(([name, href]) => `${name} headline points at ${JSON.stringify(frame[name]?.href ?? null)}, expected ${JSON.stringify(href)}`);
      if (!wrong.length) return null;
      if (seen('picked') === '/old-menu') wrong.unshift('the picked headline still points at the page\'s OLD address — the reference inside the rotator was not resolved');
      return `${wrong.join('; ')}.`;
    },
  },
  {
    id: 'text-block-link-to-a-renamed-page-follows-it',
    why:
      'A link typed inside a text block was a copied address, so renaming the page broke it — the ' +
      'last place a page link was still a copy (task 86bcxthq5). The Link dialog now stores a picked ' +
      'page by id in a data-page-link attribute beside the href. This saves a picked link whose href ' +
      'is the OLD address, a typed internal address, a picked link to a deleted page and an external ' +
      'link, and says the page now lives somewhere new: the picked link must follow the page, and the ' +
      'other three must render exactly as they were saved.',
    section: {
      layout: 'single',
      modules: [{
        type: 'text',
        text:
          '<p><a class="rt-picked" href="/old-menu" data-page-link="page:4242|/old-menu">Menu</a> ' +
          '<a class="rt-typed" href="/typed-path">Typed</a> ' +
          '<a class="rt-gone" href="/was-here" data-page-link="page:777|/was-here">Gone</a> ' +
          '<a class="rt-ext" href="https://shop.example.com/">Shop</a></p>',
        settings: {},
      }],
    },
    pageAddresses: { 4242: 'menu-v2' },
    selector: 'a.rt-picked',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'], attrs: ['href'],
      selectors: { picked: 'a.rt-picked', typed: 'a.rt-typed', gone: 'a.rt-gone', ext: 'a.rt-ext' },
    },
    expect(sample) {
      const frame = sample.series?.[0];
      if (!frame?.picked) return 'the text block did not render the picked link at all, so where it points could not be read.';
      const want = { picked: '/menu-v2', typed: '/typed-path', gone: '/was-here', ext: 'https://shop.example.com/' };
      const wrong = Object.entries(want)
        .filter(([name, href]) => frame[name]?.href !== href)
        .map(([name, href]) => `${name} link points at ${JSON.stringify(frame[name]?.href ?? null)}, expected ${JSON.stringify(href)}`);
      if (!wrong.length) return null;
      if (frame.picked.href === '/old-menu') wrong.unshift('the picked link still points at the page\'s OLD address — the reference inside the text was not resolved');
      return `${wrong.join('; ')}.`;
    },
  },
  {
    id: 'button-right-aligned-sits-at-the-right-edge-of-its-column',
    why:
      'The other value of the same control. A fix that centres by stretching, or by a rule that ' +
      'only knows "center", would pass the contract above and leave Right exactly as broken.',
    section: {
      layout: 'single',
      modules: [{ type: 'button', text: 'Read My Manifesto', settings: { alignment: 'right' } }],
    },
    selector: '.builder-preview-module.is-align-right > .builder-preview-button',
    read: ['display'],
    probes: {
      place: {
        subject: '.builder-preview-module.is-align-right > .builder-preview-button',
        against: '.builder-preview-module.is-align-right',
      },
    },
    expect(sample) {
      const probe = sample.probes?.place;
      if (!probe) return 'no probe was taken — the contract measured nothing, which cannot verify anything.';
      if (probe.missing) return `the probe could not find \`${probe.missing}\` — the right-aligned button did not render, so this contract can no longer fail for the right reason.`;
      const sb = probe.subjectBox;
      const ab = probe.againstBox;
      const room = (ab.right - ab.left) - (sb.right - sb.left);
      if (room < 40) {
        return `the button is ${sb.right - sb.left}px wide in a ${ab.right - ab.left}px wrapper — a button that fills its column cannot be off its edge, so this measurement proves nothing.`;
      }
      const gap = ab.right - sb.right;
      return Math.abs(gap) <= 2
        ? null
        : `a button set to Right sits ${Math.round(gap)}px short of the right edge of its column (button ${Math.round(sb.left)}-${Math.round(sb.right)}, column ${Math.round(ab.left)}-${Math.round(ab.right)}) — its Alignment is not reaching the wrapper.`;
    },
  },
  ...['left', 'center', 'right'].map((side) => ({
    id: `nav-alignment-${side}-puts-the-links-at-the-${side}-of-a-wide-bar`,
    why:
      'The Navigation module\'s Alignment did nothing on a wide bar: the links box filled the bar and ' +
      'the alignment was set on the bar around it, where nothing was left to move (SC-1114). One link, ' +
      'Auto sizing, in a bar far wider than it: where the link sits against the bar is the answer.',
    section: {
      layout: 'single',
      modules: [{
        type: 'navigation',
        settings: {
          navItems: JSON.stringify([{ id: 'home', label: 'Home', href: '#home' }]),
          navDirection: 'horizontal',
          navItemSizing: 'auto',
          menuLocation: 'primary',
          navAlignment: side,
        },
      }],
    },
    selector: '.site-nav',
    read: ['display'],
    probes: { place: { subject: '.site-nav .site-nav-items > .site-nav-link', against: '.site-nav' } },
    expect(sample) {
      const probe = sample.probes?.place;
      if (!probe) return 'no probe was taken — the contract measured nothing.';
      if (probe.missing) return `the probe could not find \`${probe.missing}\` — the menu did not render.`;
      const sb = probe.subjectBox;
      const ab = probe.againstBox;
      const room = (ab.right - ab.left) - (sb.right - sb.left);
      if (room < 200) return `the link is ${Math.round(sb.right - sb.left)}px in a ${Math.round(ab.right - ab.left)}px bar — not wide enough to tell the three apart. Fix the scene.`;
      const leftGap = sb.left - ab.left;
      const rightGap = ab.right - sb.right;
      if (side === 'left') return leftGap <= 60 && rightGap > 100 ? null : `Left: the link sits ${Math.round(leftGap)}px from the bar's left and ${Math.round(rightGap)}px from its right.`;
      if (side === 'right') return rightGap <= 60 && leftGap > 100 ? null : `Right: the link sits ${Math.round(leftGap)}px from the bar's left and ${Math.round(rightGap)}px from its right — Alignment is not reaching the links.`;
      return Math.abs(leftGap - rightGap) <= 4 && leftGap > 100 ? null : `Center: the link sits ${Math.round(leftGap)}px from the bar's left and ${Math.round(rightGap)}px from its right — Alignment is not reaching the links.`;
    },
  })),
  {
    id: 'button-follows-an-outline-theme',
    why:
      'A theme could only describe a FILLED button, so alphire.agency\'s white outline buttons imported ' +
      'as solid white blocks, invisible on white (task 86bctakhj). A theme with Button style Outline ' +
      'must draw every Button that has no colour of its own with a transparent fill, a visible border ' +
      'in the button colour, and the theme\'s button corners. The harness theme has no palette, so the ' +
      'border falls back to its primary colour, #1f4d8f.',
    section: {
      layout: 'single',
      themeTreatments: { buttonStyle: 'outline', buttonRadius: 24 },
      // A button with no colours of its own, as Site Import writes one. A
      // Button added from the Builder's palette starts with fixed colours
      // (createEmptyModule), so it does not follow the theme at all — the
      // first run of this contract measured exactly that, #214c71.
      modules: [{ type: 'button', text: 'Outline from the theme', settings: THEME_FOLLOWING_BUTTON }],
    },
    selector: '.builder-preview-button-styled',
    read: ['backgroundColor', 'borderTopColor', 'borderTopWidth', 'borderTopStyle', 'borderTopLeftRadius', 'color'],
    expect(sample) {
      const s = sample.styles;
      if (s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent') {
        return `an outline-theme button is filled with ${s.backgroundColor} — the theme's button style is not reaching it.`;
      }
      if (s.borderTopColor !== 'rgb(31, 77, 143)' || s.borderTopStyle === 'none' || !(parseFloat(s.borderTopWidth) > 0)) {
        return `an outline-theme button has no visible border in the button colour: ${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}.`;
      }
      if (s.color !== 'rgb(31, 77, 143)') {
        return `an outline-theme button's label is ${s.color}, not the button colour — on a transparent fill it may be unreadable.`;
      }
      if (s.borderTopLeftRadius !== '24px') {
        return `the theme's 24px button corners did not reach the button: border-radius is ${s.borderTopLeftRadius}.`;
      }
      return null;
    },
  },
  {
    id: 'button-without-a-theme-style-stays-filled-and-square',
    why:
      'The pair to the contract above, so it cannot pass on a build where every button went see-through: ' +
      'a page whose theme sets no button style keeps the filled, square button every existing site has.',
    section: {
      layout: 'single',
      modules: [{ type: 'button', text: 'Filled as before', settings: THEME_FOLLOWING_BUTTON }],
    },
    selector: '.builder-preview-button-styled',
    read: ['backgroundColor', 'borderTopLeftRadius'],
    expect(sample) {
      const s = sample.styles;
      if (s.backgroundColor === 'rgba(0, 0, 0, 0)' || s.backgroundColor === 'transparent') {
        return 'a button on an unstyled theme rendered with no fill — the outline style is leaking onto every button.';
      }
      if (s.borderTopLeftRadius !== '0px') {
        return `a button on an unstyled theme has ${s.borderTopLeftRadius} corners — existing buttons must stay square.`;
      }
      return null;
    },
  },
  {
    id: 'heading-nudged-over-an-image-stacks-behind-it-in-page-order',
    why:
      'THE CONTROL for the contract below. A heading nudged DOWN over the image after it (Vertical ' +
      'Offset -60) paints behind the image, because two overlapping flow modules stack in page order ' +
      'and the image comes later (task 86bcgc7xq, operator 2026-10-10: "the image is overwriting the ' +
      'headline"). This contract pins that baseline with the browser\'s own hit test, so the one below ' +
      'cannot pass by the heading never overlapping the picture at all.',
    section: {
      layout: 'single',
      modules: [
        { type: 'heading', text: 'Headline over the picture', settings: { verticalOffset: '-60', fontSize: '40' } },
        // The image is nudged too, which POSITIONS it (the nudge is a transform on a
        // relative box). A plain in-flow image paints under any positioned
        // neighbour regardless of order; one that is positioned, carries an
        // effect, or sits in a layered column stacks in page order — the case
        // the operator hit.
        { type: 'image', settings: { ...PICTURE, size: '100', verticalOffset: '20' } },
      ],
    },
    selector: '.builder-preview-module:has(> .builder-preview-heading)',
    read: ['z-index'],
    probes: {
      stack: {
        subject: '.builder-preview-heading',
        against: '.builder-preview-image-shell',
      },
    },
    expect(sample) {
      const probe = sample.probes?.stack;
      if (!probe) return 'no probe was taken — the contract measured nothing, which cannot verify anything.';
      if (probe.missing) return `the probe could not find \`${probe.missing}\` — the pair did not render, so this contract can no longer fail for the right reason.`;
      if (!(probe.overlap > 0)) {
        return `the heading and the image do not overlap (overlap ${probe.overlap}px) — a nudge of -60 should put the heading over the picture; with no overlap, who is on top cannot be measured.`;
      }
      if (sample.styles['z-index'] !== 'auto') {
        return `the heading wrapper carries z-index ${sample.styles['z-index']} with no Z-Index set — a module with no value must render exactly as before.`;
      }
      return probe.onAgainst
        ? null
        : `with no Z-Index set the hit test found \`${probe.hit}\` over the overlap — the image should win in page order, so the control that proves the contract below is no longer a control.`;
    },
  },
  {
    id: 'heading-with-a-z-index-paints-in-front-of-the-image-it-is-nudged-over',
    why:
      'The fix for task 86bcgc7xq: a Z-Index on the heading lands on its module wrapper and puts the ' +
      'headline IN FRONT of the image it overlaps. Measured by the browser\'s own hit test at the ' +
      'middle of the overlap, which is the only thing that can tell "in front" from "a z-index was ' +
      'written somewhere the stacking never reads".',
    section: {
      layout: 'single',
      modules: [
        { type: 'heading', text: 'Headline over the picture', settings: { verticalOffset: '-60', fontSize: '40', zIndex: '2' } },
        // The image is nudged too, which POSITIONS it (the nudge is a transform on a
        // relative box). A plain in-flow image paints under any positioned
        // neighbour regardless of order; one that is positioned, carries an
        // effect, or sits in a layered column stacks in page order — the case
        // the operator hit.
        { type: 'image', settings: { ...PICTURE, size: '100', verticalOffset: '20' } },
      ],
    },
    selector: '.builder-preview-module:has(> .builder-preview-heading)',
    read: ['z-index', 'position'],
    probes: {
      stack: {
        subject: '.builder-preview-heading',
        against: '.builder-preview-image-shell',
      },
    },
    expect(sample) {
      const probe = sample.probes?.stack;
      if (!probe) return 'no probe was taken — the contract measured nothing, which cannot verify anything.';
      if (probe.missing) return `the probe could not find \`${probe.missing}\` — the pair did not render, so this contract can no longer fail for the right reason.`;
      if (!(probe.overlap > 0)) {
        return `the heading and the image do not overlap (overlap ${probe.overlap}px) — with no overlap, who is on top cannot be measured.`;
      }
      if (sample.styles['z-index'] !== '2' || sample.styles.position !== 'relative') {
        return `Z-Index 2 did not reach the heading's wrapper (z-index ${sample.styles['z-index']}, position ${sample.styles.position}).`;
      }
      return probe.onSubject
        ? null
        : `the heading has Z-Index 2 and the hit test still found \`${probe.hit}\` over the overlap — the setting reached the wrapper but the image is still painting on top.`;
    },
  },
  {
    id: 'module-device-styles-phone-alignment-can-un-centre-a-module',
    why:
      'REVIEW ROUND 1, and it needs a browser because the generated CSS looked perfectly right. ' +
      'Desktop declares center/right on the CHILD (`.is-align-center .builder-preview-heading ' +
      '{ justify-self: center }`), and a child\'s own justify-self beats the parent\'s ' +
      'justify-items — so a device rule written only on the wrapper moved a module OUT of left ' +
      'and could never move it back IN. Measured at 420px: center + phone.alignment left rendered ' +
      'justify-self: center, unmoved.',
    section: {
      layout: 'single',
      modules: [
        { type: 'heading', text: 'Left on a phone', settings: { alignment: 'center', 'phone.alignment': 'left' } },
      ],
    },
    selector: '.builder-preview-module[data-builder-module-device-scope] > *',
    read: ['justifySelf', 'textAlign'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      if (sample.styles.justifySelf === 'center') {
        return 'a centred heading set to Phone alignment "left" still rendered justify-self: center at 420px — the device rule is on the wrapper only, and the child\'s own justify-self beats it.';
      }
      return sample.styles.textAlign === 'left'
        ? null
        : `a centred heading set to Phone alignment "left" rendered text-align ${sample.styles.textAlign} at 420px, not left.`;
    },
  },
  {
    id: 'module-device-styles-phone-alignment-can-centre-a-module',
    why:
      'The OTHER direction of the contract above, and the direction that already worked — so a ' +
      'fix cannot buy one by breaking the other. A left heading set to Phone alignment "center" ' +
      'centres at 420px.',
    section: {
      layout: 'single',
      modules: [
        { type: 'heading', text: 'Centred on a phone', settings: { alignment: 'left', 'phone.alignment': 'center' } },
      ],
    },
    selector: '.builder-preview-module[data-builder-module-device-scope] > *',
    read: ['justifySelf', 'textAlign'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return sample.styles.textAlign === 'center' && sample.styles.justifySelf !== 'auto'
        ? null
        : `a left-aligned heading set to Phone alignment "center" rendered justify-self ${sample.styles.justifySelf} / text-align ${sample.styles.textAlign} at 420px. A device alignment must write the SAME declarations desktop writes, on the same element — the wrapper alone happens to centre this one, and that is exactly why the opposite direction silently did nothing.`;
    },
  },
  {
    id: 'module-device-styles-a-tablet-edit-does-not-move-a-legacy-phone-font-size',
    why:
      'REVIEW ROUND 1, finding 4, and the one that would have moved a live client page. The ' +
      'emit guard was per MODULE, so an unrelated tablet margin let the phone chain re-emit the ' +
      'pre-device `mobileFontSize` at 767px with !important and a three-repeat selector on it — ' +
      'at a width it has never applied at. A heading rendering `clamp(1.35rem, 9vw, 2.35rem)` ' +
      'today would have dropped to 18px because somebody set a tablet margin.',
    section: {
      layout: 'single',
      modules: [
        {
          type: 'heading',
          text: 'Untouched by a tablet margin',
          settings: { fontSize: '48', mobileFontSize: '18', 'tablet.marginTop': '12' },
        },
      ],
    },
    selector: '.builder-preview-module[data-builder-module-device-scope] > *',
    read: ['fontSize'],
    emulate: { viewport: { width: 420, height: 900 } },
    // Until 2026-09-20 this asserted NOT 18px, which only worked because the
    // legacy field never reached a real phone (the 560px cap beat it). Since
    // 86bc3xrhz the field wins on its own, so 18px is now right from BOTH
    // paths and a browser cannot tell them apart. The emit guard itself is
    // pinned where it can be seen, in builder-module-device-css.test.ts ("keeps
    // a legacy field out of the rules when ANOTHER key is set"); what is left
    // for a browser is that a tablet edit leaves the old field working.
    expect(sample) {
      return sample.styles.fontSize === '18px'
        ? null
        : `a heading carrying the legacy mobileFontSize 18 and an unrelated tablet margin rendered ${sample.styles.fontSize} at 420px — the tablet edit broke the old phone size.`;
    },
  },
  {
    id: 'module-device-styles-leave-desktop-alone',
    why:
      'The other direction, so the contract above cannot pass by breaking every width: the same ' +
      'heading keeps its own 0 on a desktop screen.',
    section: {
      layout: 'single',
      modules: [{ type: 'heading', text: 'A module styled per device', settings: { marginTop: '0', 'phone.marginTop': '40' } }],
    },
    selector: '.builder-preview-module[data-builder-module-device-scope]',
    read: ['marginTop'],
    expect(sample) {
      return sample.styles.marginTop === '0px'
        ? null
        : `a module whose desktop margin-top is 0 rendered ${sample.styles.marginTop} on a desktop screen — a device rule is leaking to desktop.`;
    },
  },
  {
    id: 'module-device-styles-phone-font-size-beats-the-desktop-inline-size',
    why:
      'A heading paints its font size INLINE on the heading element, not on the wrapper, so the ' +
      'phone rule has to reach past the wrapper and outrank an inline value. This is the one the ' +
      'operator asked for by name ("set the font size to something much smaller").',
    section: {
      layout: 'single',
      modules: [{ type: 'heading', text: 'Smaller on a phone', settings: { fontSize: '48', 'phone.fontSize': '16' } }],
    },
    selector: '.builder-preview-module[data-builder-module-device-scope] .builder-preview-heading',
    read: ['fontSize'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return sample.styles.fontSize === '16px'
        ? null
        : `a heading with Phone font size 16 rendered ${sample.styles.fontSize} at 420px.`;
    },
  },
  {
    id: 'module-device-styles-leave-the-old-mobile-fields-alone',
    why:
      'Acceptance criterion: a page using the pre-device `mobileHidden`/`mobileAlignment`/' +
      '`mobileFontSize` must go on rendering through the stylesheet classes, not the device ' +
      'rules. The selector is half the contract: this module must carry no device scope at all, ' +
      'and if one ever appears nothing matches and the harness says so.\n' +
      'The other half changed on 2026-09-20 (86bc3xrhz). Until then Mobile Font Size had never ' +
      'reached a real phone: the phone cap `clamp(1.35rem, 9vw, 2.35rem) !important` sat at equal ' +
      'specificity later in the file and won. The field now beats the cap, so 18 means 18.',
    section: {
      layout: 'single',
      modules: [
        {
          type: 'heading',
          text: 'Still the old way',
          settings: { fontSize: '48', mobileFontSize: '18', mobileAlignment: 'center', mobileHidden: 'false' },
        },
      ],
    },
    selector: '.builder-preview-module:not([data-builder-module-device-scope]) .builder-preview-heading',
    read: ['fontSize'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return sample.styles.fontSize === '18px'
        ? null
        : `a heading with the old Mobile Font Size 18 rendered ${sample.styles.fontSize} at 420px — the phone cap is beating the field again, which is how it never reached a real phone.`;
    },
  },
  {
    id: 'module-device-styles-phone-font-size-reaches-words-the-toolbar-sized',
    why:
      '86bc3xrhz, Delray\'s home page. The hero headline was styled in the rich text toolbar, so ' +
      'every word sat in `<span style="font-size: 88px">`. Phone Font Size landed on the heading ' +
      'and lost to those inline sizes: the control did nothing, and "Champions" split mid-word on ' +
      'a phone. The contract above cannot see this — its heading has no inline sizes.',
    section: {
      layout: 'single',
      modules: [
        {
          type: 'heading',
          text: '<span style="font-size: 88px;">Play Where </span><span style="font-size: 88px; color: rgb(146, 210, 80);">Champions</span>',
          settings: { fontSize: '60', level: 'h1', variant: 'hero', 'phone.fontSize': '30' },
        },
      ],
    },
    selector: '.builder-preview-module[data-builder-module-device-scope] .builder-preview-heading span',
    read: ['fontSize'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return sample.styles.fontSize === '30px'
        ? null
        : `a word the toolbar sized at 88px, in a heading with Phone font size 30, rendered ${sample.styles.fontSize} at 420px — the phone size is not reaching it.`;
    },
  },
  {
    id: 'phone-cap-reaches-words-the-toolbar-sized-and-never-splits-them',
    why:
      '86bc3xrhz, the same headline with NO phone size set — the state Delray was actually in. ' +
      'The built-in phone cap landed on the heading only, so the words stayed 88px, and ' +
      '`overflow-wrap: anywhere` broke "Champions" at any letter instead. On a phone the word ' +
      'follows the heading\'s capped size and wraps only between words.',
    section: {
      layout: 'single',
      modules: [
        {
          type: 'heading',
          text: '<span style="font-size: 88px;">Play Where </span><span style="font-size: 88px;">Champions</span>',
          settings: { fontSize: '60', level: 'h1', variant: 'hero' },
        },
      ],
    },
    selector: '.builder-preview-heading span',
    read: ['fontSize', 'overflowWrap'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      const size = Number.parseFloat(sample.styles.fontSize);
      if (!(size <= 2.35 * 16 + 0.5)) {
        return `a word the toolbar sized at 88px rendered ${sample.styles.fontSize} at 420px — the phone cap (2.35rem) is not reaching it.`;
      }
      return sample.styles.overflowWrap === 'anywhere'
        ? 'a heading word at 420px carries overflow-wrap: anywhere, which splits a word at any letter ("Champ-ions").'
        : null;
    },
  },
  {
    id: 'words-the-toolbar-sized-keep-their-size-on-desktop',
    why:
      'The other direction, so the two contracts above cannot pass by shrinking every width: on a ' +
      'desktop screen the toolbar\'s 88px is what the operator drew, and it stays.',
    section: {
      layout: 'single',
      modules: [
        {
          type: 'heading',
          text: '<span style="font-size: 88px;">Champions</span>',
          settings: { fontSize: '60', level: 'h1', variant: 'hero', 'phone.fontSize': '30' },
        },
      ],
    },
    selector: '.builder-preview-heading span',
    read: ['fontSize'],
    expect(sample) {
      return sample.styles.fontSize === '88px'
        ? null
        : `a word the toolbar sized at 88px rendered ${sample.styles.fontSize} on a desktop screen — a phone rule is leaking to desktop.`;
    },
  },
  {
    id: 'module-device-styles-phone-line-height-and-letter-spacing',
    why:
      '86bc3xrhz: the Phone panel offers a heading\'s Line Height and Letter Spacing, because both ' +
      'decide whether a big headline fits a narrow screen. The heading writes both INLINE, so the ' +
      'phone rule has to outrank an inline value, exactly as font size does.',
    section: {
      layout: 'single',
      modules: [
        {
          type: 'heading',
          text: 'Tighter on a phone',
          settings: { lineHeight: '1.6', letterSpacing: '4', 'phone.lineHeight': '1', 'phone.letterSpacing': '0' },
        },
      ],
    },
    selector: '.builder-preview-module[data-builder-module-device-scope] .builder-preview-heading',
    read: ['lineHeight', 'letterSpacing', 'fontSize'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      const lineHeight = Number.parseFloat(sample.styles.lineHeight);
      const fontSize = Number.parseFloat(sample.styles.fontSize);
      if (Math.abs(lineHeight - fontSize) > 0.5) {
        return `a heading with Phone line height 1 rendered line-height ${sample.styles.lineHeight} over font-size ${sample.styles.fontSize} at 420px.`;
      }
      return sample.styles.letterSpacing === '0px' || sample.styles.letterSpacing === 'normal'
        ? null
        : `a heading with Phone letter spacing 0 rendered letter-spacing ${sample.styles.letterSpacing} at 420px.`;
    },
  },
  {
    id: 'module-device-styles-hide-on-tablet-hides-at-tablet-width',
    why: '"Hide on Tablet" must take the module out at 900px, where a phone rule must not reach.',
    section: {
      layout: 'single',
      modules: [{ type: 'heading', text: 'Gone on a tablet', settings: { 'tablet.hidden': 'true' } }],
    },
    selector: '.builder-preview-module[data-builder-module-device-scope]',
    read: ['display'],
    emulate: { viewport: { width: 900, height: 900 } },
    hidden: true,
  },
  {
    id: 'module-device-styles-hide-on-tablet-also-hides-on-a-phone',
    why: 'A phone FOLLOWS its tablet. Hiding on Tablet and seeing it on a phone would be the rule broken.',
    section: {
      layout: 'single',
      modules: [{ type: 'heading', text: 'Gone on a tablet', settings: { 'tablet.hidden': 'true' } }],
    },
    selector: '.builder-preview-module[data-builder-module-device-scope]',
    read: ['display'],
    emulate: { viewport: { width: 420, height: 900 } },
    hidden: true,
  },
  {
    id: 'module-device-styles-a-phone-can-show-a-tablet-hidden-module-again',
    why:
      'The half that is easy to get wrong: the tablet hide is confined to the tablet BAND rather ' +
      'than undone by a second display declaration, because there is no one value to undo it to ' +
      '(a module in an equal-height row is display:flex, everywhere else block).',
    section: {
      layout: 'single',
      modules: [
        { type: 'heading', text: 'Back on a phone', settings: { 'tablet.hidden': 'true', 'phone.hidden': 'false' } },
      ],
    },
    selector: '.builder-preview-module[data-builder-module-device-scope]',
    read: ['display'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return sample.styles.display !== 'none'
        ? null
        : 'a module hidden on Tablet and shown again on Phone is still display:none at 420px — the tablet hide is not confined to the tablet band.';
    },
  },

  {
    id: 'device-styles-tablet-padding-applies-at-800px',
    why:
      'The Tablet band is 768-1024px and 800px sits near its bottom edge, where the phone query used ' +
      'to be. Reading 60 here would mean the phone rule reaches above 767px; reading 18 would mean the ' +
      'tablet rule stops short of 800. The 900px contract above cannot catch either — it is comfortably ' +
      'inside the band from both sides (device styles 4 of 4, task 86bc14pgq).',
    section: { ...DEVICE_STYLED_SECTION },
    selector: '.builder-preview-section[data-builder-device-scope]',
    read: ['paddingTop'],
    emulate: { viewport: { width: 800, height: 900 } },
    expect(sample) {
      return sample.styles.paddingTop === '30px'
        ? null
        : `a row with Tablet padding-top 30 rendered padding-top ${sample.styles.paddingTop} at 800px — the tablet band does not cover 800px, or the phone rule is reaching above 767px.`;
    },
  },

  /*
   * THE LEGACY NARROW-SCREEN RULES, ON THE DEVICE WIDTHS (device styles 4 of
   * 4, task 86bc14pgq).
   *
   * The Builder used to carry two unrelated sets of breakpoints: the device
   * system at 1024/767, and the older "mobile" rules at 900/560. These three
   * hold the move of the rule that decides the most — whether a row's columns
   * sit side by side — onto the tablet width, in both directions, plus the
   * operator's opt-out. The move shows up nowhere in the markup: the class
   * list of a stacked row and a side-by-side row are identical, so only a real
   * browser at a real width can tell them apart.
   */
  {
    id: 'legacy-narrow-rules-stack-a-row-at-the-tablet-width',
    why:
      'A two-column row must be ONE column at 1000px. It stacked only below 900px before this task, ' +
      'so 901-1024px showed two columns on a screen the Builder calls a tablet.',
    section: {
      layout: 'two-column',
      modules: [
        { type: 'heading', text: 'Left', settings: {}, column: 'left' },
        { type: 'heading', text: 'Right', settings: {}, column: 'right' },
      ],
    },
    selector: '.builder-preview-section-layout-two-column',
    read: ['gridTemplateColumns'],
    emulate: { viewport: { width: 1000, height: 900 } },
    expect(sample) {
      const tracks = String(sample.styles.gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean);
      return tracks.length === 1
        ? null
        : `a two-column row rendered ${tracks.length} track(s) (${sample.styles.gridTemplateColumns || 'none'}) at 1000px, not 1 — the stacking rule is still at the old 900px.`;
    },
  },
  {
    id: 'legacy-narrow-rules-leave-desktop-alone',
    why:
      'The other direction, so the contract above cannot pass by stacking every width: the same row ' +
      'keeps its two columns on a desktop screen. Widening a breakpoint is only safe while it stops.',
    section: {
      layout: 'two-column',
      modules: [
        { type: 'heading', text: 'Left', settings: {}, column: 'left' },
        { type: 'heading', text: 'Right', settings: {}, column: 'right' },
      ],
    },
    selector: '.builder-preview-section-layout-two-column',
    read: ['gridTemplateColumns'],
    expect(sample) {
      const tracks = String(sample.styles.gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean);
      return tracks.length === 2
        ? null
        : `a two-column row rendered ${tracks.length} track(s) (${sample.styles.gridTemplateColumns || 'none'}) on a desktop screen, not 2 — the tablet stacking rule is leaking upward.`;
    },
  },
  {
    id: 'legacy-narrow-rules-keep-columns-still-opts-out-at-the-tablet-width',
    why:
      'Mobile Layout "Keep columns" is the escape hatch that makes the wider stacking width safe — it ' +
      'is the only way an operator can say "not this row". If it stopped working at 1000px, the move ' +
      'would be a one-way change to every client page that relies on it.',
    section: {
      layout: 'two-column',
      mobileLayout: 'keep',
      modules: [
        { type: 'heading', text: 'Left', settings: {}, column: 'left' },
        { type: 'heading', text: 'Right', settings: {}, column: 'right' },
      ],
    },
    selector: '.builder-preview-section-mobile-keep',
    read: ['gridTemplateColumns'],
    emulate: { viewport: { width: 1000, height: 900 } },
    expect(sample) {
      const tracks = String(sample.styles.gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean);
      return tracks.length === 2
        ? null
        : `a "Keep columns" row rendered ${tracks.length} track(s) (${sample.styles.gridTemplateColumns || 'none'}) at 1000px, not 2 — the opt-out does not reach the tablet width.`;
    },
  },

  {
    id: 'preview-tablet-frame-shows-the-rows-tablet-styles',
    why:
      'The Tablet frame is an 820px box inside a 1440px window, so `@media (max-width: 1024px)` is ' +
      'FALSE inside it. Without a class-keyed copy of every tablet rule the frame shows desktop, and ' +
      'the operator reads that as the Tablet panel not working (device styles 4 of 4, task 86bc14pgq).',
    section: { ...DEVICE_STYLED_SECTION },
    selector: '.builder-preview-device-tablet .builder-preview-section[data-builder-device-scope]',
    read: ['paddingTop'],
    emulate: { previewDevice: 'tablet' },
    expect(sample) {
      return sample.styles.paddingTop === '30px'
        ? null
        : `the Tablet frame rendered padding-top ${sample.styles.paddingTop} for a row whose Tablet padding-top is 30 — the frame is not getting the tablet rules.`;
    },
  },
  {
    id: 'preview-tablet-frame-does-not-show-phone-styles',
    why:
      'The other half, and the easy mistake: the phone rule is the one that already had a frame copy, ' +
      'so emitting it for both frames is one careless line. A tablet sits ABOVE the phone breakpoint — ' +
      'reading 60 here means the Tablet frame is showing a phone.',
    section: { ...DEVICE_STYLED_SECTION },
    selector: '.builder-preview-device-tablet .builder-preview-section[data-builder-device-scope]',
    read: ['paddingTop'],
    emulate: { previewDevice: 'tablet' },
    expect(sample) {
      return sample.styles.paddingTop === '60px'
        ? 'the Tablet frame rendered the PHONE padding-top (60) — a phone-only rule is reaching the tablet frame.'
        : null;
    },
  },
  {
    id: 'preview-phone-frame-agrees-with-a-real-phone',
    why:
      'Measured 2026-09-15: a row with 90px of Tablet top padding rendered 10px in the phone frame and ' +
      '90px in a real 420px browser, because the frame took its padding from a flat `padding: 10px` ' +
      'instead of the row\'s own variables. A preview that disagrees with the device it imitates is ' +
      'worse than no preview — the phone contract at 420px above reads 60, so this must too.',
    section: { ...DEVICE_STYLED_SECTION },
    selector: '.builder-preview-device-mobile .builder-preview-section[data-builder-device-scope]',
    read: ['paddingTop'],
    emulate: { previewDevice: 'mobile' },
    expect(sample) {
      return sample.styles.paddingTop === '60px'
        ? null
        : `the phone frame rendered padding-top ${sample.styles.paddingTop} for a row whose Phone padding-top is 60 — the frame is not reading the row's own device values.`;
    },
  },

  /*
   * THE BUILDER'S PHONE / TABLET POP-UP (86bc3yyn0).
   *
   * The pop-up is an iframe of `builder-preview.html?embed=1` whose width IS
   * the device, instead of the preview page's phone frame. That is the whole
   * point of it: a frame is a narrow box in a wide window and only gets the
   * mirror CSS, while an iframe 390px wide gets the real phone media rules —
   * the ones a visitor's phone gets. The Delray headline that split mid-word
   * (86bc3xrhz) only showed at real phone width.
   *
   * `emulate.embedFrame` names a device; the harness reads its size out of
   * builder-device-preview.tsx, hosts the embed page in an iframe that size,
   * and measures INSIDE it. Selectors deliberately carry no frame class:
   * inside the embed there must be no frame, so these pass only on the real
   * media rules.
   */
  {
    id: 'preview-embed-phone-width-gets-phone-rules',
    why:
      'The Phone pop-up must show what a phone shows. A row with Phone top padding 60 has to read 60 ' +
      'inside a 390px embed with NO phone frame around it — i.e. from the real `max-width` media rule. ' +
      'If the embed page ever drew its own frame again, or the pop-up width drifted above the phone ' +
      'breakpoint, this reads 18 or 30 (86bc3yyn0).',
    section: { ...DEVICE_STYLED_SECTION },
    selector: '.builder-preview-section[data-builder-device-scope]',
    read: ['paddingTop'],
    emulate: { embedFrame: 'phone' },
    expect(sample) {
      return sample.styles.paddingTop === '60px'
        ? null
        : `inside the Phone pop-up's iframe the row rendered padding-top ${sample.styles.paddingTop}, not its Phone value 60 — the pop-up is not getting the real phone rules.`;
    },
  },
  {
    id: 'preview-embed-tablet-width-gets-tablet-rules',
    why:
      'Same for Tablet: inside the 820px embed the row must read its Tablet padding 30 — not the ' +
      'desktop 18, and not the phone 60 (86bc3yyn0).',
    section: { ...DEVICE_STYLED_SECTION },
    selector: '.builder-preview-section[data-builder-device-scope]',
    read: ['paddingTop'],
    emulate: { embedFrame: 'tablet' },
    expect(sample) {
      return sample.styles.paddingTop === '30px'
        ? null
        : `inside the Tablet pop-up's iframe the row rendered padding-top ${sample.styles.paddingTop}, not its Tablet value 30.`;
    },
  },
  {
    id: 'preview-embed-has-no-frame',
    why:
      'The embed must not wrap the page in the preview\'s own phone frame — a frame inside the pop-up ' +
      'is a phone inside a phone, and swaps the real media rules for the mirror CSS. Paired with the ' +
      'two presence contracts above, which prove the embed rendered at all (86bc3yyn0).',
    section: { ...DEVICE_STYLED_SECTION },
    selector: '.builder-preview-device-frame',
    absent: true,
    emulate: { embedFrame: 'phone', storedDevice: 'mobile' },
  },
  {
    id: 'preview-embed-has-no-strip',
    why:
      'The embed hides the preview page\'s own yellow strip (Desktop/Tablet/Mobile buttons and Close); ' +
      'the pop-up has its own header, and a second set of device buttons inside it would contradict ' +
      'the one the operator just chose (86bc3yyn0).',
    section: { ...DEVICE_STYLED_SECTION },
    selector: '.builder-preview-strip',
    absent: true,
    emulate: { embedFrame: 'phone' },
  },

  /*
   * TABLET AND PHONE CELL STYLES (device styles 2 of 4, task 86bc14pey).
   *
   * Same three-width shape as the row contracts above, for the same reason:
   * the failures are all invisible in the markup. What is NEW here is the
   * scope — the rules are hung off the COLUMN, so a contract reading the row
   * would pass on a rule that reached the wrong element.
   */
  {
    id: 'device-styles-cell-phone-padding-applies-on-a-phone',
    why:
      'The feature itself. A column set to 40px of top padding on Phone must get it at phone width. ' +
      'Without !important the inline desktop 10px wins and the Phone panel silently does nothing.',
    section: { ...CELL_DEVICE_STYLED_SECTION },
    selector: '.builder-preview-column[data-builder-device-scope]',
    read: ['paddingTop'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return sample.styles.paddingTop === '40px'
        ? null
        : `a column with Phone padding-top 40 rendered padding-top ${sample.styles.paddingTop} at 420px — the phone rule is not reaching the column.`;
    },
  },
  {
    id: 'device-styles-cell-tablet-padding-applies-on-a-tablet-and-not-phone-value',
    why:
      'Tablet has its own value (20) and Phone its own (40). At 900px only the tablet rule may match; ' +
      'getting 40 means the phone query is too wide, getting 10 means the tablet rule is missing.',
    section: { ...CELL_DEVICE_STYLED_SECTION },
    selector: '.builder-preview-column[data-builder-device-scope]',
    read: ['paddingTop'],
    emulate: { viewport: { width: 900, height: 900 } },
    expect(sample) {
      return sample.styles.paddingTop === '20px'
        ? null
        : `a column with Tablet padding-top 20 rendered padding-top ${sample.styles.paddingTop} at 900px.`;
    },
  },
  {
    id: 'device-styles-cell-leaves-desktop-alone',
    why:
      'The other direction, so the two contracts above cannot pass by breaking every width: on a ' +
      'desktop screen the same column keeps its own 10px.',
    section: { ...CELL_DEVICE_STYLED_SECTION },
    selector: '.builder-preview-column[data-builder-device-scope]',
    read: ['paddingTop'],
    expect(sample) {
      return sample.styles.paddingTop === '10px'
        ? null
        : `a column whose desktop padding-top is 10 rendered ${sample.styles.paddingTop} on a desktop screen — a cell device rule is leaking to desktop.`;
    },
  },
  {
    id: 'device-styles-cell-rules-reach-only-their-own-column',
    why:
      'The rules are scoped per COLUMN, not per row. TWO columns are given DIFFERENT phone padding ' +
      'here on purpose: with one scope id shared by the row, both columns would match both rules and ' +
      'the later one would win everywhere, so the first column would read the second\'s 60. A fixture ' +
      'where only one column is styled cannot see that at all — the unstyled column carries no scope ' +
      'attribute, so it passes whatever the ids are.',
    section: {
      layout: 'two-column',
      background: { mode: 'color', color: '#eeeeee' },
      cellPaddingTop: { left: '10', right: '10' },
      cellDeviceOverrides: {
        phone: { left: { cellPaddingTop: '40' }, right: { cellPaddingTop: '60' } },
      },
      modules: [
        { type: 'heading', text: 'Left', settings: {}, column: 'left' },
        { type: 'heading', text: 'Right', settings: {}, column: 'right' },
      ],
    },
    selector: '.builder-preview-section-layout-two-column > .builder-preview-column:nth-of-type(1)',
    read: ['paddingTop'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return sample.styles.paddingTop === '40px'
        ? null
        : `the first column rendered padding-top ${sample.styles.paddingTop} at 420px, not its own 40 — the second column's phone rules are reaching it.`;
    },
  },
  {
    id: 'device-styles-cell-hide-on-phone-hides-the-column',
    why: '"Hide on Phone" must take the column out at phone width — and only there (the desktop contract above reads the same column visible).',
    section: {
      ...CELL_DEVICE_STYLED_SECTION,
      cellDeviceOverrides: { phone: { main: { hidden: 'true' } } },
    },
    selector: '.builder-preview-column[data-builder-device-scope]',
    read: ['display'],
    emulate: { viewport: { width: 420, height: 900 } },
    hidden: true,
  },
  {
    id: 'device-styles-cell-legacy-hide-on-mobile-still-hides',
    why:
      'Every page saved before this feature hides its columns with the old per-cell "Hide on Mobile" ' +
      'field. Nothing in this slice may stop that working — a column that reappears on a phone is a ' +
      'live site changing under a client who asked for nothing.',
    section: {
      layout: 'single',
      background: { mode: 'color', color: '#eeeeee' },
      cellMobileHidden: { main: 'true' },
      modules: [{ type: 'heading', text: 'Hidden the old way', settings: {} }],
    },
    selector: '.builder-preview-column-phone-hidden',
    read: ['display'],
    emulate: { viewport: { width: 420, height: 900 } },
    hidden: true,
  },
  {
    id: 'device-styles-cell-legacy-hide-on-mobile-waits-for-the-phone-width',
    why:
      '86bc1ecxx. The old "Hide on Mobile" fired at 900px while "Hide on Phone" fired at 767px, so ' +
      'the two disagreed from 768 to 900px. The old field now fires at the Phone width too: at ' +
      '800px the column is still there. Paired with the 420px contract above, so neither can pass ' +
      'by hiding everywhere or nowhere.',
    section: {
      layout: 'single',
      background: { mode: 'color', color: '#eeeeee' },
      cellMobileHidden: { main: 'true' },
      modules: [{ type: 'heading', text: 'Hidden the old way', settings: {} }],
    },
    selector: '.builder-preview-column-phone-hidden',
    read: ['display'],
    emulate: { viewport: { width: 800, height: 900 } },
    expect(sample) {
      return sample.styles.display !== 'none'
        ? null
        : 'a column hidden with the old "Hide on Mobile" was hidden at 800px — it must wait for the Phone width (767px), the same as "Hide on Phone".';
    },
  },
  {
    id: 'device-styles-cell-legacy-hide-on-mobile-hides-in-the-phone-frame',
    why:
      'The Builder preview\'s Mobile frame is a narrow box on a wide screen and matches no media ' +
      'query, so the renamed class needs its own frame rule — without it the operator would see ' +
      'the column in the preview that a phone does not show.',
    section: {
      layout: 'single',
      background: { mode: 'color', color: '#eeeeee' },
      cellMobileHidden: { main: 'true' },
      modules: [{ type: 'heading', text: 'Hidden the old way', settings: {} }],
    },
    selector: '.builder-preview-column-phone-hidden',
    read: ['display'],
    emulate: { previewDevice: 'mobile' },
    hidden: true,
  },
  {
    id: 'module-legacy-phone-fields-fire-at-the-phone-width',
    why:
      '86bc1ecxx. "Hide Module on Mobile" must take the module out at phone width, now from the ' +
      'Phone-width rule rather than the old 900px one.',
    section: {
      layout: 'single',
      modules: [
        {
          type: 'heading',
          text: 'The old phone fields',
          settings: { fontSize: '48', mobileFontSize: '18', mobileAlignment: 'center', mobileHidden: 'true' },
        },
        { type: 'heading', text: 'Aligned the old way', settings: { fontSize: '48', mobileAlignment: 'center' } },
      ],
    },
    selector: '.builder-preview-module-phone-hidden',
    read: ['display'],
    emulate: { viewport: { width: 420, height: 900 } },
    hidden: true,
  },
  {
    id: 'module-legacy-phone-fields-leave-768-to-900-alone',
    why:
      '86bc1ecxx. Between 768 and 900px the old module fields used to apply while every Phone ' +
      'setting did not. At 800px the module is visible and keeps its desktop size — the pair of ' +
      'the 420px contracts, so none of them can pass by applying at every width.',
    section: {
      layout: 'single',
      modules: [
        {
          type: 'heading',
          text: 'The old phone fields',
          settings: { fontSize: '48', mobileFontSize: '18', mobileAlignment: 'center', mobileHidden: 'true' },
        },
        { type: 'heading', text: 'Aligned the old way', settings: { fontSize: '48', mobileAlignment: 'center' } },
      ],
    },
    selector: '.builder-preview-module-phone-hidden .builder-preview-heading',
    read: ['display', 'fontSize'],
    emulate: { viewport: { width: 800, height: 900 } },
    expect(sample) {
      if (sample.styles.display === 'none') return 'a module with the old "Hide Module on Mobile" was hidden at 800px — it must wait for the Phone width (767px).';
      return sample.styles.fontSize === '48px'
        ? null
        : `a heading with the old Mobile Font Size 18 rendered ${sample.styles.fontSize} at 800px, not its desktop 48 — the old field is still firing above the Phone width.`;
    },
  },
  {
    id: 'module-legacy-phone-alignment-fires-at-the-phone-width',
    why: '86bc1ecxx. The old "Mobile Alignment" field, renamed onto the Phone-width rule, still centres at 420px.',
    section: {
      layout: 'single',
      modules: [
        {
          type: 'heading',
          text: 'The old phone fields',
          settings: { fontSize: '48', mobileFontSize: '18', mobileAlignment: 'center', mobileHidden: 'true' },
        },
        { type: 'heading', text: 'Aligned the old way', settings: { fontSize: '48', mobileAlignment: 'center' } },
      ],
    },
    selector: '.builder-preview-module-phone-align-center:not(.builder-preview-module-phone-hidden)',
    read: ['textAlign'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return sample.styles.textAlign === 'center'
        ? null
        : `a module with the old Mobile Alignment "center" rendered text-align ${sample.styles.textAlign} at 420px.`;
    },
  },
  {
    id: 'module-legacy-phone-alignment-waits-for-the-phone-width',
    why: 'The pair of the contract above: at 800px the old Mobile Alignment no longer applies.',
    section: {
      layout: 'single',
      modules: [
        {
          type: 'heading',
          text: 'The old phone fields',
          settings: { fontSize: '48', mobileFontSize: '18', mobileAlignment: 'center', mobileHidden: 'true' },
        },
        { type: 'heading', text: 'Aligned the old way', settings: { fontSize: '48', mobileAlignment: 'center' } },
      ],
    },
    selector: '.builder-preview-module-phone-align-center:not(.builder-preview-module-phone-hidden)',
    read: ['textAlign'],
    emulate: { viewport: { width: 800, height: 900 } },
    expect(sample) {
      return sample.styles.textAlign !== 'center'
        ? null
        : 'a module with the old Mobile Alignment "center" was centred at 800px — it must wait for the Phone width (767px).';
    },
  },
  {
    id: 'device-styles-cell-keep-reverse-stack-column-order',
    why:
      'The rules element lives INSIDE the row and the phone Reverse stack rules count the row\'s ' +
      'children with :nth-child(1..6). Every column\'s rules go into that ONE element, placed last; ' +
      'a per-column element between the columns would renumber them and show the sixth one fourth.',
    section: {
      layout: 'six-column',
      mobileLayout: 'reverse-stack',
      cellDeviceOverrides: {
        phone: { left: { cellPaddingTop: '4' }, col6: { cellPaddingTop: '8' } },
      },
      modules: [
        { type: 'heading', text: 'One', settings: {}, column: 'left' },
        { type: 'heading', text: 'Two', settings: {}, column: 'center' },
        { type: 'heading', text: 'Three', settings: {}, column: 'right' },
        { type: 'heading', text: 'Four', settings: {}, column: 'col4' },
        { type: 'heading', text: 'Five', settings: {}, column: 'col5' },
        { type: 'heading', text: 'Six', settings: {}, column: 'col6' },
      ],
    },
    selector: '.builder-preview-section-mobile-reverse-stack > .builder-preview-column:nth-of-type(6)',
    read: ['order'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      return Number(sample.styles.order) === -2
        ? null
        : `the sixth column of a Reverse stack row with per-cell phone settings resolved order ${sample.styles.order}, not -2 — the rules element is renumbering the columns.`;
    },
  },
  {
    id: 'tag-cloud-sizes-its-tags-by-count',
    why:
      'A tag cloud that does not size by count is a pill row. "Cloud (sized by count)" is the ' +
      'default layout and the module\'s reason to exist, and the arithmetic reaching the PAGE is the ' +
      'half a unit test cannot see: lib/builder-client/blog-tag-cloud.ts is tested directly, but it ' +
      'returns a number, and a number that never becomes a font-size renders as four identical pills. ' +
      'That was the live state until 2026-09-03 — the Builder canvas sized them and the tenant site ' +
      'did not, so the operator saw a cloud and the visitor got a row.',
    module: {
      type: 'blog-tag-cloud',
      settings: {
        layout: 'cloud',
        minFontSize: '10',
        maxFontSize: '30',
        tags: JSON.stringify([
          { id: 'big', label: 'news', slug: 'news', count: 40 },
          { id: 'small', label: 'rarely', slug: 'rarely', count: 1 },
        ]),
      },
    },
    selector: '.builder-blog-tag-cloud',
    read: ['display'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['fontSize'],
      selectors: {
        big: '.builder-blog-tag-cloud a:first-of-type',
        small: '.builder-blog-tag-cloud a:last-of-type',
      },
    },
    expect(sample) {
      const frame = sample.series?.[0];
      if (!frame || !frame.big || !frame.small) {
        return 'the tag cloud rendered no tag links — the module draws nothing a visitor can click.';
      }
      const big = parseFloat(frame.big.fontSize);
      const small = parseFloat(frame.small.fontSize);
      if (!(big > small)) {
        return `a 40-post tag renders at ${frame.big.fontSize} and a 1-post tag at ${frame.small.fontSize} — ` +
          'the cloud is not sized by count, so every tag looks equally important.';
      }
      // The BUSIEST tag lands exactly on Max Font; the quietest lands NEAR Min
      // Font rather than on it, because the scale is proportional: a 1-post tag
      // among 40 is 10 + (1/40 x 20) = 10.5px, not 10px. Asserting an exact 10
      // here failed on correct arithmetic the first time this contract ran,
      // which is the check doing its job on the assertion rather than the code.
      if (Math.round(big) !== 30) {
        return `the busiest tag renders at ${frame.big.fontSize} with Max Font set to 30 — ` +
          'the size controls are not reaching the page.';
      }
      if (small > 13) {
        return `the quietest tag renders at ${frame.small.fontSize} with Min Font set to 10 — ` +
          'the bottom of the scale is not reaching the page.';
      }
      return null;
    },
  },

  {
    id: 'tag-cloud-list-layout-is-a-list',
    why:
      'The Layout select offers Cloud, Pills and List, and the live renderer used to ignore it ' +
      'entirely — all three drew the same pill row while the Builder canvas honoured the choice. An ' +
      'operator therefore set a layout, watched it apply, published, and got something else. Reading ' +
      'the list layout from the page is the cheapest proof the setting survives the trip.',
    module: {
      type: 'blog-tag-cloud',
      settings: {
        layout: 'list',
        tags: JSON.stringify([
          { id: 'a', label: 'news', slug: 'news', count: 4 },
          { id: 'b', label: 'guides', slug: 'guides', count: 2 },
        ]),
      },
    },
    selector: '.builder-blog-tag-cloud ul',
    read: ['display', 'flexDirection'],
    expect(sample) {
      if (sample.styles.flexDirection !== 'column') {
        return `the list layout stacks ${sample.styles.flexDirection}, not in a column — ` +
          'it is rendering as the pill row again.';
      }
      if (!/news/.test(sample.text)) {
        return `the list rendered "${sample.text.slice(0, 60)}" — the tags are not reaching it.`;
      }
      return null;
    },
  },

  {
    id: 'event-detail-without-a-slug-explains-itself',
    why:
      'The event page renders whichever event the ADDRESS names. On this page there is no ?event= ' +
      'in the URL and no database, which is exactly the state an operator meets the moment they drop ' +
      'the module on a page — and the state a visitor meets if a link is built wrong. A blank panel ' +
      'here reads as a broken module; R4 says that state is designed. It is also the only one of this ' +
      "module's states a fixture-free check can reach, the other two needing a real event.",
    module: { type: 'event-detail', settings: { backLinkUrl: '/whats-on', backLinkLabel: 'All events' } },
    selector: '.builder-event-detail-note',
    read: ['height'],
    expect(sample) {
      if (sample.box.height < 20) {
        return `the no-slug state is ${sample.box.height}px tall — the event page is rendering as a blank box.`;
      }
      if (!/single event/.test(sample.text)) {
        return `the no-slug state reads "${sample.text.slice(0, 70)}" — it no longer explains what the page is for.`;
      }
      return null;
    },
  },

  {
    id: 'event-add-to-calendar-on-a-one-off-event',
    why:
      'SC-930: a visitor puts a published event in their own calendar in one press. The three ' +
      'choices (the .ics file, Google, Outlook) are built from one entry, and a wrong UTC conversion ' +
      'sends people to the court an hour early — so this reads the times OUT OF the links the page ' +
      'actually rendered, not out of a function that might not be the one wired in.',
    emulate: { liveSite: true, query: 'event=contract-clinic' },
    serve: CAL_SERVE(calendarEvent()),
    module: { type: 'event-detail', settings: {} },
    selector: '.builder-event-detail-add-calendar-button',
    read: ['display'],
    series: CAL_LINKS,
    expect(sample) {
      if (!/Add to calendar/.test(sample.text)) return `the button reads "${sample.text}", not "Add to calendar".`;
      if (sample.box.height < 20) return `the Add to calendar button is ${sample.box.height}px tall — it is not visible.`;
      const f = sample.series?.[0] || {};
      const missing = ['ics', 'google', 'outlook'].filter((k) => !f[k]?.href);
      if (missing.length) return `the ${missing.join(', ')} choice(s) did not render.`;
      const ics = decodeURIComponent(f.ics.href.replace(/^data:text\/calendar;charset=utf-8,/, '')).replace(/\r\n /g, '');
      if (!/DTSTART:20261201T170000Z/.test(ics) || !/DTEND:20261201T183000Z/.test(ics)) {
        return `the .ics does not carry the event's own time (17:00–18:30 UTC): ${ics.slice(0, 300)}`;
      }
      if (!/LOCATION:Contract Courts\\, 1 Court Way/.test(ics)) return 'the .ics is missing the place.';
      if (!/DESCRIPTION:Bring water/.test(ics)) return 'the .ics description is not the plain text of the event description.';
      if (f.ics.download !== 'contract-clinic.ics') return `the file downloads as "${f.ics.download}", not contract-clinic.ics.`;
      const g = new URL(f.google.href);
      if (g.searchParams.get('dates') !== '20261201T170000Z/20261201T183000Z') return `Google's dates are ${g.searchParams.get('dates')}.`;
      if (g.searchParams.get('text') !== 'Contract clinic') return `Google's title is ${g.searchParams.get('text')}.`;
      const o = new URL(f.outlook.href);
      if (o.searchParams.get('startdt') !== '2026-12-01T17:00:00Z') return `Outlook starts at ${o.searchParams.get('startdt')}.`;
      return null;
    },
  },

  {
    id: 'event-add-to-calendar-carries-the-date-on-the-page',
    why:
      'SC-930: a repeating event\'s page is about the ONE date its address names, and a time changed ' +
      'for that day only is the time people turn up at. The page heading already shows it; the file ' +
      'and both links must carry the same date and the changed time, never the series\' usual one.',
    emulate: { liveSite: true, query: 'event=contract-weekly&date=2027-03-02' },
    serve: CAL_SERVE(CAL_REPEATING),
    module: { type: 'event-detail', settings: {} },
    selector: '.builder-event-detail-add-calendar-button',
    read: ['display'],
    series: CAL_LINKS,
    expect(sample) {
      const f = sample.series?.[0] || {};
      if (!f.ics?.href || !f.google?.href) return 'the calendar choices did not render on a repeating event\'s date.';
      const ics = decodeURIComponent(f.ics.href.replace(/^data:text\/calendar;charset=utf-8,/, '')).replace(/\r\n /g, '');
      // 6:00pm New York on Mar 2 2027 (before the clock change) is 23:00 UTC.
      if (!/DTSTART:20270302T230000Z/.test(ics) || !/DTEND:20270303T003000Z/.test(ics)) {
        return `the .ics does not carry that date's changed time (23:00–00:30 UTC): ${(ics.match(/DT(START|END)[^\r\n]*/g) || []).join(' ')}`;
      }
      if (!/UID:event-evt_contract-2027-03-02@starcaster/.test(ics)) return 'the UID does not name the date, so two dates would overwrite each other.';
      if (f.ics.download !== 'contract-weekly-2027-03-02.ics') return `the file downloads as "${f.ics.download}".`;
      const g = new URL(f.google.href);
      if (g.searchParams.get('dates') !== '20270302T230000Z/20270303T003000Z') return `Google's dates are ${g.searchParams.get('dates')}.`;
      return null;
    },
  },

  {
    id: 'event-add-to-calendar-opens-its-three-choices',
    why:
      'SC-930: the three choices sit behind one button. A menu that never opens is a feature that ' +
      'renders and does nothing — so the button is pressed and the open list is measured.',
    emulate: { liveSite: true, query: 'event=contract-clinic' },
    serve: CAL_SERVE(calendarEvent()),
    module: { type: 'event-detail', settings: {} },
    click: '.builder-event-detail-add-calendar-button',
    selector: '.builder-event-detail-add-calendar-menu',
    read: ['display'],
    expect(sample) {
      if (sample.styles.display === 'none' || sample.box.height < 60) {
        return `after pressing Add to calendar the list is ${sample.styles.display}, ${sample.box.height}px tall — it did not open.`;
      }
      for (const label of ['Download calendar file (.ics)', 'Google Calendar', 'Outlook']) {
        if (!sample.text.includes(label)) return `the open list is missing "${label}".`;
      }
      return null;
    },
  },

  {
    id: 'event-add-to-calendar-absent-on-a-cancelled-event',
    why:
      'SC-930: a cancelled event keeps its page so people learn it is off. Offering to put it in ' +
      'their calendar there would be inviting them to something that is not happening.',
    emulate: { liveSite: true, query: 'event=contract-clinic' },
    serve: CAL_SERVE(calendarEvent({ status: 'cancelled' })),
    module: { type: 'event-detail', settings: {} },
    selector: '.builder-event-detail-add-calendar',
    absent: true,
  },

  {
    id: 'event-add-to-calendar-absent-on-a-cancelled-date',
    why:
      'SC-930: one cancelled date of a repeating event is off even though the series is not. The ' +
      'button must go for that date — and the date-on-the-page contract above proves the same ' +
      'event still offers it on a date that runs, so this absence is not the button never rendering.',
    emulate: { liveSite: true, query: 'event=contract-weekly&date=2027-03-09' },
    serve: CAL_SERVE(CAL_REPEATING),
    module: { type: 'event-detail', settings: {} },
    selector: '.builder-event-detail-add-calendar',
    absent: true,
  },

  {
    id: 'event-add-to-calendar-absent-on-a-date-the-event-does-not-run',
    why:
      'SC-930: an address naming a date the event does not run on (a Wednesday, for a Tuesday ' +
      'series) says so on the page; there is nothing to add to a calendar.',
    emulate: { liveSite: true, query: 'event=contract-weekly&date=2027-03-03' },
    serve: CAL_SERVE(CAL_REPEATING),
    module: { type: 'event-detail', settings: {} },
    selector: '.builder-event-detail-add-calendar',
    absent: true,
  },

  {
    id: 'event-calendar-month-grid-is-a-month',
    why:
      'The month grid is arithmetic wearing a layout: seven columns of whole weeks, with the ' +
      'neighbouring months drawn but muted. An off-by-one in the lead makes every date sit under the ' +
      'wrong weekday — a calendar that is confidently, silently wrong, which is worse than one that ' +
      'fails to draw. The geometry is unit-tested in lib/builder-client/event-format.ts; this is the ' +
      'half a test cannot see, that the numbers reach the page in seven columns.',
    module: { type: 'event-calendar', settings: { layout: 'month', calendarTitle: 'What is on' } },
    selector: '.builder-event-calendar-grid',
    read: ['gridTemplateColumns', 'display'],
    expect(sample) {
      if (sample.styles.display !== 'grid') {
        return `the month grid renders as ${sample.styles.display}, not a grid — its layout CSS is not reaching the page.`;
      }
      const columns = String(sample.styles.gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean);
      if (columns.length !== 7) {
        return `the month grid has ${columns.length} columns, not 7 — a week is seven days and the dates will sit under the wrong weekdays.`;
      }
      return null;
    },
  },

  {
    id: 'event-calendar-phone-tap-lists-the-day',
    why:
      'SC-931: below 700px the month grid shrinks each event to a dot, which says that something is ' +
      'on but not what. Tapping a dotted day lists that day — and only that day — under the grid, ' +
      'each event with its time and title, so a phone visitor can read the calendar at all.',
    emulate: DAYLIST_PHONE,
    serve: DAYLIST_SERVE,
    module: DAYLIST_MODULE,
    click: DAYLIST_TAP,
    selector: '.builder-event-calendar-daylist',
    read: ['display'],
    expect(sample) {
      for (const title of ['Contract morning drill', 'Contract evening social']) {
        if (!sample.text.includes(title)) return `the day list reads "${sample.text.slice(0, 120)}" — "${title}", on the tapped day, is missing.`;
      }
      if (sample.text.includes('Contract other day')) {
        return 'the day list includes an event from a different day — it is listing more than the day that was tapped.';
      }
      if (!/\d:\d\d|\d\s?(am|pm)/i.test(sample.text)) {
        return `the day list reads "${sample.text.slice(0, 120)}" with no start time on any row.`;
      }
      return null;
    },
  },

  {
    id: 'event-calendar-phone-day-list-row-links-in-venue-colour',
    why:
      "SC-931: each row of the tapped day's list is a link to that event's page, edged in its venue's " +
      'colour — the same colour as the dot the visitor tapped, so the list reads as that dot spelled out.',
    emulate: DAYLIST_PHONE,
    serve: DAYLIST_SERVE,
    module: DAYLIST_MODULE,
    click: DAYLIST_TAP,
    selector: '.builder-event-calendar-daylist a.builder-event-calendar-daylist-row',
    read: ['borderLeftColor', 'borderLeftWidth'],
    expect(sample) {
      if (sample.styles.borderLeftColor !== 'rgb(192, 57, 43)') {
        return `the first row's edge is ${sample.styles.borderLeftColor}, not the venue colour ${DAYLIST_VENUE}.`;
      }
      if (parseFloat(sample.styles.borderLeftWidth) < 2) {
        return `the first row's venue edge is ${sample.styles.borderLeftWidth} wide — the colour cannot be seen.`;
      }
      return null;
    },
  },

  {
    id: 'event-calendar-phone-day-list-absent-before-a-tap',
    why:
      'SC-931: the phone grid opens with no day chosen, so there is no list under it — an empty or ' +
      'unasked-for panel under every calendar would push the page down for nothing.',
    emulate: DAYLIST_PHONE,
    serve: DAYLIST_SERVE,
    module: DAYLIST_MODULE,
    selector: '.builder-event-calendar-daylist',
    absent: true,
  },

  {
    id: 'event-calendar-phone-day-list-closes-on-a-second-tap',
    why: 'SC-931: tapping the listed day again closes its list.',
    emulate: DAYLIST_PHONE,
    serve: DAYLIST_SERVE,
    module: DAYLIST_MODULE,
    click: [DAYLIST_TAP, DAYLIST_TAP],
    selector: '.builder-event-calendar-daylist',
    absent: true,
  },

  {
    id: 'event-calendar-day-button-hidden-on-a-desktop',
    why:
      'SC-931: on a desktop each day already shows its events by name, so the tap-to-list button is ' +
      'not drawn — not seen, not in the Tab order, and the desktop grid behaves exactly as before.',
    serve: DAYLIST_SERVE,
    module: DAYLIST_MODULE,
    selector: DAYLIST_TAP,
    read: ['display'],
    hidden: true,
  },

  {
    id: 'event-calendar-weekly-schedule-draws-a-whole-week',
    why:
      "The weekly schedule is Delray's printed Weekly Program Guide as a page (task 86bbzt25j): every " +
      'day of the week down the side, whether or not anything is on it. The date arithmetic is ' +
      'unit-tested in lib/builder-client/event-schedule.ts; what a test cannot see is that seven day ' +
      'rows reach the page stacked in a column. With no database here the week is empty, which is the ' +
      'state a club meets before its programs are entered — a missing day, or days laid out side by ' +
      'side, would be a schedule that reads wrong to every visitor.',
    module: { type: 'event-calendar', settings: { layout: 'week', weekStartsOn: '1', calendarTitle: 'Weekly program guide' } },
    selector: '.builder-event-calendar-week',
    read: ['display', 'flexDirection', 'height'],
    expect(sample) {
      if (sample.styles.display !== 'flex' || sample.styles.flexDirection !== 'column') {
        return `the week renders as ${sample.styles.display} ${sample.styles.flexDirection}, not a column of days — its layout CSS is not reaching the page.`;
      }
      const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
      const missing = days.filter((d) => !sample.text.includes(d));
      if (missing.length) {
        return `the week is missing ${missing.join(', ')} — a program guide must draw every day, even an empty one.`;
      }
      if (!/^\s*Monday/.test(sample.text)) {
        return `the week begins "${sample.text.slice(0, 20)}", not Monday — the Week Starts setting is not reaching the weekly layout.`;
      }
      if (sample.box.height < 7 * 40) {
        return `the week is ${sample.box.height}px tall — seven day rows are collapsing on top of each other.`;
      }
      return null;
    },
  },

  {
    id: 'event-calendar-empty-state-is-designed',
    why:
      'On this page there is no session and no database, so the calendar renders the state a tenant ' +
      'meets before they have added anything. R4: that is a designed state. Every failure mode of a ' +
      'fetch-backed module lands here as a zero-height box indistinguishable from a module that is ' +
      'switched off — and the operator-written empty message is the one piece of copy proving the ' +
      'setting reaches the renderer at all.',
    module: {
      type: 'event-calendar',
      settings: { layout: 'list', emptyMessage: 'Nothing on the calendar yet — do come back.' },
    },
    selector: '.builder-event-calendar-empty',
    read: ['height'],
    expect(sample) {
      if (sample.box.height < 20) {
        return `the empty state is ${sample.box.height}px tall — an empty calendar is rendering as a blank box.`;
      }
      if (!/Nothing on the calendar yet/.test(sample.text)) {
        return `the empty state reads "${sample.text.slice(0, 60)}" — the Empty Message setting is not reaching the renderer.`;
      }
      return null;
    },
  },

  {
    id: 'bug-report-trigger-renders-to-its-settings',
    why:
      'The Bug Report module is a floating button on tenant pages (task 4/5). It is the first module ' +
      'whose visible element is a control rather than content, so nothing else on this page proves ' +
      'that its size, label and block colour reach the stylesheet — a dead setting here renders a ' +
      'default chip and no error, the image-effect failure with a button instead of a picture.',
    module: {
      type: 'bug-report',
      settings: { iconSize: '60', labelText: 'Report a problem', iconBlock: 'true', blockColor: '#c0392b', iconColor: '#ffffff' },
    },
    selector: '.builder-bug-report-trigger',
    read: ['backgroundColor', 'height'],
    expect(sample) {
      if (sample.box.height < 56 || sample.box.height > 72) {
        return `trigger height is ${sample.box.height}px for Icon Size 60 — the size setting is not reaching the button.`;
      }
      if (!/Report a problem/.test(sample.text)) {
        return `trigger text is "${sample.text}" — the label setting is not rendering.`;
      }
      if (sample.styles.backgroundColor !== 'rgb(192, 57, 43)') {
        return `trigger background is ${sample.styles.backgroundColor}, not the block colour #c0392b — the block colour is not reaching the button.`;
      }
      return null;
    },
  },

  ...[
    {
      id: 'bug-report-site-wide-shows-on-a-page-without-the-module',
      why:
        'SC-804: "Every page of the site" must put the icon on pages that have no Bug Report module ' +
        'at all — that is the whole point of the switch. This page holds only a text module, renders ' +
        'as a published page, and is handed the site-wide module the server would send. Exactly one ' +
        'trigger, in the site-wide module\'s block colour, proves the page painted it.',
      module: { type: 'text', text: '<p>A page with no Bug Report module.</p>', settings: {} },
    },
    {
      id: 'bug-report-site-wide-overrides-the-pages-own-module',
      why:
        'SC-804: "site-wide overrides the page". A page that carries its own Bug Report module (here ' +
        'green, bottom-left) must show ONE icon, with the site-wide module\'s settings — never two ' +
        'stacked in a corner, and never the page\'s own colour. The count is the assertion: every ' +
        'other read here sees only the first match, so a second icon would pass them all.',
      module: {
        type: 'bug-report',
        settings: { iconBlock: 'true', blockColor: '#1e8449', corner: 'bottom-left', showOn: 'page' },
      },
    },
  ].map(({ id, why, module }) => ({
    id,
    why,
    module,
    emulate: { liveSite: true },
    siteWideBugReport: {
      moduleId: 'site-wide-module',
      pageId: '1',
      pageSlug: '',
      pageName: 'Home',
      settings: { iconBlock: 'true', blockColor: '#c0392b', iconColor: '#ffffff', iconSize: '50', showOn: 'site' },
    },
    selector: '.builder-bug-report-trigger',
    read: ['backgroundColor'],
    expect(sample) {
      if (sample.matches !== 1) {
        return `the page shows ${sample.matches} bug-report icon(s), not exactly 1 — ` +
          (sample.matches > 1
            ? 'the page\'s own module is not standing down for the site-wide one.'
            : 'the site-wide module is not reaching the page.');
      }
      if (sample.styles.backgroundColor !== 'rgb(192, 57, 43)') {
        return `the icon is ${sample.styles.backgroundColor}, not the site-wide block colour #c0392b — ` +
          'the page is showing its own module instead of the site-wide one.';
      }
      return null;
    },
  })),

  {
    id: 'section-four-column-grid',
    why:
      'The 4/5/6 equal-column row layouts are section-level (an inline grid-template-columns from ' +
      'LAYOUT_SPECS), which the module-only sweep never rendered. Assert the four-column row actually ' +
      'lays out four EQUAL tracks — break the spec and the tracks change, so this catches a regression ' +
      'the "does a module animate" sweep structurally could not.',
    section: { layout: 'four-column', modules: [{ type: 'text', text: '<p>col</p>', settings: {} }] },
    selector: '.builder-preview-section-layout-four-column',
    read: ['gridTemplateColumns'],
    expect(sample) {
      const tracks = String(sample.styles.gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean);
      if (tracks.length !== 4) {
        return `four-column row rendered ${tracks.length} track(s) (${sample.styles.gridTemplateColumns || 'none'}), not 4 — the layout grid is wrong.`;
      }
      const widths = tracks.map((t) => parseFloat(t));
      if (widths.some((w) => !Number.isFinite(w))) {
        return `four-column tracks are not resolved pixel widths (${sample.styles.gridTemplateColumns}) — cannot confirm equal columns.`;
      }
      const spread = Math.max(...widths) - Math.min(...widths);
      if (spread > 2) {
        return `four-column tracks are not equal (widths ${widths.join(', ')}px, spread ${spread.toFixed(1)}px > 2px).`;
      }
      return null;
    },
  },

  {
    id: 'image-effect-actually-animates',
    why:
      'Cruise and Tumbleweed were offered in two image panels from the Normie port onward and ' +
      'NO stylesheet ever defined them. Choosing one set a class nobody styled, so the operator ' +
      'saw a still picture and no error, for months. An E7 audit walked straight past it because ' +
      'the setting DID reach a renderer — the renderer just had nothing to say about it.',
    module: {
      type: 'image',
      settings: {
        ...PICTURE,
        effect: 'tumbleweed',
        effectSpeed: '8',
        effectRotationRate: '30',
        effectFrequency: '4',
        effectBounceHeight: '150',
      },
    },
    selector: 'figure.builder-preview-image',
    expect(sample) {
      const names = sample.animations.map((a) => a.name);
      for (const required of ['sc-effect-travel', 'sc-effect-turn']) {
        if (!names.includes(required)) {
          return `no live \`${required}\` animation on the figure (found: ${names.join(', ') || 'none'}). ` +
            'The class is on the element but the engine is running nothing — a rule is missing.';
        }
      }
      // A running animation is not the same as a moving one: a name can be
      // present and parked. currentTime advancing is the only proof.
      if (!sample.advanced) {
        return `the animations exist but their currentTime did not advance over ${sample.settleMs}ms ` +
          `(${sample.animations.map((a) => `${a.name}@${a.playState}`).join(', ')}) — the picture is standing still.`;
      }
      return null;
    },
  },

  /*
   * IMAGE SHAPE (task 86bctde2b). An Image could only round its corners in
   * pixels, so the Alphire import's organic hero blob arrived a rectangle.
   * Shape is a CSS-only setting, so the only proof it works is a browser:
   * hit-test a corner of the frame and see whether the picture is still there.
   */
  {
    id: 'image-circle-is-clipped-to-a-circle',
    why:
      'Circle is two things at once — a square frame and 50% corners — and either alone is wrong: ' +
      '50% of the landscape contract picture is an oval, and a square frame with square corners is ' +
      'a crop. This measures both: the frame is square, the picture fills its middle, and a point ' +
      'near the corner hits nothing of the picture.',
    module: { type: 'image', settings: { ...PICTURE, imageShape: 'circle' } },
    selector: 'figure.builder-preview-image',
    read: ['border-top-left-radius', 'overflow'],
    probes: {
      middle: { subject: 'figure.builder-preview-image img', against: 'figure.builder-preview-image' },
      corner: {
        subject: 'figure.builder-preview-image img',
        against: 'figure.builder-preview-image',
        at: { x: 0.06, y: 0.06 },
      },
    },
    expect(sample) {
      const { middle, corner } = sample.probes || {};
      if (!middle || !corner) return 'no probe was taken — the contract measured nothing.';
      if (middle.missing) return `the probe could not find \`${middle.missing}\` — the circle picture did not render.`;
      if (middle.overlap <= 0) return 'the picture and its frame do not overlap, so no point inside both could be tested.';
      // Without this the corner test is unfalsifiable: a picture that is not
      // there at all is also "not at the corner".
      if (!middle.onSubject) return `the middle of the frame hit \`${middle.hit}\`, not the picture — the picture is not filling a Circle frame.`;
      const { width, height } = sample.box;
      if (width < 40) return `the frame is ${width}px wide — too small for a corner to be told from the middle.`;
      if (Math.abs(width - height) > 2) return `a Circle frame is ${width}x${height}px — not square, so its 50% corners draw an oval.`;
      if (corner.onSubject) return `a point ${corner.point.x},${corner.point.y} near the frame's corner still hits the picture (\`${corner.hit}\`) — it is not clipped to a circle.`;
      return null;
    },
  },
  {
    id: 'image-default-shape-keeps-its-corners',
    why:
      'The control for the contract above, at the same point: Radius 0 with no Shape (every image ' +
      'saved before shapes existed) must still show the picture in its corner. If this one failed ' +
      'too, the probe would be hitting something other than the picture and the circle contract ' +
      'would be proving nothing.',
    module: { type: 'image', settings: { ...PICTURE, borderRadius: '0' } },
    selector: 'figure.builder-preview-image',
    read: ['border-top-left-radius', 'aspect-ratio'],
    probes: {
      corner: {
        subject: 'figure.builder-preview-image img',
        against: 'figure.builder-preview-image',
        at: { x: 0.06, y: 0.06 },
      },
    },
    expect(sample) {
      const corner = sample.probes?.corner;
      if (!corner) return 'no probe was taken — the contract measured nothing.';
      if (corner.missing) return `the probe could not find \`${corner.missing}\` — the picture did not render.`;
      if (corner.overlap <= 0) return 'the picture and its frame do not overlap, so the corner could not be tested.';
      if (!corner.onSubject) return `the corner of a square-cornered picture hit \`${corner.hit}\`, not the picture — something is clipping images that have no Shape.`;
      const ratio = sample.styles['aspect-ratio'];
      if (ratio && ratio !== 'auto') return `an image with no Shape has aspect-ratio \`${ratio}\` — existing pictures must keep their proportions.`;
      return null;
    },
  },
  {
    id: 'image-custom-shape-carries-elliptical-radii',
    why:
      'Custom is what Site Import writes for alphire.agency\'s hero blob ' +
      '(50% 45% 52% 48% / 48% 52% 48% 52%). The radii string is sanitized on its way into a ' +
      'style; a sanitizer that ate the slash or the percentages would quietly draw ordinary corners.',
    module: {
      type: 'image',
      settings: { ...PICTURE, imageShape: 'custom', imageShapeRadii: '50% 45% 52% 48% / 48% 52% 48% 52%' },
    },
    selector: 'figure.builder-preview-image',
    read: ['border-top-left-radius', 'border-bottom-right-radius'],
    expect(sample) {
      const tl = sample.styles['border-top-left-radius'];
      const br = sample.styles['border-bottom-right-radius'];
      if (tl !== '50% 48%' || br !== '52% 48%') {
        return `the blob's corners computed to top-left \`${tl}\`, bottom-right \`${br}\` — expected \`50% 48%\` and \`52% 48%\`.`;
      }
      return null;
    },
  },

  {
    id: 'still-image-runs-nothing',
    why:
      'The control case, and the reason the contract above means anything. If the harness reported ' +
      '"animating" for every image, a dead effect would still pass. Effect: None must produce NO ' +
      'animation and NO travel corridor.',
    module: { type: 'image', settings: { ...PICTURE, effect: 'none' } },
    selector: 'figure.builder-preview-image',
    expect(sample) {
      if (sample.animations.length) {
        return `a still image is running ${sample.animations.length} animation(s) ` +
          `(${sample.animations.map((a) => a.name).join(', ')}) — Effect: None is not off.`;
      }
      if (sample.page.corridors !== 0) {
        return `a still image built ${sample.page.corridors} travel corridor(s); a module that does not ` +
          'travel must not break out of its column at all.';
      }
      return null;
    },
  },

  // ── The three effects added in this task, asserted BY ANIMATION NAME ──────
  // Not just "something animates": the regenerated base file (_builder-react.css)
  // still carries the OLD normie-* keyframes on these same class names, so if a
  // settings-driven override rule breaks, the effect silently degrades to a
  // fixed-duration normie-* animation that ignores every setting — and the
  // generic effect sweep (any animation running) stays green. Asserting the
  // OVERRIDE's animation name is what catches that degrade. (Break-proof: remove
  // the override's `animation:` line, rebuild CSS, and the matching contract
  // below fails because a normie-* name runs instead.)
  {
    id: 'image-effect-slide-named',
    why: 'Slide must run the OVERRIDE animation (sc-effect-travel), not the base file\'s normie-slide fallback.',
    module: { type: 'image', settings: { ...PICTURE, effect: 'slide', effectSpeed: '8' } },
    selector: 'figure.builder-preview-image',
    expect(sample) {
      const names = sample.animations.map((a) => a.name);
      if (!names.includes('sc-effect-travel')) {
        return `slide is not running \`sc-effect-travel\` (found: ${names.join(', ') || 'none'}). ` +
          'If a normie-* name is here instead, the override broke and slide fell back to a settings-ignoring animation.';
      }
      if (!sample.advanced) return `slide's animation did not advance over ${sample.settleMs}ms — it is parked.`;
      return null;
    },
  },
  {
    id: 'image-effect-axis-rotate-named',
    why: 'Axis-rotate must run sc-effect-turn-y (the override), not normie-axis-rotate (the base fallback).',
    module: { type: 'image', settings: { ...PICTURE, effect: 'axis-rotate', effectRotationRate: '30' } },
    selector: 'figure.builder-preview-image',
    expect(sample) {
      const names = sample.animations.map((a) => a.name);
      if (!names.includes('sc-effect-turn-y')) {
        return `axis-rotate is not running \`sc-effect-turn-y\` (found: ${names.join(', ') || 'none'}). ` +
          'A normie-axis-rotate here means the override broke and Rotation Rate is being ignored.';
      }
      if (!sample.advanced) return `axis-rotate's animation did not advance over ${sample.settleMs}ms — it is parked.`;
      return null;
    },
  },
  {
    id: 'image-effect-flips-named',
    why: 'Flips must run BOTH override animations (sc-effect-turn + sc-effect-hop), not the base fallbacks.',
    module: { type: 'image', settings: { ...PICTURE, effect: 'flips', effectRotationRate: '30', effectBounceHeight: '150' } },
    selector: 'figure.builder-preview-image',
    expect(sample) {
      const names = sample.animations.map((a) => a.name);
      for (const required of ['sc-effect-turn', 'sc-effect-hop']) {
        if (!names.includes(required)) {
          return `flips is not running \`${required}\` (found: ${names.join(', ') || 'none'}). ` +
            'A missing override name means flips degraded to a settings-ignoring fallback.';
        }
      }
      if (!sample.advanced) return `flips' animations did not advance over ${sample.settleMs}ms — parked.`;
      return null;
    },
  },
  {
    id: 'image-effect-parkour-named',
    why:
      'Parkour must run BOTH override animations (sc-effect-travel for the crossing + sc-effect-tumble ' +
      'for the two-axis rotation). The base file still carries `normie-parkour`, a single fixed-duration ' +
      '8s keyframe that ignores Speed, Rotation Rate, Frequency and Bounce Height alike — and it is bound ' +
      'to `.starcaster-effect-parkour`, which is exactly why the emitted class is `-parkour-motion`. If ' +
      'that dodge is ever undone, a normie-parkour name shows up here and this contract fails.',
    module: {
      type: 'image',
      settings: {
        ...PICTURE,
        effect: 'parkour',
        effectSpeed: '8',
        effectRotationRate: '30',
        effectFrequency: '4',
        effectBounceHeight: '150',
      },
    },
    selector: 'figure.builder-preview-image',
    expect(sample) {
      const names = sample.animations.map((a) => a.name);
      for (const required of ['sc-effect-travel', 'sc-effect-tumble']) {
        if (!names.includes(required)) {
          return `parkour is not running \`${required}\` (found: ${names.join(', ') || 'none'}). ` +
            'A normie-parkour name here means the class dodge or the override rule broke, and every ' +
            'setting on the panel is being ignored.';
        }
      }
      if (!sample.advanced) return `parkour's animations did not advance over ${sample.settleMs}ms — parked.`;
      return null;
    },
  },

  {
    id: 'image-never-renders-larger-than-its-file',
    why:
      'The never-upscale cap first shipped as `max-width: min(100%, max-content)`. Intrinsic keywords ' +
      'are not allowed inside min(), so the browser threw the whole declaration away and the computed ' +
      'value was `none` — a cap that looked right in the diff, in review and in the source, and did ' +
      'nothing. Caught only by reading getComputedStyle in a real browser.',
    module: { type: 'image', settings: { ...PICTURE } },
    selector: 'figure.builder-preview-image',
    read: ['maxWidth'],
    expect(sample) {
      if (sample.styles.maxWidth === 'none') {
        return 'the picture frame computes `max-width: none`, so a small file will be blown up and go ' +
          'soft. The cap is being dropped by the browser — read the declaration back rather than ' +
          'trusting how it reads in the source.';
      }
      return null;
    },
  },

  {
    id: 'repeat-once-does-not-stop-the-spin',
    why:
      'Repeat = Once could not be `animation-iteration-count: 1`: the figure runs TWO animations, so a ' +
      'single keyword would stop the spin after one turn and the ball would slide the remaining seven ' +
      'seconds of an eight-second crossing without turning. Each animation is counted separately.',
    module: {
      type: 'image',
      settings: { ...PICTURE, effect: 'tumbleweed', effectSpeed: '8', effectRotationRate: '30', effectRepeat: 'once' },
    },
    selector: 'figure.builder-preview-image',
    read: ['animationIterationCount'],
    expect(sample) {
      const counts = sample.styles.animationIterationCount.split(',').map((s) => s.trim());
      if (counts.length < 2) {
        return `animation-iteration-count is "${counts.join(', ')}" — one value for two animations. ` +
          'Whatever it says applies to the spin as well as the travel, which is the bug.';
      }
      const [travel, turn] = counts;
      if (travel !== '1') return `the crossing should happen once, but its iteration count is "${travel}".`;
      // 30 turns/min is a 2s turn; an 8s crossing fits four of them. If this
      // ever reads 1, the spin has been stopped along with the travel.
      if (Number(turn) < 2) {
        return `the spin is counted "${turn}" — it stops with the crossing instead of turning ` +
          'all the way across. Expected roughly 4 turns for an 8s crossing at 30 turns/min.';
      }
      return null;
    },
  },

  {
    id: 'heading-renders-its-text',
    why:
      'The floor of the whole harness: if a plain module stops rendering, every assertion above passes ' +
      'on nothing. Cheap, and it fails loudly if the preview surface itself breaks.',
    module: { type: 'heading', text: 'Contract Heading', settings: {} },
    selector: '.builder-preview-heading',
    expect(sample) {
      if (!sample.text.includes('Contract Heading')) {
        return `the heading rendered but its text is "${sample.text.slice(0, 40)}" — the content did not arrive.`;
      }
      return null;
    },
  },

  {
    id: 'heading-renders-in-any-google-font',
    why:
      'Task 86bce9wwv: a font slot takes any Google Font ("gf:Open Sans"), not only the ten built-ins. ' +
      'Before it, the normalizer blanked any other name on the way to the page, so the heading quietly ' +
      'fell back to the theme font — an imported site lost its typeface with nothing failing.',
    module: { type: 'heading', text: 'Open Sans heading', settings: { fontFamily: 'gf:Open Sans' } },
    selector: '.builder-preview-heading',
    read: ['fontFamily'],
    expect(sample) {
      return /Open Sans/.test(sample.styles.fontFamily)
        ? null
        : `the heading asked for Google font Open Sans but rendered in ${sample.styles.fontFamily} — the font name was dropped before it reached the page.`;
    },
  },

  {
    id: 'heading-renders-in-a-library-font',
    why:
      'Font Library 3/7, task 86bchyd46: a font slot takes a font from Starcaster\'s own font library ' +
      '("lf:<slug>"), and the page loads that font\'s files. Two halves, and either can fail alone: ' +
      'the name can be dropped before it reaches the page (the Google-font failure, 86bce9wwv), or ' +
      'the name can arrive with no @font-face behind it, so the browser quietly draws the fallback ' +
      'and the page looks almost right. The font read is answered here from a committed file, so ' +
      'this needs no database.',
    module: { type: 'heading', text: 'Library font heading', settings: { fontFamily: 'lf:geist-mono' } },
    serve: [
      {
        url: /\/api\/public\/fonts\?/,
        json: {
          ok: true,
          data: {
            fonts: [{
              slug: 'geist-mono',
              family: 'Geist Mono',
              category: 'monospace',
              styles: [{ weight: 400, style: 'normal', url: '/__render-contract/geist-mono.woff2', format: 'woff2' }],
            }],
          },
        },
      },
      { url: /\/__render-contract\/geist-mono\.woff2$/, file: 'fixtures/render-fixture-geist-mono.woff2', contentType: 'font/woff2' },
    ],
    fontFaces: ['lf-geist-mono'],
    selector: '.builder-preview-heading',
    read: ['fontFamily'],
    expect(sample) {
      if (!/lf-geist-mono/.test(sample.styles.fontFamily)) {
        return `the heading asked for library font lf:geist-mono but rendered in ${sample.styles.fontFamily} — the font key was dropped before it reached the page.`;
      }
      const statuses = sample.fontFaces?.['lf-geist-mono'] || [];
      if (!statuses.length) {
        return 'the heading names lf-geist-mono but the page declared no @font-face for it — the font\'s files were never asked for, so it draws in the fallback.';
      }
      return statuses.includes('loaded')
        ? null
        : `the @font-face for lf-geist-mono was declared but did not load (status: ${statuses.join(', ')}).`;
    },
  },

  {
    id: 'gradient-background-still-runs-at-135-degrees-by-default',
    why:
      'THE SAFETY HALF OF THE ANGLE SETTING, and the one worth measuring. Every gradient in the ' +
      'Builder ran at a hardcoded 135deg — sections, pages, buttons, modules and the overlay screen, ' +
      'all off one line. Making that a setting means every stored background in production is now ' +
      'reading a field it has never carried, and getting the fallback wrong repaints live tenant ' +
      'sites at a different angle with nothing failing and nobody told.',
    section: {
      layout: 'single',
      background: { mode: 'gradient', color: '#ff0000', color2: '#0000ff' },
      modules: [{ type: 'heading', text: 'Gradient at the default angle', settings: {} }],
    },
    selector: '.builder-preview-section-layout-single',
    read: ['backgroundImage'],
    expect(sample) {
      if (!/\b135deg\b/.test(sample.styles.backgroundImage || '')) {
        return `a gradient with no saved angle painted \`${sample.styles.backgroundImage || 'nothing'}\` — ` +
          'it is not 135deg, so every existing page with a gradient has just changed direction.';
      }
      return null;
    },
  },

  {
    id: 'gradient-background-honours-a-saved-angle',
    why:
      'The feature half. A setting that reaches the type, the normalizer and the panel and then does ' +
      'not reach the CSS is the failure this repo keeps meeting — a class name is not a rendering ' +
      '(docs/IMAGE_EFFECTS.md), and two image effects shipped for months that way. This is the only ' +
      'assertion here that reads what the browser actually painted.',
    section: {
      layout: 'single',
      background: { mode: 'gradient', color: '#ff0000', color2: '#0000ff', gradientAngle: 90 },
      modules: [{ type: 'heading', text: 'Gradient at 90 degrees', settings: {} }],
    },
    selector: '.builder-preview-section-layout-single',
    read: ['backgroundImage'],
    expect(sample) {
      const painted = sample.styles.backgroundImage || '';
      if (/\b135deg\b/.test(painted)) {
        return 'a gradient saved at 90deg still painted 135deg — the angle reaches the panel and the ' +
          'stored settings but never the CSS, which is a control that looks like it works.';
      }
      if (!/\b90deg\b/.test(painted)) {
        return `a gradient saved at 90deg painted \`${painted || 'nothing'}\` — neither the saved angle ` +
          'nor the default, so the value is being mangled on the way through.';
      }
      return null;
    },
  },

  {
    id: 'layered-gradient-background-paints-every-layer',
    why:
      'Task 86bctde1m. Alphire\'s hero is two soft radial glows over a three-stop linear wash, and ' +
      'the importer used to drop all three, so the section arrived plain. Layers are one CSS ' +
      'declaration, which makes the browser the only judge worth asking: ONE malformed layer — a ' +
      'circle given a percentage size, a stop with no colour — voids the whole `background-image` ' +
      'and the section paints nothing, with every unit test still green because they compare strings ' +
      'this function built. Reading the COMPUTED value back proves the browser accepted every layer.',
    section: {
      layout: 'single',
      background: {
        mode: 'gradient',
        color: '#020307',
        color2: '#03111e',
        gradientLayers: [
          { kind: 'radial', shape: 'circle', x: 80, y: 18, stops: [
            { color: '#00e5ff', alpha: 16, position: 0 }, { color: '#000000', alpha: 0, position: 42 } ] },
          { kind: 'radial', shape: 'ellipse', size: '60% 50%', x: 50, y: 100, stops: [
            { color: '#7c4dff', alpha: 12, position: 0 }, { color: '#000000', alpha: 0, position: 60 } ] },
          { kind: 'linear', angle: 110, stops: [
            { color: '#020307', alpha: 100, position: 0 },
            { color: '#030a13', alpha: 100, position: 46 },
            { color: '#03111e', alpha: 100, position: 100 } ] },
        ],
      },
      modules: [{ type: 'heading', text: 'Layered gradient', settings: {} }],
    },
    selector: '.builder-preview-section-layout-single',
    read: ['backgroundImage'],
    expect(sample) {
      const painted = sample.styles.backgroundImage || '';
      const radials = (painted.match(/radial-gradient\(/g) || []).length;
      const linears = (painted.match(/linear-gradient\(/g) || []).length;
      if (radials !== 2 || linears !== 1) {
        return `a three-layer background painted \`${painted || 'nothing'}\` — ${radials} radial and ` +
          `${linears} linear layer(s), not 2 and 1. The layers are being dropped or the browser refused ` +
          'the declaration.';
      }
      if (!/^radial-gradient\(circle at 80% 18%/.test(painted)) {
        return `the top layer is not the cyan glow at 80% 18%: \`${painted.slice(0, 80)}\` — the order ` +
          'is wrong, and the glow would be painted underneath the dark wash where nobody can see it.';
      }
      if (!/rgba\(0, 229, 255, 0\.16\)/.test(painted)) {
        return 'the cyan glow lost its see-through colour — a 16% glow painted solid is a cyan block.';
      }
      if (!/linear-gradient\(110deg, rgb\(2, 3, 7\) 0%, rgb\(3, 10, 19\) 46%, rgb\(3, 17, 30\) 100%\)/.test(painted)) {
        return `the dark wash did not keep its 110deg angle and middle stop: \`${painted}\``;
      }
      return null;
    },
  },

  {
    id: 'video-background-renders-a-real-video',
    why:
      'Video is the one background mode that is not CSS. Every other mode is a property on the ' +
      'section; this one is an ELEMENT behind the section, and `getBuilderBackgroundStyle` returns ' +
      'the poster for it deliberately. So a video background that quietly renders nothing looks ' +
      'exactly like one working correctly with a slow clip — a still picture and no error at all.',
    section: { ...VIDEO_SECTION },
    selector: 'video[data-builder-video-background="section"]',
    read: ['objectFit', 'position', 'zIndex'],
    expect(sample) {
      if (sample.styles.objectFit !== 'cover') {
        return `the video background is \`object-fit: ${sample.styles.objectFit || 'none'}\`, not cover — ` +
          'it would letterbox or stretch instead of filling the row.';
      }
      if (sample.styles.position !== 'absolute') {
        return `the video background is \`position: ${sample.styles.position}\` — it is in the row's flow ` +
          'rather than behind it, so it would push the content down the page.';
      }
      return null;
    },
  },

  {
    id: 'video-background-is-clipped-without-clipping-the-row',
    why:
      'A blurred video is scaled up so its soft rim falls outside the row, and a parallaxing image ' +
      'layer is taller than the row by the whole travel distance, so both have to be contained or ' +
      'they spill onto the rows above and below. The row carried that containment itself until ' +
      '2026-09-14 — and clipped everything else inside it in the same stroke, which is the row half ' +
      'of 86bbwmp2y: a navigation dropdown in a video row was cut off at the row\'s edge. Two ' +
      'readings in one contract on purpose, because each alone passes on the other\'s bug: a row ' +
      'left `overflow: visible` with no clip box leaks the footage, and a row clipped by itself ' +
      'holds the footage while cutting the menu.',
    section: { ...VIDEO_SECTION },
    selector: '[data-builder-background-clip="section"]',
    read: ['overflow', 'position'],
    expect(sample) {
      if (sample.styles.overflow !== 'hidden') {
        return `the row's clip box is \`overflow: ${sample.styles.overflow || 'visible'}\` — a blurred ` +
          'or drifting layer inside it is free to spill over the rows above and below.';
      }
      if (sample.styles.position !== 'absolute') {
        return `the clip box is \`position: ${sample.styles.position}\`, not absolute — it is in the ` +
          "row's flow rather than laid over it, so it no longer matches the row's bounds.";
      }
      return null;
    },
  },

  {
    id: 'video-background-leaves-the-row-itself-uncontained',
    why:
      'The other half of the pair above, and the row half of 86bbwmp2y. `overflow: hidden` on the ' +
      'ROW cannot tell footage escaping from a dropdown menu that is supposed to escape, so it cut ' +
      'both. This is the reading that fails if the containment ever moves back onto the row — which ' +
      'would look completely correct in every other video contract here.',
    section: { ...VIDEO_SECTION },
    selector: '.builder-preview-section-layered',
    read: ['overflow', 'position'],
    expect(sample) {
      if (sample.styles.overflow === 'hidden') {
        return 'the row carrying the video is `overflow: hidden` — anything inside it that is meant ' +
          'to reach out of the row, a navigation dropdown above all, is cut off at its edge.';
      }
      if (sample.styles.position === 'static') {
        return 'the row is `position: static`, so the clip box and the layer inside it size ' +
          'themselves against the page rather than against the row.';
      }
      return null;
    },
  },

  {
    id: 'video-background-sits-behind-the-content',
    why:
      'The columns are grid children and the video is absolutely positioned, so without a stacking ' +
      'context of their own the columns paint UNDERNEATH the footage. The row then reads as having ' +
      'gone blank, which looks like the text being lost rather than a z-index being wrong.',
    section: { ...VIDEO_SECTION },
    selector: '.builder-preview-section-layered > .builder-preview-column',
    read: ['position', 'zIndex'],
    expect(sample) {
      if (sample.styles.position === 'static') {
        return 'the column is `position: static`, so its z-index does nothing and the video paints over the text.';
      }
      const zIndex = Number(sample.styles.zIndex);
      if (!Number.isFinite(zIndex) || zIndex < 2) {
        return `the column sits at z-index ${sample.styles.zIndex || 'auto'}, which is not above the video (0) ` +
          'and the tint screen (1) — the row\'s own content would be hidden behind its background.';
      }
      return null;
    },
  },

  /*
   * ── THE CELL'S OWN VIDEO ──────────────────────────────────────────────
   *
   * The same shared layer as the row's, mounted on a smaller surface, so
   * these deliberately mirror the row contracts above rather than inventing
   * new questions. What is genuinely new is the CLIPPING one: a row's layer
   * has nothing beside it to spill onto, and a cell's has the next column.
   */
  {
    id: 'cell-video-background-renders-a-real-video',
    why:
      'Video is the one background mode that is not an element-free CSS property, and the cell ' +
      'paints the POSTER as its own background either way. So a cell whose layer never mounts looks ' +
      'exactly like one working correctly with a slow clip — a still picture, no error, nothing to ' +
      'see. This is the contract that tells those two apart.',
    section: { ...CELL_VIDEO_SECTION },
    selector: 'video[data-builder-video-background="cell"]',
    read: ['objectFit', 'position'],
    expect(sample) {
      if (sample.styles.objectFit !== 'cover') {
        return `the cell video is \`object-fit: ${sample.styles.objectFit || 'none'}\`, not cover — ` +
          'it would letterbox or stretch instead of filling the cell.';
      }
      if (sample.styles.position !== 'absolute') {
        return `the cell video is \`position: ${sample.styles.position}\` — it is in the cell's flow ` +
          'rather than behind it, so it would push the column\'s content down.';
      }
      return null;
    },
  },

  {
    id: 'cell-video-background-is-clipped-to-its-own-cell',
    why:
      'THE reason this is a per-cell feature and not a per-row one. The layer is scaled to cover, so ' +
      'left uncontained the footage spills sideways over the column beside it — one cell\'s ' +
      'background silently painting over its neighbour\'s words. It is invisible to every other ' +
      'check here: the video renders, the poster is right, the z-index is right, and the row still ' +
      'looks like a row. ' +
      'The containment moved on 2026-09-14 (86bbwmp2y): it used to be `overflow: hidden` on the ' +
      'COLUMN, which clipped everything else in the column too — a navigation dropdown was cut off ' +
      'at the column edge and read as a menu that would not open. So it is now a clip box around ' +
      'the layer alone, and this contract follows it there rather than being deleted with it.',
    section: { ...CELL_VIDEO_SECTION },
    selector: '[data-builder-background-clip="cell"]',
    read: ['overflow', 'position'],
    expect(sample) {
      if (sample.styles.overflow !== 'hidden') {
        return `the cell's clip box is \`overflow: ${sample.styles.overflow || 'visible'}\` — the ` +
          'footage inside it is free to bleed across the gap into the next column.';
      }
      if (sample.styles.position !== 'absolute') {
        return `the clip box is \`position: ${sample.styles.position}\`, not absolute — it is in the ` +
          "column's flow rather than laid over it, so it pushes the operator's content down and no " +
          'longer matches the cell\'s bounds.';
      }
      return null;
    },
  },

  {
    id: 'cell-video-background-leaves-the-cell-itself-uncontained',
    why:
      'THE BUG THIS PAIR WAS SPLIT FOR (86bbwmp2y). Containing the footage by clipping the CELL ' +
      'contains everything else in the cell as well, and `overflow: hidden` cannot tell footage ' +
      'escaping from a navigation dropdown that is SUPPOSED to escape. To a visitor the menu reads ' +
      'as one that will not open: they tap it and nothing appears. The contract above proves the ' +
      'footage is still held; this one proves it is held by the box and not by the column.',
    section: { ...CELL_VIDEO_SECTION },
    selector: '.builder-preview-column-layered',
    read: ['overflow', 'position'],
    expect(sample) {
      if (sample.styles.overflow === 'hidden') {
        return 'the cell carrying the video is `overflow: hidden` — the containment is back on the ' +
          'column, so a dropdown menu, a floating image or any other thing meant to reach out of ' +
          'that column is cut off at its edge.';
      }
      if (sample.styles.position === 'static') {
        return 'the cell is `position: static`, so the clip box and the video inside it escape the ' +
          'column entirely and size themselves against the row (or the page) instead.';
      }
      return null;
    },
  },

  {
    id: 'cell-video-background-lets-overhanging-decor-out-of-the-cell',
    why:
      'THE CONTRACT NO STYLE READING COULD HAVE REPLACED, and the one that actually reproduces ' +
      '86bbwmp2y. `overflow: hidden` on an ancestor does not change a descendant\'s rect at all — ' +
      'the clipped element still measures exactly where it always was — so every box reading in ' +
      'this scene is identical whether the dropdown is visible or cut in half. What changes is ' +
      'whether the browser can HIT it out there. So this hangs a floating image out of a ' +
      'video-backed cell and asks what is on top where it crosses into the next column: the image ' +
      'when the containment sits on the layer, the next column when it sits on the cell. ' +
      'A floating image rather than a navigation dropdown because it overhangs on load with no ' +
      'interaction — the clipping is identical, and a scene that needs a hover is a scene that can ' +
      'quietly stop opening.',
    section: {
      layout: 'two-column',
      cellBackgrounds: {
        left: {
          mode: 'video',
          videoUrl: '/images/render-fixture-background.mp4',
          posterUrl: '/images/render-fixture-background-poster.jpg',
          videoSpeed: 1,
          videoLoop: true,
        },
        // Something solid for the probe to hit when the decor loses, so the
        // failure is visible to a person in a screenshot and not only here.
        right: { mode: 'color', color: '#cc0000' },
      },
      modules: [
        // `horizontalOffset: 200` is what carries the image across the gutter
        // at this harness's viewport; `trigger: on-load` keeps it out of the
        // inline-z-index path. Both match the overlay contract this is modelled
        // on, so the two scenes stay comparable.
        {
          type: 'floating-image',
          column: 'left',
          settings: { ...PICTURE, size: '60', trigger: 'on-load', horizontalOffset: '200' },
        },
        { type: 'text', column: 'left', text: '<p>Readable</p>', settings: {} },
        { type: 'text', column: 'right', text: '<p>Untouched</p>', settings: {} },
      ],
    },
    selector: '.builder-preview-column-layered',
    read: ['overflow'],
    probes: {
      overhang: {
        subject: '.builder-preview-module-overlay-flow .builder-preview-image-shell',
        against: '.builder-preview-column:not(.builder-preview-column-layered)',
      },
    },
    expect(sample) {
      const probe = sample.probes?.overhang;
      if (!probe) {
        return 'no probe was taken — the contract measured nothing, which cannot verify anything.';
      }
      if (probe.missing) {
        return `the probe could not find \`${probe.missing}\` on the page, so the elements this ` +
          'contract compares were never both rendered, and it can no longer fail for the right reason.';
      }
      /*
       * THE UNFALSIFIABILITY GUARD, first rather than last. Clipping does not
       * move the image's rect, so the overlap is positive in BOTH the working
       * and the broken scene — but if the image ever stops crossing the gutter
       * at all, the probe point lands where neither element is and a green run
       * here would mean nothing.
       */
      if (!(probe.overlap > 0)) {
        return 'the floating image does not overhang into the next column at all in this scene ' +
          `(image ${probe.subjectBox.left}-${probe.subjectBox.right}, next column starts at ` +
          `${probe.againstBox.left}), so there is no overlap to probe. Push \`horizontalOffset\` ` +
          'until it crosses the gutter again — a scene that does not overlap passes forever while ' +
          'testing nothing.';
      }
      if (!probe.onSubject) {
        return `where the floating image hangs out of the video cell, the browser reports \`` +
          `${probe.hit}\` on top at ${probe.point.x},${probe.point.y} rather than the image — the ` +
          'part of it outside the column is not there to be hit. That is the cell clipping its own ' +
          'contents to contain the footage, which is 86bbwmp2y: on a real page the same clip takes ' +
          "the bottom off a navigation module's dropdown and a visitor reads the menu as broken.";
      }
      return null;
    },
  },

  {
    id: 'cell-video-background-stays-behind-the-words',
    why:
      'The video is absolutely positioned inside the cell and the modules are ordinary in-flow ' +
      'siblings, so without the content rung the footage paints OVER the operator\'s text. That is ' +
      'the one outcome a background must never produce, and it is the same failure the cell tint ' +
      'screen already guards — this one arrives through a different element.',
    section: { ...CELL_VIDEO_SECTION },
    selector: '.builder-preview-column-layered > .builder-preview-module',
    read: ['position', 'zIndex'],
    expect(sample) {
      if (sample.styles.position === 'static') {
        return 'the module is `position: static`, so its z-index does nothing and the video paints over it.';
      }
      const zIndex = Number(sample.styles.zIndex);
      if (!Number.isFinite(zIndex) || zIndex < 1) {
        return `the module sits at z-index ${sample.styles.zIndex || 'auto'}, which is not above the cell ` +
          'video layer (0) — the words in that column would be behind the footage.';
      }
      return null;
    },
  },

  {
    id: 'cell-video-background-leaves-the-next-column-without-a-video',
    why:
      'The control for every contract above, and they need one badly: a cell background that mounted ' +
      'its layer for EVERY column would satisfy all of them and still be flatly wrong — the operator ' +
      'asked ONE column for footage, not the row. The neighbour was given no background at all, so a ' +
      'video inside it can only have come from the mount condition being blind to which cell it is on.',
    section: { ...CELL_VIDEO_SECTION },
    selector:
      '.builder-preview-column + .builder-preview-column video[data-builder-video-background="cell"]',
    absent: true,
  },

  {
    id: 'cell-video-background-clip-box-takes-no-clicks-and-stays-at-rung-zero',
    why:
      'THE TWO PROPERTIES THE CLIP BOX TOOK OVER FROM THE LAYER, and nothing else here holds them. ' +
      'Until 86bbwmp2y the video was a direct child of the cell and `.builder-preview-video-background` ' +
      'gave it `pointer-events: none` and `z-index: 0`. The box is now the element the cell\'s siblings ' +
      'actually see, and it gets both from `builderBackgroundClipStyle()` inline instead — so a rung ' +
      'or a hit-test that used to be the stylesheet\'s business is now a function\'s. ' +
      'Both fail silently and expensively. Lose `pointer-events: none` and this full-size element ' +
      'laid over the column swallows every click in it — the operator\'s links and buttons stop ' +
      'working in any column with a video behind it, while the page still looks perfect. Move the ' +
      'rung off 0 and the box paints OVER the modules: `cell-video-background-stays-behind-the-words` ' +
      'only checks that a module is at 1 or more, so a box at 2 passes that contract with the footage ' +
      'covering the text. ' +
      'This contract replaces `cell-video-background-does-not-clip-a-cell-that-has-no-video`, which ' +
      'read `overflow` on the neighbouring column: that PR deleted the only code that could ever set ' +
      'it, so nothing in its scene could make it fail, and its own reason described a conditional ' +
      'mount that no longer exists. The half worth keeping — the cell is not clipped — is asserted ' +
      'directly by `cell-video-background-leaves-the-cell-itself-uncontained`, on the cell that ' +
      'actually carries the video rather than on its neighbour. ' +
      'It reads computed style rather than probing, and that is forced rather than lazy: ' +
      '`elementFromPoint` skips anything with `pointer-events: none`, so a probe can never see this ' +
      'box at all while the property is correct. One contract covers the row\'s box too — both ' +
      'surfaces spread the SAME function, so there is one set of values to be wrong.',
    section: { ...CELL_VIDEO_SECTION },
    selector: '[data-builder-background-clip="cell"]',
    read: ['pointerEvents', 'zIndex'],
    expect(sample) {
      if (sample.styles.pointerEvents !== 'none') {
        return `the clip box is \`pointer-events: ${sample.styles.pointerEvents}\`, not \`none\` — it is a ` +
          'full-size element laid over the whole column, so it takes every click meant for the links, ' +
          'buttons and modules inside that column and the page reads as dead while looking correct.';
      }
      const zIndex = Number(sample.styles.zIndex);
      if (!Number.isFinite(zIndex)) {
        return `the clip box sits at z-index \`${sample.styles.zIndex || 'auto'}\` rather than an explicit ` +
          '0 — with no rung of its own it stacks in document order against the cell\'s tint screen and ' +
          "the cell's modules, both of which were measured against the box being at 0.";
      }
      if (zIndex !== 0) {
        return `the clip box sits at z-index ${zIndex}, not 0 — the modules in that cell are only lifted to ` +
          '1, so the footage inside this box now paints over the operator\'s words. ' +
          '`cell-video-background-stays-behind-the-words` cannot catch this: it checks the module is at ' +
          '1 or more and never reads the box.';
      }
      return null;
    },
  },

  /*
   * ── A LAYER THAT RENDERS NOTHING MUST ADD NOTHING ─────────────────────
   *
   * The clip box was mounted by the row and the cell at first, from the
   * SETTINGS. The layer itself renders nothing at phone width and nothing
   * under reduce motion, so a phone visitor got an EMPTY box as the row's
   * first child — and the row is a grid whose mobile reverse-stack rules count
   * children: `:nth-child(1..6)`, stopping at six. One extra child pushed the
   * sixth column out of the last rule, it fell back to `order: 0`, and the
   * columns came out 5,4,3,6,2,1 on a live page with nothing to see wrong
   * (86bbwmp2y, review round 2).
   *
   * Every contract above this sweeps at 1440px, where the video always mounts,
   * so not one of them could see the state where the box was empty. These
   * three ask at the two widths and settings where the layer bows out.
   */
  {
    id: 'video-background-puts-the-columns-in-order-on-a-phone',
    why:
      'THE VISIBLE HALF OF THE REGRESSION, measured as a visitor would meet it rather than as an ' +
      'element count. A six-column row set to Reverse stack must come out 6,5,4,3,2,1 on a phone, ' +
      'and the rules that do that are `:nth-child(1..6)` — they stop at six, so ANY extra child in ' +
      'the row silently drops the last column to `order: 0` and shows it fourth. The empty clip box ' +
      'did exactly that. This reads the order the browser actually resolved on the last column, so ' +
      'it fails for any cause — a second layer, a stray marker, a wrapper somebody adds next year — ' +
      'rather than only for the one that happened.',
    section: {
      layout: 'six-column',
      mobileLayout: 'reverse-stack',
      background: { ...VIDEO_SECTION.background },
      modules: [
        { type: 'heading', text: 'One', settings: {}, column: 'left' },
        { type: 'heading', text: 'Two', settings: {}, column: 'center' },
        { type: 'heading', text: 'Three', settings: {}, column: 'right' },
        { type: 'heading', text: 'Four', settings: {}, column: 'col4' },
        { type: 'heading', text: 'Five', settings: {}, column: 'col5' },
        { type: 'heading', text: 'Six', settings: {}, column: 'col6' },
      ],
    },
    selector: '.builder-preview-section-layered > .builder-preview-column:last-child',
    read: ['order'],
    emulate: { viewport: { width: 420, height: 900 } },
    expect(sample) {
      const order = Number(sample.styles.order);
      if (order === 0) {
        return 'the last column of a six-column Reverse stack row resolved `order: 0`, which is the ' +
          'initial value and not any of the six rules — so the row has an extra child and every ' +
          'column is one rule out of step. The sixth column is shown FOURTH. This is what an empty ' +
          'clip box did on a phone; whatever added a child here, it reaches visitors.';
      }
      if (order !== -2) {
        return `the last column of a six-column Reverse stack row resolved \`order: ${sample.styles.order}\`, ` +
          'not -2 — the reverse-stack rules are not landing on the columns they were written for.';
      }
      return null;
    },
  },

  {
    id: 'video-background-mounts-no-clip-box-on-a-phone',
    why:
      'The mechanism behind the contract above, asked directly so a failure says WHICH extra child. ' +
      'A row video does not play on a phone (the megabytes are somebody else\'s cell data) and the ' +
      'layer returns null — so the clip box must not go up either. A box around nothing is still a ' +
      'child, and the row counts its children.',
    section: { ...VIDEO_SECTION },
    selector: '[data-builder-background-clip="section"]',
    emulate: { viewport: { width: 420, height: 900 } },
    absent: true,
  },

  {
    id: 'video-background-mounts-no-clip-box-under-reduce-motion',
    why:
      'The same rule at the other place the layer bows out. A visitor who asked for reduced motion ' +
      'gets the poster and no <video> at all, so an empty clip box would be an extra child in their ' +
      'row and nobody else\'s — a layout that differs by an accessibility setting, which is the ' +
      'hardest kind of bug to be told about.',
    section: { ...VIDEO_SECTION },
    selector: '[data-builder-background-clip="section"]',
    emulate: { reducedMotion: 'reduce' },
    absent: true,
  },

  {
    id: 'cell-video-background-mounts-no-clip-box-on-a-phone',
    why:
      'The cell half. A column\'s children are read too — `_builder-react.css` keys a rule off ' +
      '`> .builder-preview-module:nth-child(2)` to mean "this column has a second module" — so an ' +
      'empty box in front of a single module satisfies a rule written about two. That one is scoped ' +
      'to an embed and harms nothing today, which makes it evidence rather than a bug: the shift ' +
      'has more than one reader, and the way to be safe is to add no element at all.',
    section: { ...CELL_VIDEO_SECTION },
    selector: '[data-builder-background-clip="cell"]',
    emulate: { viewport: { width: 420, height: 900 } },
    absent: true,
  },

  {
    id: 'row-overlay-screen-only-leaves-the-row-uncontained',
    why:
      'A row carrying ONLY a tint screen — no video, no parallax — used to be clipped by the same ' +
      '`overflow: hidden` the video rows had, and 86bbwmp2y removed it from both. Nothing took over ' +
      'for the tint row and nothing needs to: `.builder-preview-row-overlay-screen` is `inset: 0` ' +
      'with `border-radius: inherit`, so it is already exactly the row\'s shape and has nothing to ' +
      'overflow with. Letting the row\'s CONTENT out is the fix rather than a side effect — a ' +
      'dropdown in a tinted row was cut off for the same reason it was in a video one. This is the ' +
      'contract that was missing when that behaviour changed, so it changed silently (review round 2).',
    section: {
      layout: 'two-column',
      overlayScreen: { background: { mode: 'color', color: '#101820' }, opacity: 50 },
      modules: [
        { type: 'heading', text: 'Text under a tint', settings: {}, column: 'left' },
        { type: 'heading', text: 'Plain neighbour', settings: {}, column: 'right' },
      ],
    },
    selector: '.builder-preview-section-layered',
    read: ['overflow', 'position'],
    expect(sample) {
      if (sample.styles.overflow === 'hidden') {
        return 'a row carrying only a tint screen is `overflow: hidden` — a navigation dropdown in ' +
          'it is cut off at the row\'s edge, which is 86bbwmp2y arriving through the overlay ' +
          'setting instead of through a video.';
      }
      if (sample.styles.position === 'static') {
        return 'the row is `position: static`, so its tint screen sizes itself against the page ' +
          'rather than against the row and the tint lands over the whole document.';
      }
      return null;
    },
  },

  /*
   * An overlay band starts SQUARE. Every section carries a default corner from
   * the generated sheet; the screen inherits its section's shape, so the
   * corner nobody set was painted on starcaster.pro's footer band (operator,
   * 2026-10-30, 86bcvqemm). Desktop and phone, because the phone corner comes
   * from a different generated rule — plus the radius the operator DID set,
   * so "square" cannot be bought by ignoring his setting.
   */
  ...[
    { id: 'row-overlay-screen-starts-square', emulate: undefined },
    { id: 'row-overlay-screen-starts-square-on-a-phone', emulate: { viewport: { width: 420, height: 900 } } },
  ].map(({ id, emulate }) => ({
    id,
    why:
      'A section with an overlay showed rounded corners nobody set: the section\'s default corner ' +
      'is invisible until the overlay screen inherits it and paints it (86bcvqemm).',
    section: {
      layout: 'single',
      overlayScreen: { background: { mode: 'color', color: '#1d4ed8' }, opacity: 60 },
      modules: [{ type: 'heading', text: 'Footer band', settings: {}, column: 'left' }],
    },
    selector: '.builder-preview-row-overlay-screen',
    ...(emulate ? { emulate } : {}),
    read: ['borderTopLeftRadius', 'borderBottomRightRadius'],
    expect(sample) {
      const { borderTopLeftRadius: tl, borderBottomRightRadius: br } = sample.styles;
      if (tl !== '0px' || br !== '0px') {
        return `the overlay screen has rounded corners (${tl} / ${br}) the operator never set — the ` +
          'section\'s default corner is reaching it again.';
      }
      return null;
    },
  })),

  /*
   * THE SECTION SHAPE LAYER (task SC-859) — a curve, wave or slant painted as
   * an SVG background over the section's own. No computed style says where an
   * SVG's fill landed, so these read the PIXELS: on a dark band, a white curve
   * chosen for the LEFT must be white near the left edge and leave the band
   * dark near the right — and the same curve on the RIGHT the other way
   * round, so "it painted somewhere" cannot pass for "it painted where it was
   * put". Plus the absence: a section without a shape mounts no layer.
   */
  ...[
    { id: 'section-shape-curve-paints-on-the-left', side: 'left', white: 0.06, dark: 0.94 },
    { id: 'section-shape-curve-paints-on-the-right', side: 'right', white: 0.94, dark: 0.06 },
  ].map(({ id, side, white, dark }) => ({
    id,
    why:
      'Bayside\'s Contact Us band has a white curve over its photo so the address sits on white; a ' +
      'section had nowhere to hold one, so the import dropped it (SC-859). The shape is an SVG ' +
      'background, so only its pixels prove it rendered, and on the side chosen.',
    section: {
      layout: 'single',
      background: { mode: 'color', color: '#101820' },
      shapeLayer: { shape: 'curve', side, color: '#ffffff', opacity: 100 },
      modules: [{ type: 'heading', text: 'Contact Us', settings: {}, column: 'left' }],
    },
    selector: '.builder-preview-section-layered',
    read: ['position'],
    pixelsInside: { points: [[white, 0.85], [dark, 0.85]], size: 8 },
    expect(sample) {
      const px = sample.pixelsInside;
      if (!px || !px[0] || !px[1]) {
        return 'the pixels inside the section could not be read (off-screen, or the screenshot failed) — nothing was measured.';
      }
      const [onShape, offShape] = px;
      const sum = (c) => c.r + c.g + c.b;
      if (sum(offShape) > 120) {
        return `the band away from the shape reads rgb(${offShape.r}, ${offShape.g}, ${offShape.b}), not the dark ` +
          'background — either the shape covers the wrong side or the scene is wrong.';
      }
      if (sum(onShape) < 700) {
        return `near the ${side} edge the band reads rgb(${onShape.r}, ${onShape.g}, ${onShape.b}), not the white ` +
          `shape — the ${side} curve did not paint there.`;
      }
      return null;
    },
  })),

  {
    id: 'section-without-a-shape-mounts-no-shape-layer',
    why:
      'A row with no shape must render exactly as it did before shapes existed: no extra element ' +
      '(the phone reverse-stack rules count a row\'s children). Paired with the two contracts above, ' +
      'so it cannot pass because shapes never render at all (SC-859).',
    section: {
      layout: 'single',
      background: { mode: 'color', color: '#101820' },
      modules: [{ type: 'heading', text: 'No shape', settings: {}, column: 'left' }],
    },
    selector: '.builder-preview-row-shape-layer',
    absent: true,
  },

  {
    id: 'row-overlay-screen-keeps-a-radius-the-operator-set',
    why:
      'The square default must not cost the operator his own setting: a section given a border and ' +
      'a corner radius keeps that radius, overlay and all (86bcvqemm).',
    section: {
      layout: 'single',
      rowBorderWidth: '2',
      rowBorderStyle: 'solid',
      rowBorderColor: '#ffffff',
      rowBorderRadius: '12',
      overlayScreen: { background: { mode: 'color', color: '#1d4ed8' }, opacity: 60 },
      modules: [{ type: 'heading', text: 'Rounded on purpose', settings: {}, column: 'left' }],
    },
    selector: '.builder-preview-row-overlay-screen',
    read: ['borderTopLeftRadius'],
    expect(sample) {
      if (sample.styles.borderTopLeftRadius !== '12px') {
        return `a section set to a 12px corner rendered its overlay at ${sample.styles.borderTopLeftRadius} — ` +
          'the square default is overriding the operator\'s own setting.';
      }
      return null;
    },
  },

  {
    id: 'cell-video-background-lets-a-dropdown-menu-out-of-the-cell',
    why:
      'THE SCENE 86bbwmp2y WAS REPORTED AS, measured rather than reasoned about. A navigation ' +
      "module's dropdown is supposed to hang below its column; with a video behind that column it " +
      'was cut off at the column edge, and what a visitor saw was a menu that would not open — they ' +
      'tap it and a few pixels of white appear. Measured by hand in a browser before the fix: the ' +
      'menu ran from y=89 to y=255 and the cell ended at y=98, so all three items were inside the ' +
      'clip. THE RECT NEVER MOVED — clipping does not change a clipped element\'s geometry — which ' +
      'is why this asks what the browser reports on top over the section below rather than reading ' +
      'a box or a style. The sibling contract on floating decor covers the same mechanism without a ' +
      'hover; this one covers the module the operator actually reported.',
    section: {
      layout: 'two-column',
      // A section below for the menu to hang over, and the thing the probe
      // compares against. Without it the overhang has nothing underneath it and
      // there is no intersection to ask about.
      spacers: 1,
      cellBackgrounds: {
        left: {
          mode: 'video',
          videoUrl: '/images/render-fixture-background.mp4',
          posterUrl: '/images/render-fixture-background-poster.jpg',
          videoSpeed: 1,
          videoLoop: true,
        },
      },
      modules: [
        {
          type: 'navigation',
          column: 'left',
          settings: {
            navItems: JSON.stringify([
              { id: 'play', label: 'Programs', href: '/programs' },
              { id: 'p1', label: 'Junior tennis', href: '/junior', parentId: 'play' },
              { id: 'p2', label: 'Adult clinics', href: '/adult', parentId: 'play' },
              { id: 'p3', label: 'Private lessons', href: '/private', parentId: 'play' },
            ]),
          },
        },
        { type: 'text', column: 'right', text: '<p>Next column</p>', settings: {} },
      ],
    },
    hover: '.site-nav-dropdown > .site-nav-dropdown-trigger',
    selector: '.site-nav-dropdown-menu',
    read: ['overflow'],
    probes: {
      overhang: {
        subject: '.site-nav-dropdown-menu',
        against: '.builder-preview-section:has(.builder-preview-column-layered) ~ .builder-preview-section',
      },
    },
    expect(sample) {
      const probe = sample.probes?.overhang;
      if (!probe) {
        return 'no probe was taken — the contract measured nothing, which cannot verify anything.';
      }
      if (probe.missing) {
        return `the probe could not find \`${probe.missing}\` on the page. Either the dropdown never ` +
          'opened on hover, or there is no section below the row for it to hang over — and with ' +
          'neither of those on the page this contract can no longer fail for the right reason.';
      }
      /*
       * THE UNFALSIFIABILITY GUARD, first rather than last. The menu's rect is
       * identical whether it is clipped or not, so this is the only thing that
       * distinguishes "the menu hangs past the row and we are asking about the
       * overhang" from "the menu now fits inside the row and the probe point
       * landed nowhere in particular".
       */
      if (!(probe.overlap > 0)) {
        return 'the open dropdown does not hang past the bottom of its row at all in this scene, so ' +
          'there is no overhang to probe and this contract cannot say anything. Give the menu more ' +
          'items, or a shorter row — a scene with no overhang passes forever while testing nothing.';
      }
      if (!probe.onSubject) {
        return `where the open dropdown hangs below the video cell, the browser reports \`` +
          `${probe.hit}\` on top at ${probe.point.x},${probe.point.y} rather than the menu — the ` +
          'part of the menu outside its column is not there to be hit. That is the cell clipping ' +
          'its own contents in order to contain the footage (86bbwmp2y). To a visitor the menu ' +
          'opens as a sliver of white and then nothing: it reads as broken.';
      }
      return null;
    },
  },

  {
    id: 'cell-video-background-honours-reduce-motion',
    why:
      'Reduce Motion is turned on for migraines and motion sickness, and it has to hold per CELL as ' +
      'well as per row — a setting honoured on one surface and quietly dropped on the next is worse ' +
      'than one that was never offered. The poster underneath is already painted, so this costs the ' +
      'look nothing.',
    section: { ...CELL_VIDEO_SECTION },
    selector: 'video[data-builder-video-background="cell"]',
    emulate: { reducedMotion: 'reduce' },
    absent: true,
  },

  {
    id: 'cell-video-background-falls-back-to-the-poster-on-phones',
    why:
      'A background video is megabytes of someone else\'s cell data spent on decoration, and a row of ' +
      'video cells multiplies that by the column count. The phone fallback has to hold per cell for ' +
      'the same reason it holds per row, and it fails silently: nobody testing on a desktop can see ' +
      'that phones are being charged for the clips.',
    section: { ...CELL_VIDEO_SECTION },
    selector: 'video[data-builder-video-background="cell"]',
    emulate: { viewport: { width: 420, height: 900 } },
    absent: true,
  },

  {
    id: 'page-video-background-is-fixed-to-the-window',
    why:
      'A PAGE video is the same element as a row video and differs by exactly one CSS declaration: ' +
      '`position: fixed`, which is what makes the clip fill the window while the sections scroll ' +
      'over it. Lose that declaration and it becomes an absolutely-positioned layer inside a shell ' +
      'as tall as the whole page — the clip stretches to the full document height and scrolls away ' +
      'with the content, which reads as a badly-cropped picture rather than as a broken setting. ' +
      'Nothing else can see it: the element is present, playing, and in the right place at the top ' +
      'of the page, so every static check and every screenshot of the first fold agrees it is fine.',
    section: { ...VIDEO_PAGE },
    selector: 'video[data-builder-video-background="page"]',
    read: ['objectFit', 'position', 'zIndex'],
    expect(sample) {
      if (sample.styles.position !== 'fixed') {
        return `the page video background is \`position: ${sample.styles.position}\`, not fixed — it would ` +
          'scroll away with the page instead of staying in the window behind it.';
      }
      if (sample.styles.objectFit !== 'cover') {
        return `the page video background is \`object-fit: ${sample.styles.objectFit || 'none'}\`, not cover — ` +
          'it would letterbox or stretch instead of filling the window.';
      }
      return null;
    },
  },

  {
    id: 'page-video-background-sits-behind-the-page',
    why:
      'The whole page has to paint IN FRONT of a full-window element, and the only thing making that ' +
      'true is `.builder-viewport-shell-content` carrying its own stacking context. Without it the ' +
      'clip covers every section on the site — text, navigation, forms — and the page reads as having ' +
      'gone blank rather than as a background being in the wrong layer. It is also the exact failure ' +
      'a fixed layer invites, which is why it is asserted rather than assumed.',
    section: { ...VIDEO_PAGE },
    selector: '.builder-viewport-shell-content',
    read: ['position', 'zIndex'],
    expect(sample) {
      if (sample.styles.position === 'static') {
        return 'the page content is `position: static`, so its z-index does nothing and the video paints over it.';
      }
      const zIndex = Number(sample.styles.zIndex);
      if (!Number.isFinite(zIndex) || zIndex < 1) {
        return `the page content sits at z-index ${sample.styles.zIndex || 'auto'}, which is not above the ` +
          'page video layer (0) — every section on the site would be hidden behind the clip.';
      }
      return null;
    },
  },

  {
    id: 'page-video-background-honours-reduce-motion',
    why:
      'A full-WINDOW looping clip is louder than a full-bleed row, and it is on every screen of the ' +
      'site rather than one band of one page. The fallback is the poster the shell already paints, ' +
      'so honouring this costs nothing — and it is invisible to everyone not affected by it, which ' +
      'is precisely why it needs a check rather than a reviewer.',
    section: { ...VIDEO_PAGE },
    selector: 'video[data-builder-video-background="page"]',
    emulate: { reducedMotion: 'reduce' },
    absent: true,
  },

  {
    id: 'page-video-background-falls-back-to-the-poster-on-phones',
    why:
      'Megabytes of a visitor\'s cell data, spent on decoration, on every page of the site rather ' +
      'than on one row of one page. Same default as a row background and the same silent failure ' +
      'mode: nobody testing on a desktop can see that phones are being charged for the clip.',
    section: { ...VIDEO_PAGE },
    selector: 'video[data-builder-video-background="page"]',
    emulate: { viewport: { width: 420, height: 900 } },
    absent: true,
  },

  {
    id: 'video-background-honours-reduce-motion',
    why:
      'Reduce Motion is a setting people turn on for migraines and motion sickness, and a full-bleed ' +
      'looping video is the loudest thing a page can do. The poster is already painted by the CSS ' +
      'underneath, so honouring this costs nothing but has to actually happen — and it is invisible ' +
      'to every other check, because the page still looks perfectly fine to whoever is not affected.',
    section: { ...VIDEO_SECTION },
    selector: 'video[data-builder-video-background="section"]',
    emulate: { reducedMotion: 'reduce' },
    absent: true,
  },

  {
    id: 'video-background-falls-back-to-the-poster-on-phones',
    why:
      'A background video is megabytes of someone else\'s cell data, spent on decoration. The default ' +
      'is the poster on phone-width screens, and the failure mode is silent everywhere it matters: ' +
      'nobody testing on a desktop can see that phones are being charged for the clip.',
    section: { ...VIDEO_SECTION },
    selector: 'video[data-builder-video-background="section"]',
    emulate: { viewport: { width: 420, height: 900 } },
    absent: true,
  },

  {
    id: 'video-background-plays-on-phones-when-asked',
    why:
      'The phone fallback needs an escape hatch, and an escape hatch nobody verifies is the same as ' +
      'not having one. Pairs with the contract above: together they prove the toggle is what decides, ' +
      'rather than the video simply never rendering at phone width for some other reason.',
    section: {
      ...VIDEO_SECTION,
      background: { ...VIDEO_SECTION.background, videoPlayOnMobile: true },
    },
    selector: 'video[data-builder-video-background="section"]',
    emulate: { viewport: { width: 420, height: 900 } },
    read: ['objectFit'],
    expect(sample) {
      if (sample.styles.objectFit !== 'cover') {
        return `with "play on phones" on, the video rendered but as \`object-fit: ${sample.styles.objectFit}\`.`;
      }
      return null;
    },
  },

  {
    id: 'video-background-crossfade-renders-two-copies',
    why:
      'One video cannot dissolve into itself — seeking back to the start is a single ' +
      'discontinuous jump with nothing to fade into — so the crossfade is TWO elements taking ' +
      'turns. If the second one stops rendering, the setting is still on, the panel still shows ' +
      'a fade length, and the loop quietly goes back to the hard cut the operator asked us to ' +
      'remove. Nothing else would notice.',
    section: {
      ...VIDEO_SECTION,
      background: { ...VIDEO_SECTION.background, videoLoopFade: 0.6 },
    },
    selector: 'video[data-builder-video-role="follow"]',
    read: ['objectFit', 'transitionDuration'],
    expect(sample) {
      if (sample.styles.objectFit !== 'cover') {
        return `the trailing copy is \`object-fit: ${sample.styles.objectFit || 'none'}\`, not cover — ` +
          'it would crop differently from the leading copy and the dissolve would visibly shift.';
      }
      const duration = parseFloat(String(sample.styles.transitionDuration || '0'));
      if (!(duration > 0)) {
        return 'the trailing copy has no opacity transition (transition-duration ' +
          `${sample.styles.transitionDuration || 'none'}) — it would pop in rather than dissolve.`;
      }
      return null;
    },
  },

  {
    id: 'video-background-crossfade-actually-dissolves',
    why:
      'THE CONTRACT ABOVE PASSES ON A DEAD CROSSFADE. Measured, not feared: with the handoff ' +
      'disabled so the opaque copy never swaps, both elements still render, both still carry an ' +
      'opacity transition, and check:render reported 19/19. A transition property is not a ' +
      'transition — the same shape as the image effects that set a class no stylesheet defined ' +
      'and stood still for months. What proves a dissolve is two copies BOTH partly visible at ' +
      'the same instant, which exists only over time, so this watches instead of reading a frame.',
    section: {
      ...VIDEO_SECTION,
      background: {
        ...VIDEO_SECTION.background,
        videoLoopFade: 0.6,
        // A two-second window, so a seam lands inside the sampling run.
        videoTrimStart: 0,
        videoTrimEnd: 2,
      },
    },
    selector: 'video[data-builder-video-role="lead"]',
    series: {
      count: 45,
      everyMs: 100,
      read: ['opacity'],
      selectors: {
        lead: 'video[data-builder-video-role="lead"]',
        follow: 'video[data-builder-video-role="follow"]',
      },
    },
    expect(sample) {
      const frames = sample.series || [];
      if (frames.length < 10) {
        return `only ${frames.length} frame(s) sampled — nothing was watched, so nothing is proven.`;
      }
      const partly = (value) => {
        const o = Number(value);
        return Number.isFinite(o) && o > 0.05 && o < 0.95;
      };
      const dissolving = frames.filter(
        (f) => f.lead && f.follow && partly(f.lead.opacity) && partly(f.follow.opacity)
      );
      if (!dissolving.length) {
        const seen = [...new Set(frames.map((f) => `${f.lead?.opacity ?? '-'}/${f.follow?.opacity ?? '-'}`))];
        return 'the two copies were never both partly visible across ' +
          `${frames.length} frames — the loop is still a hard cut with a transition property on it. ` +
          `Opacity pairs seen: ${seen.slice(0, 8).join(', ')}.`;
      }
      return null;
    },
  },

  {
    id: 'video-background-hard-cut-renders-one-copy',
    why:
      'A fade of 0 is the hard cut, and it has to actually cost one element. Rendering the pair ' +
      'anyway would double the decoding on every background that does not use the dissolve — ' +
      'invisible on a desktop, and exactly the kind of cost that only shows up on somebody ' +
      'else\'s phone.',
    section: {
      ...VIDEO_SECTION,
      background: { ...VIDEO_SECTION.background, videoLoopFade: 0 },
    },
    selector: 'video[data-builder-video-role="follow"]',
    absent: true,
  },

  {
    // Named for what it actually measures. It was
    // `image-parallax-mounts-a-layer-and-overscans-it` until review pointed out
    // that it asserted nothing whatsoever about the overscan and read a zIndex
    // it never looked at — a title claiming coverage that lives one contract
    // down is worse than no title, because it is the reason nobody checks
    // whether the coverage is really there.
    id: 'image-parallax-mounts-a-layer-behind-the-row',
    why:
      'An image background is a CSS background on the section itself, which cannot translate — so ' +
      'parallax needs a real ELEMENT, and this is what proves one is mounted and mounted BEHIND ' +
      'the content rather than in the flow above it. The other half of the job — that the layer is ' +
      'taller than its section by the whole travel distance, which is acceptance criterion 7 — is ' +
      'measured at every scroll position by `image-parallax-never-uncovers-the-band` below.',
    section: { ...PARALLAX_IMAGE_SECTION },
    selector: '.builder-preview-image-background',
    read: ['position', 'backgroundSize'],
    expect(sample) {
      if (sample.styles.position !== 'absolute') {
        return `the parallax layer is \`position: ${sample.styles.position}\` — it is in the row's flow ` +
          'rather than behind it, so it would push the content down the page.';
      }
      /*
       * EVERY layer, not the whole string. The layer paints TWO backgrounds now
       * — the tint it has to carry, in front of the picture — and a browser
       * reports one `background-size` per layer, so the honest reading of
       * "cover" here is `cover, cover`. Splitting is what the assertion always
       * meant, and it is strictly stricter than the old string equality was:
       * `contain`, `auto` or a length still fails, and so does a single layer
       * that stops covering.
       */
      const sizes = String(sample.styles.backgroundSize || '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      if (!sizes.length || !sizes.every((value) => value === 'cover')) {
        return `the parallax layer is \`background-size: ${sample.styles.backgroundSize}\`, and every ` +
          'layer of it has to be cover — otherwise it tiles or letterboxes instead of filling the row.';
      }
      return null;
    },
  },

  {
    id: 'image-parallax-is-absent-until-it-is-asked-for',
    why:
      'OFF BY DEFAULT is the load-bearing half of this feature: every page in production was saved ' +
      'before parallax existed and must render byte-identically. A layer that paints the picture a ' +
      'second time over the section\'s own background would be nearly invisible when it is wrong, ' +
      'which is how it would survive review.',
    section: {
      ...PARALLAX_IMAGE_SECTION,
      background: { ...PARALLAX_IMAGE_SECTION.background, parallax: false },
    },
    selector: '.builder-preview-image-background',
    absent: true,
  },

  {
    id: 'image-parallax-does-not-contain-a-row-it-is-off-for',
    why:
      'THE CONTRACT ABOVE PASSES ON THIS BUG, measured rather than feared: make the section mount a ' +
      'layer for EVERY image background and it still reports clean, because the layer component ' +
      'itself renders null when parallax is off. What actually changes is the ROW — deciding to ' +
      'mount a layer is also deciding to make the row `position: relative` and to lay a full-size ' +
      'clip box over it, and that box takes hit-testing decisions and stacking rungs with it, on ' +
      'pages nobody touched. The absence that matters is the containment, not the element.',
    section: {
      ...PARALLAX_IMAGE_SECTION,
      background: { ...PARALLAX_IMAGE_SECTION.background, parallax: false },
    },
    selector: '.builder-preview-section-layered',
    absent: true,
  },

  {
    id: 'image-parallax-honours-reduce-motion',
    why:
      'Reduce Motion is a setting people turn on for migraines and motion sickness, and a background ' +
      'sliding against the text is exactly the kind of thing it exists for. The picture is already ' +
      'painted by the CSS underneath, so honouring this costs nothing — and it is invisible to every ' +
      'other check, because the page looks perfectly fine to whoever is not affected.',
    section: { ...PARALLAX_IMAGE_SECTION },
    selector: '.builder-preview-image-background',
    emulate: { reducedMotion: 'reduce' },
    absent: true,
  },

  {
    id: 'image-parallax-actually-drifts-slower-than-the-page',
    why:
      'THE ONLY ASSERTION THAT CANNOT PASS ON A DEAD PARALLAX. A transform property is not movement ' +
      '— the crossfade above learned that the hard way, where two elements, both carrying an opacity ' +
      'transition, reported 19/19 with the handoff completely disabled. Parallax does not exist in a ' +
      'frame at all: it IS the difference between two scroll positions. So this scrolls the page and ' +
      'compares how far the background moved against how far the page did. Drifting slower is the ' +
      'whole feature; moving at all is not.',
    section: { ...PARALLAX_IMAGE_SECTION },
    selector: '.builder-preview-image-background',
    series: PARALLAX_SERIES,
    expect(sample) {
      const frames = (sample.series || []).filter((f) => f.layer && f.section);
      if (frames.length < 6) {
        return `only ${frames.length} usable frame(s) — nothing was watched, so nothing is proven.`;
      }

      const first = frames[0];
      const last = frames[frames.length - 1];
      const pageMoved = last.scrollY - first.scrollY;
      if (!(pageMoved > 0)) {
        return 'the page never scrolled, so no parallax could have been observed. The fixture needs ' +
          'spacer sections tall enough to scroll — a green run here would mean nothing.';
      }

      // Both are viewport-relative, so the section's own top falls by exactly
      // what the page scrolled. The layer's must fall by LESS.
      const sectionMoved = first.section.top - last.section.top;
      const layerMoved = first.layer.top - last.layer.top;

      if (!(layerMoved < sectionMoved - 1)) {
        return `over ${pageMoved}px of scrolling the row moved ${Math.round(sectionMoved)}px and its ` +
          `background moved ${Math.round(layerMoved)}px — the background is keeping pace with the page, ` +
          'which is a background, not a parallax.';
      }
      if (!(layerMoved > 0)) {
        return `the background moved ${Math.round(layerMoved)}px against ${Math.round(sectionMoved)}px ` +
          'of row movement — it is pinned to the screen rather than drifting. At the shipped default ' +
          'speed of 0.3 it should move about a third as far as the row.';
      }
      return null;
    },
  },

  {
    id: 'image-parallax-never-uncovers-the-band',
    why:
      'The gap at the top or bottom edge of a parallaxing row is the single most common way this ' +
      'effect ships broken, and it only appears at SOME scroll positions — which is why nobody sees ' +
      'it in the editor and everybody sees it on the live page. The driver guarantees it by ' +
      'construction (the offset is clamped to the overscan) and the unit tests prove the arithmetic; ' +
      'this proves the arithmetic reached the browser.',
    section: { ...PARALLAX_IMAGE_SECTION },
    selector: '.builder-preview-image-background',
    series: PARALLAX_SERIES,
    expect(sample) {
      const frames = (sample.series || []).filter((f) => f.layer && f.section);
      if (frames.length < 6) {
        return `only ${frames.length} usable frame(s) — nothing was watched, so nothing is proven.`;
      }
      for (const frame of frames) {
        // One pixel of slack for sub-pixel rounding, and no more: the bug this
        // catches is tens of pixels of bare band, never one.
        if (frame.layer.top > frame.section.top + 1) {
          return `at scroll ${Math.round(frame.scrollY)} the background's top edge sits ` +
            `${Math.round(frame.layer.top - frame.section.top)}px BELOW the row's — a bare strip across ` +
            'the top of the band. The layer is not tall enough for the distance it travels.';
        }
        const layerBottom = frame.layer.top + frame.layer.height;
        const sectionBottom = frame.section.top + frame.section.height;
        if (layerBottom < sectionBottom - 1) {
          return `at scroll ${Math.round(frame.scrollY)} the background's bottom edge sits ` +
            `${Math.round(sectionBottom - layerBottom)}px ABOVE the row's — a bare strip across the ` +
            'bottom of the band.';
        }
      }
      return null;
    },
  },

  /*
   * NO TINT SET MEANS NO TINT (86bcgcm3j).
   *
   * The contract below this one proves a theme's tint survives parallax. This
   * pair proves the other half: a row with NO theme tint paints the photo
   * bare. From 2026-08-09 to 2026-10-10 it did not — the empty tint went
   * through the hex normaliser, whose fallback is white, so every photo row on
   * every tenant site wore `rgba(255, 255, 255, 0.45)` and white text. A navy
   * starfield on daneofearth.starcaster.pro rendered as charcoal grey. The
   * tinted twin is here so the untinted assertion cannot pass on a build
   * where the treatment stopped rendering at all.
   */
  {
    id: 'photo-row-without-a-theme-tint-paints-the-photo-bare',
    why:
      'A theme\'s "Photo overlay tint" is optional, and with none set the photo must render exactly as ' +
      'uploaded. A default white wash at 45% turned every dark photo background grey on every site and ' +
      'forced white text onto it.',
    section: {
      layout: 'single',
      background: { mode: 'image', imageUrl: BANNER },
      modules: [{ type: 'heading', text: 'Text over an untinted picture', settings: {} }],
    },
    selector: '.builder-preview-section',
    read: ['backgroundImage', 'color'],
    expect(sample) {
      const image = sample.styles.backgroundImage || '';
      if (!image.includes('url(')) {
        return `the row is not painting a photo at all (background-image \`${image.slice(0, 120)}\`), so ` +
          'nothing is proven — the image fixture stopped reaching the preview.';
      }
      if (image.includes('linear-gradient(')) {
        return `a row with no theme tint is wearing one: background-image is \`${image.slice(0, 160)}\`. ` +
          'An empty tint is being turned into a colour (the hex normaliser\'s white fallback) and laid over the photo.';
      }
      if (sample.styles.color === 'rgb(255, 255, 255)') {
        return 'the row\'s text is forced to white although it wears no tint — the hero treatment is still ' +
          'applying its inverse text colour to an untinted row.';
      }
      return null;
    },
  },
  {
    id: 'photo-row-with-a-theme-tint-wears-it',
    why:
      'The pair to the contract above. A theme that names a tint must still get it, at its own strength, ' +
      'with the inverse text colour on top — otherwise "no gradient" above would also pass on a build ' +
      'where the treatment had stopped rendering altogether.',
    section: {
      layout: 'single',
      background: { mode: 'image', imageUrl: BANNER },
      themeTreatments: { heroOverlay: '#ff0000', heroOverlayOpacity: 0.75 },
      modules: [{ type: 'heading', text: 'Text over a tinted picture', settings: {} }],
    },
    selector: '.builder-preview-section',
    read: ['backgroundImage', 'color'],
    expect(sample) {
      const image = sample.styles.backgroundImage || '';
      if (!image.includes('linear-gradient(rgba(255, 0, 0, 0.75), rgba(255, 0, 0, 0.75)), url(')) {
        return `the themed row is not wearing its red tint in front of the photo: background-image is ` +
          `\`${image.slice(0, 160)}\`.`;
      }
      if (sample.styles.color !== 'rgb(255, 255, 255)') {
        return `the tinted row's text is ${sample.styles.color}, not the inverse white the tint exists to make readable.`;
      }
      return null;
    },
  },

  {
    id: 'image-parallax-carries-the-tint-it-covers',
    why:
      'TURNING ON A MOTION SETTING MUST NOT DELETE A THEME\'S PHOTO TINT. The tint is composited onto ' +
      'the section element itself, and an element\'s own background paints BENEATH its positioned ' +
      'descendants — so the parallax layer, which repaints the same photo as a positioned child, ' +
      'covered it with the raw picture while `--lp-inverse-text` kept the text white. Measured in a ' +
      'real browser in review round 3 of #481: mean RGB [166, 11, 17] with parallax off, [44, 53, 63] ' +
      'with it on. On a light photo that is unreadable white text on a live tenant page, and it is not ' +
      'an exotic setup — `heroOverlay` is REQUIRED in the Theme Wizard\'s generator schema, so every ' +
      'wizard-built theme sets one. Every other parallax contract here uses an untinted section, which ' +
      'is precisely why 27/27 was green over this.',
    section: { ...PARALLAX_THEMED_SECTION },
    selector: '.builder-preview-image-background',
    series: {
      // Two frames, no scrolling: what is being read is what the layer PAINTS,
      // which does not depend on scroll position. The drift itself is proven
      // by the two contracts above.
      count: 2,
      everyMs: 30,
      read: ['backgroundImage'],
      selectors: {
        layer: '.builder-preview-image-background',
        section: '.builder-preview-section-layered',
      },
    },
    expect(sample) {
      // One level of nesting by hand: `rgba(...)` carries its own brackets, so
      // a lazy `linear-gradient\([^)]*\)` stops at the first colour's close.
      const tintOf = (value) => {
        const match = /linear-gradient\(\s*(rgba?\([^)]*\))\s*,\s*(rgba?\([^)]*\))\s*\)/.exec(value || '');
        return match ? `${match[1]}, ${match[2]}` : null;
      };

      const frames = (sample.series || []).filter((f) => f.layer && f.section);
      if (!frames.length) {
        return 'neither the layer nor the row could be read, so nothing is proven.';
      }
      const frame = frames[0];

      const sectionTint = tintOf(frame.section.backgroundImage);
      if (!sectionTint) {
        return 'the ROW itself is not wearing a theme tint, so this contract is measuring an untinted ' +
          `page and could not fail. Its background-image is \`${(frame.section.backgroundImage || '').slice(0, 120)}\`. ` +
          'The themed fixture stopped reaching the preview — fix the fixture, never the assertion.';
      }

      const layerTint = tintOf(frame.layer.backgroundImage);
      if (!layerTint) {
        return `the row is tinted \`${sectionTint}\` and the drifting background carries no tint at all ` +
          `(\`${(frame.layer.backgroundImage || '').slice(0, 120)}\`). It paints the bare photo over the ` +
          'tint the row composited, so switching parallax on silently removes the darkening the white ' +
          'text depends on.';
      }
      if (layerTint !== sectionTint) {
        return `the row is tinted \`${sectionTint}\` and the drifting background is tinted ` +
          `\`${layerTint}\`. The moving copy has to be indistinguishable from the still one it covers, ` +
          'or the band changes colour the moment the effect starts.';
      }
      return null;
    },
  },

  {
    id: 'video-parallax-drifts-the-video-layer-too',
    why:
      'One layer, used by image and video alike — that was the instruction on the ticket, because ' +
      'two implementations of "pause when off screen" or "honour reduce motion" drift apart silently ' +
      'and only one of them ever gets fixed. This is what proves there is not a second, dead code ' +
      'path behind the video half of the control: the panel offers parallax on a video background, ' +
      'so a video background has to actually parallax.',
    section: {
      ...VIDEO_SECTION,
      spacers: 2,
      background: { ...VIDEO_SECTION.background, parallax: true, parallaxSpeed: 0.3 },
    },
    selector: 'video[data-builder-video-background="section"]',
    series: {
      ...PARALLAX_SERIES,
      selectors: {
        layer: 'video[data-builder-video-background="section"]',
        section: '.builder-preview-section-layered',
      },
    },
    expect(sample) {
      const frames = (sample.series || []).filter((f) => f.layer && f.section);
      if (frames.length < 6) {
        return `only ${frames.length} usable frame(s) — nothing was watched, so nothing is proven.`;
      }
      const first = frames[0];
      const last = frames[frames.length - 1];
      if (!(last.scrollY > first.scrollY)) {
        return 'the page never scrolled, so no parallax could have been observed.';
      }
      const sectionMoved = first.section.top - last.section.top;
      const layerMoved = first.layer.top - last.layer.top;
      if (!(layerMoved < sectionMoved - 1)) {
        return `over ${Math.round(last.scrollY - first.scrollY)}px of scrolling the row moved ` +
          `${Math.round(sectionMoved)}px and the video moved ${Math.round(layerMoved)}px — the video ` +
          'is keeping pace with the page. The image half of this feature works and the video half ' +
          'does not, which is the exact split the shared layer exists to prevent.';
      }
      /*
       * THE OTHER END OF THE RANGE, and it was missing until review round 3 of
       * #481. `layerMoved < sectionMoved - 1` is satisfied by zero — so a
       * regression that PINNED the video to the viewport, which is a worse bug
       * than no parallax at all, passed the one contract written to prove the
       * video half is not dead. The image twin above has always had this
       * branch; the two must agree, because the whole point of the shared
       * layer is that image and video cannot drift apart.
       */
      if (!(layerMoved > 0)) {
        return `the video moved ${Math.round(layerMoved)}px against ${Math.round(sectionMoved)}px ` +
          'of row movement — it is pinned to the screen rather than drifting. At the shipped default ' +
          'speed of 0.3 it should move about a third as far as the row.';
      }
      return null;
    },
  },

  {
    id: 'row-overlay-tint-actually-paints',
    why:
      'The tint screen was normalized on both sides for months and PAINTED only by the frozen vanilla ' +
      'builder — a React-rendered row silently had none. Text over moving footage is unreadable without ' +
      'it, so this is the contract that stops the port being quietly lost again.',
    section: {
      ...VIDEO_SECTION,
      overlayScreen: { background: { mode: 'color', color: '#101820' }, opacity: 50 },
    },
    selector: '.builder-preview-row-overlay-screen',
    read: ['position', 'opacity', 'backgroundColor'],
    expect(sample) {
      if (sample.styles.position !== 'absolute') {
        return `the tint screen is \`position: ${sample.styles.position}\` — it is not covering the row.`;
      }
      const opacity = Number(sample.styles.opacity);
      if (!Number.isFinite(opacity) || opacity >= 1) {
        return `the tint screen rendered at opacity ${sample.styles.opacity} — a fully opaque screen hides ` +
          'the very footage it exists to make text readable over.';
      }
      return null;
    },
  },

  /*
   * THE CELL'S OWN TINT SCREEN — two contracts, because it has two ways to be
   * wrong and only one of them is visible in the markup.
   *
   * The React tests beside this prove the layer MOUNTS. They cannot prove it
   * paints, and they cannot prove it paints in the right ORDER, because a
   * vitest render has no stylesheet at all: every rule the arrangement rests
   * on lives in `_builder-react-overrides.css` and is invisible to them. That
   * is the Tumbleweed shape exactly — a class name is not a rendering — so the
   * order is asserted here, in a real browser, against the built stylesheet.
   */
  {
    id: 'cell-overlay-tint-actually-paints',
    why:
      'A row could be tinted; ONE COLUMN of it could not, so a two-column band with a photo in each ' +
      'column had no way to darken only one of them. This is the contract that the new per-cell screen ' +
      'reaches the page as a real painted layer rather than a class nothing styles.',
    section: {
      layout: 'two-column',
      cellBackgrounds: {
        left: { mode: 'color', color: '#8899aa' },
        right: { mode: 'color', color: '#8899aa' },
      },
      cellOverlayScreens: {
        left: { background: { mode: 'color', color: '#101820' }, opacity: 50 },
      },
      modules: [
        { type: 'text', column: 'left', text: '<p>Readable</p>', settings: {} },
        { type: 'text', column: 'right', text: '<p>Untouched</p>', settings: {} },
      ],
    },
    selector: '.builder-preview-cell-overlay-screen',
    read: ['position', 'opacity', 'backgroundColor'],
    expect(sample) {
      if (sample.styles.position !== 'absolute') {
        return `the cell tint is \`position: ${sample.styles.position}\` — it is sitting in the flow ` +
          'as a coloured block above the content instead of covering the cell.';
      }
      const opacity = Number(sample.styles.opacity);
      if (!Number.isFinite(opacity) || opacity >= 1) {
        return `the cell tint rendered at opacity ${sample.styles.opacity} — a fully opaque screen hides ` +
          'the very photograph it exists to make text readable over.';
      }
      if (opacity <= 0) {
        return 'the cell tint rendered at opacity 0 — it is in the DOM and paints nothing, which is ' +
          'indistinguishable from the setting not working at all.';
      }
      return null;
    },
  },

  {
    id: 'cell-overlay-stays-behind-the-words',
    why:
      'The one outcome this setting must never produce is a tint OVER the text. The reason to dim a ' +
      'photograph is to make the words on it readable, so a screen that covers them inverts the whole ' +
      'feature — and it would look completely fine in the markup, because the ordering lives entirely ' +
      'in three CSS rules. Read from the browser, against the built stylesheet, for that reason.',
    section: {
      layout: 'two-column',
      cellBackgrounds: {
        left: { mode: 'color', color: '#8899aa' },
        right: { mode: 'color', color: '#8899aa' },
      },
      cellOverlayScreens: {
        left: { background: { mode: 'color', color: '#101820' }, opacity: 50 },
      },
      modules: [
        { type: 'text', column: 'left', text: '<p>Readable</p>', settings: {} },
        { type: 'text', column: 'right', text: '<p>Untouched</p>', settings: {} },
      ],
    },
    selector: '.builder-preview-column-layered',
    read: ['position'],
    /*
     * `series` is the harness's only multi-selector reader, and the question
     * here IS a comparison between several elements in one frame — so one
     * frame is taken and judged. Nothing about this behaviour changes over
     * time.
     */
    series: {
      selectors: {
        screen: '.builder-preview-column-layered > .builder-preview-cell-overlay-screen',
        words: '.builder-preview-column-layered > .builder-preview-module',
        plainScreen: '.builder-preview-column:not(.builder-preview-column-layered) > .builder-preview-cell-overlay-screen',
        plainWords: '.builder-preview-column:not(.builder-preview-column-layered) > .builder-preview-module',
      },
      read: ['zIndex'],
      count: 1,
      everyMs: 0,
    },
    expect(sample) {
      /*
       * THIS CONTRACT DELIBERATELY DOES NOT ASSERT `isolation: isolate`, AND
       * THAT IS A CORRECTION RATHER THAN A GAP.
       *
       * It used to, on the argument that a cell with no stacking context of
       * its own would have its rungs "numbered against some ancestor instead
       * of against each other". Half of that is true and none of it is
       * load-bearing: the screen and the modules land in the SAME ancestor
       * whichever one it is, so 0-below-1 holds unconditionally. Meanwhile
       * isolating cost a real regression — a floating image is supposed to
       * hang out of its column, and a stacking context on the cell clamped it
       * so the next column painted over the overhang (round 2 of 86bbqb0ac,
       * measured with `elementFromPoint`; every z-index in the scene was
       * unchanged, which is exactly why no contract here could see it).
       *
       * The lesson is the assertion shape, not the property: assert the
       * OUTCOME the operator can see, and let the implementation pick its own
       * mechanism. The outcomes are below, and the decor half of them belongs
       * to `cell-overlay-leaves-overhanging-decor-over-the-next-column`.
       */
      const frame = sample.series?.[0];
      if (!frame) {
        return 'no frame was sampled — the contract measured nothing, which cannot verify anything.';
      }
      if (!frame.screen) {
        return 'the tint layer is not a direct child of the tinted cell — the stylesheet rungs are ' +
          'written as direct-child selectors, so they no longer reach it.';
      }
      if (!frame.words) {
        return 'no module rendered inside the tinted cell, so the thing this contract exists to ' +
          'protect — the operator\'s text — was never on the page to be measured.';
      }

      const screenZ = Number(frame.screen.zIndex);
      const wordsZ = Number(frame.words.zIndex);
      /*
       * Both read as NUMBERS before they are compared. `auto` is what an
       * unnumbered element reports, and `Number('auto')` is NaN — every
       * comparison against NaN is false, so a missing rule would have slipped
       * through whichever direction the assertion was written in.
       */
      if (!Number.isFinite(screenZ) || !Number.isFinite(wordsZ)) {
        return `the stacking rungs are not both set — the screen reads z-index ` +
          `\`${frame.screen.zIndex}\` and the text reads \`${frame.words.zIndex}\`. An unnumbered ` +
          'in-flow sibling paints UNDER a positioned z-index: 1, which puts the tint over the words.';
      }
      if (!(screenZ < wordsZ)) {
        return `the tint is at z-index ${screenZ} and the text at ${wordsZ} — the screen is painting ` +
          'ON TOP of the operator\'s words. The reason to dim a photograph is to make the text on it ' +
          'readable; this does the opposite.';
      }

      /*
       * And the cell BESIDE it is untouched. This is the ticket in one line —
       * before it, tinting one column of a row was impossible — and it is
       * asserted as TWO absences, so a rule that leaked onto every cell is
       * caught rather than read as success.
       *
       * Both halves are needed. A screen mounted on the untinted cell would be
       * a visible tint the operator never asked for; a content rung applied
       * there would be invisible today and would re-stack that cell's decor
       * tomorrow, which is precisely the defect this feature already shipped
       * twice.
       */
      if (frame.plainScreen) {
        return 'the cell with NO overlay has a tint screen mounted in it too — the layer is being ' +
          'painted on every cell instead of only the one the operator tinted, which is the opposite ' +
          'of what this whole ticket is for.';
      }
      if (frame.plainWords && frame.plainWords.zIndex !== 'auto') {
        return `a module in the UNTINTED cell reads z-index \`${frame.plainWords.zIndex}\` — the ` +
          'content rung is leaking past its `.builder-preview-column-layered` scope onto every cell. ' +
          'Nothing looks wrong today; it re-stacks floating decor on pages that have no overlay at ' +
          'all, which is the same defect this feature shipped with twice.';
      }
      return null;
    },
  },

  {
    id: 'cell-overlay-leaves-floating-decor-on-its-own-rung',
    why:
      'The rung that keeps the tint behind the words is written as `every direct module child of a ' +
      'tinted cell`, and a floating image IS a direct module child. It is not content, though — it is ' +
      'decor that rides at z-index 40, ABOVE the words, and it takes that number from the stylesheet ' +
      'rather than an inline style whenever its trigger is not `button`. So a selector written for ' +
      'text quietly re-numbers somebody\'s floating image down to the same rung as the paragraph ' +
      'beside it, where paint order falls back to DOM order. Nothing errors and the image does not ' +
      'move; it just stops being reliably in front. The column here is MIXED on purpose — the ' +
      'renderer skips its cell-tint work entirely for a column that is ALL decor, so an all-decor ' +
      'scene would pass this while the real case failed.',
    section: {
      layout: 'two-column',
      cellBackgrounds: {
        left: { mode: 'color', color: '#8899aa' },
      },
      cellOverlayScreens: {
        left: { background: { mode: 'color', color: '#101820' }, opacity: 50 },
      },
      modules: [
        {
          type: 'floating-image',
          column: 'left',
          settings: { ...PICTURE, trigger: 'on-load' },
        },
        { type: 'text', column: 'left', text: '<p>Readable</p>', settings: {} },
      ],
    },
    selector: '.builder-preview-column-layered',
    // `position`, not `isolation`: the cell deliberately forms no stacking
    // context (see the sibling contract's note), and reading a property no
    // assertion here uses would imply it still mattered.
    read: ['position'],
    series: {
      selectors: {
        screen: '.builder-preview-column-layered > .builder-preview-cell-overlay-screen',
        words: '.builder-preview-column-layered > .builder-preview-module:not(.builder-preview-module-overlay-flow):not(.builder-preview-module-overlay-slot)',
        decor: '.builder-preview-column-layered > .builder-preview-module-overlay-flow',
      },
      read: ['zIndex'],
      count: 1,
      everyMs: 0,
    },
    expect(sample) {
      const frame = sample.series?.[0];
      if (!frame) {
        return 'no frame was sampled — the contract measured nothing, which cannot verify anything.';
      }
      if (!frame.decor) {
        return 'no floating-image module rendered inside the tinted cell, so the element this contract ' +
          'exists to protect was never on the page. A `floating-image` whose trigger is not `button` ' +
          'carries the `builder-preview-module-overlay-flow` class; if that stopped being true, this ' +
          'contract is measuring the wrong element and cannot fail for the right reason.';
      }
      if (!frame.words) {
        return 'no ordinary module rendered beside the decor, so the column is not MIXED — and the ' +
          'renderer skips the cell tint entirely on an all-decor column, which is why this contract ' +
          'would then pass without testing anything.';
      }
      if (!frame.screen) {
        return 'the tint layer is not a direct child of the tinted cell, so the cell overlay is not ' +
          'actually on this scene and nothing here is being exercised.';
      }

      const decorZ = Number(frame.decor.zIndex);
      const wordsZ = Number(frame.words.zIndex);
      const screenZ = Number(frame.screen.zIndex);

      /*
       * Read as NUMBERS before comparing, for the same reason the contract
       * above says so at length: `auto` is what an unnumbered element reports,
       * `Number('auto')` is NaN, and every comparison against NaN is false —
       * so a missing rule slips through whichever way the assertion is written.
       */
      if (!Number.isFinite(decorZ)) {
        return `the floating image reads z-index \`${frame.decor.zIndex}\` — it is unnumbered, so it ` +
          'paints in DOM order against the words instead of above them.';
      }
      if (!Number.isFinite(wordsZ) || !Number.isFinite(screenZ)) {
        return `the cell's own rungs are not both set — the tint reads \`${frame.screen.zIndex}\` and ` +
          `the text reads \`${frame.words.zIndex}\`, so this scene cannot say where the decor sits ` +
          'relative to them.';
      }

      if (!(decorZ > wordsZ)) {
        return `the floating image is at z-index ${decorZ} and the ordinary text beside it at ` +
          `${wordsZ} — setting a tint on this cell pulled the decor DOWN onto the content rung. It ` +
          'still paints (its position is an inline style), but it is no longer reliably in front: at ' +
          'equal rungs the browser falls back to DOM order, so whether the operator\'s floating image ' +
          'is visible now depends on where it happens to sit in the module list.';
      }
      if (!(decorZ > screenZ)) {
        return `the floating image is at z-index ${decorZ} and the cell tint at ${screenZ} — the tint ` +
          'is painting over decor that is supposed to float above the whole cell.';
      }
      return null;
    },
  },

  {
    id: 'row-overlay-blend-mode-reaches-the-browser',
    why:
      'Blend is the difference between a sheet over the photo and a photo that has been TINTED, and it ' +
      'is one CSS property that has to survive the normalizer, the server template bundle and the ' +
      'renderer to do anything at all. A dropped field here looks exactly like a working setting: the ' +
      'picker remembers the choice, the page saves, and the overlay just carries on fogging.',
    section: {
      layout: 'single',
      background: { mode: 'image', imageUrl: BANNER },
      overlayScreen: {
        background: { mode: 'color', color: '#ff6a00' },
        opacity: 100,
        blendMode: 'multiply',
      },
      modules: [{ type: 'heading', text: 'Tinted, not fogged', settings: {} }],
    },
    selector: '.builder-preview-row-overlay-screen',
    read: ['mixBlendMode', 'backgroundColor'],
    expect(sample) {
      if (sample.styles.mixBlendMode !== 'multiply') {
        return `the tint screen computed \`mix-blend-mode: ${sample.styles.mixBlendMode}\` — Multiply was ` +
          'chosen, so the photo underneath is being fogged flat instead of tinted.';
      }
      return null;
    },
  },

  {
    id: 'row-overlay-blend-mode-normal-stays-out-of-the-way',
    why:
      'Every overlay configured before this setting existed has no blendMode at all, and this proves ' +
      'nothing writes a REAL blend mode onto those rows — a normalizer that fell back to "multiply", ' +
      'or a picker default that leaked into storage, would recolour every live tenant section that ' +
      'has an overlay, and would look deliberate. ' +
      'WHAT IT CANNOT CHECK, and do not read it as though it can: this reads the COMPUTED ' +
      '`mix-blend-mode`, which is "normal" whether the property is omitted or written out longhand, ' +
      'so it can never tell you the style object stayed byte-identical. That guard is the unit test ' +
      'at lib/builder-client/builder-row-overlay-screen.test.ts — `expect("mixBlendMode" in style)' +
      '.toBe(false)` — and it is the only thing standing behind the ticket\'s "Normal emits no ' +
      'property at all" criterion.',
    section: {
      layout: 'single',
      background: { mode: 'image', imageUrl: BANNER },
      overlayScreen: {
        background: { mode: 'color', color: '#ff6a00' },
        opacity: 100,
      },
      modules: [{ type: 'heading', text: 'Fogged, as it always was', settings: {} }],
    },
    selector: '.builder-preview-row-overlay-screen',
    read: ['mixBlendMode'],
    expect(sample) {
      if (sample.styles.mixBlendMode !== 'normal') {
        return `an overlay with no blend mode saved computed \`mix-blend-mode: ${sample.styles.mixBlendMode}\` ` +
          '— something is writing a blend mode onto sections that never asked for one.';
      }
      return null;
    },
  },

  {
    id: 'empty-column-does-not-cover-a-menu-that-runs-into-it',
    why:
      'Every column is `position: relative`, so an EMPTY one still sits on top of whatever its ' +
      'neighbour spills into it. On daneofearth.org the admin menu grew to seven links, the last ' +
      'one (Support) ran into the empty right column, and no click on it landed at any desktop ' +
      'width while the page looked perfect (SC-1131).',
    section: {
      layout: 'two-column',
      modules: [
        {
          type: 'navigation',
          column: 'left',
          settings: {
            navItems: JSON.stringify(
              ['Dashboard', 'Blog Manager', 'Calendar', 'Contacts', 'Booking Manager', 'Settings', 'Help', 'Support']
                .map((label, i) => ({ id: `n${i}`, label, href: `/covered-${i}` }))
            ),
            // Wide on purpose: the last link must land inside the empty column.
            navGap: '40',
          },
        },
      ],
    },
    selector: '.builder-preview-column:empty',
    read: ['position'],
    probes: {
      lastLink: { subject: '.site-nav-link[href*="covered-7"]', against: '.builder-preview-column:empty' },
    },
    expect(sample) {
      const probe = sample.probes?.lastLink;
      if (!probe) return 'no probe was taken — the contract measured nothing.';
      if (probe.missing) return `the probe could not find \`${probe.missing}\`, so there was nothing to compare.`;
      // Checked first: a menu that stopped spilling over would pass forever.
      if (!(probe.overlapX > 0 && probe.overlapY > 0)) {
        return `the last menu link no longer reaches the empty column (overlap ${probe.overlapX}px), so this contract tests nothing — widen the menu.`;
      }
      if (!probe.onSubject) {
        return `a click on the last menu link lands on \`${probe.hit}\` — the empty column is covering it, so the link is drawn but dead.`;
      }
      return null;
    },
  },

  {
    id: 'cell-overlay-leaves-overhanging-decor-over-the-next-column',
    why:
      'A floating image is MEANT to hang out of its column — `horizontalOffset` is the control that ' +
      'pushes it there — and until the cell overlay existed its `z-index: 40` was resolved in the ' +
      'SECTION\'s stacking context, where it beat the column next door. Giving the cell a stacking ' +
      'context of its own resolved that 40 INSIDE the cell instead, and the cell is `z-index: auto`, ' +
      'so the neighbouring column painted straight over the overhang: switching on a tint quietly put ' +
      'somebody\'s decor behind the next column. ' +
      'THIS IS THE CONTRACT NO Z-INDEX READING COULD HAVE REPLACED, and that is the point of it. In ' +
      'the run that found this, every z-index in the scene was identical before and after, and the ' +
      'image\'s rect was identical too — only the answer to "what is on top" moved. The sibling ' +
      'contract `cell-overlay-leaves-floating-decor-on-its-own-rung` is honest and it cannot see this, ' +
      'because both its selectors are scoped INSIDE the tinted cell. This one probes across the ' +
      'boundary.',
    section: {
      layout: 'two-column',
      /*
       * A fill on the RIGHT cell, and none on the left. The right fill is what
       * gives the probe something solid to hit when the decor loses; a bare
       * column would still answer, but a coloured one makes the same failure
       * visible to a person in a screenshot rather than only to this script.
       */
      cellBackgrounds: {
        right: { mode: 'color', color: '#cc0000' },
      },
      cellOverlayScreens: {
        left: { background: { mode: 'color', color: '#101820' }, opacity: 50 },
      },
      modules: [
        /*
         * `horizontalOffset: 200` is not a round number for looks — it is what
         * pushes the image far enough right to CROSS the gutter at this
         * harness's 1440px viewport. At the default 0 it sits wholly inside
         * its own column, the two boxes never overlap, and the assertion below
         * has nothing to measure. `expect` rejects a non-positive overlap for
         * exactly that reason: a scene that stopped overlapping would
         * otherwise pass forever while testing nothing.
         *
         * The trigger is `on-load` on purpose, matching the sibling contract:
         * a `button`-trigger floating image carries `zIndex: 40` as an INLINE
         * style and is immune to every stylesheet rung, so a scene built on it
         * could not fail.
         */
        {
          type: 'floating-image',
          column: 'left',
          settings: { ...PICTURE, size: '60', trigger: 'on-load', horizontalOffset: '200' },
        },
        { type: 'text', column: 'left', text: '<p>Readable</p>', settings: {} },
        { type: 'text', column: 'right', text: '<p>Untouched</p>', settings: {} },
      ],
    },
    selector: '.builder-preview-column-layered',
    read: ['position'],
    probes: {
      overhang: {
        subject: '.builder-preview-module-overlay-flow .builder-preview-image-shell',
        against: '.builder-preview-column:not(.builder-preview-column-layered)',
      },
    },
    expect(sample) {
      const probe = sample.probes?.overhang;
      if (!probe) {
        return 'no probe was taken — the contract measured nothing, which cannot verify anything.';
      }
      if (probe.missing) {
        return `the probe could not find \`${probe.missing}\` on the page, so the elements this ` +
          'contract compares were never both rendered. A `floating-image` whose trigger is not ' +
          '`button` mounts inside `.builder-preview-module-overlay-flow`; if that stopped being true, ' +
          'this contract is aiming at the wrong element and can no longer fail for the right reason.';
      }
      /*
       * THE UNFALSIFIABILITY GUARD, and it is the first thing checked rather
       * than the last. If the image no longer crosses into the next column —
       * a changed viewport, a changed default size, a changed gutter — then
       * the probe point lands where neither element is, whatever it hits is
       * meaningless, and a green run here would mean nothing at all. Three of
       * the assertions on this ticket turned out to be unfalsifiable; this is
       * the shape they all had.
       */
      if (!(probe.overlap > 0)) {
        return 'the floating image does not overhang into the next column at all in this scene ' +
          `(image ${probe.subjectBox.left}-${probe.subjectBox.right}, next column starts at ` +
          `${probe.againstBox.left}), so there is no overlap to probe and this contract cannot say ` +
          'anything. Push `horizontalOffset` until it crosses the gutter again — a scene that does ' +
          'not overlap passes forever while testing nothing.';
      }
      if (probe.onAgainst && !probe.onSubject) {
        return `where the floating image hangs into the next column, the browser reports \`` +
          `${probe.hit}\` on top at ${probe.point.x},${probe.point.y} — the NEXT COLUMN is painting ` +
          'over the decor. The image has not moved and its z-index has not changed; setting a tint on ' +
          'this cell shut the decor inside the cell\'s stacking context, where its 40 no longer ' +
          'outranks the column beside it. A floating image is supposed to hang out of its column — ' +
          'that is what `horizontalOffset` is for — so this makes the overlay setting silently ' +
          're-stack decor the operator arranged before it existed.';
      }
      if (!probe.onSubject) {
        return `neither the floating image nor the next column is on top at ` +
          `${probe.point.x},${probe.point.y} — the browser reports \`${probe.hit}\`. Something ` +
          'else is covering the overlap, so this scene is not measuring the thing it was built for.';
      }
      return null;
    },
  },
  /*
   * SQUARE BOTTOM WHEN OPEN (navLinkRadiusTopOnly) — measured BOTH ways.
   *
   * Operator, 2026-09-03: *"I want a radius control for the main menu item
   * containers e.g. Pickleball. The radius should only appear on the top side
   * of the container, which means the connection to the dropdown container
   * needs to account for that."*
   *
   * These are the first contracts here to use `hover`. The whole feature lives
   * in a state no static frame contains — the item changes shape only while
   * its own dropdown is open — so without it the honest options were a unit
   * test on a variable, or an assertion pointed at a `display: none` panel
   * that the harness rightly refuses to measure.
   *
   * The OFF contract is the more valuable of the two. This control ships off
   * and its blast radius is the main menu of every published tenant page, so
   * "an untouched menu is unmoved" is the claim that actually matters — and it
   * rests on getNavModuleStyle emitting no new variable while three CSS rules
   * fall back to today's value. That is two files agreeing about a fallback
   * chain, which holds right up until somebody edits one of them.
   */
  {
    id: 'nav-open-item-keeps-all-four-corners-by-default',
    why:
      'The "Square bottom when open" control ships OFF, and the argument that it is safe to add at ' +
      'all is that a menu which has never seen it renders exactly as before. That argument spans a ' +
      'TypeScript emitter and two stylesheets — nothing else in the repo fails when one of them ' +
      'drifts. This reads the open menu item out of a real browser and fails the moment the default ' +
      'stops being the old rendering.',
    module: {
      type: 'navigation',
      settings: {
        navItems: JSON.stringify([
          { id: 'home', label: 'Home', href: '/' },
          { id: 'play', label: 'Pickleball', href: '/pickleball' },
          { id: 'p1', label: 'Leagues', href: '/leagues', parentId: 'play' },
          { id: 'p2', label: 'Clinics', href: '/clinics', parentId: 'play' },
        ]),
        navBorderRadius: '18',
        navDropdownRadius: '20',
      },
    },
    hover: '.site-nav-dropdown > .site-nav-dropdown-trigger',
    selector: '.site-nav-dropdown > .site-nav-dropdown-trigger',
    read: ['borderTopLeftRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius'],
    expect(sample) {
      const top = sample.styles.borderTopLeftRadius;
      const bottomLeft = sample.styles.borderBottomLeftRadius;
      const bottomRight = sample.styles.borderBottomRightRadius;
      if (top !== '18px') {
        return `the open menu item renders a ${top} top corner with Link Radius set to 18 — the ` +
          'control has reached the top of the pill, which it must never touch.';
      }
      if (bottomLeft !== '18px' || bottomRight !== '18px') {
        return `with "Square bottom when open" OFF the open menu item renders bottom corners of ` +
          `${bottomLeft} / ${bottomRight}, and Link Radius is 18. Both must be 18px: the control is ` +
          'off, so this menu has to look exactly as it did before the control existed. Every live ' +
          'tenant menu just changed shape.';
      }
      return null;
    },
  },

  {
    id: 'nav-open-item-squares-its-bottom-corners-when-asked',
    why:
      'An open item and the panel hanging under it read as two rounded pills stacked on top of each ' +
      'other. Squaring the item\'s bottom two corners is the half of the fix a visitor actually ' +
      'looks at, and it exists only while the dropdown is open — so it is invisible to every other ' +
      'check in this repo. The top corners are asserted alongside it, because a control that squared ' +
      'the whole pill would satisfy a bottom-only assertion and be plainly wrong.',
    module: {
      type: 'navigation',
      settings: {
        navItems: JSON.stringify([
          { id: 'home', label: 'Home', href: '/' },
          { id: 'play', label: 'Pickleball', href: '/pickleball' },
          { id: 'p1', label: 'Leagues', href: '/leagues', parentId: 'play' },
          { id: 'p2', label: 'Clinics', href: '/clinics', parentId: 'play' },
        ]),
        navBorderRadius: '18',
        navDropdownRadius: '20',
        navLinkRadiusTopOnly: 'true',
      },
    },
    hover: '.site-nav-dropdown > .site-nav-dropdown-trigger',
    selector: '.site-nav-dropdown > .site-nav-dropdown-trigger',
    read: ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius'],
    expect(sample) {
      const { borderTopLeftRadius: tl, borderTopRightRadius: tr } = sample.styles;
      const { borderBottomLeftRadius: bl, borderBottomRightRadius: br } = sample.styles;
      if (bl !== '0px' || br !== '0px') {
        return `with "Square bottom when open" ON the open menu item still rounds its bottom corners ` +
          `(${bl} / ${br}). The item and the panel under it still read as two stacked pills, which ` +
          'is the exact thing the control was added to fix — so it appears to do nothing.';
      }
      if (tl !== '18px' || tr !== '18px') {
        return `the item squared its TOP corners too (${tl} / ${tr}), with Link Radius set to 18. ` +
          'The operator asked for the radius to remain "only on the top side"; squaring all four ' +
          'turns his menu into rectangles.';
      }
      return null;
    },
  },

  {
    id: 'nav-open-dropdown-panel-squares-its-top-edge-to-meet-the-item',
    why:
      'The other half of the same join. Squaring the item alone leaves the panel with a rounded lip ' +
      'under a square edge, which reads as a rendering fault rather than as one shape — and the ' +
      'panel is styled in a different stylesheet from the item, so the two halves can drift apart ' +
      'independently. That is the bug this module has already had twice: the builder and the live ' +
      'site disagreeing about what one control does.',
    module: {
      type: 'navigation',
      settings: {
        navItems: JSON.stringify([
          { id: 'home', label: 'Home', href: '/' },
          { id: 'play', label: 'Pickleball', href: '/pickleball' },
          { id: 'p1', label: 'Leagues', href: '/leagues', parentId: 'play' },
          { id: 'p2', label: 'Clinics', href: '/clinics', parentId: 'play' },
        ]),
        navBorderRadius: '18',
        navDropdownRadius: '20',
        navLinkRadiusTopOnly: 'true',
      },
    },
    hover: '.site-nav-dropdown > .site-nav-dropdown-trigger',
    selector: '.site-nav-dropdown-menu',
    read: ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'display'],
    expect(sample) {
      if (sample.styles.display === 'none') {
        return 'the dropdown panel is still closed while its trigger is hovered, so nothing about the ' +
          'join was measured. Fix the scene, never the assertion.';
      }
      const { borderTopLeftRadius: tl, borderTopRightRadius: tr } = sample.styles;
      if (tl !== '0px' || tr !== '0px') {
        return `the panel keeps rounded top corners (${tl} / ${tr}) while the item above it is ` +
          'squared, so the join has a lip and the two shapes still do not read as one.';
      }
      if (sample.styles.borderBottomLeftRadius !== '20px') {
        return `the panel squared its BOTTOM corners too ` +
          `(${sample.styles.borderBottomLeftRadius}), with Panel Radius set to 20. Only the top edge ` +
          "meets the item — squaring the bottom throws away the operator's Panel Radius where it is " +
          'still visible.';
      }
      return null;
    },
  },

  /*
   * AN IMPORTED MENU ON ITS OWN THEME — 86bctde8c.
   *
   * Alphire's import, 2026-10-27: the Top Menu came out as an empty white bar.
   * Its theme says header #000000 with header text #ffffff; the menu set
   * neither colour, so the links took the white header text while the bar
   * stayed transparent over the white page. Nothing measured the link against
   * what was actually behind it.
   */
  {
    id: 'theme-following-menu-paints-its-bar-in-the-theme-header-colour',
    why:
      'A menu with no Text Color takes the theme\'s header text, which is chosen for the theme\'s ' +
      'header colour. If the bar is not painted in that colour, a dark-header theme draws white ' +
      'links on the white page and the menu reads as an empty bar (Alphire, 86bctde8c). This reads ' +
      'the bar\'s fill and a link\'s colour out of a real browser.',
    section: {
      layout: 'single',
      themeRolePalette: {
        surface: '#ffffff', surfaceText: '#000000',
        header: '#000000', headerText: '#ffffff',
      },
      modules: [{
        type: 'navigation',
        settings: {
          navItems: JSON.stringify([
            { id: 'home', label: 'Home', href: '#home' },
            { id: 'services', label: 'Services', href: '#services' },
          ]),
          navDirection: 'horizontal',
          menuLocation: 'primary',
          navAlignment: 'center',
        },
      }],
    },
    selector: '.site-nav',
    read: ['backgroundColor'],
    series: { count: 1, everyMs: 0, read: ['color'], selectors: { link: '.site-nav .site-nav-link' } },
    expect(sample) {
      const link = sample.series?.[0]?.link;
      if (!link) return 'no menu link was found, so there was no text to measure. Fix the scene.';
      const text = parseRgb(link.color);
      const fill = parseRgb(sample.styles.backgroundColor);
      if (!text || !fill) return `could not read the colours (link ${link.color}, bar ${sample.styles.backgroundColor}).`;
      if (link.color !== 'rgb(255, 255, 255)') {
        return `the link is ${link.color}, not the theme's header text #ffffff — the scene is not the one ` +
          'that broke. Fix the scene, never the assertion.';
      }
      if (sample.styles.backgroundColor !== 'rgb(0, 0, 0)') {
        return `the bar is ${sample.styles.backgroundColor}, not the theme's header colour #000000, so the ` +
          'white header-text links sit on whatever is behind them — on a white page, an empty white bar (86bctde8c).';
      }
      const ratio = contrastRatio(text, fill);
      return ratio >= 4.5 ? null : `the link ${link.color} on the bar ${sample.styles.backgroundColor} is ${ratio.toFixed(2)}:1.`;
    },
  },
  {
    id: 'menu-with-its-own-text-colour-keeps-a-clear-bar-on-a-themed-page',
    why:
      'The other half of 86bctde8c. A menu that chose its own Text Color was designed over whatever ' +
      'is behind it — Dane of Earth\'s white links over a navy row and over a hero photo. Painting the ' +
      'theme\'s header colour into that bar would cover the photo, so it must stay transparent.',
    section: {
      layout: 'single',
      themeRolePalette: {
        surface: '#ffffff', surfaceText: '#000000',
        header: '#021b49', headerText: '#ffffff',
      },
      modules: [{
        type: 'navigation',
        settings: {
          navItems: JSON.stringify([{ id: 'home', label: 'Home', href: '#home' }]),
          navColor: '#ffffff',
        },
      }],
    },
    selector: '.site-nav',
    read: ['backgroundColor'],
    expect(sample) {
      const fill = parseRgb(sample.styles.backgroundColor);
      if (!fill) return `could not read the bar's fill (${sample.styles.backgroundColor}).`;
      return fill.a === 0 ? null : `a menu with its own Text Color has a bar of ${sample.styles.backgroundColor}; it ` +
        'should stay transparent so the row (or photo) it was designed over shows through.';
    },
  },

  /*
   * DROP-DOWN LINKS THAT VANISH — 86bcgddcy.
   *
   * daneofearth.starcaster.pro, 2026-10-10: hovering "Projects" opened a blank
   * white box. The links were there, drawn in the menu's white text on the
   * panel's white fill, and the builder's swatch had been showing a dark slate
   * for that empty field the whole time. Nothing measured the colour a
   * sub-link actually paints against the panel behind it.
   */
  {
    id: 'nav-dropdown-links-stay-readable-on-a-white-text-menu',
    why:
      'A menu with white text over a dark header is the common case, and the drop-down panel fills ' +
      'white by default. With the panel\'s own Text Color left empty, the sub-links used to inherit ' +
      'the menu\'s white and disappear — a visitor sees an empty box and reads the menu as broken. ' +
      'This reads the sub-link\'s colour and the panel\'s fill out of a real browser and fails ' +
      'when the two are indistinguishable.',
    module: {
      type: 'navigation',
      settings: {
        navItems: NAV_SUBMENU_ITEMS,
        navColor: '#ffffff',
      },
    },
    hover: '.site-nav-dropdown > .site-nav-dropdown-trigger',
    selector: '.site-nav-dropdown-menu',
    read: ['display', 'backgroundColor'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['color'],
      selectors: { link: '.site-nav-dropdown-menu .site-nav-dropdown-item' },
    },
    expect(sample) {
      if (sample.styles.display === 'none') {
        return 'the dropdown panel is still closed while its trigger is hovered, so no sub-link was ' +
          'measured. Fix the scene, never the assertion.';
      }
      const link = sample.series?.[0]?.link;
      if (!link) return 'no sub-link was found inside the open panel — the contract measured nothing.';
      const text = parseRgb(link.color);
      const fill = parseRgb(sample.styles.backgroundColor);
      if (!text || !fill) {
        return `could not read the colours (text ${link.color}, panel ${sample.styles.backgroundColor}).`;
      }
      if (fill.a < 0.5) {
        return `the panel fill reads as ${sample.styles.backgroundColor}, mostly see-through, so a ` +
          'contrast against it says nothing about what a visitor sees. Fix the scene.';
      }
      const ratio = contrastRatio(text, fill);
      if (ratio < 3) {
        return `a sub-link paints ${link.color} on a panel of ${sample.styles.backgroundColor} — a ` +
          `contrast of ${ratio.toFixed(2)}:1. With Main Menu text set to white and the panel's own ` +
          'Text Color left empty, the drop-down opens as a blank box (86bcgddcy).';
      }
      return null;
    },
  },

  /*
   * ...AND THE ONE UNDER THE MOUSE — 86bcgddcy, round 2.
   *
   * The same site, 4:18pm the same day: with a dark Panel Text Color set, the
   * links showed at rest and each one turned white the moment the pointer
   * reached it. A sub-link carries `.site-nav-link`, so it hovered in the
   * BAR's Hover Text — white, chosen for a dark header — on the white panel.
   * The contract above reads a resting link and could never see it.
   */
  {
    id: 'nav-dropdown-hovered-link-stays-readable-on-a-white-text-menu',
    why:
      'Main Menu Hover Text is picked for the bar, which is usually dark; the drop-down panel is ' +
      'white by default. A hovered sub-link took the bar\'s colour, so on a white-text menu every ' +
      'link vanished as the visitor pointed at it. This opens the panel, puts the real pointer on a ' +
      'sub-link, and fails when its text cannot be told from what is behind it.',
    module: {
      type: 'navigation',
      settings: {
        navItems: NAV_SUBMENU_ITEMS,
        navColor: '#ffffff',
        navHoverColor: '#ffffff',
      },
    },
    hover: [
      '.site-nav-dropdown > .site-nav-dropdown-trigger',
      '.site-nav-dropdown-menu .site-nav-dropdown-item',
    ],
    selector: '.site-nav-dropdown-menu',
    read: ['display', 'backgroundColor'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['color', 'backgroundColor'],
      // `:hover` in the selector, so a pointer that slipped off the link
      // finds nothing instead of measuring a resting one.
      selectors: { link: '.site-nav-dropdown-menu .site-nav-dropdown-item:hover' },
    },
    expect(sample) {
      if (sample.styles.display === 'none') {
        return 'the dropdown panel closed when the pointer moved onto a sub-link, so no hovered ' +
          'link was measured. Fix the scene, never the assertion.';
      }
      const link = sample.series?.[0]?.link;
      if (!link) {
        return 'no sub-link is under the pointer — the contract measured nothing. Fix the scene.';
      }
      const text = parseRgb(link.color);
      const own = parseRgb(link.backgroundColor);
      const panel = parseRgb(sample.styles.backgroundColor);
      if (!text || !panel) {
        return `could not read the colours (text ${link.color}, panel ${sample.styles.backgroundColor}).`;
      }
      // What is actually behind the text: the link's hover fill when it is
      // solid, the panel when it is not.
      const behind = own && own.a >= 0.5 ? own : panel;
      if (behind.a < 0.5) {
        return `what is behind the hovered link reads as see-through (${link.backgroundColor} on ` +
          `${sample.styles.backgroundColor}), so a contrast against it says nothing. Fix the scene.`;
      }
      const ratio = contrastRatio(text, behind);
      if (ratio < 3) {
        return `a hovered sub-link paints ${link.color} on ${behind === own ? link.backgroundColor : sample.styles.backgroundColor} — ` +
          `a contrast of ${ratio.toFixed(2)}:1. With Main Menu text and Hover Text set to white, the ` +
          'link disappears the moment the visitor points at it (86bcgddcy).';
      }
      return null;
    },
  },

  /*
   * ...BUT NOT ON A PHONE — 86bcgddcy, round 3.
   *
   * Below 720px there is no white panel: legacy.css turns the drop-down into a
   * transparent accordion on the header, so the sub-links sit beside the
   * top-level links. The contrast guard above judged them against the white
   * panel anyway and drew them #334861 — dark slate on a dark header, measured
   * at 390px in review. Here they must match the top-level links.
   */
  {
    id: 'nav-dropdown-links-follow-the-menu-on-a-phone',
    why:
      'On a phone the drop-down is an in-flow list on the header, not a white panel. A white-text ' +
      'menu that leaves the panel colours empty must draw its sub-links white like the top-level ' +
      'links; the desktop contrast guard drew them dark, unreadable on a dark header. This opens the ' +
      'hamburger at 390px and compares a sub-link with a top-level link.',
    module: {
      type: 'navigation',
      settings: {
        navItems: NAV_SUBMENU_ITEMS,
        navColor: '#ffffff',
        navHoverColor: '#ffffff',
      },
    },
    emulate: { viewport: { width: 390, height: 844 } },
    click: '.site-nav-toggle',
    selector: '.site-nav-dropdown-menu',
    read: ['display', 'backgroundColor'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['color'],
      selectors: {
        top: '.site-nav-items > .site-nav-link',
        sub: '.site-nav-dropdown-menu .site-nav-dropdown-item',
      },
    },
    expect(sample) {
      if (sample.styles.display === 'none') {
        return 'the drop-down list is hidden after opening the hamburger, so no sub-link was measured. ' +
          'Fix the scene, never the assertion.';
      }
      const bg = parseRgb(sample.styles.backgroundColor);
      if (bg && bg.a >= 0.5) {
        return `the drop-down draws a fill (${sample.styles.backgroundColor}) at 390px — this contract ` +
          'assumes the phone accordion has none. Fix the scene, or the contract no longer measures a phone.';
      }
      const { top, sub } = sample.series?.[0] || {};
      if (!top || !sub) return 'a top-level link or a sub-link was not found in the open phone menu — measured nothing.';
      if (top.color !== sub.color) {
        return `on a phone a sub-link paints ${sub.color} while the top-level links paint ${top.color}. ` +
          'There is no panel there, so the sub-links sit on the header and must follow the menu ' +
          '(86bcgddcy, round 3).';
      }
      return null;
    },
  },

  {
    id: 'nav-dropdown-hovered-link-follows-the-menu-on-a-phone',
    why:
      'The hovered half of the phone case: a sub-link under the finger or pointer on a phone sits on ' +
      'the header, so it takes the menu\'s Hover Text, not the colour the desktop guard picks for ' +
      'a white panel.',
    module: {
      type: 'navigation',
      settings: {
        navItems: NAV_SUBMENU_ITEMS,
        navColor: '#ffffff',
        navHoverColor: '#ffffff',
      },
    },
    emulate: { viewport: { width: 390, height: 844 } },
    click: '.site-nav-toggle',
    hover: '.site-nav-dropdown-menu .site-nav-dropdown-item',
    selector: '.site-nav-dropdown-menu',
    read: ['display'],
    series: {
      count: 1,
      everyMs: 0,
      read: ['color'],
      selectors: { link: '.site-nav-dropdown-menu .site-nav-dropdown-item:hover' },
    },
    expect(sample) {
      const link = sample.series?.[0]?.link;
      if (!link) return 'no sub-link is under the pointer in the open phone menu — measured nothing. Fix the scene.';
      if (link.color !== 'rgb(255, 255, 255)') {
        return `on a phone a hovered sub-link paints ${link.color}, not the menu's white Hover Text. ` +
          'There is no panel behind it there (86bcgddcy, round 3).';
      }
      return null;
    },
  },

  /*
   * A COLUMN'S BORDER STYLE — 86bc16vve.
   *
   * `buildBuilderColumnStyle` wrote the border as `${width}px solid ${color}`
   * with `solid` as a literal and never read `cellBorderStyle` at all. The
   * Builder's own column card DID read it, so the editor showed a dashed
   * border while the page rendered a solid one — the operator was styling
   * against a picture that was not what a visitor would get.
   *
   * Three contracts because the dropdown makes three distinct promises and the
   * old code broke all three in different ways: Dashed and Dotted were painted
   * as Solid, and None was ignored entirely because the WIDTH alone decided
   * whether to draw anything.
   */
  {
    id: 'column-border-style-dashed-renders-dashed',
    why:
      'The Border Style dropdown offers Dashed and the page rendered solid, because the renderer had ' +
      'the word "solid" hard-coded. The editor honoured the setting, so this disagreed with the one ' +
      'picture the operator was actually looking at while building.',
    section: {
      layout: 'single',
      modules: [{ type: 'heading', text: 'A column with a dashed border', settings: {} }],
      cellBorderWidth: { main: '4' },
      cellBorderColor: { main: '#ff0000' },
      cellBorderStyle: { main: 'dashed' },
    },
    selector: '.builder-preview-column',
    read: ['borderTopStyle', 'borderTopWidth'],
    expect(sample) {
      const { borderTopStyle: style, borderTopWidth: width } = sample.styles;
      if (style !== 'dashed') {
        return `a column set to Border Style = Dashed rendered a ${style} border. The Builder's own ` +
          'column card shows it dashed, so the editor and the page disagree about what the operator built.';
      }
      if (width !== '4px') {
        return `the dashed border rendered ${width} wide with Border Width set to 4 — reading the style ` +
          'must not disturb the width beside it.';
      }
      return null;
    },
  },
  {
    id: 'column-border-style-dotted-renders-dotted',
    why:
      'Dotted is the other half of the same literal. Asserting only Dashed would pass on a fix that ' +
      'hard-coded "dashed" in place of "solid", which is the same defect wearing a different word.',
    section: {
      layout: 'single',
      modules: [{ type: 'heading', text: 'A column with a dotted border', settings: {} }],
      cellBorderWidth: { main: '4' },
      cellBorderColor: { main: '#ff0000' },
      cellBorderStyle: { main: 'dotted' },
    },
    selector: '.builder-preview-column',
    read: ['borderTopStyle'],
    expect(sample) {
      return sample.styles.borderTopStyle === 'dotted'
        ? null
        : `a column set to Border Style = Dotted rendered a ${sample.styles.borderTopStyle} border.`;
    },
  },
  {
    id: 'column-border-style-none-draws-no-border-even-with-a-width',
    why:
      'The nastiest of the three: the renderer decided whether to draw a border from the WIDTH alone, ' +
      'so None with a width still drew a solid line. The settings panel greys Width and Colour out ' +
      'when None is chosen, so the panel was already promising a border that the page then drew anyway.',
    section: {
      layout: 'single',
      modules: [{ type: 'heading', text: 'A column with no border', settings: {} }],
      cellBorderWidth: { main: '5' },
      cellBorderColor: { main: '#ff0000' },
      cellBorderStyle: { main: 'none' },
    },
    selector: '.builder-preview-column',
    read: ['borderTopStyle', 'borderTopWidth'],
    expect(sample) {
      const { borderTopStyle: style, borderTopWidth: width } = sample.styles;
      // A browser reports width 0px whenever the style is none, so the style is
      // the fact worth reading; the width is asserted too because "none" must
      // mean nothing is painted, not merely that it is painted invisibly.
      if (style !== 'none') {
        return `a column set to Border Style = None with a Border Width of 5 rendered a ${style} ` +
          `border ${width} wide. None must mean no border at all, whatever the width says.`;
      }
      if (width !== '0px') {
        return `Border Style = None rendered no line but still reserved ${width} of border box, which ` +
          'moves the column\'s contents exactly as a visible border would.';
      }
      return null;
    },
  },
  /*
   * GALAXY (task 86bc7f5hg). A canvas paints pixels that no computed style can
   * see, so the module publishes two facts on the element instead:
   * `data-galaxy-count` (how many stars it actually generated) and
   * `data-galaxy-frame` (a counter that goes up once per drawn frame). The
   * series reader's `attrs` exists to watch the second one move.
   */
  {
    id: 'galaxy-draws-a-canvas',
    why:
      'The module\'s whole output is one canvas. A canvas of zero width or height draws nothing and ' +
      'errors nothing — the page would simply have no galaxy on it — and `data-galaxy-count` is only ' +
      'written once the renderer has measured the box and generated its stars, so its presence proves ' +
      'the runtime got that far, not merely that React rendered a tag.',
    module: { type: 'galaxy', settings: {} },
    selector: 'canvas[data-galaxy-count]',
    series: { count: 1, everyMs: 0, read: [], attrs: ['data-galaxy-count'], selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      if (!(sample.box.width > 0 && sample.box.height > 0)) {
        return `the galaxy canvas is ${sample.box.width}×${sample.box.height} — nothing can be drawn into it.`;
      }
      const count = Number(sample.series?.[0]?.canvas?.['data-galaxy-count']);
      if (!(count > 0)) {
        return `the canvas reports data-galaxy-count="${sample.series?.[0]?.canvas?.['data-galaxy-count']}" — no stars were generated.`;
      }
      return null;
    },
  },

  {
    id: 'galaxy-keeps-drawing-frames',
    why:
      'A class name is not a rendering, and neither is a canvas: one still frame looks exactly like a ' +
      'galaxy until somebody watches it for a second. This samples the frame counter five times over ' +
      'half a second and fails unless it goes up every time — a loop that drew once and stopped, or ' +
      'never started, is the failure this exists for.',
    module: { type: 'galaxy', settings: {} },
    selector: 'canvas[data-galaxy-count]',
    series: { count: 5, everyMs: 125, read: [], attrs: ['data-galaxy-frame'], selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const frames = (sample.series || []).map((f) => Number(f.canvas?.['data-galaxy-frame']));
      if (frames.length < 5 || frames.some((n) => !Number.isFinite(n))) {
        return `the frame counter could not be read on every sample (${frames.join(', ')}) — nothing was watched.`;
      }
      for (let i = 1; i < frames.length; i += 1) {
        if (!(frames[i] > frames[i - 1])) {
          return `the frame counter read ${frames.join(' → ')} over 500ms — the galaxy stopped drawing ` +
            '(or never started), so the page shows a still picture where a turning galaxy was promised.';
        }
      }
      return null;
    },
  },

  {
    id: 'galaxy-draws-one-frame-under-reduced-motion',
    why:
      'A visitor who asked their device for less motion gets ONE frame — the galaxy, still — and no ' +
      'loop at all. A loop left running for them is invisible to anybody testing with motion on, and ' +
      'it is the accessibility setting most likely to be broken without a soul noticing.',
    module: { type: 'galaxy', settings: {} },
    selector: 'canvas[data-galaxy-count]',
    emulate: { reducedMotion: 'reduce' },
    series: { count: 5, everyMs: 125, read: [], attrs: ['data-galaxy-frame'], selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const frames = (sample.series || []).map((f) => Number(f.canvas?.['data-galaxy-frame']));
      if (frames.length < 5 || frames.some((n) => !Number.isFinite(n))) {
        return `the frame counter could not be read on every sample (${frames.join(', ')}) — nothing was watched.`;
      }
      if (!(frames[0] >= 1)) {
        return `under reduced motion the frame counter reads ${frames[0]} — not even the one still frame was drawn.`;
      }
      if (new Set(frames).size !== 1) {
        return `under reduced motion the frame counter read ${frames.join(' → ')} — the galaxy is still ` +
          'animating for a visitor who asked for less motion.';
      }
      return null;
    },
  },

  {
    id: 'galaxy-star-count-reaches-the-canvas',
    why:
      'Star Count is the panel\'s biggest dial after the preset, and it passes through a device budget ' +
      '(scaleGalaxyCount) on the way to the canvas — the classic place for a control to go dead while ' +
      'the slider still moves. Two galaxies on one page, asked for 1,000 and 3,000 stars: the second ' +
      'must actually generate more. In Place, so both have a box of their own.',
    section: {
      layout: 'single',
      modules: [
        { type: 'galaxy', settings: { placement: 'inline', height: '300', particleCount: '1000' } },
        { type: 'galaxy', settings: { placement: 'inline', height: '300', particleCount: '3000' } },
      ],
    },
    selector: 'canvas[data-galaxy-count]',
    series: {
      count: 1,
      everyMs: 0,
      read: [],
      attrs: ['data-galaxy-count'],
      selectors: {
        few: '.builder-preview-module:nth-child(1 of .builder-preview-module) canvas',
        many: '.builder-preview-module:nth-child(2 of .builder-preview-module) canvas',
      },
    },
    expect(sample) {
      const frame = sample.series?.[0];
      if (!frame?.few || !frame?.many) {
        return 'two galaxy canvases were expected on the page and ' +
          `${[frame?.few, frame?.many].filter(Boolean).length} were found — nothing could be compared.`;
      }
      const few = Number(frame.few['data-galaxy-count']);
      const many = Number(frame.many['data-galaxy-count']);
      if (!(few > 0 && many > few)) {
        return `asked for 1,000 and 3,000 stars, the canvases generated ${few} and ${many} — Star Count ` +
          'is not reaching the page.';
      }
      return null;
    },
  },

  /*
   * Galaxy module 6/6 (task 86bc7f5hp): the galaxy costs nothing where nobody
   * can see it, and less on a phone. Both read attributes the runtime
   * publishes — `data-galaxy-paused` and `data-galaxy-budget` — next to the
   * frame counter and the star count the earlier contracts already watch.
   */
  {
    id: 'galaxy-pauses-out-of-view',
    why:
      'A galaxy scrolled off screen was still drawing sixty frames a second for nobody — on a phone that ' +
      'is the battery and the heat. Scrolled fully out of view, the canvas must say data-galaxy-paused="true" ' +
      'within 500ms and its frame counter must stop; scrolled back, it must say "false" and count again. ' +
      'Spacer sections above and below make the page tall enough to scroll the block away.',
    section: {
      layout: 'single',
      spacers: 2,
      modules: [{ type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'none' } }],
    },
    selector: 'canvas[data-galaxy-count]',
    series: {
      count: 10,
      everyMs: 250,
      // Frames 0–2 with the block in view, 3–6 scrolled to the top (the block
      // sits below the fold), 7–9 back in view.
      scrollTo: [900, 900, 900, 0, 0, 0, 0, 900, 900, 900],
      read: [],
      attrs: ['data-galaxy-frame', 'data-galaxy-paused'],
      selectors: { canvas: 'canvas[data-galaxy-count]' },
    },
    expect(sample) {
      const frames = (sample.series || []).map((f) => ({
        frame: Number(f.canvas?.['data-galaxy-frame']),
        paused: f.canvas?.['data-galaxy-paused'] ?? null,
        top: f.canvas?.top,
      }));
      if (frames.length !== 10 || frames.some((f) => !Number.isFinite(f.frame))) {
        return `the frame counter could not be read across the scroll (${frames.map((f) => f.frame).join(', ')}).`;
      }
      const [, inA, inB, , , gone, goneLater, , backA, backB] = frames;
      if (!(inB.paused === 'false' && inB.frame > inA.frame)) {
        return `in view, the galaxy read paused="${inB.paused}" and frames ${inA.frame} → ${inB.frame} — ` +
          'it was not running before it was scrolled away, so a pause proves nothing.';
      }
      if (gone.paused !== 'true') {
        return `500ms after the block was scrolled out of view (its top at ${Math.round(gone.top)}px) the ` +
          `canvas still read data-galaxy-paused="${gone.paused}" — it never noticed it went off screen.`;
      }
      if (goneLater.frame !== gone.frame) {
        return `out of view and marked paused, the frame counter still went ${gone.frame} → ${goneLater.frame} — ` +
          'the attribute says paused while the galaxy keeps drawing for nobody.';
      }
      if (!(backB.paused === 'false' && backB.frame > backA.frame)) {
        return `scrolled back into view, the galaxy read paused="${backB.paused}" and frames ${backA.frame} → ` +
          `${backB.frame} — it never resumed, so a visitor scrolling back finds a frozen picture.`;
      }
      return null;
    },
  },

  {
    id: 'galaxy-draws-fewer-stars-on-a-phone',
    why:
      'A phone pays for every star, so a viewport under 768px keeps 60% of the count on top of the cut ' +
      'every smaller screen gets for its area. As a Window backdrop on a 390×844 phone, asked for 4,000, ' +
      'the canvas must carry no more than 60% of what the same area would carry on a wide screen — and ' +
      'say why in data-galaxy-budget. Comparing against the area cut alone is the point: the area cut ' +
      'by itself already lowers the count on a phone, so "fewer than 4,000" would pass with the ' +
      'viewport rule deleted.',
    section: {
      layout: 'single',
      modules: [{ type: 'galaxy', settings: { particleCount: '4000', intro: 'none' } }],
    },
    selector: 'canvas[data-galaxy-count]',
    emulate: { viewport: { width: 390, height: 844 } },
    series: {
      count: 1,
      everyMs: 0,
      read: [],
      attrs: ['data-galaxy-count', 'data-galaxy-budget'],
      selectors: { canvas: 'canvas[data-galaxy-count]' },
    },
    expect(sample) {
      const canvas = sample.series?.[0]?.canvas;
      const count = Number(canvas?.['data-galaxy-count']);
      const reason = canvas?.['data-galaxy-budget'] ?? null;
      if (!canvas || !Number.isFinite(count) || !(canvas.width > 0 && canvas.height > 0)) {
        return 'the galaxy canvas or its star count could not be read on the phone-sized page.';
      }
      // What the same box would carry on a wide screen: 4,000 × √(area / 1440×900), never more than asked.
      const wide = Math.min(4000, Math.round(4000 * Math.sqrt((canvas.width * canvas.height) / (1440 * 900))));
      const limit = Math.round(wide * 0.6) + 1;
      if (!(count > 0 && count <= limit)) {
        return `on a 390px-wide screen the canvas (${Math.round(canvas.width)}×${Math.round(canvas.height)}) ` +
          `carries ${count} stars; a wide screen would draw ${wide} in that area and a phone at most ${limit} — ` +
          'the narrow-viewport cut is not reaching the page.';
      }
      if (!['small screen', 'low-power device', 'data saver'].includes(reason)) {
        return `the canvas reports data-galaxy-budget="${reason}" — the Builder note would not say why the ` +
          'count is short.';
      }
      return null;
    },
  },

  /*
   * Galaxy module 5/6 (task 86bc7f5hm): two RENDER DIFFERENTIALS read off the
   * canvas's own pixels (`series.luma`, the mean luminance of every pixel).
   * Each pair is two In Place galaxies identical but for one setting, under
   * reduced motion so each draws exactly one still, fully assembled frame —
   * no twinkle phase or intro moment can make the two differ by accident.
   */
  {
    id: 'galaxy-glow-brightens-the-canvas',
    why:
      'Glow is how far each star\'s halo reaches, and it is drawn into pre-built sprites — the ' +
      'classic place for a slider to go dead while the panel still moves, since no attribute or style ' +
      'changes either way. Glow 0 against Glow 100 must change the canvas\'s brightness.',
    section: {
      layout: 'single',
      modules: [
        { type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'none', glow: '0' } },
        { type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'none', glow: '100' } },
      ],
    },
    selector: 'canvas[data-galaxy-count]',
    emulate: { reducedMotion: 'reduce' },
    series: {
      count: 1,
      everyMs: 0,
      read: [],
      luma: true,
      selectors: {
        low: '.builder-preview-module:nth-child(1 of .builder-preview-module) canvas',
        high: '.builder-preview-module:nth-child(2 of .builder-preview-module) canvas',
      },
    },
    expect(sample) {
      const frame = sample.series?.[0];
      const low = frame?.low?.luma;
      const high = frame?.high?.luma;
      if (!Number.isFinite(low) || !Number.isFinite(high)) {
        return `the two canvases' brightness could not be read (glow 0: ${low}, glow 100: ${high}) — nothing was compared.`;
      }
      if (!(high > low * 1.15 && high - low > 0.5)) {
        return `mean canvas luminance was ${low.toFixed(2)} at Glow 0 and ${high.toFixed(2)} at Glow 100 — ` +
          'Glow is not reaching the picture.';
      }
      return null;
    },
  },

  {
    id: 'galaxy-flare-stars-brighten-the-canvas',
    why:
      'Seven flare stars with four-point streaks are the reference picture\'s signature, and a streak ' +
      'is pixels on a canvas, which no style or attribute can see. Flare Stars 0 against 7 must change ' +
      'the canvas\'s brightness — and so must the streaks on their own, which is why there is a third ' +
      'pair: seven flare stars at full Flare Size with Flare Intensity 100 against 0. Without it this contract passed with the ' +
      'streaks deleted from the engine, because 0 against 7 also moves seven bright round stars, and ' +
      'that alone changed the reading (break test, task 86bc7f5hm).',
    section: {
      layout: 'single',
      modules: [
        { type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'none', flareStars: '0' } },
        { type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'none', flareStars: '7' } },
        // The streak pair runs the streaks at full size and full strength: at the defaults on a 300px
        // card a streak reaches ~11px and seven of them move the mean by ~0.01, too close to nothing
        // to tell a streak from rounding.
        { type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'none', flareStars: '7', flareSize: '100', flareIntensity: '100' } },
        { type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'none', flareStars: '7', flareSize: '100', flareIntensity: '0' } },
      ],
    },
    selector: 'canvas[data-galaxy-count]',
    emulate: { reducedMotion: 'reduce' },
    series: {
      count: 1,
      everyMs: 0,
      read: [],
      luma: true,
      selectors: {
        none: '.builder-preview-module:nth-child(1 of .builder-preview-module) canvas',
        seven: '.builder-preview-module:nth-child(2 of .builder-preview-module) canvas',
        streaked: '.builder-preview-module:nth-child(3 of .builder-preview-module) canvas',
        bare: '.builder-preview-module:nth-child(4 of .builder-preview-module) canvas',
      },
    },
    expect(sample) {
      const frame = sample.series?.[0];
      const none = frame?.none?.luma;
      const seven = frame?.seven?.luma;
      const streaked = frame?.streaked?.luma;
      const bare = frame?.bare?.luma;
      if (![none, seven, streaked, bare].every(Number.isFinite)) {
        return `the four canvases' brightness could not be read (0 flares: ${none}, 7 flares: ${seven}, ` +
          `7 at full streak: ${streaked}, 7 without streaks: ${bare}) — nothing was compared.`;
      }
      if (!(Math.abs(seven - none) > 0.05)) {
        return `mean canvas luminance was ${none.toFixed(3)} with no flare stars and ${seven.toFixed(3)} with ` +
          'seven — Flare Stars is not reaching the picture.';
      }
      if (!(streaked - bare > FLARE_STREAK_MIN_LUMA)) {
        return `mean canvas luminance was ${streaked.toFixed(3)} with seven flare stars at full streak and ` +
          `${bare.toFixed(3)} with the same seven at Flare Intensity 0 — the four-point streaks are not reaching the picture.`;
      }
      return null;
    },
  },

  {
    id: 'galaxy-shows-its-poster-under-reduced-motion',
    why:
      'With a poster set, a visitor who asked for less motion gets the poster picture in the canvas\'s ' +
      'place — the operator chose that picture for exactly them. Read as a presence (the <img>) AND an ' +
      'absence (no canvas), because a poster laid over a still-running canvas would pass the first half.',
    module: { type: 'galaxy', settings: { placement: 'inline', height: '300', posterUrl: BANNER } },
    selector: 'img[data-galaxy-poster]',
    emulate: { reducedMotion: 'reduce' },
    series: { count: 1, everyMs: 0, read: [], attrs: ['src'], selectors: { poster: 'img[data-galaxy-poster]', canvas: '.builder-galaxy canvas' } },
    expect(sample) {
      const frame = sample.series?.[0];
      if (!(sample.box.width > 0 && sample.box.height > 0)) {
        return `the poster renders at ${sample.box.width}×${sample.box.height} — the visitor sees nothing.`;
      }
      if (frame?.canvas) return 'the poster rendered but the canvas is still on the page beside it.';
      if (!String(frame?.poster?.src || '').includes('starcaster_banner')) {
        return `the poster <img> points at "${frame?.poster?.src}", not the picture the operator chose.`;
      }
      return null;
    },
  },

  /*
   * GALAXY INTERACTION (task 86bc7f5hh). In Place + Drag to Rotate puts a
   * labelled <button> over the canvas; a Window galaxy never gets one, because
   * it sits behind the page and could never be pressed. The absence is paired
   * with the presence so "no button" cannot pass by the module failing to
   * render at all.
   */
  {
    id: 'galaxy-in-place-rotate-has-a-labelled-drag-surface',
    why:
      'An In Place galaxy set to Drag to Rotate must give the visitor something to press: a real ' +
      'button, labelled, covering the canvas. Without it a mouse has nothing to drag and a keyboard ' +
      'has nothing to focus, and the setting does nothing while the panel says it is on.',
    module: { type: 'galaxy', settings: { placement: 'inline', height: '300', interaction: 'rotate' } },
    selector: 'button.galaxy-drag-surface',
    series: {
      count: 1,
      everyMs: 0,
      read: [],
      attrs: ['aria-label', 'type'],
      selectors: { button: 'button.galaxy-drag-surface', canvas: '.builder-galaxy canvas' },
    },
    expect(sample) {
      const frame = sample.series?.[0];
      if (!frame?.canvas) return 'the drag button rendered but there is no galaxy canvas under it.';
      const label = String(frame?.button?.['aria-label'] || '');
      if (!/rotate the galaxy/i.test(label)) {
        return `the drag button's aria-label is "${label}" — a screen reader would not say what it does.`;
      }
      if (frame?.button?.type !== 'button') {
        return `the drag button is type="${frame?.button?.type}" — inside a form it would submit it.`;
      }
      if (!(sample.box.height >= 290)) {
        return `the drag button is ${sample.box.width}×${sample.box.height}, not covering the 300px galaxy.`;
      }
      return null;
    },
  },
  {
    id: 'galaxy-window-tilt-has-no-drag-surface',
    why:
      'A Window galaxy sits behind the whole page at z-index -9999, so a button over it could never ' +
      'be pressed — and one lifted above the page would swallow every click on it. Tilt reads the ' +
      'cursor from the document instead. Paired with the presence contract above.',
    module: { type: 'galaxy', settings: { placement: 'window', interaction: 'tilt' } },
    selector: '.galaxy-drag-surface',
    absent: true,
  },
  /*
   * IN PLACE TILT (task 86bcgjr0w). Tilt with Cursor is offered In Place too,
   * measured across the block. No drag surface (a click must fall through to
   * the link hotspot), and the cursor walked to the block's right edge, its
   * left edge, then off it must carry the published yaw right, left, and back.
   */
  {
    id: 'galaxy-in-place-tilt-has-no-drag-surface',
    why:
      'An In Place galaxy set to Tilt with Cursor reads the cursor from the document, so it needs ' +
      'nothing to press — and a button over it would swallow the click meant for the link hotspot. ' +
      'Paired with galaxy-in-place-rotate-has-a-labelled-drag-surface.',
    module: { type: 'galaxy', settings: { placement: 'inline', height: '300', interaction: 'tilt' } },
    selector: '.galaxy-drag-surface',
    absent: true,
  },
  {
    id: 'galaxy-in-place-tilt-follows-the-cursor',
    why:
      'Tilt with Cursor In Place leans the galaxy toward the pointer as it crosses the block, and ' +
      'eases it back to rest once the pointer leaves. Before task 86bcgjr0w the cursor listener ran ' +
      'only for a Window galaxy, and In Place the yaw stayed at 0 whatever the mouse did. Read off the ' +
      'yaw the canvas publishes, at each stop of a real mouse path: right edge, left edge, then 150px ' +
      'below the block.',
    module: { type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'none', interaction: 'tilt' } },
    selector: 'canvas[data-galaxy-count]',
    pointer: [
      { selector: '.builder-galaxy--inline', at: [0.98, 0.5], waitMs: 50, watch: { selector: 'canvas[data-galaxy-count]', attr: 'data-galaxy-yaw', count: 5, everyMs: 250 } },
      { selector: '.builder-galaxy--inline', at: [0.02, 0.5], waitMs: 50, watch: { selector: 'canvas[data-galaxy-count]', attr: 'data-galaxy-yaw', count: 5, everyMs: 250 } },
      { selector: '.builder-galaxy--inline', at: [0.5, 1.5], waitMs: 50, watch: { selector: 'canvas[data-galaxy-count]', attr: 'data-galaxy-yaw', count: 9, everyMs: 250 } },
    ],
    expect(sample) {
      const [right, left, away] = (sample.pointer || []).map((seen) => seen.map(Number));
      if (![right, left, away].every((seen) => seen && seen.length && seen.every(Number.isFinite))) {
        return `the yaw could not be read at every stop of the cursor path (${JSON.stringify(sample.pointer)}) — nothing was watched.`;
      }
      if (!right.some((n) => n > 0.15)) {
        return `with the cursor at the block's right edge the yaw read ${right.join(' → ')} over a second — ` +
          'it should rise above 0.15, so the galaxy is not leaning toward the cursor.';
      }
      if (!left.some((n) => n < -0.15)) {
        return `with the cursor at the block's left edge the yaw read ${left.join(' → ')} over a second — ` +
          'it should fall below -0.15.';
      }
      if (!away.some((n) => Math.abs(n) < 0.05)) {
        return `with the cursor 150px below the block the yaw read ${away.join(' → ')} over two seconds — ` +
          'it should ease back under 0.05, so the galaxy does not return to rest when the cursor leaves.';
      }
      return null;
    },
  },
  {
    id: 'galaxy-arrow-key-turns-it',
    why:
      'Each arrow-key press turns the galaxy a visible step — the keyboard half of Drag to Rotate. ' +
      'The canvas publishes the yaw it was last drawn at, so the turn is read rather than guessed: ' +
      'ArrowLeft must carry it below zero and keep it there as it eases toward -0.08.',
    module: { type: 'galaxy', settings: { placement: 'inline', height: '300', interaction: 'rotate' } },
    selector: 'canvas[data-galaxy-count]',
    press: { selector: 'button.galaxy-drag-surface', key: 'ArrowLeft' },
    series: { count: 4, everyMs: 150, read: [], attrs: ['data-galaxy-yaw'], selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const yaws = (sample.series || []).map((f) => Number(f.canvas?.['data-galaxy-yaw']));
      if (yaws.length < 4 || yaws.some((n) => !Number.isFinite(n))) {
        return `the yaw could not be read on every sample (${yaws.join(', ')}) — nothing was watched.`;
      }
      const last = yaws[yaws.length - 1];
      if (!(last < -0.04 && last >= -0.0801)) {
        return `after one ArrowLeft the galaxy's yaw read ${yaws.join(' → ')} — it should ease toward ` +
          '-0.08 (one 0.08-radian step), so the key is not turning it.';
      }
      return null;
    },
  },
  {
    id: 'galaxy-reduced-motion-keeps-the-button-but-does-not-animate',
    why:
      'Under reduced motion the drag button still renders, so the page reads the same to a keyboard ' +
      'or screen reader — but pressing an arrow key must not set a still galaxy moving. Watched for ' +
      '300ms after a real ArrowLeft: the frame counter must not move.',
    module: { type: 'galaxy', settings: { placement: 'inline', height: '300', interaction: 'rotate' } },
    selector: 'canvas[data-galaxy-count]',
    emulate: { reducedMotion: 'reduce' },
    press: { selector: 'button.galaxy-drag-surface', key: 'ArrowLeft' },
    series: { count: 4, everyMs: 100, read: [], attrs: ['data-galaxy-frame'], selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const frames = (sample.series || []).map((f) => Number(f.canvas?.['data-galaxy-frame']));
      if (frames.length < 4 || frames.some((n) => !Number.isFinite(n))) {
        return `the frame counter could not be read on every sample (${frames.join(', ')}) — nothing was watched.`;
      }
      if (new Set(frames).size !== 1) {
        return `under reduced motion an ArrowLeft set the frame counter moving (${frames.join(' → ')}) — ` +
          'the galaxy animated for a visitor who asked for less motion.';
      }
      return null;
    },
  },

  /*
   * GALAXY INTRO (task 86bc7f5hj; the fly-in retired for Unfurl and Fade In
   * in task 86bcd9qtc). The runtime publishes how far the intro has got as
   * `data-galaxy-intro`, two decimals: 0 = nothing revealed yet, 1 = the
   * whole galaxy shown. By the time the harness has settled the intro has
   * finished, so the rising contracts restart it with `dispatch` — the same
   * `galaxy:replay` event the Builder's button sends — and watch from there.
   */
  {
    id: 'galaxy-intro-runs',
    why:
      'On load the galaxy unfurls from its core. An intro whose timeline never runs leaves a finished ' +
      'galaxy (or an empty one) and looks like a choice, not a fault. Restarted with galaxy:replay and ' +
      'watched for 1.5s at a 1.2s Intro Length: the progress must start below 0.3, never go backwards, ' +
      'and pass 0.9.',
    module: {
      type: 'galaxy',
      settings: { placement: 'inline', height: '300', intro: 'unfurl', introDelay: '0', introDuration: '1.2' },
    },
    selector: 'canvas[data-galaxy-count]',
    dispatch: 'galaxy:replay',
    series: { count: 11, everyMs: 150, read: [], attrs: ['data-galaxy-intro'], selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const values = (sample.series || []).map((f) => Number(f.canvas?.['data-galaxy-intro']));
      if (values.length < 11 || values.some((n) => !Number.isFinite(n))) {
        return `data-galaxy-intro could not be read on every sample (${values.join(', ')}) — nothing was watched.`;
      }
      if (values[0] >= 0.3) {
        return `right after a replay the intro read ${values[0].toFixed(2)} — it did not restart ` +
          `(${values.join(' → ')}).`;
      }
      for (let i = 1; i < values.length; i += 1) {
        if (values[i] < values[i - 1]) {
          return `the intro went backwards (${values.join(' → ')}).`;
        }
      }
      if (values[values.length - 1] <= 0.9) {
        return `after 1.5s of a 1.2s intro the progress was only ${values[values.length - 1].toFixed(2)} ` +
          `(${values.join(' → ')}) — the galaxy never finished arriving.`;
      }
      return null;
    },
  },
  {
    id: 'galaxy-unfurl-grows-from-the-core',
    why:
      'Unfurl (task 86bcd9qtc) is the galaxy growing outward from its centre, which is what makes it ' +
      'NOT the reference page\'s fly-in. Read off the pixels: early in a 3s unfurl the light must sit in ' +
      'a patch well under 70% as spread out as the finished galaxy\'s, and it must already be lit — ' +
      'an empty canvas would pass "smaller" too. A fly-in from the edges, or a plain fade, starts as ' +
      'spread out as it ends.',
    module: {
      type: 'galaxy',
      settings: { placement: 'inline', height: '400', intro: 'unfurl', introDelay: '0', introDuration: '3', scrollDisperse: 'false' },
    },
    selector: 'canvas[data-galaxy-count]',
    dispatch: 'galaxy:replay',
    series: { count: 9, everyMs: 450, read: [], shape: true, attrs: ['data-galaxy-intro'], selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const frames = (sample.series || []).map((f) => ({
        p: Number(f.canvas?.['data-galaxy-intro']),
        shape: f.canvas?.shape,
      }));
      if (frames.length < 9 || frames.some((f) => !f.shape || !Number.isFinite(f.p))) {
        return 'the canvas shape or the intro progress could not be read on every sample — nothing was watched.';
      }
      const early = frames.find((f) => f.p >= 0.15 && f.p <= 0.4 && f.shape.lit > 0);
      const done = frames[frames.length - 1];
      if (!(done.p >= 0.99)) return `the unfurl had not finished after 3.6s (progress ${done.p}).`;
      if (!early) {
        return `no sample caught the unfurl lit and under way (progress ${frames.map((f) => f.p).join(' → ')}).`;
      }
      const spreadOf = (f) => Math.hypot(f.shape.sx, f.shape.sy);
      const ratio = spreadOf(early) / spreadOf(done);
      if (!(ratio < 0.7)) {
        return `at progress ${early.p.toFixed(2)} the light was already ${(ratio * 100).toFixed(0)}% as spread out as ` +
          'the finished galaxy — it is not growing from the core.';
      }
      return null;
    },
  },
  {
    id: 'galaxy-fade-in-keeps-its-shape',
    why:
      'Fade In (task 86bcd9qtc) brightens the whole galaxy in place: the pair of Unfurl above. Early in ' +
      'a 3s fade the light must be dimmer than the finished galaxy but already spread over at least 85% ' +
      'of its extent — if Fade In were wired to the unfurl wave, it would start as a small patch.',
    module: {
      type: 'galaxy',
      settings: { placement: 'inline', height: '400', intro: 'fade', introDelay: '0', introDuration: '3', scrollDisperse: 'false' },
    },
    selector: 'canvas[data-galaxy-count]',
    dispatch: 'galaxy:replay',
    series: { count: 9, everyMs: 450, read: [], shape: true, luma: true, attrs: ['data-galaxy-intro'], selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const frames = (sample.series || []).map((f) => ({
        p: Number(f.canvas?.['data-galaxy-intro']),
        shape: f.canvas?.shape,
        luma: f.canvas?.luma,
      }));
      if (frames.length < 9 || frames.some((f) => !f.shape || !Number.isFinite(f.p) || !Number.isFinite(f.luma))) {
        return 'the canvas shape, brightness or intro progress could not be read on every sample — nothing was watched.';
      }
      const early = frames.find((f) => f.p >= 0.2 && f.p <= 0.45 && f.shape.lit > 0);
      const done = frames[frames.length - 1];
      if (!(done.p >= 0.99)) return `the fade had not finished after 3.6s (progress ${done.p}).`;
      if (!early) return `no sample caught the fade lit and under way (progress ${frames.map((f) => f.p).join(' → ')}).`;
      if (!(early.shape.lit < done.shape.lit * 0.8)) {
        return `at progress ${early.p.toFixed(2)} the galaxy was already as bright as when finished — nothing faded in.`;
      }
      const spreadOf = (f) => Math.hypot(f.shape.sx, f.shape.sy);
      const ratio = spreadOf(early) / spreadOf(done);
      if (!(ratio >= 0.85)) {
        return `at progress ${early.p.toFixed(2)} the light covered only ${(ratio * 100).toFixed(0)}% of the finished ` +
          'spread — Fade In is growing from the core instead of brightening in place.';
      }
      return null;
    },
  },
  {
    id: 'galaxy-intro-skipped-under-reduced-motion',
    why:
      'A visitor who asked for less motion gets the galaxy already whole: no intro, and a replay does ' +
      'nothing. The same restart as above, under reduced motion — the progress must read 1.00 on every ' +
      'sample.',
    module: {
      type: 'galaxy',
      settings: { placement: 'inline', height: '300', intro: 'unfurl', introDelay: '0', introDuration: '1.2' },
    },
    selector: 'canvas[data-galaxy-count]',
    emulate: { reducedMotion: 'reduce' },
    dispatch: 'galaxy:replay',
    series: { count: 5, everyMs: 150, read: [], attrs: ['data-galaxy-intro'], selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const values = (sample.series || []).map((f) => f.canvas?.['data-galaxy-intro']);
      if (values.length < 5) return 'the series did not complete — nothing was watched.';
      if (values.some((v) => v !== '1.00')) {
        return `under reduced motion the intro read ${values.join(' → ')} — the galaxy was held back for a ` +
          'visitor who asked for less motion.';
      }
      return null;
    },
  },
  {
    id: 'galaxy-intro-none-starts-assembled',
    why:
      'Intro set to None means the galaxy is whole on its very first frame. Read once: the progress ' +
      'must be 1.00.',
    module: { type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'none' } },
    selector: 'canvas[data-galaxy-count]',
    series: { count: 1, everyMs: 0, read: [], attrs: ['data-galaxy-intro'], selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const value = sample.series?.[0]?.canvas?.['data-galaxy-intro'];
      return value === '1.00' ? null : `with Intro set to None the first frame read data-galaxy-intro="${value}", not 1.00.`;
    },
  },
  /*
   * WHEN THE INTRO STARTS (task 86bcgjr0h). An In Place galaxy below the fold
   * used to start its clock on mount, so by the time a visitor scrolled to it
   * the intro was long over. While it is out of view the loop is paused and
   * the attribute holds whatever the first frame drew, so "still 0.00 before
   * the scroll" passes on the old code too — the reading that tells them apart
   * is the FIRST one that moves after the scroll: from sight, it starts near
   * 0; from mount, it starts about half way through a 5s intro.
   */
  {
    id: 'galaxy-in-place-intro-waits-for-the-fold',
    why:
      'An In Place galaxy halfway down a page played its entrance while nobody could see it, so a visitor ' +
      'arriving at it found the stars already sitting there (Dane, 2026-10-11, the Dane of Earth home page). ' +
      'Below two spacer sections, left 2s unscrolled: the canvas must read paused and data-galaxy-intro 0.00. ' +
      'Scrolled into view: the first reading that moves must be under 0.20, the rest must rise and reach 0.30 ' +
      'within 2s of a 5s intro.',
    section: {
      layout: 'single',
      spacers: 2,
      modules: [{
        type: 'galaxy',
        settings: { placement: 'inline', height: '300', intro: 'unfurl', introDelay: '0', introDuration: '5', scrollDisperse: 'false', interaction: 'none' },
      }],
    },
    selector: 'canvas[data-galaxy-count]',
    series: {
      count: 12,
      everyMs: 250,
      // Frames 0–2 at the top (the block sits below the fold; with the
      // harness's 1.8s of settling that is over 2s unscrolled), 3–11 in view.
      scrollTo: [0, 0, 0, 900, 900, 900, 900, 900, 900, 900, 900, 900],
      read: [],
      attrs: ['data-galaxy-intro', 'data-galaxy-paused'],
      selectors: { canvas: 'canvas[data-galaxy-count]' },
    },
    expect(sample) {
      const frames = (sample.series || []).map((f) => ({
        intro: f.canvas?.['data-galaxy-intro'] ?? null,
        paused: f.canvas?.['data-galaxy-paused'] ?? null,
      }));
      if (frames.length !== 12 || frames.some((f) => f.intro === null)) {
        return `data-galaxy-intro could not be read on every sample (${frames.map((f) => f.intro).join(', ')}) — nothing was watched.`;
      }
      const above = frames.slice(0, 3);
      if (above.some((f) => f.paused !== 'true')) {
        return `before the scroll the canvas read paused=${above.map((f) => f.paused).join(', ')} — the block was ` +
          'not below the fold, so this proves nothing about waiting for it.';
      }
      if (above.some((f) => f.intro !== '0.00')) {
        return `before anyone scrolled to it the intro read ${above.map((f) => f.intro).join(' → ')} — it ran out of sight.`;
      }
      const values = frames.slice(3).map((f) => Number(f.intro));
      const firstMoving = values.findIndex((v) => v > 0);
      if (firstMoving < 0) {
        return `scrolled into view, the intro never started (${values.join(' → ')}).`;
      }
      if (values[firstMoving] >= 0.2) {
        return `the first reading after the scroll was already ${values[firstMoving].toFixed(2)} ` +
          `(${values.join(' → ')}) — the intro had been running since the page loaded, out of sight.`;
      }
      for (let i = firstMoving + 1; i < values.length; i += 1) {
        if (!(values[i] > values[i - 1])) {
          return `once started, the intro did not keep rising (${values.join(' → ')}).`;
        }
      }
      if (values[values.length - 1] < 0.3) {
        return `2s after the scroll a 5s intro had only reached ${values[values.length - 1].toFixed(2)} (${values.join(' → ')}).`;
      }
      return null;
    },
  },
  {
    id: 'galaxy-window-intro-runs-from-load',
    why:
      'A Window Center galaxy is on screen from the first frame, so its intro must keep starting on mount — ' +
      'the pair of the contract above, which would pass just as well if NO galaxy ever started its intro ' +
      'until something was scrolled. No replay: about 1.8s after load a 5s intro must already be past 0.20 ' +
      'and still rising.',
    module: {
      type: 'galaxy',
      settings: { placement: 'window', intro: 'unfurl', introDelay: '0', introDuration: '5', scrollDisperse: 'false', interaction: 'none' },
    },
    selector: 'canvas[data-galaxy-count]',
    series: { count: 4, everyMs: 250, read: [], attrs: ['data-galaxy-intro'], selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const values = (sample.series || []).map((f) => Number(f.canvas?.['data-galaxy-intro']));
      if (values.length < 4 || values.some((n) => !Number.isFinite(n))) {
        return `data-galaxy-intro could not be read on every sample (${values.join(', ')}) — nothing was watched.`;
      }
      if (values[0] <= 0.2) {
        return `about 1.8s after load the Window galaxy's intro read only ${values[0].toFixed(2)} ` +
          `(${values.join(' → ')}) — it did not start on mount.`;
      }
      for (let i = 1; i < values.length; i += 1) {
        if (!(values[i] > values[i - 1])) return `the Window intro did not keep rising (${values.join(' → ')}).`;
      }
      return null;
    },
  },
  /*
   * THE RESTING POSE (task 86bcd9qtc). Read off the pixels with
   * `series.shape`: the luminance-weighted spread of the light along x and
   * along y. Intro None and no interaction, so nothing but the setting moves it.
   */
  {
    id: 'galaxy-view-angle-makes-an-oval',
    why:
      'View Angle leans the galaxy back so it reads as an oval. At 60° the light must spread at most ' +
      '70% as far up and down as it does across — a face-on galaxy spreads about evenly, so a View Angle ' +
      'that never reaches the projection reads near 100% and fails.',
    module: {
      type: 'galaxy',
      settings: { placement: 'inline', height: '500', intro: 'none', interaction: 'none', scrollDisperse: 'false', viewAngle: '60' },
    },
    selector: 'canvas[data-galaxy-count]',
    series: { count: 1, everyMs: 0, read: [], shape: true, selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const shape = sample.series?.[0]?.canvas?.shape;
      if (!shape || !(shape.sx > 0)) return 'the galaxy canvas shape could not be read — nothing was measured.';
      const ratio = shape.sy / shape.sx;
      return ratio <= 0.7
        ? null
        : `at View Angle 60 the light spreads ${(ratio * 100).toFixed(0)}% as far vertically as horizontally — ` +
          'the galaxy is still round.';
    },
  },
  {
    id: 'galaxy-oval-direction-turns-the-oval',
    why:
      'Oval Direction turns the oval on the page. At View Angle 60 and Oval Direction 90 the oval stands ' +
      'upright: the light must spread at most 70% as far across as it does up and down — the pair of the ' +
      'contract above, which on its own would pass with the direction ignored.',
    module: {
      type: 'galaxy',
      settings: {
        placement: 'inline', height: '500', intro: 'none', interaction: 'none', scrollDisperse: 'false',
        viewAngle: '60', ovalDirection: '90',
      },
    },
    selector: 'canvas[data-galaxy-count]',
    series: { count: 1, everyMs: 0, read: [], shape: true, selectors: { canvas: 'canvas[data-galaxy-count]' } },
    expect(sample) {
      const shape = sample.series?.[0]?.canvas?.shape;
      if (!shape || !(shape.sy > 0)) return 'the galaxy canvas shape could not be read — nothing was measured.';
      const ratio = shape.sx / shape.sy;
      return ratio <= 0.7
        ? null
        : `at Oval Direction 90 the light spreads ${(ratio * 100).toFixed(0)}% as far across as up and down — ` +
          'the oval did not turn upright.';
    },
  },
  /*
   * "Replay intro" is a Builder control (BuilderOnlyNote). The pair below is
   * one rule: it renders in the Builder's view, and it does not render on a
   * published page — `emulate.liveSite` renders the preview with
   * `liveSite`, exactly as BuilderPublicSitePage does.
   */
  {
    id: 'galaxy-replay-button-in-the-builder',
    why:
      'The Builder shows a "Replay intro" button under the galaxy so whoever is building the page can ' +
      'watch the intro again. Paired with the absence contract below, which on its own would pass if ' +
      'the button never rendered anywhere.',
    module: { type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'unfurl' } },
    selector: 'button.builder-galaxy-replay',
    expect(sample) {
      return /Replay intro/.test(sample.text || '')
        ? null
        : `the Builder's replay button rendered as "${sample.text}", not "Replay intro".`;
    },
  },
  {
    id: 'galaxy-replay-button-never-on-a-live-site',
    why:
      'A visitor has nothing to replay and no Builder to replay it in — a "Replay intro" button on a ' +
      'client\'s published page is builder chrome leaking onto their site (landmine 16, DOCTRINE §5.29).',
    module: { type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'unfurl' } },
    selector: 'button.builder-galaxy-replay',
    absent: true,
    emulate: { liveSite: true },
  },
  /*
   * The link hotspot (task 86bcgef6g). Whether a click is the link's or the
   * galaxy's is decided by the browser's hit test, not by any z-index the
   * markup declares, so these ask `elementFromPoint` at three points: the
   * circle's centre (the link), a corner of its square (the galaxy — it is a
   * CIRCLE), and the block's far left (the galaxy).
   */
  ...[
    { id: 'galaxy-link-hotspot-is-clickable', liveSite: false },
    { id: 'galaxy-link-hotspot-is-clickable-on-a-live-site', liveSite: true },
  ].map(({ id, liveSite }) => ({
    id,
    why:
      'Dane asked for a spot on an In Place galaxy that visitors can click. The galaxy is covered ' +
      'edge to edge by its drag surface, so a link one rung too low is drawn, outlined, and takes ' +
      'no click at all — and a square hit area would steal drags meant for the galaxy from the ' +
      'corners of a circle the builder drew. ' +
      (liveSite
        ? 'On a published page the circle must also be INVISIBLE: the dashed outline is for whoever ' +
          'builds the page, and on a visitor\'s screen it is builder chrome (landmine 16).'
        : 'In the Builder the circle must be VISIBLE, or nobody can tell where the link is.'),
    module: {
      type: 'galaxy',
      settings: {
        placement: 'inline', interaction: 'rotate', height: '300', intro: 'none',
        linkUrl: '/about', linkX: '50', linkY: '50', linkRadius: '80',
      },
    },
    selector: 'a[data-galaxy-link]',
    read: ['outlineStyle', 'backgroundColor', 'width', 'height', 'cursor'],
    ...(liveSite ? { emulate: { liveSite: true } } : {}),
    probes: {
      centre: { subject: 'a[data-galaxy-link]', against: '.galaxy-drag-surface' },
      corner: { subject: 'a[data-galaxy-link]', against: '.galaxy-drag-surface', at: { x: 0.04, y: 0.04 } },
      outside: { subject: '.galaxy-drag-surface', against: '.galaxy-drag-surface', at: { x: 0.03, y: 0.5 } },
    },
    expect(sample) {
      const { centre, corner, outside } = sample.probes || {};
      if (!centre || !corner || !outside) return 'a probe was not taken — the contract measured nothing.';
      for (const probe of [centre, corner, outside]) {
        if (probe.missing) return `the probe could not find \`${probe.missing}\` — the hotspot or the drag surface did not render.`;
        if (!(probe.overlap > 0)) return 'the hotspot and the drag surface do not overlap, so no point tested means anything.';
      }
      if (sample.styles.width !== '160px' || sample.styles.height !== '160px') {
        return `the hotspot is ${sample.styles.width} × ${sample.styles.height}, not 160px × 160px — its size is not twice Radius 80.`;
      }
      if (!centre.onSubject) {
        return `a click at the centre of the hotspot lands on \`${centre.hit}\`, not the link — the circle sits ` +
          'under the drag surface, so it is drawn but nobody can click it.';
      }
      if (corner.onSubject || !corner.onAgainst) {
        return `a click in the corner of the hotspot's square lands on \`${corner.hit}\`, not the drag surface — ` +
          'the hit area is a square, so it takes drags from outside the circle the builder drew.';
      }
      if (!outside.onSubject) {
        return `a click far from the hotspot lands on \`${outside.hit}\`, not the drag surface — the galaxy can no longer be turned there.`;
      }
      if (sample.styles.cursor !== 'pointer') {
        return `the cursor over the hotspot is \`${sample.styles.cursor}\`, not a pointing hand — nothing tells a visitor it is a link.`;
      }
      const clear = /^rgba\(0, 0, 0, 0\)$|^transparent$/.test(sample.styles.backgroundColor);
      if (liveSite) {
        if (sample.styles.outlineStyle !== 'none' || !clear) {
          return `on a published page the hotspot shows outline \`${sample.styles.outlineStyle}\` and fill ` +
            `\`${sample.styles.backgroundColor}\` — the builder's outline is leaking onto a visitor's screen.`;
        }
      } else if (sample.styles.outlineStyle !== 'dashed' || clear) {
        return `in the Builder the hotspot shows outline \`${sample.styles.outlineStyle}\` and fill ` +
          `\`${sample.styles.backgroundColor}\` — the builder cannot see where the link is.`;
      }
      return null;
    },
  })),
  {
    id: 'galaxy-without-link-adds-nothing',
    why:
      'Every galaxy saved before the hotspot existed has no Link to, and must render exactly as it did: ' +
      'no anchor, no outline. Paired with `galaxy-link-hotspot-is-clickable`, which would make this ' +
      'pass for the wrong reason if the hotspot never rendered at all.',
    module: { type: 'galaxy', settings: { placement: 'inline', height: '300', intro: 'none' } },
    selector: 'a[data-galaxy-link]',
    absent: true,
  },
  {
    id: 'galaxy-window-center-has-no-link-hotspot',
    why:
      'A Window Center galaxy sits behind the page at z-index -9999; a clickable circle lifted over it ' +
      'would float over the page\'s own text and steal its clicks. So the hotspot is In Place only, ' +
      'even when Link to is set.',
    module: { type: 'galaxy', settings: { placement: 'window', intro: 'none', linkUrl: '/about' } },
    selector: 'a[data-galaxy-link]',
    absent: true,
  },
  /*
   * Breadcrumb (task 86bcxwe6z). The module had a settings panel and an
   * editor card but no renderer at all, so a published trail was an empty
   * gap. One trail serves three contracts: what it draws, where a picked
   * page's crumb points after that page is renamed, and the empty case.
   */
  {
    id: 'breadcrumb-trail-renders-links-separators-and-current',
    why:
      'A Breadcrumb rendered NOTHING on a live page — no case for it in the page renderer — while its ' +
      'editor card showed the trail, so a tenant saw it in the Builder and an empty gap after publishing ' +
      '(task 86bcxwe6z). Three items must give three labels and two separators inside a ' +
      'nav labelled "Breadcrumb"; the first two are links, the last is the current page as plain text.',
    section: {
      layout: 'single',
      modules: [{
        type: 'breadcrumb',
        settings: {
          items: JSON.stringify([
            { id: 'home', label: 'Home', url: 'page:4242|/old-home' },
            { id: 'programs', label: 'Programs', url: '/programs' },
            { id: 'fees', label: 'Court Fees', url: '' },
          ]),
          separator: '›',
        },
      }],
    },
    pageAddresses: { 4242: 'home-v2' },
    selector: 'nav.builder-preview-breadcrumb',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'], attrs: ['href', 'aria-label', 'aria-current'],
      selectors: {
        nav: 'nav.builder-preview-breadcrumb',
        first: 'nav.builder-preview-breadcrumb li:nth-child(1) > a',
        second: 'nav.builder-preview-breadcrumb li:nth-child(2) > a',
        lastLink: 'nav.builder-preview-breadcrumb li:nth-child(3) > a',
        current: 'nav.builder-preview-breadcrumb li:nth-child(3) > [aria-current="page"]',
        thirdSep: 'nav.builder-preview-breadcrumb li:nth-child(3) .builder-preview-breadcrumb-sep',
      },
    },
    expect(sample) {
      const frame = sample.series?.[0];
      if (!frame?.nav) return 'no breadcrumb trail rendered at all.';
      const wrong = [];
      if (frame.nav['aria-label'] !== 'Breadcrumb') wrong.push(`the nav is labelled ${JSON.stringify(frame.nav['aria-label'])}, not "Breadcrumb"`);
      if (sample.text !== 'Home›Programs›Court Fees') wrong.push(`the trail reads ${JSON.stringify(sample.text)}, expected "Home›Programs›Court Fees" (three labels, two separators)`);
      if (!frame.first) wrong.push('the first crumb is not a link');
      if (!frame.second) wrong.push('the second crumb is not a link');
      if (frame.lastLink) wrong.push('the last crumb (the current page) is a link');
      if (!frame.current) wrong.push('the last crumb is not marked as the current page');
      if (frame.thirdSep) wrong.push('a separator follows the last crumb');
      return wrong.length ? `${wrong.join('; ')}.` : null;
    },
  },
  {
    id: 'breadcrumb-crumb-to-a-renamed-page-follows-it',
    why:
      'A crumb picked from the page list is stored by the page\'s id (task 86bcxu518). This saves a ' +
      'reference whose address is the OLD one beside a typed address and says the page now lives ' +
      'somewhere new: the picked crumb must follow the page, the typed one must be left as saved ' +
      '(task 86bcxwe6z).',
    section: {
      layout: 'single',
      modules: [{
        type: 'breadcrumb',
        settings: {
          items: JSON.stringify([
            { id: 'home', label: 'Home', url: 'page:4242|/old-home' },
            { id: 'programs', label: 'Programs', url: '/programs' },
            { id: 'fees', label: 'Court Fees', url: '' },
          ]),
        },
      }],
    },
    pageAddresses: { 4242: 'home-v2' },
    selector: 'nav.builder-preview-breadcrumb',
    read: ['display'],
    series: {
      count: 1, everyMs: 0, read: ['display'], attrs: ['href'],
      selectors: {
        picked: 'nav.builder-preview-breadcrumb li:nth-child(1) > a',
        typed: 'nav.builder-preview-breadcrumb li:nth-child(2) > a',
      },
    },
    expect(sample) {
      const frame = sample.series?.[0];
      if (!frame?.picked) return 'the first crumb did not render as a link, so where it points could not be read.';
      const want = { picked: '/home-v2', typed: '/programs' };
      // The preview page serves internal links as static files ("/x.html").
      const seen = (name) => String(frame[name]?.href ?? '').replace(/^(\/[^:]*?)\.html$/, '$1');
      const wrong = Object.entries(want)
        .filter(([name, href]) => seen(name) !== href)
        .map(([name, href]) => `${name} crumb points at ${JSON.stringify(frame[name]?.href ?? null)}, expected ${JSON.stringify(href)}`);
      if (!wrong.length) return null;
      if (seen('picked') === '/old-home') wrong.unshift('the picked crumb still points at the page\'s OLD address — the reference inside the trail was not resolved');
      return `${wrong.join('; ')}.`;
    },
  },
  {
    id: 'breadcrumb-empty-shows-a-note-in-the-builder',
    why:
      'An empty Breadcrumb tells whoever is building the page why it is empty. Paired with the two ' +
      'absence contracts below, which on their own would pass if nothing ever rendered (task 86bcxwe6z).',
    section: { layout: 'single', modules: [{ type: 'breadcrumb', settings: { items: '[]' } }] },
    selector: '.builder-contact-form-stub',
    expect(sample) {
      return /no trail items/.test(sample.text || '')
        ? null
        : `an empty breadcrumb in the Builder rendered ${JSON.stringify(sample.text)}, not its "no trail items" note.`;
    },
  },
  {
    id: 'breadcrumb-empty-shows-no-note-on-a-live-site',
    why:
      'The "add them in module settings" note is for the builder; a visitor has no module settings ' +
      '(landmine 16, DOCTRINE §5.29).',
    section: { layout: 'single', modules: [{ type: 'breadcrumb', settings: { items: '[]' } }] },
    selector: '.builder-contact-form-stub',
    absent: true,
    emulate: { liveSite: true },
  },
  {
    id: 'breadcrumb-empty-renders-no-trail-on-a-live-site',
    why:
      'An empty Breadcrumb on a published page renders nothing at all — not an empty nav landmark a ' +
      'screen reader would announce (landmine 16, task 86bcxwe6z).',
    section: { layout: 'single', modules: [{ type: 'breadcrumb', settings: { items: '[]' } }] },
    selector: 'nav.builder-preview-breadcrumb',
    absent: true,
    emulate: { liveSite: true },
  },
  // ── Spirality Tasks (86bczt5t4) ──────────────────────────────────────────
  // Order is read off each group's data-spirality-status, first group to
  // last: the module's whole promise is the TRACKER's order and names, so a
  // re-sort or a renamed status is the failure these exist for.
  {
    id: 'spirality-tasks-builder-sample-shows-the-statuses-in-the-trackers-order',
    why:
      'Off the live site the module draws a still, signed-in Tasks page with sample tasks and asks ' +
      'no server anything (86bczt5t4). If that sample stopped rendering, the editor would show an ' +
      'empty box where a team page is meant to be.',
    section: { layout: 'single', modules: [{ type: 'spirality-tasks', settings: {} }] },
    selector: '.builder-spirality-tasks.is-sample .builder-spirality-tasks__groups',
    read: ['display'],
    series: SPIRALITY_GROUP_SERIES('.builder-spirality-tasks.is-sample'),
    expect(sample) {
      if (sample.styles.display !== 'grid') return `the status groups are display:${sample.styles.display}, not grid — their layout rule is gone.`;
      return statusesInOrder(sample, ['Requested', 'Queued', 'In review', 'Live']);
    },
  },
  {
    id: 'spirality-tasks-live-page-shows-the-persons-tasks-not-the-sample',
    why:
      'On a published page a signed-in teammate sees THEIR project\'s tasks, grouped by status in ' +
      'the tracker\'s own order and named as the tracker names them, with empty statuses left out ' +
      '(86bczt5t4). StarCaster\'s /api/spirality answers are served here, so no tracker is needed. ' +
      'The selector only matches the live Tasks view, so the sample showing instead fails it.',
    section: { layout: 'single', modules: [{ type: 'spirality-tasks', settings: { heading: 'Team tasks' } }] },
    serve: [
      { url: /\/api\/spirality\/me(\?|$)/, json: { ok: true, data: { signedIn: true, person: { id: 7, name: 'Contract Person' } } } },
      { url: /\/api\/spirality\/projects(\?|$)/, json: { ok: true, data: { projects: [{ slug: 'contract', name: 'Contract project' }], default: 'contract' } } },
      {
        url: /\/api\/spirality\/projects\/contract\/tasks/,
        json: {
          ok: true,
          data: {
            project: 'contract',
            projectName: 'Contract project',
            columns: [
              { status: 'Requested', tasks: [{ id: 'CT-3', name: 'Newest request' }] },
              { status: 'Rework', tasks: [] },
              { status: 'Ready to launch', tasks: [{ id: 'CT-2', name: 'Waiting on the word' }] },
              { status: 'Live', tasks: [{ id: 'CT-1', name: 'Shipped' }] },
            ],
          },
        },
      },
    ],
    emulate: { liveSite: true },
    selector: '.builder-spirality-tasks[data-spirality-view="tasks"] .builder-spirality-tasks__groups',
    read: ['display'],
    series: SPIRALITY_GROUP_SERIES('.builder-spirality-tasks[data-spirality-view="tasks"]'),
    expect(sample) {
      if (/Sample project|Fix the menu on phones/.test(sample.text)) return 'the live page is showing the Builder sample tasks.';
      if (!/Newest request/.test(sample.text)) return `the served task did not render: "${sample.text.slice(0, 120)}".`;
      return statusesInOrder(sample, ['Requested', 'Ready to launch', 'Live']);
    },
  },
  ...skipLinkContracts(),
  {
    id: 'spirality-tasks-stacks-to-one-column-on-a-phone',
    why:
      'The status groups are an auto-fill grid in the base rules, so on a 390px phone they drop to ' +
      'one column with no breakpoint and the page never scrolls sideways (Standard 3 and 7).',
    section: { layout: 'single', modules: [{ type: 'spirality-tasks', settings: {} }] },
    emulate: { viewport: { width: 390, height: 900 } },
    selector: '.builder-spirality-tasks.is-sample .builder-spirality-tasks__groups',
    read: ['gridTemplateColumns'],
    expect(sample) {
      const tracks = String(sample.styles.gridTemplateColumns || '').trim().split(/\s+/).filter(Boolean);
      if (tracks.length !== 1) return `at 390px the groups render ${tracks.length} column(s) (${sample.styles.gridTemplateColumns || 'none'}), not 1.`;
      if (sample.page.scrollWidth > sample.page.clientWidth) return `the page scrolls sideways at 390px (${sample.page.scrollWidth} > ${sample.page.clientWidth}).`;
      return null;
    },
  },
  ...bookingCalendarContracts(),

];

/** One frame reading the first six status groups' names under `root`, in page order. */
function SPIRALITY_GROUP_SERIES(root) {
  const selectors = {};
  for (let n = 1; n <= 6; n += 1) selectors[`g${n}`] = `${root} .builder-spirality-tasks__group:nth-child(${n})`;
  return { count: 1, everyMs: 0, read: [], attrs: ['data-spirality-status'], selectors };
}

/** Null when the groups are exactly `names`, in that order; else what is wrong. */
function statusesInOrder(sample, names) {
  const frame = sample.series?.[0];
  if (!frame) return 'no series was taken — the contract measured nothing.';
  const got = Object.keys(frame).filter((k) => /^g\d$/.test(k)).sort()
    .map((k) => frame[k]?.['data-spirality-status']).filter(Boolean);
  return got.join(' | ') === names.join(' | ')
    ? null
    : `the status groups read "${got.join(' | ')}", not "${names.join(' | ')}" (the tracker's order and names, empty statuses left out).`;
}

/**
 * The hidden "Skip to content" link every live page starts with (SC-857): a
 * menu row above a content row, rendered as a published page. Three readings,
 * because the link is three promises — hidden until Tab, visible on Tab, and
 * Enter moves the keyboard past the menu. The page with no sections (no link)
 * is a unit test in lib/builder-client/skip-link-target.test.ts.
 */
function skipLinkContracts() {
  const section = {
    layout: 'single',
    leadSections: [{
      modules: [{
        type: 'navigation',
        settings: { navItems: JSON.stringify([{ id: 'home', label: 'Home', href: '/' }]) },
      }],
    }],
    modules: [{ type: 'heading', text: 'Page content', settings: {} }],
  };
  const why =
    'Delray\'s and Press Play\'s original sites both opened with a hidden "Skip to content" link, ' +
    'and StarCaster pages had none (task SC-857, from the 2026-11-17 anchor sweep). Keyboard and ' +
    'screen-reader visitors had to tab through the whole menu on every page, and accessibility ' +
    'checkers flag the gap. ';
  return [
    {
      id: 'skip-link-is-on-the-live-page-and-hidden-until-tabbed-to',
      why: why + 'Before anyone presses Tab the link must be on the page (a screen reader finds it) ' +
        'and take up no visible space, so every page looks exactly as it did; and it must point at ' +
        'the content row, never the menu row.',
      section,
      emulate: { liveSite: true },
      selector: 'a.site-skip-link',
      read: ['clipPath', 'display'],
      series: {
        count: 1,
        everyMs: 0,
        read: ['display'],
        attrs: ['href', 'tabindex'],
        selectors: {
          target: 'section#site-main-content',
          menuTarget: '.builder-preview-section-navigation#site-main-content',
        },
      },
      expect(sample) {
        if (!sample.found) return 'no "Skip to content" link on the live page.';
        if (sample.matches !== 1) return `${sample.matches} skip links on the page — expected exactly one.`;
        if (sample.text !== 'Skip to content') return `the link reads "${sample.text}", expected "Skip to content".`;
        if (sample.styles.display === 'none') return 'the link is display:none, so screen readers cannot find it either — hide it by clipping instead.';
        if (sample.box.width > 1 || sample.box.height > 1) {
          return `before any key is pressed the link is ${sample.box.width}×${sample.box.height}px — it shows on every page.`;
        }
        const frame = sample.series?.[0];
        if (!frame) return 'no series frame was taken — the contract measured nothing.';
        if (frame.menuTarget) return 'the link jumps to the menu row, not past it.';
        if (!frame.target) return 'no section carries id="site-main-content", so the link jumps nowhere.';
        if (frame.target.tabindex !== '-1') return `the target section has tabindex ${JSON.stringify(frame.target.tabindex)} — without -1 the keyboard does not follow the jump.`;
        return null;
      },
    },
    {
      id: 'skip-link-shows-top-left-when-tabbed-to',
      why: why + 'Once the keyboard reaches it the link must be plainly visible: a solid box in the ' +
        'top-left corner of the window with a visible outline.',
      section,
      emulate: { liveSite: true },
      press: { selector: 'a.site-skip-link', key: 'Shift' },
      selector: 'a.site-skip-link',
      read: ['position', 'outlineStyle', 'clipPath'],
      series: { count: 1, everyMs: 0, read: ['left'], selectors: { link: 'a.site-skip-link' } },
      expect(sample) {
        if (!sample.found) return 'no "Skip to content" link on the live page.';
        if (sample.box.width < 60 || sample.box.height < 20) {
          return `with keyboard focus the link is ${sample.box.width}×${sample.box.height}px — it does not show when tabbed to.`;
        }
        if (sample.styles.clipPath && sample.styles.clipPath !== 'none') return `the focused link is still clipped (${sample.styles.clipPath}).`;
        if (sample.styles.position !== 'fixed') return `the focused link is position:${sample.styles.position} — it must sit in the window's corner wherever the page is scrolled.`;
        if (!sample.styles.outlineStyle || sample.styles.outlineStyle === 'none') return 'the focused link has no outline.';
        const link = sample.series?.[0]?.link;
        if (!link) return 'no series frame was taken — where the link sits could not be read.';
        if (link.top < 0 || link.top > 40 || parseFloat(link.left) > 40) return `the focused link sits at top ${Math.round(link.top)}px, left ${link.left} — expected the top-left corner.`;
        return null;
      },
    },
    {
      id: 'skip-link-jumps-past-a-shared-header-that-holds-no-menu',
      why: why + 'A real site\'s header is usually a shared (saved) section, often a logo or contact ' +
        'strip with the menu in its own row below it. The link must jump past BOTH. The first build ' +
        'pointed at the shared strip, above the menu, because the page loader dropped the ' +
        '"shared section" marker before the link chose its target (the SC-857 send-back).',
      section: {
        ...section,
        leadSections: [
          {
            savedSectionId: 'saved-render-contract-logo-bar',
            canonical: true,
            modules: [{ type: 'heading', text: 'Shared logo bar', settings: {} }],
          },
          ...section.leadSections,
        ],
      },
      emulate: { liveSite: true },
      selector: 'section#site-main-content',
      read: ['display'],
      expect(sample) {
        if (!sample.found) return 'no section carries id="site-main-content", so the link jumps nowhere.';
        if (sample.matches !== 1) return `${sample.matches} sections carry the skip link's target id — expected exactly one.`;
        if (/Shared logo bar/.test(sample.text)) return 'the link jumps to the shared logo bar, above the menu — the next Tab goes straight into the menu.';
        if (!/Page content/.test(sample.text)) return `the link jumps to a section reading "${sample.text.slice(0, 60)}", not the page content.`;
        return null;
      },
    },
    {
      id: 'skip-link-enter-moves-focus-past-the-menu',
      why: why + 'Pressing Enter must move keyboard focus to the content row, not just scroll: ' +
        'otherwise the next Tab lands back in the menu and the link saved nothing.',
      section,
      emulate: { liveSite: true },
      press: { selector: 'a.site-skip-link', key: 'Enter' },
      selector: 'section#site-main-content:focus',
      read: ['display'],
      expect(sample) {
        if (!sample.found) return 'after Enter on the skip link the content section does not have focus — the jump moved the scroll at most, not the keyboard.';
        return null;
      },
    },
  ];
}
