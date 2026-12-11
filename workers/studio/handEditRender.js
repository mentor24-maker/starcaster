'use strict';

/**
 * A HAND-MADE EDIT — what ffmpeg is told to make (video editor, SC-975).
 *
 * Pure: no network, no files, no clock. The pass (handEditRenderPass.js)
 * fetches the recordings and runs ffmpeg.
 *
 * Title cards and text overlays are pictures (cards.js draws them; this
 * ffmpeg cannot draw text). A card is its own stretch of silent video; an
 * overlay is laid over its clip between its start and end (SC-976).
 *
 * Each clip is its own ffmpeg input, sought to its in point (`-ss`/`-t` before
 * `-i`), because clips come in any order: splitting one input and trimming it,
 * as the rough cut does, would hold every frame between two out-of-order clips
 * in memory.
 *
 * The first clip's picture sets the size and frame rate (an edit of cards alone
 * is CARD_PICTURE). Another recording of a different shape is scaled to fit and padded with black, never stretched. A
 * recording with no sound plays silent. Sound is each clip's own, brought to
 * the finished video's loudness; an export has the finished video's YouTube
 * settings (finalRender.js), a preview is small and quick.
 */

const finished = require('./finalRender.js');

const SAMPLE_RATE = 48000;
/** The longer side of a preview's picture. */
const PREVIEW_LONG_SIDE = 854;
const PREVIEW_VIDEO_ARGS = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p'];
const PREVIEW_AUDIO_ARGS = ['-c:a', 'aac', '-b:a', '96k', '-ar', String(SAMPLE_RATE), '-ac', '2'];
/** The size and frame rate of an edit with no clips to take them from. */
const CARD_PICTURE = { width: 1920, height: 1080, fps: 30, rate: '30' };
/** The card's own background (card-template.html), for the bars round it in another shape. */
const CARD_COLOR = '0x10151c';
const OVERLAY_Y = { top: '0', middle: '(H-h)/2', bottom: 'H-h' };

const round = (value) => Math.round(value * 1000) / 1000;
const even = (value) => Math.max(2, Math.floor(value / 2) * 2);

/**
 * The edit as the parts of the video, in the saved order. `{ ok, parts }` or
 * `{ ok: false, why }`.
 */
function partsOf(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return { ok: false, why: 'the edit has no clips or title cards' };
  return {
    ok: true,
    parts: list.map((item) => (item.type === 'title_card'
      ? { type: 'card', text: item.text, seconds: item.seconds }
      : {
        type: 'clip',
        sourceId: item.source_id,
        inS: item.in_s,
        outS: item.out_s,
        overlays: (item.overlays || []).map((o) => ({
          text: o.text, startS: o.start_s, endS: o.end_s, position: o.position,
        })),
      })),
  };
}

const secondsOf = (part) => (part.type === 'card' ? part.seconds : part.outS - part.inS);
const totalSeconds = (parts) => round(parts.reduce((sum, p) => sum + secondsOf(p), 0));

/** The same stretches in the shape finalRender.js's size estimate and length check take. */
const rangesOf = (parts) => parts.map((p) => (p.type === 'card'
  ? { start_s: 0, end_s: p.seconds }
  : { start_s: p.inS, end_s: p.outS }));

function pictureSize({ width, height }, kind) {
  if (kind !== 'preview') return { width: even(width), height: even(height) };
  const scale = Math.min(1, PREVIEW_LONG_SIDE / Math.max(width, height));
  return { width: even(width * scale), height: even(height * scale) };
}

/** The overlays of every part in order: their pictures are the inputs after the parts'. */
const overlaysOf = (parts) => parts.flatMap((p) => p.overlays || []);

/**
 * `parts` carry the files they are made from: a clip `path` and `hasAudio`, a
 * card and each overlay `picture`. Input i is part i.
 */
function filterScript({ parts, width, height, rate }) {
  const sound = `aresample=${SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  const silence = (seconds, i) => `aevalsrc=0:c=stereo:s=${SAMPLE_RATE}:d=${seconds},aformat=sample_fmts=fltp[a${i}];`;
  const fit = `scale=${width}:${height}:force_original_aspect_ratio=decrease`;
  const lines = [];
  let input = parts.length;
  parts.forEach((part, i) => {
    const seconds = round(secondsOf(part));
    const overlays = part.overlays || [];
    const picture = overlays.length ? `[b${i}]` : `[v${i}]`;
    lines.push(`[${i}:v]${fit},`
      + `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=${part.type === 'card' ? CARD_COLOR : 'black'},`
      + `setsar=1,format=yuv420p,fps=${rate},`
      // A recording whose picture stops a frame early holds its last frame.
      + `tpad=stop_mode=clone:stop_duration=1,trim=duration=${seconds},setpts=PTS-STARTPTS${picture};`);
    let under = picture;
    overlays.forEach((overlay, j) => {
      const out = j === overlays.length - 1 ? `[v${i}]` : `[b${i}_${j}]`;
      lines.push(`[${input}:v]${fit},format=rgba[o${input}];`);
      // t is seconds into the clip, because the clip's clock was just reset.
      lines.push(`${under}[o${input}]overlay=x=(W-w)/2:y=${OVERLAY_Y[overlay.position]}`
        + `:enable='gte(t,${round(overlay.startS)})*lt(t,${round(overlay.endS)})',format=yuv420p${out};`);
      under = out;
      input += 1;
    });
    if (part.type === 'card') lines.push(silence(seconds, i));
    else lines.push(part.hasAudio ? `[${i}:a]${sound},apad,atrim=duration=${seconds},asetpts=PTS-STARTPTS[a${i}];` : silence(seconds, i));
  });
  lines.push(`${parts.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${parts.length}:v=1:a=1[outv][joined];`);
  // loudnorm works at 192 kHz inside and hands back a few extra samples.
  lines.push(`[joined]${finished.LOUDNESS},${sound},apad,atrim=duration=${totalSeconds(parts)}[outa]`);
  return lines.join('\n');
}

function renderArgs({ kind, parts, scriptPath, outPath, fps, rate }) {
  const inputs = parts.flatMap((p) => (p.type === 'card'
    ? ['-loop', '1', '-framerate', String(rate), '-t', String(round(p.seconds)), '-i', p.picture]
    : ['-ss', String(round(p.inS)), '-t', String(round(p.outS - p.inS)), '-i', p.path]));
  const words = overlaysOf(parts).flatMap((o) => ['-i', o.picture]);
  const encode = kind === 'preview'
    ? [...PREVIEW_VIDEO_ARGS, ...PREVIEW_AUDIO_ARGS]
    : [...finished.videoArgs(fps), ...finished.AUDIO_ARGS];
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    ...inputs,
    ...words,
    '-/filter_complex', scriptPath,
    '-map', '[outv]', '-map', '[outa]',
    ...encode,
    '-movflags', '+faststart', '-f', 'mp4', outPath,
  ];
}

/** One frame per part of slack, as the finished video allows. */
function lengthCheck({ parts, fps, actualS }) {
  return finished.lengthCheck({
    ranges: rangesOf(parts), fps, actualS, expectedS: totalSeconds(parts), sum: 'the clips and cards',
  });
}

module.exports = {
  PREVIEW_LONG_SIDE, CARD_PICTURE, partsOf, overlaysOf, totalSeconds, rangesOf, pictureSize, filterScript, renderArgs, lengthCheck,
};
