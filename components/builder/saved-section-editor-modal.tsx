import { useEffect, useRef, useState } from "react";
import {
  createDefaultBackgroundSettings,
  createEmptyModule,
  normalizeBuilderAssetUrl,
  type BackgroundSettings,
  type BuilderCellModuleRecord,
  type BuilderTemplateModule,
  type BuilderTemplateSection,
  type BuilderThemeSummary,
} from "@/lib/builder-template";
import { appendRichTextImageToHtml } from "@/lib/rich-text-image";
import { appApi } from "@/lib/adapters/starcaster-app";
import { builderAdminFetch } from "@/lib/builder-admin-fetch";
import {
  describeCanonicalOverwrite,
  loadSavedSectionUsage,
  readPropagationTally,
  updatedPageIds,
  type BlockUsage,
  type CanonicalOverwriteImpact
} from "@/lib/shared-block-usage";
import { publishNamedPages } from "@/lib/publish-pages";
import { applySavedSectionName } from "@/lib/saved-section-name";
import type { BuilderModalAnchor } from "@/lib/builder-anchored-modal";
import type { GalleryTarget, ModulePaletteGroup, ModulePaletteItem } from "./builder-types";
import { buildBuilderThemePaletteColors } from "./builder-utils";
import { BuilderBodyPortal } from "./builder-body-portal";
import {
  BuilderSharedBlockSaveModal,
  type SharedBlockSaveChoice
} from "./builder-shared-block-save-modal";
import { BuilderSaveConflictModal } from "./builder-save-conflict-modal";
import { BuilderFloatingSaveRail } from "./builder-floating-save-rail";
import { BuilderSectionCard } from "./builder-section-card";
import { BuilderGalleryModal } from "./builder-gallery-modal";
import { BuilderModulePaletteModal } from "./builder-module-palette-modal";

/** The start of the server's refusal sentence (lib/builderSavedSectionsStore.js). */
const STALE_SECTION_SAVE_PREFIX = "This section was saved by someone else after you opened it.";

/** The live date of this section, read fresh, so "overwrite" still collides with a third save. */
async function readLiveUpdatedAt(savedSectionId: string): Promise<string> {
  const result = await appApi("/api/builder/saved-sections");
  const rows = (result?.savedSections ?? result?.data ?? []) as Array<{ id: string; updatedAt?: string }>;
  return rows.find((row) => row.id === savedSectionId)?.updatedAt ?? "";
}

type Props = {
  savedSectionId: string;
  savedSectionName: string;
  /** The row's updatedAt as loaded, so a save from an old copy is refused. */
  savedSectionUpdatedAt?: string;
  initialSection: BuilderTemplateSection;
  cellModules: BuilderCellModuleRecord[];
  onClose: () => void;
  onSaved: () => void;
};

export function SavedSectionEditorModal({
  savedSectionId,
  savedSectionName,
  savedSectionUpdatedAt = "",
  initialSection,
  cellModules,
  onClose,
  onSaved,
}: Props) {
  const [draft, setDraft] = useState<BuilderTemplateSection>(initialSection);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [expandedModuleIds, setExpandedModuleIds] = useState<string[]>([]);

  const [isGalleryOpen, setIsGalleryOpen] = useState(false);
  const [galleryTarget, setGalleryTarget] = useState<GalleryTarget | null>(null);
  const [galleryAnchor, setGalleryAnchor] = useState<BuilderModalAnchor | null>(null);

  const [isModulePaletteOpen, setIsModulePaletteOpen] = useState(false);
  const [modulePaletteColumn, setModulePaletteColumn] = useState("main");
  const [modulePaletteAnchor, setModulePaletteAnchor] = useState<{ x: number; y: number } | null>(null);
  const [activeModuleGroup, setActiveModuleGroup] = useState<ModulePaletteGroup | null>(null);

  const [localName, setLocalName] = useState(savedSectionName);
  const [isSaving, setIsSaving] = useState(false);
  // The date this editor last saw; moves forward after each save of its own.
  const loadedUpdatedAtRef = useRef(savedSectionUpdatedAt);
  const [saveConflict, setSaveConflict] = useState<{ publish: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [builderThemes, setBuilderThemes] = useState<BuilderThemeSummary[]>([]);
  const [usage, setUsage] = useState<BlockUsage | null>(null);
  // The Save / Save & Publish question, held open while `handleSave` awaits it.
  const [savePrompt, setSavePrompt] = useState<
    { resolve: (choice: SharedBlockSaveChoice | null) => void; impact: CanonicalOverwriteImpact } | null
  >(null);

  function answerSavePrompt(choice: SharedBlockSaveChoice | null) {
    const pending = savePrompt;
    setSavePrompt(null);
    pending?.resolve(choice);
  }

  // A saved section isn't bound to a page, so there's no linked theme to read
  // the palette from. Prefer the first theme that actually has colors set — a
  // newly created blank theme sorts to the front by updated_at and would
  // otherwise leave every swatch empty.
  const activeTheme =
    builderThemes.find(
      (theme) =>
        theme.primaryColor || theme.secondaryColor || theme.backgroundColor || theme.accentColor
    ) ??
    builderThemes[0] ??
    null;
  const themeColors = buildBuilderThemePaletteColors(activeTheme);

  // Close when the user navigates to a different page in the SPA.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    function handleHashChange() { onCloseRef.current(); }
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadThemes() {
      try {
        const response = await appApi("/api/builder/themes");
        const themes = Array.isArray(response?.themes) ? response.themes : [];
        if (!cancelled) {
          setBuilderThemes(themes);
        }
      } catch {
        if (!cancelled) {
          setBuilderThemes([]);
        }
      }
    }

    /**
     * How many pages follow the section being edited here.
     *
     * This editor is opened from the Modules manager, which is still the
     * vanilla screen and hands the modal a saved section and nothing else — so
     * the count has to be fetched rather than passed down. Read-only, and it
     * fails soft: on an error the header shows the "Original" chip with no
     * count, which is the whole reason the lineage line treats "not counted"
     * and "counted, zero" as different answers. Claiming "not used on any
     * page yet" about a master that 35 pages follow is the one sentence on
     * this screen that could get somebody to save without thinking.
     */
    async function loadUsage() {
      try {
        // builderAdminFetch, not appApi: /api/admin/pages is not a real route.
        // It is rewritten to /api/builder/landing-pages and given the project
        // scope headers by this adapter, which is also what the page editor
        // calls. Reaching for the plainer helper 404s (and did).
        // `null` back from this means "could not be counted", which is NOT the
        // same as zero and must not become "Not used on any page yet". The
        // branch lives in shared-block-usage.ts so a test can reach it.
        const counted = await loadSavedSectionUsage(
          () => builderAdminFetch("/api/admin/pages", { cache: "no-store" }),
          savedSectionId
        );
        if (!cancelled) setUsage(counted);
      } catch {
        if (!cancelled) setUsage(null);
      }
    }

    void loadThemes();
    void loadUsage();

    return () => {
      cancelled = true;
    };
  }, [savedSectionId]);

  // --- Section updaters ---

  function updateSection(updater: (s: BuilderTemplateSection) => BuilderTemplateSection) {
    setDraft((s) => {
      const updated = updater(s);
      if (updated.title !== s.title) {
        setLocalName(updated.title ?? "");
      }
      return updated;
    });
  }

  function updateCellBackground(column: string, updater: (bg: BackgroundSettings) => BackgroundSettings) {
    updateSection((s) => ({
      ...s,
      cellBackgrounds: {
        ...s.cellBackgrounds,
        [column]: updater(s.cellBackgrounds?.[column] ?? createDefaultBackgroundSettings()),
      },
    }));
  }

  function updateCellBorderWidth(column: string, value: string) {
    updateSection((s) => ({ ...s, cellBorderWidth: { ...s.cellBorderWidth, [column]: value } }));
  }

  function updateCellBorderColor(column: string, value: string) {
    updateSection((s) => ({ ...s, cellBorderColor: { ...s.cellBorderColor, [column]: value } }));
  }

  function updateCellBorderRadius(column: string, value: string) {
    updateSection((s) => ({ ...s, cellBorderRadius: { ...s.cellBorderRadius, [column]: value } }));
  }

  // --- Module updaters ---

  function updateModule(moduleId: string, updater: (m: BuilderTemplateModule) => BuilderTemplateModule) {
    updateSection((s) => ({ ...s, modules: s.modules.map((m) => (m.id === moduleId ? updater(m) : m)) }));
  }

  function updateModuleBackground(moduleId: string, updater: (bg: BackgroundSettings) => BackgroundSettings) {
    updateModule(moduleId, (current) => {
      const next = updater({
        mode: (current.settings?.backgroundMode as BackgroundSettings["mode"]) ?? "none",
        color: current.settings?.backgroundColor ?? "",
        color2: current.settings?.backgroundColor2 ?? "",
        imageUrl: current.settings?.backgroundImageUrl ?? "",
        styleKey: (current.settings?.backgroundStyleKey as BackgroundSettings["styleKey"]) ?? "",
      });
      const isClear = next.mode === "none";
      return {
        ...current,
        settings: {
          ...current.settings,
          backgroundMode: next.mode,
          backgroundColor: isClear ? "" : next.color,
          backgroundColor2: isClear ? "" : next.color2,
          backgroundImageUrl: isClear ? "" : next.imageUrl,
          backgroundStyleKey: isClear ? "" : next.styleKey,
        },
      };
    });
  }

  function moveModule(moduleId: string, direction: -1 | 1) {
    updateSection((s) => {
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
    _sourceSectionId: string,
    _targetSectionId: string,
    targetColumn: string,
    targetBeforeModuleId?: string
  ) {
    updateSection((s) => {
      const sourceModule = s.modules.find((m) => m.id === moduleId);
      if (!sourceModule) return s;
      const movedModule: BuilderTemplateModule = { ...sourceModule, column: targetColumn };
      const remaining = s.modules.filter((m) => m.id !== moduleId);
      const insertAt = targetBeforeModuleId
        ? Math.max(remaining.findIndex((m) => m.id === targetBeforeModuleId), 0)
        : remaining.length;
      const nextModules = [...remaining];
      nextModules.splice(insertAt, 0, movedModule);
      return { ...s, modules: nextModules };
    });
  }

  function removeModule(moduleId: string) {
    setExpandedModuleIds((c) => c.filter((id) => id !== moduleId));
    updateSection((s) => ({ ...s, modules: s.modules.filter((m) => m.id !== moduleId) }));
  }

  function cloneModule(_sectionId: string, moduleId: string) {
    updateSection((s) => {
      const index = s.modules.findIndex((m) => m.id === moduleId);
      if (index < 0) return s;
      const original = s.modules[index];
      const clone: BuilderTemplateModule = {
        ...original,
        id: `${original.type}-${Date.now()}`,
        name: original.name ? `${original.name} (copy)` : "",
        settings: { ...original.settings },
      };
      const arr = [...s.modules];
      arr.splice(index + 1, 0, clone);
      return { ...s, modules: arr };
    });
  }

  function cloneModulesForColumn(modules: BuilderTemplateModule[], column: string): BuilderTemplateModule[] {
    return modules.map((module, index) => ({
      ...module,
      id: `${module.type}-${Date.now()}-${index}`,
      column,
      settings: { ...module.settings },
    }));
  }

  function insertCellModule(_column: string, cellModuleId: string) {
    const saved = cellModules.find((c) => c.id === cellModuleId && c.modules.length !== 1);
    if (!saved) return;
    updateSection((s) => ({ ...s, modules: [...s.modules, ...cloneModulesForColumn(saved.modules, _column)] }));
  }

  function insertSavedModule(_column: string, cellModuleId: string) {
    const saved = cellModules.find((c) => c.id === cellModuleId && c.modules.length === 1);
    if (!saved) return;
    updateSection((s) => ({ ...s, modules: [...s.modules, ...cloneModulesForColumn(saved.modules, _column)] }));
  }

  // --- Gallery ---

  function openGallery(moduleId: string) {
    setGalleryTarget({ kind: "module", sectionId: draft.id, moduleId });
    setGalleryAnchor(null);
    setIsGalleryOpen(true);
  }

  function openRichTextGallery(moduleId: string, anchor?: BuilderModalAnchor) {
    setGalleryTarget({ kind: "rich-text", sectionId: draft.id, moduleId });
    setGalleryAnchor(anchor ?? null);
    setIsGalleryOpen(true);
  }

  function openButtonBackgroundGallery(moduleId: string) {
    setGalleryTarget({ kind: "button-background", sectionId: draft.id, moduleId });
    setGalleryAnchor(null);
    setIsGalleryOpen(true);
  }

  function openSocialIconGallery(moduleId: string, itemId: string) {
    setGalleryTarget({ kind: "social-icon", sectionId: draft.id, moduleId, itemId });
    setGalleryAnchor(null);
    setIsGalleryOpen(true);
  }

  function openSectionBackgroundGallery() {
    setGalleryTarget({ kind: "section-background", sectionId: draft.id });
    setGalleryAnchor(null);
    setIsGalleryOpen(true);
  }

  function closeGallery() {
    setIsGalleryOpen(false);
    setGalleryTarget(null);
    setGalleryAnchor(null);
  }

  function selectGalleryImage(imagePath: string) {
    if (!galleryTarget) return;
    const url = normalizeBuilderAssetUrl(imagePath);

    if (galleryTarget.kind === "rich-text") {
      updateModule(galleryTarget.moduleId, (m) => ({ ...m, text: appendRichTextImageToHtml(m.text, url) }));
    } else if (galleryTarget.kind === "module") {
      updateModule(galleryTarget.moduleId, (m) => ({ ...m, settings: { ...m.settings, url } }));
    } else if (galleryTarget.kind === "button-background") {
      updateModule(galleryTarget.moduleId, (m) => ({
        ...m,
        settings: { ...m.settings, buttonBackgroundMode: "image", buttonBackgroundImageUrl: url },
      }));
    } else if (galleryTarget.kind === "social-icon") {
      const { moduleId, itemId } = galleryTarget;
      updateModule(moduleId, (current) => {
        let items: Array<Record<string, unknown>> = [];
        try {
          const parsed = JSON.parse(current.settings?.socialItems ?? "[]");
          items = Array.isArray(parsed) ? parsed : [];
        } catch { items = []; }
        return {
          ...current,
          settings: {
            ...current.settings,
            socialItems: JSON.stringify(
              items.map((item, index) => {
                const id = String(item.id ?? `social-${index + 1}`);
                return id === itemId ? { ...item, id, iconUrl: url } : { ...item, id };
              })
            ),
          },
        };
      });
    } else if (galleryTarget.kind === "section-background") {
      updateSection((s) => ({
        ...s,
        background: { ...(s.background ?? createDefaultBackgroundSettings()), mode: "image", imageUrl: url },
      }));
    }

    closeGallery();
  }

  // --- Module palette ---

  function openModulePalette(column: string, anchor?: { x: number; y: number }) {
    setModulePaletteColumn(column);
    setModulePaletteAnchor(anchor ?? null);
    setIsModulePaletteOpen(true);
  }

  function closeModulePalette() {
    setIsModulePaletteOpen(false);
    setActiveModuleGroup(null);
  }

  function addModuleFromPalette(column: string, item: ModulePaletteItem) {
    const mod = createEmptyModule(item.type, column);
    updateSection((s) => ({
      ...s,
      modules: [...s.modules, { ...mod, name: item.name, text: item.text, settings: { ...mod.settings, ...item.settings } }],
    }));
  }

  // --- Save ---

  /**
   * Save, or Save and put the pages this rewrites live?
   *
   * Asked here as well as in the React builder's own saved-section manager,
   * because this modal is the surface the vanilla Modules manager opens and
   * the operator does not think of them as two different screens. A saved
   * section reached from either place must offer the same two saves.
   *
   * `usage` is null when the page list could not be read (see loadUsage). That
   * is NOT zero: skipping the question there would quietly save a master that
   * dozens of pages follow with no dialog at all. So a failed count asks
   * anyway, with `describeCanonicalOverwrite`'s honest "no other page follows
   * it yet" replaced by nothing — we only skip on a COUNTED zero.
   */
  async function handleSave(overwrite?: { liveUpdatedAt: string; publish: boolean }) {
    const name = localName || savedSectionName;
    let publish = overwrite?.publish ?? false;
    if (!overwrite && (usage === null || usage.pages > 0)) {
      const choice = await new Promise<SharedBlockSaveChoice | null>((resolve) => {
        setSavePrompt({ resolve, impact: describeCanonicalOverwrite(name, usage, []) });
      });
      if (!choice) return;
      publish = choice === "save-and-publish";
    }

    setIsSaving(true);
    setError(null);
    setSaveConflict(null);
    try {
      // ONE name: stamp the row's name onto the content before the write, or
      // the fan-out this triggers pushes the old title straight back over
      // every following page and undoes the rename it just made. See
      // @/lib/saved-section-name.
      const result = await appApi(`/api/builder/saved-sections/${savedSectionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          section: applySavedSectionName(draft, name),
          expectedUpdatedAt: overwrite?.liveUpdatedAt ?? loadedUpdatedAtRef.current,
        }),
      });
      const savedAt = ((result?.savedSection ?? result?.data) as { updatedAt?: string } | undefined)?.updatedAt;
      if (savedAt) loadedUpdatedAtRef.current = savedAt;
      // Saving a master rewrites this section on every page that follows it.
      // A fan-out that only half landed used to close the dialog looking clean;
      // hold the dialog open and say so instead.
      const propagation = result?.meta?.propagation as { updated?: number; failed?: number } | undefined;
      const failed = Number(propagation?.failed ?? 0) || 0;
      if (failed > 0) {
        const updated = Number(propagation?.updated ?? 0) || 0;
        setError(
          `Saved, and updated ${updated} ${updated === 1 ? "page" : "pages"}, but ${failed} ${failed === 1 ? "page" : "pages"} could not be updated. Close and save again to finish.`
        );
        onSaved();
        return;
      }
      if (publish) {
        // The save landed. A publish that does not is smaller, separate news —
        // it must not close the dialog looking like the save failed.
        const outcome = await publishNamedPages(
          (body) =>
            builderAdminFetch("/api/admin/publish", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body)
            }),
          updatedPageIds(readPropagationTally(result))
        );
        if (outcome.error) {
          setError(`Saved. Publishing did not finish: ${outcome.error} Open Publish to put these pages live.`);
          onSaved();
          return;
        }
      }
      onSaved();
      onClose();
    } catch (e) {
      // appApi flattens the refusal to its sentence (no code), so recognise the
      // server's stale-save wording. A node test pins this prefix to the server's.
      const message = e instanceof Error ? e.message : "Failed to save section.";
      if (message.startsWith(STALE_SECTION_SAVE_PREFIX)) {
        setSaveConflict({ publish });
      } else {
        setError(message);
      }
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <BuilderBodyPortal>
      {saveConflict ? (
        <BuilderSaveConflictModal
          subject="section"
          age=""
          isSaving={isSaving}
          savedByName=""
          onKeepEditing={() => setSaveConflict(null)}
          onReload={() => {
            // Take their version: close, and the opener reloads the list.
            setSaveConflict(null);
            onSaved();
            onClose();
          }}
          onOverwrite={() => {
            const pending = saveConflict;
            void (async () => {
              const liveUpdatedAt = await readLiveUpdatedAt(savedSectionId).catch(() => "");
              if (!liveUpdatedAt) {
                setSaveConflict(null);
                setError("Could not read the current version of this section. Reload it and try again.");
                return;
              }
              await handleSave({ liveUpdatedAt, publish: pending.publish });
            })();
          }}
        />
      ) : null}
      {savePrompt ? (
        <BuilderSharedBlockSaveModal
          blockKind="saved section"
          name={localName || savedSectionName}
          impact={savePrompt.impact}
          isSaving={isSaving}
          onChoose={(choice) => answerSavePrompt(choice)}
          onCancel={() => answerSavePrompt(null)}
        />
      ) : null}
      <div className="saved-section-editor-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="saved-section-editor-dialog">
          <div className="saved-section-editor-header">
            <h2 className="saved-section-editor-title">Edit: {localName || savedSectionName}</h2>
            {error && <span className="saved-section-editor-error">{error}</span>}
          </div>
          <div className="saved-section-editor-body">
            <div className="builder-workspace">
              <BuilderSectionCard
                section={draft}
                sectionIndex={0}
                isCanonicalMaster
                canonicalUsage={usage}
                isCollapsed={isCollapsed}
                expandedModuleIds={expandedModuleIds}
                cellModules={cellModules}
                products={[]}
                pages={[]}
                onToggleCollapsed={() => setIsCollapsed((c) => !c)}
                onMoveUp={() => {}}
                onMoveDown={() => {}}
                onRemove={() => {}}
                onCloneSection={() => {}}
                onSaveSection={() => {}}
                onToggleCanonical={() => {}}
                onUpdateSection={(updater) => updateSection(updater)}
                onUpdateCellBackground={(col, updater) => updateCellBackground(col, updater)}
                onUpdateCellBorderWidth={(col, val) => updateCellBorderWidth(col, val)}
                onUpdateCellBorderColor={(col, val) => updateCellBorderColor(col, val)}
                onUpdateCellBorderRadius={(col, val) => updateCellBorderRadius(col, val)}
                onToggleModuleExpanded={(id) =>
                  setExpandedModuleIds((c) => c.includes(id) ? c.filter((x) => x !== id) : [...c, id])
                }
                onUpdateModule={(moduleId, updater) => updateModule(moduleId, updater)}
                onUpdateModuleBackground={(moduleId, updater) => updateModuleBackground(moduleId, updater)}
                onMoveModule={(moduleId, dir) => moveModule(moduleId, dir)}
                onDropModule={(moduleId, src, tgt, col, before) => dropModule(moduleId, src, tgt, col, before)}
                onRemoveModule={(moduleId) => removeModule(moduleId)}
                onCloneModule={(sectionId, moduleId) => cloneModule(sectionId, moduleId)}
                onSaveModule={() => {}}
                onSaveCellModules={() => {}}
                onInsertCellModule={(col, id) => insertCellModule(col, id)}
                onInsertSavedModule={(col, id) => insertSavedModule(col, id)}
                onOpenGallery={(moduleId) => openGallery(moduleId)}
                onOpenRichTextGallery={(moduleId, anchor) => openRichTextGallery(moduleId, anchor)}
                onUploadRichTextGalleryImage={async () => null}
                onOpenButtonBackgroundGallery={(moduleId) => openButtonBackgroundGallery(moduleId)}
                onOpenSocialIconGallery={(moduleId, itemId) => openSocialIconGallery(moduleId, itemId)}
                onUploadMediaForModule={() => {}}
                onUploadButtonBackgroundMedia={() => {}}
                onOpenSectionBackgroundGallery={() => openSectionBackgroundGallery()}
                onUploadSectionBackgroundMedia={() => {}}
                onOpenModulePalette={(col, anchor) => openModulePalette(col, anchor)}
                themeBackgroundColor={activeTheme?.backgroundColor}
                themeColors={themeColors}
                themePrimaryColor={activeTheme?.primaryColor}
              />
            </div>
          </div>
        </div>
      </div>

      <BuilderFloatingSaveRail
        actions={[{ label: "Save Section", savingLabel: "Saving…", onSave: () => void handleSave() }]}
        anchorSelector={null}
        isSaving={isSaving}
      />

      {isGalleryOpen && (
        <BuilderGalleryModal
          anchor={galleryTarget?.kind === "rich-text" ? galleryAnchor : null}
          isUploading={false}
          onSelectImage={selectGalleryImage}
          onClose={closeGallery}
        />
      )}

      {isModulePaletteOpen && (
        <BuilderModulePaletteModal
          activeGroup={activeModuleGroup}
          anchor={modulePaletteAnchor}
          cellModules={cellModules}
          onSelectGroup={setActiveModuleGroup}
          onSelectItem={(item: ModulePaletteItem) => {
            addModuleFromPalette(modulePaletteColumn, item);
            closeModulePalette();
          }}
          onSelectSavedModule={(cellModuleId) => {
            insertSavedModule(modulePaletteColumn, cellModuleId);
            closeModulePalette();
          }}
          onClose={closeModulePalette}
        />
      )}
    </BuilderBodyPortal>
  );
}
