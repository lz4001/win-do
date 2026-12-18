// Type declarations for dsh-windows-parallel-mcp (public API surface).
// Mirrors lib/index.js + lib/host-tools.js + src/schema/tools.json (v0.7.0).

export type WpmAction =
  | 'windows' | 'monitors' | 'click' | 'type' | 'focus' | 'status'
  | 'snapshot' | 'screenshot' | 'preview'
  // 0.26.0: two READS that answer a question the table answers expensively. `get` returns one
  // property of one element (~30 chars) instead of a 3.2k-character frame; `wait` polls a condition
  // instead of a caller sleeping a guessed interval or retrying the action that preceded it. Both are
  // L4: neither touches a door, takes focus, or sends input.
  | 'get' | 'wait'
  // 0.7.0: three desktop actions. They are gated by SETTINGS, not by the target's doors -- which is why
  // they take no channel, cost no tier of their own, and produce no proof window.
  | 'launch' | 'clipboard' | 'window'
  // 0.25.0: the six level-admitted primitives. Each one exists at ONE level of the disturbance ladder
  // and is refused rather than downgraded when that level is not permitted: `scroll`/`hover` are L4
  // (message door, no cursor), `key`/`drag`/`mouse` are L1 (synthetic input), and `sequence` is a batch
  // judged by its loudest step.
  | 'scroll' | 'hover' | 'key' | 'drag' | 'mouse' | 'sequence'
  // 0.33.0: the person's lease. `hold` takes the desktop for a human, `release` hands it back, and
  // `status` reads it. It is the one action whose SUBJECT is ownership rather than a target window.
  | 'handoff';

/** clipboard's `op`. */
export type WpmClipboardOp = 'read' | 'write';
/** window's `op`. There is no 'all windows' value, and that is the contract, not an omission. */
export type WpmWindowOp = 'minimize' | 'restore' | 'move' | 'resize' | 'topmost';

/** The single authorization ceiling in settings; lib/policy.js holds the ladder it is read against. */
export type WpmPolicy = 'readonly' | 'quiet' | 'balanced' | 'full';

/**
 * WHO REPORTED THE SUCCESS. The first three name a messenger, not a degree of confidence (see the
 * `effect` block in lib/index.js). `readback-verified` is the fourth and the only one that is about the
 * application rather than about the call: the value was read back after the settle window and equals
 * what the control's own measurements predicted. A masked field never reaches it (readback=unavailable)
 * and a reformatted value never reaches it (readbackMismatch=true) -- the engine does not upgrade on
 * "the call came back".
 */
export type WpmEffect =
  | 'unverified' | 'reported-by-send' | 'reported-by-pattern' | 'readback-verified';

/** Where the caret sits before the message door types. `idle` touches nothing. */
export type WpmCaretPosition = 'idle' | 'start' | 'end';

export type RefusalCode =
  | 'no_hwnd' | 'paused' | 'elevated_target' | 'unreachable'
  | 'uia_tree_empty' | 'uia_probe_failed' | 'terminal_no_door' | 'needs_facts'
  | 'takeover_unavailable' | 'keyinject_unavailable' | 'action_failed'
  | 'restore_failed' | 'takeover_aborted'
  // 0.25.0: the merged `stale_ref` split into its two halves -- a snapshot generation and a screenshot
  // the retention policy dropped are different objects with different next steps, and one code made the
  // caller guess which. `stale_ref` itself is RETIRED: it is still declared in tools.json so an older
  // prompt can find where it went, but nothing emits it.
  | 'stale_snapshot' | 'stale_screenshot'
  // 0.25.0 runtime codes: a target that moved under the caller, a point covered by another window
  // (L1 only -- the message and UIA routes never hit-test a pixel), a hover with nothing under it, and a
  // window that was measured and then destroyed.
  | 'window_changed' | 'window_obscured' | 'hover_unavailable' | 'window_unavailable'
  // 0.25.0 HOST codes: the subagent fence, the one-time system-input approval (granted/denied/unavailable),
  // the mouse-injection switch and the per-application allowlist. All five are decided before any worker
  // request, so a caller that sees one has had nothing done to the desktop.
  | 'subagent_denied' | 'approval_denied' | 'approval_unavailable'
  | 'mouse_inject_unavailable' | 'app_consent_denied'
  // 0.7.0. What separates these three from the fourteen above is the NEXT STEP: each names a SETTING,
  // so retrying the same call is the wrong response and changing the setting is the right one.
  | 'app_launch_denied' | 'policy_denied' | 'user_active'
  // 0.9.0. The caller sent a value outside the declared bounds (or a fraction where an integer was
  // declared); the pre-0.9.0 behavior was a silent clamp/round, which is what this code replaces.
  | 'invalid_argument'
  // 0.11.0. The worker died as many times as the restart budget allows, so the HOST stopped
  // restarting it. Emitted from lib/engine.js, never from the engine — the engine is the thing
  // that is gone. The next step is reading the log, not retrying.
  | 'worker_wedged'
  // 0.12.0. The serial worker was busy with an in-flight action and this request waited past
  // queueTimeoutMs, so it was never sent -- the request FIFO refuses instead of letting a queued
  // deadline kill the worker (the G4 shape). Unlike worker_wedged, the engine is healthy: the
  // next step is retrying, or reading action=status (workerBusy/queueDepth) first.
  | 'engine_busy';

export type KeyInputMode = 'none' | 'inject';

/** Coordinate space of a click's x/y. `image` means image pixels from a `screenshot`. */
export type WpmPointSpace = 'screen' | 'image';

/** Frame source of a captured screenRect. `dwm` is the DWM extended frame; `win32` is the fallback. */
export type WpmFrameSource = 'dwm' | 'win32';

/**
 * WHICH CAPTURE PATH produced a screenshot. `bitblt` is the cheap GDI path (measured 16-21ms against
 * 22-33ms for the other); `gdiplus` is `Graphics.CopyFromScreen`, either the explicit choice or the
 * fallback after BitBlt was refused. The two are measured equivalent on a still scene, but they are not
 * the same call and the field is never omitted -- a path that changed silently is the failure mode this
 * repo has already been caught by once with `frame`.
 */
export type WpmCaptureBackend = 'bitblt' | 'gdiplus';

export interface WpmWindow {
  hwnd: string; title: string; class: string; pid: number;
  rect: { left: number; top: number; right: number; bottom: number };
}

/** One numbered element in a `snapshot` frame. */
export interface WpmSnapshotElement {
  label: number;
  controlType: string;
  name: string;
  automationId: string;
  rect: { left: number; top: number; right: number; bottom: number };
  patterns: string[];
}

/** One delivered screenshot, with the mapping that makes its pixels addressable. */
export interface WpmShot {
  file: string;
  shotId: string;
  screenRect: { left: number; top: number; right: number; bottom: number };
  imageSize: { width: number; height: number };
  /** image pixels per screen pixel; 1 when identity. screen = rect + round(image / scale). */
  scale: number;
  identity: boolean;
  frame: WpmFrameSource;
  captureBackend?: WpmCaptureBackend;
  dpiAware: boolean;
  /**
   * 0.32.0: whether this plugin's OWN top layers (the AI marker, the takeover HUD) were kept out of
   * these pixels. Three states, because "we did not try" is not "it is visible":
   * `wda-exclude` (every overlapping own surface is excluded), `unsupported-build` (the OS cannot do
   * it, so they ARE in the picture), `none` (nothing of ours overlapped this rectangle).
   * Third-party windows are never excluded -- an occluding window still appears.
   */
  overlayExclusion?: WpmOverlayExclusion;
  /** The own surfaces that overlapped this capture, with the affinity the OS reported for each. */
  surfaces?: WpmSurfaceOverlap[];
}

/** 0.32.0: what happened to this plugin's own layers in one capture. */
export type WpmOverlayExclusion = 'wda-exclude' | 'unsupported-build' | 'none';

/** One of this plugin's own top layers, as measured at capture time. */
export interface WpmSurfaceOverlap {
  surface: 'overlay' | 'hud';
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** The affinity READ BACK from the window: 17 excluded, 0 in the capture, -1 never attempted. */
  affinity: number;
}

export interface WpmArgs {
  action: WpmAction;
  hwnd?: string;
  x?: number;
  y?: number;
  text?: string;
  elementName?: string;
  replace?: boolean;
  caretPosition?: WpmCaretPosition;
  settleMs?: number;
  takeover?: boolean;
  takeoverMaxMs?: number;
  keyInput?: KeyInputMode;
  /** screenshot only (0.32.0): crop [x, y, width, height] in SCREEN pixels before the image is written. */
  region?: number[];
  /** screenshot only (0.32.0): cap the LONGEST edge of the saved image (0 = off). */
  maxEdge?: number;
  // ---- 0.5.0: snapshot / screenshot / preview / label addressing ----
  space?: WpmPointSpace;
  shotId?: string;
  label?: number;
  snapId?: string;
  maxElements?: number;
  interactableOnly?: boolean;
  sinceSnapId?: string;
  /** handoff+hold only (0.33.0): lease length in ms, clamped by the engine to 1000-3600000. */
  ttlMs?: number;
  /** snapshot only: re-walk from the element behind this label (0 = the window). */
  root?: number;
  /** snapshot only: stop this many levels below `root` (0 = no bound). */
  depth?: number;
  /** snapshot only: keep only elements whose Name, AutomationId or ControlType contains this (case-insensitive). */
  find?: string;
  /** get only (default value): which property to read. Closed set; an unknown name is invalid_argument. */
  property?: 'value' | 'bounds' | 'name' | 'enabled' | 'patterns' | 'automationId' | 'offscreen' | 'controlType';
  /** wait only (default element): what to wait for. */
  condition?: 'element' | 'window' | 'idle';
  /** wait+element only (default exists): wait until it exists, or until it is enabled. */
  state?: 'exists' | 'enabled';
  /** wait+window only: case-insensitive substring the window title must contain. */
  titleContains?: string;
  /** wait+idle only: how long the owner must have been away. Unknown input age never counts as idle. */
  idleMs?: number;
  /** wait only (default 3000, 0-30000): give up after this long and answer detail=timeout. */
  timeoutMs?: number;
  intent?: string;
  fullScreen?: boolean;
  maxWidth?: number;
  /** screenshot only (default false): outline the captured rectangle for ~400ms. Opt-in, and excluded from the capture it outlines. */
  markRegion?: boolean;
  // ---- 0.7.0: launch / clipboard / window ----
  target?: string;
  args?: string;
  waitMs?: number;
  op?: WpmClipboardOp | WpmWindowOp;
  /** clipboard only: which format to read or write. */
  format?: 'text' | 'image';
  width?: number;
  height?: number;
  /** The caller's explicit override of the idle check; recorded in the audit log as `forced`. */
  forceUserActive?: boolean;
  // ---- 0.25.0: the level-admitted primitives ----
  /** key only: a VK name (enter, tab, escape, arrows, f1-f12, letters, digits) or a single character. */
  key?: string;
  /** key only: modifier names applied around the key (ctrl, alt, shift, win). */
  modifiers?: string[];
  /** key/mouse only: 'press' (default) sends down+up; 'down'/'up' hold one half for drag sequences. */
  direction?: 'press' | 'down' | 'up';
  /** drag/mouse only: which button the press uses. Defaults to 'left'. */
  mouseButton?: 'left' | 'right' | 'middle';
  /** scroll: horizontal wheel delta in notches x120. drag: the drag distance along x. */
  deltaX?: number;
  /** scroll: vertical wheel delta in notches x120 (-120 = one notch down). drag: distance along y. */
  deltaY?: number;
  /** sequence only: the batch. Each step is an action object; nesting is refused, and it is capped at 50. */
  steps?: Record<string, any>[];
  /** L1 only: an explicit confirmation bit recorded in the audit line (not a permission). */
  confirm?: boolean;
}

export interface WpmResult {
  text?: string;
  refusal?: RefusalCode;
  channel?: string;
  tier?: string;
  effect?: WpmEffect;
  proof?: 'pass' | 'fail' | 'inconclusive';
  focusTaken?: boolean;
  takeover?: 'on' | 'off';
  cursorMoved?: boolean;
  cursorRestored?: boolean;
  takeoverMs?: number;
  abortChord?: string;
  keysInjected?: boolean;
  injectedChars?: number;
  // ---- snapshot ----
  snapId?: string;
  elements?: WpmSnapshotElement[];
  count?: number;
  truncated?: boolean;
  frameCheck?: 'pass' | 'fail';
  intent?: string;
  // ---- screenshot ----
  shotId?: string;
  file?: string;
  screenRect?: { left: number; top: number; right: number; bottom: number };
  imageSize?: { width: number; height: number };
  scale?: number;
  identity?: boolean;
  frame?: WpmFrameSource;
  captureBackend?: WpmCaptureBackend;
  captureNote?: string;
  dpiAware?: boolean;
  /** 0.32.0: the capture-exclusion verdict for this picture (see WpmShot.overlayExclusion). */
  overlayExclusion?: WpmOverlayExclusion;
  /** 0.32.0: the own surfaces measured over this rectangle, with their readback affinities. */
  surfaces?: WpmSurfaceOverlap[];
  /** 0.32.0 (status): whether the takeover HUD is out of the capture, derived from hudAffinity. */
  hudExcluded?: boolean;
  /** 0.32.0 (status): raw affinity readback for the HUD: 17 excluded, 0 in the capture, -1 not attempted. */
  hudAffinity?: number;
  /** 0.32.0 (status): raw affinity readback for the AI marker, same encoding. */
  overlayAffinity?: number;
  // 0.19.0: set on a successful screenshot only when the host exposes an `attachments` store and its
  // saveImage accepted the bytes. It is the durable ImageAttachmentRef the host's output.render turns
  // into an image block; absent on older hosts, non-screenshots, and any reject/read failure.
  imageRef?: { attachmentId: string; mediaType: string; bytes: number; width: number; height: number; name?: string };
  // ---- preview ----
  preview?: { x: number; y: number; name: string; controlType: string; automationId: string };
  // ---- 0.33.0 ownership face (present on every result that reached the engine) ----
  /** Who held the desktop when the call ran: 'human' means the person's lease was active. */
  owner?: 'none' | 'agent' | 'human';
  /** When a person last held the lease (epoch ms, 0 = never since the state file was created). */
  lastHumanAt?: number;
  /** When the agent last held it. */
  lastAgentAt?: number;
  /** Set only when THIS read expired a human lease (the transition is reported, never silent). */
  handoffAutoReleased?: boolean;
  /** The full lease a handoff call acted on. */
  lease?: { owner: string; since: number; expiresAt: number; remainingMs: number; lastHumanAt: number; lastAgentAt: number; handoffActive: boolean; autoReleased?: boolean };
  // ---- 0.7.0 desktop results ----
  pid?: number;
  processName?: string;
  waitedMs?: number;
  clipFormat?: 'text' | 'image';
  clipId?: string;
  resultChars?: number;
  [key: string]: unknown;
}

export interface WpmExec { signal?: AbortSignal; [key: string]: unknown; }

export interface WpmTool { execute(args: WpmArgs, exec?: WpmExec): Promise<WpmResult>; }

export const name: 'windows-parallel';
export const inject: readonly ['tools'];
export const Config: unknown;
export const configSource: string;
export const toolHelperSource: string;
export function apply(ctx: Record<string, unknown>, config?: Record<string, unknown>): void;

export const TOOL_NAME: 'wpm';
export const ACTIONS: readonly WpmAction[];
export const PARAMETERS: Record<string, { type: string; enum?: readonly string[]; required?: boolean; description: string }>;
export function parametersToJsonSchema(spec?: Record<string, unknown>): Record<string, unknown>;
/** The keys one node of the host's value-schema DSL accepts (see hostParameterSpec). */
export const HOST_DSL_KEYS: string[];
/**
 * Project the simplified spec onto the host's DSL vocabulary: `integer:true` becomes `type:'integer'`
 * and `minimum`/`maximum` are dropped from the REGISTERED schema only — the ranges stay enforced by
 * the execute path's `refuseOutOfRange`.
 */
export function hostParameterSpec(spec?: Record<string, unknown>): Record<string, unknown>;
export function validateArguments(schema: Record<string, unknown>, args: WpmArgs): boolean | string;
export function localDefineTool(options: Record<string, unknown>): WpmTool;
export function resolveDefineTool(): Promise<{ defineTool: (o: Record<string, unknown>) => WpmTool; source: string }>;
