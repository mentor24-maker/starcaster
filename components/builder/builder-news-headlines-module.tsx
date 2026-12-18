"use client";

import { useEffect, useRef, useState } from "react";
import { resolveSessionProjectId } from "@/lib/adapters/starcaster-app";
import { builderAdminFetch } from "@/lib/builder-admin-fetch";
import {
  emptyHeadlinesMessage,
  filterHeadlines,
  newsTopics,
  speechAvailable,
  speechText,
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
  const showSearch = settings.showSearch === "true";
  const showTopicMenu = settings.showTopicMenu === "true";
  const showListen = settings.showListen === "true";
  const [query, setQuery] = useState("");
  const [topicFilter, setTopicFilter] = useState("");
  const [speakingKey, setSpeakingKey] = useState("");
  const [canSpeak, setCanSpeak] = useState(false);
  // The utterance being read now. Events from any other (one just cancelled,
  // reporting late) must not touch the button of the one that replaced it.
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  useEffect(() => {
    setCanSpeak(speechAvailable());
    return () => { try { window.speechSynthesis?.cancel(); } catch { /* no speech */ } };
  }, []);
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

  const loaded = load.state === "ready" ? load.items.slice(0, count) : [];
  const topics = newsTopics(loaded);
  const activeTopic = topics.includes(topicFilter) ? topicFilter : "";
  const items = filterHeadlines(loaded, showSearch ? query : "", showTopicMenu ? activeTopic : "");

  const stopSpeaking = () => {
    utteranceRef.current = null;
    try { window.speechSynthesis?.cancel(); } catch { /* no speech */ }
    setSpeakingKey("");
  };

  // A headline that leaves the list (search or topic hid it) takes its Stop
  // button with it, so the voice must stop too rather than read on unseen.
  const visibleKeys = items.map((item) => `${item.link}|${item.source}`).join("\n");
  useEffect(() => {
    if (speakingKey && !visibleKeys.split("\n").includes(speakingKey)) stopSpeaking();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKeys, speakingKey]);

  const listen = (item: NewsHeadline, key: string) => {
    if (speakingKey === key) { stopSpeaking(); return; }
    try {
      const synth = window.speechSynthesis;
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(speechText(item));
      const finished = () => {
        if (utteranceRef.current !== utterance) return;
        utteranceRef.current = null;
        setSpeakingKey("");
      };
      utterance.onend = finished;
      utterance.onerror = finished;
      utteranceRef.current = utterance;
      setSpeakingKey(key);
      synth.speak(utterance);
    } catch {
      stopSpeaking();
    }
  };

  // In the Builder the module sits inside a card that opens its settings when
  // clicked; the search box, menu and Listen buttons must not trigger that.
  const keepInside = {
    onClick: (event: { stopPropagation: () => void }) => event.stopPropagation(),
    onKeyDown: (event: { stopPropagation: () => void }) => event.stopPropagation()
  };

  // A live page shows the module or nothing: no loading text, no notes.
  if (liveSite && loaded.length === 0) return null;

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
      {load.state === "ready" ? load.problems.map((problem, index) => (
        <BuilderOnlyNote key={`${index}|${problem.url}`} liveSite={liveSite}>{`${problem.source}: ${problem.reason}`}</BuilderOnlyNote>
      )) : null}
      {loaded.length > 0 && (showSearch || (showTopicMenu && topics.length > 0)) ? (
        <div className="builder-news-headlines-controls" {...keepInside}>
          {showSearch ? (
            <input
              type="search"
              className="builder-news-headlines-search"
              aria-label="Search headlines"
              placeholder="Search headlines"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          ) : null}
          {showTopicMenu && topics.length > 0 ? (
            <select
              className="builder-news-headlines-topic-menu"
              aria-label="Filter by topic"
              value={activeTopic}
              onChange={(event) => setTopicFilter(event.target.value)}
            >
              <option value="">All topics</option>
              {topics.map((topic) => <option key={topic} value={topic}>{topic}</option>)}
            </select>
          ) : null}
        </div>
      ) : null}
      {loaded.length > 0 && items.length === 0 ? (
        <p className="builder-news-headlines-empty" role="status">
          {emptyHeadlinesMessage(showSearch ? query : "", showTopicMenu ? activeTopic : "")}
        </p>
      ) : null}
      {items.length > 0 ? (
        <ul className="builder-news-headlines-list" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {items.map((item) => {
            const when = showTime ? timeAgo(item.publishedAt) : "";
            const meta = [showSource ? item.source : "", when].filter(Boolean).join(" · ");
            const itemKey = `${item.link}|${item.source}`;
            const speaking = speakingKey === itemKey;
            return (
              <li key={itemKey} className="builder-news-headlines-item">
                {showTopic && item.topic ? <span className="builder-news-headlines-topic">{item.topic}</span> : null}
                <a className="builder-news-headlines-title" href={item.link} target="_blank" rel="noopener noreferrer">{item.title}</a>
                {meta ? <span className="builder-news-headlines-meta">{meta}</span> : null}
                {showExcerpt && item.excerpt ? <p className="builder-news-headlines-excerpt">{item.excerpt}</p> : null}
                {showListen && canSpeak ? (
                  <button
                    type="button"
                    className="builder-news-headlines-listen"
                    aria-label={`${speaking ? "Stop reading" : "Listen to"}: ${item.title}`}
                    onKeyDown={keepInside.onKeyDown}
                    onClick={(event) => { event.stopPropagation(); listen(item, itemKey); }}
                  >
                    {speaking ? "Stop" : "Listen"}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
