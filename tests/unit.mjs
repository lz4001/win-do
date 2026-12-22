// win-do 纯函数与策略表单测：node tests/unit.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  snapshotLines, extractSnapshotMeta, linesDiff, normalizeHwnd, filterWindowRows, findHelperFailureInLog,
  buildGetStateParams, buildClickParams, buildMoveParams, buildDragParams, buildTypeTextParams, buildPasteParams,
  buildPressKeyParams, buildSendKeyEventParams, buildInvokeParams, buildSetValueParams, buildScreenshotParams,
} from '../lib/pure.mjs';
import { classifyAction, readonlyAllowed } from '../lib/policy.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CUA_DLL = path.join(HERE, '..', 'dsh', 'cua-windows', 'CuaProtocol.dll');

function extractHelperSchema() {
  const s = fs.readFileSync(CUA_DLL).toString('latin1');
  const start = s.indexOf('{\n  "$schema"');
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  return JSON.parse(Buffer.from(s.slice(start, end), 'latin1').toString('utf8'));
}

function checkSchemaType(v, spec) {
  if (!spec || spec.$ref) return;
  if (spec.const !== undefined) assert.equal(v, spec.const, `const ${spec.const}`);
  if (spec.enum) assert.ok(spec.enum.includes(v), `enum ${spec.enum.join('|')} got ${JSON.stringify(v)}`);
  const types = Array.isArray(spec.type) ? spec.type : (spec.type ? [spec.type] : []);
  if (types.length) {
    const ok = types.some(t => (
      t === 'string' ? typeof v === 'string' :
      t === 'boolean' ? typeof v === 'boolean' :
      t === 'integer' ? Number.isInteger(v) :
      t === 'number' ? typeof v === 'number' && Number.isFinite(v) :
      t === 'array' ? Array.isArray(v) :
      t === 'object' ? (v !== null && typeof v === 'object' && !Array.isArray(v)) :
      true
    ));
    assert.ok(ok, `type ${types.join('|')} got ${JSON.stringify(v)}`);
  }
  if (typeof v === 'number') {
    if (spec.minimum !== undefined) assert.ok(v >= spec.minimum, `minimum ${spec.minimum} got ${v}`);
    if (spec.maximum !== undefined) assert.ok(v <= spec.maximum, `maximum ${spec.maximum} got ${v}`);
  }
  if (typeof v === 'string' && spec.minLength !== undefined) assert.ok(v.length >= spec.minLength, `minLength ${spec.minLength}`);
  if (Array.isArray(v) && spec.items) for (const item of v) checkSchemaType(item, spec.items);
}

function validateHelperParams(schema, method, params) {
  const entry = schema.oneOf.find(m => m.properties.method.const === method);
  assert.ok(entry, `schema has method ${method}`);
  const spec = entry.properties.params;
  const variants = spec.oneOf || spec.anyOf || [spec];
  const errs = [];
  for (const v of variants) {
    try {
      assert.ok(params && typeof params === 'object' && !Array.isArray(params), 'params must be object');
      for (const req of v.required || []) assert.ok(Object.prototype.hasOwnProperty.call(params, req), `missing required ${req}`);
      if (v.additionalProperties === false) {
        for (const k of Object.keys(params)) assert.ok(v.properties && v.properties[k], `unexpected field ${k}`);
      }
      for (const [k, val] of Object.entries(params)) {
        if (v.properties && v.properties[k]) checkSchemaType(val, v.properties[k]);
      }
      return v;
    } catch (e) { errs.push(e.message); }
  }
  assert.fail(`${method} params violate helper schema: ${errs.join(' / ')}`);
}

let passed = 0;
function t(name, fn) {
  try { fn(); passed++; console.log('PASS:', name); }
  catch (e) { console.error('FAIL:', name, '-', e.message); process.exitCode = 1; }
}

t('snapshotLines filters blank lines', () => {
  assert.deepEqual(snapshotLines('\n- [1] Button "OK"\n  \r\n- [2] Edit "x"\n'), ['- [1] Button "OK"', '- [2] Edit "x"']);
  assert.deepEqual(snapshotLines(null), []);
});

t('extractSnapshotMeta parses indent/id/type/name/automationId', () => {
  const m = extractSnapshotMeta('    - [42/Button] Button "Save \\"now\\"" automationId="btnSave"');
  assert.equal(m.indent, 4);
  assert.equal(m.rawId, '42/Button');
  assert.equal(m.controlType, 'Button');
  assert.equal(m.name, 'Save "now"');
  assert.equal(m.automationId, 'btnSave');
  const plain = extractSnapshotMeta('- [7] Edit');
  assert.equal(plain.rawId, '7');
  assert.equal(plain.name, '');
});

t('linesDiff reports added/removed/changed', () => {
  const d = linesDiff(
    ['- [1] Button "A"', '- [2] Button "B"', '- [3] Text "old"'],
    ['- [1] Button "A"', '- [3] Text "new"', '- [4] Button "C"'],
  );
  assert.deepEqual(d.added, ['- [4] Button "C"']);
  assert.deepEqual(d.removed, ['- [2] Button "B"']);
  assert.deepEqual(d.changed, [{ before: '- [3] Text "old"', after: '- [3] Text "new"' }]);
});

t('normalizeHwnd handles decimal/hex/number/empty', () => {
  assert.equal(normalizeHwnd('0x1A2B'), '6699');
  assert.equal(normalizeHwnd(' 12345 '), '12345');
  assert.equal(normalizeHwnd(6163056), '6163056');
  assert.equal(normalizeHwnd(''), '');
  assert.equal(normalizeHwnd(null), '');
});

t('filterWindowRows picks real browser windows and drops pwa/webview', () => {
  const rows = [
    { hwnd: '1', app: 'msedge', exe: 'msedge.exe', kind: 'browser', title: 'X - 搜索', isOnScreen: true, foreground: false },
    { hwnd: '2', app: 'msedge', exe: 'msedge.exe', kind: 'pwa', title: 'DeepSeek', isOnScreen: true },
    { hwnd: '3', app: 'msedgewebview2', exe: 'msedgewebview2.exe', kind: 'webview', title: 'Feishu', isOnScreen: true },
    { hwnd: '4', app: 'msedge', exe: 'msedge.exe', kind: 'browser', title: '隐藏', isOnScreen: false },
    { hwnd: '5', app: 'chrome', exe: 'chrome.exe', kind: 'browser', title: 'other', isOnScreen: true },
  ];
  assert.deepEqual(filterWindowRows(rows, { app: 'msedge' }).map(r => r.hwnd), ['1', '4']);
  assert.deepEqual(filterWindowRows(rows, { app: 'msedge', kind: 'browser', title: 'x -' }).map(r => r.hwnd), ['1']);
  assert.deepEqual(filterWindowRows(rows, { app: 'msedge', includeFakeBrowser: true }).map(r => r.hwnd), ['1', '2', '3', '4']);
  assert.deepEqual(filterWindowRows(rows, { app: 'msedge', kind: 'browser' }).map(r => r.hwnd), ['1', '4']);
  assert.deepEqual(filterWindowRows(rows, { kind: 'browser', visibleOnly: true, title: '搜索' }).map(r => r.hwnd), ['1']);
  assert.deepEqual(filterWindowRows(rows, { app: 'nope' }), []);
  assert.deepEqual(filterWindowRows(null, { app: 'msedge' }), []);
});

t('classifyAction keeps level/door contract', () => {
  assert.deepEqual(classifyAction('windows', {}), { level: 4, door: 'silent' });
  assert.deepEqual(classifyAction('clipboard', { op: 'write' }), { level: 4, door: 'silent' });
  assert.deepEqual(classifyAction('window', { op: 'get' }), { level: 4, door: 'silent' });
  assert.deepEqual(classifyAction('window', { op: 'min' }), { level: 3, door: 'background' });
  assert.deepEqual(classifyAction('activate', {}), { level: 2, door: 'foreground-flash' });
  assert.deepEqual(classifyAction('show', {}), { level: 2, door: 'foreground-flash' });
  assert.deepEqual(classifyAction('click', {}), { level: 3, door: 'background' });
  assert.deepEqual(classifyAction('mouse', {}), { level: 1, door: 'takeover' });
  assert.deepEqual(classifyAction('click', { useSystemInput: true }), { level: 1, door: 'takeover' });
  assert.deepEqual(classifyAction('click', { takeover: true }), { level: 1, door: 'takeover' });
});

t('readonlyAllowed allows reads and blocks writes (clipboard write blocked)', () => {
  assert.equal(readonlyAllowed('windows', {}), true);
  assert.equal(readonlyAllowed('snapshot', {}), true);
  assert.equal(readonlyAllowed('window', { op: 'get' }), true);
  assert.equal(readonlyAllowed('window', { op: 'min' }), false);
  assert.equal(readonlyAllowed('clipboard', { op: 'read' }), true);
  assert.equal(readonlyAllowed('clipboard', {}), true);
  assert.equal(readonlyAllowed('clipboard', { op: 'write' }), false);
  assert.equal(readonlyAllowed('click', {}), false);
  assert.equal(readonlyAllowed('type', {}), false);
  assert.equal(readonlyAllowed('activate', {}), false);
  assert.equal(readonlyAllowed('mouse', {}), false);
  assert.equal(readonlyAllowed('sequence', {}), true);
});

t('buildDragParams matches helper schema (durationMs+steps required, no extra fields)', () => {
  const row = { appHandle: 'app1', windowId: 'w1', bounds: { width: 1000, height: 500 } };
  const p = buildDragParams(row, { fromX: 84, fromY: 480, toX: 420, toY: 290, takeover: true, durationMs: 900, extra: 'x' });
  assert.deepEqual(Object.keys(p).sort(), ['appHandle', 'durationMs', 'fromX', 'fromY', 'steps', 'toX', 'toY', 'useSystemInput', 'windowId'].sort());
  assert.equal(p.durationMs, 900);
  assert.equal(p.steps, 24);
  assert.equal(p.useSystemInput, true);
  assert.equal(p.takeover, undefined);
  assert.equal(p.fromX, 84);
  const d = buildDragParams(row, { fromX: 100, fromY: 200, toX: 300, toY: 400 });
  assert.equal(d.durationMs, 360);
  assert.equal(d.steps, 24);
  assert.equal(d.useSystemInput, undefined);
  const r = buildDragParams(row, { relative: true, fromX: 100, fromY: 500, toX: 900, toY: 100, durationMs: 99999, steps: 999 });
  assert.equal(r.fromX, 100); assert.equal(r.fromY, 250); assert.equal(r.toX, 900); assert.equal(r.toY, 50);
  assert.equal(r.durationMs, 5000); assert.equal(r.steps, 240);
});

t('findHelperFailureInLog extracts the last failure headline', () => {
  const log = [
    '[2026-12-22T04:07:05.1+00:00] FirstChanceException PID=7912 Thread=12',
    'DeepSeek.Cua.Protocol.NativeFailure: The request does not match the CUA operation schema',
    '   在 DeepSeek.Cua.Protocol.NativeRequest.Parse(JsonElement value)',
    '[2026-12-22T04:07:07.6+00:00] FirstChanceException PID=7912 Thread=12',
    'DeepSeek.Cua.Protocol.NativeFailure: Another real failure',
    '   在 Foo.Bar()',
  ].join('\n');
  assert.equal(findHelperFailureInLog(log), 'DeepSeek.Cua.Protocol.NativeFailure: Another real failure');
  assert.equal(findHelperFailureInLog(''), '');
});

t('click/move relative coords and strict helper fields (no relative/takeover leak)', () => {
  const row = { appHandle: 'app1', windowId: 'w1', bounds: { width: 1000, height: 500 } };
  const c = buildClickParams(row, { relative: true, x: 500, y: 500, mouseButton: 'LEFT', modifiers: 'CTRL', clickCount: 2, holdMs: 80, takeover: true, junk: 1 });
  assert.equal(c.x, 500); assert.equal(c.y, 250);
  assert.equal(c.mouseButton, 'left');
  assert.deepEqual(c.modifiers, ['ctrl']);
  assert.equal(c.useSystemInput, true);
  assert.equal(c.relative, undefined); assert.equal(c.takeover, undefined); assert.equal(c.junk, undefined);
  assert.throws(() => buildClickParams(row, { x: -1, y: 2 }), /非负/);
  assert.throws(() => buildClickParams(row, { x: 1, y: 2, clickCount: 3 }), /1 或 2/);
  assert.throws(() => buildClickParams(row, { x: 1, y: 2, modifiers: ['bogus'] }), /modifier/);
  const ce = buildClickParams(row, { elementId: 'e1', snapId: 's1', x: 1, y: 2, takeover: true });
  assert.equal(ce.snapshotId, 's1'); assert.equal(ce.elementId, 'e1'); assert.equal(ce.x, undefined);
  assert.equal(ce.useSystemInput, true);
  const m = buildMoveParams(row, { relative: true, x: 250, y: 1000, useSystemInput: true, extra: true });
  assert.equal(m.x, 250); assert.equal(m.y, 500); assert.equal(m.useSystemInput, true); assert.equal(m.extra, undefined);
  const me = buildMoveParams(row, { elementId: 'e2', snapshotId: 's2' });
  assert.equal(me.elementId, 'e2'); assert.equal(me.snapshotId, 's2');
  const d = buildDragParams(row, { fromX: 10, fromY: 20, toX: 30, toY: 40, mouseButton: 'RIGHT', modifiers: ['SHIFT'] });
  assert.equal(d.mouseButton, 'right'); assert.deepEqual(d.modifiers, ['shift']);
  assert.throws(() => buildDragParams(row, { fromX: 'x', fromY: 1, toX: 2, toY: 3 }), /数字/);
});

t('paste/keys/invoke/setValue/snapshot builders match helper schema contract', () => {
  const row = { appHandle: 'app1', windowId: 'w1', bounds: { width: 800, height: 600 } };
  const p = buildPasteParams(row, { text: 'hello', format: 'HTML', extra: 'drop' });
  assert.equal(p.format, 'html');
  assert.ok(p.maxClipboardBytes >= 1024 && p.pasteReadTimeoutMs >= 1 && p.maxElements >= 1 && p.maxDepth >= 1);
  assert.equal(p.extra, undefined);
  assert.throws(() => buildPasteParams(row, { text: 'x', format: 'rtf' }), /text\|html/);
  const k = buildPressKeyParams(row, { key: 'A', modifiers: 'Ctrl', takeover: true, junk: 1 });
  assert.deepEqual(k.modifiers, ['ctrl']); assert.equal(k.useSystemInput, true); assert.equal(k.junk, undefined);
  const se = buildSendKeyEventParams(row, { key: 'Enter', direction: 'UP' });
  assert.equal(se.direction, 'up');
  assert.throws(() => buildSendKeyEventParams(row, { key: 'A', direction: 'press' }), /down\|up/);
  assert.deepEqual(buildTypeTextParams(row, { text: 'abc', takeover: true }), { appHandle: 'app1', windowId: 'w1', text: 'abc' });
  assert.deepEqual(buildInvokeParams(row, { elementId: 'e1', snapId: 's1', takeover: true }), { appHandle: 'app1', windowId: 'w1', snapshotId: 's1', elementId: 'e1' });
  assert.deepEqual(buildSetValueParams(row, { elementId: 'e1', snapshotId: 's1', value: 'v', extra: 1 }), { appHandle: 'app1', windowId: 'w1', snapshotId: 's1', elementId: 'e1', value: 'v' });
  const s = buildGetStateParams(row, { maxElements: 99999, maxDepth: 0, details: true, find: 'x' });
  assert.equal(s.maxElements, 10000); assert.equal(s.maxDepth, 1); assert.equal(s.details, true); assert.equal(s.find, undefined);
  assert.deepEqual(buildScreenshotParams(row), { appHandle: 'app1', windowId: 'w1' });
});

t('all built helper payloads validate against embedded CuaProtocol schema', () => {
  if (!fs.existsSync(CUA_DLL)) { console.log('SKIP: CuaProtocol.dll not found'); return; }
  const schema = extractHelperSchema();
  const row = { appHandle: 'app1', windowId: 'w1', bounds: { width: 1000, height: 500 } };
  const cases = [
    ['getState', buildGetStateParams(row, { maxElements: 50, maxDepth: 3, includeMenus: false, details: true, showDiff: false })],
    ['getState', buildGetStateParams(row, {})],
    ['click', buildClickParams(row, { x: 10, y: 20 })],
    ['click', buildClickParams(row, { relative: true, x: 500, y: 500, takeover: true, modifiers: 'CTRL', mouseButton: 'LEFT', clickCount: 2, holdMs: 100 })],
    ['click', buildClickParams(row, { elementId: 'e1', snapshotId: 's1', useSystemInput: true })],
    ['mouseMove', buildMoveParams(row, { x: 1, y: 2 })],
    ['mouseMove', buildMoveParams(row, { relative: true, x: 100, y: 200, useSystemInput: true })],
    ['mouseMove', buildMoveParams(row, { elementId: 'e1', snapshotId: 's1' })],
    ['drag', buildDragParams(row, { fromX: 1, fromY: 2, toX: 3, toY: 4 })],
    ['drag', buildDragParams(row, { relative: true, fromX: 10, fromY: 20, toX: 900, toY: 800, durationMs: 9999, steps: 999, takeover: true, modifiers: ['ALT'], mouseButton: 'middle', snapshotId: 's1' })],
    ['typeText', buildTypeTextParams(row, { text: 'hello' })],
    ['paste', buildPasteParams(row, { text: 'hello' })],
    ['paste', buildPasteParams(row, { text: '<b>x</b>', format: 'html', maxClipboardBytes: 4096, pasteReadTimeoutMs: 1500, maxElements: 100, maxDepth: 10 })],
    ['pressKey', buildPressKeyParams(row, { key: 'A', modifiers: ['CTRL'] })],
    ['pressKey', buildPressKeyParams(row, { key: 'A', takeover: true })],
    ['sendKeyEvent', buildSendKeyEventParams(row, { key: 'A', direction: 'down', takeover: true })],
    ['invoke', buildInvokeParams(row, { elementId: 'e1', snapshotId: 's1' })],
    ['setValue', buildSetValueParams(row, { elementId: 'e1', snapshotId: 's1', value: 'v' })],
    ['screenshot', buildScreenshotParams(row)],
  ];
  for (const [method, params] of cases) validateHelperParams(schema, method, params);
});

console.log(`UNIT OK (${passed} tests)`);