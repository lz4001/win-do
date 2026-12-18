// approval.js -- the one-time consent for L1 system input, plus the latch the host does not provide.
//
// WHY THIS MODULE EXISTS. L1 is the only level that synthesises OS input (real cursor, key/mouse
// injection). The host exposes an approval seam (`ctx.get('approval')` -> `request({agent, toolName,
// reason})`, outcome `allowed-once | rejected | cancelled | unavailable`), but a seam is not a policy:
// without a latch every L1 call would re-ask, and asking someone who already said no is a second
// disturbance dressed as a question. So the answer is latched per AGENT for the session: one grant
// widens L1 for that agent and no other; one denial closes it for that agent and no other.
//
// FAIL CLOSED IS THE WHOLE POINT. No seam + `requireSystemInputApproval` (the default) is
// `approval_unavailable`, never "allowed by default". Turning the setting off is the documented way
// to run unattended, and the audit line then records `unapproved=true` so the run stays attributable.
// `forceUserActive` is an idle-check override and deliberately not consulted here: skipping "is the
// owner at the keyboard" is not the same question as "did the owner consent to synthetic input".
// The two codes this module can answer with, written in the exact literal shape scripts/check-refusals.mjs
// scans (`const refusal = '<code>'`). The scan is deliberately dumb -- one regex over five files -- so a
// code cannot be introduced without the gate noticing. Naming them once here also means the call sites
// below cannot drift from the declaration.
const refusal = 'approval_denied';
const refusal2 = 'approval_unavailable';
export const REFUSAL_DENIED = refusal;
export const REFUSAL_UNAVAILABLE = refusal2;

/** agent key -> 'granted' | 'denied'. Module scope: the latch lives as long as this plugin instance. */
const LATCH = new Map();

/**
 * The key a latch is scoped to. `exec.agent` is optional on older hosts and absent in the MCP
 * projection; the host half then shares the `'host'` latch, which is the conservative choice -- an
 * approval granted in one session does not silently widen the next one on a host that cannot name it.
 * @param {any} agent @returns {string}
 */
export function agentKey(agent) {
  if (!agent || typeof agent !== 'object') return 'host';
  const id = agent.id ?? agent.sessionId ?? (agent.session && agent.session.id);
  return id === undefined || id === null || id === '' ? 'host' : String(id);
}

/** `true` when the caller is a delegated subagent (delegationDepth > 0). @param {any} agent */
export function isSubagent(agent) {
  return Boolean(agent && Number(agent.delegationDepth) > 0);
}

/**
 * The host's approval service, when it is reachable. Read through `ctx.get` because that is the
 * Cordis seam a plugin may use without importing host values (the plugin must load on hosts that do
 * not ship this service at all).
 * @param {any} ctx @returns {{request: Function}|null}
 */
export function getApprovalSeam(ctx) {
  try {
    const seam = ctx && typeof ctx.get === 'function' ? ctx.get('approval') : null;
    return seam && typeof seam.request === 'function' ? seam : null;
  } catch {
    return null;
  }
}

/**
 * Ask for (or recall) the one-time L1 consent for this agent.
 *
 * @param {{ctx: any, agent?: any, toolName: string, reason: string, requireApproval?: boolean}} q
 * @returns {Promise<{ok: boolean, approved?: boolean, latched?: boolean, unapproved?: boolean,
 *   code?: string, reason?: string}>}
 */
export async function ensureSystemInputApproval(q) {
  const key = agentKey(q.agent);
  const latched = LATCH.get(key);
  if (latched === 'granted') return { ok: true, approved: true, latched: true };
  if (latched === 'denied') {
    return {
      ok: false, latched: true, code: refusal,
      reason: 'the owner already declined the one-time system-input approval for this agent; the decision stands for the session and is not re-asked. Next step: a human decision, not a retry',
    };
  }
  const seam = getApprovalSeam(q.ctx);
  if (!seam) {
    if (q.requireApproval === false) return { ok: true, approved: false, unapproved: true };
    return {
      ok: false, code: refusal2,
      reason: 'the host exposes no approval service, so nobody can consent to synthetic input. '
        + 'Next step: run this step without L1, or the owner turns requireSystemInputApproval off and the '
        + 'audit line records unapproved=true -- silence is not consent',
    };
  }
  let outcome;
  try {
    outcome = await seam.request({
      ...(q.agent ? { agent: q.agent } : {}),
      toolName: q.toolName,
      reason: q.reason,
    });
  } catch (err) {
    return {
      ok: false, code: refusal2,
      reason: `the approval request could not be made (${String(/** @type {any} */ (err)?.message ?? err)}); nothing ran`,
    };
  }
  if (outcome === 'allowed-once') {
    LATCH.set(key, 'granted');
    return { ok: true, approved: true };
  }
  if (outcome === 'rejected') {
    LATCH.set(key, 'denied');
    return {
      ok: false, latched: true, code: refusal,
      reason: 'the owner declined the one-time system-input approval; nothing ran, and the denial is latched for this agent so it is not re-asked. Next step: a human decision, not a retry',
    };
  }
  // cancelled / unavailable / anything else: fail closed WITHOUT latching a denial, because a
  // withdrawn prompt is not a decision. The next L1 call may ask again when a human is present.
  return {
    ok: false, code: refusal2,
    reason: `the approval request settled '${String(outcome)}' -- not a grant. Nothing ran`,
  };
}

/** Test seam: forget every latched decision. Never called from the product path. */
export function _resetApprovalLatch() {
  LATCH.clear();
}
