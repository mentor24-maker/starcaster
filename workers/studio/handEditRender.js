'use strict';

/**
 * A HAND-MADE EDIT — what ffmpeg is told to make (video editor, SC-975).
 *
 * Pure: no network, no files, no clock. The pass (handEditRenderPass.js)
 * fetches the recordings and runs ffmpeg.
 *
 * Each clip is its own ffmpeg input, sought to its in point (`-ss`/`-t` before
 * `-i`), because clips come in any order: splitting one input and trimming it,
 * as the rough cut does, would hold every frame between two out-of-order clips
 * in memory.
 *
 * The first clip's picture sets the size and frame rate. Another recording of a
 * different shape is scaled to fit and padded with black, never stretched. A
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

const round = (value) => Math.round(value * 1000) / 1000;
const even = (value) => Math.max(2, Math.floor(value / 2) * 2);

/**
 * The clips of an edit, in the saved order. Title cards and text overlays are
 * not drawn yet, and a video silently missing them would look finished, so an
 * edit that has one is refused. `{ ok, clips }` or `{ ok: false, why }`.
 */
function clipsOf(items) {
  const list = Array.isArray(items) ? items : [];
  const at = list.findIndex((item) => item.type !== 'clip' || (item.overlays && item.overlays.length));
  if (at >= 0) {
    const what = list[at].type === 'clip' ? 'a text overlay' : 'a title card';
    return { ok: false, why: `item ${at + 1} has ${what}, which a render cannot draw yet. Remove it to preview or export this edit` };
  }
  if (!list.length) return { ok: false, why: 'the edit has no clips' };
  return { ok: true, clips: list.map((item) => ({ sourceId: item.source_id, inS: item.in_s, outS: item.out_s })) };
}

const totalSeconds = (clips) => round(clips.reduce((sum, c) => sum + (c.outS - c.inS), 0));

/** The same stretches in the shape finalRender.js's size estimate and length check take. */
const rangesOf = (clips) => clips.map((c) => ({ start_s: c.inS, end_s: c.outS }));

function pictureSize({ width, height }, kind) {
  if (kind !== 'preview') return { width: even(width), height: even(height) };
  const scale = Math.min(1, PREVIEW_LONG_SIDE / Math.max(width, height));
  return { width: even(width * scale), height: even(height * scale) };
}

/** `clips` carry `path` and `hasAudio`; input i is clip i. */
function filterScript({ clips, width, height, rate }) {
  const sound = `aresample=${SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  const lines = [];
  clips.forEach((clip, i) => {
    const seconds = round(clip.outS - clip.inS);
    lines.push(`[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,`
      + `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p,fps=${rate},`
      // A recording whose picture stops a frame early holds its last frame.
      + `tpad=stop_mode=clone:stop_duration=1,trim=duration=${seconds},setpts=PTS-STARTPTS[v${i}];`);
    lines.push(clip.hasAudio
      ? `[${i}:a]${sound},apad,atrim=duration=${seconds},asetpts=PTS-STARTPTS[a${i}];`
      : `aevalsrc=0:c=stereo:s=${SAMPLE_RATE}:d=${seconds},aformat=sample_fmts=fltp[a${i}];`);
  });
  lines.push(`${clips.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${clips.length}:v=1:a=1[outv][joined];`);
  // loudnorm works at 192 kHz inside and hands back a few extra samples.
  lines.push(`[joined]${finished.LOUDNESS},${sound},apad,atrim=duration=${totalSeconds(clips)}[outa]`);
  return lines.join('\n');
}

function renderArgs({ kind, clips, scriptPath, outPath, fps }) {
  const inputs = clips.flatMap((c) => ['-ss', String(round(c.inS)), '-t', String(round(c.outS - c.inS)), '-i', c.path]);
  const encode = kind === 'preview'
    ? [...PREVIEW_VIDEO_ARGS, ...PREVIEW_AUDIO_ARGS]
    : [...finished.videoArgs(fps), ...finished.AUDIO_ARGS];
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    ...inputs,
    '-/filter_complex', scriptPath,
    '-map', '[outv]', '-map', '[outa]',
    ...encode,
    '-movflags', '+faststart', '-f', 'mp4', outPath,
  ];
}

/** One frame per clip of slack, as the finished video allows. */
function lengthCheck({ clips, fps, actualS }) {
  return finished.lengthCheck({
    ranges: rangesOf(clips), fps, actualS, expectedS: totalSeconds(clips), sum: 'the clips',
  });
}

module.exports = {
  PREVIEW_LONG_SIDE, clipsOf, totalSeconds, rangesOf, pictureSize, filterScript, renderArgs, lengthCheck,
};
