// policy.js -- the authorization ladder, as one pure module.
//
// WHY ONE AXIS. Every action declares TWO numbers in src/schema/tools.json: `level`, the disturbance
// level it typically achieves, and `worstLevel`, the loudest level it can ever fall back to. The owner
// sets ONE ceiling (`policy`), and the ceiling is checked against `worstLevel` -- fail closed, because
// `click`'s usual message door is silent but its UIA fallback is one self-reversing flash, and a
// permission that only counts the happy path would authorise the flash that the owner excluded.
// The result reports the level that actually ran (`level`) and the door that served it (`door`), so
// the difference between "what was asked" and "what happened" stays visible.
//
// THE LEVELS ARE THE OFFICIAL NUMBERING (1 is the loudest):
//   L1 system    real cursor move/click/drag, keyboard or mouse injection. Never without an explicit
//                request AND an open gate; refused outright inside a subagent.
//   L2 focus     one bounded, self-reversing foreground flash (the UIA pattern path), or an explicit
//                app.activate. A write that needs the foreground.
//   L3 restore   minimize/restore/move/resize/topmost -- background window changes that alter what the
//                owner sees but never take the focus or the cursor.
//   L4 silent    reads, window-message clicks/typing, background scroll/hover, clipboard.
//
// NO IO, NO STATE, NO CLOCK. Every function here is answerable from its arguments, which is what makes
// the table testable without a desktop and what keeps a policy decision from depending on when it was
// asked. Drift between this table and tools.json (and the PowerShell mirror in decide.ps1) is a gate
// (scripts/check-policy-table.mjs), not a comment.

/** The four disturbance levels, loudest first. The keys are the numbers the contract uses. */
export const LEVELS = { 1: 'system', 2: 'focus', 3: 'restore', 4: 'silent' };

/** Human labels, index = level. Index 0 is unused so `LEVELS[level]` reads naturally. */
export const LEVEL_LABELS = ['', 'L1 system input', 'L2 foreground focus', 'L3 background restore', 'L4 silent'];

/** The four settings values, quietest first. Each names the LOUDEST level it permits. */
export const POLICY_LEVELS = ['readonly', 'quiet', 'balanced', 'full'];

/**
 * The loudest level each `policy` value permits (1 = everything, 4 = reads only).
 * `balanced` is the default and stops at L2: the message door, the self-reversing UIA path and the
 * background window ops are allowed, L1 (cursor/keyboard/mouse injection) is not.
 * @type {Record<string, number>}
 */
export const POLICY_MIN_LEVEL = {
  readonly: 4,
  quiet: 3,
  balanced: 2,
  full: 1,
};

/**
 * Is `level` at or below what `policy` permits?
 *
 * An unknown `policy` or a level outside 1..4 answers FALSE. That is the whole safety argument of this
 * function: a typo in a bundle patch, a level someone added to tools.json without adding it here, or a
 * caller that invents a level must all fall on the refusing side, because "unparseable setting" and
 * "everything allowed" reading the same way is how a permission system becomes decoration.
 * @param {string} policy @param {number} level @returns {boolean}
 */
export function levelAllowed(policy, level) {
  const min = POLICY_MIN_LEVEL[policy];
  if (typeof min !== 'number') return false;
  if (!Number.isInteger(level) || level < 1 || level > 4) return false;
  return level >= min;
}

/**
 * The action's declared typical level, or 0 for an action nobody declared. Zero is not a level: it is
 * the "undeclared" marker that makes `policyDecision` refuse, because silence about a capability must
 * not read as permission for it.
 * @param {Record<string, any>} table action -> {level, worstLevel, levelFor?}
 * @param {string} action @param {string} [op] @returns {number}
 */
export function levelOf(table, action, op) {
  const entry = table ? table[action] : undefined;
  if (!entry) return 0;
  return declaredNumber(entry, 'level', op);
}

/**
 * The loudest level this (action, op) pair can fall back to. This -- not `level` -- is what the ceiling
 * is compared against, so an action whose quiet path sometimes has to flash is refused under a policy
 * that excludes the flash.
 * @param {Record<string, any>} table @param {string} action @param {string} [op] @returns {number}
 */
export function worstLevelOf(table, action, op) {
  const entry = table ? table[action] : undefined;
  if (!entry) return 0;
  return declaredNumber(entry, 'worstLevel', op);
}

/**
 * Read one numeric declaration, preferring the per-op refinement when the op has one.
 * An entry whose number is missing, fractional or outside 1..4 answers 0 (undeclared -> refused),
 * never a flattering default.
 * @param {Record<string, any>} entry @param {'level'|'worstLevel'} key @param {string} [op]
 * @returns {number}
 */
function declaredNumber(entry, key, op) {
  const perOp = op && entry.levelFor ? entry.levelFor[op] : undefined;
  const raw = typeof perOp === 'number' ? perOp : entry[key];
  return Number.isInteger(raw) && raw >= 1 && raw <= 4 ? raw : 0;
}

/**
 * The level a (action, requested mode) pair actually asks for. When the caller explicitly asks for
 * system input (takeover:true / keyInput:'inject' / the `mouse` action itself) that IS the L1 request;
 * otherwise the declared level stands.
 * @param {Record<string, any>} table @param {string} action @param {boolean} takeoverRequested
 * @param {boolean} keyInjectRequested @param {string} [op] @returns {number}
 */
export function effectiveLevel(table, action, takeoverRequested = false, keyInjectRequested = false, op) {
  if (takeoverRequested || keyInjectRequested) return 1;
  return levelOf(table, action, op);
}

/**
 * The loudest level a `sequence` can reach, from its OWN steps: the minimum of their worst levels.
 * An unknown step action, an empty step list or a non-array answers 1 (the loudest), because a batch
 * whose contents cannot be read is exactly the shape that must not be authorised quietly.
 * @param {any[]} steps @param {Record<string, any>} table @returns {number}
 */
export function sequenceWorst(steps, table) {
  if (!Array.isArray(steps) || steps.length === 0) return 1;
  let worst = 4;
  for (const step of steps) {
    const action = step && typeof step.action === 'string' ? step.action : '';
    const op = step && typeof step.op === 'string' ? step.op : undefined;
    const w = worstLevelOf(table, action, op);
    if (w === 0) return 1; // undeclared inside a batch is the loudest case, not a skip
    if (w < worst) worst = w;
  }
  return worst;
}

/**
 * The level table as `lib/index.js` and the gate both want it: one object per action carrying its two
 * numbers and, where halves differ, the per-op refinement. Reading it through THIS function is the
 * single place the shape is understood; the contract file stays the source of truth.
 * @param {Array<{action:string, level?:number, worstLevel?:number, levelFor?:Record<string,number>}>} tools
 * @returns {Record<string, {level: number, worstLevel: number, levelFor: Record<string, number>}>}
 */
export function levelTable(tools) {
  /** @type {Record<string, {level: number, worstLevel: number, levelFor: Record<string, number>}>} */
  const out = {};
  for (const t of tools ?? []) {
    if (!t || typeof t.action !== 'string') continue;
    out[t.action] = {
      level: Number.isInteger(t.level) ? /** @type {number} */ (t.level) : 0,
      worstLevel: Number.isInteger(t.worstLevel) ? /** @type {number} */ (t.worstLevel) : 0,
      levelFor: (t.levelFor && typeof t.levelFor === 'object') ? /** @type {Record<string, number>} */ (t.levelFor) : {},
    };
  }
  return out;
}

/**
 * Should this action be refused for being above the ceiling? Returns the decision so the caller
 * cannot accidentally invert the boolean: `denied` is the refusal, and the facts a reader needs (the
 * typical level, the worst level, the ceiling) come back already computed.
 *
 * `denied` is TRUE for an action the table does not declare, for a level outside 1..4, and for an
 * unknown policy. `sequence` passes `steps` and is judged by the loudest step.
 * @param {{policy: string, table: Record<string, any>, action: string, op?: string,
 *   takeoverRequested?: boolean, keyInjectRequested?: boolean, steps?: any[]}} q
 * @returns {{denied: boolean, level: number, worst: number, ceiling: number}}
 */
export function policyDecision(q) {
  const declaredLevel = levelOf(q.table, q.action, q.op);
  const declaredWorst = q.action === 'sequence' && q.steps
    ? sequenceWorst(q.steps, q.table)
    : worstLevelOf(q.table, q.action, q.op);
  const forceOne = q.takeoverRequested === true || q.keyInjectRequested === true;
  const level = forceOne ? 1 : declaredLevel;
  const worst = forceOne ? 1 : declaredWorst;
  const ceiling = POLICY_MIN_LEVEL[q.policy];
  const declared = declaredLevel > 0 && declaredWorst > 0;
  return {
    denied: !declared || worst === 0 || typeof ceiling !== 'number' || !levelAllowed(q.policy, worst),
    level,
    worst,
    ceiling: typeof ceiling === 'number' ? ceiling : 4,
  };
}
