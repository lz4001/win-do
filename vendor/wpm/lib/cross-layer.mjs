// cross-layer.mjs -- "the OTHER half of the product just acted" as a refusal, not a surprise.
//
// THE FAILURE THIS PREVENTS. Two processes can drive the same machine: this one (the desktop half) and the
// browser plugin, which reaches the desktop through a support channel. When both act inside the same few
// hundred milliseconds, the second action lands on a surface the first one just changed -- a click on a
// button that moved, a paste into a field that closed. Neither side could detect that before: each layer
// only knew its own last action.
//
// WHY A TIME WINDOW AND NOT A LOCK. A lock between two independent plugins would need a shared broker, a
// lease protocol and a failure mode for a crashed holder -- a large machine for a small problem. The
// question that actually decides anything is narrower: "did the other layer move pixels in the last N ms?"
// It needs one timestamp, and it fails safe: no timestamp (file missing, clock skew) means NO conflict, so
// a fresh install or a rotated log cannot wedge the product.
//
// WHY THE DECISION IS PURE. Both layers need the same rule and neither may drift from the other, so the
// rule lives in one function with the reader injected: the caller supplies the other layer's last activity
// (whatever way it can learn it) and gets a verdict with the numbers that produced it.
//
// WHAT IT IS NOT. It is not a permission check: the caller has already been authorised. It is a
// "look before you move" fact, and the code it produces names exactly that.

/** The code a call gets when the other layer acted inside the window. */
export const CROSS_LAYER_CONFLICT = 'cross_layer_conflict';

/** How recent the other layer's action has to be to count. Chosen to cover one UI settle (~350ms) plus
 *  one capture/round trip, and short enough that a person's own two-handed work never trips it. */
export const DEFAULT_CONFLICT_WINDOW_MS = 1200;

/**
 * The verdict.
 *
 * @param {{ peerLastActivityAt?: number|null, now?: number, windowMs?: number }} input
 * @returns {{ conflict: boolean, code: string, ageMs: number|null, windowMs: number, reason: string }}
 */
export function crossLayerVerdict(input = {}) {
  const windowMs = Number.isFinite(Number(input.windowMs)) && Number(input.windowMs) >= 0
    ? Number(input.windowMs)
    : DEFAULT_CONFLICT_WINDOW_MS;
  const now = Number.isFinite(Number(input.now)) ? Number(input.now) : Date.now();
  const raw = input.peerLastActivityAt;
  const peer = Number.isFinite(Number(raw)) && Number(raw) > 0 ? Number(raw) : null;
  if (peer === null) {
    return {
      conflict: false, code: '', ageMs: null, windowMs,
      reason: 'the other layer has no recorded activity (no timestamp) -- nothing to conflict with',
    };
  }
  // A timestamp in the FUTURE is clock skew, not a conflict: refusing on it would make a machine with two
  // slightly different clocks permanently unusable, and the honest answer is "I cannot tell".
  const age = now - peer;
  if (age < 0) {
    return {
      conflict: false, code: '', ageMs: age, windowMs,
      reason: `the other layer's timestamp is ${-age}ms in the future (clock skew) -- not treated as a conflict`,
    };
  }
  if (age > windowMs) {
    return {
      conflict: false, code: '', ageMs: age, windowMs,
      reason: `the other layer last acted ${age}ms ago, outside the ${windowMs}ms window`,
    };
  }
  return {
    conflict: true,
    code: CROSS_LAYER_CONFLICT,
    ageMs: age,
    windowMs,
    reason:
      `the other layer acted ${age}ms ago (window ${windowMs}ms), so this surface may already have moved; ` +
      'nothing was sent. Re-read the target, then act -- a retry of the same coordinates is a click on whatever is there now',
  };
}

/**
 * The other layer's last activity, read from an audit LOG rather than from a live service.
 *
 * Two properties matter here: it must not throw (a missing or half-written log is normal -- the file is
 * appended by another process), and it must not read the whole file (an audit log grows without bound, and
 * this runs on the hot path of every action). So: read the tail, take the last parseable line that has a
 * numeric `ts`, and answer null when there is none.
 *
 * @param {string} file
 * @param {{ readFileSync: (p: string, enc: string) => string, existsSync: (p: string) => boolean, tailBytes?: number }} fs
 * @returns {{ at: number|null, file: string, why: string }}
 */
export function readPeerActivity(file, fs, tailBytes = 16 * 1024) {
  if (!fs.existsSync(file)) return { at: null, file, why: 'the other layer\'s audit log does not exist (never ran, or rotated away)' };
  let text = '';
  try {
    text = String(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    // checkJs binds `catch` to unknown; the cast is the narrowing step, kept inline so the statement
    // reads exactly as it did before.
    const why = /** @type {any} */ (err)?.message ?? err;
    return { at: null, file, why: `the other layer's audit log could not be read (${String(why)})` };
  }
  const tail = text.length > tailBytes ? text.slice(text.length - tailBytes) : text;
  const lines = tail.split('\n');
  // The first line of a sliced tail is almost always a partial row; dropping it is what keeps a
  // half-written JSON object from being reported as "no activity".
  const candidates = text.length > tailBytes ? lines.slice(1) : lines;
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const line = candidates[i].trim();
    if (!line) continue;
    try {
      const row = JSON.parse(line);
      const ts = Number(row?.ts);
      if (Number.isFinite(ts) && ts > 0) return { at: ts, file, why: '' };
    } catch {
      // A corrupt line is skipped, not fatal: the NEXT one back may be fine.
    }
  }
  return { at: null, file, why: 'no row in the tail carried a numeric ts' };
}
