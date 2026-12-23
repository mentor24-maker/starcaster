"use client";

import type { CSSProperties } from "react";
import { getModuleAlignment } from "./builder-utils";
import { BuilderOnlyNote } from "./builder-only-note";
import {
  WORD_CLOUD_SPACING_MARGIN,
  WORD_CLOUD_WIDTH,
  wordCloudFontUrl,
  wordCloudLayout,
  wordCloudSettings
} from "@/lib/word-cloud";

/**
 * Word cloud (SC-1147): words sized by weight, drawn the same in the Builder
 * canvas, the preview and on the published page. Everything about the drawing
 * is decided by lib/builder-client/word-cloud.ts. Sizes are in cqw, a share of
 * the cloud's own width (640px at most), so every screen breaks the lines in
 * the same places. Words go into text nodes, never HTML.
 *
 * LIVE SITE: a cloud with no words renders nothing at all (landmine 16).
 */
type Props = {
  settings: Record<string, string>;
  liveSite?: boolean;
};

export function WordCloudModule({ settings, liveSite = false }: Props) {
  const cloud = wordCloudSettings(settings);
  const words = wordCloudLayout(cloud);

  if (words.length === 0) {
    return <BuilderOnlyNote liveSite={liveSite}>Add words in this module&apos;s settings to draw the cloud.</BuilderOnlyNote>;
  }

  const alignment = getModuleAlignment(settings);
  const place: CSSProperties =
    alignment === "left" ? { marginRight: "auto" } : alignment === "right" ? { marginLeft: "auto" } : { margin: "0 auto" };
  return (
    <>
      {/* No `precedence`: with it React holds the screen update until the font file arrives. */}
      <link rel="stylesheet" href={wordCloudFontUrl(cloud.font, cloud.fontWeight)} />
      <div className="builder-word-cloud" data-align={alignment} style={place}>
        <ul
          aria-label="Word cloud"
          style={{ fontFamily: `"${cloud.font}", sans-serif`, fontWeight: cloud.fontWeight }}
        >
          {words.map((w) => (
            <li
              key={w.id}
              className={w.upright ? "builder-word-cloud-word is-upright" : "builder-word-cloud-word"}
              data-weight-size={w.size}
              style={{
                fontSize: `${(w.size * 100) / WORD_CLOUD_WIDTH}cqw`,
                color: w.color,
                margin: WORD_CLOUD_SPACING_MARGIN[cloud.spacing]
              }}
            >
              {w.text}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
