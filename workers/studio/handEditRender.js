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
 * B-roll (SC-977) is a stretch of another recording shown in place of the
 * clip's picture between two times; the clip's sound plays on under it. Music
 * is the shelf track under all of it, mixed as finalRender.js mixes it.
 *
 * A clip on a green screen (SC-978) has the green keyed out and is laid over
 * its backdrop, a picture or a video from the backdrop shelf, cut to fill.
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
const { DEFAULT_STRENGTH } = require('../../lib/handEditList.js');

const SAMPLE_RATE = 48000;
/** The longer side of a preview's picture. */
const PREVIEW_LONG_SIDE = 854;
const PREVIEW_VIDEO_ARGS = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p'];
const PREVIEW_AUDIO_ARGS = ['-c:a', 'aac', '-b:a', '96k', '-ar', String(SAMPLE_RATE), '-ac', '2'];
/** The size and frame rate of an edit with no clips to take them from. */
const CARD_PICTURE = { width: 1920, height: 1080, fps: 30, rate: '30' };
/** The card's own background (card-template.html), for the bars round it in another shape. */
const CARD_COLOR = '0x10151c';
/**
 * How green screen is taken out. Each pixel is scored by how much greener it is than its LARGER of red and
 * blue (green minus max(red, blue), never below 0). Screen greens, light or in shadow, score 40 to 110; skin,
 * hair, grey, white, black, denim, and yellow, gold, teal and olive clothing score 0, because yellow has
 * as much red as green and teal as much blue. (Scoring against the AVERAGE of red and blue let yellow and teal
 * through as "green"; `colorkey` took out dark hair; `chromakey`/`hsvkey` could not separate them: SC-978
 * review, measured.) Strength 0 to 1 moves where the score becomes see-through: fully gone from a score of 75
 * (strength 0) down to 30 (strength 1), fading in over the 20 points below that. At the default 0.7 the
 * shadowed 0x205a30 and the pale 0x6fbf73 are both (almost) gone, and at 1 every subject colour stays.
 * The despill only pulls green DOWN to the larger of red and blue, so it never touches a colour that has
 * no green excess (a yellow shirt stays yellow) and only cleans the green fringe at an edge.
 */
const KEY_FADE = 20;
const keyGone = (strength) => round(75 - 45 * Math.min(1, Math.max(0, strength)));
/** The filters that turn a clip's green into see-through, as a chain from `[<i>:v]` to a picture with an alpha. */
const keyFilter = (i, strength, crop = '') => {
  const gone = keyGone(strength);
  const start = round(gone - KEY_FADE);
  return `[${i}:v]${crop}format=gbrp,extractplanes=r+g+b[pr${i}][pg${i}][pb${i}];`
    + `[pb${i}]split[pb${i}a][pb${i}b];[pr${i}]split[pr${i}a][pr${i}b];`
    + `[pb${i}a][pr${i}a]blend=all_mode=lighten,split[mx${i}a][mx${i}b];[pg${i}]split[pg${i}a][pg${i}b];`
    + `[pg${i}a][mx${i}a]blend=all_mode=subtract,`
    + `lut=y='255-clip((val-${start})*${round(255 / KEY_FADE)},0,255)'[m${i}];`
    + `[pg${i}b][mx${i}b]blend=all_mode=darken[ng${i}];`
    + `[pr${i}b][pb${i}b][ng${i}]mergeplanes=0x201000:gbrp[d${i}];[d${i}][m${i}]alphamerge,`;
};
const OVERLAY_Y = { top: '0', middle: '(H-h)/2', bottom: 'H-h' };

const round = (value) => Math.round(value * 1000) / 1000;
/** The part of the picture to show, in front of the fit: ffmpeg's crop in fractions of the recorded picture. */
const cropFilter = (crop) => (crop
  ? `crop=iw*${round(crop.w)}:ih*${round(crop.h)}:iw*${round(crop.x)}:ih*${round(crop.y)},`
  : '');
const even = (value) => Math.max(2, Math.floor(value / 2) * 2);

/**
 * The edit as the parts of the video, in the saved order. `{ ok, parts }` or
 * `{ ok: false, why }`.
 */
function partsOf(items) {
  const list = (Array.isArray(items) ? items : []).filter((item) => item.type !== 'music');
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
        crop: item.crop || null,
        greenScreen: item.green_screen
          ? { backdropId: item.green_screen.backdrop_id, strength: item.green_screen.strength === undefined ? DEFAULT_STRENGTH : item.green_screen.strength }
          : null,
        broll: (item.broll || []).map((b) => ({
          sourceId: b.source_id, inS: b.in_s, startS: b.start_s, endS: b.end_s, crop: b.crop || null,
        })).sort((a, b) => a.startS - b.startS),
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

/** The b-roll of every part in order: their recordings are the inputs after the overlays'. */
const brollOf = (parts) => parts.flatMap((p) => p.broll || []);

/** The clips on a green screen, in order: their backdrops are the inputs after the music's. */
const keyedOf = (parts) => parts.filter((p) => p.greenScreen);

/**
 * `parts` carry the files they are made from: a clip `path` and `hasAudio`, a
 * card and each overlay `picture`. Input i is part i.
 */
function filterScript({ parts, width, height, rate, hasMusic = false }) {
  const sound = `aresample=${SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  const silence = (seconds, i) => `aevalsrc=0:c=stereo:s=${SAMPLE_RATE}:d=${seconds},aformat=sample_fmts=fltp[a${i}];`;
  const fit = `scale=${width}:${height}:force_original_aspect_ratio=decrease`;
  const lines = [];
  let input = parts.length;
  const total = totalSeconds(parts);
  let brollInput = parts.length + overlaysOf(parts).length;
  const musicInput = brollInput + brollOf(parts).length;
  let backdropInput = musicInput + (hasMusic ? 1 : 0);
  parts.forEach((part, i) => {
    const seconds = round(secondsOf(part));
    const overlays = part.overlays || [];
    const broll = part.broll || [];
    const stages = broll.length + overlays.length;
    const picture = stages ? `[b${i}]` : `[v${i}]`;
    if (part.greenScreen) {
      // The green is keyed out of the clip first (keeping what is left see-through),
      // then the clip is laid over its backdrop, which is cut to fill the picture.
      const g = backdropInput;
      backdropInput += 1;
      lines.push(`${keyFilter(i, part.greenScreen.strength, cropFilter(part.crop))}${fit},setsar=1,format=yuva420p,fps=${rate},`
        + `tpad=stop_mode=clone:stop_duration=1,trim=duration=${seconds},setpts=PTS-STARTPTS[k${i}];`);
      lines.push(`[${g}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},`
        + `setsar=1,format=yuv420p,fps=${rate},tpad=stop_mode=clone:stop_duration=1,trim=duration=${seconds},setpts=PTS-STARTPTS[g${i}];`);
      lines.push(`[g${i}][k${i}]overlay=x=(W-w)/2:y=(H-h)/2:format=auto,format=yuv420p${picture};`);
    } else {
      lines.push(`[${i}:v]${cropFilter(part.crop)}${fit},`
        + `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=${part.type === 'card' ? CARD_COLOR : 'black'},`
        + `setsar=1,format=yuv420p,fps=${rate},`
        // A recording whose picture stops a frame early holds its last frame.
        + `tpad=stop_mode=clone:stop_duration=1,trim=duration=${seconds},setpts=PTS-STARTPTS${picture};`);
    }
    let under = picture;
    let stage = 0;
    const next = () => { stage += 1; return stage === stages ? `[v${i}]` : `[b${i}_${stage}]`; };
    // B-roll first, so a text overlay sits on top of it. Its clock is put on
    // the clip's own (`setpts` + the start), and `enable` shows it only inside its stretch.
    broll.forEach((piece) => {
      const out = next();
      const seconds = round(piece.endS - piece.startS);
      lines.push(`[${brollInput}:v]${cropFilter(piece.crop)}${fit},pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,`
        + `setsar=1,format=yuv420p,fps=${rate},tpad=stop_mode=clone:stop_duration=1,trim=duration=${seconds},`
        + `setpts=PTS-STARTPTS+${round(piece.startS)}/TB[r${brollInput}];`);
      lines.push(`${under}[r${brollInput}]overlay=x=0:y=0`
        + `:enable='gte(t,${round(piece.startS)})*lt(t,${round(piece.endS)})',format=yuv420p${out};`);
      under = out;
      brollInput += 1;
    });
    overlays.forEach((overlay) => {
      const out = next();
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
  if (!hasMusic) {
    lines.push(`[joined]${finished.LOUDNESS},${sound},apad,atrim=duration=${total}[outa]`);
    return lines.join('\n');
  }
  // Voice and music are each brought to one loudness, the music turned down,
  // faded in and out, and mixed: the finished video's own rule (finalRender.js).
  const fadeOutAt = round(Math.max(0, total - finished.MUSIC_FADE_OUT_S));
  lines.push(`[joined]${finished.LOUDNESS},${sound},apad,atrim=duration=${total}[voice];`);
  lines.push(`[${musicInput}:a]${sound},atrim=duration=${total},asetpts=PTS-STARTPTS,${finished.LOUDNESS},${sound},`
    + `volume=${finished.MUSIC_VOLUME},afade=t=in:st=0:d=${finished.MUSIC_FADE_IN_S},`
    + `afade=t=out:st=${fadeOutAt}:d=${finished.MUSIC_FADE_OUT_S}[music];`);
  lines.push('[voice][music]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[outa]');
  return lines.join('\n');
}

function renderArgs({ kind, parts, scriptPath, outPath, fps, rate, musicPath = '' }) {
  const inputs = parts.flatMap((p) => (p.type === 'card'
    ? ['-loop', '1', '-framerate', String(rate), '-t', String(round(p.seconds)), '-i', p.picture]
    : ['-ss', String(round(p.inS)), '-t', String(round(p.outS - p.inS)), '-i', p.path]));
  const words = overlaysOf(parts).flatMap((o) => ['-i', o.picture]);
  const cutaways = brollOf(parts).flatMap((b) => ['-ss', String(round(b.inS)), '-t', String(round(b.endS - b.startS)), '-i', b.path]);
  // Looped for as long as the edit runs; the filter cuts it to length.
  const music = musicPath ? ['-stream_loop', '-1', '-i', musicPath] : [];
  // A backdrop picture is held, a backdrop video looped, for as long as its clip runs.
  const backdrops = keyedOf(parts).flatMap((p) => (p.greenScreen.kind === 'video'
    ? ['-stream_loop', '-1', '-t', String(round(p.outS - p.inS)), '-i', p.greenScreen.path]
    : ['-loop', '1', '-framerate', String(rate), '-t', String(round(p.outS - p.inS)), '-i', p.greenScreen.path]));
  const encode = kind === 'preview'
    ? [...PREVIEW_VIDEO_ARGS, ...PREVIEW_AUDIO_ARGS]
    : [...finished.videoArgs(fps), ...finished.AUDIO_ARGS];
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    ...inputs,
    ...words,
    ...cutaways,
    ...music,
    ...backdrops,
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
  PREVIEW_LONG_SIDE, CARD_PICTURE, partsOf, overlaysOf, brollOf, keyedOf, totalSeconds, rangesOf, pictureSize, filterScript, renderArgs, lengthCheck,
};
