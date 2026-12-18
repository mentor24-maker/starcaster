"use client";

import { Fragment } from "react";
import type { BuilderTemplateModule } from "@/lib/builder-template";
import { BuilderModuleField } from "./builder-module-field";
import { BuilderSchemaModuleSettings, type BuilderSettingsSchema } from "./builder-settings-schema";
import {
  NEWS_MAX_COUNT,
  NEWS_MAX_FEEDS,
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
 *
 * Built on the schema generator, with the feed list as a bare item manager on
 * the lattice (`data-lattice-pairs`), the way Author Bio's social links are.
 * The first version laid raw field strips out by hand and the labels printed
 * over the neighbouring boxes.
 */
const RENDERS_VIA = "NewsHeadlinesModule (builder-news-headlines-module.tsx)";

export function BuilderNewsHeadlinesModuleSettings({ module, onUpdateModule }: Props) {
  const feeds = parseNewsFeeds(module.settings.feeds);

  // Build the next list from the module as the updater receives it, not from
  // the list captured at render, so two quick edits cannot undo each other.
  const changeFeeds = (change: (list: NewsFeed[]) => NewsFeed[]) =>
    onUpdateModule((current) => ({
      ...current,
      settings: { ...current.settings, feeds: serializeNewsFeeds(change(parseNewsFeeds(current.settings.feeds))) }
    }));
  const editFeed = (index: number, patch: Partial<NewsFeed>) =>
    changeFeeds((list) => list.map((feed, i) => (i === index ? { ...feed, ...patch } : feed)));

  const show = (key: string, label: string, fallback = "true") => ({
    key,
    label,
    width: "check" as const,
    control: "checkbox" as const,
    trueValue: "true",
    falseValue: "false",
    fallback,
    rendersVia: RENDERS_VIA
  });

  const schema: BuilderSettingsSchema = {
    axes: [
      {
        title: "Content",
        strips: [
          [
            {
              key: "feeds",
              label: "News Feeds",
              width: "full",
              control: "custom",
              bare: true,
              render: () => (
                <>
                  <div className="builder-schema-group-title">News feeds</div>
                  {feeds.length === 0 ? (
                    <p className="builder-news-headlines-settings__hint">
                      No feeds yet. Add the address of an RSS or Atom feed, such as https://feeds.bbci.co.uk/news/rss.xml
                    </p>
                  ) : null}
                  <div className="builder-cards-panel-fields builder-cards-panel-fields--stacked" data-lattice-pairs="1">
                    {feeds.map((feed, index) => (
                      <Fragment key={index}>
                        <div className="builder-card-editor-head">
                          <span className="builder-card-editor-name">{feed.source || `Feed ${index + 1}`}</span>
                          <div className="builder-item-grid-actions">
                            <button
                              type="button"
                              className="builder-icon-button builder-icon-button-danger"
                              onClick={() => changeFeeds((list) => list.filter((_, i) => i !== index))}
                              aria-label={`Remove feed ${index + 1}`}
                              title="Remove"
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                        <BuilderModuleField label="Address" width="text-md" className="builder-card-field--a">
                          <input
                            type="text"
                            aria-label={`Feed ${index + 1} address`}
                            placeholder="RSS or Atom address"
                            value={feed.url}
                            onChange={(event) => editFeed(index, { url: event.target.value })}
                          />
                        </BuilderModuleField>
                        <BuilderModuleField label="Source" width="text-md" className="builder-card-field--b">
                          <input
                            type="text"
                            aria-label={`Feed ${index + 1} source name`}
                            placeholder="e.g. BBC"
                            value={feed.source}
                            onChange={(event) => editFeed(index, { source: event.target.value })}
                          />
                        </BuilderModuleField>
                        <BuilderModuleField label="Topic" width="text-md" className="builder-card-field--b">
                          <input
                            type="text"
                            aria-label={`Feed ${index + 1} topic`}
                            placeholder="Optional"
                            value={feed.topic}
                            onChange={(event) => editFeed(index, { topic: event.target.value })}
                          />
                        </BuilderModuleField>
                      </Fragment>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={feeds.length >= NEWS_MAX_FEEDS}
                    onClick={() => changeFeeds((list) => [...list, { url: "", source: "", topic: "" }])}
                  >
                    Add Feed
                  </button>
                </>
              )
            }
          ]
        ]
      },
      {
        title: "Structure",
        strips: [
          [
            {
              key: "count",
              label: "How Many Headlines",
              width: "num",
              control: "number",
              min: 1,
              max: NEWS_MAX_COUNT,
              fallback: "6",
              rendersVia: RENDERS_VIA
            },
            {
              key: "columns",
              label: "Columns",
              width: "select-sm",
              control: "select",
              fallback: "3",
              options: [1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) })),
              rendersVia: RENDERS_VIA
            }
          ],
          [
            show("showSource", "Source"),
            show("showTime", "Time"),
            show("showTopic", "Topic"),
            show("showExcerpt", "Excerpt")
          ],
          [
            show("showSearch", "Search Box", "false"),
            show("showTopicMenu", "Topic Menu", "false"),
            show("showListen", "Listen Buttons", "false")
          ]
        ]
      }
    ]
  };

  return (
    <div className="builder-news-headlines-settings">
      <BuilderSchemaModuleSettings schema={schema} module={module} onUpdateModule={onUpdateModule} />
    </div>
  );
}
