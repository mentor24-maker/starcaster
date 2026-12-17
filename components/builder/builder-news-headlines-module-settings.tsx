"use client";

import type { BuilderTemplateModule } from "@/lib/builder-template";
import { BuilderModuleField, BuilderModuleFieldStrip } from "./builder-module-field";
import {
  NEWS_MAX_COUNT,
  NEWS_MAX_FEEDS,
  newsColumns,
  newsCount,
  parseNewsFeeds,
  serializeNewsFeeds,
  type NewsFeed
} from "@/lib/news-headlines";

type Props = {
  module: BuilderTemplateModule;
  onUpdateModule: (updater: (current: BuilderTemplateModule) => BuilderTemplateModule) => void;
};

/**
 * Settings for News Headlines (SC-1113): the feed list (address, source name,
 * optional topic), how many headlines, columns, and four on/off switches.
 * The feed list is kept as one JSON string in the module's settings.
 */
export function BuilderNewsHeadlinesModuleSettings({ module, onUpdateModule }: Props) {
  const feeds = parseNewsFeeds(module.settings.feeds);

  const set = (key: string, value: string) =>
    onUpdateModule((current) => ({ ...current, settings: { ...current.settings, [key]: value } }));
  const setFeeds = (next: NewsFeed[]) => set("feeds", serializeNewsFeeds(next));
  const editFeed = (index: number, patch: Partial<NewsFeed>) =>
    setFeeds(feeds.map((feed, i) => (i === index ? { ...feed, ...patch } : feed)));

  const toggle = (key: string, label: string) => (
    <BuilderModuleField label={label} width="check">
      <input
        type="checkbox"
        aria-label={label}
        checked={module.settings[key] !== "false"}
        onChange={(event) => set(key, event.target.checked ? "true" : "false")}
      />
    </BuilderModuleField>
  );

  return (
    <div className="builder-news-headlines-settings">
      <strong>News Feeds</strong>
      {feeds.length === 0 ? (
        <p className="builder-news-headlines-settings__hint">
          No feeds yet. Add the address of an RSS or Atom feed, such as https://feeds.bbci.co.uk/news/rss.xml
        </p>
      ) : null}
      {feeds.map((feed, index) => (
        <BuilderModuleFieldStrip key={index}>
          <BuilderModuleField label="Feed Address" width="text-md">
            <input
              type="url"
              aria-label={`Feed ${index + 1} address`}
              placeholder="RSS or Atom address"
              value={feed.url}
              onChange={(event) => editFeed(index, { url: event.target.value })}
            />
          </BuilderModuleField>
          <BuilderModuleField label="Source Name" width="text-md">
            <input
              type="text"
              aria-label={`Feed ${index + 1} source name`}
              placeholder="e.g. BBC"
              value={feed.source}
              onChange={(event) => editFeed(index, { source: event.target.value })}
            />
          </BuilderModuleField>
          <BuilderModuleField label="Topic" width="text-md">
            <input
              type="text"
              aria-label={`Feed ${index + 1} topic`}
              placeholder="Optional"
              value={feed.topic}
              onChange={(event) => editFeed(index, { topic: event.target.value })}
            />
          </BuilderModuleField>
          <BuilderModuleField label="Remove" width="auto">
            <button type="button" aria-label={`Remove feed ${index + 1}`} onClick={() => setFeeds(feeds.filter((_, i) => i !== index))}>
              Remove
            </button>
          </BuilderModuleField>
        </BuilderModuleFieldStrip>
      ))}
      <BuilderModuleFieldStrip>
        <BuilderModuleField label="Feeds" width="auto">
          <button
            type="button"
            disabled={feeds.length >= NEWS_MAX_FEEDS}
            onClick={() => setFeeds([...feeds, { url: "", source: "", topic: "" }])}
          >
            Add Feed
          </button>
        </BuilderModuleField>
      </BuilderModuleFieldStrip>

      <BuilderModuleFieldStrip>
        <BuilderModuleField label="How Many Headlines" width="num">
          <input
            type="number"
            min={1}
            max={NEWS_MAX_COUNT}
            value={newsCount(module.settings.count)}
            onChange={(event) => set("count", String(newsCount(event.target.value)))}
          />
        </BuilderModuleField>
        <BuilderModuleField label="Columns" width="select-sm">
          <select value={String(newsColumns(module.settings.columns))} onChange={(event) => set("columns", event.target.value)}>
            {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </BuilderModuleField>
        {toggle("showSource", "Source")}
        {toggle("showTime", "Time")}
        {toggle("showTopic", "Topic")}
        {toggle("showExcerpt", "Excerpt")}
      </BuilderModuleFieldStrip>
    </div>
  );
}
