// turn.js — the turn object: what a session is doing RIGHT NOW, kept out of the tool call.
//
// WHY THIS FILE EXISTS (0.30.0). The HUD is currently created and destroyed around ONE call: a caller
// that clicks, types and then screenshots gets three HUDs, three arming phases and three fades for what
// the owner experiences as one task. Moving the lifecycle up to a TURN is what the progress overlay
// (0.30.0-rc.2+) also needs, because "step 2 of a task" cannot be counted inside a single call.
//
// THE HOST DOES NOT GIVE US A TURN ID. Measured from the shipped d.ts (app.asar, 2026-12-13):
//   ToolExecutionInput = { callId, rootCallId?, name, agent?: {id}, signal }
//   ToolBatchInput     = { calls, signal, agent?, toolSet?, log?: { turn, step } }
// The turn number exists only on the BATCH LOG callback, never on the single-call execute path. So the
// key has to be built here, and the shape below is the conservative one:
//
//   key = agent.id + rootCallId        when the host supplies a root call id
//   key = agent.id + an idle-timeout segment   when it does not
//
// rootCallId is the host's own "this call is a child of that one" identity; two native calls in one step
// share a root id, and a new step is a new root id. That is the closest thing to a turn the tool can
// observe, and it is what makes "same turn" falsifiable rather than inferred.
//
// THE IDLE FALLBACK IS NOT DECORATION. In the MCP projection there is no host at all and `exec` is
// absent, so both halves must still produce a sane key: the same session id ('host') plus a segment
// that rolls over after `turnIdleMs` of silence. A wrong key here is worse than no key: it would make
// the HUD say "step 7" on the first action of a new task, which is exactly the "looks like it is
// working" failure this repository is written against.

/**
 * One turn's accumulated facts. Deliberately content-free: no argument values, no window titles, no
 * coordinates. Everything here is countable or a fixed name, because this object is what the progress
 * overlay will draw and a screenshot of it must never carry the owner's data (0.30.0-rc.3 asserts it).
 * @typedef {{
 *   key: string,
 *   startedAt: number,
 *   lastAt: number,
 *   steps: number,
 *   lastAction: string,
 *   injectedChars: number,
 *   takenOver: boolean,
 * }} WpmTurn
 */

/** How long a gap still counts as the same turn. Zero disables the idle split entirely. */
export const DEFAULT_TURN_IDLE_MS = 20000;

/**
 * The identity a turn is keyed on. Exported because the assertion in test/turn-test.mjs is about THIS
 * function, not about a HUD that happens to draw the right number.
 * @param {{agent?: any, rootCallId?: any, callId?: any, [key: string]: any} | undefined} exec
 * @returns {{agentKey: string, rootCallId: string}}
 */
export function turnIdentity(exec) {
  const agent = exec && exec.agent;
  const id = agent && typeof agent === 'object'
    ? (agent.id ?? agent.sessionId ?? (agent.session && agent.session.id))
    : undefined;
  const agentKey = id === undefined || id === null || id === '' ? 'host' : String(id);
  const root = exec && typeof exec === 'object' ? exec.rootCallId : undefined;
  return { agentKey, rootCallId: root === undefined || root === null || root === '' ? '' : String(root) };
}

/**
 * The map of live turns, plus the one function that decides whether a call joins the current turn.
 *
 * The map is capped and the oldest idle entry is dropped rather than grown: a resident plugin that kept
 * one object per session forever would be a leak with a friendly name. Eight is far more than one host
 * uses at a time and small enough to never matter.
 */
export class TurnTracker {
  /** @param {{idleMs?: number, now?: () => number, max?: number}} [opts] */
  constructor(opts = {}) {
    this.idleMs = Number.isFinite(opts.idleMs) ? Number(opts.idleMs) : DEFAULT_TURN_IDLE_MS;
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this.max = Number.isFinite(opts.max) ? Number(opts.max) : 8;
    /** @type {Map<string, WpmTurn>} */
    this.turns = new Map();
  }

  /**
   * Record one call and return the turn it belongs to. Mutating on read is deliberate: the caller
   * records a step by ASKING for the turn, so there is no way to run an action and forget to count it.
   * @param {{agent?: any, rootCallId?: any, callId?: any, [key: string]: any} | undefined} exec
   * @param {{action: string, takeover?: boolean, chars?: number}} facts
   * @returns {WpmTurn & {isNew: boolean}}
   */
  join(exec, facts) {
    const { agentKey, rootCallId } = turnIdentity(exec);
    const at = this.now();
    // The key names the turn: a new root id IS a new turn, and with no root id the idle gap is what
    // separates two tasks in one session.
    let key = rootCallId ? agentKey + '#' + rootCallId : agentKey;
    let turn = this.turns.get(key);
    const stale = turn !== undefined && rootCallId === '' && this.idleMs > 0 && at - turn.lastAt > this.idleMs;
    if (turn === undefined || stale) {
      // Without a root id, a new segment needs a key of its own -- reusing the agent key would overwrite
      // the previous turn's counters and make "cross turn resets to zero" unobservable.
      if (stale) key = agentKey + '@' + String(at);
      turn = {
        key, startedAt: at, lastAt: at, steps: 0,
        lastAction: '', injectedChars: 0, takenOver: false,
      };
      this.turns.set(key, turn);
      this.prune(at);
    }
    turn.steps += 1;
    turn.lastAt = at;
    turn.lastAction = String(facts.action ?? '');
    if (facts.takeover === true) turn.takenOver = true;
    if (Number.isFinite(facts.chars) && Number(facts.chars) > 0) turn.injectedChars += Number(facts.chars);
    return { ...turn, isNew: turn.steps === 1 };
  }

  /** The turn a key currently names, or undefined. Used by the HUD to ask "is this still the same task".
   * @param {string} key @returns {WpmTurn|undefined} */
  get(key) { return this.turns.get(key); }

  /** Drop the oldest entry when the map is at its cap. Idle entries go first; ties break on age. */
  /** @param {number} at */
  prune(at) {
    if (this.turns.size <= this.max) return;
    /** @type {WpmTurn[]} */
    const entries = [...this.turns.values()].sort((a, b) => a.lastAt - b.lastAt);
    while (this.turns.size > this.max && entries.length) {
      const victim = entries.shift();
      if (victim && victim.lastAt !== at) this.turns.delete(victim.key);
    }
  }

  /** Test seam: how many turns are live right now. */
  size() { return this.turns.size; }
}

/**
 * The fields a worker request carries so the engine can join the same turn. Empty for a call with no
 * exec context at all, so an MCP caller's payload is byte-identical to 0.29.x.
 * @param {{agent?: any, rootCallId?: any, callId?: any, [key: string]: any} | undefined} exec
 * @param {WpmTurn} [turn]
 * @returns {Record<string, any>}
 */
export function turnFields(exec, turn) {
  if (!exec || typeof exec !== 'object') return {};
  const { agentKey, rootCallId } = turnIdentity(exec);
  /** @type {Record<string, any>} */
  const out = { turnKey: turn ? turn.key : agentKey + (rootCallId ? '#' + rootCallId : '') };
  if (turn) {
    out.turnStep = turn.steps;
    out.turnStartedAt = turn.startedAt;
  }
  return out;
}
