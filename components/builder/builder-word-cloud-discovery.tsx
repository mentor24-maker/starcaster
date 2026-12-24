"use client";

import { useEffect, useRef, useState } from "react";
import { builderAdminFetch } from "@/lib/builder-admin-fetch";
import {
  WORD_CLOUD_DISCOVERY_DEFAULT,
  WORD_CLOUD_DISCOVERY_SOURCES_MAX,
  WORD_CLOUD_WEIGHT_PLAIN,
  WORD_CLOUD_WORDS_MAX,
  requestWordCloudPages,
  wordCloudAddress,
  wordCloudHasWord,
  wordCloudKeywordCount,
  wordCloudKeywords,
  type WordCloudKeyword
} from "@/lib/word-cloud";
import { BuilderNumberSelectControl } from "./builder-inline-number-select";
import { BuilderModuleField, BuilderModuleFieldStrip } from "./builder-module-field";
import { WORD_CLOUD_DOCUMENT_BYTES_MAX, documentProblem, readDocumentText } from "@/lib/word-cloud-document-text";

type Props = {
  /** The words the cloud has now, so a keyword it already has is shown as such. */
  words: readonly { text: string }[];
  /** Add these words to the cloud. Returns why none were added, or null. */
  onAdd: (texts: string[]) => string | null;
  /** True while something else (the AI weights) has the word list locked. */
  locked?: boolean;
};

/** What one source (a document or an address) came to. */
type Source = { label: string; problem?: string; note?: string };

/**
 * The Word cloud's Discovery section (SC-1149, WaveCenter's WC-363): give it
 * documents and web addresses, it counts the words and short phrases that
 * appear most, and the builder ticks the ones to add. Counting only, no AI.
 *
 * Nothing here is stored. Documents are read in the browser and never sent
 * anywhere; only the typed web addresses go to the server, which reads those
 * pages. The only thing that reaches the cloud is the words ticked and added.
 */
export function BuilderWordCloudDiscovery({ words, onAdd, locked = false }: Props) {
  const [files, setFiles] = useState<File[]>([]);
  const [addressText, setAddressText] = useState("");
  const [howMany, setHowMany] = useState(String(WORD_CLOUD_DISCOVERY_DEFAULT));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [keywords, setKeywords] = useState<WordCloudKeyword[] | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [addProblem, setAddProblem] = useState<string | null>(null);
  const [added, setAdded] = useState<number | null>(null);
  // An answer that lands after the panel has closed must not touch what is gone.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const addressLines = addressText.split(/\r\n?|\n/).map((l) => l.trim()).filter(Boolean);
  const nothingToRead = files.length === 0 && addressLines.length === 0;

  function chooseFiles(chosen: FileList | null) {
    if (!chosen) return;
    const next = [...files];
    for (const f of Array.from(chosen)) if (!next.some((x) => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified)) next.push(f);
    if (next.length > WORD_CLOUD_DISCOVERY_SOURCES_MAX) {
      setProblem(`At most ${WORD_CLOUD_DISCOVERY_SOURCES_MAX} documents can be read at once, and that would be ${next.length}. None was added to the list.`);
      return;
    }
    setProblem(null);
    setFiles(next);
  }

  async function find() {
    if (busy) return;
    setProblem(null);
    setAddProblem(null);
    setAdded(null);
    if (files.length > WORD_CLOUD_DISCOVERY_SOURCES_MAX || addressLines.length > WORD_CLOUD_DISCOVERY_SOURCES_MAX) {
      return setProblem(`At most ${WORD_CLOUD_DISCOVERY_SOURCES_MAX} documents and ${WORD_CLOUD_DISCOVERY_SOURCES_MAX} web addresses can be read at once.`);
    }
    // An address that is not one is named now; the rest go on.
    const checked = addressLines.map((typed) => ({ typed, read: wordCloudAddress(typed) }));
    const goodAddresses = checked.flatMap((c) => ("url" in c.read ? [c.read.url] : []));
    setBusy(true);
    const texts: string[] = [];
    const result: Source[] = checked.flatMap((c) => ("problem" in c.read ? [{ label: c.typed.length > 60 ? `${c.typed.slice(0, 57)}…` : c.typed, problem: c.read.problem }] : []));
    // One document at a time: each is held in memory while it is read.
    for (const file of files) {
      const read = await readDocumentText(file);
      if (!open.current) return;
      if ("text" in read) {
        texts.push(read.text);
        result.push({ label: file.name });
      } else result.push({ label: file.name, problem: read.problem });
    }
    if (goodAddresses.length) {
      const answer = await requestWordCloudPages(goodAddresses, builderAdminFetch);
      if (!open.current) return;
      if (!answer.ok) {
        for (const url of goodAddresses) result.push({ label: url, problem: "was not read: " + answer.error });
      } else {
        for (const page of answer.pages) {
          if ("text" in page) {
            texts.push(page.text);
            result.push({ label: page.address, note: page.partial ? "is very long, so only its first part was read" : undefined });
          } else result.push({ label: page.address, problem: page.problem });
        }
      }
    }
    setBusy(false);
    setSources(result);
    const readable = result.filter((s) => !s.problem).length;
    if (readable === 0) {
      setKeywords(null);
      return setProblem("Nothing could be read, so there are no keywords to show. Each source below says why.");
    }
    setKeywords(wordCloudKeywords(texts, wordCloudKeywordCount(howMany)));
    setTicked(new Set());
  }

  function toggle(text: string) {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(text)) next.delete(text);
      else next.add(text);
      return next;
    });
  }

  function addTicked() {
    const list = (keywords ?? []).map((k) => k.text).filter((t) => ticked.has(t));
    const why = onAdd(list);
    if (why) {
      setAdded(null);
      return setAddProblem(why);
    }
    setAddProblem(null);
    setAdded(list.filter((t) => !wordCloudHasWord(words, t)).length);
    setTicked(new Set());
  }

  const tickedHere = (keywords ?? []).filter((k) => ticked.has(k.text)).length;

  return (
    <div className="builder-word-cloud-discovery">
      <div className="builder-schema-group-title">Find keywords</div>
      <p className="builder-word-cloud-settings__hint">
        Give it documents and web pages and it counts the words and short phrases that appear most. Nothing is guessed by AI. Documents are read here in your browser and are never uploaded; only the web addresses you type are sent, so the server can read those pages.
      </p>

      <div className="builder-word-cloud-discovery__block">
        <label className="builder-word-cloud-settings__paste-label" htmlFor="word-cloud-discovery-files">
          Documents
        </label>
        <p className="builder-word-cloud-settings__hint">
          PDF or Word (.docx) files: up to {WORD_CLOUD_DISCOVERY_SOURCES_MAX}, each at most {Math.round(WORD_CLOUD_DOCUMENT_BYTES_MAX / (1024 * 1024))} MB.
        </p>
        <input
          id="word-cloud-discovery-files"
          type="file"
          multiple
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          aria-label="Choose documents"
          disabled={busy}
          onChange={(event) => {
            chooseFiles(event.target.files);
            event.target.value = "";
          }}
        />
        {files.length ? (
          <ul className="builder-word-cloud-discovery__files" aria-label="Chosen documents">
            {files.map((file, i) => {
              const why = documentProblem(file);
              return (
                <li key={`${file.name}-${file.size}-${file.lastModified}`}>
                  <span>
                    {file.name}
                    {why ? <span className="builder-word-cloud-settings__problem"> {why}</span> : null}
                  </span>
                  <button
                    type="button"
                    className="builder-icon-button builder-icon-button-danger"
                    disabled={busy}
                    onClick={() => setFiles(files.filter((_, j) => j !== i))}
                    aria-label={`Remove document ${file.name}`}
                    title="Remove"
                  >
                    ✕
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      <div className="builder-word-cloud-discovery__block">
        <label className="builder-word-cloud-settings__paste-label" htmlFor="word-cloud-discovery-addresses">
          Web Addresses
        </label>
        <p className="builder-word-cloud-settings__hint">
          One per line, up to {WORD_CLOUD_DISCOVERY_SOURCES_MAX}. Only each page itself is read; its links are not followed.
        </p>
        <textarea
          id="word-cloud-discovery-addresses"
          aria-label="Web addresses"
          rows={3}
          value={addressText}
          disabled={busy}
          placeholder="https://example.org/about"
          onChange={(event) => setAddressText(event.target.value)}
        />
      </div>

      <BuilderModuleFieldStrip>
        <BuilderModuleField label="How Many Keywords" width="num">
          <BuilderNumberSelectControl
            value={howMany}
            min={1}
            max={WORD_CLOUD_WORDS_MAX}
            fallback={String(WORD_CLOUD_DISCOVERY_DEFAULT)}
            disabled={busy}
            onChange={setHowMany}
          />
        </BuilderModuleField>
      </BuilderModuleFieldStrip>

      <div className="builder-word-cloud-settings__paste-actions">
        <button type="button" className="secondary-button" disabled={busy || nothingToRead} onClick={find}>
          {busy ? "Finding Keywords…" : "Find Keywords"}
        </button>
      </div>
      {busy ? <p className="builder-word-cloud-settings__hint" role="status">Reading the documents and web pages. This can take a few seconds.</p> : null}
      {problem ? <p className="builder-word-cloud-settings__problem" role="alert">{problem}</p> : null}

      {sources.length ? (
        <ul className="builder-word-cloud-discovery__sources" aria-label="What was read">
          {sources.map((s, i) => (
            <li key={`${s.label}-${i}`} className={s.problem ? "builder-word-cloud-settings__problem" : "builder-word-cloud-settings__hint"}>
              {s.problem ? `${s.label} ${s.problem}.`.replace(/\.\.$/, ".") : `${s.label} was read${s.note ? `, but ${s.note}` : ""}.`}
            </li>
          ))}
        </ul>
      ) : null}

      {keywords ? (
        keywords.length === 0 ? (
          <p className="builder-word-cloud-settings__hint" role="status">
            The sources that could be read held no words that appear often enough to suggest. A phrase is only suggested when it appears at least twice.
          </p>
        ) : (
          <>
            <ul className="builder-word-cloud-discovery__keywords" aria-label="Keywords found, most used first">
              {keywords.map((k) => {
                const has = wordCloudHasWord(words, k.text);
                return (
                  <li key={k.text}>
                    <label>
                      <input type="checkbox" checked={ticked.has(k.text)} disabled={locked} onChange={() => toggle(k.text)} />
                      <span className="builder-word-cloud-discovery__keyword">{k.text}</span>
                      <span className="builder-word-cloud-settings__hint">
                        {k.count} {k.count === 1 ? "time" : "times"}
                        {has ? " · already in the cloud" : ""}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className="builder-word-cloud-settings__paste-actions">
              <button type="button" className="secondary-button" disabled={locked || tickedHere === 0} onClick={addTicked}>
                Add Ticked Words
              </button>
              <span className="builder-word-cloud-settings__hint">
                {tickedHere} ticked. Added words start at weight {WORD_CLOUD_WEIGHT_PLAIN}.
              </span>
            </div>
          </>
        )
      ) : null}
      {addProblem ? <p className="builder-word-cloud-settings__problem" role="alert">{addProblem}</p> : null}
      {added !== null ? (
        <p className="builder-word-cloud-settings__hint" role="status">
          {added === 0 ? "Those words were already in the cloud, so none was added." : `Added ${added} ${added === 1 ? "word" : "words"} to the cloud.`}
        </p>
      ) : null}
    </div>
  );
}
