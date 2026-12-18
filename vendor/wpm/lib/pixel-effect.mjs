// pixel-effect.mjs -- "did the screen move?" answered by comparing two frames.
//
// WHY THIS EXISTS. The a11y path answers effect honestly: read the control's own value back and compare.
// A canvas, a game, a custom-drawn surface has no control to read, so the only evidence the action reached
// the screen is the screen itself. That evidence is weak in a specific way -- a blinking caret, a spinner,
// anti-aliasing on a moving scrollbar and a real state change all look like "some pixels differ" -- so
// this module's job is not "count differences" but "refuse to call a small difference a change".
//
// THREE ANSWERS, NOT TWO. `changed` / `unchanged` / `undecidable`. A boolean would have to guess about the
// middle band, and the guess would be wrong in exactly the case that matters: a click that produced a
// 0.02% flicker would be reported as "applied", the model would move on, and the wrong assumption would
// surface three steps later as a mysterious failure. `undecidable` says what is true -- the frames moved,
// but not enough to attribute -- and carries the numbers so a human can decide.
//
// WHY RAW PIXELS AND NOT PNGs. Decoding a PNG here would mean shipping or hand-rolling a decoder, and a
// second rasteriser would eventually disagree with the one that took the screenshot. The caller supplies
// RGBA bytes (it already has them: the capture path rasterises the frame); this file only compares.
//
// NOTHING HERE IS A THRESHOLD FOR THE WHOLE PRODUCT. Both thresholds are arguments with defaults, so a
// caller that knows its surface (a 4K game vs a 40px toolbar) can say so, and a test can pin the
// boundary behaviour without pretending the defaults are universal.

/** Per-channel delta below which two pixels are the same colour (0-255). Absorbs capture noise. */
export const DEFAULT_CHANNEL_TOLERANCE = 8;

/** Fraction of pixels that must differ before the frames are called changed. */
export const DEFAULT_CHANGED_AT = 0.002;

/** Fraction of pixels below which the frames are called unchanged. Between this and CHANGED_AT is
 *  `undecidable` -- deliberately non-zero, because anti-aliasing is not "nothing happened". */
export const DEFAULT_NOISE_AT = 0.0002;

/** Below this many pixels a frame cannot prove anything (one pixel differs = 100%). */
export const DEFAULT_MIN_PIXELS = 16;

/**
 * @typedef {{ verdict: 'changed'|'unchanged'|'undecidable', changedPixels: number, totalPixels: number,
 *   ratio: number, bounds: {x:number,y:number,w:number,h:number}|null, maxDelta: number,
 *   changedAt: number, noiseAt: number, channelTolerance: number, reason: string }} PixelVerdict
 */

/**
 * Compare two RGBA frames of the SAME size.
 *
 * @param {Uint8Array|Buffer} before
 * @param {Uint8Array|Buffer} after
 * @param {{width:number,height:number}} size
 * @param {{channelTolerance?:number, changedAt?:number, noiseAt?:number, minPixels?:number}} [opts]
 * @returns {PixelVerdict}
 */
export function pixelEffect(before, after, size, opts = {}) {
  const width = Number(size?.width ?? 0);
  const height = Number(size?.height ?? 0);
  const channelTolerance = clamp01to255(opts.channelTolerance ?? DEFAULT_CHANNEL_TOLERANCE);
  const changedAt = clampFraction(opts.changedAt ?? DEFAULT_CHANGED_AT);
  const noiseAt = clampFraction(opts.noiseAt ?? DEFAULT_NOISE_AT);
  const minPixels = Math.max(1, Number(opts.minPixels ?? DEFAULT_MIN_PIXELS));

  const totalPixels = Math.max(0, width * height);
  /** @type {PixelVerdict} */
  const base = {
    verdict: 'undecidable',
    changedPixels: 0,
    totalPixels,
    ratio: 0,
    bounds: null,
    maxDelta: 0,
    changedAt,
    noiseAt,
    channelTolerance,
    reason: '',
  };

  // A size that cannot be compared is an ANSWER, not an exception: the caller is a tool call, and
  // "the two frames are not comparable" is information it can act on.
  if (totalPixels === 0) return { ...base, reason: 'the frame has no size (width/height missing)' };
  if (totalPixels < minPixels) {
    return { ...base, reason: `the frame is ${totalPixels}px, below the ${minPixels}px floor where a difference means something` };
  }
  const expected = totalPixels * 4;
  if (!before || !after || before.length !== expected || after.length !== expected) {
    return {
      ...base,
      reason: `the buffers are not ${width}x${height} RGBA (${expected} bytes): before=${before?.length ?? 0} after=${after?.length ?? 0}`,
    };
  }
  // The SAME buffer is not evidence of "no change": it is evidence of a caller that captured once.
  if (before === after) return { ...base, reason: 'both frames are the same buffer (only one capture was taken)' };

  let changedPixels = 0;
  let maxDelta = 0;
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let i = 0, p = 0; i < expected; i += 4, p += 1) {
    const dr = Math.abs(before[i] - after[i]);
    const dg = Math.abs(before[i + 1] - after[i + 1]);
    const db = Math.abs(before[i + 2] - after[i + 2]);
    const da = Math.abs(before[i + 3] - after[i + 3]);
    const delta = Math.max(dr, dg, db, da);
    if (delta > maxDelta) maxDelta = delta;
    // ANY channel past tolerance counts: a red-only change is still a change on screen.
    if (delta <= channelTolerance) continue;
    changedPixels += 1;
    const x = p % width;
    const y = (p - x) / width;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  const ratio = changedPixels / totalPixels;
  const bounds = changedPixels > 0 ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } : null;

  if (changedPixels === 0) {
    return { ...base, verdict: 'unchanged', changedPixels, ratio, bounds, maxDelta, reason: 'no pixel differs beyond the channel tolerance' };
  }
  if (ratio >= changedAt) {
    return {
      ...base,
      verdict: 'changed',
      changedPixels,
      ratio,
      bounds,
      maxDelta,
      reason: `${changedPixels}/${totalPixels}px (${pct(ratio)}) differ, at or above the ${pct(changedAt)} change threshold`,
    };
  }
  if (ratio < noiseAt) {
    return {
      ...base,
      verdict: 'unchanged',
      changedPixels,
      ratio,
      bounds,
      maxDelta,
      reason: `${changedPixels}/${totalPixels}px (${pct(ratio)}) differ, below the ${pct(noiseAt)} noise floor`,
    };
  }
  return {
    ...base,
    verdict: 'undecidable',
    changedPixels,
    ratio,
    bounds,
    maxDelta,
    reason: `${changedPixels}/${totalPixels}px (${pct(ratio)}) differ: above the noise floor (${pct(noiseAt)}) but below the change threshold (${pct(changedAt)}); a caret, a spinner or a partial redraw looks like this`,
  };
}

/**
 * Render a verdict as the one line a tool result carries.
 * @param {PixelVerdict} v
 * @returns {string}
 */
export function describePixelEffect(v) {
  const head = `pixelEffect=${v.verdict}`;
  if (v.verdict === 'undecidable' && v.totalPixels === 0) return `${head} (${v.reason})`;
  const bits = [`${v.changedPixels}/${v.totalPixels}px=${pct(v.ratio)}`];
  if (v.bounds) bits.push(`bounds=${v.bounds.x},${v.bounds.y} ${v.bounds.w}x${v.bounds.h}`);
  bits.push(`maxDelta=${v.maxDelta}`);
  return `${head} ${bits.join(' ')} -- ${v.reason}`;
}

/**
 * @param {number} fraction
 * @returns {string}
 */
function pct(fraction) {
  // Four decimals on purpose: the interesting numbers here are 0.02% and 0.3%, and "0.0%" would erase
  // exactly the distinction `undecidable` exists to express.
  return `${(fraction * 100).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}%`;
}

/**
 * @param {unknown} v
 * @returns {number}
 */
function clampFraction(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/**
 * @param {unknown} v
 * @returns {number}
 */
function clamp01to255(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 0;
  return Math.min(255, Math.max(0, n));
}
