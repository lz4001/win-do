#!/usr/bin/env node
// Local browser workflow runner (CDP): execute a whole task in one process, no screenshot/vision loop.
// Usage: node browser-run.mjs <task.mjs> [--port 9222] [--launch] [--keep-browser] [--arg value]...
// Task module: export default async function(ctx) { ... return summaryObject; }
// ctx = { browser, sleep, args, log }
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawn, execFile, execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { pathToFileURL, fileURLToPath } from 'node:url';

const BIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const WSCALL = path.join(BIN_DIR, 'wscall.exe');
const WINENUM = path.join(BIN_DIR, 'winenum.exe');

const argv = process.argv.slice(2);
const opt = { port: 9222, launch: false, keepBrowser: true, closeBrowser: false, stopBrowser: false, highlight: true, args: {}, taskPath: '' };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--launch') opt.launch = true;
  else if (a === '--keep-browser') opt.keepBrowser = true; // default now: a persistent debug Edge is reused across tasks
  else if (a === '--close-browser') opt.closeBrowser = true; // explicit cleanup: close debug Edge after this task
  else if (a === '--stop-browser') opt.stopBrowser = true; // standalone cleanup command
  else if (a === '--no-highlight') opt.highlight = false;
  else if (a === '--port') opt.port = Number(argv[++i]) || 9222;
  else if (a === '--arg') { const k = argv[++i]; const v = argv[++i]; if (k) opt.args[k] = v; }
  else if (!a.startsWith('--') && !opt.taskPath) opt.taskPath = a;
}
const taskPath = opt.taskPath;
if (!taskPath && !opt.stopBrowser) {
  console.log(JSON.stringify({ ok: false, error: 'missing task file' }));
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const base = () => `http://127.0.0.1:${opt.port}`;
const TASK_TABS_FILE = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'win-do', 'task-tabs.json');
function readTaskTabs() {
  try { return JSON.parse(readFileSync(TASK_TABS_FILE, 'utf8')) || {}; } catch { return {}; }
}
function saveTaskTab(key, id) {
  try {
    const map = readTaskTabs();
    map[key] = id;
    mkdirSync(path.dirname(TASK_TABS_FILE), { recursive: true });
    writeFileSync(TASK_TABS_FILE, JSON.stringify(map, null, 2), 'utf8');
  } catch {}
}
function dropTaskTabsForPort(port) {
  try {
    const map = readTaskTabs();
    const prefix = `${port}:`;
    let changed = false;
    for (const k of Object.keys(map)) if (k.startsWith(prefix)) { delete map[k]; changed = true; }
    if (changed) writeFileSync(TASK_TABS_FILE, JSON.stringify(map, null, 2), 'utf8');
  } catch {}
}

async function cdpHttp(p, method = 'GET') {
  const r = await fetch(base() + p, { method });
  if (!r.ok) throw new Error(`CDP HTTP ${r.status}: ${p}`);
  return r.json();
}

async function versionInfo() {
  try { return await cdpHttp('/json/version'); } catch { return null; }
}

async function waitPort(timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await versionInfo()) return true;
    await sleep(120);
  }
  return false;
}

let launchedChild = null;
let fgBeforeLaunch = '';
function getForegroundHwnd() {
  try {
    const h = String(execFileSync(WINENUM, ['--fg'], { encoding: 'utf8', windowsHide: true, timeout: 2500 }) || '').trim();
    return /^\d+$/.test(h) && h !== '0' ? h : '';
  } catch { return ''; }
}
function restoreForeground(hwnd) {
  if (!hwnd) return;
  try { execFileSync(WINENUM, ['--restore', String(hwnd)], { encoding: 'utf8', windowsHide: true, timeout: 2500 }); } catch {}
}
async function ensureBrowser() {
  if (await versionInfo()) return; // reuse the persistent debug Edge
  if (!opt.launch) throw new Error(`CDP port ${opt.port} not available; pass --launch or start Edge with --remote-debugging-port=${opt.port}`);
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.WIN_DO_EDGE_EXE || '',
  ].filter(Boolean);
  const exe = candidates.find((p) => existsSync(p));
  if (!exe) throw new Error('msedge.exe not found');
  // Prefer the user's real debug profile (desktop shortcut "逆向网页-Edge调试模式": D:\edge-debug);
  // fall back to the legacy temp profile only when the real one is missing.
  const profile = process.env.WIN_DO_EDGE_PROFILE
    || ['D:\\edge-debug', path.join(os.tmpdir(), 'edge-debug-profile')].find((p) => existsSync(path.join(p, 'Default')))
    || path.join(os.tmpdir(), 'edge-debug-profile');
  const args = [
    `--remote-debugging-port=${opt.port}`,
    `--user-data-dir=${profile}`,
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=msEdgeFirstRunExperience',
    '--new-window',
    'about:blank',
  ];
  fgBeforeLaunch = getForegroundHwnd();
  // 默认 9222 调试实例优先按用户桌面快捷方式「逆向网页-Edge调试模式」里的真实命令行启动
  // （快捷方式写的是 --remote-debugging-port=9222 --user-data-dir="D:\edge-debug"），
  // 和用户平时手动点开的那一个完全一致（保存的登录信息、书签、扩展都在）。
  let launchExe = exe, launchArgs = args;
  const shortcut = path.join(process.env.USERPROFILE || '', 'Desktop', '逆向网页-Edge调试模式.lnk');
  if (opt.port === 9222 && existsSync(shortcut)) {
    try {
      const ps = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${shortcut.replace(/'/g, "''")}'); Write-Output ($s.TargetPath + '||' + $s.Arguments)`;
      const out = String(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 6000 }) || '').trim();
      const cut = out.indexOf('||');
      const t = cut >= 0 ? out.slice(0, cut).trim() : '';
      const a = cut >= 0 ? out.slice(cut + 2).trim() : '';
      if (t && existsSync(t) && a) {
        launchExe = t;
        launchArgs = (a.match(/"[^"]*"|\S+/g) || []).map((s) => s.replace(/^"|"$/g, ''));
      }
    } catch {}
  }
  // Persistent debug Edge: keep the process alive after this runner exits so the next
  // task reuses the same window instead of flashing open/closed repeatedly.
  launchedChild = spawn(launchExe, launchArgs, { stdio: 'ignore', windowsHide: false, detached: true });
  try { launchedChild.unref(); } catch {}
  if (!(await waitPort(18000))) throw new Error('Edge launched but CDP port did not open');
  // Do not let the newly launched automation window steal the user's keyboard focus.
  await sleep(250);
  if (fgBeforeLaunch) restoreForeground(fgBeforeLaunch);
  fgBeforeLaunch = '';
}

async function closeBrowser() {
  try {
    const v = await versionInfo();
    if (v && v.webSocketDebuggerUrl) {
      const conn = await connect(v.webSocketDebuggerUrl);
      try { await conn.send('Browser.close'); } catch {}
      conn.close();
    }
  } catch {}
  dropTaskTabsForPort(opt.port);
  if (launchedChild) {
    await sleep(300);
    try { launchedChild.kill(); } catch {}
  }
}

// ---- Focus highlight integration (same single-window border/preview as win-do actions) ----
let bridgeWasOpen = false;
function portOpen(port, timeoutMs = 300) {
  return new Promise((resolve) => {
    const s = net.createConnection({ host: '127.0.0.1', port });
    const done = (v) => { try { s.destroy(); } catch {} resolve(v); };
    s.setTimeout(timeoutMs, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}
function findDebugEdgeHwnd(port) {
  try {
    // Chromium's top-level window belongs to the browser process (no --type= switch).
    const ps = `(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -match '--remote-debugging-port=${port}(\\s|$)' -and $_.CommandLine -notmatch '--type=' } | Select-Object -First 1 -ExpandProperty ProcessId)`;
    const pid = String(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 6000 }) || '').trim();
    if (!pid) return '';
    const raw = execFileSync(WINENUM, [], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    const rows = JSON.parse(String(raw || '[]').trim() || '[]');
    const mine = rows.filter((r) => String(r.pid) === pid && r.isOnScreen);
    if (mine.length) return String(mine.sort((a, b) => (b.bounds.width * b.bounds.height) - (a.bounds.width * a.bounds.height))[0].hwnd);
    return '';
  } catch { return ''; }
}
function callWscall(arg) {
  try {
    return JSON.parse(String(execFileSync(WSCALL, [typeof arg === 'string' ? arg : JSON.stringify(arg)], { encoding: 'utf8', windowsHide: true, timeout: 12000 }) || '').trim() || '{}');
  } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; }
}
let hlHwnd = '';
let hlTargetId = '';
let hlTimer = null;
let hlBusy = false;
let browserWsConn = null;

async function browserSend(method, params = {}) {
  if (!browserWsConn) {
    const v = await versionInfo();
    if (!v || !v.webSocketDebuggerUrl) throw new Error('CDP browser websocket unavailable');
    browserWsConn = await connect(v.webSocketDebuggerUrl);
  }
  try {
    return await browserWsConn.send(method, params);
  } catch (e) {
    try { browserWsConn.close(); } catch {}
    browserWsConn = null;
    throw e;
  }
}
function listEdgeWindows() {
  try {
    const raw = execFileSync(WINENUM, [], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    const rows = JSON.parse(String(raw || '[]').trim() || '[]');
    return rows.filter((r) => {
      if (!r || !r.isOnScreen || !r.bounds) return false;
      const exe = String(r.exe || '').toLowerCase();
      const app = String(r.app || '').toLowerCase();
      return (exe.endsWith('msedge.exe') || app.includes('edge')) && r.bounds.width > 200 && r.bounds.height > 200;
    });
  } catch { return []; }
}
function scoreWindowMatch(row, wb) {
  const rw = Number(row.bounds.width || 0);
  const rh = Number(row.bounds.height || 0);
  const ww = Number(wb.width || 0);
  const wh = Number(wb.height || 0);
  if (!rw || !rh || !ww || !wh) return Infinity;
  const sx = rw / ww;
  const sy = rh / wh;
  if (sx < 0.4 || sx > 3) return Infinity;
  const ratioDiff = Math.abs(sx - sy) / Math.max(sx, sy);
  if (ratioDiff > 0.08) return Infinity;
  const dx = Math.abs(Number(row.bounds.x || 0) - Number(wb.left || 0) * sx);
  const dy = Math.abs(Number(row.bounds.y || 0) - Number(wb.top || 0) * sy);
  return dx + dy + ratioDiff * 1000;
}
async function resolveHwndForTarget(targetId) {
  const rows = listEdgeWindows();
  if (!rows.length) return '';
  if (rows.length === 1) return String(rows[0].hwnd);
  try {
    const info = await browserSend('Browser.getWindowForTarget', { targetId: String(targetId) });
    const wb = info && info.bounds;
    if (wb && wb.width && wb.height) {
      let best = null;
      let bestScore = Infinity;
      for (const row of rows) {
        const score = scoreWindowMatch(row, wb);
        if (score < bestScore) { best = row; bestScore = score; }
      }
      if (best && bestScore < 400) return String(best.hwnd);
    }
  } catch {}
  // Last-resort fallback: the debug Edge browser process's largest window.
  try {
    const ps = `(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -match '--remote-debugging-port=${opt.port}(\\s|$)' -and $_.CommandLine -notmatch '--type=' } | Select-Object -First 1 -ExpandProperty ProcessId)`;
    const pid = String(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 6000 }) || '').trim();
    const mine = rows.filter((r) => String(r.pid) === pid);
    if (mine.length) return String(mine.sort((a, b) => (b.bounds.width * b.bounds.height) - (a.bounds.width * a.bounds.height))[0].hwnd);
  } catch {}
  return String(rows.sort((a, b) => (b.bounds.width * b.bounds.height) - (a.bounds.width * a.bounds.height))[0].hwnd);
}
async function refreshHighlight({ keepalive = false } = {}) {
  if (!opt.highlight || !existsSync(WSCALL) || !existsSync(WINENUM)) return;
  let targetId = hlTargetId;
  if (!targetId) {
    try {
      const pages = await cdpHttp('/json/list');
      const first = pages.find((p) => p.type === 'page');
      if (first) targetId = first.id;
    } catch {}
  }
  if (!targetId) return;
  const hwnd = await resolveHwndForTarget(targetId);
  if (!hwnd) return;
  if (hwnd !== hlHwnd || keepalive) {
    const res = callWscall({ action: 'highlight', hwnd });
    if (res && res.ok !== false) hlHwnd = hwnd;
  }
}
function highlightPing(hwnd) {
  try {
    execFile(WSCALL, [JSON.stringify({ action: 'highlight', hwnd: String(hwnd) })], { windowsHide: true, timeout: 10000 }, () => {});
  } catch {}
}
async function ensureHighlight() {
  if (!opt.highlight || !existsSync(WSCALL) || !existsSync(WINENUM)) return;
  bridgeWasOpen = await portOpen(47823);
  // Do NOT guess the first tab (it may be a user tab). The task page sets hlTargetId in attachTarget.
  // The heartbeat only keeps the already resolved window/preview alive.
  if (hlTimer) clearInterval(hlTimer);
  hlTimer = setInterval(() => {
    if (hlBusy || !hlTargetId) return;
    hlBusy = true;
    refreshHighlight({ keepalive: true }).catch(() => {}).finally(() => { hlBusy = false; });
  }, 6000);
}
async function clearHighlight() {
  if (hlTimer) { clearInterval(hlTimer); hlTimer = null; }
  hlHwnd = '';
  hlTargetId = '';
  try { if (browserWsConn) browserWsConn.close(); } catch {}
  browserWsConn = null;
  if (!opt.highlight || !existsSync(WSCALL)) return;
  callWscall({ action: 'highlight', off: true });
  if (!bridgeWasOpen) {
    try { execFileSync(WSCALL, ['--stop'], { encoding: 'utf8', windowsHide: true, timeout: 8000 }); } catch {}
  }
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('CDP websocket timeout')), 8000);
    ws.onopen = () => { clearTimeout(t); resolve(); };
    ws.onerror = () => { clearTimeout(t); reject(new Error('CDP websocket error')); };
  });
  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result || {});
    } else if (msg.method) {
      const list = listeners.get(msg.method);
      if (list) for (const fn of list.slice()) fn(msg.params || {});
    }
  };
  ws.onclose = () => {
    for (const { reject } of pending.values()) reject(new Error('CDP connection closed'));
    pending.clear();
  };
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  function once(method, timeoutMs = 10000) {
    return new Promise((resolve) => {
      let done = false;
      const fn = (params) => { if (done) return; done = true; clearTimeout(t); const arr = listeners.get(method); const i = arr.indexOf(fn); if (i >= 0) arr.splice(i, 1); resolve(params); };
      const arr = listeners.get(method) || [];
      arr.push(fn); listeners.set(method, arr);
      const t = setTimeout(() => { if (!done) { done = true; const a = listeners.get(method); const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); resolve(null); } }, timeoutMs);
    });
  }
  return { send, once, close: () => { try { ws.close(); } catch {} } };
}

class Page {
  constructor(conn, target) { this.conn = conn; this.target = target; this.id = target.id; this.url = target.url; }
  async init() {
    await this.conn.send('Page.enable');
    await this.conn.send('Runtime.enable');
    return this;
  }
  async eval(expr, ...args) {
    let expression;
    if (typeof expr === 'function') expression = `(${expr.toString()})(...${JSON.stringify(args)})`;
    else expression = String(expr);
    const r = await this.conn.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error('JS error: ' + (d.exception?.description || d.text || 'evaluate failed'));
    }
    return r.result ? r.result.value : undefined;
  }
  async goto(url, timeoutMs = 20000) {
    const loaded = this.conn.once('Page.loadEventFired', timeoutMs);
    await this.conn.send('Page.navigate', { url });
    await loaded;
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      try { if (await this.eval('document.readyState') === 'complete') { this.url = url; return true; } } catch {}
      await sleep(100);
    }
    throw new Error('page load timeout: ' + url);
  }
  async waitFor(expr, timeoutMs = 10000, interval = 100) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      try {
        const ok = await this.eval(expr);
        if (ok) return ok;
      } catch {}
      await sleep(interval);
    }
    return null;
  }
  async text(selector = 'body') {
    return await this.eval((sel) => { const e = document.querySelector(sel); return e ? (e.innerText || e.textContent || '') : ''; }, selector);
  }
  async rect(expr) {
    const code = typeof expr === 'function' ? `(${expr.toString()})()` : String(expr);
    return await this.eval(`(() => { const el = (${code}); if (!el) return null; el.scrollIntoView({block:'center',inline:'center'}); const r = el.getBoundingClientRect(); if (!r.width || !r.height) return null; return {x: r.left + r.width/2, y: r.top + r.height/2, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight}; })()`);
  }
  async click(expr) {
    const r = await this.rect(expr);
    if (!r) return false;
    const x = Math.max(1, Math.min(r.vw - 1, Math.round(r.x)));
    const y = Math.max(1, Math.min(r.vh - 1, Math.round(r.y)));
    await this.conn.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.conn.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await this.conn.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    return true;
  }
  async clickSel(selector) { return await this.click(`document.querySelector(${JSON.stringify(selector)})`); }
  async clickText(text, selector = 'button,a,span,div') {
    return await this.click(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e => (e.innerText||e.textContent||'').trim() === ${JSON.stringify(text)})`);
  }
  async type(selector, text, enter = false) {
    const ok = await this.eval((sel) => {
      const e = document.querySelector(sel);
      if (!e) return false;
      e.focus();
      if ('value' in e) { e.select && e.select(); e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); }
      return true;
    }, selector);
    if (!ok) return false;
    await this.conn.send('Input.insertText', { text });
    if (enter) {
      const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
      await this.conn.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
      await this.conn.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
    }
    return true;
  }
  async screenshot(pathName) {
    const r = await this.conn.send('Page.captureScreenshot', { format: 'png' });
    const fs = await import('node:fs');
    fs.writeFileSync(pathName, Buffer.from(r.data, 'base64'));
    return pathName;
  }
  async close() {
    try { await this.conn.send('Page.close'); } catch {}
    try { this.conn.close(); } catch {}
  }
}

class Browser {
  constructor() { this.created = []; this.attached = []; }
  async listPages() {
    const list = await cdpHttp('/json/list');
    return list.filter((t) => t.type === 'page');
  }
  async findPage(urlPart) {
    const pages = await this.listPages();
    return pages.find((p) => (p.url || '').includes(urlPart));
  }
  async attachTarget(t, url = 'about:blank', { persistent = false } = {}) {
    if (!t || !t.webSocketDebuggerUrl) throw new Error('target attach failed');
    const conn = await connect(t.webSocketDebuggerUrl);
    const page = await new Page(conn, t).init();
    this.attached.push(page);
    // Temporary pages are closed by closeCreated(); persistent task tabs live across runs
    // (closeCreated only closes their CDP socket, never the tab itself).
    if (!persistent) this.created.push(page);
    hlTargetId = page.id;
    // Highlight is bound to the Edge window, not to each tab. Switching/attaching a tab in the
    // same window must NOT re-send highlight (otherwise the preview flashes and idle resets).
    if (opt.highlight && hlTimer) {
      try {
        const hwnd = await resolveHwndForTarget(page.id);
        if (hwnd && hwnd !== hlHwnd) await refreshHighlight({ keepalive: true });
      } catch {}
    }
    if (url && url !== 'about:blank') {
      // new target may already be loading url; wait for readyState
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        try { if (await page.eval('document.readyState') === 'complete') break; } catch {}
        await sleep(120);
      }
    }
    return page;
  }
  async newPage(url = 'about:blank', { persistent = false } = {}) {
    // Create a tab in the EXISTING Edge window (newWindow:false) instead of /json/new or a new window.
    let t = null;
    try {
      const r = await browserSend('Target.createTarget', { url, newWindow: false });
      const targetId = r && r.targetId;
      if (targetId) {
        for (let i = 0; i < 25 && !t; i++) {
          const pages = await this.listPages();
          t = pages.find((p) => p.id === targetId);
          if (!t) await sleep(100);
        }
      }
    } catch {}
    if (!t) {
      // Fallback for older Edge builds; /json/new also opens a tab in the current window.
      try { t = await cdpHttp('/json/new?' + encodeURIComponent(url), 'PUT'); }
      catch { t = await cdpHttp('/json/new?' + encodeURIComponent(url), 'GET'); }
    }
    return await this.attachTarget(t, url, { persistent });
  }
  // One reusable task tab per key (persisted in %LOCALAPPDATA%\win-do\task-tabs.json).
  // Reuses the tab across runs without newPage/page.close churn; only creates when missing.
  async taskPage(key = 'default', { url = 'about:blank' } = {}) {
    const storageKey = `${opt.port}:${key}`;
    const savedId = readTaskTabs()[storageKey];
    const pages = await this.listPages();
    const existing = savedId && pages.find((p) => p.id === savedId);
    if (existing) return await this.attachTarget(existing, '', { persistent: true });
    const page = await this.newPage(url, { persistent: true });
    saveTaskTab(storageKey, page.id);
    return page;
  }
  // Only for explicit multi-window test scenarios; normal tasks must use newPage()/taskPage()
  // so new tabs stay inside the single Edge window.
  async newWindow(url = 'about:blank') {
    const r = await browserSend('Target.createTarget', { url, newWindow: true });
    const targetId = r && r.targetId;
    if (!targetId) throw new Error('newWindow failed');
    let t = null;
    for (let i = 0; i < 20 && !t; i++) {
      const pages = await this.listPages();
      t = pages.find((p) => p.id === targetId);
      if (!t) await sleep(100);
    }
    return await this.attachTarget(t, url);
  }
  async closeCreated() {
    for (const p of this.created) { try { await p.close(); } catch {} }
    // Persistent task tabs stay open; only drop the CDP socket so this process can exit.
    for (const p of this.attached) { try { p.conn.close(); } catch {} }
    this.created = []; this.attached = [];
  }
}

const logs = [];
const ctx = {
  browser: new Browser(),
  sleep,
  args: opt.args,
  log: (...a) => { const s = a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); logs.push(s); try { process.stderr.write(s + '\n'); } catch {} },
};

let result, error;
try {
  if (opt.stopBrowser) {
    await closeBrowser();
    console.log(JSON.stringify({ ok: true, stopped: true }));
    process.exit(0);
  }
  await ensureBrowser();
  await ensureHighlight();
  const mod = await import(pathToFileURL(path.resolve(taskPath)).href);
  if (typeof mod.default !== 'function') throw new Error('task module must export default async function');
  result = await mod.default(ctx);
  await clearHighlight();
  await ctx.browser.closeCreated();
  if (opt.closeBrowser) await closeBrowser();
} catch (e) {
  error = String(e && e.stack ? e.stack : e);
  try { await clearHighlight(); } catch {}
  try { await ctx.browser.closeCreated(); } catch {}
  if (opt.closeBrowser) { try { await closeBrowser(); } catch {} }
}
if (error) {
  console.log(JSON.stringify({ ok: false, error, logs }));
  process.exit(1);
} else {
  console.log(JSON.stringify({ ok: true, result, logs }));
}