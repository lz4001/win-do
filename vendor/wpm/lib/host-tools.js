// host-tools.js — the one host-provided helper this plugin needs, with a fallback that is not a lie.
//
// WHY A FALLBACK AT ALL. `defineTool` lives in `@deepseek-ai/dsh-tools`, a peer the host provides.
// Peer resolution for a plugin loaded out of the profile's node_modules is the host's business, not
// the plugin's, and it is not something this package can verify from inside itself: a static import
// turns "the host resolves peers differently than I assumed" into "the plugin fails to load, with no
// tool and no message". So the import is dynamic, and when it fails the local shim takes over.
//
// WHAT THE SHIM IS AND IS NOT. It is NOT a reimplementation of the host's tool runtime: it builds the
// same registry-ready shape from the same simplified parameter spec (per-field `type` / `description`
// / `enum` / `required: true`, exactly the shape dsh-bash-terminal-ts passes) and validates arguments
// against it, because a schema that nothing validates is a description, not a contract. What it does
// not do is the host's own error branding and presentation hooks; those are additive.
//
// REFUSALS ARE NOT ERRORS HERE. The engine answers refusals as normal results carrying a code
// (decide.ps1's closed set). This layer must not convert them into thrown exceptions -- a thrown
// error would reach the model as a tool failure, and the whole point of the refusal vocabulary is
// that the caller can branch on the code and read the next step.
import { PARAM_DESCRIPTIONS } from './descriptions.js';

export const TOOL_NAME = 'wpm';

/** The twenty-one actions, in the order the contract lists them. */
export const ACTIONS = ['windows', 'monitors', 'click', 'type', 'focus', 'status', 'snapshot', 'screenshot', 'preview', 'get', 'wait',
  'launch', 'clipboard', 'window', 'key', 'scroll', 'hover', 'drag', 'mouse', 'sequence', 'handoff'];

/**
 * One field of the simplified parameter spec -- the shape the host's `defineTool` consumes and the
 * shape `parametersToJsonSchema` translates. `required` is optional HERE and mandatory in the
 * registered JSON Schema, which is the whole reason `parametersToJsonSchema` destructures it out:
 * spelling that with a per-field object literal instead would make `field.required` a property that
 * does not exist on most members (TS2339), i.e. the checker saying what the data already says.
 * @typedef {object} ParamSpec
 * @property {'string'|'number'|'integer'|'boolean'|'array'} type
 *   `'integer'` is NOT part of the simplified spec this plugin authors — `PARAMETERS` writes
 *   `type:'number'` plus `integer:true`. It exists in this union because `hostParameterSpec` projects
 *   the spec onto the host's vocabulary, where `integer` is a first-class type and there is no
 *   `integer:true` flag; without the third spelling the checker rejects the projection itself.
 * @property {string} [description]
 * @property {string[]} [enum]
 * @property {boolean} [required]
 * @property {boolean} [integer] whole numbers only -- `type` stays 'number' because that is all the
 *   host's simplified spec names, so this flag is what tells the validator (and the model) that a
 *   fraction is a violation rather than something to round on the caller's behalf.
 * @property {number} [minimum]
 * @property {number} [maximum]
 */

/**
 * The JSON Schema this plugin registers, as `parametersToJsonSchema` builds it.
 * @typedef {object} SimplifiedSchema
 * @property {string} [type]
 * @property {Record<string, ParamSpec>} [properties]
 * @property {string[]} [required]
 * @property {boolean} [additionalProperties]
 */

/** Simplified parameter spec — the same shape the host's `defineTool` consumes. */
/** @type {Record<string, ParamSpec>} */
export const PARAMETERS = {
  action: {
    type: 'string',
    enum: ACTIONS,
    required: true,
    description:
      'Action to run. windows: live windows. monitors: physical-pixel monitor list. status: focus table. snapshot: numbered element table. screenshot: PNG + mapping. preview: what a click would hit. launch: start a program. clipboard: read/write. window: minimize/restore/move/resize/topmost.',
  },

  hwnd: {
    type: 'string',
    description: 'Target top-level window handle from action=windows. Required by click, type and focus.',
  },
  // 0.33.0 handoff: the person's lease. Its ttl travels as a number and is clamped in the engine, so
  // the clamp is reported in the lease that comes back rather than silently applied here.
  ttlMs: {
    type: 'number',
    integer: true,
    minimum: 1000,
    maximum: 3600000,
    description: 'handoff+hold only: how long a person keeps the desktop (default 600000, clamped 1000-3600000).',
  },

  x: { type: 'number', integer: true, description: 'Screen X coordinate, whole physical pixels (click/preview/window). Must resolve to a child of the target, or the action is refused.' },
  y: { type: 'number', integer: true, description: 'Screen Y coordinate, whole physical pixels (click/preview/window).' },
  text: { type: 'string', description: 'Text to write (type only). The message tier inserts at the control\'s caret (position 0 when it was never focused); replace:true rewrites the whole value instead. An empty string is refused: it cannot be distinguished from a channel that silently did nothing.' },
  condition: {
    type: 'string',
    enum: ['element', 'window', 'idle'],
    description: 'wait only (default element): what to wait for. Closed set: an unknown name is invalid_argument.',
  },
  state: {
    type: 'string',
    enum: ['exists', 'enabled'],
    description: 'wait+element only (default exists): wait until it exists, or until it is enabled.',
  },
  titleContains: {
    type: 'string',
    description: 'wait+window only: case-insensitive substring the window title must contain.',
  },
  idleMs: {
    type: 'number',
    integer: true,
    description: 'wait+idle only: how long the owner must have been away. Unknown input age never counts as idle.',
  },
  timeoutMs: {
    type: 'number',
    integer: true,
    description: 'wait only (default 3000, 0-30000): give up after this long and answer detail=timeout.',
  },
  property: {
    type: 'string',
    enum: ['value', 'bounds', 'name', 'enabled', 'patterns', 'automationId', 'offscreen', 'controlType'],
    description: 'get only (default value): which property to read. Closed set: an unknown name is invalid_argument, never a substitute.',
  },
  elementName: {
    type: 'string',
    description:
      'UIA Name or AutomationId of the control to address (type/focus). Naming an element forces the UIA tier, '
      + 'because a window message cannot address "the control called X".',
  },
  replace: { type: 'boolean', description: 'Replace the existing value instead of appending (type only).' },
  // ---- 0.6.0: where the caret goes, and what the engine reads back afterwards ------------------
  // The description names the syscall because the parameter is a syscall argument, and it names the
  // measured exception because '-1 means the end' is a documentation sentence that WinForms EDIT does
  // not honour (findings 8.2). A caller reading this should be able to predict the result exactly.
  caretPosition: {
    type: 'string',
    enum: ['idle', 'start', 'end'],
    description:
      'type only, message door: where the caret sits before the characters are sent. "idle" (default) touches nothing -- ' +
      'the caret is where the control left it, which for a never-focused field is position 0 (measured), so "idle" is not "start". ' +
      '"start" is EM_SETSEL(0,0); "end" is EM_SETSEL(len,len) with len read from the control, because the documented -1 form is a no-op ' +
      'on WinForms EDIT. On a buffer containing newlines the numeric end can land inside the text, so the result reports the requested ' +
      'and the applied pair (caret=end asked=6 applied=4,4) and the readback decides. The UIA value channel replaces the whole value and ' +
      'has no caret to move -- it answers caretIgnored=value-pattern instead of pretending it honoured this.',
  },
  settleMs: { type: 'number', integer: true, minimum: 0, maximum: 2000, description: 'How long to let the app commit its state before the effect is judged (0-2000, default 350).' },
  // ---- R3. Every one of these costs the owner something real, so each description says so: a caller
  // that asks for takeover has to know it moves the pointer and needs the HUD up.
  takeover: {
    type: 'boolean',
    description:
      'Take the takeover tier: the REAL cursor moves to the action point (so the owner can see where the '
      + 'agent is pointing) and is always restored afterwards, the focus is held until the action ends, '
      + 'and a three-phase HUD is shown with a stop button and a global abort key. Requires the '
      + 'takeoverAllowed setting, otherwise it is refused with takeover_unavailable (it never degrades '
      + 'silently into the quiet tier). Interruptible three ways: HUD button, abort key, host cancellation.',
  },
  takeoverMaxMs: {
    type: 'number',
    integer: true,
    minimum: 500,
    maximum: 60000,
    description: 'Takeover only: how long the action may hold the cursor/focus (500-60000, default 10000). The HUD counts up to it.',
  },
  keyInput: {
    type: 'string',
    enum: ['none', 'inject'],
    description:
      'Takeover only: "inject" types the text with synthetic KEYBOARD input (SendInput, Unicode) into the '
      + 'foreground window, for targets with no message door and no UIA pattern (terminals). Requires '
      + 'takeover:true and the keyInjectAllowed setting; the target must be the foreground window or the '
      + 'call is refused with keyinject_unavailable. Never moves the mouse, never clicks. The result '
      + 'reports effect=reported-by-send, not "verified".',
  },
  // ---- 0.5.0: the frame / label / image-coordinate surface -----------------------------------
  // Every description below says what the field costs or what it refuses, because each one exists to
  // remove a way for the caller to silently act on the wrong thing.
  label: {
    type: 'number',
    integer: true,
    minimum: 1,
    description:
      'Element number from action=snapshot (click/type/focus). The label is resolved back to the UIA '
      + 'ELEMENT by RuntimeId, so the action still takes the silent pattern path instead of degrading to '
      + 'a coordinate click. For click, x/y stay required and must fall inside the labelled element, so '
      + '"the point is the contract" remains true.',
  },
  snapId: {
    type: 'string',
    description:
      'The snapId the label came from. A label whose snapId has been superseded is refused with '
      + 'stale_snapshot: element numbers only mean something in the frame that printed them.',
  },
  space: {
    type: 'string',
    enum: ['screen', 'image'],
    description:
      'Coordinate space of click x/y. "screen" (default) is physical screen pixels. "image" means image '
      + 'pixels from the screenshot named by shotId -- the ENGINE converts them, so the caller never '
      + 'multiplies a scale factor; the point-ownership assertion still runs after conversion.',
  },
  shotId: {
    type: 'string',
    description:
      'The shotId from action=screenshot. Required when space="image" (refused before any worker call); '
      + 'an id that was already cleaned up by the retention policy is refused with stale_screenshot.',
  },
  maxElements: {
    type: 'number',
    integer: true,
    minimum: 1,
    maximum: 5000,
    description: 'snapshot only: hard cap on returned elements (1-5000, default 300). The text then says "truncated at N of M" and truncated is true.',
  },
  interactableOnly: {
    type: 'boolean',
    description: 'snapshot only (default true): return only elements exposing a usable UIA pattern. false returns the whole visible tree.',
  },
  sinceSnapId: {
    type: 'string',
    description: 'snapshot only: return an added/removed/changed diff against this earlier snapId instead of the whole table. An unchanged tree yields an empty delta.',
  },
  root: {
    type: 'number',
    integer: true,
    minimum: 0,
    maximum: 5000,
    description: 'snapshot only (default 0 = the window): re-walk from the element behind this label. A drilled frame is the same kind of table as a full one, so its labels act the same way.',
  },
  depth: {
    type: 'number',
    integer: true,
    minimum: 0,
    maximum: 64,
    description: 'snapshot only (default 0 = no bound): with root, stop this many levels below it. Depth is what FindAll cannot answer, so it is computed by walking parents.',
  },
  find: {
    type: 'string',
    description: 'snapshot only: keep elements whose Name, AutomationId or ControlType contains this (case-insensitive). Labels number after the filter.',
  },
  intent: {
    type: 'string',
    description: 'snapshot only: what this frame is FOR. It travels with the frame so a deciding subagent can answer with a single label.',
  },
  fullScreen: {
    type: 'boolean',
    description: 'screenshot only (default false): capture the whole virtual screen instead of one window. Off by default so the owner\'s desktop is never captured silently.',
  },
  maxWidth: {
    type: 'number',
    integer: true,
    minimum: 0,
    maximum: 7680,
    description: 'screenshot only: downscale the saved image to at most this width (0 = no scaling, default). Scaling changes the coordinate system, so it must be asked for explicitly and is reported as scale.',
  },
  markRegion: {
    type: 'boolean',
    description: 'screenshot: outline the capture for ~400ms.',
  },

  region: {
    type: 'array',
    description: 'screenshot: crop [x,y,w,h] screen pixels; applied rect in regionApplied.',
  },

  maxEdge: {
    type: 'number',
    integer: true,
    minimum: 0,
    maximum: 7680,
    description: 'screenshot: cap the longest edge; 0 = off.',
  },

  // ---- 0.7.0 desktop actions -----------------------------------------------------------------
  // Every description states the gate it falls under, because these three are the first actions whose
  // refusal is about a SETTING rather than about the target, and a caller that cannot see which gate
  // blocked it will retry forever.
  target: {
    type: 'string',
    description:
      'launch only: the program to start -- an exact name on the appLaunchAllow whitelist ("notepad") or an '
      + 'absolute exe path that appears in the list verbatim. Matched case-insensitively and IN FULL: '
      + '"notepad" does not authorise "notepad-helper.exe", and no wildcard exists. Refused with '
      + 'app_launch_denied when appLaunchAllowed is off or the name is not listed, before any worker request.',
  },
  args: {
    type: 'string',
    description:
      'launch only: one command line for the program, passed through as given. It is NOT parsed by the '
      + 'whitelist -- listing a program does not vouch for its arguments, which is why every launch is '
      + 'written to the audit log with its arguments attached.',
  },
  waitMs: {
    type: 'number',
    integer: true,
    minimum: 0,
    maximum: 30000,
    description: 'launch only: how long to wait for the started process to publish a top-level window (0-30000, default 3000). A window that has not appeared answers ok:true with hwnd="" and detail=window-not-yet -- the program DID start, and pretending otherwise would be a different lie.',
  },
  op: {
    type: 'string',
    enum: ['read', 'write', 'minimize', 'restore', 'move', 'resize', 'topmost', 'hold', 'release', 'status'],
    description:
      'clipboard: "read" or "write". window: "minimize", "restore", "move", "resize", "topmost". handoff: ' +
      '"hold", "release", "status" (the person\'s lease). Each op is verified by reading the state back ' +
      '(IsIconic / rect / ex-style, or the lease), not the return value.',
  },
  format: {
    type: 'string',
    enum: ['text', 'image'],
    description: 'clipboard only (default text). "image" read returns a PNG under %LOCALAPPDATA%\\wpm\\clipboard and reports its size; "image" write takes a shotId from action=screenshot. Text reads are capped at 64 KB and a longer payload says truncated.',
  },
  width: { type: 'number', integer: true, minimum: 1, description: 'window only: the width to resize to (resize). The result reports what the window actually became, which may be a clamp.' },
  height: { type: 'number', integer: true, minimum: 1, description: 'window only: the height to resize to (resize).' },
  // ---- 0.7.0 the escape hatch on the idle check ------------------------------------------------
  // It exists because an unattended run is the case that MUST still work, and because a caller that is
  // blocked with no way forward will simply look for a way around the plugin. Making the override an
  // explicit argument rather than a hidden retry keeps it visible: it is written to the audit log with
  // forced=true, so a run that typed over someone's keyboard is attributable afterwards.
  forceUserActive: {
    type: 'boolean',
    description:
      'Override the idle check (user_active) for THIS call: "start it even though the owner is at the keyboard". '
      + 'Has an effect only on actions that need L1 system input (takeover:true, keyInput:"inject", key/drag/mouse, launch). '
      + 'It does NOT bypass policy, takeoverAllowed, keyInjectAllowed, mouseInjectAllowed or the launch whitelist, and the audit '
      + 'line records forced:true, so an interruption you caused on purpose stays distinguishable from one '
      + 'the plugin caused by accident.',
  },
  // ---- 0.25.0 the level-admitted primitives ----------------------------------------------------
  // Each field can be read as "which level it costs": key/drag/mouse are L1 and say so in their own
  // descriptions; scroll/hover are silent by default and only say what their point/step means.
  key: {
    type: 'string',
    description:
      'key only: a virtual-key NAME (Enter, Tab, Escape, Space, Up/Down/Left/Right, Home/End, PageUp/PageDown, '
      + 'Insert, Delete, Backspace, F1-F24, a-z, 0-9) or a VK number like "0x0041". L1: needs takeover:true, '
      + 'takeoverAllowed and keyInjectAllowed, and the target in the foreground.',
  },
  modifiers: {
    type: 'array',
    description: 'key only: modifier names held around the key -- Ctrl, Alt, Shift, Win. Ctrl+S is {key:"s", modifiers:["Ctrl"]}.',
  },
  direction: {
    type: 'string',
    enum: ['press', 'down', 'up'],
    description: 'key: press (down+up, default) | down | up. mouse: down | up. Holding across calls is what down/up are for.',
  },
  mouseButton: {
    type: 'string',
    enum: ['left', 'right', 'middle'],
    description: 'drag/mouse: which button (default left).',
  },
  deltaX: {
    type: 'number', integer: true, minimum: -12000, maximum: 12000,
    description: 'scroll: horizontal wheel delta in notches x120 (default 0). drag: horizontal distance in screen pixels.',
  },
  deltaY: {
    type: 'number', integer: true, minimum: -12000, maximum: 12000,
    description: 'scroll: vertical wheel delta in notches x120 (-120 = one notch down). drag: vertical distance in pixels.',
  },
  steps: {
    type: 'array',
    description:
      'sequence only: ordered step objects, each {action, ...that action\'s arguments}. Executed by the engine in ONE '
      + 'request; the first refusal stops the batch and reports completed[] and refusedAt{index,code}. Not a transaction: '
      + 'steps that already ran are not undone. The batch is refused before step 0 when its loudest step is above the ceiling.',
  },
  confirm: {
    type: 'boolean',
    description:
      'L1 only (key/drag/mouse and a takeover click/type): an explicit confirmation bit recorded in the audit line. '
      + 'It does not replace takeoverAllowed/keyInjectAllowed/mouseInjectAllowed or the one-time system-input approval.',
  },
};

/**
 * Build a JSON Schema from the simplified spec.
 *
 * Kept separate and exported so test/schema-test.mjs can compare the shape this plugin registers
 * against src/schema/tools.json: the contract file is the source of truth, and a divergence between
 * "what the model is told" and "what the registry accepts" is invisible until a call is rejected.
 * @param {Record<string, ParamSpec>} [spec]
 * @returns {SimplifiedSchema}
 */
export function parametersToJsonSchema(spec = PARAMETERS) {
  /** @type {Record<string, any>} */
  const properties = {};
  /** @type {string[]} */
  const required = [];
  for (const [name, field] of Object.entries(spec)) {
    const { required: isRequired, ...rest } = field;
    properties[name] = rest;
    if (isRequired) required.push(name);
  }
  return { type: 'object', properties, required, additionalProperties: false };
}

/**
 * The keys ONE node of the host's author-facing value-schema DSL accepts.
 *
 * This is not a guess and not a snapshot of a document: it is the closed set the compiler enforces.
 * `@deepseek-ai/dsh-tools` (0.2.2-rc.5) rejects any other key with
 * `unsupported JSON schema: <path>.<key> is not supported by the value schema DSL`, and it throws
 * while `defineTool()` builds the tool — i.e. inside `apply()`, so the plugin never activates and the
 * tool never appears. An annotation set plus the constraint keywords, and nothing else.
 */
export const HOST_DSL_KEYS = ['type', 'enum', 'const', 'description', 'title', 'default', 'examples', 'required'];

/**
 * Project the simplified spec onto what the HOST will accept.
 *
 * WHY THIS EXISTS (0.15.5). `PARAMETERS` is this plugin's own simplified spec, and it carries three
 * fields the host's DSL does not know: `integer`, `minimum`, `maximum`. Passing it straight to a
 * dsh-tools of 0.2.2 or later threw
 *   unsupported JSON schema: parameters.x.integer is not supported by the value schema DSL
 * inside `defineTool()`, so `apply()` aborted and the plugin showed up as 异常 with no `wpm` tool.
 * Measured on 0.2.2-rc.5 and re-measured on 0.15.4's own spec: it affects every published line from
 * 0.13.0 onwards.
 *
 * WHAT IS TRANSLATED AND WHAT IS DROPPED, stated as a loss budget rather than a shrug:
 *   * `integer: true` -> `type: 'integer'`. Not a loss: the DSL has a first-class integer type and
 *     its validator rejects a fraction by name (`"x" must be an integer`), which is the same verdict
 *     `validateArguments` gives.
 *   * `minimum` / `maximum` -> dropped from the REGISTERED schema, because the DSL has no such
 *     keyword and inventing one is what broke this in the first place. They are NOT lost as
 *     behaviour: every bounded numeric goes through `refuseOutOfRange` in the execute path
 *     (takeoverMaxMs, maxElements, maxWidth, waitMs, label) and `settleMs` through `clampSettle` —
 *     the 0.9.0 argument contract, which refuses rather than clamps. The one thing that changes is
 *     WHICH layer answers: the host rejects a fractional value before execute, and a range violation
 *     is answered by the engine's own `invalid_argument` refusal. Both are documented outcomes.
 *   * `required` stays, because it is the one per-property key the DSL allows in a property map.
 *
 * The local shim keeps receiving the full `PARAMETERS` — it is our own code and it does understand
 * `integer`/`minimum`/`maximum`. So the loss is confined to the host path, which is the only path
 * that cannot express them.
 * @param {Record<string, ParamSpec>} [spec]
 * @returns {Record<string, ParamSpec>}
 */
export function hostParameterSpec(spec = PARAMETERS) {
  /** @type {Record<string, ParamSpec>} */
  const out = {};
  for (const [name, field] of Object.entries(spec)) {
    const { integer, minimum, maximum, ...rest } = field;
    out[name] = integer === true ? { ...rest, type: 'integer' } : rest;
  }
  return out;
}

/**
 * Minimal argument validation. Returns a list of human-readable violations, empty when valid.
 * @param {SimplifiedSchema} schema
 * @param {any} args
 * @returns {string[]}
 */
export function validateArguments(schema, args) {
  /** @type {string[]} */
  const problems = [];
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return ['arguments must be an object'];
  for (const name of schema.required ?? []) {
    if (args[name] === undefined || args[name] === null) problems.push(`missing required argument '${name}'`);
  }
  for (const [name, value] of Object.entries(args)) {
    const field = schema.properties?.[name];
    if (!field) {
      problems.push(`unknown argument '${name}'`);
      continue;
    }
    if (value === undefined || value === null) continue;
    if (field.type === 'string' && typeof value !== 'string') problems.push(`'${name}' must be a string`);
    if (field.type === 'number' && typeof value !== 'number') problems.push(`'${name}' must be a number`);
    if (field.type === 'boolean' && typeof value !== 'boolean') problems.push(`'${name}' must be a boolean`);
    if (field.type === 'array' && !Array.isArray(value)) problems.push(`'${name}' must be an array`);
    // Range and integer checks ride the same schema the model is shown: an out-of-range argument that
    // gets silently clamped (maxElements: 99999 -> 5000) or rounded (label: 2.7 -> 3) is the caller
    // acting on a value it never asked for -- a violation names the got-value instead.
    if (typeof value === 'number' && Number.isFinite(value)) {
      if (field.integer === true && !Number.isInteger(value)) problems.push(`'${name}' must be a whole number (got ${value})`);
      if (field.minimum !== undefined && value < field.minimum) problems.push(`'${name}' must be >= ${field.minimum} (got ${value})`);
      if (field.maximum !== undefined && value > field.maximum) problems.push(`'${name}' must be <= ${field.maximum} (got ${value})`);
    }
    if (Array.isArray(field.enum) && !field.enum.includes(value)) {
      problems.push(`'${name}' must be one of ${field.enum.join(', ')}`);
    }
  }
  return problems;
}

/**
 * The local shim: same input, same registry-ready output shape.
 * @param {{name: string, description: string, parameters: Record<string, ParamSpec>,
 *   output: {schema: any, render: any}, execute: (args: any, exec: any) => any}} options
 * @returns {any}
 */
export function localDefineTool(options) {
  const parameters = parametersToJsonSchema(options.parameters);
  const userExecute = options.execute;
  return {
    name: options.name,
    description: options.description,
    parameters,
    output: {
      schema: options.output.schema,
      render: options.output.render,
    },
    // THE SECOND ARGUMENT IS THE CALL CONTEXT, and dropping it silently disables cancellation: the plugin
    // asks the host for `exec.signal` to abort a takeover in flight, and a wrapper that forwards only
    // `args` makes that code path unreachable -- the abort arrives, nothing is listening, and the call
    // runs to completion. Measured: the first version of this shim did exactly that, and test/signal-test.mjs
    // caught it as "the cancellation was not reported" while everything else looked green.
    /** @param {any} args @param {any} exec @returns {Promise<any>} */
    async execute(args, exec) {
      const problems = validateArguments(parameters, args);
      if (problems.length) {
        /** @type {Error & { code?: string }} */
        const err = new Error(`${options.name}: ${problems.join('; ')}`);
        err.name = 'ToolArgsError';
        // SAME SHAPE AS THE HOST. `@deepseek-ai/dsh-tools` throws a JsonSchemaError carrying
        // `code: 'INVALID_ARGS'` (lib/index.js, the InvalidToolArgumentsError class). A shim that
        // omitted the code made the two paths disagree, and the disagreement is invisible exactly
        // where it matters: a checkout that resolves the real peer passes, CI -- which installs only
        // schemastery and therefore runs this shim -- fails on the same assertion. Tests may assert
        // `code`; the fallback has to answer the same thing.
        err.code = 'INVALID_ARGS';
        throw err;
      }
      return userExecute(args, exec);
    },
  };
}

/**
 * Resolve the host's `defineTool`, falling back to the local shim.
 * Returns `{ defineTool, source }` so the plugin can log which one it got -- a silent fallback is how
 * "runs on my machine" diverges from "runs on the host".
 */
export async function resolveDefineTool() {
  // The peer is reached through ./peers-tools.js with a STATIC import -- the host's loader resolves
  // the bare specifier there, while a dynamic `import('@deepseek-ai/dsh-tools')` from a
  // `link:`-installed package resolves upward from the link target and never reaches the profile's
  // node_modules. peers-tools.js throwing means dsh-tools genuinely is not installed (this desktop
  // profile: it is not): the shim takes over and `source` says so. See peers-schemastery.js for why
  // the two peers have separate bridges.
  try {
    const mod = await import('./peers-tools.js');
    if (mod && typeof mod.defineTool === 'function') return { defineTool: mod.defineTool, source: '@deepseek-ai/dsh-tools' };
  } catch {
    // Documented fallback, reported via `source`.
  }
  return { defineTool: localDefineTool, source: 'local-shim' };
}

// ---- trimmed descriptions, applied in place ---------------------------------------------------
// PARAMETERS keeps owning keys, types, enums and ranges; only the prose is replaced with the
// contract-only version from lib/descriptions.js (which records why, and what the cut cost).
for (const [key, text] of Object.entries(PARAM_DESCRIPTIONS)) {
  const field = /** @type {any} */ (PARAMETERS)[key];
  if (field) field.description = text;
}
