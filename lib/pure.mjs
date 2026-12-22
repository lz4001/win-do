// win-do 纯函数模块（无 IO / 无全局状态），供 server.mjs 与 tests/unit.mjs 共用。

export function snapshotLines(tree) {
  return String(tree || '').split(/\r?\n/).filter(l => l.trim().length > 0);
}

export function extractSnapshotMeta(line) {
  const m = /^(\s*)-\s*\[([^\]]+)\]\s*([^\s"]+)?\s*(.*)$/.exec(line);
  const indent = m ? m[1].length : 0;
  const rawId = m ? m[2] : '';
  const controlType = m && m[3] ? m[3] : '';
  let name = '';
  const nq = /"((?:[^"\\]|\\.)*)"/.exec(line);
  if (nq) name = nq[1].replace(/\\"/g, '"');
  let automationId = '';
  const am = /automationId="((?:[^"\\]|\\.)*)"/.exec(line);
  if (am) automationId = am[1].replace(/\\"/g, '"');
  return { indent, rawId, controlType, name, automationId };
}

export function linesDiff(prevLines, curLines) {
  const keyOf = (l) => { const m = /^(\s*)-\s*\[([^\]]+)\]/.exec(l); return m ? m[2] : ''; };
  const prevBy = new Map(prevLines.map(l => [keyOf(l), l]));
  const curBy = new Map(curLines.map(l => [keyOf(l), l]));
  const added = [], removed = [], changed = [];
  for (const [k, l] of curBy) {
    if (!k) continue;
    if (!prevBy.has(k)) added.push(l.trim());
    else if (prevBy.get(k) !== l) changed.push({ before: prevBy.get(k).trim(), after: l.trim() });
  }
  for (const [k, l] of prevBy) if (k && !curBy.has(k)) removed.push(l.trim());
  return { added, removed, changed };
}

// 窗口选择器过滤（windows 列表与 openUrl 免 hwnd 选择共用）：app/title/kind/visibleOnly，
// app 命中 edge/chrome/browser/brave 时默认剔除 pwa/webview 假浏览器窗口。
export function filterWindowRows(rows, sel = {}) {
  let out = Array.isArray(rows) ? rows.slice() : [];
  if (sel.visibleOnly) out = out.filter(r => r.isOnScreen);
  const looksLikeBrowser = sel.app && /edge|chrome|browser|brave/i.test(String(sel.app));
  if (looksLikeBrowser && sel.includeFakeBrowser !== true) {
    out = out.filter(r => r.kind !== 'pwa' && r.kind !== 'webview');
  }
  if (sel.app) {
    const q = String(sel.app).toLowerCase();
    out = out.filter(r => (r.app || '').toLowerCase().includes(q) || (r.exe || '').toLowerCase().includes(q));
  }
  if (sel.title) {
    const q = String(sel.title).toLowerCase();
    out = out.filter(r => (r.title || '').toLowerCase().includes(q));
  }
  if (sel.kind) out = out.filter(r => r.kind === String(sel.kind));
  return out;
}

export function normalizeHwnd(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'number') return String(Math.trunc(v));
  const s = String(v).trim();
  if (/^0x[0-9a-f]+$/i.test(s)) return String(parseInt(s, 16));
  return s;
}

// ---- dsh-cua-windows 请求参数组装（严格对齐 CuaProtocol.dll 内嵌 NativeRequestSchema）----
// helper 的 NativeRequest.Parse 对每个 method 都做 additionalProperties=false 校验；
// 缺必填字段、多传/拼错字段都会让 helper 直接断开（旧版 drag/paste/relative 都是这么坏的）。
// 所有发给 helper 的 params 必须经由这里按 method 白名单组装，不允许透传原始 args。
const ALLOWED_MOUSE_BUTTONS = new Set(['left', 'right', 'middle']);
const ALLOWED_MODIFIERS = new Set(['command', 'control', 'ctrl', 'option', 'alt', 'shift', 'win', 'fn']);

function argError(message) {
  const e = new Error(message);
  e.code = 'invalid_argument';
  return e;
}

function finiteNumber(v, label) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw argError(`${label} 必须是数字`);
  return v;
}

function clampInt(v, min, max, def, label) {
  if (v === undefined || v === null || v === '') return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw argError(`${label} 必须是整数`);
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeMouseButton(v) {
  if (v === undefined || v === null || v === '') return undefined;
  const s = String(v).trim().toLowerCase();
  if (!ALLOWED_MOUSE_BUTTONS.has(s)) throw argError('mouseButton 必须是 left|right|middle');
  return s;
}

// click/drag 的 modifiers 枚举只接受小写规范名；pressKey 允许任意字符串但必须是数组。
export function normalizeModifiers(mods, { enumOnly = false } = {}) {
  if (mods === undefined || mods === null) return undefined;
  const arr = Array.isArray(mods) ? mods : [mods];
  const out = [];
  for (const raw of arr) {
    if (typeof raw !== 'string') throw argError('modifiers 必须是字符串数组');
    let m = raw.trim().toLowerCase();
    if (!m) continue;
    if (m === 'cmd') m = 'command';
    else if (m === 'meta' || m === 'super' || m === 'windows') m = 'win';
    if (enumOnly && !ALLOWED_MODIFIERS.has(m)) throw argError(`不支持的 modifier: ${raw}`);
    out.push(m);
  }
  return out.length ? out : undefined;
}

function mapWindowCoord(row, a, key, axis) {
  const raw = finiteNumber(a[key], key);
  if (a.relative === true && !a.space) {
    const rb = (row && row.bounds) || { width: 0, height: 0 };
    return Math.round((Number(rb[axis]) || 0) * raw / 1000);
  }
  return Math.round(raw);
}

function nonNegativeCoord(row, a, key, axis) {
  const v = mapWindowCoord(row, a, key, axis);
  if (v < 0) throw argError(`${key} 坐标必须是非负的窗口物理像素`);
  return v;
}

function booleanOption(args, key) {
  if (args[key] === undefined) return undefined;
  if (typeof args[key] !== 'boolean') throw argError(`${key} 必须是布尔值`);
  return args[key];
}

function snapshotIdOf(a) {
  return a.snapshotId || a.snapId || '';
}

export function buildGetStateParams(row, args = {}) {
  const p = {
    appHandle: row.appHandle,
    windowId: row.windowId,
    maxElements: clampInt(args.maxElements, 1, 10000, 2000, 'maxElements'),
    maxDepth: clampInt(args.maxDepth, 1, 100, 25, 'maxDepth'),
  };
  for (const k of ['includeMenus', 'details', 'showDiff']) {
    const b = booleanOption(args, k);
    if (b !== undefined) p[k] = b;
  }
  return p;
}

// click schema 有两种互斥形态：elementId+snapshotId，或 x+y+windowId。
export function buildClickParams(row, a = {}) {
  const p = { appHandle: row.appHandle, windowId: row.windowId };
  const sid = snapshotIdOf(a);
  if (a.elementId) {
    if (!sid) throw argError('elementId 需要同时提供 snapshotId');
    p.snapshotId = String(sid);
    p.elementId = String(a.elementId);
  } else {
    p.x = nonNegativeCoord(row, a, 'x', 'width');
    p.y = nonNegativeCoord(row, a, 'y', 'height');
    if (sid) p.snapshotId = String(sid);
  }
  const mb = normalizeMouseButton(a.mouseButton);
  if (mb) p.mouseButton = mb;
  const mods = normalizeModifiers(a.modifiers, { enumOnly: true });
  if (mods) p.modifiers = mods;
  if (a.clickCount !== undefined) {
    const n = Number(a.clickCount);
    if (!Number.isInteger(n) || (n !== 1 && n !== 2)) throw argError('clickCount 只能是 1 或 2');
    p.clickCount = n;
  }
  if (a.holdMs !== undefined) {
    const n = Number(a.holdMs);
    if (!Number.isFinite(n) || n < 0) throw argError('holdMs 必须是非负整数');
    p.holdMs = Math.round(n);
  }
  if (a.useSystemInput === true || a.takeover === true) p.useSystemInput = true;
  return p;
}

export function buildMoveParams(row, a = {}) {
  const p = { appHandle: row.appHandle, windowId: row.windowId };
  const sid = snapshotIdOf(a);
  if (a.elementId) {
    if (!sid) throw argError('elementId 需要同时提供 snapshotId');
    p.snapshotId = String(sid);
    p.elementId = String(a.elementId);
  } else {
    p.x = nonNegativeCoord(row, a, 'x', 'width');
    p.y = nonNegativeCoord(row, a, 'y', 'height');
    if (sid) p.snapshotId = String(sid);
  }
  if (a.useSystemInput === true || a.takeover === true) p.useSystemInput = true;
  return p;
}

// drag schema：required = appHandle, windowId, fromX, fromY, toX, toY, durationMs, steps；
// optional = mouseButton, modifiers, snapshotId, useSystemInput；additionalProperties=false。
export function buildDragParams(row, a = {}) {
  const fromX = nonNegativeCoord(row, a, 'fromX', 'width');
  const fromY = nonNegativeCoord(row, a, 'fromY', 'height');
  const toX = nonNegativeCoord(row, a, 'toX', 'width');
  const toY = nonNegativeCoord(row, a, 'toY', 'height');
  const durRaw = a.durationMs === undefined || a.durationMs === null ? 360 : Number(a.durationMs);
  const stepsRaw = a.steps === undefined || a.steps === null ? 24 : Number(a.steps);
  if (!Number.isFinite(durRaw)) throw argError('durationMs 必须是整数');
  if (!Number.isFinite(stepsRaw)) throw argError('steps 必须是整数');
  const params = {
    appHandle: row.appHandle,
    windowId: row.windowId,
    fromX, fromY, toX, toY,
    durationMs: Math.max(1, Math.min(5000, Math.round(durRaw))),
    steps: Math.max(1, Math.min(240, Math.round(stepsRaw))),
  };
  const mb = normalizeMouseButton(a.mouseButton);
  if (mb) params.mouseButton = mb;
  const mods = normalizeModifiers(a.modifiers, { enumOnly: true });
  if (mods) params.modifiers = mods;
  if (typeof a.snapshotId === 'string' && a.snapshotId) params.snapshotId = a.snapshotId;
  if (a.useSystemInput === true || a.takeover === true) params.useSystemInput = true;
  return params;
}

export function buildTypeTextParams(row, a = {}) {
  if (typeof a.text !== 'string') throw argError('typeText 需要 text');
  return { appHandle: row.appHandle, windowId: row.windowId, text: a.text };
}

// paste schema 除 appHandle/text 外还把 4 个字段列为 required（旧版没发，每次都被 schema 拒绝）。
export function buildPasteParams(row, a = {}) {
  if (typeof a.text !== 'string') throw argError('paste 需要 text');
  const p = {
    appHandle: row.appHandle,
    windowId: row.windowId,
    text: a.text,
    maxClipboardBytes: clampInt(a.maxClipboardBytes, 1024, 9007199254740991, 1048576, 'maxClipboardBytes'),
    pasteReadTimeoutMs: clampInt(a.pasteReadTimeoutMs, 1, 2147483647, 3000, 'pasteReadTimeoutMs'),
    maxElements: clampInt(a.maxElements, 1, 10000, 2000, 'maxElements'),
    maxDepth: clampInt(a.maxDepth, 1, 100, 25, 'maxDepth'),
  };
  if (a.format !== undefined && a.format !== null && a.format !== '') {
    const f = String(a.format).trim().toLowerCase();
    if (f !== 'text' && f !== 'html') throw argError('paste format 必须是 text|html');
    p.format = f;
  }
  return p;
}

export function buildPressKeyParams(row, a = {}) {
  const key = a.key === undefined || a.key === null ? '' : String(a.key);
  if (!key) throw argError('key 不能为空');
  const p = { appHandle: row.appHandle, windowId: row.windowId, key };
  const mods = normalizeModifiers(a.modifiers);
  if (mods) p.modifiers = mods;
  if (a.useSystemInput === true || a.takeover === true) p.useSystemInput = true;
  return p;
}

export function buildSendKeyEventParams(row, a = {}) {
  const key = a.key === undefined || a.key === null ? '' : String(a.key);
  if (!key) throw argError('sendKeyEvent 需要 key');
  const direction = String(a.direction || '').trim().toLowerCase();
  if (direction !== 'down' && direction !== 'up') throw argError('sendKeyEvent direction 必须是 down|up');
  const p = { appHandle: row.appHandle, windowId: row.windowId, key, direction };
  if (a.useSystemInput === true || a.takeover === true) p.useSystemInput = true;
  return p;
}

export function buildInvokeParams(row, a = {}) {
  const sid = snapshotIdOf(a);
  if (!sid || !a.elementId) throw argError('invoke 需要 snapshotId + elementId');
  return {
    appHandle: row.appHandle,
    windowId: row.windowId,
    snapshotId: String(sid),
    elementId: String(a.elementId),
  };
}

export function buildSetValueParams(row, a = {}) {
  const sid = snapshotIdOf(a);
  if (!sid || !a.elementId || a.value === undefined) throw argError('setValue 需要 snapshotId + elementId + value');
  return {
    appHandle: row.appHandle,
    windowId: row.windowId,
    snapshotId: String(sid),
    elementId: String(a.elementId),
    value: a.value,
  };
}

export function buildScreenshotParams(row) {
  return { appHandle: row.appHandle, windowId: row.windowId };
}

// 从 dsh-cua-windows.log 尾部文本里挑出最后一条异常首行（例如
// "DeepSeek.Cua.Protocol.NativeFailure: The request does not match the CUA operation schema"）。
export function findHelperFailureInLog(text) {
  const lines = String(text || '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (/^[A-Za-z][A-Za-z0-9_.]*(?:Failure|Exception):\s+\S/.test(line)) return line.slice(0, 300);
  }
  return '';
}