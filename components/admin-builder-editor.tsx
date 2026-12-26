"use client";

import { builderAdminFetch } from "@/lib/builder-admin-fetch";
import { buildPageAddressMap } from "@/lib/page-link";
import { useGoogleFontLinks } from "./builder/use-google-font-links";
import { useLibraryFontFaces } from "./builder/use-library-font-faces";
import { resolveSessionProjectId } from "@/lib/adapters/starcaster-app";
import { buildBulkCreatePageBody } from "@/lib/bulk-create-page-body";
import { requestNotFoundPage } from "./builder/not-found-page-notice";
import {
  ALREADY_UNDONE_MESSAGE,
  confirmUndoMessage,
  describeUndoOutcome,
  fetchPropagationRunScope,
  performPropagationUndo,
} from "@/lib/propagation-undo";
import type { ChangeEvent, DragEvent, ReactNode } from "react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AdminMediaItem } from "@/lib/admin-media";
import {
  BUILDER_PREVIEW_DEVICE_STORAGE_KEY,
  BUILDER_PREVIEW_STORAGE_KEY,
  createDefaultBackgroundSettings,
  createDefaultTheme,
  resolveRenderTheme,
  createEmptyModule,
  createEmptySection,
  getLayoutColumns,
  getLayoutGridTemplate,
  normalizeBuilderAssetUrl,
  type BackgroundSettings,
  type BuilderCellModuleRecord,
  type BuilderPageRecord,
  type BuilderPageSnapshotSummary,
  type BuilderProductRecord,
  type BuilderSavedSectionRecord,
  type BuilderTemplateKind,
  type BuilderTemplateLayout,
  type BuilderTemplateModule,
  type BuilderTemplateRecord,
  type BuilderTemplateSection,
  type BuilderTheme,
  type BuilderThemeSummary
} from "@/lib/builder-template";
import { applyUploadedBackgroundMedia, type BackgroundUploadTarget } from "@/lib/background-uploaded-media";
import { getDefaultEmailTemplateName, type BuilderEmailFunction } from "@/lib/builder-email-template";
import { inferModuleClassFromBuilderModules, resolveModuleClassForBuilderModule } from "@/lib/module-class-triggers";

import type { BuilderModalAnchor } from "@/lib/builder-anchored-modal";
import { BuilderPageSectionsContext } from "@/components/builder/builder-page-sections-context";
import { appendRichTextImageToHtml } from "@/lib/rich-text-image";
import type { GalleryTarget, ModulePaletteGroup, ModulePaletteItem } from "./builder/builder-types";
import { layoutOptions } from "./builder/builder-types";
import {
  buildBuilderThemePaletteColors,
  buildBuilderThemeStyles,
  buildClonedPageCreatePayload,
  builderThemeToCrmPalette,
  createDraftFromTemplate,
  createDraftFromPage,
  getBuilderThemeStyleVars,
  getBuilderThemePageMarginStyle,
  getShellBackgroundLayers,
  getModuleBackgroundSettings,
  getThemeRootVars
} from "./builder/builder-utils";
import { BuilderTemplateList } from "./builder/builder-template-list";
import { BuilderPageList, pageVisibilityFromRecord, pageVisibilityToFlags, type PageVisibility } from "./builder/builder-page-list";
import { BuilderPageHistory } from "./builder/builder-page-history";
import { BuilderPublishPanel } from "./builder/builder-publish-panel";
import {
  applyTemplateFrame,
  describeTemplateFrameChange,
  resolveTemplateSections,
  toTemplateReferences
} from "@/lib/builder-template-frame";
import {
  buildSavedModuleUsageIndex,
  buildSavedSectionUsageIndex,
  describeCanonicalOverwrite,
  describePropagationOutcome,
  readPropagationTally,
  describePushImpact,
  driftedFollowingPages,
  updatedPageIds,
  type BlockUsage,
  type CanonicalOverwriteImpact
} from "@/lib/shared-block-usage";
import { publishNamedPages } from "@/lib/publish-pages";
import { diffSavedSectionOverwrite } from "@/lib/saved-section-diff";
import {
  applySavedSectionName,
  describeSavedSectionRename,
  pushedSectionContent,
  relinkPushedSection,
  resolveSharedSectionTitle,
  savedSectionNameAfterPush
} from "@/lib/saved-section-name";
import { getSectionContent, relinkReading } from "@/lib/section-drift";
import { BuilderBulkCreate, type BulkCreateResult, type AcquireRunSummary, type ExtractionPreviewItem } from "./builder/builder-bulk-create";
import {
  BuilderModuleRepositoryList,
  type BuilderModuleEditorFocus,
  type CreatedModuleSource
} from "./builder/builder-module-repository-list";
import { BuilderCollapseIcon, builderPanelToggleLoadingProps, isBuilderPageLoading } from "./builder/builder-collapse-icon";
import {
  BuilderFloatingSaveRail,
  type BuilderFloatingSaveAction
} from "./builder/builder-floating-save-rail";
import { BuilderSaveDebugPanel } from "./builder/builder-save-debug-panel";
import { BuilderSectionCard } from "./builder/builder-section-card";
import { BuilderCenteredModal } from "./builder/builder-centered-modal";
import { BuilderSaveConflictModal } from "./builder/builder-save-conflict-modal";
import { confirmPageDelete as askBeforePageDelete } from "./builder/confirm-page-delete";
import { BuilderSectionSaveModal } from "./builder/builder-section-save-modal";
import {
  BuilderSharedBlockSaveModal,
  type SharedBlockSaveChoice
} from "./builder/builder-shared-block-save-modal";
import { BuilderGalleryModal } from "./builder/builder-gallery-modal";
import { SavedSectionEditorModal } from "./builder/saved-section-editor-modal";
import { refreshAfterMasterSave, findOpenableMaster } from "@/lib/open-in-modules";
import { BuilderTemplateNameDialog } from "./builder/builder-template-name-dialog";
import { BUILT_IN_TEMPLATE_NAME_NOTE, announcePageTemplatesChanged, cleanTemplateName, defaultTemplateNameForPage, isSavableTemplateId } from "@/lib/builder-template-name";
import { BuilderPreviewDeviceModal, type BuilderPreviewFrameDevice } from "./builder/builder-device-preview";
import type { BuilderEditorStyleDevice } from "@/lib/builder-device-overrides";
import {
  BuilderModulePaletteModal,
  type ModulePaletteAnchor
} from "./builder/builder-module-palette-modal";
import { AdminLegacyRemindersImportPanel } from "@/components/admin-legacy-reminders-import-panel";

type AdminApiPayload = {
  error?: string;
};

async function readAdminJson<T extends AdminApiPayload>(response: Response, fallbackMessage: string): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";

  if (!contentType.includes("application/json")) {
    const text = await response.text();
    const preview = text.replace(/\s+/g, " ").trim().slice(0, 160);
    throw new Error(
      `${fallbackMessage} ${response.url || "Request"} returned ${response.status} ${response.statusText || "non-JSON"}: ${preview || "No response body."}`
    );
  }

  const data = (await response.json()) as T;

  if (!response.ok) {
    throw new Error(data.error ?? fallbackMessage);
  }

  return data;
}

/**
 * " 4 minutes ago" for the stale-editor warning, or "" when the timestamp is
 * missing or unreadable. The sentence it lands in has to read correctly either
 * way, so this returns a leading space and the caller never adds punctuation.
 */
function describeConflictAge(iso: string): string {
  if (!iso) return "";
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return "";
  const minutes = Math.round((Date.now() - when.getTime()) / 60000);
  if (minutes < 1) return " a moment ago";
  if (minutes === 1) return " 1 minute ago";
  if (minutes < 60) return ` ${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? " an hour ago" : ` ${hours} hours ago`;
}

type AdminBuilderEditorProps = {
  /** Mode to open in when the editor is mounted to edit a specific record (page/template). */
  initialMode?: "templates" | "modules" | "pages";
  /** Id of the page (initialMode "pages") or template (initialMode "templates") to preselect on mount. */
  initialRecordId?: string;
  /** When true, open Page Details immediately (used when the editor is mounted to create a new page). */
  autoNewPage?: boolean;
  /** Called after a Publish succeeds — the shell moves focus to Close Builder. */
  onPublished?: () => void;
  /**
   * The screen's one title. Builder › Workspace passes "Workspace" with the trail "Builder"
   * and drops its own heading row, so the screen has a single title with its
   * buttons on the same row (UI normalization 2 of 10, task 86bcyrqaw).
   */
  title?: string;
  /** The screen this one sits inside, shown as a trail above the title (Alphire UX 4.2). */
  trail?: string;
  /** Extra buttons for the title row, after the mode switch (Workspace: Back To Builder). */
  headerActions?: ReactNode;
};

export function AdminBuilderEditor({ initialMode, initialRecordId, autoNewPage, onPublished, title = "Page Builder", trail, headerActions }: AdminBuilderEditorProps = {}) {
  const [builderMode, setBuilderMode] = useState<"templates" | "modules" | "pages">(initialMode ?? "templates");
  const [previewModalDevice, setPreviewModalDevice] = useState<BuilderPreviewFrameDevice | null>(null);
  const [pageTemplates, setPageTemplates] = useState<BuilderTemplateRecord[]>([]);
  const [acquireRuns, setAcquireRuns] = useState<AcquireRunSummary[]>([]);
  const [builderThemes, setBuilderThemes] = useState<BuilderThemeSummary[]>([]);
  const [pageThemeId, setPageThemeId] = useState("");
  const [pages, setPages] = useState<BuilderPageRecord[]>([]);
  const [cellModules, setCellModules] = useState<BuilderCellModuleRecord[]>([]);
  const [savedSections, setSavedSections] = useState<BuilderSavedSectionRecord[]>([]);
  // The saved section open in the "Open in Modules" dialog, if any.
  const [openInModulesId, setOpenInModulesId] = useState<string | null>(null);
  const [products, setProducts] = useState<BuilderProductRecord[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  // Save as Template asks for a name first (SC-803): null = dialog closed,
  // otherwise the name it opened with.
  const [templateNameDialog, setTemplateNameDialog] = useState<string | null>(null);
  const [selectedPageId, setSelectedPageId] = useState("");
  const [pageSlug, setPageSlug] = useState("");
  const [pageTemplateId, setPageTemplateId] = useState("");
  const [pageVisibility, setPageVisibility] = useState<PageVisibility>("public");
  const [pageSearchPriority, setPageSearchPriority] = useState<string>("normal");
  // Page-level "Back to top" button (SC-864). Off unless the page says so.
  const [pageBackToTop, setPageBackToTop] = useState(false);
  const [draft, setDraft] = useState(createDraftFromTemplate(null));
  const [collapsedSectionIds, setCollapsedSectionIds] = useState<string[]>([]);
  const [newSectionOpenFocusId, setNewSectionOpenFocusId] = useState<string | null>(null);
  const [expandedModuleIds, setExpandedModuleIds] = useState<string[]>([]);
  const [pageEditorFocused, setPageEditorFocused] = useState(false);
  const [templateEditorFocused, setTemplateEditorFocused] = useState(false);
  const [repositorySaveFocus, setRepositorySaveFocus] = useState<BuilderModuleEditorFocus | null>(null);
  const [repositorySaveActive, setRepositorySaveActive] = useState(false);
  const repositorySaveRef = useRef<BuilderModuleEditorFocus | null>(null);
  const hydratedPageSelectionRef = useRef("");
  // State mirrors of the two "has the page arrived?" facts the refs hold, so
  // the four panel bars re-render when they change (task 86bczp0zy).
  const [pagesLoaded, setPagesLoaded] = useState(false);
  // True only after a read that SUCCEEDED: a failed read leaves `pages` as [],
  // which must not be mistaken for "this project has no pages" (SC-932).
  const [pagesReadOk, setPagesReadOk] = useState(false);
  const [hydratedPageId, setHydratedPageId] = useState("");
  const [initialSelectionApplied, setInitialSelectionApplied] = useState(false);
  // The page's updatedAt as of the version currently on the canvas. Sent with
  // every save so the server can refuse to write over somebody else's change
  // (see isStaleEdit in lib/builderPagesStore.js). It MUST be refreshed from
  // the save response as well as on hydrate -- a successful save moves the row
  // forward without re-hydrating the editor, so skipping that makes the second
  // save of any session collide with the first.
  const loadedUpdatedAtRef = useRef("");
  const [sectionSaveConflict, setSectionSaveConflict] = useState<{
    liveUpdatedAt: string;
    retry: (liveUpdatedAt: string) => Promise<unknown>;
  } | null>(null);
  const [saveConflict, setSaveConflict] = useState<{ liveUpdatedAt: string; savedByName: string } | null>(null);
  const [propagationUndo, setPropagationUndo] =
    useState<{ runId: string; pages: number; name: string } | null>(null);
  const [isUndoingPropagation, setIsUndoingPropagation] = useState(false);
  // Sync 5/7: pages a push skipped because they were hand-edited on their
  // own, still following the section that skipped them. The explicit
  // opt-in to overwrite them anyway lives here, right where the skip was
  // reported — not buried behind a checkbox nobody would find before saving.
  const [driftedSkip, setDriftedSkip] =
    useState<{ savedSectionId: string; name: string; pageLabels: string[]; pageIds: string[] } | null>(null);
  const [isForcingDrifted, setIsForcingDrifted] = useState(false);
  const pageThemeDirtyRef = useRef(false);
  // Template and theme are only written back when the operator actually picked
  // one.  Both selects render blank whenever the stored value isn't among their
  // options, and an unconditional write turns that cosmetic blank into a real
  // NULL on save — silently unsetting a theme nobody touched.
  const pageTemplateDirtyRef = useRef(false);
  const hydratedTemplateSelectionRef = useRef("");
  const [galleryMedia, setGalleryMedia] = useState<AdminMediaItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // Bumped after a page save so the Publish count reflects what just changed
  // rather than what was true when the panel mounted. A stale count is the one
  // way this panel could actively mislead.
  const [publishRefreshKey, setPublishRefreshKey] = useState(0);
  // Bumped only by a SUCCESSFUL Save Page: the Publish panel then takes the
  // focus, so the next step is one Enter away (task 86bcgmztg).
  const [publishFocusKey, setPublishFocusKey] = useState(0);
  const [dragOverWorkspace, setDragOverWorkspace] = useState(false);
  const [draggingLayout, setDraggingLayout] = useState(false);
  const [dragOverSectionGap, setDragOverSectionGap] = useState<number | null>(null);
  const [savedSectionToPlace, setSavedSectionToPlace] = useState<BuilderSavedSectionRecord | null>(null);
  /**
   * Which section's Save button is waiting on "overwrite the original, or file
   * a new one?". Only set for a section that came from a saved section — for
   * anything else Save has one meaning and asks nothing.
   */
  const [sectionSaveChoice, setSectionSaveChoice] = useState<{ sectionId: string; savedSectionId: string } | null>(null);
  // The Save / Save & Publish dialog shown before a shared block is written.
  // It replaced a `window.confirm`, so it has to answer the same way a confirm
  // did — inline, to the code that asked. The resolver is what makes the
  // dialog awaitable: `saveSavedSection` stays ONE chokepoint rather than
  // splitting into a before-dialog half and an after-dialog half, which is
  // where a caller ends up skipping the question by taking the wrong half.
  const [sharedBlockSavePrompt, setSharedBlockSavePrompt] = useState<
    { blockKind: string; name: string; impact: CanonicalOverwriteImpact; renameNotice: string | null } | null
  >(null);
  const sharedBlockSaveResolveRef = useRef<((choice: SharedBlockSaveChoice | null) => void) | null>(null);
  const [isGalleryOpen, setIsGalleryOpen] = useState(false);
  const [isModulePaletteOpen, setIsModulePaletteOpen] = useState(false);
  const [galleryTarget, setGalleryTarget] = useState<GalleryTarget | null>(null);
  const [galleryAnchor, setGalleryAnchor] = useState<BuilderModalAnchor | null>(null);
  const [modulePaletteTarget, setModulePaletteTarget] = useState<{ sectionId: string; column: string } | null>(null);
  const [modulePaletteAnchor, setModulePaletteAnchor] = useState<ModulePaletteAnchor | null>(null);
  const [activeModuleGroup, setActiveModuleGroup] = useState<ModulePaletteGroup | null>(null);
  const [collapsedBuilderPanels, setCollapsedBuilderPanels] = useState({
    rowConfigurations: true,
    workspace: true
  });
  const workspaceLayoutToolbarRef = useRef<HTMLDivElement | null>(null);
  const shouldScrollWorkspaceRef = useRef(false);
  const appliedInitialSelectionRef = useRef(false);
  const [savedSectionSelectKey, setSavedSectionSelectKey] = useState(0);
  const [insertCanonical, setInsertCanonical] = useState(true);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showBulkCreate, setShowBulkCreate] = useState(false);
  const [snapshots, setSnapshots] = useState<BuilderPageSnapshotSummary[]>([]);
  const [activeArchive, setActiveArchive] = useState<{ id: string; label: string; createdAt: string; pages: BuilderPageRecord[] } | null>(null);
  const [isSnapshoting, setIsSnapshoting] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);

  // --- Derived values ---

  const pageLayoutTemplates = useMemo(
    () => pageTemplates.filter((template) => template.templateKind !== "email"),
    [pageTemplates]
  );
  const isEmailTemplateDraft = builderMode === "templates" && draft.templateKind === "email";

  const linkedTheme = pageThemeId
    ? builderThemes.find((theme) => theme.id === pageThemeId) ?? null
    : null;
  // Palette swatches for the RTE toolbar: prefer the linked page theme, then fall back to the
  // first available theme so swatches still appear when no theme is selected on the page.
  const activeTheme = linkedTheme ?? builderThemes[0] ?? null;
  // How many pages follow each saved section. One pass over the pages already
  // in memory, so the manager can show "used on N pages" and a save can say
  // what it is about to rewrite.
  const savedSectionUsage = useMemo(() => buildSavedSectionUsageIndex(pages), [pages]);
  const savedModuleUsage = useMemo(() => buildSavedModuleUsageIndex(pages), [pages]);
  // The original behind the section whose Save button is waiting on an answer.
  // Resolved here rather than stored, so a saved section deleted in another tab
  // closes the dialog instead of offering to overwrite something that is gone.
  const sectionSaveChoiceMaster = sectionSaveChoice
    ? savedSections.find((candidate) => candidate.id === sectionSaveChoice.savedSectionId) ?? null
    : null;
  /**
   * Not just WHICH pages an overwrite rewrites, but what changes on each.
   *
   * Naming a page is enough to make someone hesitate; it is not enough to make
   * them decide, and that was the last open piece of the operator's 2026-07-21
   * request. Computed here as a pure function over the pages already in memory
   * — `GET /api/admin/pages` is a `select=*`, so every page's sections are
   * already loaded and nothing stands between the click and the answer.
   */
  const sectionSaveDiff = useMemo(() => {
    if (!sectionSaveChoice) return null;
    const section = draft.layoutSections.find((candidate) => candidate.id === sectionSaveChoice.sectionId);
    if (!section) return null;
    // The same content `overwriteCanonicalFromSection` sends to the PATCH —
    // INCLUDING the name it stamps on the way, which is why this goes through
    // the one shared expression rather than restating it. Previewing the raw
    // content was correct until this branch made the push carry a name, and
    // then it began describing a write that no longer happens: an untitled
    // copy pushed over a master called "2a - Header" previewed
    // `Section title "2a - Header" -> "empty"` and listed every OTHER follower
    // as changing, while the write stamps "2a - Header" and leaves them alone.
    // The dialog named the wrong pages, which is the one thing it exists to do.
    const proposed = pushedSectionContent(getSectionContent(section), sectionSaveChoiceMaster?.name);
    return diffSavedSectionOverwrite(pages, sectionSaveChoice.savedSectionId, proposed);
  }, [sectionSaveChoice, sectionSaveChoiceMaster, draft.layoutSections, pages]);
  /**
   * Which following pages this overwrite will SKIP rather than rewrite —
   * a copy already hand-edited on its own page, measured against the
   * master's content as it stands right now, before this save lands.
   */
  const sectionSaveDrift = useMemo(() => {
    if (!sectionSaveChoice || !sectionSaveChoiceMaster) return { count: 0, pageLabels: [] };
    return driftedFollowingPages(pages, sectionSaveChoice.savedSectionId, sectionSaveChoiceMaster.section);
  }, [sectionSaveChoice, sectionSaveChoiceMaster, pages]);
  /**
   * Pushing a page's copy over the original carries the page's TITLE with it,
   * so this save can rename the section everywhere. That was the one path that
   * ever moved the stamped title, and it moved it in silence — the half of the
   * two-names bug that hid the other half. Say it in the dialog, where the
   * reach of the content change is already stated.
   */
  const sectionSaveRename = useMemo(() => {
    if (!sectionSaveChoice || !sectionSaveChoiceMaster) return null;
    const section = draft.layoutSections.find((candidate) => candidate.id === sectionSaveChoice.sectionId);
    if (!section) return null;
    // The master's ROW NAME against the name this push will leave on it. Asking
    // the master's stamped title instead read as "no change" on exactly the
    // rows where the rename was about to be undone, and the same expression is
    // used by the push itself so the two cannot answer differently.
    return describeSavedSectionRename(
      sectionSaveChoiceMaster.name,
      savedSectionNameAfterPush(section, sectionSaveChoiceMaster.name),
      savedSectionUsage.get(sectionSaveChoice.savedSectionId),
      sectionSaveDrift.count
    );
  }, [sectionSaveChoice, sectionSaveChoiceMaster, sectionSaveDrift, draft.layoutSections, savedSectionUsage]);
  /**
   * The ONE name a section goes by on screen, wherever it is listed.
   *
   * The same rule the section card applies (`resolveSharedSectionTitle`): a
   * copy that follows a master is shown under the master's name. The "add
   * saved section under…" picker listed `section.title` straight, so a section
   * whose card now reads "2a - Header" was offered as "2 - Menu Banner" one
   * click away — a second name on screen, which is the whole complaint this
   * ticket is about.
   */
  const sectionDisplayName = useCallback(
    (section: BuilderTemplateSection, index: number) => {
      const sectionAny = section as BuilderTemplateSection & { savedSectionId?: string; canonical?: boolean };
      const master = sectionAny.savedSectionId
        ? savedSections.find((ss) => ss.id === sectionAny.savedSectionId)
        : undefined;
      return resolveSharedSectionTitle({
        isFollowing: sectionAny.canonical === true,
        masterName: master?.name,
        title: section.title,
        fallback: `Section ${index + 1}`,
      });
    },
    [savedSections]
  );
  const workspaceThemeStyles = useMemo(() => buildBuilderThemeStyles(linkedTheme), [linkedTheme]);
  // What the canvas paints type with. The shell colours above already read
  // `linkedTheme` — the live record — while the type vars read the copy frozen
  // into the draft, so editing a theme changed the canvas background and not
  // its text. Same resolver the public site uses, so the two cannot disagree.
  const canvasTheme = useMemo(
    () => resolveRenderTheme(draft.theme, linkedTheme, draft.pageBackground),
    [draft.theme, linkedTheme, draft.pageBackground]
  );
  // The editing canvas draws modules itself, so it loads the page's Google
  // Fonts (gf:<Family>) here as well as in the shared renderer.
  useGoogleFontLinks([canvasTheme, draft.layoutSections]);
  useLibraryFontFaces([canvasTheme, draft.layoutSections], resolveSessionProjectId());
  const workspaceShellLayers = useMemo(
    () => getShellBackgroundLayers(draft.pageBackground, linkedTheme),
    [draft.pageBackground, linkedTheme]
  );
  const hasResolvedShellBackground = Boolean(
    workspaceShellLayers.inlineBackground || workspaceShellLayers.backdrop
  );
  const workspaceShellStyle = useMemo(
    () => ({
      ...getBuilderThemeStyleVars(workspaceThemeStyles),
      ...getBuilderThemePageMarginStyle(workspaceThemeStyles),
      ...workspaceShellLayers.inlineBackground,
    }),
    [workspaceThemeStyles, workspaceShellLayers.inlineBackground]
  );
  // `canvasTheme`, not `draft.theme`. A page stopped carrying its own copy of
  // the theme when it started following one (#256), so `draft.theme.typography`
  // can now arrive without a `colors` object at all — and this chain is
  // unguarded, so reading `.text` off it threw and took the WHOLE editor down
  // to a blank page, every row and every module with it. `resolveRenderTheme`
  // always returns a normalized theme, and it is the live one the canvas is
  // already painting with, which is what these swatches should have offered
  // from the start.
  const rteThemeColors = [
    ...buildBuilderThemePaletteColors(activeTheme),
    { label: "Body text", hex: canvasTheme.typography.colors.text },
    { label: "Headings", hex: canvasTheme.typography.colors.heading },
    { label: "Link", hex: canvasTheme.typography.colors.link },
  ].filter((c) => Boolean(c.hex));

  // --- Data loading ---

  async function loadPageTemplates() {
    setIsLoading(true);
    setError(null);
    try {
      const response = await builderAdminFetch("/api/admin/page-templates", { cache: "no-store" });
      const data = await readAdminJson<{ pageTemplates?: BuilderTemplateRecord[]; error?: string }>(response, "Failed to load page templates.");
      const templates = data.pageTemplates ?? [];
      setPageTemplates(templates);
      if (selectedTemplateId && !templates.some((t) => t.id === selectedTemplateId)) {
        setSelectedTemplateId(templates[0]?.id ?? "");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load page templates.");
      setPageTemplates([]);
    } finally {
      setIsLoading(false);
    }
  }

  async function loadAcquireRuns() {
    try {
      const response = await builderAdminFetch("/api/admin/acquire-runs", { cache: "no-store" });
      const data = await readAdminJson<{ runs?: AcquireRunSummary[]; error?: string }>(response, "Failed to load crawl runs.");
      setAcquireRuns(data.runs ?? []);
    } catch {
      setAcquireRuns([]);
    }
  }

  async function loadDevelopThemes() {
    try {
      const response = await builderAdminFetch("/api/admin/themes", { cache: "no-store" });
      const data = await readAdminJson<{ themes?: BuilderThemeSummary[]; error?: string }>(response, "Failed to load themes.");
      setBuilderThemes(data.themes ?? []);
    } catch {
      setBuilderThemes([]);
    }
  }

  async function loadPages() {
    try {
      const response = await builderAdminFetch("/api/admin/pages", { cache: "no-store" });
      const data = await readAdminJson<{ pages?: BuilderPageRecord[]; error?: string }>(response, "Failed to load pages.");
      const nextPages = data.pages ?? [];
      setPages(nextPages);
      setPagesReadOk(true);
      if (!nextPages.some((p) => p.id === selectedPageId)) setSelectedPageId("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load pages.");
      setPages([]);
      setPagesReadOk(false);
    } finally {
      // Come back either way: a failed load must stop the spinners, and the
      // error banner already says what went wrong.
      setPagesLoaded(true);
    }
  }

  async function loadSnapshots() {
    try {
      const response = await builderAdminFetch("/api/admin/page-snapshots", { cache: "no-store" });
      const data = await readAdminJson<{ snapshots?: BuilderPageSnapshotSummary[]; error?: string }>(response, "Failed to load snapshots.");
      setSnapshots(data.snapshots ?? []);
    } catch {
      setSnapshots([]);
    }
  }

  async function archivePages(pageIds: string[]) {
    if (!pageIds.length) return;
    setIsSnapshoting(true);
    try {
      const selectedPages = pages.filter((p) => pageIds.includes(p.id));
      const label = new Date().toLocaleString();
      const response = await builderAdminFetch("/api/admin/page-snapshots", {
        method: "POST",
        body: JSON.stringify({ label, pages: selectedPages }),
      });
      await readAdminJson<{ snapshot?: BuilderPageSnapshotSummary; error?: string }>(response, "Failed to archive pages.");
      await loadSnapshots();
      setMessage(`Archived ${selectedPages.length} page(s).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to archive pages.");
    } finally {
      setIsSnapshoting(false);
    }
  }

  async function loadArchive(snapshotId: string) {
    try {
      const response = await builderAdminFetch(`/api/admin/page-snapshots/${snapshotId}`, { cache: "no-store" });
      const data = await readAdminJson<{ id?: string; label?: string; createdAt?: string; pages?: BuilderPageRecord[]; error?: string }>(response, "Failed to load archive.");
      setActiveArchive({
        id: String(data.id ?? snapshotId),
        label: String(data.label ?? ""),
        createdAt: String(data.createdAt ?? ""),
        pages: Array.isArray(data.pages) ? data.pages : [],
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load archive.");
    }
  }

  async function restoreArchive(snapshotId: string) {
    if (!window.confirm("Restore this archive? Current page content will be overwritten.")) return;
    setIsRestoring(true);
    try {
      const response = await builderAdminFetch(`/api/admin/page-snapshots/${snapshotId}/restore`, { method: "POST" });
      const body = (await response.json().catch(() => null)) as {
        restored?: number;
        failed?: number;
        message?: string;
        error?: string | { message?: string };
      } | null;
      if (!response.ok) {
        const reason = typeof body?.error === "string" ? body.error : body?.error?.message;
        throw new Error(reason || `Failed to restore archive (status ${response.status}).`);
      }
      if (!body) {
        // A 200 with an empty or non-JSON body proves nothing was restored.
        throw new Error("The server answered without saying what was restored. Reload the pages to check.");
      }
      await loadPages();
      if (body?.failed) {
        // Some pages did not restore: say so as an error, not a success line.
        setError(body.message || `${body.failed} page(s) failed to restore.`);
      } else {
        setMessage(body?.message || `Restored ${body?.restored ?? 0} page(s).`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to restore archive.");
    } finally {
      setIsRestoring(false);
    }
  }

  async function deleteSnapshot(snapshotId: string) {
    try {
      const response = await builderAdminFetch(`/api/admin/page-snapshots/${snapshotId}`, { method: "DELETE" });
      await readAdminJson<{ snapshot?: BuilderPageSnapshotSummary; error?: string }>(response, "Failed to delete archive.");
      setSnapshots((prev) => prev.filter((s) => s.id !== snapshotId));
      setActiveArchive((prev) => (prev?.id === snapshotId ? null : prev));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete archive.");
    }
  }

  async function loadCellModules() {
    try {
      const response = await builderAdminFetch("/api/admin/cell-modules", { cache: "no-store" });
      const data = await readAdminJson<{ cellModules?: BuilderCellModuleRecord[]; error?: string }>(response, "Failed to load saved cell modules.");
      setCellModules(data.cellModules ?? []);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Failed to load saved cell modules.";
      if (!message.includes("builder_cell_modules")) {
        setError(message);
      }
      setCellModules([]);
    }
  }

  async function loadSavedSections(): Promise<BuilderSavedSectionRecord[] | null> {
    try {
      const response = await builderAdminFetch("/api/admin/saved-sections", { cache: "no-store" });
      const data = await readAdminJson<{ savedSections?: BuilderSavedSectionRecord[]; error?: string }>(response, "Failed to load saved sections.");
      setSavedSections(data.savedSections ?? []);
      return data.savedSections ?? [];
    } catch (e) {
      const message = e instanceof Error ? e.message : "Failed to load saved sections.";
      if (!message.includes("builder_saved_sections")) {
        setError(message);
      }
      // Keep the previous list: clearing it on one failed read would unmount an
      // open dialog and drop every canonical label on the page.
      return null;
    }
  }

  // Re-read the saved sections first: a master saved from another tab since this
  // editor loaded would otherwise open stale and be saved over.
  async function openInModules(savedSectionId: string | null) {
    if (!savedSectionId) return;
    const fresh = await loadSavedSections();
    if (!fresh?.some((candidate) => candidate.id === savedSectionId)) {
      setError("That shared section could not be loaded, so it was not opened. Try again.");
      return;
    }
    setOpenInModulesId(savedSectionId);
  }

  /**
   * The "Open in Modules" dialog saved the master. The server has already
   * rewritten the saved pages that follow it, but THIS editor holds its own
   * copy of the page: refresh every canonical copy of that master in the draft
   * (unsaved edits elsewhere on the page stay as they are), or the next page
   * save would write the old content back over the new.
   */
  async function handleOpenInModulesSaved(savedSectionId: string) {
    const fresh = await loadSavedSections();
    if (!fresh?.some((candidate) => candidate.id === savedSectionId)) {
      setError("The section saved, but the page could not be refreshed. Reload the page before saving it.");
      return;
    }
    const master = fresh.find((candidate) => candidate.id === savedSectionId);
    if (!master) return;
    // A page that has never been saved has no server copy for the fan-out to
    // rewrite: refresh the draft's copies from the master alone and leave the
    // stale-edit stamp alone (a create sends none).
    if (!selectedPageId) {
      const empty = { updatedAt: undefined, sections: [], rest: {} };
      setDraft((current) => ({
        ...current,
        layoutSections: refreshAfterMasterSave({ before: empty, after: empty, loadedUpdatedAt: "", masterId: savedSectionId, masterSection: master.section, draft: current.layoutSections }).sections
      }));
      return;
    }
    // Read this page back from the server: it holds the result of the fan-out
    // (which copies were rewritten, which drifted ones were left alone) and the
    // new updatedAt the database trigger stamped. Without that stamp the next
    // page save is refused as a stale edit.
    const before = pages.find((entry) => entry.id === selectedPageId);
    try {
      const response = await builderAdminFetch("/api/admin/pages", { cache: "no-store" });
      const data = await readAdminJson<{ pages?: BuilderPageRecord[]; error?: string }>(response, "Failed to load pages.");
      const nextPages = data.pages ?? [];
      setPages(nextPages);
      const after = nextPages.find((entry) => entry.id === selectedPageId);
      if (before && after) {
        const split = (page: BuilderPageRecord) => {
          const { layoutSections, updatedAt, ...rest } = page;
          return { updatedAt, sections: layoutSections, rest };
        };
        const args = {
          before: split(before),
          after: split(after),
          loadedUpdatedAt: loadedUpdatedAtRef.current,
          masterId: savedSectionId,
          masterSection: master.section
        };
        // The stamp decision does not depend on the draft; the sections do, and
        // the draft may have moved while we waited, so read it at set time.
        const result = refreshAfterMasterSave({ ...args, draft: [] });
        setDraft((current) => ({ ...current, layoutSections: refreshAfterMasterSave({ ...args, draft: current.layoutSections }).sections }));
        if (result.advanceStamp) loadedUpdatedAtRef.current = after.updatedAt ?? "";
        else setError("The section saved, but this page was also changed elsewhere. Reload it before saving.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The section saved, but the page could not be refreshed. Reload the page before saving it.");
    }
  }

  async function loadProducts() {
    try {
      const response = await builderAdminFetch("/api/admin/products", { cache: "no-store" });
      const data = await readAdminJson<{ products?: BuilderProductRecord[]; error?: string }>(response, "Failed to load products.");
      setProducts(data.products ?? []);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Failed to load products.";
      if (!message.includes("products")) {
        setError(message);
      }
      setProducts([]);
    }
  }

  useEffect(() => { void loadPageTemplates(); void loadPages(); void loadCellModules(); void loadSavedSections(); void loadProducts(); void loadAcquireRuns(); void loadDevelopThemes(); void loadSnapshots(); }, []);

  // Themes can be edited in the separate Themes island; reload when returning to Pages.
  useEffect(() => {
    if (builderMode === "pages") {
      void loadDevelopThemes();
    }
  }, [builderMode]);

  // When the linked theme finishes loading, refresh the page's typography from the latest
  // theme data so changes made in the Themes editor (link underline, fonts, etc.) are
  // reflected without the user having to manually re-apply the theme.
  useEffect(() => {
    if (!pageThemeId || builderThemes.length === 0) return;
    const found = builderThemes.find((t) => t.id === pageThemeId);
    if (found?.typography) {
      setDraft((c) => ({ ...c, theme: { ...c.theme, typography: found.typography! } }));
    }
  }, [pageThemeId, builderThemes]);

  useEffect(() => {
    if (builderMode !== "pages" || !selectedPageId || pageThemeDirtyRef.current) {
      return;
    }

    const page = pages.find((entry) => entry.id === selectedPageId);
    if (!page) {
      return;
    }

    const persistedThemeId = page.themeId ?? "";
    setPageThemeId((current) => (current === persistedThemeId ? current : persistedThemeId));
  }, [builderMode, selectedPageId, pages]);

  useEffect(() => {
    const handler = () => setShowBulkCreate(true);
    window.addEventListener("builder:openBulkCreate", handler);
    return () => window.removeEventListener("builder:openBulkCreate", handler);
  }, []);

  useEffect(() => {
    async function loadMediaLibrary() {
      try {
        const response = await builderAdminFetch("/api/admin/media", { cache: "no-store" });
        const data = await readAdminJson<{ media?: AdminMediaItem[]; error?: string }>(response, "Failed to load media gallery.");
        setGalleryMedia(data.media ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load media gallery.");
      }
    }
    void loadMediaLibrary();
  }, []);

  useEffect(() => {
    if (builderMode !== "templates") {
      return;
    }

    if (!selectedTemplateId) {
      return;
    }

    const template = pageTemplates.find((template) => template.id === selectedTemplateId) ?? null;

    if (!template) {
      return;
    }

    if (hydratedTemplateSelectionRef.current === selectedTemplateId) {
      return;
    }

    hydratedTemplateSelectionRef.current = selectedTemplateId;
    setDraft(createDraftFromTemplate(template));
    setCollapsedSectionIds(template.layoutSections.map((section) => section.id));
  }, [builderMode, selectedTemplateId, pageTemplates]);

  useEffect(() => {
    if (builderMode !== "pages") {
      return;
    }

    const selectionKey = selectedPageId || "__new__";
    const page = selectedPageId ? pages.find((entry) => entry.id === selectedPageId) ?? null : null;

    if (selectedPageId && !page) {
      return;
    }

    if (hydratedPageSelectionRef.current === selectionKey) {
      return;
    }

    hydratedPageSelectionRef.current = selectionKey;
    setHydratedPageId(selectedPageId);
    loadedUpdatedAtRef.current = page?.updatedAt ?? "";
    setSaveConflict(null);
    pageThemeDirtyRef.current = false;
    pageTemplateDirtyRef.current = false;
    setDraft(createDraftFromPage(page));
    setPageSlug(page?.slug ?? "");
    setPageTemplateId(page?.pageTemplateId ?? "");
    setPageThemeId(page?.themeId ?? "");
    setPageVisibility(pageVisibilityFromRecord(page));
    // Pages saved before the column existed have nothing here; "normal" is
    // what unset means everywhere else too.
    setPageSearchPriority(page?.searchPriority || "normal");
    setPageBackToTop(page?.pageOptions?.backToTop === true);
    setCollapsedSectionIds(page?.layoutSections.map((section) => section.id) ?? []);
  }, [builderMode, selectedPageId, pages]);

  // When mounted to edit a specific record (e.g. the legacy "Edit Page" action
  // mounts this island with a record), preselect it once its list has loaded so
  // the editor opens on that page/template instead of the empty default view.
  useEffect(() => {
    if (appliedInitialSelectionRef.current || !initialRecordId) {
      return;
    }

    if (initialMode === "pages") {
      const match = pages.find((entry) => String(entry.id) === String(initialRecordId));
      if (!match) return;
      appliedInitialSelectionRef.current = true;
      setInitialSelectionApplied(true);
      setSelectedPageId(match.id);
      return;
    }

    if (initialMode === "templates") {
      const match = pageTemplates.find((entry) => String(entry.id) === String(initialRecordId));
      if (!match) return;
      appliedInitialSelectionRef.current = true;
      setSelectedTemplateId(match.id);
    }
  }, [initialMode, initialRecordId, pages, pageTemplates]);

  useEffect(() => {
    if (builderMode !== "pages") {
      setPageEditorFocused(false);
    }

    if (builderMode !== "templates") {
      setTemplateEditorFocused(false);
    }

    if (builderMode !== "modules") {
      setRepositorySaveFocus(null);
      setRepositorySaveActive(false);
      repositorySaveRef.current = null;
    }
  }, [builderMode]);

  useEffect(() => {
    if (builderMode === "pages" && selectedPageId) {
      setPageEditorFocused(true);
    }
  }, [builderMode, selectedPageId]);

  useEffect(() => {
    if (builderMode === "templates" && selectedTemplateId) {
      setTemplateEditorFocused(true);
    }
  }, [builderMode, selectedTemplateId]);

  useEffect(() => {
    setCollapsedSectionIds((c) => c.filter((id) => draft.layoutSections.some((s) => s.id === id)));
  }, [draft.layoutSections]);

  useEffect(() => {
    setExpandedModuleIds((c) =>
      c.filter((id) => draft.layoutSections.some((s) => s.modules.some((m) => m.id === id)))
    );
  }, [draft.layoutSections]);

  useEffect(() => {
    if (collapsedBuilderPanels.workspace || !shouldScrollWorkspaceRef.current) {
      return;
    }

    shouldScrollWorkspaceRef.current = false;
    window.requestAnimationFrame(() => {
      workspaceLayoutToolbarRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [collapsedBuilderPanels.workspace]);

  // --- Draft mutations ---

  function setDraftName(name: string) {
    setDraft((c) => ({ ...c, name }));
  }

  function setTemplateKind(templateKind: BuilderTemplateKind) {
    setDraft((c) => {
      const emailFunction = templateKind === "email" ? c.emailFunction || "signup_confirmation" : "";
      const nextName =
        templateKind === "email" && !c.name.trim()
          ? getDefaultEmailTemplateName(emailFunction)
          : c.name;

      return {
        ...c,
        templateKind,
        emailFunction,
        name: nextName
      };
    });
  }

  function setEmailFunction(emailFunction: BuilderEmailFunction | "") {
    setDraft((c) => ({
      ...c,
      emailFunction,
      name:
        c.templateKind === "email" && !c.name.trim()
          ? getDefaultEmailTemplateName(emailFunction)
          : c.name
    }));
  }

  // Page Details, Publish, Page History and Workspace show a spinner and
  // refuse clicks until this is false — opening Workspace before the page has
  // arrived showed an empty or half-filled workspace (task 86bczp0zy).
  const pageLoading = isBuilderPageLoading({
    builderMode,
    pagesLoaded,
    pageIds: pages.map((page) => page.id),
    initialPageId: initialMode === "pages" ? initialRecordId : undefined,
    initialSelectionApplied,
    selectedPageId,
    hydratedPageId,
  });

  function toggleBuilderPanel(panel: keyof typeof collapsedBuilderPanels) {
    setCollapsedBuilderPanels((current) => {
      if (panel === "workspace" && current.workspace) {
        shouldScrollWorkspaceRef.current = true;
      }
      return { ...current, [panel]: !current[panel] };
    });
  }

  function updatePageBackground(updater: (bg: BackgroundSettings) => BackgroundSettings) {
    setDraft((c) => ({ ...c, pageBackground: updater(c.pageBackground) }));
  }

  function updateTheme(updater: (theme: BuilderTheme) => BuilderTheme) {
    setDraft((c) => ({ ...c, theme: updater(c.theme) }));
  }

  function updateSection(sectionId: string, updater: (s: BuilderTemplateSection) => BuilderTemplateSection) {
    setDraft((c) => ({
      ...c,
      layoutSections: c.layoutSections.map((s) => (s.id === sectionId ? updater(s) : s))
    }));
  }

  function updateCellBackground(sectionId: string, column: string, updater: (bg: BackgroundSettings) => BackgroundSettings) {
    updateSection(sectionId, (s) => ({
      ...s,
      cellBackgrounds: { ...s.cellBackgrounds, [column]: updater(s.cellBackgrounds[column] ?? createDefaultBackgroundSettings()) }
    }));
  }

  function updateCellBorderWidth(sectionId: string, column: string, value: string) {
    updateSection(sectionId, (s) => ({
      ...s,
      cellBorderWidth: { ...s.cellBorderWidth, [column]: value }
    }));
  }

  function updateCellBorderColor(sectionId: string, column: string, value: string) {
    updateSection(sectionId, (s) => ({
      ...s,
      cellBorderColor: { ...s.cellBorderColor, [column]: value }
    }));
  }

  function updateCellBorderRadius(sectionId: string, column: string, value: string) {
    updateSection(sectionId, (s) => ({
      ...s,
      cellBorderRadius: { ...s.cellBorderRadius, [column]: value }
    }));
  }

  function updateModule(sectionId: string, moduleId: string, updater: (m: BuilderTemplateModule) => BuilderTemplateModule) {
    updateSection(sectionId, (s) => ({
      ...s,
      modules: s.modules.map((m) => (m.id === moduleId ? updater(m) : m))
    }));
  }

  function updateModuleBackground(sectionId: string, moduleId: string, updater: (bg: BackgroundSettings) => BackgroundSettings) {
    updateModule(sectionId, moduleId, (current) => {
      const next = updater(getModuleBackgroundSettings(current.settings));
      const isClear = next.mode === "none";

      return {
        ...current,
        settings: {
          ...current.settings,
          backgroundMode: next.mode,
          backgroundColor: isClear ? "" : next.color,
          backgroundColor2: isClear ? "" : next.color2,
          backgroundImageUrl: isClear ? "" : next.imageUrl,
          backgroundStyleKey: isClear ? "" : next.styleKey
        }
      };
    });
  }

  function insertSectionAt(sections: BuilderTemplateSection[], section: BuilderTemplateSection, atIndex?: number) {
    const arr = [...sections];
    const index = atIndex === undefined ? arr.length : Math.max(0, Math.min(atIndex, arr.length));
    arr.splice(index, 0, section);
    return arr;
  }

  function addSection(layout: BuilderTemplateLayout, atIndex?: number) {
    const newSection = createEmptySection(layout);
    setDraft((c) => ({ ...c, layoutSections: insertSectionAt(c.layoutSections, newSection, atIndex) }));
    setCollapsedSectionIds((c) => c.filter((id) => id !== newSection.id));
    setNewSectionOpenFocusId(newSection.id);
  }

  function removeSection(sectionId: string) {
    setDraft((c) => ({ ...c, layoutSections: c.layoutSections.filter((s) => s.id !== sectionId) }));
  }

  function cloneSection(sectionId: string) {
    setDraft((c) => {
      const idx = c.layoutSections.findIndex((s) => s.id === sectionId);
      if (idx < 0) return c;
      const source = c.layoutSections[idx];
      const cloned = {
        ...source,
        id: crypto.randomUUID(),
        modules: source.modules.map((m) => ({ ...m, id: crypto.randomUUID() }))
      };
      const arr = [...c.layoutSections];
      arr.splice(idx + 1, 0, cloned);
      return { ...c, layoutSections: arr };
    });
  }

  function cloneSavedSection(source: BuilderTemplateSection): BuilderTemplateSection {
    return {
      ...source,
      id: crypto.randomUUID(),
      modules: source.modules.map((module) => ({
        ...module,
        id: crypto.randomUUID(),
        settings: { ...module.settings }
      }))
    };
  }

  function insertSavedSection(savedSectionId: string, atIndex?: number) {
    if (!savedSectionId) return;

    const savedSection = savedSections.find((candidate) => candidate.id === savedSectionId);
    if (!savedSection) return;

    let section: BuilderTemplateSection;
    if (insertCanonical) {
      // Keep master's module IDs so we can detect local drift later.
      section = {
        ...savedSection.section,
        id: crypto.randomUUID(),
        savedSectionId: savedSection.id,
        canonical: true,
        background: { ...savedSection.section.background },
        modules: savedSection.section.modules.map((m) => ({ ...m, settings: { ...m.settings } }))
      };
    } else {
      section = { ...cloneSavedSection(savedSection.section), savedSectionId: savedSection.id, canonical: false };
    }

    setDraft((current) => ({ ...current, layoutSections: insertSectionAt(current.layoutSections, section, atIndex) }));
    setCollapsedSectionIds((current) => [...current, section.id]);
    setMessage(`Inserted saved section "${savedSection.name}"${insertCanonical ? " (canonical)" : ""}.`);
    setError(null);
  }

  function handleSavedSectionSelect(event: ChangeEvent<HTMLSelectElement>) {
    const savedSection = savedSections.find((candidate) => candidate.id === event.target.value);
    setSavedSectionSelectKey((current) => current + 1);
    if (!savedSection) return;

    if (draft.layoutSections.length === 0) {
      insertSavedSection(savedSection.id, 0);
      return;
    }

    setSavedSectionToPlace(savedSection);
  }

  /**
   * The 💾 button on a section card.
   *
   * A section that came from a saved section has TWO possible saves — update
   * that original, or file a separate copy — and until 2026-08-16 it silently
   * did the second one, so typing the original's name produced a duplicate
   * rather than the update the operator meant. Ask instead; the dialog does the
   * choosing, this only decides whether there is a question to ask.
   */
  async function saveSection(sectionId: string) {
    const section = draft.layoutSections.find((candidate) => candidate.id === sectionId);

    if (!section) {
      return;
    }

    const savedSectionId = (section as BuilderTemplateSection & { savedSectionId?: string }).savedSectionId;

    // Only when the original still exists — a deleted master leaves the
    // provenance behind, and offering to overwrite something that is gone
    // would fail at the PATCH with a 404.
    if (savedSectionId && savedSections.some((candidate) => candidate.id === savedSectionId)) {
      setSectionSaveChoice({ sectionId, savedSectionId });
      return;
    }

    await saveSectionAsNew(sectionId);
  }

  async function saveSectionAsNew(sectionId: string) {
    const section = draft.layoutSections.find((candidate) => candidate.id === sectionId);

    if (!section) {
      return;
    }

    const fallbackName = section.title || `${draft.name || "Untitled"} section`;
    const name = window.prompt("Name this saved section", fallbackName)?.trim();

    if (!name) {
      return;
    }

    try {
      const response = await builderAdminFetch("/api/admin/saved-sections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // ONE name, from the very first write. Posting the raw section here
          // created the row with `name` and `section.title` already disagreeing
          // — the exact divergence this file's header describes — whenever the
          // prompt was answered with anything but the default it offers. It hid
          // behind `resolveSharedSectionTitle` reconciling the card on read, and
          // came back the first time a page's copy was pushed back up.
          name,
          section: applySavedSectionName(section, name)
        })
      });
      const data = await readAdminJson<{ savedSection?: BuilderSavedSectionRecord; error?: string }>(response, "Failed to save section.");

      if (!data.savedSection) {
        throw new Error(data.error ?? "Failed to save section.");
      }

      setSavedSections((current) => [data.savedSection!, ...current]);
      setMessage(`Saved "${data.savedSection.name}" to the section repository.`);
      setError(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save section.");
    }
  }

  /**
   * Push a page section back over the saved section it came from.
   *
   * Same write the saved-section manager makes, so it goes out through the same
   * PATCH and the same fan-out to every page that follows the original — page
   * tally, undo offer and all. The instance is relinked afterwards because the
   * original now holds exactly this content, so following it again changes
   * nothing on screen and stops this copy drifting a second time.
   */
  async function overwriteCanonicalFromSection(sectionId: string, savedSectionId: string, publish = false) {
    const section = draft.layoutSections.find((candidate) => candidate.id === sectionId);
    const master = savedSections.find((candidate) => candidate.id === savedSectionId);

    if (!section || !master) {
      setSectionSaveChoice(null);
      return;
    }

    const content = { ...getSectionContent(section), id: master.section.id } as BuilderTemplateSection;
    // One name, and this push can be the thing that moves it: the page's title
    // rides along in `content`, so the row name follows it rather than being
    // left behind as a second, stale name. An untitled section keeps the name
    // the original already has — a push must never blank it.
    const nextName = savedSectionNameAfterPush(section, master.name);
    const saved = await saveSavedSection(savedSectionId, nextName, content, master.isPrivate === true, {
      // The dialog just listed every page this touches; a second confirm on top
      // of it is the kind of nagging people learn to click through.
      skipImpactConfirm: true,
      publish,
      note: "This page still needs saving.",
      // The first try can be refused; if the person then overwrites anyway, the
      // copy still has to rejoin the original it just matched.
      onSavedAfterRefusal: (retried) => {
        updateSection(sectionId, (s) => relinkPushedSection(s, retried.section, savedSectionId) as BuilderTemplateSection);
      }
    });

    setSectionSaveChoice(null);

    if (saved) {
      // Take the master back as the server stored it, rather than only flipping
      // this copy's flags — see `relinkPushedSection`. The route normalises a
      // section on write, and the title can move too, so a flags-only relink
      // left the copy differing from the master it had just rejoined: Changed
      // on the spot, and skipped by every later fan-out.
      updateSection(sectionId, (s) => relinkPushedSection(s, saved.section, savedSectionId) as BuilderTemplateSection);
    }
  }

  async function handleToggleSectionCanonical(sectionId: string, checked: boolean) {
    const section = draft.layoutSections.find((s) => s.id === sectionId);
    if (!section) return;

    if (!checked) {
      updateSection(sectionId, (s) => ({ ...s, canonical: false }));
      return;
    }

    const savedSectionId = (section as BuilderTemplateSection & { savedSectionId?: string }).savedSectionId;
    if (!savedSectionId) return;

    const master = savedSections.find((ss) => ss.id === savedSectionId);
    if (!master) {
      alert("The original saved section was deleted. Cannot relink.");
      updateSection(sectionId, (s) => ({ ...s, canonical: false, savedSectionId: undefined } as BuilderTemplateSection));
      return;
    }

    // Three states, not two. `hasSectionDrifted` answers "may a push overwrite
    // this copy?", and asking it here read a copy a failed push never reached
    // as "already matches" — so the flag went on and the old content stayed on
    // the page under a Following label (task 86bbwe530, round 1). This asks
    // the question the toggle is actually about; see @/lib/section-drift.
    const reading = relinkReading(section, master.section);

    if (reading === "matches") {
      updateSection(sectionId, (s) => ({ ...s, canonical: true }));
      return;
    }

    // `awaiting-push` falls straight through to the revert below with no
    // prompt: the copy differs only because a push did not reach it, so there
    // are no local changes to rescue and nothing to ask about.
    const saveAsNew = reading === "hand-edited" && window.confirm(
      `This section has local changes.\n\nClick OK to save your local changes as a new saved section, then revert to canonical.\nClick Cancel to discard local changes and revert to canonical.`
    );

    if (saveAsNew) {
      const name = window.prompt("Name for the new saved section:", section.title || `${master.name} (copy)`)?.trim();
      if (!name) return;

      try {
        const response = await builderAdminFetch("/api/admin/saved-sections", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // Stamped, for the same reason as the create path above: a section
          // born here is named by a prompt, and an unstamped row starts life
          // with two names.
          body: JSON.stringify({ name, section: applySavedSectionName(getSectionContent(section), name) })
        });
        const data = await readAdminJson<{ savedSection?: BuilderSavedSectionRecord; error?: string }>(response, "Failed to save section.");
        if (data.savedSection) {
          setSavedSections((current) => [data.savedSection!, ...current]);
        }
      } catch {
        setError("Could not save local changes as new section.");
        return;
      }
    }

    // Revert this instance to the master and mark canonical.
    const reverted = {
      ...master.section,
      id: section.id,
      savedSectionId,
      canonical: true,
      background: { ...master.section.background },
      modules: master.section.modules.map((m) => ({ ...m, settings: { ...m.settings } }))
    };
    updateSection(sectionId, () => reverted);
    setMessage(
      saveAsNew
        ? `Saved local changes and relinked to canonical.`
        : reading === "hand-edited"
          ? `Local changes discarded. Relinked to canonical.`
          : `Relinked to canonical — this copy now has the original's latest content.`
    );
  }

  function moveSection(sectionId: string, direction: -1 | 1) {
    setDraft((c) => {
      const idx = c.layoutSections.findIndex((s) => s.id === sectionId);
      const next = idx + direction;
      if (idx < 0 || next < 0 || next >= c.layoutSections.length) return c;
      const arr = [...c.layoutSections];
      const [item] = arr.splice(idx, 1);
      arr.splice(next, 0, item);
      return { ...c, layoutSections: arr };
    });
  }

  function toggleSectionCollapsed(sectionId: string) {
    setCollapsedSectionIds((c) =>
      c.includes(sectionId) ? c.filter((id) => id !== sectionId) : [...c, sectionId]
    );
  }

  function addModuleFromPalette(sectionId: string, column: string, item: ModulePaletteItem) {
    const mod = createEmptyModule(item.type, column);
    updateSection(sectionId, (s) => ({
      ...s,
      modules: [...s.modules, { ...mod, name: item.name, text: item.text, settings: { ...mod.settings, ...item.settings } }]
    }));
  }

  function cloneModulesForColumn(modules: BuilderTemplateModule[], column: string, savedModuleId?: string) {
    return modules.map((module, index) => ({
      ...module,
      id: `${module.type}-${Date.now()}-${index}`,
      column,
      settings: { ...module.settings },
      ...(savedModuleId ? { savedModuleId } : {})
    }));
  }

  function promptForModuleClass(fallbackClass = "") {
    const moduleClass = window.prompt("Module class (Navigation, Headings, etc.)", fallbackClass)?.trim();
    return moduleClass ?? null;
  }

  async function saveCellModules(sectionId: string, column: string) {
    const section = draft.layoutSections.find((candidate) => candidate.id === sectionId);
    const modules = section?.modules.filter((module) => module.column === column) ?? [];

    if (modules.length === 0) {
      setError("Cell has no modules to save.");
      return;
    }

    const fallbackName = `${draft.name || "Untitled"} ${column} cell`;
    const name = window.prompt("Name this saved cell module set", fallbackName)?.trim();

    if (!name) {
      return;
    }

    const moduleClass = promptForModuleClass("Layout");
    if (moduleClass === null) {
      return;
    }

    try {
      const response = await builderAdminFetch("/api/admin/cell-modules", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          name,
          moduleClass,
          modules
        })
      });
      const data = await readAdminJson<{ cellModule?: BuilderCellModuleRecord; error?: string }>(response, "Failed to save cell module.");

      if (!data.cellModule) {
        throw new Error(data.error ?? "Failed to save cell module.");
      }

      setCellModules((current) => [data.cellModule!, ...current]);
      setMessage(`Saved "${data.cellModule.name}" to the module repository.`);
      setError(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save cell module.");
    }
  }

  function insertCellModule(sectionId: string, column: string, cellModuleId: string) {
    if (!cellModuleId) {
      return;
    }

    const saved = cellModules.find((candidate) => candidate.id === cellModuleId && candidate.modules.length !== 1);

    if (!saved) {
      return;
    }

    updateSection(sectionId, (section) => ({
      ...section,
      modules: [...section.modules, ...cloneModulesForColumn(saved.modules, column, saved.id)]
    }));
    setMessage(`Inserted "${saved.name}" into the ${column} cell.`);
    setError(null);
  }

  function insertSavedModule(sectionId: string, column: string, cellModuleId: string) {
    if (!cellModuleId) {
      return;
    }

    const saved = cellModules.find((candidate) => candidate.id === cellModuleId && candidate.modules.length === 1);

    if (!saved) {
      return;
    }

    updateSection(sectionId, (section) => ({
      ...section,
      modules: [...section.modules, ...cloneModulesForColumn(saved.modules, column, saved.id)]
    }));
    setMessage(`Inserted module "${saved.name}" into the ${column} cell.`);
    setError(null);
  }

  function moveModule(sectionId: string, moduleId: string, direction: -1 | 1) {
    updateSection(sectionId, (s) => {
      const idx = s.modules.findIndex((m) => m.id === moduleId);
      const next = idx + direction;
      if (idx < 0 || next < 0 || next >= s.modules.length) return s;
      const arr = [...s.modules];
      const [item] = arr.splice(idx, 1);
      arr.splice(next, 0, item);
      return { ...s, modules: arr };
    });
  }

  function dropModule(
    moduleId: string,
    sourceSectionId: string,
    targetSectionId: string,
    targetColumn: string,
    targetBeforeModuleId?: string
  ) {
    setDraft((current) => {
      const sourceSection = current.layoutSections.find((section) => section.id === sourceSectionId);
      const targetSection = current.layoutSections.find((section) => section.id === targetSectionId);

      if (!sourceSection || !targetSection) return current;

      const sourceModule = sourceSection.modules.find((module) => module.id === moduleId);
      if (!sourceModule) return current;

      const movedModule: BuilderTemplateModule = { ...sourceModule, column: targetColumn };

      return {
        ...current,
        layoutSections: current.layoutSections.map((section) => {
          if (section.id !== sourceSectionId && section.id !== targetSectionId) return section;

          if (sourceSectionId === targetSectionId && section.id === sourceSectionId) {
            const remaining = section.modules.filter((module) => module.id !== moduleId);
            const insertAt = targetBeforeModuleId
              ? Math.max(remaining.findIndex((module) => module.id === targetBeforeModuleId), 0)
              : (() => {
                  const lastIndexInColumn = Math.max(
                    ...remaining.map((module, index) => (module.column === targetColumn ? index : -1)).filter((index) => index >= 0),
                    -1
                  );
                  return lastIndexInColumn >= 0 ? lastIndexInColumn + 1 : remaining.length;
                })();
            const nextModules = [...remaining];
            nextModules.splice(insertAt, 0, movedModule);
            return { ...section, modules: nextModules };
          }

          if (section.id === sourceSectionId) {
            return { ...section, modules: section.modules.filter((module) => module.id !== moduleId) };
          }

          const insertAt = targetBeforeModuleId
            ? Math.max(section.modules.findIndex((module) => module.id === targetBeforeModuleId), 0)
            : (() => {
                const lastIndexInColumn = Math.max(
                  ...section.modules.map((module, index) => (module.column === targetColumn ? index : -1)).filter((index) => index >= 0),
                  -1
                );
                return lastIndexInColumn >= 0 ? lastIndexInColumn + 1 : section.modules.length;
              })();

          const nextModules = [...section.modules];
          nextModules.splice(insertAt, 0, movedModule);
          return { ...section, modules: nextModules };
        })
      };
    });
  }

  function cloneModule(sectionId: string, moduleId: string) {
    updateSection(sectionId, (s) => {
      const index = s.modules.findIndex((m) => m.id === moduleId);
      if (index < 0) return s;
      const original = s.modules[index];
      const clone = {
        ...original,
        id: `${original.type}-${Date.now()}`,
        name: original.name ? `${original.name} (copy)` : "",
        settings: { ...original.settings }
      };
      const nextModules = [...s.modules];
      nextModules.splice(index + 1, 0, clone);
      return { ...s, modules: nextModules };
    });
  }

  async function saveModule(sectionId: string, moduleId: string) {
    const section = draft.layoutSections.find((s) => s.id === sectionId);
    const builderModule = section?.modules.find((m) => m.id === moduleId);
    if (!builderModule) return;

    const fallbackName = builderModule.name || builderModule.type;
    const name = window.prompt("Name this saved module", fallbackName)?.trim();
    if (!name) return;

    const moduleClass = promptForModuleClass(resolveModuleClassForBuilderModule(builderModule));
    if (moduleClass === null) return;

    try {
      const response = await builderAdminFetch("/api/admin/cell-modules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, moduleClass, modules: [builderModule] })
      });
      const data = await readAdminJson<{ cellModule?: BuilderCellModuleRecord; error?: string }>(response, "Failed to save module.");
      if (!data.cellModule) throw new Error(data.error ?? "Failed to save module.");
      setCellModules((current) => [data.cellModule!, ...current]);
      setMessage(`Saved "${data.cellModule.name}" to the module repository.`);
      setError(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save module.");
    }
  }

  function removeModule(sectionId: string, moduleId: string) {
    setExpandedModuleIds((c) => c.filter((id) => id !== moduleId));
    updateSection(sectionId, (s) => ({ ...s, modules: s.modules.filter((m) => m.id !== moduleId) }));
  }

  async function saveSavedModule(cellModuleId: string, name: string, moduleClass: string, modules: BuilderTemplateModule[], isPrivate: boolean) {
    // Same question as a saved section, same dialog, same reason: this save
    // rewrites the module on every page whose copy follows it, in those pages'
    // drafts only. Until now this path did not even report the fan-out — it
    // said "Saved module X." whether it had touched one page or forty.
    const trimmedName = name.trim() || "this module";
    const usage = savedModuleUsage.get(cellModuleId);
    let publish = false;
    if ((usage?.pages ?? 0) > 0) {
      const choice = await askSharedBlockSave({
        blockKind: "saved module",
        name: trimmedName,
        // No drift check at module level — `propagateCanonicalModule` has none
        // to report, so no page is listed as skipped for having local changes.
        impact: describeCanonicalOverwrite(trimmedName, usage, []),
        renameNotice: null
      });
      if (!choice) return;
      publish = choice === "save-and-publish";
    }

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const response = await builderAdminFetch(`/api/admin/cell-modules/${cellModuleId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, moduleClass, modules, isPrivate })
      });
      const data = await readAdminJson<{ cellModule?: BuilderCellModuleRecord; error?: string }>(response, "Failed to save saved module.");

      if (!data.cellModule) {
        throw new Error(data.error ?? "Failed to save saved module.");
      }

      setCellModules((current) =>
        current.map((cellModule) => (cellModule.id === data.cellModule!.id ? data.cellModule! : cellModule))
      );
      // The route has always returned this tally under meta.propagation; this
      // path threw it away, so a fan-out that half failed reported the same
      // cheerful "Saved module" a clean one did.
      // Whenever a tally came back at all — not only when it updated pages.
      // Asking `updated > 0` would send a push that FAILED on every page down
      // the plain "Saved module" branch, which is the exact silence this is
      // here to end.
      const propagation = readPropagationTally(data);
      const outcome = propagation
        ? describePropagationOutcome(data.cellModule.name, propagation)
        : `Saved module "${data.cellModule.name}".`;
      const publishNote = publish ? await publishPropagatedPages(updatedPageIds(propagation)) : "";
      setMessage([outcome, publishNote].filter(Boolean).join(" "));
      // Those pages hold new content now — refresh so the counts stay true.
      await loadPages();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save saved module.");
    } finally {
      setIsSaving(false);
    }
  }

  function cloneSavedModules(modules: BuilderTemplateModule[]) {
    const timestamp = Date.now();
    return modules.map((module, index) => ({
      ...module,
      id: `${module.type}-${timestamp}-${index}`,
      settings: { ...module.settings }
    }));
  }

  async function cloneSavedModule(cellModuleId: string) {
    const source = cellModules.find((cellModule) => cellModule.id === cellModuleId);
    if (!source || source.modules.length === 0) {
      return;
    }

    const baseName = source.name?.trim() || "Untitled saved module";
    await createSavedModule(`${baseName} (copy)`, source.moduleClass?.trim() ?? "", cloneSavedModules(source.modules));
  }

  async function cloneCreatedModule(module: BuilderTemplateModule, moduleLabel: string) {
    const baseName = moduleLabel.trim() || module.name?.trim() || module.type;

    await createSavedModule(
      `${baseName} (copy)`,
      inferModuleClassFromBuilderModules([module]),
      cloneSavedModules([module])
    );
  }

  async function createSavedModule(name: string, moduleClass: string, modules: BuilderTemplateModule[]) {
    const trimmedName = name.trim();

    if (!trimmedName || modules.length === 0) {
      return;
    }

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const response = await builderAdminFetch("/api/admin/cell-modules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmedName, moduleClass: moduleClass.trim(), modules })
      });
      const data = await readAdminJson<{ cellModule?: BuilderCellModuleRecord; error?: string }>(response, "Failed to save module.");

      if (!data.cellModule) {
        throw new Error(data.error ?? "Failed to save module.");
      }

      setCellModules((current) => [data.cellModule!, ...current]);
      setMessage(`Saved "${data.cellModule.name}" to the module repository.`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save module.");
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteSavedModule(cellModuleId: string, currentName: string) {
    if (!window.confirm(`Delete saved module "${currentName}"? This cannot be undone.`)) return;

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const response = await builderAdminFetch(`/api/admin/cell-modules/${cellModuleId}`, { method: "DELETE" });
      await readAdminJson<{ error?: string }>(response, "Failed to delete saved module.");

      setCellModules((current) => current.filter((cellModule) => cellModule.id !== cellModuleId));
      setMessage(`Deleted saved module "${currentName}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete saved module.");
    } finally {
      setIsSaving(false);
    }
  }

  /**
   * Ask Save / Save & Publish, and wait for the answer.
   *
   * Resolves `null` when the operator cancels — the same "do nothing" a
   * `window.confirm` returning false used to mean.
   */
  function askSharedBlockSave(
    prompt: { blockKind: string; name: string; impact: CanonicalOverwriteImpact; renameNotice: string | null }
  ): Promise<SharedBlockSaveChoice | null> {
    // A second prompt while one is open would strand the first caller waiting
    // on a resolver nobody holds any more. Release it as a cancel first.
    sharedBlockSaveResolveRef.current?.(null);
    setSharedBlockSavePrompt(prompt);
    return new Promise((resolve) => {
      sharedBlockSaveResolveRef.current = resolve;
    });
  }

  function answerSharedBlockSave(choice: SharedBlockSaveChoice | null) {
    const resolve = sharedBlockSaveResolveRef.current;
    sharedBlockSaveResolveRef.current = null;
    setSharedBlockSavePrompt(null);
    resolve?.(choice);
  }

  /**
   * Put exactly the pages a push rewrote in front of visitors.
   *
   * Returns the sentence to append to the save's own outcome — never throws,
   * and never turns a successful save into a failed one. The save landed; a
   * publish that did not is a separate, smaller piece of bad news, and saying
   * "Failed to save" over it would send him looking for a save that is fine.
   */
  async function publishPropagatedPages(pageIds: readonly string[]): Promise<string> {
    if (!pageIds.length) return "Nothing needed publishing.";
    const result = await publishNamedPages(
      (body: Record<string, unknown>) =>
        builderAdminFetch("/api/admin/publish", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        }),
      pageIds
    );
    if (result.error) {
      return result.published > 0
        ? `Published ${result.published} of ${pageIds.length}, then stopped: ${result.error} The save itself is fine — open Publish to finish.`
        : `The save is fine, but publishing did not run: ${result.error} Open Publish to put these pages live.`;
    }
    return result.published === 1 ? "1 page is live now." : `${result.published} pages are live now.`;
  }

  async function saveSavedSection(
    sectionId: string,
    name: string,
    section: BuilderTemplateSection,
    isPrivate: boolean,
    options: {
      /** The caller already showed the page list and got an answer. */
      skipImpactConfirm?: boolean;
      /**
       * Put the pages this push rewrites live as well.
       *
       * Undefined means "ask" — the dialog decides. A caller that already
       * asked passes it explicitly alongside `skipImpactConfirm`.
       */
      publish?: boolean;
      /** Appended to the outcome message — what is still left to do. */
      note?: string;
      /** The live date a previous refusal returned: "overwrite anyway". */
      overwriteFrom?: string;
      /** Runs when an "overwrite anyway" retry (after a refusal) saves. */
      onSavedAfterRefusal?: (saved: BuilderSavedSectionRecord) => void;
    } = {}
  ): Promise<BuilderSavedSectionRecord | null> {
    // The stored record, not a bare `true`: a caller that relinks a page's copy
    // needs the master's content AS SAVED, because the route normalises it on
    // write and the copy has to match it exactly to count as Following.
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Saved section name is required.");
      return null;
    }

    // Say what this will touch BEFORE writing. Saving a master rewrites the
    // section on every page that follows it, and that fan-out used to be
    // completely silent — see lib/builder-client/shared-block-usage.ts.
    // The master's CURRENT content (before this save lands) is what a
    // drifted copy is measured against — never the new content about to
    // be written, which every following page differs from by definition.
    const currentRecord = savedSections.find((ss) => ss.id === sectionId) ?? null;
    const currentMaster = currentRecord?.section ?? null;
    const drift = driftedFollowingPages(pages, sectionId, currentMaster);

    // ONE name. The row's `name` and the content's `title` were two separate
    // strings, and only the row was renameable — so a rename in the manager
    // was undone by its own fan-out, which pushes the master's content (stale
    // title included) over every follower. Stamping it here is what makes the
    // rename survive the push. See @/lib/saved-section-name.
    // The master's row name is what a rename moves — asking `section` here
    // compared the content being WRITTEN against the name being written with
    // it, which on a push from a page is the same string by construction and
    // so could never report anything.
    const renameNotice = describeSavedSectionRename(
      currentRecord?.name,
      trimmedName,
      savedSectionUsage.get(sectionId),
      drift.count
    );
    const named = applySavedSectionName(section, trimmedName);

    // Save, or Save and put those pages live? Asked once, here, before the
    // write — because the publish step used to live on another screen and a
    // step you have to remember elsewhere is one that gets skipped (operator,
    // 2026-09-03). `describePushImpact` returning null means nothing follows
    // this master, so a first save is still never interrupted.
    let publish = options.publish === true;
    if (!options.skipImpactConfirm) {
      const hasFollowers = describePushImpact(trimmedName, savedSectionUsage.get(sectionId), drift.count) !== null;
      if (hasFollowers) {
        const choice = await askSharedBlockSave({
          blockKind: "saved section",
          name: trimmedName,
          impact: describeCanonicalOverwrite(trimmedName, savedSectionUsage.get(sectionId), drift.pageLabels),
          renameNotice
        });
        if (!choice) return null;
        publish = choice === "save-and-publish";
      }
    }

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const response = await builderAdminFetch(`/api/admin/saved-sections/${sectionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          section: named,
          isPrivate,
          // The date this editor loaded (or the live one an "overwrite" was
          // offered against). The server refuses before writing or pushing.
          expectedUpdatedAt: options.overwriteFrom ?? currentRecord?.updatedAt ?? ""
        })
      });
      if (response.status === 409) {
        const refusal = (await response.json().catch(() => ({}))) as { conflict?: { updatedAt?: string } };
        setSectionSaveConflict({
          liveUpdatedAt: refusal.conflict?.updatedAt ?? "",
          retry: async (liveUpdatedAt) => {
            const savedAgain = await saveSavedSection(sectionId, name, section, isPrivate, {
              ...options,
              skipImpactConfirm: true,
              overwriteFrom: liveUpdatedAt
            });
            if (savedAgain) options.onSavedAfterRefusal?.(savedAgain);
            return savedAgain;
          }
        });
        return null;
      }
      const data = await readAdminJson<{
        savedSection?: BuilderSavedSectionRecord;
        error?: string;
        meta?: {
          propagation?: {
            ok?: boolean; total?: number; updated?: number; failed?: number; runId?: string;
            skipped?: Array<{ pageId?: string; name?: string }>;
            // Named pages, not just a count — the toast says whether a hand
            // edit is still sitting on one of them (task 86bbwe530).
            failedPages?: Array<{ pageId?: string; name?: string; preservedCopies?: number }>;
            writtenWithPreservedEdits?: Array<{ pageId?: string; name?: string; copies?: number }>;
          };
        };
      }>(response, "Failed to save saved section.");

      if (!data.savedSection) {
        throw new Error(data.error ?? "Failed to save saved section.");
      }

      setSavedSections((current) =>
        current.map((section) => (section.id === data.savedSection!.id ? data.savedSection! : section))
      );
      // The route has always returned this tally; it used to be dropped, so a
      // fan-out that half failed reported the same "Saved." as a clean one.
      const outcome = describePropagationOutcome(data.savedSection.name, data.meta?.propagation);
      // Armed off `skipped` — PAGES THIS PUSH DID NOT WRITE — and only off
      // that. "Overwrite anyway?" must never offer a page this same save just
      // wrote and (on a Save & Publish) already published; a page that was
      // written while a hand edit on it was preserved is reported in the
      // sentence above instead, from `writtenWithPreservedEdits`.
      const skippedForDrift = data.meta?.propagation?.skipped ?? [];
      setDriftedSkip(
        skippedForDrift.length
          ? {
              savedSectionId: sectionId,
              name: data.savedSection.name,
              pageLabels: skippedForDrift.map((p) => p.name || "Untitled page"),
              // The ids travel with the banner: the explicit overwrite names
              // exactly these pages, so a force run touches nothing else.
              pageIds: skippedForDrift.map((p) => String(p.pageId ?? "")).filter(Boolean),
            }
          : null
      );
      // Publish BEFORE the message is set, so one sentence carries the whole
      // outcome. Two toasts in sequence read as two separate events, and the
      // second one overwrites the first before it has been read.
      const publishNote = publish ? await publishPropagatedPages(updatedPageIds(data.meta?.propagation)) : "";
      setMessage([outcome, publishNote, options.note].filter(Boolean).join(" "));
      // Offer the way back, right where the damage is reported. A push that
      // rewrote pages is exactly the moment somebody realises it was wrong.
      const runId = String(data.meta?.propagation?.runId ?? "");
      const updated = Number(data.meta?.propagation?.updated ?? 0) || 0;
      setPropagationUndo(runId && updated ? { runId, pages: updated, name: data.savedSection.name } : null);
      // Those pages now hold new content — refresh so the counts stay true.
      await loadPages();
      return data.savedSection;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save saved section.");
      return null;
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteSavedSection(sectionId: string, currentName: string) {
    if (!window.confirm(`Delete saved section "${currentName}"? This cannot be undone.`)) return;

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const response = await builderAdminFetch(`/api/admin/saved-sections/${sectionId}`, { method: "DELETE" });
      await readAdminJson<{ error?: string }>(response, "Failed to delete saved section.");

      setSavedSections((current) => current.filter((section) => section.id !== sectionId));
      setMessage(`Deleted saved section "${currentName}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete saved section.");
    } finally {
      setIsSaving(false);
    }
  }

  async function saveProduct(product: Partial<BuilderProductRecord> & { id?: string }) {
    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const response = await builderAdminFetch(product.id ? `/api/admin/products/${product.id}` : "/api/admin/products", {
        method: product.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: product.name,
          productType: product.productType,
          productUrl: product.productUrl,
          imageUrl: product.imageUrl
        })
      });
      const data = await readAdminJson<{ product?: BuilderProductRecord; error?: string }>(response, "Failed to save product.");

      if (!data.product) {
        throw new Error(data.error ?? "Failed to save product.");
      }

      setProducts((current) =>
        product.id
          ? current.map((candidate) => (candidate.id === data.product!.id ? data.product! : candidate))
          : [data.product!, ...current]
      );
      setMessage(`Saved product "${data.product.name}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save product.");
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteProduct(productId: string, currentName: string) {
    if (!window.confirm(`Delete product "${currentName}"? This cannot be undone.`)) return;

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const response = await builderAdminFetch(`/api/admin/products/${productId}`, { method: "DELETE" });
      await readAdminJson<{ error?: string }>(response, "Failed to delete product.");

      setProducts((current) => current.filter((product) => product.id !== productId));
      setMessage(`Deleted product "${currentName}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete product.");
    } finally {
      setIsSaving(false);
    }
  }

  async function saveCreatedModule(source: CreatedModuleSource, nextModule: BuilderTemplateModule) {
    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      if (source.kind === "template") {
        const template = pageTemplates.find((candidate) => candidate.id === source.sourceId);

        if (!template) {
          throw new Error("Could not find the source template for this module.");
        }

        const layoutSections = template.layoutSections.map((section) =>
          section.id === source.sectionId
            ? {
                ...section,
                modules: section.modules.map((module) => (module.id === source.moduleId ? nextModule : module))
              }
            : section
        );
        const response = await builderAdminFetch(`/api/admin/page-templates/${template.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: template.name,
            pageBackground: template.pageBackground,
            layoutSections
          })
        });
        const data = await readAdminJson<{ pageTemplate?: BuilderTemplateRecord; error?: string }>(response, "Failed to save module.");

        if (!data.pageTemplate) {
          throw new Error(data.error ?? "Failed to save module.");
        }

        setPageTemplates((current) =>
          current.map((candidate) => (candidate.id === data.pageTemplate!.id ? data.pageTemplate! : candidate))
        );
        announcePageTemplatesChanged();
      } else {
        const page = pages.find((candidate) => candidate.id === source.sourceId);

        if (!page) {
          throw new Error("Could not find the source page for this module.");
        }

        const layoutSections = page.layoutSections.map((section) =>
          section.id === source.sectionId
            ? {
                ...section,
                modules: section.modules.map((module) => (module.id === source.moduleId ? nextModule : module))
              }
            : section
        );
        const response = await builderAdminFetch(`/api/admin/pages/${page.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: page.name,
            slug: page.slug,
            templateId: page.templateId,
            pageTemplateId: page.pageTemplateId,
            isPublished: page.isPublished,
            pageBackground: page.pageBackground,
            layoutSections
          })
        });
        const data = await readAdminJson<{ page?: BuilderPageRecord; error?: string }>(response, "Failed to save module.");

        if (!data.page) {
          throw new Error(data.error ?? "Failed to save module.");
        }

        setPages((current) => current.map((candidate) => (candidate.id === data.page!.id ? data.page! : candidate)));
      }

      setMessage("Module updated.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save module.");
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteCreatedModule(source: CreatedModuleSource, moduleName: string) {
    if (!window.confirm(`Delete module "${moduleName}" from its source? This cannot be undone.`)) return;

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      if (source.kind === "template") {
        const template = pageTemplates.find((candidate) => candidate.id === source.sourceId);

        if (!template) {
          throw new Error("Could not find the source template for this module.");
        }

        const layoutSections = template.layoutSections.map((section) =>
          section.id === source.sectionId
            ? { ...section, modules: section.modules.filter((module) => module.id !== source.moduleId) }
            : section
        );
        const response = await builderAdminFetch(`/api/admin/page-templates/${template.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: template.name,
            pageBackground: template.pageBackground,
            layoutSections
          })
        });
        const data = await readAdminJson<{ pageTemplate?: BuilderTemplateRecord; error?: string }>(response, "Failed to delete module.");

        if (!data.pageTemplate) {
          throw new Error(data.error ?? "Failed to delete module.");
        }

        setPageTemplates((current) =>
          current.map((candidate) => (candidate.id === data.pageTemplate!.id ? data.pageTemplate! : candidate))
        );
        announcePageTemplatesChanged();
      } else {
        const page = pages.find((candidate) => candidate.id === source.sourceId);

        if (!page) {
          throw new Error("Could not find the source page for this module.");
        }

        const layoutSections = page.layoutSections.map((section) =>
          section.id === source.sectionId
            ? { ...section, modules: section.modules.filter((module) => module.id !== source.moduleId) }
            : section
        );
        const response = await builderAdminFetch(`/api/admin/pages/${page.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: page.name,
            slug: page.slug,
            templateId: page.templateId,
            pageTemplateId: page.pageTemplateId,
            isPublished: page.isPublished,
            pageBackground: page.pageBackground,
            layoutSections
          })
        });
        const data = await readAdminJson<{ page?: BuilderPageRecord; error?: string }>(response, "Failed to delete module.");

        if (!data.page) {
          throw new Error(data.error ?? "Failed to delete module.");
        }

        setPages((current) => current.map((candidate) => (candidate.id === data.page!.id ? data.page! : candidate)));
      }

      setMessage(`Deleted module "${moduleName}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete module.");
    } finally {
      setIsSaving(false);
    }
  }

  function toggleModuleExpanded(moduleId: string) {
    setExpandedModuleIds((c) =>
      c.includes(moduleId) ? c.filter((id) => id !== moduleId) : [...c, moduleId]
    );
  }

  // --- Template / page helpers ---

  function startNewTemplate() {
    hydratedTemplateSelectionRef.current = "";
    setSelectedTemplateId("");
    setDraft(createDraftFromTemplate(null));
    setMessage(null);
    setError(null);
  }

  function startNewPage() {
    hydratedPageSelectionRef.current = "";
    pageThemeDirtyRef.current = false;
    pageTemplateDirtyRef.current = false;
    setSelectedPageId("");
    setPageSlug("");
    setPageTemplateId("");
    setPageThemeId("");
    setPageVisibility("public");
    setPageSearchPriority("normal");
    setPageBackToTop(false);
    setDraft(createDraftFromPage(null));
    setMessage(null);
    setError(null);
  }

  function applyThemeToPage(themeId: string) {
    pageThemeDirtyRef.current = true;
    setPageThemeId(themeId);
    if (!themeId) return;
    const found = builderThemes.find((t) => t.id === themeId);
    if (found?.typography) {
      setDraft((c) => ({ ...c, theme: { ...c.theme, typography: found.typography! } }));
    }
  }

  function applyTemplateToPage(templateId: string) {
    pageTemplateDirtyRef.current = true;
    setPageTemplateId(templateId);
    if (!templateId) return;

    const template = pageLayoutTemplates.find((t) => t.id === templateId) ?? null;
    if (!template) return;
    // Stub templates (empty layoutSections) only tag the page; they don't clear the layout.
    if (!template.layoutSections.length) return;

    // A template is a FRAME, not a photocopy of a page: it owns the shared
    // furniture (the canonical sections) and the page owns its body. Switching
    // swaps the frame and carries the body through untouched, so this cannot
    // repeat 2026-08-14, when applying a template assigned its sections over
    // the page's and the Delray home page went from 35 sections to 4.
    //
    // PR #231 made this refuse to touch a page with content, which was the
    // right emergency stop and the wrong end state. This does the job instead.
    // Frame references resolve against the CURRENT masters, so applying a
    // template can never stamp a header that went stale after the template was
    // made. Old templates still carrying full copies fall back to those, so
    // nothing had to be migrated.
    const frameResolution = { savedSections, makeId: () => crypto.randomUUID() };

    if (draft.layoutSections.length) {
      const result = applyTemplateFrame(draft.layoutSections, template.layoutSections, frameResolution);
      // Nothing is written until the operator has seen what changes. The count
      // of what is KEPT leads, because that is the question this control has
      // taught him to ask.
      if (!window.confirm(describeTemplateFrameChange(template.name, result))) {
        // Put the dropdown back — a cancelled switch must leave no trace.
        setPageTemplateId(pageTemplateId);
        pageTemplateDirtyRef.current = false;
        return;
      }
      setDraft((c) => ({ ...c, layoutSections: result.sections as typeof c.layoutSections }));
      setCollapsedSectionIds(result.sections.map((section: BuilderTemplateSection) => String(section.id ?? "")));
      setMessage(
        `Switched to "${template.name}". ${result.keptBody} content section${result.keptBody === 1 ? "" : "s"} kept` +
        (result.frameRemoved ? `, ${result.frameRemoved} shared section${result.frameRemoved === 1 ? "" : "s"} replaced` : "") +
        "."
      );
      return;
    }

    // Seeding an empty page: resolve the references too, or a reference-only
    // template would seed empty bands where the header and footer should be.
    setDraft((c) => ({ ...c, id: selectedPageId, name: c.name || template.name, templateKind: "modular", emailFunction: "", pageBackground: template.pageBackground, theme: template.theme, layoutSections: resolveTemplateSections(template.layoutSections, savedSections, frameResolution.makeId) as typeof c.layoutSections }));
  }

  /**
   * Save as Template: open the name dialog. Nothing is created until the
   * dialog's Save — it used to name the template "<page> Template" silently.
   */
  function openTemplateNameDialog() {
    if (!draft.name.trim()) { setError("Page title is required before making a template."); return; }
    setError(null);
    setTemplateNameDialog(defaultTemplateNameForPage(draft.name));
  }

  // Stable identity: the dialog's Escape listener re-binds when this changes.
  const closeTemplateNameDialog = useCallback(() => setTemplateNameDialog(null), []);

  async function makeTemplateFromPage(name: string) {
    const templateName = cleanTemplateName(name);
    if (!templateName) { setError("Template name is required."); return; }

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const response = await builderAdminFetch("/api/admin/page-templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: templateName,
          pageBackground: draft.pageBackground,
          theme: draft.theme,
          // Frame sections are stored as REFERENCES, not copies. A template
          // that embedded the Contact Strip kept serving whatever that strip
          // looked like on the day the template was made — two sources of
          // truth for one header, with nothing to show they had diverged.
          layoutSections: toTemplateReferences(draft.layoutSections)
        })
      });
      const data = await readAdminJson<{ pageTemplate?: BuilderTemplateRecord; error?: string }>(response, "Failed to create template from page.");

      if (!data.pageTemplate) {
        throw new Error(data.error ?? "Failed to create template from page.");
      }

      setTemplateNameDialog(null);
      await loadPageTemplates();
      announcePageTemplatesChanged();
      setSelectedTemplateId(data.pageTemplate.id);
      setBuilderMode("templates");
      setMessage(`Created template "${data.pageTemplate.name}" from this page.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create template from page.");
    } finally {
      setIsSaving(false);
    }
  }

  // --- Gallery / palette ---

  function openGallery(sectionId: string, moduleId: string) {
    setGalleryTarget({ kind: "module", sectionId, moduleId });
    setIsGalleryOpen(true);
  }

  function openRichTextGallery(sectionId: string, moduleId: string, anchor?: BuilderModalAnchor) {
    setGalleryAnchor(anchor ?? null);
    setGalleryTarget({ kind: "rich-text", sectionId, moduleId });
    setIsGalleryOpen(true);
  }

  function openButtonBackgroundGallery(sectionId: string, moduleId: string) {
    setGalleryTarget({ kind: "button-background", sectionId, moduleId });
    setIsGalleryOpen(true);
  }

  function openSocialIconGallery(sectionId: string, moduleId: string, itemId: string) {
    setGalleryTarget({ kind: "social-icon", sectionId, moduleId, itemId });
    setIsGalleryOpen(true);
  }

  function openSectionBackgroundGallery(sectionId: string) {
    setGalleryTarget({ kind: "section-background", sectionId });
    setIsGalleryOpen(true);
  }

  function openModulePalette(sectionId: string, column: string, anchor?: ModulePaletteAnchor) {
    setModulePaletteTarget({ sectionId, column });
    setModulePaletteAnchor(anchor ?? null);
    setActiveModuleGroup(null);
    setIsModulePaletteOpen(true);
  }

  function closeGallery() {
    setIsGalleryOpen(false);
    setGalleryTarget(null);
    setGalleryAnchor(null);
  }
  function closeModulePalette() {
    setIsModulePaletteOpen(false);
    setModulePaletteTarget(null);
    setModulePaletteAnchor(null);
    setActiveModuleGroup(null);
  }

  function selectGalleryImage(imagePath: string) {
    if (!galleryTarget) return;
    if (galleryTarget.kind === "rich-text") {
      updateModule(galleryTarget.sectionId, galleryTarget.moduleId, (module) => ({
        ...module,
        text: appendRichTextImageToHtml(module.text, normalizeBuilderAssetUrl(imagePath))
      }));
      closeGallery();
      return;
    }
    if (galleryTarget.kind === "module") {
      updateModule(galleryTarget.sectionId, galleryTarget.moduleId, (c) => ({
        ...c, settings: { ...c.settings, url: normalizeBuilderAssetUrl(imagePath) }
      }));
    } else if (galleryTarget.kind === "button-background") {
      updateModule(galleryTarget.sectionId, galleryTarget.moduleId, (c) => ({
        ...c,
        settings: {
          ...c.settings,
          buttonBackgroundMode: "image",
          buttonBackgroundImageUrl: normalizeBuilderAssetUrl(imagePath)
        }
      }));
    } else if (galleryTarget.kind === "social-icon") {
      updateModule(galleryTarget.sectionId, galleryTarget.moduleId, (current) => {
        let items: Array<Record<string, unknown>> = [];

        try {
          const parsed = JSON.parse(current.settings.socialItems || "[]");
          items = Array.isArray(parsed) ? parsed : [];
        } catch {
          items = [];
        }

        return {
          ...current,
          settings: {
            ...current.settings,
            socialItems: JSON.stringify(
              items.map((item, index) => {
                const id = String(item.id || `social-${index + 1}`);
                return id === galleryTarget.itemId
                  ? { ...item, id, iconUrl: normalizeBuilderAssetUrl(imagePath) }
                  : { ...item, id };
              })
            )
          }
        };
      });
    } else {
      updateSection(galleryTarget.sectionId, (c) => ({
        ...c, background: { ...c.background, mode: "image", imageUrl: normalizeBuilderAssetUrl(imagePath) }
      }));
    }
    closeGallery();
  }

  // --- Media upload ---

  async function uploadMedia(onSuccess: (media: AdminMediaItem) => void, file: File | null) {
    if (!file) return;
    setIsUploadingMedia(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await builderAdminFetch("/api/admin/media", { method: "POST", body: formData });
      const data = await readAdminJson<{ media?: AdminMediaItem; error?: string }>(response, "Failed to upload media.");
      if (!data.media) throw new Error(data.error ?? "Failed to upload media.");
      const uploaded = data.media;
      setGalleryMedia((c) => [...c.filter((i) => i.path !== uploaded.path), uploaded].sort((a, b) => a.name.localeCompare(b.name)));
      onSuccess(uploaded);
      setMessage(`Uploaded ${uploaded.name} to gallery.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to upload media.");
    } finally {
      setIsUploadingMedia(false);
    }
  }

  async function uploadRichTextGalleryImage(file: File): Promise<string | null> {
    if (!file) {
      return null;
    }

    setIsUploadingMedia(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await builderAdminFetch("/api/admin/media", { method: "POST", body: formData });
      const data = await readAdminJson<{ media?: AdminMediaItem; error?: string }>(response, "Failed to upload media.");
      if (!data.media) {
        throw new Error(data.error ?? "Failed to upload media.");
      }

      const uploaded = data.media;
      setGalleryMedia((current) =>
        [...current.filter((item) => item.path !== uploaded.path), uploaded].sort((a, b) =>
          a.name.localeCompare(b.name)
        )
      );
      setMessage(`Uploaded ${uploaded.name} to gallery.`);
      return normalizeBuilderAssetUrl(uploaded.path);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Failed to upload media.");
      return null;
    } finally {
      setIsUploadingMedia(false);
    }
  }

  function uploadMediaForModule(sectionId: string, moduleId: string, file: File | null) {
    void uploadMedia((m) => {
      updateModule(sectionId, moduleId, (c) => ({ ...c, settings: { ...c.settings, url: normalizeBuilderAssetUrl(m.path) } }));
    }, file);
  }

  function uploadButtonBackgroundMedia(sectionId: string, moduleId: string, file: File | null) {
    void uploadMedia((m) => {
      updateModule(sectionId, moduleId, (c) => ({
        ...c,
        settings: {
          ...c.settings,
          buttonBackgroundMode: "image",
          buttonBackgroundImageUrl: normalizeBuilderAssetUrl(m.path)
        }
      }));
    }, file);
  }

  /**
   * Upload straight into ONE cell's background.
   *
   * Cell-scoped on purpose: the row's handler writes the row's own fill, so
   * lending it to the cell panel would repaint the whole row when the operator
   * asked for a single column. And it routes through
   * `applyUploadedBackgroundMedia` rather than hard-coding `mode: "image"` the
   * way the older upload handlers do — one `onUploadImage` callback serves both
   * the "Upload Background" and "Upload Video" buttons, so forcing image here
   * would convert the cell the operator just set to Video straight back into an
   * image background and throw the clip away. That is filed against the ROW as
   * 86bbwe98a and is deliberately not fixed here; the helper is shared so that
   * ticket can adopt it in one line.
   */
  function uploadMediaForCellBackground(sectionId: string, column: string, file: File | null, target?: BackgroundUploadTarget) {
    void uploadMedia((m) => {
      updateCellBackground(sectionId, column, (current) => applyUploadedBackgroundMedia(current, m, target));
    }, file);
  }

  /**
   * The row's twin of the cell handler above, through the same helper (task
   * 86bbwe98a). It hard-coded `mode: "image"` until 2026-09-14, so Upload
   * Video in Row Background switched the row to Image and put the clip in the
   * image url. `target` is "poster" from Upload Poster.
   */
  function uploadMediaForSectionBackground(sectionId: string, file: File | null, target?: BackgroundUploadTarget) {
    void uploadMedia((m) => {
      updateSection(sectionId, (c) => ({ ...c, background: applyUploadedBackgroundMedia(c.background, m, target) }));
    }, file);
  }

  // --- CRUD ---

  async function saveTemplate() {
    // The built-in template has no database row, so the store refuses it
    // ("id is required"). Say why instead of passing that through.
    if (!isSavableTemplateId(draft.id)) {
      setError(BUILT_IN_TEMPLATE_NAME_NOTE);
      return;
    }

    const resolvedName =
      draft.name.trim() ||
      (draft.templateKind === "email" ? getDefaultEmailTemplateName(draft.emailFunction) : "");

    if (!resolvedName) {
      setError("Template name is required.");
      return;
    }

    if (draft.templateKind === "email" && !draft.emailFunction) {
      setError("Select a Function for email templates.");
      return;
    }

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const response = await builderAdminFetch(draft.id ? `/api/admin/page-templates/${draft.id}` : "/api/admin/page-templates", {
        method: draft.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: resolvedName,
          templateKind: draft.templateKind,
          emailFunction: draft.emailFunction,
          pageBackground: draft.pageBackground,
          theme: draft.theme,
          layoutSections: draft.layoutSections
        })
      });
      const data = await readAdminJson<{ pageTemplate?: BuilderTemplateRecord; error?: string }>(response, "Failed to save template.");
      setMessage(draft.id ? "Page template updated." : "Page template created.");
      if (data.pageTemplate?.id) {
        setSelectedTemplateId(data.pageTemplate.id);
      }
      await loadPageTemplates();
      announcePageTemplatesChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save template.");
    } finally {
      setIsSaving(false);
    }
  }

  /**
   * @param options.overwriteFrom  The live updatedAt returned by a previous
   *   409. Passing it re-runs the save against THAT version -- so "overwrite
   *   anyway" still collides if a third save landed in the meantime, instead
   *   of switching the guard off and reopening the hole it exists to close.
   */
  async function savePage(options: { overwriteFrom?: string } = {}) {
    if (!draft.name.trim()) { setError("Page title is required."); return; }
    // An empty slug is the root/home page (the DB unique index excludes empty
    // slugs). Allow saving an existing root page without a slug; only require
    // one when creating a new page so we don't silently mint duplicate roots.
    if (!selectedPageId && !pageSlug.trim()) { setError("Page slug is required."); return; }
    setIsSaving(true); setError(null); setMessage(null); setSaveConflict(null);
    try {
      const response = await builderAdminFetch(selectedPageId ? `/api/admin/pages/${selectedPageId}` : "/api/admin/pages", {
        method: selectedPageId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: draft.name,
          slug: pageSlug,
          // Only an existing page can be stale; a create has nothing to collide
          // with. Blank means "no opinion" and the server lets the save through.
          ...(selectedPageId
            ? { expectedUpdatedAt: options.overwriteFrom ?? loadedUpdatedAtRef.current }
            : {}),
          // Omitted, not nulled, when untouched: the store only writes fields
          // the body actually carries, so leaving them out preserves whatever
          // the row already holds instead of clobbering it with a blank select.
          ...(!selectedPageId || pageTemplateDirtyRef.current ? { pageTemplateId } : {}),
          ...(!selectedPageId || pageThemeDirtyRef.current ? { themeId: pageThemeId || null } : {}),
          ...pageVisibilityToFlags(pageVisibility),
          searchPriority: pageSearchPriority,
          // Always named, so turning it OFF is a write too: `{}` clears it.
          pageOptions: pageBackToTop ? { backToTop: true } : {},
          pageBackground: draft.pageBackground,
          theme: draft.theme,
          layoutSections: draft.layoutSections
        })
      });
      // Intercepted before readAdminJson, which turns any non-ok response into
      // a thrown Error and would flatten this into an ordinary red banner.
      // Nothing was written; the operator still holds every edit they made.
      if (response.status === 409) {
        const body = (await response.json().catch(() => ({}))) as {
          conflict?: { updatedAt?: string; savedByName?: string };
        };
        setSaveConflict({
          liveUpdatedAt: body.conflict?.updatedAt ?? "",
          savedByName: body.conflict?.savedByName ?? "",
        });
        return;
      }

      const data = await readAdminJson<{ page?: BuilderPageRecord; error?: string }>(response, "Failed to save page.");
      if (data.page) {
        pageThemeDirtyRef.current = false;
        pageTemplateDirtyRef.current = false;
        setPageThemeId(data.page.themeId ?? "");
        // Read the template back off the SAVED page, the same way the theme
        // is. Without this the panel keeps showing what was typed, so a value
        // the server dropped still reads as set until a reload -- which is how
        // the create path lost pageTemplateId for as long as it did.
        setPageTemplateId(data.page.pageTemplateId ?? "");
        // And the Back to top switch (SC-864): Page Details shows what the
        // server KEPT, so a dropped write reads as off at once, not after a reload.
        setPageBackToTop(data.page.pageOptions?.backToTop === true);
        // Move our idea of "the version I am editing" forward, or the next save
        // in this session collides with the one we just made.
        loadedUpdatedAtRef.current = data.page.updatedAt ?? "";
      }
      setMessage(selectedPageId ? "Page updated." : "Page created.");
      setPublishRefreshKey((current) => current + 1);
      setPublishFocusKey((current) => current + 1);
      await loadPages();
      if (data.page?.id) setSelectedPageId(data.page.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save page.");
    } finally { setIsSaving(false); }
  }

  /**
   * Put every page a shared-section push rewrote back the way it was.
   *
   * Each page banks its CURRENT state first (the restore runs through the
   * ordinary revert path), so this is itself undoable from each page's history.
   */
  async function undoPropagation() {
    if (!propagationUndo) return;
    const { runId, name } = propagationUndo;

    setIsUndoingPropagation(true);
    setError(null);
    try {
      // The confirm, the undo request, and the outcome sentences are shared
      // with Page History's durable entry point (lib/builder-client/
      // propagation-undo.ts) — one copy of the doctrine strings, and a
      // confirm built from what still HAS restore points rather than from
      // the count we remember.
      const scope = await fetchPropagationRunScope(runId);
      if (scope.undone) {
        setMessage(ALREADY_UNDONE_MESSAGE);
        setPropagationUndo(null);
        return;
      }
      if (!scope.pages.length) {
        setError("That update has no restore points left to undo.");
        setPropagationUndo(null);
        return;
      }
      if (!window.confirm(confirmUndoMessage(scope, name))) return;

      const outcome = await performPropagationUndo(runId);
      const summary = describeUndoOutcome(outcome);
      if (summary.kind === "partial") setError(summary.text);
      else setMessage(summary.text);
      setPropagationUndo(null);
      await loadPages();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not undo that update.");
    } finally {
      setIsUndoingPropagation(false);
    }
  }

  /**
   * The explicit opt-in: overwrite the pages the last push skipped for
   * having local changes. Re-reads the section's already-saved content
   * server-side rather than resending it — nothing here re-saves the master,
   * it only re-runs the push with the drift check turned off.
   */
  async function forceOverwriteDrifted() {
    if (!driftedSkip) return;
    const { savedSectionId, name, pageLabels, pageIds } = driftedSkip;
    const confirmed = window.confirm(
      `Overwrite the local changes on ${pageLabels.length === 1 ? "this page" : `these ${pageLabels.length} pages`}?\n\n` +
        pageLabels.map((label) => `  • ${label}`).join("\n") +
        "\n\nEach page's current version is saved to its own history first, so this can itself be undone."
    );
    if (!confirmed) return;

    setIsForcingDrifted(true);
    setError(null);
    try {
      // Only the pages the push skipped — the route refuses a bodiless call,
      // because without ids a force run rewrote every follower (46 writes to
      // overwrite 2) and inflated the undo run to match.
      const response = await builderAdminFetch(`/api/admin/saved-sections/${savedSectionId}/force-propagate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pageIds }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not overwrite those pages.");

      // The tally rides `meta.propagation` (same as the save route); the first
      // version read a flat key that was never there and reported 0 forever.
      const tally = readPropagationTally(body);
      const updated = Number(tally?.updated ?? 0) || 0;
      const failed = Number(tally?.failed ?? 0) || 0;
      setMessage(
        `Overwrote ${updated} ${updated === 1 ? "page" : "pages"} with "${name}".` +
          (failed ? ` ${failed} could not be written — reload and try again.` : "")
      );
      const runId = String(tally?.runId ?? "");
      if (runId && updated) setPropagationUndo({ runId, pages: updated, name });
      setDriftedSkip(null);
      await loadPages();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not overwrite those pages.");
    } finally {
      setIsForcingDrifted(false);
    }
  }

  /** Throw away the local draft and pull down whatever is live now. */
  function reloadPageFromServer() {
    setSaveConflict(null);
    setError(null);
    setMessage(null);
    // Clearing the hydration key is what makes the effect re-seed the canvas;
    // without it loadPages refreshes the list and leaves the stale draft in
    // place, which is the version we are trying to get rid of.
    hydratedPageSelectionRef.current = "";
    void loadPages();
  }

  async function bulkCreatePages(
    templateId: string,
    items: Array<{ name: string; slug: string }>,
    themeId?: string,
  ): Promise<BulkCreateResult[]> {
    const template = pageLayoutTemplates.find((t) => t.id === templateId) ?? null;
    const selectedTheme = themeId ? builderThemes.find((t) => t.id === themeId) : null;
    const effectiveTheme = selectedTheme?.typography
      ? { ...(template?.theme ?? createDefaultTheme()), typography: selectedTheme.typography }
      : (template?.theme ?? createDefaultTheme());
    // Take the CURRENT header/menu/footer, not the copy frozen into the
    // template — same resolution the single-page path already does.
    const templateSections = resolveTemplateSections(
      template?.layoutSections ?? [],
      savedSections,
      () => crypto.randomUUID()
    );
    const results = await Promise.all(
      items.map(async (item): Promise<BulkCreateResult> => {
        try {
          const response = await builderAdminFetch("/api/admin/pages", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            // The field list is built by a named function, not inline here:
            // this path posts to the SINGLE create route, and the template it
            // was sending went into the legacy column only, so every page a
            // batch made read "No template" (#635).
            body: JSON.stringify(buildBulkCreatePageBody({
              name: item.name,
              slug: item.slug,
              templateId,
              themeId,
              pageBackground: template?.pageBackground ?? createDefaultBackgroundSettings(),
              theme: effectiveTheme,
              layoutSections: templateSections
            }))
          });
          const data = await readAdminJson<{ page?: BuilderPageRecord; error?: string }>(response, "Failed to create page.");
          return { name: item.name, slug: item.slug, page: data.page };
        } catch (e) {
          return { name: item.name, slug: item.slug, error: e instanceof Error ? e.message : "Failed to create page." };
        }
      })
    );
    await loadPages();
    return results;
  }

  async function bulkCreateWithModel(
    templateId: string,
    items: Array<{ name: string; slug: string }>,
    contentModelId: string,
    runId: string,
    themeId?: string,
  ): Promise<BulkCreateResult[]> {
    const response = await builderAdminFetch("/api/admin/pages/bulk-create-with-model", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ templateId, items, contentModelId, runId, themeId: themeId || undefined }),
    });
    const data = await readAdminJson<{ results?: BulkCreateResult[]; error?: string }>(response, "Failed to bulk create pages with content model.");
    const results: BulkCreateResult[] = (data.results ?? []).map((r: BulkCreateResult) => ({
      name: r.name,
      slug: r.slug,
      page: r.page,
      error: r.error,
    }));
    await loadPages();
    return results;
  }

  async function previewExtraction(
    contentModelId: string,
    runId: string,
    items: Array<{ name: string; slug: string }>,
  ): Promise<ExtractionPreviewItem[]> {
    const response = await builderAdminFetch(
      `/api/admin/acquire-runs/${runId}/extraction-preview`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contentModelId, items }) },
    );
    const data = await readAdminJson<{ preview?: ExtractionPreviewItem[]; error?: string }>(response, "Failed to preview extraction.");
    return data.preview ?? [];
  }

  async function deleteTemplateById(templateId: string, templateName: string) {
    if (!templateId) { setDraft(createDraftFromTemplate(null)); return; }
    if (!window.confirm(`Delete template "${templateName}"? This cannot be undone.`)) return;
    setError(null); setMessage(null);
    try {
      const response = await builderAdminFetch(`/api/admin/page-templates/${templateId}`, { method: "DELETE" });
      await readAdminJson<{ error?: string }>(response, "Failed to delete template.");
      setMessage("Page template deleted.");
      if (selectedTemplateId === templateId) { setSelectedTemplateId(""); setDraft(createDraftFromTemplate(null)); }
      await loadPageTemplates();
      announcePageTemplatesChanged();
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to delete template."); }
  }

  async function populateFromAcquire() {
    if (!window.confirm("Populate Builder pages with content from the latest web crawl?\n\nThis adds a Paragraph section to each page whose name exactly matches a crawled page title. Existing sections are not changed.")) return;
    setError(null); setMessage(null); setIsSaving(true);
    try {
      const response = await builderAdminFetch("/api/admin/pages/populate-from-acquire", { method: "POST" });
      const data = await readAdminJson<{ populated?: Array<{name: string; slug: string; chars: number}>; skipped?: Array<{name: string; reason: string}>; sourceUrl?: string; error?: string }>(response, "Failed to populate pages.");
      const n = data.populated?.length ?? 0;
      const s = (data.skipped ?? []).filter((x) => x.reason === "no_match").length;
      setMessage(`Populated ${n} page${n !== 1 ? "s" : ""} from ${data.sourceUrl ?? "crawl"}. ${s} page${s !== 1 ? "s" : ""} had no matching crawled content.`);
      await loadPages();
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to populate pages."); }
    finally { setIsSaving(false); }
  }

  /**
   * Ask before deleting, naming every button, menu item and form that would be
   * left pointing at a deleted page (task 86bcxn69z). Nothing linking → the
   * same `window.confirm` as always. One function for both Pages screens:
   * components/builder/confirm-page-delete.tsx.
   */
  function confirmPageDelete(pageIds: string[], question: string): Promise<boolean> {
    return askBeforePageDelete(pageIds, question, (id) => pages.find((page) => page.id === id)?.name || "");
  }

  async function deletePageById(pageId: string, pageName: string) {
    if (!pageId) { startNewPage(); return; }
    if (!(await confirmPageDelete([pageId], `Delete page "${pageName}"? This cannot be undone.`))) return;
    setError(null); setMessage(null);
    try {
      const response = await builderAdminFetch(`/api/admin/pages/${pageId}`, { method: "DELETE" });
      await readAdminJson<{ error?: string }>(response, "Failed to delete page.");
      setMessage("Page deleted.");
      if (selectedPageId === pageId) startNewPage();
      await loadPages();
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to delete page."); }
  }

  async function deletePagesByIds(pageIds: string[]) {
    if (pageIds.length === 0) return;
    const n = pageIds.length;
    if (!(await confirmPageDelete(pageIds, `Delete ${n} page${n !== 1 ? "s" : ""}? This cannot be undone.`))) return;
    setError(null); setMessage(null); setIsSaving(true);
    let failed = 0;
    for (const id of pageIds) {
      try {
        const response = await builderAdminFetch(`/api/admin/pages/${id}`, { method: "DELETE" });
        await readAdminJson<{ error?: string }>(response, "Failed to delete page.");
        if (selectedPageId === id) startNewPage();
      } catch { failed++; }
    }
    setIsSaving(false);
    if (failed > 0) setError(`${failed} page${failed !== 1 ? "s" : ""} could not be deleted.`);
    else setMessage(`${n} page${n !== 1 ? "s" : ""} deleted.`);
    await loadPages();
  }

  /**
   * The ready-made Page Not Found page (SC-932): a draft at `page-not-found`,
   * through the same create route every other page uses, in the project's
   * default theme. Returns the new page's id so the list can open it.
   */
  async function createNotFoundPage(): Promise<string | null> {
    setIsSaving(true);
    setError(null);
    setMessage(null);
    try {
      const page = await requestNotFoundPage(pages, builderThemes[0] ?? null);
      hydratedPageSelectionRef.current = "";
      setSelectedPageId(page.id);
      setMessage('Created the draft page "Page Not Found". Set it to Public and publish it to put it live.');
      setPublishRefreshKey((current) => current + 1);
      await loadPages();
      return page.id;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create the Page Not Found page.");
      return null;
    } finally {
      setIsSaving(false);
    }
  }

  async function clonePageById(pageId: string) {
    const source = pages.find((page) => page.id === pageId);

    if (!source) {
      setError("Page not found.");
      return;
    }

    const payload = buildClonedPageCreatePayload(source, pages);

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const response = await builderAdminFetch("/api/admin/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await readAdminJson<{ page?: BuilderPageRecord; error?: string }>(response, "Failed to clone page.");

      if (!data.page?.id) {
        throw new Error(data.error ?? "Failed to clone page.");
      }

      hydratedPageSelectionRef.current = "";
      setSelectedPageId(data.page.id);
      setMessage(`Cloned page "${payload.name}".`);
      await loadPages();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to clone page.");
    } finally {
      setIsSaving(false);
    }
  }

  // --- Preview ---

  function buildPreviewStoragePayload(
    payload: {
      name: string;
      pageBackground: typeof draft.pageBackground;
      theme: typeof draft.theme;
      layoutSections: typeof draft.layoutSections;
    },
    options: { themeId?: string; themePaletteSource?: BuilderThemeSummary | null } = {}
  ) {
    const themeId = options.themeId || pageThemeId || undefined;
    const paletteSource = options.themePaletteSource ?? linkedTheme ?? activeTheme;
    return {
      name: payload.name,
      pageBackground: payload.pageBackground,
      theme: payload.theme,
      layoutSections: payload.layoutSections,
      themeId,
      themePalette: builderThemeToCrmPalette(paletteSource),
      themeStyles: buildBuilderThemeStyles(paletteSource),
      themeShellBackground: paletteSource,
      // So a link stored by reference previews at the page's current address.
      pageAddresses: buildPageAddressMap(pages),
      // The preview shows the Back to top button only for the page being
      // edited, never for a template preview (SC-864).
      ...(builderMode === "pages" && pageBackToTop ? { pageOptions: { backToTop: true } } : {}),
    };
  }

  function openPreviewPage() {
    window.localStorage.setItem(
      BUILDER_PREVIEW_STORAGE_KEY,
      JSON.stringify(buildPreviewStoragePayload(draft))
    );
    window.localStorage.setItem(
      BUILDER_PREVIEW_DEVICE_STORAGE_KEY,
      isEmailTemplateDraft ? "email" : "desktop"
    );
    window.open(`${window.location.origin}/builder-preview.html`, "_blank");
  }

  /**
   * Page Details' Preview menu (86bc3yyn0). The draft travels exactly as
   * before — through localStorage, saving nothing. Desktop opens a tab; Phone
   * and Tablet open a pop-up whose iframe is the device's real width.
   */
  function writeDraftPreview(device: "desktop" | "tablet" | "mobile") {
    window.localStorage.setItem(
      BUILDER_PREVIEW_STORAGE_KEY,
      JSON.stringify(buildPreviewStoragePayload(draft))
    );
    window.localStorage.setItem(BUILDER_PREVIEW_DEVICE_STORAGE_KEY, device);
  }

  function previewDraftOn(device: BuilderEditorStyleDevice) {
    if (device === "desktop") {
      writeDraftPreview("desktop");
      window.open(`${window.location.origin}/builder-preview.html`, "_blank");
      return;
    }
    // The iframe ignores the device key (embed mode is always full width), so
    // desktop here only matters to a tab opened later without choosing.
    writeDraftPreview("desktop");
    setPreviewModalDevice(device);
  }

  function openPreviewModalInNewTab() {
    if (!previewModalDevice) return;
    // The preview page calls a phone "mobile".
    writeDraftPreview(previewModalDevice === "phone" ? "mobile" : "tablet");
    window.open(`${window.location.origin}/builder-preview.html`, "_blank");
  }

  function openTemplatePreview(template: BuilderTemplateRecord) {
    window.localStorage.setItem(
      BUILDER_PREVIEW_STORAGE_KEY,
      JSON.stringify(buildPreviewStoragePayload(template))
    );
    window.localStorage.setItem(
      BUILDER_PREVIEW_DEVICE_STORAGE_KEY,
      template.templateKind === "email" ? "email" : "desktop"
    );
    window.open(`${window.location.origin}/builder-preview.html`, "_blank");
  }

  function openPagePreview(slug: string) {
    // StarCaster has no public page-render route yet; show the stored preview.
    const page = pages.find((entry) => entry.slug === slug) ?? pages.find((entry) => String(entry.id) === slug);
    if (!page) return;
    const pageTheme = page.themeId
      ? builderThemes.find((theme) => theme.id === page.themeId) ?? null
      : null;
    window.localStorage.setItem(
      BUILDER_PREVIEW_STORAGE_KEY,
      JSON.stringify(
        buildPreviewStoragePayload(page, {
          themeId: page.themeId,
          themePaletteSource: pageTheme,
        })
      )
    );
    window.localStorage.setItem(BUILDER_PREVIEW_DEVICE_STORAGE_KEY, "desktop");
    window.open(`${window.location.origin}/builder-preview.html`, "_blank");
  }

  // --- Drag & drop ---

  function handleLayoutDragStart(layout: BuilderTemplateLayout, event: DragEvent<HTMLButtonElement>) {
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData("text/plain", layout);
    // Deferred: mutating the DOM during dragstart makes Chrome cancel the drag,
    // and this state change renders the gap drop zones into the workspace.
    window.setTimeout(() => setDraggingLayout(true), 0);
  }

  function handleLayoutDragEnd() {
    setDraggingLayout(false);
    setDragOverSectionGap(null);
    setDragOverWorkspace(false);
  }

  function handleWorkspaceDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const layout = event.dataTransfer.getData("text/plain") as BuilderTemplateLayout;
    if (layout) addSection(layout);
    handleLayoutDragEnd();
  }

  function handleSectionGapDrop(index: number, event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    const layout = event.dataTransfer.getData("text/plain") as BuilderTemplateLayout;
    if (layout) addSection(layout, index);
    handleLayoutDragEnd();
  }

  function renderSectionGapDropZone(index: number) {
    if (!draggingLayout) return null;
    return (
      <div
        className={`builder-section-gap-drop${dragOverSectionGap === index ? " is-over" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOverSectionGap(index);
        }}
        onDragLeave={() => setDragOverSectionGap((current) => (current === index ? null : current))}
        onDrop={(event) => handleSectionGapDrop(index, event)}
      >
        <span>Drop row here</span>
      </div>
    );
  }

  function renderLayoutTile(layout: { value: BuilderTemplateLayout; label: string }) {
    const columns = getLayoutColumns(layout.value);
    const gridTemplateColumns = getLayoutGridTemplate(layout.value);
    return (
      <button className="builder-layout-tile" draggable key={layout.value} onClick={() => addSection(layout.value)} onDragStart={(event) => handleLayoutDragStart(layout.value, event)} onDragEnd={handleLayoutDragEnd} type="button">
        <span className={`builder-layout-icon builder-layout-icon-${columns.length}`} style={{ gridTemplateColumns }}>
          {columns.map((column) => (<span className="builder-layout-bar" key={column} />))}
        </span>
        <span className="builder-layout-label">{layout.label}</span>
      </button>
    );
  }

  const handleModuleEditorFocusChange = useCallback(
    (focus: BuilderModuleEditorFocus | null, syncOnly = false) => {
      repositorySaveRef.current = focus;

      if (!syncOnly) {
        setRepositorySaveFocus(focus);
      }
    },
    []
  );

  const handleRepositoryEditingActiveChange = useCallback((active: boolean) => {
    setRepositorySaveActive(active);

    if (!active) {
      repositorySaveRef.current = null;
      setRepositorySaveFocus(null);
    }
  }, []);

  const floatingSaveActions: BuilderFloatingSaveAction[] = (() => {
    if (builderMode === "pages" && (pageEditorFocused || Boolean(selectedPageId))) {
      return [
        {
          label: "Save Page",
          savingLabel: "Saving...",
          onSave: () => void savePage()
        }
      ];
    }

    if (builderMode === "templates" && (templateEditorFocused || Boolean(selectedTemplateId))) {
      return [
        {
          label: "Save Template",
          savingLabel: "Saving...",
          onSave: () => void saveTemplate()
        }
      ];
    }

    if (builderMode === "modules" && repositorySaveActive) {
      const activeFocus = repositorySaveRef.current ?? repositorySaveFocus;

      if (activeFocus?.kind === "section") {
        return [
          {
            label: "Save Section",
            savingLabel: "Saving...",
            onSave: () => {
              const focus = repositorySaveRef.current;

              if (!focus || focus.kind !== "section") {
                return;
              }

              void saveSavedSection(focus.sectionId, focus.name, focus.section, focus.isPrivate ?? false);
            }
          }
        ];
      }

      return [
        {
          label: "Save Module",
          savingLabel: "Saving...",
          onSave: () => {
            const focus = repositorySaveRef.current;

            if (!focus) {
              return;
            }

            if (focus.kind === "created") {
              void saveCreatedModule(focus.source, focus.module);
              return;
            }

            if (focus.kind === "saved") {
              void saveSavedModule(focus.cellModuleId, focus.name, focus.moduleClass, focus.modules, focus.isPrivate ?? false);
            }
          }
        }
      ];
    }

    return [];
  })();

  // --- Render ---

  // The page being edited, for the panels that need its sections (task
  // SC-852): Anchor name's "already taken" and the menu link picker's list.
  const pageSectionsForPanels = useMemo(
    () => (builderMode === "pages" ? { pageId: selectedPageId, sections: draft.layoutSections } : null),
    [builderMode, selectedPageId, draft.layoutSections]
  );

  return (
    <BuilderPageSectionsContext.Provider value={pageSectionsForPanels}>
    <section
      className={`admin-section builder-editor-section${builderMode === "modules" ? " builder-editor-section-modules" : ""}`}
    >
      <div className="builder-editor-layout">
        <div className="builder-editor-layout-main">
      <div className="admin-toolbar">
        <div className="page-heading-title">
          {trail ? <nav className="page-trail" aria-label="Where you are"><span>{trail}</span></nav> : null}
          <h1 className="admin-section-heading">{title}</h1>
        </div>
        <div className="admin-actions builder-header-actions">
          {headerActions}
        </div>
      </div>
      {/* Templates / Modules / Pages switch the VIEW, so they are tabs, not
          buttons beside the screen's actions (UI rule C9, task 86bcyrqbb —
          they used to be the app's own Save and Cancel styles). */}
      <div className="tab-bar builder-mode-tabs" role="tablist" aria-label="Builder workspace views">
        {([["templates", "Templates"], ["modules", "Modules"], ["pages", "Pages"]] as const).map(([mode, label]) => (
          <button
            aria-selected={builderMode === mode}
            className="tab-btn"
            key={mode}
            onClick={() => setBuilderMode(mode)}
            role="tab"
            type="button"
          >
            {label}
          </button>
        ))}
      </div>

      {message ? <div className="notice success admin-notice">{message}</div> : null}
      {error ? <div className="notice error admin-notice">{error}</div> : null}

      {propagationUndo ? (
        <div className="notice admin-notice builder-propagation-undo">
          <span>
            That save rewrote <strong>{propagationUndo.pages}</strong>{" "}
            {propagationUndo.pages === 1 ? "page" : "pages"}. Not what you wanted?
          </span>
          <button
            className="secondary-button"
            disabled={isUndoingPropagation}
            onClick={() => void undoPropagation()}
            type="button"
          >
            {isUndoingPropagation ? "Undoing..." : "Undo This Update"}
          </button>
        </div>
      ) : null}

      {driftedSkip ? (
        <div className="notice admin-notice builder-propagation-drift-skip">
          <span>
            <strong>{driftedSkip.pageLabels.length}</strong>{" "}
            {driftedSkip.pageLabels.length === 1 ? "page has" : "pages have"} local changes and{" "}
            {driftedSkip.pageLabels.length === 1 ? "was" : "were"} skipped. Overwrite anyway?
          </span>
          <button
            className="secondary-button"
            disabled={isForcingDrifted}
            onClick={() => void forceOverwriteDrifted()}
            type="button"
          >
            {isForcingDrifted ? "Overwriting..." : "Overwrite anyway"}
          </button>
        </div>
      ) : null}

      {sectionSaveConflict ? (
        <BuilderSaveConflictModal
          subject="section"
          age={describeConflictAge(sectionSaveConflict.liveUpdatedAt)}
          isSaving={isSaving}
          onKeepEditing={() => setSectionSaveConflict(null)}
          onOverwrite={() => {
            const pending = sectionSaveConflict;
            setSectionSaveConflict(null);
            void pending.retry(pending.liveUpdatedAt);
          }}
          onReload={() => { setSectionSaveConflict(null); void loadSavedSections(); }}
          savedByName=""
        />
      ) : null}

      {saveConflict ? (
        <BuilderSaveConflictModal
          age={describeConflictAge(saveConflict.liveUpdatedAt)}
          isSaving={isSaving}
          onKeepEditing={() => setSaveConflict(null)}
          onOverwrite={() => void savePage({ overwriteFrom: saveConflict.liveUpdatedAt })}
          onReload={reloadPageFromServer}
          savedByName={saveConflict.savedByName}
        />
      ) : null}

      {sharedBlockSavePrompt ? (
        <BuilderSharedBlockSaveModal
          blockKind={sharedBlockSavePrompt.blockKind}
          name={sharedBlockSavePrompt.name}
          impact={sharedBlockSavePrompt.impact}
          renameNotice={sharedBlockSavePrompt.renameNotice}
          isSaving={isSaving}
          onChoose={(choice) => answerSharedBlockSave(choice)}
          onCancel={() => answerSharedBlockSave(null)}
        />
      ) : null}

      {sectionSaveChoiceMaster ? (
        <BuilderSectionSaveModal
          canonicalName={sectionSaveChoiceMaster.name}
          impact={describeCanonicalOverwrite(
            sectionSaveChoiceMaster.name,
            savedSectionUsage.get(sectionSaveChoiceMaster.id),
            sectionSaveDrift.pageLabels
          )}
          diff={sectionSaveDiff}
          renameNotice={sectionSaveRename}
          isSaving={isSaving}
          onCancel={() => setSectionSaveChoice(null)}
          onOverwrite={(options) =>
            void overwriteCanonicalFromSection(
              sectionSaveChoice!.sectionId,
              sectionSaveChoice!.savedSectionId,
              options.publish
            )
          }
          onSaveAsNew={() => {
            const { sectionId } = sectionSaveChoice!;
            setSectionSaveChoice(null);
            void saveSectionAsNew(sectionId);
          }}
        />
      ) : null}

      {builderMode === "pages" ? (
        <AdminLegacyRemindersImportPanel
          pageSlug={pageSlug}
          selectedPageId={selectedPageId}
          onPageImported={(page) => {
            setPages((current) => {
              const index = current.findIndex((entry) => entry.id === page.id);

              if (index < 0) {
                return [...current, page];
              }

              const next = [...current];
              next[index] = page;
              return next;
            });

            if (selectedPageId === page.id) {
              setDraft((current) => ({
                ...current,
                name: page.name,
                pageBackground: page.pageBackground,
                layoutSections: page.layoutSections
              }));
              setPageSlug(page.slug);
              setPageTemplateId(page.pageTemplateId ?? "");
            }

            setMessage("Legacy reminders imported into the home page layout. Review the Reminders module, then Save Page.");
            setError(null);
          }}
        />
      ) : null}

      {builderMode === "templates" ? (
        <BuilderTemplateList
          templates={pageTemplates}
          selectedTemplateId={selectedTemplateId}
          draftId={draft.id}
          draftName={draft.name}
          onSaveTemplate={() => void saveTemplate()}
          templateKind={draft.templateKind}
          emailFunction={draft.emailFunction}
          pageBackground={draft.pageBackground}
          theme={draft.theme}
          isSaving={isSaving}
          onSelectTemplate={setSelectedTemplateId}
          onPreviewTemplate={openTemplatePreview}
          onDeleteTemplate={(id, name) => void deleteTemplateById(id, name)}
          onSetDraftName={setDraftName}
          onSetTemplateKind={setTemplateKind}
          onSetEmailFunction={setEmailFunction}
          onUpdatePageBackground={updatePageBackground}
          onUpdateTheme={updateTheme}
          onPreviewDraft={openPreviewPage}
          onNewTemplate={startNewTemplate}
          onTemplateEditorFocus={setTemplateEditorFocused}
          themeBackgroundColor={activeTheme?.backgroundColor}
          themeColors={buildBuilderThemePaletteColors(activeTheme)}
          themePrimaryColor={activeTheme?.primaryColor}
        />
      ) : builderMode === "modules" ? (
        <BuilderModuleRepositoryList
          cellModules={cellModules}
          savedSectionUsage={savedSectionUsage}
          pages={pages}
          products={products}
          galleryMedia={galleryMedia}
          isUploadingMedia={isUploadingMedia}
          savedSections={savedSections}
          templates={pageTemplates}
          isSaving={isSaving}
          onDeleteCreatedModule={(source, name) => void deleteCreatedModule(source, name)}
          onDeleteSavedModule={(id, name) => void deleteSavedModule(id, name)}
          onDeleteSavedSection={(id, name) => void deleteSavedSection(id, name)}
          onImportedSavedSection={(record) =>
            setSavedSections((current) => [record, ...current.filter((section) => section.id !== record.id)])
          }
          onCloneCreatedModule={(module, moduleLabel) => void cloneCreatedModule(module, moduleLabel)}
          onCloneSavedModule={(id) => void cloneSavedModule(id)}
          onCreateSavedModule={(name, moduleClass, modules) => void createSavedModule(name, moduleClass, modules)}
          onSaveCreatedModule={(source, module) => void saveCreatedModule(source, module)}
          onSaveSavedModule={(id, name, moduleClass, modules, isPrivate) => void saveSavedModule(id, name, moduleClass, modules, isPrivate)}
          onSaveSavedSection={(id, name, section, isPrivate) => void saveSavedSection(id, name, section, isPrivate)}
          onModuleEditorFocusChange={handleModuleEditorFocusChange}
          onRepositoryEditingActiveChange={handleRepositoryEditingActiveChange}
        />
      ) : showBulkCreate ? (
        <BuilderBulkCreate
          templates={pageLayoutTemplates}
          savedSections={savedSections}
          acquireRuns={acquireRuns}
          themes={builderThemes}
          onBack={() => setShowBulkCreate(false)}
          onRefreshRuns={() => void loadAcquireRuns()}
          onBulkCreatePages={(templateId, items, themeId) => bulkCreatePages(templateId, items, themeId)}
          onBulkCreateWithModel={(templateId, items, modelId, runId, themeId) => bulkCreateWithModel(templateId, items, modelId, runId, themeId)}
          onPreviewExtraction={(modelId, runId, items) => previewExtraction(modelId, runId, items)}
          onEditPage={(pageId) => { setShowBulkCreate(false); setSelectedPageId(pageId); }}
        />
      ) : (
        <BuilderPageList
          pages={pages}
          templates={pageLayoutTemplates}
          themes={builderThemes}
          pageLoading={pageLoading}
          selectedPageId={selectedPageId}
          draftName={draft.name}
          pageBackground={draft.pageBackground}
          theme={draft.theme}
          pageSlug={pageSlug}
          pageTemplateId={pageTemplateId}
          pageThemeId={pageThemeId}
          isSaving={isSaving}
          onSelectPage={setSelectedPageId}
          onPreviewPage={openPagePreview}
          onClonePage={(id) => void clonePageById(id)}
          onDeletePage={(id, name) => void deletePageById(id, name)}
          onDeletePages={(ids) => void deletePagesByIds(ids)}
          onSetDraftName={setDraftName}
          onUpdatePageBackground={updatePageBackground}
          onUpdateTheme={updateTheme}
          onSetPageSlug={setPageSlug}
          onApplyTemplate={applyTemplateToPage}
          onApplyTheme={applyThemeToPage}
          onNewPage={startNewPage}
          onBulkCreate={() => setShowBulkCreate(true)}
          onCreateNotFoundPage={createNotFoundPage}
          pagesReadOk={pagesReadOk}

          onPreviewDraft={previewDraftOn}
          onMakeTemplate={openTemplateNameDialog}
          onPageEditorFocus={setPageEditorFocused}
          onSavePage={() => void savePage()}
          pageVisibility={pageVisibility}
          onSetPageVisibility={setPageVisibility}
          pageSearchPriority={pageSearchPriority}
          onSetPageSearchPriority={setPageSearchPriority}
          pageBackToTop={pageBackToTop}
          onSetPageBackToTop={setPageBackToTop}
          autoNewPage={autoNewPage}
          autoOpenPageDetails={Boolean(initialRecordId && initialMode === "pages")}
          snapshots={snapshots}
          activeArchive={activeArchive}
          isSnapshoting={isSnapshoting}
          isRestoring={isRestoring}
          onArchivePages={(ids) => void archivePages(ids)}
          onLoadArchive={(id) => void loadArchive(id)}
          onRestoreArchive={(id) => void restoreArchive(id)}
          onDeleteSnapshot={(id) => void deleteSnapshot(id)}
        />
      )}

      {/* Publish sits with the page list, not inside a page: it is a
          site-level action, and the COUNT has to be visible whether or not a
          page happens to be open. A step you can forget is worse than no step. */}
      {builderMode === "pages" ? (
        <BuilderPublishPanel
          loading={pageLoading}
          focusRequestKey={publishFocusKey}
          onPublished={onPublished}
          refreshKey={publishRefreshKey}
        />
      ) : null}

      {builderMode === "pages" && selectedPageId ? (
        <BuilderPageHistory
          loading={pageLoading}
          pageId={selectedPageId}
          pageName={draft.name || "this page"}
          onRestored={() => {
            // Pull the restored layout back into the open editor, otherwise the
            // canvas keeps showing the version we just replaced and the next
            // save would write it straight back over the restore.
            hydratedPageSelectionRef.current = "";
            void loadPages();
          }}
        />
      ) : null}

      {builderMode !== "modules" ? (
        <>
          <div className="builder-toolbar-shell builder-workspace-shell">
            <button
              aria-expanded={!collapsedBuilderPanels.workspace}
              className="builder-panel-toggle"
              onClick={() => toggleBuilderPanel("workspace")}
              type="button"
              {...builderPanelToggleLoadingProps(
                pageLoading,
                collapsedBuilderPanels.workspace ? "Expand Workspace" : "Collapse Workspace",
              )}
            >
              <span className="panel-label">Workspace</span>
              <span className="builder-panel-toggle-icon"><BuilderCollapseIcon expanded={!collapsedBuilderPanels.workspace} loading={pageLoading} /></span>
            </button>
            {!collapsedBuilderPanels.workspace ? (
              <div className="builder-workspace-pods">
                    <div className="builder-layout-toolbar" ref={workspaceLayoutToolbarRef}>
                      {layoutOptions.map((layout) => renderLayoutTile(layout))}
                      <div className="builder-saved-section-group">
                        <label className="field builder-cell-repository-select">
                          <strong>Saved Section</strong>
                          <select
                            key={savedSectionSelectKey}
                            defaultValue=""
                            onChange={handleSavedSectionSelect}
                          >
                            <option disabled value="">
                              — select —
                            </option>
                            {savedSections.map((savedSection) => (
                              <option key={savedSection.id} value={savedSection.id}>
                                {savedSection.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="builder-canonical-insert-label">
                          <input
                            type="checkbox"
                            checked={insertCanonical}
                            onChange={(e) => setInsertCanonical(e.target.checked)}
                          />
                          <strong>Canonical</strong>
                        </label>
                      </div>
                    </div>
                    <div
                      className={`builder-main builder-workspace ${isEmailTemplateDraft ? "builder-email-workspace" : ""} ${dragOverWorkspace ? "is-drag-over" : ""}${linkedTheme && workspaceThemeStyles ? " has-builder-theme-styles" : ""}${hasResolvedShellBackground ? " has-resolved-shell-background" : ""}${workspaceShellLayers.backdrop ? " has-shell-background-backdrop" : ""}`}
                      style={linkedTheme && workspaceThemeStyles ? workspaceShellStyle : undefined}
                      onDragOver={(event) => { event.preventDefault(); setDragOverWorkspace(true); }}
                      onDragLeave={() => setDragOverWorkspace(false)}
                      onDrop={handleWorkspaceDrop}
                    >
                {workspaceShellLayers.backdrop ? (
                  <div
                    aria-hidden
                    className="builder-shell-background-backdrop"
                    style={{
                      ...workspaceShellLayers.backdrop.style,
                      opacity: workspaceShellLayers.backdrop.opacity,
                    }}
                  />
                ) : null}
                {isEmailTemplateDraft ? (
                  <div className="builder-email-workspace-pod">
                    {draft.layoutSections.length === 0 ? (
                      <div className="builder-workspace-empty">
                        <div className="builder-workspace-empty-title">Drop a row onto the email pod</div>
                        <div className="builder-workspace-empty-copy">Email templates render inside a 600px-wide pod. Add rows and modules the same way as page templates.</div>
                      </div>
                    ) : (
                      <div className="builder-sections">
                        {draft.layoutSections.map((section, sectionIndex) => {
                          const sectionAny = section as BuilderTemplateSection & { savedSectionId?: string; canonical?: boolean };
                          const canonicalMaster = sectionAny.savedSectionId
                            ? savedSections.find((ss) => ss.id === sectionAny.savedSectionId)
                            : undefined;
                          const canonicalSourceName = canonicalMaster?.name;
                          const lineageReading = sectionAny.canonical === true && canonicalMaster
                            ? relinkReading(section, canonicalMaster.section)
                            : null;
                          const hasDrifted = lineageReading === "hand-edited";
                          const awaitingPush = lineageReading === "awaiting-push";
                          const canonicalUsage = sectionAny.savedSectionId
                            ? savedSectionUsage.get(sectionAny.savedSectionId)
                            : undefined;
                          return (
                          <Fragment key={section.id}>
                          {renderSectionGapDropZone(sectionIndex)}
                          <BuilderSectionCard
                            isEmailTemplate
                            section={section}
                            sectionIndex={sectionIndex}
                            autoOpenFirstCellContent={newSectionOpenFocusId === section.id}
                            onAutoOpenFirstCellContentHandled={() => {
                              setNewSectionOpenFocusId((current) => (current === section.id ? null : current));
                            }}
                            isCollapsed={collapsedSectionIds.includes(section.id)}
                            expandedModuleIds={expandedModuleIds}
                            canonicalSourceName={canonicalSourceName}
                            hasDrifted={hasDrifted}
                            awaitingPush={awaitingPush}
                            canonicalUsage={canonicalUsage}
                            themeColors={rteThemeColors}
                            themeStyle={getThemeRootVars(canvasTheme)}
                            themeBackgroundColor={activeTheme?.backgroundColor}
                            themePrimaryColor={activeTheme?.primaryColor}
                            onToggleCanonical={(checked) => void handleToggleSectionCanonical(section.id, checked)}
                            onToggleCollapsed={() => toggleSectionCollapsed(section.id)}
                            onMoveUp={() => moveSection(section.id, -1)}
                            onMoveDown={() => moveSection(section.id, 1)}
                            onRemove={() => removeSection(section.id)}
                            onUpdateSection={(updater) => updateSection(section.id, updater)}
                            onCloneSection={() => cloneSection(section.id)}
                            onSaveSection={() => void saveSection(section.id)}
                            onUpdateCellBackground={(col, updater) => updateCellBackground(section.id, col, updater)}
                            onUploadCellBackgroundMedia={(col, file, target) => uploadMediaForCellBackground(section.id, col, file, target)}
                            onUpdateCellBorderWidth={(col, value) => updateCellBorderWidth(section.id, col, value)}
                            onUpdateCellBorderColor={(col, value) => updateCellBorderColor(section.id, col, value)}
                            onUpdateCellBorderRadius={(col, value) => updateCellBorderRadius(section.id, col, value)}
                            onToggleModuleExpanded={toggleModuleExpanded}
                            onUpdateModule={(moduleId, updater) => updateModule(section.id, moduleId, updater)}
                            onUpdateModuleBackground={(moduleId, updater) => updateModuleBackground(section.id, moduleId, updater)}
                            onMoveModule={(moduleId, dir) => moveModule(section.id, moduleId, dir)}
                            onDropModule={dropModule}
                            onRemoveModule={(moduleId) => removeModule(section.id, moduleId)}
                            onCloneModule={(sectionId, moduleId) => cloneModule(sectionId, moduleId)}
                            onSaveModule={(moduleId) => void saveModule(section.id, moduleId)}
                            cellModules={cellModules}
                            pages={pages}
                            products={products}
                            onSaveCellModules={(col) => void saveCellModules(section.id, col)}
                            onInsertCellModule={(col, cellModuleId) => insertCellModule(section.id, col, cellModuleId)}
                            onInsertSavedModule={(col, cellModuleId) => insertSavedModule(section.id, col, cellModuleId)}
                            onOpenGallery={(moduleId) => openGallery(section.id, moduleId)}
                            onOpenRichTextGallery={(moduleId, anchor) =>
                              openRichTextGallery(section.id, moduleId, anchor)
                            }
                            onUploadRichTextGalleryImage={uploadRichTextGalleryImage}
                            onOpenButtonBackgroundGallery={(moduleId) => openButtonBackgroundGallery(section.id, moduleId)}
                            onOpenSocialIconGallery={(moduleId, itemId) => openSocialIconGallery(section.id, moduleId, itemId)}
                            onUploadMediaForModule={(moduleId, file) => uploadMediaForModule(section.id, moduleId, file)}
                            onUploadButtonBackgroundMedia={(moduleId, file) =>
                              uploadButtonBackgroundMedia(section.id, moduleId, file)
                            }
                            onOpenSectionBackgroundGallery={() => openSectionBackgroundGallery(section.id)}
                            onUploadSectionBackgroundMedia={(file, target) => uploadMediaForSectionBackground(section.id, file, target)}
                            onOpenModulePalette={(col, anchor) => openModulePalette(section.id, col, anchor)}
                          />
                          </Fragment>
                          );
                        })}
                        {renderSectionGapDropZone(draft.layoutSections.length)}
                      </div>
                    )}
                  </div>
                ) : draft.layoutSections.length === 0 ? (
                  <div className="builder-workspace-empty">
                    <div className="builder-workspace-empty-title">Drop a row onto the workspace</div>
                    <div className="builder-workspace-empty-copy">Click a row layout above, or drag one onto the workspace.</div>
                  </div>
                ) : (
                  <div className="builder-sections">
                    {draft.layoutSections.map((section, sectionIndex) => {
                      const sectionAny = section as BuilderTemplateSection & { savedSectionId?: string; canonical?: boolean };
                      const canonicalMaster = sectionAny.savedSectionId
                        ? savedSections.find((ss) => ss.id === sectionAny.savedSectionId)
                        : undefined;
                      const canonicalSourceName = canonicalMaster?.name;
                      const lineageReading = sectionAny.canonical === true && canonicalMaster
                        ? relinkReading(section, canonicalMaster.section)
                        : null;
                      const hasDrifted = lineageReading === "hand-edited";
                      const awaitingPush = lineageReading === "awaiting-push";
                      const canonicalUsage = sectionAny.savedSectionId
                        ? savedSectionUsage.get(sectionAny.savedSectionId)
                        : undefined;
                      return (
                      <Fragment key={section.id}>
                      {renderSectionGapDropZone(sectionIndex)}
                      <BuilderSectionCard
                        isEmailTemplate={isEmailTemplateDraft}
                        section={section}
                        sectionIndex={sectionIndex}
                        autoOpenFirstCellContent={newSectionOpenFocusId === section.id}
                        onAutoOpenFirstCellContentHandled={() => {
                          setNewSectionOpenFocusId((current) => (current === section.id ? null : current));
                        }}
                        isCollapsed={collapsedSectionIds.includes(section.id)}
                        expandedModuleIds={expandedModuleIds}
                        canonicalSourceName={canonicalSourceName}
                        hasDrifted={hasDrifted}
                        awaitingPush={awaitingPush}
                        canonicalUsage={canonicalUsage}
                        themeColors={rteThemeColors}
                        themeStyle={getThemeRootVars(canvasTheme)}
                        themeBackgroundColor={activeTheme?.backgroundColor}
                        themePrimaryColor={activeTheme?.primaryColor}
                        onToggleCanonical={(checked) => void handleToggleSectionCanonical(section.id, checked)}
                        onOpenInModules={builderMode === "pages" && findOpenableMaster(section, savedSections) ? () => void openInModules(sectionAny.savedSectionId ?? null) : undefined}
                        onToggleCollapsed={() => toggleSectionCollapsed(section.id)}
                        onMoveUp={() => moveSection(section.id, -1)}
                        onMoveDown={() => moveSection(section.id, 1)}
                        onRemove={() => removeSection(section.id)}
                        onUpdateSection={(updater) => updateSection(section.id, updater)}
                        onCloneSection={() => cloneSection(section.id)}
                        onSaveSection={() => void saveSection(section.id)}
                        onUpdateCellBackground={(col, updater) => updateCellBackground(section.id, col, updater)}
                        onUploadCellBackgroundMedia={(col, file, target) => uploadMediaForCellBackground(section.id, col, file, target)}
                        onUpdateCellBorderWidth={(col, value) => updateCellBorderWidth(section.id, col, value)}
                        onUpdateCellBorderColor={(col, value) => updateCellBorderColor(section.id, col, value)}
                        onUpdateCellBorderRadius={(col, value) => updateCellBorderRadius(section.id, col, value)}
                        onToggleModuleExpanded={toggleModuleExpanded}
                        onUpdateModule={(moduleId, updater) => updateModule(section.id, moduleId, updater)}
                        onUpdateModuleBackground={(moduleId, updater) => updateModuleBackground(section.id, moduleId, updater)}
                        onMoveModule={(moduleId, dir) => moveModule(section.id, moduleId, dir)}
                        onDropModule={dropModule}
                        onRemoveModule={(moduleId) => removeModule(section.id, moduleId)}
                        onCloneModule={(sectionId, moduleId) => cloneModule(sectionId, moduleId)}
                        onSaveModule={(moduleId) => void saveModule(section.id, moduleId)}
                        cellModules={cellModules}
                        pages={pages}
                        products={products}
                        onSaveCellModules={(col) => void saveCellModules(section.id, col)}
                        onInsertCellModule={(col, cellModuleId) => insertCellModule(section.id, col, cellModuleId)}
                        onInsertSavedModule={(col, cellModuleId) => insertSavedModule(section.id, col, cellModuleId)}
                        onOpenGallery={(moduleId) => openGallery(section.id, moduleId)}
                        onOpenRichTextGallery={(moduleId, anchor) =>
                          openRichTextGallery(section.id, moduleId, anchor)
                        }
                        onUploadRichTextGalleryImage={uploadRichTextGalleryImage}
                        onOpenButtonBackgroundGallery={(moduleId) => openButtonBackgroundGallery(section.id, moduleId)}
                        onOpenSocialIconGallery={(moduleId, itemId) => openSocialIconGallery(section.id, moduleId, itemId)}
                        onUploadMediaForModule={(moduleId, file) => uploadMediaForModule(section.id, moduleId, file)}
                        onUploadButtonBackgroundMedia={(moduleId, file) =>
                          uploadButtonBackgroundMedia(section.id, moduleId, file)
                        }
                        onOpenSectionBackgroundGallery={() => openSectionBackgroundGallery(section.id)}
                        onUploadSectionBackgroundMedia={(file, target) => uploadMediaForSectionBackground(section.id, file, target)}
                        onOpenModulePalette={(col, anchor) => openModulePalette(section.id, col, anchor)}
                      />
                      </Fragment>
                      );
                    })}
                    {renderSectionGapDropZone(draft.layoutSections.length)}
                  </div>
                )}
                    </div>
              </div>
            ) : null}
          </div>
        </>
      ) : null}

      {builderMode !== "modules" && draft.id ? (
        <div className="builder-footer-actions">
          <button className="danger-button" onClick={() => void (builderMode === "templates" ? deleteTemplateById(draft.id, draft.name) : deletePageById(selectedPageId, draft.name))} type="button">
            {builderMode === "templates" ? "Delete Template" : "Delete Page"}
          </button>
        </div>
      ) : null}

      {templateNameDialog !== null ? (
        <BuilderTemplateNameDialog
          initialName={templateNameDialog}
          isSaving={isSaving}
          onSave={(name) => void makeTemplateFromPage(name)}
          onCancel={closeTemplateNameDialog}
        />
      ) : null}

      {openInModulesId ? (() => {
        const openMaster = savedSections.find((candidate) => candidate.id === openInModulesId);
        return openMaster ? (
          <SavedSectionEditorModal
            savedSectionId={openMaster.id}
            savedSectionName={openMaster.name || "Untitled Section"}
            savedSectionUpdatedAt={openMaster.updatedAt}
            initialSection={openMaster.section}
            cellModules={cellModules}
            onClose={() => setOpenInModulesId(null)}
            onSaved={() => void handleOpenInModulesSaved(openMaster.id)}
          />
        ) : null;
      })() : null}

      {isGalleryOpen ? (
        <BuilderGalleryModal
          anchor={galleryTarget?.kind === "rich-text" ? galleryAnchor : null}
          isUploading={isUploadingMedia}
          onSelectImage={selectGalleryImage}
          onClose={closeGallery}
        />
      ) : null}

      {savedSectionToPlace ? (
        <BuilderCenteredModal
          onClose={() => setSavedSectionToPlace(null)}
          title={`Add "${savedSectionToPlace.name}" under…`}
        >
          <div className="builder-add-under-list">
            <button
              className="builder-add-under-option"
              onClick={() => {
                insertSavedSection(savedSectionToPlace.id, 0);
                setSavedSectionToPlace(null);
              }}
              type="button"
            >
              Top of page
            </button>
            {draft.layoutSections.map((section, index) => (
              <button
                className="builder-add-under-option"
                key={section.id}
                onClick={() => {
                  insertSavedSection(savedSectionToPlace.id, index + 1);
                  setSavedSectionToPlace(null);
                }}
                type="button"
              >
                {index + 1}. {sectionDisplayName(section, index)}
              </button>
            ))}
          </div>
        </BuilderCenteredModal>
      ) : null}

      {isModulePaletteOpen ? (
        <BuilderModulePaletteModal
          activeGroup={activeModuleGroup}
          anchor={modulePaletteAnchor}
          cellModules={cellModules}
          onSelectGroup={setActiveModuleGroup}
          onSelectItem={(item) => {
            if (!modulePaletteTarget) return;
            addModuleFromPalette(modulePaletteTarget.sectionId, modulePaletteTarget.column, item);
            closeModulePalette();
          }}
          onSelectSavedModule={(cellModuleId) => {
            if (!modulePaletteTarget) return;
            insertSavedModule(modulePaletteTarget.sectionId, modulePaletteTarget.column, cellModuleId);
            closeModulePalette();
          }}
          onClose={closeModulePalette}
        />
      ) : null}
        </div>
      </div>
      {floatingSaveActions.length > 0 && !openInModulesId ? (
        <BuilderFloatingSaveRail actions={floatingSaveActions} isSaving={isSaving} />
      ) : null}
      <BuilderSaveDebugPanel
        builderMode={builderMode}
        floatingActionCount={floatingSaveActions.length}
        floatingActionLabel={floatingSaveActions[0]?.label ?? ""}
        pageEditorFocused={pageEditorFocused}
        repositorySaveActive={repositorySaveActive}
        repositorySaveFocus={repositorySaveFocus}
        repositorySaveRefFocus={repositorySaveRef.current}
        selectedPageId={selectedPageId}
        selectedTemplateId={selectedTemplateId}
        templateEditorFocused={templateEditorFocused}
      />
      {previewModalDevice ? (
        <BuilderPreviewDeviceModal
          device={previewModalDevice}
          onClose={() => setPreviewModalDevice(null)}
          onOpenInNewTab={openPreviewModalInNewTab}
        />
      ) : null}
    </section>
    </BuilderPageSectionsContext.Provider>
  );
}
