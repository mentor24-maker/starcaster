"use client";

import Image from "next/image";
import { isVideoFile, MEDIA_DIRECT_UPLOAD_MAX_BYTES, uploadFileToBlob } from "@/lib/media-blob-upload";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type CSSProperties, type FormEvent, type MouseEvent, type ReactElement, Suspense, createContext, createElement, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { type PageAddressMap, resolvePageLinksInHtml, resolvePageLinksInSettings } from "@/lib/page-link";
import { handleSectionJumpClick, useJumpToAddressSection } from "@/lib/section-jump";
import { type HeadingAnchorAllocator, addHeadingAnchors, applyHeadingAnchors, planHeadingAnchors } from "@/lib/heading-anchors";
import {
  type PageHeading,
  pickTableOfContentsEntries,
  readPageHeadings,
  resolveTableOfContentsSettings,
  sameHeadings,
  tableOfContentsEmptyNote
} from "@/lib/table-of-contents";
import {
  EMPTY_MEDIA_FILTERS,
  MEDIA_ASPECTS,
  mediaAssetMatchesFilters,
  mediaFiltersActive,
  mediaTagKey,
  mediaTagOptions,
  normalizeMediaTag,
  type MediaFilters
} from "@/lib/media-manager-filters";
import type { BuilderTemplateSection } from "@/lib/builder-template";
import { relatedIdsFor, relationChangesForPost, type PostRelationPair } from "@/lib/blog-post-relations";
import { blogPostViewHref, blogPostViewLink, dateInputToPublishedAt, pickPostPagePath, publishedAtToDateInput } from "@/lib/blog-post-editor-meta";
import {
  builderBackgroundParallaxActive,
  createDefaultBackgroundSettings,
  formatHeadingContent,
  formatPlainTextContent,
  formatRichTextContent,
  getBuilderBackgroundStyle,
  getBuilderRowOverlayScreenStyle,
  getSectionShapeLayerStyle,
  getLayoutColumns,
  groupJoinedSections,
  isPlainTextVariant,
  resolvePublicBuilderAssetUrl
} from "@/lib/builder-template";
import { imageProps } from "@/lib/image-renditions";
import { BuilderBackgroundLayer } from "@/components/builder/builder-background-layer";
import {
  BUILDER_DEVICE_SCOPE_ATTRIBUTE,
  buildCellDeviceCss,
  buildSectionDeviceCss
} from "@/components/builder/builder-device-css";
import {
  BUILDER_MODULE_DEVICE_SCOPE_ATTRIBUTE,
  buildModuleDeviceCss
} from "@/components/builder/builder-module-device-css";
import { BLOG_FEED_PAGE_SIZE, readAllPages } from "@/components/builder/blog-feed-paging";
import { managerCountLabel, managerPostStatus, readAllManagerPosts } from "@/components/builder/blog-manager-list";
import {
  latestPostsEmptyReason,
  resolveLatestPostsSettings,
  selectLatestPosts
} from "@/lib/blog-latest-posts";

/** Feature cards sit up to three across the content column. */
const FEATURE_CARD_SIZES = "(max-width: 700px) 100vw, 400px";
import { parseTableData } from "@/lib/builder-table-data";
import { parseBuilderCardItems, parseCardBody } from "@/lib/builder-card-items";
import { carouselSeamShift, carouselShortestDelta } from "@/lib/builder-carousel-loop";
import {
  getCarouselImageFrameStyle,
  getCarouselImageShadowGutter
} from "@/lib/builder-carousel-image-frame";
import { normalizeBuilderHexColor } from "@/lib/builder-hex-color";
import {
  type CloudTag,
  PLACEHOLDER_TAGS,
  blogTagsToCloudTags,
  activeTagSlug,
  maxTagCount,
  parseCloudTags,
  resolveTagCloudSettings,
  tagFontSize,
  tagHref
} from "@/lib/blog-tag-cloud";
import { crmSubmitErrorOutcome, crmSubmitSuccessOutcome } from "@/lib/crm-form-submit-outcome";
import { createFormVisitStamp } from "@/lib/form-visit-stamp";
import { buildMegaColumns, navLinkTargetProps, type NavMegaColumn } from "@/lib/builder-nav-mega";
import { parsePrograms, formatSessionHours } from "@/lib/builder-program-list";
import {
  getNavMegaColumnCount,
  getNavModuleClassNames,
  getNavModuleStyle,
  isNavMegaMenu,
  showsNavDropdownArrow
} from "@/lib/builder-nav-style";
import { sanitizeEmbedHtml } from "@/lib/sanitize-html";
import {
  buildCrmFormRenderContext,
  crmFormStylesToRenderStyles,
  publicFormFields
} from "../lib/crmFormStyles.js";
import {
  CRM_FORM_STYLES_EVENT,
  type CrmFormStylesEventDetail
} from "./builder/builder-crm-form-module-settings";
import { BugReportModule, type SiteWideBugReport } from "./builder/builder-bug-report-module";
import { SpiralityTasksModule } from "./builder/builder-spirality-tasks-module";
import { BookingManagerModule } from "./builder/builder-booking-manager-module";
import { BookingCalendarModule } from "./builder/builder-booking-calendar-module";
import { NewsHeadlinesModule } from "./builder/builder-news-headlines-module";
import { QuizModule } from "./builder/builder-quiz-module";
import { FaqModule } from "./builder/builder-faq-module";
import { WordCloudModule } from "./builder/builder-word-cloud-module";
import { AudioModule } from "./builder/builder-audio-module";
import { BuilderOnlyNote } from "./builder/builder-only-note";
import {
  parseRelatedPosts as parseManualRelatedRows,
  resolveManualEntries,
  unavailableNote,
  MANUAL_POSTS_LOAD_FAILED_NOTE,
  type ManualEntry
} from "./builder/related-posts-manual";
import { parseBreadcrumbItems } from "./builder/builder-breadcrumb-module-settings";
import {
  ADMIN_LOGIN_PATH,
  AUTH_CHECK_UNAVAILABLE_MESSAGE,
  getAdminAuthHeaders,
  isAuthCheckUnavailable,
  isAdminLogoutHref,
  isAdminNavCookieSet,
  readApiErrorMessage,
  redirectAfterAdminLogout,
  setAdminSessionToken,
} from "@/lib/public-admin-session";
import { resolveSessionProjectId, starcasterScopedHeaders } from "@/lib/adapters/starcaster-app";
import type { CrmThemePalette } from "@/components/builder/builder-utils";
import {
  buildSiteSearchIndex,
  htmlToPlainText,
  searchSite,
  type SiteSearchMatch,
  type SiteSearchPageInput,
  type SiteSearchResult
} from "@/lib/site-search";
import { normalizeSocialIconBackgroundColor } from "@/lib/social-icon-background";
import { buildIcs, calendarEntryForEvent, googleCalendarUrl, outlookCalendarUrl } from "../lib/calendarFile.js";
import { BuilderConfettiRuntime } from "@/components/builder-confetti-runtime";
import { TractorNavRuntime } from "@/components/builder-tractor-nav-module";
import { GALAXY_REPLAY_EVENT, GalaxyRuntime } from "@/components/builder-galaxy-module";
import { readGalaxyMotion } from "@/lib/galaxy-field";
import { BuilderPollModuleRuntime, BuilderSocialShareRuntime } from "@/components/builder-poll-runtime";
import { PollCategoryListPreview } from "@/components/builder/poll-category-list-preview";
import {
  HEADLINE_ROTATOR_DEFAULT_FONT_SIZE,
  computeHeadlineRotatorFadeInDelay,
  computeHeadlineRotatorTransitionMs,
  getHeadlineRotatorPositionStyle,
  parseHeadlineRotatorEntries,
  resolveHeadlineRotatorMinHeight,
  type HeadlineRotatorEntry
} from "@/lib/headline-rotator";
import {
  getAlignmentClass,
  getButtonModuleStyle,
  getHeadingModuleStyle,
  getBuilderThemeStyleVars,
  getBuilderThemePageMarginStyle,
  getThemeRootVars,
  type BuilderThemeStyles,
  getShellBackgroundLayers,
  type ThemeShellBackgroundSource,
  columnHasOnlySectionScopedOverlayModules,
  getOverlayFlowCollapsedColumnStyle,
  getOverlayFlowCollapsedModuleStyle,
  getOverlayFlowCollapsedSectionStyle,
  getSectionScopedOverlayColumnStyle,
  getSectionScopedOverlayModuleStyle,
  isOverlayImageModule,
  isSectionScopedOverlayDecor,
  resolveSectionScopedOverlaySectionZIndex,
  sectionHasOnlyPageOverlayImageModules,
  sectionHasOnlySectionScopedOverlayModules,
  getCellContentAlignmentStyle,
  getAdminDataTableThemeStyle,
  getCrmFormThemeContextStyle,
  getCrmThemePaletteVars,
  getModuleAlignment,
  getModuleBackgroundSettings,
  getTableWrapStyle,
  getSectionMarginStyle,
  getSectionColumnGapStyle,
  getSectionColumnPercent,
  getSectionBandPaddingStyle,
  getSectionButtonRoleVars,
  getSectionSurfaceTone,
  getSectionGridTemplate,
  getSectionHorizontalMarginStyle,
  getSectionMinHeightStyle,
  getSectionOffsetStyle,
  getSectionPaddingStyle,
  getSectionWidthStyle,
  getModuleNudgeTransform,
  getModuleOuterSpacingStyle,
  getModuleStackStyleFor,
  getPlainTextModuleStyle,
  getTextModuleFrameStyle,
  getTextModuleRhythmStyle,
  getTextModuleWidthStyle,
  getVideoEmbedSource,
  isVideoMedia
} from "@/components/builder/builder-utils";
import { BuilderCodeEmbed } from "@/components/builder/builder-code-embed";
import { BuilderBodyPortal } from "@/components/builder/builder-body-portal";
import { BuilderImagePickerField } from "@/components/builder/builder-image-picker-field";
import { BuilderEventHarvest } from "@/components/builder/builder-event-harvest";
import { BuilderRichTextEditor } from "@/components/builder-rich-text-editor";
import {
  formatEventWhen,
  isSameDay,
  monthGrid,
  normalizeEventStatus,
} from "@/lib/event-format";
import {
  WEEKDAY_SHORT,
  describeRecurrence,
  eventTimeZone,
  expandOccurrences,
  formatOccurrenceDate,
  formatTimeRange,
  isValidTimeZone,
  isoToZonedInput,
  zonedInputToIso,
  addDays,
  weekdayOf,
  type RecurrenceOverride,
  type RecurrenceRule,
} from "@/lib/event-recurrence";
import {
  calendarTimeZone,
  datesRange,
  eventPageHref,
  formatWeekLabel,
  groupByDate,
  occurrenceOn,
  scheduleBetween,
  todayIn,
  weekDates,
  type ScheduleItem,
} from "@/lib/event-schedule";
import { BuilderImagePreview } from "@/components/builder/builder-image-preview";
import {
  BuilderFloatingImageRuntime,
  shouldFloatingImageUseOverlayHost
} from "@/components/builder-floating-image-runtime";
import { getModuleTrigger } from "@/lib/module-trigger";
import { GameModuleOverlayHosts } from "@/components/game-module-overlay-hosts";
import { useSitePlayerRegistration } from "@/components/use-site-player-registration";
import { BuilderSpeechBubbleRuntime } from "@/components/builder-speech-bubble-runtime";
import { BuilderReminderRuntime } from "@/components/builder-reminder-runtime";
import { SpeechBubblePreview } from "@/components/builder/speech-bubble-preview";
import { resolveEmailMergeTokensForPreview } from "@/lib/builder-email-template";
import { getPlayerPortalAuthSettings, PlayerPortalAuthForm } from "@/components/player-portal-auth-form";
import { useGoogleFontLinks } from "@/components/builder/use-google-font-links";
import { useLibraryFontFaces } from "@/components/builder/use-library-font-faces";
import { skipLinkTargetElementId } from "@/lib/skip-link-target";

type BuilderTemplatePreviewProps = {
  layoutSections: BuilderTemplateSection[];
  pageBackground: import("@/lib/builder-template").BackgroundSettings;
  /** Document-level theme; when omitted, content renders with the pre-theme baseline. */
  theme?: import("@/lib/builder-template").BuilderTheme;
  /** Builder theme palette for CRM form color tokens. */
  themePalette?: import("@/components/builder/builder-utils").CrmThemePalette;
  /** Saved theme container styles (margins, border, blur, contrast). */
  themeStyles?: BuilderThemeStyles;
  /** Linked saved theme — supplies default website shell background when page background is unset. */
  themeShellBackground?: ThemeShellBackgroundSource;
  showShell?: boolean;
  emailPreview?: boolean;
  /** When true (Builder /preview), speech bubbles with game/on-load triggers do not auto-fire. */
  previewMode?: boolean;
  /**
   * True only when this tree IS a published tenant page (BuilderPublicSitePage).
   * Modules that render differently on the live site read this instead of
   * sniffing the DOM for an ancestor class — a child cannot query for an
   * ancestor that is in its own not-yet-committed render pass.
   */
  liveSite?: boolean;
  /** Project ID for contact form submissions on live landing pages. */
  projectId?: string;
  /** The published page's id, for modules that ask the server about themselves (News Headlines). */
  pageId?: string;
  /** When false, page margins are applied by an outer public-site wrapper instead. */
  applyThemePageMargins?: boolean;
  /** When true, shell background is rendered by BuilderViewportShellLayout (or similar). */
  suppressShellBackground?: boolean;
  /**
   * Page id → that page's CURRENT slug, for links stored by reference
   * (lib/builder-client/page-link.js, task 86bcxmrw2). The live site gets it
   * from /api/public/page; the Builder preview builds it from the page list.
   * Without it a reference renders its saved fallback address — exactly what
   * the link showed before references existed.
   */
  pageAddresses?: PageAddressMap | null;
  /**
   * The Bug Report module set to "Every page of the site" (SC-804), picked by
   * the server from the project's published pages. On a live page it renders
   * once, here, and every Bug Report module in the page's own sections stands
   * down, so a page that has its own never shows two icons. Ignored off the
   * live site: the Builder shows each page as it is.
   */
  siteWideBugReport?: SiteWideBugReport | null;
  /**
   * The section the live page's hidden "Skip to content" link jumps to
   * (SC-857), picked by `pickSkipLinkTarget`. Matched by object identity, not
   * id: copies of one saved section share an id. That section wears the
   * link's target id and `tabIndex={-1}`, so focus moves there, not just the
   * scroll position. Only honoured with `liveSite`.
   */
  skipLinkTarget?: BuilderTemplateSection | null;
};

/**
 * The page-address map, for every module at any depth (a table cell's modules
 * render through BuilderModulePreview too). One context so no module has to be
 * handed it, and no module can forget to resolve.
 */
const PageAddressContext = createContext<PageAddressMap | null>(null);
const PageIdContext = createContext<string>("");

/**
 * True when a site-wide Bug Report is showing on this live page (SC-804). A
 * page's own Bug Report modules read it and render nothing: "site-wide
 * overrides the page", one icon, never two stacked in a corner. A context, not
 * a prop, because a module can sit at any depth (a table cell's modules render
 * through BuilderModulePreview too).
 */
const SiteWideBugReportContext = createContext(false);

/**
 * The page's heading anchors (task SC-856): the id each Text module's headings
 * get, planned once for the whole page so a repeated heading is numbered
 * across modules (`junior-programs`, `junior-programs-2`), plus an allocator
 * holding every id the page uses, for rich text that arrives later (a blog
 * post's body). Null outside a drawn page (an email), where nothing is added.
 */
type HeadingAnchorPlan = { ids: Map<string, string[]>; allocator: HeadingAnchorAllocator };
const HeadingAnchorContext = createContext<HeadingAnchorPlan | null>(null);

/**
 * Rich text with its heading anchors. A module the page-wide plan covers takes
 * its planned ids; anything else is numbered against a FORK of the page's ids,
 * so drawing it twice gives the same ids both times.
 */
function useAnchoredRichText(html: string, moduleId?: string): string {
  const plan = useContext(HeadingAnchorContext);
  return useMemo(() => {
    if (!plan || !html) return html;
    const planned = moduleId ? plan.ids.get(moduleId) : undefined;
    return planned ? applyHeadingAnchors(html, planned) : addHeadingAnchors(html, plan.allocator.fork());
  }, [plan, html, moduleId]);
}

function TextModulePreview({ module }: { module: import("@/lib/builder-template").BuilderTemplateModule }) {
  const variant = module.settings.variant ?? "";
  // Simple Text keeps every other text-module behaviour (alignment, width,
  // background) and changes only how the copy itself is turned into HTML —
  // plus the type overrides, which are its own since it has no type scale.
  const isPlainText = isPlainTextVariant(module.settings);
  const formatted = isPlainText ? formatPlainTextContent(module.text) : formatRichTextContent(module.text);
  // Rich text only: Simple Text is the operator's own markup, left as typed.
  const anchored = useAnchoredRichText(isPlainText ? "" : formatted, module.id);
  const html = isPlainText ? formatted : anchored;

  return (
    <div
      className={`builder-preview-text builder-preview-text-${variant || "default"}`}
      style={{
        ...getTextModuleWidthStyle(module.settings),
        ...(isPlainText ? getPlainTextModuleStyle(module.settings) : {}),
        ...getTextModuleRhythmStyle(module.settings),
        ...getTextModuleFrameStyle(module.settings)
      }}
      dangerouslySetInnerHTML={{ __html: html || "" }}
    />
  );
}

/**
 * A blog post's body, its headings anchored like a Text module's (task SC-856).
 * The body is fetched after the page has drawn, so the address's `#heading` is
 * looked for again once it is on screen — the page's own look found nothing.
 */
function BlogPostBodyHtml({ body, jumpToAddress }: { body: string; jumpToAddress: boolean }) {
  const html = useAnchoredRichText(formatRichTextContent(body) || "");
  useJumpToAddressSection(jumpToAddress, html);
  return <div className="blog-post-body builder-preview-text" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Every Text module on the page, in the order the page shows them. */
function planPageHeadingAnchors(layoutSections: BuilderTemplateSection[]): HeadingAnchorPlan {
  const entries: Array<{ key: string; html: string }> = [];
  const reserved: string[] = [];
  for (const section of layoutSections || []) {
    if (section.anchorName) reserved.push(section.anchorName);
    for (const module of section.modules || []) {
      if (module.type !== "text" || isPlainTextVariant(module.settings) || !module.id) continue;
      entries.push({ key: module.id, html: formatRichTextContent(module.text) });
    }
  }
  return planHeadingAnchors(entries, reserved);
}

type ContactFormField = {
  id: string;
  label: string;
  type: "text" | "email" | "tel";
};

function normalizeNavPath(value: string) {
  const path = value.split("?")[0]?.split("#")[0] || "/";
  let normalized = path.endsWith("/") && path.length > 1 ? path.slice(0, -1) : path;
  if (normalized && !normalized.startsWith("/") && !/^https?:/i.test(normalized) && !normalized.startsWith("mailto:")) {
    normalized = `/${normalized}`;
  }
  return normalized === "/home" ? "/" : normalized;
}

// The home item never takes the active highlight. Landing on "/" is the
// default state of the site rather than a place you navigated to, so lighting
// up Home reads as a stuck button; every other page still highlights.
// It also mops up bare "#" hrefs, which normalize to "/" and would otherwise
// all light up on the home page.
function isNavPathActive(href: string, activePath: string) {
  const normalized = normalizeNavPath(href || "#");
  if (normalized === "/") return false;
  return normalized === activePath;
}

function toPublicHref(href: string): string {
  const clean = href.trim();
  if (!clean || clean === "#" || /^https?:/i.test(clean) || clean.startsWith("mailto:")) return clean || "#";
  // The home page is "/", with or without a section named after it ("/home#team"
  // → "/#team", task SC-852), so a link to the home page's own section from the
  // home page stays on the page instead of loading /home.
  if (clean.startsWith("/")) return clean === "/home" ? "/" : clean.startsWith("/home#") ? `/${clean.slice(5)}` : clean;
  if (clean === "home") return "/";
  if (clean.startsWith("home#")) return `/${clean.slice(4)}`;
  return `/${clean.replace(/^\/+/, "")}`;
}

function getContactFormMode(settings: Record<string, string>): "squeeze" | "standard" | "custom" {
  return settings.formMode === "standard" || settings.formMode === "custom"
    ? settings.formMode
    : "squeeze";
}

function getContactFormFields(mode: "squeeze" | "standard" | "custom"): ContactFormField[] {
  const standardFields: ContactFormField[] = [
    { id: "firstName", label: "First name", type: "text" },
    { id: "lastName", label: "Last name", type: "text" },
    { id: "email", label: "Email", type: "email" },
    { id: "phone", label: "Phone", type: "tel" }
  ];

  if (mode === "squeeze") {
    return [standardFields[0], standardFields[2]];
  }

  return standardFields;
}

function ContactFormPreview({
  settings,
  projectId = "",
  liveSite = false,
}: {
  settings: Record<string, string>;
  projectId?: string;
  liveSite?: boolean;
}) {
  const mode = getContactFormMode(settings);
  const fields = getContactFormFields(mode);
  const [values, setValues] = useState<Record<string, string>>({});
  const [honeypot, setHoneypot] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [visitStamp] = useState(createFormVisitStamp);

  // Only a real visit is stamped (SC-964); the canvas sends none.
  useEffect(() => {
    if (liveSite) visitStamp.prime();
  }, [liveSite, visitStamp]);

  async function submitContactForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setIsSubmitting(true);

    try {
      const { response, data } = await visitStamp.send(async (stamp) => {
        const response = await fetch("/api/contact", {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            formMode: mode,
            firstName: values.firstName ?? "",
            lastName: values.lastName ?? "",
            email: values.email ?? "",
            phone: values.phone ?? "",
            projectId,
            companyWebsite: honeypot,
            _stamp: stamp
          })
        });
        return { response, data: await response.json().catch(() => ({})) };
      });

      if (!response.ok) {
        throw new Error(readApiErrorMessage(data, "Failed to submit the form."));
      }

      const success = data as { message?: string };
      setMessage(success.message ?? "Thanks. Your information has been saved.");
      setValues({});
      setHoneypot("");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Failed to submit the form.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form className="builder-contact-form" onSubmit={submitContactForm}>
      <input
        type="text"
        name="companyWebsite"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="builder-contact-honeypot"
        value={honeypot}
        onChange={(event) => setHoneypot(event.target.value)}
      />
      {message ? <div className="builder-contact-form-message">{message}</div> : null}
      {error ? <div className="builder-contact-form-error">{error}</div> : null}
      <div className="builder-contact-form-fields">
        {fields.map((field) => (
          <label className="builder-contact-form-field" key={field.id}>
            <span>{field.label}</span>
            <input
              type={field.type}
              placeholder={field.label}
              value={values[field.id] ?? ""}
              onChange={(event) => setValues((current) => ({ ...current, [field.id]: event.target.value }))}
              required={field.id === "firstName" || field.id === "email"}
            />
          </label>
        ))}
      </div>
      {mode === "custom" ? (
        <BuilderOnlyNote liveSite={liveSite} className="builder-contact-form-stub">
          Custom form builder coming soon. Standard fields are shown for now.
        </BuilderOnlyNote>
      ) : null}
      <button className="builder-contact-form-submit" disabled={isSubmitting} type="submit">
        {isSubmitting ? "Submitting..." : "Submit"}
      </button>
    </form>
  );
}

type CrmFormField = { key: string; label: string; type: string; required: boolean; options?: string[]; width?: string };
type CrmFormStyles = Record<string, string | undefined>;
type CrmFormData = {
  id?: string;
  heading: string;
  submitLabel: string;
  successMessage: string;
  errorMessage: string;
  accentColor?: string;
  styles?: CrmFormStyles;
  fields: CrmFormField[];
  crmConfigId: string;
};

function crmPreviewInputType(fieldType: string) {
  if (fieldType === "boolean") return "checkbox";
  if (fieldType === "textarea" || fieldType === "select") return fieldType;
  return fieldType || "text";
}

/**
 * The two words a dropdown shows on the Builder canvas when its Options box is
 * still empty, so the field does not draw as a blank control while the page is
 * being designed. They are CANVAS ONLY — see crmSelectHasNothingToChoose.
 */
const CRM_SELECT_CANVAS_SAMPLE = ["Option one", "Option two"];

function crmConfiguredSelectOptions(field: CrmFormField): string[] {
  return Array.isArray(field.options) ? field.options : [];
}

/**
 * The field types whose answer is picked from the field's Options list:
 * Dropdown (`select`), Dropdown choose-several (`multiselect`, task
 * 86bcynpyf), Choose one (`radio`) and Choose several (`checkboxes`, task
 * 86bcynjv7). All four read the same `options` array.
 */
const CRM_CHOICE_FIELD_TYPES = new Set(["select", "multiselect", "radio", "checkboxes"]);

/**
 * A choice field the tenant never gave any options to — a dropdown, a set of
 * round buttons or a set of tick boxes with nothing in it to choose.
 *
 * This is the DEFAULT state of a newly added choice field, not a
 * misconfiguration: each is a field type any tenant can add
 * (public/js/crm.js), its Options box is free text with no validation, and
 * lib/crmConfigStore.js defaults `options` to []. Leave the box blank and the
 * field arrives here.
 */
function crmSelectHasNothingToChoose(field: CrmFormField): boolean {
  return CRM_CHOICE_FIELD_TYPES.has(field.type) && crmConfiguredSelectOptions(field).length === 0;
}

/** A field whose control is a GROUP of inputs, labelled by a fieldset legend. */
function crmIsChoiceGroupField(field: CrmFormField): boolean {
  return field.type === "radio" || field.type === "checkboxes";
}

/** The answer as the API stores it: a "Choose several" list joined into text. */
function crmAnswerText(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value.join(", ");
  return value ?? "";
}

/**
 * "Dropdown list (choose several)" (`multiselect`, task 86bcynpyf).
 *
 * A plain `<select multiple>` is a box you must hold Ctrl or ⌘ in to pick a
 * second answer, which most visitors never discover. This is a button that
 * looks like the single dropdown and opens a list of tick boxes; the closed
 * button names what is chosen ("Writing, Music").
 *
 * Keyboard: Tab reaches the button, Enter/Space (or ↓) opens it, Tab moves
 * through the tick boxes, Space or Enter toggles one, Escape closes the list
 * and returns to the button. Clicking outside or tabbing away closes it.
 *
 * Required = at least one ticked. The tick boxes are not in the page while the
 * list is closed, so they cannot carry `required` themselves; a hidden proxy
 * input holding the joined answer does, and hands focus to the button when the
 * browser points the visitor at it.
 */
function CrmMultiSelectDropdown({
  field,
  options,
  chosen,
  labelId,
  onChange
}: {
  field: CrmFormField;
  options: string[];
  chosen: string[];
  labelId?: string;
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const focusFirstOnOpen = useRef(false);
  const baseId = useId();
  const buttonId = `${baseId}-button`;
  const listId = `${baseId}-list`;

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const onPointerDown = (event: Event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !focusFirstOnOpen.current) return;
    focusFirstOnOpen.current = false;
    listRef.current?.querySelector<HTMLInputElement>("input[type=checkbox]")?.focus();
  }, [open]);

  function toggle(option: string) {
    const next = chosen.includes(option)
      ? chosen.filter((o) => o !== option)
      : options.filter((o) => o === option || chosen.includes(o));
    onChange(next);
  }

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }

  const summary = chosen.join(", ");

  return (
    <div
      className="builder-crm-form-multiselect"
      ref={wrapRef}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          close(true);
        }
      }}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (open && next && wrapRef.current && !wrapRef.current.contains(next)) setOpen(false);
      }}
    >
      <button
        type="button"
        id={buttonId}
        ref={buttonRef}
        className="builder-crm-form-multiselect-button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={labelId ? `${labelId} ${buttonId}` : undefined}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            focusFirstOnOpen.current = true;
            if (open) listRef.current?.querySelector<HTMLInputElement>("input[type=checkbox]")?.focus();
            else setOpen(true);
          }
        }}
      >
        <span className={summary ? "builder-crm-form-multiselect-summary" : "builder-crm-form-multiselect-summary is-placeholder"}>
          {summary || "Select…"}
        </span>
      </button>
      <input
        className="builder-crm-form-multiselect-proxy"
        type="text"
        tabIndex={-1}
        aria-hidden="true"
        required={field.required}
        value={summary}
        onChange={() => {}}
        onFocus={() => buttonRef.current?.focus()}
      />
      {open ? (
        <div
          className="builder-crm-form-multiselect-list"
          id={listId}
          ref={listRef}
          role="group"
          aria-labelledby={labelId}
        >
          {options.map((option) => (
            <label className="builder-crm-form-choice" key={option}>
              <input
                type="checkbox"
                name={field.key}
                value={option}
                checked={chosen.includes(option)}
                onChange={() => toggle(option)}
                onKeyDown={(event) => {
                  // Enter on a tick box would otherwise submit the whole form.
                  if (event.key === "Enter") {
                    event.preventDefault();
                    toggle(option);
                  }
                }}
              />
              <span>{option}</span>
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function CrmFormFieldControl({
  field,
  value,
  onChange,
  labelId
}: {
  field: CrmFormField;
  value: string | string[];
  onChange: (key: string, nextValue: string | string[]) => void;
  /** The id of the question's label, for controls that are not a <label>'s own input. */
  labelId?: string;
}) {
  const inputType = crmPreviewInputType(field.type);
  const textValue = Array.isArray(value) ? value.join(", ") : value;

  if (field.type === "multiselect") {
    // Same rule as the dropdown: a live page never reaches the sample —
    // CrmFormPreview drops an option-less multiselect from a published form.
    const configured = crmConfiguredSelectOptions(field);
    return (
      <CrmMultiSelectDropdown
        field={field}
        options={configured.length ? configured : CRM_SELECT_CANVAS_SAMPLE}
        chosen={Array.isArray(value) ? value : []}
        labelId={labelId}
        onChange={(next) => onChange(field.key, next)}
      />
    );
  }

  if (field.type === "radio" || field.type === "checkboxes") {
    // Same rule as the dropdown below: a live page never reaches the sample —
    // CrmFormPreview drops an option-less choice field from a published form.
    const configured = crmConfiguredSelectOptions(field);
    const options = configured.length ? configured : CRM_SELECT_CANVAS_SAMPLE;
    if (field.type === "radio") {
      return (
        <div className="builder-crm-form-choices" role="radiogroup">
          {options.map((option) => (
            <label className="builder-crm-form-choice" key={option}>
              <input
                type="radio"
                name={field.key}
                value={option}
                required={field.required}
                checked={textValue === option}
                onChange={() => onChange(field.key, option)}
              />
              <span>{option}</span>
            </label>
          ))}
        </div>
      );
    }
    const chosen = Array.isArray(value) ? value : [];
    // HTML has no "tick at least one" rule for a group, so every box carries
    // `required` until one is ticked — the browser then blocks an empty submit
    // and lets any single tick through.
    const needsOne = field.required && chosen.length === 0;
    return (
      <div className="builder-crm-form-choices">
        {options.map((option) => (
          <label className="builder-crm-form-choice" key={option}>
            <input
              type="checkbox"
              name={field.key}
              value={option}
              required={needsOne}
              checked={chosen.includes(option)}
              onChange={(event) => {
                const next = event.target.checked
                  ? options.filter((o) => o === option || chosen.includes(o))
                  : chosen.filter((o) => o !== option);
                onChange(field.key, next);
              }}
            />
            <span>{option}</span>
          </label>
        ))}
      </div>
    );
  }

  if (field.type === "textarea") {
    return (
      <textarea
        name={field.key}
        required={field.required}
        rows={4}
        value={textValue}
        onChange={(event) => onChange(field.key, event.target.value)}
      />
    );
  }

  if (field.type === "select") {
    // A live page never reaches this fallback: CrmFormPreview drops an
    // option-less dropdown from a published form entirely (see visibleFields).
    // Without that filter these two words render to visitors as real choices
    // they can submit into the tenant's CRM as contact data.
    const configured = crmConfiguredSelectOptions(field);
    const options = configured.length ? configured : CRM_SELECT_CANVAS_SAMPLE;
    return (
      <select
        name={field.key}
        required={field.required}
        value={textValue}
        onChange={(event) => onChange(field.key, event.target.value)}
      >
        <option value="">Select…</option>
        {options.map((option) => (
          <option key={option} value={option}>{option}</option>
        ))}
      </select>
    );
  }

  if (field.type === "boolean") {
    return (
      <input
        type="checkbox"
        name={field.key}
        checked={textValue === "true"}
        onChange={(event) => onChange(field.key, event.target.checked ? "true" : "")}
      />
    );
  }

  return (
    <input
      type={inputType}
      name={field.key}
      required={field.required}
      value={value}
      onChange={(event) => onChange(field.key, event.target.value)}
    />
  );
}

function CrmFormPreview({
  settings,
  theme,
  themePalette,
  projectId = "",
  liveSite = false
}: {
  settings: Record<string, string>;
  theme?: import("@/lib/builder-template").BuilderTheme;
  themePalette?: import("@/components/builder/builder-utils").CrmThemePalette;
  projectId?: string;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  const crmFormId = settings.crmFormId ?? "";
  const [form, setForm] = useState<CrmFormData | null>(null);
  const [values, setValues] = useState<Record<string, string | string[]>>({});
  // Two copies of one form on a page must not share label ids.
  const formUid = useId();
  const [honeypot, setHoneypot] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [visitStamp] = useState(createFormVisitStamp);

  // Only a real visit is stamped (SC-964); the canvas sends none.
  useEffect(() => {
    if (liveSite && crmFormId) visitStamp.prime();
  }, [liveSite, crmFormId, visitStamp]);

  useEffect(() => {
    if (!crmFormId) return;
    fetch(`/api/crm/forms/${encodeURIComponent(crmFormId)}`, { credentials: "include" })
      .then((r) => r.json())
      .then((d) => {
        const formData = d?.data ?? d?.form ?? null;
        setForm(formData && typeof formData === "object" && formData.id ? formData : null);
      })
      .catch(() => {});
  }, [crmFormId]);

  // The Builder's Form Appearance panel announces each change so the canvas
  // follows it at once, without a copy of the styles stored in the page.
  useEffect(() => {
    if (!crmFormId || typeof window === "undefined") return;
    const onStyles = (event: Event) => {
      const detail = (event as CustomEvent<CrmFormStylesEventDetail>).detail;
      if (!detail || detail.formId !== crmFormId) return;
      setForm((current) => {
        if (!current) return current;
        const widths = detail.fieldWidths;
        const fields = widths
          ? (current.fields ?? []).map((f) => (f.key in widths ? { ...f, width: widths[f.key] } : f))
          : current.fields;
        return { ...current, styles: detail.styles, fields };
      });
    };
    window.addEventListener(CRM_FORM_STYLES_EVENT, onStyles);
    return () => window.removeEventListener(CRM_FORM_STYLES_EVENT, onStyles);
  }, [crmFormId]);

  async function submitCrmForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setIsSubmitting(true);

    try {
      const { response, data } = await visitStamp.send(async (stamp) => {
        const response = await fetch("/api/crm/contact-submit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: crmAnswerText(values.email),
            // A "Choose several" answer goes as readable text ("Writing, Music");
            // the route joins any list it is sent the same way.
            data: Object.fromEntries(
              Object.entries(values).filter(([k]) => k !== "email").map(([k, v]) => [k, crmAnswerText(v)])
            ),
            crm_form_id: crmFormId,
            projectId,
            pageUrl: typeof window !== "undefined" ? window.location.pathname + window.location.search : "",
            _trap: honeypot,
            _stamp: stamp
          })
        });
        return { response, data: await response.json().catch(() => ({})) };
      });

      if (!response.ok) {
        throw new Error(readApiErrorMessage(data, "Failed to submit the form."));
      }

      // The form's own Success Message, and its redirect on a live site —
      // lib/builder-client/crm-form-submit-outcome.ts (task 86bcwy44f).
      const outcome = crmSubmitSuccessOutcome(form, data, liveSite);
      setValues({});
      setHoneypot("");
      if (outcome.kind === "redirect") {
        window.location.assign(outcome.url);
        return;
      }
      setMessage(outcome.message);
    } catch (submitError) {
      // The visitor sees the form's Error Message; the technical reason goes
      // to the console, where whoever is debugging the site can find it.
      const outcome = crmSubmitErrorOutcome(form, submitError);
      if (outcome.kind === "error" && outcome.detail) console.warn("[crm form] submit failed:", outcome.detail);
      setError(outcome.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  if (!crmFormId) {
    return (
      <BuilderOnlyNote liveSite={liveSite} className="builder-contact-form-stub">
        No CRM form selected. Set a Form ID in module settings.
      </BuilderOnlyNote>
    );
  }

  if (!form) {
    return <div className="builder-contact-form-stub">Loading form…</div>;
  }

  const renderContext = buildCrmFormRenderContext(themePalette, theme?.typography);
  const themeContextStyle = getCrmFormThemeContextStyle(themePalette, theme);
  // The FORM RECORD, always — never a copy kept in the page's settings. Pages
  // saved before 2026-10-10 still carry `crmFormStyleSnapshot`; it is ignored,
  // because it froze the colours at the moment the panel was opened and kept
  // showing them on the live site after the CRM editor changed them.
  const renderStyles = crmFormStylesToRenderStyles(form.styles, form.accentColor, renderContext);
  // A dropdown with nothing to choose is not a usable field on a published
  // page, so it is left out rather than drawn empty: an empty `<select>` that
  // the tenant also marked required cannot be satisfied, and browser
  // constraint validation then blocks the whole form for every visitor —
  // trading demo data leaking out for a form nobody can submit. On the canvas
  // the field stays, with its sample options, so it is still there to design.
  const visibleFields = publicFormFields(form.fields ?? []).filter(
    (field) => !(liveSite && crmSelectHasNothingToChoose(field))
  );
  /*
   * Every field was dropped by the filter above. On a published page that is a
   * heading and a Submit button over nothing — and a click posts, writes an
   * empty contact row and thanks the visitor for it (ticket 86bbvqcbk,
   * finding 3). `saveForm` refuses a form with no fields at all, so reaching
   * this takes a form whose fields are ALL option-less dropdowns: rare, not
   * impossible. The canvas still draws it, which is where it can be fixed.
   */
  if (liveSite && visibleFields.length === 0) return null;
  // Labels above sit in a flex column, where `alignSelf: start` would shrink
  // the label to its words and lose Label Align; stretched, text-align works.
  const labelStyle = {
    justifySelf: renderStyles.cssVars['--crm-form-label-justify'],
    textAlign: renderStyles.normalized.labelAlign as CSSProperties['textAlign'],
    alignSelf: renderStyles.normalized.labelPosition === "above" ? 'stretch' : 'start'
  } as CSSProperties;
  const shellStyle = {
    ...themeContextStyle,
    ...renderStyles.shell
  } as CSSProperties;
  const headingStyle = {
    ...themeContextStyle,
    ...renderStyles.heading
  } as CSSProperties;
  const formStyle = {
    ...themeContextStyle,
    ...renderStyles.form
  } as CSSProperties;
  const buttonStyle = {
    ...renderStyles.button
  } as CSSProperties;
  // Label Position and Required Mark (SC-860). Half width only means
  // something with labels above: beside, every question is a label|box row of
  // the form's own two-track grid, and two of those cannot share a line.
  const labelsAbove = renderStyles.normalized.labelPosition === "above";
  const showRequiredMark = renderStyles.normalized.requiredMarker !== "none";
  const fieldClass = (base: string, field: CrmFormField) =>
    labelsAbove && field.width === "half" ? `${base} is-half` : base;
  const labelText = (field: CrmFormField) => (
    <>
      {field.label}
      {showRequiredMark && field.required ? (
        <span className="builder-crm-form-required" aria-hidden="true">*</span>
      ) : null}
    </>
  );

  return (
    <div className="builder-crm-form-shell" style={shellStyle}>
      {form.heading ? (
        <div className="builder-contact-form-heading" style={headingStyle}>
          {form.heading}
        </div>
      ) : null}
      <form
        className={`builder-contact-form builder-crm-form${labelsAbove ? " is-labels-above" : ""}`}
        onSubmit={submitCrmForm}
        style={formStyle}
      >
        <input type="text" name="_trap" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} style={{ display: "none" }} aria-hidden="true" tabIndex={-1} />
        {message ? <div className="builder-contact-form-message">{message}</div> : null}
        {error ? <div className="builder-contact-form-error">{error}</div> : null}
        <div className="builder-contact-form-fields">
          {visibleFields.map((field) => {
            const labelId = `${formUid}-label-${field.key}`;
            const control = (
              <CrmFormFieldControl
                field={field}
                value={values[field.key] ?? ""}
                labelId={labelId}
                onChange={(key, nextValue) => setValues((prev) => ({ ...prev, [key]: nextValue }))}
              />
            );
            // A dropdown of tick boxes holds a button AND several inputs, so it
            // cannot sit inside a <label> either; its label is named by id.
            if (field.type === "multiselect") {
              return (
                <div className={fieldClass("builder-contact-form-field builder-crm-form-multiselect-field", field)} key={field.key}>
                  <span id={labelId} style={labelStyle}>{labelText(field)}</span>
                  {control}
                </div>
              );
            }
            // A group of round buttons or tick boxes is one question with many
            // inputs, so it is a fieldset named by its legend — a <label> may
            // hold only one control.
            if (crmIsChoiceGroupField(field)) {
              return (
                <fieldset className={fieldClass("builder-contact-form-field builder-crm-form-choice-field", field)} key={field.key}>
                  <legend style={labelStyle}>{labelText(field)}</legend>
                  {control}
                </fieldset>
              );
            }
            return (
              <label className={fieldClass(field.type === "boolean" ? "builder-contact-form-field builder-crm-form-boolean-field" : "builder-contact-form-field", field)} key={field.key}>
                <span style={labelStyle}>{labelText(field)}</span>
                {control}
              </label>
            );
          })}
        </div>
        <button className="builder-contact-form-submit" disabled={isSubmitting} style={buttonStyle} type="submit">
          {isSubmitting ? "Submitting…" : form.submitLabel || "Submit"}
        </button>
      </form>
    </div>
  );
}

// ── CRM Contacts Table ────────────────────────────────────────────────────────

function getCrmProjectHeaders(projectIdOverride?: string): Record<string, string> {
  const headers = starcasterScopedHeaders();
  if (projectIdOverride) headers["X-Project-ID"] = projectIdOverride;
  return headers;
}

type CrmContactsField = { key: string; label: string; type: string; required?: boolean };
type CrmContact = { id: string; email: string; data: Record<string, string>; createdAt?: string; source?: string };
type CrmConfigData = { id: string; name?: string; standardFields?: string[]; standard_fields?: string[]; customFields?: CrmContactsField[]; custom_fields?: CrmContactsField[] };

const STANDARD_CONTACT_FIELDS: CrmContactsField[] = [
  { key: "first_name", label: "First Name", type: "text" },
  { key: "last_name",  label: "Last Name",  type: "text" },
  { key: "phone",      label: "Phone",      type: "tel"  },
  { key: "company",    label: "Company",    type: "text" },
  { key: "job_title",  label: "Job Title",  type: "text" },
  { key: "city",       label: "City",       type: "text" },
  { key: "state",      label: "State",      type: "text" },
  { key: "zip",        label: "Zip",        type: "text" },
  { key: "country",    label: "Country",    type: "text" },
  { key: "website",    label: "Website",    type: "url"  },
  { key: "notes",      label: "Notes",      type: "textarea" },
  { key: "source",     label: "Source",     type: "text" },
  { key: "tags",       label: "Tags",       type: "text" },
];

function getContactFields(config: CrmConfigData | null): CrmContactsField[] {
  if (!config) return [{ key: "email", label: "Email", type: "email" }];
  const stdKeys = new Set<string>(
    Array.isArray(config.standardFields) ? config.standardFields
    : Array.isArray(config.standard_fields) ? config.standard_fields
    : []
  );
  const stdFields = STANDARD_CONTACT_FIELDS.filter((f) => stdKeys.has(f.key));
  const customFields = Array.isArray(config.customFields) ? config.customFields
    : Array.isArray(config.custom_fields) ? config.custom_fields
    : [];
  return [{ key: "email", label: "Email", type: "email" }, ...stdFields, ...customFields];
}

const CONTACTS_TABLE_COLUMNS: CrmContactsField[] = [
  { key: "email", label: "Email", type: "email" },
  { key: "first_name", label: "First Name", type: "text" },
  { key: "last_name", label: "Last Name", type: "text" },
  { key: "phone", label: "Phone", type: "tel" },
];

type AdminTableSortDirection = "asc" | "desc";

function getContactColumnValue(contact: CrmContact, key: string): string {
  if (key === "email") return contact.email ?? "";
  if (key === "createdAt") return contact.createdAt ?? "";
  return String(contact.data?.[key] ?? "");
}

function compareAdminTableValues(
  a: string,
  b: string,
  direction: AdminTableSortDirection,
  asDate = false
): number {
  const dir = direction === "asc" ? 1 : -1;
  if (asDate) {
    const at = Date.parse(a) || 0;
    const bt = Date.parse(b) || 0;
    return (at - bt) * dir;
  }
  return a.localeCompare(b, undefined, { sensitivity: "base" }) * dir;
}

function formatAdminSortableHeader(
  label: string,
  column: string,
  sortColumn: string,
  sortDirection: AdminTableSortDirection
): string {
  if (sortColumn !== column) return label;
  return `${label} ${sortDirection === "asc" ? "▲" : "▼"}`;
}

function AdminTableActionIcon({ name }: { name: "view" | "edit" | "delete" | "clone" }) {
  if (name === "view") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 12s3.6-6 9-6 9 6 9 6-3.6 6-9 6-9-6-9-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="12" cy="12" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      </svg>
    );
  }
  if (name === "edit") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 20h9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      </svg>
    );
  }
  if (name === "clone") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 9a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2V9Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M5 15H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7h16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M10 11v6M14 11v6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

function AdminTableIconButton({
  icon,
  label,
  onClick,
  href,
  linkTarget,
  danger = false,
  disabled = false,
}: {
  icon: "view" | "edit" | "delete" | "clone";
  label: string;
  onClick?: () => void;
  href?: string;
  linkTarget?: string;
  danger?: boolean;
  disabled?: boolean;
}) {
  const className = `builder-admin-icon-btn${danger ? " builder-admin-icon-btn-danger" : ""}`;
  const glyph = (
    <span className="builder-admin-icon-btn-glyph">
      <AdminTableActionIcon name={icon} />
    </span>
  );
  if (href) {
    return (
      <a
        className={className}
        href={href}
        aria-label={label}
        title={label}
        target={linkTarget}
        rel={linkTarget === "_blank" ? "noopener noreferrer" : undefined}
      >
        {glyph}
      </a>
    );
  }
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      {glyph}
    </button>
  );
}

function CrmContactsTablePreview({
  settings,
  projectId: projectIdProp = "",
  theme,
  themePalette,
  liveSite = false,
}: {
  settings: Record<string, string>;
  projectId?: string;
  theme?: import("@/lib/builder-template").BuilderTheme;
  themePalette?: import("@/components/builder/builder-utils").CrmThemePalette;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  const crmConfigId    = settings.crmConfigId ?? "";
  const tableTitle     = settings.tableTitle || "Contacts";
  const showTitle      = settings.showTitle !== "false";
  const rowsPerPage    = Math.max(1, parseInt(settings.rowsPerPage ?? "20", 10) || 20);
  const showSearch     = settings.showSearch !== "false";
  const showAddButton  = settings.showAddButton !== "false";
  const addButtonLabel = settings.addButtonLabel || "Add Contact";
  const showViewBtn    = settings.showViewButton !== "false";
  const showEditBtn    = settings.showEditButton !== "false";
  const showDeleteBtn  = settings.showDeleteButton !== "false";

  const [config, setConfig]         = useState<CrmConfigData | null>(null);
  const [contacts, setContacts]     = useState<CrmContact[]>([]);
  const [loading, setLoading]       = useState(true);
  const [loadError, setLoadError]   = useState("");
  const [filterEmail, setFilterEmail]         = useState("");
  const [filterFirstName, setFilterFirstName] = useState("");
  const [filterLastName, setFilterLastName]   = useState("");
  const [filterPhone, setFilterPhone]         = useState("");
  const [sortColumn, setSortColumn]           = useState("email");
  const [sortDirection, setSortDirection]     = useState<AdminTableSortDirection>("asc");
  const [page, setPage]             = useState(1);
  const [viewContact, setViewContact] = useState<CrmContact | null>(null);
  const [editContact, setEditContact] = useState<CrmContact | null>(null);
  const [deleteContactTarget, setDeleteContactTarget] = useState<CrmContact | null>(null);
  const [editValues, setEditValues]   = useState<Record<string, string>>({});
  const [addMode, setAddMode]         = useState(false);
  const [addValues, setAddValues]     = useState<Record<string, string>>({});
  const [saving, setSaving]           = useState(false);
  const [deleting, setDeleting]       = useState(false);

  useEffect(() => {
    setLoading(true);
    setLoadError("");
    const headers = getCrmProjectHeaders(projectIdProp);
    const configUrl = crmConfigId ? `/api/crm/configs/${encodeURIComponent(crmConfigId)}` : "/api/crm/configs";
    fetch(configUrl, { credentials: "include", headers })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          throw new Error(readApiErrorMessage(d, `Failed to load CRM (${r.status})`));
        }
        const cfg: CrmConfigData | null = crmConfigId
          ? (d?.config ?? d?.data ?? (d?.id ? d : null))
          : (d?.configs?.[0] ?? d?.data?.[0] ?? null);
        setConfig(cfg);
        if (!cfg) return;
        const contactsRes = await fetch(`/api/crm/contacts?configId=${encodeURIComponent(cfg.id)}`, {
          credentials: "include",
          headers,
        });
        const d2 = await contactsRes.json().catch(() => ({}));
        if (!contactsRes.ok) {
          throw new Error(readApiErrorMessage(d2, `Failed to load contacts (${contactsRes.status})`));
        }
        const list = d2?.contacts ?? d2?.data ?? [];
        const loaded: CrmContact[] = Array.isArray(list) ? list : [];
        setContacts(loaded);
        // ?contact=<id> opens that contact (SC-910): the Booking Manager links
        // each booking to its contact BY ID, never by a copied name or email
        // (landmine 19).
        const linkedId = typeof window !== "undefined"
          ? (new URLSearchParams(window.location.search).get("contact") ?? "").trim()
          : "";
        if (linkedId) {
          const linked = loaded.find((c) => c.id === linkedId);
          if (linked) setViewContact(linked);
          else setLoadError(`The contact this link points to (id ${linkedId}) is not in this project's CRM. It may have been deleted.`);
        }
      })
      .catch((e: Error) => setLoadError(e.message || "Failed to load contacts."))
      .finally(() => setLoading(false));
  }, [crmConfigId, projectIdProp]);

  const fields = getContactFields(config);
  const tableCols = CONTACTS_TABLE_COLUMNS;
  const hasActions = showViewBtn || showEditBtn || showDeleteBtn;
  const hasActiveFilters = Boolean(filterEmail || filterFirstName || filterLastName || filterPhone);

  const filtered = contacts.filter((c) => {
    if (filterEmail) {
      const q = filterEmail.toLowerCase();
      if (!(c.email ?? "").toLowerCase().includes(q)) return false;
    }
    if (filterFirstName) {
      const q = filterFirstName.toLowerCase();
      if (!String(c.data?.first_name ?? "").toLowerCase().includes(q)) return false;
    }
    if (filterLastName) {
      const q = filterLastName.toLowerCase();
      if (!String(c.data?.last_name ?? "").toLowerCase().includes(q)) return false;
    }
    if (filterPhone) {
      const q = filterPhone.toLowerCase();
      if (!String(c.data?.phone ?? "").toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    const asDate = sortColumn === "createdAt";
    return compareAdminTableValues(
      getContactColumnValue(a, sortColumn),
      getContactColumnValue(b, sortColumn),
      sortDirection,
      asDate
    );
  });

  const totalPages   = Math.max(1, Math.ceil(sorted.length / rowsPerPage));
  const safePage     = Math.min(page, totalPages);
  const pageContacts = sorted.slice((safePage - 1) * rowsPerPage, safePage * rowsPerPage);
  const showFilterBar = showSearch || hasActions;

  function toggleSort(column: string) {
    if (sortColumn === column) {
      setSortDirection((dir) => (dir === "asc" ? "desc" : "asc"));
      return;
    }
    setSortColumn(column);
    setSortDirection("asc");
  }

  const scopedHeaders = () => getCrmProjectHeaders(projectIdProp);

  async function deleteContact(id: string) {
    const res = await fetch(`/api/crm/contacts/${encodeURIComponent(id)}`, {
      method: "DELETE",
      credentials: "include",
      headers: scopedHeaders(),
    });
    if (!res.ok) {
      alert("Failed to delete contact. Please try again.");
      return false;
    }
    setContacts((prev) => prev.filter((c) => c.id !== id));
    if (viewContact?.id === id) setViewContact(null);
    return true;
  }

  async function confirmDeleteContact() {
    if (!deleteContactTarget) return;
    setDeleting(true);
    try {
      const ok = await deleteContact(deleteContactTarget.id);
      if (ok) setDeleteContactTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  function openEdit(contact: CrmContact) {
    const vals: Record<string, string> = { email: contact.email ?? "" };
    fields.forEach((f) => { if (f.key !== "email") vals[f.key] = String(contact.data?.[f.key] ?? ""); });
    setEditValues(vals);
    setEditContact(contact);
  }

  async function saveEdit() {
    if (!editContact) return;
    setSaving(true);
    try {
      const email = (editValues.email ?? "").trim().toLowerCase();
      const data: Record<string, string> = {};
      fields.forEach((f) => { if (f.key !== "email") data[f.key] = editValues[f.key] ?? ""; });
      const res  = await fetch(`/api/crm/contacts/${encodeURIComponent(editContact.id)}`, {
        method:  "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...scopedHeaders() },
        body:    JSON.stringify({ email, data }),
      });
      const d       = await res.json();
      const updated = d?.contact ?? d?.data ?? { ...editContact, email, data };
      setContacts((prev) => prev.map((c) => (c.id === editContact.id ? updated : c)));
      setEditContact(null);
    } finally {
      setSaving(false);
    }
  }

  async function saveAdd() {
    if (!config) return;
    setSaving(true);
    try {
      const email = (addValues.email ?? "").trim().toLowerCase();
      const data: Record<string, string> = {};
      fields.forEach((f) => { if (f.key !== "email") data[f.key] = addValues[f.key] ?? ""; });
      const res  = await fetch("/api/crm/contacts", {
        method:  "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...scopedHeaders() },
        body:    JSON.stringify({ crmConfigId: config.id, email, data, source: "manual" }),
      });
      const d          = await res.json();
      const newContact = d?.contact ?? d?.data;
      if (newContact) setContacts((prev) => [newContact, ...prev]);
      setAddMode(false);
      setAddValues({});
    } finally {
      setSaving(false);
    }
  }

  if (loading)    return <div className="builder-contact-form-stub">Loading contacts…</div>;
  if (loadError)  return <div className="builder-contact-form-stub">{loadError}</div>;
  if (!config) {
    return (
      <BuilderOnlyNote liveSite={liveSite} className="builder-contact-form-stub">
        No CRM configured. Set one up in Builder › CRM, or select a config in module settings.
      </BuilderOnlyNote>
    );
  }

  return (
    <div
      className="builder-admin-data-table-module"
      style={getAdminDataTableThemeStyle(themePalette, theme)}
    >
      {showTitle && <h2 className="builder-admin-data-table-title">{tableTitle}</h2>}

      <div className="builder-admin-data-table-wrap">
        <table className="builder-admin-data-table">
          <thead>
            {showFilterBar && (
              <tr className="builder-admin-data-table-filter-row table-filter-row">
                {tableCols.map((f) => (
                  <th key={f.key}>
                    {showSearch && f.key === "email" && (
                      <input
                        className="builder-admin-data-table-filter-input"
                        type="search"
                        placeholder="Email"
                        value={filterEmail}
                        onChange={(e) => { setFilterEmail(e.target.value); setPage(1); }}
                      />
                    )}
                    {showSearch && f.key === "first_name" && (
                      <input
                        className="builder-admin-data-table-filter-input"
                        type="search"
                        placeholder="First Name"
                        value={filterFirstName}
                        onChange={(e) => { setFilterFirstName(e.target.value); setPage(1); }}
                      />
                    )}
                    {showSearch && f.key === "last_name" && (
                      <input
                        className="builder-admin-data-table-filter-input"
                        type="search"
                        placeholder="Last Name"
                        value={filterLastName}
                        onChange={(e) => { setFilterLastName(e.target.value); setPage(1); }}
                      />
                    )}
                    {showSearch && f.key === "phone" && (
                      <input
                        className="builder-admin-data-table-filter-input"
                        type="search"
                        placeholder="Phone"
                        value={filterPhone}
                        onChange={(e) => { setFilterPhone(e.target.value); setPage(1); }}
                      />
                    )}
                  </th>
                ))}
                <th />
                {hasActions && (
                  <th className="builder-admin-data-table-actions-col actions-col">
                    {showAddButton && (
                      <button
                        type="button"
                        className="btn tiny-btn"
                        onClick={() => { setAddValues({}); setAddMode(true); }}
                      >
                        {addButtonLabel}
                      </button>
                    )}
                  </th>
                )}
              </tr>
            )}
            <tr className="builder-admin-data-table-header-row">
              {tableCols.map((f) => (
                <th
                  key={f.key}
                  className="builder-admin-data-table-sortable"
                  onClick={() => toggleSort(f.key)}
                >
                  {formatAdminSortableHeader(f.label, f.key, sortColumn, sortDirection)}
                </th>
              ))}
              <th
                className="builder-admin-data-table-sortable"
                onClick={() => toggleSort("createdAt")}
              >
                {formatAdminSortableHeader("Added", "createdAt", sortColumn, sortDirection)}
              </th>
              {hasActions && <th className="builder-admin-data-table-actions-col">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {pageContacts.length === 0 ? (
              <tr>
                <td colSpan={tableCols.length + 1 + (hasActions ? 1 : 0)} className="builder-admin-data-table-empty">
                  {hasActiveFilters ? "No contacts match your filters." : "No contacts yet."}
                </td>
              </tr>
            ) : pageContacts.map((c) => (
              <tr key={c.id}>
                {tableCols.map((f) => (
                  <td key={f.key} className="builder-admin-data-table-cell">
                    {f.key === "email" ? (c.email ?? "") : String(c.data?.[f.key] ?? "")}
                  </td>
                ))}
                <td className="builder-admin-data-table-cell builder-admin-data-table-date">
                  {c.createdAt ? new Date(c.createdAt).toLocaleDateString() : "—"}
                </td>
                {hasActions && (
                  <td className="builder-admin-data-table-actions">
                    <div className="table-actions-row" role="group">
                      {showViewBtn && (
                        <AdminTableIconButton icon="view" label="View" onClick={() => setViewContact(c)} />
                      )}
                      {showEditBtn && (
                        <AdminTableIconButton icon="edit" label="Edit" onClick={() => openEdit(c)} />
                      )}
                      {showDeleteBtn && (
                        <AdminTableIconButton
                          icon="delete"
                          label="Delete"
                          danger
                          onClick={() => setDeleteContactTarget(c)}
                        />
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="builder-admin-data-table-pagination">
          <button type="button" disabled={safePage <= 1} onClick={() => setPage((p) => p - 1)}>‹ Prev</button>
          <span>Page {safePage} of {totalPages}</span>
          <button type="button" disabled={safePage >= totalPages} onClick={() => setPage((p) => p + 1)}>Next ›</button>
        </div>
      )}
      <div className="builder-admin-data-table-count">
        {filtered.length} contact{filtered.length !== 1 ? "s" : ""}
      </div>

      {/* View modal */}
      {viewContact && (
        <BuilderBodyPortal>
        <div className="crm-contacts-modal-overlay" onClick={() => setViewContact(null)}>
          <div className="crm-contacts-modal" onClick={(e) => e.stopPropagation()}>
            <div className="crm-contacts-modal-header">
              <strong>Contact Details</strong>
              <button type="button" className="crm-contacts-modal-close" onClick={() => setViewContact(null)}>✕</button>
            </div>
            <div className="crm-contacts-modal-body">
              {fields.map((f) => {
                const val = f.key === "email" ? (viewContact.email ?? "") : String(viewContact.data?.[f.key] ?? "");
                if (!val) return null;
                return (
                  <div key={f.key} className="crm-contacts-modal-row">
                    <span className="crm-contacts-modal-label">{f.label}</span>
                    <span className="crm-contacts-modal-value">{val}</span>
                  </div>
                );
              })}
              {viewContact.source && (
                <div className="crm-contacts-modal-row">
                  <span className="crm-contacts-modal-label">Source</span>
                  <span className="crm-contacts-modal-value">{viewContact.source}</span>
                </div>
              )}
              {viewContact.createdAt && (
                <div className="crm-contacts-modal-row">
                  <span className="crm-contacts-modal-label">Added</span>
                  <span className="crm-contacts-modal-value">{new Date(viewContact.createdAt).toLocaleString()}</span>
                </div>
              )}
            </div>
            <div className="crm-contacts-modal-footer">
              <button type="button" className="crm-contacts-modal-btn" onClick={() => setViewContact(null)}>Close</button>
            </div>
          </div>
        </div>
        </BuilderBodyPortal>
      )}

      {/* Edit modal */}
      {editContact && (
        <BuilderBodyPortal>
        <div className="crm-contacts-modal-overlay" onClick={() => !saving && setEditContact(null)}>
          <div className="crm-contacts-modal" onClick={(e) => e.stopPropagation()}>
            <div className="crm-contacts-modal-header">
              <strong>Edit Contact</strong>
              <button type="button" className="crm-contacts-modal-close" onClick={() => setEditContact(null)} disabled={saving}>✕</button>
            </div>
            <div className="crm-contacts-modal-body">
              {fields.map((f) => (
                <div key={f.key} className="crm-contacts-modal-row crm-contacts-modal-row-edit">
                  <label className="crm-contacts-modal-label">{f.label}</label>
                  {f.type === "textarea" ? (
                    <textarea
                      className="crm-contacts-modal-input"
                      rows={3}
                      value={editValues[f.key] ?? ""}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    />
                  ) : (
                    <input
                      className="crm-contacts-modal-input"
                      type={f.type || "text"}
                      value={editValues[f.key] ?? ""}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    />
                  )}
                </div>
              ))}
            </div>
            <div className="crm-contacts-modal-footer">
              <button type="button" className="crm-contacts-modal-btn" onClick={() => setEditContact(null)} disabled={saving}>Cancel</button>
              <button type="button" className="crm-contacts-modal-btn crm-contacts-modal-btn-primary" onClick={saveEdit} disabled={saving}>
                {saving ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </div>
        </div>
        </BuilderBodyPortal>
      )}

      {/* Add contact modal */}
      {addMode && (
        <BuilderBodyPortal>
        <div className="crm-contacts-modal-overlay" onClick={() => !saving && setAddMode(false)}>
          <div className="crm-contacts-modal" onClick={(e) => e.stopPropagation()}>
            <div className="crm-contacts-modal-header">
              <strong>Add Contact</strong>
              <button type="button" className="crm-contacts-modal-close" onClick={() => setAddMode(false)} disabled={saving}>✕</button>
            </div>
            <div className="crm-contacts-modal-body">
              {fields.map((f) => (
                <div key={f.key} className="crm-contacts-modal-row crm-contacts-modal-row-edit">
                  <label className="crm-contacts-modal-label">{f.label}</label>
                  {f.type === "textarea" ? (
                    <textarea
                      className="crm-contacts-modal-input"
                      rows={3}
                      value={addValues[f.key] ?? ""}
                      onChange={(e) => setAddValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    />
                  ) : (
                    <input
                      className="crm-contacts-modal-input"
                      type={f.type || "text"}
                      value={addValues[f.key] ?? ""}
                      onChange={(e) => setAddValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    />
                  )}
                </div>
              ))}
            </div>
            <div className="crm-contacts-modal-footer">
              <button type="button" className="crm-contacts-modal-btn" onClick={() => setAddMode(false)} disabled={saving}>Cancel</button>
              <button type="button" className="crm-contacts-modal-btn crm-contacts-modal-btn-primary" onClick={saveAdd} disabled={saving}>
                {saving ? "Adding…" : "Add Contact"}
              </button>
            </div>
          </div>
        </div>
        </BuilderBodyPortal>
      )}

      {/* Delete confirmation modal */}
      {deleteContactTarget && (
        <BuilderBodyPortal>
        <div className="crm-contacts-modal-overlay" onClick={() => !deleting && setDeleteContactTarget(null)}>
          <div className="crm-contacts-modal" onClick={(e) => e.stopPropagation()}>
            <div className="crm-contacts-modal-header">
              <strong>Delete Contact</strong>
              <button type="button" className="crm-contacts-modal-close" onClick={() => setDeleteContactTarget(null)} disabled={deleting}>✕</button>
            </div>
            <div className="crm-contacts-modal-body">
              <p className="builder-admin-data-table-delete-copy">
                Delete <strong>{deleteContactTarget.email}</strong>? This cannot be undone.
              </p>
            </div>
            <div className="crm-contacts-modal-footer">
              <button type="button" className="crm-contacts-modal-btn" onClick={() => setDeleteContactTarget(null)} disabled={deleting}>Cancel</button>
              <button type="button" className="crm-contacts-modal-btn crm-contacts-modal-btn-danger" onClick={confirmDeleteContact} disabled={deleting}>
                {deleting ? "Deleting…" : "Delete Contact"}
              </button>
            </div>
          </div>
        </div>
        </BuilderBodyPortal>
      )}
    </div>
  );
}

/*
 * The Breadcrumb trail as a visitor sees it (task 86bcxwe6z). The module had a
 * full settings panel and an editor card for months while this renderer did
 * not exist, so a published Breadcrumb was an empty gap on the live page.
 *
 * Links arrive already resolved: a crumb picked from the page list is stored
 * as `page:<id>|/path` and the caller runs resolvePageLinksInSettings over the
 * module's settings before it gets here. The defaults are the editor card's
 * (builder-module-card.tsx), so the two draw the same trail.
 */
/**
 * Table of Contents (task SC-863): the page's headings as jump links.
 *
 * It reads the headings the page SHOWS once they are on screen — every
 * h2–h6 with an id inside this page, in order (the ids come from SC-856's
 * heading anchors). Nothing is stored, so it always matches the page as
 * published. It keeps watching, because a blog post's body arrives after the
 * page has drawn; the re-read is cheap and changes nothing unless the
 * headings did.
 *
 * Clicking a link needs nothing here: the page's own click handler
 * (`handleSectionJumpClick`) glides to any `#id` on the page and puts it in
 * the address, the same as a section anchor.
 *
 * Until the first reading, and on a live page that has no headings, it
 * renders nothing at all — never a lone title over empty space (landmine 16).
 */
function TableOfContentsModule({
  settings,
  liveSite = false,
  emailPreview = false
}: {
  settings: Record<string, string>;
  liveSite?: boolean;
  emailPreview?: boolean;
}) {
  const toc = resolveTableOfContentsSettings(settings);
  const markerRef = useRef<HTMLSpanElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const [headings, setHeadings] = useState<PageHeading[] | null>(null);

  useEffect(() => {
    if (emailPreview || typeof window === "undefined") return;
    const self = navRef.current || markerRef.current;
    const root: Element = self?.closest("[data-builder-page]") || document.body;
    let frame = 0;
    const read = () => {
      frame = 0;
      const next = readPageHeadings(root, navRef.current);
      setHeadings((current) => (current && sameHeadings(current, next) ? current : next));
    };
    read();
    const observer = typeof MutationObserver === "function"
      ? new MutationObserver(() => {
          if (!frame) frame = window.requestAnimationFrame(read);
        })
      : null;
    observer?.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["id"] });
    return () => {
      observer?.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [emailPreview]);

  // An email cannot jump anywhere, and has no page to read.
  if (emailPreview) return null;

  const entries = headings ? pickTableOfContentsEntries(headings, toc) : [];
  if (entries.length === 0) {
    // A hidden marker, so the first reading can find which page it is on.
    const marker = <span ref={markerRef} hidden data-table-of-contents="" />;
    if (liveSite || headings === null) return marker;
    return (
      <>
        {marker}
        <BuilderOnlyNote liveSite={liveSite} className="builder-contact-form-stub">
          {tableOfContentsEmptyNote(toc.levels, headings.length > 0)}
        </BuilderOnlyNote>
      </>
    );
  }

  const color = toc.color || "#0f4f8f";
  return (
    <nav
      aria-label={toc.title || "On this page"}
      className="builder-preview-toc"
      data-table-of-contents=""
      ref={navRef}
      style={{ textAlign: toc.alignment, fontSize: toc.fontSize }}
    >
      {toc.title ? <p className="builder-preview-toc-title">{toc.title}</p> : null}
      <ul>
        {entries.map((entry) => (
          <li
            className={`builder-preview-toc-item builder-preview-toc-depth-${entry.depth}`}
            data-toc-depth={entry.depth}
            key={entry.id}
            style={entry.depth ? { paddingInlineStart: `${entry.depth * 1.25}em` } : undefined}
          >
            <a href={`#${encodeURIComponent(entry.id)}`} style={{ color }}>
              {entry.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function BreadcrumbModulePreview({
  settings,
  liveSite = false
}: {
  settings: Record<string, string>;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  // A crumb with no label has nothing to show a visitor; the editor card
  // numbers it ("Item 2") so the builder can find it, the page skips it.
  const items = parseBreadcrumbItems(settings).filter((item) => item.label.trim());
  if (items.length === 0) {
    if (liveSite) return null;
    return (
      <BuilderOnlyNote liveSite={liveSite} className="builder-contact-form-stub">
        This breadcrumb has no trail items yet — add them in module settings.
      </BuilderOnlyNote>
    );
  }
  const separator = settings.separator || "›";
  const fontSize = parseInt(settings.fontSize ?? "14", 10) || 14;
  const color = settings.color || "#587592";
  const activeColor = settings.activeColor || "#18324a";
  const alignment = settings.alignment === "center" || settings.alignment === "right" ? settings.alignment : "left";
  const justify = alignment === "center" ? "center" : alignment === "right" ? "flex-end" : "flex-start";

  // The fixed layout lives in _builder-react-overrides.css (`.builder-preview-
  // breadcrumb`); only what the panel sets is inline. The list resets there
  // matter: the trail renders inside arbitrary tenant themes, and a theme's
  // `ol`/`li` rules would otherwise number or indent it (§5.28).
  return (
    <nav aria-label="Breadcrumb" className="builder-preview-breadcrumb" style={{ textAlign: alignment }}>
      <ol style={{ justifyContent: justify, fontSize, fontWeight: settings.bold === "true" ? 700 : 400 }}>
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          const url = typeof item.url === "string" ? item.url.trim() : "";
          return (
            <li key={item.id || index}>
              {isLast ? (
                <span aria-current="page" className="builder-preview-breadcrumb-current" style={{ color: activeColor }}>
                  {item.label}
                </span>
              ) : url ? (
                <Link className="builder-preview-breadcrumb-link" href={url} style={{ color }}>
                  {item.label}
                </Link>
              ) : (
                <span className="builder-preview-breadcrumb-text" style={{ color }}>{item.label}</span>
              )}
              {isLast ? null : (
                <span aria-hidden="true" className="builder-preview-breadcrumb-sep" style={{ color }}>
                  {separator}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function MerchProductCard({
  settings,
  liveSite = false
}: {
  settings: Record<string, string>;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  const productName = settings.productName || "Merch product";
  const imageUrl = resolvePublicBuilderAssetUrl(settings.imageUrl);
  const productUrl = resolvePublicBuilderAssetUrl(settings.productUrl);
  const buttonLabel = settings.buttonLabel || "Buy on Redbubble";
  /*
   * Nothing has been filled in, so the card would render the words "Merch
   * product" as if they were the product — sample copy on a client's shop
   * (ticket 86bbvqcbk). The canvas keeps it: it is the placeholder that shows
   * the card is there to configure.
   */
  if (liveSite && !settings.productName && !imageUrl && !productUrl) return null;

  return (
    <div className="product-card">
      {imageUrl ? <img src={imageUrl} alt={productName} suppressHydrationWarning /> : null}
      <h3>{productName}</h3>
      {productUrl ? (
        <a href={productUrl} target="_blank" rel="noopener noreferrer">
          {buttonLabel}
        </a>
      ) : null}
    </div>
  );
}

export function BuilderTemplatePreview({
  layoutSections,
  pageBackground,
  theme,
  themePalette,
  themeStyles,
  themeShellBackground,
  showShell = true,
  emailPreview = false,
  previewMode = false,
  liveSite = false,
  projectId = "",
  pageId = "",
  applyThemePageMargins = true,
  suppressShellBackground = false,
  pageAddresses = null,
  siteWideBugReport = null,
  skipLinkTarget = null
}: BuilderTemplatePreviewProps) {
  const siteWideBugReportActive = liveSite && Boolean(siteWideBugReport);
  const shellBackground = suppressShellBackground
    ? {}
    : getShellBackgroundLayers(pageBackground, themeShellBackground);
  const hasResolvedShellBackground = !suppressShellBackground && Boolean(
    shellBackground.inlineBackground || shellBackground.backdrop
  );
  const themeMarginStyle = applyThemePageMargins ? getBuilderThemePageMarginStyle(themeStyles) : {};
  // Theme tokens go first so the page background (and any per-module inline
  // styles further down) still win where they overlap.
  const rootStyle = {
    ...getThemeRootVars(theme),
    ...getCrmThemePaletteVars(themePalette),
    ...getBuilderThemeStyleVars(themeStyles),
    ...(suppressShellBackground ? {} : shellBackground.inlineBackground),
  };
  const sitePlayerRegistered = useSitePlayerRegistration();
  // Any Google Font the theme or a module names (gf:<Family>) loads here.
  useGoogleFontLinks([theme, layoutSections], emailPreview);
  // And any font-library font (lf:<slug>) — its files, for this project only.
  useLibraryFontFaces([theme, layoutSections], projectId || resolveSessionProjectId(), emailPreview);

  // A link to a section of this page glides there, and an address naming a
  // section lands on it once the sections exist (task SC-852). Visitor-facing
  // pages only: in the editor a click selects, it does not navigate.
  const sectionJumpsEnabled = !emailPreview && (liveSite || previewMode);
  useJumpToAddressSection(sectionJumpsEnabled, layoutSections);

  // Every heading in the page's rich text gets an anchor from its words,
  // numbered across the whole page (task SC-856). Added as it is drawn, never
  // saved. Not in an email, where nothing can jump to it.
  const headingAnchorPlan = useMemo(
    () => (emailPreview ? null : planPageHeadingAnchors(layoutSections)),
    [emailPreview, layoutSections]
  );

  function handleAdminLogoutLinkClick(event: MouseEvent<HTMLDivElement>) {
    if (emailPreview) return;
    // Not stopped: the link's own handlers (a phone menu closing itself) still run.
    if (sectionJumpsEnabled && handleSectionJumpClick(event)) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest("a[href]");
    if (!anchor) return;
    const href = anchor.getAttribute("href") || "";
    if (!isAdminLogoutHref(href)) return;
    event.preventDefault();
    event.stopPropagation();
    void redirectAfterAdminLogout(ADMIN_LOGIN_PATH);
  }

  /** Live and builder previews need the shell so overlay-flow rows stack above the game wash. */
  const shellClassName = !emailPreview
    ? `builder-preview-shell${themeStyles ? " has-builder-theme-styles" : ""}${hasResolvedShellBackground ? " has-resolved-shell-background" : ""}${shellBackground.backdrop ? " has-shell-background-backdrop" : ""}`
    : undefined;
  const contentClassName =
    applyThemePageMargins && themeStyles
      ? "builder-preview-shell-content has-builder-theme-margins"
      : undefined;
  const pageOverlaySections = layoutSections.filter(sectionHasOnlyPageOverlayImageModules);
  const mainSections = layoutSections.filter((section) => !sectionHasOnlyPageOverlayImageModules(section));

  /**
   * Alternating bands are what make a page read as designed rather than as one
   * wash of color, so sections that set no background of their own take turns
   * between the theme's `surface` and `band` roles.
   *
   * Only those sections: one with a background the operator chose keeps it, and
   * a navigation row is chrome rather than a band. The roles resolve through
   * `var(--lp-…, transparent)`, so a theme with no palette paints nothing at
   * all and every existing page renders exactly as it did.
   */
  const themeTreatments = themeStyles?.treatments || null;

  const sectionBandRoles = new Map<string, "surface" | "band" | "inverse">();
  let plainSectionIndex = 0;
  let lastPlainSectionId = "";
  for (const section of mainSections) {
    const hasOwnBackground = Boolean(section.background && section.background.mode !== "none");
    const isNavigationRow = section.modules.length > 0
      && section.modules.every((module) => module.type === "navigation");
    if (hasOwnBackground || isNavigationRow) continue;
    sectionBandRoles.set(section.id, plainSectionIndex % 2 === 0 ? "surface" : "band");
    plainSectionIndex += 1;
    lastPlainSectionId = section.id;
  }
  // The closing dark band big footers use — only when there is more than one
  // plain section, so a single-section page does not go entirely dark.
  if (themeTreatments?.footerInverse && lastPlainSectionId && plainSectionIndex > 1) {
    sectionBandRoles.set(lastPlainSectionId, "inverse");
  }

  // The theme's hero banner: the first plain section wears it as an image
  // background (the hero overlay then applies on top). The operator chose the
  // image; the theme decides how the top band wears it. A section that already
  // has its own background — including its own image — always wins.
  const themeHeroBannerUrl = String(themeStyles?.heroBanner?.url || "");
  let heroBannerSectionId = "";
  if (themeHeroBannerUrl) {
    for (const section of mainSections) {
      const isNavigationRow = section.modules.length > 0
        && section.modules.every((module) => module.type === "navigation");
      if (isNavigationRow) continue;
      if (!section.background || section.background.mode === "none") heroBannerSectionId = section.id;
      break;
    }
  }

  // A feature-cards section directly after an image section pulls up over the
  // hero's bottom edge (the blazefish overlap). Identified here because it
  // needs the previous section, which the section renderer cannot see.
  const overlapSectionIds = new Set<string>();
  if (themeTreatments?.cardOverlap) {
    for (let i = 1; i < mainSections.length; i += 1) {
      const previous = mainSections[i - 1];
      const current = mainSections[i];
      const previousIsImage = (previous.background?.mode === "image" && Boolean(previous.background?.imageUrl))
        || previous.id === heroBannerSectionId;
      const currentLeadsWithCards = current.modules.some((module) => module.type === "feature-cards")
        && (!current.background || current.background.mode === "none");
      if (previousIsImage && currentLeadsWithCards) overlapSectionIds.add(current.id);
    }
  }

  /**
   * Rows joined to the one above render inside a single wrapper that carries
   * the first row's background, which is how one image spans several rows.
   * Members drop their own background and stop bleeding edge to edge on their
   * own — the wrapper does both for the whole group — but keep every other
   * setting, so a joined row still has its own layout, width and margins.
   */
  const renderMainSection = (section: BuilderTemplateSection, joined: boolean) => (
    <BuilderSectionPreview
      bandRole={joined ? undefined : sectionBandRoles.get(section.id)}
      buttonPalette={themeStyles?.palette}
      buttonTreatments={themeTreatments}
      emailPreview={emailPreview}
      heroBannerUrl={section.id === heroBannerSectionId ? themeHeroBannerUrl : undefined}
      heroOverlay={themeTreatments?.heroOverlay}
      heroOverlayOpacity={themeTreatments?.heroOverlayOpacity}
      key={section.id}
      overlapsHero={overlapSectionIds.has(section.id)}
      previewMode={previewMode}
      liveSite={liveSite}
      // The overlay path below has always passed this; ordinary rows did not,
      // so a module in a normal row got projectId="" while the SAME module in
      // an overlay row got the real id. It has gone unnoticed because on a
      // custom domain the server resolves the project from the request host,
      // which covers the empty value — the gap only shows where the host binds
      // no project (previews, system hosts, local dev), and there the request
      // 400s. Found in review round 5 of the Bug Report module (PR #365),
      // where it fired `?projectId=` empty.
      projectId={projectId}
      skipLinkTargetId={
        liveSite && skipLinkTarget && section === skipLinkTarget
          ? skipLinkTargetElementId(section)
          : undefined
      }
      section={
        joined
          ? { ...section, background: createDefaultBackgroundSettings(), widthMode: "contained" }
          : section
      }
      sitePlayerRegistered={sitePlayerRegistered}
      theme={theme}
      themePalette={themePalette}
    />
  );

  const mainSectionNodes = groupJoinedSections(mainSections).map((group) => {
    const [lead] = group;

    if (group.length === 1) {
      return renderMainSection(lead, false);
    }

    return (
      <div
        className={`builder-preview-joined-rows${
          lead.widthMode === "full-width" ? " builder-preview-section-full-width" : ""
        }`}
        key={`joined-${lead.id}`}
        style={{
          ...getBuilderBackgroundStyle(lead.background),
          // The members drop their background for this wrapper's, so the
          // wrapper is what decides which button pair they sit on.
          ...getSectionButtonRoleVars(
            themeStyles?.palette,
            getSectionSurfaceTone({ background: lead.background }),
            themeTreatments
          )
        }}
      >
        {group.map((section) => renderMainSection(section, true))}
      </div>
    );
  });

  return (
    <PageAddressContext.Provider value={pageAddresses}>
    <PageIdContext.Provider value={pageId}>
    <SiteWideBugReportContext.Provider value={siteWideBugReportActive}>
    <HeadingAnchorContext.Provider value={headingAnchorPlan}>
    <div
      // The page a Table of Contents reads its headings from (SC-863).
      data-builder-page=""
      className={
        shellClassName
          ? pageOverlaySections.length > 0
            ? `${shellClassName} builder-preview-shell-has-overlay`
            : shellClassName
          : undefined
      }
      onClickCapture={shellClassName ? handleAdminLogoutLinkClick : undefined}
      style={rootStyle}
    >
      {shellBackground.backdrop && !suppressShellBackground ? (
        <div
          aria-hidden
          className="builder-preview-shell-backdrop"
          style={{ ...shellBackground.backdrop.style, opacity: shellBackground.backdrop.opacity }}
        />
      ) : null}
      {pageOverlaySections.length > 0 ? (
        <div className="builder-preview-overlay-layer" aria-hidden={false}>
          {pageOverlaySections.map((section) => (
            <BuilderSectionPreview
              emailPreview={emailPreview}
              key={section.id}
              previewMode={previewMode}
              liveSite={liveSite}
              projectId={projectId}
              section={section}
              sitePlayerRegistered={sitePlayerRegistered}
              theme={theme}
              themePalette={themePalette}
            />
          ))}
        </div>
      ) : null}
      {contentClassName ? (
        <div className={contentClassName} style={themeMarginStyle}>
          {mainSectionNodes}
        </div>
      ) : (
        mainSectionNodes
      )}
      {shellClassName ? <GameModuleOverlayHosts /> : null}
      {shellClassName ? <BuilderReminderRuntime layoutSections={layoutSections} /> : null}
      {siteWideBugReportActive && siteWideBugReport ? (
        <BugReportModule
          key={siteWideBugReport.moduleId || "site-wide-bug-report"}
          settings={siteWideBugReport.settings}
          previewMode={previewMode}
          liveSite={liveSite}
          projectId={projectId}
        />
      ) : null}
    </div>
    </HeadingAnchorContext.Provider>
    </SiteWideBugReportContext.Provider>
    </PageIdContext.Provider>
    </PageAddressContext.Provider>
  );
}

function BuilderSectionPreview({
  section,
  emailPreview = false,
  previewMode = false,
  liveSite = false,
  projectId = "",
  sitePlayerRegistered = false,
  theme,
  themePalette,
  bandRole,
  buttonPalette,
  buttonTreatments,
  heroBannerUrl,
  heroOverlay,
  heroOverlayOpacity,
  overlapsHero = false,
  skipLinkTargetId
}: {
  section: BuilderTemplateSection;
  emailPreview?: boolean;
  previewMode?: boolean;
  liveSite?: boolean;
  projectId?: string;
  sitePlayerRegistered?: boolean;
  theme?: import("@/lib/builder-template").BuilderTheme;
  themePalette?: import("@/components/builder/builder-utils").CrmThemePalette;
  /** Theme palette role this backgroundless section takes its band from. */
  bandRole?: "surface" | "band" | "inverse";
  /** The theme palette, for its per-surface button pairs (task 86bctakk0). */
  buttonPalette?: import("@/lib/builder-template").BuilderThemePalette | null;
  /** The theme's button style, so a section's pair keeps an outline theme outlined. */
  buttonTreatments?: import("@/lib/builder-template").BuilderThemeTreatments | null;
  /** The theme's hero banner image, when this is the section that wears it. */
  heroBannerUrl?: string;
  /** Treatment: tint laid over an image-background section (hex + opacity). */
  heroOverlay?: string;
  heroOverlayOpacity?: number;
  /** Treatment: this section pulls up over the previous image section. */
  overlapsHero?: boolean;
  /** Set on the one section the live page's "Skip to content" link targets (SC-857). */
  skipLinkTargetId?: string;
}) {
  // Names this row in its own tablet/phone CSS. useId rather than section.id:
  // copies of one saved section share an id, and must not share rules.
  const deviceScopeId = useId();
  const sectionStyle = getBuilderBackgroundStyle(section.background);
  // `transparent` and `inherit` are the no-palette answers, so a theme without
  // one leaves this section exactly as it renders today.
  const bandStyle: CSSProperties | undefined = bandRole
    ? {
        background: `var(--lp-${bandRole}, transparent)`,
        color: `var(--lp-${bandRole}-text, inherit)`
      }
    : undefined;
  // The band's vertical spacing is deliberately NOT here. It used to be an
  // inline `padding-top`/`padding-bottom` in this object, which outranked the
  // stylesheet rule reading the operator's own Top/Bottom Padding — so his
  // setting did nothing on any backgroundless row. It is applied further down
  // `buildGridStyle`, after his padding and as a fallback to it, and it has to
  // be a function of the row rather than a constant here so the tablet and
  // phone rules recompute it for the row as each device sees it.

  // Hero treatment: a tint over an image background so text can sit on the
  // photo, with the inverse text color on top. Layered as a gradient IN FRONT
  // of the image, so the photo still reads through.
  const isImageSection = section.background?.mode === "image" && Boolean(section.background?.imageUrl);
  // A theme hero banner turns a plain section into an image section; it always
  // gets an overlay (defaulting to a dark neutral) because text sits on it.
  const bannerImage = !isImageSection && heroBannerUrl ? `url("${heroBannerUrl}")` : "";
  const heroImageSource = bannerImage || (isImageSection ? String(sectionStyle?.backgroundImage || "") : "");
  // Only a tint the theme actually names (or the banner's own dark default)
  // becomes a layer. `normalizeBuilderHexColor("")` answers WHITE — its job is
  // to give a colour picker something to show — so routing an empty tint
  // through it laid a 45% white wash over every photo section on every site
  // and forced the text on it to white, from the day treatments shipped
  // (2026-08-09) until 2026-10-10. "No tint set" has to stay no tint.
  const heroTintSource = heroOverlay?.trim() || (bannerImage ? "#101820" : "");
  const heroTint = heroTintSource ? normalizeBuilderHexColor(heroTintSource) : "";
  /*
   * The tint as a COLOUR of its own, not only baked into the gradient below.
   *
   * A parallaxing image background paints the same photo a second time as a
   * positioned child, and an element's own background paints BENEATH its
   * positioned descendants — so that child covers this tint with the bare
   * photo while `--lp-inverse-text` keeps the text white. Measured in review
   * round 3 of #481: mean RGB [166, 11, 17] with parallax off and [44, 53, 63]
   * with it on, white text throughout. The layer has to carry what it covers,
   * so the colour is needed on its own to hand over.
   *
   * Painting the layer BEHIND the section's background instead is not an
   * option: a negative z-index child still paints above its parent's own
   * background whenever the parent forms a stacking context, and this section
   * forms one on several ordinary paths (an overlay slot, a navigation module,
   * a hero overlap). That is the same shape of silent, theme-dependent failure
   * as `background-attachment: fixed`, which this ticket rejected by name.
   */
  const heroTintColor: string | undefined =
    heroImageSource && heroTint
      ? (() => {
          const opacity = Math.min(0.75, Math.max(0, heroOverlayOpacity ?? 0.45));
          const [r, g, b] = [1, 3, 5].map((offset) => parseInt(heroTint.slice(offset, offset + 2), 16));
          return `rgba(${r}, ${g}, ${b}, ${opacity})`;
        })()
      : undefined;
  // Which of the theme's button pairs this row's buttons take: the light-ground
  // one or the dark-ground one. Empty when the theme has neither, so a theme
  // with one button colour renders exactly as it always did.
  const buttonRoleStyle = getSectionButtonRoleVars(
    buttonPalette,
    getSectionSurfaceTone({ background: section.background, bandRole, heroTinted: Boolean(heroTintColor) }),
    buttonTreatments
  ) as CSSProperties;
  const heroStyle: CSSProperties | undefined = heroTintColor
    ? {
        backgroundImage: `linear-gradient(${heroTintColor}, ${heroTintColor}), ${heroImageSource}`,
        ...(bannerImage
          ? {
              backgroundSize: "cover",
              backgroundPosition: "center",
              paddingTop: "72px",
              paddingBottom: "72px"
            }
          : {}),
        color: "var(--lp-inverse-text, #ffffff)"
      }
    : undefined;

  // Overlap treatment: ride up over the hero's bottom edge, above its tint.
  const overlapStyle: CSSProperties | undefined = overlapsHero
    ? { marginTop: "-56px", position: "relative", zIndex: 2 }
    : undefined;
  const columnKeys = getLayoutColumns(section.layout);
  const isNavigationSection = section.modules.length > 0 && section.modules.every((module) => module.type === "navigation");
  const hasNavigationModule = section.modules.some((module) => module.type === "navigation");
  const isPageOverlayFlowSection = sectionHasOnlyPageOverlayImageModules(section);
  const isSectionOverlaySlot = sectionHasOnlySectionScopedOverlayModules(section);
  const isOverlayLayoutCollapsed = isPageOverlayFlowSection || isSectionOverlaySlot;
  const hasPollModules = section.modules.some(
    (module) => module.type === "current-poll" || module.type === "previous-results"
  );
  const rowBorderWidth = Number(section.rowBorderWidth ?? "0");
  // His own column proportions when he has set a complete set, the Layout
  // preset otherwise. Both the grid and the token the mobile stylesheet reads
  // take the same answer, so they cannot disagree.
  const sectionGridTemplate = getSectionGridTemplate(section);
  /*
   * A video background is the one mode that is not CSS. `sectionStyle` above
   * has already painted its POSTER, so the row reads correctly before this
   * layer mounts, while it buffers, and in every state where the layer decides
   * not to play at all (reduce motion, phone width). The <video> simply covers
   * the still when it is allowed to run.
   *
   * Overlay slots are excluded on purpose: they are not really rows. The
   * reason is no longer containment — since 86bbwmp2y the layer wraps itself
   * in a clip box and the row is never clipped — but the guard is still right,
   * because the layer and that box are both full-size absolutely-positioned
   * elements sitting at a stacking rung. An overlay slot is a decor mount with
   * its box thrown away, so dropping one in would lay a full-size element over
   * the very thing the slot exists to place.
   */
  const sectionVideoBackground =
    !isOverlayLayoutCollapsed &&
    section.background?.mode === "video" &&
    Boolean(section.background?.videoUrl)
      ? section.background
      : null;
  /*
   * An IMAGE background needs a layer too, but only when it parallaxes.
   *
   * Everywhere else an image is a CSS background on this very element, which
   * is why the check is `builderBackgroundParallaxActive` and not "is this an
   * image": a layer mounted for every image section would be a React component
   * with refs, effects and a scroll loop, running on every image row on the
   * page to decide it has nothing to do. Off by default means off.
   *
   * It would not put an ELEMENT on those rows — the image branch returns null
   * unless parallax is live, and since 86bbwmp2y the clip box goes up with the
   * layer rather than around the decision to mount one, so nothing renders and
   * nothing is wrapped. That used to be the argument here and it no longer is;
   * the cost is the component, not the markup.
   *
   * Until 86bbwmp2y the reason was stronger and different: the containment was
   * `overflow: hidden` on the ROW, so a layer here would have clipped an
   * overlay module deliberately spilling out of it. The row is no longer
   * clipped, so that consequence is gone; the element-count one is what keeps
   * the check as it is.
   */
  const sectionParallaxImageBackground =
    !isOverlayLayoutCollapsed &&
    section.background?.mode === "image" &&
    builderBackgroundParallaxActive(section.background)
      ? section.background
      : null;
  const sectionBackgroundLayer = sectionVideoBackground ?? sectionParallaxImageBackground;
  /*
   * THE TINT THE LAYER HAS TO CARRY, because it is about to cover it.
   *
   * The two guards mirror exactly where `heroStyle` is applied to the section
   * below: a navigation-only row and a collapsed overlay slot never wear the
   * tint, so their layer must not invent one.
   *
   * There is deliberately no "image only" guard, even though only the image
   * layer composites this today. It would be dead code: a video row cannot
   * carry a hero tint at all, because the theme's banner is only assigned to a
   * row that has no background of its own (`heroBannerSectionId` above) and a
   * video row has one. A guard that can never fire is worse than none — it
   * reads as protection and is not.
   */
  const sectionBackgroundLayerTint =
    sectionBackgroundLayer && !isNavigationSection && !isOverlayLayoutCollapsed
      ? heroTintColor
      : undefined;
  const sectionOverlayScreenStyle = isOverlayLayoutCollapsed
    ? undefined
    : getBuilderRowOverlayScreenStyle(section.overlayScreen);
  // The section's shape layer (task SC-859): a curve, wave or slant over the
  // background and tint, under the columns. Undefined when there is none, so
  // no element is mounted and the row renders exactly as before.
  const sectionShapeLayerStyle = isOverlayLayoutCollapsed ? undefined : getSectionShapeLayerStyle(section.shapeLayer);
  const sectionHasLayers = Boolean(sectionBackgroundLayer || sectionOverlayScreenStyle || sectionShapeLayerStyle);

  // A function of the row, not a constant, so the tablet and phone rules below
  // are computed by exactly this code on the row as each device sees it.
  const buildGridStyle = (s: BuilderTemplateSection): CSSProperties =>
    ({
      // Band first: a section carrying its own background never gets one, so
      // this cannot overwrite an operator's choice.
      ...(isNavigationSection || isOverlayLayoutCollapsed ? {} : bandStyle),
      // A menu-only row used to throw its own background away, which is half of
      // the operator's "the style controls of the container have no effect"
      // (2026-08-11) — he set a header strip's color and nothing happened.
      // Honoured now: it is `undefined` until he picks one, so a row he never
      // touched still renders flush. The automatic treatments above and below
      // (band, hero tint, overlap) stay off — those are not his controls.
      ...(isOverlayLayoutCollapsed ? {} : sectionStyle),
      // Hero tint and overlap layer on top of the section's own background.
      ...(isNavigationSection || isOverlayLayoutCollapsed ? {} : heroStyle),
      ...(isNavigationSection || isOverlayLayoutCollapsed ? {} : overlapStyle),
      ...(isNavigationSection || isOverlayLayoutCollapsed ? {} : buttonRoleStyle),
      ...(isOverlayLayoutCollapsed ? {} : getSectionMarginStyle(s)),
      ...(isOverlayLayoutCollapsed ? {} : getSectionHorizontalMarginStyle(s)),
      // Navigation-only rows already render flush by design; overlay slots are
      // not really rows at all. Everything else honours the operator's number.
      ...(isOverlayLayoutCollapsed || isNavigationSection ? {} : getSectionPaddingStyle(s)),
      // ...and only then the theme band's spacing, which fills in for the two
      // padding sides he has left at their default. After his padding because
      // it writes the same two custom properties and is the weaker of the two.
      ...(bandRole && !isNavigationSection && !isOverlayLayoutCollapsed
        ? getSectionBandPaddingStyle(s)
        : {}),
      // A row with content sizes to that content. The 56px floor exists so an
      // EMPTY row is still big enough to drop a module onto, and keeping it on
      // filled rows was padding every contact strip out to nearly triple height.
      ...(s.modules.length > 0 ? { "--builder-section-min-height": "0px" } : {}),
      // ...unless the operator has asked for a taller band, which overrides both
      // the floor and the release above it.
      ...(isOverlayLayoutCollapsed ? {} : getSectionMinHeightStyle(s)),
      // Same reasoning: {} at the 100% default, so only a row he narrowed moves.
      ...(isOverlayLayoutCollapsed ? {} : getSectionWidthStyle(s)),
      // The operator's own nudge, after the layout styles it is nudging away
      // from. {} until he sets one, and it deliberately sits BEFORE the overlay
      // and navigation z-index rules below so those still win their stack.
      ...(isOverlayLayoutCollapsed ? {} : getSectionOffsetStyle(s)),
      ...getOverlayFlowCollapsedSectionStyle(isOverlayLayoutCollapsed),
      ...(isSectionOverlaySlot
        ? { position: "relative", zIndex: resolveSectionScopedOverlaySectionZIndex(s) }
        : hasNavigationModule
        ? { position: "relative", zIndex: 10 }
        : {}),
      ...(Number(s.rowBorderWidth ?? "0") > 0 && !isOverlayLayoutCollapsed
        ? {
            border: `${Number(s.rowBorderWidth ?? "0")}px ${s.rowBorderStyle ?? "solid"} ${s.rowBorderColor ?? "#000000"}`,
            borderRadius: `${s.rowBorderRadius ?? "0"}px`
          }
        : {}),
      // The containing block for the video layer and the tint screen, both of
      // which are absolutely positioned children.
      //
      // NO `overflow: hidden` HERE, and that is the fix for 86bbwmp2y. A blurred
      // video is scaled up so its soft rim falls outside, and a parallaxing
      // image layer is taller than the row by the whole travel distance, so both
      // genuinely have to be contained — but containing them on the ROW clips
      // everything else inside it too, and `overflow: hidden` cannot tell
      // footage escaping from a navigation dropdown that is SUPPOSED to escape.
      // The layer wraps ITSELF in a clip box instead (`background-clip.ts`, and
      // the box is mounted by `BuilderBackgroundLayer` rather than from here, so
      // a layer that renders nothing adds no element), which puts the
      // containment on exactly the element that needs it — a menu in a video row
      // opens over the row beneath, as it does with no video at all.
      //
      // A ROW CARRYING ONLY A TINT SCREEN IS NOW UNCLIPPED TOO, and it needs no
      // replacement containment: `.builder-preview-row-overlay-screen` is
      // `inset: 0` with `border-radius: inherit`, so it is already exactly the
      // row's shape and has nothing to escape with. Letting the row's CONTENT
      // out is the point of 86bbwmp2y rather than a side effect — a dropdown in
      // a tinted row was cut off for the same reason it was in a video one.
      // (`row-overlay-screen-only-leaves-the-row-uncontained` holds this.)
      ...(sectionHasLayers ? { position: "relative" } : {}),
      display: "grid",
      gridTemplateColumns: sectionGridTemplate,
      ...(isOverlayLayoutCollapsed ? { gap: 0 } : getSectionColumnGapStyle(s)),
      "--builder-layout-grid": sectionGridTemplate
    }) as CSSProperties;
  const gridStyle = buildGridStyle(section);
  // Generated from normalized numbers, hex colours and fixed keywords only —
  // no operator text reaches it — so writing it as a style element is safe.
  const deviceCss =
    emailPreview || isOverlayLayoutCollapsed ? "" : buildSectionDeviceCss(section, deviceScopeId, buildGridStyle);
  /*
   * THE SAME, PER COLUMN (device styles 2 of 4, task 86bc14pey).
   *
   * Computed here rather than inside the column map because all of it has to
   * reach ONE style element, and that element goes LAST inside the row: the
   * phone reverse-stack rules count the row's children with `:nth-child`, so
   * a style element between two columns renumbers every column after it and
   * shows the sixth one fourth. A per-column element cannot be placed safely
   * at all; one element carrying every column's rules can.
   *
   * Each column gets its own scope id, so the rules land on that column and
   * not on its neighbours.
   */
  const cellDeviceScopeId = (columnKey: string) => `${deviceScopeId}-${columnKey}`;
  const cellDeviceCss =
    emailPreview || isOverlayLayoutCollapsed || !section.cellDeviceOverrides
      ? new Map<string, string>()
      : new Map(
          columnKeys
            .map(
              (columnKey) =>
                [
                  columnKey,
                  buildCellDeviceCss(section, columnKey, cellDeviceScopeId(columnKey), (resolved) =>
                    buildBuilderColumnStyle(resolved, columnKey)
                  )
                ] as const
            )
            .filter(([, css]) => Boolean(css))
        );
  const rowAndCellDeviceCss = [deviceCss, ...cellDeviceCss.values()].filter(Boolean).join("\n");

  return (
    <section
      className={`builder-preview-section builder-preview-section-layout-${section.layout || "single"} builder-preview-section-mobile-${section.mobileLayout || "stack"} ${
        isNavigationSection ? "builder-preview-section-navigation" : ""
      }${isPageOverlayFlowSection ? " builder-preview-section-overlay-flow" : ""}${
        isSectionOverlaySlot ? " builder-preview-section-overlay-slot" : ""
      }${hasPollModules ? " builder-preview-section-poll-row" : ""}${
        section.equalColumnHeights === "true" && !isOverlayLayoutCollapsed
          ? " builder-preview-section-equal-columns"
          : ""
      }${
        section.widthMode === "full-width" ? " builder-preview-section-full-width" : ""
      }${
        section.widthMode === "boxed" ? " builder-preview-section-boxed" : ""
      }${
        sectionHasLayers ? " builder-preview-section-layered" : ""
      }${
        // Drops the stylesheet's default section corner, which the overlay
        // screen would otherwise inherit and paint (86bcvqemm).
        sectionOverlayScreenStyle ? " builder-preview-section-has-overlay-screen" : ""
      }`}
      // The section's anchor name (task SC-852): `/#contact-us` lands here.
      // Absent when the section has none, so no row gains an id it never had.
      // The "Skip to content" target (SC-857) keeps the anchor name when it has
      // one (skipLinkTargetElementId), and takes focus so the next Tab lands
      // in the page's content rather than back in the menu.
      id={skipLinkTargetId || section.anchorName || undefined}
      tabIndex={skipLinkTargetId ? -1 : undefined}
      style={gridStyle}
      {...(deviceCss ? { [BUILDER_DEVICE_SCOPE_ATTRIBUTE]: deviceScopeId } : {})}
    >
      {/*
        NO WRAPPER HERE. The layer mounts its own clip box
        (`background-clip.ts`) around whatever it actually renders — and it
        renders NOTHING at phone width and under reduce motion. Wrapping it
        from out here put an empty box in front of the columns on a phone, and
        the mobile reverse-stack rules count children: the sixth column of a
        six-column row fell out of `:nth-child(1..6)` and landed fourth
        (86bbwmp2y, review round 2).
      */}
      {sectionBackgroundLayer ? (
        <BuilderBackgroundLayer
          background={sectionBackgroundLayer}
          surface="section"
          tint={sectionBackgroundLayerTint}
        />
      ) : null}
      {sectionOverlayScreenStyle ? (
        <div className="builder-preview-row-overlay-screen" style={sectionOverlayScreenStyle} />
      ) : null}
      {sectionShapeLayerStyle ? (
        <div
          className="builder-preview-row-shape-layer"
          data-shape={section.shapeLayer?.shape}
          data-shape-side={section.shapeLayer?.side}
          style={sectionShapeLayerStyle}
        />
      ) : null}
      {columnKeys.map((columnKey) => {
        const columnModules = section.modules.filter((module) => module.column === columnKey);
        /*
          Per-device module styles (86bc14pfq), one entry per module that has
          any. Generated from normalized numbers and fixed keywords only — no
          operator text reaches it — so writing it as a style element below is
          safe. Email has no media queries worth the name, and an overlay row's
          modules are positioned decor rather than laid-out content, so both
          opt out exactly as the row's own device CSS does.
        */
        const moduleDeviceCssById = new Map<string, string>(
          emailPreview || isOverlayLayoutCollapsed
            ? []
            : columnModules
                .map((module) => [module.id, buildModuleDeviceCss(module, `${deviceScopeId}-${module.id}`)] as const)
                .filter(([, css]) => css !== "")
        );
        // What share of the row this column occupies, so an image inside it can
        // ask the browser for a file sized to the real slot rather than the page.
        const columnWidthPercent = getSectionColumnPercent(section, columnKey);
        const isNavigationColumn = columnModules.length > 0 && columnModules.every((module) => module.type === "navigation");
        const columnBackground = section.cellBackgrounds?.[columnKey];
        const isPageOverlayFlowColumn =
          columnModules.length > 0 &&
          columnModules.every((module) => isOverlayImageModule(module) && !isSectionScopedOverlayDecor(module));
        const isSectionOverlayColumn = columnHasOnlySectionScopedOverlayModules(columnModules);
        /*
         * The cell's own tint screen — the per-cell twin of the row's.
         *
         * Same reader as the row (`getBuilderRowOverlayScreenStyle` takes the
         * settings object and knows nothing about rows), so a cell overlay and
         * a row overlay can never drift apart in how they composite.
         *
         * The two collapsed-slot guards mirror the ones on padding, margin and
         * border directly below: an overlay-flow column and a section-scoped
         * overlay slot are not really cells, they are decor mounts with their
         * box thrown away, and painting a tint over one would put a coloured
         * rectangle where the operator expects a floating image.
         */
        const cellOverlayScreenStyle =
          isPageOverlayFlowColumn || isSectionOverlayColumn
            ? undefined
            : getBuilderRowOverlayScreenStyle(section.cellOverlayScreens?.[columnKey]);
        /*
         * The cell's own video layer — the per-cell twin of the row's, and the
         * SAME component (`BuilderBackgroundLayer`), which is what keeps "pause
         * off screen", "honour reduce motion" and "fall back to the poster on a
         * phone" from existing twice. Its `surface` prop already had "cell" in
         * the union before anything mounted one.
         *
         * `columnStyle` above has already painted the POSTER as an ordinary CSS
         * background, exactly as the row does, so the cell reads correctly
         * before this layer mounts, while it buffers, and in every state where
         * the layer decides not to play at all. The <video> only ever covers a
         * still that is already right.
         *
         * The two collapsed-slot guards mirror the overlay screen's directly
         * above, and they mirror the ROW's `isOverlayLayoutCollapsed` guard for
         * the same reason: an overlay-flow column and a section-scoped overlay
         * slot are decor mounts with their box thrown away, and this layer
         * arrives wrapped in a clip box (`background-clip.ts`) that is itself
         * full-size, absolutely positioned and on a stacking rung — so
         * mounting one into a slot like that lays a full-size element over the
         * decor the slot exists to place.
         *
         * NOT because it would be clipped. Since 86bbwmp2y the containment is
         * the box rather than `overflow: hidden` on this column, so nothing
         * inside a cell is clipped by a background any more — which is also
         * what retired the two cases raised on that ticket, a column holding
         * decor AND ordinary content being clipped along with it, and the clip
         * being applied at phone width and under reduce-motion where the layer
         * mounts no footage at all.
         *
         * There is no parallax twin here. An image background parallaxes by
         * mounting this same layer, but the driver measures its surface with
         * `builderBackgroundLayerSurface()` — one step up past the clip box —
         * and translates against the SCROLL, which is a row-height effect.
         * Cells are not offered it (no `allowParallax` on the cell panel), so
         * mounting a layer for a plain cell image would give every one of them
         * a clip box for no gain. Video only, which is exactly what the panel
         * can produce.
         */
        const columnVideoBackground =
          !isPageOverlayFlowColumn &&
          !isSectionOverlayColumn &&
          columnBackground?.mode === "video" &&
          Boolean(columnBackground?.videoUrl)
            ? columnBackground
            : null;
        const columnStyle = buildBuilderColumnStyle(section, columnKey);

        // `-phone-hidden` (and the module's `-phone-align-*` / `-phone-font-size`
        // below) are the old Hide on Mobile / Mobile Alignment / Mobile Font Size
        // fields. They were `-mobile-*` and fired at 900px from the regenerated
        // stylesheet; renamed so they fire at the Phone width with everything
        // else — `_builder-react-overrides.css`, "THE OLD PHONE FIELDS" (86bc1ecxx).
        return (
          <div
            key={columnKey}
            className={`builder-preview-column ${
              section.cellMobileHidden?.[columnKey] === "true" ? "builder-preview-column-phone-hidden" : ""
            } ${isNavigationColumn ? "builder-preview-column-navigation" : ""}${
              isPageOverlayFlowColumn ? " builder-preview-column-overlay-flow" : ""
            } ${isSectionOverlayColumn ? " builder-preview-column-overlay-slot" : ""}${
              cellOverlayScreenStyle || columnVideoBackground ? " builder-preview-column-layered" : ""
            }`}
            style={columnStyle}
            {...(cellDeviceCss.has(columnKey)
              ? { [BUILDER_DEVICE_SCOPE_ATTRIBUTE]: cellDeviceScopeId(columnKey) }
              : {})}
          >
            {/*
              The video sits UNDER the tint screen and under the modules. Order
              here is the fill, then this, then the screen, then the words —
              the same stack the row paints, so a cell that carries both a
              video and an overlay dims the footage rather than the text.

              `builder-preview-column-layered` is on the column above whenever
              EITHER is mounted, which is what lifts the modules to the content
              rung; the clip box the layer mounts around itself stays at 0 with
              the screen, from `builderBackgroundClipStyle()` inline. The shared
              `.builder-preview-video-background` rule still sizes and covers
              the <video> INSIDE that box — it is the box that carries the rung
              now, because the box is what the stylesheet's siblings see.

              Nothing is rendered here at all on a phone or under reduce
              motion: the layer returns null, so the box does not go up either
              and the column's children are exactly its modules.
            */}
            {columnVideoBackground ? (
              <BuilderBackgroundLayer background={columnVideoBackground} surface="cell" />
            ) : null}
            {/*
              Above the cell's own fill, below its modules. The stacking is not
              done here — the class above is what the stylesheet hangs two
              rungs off, this layer at 0 and the modules at 1, the same
              arrangement the row already uses for its own screen.

              Doing it inline instead would leave the modules unnumbered, and
              an unnumbered in-flow sibling paints UNDER a positioned layer —
              which is a tint over the operator's text, the one outcome this
              setting must never produce.

              The cell deliberately opens NO stacking context of its own. It
              did at first, and that clamped a floating image's `z-index: 40`
              inside the cell so the next column painted over the part of it
              that overhangs (round 2 of 86bbqb0ac). The rungs never needed a
              context: 0 is below 1 in whichever ancestor resolves them. See
              `_builder-react-overrides.css` for the measurements.
            */}
            {cellOverlayScreenStyle ? (
              <div className="builder-preview-cell-overlay-screen" style={cellOverlayScreenStyle} />
            ) : null}
            {groupSideBySideButtons(columnModules, (module) => {
              const moduleDeviceCss = moduleDeviceCssById.get(module.id) ?? "";
              const isPageOverlayFlowModule =
                isOverlayImageModule(module) && !isSectionScopedOverlayDecor(module);
              const isSectionOverlayModule = isSectionScopedOverlayDecor(module);
              const isCurrentPollModule = module.type === "current-poll";
              const isPollCategoryListModule = module.type === "poll-category-list";

              return (
                <div
                  key={module.id}
                  className={`builder-preview-module ${module.type !== "table" ? getAlignmentClass(getModuleAlignment(module.settings)) : ""} ${
                    module.settings.mobileHidden === "true" ? "builder-preview-module-phone-hidden" : ""
                  } ${
                    module.settings.mobileAlignment ? `builder-preview-module-phone-align-${module.settings.mobileAlignment}` : ""
                  } ${
                    module.settings.mobileFontSize ? "builder-preview-module-phone-font-size" : ""
                  }${isPageOverlayFlowModule ? " builder-preview-module-overlay-flow" : ""}${
                    isSectionOverlayModule ? " builder-preview-module-overlay-slot" : ""
                  }${isCurrentPollModule ? " builder-preview-module-current-poll" : ""}`}
                  style={{
                    // Table paints its own background on the <table>, which is
                    // where Max Width constrains it. Painting it here too put
                    // the fill across the full column behind a narrow table.
                    // Text paints its own fill inside the frame, so the fill
                    // follows the Width, the Radius and the padding rather
                    // than spanning the column behind them
                    // (getTextModuleFrameStyle, operator 2026-08-15) — the
                    // same reason table and button opt out here.
                    ...(module.type === "navigation" ||
                    module.type === "table" ||
                    module.type === "text" ||
                    isPageOverlayFlowModule ||
                    isSectionOverlayModule ||
                    module.type === "button" ||
                    isCurrentPollModule ||
                    isPollCategoryListModule
                      ? {}
                      : getBuilderBackgroundStyle(getModuleBackgroundSettings(module.settings)) ?? {}),
                    ...(isPageOverlayFlowModule ||
                    isSectionOverlayModule ||
                    isCurrentPollModule ||
                    isPollCategoryListModule
                      ? {}
                      // One reader for every type since 2026-08-11: heading
                      // and button had their own because they were the only
                      // two with split sides. Now everything has four.
                      : getModuleOuterSpacingStyle(module.settings)),
                    // Z-Index (task 86bcgc7xq): which of two overlapping
                    // flow modules paints on top. On the wrapper because it
                    // is the box that is a sibling of the other modules. The
                    // overlay decor keeps its own zIndex on its own shell
                    // and is skipped here, or the wrapper would clamp it.
                    ...(isPageOverlayFlowModule || isSectionOverlayModule
                      ? {}
                      : getModuleStackStyleFor(module.type, module.settings)),
                    ...getOverlayFlowCollapsedModuleStyle(isPageOverlayFlowModule),
                    ...getSectionScopedOverlayModuleStyle(isSectionOverlayModule),
                    "--builder-mobile-font-size": module.settings.mobileFontSize
                      ? `${module.settings.mobileFontSize}px`
                      : undefined
                  } as CSSProperties}
                  {...(moduleDeviceCss
                    ? { [BUILDER_MODULE_DEVICE_SCOPE_ATTRIBUTE]: `${deviceScopeId}-${module.id}` }
                    : {})}
                >
                  <BuilderModulePreview
                    columnWidthPercent={columnWidthPercent}
                    emailPreview={emailPreview}
                    module={module}
                    overlayFlowDecor={isPageOverlayFlowModule || isSectionOverlayModule}
                    previewMode={previewMode}
                    liveSite={liveSite}
                    projectId={projectId}
                    sitePlayerRegistered={sitePlayerRegistered}
                    theme={theme}
                    themePalette={themePalette}
                  />
                </div>
              );
            })}
            {/*
              LAST child of the COLUMN, never of the row: a style element among
              the row's children would renumber the columns the phone
              reverse-stack rules count with `nth-child` (86bbwmp2y). Inside the
              column it is still a child, but the only `nth-child` rule that
              counts in here asks for a second `.builder-preview-module`, which
              a style element is not. A `<style>` is `display: none`, so it
              takes no track in the column's grid either.
            */}
            {moduleDeviceCssById.size ? (
              <style dangerouslySetInnerHTML={{ __html: [...moduleDeviceCssById.values()].join("\n") }} />
            ) : null}
          </div>
        );
      })}
      {/*
        LAST child, never first: the phone reverse-stack rules count the row's
        children from the front (nth-child), and a style element placed ahead
        of the columns would renumber them. And inside the row, not beside it:
        `.full-width + .full-width` joins adjacent rows.
      */}
      {rowAndCellDeviceCss ? <style dangerouslySetInnerHTML={{ __html: rowAndCellDeviceCss }} /> : null}
    </section>
  );
}

/**
 * Draws a column's modules, putting a Button ticked "Same Line"
 * on one line with the button directly above it (SC-1096). A column with no
 * such button returns exactly the list it always did, with no wrapper.
 */
function groupSideBySideButtons(
  modules: BuilderTemplateSection["modules"],
  render: (module: BuilderTemplateSection["modules"][number]) => ReactElement
): ReactElement[] {
  const runs: BuilderTemplateSection["modules"][] = [];
  for (const module of modules) {
    const run = runs[runs.length - 1];
    const joins =
      module.type === "button" &&
      module.settings.besidePrevious === "true" &&
      run?.[run.length - 1]?.type === "button";
    if (joins) run.push(module);
    else runs.push([module]);
  }
  return runs.map((run) =>
    run.length === 1 ? (
      render(run[0])
    ) : (
      <div
        className={`builder-preview-button-row ${getAlignmentClass(getModuleAlignment(run[0].settings))}`}
        key={`row-${run[0].id}`}
      >
        {run.map(render)}
      </div>
    )
  );
}

/**
 * ONE COLUMN'S inline style, as a function of the row.
 *
 * A function rather than a block inside the render, and for exactly the
 * reason `buildGridStyle` is one: the tablet and phone rules for this cell
 * are computed by running THIS code on the row as each device sees its
 * cells (`builder-device-css.ts`), so a device rule can never disagree with
 * how desktop computes the same value.
 *
 * It re-derives the three column facts the caller also computes — menu-only,
 * overlay-flow, section-scoped overlay — rather than taking them as
 * arguments. They are read off the row's modules, which no device changes,
 * and a style builder the CSS generator can call with nothing but a row is
 * what keeps that generator from having to learn what a column is.
 */
function buildBuilderColumnStyle(section: BuilderTemplateSection, columnKey: string): CSSProperties {
  const columnModules = section.modules.filter((module) => module.column === columnKey);
  const isNavigationColumn = columnModules.length > 0 && columnModules.every((module) => module.type === "navigation");
  const columnBackground = section.cellBackgrounds?.[columnKey];
  const isPageOverlayFlowColumn =
    columnModules.length > 0 &&
    columnModules.every((module) => isOverlayImageModule(module) && !isSectionScopedOverlayDecor(module));
  const isSectionOverlayColumn = columnHasOnlySectionScopedOverlayModules(columnModules);
  /*
   * Cell spacing, four sides, with both older generations read as
   * fallbacks: the vertical/horizontal pair that shipped 2026-08-11 and
   * the single all-sides `cellPadding` before it. Reading them here as
   * well as in the normalizer is what lets a page that has not been
   * re-saved render exactly as it did.
   *
   * The cast is because those older keys are off the type now — they
   * exist only in stored data, which is precisely why this reads them.
   */
  const legacyCell = section as unknown as Record<string, Record<string, string> | undefined>;
  const legacyPadding = section.cellPadding?.[columnKey] ?? "0";
  const cellSide = (record: Record<string, string> | undefined, pairKey: string, fallback: string) =>
    record?.[columnKey] ?? legacyCell[pairKey]?.[columnKey] ?? fallback;
  const paddingTop = cellSide(section.cellPaddingTop, "cellVerticalPadding", legacyPadding);
  const paddingBottom = cellSide(section.cellPaddingBottom, "cellVerticalPadding", legacyPadding);
  const paddingLeft = cellSide(section.cellPaddingLeft, "cellHorizontalPadding", legacyPadding);
  const paddingRight = cellSide(section.cellPaddingRight, "cellHorizontalPadding", legacyPadding);
  // `--builder-cell-padding` feeds one rule only, and that rule is
  // `margin-inline` — a full-bleed overlay slot reaching back out
  // sideways (_builder-react.css). So it takes a HORIZONTAL side;
  // handing it a vertical one would pull the slot out by the wrong
  // number the moment the sides differ.
  const padding = paddingLeft;
  const marginTop = cellSide(section.cellMarginTop, "cellVerticalMargin", "0");
  const marginBottom = cellSide(section.cellMarginBottom, "cellVerticalMargin", "0");
  const marginLeft = section.cellMarginLeft?.[columnKey] ?? "0";
  const marginRight = section.cellMarginRight?.[columnKey] ?? "0";
  const borderWidth = section.cellBorderWidth?.[columnKey] ?? "0";
  const borderColor = section.cellBorderColor?.[columnKey] ?? "transparent";
  const borderRadius = section.cellBorderRadius?.[columnKey] ?? "0";
  /*
   * The column's Border Style, which this renderer used to ignore: the
   * border was written as `${borderWidth}px solid ${borderColor}` with
   * `solid` as a literal, so Dashed and Dotted rendered solid on the page
   * while the Builder's own column card honoured them — the editor showed
   * one thing and a visitor got another (86bc16vve).
   *
   * `solid` is the default the normalizer and the blank section both
   * write (builder-template.ts), so an unset column is unchanged.
   */
  const borderStyle = section.cellBorderStyle?.[columnKey] ?? "solid";
  /*
   * None needs no clause of its own, and this is worth stating because the
   * obvious fix adds one.
   *
   * A column set to None with a width of 5 used to draw a 5px SOLID border —
   * but that was the literal above, not the width test here: the style was
   * thrown away, so `none` was rendered as `solid`. With the style carried
   * through, the browser is handed `5px none <colour>` and paints nothing,
   * reporting borderTopStyle `none` and borderTopWidth `0px`.
   *
   * An extra `borderStyle !== "none"` guard was written here first and then
   * removed: it changed no rendering, so the contract written to prove it
   * could not fail — each guard masked the other, and both read as passing.
   * A guard no test can fail is not a guard (86bc16vve).
   */
  const hasBorder = Number(borderWidth) > 0;

  /*
   * The cell's own numbers, as one answer each, used BOTH by the inline
   * properties below and by the variables the narrow-screen rules read.
   *
   * Operator, 2026-08-12: a cell set to 4 rendered 12 below 560px,
   * because the generated stylesheet compacts every cell there with
   * `padding: 12px !important` — and an `!important` in a stylesheet
   * outranks an ordinary inline style, so the setting was never in the
   * argument. Publishing the values lets those rules honour them
   * instead of replacing them (see _builder-react-overrides.css).
   *
   * Deliberately NOT reusing `--builder-cell-padding`: that one carries
   * the LEFT side alone, for a `margin-inline` rule that reaches an
   * overlay slot back out sideways. It would be the wrong number here.
   */
  const effectiveCellPadding =
    isNavigationColumn || isPageOverlayFlowColumn || isSectionOverlayColumn
      ? "0px"
      : `${paddingTop}px ${paddingRight}px ${paddingBottom}px ${paddingLeft}px`;
  const effectiveCellRadius =
    isPageOverlayFlowColumn || isSectionOverlayColumn ? "0px" : `${borderRadius}px`;

  // Custom properties are not in the CSSProperties type, so they are
  // built once and cast rather than sprinkling casts through the block.
  const cellVariables = {
    "--builder-cell-padding-box": effectiveCellPadding,
    "--builder-cell-radius": effectiveCellRadius,
  } as CSSProperties;

  const columnStyle: CSSProperties = {
    // The cell's own fill, honoured on menu cells too — see the row
    // background above. `columnBackground` is falsy until the operator
    // sets one, so an untouched menu cell is unchanged.
    ...(!columnBackground ? {} : getBuilderBackgroundStyle(columnBackground)),
    ...(isPageOverlayFlowColumn || isSectionOverlayColumn
      ? {}
      : {
          marginTop: `${marginTop}px`,
          marginBottom: `${marginBottom}px`,
          marginLeft: `${marginLeft}px`,
          marginRight: `${marginRight}px`
        }),
    ...getOverlayFlowCollapsedColumnStyle(isPageOverlayFlowColumn),
    ...getSectionScopedOverlayColumnStyle(isSectionOverlayColumn),
    ...(Number(padding) > 0 && !isPageOverlayFlowColumn && !isSectionOverlayColumn
      ? { "--builder-cell-padding": `${padding}px` }
      : {}),
    ...cellVariables,
    // Cell padding stays off for menu cells, and this one is deliberate:
    // it used to default to 18px, so honouring it would have pushed
    // every live header down without anybody asking. The menu module
    // carries its own four padding sides now (Placement axis), which is
    // the control that should move a menu inside its cell.
    padding: effectiveCellPadding,
    border:
      isPageOverlayFlowColumn || isSectionOverlayColumn || !hasBorder
        ? undefined
        : `${borderWidth}px ${borderStyle} ${borderColor}`,
    borderRadius: effectiveCellRadius,
    // {} at the left/top default, so only a cell he aligned moves.
    ...(isPageOverlayFlowColumn || isSectionOverlayColumn
      ? {}
      : getCellContentAlignmentStyle(
          section.cellHAlign?.[columnKey] ?? "left",
          section.cellVAlign?.[columnKey] ?? "top"
        )),
    position: "relative"
    /*
     * NO `overflow: hidden` HERE — this is where 86bbwmp2y lived.
     *
     * The footage still has to be contained: the layer is scaled to
     * cover, so left loose it spills sideways over the column beside it,
     * which is the one thing a per-cell background must never do. But
     * clipping the CELL clips everything in it, and a navigation
     * module's dropdown is supposed to hang out of its column — with a
     * video behind it the menu was cut off at the column's edge and read
     * to a visitor as one that would not open.
     *
     * So the layer wraps ITSELF in a clip box (`background-clip.ts`) at
     * exactly these bounds. The footage is contained; the column stays
     * `overflow: visible`, which is what it is on every cell that has no
     * video.
     *
     * The box is mounted by `BuilderBackgroundLayer` rather than from
     * here, and that is load-bearing rather than tidiness: the layer
     * renders nothing at phone width and under reduce motion, and a box
     * around nothing is still an extra child — in the row's case it
     * reordered the columns on a phone (86bbwmp2y, review round 2).
     */
  };

  return columnStyle;
}

/** News Headlines, told which published page it sits on (SC-1113). */
function NewsHeadlinesLive({ module, projectId, liveSite }: { module: import("@/lib/builder-template").BuilderTemplateModule; projectId: string; liveSite: boolean }) {
  const pageId = useContext(PageIdContext);
  return <NewsHeadlinesModule moduleId={module.id} settings={module.settings} projectId={projectId} pageId={pageId} liveSite={liveSite} />;
}

/**
 * Every module renders through here, so this is the one place a page link
 * stored by reference (`page:<id>|<fallback>`) becomes the page's current
 * address. Below this line every renderer reads plain strings, exactly as it
 * always has — none of them had to learn what a reference is.
 */
function BuilderModulePreview(props: BuilderModulePreviewProps) {
  const pageAddresses = useContext(PageAddressContext);
  const siteWideBugReportActive = useContext(SiteWideBugReportContext);
  const { module } = props;
  const resolved = useMemo(() => {
    const settings = resolvePageLinksInSettings(module.settings, pageAddresses);
    // A text or heading module keeps its rich text on `module.text`, where a
    // link picked from the page list carries the page's id (task 86bcxthq5).
    const text = typeof module.text === "string" ? resolvePageLinksInHtml(module.text, pageAddresses) : module.text;
    return settings === module.settings && text === module.text ? module : { ...module, settings, text };
  }, [module, pageAddresses]);
  // Site-wide overrides the page (SC-804): the one site-wide icon is rendered
  // by BuilderTemplatePreview itself, so this page's own copy stands down.
  if (siteWideBugReportActive && module.type === "bug-report") return null;
  return <BuilderModulePreviewBody {...props} module={resolved} />;
}

type BuilderModulePreviewProps = Parameters<typeof BuilderModulePreviewBody>[0];

function BuilderModulePreviewBody({
  module,
  columnWidthPercent = 100,
  emailPreview = false,
  overlayFlowDecor = false,
  previewMode = false,
  liveSite = false,
  projectId = "",
  sitePlayerRegistered = false,
  theme,
  themePalette
}: {
  module: import("@/lib/builder-template").BuilderTemplateModule;
  /** This module's column as a percentage of the row — see getSectionColumnPercent. */
  columnWidthPercent?: number;
  emailPreview?: boolean;
  /** Floating image in a full-page overlay row — always visible on the live site. */
  overlayFlowDecor?: boolean;
  previewMode?: boolean;
  liveSite?: boolean;
  projectId?: string;
  sitePlayerRegistered?: boolean;
  theme?: import("@/lib/builder-template").BuilderTheme;
  themePalette?: import("@/components/builder/builder-utils").CrmThemePalette;
}) {
  const variant = module.settings.variant ?? "";

  if (module.type === "navigation") {
    return <NavigationModulePreview module={module} previewMode={previewMode} liveSite={liveSite} />;
  }

  if (module.type === "heading") {
    const Tag = (module.settings.level || "h2") as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
    // Inline markup, sanitized: a heading can carry a recolored or resized
    // word (see `formatHeadingContent`). A heading with no markup renders
    // exactly the escaped text it always did.
    return (
      <Tag
        className={`builder-preview-heading builder-preview-heading-${variant || "default"}`}
        dangerouslySetInnerHTML={{ __html: formatHeadingContent(module.text) }}
        style={getHeadingModuleStyle(module.settings)}
      />
    );
  }

  if (module.type === "headline-rotator") {
    return <HeadlineRotatorPreview module={module} liveSite={liveSite} />;
  }

  if (module.type === "carousel") {
    return <CarouselPreview module={module} liveSite={liveSite} />;
  }

  if (module.type === "program-list") {
    return <ProgramListModulePreview module={module} liveSite={liveSite} />;
  }

  if (module.type === "feature-cards") {
    return <FeatureCardsModulePreview module={module} previewMode={previewMode} liveSite={liveSite} />;
  }

  if (module.type === "poll-category-list") {
    return <PollCategoryListPreview module={module} />;
  }

  if (module.type === "text") {
    return <TextModulePreview module={module} />;
  }

  if (module.type === "code") {
    // A site-import placeholder (`importClass`) is labelled "Imported form"
    // and captioned "rebuild with a real module" — both written for whoever
    // rebuilds the page, never for its visitors (task 86bcgdm83).
    const importPlaceholder = Boolean(module.settings.importClass);
    return (
      <div className={`builder-preview-code builder-preview-code-${variant || "default"}`}>
        {module.settings.label && !(liveSite && importPlaceholder) ? (
          <div className="builder-preview-code-label">{module.settings.label}</div>
        ) : null}
        {module.text ? (
          <BuilderCodeEmbed html={sanitizeEmbedHtml(module.text)} activation={module.settings.embedActivation} />
        ) : null}
        {module.settings.importPlaceholder ? (
          <BuilderOnlyNote liveSite={liveSite}>{module.settings.importPlaceholder}</BuilderOnlyNote>
        ) : null}
      </div>
    );
  }

  if (module.type === "merch") {
    return <MerchProductCard settings={module.settings} liveSite={liveSite} />;
  }

  if (module.type === "quote") {
    return (
      <blockquote className={`builder-preview-quote builder-preview-quote-${variant || "default"}`}>
        {module.text || ""}
      </blockquote>
    );
  }

  if (module.type === "speech-bubble") {
    if (emailPreview) {
      return <SpeechBubblePreview module={module} />;
    }

    return (
      <BuilderSpeechBubbleRuntime
        gamePlayContext="public"
        module={module}
        previewMode={previewMode}
        sitePlayerRegistered={sitePlayerRegistered}
      />
    );
  }

  if (module.type === "button") {
    const s = module.settings;
    const btnStyle = getButtonModuleStyle(s, { followThemePalette: !emailPreview });
    const href = emailPreview
      ? resolveEmailMergeTokensForPreview(module.settings.href || "#")
      : module.settings.href || "#";
    // "Open in new tab" (SC-907). Only an explicit "true" opens one, so every
    // button saved before the setting existed keeps opening in the same tab.
    // An email's button already opens the reader's browser, so it never does.
    const opensInNewTab = !emailPreview && s.newTab === "true";

    return (
      <Link
        className={`builder-preview-button builder-preview-button-styled builder-preview-button-${variant || "default"} builder-preview-button-${s.buttonSize ?? "medium"}`}
        href={href}
        style={btnStyle}
        target={opensInNewTab ? "_blank" : undefined}
        rel={opensInNewTab ? "noopener noreferrer" : undefined}
      >
        {module.text || ""}
      </Link>
    );
  }

  if (module.type === "contact-form") {
    return <ContactFormPreview projectId={projectId} settings={module.settings} liveSite={liveSite} />;
  }

  if (module.type === "crm-form") {
    return <CrmFormPreview settings={module.settings} theme={theme} themePalette={themePalette} projectId={projectId} liveSite={liveSite} />;
  }

  if (module.type === "crm-contacts-table") {
    return (
      <CrmContactsTablePreview
        settings={module.settings}
        projectId={projectId}
        theme={theme}
        themePalette={themePalette}
        liveSite={liveSite}
      />
    );
  }

  if (module.type === "player-portal") {
    /*
     * StarCaster has no player portal (BUILDER_CAPABILITIES.playerPortal), so
     * this module renders a stub reading "Player Portal modules are not
     * available in StarCaster." That is a note to whoever is building the
     * page — it names our product on a tenant's own site, to a reader who can
     * do nothing about it (ticket 86bbvqcbk). It stays on the canvas, where
     * it is the only thing explaining why the module is blank.
     */
    if (liveSite) return null;
    return (
      <PlayerPortalAuthForm
        settings={getPlayerPortalAuthSettings(module.settings)}
        heading={module.text}
      />
    );
  }

  if (module.type === "video" || (module.type === "image" && module.settings.variant === "video")) {
    const embed = getVideoEmbedSource(module.settings.url);
    const title = module.settings.videoName || module.name || module.text || "Video";
    const opensInNewTab = module.settings.newTab !== "false";
    /*
     * No URL: the frame below is empty and the caption falls back to the word
     * "Video" — an empty box under the module's own name, which is design-time
     * chrome rather than anything a visitor can use (ticket 86bbvqcbk).
     */
    if (liveSite && !embed) return null;

    return (
      <figure className="builder-preview-video-card">
        <div className="builder-preview-video-frame">
          {embed?.kind === "iframe" ? (
            <iframe
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              src={embed.src}
              title={title}
            />
          ) : embed?.kind === "video" ? (
            <video className="builder-preview-video" controls preload="metadata" src={embed.src} />
          ) : null}
          {embed ? (
            <a
              aria-label={`Open ${title} in a new tab`}
              className="builder-preview-video-link"
              href={embed.href}
              rel={opensInNewTab ? "noopener noreferrer" : undefined}
              target={opensInNewTab ? "_blank" : undefined}
            />
          ) : null}
        </div>
        {title ? (
          <figcaption className="builder-preview-video-caption">
            <strong>{title}</strong>
          </figcaption>
        ) : null}
      </figure>
    );
  }

  if (module.type === "floating-image") {
    if (emailPreview) {
      return (
        <BuilderImagePreview
          module={module}
          variant={variant}
          placeholder="Choose a floating image"
          liveSite={liveSite}
        />
      );
    }

    const trigger = getModuleTrigger(module.settings);
    const usesOverlayHost = shouldFloatingImageUseOverlayHost(trigger);
    const showInlineDecor = !usesOverlayHost || overlayFlowDecor;

    return (
      <>
        {showInlineDecor ? (
          <BuilderImagePreview
            module={module}
            sectionScopedDecor={isSectionScopedOverlayDecor(module)}
            variant={variant}
            placeholder="Choose a floating image"
            liveSite={liveSite}
          />
        ) : null}
        {usesOverlayHost ? (
          <BuilderFloatingImageRuntime
            gamePlayContext="public"
            module={module}
            overlayFlowDecor={overlayFlowDecor}
            previewMode={previewMode}
            sitePlayerRegistered={sitePlayerRegistered}
          />
        ) : null}
      </>
    );
  }

  if (module.type === "image") {
    return (
      <BuilderImagePreview
        module={module}
        variant={variant}
        placeholder="Choose an image"
        columnWidthPercent={columnWidthPercent}
        liveSite={liveSite}
      />
    );
  }

  if (module.type === "table") {
    return <TableModulePreview module={module} liveSite={liveSite} />;
  }

  if (module.type === "social") {
    return <SocialModulePreview module={module} />;
  }

  if (module.type === "previous-results" || module.type === "current-poll") {
    return (
      <Suspense fallback={null}>
        <BuilderPollModuleRuntime kind={module.type} settings={module.settings} />
      </Suspense>
    );
  }

  if (module.type === "social-share") {
    return (
      <Suspense fallback={null}>
        <BuilderSocialShareRuntime settings={module.settings} />
      </Suspense>
    );
  }

  if (module.type === "confetti") {
    /*
     * `preview` was hardcoded true, so a published page ran the module's
     * BUILDER chrome: an on-load confetti told the visitor "Confetti runs when
     * this page loads" and offered them a Test Burst button, and a game-trigger
     * module explained that it has no button on the live page — on the live
     * page (ticket 86bbvqcbk).
     */
    return <BuilderConfettiRuntime preview={!liveSite} settings={module.settings} />;
  }

  if (module.type === "tractor-nav") {
    return <TractorNavRuntime settings={module.settings} />;
  }

  if (module.type === "breadcrumb") {
    return <BreadcrumbModulePreview settings={module.settings} liveSite={liveSite} />;
  }

  if (module.type === "table-of-contents") {
    return <TableOfContentsModule settings={module.settings} liveSite={liveSite} emailPreview={emailPreview} />;
  }

  if (module.type === "galaxy") {
    return (
      <>
        <GalaxyRuntime
          settings={module.settings}
          liveSite={liveSite}
          builderNote={(shown, asked, reason) => (
            <BuilderOnlyNote liveSite={liveSite}>
              Showing {shown} of {asked} stars on this device ({reason}).
            </BuilderOnlyNote>
          )}
        />
        {/*
         * "Replay intro" — the confetti module's Test Burst, for the galaxy's
         * intro (task 86bc7f5hj; Unfurl and Fade In since 86bcd9qtc). Addressed to whoever is building the page,
         * so it lives inside BuilderOnlyNote and a published page never shows
         * it. Offered only when there is an intro to replay.
         */}
        {readGalaxyMotion(module.settings).intro !== "none" ? (
          <BuilderOnlyNote liveSite={liveSite}>
            <button
              className="secondary-button builder-galaxy-replay"
              onClick={() => document.dispatchEvent(new CustomEvent(GALAXY_REPLAY_EVENT))}
              type="button"
            >
              Replay intro
            </button>
          </BuilderOnlyNote>
        ) : null}
      </>
    );
  }

  if (module.type === "blog-post-list") {
    if (shouldRenderBlogPostManager(module.settings)) {
      return <BlogPostManagerPreview settings={resolveBlogPostManagerSettings(module.settings)} />;
    }
    return <BlogPostListPreview settings={module.settings} liveSite={liveSite} />;
  }
  if (module.type === "blog-post-create") {
    return <BlogPostCreatePreview settings={module.settings} />;
  }
  if (module.type === "blog-post-manager") {
    return <BlogPostManagerPreview settings={resolveBlogPostManagerSettings(module.settings)} />;
  }
  if (module.type === "event-detail") {
    return <EventDetailPreview settings={module.settings} theme={theme} themePalette={themePalette} liveSite={liveSite} />;
  }
  if (module.type === "event-calendar") {
    return <EventCalendarPreview settings={module.settings} theme={theme} themePalette={themePalette} />;
  }
  if (module.type === "media-manager") {
    return <MediaManagerPreview settings={module.settings} text={module.text} />;
  }

  if (module.type === "event-manager") {
    return <EventManagerPreview settings={module.settings} theme={theme} themePalette={themePalette} />;
  }
  if (module.type === "blog-category-manager") {
    return <BlogCategoryManagerPreview settings={module.settings} />;
  }
  if (module.type === "blog-card-manager") {
    return <BlogCardManagerPreview />;
  }
  if (module.type === "messaging-topic-list") {
    return <MessagingTopicListPreview settings={module.settings} liveSite={liveSite} />;
  }
  if (module.type === "messaging-tag-list") {
    return <MessagingTagListPreview settings={module.settings} liveSite={liveSite} />;
  }
  if (module.type === "blog-category-filter") {
    return <BlogCategoryFilterPreview settings={module.settings} />;
  }
  if (module.type === "blog-tag-cloud") {
    return <BlogTagCloudPreview settings={module.settings} projectId={projectId} liveSite={liveSite} />;
  }
  if (module.type === "blog-post-tags") {
    return <BlogPostTagsPreview settings={module.settings} liveSite={liveSite} />;
  }
  if (module.type === "blog-post") {
    return <BlogPostViewPreview settings={module.settings} liveSite={liveSite} />;
  }
  if (module.type === "blog-newsletter-subscribe") {
    return (
      <BlogNewsletterSubscribePreview
        settings={module.settings}
        theme={theme}
        themePalette={themePalette}
        projectId={projectId}
        liveSite={liveSite}
      />
    );
  }
  if (module.type === "blog-latest-posts") {
    return <BlogLatestPostsPreview settings={module.settings} liveSite={liveSite} />;
  }
  if (module.type === "blog-related-posts") {
    // liveSite decides whether an empty result explains itself or simply is
    // not there. A visitor gets nothing; the person building the page gets a
    // reason. See the empty state inside the component.
    return <BlogRelatedPostsPreview settings={module.settings} liveSite={liveSite} />;
  }
  if (module.type === "blog-search") {
    return <BlogSearchPreview settings={module.settings} />;
  }
  if (module.type === "blog-search-results") {
    return <BlogSearchResultsPreview settings={module.settings} />;
  }
  if (module.type === "site-search") {
    return <SiteSearchPreview settings={module.settings} themePalette={themePalette} />;
  }
  if (module.type === "site-search-results") {
    return <SiteSearchResultsPreview settings={module.settings} themePalette={themePalette} projectId={projectId} />;
  }
  if (
    module.type === "blog-post-card" ||
    module.type === "blog-author-bio" ||
    module.type === "blog-toc"
  ) {
    return <BlogModulePlaceholder type={module.type} liveSite={liveSite} />;
  }

  if (module.type === "admin-team-users") {
    return (
      <AdminTeamUsersPreview
        settings={module.settings}
        projectId={projectId}
        theme={theme}
        themePalette={themePalette}
      />
    );
  }

  if (module.type === "admin-modules") {
    return <AdminModulesPreview settings={module.settings} projectId={projectId} />;
  }

  if (module.type === "admin-login") {
    return <AdminLoginPreview settings={module.settings} projectId={projectId} />;
  }

  if (module.type === "admin-site-settings") {
    return <AdminSiteSettingsPreview settings={module.settings} projectId={projectId} />;
  }

  if (module.type === "admin-blog-links") {
    // liveSite: the Auto-tag button is real on the admin site and inert in the Builder.
    return <AdminBlogLinksPreview settings={module.settings} projectId={projectId} liveSite={liveSite} />;
  }

  if (module.type === "admin-related-articles") {
    return <AdminRelatedArticlesPreview settings={module.settings} projectId={projectId} />;
  }

  if (module.type === "word-cloud") {
    return <WordCloudModule settings={module.settings} liveSite={liveSite} />;
  }

  if (module.type === "faq") {
    return <FaqModule settings={module.settings} liveSite={liveSite} />;
  }

  if (module.type === "audio") {
    return <AudioModule settings={module.settings} liveSite={liveSite} />;
  }

  if (module.type === "quiz") {
    return <QuizModule settings={module.settings} liveSite={liveSite} />;
  }

  if (module.type === "news-headlines") {
    return <NewsHeadlinesLive module={module} projectId={projectId} liveSite={liveSite} />;
  }

  if (module.type === "booking-calendar") {
    return <BookingCalendarModule settings={module.settings} projectId={projectId} liveSite={liveSite} themePalette={themePalette} />;
  }

  if (module.type === "admin-booking-manager") {
    return <BookingManagerModule settings={module.settings} projectId={projectId} />;
  }

  if (module.type === "admin-support-form") {
    return <AdminSupportFormPreview settings={module.settings} projectId={projectId} />;
  }

  if (module.type === "admin-nav-link") {
    return <AdminNavLinkPreview settings={module.settings} />;
  }

  if (module.type === "spirality-tasks") {
    // Live: the real sign-in and tasks. Anywhere else: a still sample, which
    // asks Spirality nothing (86bczt5t4). `liveSite` alone decides, not Bug
    // Report's `&& !previewMode`: the preview's ?live=1 is meant to render
    // exactly as a published page, and this module floats over nothing.
    return (
      <>
        <SpiralityTasksModule settings={module.settings} liveSite={liveSite} projectId={projectId} />
        <BuilderOnlyNote liveSite={liveSite}>
          Sample tasks. On the live page your team signs in to Spirality here and sees their own.
        </BuilderOnlyNote>
      </>
    );
  }

  if (module.type === "bug-report") {
    return <BugReportModule settings={module.settings} previewMode={previewMode} liveSite={liveSite} projectId={projectId} />;
  }

  return null;
}

// ── Blog preview components ─────────────────────────────────────────────────

type BlogPostRecord = {
  id: string;
  title: string;
  slug: string;
  excerpt?: string;
  author?: string;
  featuredImageUrl?: string;    // API returns camelCase from sanitize()
  featured_image_url?: string;  // keep for any legacy / direct-DB paths
  published_at?: string;
  publishedAt?: string;       // what sanitize() in lib/blogPostsStore.js really returns
  categoryIds?: string[];
  tags?: string[];
};

type BlogCategory = { id: string; name: string; slug: string };

function currentSitePageSlug(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname.replace(/^\//, "").replace(/\/$/, "").toLowerCase();
}

function isAdminBlogManagerPageSlug(slug = currentSitePageSlug()): boolean {
  return slug === "admin-blog-manager" || slug.endsWith("-blog-manager");
}

function shouldRenderBlogPostManager(settings: Record<string, string>): boolean {
  const layout = String(settings.layout || "").trim().toLowerCase();
  if (layout === "admin-manager") return true;
  return isAdminBlogManagerPageSlug();
}

const DEFAULT_BLOG_POST_VIEW_PATH = "/blog-post-view";

function defaultBlogPostViewPath(): string {
  return DEFAULT_BLOG_POST_VIEW_PATH;
}

function resolveBlogPostManagerSettings(settings: Record<string, string>): Record<string, string> {
  const resolved = { ...settings };
  if (!String(resolved.editPageUrl || "").trim()) {
    const autoEdit = blogManagerEditBaseUrl(resolved);
    if (autoEdit) resolved.editPageUrl = autoEdit;
  }

  // viewPageUrl is deliberately NOT filled with the default here: the manager
  // resolves a blank one against the pages the site actually has
  // (usePostPageUrl), and a pre-filled default would read as a choice.

  return resolved;
}

/**
 * One probe per project, shared by every module on the page that needs the
 * post page's address — the manager list and the editor sit side by side and
 * would otherwise each ask twice.
 */
const postPagePathProbes = new Map<string, Promise<string | null>>();

function probePostPagePath(projectId: string): Promise<string | null> {
  const cached = postPagePathProbes.get(projectId);
  if (cached) return cached;
  const probe = pickPostPagePath(async (slug) => {
    const res = await fetch(
      `/api/public/page?projectId=${encodeURIComponent(projectId)}&slug=${encodeURIComponent(slug)}`,
      { credentials: "include" }
    );
    return res.ok;
  });
  postPagePathProbes.set(projectId, probe);
  return probe;
}

/**
 * The post page's address for links out of an admin module. A module setting
 * (viewPageUrl, or the older postPageUrl) wins outright. Otherwise the site is
 * asked which of the known post-page slugs it has — Delray has `/blog-post`
 * and not the platform default `/blog-post-view`, so links built from the
 * default there went nowhere (86bbvtzt1). Until the probe answers, and when
 * the site has neither page, the default stands so nothing is worse than
 * before.
 */
function usePostPageUrl(settings: Record<string, string>): string {
  const explicit = blogManagerViewBaseUrl(settings, "");
  const [resolved, setResolved] = useState<string>(explicit || defaultBlogPostViewPath());
  useEffect(() => {
    if (explicit) {
      setResolved(explicit);
      return;
    }
    const projectId = resolveSessionProjectId();
    if (!projectId) return;
    let cancelled = false;
    probePostPagePath(projectId)
      .then((path) => { if (!cancelled && path) setResolved(path); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [explicit]);
  return resolved;
}

/*
 * The <option> value standing in for "the URL named a category that does not
 * exist". It cannot be "" (that is All Categories) and it cannot be a category
 * id, so it is a value no id can collide with.
 */
const UNMATCHED_FILTER_VALUE = "__starcaster_unmatched_filter__";

/*
 * "tagged X" + "by Y" -> "tagged X and by Y"; three or more take commas. The
 * empty-state sentence names EVERY filter that is narrowing the page, because
 * naming only the first one blames it for an emptiness a later one caused —
 * which is the defect this whole message was rewritten to stop.
 */
function joinFilterPhrases(phrases: string[]): string {
  if (phrases.length <= 1) return phrases[0] || "";
  return `${phrases.slice(0, -1).join(", ")} and ${phrases[phrases.length - 1]}`;
}

function BlogPostListPreview({
  settings,
  liveSite = false
}: {
  settings: Record<string, string>;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  const [allPosts, setAllPosts] = useState<BlogPostRecord[]>([]);
  /*
   * Whether allPosts is the WHOLE published archive or as much of it as could
   * be read. Every count and every empty state on this module is a statement
   * about the archive, and a statement made from a partial read has to say so
   * (task 86bbup88u).
   */
  const [archiveComplete, setArchiveComplete] = useState(true);
  const [categories, setCategories] = useState<BlogCategory[]>([]);
  const [cardTemplate, setCardTemplate] = useState<CardTemplate | null>(null);
  const [loading, setLoading] = useState(true);

  // User filter state
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState("");
  /*
   * A ?category= slug that matches no category is held HERE rather than in
   * catFilter, which carries a category id. Before task 86bbuk7xz an unknown
   * slug was dropped on the floor: catFilter stayed "" and the page showed
   * every post, as though the visitor had asked for no filter at all. An
   * unknown ?tag= failed the opposite way (nothing at all). One of those two
   * has to be wrong; this makes both of them say "no posts", and say which
   * value they mean.
   */
  const [missingCatSlug, setMissingCatSlug] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [authorFilter, setAuthorFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Module settings
  const layout = settings.layout || "grid";
  const cols = Math.max(1, parseInt(settings.columns || "3", 10) || 3);
  const postsPerPage = Math.max(1, parseInt(settings.postsPerPage || "9", 10) || 9);
  /*
   * How many of the matching posts are on screen. Before task 86bbup88u the
   * list was `filteredPosts.slice(0, postsPerPage)` with no control of any
   * kind, so a tag matching 13 posts printed "…: 13" over 9 cards and dropped
   * the other four in silence. Raising postsPerPage only moves that cliff.
   */
  const [visibleCount, setVisibleCount] = useState(postsPerPage);
  // postSlug names the post-view page (operator 6/28: the slug field
  // replaces the page-URL field). Legacy postPageUrl still wins when set
  // so no saved page changes behavior.
  const postSlug = (settings.postSlug || "").trim().replace(/^\/+/, "");
  // Saved postPageUrl, then postSlug, then the post page this site really has
  // (Delray has /blog-post, not the platform default).
  const lookedUpPostPageUrl = usePostPageUrl(settings);
  const postPageUrl =
    (settings.postPageUrl || "").trim() || (postSlug ? `/${postSlug}` : lookedUpPostPageUrl);
  const listTitle = (settings.postTitle || "").trim();

  // Card template — migrate from API (supports both old elements[] and new rows[] format)
  const tpl = cardTemplate ? migrateTemplate(cardTemplate) : DEFAULT_CARD_TEMPLATE;
  const cardGap = parseInt(settings.cardGap || "24", 10) || 24;

  // Filter bar visibility
  /*
   * filterMode says what this feed IS — a tag-results page, a category-results
   * page, an author-results page — rather than which checkboxes happen to be
   * ticked. Three independent toggles could already produce a tag-only filter
   * bar, but nothing in the module KNEW that was the intent, so nothing could
   * title the results (Dane, 2026-09-03).
   *
   * "all" is the default and must stay the default: these settings are merged
   * UNDER a module's saved values, so any other default would silently retitle
   * and re-narrow every Post Feed already sitting on a page.
   */
  const filterMode = (settings.filterMode || "all").trim().toLowerCase();
  const singleFilter =
    filterMode === "tag" || filterMode === "category" || filterMode === "author" ? filterMode : "";

  const showSearchBar = (settings.showSearch ?? "true") !== "false";
  // In a single mode the mode wins over the checkboxes. Ticking "Category
  // Filter" on a tag-results page is a contradiction, and the setting that
  // names the page's purpose is the stronger statement.
  const showCategoryFilter = singleFilter
    ? singleFilter === "category"
    : (settings.showCategoryFilter ?? "true") !== "false";
  const showTagFilter = singleFilter
    ? singleFilter === "tag"
    : (settings.showTagFilter ?? "true") !== "false";
  const showAuthorFilter = singleFilter
    ? singleFilter === "author"
    : (settings.showAuthorFilter ?? "true") !== "false";
  const showDateFilter = settings.showDateFilter === "true";
  const hasFilterBar = showSearchBar || showCategoryFilter || showTagFilter || showAuthorFilter || showDateFilter;

  useEffect(() => {
    const headers = getCrmProjectHeaders();
    /*
     * Page through the archive rather than taking the first 100 and filtering
     * those. Every filter this module offers (tag, author, free text, dates)
     * is applied in the browser, so a post the first page did not reach is a
     * post no filter can find — and #572's honest empty state would then name
     * a tag that DOES exist and say nothing carries it.
     */
    const readPosts = readAllPages<BlogPostRecord>(async (page, limit) => {
      const r = await fetch(
        `/api/blog/posts?status=published&limit=${limit}&page=${page}`,
        { credentials: "include", headers }
      );
      if (!r.ok) throw new Error(`blog posts page ${page}: ${r.status}`);
      const body = await r.json();
      return Array.isArray(body?.posts) ? (body.posts as BlogPostRecord[]) : [];
    }, { pageSize: BLOG_FEED_PAGE_SIZE });

    Promise.all([
      readPosts.catch(() => null),
      fetch("/api/blog/categories", { credentials: "include", headers })
        .then((r) => (r.ok ? r.json() : null)),
      fetch("/api/blog/card-template", { credentials: "include", headers })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ])
      .then(([pd, cd, td]) => {
        const fetchedPosts = pd && Array.isArray(pd.items) ? pd.items : [];
        const fetchedCats = Array.isArray(cd?.categories) ? (cd.categories as BlogCategory[]) : [];
        setAllPosts(fetchedPosts);
        // A read that failed outright is not a complete archive either.
        setArchiveComplete(pd ? pd.complete : false);
        setCategories(fetchedCats);
        const tplData = td?.template ?? td;
        if (tplData && typeof tplData === "object") setCardTemplate(migrateTemplate(tplData));
        // Pre-seed filters from URL params
        const params = new URLSearchParams(window.location.search);
        const urlCatSlug = params.get("category") ?? "";
        if (urlCatSlug) {
          const match = fetchedCats.find((c) => c.slug === urlCatSlug);
          if (match) setCatFilter(match.id);
          else setMissingCatSlug(urlCatSlug);
        }
        const urlTag = params.get("tag") ?? "";
        if (urlTag) setTagFilter(urlTag);
        // ?author= joins ?tag= and ?category= so all three filter modes can be
        // driven from a link. Added with filterMode: an "Author Results"
        // preset that only responds to the dropdown would be a promise the
        // module does not keep.
        const urlAuthor = params.get("author") ?? "";
        if (urlAuthor) setAuthorFilter(urlAuthor);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const allTags = useMemo(
    () =>
      [...new Set(allPosts.flatMap((p) => p.tags || []))]
        .filter(Boolean)
        // Plain .sort() is codepoint order, which files every capitalised tag
        // ("ATP tennis", "US Open") above every lowercase one. A reader looking
        // for a tag alphabetically does not know its capitalisation.
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })),
    [allPosts]
  );
  /*
   * The tag the URL asked for is always an option, even when no post carries
   * it. A <select> whose value matches none of its options displays the FIRST
   * one, so ?tag=junior%20tennis used to read "All Tags" over an empty page —
   * the control flatly contradicting the filter it was applying.
   */
  const tagOptions = useMemo(() => {
    if (!tagFilter || allTags.includes(tagFilter)) return allTags;
    return [...allTags, tagFilter].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" })
    );
  }, [allTags, tagFilter]);
  const allAuthors = useMemo(
    () =>
      [...new Set(allPosts.map((p) => p.author).filter((a): a is string => Boolean(a)))]
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })),
    [allPosts]
  );
  // Same rule as tagOptions: an author the URL named stays visible even when
  // no post is by them, so the control never contradicts the filter.
  const authorOptions = useMemo(() => {
    if (!authorFilter || allAuthors.includes(authorFilter)) return allAuthors;
    return [...allAuthors, authorFilter].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" })
    );
  }, [allAuthors, authorFilter]);

  /*
   * The dropdown filters on their own, with the search box left out of it.
   * Two sentences on this module are statements about THIS list rather than
   * about the one on screen, and neither could be written while the only list
   * in scope had the typed word already folded into it (task 86bbw4j6e):
   *
   *   - whether the search term had anything to do with an empty page. If the
   *     dropdowns alone leave nothing, clearing the word brings nothing back,
   *     so naming it is an invitation the page cannot honour.
   *   - what the results line is allowed to claim its count is a count OF.
   *
   * The search is applied to this array below rather than beside it, so the
   * two can never drift into filtering by different rules.
   */
  const postsBeforeSearch = useMemo(() => {
    return allPosts.filter((post) => {
      if (missingCatSlug) return false;
      if (catFilter && !post.categoryIds?.includes(catFilter)) return false;
      if (tagFilter && !post.tags?.includes(tagFilter)) return false;
      if (authorFilter && post.author !== authorFilter) return false;
      if (dateFrom && (!post.published_at || new Date(post.published_at) < new Date(dateFrom))) return false;
      if (dateTo && (!post.published_at || new Date(post.published_at) > new Date(dateTo + "T23:59:59"))) return false;
      return true;
    });
  }, [allPosts, catFilter, missingCatSlug, tagFilter, authorFilter, dateFrom, dateTo]);

  const filteredPosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return postsBeforeSearch;
    return postsBeforeSearch.filter((post) =>
      `${post.title} ${post.excerpt || ""}`.toLowerCase().includes(q)
    );
  }, [postsBeforeSearch, search]);

  /*
   * A new filter starts a new list, so it starts at page one again. Without
   * this, clearing a filter after loading four pages of one tag would drop the
   * visitor into 36 cards of everything.
   */
  useEffect(() => {
    setVisibleCount(postsPerPage);
  }, [postsPerPage, search, catFilter, missingCatSlug, tagFilter, authorFilter, dateFrom, dateTo]);

  const visiblePosts = filteredPosts.slice(0, visibleCount);
  const unreachedPosts = filteredPosts.length - visiblePosts.length;
  const hasActiveFilter =
    search || catFilter || missingCatSlug || tagFilter || authorFilter || dateFrom || dateTo;

  function clearFilters() {
    setSearch("");
    setCatFilter("");
    setMissingCatSlug("");
    setTagFilter("");
    setAuthorFilter("");
    setDateFrom("");
    setDateTo("");
  }

  const activeCategoryName =
    missingCatSlug || categories.find((c) => c.id === catFilter)?.name || "";
  /*
   * "No posts match your filters" cannot tell a tag that does not exist from a
   * parameter that did nothing — which is exactly how a working page read as a
   * broken one on 2026-09-03. Name the value that emptied the page.
   */
  const searchTerm = search.trim();
  /*
   * The dates are shown exactly as the visitor set them, which is the string
   * sitting in the date input. Formatting them would mean parsing an ISO date
   * back through `new Date`, whose midnight is UTC — so "2026-01-01" renders
   * as December 31 anywhere west of Greenwich, and the sentence would name a
   * bound the filter is not using.
   */
  const dateRangePhrase =
    dateFrom && dateTo
      ? `published between ${dateFrom} and ${dateTo}`
      : dateFrom
        ? `published on or after ${dateFrom}`
        : dateTo
          ? `published on or before ${dateTo}`
          : "";
  /*
   * "Blog posts matching the tag \u201cjunior tennis\u201d: 13" — the operator's
   * wording, 2026-09-03. It renders only when the mode HAS a value: with
   * nothing selected there is nothing to describe, and "matching the tag
   * \u201c\u201d: 55" would be noise on a page that is simply showing everything.
   */
  const singleFilterValue =
    singleFilter === "tag" ? tagFilter
      : singleFilter === "category" ? activeCategoryName
        : singleFilter === "author" ? authorFilter
          : "";
  /*
   * Whether the typed word had anything to do with the page being empty.
   * `postsBeforeSearch` is the dropdowns on their own: when it is already
   * empty, the word is innocent, and naming it — "No posts tagged \u201cjunior
   * tennis\u201d match \u201ctennis\u201d." — invites the visitor to clear
   * something whose clearing brings nothing back.
   *
   * #643 wrote exactly that reason above the `missingCatSlug` carve-out and
   * then applied it to that one case. Every dropdown can empty the list on its
   * own: 97 tags on the Delray project carry no published post at all (22 are
   * published in total) and the live tag cloud links to all of them, an
   * `?author=` naming nobody does the same, and so does a date bound outside
   * the archive. So the carve-out becomes the general rule it was always
   * describing, and `missingCatSlug` falls out of it — that slug drops every
   * post, so `postsBeforeSearch` is empty and the word is innocent by the same
   * arithmetic (task 86bbw4j6e).
   *
   * The other direction is unchanged and is what #643 exists to protect: while
   * the dropdowns DO leave posts standing, the search is what emptied the page
   * and the sentence names it alongside them, never instead of them.
   *
   * It sits HERE, above the results line, because BOTH sentences have to
   * answer this question the same way. Round 1 of this ticket gated only the
   * empty state on it and left the results line naming the search
   * unconditionally, so a tag with no published posts put two sentences on
   * screen at once that contradicted each other — "matching the tag
   * \u201cjunior tennis\u201d and the search \u201ctennis\u201d: 0" ten lines
   * above "No posts tagged \u201cjunior tennis\u201d." The top one re-issued
   * the clear-the-word invitation the bottom one had just withdrawn. One test,
   * read by both, is what keeps them from drifting apart again; a second copy
   * of the condition would be free to rot.
   */
  const searchTermIsBlamable = Boolean(searchTerm) && postsBeforeSearch.length > 0;
  /*
   * Everything narrowing the list BEYOND the one filter this line is titled
   * after. The number printed is `filteredPosts.length` — the count of cards
   * actually on the page — so a sentence naming only the tag was claiming a
   * count of tag matches while printing a number something else had already
   * cut down. On the client's live /tags page (2026-09-07): three posts carry
   * "beginner tennis", the visitor types "Clinics", and the line went on
   * reading `matching the tag "beginner tennis": 1`. Both halves confident,
   * one of them false, and the two screens counting the same thing differently
   * with neither saying what it counts (landmine 17, \u00a75.31).
   *
   * The number is the half that stays, because it is the one a visitor can
   * check against the cards in front of them. The sentence widens to cover it.
   *
   * The search is not the only route in. `?tag=`, `?category=` and `?author=`
   * each seed their filter from the URL whatever `filterMode` says, so
   * `?tag=X&author=Y` on a tag-results page narrows the count exactly as a
   * typed word does, and the date bounds do too wherever the operator has
   * turned that filter on. Naming only the search would leave the identical
   * false sentence reachable three other ways.
   */
  const otherNarrowingPhrases = [
    singleFilter !== "tag" && tagFilter ? `the tag \u201c${tagFilter}\u201d` : "",
    singleFilter !== "category" && activeCategoryName
      ? `the category \u201c${activeCategoryName}\u201d`
      : "",
    singleFilter !== "author" && authorFilter ? `the author \u201c${authorFilter}\u201d` : "",
    dateRangePhrase,
    searchTermIsBlamable ? `the search \u201c${searchTerm}\u201d` : "",
  ].filter(Boolean);
  const resultsLine = singleFilterValue
    ? `Blog posts matching ${joinFilterPhrases([
        `the ${singleFilter} \u201c${singleFilterValue}\u201d`,
        ...otherNarrowingPhrases,
      ])}: ${filteredPosts.length}`
    : "";

  /*
   * The dropdown filters name themselves; the search box did not, and that is
   * the same defect one step further on. Typing a word nothing matches read
   * "No posts match your filters." \u2014 which does not say WHICH word emptied
   * the page (\u00a75.31) \u2014 and typing it while a tag was selected read
   * "No posts tagged \u201ctennis\u201d.", a sentence that is flatly FALSE when
   * posts carry that tag and the search is what emptied the list. A confident
   * wrong message is the worst of the three. So the search term is named
   * whenever it is one of the reasons the page is empty, and a filter takes
   * credit alongside it rather than instead of it.
   *
   * #643 wrote that rule without the first clause, as though the search were
   * always one of the reasons. It is not: when the dropdowns empty the list on
   * their own, the typed word changed nothing and naming it is the same false
   * confidence pointing the other way. `searchTermIsBlamable` above is the
   * test, and it decides for the results line and this message together \u2014
   * do not reintroduce an unconditional mention of the search in either one.
   */
  /*
   * `missingCatSlug` keeps a branch of its own HERE only for the wording: the
   * slug names a category that does not exist, so it is the whole of the
   * phrase rather than one clause joined onto others. Whether the search gets
   * blamed alongside it is no longer decided here \u2014 that slug drops every
   * post, so `postsBeforeSearch` is empty and `searchTermIsBlamable` reaches
   * the same answer this special case used to reach by hand.
   */
  const activeFilterPhrase = missingCatSlug
    ? `in the category \u201c${missingCatSlug}\u201d`
    : joinFilterPhrases([
        tagFilter ? `tagged \u201c${tagFilter}\u201d` : "",
        activeCategoryName ? `in the category \u201c${activeCategoryName}\u201d` : "",
        authorFilter ? `by \u201c${authorFilter}\u201d` : "",
        dateRangePhrase,
      ].filter(Boolean));
  const emptyFilteredMessage = searchTermIsBlamable
    ? activeFilterPhrase
      ? `No posts ${activeFilterPhrase} match \u201c${searchTerm}\u201d.`
      : `No posts match \u201c${searchTerm}\u201d.`
    : activeFilterPhrase
      ? `No posts ${activeFilterPhrase}.`
      : "No posts match your filters.";
  /*
   * Said whenever a count or an empty state was computed from a partial read.
   * "No posts tagged X" is a claim about the whole archive; if the archive was
   * not all read, the honest sentence names the doubt rather than inheriting
   * the confidence (#572 replaced a vague message with a confident one, and a
   * confident wrong one is the worse of the three).
   */
  const partialArchiveNote = archiveComplete
    ? ""
    : "Not all posts could be read, so there may be more than are shown here.";

  if (loading) {
    return <div style={{ padding: "2rem", textAlign: "center", color: "#888" }}>Loading posts…</div>;
  }

  const gridStyle: CSSProperties =
    layout === "list"
      ? { display: "flex", flexDirection: "column", gap: `${cardGap}px` }
      : { display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: `${cardGap}px` };

  const aspectRatioMap: Record<string, string> = {
    "16:9": "16/9", "4:3": "4/3", "3:2": "3/2", "1:1": "1/1",
  };

  const inputStyle: CSSProperties = {
    padding: "0.5rem 0.75rem",
    border: "1px solid #cbd5e0",
    borderRadius: 6,
    fontSize: "0.875rem",
    background: "#fff",
    outline: "none",
  };

  return (
    <div>
      {listTitle ? <h2 style={{ margin: "0 0 1rem" }}>{listTitle}</h2> : null}
      {hasFilterBar ? (
        <div style={{
          display: "flex", flexWrap: "wrap", gap: "0.625rem",
          marginBottom: "1.75rem", alignItems: "center",
          padding: "0.875rem 1rem",
          background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0",
        }}>
          {showSearchBar ? (
            <input
              type="search"
              placeholder="Search posts…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ ...inputStyle, flex: "1 1 180px", minWidth: 140 }}
            />
          ) : null}
          {showCategoryFilter && (categories.length > 0 || missingCatSlug) ? (
            <select
              value={missingCatSlug ? UNMATCHED_FILTER_VALUE : catFilter}
              onChange={(e) => { setMissingCatSlug(""); setCatFilter(e.target.value === UNMATCHED_FILTER_VALUE ? "" : e.target.value); }}
              style={{ ...inputStyle, cursor: "pointer" }}
            >
              <option value="">All Categories</option>
              {/* The slug the URL asked for, when no category answers to it. */}
              {missingCatSlug ? <option value={UNMATCHED_FILTER_VALUE}>{missingCatSlug}</option> : null}
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          ) : null}
          {showTagFilter && tagOptions.length > 0 ? (
            <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
              <option value="">All Tags</option>
              {tagOptions.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          ) : null}
          {showAuthorFilter && authorOptions.length > 0 ? (
            <select value={authorFilter} onChange={(e) => setAuthorFilter(e.target.value)} style={{ ...inputStyle, cursor: "pointer" }}>
              <option value="">All Authors</option>
              {authorOptions.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          ) : null}
          {showDateFilter ? (
            <>
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} title="From" style={inputStyle} />
              <span style={{ fontSize: "0.75rem", color: "#718096" }}>–</span>
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} title="To" style={inputStyle} />
            </>
          ) : null}
          {hasActiveFilter ? (
            <button
              type="button"
              onClick={clearFilters}
              style={{ ...inputStyle, color: "#718096", cursor: "pointer", background: "#fff" }}
            >
              Clear
            </button>
          ) : null}
          {/* Not both: the results line below already carries this count. */}
          {!resultsLine && hasActiveFilter && filteredPosts.length !== allPosts.length ? (
            <span style={{ fontSize: "0.8125rem", color: "#718096", marginLeft: "auto" }}>
              {filteredPosts.length} result{filteredPosts.length !== 1 ? "s" : ""}
            </span>
          ) : null}
        </div>
      ) : null}

      {resultsLine ? (
        <div
          className="builder-blog-post-list-results-line"
          style={{ margin: "0 0 1.25rem", fontSize: "0.9375rem", fontWeight: 600, color: "#2d3748" }}
        >
          {resultsLine}
        </div>
      ) : null}

      {visiblePosts.length === 0 ? (
        <div style={{ padding: "2rem", textAlign: "center", color: "#888", border: "1px dashed #ccc", borderRadius: 8 }}>
          {allPosts.length === 0 ? (
            /*
             * "Use the Create Post module" names a tool the visitor cannot
             * reach — it was unguarded on five published pages across two
             * tenants (ticket 86bbvqcbk). A visitor gets the reason the list
             * is empty and nothing else (landmine 17); the builder keeps the
             * affordance.
             */
            liveSite
              ? "No posts published yet."
              : "No published posts yet. Use the Create Post module to add your first post."
          ) : (
            <>
              <div>{emptyFilteredMessage}</div>
              {partialArchiveNote ? (
                <div className="builder-blog-post-list-partial" style={{ marginTop: "0.5rem", fontSize: "0.8125rem" }}>
                  {partialArchiveNote}
                </div>
              ) : null}
              {hasActiveFilter ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  style={{ ...inputStyle, marginTop: "0.875rem", color: "#4a5568", cursor: "pointer", background: "#fff" }}
                >
                  Show all posts
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <div style={gridStyle}>
          {visiblePosts.map((post) => (
            <BlogFeedCard
              key={post.id}
              post={post}
              categories={categories}
              tpl={tpl}
              postPageUrl={postPageUrl}
              listLayout={layout === "list" ? "list" : "grid"}
            />
          ))}
        </div>
      )}

      {/*
        * The list and the count reconcile HERE. Above, the results line states
        * filteredPosts.length; the grid renders a slice of the same array. This
        * says which slice, and gives the visitor the rest — so "13" over 9 cards
        * with no explanation and no way forward cannot happen again.
        */}
      {unreachedPosts > 0 ? (
        <div
          className="builder-blog-post-list-more"
          style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.625rem", marginTop: "1.75rem" }}
        >
          <button
            type="button"
            className="builder-blog-post-list-more-button"
            onClick={() => setVisibleCount((n) => n + postsPerPage)}
            style={{
              ...inputStyle,
              cursor: "pointer",
              padding: "0.625rem 1.5rem",
              fontWeight: 600,
              color: "#2d3748",
            }}
          >
            Show more posts
          </button>
          <span className="builder-blog-post-list-showing" style={{ fontSize: "0.8125rem", color: "#718096" }}>
            Showing {visiblePosts.length} of {filteredPosts.length}
            {archiveComplete ? "" : " or more"}
          </span>
        </div>
      ) : null}
      {unreachedPosts <= 0 && partialArchiveNote && visiblePosts.length > 0 ? (
        <div
          className="builder-blog-post-list-partial"
          style={{ marginTop: "1.25rem", fontSize: "0.8125rem", color: "#718096", textAlign: "center" }}
        >
          {partialArchiveNote}
        </div>
      ) : null}
    </div>
  );
}

/*
 * ONE BLOG POST CARD, drawn from the site's shared card template.
 *
 * Lifted out of BlogPostListPreview so Latest Blog Posts draws exactly the same
 * card rather than a second copy of it (task 86bc0neew) — Related Posts is what
 * a second copy looks like: hard-coded cards that ignore the Card Manager.
 * Everything a card needs comes in as props; the template is already migrated.
 */
function BlogFeedCard({
  post,
  categories,
  tpl,
  postPageUrl,
  listLayout
}: {
  post: BlogPostRecord;
  categories: BlogCategory[];
  tpl: ReturnType<typeof migrateTemplate>;
  postPageUrl: string;
  listLayout: "grid" | "list";
}) {
  const tplRows = tpl.rows;
  const cardRadius = tpl.cardBorderRadius;
  const accent = tpl.accentColor;
  const readMoreLabel = tpl.readMoreLabel;
  const cardBorder: CSSProperties = cardFrameStyle(tpl);
  const sep = postPageUrl.includes("?") ? "&" : "?";
  const href = postPageUrl ? `${postPageUrl}${sep}post=${encodeURIComponent(post.slug)}` : "#";
  const postCats = categories.filter((c) => post.categoryIds?.includes(c.id));
  const dateStr = post.published_at
    ? new Date(post.published_at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
    : "";
  const imageUrl = post.featuredImageUrl || post.featured_image_url;
  const isSideBySide = tpl.cardLayout === "side-by-side" || listLayout === "list";
  const hasFeaturedImageInRows = tplRows.some((r) => r.slots.includes("featured_image"));
  /*
   * WHICH SLOTS ACTUALLY RENDER SOMETHING FOR THIS POST.
   *
   * A slot being present in the template says nothing about whether it
   * draws anything: `categories` renders null on a post with no
   * categories, `excerpt` on a post with no excerpt, and so on. Both
   * production templates open with `["categories"]`, and the Delray
   * posts have none — so the template order and the rendered order are
   * different lists, and reading the wrong one caused both bugs below.
   *
   * PR #522 made the image's full-bleed pull-up conditional on being
   * the first slot IN THE TEMPLATE, to stop it sliding under whatever
   * sat above it. On those templates that test is false while the
   * image is visibly at the top, so the card's 1.125rem top padding
   * showed as a gap (task 86bbtvnr5). The fix is not to go back to
   * pulling up unconditionally — that reintroduces the sliding — but to
   * ask the question about CONTENT rather than about the template.
   */
  function slotRenders(id: CardElementId | null): boolean {
    switch (id) {
      case "categories":     return postCats.length > 0;
      case "headline":       return true;
      case "featured_image": return Boolean(imageUrl) && !isSideBySide;
      case "excerpt":        return Boolean(post.excerpt);
      case "author":         return Boolean(post.author);
      case "date":           return Boolean(dateStr);
      case "tags":           return Boolean(post.tags?.length);
      case "read_more":      return true;
      default:               return false;
    }
  }
  const firstRenderedSlot =
    tplRows.flatMap((r) => r.slots.slice(0, r.cols)).find(slotRenders) ?? null;

  function renderEl(id: CardElementId): React.ReactNode {
    switch (id) {
      case "categories":
        return postCats.length > 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {postCats.map((c) => (
              <span key={c.id} style={{ fontSize: "0.6875rem", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: accent }}>{c.name}</span>
            ))}
          </div>
        ) : null;
      case "headline":
        // The headline always opens the post, at the same address
        // "Read More" does. It used to be plain text while the image
        // (opt-in) and "Read More" both linked; a headline that does
        // nothing when clicked reads as a broken site (task 86bbzy3kb).
        // Only a card with no usable address keeps plain text — a dead
        // "#" anchor would be the same defect with a pointer cursor.
        return (
          <h3 style={{ margin: 0, fontSize: "1.0625rem", lineHeight: 1.3, color: "#1a202c", fontWeight: 700,
            display: "-webkit-box", WebkitLineClamp: 4, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
            {href && href !== "#"
              ? <a href={href} style={{ color: "inherit", textDecoration: "none" }}>{post.title}</a>
              : post.title}
          </h3>
        );
      case "featured_image": {
        if (isSideBySide || !imageUrl) return null;
        const { frame, img } = featuredImageStyles(tpl, {
          cardPaddingX: "1.25rem",
          cardPaddingTop: "1.125rem",
          topOfCard: firstRenderedSlot === "featured_image",
        });
        return withPostLink(
          <div style={frame}>
            <img alt={post.title} src={imageUrl} style={img} />
          </div>,
          tpl,
          href
        );
      }
      case "excerpt":
        return post.excerpt ? (
          <p style={{ margin: 0, fontSize: "0.875rem", color: "#4a5568", lineHeight: 1.5 }}>{post.excerpt}</p>
        ) : null;
      case "author":
        return post.author ? <span style={{ fontSize: "0.8125rem", color: "#718096" }}>{post.author}</span> : null;
      case "date":
        return dateStr ? <span style={{ fontSize: "0.8125rem", color: "#a0aec0" }}>{dateStr}</span> : null;
      case "tags":
        return post.tags?.length ? (
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {post.tags.map((tag) => (
              <span key={tag} style={{ fontSize: "0.65rem", background: "#f1f5f9", border: "1px solid #e2e8f0", borderRadius: 3, padding: "1px 6px", color: "#64748b" }}>{tag}</span>
            ))}
          </div>
        ) : null;
      case "read_more":
        return <a href={href} style={{ color: accent, fontSize: "0.875rem", fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap" }}>{readMoreLabel} →</a>;
      default:
        return null;
    }
  }

  return (
    <article key={post.id} style={{ ...cardBorder, borderRadius: cardRadius, overflow: "hidden", background: "#fff", display: "flex", flexDirection: isSideBySide ? sideBySideDirection(tpl) : "column" }}>
      {isSideBySide && imageUrl && hasFeaturedImageInRows ? (
        // The strip IS the flex item — it carries flexShrink, width,
        // border and shadow. So when the image links, the anchor has to
        // BE the strip; an anchor wrapped around it would become the
        // flex item instead and none of that styling would apply.
        createElement(
          tpl.imageLinkToPost && href && href !== "#" ? "a" : "div",
          tpl.imageLinkToPost && href && href !== "#"
            ? { href, style: sideStripStyle(tpl) }
            : { style: sideStripStyle(tpl) },
          <img alt={post.title} src={imageUrl} style={{ width: "100%", height: "100%", objectFit: tpl.imageCrop === "contain" ? "contain" : "cover", display: "block" }} />
        )
      ) : null}
      {/* minWidth 0 is load-bearing: a flex item defaults to
          min-width:auto, so the text column refuses to shrink below its
          content and the card overflows sideways once the image strip is
          wide. Reachable now that the strip's width is an operator control. */}
      <div style={{ padding: "1.125rem 1.25rem", flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "0.625rem" }}>
        {tplRows.map((row) => {
          // Emptiness is measured against the POST, not the template.
          // The old test asked only whether the row HELD a slot, so a
          // categories row on a post with no categories still emitted a
          // flex child — invisible, but carrying the column's 0.625rem
          // gap, which is the other half of the gap above the image.
          const hasContent = row.slots.slice(0, row.cols).some(slotRenders);
          if (!hasContent) return null;
          return (
            <div key={row.id} style={row.cols > 1 ? { display: "grid", gridTemplateColumns: `repeat(${row.cols}, 1fr)`, gap: "0.5rem", alignItems: "center" } : {}}>
              {row.slots.slice(0, row.cols).map((slot, si) => slot ? (
                <div key={si}>{renderEl(slot)}</div>
              ) : <div key={si} />)}
            </div>
          );
        })}
      </div>
    </article>
  );
}

/*
 * LATEST BLOG POSTS (task 86bc0neew) — a row of the newest published posts,
 * optionally narrowed to chosen tags or categories. Which posts, and the empty
 * sentence, live in lib/builder-client/blog-latest-posts.ts; this reads the
 * data and draws BlogFeedCard, so the cards match Post Feed exactly.
 */
function BlogLatestPostsPreview({
  settings,
  liveSite = false
}: {
  settings: Record<string, string>;
  liveSite?: boolean;
}) {
  const s = resolveLatestPostsSettings(settings);
  const [posts, setPosts] = useState<BlogPostRecord[] | null>(null);
  const [categories, setCategories] = useState<BlogCategory[]>([]);
  const [cardTemplate, setCardTemplate] = useState<CardTemplate | null>(null);
  // The post page this site really has (Delray has /blog-post, not the
  // platform default) unless the module names one.
  const probedPostPageUrl = usePostPageUrl({});
  const postPageUrl = s.postSlug ? `/${s.postSlug}` : probedPostPageUrl;

  /*
   * Latest mode needs only the first `count` posts, and the server already
   * returns newest first, so it is one small read. A tag or category filter
   * is applied here in the browser, so it has to see the whole archive — a
   * post the first page missed is a post the filter could never find.
   */
  const needsArchive = !s.latest;
  const readLimit = s.count;
  useEffect(() => {
    let cancelled = false;
    const headers = getCrmProjectHeaders();
    const readPosts: Promise<BlogPostRecord[]> = needsArchive
      ? readAllPages<BlogPostRecord>(async (page, limit) => {
          const r = await fetch(`/api/blog/posts?status=published&limit=${limit}&page=${page}`, {
            credentials: "include",
            headers
          });
          if (!r.ok) throw new Error(`blog posts page ${page}: ${r.status}`);
          const body = await r.json();
          return Array.isArray(body?.posts) ? (body.posts as BlogPostRecord[]) : [];
        }, { pageSize: BLOG_FEED_PAGE_SIZE }).then((result) => result.items)
      : fetch(`/api/blog/posts?status=published&limit=${readLimit}`, { credentials: "include", headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((body) => (Array.isArray(body?.posts) ? (body.posts as BlogPostRecord[]) : []));
    Promise.all([
      readPosts.catch(() => [] as BlogPostRecord[]),
      fetch("/api/blog/categories", { credentials: "include", headers })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch("/api/blog/card-template", { credentials: "include", headers })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
    ]).then(([fetchedPosts, cd, td]) => {
      if (cancelled) return;
      setPosts(fetchedPosts);
      setCategories(Array.isArray(cd?.categories) ? (cd.categories as BlogCategory[]) : []);
      const tplData = td?.template ?? td;
      if (tplData && typeof tplData === "object") setCardTemplate(migrateTemplate(tplData));
    });
    return () => { cancelled = true; };
  }, [needsArchive, readLimit]);

  if (posts === null) {
    return liveSite ? null : <div style={{ padding: "1.5rem", textAlign: "center", color: "#888" }}>Loading posts…</div>;
  }

  const shown = selectLatestPosts(posts, s);
  const heading = s.title
    ? createElement(
        s.headingLevel,
        {
          className: "builder-blog-latest-posts-title",
          // No colour chosen leaves `color` unset, so the site theme's heading
          // colour still applies — the look every row had before this setting.
          style: { margin: "0 0 1rem", ...(s.headingColor ? { color: s.headingColor } : {}) }
        },
        s.title
      )
    : null;

  if (shown.length === 0) {
    // A visitor gets no module at all rather than a heading over empty space.
    if (liveSite) return null;
    const categoryNames = Object.fromEntries(categories.map((c) => [c.id, c.name]));
    return (
      <div className="builder-blog-latest-posts">
        {heading}
        <BuilderOnlyNote liveSite={liveSite} className="builder-blog-latest-posts-empty">
          {latestPostsEmptyReason(s, { publishedCount: posts.length, categoryNames })}
        </BuilderOnlyNote>
      </div>
    );
  }

  const tpl = cardTemplate ? migrateTemplate(cardTemplate) : DEFAULT_CARD_TEMPLATE;
  const gridStyle = {
    "--latest-posts-columns": String(s.columns),
    gap: `${s.gap}px`
  } as CSSProperties;

  return (
    <div className="builder-blog-latest-posts">
      {heading}
      <div className="builder-blog-latest-posts-grid" style={gridStyle}>
        {shown.map((post) => (
          <BlogFeedCard
            key={post.id}
            post={post}
            categories={categories}
            tpl={tpl}
            postPageUrl={postPageUrl}
            listLayout="grid"
          />
        ))}
      </div>
    </div>
  );
}

function BlogPostCreatePreview({ settings }: { settings: Record<string, string> }) {
  const accent = settings.accentColor || "#0f4f8f";
  const showFormTitle = (settings.showFormTitle ?? "true") !== "false";
  const showSlug = (settings.showSlug ?? "true") !== "false";
  const showFeaturedImage = (settings.showFeaturedImage ?? "true") !== "false";
  const showExcerpt = (settings.showExcerpt ?? "true") !== "false";
  const showCategories = (settings.showCategories ?? "true") !== "false";
  const showTags = (settings.showTags ?? "true") !== "false";
  const showRelatedPosts = (settings.showRelatedPosts ?? "true") !== "false";
  const showSeoFields = settings.showSeoFields === "true";
  // Categories, Tags and Related Posts share one collapsible container between
  // Excerpt and Body. It only exists if at least one of them is on.
  const showPostOptions = showCategories || showTags || showRelatedPosts;
  const submitLabel = settings.submitLabel || "Publish Post";
  const draftLabel = settings.draftLabel || "Save as Draft";
  const successMessage = settings.successMessage || "Post created successfully.";
  const redirectAfterCreate = settings.redirectAfterCreate || "";

  // Edit mode: ?id= in URL means we're editing an existing post
  const editId = new URLSearchParams(window.location.search).get("id") ?? "";
  const isEditMode = Boolean(editId);
  const formTitle = isEditMode
    ? "Edit Post"
    : (settings.formTitle || "Create New Post");
  // Author: hidden on the CREATE form only when the module says so. Editing
  // always shows it — the byline is a fact about the post on screen, and
  // there is no "logged-in user" fallback to hide behind (the store writes
  // whatever the form sends, and nothing else).
  const showAuthorField = isEditMode || (settings.showAuthorField ?? "true") !== "false";
  // Where the public post page lives, for the thumbnail link (86bbvtzt1).
  const viewBaseUrl = usePostPageUrl(settings);

  const [values, setValues] = useState<Record<string, string>>({});
  // The post date, as the picker holds it (a local day) and as the store
  // had it when the post loaded — the two are compared at save time so an
  // untouched day never rewrites the stored time of day.
  const [postDate, setPostDate] = useState("");
  const [loadedPublishedAt, setLoadedPublishedAt] = useState<string | null>(null);
  // What is SAVED (slug + status), which is what the thumbnail links to —
  // never the slug being typed, which is not an address until it is saved.
  const [savedPost, setSavedPost] = useState<{ slug: string; status: string } | null>(null);
  const [loadingPost, setLoadingPost] = useState(isEditMode);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // The post's updatedAt as of the copy on screen. Sent with every save so the
  // server can refuse to write over somebody else's change; refreshed from each
  // save's response, or the editor's own second save would collide with its first.
  const loadedUpdatedAtRef = useRef("");
  // Set when the server refused a stale save; offers Reload / Overwrite.
  // Explicit colours so a client theme's button styling cannot blank these out.
  const conflictButtonStyle: CSSProperties = {
    border: "1px solid #991b1b",
    borderRadius: 6,
    padding: "0.35rem 0.9rem",
    fontWeight: 600,
    cursor: "pointer"
  };
  const [saveConflict, setSaveConflict] = useState<"published" | "draft" | null>(null);

  // ── Categories / Tags / Related Posts ────────────────────────────────────
  // Collapsed by default: the three of them together are longer than the rest
  // of the form, and most saves do not touch them.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [relatedIds, setRelatedIds] = useState<string[]>([]);
  // Whether this post's stored relations have actually been READ. Saving is
  // guarded on it: a PUT built from an empty list we never loaded would wipe
  // every relation the post has, and report success doing it.
  const [relationsLoaded, setRelationsLoaded] = useState(!isEditMode);
  const [postChoices, setPostChoices] = useState<{ id: string; title: string; status: string }[]>([]);
  const [choicesState, setChoicesState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerFilter, setPickerFilter] = useState("");
  const [categoryChoices, setCategoryChoices] = useState<{ id: string; slug: string; name: string }[]>([]);
  // Same guard as relations, for the same reason: the form holds category
  // SLUGS and the API takes ids, so without the list the field cannot be
  // translated — and sending [] would clear the post's categories.
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [loadedCategoryIds, setLoadedCategoryIds] = useState<string[] | null>(isEditMode ? null : []);

  useEffect(() => {
    if (!editId) return;
    fetch(`/api/blog/posts/${encodeURIComponent(editId)}`, {
      credentials: "include",
      headers: getCrmProjectHeaders()
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const p = d?.data ?? d?.post ?? null;
        if (p && typeof p === "object") {
          const post = p as Record<string, unknown>;
          setValues({
            title: String(post.title ?? ""),
            slug: String(post.slug ?? ""),
            author: String(post.author ?? ""),
            featuredImageUrl: String(post.featuredImageUrl ?? post.featured_image_url ?? ""),
            excerpt: String(post.excerpt ?? ""),
            body: String(post.body ?? ""),
            tags: Array.isArray(post.tags) ? (post.tags as string[]).join(", ") : String(post.tags ?? ""),
            seoTitle: String(post.seoTitle ?? post.seo_title ?? ""),
            seoDescription: String(post.seoDescription ?? post.seo_description ?? ""),
          });
          loadedUpdatedAtRef.current = String(post.updatedAt ?? post.updated_at ?? "");
          setSaveConflict(null);
          const storedPublishedAt = String(post.publishedAt ?? post.published_at ?? "") || null;
          setLoadedPublishedAt(storedPublishedAt);
          setPostDate(publishedAtToDateInput(storedPublishedAt));
          setSavedPost({ slug: String(post.slug ?? ""), status: String(post.status ?? "draft") });
          // Held as ids until the category list arrives — the field shows
          // slugs, so it cannot be filled in until both are here.
          const catIds = post.categoryIds ?? post.category_ids;
          setLoadedCategoryIds(Array.isArray(catIds) ? catIds.map(String) : []);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingPost(false));
  }, [editId]);

  // This post's existing relations. One request, on mount, so the collapsed
  // header can say how many there are without opening anything.
  useEffect(() => {
    if (!editId || !showRelatedPosts) return;
    let cancelled = false;
    fetch(`/api/blog/relations?postId=${encodeURIComponent(editId)}`, {
      credentials: "include",
      headers: getCrmProjectHeaders()
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("relations"))))
      .then((d) => {
        if (cancelled) return;
        const ids = Array.isArray(d?.relatedIds) ? d.relatedIds : Array.isArray(d?.data) ? d.data : [];
        setRelatedIds(ids.map(String).filter(Boolean));
        setRelationsLoaded(true);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [editId, showRelatedPosts]);

  // The project's categories, so the slugs typed in the field can be turned
  // into the ids the API stores (and back again on load).
  useEffect(() => {
    if (!showCategories) return;
    let cancelled = false;
    fetch("/api/blog/categories", { credentials: "include", headers: getCrmProjectHeaders() })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("categories"))))
      .then((d) => {
        if (cancelled) return;
        const list = Array.isArray(d?.categories) ? d.categories : Array.isArray(d?.data) ? d.data : [];
        setCategoryChoices(
          (list as Record<string, unknown>[]).map((c) => ({
            id: String(c.id ?? ""),
            slug: String(c.slug ?? ""),
            name: String(c.name ?? "")
          })).filter((c) => c.id)
        );
        setCategoriesLoaded(true);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [showCategories]);

  // Once both halves are in, fill the Categories field with the post's slugs.
  useEffect(() => {
    if (!categoriesLoaded || loadedCategoryIds === null) return;
    const bySlug = loadedCategoryIds
      .map((id) => categoryChoices.find((c) => c.id === id)?.slug || "")
      .filter(Boolean);
    setValues((prev) => (prev.categoryIds === undefined ? { ...prev, categoryIds: bySlug.join(", ") } : prev));
  }, [categoriesLoaded, loadedCategoryIds, categoryChoices]);

  /** Every post that could be related — the whole project's list, minus this one. */
  const loadPostChoices = useCallback(() => {
    if (choicesState === "loading" || choicesState === "ready") return;
    setChoicesState("loading");
    fetch("/api/blog/posts?limit=500", { credentials: "include", headers: getCrmProjectHeaders() })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("posts"))))
      .then((d) => {
        const list = Array.isArray(d?.posts) ? d.posts : Array.isArray(d?.data) ? d.data : [];
        setPostChoices(
          (list as Record<string, unknown>[])
            .map((post) => ({
              id: String(post.id ?? ""),
              title: String(post.title ?? "") || "(untitled)",
              status: String(post.status ?? "")
            }))
            .filter((post) => post.id && post.id !== editId)
        );
        setChoicesState("ready");
      })
      .catch(() => setChoicesState("error"));
  }, [choicesState, editId]);

  function setField(key: string, value: string) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  function toggleRelated(id: string) {
    setRelatedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  /** The slugs typed into the Categories field, in order, without blanks. */
  const typedCategorySlugs = (values.categoryIds || "")
    .split(",")
    .map((slug) => slug.trim())
    .filter(Boolean);

  function matchCategory(slug: string) {
    const needle = slug.toLowerCase();
    return categoryChoices.find(
      (c) => c.slug.toLowerCase() === needle || c.name.toLowerCase() === needle
    );
  }

  // Slugs that match no category in this project. They are dropped on save --
  // the API stores ids -- so the form has to say so rather than appear to have
  // saved them.
  const unknownCategorySlugs = categoriesLoaded
    ? typedCategorySlugs.filter((slug) => !matchCategory(slug))
    : [];

  async function submitPost(status: "published" | "draft", overwrite = false) {
    if (!values.title?.trim()) {
      setErrorMsg("Title is required.");
      return;
    }
    // An edit never goes out without the date it loaded: the server would refuse it.
    if (isEditMode && !overwrite && !loadedUpdatedAtRef.current) {
      setErrorMsg("This post's last-saved date did not load, so it cannot be saved safely. Reload the page and try again.");
      return;
    }
    setErrorMsg("");
    setStatusMsg("");
    setSaveConflict(null);
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        ...values,
        status,
        ...(isEditMode && loadedUpdatedAtRef.current ? { expectedUpdatedAt: loadedUpdatedAtRef.current } : {}),
        ...(isEditMode && overwrite ? { overwrite: true } : {}),
        tags: values.tags
          ? values.tags.split(",").map((t) => t.trim()).filter(Boolean)
          : []
      };
      // The field holds slugs; the API takes category ids. Without the list
      // loaded there is no translation, and sending [] would clear the post's
      // categories -- so the key is left out entirely and they are untouched.
      if (showCategories && categoriesLoaded) {
        payload.categoryIds = typedCategorySlugs
          .map((slug) => matchCategory(slug)?.id)
          .filter((id): id is string => Boolean(id));
      } else {
        delete payload.categoryIds;
      }
      // Only when the day actually changed (or was cleared): an untouched
      // field leaves the stored stamp alone, blank on a new draft lets the
      // store stamp the moment of publishing.
      const publishedAt = dateInputToPublishedAt(postDate, loadedPublishedAt);
      if (publishedAt !== undefined) payload.publishedAt = publishedAt;
      const url = isEditMode ? `/api/blog/posts/${encodeURIComponent(editId)}` : "/api/blog/posts";
      const method = isEditMode ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getCrmProjectHeaders() },
        body: JSON.stringify(payload)
      });
      const data = (await res.json()) as { error?: { message?: string; code?: string } | string };
      if (!res.ok) {
        if (typeof data.error === "object" && data.error?.code === "STALE_EDITOR") setSaveConflict(status);
        const errMsg =
          typeof data.error === "string"
            ? data.error
            : (data.error as { message?: string } | undefined)?.message || (isEditMode ? "Failed to update post." : "Failed to create post.");
        throw new Error(errMsg);
      }
      // A new post has no id until the server hands one back, which is why the
      // relations are written after the post rather than with it.
      const savedRecord = ((data as Record<string, unknown>)?.data
        ?? (data as Record<string, unknown>)?.post) as Record<string, unknown> | undefined;
      const savedPostId = isEditMode ? editId : String(savedRecord?.id ?? "");
      if (isEditMode && savedRecord) {
        // The stored stamp and address may differ from what was sent (the
        // store fills a date in at publish time and normalises the slug), so
        // the link and the next save's comparison follow the RESPONSE.
        loadedUpdatedAtRef.current = String(savedRecord.updatedAt ?? savedRecord.updated_at ?? "") || loadedUpdatedAtRef.current;
        const storedNow = String(savedRecord.publishedAt ?? savedRecord.published_at ?? "") || null;
        setLoadedPublishedAt(storedNow);
        setPostDate(publishedAtToDateInput(storedNow));
        setSavedPost({ slug: String(savedRecord.slug ?? ""), status: String(savedRecord.status ?? status) });
      }

      let relationsMsg = "";
      if (showRelatedPosts && savedPostId && relationsLoaded) {
        const relRes = await fetch("/api/blog/relations", {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json", ...getCrmProjectHeaders() },
          body: JSON.stringify({ postId: savedPostId, relatedIds })
        });
        if (!relRes.ok) {
          // The post itself IS saved. Saying "saved" flat would be a lie about
          // the half that failed, so both halves are reported.
          setStatusMsg("");
          setErrorMsg("The post was saved, but the related posts were not. Try saving again.");
          setSubmitting(false);
          return;
        }
        // Read the relations back rather than trusting the response -- the
        // point of the control is what is STORED.
        const readBack = await fetch(`/api/blog/relations?postId=${encodeURIComponent(savedPostId)}`, {
          credentials: "include",
          headers: getCrmProjectHeaders()
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        const storedIds = Array.isArray(readBack?.relatedIds)
          ? readBack.relatedIds
          : Array.isArray(readBack?.data) ? readBack.data : null;
        if (storedIds) {
          setRelatedIds(storedIds.map(String).filter(Boolean));
          relationsMsg = ` ${storedIds.length} related post${storedIds.length === 1 ? "" : "s"} saved.`;
        }
      }

      setStatusMsg((isEditMode ? "Post updated successfully." : successMessage) + relationsMsg);
      if (!isEditMode) {
        setValues({});
        setPostDate("");
        setRelatedIds([]);
        setPickerOpen(false);
        setPickerFilter("");
      }
      if (redirectAfterCreate) {
        setTimeout(() => { window.location.href = redirectAfterCreate; }, 1500);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loadingPost) {
    return <div style={{ padding: "2rem", textAlign: "center", color: "#888" }}>Loading post…</div>;
  }

  const inputStyle: CSSProperties = {
    width: "100%",
    padding: "0.5rem 0.75rem",
    border: "1px solid #d1d5db",
    borderRadius: 6,
    fontSize: "0.875rem",
    boxSizing: "border-box"
  };
  const labelStyle: CSSProperties = {
    display: "block",
    marginBottom: "0.25rem",
    fontSize: "0.8rem",
    fontWeight: 600,
    color: "#374151"
  };
  const fieldStyle: CSSProperties = { marginBottom: "1rem" };

  // ── The collapsible container's header ───────────────────────────────────
  const optionsTitle = [
    showCategories ? "Categories" : "",
    showTags ? "Tags" : "",
    showRelatedPosts ? "Related Posts" : ""
  ].filter(Boolean).join(" · ");

  const typedTags = (values.tags || "").split(",").map((t) => t.trim()).filter(Boolean);
  const optionsCounts = [
    showCategories ? `${typedCategorySlugs.length} categor${typedCategorySlugs.length === 1 ? "y" : "ies"}` : "",
    showTags ? `${typedTags.length} tag${typedTags.length === 1 ? "" : "s"}` : "",
    showRelatedPosts ? `${relatedIds.length} related` : ""
  ].filter(Boolean);
  const nothingSet =
    (!showCategories || typedCategorySlugs.length === 0) &&
    (!showTags || typedTags.length === 0) &&
    (!showRelatedPosts || relatedIds.length === 0);
  const optionsSummary = nothingSet ? "none set" : optionsCounts.join(" · ");

  /** A related post's title, falling back to its id until the list arrives. */
  function relatedTitleFor(id: string): string {
    return postChoices.find((post) => post.id === id)?.title || id;
  }

  const pickerNeedle = pickerFilter.trim().toLowerCase();
  const visiblePostChoices = pickerNeedle
    ? postChoices.filter((post) => post.title.toLowerCase().includes(pickerNeedle))
    : postChoices;

  return (
    <div
      className="builder-blog-post-create-form"
      style={{
        width: "100%",
        boxSizing: "border-box",
        padding: "1.5rem",
        background: "#fff",
        borderRadius: 8,
        border: "1px solid #e5e7eb"
      }}
    >
      {showFormTitle ? <h2 style={{ margin: "0 0 1.5rem", color: "#111827" }}>{formTitle}</h2> : null}

      {statusMsg ? (
        <div
          style={{
            marginBottom: "1rem",
            padding: "0.75rem 1rem",
            background: "#f0fdf4",
            border: "1px solid #86efac",
            borderRadius: 6,
            color: "#166534"
          }}
        >
          {statusMsg}
        </div>
      ) : null}
      {errorMsg ? (
        <div
          style={{
            marginBottom: "1rem",
            padding: "0.75rem 1rem",
            background: "#fef2f2",
            border: "1px solid #fca5a5",
            borderRadius: 6,
            color: "#991b1b"
          }}
        >
          {errorMsg}
          {saveConflict ? (
            <div style={{ marginTop: "0.5rem", display: "flex", gap: "0.5rem" }}>
              <button
                type="button"
                style={{ ...conflictButtonStyle, background: "#991b1b", color: "#ffffff" }}
                onClick={() => window.location.reload()}
              >
                Reload
              </button>
              <button
                type="button"
                disabled={submitting}
                style={{ ...conflictButtonStyle, background: "#ffffff", color: "#991b1b" }}
                onClick={() => void submitPost(saveConflict, true)}
              >
                Overwrite
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div style={{ display: "flex", gap: "1.5rem", alignItems: "flex-start", marginBottom: "0.25rem" }}>
        <div style={{ flex: 2, minWidth: 0 }}>
          <div style={fieldStyle}>
            <label style={labelStyle}>Title *</label>
            <input
              style={inputStyle}
              type="text"
              value={values.title || ""}
              onChange={(e) => setField("title", e.target.value)}
              placeholder="Post title"
            />
          </div>

          {showSlug ? (
            <div style={fieldStyle}>
              <label style={labelStyle}>Slug</label>
              <input
                style={inputStyle}
                type="text"
                value={values.slug || ""}
                onChange={(e) => setField("slug", e.target.value)}
                placeholder="post-slug (auto-generated if blank)"
              />
            </div>
          ) : null}

          <div style={{ ...fieldStyle, display: "flex", gap: "1rem", flexWrap: "wrap" }}>
            {showAuthorField ? (
              <div style={{ flex: "1 1 12rem", minWidth: 0 }}>
                <label style={labelStyle}>Author</label>
                <input
                  style={inputStyle}
                  type="text"
                  value={values.author || ""}
                  onChange={(e) => setField("author", e.target.value)}
                  placeholder="Author name"
                />
              </div>
            ) : null}
            <div style={{ flex: "0 1 12rem", minWidth: 0 }}>
              <label style={labelStyle}>Post Date</label>
              <input
                style={inputStyle}
                type="date"
                value={postDate}
                onChange={(e) => setPostDate(e.target.value)}
                aria-describedby="blog-post-date-hint"
              />
              {!postDate ? (
                <span id="blog-post-date-hint" style={{ display: "block", marginTop: 4, fontSize: "0.75rem", color: "#6b7280" }}>
                  Blank: stamped the moment the post is published.
                </span>
              ) : null}
            </div>
          </div>

          {showFeaturedImage ? (
            <div style={fieldStyle}>
              <label style={labelStyle}>Featured Image</label>
              <BuilderImagePickerField
                value={values.featuredImageUrl || ""}
                onChange={(url) => setField("featuredImageUrl", url)}
                placeholder="https://…"
              />
            </div>
          ) : null}
        </div>

        {showFeaturedImage ? (
          <div style={{ flex: 1, minWidth: 0, paddingTop: "1.6rem" }}>
            {values.featuredImageUrl ? (
              (() => {
                const image = (
                  <img
                    alt="Featured image preview"
                    src={values.featuredImageUrl}
                    style={{
                      width: "100%",
                      aspectRatio: "16 / 9",
                      objectFit: "cover",
                      borderRadius: 6,
                      border: "1px solid #e5e7eb",
                      display: "block"
                    }}
                  />
                );
                // The thumbnail opens the post as a reader sees it — live if
                // published, otherwise the same page as a signed-in preview.
                // No link until the post has been saved: it has no address.
                const link = blogPostViewLink(viewBaseUrl, savedPost);
                if (!link) return image;
                return (
                  <a
                    className="builder-blog-post-create-thumb-link"
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={link.title}
                    style={{ display: "block", textDecoration: "none" }}
                  >
                    {image}
                    <span style={{ display: "block", marginTop: 6, fontSize: "0.78rem", fontWeight: 600, color: accent, textAlign: "center" }}>
                      {link.label} ↗
                    </span>
                  </a>
                );
              })()
            ) : (
              <div style={{
                width: "100%",
                aspectRatio: "16 / 9",
                background: "#f3f4f6",
                borderRadius: 6,
                border: "1px dashed #d1d5db",
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}>
                <span style={{ fontSize: 11, color: "#9ca3af" }}>No image</span>
              </div>
            )}
          </div>
        ) : null}
      </div>

      {showExcerpt ? (
        <div style={fieldStyle}>
          <label style={labelStyle}>Excerpt</label>
          <textarea
            style={{ ...inputStyle, resize: "vertical", minHeight: 60 }}
            value={values.excerpt || ""}
            onChange={(e) => setField("excerpt", e.target.value)}
            placeholder="Short summary of the post"
          />
        </div>
      ) : null}

      {/* Categories, Tags and Related Posts — one collapsible container,
          collapsed by default, sitting between Excerpt and Body. The three of
          them are what a post is FILED under, as opposed to what it says. */}
      {showPostOptions ? (
        <div
          className="builder-blog-post-options"
          style={{
            border: "1px solid #e5e7eb",
            borderRadius: 6,
            background: "#f9fafb",
            marginBottom: "1rem"
          }}
        >
          <button
            type="button"
            aria-expanded={optionsOpen}
            onClick={() => {
              const next = !optionsOpen;
              setOptionsOpen(next);
              if (next && showRelatedPosts) loadPostChoices();
            }}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              padding: "0.625rem 0.875rem",
              background: "transparent",
              border: "none",
              cursor: "pointer",
              textAlign: "left",
              font: "inherit",
              boxSizing: "border-box"
            }}
          >
            <span
              aria-hidden="true"
              style={{
                display: "inline-block",
                fontSize: "0.6rem",
                color: "#6b7280",
                transform: optionsOpen ? "rotate(90deg)" : "none",
                transition: "transform 120ms ease"
              }}
            >
              ▶
            </span>
            <span style={{ fontSize: "0.8rem", fontWeight: 600, color: "#374151" }}>
              {optionsTitle}
            </span>
            {/* A collapsed container must not be a hiding place: the header
                says what is set inside it without being opened. */}
            <span style={{ marginLeft: "auto", fontSize: "0.75rem", color: "#6b7280" }}>
              {optionsSummary}
            </span>
          </button>

          {optionsOpen ? (
            <div style={{ padding: "0 0.875rem 0.875rem" }}>
              {showCategories ? (
                <div style={fieldStyle}>
                  <label style={labelStyle}>Categories (Slugs, Comma-separated)</label>
                  <input
                    style={inputStyle}
                    type="text"
                    value={values.categoryIds || ""}
                    onChange={(e) => setField("categoryIds", e.target.value)}
                    placeholder="news, announcements"
                  />
                  {unknownCategorySlugs.length > 0 ? (
                    <p style={{ margin: "0.25rem 0 0", fontSize: "0.75rem", color: "#b45309" }}>
                      No category in this project matches {unknownCategorySlugs.join(", ")} — those will not be saved.
                    </p>
                  ) : null}
                </div>
              ) : null}

              {showTags ? (
                <div style={fieldStyle}>
                  <label style={labelStyle}>Tags (Comma-separated)</label>
                  <input
                    style={inputStyle}
                    type="text"
                    value={values.tags || ""}
                    onChange={(e) => setField("tags", e.target.value)}
                    placeholder="react, tutorial, design"
                  />
                </div>
              ) : null}

              {showRelatedPosts ? (
                <div style={{ ...fieldStyle, marginBottom: 0 }}>
                  <label style={labelStyle}>
                    Related Posts
                    <span style={{ fontWeight: 400, color: "#6b7280" }}>
                      {" "}— what the “You Might Also Like” list shows
                    </span>
                  </label>

                  {relatedIds.length > 0 ? (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem", marginBottom: "0.5rem" }}>
                      {relatedIds.map((id) => (
                        <span
                          key={id}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.375rem",
                            padding: "0.15rem 0.5rem",
                            background: "#fff",
                            border: "1px solid #d1d5db",
                            borderRadius: 999,
                            fontSize: "0.75rem",
                            color: "#374151"
                          }}
                        >
                          {relatedTitleFor(id)}
                          <button
                            type="button"
                            aria-label={`Remove ${relatedTitleFor(id)}`}
                            onClick={() => toggleRelated(id)}
                            style={{
                              border: "none",
                              background: "transparent",
                              cursor: "pointer",
                              color: "#9ca3af",
                              padding: 0,
                              fontSize: "0.85rem",
                              lineHeight: 1
                            }}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: "0 0 0.5rem", fontSize: "0.75rem", color: "#6b7280" }}>
                      Nothing related yet. Relations are mutual — each post you check will show this one too.
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const next = !pickerOpen;
                      setPickerOpen(next);
                      if (next) loadPostChoices();
                    }}
                    style={{
                      padding: "0.35rem 0.75rem",
                      border: `1px solid ${accent}`,
                      borderRadius: 6,
                      background: "#fff",
                      color: accent,
                      fontSize: "0.8rem",
                      fontWeight: 600,
                      cursor: "pointer"
                    }}
                  >
                    {pickerOpen ? "Done choosing" : "Choose related posts…"}
                  </button>

                  {pickerOpen ? (
                    <div
                      style={{
                        marginTop: "0.5rem",
                        border: "1px solid #d1d5db",
                        borderRadius: 6,
                        background: "#fff"
                      }}
                    >
                      <div style={{ padding: "0.5rem", borderBottom: "1px solid #e5e7eb" }}>
                        <input
                          style={inputStyle}
                          type="search"
                          value={pickerFilter}
                          onChange={(e) => setPickerFilter(e.target.value)}
                          placeholder="Filter by title…"
                        />
                      </div>
                      <div style={{ maxHeight: 260, overflowY: "auto", padding: "0.25rem 0" }}>
                        {choicesState === "loading" ? (
                          <p style={{ margin: 0, padding: "0.75rem", fontSize: "0.8rem", color: "#6b7280" }}>
                            Loading posts…
                          </p>
                        ) : choicesState === "error" ? (
                          <p style={{ margin: 0, padding: "0.75rem", fontSize: "0.8rem", color: "#991b1b" }}>
                            The list of posts could not be loaded, so nothing can be chosen right now.
                          </p>
                        ) : visiblePostChoices.length === 0 ? (
                          <p style={{ margin: 0, padding: "0.75rem", fontSize: "0.8rem", color: "#6b7280" }}>
                            {postChoices.length === 0
                              ? "There are no other posts to relate this one to yet."
                              : "No post matches that filter."}
                          </p>
                        ) : (
                          visiblePostChoices.map((post) => (
                            <label
                              key={post.id}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "0.5rem",
                                padding: "0.3rem 0.75rem",
                                fontSize: "0.8rem",
                                color: "#374151",
                                cursor: "pointer"
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={relatedIds.includes(post.id)}
                                onChange={() => toggleRelated(post.id)}
                                // The site stylesheet gives form inputs
                                // width:100%, which a checkbox obeys: the box
                                // stretched to 1166px and squeezed the title
                                // to a one-character column at the far right.
                                style={{ width: "auto", flex: "0 0 auto", margin: 0 }}
                              />
                              <span style={{ flex: 1, minWidth: 0 }}>{post.title}</span>
                              {post.status && post.status !== "published" ? (
                                <span style={{ fontSize: "0.7rem", color: "#9ca3af", textTransform: "uppercase" }}>
                                  {post.status}
                                </span>
                              ) : null}
                            </label>
                          ))
                        )}
                      </div>
                    </div>
                  ) : null}

                  {!relationsLoaded ? (
                    <p style={{ margin: "0.5rem 0 0", fontSize: "0.75rem", color: "#b45309" }}>
                      This post’s existing related posts could not be read, so saving will leave them exactly as they are.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div style={fieldStyle}>
        <label style={labelStyle}>Body</label>
        <BuilderRichTextEditor
          value={values.body || ""}
          onChange={(html) => setField("body", html)}
          placeholder="Post content…"
        />
      </div>

      {showSeoFields ? (
        <>
          <div style={fieldStyle}>
            <label style={labelStyle}>SEO Title</label>
            <input
              style={inputStyle}
              type="text"
              value={values.seoTitle || ""}
              onChange={(e) => setField("seoTitle", e.target.value)}
              placeholder="SEO title"
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>SEO Description</label>
            <textarea
              style={{ ...inputStyle, resize: "vertical", minHeight: 60 }}
              value={values.seoDescription || ""}
              onChange={(e) => setField("seoDescription", e.target.value)}
              placeholder="Meta description (≤ 160 chars)"
            />
          </div>
        </>
      ) : null}

      <div style={{ display: "flex", gap: "0.75rem", marginTop: "0.5rem" }}>
        <button
          disabled={submitting}
          onClick={() => submitPost("draft")}
          style={{
            padding: "0.5rem 1.25rem",
            border: `2px solid ${accent}`,
            borderRadius: 6,
            background: "#fff",
            color: accent,
            fontWeight: 600,
            cursor: "pointer"
          }}
          type="button"
        >
          {draftLabel}
        </button>
        <button
          disabled={submitting}
          onClick={() => submitPost("published")}
          style={{
            padding: "0.5rem 1.25rem",
            border: "none",
            borderRadius: 6,
            background: accent,
            color: "#fff",
            fontWeight: 600,
            cursor: "pointer"
          }}
          type="button"
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );
}

function blogPostFeaturedImageUrl(post: Record<string, unknown>): string {
  return String(
    post.featured_image_url ||
    post.featuredImageUrl ||
    post.featured_image ||
    ""
  ).trim();
}

function blogManagerEditBaseUrl(settings: Record<string, string>): string {
  const fromSettings = String(settings.editPageUrl || "").trim();
  if (fromSettings) return fromSettings;
  if (typeof window === "undefined") return "";
  const pathname = window.location.pathname || "/";
  const params = new URLSearchParams(window.location.search);
  params.delete("id");
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

function buildBlogPostEditHref(baseUrl: string, postId: string): string {
  if (!baseUrl) return "";
  return `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}id=${encodeURIComponent(postId)}`;
}

function blogManagerViewBaseUrl(settings: Record<string, string>, fallback = defaultBlogPostViewPath()): string {
  const fromSettings = String(settings.viewPageUrl || "").trim();
  if (fromSettings) return fromSettings;
  const postPageUrl = String(settings.postPageUrl || "").trim();
  if (postPageUrl) return postPageUrl;
  return fallback;
}

type BlogImportCandidate = {
  pageId: string;
  slug: string;
  pageName: string;
  title: string;
  titleFound: boolean;
  publishedAt: string | null;
  dateFound: boolean;
  author: string;
  authorFound: boolean;
  tags: string[];
  tagsFound: boolean;
  excerpt: string;
  featuredImageUrl: string;
  wordCount: number;
  looksLikePost: boolean;
  alreadyImported: boolean;
  maybeDuplicateOf: string;
};

type BlogImportResult = {
  pageId: string;
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  title?: string;
  slug?: string;
};

function blogImportDateLabel(candidate: BlogImportCandidate): string {
  if (!candidate.dateFound || !candidate.publishedAt) return "no date in source";
  return new Date(candidate.publishedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/**
 * Recover discarded Builder pages as draft blog posts. A picker, not a
 * button: every candidate is shown with what would be created, nothing is
 * written until the operator has seen the preview and confirmed, and
 * everything lands as a draft (docs/BLOG_BULK_IMPORT_HANDOFF.md).
 */
function BlogImportPanel({ onImported, onClose }: { onImported: () => void; onClose: () => void }) {
  const [candidates, setCandidates] = useState<BlogImportCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [defaultAuthor, setDefaultAuthor] = useState("");
  const [batchSize, setBatchSize] = useState(10);
  const [step, setStep] = useState<"pick" | "preview" | "running" | "done">("pick");
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState<BlogImportResult[]>([]);

  useEffect(() => {
    fetch("/api/blog/import/candidates", { credentials: "include", headers: getCrmProjectHeaders() })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`The server answered ${r.status}`))))
      .then((d) => {
        setCandidates(Array.isArray(d?.data?.candidates) ? d.data.candidates : []);
        setDefaultAuthor(String(d?.data?.defaultAuthorSuggestion || ""));
        setBatchSize(Number(d?.data?.batchSize) || 10);
      })
      .catch((err: Error) => setLoadError(err.message || "Could not load the candidate list"))
      .finally(() => setLoading(false));
  }, []);

  const probable = candidates.filter((c) => c.looksLikePost);
  const improbable = candidates.filter((c) => !c.looksLikePost);
  const chosen = candidates.filter((c) => selected.has(c.pageId));

  function toggle(pageId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(pageId)) next.delete(pageId); else next.add(pageId);
      return next;
    });
  }

  function selectAllProbable() {
    setSelected(new Set(probable.filter((c) => !c.alreadyImported).map((c) => c.pageId)));
  }

  async function runImport() {
    setStep("running");
    setProgress(0);
    const all: BlogImportResult[] = [];
    const ids = chosen.map((c) => c.pageId);
    // One small batch per request; a single long request gets cut off
    // server-side, so the client is the loop.
    for (let i = 0; i < ids.length; i += batchSize) {
      try {
        const res = await fetch("/api/blog/import", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", ...getCrmProjectHeaders() },
          body: JSON.stringify({ pageIds: ids.slice(i, i + batchSize), defaultAuthor }),
        });
        const data = res.ok ? await res.json() : null;
        const batch: BlogImportResult[] = Array.isArray(data?.data?.results) ? data.data.results : [];
        if (!res.ok || !batch.length) {
          for (const pageId of ids.slice(i, i + batchSize)) {
            all.push({ pageId, ok: false, reason: `The server answered ${res.status}` });
          }
        } else {
          all.push(...batch);
        }
      } catch {
        for (const pageId of ids.slice(i, i + batchSize)) {
          all.push({ pageId, ok: false, reason: "The request failed" });
        }
      }
      setProgress(Math.min(ids.length, i + batchSize));
      setResults([...all]);
    }
    setResults(all);
    setStep("done");
    onImported();
  }

  const titleFor = new Map(candidates.map((c) => [c.pageId, c.title || c.pageName || c.slug]));

  function renderCandidateRow(candidate: BlogImportCandidate) {
    const flags: string[] = [];
    if (candidate.alreadyImported) flags.push("already imported");
    if (candidate.maybeDuplicateOf) flags.push(`may duplicate the existing post “${candidate.maybeDuplicateOf}”`);
    if (!candidate.titleFound) flags.push("no headline in source — using the page name");
    if (!candidate.dateFound) flags.push("no date in source");
    if (!candidate.authorFound) flags.push("no author in source");
    return (
      <label key={candidate.pageId} className={`builder-blog-import-row${candidate.alreadyImported ? " builder-blog-import-row--disabled" : ""}`}>
        <input
          type="checkbox"
          checked={selected.has(candidate.pageId)}
          disabled={candidate.alreadyImported}
          onChange={() => toggle(candidate.pageId)}
        />
        <span className="builder-blog-import-row-body">
          <span className="builder-blog-import-row-title">{candidate.title || candidate.pageName || candidate.slug}</span>
          <span className="builder-blog-import-row-meta">
            {blogImportDateLabel(candidate)}
            {" · "}{candidate.authorFound ? candidate.author : "no author in source"}
            {" · "}{candidate.wordCount} words
          </span>
          <span className="builder-blog-import-row-meta">
            Tags: {candidate.tagsFound ? candidate.tags.join(", ") : "no tags in source"}
          </span>
          {candidate.excerpt ? <span className="builder-blog-import-row-excerpt">{candidate.excerpt}</span> : null}
          {flags.length ? <span className="builder-blog-import-row-flags">{flags.join(" · ")}</span> : null}
        </span>
      </label>
    );
  }

  if (loading) {
    return <div className="builder-blog-import-panel"><div className="builder-blog-post-manager-stub">Looking for discarded pages…</div></div>;
  }
  if (loadError) {
    return (
      <div className="builder-blog-import-panel">
        <div className="builder-blog-post-manager-stub">Could not load the candidate list: {loadError}</div>
        <div className="builder-blog-import-actions">
          <button type="button" className="builder-blog-import-btn" onClick={onClose}>Close</button>
        </div>
      </div>
    );
  }
  if (!candidates.length) {
    return (
      <div className="builder-blog-import-panel">
        <div className="builder-blog-post-manager-stub">No discarded pages were found for this site.</div>
        <div className="builder-blog-import-actions">
          <button type="button" className="builder-blog-import-btn" onClick={onClose}>Close</button>
        </div>
      </div>
    );
  }

  if (step === "preview" || step === "running" || step === "done") {
    return (
      <div className="builder-blog-import-panel">
        {step === "preview" ? (
          <>
            <div className="builder-blog-import-note">
              Nothing has been written yet. These {chosen.length} posts would be created, each as a <strong>draft</strong>:
            </div>
            <div className="builder-blog-import-preview-list">
              {chosen.map((candidate) => (
                <div key={candidate.pageId} className="builder-blog-import-preview-item">
                  <div className="builder-blog-import-row-title">{candidate.title || candidate.pageName || candidate.slug}</div>
                  <div className="builder-blog-import-row-meta">
                    Address: {candidate.slug || "(blank)"}
                    {" · "}Author: {candidate.authorFound ? candidate.author : (defaultAuthor || "(blank)")}
                    {" · "}Date: {candidate.dateFound && candidate.publishedAt ? blogImportDateLabel(candidate) : "(blank — no date in source)"}
                    {" · "}{candidate.wordCount} words
                    {" · "}Featured image: {candidate.featuredImageUrl ? "yes" : "none found"}
                  </div>
                  <div className="builder-blog-import-row-meta">
                    Tags: {candidate.tagsFound ? candidate.tags.join(", ") : "(none — no tags in source)"}
                  </div>
                  {candidate.excerpt ? <div className="builder-blog-import-row-excerpt">{candidate.excerpt}</div> : null}
                </div>
              ))}
            </div>
            <div className="builder-blog-import-actions">
              <button type="button" className="builder-blog-import-btn" onClick={() => setStep("pick")}>Back</button>
              <button type="button" className="builder-blog-import-btn builder-blog-import-btn--primary" onClick={runImport}>
                Import {chosen.length} {chosen.length === 1 ? "post" : "posts"} as drafts
              </button>
            </div>
          </>
        ) : null}
        {step === "running" ? (
          <div className="builder-blog-import-note">Importing… {progress} of {chosen.length} processed.</div>
        ) : null}
        {step === "done" ? (
          <>
            <div className="builder-blog-import-note">
              Done: {results.filter((r) => r.ok).length} created as drafts,{" "}
              {results.filter((r) => r.skipped).length} skipped,{" "}
              {results.filter((r) => !r.ok && !r.skipped).length} failed.
            </div>
            <div className="builder-blog-import-preview-list">
              {results.map((r) => (
                <div key={r.pageId} className="builder-blog-import-preview-item">
                  <div className="builder-blog-import-row-meta">
                    {r.ok ? "✓ " : "✗ "}
                    {r.title || titleFor.get(r.pageId) || r.pageId}
                    {r.reason ? ` — ${r.reason}` : ""}
                  </div>
                </div>
              ))}
            </div>
            <div className="builder-blog-import-actions">
              <button type="button" className="builder-blog-import-btn" onClick={onClose}>Close</button>
            </div>
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div className="builder-blog-import-panel">
      <div className="builder-blog-import-note">
        These are discarded pages recovered from this site’s history. Tick the ones to bring back as blog posts —
        nothing is written until you confirm on the next screen.
      </div>
      <div className="builder-blog-import-controls">
        <button type="button" className="builder-blog-import-btn" onClick={selectAllProbable}>Select all probable posts</button>
        <button type="button" className="builder-blog-import-btn" onClick={() => setSelected(new Set())}>Select none</button>
        <label className="builder-blog-import-author">
          Author When the Source Has None:{" "}
          <input
            type="text"
            value={defaultAuthor}
            onChange={(e) => setDefaultAuthor(e.target.value)}
            placeholder="e.g. the site’s name"
          />
        </label>
      </div>
      <div className="builder-blog-import-list">
        {probable.map(renderCandidateRow)}
        {improbable.length ? (
          <div className="builder-blog-import-group-label">Probably not posts — tick one only if you recognise it</div>
        ) : null}
        {improbable.map(renderCandidateRow)}
      </div>
      <div className="builder-blog-import-actions">
        <button type="button" className="builder-blog-import-btn" onClick={onClose}>Cancel</button>
        <button
          type="button"
          className="builder-blog-import-btn builder-blog-import-btn--primary"
          disabled={!chosen.length}
          onClick={() => setStep("preview")}
        >
          Preview import ({chosen.length})
        </button>
      </div>
    </div>
  );
}

function BlogPostManagerPreview({ settings }: { settings: Record<string, string> }) {
  const editBaseUrl = useMemo(() => blogManagerEditBaseUrl(settings), [settings.editPageUrl]);
  const viewBaseUrl = usePostPageUrl(settings);
  const showStatus = (settings.showStatus ?? "true") !== "false";
  const showDate = (settings.showDate ?? "true") !== "false";
  const showDelete = (settings.showDelete ?? "true") !== "false";

  type PostRow = BlogPostRecord & {
    status?: string;
    created_at?: string;
    createdAt?: string;
    publishedAt?: string;
    featuredImageUrl?: string;
  };
  const [posts, setPosts] = useState<PostRow[]>([]);
  const [loading, setLoading] = useState(true);
  // "Could not load" and "there are none" are different screens. A failed read
  // used to fall through to "No posts yet", which told a client with sixty
  // posts that the blog was empty.
  const [loadFailed, setLoadFailed] = useState(false);
  // False when a page after the first could not be read: the list is then a
  // part of the blog, and the count line says so.
  const [listComplete, setListComplete] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [cloningId, setCloningId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  /*
   * EVERY post, drafts first (SC-1084). This asked for `limit=50` once. The
   * store sorts undated posts last, so once a blog had fifty dated posts every
   * undated draft was past the end of the only screen that lists posts: saved,
   * and impossible to find. The paging and the order are
   * components/builder/blog-manager-list.ts, tested there.
   */
  function loadPosts() {
    setLoading(true);
    setLoadFailed(false);
    readAllManagerPosts<PostRow>(async (page, limit) => {
      const r = await fetch(`/api/blog/posts?limit=${limit}&page=${page}`, {
        credentials: "include",
        headers: getCrmProjectHeaders()
      });
      if (!r.ok) throw new Error(`blog posts page ${page}: ${r.status}`);
      const body = await r.json();
      if (!Array.isArray(body?.posts)) throw new Error(`blog posts page ${page}: no list in the answer`);
      return body.posts as PostRow[];
    })
      .then((read) => {
        setPosts(read.items);
        setListComplete(read.complete);
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  }

  useEffect(() => { loadPosts(); }, []);

  async function deletePost(id: string) {
    if (!window.confirm("Delete this post?")) return;
    setDeletingId(id);
    try {
      const res = await fetch(`/api/blog/posts/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
        headers: getCrmProjectHeaders()
      });
      if (res.ok) setPosts((prev) => prev.filter((p) => p.id !== id));
    } catch {}
    setDeletingId(null);
  }

  async function clonePost(post: PostRow) {
    if (!window.confirm("Clone this post as a draft?")) return;
    setCloningId(post.id);
    try {
      const res = await fetch(`/api/blog/posts/${encodeURIComponent(post.id)}`, {
        credentials: "include",
        headers: getCrmProjectHeaders()
      });
      if (!res.ok) return;
      const data = (await res.json()) as { data?: Record<string, unknown>; post?: Record<string, unknown> };
      const source = data.data ?? data.post;
      if (!source || typeof source !== "object") return;
      const title = String(source.title || post.title || "Untitled");
      const createRes = await fetch("/api/blog/posts", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getCrmProjectHeaders() },
        body: JSON.stringify({
          title: `Copy of ${title}`,
          slug: "",
          status: "draft",
          author: String(source.author || ""),
          featuredImageUrl: String(source.featuredImageUrl || source.featured_image_url || ""),
          excerpt: String(source.excerpt || ""),
          body: String(source.body || ""),
          seoTitle: String(source.seoTitle || source.seo_title || ""),
          seoDescription: String(source.seoDescription || source.seo_description || ""),
          tags: Array.isArray(source.tags) ? source.tags : [],
          categoryIds: Array.isArray(source.categoryIds) ? source.categoryIds : [],
        })
      });
      if (createRes.ok) loadPosts();
    } catch {}
    setCloningId(null);
  }

  const statusColor = (s?: string) => s === "published" ? "#16a34a" : s === "archived" ? "#9ca3af" : "#d97706";
  const statusBg   = (s?: string) => s === "published" ? "#f0fdf4" : s === "archived" ? "#f9fafb" : "#fffbeb";

  const listHeading = (
    <div className="builder-blog-post-manager-heading">
      <h3 className="builder-admin-data-table-title">Blog Posts</h3>
      <button
        type="button"
        className="builder-blog-import-btn builder-blog-import-open"
        onClick={() => setImportOpen((v) => !v)}
      >
        {importOpen ? "Hide import" : "Import from discarded pages"}
      </button>
    </div>
  );

  const importPanel = importOpen ? (
    <BlogImportPanel onImported={loadPosts} onClose={() => setImportOpen(false)} />
  ) : null;

  if (loading) {
    return (
      <div className="builder-blog-post-manager-module builder-admin-data-table-module">
        {listHeading}
        {/* The panel renders here too, or importing unmounts it: a finished
            import reloads the post list, and a panel that only lives in the
            loaded branch loses its results screen at that exact moment. */}
        {importPanel}
        <div className="builder-blog-post-manager-stub">Loading posts…</div>
      </div>
    );
  }

  if (loadFailed) {
    return (
      <div className="builder-blog-post-manager-module builder-admin-data-table-module">
        {listHeading}
        {importPanel}
        <div className="builder-blog-post-manager-stub" role="alert">
          The posts could not be loaded, so this is not a list of your blog. Your posts are still saved.{" "}
          <button type="button" className="builder-blog-import-btn" onClick={loadPosts}>Try again</button>
        </div>
      </div>
    );
  }

  if (!posts.length) {
    return (
      <div className="builder-blog-post-manager-module builder-admin-data-table-module">
        {listHeading}
        {importPanel}
        <div className="builder-blog-post-manager-stub">
          No posts yet. Use the Create Post module to add your first post.
        </div>
      </div>
    );
  }

  return (
    <div className="builder-blog-post-manager-module builder-admin-data-table-module">
      {listHeading}
      {importPanel}
      <p
        className="builder-blog-post-manager-count"
        data-complete={listComplete ? "true" : "false"}
        role={listComplete ? undefined : "alert"}
      >
        {managerCountLabel(posts, listComplete)}
      </p>
      <div className="builder-blog-post-manager-list">
        {posts.map((post) => {
          const editHref = buildBlogPostEditHref(editBaseUrl, post.id);
          const viewHref = blogPostViewHref(viewBaseUrl, post.slug) || undefined;
          // The API answers in camelCase (publishedAt); the snake_case names
          // are kept for older rows. Reading only published_at here meant
          // every post showed the day it was CREATED, not its post date —
          // an imported 2018 post read "Sep 2, 2026" (86bbvtzt1).
          const dateStr = post.publishedAt ?? post.published_at ?? post.createdAt ?? post.created_at ?? "";
          const displayDate = dateStr
            ? new Date(dateStr).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
            : "—";
          const imageUrl = blogPostFeaturedImageUrl(post as unknown as Record<string, unknown>);
          return (
            <div key={post.id} className="builder-blog-post-manager-item">
              <div className="builder-blog-post-manager-item-thumb">
                {imageUrl ? (
                  <img
                    alt=""
                    className="builder-blog-post-manager-thumb"
                    src={imageUrl}
                  />
                ) : (
                  <span aria-hidden="true" className="builder-blog-post-manager-thumb-placeholder" />
                )}
              </div>
              <div className="builder-blog-post-manager-item-body">
                <div className="builder-blog-post-manager-item-title">{post.title}</div>
                <div className="builder-blog-post-manager-item-meta">
                  {showStatus ? (
                    <span
                      className="builder-blog-post-manager-status"
                      style={{ color: statusColor(managerPostStatus(post)), background: statusBg(managerPostStatus(post)) }}
                    >
                      {managerPostStatus(post)}
                    </span>
                  ) : null}
                  {showDate ? (
                    <span className="builder-blog-post-manager-date">{displayDate}</span>
                  ) : null}
                </div>
              </div>
              <div className="builder-blog-post-manager-item-actions">
                <div className="table-actions-row" role="group">
                  <AdminTableIconButton
                    icon="view"
                    label="View"
                    href={viewHref}
                    linkTarget="_blank"
                    disabled={!viewHref}
                    onClick={!viewHref ? () => {} : undefined}
                  />
                  <AdminTableIconButton
                    icon="edit"
                    label="Edit"
                    href={editHref || undefined}
                    disabled={!editHref}
                    onClick={!editHref ? () => {} : undefined}
                  />
                  <AdminTableIconButton
                    icon="clone"
                    label="Clone"
                    disabled={cloningId === post.id}
                    onClick={() => clonePost(post)}
                  />
                  {showDelete ? (
                    <AdminTableIconButton
                      icon="delete"
                      label="Delete"
                      danger
                      disabled={deletingId === post.id}
                      onClick={() => deletePost(post.id)}
                    />
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function textToSlug(str: string) {
  return str.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function MessagingTopicListPreview({ settings, liveSite = false }: { settings: Record<string, string>; liveSite?: boolean }) {
  const [topics, setTopics] = useState<Array<{ id: number; topic: string }>>([]);

  useEffect(() => {
    fetch("/api/messaging/topics", { credentials: "include", headers: getCrmProjectHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (Array.isArray(d?.topics)) setTopics(d.topics); })
      .catch(() => {});
  }, []);

  const layout = settings.layout || "pills";
  const showAll = settings.showAll !== "false";
  const allLabel = settings.allLabel || "All Topics";
  const activeColor = settings.activeColor || "#0f4f8f";
  const activeBg = settings.activeBg || activeColor;
  const inactiveColor = settings.inactiveColor || "#587592";
  const inactiveBg = settings.inactiveBg || "#f0f4f8";
  const borderRadius = parseInt(settings.borderRadius || "20", 10) || 20;
  const fontSize = parseInt(settings.fontSize || "13", 10) || 13;
  const gap = parseInt(settings.gap || "8", 10) || 8;
  const alignment = settings.alignment || "left";
  const targetPageUrl = (settings.targetPageUrl || "").trim();
  const filterParam = (settings.filterParam || "topic").trim();
  const justifyMap: Record<string, string> = { left: "flex-start", center: "center", right: "flex-end" };

  const moduleBorderWidth = parseInt(settings.moduleBorderWidth || "0", 10) || 0;
  const moduleBorderColor = settings.moduleBorderColor || "#000000";
  const wrapperStyle: CSSProperties = moduleBorderWidth > 0
    ? { border: `${moduleBorderWidth}px solid ${moduleBorderColor}` }
    : {};

  const currentParam = new URLSearchParams(window.location.search).get(filterParam) ?? "";

  function makeHref(slug: string) {
    if (!targetPageUrl) return "#";
    const sep = targetPageUrl.includes("?") ? "&" : "?";
    return slug ? `${targetPageUrl}${sep}${filterParam}=${encodeURIComponent(slug)}` : targetPageUrl;
  }

  const items = [
    ...(showAll ? [{ id: 0, topic: allLabel, slug: "" }] : []),
    ...topics.map((t) => ({ id: t.id, topic: t.topic, slug: textToSlug(t.topic) })),
  ];

  if (items.length === 0) {
    return (
      <BuilderOnlyNote liveSite={liveSite}>
        No topics found. This module lists <strong>Messaging</strong> topics, which
        are separate from the blog — add them under Messaging, or use the Blog
        Tag Cloud module if a blog page is what you meant.
      </BuilderOnlyNote>
    );
  }

  function renderContent() {
    if (layout === "dropdown") {
      return (
        <div style={{ textAlign: alignment as "left" | "center" | "right" }}>
          <select
            style={{ padding: "0.5rem 0.75rem", borderRadius: borderRadius / 2, border: "1px solid #d1d5db", fontSize, color: inactiveColor, background: inactiveBg, cursor: "pointer" }}
            onChange={(e) => { window.location.href = makeHref(e.target.value); }}
          >
            {items.map((item) => <option key={item.id} value={item.slug}>{item.topic}</option>)}
          </select>
        </div>
      );
    }

    if (layout === "list") {
      return (
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: gap / 2 }}>
          {items.map((item) => {
            const isActive = item.slug === "" ? !currentParam : currentParam === item.slug;
            return (
              <li key={item.id}>
                <a href={makeHref(item.slug)} style={{ fontSize, color: isActive ? activeBg : inactiveColor, fontWeight: isActive ? 700 : 400, textDecoration: "none", display: "block", padding: "0.25rem 0" }}>
                  {item.topic}
                </a>
              </li>
            );
          })}
        </ul>
      );
    }

    return (
      <div style={{ display: "flex", flexWrap: "wrap", gap, justifyContent: justifyMap[alignment] || "flex-start" }}>
        {items.map((item) => {
          const isActive = item.slug === "" ? !currentParam : currentParam === item.slug;
          return (
            <a
              key={item.id}
              href={makeHref(item.slug)}
              style={{
                padding: `0.3rem ${borderRadius > 12 ? "0.85rem" : "0.65rem"}`,
                borderRadius,
                background: isActive ? activeBg : inactiveBg,
                color: isActive ? "#fff" : inactiveColor,
                fontSize,
                fontWeight: isActive ? 600 : 400,
                textDecoration: "none",
                display: "inline-block",
              }}
            >
              {item.topic}
            </a>
          );
        })}
      </div>
    );
  }

  return <div style={wrapperStyle}>{renderContent()}</div>;
}

function MessagingTagListPreview({ settings, liveSite = false }: { settings: Record<string, string>; liveSite?: boolean }) {
  const [tags, setTags] = useState<Array<{ id: number; tag: string; importance?: number }>>([]);

  useEffect(() => {
    fetch("/api/messaging/tags", { credentials: "include", headers: getCrmProjectHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (Array.isArray(d?.tags)) setTags(d.tags); })
      .catch(() => {});
  }, []);

  const layout = settings.layout || "cloud";
  const activeColor = settings.activeColor || "#0f4f8f";
  const inactiveColor = settings.inactiveColor || "#587592";
  const inactiveBg = settings.inactiveBg || "#f0f4f8";
  const gap = parseInt(settings.gap || "8", 10) || 8;
  const minFs = parseInt(settings.minFontSize || "12", 10) || 12;
  const maxFs = parseInt(settings.maxFontSize || "22", 10) || 22;
  const alignment = settings.alignment || "left";
  const maxTags = parseInt(settings.maxTags || "0", 10) || 0;
  const targetPageUrl = (settings.targetPageUrl || "").trim();
  const filterParam = (settings.filterParam || "tag").trim();
  const destinationType = settings.destinationType || (targetPageUrl ? "custom" : "none");
  const justifyMap: Record<string, string> = { left: "flex-start", center: "center", right: "flex-end" };

  const activeFilterParam = destinationType === "blog-search-results" ? "tag"
    : destinationType === "blog-post-list" ? "tag"
    : filterParam;
  const currentParam = new URLSearchParams(window.location.search).get(activeFilterParam) ?? "";

  function makeHref(slug: string) {
    const base = targetPageUrl || (destinationType === "blog-search-results" ? "/blog-search-results"
      : destinationType === "blog-post-list" ? "/blog" : "");
    if (!base || destinationType === "none") return "#";
    const cleanBase = base.split("?")[0];
    const encoded = encodeURIComponent(slug);
    if (destinationType === "blog-search-results" || cleanBase.includes("blog-search-results")) {
      return `${cleanBase}?search=${encoded}&tag=${encoded}`;
    }
    if (destinationType === "blog-post-list") {
      return `${cleanBase}?tag=${encoded}`;
    }
    const sep = base.includes("?") ? "&" : "?";
    return `${base}${sep}${filterParam}=${encoded}`;
  }

  if (tags.length === 0) {
    return (
      <BuilderOnlyNote liveSite={liveSite}>
        No tags found. This module lists <strong>Messaging</strong> tags, which are
        separate from your blog’s tags — add them under Messaging, or use the
        Blog Tag Cloud module if a blog page is what you meant.
      </BuilderOnlyNote>
    );
  }

  // Sort by importance desc (most important first); fall back to alphabetical within same importance.
  // When maxTags is set, this ensures the N most important tags are displayed.
  const sorted = maxTags > 0
    ? [...tags].sort((a, b) => ((b.importance ?? 0) - (a.importance ?? 0)) || a.tag.localeCompare(b.tag))
    : tags;
  // Assign a pseudo-weight (1–5) by alphabetic hash so the cloud looks varied
  const allWithWeight = sorted.map((t, i) => ({ ...t, slug: textToSlug(t.tag), weight: ((i * 7 + t.tag.length) % 5) + 1 }));
  const withWeight = maxTags > 0 ? allWithWeight.slice(0, maxTags) : allWithWeight;
  const maxWeight = 5;

  if (layout === "list") {
    return (
      <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: gap / 2 }}>
        {withWeight.map((t) => {
          const isActive = currentParam === t.slug;
          return (
            <li key={t.id}>
              <a href={makeHref(t.slug)} style={{ fontSize: minFs, color: isActive ? activeColor : inactiveColor, fontWeight: isActive ? 700 : 400, textDecoration: "none", display: "block", padding: "0.2rem 0" }}>
                # {t.tag}
              </a>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap, justifyContent: justifyMap[alignment] || "flex-start" }}>
      {withWeight.map((t) => {
        const isActive = currentParam === t.slug;
        const fs = Math.round(minFs + (maxFs - minFs) * (t.weight / maxWeight));
        return (
          <a
            key={t.id}
            href={makeHref(t.slug)}
            style={{
              fontSize: fs,
              color: isActive ? activeColor : inactiveColor,
              fontWeight: isActive ? 700 : 400,
              textDecoration: "none",
              ...(layout === "pills" ? { padding: "0.25rem 0.75rem", borderRadius: 999, background: inactiveBg } : {}),
            }}
          >
            {t.tag}
          </a>
        );
      })}
    </div>
  );
}

type CategoryFormValues = { name: string; slug: string; description: string; color: string; sortOrder: string };

// ── Blog Card Manager ─────────────────────────────────────────────────────────

type CardElementId = "categories" | "headline" | "featured_image" | "excerpt" | "author" | "date" | "tags" | "read_more";
type CardRow = { id: string; cols: 1 | 2 | 3; slots: (CardElementId | null)[] };
type CardTemplate = {
  cardLayout: string;
  imageAspectRatio: string;
  cardStyle: string;
  cardBorderRadius: number;
  readMoreLabel: string;
  accentColor: string;
  // Featured-image controls (2026-09-02, task 86bbt52fa). Mirrored in
  // lib/blogCardTemplateStore.js, which is the server's copy of this shape —
  // add a key in one and it must be added in the other, or the server's
  // mergeTemplate drops it on the next save.
  imageBorderWidth: number;
  imageBorderColor: string;
  imageBorderRadius: number;
  imageShadow: string;
  imageBleed: string;
  imageSide: string;
  imageSideWidth: number;
  imageHeight: number;
  imageCrop: string;
  imageLinkToPost: boolean;
  cardBorderWidth: number;
  cardBorderColor: string;
  rows: CardRow[];
};

const CARD_ELEMENT_LABELS: Record<CardElementId, string> = {
  categories:     "Categories",
  headline:       "Headline",
  featured_image: "Featured Image",
  excerpt:        "Excerpt",
  author:         "Author",
  date:           "Date",
  tags:           "Tags",
  read_more:      "Read More",
};

const ALL_CARD_ELEMENTS: CardElementId[] = ["categories", "headline", "featured_image", "excerpt", "author", "date", "tags", "read_more"];

const DEFAULT_CARD_TEMPLATE: CardTemplate = {
  cardLayout: "single",
  imageAspectRatio: "16:9",
  cardStyle: "default",
  cardBorderRadius: 12,
  readMoreLabel: "Read More",
  accentColor: "#0f4f8f",
  // These nine reproduce the rendering that used to be hard-coded into the
  // image element: no border, no shadow, full-bleed to the card edges, on the
  // left at 220px when side-by-side, aspect-ratio height, cover crop.
  imageBorderWidth: 0,
  imageBorderColor: "#e2e8f0",
  imageBorderRadius: 0,
  imageShadow: "none",
  imageBleed: "full",
  imageSide: "left",
  imageSideWidth: 220,
  imageHeight: 0,
  imageCrop: "cover",
  // Off by default: an existing template is a row without this key, and making
  // a tenant's card photos clickable unasked is a behaviour change.
  imageLinkToPost: false,
  // The card's own border, an operator control since 2026-09-02 (task
  // 86bbtvnr5). These defaults ARE the old hard-coded "default" preset; a
  // template saved before this existed derives them from ITS preset in
  // migrateTemplate, so bordered and shadow cards are unchanged too.
  cardBorderWidth: 1,
  cardBorderColor: "#e2e8f0",
  rows: [
    { id: "r1", cols: 1, slots: ["categories"] },
    { id: "r2", cols: 1, slots: ["headline"] },
    { id: "r3", cols: 1, slots: ["featured_image"] },
    { id: "r4", cols: 1, slots: ["excerpt"] },
    { id: "r5", cols: 3, slots: ["author", "date", "read_more"] },
  ],
};

const IMAGE_SHADOWS = ["none", "soft", "medium", "strong"];
const IMAGE_BLEEDS  = ["full", "inset"];
const IMAGE_SIDES   = ["left", "right", "top"];
const IMAGE_CROPS   = ["cover", "contain"];

const IMAGE_SHADOW_CSS: Record<string, string> = {
  none:   "none",
  soft:   "0 2px 8px rgba(0,0,0,0.10)",
  medium: "0 6px 18px rgba(0,0,0,0.16)",
  strong: "0 12px 32px rgba(0,0,0,0.24)",
};

const CARD_ASPECT_RATIOS: Record<string, string> = { "16:9": "16/9", "4:3": "4/3", "3:2": "3/2", "1:1": "1/1" };

function cardNum(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// `Boolean("false")` is true, so a template carrying the STRING "false" would
// link every image on a card that says not to. Parse it, never coerce it.
/*
 * The three `cardStyle` presets used to decide the border AND the shadow
 * together. The border is now explicit, so these two functions exist only to
 * translate a template saved BEFORE that split into the equivalent explicit
 * values — which is what makes the change invisible to every existing tenant.
 */
function presetBorderWidth(cardStyle: string): number {
  return cardStyle === "shadow" ? 0 : 1;
}

function presetBorderColor(cardStyle: string, accentColor: string): string {
  // "bordered" was the accent at 25% opacity, expressed as an 8-digit hex.
  if (cardStyle === "bordered") return `${accentColor}40`;
  return "#e2e8f0";
}

/**
 * The card's frame: an explicit border, plus the shadow that `cardStyle` still
 * governs. One function for both renderers, for the reason `featuredImageStyles`
 * is one — the Live Preview and the published card have to agree.
 */
function cardFrameStyle(tpl: CardTemplate): CSSProperties {
  return {
    border: tpl.cardBorderWidth > 0 ? `${tpl.cardBorderWidth}px solid ${tpl.cardBorderColor}` : "none",
    boxShadow: tpl.cardStyle === "shadow" ? "0 4px 16px rgba(0,0,0,0.10)" : "none",
  };
}

function cardBool(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  const v = String(value).trim().toLowerCase();
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0" || v === "") return false;
  return fallback;
}

/**
 * Wrap the featured image in a link to its post, when the template asks for it.
 *
 * One function for both renderers for the same reason `featuredImageStyles` is
 * one: the Card Manager's Live Preview and the published card have to agree.
 * The image already carries the post title as its alt text, so the anchor has an
 * accessible name without a second label — an anchor whose only content is an
 * image with an empty alt is a link a screen reader cannot announce.
 */
function withPostLink(
  content: React.ReactNode,
  tpl: CardTemplate,
  href: string
): React.ReactNode {
  if (!tpl.imageLinkToPost || !href || href === "#") return content;
  return (
    <a href={href} style={{ display: "block", textDecoration: "none", color: "inherit" }}>
      {content}
    </a>
  );
}

function cardOneOf(value: unknown, allowed: string[], fallback: string): string {
  const v = String(value ?? "");
  return allowed.includes(v) ? v : fallback;
}

/**
 * The featured image's frame and photo styles, derived once from the card
 * template and used by BOTH the Card Manager's Live Preview and the published
 * post list. They are one function on purpose: an acceptance criterion of task
 * 86bbt52fa is that the two agree, and two copies of this arithmetic is exactly
 * how they would stop agreeing.
 *
 * `cardPadding` is the card's own horizontal padding, which differs between the
 * two surfaces (1.25rem live, 1.25rem preview) — full-bleed cancels it with a
 * negative margin, inset leaves it alone.
 */
function featuredImageStyles(
  tpl: CardTemplate,
  opts: { cardPaddingX: string; cardPaddingTop: string; topOfCard: boolean }
): { frame: CSSProperties; img: CSSProperties } {
  const bleed = tpl.imageBleed === "inset" ? false : true;
  const border = tpl.imageBorderWidth > 0
    ? `${tpl.imageBorderWidth}px solid ${tpl.imageBorderColor}`
    : undefined;

  const frame: CSSProperties = {
    overflow: "hidden",
    border,
    borderRadius: tpl.imageBorderRadius || undefined,
    boxShadow: IMAGE_SHADOW_CSS[tpl.imageShadow] === "none" ? undefined : IMAGE_SHADOW_CSS[tpl.imageShadow],
    // A fixed height wins over the aspect ratio when one is set; height 0 means
    // "no fixed height", which is how an untouched template keeps its 16:9.
    ...(tpl.imageHeight > 0
      ? { height: tpl.imageHeight }
      : { aspectRatio: CARD_ASPECT_RATIOS[tpl.imageAspectRatio] ?? "16/9" }),
  };

  if (bleed) {
    // Full-bleed: pull out past the card's padding on both sides, and up over
    // the top padding when the image is the card's first element.
    frame.width = `calc(100% + ${opts.cardPaddingX} + ${opts.cardPaddingX})`;
    frame.marginLeft = `-${opts.cardPaddingX}`;
    if (opts.topOfCard) frame.marginTop = `-${opts.cardPaddingTop}`;
  } else {
    frame.width = "100%";
  }

  const img: CSSProperties = {
    width: "100%",
    height: "100%",
    objectFit: tpl.imageCrop === "contain" ? "contain" : "cover",
    display: "block",
  };

  return { frame, img };
}

/**
 * The side strip in Side-by-side layout. `imageSide: "top"` means the card
 * stacks instead — the caller reads that off `sideBySideDirection`.
 */
function sideBySideDirection(tpl: CardTemplate): "row" | "row-reverse" | "column" {
  if (tpl.imageSide === "top") return "column";
  return tpl.imageSide === "right" ? "row-reverse" : "row";
}

/**
 * The image strip in Side-by-side layout: a fixed-width column beside the text,
 * or a full-width band above it when the operator picks "top".
 */
function sideStripStyle(tpl: CardTemplate): CSSProperties {
  const shadow = IMAGE_SHADOW_CSS[tpl.imageShadow];
  const base: CSSProperties = {
    flexShrink: 0,
    overflow: "hidden",
    border: tpl.imageBorderWidth > 0 ? `${tpl.imageBorderWidth}px solid ${tpl.imageBorderColor}` : undefined,
    borderRadius: tpl.imageBorderRadius || undefined,
    boxShadow: shadow === "none" ? undefined : shadow,
    // Inset gives the strip breathing room inside the card; full-bleed keeps it
    // flush to the card edge, which is how it rendered before these controls.
    margin: tpl.imageBleed === "inset" ? "0.75rem" : undefined,
  };
  if (tpl.imageSide === "top") {
    return {
      ...base,
      width: "auto",
      ...(tpl.imageHeight > 0
        ? { height: tpl.imageHeight }
        : { aspectRatio: CARD_ASPECT_RATIOS[tpl.imageAspectRatio] ?? "16/9" }),
    };
  }
  return { ...base, width: tpl.imageSideWidth };
}

function migrateTemplate(raw: unknown): CardTemplate {
  if (!raw || typeof raw !== "object") return DEFAULT_CARD_TEMPLATE;
  const d = raw as Record<string, unknown>;
  let rows: CardRow[];
  if (Array.isArray(d.rows) && d.rows.length > 0) {
    rows = d.rows as CardRow[];
  } else if (Array.isArray(d.elements)) {
    // Backward compat: convert old elements[] to rows[]
    const metaIds: CardElementId[] = ["author", "date", "tags", "read_more"];
    const newRows: CardRow[] = [];
    const metaSlots: CardElementId[] = [];
    let n = 0;
    for (const el of d.elements as Array<{ id: CardElementId; enabled: boolean }>) {
      if (!el.enabled) continue;
      if (metaIds.includes(el.id)) { if (metaSlots.length < 3) metaSlots.push(el.id); }
      else newRows.push({ id: `r${++n}`, cols: 1, slots: [el.id] });
    }
    if (metaSlots.length) newRows.push({ id: "rmeta", cols: metaSlots.length as 1 | 2 | 3, slots: metaSlots });
    rows = newRows.length ? newRows : DEFAULT_CARD_TEMPLATE.rows;
  } else {
    rows = DEFAULT_CARD_TEMPLATE.rows;
  }
  return {
    cardLayout:       String(d.cardLayout       || DEFAULT_CARD_TEMPLATE.cardLayout),
    imageAspectRatio: String(d.imageAspectRatio || DEFAULT_CARD_TEMPLATE.imageAspectRatio),
    cardStyle:        String(d.cardStyle        || DEFAULT_CARD_TEMPLATE.cardStyle),
    cardBorderRadius: Number(d.cardBorderRadius ?? DEFAULT_CARD_TEMPLATE.cardBorderRadius),
    readMoreLabel:    String(d.readMoreLabel     || DEFAULT_CARD_TEMPLATE.readMoreLabel),
    accentColor:      String(d.accentColor       || DEFAULT_CARD_TEMPLATE.accentColor),
    imageBorderWidth:  cardNum(d.imageBorderWidth,  0, 16,  DEFAULT_CARD_TEMPLATE.imageBorderWidth),
    imageBorderColor:  String(d.imageBorderColor  || DEFAULT_CARD_TEMPLATE.imageBorderColor),
    imageBorderRadius: cardNum(d.imageBorderRadius, 0, 48,  DEFAULT_CARD_TEMPLATE.imageBorderRadius),
    imageShadow:       cardOneOf(d.imageShadow, IMAGE_SHADOWS, DEFAULT_CARD_TEMPLATE.imageShadow),
    imageBleed:        cardOneOf(d.imageBleed,  IMAGE_BLEEDS,  DEFAULT_CARD_TEMPLATE.imageBleed),
    imageSide:         cardOneOf(d.imageSide,   IMAGE_SIDES,   DEFAULT_CARD_TEMPLATE.imageSide),
    imageSideWidth:    cardNum(d.imageSideWidth,   80, 600, DEFAULT_CARD_TEMPLATE.imageSideWidth),
    imageHeight:       cardNum(d.imageHeight,       0, 800, DEFAULT_CARD_TEMPLATE.imageHeight),
    imageCrop:         cardOneOf(d.imageCrop,   IMAGE_CROPS,   DEFAULT_CARD_TEMPLATE.imageCrop),
    imageLinkToPost:   cardBool(d.imageLinkToPost, DEFAULT_CARD_TEMPLATE.imageLinkToPost),
    // ABSENT, not falsy: a saved width of 0 is a real choice ("no border"), and
    // treating it as missing would put the preset's border back on every read.
    cardBorderWidth:   d.cardBorderWidth === undefined
      ? presetBorderWidth(String(d.cardStyle || DEFAULT_CARD_TEMPLATE.cardStyle))
      : cardNum(d.cardBorderWidth, 0, 16, DEFAULT_CARD_TEMPLATE.cardBorderWidth),
    cardBorderColor:   d.cardBorderColor === undefined
      ? presetBorderColor(
          String(d.cardStyle || DEFAULT_CARD_TEMPLATE.cardStyle),
          String(d.accentColor || DEFAULT_CARD_TEMPLATE.accentColor)
        )
      : String(d.cardBorderColor),
    rows,
  };
}

function renderSampleElement(id: CardElementId, accentColor: string, readMoreLabel: string, tpl: CardTemplate, isSideBySide: boolean, isTopOfCard: boolean): React.ReactNode {
  const sampleImageUrl = "https://images.unsplash.com/photo-1499750310107-5fef28a66643?w=600&q=70";
  switch (id) {
    case "categories":
      return <span style={{ fontSize: "0.62rem", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: accentColor }}>Technology</span>;
    case "headline":
      return <span style={{ fontSize: "0.95rem", lineHeight: 1.3, color: "#1a202c", fontWeight: 700, display: "block" }}>Sample Blog Post Title</span>;
    case "featured_image": {
      if (isSideBySide) return null;
      const { frame, img } = featuredImageStyles(tpl, {
        cardPaddingX: "1.25rem",
        cardPaddingTop: "1rem",
        topOfCard: isTopOfCard,
      });
      const photo = (
        <div style={frame}>
          <img alt="" src={sampleImageUrl} style={img} />
        </div>
      );
      // Shown as a link so the operator can see the setting took, but the click
      // is swallowed: this is a sample post inside the editor, and navigating
      // away from the Card Manager mid-edit would lose unsaved rows.
      return tpl.imageLinkToPost ? (
        <a href="#" onClick={(e) => e.preventDefault()} style={{ display: "block", textDecoration: "none", color: "inherit", cursor: "pointer" }}>
          {photo}
        </a>
      ) : photo;
    }
    case "excerpt":
      return <span style={{ fontSize: "0.78rem", color: "#4a5568", lineHeight: 1.5, display: "block" }}>A brief excerpt giving readers a preview of the content inside this post.</span>;
    case "author":
      return <span style={{ fontSize: "0.72rem", color: "#718096" }}>Jane Smith</span>;
    case "date":
      return <span style={{ fontSize: "0.72rem", color: "#a0aec0" }}>Jun 15, 2026</span>;
    case "tags":
      return (
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          <span style={{ fontSize: "0.62rem", background: "#f1f5f9", border: "1px solid #e2e8f0", borderRadius: 3, padding: "1px 6px", color: "#64748b" }}>design</span>
          <span style={{ fontSize: "0.62rem", background: "#f1f5f9", border: "1px solid #e2e8f0", borderRadius: 3, padding: "1px 6px", color: "#64748b" }}>ux</span>
        </div>
      );
    case "read_more":
      return <a href="#" style={{ color: accentColor, fontSize: "0.78rem", fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap" }}>{readMoreLabel} →</a>;
    default:
      return null;
  }
}

function renderCardPreview(tpl: CardTemplate) {
  const { cardLayout, cardStyle, cardBorderRadius, readMoreLabel, accentColor, rows } = tpl;
  const cardBorder: CSSProperties = cardFrameStyle(tpl);
  const isSideBySide = cardLayout === "side-by-side";
  const hasFeaturedImage = rows.some((r) => r.slots.includes("featured_image"));
  const firstFilledSlot = rows.flatMap((r) => r.slots.slice(0, r.cols)).find(Boolean) ?? null;
  const sampleImageUrl = "https://images.unsplash.com/photo-1499750310107-5fef28a66643?w=600&q=70";

  return (
    <article style={{ ...cardBorder, borderRadius: cardBorderRadius, overflow: "hidden", background: "#fff", display: "flex", flexDirection: isSideBySide ? sideBySideDirection(tpl) : "column", maxWidth: 340 }}>
      {isSideBySide && hasFeaturedImage ? (
        // The preview card is 340px wide against a full-width real one, so the
        // strip is shown at half its configured width — the proportion is what
        // the operator is judging here, not the pixel count.
        createElement(
          tpl.imageLinkToPost ? "a" : "div",
          {
            ...(tpl.imageLinkToPost ? { href: "#", onClick: (e: MouseEvent) => e.preventDefault() } : {}),
            style: { ...sideStripStyle(tpl), ...(tpl.imageSide === "top" ? {} : { width: Math.round(tpl.imageSideWidth / 2) }) },
          },
          <img alt="" src={sampleImageUrl} style={{ width: "100%", height: "100%", objectFit: tpl.imageCrop === "contain" ? "contain" : "cover", display: "block" }} />
        )
      ) : null}
      <div style={{ padding: "1rem 1.25rem", flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "0.5rem" }}>
        {rows.map((row) => {
          const filledSlots = row.slots.filter(Boolean);
          if (filledSlots.length === 0) return null;
          return (
            <div key={row.id} style={row.cols > 1 ? { display: "grid", gridTemplateColumns: `repeat(${row.cols}, 1fr)`, gap: "0.5rem", alignItems: "center" } : {}}>
              {row.slots.map((slot, si) => slot ? (
                <div key={si}>{renderSampleElement(slot, accentColor, readMoreLabel, tpl, isSideBySide, slot === firstFilledSlot)}</div>
              ) : <div key={si} />)}
            </div>
          );
        })}
      </div>
    </article>
  );
}

/**
 * Exported since 2026-09-02 (task 86bbt62dy) so the Builder's module card can
 * render the real designer where the operator opens the module. Until then it
 * rendered only through the public renderer, and the one page carrying this
 * module was unpublished — so the fifteen controls task 86bbt52fa added had no
 * route to them at all, while the module's own note claimed there was one.
 */
export function BlogCardManagerPreview() {
  const [tpl, setTpl] = useState<CardTemplate>(DEFAULT_CARD_TEMPLATE);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");

  const jsonHeaders = { ...getCrmProjectHeaders(), "Content-Type": "application/json" };

  useEffect(() => {
    fetch("/api/blog/card-template", { credentials: "include", headers: getCrmProjectHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setTpl(migrateTemplate(d.template ?? d)); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  function setField<K extends keyof CardTemplate>(key: K, value: CardTemplate[K]) {
    setTpl((prev) => ({ ...prev, [key]: value }));
    setSavedMsg("");
  }

  function addRow() {
    setTpl((prev) => ({
      ...prev,
      rows: [...prev.rows, { id: `r${Date.now()}`, cols: 1, slots: [null] }],
    }));
    setSavedMsg("");
  }

  function removeRow(idx: number) {
    setTpl((prev) => ({ ...prev, rows: prev.rows.filter((_, i) => i !== idx) }));
    setSavedMsg("");
  }

  function moveRow(idx: number, dir: -1 | 1) {
    const next = idx + dir;
    setTpl((prev) => {
      const rows = [...prev.rows];
      [rows[idx], rows[next]] = [rows[next], rows[idx]];
      return { ...prev, rows };
    });
    setSavedMsg("");
  }

  function setRowCols(idx: number, cols: 1 | 2 | 3) {
    setTpl((prev) => {
      const rows = prev.rows.map((row, i) => {
        if (i !== idx) return row;
        const slots = [...row.slots];
        while (slots.length < cols) slots.push(null);
        return { ...row, cols, slots: slots.slice(0, cols) };
      });
      return { ...prev, rows };
    });
    setSavedMsg("");
  }

  function setSlot(rowIdx: number, slotIdx: number, value: string) {
    setTpl((prev) => {
      const rows = prev.rows.map((row, i) => {
        if (i !== rowIdx) return row;
        const slots = [...row.slots] as (CardElementId | null)[];
        slots[slotIdx] = value ? (value as CardElementId) : null;
        return { ...row, slots };
      });
      return { ...prev, rows };
    });
    setSavedMsg("");
  }

  async function save() {
    setSaving(true);
    setSavedMsg("");
    try {
      const r = await fetch("/api/blog/card-template", { method: "PUT", credentials: "include", headers: jsonHeaders, body: JSON.stringify(tpl) });
      setSavedMsg(r.ok ? "Saved" : "Error saving");
    } catch {
      setSavedMsg("Error saving");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="builder-blog-card-manager-module"><div className="builder-blog-post-manager-stub">Loading card template…</div></div>;
  }

  /*
   * W0 — the field styling is a CLASS now, not an inline object.
   *
   * This was `const sel: CSSProperties = { ..., width: "100%" }`, spread into
   * every control, and three call sites overrode the width with a hard number
   * (110px, 64px, 56px). An inline width beats every stylesheet rule there is,
   * so those controls could never take a shared track — which is precisely
   * "never a width on an individual field" (W0), and is why the groups below
   * rendered as loose rows rather than columns. Panel sweep 14/15, 86bbjt1be.
   */
  // The image-position and image-width controls only do anything in
  // Side-by-side. They are disabled rather than hidden, so the operator can see
  // the setting exists and why it is not available (the title says which layout).
  const isSideBySide = tpl.cardLayout === "side-by-side";

  return (
    <div className="builder-blog-card-manager-module builder-admin-data-table-module">
      <h3 className="builder-admin-data-table-title">Blog Card Template Manager</h3>

      {/*
        Grouped to the Content / Structure / Frame axes every other module's
        settings use (2026-09-02, task 86bbt52fa). It was one undifferentiated
        strip of six controls; adding nine more image controls to that strip
        would have made it unreadable, and the operator could not find a control
        by reasoning about what kind of thing it was.
      */}
      <div className="bcm-controls-bar">

        <fieldset className="bcm-group">
          <legend className="bcm-group-title">Content</legend>
          {/*
            data-lattice-pairs — two label/field columns, declared so
            `check:panels` MEASURES this group instead of skipping it (L6a /
            panel sweep 14/15, 86bbjt1be). Until this attribute existed the
            designer matched no selector the checker reads, so the panel's
            entire content was absent from a 684-panel green run. The number
            is the grid's track count in `_builder-react-overrides.css`; the
            two have to move together, and the checker fails loudly if they
            disagree rather than quietly measuring the wrong thing.
          */}
          <div className="bcm-group-controls" data-lattice-pairs="2">
            <div className="bcm-control">
              <span className="bcm-label">Read More</span>
              <input type="text" className="bcm-input" value={tpl.readMoreLabel} onChange={(e) => setField("readMoreLabel", e.target.value)} placeholder="Read More" />
            </div>
            <label className="bcm-control">
              <span className="bcm-label">Link Image</span>
              <input type="checkbox" className="bcm-checkbox" checked={tpl.imageLinkToPost}
                title="Make the featured image link to its post, the same place Read More goes"
                onChange={(e) => setField("imageLinkToPost", e.target.checked)} />
            </label>
            <label className="bcm-control">
              <span className="bcm-label">Accent</span>
              <input type="color" className="builder-color-wheel-input builder-color-wheel-input-sm" title="Open the color picker" value={tpl.accentColor} onChange={(e) => setField("accentColor", e.target.value)} />
            </label>
          </div>
        </fieldset>

        <fieldset className="bcm-group">
          <legend className="bcm-group-title">Structure</legend>
          {/*
            data-lattice-pairs — two label/field columns, declared so
            `check:panels` MEASURES this group instead of skipping it (L6a /
            panel sweep 14/15, 86bbjt1be). Until this attribute existed the
            designer matched no selector the checker reads, so the panel's
            entire content was absent from a 684-panel green run. The number
            is the grid's track count in `_builder-react-overrides.css`; the
            two have to move together, and the checker fails loudly if they
            disagree rather than quietly measuring the wrong thing.
          */}
          <div className="bcm-group-controls" data-lattice-pairs="2">
            <div className="bcm-control">
              <span className="bcm-label">Layout</span>
              <div className="bcm-btn-group">
                {(["single", "side-by-side"] as const).map((v) => (
                  <button key={v} type="button" className={`bcm-toggle-btn${tpl.cardLayout === v ? " is-on" : ""}`} onClick={() => setField("cardLayout", v)}>
                    {v === "single" ? "Single" : "Side-by-side"}
                  </button>
                ))}
              </div>
            </div>
            <div className="bcm-control">
              <span className="bcm-label">Image Position</span>
              <select className="bcm-input" value={tpl.imageSide} onChange={(e) => setField("imageSide", e.target.value)} disabled={!isSideBySide}
                title={isSideBySide ? undefined : "Side-by-side layout only"}>
                <option value="left">Left of text</option>
                <option value="right">Right of text</option>
                <option value="top">Above text</option>
              </select>
            </div>
            <div className="bcm-control">
              <span className="bcm-label">Image Width</span>
              <div className="bcm-num-row">
                <input type="number" min={80} max={600} step={10} className="bcm-input"
                  value={tpl.imageSideWidth} disabled={!isSideBySide || tpl.imageSide === "top"}
                  title={isSideBySide && tpl.imageSide !== "top" ? undefined : "Side-by-side layout, image left or right"}
                  onChange={(e) => setField("imageSideWidth", parseInt(e.target.value, 10) || 220)} />
                <span className="bcm-unit">px</span>
              </div>
            </div>
            <div className="bcm-control">
              <span className="bcm-label">Image Edge</span>
              <select className="bcm-input" value={tpl.imageBleed} onChange={(e) => setField("imageBleed", e.target.value)}>
                <option value="full">Full bleed</option>
                <option value="inset">Inset</option>
              </select>
            </div>
            <div className="bcm-control">
              <span className="bcm-label">Aspect</span>
              <select className="bcm-input" value={tpl.imageAspectRatio} onChange={(e) => setField("imageAspectRatio", e.target.value)}
                disabled={tpl.imageHeight > 0} title={tpl.imageHeight > 0 ? "A fixed height is set, which overrides the aspect ratio" : undefined}>
                <option value="16:9">16:9</option>
                <option value="4:3">4:3</option>
                <option value="3:2">3:2</option>
                <option value="1:1">1:1</option>
              </select>
            </div>
            <div className="bcm-control">
              <span className="bcm-label">Fixed Height</span>
              <div className="bcm-num-row">
                <input type="number" min={0} max={800} step={10} className="bcm-input"
                  value={tpl.imageHeight} title="0 keeps the aspect ratio above"
                  onChange={(e) => setField("imageHeight", parseInt(e.target.value, 10) || 0)} />
                <span className="bcm-unit">{tpl.imageHeight > 0 ? "px" : "auto"}</span>
              </div>
            </div>
            <div className="bcm-control">
              <span className="bcm-label">Crop</span>
              <select className="bcm-input" value={tpl.imageCrop} onChange={(e) => setField("imageCrop", e.target.value)}>
                <option value="cover">Fill frame</option>
                <option value="contain">Fit whole photo</option>
              </select>
            </div>
          </div>
        </fieldset>

        <fieldset className="bcm-group">
          <legend className="bcm-group-title">Frame</legend>
          {/*
            data-lattice-pairs — two label/field columns, declared so
            `check:panels` MEASURES this group instead of skipping it (L6a /
            panel sweep 14/15, 86bbjt1be). Until this attribute existed the
            designer matched no selector the checker reads, so the panel's
            entire content was absent from a 684-panel green run. The number
            is the grid's track count in `_builder-react-overrides.css`; the
            two have to move together, and the checker fails loudly if they
            disagree rather than quietly measuring the wrong thing.
          */}
          <div className="bcm-group-controls" data-lattice-pairs="2">
            <div className="bcm-control">
              {/*
                Was "Card Style" (Default / Bordered / Shadow), which decided the
                border AND the shadow together — which is why the border colour
                could not be set. The border is its own pair of controls now, so
                this governs only the shadow. The stored values are unchanged, and
                a legacy "bordered" row reads as None, which is what it drew.
              */}
              <span className="bcm-label">Card Shadow</span>
              <select className="bcm-input" value={tpl.cardStyle === "shadow" ? "shadow" : "default"}
                onChange={(e) => setField("cardStyle", e.target.value)}>
                <option value="default">None</option>
                <option value="shadow">Shadow</option>
              </select>
            </div>
            <div className="bcm-control">
              <span className="bcm-label">Card Border</span>
              <div className="bcm-num-row">
                <input type="number" min={0} max={16} step={1} className="bcm-input"
                  value={tpl.cardBorderWidth} title="0 removes the card's border"
                  onChange={(e) => setField("cardBorderWidth", parseInt(e.target.value, 10) || 0)} />
                <span className="bcm-unit">px</span>
              </div>
            </div>
            <label className="bcm-control">
              <span className="bcm-label">Card Border Color</span>
              <input type="color" className="builder-color-wheel-input builder-color-wheel-input-sm" title="Open the color picker"
                value={tpl.cardBorderColor.slice(0, 7)}
                onChange={(e) => setField("cardBorderColor", e.target.value)} />
            </label>
            <div className="bcm-control">
              <span className="bcm-label">Card Radius</span>
              <div className="bcm-num-row">
                <input type="number" min={0} max={32} step={2} className="bcm-input"
                  value={tpl.cardBorderRadius} onChange={(e) => setField("cardBorderRadius", parseInt(e.target.value, 10) || 0)} />
                <span className="bcm-unit">px</span>
              </div>
            </div>
            <div className="bcm-control">
              <span className="bcm-label">Image Border</span>
              <div className="bcm-num-row">
                <input type="number" min={0} max={16} step={1} className="bcm-input"
                  value={tpl.imageBorderWidth} onChange={(e) => setField("imageBorderWidth", parseInt(e.target.value, 10) || 0)} />
                <span className="bcm-unit">px</span>
              </div>
            </div>
            <label className="bcm-control">
              <span className="bcm-label">Border Color</span>
              <input type="color" className="builder-color-wheel-input builder-color-wheel-input-sm" title="Open the color picker"
                value={tpl.imageBorderColor} onChange={(e) => setField("imageBorderColor", e.target.value)} />
            </label>
            <div className="bcm-control">
              <span className="bcm-label">Image Radius</span>
              <div className="bcm-num-row">
                <input type="number" min={0} max={48} step={2} className="bcm-input"
                  value={tpl.imageBorderRadius} onChange={(e) => setField("imageBorderRadius", parseInt(e.target.value, 10) || 0)} />
                <span className="bcm-unit">px</span>
              </div>
            </div>
            <div className="bcm-control">
              <span className="bcm-label">Image Shadow</span>
              <select className="bcm-input" value={tpl.imageShadow} onChange={(e) => setField("imageShadow", e.target.value)}>
                <option value="none">None</option>
                <option value="soft">Soft</option>
                <option value="medium">Medium</option>
                <option value="strong">Strong</option>
              </select>
            </div>
          </div>
        </fieldset>

      </div>

      {/* ── Two-column: row editor + live preview ── */}
      <div className="bcm-body">

        <div className="bcm-rows-panel">
          <div className="bcm-panel-header">Card Rows</div>
          <div className="bcm-panel-hint">Each row is 1–3 equal-width columns. Assign an element to each slot.</div>

          <ul style={{ listStyle: "none", margin: "0 0 12px", padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            {tpl.rows.map((row, idx) => (
              <li key={row.id} style={{ display: "flex", flexDirection: "row", alignItems: "center", flexWrap: "nowrap", gap: 6, padding: "4px 8px", border: "1px solid #e2e8f0", borderRadius: 6, background: "#f8fafc" }}>
                {/* ▲▼ */}
                <div style={{ display: "flex", gap: 2, flexShrink: 0 }}>
                  <button type="button" className="bcm-arrow-btn" disabled={idx === 0} onClick={() => moveRow(idx, -1)} aria-label="Move row up">▲</button>
                  <button type="button" className="bcm-arrow-btn" disabled={idx === tpl.rows.length - 1} onClick={() => moveRow(idx, 1)} aria-label="Move row down">▼</button>
                </div>
                {/* 1 2 3 col selector */}
                <span style={{ fontSize: "0.7rem", fontWeight: 600, color: "#64748b", whiteSpace: "nowrap", flexShrink: 0 }}>Cols:</span>
                <div className="bcm-btn-group" style={{ flexShrink: 0 }}>
                  {([1, 2, 3] as const).map((n) => (
                    <button key={n} type="button" className={`bcm-col-btn${row.cols === n ? " is-on" : ""}`} onClick={() => setRowCols(idx, n)}>{n}</button>
                  ))}
                </div>
                {/* Always 3 slot selects — disabled if beyond active col count */}
                {([0, 1, 2] as const).map((si) => {
                  const active = si < row.cols;
                  return (
                    <select
                      key={si}
                      style={{ flex: 1, minWidth: 0, padding: "3px 4px", border: "1px solid #cbd5e0", borderRadius: 4, fontSize: "0.76rem", background: active ? "#fff" : "#f1f5f9", color: active ? "#1a202c" : "#94a3b8", cursor: active ? "pointer" : "default" }}
                      value={row.slots[si] ?? ""}
                      disabled={!active}
                      onChange={(e) => setSlot(idx, si, e.target.value)}
                    >
                      <option value="">{active ? "(empty)" : "—"}</option>
                      {active && ALL_CARD_ELEMENTS.map((id) => (
                        <option key={id} value={id}>{CARD_ELEMENT_LABELS[id]}</option>
                      ))}
                    </select>
                  );
                })}
                {/* Trash */}
                <button type="button" className="bcm-delete-icon-btn" style={{ flexShrink: 0 }} onClick={() => removeRow(idx)} aria-label="Delete row">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M4 7h16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                    <path d="M10 11v6M14 11v6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                    <path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/>
                    <path d="M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/>
                  </svg>
                </button>
              </li>
            ))}
          </ul>

          <button type="button" className="bcm-add-row-btn" onClick={addRow}>+ Add Row</button>
        </div>

        <div className="bcm-preview-panel">
          <div className="bcm-panel-header">Live Preview</div>
          <div className="bcm-preview-body">
            {renderCardPreview(tpl)}
          </div>
        </div>

      </div>

      {/* ── Save bar ── */}
      <div className="bcm-save-bar">
        <button type="button" className="bcm-save-btn" onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Save Card Template"}
        </button>
        {savedMsg ? (
          <span className={`bcm-save-msg${savedMsg === "Saved" ? " is-ok" : " is-err"}`}>
            {savedMsg === "Saved" ? "✓ Saved" : savedMsg}
          </span>
        ) : null}
        <span className="bcm-save-note">Applies to all Post Feed modules on your site</span>
      </div>
    </div>
  );
}

/* ── Event Detail (public) ─────────────────────────────────────────────────
 *
 * One event's own page. It reads `?event=<slug>` from the URL — the same link
 * the calendar and the manager build — and asks
 * `/api/events/<slug>?by=slug`, which is public for a PUBLISHED event only:
 * routes/events.js 404s a draft to a visitor with no session.
 */

type DetailEvent = {
  id: string;
  title: string;
  slug: string;
  status: string;
  description: string;
  excerpt: string;
  imageUrl: string;
  imageAlt: string;
  url: string;
  startsAt: string | null;
  endsAt: string | null;
  allDay: boolean;
  timezone: string;
  locationName: string;
  locationAddress: string;
  locationUrl: string;
  organizerName: string;
  organizerContact: string;
  seoTitle: string;
  seoDescription: string;
  instructor?: string;
  recurrence?: RecurrenceRule | null;
  recurrenceOverrides?: RecurrenceOverride[];
};

/** How many coming dates a repeating event's page lists. */
const EVENT_DETAIL_NEXT_DATES = 6;

/**
 * A contact as something to act on: an email becomes mailto:, a phone number
 * tel:, anything else stays plain text. Guessing wrong is worse than not
 * linking — a dead mailto: on a phone number is a link that goes nowhere.
 */
function organizerContactHref(contact: string): string | undefined {
  const text = contact.trim();
  if (!text) return undefined;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return `mailto:${text}`;
  const digits = text.replace(/[\s().-]/g, "");
  if (/^\+?\d{7,15}$/.test(digits)) return `tel:${digits}`;
  return undefined;
}

/**
 * "Add to calendar" on a public event page (SC-930): a button opening three
 * choices — the .ics file, Google Calendar and Outlook — all built from ONE
 * entry (lib/calendarFile.js, the same builder the booking emails attach), so
 * the three cannot disagree about the time. The file is made here in the
 * browser as a data: link; no server endpoint is involved.
 */
function EventAddToCalendar({ entry }: { entry: ReturnType<typeof calendarEntryForEvent> }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointer(e: Event) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const links = useMemo(() => {
    if (!entry) return null;
    try {
      const ics = buildIcs({ ...entry, product: "Events" });
      return {
        ics: `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`,
        google: googleCalendarUrl(entry),
        outlook: outlookCalendarUrl(entry),
      };
    } catch {
      return null;
    }
  }, [entry]);
  if (!entry || !links) return null;

  return (
    <div className="builder-event-detail-add-calendar" ref={rootRef}>
      <button
        type="button"
        className="builder-event-detail-add-calendar-button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
      >
        Add to calendar
      </button>
      <ul id={menuId} className="builder-event-detail-add-calendar-menu" hidden={!open}>
        <li>
          <a href={links.ics} download={entry.fileName} onClick={() => setOpen(false)}>
            Download calendar file (.ics)
          </a>
        </li>
        <li>
          <a href={links.google} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
            Google Calendar
          </a>
        </li>
        <li>
          <a href={links.outlook} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
            Outlook
          </a>
        </li>
      </ul>
    </div>
  );
}

function EventDetailPreview({
  settings,
  theme,
  themePalette,
  liveSite = false,
}: {
  settings: Record<string, string>;
  theme?: import("@/lib/builder-template").BuilderTheme;
  themePalette?: import("@/components/builder/builder-utils").CrmThemePalette;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  const accent = settings.accentColor || "#0f4f8f";
  const backLinkUrl = (settings.backLinkUrl || "").trim();
  const backLinkLabel = (settings.backLinkLabel || "").trim() || "Back to all events";
  const ctaLabel = (settings.ctaLabel || "").trim() || "Get Tickets";
  const showImage = (settings.showImage ?? "true") !== "false";
  const showLocation = (settings.showLocation ?? "true") !== "false";
  const showDescription = (settings.showDescription ?? "true") !== "false";
  const showOrganizer = (settings.showOrganizer ?? "true") !== "false";
  const notFoundMessage = (settings.notFoundMessage || "").trim()
    || "We could not find that event. It may have been removed.";

  const [slug, setSlug] = useState("");
  // One date of a repeating event (?date=YYYY-MM-DD), as the calendar links it.
  const [dateParam, setDateParam] = useState("");
  /* See BlogPostViewPreview: "" is also the value before the URL is read. */
  const [urlRead, setUrlRead] = useState(false);
  const [event, setEvent] = useState<DetailEvent | null>(null);
  const [loading, setLoading] = useState(false);
  const [notFound, setNotFound] = useState(false);

  // The slug comes from the URL and can change under a single-page navigation,
  // so popstate is listened for rather than read once at mount.
  useEffect(() => {
    function syncSlugFromUrl() {
      const params = new URLSearchParams(window.location.search);
      setSlug(params.get("event") ?? "");
      const date = params.get("date") ?? "";
      setDateParam(/^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "");
      setUrlRead(true);
    }
    syncSlugFromUrl();
    window.addEventListener("popstate", syncSlugFromUrl);
    return () => window.removeEventListener("popstate", syncSlugFromUrl);
  }, []);

  useEffect(() => {
    if (!slug) {
      setEvent(null);
      setNotFound(false);
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    setNotFound(false);
    fetch(`/api/events/${encodeURIComponent(slug)}?by=slug`, {
      credentials: "include",
      headers: getCrmProjectHeaders(),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!live) return;
        const raw = d?.event ?? d?.data ?? null;
        if (!raw || typeof raw !== "object") { setEvent(null); setNotFound(true); return; }
        setEvent(raw as DetailEvent);
      })
      .catch(() => { if (live) { setEvent(null); setNotFound(true); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [slug]);

  /*
   * The event's own SEO fields, applied to the page that is showing it.
   *
   * Without this the SEO Title and SEO Description an operator fills in on
   * every event render nowhere at all — fields that look like they work and
   * do nothing (Standard 13). The previous title is restored on the way out,
   * so browsing away from an event does not leave its name in the tab.
   */
  useEffect(() => {
    if (!event) return;
    const previousTitle = document.title;
    const heading = event.seoTitle?.trim() || event.title?.trim();
    if (heading) document.title = heading;

    const description = event.seoDescription?.trim() || event.excerpt?.trim();
    let meta = document.querySelector('meta[name="description"]');
    const ownsMeta = !meta && Boolean(description);
    let previousDescription: string | null = null;
    if (description) {
      if (!meta) {
        meta = document.createElement("meta");
        meta.setAttribute("name", "description");
        document.head.appendChild(meta);
      } else {
        previousDescription = meta.getAttribute("content");
      }
      meta.setAttribute("content", description);
    }

    return () => {
      document.title = previousTitle;
      if (ownsMeta && meta?.parentNode) meta.parentNode.removeChild(meta);
      else if (meta && previousDescription !== null) meta.setAttribute("content", previousDescription);
    };
  }, [event]);

  const frameStyle = {
    ["--evt-accent" as string]: accent,
    ...getAdminDataTableThemeStyle(themePalette, theme),
  };

  const backLink = backLinkUrl ? (
    <a className="builder-event-detail-back" href={backLinkUrl}>← {backLinkLabel}</a>
  ) : null;

  // No slug at all: the page has been opened directly rather than through a
  // calendar link. Said plainly, because a blank panel here reads as broken.
  if (!slug) {
    /*
     * A visitor cannot be asked to edit the address bar, so the
     * "?event=your-event-slug" half of the note below is for whoever is
     * BUILDING the page — and it was live on
     * delraytennis.starcaster.pro/events-details (ticket 86bbvqcbk). They get
     * the plain reason instead, and nothing at all until the URL has been
     * read, so a valid event link no longer flashes this on its way in.
     */
    if (liveSite) {
      if (!urlRead) return null;
      return (
        <div className="builder-event-detail" style={frameStyle}>
          <p className="builder-event-detail-note">
            No event selected. Open an event from the calendar to see its details.
          </p>
          {backLink}
        </div>
      );
    }
    return (
      <div className="builder-event-detail" style={frameStyle}>
        <p className="builder-event-detail-note">
          This page shows a single event. Open it from the calendar, or add
          <code> ?event=your-event-slug </code> to the address.
        </p>
        {backLink}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="builder-event-detail" style={frameStyle}>
        <p className="builder-event-detail-note">Loading event…</p>
      </div>
    );
  }

  if (notFound || !event) {
    return (
      <div className="builder-event-detail" style={frameStyle}>
        <p className="builder-event-detail-note">{notFoundMessage}</p>
        {backLink}
      </div>
    );
  }

  /*
   * A repeating event's page is about ONE date when the address names one —
   * that session's time, instructor and whether it is on — and otherwise
   * about the next date still to come. The rule and the coming dates are
   * listed underneath either way.
   */
  const repeating = Boolean(event.recurrence);
  const zoneForEvent = eventTimeZone(event);
  const upcoming = repeating
    ? scheduleBetween([{ ...event, title: event.title }], Date.now(), CALENDAR_HORIZON_MS)
      .filter((i) => Date.parse(String(i.occurrence.endsAt || i.occurrence.startsAt)) >= Date.now())
      .slice(0, EVENT_DETAIL_NEXT_DATES + 1)
    : [];
  const requested = repeating && dateParam ? occurrenceOn(event, dateParam) : null;
  const notOnThatDate = repeating && Boolean(dateParam) && !requested;
  const focus = requested || (repeating ? upcoming[0]?.occurrence ?? null : null);
  const sessionCancelled = Boolean(focus?.cancelled);
  const instructorName = (focus?.instructor || event.instructor || "").trim();
  const nextDates = upcoming.filter((i) => i.occurrence.date !== focus?.date).slice(0, EVENT_DETAIL_NEXT_DATES);
  const pageBase = typeof window !== "undefined" ? window.location.pathname : "";

  const cancelled = normalizeEventStatus(event.status) === "cancelled" || sessionCancelled;
  const imageUrl = showImage ? resolvePublicBuilderAssetUrl(event.imageUrl) : "";
  const contactHref = organizerContactHref(event.organizerContact || "");
  const hasLocation = showLocation && Boolean(event.locationName || event.locationAddress);
  const descriptionHtml = showDescription ? formatRichTextContent(event.description) : "";

  /*
   * What "Add to calendar" puts in the visitor's diary: the date this page is
   * about (`focus`, with that date's own changed times) for a repeating event,
   * the event itself for a one-off. Nothing to add — and no button — on a
   * cancelled event or date, or a date the event does not run on.
   */
  const calendarEntry = cancelled || notOnThatDate || (repeating && !focus)
    ? null
    : calendarEntryForEvent({
      event,
      occurrence: repeating ? focus : null,
      timeZone: zoneForEvent,
      description: htmlToPlainText(event.description) || (event.excerpt || "").trim(),
      pageUrl: typeof window !== "undefined" ? window.location.href : "",
    });

  return (
    <article className="builder-event-detail" style={frameStyle}>
      {backLink}

      {/*
        * The whole reason `cancelled` exists as a status rather than a delete:
        * an event people have already put in their diary keeps its page and
        * says, at the top, that it is off. Deleting it makes them turn up.
        */}
      {cancelled ? (
        <p className="builder-event-detail-cancelled" role="status">
          <strong>{sessionCancelled && focus
            ? `The ${formatOccurrenceDate(focus.date, undefined, true)} session has been cancelled.`
            : "This event has been cancelled."}</strong>
          {focus?.note ? <span> {focus.note}</span> : null}
        </p>
      ) : null}

      <h1 className="builder-event-detail-title">{event.title || "Untitled event"}</h1>

      {notOnThatDate ? (
        <p className="builder-event-detail-note" role="status">
          {event.title || "This event"} does not run on {formatOccurrenceDate(dateParam, undefined, true)}.
        </p>
      ) : null}

      <p className="builder-event-detail-when">
        {focus
          ? `${formatOccurrenceDate(focus.date, undefined, true)}, ${formatTimeRange(focus.startsAt, focus.endsAt, zoneForEvent, focus.allDay)}`
          : formatEventWhen(event)}
        {event.timezone ? (
          <span className="builder-event-detail-timezone"> ({event.timezone.replace(/_/g, " ")})</span>
        ) : null}
      </p>

      {repeating ? (
        <p className="builder-event-detail-repeat">{describeRecurrence(event.recurrence)}</p>
      ) : null}

      {calendarEntry ? <EventAddToCalendar entry={calendarEntry} /> : null}

      {instructorName ? (
        <p className="builder-event-detail-instructor">With {instructorName}</p>
      ) : null}

      {focus?.note && !sessionCancelled ? (
        <p className="builder-event-detail-note">{focus.note}</p>
      ) : null}

      {hasLocation ? (
        <p className="builder-event-detail-where">
          {event.locationUrl ? (
            <a href={event.locationUrl} target="_blank" rel="noopener noreferrer">
              {event.locationName || event.locationAddress}
            </a>
          ) : (
            <span>{event.locationName}</span>
          )}
          {event.locationName && event.locationAddress ? (
            <span className="builder-event-detail-address">{event.locationAddress}</span>
          ) : null}
        </p>
      ) : null}

      {imageUrl ? (
        <img
          className="builder-event-detail-image"
          src={imageUrl}
          alt={event.imageAlt || ""}
        />
      ) : null}

      {/* Sanitized by formatRichTextContent (Standard 9) — never raw. */}
      {descriptionHtml ? (
        <div
          className="builder-event-detail-body"
          dangerouslySetInnerHTML={{ __html: descriptionHtml }}
        />
      ) : event.excerpt ? (
        <p className="builder-event-detail-body">{event.excerpt}</p>
      ) : null}

      {/* A cancelled event keeps its page, but never its "buy a ticket" button. */}
      {event.url && !cancelled ? (
        <p className="builder-event-detail-cta-row">
          <a
            className="builder-event-detail-cta"
            href={event.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {ctaLabel}
          </a>
        </p>
      ) : null}

      {repeating && nextDates.length ? (
        <div className="builder-event-detail-dates">
          <h2 className="builder-event-detail-dates-title">Coming dates</h2>
          <ul>
            {nextDates.map((item) => (
              <li key={item.occurrence.key} className={item.occurrence.cancelled ? "is-cancelled" : undefined}>
                <a href={eventPageHref(pageBase, event.slug, item)}>
                  {formatOccurrenceDate(item.occurrence.date)}
                </a>
                <span> {formatTimeRange(item.occurrence.startsAt, item.occurrence.endsAt, zoneForEvent, item.occurrence.allDay)}</span>
                {item.occurrence.cancelled ? <span className="builder-event-detail-date-flag"> Cancelled</span> : null}
                {item.occurrence.instructor ? <span> · with {item.occurrence.instructor}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {showOrganizer && (event.organizerName || event.organizerContact) ? (
        <p className="builder-event-detail-organizer">
          {event.organizerName ? <span>Organised by {event.organizerName}</span> : null}
          {event.organizerContact ? (
            contactHref
              ? <a href={contactHref}>{event.organizerContact}</a>
              : <span>{event.organizerContact}</span>
          ) : null}
        </p>
      ) : null}
    </article>
  );
}

/* ── Event Calendar (public) ───────────────────────────────────────────────
 *
 * What a visitor sees. Three layouts over one fetch: a month grid, an
 * upcoming list, and a row of cards.
 *
 * It reads `/api/events?status=published`, which is public on a tenant site
 * (lib/projectAdminApiAuth.js) — deliberately the published-only opening,
 * so a draft is unreachable here even by asking for it.
 */

type CalendarEvent = {
  id: string;
  title: string;
  slug: string;
  status: string;
  excerpt: string;
  imageUrl: string;
  imageAlt: string;
  url: string;
  featured: boolean;
  startsAt: string | null;
  endsAt: string | null;
  allDay: boolean;
  timezone?: string;
  locationName: string;
  instructor?: string;
  categoryId?: string;
  recurrence?: RecurrenceRule | null;
  recurrenceOverrides?: RecurrenceOverride[];
};

type CalendarCategory = { id: string; name: string; color: string; sortOrder: number };

const WEEKDAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Far enough ahead for any list; a repeating rule stops itself at 800 days. */
const CALENDAR_HORIZON_MS = Date.UTC(2100, 0, 1);

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "Thursday, December 4" — the day a phone visitor tapped, in their own locale. */
function formatDayHeading(date: Date): string {
  return date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
}

function EventCalendarPreview({
  settings,
  theme,
  themePalette,
}: {
  settings: Record<string, string>;
  theme?: import("@/lib/builder-template").BuilderTheme;
  themePalette?: import("@/components/builder/builder-utils").CrmThemePalette;
}) {
  const accent = settings.accentColor || "#0f4f8f";
  const layout = settings.layout || "month";
  const heading = (settings.calendarTitle || "").trim();
  const eventPageUrl = (settings.eventPageUrl || "").trim();
  const columns = Math.min(4, Math.max(1, parseInt(settings.columns || "3", 10) || 3));
  const limit = Math.min(50, Math.max(1, parseInt(settings.limit || "12", 10) || 12));
  const weekStartsOn: 0 | 1 = settings.weekStartsOn === "1" ? 1 : 0;
  const showPast = settings.showPast === "true";
  const showImages = (settings.showImages ?? "true") !== "false";
  const showLocation = (settings.showLocation ?? "true") !== "false";
  const showExcerpt = (settings.showExcerpt ?? "true") !== "false";
  const showInstructor = (settings.showInstructor ?? "true") !== "false";
  const showCategoryKey = (settings.showCategoryKey ?? "true") !== "false";
  const emptyMessage = (settings.emptyMessage || "").trim()
    || "No events scheduled just yet — check back soon.";

  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [categories, setCategories] = useState<CalendarCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // The venue a visitor has narrowed the calendar to; "" is every venue.
  const [onlyCategory, setOnlyCategory] = useState("");
  // The month on view. Held in state so Prev/Next can move it; seeded to the
  // month we are actually in.
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  // Weeks away from the current one, for the weekly schedule. An offset
  // rather than a date, so "this week" is worked out in the calendar's zone
  // once the events (and so the zone) have loaded.
  const [weekOffset, setWeekOffset] = useState(0);
  // The month-grid day a phone visitor tapped (a date key like "2026-12-04"),
  // whose events are listed under the grid (SC-931). Phone width only: the
  // button that sets it is not drawn on a desktop, where each cell already
  // shows its events' titles and times.
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const dayListId = useId();

  useEffect(() => {
    let live = true;
    fetch("/api/events?status=published&limit=200", {
      credentials: "include",
      headers: getCrmProjectHeaders(),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!live) return;
        const list = (d?.events ?? d?.data ?? []) as CalendarEvent[];
        if (!Array.isArray(list)) { setFailed(true); return; }
        setEvents(list);
      })
      .catch(() => { if (live) setFailed(true); })
      .finally(() => { if (live) setLoading(false); });
    // Venue names and colours. A failure here costs the colour key only — the
    // calendar itself still draws, uncoloured, which is the honest fallback.
    fetch("/api/event-categories", { credentials: "include", headers: getCrmProjectHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const list = d?.categories ?? d?.data;
        if (live && Array.isArray(list)) setCategories(list as CalendarCategory[]);
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  /** A published event only. The API filters too; this is the belt to its braces. */
  const published = useMemo(
    () => events.filter((e) => normalizeEventStatus(e.status) === "published"),
    [events]
  );

  /** Only venues some published event actually uses belong in the key. */
  const usedCategories = useMemo(
    () => categories.filter((c) => published.some((e) => e.categoryId === c.id)),
    [categories, published]
  );

  const shown = useMemo(
    () => (onlyCategory ? published.filter((e) => e.categoryId === onlyCategory) : published),
    [published, onlyCategory]
  );

  const zone = useMemo(() => calendarTimeZone(published), [published]);

  const listed = useMemo(() => {
    const now = Date.now();
    const items = scheduleBetween(shown, showPast ? 0 : now, CALENDAR_HORIZON_MS);
    const kept = showPast ? items : items.filter((item) => {
      const end = Date.parse(String(item.occurrence.endsAt || ""));
      const finish = Number.isFinite(end)
        ? end
        : Date.parse(item.occurrence.startsAt) + (item.occurrence.allDay ? 86400000 - 1 : 0);
      return finish >= now;
    });
    return kept.slice(0, limit);
  }, [shown, showPast, limit]);

  // Unscheduled events have nowhere to sit on a timeline; the list shows them
  // after every dated one, as it always has.
  const unscheduled = useMemo(() => shown.filter((e) => !e.startsAt), [shown]);

  function hrefFor(event: CalendarEvent, item?: ScheduleItem<CalendarEvent> | null): string | undefined {
    /*
     * The site's own event page wins, and the event's external link is the
     * FALLBACK — not the other way round.
     *
     * This was backwards when the calendar shipped (2/3) and only became
     * visible once the event page existed (3/3): nearly every real event has
     * a ticketing link, so preferring it sent every visitor straight off-site
     * and the event page — with the description, the location, the organiser
     * and its own Get Tickets button — was unreachable from the calendar it
     * belongs to.
     *
     * With no event page configured the external link is still better than a
     * dead title, so it stays as the fallback. A repeating program's link
     * carries its date, so the page can say whether THAT session is on.
     */
    return eventPageHref(eventPageUrl, event.slug, item) || event.url || undefined;
  }

  /** The venue colour an event is painted with, as the chip's accent. */
  function colorStyle(event: CalendarEvent): React.CSSProperties | undefined {
    const color = categoryById.get(event.categoryId || "")?.color;
    // --evt-venue is set ONLY for an event with a venue, so an event without
    // one gets no coloured edge — inheriting the module accent made a venue-less
    // dinner look like a Tennis Center program. Chips also take it as their accent.
    return color ? { ["--evt-accent" as string]: color, ["--evt-venue" as string]: color } : undefined;
  }

  function instructorFor(item: ScheduleItem<CalendarEvent>): string {
    if (!showInstructor) return "";
    return item.occurrence.instructor || item.event.instructor || "";
  }

  const frameStyle = { ["--evt-accent" as string]: accent, ...getAdminDataTableThemeStyle(themePalette, theme) };

  const Title = heading
    ? <h2 className="builder-event-calendar-heading">{heading}</h2>
    : null;

  /*
   * The venue key doubles as a filter: a club with three sites is asked
   * "what is on at MY courts?" more than anything else. Drawn only when more
   * than one venue is in use — a key with a single entry explains nothing.
   */
  const CategoryKey = showCategoryKey && usedCategories.length > 1 ? (
    <div className="builder-event-calendar-key" role="group" aria-label="Show events at">
      <button
        type="button"
        className={`builder-event-calendar-key-item${onlyCategory ? "" : " is-active"}`}
        aria-pressed={!onlyCategory}
        onClick={() => setOnlyCategory("")}
      >
        All
      </button>
      {usedCategories.map((c) => (
        <button
          key={c.id}
          type="button"
          className={`builder-event-calendar-key-item${onlyCategory === c.id ? " is-active" : ""}`}
          aria-pressed={onlyCategory === c.id}
          onClick={() => setOnlyCategory((cur) => (cur === c.id ? "" : c.id))}
        >
          <span className="builder-event-calendar-swatch" style={{ background: c.color || "transparent" }} aria-hidden="true" />
          {c.name}
        </button>
      ))}
    </div>
  ) : null;

  const filterName = onlyCategory ? categoryById.get(onlyCategory)?.name || "" : "";

  if (loading) {
    return (
      <div className="builder-event-calendar" style={frameStyle}>
        {Title}
        <p className="builder-event-calendar-empty">Loading events…</p>
      </div>
    );
  }

  // A failed fetch is NOT the same as an empty calendar and must not wear its
  // words: "no events scheduled" over a broken request tells a visitor
  // something false about the club.
  if (failed) {
    return (
      <div className="builder-event-calendar" style={frameStyle}>
        {Title}
        <p className="builder-event-calendar-empty">Events are unavailable just now. Please try again shortly.</p>
      </div>
    );
  }

  /* ── Weekly schedule ────────────────────────────────────────────────────
   * The club's printed Weekly Program Guide as a page: each day down the
   * side, its programs with time and instructor, coloured by venue. */
  if (layout === "week") {
    const today = todayIn(zone);
    const dates = weekDates(addDays(today, weekOffset * 7), weekStartsOn);
    const [from, to] = datesRange(dates, zone);
    const byDate = groupByDate(scheduleBetween(shown, from, to), dates);
    const weekLabel = formatWeekLabel(dates);
    const anything = dates.some((d) => (byDate.get(d) || []).length > 0);

    return (
      <div className="builder-event-calendar builder-event-calendar--week" style={frameStyle}>
        {Title}
        <div className="builder-event-calendar-nav">
          <button type="button" className="builder-event-calendar-nav-btn" aria-label="Previous week" onClick={() => setWeekOffset((w) => w - 1)}>‹</button>
          <span className="builder-event-calendar-month" aria-live="polite">Week of {weekLabel}</span>
          <button type="button" className="builder-event-calendar-nav-btn" aria-label="Next week" onClick={() => setWeekOffset((w) => w + 1)}>›</button>
          {weekOffset !== 0 ? (
            <button type="button" className="builder-event-calendar-today" onClick={() => setWeekOffset(0)}>This week</button>
          ) : null}
        </div>
        {CategoryKey}
        {!anything ? (
          // Says WHICH week and, when filtered, WHICH venue — an unexplained
          // empty schedule reads as a broken one (landmine 17).
          <p className="builder-event-calendar-empty">
            {filterName
              ? `Nothing at ${filterName} the week of ${weekLabel}.`
              : published.length
                ? `No programs scheduled the week of ${weekLabel}.`
                : emptyMessage}
          </p>
        ) : null}
        <div className="builder-event-calendar-week" role="list" aria-label={`Week of ${weekLabel}`}>
          {dates.map((date) => {
            const items = byDate.get(date) || [];
            const isToday = date === today;
            return (
              <section
                key={date}
                role="listitem"
                className={`builder-event-calendar-weekday-row${isToday ? " is-today" : ""}${items.length ? "" : " is-empty"}`}
                aria-label={formatOccurrenceDate(date, undefined, true)}
              >
                <div className="builder-event-calendar-weekday-label">
                  <span className="builder-event-calendar-weekday-name">{WEEKDAY_LABELS[weekdayOf(date)]}</span>
                  <span className="builder-event-calendar-weekday-date">{Number(date.slice(5, 7))}/{Number(date.slice(8, 10))}</span>
                </div>
                {items.length ? (
                  <ul className="builder-event-calendar-programs">
                    {items.map((item) => {
                      const href = hrefFor(item.event, item);
                      const label = item.event.title || "Untitled event";
                      const who = instructorFor(item);
                      const cancelled = item.occurrence.cancelled;
                      return (
                        <li
                          key={item.occurrence.key}
                          className={`builder-event-calendar-program${cancelled ? " is-cancelled" : ""}`}
                          style={colorStyle(item.event)}
                        >
                          <span className="builder-event-calendar-program-title">
                            {href ? <a href={href}>{label}</a> : label}
                            {cancelled ? <span className="builder-event-calendar-badge">Cancelled</span> : null}
                          </span>
                          <span className="builder-event-calendar-program-who">{who}</span>
                          <span className="builder-event-calendar-program-time">
                            {formatTimeRange(item.occurrence.startsAt, item.occurrence.endsAt, item.timeZone, item.occurrence.allDay)}
                          </span>
                          {item.occurrence.note ? (
                            <span className="builder-event-calendar-program-note">{item.occurrence.note}</span>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="builder-event-calendar-program-none">Nothing scheduled</p>
                )}
              </section>
            );
          })}
        </div>
      </div>
    );
  }

  /* ── Month grid ─────────────────────────────────────────────────────── */
  if (layout === "month") {
    const weeks = monthGrid(cursor.year, cursor.month, weekStartsOn);
    const monthName = new Date(cursor.year, cursor.month, 1)
      .toLocaleDateString(undefined, { month: "long", year: "numeric" });
    const today = new Date();
    const dayNames = Array.from({ length: 7 }, (_, i) => WEEKDAY_LABELS[(i + weekStartsOn) % 7]);
    const step = (by: number) => {
      // A listed day belongs to the month it was tapped in; moving month
      // clears it so the list never names a day no longer on screen.
      setSelectedDay(null);
      setCursor((c) => {
        const d = new Date(c.year, c.month + by, 1);
        return { year: d.getFullYear(), month: d.getMonth() };
      });
    };
    const cellDates = weeks.flat().map((cell) => localDateKey(cell.date));
    // A day either side of the grid, so an evening program in a zone behind
    // the viewer's still lands on the grid's first and last cells.
    const [from] = datesRange([addDays(cellDates[0], -1)], zone);
    const [, to] = datesRange([addDays(cellDates[cellDates.length - 1], 1)], zone);
    const byDate = groupByDate(scheduleBetween(shown, from, to), cellDates);

    return (
      <div className="builder-event-calendar builder-event-calendar--month" style={frameStyle}>
        {Title}
        <div className="builder-event-calendar-nav">
          <button type="button" className="builder-event-calendar-nav-btn" aria-label="Previous month" onClick={() => step(-1)}>‹</button>
          <span className="builder-event-calendar-month" aria-live="polite">{monthName}</span>
          <button type="button" className="builder-event-calendar-nav-btn" aria-label="Next month" onClick={() => step(1)}>›</button>
        </div>
        {CategoryKey}
        <div className="builder-event-calendar-grid" role="grid" aria-label={monthName}>
          {dayNames.map((name) => (
            // The short form is decoration; the full name is what a screen
            // reader should say, so the letter is hidden from it.
            <div key={name} className="builder-event-calendar-weekday" role="columnheader">
              <abbr title={name} aria-label={name}>
                <span aria-hidden="true">{name.slice(0, 3)}</span>
              </abbr>
            </div>
          ))}
          {weeks.flat().map((cell) => {
            const dayKey = localDateKey(cell.date);
            const onThisDay = byDate.get(dayKey) || [];
            const isToday = isSameDay(cell.date, today);
            const isSelected = selectedDay === dayKey && onThisDay.length > 0;
            return (
              <div
                key={cell.date.toISOString()}
                role="gridcell"
                data-date={dayKey}
                className={[
                  "builder-event-calendar-day",
                  cell.inMonth ? "" : "builder-event-calendar-day--outside",
                  isToday ? "builder-event-calendar-day--today" : "",
                  onThisDay.length ? "builder-event-calendar-day--has-events" : "",
                  isSelected ? "is-selected" : "",
                ].filter(Boolean).join(" ")}
              >
                <span className="builder-event-calendar-daynum">{cell.date.getDate()}</span>
                {onThisDay.length ? (
                  /* On a phone the chips are dots, too small to tap and too
                   * small to say what is on. This button lies over the whole
                   * cell and opens the day's list under the grid; the stylesheet
                   * draws it only below 700px, so on a desktop it is neither
                   * seen nor in the Tab order. */
                  <button
                    type="button"
                    className="builder-event-calendar-daybtn"
                    aria-expanded={isSelected}
                    aria-controls={isSelected ? dayListId : undefined}
                    aria-label={`${formatDayHeading(cell.date)}, ${onThisDay.length} ${onThisDay.length === 1 ? "event" : "events"}`}
                    onClick={() => setSelectedDay((cur) => (cur === dayKey ? null : dayKey))}
                  />
                ) : null}
                {onThisDay.map((item) => {
                  const href = hrefFor(item.event, item);
                  const label = item.event.title || "Untitled event";
                  const cancelled = item.occurrence.cancelled;
                  const body = (
                    <>
                      <span className="builder-event-calendar-chip-title">{label}</span>
                      {!item.occurrence.allDay ? (
                        <span className="builder-event-calendar-chip-time">
                          {cancelled ? "Cancelled" : formatTimeRange(item.occurrence.startsAt, null, item.timeZone)}
                        </span>
                      ) : null}
                    </>
                  );
                  const className = `builder-event-calendar-chip${cancelled ? " is-cancelled" : ""}`;
                  const title = cancelled ? `${label} (cancelled)` : label;
                  return href ? (
                    <a key={item.occurrence.key} className={className} href={href} title={title} style={colorStyle(item.event)}>{body}</a>
                  ) : (
                    <span key={item.occurrence.key} className={className} title={title} style={colorStyle(item.event)}>{body}</span>
                  );
                })}
              </div>
            );
          })}
        </div>
        {(() => {
          // Read from the same byDate the dots come from, so the list shares
          // their time-zone grouping and the venue filter. A day with nothing
          // on (or nothing at the chosen venue) shows no panel at all.
          const items = selectedDay ? byDate.get(selectedDay) || [] : [];
          if (!selectedDay || !items.length) return null;
          const [y, m, d] = selectedDay.split("-").map(Number);
          const dayHeading = formatDayHeading(new Date(y, m - 1, d));
          return (
            <section id={dayListId} className="builder-event-calendar-daylist" aria-label={`Events on ${dayHeading}`}>
              <h3 className="builder-event-calendar-daylist-heading">{dayHeading}</h3>
              <ul className="builder-event-calendar-daylist-items">
                {items.map((item) => {
                  const href = hrefFor(item.event, item);
                  const label = item.event.title || "Untitled event";
                  const cancelled = item.occurrence.cancelled;
                  const when = cancelled
                    ? "Cancelled"
                    : item.occurrence.allDay
                      ? "All day"
                      : formatTimeRange(item.occurrence.startsAt, null, item.timeZone);
                  const body = (
                    <>
                      <span className="builder-event-calendar-daylist-time">{when}</span>
                      <span className="builder-event-calendar-daylist-title">{label}</span>
                    </>
                  );
                  return (
                    <li
                      key={item.occurrence.key}
                      className={`builder-event-calendar-daylist-item${cancelled ? " is-cancelled" : ""}`}
                      style={colorStyle(item.event)}
                    >
                      {href
                        ? <a className="builder-event-calendar-daylist-row" href={href}>{body}</a>
                        : <span className="builder-event-calendar-daylist-row">{body}</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })()}
        {shown.length === 0 ? (
          <p className="builder-event-calendar-empty">
            {filterName ? `Nothing scheduled at ${filterName}.` : emptyMessage}
          </p>
        ) : null}
      </div>
    );
  }

  /* ── List and cards ─────────────────────────────────────────────────── */
  const rows: Array<{ key: string; event: CalendarEvent; item: ScheduleItem<CalendarEvent> | null }> = [
    ...listed.map((item) => ({ key: item.occurrence.key, event: item.event, item })),
    ...unscheduled.slice(0, Math.max(0, limit - listed.length)).map((event) => ({ key: event.id, event, item: null })),
  ];

  if (!rows.length) {
    return (
      <div className="builder-event-calendar" style={frameStyle}>
        {Title}
        {CategoryKey}
        <p className="builder-event-calendar-empty">
          {filterName ? `Nothing coming up at ${filterName}.` : emptyMessage}
        </p>
      </div>
    );
  }

  const isCards = layout === "cards";

  return (
    <div
      className={`builder-event-calendar builder-event-calendar--${isCards ? "cards" : "list"}`}
      style={{ ...frameStyle, ["--evt-columns" as string]: String(columns) }}
    >
      {Title}
      {CategoryKey}
      <ul className="builder-event-calendar-items">
        {rows.map(({ key, event, item }) => {
          const href = hrefFor(event, item);
          const label = event.title || "Untitled event";
          const image = showImages && isCards ? resolvePublicBuilderAssetUrl(event.imageUrl) : "";
          const cancelled = Boolean(item?.occurrence.cancelled);
          // A one-off keeps the sentence it always had; a date of a series says
          // which date and its own time, since that is what differs.
          const when = !item
            ? formatEventWhen(event)
            : item.occurrence.recurring
              ? `${formatOccurrenceDate(item.occurrence.date, undefined, true)} · ${formatTimeRange(item.occurrence.startsAt, item.occurrence.endsAt, item.timeZone, item.occurrence.allDay)}`
              : formatEventWhen({ ...event, startsAt: item.occurrence.startsAt, endsAt: item.occurrence.endsAt });
          const who = item ? instructorFor(item) : (showInstructor ? event.instructor || "" : "");
          const chipDate = item ? item.occurrence.date : "";
          const titleNode = href
            ? <a className="builder-event-calendar-item-title" href={href}>{label}</a>
            : <span className="builder-event-calendar-item-title">{label}</span>;
          return (
            <li key={key} className={`builder-event-calendar-item${cancelled ? " is-cancelled" : ""}`} style={colorStyle(event)}>
              {image ? (
                <img
                  className="builder-event-calendar-item-image"
                  src={image}
                  alt={event.imageAlt || ""}
                  loading="lazy"
                />
              ) : null}
              <div className="builder-event-calendar-item-body">
                {chipDate && !isCards ? (
                  <span className="builder-event-calendar-datechip" aria-hidden="true">
                    <span className="builder-event-calendar-datechip-month">
                      {new Date(`${chipDate}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }).toUpperCase()}
                    </span>
                    <span className="builder-event-calendar-datechip-day">{Number(chipDate.slice(8, 10))}</span>
                  </span>
                ) : null}
                <div className="builder-event-calendar-item-text">
                  {titleNode}
                  {cancelled ? <span className="builder-event-calendar-badge">Cancelled</span> : null}
                  <p className="builder-event-calendar-item-when">{when}</p>
                  {who ? <p className="builder-event-calendar-item-where">with {who}</p> : null}
                  {showLocation && event.locationName ? (
                    <p className="builder-event-calendar-item-where">{event.locationName}</p>
                  ) : null}
                  {item?.occurrence.note ? (
                    <p className="builder-event-calendar-item-where">{item.occurrence.note}</p>
                  ) : null}
                  {showExcerpt && event.excerpt ? (
                    <p className="builder-event-calendar-item-excerpt">{event.excerpt}</p>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ── Media Manager (admin) ─────────────────────────────────────────────────── */

/**
 * The Media Manager a TENANT admin uses, on their own site — e.g.
 * delraytennis.starcaster.pro/admin-media-manager. Not to be confused with the
 * Assets screen in the platform admin app, which is Dane's and never loads
 * here (that confusion is what tickets 1-3 of this series were built against).
 *
 * Runs on /api/assets with a project-admin session. Ticket 86bbrqnqu pinned
 * which asset endpoints a tenant admin may reach and which are refused — the
 * refused ones spend Alphire's money, quota or compute, and none of them are
 * used below.
 *
 * Every upload declares `source: "admin-media-manager"`, the column added in
 * 86bbrnz2v. That is what makes these files findable as Media Manager uploads
 * in the Builder's own gallery picker.
 */

const MEDIA_MANAGER_SOURCE = "admin-media-manager";

/**
 * What a tag created HERE records as its origin. Deliberately not
 * MEDIA_MANAGER_SOURCE: assets.source records which upload surface a file
 * came through, while messaging_tags.source records which side of the
 * platform created the tag — the question Dane asked ("flagged as having
 * come from the Client Admin"). Validated server-side against the allowlist
 * in lib/messagingTagSource.js; an unrecognised value stores as "".
 */
const CLIENT_ADMIN_TAG_SOURCE = "client-admin";

/** Mirrors GALLERY_IMAGE_EXTENSIONS / GALLERY_VIDEO_EXTENSIONS. */
const MEDIA_IMAGE_ACCEPT = ".png,.jpg,.jpeg,.webp,.gif,.svg";
const MEDIA_VIDEO_ACCEPT = ".mp4,.mov,.m4v,.webm,.ogg";


type MediaAsset = {
  id: number;
  assetName: string;
  assetType: string;
  category?: string;
  aspect?: string;
  location: string;
  thumbnailUrl?: string;
  tags?: string[];
  size?: number;
  imageWidth?: number;
  imageHeight?: number;
  source?: string;
  createdAt?: string;
};

type MediaUploadProgress = { name: string; index: number; total: number };

type MediaTag = { id: number; tag: string; source?: string };

type MediaCategory = { id: number; assetType: string; category: string };

function mediaIsVideo(asset: MediaAsset): boolean {
  if (String(asset.assetType || "").toLowerCase() === "video") return true;
  return /\.(mp4|mov|m4v|webm|ogg)(\?|#|$)/i.test(String(asset.location || ""));
}

function formatMediaSize(bytes?: number): string {
  const n = Number(bytes || 0);
  if (!n) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}


function MediaManagerPreview({
  settings,
  text
}: {
  settings: Record<string, string>;
  text?: string;
}) {
  const accent = settings.accentColor || "#0f4f8f";
  const kinds = String(settings.kinds || "all").toLowerCase();
  const showSize = (settings.showSize ?? "true") !== "false";
  const showDate = (settings.showDate ?? "true") !== "false";
  const showDelete = (settings.showDelete ?? "true") !== "false";
  const showTags = (settings.showTags ?? "true") !== "false";
  const showFilters = (settings.showFilters ?? "true") !== "false";

  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [uploading, setUploading] = useState<MediaUploadProgress | null>(null);
  const [renameId, setRenameId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<MediaAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [projectTags, setProjectTags] = useState<MediaTag[]>([]);
  const [projectCategories, setProjectCategories] = useState<string[]>([]);
  const [filters, setFilters] = useState<MediaFilters>(EMPTY_MEDIA_FILTERS);
  const [tagTarget, setTagTarget] = useState<MediaAsset | null>(null);
  // Said inside the tag modal only, and cleared every time it opens — the
  // shared status line renders behind the modal, where nobody would see it.
  const [tagNotice, setTagNotice] = useState("");
  const [tagDraft, setTagDraft] = useState<string[]>([]);
  const [newTag, setNewTag] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // The module card offers a generic Content box bound to module.text, and it
  // is a plain <textarea> for every type but "text" — so this is TEXT, never
  // HTML. Rendered through React's own escaping, with line breaks preserved by
  // CSS rather than by building markup out of the value.
  const description = String(text || "").trim();

  const acceptAttr =
    kinds === "images" ? MEDIA_IMAGE_ACCEPT
      : kinds === "videos" ? MEDIA_VIDEO_ACCEPT
        : `${MEDIA_IMAGE_ACCEPT},${MEDIA_VIDEO_ACCEPT}`;

  function loadAssets() {
    setLoading(true);
    setLoadError("");
    fetch("/api/assets", { credentials: "include", headers: getCrmProjectHeaders() })
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!r.ok) throw new Error(readApiErrorMessage(d, `Failed to load media (${r.status})`));
        const list = (d?.assets ?? d?.data ?? []) as MediaAsset[];
        setAssets(Array.isArray(list) ? list : []);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Failed to load media."))
      .finally(() => setLoading(false));
  }

  function loadProjectTags() {
    fetch("/api/asset-tags", { credentials: "include", headers: getCrmProjectHeaders() })
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!r.ok) throw new Error(readApiErrorMessage(d, "Failed to load tags"));
        const list = (d?.tags ?? d?.data ?? []) as MediaTag[];
        setProjectTags(Array.isArray(list) ? list : []);
      })
      // A tag list that will not load must not stop the grid rendering: the
      // media is the point, tagging is an extra. The modal reports it instead.
      .catch(() => setProjectTags([]));
  }

  function loadProjectCategories() {
    fetch("/api/asset-categories", { credentials: "include", headers: getCrmProjectHeaders() })
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!r.ok) throw new Error(readApiErrorMessage(d, "Failed to load categories"));
        const list = (d?.categories ?? d?.data ?? []) as MediaCategory[];
        // The endpoint returns one entry per (assetType, category) pair, so the
        // same category arrives once per type it is used on. De-duplicated by
        // name here or the select lists "Logos" three times.
        const seen = new Map<string, string>();
        (Array.isArray(list) ? list : []).forEach((c) => {
          const name = String(c?.category || "").trim();
          if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
        });
        setProjectCategories([...seen.values()].sort((a, b) => a.localeCompare(b)));
      })
      // A category list that will not load must not stop the grid rendering.
      .catch(() => setProjectCategories([]));
  }

  useEffect(() => { loadAssets(); loadProjectTags(); loadProjectCategories(); }, []);

  function setFilter(key: keyof MediaFilters, value: string) {
    setFilters((prev) => ({ ...prev, [key]: value }));
  }

  function openTagEditor(asset: MediaAsset) {
    setTagTarget(asset);
    setTagDraft(Array.isArray(asset.tags) ? [...asset.tags] : []);
    setNewTag("");
    setErrorMsg("");
    setTagNotice("");
    loadProjectTags();
  }

  function toggleDraftTag(tag: string) {
    const key = mediaTagKey(tag);
    setTagDraft((prev) => (
      prev.some((t) => mediaTagKey(t) === key)
        ? prev.filter((t) => mediaTagKey(t) !== key)
        : [...prev, normalizeMediaTag(tag)]
    ));
  }

  /** Adds to the project registry AND applies to this file, in one action. */
  async function addNewTag() {
    const tag = normalizeMediaTag(newTag);
    if (!tag) return;
    setBusy(true);
    try {
      const res = await fetch("/api/asset-tags", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getCrmProjectHeaders() },
        body: JSON.stringify({ tag, source: CLIENT_ADMIN_TAG_SOURCE })
      });
      const d = await res.json().catch(() => null);
      // 200 means it already existed, 201 means it is new. Both are success —
      // two admins typing "Courts" is normal use, not a conflict.
      if (!res.ok) throw new Error(readApiErrorMessage(d, "Failed to add tag."));
      const saved = (d?.tag ?? d?.data) as MediaTag | undefined;
      const name = normalizeMediaTag(saved?.tag || tag);
      // The tag saved, but this site's tag list is not recording WHERE tags
      // come from yet — the database column is still to be added. Said out
      // loud because the alternative is a plain success on a tag that is
      // stored unflagged for good, with nothing anywhere to show for it.
      setTagNotice(
        (d as { meta?: { sourceRecorded?: boolean } })?.meta?.sourceRecorded === false
          ? `Tag "${name}" was added, but it is not recorded as coming from this admin — a Starcaster setup step is still outstanding.`
          : ""
      );
      setNewTag("");
      loadProjectTags();
      setTagDraft((prev) => (
        prev.some((t) => mediaTagKey(t) === mediaTagKey(name)) ? prev : [...prev, name]
      ));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to add tag.");
    } finally {
      setBusy(false);
    }
  }

  async function saveTags() {
    if (!tagTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/assets/${encodeURIComponent(String(tagTarget.id))}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getCrmProjectHeaders() },
        body: JSON.stringify({ tags: tagDraft })
      });
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        throw new Error(readApiErrorMessage(d, "Failed to save tags."));
      }
      setTagTarget(null);
      setStatusMsg("Tags saved.");
      loadAssets();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save tags.");
    } finally {
      setBusy(false);
    }
  }

  // What the module is configured to hold at all. Separate from the operator's
  // filters below, so an empty grid can say WHICH of the two emptied it.
  const inScope = assets.filter((asset) => {
    if (kinds === "images") return !mediaIsVideo(asset);
    if (kinds === "videos") return mediaIsVideo(asset);
    return true;
  });

  const filtersOn = showFilters && mediaFiltersActive(filters);

  const visible = !filtersOn
    ? inScope
    : inScope.filter((asset) => mediaAssetMatchesFilters(asset, filters));

  async function uploadOne(file: File) {
    const isVideo = isVideoFile(file);
    const assetType = isVideo ? "Video" : "Image";

    // Video, and anything past the base64 ceiling, goes through Blob. An
    // image small enough takes the direct path because it also generates a
    // thumbnail on the way in.
    if (isVideo || file.size > MEDIA_DIRECT_UPLOAD_MAX_BYTES) {
      const location = await uploadFileToBlob(file, assetType);
      const res = await fetch("/api/assets", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getCrmProjectHeaders() },
        body: JSON.stringify({
          assetName: file.name,
          assetType,
          location,
          size: Number(file.size || 0),
          source: MEDIA_MANAGER_SOURCE
        })
      });
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        throw new Error(readApiErrorMessage(d, `Failed to record ${file.name}.`));
      }
      return;
    }

    const res = await fetch("/api/assets/import-image", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...getCrmProjectHeaders() },
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type || "image/jpeg",
        fileBase64: await fileToBase64(file),
        assetName: file.name,
        source: MEDIA_MANAGER_SOURCE
      })
    });
    if (!res.ok) {
      const d = await res.json().catch(() => null);
      throw new Error(readApiErrorMessage(d, `Failed to upload ${file.name}.`));
    }
  }

  async function handleFiles(fileList: FileList | null) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setErrorMsg("");
    setStatusMsg("");
    const failures: string[] = [];
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      // A video upload runs for minutes. Silence here is indistinguishable
      // from a hang, so every file announces itself before it starts.
      setUploading({ name: file.name, index, total: files.length });
      try {
        await uploadOne(file);
      } catch (err) {
        failures.push(`${file.name}: ${err instanceof Error ? err.message : "upload failed"}`);
      }
    }
    setUploading(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    const ok = files.length - failures.length;
    if (failures.length) {
      setErrorMsg(`${failures.length} of ${files.length} failed — ${failures[0]}`);
    }
    if (ok > 0) setStatusMsg(`${ok} file${ok === 1 ? "" : "s"} uploaded.`);
    loadAssets();
  }

  async function saveRename(asset: MediaAsset) {
    const next = renameValue.trim();
    if (!next || next === asset.assetName) { setRenameId(null); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/assets/${encodeURIComponent(String(asset.id))}`, {
        // PATCH, not PUT. routes/assets.js handles PATCH and DELETE for this
        // path and nothing else, so a PUT falls through unmatched and the
        // rename silently does not happen.
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getCrmProjectHeaders() },
        body: JSON.stringify({ assetName: next })
      });
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        throw new Error(readApiErrorMessage(d, "Failed to rename."));
      }
      setStatusMsg("Renamed.");
      setRenameId(null);
      loadAssets();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to rename.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/assets/${encodeURIComponent(String(deleteTarget.id))}`, {
        method: "DELETE",
        credentials: "include",
        headers: getCrmProjectHeaders()
      });
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        throw new Error(readApiErrorMessage(d, "Failed to delete."));
      }
      setDeleteTarget(null);
      setStatusMsg("Deleted.");
      loadAssets();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete.");
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="builder-media-manager" style={{ ["--builder-media-accent" as string]: accent }}>
      {description ? (
        <p className="builder-media-manager-description">{description}</p>
      ) : null}
      <div className="builder-media-manager-toolbar">
        <label className="builder-media-manager-upload">
          <input
            ref={fileInputRef}
            accept={acceptAttr}
            className="builder-media-manager-file-input"
            disabled={Boolean(uploading)}
            multiple
            onChange={(e) => { handleFiles(e.target.files); }}
            type="file"
          />
          <span className="builder-media-manager-upload-label">
            {uploading ? "Uploading…" : "Upload Files"}
          </span>
        </label>
        <span className="builder-media-manager-count">
          {loading
            ? "Loading…"
            : filtersOn
              // "0 files" while 40 sit behind a filter is the same lie as the
              // wrong empty state, in a smaller space.
              ? `${visible.length} of ${inScope.length} file${inScope.length === 1 ? "" : "s"}`
              : `${visible.length} file${visible.length === 1 ? "" : "s"}`}
        </span>
      </div>

      {uploading ? (
        <div aria-live="polite" className="builder-media-manager-progress">
          Uploading {uploading.index + 1} of {uploading.total}: {uploading.name}
        </div>
      ) : null}

      {showFilters ? (
        <div className="builder-media-manager-filters">
          <label className="builder-media-manager-filter">
            <span className="builder-media-manager-filter-label">Name</span>
            <input
              className="builder-media-manager-filter-input"
              onChange={(e) => setFilter("name", e.target.value)}
              placeholder="Search filenames"
              type="search"
              value={filters.name}
            />
          </label>

          <label className="builder-media-manager-filter">
            <span className="builder-media-manager-filter-label">Aspect</span>
            <select
              className="builder-media-manager-filter-select"
              onChange={(e) => setFilter("aspect", e.target.value)}
              value={filters.aspect}
            >
              <option value="">All</option>
              {MEDIA_ASPECTS.map((a) => (
                <option key={a.value} value={a.value}>{a.label}</option>
              ))}
            </select>
          </label>

          <label className="builder-media-manager-filter">
            <span className="builder-media-manager-filter-label">Tag</span>
            <select
              className="builder-media-manager-filter-select"
              onChange={(e) => setFilter("tag", e.target.value)}
              value={filters.tag}
            >
              <option value="">All</option>
              {mediaTagOptions(projectTags, assets).map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </label>

          <label className="builder-media-manager-filter">
            <span className="builder-media-manager-filter-label">Category</span>
            <select
              className="builder-media-manager-filter-select"
              onChange={(e) => setFilter("category", e.target.value)}
              value={filters.category}
            >
              <option value="">All</option>
              {projectCategories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>

          {/* Only when there is something to clear — a permanently visible
              Clear reads as an action with no effect. */}
          {mediaFiltersActive(filters) ? (
            <button
              className="builder-media-manager-btn builder-media-manager-clear"
              onClick={() => setFilters(EMPTY_MEDIA_FILTERS)}
              type="button"
            >
              Clear
            </button>
          ) : null}
        </div>
      ) : null}

      {statusMsg ? <div className="builder-media-manager-status">{statusMsg}</div> : null}
      {errorMsg ? <div className="builder-media-manager-error">{errorMsg}</div> : null}
      {loadError ? <div className="builder-media-manager-error">{loadError}</div> : null}

      {/* Two different emptinesses, and they must never be confused: nothing
          uploaded, versus everything hidden by a filter. */}
      {!loading && !visible.length && !loadError && !filtersOn ? (
        <p className="builder-media-manager-empty">
          No media yet. Use Upload Files to add images or video.
        </p>
      ) : null}

      {!loading && !visible.length && !loadError && filtersOn ? (
        <p className="builder-media-manager-empty">
          No files match these filters.{" "}
          <button
            className="builder-media-manager-clear-inline"
            onClick={() => setFilters(EMPTY_MEDIA_FILTERS)}
            type="button"
          >
            Clear filters
          </button>
        </p>
      ) : null}

      <div className="builder-media-manager-grid">
        {visible.map((asset) => (
          <figure className="builder-media-manager-card" key={asset.id}>
            <div className="builder-media-manager-thumb">
              {mediaIsVideo(asset) ? (
                <video className="builder-media-manager-media" preload="metadata" src={asset.location} />
              ) : (
                <img
                  alt={asset.assetName}
                  className="builder-media-manager-media"
                  loading="lazy"
                  src={asset.thumbnailUrl || asset.location}
                />
              )}
              {asset.source === MEDIA_MANAGER_SOURCE ? (
                <span className="builder-media-manager-badge" title="Uploaded here">Media Mgr</span>
              ) : null}
            </div>
            <figcaption className="builder-media-manager-caption">
              {renameId === asset.id ? (
                <input
                  autoFocus
                  className="builder-media-manager-rename"
                  disabled={busy}
                  onBlur={() => saveRename(asset)}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") saveRename(asset);
                    if (e.key === "Escape") setRenameId(null);
                  }}
                  value={renameValue}
                />
              ) : (
                <button
                  className="builder-media-manager-name"
                  onClick={() => { setRenameId(asset.id); setRenameValue(asset.assetName); }}
                  title="Click to rename"
                  type="button"
                >
                  {asset.assetName}
                </button>
              )}
              <span className="builder-media-manager-meta">
                {showSize ? formatMediaSize(asset.size) : null}
                {showSize && showDate && asset.createdAt ? " · " : null}
                {showDate && asset.createdAt ? new Date(asset.createdAt).toLocaleDateString() : null}
                {showTags ? (
                  <button
                    aria-label={`Tag ${asset.assetName}`}
                    className="builder-media-manager-tag-btn"
                    onClick={() => openTagEditor(asset)}
                    title="Tags"
                    type="button"
                  >
                    {/* An outline tag glyph. Inline SVG rather than an emoji so
                        it inherits the accent colour and renders identically
                        on every platform. */}
                    <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 16 16" width="14">
                      <path
                        d="M1.5 7.1V2.4a.9.9 0 0 1 .9-.9h4.7c.24 0 .47.1.64.26l6.1 6.1a.9.9 0 0 1 0 1.28l-4.7 4.7a.9.9 0 0 1-1.28 0l-6.1-6.1a.9.9 0 0 1-.26-.64Z"
                        stroke="currentColor"
                        strokeWidth="1.3"
                      />
                      <circle cx="4.6" cy="4.6" fill="currentColor" r="1" />
                    </svg>
                  </button>
                ) : null}
              </span>
              {showTags && Array.isArray(asset.tags) && asset.tags.length ? (
                <span className="builder-media-manager-tags">
                  {asset.tags.map((tag) => (
                    <span className="builder-media-manager-tag" key={tag}>{tag}</span>
                  ))}
                </span>
              ) : null}
              {showDelete ? (
                <button
                  className="builder-media-manager-delete"
                  disabled={busy}
                  onClick={() => setDeleteTarget(asset)}
                  type="button"
                >
                  Delete
                </button>
              ) : null}
            </figcaption>
          </figure>
        ))}
      </div>

      {tagTarget ? (
        <div
          aria-label={`Tags for ${tagTarget.assetName}`}
          aria-modal="true"
          className="builder-media-manager-tag-modal"
          onKeyDown={(e) => { if (e.key === "Escape") setTagTarget(null); }}
          role="dialog"
        >
          <div className="builder-media-manager-tag-modal-inner">
            <h3 className="builder-media-manager-tag-modal-title">
              Tags — {tagTarget.assetName}
            </h3>

            {projectTags.length ? (
              <div className="builder-media-manager-tag-choices">
                {projectTags.map((tag) => {
                  const on = tagDraft.some((t) => mediaTagKey(t) === mediaTagKey(tag.tag));
                  return (
                    <button
                      aria-pressed={on}
                      className="builder-media-manager-tag-choice"
                      disabled={busy}
                      key={tag.id}
                      onClick={() => toggleDraftTag(tag.tag)}
                      type="button"
                    >
                      {tag.tag}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="builder-media-manager-tag-empty">
                No tags yet. Add the first one below.
              </p>
            )}

            <div className="builder-media-manager-tag-add">
              <input
                aria-label="New tag"
                className="builder-media-manager-tag-input"
                disabled={busy}
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={(e) => {
                  // Enter adds the tag rather than submitting anything — this
                  // modal is not inside a form on the public site.
                  if (e.key === "Enter") { e.preventDefault(); addNewTag(); }
                }}
                placeholder="Add a new tag"
                value={newTag}
              />
              <button
                className="builder-media-manager-tag-add-btn"
                disabled={busy || !normalizeMediaTag(newTag)}
                onClick={addNewTag}
                type="button"
              >
                Add
              </button>
            </div>

            {tagNotice ? <div className="builder-media-manager-status">{tagNotice}</div> : null}
            {errorMsg ? <div className="builder-media-manager-error">{errorMsg}</div> : null}

            <div className="builder-media-manager-confirm-actions">
              <button
                className="builder-media-manager-btn builder-media-manager-btn-primary"
                disabled={busy}
                onClick={saveTags}
                type="button"
              >
                {busy ? "Saving…" : "Save Tags"}
              </button>
              <button
                className="builder-media-manager-btn"
                disabled={busy}
                onClick={() => setTagTarget(null)}
                type="button"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {deleteTarget ? (
        <div className="builder-media-manager-confirm">
          <p>Delete “{deleteTarget.assetName}”? This cannot be undone.</p>
          <div className="builder-media-manager-confirm-actions">
            <button
              className="builder-media-manager-btn builder-media-manager-btn-danger"
              disabled={busy}
              onClick={confirmDelete}
              type="button"
            >
              {busy ? "Deleting…" : "Delete"}
            </button>
            <button
              className="builder-media-manager-btn"
              disabled={busy}
              onClick={() => setDeleteTarget(null)}
              type="button"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ── Event Manager (admin) ─────────────────────────────────────────────────── */

type EventRecord = {
  id: string;
  title: string;
  slug: string;
  status: string;
  description: string;
  excerpt: string;
  imageUrl: string;
  imageAlt: string;
  url: string;
  featured: boolean;
  startsAt: string | null;
  endsAt: string | null;
  allDay: boolean;
  timezone: string;
  locationName: string;
  locationAddress: string;
  locationUrl: string;
  organizerName: string;
  organizerContact: string;
  seoTitle: string;
  seoDescription: string;
  recurrence?: RecurrenceRule | null;
  recurrenceOverrides?: RecurrenceOverride[];
  instructor?: string;
  categoryId?: string;
};

/** A venue or program type the calendar colours events by (task 86bbzt25g). */
type EventCategoryRecord = { id: string; name: string; color: string; sortOrder: number };

/** Offered for a new venue, in the order Delray's program guide uses them. */
const EVENT_CATEGORY_DEFAULT_COLORS = ["#0b2d6b", "#72b62f", "#f7a600", "#b91c5c", "#0e7490", "#6b21a8"];

type EventFormValues = Record<string, string>;

/** The Repeat section of the form, kept apart from the flat string fields. */
type EventRepeatForm = { enabled: boolean; interval: number; weekdays: number[]; until: string };

const EMPTY_EVENT_REPEAT: EventRepeatForm = { enabled: false, interval: 1, weekdays: [], until: "" };

/** Monday first, the way a club's weekly program guide reads. */
const EVENT_REPEAT_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** How far ahead the Upcoming Dates list looks. */
const EVENT_REPEAT_PREVIEW_WEEKS = 12;
const EVENT_REPEAT_PREVIEW_MAX = 60;

/** Offered in the Time Zone box; any real zone name may still be typed. */
const EVENT_TIME_ZONE_SUGGESTIONS = [
  "America/New_York", "America/Chicago", "America/Denver", "America/Phoenix",
  "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu",
];

/**
 * Change one date of a series. An entry left changing nothing is removed, so
 * "Restore" and clearing both times leave no trace behind.
 */
function applyEventOverride(
  list: RecurrenceOverride[],
  date: string,
  patch: Partial<RecurrenceOverride> | null,
): RecurrenceOverride[] {
  const rest = list.filter((o) => o.date !== date);
  if (!patch) return rest;
  const merged: RecurrenceOverride = { ...(list.find((o) => o.date === date) || { date }), ...patch, date };
  const clean: RecurrenceOverride = { date };
  if (merged.cancelled) clean.cancelled = true;
  if (merged.startTime) clean.startTime = merged.startTime;
  if (merged.endTime) clean.endTime = merged.endTime;
  if (merged.instructor && merged.instructor.trim()) clean.instructor = merged.instructor;
  if (merged.note && merged.note.trim()) clean.note = merged.note;
  if (Object.keys(clean).length === 1) return rest;
  return [...rest, clean].sort((a, b) => a.date.localeCompare(b.date));
}

const EVENT_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "draft", label: "Draft" },
  { value: "published", label: "Published" },
  // Cancelled rather than deleted, on purpose: an event people already put in
  // their diary must keep its page and say it is off, not vanish and leave
  // them turning up.
  { value: "cancelled", label: "Cancelled" },
];

const EMPTY_EVENT_FORM: EventFormValues = {
  title: "", slug: "", status: "draft",
  startsAt: "", endsAt: "", allDay: "false", timezone: "",
  locationName: "", locationAddress: "", locationUrl: "",
  imageUrl: "", imageAlt: "", url: "",
  excerpt: "", description: "",
  organizerName: "", organizerContact: "",
  seoTitle: "", seoDescription: "",
  featured: "false",
  instructor: "", categoryId: "",
};

/** The viewer's own zone, offered as the default for a new event. */
function localTimeZoneName(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}

function eventStatusClass(status: string): string {
  return `builder-event-manager-status builder-event-manager-status-${normalizeEventStatus(status)}`;
}

function EventManagerPreview({
  settings,
  theme,
  themePalette,
}: {
  settings: Record<string, string>;
  theme?: import("@/lib/builder-template").BuilderTheme;
  themePalette?: import("@/components/builder/builder-utils").CrmThemePalette;
}) {
  const accent = settings.accentColor || "#0f4f8f";
  const viewBaseUrl = String(settings.viewPageUrl || "").trim();
  const showStatus = (settings.showStatus ?? "true") !== "false";
  const showDate = (settings.showDate ?? "true") !== "false";
  const showLocation = (settings.showLocation ?? "true") !== "false";
  const showDelete = (settings.showDelete ?? "true") !== "false";

  const [events, setEvents] = useState<EventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<EventFormValues>(EMPTY_EVENT_FORM);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<EventRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [repeat, setRepeat] = useState<EventRepeatForm>(EMPTY_EVENT_REPEAT);
  const [overrides, setOverrides] = useState<RecurrenceOverride[]>([]);
  const [changingDate, setChangingDate] = useState<string | null>(null);
  const [categories, setCategories] = useState<EventCategoryRecord[]>([]);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [newCategory, setNewCategory] = useState({ name: "", color: EVENT_CATEGORY_DEFAULT_COLORS[0] });
  const [categoryBusy, setCategoryBusy] = useState(false);
  // Harvest PDF is a platform-login tool (task 86bbztj0e): the probe answers
  // only for a platform session, so a club admin never sees the button.
  const [harvestAvailable, setHarvestAvailable] = useState(false);
  const [harvestOpen, setHarvestOpen] = useState(false);
  // The form renders BELOW the table, so on a long list Edit opened it
  // off-screen and read as doing nothing, and a save left the admin at the
  // bottom of the page (task 86bchh04f). Each request carries a fresh number
  // so a second Edit while the form is already open still moves the page.
  const [focusRequest, setFocusRequest] = useState<{ target: "form" | "table"; seq: number } | null>(null);
  const moduleTopRef = useRef<HTMLHeadingElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  // Dates and times in the form are read in the EVENT's zone, so a repeat
  // stays at 8:30am local across a clock change and an admin travelling
  // elsewhere still types the club's own times.
  const formZone = eventTimeZone({ timezone: form.timezone });

  function loadEvents() {
    setLoading(true);
    setLoadError("");
    fetch("/api/events?limit=200", { credentials: "include", headers: getCrmProjectHeaders() })
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!r.ok) throw new Error(readApiErrorMessage(d, `Failed to load events (${r.status})`));
        const list = (d?.events ?? d?.data ?? []) as EventRecord[];
        setEvents(Array.isArray(list) ? list : []);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Failed to load events."))
      .finally(() => setLoading(false));
  }

  function loadCategories() {
    fetch("/api/event-categories", { credentials: "include", headers: getCrmProjectHeaders() })
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!r.ok) throw new Error(readApiErrorMessage(d, `Failed to load venues (${r.status})`));
        const list = (d?.categories ?? d?.data ?? []) as EventCategoryRecord[];
        setCategories(Array.isArray(list) ? list : []);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Failed to load venues."));
  }

  useEffect(() => {
    loadEvents();
    loadCategories();
    fetch("/api/event-harvest/available", { credentials: "include", headers: getCrmProjectHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setHarvestAvailable(Boolean((d?.data ?? d)?.available)))
      .catch(() => setHarvestAvailable(false));
  }, []);

  // Runs after the render that mounted (or unmounted) the form, so the element
  // being scrolled to exists. Focus first without scrolling, then scroll once,
  // so the browser does not jump and then animate from the wrong place.
  useEffect(() => {
    if (!focusRequest) return;
    const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const behavior: ScrollBehavior = reduceMotion ? "auto" : "smooth";
    if (focusRequest.target === "form") {
      titleInputRef.current?.focus({ preventScroll: true });
      formRef.current?.scrollIntoView?.({ behavior, block: "start" });
    } else {
      moduleTopRef.current?.focus({ preventScroll: true });
      moduleTopRef.current?.scrollIntoView?.({ behavior, block: "start" });
    }
  }, [focusRequest]);

  /**
   * One request per change, then the list read back — so what the admin sees
   * is what saved, never what they typed.
   */
  async function categoryRequest(url: string, method: string, body?: unknown) {
    setCategoryBusy(true);
    setErrorMsg("");
    try {
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: { "Content-Type": "application/json", ...getCrmProjectHeaders() },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(readApiErrorMessage(data, "Could not save the venue."));
      return true;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not save the venue.");
      return false;
    } finally {
      loadCategories();
      setCategoryBusy(false);
    }
  }

  async function addCategory() {
    const name = newCategory.name.trim();
    if (!name) { setErrorMsg("Give the venue or category a name."); return; }
    const sortOrder = categories.reduce((max, c) => Math.max(max, c.sortOrder), 0) + 1;
    if (await categoryRequest("/api/event-categories", "POST", { name, color: newCategory.color, sortOrder })) {
      setNewCategory({ name: "", color: EVENT_CATEGORY_DEFAULT_COLORS[(categories.length + 1) % EVENT_CATEGORY_DEFAULT_COLORS.length] });
    }
  }

  function setField(key: string, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function closeForm() {
    setFormOpen(false);
    setEditId(null);
    setForm(EMPTY_EVENT_FORM);
    setRepeat(EMPTY_EVENT_REPEAT);
    setOverrides([]);
    setChangingDate(null);
    setErrorMsg("");
  }

  function startCreate() {
    setEditId(null);
    setForm({ ...EMPTY_EVENT_FORM, timezone: localTimeZoneName() });
    setRepeat(EMPTY_EVENT_REPEAT);
    setOverrides([]);
    setChangingDate(null);
    setErrorMsg("");
    setStatusMsg("");
    setFormOpen(true);
  }

  function startEdit(event: EventRecord) {
    const allDay = Boolean(event.allDay);
    const zone = eventTimeZone(event);
    setEditId(event.id);
    setForm({
      title: event.title ?? "",
      slug: event.slug ?? "",
      status: event.status || "draft",
      startsAt: isoToZonedInput(event.startsAt, zone, allDay),
      endsAt: isoToZonedInput(event.endsAt, zone, allDay),
      allDay: allDay ? "true" : "false",
      timezone: event.timezone ?? "",
      locationName: event.locationName ?? "",
      locationAddress: event.locationAddress ?? "",
      locationUrl: event.locationUrl ?? "",
      imageUrl: event.imageUrl ?? "",
      imageAlt: event.imageAlt ?? "",
      url: event.url ?? "",
      excerpt: event.excerpt ?? "",
      description: event.description ?? "",
      organizerName: event.organizerName ?? "",
      organizerContact: event.organizerContact ?? "",
      seoTitle: event.seoTitle ?? "",
      seoDescription: event.seoDescription ?? "",
      featured: event.featured ? "true" : "false",
      instructor: event.instructor ?? "",
      categoryId: event.categoryId ?? "",
    });
    const rule = event.recurrence;
    setRepeat(rule
      ? { enabled: true, interval: rule.interval || 1, weekdays: [...rule.weekdays], until: rule.until || "" }
      : EMPTY_EVENT_REPEAT);
    setOverrides(Array.isArray(event.recurrenceOverrides) ? event.recurrenceOverrides : []);
    setChangingDate(null);
    setErrorMsg("");
    setStatusMsg("");
    setFormOpen(true);
    setFocusRequest((prev) => ({ target: "form", seq: (prev?.seq ?? 0) + 1 }));
  }

  /**
   * Switching All Day converts what is already typed rather than discarding
   * it: a date survives losing its clock, and gains midnight coming back.
   */
  function toggleAllDay(next: boolean) {
    setForm((prev) => ({
      ...prev,
      allDay: next ? "true" : "false",
      startsAt: prev.startsAt ? isoToZonedInput(zonedInputToIso(prev.startsAt, formZone), formZone, next) : "",
      endsAt: prev.endsAt ? isoToZonedInput(zonedInputToIso(prev.endsAt, formZone), formZone, next) : "",
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) { setErrorMsg("Event name is required."); return; }
    const startsAt = zonedInputToIso(form.startsAt, formZone);
    const endsAt = zonedInputToIso(form.endsAt, formZone);
    // An end before its start is the one date mistake worth refusing: it makes
    // every calendar view render the event backwards or not at all.
    if (startsAt && endsAt && Date.parse(endsAt) < Date.parse(startsAt)) {
      setErrorMsg("The end of an event cannot come before its start.");
      return;
    }
    if (repeat.enabled) {
      if (!startsAt) { setErrorMsg("A repeating event needs a start date — the first day it happens."); return; }
      if (!repeat.weekdays.length) { setErrorMsg("Pick at least one day of the week for the event to repeat on."); return; }
      if (!isValidTimeZone(form.timezone)) {
        setErrorMsg("A repeating event needs a real time zone, such as America/New_York, so its time stays put when the clocks change.");
        return;
      }
      if (repeat.until && repeat.until < form.startsAt.slice(0, 10)) {
        setErrorMsg("The repeat end date is before the event starts.");
        return;
      }
    }
    setSaving(true);
    setErrorMsg("");
    setStatusMsg("");
    const payload = {
      title: form.title.trim(),
      slug: form.slug.trim() || textToSlug(form.title.trim()),
      status: form.status || "draft",
      startsAt,
      endsAt,
      allDay: form.allDay === "true",
      timezone: form.timezone.trim(),
      locationName: form.locationName.trim(),
      locationAddress: form.locationAddress.trim(),
      locationUrl: form.locationUrl.trim(),
      imageUrl: form.imageUrl.trim(),
      imageAlt: form.imageAlt.trim(),
      url: form.url.trim(),
      excerpt: form.excerpt.trim(),
      description: form.description || "",
      organizerName: form.organizerName.trim(),
      organizerContact: form.organizerContact.trim(),
      seoTitle: form.seoTitle.trim(),
      seoDescription: form.seoDescription.trim(),
      featured: form.featured === "true",
      instructor: form.instructor.trim(),
      categoryId: form.categoryId,
      recurrence: repeat.enabled
        ? { freq: "weekly", interval: repeat.interval, weekdays: repeat.weekdays, until: repeat.until || null }
        : null,
      // Turning Repeat off drops the single-date changes with it: they belong
      // to dates that no longer exist.
      recurrenceOverrides: repeat.enabled ? overrides : [],
    };
    try {
      const res = await fetch(
        editId ? `/api/events/${encodeURIComponent(editId)}` : "/api/events",
        {
          method: editId ? "PUT" : "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", ...getCrmProjectHeaders() },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(readApiErrorMessage(data, editId ? "Failed to update event." : "Failed to create event."));
      setStatusMsg(editId ? "Event updated." : "Event created.");
      closeForm();
      loadEvents();
      // Back to the top of the table, where the notice above just appeared.
      // Only on success: a refused save keeps the admin on the form's error.
      setFocusRequest((prev) => ({ target: "table", seq: (prev?.seq ?? 0) + 1 }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(deleteTarget.id)}`, {
        method: "DELETE",
        credentials: "include",
        headers: getCrmProjectHeaders(),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(readApiErrorMessage(data, "Failed to delete event."));
      }
      if (editId === deleteTarget.id) closeForm();
      setDeleteTarget(null);
      setStatusMsg("Event deleted.");
      loadEvents();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete event.");
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const isAllDay = form.allDay === "true";
  const dateInputType = isAllDay ? "date" : "datetime-local";

  function toggleRepeat(enabled: boolean) {
    setRepeat((prev) => {
      if (!enabled) return { ...prev, enabled: false };
      // Starting from the start date's own weekday is what "repeat weekly"
      // means to anyone who has used a calendar app.
      const firstDay = /^\d{4}-\d{2}-\d{2}/.test(form.startsAt)
        ? new Date(`${form.startsAt.slice(0, 10)}T12:00:00Z`).getUTCDay()
        : null;
      const weekdays = prev.weekdays.length ? prev.weekdays : (firstDay === null ? [] : [firstDay]);
      return { ...prev, enabled: true, weekdays };
    });
  }

  function toggleRepeatDay(day: number) {
    setRepeat((prev) => ({
      ...prev,
      weekdays: prev.weekdays.includes(day)
        ? prev.weekdays.filter((d) => d !== day)
        : [...prev.weekdays, day].sort((a, b) => a - b),
    }));
  }

  const repeatPreview = (() => {
    if (!formOpen || !repeat.enabled) return null;
    const startIso = zonedInputToIso(form.startsAt, formZone);
    if (!startIso) return { dates: [], reason: "Set a start date to see the dates this event repeats on." };
    if (!repeat.weekdays.length) return { dates: [], reason: "Pick at least one day to see the dates this event repeats on." };
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const from = Math.max(today.getTime(), Date.parse(startIso) - 1);
    const dates = expandOccurrences({
      id: "preview",
      startsAt: startIso,
      endsAt: zonedInputToIso(form.endsAt, formZone),
      allDay: isAllDay,
      timezone: formZone,
      recurrence: { freq: "weekly", interval: repeat.interval, weekdays: repeat.weekdays, until: repeat.until || null },
      recurrenceOverrides: overrides,
    }, from, from + EVENT_REPEAT_PREVIEW_WEEKS * 7 * 86400000).slice(0, EVENT_REPEAT_PREVIEW_MAX);
    // An empty list says why, or it reads as the feature being broken.
    const reason = dates.length
      ? ""
      : `No dates in the next ${EVENT_REPEAT_PREVIEW_WEEKS} weeks${repeat.until ? ` — the repeat ends ${formatOccurrenceDate(repeat.until, undefined, true)}` : ""}.`;
    return { dates, reason };
  })();

  const repeatSection = (
    <fieldset className="builder-event-manager-repeat">
      <legend className="builder-event-manager-label">Repeat</legend>
      <div className="builder-event-manager-field-row">
        <div className="builder-event-manager-field">
          <select
            id="event-repeat"
            aria-label="Repeat"
            className="builder-event-manager-input"
            value={repeat.enabled ? "weekly" : "none"}
            onChange={(e) => toggleRepeat(e.target.value === "weekly")}
          >
            <option value="none">Does not repeat</option>
            <option value="weekly">Weekly</option>
          </select>
        </div>
        {repeat.enabled ? (
          <div className="builder-event-manager-field">
            <select
              id="event-repeat-interval"
              aria-label="How often"
              className="builder-event-manager-input"
              value={String(repeat.interval)}
              onChange={(e) => setRepeat((prev) => ({ ...prev, interval: Number(e.target.value) || 1 }))}
            >
              <option value="1">Every week</option>
              <option value="2">Every 2 weeks</option>
              <option value="3">Every 3 weeks</option>
              <option value="4">Every 4 weeks</option>
            </select>
          </div>
        ) : null}
        {repeat.enabled ? (
          <div className="builder-event-manager-field">
            <label className="builder-event-manager-label" htmlFor="event-repeat-until">Until (Optional)</label>
            <input
              id="event-repeat-until"
              className="builder-event-manager-input"
              type="date"
              value={repeat.until}
              onChange={(e) => setRepeat((prev) => ({ ...prev, until: e.target.value }))}
            />
          </div>
        ) : null}
      </div>

      {repeat.enabled ? (
        <>
          <div className="builder-event-manager-repeat-days" role="group" aria-label="Repeat on">
            {EVENT_REPEAT_DAY_ORDER.map((day) => {
              const on = repeat.weekdays.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  className={`builder-event-manager-repeat-day${on ? " is-on" : ""}`}
                  aria-pressed={on}
                  onClick={() => toggleRepeatDay(day)}
                  style={on ? { background: accent, borderColor: accent } : undefined}
                >
                  {WEEKDAY_SHORT[day]}
                </button>
              );
            })}
          </div>
          <p className="builder-event-manager-hint">
            {describeRecurrence({ freq: "weekly", interval: repeat.interval, weekdays: repeat.weekdays, until: repeat.until || null }) || "Pick the days it happens on."}
            {" · "}Times are {formZone.replace(/_/g, " ")} time.
          </p>

          <div className="builder-event-manager-dates">
            <div className="builder-event-manager-label">Upcoming dates</div>
            {repeatPreview && repeatPreview.reason ? (
              <p className="builder-event-manager-hint">{repeatPreview.reason}</p>
            ) : null}
            {repeatPreview && repeatPreview.dates.length ? (
              <ul className="builder-event-manager-date-list">
                {repeatPreview.dates.map((occ) => {
                  const entry = overrides.find((o) => o.date === occ.date);
                  const editing = changingDate === occ.date;
                  return (
                    <li
                      key={occ.date}
                      className={`builder-event-manager-date${occ.cancelled ? " is-cancelled" : ""}${occ.changed && !occ.cancelled ? " is-changed" : ""}`}
                    >
                      <div className="builder-event-manager-date-line">
                        <span className="builder-event-manager-date-day">{formatOccurrenceDate(occ.date)}</span>
                        <span className="builder-event-manager-date-time">
                          {formatTimeRange(occ.startsAt, occ.endsAt, formZone, occ.allDay)}
                        </span>
                        {occ.cancelled ? <span className="builder-event-manager-date-badge">Cancelled</span> : null}
                        {occ.changed && !occ.cancelled ? <span className="builder-event-manager-date-badge">Changed</span> : null}
                        {occ.instructor ? <span className="builder-event-manager-date-note">with {occ.instructor}</span> : null}
                        {occ.note ? <span className="builder-event-manager-date-note">{occ.note}</span> : null}
                        <span className="builder-event-manager-date-actions">
                          {occ.cancelled ? (
                            <button type="button" className="btn btn-ghost tiny-btn" onClick={() => setOverrides((l) => applyEventOverride(l, occ.date, { cancelled: false }))}>
                              Restore
                            </button>
                          ) : (
                            <>
                              {!isAllDay ? (
                                <button type="button" className="btn btn-ghost tiny-btn" onClick={() => setChangingDate(editing ? null : occ.date)}>
                                  {editing ? "Done" : "Change"}
                                </button>
                              ) : null}
                              <button type="button" className="btn btn-ghost tiny-btn" onClick={() => setOverrides((l) => applyEventOverride(l, occ.date, { cancelled: true }))}>
                                Cancel date
                              </button>
                            </>
                          )}
                          {entry && !occ.cancelled ? (
                            <button
                              type="button"
                              className="btn btn-ghost tiny-btn"
                              onClick={() => { setOverrides((l) => applyEventOverride(l, occ.date, null)); setChangingDate(null); }}
                            >
                              Undo change
                            </button>
                          ) : null}
                        </span>
                      </div>
                      {editing && !occ.cancelled ? (
                        <div className="builder-event-manager-date-edit">
                          <label className="builder-event-manager-label">
                            Starts
                            <input
                              type="time"
                              className="builder-event-manager-input"
                              value={entry?.startTime || isoToZonedInput(occ.startsAt, formZone).slice(11)}
                              onChange={(e) => setOverrides((l) => applyEventOverride(l, occ.date, { startTime: e.target.value }))}
                            />
                          </label>
                          <label className="builder-event-manager-label">
                            Ends
                            <input
                              type="time"
                              className="builder-event-manager-input"
                              value={entry?.endTime || (occ.endsAt ? isoToZonedInput(occ.endsAt, formZone).slice(11) : "")}
                              onChange={(e) => setOverrides((l) => applyEventOverride(l, occ.date, { endTime: e.target.value }))}
                            />
                          </label>
                          <label className="builder-event-manager-label">
                            Instructor This Date
                            <input
                              className="builder-event-manager-input"
                              value={entry?.instructor || ""}
                              placeholder={form.instructor || "Substitute"}
                              onChange={(e) => setOverrides((l) => applyEventOverride(l, occ.date, { instructor: e.target.value }))}
                            />
                          </label>
                          <label className="builder-event-manager-label">
                            Note for This Date
                            <input
                              className="builder-event-manager-input"
                              value={entry?.note || ""}
                              placeholder="e.g. Moved to Court 4"
                              onChange={(e) => setOverrides((l) => applyEventOverride(l, occ.date, { note: e.target.value }))}
                            />
                          </label>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        </>
      ) : null}
    </fieldset>
  );

  const eventForm = formOpen ? (
    <form ref={formRef} className="builder-event-manager-form" onSubmit={handleSubmit}>
      <h3 className="builder-event-manager-form-title">{editId ? "Edit Event" : "New Event"}</h3>

      <div className="builder-event-manager-field">
        <label className="builder-event-manager-label" htmlFor="event-title">Event Name *</label>
        <input
          ref={titleInputRef}
          id="event-title"
          className="builder-event-manager-input"
          value={form.title}
          onChange={(e) => {
            const next = e.target.value;
            setForm((f) => ({ ...f, title: next, slug: f.slug || textToSlug(next) }));
          }}
        />
      </div>

      <div className="builder-event-manager-field-row">
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-slug">Slug</label>
          <input
            id="event-slug"
            className="builder-event-manager-input"
            value={form.slug}
            onChange={(e) => setField("slug", e.target.value)}
          />
        </div>
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-status">Status</label>
          <select
            id="event-status"
            className="builder-event-manager-input"
            value={form.status}
            onChange={(e) => setField("status", e.target.value)}
          >
            {EVENT_STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="builder-event-manager-field-row">
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-instructor">Instructor</label>
          <input
            id="event-instructor"
            className="builder-event-manager-input"
            value={form.instructor}
            onChange={(e) => setField("instructor", e.target.value)}
            placeholder="e.g. Wayne L"
          />
        </div>
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-category">Venue / Category</label>
          <div className="builder-event-manager-category-pick">
            <span
              className="builder-event-manager-swatch"
              aria-hidden="true"
              style={{ background: categoryById.get(form.categoryId)?.color || "transparent" }}
            />
            <select
              id="event-category"
              className="builder-event-manager-input"
              value={categoryById.has(form.categoryId) ? form.categoryId : ""}
              onChange={(e) => setField("categoryId", e.target.value)}
            >
              <option value="">{categories.length ? "No category" : "No venues yet — add them with Venues"}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="builder-event-manager-field-row">
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-starts">Starts</label>
          <input
            id="event-starts"
            className="builder-event-manager-input"
            type={dateInputType}
            value={form.startsAt}
            onChange={(e) => setField("startsAt", e.target.value)}
          />
        </div>
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-ends">Ends</label>
          <input
            id="event-ends"
            className="builder-event-manager-input"
            type={dateInputType}
            value={form.endsAt}
            onChange={(e) => setField("endsAt", e.target.value)}
          />
        </div>
      </div>

      <div className="builder-event-manager-field-row">
        <label className="builder-event-manager-check">
          <input
            type="checkbox"
            checked={isAllDay}
            onChange={(e) => toggleAllDay(e.target.checked)}
          />
          <span>All Day</span>
        </label>
        <label className="builder-event-manager-check">
          <input
            type="checkbox"
            checked={form.featured === "true"}
            onChange={(e) => setField("featured", e.target.checked ? "true" : "false")}
          />
          <span>Featured</span>
        </label>
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-timezone">Time Zone</label>
          <input
            id="event-timezone"
            className="builder-event-manager-input"
            value={form.timezone}
            onChange={(e) => setField("timezone", e.target.value)}
            placeholder="America/New_York"
            list="event-timezone-suggestions"
          />
          <datalist id="event-timezone-suggestions">
            {EVENT_TIME_ZONE_SUGGESTIONS.map((zone) => <option key={zone} value={zone} />)}
          </datalist>
        </div>
      </div>

      {repeatSection}

      <div className="builder-event-manager-field-row">
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-location-name">Location</label>
          <input
            id="event-location-name"
            className="builder-event-manager-input"
            value={form.locationName}
            onChange={(e) => setField("locationName", e.target.value)}
            placeholder="Center Court"
          />
        </div>
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-location-address">Address</label>
          <input
            id="event-location-address"
            className="builder-event-manager-input"
            value={form.locationAddress}
            onChange={(e) => setField("locationAddress", e.target.value)}
          />
        </div>
      </div>

      <div className="builder-event-manager-field-row">
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-location-url">Map Link</label>
          <input
            id="event-location-url"
            className="builder-event-manager-input"
            value={form.locationUrl}
            onChange={(e) => setField("locationUrl", e.target.value)}
            placeholder="https://…"
          />
        </div>
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-url">Event Link</label>
          <input
            id="event-url"
            className="builder-event-manager-input"
            value={form.url}
            onChange={(e) => setField("url", e.target.value)}
            placeholder="Tickets or registration"
          />
        </div>
      </div>

      <div className="builder-event-manager-field">
        <label className="builder-event-manager-label">Image</label>
        <BuilderImagePickerField
          value={form.imageUrl}
          onChange={(url) => setField("imageUrl", url)}
          placeholder="https://…"
        />
      </div>

      {form.imageUrl ? (
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-image-alt">Image Alt Text</label>
          <input
            id="event-image-alt"
            className="builder-event-manager-input"
            value={form.imageAlt}
            onChange={(e) => setField("imageAlt", e.target.value)}
            placeholder="What the picture shows"
          />
        </div>
      ) : null}

      <div className="builder-event-manager-field">
        <label className="builder-event-manager-label" htmlFor="event-excerpt">Summary</label>
        <textarea
          id="event-excerpt"
          className="builder-event-manager-input builder-event-manager-textarea"
          value={form.excerpt}
          onChange={(e) => setField("excerpt", e.target.value)}
          placeholder="One or two lines for calendar cards"
        />
      </div>

      <div className="builder-event-manager-field">
        <label className="builder-event-manager-label">Description</label>
        <BuilderRichTextEditor
          value={form.description}
          onChange={(html) => setField("description", html)}
          placeholder="Full event details…"
        />
      </div>

      <div className="builder-event-manager-field-row">
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-organizer">Organizer</label>
          <input
            id="event-organizer"
            className="builder-event-manager-input"
            value={form.organizerName}
            onChange={(e) => setField("organizerName", e.target.value)}
          />
        </div>
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-organizer-contact">Organizer Contact</label>
          <input
            id="event-organizer-contact"
            className="builder-event-manager-input"
            value={form.organizerContact}
            onChange={(e) => setField("organizerContact", e.target.value)}
            placeholder="Email or phone"
          />
        </div>
      </div>

      <div className="builder-event-manager-field-row">
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-seo-title">SEO Title</label>
          <input
            id="event-seo-title"
            className="builder-event-manager-input"
            value={form.seoTitle}
            onChange={(e) => setField("seoTitle", e.target.value)}
          />
        </div>
        <div className="builder-event-manager-field">
          <label className="builder-event-manager-label" htmlFor="event-seo-description">SEO Description</label>
          <input
            id="event-seo-description"
            className="builder-event-manager-input"
            value={form.seoDescription}
            onChange={(e) => setField("seoDescription", e.target.value)}
          />
        </div>
      </div>

      {errorMsg ? <div className="builder-event-manager-error">{errorMsg}</div> : null}

      <div className="builder-event-manager-form-actions">
        <button type="button" className="btn btn-ghost" onClick={closeForm} disabled={saving}>Cancel</button>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={saving}
          style={{ background: accent, borderColor: accent }}
        >
          {saving ? "Saving…" : editId ? "Update Event" : "Create Event"}
        </button>
      </div>
    </form>
  ) : null;

  const columnCount = 1 + (showStatus ? 1 : 0) + (showDate ? 1 : 0) + (showLocation ? 1 : 0) + 1;

  return (
    <div
      className="builder-event-manager-module builder-admin-data-table-module"
      style={getAdminDataTableThemeStyle(themePalette, theme)}
    >
      {/* tabIndex -1: focusable from code after a save, never a Tab stop. */}
      <h2 ref={moduleTopRef} tabIndex={-1} className="builder-admin-data-table-title">Events</h2>

      {statusMsg ? <div className="builder-event-manager-notice">{statusMsg}</div> : null}
      {loadError ? <div className="builder-event-manager-error">{loadError}</div> : null}
      {errorMsg && !formOpen ? <div className="builder-event-manager-error">{errorMsg}</div> : null}

      {harvestOpen && harvestAvailable ? (
        <BuilderEventHarvest
          accent={accent}
          categories={categories}
          headers={() => getCrmProjectHeaders()}
          onClose={() => setHarvestOpen(false)}
          onCreated={() => { loadEvents(); loadCategories(); }}
        />
      ) : null}

      {categoriesOpen ? (
        <div className="builder-event-manager-categories">
          <h3 className="builder-event-manager-form-title">Venues &amp; categories</h3>
          <p className="builder-event-manager-hint">
            Each event can belong to one. The public calendar colours events by it and shows the names as a key.
          </p>
          {categories.length ? (
            <ul className="builder-event-manager-category-list">
              {categories.map((c) => (
                // Keyed on what was saved, so a row whose save failed or changed
                // re-mounts showing the stored values rather than the typed ones.
                <li key={`${c.id}:${c.name}:${c.color}`} className="builder-event-manager-category">
                  <input
                    type="color"
                    aria-label={`Colour for ${c.name}`}
                    className="builder-event-manager-color"
                    defaultValue={c.color || "#888888"}
                    disabled={categoryBusy}
                    onBlur={(e) => { if (e.target.value !== c.color) categoryRequest(`/api/event-categories/${encodeURIComponent(c.id)}`, "PUT", { color: e.target.value }); }}
                  />
                  <input
                    aria-label="Name"
                    className="builder-event-manager-input"
                    defaultValue={c.name}
                    disabled={categoryBusy}
                    onBlur={(e) => {
                      const name = e.target.value.trim();
                      if (name && name !== c.name) categoryRequest(`/api/event-categories/${encodeURIComponent(c.id)}`, "PUT", { name });
                      else e.target.value = c.name;
                    }}
                  />
                  <span className="builder-event-manager-category-count">
                    {(() => {
                      const n = events.filter((ev) => ev.categoryId === c.id).length;
                      return `${n} event${n === 1 ? "" : "s"}`;
                    })()}
                  </span>
                  <AdminTableIconButton
                    icon="delete"
                    label={`Delete ${c.name}`}
                    danger
                    onClick={() => {
                      const n = events.filter((ev) => ev.categoryId === c.id).length;
                      const ok = window.confirm(n
                        ? `Delete "${c.name}"? Its ${n} event${n === 1 ? "" : "s"} will stay, with no venue.`
                        : `Delete "${c.name}"?`);
                      if (ok) categoryRequest(`/api/event-categories/${encodeURIComponent(c.id)}`, "DELETE");
                    }}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="builder-event-manager-hint">No venues or categories yet. Add the first one below.</p>
          )}
          <div className="builder-event-manager-category builder-event-manager-category-new">
            <input
              type="color"
              aria-label="Colour for the new venue"
              className="builder-event-manager-color"
              value={newCategory.color}
              onChange={(e) => setNewCategory((v) => ({ ...v, color: e.target.value }))}
            />
            <input
              aria-label="New venue or category name"
              className="builder-event-manager-input"
              placeholder="e.g. Delray Swim & Tennis Club"
              value={newCategory.name}
              onChange={(e) => setNewCategory((v) => ({ ...v, name: e.target.value }))}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCategory(); } }}
            />
            <button type="button" className="btn tiny-btn" disabled={categoryBusy} onClick={addCategory}>Add</button>
          </div>
        </div>
      ) : null}

      <div className="builder-admin-data-table-wrap">
        <table className="builder-admin-data-table">
          <thead>
            {/*
              * The Add button lives in the FILTER row, not the header row —
              * the same place the CRM contacts table puts "Add Contact". The
              * header row is dark, so a button there renders black on black
              * and reads as a fifth column heading rather than a control.
              */}
            <tr className="builder-admin-data-table-filter-row table-filter-row">
              {/* Venues sits at the far left of the filter row: the actions
                * column is sized for one button, and a second one there was
                * cut off at 1280px (task 86bbzt25g). */}
              <th>
                <button
                  type="button"
                  className="btn btn-ghost tiny-btn"
                  aria-expanded={categoriesOpen}
                  onClick={() => setCategoriesOpen((v) => !v)}
                >
                  Venues
                </button>
                {harvestAvailable ? (
                  <button
                    type="button"
                    className="btn btn-ghost tiny-btn"
                    aria-expanded={harvestOpen}
                    onClick={() => setHarvestOpen((v) => !v)}
                  >
                    Harvest PDF
                  </button>
                ) : null}
              </th>
              {showStatus ? <th /> : null}
              {showDate ? <th /> : null}
              {showLocation ? <th /> : null}
              <th className="builder-admin-data-table-actions-col actions-col">
                <button type="button" className="btn tiny-btn" onClick={startCreate}>Add Event</button>
              </th>
            </tr>
            <tr className="builder-admin-data-table-header-row">
              <th>Event</th>
              {showStatus ? <th>Status</th> : null}
              {showDate ? <th>When</th> : null}
              {showLocation ? <th>Where</th> : null}
              <th className="builder-admin-data-table-actions-col actions-col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={columnCount} className="builder-admin-data-table-empty">Loading events…</td>
              </tr>
            ) : events.length === 0 ? (
              <tr>
                <td colSpan={columnCount} className="builder-admin-data-table-empty">
                  No events yet. Choose Add Event to create your first one.
                </td>
              </tr>
            ) : events.map((event) => {
              const viewHref = viewBaseUrl && event.slug
                ? `${viewBaseUrl}${viewBaseUrl.includes("?") ? "&" : "?"}event=${encodeURIComponent(event.slug)}`
                : undefined;
              return (
                <tr key={event.id}>
                  <td className="builder-admin-data-table-cell">
                    <span className="builder-event-manager-title">
                      {categoryById.get(event.categoryId || "") ? (
                        <span
                          className="builder-event-manager-swatch"
                          title={categoryById.get(event.categoryId || "")!.name}
                          style={{ background: categoryById.get(event.categoryId || "")!.color || "transparent" }}
                        />
                      ) : null}
                      {event.title || "Untitled event"}
                    </span>
                    {event.instructor ? <span className="builder-event-manager-when-sub">{event.instructor}</span> : null}
                    {event.featured ? <span className="builder-event-manager-featured">Featured</span> : null}
                  </td>
                  {showStatus ? (
                    <td className="builder-admin-data-table-cell">
                      <span className={eventStatusClass(event.status)}>{event.status || "draft"}</span>
                    </td>
                  ) : null}
                  {showDate ? (
                    <td className="builder-admin-data-table-cell builder-admin-data-table-date">
                      {event.recurrence ? (
                        <>
                          <span className="builder-event-manager-when-rule">{describeRecurrence(event.recurrence)}</span>
                          <span className="builder-event-manager-when-sub">
                            {formatTimeRange(event.startsAt, event.endsAt, eventTimeZone(event), event.allDay)}
                          </span>
                        </>
                      ) : formatEventWhen(event)}
                    </td>
                  ) : null}
                  {showLocation ? (
                    <td className="builder-admin-data-table-cell">{event.locationName || "—"}</td>
                  ) : null}
                  <td className="builder-admin-data-table-actions">
                    <div className="table-actions-row" role="group">
                      <AdminTableIconButton
                        icon="view"
                        label="View"
                        href={viewHref}
                        linkTarget="_blank"
                        disabled={!viewHref}
                        onClick={!viewHref ? () => {} : undefined}
                      />
                      <AdminTableIconButton icon="edit" label="Edit" onClick={() => startEdit(event)} />
                      {showDelete ? (
                        <AdminTableIconButton
                          icon="delete"
                          label="Delete"
                          danger
                          onClick={() => setDeleteTarget(event)}
                        />
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {eventForm}

      {deleteTarget ? (
        <BuilderBodyPortal>
          <div className="crm-contacts-modal-overlay" onClick={() => !deleting && setDeleteTarget(null)}>
            <div className="crm-contacts-modal" onClick={(e) => e.stopPropagation()}>
              <div className="crm-contacts-modal-header">
                <strong>Delete Event</strong>
                <button type="button" className="crm-contacts-modal-close" onClick={() => setDeleteTarget(null)} disabled={deleting}>✕</button>
              </div>
              <div className="crm-contacts-modal-body">
                <p className="builder-admin-data-table-delete-copy">
                  Delete <strong>{deleteTarget.title || "this event"}</strong>? This cannot be undone.
                  To take an event off the calendar without losing it, set its status to Cancelled instead.
                </p>
              </div>
              <div className="crm-contacts-modal-footer">
                <button type="button" className="crm-contacts-modal-btn" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</button>
                <button type="button" className="crm-contacts-modal-btn crm-contacts-modal-btn-danger" onClick={confirmDelete} disabled={deleting}>
                  {deleting ? "Deleting…" : "Delete Event"}
                </button>
              </div>
            </div>
          </div>
        </BuilderBodyPortal>
      ) : null}
    </div>
  );
}

function BlogCategoryManagerPreview({ settings }: { settings: Record<string, string> }) {
  const accent = settings.accentColor || "#0f4f8f";
  const showDescription = settings.showDescription !== "false";
  const showColor = settings.showColor !== "false";
  const showSortOrder = settings.showSortOrder === "true";
  const showDelete = settings.showDelete !== "false";

  const [cats, setCats] = useState<(BlogCategory & { description?: string; color?: string; sortOrder?: number })[]>([]);
  const [loading, setLoading] = useState(true);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<CategoryFormValues>({ name: "", slug: "", description: "", color: "#3b82f6", sortOrder: "0" });
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [saving, setSaving] = useState(false);

  const headers = { ...getCrmProjectHeaders(), "Content-Type": "application/json" };

  function loadCats() {
    fetch("/api/blog/categories", { credentials: "include", headers: getCrmProjectHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (Array.isArray(d?.categories)) setCats(d.categories); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }

  useEffect(() => { loadCats(); }, []);

  function resetForm() {
    setEditId(null);
    setForm({ name: "", slug: "", description: "", color: "#3b82f6", sortOrder: "0" });
    setStatusMsg("");
    setErrorMsg("");
  }

  function startEdit(cat: typeof cats[number]) {
    setEditId(cat.id);
    setForm({
      name: cat.name,
      slug: cat.slug,
      description: cat.description || "",
      color: cat.color || "#3b82f6",
      sortOrder: String(cat.sortOrder ?? 0),
    });
    setStatusMsg("");
    setErrorMsg("");
  }

  async function handleDelete(id: string, name: string) {
    if (!window.confirm(`Delete category "${name}"? This will not delete posts in this category.`)) return;
    const r = await fetch(`/api/blog/categories/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "include", headers: getCrmProjectHeaders() });
    if (r.ok) { loadCats(); if (editId === id) resetForm(); }
    else setErrorMsg("Failed to delete category.");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setErrorMsg("Name is required."); return; }
    setSaving(true);
    setErrorMsg("");
    setStatusMsg("");
    const body = {
      name: form.name.trim(),
      slug: form.slug.trim() || textToSlug(form.name.trim()),
      description: form.description.trim(),
      color: form.color,
      sortOrder: parseInt(form.sortOrder || "0", 10) || 0,
    };
    const url = editId ? `/api/blog/categories/${encodeURIComponent(editId)}` : "/api/blog/categories";
    const method = editId ? "PUT" : "POST";
    try {
      const r = await fetch(url, { method, credentials: "include", headers, body: JSON.stringify(body) });
      const data = await r.json().catch(() => null);
      if (!r.ok) { setErrorMsg(data?.error?.message || "Save failed."); return; }
      setStatusMsg(editId ? "Category updated." : "Category created.");
      loadCats();
      resetForm();
    } catch {
      setErrorMsg("Network error.");
    } finally {
      setSaving(false);
    }
  }

  const fieldStyle: CSSProperties = { marginBottom: "0.75rem" };
  const labelStyle: CSSProperties = { display: "block", fontSize: "0.8125rem", fontWeight: 600, color: "#374151", marginBottom: "0.25rem" };
  const inputStyle: CSSProperties = { width: "100%", padding: "0.5rem 0.625rem", border: "1px solid #d1d5db", borderRadius: 6, fontSize: "0.875rem", boxSizing: "border-box" };

  return (
    <div style={{ fontFamily: "sans-serif" }}>
      {/* Category table */}
      {loading ? (
        <div style={{ padding: "1rem", color: "#888", textAlign: "center" }}>Loading…</div>
      ) : cats.length === 0 ? (
        <div style={{ padding: "1rem", color: "#888", textAlign: "center", border: "1px dashed #ccc", borderRadius: 8, marginBottom: "1.5rem" }}>
          No categories yet. Use the form below to add your first one.
        </div>
      ) : (
        <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, overflow: "hidden", marginBottom: "1.5rem" }}>
          <div style={{ display: "grid", gridTemplateColumns: `${showColor ? "28px " : ""}1fr auto${showDescription ? " 1fr" : ""}${showSortOrder ? " 48px" : ""} auto`, gap: "0 12px", padding: "7px 12px", background: "#f8fafc", borderBottom: "1px solid #e4ecf2", fontSize: "0.6875rem", fontWeight: 700, color: "#587592", textTransform: "uppercase", alignItems: "center" }}>
            {showColor ? <span></span> : null}
            <span>Name</span>
            <span>Slug</span>
            {showDescription ? <span>Description</span> : null}
            {showSortOrder ? <span>Sort</span> : null}
            <span>Actions</span>
          </div>
          {cats.map((cat, i) => (
            <div key={cat.id} style={{ display: "grid", gridTemplateColumns: `${showColor ? "28px " : ""}1fr auto${showDescription ? " 1fr" : ""}${showSortOrder ? " 48px" : ""} auto`, gap: "0 12px", padding: "8px 12px", borderBottom: i < cats.length - 1 ? "1px solid #f0f4f8" : undefined, alignItems: "center" }}>
              {showColor ? (
                <span style={{ width: 14, height: 14, borderRadius: "50%", background: cat.color || "#94a3b8", display: "inline-block", flexShrink: 0 }} />
              ) : null}
              <span style={{ fontSize: "0.875rem", fontWeight: 600, color: "#1a202c" }}>{cat.name}</span>
              <span style={{ fontSize: "0.8125rem", color: "#94a3b8" }}>{cat.slug}</span>
              {showDescription ? <span style={{ fontSize: "0.8125rem", color: "#718096" }}>{cat.description || ""}</span> : null}
              {showSortOrder ? <span style={{ fontSize: "0.8125rem", color: "#94a3b8", textAlign: "center" }}>{cat.sortOrder ?? 0}</span> : null}
              <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button type="button" onClick={() => startEdit(cat)} style={{ background: "none", border: "none", cursor: "pointer", color: accent, fontSize: "1rem", padding: 0 }} title="Edit">✎</button>
                {showDelete ? <button type="button" onClick={() => handleDelete(cat.id, cat.name)} style={{ background: "none", border: "none", cursor: "pointer", color: "#e53e3e", fontSize: "0.9rem", padding: 0 }} title="Delete">✕</button> : null}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit form */}
      <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: "1.25rem", background: "#fafbfc" }}>
        <h3 style={{ margin: "0 0 1rem", fontSize: "1rem", fontWeight: 700, color: "#1a202c" }}>
          {editId ? "Edit Category" : "New Category"}
        </h3>
        {errorMsg ? <div style={{ padding: "0.625rem", background: "#fff5f5", color: "#c53030", borderRadius: 6, marginBottom: "0.75rem", fontSize: "0.875rem" }}>{errorMsg}</div> : null}
        {statusMsg ? <div style={{ padding: "0.625rem", background: "#f0fff4", color: "#276749", borderRadius: 6, marginBottom: "0.75rem", fontSize: "0.875rem" }}>{statusMsg}</div> : null}
        <form onSubmit={handleSubmit}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 1rem" }}>
            <div style={fieldStyle}>
              <label style={labelStyle}>Name *</label>
              <input
                style={inputStyle}
                value={form.name}
                onChange={(e) => {
                  const n = e.target.value;
                  setForm((f) => ({ ...f, name: n, slug: f.slug || textToSlug(n) }));
                }}
                placeholder="Technology"
              />
            </div>
            <div style={fieldStyle}>
              <label style={labelStyle}>Slug</label>
              <input
                style={inputStyle}
                value={form.slug}
                onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))}
                placeholder="technology"
              />
            </div>
          </div>
          {showDescription ? (
            <div style={fieldStyle}>
              <label style={labelStyle}>Description</label>
              <input
                style={inputStyle}
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Optional description"
              />
            </div>
          ) : null}
          <div style={{ display: "flex", gap: "1rem", alignItems: "flex-end", flexWrap: "wrap" }}>
            {showColor ? (
              <label style={fieldStyle}>
                <span style={labelStyle}>Color</span>
                <input type="color" className="builder-color-wheel-input" title="Open the color picker" value={form.color} onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))} />
              </label>
            ) : null}
            {showSortOrder ? (
              <div style={fieldStyle}>
                <label style={labelStyle}>Sort Order</label>
                <input type="number" style={{ ...inputStyle, width: 80 }} value={form.sortOrder} onChange={(e) => setForm((f) => ({ ...f, sortOrder: e.target.value }))} />
              </div>
            ) : null}
            <div style={{ display: "flex", gap: "0.75rem", marginBottom: "0.75rem", marginLeft: "auto" }}>
              {editId ? (
                <button type="button" onClick={resetForm} style={{ padding: "0.5rem 1rem", border: "1px solid #d1d5db", borderRadius: 6, background: "#fff", color: "#718096", cursor: "pointer", fontSize: "0.875rem" }}>
                  Cancel
                </button>
              ) : null}
              <button
                type="submit"
                disabled={saving}
                style={{ padding: "0.5rem 1.25rem", border: "none", borderRadius: 6, background: accent, color: "#fff", fontWeight: 600, cursor: saving ? "not-allowed" : "pointer", fontSize: "0.875rem", opacity: saving ? 0.7 : 1 }}
              >
                {saving ? "Saving…" : editId ? "Update Category" : "Create Category"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

function BlogCategoryFilterPreview({ settings }: { settings: Record<string, string> }) {
  const [apiCats, setApiCats] = useState<BlogCategory[]>([]);

  useEffect(() => {
    fetch("/api/blog/categories", { credentials: "include", headers: getCrmProjectHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (Array.isArray(d?.categories)) setApiCats(d.categories as BlogCategory[]); })
      .catch(() => {});
  }, []);

  const layout = settings.layout || "pills";
  const showAll = settings.showAll !== "false";
  const allLabel = settings.allLabel || "All";
  const activeColor = settings.activeColor || "#0f4f8f";
  const activeBg = settings.activeBg || activeColor;
  const inactiveColor = settings.inactiveColor || "#587592";
  const inactiveBg = settings.inactiveBg || "#f0f4f8";
  const borderRadius = parseInt(settings.borderRadius || "20", 10) || 20;
  const fontSize = parseInt(settings.fontSize || "13", 10) || 13;
  const gap = parseInt(settings.gap || "8", 10) || 8;
  const alignment = settings.alignment || "left";
  const targetPageUrl = (settings.targetPageUrl || "").trim();
  const filterParam = (settings.filterParam || "category").trim();
  const justifyMap: Record<string, string> = { left: "flex-start", center: "center", right: "flex-end" };

  // Use real API categories; fall back to manually entered ones in settings
  let cats: Array<{ id: string; label: string; slug: string }> = [];
  if (apiCats.length > 0) {
    cats = apiCats.map((c) => ({ id: c.id, label: c.name, slug: c.slug }));
  } else {
    try {
      const parsed = JSON.parse(settings.categories || "[]");
      if (Array.isArray(parsed)) cats = parsed as typeof cats;
    } catch {}
  }

  const allItem = { id: "_all", label: allLabel, slug: "" };
  const items = showAll ? [allItem, ...cats] : cats;

  function makeHref(slug: string) {
    if (!targetPageUrl) return "#";
    const sep = targetPageUrl.includes("?") ? "&" : "?";
    return slug ? `${targetPageUrl}${sep}${filterParam}=${encodeURIComponent(slug)}` : targetPageUrl;
  }

  if (layout === "dropdown") {
    return (
      <div style={{ textAlign: alignment as "left" | "center" | "right" }}>
        <select
          style={{ padding: "0.5rem 0.75rem", borderRadius: borderRadius / 2, border: "1px solid #d1d5db", fontSize, color: inactiveColor, background: inactiveBg, cursor: "pointer" }}
          onChange={(e) => { if (e.target.value !== "_all") window.location.href = makeHref(e.target.value); else window.location.href = makeHref(""); }}
        >
          {items.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </div>
    );
  }

  const currentCatSlug = new URLSearchParams(window.location.search).get(filterParam) ?? "";

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap, justifyContent: justifyMap[alignment] || "flex-start" }}>
      {items.map((c) => {
        const isActive = c.slug === "" ? !currentCatSlug : currentCatSlug === c.slug;
        return (
          <a
            key={c.id}
            href={makeHref(c.slug)}
            style={{
              padding: `0.3rem ${borderRadius > 12 ? "0.85rem" : "0.65rem"}`,
              borderRadius,
              background: isActive ? activeBg : inactiveBg,
              color: isActive ? "#fff" : inactiveColor,
              fontSize,
              fontWeight: isActive ? 600 : 400,
              cursor: "pointer",
              textDecoration: "none",
              display: "inline-block",
            }}
          >
            {c.label}
          </a>
        );
      })}
    </div>
  );
}

/**
 * THE LIVE TENANT SITE'S TAG CLOUD.
 *
 * Not a preview despite the name: routes/publicSitePages.js serves
 * public/site.html, which mounts BuilderPublicSitePage -> BuilderTemplatePreview
 * -> here. There is no server-side renderer for this module type, so this is
 * the whole of what a visitor sees.
 *
 * It used to read four of the module's twelve settings. `layout`, the
 * count-weighted font sizes, `alignment` and `inactiveColor` were dropped, and
 * every tag rendered as a `<span>` with no href — so the "Tag navigation
 * widget … that filters posts by ?tag=slug" navigated nowhere, while the
 * Builder canvas showed the layout applying. The rules live in
 * lib/builder-client/blog-tag-cloud.ts now and the canvas card reads the same
 * ones, so the two cannot drift apart again.
 */
function BlogTagCloudPreview({
  settings,
  projectId: projectIdProp = "",
  liveSite = false,
}: {
  settings: Record<string, string>;
  projectId?: string;
  liveSite?: boolean;
}) {
  const resolved = resolveTagCloudSettings(settings);
  const configured = parseCloudTags(settings);

  /*
   * In `auto` the cloud shows the tenant's real BLOG tags — the same derived
   * list the Blog Links manager shows, from `/api/blog/tags`, which already
   * returns a post count per tag ordered busiest first. Not
   * `/api/messaging/tags`: that is a different feature's table, and pointing a
   * blog widget at it is what put "Add tags in the Messaging section" on a
   * public page.
   */
  const headers = useMemo(() => getCrmProjectHeaders(projectIdProp), [projectIdProp]);
  const [autoTags, setAutoTags] = useState<CloudTag[] | null>(null);

  useEffect(() => {
    if (resolved.source !== "auto") return;
    let cancelled = false;
    const projectId = headers["X-Project-ID"] || "";
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    fetch(`/api/blog/tags${qs}`, { credentials: "include", headers })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        setAutoTags(blogTagsToCloudTags(d?.tags ?? d?.data ?? []));
      })
      .catch(() => { if (!cancelled) setAutoTags([]); });
    return () => { cancelled = true; };
  }, [resolved.source, headers]);

  const sourced = resolved.source === "auto" ? autoTags : configured;

  /*
   * PLACEHOLDERS ARE A BUILDER AFFORDANCE, NOT CONTENT.
   *
   * The old line here was `configured.length ? configured : PLACEHOLDER_TAGS`,
   * so a real tenant's blog advertised "react / typescript / design /
   * tutorial" to its visitors (operator report, 2026-09-03). They exist so the
   * module is not an empty box while somebody designs the page; on a live
   * site, no tags means the module renders nothing.
   */
  const tags = sourced && sourced.length ? sourced : liveSite ? [] : PLACEHOLDER_TAGS;

  // `auto` has not answered yet, or answered with nothing. Either way a live
  // page shows no widget rather than a heading over an empty space.
  if (liveSite && tags.length === 0) return null;

  const maxCount = maxTagCount(tags);
  const currentSlug = activeTagSlug(
    typeof window === "undefined" ? "" : window.location.search,
    resolved
  );

  const heading = resolved.title ? (
    <div
      className="builder-blog-tag-cloud-title"
      style={{
        fontSize: "1.05rem",
        fontWeight: 600,
        marginBottom: "0.6rem",
        color: resolved.activeColor,
        textAlign: resolved.alignment
      }}
    >
      {resolved.title}
    </div>
  ) : null;

  function countSuffix(tag: CloudTag, fontSize: number) {
    if (!resolved.showCounts) return null;
    return (
      <span style={{ marginLeft: 3, opacity: 0.6, fontSize: Math.round(fontSize * 0.8) }}>
        ({tag.count ?? 1})
      </span>
    );
  }

  if (resolved.layout === "list") {
    return (
      <div className="builder-blog-tag-cloud" data-tag-cloud-layout="list">
        {heading}
        <ul
          style={{
            listStyle: "none",
            padding: 0,
            margin: 0,
            display: "flex",
            flexDirection: "column",
            gap: resolved.gap,
            textAlign: resolved.alignment
          }}
        >
          {tags.map((tag) => {
            const isActive = Boolean(currentSlug) && currentSlug === tag.slug;
            return (
              <li key={tag.id}>
                <a
                  className="builder-blog-tag-cloud-tag"
                  href={tagHref(tag.slug, resolved)}
                  style={{
                    fontSize: resolved.minFontSize,
                    color: isActive ? resolved.activeColor : resolved.inactiveColor,
                    fontWeight: isActive ? 600 : 400,
                    textDecoration: "none"
                  }}
                >
                  {tag.label}
                  {countSuffix(tag, resolved.minFontSize)}
                </a>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <div className="builder-blog-tag-cloud" data-tag-cloud-layout={resolved.layout}>
      {heading}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: resolved.gap,
          justifyContent: resolved.alignment === "center" ? "center" : "flex-start",
          alignItems: "baseline"
        }}
      >
        {tags.map((tag) => {
          const isActive = Boolean(currentSlug) && currentSlug === tag.slug;
          const fontSize = tagFontSize(tag.count, maxCount, resolved);
          return (
            <a
              key={tag.id}
              className="builder-blog-tag-cloud-tag"
              href={tagHref(tag.slug, resolved)}
              style={{
                fontSize,
                padding:
                  resolved.layout === "cloud"
                    ? `${Math.round(fontSize * 0.2)}px ${Math.round(fontSize * 0.55)}px`
                    : "3px 10px",
                borderRadius: resolved.layout === "cloud" ? 4 : 20,
                background: isActive ? `${resolved.activeColor}18` : resolved.inactiveBg,
                color: isActive ? resolved.activeColor : resolved.inactiveColor,
                fontWeight: isActive ? 600 : 400,
                textDecoration: "none",
                display: "inline-block"
              }}
            >
              {tag.label}
              {countSuffix(tag, fontSize)}
            </a>
          );
        })}
      </div>
    </div>
  );
}

function BlogPostTagsPreview({
  settings,
  liveSite = false
}: {
  settings: Record<string, string>;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  const rawTags = settings.tags || "";
  const configured = rawTags
    ? rawTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

  /*
   * PLACEHOLDERS ARE A BUILDER AFFORDANCE, NOT CONTENT — the same rule the
   * tag cloud learned at line ~7595. The old line here was
   * `rawTags ? … : ["Example", "Tag"]`, so a tenant with no tags set showed
   * its visitors "Tags: Example Tag" as though those were the post's real
   * tags (operator report, 2026-09-03, delraytennis.starcaster.pro/blog).
   * The two words exist so the module is not an empty box while somebody is
   * designing the page.
   */
  const tags = configured.length ? configured : liveSite ? [] : ["Example", "Tag"];

  // Nothing to show and nobody to instruct: a visitor gets no module at all,
  // not a lone "Tags:" prefix over empty space.
  if (liveSite && tags.length === 0) return null;

  const layout = settings.layout || "pills";
  const color = settings.color || "#0f4f8f";
  const bgColor = settings.bgColor || "#eff6ff";
  const prefix = settings.prefix || "Tags:";
  const showPrefix = (settings.showPrefix ?? "true") !== "false";

  if (layout === "inline") {
    return (
      <p style={{ fontSize: "0.875rem", color: "#4a5568" }}>
        {showPrefix ? <strong>{prefix} </strong> : null}
        {tags.join(", ")}
      </p>
    );
  }

  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.4rem" }}>
      {showPrefix ? (
        <span style={{ fontSize: "0.8rem", fontWeight: 600, color: "#6b7280" }}>{prefix}</span>
      ) : null}
      {tags.map((tag, i) => (
        <span
          key={i}
          style={{
            padding: "0.2rem 0.7rem",
            borderRadius: settings.borderRadius || "999px",
            background: bgColor,
            color,
            fontSize: settings.fontSize || "0.75rem"
          }}
        >
          {tag}
        </span>
      ))}
    </div>
  );
}

function BlogPostViewPreview({
  settings,
  liveSite = false
}: {
  settings: Record<string, string>;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  type LivePost = BlogPostRecord & {
    body?: string;
    author?: string;
    excerpt?: string;
    published_at?: string;
    publishedAt?: string;
    featuredImageUrl?: string;
    status?: string;
  };

  const [postSlug, setPostSlug] = useState("");
  /*
   * Has the URL been read yet? `postSlug` is "" for the first render even when
   * the address bar carries ?post=slug, so judging "no post" on that empty
   * first value flashed the builder placeholder over a perfectly good post
   * (ticket 86bbvqcbk).
   */
  const [urlRead, setUrlRead] = useState(false);
  const [post, setPost] = useState<LivePost | null>(null);
  const [loading, setLoading] = useState(false);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    function syncSlugFromUrl() {
      setPostSlug(new URLSearchParams(window.location.search).get("post") ?? "");
      setUrlRead(true);
    }
    syncSlugFromUrl();
    window.addEventListener("popstate", syncSlugFromUrl);
    return () => window.removeEventListener("popstate", syncSlugFromUrl);
  }, []);

  useEffect(() => {
    if (!postSlug) {
      setPost(null);
      setNotFound(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    setNotFound(false);
    fetch(`/api/blog/posts/${encodeURIComponent(postSlug)}?by=slug`, {
      credentials: "include",
      headers: getCrmProjectHeaders()
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const raw = d?.data ?? d?.post ?? null;
        if (!raw || typeof raw !== "object") {
          setPost(null);
          setNotFound(true);
          return;
        }
        setPost(raw as LivePost);
      })
      .catch(() => {
        setPost(null);
        setNotFound(true);
      })
      .finally(() => setLoading(false));
  }, [postSlug]);

  if (postSlug) {
    if (loading) {
      return <div className="builder-blog-post-manager-stub">Loading post…</div>;
    }
    if (notFound || !post) {
      return (
        <div className="builder-blog-post-manager-stub">
          Post not found. It may be unpublished or the link is incorrect.
        </div>
      );
    }

    const imageUrl = blogPostFeaturedImageUrl(post as unknown as Record<string, unknown>);
    const pubRaw = post.published_at || post.publishedAt || "";
    const pubDate = pubRaw
      ? new Date(pubRaw).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })
      : "";
    const showFeaturedImage = (settings.showFeaturedImage ?? "true") !== "false";
    const showExcerpt = (settings.showExcerpt ?? "true") !== "false";
    const showAuthor = (settings.showAuthor ?? "true") !== "false";
    const showDate = (settings.showDate ?? "true") !== "false";

    return (
      <article className="blog-post-page">
        <div className="blog-post-header">
          {showFeaturedImage && imageUrl ? (
            <img alt={post.title} className="blog-post-featured-image" src={imageUrl} />
          ) : null}
          <h1 className="blog-post-title">{post.title}</h1>
          {(showAuthor && post.author) || (showDate && pubDate) ? (
            <p className="blog-post-meta blog-card-date">
              {showAuthor && post.author ? <>By {post.author}</> : null}
              {showAuthor && post.author && showDate && pubDate ? " · " : null}
              {showDate && pubDate ? pubDate : null}
            </p>
          ) : null}
          {showExcerpt && post.excerpt ? (
            <p className="blog-post-excerpt">{post.excerpt}</p>
          ) : null}
        </div>
        {post.body ? (
          <BlogPostBodyHtml body={post.body} jumpToAddress={liveSite} />
        ) : null}
      </article>
    );
  }

  /*
   * No ?post= in the URL. Everything below is the BUILDER's placeholder —
   * "Post Title", "Post body will appear here when opened with ?post=slug." —
   * and with no liveSite prop it was reaching visitors on
   * delraytennis.starcaster.pro/blog-post and on a law firm's public site,
   * brandonmarinoff.com/blog-post-view (ticket 86bbvqcbk).
   *
   * A visitor gets plain copy naming the reason instead of a blank panel
   * (landmine 17) — and nothing at all until the URL has actually been read,
   * so a valid post link no longer flashes this on its way in.
   */
  if (liveSite) {
    if (!urlRead) return null;
    return (
      <article className="blog-post-page">
        <p className="blog-post-body">No post selected. Open a post from the blog to read it.</p>
      </article>
    );
  }

  // Canvas preview (no ?post= in URL) — show placeholder from settings
  const title = settings.title || "Post Title";
  const body = settings.body || "";
  const author = settings.author || "";
  const excerpt = settings.excerpt || "";

  return (
    <article className="blog-post-page">
      <div className="blog-post-header">
        <h1 className="blog-post-title">{title}</h1>
        {author ? <p className="blog-post-meta">By {author}</p> : null}
        {excerpt ? <p className="blog-post-excerpt">{excerpt}</p> : null}
      </div>
      {body ? (
        <BlogPostBodyHtml body={body} jumpToAddress={false} />
      ) : (
        <p className="blog-post-body" style={{ color: "#9ca3af" }}>Post body will appear here when opened with ?post=slug.</p>
      )}
    </article>
  );
}

function BlogNewsletterSubscribePreview({
  settings,
  theme,
  themePalette,
  projectId = "",
  liveSite = false
}: {
  settings: Record<string, string>;
  theme?: import("@/lib/builder-template").BuilderTheme;
  themePalette?: import("@/components/builder/builder-utils").CrmThemePalette;
  projectId?: string;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  const headline = settings.headline || "Stay in the loop";
  const description = settings.description || "";
  const bgColor = settings.bgColor || "#eaf4ff";
  const crmFormId = settings.crmFormId ?? "";
  const showImage = settings.showImage === "true";
  const imageUrl = settings.imageUrl ?? "";

  // No form id means there is no signup to offer. On a live page the block
  // would be a headline and a coloured box over nothing - worse than absent,
  // because it looks like a form that failed to load.
  if (liveSite && !crmFormId) return null;

  return (
    <div style={{ background: bgColor, borderRadius: 8, padding: "1.5rem" }}>
      <div style={{ display: "flex", gap: "1rem", alignItems: "flex-start" }}>
        {showImage && imageUrl ? (
          <img
            alt=""
            src={imageUrl}
            style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 8, flexShrink: 0 }}
          />
        ) : null}
        <div style={{ flex: 1, minWidth: 0 }}>
          {headline ? (
            <h3 style={{ margin: "0 0 0.5rem", fontSize: "1.125rem", fontWeight: 700 }}>{headline}</h3>
          ) : null}
          {description ? (
            <p style={{ margin: "0 0 1rem", fontSize: "0.875rem", color: "#4a5568" }}>{description}</p>
          ) : null}
          {crmFormId ? (
            <CrmFormPreview settings={settings} theme={theme} themePalette={themePalette} projectId={projectId} liveSite={liveSite} />
          ) : (
            <BuilderOnlyNote liveSite={liveSite} className="builder-contact-form-stub">
              Paste a CRM Form ID in module settings to activate this newsletter block.
            </BuilderOnlyNote>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Why "match by category / tag" found nothing.
 *
 * There are two completely different causes and the fix differs: the post has
 * nothing to match ON, or it has plenty and no other post shares any of it.
 * The first is the one that bit Delray — every post on the platform had zero
 * categories, because the post editor's Categories field never saved
 * (fixed in #568), so match-by-categories could not work anywhere and said
 * nothing about it.
 */
function matchFailureReason(
  current: BlogPostRecord,
  matchBy: string,
  publishedCount: number
): string {
  const cats = current.categoryIds ?? [];
  const tags = current.tags ?? [];
  const onlyOne = publishedCount <= 1;

  if (matchBy === "tags") {
    if (tags.length === 0) return "This post has no tags, so there is nothing to match on. Add tags to it in the editor.";
    return onlyOne
      ? "No other post is published yet, so there is nothing to match against."
      : "No other published post shares a tag with this one.";
  }

  if (matchBy === "categories") {
    if (cats.length === 0) {
      return "This post is not in any category, so there is nothing to match on. Put it in one in the editor, or set Match By to Tags or Hand-picked.";
    }
    return onlyOne
      ? "No other post is published yet, so there is nothing to match against."
      : "No other published post shares a category with this one.";
  }

  // Categories OR tags.
  if (cats.length === 0 && tags.length === 0) {
    return "This post has no categories and no tags, so there is nothing to match on.";
  }
  return onlyOne
    ? "No other post is published yet, so there is nothing to match against."
    : "No other published post shares a category or a tag with this one.";
}

function BlogRelatedPostsPreview({
  settings,
  liveSite = false,
}: {
  settings: Record<string, string>;
  /**
   * True only on a real published tenant page. It decides what an EMPTY
   * result looks like: a visitor gets nothing at all, and anyone building the
   * page gets a sentence saying why nothing matched.
   *
   * The module used to render `null` on empty in both places. On 2026-09-03
   * that read as the feature being broken — it flashed "Loading related
   * posts…" and then the whole section, heading included, disappeared — when
   * in fact it was set to match by category on a site where no post has one.
   */
  liveSite?: boolean;
}) {
  const matchBy = settings.matchBy ?? "categories";
  const isManual = matchBy === "manual";
  /**
   * "Hand-picked" — the articles an admin ticked in the Blog Links Manager
   * and linked with Relate Checked. Unlike `manual`, which is a list of
   * titles and URLs typed into module settings, this reads real relations
   * from the database, so one linking serves every page the module sits on.
   */
  const isPicked = matchBy === "picked";
  const count = Math.max(1, parseInt(settings.count ?? "3", 10) || 3);
  const layout = settings.layout ?? "grid";
  const cols = Math.max(1, parseInt(settings.columns ?? "3", 10) || 3);
  const cardGap = parseInt(settings.cardGap ?? "20", 10) || 20;
  const cardStyle = settings.cardStyle ?? "default";
  const showFeaturedImage = (settings.showFeaturedImage ?? "true") !== "false";
  const showExcerpt = settings.showExcerpt === "true";
  const showAuthor = settings.showAuthor === "true";
  const showDate = (settings.showDate ?? "true") !== "false";
  const showCategories = (settings.showCategories ?? "true") !== "false";
  const showTitle = (settings.showTitle ?? "true") !== "false";
  const titleText = settings.title || "You Might Also Like";
  // Saved postPageUrl, then the Post Page picker (postSlug), then the post
  // page this site really has (Delray has /blog-post, not the platform default).
  const lookedUpPostPageUrl = usePostPageUrl(settings);
  const relatedPostSlug = (settings.postSlug || "").trim().replace(/^\/+/, "");
  const postPageUrl =
    (settings.postPageUrl || "").trim() || (relatedPostSlug ? `/${relatedPostSlug}` : lookedUpPostPageUrl);
  const imgAspectRatioMap: Record<string, string> = {
    "16:9": "16/9",
    "4:3": "4/3",
    "3:2": "3/2",
    "1:1": "1/1"
  };
  const imgAspectRatio = imgAspectRatioMap[settings.imageAspectRatio ?? "16:9"] ?? "16/9";

  const [postSlug, setPostSlug] = useState(() =>
    typeof window !== "undefined"
      ? (new URLSearchParams(window.location.search).get("post") ?? "")
      : ""
  );
  const [relatedPosts, setRelatedPosts] = useState<BlogPostRecord[]>([]);
  const [categories, setCategories] = useState<BlogCategory[]>([]);
  const manualRows = useMemo(() => (isManual ? parseManualRelatedRows(settings) : []), [isManual, settings.manualPosts]);
  const needsPostLookup = isManual && manualRows.some((r) => !!r.postId);
  // The effect re-reads every post, so it must run when the SET of chosen posts
  // changes, not on every reorder (manualRows is rebuilt on each edit).
  const pickedIdsKey = manualRows.map((r) => r.postId || "").filter(Boolean).sort().join(",");
  const [manualPublished, setManualPublished] = useState<BlogPostRecord[]>([]);
  const [missingNotes, setMissingNotes] = useState<Record<string, string>>({});
  const [manualLoadFailed, setManualLoadFailed] = useState(false);
  const [loading, setLoading] = useState(!isManual || needsPostLookup);
  /**
   * WHY the result is empty, in the words the person building the page needs.
   * Set wherever the emptiness is decided, because that is the only place that
   * still knows the difference between "nothing is picked", "what is picked is
   * unpublished" and "this post has no categories to match on" — three states
   * that look identical from the outside and need three different actions.
   */
  const [emptyReason, setEmptyReason] = useState("");

  useEffect(() => {
    function sync() {
      setPostSlug(new URLSearchParams(window.location.search).get("post") ?? "");
    }
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  useEffect(() => {
    if (isManual) {
      // Chosen posts are saved by id; read their current title, address and
      // picture from the posts themselves (SC-1035).
      if (!needsPostLookup) {
        setLoading(false);
        setManualLoadFailed(false);
        setMissingNotes({});
        setManualPublished([]);
        return;
      }
      let alive = true;
      const headers = getCrmProjectHeaders();
      setLoading(true);
      Promise.all([
        readAllPages<BlogPostRecord>(async (page, limit) => {
          const r = await fetch(`/api/blog/posts?status=published&limit=${limit}&page=${page}`, {
            credentials: "include",
            headers
          });
          if (!r.ok) throw new Error(`blog posts page ${page}: ${r.status}`);
          const d = await r.json();
          return Array.isArray(d?.posts) ? (d.posts as BlogPostRecord[]) : [];
        }).catch(() => null),
        showCategories
          ? fetch("/api/blog/categories", { credentials: "include", headers })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null)
      ]).then(async ([allData, catData]) => {
        if (!alive) return;
        const published: BlogPostRecord[] = allData ? allData.items : [];
        // A failed or partial read says nothing about which posts are published.
        setManualLoadFailed(!allData || !allData.complete);
        setManualPublished(published);
        if (Array.isArray(catData?.categories)) setCategories(catData.categories as BlogCategory[]);
        // Builder only: say WHY a chosen post is missing. A visitor sees nothing.
        if (!liveSite && allData && allData.complete) {
          const have = new Set(published.map((p) => p.id));
          const notes: Record<string, string> = {};
          for (const row of manualRows) {
            if (!row.postId || have.has(row.postId)) continue;
            const found = await fetch(`/api/blog/posts/${encodeURIComponent(row.postId)}`, { credentials: "include", headers })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null);
            const post = found?.data ?? found?.post ?? null;
            notes[row.postId] = unavailableNote(
              post ? { title: String(post.title || ""), status: String(post.status || "draft") } : null
            );
          }
          if (alive) setMissingNotes(notes);
        }
        if (alive) setLoading(false);
      });
      return () => {
        alive = false;
      };
    }
    if (!postSlug) {
      setRelatedPosts([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const headers = getCrmProjectHeaders();

    Promise.all([
      fetch(`/api/blog/posts/${encodeURIComponent(postSlug)}?by=slug`, {
        credentials: "include",
        headers
      }).then((r) => (r.ok ? r.json() : null)),
      /*
       * Page through the archive rather than matching against the first 100.
       * Tag matching happens in the browser, so a post the first page did not
       * reach is a post no match can find, and "nothing relates to this" would
       * be a claim about posts this module never saw (task 86bbuncxj).
       */
      readAllPages<BlogPostRecord>(async (page, limit) => {
        const r = await fetch(`/api/blog/posts?status=published&limit=${limit}&page=${page}`, {
          credentials: "include",
          headers
        });
        if (!r.ok) throw new Error(`blog posts page ${page}: ${r.status}`);
        const d = await r.json();
        return Array.isArray(d?.posts) ? (d.posts as BlogPostRecord[]) : [];
      }).catch(() => null),
      showCategories
        ? fetch("/api/blog/categories", { credentials: "include", headers }).then((r) =>
            r.ok ? r.json() : null
          )
        : Promise.resolve(null)
    ])
      .then(async ([currentData, allData, catData]) => {
        const current: BlogPostRecord | null =
          (currentData?.data ?? currentData?.post ?? null) as BlogPostRecord | null;
        const allPosts: BlogPostRecord[] = allData ? allData.items : [];
        /*
         * The match ran over a slice of the blog rather than all of it, so
         * "no other post shares a tag with this one" would be a claim about
         * posts this module never saw (task 86bbuncxj). Builder-only: a
         * visitor sees nothing at all from this module when it is empty, and
         * a partial-but-populated result needs no visitor-facing caveat.
         */
        const scanCaveat = allData && allData.complete
          ? ""
          : " Not all published posts could be read, so the search was incomplete.";
        const fetchedCats: BlogCategory[] = Array.isArray(catData?.categories)
          ? (catData.categories as BlogCategory[])
          : [];

        if (fetchedCats.length > 0) setCategories(fetchedCats);

        if (!current) {
          setRelatedPosts([]);
          setEmptyReason("That post could not be loaded, so there is nothing to match against.");
          return;
        }

        // Hand-picked: the links an admin made in the Blog Links Manager.
        // This read is open to a visitor with no login (the single-post form
        // only) — without that opening the mode would 401 on every published
        // page and the Relate Checked button would link nothing anyone sees.
        if (isPicked) {
          const rel = await fetch(
            `/api/blog/relations?postId=${encodeURIComponent(current.id)}`,
            { credentials: "include", headers }
          )
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
          const relatedIds = new Set(
            (Array.isArray(rel?.relatedIds) ? rel.relatedIds : Array.isArray(rel?.data) ? rel.data : [])
              .map((id: unknown) => String(id))
          );
          // Order follows the article list, not the order they were linked:
          // relations are mutual and unordered, so there is no "first".
          const picked = allPosts.filter((p) => relatedIds.has(p.id));
          setRelatedPosts(picked.slice(0, count));
          // "None chosen" and "the chosen ones are drafts" are different
          // problems with different fixes, and they look the same from here.
          setEmptyReason(
            picked.length > 0
              ? ""
              : relatedIds.size === 0
                ? "Nothing is related to this post yet. Open the post in the editor and pick its related posts."
                : `${relatedIds.size} post${relatedIds.size === 1 ? " is" : "s are"} related to this one, but ${relatedIds.size === 1 ? "it is" : "none are"} published — a draft cannot appear here.${scanCaveat}`
          );
          return;
        }

        const filtered = allPosts.filter((p) => {
          if (p.slug === current.slug) return false;
          if (matchBy === "tags") {
            return (current.tags ?? []).some((t) => p.tags?.includes(t));
          }
          const sharedCat = (current.categoryIds ?? []).some((id) => p.categoryIds?.includes(id));
          if (matchBy === "categories") return sharedCat;
          const sharedTag = (current.tags ?? []).some((t) => p.tags?.includes(t));
          return sharedCat || sharedTag;
        });

        setRelatedPosts(filtered.slice(0, count));
        setEmptyReason(
          filtered.length > 0 ? "" : matchFailureReason(current, matchBy, allPosts.length) + scanCaveat
        );
      })
      .catch(() => {
        setRelatedPosts([]);
        setEmptyReason("The related posts could not be loaded.");
      })
      .finally(() => setLoading(false));
  }, [postSlug, isManual, isPicked, matchBy, count, showCategories, needsPostLookup, pickedIdsKey, liveSite]);

  /*
   * Every chosen post, in the saved order, with no cut to `count`: that setting
   * is hidden in manual mode, so honouring it quietly dropped posts the person
   * had picked. A post that is a draft or deleted is left off the live site.
   */
  const manualEntries = useMemo(
    (): ManualEntry[] => resolveManualEntries(manualRows, manualPublished as never),
    [manualRows, manualPublished]
  );
  const manualShown = manualEntries.filter((e) => e.kind === "post" || e.kind === "typed");

  const cardBorderStyle: CSSProperties =
    cardStyle === "shadow"
      ? { border: "none", boxShadow: "0 4px 16px rgba(0,0,0,0.10)" }
      : { border: "1px solid #e2e8f0", boxShadow: "none" };

  const gridStyle: CSSProperties =
    layout === "list"
      ? { display: "flex", flexDirection: "column", gap: `${cardGap}px` }
      : { display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: `${cardGap}px` };

  const cardBase: CSSProperties = { ...cardBorderStyle, borderRadius: 8, overflow: "hidden", background: "#fff" };

  const sectionTitle = showTitle ? (
    <h3 style={{ margin: "0 0 1rem", fontSize: "1.125rem", fontWeight: 700 }}>{titleText}</h3>
  ) : null;

  if (loading) {
    // A visitor gets nothing while the chosen posts load (a heading over
    // "Loading…" that then vanishes is the "flashes and disappears" defect).
    if (isManual && liveSite) return null;
    return (
      <div>
        {sectionTitle}
        <div style={{ color: "#888", fontSize: "0.875rem" }}>Loading related posts…</div>
      </div>
    );
  }

  if (isManual) {
    if (manualShown.length === 0 && !manualEntries.some((e) => e.kind === "unavailable")) {
      // Nothing at all for a visitor — heading included. Rendering the title
      // over an empty space is what "flashes and disappears" looks like.
      if (liveSite) return null;
      return (
        <div className="builder-related-posts-empty">
          {sectionTitle}
          <BuilderOnlyNote
            liveSite={liveSite}
            style={{
              padding: "1.5rem",
              border: "1px dashed #d1d5db",
              borderRadius: 8,
              textAlign: "center",
              color: "#9ca3af",
              fontSize: "0.875rem"
            }}
          >
            Add posts in module settings.
          </BuilderOnlyNote>
        </div>
      );
    }
    const manualCards = manualShown.map((entry) => {
      if (entry.kind === "typed") {
        const r = entry.row;
        return {
          id: entry.rowId,
          title: r.title ?? "",
          imageUrl: r.imageUrl ?? "",
          url: r.url ?? "",
          date: r.date ?? "",
          categories: r.categories ?? ""
        };
      }
      const post = (entry as Extract<ManualEntry, { kind: "post" }>).post as unknown as BlogPostRecord;
      const sep = postPageUrl.includes("?") ? "&" : "?";
      return {
        id: entry.rowId,
        title: post.title,
        imageUrl: post.featuredImageUrl || post.featured_image_url || "",
        url: `${postPageUrl}${sep}post=${encodeURIComponent(post.slug)}`,
        date: (post.publishedAt || post.published_at)
          ? new Date((post.publishedAt || post.published_at) as string).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
          : "",
        categories: categories.filter((c) => post.categoryIds?.includes(c.id)).map((c) => c.name).join(", ")
      };
    });
    const hiddenNotes: { key: string; text: string }[] = manualLoadFailed
      ? [{ key: "load-failed", text: MANUAL_POSTS_LOAD_FAILED_NOTE }]
      : manualEntries.flatMap((e) =>
          e.kind === "unavailable"
            ? [{ key: e.rowId, text: missingNotes[e.postId] || "A chosen post is not published, so it is hidden from visitors." }]
            : []
        );
    if (manualCards.length === 0) {
      // Everything chosen is a draft or gone: nothing for a visitor, a reason for the builder.
      if (liveSite) return null;
      return (
        <div className="builder-related-posts-empty">
          {sectionTitle}
          <BuilderOnlyNote liveSite={liveSite} style={{ padding: "1rem", border: "1px dashed #d1d5db", borderRadius: 8, color: "#6b7280", fontSize: "0.8125rem" }}>
            {hiddenNotes.map((n) => n.text).join(" ")}
          </BuilderOnlyNote>
        </div>
      );
    }
    return (
      <div>
        {sectionTitle}
        <div style={gridStyle}>
          {manualCards.map((p) => (
            <article
              key={p.id}
              style={{ ...cardBase, display: "flex", flexDirection: layout === "list" ? "row" : "column" }}
            >
              {showFeaturedImage && p.imageUrl ? (
                layout === "list" ? (
                  <div style={{ flexShrink: 0, width: 140, overflow: "hidden" }}>
                    <img
                      alt={p.title}
                      src={p.imageUrl}
                      style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                    />
                  </div>
                ) : (
                  <div style={{ overflow: "hidden", aspectRatio: imgAspectRatio }}>
                    <img
                      alt={p.title}
                      src={p.imageUrl}
                      style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                    />
                  </div>
                )
              ) : null}
              <div style={{ padding: "0.875rem 1rem", flex: 1 }}>
                {showCategories && p.categories ? (
                  <div
                    style={{
                      fontSize: "0.6875rem",
                      fontWeight: 700,
                      letterSpacing: "0.05em",
                      textTransform: "uppercase",
                      color: "#0f4f8f",
                      marginBottom: "0.25rem"
                    }}
                  >
                    {p.categories}
                  </div>
                ) : null}
                <h4 style={{ margin: "0 0 0.375rem", fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.3 }}>
                  <a href={p.url || "#"} style={{ color: "#1a202c", textDecoration: "none" }}>
                    {p.title}
                  </a>
                </h4>
                {showDate && p.date ? (
                  <div style={{ fontSize: "0.8125rem", color: "#a0aec0" }}>{p.date}</div>
                ) : null}
              </div>
            </article>
          ))}
        </div>
        {hiddenNotes.map((note) => (
          <BuilderOnlyNote key={note.key} liveSite={liveSite} style={{ marginTop: 8, fontSize: "0.8125rem", color: "#6b7280" }}>
            {note.text}
          </BuilderOnlyNote>
        ))}
      </div>
    );
  }

  if (!postSlug) {
    // Same rule as the empty state below: this is a note to whoever is
    // building the page, so a visitor must not be shown it. It said
    // "Related posts appear here when viewing a blog post" on any published
    // page the module sat on off a post — an instruction to a reader who
    // cannot act on it.
    if (liveSite) return null;
    return (
      <div className="builder-related-posts-empty">
        {sectionTitle}
        <div
          style={{
            padding: "1.5rem",
            border: "1px dashed #d1d5db",
            borderRadius: 8,
            textAlign: "center",
            color: "#9ca3af",
            fontSize: "0.875rem"
          }}
        >
          Related posts appear here when viewing a blog post.
        </div>
      </div>
    );
  }

  if (relatedPosts.length === 0) {
    /*
     * A VISITOR gets nothing. An empty box on a published page is worse than
     * no box, and this is the behaviour that was always correct.
     *
     * Everyone else — the Builder canvas, the preview — gets the reason. The
     * old code returned null in both places, so a module that had found no
     * matches was indistinguishable from one that was broken: it flashed
     * "Loading related posts…" and then the whole section vanished, heading
     * and all. That is what a correctly-behaving module looked like on
     * 2026-09-03 while it was set to match by category on a site where no post
     * had one, and it read as the feature being broken.
     */
    if (liveSite) return null;
    return (
      <div className="builder-related-posts-empty">
        {sectionTitle}
        <div
          style={{
            padding: "1rem 1.25rem",
            border: "1px dashed #d1d5db",
            borderRadius: 8,
            color: "#6b7280",
            fontSize: "0.8125rem",
            lineHeight: 1.5,
            background: "#f9fafb",
          }}
        >
          <strong style={{ display: "block", color: "#374151", marginBottom: 2 }}>
            Nothing to show here yet.
          </strong>
          {emptyReason}
          {/* Said plainly, because the box itself is the thing that looks
              wrong: it is not an error, and it is not what a visitor sees. */}
          <span style={{ display: "block", marginTop: 6, fontStyle: "italic" }}>
            This note is only visible while building. Visitors see nothing at all.
          </span>
        </div>
      </div>
    );
  }

  return (
    <div>
      {sectionTitle}
      <div style={gridStyle}>
        {relatedPosts.map((post) => {
          const sep = postPageUrl.includes("?") ? "&" : "?";
          const href = `${postPageUrl}${sep}post=${encodeURIComponent(post.slug)}`;
          const postCats = showCategories ? categories.filter((c) => post.categoryIds?.includes(c.id)) : [];
          const dateStr = post.published_at
            ? new Date(post.published_at).toLocaleDateString(undefined, {
                year: "numeric",
                month: "short",
                day: "numeric"
              })
            : "";
          const imageUrl = post.featuredImageUrl || post.featured_image_url || "";
          return (
            <article
              key={post.id}
              style={{ ...cardBase, display: "flex", flexDirection: layout === "list" ? "row" : "column" }}
            >
              {showFeaturedImage && imageUrl && layout === "list" ? (
                <div style={{ flexShrink: 0, width: 140, overflow: "hidden" }}>
                  <img
                    alt={post.title}
                    src={imageUrl}
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                  />
                </div>
              ) : null}
              <div style={{ padding: "0.875rem 1rem", flex: 1 }}>
                {postCats.length > 0 ? (
                  <div
                    style={{
                      fontSize: "0.6875rem",
                      fontWeight: 700,
                      letterSpacing: "0.05em",
                      textTransform: "uppercase",
                      color: "#0f4f8f",
                      marginBottom: "0.25rem"
                    }}
                  >
                    {postCats.map((c) => c.name).join(", ")}
                  </div>
                ) : null}
                {showFeaturedImage && imageUrl && layout !== "list" ? (
                  <div
                    style={{
                      width: "calc(100% + 2rem)",
                      marginLeft: "-1rem",
                      marginTop: "-0.875rem",
                      marginBottom: "0.75rem",
                      overflow: "hidden",
                      aspectRatio: imgAspectRatio
                    }}
                  >
                    <img
                      alt={post.title}
                      src={imageUrl}
                      style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                    />
                  </div>
                ) : null}
                <h4 style={{ margin: "0 0 0.375rem", fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.3 }}>
                  <a href={href} style={{ color: "#1a202c", textDecoration: "none" }}>
                    {post.title}
                  </a>
                </h4>
                {showExcerpt && post.excerpt ? (
                  <p style={{ margin: "0 0 0.5rem", fontSize: "0.8125rem", color: "#4a5568", lineHeight: 1.5 }}>
                    {post.excerpt}
                  </p>
                ) : null}
                {(showAuthor && post.author) || (showDate && dateStr) ? (
                  <div
                    style={{
                      display: "flex",
                      gap: "0.5rem",
                      flexWrap: "wrap",
                      fontSize: "0.8125rem",
                      color: "#a0aec0",
                      marginTop: "0.375rem"
                    }}
                  >
                    {showAuthor && post.author ? <span>{post.author}</span> : null}
                    {showDate && dateStr ? <span>{dateStr}</span> : null}
                  </div>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

function BlogSearchPreview({ settings }: { settings: Record<string, string> }) {
  const searchParam = (settings.searchParam || "search").trim();
  const targetPageUrl = (settings.targetPageUrl || "").trim();
  const placeholder = settings.placeholder || "Search posts…";
  const buttonLabel = settings.buttonLabel || "Search";
  const accent = settings.accentColor || "#0f4f8f";
  const radius = parseInt(settings.borderRadius || "8", 10) || 8;

  const initialQuery =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get(searchParam) ?? ""
      : "";

  const [query, setQuery] = useState(initialQuery);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (typeof window === "undefined") return;
    const base = targetPageUrl || window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    if (query.trim()) {
      params.set(searchParam, query.trim());
    } else {
      params.delete(searchParam);
    }
    window.location.href = `${base}${params.toString() ? "?" + params.toString() : ""}`;
  }

  return (
    <form onSubmit={handleSubmit} style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={placeholder}
        style={{
          flex: 1,
          height: 40,
          padding: "0 12px",
          border: "1px solid #c6d8e8",
          borderRadius: radius,
          fontSize: 14,
          color: "#18324a",
          background: "#fff",
          outline: "none"
        }}
      />
      <button
        type="submit"
        style={{
          height: 40,
          padding: "0 18px",
          background: accent,
          color: "#fff",
          border: "none",
          borderRadius: radius,
          fontSize: 14,
          fontWeight: 600,
          cursor: "pointer",
          flexShrink: 0
        }}
      >
        {buttonLabel}
      </button>
    </form>
  );
}

function BlogSearchResultsPreview({ settings }: { settings: Record<string, string> }) {
  const searchParam = (settings.searchParam || "search").trim();
  const limit = Math.max(1, parseInt(settings.limit || "50", 10) || 50);
  const thumbWidth = Math.max(60, parseInt(settings.thumbWidth || "120", 10) || 120);
  const emptyMessage = settings.emptyMessage || "No posts found.";
  const postPageUrl = (settings.postPageUrl || "").trim() || defaultBlogPostViewPath();

  const [allPosts, setAllPosts] = useState<(BlogPostRecord & { updatedAt?: string; categoryIds?: string[] })[]>([]);
  const [categoryNames, setCategoryNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const q = (new URLSearchParams(window.location.search).get(searchParam) ?? "").trim().toLowerCase().replace(/-/g, " ");
    setQuery(q);
  }, [searchParam]);

  useEffect(() => {
    const headers = getCrmProjectHeaders();
    const fetchPosts = fetch(`/api/blog/posts?status=published&limit=${limit}`, {
      credentials: "include",
      headers
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.posts)) {
          setAllPosts(d.posts as (BlogPostRecord & { updatedAt?: string; categoryIds?: string[] })[]);
        }
      })
      .catch(() => {});

    const fetchCategories = fetch("/api/blog/categories", {
      credentials: "include",
      headers
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const cats = Array.isArray(d?.categories) ? d.categories : [];
        const map: Record<string, string> = {};
        for (const c of cats) {
          if (c.id && c.name) map[String(c.id)] = String(c.name).toLowerCase();
        }
        setCategoryNames(map);
      })
      .catch(() => {});

    Promise.all([fetchPosts, fetchCategories]).finally(() => setLoading(false));
  }, [limit]);

  const filtered = useMemo(() => {
    if (!query) return allPosts;
    return allPosts.filter((p) => {
      const catText = (p.categoryIds ?? []).map((id) => categoryNames[id] ?? "").join(" ");
      const haystack = [p.title, p.excerpt, ...(p.tags ?? []), catText].join(" ").toLowerCase();
      return haystack.includes(query);
    });
  }, [allPosts, categoryNames, query]);

  function postHref(p: BlogPostRecord) {
    return `${postPageUrl}?post=${encodeURIComponent(p.slug)}`;
  }

  function formatDate(iso?: string) {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    } catch {
      return "";
    }
  }

  if (loading) {
    return <div style={{ color: "#8aa", fontSize: 13, padding: "20px 0" }}>Loading…</div>;
  }

  if (!query) {
    return (
      <div style={{ color: "#8aa", fontSize: 13, padding: "20px 0", fontStyle: "italic" }}>
        Enter a search term above to find posts.
      </div>
    );
  }

  if (filtered.length === 0) {
    return (
      <div style={{ color: "#8aa", fontSize: 13, padding: "20px 0", fontStyle: "italic" }}>
        {emptyMessage}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {filtered.map((post, i) => {
        const imgUrl = post.featuredImageUrl || post.featured_image_url;
        const updatedLabel = formatDate((post as { updatedAt?: string }).updatedAt || post.published_at);
        return (
          <a
            key={post.id}
            href={postHref(post)}
            style={{
              display: "flex",
              gap: 16,
              alignItems: "flex-start",
              padding: "14px 0",
              borderBottom: i < filtered.length - 1 ? "1px solid #e8eef4" : "none",
              textDecoration: "none",
              color: "inherit"
            }}
          >
            {/* Thumbnail */}
            <div
              style={{
                width: thumbWidth,
                flexShrink: 0,
                aspectRatio: "16/9",
                borderRadius: 6,
                overflow: "hidden",
                background: "#d4e3ef"
              }}
            >
              {imgUrl ? (
                <img
                  src={imgUrl}
                  alt=""
                  style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                />
              ) : null}
            </div>

            {/* Title + excerpt */}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontWeight: 600,
                  fontSize: 15,
                  color: "#18324a",
                  marginBottom: 4,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap"
                }}
              >
                {post.title}
              </div>
              {post.excerpt ? (
                <div
                  style={{
                    fontSize: 13,
                    color: "#587592",
                    lineHeight: 1.5,
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden"
                  }}
                >
                  {post.excerpt}
                </div>
              ) : null}
            </div>

            {/* Last Updated */}
            <div
              style={{
                flexShrink: 0,
                textAlign: "right",
                minWidth: 80
              }}
            >
              <div style={{ fontSize: 10, color: "#8aa", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 2 }}>
                Last Updated
              </div>
              <div style={{ fontSize: 12, color: "#587592", fontWeight: 500 }}>
                {updatedLabel || "—"}
              </div>
            </div>
          </a>
        );
      })}
    </div>
  );
}

// ── Site Search ───────────────────────────────────────────────────────────────

/**
 * Site Search reads the SAME payload the public site already downloads to
 * render itself (`GET /api/public/pages`), so the search box needs no new
 * endpoint and no new public data. The ranking lives in `@/lib/site-search`,
 * away from React, where it can be tested.
 */

/**
 * A2: an empty Button Color means "follow the theme", and only when the theme
 * has nothing either does the shared default apply.
 *
 * The explicit `""` fallback on every call is the whole point.
 * `normalizeBuilderHexColor` defaults to WHITE when handed an empty string, so
 * the obvious `normalizeBuilderHexColor(a) || normalizeBuilderHexColor(b) || c`
 * never falls through — the first call answers "#ffffff" and the search button
 * ships white on white. Caught by the render test, not by review.
 */
function siteSearchAccent(settings: Record<string, string>, palette?: CrmThemePalette): string {
  return (
    normalizeBuilderHexColor(settings.accentColor, "")
    || normalizeBuilderHexColor(palette?.accentColor, "")
    || normalizeBuilderHexColor(palette?.primaryColor, "")
    || "#0f4f8f"
  );
}

function siteSearchRadius(settings: Record<string, string>): number {
  const parsed = Number.parseInt(settings.borderRadius || "8", 10);
  return Number.isFinite(parsed) ? Math.min(40, Math.max(0, parsed)) : 8;
}

/** The query currently in the URL, kept in sync when the visitor uses Back. */
function useSiteSearchQueryParam(searchParam: string): string {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const read = () => setQuery((new URLSearchParams(window.location.search).get(searchParam) ?? "").trim());
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [searchParam]);

  return query;
}

/** A bounded whole number from a setting, or the fallback when it is unset. */
function siteSearchNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

/**
 * Every style setting, as CSS custom properties on the form.
 *
 * Variables rather than inline styles on each element, for two reasons.
 * Standard 3: the structural rules stay in the stylesheet's BASE ruleset where
 * a media query can adjust them — inline styles cannot be overridden by a
 * breakpoint at all, so a hard-coded field width would survive onto a phone
 * and push the page sideways. And an unset setting emits NO variable, so the
 * stylesheet's own `var(--x, fallback)` decides — which is what keeps "empty
 * means follow the theme" (A2) true for every one of these at once.
 */
function siteSearchFieldVars(
  settings: Record<string, string>,
  themePalette?: CrmThemePalette
): CSSProperties {
  const radius = siteSearchRadius(settings);
  const vars: Record<string, string> = {
    "--site-search-radius": `${radius}px`,
    "--site-search-btn-bg": siteSearchAccent(settings, themePalette)
  };

  const set = (name: string, value: string | undefined) => {
    const clean = String(value ?? "").trim();
    if (clean) vars[name] = clean;
  };

  // Field. Width 0 means "grow to fill the row", which is the default.
  const fieldWidth = siteSearchNumber(settings.fieldWidth, 0, 0, 1200);
  if (fieldWidth > 0) {
    vars["--site-search-field-grow"] = "0";
    // Shrink off too, or the field collapses to whatever the shrink-wrapped
    // module box happens to be and elbows the button onto the next line.
    vars["--site-search-field-shrink"] = "0";
    vars["--site-search-field-basis"] = `${fieldWidth}px`;
  }
  vars["--site-search-field-height"] = `${siteSearchNumber(settings.fieldHeight, 40, 24, 96)}px`;

  // Button text.
  set("--site-search-btn-text", normalizeBuilderHexColor(settings.buttonTextColor, ""));
  const btnSize = siteSearchNumber(settings.buttonFontSize, 0, 8, 48);
  if (btnSize > 0) vars["--site-search-btn-size"] = `${btnSize}px`;
  if (settings.buttonBold === "false") vars["--site-search-btn-weight"] = "400";

  // Button border. A width with no color would paint the browser default,
  // so the color carries its own visible fallback in the stylesheet.
  const btnBorder = siteSearchNumber(settings.buttonBorderWidth, 0, 0, 12);
  vars["--site-search-btn-border-width"] = `${btnBorder}px`;
  set("--site-search-btn-border-color", normalizeBuilderHexColor(settings.buttonBorderColor, ""));
  set("--site-search-btn-border-style", settings.buttonBorderStyle);

  // Label.
  set("--site-search-label-color", normalizeBuilderHexColor(settings.labelColor, ""));
  const labelSize = siteSearchNumber(settings.labelFontSize, 0, 8, 48);
  if (labelSize > 0) vars["--site-search-label-size"] = `${labelSize}px`;
  if (settings.labelBold === "true") vars["--site-search-label-weight"] = "700";

  return vars as CSSProperties;
}

function SiteSearchField({
  settings,
  themePalette,
  initialQuery
}: {
  settings: Record<string, string>;
  themePalette?: CrmThemePalette;
  initialQuery: string;
}) {
  const searchParam = (settings.searchParam || "q").trim() || "q";
  const targetPageUrl = (settings.targetPageUrl || "").trim();
  const placeholder = settings.placeholder || "Search this site…";
  const buttonLabel = settings.buttonLabel || "Search";
  const showButton = (settings.showButton ?? "true") !== "false";
  const showLabel = settings.showLabel === "true";
  const labelText = settings.labelText || "Search";
  // "above" puts the label on its own line; "inline" sits it before the field.
  const labelPosition = settings.labelPosition === "inline" ? "inline" : "above";
  const inputId = useId();

  const [value, setValue] = useState(initialQuery);
  useEffect(() => setValue(initialQuery), [initialQuery]);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (typeof window === "undefined") return;
    const base = targetPageUrl || window.location.pathname;
    const params = new URLSearchParams(targetPageUrl ? "" : window.location.search);
    const trimmed = value.trim();
    if (trimmed) params.set(searchParam, trimmed);
    else params.delete(searchParam);
    const qs = params.toString();
    window.location.href = qs ? `${base}?${qs}` : base;
  }

  // Standard 8: the input always has a real label. Showing it is a style
  // choice; HAVING it is not, so "hidden" means visually hidden, never absent.
  const labelClass = showLabel
    ? `builder-site-search-label is-visible is-${labelPosition}`
    : "builder-site-search-label";

  return (
    <form
      className={`builder-site-search-form${showLabel && labelPosition === "above" ? " has-label-above" : ""}`}
      onSubmit={handleSubmit}
      role="search"
      style={siteSearchFieldVars(settings, themePalette)}
    >
      <label className={labelClass} htmlFor={inputId}>
        {showLabel ? labelText : placeholder}
      </label>
      <input
        id={inputId}
        className="builder-site-search-input"
        type="search"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={placeholder}
      />
      {showButton ? (
        <button className="builder-site-search-submit" type="submit">
          {buttonLabel}
        </button>
      ) : null}
    </form>
  );
}

function SiteSearchPreview({
  settings,
  themePalette
}: {
  settings: Record<string, string>;
  themePalette?: CrmThemePalette;
}) {
  const searchParam = (settings.searchParam || "q").trim() || "q";
  const query = useSiteSearchQueryParam(searchParam);
  return <SiteSearchField settings={settings} themePalette={themePalette} initialQuery={query} />;
}

/** Snippet with the matched run marked. Text nodes only — never raw HTML. */
function SiteSearchSnippet({ match }: { match: SiteSearchMatch }) {
  const { snippet, highlights } = match;
  if (!highlights.length) return <>{snippet}</>;

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  highlights.forEach((range, i) => {
    const start = Math.max(cursor, Math.min(range.start, snippet.length));
    const end = Math.max(start, Math.min(range.end, snippet.length));
    if (start > cursor) parts.push(snippet.slice(cursor, start));
    if (end > start) parts.push(<mark key={`h${i}`}>{snippet.slice(start, end)}</mark>);
    cursor = end;
  });
  if (cursor < snippet.length) parts.push(snippet.slice(cursor));
  return <>{parts}</>;
}

const SITE_SEARCH_KIND_LABELS: Record<SiteSearchMatch["kind"], string> = {
  pageName: "page name",
  title: "heading",
  body: "page content",
  meta: "image and link text"
};

function SiteSearchResultsPreview({
  settings,
  themePalette,
  projectId: projectIdProp = ""
}: {
  settings: Record<string, string>;
  themePalette?: CrmThemePalette;
  projectId?: string;
}) {
  const searchParam = (settings.searchParam || "q").trim() || "q";
  const limit = Math.max(1, Number.parseInt(settings.limit || "50", 10) || 50);
  const showSearchField = (settings.showSearchField ?? "true") !== "false";
  const showResultCount = (settings.showResultCount ?? "true") !== "false";
  const showOtherMatches = (settings.showOtherMatches ?? "true") !== "false";
  const showMatchLocation = (settings.showMatchLocation ?? "false") === "true";
  const emptyMessage = settings.emptyMessage || "Nothing on this site matched that search.";
  const accent = siteSearchAccent(settings, themePalette);

  const query = useSiteSearchQueryParam(searchParam);

  const [pages, setPages] = useState<SiteSearchPageInput[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const projectId = projectIdProp || resolveSessionProjectId();
    if (!projectId) {
      setFailed(true);
      return;
    }
    fetch(`/api/public/pages?projectId=${encodeURIComponent(projectId)}`, {
      credentials: "include",
      headers: starcasterScopedHeaders()
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (cancelled) return;
        const list = Array.isArray(body?.pages) ? (body.pages as SiteSearchPageInput[]) : null;
        if (list) setPages(list);
        else setFailed(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [projectIdProp]);

  // Indexing walks every module on every page, so it is cached against the
  // payload rather than redone on each keystroke or re-render.
  const index = useMemo(() => (pages ? buildSiteSearchIndex(pages) : null), [pages]);

  const results = useMemo<SiteSearchResult[]>(
    () => (index && query ? searchSite(query, index, { limit }) : []),
    [index, query, limit]
  );

  const field = showSearchField ? (
    <SiteSearchField settings={settings} themePalette={themePalette} initialQuery={query} />
  ) : null;

  // Standard 5: every one of these is a designed state, not a blank box.
  let body: React.ReactNode;
  if (!query) {
    body = <p className="builder-site-search-note">Type something above to search this site.</p>;
  } else if (failed) {
    body = <p className="builder-site-search-note">Search is unavailable right now. Please try again shortly.</p>;
  } else if (!index) {
    body = <p className="builder-site-search-note">Searching…</p>;
  } else if (!results.length) {
    body = <p className="builder-site-search-note">{emptyMessage}</p>;
  } else {
    body = (
      <>
        {showResultCount ? (
          <p className="builder-site-search-count">
            {results.length === 1 ? "1 page matches" : `${results.length} pages match`} “{query}”
          </p>
        ) : null}
        <ol className="builder-site-search-results">
          {results.map((result) => (
            <li className="builder-site-search-result" key={result.pageId}>
              <a className="builder-site-search-result-title" href={result.href} style={{ color: accent }}>
                {result.pageName}
              </a>
              <p className="builder-site-search-result-snippet">
                <SiteSearchSnippet match={result.topMatch} />
              </p>
              {showMatchLocation ? (
                <p className="builder-site-search-result-where">
                  Found in {SITE_SEARCH_KIND_LABELS[result.topMatch.kind]}
                  {result.topMatch.moduleName ? ` — ${result.topMatch.moduleName}` : ""}
                </p>
              ) : null}
              {showOtherMatches && result.otherMatches.length ? (
                <ul className="builder-site-search-result-more">
                  {result.otherMatches.map((match, i) => (
                    <li key={`${result.pageId}-more-${i}`}>
                      <SiteSearchSnippet match={match} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>
      </>
    );
  }

  return (
    <div className="builder-site-search-panel">
      {field}
      {body}
    </div>
  );
}

/**
 * Three module types have no renderer yet, so the canvas shows a named dashed
 * box where one will go. That box is scaffolding for whoever is building the
 * page — on a published site it is a grey rectangle reading "Author Bio" with
 * nothing in it, which is the same defect as "Tags: Example Tag": a
 * Builder-time affordance rendering at visit time. A visitor gets nothing.
 */
function BlogModulePlaceholder({ type, liveSite = false }: { type: string; liveSite?: boolean }) {
  if (liveSite) return null;
  const labels: Record<string, string> = {
    "blog-post-card": "Post Card",
    "blog-author-bio": "Author Bio",
    "blog-toc": "Table of Contents"
  };
  return (
    <div
      style={{
        padding: "1.5rem",
        border: "1px dashed #d1d5db",
        borderRadius: 8,
        textAlign: "center",
        color: "#9ca3af",
        fontSize: "0.875rem"
      }}
    >
      {labels[type] || type}
    </div>
  );
}

/**
 * The Carousel — one renderer for both formats.
 *
 * `slideshow` and `slider` were separate module types until 2026-08-16.
 * They were never two different mechanisms: both hold an ordered row of
 * items and move through it. They differed in exactly two settings, each
 * hard-coded at opposite extremes — how many items share the frame, and
 * whether it advances on its own. Because those were fixed rather than
 * chosen, neither could ever borrow the other's behaviour: a slideshow had
 * no arrows and no clickable slides, a card shelf could not rotate.
 *
 * `format` is that choice, made once, and everything downstream reads from
 * it. The union of the two old setting sets applies to both formats except
 * where a setting is meaningless — see `formatSupports` below, which is the
 * single place that judgement is written down so the settings panel and this
 * renderer cannot disagree about it.
 */
function CarouselPreview({
  module,
  liveSite = false
}: {
  module: import("@/lib/builder-template").BuilderTemplateModule;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  const settings = module.settings;
  const format = settings.format === "cards" ? "cards" : "slideshow";
  const isCards = format === "cards";

  // Empty-image items are dropped at display time but kept in storage — a
  // just-added item must survive until its picture is picked. Cards may
  // legitimately have no image at all, so they only need SOME content.
  const items = useMemo(() => {
    const parsed = parseBuilderCardItems(settings.items, "item");
    return isCards
      ? parsed.filter((item) => item.imageUrl || item.title || item.body)
      : parsed.filter((item) => item.imageUrl);
  }, [settings.items, isCards]);

  const intervalMs = Math.max(Number.parseInt(settings.intervalMs ?? "5000", 10) || 5000, 1000);
  const transition = !isCards && settings.transition === "fade" ? "fade" : "slide";
  const heightPx = Number.parseInt(settings.heightPx ?? "", 10) || 0;
  const gap = Number.parseInt(settings.gap ?? (isCards ? "16" : "0"), 10) || 0;
  const cardWidth = Number.parseInt(settings.cardWidth ?? "280", 10) || 280;
  const autoplay = settings.autoplay === undefined ? !isCards : settings.autoplay !== "false";
  const pauseOnHover = settings.pauseOnHover !== "false";
  const loop = settings.loop !== "false";
  const showArrows = settings.showArrows !== "false";
  const showDots = settings.showDots === undefined ? !isCards : settings.showDots !== "false";
  const showCaptions = settings.showCaptions === "true";
  const captionPosition = settings.captionPosition || "bottom-left";

  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const count = items.length;
  const step = cardWidth + gap;
  const setWidth = count * step;

  /**
   * Does the shelf hold more than it can show?
   *
   * Looping is built by rendering the cards three times over, so only the
   * middle copy is ever on screen and the strip can be walked past either end
   * without running out. That trick is worse than useless when the whole set
   * already fits: two cards on a wide page would render as "A B A B A B",
   * visibly repeating with nothing gained. Measured rather than guessed,
   * because it depends on the container the module happens to land in.
   */
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    if (!isCards) return;
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setOverflows(setWidth > el.clientWidth + 1);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [isCards, setWidth]);

  const loopCards = isCards && loop && overflows && count > 1;
  const copies = loopCards ? 3 : 1;

  /**
   * Park on the middle copy so there is a whole set of cards waiting on each
   * side. Runs when looping turns on, and again if the card geometry changes
   * under it.
   */
  useEffect(() => {
    if (!loopCards) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollLeft = setWidth;
    targetRef.current = setWidth;
  }, [loopCards, setWidth]);

  /**
   * The seam. Once scrolling settles, if the strip has walked off the middle
   * copy, put it back by exactly one set-width. The three copies are
   * identical, so the jump lands on the same picture in the same place and is
   * invisible — which is what makes the first card come round again instead
   * of the shelf dead-ending (operator, 2026-08-16).
   *
   * AFTER it settles, not during: a smooth scroll is still animating toward a
   * target, and moving the ground under it mid-flight lands somewhere nobody
   * asked for. `scrollend` would say this exactly, but Safari does not have
   * it, so the 120ms quiet period stands in.
   */
  useEffect(() => {
    if (!isCards) return;
    const el = scrollRef.current;
    if (!el) return;
    let settle = 0;

    function onScroll() {
      if (!el) return;
      // The dots follow the eye immediately, even mid-drag.
      const at = Math.round(el.scrollLeft / Math.max(step, 1));
      setIndex(count > 0 ? ((at % count) + count) % count : 0);

      if (!loopCards) return;
      window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        if (!el) return;
        const shift = carouselSeamShift(el.scrollLeft, setWidth);
        if (shift) {
          el.scrollLeft += shift;
          if (targetRef.current != null) {
            // The pending target moves with the ground...
            targetRef.current += shift;
            // ...and the journey is restarted, because assigning `scrollLeft`
            // cancels any smooth scroll still running. Without this, a press
            // that lands while the strip is crossing the seam is thrown away
            // — eight quick presses moved seven cards.
            if (Math.abs(el.scrollLeft - targetRef.current) > 1) {
              el.scrollTo({ left: targetRef.current, behavior: "smooth" });
            }
          }
        }
        // Adopt reality only once the strip has actually arrived. A target
        // still some distance off means something is mid-flight toward it,
        // and overwriting it here would drop that step. Far-off with nothing
        // in flight is a swipe, which is exactly when adopting is right.
        if (targetRef.current == null || Math.abs(el.scrollLeft - targetRef.current) < step * 0.5) {
          targetRef.current = el.scrollLeft;
        }
      }, 120);
    }

    onScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.clearTimeout(settle);
      el.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [isCards, step, count, loopCards, setWidth]);

  /**
   * Where the strip is HEADED, which is not where it currently is.
   *
   * A smooth scroll takes a moment, and every arrow press during that moment
   * used to read the half-finished position and work out its next step from
   * there — so a visitor clicking quickly got most of their presses ignored
   * (six deliberate clicks moved one card). Steps are counted from the
   * target instead, and the target is resynced to reality whenever scrolling
   * settles, which is also what absorbs a swipe.
   */
  const targetRef = useRef<number | null>(null);

  /** One card left or right, relative — position repeats while looping. */
  const nudgeCards = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const next = (targetRef.current ?? el.scrollLeft) + direction * step;
    targetRef.current = next;
    el.scrollTo({ left: next, behavior: "smooth" });
  };

  const goTo = (next: number) => {
    if (count === 0) return;
    if (isCards) {
      const el = scrollRef.current;
      if (!el) return;
      if (loopCards) {
        // Walk to the wanted card from wherever the strip is headed, rather
        // than to an absolute offset that names one of three identical
        // copies. The shorter way round wins, so the dots never take the
        // long trip past everything to reach a neighbour.
        const base = targetRef.current ?? el.scrollLeft;
        const at = Math.round(base / Math.max(step, 1));
        const to = base + carouselShortestDelta(at, next, count) * step;
        targetRef.current = to;
        el.scrollTo({ left: to, behavior: "smooth" });
        return;
      }
      const clamped = Math.min(Math.max(next, 0), count - 1);
      targetRef.current = clamped * step;
      el.scrollTo({ left: clamped * step, behavior: "smooth" });
      setIndex(clamped);
      return;
    }
    const wrapped = loop ? ((next % count) + count) % count : Math.min(Math.max(next, 0), count - 1);
    setIndex(wrapped);
  };

  useEffect(() => {
    if (!autoplay || count <= 1 || paused) return;
    const timer = window.setInterval(() => {
      if (isCards) {
        if (loopCards) {
          nudgeCards(1);
          return;
        }
        setIndex((current) => {
          const next = Math.min(current + 1, count - 1);
          scrollRef.current?.scrollTo({ left: next * step, behavior: "smooth" });
          return next;
        });
        return;
      }
      setIndex((current) => {
        const next = current + 1;
        // Autoplay respects Loop: without it the run stops on the last item
        // rather than snapping back to the first.
        return loop ? next % count : Math.min(next, count - 1);
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [autoplay, count, paused, intervalMs, isCards, step, loop, loopCards]);

  useEffect(() => {
    if (index >= count) setIndex(0);
  }, [count, index]);

  if (count === 0) {
    // The text below is addressed to whoever is BUILDING the page. A visitor
    // has no editor, so on a live site the module is simply not there rather
    // than a box telling them to do something they cannot do (landmine 16).
    if (liveSite) return null;
    return (
      <div className="builder-preview-carousel builder-preview-carousel-empty">
        {isCards ? "Add cards in the editor" : "Add slides in the editor"}
      </div>
    );
  }

  // The nudge (operator, 2026-08-12), the same two settings and the same
  // helper the image and heading modules use, so an operator learns it once.
  // `position: relative` only when there is a transform to apply: an
  // unconditional one would become the containing block for any
  // fixed-position overlay inside the carousel.
  const nudgeTransform = getModuleNudgeTransform(settings);
  const wrapStyle: CSSProperties = nudgeTransform
    ? { transform: nudgeTransform, position: "relative" }
    : {};
  /**
   * Where Height lands depends on the format, because the two formats have
   * different things whose height an operator is actually setting.
   *
   * Slideshow: the frame IS the picture, so Height sizes the frame.
   * Cards: the frame is a scrolling row whose height comes from the cards in
   *   it — sizing the frame just adds an empty band underneath (operator,
   *   2026-08-16: "the images in this slideshow are being cut off, and
   *   neither auto (0) nor a larger size changes the height"). What Height
   *   means on a shelf of cards is how tall each card's PICTURE is.
   *
   * Auto (0) leaves the picture at its own proportions rather than cropping
   * it to a fixed box, which is the other half of that report: the card
   * image used to be a hard 180px with `object-fit: cover`, so a poster lost
   * its top and bottom and no setting could give them back.
   */
  /**
   * The border, corner and drop shadow, one set for every picture in the
   * module (operator, 2026-08-16). Where it LANDS differs by format for the
   * same reason Height does — what the operator means by "the image" is the
   * frame on a slideshow and each card's picture on a shelf:
   *
   * Slideshow: the frame is the picture, and it already clips to itself
   *   (`overflow: hidden`), so a border drawn on it is a mount around the
   *   photo and the radius rounds the photo inside it.
   * Cards: the picture's own box, so the copy under it keeps its square
   *   corners and sits outside the frame.
   *
   * Both boxes already carried a hard `border-radius: 8px` in the stylesheet,
   * which is why 8 is the resolver's default rather than 0.
   */
  const imageFrame = getCarouselImageFrameStyle(settings);
  /**
   * Room for the shadow to fall into. `overflow-x: auto` on the card row
   * clips the other axis whether or not anything asks it to, so without this
   * the shadow stops dead at the bottom of the card. Vertical only — see
   * `getCarouselImageShadowGutter`.
   */
  const shadowGutter = isCards ? getCarouselImageShadowGutter(settings) : 0;
  const frameStyle: CSSProperties = {
    ...(heightPx > 0 && !isCards ? { height: `${heightPx}px` } : {}),
    ...(shadowGutter > 0 ? { paddingTop: `${shadowGutter}px`, paddingBottom: `${shadowGutter}px` } : {}),
    // The card row carries its OWN rounding in CSS (8px) and clips to it,
    // which shaves the outer corners of the first and last card whatever the
    // pictures are set to — so Radius 0 could not actually reach square
    // (operator, 2026-08-16: "allow the radius to go all the way to 0px").
    // The row follows the setting instead of holding a number of its own.
    ...(isCards ? { borderRadius: imageFrame.borderRadius } : imageFrame)
  };
  const cardImageStyle: CSSProperties = {
    ...(heightPx > 0 ? { height: `${heightPx}px` } : {}),
    ...imageFrame
  };

  const atStart = index <= 0;
  const atEnd = index >= count - 1;

  const caption = (item: (typeof items)[number]) => {
    if (!showCaptions || (!item.title && !item.body)) return null;
    return (
      <div className={`builder-preview-carousel-caption builder-preview-carousel-caption-${captionPosition}`}>
        {item.title ? <strong>{item.title}</strong> : null}
        {item.body ? <p>{item.body}</p> : null}
        {item.linkUrl && item.linkLabel ? (
          <span className="builder-preview-carousel-caption-link">
            {item.linkLabel}
            <span aria-hidden="true"> →</span>
          </span>
        ) : null}
      </div>
    );
  };

  /** A whole item wrapped in its link, when it has one. */
  const linked = (item: (typeof items)[number], children: React.ReactNode) =>
    item.linkUrl ? (
      // "Open in new tab" (SC-908): only an explicit "true" opens one, with
      // rel="noopener noreferrer" — the same pair a menu item gets.
      <Link
        className="builder-preview-carousel-link"
        href={item.linkUrl}
        {...navLinkTargetProps({ target: item.newTab === "true" ? "_blank" : undefined })}
      >
        {children}
      </Link>
    ) : (
      children
    );

  return (
    <div
      className={`builder-preview-carousel-wrap builder-preview-carousel-wrap-${format}`}
      style={wrapStyle}
      onMouseEnter={() => pauseOnHover && setPaused(true)}
      onMouseLeave={() => pauseOnHover && setPaused(false)}
    >
      {showArrows && count > 1 && (!isCards || !atStart || loop) ? (
        <button
          type="button"
          className="builder-preview-carousel-arrow builder-preview-carousel-arrow-left"
          onClick={() => goTo(index - 1)}
          disabled={!loop && atStart}
          aria-label="Previous"
        >
          ‹
        </button>
      ) : null}

      {isCards ? (
        <div
          className="builder-preview-carousel builder-preview-carousel-cards"
          ref={scrollRef}
          style={{ ...frameStyle, gap: `${gap}px` }}
        >
          {/* The set, rendered `copies` times — once normally, or three times
              when looping. Only the middle copy is ever on screen; the outer
              two are what the strip walks into instead of hitting an end.
              Clones are hidden from screen readers and taken out of the tab
              order, so a keyboard or screen-reader visitor meets each card
              once rather than three times. */}
          {Array.from({ length: copies }).flatMap((_, copy) =>
            items.map((item) => (
            <article
              key={`${item.id}-copy-${copy}`}
              className="builder-preview-carousel-card"
              aria-hidden={copies > 1 && copy !== 1 ? true : undefined}
              inert={copies > 1 && copy !== 1 ? true : undefined}
              // Both, not `minWidth` alone: a flex item with `flex: 0 0 auto`
              // and no width takes its size from its content, so a card
              // holding a 1920px photo came out 1920px wide.
              style={{ width: `${cardWidth}px`, minWidth: `${cardWidth}px` }}
            >
              {linked(
                item,
                <>
                  {item.imageUrl ? (
                    <div className="builder-preview-carousel-card-image" style={cardImageStyle}>
                      <img
                        {...imageProps(item.imageUrl, { sizes: `${cardWidth}px` })}
                        alt={item.imageAlt || item.title || ""}
                        loading="lazy"
                      />
                    </div>
                  ) : null}
                  <div className="builder-preview-carousel-card-copy">
                    {item.title ? <strong>{item.title}</strong> : null}
                    {item.body ? <p>{item.body}</p> : null}
                    {item.linkUrl && item.linkLabel ? (
                      <span className="builder-preview-carousel-caption-link">
                        {item.linkLabel}
                        <span aria-hidden="true"> →</span>
                      </span>
                    ) : null}
                  </div>
                </>
              )}
            </article>
            ))
          )}
        </div>
      ) : (
        <div
          className={`builder-preview-carousel builder-preview-carousel-slideshow builder-preview-carousel-anim-${transition}`}
          style={frameStyle}
        >
          {transition === "slide" ? (
            <div
              className="builder-preview-carousel-track"
              style={{ transform: `translateX(-${index * 100}%)`, gap: `${gap}px` }}
            >
              {items.map((item) => (
                <div key={item.id} className="builder-preview-carousel-slide">
                  {linked(
                    item,
                    <>
                      <img {...imageProps(item.imageUrl)} alt={item.imageAlt} loading="lazy" />
                      {caption(item)}
                    </>
                  )}
                </div>
              ))}
            </div>
          ) : (
            items.map((item, slideIndex) => (
              <div
                key={item.id}
                className="builder-preview-carousel-slide builder-preview-carousel-fade-frame"
                style={{ opacity: slideIndex === index ? 1 : 0 }}
                aria-hidden={slideIndex === index ? undefined : true}
              >
                {linked(
                  item,
                  <>
                    <img {...imageProps(item.imageUrl)} alt={item.imageAlt} loading="lazy" />
                    {caption(item)}
                  </>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {showArrows && count > 1 && (!isCards || !atEnd || loop) ? (
        <button
          type="button"
          className="builder-preview-carousel-arrow builder-preview-carousel-arrow-right"
          onClick={() => goTo(index + 1)}
          disabled={!loop && atEnd}
          aria-label="Next"
        >
          ›
        </button>
      ) : null}

      {showDots && count > 1 ? (
        <div className="builder-preview-carousel-dots">
          {items.map((item, dotIndex) => (
            <button
              key={item.id}
              type="button"
              className={`builder-preview-carousel-dot${dotIndex === index ? " is-current" : ""}`}
              onClick={() => goTo(dotIndex)}
              aria-label={`Go to ${isCards ? "card" : "slide"} ${dotIndex + 1}`}
              aria-current={dotIndex === index ? "true" : undefined}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function HeadlineRotatorPreview({
  module,
  liveSite = false
}: {
  module: import("@/lib/builder-template").BuilderTemplateModule;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  const color = module.settings.color || "#18324a";
  const entries = useMemo(
    () => parseHeadlineRotatorEntries(module.settings.headlines ?? "", color),
    [module.settings.headlines, color]
  );
  const fadeDuration = Math.max(Number.parseInt(module.settings.fadeDuration ?? "800", 10) || 800, 0);
  const displaySpeed = Math.max(Number.parseInt(module.settings.displaySpeed ?? "3000", 10) || 3000, 200);
  const fontSize =
    Number.parseInt(module.settings.fontSize ?? HEADLINE_ROTATOR_DEFAULT_FONT_SIZE, 10) ||
    Number.parseInt(HEADLINE_ROTATOR_DEFAULT_FONT_SIZE, 10);
  const isBold = module.settings.bold !== "false";
  const horizontal = getModuleAlignment(module.settings);
  const verticalAlignment =
    (module.settings.verticalAlignment as "top" | "center" | "bottom") || "center";
  const minHeight = resolveHeadlineRotatorMinHeight(module.settings.minHeight);
  const justify =
    verticalAlignment === "top" ? "flex-start" : verticalAlignment === "bottom" ? "flex-end" : "center";
  const alignSelf =
    horizontal === "left" ? "flex-start" : horizontal === "right" ? "flex-end" : "center";

  const [stableIndex, setStableIndex] = useState(0);
  const [transition, setTransition] = useState<{
    fromIndex: number;
    toIndex: number;
    fromOpacity: number;
    toOpacity: number;
  } | null>(null);
  const stableIndexRef = useRef(0);

  useEffect(() => {
    stableIndexRef.current = stableIndex;
  }, [stableIndex]);

  useEffect(() => {
    if (entries.length <= 1) {
      setStableIndex(0);
      stableIndexRef.current = 0;
      setTransition(null);
      return;
    }

    let cancelled = false;
    const timers: number[] = [];
    const animationFrames: number[] = [];

    function scheduleTimer(callback: () => void, delay: number) {
      const timer = window.setTimeout(callback, delay);
      timers.push(timer);
      return timer;
    }

    function afterPaint(callback: () => void) {
      const outer = window.requestAnimationFrame(() => {
        const inner = window.requestAnimationFrame(() => {
          if (!cancelled) callback();
        });
        animationFrames.push(inner);
      });
      animationFrames.push(outer);
    }

    function finishTransition(toIndex: number) {
      if (cancelled) return;
      stableIndexRef.current = toIndex;
      setStableIndex(toIndex);
      setTransition(null);
      scheduleTimer(rotate, displaySpeed);
    }

    function rotate() {
      if (cancelled) return;

      const fromIndex = stableIndexRef.current % entries.length;
      const outgoing = entries[fromIndex];
      const overlapMs = Number.parseInt(outgoing?.overlap ?? "0", 10) || 0;
      const fadeInDelay = computeHeadlineRotatorFadeInDelay(fadeDuration, overlapMs);
      const transitionMs = computeHeadlineRotatorTransitionMs(fadeDuration, overlapMs);
      const toIndex = (fromIndex + 1) % entries.length;

      setTransition({ fromIndex, toIndex, fromOpacity: 1, toOpacity: 0 });

      afterPaint(() => {
        setTransition((current) => (current ? { ...current, fromOpacity: 0 } : current));
      });

      scheduleTimer(() => {
        if (!cancelled) {
          setTransition((current) => (current ? { ...current, toOpacity: 1 } : current));
        }
      }, fadeInDelay);

      scheduleTimer(() => finishTransition(toIndex), transitionMs);
    }

    scheduleTimer(rotate, displaySpeed);

    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
      animationFrames.forEach((frame) => window.cancelAnimationFrame(frame));
    };
  }, [entries, fadeDuration, displaySpeed]);

  const containerStyle: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    justifyContent: justify,
    width: "100%",
    minHeight: `${minHeight}px`,
    textAlign: horizontal,
    color,
    fontSize: `${fontSize}px`,
    fontWeight: isBold ? 700 : 400,
    position: "relative",
    overflow: "visible",
    ...({ textShadow: getHeadingModuleStyle(module.settings).textShadow } as CSSProperties)
  };

  if (entries.length === 0) {
    // The text below is addressed to whoever is BUILDING the page. A visitor
    // has no editor, so on a live site the module is simply not there rather
    // than a box telling them to do something they cannot do (landmine 16).
    if (liveSite) return null;
    return (
      <div className="builder-preview-headline-rotator" style={containerStyle}>
        <span style={{ alignSelf }}>Add headlines in the editor</span>
      </div>
    );
  }

  function getPositionedHeadlineStyle(entry: HeadlineRotatorEntry, opacity: number): CSSProperties {
    const anchor = getHeadlineRotatorPositionStyle(entry.xAxis, entry.yAxis);

    return {
      position: "absolute",
      ...anchor,
      transition: `opacity ${fadeDuration}ms ease`,
      opacity,
      color: entry.color || color,
      pointerEvents: opacity > 0 ? "auto" : "none",
      textDecoration: "none",
      whiteSpace: "nowrap"
    };
  }

  function getEntryOpacity(index: number): number {
    if (!transition) {
      return index === stableIndex ? 1 : 0;
    }

    if (index === transition.fromIndex) {
      return transition.fromOpacity;
    }

    if (index === transition.toIndex) {
      return transition.toOpacity;
    }

    return 0;
  }

  return (
    <div className="builder-preview-headline-rotator" style={containerStyle}>
      {entries.map((entry, index) => {
        const opacity = getEntryOpacity(index);

        return entry.href ? (
          <Link
            href={entry.href}
            key={entry.id}
            style={getPositionedHeadlineStyle(entry, opacity)}
            // "Open links in new tab" (SC-908): one module-wide setting, never
            // stored inside the headlines text. Off unless ticked.
            {...navLinkTargetProps({ target: module.settings.linksNewTab === "true" ? "_blank" : undefined })}
          >
            {entry.label}
          </Link>
        ) : (
          <span key={entry.id} style={getPositionedHeadlineStyle(entry, opacity)}>
            {entry.label}
          </span>
        );
      })}
    </div>
  );
}

function toPreviewHref(href: string): string {
  const clean = href.trim();
  if (!clean || clean.startsWith("#") || clean.startsWith("http") || clean.startsWith("mailto:") || clean.endsWith(".html")) {
    return clean || "#";
  }
  // A section of a page ("/about#team") keeps its "#name" AFTER the ".html".
  const hashAt = clean.indexOf("#");
  const path = hashAt === -1 ? clean : clean.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : clean.slice(hashAt);
  if (!path || path.endsWith(".html")) return clean;
  const withoutTrailingSlash = path.endsWith("/") && path.length > 1 ? path.slice(0, -1) : path;
  return `${withoutTrailingSlash}.html${hash}`;
}

type NavRenderItem = {
  href: string;
  label: string;
  id?: string;
  parentId?: string;
  width?: string;
  /** "Opens in": `"_blank"` for New tab, absent for Same tab — see navLinkTargetProps. */
  target?: string;
  /** The mega panel's extra column — a whole module, or the tile it replaced. */
  featureModule?: import("@/lib/builder-template").BuilderTemplateModule;
  featureImage?: string;
  featureHeading?: string;
};

/**
 * One top-level item of a mega menu, plus its panel.
 *
 * ClickUp 86bbafg38. The reference implementation this was modelled on
 * (blazefish.com) opens the panel purely with `:hover` / `:focus-within`,
 * which means: no `aria-expanded` for screen readers, no way to dismiss it
 * from the keyboard, and it flickers open whenever the pointer merely
 * crosses the item. This version keeps the top-level link navigable and
 * adds a real disclosure `<button>` beside it, so the panel is operable by
 * mouse, touch, and keyboard alike.
 */
function NavMegaItem({
  item,
  columns,
  isOpen,
  onOpen,
  onClose,
  previewMode,
  activePath,
  liveSite = false
}: {
  item: NavRenderItem;
  columns: NavMegaColumn<NavRenderItem>[];
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  previewMode: boolean;
  activePath: string;
  /** The feature slot below renders a whole module (ticket 86bbvqcbk). */
  liveSite?: boolean;
}) {
  const panelId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
    };
  }, []);

  function clearHoverTimer() {
    if (hoverTimer.current) {
      clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  }

  // Hover intent: a panel that opens the instant the pointer grazes the
  // label makes a nav bar feel like a minefield when you are aiming at the
  // item next to it.
  function handleMouseEnter() {
    clearHoverTimer();
    hoverTimer.current = setTimeout(onOpen, 120);
  }

  function handleMouseLeave() {
    clearHoverTimer();
    hoverTimer.current = setTimeout(onClose, 160);
  }

  const href = previewMode ? toPreviewHref(item.href || "#") : toPublicHref(item.href || "#");
  const isActive = isNavPathActive(item.href || "#", activePath);
  const featureImage = item.featureImage ? resolvePublicBuilderAssetUrl(item.featureImage) : "";

  return (
    <div
      className={`site-nav-mega${isOpen ? " site-nav-mega--open" : ""}`}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <div className="site-nav-mega-trigger">
        <Link
          aria-current={isActive ? "page" : undefined}
          className={`site-nav-link${isActive ? " site-nav-link-active" : ""}`}
          href={href}
          {...navLinkTargetProps(item)}
        >
          {item.label}
        </Link>
        <button
          type="button"
          ref={toggleRef}
          className="site-nav-mega-toggle"
          aria-expanded={isOpen}
          aria-controls={panelId}
          aria-label={`${item.label} menu`}
          onClick={() => {
            clearHoverTimer();
            if (isOpen) onClose();
            else onOpen();
          }}
        >
          <span aria-hidden="true">▾</span>
        </button>
      </div>

      <div className="site-nav-mega-panel" id={panelId} hidden={!isOpen}>
        <div className="site-nav-mega-grid">
          {columns.map((column) => (
            <div className="site-nav-mega-column" key={column.id}>
              {column.heading ? (
                column.heading.href ? (
                  <Link
                    className="site-nav-mega-heading"
                    href={previewMode ? toPreviewHref(column.heading.href) : toPublicHref(column.heading.href)}
                    {...navLinkTargetProps(column.heading)}
                  >
                    {column.heading.label}
                  </Link>
                ) : (
                  <span className="site-nav-mega-heading">{column.heading.label}</span>
                )
              ) : null}
              {column.links.map((link) => {
                const linkHref = previewMode ? toPreviewHref(link.href || "#") : toPublicHref(link.href || "#");
                const linkActive = isNavPathActive(link.href || "#", activePath);
                return (
                  <Link
                    key={link.id ?? `${linkHref}-${link.label}`}
                    className={`site-nav-mega-link${linkActive ? " site-nav-link-active" : ""}`}
                    href={linkHref}
                    aria-current={linkActive ? "page" : undefined}
                    {...navLinkTargetProps(link)}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </div>
          ))}

          {/*
            * The extra column, in two forms. A module chosen from the palette
            * renders as itself — the slot supplies the grid cell and nothing
            * else, so the module's own background, padding and alignment are
            * not sitting inside a second card. Where no module has been
            * chosen the original image-plus-heading tile still renders, which
            * is what keeps live tenant menus (Delray's "Visit Delray Tennis")
            * exactly as they are.
            */}
          {item.featureModule ? (
            <div className="site-nav-mega-feature-module">
              <BuilderModulePreview module={item.featureModule} previewMode={previewMode} liveSite={liveSite} />
            </div>
          ) : featureImage || item.featureHeading ? (
            <Link className="site-nav-mega-feature" href={href} {...navLinkTargetProps(item)}>
              {featureImage ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img {...imageProps(featureImage, { sizes: FEATURE_CARD_SIZES })} alt="" loading="lazy" />
              ) : null}
              {item.featureHeading ? <strong>{item.featureHeading}</strong> : null}
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function NavigationModulePreview({
  module,
  previewMode = false,
  liveSite = false
}: {
  module: import("@/lib/builder-template").BuilderTemplateModule;
  previewMode?: boolean;
  /** A mega-menu column can hold a whole module — see NavMegaItem. */
  liveSite?: boolean;
}) {
  const pathname = usePathname();
  const activePath = normalizeNavPath(pathname || "/");
  const menuId = useId();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const [openMegaId, setOpenMegaId] = useState<string | null>(null);

  useEffect(() => {
    setOpenMegaId(null);
  }, [pathname]);

  let navItems: NavRenderItem[] = [];
  try {
    const parsed = JSON.parse(module.settings.navItems || "[]");
    navItems = Array.isArray(parsed)
      ? parsed.map((item) => ({ ...item, href: item?.href || item?.url || "" }))
      : [];
  } catch {
    navItems = [];
  }

  const topLevelItems = navItems.filter((item) => !item.parentId);
  const childrenOf = (parentId: string) => navItems.filter((item) => item.parentId === parentId);

  // Every visual setting resolves in one place — lib/builder-client/builder-nav-style.ts.
  // It used to resolve here, differently from how the published page resolved
  // it: `navPadding` and `navBorderRadius` mean the LINK on a live site and
  // were being applied to the whole bar by this component.
  const navStyle = getNavModuleStyle(module.settings);
  const moduleBackgroundStyle = getBuilderBackgroundStyle(getModuleBackgroundSettings(module.settings)) ?? {};
  const nudgeTransform = getModuleNudgeTransform(module.settings);
  const showsArrow = showsNavDropdownArrow(module.settings);
  const rawAlignment = module.settings.navAlignment ?? "left";
  const flexAlign = rawAlignment === "left" ? "flex-start" : rawAlignment === "right" ? "flex-end" : "center";
  const isVertical = module.settings.navDirection === "vertical";
  const navLevels = Number.parseInt(module.settings.navLevels ?? "2", 10) || 2;
  const itemSizing = module.settings.navItemSizing === "custom" || module.settings.navItemSizing === "equal"
    ? module.settings.navItemSizing
    : "auto";
  // Backward compatibility is a hard requirement on this module (live tenant
  // sites run it): anything other than an explicit "mega" keeps the exact
  // dropdown markup that shipped before.
  const isMega = isNavMegaMenu(module.settings);
  const megaColumnCount = getNavMegaColumnCount(module.settings);

  return (
    <nav
      className={`site-nav site-nav--sizing-${itemSizing}${isVertical ? " site-nav--vertical" : ""}${mobileOpen ? " site-nav--open" : ""}${isMega ? " site-nav--mega" : ""}${
        // The bar's backdrop-filter makes it a stacking context, so the
        // panel's own z-index can order it only against the bar's other
        // children — never against sibling modules. While a panel is open
        // the whole bar has to outrank them, and only the renderer knows
        // when that is.
        isMega && openMegaId ? " site-nav--panel-open" : ""
      } ${getNavModuleClassNames(module.settings)}`}
      aria-label="Main navigation"
      onKeyDown={
        isMega
          ? (event) => {
              // Escape closes the open panel — the reference implementation
              // has no keyboard dismissal at all.
              if (event.key === "Escape" && openMegaId) {
                setOpenMegaId(null);
              }
            }
          : undefined
      }
      style={
        {
          ...navStyle,
          // The operator's Background wins over the bar's default fill —
          // it is a real declaration, not a variable, so it lands last.
          ...moduleBackgroundStyle,
          ...(isVertical ? { alignItems: flexAlign } : {}),
          ...(isVertical ? {} : { justifyContent: flexAlign, "--site-nav-justify": flexAlign }),
          ...(nudgeTransform ? { transform: nudgeTransform } : {})
        } as CSSProperties
      }
    >
      {!isVertical && topLevelItems.length > 0 && (
        <button
          type="button"
          className="site-nav-toggle"
          aria-expanded={mobileOpen}
          aria-controls={menuId}
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          onClick={() => setMobileOpen((open) => !open)}
        >
          <span className="site-nav-toggle-bar" aria-hidden="true" />
          <span className="site-nav-toggle-bar" aria-hidden="true" />
          <span className="site-nav-toggle-bar" aria-hidden="true" />
        </button>
      )}
      <div className="site-nav-items" id={menuId}>
      {topLevelItems.map((item) => {
        const href = previewMode ? toPreviewHref(item.href || "#") : toPublicHref(item.href || "#");
        const isActive = isNavPathActive(item.href || "#", activePath);
        const itemId = item.id ?? `${href}-${item.label}`;
        const children = navLevels >= 2 ? childrenOf(itemId) : [];
        const rawWidth = itemSizing === "custom" && item.width ? item.width.trim() : undefined;
        const itemWidth = rawWidth
          ? /^\d+(\.\d+)?$/.test(rawWidth) ? `${rawWidth}%` : rawWidth
          : undefined;

        if (children.length === 0) {
          return (
            <Link
              aria-current={isActive ? "page" : undefined}
              className={`site-nav-link${isActive ? " site-nav-link-active" : ""}`}
              href={href}
              key={itemId}
              {...navLinkTargetProps(item)}
              onClick={() => setMobileOpen(false)}
              style={itemWidth ? { flex: `0 0 ${itemWidth}`, width: itemWidth } : undefined}
            >
              {item.label}
            </Link>
          );
        }

        if (isMega) {
          return (
            <NavMegaItem
              key={itemId}
              item={item}
              activePath={activePath}
              previewMode={previewMode}
              liveSite={liveSite}
              columns={buildMegaColumns(children, childrenOf, megaColumnCount)}
              isOpen={openMegaId === itemId}
              onOpen={() => setOpenMegaId(itemId)}
              onClose={() => setOpenMegaId((current) => (current === itemId ? null : current))}
            />
          );
        }

        return (
          <div
            key={itemId}
            className="site-nav-dropdown"
            style={itemWidth ? { flex: `0 0 ${itemWidth}`, width: itemWidth } : undefined}
          >
            <Link
              aria-current={isActive ? "page" : undefined}
              className={`site-nav-link site-nav-dropdown-trigger${isActive ? " site-nav-link-active" : ""}`}
              href={href}
              {...navLinkTargetProps(item)}
              onClick={() => setMobileOpen(false)}
            >
              {item.label}
              {!isVertical && showsArrow && <span className="site-nav-dropdown-arrow" aria-hidden>▾</span>}
            </Link>
            <div className="site-nav-dropdown-menu">
              {children.map((child) => {
                const childHref = previewMode ? toPreviewHref(child.href || "#") : toPublicHref(child.href || "#");
                const childActive = isNavPathActive(child.href || "#", activePath);
                return (
                  <Link
                    key={child.id ?? `${childHref}-${child.label}`}
                    href={childHref}
                    aria-current={childActive ? "page" : undefined}
                    className={`site-nav-link site-nav-dropdown-item${childActive ? " site-nav-link-active" : ""}`}
                    {...navLinkTargetProps(child)}
                    onClick={() => setMobileOpen(false)}
                  >
                    {child.label}
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
      </div>
    </nav>
  );
}

function TableModulePreview({
  module,
  liveSite = false
}: {
  module: import("@/lib/builder-template").BuilderTemplateModule;
  /**
   * A table CELL holds ordinary modules, so every liveSite guard in every one
   * of them was bypassed inside a table until this prop existed — the guard
   * was there, the prop never arrived (ticket 86bbvqcbk, finding 1).
   */
  liveSite?: boolean;
}) {
  const td = parseTableData(module.settings);
  const borderW = Number.parseInt(module.settings.borderWidth || "1", 10);
  const borderC = module.settings.borderColor || "#cccccc";
  const cellPad = Number.parseInt(module.settings.cellPadding || "8", 10);
  const tableBgStyle = getBuilderBackgroundStyle(getModuleBackgroundSettings(module.settings)) ?? { background: "transparent" };

  return (
    <div className="builder-preview-table-wrap" style={getTableWrapStyle(module.settings)}>
      <table
        className="builder-preview-table"
        style={{ borderCollapse: "collapse", width: "100%", border: `${borderW}px solid ${borderC}`, ...tableBgStyle }}
      >
        {td.headers.length > 0 && module.settings.showColumnHeads !== "false" && (
          <thead>
            <tr>
              {td.headers.map((h, i) => (
                <th key={i} style={{ border: `${borderW}px solid ${borderC}`, padding: `${cellPad}px`, textAlign: "left", fontWeight: 600 }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {Array.from({ length: td.rowCount }, (_, ri) => (
            <tr key={ri}>
              {td.headers.map((_, ci) => {
                const cellMods = td.cells[`${ri}-${ci}`] || [];
                return (
                  <td key={ci} style={{ border: `${borderW}px solid ${borderC}`, padding: `${cellPad}px`, verticalAlign: "top" }}>
                    {cellMods.map((m) => (
                      <div key={m.id} className={`builder-preview-module ${getAlignmentClass(getModuleAlignment(m.settings))}`}>
                        <BuilderModulePreview module={m} liveSite={liveSite} />
                      </div>
                    ))}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Slider and Feature Cards share one card model (`BuilderCardItem`) so an
 * operator can move content between them — see lib/builder-client/
 * builder-card-items.ts. Slider ignores the fields it has no use for.
 */

const FEATURE_CARD_ASPECTS: Record<string, string> = {
  "4-3": "4 / 3",
  "16-9": "16 / 9",
  "3-2": "3 / 2",
  "1-1": "1 / 1"
};

/**
 * Icon badge options. Each set is the single source of truth for its
 * setting: the renderer validates against it, the CSS carries one rule
 * per member, and the editor's dropdown is built from the same names —
 * so an unknown stored value falls back to the default rather than
 * emitting a class no stylesheet answers.
 */
const FEATURE_CARD_ICON_PLACEMENTS = new Set(["above", "on-image", "inline"]);
const FEATURE_CARD_ICON_ALIGNS = new Set(["center", "left", "right"]);
const FEATURE_CARD_ICON_SHAPES = new Set(["circle", "square", "plain"]);

/**
 * Feature Cards — a responsive grid of linked cards.
 *
 * Built to docs/MODULE_STANDARDS.md from the spec on ClickUp 86bbaffu3.
 * All structural CSS lives in the BASE layer of
 * `_builder-react-overrides.css` (standard 3); the media queries there only
 * reduce the column count, they never introduce layout.
 */
/**
 * Programs — a club's classes, clinics and mixers as readable page content.
 *
 * Replaces the flyer image. The operator's brief (ClickUp `86bbdby3a`) was
 * that staff must be able to change a start time without a design tool, and
 * that "flyers don't belong on a website" — so nothing here reproduces the
 * poster. No logo, no address block, no decorative palm: those were identical
 * on all fifteen source flyers and are site chrome or print filler.
 *
 * The times are a real table with a monospaced, tabular-figures column,
 * because a schedule is a timetable and the columns should line up. Centered
 * text baked into an image never could.
 */
function ProgramListModulePreview({
  module,
  liveSite = false
}: {
  module: import("@/lib/builder-template").BuilderTemplateModule;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  const programs = parsePrograms(module.settings.programs);

  // Standard 5: an empty module is a designed state, not a blank box.
  if (programs.length === 0) {
    // The text below is addressed to whoever is BUILDING the page. A visitor
    // has no editor, so on a live site the module is simply not there rather
    // than a box telling them to do something they cannot do (landmine 16).
    if (liveSite) return null;
    return (
      <div className="builder-preview-programs builder-preview-programs-empty">
        Add programs in the editor
      </div>
    );
  }

  const showLevelBadge = module.settings.showLevelBadge !== "false";
  const showReserve = module.settings.showReserve !== "false";
  const showInstructorColumn = module.settings.showInstructorColumn !== "false";
  const reserveLabel = module.settings.reserveLabel || "Reserve";
  const reservePhone = (module.settings.reservePhone || "").trim();
  const policyNote = (module.settings.policyNote || "").trim();
  const radius = Math.min(48, Math.max(0, Number.parseInt(module.settings.cardRadius || "10", 10) || 0));

  // Empty color settings follow the site theme. The --crm-theme-* vars are
  // set on the preview root by getCrmThemePaletteVars on both the editor
  // canvas and the public site; the literals are the no-theme fallback.
  const accent = module.settings.accentColor || "var(--crm-theme-primary, #4f9c3a)";
  const heading = module.settings.headingColor || "var(--crm-theme-accent, #14265c)";

  // `tel:` needs the digits only; the label keeps whatever formatting the
  // operator typed, because that is how the club writes its own number.
  const dialable = reservePhone.replace(/[^\d+]/g, "");
  const canReserve = showReserve && reservePhone.length > 0;

  // A program with no coach on any session leaves the column out entirely
  // rather than rendering a row of blanks.
  const anyInstructor = programs.some((program) =>
    program.sessions.some((session) => Boolean(session.instructor))
  );
  const withInstructors = showInstructorColumn && anyInstructor;

  return (
    <div
      className="builder-preview-programs"
      style={
        {
          "--program-radius": `${radius}px`,
          "--program-accent": accent,
          "--program-heading": heading,
          "--program-bg": module.settings.cardBackground || "var(--lp-surface, #ffffff)",
          // A card border is a quiet line, not a brand color, so it does NOT
          // default to a theme color. On a theme whose secondary is a strong
          // green every card gained a green hairline — spotted in the settings
          // swatch on 2026-08-13 before it ever reached a page. The operator
          // can still pick any color; the default just stays out of the way.
          "--program-border": module.settings.cardBorderColor || "#dce3ef"
        } as React.CSSProperties
      }
    >
      <div className="builder-preview-programs-list">
        {programs.map((program) => (
          <article className="builder-preview-program" key={program.id}>
            <div className="builder-preview-program-intro">
              <h3 className="builder-preview-program-title">{program.title}</h3>
              {program.subtitle ? (
                <p className="builder-preview-program-subtitle">{program.subtitle}</p>
              ) : null}
              {showLevelBadge && program.levelBadge ? (
                <span className="builder-preview-program-level">{program.levelBadge}</span>
              ) : null}
              {program.bullets.length > 0 ? (
                <ul className="builder-preview-program-points">
                  {program.bullets.map((bullet, index) => (
                    <li key={`${program.id}-point-${index}`}>{bullet}</li>
                  ))}
                </ul>
              ) : null}
            </div>

            <div className="builder-preview-program-detail">
              {program.sessions.length > 0 ? (
                <div className="builder-preview-program-when">
                  <p className="builder-preview-program-when-label">When</p>
                  <table className="builder-preview-program-table">
                    <tbody>
                      {program.sessions.map((session) => (
                        <tr key={session.id}>
                          <td className="builder-preview-program-day">{session.day}</td>
                          <td className="builder-preview-program-time">
                            {formatSessionHours(session)}
                          </td>
                          {withInstructors ? (
                            <td className="builder-preview-program-who">{session.instructor ?? ""}</td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {program.pricing.length > 0 ? (
                <div className="builder-preview-program-cost">
                  {program.pricing.map((price) => (
                    <div className="builder-preview-program-cost-row" key={price.id}>
                      <span className="builder-preview-program-cost-amount">{price.amount}</span>
                      {price.appliesTo ? (
                        <span className="builder-preview-program-cost-for">{price.appliesTo}</span>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {canReserve ? (
                <p className="builder-preview-program-reserve">
                  <span>{reserveLabel}:</span>{" "}
                  <a href={`tel:${dialable}`}>{reservePhone}</a>
                </p>
              ) : null}
            </div>
          </article>
        ))}
      </div>

      {policyNote ? <p className="builder-preview-programs-policy">{policyNote}</p> : null}
    </div>
  );
}

function FeatureCardsModulePreview({
  module,
  previewMode = false,
  liveSite = false
}: {
  module: import("@/lib/builder-template").BuilderTemplateModule;
  previewMode?: boolean;
  /** True on a real published page — see BuilderOnlyNote. */
  liveSite?: boolean;
}) {
  const cards = parseBuilderCardItems(module.settings.cards, "card");

  // Standard 5: an empty module is a designed state, not a blank box.
  if (cards.length === 0) {
    // The text below is addressed to whoever is BUILDING the page. A visitor
    // has no editor, so on a live site the module is simply not there rather
    // than a box telling them to do something they cannot do (landmine 16).
    if (liveSite) return null;
    return (
      <div className="builder-preview-feature-cards builder-preview-feature-cards-empty">
        Add cards in the editor
      </div>
    );
  }

  const columns = Math.min(6, Math.max(1, Number.parseInt(module.settings.cardColumns || "3", 10) || 3));
  const gap = Math.min(48, Math.max(0, Number.parseInt(module.settings.cardGap || "12", 10) || 0));
  const radius = Math.min(48, Math.max(0, Number.parseInt(module.settings.cardRadius || "18", 10) || 0));
  const align = module.settings.cardAlign === "left" ? "left" : "center";
  const aspect = FEATURE_CARD_ASPECTS[module.settings.imageAspect || "4-3"] || FEATURE_CARD_ASPECTS["4-3"];
  const showIcons = module.settings.showIcons !== "false";
  const alternateIcons = module.settings.iconAlternate !== "false";
  // Empty color settings follow the site theme; the --crm-theme-* vars are
  // set on the preview root by getCrmThemePaletteVars on both the editor
  // canvas and the public site, with the factory colors as the no-theme
  // fallback.
  const iconColor = module.settings.iconColor || "var(--crm-theme-accent, #0b2a4a)";
  const iconAltColor = module.settings.iconAltColor || "var(--crm-theme-primary, #4f9c3a)";
  const showArrow = module.settings.linkArrow !== "false";
  const fallbackLinkLabel = module.settings.linkLabel ?? "Learn More";

  // Icon badge geometry. Every one of these was a hardcoded CSS value
  // until 2026-08-12; the fallbacks below are those exact values, so a
  // module saved before then renders identically — with one deliberate
  // exception, `iconFront`. The badge sits earlier in the DOM than the
  // image and neither declared a z-index, so the image always painted
  // over it. Defaulting to "in front" fixes a bug rather than changing a
  // design: an icon hidden behind the picture was never a choice anyone
  // made.
  // `|| 48` on the parse would turn a stored "0" into 48 rather than the
  // 16px floor — the two cases are different and only one is a fallback.
  const parsedIconSize = Number.parseInt(module.settings.iconSize || "48", 10);
  const iconSize = Number.isFinite(parsedIconSize) ? Math.min(160, Math.max(16, parsedIconSize)) : 48;
  const iconPlacement = FEATURE_CARD_ICON_PLACEMENTS.has(module.settings.iconPlacement || "")
    ? (module.settings.iconPlacement as string)
    : "above";
  const iconAlign = FEATURE_CARD_ICON_ALIGNS.has(module.settings.iconAlign || "")
    ? (module.settings.iconAlign as string)
    : "center";
  const iconShape = FEATURE_CARD_ICON_SHAPES.has(module.settings.iconShape || "")
    ? (module.settings.iconShape as string)
    : "circle";
  const iconInFront = module.settings.iconFront !== "false";
  // Anything but an explicit "image" is a symbol — every module saved before
  // image icons existed carries no `iconType` at all.
  const iconIsImage = module.settings.iconType === "image";
  // Both absent on every module saved before SC-1096, which keeps its look.
  const imageToEdge = module.settings.imageFit === "edge";
  const plainText = module.settings.textStyle === "plain";
  const titleSize = Math.min(60, Math.max(12, Number.parseInt(module.settings.titleSize || "22", 10) || 22));

  const className = [
    "builder-preview-feature-cards",
    imageToEdge ? "builder-preview-feature-cards-image-edge" : "",
    plainText ? "builder-preview-feature-cards-text-plain" : "",
    `builder-preview-feature-cards-align-${align}`,
    module.settings.cardShadow === "false" ? "" : "builder-preview-feature-cards-shadow",
    module.settings.cardHoverLift === "false" ? "" : "builder-preview-feature-cards-lift",
    `builder-preview-feature-cards-icon-${iconPlacement}`,
    `builder-preview-feature-cards-icon-align-${iconAlign}`,
    `builder-preview-feature-cards-icon-shape-${iconShape}`
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={className}
      style={
        {
          "--feature-card-columns": String(columns),
          "--feature-card-gap": `${gap}px`,
          "--feature-card-radius": `${radius}px`,
          "--feature-card-bg": module.settings.cardBackground || "var(--lp-surface, #ffffff)",
          "--feature-card-border": module.settings.cardBorderColor || "var(--crm-theme-secondary, #e1e8f0)",
          "--feature-card-accent": iconColor,
          "--feature-card-aspect": aspect,
          "--feature-card-icon-size": `${iconSize}px`,
          // 0 keeps the badge in the same paint layer as the image, where
          // DOM order puts the image on top — i.e. the old behaviour, now
          // reachable on purpose instead of by accident.
          "--feature-card-icon-z": iconInFront ? "3" : "0",
          ...(plainText ? { "--feature-card-title-size": `${titleSize}px` } : {}),
          ...(module.settings.titleColor ? { "--feature-card-title-color": module.settings.titleColor } : {}),
          ...(module.settings.eyebrowColor ? { "--feature-card-eyebrow-color": module.settings.eyebrowColor } : {}),
          ...(module.settings.linkColor ? { "--feature-card-link-color": module.settings.linkColor } : {})
        } as CSSProperties
      }
    >
      {cards.map((card, index) => {
        const body = parseCardBody(card.body);
        const href = card.linkUrl ? (previewMode ? toPreviewHref(card.linkUrl) : toPublicHref(card.linkUrl)) : "";
        const linkLabel = card.linkLabel || fallbackLinkLabel;
        const badgeColor = alternateIcons && index % 2 === 1 ? iconAltColor : iconColor;
        // "Plain" drops the filled disc, so the glyph itself has to carry
        // the color — white-on-nothing is invisible. With a disc, white
        // stays the default and Icon Text overrides it.
        const glyphColor = module.settings.iconTextColor || (iconShape === "plain" ? badgeColor : "#ffffff");

        return (
          <article
            className="builder-preview-feature-card"
            key={card.id}
            style={card.background ? ({ "--feature-card-bg": card.background } as CSSProperties) : undefined}
          >
            {showIcons && (iconIsImage ? card.iconImageUrl : card.icon) ? (
              <span
                className="builder-preview-feature-card-badge"
                style={{ background: iconShape === "plain" ? "transparent" : badgeColor, color: glyphColor }}
                aria-hidden="true"
              >
                {iconIsImage ? (
                  // Decorative, like the glyph it replaces — the badge is
                  // aria-hidden, so the picture carries an empty alt rather
                  // than repeating the card title to a screen reader.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img alt="" className="builder-preview-feature-card-badge-img" src={card.iconImageUrl} />
                ) : (
                  card.icon
                )}
              </span>
            ) : null}

            {card.imageUrl ? (
              <div className="builder-preview-feature-card-media">
                <Image
                  alt={card.imageAlt}
                  fill
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                  src={card.imageUrl}
                  unoptimized
                />
              </div>
            ) : null}

            <div className="builder-preview-feature-card-copy">
              {card.eyebrow ? <p className="builder-preview-feature-card-eyebrow">{card.eyebrow}</p> : null}
              {card.title ? <h3 className="builder-preview-feature-card-title">{card.title}</h3> : null}

              {body.lines.length > 0 ? (
                body.kind === "list" ? (
                  <ul className="builder-preview-feature-card-list">
                    {body.lines.map((line, lineIndex) => (
                      <li key={`${card.id}-line-${lineIndex}`}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  body.lines.map((line, lineIndex) => (
                    <p className="builder-preview-feature-card-body" key={`${card.id}-line-${lineIndex}`}>
                      {line}
                    </p>
                  ))
                )
              ) : null}
            </div>

            {href && linkLabel ? (
              <Link
                className="builder-preview-feature-card-link"
                href={href}
                // "Open in new tab" (SC-908), per card; off unless ticked.
                {...navLinkTargetProps({ target: card.newTab === "true" ? "_blank" : undefined })}
              >
                {linkLabel}
                {showArrow ? <span aria-hidden="true"> →</span> : null}
              </Link>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}

type SocialItem = { id: string; label: string; href: string; iconUrl: string; backgroundColor: string };

function parseSocialItems(settings: Record<string, string>): SocialItem[] {
  try {
    const items = JSON.parse(settings.socialItems || "[]");
    if (!Array.isArray(items)) return [];
    return items.map((item, index) => {
      const raw = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      return {
        id: String(raw.id || `social-${index + 1}`),
        label: String(raw.label || ""),
        href: String(raw.href || ""),
        iconUrl: resolvePublicBuilderAssetUrl(raw.iconUrl),
        backgroundColor: normalizeSocialIconBackgroundColor(raw.backgroundColor)
      };
    });
  } catch {
    return [];
  }
}

function SocialModulePreview({ module }: { module: import("@/lib/builder-template").BuilderTemplateModule }) {
  const items = parseSocialItems(module.settings);
  const gap = Number.parseInt(module.settings.socialGap || "14", 10);
  const iconSize = Number.parseInt(module.settings.socialIconSize || "44", 10);
  const showLabels = module.settings.socialShowLabels !== "false";
  const padding = Number.parseInt(module.settings.socialPadding || "0", 10);
  const globalBg = module.settings.socialIconBgColor || "";
  const borderWidth = Number.parseInt(module.settings.socialBorderWidth || "0", 10);
  const borderColor = module.settings.socialBorderColor || "#000000";
  const borderRadius = Number.parseInt(module.settings.socialBorderRadius || "0", 10);
  const shadowX = Number.parseInt(module.settings.socialShadowX || "0", 10);
  const shadowY = Number.parseInt(module.settings.socialShadowY || "0", 10);
  const shadowBlur = Number.parseInt(module.settings.socialShadowBlur || "0", 10);
  const shadowSpread = Number.parseInt(module.settings.socialShadowSpread || "0", 10);
  const shadowColor = module.settings.socialShadowColor || "#000000";
  const hasShadow = shadowX !== 0 || shadowY !== 0 || shadowBlur !== 0 || shadowSpread !== 0;

  const iconStyle = {
    borderRadius: `${borderRadius}%`,
    ...(borderWidth > 0 ? { border: `${borderWidth}px solid ${borderColor}` } : {}),
    ...(hasShadow ? { boxShadow: `${shadowX}px ${shadowY}px ${shadowBlur}px ${shadowSpread}px ${shadowColor}` } : {})
  };

  return (
    <div className="builder-preview-social-row">
      <div
        className="builder-preview-social"
        style={{ gap: `${gap}px`, ...(padding > 0 ? { padding: `${padding}px` } : {}) }}
      >
        {items.map((item) => (
          <div key={item.id} className="builder-preview-social-entry">
            <a
              className="builder-preview-social-item"
              href={item.href || "#"}
              rel="noopener noreferrer"
              target="_blank"
              aria-label={item.label || "Social link"}
              style={{
                width: `${iconSize}px`,
                height: `${iconSize}px`,
                background: globalBg || item.backgroundColor,
                ...iconStyle
              }}
            >
              {item.iconUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img alt={item.label || "Social icon"} src={item.iconUrl} className="builder-preview-social-icon-img" />
              ) : (
                <span className="builder-preview-social-fallback">{item.label.slice(0, 1) || "@"}</span>
              )}
            </a>
            {showLabels ? <span className="builder-preview-social-label">{item.label}</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Admin module renderers ────────────────────────────────────────────────────

type AdminTeamUser = { id: string; email: string; role: string; createdAt: string };

function AdminTeamUsersPreview({
  settings,
  projectId: projectIdProp = "",
  theme,
  themePalette,
}: {
  settings: Record<string, string>;
  projectId?: string;
  theme?: import("@/lib/builder-template").BuilderTheme;
  themePalette?: import("@/components/builder/builder-utils").CrmThemePalette;
}) {
  const tableTitle     = settings.tableTitle || "Team Members";
  const showTitle      = settings.showTitle !== "false";
  const showAddButton  = settings.showAddButton !== "false";
  const addButtonLabel = settings.addButtonLabel || "Add Team Member";
  const showEditBtn    = settings.showEditButton !== "false";
  const showDeleteBtn  = settings.showDeleteButton !== "false";
  const hasActions     = showEditBtn || showDeleteBtn;

  const [users, setUsers]           = useState<AdminTeamUser[]>([]);
  const [loading, setLoading]       = useState(true);
  const [loadError, setLoadError]   = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [addEmail, setAddEmail]     = useState("");
  const [addPassword, setAddPassword] = useState("");
  const [addRole, setAddRole]       = useState("editor");
  const [addError, setAddError]     = useState("");
  const [addLoading, setAddLoading] = useState(false);
  const [editUserId, setEditUserId] = useState<string | null>(null);
  const [editRole, setEditRole]     = useState("editor");
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError]   = useState("");
  const [sortColumn, setSortColumn] = useState("email");
  const [sortDirection, setSortDirection] = useState<AdminTableSortDirection>("asc");

  const headers = getCrmProjectHeaders(projectIdProp);

  function getTeamColumnValue(user: AdminTeamUser, key: string): string {
    if (key === "email") return user.email ?? "";
    if (key === "role") return user.role ?? "";
    if (key === "createdAt") return user.createdAt ?? "";
    return "";
  }

  const sortedUsers = [...users].sort((a, b) => compareAdminTableValues(
    getTeamColumnValue(a, sortColumn),
    getTeamColumnValue(b, sortColumn),
    sortDirection,
    sortColumn === "createdAt"
  ));

  function toggleSort(column: string) {
    if (sortColumn === column) {
      setSortDirection((dir) => (dir === "asc" ? "desc" : "asc"));
      return;
    }
    setSortColumn(column);
    setSortDirection("asc");
  }

  async function loadUsers() {
    setLoading(true);
    setLoadError("");
    try {
      const r = await fetch("/api/admin/users", { credentials: "include", headers });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (r.status === 401 && !window.location.pathname.includes("builder-preview")) {
          window.location.href = "/admin-login";
          return;
        }
        setLoadError(readApiErrorMessage(d, "Failed to load team members"));
        return;
      }
      const list = Array.isArray(d.adminUsers) ? d.adminUsers : Array.isArray(d.data) ? d.data : [];
      setUsers(list as AdminTeamUser[]);
    } catch {
      setLoadError("Failed to load team members");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadUsers(); }, []);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setAddLoading(true);
    setAddError("");
    const projectId = headers["X-Project-ID"] || "";
    try {
      const r = await fetch("/api/admin/users", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ email: addEmail, password: addPassword, role: addRole, projectId }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setAddError(readApiErrorMessage(d, "Failed to add team member")); return; }
      const created = (d.adminUser || d.data || d) as AdminTeamUser;
      setUsers((prev) => [...prev, created]);
      setShowAddForm(false);
      setAddEmail(""); setAddPassword(""); setAddRole("editor");
    } catch {
      setAddError("Failed to add team member");
    } finally {
      setAddLoading(false);
    }
  }

  async function handleEditSave(userId: string) {
    setEditLoading(true);
    setEditError("");
    try {
      const r = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ role: editRole }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setEditError(readApiErrorMessage(d, "Failed to update role")); return; }
      const updated = (d.adminUser || d.data || d) as AdminTeamUser;
      setUsers((prev) => prev.map((u) => u.id === userId ? updated : u));
      setEditUserId(null);
    } catch {
      setEditError("Failed to update role");
    } finally {
      setEditLoading(false);
    }
  }

  async function handleDelete(userId: string, email: string) {
    if (!confirm(`Remove "${email}" from the team? This cannot be undone.`)) return;
    try {
      const r = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: "DELETE",
        credentials: "include",
        headers,
      });
      if (!r.ok) { alert("Failed to remove team member"); return; }
      setUsers((prev) => prev.filter((u) => u.id !== userId));
    } catch {
      alert("Failed to remove team member");
    }
  }

  return (
    <div
      className="builder-admin-data-table-module"
      style={getAdminDataTableThemeStyle(themePalette, theme)}
    >
      {showTitle && <h2 className="builder-admin-data-table-title">{tableTitle}</h2>}
      {loading ? (
        <div className="builder-admin-data-table-stub">Loading team members…</div>
      ) : loadError ? (
        <div className="builder-admin-data-table-stub is-error">{loadError}</div>
      ) : (
        <>
          <div className="builder-admin-data-table-wrap">
            <table className="builder-admin-data-table">
              <thead>
                <tr className="builder-admin-data-table-filter-row table-filter-row">
                  <th />
                  <th />
                  <th />
                  {hasActions && (
                    <th className="builder-admin-data-table-actions-col actions-col">
                      {showAddButton && (
                        <button
                          type="button"
                          className="btn tiny-btn"
                          onClick={() => setShowAddForm(true)}
                        >
                          {addButtonLabel}
                        </button>
                      )}
                    </th>
                  )}
                </tr>
                <tr className="builder-admin-data-table-header-row">
                  <th
                    className="builder-admin-data-table-sortable"
                    onClick={() => toggleSort("email")}
                  >
                    {formatAdminSortableHeader("Email", "email", sortColumn, sortDirection)}
                  </th>
                  <th
                    className="builder-admin-data-table-sortable"
                    onClick={() => toggleSort("role")}
                  >
                    {formatAdminSortableHeader("Role", "role", sortColumn, sortDirection)}
                  </th>
                  <th
                    className="builder-admin-data-table-sortable"
                    onClick={() => toggleSort("createdAt")}
                  >
                    {formatAdminSortableHeader("Added", "createdAt", sortColumn, sortDirection)}
                  </th>
                  {hasActions && <th className="builder-admin-data-table-actions-col">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {sortedUsers.length === 0 ? (
                  <tr>
                    <td colSpan={hasActions ? 4 : 3} className="builder-admin-data-table-empty">
                      No team members yet.
                    </td>
                  </tr>
                ) : sortedUsers.map((u) => (
                  <tr key={u.id}>
                    <td className="builder-admin-data-table-cell">{u.email}</td>
                    <td className="builder-admin-data-table-cell">
                      {editUserId === u.id ? (
                        <select
                          className="crm-contacts-modal-input"
                          value={editRole}
                          onChange={(e) => setEditRole(e.target.value)}
                        >
                          <option value="editor">Editor</option>
                          <option value="admin">Admin</option>
                        </select>
                      ) : (
                        <span className="builder-admin-data-table-role-badge">{u.role}</span>
                      )}
                    </td>
                    <td className="builder-admin-data-table-cell builder-admin-data-table-date">
                      {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—"}
                    </td>
                    {hasActions && (
                      <td className="builder-admin-data-table-actions">
                        {editUserId === u.id ? (
                          <>
                            <button
                              type="button"
                              className="builder-admin-action-btn"
                              disabled={editLoading}
                              onClick={() => handleEditSave(u.id)}
                            >
                              {editLoading ? "Saving…" : "Save"}
                            </button>
                            <button
                              type="button"
                              className="builder-admin-action-btn"
                              onClick={() => { setEditUserId(null); setEditError(""); }}
                            >
                              Cancel
                            </button>
                            {editError && <span className="builder-admin-data-table-inline-error">{editError}</span>}
                          </>
                        ) : (
                          <div className="table-actions-row" role="group">
                            {showEditBtn && (
                              <AdminTableIconButton
                                icon="edit"
                                label="Edit"
                                onClick={() => { setEditUserId(u.id); setEditRole(u.role); setEditError(""); }}
                              />
                            )}
                            {showDeleteBtn && (
                              <AdminTableIconButton
                                icon="delete"
                                label="Remove"
                                danger
                                onClick={() => handleDelete(u.id, u.email)}
                              />
                            )}
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="builder-admin-data-table-count">
            {users.length} team member{users.length !== 1 ? "s" : ""}
          </div>

          {showAddButton && showAddForm && (
            <BuilderBodyPortal>
              <div className="crm-contacts-modal-overlay" onClick={() => !addLoading && setShowAddForm(false)}>
                <div className="crm-contacts-modal" onClick={(e) => e.stopPropagation()}>
                  <div className="crm-contacts-modal-header">
                    <strong>Add Team Member</strong>
                    <button
                      type="button"
                      className="crm-contacts-modal-close"
                      onClick={() => setShowAddForm(false)}
                      disabled={addLoading}
                    >
                      ✕
                    </button>
                  </div>
                  <form onSubmit={handleAdd}>
                    <div className="crm-contacts-modal-body">
                      <div className="crm-contacts-modal-row crm-contacts-modal-row-edit">
                        <label className="crm-contacts-modal-label" htmlFor="admin-team-add-email">Email</label>
                        <input
                          id="admin-team-add-email"
                          className="crm-contacts-modal-input"
                          type="email"
                          required
                          value={addEmail}
                          onChange={(e) => setAddEmail(e.target.value)}
                        />
                      </div>
                      <div className="crm-contacts-modal-row crm-contacts-modal-row-edit">
                        <label className="crm-contacts-modal-label" htmlFor="admin-team-add-password">Password</label>
                        <input
                          id="admin-team-add-password"
                          className="crm-contacts-modal-input"
                          type="password"
                          required
                          minLength={8}
                          value={addPassword}
                          onChange={(e) => setAddPassword(e.target.value)}
                        />
                      </div>
                      <div className="crm-contacts-modal-row crm-contacts-modal-row-edit">
                        <label className="crm-contacts-modal-label" htmlFor="admin-team-add-role">Role</label>
                        <select
                          id="admin-team-add-role"
                          className="crm-contacts-modal-input"
                          value={addRole}
                          onChange={(e) => setAddRole(e.target.value)}
                        >
                          <option value="editor">Editor</option>
                          <option value="admin">Admin</option>
                        </select>
                      </div>
                      {addError && <p className="builder-admin-data-table-stub is-error">{addError}</p>}
                    </div>
                    <div className="crm-contacts-modal-footer">
                      <button
                        type="button"
                        className="crm-contacts-modal-btn"
                        onClick={() => { setShowAddForm(false); setAddError(""); }}
                        disabled={addLoading}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="crm-contacts-modal-btn crm-contacts-modal-btn-primary"
                        disabled={addLoading}
                      >
                        {addLoading ? "Adding…" : addButtonLabel}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </BuilderBodyPortal>
          )}
        </>
      )}
    </div>
  );
}

// ── Admin Login ───────────────────────────────────────────────────────────────

function AdminLoginPreview({
  settings,
  projectId: projectIdProp = "",
}: {
  settings: Record<string, string>;
  projectId?: string;
}) {
  const formTitle          = settings.formTitle || "Admin Sign In";
  const buttonText         = settings.buttonText || "Sign In";
  const showForgotPassword = settings.showForgotPassword !== "false";

  // "unreachable": the server could not check the sign-in, so we do not know
  // whether this person is signed in and must not show them the form (SC-980).
  const [authState, setAuthState]     = useState<"loading" | "authed" | "unauthed" | "unreachable">("loading");
  const [checkRound, setCheckRound]   = useState(0);
  const [adminEmail, setAdminEmail]   = useState("");
  const [email, setEmail]             = useState("");
  const [password, setPassword]       = useState("");
  const [error, setError]             = useState("");
  const [loading, setLoading]         = useState(false);
  const [showForgot, setShowForgot]   = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  // "request" = ask for the email, "code" = enter the emailed code + new password,
  // "done" = password changed. Replaces an earlier stub that only flipped a flag
  // and never contacted the server, so no reset email was ever sent.
  const [forgotStep, setForgotStep]       = useState<"request" | "code" | "done">("request");
  const [forgotNotice, setForgotNotice]   = useState("");
  const [forgotError, setForgotError]     = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [resetCode, setResetCode]         = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm]   = useState("");

  const successRedirect = settings.successRedirect || "/admin-dashboard";
  const projectId = projectIdProp || getCrmProjectHeaders()["X-Project-ID"] || "";
  const isPreview = typeof window !== "undefined" && window.location.pathname.includes("builder-preview");

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const check = () => {
      fetch("/api/admin/auth/me", { credentials: "include", headers: getAdminAuthHeaders() })
        .then(async (r) => {
          const d = await r.json().catch(() => null);
          if (cancelled) return;
          if (isAuthCheckUnavailable(r.status, d)) {
            setAuthState("unreachable");
            tries += 1;
            if (tries < 3) timer = setTimeout(check, 3000);
            return;
          }
          const adminUser = r.ok ? d?.adminUser ?? d?.data?.adminUser : null;
          if (adminUser) {
            setAdminEmail(adminUser.email || "");
            setAuthState("authed");
            if (!isPreview) window.location.href = successRedirect;
          } else {
            setAuthState("unauthed");
          }
        })
        .catch(() => { if (!cancelled) setAuthState("unauthed"); });
    };
    check();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [checkRound]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const r = await fetch("/api/admin/auth/login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, email: email.trim().toLowerCase(), password }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(readApiErrorMessage(d, "Invalid email or password"));
        return;
      }
      const payload = (d && typeof d === "object" ? d.data ?? d : {}) as Record<string, unknown>;
      const token = String(payload.sessionToken || "").trim();
      if (token) setAdminSessionToken(token);
      window.location.href = successRedirect;
    } catch {
      setError("Connection error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function closeForgot() {
    setShowForgot(false);
    setForgotStep("request");
    setForgotEmail("");
    setForgotNotice("");
    setForgotError("");
    setResetCode("");
    setResetPassword("");
    setResetConfirm("");
  }

  async function handleForgotRequest(e: React.FormEvent) {
    e.preventDefault();
    setForgotError("");
    setForgotNotice("");
    setForgotLoading(true);
    try {
      const r = await fetch("/api/admin/auth/forgot-password", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, email: forgotEmail.trim().toLowerCase() }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setForgotError(readApiErrorMessage(d, "Could not send the reset email. Please try again."));
        return;
      }
      const payload = (d && typeof d === "object" ? d.data ?? d : {}) as Record<string, unknown>;
      setForgotNotice(
        String(d?.message || payload.message || "")
        || "If that email has an admin account, a 6-digit reset code is on its way."
      );
      setForgotStep("code");
    } catch {
      setForgotError("Connection error. Please try again.");
    } finally {
      setForgotLoading(false);
    }
  }

  async function handleResetSubmit(e: React.FormEvent) {
    e.preventDefault();
    setForgotError("");
    if (resetPassword !== resetConfirm) {
      setForgotError("The two passwords do not match.");
      return;
    }
    if (resetPassword.length < 8) {
      setForgotError("Please choose a password of at least 8 characters.");
      return;
    }
    setForgotLoading(true);
    try {
      const r = await fetch("/api/admin/auth/reset-password", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          email: forgotEmail.trim().toLowerCase(),
          code: resetCode.trim(),
          password: resetPassword,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setForgotError(readApiErrorMessage(d, "That code is invalid or has expired."));
        return;
      }
      setForgotStep("done");
    } catch {
      setForgotError("Connection error. Please try again.");
    } finally {
      setForgotLoading(false);
    }
  }

  const cardStyle: React.CSSProperties = {
    maxWidth: 420, margin: "0 auto", background: "#fff",
    border: "1px solid #dde8f0", borderRadius: 12, padding: "36px 32px",
  };
  const inputStyle: React.CSSProperties = {
    width: "100%", padding: "9px 12px", fontSize: 14, border: "1px solid #c9dcea",
    borderRadius: 7, boxSizing: "border-box", marginTop: 4,
  };
  const btnStyle: React.CSSProperties = {
    width: "100%", padding: "10px 0", background: "#0f4f8f", color: "#fff",
    border: "none", borderRadius: 7, fontWeight: 700, fontSize: 14,
    cursor: loading ? "not-allowed" : "pointer", opacity: loading ? 0.7 : 1,
    marginTop: 16,
  };
  const labelStyle: React.CSSProperties = { fontSize: 13, fontWeight: 600, color: "#18324a", display: "block", marginTop: 14 };

  if (!isPreview && (authState === "loading" || authState === "authed")) {
    return null;
  }

  if (!isPreview && authState === "unreachable") {
    return (
      <div className="builder-module-runtime-wrapper" style={{ padding: "1rem" }}>
        <div style={cardStyle} role="alert">
          <p style={{ margin: 0, fontSize: 14, color: "#18324a" }}>{AUTH_CHECK_UNAVAILABLE_MESSAGE}</p>
          <button type="button" style={btnStyle} onClick={() => setCheckRound((n) => n + 1)}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (showForgot) {
    const forgotBtnStyle: React.CSSProperties = {
      ...btnStyle,
      cursor: forgotLoading ? "not-allowed" : "pointer",
      opacity: forgotLoading ? 0.7 : 1,
    };
    const noticeStyle: React.CSSProperties = {
      marginTop: 14, background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 7,
      padding: "12px 14px", fontSize: 13, color: "#15803d",
    };
    const errorStyle: React.CSSProperties = {
      marginTop: 10, fontSize: 13, color: "#c0392b", background: "#fef2f2",
      border: "1px solid #fecaca", borderRadius: 6, padding: "8px 12px",
    };

    return (
      <div style={cardStyle}>
        <div style={{ fontWeight: 700, fontSize: 18, color: "#18324a", marginBottom: 4 }}>Reset Password</div>

        {forgotStep === "done" ? (
          <>
            <div style={noticeStyle}>
              Your password has been updated. You can sign in with it now.
            </div>
            <div style={{ marginTop: 16, textAlign: "center" }}>
              <button type="button" onClick={closeForgot} style={{ background: "none", border: "none", color: "#0f4f8f", fontSize: 13, cursor: "pointer" }}>
                Go to sign in
              </button>
            </div>
          </>
        ) : forgotStep === "code" ? (
          <>
            <div style={{ fontSize: 13, color: "#587592", marginBottom: 4 }}>
              Enter the 6-digit code we emailed you, then choose a new password.
            </div>
            {forgotNotice && <div style={noticeStyle}>{forgotNotice}</div>}
            <form onSubmit={handleResetSubmit}>
              <label style={labelStyle}>6-digit Code</label>
              <input
                type="text"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                style={inputStyle}
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ""))}
                placeholder="123456"
              />
              <label style={labelStyle}>New Password</label>
              <input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                style={inputStyle}
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                placeholder="At least 8 characters"
              />
              <label style={labelStyle}>Confirm New Password</label>
              <input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                style={inputStyle}
                value={resetConfirm}
                onChange={(e) => setResetConfirm(e.target.value)}
                placeholder="Re-type it"
              />
              {forgotError && <div style={errorStyle}>{forgotError}</div>}
              <button type="submit" disabled={forgotLoading} style={forgotBtnStyle}>
                {forgotLoading ? "Updating…" : "Set New Password"}
              </button>
            </form>
            <div style={{ marginTop: 12, textAlign: "center" }}>
              <button
                type="button"
                onClick={() => { setForgotStep("request"); setForgotError(""); setForgotNotice(""); }}
                style={{ background: "none", border: "none", color: "#587592", fontSize: 12, cursor: "pointer", textDecoration: "underline" }}
              >
                Didn&rsquo;t get a code? Send it again
              </button>
            </div>
          </>
        ) : (
          <>
            <div style={{ fontSize: 13, color: "#587592", marginBottom: 4 }}>
              Enter your email and we&rsquo;ll send you a 6-digit code to set a new password.
            </div>
            <form onSubmit={handleForgotRequest}>
              <label style={labelStyle}>Email Address</label>
              <input
                type="email"
                required
                autoComplete="email"
                style={inputStyle}
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="you@example.com"
              />
              {forgotError && <div style={errorStyle}>{forgotError}</div>}
              <button type="submit" disabled={forgotLoading} style={forgotBtnStyle}>
                {forgotLoading ? "Sending…" : "Email Me A Code"}
              </button>
            </form>
          </>
        )}

        {forgotStep !== "done" && (
          <div style={{ marginTop: 16, textAlign: "center" }}>
            <button type="button" onClick={closeForgot} style={{ background: "none", border: "none", color: "#0f4f8f", fontSize: 13, cursor: "pointer" }}>
              Back to sign in
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div style={cardStyle}>
      <div style={{ fontWeight: 700, fontSize: 20, color: "#18324a", marginBottom: 20 }}>{formTitle}</div>
      <form onSubmit={handleLogin}>
        <label style={labelStyle}>Email Address</label>
        <input type="email" required style={inputStyle} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        <label style={labelStyle}>Password</label>
        <input type="password" required style={inputStyle} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
        {error && <div style={{ marginTop: 10, fontSize: 13, color: "#c0392b", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 6, padding: "8px 12px" }}>{error}</div>}
        <button type="submit" disabled={loading} style={btnStyle}>{loading ? "Signing in…" : buttonText}</button>
      </form>
      {showForgotPassword && (
        <div style={{ marginTop: 14, textAlign: "center" }}>
          <button onClick={() => setShowForgot(true)} style={{ background: "none", border: "none", color: "#587592", fontSize: 12, cursor: "pointer", textDecoration: "underline" }}>
            Forgot your password?
          </button>
        </div>
      )}
    </div>
  );
}

// ── Admin Nav Link ────────────────────────────────────────────────────────────

/** Conditional header/nav link — only renders once the admin nav cookie is set (i.e. an admin is signed in). */
function AdminNavLinkPreview({ settings }: { settings: Record<string, string> }) {
  const linkText = settings.linkText || "Admin";
  const linkHref = settings.linkHref || "/admin-login";
  const isPreview = typeof window !== "undefined" && window.location.pathname.includes("builder-preview");

  const [visible, setVisible] = useState(isPreview);

  useEffect(() => {
    if (isPreview) return;
    setVisible(isAdminNavCookieSet());
  }, [isPreview]);

  if (!visible) return null;

  return (
    <a href={linkHref} className="builder-admin-nav-link">
      {linkText}
    </a>
  );
}

const PREMIUM_MODULE_GROUPS: Array<{ key: string; label: string; description: string }> = [
  { key: "crm",  label: "CRM",  description: "Lead capture forms and contact table" },
  { key: "blog", label: "Blog", description: "Blog post feeds, editors, and author bios" },
  { key: "events", label: "Events", description: "Event calendar with an admin manager" },
];

/** Mirrors MAX_CONTACT_ALERT_RECIPIENTS in lib/projectSiteSettingsStore.js. */
const MAX_CONTACT_ALERT_RECIPIENTS = 10;

/**
 * Read the stored Contact Alert value into editable rows.
 *
 * Handles both shapes: an array (current) and a bare string (older project
 * rows, from before this setting took more than one address). Always returns
 * at least one row so the field is visible when nothing is set yet.
 */
function readEmailList(value: unknown): string[] {
  const list = Array.isArray(value)
    ? value.map((v) => String(v ?? ""))
    : String(value ?? "").split(/[,;\n]/);
  const cleaned = list.map((v) => v.trim()).filter(Boolean);
  return cleaned.length ? cleaned : [""];
}

/**
 * Settings panel for a tenant's own admin area (/admin-settings).
 *
 * Backed by GET/PATCH /api/admin/site-settings, which pins a project-admin
 * session to its own project — so this reads and writes only the site the
 * signed-in admin belongs to.
 */
function AdminSiteSettingsPreview({
  settings,
  projectId: projectIdProp = "",
}: {
  settings: Record<string, string>;
  projectId?: string;
}) {
  const panelTitle = settings.panelTitle || "Site Settings";
  const showTitle  = settings.showTitle !== "false";

  // Always at least one row, so the field is visible when nothing is set yet.
  const [contactAlertEmails, setContactAlertEmails] = useState<string[]>([""]);
  const [loading, setLoading]     = useState(true);
  const [saving, setSaving]       = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [savedNote, setSavedNote] = useState("");

  const headers = getCrmProjectHeaders(projectIdProp);
  const isPreview = typeof window !== "undefined" && window.location.pathname.includes("builder-preview");

  useEffect(() => {
    const projectId = headers["X-Project-ID"] || "";
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    fetch(`/api/admin/site-settings${qs}`, { credentials: "include", headers })
      .then(async (r) => {
        if (r.status === 401 && !isPreview) {
          window.location.href = "/admin-login";
          return null;
        }
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(readApiErrorMessage(d, `Failed to load settings (${r.status})`));
        return d;
      })
      .then((d) => {
        if (!d) return;
        const s = d.siteSettings ?? d.data ?? d;
        if (s && typeof s === "object") {
          setContactAlertEmails(readEmailList((s as Record<string, unknown>).contactAlertEmail));
        }
      })
      .catch((e: Error) => setLoadError(e.message || "Failed to load settings."))
      .finally(() => setLoading(false));
  }, []);

  function updateRecipient(index: number, value: string) {
    setContactAlertEmails((prev) => prev.map((v, i) => (i === index ? value : v)));
    setSavedNote("");
  }

  function addRecipient() {
    setContactAlertEmails((prev) => [...prev, ""]);
    setSavedNote("");
  }

  function removeRecipient(index: number) {
    // Never drop to zero rows — an empty list is expressed by leaving the one
    // remaining box blank, which is clearer than the field vanishing.
    setContactAlertEmails((prev) => (prev.length <= 1 ? [""] : prev.filter((_, i) => i !== index)));
    setSavedNote("");
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaveError("");
    setSavedNote("");
    setSaving(true);
    try {
      const projectId = headers["X-Project-ID"] || "";
      const r = await fetch("/api/admin/site-settings", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          projectId,
          // Blank rows are dropped rather than rejected, so an empty box the
          // user never filled in does not block the save.
          settings: {
            contactAlertEmail: contactAlertEmails
              .map((v) => v.trim().toLowerCase())
              .filter(Boolean),
          },
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setSaveError(readApiErrorMessage(d, "Could not save settings."));
        return;
      }
      // Show what the server actually stored, not what was typed — a save
      // toast alone proves a write happened, not that it wrote the right value.
      const s = (d.siteSettings ?? d.data ?? d) as Record<string, unknown>;
      if (s && typeof s === "object" && s.contactAlertEmail !== undefined) {
        setContactAlertEmails(readEmailList(s.contactAlertEmail));
      }
      setSavedNote("Saved.");
    } catch {
      setSaveError("Connection error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="builder-module-runtime-wrapper" style={{ padding: "1rem" }}>
      {showTitle && <h3 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}>{panelTitle}</h3>}
      {loading ? (
        <p className="builder-module-runtime-note">Loading settings…</p>
      ) : loadError ? (
        <p className="builder-module-runtime-note" style={{ color: "var(--danger, #c00)" }}>{loadError}</p>
      ) : (
        <form onSubmit={handleSave} style={{ display: "grid", gap: 10, maxWidth: 520 }}>
          <div style={{ padding: "14px 16px", border: "1px solid var(--border, #e5e7eb)", borderRadius: 8 }}>
            <label htmlFor="admin-contact-alert-email-0" style={{ display: "block", fontSize: 14, fontWeight: 600 }}>
              Contact Alert Email
            </label>
            <p style={{ margin: "2px 0 8px", fontSize: 12, color: "var(--muted, #888)" }}>
              Where we email you when someone submits a contact form on your site.
              Add as many recipients as you like &mdash; they all receive the same
              message. Leave them blank to turn these alerts off.
            </p>
            <div style={{ display: "grid", gap: 8 }}>
              {contactAlertEmails.map((value, index) => (
                <div key={index} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    id={`admin-contact-alert-email-${index}`}
                    type="email"
                    value={value}
                    onChange={(e) => updateRecipient(index, e.target.value)}
                    placeholder="you@example.com"
                    aria-label={`Contact alert recipient ${index + 1}`}
                    style={{
                      width: "100%", maxWidth: 340, padding: "7px 10px", fontSize: 14,
                      border: "1px solid #c9dcea", borderRadius: 7, boxSizing: "border-box",
                    }}
                  />
                  {contactAlertEmails.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeRecipient(index)}
                      aria-label={`Remove recipient ${index + 1}`}
                      title="Remove this recipient"
                      style={{
                        border: "none", background: "none", cursor: "pointer",
                        fontSize: 18, lineHeight: 1, padding: "0 4px",
                        color: "var(--muted, #888)",
                      }}
                    >
                      &times;
                    </button>
                  )}
                </div>
              ))}
            </div>
            {contactAlertEmails.length < MAX_CONTACT_ALERT_RECIPIENTS ? (
              <button
                type="button"
                onClick={addRecipient}
                style={{
                  marginTop: 10, border: "none", background: "none", padding: 0,
                  color: "#0f4f8f", fontSize: 13, fontWeight: 600,
                  cursor: "pointer", textDecoration: "underline",
                }}
              >
                + Add Recipient
              </button>
            ) : (
              <p style={{ margin: "10px 0 0", fontSize: 12, color: "var(--muted, #888)" }}>
                That&rsquo;s the maximum of {MAX_CONTACT_ALERT_RECIPIENTS} recipients.
              </p>
            )}
          </div>
          {saveError && (
            <p className="builder-module-runtime-note" style={{ margin: 0, color: "var(--danger, #c00)" }}>{saveError}</p>
          )}
          {savedNote && (
            <p className="builder-module-runtime-note" style={{ margin: 0, color: "#15803d" }}>{savedNote}</p>
          )}
          <div>
            <button
              type="submit"
              disabled={saving}
              style={{
                padding: "8px 18px", fontSize: 13, fontWeight: 600, borderRadius: 6,
                border: "1px solid #0f4f8f", background: "#0f4f8f", color: "#fff",
                cursor: saving ? "default" : "pointer", opacity: saving ? 0.7 : 1,
                whiteSpace: "nowrap", width: "fit-content",
              }}
            >
              {saving ? "Saving…" : "Save Settings"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

// ── Support request form ────────────────────────────────────────────────────

/** Mirrors PRIORITIES in lib/projectSupportRequestsStore.js and the SQL CHECK. */
const SUPPORT_PRIORITIES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "low", label: "Low — whenever you get to it" },
  { value: "normal", label: "Normal — needs attention soon" },
  { value: "high", label: "High — something is broken" },
  { value: "urgent", label: "Urgent — the site is down" },
];

/** Same ceiling as routes/projectSupport.js, checked here to fail fast. */
const MAX_SCREENSHOT_BASE64_CHARS = 9_000_000;

type SupportRequestRecord = {
  id: string;
  priority: string;
  title: string;
  description: string;
  screenshotUrl: string;
  status: string;
  createdAt: string | null;
};

function supportPriorityLabel(value: string): string {
  switch (value) {
    case "low": return "Low";
    case "high": return "High";
    case "urgent": return "Urgent";
    default: return "Normal";
  }
}

function supportStatusLabel(value: string): string {
  switch (value) {
    case "in_progress": return "In progress";
    case "resolved": return "Resolved";
    case "closed": return "Closed";
    default: return "Open";
  }
}

function formatSupportDate(value: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** Strip the `data:image/png;base64,` prefix a FileReader result carries. */
function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("That file could not be read."));
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Support request form for a tenant's own admin area (/admin-support).
 *
 * Backed by POST/GET /api/support/requests, which pins a project-admin session
 * to its own project — an admin can only ever file against, and read back,
 * the site they belong to.
 */
function AdminSupportFormPreview({
  settings,
  projectId: projectIdProp = "",
}: {
  settings: Record<string, string>;
  projectId?: string;
}) {
  const formTitle      = settings.formTitle || "Request Support";
  const showTitle      = settings.showTitle !== "false";
  const buttonText     = settings.buttonText || "Send Request";
  const showScreenshot = settings.showScreenshot !== "false";
  const showHistory    = settings.showHistory !== "false";
  const historyTitle   = settings.historyTitle || "Your Recent Requests";
  const showContact    = settings.showContact !== "false";
  const contactHeading = settings.contactHeading ?? "Need a hand with your website?";
  const contactIntro   = settings.contactIntro ?? "";
  // Two columns by default: the form and the request history read better side
  // by side than stacked. Falls back to one column on narrow screens.
  const twoColumn      = (settings.layout ?? "two-column") !== "stacked";
  const defaultPriority = SUPPORT_PRIORITIES.some((p) => p.value === settings.defaultPriority)
    ? settings.defaultPriority
    : "normal";

  const [priority, setPriority]       = useState(defaultPriority);
  const [title, setTitle]             = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile]               = useState<File | null>(null);
  const [fileError, setFileError]     = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [successNote, setSuccessNote] = useState("");
  const [warningNote, setWarningNote] = useState("");

  const [history, setHistory] = useState<SupportRequestRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(showHistory);
  const [historyError, setHistoryError] = useState("");

  // Support contact details come from StarCaster > Settings > Projects > Edit.
  // They are platform-only settings that a tenant may READ but not write, so
  // the client cannot change the number they are told to call.
  const [supportEmail, setSupportEmail] = useState("");
  const [supportPhone, setSupportPhone] = useState("");

  const headers = getCrmProjectHeaders(projectIdProp);
  const isPreview = typeof window !== "undefined" && window.location.pathname.includes("builder-preview");

  useEffect(() => {
    if (!showContact) return;
    const projectId = headers["X-Project-ID"] || "";
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    fetch(`/api/admin/site-settings${qs}`, { credentials: "include", headers })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        const s = (d.siteSettings ?? d.data ?? d) as Record<string, unknown>;
        if (s && typeof s === "object") {
          setSupportEmail(String(s.supportEmail ?? ""));
          setSupportPhone(String(s.supportPhone ?? ""));
        }
      })
      // Contact details are a nicety; failing to load them must not stop the
      // admin filing a request, so this stays silent.
      .catch(() => {});
  }, []);

  function loadHistory() {
    if (!showHistory) return;
    const projectId = headers["X-Project-ID"] || "";
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    fetch(`/api/support/requests${qs}`, { credentials: "include", headers })
      .then(async (r) => {
        if (r.status === 401 && !isPreview) {
          window.location.href = "/admin-login";
          return null;
        }
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          // An empty list here would say "you haven't sent any" (SC-980).
          setHistoryError(readApiErrorMessage(body, "Could not load your requests."));
          return null;
        }
        return r.json().catch(() => null);
      })
      .then((d) => {
        if (!d) return;
        const rows = d.supportRequests ?? d.data ?? [];
        if (Array.isArray(rows)) setHistory(rows as SupportRequestRecord[]);
      })
      .catch(() => {})
      .finally(() => setHistoryLoading(false));
  }

  useEffect(loadHistory, []);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setFileError("");
    const picked = e.target.files?.[0] || null;
    if (picked && !picked.type.startsWith("image/")) {
      setFile(null);
      setFileError("Please choose an image file (PNG, JPG or GIF).");
      return;
    }
    setFile(picked);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError("");
    setSuccessNote("");
    setWarningNote("");

    if (!title.trim()) {
      setSubmitError("Please give the issue a short title.");
      return;
    }
    setSubmitting(true);

    try {
      let screenshot: { fileName: string; mimeType: string; fileBase64: string } | undefined;
      if (file) {
        const fileBase64 = await readFileAsBase64(file);
        if (fileBase64.length > MAX_SCREENSHOT_BASE64_CHARS) {
          setSubmitError("That screenshot is too large. Please use an image under about 6MB.");
          return;
        }
        screenshot = { fileName: file.name, mimeType: file.type, fileBase64 };
      }

      const projectId = headers["X-Project-ID"] || "";
      const r = await fetch("/api/support/requests", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          projectId,
          priority,
          title: title.trim(),
          description: description.trim(),
          ...(screenshot ? { screenshot } : {}),
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setSubmitError(readApiErrorMessage(d, "Could not send your request."));
        return;
      }

      // Say what actually happened. The request is saved either way, but if the
      // notification email did not go out, claiming "we have been notified"
      // would be a lie.
      setSuccessNote(d.emailSent
        ? "Thanks — your request has been sent. We'll be in touch."
        : "Your request has been saved, but the notification email could not be sent. Please follow up using the contact details on this page.");
      if (d.screenshotWarning) setWarningNote(String(d.screenshotWarning));

      setTitle("");
      setDescription("");
      setPriority(defaultPriority);
      setFile(null);
      const created = d.supportRequest ?? d.data;
      if (created && typeof created === "object") {
        setHistory((prev) => [created as SupportRequestRecord, ...prev]);
      }
    } catch {
      setSubmitError("Connection error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const fieldStyle: React.CSSProperties = {
    width: "100%", padding: "7px 10px", fontSize: 14,
    border: "1px solid #c9dcea", borderRadius: 7, boxSizing: "border-box",
  };
  const labelStyle: React.CSSProperties = { display: "block", fontSize: 14, fontWeight: 600, marginBottom: 4 };

  return (
    <div className="builder-module-runtime-wrapper" style={{ padding: "1rem" }}>
      {showContact && (contactHeading || contactIntro || supportEmail || supportPhone) ? (
        <div style={{ marginBottom: 22, maxWidth: 560 }}>
          {contactHeading ? (
            <h3 style={{ margin: "0 0 6px", fontSize: 18, fontWeight: 700 }}>{contactHeading}</h3>
          ) : null}
          {contactIntro ? (
            <p style={{ margin: "0 0 10px", fontSize: 14, lineHeight: 1.5 }}>{contactIntro}</p>
          ) : null}
          {supportEmail || supportPhone ? (
            <div style={{ display: "grid", gap: 4, fontSize: 14 }}>
              {supportEmail ? (
                <div><strong>Email:</strong>{" "}
                  <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
                </div>
              ) : null}
              {supportPhone ? (
                <div><strong>Phone:</strong>{" "}
                  <a href={`tel:${supportPhone.replace(/[^\d+]/g, "")}`}>{supportPhone}</a>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        style={twoColumn
          // auto-fit + minmax gives two columns when there is room for two
          // and one when there is not, with no media query — which matters
          // because these are inline styles and cannot carry one.
          ? {
              display: "grid",
              gap: 32,
              gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))",
              alignItems: "start",
            }
          : { display: "grid", gap: 28 }}
      >
        <div>
      {showTitle && <h3 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}>{formTitle}</h3>}

      <form onSubmit={handleSubmit} style={{ display: "grid", gap: 12, maxWidth: 560 }}>
        <div>
          <label htmlFor="admin-support-priority" style={labelStyle}>Priority</label>
          <select
            id="admin-support-priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            style={fieldStyle}
          >
            {SUPPORT_PRIORITIES.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="admin-support-title" style={labelStyle}>Issue Title</label>
          <input
            id="admin-support-title"
            type="text"
            required
            maxLength={200}
            value={title}
            onChange={(e) => { setTitle(e.target.value); setSuccessNote(""); }}
            placeholder="Short summary of the problem"
            style={fieldStyle}
          />
        </div>

        <div>
          <label htmlFor="admin-support-description" style={labelStyle}>Issue Description</label>
          <textarea
            id="admin-support-description"
            rows={6}
            maxLength={5000}
            value={description}
            onChange={(e) => { setDescription(e.target.value); setSuccessNote(""); }}
            placeholder="What happened, what were you doing at the time, and what did you expect instead?"
            style={{ ...fieldStyle, resize: "vertical" }}
          />
        </div>

        {showScreenshot && (
          <div>
            <label htmlFor="admin-support-screenshot" style={labelStyle}>Screenshot (Optional)</label>
            <p style={{ margin: "0 0 6px", fontSize: 12, color: "var(--muted, #888)" }}>
              A picture of what you are seeing helps a lot. Images up to about 6MB.
            </p>
            <input
              id="admin-support-screenshot"
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              style={{ fontSize: 13 }}
            />
            {file && (
              <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--muted, #888)" }}>
                Attached: {file.name}
              </p>
            )}
            {fileError && (
              <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--danger, #c00)" }}>{fileError}</p>
            )}
          </div>
        )}

        {submitError && (
          <p className="builder-module-runtime-note" style={{ margin: 0, color: "var(--danger, #c00)" }}>{submitError}</p>
        )}
        {successNote && (
          <p className="builder-module-runtime-note" style={{ margin: 0, color: "#15803d" }}>{successNote}</p>
        )}
        {warningNote && (
          <p className="builder-module-runtime-note" style={{ margin: 0, color: "#b45309" }}>{warningNote}</p>
        )}

        <div>
          <button
            type="submit"
            disabled={submitting}
            style={{
              padding: "8px 18px", fontSize: 13, fontWeight: 600, borderRadius: 6,
              border: "1px solid #0f4f8f", background: "#0f4f8f", color: "#fff",
              cursor: submitting ? "default" : "pointer", opacity: submitting ? 0.7 : 1,
              whiteSpace: "nowrap", width: "fit-content",
            }}
          >
            {submitting ? "Sending…" : buttonText}
          </button>
        </div>
      </form>
        </div>

      {showHistory && (
        <div style={{ maxWidth: 560 }}>
          <h4 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 700 }}>{historyTitle}</h4>
          {historyLoading ? (
            <p className="builder-module-runtime-note">Loading your requests…</p>
          ) : historyError && history.length === 0 ? (
            <p className="builder-module-runtime-note">{historyError}</p>
          ) : history.length === 0 ? (
            <p className="builder-module-runtime-note">You haven&rsquo;t sent any support requests yet.</p>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {history.map((r) => (
                <div
                  key={r.id}
                  style={{ padding: "10px 14px", border: "1px solid var(--border, #e5e7eb)", borderRadius: 8 }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "baseline" }}>
                    <strong style={{ fontSize: 14 }}>{r.title}</strong>
                    <span style={{ fontSize: 12, color: "var(--muted, #888)", whiteSpace: "nowrap" }}>
                      {formatSupportDate(r.createdAt)}
                    </span>
                  </div>
                  <p style={{ margin: "3px 0 0", fontSize: 12, color: "var(--muted, #888)" }}>
                    {supportPriorityLabel(r.priority)} priority &middot; {supportStatusLabel(r.status)}
                    {r.screenshotUrl ? " · screenshot attached" : ""}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
}

function AdminModulesPreview({
  settings,
  projectId: projectIdProp = "",
}: {
  settings: Record<string, string>;
  projectId?: string;
}) {
  const tableTitle  = settings.tableTitle || "Premium Modules";
  const showTitle   = settings.showTitle !== "false";
  const showToggle  = settings.showToggle !== "false";

  const [enabledModules, setEnabledModules] = useState<Record<string, boolean>>({});
  const [loading, setLoading]   = useState(true);
  const [saving, setSaving]     = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");

  const headers = getCrmProjectHeaders(projectIdProp);

  useEffect(() => {
    const projectId = headers["X-Project-ID"] || "";
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    fetch(`/api/admin/enabled-modules${qs}`, { credentials: "include", headers })
      .then((r) => {
        if (r.status === 401 && !window.location.pathname.includes("builder-preview")) {
          window.location.href = "/admin-login";
          return null;
        }
        if (!r.ok) {
          return r.json().catch(() => ({})).then((body) => {
            throw new Error(readApiErrorMessage(body, "Failed to load module settings"));
          });
        }
        return r.json();
      })
      .then((d) => {
        if (!d) return;
        const mods = d.enabledModules ?? d.data ?? d;
        if (mods && typeof mods === "object" && !Array.isArray(mods)) {
          setEnabledModules(mods as Record<string, boolean>);
        }
      })
      .catch((e: Error) => setLoadError(e.message || "Failed to load module settings"))
      .finally(() => setLoading(false));
  }, []);

  async function toggleModule(key: string, enabled: boolean) {
    setSaving(key);
    const projectId = headers["X-Project-ID"] || "";
    try {
      const r = await fetch("/api/admin/enabled-modules", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ projectId, modules: { [key]: enabled } }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { alert(readApiErrorMessage(d, "Failed to update module")); return; }
      const updated = d.enabledModules ?? d.data ?? d;
      if (updated && typeof updated === "object") setEnabledModules(updated as Record<string, boolean>);
    } catch {
      alert("Failed to update module");
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="builder-module-runtime-wrapper" style={{ padding: "1rem" }}>
      {showTitle && <h3 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 700 }}>{tableTitle}</h3>}
      {loading ? (
        <p className="builder-module-runtime-note">Loading module settings…</p>
      ) : loadError ? (
        <p className="builder-module-runtime-note" style={{ color: "var(--danger, #c00)" }}>{loadError}</p>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {PREMIUM_MODULE_GROUPS.map(({ key, label, description }) => {
            const isEnabled = enabledModules[key] === true;
            const isSaving  = saving === key;
            return (
              <div key={key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", border: "1px solid var(--border, #e5e7eb)", borderRadius: 8, background: isEnabled ? "rgba(15,79,143,0.04)" : undefined }}>
                <div>
                  <strong style={{ fontSize: 14 }}>{label}</strong>
                  <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--muted, #888)" }}>{description}</p>
                </div>
                {showToggle ? (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => toggleModule(key, !isEnabled)}
                    style={{ padding: "6px 16px", fontSize: 13, cursor: isSaving ? "default" : "pointer", background: isEnabled ? "#0f4f8f" : undefined, color: isEnabled ? "#fff" : undefined, borderRadius: 6, border: `1px solid ${isEnabled ? "#0f4f8f" : "#ccc"}`, minWidth: 80 }}
                  >
                    {isSaving ? "…" : isEnabled ? "Enabled" : "Enable"}
                  </button>
                ) : (
                  <span style={{ fontSize: 12, fontWeight: 600, color: isEnabled ? "#0f4f8f" : "var(--muted, #888)" }}>{isEnabled ? "Enabled" : "Disabled"}</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/*
 * The fetch plumbing both blog admin modules need. ONE definition on purpose:
 * the memoisation below is not a tidiness preference, it is the fix for an
 * unbounded request loop, and two copies of it would be two places for that
 * discipline to rot.
 *
 * getCrmProjectHeaders() builds a fresh object on every call, so an unmemoised
 * `headers` is a new identity each render — which makes every dependent
 * useCallback new, which makes the load effect fire again, which sets state,
 * which renders again. The browser gave up with ERR_INSUFFICIENT_RESOURCES
 * rather than a React warning.
 */
function useBlogAdminApi(projectIdProp: string) {
  const headers = useMemo(() => getCrmProjectHeaders(projectIdProp), [projectIdProp]);
  const isPreview = typeof window !== "undefined" && window.location.pathname.includes("builder-preview");

  const projectQuery = useCallback(() => {
    const projectId = headers["X-Project-ID"] || "";
    return projectId ? `projectId=${encodeURIComponent(projectId)}` : "";
  }, [headers]);

  const api = useCallback(async (path: string, init?: RequestInit) => {
    const r = await fetch(path, {
      credentials: "include",
      ...init,
      headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...headers, ...(init?.headers || {}) },
    });
    if (r.status === 401 && !isPreview) {
      window.location.href = "/admin-login";
      return null;
    }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(readApiErrorMessage(d, `Request failed (${r.status})`));
    return d;
  }, [headers, isPreview]);

  return { headers, api, projectQuery };
}

// ── Blog Links manager (admin-blog-links) ───────────────────────────────────

type BlogLinkTerm = {
  /** "category" or "tag" — decides which endpoint lists its articles. */
  kind: "category" | "tag";
  /** Stable identity: a category id, or the tag word itself. */
  key: string;
  label: string;
  /** Categories list articles by slug; tags list them by the word. */
  slug: string;
  postCount: number;
  /**
   * How many of those posts are PUBLISHED — the ones a visitor can actually
   * reach. `null` means the server did not say, which is not the same as none
   * and must never render as "0 live".
   */
  livePostCount: number | null;
};

type BlogLinkArticle = {
  id: string;
  title: string;
  slug: string;
  status: string;
};

/** One tag the Auto-tag run added to a post, with the words that earned it. */
type AutoTagAdded = { tag: string; evidence: string[] };
type AutoTagResultRow = { postId: string; title: string; added: AutoTagAdded[] };
type AutoTagFailure = { postId: string; error: string };
/**
 * The Auto-tag run as the panel sees it (ticket 86bbw4dcp). The CLIENT is the
 * loop: the server takes ten posts per call (lib/blogAutoTagRun.js), so this
 * state advances one batch at a time and the progress line reads off it.
 * `runId` is what Undo needs, and it survives a batch failing partway -- the
 * posts already tagged stay undoable.
 */
type AutoTagRun = {
  step: "idle" | "running" | "done";
  runId: string;
  read: number;
  total: number;
  results: AutoTagResultRow[];
  failed: AutoTagFailure[];
  undone: boolean;
};
const AUTO_TAG_IDLE: AutoTagRun = { step: "idle", runId: "", read: 0, total: 0, results: [], failed: [], undone: false };

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * Only a PUBLISHED post is on the website. The manager counts every post
 * carrying a tag, which is the right number for renaming and removing but not
 * for "what will a visitor see" — and reading it as the second is what made a
 * correct public page look broken on 2026-09-03.
 *
 * Mirrors isLive() in lib/blogTagsStore.js, and matches the filter the public
 * post feed applies (`?status=published`). If those three ever disagree, the
 * manager is lying again.
 */
function isLiveArticle(status: string): boolean {
  return status.trim().toLowerCase() === "published";
}

/** The short line under a tag's count: how many of them a visitor can reach. */
function liveCountNote(term: BlogLinkTerm): string {
  // null is "the server did not say", which must not render as none.
  if (term.kind !== "tag" || term.livePostCount === null) return "";
  if (term.postCount === 0) return "";
  if (term.livePostCount === term.postCount) return "";
  return term.livePostCount === 0 ? "none live" : `${term.livePostCount} live`;
}

/** The count button's tooltip, saying the same thing in a full sentence. */
function liveCountTitle(term: BlogLinkTerm): string {
  const posts = `${term.postCount} post${term.postCount === 1 ? "" : "s"} tagged \u201c${term.label}\u201d`;
  if (term.kind !== "tag" || term.livePostCount === null) return `Show the ${posts}`;
  if (term.livePostCount === term.postCount) return `Show the ${posts} — all published`;
  return term.livePostCount === 0
    ? `Show the ${posts}. None are published, so the website shows none of them.`
    : `Show the ${posts}. ${term.livePostCount} published; the rest are not on the website.`;
}

/**
 * The tenant's blog links manager: a TAG manager, plus hand-picking related
 * articles.
 *
 * WHY THERE IS NO CATEGORY MANAGER HERE. There already is one — the
 * `blog-category-manager` module, which does it properly with slug,
 * description, colour and sort order. The first version of this module shipped
 * a second, worse category list beside it on the same page, which the operator
 * spotted immediately (2026-09-03). Categories appear below only as a way to
 * CHOOSE which articles to relate, never to create, rename or delete.
 *
 * Tags are the half that never had a manager, because they are not a table —
 * they are a `text[]` on each post. So the list is derived, a rename rewrites
 * every post carrying the word, and renaming onto an existing tag MERGES.
 *
 * NOTHING IS TRUNCATED. The first version capped the term list at 320px with
 * `text-overflow: ellipsis`, and on a real tenant page that rendered
 * "Tennis Cha…", "Delray Te…", "clay court…" — the words ARE the content. The
 * tag table uses a `1fr` name column and the article picker is full width.
 *
 * The table deliberately matches `BlogCategoryManagerPreview` above: same
 * bordered container, same uppercase header row, same pencil/cross actions.
 * It has three columns rather than four because a tag genuinely has no slug,
 * description or colour — inventing columns to match a shape would be
 * decoration.
 */
function AdminBlogLinksPreview({
  settings,
  projectId: projectIdProp = "",
  liveSite = false,
}: {
  settings: Record<string, string>;
  projectId?: string;
  /** True on the published admin site, false inside the Builder's own preview. */
  liveSite?: boolean;
}) {
  /*
   * "Tag Manager" is what this module now is (86bbuhph0), and it is the
   * fallback its own settings panel declares. It used to default to "Blog
   * Links" while the panel said "Tag Manager", so the panel showed the
   * operator an effective title the page did not render.
   */
  const panelTitle     = settings.panelTitle || "Tag Manager";
  const showTitle      = settings.showTitle !== "false";
  /** The tag table. Keeps the original `showTags` key so saved pages carry over. */
  const showTagManager = settings.showTags !== "false";
  const accent         = settings.accentColor || "#0f4f8f";
  /*
   * Where a post in the "posts with this tag" popup opens. The default is the
   * slug the admin scaffold gives every tenant's Blog Manager
   * (lib/projectAdminScaffold.js), so it is a convention rather than a guess —
   * the setting exists for a tenant who renamed that page.
   */
  const managerPageUrl = (settings.managerPageUrl || "/admin-blog-manager").trim();
  const postViewUrl    = (settings.postViewUrl || "/blog-post-view").trim();
  /** The Auto-tag extension's button (ticket 86bbw4dcp). */
  const showAutoTag    = settings.showAutoTag !== "false";
  const autoTagLabel   = settings.autoTagButtonLabel || "Auto-tag";

  const [terms, setTerms]       = useState<BlogLinkTerm[]>([]);

  const [loadingTerms, setLoadingTerms]       = useState(true);
  const [busy, setBusy]     = useState(false);
  const [error, setError]   = useState("");
  const [note, setNote]     = useState("");
  const [autoTag, setAutoTag] = useState<AutoTagRun>(AUTO_TAG_IDLE);

  /** The tag being renamed, and the box holding the new name. */
  const [editTag, setEditTag]   = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState("");

  /*
   * The "which posts carry this tag?" popup. `postsTag` is the open/closed
   * state AND the heading, so there is never a modal with no tag behind it.
   * The error is kept separate from the list because an empty list and a
   * failed load must not render the same — "this tag has no posts" would be a
   * lie told by a dropped request.
   */
  const [postsTag, setPostsTag] = useState<string | null>(null);
  const [tagPosts, setTagPosts] = useState<BlogLinkArticle[]>([]);
  const [tagPostsLoading, setTagPostsLoading] = useState(false);
  const [tagPostsError, setTagPostsError] = useState("");

  const { headers, api, projectQuery } = useBlogAdminApi(projectIdProp);

  /*
   * Open the popup for one tag and load its posts. The same endpoint the
   * relate picker below already uses — a tag's posts are a read the server
   * has always been able to answer.
   */
  const openTagPosts = useCallback(async (tag: string) => {
    setPostsTag(tag);
    setTagPosts([]);
    setTagPostsError("");
    setTagPostsLoading(true);
    try {
      const q = projectQuery();
      const d = await api(`/api/blog/tags/posts?tag=${encodeURIComponent(tag)}${q ? `&${q}` : ""}`);
      const rows = (d?.posts ?? d?.data ?? []) as Array<Record<string, unknown>>;
      setTagPosts((Array.isArray(rows) ? rows : []).map((row) => ({
        id: String(row.id || ""),
        title: String(row.title || "(untitled)"),
        slug: String(row.slug || ""),
        status: String(row.status || ""),
      })));
    } catch (e) {
      // Never fall through to an empty list: that reads as "no posts".
      setTagPostsError((e as Error).message || "Could not load the posts for this tag.");
    } finally {
      setTagPostsLoading(false);
    }
  }, [api, projectQuery]);

  const closeTagPosts = useCallback(() => {
    setPostsTag(null);
    setTagPosts([]);
    setTagPostsError("");
  }, []);

  /*
   * Escape closes it. This is a document listener rather than onKeyDown on the
   * dialog: a key handler on the element only fires when focus is already
   * inside it, and the popup opens from a click on the count, which leaves
   * focus on the button outside.
   */
  useEffect(() => {
    if (postsTag === null) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeTagPosts(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [postsTag, closeTagPosts]);

  /*
   * Reload the tags. Called after every write, so counts stay true.
   *
   * Tags only. This module used to fetch the categories as well, because it
   * also held the article picker, which offered either taxonomy. The picker
   * moved to `admin-related-articles` (86bbuhph0) and the category rows were
   * left being fetched and then dropped on the floor -- a request on every
   * load for rows that reach nothing, since the table below renders
   * `tagTerms` alone.
   */
  const loadTerms = useCallback(async () => {
    setLoadingTerms(true);
    try {
      const next: BlogLinkTerm[] = [];
      const d = await api(`/api/blog/tags?${projectQuery()}`);
      const rows = (d?.tags ?? d?.data ?? []) as Array<Record<string, unknown>>;
      for (const row of Array.isArray(rows) ? rows : []) {
        const tag = String(row.tag || "");
        if (!tag) continue;
        // An older server that does not send livePostCount leaves it null.
        // Defaulting it to 0 would tell the operator every tag is dead.
        const live = row.livePostCount;
        next.push({
          kind: "tag",
          key: `tag:${tag}`,
          label: tag,
          slug: tag,
          postCount: Number(row.postCount ?? 0),
          livePostCount: live === undefined || live === null ? null : Number(live),
        });
      }
      setTerms(next);
      setError("");
    } catch (e) {
      setError((e as Error).message || "Could not load the blog tags.");
    } finally {
      setLoadingTerms(false);
    }
  }, [api, projectQuery]);

  useEffect(() => { void loadTerms(); }, [loadTerms]);

  function startRenameTag(tag: string) {
    setEditTag(tag);
    setTagDraft(tag);
    setNote("");
    setError("");
  }

  function cancelRenameTag() {
    setEditTag(null);
    setTagDraft("");
  }

  async function submitRenameTag(e: React.FormEvent) {
    e.preventDefault();
    const from = editTag || "";
    const to = tagDraft.trim();
    if (!from || !to || to === from) { cancelRenameTag(); return; }
    setBusy(true);
    setError("");
    try {
      const d = await api(`/api/blog/tags/rename`, {
        method: "POST",
        body: JSON.stringify({ from, to, projectId: headers["X-Project-ID"] || "" }),
      });
      const result = (d?.result ?? d?.data ?? {}) as { updated?: number; merged?: boolean };
      setNote(
        `${result.merged ? "Merged" : "Renamed"} across ${Number(result.updated ?? 0)} post${Number(result.updated ?? 0) === 1 ? "" : "s"}.`
      );
      cancelRenameTag();
      await loadTerms();
    } catch (err) {
      setError((err as Error).message || "Could not rename the tag.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveTag(tag: string, postCount: number) {
    const ok = window.confirm(
      `Remove the tag "${tag}" from ${postCount} post${postCount === 1 ? "" : "s"}? The posts themselves are not deleted.`
    );
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      const d = await api(`/api/blog/tags`, {
        method: "DELETE",
        body: JSON.stringify({ tag, projectId: headers["X-Project-ID"] || "" }),
      });
      const result = (d?.result ?? d?.data ?? {}) as { updated?: number };
      setNote(`Removed the tag from ${Number(result.updated ?? 0)} post${Number(result.updated ?? 0) === 1 ? "" : "s"}.`);
      if (editTag === tag) cancelRenameTag();
      await loadTerms();
    } catch (err) {
      setError((err as Error).message || "Could not remove the tag.");
    } finally {
      setBusy(false);
    }
  }

  /**
   * One click: read every post, add the clearly matching EXISTING tags, show
   * what changed. Confirms with the real counts first, then drives the server
   * in batches (the same shape BlogImportPanel uses -- one long request would
   * be cut off). A batch that fails leaves the earlier ones applied AND
   * undoable: the run id is kept, so the Undo button still appears.
   */
  async function handleAutoTag() {
    setError("");
    setNote("");
    setBusy(true);
    let run: AutoTagRun = AUTO_TAG_IDLE;
    try {
      const q = projectQuery();
      const c = await api(`/api/blog/tags/auto-tag/candidates${q ? `?${q}` : ""}`);
      const cand = (c?.candidates ?? c?.data ?? {}) as { postIds?: string[]; total?: number; tagCount?: number; batchSize?: number };
      const ids = Array.isArray(cand.postIds) ? cand.postIds.map(String) : [];
      const tagCount = Number(cand.tagCount ?? 0);
      const batchSize = Math.max(1, Number(cand.batchSize ?? 10));
      if (!ids.length) { setError("This project has no blog posts to tag."); return; }
      if (!tagCount) { setError("No tags exist yet — add one on a post first, and Auto-tag can spread it."); return; }
      const ok = window.confirm(
        `Read ${plural(ids.length, "post")} and add matching tags from your ${plural(tagCount, "existing tag")}? Nothing new is invented, and you can undo the run.`
      );
      if (!ok) return;

      run = { ...AUTO_TAG_IDLE, step: "running", total: ids.length };
      setAutoTag(run);
      for (let i = 0; i < ids.length; i += batchSize) {
        const slice = ids.slice(i, i + batchSize);
        const d = await api(`/api/blog/tags/auto-tag`, {
          method: "POST",
          body: JSON.stringify({ runId: run.runId || undefined, postIds: slice, projectId: headers["X-Project-ID"] || "" }),
        });
        const batch = (d?.run ?? d?.data ?? {}) as { runId?: string; results?: AutoTagResultRow[]; failed?: AutoTagFailure[] };
        run = {
          ...run,
          runId: String(batch.runId || run.runId),
          read: Math.min(ids.length, i + slice.length),
          results: [...run.results, ...(Array.isArray(batch.results) ? batch.results : [])],
          failed: [...run.failed, ...(Array.isArray(batch.failed) ? batch.failed : [])],
        };
        setAutoTag(run);
      }
      run = { ...run, step: "done" };
      setAutoTag(run);
      const tagged = run.results.filter((r) => r.added.length > 0);
      const tags = tagged.reduce((n, r) => n + r.added.length, 0);
      const untouched = run.results.length - tagged.length;
      setNote(
        tagged.length > 0
          ? `Added ${plural(tags, "tag")} across ${plural(tagged.length, "post")}.${untouched > 0 ? ` ${plural(untouched, "post")} already had every matching tag.` : ""}${run.failed.length ? ` ${plural(run.failed.length, "post")} could not be saved — listed below.` : ""}`
          : "No post gained a tag — every clear match was already tagged."
      );
      // Read the counts back rather than trusting the response.
      await loadTerms();
    } catch (e) {
      setError((e as Error).message || "Auto-tag could not finish.");
      // Whatever was tagged before the failure is real and undoable: keep the run visible.
      if (run.step === "running") setAutoTag({ ...run, step: "done" });
    } finally {
      setBusy(false);
    }
  }

  /** Remove exactly what this run added -- the server recomputes the scope now, then confirms with it. */
  async function handleUndoAutoTag() {
    const runId = autoTag.runId;
    if (!runId) return;
    setError("");
    setNote("");
    setBusy(true);
    try {
      const q = projectQuery();
      const d = await api(`/api/blog/tags/auto-tag/${encodeURIComponent(runId)}${q ? `?${q}` : ""}`);
      const scope = (d?.run ?? d?.data ?? {}) as { tagsStillPresent?: number; postCount?: number; undone?: boolean };
      if (scope.undone) {
        setNote("This run was already undone.");
        setAutoTag((prev) => ({ ...prev, undone: true }));
        return;
      }
      const n = Number(scope.tagsStillPresent ?? 0);
      const ok = window.confirm(
        `Remove the ${plural(n, "tag")} this run added across ${plural(Number(scope.postCount ?? 0), "post")}? Tags you added by hand stay.`
      );
      if (!ok) return;
      const u = await api(`/api/blog/tags/auto-tag/${encodeURIComponent(runId)}/undo`, {
        method: "POST",
        body: JSON.stringify({ projectId: headers["X-Project-ID"] || "" }),
      });
      const result = (u?.undo ?? u?.data ?? {}) as { restored?: unknown[]; failed?: AutoTagFailure[]; undone?: boolean };
      const restored = Array.isArray(result.restored) ? result.restored.length : 0;
      const failed = Array.isArray(result.failed) ? result.failed : [];
      setNote(
        failed.length
          ? `Restored ${plural(restored, "post")}; ${plural(failed.length, "post")} could not be restored: ${failed.map((f) => f.error).join("; ")}`
          : `Restored ${plural(restored, "post")}. The tags this run added are gone.`
      );
      setAutoTag((prev) => ({ ...prev, undone: Boolean(result.undone) }));
      await loadTerms();
    } catch (e) {
      setError((e as Error).message || "Could not undo the run.");
    } finally {
      setBusy(false);
    }
  }

  const tagTerms      = terms.filter((t) => t.kind === "tag");
  const autoTagged    = autoTag.results.filter((r) => r.added.length > 0);

  /*
   * The same three inline-style vocabularies BlogCategoryManagerPreview uses,
   * so the two tables read as one family on the page they share. Inline rather
   * than classed for the same reason that component is: this markup renders
   * inside arbitrary tenant themes, and an explicit value cannot be reached by
   * a theme rule the way a bare element or a generic class can.
   */
  const TAG_COLUMNS = "1fr 84px 76px";
  const headStyle: CSSProperties = {
    display: "grid", gridTemplateColumns: TAG_COLUMNS, gap: "0 12px",
    padding: "7px 12px", background: "#f8fafc", borderBottom: "1px solid #e4ecf2",
    fontSize: "0.6875rem", fontWeight: 700, color: "#587592",
    textTransform: "uppercase", alignItems: "center",
  };
  const labelStyle: CSSProperties = { display: "block", fontSize: "0.8125rem", fontWeight: 600, color: "#374151", marginBottom: "0.25rem" };
  const inputStyle: CSSProperties = { width: "100%", padding: "0.5rem 0.625rem", border: "1px solid #d1d5db", borderRadius: 6, fontSize: "0.875rem", boxSizing: "border-box" };
  const sectionTitle: CSSProperties = { margin: "0 0 0.75rem", fontSize: "1rem", fontWeight: 700, color: "#1a202c" };

  return (
    <div className="admin-blog-links" style={{ fontFamily: "sans-serif" }}>
      {showTitle && <h3 className="admin-blog-links-title">{panelTitle}</h3>}

      {error && <div className="admin-blog-links-error" role="alert">{error}</div>}
      {note && !error && <div className="admin-blog-links-note">{note}</div>}

      {showTagManager && (
        <section style={{ marginBottom: "1.75rem" }}>
          <h4 style={sectionTitle}>Tags</h4>

          {showAutoTag && (
            <div className="admin-blog-links-autotag" style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
              <button
                type="button"
                className="admin-blog-links-autotag-btn"
                onClick={() => void handleAutoTag()}
                disabled={busy || !liveSite || autoTag.step === "running"}
                style={{
                  padding: "0.5rem 1rem", background: accent, color: "#fff", border: "none",
                  borderRadius: 6, fontWeight: 700, fontSize: "0.875rem",
                  cursor: busy || !liveSite ? "default" : "pointer",
                  opacity: busy || !liveSite ? 0.45 : 1,
                }}
                title={liveSite ? "Add your existing tags to every post that clearly matches them" : "Runs on the admin site, not in the Builder"}
              >
                {autoTag.step === "running" ? "Tagging…" : autoTagLabel}
              </button>
              {autoTag.step !== "idle" && (
                <span className="admin-blog-links-autotag-progress" aria-live="polite" style={{ fontSize: "0.8125rem", color: "#4b5563" }}>
                  {autoTag.read} of {autoTag.total} posts read{autoTag.step === "done" ? " — done" : "…"}
                </span>
              )}
              {autoTag.step === "done" && autoTag.runId && !autoTag.undone && (
                <button
                  type="button"
                  className="admin-blog-links-autotag-undo"
                  onClick={() => void handleUndoAutoTag()}
                  disabled={busy}
                  style={{ padding: "0.45rem 0.9rem", background: "#fff", color: "#b91c1c", border: "1px solid #fca5a5", borderRadius: 6, fontWeight: 600, fontSize: "0.8125rem", cursor: busy ? "default" : "pointer" }}
                  title="Remove exactly the tags this run added"
                >
                  Undo this run
                </button>
              )}
              <BuilderOnlyNote liveSite={liveSite} style={{ margin: 0, padding: "0.4rem 0.75rem", fontSize: "0.8125rem" }}>
                {autoTagLabel} runs on the admin site, not in the Builder — open the admin page to use it.
              </BuilderOnlyNote>
            </div>
          )}

          {showAutoTag && autoTag.step === "done" && (autoTagged.length > 0 || autoTag.failed.length > 0) && (
            <div className="admin-blog-links-autotag-results" style={{ border: "1px solid #e2e8f0", borderRadius: 8, overflow: "hidden", marginBottom: "0.75rem" }}>
              <div style={{ ...headStyle, gridTemplateColumns: "1fr 1.4fr" }}>
                <span>{autoTag.undone ? "Post (tags removed again)" : "Post"}</span>
                <span>{autoTag.undone ? "Tags this run had added" : "Tags added"}</span>
              </div>
              {autoTagged.map((row, i) => {
                const editHref = `${managerPageUrl}${managerPageUrl.includes("?") ? "&" : "?"}id=${encodeURIComponent(row.postId)}`;
                return (
                  <div
                    key={row.postId}
                    className="admin-blog-links-autotag-row"
                    style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: "0 12px", padding: "8px 12px", alignItems: "start", borderBottom: i < autoTagged.length - 1 || autoTag.failed.length ? "1px solid #f0f4f8" : undefined, opacity: autoTag.undone ? 0.6 : 1 }}
                  >
                    <a href={editHref} style={{ fontSize: "0.875rem", fontWeight: 600, color: "#1a202c", overflowWrap: "anywhere" }}>{row.title || "(untitled)"}</a>
                    <span style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                      {row.added.map((a) => (
                        <span
                          key={a.tag}
                          className="admin-blog-links-autotag-tag"
                          title={a.evidence.length ? `Earned by: ${a.evidence.join(", ")}` : undefined}
                          style={{ fontSize: "0.75rem", fontWeight: 600, padding: "2px 8px", borderRadius: 999, background: "#eef4fb", color: accent, textDecoration: autoTag.undone ? "line-through" : "none" }}
                        >{a.tag}</span>
                      ))}
                    </span>
                  </div>
                );
              })}
              {autoTag.failed.map((f) => (
                <div key={f.postId} className="admin-blog-links-autotag-failed" role="alert" style={{ padding: "8px 12px", fontSize: "0.8125rem", color: "#b91c1c", background: "#fef2f2" }}>
                  Post {f.postId}: {f.error}
                </div>
              ))}
            </div>
          )}

          {loadingTerms ? (
            <div style={{ padding: "1rem", color: "#888", textAlign: "center" }}>Loading…</div>
          ) : tagTerms.length === 0 ? (
            <div style={{ padding: "1rem", color: "#888", textAlign: "center", border: "1px dashed #ccc", borderRadius: 8 }}>
              No tags yet. Tags come from the posts themselves — add one on a post and it appears here.
            </div>
          ) : (
            <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, overflow: "hidden" }}>
              <div style={headStyle}>
                <span>Name</span>
                <span style={{ textAlign: "right" }}>Posts</span>
                <span style={{ textAlign: "right" }}>Actions</span>
              </div>
              {tagTerms.map((term, i) => (
                <div
                  key={term.key}
                  style={{
                    display: "grid", gridTemplateColumns: TAG_COLUMNS, gap: "0 12px",
                    padding: "8px 12px", alignItems: "center",
                    borderBottom: i < tagTerms.length - 1 ? "1px solid #f0f4f8" : undefined,
                    background: editTag === term.label ? "#f2f8ff" : undefined,
                  }}
                >
                  {/* No ellipsis and no width cap: the tag IS the content. A long
                      tag wraps onto a second line rather than being cut off. */}
                  <span style={{ fontSize: "0.875rem", fontWeight: 600, color: "#1a202c", overflowWrap: "anywhere" }}>
                    {term.label}
                  </span>
                  {/* The count is the affordance: it opens the list of posts
                      carrying this tag. A tag with no posts is not a button —
                      a control that opens an empty box is worse than a number. */}
                  <span style={{ fontSize: "0.8125rem", textAlign: "right" }}>
                    {term.postCount > 0 ? (
                      <button
                        type="button"
                        className="admin-blog-links-count-btn"
                        onClick={() => void openTagPosts(term.label)}
                        title={liveCountTitle(term)}
                        style={{
                          background: "none", border: "none", padding: 0, cursor: "pointer",
                          font: "inherit", color: accent, textDecoration: "underline",
                        }}
                      >{term.postCount}</button>
                    ) : (
                      <span style={{ color: "#94a3b8" }}>{term.postCount}</span>
                    )}
                    {/* The count alone told the operator "13" for a tag whose
                        thirteen posts were all drafts, while the public tag
                        page correctly showed none — and that read as a broken
                        site (2026-09-03). The number of posts a VISITOR can
                        reach belongs beside it, not behind a click.
                        Only shown when it differs from the total, and never
                        when the server did not say (null ≠ none). */}
                    {liveCountNote(term) ? (
                      <span
                        style={{
                          display: "block",
                          fontSize: "0.6875rem",
                          lineHeight: 1.3,
                          marginTop: 1,
                          color: term.livePostCount === 0 ? "#b45309" : "#64748b",
                        }}
                      >
                        {liveCountNote(term)}
                      </span>
                    ) : null}
                  </span>
                  <span style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      onClick={() => startRenameTag(term.label)}
                      disabled={busy}
                      style={{ background: "none", border: "none", cursor: "pointer", color: accent, fontSize: "1rem", padding: 0, lineHeight: 1 }}
                      title={`Rename "${term.label}" everywhere`}
                    >✎</button>
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(term.label, term.postCount)}
                      disabled={busy}
                      style={{ background: "none", border: "none", cursor: "pointer", color: "#e53e3e", fontSize: "0.9rem", padding: 0, lineHeight: 1 }}
                      title={`Remove "${term.label}" from every post`}
                    >✕</button>
                  </span>
                </div>
              ))}
            </div>
          )}

          {/*
            An EDIT form only, never a create form. A tag cannot exist without
            a post carrying it, so a "New Tag" box would be a control that
            cannot do anything — the note below says where tags come from
            instead of offering a button that lies.
          */}
          {editTag !== null ? (
            <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: "1.25rem", background: "#fafbfc", marginTop: "1rem" }}>
              <h4 style={sectionTitle}>Rename Tag</h4>
              <form onSubmit={submitRenameTag}>
                <div style={{ marginBottom: "0.75rem" }}>
                  <label style={labelStyle}>Name *</label>
                  <input
                    type="text"
                    style={inputStyle}
                    value={tagDraft}
                    onChange={(e) => setTagDraft(e.target.value)}
                    placeholder={editTag}
                    aria-label={`New name for the tag ${editTag}`}
                    autoFocus
                  />
                </div>
                <p style={{ margin: "0 0 0.9rem", fontSize: "0.8125rem", color: "#718096" }}>
                  Renaming changes this tag on every post that carries it.{" "}
                  <strong>Renaming it to a tag that already exists merges the two</strong>, and no
                  post ends up with it twice.
                </p>
                <div style={{ display: "flex", gap: "0.75rem" }}>
                  <button
                    type="submit"
                    disabled={busy || !tagDraft.trim() || tagDraft.trim() === editTag}
                    style={{ padding: "0.5rem 1rem", background: accent, color: "#fff", border: "none", borderRadius: 6, fontWeight: 700, cursor: "pointer", fontSize: "0.875rem" }}
                  >
                    {busy ? "Saving…" : "Rename Tag"}
                  </button>
                  <button
                    type="button"
                    onClick={cancelRenameTag}
                    disabled={busy}
                    style={{ padding: "0.5rem 1rem", background: "none", color: "#4a5568", border: "1px solid #d1d5db", borderRadius: 6, cursor: "pointer", fontSize: "0.875rem" }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          ) : tagTerms.length > 0 ? (
            <p style={{ margin: "0.75rem 0 0", fontSize: "0.8125rem", color: "#718096" }}>
              Tags come from the posts themselves. Use ✎ to rename one across every post that
              carries it, or ✕ to remove it from all of them.
            </p>
          ) : null}
        </section>
      )}


      {/*
        The posts carrying one tag. Portalled to <body> through
        BuilderBodyPortal for the reason that component documents, and for a
        second one specific to this module: it renders inside ARBITRARY tenant
        themes, where a site rule has already blown one of this panel's own
        controls out to 1056px (docs/BLOG_LINKS_MANAGER.md). A popup left
        inside the tenant's container inherits whatever that theme does to
        positioned children.
      */}
      {postsTag !== null && (
        <BuilderBodyPortal>
          <div
            className="admin-blog-links-posts-overlay"
            onClick={closeTagPosts}
            role="presentation"
          >
            <div
              aria-label={`Posts tagged ${postsTag}`}
              aria-modal="true"
              className="admin-blog-links-posts-modal"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
            >
              <div className="admin-blog-links-posts-header">
                {/* The tag is the content here too — it wraps, never clips. */}
                <strong style={{ overflowWrap: "anywhere" }}>Posts tagged “{postsTag}”</strong>
                <button
                  type="button"
                  className="admin-blog-links-posts-close"
                  onClick={closeTagPosts}
                  aria-label="Close"
                >✕</button>
              </div>

              {/* The header counts what is IN the box; this line says how much
                  of it the public site shows. Rendered only once the posts are
                  actually loaded — a summary written over a pending or failed
                  request would be a number nobody measured. */}
              {!tagPostsLoading && !tagPostsError && tagPosts.length > 0 ? (
                (() => {
                  const live = tagPosts.filter((post) => isLiveArticle(post.status)).length;
                  const total = tagPosts.length;
                  if (live === total) return null;
                  return (
                    <p
                      className="admin-blog-links-posts-live-note"
                      style={{
                        margin: "0 0 2px",
                        padding: "8px 12px",
                        fontSize: "0.8125rem",
                        lineHeight: 1.45,
                        color: "#7c4a05",
                        background: "#fff7ed",
                        borderBottom: "1px solid #fed7aa",
                      }}
                    >
                      <strong>{live} of {total} published.</strong>{" "}
                      {live === 0
                        ? "None of these are on the website yet — a draft carries the tag but visitors cannot see it, so the public tag page shows nothing."
                        : "The rest are drafts, which carry the tag but do not appear on the website."}
                    </p>
                  );
                })()
              ) : null}

              <div className="admin-blog-links-posts-body">
                {tagPostsLoading ? (
                  <p className="admin-blog-links-posts-empty">Loading…</p>
                ) : tagPostsError ? (
                  /* An error is NOT an empty list. Saying "no posts" here
                     would be a lie told by a dropped request. */
                  <p className="admin-blog-links-posts-error" role="alert">{tagPostsError}</p>
                ) : tagPosts.length === 0 ? (
                  <p className="admin-blog-links-posts-empty">No posts carry this tag.</p>
                ) : (
                  tagPosts.map((post) => {
                    const editHref = `${managerPageUrl}${managerPageUrl.includes("?") ? "&" : "?"}id=${encodeURIComponent(post.id)}`;
                    const viewHref = post.slug
                      ? `${postViewUrl}${postViewUrl.includes("?") ? "&" : "?"}post=${encodeURIComponent(post.slug)}`
                      : "";
                    return (
                      <div className="admin-blog-links-posts-row" key={post.id}>
                        <span className="admin-blog-links-posts-title" style={{ overflowWrap: "anywhere" }}>
                          {post.title}
                          {post.status && post.status !== "published" && (
                            <span className="admin-blog-links-posts-status">{post.status}</span>
                          )}
                        </span>
                        {/* The same two controls the Blog Manager's own rows
                            use, in the same order — not a third convention. */}
                        <span className="admin-blog-links-posts-actions">
                          <AdminTableIconButton
                            icon="view"
                            label="View"
                            href={viewHref || undefined}
                            linkTarget="_blank"
                            disabled={!viewHref}
                            onClick={!viewHref ? () => {} : undefined}
                          />
                          <AdminTableIconButton
                            icon="edit"
                            label="Edit"
                            href={editHref}
                          />
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="admin-blog-links-posts-footer">
                <button type="button" className="admin-blog-links-posts-btn" onClick={closeTagPosts}>Close</button>
              </div>
            </div>
          </div>
        </BuilderBodyPortal>
      )}
    </div>
  );
}

/**
 * Related Articles (`admin-related-articles`).
 *
 * Split out of `admin-blog-links` on 2026-09-03 (86bbuhph0) at the operator's
 * request: "The Related Articles section is part of the Tag Manager module.
 * That should be a separate module." They had shared a component only because
 * the original spec described one "blog links" panel — they share no state,
 * and each already had its own on/off setting.
 *
 * Categories appear here ONLY as a way to choose which articles to relate.
 * Creating, renaming and deleting them belongs to `blog-category-manager`,
 * which already does it properly — shipping a second, worse category list is
 * a mistake this feature has already made once (86bbue8ux).
 *
 * Relations are MUTUAL: relating A to B relates B to A, which is why the
 * button reads "Relate Checked" rather than "Relate to".
 */
function AdminRelatedArticlesPreview({
  settings,
  projectId: projectIdProp = "",
}: {
  settings: Record<string, string>;
  projectId?: string;
}) {
  const panelTitle     = settings.panelTitle || "Related Articles";
  const showTitle      = settings.showTitle !== "false";
  /** Whether categories are offered in the picker (they are never edited here). */
  const offerCategories = settings.showCategories !== "false";
  const relateLabel    = settings.relateButtonLabel || "Relate Checked";
  const articleStatus  = settings.articleStatus || "all";
  const accent         = settings.accentColor || "#0f4f8f";

  const [terms, setTerms]       = useState<BlogLinkTerm[]>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [articles, setArticles] = useState<BlogLinkArticle[]>([]);
  const [checked, setChecked]   = useState<Set<string>>(new Set());
  const [relatedTitles, setRelatedTitles] = useState<Record<string, string[]>>({});

  const [loadingTerms, setLoadingTerms]       = useState(true);
  const [loadingArticles, setLoadingArticles] = useState(false);
  const [busy, setBusy]     = useState(false);
  const [error, setError]   = useState("");
  const [note, setNote]     = useState("");

  const { headers, api, projectQuery } = useBlogAdminApi(projectIdProp);

  /** Both taxonomies, because either can be used to choose articles. */
  const loadTerms = useCallback(async () => {
    setLoadingTerms(true);
    try {
      const next: BlogLinkTerm[] = [];
      if (offerCategories) {
        const d = await api(`/api/blog/categories?${projectQuery()}`);
        const rows = (d?.categories ?? d?.data ?? []) as Array<Record<string, unknown>>;
        for (const row of Array.isArray(rows) ? rows : []) {
          next.push({
            kind: "category",
            key: String(row.id || ""),
            label: String(row.name || "(untitled)"),
            slug: String(row.slug || ""),
            postCount: 0,
            livePostCount: null,
          });
        }
      }
      const d = await api(`/api/blog/tags?${projectQuery()}`);
      const rows = (d?.tags ?? d?.data ?? []) as Array<Record<string, unknown>>;
      for (const row of Array.isArray(rows) ? rows : []) {
        const tag = String(row.tag || "");
        if (!tag) continue;
        // This picker never shows a live count, but the field is part of the
        // shared term shape. Null, not 0, when the server does not send one —
        // 0 would be a claim that the tag has no published posts.
        const live = row.livePostCount;
        next.push({
          kind: "tag",
          key: `tag:${tag}`,
          label: tag,
          slug: tag,
          postCount: Number(row.postCount ?? 0),
          livePostCount: live === undefined || live === null ? null : Number(live),
        });
      }
      setTerms(next);
      setError("");
    } catch (e) {
      setError((e as Error).message || "Could not load the blog taxonomy.");
    } finally {
      setLoadingTerms(false);
    }
  }, [api, projectQuery, offerCategories]);

  useEffect(() => { void loadTerms(); }, [loadTerms]);


  /** Articles under a term, plus each one's existing relations. */
  const loadArticles = useCallback(async (term: BlogLinkTerm) => {
    setLoadingArticles(true);
    setChecked(new Set());
    try {
      const q = projectQuery();
      const path = term.kind === "category"
        ? `/api/blog/posts?category=${encodeURIComponent(term.slug)}&limit=100${q ? `&${q}` : ""}`
        : `/api/blog/tags/posts?tag=${encodeURIComponent(term.slug)}${q ? `&${q}` : ""}`;
      const d = await api(path);
      const rows = (d?.posts ?? d?.data ?? []) as Array<Record<string, unknown>>;
      let list: BlogLinkArticle[] = (Array.isArray(rows) ? rows : []).map((row) => ({
        id: String(row.id || ""),
        title: String(row.title || "(untitled)"),
        slug: String(row.slug || ""),
        status: String(row.status || ""),
      })).filter((a) => a.id);
      if (articleStatus !== "all") list = list.filter((a) => a.status === articleStatus);
      setArticles(list);

      // ONE request for the whole project's relations, not one per article: a
      // per-article loop is N+1 requests, and on a blog of any size that is a
      // request storm rather than a page load. The pairing arithmetic is the
      // same tested helper the store uses, so the two cannot disagree.
      const all = await api(`/api/blog/relations${q ? `?${q}` : ""}`);
      const pairs = (Array.isArray(all?.relations) ? all.relations : Array.isArray(all?.data) ? all.data : []) as PostRelationPair[];
      const byId = new Map(list.map((a) => [a.id, a.title]));
      const titles: Record<string, string[]> = {};
      for (const article of list) {
        titles[article.id] = relatedIdsFor(article.id, pairs)
          .map((id) => byId.get(String(id)) || "")
          .filter(Boolean);
      }
      setRelatedTitles(titles);
      setError("");
    } catch (e) {
      setError((e as Error).message || "Could not load the articles.");
      setArticles([]);
    } finally {
      setLoadingArticles(false);
    }
  }, [api, projectQuery, articleStatus]);

  const selected = terms.find((t) => t.key === selectedKey) || null;

  function selectTerm(key: string) {
    setSelectedKey(key);
    setNote("");
    const term = terms.find((t) => t.key === key);
    if (term) void loadArticles(term);
    else { setArticles([]); setRelatedTitles({}); setChecked(new Set()); }
  }

  function toggleChecked(id: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setNote("");
  }

  async function handleRelate() {
    const ids = [...checked];
    if (ids.length < 2) {
      setError("Check at least two articles to relate them to each other.");
      return;
    }
    setBusy(true);
    setError("");
    setNote("");
    try {
      const d = await api(`/api/blog/relations`, {
        method: "POST",
        body: JSON.stringify({ postIds: ids, projectId: headers["X-Project-ID"] || "" }),
      });
      const result = (d?.result ?? d?.data ?? {}) as { added?: number; alreadyRelated?: number };
      const added = Number(result.added ?? 0);
      const already = Number(result.alreadyRelated ?? 0);
      setNote(
        added > 0
          ? `Linked ${ids.length} articles${already > 0 ? ` (${already} link${already === 1 ? "" : "s"} already existed)` : ""}.`
          : "Those articles were already related to each other."
      );
      // Read the relations back rather than trusting the response: this is the
      // list the module will actually render.
      if (selected) await loadArticles(selected);
      setChecked(new Set(ids));
    } catch (e) {
      setError((e as Error).message || "Could not save the relations.");
    } finally {
      setBusy(false);
    }
  }

  const tagTerms      = terms.filter((t) => t.kind === "tag");
  const categoryTerms = terms.filter((t) => t.kind === "category");

  const labelStyle: CSSProperties = { display: "block", fontSize: "0.8125rem", fontWeight: 600, color: "#374151", marginBottom: "0.25rem" };
  const inputStyle: CSSProperties = { width: "100%", padding: "0.5rem 0.625rem", border: "1px solid #d1d5db", borderRadius: 6, fontSize: "0.875rem", boxSizing: "border-box" };
  const sectionTitle: CSSProperties = { margin: "0 0 0.75rem", fontSize: "1rem", fontWeight: 700, color: "#1a202c" };

  return (
    <div className="admin-blog-links" style={{ fontFamily: "sans-serif" }}>
      {showTitle && <h3 className="admin-blog-links-title">{panelTitle}</h3>}

      {error && <div className="admin-blog-links-error" role="alert">{error}</div>}
      {note && !error && <div className="admin-blog-links-note">{note}</div>}

      <section>
        <h4 style={sectionTitle}>Related Articles</h4>

        {/* Full width, and a select rather than a narrow sidebar list — the
            old two-column layout cut every term name off with an ellipsis. */}
        <div style={{ display: "flex", gap: "0.75rem", alignItems: "flex-end", flexWrap: "wrap", marginBottom: "0.9rem" }}>
          <div style={{ flex: "1 1 320px", minWidth: 0 }}>
            <label style={labelStyle} htmlFor="admin-blog-links-term">Show Articles Filed Under</label>
            <select
              id="admin-blog-links-term"
              style={{ ...inputStyle, background: "#fff" }}
              value={selectedKey}
              onChange={(e) => selectTerm(e.target.value)}
              disabled={loadingTerms}
            >
              <option value="">Choose a category or tag…</option>
              {categoryTerms.length > 0 && (
                <optgroup label="Categories">
                  {categoryTerms.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                </optgroup>
              )}
              {tagTerms.length > 0 && (
                <optgroup label="Tags">
                  {tagTerms.map((t) => (
                    <option key={t.key} value={t.key}>{t.label} ({t.postCount})</option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
          <button
            type="button"
            onClick={handleRelate}
            disabled={busy || checked.size < 2}
            style={{
              padding: "0.5rem 1rem", background: accent, color: "#fff", border: "none",
              borderRadius: 6, fontWeight: 700, fontSize: "0.875rem",
              cursor: checked.size < 2 ? "default" : "pointer",
              opacity: busy || checked.size < 2 ? 0.45 : 1,
              marginBottom: "0.75rem",
            }}
            title={checked.size < 2 ? "Check at least two articles" : `Relate the ${checked.size} checked articles to each other`}
          >
            {busy ? "Linking…" : relateLabel}
          </button>
        </div>

        {!selected ? (
          <div style={{ padding: "1rem", color: "#888", border: "1px dashed #ccc", borderRadius: 8 }}>
            Pick a category or tag above to see the articles filed under it, then tick the ones
            that belong together and press {relateLabel}.
          </div>
        ) : loadingArticles ? (
          <div style={{ padding: "1rem", color: "#888", textAlign: "center" }}>Loading…</div>
        ) : articles.length === 0 ? (
          <div style={{ padding: "1rem", color: "#888", border: "1px dashed #ccc", borderRadius: 8 }}>
            No articles are filed under “{selected.label}”.
          </div>
        ) : (
          <>
            <div style={{ fontSize: "0.8125rem", color: "#718096", marginBottom: "0.5rem" }}>
              {articles.length} article{articles.length === 1 ? "" : "s"} under “{selected.label}”
              {checked.size > 0 ? ` · ${checked.size} checked` : ""}
            </div>
            <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, overflow: "hidden" }}>
              {articles.map((article, i) => (
                <label
                  key={article.id}
                  className="admin-blog-links-article"
                  style={{
                    display: "flex", alignItems: "flex-start", gap: 10,
                    padding: "9px 12px", cursor: "pointer",
                    borderBottom: i < articles.length - 1 ? "1px solid #f0f4f8" : undefined,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked.has(article.id)}
                    onChange={() => toggleChecked(article.id)}
                  />
                  <span style={{ display: "flex", flexDirection: "column", gap: 2, flex: "1 1 auto", minWidth: 0 }}>
                    <span style={{ fontSize: "0.875rem", fontWeight: 600, color: "#1a202c", overflowWrap: "anywhere" }}>
                      {article.title}
                    </span>
                    {article.status && article.status !== "published" && (
                      <span style={{ alignSelf: "flex-start", padding: "1px 6px", borderRadius: 999, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: "0.6875rem", textTransform: "capitalize", color: "#718096" }}>
                        {article.status}
                      </span>
                    )}
                    {(relatedTitles[article.id]?.length ?? 0) > 0 && (
                      <span style={{ fontSize: "0.75rem", color: "#718096", overflowWrap: "anywhere" }}>
                        Related to: {relatedTitles[article.id].join(", ")}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
