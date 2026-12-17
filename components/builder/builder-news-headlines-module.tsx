"use client";

import { useEffect, useState } from "react";
import { resolveSessionProjectId } from "@/lib/adapters/starcaster-app";
import { builderAdminFetch } from "@/lib/builder-admin-fetch";
import {
  newsColumns,
  newsCount,
  parseNewsFeeds,
  timeAgo,
  type NewsHeadline,
  type NewsProblem
} from "@/lib/news-headlines";
import { BuilderOnlyNote } from "./builder-only-note";

/**
 * News Headlines (SC-1113): the newest headlines from feeds the site owner
 * chose, merged newest first. Our server reads the feeds (lib/newsFeeds.js).
 *
 * LIVE SITE: asks /api/public/news-headlines with the page and module ids; the
 * server reads the feed list from the module's SAVED settings, so no address
 * is ever sent from here. A feed that fails is simply missing, and when
 * nothing can be shown the module renders nothing at all (landmine 16).
 *
 * BUILDER: sends the unsaved feed list to the preview door and names each
 * feed that failed, inside BuilderOnlyNote.
 *
 * Every headline field arrives as plain text and is rendered as text.
 */

type Props = {
  moduleId: string;
  settings: Record<string, string>;
  projectId?: string;
  pageId?: string;
  liveSite?: boolean;
};

type Load =
  | { state: "loading" }
  | { state: "ready"; items: NewsHeadline[]; problems: NewsProblem[] }
  | { state: "error" };

export function NewsHeadlinesModule({ moduleId, settings, projectId = "", pageId = "", liveSite = false }: Props) {
  const feeds = parseNewsFeeds(settings.feeds);
  const count = newsCount(settings.count);
  const columns = newsColumns(settings.columns);
  const showSource = settings.showSource !== "false";
  const showTime = settings.showTime !== "false";
  const showTopic = settings.showTopic !== "false";
  const showExcerpt = settings.showExcerpt !== "false";
  const feedKey = JSON.stringify(feeds.map((f) => [f.url, f.source, f.topic]));
  const [load, setLoad] = useState<Load>({ state: "loading" });

  useEffect(() => {
    let cancelled = false;
    const done = (next: Load) => { if (!cancelled) setLoad(next); };

    if (liveSite) {
      const project = projectId || resolveSessionProjectId();
      const params = new URLSearchParams({ projectId: project, pageId, moduleId });
      fetch(`/api/public/news-headlines?${params.toString()}`, { credentials: "include" })
        .then((res) => res.json().catch(() => null))
        .then((body) => {
          const items = body?.data?.items;
          done(body?.ok && Array.isArray(items) ? { state: "ready", items, problems: [] } : { state: "error" });
        })
        .catch(() => done({ state: "error" }));
    } else if (!feeds.length) {
      done({ state: "ready", items: [], problems: [] });
    } else {
      builderAdminFetch("/api/admin/news-headlines", {
        method: "POST",
        body: JSON.stringify({ feeds, count })
      })
        .then((res) => res.json().catch(() => null))
        .then((body) => {
          const data = body?.data ?? body;
          done(data && Array.isArray(data.items)
            ? { state: "ready", items: data.items, problems: Array.isArray(data.problems) ? data.problems : [] }
            : { state: "error" });
        })
        .catch(() => done({ state: "error" }));
    }
    return () => { cancelled = true; };
    // feedKey stands for `feeds`, which is a new array every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSite, projectId, pageId, moduleId, feedKey, count]);

  const items = load.state === "ready" ? load.items.slice(0, count) : [];

  // A live page shows the module or nothing: no loading text, no notes.
  if (liveSite && items.length === 0) return null;

  return (
    <section className="builder-news-headlines" aria-label="News headlines">
      {load.state === "loading" ? (
        <BuilderOnlyNote liveSite={liveSite}>Reading the news feeds…</BuilderOnlyNote>
      ) : null}
      {load.state === "error" ? (
        <BuilderOnlyNote liveSite={liveSite}>The headlines could not be loaded just now. Try again in a moment.</BuilderOnlyNote>
      ) : null}
      {load.state === "ready" && !feeds.length ? (
        <BuilderOnlyNote liveSite={liveSite}>Add a news feed address in this module&apos;s settings to show headlines.</BuilderOnlyNote>
      ) : null}
      {load.state === "ready" ? load.problems.map((problem) => (
        <BuilderOnlyNote key={problem.url} liveSite={liveSite}>{`${problem.source}: ${problem.reason}`}</BuilderOnlyNote>
      )) : null}
      {items.length > 0 ? (
        <ul className="builder-news-headlines-list" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {items.map((item) => {
            const when = showTime ? timeAgo(item.publishedAt) : "";
            const meta = [showSource ? item.source : "", when].filter(Boolean).join(" · ");
            return (
              <li key={`${item.link}|${item.source}`} className="builder-news-headlines-item">
                {showTopic && item.topic ? <span className="builder-news-headlines-topic">{item.topic}</span> : null}
                <a className="builder-news-headlines-title" href={item.link} target="_blank" rel="noopener noreferrer">{item.title}</a>
                {meta ? <span className="builder-news-headlines-meta">{meta}</span> : null}
                {showExcerpt && item.excerpt ? <p className="builder-news-headlines-excerpt">{item.excerpt}</p> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

/** The Builder card thumbnail: a still sample, no fetch. */
export function NewsHeadlinesSample() {
  return (
    <div className="builder-news-headlines builder-news-headlines--sample" aria-hidden="true">
      {["First headline", "Second headline", "Third headline"].map((t) => (
        <div key={t} className="builder-news-headlines-item">
          <span className="builder-news-headlines-title">{t}</span>
          <span className="builder-news-headlines-meta">Source · 2 hours ago</span>
        </div>
      ))}
    </div>
  );
}
