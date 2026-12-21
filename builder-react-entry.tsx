import { createRoot, type Root } from 'react-dom/client';
import BuilderWorkspace from './components/builder/BuilderWorkspace';
import { BuilderPreviewPage } from './components/builder-preview-page';
import { BuilderPublicSitePage } from './components/BuilderPublicSitePage';
import { BuilderThemesPage } from './components/builder/builder-themes-page';
import { BuilderFormsPage } from './components/builder/builder-forms-page';
import { BuilderModuleClassesPanel } from './components/builder/builder-module-classes-panel';
import { BuilderExtensionsPage } from './components/builder/builder-extensions-page';
import { BuilderPopulateTitlesPage } from './components/builder/builder-populate-titles-page';
import { BuilderSeoAltTextPage } from './components/builder/builder-seo-alt-text-page';
import { BuilderAgentsPage } from './components/builder/builder-agents-page';
import SiteImportPage, { SiteImportErrorBoundary } from './components/builder/site-import-page';
import { SavedSectionEditorModal } from './components/builder/saved-section-editor-modal';
import { BuilderThemeColorField } from './components/builder/builder-theme-color-field';
import { BuilderSharedPageTemplatesIsland } from './components/builder/builder-shared-page-templates';
import { BuilderSharedPagesIsland } from './components/builder/builder-shared-pages';
import { BuilderNotFoundPageIsland } from './components/builder/not-found-page-notice';
import { confirmPageDelete } from './components/builder/confirm-page-delete';
import ContextManager from './components/context/context-manager';

let activeRoot: Root | null = null;
let activeHost: HTMLElement | null = null;

function clearHost(host: HTMLElement | null) {
  if (!host) return;
  host.classList.add('hidden');
  host.setAttribute('aria-hidden', 'true');
}

function showHost(host: HTMLElement | null) {
  if (!host) return;
  host.classList.remove('hidden');
  host.setAttribute('aria-hidden', 'false');
}

export function mountBuilderReact(host: HTMLElement | null, props: Record<string, unknown>) {
  if (!host) return false;
  if (activeRoot) {
    activeRoot.unmount();
    activeRoot = null;
  }
  if (activeHost && activeHost !== host) {
    clearHost(activeHost);
  }
  activeHost = host;
  showHost(host);
  activeRoot = createRoot(host);
  activeRoot.render(<BuilderWorkspace {...props} />);
  return true;
}

export function unmountBuilderReact() {
  if (activeRoot) {
    activeRoot.unmount();
    activeRoot = null;
  }
  if (activeHost) {
    clearHost(activeHost);
    activeHost = null;
  }
}

export function mountBuilderPreview(host: HTMLElement | null) {
  if (!host) return false;
  createRoot(host).render(
    // Same root class as the live mount below, so the preview picks up the
    // live-site CSS (no card, full-bleed, 100vh shell) — 86bbq2y7x.
    <div className="builder-react-root builder-public-site">
      <BuilderPreviewPage />
    </div>
  );
  return true;
}

export function mountPublicSite(host: HTMLElement | null, config?: { projectId?: string }) {
  if (!host) return false;
  const siteConfig = typeof window !== 'undefined'
    ? (window as unknown as { __SITE_CONFIG__?: { projectId?: string } }).__SITE_CONFIG__
    : undefined;
  const projectId = config?.projectId || siteConfig?.projectId || '';
  createRoot(host).render(
    <div className="builder-react-root builder-public-site">
      <BuilderPublicSitePage projectId={projectId} />
    </div>
  );
  return true;
}

let themesRoot: Root | null = null;
let themesHost: HTMLElement | null = null;
let formsRoot: Root | null = null;
let moduleClassesRoot: Root | null = null;
let extensionsRoot: Root | null = null;
let extensionsHost: HTMLElement | null = null;
let extensionsOpenItemFn: ((item: unknown) => void) | null = null;
let pendingExtensionItem: unknown = null;
let agentsRoot: Root | null = null;
let agentsHost: HTMLElement | null = null;
let siteImportRoot: Root | null = null;
let agentsSetViewFn: ((view: "list" | "builder") => void) | null = null;

export function mountThemesReact(host: HTMLElement | null) {
  if (!host) return;
  if (themesRoot && themesHost === host) return;
  if (themesRoot) themesRoot.unmount();
  themesHost = host;
  themesRoot = createRoot(host);
  themesRoot.render(<BuilderThemesPage />);
}

export function unmountThemesReact() {
  if (themesRoot) {
    themesRoot.unmount();
    themesRoot = null;
    themesHost = null;
  }
}

export function mountFormsReact(host: HTMLElement | null) {
  if (!host) return;
  if (formsRoot) formsRoot.unmount();
  formsRoot = createRoot(host);
  formsRoot.render(<BuilderFormsPage />);
}

export function unmountFormsReact() {
  if (formsRoot) {
    formsRoot.unmount();
    formsRoot = null;
  }
}

export function mountModuleClassesReact(host: HTMLElement | null) {
  if (!host) return;
  if (moduleClassesRoot) moduleClassesRoot.unmount();
  moduleClassesRoot = createRoot(host);
  moduleClassesRoot.render(<BuilderModuleClassesPanel />);
}

export function unmountModuleClassesReact() {
  if (moduleClassesRoot) {
    moduleClassesRoot.unmount();
    moduleClassesRoot = null;
  }
}

export function mountExtensionsReact(host: HTMLElement | null) {
  if (!host) return;
  if (extensionsRoot) return; // keep existing mount; use openExtensionItemReact to push items
  extensionsHost = host;
  extensionsRoot = createRoot(host);
  extensionsRoot.render(
    <BuilderExtensionsPage
      onRegisterOpenItem={(fn) => {
        extensionsOpenItemFn = fn as (item: unknown) => void;
        if (pendingExtensionItem) {
          fn(pendingExtensionItem as Parameters<typeof fn>[0]);
          pendingExtensionItem = null;
        }
      }}
    />
  );
}

export function unmountExtensionsReact() {
  if (extensionsRoot) {
    extensionsRoot.unmount();
    extensionsRoot = null;
  }
  extensionsHost = null;
  extensionsOpenItemFn = null;
  pendingExtensionItem = null;
}

let populateTitlesRoot: Root | null = null;
let populateTitlesHost: HTMLElement | null = null;

export function mountPopulateTitlesReact(host: HTMLElement | null) {
  if (!host) return;
  if (populateTitlesRoot) return;
  populateTitlesHost = host;
  populateTitlesRoot = createRoot(host);
  populateTitlesRoot.render(<BuilderPopulateTitlesPage />);
}

export function unmountPopulateTitlesReact() {
  if (populateTitlesRoot) {
    populateTitlesRoot.unmount();
    populateTitlesRoot = null;
  }
  populateTitlesHost = null;
}

let seoAltTextRoot: Root | null = null;
let seoAltTextHost: HTMLElement | null = null;

export function mountSeoAltTextReact(host: HTMLElement | null) {
  if (!host) return;
  if (seoAltTextRoot) return;
  seoAltTextHost = host;
  seoAltTextRoot = createRoot(host);
  seoAltTextRoot.render(<BuilderSeoAltTextPage />);
}

export function unmountSeoAltTextReact() {
  if (seoAltTextRoot) {
    seoAltTextRoot.unmount();
    seoAltTextRoot = null;
  }
  seoAltTextHost = null;
}

export function openExtensionItemReact(item: unknown) {
  if (extensionsOpenItemFn) {
    extensionsOpenItemFn(item);
  } else {
    pendingExtensionItem = item;
  }
}

export function mountAgentsReact(host: HTMLElement | null, initialView: "list" | "builder" = "list") {
  if (!host) return;
  if (agentsRoot) {
    agentsSetViewFn?.(initialView);
    return;
  }
  agentsHost = host;
  agentsRoot = createRoot(host);
  agentsRoot.render(
    <BuilderAgentsPage
      initialView={initialView}
      onRegisterSetView={(fn) => { agentsSetViewFn = fn; }}
    />
  );
}

export function unmountAgentsReact() {
  if (agentsRoot) {
    agentsRoot.unmount();
    agentsRoot = null;
  }
  agentsHost = null;
  agentsSetViewFn = null;
}

/*
 * A project switch rebuilds every screen that keeps its mount between visits
 * (task 86bcybyy3). Each loads its project's data once, when it mounts, and
 * the keep-existing-mount guards above then hold that first project's data
 * for the rest of the visit — the same stale-after-switch failure Builder ›
 * Pages had. Rebuilt in place on the same host rather than just unmounted:
 * Agents is only ever mounted by its own heading button, so an unmounted
 * Agents screen would come back blank from the side menu. The screens that
 * rebuild on every mount (Forms, Module Classes, Site Import, the Builder
 * workspace) need nothing here.
 */
function remountKeptScreensForNewProject() {
  if (themesRoot && themesHost) {
    const host = themesHost;
    unmountThemesReact();
    mountThemesReact(host);
  }
  if (extensionsRoot && extensionsHost) {
    const host = extensionsHost;
    unmountExtensionsReact();
    mountExtensionsReact(host);
  }
  if (populateTitlesRoot && populateTitlesHost) {
    const host = populateTitlesHost;
    unmountPopulateTitlesReact();
    mountPopulateTitlesReact(host);
  }
  if (seoAltTextRoot && seoAltTextHost) {
    const host = seoAltTextHost;
    unmountSeoAltTextReact();
    mountSeoAltTextReact(host);
  }
  if (agentsRoot && agentsHost) {
    const host = agentsHost;
    unmountAgentsReact();
    mountAgentsReact(host, 'list');
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('projectContext:session-changed', remountKeptScreensForNewProject);
}

// --- Site Import (staff-only) ---

export function mountSiteImportReact(host: HTMLElement | null) {
  if (!host) return;
  // Always rebuild the root: a keep-existing-mount guard turned one render
  // crash into a permanently blank screen (the root survived the crash, so
  // remount attempts were no-ops). A fresh mount per open also means the
  // screen always shows current data.
  if (siteImportRoot) {
    siteImportRoot.unmount();
    siteImportRoot = null;
  }
  siteImportRoot = createRoot(host);
  siteImportRoot.render(
    <SiteImportErrorBoundary>
      <SiteImportPage />
    </SiteImportErrorBoundary>
  );
}

export function unmountSiteImportReact() {
  if (siteImportRoot) {
    siteImportRoot.unmount();
    siteImportRoot = null;
  }
}

// --- Saved Section Editor ---

let savedSectionEditorRoot: Root | null = null;
let savedSectionEditorHost: HTMLElement | null = null;

export function mountSavedSectionEditor(
  host: HTMLElement | null,
  props: {
    savedSectionId: string;
    savedSectionName: string;
    savedSectionUpdatedAt?: string;
    initialSection: unknown;
    cellModules: unknown[];
    onClose: () => void;
    onSaved: () => void;
  }
) {
  if (!host) return;
  if (savedSectionEditorRoot) {
    savedSectionEditorRoot.unmount();
  }
  savedSectionEditorHost = host;
  savedSectionEditorRoot = createRoot(host);
  savedSectionEditorRoot.render(
    <SavedSectionEditorModal
      savedSectionId={props.savedSectionId}
      savedSectionName={props.savedSectionName}
      savedSectionUpdatedAt={props.savedSectionUpdatedAt}
      initialSection={props.initialSection as Parameters<typeof SavedSectionEditorModal>[0]["initialSection"]}
      cellModules={props.cellModules as Parameters<typeof SavedSectionEditorModal>[0]["cellModules"]}
      onClose={props.onClose}
      onSaved={props.onSaved}
    />
  );
}

export function unmountSavedSectionEditor() {
  if (savedSectionEditorRoot) {
    savedSectionEditorRoot.unmount();
    savedSectionEditorRoot = null;
  }
  savedSectionEditorHost = null;
}

/*
 * The standard theme colour field, for the vanilla admin screens (task
 * 86bbzxg9c). The CRM form editor lives in public/js and grew its own swatch
 * row; Dane asked for "our standard selector that provides links directly to
 * the theme colors, like we use elsewhere". One root per host, so several
 * fields on one screen are independent; calling mount again re-renders with
 * the new props rather than stacking roots.
 */
type ThemeColorFieldBridgeProps = {
  value: string;
  onChange: (hex: string) => void;
  themeColors?: Array<{ label: string; hex: string }>;
  fallback?: string;
  dialogLabel?: string;
  opacity?: number;
  onChangeOpacity?: (opacity: number) => void;
  onClear?: () => void;
};

const themeColorFieldRoots = new Map<HTMLElement, Root>();

export function mountThemeColorField(host: HTMLElement | null, props: ThemeColorFieldBridgeProps) {
  if (!host) return;
  let root = themeColorFieldRoots.get(host);
  if (!root) {
    root = createRoot(host);
    themeColorFieldRoots.set(host, root);
  }
  root.render(<BuilderThemeColorField {...props} />);
}

export function unmountThemeColorField(host: HTMLElement | null) {
  if (!host) return;
  const root = themeColorFieldRoots.get(host);
  if (root) {
    root.unmount();
    themeColorFieldRoots.delete(host);
  }
}

declare global {
  interface Window {
    ThemeColorFieldReact: {
      mount: typeof mountThemeColorField;
      unmount: typeof unmountThemeColorField;
    };
    BuilderReact: {
      mount: typeof mountBuilderReact;
      unmount: typeof unmountBuilderReact;
      mountPreview: typeof mountBuilderPreview;
      mountPublicSite: typeof mountPublicSite;
    };
    __SITE_CONFIG__?: { projectId?: string; projectName?: string };
    ThemesReact: {
      mount: typeof mountThemesReact;
      unmount: typeof unmountThemesReact;
    };
    FormsReact: {
      mount: typeof mountFormsReact;
      unmount: typeof unmountFormsReact;
    };
    ModuleClassesReact: {
      mount: typeof mountModuleClassesReact;
      unmount: typeof unmountModuleClassesReact;
    };
    ExtensionsReact: {
      mount: typeof mountExtensionsReact;
      unmount: typeof unmountExtensionsReact;
      openItem: typeof openExtensionItemReact;
    };
    PopulateTitlesReact: {
      mount: typeof mountPopulateTitlesReact;
      unmount: typeof unmountPopulateTitlesReact;
    };
    SeoAltTextReact: {
      mount: typeof mountSeoAltTextReact;
      unmount: typeof unmountSeoAltTextReact;
    };
    AgentsReact: {
      mount: typeof mountAgentsReact;
      unmount: typeof unmountAgentsReact;
    };
    SavedSectionEditorReact: {
      mount: typeof mountSavedSectionEditor;
      unmount: typeof unmountSavedSectionEditor;
    };
    SiteImportReact: {
      mount: typeof mountSiteImportReact;
      unmount: typeof unmountSiteImportReact;
    };
    PageDeleteReact: {
      confirm: typeof confirmPageDelete;
    };
  }
}

window.ThemeColorFieldReact = {
  mount: mountThemeColorField,
  unmount: unmountThemeColorField,
};

window.BuilderReact = {
  mount: mountBuilderReact,
  unmount: unmountBuilderReact,
  mountPreview: mountBuilderPreview,
  mountPublicSite,
};

window.ThemesReact = {
  mount: mountThemesReact,
  unmount: unmountThemesReact,
};

window.FormsReact = {
  mount: mountFormsReact,
  unmount: unmountFormsReact,
};

window.ModuleClassesReact = {
  mount: mountModuleClassesReact,
  unmount: unmountModuleClassesReact,
};

window.ExtensionsReact = {
  mount: mountExtensionsReact,
  unmount: unmountExtensionsReact,
  openItem: openExtensionItemReact,
};

window.PopulateTitlesReact = {
  mount: mountPopulateTitlesReact,
  unmount: unmountPopulateTitlesReact,
};

window.SeoAltTextReact = {
  mount: mountSeoAltTextReact,
  unmount: unmountSeoAltTextReact,
};

window.AgentsReact = {
  mount: mountAgentsReact,
  unmount: unmountAgentsReact,
};

window.SavedSectionEditorReact = {
  mount: mountSavedSectionEditor,
  unmount: unmountSavedSectionEditor,
};

window.SiteImportReact = {
  mount: mountSiteImportReact,
  unmount: unmountSiteImportReact,
};

// Builder › Pages (the frozen vanilla table) asks this before deleting, so the
// warning about links still pointing at the page is the same one the React
// page list shows (task 86bcxn69z).
window.PageDeleteReact = {
  confirm: confirmPageDelete,
};

/**
 * "Shared with this project" on the Templates page (task 86bcu6ubh). Its host
 * sits in the page markup permanently (src/pages/builder.html), so it mounts
 * once when the bundle loads rather than waiting for public/js — which is
 * frozen — to learn a new mount call. The group fetches nothing until opened.
 */
function mountSharedPageTemplatesOnLoad() {
  const host = document.getElementById('builderReactRootSharedPageTemplates');
  if (!host || host.dataset.mounted === '1') return;
  host.dataset.mounted = '1';
  createRoot(host).render(<BuilderSharedPageTemplatesIsland />);
}

/**
 * "Shared by Project" on the Pages screen (task 86bcw3m94). Same reasoning as
 * above: its host is permanent markup, so it mounts once on load. It renders
 * nothing unless another project shares at least one page with this one.
 */
function mountSharedPagesOnLoad() {
  const host = document.getElementById('builderReactRootSharedPages');
  if (!host || host.dataset.mounted === '1') return;
  host.dataset.mounted = '1';
  createRoot(host).render(<BuilderSharedPagesIsland />);
}

/**
 * "This site has no Page Not Found page" on the Pages screen (SC-932). Same
 * reasoning again: permanent markup, mounted once on load, and it renders
 * nothing unless the project lacks a Public page at `page-not-found`.
 */
function mountNotFoundPageNoticeOnLoad() {
  const host = document.getElementById('builderReactRootNotFoundPage');
  if (!host || host.dataset.mounted === '1') return;
  host.dataset.mounted = '1';
  createRoot(host).render(<BuilderNotFoundPageIsland />);
}

/**
 * Assets › Context (ticket SC-808). Mounted from THIS bundle, not from
 * react-entry.js the way Fonts is, because it uses the Builder's rich-text
 * editor and this bundle already carries it: mounting from public/bundle.js
 * would have shipped a second copy of the editor (1.73MB -> 2.92MB, measured)
 * to every admin page. Its host is permanent markup (src/pages/assets.html),
 * so it mounts once on load; it reads nothing until its page is shown.
 */
function mountContextManagerOnLoad() {
  const host = document.getElementById('assetsContextReactRoot');
  if (!host || host.dataset.mounted === '1') return;
  host.dataset.mounted = '1';
  createRoot(host).render(<ContextManager />);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountSharedPageTemplatesOnLoad, { once: true });
  document.addEventListener('DOMContentLoaded', mountSharedPagesOnLoad, { once: true });
  document.addEventListener('DOMContentLoaded', mountNotFoundPageNoticeOnLoad, { once: true });
  document.addEventListener('DOMContentLoaded', mountContextManagerOnLoad, { once: true });
} else {
  mountSharedPageTemplatesOnLoad();
  mountSharedPagesOnLoad();
  mountNotFoundPageNoticeOnLoad();
  mountContextManagerOnLoad();
}
