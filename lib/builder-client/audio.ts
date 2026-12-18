/**
 * Audio player module (SC-1125): one recording the visitor plays on the page,
 * an optional title above it and an optional transcript folded away below.
 *
 * Pure helpers, so the empty-state rule is one tested function used by both
 * the Builder and the live page.
 */

export type AudioSettings = {
  /** Address of the chosen file (from Media). Empty until one is picked. */
  url: string;
  title: string;
  /** Rich-text HTML. Empty when there is nothing to fold away. */
  transcript: string;
};

/** Readable text of a rich-text string: tags and non-breaking spaces gone. */
function textOf(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function readAudioSettings(settings: Record<string, string | undefined>): AudioSettings {
  const transcript = String(settings.transcript ?? "");
  return {
    url: String(settings.audioUrl ?? "").trim(),
    title: String(settings.title ?? "").trim(),
    // A transcript holding only an empty paragraph is no transcript: it would
    // show a "Show transcript" control that opens onto nothing.
    transcript: textOf(transcript) ? transcript : ""
  };
}

/** Only an address with a file behind it can play; anything else shows nothing live. */
export function hasPlayableAudio(audio: AudioSettings): boolean {
  return audio.url.length > 0;
}
