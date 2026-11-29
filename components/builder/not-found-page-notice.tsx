/**
 * The "this site has no Page Not Found page" notice (SC-932), and the one
 * request that makes the ready-made page.
 *
 * WHERE IT SHOWS: twice, from the same component, so the two cannot say
 * different things.
 *   - Builder › Pages (`#page=builderManagePagesPage`), the screen the Builder
 *     menu opens. That screen is the frozen vanilla table (public/js/builder.js),
 *     so the notice mounts on its own root above the table
 *     (`builderReactRootNotFoundPage`, src/pages/builder.html) — the same way
 *     "Shared by Project" does, with no edit to public/js.
 *   - The page list inside the Builder workspace (builder-page-list.tsx).
 *
 * WHEN it shows and WHAT the page holds are decided in
 * not-found-page-template.ts, where they are tested without a browser.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { readAdminJson } from "@/lib/admin-fetch";
import { builderAdminFetch } from "@/lib/builder-admin-fetch";
import type { BuilderPageRecord, BuilderThemeSummary } from "@/lib/builder-template";
import {
  NOT_FOUND_NOTICE_PAGES_URL,
  buildNotFoundPageCreateBody,
  decideNotFoundPageOffer,
  isPageListReread,
  type NotFoundPageOffer,
} from "./not-found-page-template";

/**
 * Make the draft through the ordinary page-create route. Resolves to the new
 * page; throws with the server's reason when nothing was created.
 */
export async function requestNotFoundPage(
  pages: readonly BuilderPageRecord[],
  defaultTheme: BuilderThemeSummary | null | undefined
): Promise<BuilderPageRecord> {
  const response = await builderAdminFetch("/api/admin/pages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildNotFoundPageCreateBody(pages, defaultTheme)),
  });
  const data = await readAdminJson<{ page?: BuilderPageRecord; error?: string }>(
    response,
    "Could not create the Page Not Found page."
  );
  if (!data.page?.id) throw new Error(data.error || "Could not create the Page Not Found page.");
  return data.page;
}

export function NotFoundPageNotice({
  offer,
  creating = false,
  disabled = false,
  error = "",
  onCreate,
  onOpen,
}: {
  offer: NotFoundPageOffer;
  creating?: boolean;
  disabled?: boolean;
  error?: string;
  /** Absent: the notice still explains, but offers no button. */
  onCreate?: () => void;
  onOpen: (pageId: string) => void;
}) {
  if (!offer.showNotice) return null;
  return (
    <div className="notice admin-notice builder-not-found-page-notice" data-not-found-offer={offer.kind} role="status">
      {offer.kind === "missing" ? (
        <>
          <p>
            This site has no Page Not Found page, so a wrong address shows a plain &ldquo;Page not found.&rdquo;
            line.
          </p>
          {onCreate ? (
            <button className="submit-button btn btn-primary" disabled={creating || disabled} onClick={onCreate} type="button">
              {creating ? "Creating…" : "Create Page Not Found page"}
            </button>
          ) : null}
        </>
      ) : (
        <>
          <p>
            This site has a Page Not Found page (&ldquo;{offer.page.name || "Page Not Found"}&rdquo;), but visitors
            cannot see it yet because it is {offer.visibility === "draft" ? "a Draft" : "Private"}, so a wrong
            address still shows a plain &ldquo;Page not found.&rdquo; line. Set it to Public and publish it to put
            it live.
          </p>
          <button className="submit-button btn" onClick={() => onOpen(offer.page.id)} type="button">
            Open it
          </button>
        </>
      )}
      {error ? <p className="builder-not-found-page-notice-error" role="alert">{error}</p> : null}
    </div>
  );
}

type AppBuilderBridge = {
  App?: { builder?: { refresh?: () => unknown; openPageEditorById?: (pageId: string) => Promise<unknown> } };
};

function appBuilder() {
  return (window as unknown as AppBuilderBridge).App?.builder;
}

/**
 * How long after a trigger to read. The table's own re-read replaces the
 * screen-shown fallback, so showing the screen costs ONE read, not two: the
 * vanilla screen re-reads its pages whenever it is shown, and that read
 * arrives well inside the fallback's wait.
 */
const AFTER_TABLE_READ_MS = 300;
const AFTER_SHOWN_FALLBACK_MS = 1500;

function screenIsShown(screenId: string): boolean {
  const screen = document.getElementById(screenId);
  return Boolean(screen && !screen.classList.contains("hidden"));
}

/**
 * The notice as mounted on Builder › Pages. It reads the project's pages and
 * themes itself, and ONLY when it could matter (SC-932 rework, after review
 * measured twelve full page downloads for one word typed in the filter, and two
 * on every app load):
 *   - never while the screen is hidden — the island mounts at app load, and a
 *     screen nobody opens costs nothing;
 *   - when the screen is shown;
 *   - when the table beside it re-reads its pages, which it does after every
 *     change to a page and never on a filter, sort or select-all
 *     (`isPageListReread`);
 *   - when the project changes while the screen is shown.
 */
export function BuilderNotFoundPageIsland({ screenId = "builderManagePagesPage" }: { screenId?: string }) {
  const [generation, setGeneration] = useState(0);
  const [pages, setPages] = useState<BuilderPageRecord[] | null>(null);
  const [themes, setThemes] = useState<BuilderThemeSummary[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const timerRef = useRef<number | undefined>(undefined);

  // One pending read at a time: a later trigger replaces an earlier one.
  const scheduleRead = useCallback(
    (delayMs: number) => {
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        if (screenIsShown(screenId)) setGeneration((n) => n + 1);
      }, delayMs);
    },
    [screenId]
  );

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  // Another project: what is held describes the old one, so drop it now.
  useEffect(() => {
    const onProjectChanged = () => {
      setPages(null);
      setError("");
      scheduleRead(AFTER_TABLE_READ_MS);
    };
    window.addEventListener("projectContext:session-changed", onProjectChanged);
    return () => window.removeEventListener("projectContext:session-changed", onProjectChanged);
  }, [scheduleRead]);

  // Shown: watch ONLY the screen's own class, never what is inside it, so a
  // table redraw is not a trigger.
  useEffect(() => {
    const screen = document.getElementById(screenId);
    if (!screen) return;
    let wasShown = screenIsShown(screenId);
    if (wasShown) scheduleRead(AFTER_SHOWN_FALLBACK_MS);
    const observer = new MutationObserver(() => {
      const shown = screenIsShown(screenId);
      if (shown && !wasShown) scheduleRead(AFTER_SHOWN_FALLBACK_MS);
      wasShown = shown;
    });
    observer.observe(screen, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [scheduleRead, screenId]);

  // The table re-read its pages: something about a page changed.
  useEffect(() => {
    if (typeof PerformanceObserver === "undefined") return;
    let observer: PerformanceObserver;
    try {
      observer = new PerformanceObserver((list) => {
        if (!screenIsShown(screenId)) return;
        if (list.getEntries().some((entry) => isPageListReread(entry.name))) scheduleRead(AFTER_TABLE_READ_MS);
      });
      observer.observe({ type: "resource" });
    } catch {
      return; // No resource timing here: the screen-shown read still keeps it current.
    }
    return () => observer.disconnect();
  }, [scheduleRead, screenId]);

  useEffect(() => {
    if (generation === 0) return;
    let cancelled = false;
    setError("");
    (async () => {
      try {
        const [pagesResponse, themesResponse] = await Promise.all([
          builderAdminFetch(NOT_FOUND_NOTICE_PAGES_URL, { cache: "no-store" }),
          builderAdminFetch("/api/admin/themes", { cache: "no-store" }),
        ]);
        const pagesData = await readAdminJson<{ pages?: BuilderPageRecord[] }>(pagesResponse, "Could not read this site's pages.");
        const themesData = await readAdminJson<{ themes?: BuilderThemeSummary[] }>(themesResponse, "Could not read this site's themes.").catch(
          () => ({ themes: [] as BuilderThemeSummary[] })
        );
        if (cancelled) return;
        setPages(pagesData.pages ?? []);
        setThemes(themesData.themes ?? []);
      } catch (e) {
        // No pages read means nothing to say: a notice built on a failed read
        // would offer to create a page that may already exist.
        if (!cancelled) setPages(null);
        console.warn("[page not found notice]", e instanceof Error ? e.message : e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [generation]);

  const open = useCallback((pageId: string) => {
    setError("");
    const opened = appBuilder()?.openPageEditorById?.(pageId);
    if (!opened) {
      setError("The page exists; open it from the table below.");
      return;
    }
    opened.catch((e) => setError(e instanceof Error ? e.message : "Could not open the page."));
  }, []);

  const create = useCallback(async () => {
    if (!pages || creating) return;
    setCreating(true);
    setError("");
    try {
      const page = await requestNotFoundPage(pages, themes[0] ?? null);
      setPages((current) => [...(current ?? []), page]);
      try {
        await appBuilder()?.refresh?.();
      } catch {
        // The page was created; the table shows it on the next visit.
      }
      open(page.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the Page Not Found page.");
    } finally {
      setCreating(false);
    }
  }, [creating, open, pages, themes]);

  if (!pages) return null;
  return (
    <NotFoundPageNotice
      creating={creating}
      error={error}
      offer={decideNotFoundPageOffer(pages)}
      onCreate={() => void create()}
      onOpen={open}
    />
  );
}
