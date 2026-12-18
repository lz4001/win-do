// disposition.js -- "may I retry this call?" answered from the action's own contract, not from a vibe.
//
// WHY THIS IS A SEPARATE PURE FUNCTION. A model that has just been refused has exactly two useful
// moves: change the call, or retry it unchanged. Which one is right is a property of the ACTION, and
// it is knowable BEFORE anything runs. Left to prose it gets guessed wrong in the expensive
// direction -- retrying a click is how a double-submit happens, and refusing to retry a read is how a
// turn gets spent on nothing. So the answer is computed once, next to the ladder it belongs to, and
// the caller is handed one word.
//
// THE THREE WORDS, and what each one licenses:
//   safe    -- re-running produces the same observable state. Reads, and writes that are idempotent
//              by construction (writing the same text into the same field). Retrying is correct.
//   unsafe  -- re-running can produce a SECOND effect: a click that fires twice, a key that types
//              twice, a launch that starts a second process. Retrying is the bug; change the call.
//   unknown -- the answer depends on facts this function does not have (what the window does, whether
//              the owner moved, what the app does with a repeat). Do not retry blind: read first.
//
// IMPORTANT: safe is about REPEATABILITY, not about permission. A call can be perfectly safe to retry
// and still be refused (the ceiling, the allowlist); this function never speaks to that. It also says
// nothing about whether the FIRST attempt succeeded -- effectState does, and they are different
// questions that were being conflated.
//
// RULES (one line each; every branch below is one of these, and test/disposition-test.mjs covers each):
//   windows, status, snapshot, screenshot, preview, clipboard(read)  -> safe     (pure reads)
//   clipboard(write)                                                -> safe     (same bytes land twice)
//   focus                                                           -> safe     (idempotent target)
//   window(minimize|restore|move|resize|topmost)                    -> safe     (declarative state)
//   type                                                            -> safe     (replace, or append the same text: the field ends up identical)
//   click, key, hover, drag, mouse, launch                          -> unsafe   (each fires an effect)
//   sequence                                                        -> unsafe   (it contains steps; one of them may)
//   scroll                                                          -> unsafe   (relative: a repeat scrolls twice)
//   anything unrecognised                                           -> unknown  (never guess 'safe')

/** @typedef {'safe'|'unsafe'|'unknown'} WpmDisposition */

/** Actions whose repeat leaves the world in the same state. */
const SAFE_ACTIONS = new Set(['windows', 'status', 'snapshot', 'screenshot', 'preview', 'focus', 'type']);

/** Actions that fire an effect per invocation. */
const UNSAFE_ACTIONS = new Set(['click', 'key', 'hover', 'drag', 'mouse', 'launch', 'sequence', 'scroll']);

/** The clipboard is the one action whose disposition depends on its op. */
const SAFE_CLIPBOARD_OPS = new Set(['read', 'write']);

/** The window action is declarative: naming the same state twice lands in the same state. */
const SAFE_WINDOW_OPS = new Set(['minimize', 'restore', 'move', 'resize', 'topmost']);

/**
 * What retrying this call would mean.
 * @param {string} action the action name, as the tool declares it
 * @param {Record<string, any>} [args] the call's own arguments (only `op` is consulted)
 * @returns {WpmDisposition}
 */
export function disposition(action, args = {}) {
  const a = typeof action === 'string' ? action : '';
  if (SAFE_ACTIONS.has(a)) return 'safe';
  if (UNSAFE_ACTIONS.has(a)) return 'unsafe';
  if (a === 'clipboard') {
    const op = args && typeof args.op === 'string' ? args.op : 'read';
    // An unknown op is not a read: it will be refused by the schema, and 'safe' would invite a retry
    // of a call that never had a legal form.
    return SAFE_CLIPBOARD_OPS.has(op) ? 'safe' : 'unknown';
  }
  if (a === 'window') {
    const op = args && typeof args.op === 'string' ? args.op : '';
    return SAFE_WINDOW_OPS.has(op) ? 'safe' : 'unknown';
  }
  return 'unknown';
}

/**
 * One short clause for the status line. Kept here so the wording cannot drift from the rule.
 * @param {WpmDisposition} d
 * @returns {string}
 */
export function dispositionHint(d) {
  if (d === 'safe') return 'retrying is fine (the repeat lands in the same state)';
  if (d === 'unsafe') return 'do NOT retry blind (a repeat fires a second effect)';
  return 'read before retrying (the repeat depends on facts this call does not have)';
}
