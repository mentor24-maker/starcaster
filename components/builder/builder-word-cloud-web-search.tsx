"use client";

import { useEffect, useRef, useState } from "react";
import { builderAdminFetch } from "@/lib/builder-admin-fetch";
import {
  WORD_CLOUD_SEARCHES_MAX,
  WORD_CLOUD_SEARCH_SECONDS,
  WORD_CLOUD_WEIGHT_PLAIN,
  requestWordCloudRelated,
  wordCloudHasWord,
  wordCloudKeywordCount,
  wordCloudNewRelated
} from "@/lib/word-cloud";

type Props = {
  /** The words the cloud has now: the ones to search from, and the ones a result may not repeat. */
  words: readonly { text: string }[];
  /** Add these words to the cloud. Returns why none were added, or null. */
  onAdd: (texts: string[]) => string | null;
  /** True while something else (the AI weights) has the word list locked. */
  locked?: boolean;
  /** "How many keywords", held by the panel: it is a field of the panel's own grid, not of this block. */
  howMany: string;
};

/**
 * The Word cloud's "Search the web for related words" (SC-1150, WaveCenter's
 * WC-365): tick some of the cloud's words, the AI searches the web and lists
 * related words, and the builder ticks the ones to add. Each click is billed
 * (up to a few searches), so nothing runs until the button is pressed, and
 * only the ticked words are sent.
 *
 * Nothing here is stored. The only thing that reaches the cloud is the words
 * ticked and added.
 */
export function BuilderWordCloudWebSearch({ words, onAdd, locked = false, howMany }: Props) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [terms, setTerms] = useState<string[] | null>(null);
  const [searchedFor, setSearchedFor] = useState<string[]>([]);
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

  // A word the builder has since removed from the cloud is no longer searched from.
  const texts = words.map((w) => w.text).filter(Boolean);
  const chosenNow = texts.filter((t) => chosen.has(t));

  function toggleChosen(text: string) {
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(text)) next.delete(text);
      else next.add(text);
      return next;
    });
  }

  async function search() {
    if (busy || chosenNow.length === 0) return;
    setProblem(null);
    setAddProblem(null);
    setAdded(null);
    setBusy(true);
    const sent = chosenNow;
    const answer = await requestWordCloudRelated(sent, wordCloudKeywordCount(howMany), builderAdminFetch);
    if (!open.current) return;
    setBusy(false);
    setTicked(new Set());
    if (!answer.ok) {
      setTerms(null);
      return setProblem(answer.error);
    }
    setSearchedFor(sent);
    setTerms(answer.terms);
  }

  // Shown most related first, capped at "How many keywords"; the ones the cloud already has are left out.
  const shown = terms ? wordCloudNewRelated(terms, words, howMany) : null;

  function toggle(text: string) {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(text)) next.delete(text);
      else next.add(text);
      return next;
    });
  }

  function addTicked() {
    const list = (shown ?? []).filter((t) => ticked.has(t));
    const why = onAdd(list);
    if (why) {
      setAdded(null);
      return setAddProblem(why);
    }
    setAddProblem(null);
    setAdded(list.filter((t) => !wordCloudHasWord(words, t)).length);
    setTicked(new Set());
  }

  const tickedHere = (shown ?? []).filter((t) => ticked.has(t)).length;

  return (
    <div className="builder-word-cloud-discovery builder-word-cloud-web-search">
      <div className="builder-schema-group-title">Search the web for related words</div>
      <p className="builder-word-cloud-settings__hint">
        Tick some of the cloud's words and the AI searches the web for words related to them. Only the ticked words are sent. Each search is billed: it runs at most {WORD_CLOUD_SEARCHES_MAX} web searches and stops after {WORD_CLOUD_SEARCH_SECONDS} seconds.
      </p>

      {texts.length === 0 ? (
        <p className="builder-word-cloud-settings__hint" role="status">The cloud has no words yet. Add some words first, then tick the ones to search from.</p>
      ) : (
        <>
          <div className="builder-word-cloud-settings__paste-actions">
            <button type="button" className="secondary-button" disabled={busy} onClick={() => setChosen(new Set(texts))}>
              Select All
            </button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => setChosen(new Set())}>
              Clear All
            </button>
            <span className="builder-word-cloud-settings__hint">{chosenNow.length} ticked.</span>
          </div>
          <ul className="builder-word-cloud-discovery__keywords" aria-label="Cloud words to search from">
            {texts.map((text, i) => (
              <li key={`${text}-${i}`}>
                <label>
                  <input type="checkbox" checked={chosen.has(text)} disabled={busy} onChange={() => toggleChosen(text)} />
                  <span className="builder-word-cloud-discovery__keyword">{text}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="builder-word-cloud-settings__paste-actions">
        <button type="button" className="secondary-button" disabled={busy || chosenNow.length === 0} onClick={search}>
          {busy ? "Searching the Web…" : "Search the Web"}
        </button>
      </div>
      {busy ? (
        <p className="builder-word-cloud-settings__hint" role="status">
          Searching the web. This can take up to {WORD_CLOUD_SEARCH_SECONDS} seconds.
        </p>
      ) : null}
      {problem ? <p className="builder-word-cloud-settings__problem" role="alert">{problem}</p> : null}

      {shown ? (
        shown.length === 0 ? (
          <p className="builder-word-cloud-settings__hint" role="status">
            The search found no related words that are not already in the cloud ({searchedFor.length} {searchedFor.length === 1 ? "word" : "words"} searched).
          </p>
        ) : (
          <>
            <ul className="builder-word-cloud-discovery__keywords" aria-label="Related words found, most related first">
              {shown.map((t) => (
                <li key={t}>
                  <label>
                    <input type="checkbox" checked={ticked.has(t)} disabled={locked} onChange={() => toggle(t)} />
                    <span className="builder-word-cloud-discovery__keyword">{t}</span>
                  </label>
                </li>
              ))}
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
