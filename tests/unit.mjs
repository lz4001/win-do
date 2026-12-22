// win-do 纯函数与策略表单测：node tests/unit.mjs
import assert from 'node:assert/strict';
import { snapshotLines, extractSnapshotMeta, linesDiff, normalizeHwnd, filterWindowRows, buildDragParams, findHelperFailureInLog } from '../lib/pure.mjs';
import { classifyAction, readonlyAllowed } from '../lib/policy.mjs';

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

console.log(`UNIT OK (${passed} tests)`);