// index.js — the host half: one tool, one worker, and the refusal vocabulary kept intact.
//
// THE SHAPE OF THIS FILE IS THE FORM DECISION. R3.1' in spec.md recorded the fork as
//   A. DSH native plugin: the host registers the tool directly; PowerShell is a sidecar.
//   B. MCP server: the host talks to a separate MCP process over stdio.
// The owner chose A on 2026-11-19. Concretely that means: no `@modelcontextprotocol/sdk`, no bridge
// row, no second Node process — the tool is registered here and the only child process is the
// PowerShell worker, which the engine already needed in either form.
//
// WHY ONE TOOL AND NOT FIVE. src/schema/tools.json names eight actions as the contract surface. The
// host convention (shell / terminal / read / write in this same build) is one tool with an action
// discriminator, because every registered tool is resident schema on every turn — eight entries
// describing one engine is a standing token cost for no gain in capability. The contract is
// preserved exactly: same eight actions, same fourteen refusal codes, same required arguments. The
// mapping is asserted in test/plugin-test.mjs against the contract file, so "we project to one tool"
// cannot quietly become "we support seven actions". 0.5.0's three new actions went into the SAME one
// tool for the same reason the earlier five did: the token argument does not weaken when the surface
// grows.
//
// THE THREE THINGS THIS FILE MUST GET RIGHT, each of which would look like a working plugin while
// being wrong:
//   1. A disappeared worker must not become a dead tool. The client restarts once and reports.
//   2. A refusal must survive as a refusal. It is returned in the result text with its code, never
//      swallowed and never turned into a generic failure — R3.2 forbids canned messages.
//   3. `paused` and `enabled` are server-side gates. They are checked here, before any worker call,
//      because a prompt-level hint is not a switch (R2.5).
import { createConfigSchema, CONFIG_DEFAULTS } from './config.js';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { WorkerClient, workerScript, abortLatchPath, engineRoot } from './engine.js';
import { elevateScript, startElevatedHelper } from './elevation.js';
import { ACTIONS, PARAMETERS, TOOL_NAME, hostParameterSpec, resolveDefineTool } from './host-tools.js';
import { TOOL_DESCRIPTION } from './descriptions.js';
import { disposition, dispositionHint } from './disposition.js';
import { evaluateProof } from './proof-window.mjs';
import { LEVEL_LABELS, effectiveLevel, levelTable, policyDecision } from './policy.js';
import { agentKey, ensureSystemInputApproval, isSubagent } from './approval.js';
import { auditDir, auditLine, auditPath, auditWrite } from './audit.js';
import { launchLogAppend, launchLogRead, launchLogPath } from './launch-log.js';
import { TurnTracker, turnFields } from './turn.js';
import { snapshotAcrossWindows as aggregateAcrossWindows } from './cross-window.mjs';
import { crossLayerVerdict, readPeerActivity } from './cross-layer.mjs';

/**
 * The two levels each action declares (typical `level`, loudest `worstLevel`) and its per-op
 * refinements, read ONCE from the contract file -- not copied into a table here. The reason is this
 * repo's most repeated lesson: three hand-kept copies of one vocabulary drift
 * (scripts/check-refusals.mjs exists because of it), and a policy table written in two places would be
 * the same bug with permission semantics attached. If the file cannot be read the table is EMPTY, and
 * an empty table makes `policyDecision` answer denied for everything -- fail closed, never fail open.
 * @type {Record<string, {level: number, worstLevel: number, levelFor: Record<string, number>}>}
 */
/** Actions that CHANGE the desktop. Reads are exempt from the cross-layer guard by design (see the gate). */
const CROSS_LAYER_WRITES = new Set(['click', 'type', 'key', 'scroll', 'hover', 'drag', 'mouse', 'clipboard', 'window', 'launch', 'sequence']);

/** Contract text for the read-only reference action: full refusal summaries plus the notes moved out
 * of the per-turn MCP description. Read once, fail closed to an empty reference instead of crashing. */
const CONTRACT_DOC = (() => {
  try { return JSON.parse(readFileSync(new URL('../src/schema/tools.json', import.meta.url), 'utf8')); }
  catch { return null; }
})();

/**
 * The worker lifecycle state, mutually exclusive by construction: no spawn yet, a spawn that exited
 * before it could answer, or a registered worker that is alive now. Pure so the tri-state can be
 * asserted from synthetic client shapes without a desktop or a PowerShell child.
 * @param {{started?: boolean, alive?: boolean, lastExit?: {code?: number|null, signal?: string|null, stderrLast?: string}|null}} client
 * @returns {{workerState: 'never-started'|'exited-early'|'registered-and-alive', workerExitCode?: number|null, workerExitSignal?: string|null, workerStderrLast?: string}}
 */
export function workerStateOf(client) {
  if (!client || client.started !== true) return { workerState: 'never-started' };
  if (client.alive === true) return { workerState: 'registered-and-alive' };
  const last = client.lastExit && typeof client.lastExit === 'object' ? client.lastExit : {};
  return {
    workerState: 'exited-early',
    workerExitCode: last.code ?? null,
    workerExitSignal: last.signal ?? null,
    workerStderrLast: typeof last.stderrLast === 'string' ? last.stderrLast : '',
  };
}

/** Where the BROWSER half publishes its actions. The two layers agree on the path, not on a protocol:
 *  each one's audit log is append-only JSONL with a numeric `ts`, which is all this needs. */
function crossLayerPeerLog() {
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const dsh = process.env.DSH_HOME || join(home, '.dsh');
  return join(dsh, 'cache', 'dsh-browser-cdp', 'panel-audit.log');
}

/** Cross-window snapshot budget: how many titled windows one search will read. Six is more than a
 *  desktop has of the same app in normal use, and few enough that the aggregate stays one call's cost. */
const CROSS_WINDOW_MAX = 6;

const LEVEL_TABLE = (() => {
  try {
    const doc = JSON.parse(readFileSync(new URL('../src/schema/tools.json', import.meta.url), 'utf8'));
    return levelTable(doc.tools ?? []);
  } catch { return {}; }
})();

// ---- THE PUBLIC CONTRACT IS THE SOURCE OF TRUTH, AND THIS FILE IS CHECKED AGAINST IT ----------
//
// types/index.d.ts is what a consumer imports and what `scripts/check-types.mjs` proves a strict
// client accepts. The typedef block below IMPORTS that same file, so the annotations in this
// implementation are checked against the shipped promise rather than against a private copy of it:
// rename a field in types/index.d.ts and `scripts/check-jsdoc.mjs` turns this file red. That
// direction is the whole point -- a generated .d.ts (what a TypeScript rewrite would emit here) has
// no `WpmAction`/`RefusalCode`/`WpmArgs` at all, so it could not do this.
//
// (The first version of this block used `// @typedef` lines. Those are comments, not JSDoc: nothing
// was declared, and the checker answered "Cannot find name 'WpmArgs'". A JSDoc block is required.)
/**
 * @typedef {import('../types/index.d.ts').WpmAction} WpmAction
 * @typedef {import('../types/index.d.ts').WpmArgs} WpmArgs
 * @typedef {import('../types/index.d.ts').RefusalCode} RefusalCode
 * @typedef {import('../types/index.d.ts').WpmResult} WpmResult
 * @typedef {import('../types/index.d.ts').WpmExec} WpmExec
 */

/**
 * The settings object `apply` derives from the Cordis config. Spelled out because the config VALUE is
 * `{}` at the type level -- config.js validates it at runtime, and a validator's output is not a
 * static fact -- so without this every one of the ten reads under `apply` reports "does not exist on
 * type '{}'". The property list here must match `FIELDS` in config.js; both are checked by
 * test/plugin-test.mjs.
 * @typedef {object} WpmSettings
 * @property {boolean} enabled
 * @property {number} settleMs
 * @property {number} requestTimeoutMs
 * @property {string} powershellPath
 * @property {boolean} overlay
 * @property {boolean} logWorkerStderr
 * @property {boolean} takeoverAllowed
 * @property {boolean} keyInjectAllowed
 * @property {boolean} elevationHelper
 * @property {number} takeoverMaxMs
 * @property {number} takeoverArmMs
 * @property {string} hudLanguage
 * @property {boolean} progressOverlay
 * @property {string} progressPosition
 * @property {number} snapshotMaxElements
 * @property {number} screenshotMaxWidth
 * @property {number} shotsKeep
 * @property {boolean} appLaunchAllowed
 * @property {string[]} appLaunchAllow
 * @property {'readonly'|'quiet'|'balanced'|'full'} policy
 * @property {number} policyIdleMs
 * @property {number} auditKeep
 * ---- 0.25.0 L1 system input. Every route has its own switch and every default is OFF, so an upgrade
 * cannot start synthesising input on its own. `requireSystemInputApproval` is the opposite polarity on
 * purpose: the absence of a consent service must not read as consent.
 * @property {boolean} mouseInjectAllowed
 * @property {boolean} requireSystemInputApproval
 * @property {'off'|'allowlist'} appConsentMode
 * @property {string[]} appConsentAllow
 * @property {boolean} mcp
 * @property {'deny'|'allow'} mcpSystemInput
 */

/**
 * A refusal thrown before the worker is reached. The two extra fields are the whole point: the caller
 * path reads `err.refusal` for the code and `err.reason` for the sentence, so typing this as a plain
 * `Error` would lose the vocabulary that makes a refusal actionable.
 * @typedef {Error & {refusal?: RefusalCode, reason?: string}} WpmError
 */

/**
 * One worker envelope, as engine.js documents it. `result` is deliberately `any`: its shape is the
 * PowerShell engine's JSON-lines protocol, and pretending to type it from this side would be the
 * "type safety over half the system" mistake in miniature.
 * @typedef {object} Envelope
 * @property {boolean} [ok]
 * @property {string} [error]
 * @property {any} [result]
 */

/**
 * The Cordis context surface this plugin touches, and nothing more. `logger` is optional everywhere it
 * is used (`logger.warn?.(...)`) because a host that supplies no logger must still work.
 * @typedef {object} CordisContext
 * @property {{register: (tool: any) => void}} tools
 * @property {{info?: (m: string) => void, warn?: (m: string) => void}} [logger]
 * @property {(event: string, fn: () => void) => void} [on]
 */

/** Stable Cordis plugin name (this is what a profile entry points at). */
export const name = 'windows-parallel';

/** Services that must exist before the tool can register. */
export const inject = ['tools'];

/**
 * The settings schema is resolved once, at module load, because Cordis reads `Config` synchronously
 * as a standard-schema value (it calls `Config['~standard'].validate(config)`). A factory function
 * here -- the first version of this file -- fails activation with
 * `Cannot read properties of undefined (reading 'validate')`, which is only visible by booting a real
 * profile. See lib/config.js.
 */
const resolvedConfig = await createConfigSchema();
export const Config = resolvedConfig.schema;
export const configSource = resolvedConfig.source;

/**
 * Resolved at module load, not inside `apply`. Cordis treats whatever `apply` returns as a
 * disposable effect, so an `async apply` returns a Promise and the plugin dies with "Invalid effect"
 * -- the second activation failure found by booting a real profile. Anything asynchronous therefore
 * has to finish before `apply` runs, which top-level await makes possible and keeps `apply` sync.
 */
const resolvedTools = await resolveDefineTool();
export const toolHelperSource = resolvedTools.source;

/**
 * 0.29.0 -- which language the HUD should draw in.
 *
 * `auto` resolves through Node's own Intl, which is the only locale source this half of the plugin has:
 * the host's locale is a CLIENT service (gen-cordis-inspect-catalog lists `locale` under CLIENT_SERVICES
 * and `locale/change` under CLIENT_EVENTS), and the host half of this plugin deliberately imports no
 * host values at load time. Intl is in the runtime, needs no injection, and answers the question the
 * setting actually asks: "what language is this process running in".
 *
 * The result is the PRIMARY SUBTAG, because the engine ships ten tables keyed that way. An explicit
 * setting is passed through untouched -- clamping it here would make `status` report a language the
 * owner did not choose; the engine is the one that knows the table set and it reports what it used.
 * @param {unknown} configured
 * @returns {string}
 */
export function resolveHudLocale(configured) {
  const raw = typeof configured === 'string' ? configured.trim() : '';
  if (raw && raw.toLowerCase() !== 'auto') return raw;
  /** @type {string} */
  let tag = '';
  try {
    tag = new Intl.DateTimeFormat().resolvedOptions().locale || '';
  } catch {
    tag = '';
  }
  if (!tag) return 'en';
  const primary = tag.toLowerCase().split(/[-_]/)[0];
  return primary || 'en';
}

/**
 * Register the tool. `apply` is the whole host half; there is no client half yet, which is
 * deliberate: the overlay / pill / hotkey layer is task_54 and gets its own commit. A plugin with a
 * working tool and no UI is usable; a plugin with UI and no working tool is a demo.
 * @param {CordisContext} ctx
 * @param {Record<string, any>} [config]
 * @returns {void}
 */
export function apply(ctx, config = {}) {
  /** @type {WpmSettings} */
  const settings = {
    enabled: resolveSetting(config.enabled, true),
    settleMs: resolveSetting(config.settleMs, 350),
    requestTimeoutMs: resolveSetting(config.requestTimeoutMs, 20000),
    powershellPath: resolveSetting(config.powershellPath, ''),
    overlay: resolveSetting(config.overlay, true),
    logWorkerStderr: resolveSetting(config.logWorkerStderr, false),
    // ---- R3 gates. Both default false: with them off this build behaves exactly like 0.1.6, so an
    // upgrade cannot silently start moving the owner's cursor. The gates live HERE, before the worker,
    // because a prompt-level hint is not a switch (same reasoning as `enabled`/`paused`).
    takeoverAllowed: resolveSetting(config.takeoverAllowed, false) === true,
    keyInjectAllowed: resolveSetting(config.keyInjectAllowed, false) === true,
    // 0.22.0: off by default, and independent of the two above. Enabling it authorises ONE UAC prompt for
    // a second process above this one's integrity level; it does not authorise moving the cursor.
    elevationHelper: resolveSetting(config.elevationHelper, false) === true,
    takeoverMaxMs: clampSetting(resolveSetting(config.takeoverMaxMs, 10000), 500, 60000, 10000),
    takeoverArmMs: clampSetting(resolveSetting(config.takeoverArmMs, 800), 0, 5000, 800),
    // 0.29.0: the language the HUD draws in. 'auto' means "follow this process's locale", resolved by
    // resolveHudLocale below; anything else is used as given and the ENGINE decides whether it is one of
    // the ten it ships (it falls back to English and REPORTS what it used, so a typo is visible in
    // `status` rather than silently English on a Chinese desktop).
    hudLanguage: resolveSetting(config.hudLanguage, 'auto'),
    // 0.30.0-rc.5: the task-level card. Two settings, both read defensively -- a boolean that arrived as
    // the string 'true' must not turn the card on, and a preset name is passed through for the ENGINE to
    // validate, because the engine is the side that owns the six it implements (same rule as hudLanguage).
    progressOverlay: resolveSetting(config.progressOverlay, false) === true,
    progressPosition: resolveSetting(config.progressPosition, 'bottom-right'),
    // ---- 0.5.0 read-path settings. Forwarded, never silently clamped on the caller's behalf: the
    // engine is the one that reports what it actually used (maxElements/shotsKeep ride back on the
    // result), so "the setting took" is observable rather than assumed.
    snapshotMaxElements: clampSetting(resolveSetting(config.snapshotMaxElements, 300), 1, 5000, 300),
    screenshotMaxWidth: clampSetting(resolveSetting(config.screenshotMaxWidth, 0), 0, 7680, 0),
    shotsKeep: clampSetting(resolveSetting(config.shotsKeep, 10), 1, 200, 10),
    // ---- 0.7.0 desktop gates. Read defensively because a whitelist is a list of AUTHORIZATIONS: a
    // non-array, an empty entry, or a stray space must never turn into "everything is allowed".
    appLaunchAllowed: resolveSetting(config.appLaunchAllowed, false) === true,
    appLaunchAllow: normalizeAllowList(resolveSetting(config.appLaunchAllow, [])),
    // ---- 0.25.0 L1 system input. Every route has its own switch and every default is OFF, so an
    // upgrade cannot start synthesising input on its own. `requireSystemInputApproval` is the opposite
    // polarity on purpose: it defaults ON, because the absence of a consent service must not read as
    // consent. `mcp` is set only by lib/mcp-server.mjs, never by a host config, and it chooses between
    // the approval seam (DSH) and the configured MCP default (deny).
    mouseInjectAllowed: resolveSetting(config.mouseInjectAllowed, false) === true,
    requireSystemInputApproval: resolveSetting(config.requireSystemInputApproval, true) !== false,
    appConsentMode: resolveSetting(config.appConsentMode, 'off') === 'allowlist' ? 'allowlist' : 'off',
    appConsentAllow: normalizeAllowList(resolveSetting(config.appConsentAllow, [])),
    mcp: resolveSetting(config.mcp, false) === true,
    mcpSystemInput: resolveSetting(config.mcpSystemInput, 'deny') === 'allow' ? 'allow' : 'deny',
    // ---- 0.7.0 authorization model. `policy` is the ONE knob that says how far this plugin may go
    // without asking again; the per-action `level`/`worstLevel` in src/schema/tools.json is the other
    // axis, so adding an action never means adding a setting.
    policy: normalizePolicy(resolveSetting(config.policy, 'balanced')),
    policyIdleMs: clampSetting(resolveSetting(config.policyIdleMs, 3000), 0, 60000, 3000),
    auditKeep: clampSetting(resolveSetting(config.auditKeep, 2000), 100, 200000, 2000),
  };

  const logger = ctx.logger ?? console;
  // ---- the marker -----------------------------------------------------------------------------
  // Deliberately fire-and-forget and deliberately AFTER the action has answered: this is a visual
  // aid, not part of the result, and making it synchronous would put 19ms (plus a one-time ~875ms
  // overlay start) on every click. Two rules keep it honest:
  //   * it is fired after the action request resolves, so a slow overlay start can never delay the
  //     action the user is waiting for;
  //   * the first failure is WARNED, not swallowed -- an overlay that never appears would otherwise
  //     make the README's "AI cursor is a click-through overlay" claim silently untrue.
  // Cost measured over the real worker protocol (.tmp/worker-overlay.mjs): start ~875ms once,
  // marker 19ms, status 15ms, stop ~660ms.
  /** @type {Promise<any>|null} */
  let overlayReady = null;
  let overlayWarned = false;
  // One warning for the card, not one per call: a surface that cannot start would otherwise write the
  // same line for every action in a task, and a log nobody reads is the same as no log.
  let progressWarned = false;
  const ensureOverlay = () => {
    if (overlayReady) return overlayReady;
    overlayReady = client.request({ action: 'overlay', on: true }).then((env) => {
      if (!env.ok) throw new Error(env.error || 'overlay start refused');
      const st = env.result?.state ?? {};
      if (!st.running) throw new Error(st.reason || 'overlay reported not running');
      if (st.hotkeyRegistered === false) {
        logger.warn?.(`[windows-parallel] pause hotkey unavailable: ${st.reason || 'RegisterHotKey failed'}`);
      } else if (st.hotkeyLabel && st.hotkeyLabel !== 'Ctrl+Alt+Q') {
        logger.warn?.(`[windows-parallel] Ctrl+Alt+Q is owned by another app; the pause key is ${st.hotkeyLabel}`);
      }
      return st;
    }).catch((err) => {
      overlayReady = null;                     // let the next action retry rather than latch off
      if (!overlayWarned) {
        overlayWarned = true;
        logger.warn?.(`[windows-parallel] marker overlay unavailable (${err.message}); actions still work`);
      }
      throw err;
    });
    return overlayReady;
  };
  /**
   * Place the marker at a PHYSICAL screen point. Never awaited by the caller path.
   * Placement RETRIES until the overlay reports running or a 6 s deadline passes -- not as a
   * bandage but because the old single-shot silently broke the shipped promise: a cold worker's
   * handshake can expire while the overlay is genuinely still starting (measured: WPF JIT past the
   * budget), the marker request was then skipped, and the click had already answered so nobody ever
   * retried. A promise with a race window is a promise that loses the race sometimes. The deadline
   * is BOUNDED and a confirmed-dead start (a reason with starting=false) stops the loop immediately
   * and warns -- endless patience would just hide a broken surface.
   * @param {number} x @param {number} y @returns {void}
   */
  const markPoint = (x, y) => {
    if (!settings.overlay || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const mx = Math.round(x);
    const my = Math.round(y);
    void (async () => {
      await ensureOverlay().catch(() => {});     // kick the start; its own failures are warned there
      const deadline = Date.now() + 6000;
      for (;;) {
        const env = await client.request({ action: 'marker', x: mx, y: my }).catch(() => null);
        const res = env?.result;
        if (env?.ok && res?.ok !== false) return;               // placed
        if (res && res.reason === 'overlay not running') {
          const st = await client.request({ action: 'overlay', on: true }).catch(() => null);
          const state = st?.result?.state;
          if (state && state.running) continue;                  // up now; retry placement
          if (state && !state.starting && state.reason) {
            if (!overlayWarned) {
              overlayWarned = true;
              logger.warn?.(`[windows-parallel] marker overlay failed to start (${state.reason}); actions still work`);
            }
            return;                                              // dead for a named reason: stop
          }
        }
        if (Date.now() >= deadline) {
          if (!overlayWarned) {
            overlayWarned = true;
            logger.warn?.('[windows-parallel] marker was not placed within 6s of the click; actions still work');
          }
          return;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
    })().catch(() => { /* warned inside; a marker must never become an unhandled rejection */ });
  };
  logger.info?.(`[windows-parallel] config schema: ${configSource}`);
  // The engine directory is needed twice: workerScript() resolves it for the sidecar, and the elevation
  // launcher lives beside it. Resolved once here so a packaged layout (lib/ and src/engine/ under the same
  // root) is stated rather than assumed by two independent joins.
  const wpmEngineRoot = engineRoot();
  const client = new WorkerClient({
    powershellPath: settings.powershellPath,
    script: workerScript(),
    requestTimeoutMs: settings.requestTimeoutMs,
    onStderr: (line) => {
      if (settings.logWorkerStderr) logger.warn?.(`[wpm worker] ${line}`);
    },
    onExit: ({ code }) => {
      logger.warn?.(`[windows-parallel] engine worker exited (code=${code}); it will restart on the next call`);
    },
    // 0.11.0 G7: the timeout kill is the host pulling the plug, so the host records it. An audit
    // line with event=worker_killed is what lets a reader tell "the worker died" apart from
    // "this code stopped it on purpose at its deadline", which the engine half cannot say.
    onTimeoutKill: ({ pid, action }) => {
      const w = auditWrite(auditLine({
        action: String(action ?? ''), hwnd: '', tier: '', policy: settings.policy,
        decision: 'allow', code: 'worker_killed', event: 'worker_killed',
        detail: `pid=${pid} killed after ${client.requestTimeoutMs}ms without an answer; restarts=${client.restarts}/${client.maxRestarts}`,
      }), { keep: settings.auditKeep });
      if (!w.ok) auditFailures += 1;
      logger.warn?.(`[windows-parallel] engine worker pid=${pid} killed at its request deadline (action=${action})`);
    },
  });

  // ---- 0.22.0 the elevated write route, from the host side ---------------------------------------
  // Three facts, and the reason they are kept HERE rather than in the worker is that this is the layer that
  // may wait on a human. The worker's request budget is the tool's latency; a UAC dialog is neither.
  //   elevPid   the worker generation this consent was issued for. Keying on the pid rather than on a
  //             boolean means a worker restart self-heals: the new worker has a new identity and a dead
  //             helper's parent, so `already attempted` cannot outlive the process it described. Without
  //             that, one declined prompt would disable elevation for the rest of the plugin's life even
  //             after the owner changed their mind.
  //   elevLast  the launcher's answer, replayed to every later caller so the second elevated write says
  //             "the prompt was declined" instead of prompting again. Asking twice for one "no" is
  //             harassment, and it is the behaviour the takeover gate already documents for its own dialog.
  //   elevBusy  the in-flight launch, shared. Two model turns racing at one elevated window must produce
  //             ONE dialog, not a stack of them.
  /** @type {{reason: string, ok: boolean, helperPid: number, waitedMs: number, killed?: boolean, raw?: string}|null} */
  let elevLast = null;
  let elevPid = 0;
  /** @type {Promise<any>|null} */
  let elevBusy = null;
  const elevLauncher = elevateScript(wpmEngineRoot);

  /**
   * Ask once, per worker generation. Resolves with the launcher's answer; never rejects.
   * @returns {Promise<{ok: boolean, reason: string, helperPid: number, waitedMs: number}>}
   */
  function requestElevation() {
    if (!settings.elevationHelper) {
      return Promise.resolve({ ok: false, reason: 'disabled', helperPid: 0, waitedMs: 0 });
    }
    if (elevBusy && elevPid === client.workerPid) return elevBusy;
    // The identity and the pid only exist once the worker is spawned, and start() is the same idempotent
    // entry the request path uses. A worker that will not start is reported, not retried from here: the
    // restart cap and its `worker_wedged` code belong to engine.js, and duplicating that decision in two
    // places is how the two halves disagree about whether the engine is alive.
    try { client.start(); } catch {
      return Promise.resolve({ ok: false, reason: 'worker_unavailable', helperPid: 0, waitedMs: 0 });
    }
    if (!client.workerPid || !client.elevGuid) {
      return Promise.resolve({ ok: false, reason: 'no-worker-pid', helperPid: 0, waitedMs: 0 });
    }
    const generation = client.workerPid;
    elevBusy = startElevatedHelper({
      powershellPath: client.powershellPath,
      script: elevLauncher,
      guid: client.elevGuid,
      token: client.elevToken,
      parentPid: generation,
      // Longer than one action and shorter than a human's full attention span. The launcher is killed at
      // this bound, which leaves NO helper behind (it never got past the dialog); an owner who consents at
      // 60s finds the setting reported as timed out and can retry after the next worker restart.
      timeoutMs: 45000,
    }).then((r) => {
      elevPid = generation;
      elevLast = r;
      if (!r.ok) elevBusy = null;   // a failure is replayed as a reason, not re-attempted as a prompt
      return r;
    });
    return elevBusy;
  }

  /**
   * Wire the host's cancellation into the worker. THE WORKER IS SINGLE-THREADED: while it is inside an
   * action it cannot read a new request, so an 'abort' request alone would be answered only after the
   * action it was meant to stop. The engine therefore polls a latch FILE at the path this writes, and
   * the worker request is sent as well (fire-and-forget) so an idle worker clears its flag too.
   * Two channels because one of them is a local file write that cannot be lost to a wedged loop.
   */
  const activeLatches = new Set();
  /** @param {WpmExec|undefined} exec @returns {() => void} */
  const armAbort = (exec) => {
    const signal = exec?.signal;
    if (!signal || typeof signal.addEventListener !== 'function') return () => {};
    const onAbort = () => {
      const pid = client.child?.pid;
      if (!pid) return;
      const latch = abortLatchPath(pid);
      try {
        mkdirSync(dirname(latch), { recursive: true });
        writeFileSync(latch, 'abort', 'utf8');
        activeLatches.add(latch);
      } catch { /* the HUD button and the abort chord remain available */ }
      void client.request({ action: 'abort' }).catch(() => {});
    };
    if (signal.aborted) { onAbort(); return () => {}; }
    signal.addEventListener('abort', onAbort, { once: true });
    return () => signal.removeEventListener('abort', onAbort);
  };

  // resolveDefineTool() answers EITHER the host's builder or the local shim, and the two declare
  // structurally different option types (the host's requires its own ParameterSchemaSpec and a
  // readonly output envelope; the shim takes the simplified spec). Destructuring the union directly
  // checks every option against BOTH at once, which is unsatisfiable by any honest shape -- measured
  // as three TS2322 errors at the call below with the 0.2.3 host types. The one call site that spans
  // the two builders is therefore the one place that is untyped; everything else stays checked.
  const { defineTool } = /** @type {{ defineTool: (options: any) => any }} */ (resolvedTools);

  // Counted rather than logged-and-forgotten: an audit that silently fails to write would leave the
  // operator with a log that LOOKS complete. The count is reported in the result text when non-zero.
  let auditFailures = 0;

  /**
   * The audit line for one call, built once so every exit path writes the same SHAPE. A refusal path
   * that forgot to record would be the hole that makes an audit log useless, so this is called from a
   * single place in `execute` rather than from each return.
   * @param {WpmArgs} args @param {string} decision @param {string} code
   * @param {Record<string, any>} [extra]
   * @returns {{ok:boolean, wrote:boolean, error?:string}}
   */
  const writeAudit = (args, decision, code, extra) => {
    const r = auditLine({
      action: String(args.action ?? ''), hwnd: String(args.hwnd ?? ''),
      tier: String(extra?.tier ?? levelText(effectiveLevel(LEVEL_TABLE, String(args.action ?? ''),
        args.takeover === true, args.keyInput === 'inject', args.op))),
      level: extra?.level,
      door: extra?.door,
      approved: extra?.approved,
      agentScope: extra?.agentScope,
      viaClient: extra?.viaClient,
      policy: settings.policy, decision, code,
      userActiveAgeMs: extra?.userActiveAgeMs, effect: String(extra?.effect ?? ''),
      latencyMs: extra?.latencyMs, detail: extra?.detail,
      forced: args.forceUserActive === true,
      // The two content-free facts about a launch (R1: the whitelist cannot make arguments safe, so the
      // record is what makes a bad one reviewable).
      ...(args.action === 'launch' ? { target: String(args.target ?? ''), args: String(args.args ?? '') } : {}),
      // Clipboard and type: lengths only. A log that copied the clipboard or the typed text would be a
      // second place a secret lives, and the second place is the one nobody protects.
      ...(args.action === 'clipboard' ? { op: String(args.op ?? ''), format: String(args.format ?? 'text') } : {}),
      ...(typeof args.text === 'string' ? { chars: args.text.length } : {}),
      ...(typeof extra?.chars === 'number' ? { resultChars: extra.chars } : {}),
    });
    const w = auditWrite(r, { keep: settings.auditKeep });
    if (!w.ok) auditFailures += 1;
    return w;
  };

  // 0.30.0: one tracker per plugin instance, so "this call belongs to the turn that is already running"
  // is a fact the host half owns. Created here rather than per call because the whole point is that the
  // second call can see the first one; a per-call object would count to one forever and look correct.
  // The idle window follows the engine's own "the owner is here" window so there is one number to tune.
  const turns = new TurnTracker({ idleMs: settings.policyIdleMs > 0 ? Math.max(settings.policyIdleMs * 5, 5000) : 0 });

  /**
   * Keep the task-level card in step with the turn (0.30.0-rc.5). Never awaited, never throws.
   *
   * The card is a CONVENIENCE, so nothing about it may change what an action returns or how long it
   * takes: this is fire-and-forget, it runs only when the setting is on, and every failure is swallowed
   * after one warning. The two calls it makes are the same two an operator would make by hand -- start
   * (or update) the surface, then tell it which turn it is showing -- which is why the logic lives here
   * and not in the engine: only this half knows the turn's key, step and elapsed time.
   *
   * @param {any} turn @param {boolean} done @returns {void}
   */
  const trackProgress = (turn, done) => {
    if (!settings.progressOverlay || !turn) return;
    void (async () => {
      const req = {
        action: 'progress', on: true,
        // The preset is passed through, not validated here: the engine owns the six it implements and
        // reports the one it used, so a typo shows up in state.preset instead of silently meaning default.
        preset: settings.progressPosition,
        lang: resolveHudLocale(settings.hudLanguage),
        turnAction: turn.lastAction,
        turnStep: turn.steps,
        turnElapsedMs: Math.max(0, Date.now() - turn.startedAt),
        injectedChars: turn.injectedChars,
        turnKey: turn.key,
        // 20s: long enough that a person reading the card sees it finish, short enough that it is gone
        // before the next task starts in any normal use. The next turn replaces it regardless.
        lingerMs: done ? 20000 : 0,
        done: done === true,
      };
      const env = await client.request(req).catch(() => null);
      if (env && env.ok === false && !progressWarned) {
        progressWarned = true;
        logger.warn?.(`[windows-parallel] progress card did not start (${env.refusal || 'unknown'}); actions still work`);
      }
    })().catch(() => { /* the card must never become an unhandled rejection */ });
  };

  /** Build the worker request for one action. Throws for arguments the action cannot use. */
  /** @param {WpmArgs} args @returns {any} */
  function toRequest(args) {
    const settleMs = clampSettle(args.settleMs ?? settings.settleMs);
    // The takeover fields are attached ONLY when the caller asked for them AND the gate is open. When a
    // gate is closed the field is STRIPPED, not forwarded: a worker that received takeover:true would be
    // free to act on it, and the safe answer to "the gate is off" is the silent-tier request, which the
    // engine then refuses or serves by its own table (task_26).
    const takeover = args.takeover === true && settings.takeoverAllowed;
    const keyInput = takeover && args.keyInput === 'inject' && settings.keyInjectAllowed ? 'inject' : 'none';
    // takeoverArmMs is the OWNER's patience, not the caller's: it comes from settings and is forwarded so
    // the settings surface actually controls the pre-move cancellation window (a setting that never
    // reaches the engine is a form, not a switch).
    const takeoverFields = takeover
      ? {
        takeover: true,
        takeoverMaxMs: refuseOutOfRange(args.takeoverMaxMs, 500, 60000, settings.takeoverMaxMs, 'takeoverMaxMs'),
        takeoverArmMs: settings.takeoverArmMs,
        // 0.29.0: the HUD's language travels with the takeover request because the HUD is created by the
        // ENGINE, on the worker side. Resolved here (Node's Intl) because that is where the process
        // locale lives; the engine then reports the language it ACTUALLY used.
        hudLanguage: resolveHudLocale(settings.hudLanguage),
        ...(keyInput === 'inject' ? { keyInput } : {}),
      }
      : {};
    // ---- 0.7.0 authorization fields, forwarded to the engine for the door actions. The host has ALREADY
    // refused anything above the ceiling (so a refusal here costs zero worker requests); these travel so
    // the engine can apply the idle check, which needs a measurement only it can take.
    const authFields = {
      policy: settings.policy,
      requiredLevel: effectiveLevel(LEVEL_TABLE, args.action, args.takeover === true, args.keyInput === 'inject', args.op),
      level: effectiveLevel(LEVEL_TABLE, args.action, args.takeover === true, args.keyInput === 'inject', args.op),
      policyIdleMs: settings.policyIdleMs,
      ...(args.forceUserActive === true ? { forceUserActive: true } : {}),
      // 0.22.0: the helper permission, forwarded the same way takeover is -- present only when the OWNER
      // switched it on. A worker that received helperAllowed from a caller could reach a High-IL helper that
      // was never consented for it; stripping it here is what makes "the setting is off" mean the route does
      // not exist rather than "the route exists and something remembers not to use it".
      ...(settings.elevationHelper ? { helperAllowed: true } : {}),
    };
    switch (args.action) {
      case 'windows':
        return { action: 'windows' };
      case 'monitors':
        // 0.32.0: read-only, no arguments. The engine already enumerates monitors to size its rails;
        // this exposes that same list so a caller can attribute a screenshot's screenRect to a screen
        // instead of assuming monitor 0.
        return { action: 'monitors' };
      case 'status':
        return { action: 'status' };
      case 'handoff': {
        // 0.33.0: the person's lease. `op` is a closed set validated HERE so a typo costs no worker
        // request, and ttlMs is clamped (not rejected) because an out-of-range ttl can only ever mean
        // "longer/shorter than allowed" -- the clamp is reported in the lease that comes back.
        const op = typeof args.op === 'string' && args.op.trim() !== '' ? args.op.trim() : 'status';
        if (!['hold', 'release', 'status'].includes(op)) {
          return result('handoff', false, 'invalid_argument', `op must be hold|release|status, got ${JSON.stringify(args.op)}`);
        }
        return {
          action: 'handoff',
          op,
          ...(op === 'hold' ? { ttlMs: refuseOutOfRange(args.ttlMs, 1000, 3600000, 600000, 'ttlMs') } : {}),
        };
      }
      case 'snapshot':
        // A READ. maxElements is the SETTING unless the caller asked for a specific cap, and
        // interactableOnly defaults ON because the frame exists to be decided on, not to be dumped.
        requireArg(args, 'hwnd', 'snapshot');
        return {
          action: 'snapshot',
          hwnd: args.hwnd,
          maxElements: refuseOutOfRange(args.maxElements, 1, 5000, settings.snapshotMaxElements, 'maxElements'),
          interactableOnly: args.interactableOnly !== false,
          sinceSnapId: typeof args.sinceSnapId === 'string' ? args.sinceSnapId : '',
          // 0.26.0 drill-down. Both are clamped rather than rejected: root=0/depth=0 is the plain
          // snapshot, so an out-of-range value can only ever mean "the caller wanted a bound I do not
          // have" and refusing would cost a round trip to say nothing new.
          root: refuseOutOfRange(args.root, 0, 5000, 0, 'root'),
          depth: refuseOutOfRange(args.depth, 0, 64, 0, 'depth'),
          // 0.26.0 find: a substring filter, not a second walker. Empty means 'no filter', so an
          // omitted argument is byte-identical to the pre-0.26 call.
          find: typeof args.find === 'string' ? args.find : '',
          intent: typeof args.intent === 'string' ? args.intent : '',
        };
      case 'screenshot':
        // fullScreen is the ONLY way to capture without naming a window, and it must be asked for:
        // silently capturing the owner's whole desktop would be exactly the overreach this product
        // refuses elsewhere. A non-fullscreen capture with no hwnd is refused here, before the worker.
        if (args.fullScreen !== true) requireArg(args, 'hwnd', 'screenshot');
        // 0.32.0 crop rectangle. Refused HERE, before the worker: a capture is the most expensive read
        // this product has, and a three-number rectangle can only be a caller bug -- paying for a
        // screenshot to then reject its geometry would be the wrong order.
        let region;
        if (args.region !== undefined) {
          const r = Array.isArray(args.region) ? args.region : null;
          if (!r || r.length !== 4 || !r.every((n) => typeof n === 'number' && Number.isFinite(n))) {
            throw refusal('invalid_argument',
              'region must be [x, y, width, height] with four finite numbers, got ' + JSON.stringify(args.region));
          }
          region = r;
        }
        return {
          action: 'screenshot',
          hwnd: args.fullScreen === true ? (args.hwnd ?? '') : args.hwnd,
          fullScreen: args.fullScreen === true,
          maxWidth: refuseOutOfRange(args.maxWidth, 0, 7680, settings.screenshotMaxWidth, 'maxWidth'),
          // 0.32.0: the longest-edge cap. Unlike maxWidth it survives a portrait crop; 0 keeps the
          // pre-0.32 behaviour, which is what the regression case asserts.
          // Forwarded ONLY when asked for: with no region and no maxEdge the request payload stays
          // byte-identical to 0.31.0, which is what the regression case asserts.
          ...(Number(refuseOutOfRange(args.maxEdge, 0, 7680, 0, 'maxEdge')) > 0 ? { maxEdge: args.maxEdge } : {}),
          ...(region ? { region } : {}),
          // 0.31.0-rc.4: OPT-IN outline of the captured rectangle. A decoration, so it is forwarded
          // only when asked for and never changes the result shape when absent.
          ...(args.markRegion === true ? { markRegion: true } : {}),
          shotsKeep: settings.shotsKeep,
        };
      case 'wait': {
        // A READ that polls. Nothing is acted on, so there is no door to measure and no tier to
        // check beyond the read floor. timeoutMs=0 is a single measurement -- useful as 'is it there
        // right now' without a second action name for it.
        requireArg(args, 'hwnd', 'wait');
        const cond = typeof args.condition === 'string' ? args.condition : 'element';
        const conds = ['element', 'window', 'idle'];
        if (!conds.includes(cond)) {
          return result('wait', false, 'invalid_argument', 'condition must be one of ' + conds.join('|') + ', got ' + JSON.stringify(cond));
        }
        const st = typeof args.state === 'string' ? args.state : 'exists';
        if (!['exists', 'enabled'].includes(st)) {
          return result('wait', false, 'invalid_argument', 'state must be exists|enabled, got ' + JSON.stringify(st));
        }
        // Each condition names the argument it cannot work without, here rather than in the worker:
        // a missing titleContains costs no worker request.
        if (cond === 'element' && !args.elementName) return result('wait', false, 'invalid_argument', 'condition=element needs elementName');
        if (cond === 'window' && !args.titleContains) return result('wait', false, 'invalid_argument', 'condition=window needs titleContains');
        if (cond === 'idle' && !(Number(args.idleMs) > 0)) return result('wait', false, 'invalid_argument', 'condition=idle needs idleMs > 0');
        return {
          action: 'wait',
          hwnd: args.hwnd,
          condition: cond,
          elementName: typeof args.elementName === 'string' ? args.elementName : '',
          state: st,
          titleContains: typeof args.titleContains === 'string' ? args.titleContains : '',
          idleMs: refuseOutOfRange(args.idleMs, 1, 600000, 0, 'idleMs'),
          timeoutMs: refuseOutOfRange(args.timeoutMs, 0, 30000, 3000, 'timeoutMs'),
        };
      }
      case 'get': {
        // A READ of one property. It is deliberately NOT routed through the door probe: a property
        // read touches no door, sends no input and starts nothing, so there is no capability to measure.
        // The label path is validated here (a label without a snapshot is a caller mistake we can name
        // before spending a worker request).
        requireArg(args, 'hwnd', 'get');
        const prop = typeof args.property === 'string' ? args.property : 'value';
        const allowed = ['value', 'bounds', 'name', 'enabled', 'patterns', 'automationId', 'offscreen', 'controlType'];
        if (!allowed.includes(prop)) {
          return result('get', false, 'invalid_argument', 'property must be one of ' + allowed.join('|') + ', got ' + JSON.stringify(prop));
        }
        return {
          action: 'get',
          hwnd: args.hwnd,
          label: refuseOutOfRange(args.label, 1, 5000, 0, 'label'),
          elementName: typeof args.elementName === 'string' ? args.elementName : '',
          snapId: typeof args.snapId === 'string' ? args.snapId : '',
          property: prop,
        };
      }
      case 'preview':
        // Silent by construction: no click, no focus, no input queue entry. The engine draws the
        // marker and answers with the element UNDER the point as text.
        requireArg(args, 'hwnd', 'preview');
        requireArg(args, 'x', 'preview');
        requireArg(args, 'y', 'preview');
        return {
          action: 'preview', hwnd: args.hwnd,
          x: Math.round(/** @type {number} */ (args.x)),
          y: Math.round(/** @type {number} */ (args.y)),
        };
      case 'click':
        requireArg(args, 'hwnd', 'click');
        requireArg(args, 'x', 'click');
        requireArg(args, 'y', 'click');
        // The two casts state what `requireArg` just enforced: `WpmArgs.x/y` are optional in the
        // public contract (click requires them, windows does not), and the guard above is the only
        // thing that narrows them. A checker cannot see through a separate function's throw, so this
        // is where the guarantee is recorded -- not a suppression, since requireArg throws for both
        // undefined and null before this line is reached.
        //
        // THE COORDINATE SPACE IS EXPLICIT. 'image' without a shotId is refused HERE, before any worker
        // request: image pixels only mean something relative to a capture, and reinterpreting them as
        // screen pixels would click somewhere plausibly wrong -- the exact failure mode `stale_ref`
        // exists for. A label rides along with its snapId so the engine can resolve the ELEMENT.
        const space = args.space === 'image' ? 'image' : 'screen';
        if (space === 'image' && (typeof args.shotId !== 'string' || args.shotId === '')) {
          throw refusal('stale_screenshot', 'space:"image" needs the shotId of the screenshot whose pixels you are pointing at; no worker request was made and no coordinate was reinterpreted');
        }
        return {
          action: 'click', hwnd: args.hwnd, x: Math.round(/** @type {number} */ (args.x)), y: Math.round(/** @type {number} */ (args.y)), settleMs,
          ...authFields,
          ...(space === 'image' ? { space: 'image', shotId: args.shotId } : {}),
          ...labelField(args),
          ...takeoverFields,
        };
      case 'type':
        requireArg(args, 'hwnd', 'type');
        if (typeof args.text !== 'string' || args.text.length === 0) {
          // Refused here rather than sent: a write of nothing succeeds silently on every channel,
          // so an empty string is indistinguishable from a dead door.
          throw refusal('unreachable', 'type needs a non-empty text; an empty write cannot be verified');
        }
        return {
          action: 'type', hwnd: args.hwnd, text: args.text,
          elementName: args.elementName ?? '', replace: args.replace === true, settleMs,
          ...authFields,
          // Forwarded only when it is one of the three values the engine declares; anything else is
          // dropped to the default HERE rather than passed on, because the engine's ValidateSet would
          // turn a model's typo into `action_failed` -- and a schema the host already validates against
          // (validateArguments, plus the registered enum) means a wrong value here did not come from a
          // validated call. The drop is logged into the result by the engine's own caret= field, which
          // always reports what was applied.
          caretPosition: args.caretPosition === 'start' || args.caretPosition === 'end' ? args.caretPosition : 'idle',
          ...labelField(args),
          ...takeoverFields,
        };
      case 'focus':
        requireArg(args, 'hwnd', 'focus');
        if ((typeof args.label !== 'number' || args.label <= 0)) requireArg(args, 'elementName', 'focus');
        return {
          action: 'focus', hwnd: args.hwnd, elementName: args.elementName ?? '', settleMs,
          ...authFields,
          ...labelField(args),
          ...takeoverFields,
        };
      case 'launch': {
        // The gates are applied in `execute` BEFORE this line is reached, so a refusal costs no worker
        // request at all; this function only shapes an authorised call. `args` is passed through as one
        // command line -- the whitelist vouches for the program, not for its arguments, which is exactly
        // why the audit records both.
        requireArg(args, 'target', 'launch');
        return {
          action: 'launch', target: args.target,
          ...(typeof args.args === 'string' && args.args ? { args: args.args } : {}),
          waitMs: refuseOutOfRange(args.waitMs, 0, 30000, 3000, 'waitMs'),
          policy: settings.policy, policyIdleMs: settings.policyIdleMs,
          launchAllowed: settings.appLaunchAllowed,
          allowList: settings.appLaunchAllow,
          ...(args.forceUserActive === true ? { forceUserActive: true } : {}),
        };
      }
      case 'clipboard': {
        if (args.op !== 'read' && args.op !== 'write') {
          throw refusal('action_failed', "clipboard needs op:'read' or op:'write'; no worker request was made");
        }
        const format = args.format === 'image' ? 'image' : 'text';
        if (args.op === 'write' && format === 'text' && (typeof args.text !== 'string' || args.text.length === 0)) {
          // Same rule as `type`: an empty write cannot be told apart from a clipboard the owner already
          // cleared, and "the write worked" would then be a claim about nothing.
          throw refusal('action_failed', 'clipboard write needs text; an empty write is indistinguishable from an already-empty clipboard');
        }
        return {
          action: 'clipboard', op: args.op, format,
          ...(format === 'text' && args.op === 'write' ? { text: args.text } : {}),
          ...(format === 'image' && typeof args.shotId === 'string' ? { shotId: args.shotId } : {}),
        };
      }
      case 'window': {
        // An action with no target window is not a convenience, it is the ability to move something
        // nobody named -- so `hwnd` stays mandatory and "the front window" is not a selector here.
        requireArg(args, 'hwnd', 'window');
        const op = String(args.op ?? '');
        if (!['minimize', 'restore', 'move', 'resize', 'topmost'].includes(op)) {
          throw refusal('action_failed', `window needs op=minimize|restore|move|resize|topmost, not '${args.op ?? ''}'; no worker request was made`);
        }
        if (op === 'move' && (typeof args.x !== 'number' || typeof args.y !== 'number')) {
          throw refusal('action_failed', 'window move needs x and y in physical screen pixels; guessing the current position would make the move unreviewable');
        }
        if (op === 'resize' && (typeof args.width !== 'number' || typeof args.height !== 'number')) {
          throw refusal('action_failed', 'window resize needs width and height');
        }
        return {
          action: 'window', hwnd: args.hwnd, op,
          ...(op === 'move' ? { x: Math.round(/** @type {number} */ (args.x)), y: Math.round(/** @type {number} */ (args.y)) } : {}),
          ...(op === 'resize' ? { width: Math.round(/** @type {number} */ (args.width)), height: Math.round(/** @type {number} */ (args.height)) } : {}),
          // 0.23.0: `window` is the third surface that can face an elevated target, and it is the one where
          // the kernel says nothing -- the call returns true and the window stays where it was. Same rule as
          // authFields: the field exists only because the OWNER switched the setting on.
          ...(settings.elevationHelper ? { helperAllowed: true } : {}),
        };
      }
      // ---- 0.25.0 the level-admitted primitives ---------------------------------------------
      case 'key': {
        requireArg(args, 'hwnd', 'key');
        requireArg(args, 'key', 'key');
        const direction = args.direction === 'down' || args.direction === 'up' ? args.direction : 'press';
        return {
          action: 'key', hwnd: args.hwnd, key: String(args.key),
          modifiers: Array.isArray(args.modifiers) ? args.modifiers.map((m) => String(m)) : [],
          direction,
          keyInput: 'inject',
          ...authFields,
          ...takeoverFields,
          ...(args.confirm === true ? { confirm: true } : {}),
        };
      }
      case 'scroll': {
        requireArg(args, 'hwnd', 'scroll');
        requireArg(args, 'x', 'scroll');
        requireArg(args, 'y', 'scroll');
        if (typeof args.deltaY !== 'number' || !Number.isFinite(args.deltaY)) {
          throw refusal('invalid_argument', 'scroll needs deltaY in wheel notches x120 (-120 = one notch down); no worker request was made');
        }
        return {
          action: 'scroll', hwnd: args.hwnd,
          x: Math.round(/** @type {number} */ (args.x)), y: Math.round(/** @type {number} */ (args.y)),
          deltaY: refuseOutOfRange(args.deltaY, -12000, 12000, 0, 'deltaY'),
          deltaX: refuseOutOfRange(args.deltaX ?? 0, -12000, 12000, 0, 'deltaX'),
          settleMs,
          ...authFields,
        };
      }
      case 'hover':
        requireArg(args, 'hwnd', 'hover');
        requireArg(args, 'x', 'hover');
        requireArg(args, 'y', 'hover');
        return {
          action: 'hover', hwnd: args.hwnd,
          x: Math.round(/** @type {number} */ (args.x)), y: Math.round(/** @type {number} */ (args.y)),
          settleMs,
          ...authFields,
        };
      case 'drag': {
        requireArg(args, 'hwnd', 'drag');
        requireArg(args, 'x', 'drag');
        requireArg(args, 'y', 'drag');
        const button = ['left', 'right', 'middle'].includes(String(args.mouseButton)) ? String(args.mouseButton) : 'left';
        return {
          action: 'drag', hwnd: args.hwnd,
          x: Math.round(/** @type {number} */ (args.x)), y: Math.round(/** @type {number} */ (args.y)),
          deltaX: refuseOutOfRange(args.deltaX ?? 0, -8000, 8000, 0, 'deltaX'),
          deltaY: refuseOutOfRange(args.deltaY ?? 0, -8000, 8000, 0, 'deltaY'),
          mouseButton: button,
          settleMs,
          ...authFields,
          ...takeoverFields,
          ...(args.confirm === true ? { confirm: true } : {}),
        };
      }
      case 'mouse': {
        requireArg(args, 'hwnd', 'mouse');
        requireArg(args, 'x', 'mouse');
        requireArg(args, 'y', 'mouse');
        const button = ['left', 'right', 'middle'].includes(String(args.mouseButton)) ? String(args.mouseButton) : 'left';
        const direction = args.direction === 'up' ? 'up' : 'down';
        return {
          action: 'mouse', hwnd: args.hwnd,
          x: Math.round(/** @type {number} */ (args.x)), y: Math.round(/** @type {number} */ (args.y)),
          mouseButton: button, direction,
          ...authFields,
          ...takeoverFields,
          ...(args.confirm === true ? { confirm: true } : {}),
        };
      }
      case 'sequence': {
        const steps = normalizeSteps(args.steps);
        return {
          action: 'sequence', steps, settleMs,
          ...authFields,
        };
      }
      default:
        throw refusal('no_hwnd', `unknown action '${args.action}'`);
    }
  }

  const tool = defineTool({
    name: TOOL_NAME,
    // The trimmed, contract-only text: see lib/descriptions.js for what was cut and why.
    description: TOOL_DESCRIPTION,
    parameters: resolvedTools.source === '@deepseek-ai/dsh-tools' ? hostParameterSpec(PARAMETERS) : PARAMETERS,
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          action: { type: 'string', required: true },
          ok: { type: 'boolean', required: true },
          refusal: { type: 'string' },
          text: { type: 'string', required: true },
          // 0.19.0: set only on a successful screenshot when the host exposes an attachments store and
          // accepted the bytes; `attachScreenshotImage` puts the durable reference here and `render`
          // turns it into an image block. Absent everywhere else, so older hosts and non-screenshot
          // actions render exactly the text they always did.
          // `additionalProperties` is EXPLICIT because the host's schema compiler now requires it on every
          // object node, and a bare `{ type: 'object' }` fails the whole tool at boot: measured 2026-12-05,
          // `JsonSchemaError: schema.properties.imageRef.additionalProperties must be explicitly true or
          // false` and the plugin did not activate. `true` is the honest answer, not a convenience -- the
          // value is the host's own ImageAttachmentRef, whose keys belong to the attachments service and
          // change with it. Declaring `false` with no `properties` would forbid exactly the reference we ask
          // the host to hand back.
          imageRef: { type: 'object', additionalProperties: true },
        },
      },
      // `WpmResult.text` is optional in the public contract (a consumer may hold a partial object),
      // but every value that reaches this render is built by `result()` below, which always sets it.
      // The cast records that invariant instead of substituting '' -- an empty string would be a
      // rendered blank, and the text IS the product here.
      // 0.19.0: `render` is the model-facing projection (Cordis: "Pure Native/model rendering"), so a
      // screenshot that `execute` attached to the host's attachment store is handed back as an image
      // block beside the text -- the model sees the picture, not just its path and measurements. The
      // block shape is the host's own (`{type:'image', attachment: ref}`, the ImageAttachmentRef that
      // `attachments.saveImage` returns), never a raw file path. It is PURE: the async save already
      // happened in `execute`; here we only read the reference that call left behind.
      /** @param {WpmArgs} _args @param {WpmResult} value @returns {Array<Record<string, any>>} */
      render: (_args, value) => value?.imageRef
        ? [{ type: 'text', text: /** @type {string} */ (value.text) }, { type: 'image', attachment: value.imageRef }]
        : [{ type: 'text', text: /** @type {string} */ (value.text) }],
    },

    /** @param {WpmArgs} args @param {WpmExec|undefined} exec @returns {Promise<Record<string, any>>} */
    async execute(args, exec) {
      // THE GATE ORDER IS THE SAFETY DESIGN, and each gate that can be answered from settings is answered
      // before the worker is touched -- asserted that way with a request counter in test/plugin-test.mjs.
      //   1 paused  2 policy  3 takeover / keyInject  4 launch gate + whitelist  5 (engine) idle  6 table
      // Every exit below goes through `finish`, because an audit written on one path and forgotten on the
      // next is an audit log that looks complete and is not.
      /** True once the audit line for this call has been written -- any second call is ignored. A
       * boolean, not an object: the field's whole job is "have we recorded this yet". */
      let audited = false;
      // WHO CALLED: the MCP client's own claim from `initialize`, empty for the host's tool surface.
      // Read explicitly (non-enumerable) so it cannot leak into any payload by spreading this object.
      /** @type {string} */
      const viaClient = typeof /** @type {any} */ (exec)?.clientName === 'string'
        ? String(/** @type {any} */ (exec).clientName).slice(0, 64)
        : '';
      /** @param {Record<string, any>} res @returns {Record<string, any>} */
      const finish = (res) => {
        if (!audited) {
          audited = true;
          writeAudit(args, res.ok === true ? 'allow' : 'deny', String(res.refusal ?? ''), {
            effect: res.effect, latencyMs: res.latencyMs, chars: res.chars,
            tier: res.tier, detail: res.refusal ? String(res.text ?? '').slice(0, 200) : undefined,
            level: res.level, door: res.door, approved: res.approved,
            agentScope: res.agentScope, viaClient,
          });
        }
        if (auditFailures) res.text = `${res.text} auditNote=${auditFailures} write(s) failed`;
        return res;
      };
      // Server-side gates first: a paused or disabled engine must refuse before it spends a worker
      // call, and the refusal must name the gate rather than describe a symptom.
      // The MCP reference action is read-only contract text: it never touches a window, the input queue or
      // the worker, so it is answered before the desktop gates. It still writes the normal audit row.
      if (String(args.action ?? '') === 'reference') {
        return finish(result('reference', true, '', referenceText(), { tier: levelText(4), level: 4, door: 'none' }));
      }
      if (!settings.enabled) {
        return finish(result(args.action, false, 'paused', 'windows-parallel is switched off in settings; no action was attempted'));
      }
      // ---- task_53: THE OTHER LAYER MAY HAVE JUST MOVED THE SAME SURFACE -------------------------
      // The browser plugin reaches this desktop through a support channel; when both act inside the same
      // second, the second click lands on a button the first one moved. This is a LOOK BEFORE YOU MOVE
      // check, not a lock: it reads the browser's audit log tail (the only cross-process fact either layer
      // publishes), refuses with a code that says exactly that, and never touches the worker. Reads are
      // exempt -- looking cannot disturb anything, and refusing them would hide the state that explains
      // the refusal.
      // The knobs are ENV, not settings: this is a timing fence, not a policy the owner edits, and the
      // settings surface already has a parity gate that a second source of defaults would have to satisfy.
      if (CROSS_LAYER_WRITES.has(String(args.action ?? '')) && process.env.WPM_CROSS_LAYER !== '0') {
        // Two thin wrappers: the module asks for exactly (path) / (path, 'utf8'), and handing it the
        // full node:fs overloads is a type error that would otherwise be silenced with a cast.
        const peer = readPeerActivity(crossLayerPeerLog(), {
          existsSync: (/** @type {string} */ path) => existsSync(path),
          readFileSync: (/** @type {string} */ path, /** @type {string} */ enc) => readFileSync(path, /** @type {BufferEncoding} */ (enc)),
        });
        const verdict = crossLayerVerdict({
          peerLastActivityAt: peer.at,
          now: Date.now(),
          windowMs: Number(process.env.WPM_CROSS_LAYER_WINDOW_MS) || undefined,
        });
        if (verdict.conflict) {
          // Same shape the other host-emitted codes use, so the vocabulary gate can read the literal.
          const refusal = 'cross_layer_conflict';
          return finish(result(args.action, false, /** @type {RefusalCode} */ (refusal), verdict.reason));
        }
      }
      // ---- 0.25.0 the level ladder. One setting (`policy`) names the LOUDEST level permitted, and the
      // action's WORST level is what it is compared against: a click's usual L4 message door must not
      // authorise the L2 flash it can fall back to. A `sequence` is judged by its loudest step, computed
      // from the steps rather than trusted from the caller.
      const actionName = String(args.action ?? '');
      // ---- 0.25.0 sequence shape, validated BEFORE the ceiling -------------------------------
      // A malformed batch is an ARGUMENT problem, not a permission problem. Letting it reach the ladder
      // would answer policy_denied -- an instruction to go and change a setting that has nothing to do
      // with an empty or nested step list -- and the caller would follow it. Refused here instead, with
      // the code that names the real fix.
      let seqSteps = null;
      if (actionName === 'sequence') {
        try { seqSteps = normalizeSteps(args.steps); } catch (err) {
          const code = /** @type {WpmError} */ (err)?.refusal ?? 'invalid_argument';
          return finish(result(actionName, false, code,
            /** @type {WpmError} */ (err)?.reason ?? String(/** @type {WpmError} */ (err)?.message ?? err)));
        }
      }
      const pd = policyDecision({
        policy: settings.policy, table: LEVEL_TABLE, action: actionName,
        takeoverRequested: args.takeover === true,
        keyInjectRequested: args.keyInput === 'inject' || actionName === 'key',
        op: typeof args.op === 'string' ? args.op : undefined,
        // `seqSteps` is non-null here by construction (the block above throws otherwise); `?? undefined`
        // is what tells the checker that, without a cast that would hide a future reordering.
        ...(actionName === 'sequence' ? { steps: seqSteps ?? undefined } : {}),
      });
      // The audit line records whether a human approved THIS call. Declared here, decided further down by
      // the one-time gate, so every refusal in between can still report `approved:false` honestly.
      let approved = false;
      const subagent = isSubagent(exec && exec.agent);
      const agentScope = subagent ? 'subagent' : 'host';
      const levelLabel = pd.level > 0 ? LEVEL_LABELS[pd.level] : 'an undeclared level';
      // ---- 0.25.0 SUBAGENT FENCE. L1 is refused inside ANY delegated subagent, whatever the settings
      // say: the owner consented to a visible action by the main agent, not to a descendant it spawned.
      if (subagent && pd.worst < 2) {
        const refusal = 'subagent_denied';
        // The scope is repeated in the TEXT as well as the structured field, because the text is what a
        // reader (or a log grep) actually sees, and "which agent was this judged in" is the one fact that
        // distinguishes this refusal from a settings problem.
        return finish(result(actionName, false, refusal,
          `this call asks for L1 system input (${levelLabel}) and it came from a delegated subagent (delegationDepth>0); agentScope=subagent. `
          + 'L1 is refused in every subagent regardless of settings; nothing was sent to the worker and no input was synthesised. '
          + 'Next step: do the L1 step in the main session, or choose an L2/L3/L4 door', { agentScope }));
      }
      if (pd.denied) {
        return finish(result(actionName, false, 'policy_denied',
          `policy='${settings.policy}' allows at most ${LEVEL_LABELS[pd.ceiling] ?? 'an unknown level'} and this call needs ${levelLabel} (worst level ${pd.worst}). Nothing was sent to the worker and no window was touched. Next step is a settings change, not a retry: raise policy in the plugin settings${args.takeover === true ? ' or drop takeover:true' : ''}${args.action === 'clipboard' && args.op === 'write' ? ' (a clipboard READ is allowed at this level)' : ''}`,
          { level: pd.level, agentScope }));
      }
      // ---- R3 gates, BEFORE the worker. A refused takeover costs zero worker requests, which is
      // asserted with a request counter in test/plugin-test.mjs: "the gate is checked" is otherwise
      // indistinguishable from "the gate is checked after the expensive part".
      if (args.takeover === true && !settings.takeoverAllowed) {
        return finish(result(args.action, false, 'takeover_unavailable',
          'takeoverAllowed is off in settings; the action was refused rather than silently downgraded to L4. '
          + 'The silent levels still work without takeover:true' + hwndHint(args)));
      }
      if (args.keyInput === 'inject' && (!settings.keyInjectAllowed || args.takeover !== true)) {
        return finish(result(args.action, false, 'keyinject_unavailable',
          args.takeover !== true
            ? 'keyInput:"inject" is only available with takeover:true: synthetic keys go to the FOREGROUND window, so without the HUD and the cursor contract it would be typing into whatever is in front'
            : 'keyInjectAllowed is off in settings; no keystroke was sent'));
      }
      // ---- 0.25.0 MOUSE INJECTION GATE. Three separate conditions, none implied by another: the owner's
      // switch (default off), the ceiling (only `full` reaches L1) and the caller's explicit takeover:true
      // (the HUD and the cursor contract are the price of the loudest primitive). Refused, never downgraded.
      if (actionName === 'mouse' && (!settings.mouseInjectAllowed || settings.policy !== 'full' || args.takeover !== true)) {
        const refusal = 'mouse_inject_unavailable';
        const missing = !settings.mouseInjectAllowed ? 'mouseInjectAllowed is off'
          : settings.policy !== 'full' ? `policy='${settings.policy}' is below 'full'`
            : 'takeover:true was not sent';
        return finish(result(actionName, false, refusal,
          `${missing}. Mouse down/up is L1 system input with its own switch; it is refused rather than served by a window-message click, because a silent substitution would answer a different question than the one asked. Nothing was synthesised`,
          { level: pd.level, agentScope, approved }));
      }
      // ---- 0.25.0 PER-APPLICATION CONSENT (allowlist mode only; `off` by default, which is the shipped
      // behaviour preserved). Reads are never filtered. A write target must be the CURRENT FOREGROUND
      // window or its executable must be on appConsentAllow EXACTLY; an unreadable target is refused,
      // because "could not check" must not read as "allowed".
      if (settings.appConsentMode === 'allowlist' && WRITE_ACTIONS.has(actionName)) {
        const targets = writeTargets(args);
        for (const hwnd of targets) {
          let info = null;
          try {
            const env = await client.request({ action: 'target', hwnd });
            if (env.ok && env.result) info = env.result;
          } catch { info = null; }
          if (!info) {
            const refusal = 'app_consent_denied';
            return finish(result(actionName, false, refusal,
              `appConsentMode is 'allowlist' and the target window ${hwnd || '(none)'} could not be identified, so it cannot be shown to be allowed. Nothing was written. Next step: name a live hwnd, or the owner switches appConsentMode off`,
              { level: pd.level, agentScope, approved }));
          }
          const exe = String(info.exe ?? '').toLowerCase();
          const base = exe.split(/[\\/]/).pop() ?? '';
          const listed = settings.appConsentAllow.some((e) => e === exe || e === base);
          if (info.foreground !== true && !listed) {
            const refusal = 'app_consent_denied';
            return finish(result(actionName, false, refusal,
              `appConsentMode is 'allowlist': '${exe || '(unknown exe)'}' is neither on appConsentAllow (${settings.appConsentAllow.length} exact entr${settings.appConsentAllow.length === 1 ? 'y' : 'ies'}) nor the current foreground window, so this write was refused before the worker acted. Nothing was written. Next step: the owner adds the exact exe name, or brings the window to the foreground`,
              { level: pd.level, agentScope, approved, targetExe: exe }));
          }
        }
      }
      // ---- 0.7.0 the launch gate, then its whitelist. TWO switches, and the reason they are two is that
      // "the owner enabled the capability" and "this program is on the approved list" are different
      // decisions made at different times; folding them into one would make enabling launch enable every
      // program at once. An empty whitelist refuses even when the gate is on -- that is the point.
      if (args.action === 'launch') {
        if (!settings.appLaunchAllowed) {
          return finish(result('launch', false, 'app_launch_denied',
            'appLaunchAllowed is off in settings, so no program may be started and no worker request was made. The next step is the owner\'s: turn the gate on AND list the exact program in appLaunchAllow'));
        }
        const name = String(args.target ?? '').trim().toLowerCase();
        if (!name) {
          return finish(result('launch', false, 'app_launch_denied', 'launch needs a target program name or path; nothing was started'));
        }
        // EXACT, case-folded membership. No wildcard, no prefix, no path normalisation: `notepad` must not
        // authorise `notepad-helper.exe`, and a rule that grows by prefix is a whitelist in name only.
        if (!settings.appLaunchAllow.includes(name)) {
          return finish(result('launch', false, 'app_launch_denied',
            `'${args.target}' is not on the appLaunchAllow whitelist (which holds ${settings.appLaunchAllow.length} exact name(s)); no process was started. Add the exact name or absolute path -- there is no wildcard and no prefix match${name.includes('\\') ? ' (a path must appear verbatim)' : ''}`));
        }
      }
      // ---- 0.25.0 MCP SYSTEM-INPUT DEFAULT, in the same position and for the same reason --------
      // The stdio projection has no agent and no approval seam, so its L1 answer is configuration (deny
      // by default) rather than a prompt nobody can answer. It sits AFTER the ceiling because both gates
      // can refuse the same call and the ceiling is the one the caller can fix without a human: answering
      // approval_unavailable first would hide a `policy:'balanced'` misconfiguration behind a consent
      // message. The process owner's escape hatch is WPM_MCP_SYSTEM_INPUT=allow, and turning it on means
      // every L1 call on that channel is recorded as unapproved.
      if (settings.mcp && settings.mcpSystemInput !== 'allow' && pd.worst < 2) {
        const refusal = 'approval_unavailable';
        return finish(result(actionName, false, refusal,
          `L1 system input is refused in the MCP projection (mcpSystemInput="${settings.mcpSystemInput}"): there is no approval seam to ask, and a default of "allowed" would make this channel quieter about consent than the plugin is. `
          + 'Next step: use an L2/L3/L4 door, or the process owner sets WPM_MCP_SYSTEM_INPUT=allow and accepts that every L1 call is unapproved', { agentScope }));
      }
      // ---- 0.25.0 ONE-TIME SYSTEM-INPUT APPROVAL ------------------------------------------------
      // LAST among the pre-worker gates, and the position is the design rather than an accident. Every
      // gate above it answers a question the caller can fix by itself (raise the ceiling, drop
      // takeover:true, name a whitelisted program, pick an allowed app); this one asks a HUMAN. Asking
      // first would interrupt the owner about a call that was going to be refused anyway, and would make
      // `takeover_unavailable` / `app_launch_denied` / `policy_denied` unreachable -- a refusal that
      // names the wrong knob teaches the caller to turn it.
      //
      // It is also scoped to what actually synthesises input. `launch` starts a program and takes the
      // foreground, but it injects nothing, so its consent question is `appLaunchAllowed`, already asked
      // above; demanding a system-input approval for it would be a second permission for one action.
      // The latch makes this a first-call question per agent, not a prompt per action.
      const synthesisesInput = pd.worst === 1 && actionName !== 'launch';
      if (synthesisesInput) {
        const gate = await ensureSystemInputApproval({
          ctx, agent: exec && exec.agent, toolName: TOOL_NAME, requireApproval: settings.requireSystemInputApproval,
          reason: `wpm ${actionName}: L1 system input (${LEVEL_LABELS[1]}) synthesises real cursor/keyboard/mouse events`,
        });
        if (!gate.ok) {
          return finish(result(actionName, false, /** @type {RefusalCode} */ (gate.code), String(gate.reason ?? ''), {
            level: pd.level, agentScope, approved: false,
          }));
        }
        // A grant widens L1 for this agent; a missing requirement leaves the call allowed but
        // UNapproved, and the audit line says so -- an unattended action must stay distinguishable
        // from one a human consented to.
        approved = gate.approved === true;
      }
      // A pre-worker refusal is still a refusal, not a thrown error. The first version of this file
      // let `toRequest` throw for an empty write, and the caller saw a crashed tool call instead of
      // `unreachable` -- the exact "refusal became an exception" defect this plugin's own comment
      // above warns about. Caught by test/plugin-test.mjs, which asserts the code is returned.
      // task_50: no hwnd on a snapshot is "search every window", not a refusal. Handled BEFORE
      // `toRequest`, whose snapshot case requires hwnd; the turn is joined here so the aggregate still
      // counts as one step of the caller's turn.
      if (String(args.action) === 'snapshot' && String(args.hwnd ?? '').trim() === '') {
        const turn = turns.join(exec, { action: 'snapshot', takeover: false, chars: 0 });
        try {
          const aggregate = await aggregateAcrossWindows(client, args, settings, { refuseOutOfRange });
          Object.assign(aggregate, turnFields(exec, turn));
          return finish(await attachScreenshotImage(ctx, format('snapshot', aggregate)));
        } catch (err) {
          const code = /** @type {WpmError} */ (err)?.refusal ?? 'action_failed';
          return finish(result(args.action, false, code, /** @type {WpmError} */ (err)?.reason ?? String(/** @type {WpmError} */ (err)?.message ?? err)));
        }
      }
      let request;
      try {
        request = toRequest(args);
      } catch (err) {
        // `catch` binds `unknown` under strict, which is correct: anything can be thrown. The casts
        // are the narrowing step, kept INLINE so the statements and local names below are exactly what
        // they were -- `scripts`-level AST comparison against the previous revision is a gate here, and
        // a rename would make a comment-only change look like a behaviour change. Safe on this path
        // because the only thrower is `refusal()` above; the `??` fallbacks still keep the vocabulary
        // intact when it is not.
        const code = /** @type {WpmError} */ (err)?.refusal ?? 'action_failed';
        return finish(result(args.action, false, code, /** @type {WpmError} */ (err)?.reason ?? String(/** @type {WpmError} */ (err)?.message ?? err)));
      }
      // 0.30.0: the turn this call belongs to, recorded BEFORE the worker is touched so a refused call
      // still counts as a step (it happened, and the overlay's "step N" must not skip). The fields are
      // attached only when the host gave us an exec context, which keeps an MCP caller's payload
      // byte-identical to 0.29.x -- asserted in test/turn-test.mjs and test/mcp-stdio.mjs.
      const turn = turns.join(exec, {
        action: args.action,
        takeover: args.takeover === true,
        chars: typeof args.text === 'string' ? args.text.length : 0,
      });
      Object.assign(request, turnFields(exec, turn));
      let envelope;
      const disarm = request.takeover ? armAbort(exec) : () => {};
      try {
        envelope = await client.request(request);
      } catch (err) {
        // 0.11.0: the restart cap is the one worker-layer failure that IS a refusal — the host
        // decided not to spawn again, said so with a code, and touched nothing. Returning it as
        // `action_failed` would be the G3 shape one layer up: the caller could not tell "the
        // worker crashed, retry" from "the worker is wedged, stop retrying and read the log".
        if (/** @type {WpmError} */ (err)?.refusal === 'worker_wedged') {
          return finish(result(args.action, false, 'worker_wedged',
            `engine worker is wedged: ${/** @type {Error} */ (err).message} restarts=${client.restarts}/${client.maxRestarts}`));
        }
        // 0.12.0 G4: a queue timeout is BUSY, not BROKEN -- the request was never sent and the
        // worker was not killed. Folding it into `action_failed` would tell the caller to fear a
        // dead engine when the honest instruction is "wait and retry" (or read status).
        if (/** @type {WpmError} */ (err)?.refusal === 'engine_busy') {
          return finish(result(args.action, false, 'engine_busy', /** @type {Error} */ (err).message));
        }
        // The worker layer failed (crash, timeout, missing engine). This is not a refusal code: the
        // engine never got to decide. Say exactly that instead of borrowing a code it does not own.
        // Cast inline for the same reason as above. No `String(...)` wrapper and no `?.` are added:
        // the original read `err.message` directly, and a non-Error thrown here still renders the
        // same way it always did -- widening the expression would be a behaviour change dressed as
        // type safety, which is exactly what this file refuses to do.
        return finish(result(args.action, false, 'action_failed', `engine worker unavailable: ${/** @type {Error} */ (err).message}`));
      } finally {
        disarm();
      }
      if (!envelope.ok) {
        return finish(result(args.action, false, 'action_failed', `worker error: ${envelope.error ?? 'unknown'}`));
      }
      // ---- 0.22.0 the one retry that a human consent can justify -------------------------------
      // The engine refused because the TARGET is elevated and no helper was answering. That is not "this
      // cannot be done", it is "this needs a second process and the owner has not been asked for one" -- and
      // asking is the host's job, outside the worker's budget. So: ask once, and if the helper comes up,
      // re-issue THE SAME request. Not a modified one, not a re-decided one: the request already carries
      // helperAllowed from the settings gate, and the engine re-runs the whole table against a helper that
      // now exists. Re-deriving the decision here would put a second copy of the permission logic in the
      // host, which is the bug pattern this plugin keeps meeting.
      //
      // Bounded by construction: one attempt per worker generation (elevPid), and only for the four writes
      // whose refusal can ever mean "needs elevation" -- the three door verbs and, from 0.23.0, `window`.
      // A declined prompt is replayed as a reason on every later call rather than re-asked.
      const needsElevation = envelope.result
        && envelope.result.refusal === 'elevated_target'
        && settings.elevationHelper
        && (args.action === 'click' || args.action === 'type' || args.action === 'focus' || args.action === 'window');
      if (needsElevation && (elevPid !== client.workerPid || !elevLast)) {
        const grant = await requestElevation();
        if (grant.ok) {
          try {
            const again = await client.request(request);
            if (again.ok && again.result) envelope = again;
          } catch {
            // The retry broke at the worker layer. The ORIGINAL refusal is the better answer to report --
            // the elevated target genuinely was unreachable a moment ago, and inventing `action_failed` for
            // a helper that came up would describe a different failure than the one the caller can act on.
          }
        }
      }
      // click coordinates are SCREEN pixels (the engine converts to client space itself), so the
      // marker can be placed straight from the request -- no second coordinate system to get wrong.
      // Only a click that actually ran places a marker: a refused click has no impact point, and
      // letting a refusal start the overlay would mean a dead hwnd silently spawns a WPF window.
      const r = envelope.result;
      // The restart budget travels with status (0.11.0). "Which attempt number is this" is the
      // fact that turns an unexplained hang into a wedge someone can act on, and the counter
      // lives client-side, so the engine's own answer cannot carry it.
      // 0.12.0 G4: neither can the queue facts -- a busy worker cannot answer a question about
      // its own busyness, so workerBusy/queueDepth/lastActionAgeMs are read from the client.
      if (request.action === 'status' && r && typeof r === 'object') {
        r.workerRestarts = client.restarts;
        r.workerMaxRestarts = client.maxRestarts;
        Object.assign(r, client.busyness());
        const ws = workerStateOf(client);
        r.workerState = ws.workerState;
        if (ws.workerState === 'exited-early') {
          r.workerExitCode = ws.workerExitCode;
          r.workerExitSignal = ws.workerExitSignal;
          r.workerStderrLast = ws.workerStderrLast;
        }
        // 0.14.0 task_22: the launch registry is client-side (the worker doesn't persist across
        // restarts), so "how many programs did wpm start" is answered from the JSONL log.
        const launched = launchLogRead();
        r.launchedTotal = launched.length;
        r.launchedAlive = launched.filter((e) => { try { process.kill(e.pid, 0); return true; } catch { return false; } }).length;
        // 0.14.0 task_23: retention observability -- shots and audit lines vs their keep budgets.
        try {
          const shotsDir = join(auditDir(), 'shots');
          r.shotsCount = existsSync(shotsDir) ? readdirSync(shotsDir).filter((f) => f.endsWith('.png')).length : 0;
        } catch { r.shotsCount = -1; }
        r.shotsKeep = settings.shotsKeep;
        try {
          const auditRaw = readFileSync(auditPath(), 'utf8');
          r.auditLines = auditRaw.split('\n').filter((l) => l !== '').length;
        } catch { r.auditLines = 0; }
        r.auditKeep = settings.auditKeep;
        // ---- 0.22.0 the helper's real state, not the setting's intent ------------------------------
        // "elevationHelper is on" and "a High-IL process is answering the pipe" are different facts, and the
        // distance between them is the whole on-demand design: the switch is a permission the owner granted
        // once, the process exists only after a consent and only until its worker dies. Reporting the setting
        // alone would let a status panel claim "elevation ready" while every elevated write is being refused.
        // Asked of the worker (only the worker owns the pipe identity) and only when the gate is on, because
        // the probe costs a connect attempt on the offline path.
        if (settings.elevationHelper) {
          r.elevationHelperSetting = true;
          try {
            const ev = await client.request({ action: 'elevation' });
            if (ev.ok && ev.result) {
              r.elevationHelperOnline = ev.result.online === true;
              r.elevationHelperPid = Number(ev.result.helperPid) || 0;
              r.elevationHelperSha256 = String(ev.result.helperSha256 || '');
            } else {
              r.elevationHelperOnline = false;
              r.elevationHelperPid = 0;
              r.elevationHelperSha256 = '';
            }
            if (elevLast) {
              r.elevationLastReason = elevLast.reason;
              r.elevationConsentMs = elevLast.waitedMs;
            }
          } catch {
            r.elevationHelperOnline = false;
            r.elevationHelperPid = 0;
          }
          r.elevationAuditLog = join(auditDir(), 'elevation-audit.log');
        } else {
          r.elevationHelperOnline = false;
          r.elevationHelperSetting = false;
        }
      }
      if (request.action === 'click' && r && r.ok !== false && !r.refusal) {
        // With space:'image' the request coordinates are IMAGE pixels; the engine reports the screen
        // point it actually converted to, and the marker must be drawn THERE. Drawing it at the image
        // pixel would put the visible cursor somewhere other than where the click landed -- a marker
        // that lies is worse than no marker, because the README sells it as the point that was acted on.
        const screen = request.space === 'image' ? parsePoint(r.screenPoint) : null;
        markPoint(screen ? screen.x : request.x, screen ? screen.y : request.y);
      }
      // 0.14.0 task_22: record a successful launch in the dedicated registry so "which processes
      // did wpm start" is answerable after the fact without parsing the audit log.
      if (request.action === 'launch' && r && r.ok !== false && !r.refusal && r.pid) {
        launchLogAppend({ pid: Number(r.pid), target: String(request.target || ''), args: request.args || '' });
        r.startedBy = 'wpm';
      }
      // 0.30.0-rc.5: the card follows the TURN, so it is updated after the action has answered (its
      // numbers are the finished step's) and marked done when the turn has stopped producing calls.
      // `done` is read from the tracker rather than guessed: a turn is over when the host says so, and
      // the closest observable answer is that this call is the last one recorded for its key.
      trackProgress(turn, false);
      // 0.33.0 ownership face (task_40): who held the desktop when this call ran. Injected at the ONE
      // place a worker envelope exists, so every action reports it and no action's own fields change.
      // A gate refusal that never reached the worker has nothing to report and says nothing -- inventing
      // `owner:'none'` there would claim a reading that was never taken.
      const formatted = format(args.action, envelope.result);
      const lease = envelope.lease;
      if (lease && typeof lease === 'object') {
        formatted.owner = typeof lease.owner === 'string' ? lease.owner : 'none';
        formatted.lastHumanAt = Number(lease.lastHumanAt) || 0;
        formatted.lastAgentAt = Number(lease.lastAgentAt) || 0;
        if (lease.autoReleased === true) formatted.handoffAutoReleased = true;
      }
      return finish(await attachScreenshotImage(ctx, formatted));
    },
  });

  ctx.tools.register(tool);
  ctx.on?.('dispose', () => {
    // A latch that outlives the worker would abort the NEXT worker's first takeover (the path is keyed
    // by pid, so a new process gets a new path -- this is belt and braces, and it keeps %LOCALAPPDATA%
    // tidy for an operator reading it).
    for (const latch of activeLatches) { try { rmSync(latch, { force: true }); } catch { } }
    activeLatches.clear();
    void client.dispose();
  });
  // No return value. Cordis treats whatever `apply` returns as a disposable effect, so returning the
  // registered tool is at best ignored and at worst an "Invalid effect" that disables the plugin --
  // the same class of failure as the async apply, one step further in.
}

// ---- small helpers ---------------------------------------------------------------------------

/** A Cordis settings value may be a live ref (0.1.7+) or a plain value (older lines). */
/** @param {any} value @param {any} fallback @returns {any} */
function resolveSetting(value, fallback) {
  if (value === undefined || value === null) return fallback;
  const v = typeof value.get === 'function' ? value.get() : value;
  if (v === undefined || v === null) return fallback;
  return v;
}

/**
 * The label for a level number, used in audit lines and refusal text. Unknown numbers stay visible as
 * `L?` instead of being coerced to a flattering level.
 * @param {number} level @returns {string}
 */
function levelText(level) {
  return LEVEL_LABELS[level] || 'L?';
}

/**
 * Actions that can WRITE through a target window, and therefore pass through the per-application
 * consent gate when `appConsentMode` is 'allowlist'. Reads are never filtered: refusing a snapshot
 * because the app is not listed would make the allowlist a read muzzle, which is not what it is.
 * @type {Set<string>}
 */
const WRITE_ACTIONS = new Set(['click', 'type', 'focus', 'window', 'key', 'scroll', 'hover', 'drag', 'mouse', 'sequence']);

/**
 * The target handles a consent check has to clear. A batch answers with each step's handle, because a
 * sequence that writes into two applications must satisfy the allowlist for both -- checking only the
 * first would make the second step the way around the list.
 * @param {Record<string, any>} args @returns {string[]}
 */
function writeTargets(args) {
  if (args.action === 'sequence' && Array.isArray(args.steps)) {
    return args.steps
      .map((step) => (step && typeof step.hwnd === 'string' ? step.hwnd : ''))
      .filter((hwnd) => hwnd !== '');
  }
  return [String(args.hwnd ?? '')];
}

/**
 * Validate a `sequence` step list. The contract says each step is an object carrying an action and
 * that action's own arguments; anything else is refused as `invalid_argument` rather than skipped,
 * because a silently dropped step would make the batch report a success it did not achieve.
 * @param {any} steps @returns {any[]}
 */
function normalizeSteps(steps) {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw refusal('invalid_argument', 'sequence needs a non-empty steps array; no worker request was made');
  }
  if (steps.length > 50) {
    throw refusal('invalid_argument', 'sequence is capped at 50 steps; send a shorter batch rather than a long silent one');
  }
  return steps.map((step, i) => {
    if (!step || typeof step !== 'object' || Array.isArray(step)) {
      throw refusal('invalid_argument', `sequence step ${i} is not an object`);
    }
    const action = typeof step.action === 'string' ? step.action : '';
    if (!ACTIONS.includes(action) || action === 'sequence') {
      throw refusal('invalid_argument', `sequence step ${i} has action '${action}', which is not a batchable action (nesting sequence is refused)`);
    }
    return { ...step };
  });
}


/**
 * The launch whitelist, as the gate sees it: trimmed, empties dropped, LOWER-CASED for comparison.
 * Case-folding is a deliberate decision and it is stated here rather than left to the reader: Windows
 * treats program names and paths case-insensitively, so a whitelist that was case-sensitive would
 * refuse `notepad.exe` when the owner wrote `NOTEPAD.EXE` -- and an operator who is refused for a
 * spelling difference starts adding wildcards, which is the failure this list exists to prevent.
 * @param {any} value @returns {string[]}
 */
function normalizeAllowList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((x) => typeof x === 'string' && x.trim() !== '').map((x) => x.trim().toLowerCase());
}

/**
 * The policy level, defaulted rather than trusted. A typo in a bundle patch (`banlanced`) must not
 * become "full" -- the safe direction for an unparseable authorization setting is the DOWNGRADE, and
 * `balanced` is the documented default that the README and the settings form both describe.
 * @param {any} value @returns {'readonly'|'quiet'|'balanced'|'full'}
 */
function normalizePolicy(value) {
  return value === 'readonly' || value === 'quiet' || value === 'full' ? value : 'balanced';
}

/** @param {any} value @returns {number} */
function clampSettle(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 350;
  return Math.max(0, Math.min(2000, Math.round(n)));
}

/**
 * @param {Record<string, any>} args
 * @param {string} key -- the argument name to demand; not a literal union, because the new level-admitted
 *   primitives need `key`, `deltaY`, `mouseButton` and friends, and a closed union would make every one of
 *   them a type error instead of a validated argument.
 * @param {string} action
 * @returns {void}
 */
function requireArg(args, key, action) {
  if (args[key] === undefined || args[key] === null || args[key] === '') {
    throw refusal('no_hwnd', `action=${action} requires '${key}'`);
  }
}

/**
 * A refusal thrown before the worker is reached; caught by the caller path that renders results.
 * @param {RefusalCode} code
 * @param {string} reason
 * @returns {WpmError}
 */
function refusal(code, reason) {
  // The cast is the definition of this function's payload: a plain Error plus the two fields the
  // caller path reads. Writing it after construction (rather than using a subclass) keeps `instanceof
  // Error` true for the host, which is what the catch sites rely on.
  const err = /** @type {WpmError} */ (new Error(`${code}: ${reason}`));
  err.refusal = code;
  err.reason = reason;
  return err;
}

/**
 * @param {string} action
 * @param {boolean} ok
 * @param {RefusalCode|''} refusalCode
 * @param {string} text
 * @param {Record<string, any>} [extra]
 * @returns {Record<string, any>}
 */
function result(action, ok, refusalCode, text, extra) {
  return { action, ok, refusal: refusalCode, text: refusalCode ? `${refusalCode}: ${text}` : text, ...(extra || {}) };
}

/** Full summaries and notes for action=reference; never contains user data. */
function referenceText() {
  const refusals = /** @type {Array<{code: string, summary: string}>} */ (Array.isArray(CONTRACT_DOC?.refusals) ? CONTRACT_DOC.refusals : []);
  const notes = /** @type {string[]} */ (Array.isArray(CONTRACT_DOC?.notes) ? CONTRACT_DOC.notes : []);
  return [
    'REFERENCE: complete refusal-code summaries and contract notes (read-only; no window or worker action was touched).',
    'REFUSAL CODES:',
    ...refusals.map((r) => `- ${r.code}: ${r.summary}`),
    'NOTES:',
    ...notes.map((n) => `- ${n}`),
  ].join('\n');
}

/**
 * Turn a worker result into the tool's output value.
 *
 * The text is the product. A caller that gets `ok:false` with a code and a reason can act; a caller
 * that gets "the action failed" cannot. Every number reported here is measured by the engine, not
 * inferred by this file.
 * @param {string} action
 * @param {any} r
 * @returns {Record<string, any>}
 */
function format(action, r) {
  if (!r) return result(action, false, 'action_failed', 'engine returned no result');

  if (action === 'windows') {
    const list = Array.isArray(r.windows) ? r.windows : [];
    if (list.length === 0) {
      return result(action, true, '', 'no drivable windows are visible right now (minimised and untitled windows are excluded by design)');
    }
    const lines = list.map(/** @param {any} w @returns {string} */ (w) => `${w.hwnd}  ${truncate(String(w.title), 60)}  [${w.cls}] pid=${w.pid} rect=${w.rect}`);
    return result(action, true, '', `${list.length} drivable window(s):\n${lines.join('\n')}`);
  }

  if (action === 'handoff') {
    // The lease is the product here: who holds it, how long is left, and whether it JUST expired on
    // this read. `autoReleased` is reported in words because it is the difference between "nobody has
    // been driving" and "a person's window just ran out".
    const l = r.lease && typeof r.lease === 'object' ? r.lease : {};
    const owner = String(l.owner || 'none');
    const left = Number(l.remainingMs) || 0;
    const bits = [
      `owner=${owner}`,
      `handoffActive=${l.handoffActive === true}`,
      `remainingMs=${left}`,
      `lastHumanAt=${Number(l.lastHumanAt) || 0}`,
      `lastAgentAt=${Number(l.lastAgentAt) || 0}`,
    ];
    const tail = l.autoReleased === true ? ' -- the lease expired on this read and went back to the agent' : '';
    const what = owner === 'human'
      ? `a person holds this desktop for another ${Math.ceil(left / 1000)}s; page-changing calls answer handoff_active until they release it or it expires`
      : 'the agent owns this desktop';
    return result(action, true, '', `${what} (${bits.join(' ')})${tail}`);
  }

  if (action === 'status') {
    const bits = [
      `paused=${r.paused === true}`,
      `foreground=${r.foreground || '(none)'}`,
      `foregroundPid=${r.foregroundPid || '(none)'}`,
      `focusedControl=${r.focusControl || '(none)'}`,
      `lastHumanInputAgeMs=${r.lastInputAgeMs ?? 'unknown'}`,
      // 0.26.0: "may I retry this?" answered before the call, from the action's own contract. The
      // status line is where a caller looks AFTER a refusal, and until now the only way to answer it
      // was to re-read the description and guess -- in the expensive direction, because a retried
      // click is a double submit. The word is about REPEATABILITY, not permission: a safe action can
      // still be refused, and that distinction is spelled out in lib/disposition.js.
      `retry=${disposition(String(r.lastAction || 'unknown'), {})}`,
      // task_51: the input desktop, and whether it needs a person. One line answers "why did nothing
      // land?" without a second call, and it is reported on status (the only action exempt from the
      // needs_human refusal) so the answer is always obtainable.
      ...(r.desktop && typeof r.desktop === 'object'
        ? [`desktop=${r.desktop.name || '(unknown)'}`, `needsHuman=${r.desktop.needsHuman === true}`]
        : []),
    ];
    // The control surface travels with status. Without it, "the overlay is on" and "the pause key
    // registered" are claims the user cannot check -- and this machine's desktop already owns
    // Ctrl+Alt+Q, so the real chord is not the documented one. Silence here would be a lie.
    bits.push(`overlay=${r.overlayRunning === true ? 'on' : 'off'}`);
    // The takeover surface, on the same principle: the owner must be able to check "is the HUD up and
    // which abort key is real" without inferring it from a successful call.
    bits.push(`hud=${r.hudOn === true ? 'on' : 'off'}`);
    // 0.32.0: whether the HUD is OUT of the model's own capture. Three states, never two: `-1` is
    // "never attempted" (an older engine, or the window never existed), `0` is "in the capture", and
    // `17` is WDA_EXCLUDEFROMCAPTURE. Printing only on/off would make "we did not try" look like
    // "we tried and it is visible", which is the one failure this whole line exists to prevent.
    if (typeof r.hudAffinity === 'number') {
      bits.push(`hudExcl=${r.hudAffinity === 17 ? 'capture-excluded' : r.hudAffinity === 0 ? 'visible-to-capture' : 'not-attempted'}`);
    }
    if (r.abortChord) bits.push(`abortChord=${r.abortChord}`);
    // 0.29.0: the language the HUD is drawing in, reported the way pauseHotkey reports the chord that
    // actually registered. A setting that asked for Japanese and got English has to be visible here.
    if (r.hudLang) bits.push(`hudLang=${r.hudLang}`);
    // The overlay's hwnd, so an INDEPENDENT oracle can verify the exact window the product thinks
    // it is showing. Title-matching alone cannot do this: a leaked overlay from an earlier run is
    // also titled WpmOverlay, and grading that instead of ours would make the marker arms grade
    // homework that is not even in this class.
    if (r.overlayHwnd && r.overlayHwnd !== '0') bits.push(`overlayHwnd=${r.overlayHwnd}`);
    bits.push(`pauseHotkey=${r.hotkeyRegistered === true ? (r.hotkeyLabel || 'registered') : 'unavailable'}`);
    if (r.overlayReason) bits.push(`overlayNote=${r.overlayReason}`);
    if (r.pauseReason) bits.push(`pauseReason=${r.pauseReason}`);
    // The DPI stance is a FACT the read paths depend on: rects and captured pixels are physical only
    // while this process is per-monitor DPI aware. Reporting it here is what keeps a future deletion of
    // the setter from turning into a silent half-scale coordinate system (the marker already proved
    // that failure mode: 470,410 acted on at 303,263 on this 150% display).
    bits.push(`dpiAware=${r.dpiAware === true}`);
    // 0.11.0 G3: the restart budget is visible without a crash having to happen first. The
    // fallbacks only fire when a caller synthesises a status result without the tool layer
    // attaching the client facts (unit tests); on every real path the fields are present.
    bits.push(`restarts=${r.workerRestarts ?? 0}/${r.workerMaxRestarts ?? 3}`);
    // 0.12.0 G4: the queue is client-side truth, and "is something still running, and how many
    // are waiting behind it" is what makes a slow call diagnosable instead of mysterious.
    // The fallbacks mirror the restart ones: synthesised status results (unit tests) read idle.
    bits.push(`workerBusy=${r.workerBusy === true}`);
    if (r.workerState) bits.push(`workerState=${r.workerState}`);
    if (r.workerState === 'exited-early') {
      bits.push(`workerExitCode=${r.workerExitCode ?? 'null'}`);
      bits.push(`workerExitSignal=${r.workerExitSignal ?? 'null'}`);
      if (r.workerStderrLast) bits.push(`workerStderr=${truncate(String(r.workerStderrLast), 160)}`);
    }
    bits.push(`queueDepth=${r.queueDepth ?? 0}`);
    bits.push(`lastActionAgeMs=${r.lastActionAgeMs ?? 0}`);
    // 0.14.0 task_22/23: launch registry and retention are client-side facts.
    if (r.launchedTotal !== undefined) bits.push(`launched=${r.launchedAlive ?? 0}/${r.launchedTotal}`);
    if (r.shotsCount !== undefined) bits.push(`shots=${r.shotsCount}/${r.shotsKeep ?? 10}`);
    if (r.auditLines !== undefined) bits.push(`auditLines=${r.auditLines}/${r.auditKeep ?? 2000}`);
    if (r.stance) bits.push(`stance: ${r.stance}`);
    // 0.23.0: the helper's state belongs in the TEXT a caller reads, not only in the structured result.
    // This plugin has no client surface of its own -- the settings card is the host's generated form, and
    // it can show the switch but never whether a High-IL process is answering the pipe. `status` is the
    // only place that can say both, and "the switch is on" without "offline" is the misleading half.
    bits.push(`elevationHelper=${r.elevationHelperSetting === true ? 'on' : 'off'}`);
    if (r.elevationHelperSetting === true) {
      bits.push(`elevHelperOnline=${r.elevationHelperOnline === true}`);
      if (r.elevationHelperPid) bits.push(`elevHelperPid=${r.elevationHelperPid}`);
      if (r.elevationLastReason) bits.push(`consent=${r.elevationLastReason}`);
      if (r.elevationAuditLog) bits.push(`elevAuditLog=${r.elevationAuditLog}`);
      // 0.23.0: no signature on a script, so the digest is the reviewable substitute -- the same value the
      // helper writes for itself at start-up, which is what turns "the file was swapped after the consent"
      // from an unfalsifiable worry into two lines that either match or do not.
      if (r.elevationHelperSha256) bits.push(`elevHelperScript=${r.elevationHelperSha256}`);
    }
    return result(action, true, '', bits.join('\n'));
  }

  // Action results. `refusal` is the engine's own code: an empty string means the action ran.
  // The cast leans on `scripts/check-refusals.mjs`, which pins the engine's emitted codes to the
  // closed set in src/schema/tools.json: the wire format is a string, but the vocabulary is a
  // contract that another gate already enforces. Typing this as plain `string` would push the check
  // to every call site; typing it as `RefusalCode` names where the guarantee actually comes from.
  const code = r.refusal ? /** @type {RefusalCode} */ (String(r.refusal)) : '';
  if (code) {
    const reason = r.reason ? ` (${r.reason})` : '';
    // A takeover refusal still carries the takeover accounting: "aborted after 12 characters, cursor
    // restored" is the information that makes an interruption harmless instead of alarming.
    if (r.takeover === 'true') {
      const extra = ` [takeover=on cursorRestored=${r.cursorRestored === 'true'} injectedChars=${r.injectedChars ?? 0}`
        + `${r.abortChord ? ` abortChord=${r.abortChord}` : ''}]`;
      return result(action, false, code, `${code}${reason}${extra}`, {
        takeover: 'on', cursorRestored: r.cursorRestored === 'true', injectedChars: r.injectedChars ?? 0,
      });
    }
    return result(action, false, code, `${code}${reason}`);
  }

  // ---- 0.5.0 READ RESULTS ---------------------------------------------------------------------
  // These three have no channel, no tier and no proof window: there is no action to prove. Rendering
  // happens HERE (not in the engine) for the same reason every other action's text does -- one place
  // owns "what the model reads", and the engine stays a JSON protocol.
  if (action === 'snapshot') return formatSnapshot(r);
  if (action === 'screenshot') return formatScreenshot(r);
  if (action === 'monitors') return formatMonitors(r);
  if (action === 'preview') return formatPreview(r);
  // 0.26.0: the two reads have their own renderers. Without them they fell through to the generic
  // tail and printed a capability line ("channel=? level=? door=?") for a call that has no channel --
  // measured on a live window: 'get ok channel=? level=? ... effect=unverified'. The result was not
  // wrong about the READ, it was answering a question the caller never asked.
  if (action === 'get') return formatGet(r);
  if (action === 'wait') return formatWait(r);
  // ---- 0.7.0 DESKTOP RESULTS -----------------------------------------------------------------
  // No channel, no tier, no proof window: these actions do not choose a door and there is no
  // disturbance for a proof to attribute. What they DO carry is a read-back of the state they changed,
  // rendered explicitly so a caller can see the difference between "the syscall answered" and "the
  // window is like that now".
  if (action === 'launch') return formatLaunch(r);
  if (action === 'clipboard') return formatClipboard(r);
  if (action === 'window') return formatWindow(r);

  // WHO REPORTED THE SUCCESS. The engine sets `effect` when a channel call RETURNS without throwing;
  // this file never upgrades it, and the four values are not degrees of confidence in the app -- they
  // name who is speaking (README's table states the same four lines, keep them in step):
  //   unverified           no channel reported success at all;
  //   reported-by-send     the window message was DELIVERED -- nothing here proves the target app
  //                        processed it;
  //   reported-by-pattern  the UIA pattern call RETURNED -- nothing here proves the interface changed;
  //   readback-verified    0.6.0: the value was READ BACK after the settle window and equals the value
  //                        predicted from measurements the CONTROL reported. This is the only value that
  //                        is about the application rather than about the call, and the engine grants it
  //                        only on an exact match -- a masked field reports readback=unavailable and an
  //                        app that reformatted the input reports readbackMismatch=true, neither of which
  //                        is an upgrade (findings 8.1/8.2).
  // Read the first three as "who says it worked", never as "the application's state is confirmed".
  const levelNum = Number(r.level);
  const bits = [
    `${action} ok`,
    `channel=${r.channel || '?'}`,
    `level=${Number.isInteger(levelNum) && levelNum >= 1 && levelNum <= 4 ? LEVEL_LABELS[levelNum] : (r.tier || '?')}`,
    `door=${r.door || r.channel || '?'}`,
    `effect=${r.effect || 'unverified'}`,
    `focusTaken=${r.focusTaken === 'true' || r.focusTaken === true}`,
  ];
  // The takeover accounting. Every number here was measured by the engine (cursor read-backs, the
  // injected-character counter, the chord that actually registered) -- nothing in this file infers it.
  if (r.takeover === 'true') {
    bits.push('takeover=on');
    bits.push(`cursorMoved=${r.cursorMoved === 'true'}`);
    bits.push(`cursorRestored=${r.cursorRestored === 'true'}`);
    if (r.takeoverMs !== undefined) bits.push(`takeoverMs=${r.takeoverMs}`);
    if (r.abortChord) bits.push(`abortChord=${r.abortChord}`);
    if (r.keysInjected !== undefined) bits.push(`keysInjected=${r.keysInjected}`);
    bits.push(`injectedChars=${r.injectedChars ?? 0}`);
    if (r.cursorRestoreReason) bits.push(`cursorRestoreReason=${r.cursorRestoreReason}`);
    if (r.takeoverNote) bits.push(`takeoverNote=${r.takeoverNote}`);
  }
  // THE PROOF. The engine sampled cursor/foreground/focus/last-input-age in TWO windows: a short
  // pre-action CONTROL (captured while, by construction, nothing was done) and the settle window
  // AFTER the door call. The judgment is arithmetic and lives in one pure implementation
  // (proof-window.mjs), never here and never in the README. Three verdicts, and their asymmetry is
  // the whole point -- see proof-window.mjs's header for the idle-baseline measurement behind it:
  //   pass          no unexplained cursor gap, no unexplained foreground/focus switch;
  //   inconclusive  the desktop moved or switched in a way position data cannot attribute to the
  //                 action (the idle baseline proved our absence does not imply desktop stillness);
  //   fail          a foreground/focus switch the control shows the desktop was NOT doing, on a tier
  //                 that did not DECLARE a bounded flash.
  // `declaredFlash` is the decision table's own needsRestore: on the bounded-flash tier the engine
  // DELIBERATELY raises foreground inside the window and restores it after -- the promise of that
  // tier was never "don't touch", it is "don't keep", and the restore table owns that promise
  // (restore_failed surfaces separately). Sampling cannot be allowed to contradict the contract.
  // A missing/short window is 'insufficient': silence is not innocence.
  const proof = evaluateProof(r.proofSamples || [], {
    control: r.proofControl || [],
    declaredFlash: Number(r.level) === 2 || r.tier === 'bounded-flash',
    // The takeover tier DELIBERATELY moves the cursor and may hold the foreground; the promise it makes
    // is "nothing was kept", not "nothing was touched". A cursor that was not restored still fails, and
    // does so through the same evaluator instead of a special case here.
    declaredTakeover: Number(r.level) === 1 || r.tier === 'takeover',
    cursorRestored: r.cursorRestored === 'false' ? false : undefined,
    // The effect travels into the judgment, not just into the text. Without this, "nothing worked"
    // still reads as proof=pass whenever the desktop happened to stay still (R2 in the plan). One call
    // is one action, so `actions` is left to batch callers; a channel that reported NOTHING here caps
    // the verdict at inconclusive rather than inventing a red on a single quiet call.
    effect: r.effect || 'unverified',
  });
  bits.push(`proof=${proof.verdict}(${proof.reason})`);
  if (r.restoreOutcome) bits.push(`restore=${r.restoreOutcome}`);
  if (r.flashMs !== undefined) bits.push(`flashMs=${r.flashMs}`);
  if (r.latencyMs !== undefined) bits.push(`latencyMs=${r.latencyMs}`);
  if (r.detail) bits.push(`detail=${r.detail}`);
  return result(action, true, '', bits.join(' '), {
    proof: proof.verdict,
    proofDimensions: proof.dimensions,
    effect: r.effect || 'unverified',
    // A converted point travels back with the result so the caller can check the arithmetic it never
    // performed. `screenPoint` is the fact the marker is drawn from, too: with space:'image' the
    // request's own x/y are image pixels and would put the visible marker in the wrong place.
    ...(r.coordSpace === 'image'
      ? { coordSpace: 'image', shotId: r.shotId, imagePoint: r.imagePoint, screenPoint: r.screenPoint, scale: r.scale }
      : {}),
    ...(r.takeover === 'true'
      ? { takeover: 'on', cursorRestored: r.cursorRestored === 'true', injectedChars: r.injectedChars ?? 0 }
      : {}),
  });
}

/** @param {string} s @param {number} n @returns {string} */
function truncate(s, n) {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

/**
 * One element row of a snapshot frame. The format is the contract the caller reasons on, so it is
 * fixed here: `label  ControlType  "Name"  [AutomationId]  rect=l,t,r,b  patterns=...`. The label is
 * what a deciding side answers with; the rect is in PHYSICAL screen pixels, in the same space as
 * screenRect, which is what makes `space:"image"` conversion possible without a second coordinate table.
 * @param {any} e @returns {string}
 */
function elementLine(e) {
  const rc = e?.rect ?? {};
  const pats = Array.isArray(e?.patterns) ? e.patterns : [];
  return `${e?.label ?? '?'}  ${e?.controlType ?? '?'}  "${e?.name ?? ''}"  [${e?.automationId ?? ''}]  `
    + `rect=${rc.left ?? '?'},${rc.top ?? '?'},${rc.right ?? '?'},${rc.bottom ?? '?'}  `
    + `patterns=${pats.length ? pats.join('|') : 'none'}`;
}

/**
 * Render a snapshot frame.
 *
 * WHY THE DELTA IS A FIRST-CLASS FORM. Repeating an unchanged 70-row table between two steps is the
 * dominant token cost of a multi-step flow, and it is pure noise: nothing in it changed. With
 * `sinceSnapId` the answer is "no changes" plus the three lists that DID move. The full table stays
 * available -- this is an option, not a replacement.
 * @param {any} r @returns {Record<string, any>}
 */
function formatSnapshot(r) {
  const rows = Array.isArray(r.elements) ? r.elements : [];
  const count = Number.isFinite(r.count) ? Number(r.count) : rows.length;
  const total = Number.isFinite(r.total) ? Number(r.total) : count;
  const truncated = r.truncated === true || r.truncated === 'true';
  const delta = r.delta && typeof r.delta === 'object' ? r.delta : null;
  const added = Array.isArray(delta?.added) ? delta.added : [];
  const removed = Array.isArray(delta?.removed) ? delta.removed : [];
  const changed = Array.isArray(delta?.changed) ? delta.changed : [];

  const head = `snapshot ok: ${count} element(s)`
    + (truncated ? ` (truncated at ${count} of ${total})` : '')
    + (delta ? ` (delta vs ${delta.sinceSnapId}: +${added.length} -${removed.length} ~${changed.length})` : '');
  const meta = [`snapId=${r.snapId || '?'}`, `frame=${r.frame || '?'}`, `frameCheck=${r.frameCheck || '?'}`, `total=${total}`];
  // 0.9.0 applied echo: the caller sees the cap that actually ran, so a clamped/rounded value could
  // never hide again -- refuseOutOfRange means it can no longer silently change, and this line proves
  // what the engine used. Only echoed when the engine reported it (snapshot path).
  if (Number.isFinite(r.maxElements)) meta.push(`maxElements=${r.maxElements} applied`);
  if (r.frameInset && typeof r.frameInset === 'object') {
    meta.push(`frameInset=${r.frameInset.left ?? '?'},${r.frameInset.top ?? '?'},${r.frameInset.right ?? '?'},${r.frameInset.bottom ?? '?'}`);
  }
  if (Number.isFinite(r.outsideFrame) && Number(r.outsideFrame) > 0) {
    meta.push(`outsideFrame=${r.outsideFrame}`);
  }
  if (r.intent) meta.push(`intent=${r.intent}`);
  // 0.26.0 drill echo. Absent on an ordinary snapshot, so the pre-0.26 line is byte-identical.
  if (Number.isFinite(r.rootLabel) && Number(r.rootLabel) > 0) {
    meta.push(`root=${r.rootLabel}`);
    if (Number.isFinite(r.depthApplied) && Number(r.depthApplied) > 0) meta.push(`depth=${r.depthApplied}`);
  }
  // 0.26.0 find echo, and the count is the point: "find=save" alone does not tell a caller whether
  // it matched nothing (the window has no such control) or everything (the filter was useless). The
  // denominator is the frame the filter ran against.
  if (r.findApplied) meta.push(`find=${r.findApplied} (${r.findMatched ?? 0} of ${r.total ?? 0})`);
  // task_50: a cross-window search names how many windows it actually read, so "not found" is never
  // confusable with "the search stopped early".
  if (r.crossWindow && typeof r.crossWindow === 'object') {
    meta.push(`windows=${r.crossWindow.scanned ?? 0}/${r.crossWindow.requested ?? 0}`);
    /** @type {Array<Record<string, any>>} */
    const seen = Array.isArray(r.crossWindow.windows) ? r.crossWindow.windows : [];
    const refused = seen.filter((w) => w && w.refused).map((w) => `${w.title}:${w.refused}`);
    if (refused.length > 0) meta.push(`unreadable=${refused.join(',')}`);
  }
  const lines = [head, meta.join(' ')];
  // A cut walk is not a dead end when the cut point can be named: the drill targets turn "it was
  // truncated" into the one instruction that makes the next call smaller.
  if (truncated && Array.isArray(r.drill) && r.drill.length > 0) {
    lines.push(`drill next: root=${r.drill.join(',')}`);
  }

  if (delta) {
    if (added.length === 0 && removed.length === 0 && changed.length === 0) {
      lines.push(`no changes since ${delta.sinceSnapId}`);
    } else {
      for (const a of added) lines.push(`  + ${elementLine(a)}`);
      for (const m of removed) lines.push(`  - ${elementLine(m)}`);
      for (const c of changed) lines.push(`  ~ ${elementLine(c)}  changed=${(Array.isArray(c.changed) ? c.changed : []).join(',')}`);
    }
  } else if (count === 0) {
    // A REAL ANSWER, said out loud. This deliberately does NOT reuse uia_tree_empty: that code means
    // "UI Automation is switched off in the application" and its next step is relaunching the app.
    // Zero visible elements on a window that answers fine (measured: Clash, Everything) has no such
    // next step, so inventing one would be the canned message this product refuses.
    lines.push('0 element(s) is a real state: this window exposes no visible element to UI Automation right now. '
      + 'It is not uia_tree_empty (that code is about the application disabling accessibility) and it is not a failure.');
  } else {
    for (const e of rows) lines.push(elementLine(e));
  }
  if (r.frame === 'win32') {
    lines.push('note: frame=win32 -- DWM EXTENDED_FRAME_BOUNDS was unavailable, so this frame came from GetWindowRect and includes the invisible resize shadow. '
      + 'The frame check above passed (it compares the frame against the window rect the tree reports), but the capture and the labels are both 8px larger than the visible window edge.');
  }
  if (r.frameCheck === 'unknown') {
    lines.push('note: frameCheck=unknown -- the accessibility tree would not report its root rect, so the frame could not be cross-checked. Labels are still in physical screen pixels; treat an edge-of-window label with suspicion.');
  }
  if (Number(r.outsideFrame) > 0) {
    lines.push(`note: ${r.outsideFrame} element(s) were excluded because their rect does not overlap the captured frame; a label you cannot point at inside the capture would be a trap, so they are counted here instead of numbered.`);
  }
  return result('snapshot', true, '', lines.join('\n'), {
    snapId: r.snapId, elements: rows, count, total, truncated, frameCheck: r.frameCheck, intent: r.intent ?? '',
    // The delta travels structurally too: a caller that branches on "did anything move" must not have
    // to parse the text, and the counts are the same numbers the head line prints.
    ...(delta ? { delta } : {}),
    ...(r.frameInset ? { frameInset: r.frameInset } : {}),
    ...(Number.isFinite(r.outsideFrame) ? { outsideFrame: Number(r.outsideFrame) } : {}),
  });
}

/**
 * Render a screenshot: the mapping is the product, the file is the delivery.
 * @param {any} r @returns {Record<string, any>}
 */
function formatScreenshot(r) {
  const rect = r.screenRect && typeof r.screenRect === 'object' ? r.screenRect : {};
  const size = r.imageSize && typeof r.imageSize === 'object' ? r.imageSize : {};
  const scale = typeof r.scale === 'number' ? r.scale : 1;
  const identity = r.identity === true || r.identity === 'true';
  const dpiAware = r.dpiAware === true || r.dpiAware === 'true';
  const lines = [
    `screenshot ok: ${size.width ?? '?'}x${size.height ?? '?'} px (scale=${scale} identity=${identity}) frame=${r.frame || '?'} captureBackend=${r.captureBackend || '?'} dpiAware=${dpiAware}`,
    `file=${r.file || '?'}`,
    `shotId=${r.shotId || '?'}`,
    `screenRect=${rect.left ?? '?'},${rect.top ?? '?'},${rect.right ?? '?'},${rect.bottom ?? '?'} `
      + `imageSize=${size.width ?? '?'}x${size.height ?? '?'} bytes=${r.bytes ?? '?'} shotsKeep=${r.shotsKeep ?? '?'} latencyMs=${r.latencyMs ?? '?'}`
      + (Number.isFinite(r.maxWidth) ? ` maxWidth=${r.maxWidth} applied` : ''),
    'mapping: screenX = screenRect.left + round(imageX / scale); screenY = screenRect.top + round(imageY / scale). '
      + `The ENGINE applies this when a click passes space:"image" with shotId=${r.shotId || '?'}; do not multiply it yourself.`,
  ];
  // 0.6.0-B. The cheap path is BitBlt and the fallback is Graphics.CopyFromScreen; they are measured  // equivalent on a still scene (identical size, identical PNG bytes, 0 per-channel difference over
  // 17388 sample points) and they are NOT the same call, so which one ran is part of the result rather
  // than an implementation detail. A note appears only when the fast path was refused.
  if (!r.captureBackend) lines.push('note: captureBackend was not reported by the engine -- this result predates 0.6.0 or the engine is out of step with this build.');
  if (r.captureNote) lines.push(`note: ${r.captureNote} -- the picture came from Graphics.CopyFromScreen this time.`);
  // 0.32.0: the capture-exclusion accounting. This is the honest half of the feature: the guardrail
  // only removes THIS plugin's own layers, so the line says what was excluded and, just as
  // importantly, that third-party windows still appear. A model that believes the picture is
  // "clean" would draw the wrong conclusion from an occluding window it cannot see.
  const exclusion = typeof r.overlayExclusion === 'string' ? r.overlayExclusion : '';
  const surfaces = Array.isArray(r.surfaces) ? r.surfaces : [];
  if (exclusion === 'wda-exclude') {
    /** @type {string[]} */
    const names = [];
    for (const s of surfaces) { if (s && s.surface) names.push(String(s.surface)); }
    lines.push(`capture exclusion: this plugin's own layers (${names.join(', ') || 'none overlapping'}) are OUT of this capture. `
      + 'Third-party windows are NOT excluded -- an occluding window still appears, exactly as a user would see it.');
  } else if (exclusion === 'unsupported-build') {
    lines.push("capture exclusion: NOT available on this Windows build (WDA_EXCLUDEFROMCAPTURE needs 19041+), so this plugin's own layers ARE in this picture. "
      + 'Do not mistake the AI marker or the takeover HUD for part of the target application.');
  } else if (exclusion === 'none') {
    lines.push(`capture exclusion: no own layer overlapped this rectangle (${surfaces.length} surface(s) reported), so there was nothing to exclude.`);
  } else if (r.ok) {
    lines.push('note: overlayExclusion was not reported by the engine -- this result predates 0.32.0 or the engine is out of step with this build. '
      + "This plugin's own layers may be in the picture.");
  }
  if (identity) {
    lines.push('identity=true means the image was NOT resampled: image pixels and screen pixels differ only by the rect origin.');
  }
  if (r.frame === 'win32') {
    lines.push('note: frame=win32 -- DWM EXTENDED_FRAME_BOUNDS was unavailable, so screenRect came from GetWindowRect and includes the invisible shadow. '
      + 'Coordinates stay consistent with THIS capture, but a click at the very edge can land on the shadow rather than the client area.');
  }
  return result('screenshot', true, '', lines.join('\n'), {
    shotId: r.shotId, file: r.file, screenRect: rect, imageSize: size,
    scale, identity, frame: r.frame, captureBackend: r.captureBackend, dpiAware,
    // 0.32.0: the crop actually applied (absent when no region was asked for) and the edge cap that
    // ran. Both are additive; a caller that never passes region sees the same field set as 0.31.0.
    ...(r.regionApplied ? { regionApplied: r.regionApplied } : {}),
    maxEdge: Number.isFinite(r.maxEdge) ? r.maxEdge : 0,
    overlayExclusion: exclusion || undefined, surfaces,
  });
}

/**
 * 0.32.0 -- the monitor list as text.
 *
 * WHY TEXT AT ALL. The same read is the one a caller uses to decide where a screenshot's screenRect
 * lives, and a JSON blob would make every caller parse it before it could answer "which screen is
 * this on". One line per monitor, primary marked, and the virtual screen last: the shape the engine
 * enumerated, not a re-derivation.
 * @param {Record<string, any>} r @returns {Record<string, any>}
 */
function formatMonitors(r) {
  const monitors = Array.isArray(r.monitors) ? r.monitors : [];
  const vs = r.virtualScreen && typeof r.virtualScreen === 'object' ? r.virtualScreen : {};
  const lines = [`monitors ok: ${monitors.length} screen(s) in physical pixels, dpiAware=${r.dpiAware === true || r.dpiAware === 'true'}`];
  for (const m of monitors) {
    const b = m.bounds && typeof m.bounds === 'object' ? m.bounds : {};
    lines.push(`  [${m.index}]${m.primary ? ' primary' : ''} ${b.left ?? '?'},${b.top ?? '?'} ${b.width ?? '?'}x${b.height ?? '?'} dpi=${m.dpi ?? '?'} scale=${m.scale ?? '?'}`);
  }
  lines.push(`virtualScreen=${vs.left ?? '?'},${vs.top ?? '?'} ${vs.width ?? '?'}x${vs.height ?? '?'} -- a screenshot screenRect is absolute, so subtract this origin only when comparing to a per-monitor rectangle.`);
  return result('monitors', true, '', lines.join('\n'), {
    monitors, count: monitors.length, virtualScreen: vs, dpiAware: r.dpiAware === true || r.dpiAware === 'true',
  });
}

/**
 * 0.19.0 -- hand a successful screenshot to the host's attachment store so the model can SEE it.
 *
 * WHY THIS IS NOT A FILE PATH AND NOT AN INJECT. The DSH form of the tool has always named the PNG the
 * engine wrote, but a path is meaningless to a model -- the host's own `output.render` is the model-facing
 * projection, and it accepts the host's image block `{type:'image', attachment: ref}`. Producing that ref
 * is the `attachments` service (`saveImage`), and the async save has to happen in `execute`, not in the
 * pure `render`. We reach the service with `ctx.get('attachments')` rather than a hard `inject` on
 * purpose: `inject` is a REQUIRED dependency and the attachment store is a newer host service, so declaring
 * it would make the plugin refuse to load on every host older than it -- exactly the wide-range support
 * (0.1.7+) this plugin promises. `ctx.get` returns the store or `undefined`, so an absent service, a
 * rejected byte (over the deployment's own `imageLimits`, which `saveImage` validates for us), or a read
 * error all leave the result as the text-and-numbers it already was. The picture is additive; it can cost
 * an attachment, never the numbers that were the product.
 * @param {any} ctx @param {Record<string, any>} res @returns {Promise<Record<string, any>>}
 */
async function attachScreenshotImage(ctx, res) {
  if (!res || res.action !== 'screenshot' || res.ok !== true || res.refusal) return res;
  const file = res.file;
  if (typeof file !== 'string' || !/\.(png|jpe?g)$/i.test(file)) return res;
  const get = ctx && typeof ctx.get === 'function' ? ctx.get.bind(ctx) : null;
  if (!get) return res; // a host ctx without service lookup (and every non-DSH form)
  /** @type {any} */
  let store;
  try { store = get('attachments'); } catch { return res; }
  if (!store || typeof store.saveImage !== 'function') return res; // host predates the attachment store
  try {
    const buf = readFileSync(file);
    const ref = await store.saveImage({
      data: new Uint8Array(buf),
      mediaType: /\.jpe?g$/i.test(file) ? 'image/jpeg' : 'image/png',
    });
    if (ref && (ref.attachmentId || ref.id)) res.imageRef = ref;
  } catch {
    // Over the byte limit, an undecodable raster, or a store failure: the text already carried the file
    // name and every measurement, so the honest response is to keep exactly that and add nothing.
  }
  return res;
}

/**
 * Render a preview. The report is text on purpose: "what is under that point" is answered by the OS,
 * so confirming a point never depends on the model's reading of a picture.
 * @param {any} r @returns {Record<string, any>}
 */
/**
 * Render a property read.
 *
 * WHY THIS IS NOT A SNAPSHOT LINE. A get answers one question, and the whole point of the action is
 * that the answer costs ~30 characters instead of a 3.2k table. So the line is the property and its
 * value, plus the two facts a caller needs to trust it: WHICH element it read (name/controlType, from
 * the frame row when a label was used) and, when the control simply has no value, the note saying so
 * -- a null with no explanation reads as a bug in the tool.
 * @param {any} r @returns {Record<string, any>}
 */
function formatGet(r) {
  // THE WORKER'S OWN REFUSAL WINS. get returns {ok:false, code, reason} for a stale label, an
  // unknown property or an ambiguous name, and that shape used to reach this renderer and be printed
  // as a successful read with value=null -- measured on a live window: 'get value = null' for a label
  // that never existed. A read that did not happen must not look like a read that found nothing.
  if (r && r.ok === false) {
    return result('get', false, /** @type {any} */ (r.code || 'action_failed'), String(r.reason || 'the read did not run'));
  }
  const prop = String(r.property || 'value');
  const el = r.element && typeof r.element === 'object' ? r.element : null;
  const raw = r.value;
  let shown;
  if (raw === null || raw === undefined) shown = 'null';
  else if (Array.isArray(raw)) shown = raw.length ? raw.join('|') : 'none';
  else if (typeof raw === 'object') {
    const b = /** @type {any} */ (raw);
    shown = `${b.left ?? '?'},${b.top ?? '?'},${b.right ?? '?'},${b.bottom ?? '?'}`;
  } else shown = String(raw);
  const head = `get ${prop} = ${shown}`;
  const who = el
    ? `element: label=${el.label ?? '?'} ${el.controlType ?? '?'} "${el.name ?? ''}"${el.automationId ? ` [${el.automationId}]` : ''}`
    : `resolved by ${r.resolvedBy || 'unknown'}`;
  const lines = [head, who];
  if (r.note) lines.push(`note: ${r.note}`);
  return result('get', true, '', lines.join('\n'), { property: prop, value: raw ?? null });
}

/**
 * Render a wait.
 *
 * A wait that HELD is one line: the condition, how long it took, and what was observed. A wait that
 * TIMED OUT is also one line, but it says `timeout` and carries `detail=timeout` in the structured
 * result -- deliberately not a refusal code, because "it has not happened yet" is an answer about the
 * world and every refusal in this product names a next step the caller must take.
 * @param {any} r @returns {Record<string, any>}
 */
function formatWait(r) {
  // Same rule as get: an invalid_argument from the worker (an unknown condition, a missing
  // elementName, ambiguity) is a refusal, and only `detail=timeout` is an ANSWER. Conflating the two
  // would make "you asked for something impossible" read the same as "it has not happened yet".
  if (r && r.ok === false && r.detail !== 'timeout') {
    return result('wait', false, /** @type {any} */ (r.code || 'action_failed'), String(r.reason || 'the wait did not run'));
  }
  const cond = String(r.condition || 'element');
  const timedOut = r.detail === 'timeout';
  const head = timedOut
    ? `wait ${cond}: timeout after ${r.elapsedMs ?? '?'}ms`
    : `wait ${cond}: held after ${r.elapsedMs ?? '?'}ms`;
  const lines = [head];
  if (r.observed) lines.push(`observed: ${r.observed}`);
  lines.push(`polls=${r.polls ?? '?'}`);
  if (r.note) lines.push(`note: ${r.note}`);
  return result('wait', true, timedOut ? '' : '', lines.join('\n'), {
    condition: cond,
    held: !timedOut,
    ...(timedOut ? { detail: 'timeout' } : {}),
    elapsedMs: r.elapsedMs ?? null,
  });
}

/** @param {any} r @returns {Record<string, any>} */
function formatPreview(r) {
  const x = r.previewX ?? '?';
  const y = r.previewY ?? '?';
  const atPoint = r.previewAtPoint === true || r.previewAtPoint === 'true';
  const head = atPoint && r.previewControlType
    ? `preview: would click ${x},${y} -> ${r.previewControlType} "${r.previewName || ''}"`
      + (r.previewAutomationId ? ` [${r.previewAutomationId}]` : '')
    : `preview: would click ${x},${y} -> no element is exposed at that point`;
  const rect = r.previewRect && typeof r.previewRect === 'object' ? r.previewRect : {};
  const lines = [
    head,
    `rect=${rect.left ?? '?'},${rect.top ?? '?'},${rect.right ?? '?'},${rect.bottom ?? '?'}`,
    `marker=${r.markerPlaced === true || r.markerPlaced === 'true' ? 'placed' : 'unavailable'}${r.markerReason ? ` (${r.markerReason})` : ''}`,
  ];
  if (r.previewReason) lines.push(`reason: ${r.previewReason}`);
  lines.push('no click was sent: a preview writes no input-queue entry, takes no focus, and produces no proof window');
  return result('preview', true, '', lines.join('\n'), {
    preview: {
      x, y,
      name: r.previewName ?? '', controlType: r.previewControlType ?? '', automationId: r.previewAutomationId ?? '',
    },
  });
}

/**
 * Render a launch. The two facts that matter are the pid (the process exists) and whether it has
 * published a window yet -- and the second is reported as `window-not-yet` rather than as a failure,
 * because Process.Start returning while MainWindowHandle is 0 is normal (measured 1348 ms cold).
 * An agent that is told "started, no window yet" can poll or pick a different target; an agent that is
 * told "failed" when the program is running will start it again.
 * @param {any} r @returns {Record<string, any>}
 */
function formatLaunch(r) {
  const lines = [
    `launch ok: pid=${r.pid ?? '?'} name=${r.processName ?? '?'}`,
    `detail=${r.detail || '(none)'}`,
  ];
  if (r.hwnd) lines.push(`hwnd=${r.hwnd} -- the window is addressable now; use it with action=snapshot or click`);
  else lines.push('hwnd=(none yet) -- the process is running but has published no top-level window; this is NOT a failure, and retrying the launch would start a second copy');
  if (r.note) lines.push(`note: ${r.note}`);
  if (r.latencyMs !== undefined) lines.push(`latencyMs=${r.latencyMs} waitedMs=${r.waitedMs ?? 0}`);
  return result('launch', true, '', lines.join('\n'), {
    pid: r.pid, hwnd: r.hwnd || '', processName: r.processName, waitedMs: r.waitedMs,
    effect: r.effect || 'unverified',
  });
}

/**
 * Render a clipboard result. THE VALUE IS DELIBERATELY ABSENT from a text read's summary line: it is
 * present in the structured field the caller asked for, and the text says what it is rather than
 * being it -- a log line or a screenshot of this result should not become a second copy of whatever was
 * on the clipboard.
 * @param {any} r @returns {Record<string, any>}
 */
function formatClipboard(r) {
  const lines = [];
  if (r.clipFormat === 'image') {
    lines.push(`clipboard ${r.op ?? ''} ok: image size=${r.readbackSize || r.imageSize || '?'}`);
    if (r.file) lines.push(`file=${r.file}`);
    if (r.clipId) lines.push(`clipId=${r.clipId}`);
    if (r.shotId) lines.push(`shotId=${r.shotId}`);
  } else {
    lines.push(`clipboard ${r.op ?? ''} ok: text chars=${r.chars ?? r.readbackChars ?? '?'}`);
    if (r.truncated) lines.push(`truncated: the clipboard held ${r.chars} characters and the 64 KB cap applies -- the value was cut, not lost`);
  }
  lines.push(`effect=${r.effect || 'unverified'}`);
  if (r.latencyMs !== undefined) lines.push(`latencyMs=${r.latencyMs}`);
  if (r.detail) lines.push(`detail=${r.detail}`);
  lines.push('privacy: a clipboard READ reports its length, never its content; the audit log records op/format/length only, because the clipboard may hold a token the owner copied seconds ago');
  return result('clipboard', true, '', lines.join('\n'), {
    clipFormat: r.clipFormat, chars: r.chars, truncated: r.truncated === true,
    file: r.file, clipId: r.clipId, imageSize: r.imageSize, readbackSize: r.readbackSize,
    effect: r.effect || 'unverified',
  });
}

/**
 * Render a window op. `verified` is the word the whole action is built around: the op's own read-back
 * (IsIconic, the rect, the ex-style) said yes, not `ShowWindow` returning true.
 * @param {any} r @returns {Record<string, any>}
 */
function formatWindow(r) {
  const lines = [
    `window ok: ${r.detail || '(no detail)'}`,
    `effect=${r.effect || 'unverified'}`,
  ];
  if (r.latencyMs !== undefined) lines.push(`latencyMs=${r.latencyMs}`);
  if (r.reason) lines.push(`reason: ${r.reason}`);
  lines.push('verified means the WINDOW reports the state (IsIconic / the rect / WS_EX_TOPMOST), not that the syscall answered; move/resize/topmost never activate the window');
  return result('window', true, '', lines.join('\n'), {
    effect: r.effect || 'unverified', detail: r.detail,
    // Forwarded, not re-derived: `foregroundTaken` is the engine's measurement of GetForegroundWindow on
    // both sides of the call. Dropping it here would leave the claim in the prose and out of the object,
    // which is how a caller that reads structure ends up less informed than one that reads text.
    foregroundTaken: r.foregroundTaken === true,
    verified: /verified=true/.test(String(r.detail ?? '')),
  });
}

/** Parse an engine-emitted "x,y" point. Returns null for anything else rather than guessing 0,0. */
/** @param {any} s @returns {{x: number, y: number}|null} */
function parsePoint(s) {
  if (typeof s !== 'string') return null;
  const m = s.match(/^(-?\d+),(-?\d+)$/);
  if (!m) return null;
  return { x: Number(m[1]), y: Number(m[2]) };
}

/** Clamp a possibly-undefined number into [min,max], falling back to `fallback` for non-numbers.
 * SETTINGS only (0.9.0 split): a bad value on the configuration surface is a typo behind a form that
 * schemastery already validated, so the tolerant clamp stays -- refusing there would let one stale
 * setting brick every tool call. Call ARGUMENTS must not ride this function: silently rewriting what
 * the caller sent is the silent-fake-success shape G1 names. Use refuseOutOfRange there. */
/** @param {any} value @param {number} min @param {number} max @param {number} fallback @returns {number} */
function clampSetting(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * The argument-side twin: an out-of-range (or non-integer where `integer` is declared, or otherwise
 * non-numeric) CALL argument is a refusal naming the value the caller actually sent, never a silent
 * rewrite. `undefined` still means "not asked for" and takes the fallback. This layer is belt-and-braces
 * behind validateArguments -- the host's own defineTool may skip the shim's validator, so the sites
 * that forward numbers to the worker re-check the same bounds here.
 * @param {any} value @param {number} min @param {number} max @param {number|string} fallback
 * @param {string} name @param {boolean} [integer]
 * @returns {number|string}
 */
function refuseOutOfRange(value, min, max, fallback, name, integer = true) {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || (integer && !Number.isInteger(n))) {
    throw refusal('invalid_argument', `'${name}' must be ${integer ? 'a whole number' : 'a number'} in [${min}, ${max}] (got ${JSON.stringify(value)}); no worker request was made and the value was not rewritten`);
  }
  if (n < min || n > max) {
    throw refusal('invalid_argument', `'${name}' must be in [${min}, ${max}] (got ${n}); no worker request was made and the value was not clamped`);
  }
  return n;
}

/**
 * The label field for click/type/focus, decided once. `label` is an ELEMENT NUMBER, so a fraction is
 * not a value to round -- rounding 2.7 to 3 would act on the element BELOW the one the caller named
 * (this was G2: pre-0.9.0 `Math.round(args.label)` did exactly that, silently). Absent/<=0 means "no
 * label, address by coordinates/elementName" and forwards nothing. Non-integer > 0 is refused.
 * @param {WpmArgs} args
 * @returns {{label?: number, snapId?: string}}
 */
function labelField(args) {
  if (typeof args.label !== 'number' || args.label <= 0) return {};
  if (!Number.isInteger(args.label)) {
    throw refusal('invalid_argument', `'label' must be a whole element number (got ${args.label}); it is refused, not rounded, because rounding points at a DIFFERENT element than the one you named`);
  }
  return { label: args.label, snapId: typeof args.snapId === 'string' ? args.snapId : '' };
}

/** A one-line target hint for a pre-worker refusal: the caller can retry without the field. */
/** @param {WpmArgs} args @returns {string} */
function hwndHint(args) {
  return args.hwnd ? ` (target hwnd=${args.hwnd})` : '';
}

// Exported for tests: the projection from the five contract actions to this one tool.
// `formatResult` is here so the effect dimension can be asserted on the SHIPPED projection, with
// hand-authored engine results, without a desktop that has to cooperate.
export const _internals = { PARAMETERS, ACTIONS, TOOL_NAME, clampSettle, clampSetting, refuseOutOfRange, labelField, CONFIG_DEFAULTS, formatResult: format, attachScreenshotImage };
