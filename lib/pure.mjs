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