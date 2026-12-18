"use client";

import { Fragment } from "react";
import type { BuilderTemplateModule } from "@/lib/builder-template";
import { BuilderRichTextEditor } from "../builder-rich-text-editor";
import { BuilderModuleField } from "./builder-module-field";
import { BuilderSchemaModuleSettings, type BuilderSettingsSchema } from "./builder-settings-schema";
import {
  FAQ_MAX_ITEMS,
  blankFaqItem,
  faqItemProblem,
  parseFaqItems,
  serializeFaqItems,
  type FaqItem
} from "@/lib/faq";

type Props = {
  module: BuilderTemplateModule;
  onUpdateModule: (updater: (current: BuilderTemplateModule) => BuilderTemplateModule) => void;
};

/**
 * Settings for Questions and answers (SC-1122): the item list (a question and a
 * rich-text answer each, added, removed and reordered) and two switches. The
 * list is one JSON string in `items`, built like Quiz's question list.
 */
const RENDERS_VIA = "FaqModule (builder-faq-module.tsx)";

export function BuilderFaqModuleSettings({ module, onUpdateModule }: Props) {
  const items = parseFaqItems(module.settings.items);

  // Build from the module as the updater receives it, so two quick edits cannot undo each other.
  const change = (edit: (list: FaqItem[]) => FaqItem[]) =>
    onUpdateModule((current) => ({
      ...current,
      settings: { ...current.settings, items: serializeFaqItems(edit(parseFaqItems(current.settings.items))) }
    }));
  // By id, never by position: a late editor change after a reorder or delete
  // must not land on the neighbouring question.
  const editItem = (id: string, patch: Partial<FaqItem>) =>
    change((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  const move = (index: number, by: number) =>
    change((list) => {
      const to = index + by;
      if (to < 0 || to >= list.length) return list;
      const next = list.slice();
      [next[index], next[to]] = [next[to], next[index]];
      return next;
    });

  const schema: BuilderSettingsSchema = {
    axes: [
      {
        title: "Content",
        strips: [
          [
            {
              key: "items",
              label: "Questions",
              width: "full",
              control: "custom",
              bare: true,
              render: () => (
                <>
                  <div className="builder-schema-group-title">Questions</div>
                  {items.length === 0 ? (
                    <p className="builder-faq-settings__hint">No questions yet. Add one, then type the question and its answer.</p>
                  ) : null}
                  <div className="builder-cards-panel-fields builder-cards-panel-fields--stacked" data-lattice-pairs="1">
                    {items.map((item, index) => {
                      const problem = faqItemProblem(item);
                      return (
                        <Fragment key={item.id}>
                          <div className="builder-card-editor-head">
                            <span className="builder-card-editor-name">Question {index + 1}</span>
                            <div className="builder-item-grid-actions">
                              <button type="button" className="builder-icon-button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move question ${index + 1} up`} title="Move up">↑</button>
                              <button type="button" className="builder-icon-button" onClick={() => move(index, 1)} disabled={index === items.length - 1} aria-label={`Move question ${index + 1} down`} title="Move down">↓</button>
                              <button type="button" className="builder-icon-button builder-icon-button-danger" onClick={() => change((list) => list.filter((_, i) => i !== index))} aria-label={`Remove question ${index + 1}`} title="Remove">✕</button>
                            </div>
                          </div>
                          {problem ? <p className="builder-faq-settings__hint">Question {index + 1} {problem}.</p> : null}
                          <BuilderModuleField label="Question" width="text-md" className="builder-card-field--a">
                            <input
                              type="text"
                              aria-label={`Question ${index + 1} text`}
                              placeholder="The question"
                              value={item.question}
                              onChange={(event) => editItem(item.id, { question: event.target.value })}
                            />
                          </BuilderModuleField>
                          {/* A div, never a label: a label would press the editor's first toolbar button. */}
                          <div className="builder-faq-settings__answer" data-faq-answer={index}>
                            <div className="builder-faq-settings__answer-label">Answer {index + 1}</div>
                            <BuilderRichTextEditor
                              value={item.answer}
                              placeholder="The answer"
                              onChange={(html: string) => editItem(item.id, { answer: html })}
                            />
                          </div>
                        </Fragment>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={items.length >= FAQ_MAX_ITEMS}
                    onClick={() => change((list) => [...list, blankFaqItem()])}
                  >
                    Add Question
                  </button>
                </>
              )
            }
          ],
          [
            { key: "firstOpen", label: "Start With the First Item Open", width: "check", control: "checkbox", fallback: "false", rendersVia: RENDERS_VIA },
            { key: "onlyOneOpen", label: "Allow Only One Open at a Time", width: "check", control: "checkbox", fallback: "false", rendersVia: RENDERS_VIA }
          ]
        ]
      }
    ]
  };

  return (
    <div className="builder-faq-settings">
      <BuilderSchemaModuleSettings schema={schema} module={module} onUpdateModule={onUpdateModule} />
    </div>
  );
}
