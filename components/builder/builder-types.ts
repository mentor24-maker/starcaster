import type {
  BackgroundSettings,
  BuilderPageRecord,
  BuilderTemplateLayout,
  BuilderTemplateKind,
  BuilderTemplateModuleType,
  BuilderTemplateRecord,
  BuilderTheme
} from "@/lib/builder-template";
import { PLAIN_TEXT_VARIANT } from "@/lib/builder-template";
import type { BuilderEmailFunction } from "@/lib/builder-email-template";
import type { BuilderModalAnchor } from "@/lib/builder-anchored-modal";
import { BUILDER_CAPABILITIES } from "@/lib/capabilities";

/**
 * Placeholder for a Simple Text editor. Lives here rather than beside one of
 * its two call sites because both the module card and the Table cell editor
 * offer the same field — a copy string with two homes drifts.
 */
export const PLAIN_TEXT_PLACEHOLDER =
  "Plain text. Line breaks are kept, and inline tags like <em> or <a href=\"…\"> work.";

export type ModulePaletteGroup = BuilderTemplateModuleType | "special-effects" | "blog" | "events" | "admin";

export type GalleryTarget =
  | { kind: "module"; sectionId: string; moduleId: string }
  | { kind: "rich-text"; sectionId: string; moduleId: string }
  | { kind: "button-background"; sectionId: string; moduleId: string }
  | { kind: "section-background"; sectionId: string }
  | { kind: "social-icon"; sectionId: string; moduleId: string; itemId: string };

export type RichTextGalleryBinding = {
  onOpenGallery?: (anchor?: BuilderModalAnchor) => void;
  galleryImagePath?: string | null;
  onGalleryImageConsumed?: () => void;
  onUploadGalleryImage?: (file: File) => Promise<string | null>;
};

export type ModulePaletteItem = {
  id: string;
  type: BuilderTemplateModuleType;
  group: ModulePaletteGroup;
  label: string;
  icon: string;
  description: string;
  name: string;
  text: string;
  settings?: Record<string, string>;
};

export type BuilderDraft = {
  id: string;
  name: string;
  templateKind: BuilderTemplateKind;
  emailFunction: BuilderEmailFunction | "";
  pageBackground: BackgroundSettings;
  theme: BuilderTheme;
  layoutSections: import("@/lib/builder-template").BuilderTemplateSection[];
};

/**
 * The row-layout picker: the Workspace tiles that add a row, and the Layout
 * dropdown that changes one. Ordered equal columns first, then unequal two-
 * column, then unequal three-column — the order Divi uses, so the tiles read
 * as a progression rather than a pile.
 *
 * Labels are fractions of the row, which is what the `fr` ratios in
 * LAYOUT_SPECS actually mean; the values keep their ratio names because they
 * are persisted on every saved section. See docs/SECTION_LAYOUTS.md.
 */
export const layoutOptions: Array<{ value: BuilderTemplateLayout; label: string }> = [
  // Not "Full Width" — the section has a separate Width control whose
  // options are Contained / Full-width, and two things called full width
  // on one settings row is a trap.
  { value: "single", label: "1 Column" },
  { value: "two-column", label: "1/2 + 1/2" },
  { value: "three-column", label: "1/3 + 1/3 + 1/3" },
  { value: "four-column", label: "1/4 × 4" },
  { value: "five-column", label: "1/5 × 5" },
  { value: "six-column", label: "1/6 × 6" },

  { value: "two-four", label: "1/3 + 2/3" },
  { value: "four-two", label: "2/3 + 1/3" },
  { value: "one-three", label: "1/4 + 3/4" },
  { value: "three-one", label: "3/4 + 1/4" },
  { value: "two-three", label: "2/5 + 3/5" },
  { value: "three-two", label: "3/5 + 2/5" },
  { value: "one-five", label: "1/6 + 5/6" },
  { value: "five-one", label: "5/6 + 1/6" },

  { value: "one-two-one", label: "1/4 + 1/2 + 1/4" },
  { value: "one-three-one", label: "1/5 + 3/5 + 1/5" },
  { value: "one-four-one", label: "1/6 + 2/3 + 1/6" },
  { value: "two-one-one", label: "1/2 + 1/4 + 1/4" },
  { value: "one-one-two", label: "1/4 + 1/4 + 1/2" },
  { value: "three-one-one", label: "3/5 + 1/5 + 1/5" },
  { value: "one-one-three", label: "1/5 + 1/5 + 3/5" }
];

export const modulePaletteGroups: Array<{
  value: ModulePaletteGroup;
  label: string;
  icon: string;
  description: string;
}> = [
  { value: "navigation", label: "Navigation", icon: "≡", description: "Menus, link bars, and top navigation." },
  { value: "heading", label: "Headings", icon: "H", description: "Titles, labels, and section headers." },
  { value: "headline-rotator", label: "Headline Rotator", icon: "↻", description: "Cycles through a list of headlines with a fade transition." },
  { value: "text", label: "Text", icon: "T", description: "Paragraphs, intros, and supporting copy." },
  { value: "code", label: "Code", icon: "</>", description: "Embed codes, widgets, and raw HTML snippets." },
  { value: "merch", label: "Merch", icon: "$", description: "Product cards from the shop catalog or custom URLs." },
  { value: "image", label: "Image", icon: "I", description: "Images, logos, and visual media." },
  { value: "floating-image", label: "Floating Image", icon: "✦", description: "Absolutely positioned images that float over the layout." },
  { value: "video", label: "Video", icon: "V", description: "Embeddable videos from YouTube, Vimeo, or uploaded files." },
  { value: "quote", label: "Quote", icon: "Q", description: "Pull quotes, testimonials, and callouts." },
  {
    value: "speech-bubble",
    label: "Speech Bubble",
    icon: "💬",
    description: "Speech callouts with a tail pointing toward a character."
  },
  {
    value: "reminder",
    label: "Reminders",
    icon: "🔔",
    description: "Criteria-based speech bubbles or strips for anonymous and registered visitors."
  },
  { value: "button", label: "Buttons", icon: "B", description: "Calls to action and navigation links." },
  { value: "contact-form", label: "Contact Forms", icon: "CF", description: "Lead capture forms with simple presets." },
  { value: "crm-form", label: "CRM", icon: "CRM", description: "CRM lead-capture forms linked to the project's contact table." },
  { value: "booking-calendar", label: "Booking", icon: "📅", description: "A calendar visitors use to book a meeting with you; each booking lands in the project CRM." },
  { value: "news-headlines", label: "News Headlines", icon: "📰", description: "The newest headlines from news feeds you choose, kept current on their own." },
  { value: "quiz", label: "Quiz", icon: "?", description: "Multiple-choice questions a visitor answers one at a time, with the right answer marked, an explanation and a score at the end." },
  { value: "word-cloud", label: "Word cloud", icon: "☁", description: "Words sized by weight, in a font and colours you choose." },
  { value: "faq", label: "Questions and answers", icon: "▾", description: "A list of questions whose answers fold open and shut, usable by keyboard." },
  { value: "audio", label: "Audio player", icon: "♪", description: "A recording from Media that plays right on the page, with an optional transcript folded under it." },
  { value: "bug-report", label: "Bug Report", icon: "🐞", description: "A small floating icon visitors click to report a problem on the page." },
  { value: "spirality-tasks", label: "Spirality Tasks", icon: "✓", description: "Your team signs in to Spirality here to see a project's tasks, reply, and submit new ones." },
  { value: "player-portal", label: "Player Portal", icon: "PP", description: "Player login and registration on any page." },
  { value: "previous-results", label: "Previous Results", icon: "PR", description: "Only the live previous-poll results panel." },
  { value: "current-poll", label: "Polls", icon: "P?", description: "The current live poll with vote actions." },
  {
    value: "poll-category-list",
    label: "Poll Categories",
    icon: "☰",
    description: "Linked list of poll categories that open the home page filtered by category."
  },
  { value: "social-share", label: "Social Share", icon: "↗", description: "Share buttons with dynamic post text from the current poll." },
  { value: "social", label: "Social", icon: "@", description: "Linked rows of social icons and profile badges." },
  { value: "table", label: "Tables", icon: "⊞", description: "Data tables with configurable columns and rows." },
  {
    value: "carousel",
    label: "Carousel",
    icon: "⇆",
    description: "An ordered row of images or cards, shown one at a time or several at once."
  },
  {
    value: "feature-cards",
    label: "Feature Cards",
    icon: "▦",
    description: "A responsive grid of linked cards with images, icons, and short copy."
  },
  {
    value: "program-list",
    label: "Programs",
    icon: "🗓",
    description: "Classes, clinics and sessions with their days, times, coaches and prices."
  },
  { value: "breadcrumb", label: "Breadcrumb", icon: "›", description: "Horizontal trail showing the visitor's location in the site hierarchy." },
  {
    value: "table-of-contents",
    label: "Table of Contents",
    icon: "≡",
    description: "Lists the page's headings as links that jump to each one."
  },
  {
    value: "site-search",
    label: "Search",
    icon: "⌕",
    description: "Search the whole site — a search box, and the results list it feeds."
  },
  { value: "blog", label: "Blog", icon: "✍", description: "Blog content modules — post feeds, filters, author bios, and more." },
  { value: "events", label: "Events", icon: "📅", description: "Event calendar modules — the admin manager, and the calendars visitors see." },
  {
    value: "special-effects",
    label: "Special Effects",
    icon: "🪄",
    description: "Confetti bursts, proximity effects that answer the cursor, and saved celebration effects for buttons, page load, and the game layer."
  },
  {
    value: "admin",
    label: "Admin",
    icon: "⚙",
    description: "Project admin tools — team users, premium modules, and management panels."
  }
];

export const modulePaletteItems: ModulePaletteItem[] = [
  {
    id: "navigation-site-menu",
    type: "navigation",
    group: "navigation",
    label: "Top Menu",
    icon: "≡",
    description: "The main site navigation menu used across the public pages.",
    name: "",
    text: "",
    settings: { variant: "site-nav" }
  },
  {
    // Filed under Special Effects, not Navigation (2026-08-17). It is a
    // decorative cursor effect that happens to be able to carry a link, and
    // the operator looked for it under Special Effects and Images before
    // asking where it was. The id keeps its "navigation-" prefix because it is
    // persisted on saved modules; only the browsing group moved.
    id: "navigation-tractor-nav",
    type: "tractor-nav",
    group: "special-effects",
    label: "TractorNav",
    icon: "⊙",
    // The label stays TractorNav — it is the name in the docs, the tickets and
    // the operator's head. The words people would actually SEARCH for live
    // here instead, because scoreModuleMatch reads the description too.
    description: "Proximity effect: a dot that answers the cursor. Rings (concentric circles), Glow, Spotlight or Swell, and it can carry a link.",
    name: "",
    text: "",
    settings: {
      // "rings" is the original effect and stays the default, so a module
      // added before the Effect picker existed keeps drawing what it drew.
      effect: "rings",
      // "window" is what the module has always done; changing the default
      // would move every effect already on a page.
      placement: "window",
      reach: "460",
      falloff: "2",
      color: "#0000ff",
      dotSize: "10",
      dotHoverColor: "#ffffff",
      ringCount: "10",
      sizingMode: "linear",
      ringStep: "10",
      outerSize: "600",
      curve: "2",
      innerOpacity: "90",
      opacityStep: "10",
      transition: "0",
      posX: "0",
      posY: "0",
      zIndex: "-9999"
    }
  },
  {
    id: "heading-eyebrow",
    type: "heading",
    group: "heading",
    label: "Eyebrow",
    icon: "Ey",
    description: "Small label above a larger message.",
    name: "",
    text: "",
    settings: {
      variant: "eyebrow",
      level: "h6",
      fontSize: "14",
      bold: "true",
      marginTop: "0",
      marginBottom: "0"
    }
  },
  {
    id: "heading-section",
    type: "heading",
    group: "heading",
    label: "Section Heading",
    icon: "H2",
    description: "Primary heading for a pod or section.",
    name: "",
    text: "",
    settings: { variant: "section", level: "h2", fontSize: "32", bold: "true" }
  },
  {
    id: "heading-hero",
    type: "heading",
    group: "heading",
    label: "Hero Title",
    icon: "H1",
    description: "Large, high-impact headline treatment.",
    name: "",
    text: "",
    settings: { variant: "hero", level: "h1", fontSize: "56", bold: "true" }
  },
  {
    id: "headline-rotator-default",
    type: "headline-rotator",
    group: "headline-rotator",
    label: "Headline Rotator",
    icon: "↻",
    description: "Cycles through headlines with a fade transition.",
    name: "",
    text: "",
    settings: {
      fontSize: "32",
      color: "#18324a",
      bold: "true",
      alignment: "center",
      verticalAlignment: "top",
      minHeight: "480",
      fadeDuration: "800",
      displaySpeed: "3000",
      headlines: JSON.stringify([])
    }
  },
  {
    id: "text-paragraph",
    type: "text",
    group: "text",
    label: "Paragraph",
    icon: "P",
    description: "Standard body copy block.",
    name: "",
    text: "",
    settings: { variant: "paragraph" }
  },
  {
    id: "text-simple",
    type: "text",
    group: "text",
    label: "Simple Text",
    icon: "T",
    description: "Bare text with no paragraph tag, so it sits flush against what surrounds it.",
    name: "",
    text: "",
    settings: { variant: PLAIN_TEXT_VARIANT }
  },
  {
    id: "text-intro",
    type: "text",
    group: "text",
    label: "Intro Copy",
    icon: "In",
    description: "Slightly larger intro or lead copy.",
    name: "",
    text: "",
    settings: { variant: "intro" }
  },
  {
    id: "text-caption",
    type: "text",
    group: "text",
    label: "Caption",
    icon: "Cp",
    description: "Smaller utility or supporting note.",
    name: "",
    text: "",
    settings: { variant: "caption" }
  },
  {
    id: "code-embed",
    type: "code",
    group: "code",
    label: "Code",
    icon: "</>",
    description: "Raw embed code or HTML snippet.",
    name: "",
    text: "",
    settings: { variant: "embed", label: "", snippetMode: "html" }
  },
  {
    id: "merch-product-card",
    type: "merch",
    group: "merch",
    label: "Merch",
    icon: "$",
    description: "Redbubble product card generated from a product URL.",
    name: "",
    text: "",
    settings: { variant: "product-card", productId: "", productUrl: "", productName: "", imageUrl: "", buttonLabel: "Buy on Redbubble" }
  },
  {
    id: "image-standard",
    type: "image",
    group: "image",
    label: "Image",
    icon: "Img",
    description: "Standard image block with caption support.",
    name: "",
    text: "",
    settings: { variant: "image", url: "", alt: "" }
  },
  {
    id: "image-logo",
    type: "image",
    group: "image",
    label: "Logo",
    icon: "Lg",
    description: "Compact brand or partner mark.",
    name: "",
    text: "",
    settings: { variant: "logo", url: "", alt: "" }
  },
  {
    id: "floating-image-decor",
    type: "floating-image",
    group: "floating-image",
    label: "Floating Image",
    icon: "✦",
    description: "Decorative image positioned over other content without affecting layout height.",
    name: "",
    text: "",
    settings: { variant: "decor", url: "", alt: "", size: "15", overlayAnchor: "center", zIndex: "20", effect: "bounce" }
  },
  {
    id: "image-video",
    type: "video",
    group: "video",
    label: "Video",
    icon: "Vid",
    description: "Embedded video with name and description.",
    name: "",
    text: "",
    settings: { variant: "embed", url: "", videoName: "", videoDescription: "" }
  },
  {
    id: "speech-bubble-default",
    type: "speech-bubble",
    group: "speech-bubble",
    label: "Speech Bubble",
    icon: "💬",
    description: "Rounded callout with a tail for character dialogue.",
    name: "",
    text: "<p>Hi! What's up?</p>",
    settings: {
      backgroundColor: "#ffffff",
      borderColor: "#9ed4ee",
      borderThickness: "2",
      textColor: "#18324a",
      borderRadius: "40",
      containerWidth: "520",
      containerHeight: "0",
      trigger: "game",
      gameAudience: "both",
      offsetX: "0",
      offsetY: "0",
      zIndex: "10"
    }
  },
  {
    id: "reminder-module",
    type: "reminder",
    group: "reminder",
    label: "Reminders",
    icon: "🔔",
    description: "Criteria-based overlays — add many reminders in one module.",
    name: "Reminders",
    text: "",
    settings: {
      reminderRecordsJson: JSON.stringify([
        {
          id: "signup-nudge",
          name: "Signup Nudge",
          messageHtml: "<p>Create a free account to save your picks and earn points.</p>",
          appearance: "speech_bubble",
          gameAudience: "both",
          isActive: true,
          sortOrder: 0,
          criteriaLogic: "and",
          criteria: [
            { id: "polls-taken", type: "polls_taken", value: { operator: "gte", count: 1 } },
            { id: "not-registered", type: "registered", value: { registered: false } }
          ],
          backgroundColor: "#ffffff",
          borderColor: "#4cbb17",
          borderThickness: "2",
          containerWidth: "520",
          offsetX: "0",
          offsetY: "0",
          zIndex: "46"
        }
      ])
    }
  },
  {
    id: "quote-pull",
    type: "quote",
    group: "quote",
    label: "Pull Quote",
    icon: "Qt",
    description: "Stylized editorial quotation.",
    name: "",
    text: "",
    settings: { variant: "pull" }
  },
  {
    id: "quote-testimonial",
    type: "quote",
    group: "quote",
    label: "Testimonial",
    icon: "Tm",
    description: "Customer or audience endorsement.",
    name: "",
    text: "",
    settings: { variant: "testimonial" }
  },
  {
    id: "quote-stat",
    type: "quote",
    group: "quote",
    label: "Stat Callout",
    icon: "St",
    description: "Short statistic or proof point.",
    name: "",
    text: "",
    settings: { variant: "stat" }
  },
  {
    id: "button-primary",
    type: "button",
    group: "button",
    label: "Primary CTA",
    icon: "Go",
    description: "Main call to action button.",
    name: "",
    text: "",
    settings: { variant: "primary", href: "", buttonColor: "#214c71", buttonHoverColor: "#0f4f8f", textColor: "#ffffff", textHoverColor: "#ffffff", borderColor: "#214c71", paddingX: "24", paddingY: "12" }
  },
  {
    id: "button-secondary",
    type: "button",
    group: "button",
    label: "Secondary CTA",
    icon: "Alt",
    description: "Lower emphasis alternate action.",
    name: "",
    text: "",
    settings: { variant: "secondary", href: "", buttonColor: "transparent", buttonHoverColor: "#eaf4ff", textColor: "#214c71", textHoverColor: "#0f4f8f", borderColor: "#214c71", paddingX: "24", paddingY: "12" }
  },
  {
    id: "button-anchor",
    type: "button",
    group: "button",
    label: "Anchor Link",
    icon: "Jump",
    description: "Jump to another section on the page.",
    name: "",
    text: "",
    settings: { variant: "anchor", href: "", buttonColor: "transparent", buttonHoverColor: "transparent", textColor: "#214c71", textHoverColor: "#0f4f8f", borderColor: "transparent", paddingX: "16", paddingY: "8" }
  },
  {
    id: "contact-form-default",
    type: "contact-form",
    group: "contact-form",
    label: "Contact Form",
    icon: "CF",
    description: "Squeeze, standard, or custom contact capture.",
    name: "",
    text: "",
    settings: { formMode: "squeeze" }
  },
  {
    id: "crm-form-default",
    type: "crm-form",
    group: "crm-form",
    label: "CRM Form",
    icon: "CRM",
    description: "Renders a CRM lead-capture form configured in Builder > CRM.",
    name: "",
    text: "",
    settings: { crmFormId: "" }
  },
  {
    id: "crm-contacts-table-default",
    type: "crm-contacts-table",
    group: "crm-form",
    label: "Contacts Table (Admin)",
    icon: "CRM",
    description: "Admin CRUD table showing all CRM contacts — view, edit, and delete rows. Place on a back-end admin page.",
    name: "Contacts",
    text: "",
    settings: {
      tableTitle: "Contacts",
      showTitle: "true",
      rowsPerPage: "20",
      showSearch: "true",
      showAddButton: "true",
      addButtonLabel: "Add Contact",
      showViewButton: "true",
      showEditButton: "true",
      showDeleteButton: "true"
    }
  },
  {
    id: "player-portal-login",
    type: "player-portal",
    group: "player-portal",
    label: "Player Login",
    icon: "PP",
    description: "Login and register for the Player Portal on any public page.",
    name: "Player Login",
    text: "",
    settings: {
      redirectPath: "/portal/dashboard",
      defaultMode: "login",
      showRegister: "true",
      showForgotPassword: "true"
    }
  },
  {
    id: "poll-previous-results",
    type: "previous-results",
    group: "previous-results",
    label: "Previous Results",
    icon: "PR",
    description: "Only the live previous-poll results panel.",
    name: "Previous Results",
    text: "",
    settings: {}
  },
  {
    id: "poll-current",
    type: "current-poll",
    group: "current-poll",
    label: "Current Poll",
    icon: "CP",
    description: "The live current poll with answer choices.",
    name: "Current Poll",
    text: "",
    settings: {}
  },
  {
    id: "poll-category-list-default",
    type: "poll-category-list",
    group: "poll-category-list",
    label: "Category List",
    icon: "☰",
    description: "All poll categories as links to the home page.",
    name: "Poll Categories",
    text: "",
    settings: {
      listTitle: "Categories",
      categorySort: "alphabetical",
      categoryListFlow: "rows",
      fontSize: "18",
      color: "#18324a",
      bold: "true",
      alignment: "left",
      itemGap: "8",
      backgroundMode: "color",
      backgroundColor: "#e8f6fc",
      backgroundColor2: "#eaf4ff",
      backgroundImageUrl: "",
      backgroundStyleKey: "",
      panelBorderColor: "#c6e8f5"
    }
  },
  {
    id: "poll-social-share",
    type: "social-share",
    group: "social-share",
    label: "Social Share",
    icon: "↗",
    description: "Share buttons that generate post text from the current poll.",
    name: "",
    text: "",
    settings: {
      shareLabel: "Share this poll",
      shareTemplate: 'I just answered: "{pollQuestion}" What would you pick? {url}',
      shareHashtags: "StarCaster,WYR",
      shareVia: "",
      shareLabelSize: "14",
      shareIconBackground: "#ffffff",
      shareIconSize: "36",
      shareGlyphSize: "20",
      shareIconGap: "12"
    }
  },
  {
    id: "social-icons-row",
    type: "social",
    group: "social",
    label: "Social Icons",
    icon: "@",
    description: "A ready-to-edit strip of social media icons with links.",
    name: "",
    text: "",
    settings: { variant: "icons-row" }
  },
  {
    id: "table-standard",
    type: "table",
    group: "table",
    label: "Data Table",
    icon: "⊞",
    description: "A configurable data table with headers.",
    name: "",
    text: "",
    settings: { variant: "standard" }
  },
  /* Two tiles, one module type (operator, 2026-08-16: "keep both tiles").
     `slideshow` and `slider` merged into `carousel`; the tiles survive as
     PRESETS because they are how an operator thinks about the choice — you
     know whether you want one big picture or a shelf of cards before you
     place anything. All either tile does is preset `format`, and the Format
     dropdown in the panel flips between them afterwards without rebuilding
     the module or retyping its content. */
  {
    id: "carousel-slideshow",
    type: "carousel",
    group: "carousel",
    label: "Slideshow",
    icon: "🖼",
    description: "One image at a time, full width, advancing on its own.",
    name: "",
    text: "",
    settings: { format: "slideshow" }
  },
  {
    id: "carousel-cards",
    type: "carousel",
    group: "carousel",
    label: "Card Slider",
    icon: "⇆",
    description: "A horizontal shelf of linked cards with images and copy.",
    name: "",
    text: "",
    settings: { format: "cards" }
  },
  {
    id: "feature-cards-standard",
    type: "feature-cards",
    group: "feature-cards",
    label: "Feature Cards",
    icon: "▦",
    description: "A row of linked tiles — image, title, short copy, and a link. Wraps to fewer columns on small screens.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "program-list-standard",
    type: "program-list",
    group: "program-list",
    label: "Programs",
    icon: "🗓",
    description: "A schedule of classes or clinics — days, times, coaches and prices, in a timetable a phone can read.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "breadcrumb-standard",
    type: "breadcrumb",
    group: "breadcrumb",
    label: "Breadcrumb",
    icon: "›",
    description: "A horizontal breadcrumb trail linking back through the page hierarchy.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "table-of-contents-standard",
    type: "table-of-contents",
    group: "table-of-contents",
    label: "Table of Contents",
    icon: "≡",
    description: "Lists this page's headings as jump links, read from the page itself, so it always matches what is published.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "confetti-celebration",
    type: "confetti",
    group: "special-effects",
    label: "Confetti",
    icon: "🎉",
    description: "Celebration burst — button click, on load, or game-layer trigger.",
    name: "Confetti",
    text: "",
    settings: {
      particleCount: "100",
      spread: "70",
      originX: "0.5",
      originY: "0.6",
      zIndex: "12000",
      trigger: "button",
      buttonLabel: "Confetti",
      disableForReducedMotion: "false",
      sound: "pop",
      popVolume: "35"
    }
  },
  {
    // Galaxy module 2/6 (task 86bc7f5hg). The description carries the words
    // people would SEARCH for — stars, spiral, space, nebula, particles —
    // because scoreModuleMatch reads it as well as the label.
    id: "special-effects-galaxy",
    type: "galaxy",
    group: "special-effects",
    label: "Galaxy",
    icon: "✦",
    description: "Animated spiral galaxy: a star field of particles that slowly turns, twinkles, and can be dragged to rotate. Space, stars, nebula, particles.",
    name: "",
    text: "",
    settings: {
      // The engine defaults (GALAXY_SETTING_DEFAULTS in galaxy-field.ts) …
      seed: "27",
      particleCount: "4000",
      arms: "2",
      turns: "2.35",
      armWidth: "40",
      coreSize: "12",
      coreStrength: "66",
      flareStars: "7",
      starSize: "2",
      spinSpeed: "10",
      spinDirection: "clockwise",
      differential: "50",
      flowSpeed: "30",
      twinkle: "60",
      // … placement, as TractorNav does it …
      placement: "window",
      height: "480",
      posX: "0",
      posY: "0",
      zIndex: "-9999",
      // … and the reference picture's look.
      glow: "70",
      opacity: "100",
      flareSize: "41",
      flareIntensity: "28",
      haze: "#23435F",
      hazeStrength: "55",
      c1: "#F5F6FB",
      c2: "#6DCBF4",
      c3: "#7AB1FE",
      c4: "#F87915",
      c5: "#FA994C",
      w1: "52",
      w2: "15",
      w3: "18",
      w4: "7",
      w5: "8",
      posterUrl: ""
    }
  },
  {
    id: "blog-post-create-standard",
    type: "blog-post-create",
    group: "blog",
    label: "Create Post (Admin)",
    icon: "✎",
    description: "Admin form that lets a logged-in project user create a new blog post. Place on a back-end admin page.",
    name: "",
    text: "",
    settings: { defaultStatus: "draft" }
  },
  {
    id: "blog-post-manager-standard",
    type: "blog-post-manager",
    group: "blog",
    label: "Post Manager (Admin)",
    icon: "⊞",
    description: "Admin CRUD table listing all blog posts with edit and delete actions. Place on a back-end admin page.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "event-detail-standard",
    type: "event-detail",
    group: "events",
    label: "Event Page",
    icon: "🎟",
    description: "One event in full — when, where, the details and a link to book. Reads the event from the page address, so one page serves them all.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "event-calendar-standard",
    type: "event-calendar",
    group: "events",
    label: "Event Calendar",
    icon: "📅",
    description: "The events visitors see — a month grid, an upcoming list, or a row of cards.",
    name: "",
    text: "",
    settings: { layout: "month" }
  },
  {
    id: "media-manager-standard",
    type: "media-manager",
    // "admin", not a media-specific group. The operator went looking for the
    // Event Manager under Admin and it was filed under Events (open question,
    // 2026-09-01) — so a management panel goes where he actually looks, beside
    // Team Users and Site Settings, rather than beside the Image module.
    group: "admin",
    label: "Media Manager (Admin)",
    icon: "\ud83d\uddbc\ufe0f",
    description: "Upload images and video, and browse the project's gallery. Place on a back-end admin page.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "event-manager-standard",
    type: "event-manager",
    group: "events",
    label: "Event Manager (Admin)",
    icon: "📅",
    description: "Admin table of every event, with an inline form to add and edit them. Place on a back-end admin page.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "blog-card-manager-standard",
    type: "blog-card-manager",
    group: "blog",
    label: "Card Manager (Admin)",
    icon: "▭",
    description: "Visual designer for the blog post card template — element order, visibility, layout, and style. Saves project-wide. Place on a back-end admin page.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "messaging-topic-list-standard",
    type: "messaging-topic-list",
    group: "blog",
    label: "Topic List",
    icon: "◉",
    description: "Displays messaging topics as clickable pills, list, or dropdown that filter the blog post feed.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "messaging-tag-list-standard",
    type: "messaging-tag-list",
    group: "blog",
    label: "Tag List",
    icon: "#",
    description: "Displays messaging tags as a cloud, pills, or list that filter the blog post feed.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "blog-category-manager-standard",
    type: "blog-category-manager",
    group: "blog",
    label: "Category Manager (Admin)",
    icon: "☰",
    description: "Admin CRUD panel for creating, editing, and deleting blog categories. Place on a back-end admin page.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "blog-tag-cloud-standard",
    type: "blog-tag-cloud",
    group: "blog",
    label: "Tag Cloud",
    icon: "#",
    description: "Tag navigation widget — cloud, pills, or list — that filters posts by ?tag=slug.",
    name: "",
    text: "",
    settings: { layout: "cloud" }
  },
  {
    id: "blog-post-tags-standard",
    type: "blog-post-tags",
    group: "blog",
    label: "Post Tags",
    icon: "⊕",
    description: "Displays the tags attached to a blog post as styled pills at the bottom of the post.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "blog-post-standard",
    type: "blog-post",
    group: "blog",
    label: "Blog Post",
    icon: "✍",
    description: "Full blog post editor: title, featured image, rich-text body, categories, tags, and SEO fields.",
    name: "",
    text: "",
    settings: { status: "draft" }
  },
  {
    id: "blog-category-filter-pills",
    type: "blog-category-filter",
    group: "blog",
    label: "Category Filter",
    icon: "⊙",
    description: "Pill, list, or dropdown filter that navigates to ?category=slug and pairs with a Post Feed.",
    name: "",
    text: "",
    settings: { layout: "pills" }
  },
  {
    id: "blog-related-posts-standard",
    type: "blog-related-posts",
    group: "blog",
    label: "Related Posts",
    icon: "↗",
    description: "A row of posts related to the current one by category, tag, or manual selection.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "blog-latest-posts-standard",
    type: "blog-latest-posts",
    group: "blog",
    label: "Latest Blog Posts",
    icon: "🆕",
    description: "A row of cards for the most recently published posts, optionally narrowed to chosen tags or categories.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "blog-newsletter-subscribe-standard",
    type: "blog-newsletter-subscribe",
    group: "blog",
    label: "Newsletter Subscribe",
    icon: "✉",
    description: "Email capture block backed by a CRM form — headline, description, and styled submit field.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "blog-toc-standard",
    type: "blog-toc",
    group: "blog",
    // Not the automatic "Table of Contents" (table-of-contents, SC-863): this
    // one's headings are typed by hand, and it does not show on a published
    // page. Named apart so the module list never offers two of one name.
    label: "Table of Contents (hand-typed)",
    icon: "≡",
    description: "A hand-typed list of headings. Shown in the Builder only; for one on the live page use Table of Contents.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "blog-author-bio-standard",
    type: "blog-author-bio",
    group: "blog",
    label: "Author Bio",
    icon: "👤",
    description: "Author photo, name, role, bio, and social links — typically placed at the end of a post.",
    name: "",
    text: "",
    settings: { layout: "horizontal" }
  },
  {
    id: "blog-post-card-standard",
    type: "blog-post-card",
    group: "blog",
    label: "Post Card",
    icon: "▭",
    description: "A manually configured single-post preview card — title, image, excerpt, and meta.",
    name: "",
    text: "",
    settings: { cardLayout: "vertical" }
  },
  {
    id: "blog-post-card-horizontal",
    type: "blog-post-card",
    group: "blog",
    label: "Post Card (Horizontal)",
    icon: "▬",
    description: "A side-by-side post card with image on the left and content on the right.",
    name: "",
    text: "",
    settings: { cardLayout: "horizontal" }
  },
  {
    id: "blog-post-list-grid",
    type: "blog-post-list",
    group: "blog",
    label: "Post Feed (Grid)",
    icon: "⊞",
    description: "A filterable grid of blog post cards with featured image, excerpt, and meta.",
    name: "",
    text: "",
    settings: { layout: "grid", columns: "3" }
  },
  /*
   * Tag Results and Category Results are the same blog-post-list module with
   * its filter bar narrowed to one control. They exist as separate palette
   * entries because the operator searching the library for "tag" found seven
   * modules that LINK to a tag page and none that IS one (2026-09-03) - the
   * feed does read ?tag= and ?category= from the URL, but nothing in its name
   * or description said so. Presets of one type are established here:
   * blog-post-list-grid and blog-post-list-list are already two of them.
   */
  {
    id: "blog-post-list-tag-results",
    type: "blog-post-list",
    group: "blog",
    label: "Tag Results",
    icon: "#",
    description: "A feed of every post carrying the tag in the page's ?tag= URL parameter, with a tag selector above it. Put it on a /tags page and point Tag Cloud or Post Tags links at that page.",
    name: "",
    text: "",
    settings: { layout: "list", columns: "1", filterMode: "tag", showSearch: "false", showDateFilter: "false" }
  },
  {
    id: "blog-post-list-category-results",
    type: "blog-post-list",
    group: "blog",
    label: "Category Results",
    icon: "☷",
    description: "A feed of every post in the category named by the page's ?category= URL parameter, with a category selector above it. The same module as Tag Results, set to categories.",
    name: "",
    text: "",
    settings: { layout: "list", columns: "1", filterMode: "category", showSearch: "false", showDateFilter: "false" }
  },
  {
    id: "blog-post-list-author-results",
    type: "blog-post-list",
    group: "blog",
    label: "Author Results",
    icon: "✎",
    description: "A feed of every post by the author named in the page's ?author= URL parameter, with an author selector above it. The same module as Tag Results, set to authors.",
    name: "",
    text: "",
    settings: { layout: "list", columns: "1", filterMode: "author", showSearch: "false", showDateFilter: "false" }
  },
  {
    id: "blog-post-list-list",
    type: "blog-post-list",
    group: "blog",
    label: "Post Feed (List)",
    icon: "☰",
    description: "A filterable list of blog post summaries with image thumbnail and meta.",
    name: "",
    text: "",
    settings: { layout: "list", columns: "1" }
  },
  {
    id: "blog-search-standard",
    type: "blog-search",
    group: "blog",
    label: "Blog Search",
    icon: "⌕",
    description: "Search field that sends a query to the Blog Search Results module via a URL parameter.",
    name: "",
    text: "",
    settings: { placeholder: "Search posts…", buttonLabel: "Search", searchParam: "search" }
  },
  {
    id: "blog-search-results-standard",
    type: "blog-search-results",
    group: "blog",
    label: "Blog Search Results",
    icon: "▤",
    description: "Lists blog posts matching the current search query — thumbnail, title, excerpt, and last updated date.",
    name: "",
    text: "",
    settings: { searchParam: "search", limit: "50" }
  },
  {
    id: "site-search-standard",
    type: "site-search",
    group: "site-search",
    label: "Site Search",
    icon: "⌕",
    description: "Search box that searches every module on every page. Sends the query to a Site Search Results module.",
    name: "",
    text: "",
    settings: {
      placeholder: "Search this site…",
      buttonLabel: "Search",
      searchParam: "q",
      targetPageUrl: "/search",
      showButton: "true",
      showLabel: "false",
      labelText: "Search",
      labelPosition: "above",
      labelBold: "false",
      labelColor: "",
      labelFontSize: "",
      fieldWidth: "0",
      fieldHeight: "40",
      buttonTextColor: "",
      buttonFontSize: "",
      buttonBold: "true",
      buttonBorderWidth: "0",
      buttonBorderStyle: "solid",
      buttonBorderColor: "",
      accentColor: "",
      borderRadius: "8",
      marginTop: "0",
      marginBottom: "0",
      marginLeft: "0",
      marginRight: "0"
    }
  },
  {
    id: "site-search-results-standard",
    type: "site-search-results",
    group: "site-search",
    label: "Site Search Results",
    icon: "▤",
    description: "Lists the pages matching the current search, best match first, with the matching text highlighted.",
    name: "",
    text: "",
    settings: {
      searchParam: "q",
      limit: "50",
      // Off by default (operator, 2026-08-12). The results module is meant to
      // be paired with a Site Search box elsewhere — the panel's own note says
      // so — and a results block that brings its own form guarantees two forms
      // on the page for anyone who follows that advice. Only NEW modules get
      // this; every module already placed carries "true" explicitly.
      showSearchField: "false",
      showResultCount: "true",
      showOtherMatches: "true",
      showMatchLocation: "false",
      emptyMessage: "Nothing on this site matched that search.",
      placeholder: "Search this site…",
      buttonLabel: "Search",
      showLabel: "false",
      labelText: "Search",
      labelPosition: "above",
      labelBold: "false",
      labelColor: "",
      labelFontSize: "",
      fieldWidth: "0",
      fieldHeight: "40",
      buttonTextColor: "",
      buttonFontSize: "",
      buttonBold: "true",
      buttonBorderWidth: "0",
      buttonBorderStyle: "solid",
      buttonBorderColor: "",
      accentColor: "",
      borderRadius: "8",
      marginTop: "0",
      marginBottom: "0",
      marginLeft: "0",
      marginRight: "0"
    }
  },
  {
    id: "admin-team-users-table",
    type: "admin-team-users",
    group: "admin",
    label: "Team Users",
    icon: "👥",
    description: "CRUD table of project admin team members — add, edit, and remove editors and admins.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "admin-modules-list",
    type: "admin-modules",
    group: "admin",
    label: "Premium Modules",
    icon: "⊞",
    description: "Lists the premium module groups enabled for this project and allows toggling them on or off.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "admin-login-form",
    type: "admin-login",
    group: "admin",
    label: "Admin Login",
    icon: "🔐",
    description: "Login form for project admin team members. Validates credentials and redirects to /admin on success.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "bug-report-default",
    type: "bug-report",
    group: "bug-report",
    label: "Bug Report",
    icon: "🐞",
    description: "Floats a small bug icon in a page corner; clicking opens a popup where a visitor describes the problem and attaches screenshots. Visibility can be limited to signed-in clients or staff.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "news-headlines-default",
    type: "news-headlines",
    group: "news-headlines",
    label: "News Headlines",
    icon: "📰",
    description: "Shows the newest headlines from news feeds you choose, with source, time, topic and a short excerpt, each linking to the original story. It updates itself, so the section never goes stale.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "quiz-default",
    type: "quiz",
    group: "quiz",
    label: "Quiz",
    icon: "?",
    description: "A short quiz: one question at a time, the visitor picks an answer and sees at once whether it was right, with an explanation and a source link, then a score at the end. Nothing they pick is saved.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "word-cloud-default",
    type: "word-cloud",
    group: "word-cloud",
    label: "Word cloud",
    icon: "☁",
    description: "A list of words, each with a weight from 1 to 10 that sets its size. Pick the font, colours and spacing; the cloud draws the same on every screen.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "faq-default",
    type: "faq",
    group: "faq",
    label: "Questions and answers",
    icon: "?",
    description: "A list of questions. Each one opens and closes its answer when a visitor clicks it or presses Enter or Space.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "audio-default",
    type: "audio",
    group: "audio",
    label: "Audio player",
    icon: "♪",
    description: "Plays an audio file chosen from Media on the page. No autoplay. An optional transcript folds open under it.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "booking-calendar-default",
    type: "booking-calendar",
    group: "booking-calendar",
    label: "Booking Calendar",
    icon: "📅",
    description: "Visitors pick a day, pick a free time shown in their own time zone, fill a short form and book a meeting. Each visitor lands in the project CRM with the booking attached. Hours, meeting length and wording are set on the Booking Manager.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "spirality-tasks-default",
    type: "spirality-tasks",
    group: "spirality-tasks",
    label: "Spirality Tasks",
    icon: "✓",
    description: "A sign-in to Spirality for your team, then a project's tasks grouped by status. Open a task to read and reply, or submit a new one. Joining is by invite email only.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "admin-nav-link",
    type: "admin-nav-link",
    group: "admin",
    label: "Admin Nav Link",
    icon: "🔗",
    description: "Conditional link that only appears once an admin is signed in (admin nav cookie is set). Drop it in the header to give admins a discreet way back into the admin area.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "admin-site-settings",
    type: "admin-site-settings",
    group: "admin",
    label: "Site Settings",
    icon: "⚙️",
    description: "Settings panel for the tenant's own admin area. Currently one field: the Contact Alert Email recipients notified whenever a public contact form is submitted — one address or several.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "admin-blog-links",
    type: "admin-blog-links",
    group: "admin",
    label: "Blog Tag Manager",
    icon: "🏷️",
    description: "A manager for blog TAGS. Lists every tag with its post count; click a count to see the posts carrying that tag and open any of them. Rename a tag across every post that carries it (renaming onto an existing tag merges them) or remove it everywhere. Categories are managed by the Blog Category Manager module, and relating articles to each other is the Related Articles module - neither is here.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "admin-related-articles",
    type: "admin-related-articles",
    group: "admin",
    label: "Related Articles",
    icon: "🔗",
    description: "Hand-pick the articles that belong together. Choose a category or tag, tick the articles, and press Relate Checked - those become the related articles the Related Posts module shows in its hand-picked mode. Relations are mutual: relating A to B relates B to A. Categories appear here only as a way to choose articles; the Blog Category Manager module owns editing them.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "admin-booking-manager",
    type: "admin-booking-manager",
    group: "admin",
    label: "Booking Manager",
    icon: "📅",
    description: "The admin screen for the booking calendar: weekly opening hours (several time ranges a day), days off and blocked dates, the time zone, meeting length, the gap between meetings, minimum notice, how far ahead visitors may book, the wording visitors see, and every booking with a link to the visitor's CRM contact and a Cancel button that frees the time.",
    name: "",
    text: "",
    settings: {}
  },
  {
    id: "admin-support-form",
    type: "admin-support-form",
    group: "admin",
    label: "Support Request Form",
    icon: "🛟",
    description: "Lets a signed-in site admin report a problem: priority, title, description and an optional screenshot. Saves the request and emails the Support Alert Email set in StarCaster under Settings > Projects > Edit. Can also list the admin's own recent requests.",
    name: "",
    text: "",
    settings: {}
  }
];

// StarCaster: strip palette entries whose backing capability is disabled
// (the module code stays; see lib/builder-client/adapters/capabilities.ts).
if (!BUILDER_CAPABILITIES.playerPortal) {
  for (let i = modulePaletteGroups.length - 1; i >= 0; i -= 1) {
    if (modulePaletteGroups[i].value === "player-portal") modulePaletteGroups.splice(i, 1);
  }
  for (let i = modulePaletteItems.length - 1; i >= 0; i -= 1) {
    if (modulePaletteItems[i].group === "player-portal" || modulePaletteItems[i].type === "player-portal") {
      modulePaletteItems.splice(i, 1);
    }
  }
}
