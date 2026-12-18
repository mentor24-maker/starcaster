"use client";

import { useId, useState } from "react";
import { hasPlayableAudio, readAudioSettings } from "@/lib/audio";
import { normalizeBuilderAssetUrl } from "@/lib/builder-template";
import { sanitizeRichTextHtml } from "@/lib/sanitize-html";
import { BuilderFold } from "./builder-fold";
import { BuilderOnlyNote } from "./builder-only-note";

/**
 * Audio player (SC-1125): the browser's own player, full width of its column,
 * never autoplaying, with an optional transcript folded away under it (the
 * same fold Questions and answers uses).
 *
 * LIVE SITE: with no file chosen it renders nothing at all (landmine 16).
 */
type Props = {
  settings: Record<string, string>;
  liveSite?: boolean;
};

export function AudioModule({ settings, liveSite = false }: Props) {
  const audio = readAudioSettings(settings);
  const base = useId().replace(/:/g, "");
  const [open, setOpen] = useState(false);

  if (!hasPlayableAudio(audio)) {
    return (
      <BuilderOnlyNote liveSite={liveSite}>
        Pick an audio file in this module's settings and it will play here.
      </BuilderOnlyNote>
    );
  }

  return (
    <div className="builder-audio">
      {audio.title ? <p className="builder-audio-title">{audio.title}</p> : null}
      <audio
        className="builder-audio-player"
        controls
        preload="metadata"
        src={normalizeBuilderAssetUrl(audio.url)}
        aria-label={audio.title || "Audio recording"}
      />
      {audio.transcript ? (
        <BuilderFold
          id={`${base}-transcript`}
          className="builder-audio-transcript"
          open={open}
          onToggle={() => setOpen((current) => !current)}
          heading={open ? "Hide transcript" : "Show transcript"}
        >
          <div
            className="builder-audio-transcript-body"
            dangerouslySetInnerHTML={{ __html: sanitizeRichTextHtml(audio.transcript) }}
          />
        </BuilderFold>
      ) : null}
    </div>
  );
}
