"use client";

import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { BuilderTemplateModule } from "@/lib/builder-template";
import { builderAdminFetch } from "@/lib/builder-admin-fetch";
import { BuilderModuleField } from "./builder-module-field";
import { BuilderNumberSelectControl } from "./builder-inline-number-select";
import { BuilderWordCloudDiscovery } from "./builder-word-cloud-discovery";
import { BuilderSchemaModuleSettings, type BuilderSettingsSchema } from "./builder-settings-schema";
import {
  WORD_CLOUD_ARRANGEMENTS,
  WORD_CLOUD_COLORS_MAX,
  WORD_CLOUD_FONTS,
  WORD_CLOUD_ROTATIONS,
  WORD_CLOUD_SPACINGS,
  WORD_CLOUD_WEIGHT_MAX,
  WORD_CLOUD_WEIGHT_MIN,
  WORD_CLOUD_WEIGHT_PLAIN,
  WORD_CLOUD_DISCOVERY_DEFAULT,
  WORD_CLOUD_WORDS_MAX,
  WORD_CLOUD_WORD_MAX,
  addWordCloudKeywords,
  applyWordCloudWeights,
  newWordCloudWordId,
  parseWordCloudWords,
  requestWordCloudWeights,
  serializeWordCloudColors,
  serializeWordCloudWords,
  wordCloudFontWeight,
  wordCloudSettings,
  type WordCloudWord
} from "@/lib/word-cloud";

type Props = {
  module: BuilderTemplateModule;
  onUpdateModule: (updater: (current: BuilderTemplateModule) => BuilderTemplateModule) => void;
};

// The four tabs (SC-1151), in the order WaveCenter shows them. Each tab is one axis of the schema,
// in the same order, so the tab at position N shows the column at position N.
const TABS = [
  { key: "keywords", label: "Keywords" },
  { key: "discovery", label: "Discovery" },
  { key: "settings", label: "Settings" },
  { key: "style", label: "Style" }
] as const;
type TabKey = (typeof TABS)[number]["key"];

const RENDERS_VIA = "WordCloudModule (builder-word-cloud-module.tsx)";
const WEIGHTS = Array.from({ length: WORD_CLOUD_WEIGHT_MAX - WORD_CLOUD_WEIGHT_MIN + 1 }, (_, i) => WORD_CLOUD_WEIGHT_MIN + i);

/**
 * Settings for the Word cloud (SC-1147): the words with their weights (added,
 * removed, reordered or pasted in bulk) and the look. The words and colours
 * are each one JSON string in the module's settings; the limits and the
 * paste rules are lib/builder-client/word-cloud.ts's.
 */
export function BuilderWordCloudModuleSettings({ module, onUpdateModule }: Props) {
  const cloud = wordCloudSettings(module.settings, { asTyped: true });
  const [tab, setTab] = useState<TabKey>("keywords");
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const idBase = useId();
  const [howMany, setHowMany] = useState(String(WORD_CLOUD_DISCOVERY_DEFAULT));
  const [pasted, setPasted] = useState("");
  const [pasteProblem, setPasteProblem] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestProblem, setSuggestProblem] = useState<string | null>(null);
  // An answer that lands after the panel has closed must not change the weights behind it.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const font = WORD_CLOUD_FONTS.find((f) => f.name === cloud.font) ?? WORD_CLOUD_FONTS[0];

  // Build from the module as the updater receives it, so two quick edits cannot undo each other.
  const changeWords = (edit: (list: WordCloudWord[]) => WordCloudWord[]) =>
    onUpdateModule((current) => ({
      ...current,
      settings: { ...current.settings, words: serializeWordCloudWords(edit(wordCloudSettings(current.settings, { asTyped: true }).words)) }
    }));
  // By id, never by position, so a late edit after a reorder cannot land on a neighbour.
  const editWord = (id: string, patch: Partial<WordCloudWord>) =>
    changeWords((list) => list.map((w) => (w.id === id ? { ...w, ...patch } : w)));
  const move = (index: number, by: number) =>
    changeWords((list) => {
      const to = index + by;
      if (to < 0 || to >= list.length) return list;
      const next = list.slice();
      [next[index], next[to]] = [next[to], next[index]];
      return next;
    });
  const changeColors = (edit: (list: string[]) => string[]) =>
    onUpdateModule((current) => ({
      ...current,
      settings: { ...current.settings, colors: serializeWordCloudColors(edit(wordCloudSettings(current.settings).colors)) }
    }));

  function addPasted(replace: boolean) {
    const read = parseWordCloudWords(pasted);
    if ("problem" in read) return setPasteProblem(`${read.problem} No words were added.`);
    const base = replace ? [] : cloud.words;
    if (base.length + read.words.length > WORD_CLOUD_WORDS_MAX) {
      return setPasteProblem(
        `That would make ${base.length + read.words.length} words, and a cloud holds at most ${WORD_CLOUD_WORDS_MAX}. No words were added.`
      );
    }
    changeWords((list) => {
      const next = replace ? [] : list.slice();
      for (const w of read.words) next.push({ id: newWordCloudWordId(next), ...w });
      return next;
    });
    setPasted("");
    setPasteProblem(null);
  }

  // SC-1148: the AI proposes a weight for every word; the boxes are only filled, never saved here.
  async function suggestWeights() {
    // A blank row is never drawn, so it is never sent; the rest are matched back by id.
    const sent = cloud.words.filter((w) => w.text.trim());
    if (sent.length === 0) return setSuggestProblem("Type at least one word first, so there is something to weigh.");
    setSuggesting(true);
    setSuggestProblem(null);
    const answer = await requestWordCloudWeights(sent.map((w) => w.text), builderAdminFetch);
    if (!open.current) return;
    setSuggesting(false);
    if (!answer.ok) return setSuggestProblem(answer.error);
    // By id, over the words as they are now, so a late answer cannot undo a removal.
    changeWords((list) => {
      const weightOf = new Map(applyWordCloudWeights(sent, answer.weights).map((w) => [w.id, w.weight]));
      return list.map((w) => (weightOf.has(w.id) ? { ...w, weight: weightOf.get(w.id)! } : w));
    });
  }

  // SC-1149: ticked keywords join the cloud. Judged on the words as shown, applied by the updater
  // on the words as they are by then; the same rule both times, so the two cannot disagree.
  function addKeywords(texts: string[]): string | null {
    const result = addWordCloudKeywords(cloud.words, texts);
    if ("problem" in result) return result.problem;
    changeWords((list) => {
      const next = addWordCloudKeywords(list, texts);
      return "words" in next ? next.words : list;
    });
    return null;
  }

  const schema: BuilderSettingsSchema = {
    // The module's own Label, Background, margins and so on belong with the look, so they sit on
    // the Style tab (the last of the four axes), not under Keywords.
    chromeAxis: TABS.length - 1,
    axes: [
      {
        title: "Keywords",
        strips: [
          [
            {
              key: "words",
              label: "Words and Weights",
              width: "full",
              control: "custom",
              bare: true,
              render: () => (
                <>
                  <div className="builder-schema-group-title">Words and weights</div>
                  {cloud.words.length === 0 ? (
                    <p className="builder-word-cloud-settings__hint">No words yet. Add one, or paste a list below.</p>
                  ) : null}
                  <div className="builder-cards-panel-fields builder-cards-panel-fields--stacked" data-lattice-pairs="1">
                    {cloud.words.map((word, index) => (
                      <Fragment key={word.id}>
                        <div className="builder-card-editor-head">
                          <span className="builder-card-editor-name">Word {index + 1}</span>
                          <div className="builder-item-grid-actions">
                            <button type="button" className="builder-icon-button" onClick={() => move(index, -1)} disabled={suggesting || index === 0} aria-label={`Move word ${index + 1} up`} title="Move up">↑</button>
                            <button type="button" className="builder-icon-button" onClick={() => move(index, 1)} disabled={suggesting || index === cloud.words.length - 1} aria-label={`Move word ${index + 1} down`} title="Move down">↓</button>
                            <button type="button" className="builder-icon-button builder-icon-button-danger" disabled={suggesting} onClick={() => changeWords((list) => list.filter((w) => w.id !== word.id))} aria-label={`Remove word ${index + 1}`} title="Remove">✕</button>
                          </div>
                        </div>
                        <BuilderModuleField label="Word" width="text-md" className="builder-card-field--a">
                          <input
                            type="text"
                            aria-label={`Word ${index + 1} text`}
                            maxLength={WORD_CLOUD_WORD_MAX}
                            value={word.text}
                            disabled={suggesting}
                            onChange={(event) => editWord(word.id, { text: event.target.value })}
                          />
                        </BuilderModuleField>
                        <BuilderModuleField label="Weight" width="select-sm" className="builder-card-field--b">
                          <select
                            aria-label={`Weight of word ${index + 1}`}
                            value={String(word.weight)}
                            disabled={suggesting}
                            onChange={(event) => editWord(word.id, { weight: Number(event.target.value) })}
                          >
                            {WEIGHTS.map((w) => (
                              <option key={w} value={w}>{w}</option>
                            ))}
                          </select>
                        </BuilderModuleField>
                      </Fragment>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={suggesting || cloud.words.length >= WORD_CLOUD_WORDS_MAX}
                    onClick={() =>
                      changeWords((list) => [...list, { id: newWordCloudWordId(list), text: "", weight: WORD_CLOUD_WEIGHT_PLAIN }])
                    }
                  >
                    Add Word
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={suggesting || cloud.words.length === 0}
                    onClick={suggestWeights}
                  >
                    {suggesting ? "Suggesting Weights…" : "Suggest Weights With AI"}
                  </button>
                  {suggesting ? <p className="builder-word-cloud-settings__hint" role="status">The AI is working out a weight for each word. The fields are locked until it answers.</p> : null}
                  {suggestProblem ? <p className="builder-word-cloud-settings__problem" role="alert">{suggestProblem}</p> : null}
                  <p className="builder-word-cloud-settings__hint">
                    A weight runs from {WORD_CLOUD_WEIGHT_MIN} (smallest) to {WORD_CLOUD_WEIGHT_MAX} (largest). Up to {WORD_CLOUD_WORDS_MAX} words.
                  </p>
                  <div className="builder-word-cloud-settings__paste">
                    <div className="builder-word-cloud-settings__paste-label">
                      Paste many words, one per line (add a comma and a weight if you like: Ideas, 7)
                    </div>
                    <textarea
                      aria-label="Paste words"
                      rows={4}
                      value={pasted}
                      onChange={(event) => setPasted(event.target.value)}
                    />
                    <div className="builder-word-cloud-settings__paste-actions">
                      <button type="button" className="secondary-button" disabled={suggesting || !pasted.trim()} onClick={() => addPasted(false)}>
                        Add These Words
                      </button>
                      <button type="button" className="secondary-button" disabled={suggesting || !pasted.trim()} onClick={() => addPasted(true)}>
                        Replace All With These
                      </button>
                    </div>
                    {pasteProblem ? <p className="builder-word-cloud-settings__problem" role="alert">{pasteProblem}</p> : null}
                  </div>
                </>
              )
            }
          ]
        ]
      },
      {
        title: "Discovery",
        strips: [
          [
            {
              key: "discoveryHowMany",
              label: "How Many Keywords",
              width: "num",
              control: "custom",
              render: () => (
                <BuilderNumberSelectControl
                  value={howMany}
                  min={1}
                  max={WORD_CLOUD_WORDS_MAX}
                  fallback={String(WORD_CLOUD_DISCOVERY_DEFAULT)}
                  onChange={setHowMany}
                />
              )
            }
          ],
          [
            {
              key: "discovery",
              label: "Discovery",
              width: "full",
              control: "custom",
              bare: true,
              render: () => <BuilderWordCloudDiscovery words={cloud.words} onAdd={addKeywords} locked={suggesting} howMany={howMany} />
            }
          ]
        ]
      },
      {
        title: "Settings",
        strips: [
          [
            {
              key: "rotation",
              label: "Turned Words",
              width: "select-md",
              control: "select",
              fallback: "none",
              options: WORD_CLOUD_ROTATIONS.map((o) => ({ value: o.key, label: o.label })),
              rendersVia: RENDERS_VIA
            },
            {
              key: "spacing",
              label: "Spacing",
              width: "select-sm",
              control: "select",
              fallback: "normal",
              options: WORD_CLOUD_SPACINGS.map((o) => ({ value: o.key, label: o.label })),
              rendersVia: RENDERS_VIA
            },
            {
              key: "arrangement",
              label: "Arrangement",
              width: "select-md",
              control: "select",
              fallback: "middle",
              options: WORD_CLOUD_ARRANGEMENTS.map((o) => ({ value: o.key, label: o.label })),
              rendersVia: RENDERS_VIA
            }
          ]
        ]
      },
      {
        title: "Style",
        strips: [
          [
            {
              key: "font",
              label: "Font",
              width: "select-md",
              control: "custom",
              rendersVia: RENDERS_VIA,
              render: (ctx) => (
                <select
                  aria-label="Font"
                  value={cloud.font}
                  onChange={(event) =>
                    ctx.setMany({
                      font: event.target.value,
                      fontWeight: String(wordCloudFontWeight(event.target.value, cloud.fontWeight))
                    })
                  }
                >
                  {WORD_CLOUD_FONTS.map((f) => (
                    <option key={f.name} value={f.name}>{f.name}</option>
                  ))}
                </select>
              )
            },
            {
              key: "fontWeight",
              label: "Thickness",
              width: "select-md",
              control: "custom",
              rendersVia: RENDERS_VIA,
              render: (ctx) => (
                <select
                  aria-label="Thickness"
                  value={String(cloud.fontWeight)}
                  disabled={font.weights.length < 2}
                  onChange={(event) => ctx.set("fontWeight", event.target.value)}
                >
                  {font.weights.map((w) => (
                    <option key={w} value={w}>{w}{w === 400 ? " (normal)" : w === 700 ? " (bold)" : ""}</option>
                  ))}
                </select>
              )
            }
          ],
          [
            {
              key: "colors",
              label: "Word Colours",
              width: "full",
              control: "custom",
              rendersVia: RENDERS_VIA,
              render: () => (
                <span className="builder-word-cloud-settings__colors">
                  {cloud.colors.map((c, i) => (
                    <input
                      key={i}
                      type="color"
                      value={c}
                      aria-label={`Word colour ${i + 1}`}
                      onChange={(event) =>
                        changeColors((list) => list.map((x, j) => (j === i ? event.target.value.toLowerCase() : x)))
                      }
                    />
                  ))}
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={cloud.colors.length >= WORD_CLOUD_COLORS_MAX}
                    onClick={() => changeColors((list) => [...list, "#18324a"])}
                  >
                    Add Colour
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={cloud.colors.length <= 1}
                    onClick={() => changeColors((list) => list.slice(0, -1))}
                  >
                    Remove Colour
                  </button>
                </span>
              )
            }
          ]
        ]
      }
    ]
  };

  const tabId = (key: TabKey) => `${idBase}-tab-${key}`;
  const panelId = `${idBase}-panel`;
  // Arrow keys, Home and End move between tabs, and focus goes with them.
  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = TABS.length - 1;
    const to =
      event.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : null;
    if (to === null) return;
    event.preventDefault();
    setTab(TABS[to].key);
    tabRefs.current[to]?.focus();
  }

  return (
    <div className="builder-word-cloud-settings" data-tab={tab}>
      <div className="builder-settings-section-tabs" role="tablist" aria-label="Word cloud settings">
        {TABS.map((t, index) => (
          <button
            key={t.key}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            id={tabId(t.key)}
            aria-selected={tab === t.key}
            aria-controls={panelId}
            tabIndex={tab === t.key ? 0 : -1}
            className={`builder-settings-section-tab${tab === t.key ? " is-active" : ""}`}
            onClick={() => setTab(t.key)}
            onKeyDown={(event) => onTabKeyDown(event, index)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {/* Every tab stays mounted; the stylesheet only hides the other columns, so typed text and
          Discovery results survive a switch. One panel whose columns change is what the tabs control. */}
      <div role="tabpanel" id={panelId} aria-labelledby={tabId(tab)}>
        <BuilderSchemaModuleSettings schema={schema} module={module} onUpdateModule={onUpdateModule} />
      </div>
    </div>
  );
}
