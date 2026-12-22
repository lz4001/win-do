// win-do DSH-native bridge
// 协调 DSH 的 dsh-cua-windows.exe（原生窗口级 CUA）、dsh-cua-animator.exe（D3D12 钴蓝边框）、
// bin/virtual-cursor.exe（虚拟指针）、bin/preview-host.exe（预览宿主）与 bin/winnative.exe / bin/winenum.exe（原生辅助）。
// dsh 下两个 exe 均为独立拷贝，运行时不读写 DSH 安装目录，也不连接 DSH 的 helper 实例。
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  snapshotLines, extractSnapshotMeta, linesDiff, normalizeHwnd, filterWindowRows, findHelperFailureInLog,
  buildGetStateParams, buildClickParams, buildMoveParams, buildDragParams, buildTypeTextParams, buildPasteParams,
  buildPressKeyParams, buildSendKeyEventParams, buildInvokeParams, buildSetValueParams, buildScreenshotParams,
} from './lib/pure.mjs';
import { classifyAction, readonlyAllowed } from './lib/policy.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.WIN_DO_PORT || 47823);
const HOST = '127.0.0.1';
const IDLE_MS = Number(process.env.WIN_DO_IDLE_MS || 600000);
const OWNER = 'doubao';

const CUA_DIR = path.join(HERE, 'dsh', 'cua-windows');
const CUA_EXE = path.join(CUA_DIR, 'dsh-cua-windows.exe');
const ANIM_DIR = path.join(HERE, 'dsh', 'animator');
const ANIM_EXE = path.join(ANIM_DIR, 'dsh-cua-animator.exe');
const PREVIEW_EXE = path.join(HERE, 'bin', 'preview-host.exe');
const WINENUM_EXE = path.join(HERE, 'bin', 'winenum.exe');
const WINNATIVE_EXE = path.join(HERE, 'bin', 'winnative.exe');
const CURSOR_EXE = path.join(HERE, 'bin', 'virtual-cursor.exe');
const execFileAsync = promisify(execFile);
const STATE_DIR = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'win-do');
const SHOT_DIR = path.join(STATE_DIR, 'shots');
const AUDIT_FILE = path.join(STATE_DIR, 'audit.jsonl');
const POLICY_FILE = path.join(STATE_DIR, 'policy.json');
const PID_FILE = path.join(os.tmpdir(), 'windo_dsh.pid');
const LOG_FILE = path.join(os.tmpdir(), 'win-do.log');

fs.mkdirSync(SHOT_DIR, { recursive: true });
// 启动时保留上一轮日志为 win-do.log.prev，再开新文件；运行中写缓冲批量落盘并按 1MB 轮转
try {
  if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 0) {
    const prev = LOG_FILE + '.prev';
    try { fs.rmSync(prev, { force: true }); } catch {}
    fs.renameSync(LOG_FILE, prev);
  }
  fs.writeFileSync(LOG_FILE, '');
} catch {}
const LOG_MAX_BYTES = 1024 * 1024;
let logBuf = [];
let logBufBytes = 0;
let logFlushTimer = null;
function flushLog() {
  if (logFlushTimer) { clearTimeout(logFlushTimer); logFlushTimer = null; }
  if (!logBuf.length) return;
  const chunk = logBuf.join('');
  logBuf = [];
  logBufBytes = 0;
  try {
    try {
      const st = fs.statSync(LOG_FILE);
      if (st.size + chunk.length > LOG_MAX_BYTES) {
        const prev = LOG_FILE + '.prev';
        try { fs.rmSync(prev, { force: true }); } catch {}
        fs.renameSync(LOG_FILE, prev);
      }
    } catch {}
    fs.appendFileSync(LOG_FILE, chunk);
  } catch {}
}
function log(...args) {
  const line = `${new Date().toISOString()} ${args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')}\n`;
  logBuf.push(line);
  logBufBytes += line.length;
  if (logBufBytes >= 8192) flushLog();
  else if (!logFlushTimer) { logFlushTimer = setTimeout(flushLog, 200); if (logFlushTimer.unref) logFlushTimer.unref(); }
  try { process.stderr.write(line); } catch {}
}
process.on('exit', () => { try { flushLog(); } catch {} });

// ---------------------------------------------------------------------------
// DSH CUA Windows helper client (JSONL over its private named pipe)
// ---------------------------------------------------------------------------
// helper 在协议层解析失败时只会写自己的日志然后断开连接，不回错误帧；
// 连接断开时读一下它最近的日志尾部，把真实原因（如 schema 不匹配）带回给调用方。
function readRecentHelperFailure(maxAgeMs = 5000) {
  try {
    const logFile = path.join(CUA_DIR, 'dsh-cua-windows.log');
    const st = fs.statSync(logFile);
    if (Date.now() - st.mtimeMs > maxAgeMs) return '';
    const len = Math.min(st.size, 16384);
    const fd = fs.openSync(logFile, 'r');
    const buf = Buffer.alloc(len);
    try { fs.readSync(fd, buf, 0, len, st.size - len); } finally { fs.closeSync(fd); }
    return findHelperFailureInLog(buf.toString('utf8'));
  } catch {}
  return '';
}
class CuaHelper {
  constructor() {
    this.child = null;
    this.sock = null;
    this.pending = null;
    this.buf = '';
    this.readyWait = null;
    this.connecting = null;
    this.connected = false;
    this.closing = false;
    this.errTail = '';
    this.rpcChain = Promise.resolve();
    this.children = new Set();
  }

  isReady() { return this.connected && !!this.sock && !this.sock.destroyed; }

  async ensure() {
    if (this.isReady()) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.start().catch(err => {
      this.connecting = null;
      throw err;
    });
    return this.connecting;
  }

  async start() {
    this.closing = false;
    this.buf = '';
    this.connected = false;
    // 上一次连接异常退出但进程未退出时先清掉，绝不让旧 helper 变成孤儿。
    if (this.child && this.child.exitCode === null) { try { this.child.kill(); } catch {} }
    if (!fs.existsSync(CUA_EXE)) throw fail('unreachable', '缺少本地 dsh-cua-windows.exe，请重新复制 DSH 原生组件');
    const runtimeKey = crypto.createHash('sha256').update(fs.readFileSync(CUA_EXE)).digest('hex');
    const instanceId = crypto.randomBytes(16).toString('hex');
    const args = [
      '--serve', '--instance-id', instanceId, '--runtime-key', runtimeKey,
      '--connect-timeout-ms', '30000', '--grace-ms', '5000', '--host-pid', String(process.pid),
    ];
    const child = spawn(CUA_EXE, args, {
      cwd: CUA_DIR,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.children.add(child);
    this.child = child;
    this.errTail = '';
    child.stderr.on('data', d => {
      this.errTail = (this.errTail + d.toString('utf8')).slice(-4096);
      log('[cua-helper stderr]', d.toString('utf8').trim().slice(0, 300));
    });

    // First readiness frame on stdout.
    let first;
    try {
      first = await new Promise((resolve, reject) => {
        let out = '';
        const timer = setTimeout(() => reject(new Error('dsh-cua-windows helper 启动超时')), 30000);
        const onData = d => {
          out += d.toString('utf8');
          const nl = out.indexOf('\n');
          if (nl >= 0) {
            clearTimeout(timer);
            child.stdout.off('data', onData);
            try { resolve(JSON.parse(out.slice(0, nl))); } catch (e) { reject(e); }
          }
        };
        child.stdout.on('data', onData);
        child.once('exit', (code, sig) => {
          clearTimeout(timer);
          reject(new Error(`dsh-cua-windows helper 提前退出 (${code}, ${sig}): ${this.errTail.slice(-300)}`));
        });
        child.once('error', err => { clearTimeout(timer); reject(err); });
      });
    } catch (e) {
      try { if (child.exitCode === null) child.kill(); } catch {}
      throw e;
    }
    if (!first || first.type !== 'ready' || !first.endpoint) {
      try { if (child.exitCode === null) child.kill(); } catch {}
      throw new Error('dsh-cua-windows helper 握手帧异常');
    }
    child.stdout.on('data', d => {
      const s = d.toString('utf8').trim();
      if (s) log('[cua-helper stdout]', s.slice(0, 200));
    });
    child.on('exit', (code, sig) => {
      this.children.delete(child);
      log('[cua-helper exit]', code, sig);
      // 旧 helper 迟到退出不能清掉新连接的状态或拒绝新请求。
      if (this.child !== child) return;
      try { clearNativeCaches(); } catch {}
      this.connected = false;
      this.sock = null;
      this.child = null;
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        const detail = readRecentHelperFailure();
        if (detail) log('[cua-helper failure]', detail);
        p.reject(new Error(`dsh-cua-windows helper 已退出 (${code}, ${sig})` + (detail ? `：${detail}` : '')));
      }
    });

    const sock = net.connect(first.endpoint);
    this.sock = sock;
    sock.on('error', err => log('[cua-helper sock error]', err.message));
    sock.on('close', () => {
      if (this.sock !== sock) return;
      this.connected = false;
      this.sock = null;
      try { clearNativeCaches(); } catch {}
      const orphan = this.child;
      this.child = null;
      if (orphan && orphan.exitCode === null) { try { orphan.kill(); } catch {} }
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        const detail = readRecentHelperFailure();
        if (detail) log('[cua-helper failure]', detail);
        p.reject(new Error('dsh-cua-windows helper 连接已断开' + (detail ? `：${detail}` : '')));
      }
    });
    await new Promise((resolve, reject) => {
      sock.once('connect', resolve);
      sock.once('error', reject);
    });

    this.readyWait = {};
    this.readyWait.promise = new Promise((resolve, reject) => {
      this.readyWait.resolve = resolve;
      this.readyWait.reject = reject;
    });
    sock.on('data', d => this.onData(d));
    sock.write(JSON.stringify({
      type: 'hello', protocol: 1, runtimeKey: first.runtimeKey,
      config: {
        maxRequestBytes: 4 * 1024 * 1024,
        maxResponseBytes: 64 * 1024 * 1024,
        axTimeoutMs: 30000,
        textEventIntervalMs: 0,
        screenshotTimeoutMs: 30000,
        timeoutMs: 60000,
        graceMs: 5000,
        pollIntervalMs: 25,
        maxClickHoldMs: 5000,
        maxDiffNotifications: 50,
        recentActivityWindowMs: 'off',
        inputGap: {
          show: 'off',
          activate: { quietForMs: 1000, maxWaitMs: 4000, events: 'keyboard' },
          useSystemInput: { quietForMs: 500, maxWaitMs: 1000, events: 'all' },
        },
      },
    }) + '\n');
    await Promise.race([
      this.readyWait.promise,
      new Promise((_, rej) => setTimeout(() => rej(new Error('dsh-cua-windows helper hello 超时')), 15000)),
    ]);
    this.readyWait = null;
    this.connected = true;
    this.connecting = null;
    log('[cua-helper ready] pid', first.pid);
  }

  onData(chunk) {
    this.buf += chunk.toString('utf8');
    let nl;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'ready') {
        if (this.readyWait) this.readyWait.resolve(msg);
        continue;
      }
      if (msg.type === 'diagnostic') continue;
      if (msg.type === 'prepare') {
        this.handlePrepare(msg);
        continue;
      }
      if (msg.id && this.pending && this.pending.id === msg.id) {
        const p = this.pending;
        this.pending = null;
        clearTimeout(p.timer);
        if (msg.error) {
          const e = new Error(typeof msg.error === 'string' ? msg.error : (msg.error.message || JSON.stringify(msg.error)));
          e.code = msg.error && msg.error.code;
          p.reject(e);
        } else {
          p.resolve(msg.result);
        }
      }
    }
  }

  handlePrepare(msg) {
    const p = this.pending;
    if (!p || p.id !== msg.requestId) return;
    p.prepareTask = (async () => {
      if (p.onPrepare) {
        try { await p.onPrepare(msg); } catch (e) { log('[prepare handler error]', e.message); }
      }
      if (msg.wait && this.sock && !this.sock.destroyed) {
        try { this.sock.write(JSON.stringify({ type: 'dispatch', id: msg.requestId }) + '\n'); } catch (e) { log('[dispatch write error]', e.message); }
      }
    })();
  }

  rpc(method, params = {}, opts = {}) {
    // helper 协议只有一个在途请求槽位：这里用内部链串行化，防止并发调用互相覆盖 pending。
    const run = () => new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const timeoutMs = opts.timeoutMs || 60000;
      const timer = setTimeout(() => {
        if (this.pending && this.pending.id === id) {
          this.pending = null;
          reject(new Error(`native ${method} 超时 (${timeoutMs}ms)`));
        }
      }, timeoutMs);
      this.pending = { id, resolve, reject, timer, onPrepare: opts.onPrepare };
      const frame = { id, method, params };
      if (opts.prepare) frame.prepare = true;
      try {
        this.sock.write(JSON.stringify(frame) + '\n');
      } catch (e) {
        clearTimeout(timer);
        this.pending = null;
        reject(e);
      }
    });
    const next = this.rpcChain.then(run, run);
    this.rpcChain = next.catch(() => {});
    return next;
  }

  async call(method, params, opts) {
    const readOnly = ['listApps', 'getApp', 'listWindows', 'getState', 'screenshot', 'getCapabilities'].includes(method);
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.ensure();
      if (!this.isReady()) { await new Promise(r => setTimeout(r, 150)); continue; }
      try {
        return await this.rpc(method, params, opts);
      } catch (e) {
        if (attempt === 0 && readOnly && /断开|已退出/.test(e.message)) {
          await new Promise(r => setTimeout(r, 200));
          continue;
        }
        throw e;
      }
    }
    throw fail('unreachable', 'dsh-cua-windows helper 未就绪');
  }

  async close() {
    this.closing = true;
    const sock = this.sock;
    const children = new Set(this.children);
    if (this.child) children.add(this.child);
    this.sock = null;
    this.child = null;
    this.connected = false;
    if (sock && !sock.destroyed) {
      try { sock.write('{"type":"close"}\n'); } catch {}
      await new Promise(r => { const t = setTimeout(r, 300); try { sock.once('close', () => { clearTimeout(t); r(); }); } catch { clearTimeout(t); r(); } });
      try { sock.destroy(); } catch {}
    }
    for (const child of children) {
      try { child.stdin.end(); } catch {}
    }
    await Promise.all([...children].map(child => waitChildExit(child, 300)));
    for (const child of children) {
      try { if (child.exitCode === null) child.kill(); } catch {}
    }
    await Promise.all([...children].map(child => waitChildExit(child, 500)));
    for (const p of this.children) { if (p.exitCode === null) { try { p.kill(); } catch {} } }
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      clearTimeout(p.timer);
      p.reject(new Error('dsh-cua-windows helper closing'));
    }
  }
}

// ---------------------------------------------------------------------------
// DSH CUA animator client (JSONL over stdio)
// ---------------------------------------------------------------------------
class CuaAnimator {
  constructor() {
    this.proc = null;
    this.buf = '';
    this.seq = 0;
    this.pending = new Map();
    this.errTail = '';
    this.lastErrorLog = 0;
    this.lastFocus = '';
  }

  isRunning() { return !!this.proc && !this.proc.killed; }

  ensure() {
    if (this.proc) return;
    if (!fs.existsSync(ANIM_EXE)) { log('[animator] exe missing'); return; }
    this.buf = '';
    const proc = spawn(ANIM_EXE, [], { cwd: ANIM_DIR, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc = proc;
    proc.stdin.on('error', () => {});
    proc.stderr.on('data', d => {
      const s = d.toString('utf8');
      this.errTail = (this.errTail + s).slice(-2048);
      const now = Date.now();
      if (now - this.lastErrorLog > 2000) {
        this.lastErrorLog = now;
        log('[animator stderr]', s.trim().slice(0, 300));
      }
    });
    proc.stdout.on('data', d => {
      this.buf += d.toString('utf8');
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) { log('[animator error]', String(msg.error).slice(0, 300)); p.reject(new Error(String(msg.error))); } else p.resolve(msg);
        }
      }
    });
    proc.on('exit', (code, sig) => {
      log('[animator exit]', code, sig);
      if (this.proc === proc) this.proc = null;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('animator exited')); }
      this.pending.clear();
    });
  }

  request(method, fields, timeoutMs = 12000) {
    this.ensure();
    if (!this.proc || !this.proc.stdin || this.proc.stdin.destroyed) return Promise.resolve();
    const id = ++this.seq;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve();
      }, timeoutMs);
      this.pending.set(id, { resolve, reject: () => resolve(), timer });
      try {
        this.proc.stdin.write(JSON.stringify({ id, method, ...fields }) + '\n');
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve();
      }
    });
  }

  // 指针绘制已迁到 bin/virtual-cursor.exe（见 VirtualCursor），动画器只负责窗口边框高亮。
  settle(windowId) {
    if (!windowId) return Promise.resolve();
    return this.request('settle', { owner: OWNER, window: String(windowId) }, 3000);
  }

  // Only ONE window may be highlighted at a time. When the target window
  // changes, clear the previous border first, then settle the new one.
  focus(windowId) {
    if (!windowId) return Promise.resolve();
    const w = String(windowId);
    if (this.lastFocus && this.lastFocus !== w) {
      this.lastFocus = w;
      return this.request('clear', { owner: OWNER }, 2000)
        .then(() => this.request('settle', { owner: OWNER, window: w }, 3000));
    }
    this.lastFocus = w;
    return this.request('settle', { owner: OWNER, window: w }, 3000);
  }

  clear() {
    this.lastFocus = '';
    return this.request('clear', { owner: OWNER }, 2000);
  }

  async close() {
    const proc = this.proc;
    this.proc = null;
    this.lastFocus = '';
    if (!proc) return;
    // 直接往现有进程写 clear，不能调用 this.clear()/request()——那会在 this.proc=null 后
    // 通过 ensure() 重新 spawn 一个 animator 进程，导致 --stop 后残留窗口。
    try {
      if (proc.stdin && !proc.stdin.destroyed) proc.stdin.write(JSON.stringify({ id: ++this.seq, method: 'clear', owner: OWNER }) + '\n');
    } catch {}
    try { proc.stdin.end(); } catch {}
    await waitChildExit(proc, 250);
    if (proc.exitCode === null) { try { proc.kill(); } catch {} }
    await waitChildExit(proc, 400);
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.resolve(); }
    this.pending.clear();
  }
}

// ---------------------------------------------------------------------------
// Virtual cursor overlay (JSONL over stdio; persists across target window switches)
// Draws the moving pointer / glow / ripples in a click-through layered window so
// DSH animator only handles the cobalt window border. Coordinates: physical px.
// ---------------------------------------------------------------------------
class VirtualCursor {
  constructor() {
    this.proc = null;
    this.buf = '';
    this.seq = 0;
    this.pending = new Map();
    this.errTail = '';
    this.lastErrorLog = 0;
    this.lastMoveMs = 0;
    this.baseHwnd = ''; // 指针基点所在的目标窗口（换目标才重新落到窗口中心）
  }

  isRunning() { return !!this.proc && !this.proc.killed; }

  // Start the helper early so the first pointer action doesn't pay its cold-start latency.
  warm() { if (!this.isRunning()) { try { this.ensure(); } catch {} } }

  ensure() {
    if (this.proc) return;
    if (!fs.existsSync(CURSOR_EXE)) { log('[cursor] exe missing'); return; }
    this.buf = '';
    const proc = spawn(CURSOR_EXE, [], { cwd: HERE, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc = proc;
    proc.stdin.on('error', () => {});
    proc.stderr.on('data', d => {
      const s = d.toString('utf8');
      this.errTail = (this.errTail + s).slice(-1024);
      const now = Date.now();
      if (s.trim() && now - this.lastErrorLog > 2000) {
        this.lastErrorLog = now;
        log('[cursor stderr]', s.trim().slice(0, 240));
      }
    });
    proc.stdout.on('data', d => {
      this.buf += d.toString('utf8');
      let nl;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (typeof msg.ms === 'number') this.lastMoveMs = msg.ms;
          p.resolve(msg);
        }
      }
    });
    proc.on('exit', (code, sig) => {
      if (this.proc === proc) this.proc = null;
      this.baseHwnd = '';
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.resolve({ ok: false }); }
      this.pending.clear();
    });
    proc.on('error', (e) => {
      log('[cursor spawn error]', e.message || String(e));
      if (this.proc === proc) this.proc = null;
      this.baseHwnd = '';
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.resolve({ ok: false }); }
      this.pending.clear();
    });
  }

  request(fields, timeoutMs = 4000) {
    this.ensure();
    if (!this.proc || !this.proc.stdin || this.proc.stdin.destroyed) return Promise.resolve({ ok: false });
    const id = ++this.seq;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, timeout: true });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      try {
        this.proc.stdin.write(JSON.stringify({ id, ...fields }) + '\n');
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ ok: false });
      }
    });
  }

  // pointer coordinates are window-relative physical px -> convert to screen px
  point(row, pointer, timeoutMs = 6000) {
    if (!pointer || typeof pointer.x !== 'number' || typeof pointer.y !== 'number') return Promise.resolve({ ok: false });
    if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) return Promise.resolve({ ok: false });
    const b = row && row.bounds ? row.bounds : { x: 0, y: 0 };
    const bx = Number(b.x) || 0, by = Number(b.y) || 0;
    const sx = Math.round(bx + pointer.x), sy = Math.round(by + pointer.y);
    const g = pointer.gesture && typeof pointer.gesture === 'object' ? pointer.gesture : { kind: 'move' };
    let kind = String(g.kind || 'move').toLowerCase();
    if (kind.includes('drag')) kind = 'drag';
    else if (kind === 'click' || kind === 'dblclick' || kind === 'doubleclick') kind = 'click';
    else if (kind.includes('scroll')) kind = 'scroll';
    else kind = 'move';
    const hw = Number(row && (row.hwnd || row.windowId));
    const fields = {
      op: 'point', x: sx, y: sy, gesture: kind,
      rx: Number(pointer.x), ry: Number(pointer.y),
      ...(Number.isFinite(hw) && hw > 0 ? { hwnd: hw } : {}),
    };
    if (kind === 'click') {
      fields.count = Math.max(1, Math.min(9, Number(g.count) || 1));
      fields.holdMs = Math.max(0, Number(g.holdMs) || 0);
    } else if (kind === 'drag') {
      const tx = Number(g.toX), ty = Number(g.toY);
      if (!Number.isFinite(tx) || !Number.isFinite(ty)) { kind = 'move'; fields.gesture = 'move'; }
      else {
        fields.toX = Math.round(bx + tx);
        fields.toY = Math.round(by + ty);
        fields.toRx = tx; fields.toRy = ty;
        fields.durationMs = Math.max(80, Math.min(10000, Number(g.durationMs) || 360));
      }
    }
    return this.request(fields, timeoutMs);
  }

  // 瞬间落位（不做滑动动画）：窗口刚被接管时把指针放在窗口中心（按实时窗口矩形）。
  place(row, x, y, center = false) {
    const b = row && row.bounds ? row.bounds : { x: 0, y: 0 };
    const sx = Math.round((Number(b.x) || 0) + x), sy = Math.round((Number(b.y) || 0) + y);
    const hw = Number(row && (row.hwnd || row.windowId));
    const fields = { op: 'place', x: sx, y: sy };
    if (center) fields.center = true;
    if (Number.isFinite(hw) && hw > 0) fields.hwnd = hw;
    return this.request(fields, 1500);
  }

  // 每个目标窗口一个基点：第一次接管某窗口时指针立刻出现在窗口中心；
  // 之后随窗口移动/缩放按相对位置跟随，当前目标每次动作补发 attach 保持绑定。
  ensureBase(row) {
    if (!row || !row.bounds) return Promise.resolve({ ok: false });
    const id = String(row.hwnd || row.windowId || '');
    const hw = Number(row.hwnd || row.windowId);
    if (!id) return Promise.resolve({ ok: false });
    if (this.baseHwnd === id) {
      return Number.isFinite(hw) && hw > 0 ? this.request({ op: 'attach', hwnd: hw }, 1000) : Promise.resolve({ ok: true, kept: true });
    }
    this.baseHwnd = id;
    const b = row.bounds;
    const cx = Math.max(1, Math.round((Number(b.width) || 0) / 2));
    const cy = Math.max(1, Math.round((Number(b.height) || 0) / 2));
    return this.place(row, cx, cy, true);
  }

  hide() {
    this.baseHwnd = '';
    if (!this.isRunning()) return Promise.resolve();
    return this.request({ op: 'hide' }, 1000);
  }

  async close() {
    const proc = this.proc;
    this.proc = null;
    if (!proc) return;
    try { proc.stdin.write(JSON.stringify({ op: 'quit' }) + '\n'); } catch {}
    try { proc.stdin.end(); } catch {}
    await waitChildExit(proc, 200);
    if (proc.exitCode === null) { try { proc.kill(); } catch {} }
    await waitChildExit(proc, 400);
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.resolve({ ok: false }); }
    this.pending.clear();
  }
}

// ---------------------------------------------------------------------------
// DSH app-cast-like floating preview (DWM live thumbnail, long edge 360px)
// ---------------------------------------------------------------------------
class PreviewManager {
  constructor() {
    this.entry = null;
    this.closedHwnd = null;
    this.userClosedAll = false;
    this.seq = 0;
  }

  activeHwnds() { return this.entry ? [this.entry.hwnd] : []; }
  previewPids() { return new Set(this.entry?.proc?.pid ? [this.entry.proc.pid] : []); }

  touch(row) {
    if (process.env.WIN_DO_SANDBOX) return; // isolated desktop: never spawn preview inside the hidden desktop
    if (!row || !row.isOnScreen) return;
    const hwnd = String(row.hwnd);
    if (this.userClosedAll || this.closedHwnd === hwnd) return;

    if (this.entry) {
      if (this.entry.hwnd !== hwnd) {
        this.closedHwnd = null;
        this.entry.hwnd = hwnd;
        this.entry.lastTouch = Date.now();
        this.sendTarget(row);
      } else {
        const title = (row.title || row.app || 'AI 视角').slice(0, 120);
        if (title !== this.entry.title) this.sendTarget(row);
      }
      this.resetIdle();
      return;
    }
    this.spawn(row);
  }

  // Soft idle cleanup: the agent loop may be interrupted at any moment without
  // sending a stop signal. When no request has arrived for a while, close the
  // preview (attached mode) and clear the highlight overlay.
  cleanupIdle(now, attachedMs, detachedMs) {
    const e = this.entry;
    if (!e) return;
    // 刚活跃过（取最小阈值 attachedMs 内）不可能超时，也无需同步读状态文件；只在静默期降频检查
    const nearIdle = now - (e.lastTouch || 0) > Math.min(5000, attachedMs);
    if (!nearIdle) return;
    let detached = false;
    try {
      const st = JSON.parse(fs.readFileSync(e.statusFile, 'utf8'));
      detached = st.detached === true;
      if (st.userActive === true || st.minimized === true) { e.lastTouch = now; return; } // user is hovering / minimized to taskbar
    } catch {}
    const limit = detached ? detachedMs : attachedMs;
    if (now - (e.lastTouch || 0) > limit) {
      log('[preview idle-close]', e.hwnd, detached ? 'detached' : 'attached');
      this.stopEntry(e);
    }
  }

  open(row) {
    if (!row) return;
    this.userClosedAll = false;
    this.closedHwnd = null;
    if (this.entry && this.entry.hwnd !== String(row.hwnd)) {
      this.entry.hwnd = String(row.hwnd);
      this.sendTarget(row);
      this.resetIdle();
      return;
    }
    this.touch(row);
  }

  spawn(row) {
    const hwnd = String(row.hwnd);
    const token = crypto.randomUUID().slice(0, 8);
    const cmdFile = path.join(os.tmpdir(), `windo-ai-preview-${token}.cmd.json`);
    const statusFile = path.join(os.tmpdir(), `windo-ai-preview-${token}.status.json`);
    const title = (row.title || row.app || 'AI 视角').slice(0, 120);
    const titleB64 = Buffer.from(title, 'utf8').toString('base64');

    const proc = spawn(PREVIEW_EXE, [
      '--mode', 'foreground',
      '--hwnd', hwnd,
      '--title-b64', titleB64,
      '--cmd-file', cmdFile,
      '--status-file', statusFile,
      '--long-edge', '360',
    ], { cwd: HERE, windowsHide: true, stdio: 'ignore' });

    const entry = { proc, hwnd, title, timer: null, stopping: false, cmdFile, statusFile, detached: false, lastTouch: Date.now() };
    this.entry = entry;
    this.resetIdle();

    proc.on('exit', () => {
      clearTimeout(entry.timer);
      this.cleanupFiles(entry);
      if (this.entry === entry) {
        this.entry = null;
        // User clicked the window close button. Do not reopen for this same
        // target until an explicit preview open or a switch to another window.
        if (!entry.stopping) {
          this.closedHwnd = hwnd;
          try { if (this.onUserClose) this.onUserClose(hwnd); } catch {}
        }
      }
    });
    proc.on('error', err => {
      log('[preview spawn error]', err.message);
      clearTimeout(entry.timer);
      this.cleanupFiles(entry);
      if (this.entry === entry) this.entry = null;
    });

    log('[preview open]', hwnd, title.slice(0, 40));
  }

  sendTarget(row) {
    const e = this.entry;
    if (!e) return;
    const title = (row.title || row.app || 'AI 视角').replace(/[\r\n]+/g, ' ').slice(0, 120);
    e.title = title;
    // Plain 3-line protocol read by preview-host.exe (seq / hwnd / title).
    const payload = `${++this.seq}\n${String(row.hwnd)}\n${title}\n`;
    try {
      const tmp = `${e.cmdFile}.tmp`;
      fs.writeFileSync(tmp, payload, 'utf8');
      fs.renameSync(tmp, e.cmdFile);
    } catch (err) {
      log('[preview target update failed]', err.message);
    }
    this.resetIdle();
  }

  resetIdle() {
    // 空闲关闭统一由 cleanupIdle（2s 轮询 + attached/detached 阈值）一处判定，
    // 这里只记录最近活跃时间，避免两套定时逻辑互相打架。
    const e = this.entry;
    if (!e) return;
    e.lastTouch = Date.now();
  }

  cleanupFiles(e) {
    for (const f of [e.cmdFile, e.statusFile]) {
      try { fs.rmSync(f, { force: true }); } catch {}
    }
  }

  stopEntry(e) {
    if (!e) return null;
    e.stopping = true;
    clearTimeout(e.timer);
    const proc = e.proc;
    try { proc.kill(); } catch {}
    this.cleanupFiles(e);
    if (this.entry === e) this.entry = null;
    return proc;
  }

  closeHwnd(hwnd) {
    const id = String(hwnd);
    this.closedHwnd = id;
    if (this.entry && this.entry.hwnd === id) this.stopEntry(this.entry);
  }

  closeAllForUser() {
    this.userClosedAll = true;
    this.closedHwnd = null;
    if (this.entry) this.stopEntry(this.entry);
  }

  async stopAll() {
    const procs = [];
    if (this.entry) { const p = this.stopEntry(this.entry); if (p) procs.push(p); }
    this.closedHwnd = null;
    this.userClosedAll = false;
    await Promise.all(procs.map(p => waitChildExit(p, 400)));
  }
}

// ---------------------------------------------------------------------------
// Bridge state
// ---------------------------------------------------------------------------
const helper = new CuaHelper();
const animator = new CuaAnimator();
const cursor = new VirtualCursor();
const previews = new PreviewManager();
let sandboxLastHwnd = ''; // last window touched inside isolated desktop (for live preview frame)
let appCache = new Map(); // appId -> { appHandle, name }
let hwndToApp = new Map(); // hwnd -> { appHandle, name }
let appsListCache = null; // { ts, apps }
let windowCache = { ts: 0, rows: [] };
let lastActivity = Date.now();
let idleHandled = false;
const NO_IDLE = !!process.env.WIN_DO_NO_IDLE; // test mode: keep preview/highlight alive
const SOFT_IDLE_MS = NO_IDLE ? 24 * 3600 * 1000 : Number(process.env.WIN_DO_SOFT_IDLE_MS || 20000);
const DETACHED_IDLE_MS = NO_IDLE ? 24 * 3600 * 1000 : Number(process.env.WIN_DO_DETACHED_IDLE_MS || 120000);

// ---- 接管态：预览窗 + 钴蓝高光 + 指针基点都跟着「当前接管的目标窗口」 ----------
// 任何针对某窗口的动作（点击/输入/截图/snapshot/pageText/openUrl…）都算接管它：
// 立刻亮高光、起/切预览窗、把指针放到窗口中心基点。接管期间用心跳续着高光与预览
// （不让 60s 淡出 / 20s 空闲把它们灭掉），直到显式释放：highlight off、preview off（全关）、
// 用户亲手关掉预览窗、切到别的窗口（presentTarget 换目标）、或桥退出。
let activeRow = null;
let activeBeat = null;
const ACTIVE_BEAT_MS = 8000;
function presentTarget(row, opts = {}) {
  if (!row || !(row.hwnd || row.windowId)) return;
  activeRow = row;
  try { previews.touch(row); } catch {}
  if (opts.hideCursor) { try { cursor.hide().catch(() => {}); } catch {} }
  else { try { cursor.ensureBase(row); } catch {} }
  animator.focus(row.windowId).catch(() => {});
  if (!activeBeat) {
    activeBeat = setInterval(() => {
      if (shuttingDown || !activeRow) return;
      animator.focus(activeRow.windowId).catch(() => {});
      try { previews.touch(activeRow); } catch {}
    }, ACTIVE_BEAT_MS);
    if (activeBeat.unref) activeBeat.unref();
  }
}
function releaseTarget() {
  activeRow = null;
  try { if (activeBeat) { clearInterval(activeBeat); activeBeat = null; } } catch {}
  try { animator.clear().catch(() => {}); } catch {}
  try { cursor.hide().catch(() => {}); } catch {}
}
previews.onUserClose = (hwnd) => {
  if (activeRow && String(activeRow.hwnd) === String(hwnd)) releaseTarget();
};

function clearNativeCaches() {
  appCache.clear();
  hwndToApp.clear();
  appsListCache = null;
}

// ---- native helper / config / policy / audit / screenshot & snapshot state ----
const DEFAULT_CONFIG = {
  policy: 'balanced',            // readonly | quiet | balanced | full
  takeoverAllowed: false,        // real-cursor / system-input tier (L1)
  mouseInjectAllowed: false,     // action=mouse down/up
  keyInjectAllowed: false,
  appLaunchAllowed: true,
  appLaunchAllow: [],            // empty = allow all when appLaunchAllowed=true
  audit: true,
  previewOnAction: true,
};
function getConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(POLICY_FILE, 'utf8'));
    return Object.assign({}, DEFAULT_CONFIG, raw);
  } catch { return Object.assign({}, DEFAULT_CONFIG); }
}
function fail(code, message) {
  const e = new Error(message || code);
  e.code = code;
  return e;
}
function waitChildExit(child, ms) {
  return new Promise(r => {
    if (!child || child.exitCode !== null) return r();
    let done = false;
    const fin = () => { if (done) return; done = true; clearTimeout(t); r(); };
    const t = setTimeout(fin, ms);
    try { child.once('exit', fin); } catch { fin(); }
  });
}
// winnative 常驻管道（--serve）：避免每个动作都冷启动一个 .NET 进程（wait 轮询等高频路径收益最大）
const NATIVE_SERVE = process.env.WIN_DO_NATIVE_SERVE !== '0';
let nativePipe = null;
const nativeQueue = [];
let nativeBuf = '';
function ensureNativePipe() {
  if (nativePipe && nativePipe.exitCode === null && !nativePipe.killed && nativePipe.stdin && !nativePipe.stdin.destroyed) return nativePipe;
  const proc = spawn(WINNATIVE_EXE, ['--serve'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  nativeBuf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', chunk => {
    nativeBuf += chunk;
    let nl;
    while ((nl = nativeBuf.indexOf('\n')) >= 0) {
      const line = nativeBuf.slice(0, nl).trim();
      nativeBuf = nativeBuf.slice(nl + 1);
      const p = nativeQueue.shift();
      if (p) p.resolve(line);
    }
  });
  const failAll = (msg) => {
    if (nativePipe === proc) { nativePipe = null; nativeBuf = ''; }
    while (nativeQueue.length) { const p = nativeQueue.shift(); p.reject(new Error(msg)); }
  };
  proc.on('exit', () => failAll('winnative pipe exited'));
  proc.on('error', () => failAll('winnative pipe spawn error'));
  proc.stdin.on('error', () => failAll('winnative pipe write failed'));
  nativePipe = proc;
  return proc;
}
function nativeServeCall(args, timeout) {
  return new Promise((resolve, reject) => {
    let proc;
    try { proc = ensureNativePipe(); } catch (e) { reject(e); return; }
    const entry = { timer: null, resolve: null, reject: null };
    entry.resolve = (v) => { clearTimeout(entry.timer); resolve(v); };
    entry.reject = (e) => { clearTimeout(entry.timer); reject(e); };
    entry.timer = setTimeout(() => {
      const idx = nativeQueue.indexOf(entry);
      if (idx < 0) return;
      // 超时/卡死：杀掉管道并拒绝所有排队请求，下一次调用重新拉起，避免响应错位
      try { proc.kill(); } catch {}
      if (nativePipe === proc) { nativePipe = null; nativeBuf = ''; }
      while (nativeQueue.length) { const p = nativeQueue.shift(); p.reject(new Error(`native ${args[0]} 超时 (${timeout}ms)`)); }
    }, timeout);
    nativeQueue.push(entry);
    const payload = args.map(v => Buffer.from(String(v), 'utf8').toString('base64')).join('\t') + '\n';
    try { proc.stdin.write(payload); } catch (e) {
      const idx = nativeQueue.indexOf(entry);
      if (idx >= 0) nativeQueue.splice(idx, 1);
      entry.reject(e);
    }
  });
}
async function nativeCall(args, timeout = 8000) {
  if (!fs.existsSync(WINNATIVE_EXE)) throw fail('unreachable', '缺少 bin/winnative.exe，请先编译 src/winnative.cs');
  if (NATIVE_SERVE) {
    let raw = null;
    try {
      raw = await nativeServeCall(args, timeout);
    } catch (e) {
      const msg = String((e && e.message) || '');
      if (/超时/.test(msg)) throw e;
      // 管道不可用（退出/写失败/spawn 失败）：退回一次性进程兜底，保证功能不中断
      try {
        nativePipe = null;
        const r = await execFileAsync(WINNATIVE_EXE, args.map(v => String(v)), {
          windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout,
        });
        raw = r.stdout;
      } catch { throw e; }
    }
    let obj;
    try { obj = JSON.parse(String(raw || '').trim()); } catch { throw fail('action_failed', 'winnative 输出异常: ' + String(raw).slice(0, 200)); }
    return obj;
  }
  const { stdout } = await execFileAsync(WINNATIVE_EXE, args.map(v => String(v)), {
    windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout,
  });
  let obj;
  try { obj = JSON.parse(stdout.trim()); } catch { throw fail('action_failed', 'winnative 输出异常: ' + String(stdout).slice(0, 200)); }
  return obj;
}
function auditEvent(entry) {
  try {
    const cfg = getConfig();
    if (cfg.audit === false) return;
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(AUDIT_FILE, JSON.stringify(Object.assign({ ts: new Date().toISOString() }, entry)) + '\n');
  } catch {}
}
const snapshotStore = new Map(); // snapId -> { ts, windowId, lines, rawTree }
const shotStore = new Map();     // shotId -> { ts, path, width, height, scale, windowId, bounds, originX, originY }
let lease = null;                // { owner, expiresAt, ttlMs } for action=handoff
function storeLimited(map, key, value, max = 24) {
  map.set(key, value);
  while (map.size > max) {
    const first = map.keys().next().value;
    const old = map.get(first);
    map.delete(first);
    if (map === shotStore && old && old.path) { try { fs.unlinkSync(old.path); } catch {} }
  }
}
function elementQueryFromSnapshot(snapshotId, label) {
  const snap = snapshotStore.get(String(snapshotId || ''));
  if (!snap) throw fail('stale_snapshot', 'snapId/snapshotId is unknown or expired; take a fresh snapshot');
  const line = snap.lines[Number(label)];
  if (!line) throw fail('invalid_argument', 'label out of range for this snapshot');
  const m = extractSnapshotMeta(line);
  const q = m.name || m.automationId;
  if (!q) throw fail('invalid_argument', 'element at label has no Name or AutomationId');
  return q;
}

async function enumerateWindows(force = false) {
  if (!force && Date.now() - windowCache.ts < 2000 && windowCache.rows.length) return windowCache.rows;
  if (!fs.existsSync(WINENUM_EXE)) throw fail('unreachable', '缺少 bin/winenum.exe');
  const { stdout } = await execFileAsync(WINENUM_EXE, [], { windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 5000 });
  let rows = [];
  try { rows = JSON.parse(stdout); } catch { rows = []; }
  const pp = previews.previewPids();
  rows = rows.filter(r => !pp.has(r.pid));
  rows = rows.map(r => Object.assign({}, r, { windowId: String(r.hwnd) }));
  rows.sort((a, b) => Number(b.isOnScreen) - Number(a.isOnScreen) || Number(b.foreground) - Number(a.foreground));
  windowCache = { ts: Date.now(), rows };
  return rows;
}

async function findWindow(hwnd, force = false) {
  const key = normalizeHwnd(hwnd);
  if (!key) throw fail('invalid_argument', '缺少 hwnd');
  cursor.warm();
  let rows = (force || Date.now() - windowCache.ts >= 2000) ? await enumerateWindows(true) : windowCache.rows;
  let hit = rows.find(r => r.hwnd === key);
  if (!hit) { rows = await enumerateWindows(true); hit = rows.find(r => r.hwnd === key); }
  if (!hit) throw fail('window_unavailable', `未找到窗口 hwnd=${key}（窗口可能已关闭或不可见，先调用 windows 刷新）`);
  return hit;
}

async function getAppsList(force = false) {
  if (!force && appsListCache && Date.now() - appsListCache.ts < 5000) return appsListCache.apps;
  const apps = await helper.call('listApps', {});
  appsListCache = { ts: Date.now(), apps };
  return apps;
}

async function getAppForRow(row) {
  const hwnd = String(row.hwnd);
  if (hwndToApp.has(hwnd)) {
    const cached = hwndToApp.get(hwnd);
    row.appHandle = cached.appHandle;
    if (cached.name) row.app = cached.name;
    return cached.appHandle;
  }
  const apps = await getAppsList();
  const pname = String(row.app || '').toLowerCase();
  const pexe = String(row.exe || '').toLowerCase();
  const candidates = apps.slice().sort((a, b) => {
    const score = x => {
      const id = String(x.id || '').toLowerCase();
      const name = String(x.name || '').toLowerCase();
      if (pexe && (id === pexe || (pname && id.includes(pname)))) return 0;
      if (pname && (name === pname || id.includes(pname) || name.includes(pname))) return 0;
      return 1;
    };
    return score(a) - score(b);
  });
  let lastErr = null;
  for (const a of candidates) {
    let app = appCache.get(a.id);
    try {
      if (!app) {
        const got = await helper.call('getApp', { selector: a.id });
        app = { appHandle: got.appHandle, name: got.name || a.name };
      }
      const wins = await helper.call('listWindows', { appHandle: app.appHandle });
      if (wins.some(w => String(w.windowId) === hwnd)) {
        appCache.set(a.id, app);
        hwndToApp.set(hwnd, app);
        row.appHandle = app.appHandle;
        if (app.name) row.app = app.name;
        return app.appHandle;
      }
    } catch (e) { lastErr = e; }
  }
  throw lastErr || fail('window_unavailable', `未找到窗口 hwnd=${hwnd} 所属的应用`);
}

// ---- foreground save/restore for system-input actions ----------------------
// Some actions (typing, pasting, keys, scroll, system-flag clicks) briefly
// bring the target window to the foreground. We snapshot whichever window the
// user was working in right before dispatching, and put it back on top the
// moment the action finishes, so the focus flash is imperceptible.
// Persistent winenum --serve child: fg/restore round-trips take ~1ms, so the
// brief foreground flash of a system-input action is closed immediately.
let winenumPipe = null;
const winenumQueue = [];
function ensureWinEnumPipe() {
  if (winenumPipe && winenumPipe.exitCode === null && !winenumPipe.killed && winenumPipe.stdin && !winenumPipe.stdin.destroyed) return winenumPipe;
  const proc = spawn(WINENUM_EXE, ['--serve'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let buf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      const p = winenumQueue.shift();
      if (p) p.resolve(line);
    }
  });
  const failAll = (msg) => {
    if (winenumPipe === proc) winenumPipe = null;
    while (winenumQueue.length) { const p = winenumQueue.shift(); p.reject(new Error(msg)); }
  };
  proc.on('exit', () => failAll('winenum pipe exited'));
  proc.on('error', () => failAll('winenum pipe spawn error'));
  proc.stdin.on('error', () => failAll('winenum pipe write failed'));
  winenumPipe = proc;
  return proc;
}
function winenumReq(cmd) {
  return new Promise((resolve, reject) => {
    let proc;
    try { proc = ensureWinEnumPipe(); } catch (e) { reject(e); return; }
    let timer = null;
    let settled = false;
    const entry = {
      resolve: (v) => { if (settled) return; settled = true; clearTimeout(timer); resolve(v); },
      reject: (e) => { if (settled) return; settled = true; clearTimeout(timer); reject(e); },
    };
    timer = setTimeout(() => {
      if (settled) return;
      // 超时说明管道可能卡死或丢响应：杀掉管道并清空队列，下一次请求自动重拉，避免响应错位
      try { proc.kill(); } catch {}
      if (winenumPipe === proc) winenumPipe = null;
      while (winenumQueue.length) { const p = winenumQueue.shift(); p.reject(new Error('winenum pipe timeout')); }
      entry.reject(new Error('winenum pipe timeout'));
    }, 800);
    winenumQueue.push(entry);
    try { proc.stdin.write(cmd + '\n'); } catch (e) {
      const idx = winenumQueue.indexOf(entry);
      if (idx >= 0) winenumQueue.splice(idx, 1);
      entry.reject(e);
    }
  });
}
async function getForegroundHwnd() {
  try {
    const v = String(await winenumReq('fg')).trim();
    return v && v !== '0' ? v : '';
  } catch { return ''; }
}
async function restoreForeground(hwnd) {
  try {
    const v = String(await winenumReq('restore ' + String(hwnd))).trim();
    return v === '1';
  } catch { return false; }
}
async function rootOf(hwnd) {
  try {
    const v = String(await winenumReq('root ' + String(hwnd))).trim();
    return v && v !== '0' ? v : '';
  } catch { return ''; }
}
// ---- 前台归还（foreground return） ---------------------------------------
// 标准（用户口径）：不管是我们哪个动作把前台夺走的，动作一结束就要把前台
// 还给「操作前用户正在用的那个窗口」prevFg；唯一例外是用户自己在操作期间
// 又换了窗口（用 GetLastInputInfo 的 idle 判断：有真实键鼠输入就不抢）。
// 「当前前台是不是我们弄出来的」不要求必须是目标窗口本身 —— 同一窗口树、
// 同一进程（Edge 的多窗口同 pid）、或我们的预览窗都算；完全不沾边才视为
// 用户自己切走了，尊重用户的选择。
let fgGuard = null;        // { row, prevFg, until }
let fgGuardTimer = null;
let guiBusy = 0;           // 正在执行我们的动作：此时守卫不许插手
async function idleMsNow() {
  try { const n = Number(String(await winenumReq('idle')).trim()); return Number.isFinite(n) ? n : 99999; } catch { return 99999; }
}
async function pidOfHwnd(hwnd) {
  try { const v = String(await winenumReq('pid ' + String(hwnd))).trim(); return v && v !== '0' ? v : ''; } catch { return ''; }
}
async function targetIdentity(row) {
  const root = (await rootOf(row.windowId)) || String(row.windowId || '');
  const pid = (row.pid && String(row.pid)) || (root ? await pidOfHwnd(root) : '');
  return { root, pid };
}
async function isOurForeground(cur, tgt, strict) {
  if (!cur) return false;
  if (tgt.root && cur === tgt.root) return true;
  try {
    const curPid = Number(await pidOfHwnd(cur));
    if (previews.previewPids().has(curPid)) return true;
  } catch {}
  const cr = await rootOf(cur);
  if (tgt.root && cr && cr === tgt.root) return true;
  // 同 pid 的兄弟窗口只在「动作刚结束」的瞬间算我们的；延迟守卫用 strict，
  // 免得用户自己切到同一个 Edge 的另一个窗口时被抢回去。
  if (!strict && tgt.pid && cr && (await pidOfHwnd(cr)) === tgt.pid) return true;
  return false;
}
async function returnFocus(row, prevFg, opts = {}) {
  if (!prevFg) return { restored: false, reason: 'no-prev' };
  try {
    let cur = await getForegroundHwnd();
    if (!cur) return { restored: false, reason: 'no-fg' };
    if (cur === prevFg) return { restored: false, already: true };
    const tgt = opts.tgt || await targetIdentity(row);
    if (!(await isOurForeground(cur, tgt, opts.strict))) return { restored: false, reason: 'user-switched' };
    for (let i = 0; i < 5; i++) {
      await restoreForeground(prevFg);
      await new Promise((r) => setTimeout(r, 70));
      cur = await getForegroundHwnd();
      if (cur === prevFg) return { restored: true, tries: i + 1 };
      if (!(await isOurForeground(cur, tgt, opts.strict))) return { restored: false, reason: 'user-switched' };
    }
    return { restored: false, reason: 'locked' };
  } catch { return { restored: false, reason: 'error' }; }
}
// 有些「抢前台」晚于动作返回：新标签页开始加载、页面刷新、目标窗口自己
// Activate，常常晚几百毫秒。动作结束后挂 4.2 秒守卫，每 130ms 看一眼：
// 只要前台被我们的窗口占着（strict：必须是目标窗口树本身或预览窗），就
// 再还回 prevFg。用户若自己切去别的窗口，cur 不是"我们的"，不会被动。
function stopFgGuard() {
  if (fgGuardTimer) { clearTimeout(fgGuardTimer); fgGuardTimer = null; }
  fgGuard = null;
}
function armForegroundGuard(row, prevFg) {
  if (!prevFg) return;
  fgGuard = { row, prevFg, until: Date.now() + 4200 };
  if (fgGuardTimer) return;
  const tick = async () => {
    fgGuardTimer = null;
    const g = fgGuard;
    if (!g) return;
    if (Date.now() > g.until) { fgGuard = null; return; }
    try {
      if (guiBusy <= 0) {
        const cur = await getForegroundHwnd();
        if (cur && cur !== g.prevFg) await returnFocus(g.row, g.prevFg, { strict: true });
      }
    } catch {}
    if (fgGuard === g) fgGuardTimer = setTimeout(tick, 130);
  };
  fgGuardTimer = setTimeout(tick, 130);
}
function isSystemTouch(method, args) {
  if (args && args.useSystemInput === true) return true;
  // scroll 已改走后台 PostMessage（bgscroll），不再经 windowCall 触碰前台
  return method === 'typeText' || method === 'paste' || method === 'pressKey' || method === 'sendKeyEvent' || method === 'setValue' || method === 'invoke' || method === 'click' || method === 'drag';
}

function resolvePointerSpace(row, args) {
  const space = String(args.space || '').toLowerCase();
  if (!space) return args;
  const out = Object.assign({}, args);
  if (space === 'image') {
    const shot = shotStore.get(String(args.shotId || ''));
    if (!shot) throw fail('stale_screenshot', 'unknown or expired shotId; take a fresh screenshot');
    if (shot.windowId && String(row.windowId) !== String(shot.windowId)) throw fail('stale_screenshot', 'shotId belongs to another window');
    const map = (v, origin) => Math.round(Number(v) / (shot.scale || 1) + origin);
    if (typeof args.x === 'number') out.x = map(args.x, shot.originX || 0);
    if (typeof args.y === 'number') out.y = map(args.y, shot.originY || 0);
    if (typeof args.fromX === 'number') out.fromX = map(args.fromX, shot.originX || 0);
    if (typeof args.fromY === 'number') out.fromY = map(args.fromY, shot.originY || 0);
    if (typeof args.toX === 'number') out.toX = map(args.toX, shot.originX || 0);
    if (typeof args.toY === 'number') out.toY = map(args.toY, shot.originY || 0);
    out._shotMapped = true;
    return out;
  }
  if (space === 'screen' && row.bounds) {
    const ox = row.bounds.x || 0, oy = row.bounds.y || 0;
    for (const k of ['x', 'fromX', 'toX']) if (typeof args[k] === 'number') out[k] = Math.round(args[k] - ox);
    for (const k of ['y', 'fromY', 'toY']) if (typeof args[k] === 'number') out[k] = Math.round(args[k] - oy);
    return out;
  }
  if (space !== 'window' && space !== 'pixels') throw fail('invalid_argument', `unsupported space '${space}' (use image|screen)`);
  return out;
}

function fallbackPointer(method, args) {
  if (method === 'click') {
    if (typeof args.x === 'number' && typeof args.y === 'number') {
      return { x: args.x, y: args.y, gesture: { kind: 'click', count: args.clickCount || 1, holdMs: args.holdMs || 0 } };
    }
    return null;
  }
  if (method === 'mouseMove') {
    if (typeof args.x === 'number' && typeof args.y === 'number') {
      return { x: args.x, y: args.y, gesture: { kind: 'move' } };
    }
    return null;
  }
  if (method === 'drag') {
    if (typeof args.fromX === 'number' && typeof args.fromY === 'number' && typeof args.toX === 'number' && typeof args.toY === 'number') {
      return {
        x: args.fromX, y: args.fromY,
        gesture: { kind: 'drag', toX: args.toX, toY: args.toY, durationMs: args.durationMs || 360 },
      };
    }
    return null;
  }
  return null;
}

async function windowCall(row, method, params, args = {}, pointerMethod = false) {
  await getAppForRow(row);
  if (params.appHandle === undefined) params.appHandle = row.appHandle;
  // 真实接管/完全仿人类：不画虚拟指针动画，直接走系统输入（高亮与预览仍保持焦点一致）。
  const humanInput = !!(args && (args.takeover === true || args.useSystemInput === true));
  const usePrepare = pointerMethod && !humanInput;
  const fallback = usePrepare ? fallbackPointer(method, args) : null;
  // 接管即亮：预览窗 + 钴蓝高光（后台模式另有虚拟指针基点中心），动作开始前就到位。
  presentTarget(row, { hideCursor: humanInput });
  const sysTouch = isSystemTouch(method, args);
  // 真实接管/完全仿人类：动作后不把前台归还给旧窗口，否则连续 L1 操作下一步焦点又会丢；
  // 普通后台/非接管模式保持原有“用完归还、尽量不打扰用户”的设计。
  const restoreFocus = sysTouch && !humanInput;
  let prevFg = '';
  if (sysTouch) prevFg = await getForegroundHwnd();
  let result;
  guiBusy++;
  try {
    result = await helper.call(method, params, {
      prepare: usePrepare,
      onPrepare: usePrepare ? async (frame) => {
        // 带位置的鼠标动作（click/drag/hover/mouseMove）驱动虚拟指针：移动动画完成后才执行动作。
        if (method !== 'click' && method !== 'drag' && method !== 'mouseMove') return;
        let ptr = frame && frame.pointer ? frame.pointer : null;
        if (!ptr) ptr = fallback;
        if (!ptr || typeof ptr.x !== 'number' || typeof ptr.y !== 'number') return;
        if (!ptr.gesture || typeof ptr.gesture !== 'object') {
          ptr = Object.assign({}, ptr, method === 'click'
            ? { gesture: { kind: 'click', count: Number(args.clickCount) || 1, holdMs: Number(args.holdMs) || 0 } }
            : method === 'drag'
              ? { gesture: { kind: 'drag', toX: Number(args.toX), toY: Number(args.toY), durationMs: Number(args.durationMs) || 360 } }
              : { gesture: { kind: 'move' } });
        }
        await cursor.point(row, ptr, 6000);
      } : undefined,
    });
  } catch (e) {
    guiBusy--;
    if (restoreFocus && prevFg) { await returnFocus(row, prevFg); armForegroundGuard(row, prevFg); }
    throw e;
  }
  guiBusy--;
  if (humanInput && (method === 'click' || method === 'drag')) {
    try {
      const postFg = await getForegroundHwnd();
      const tgt = await targetIdentity(row);
      const isExactTarget = async (fg) => {
        if (!fg) return false;
        if (String(fg) === String(row.windowId) || String(fg) === String(tgt.root)) return true;
        const root = await rootOf(fg);
        return !!(root && (String(root) === String(row.windowId) || String(root) === String(tgt.root)));
      };
      const beforeOk = await isExactTarget(prevFg);
      const afterExact = await isExactTarget(postFg);
      let afterDialog = false;
      // 只在“前台确实从旧窗口切换到了同进程的新顶层窗口”时算 FL 弹窗已弹出；
      // 不能仅凭同 pid 就把另一个 Edge/FL 兄弟窗口仍在最前误判成激活成功。
      if (!afterExact && postFg && String(postFg) !== String(prevFg)) {
        const pid = await pidOfHwnd(postFg);
        afterDialog = !!(pid && tgt.pid && pid === tgt.pid);
      }
      const afterOk = afterExact || afterDialog;
      const hasFgChanged = result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(result, 'foregroundChanged');
      const fgChanged = hasFgChanged ? result.foregroundChanged : undefined;
      if (result && typeof result === 'object' && !Array.isArray(result)) {
        result.verification = { targetActiveBefore: beforeOk, targetActiveAfter: afterOk, foregroundChanged: hasFgChanged ? fgChanged : undefined };
      }
      if (!beforeOk && !afterOk) {
        if (fgChanged === null) {
          throw fail('input_ineffective',
            `真实${method === 'drag' ? '拖拽' : '点击'}未生效：动作前后目标窗口都不是前台（当前前台 hwnd=${postFg || '未知'}，目标 hwnd=${row.windowId}），helper 返回 foregroundChanged:null。` +
            '请先手动点一下目标窗口把焦点切过去；若 activate 报 FOREGROUND_DENIED，可直接请用户切前台后再重试。');
        }
        if (result && typeof result === 'object') {
          result.warning = '真实输入已发送，但动作前后目标窗口都不是前台，操作可能没有落到目标窗口；必要时先手动/activate 切前台再重试。';
        }
      }
    } catch (e) {
      if (restoreFocus && prevFg) { await returnFocus(row, prevFg); armForegroundGuard(row, prevFg); }
      throw e;
    }
  }
  if (restoreFocus && prevFg) { await returnFocus(row, prevFg); armForegroundGuard(row, prevFg); }
  return result;
}

// ---------------------------------------------------------------------------
// Action handlers
// ---------------------------------------------------------------------------
async function handleActionInner(args) {
  const action = String(args.action || '').trim();
  const isSequence = action === 'sequence';
  const batch = Array.isArray(args.actions) ? args.actions : (isSequence && Array.isArray(args.steps) ? args.steps : null);
  if (batch) {
    const results = [];
    const completed = [];
    let refusedAt = -1;
    for (let i = 0; i < batch.length; i++) {
      const raw = batch[i];
      if (!raw || typeof raw !== 'object') {
        results.push({ ok: false, code: 'invalid_argument', error: 'bad action item' });
        refusedAt = i;
        if (!args.continueOnError) break;
        continue;
      }
      const sub = Object.assign({}, raw);
      if (sub.hwnd === undefined && sub.windowId === undefined && args.hwnd !== undefined) sub.hwnd = args.hwnd;
      if (sub.windowId === undefined && args.windowId !== undefined) sub.windowId = args.windowId;
      if (sub.timeoutMs === undefined && args.timeoutMs !== undefined) sub.timeoutMs = args.timeoutMs;
      // 顶层显式声明真键鼠/仿人类接管时，子步骤不得悄悄降级回后台输入。
      if (sub.takeover === undefined && args.takeover !== undefined) sub.takeover = args.takeover;
      if (sub.useSystemInput === undefined && args.useSystemInput !== undefined) sub.useSystemInput = args.useSystemInput;
      try {
        const r = await handleAction(sub);
        results.push(r);
        if (r && r.ok === false) {
          refusedAt = i;
          if (!args.continueOnError) break;
        } else {
          completed.push({ index: i, action: String(sub.action || '') });
        }
      } catch (e) {
        const r = { ok: false, code: e.code || undefined, error: String((e && e.message) || e) };
        results.push(r);
        refusedAt = i;
        if (!args.continueOnError) break;
      }
    }
    const out = { ok: refusedAt < 0, count: results.length, results };
    if (isSequence) { out.completed = completed; out.refusedAt = refusedAt >= 0 ? refusedAt : undefined; }
    return out;
  }
  if (!action) throw fail('invalid_argument', '缺少 action');
  if (args.hwnd) sandboxLastHwnd = String(args.hwnd);
  const rowCache = async () => {
    const row = await findWindow(args.hwnd || args.windowId);
    await getAppForRow(row);
    return row;
  };

  switch (action) {
    case 'apps': {
      const apps = await helper.call('listApps', {});
      return { ok: true, apps };
    }
    case 'windows': {
      const rows = await enumerateWindows(true);
      let out = rows.map(r => ({
        hwnd: r.hwnd, windowId: r.hwnd, app: r.app, appId: r.exe || r.app, kind: r.kind || 'app',
        title: r.title, pid: r.pid, exe: r.exe,
        bounds: r.bounds, isOnScreen: r.isOnScreen !== false,
        minimized: !!r.minimized, foreground: !!r.foreground,
      }));
      // PWA / WebView 组件与浏览器同进程名（msedge.exe / msedgewebview2.exe），
      // 按 app 查询浏览器时必须先剔除，否则会把“装成桌面应用的网页”误当成 Edge。
      let skipped = [];
      const looksLikeBrowser = args.app && /edge|chrome|browser|brave/i.test(String(args.app));
      if (looksLikeBrowser && args.includeFakeBrowser !== true) {
        skipped = out.filter(r => (r.kind === 'pwa' || r.kind === 'webview') && (!args.visibleOnly || r.isOnScreen))
          .map(r => ({ hwnd: r.hwnd, title: r.title, app: r.app, kind: r.kind, minimized: r.minimized }));
      }
      out = filterWindowRows(out, args);
      const res = { ok: true, count: out.length, windows: out };
      if (skipped.length) res.skipped = skipped;
      if (looksLikeBrowser && !out.length) {
        res.hint = '没有可用的浏览器窗口（PWA/WebView 组件不算）：用 launch 新建一个 Edge 窗口后再操作，不要操作 skipped 里的窗口';
      }
      return res;
    }
    case 'snapshot': {
      const row = await rowCache();
      const p = buildGetStateParams(row, args);
      const res = await windowCall(row, 'getState', p);
      const rawTree = String(res.tree || '');
      const allLines = snapshotLines(rawTree);
      let lines = allLines.map((raw, i) => {
        const m = extractSnapshotMeta(raw);
        return { raw, i, indent: m.indent, rawId: m.rawId, controlType: m.controlType, name: m.name, automationId: m.automationId };
      });
      if (args.root !== undefined && Number(args.root) > 0) {
        const rootIdx = lines.findIndex(l => l.i === Number(args.root));
        if (rootIdx >= 0) {
          const baseIndent = lines[rootIdx].indent;
          const maxDepth = Number(args.depth) > 0 ? Number(args.depth) : 0;
          const kept = [];
          for (let i = rootIdx; i < lines.length; i++) {
            if (i > rootIdx && lines[i].indent <= baseIndent) break;
            if (maxDepth > 0 && (lines[i].indent - baseIndent) > maxDepth * 2) continue;
            kept.push(lines[i]);
          }
          lines = kept;
        }
      }
      if (args.interactableOnly === true) {
        lines = lines.filter(l => /patterns=\[/.test(l.raw));
      }
      if (args.find) {
        let re;
        try { re = new RegExp(String(args.find), 'i'); } catch { re = new RegExp(String(args.find).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
        lines = lines.filter(l => re.test(l.raw));
      }
      const snapId = res.snapshotId;
      const outTree = lines.map(l => l.raw).join('\n');
      const parsed = lines.map((l, idx) => ({
        label: idx, elementId: l.rawId, controlType: l.controlType, name: l.name,
        automationId: l.automationId, line: l.raw.trim(),
      }));
      const storedLines = allLines;
      let diff;
      if (args.sinceSnapId && snapshotStore.has(String(args.sinceSnapId))) {
        diff = linesDiff(snapshotStore.get(String(args.sinceSnapId)).lines, storedLines);
      }
      if (snapId) storeLimited(snapshotStore, String(snapId), { ts: Date.now(), windowId: row.windowId, lines: storedLines, rawTree });
      return {
        ok: true, snapId, snapshotId: snapId,
        windowId: res.windowId || row.windowId, tree: outTree, elements: parsed, count: lines.length,
        truncated: !!res.truncated, hasUnreadableElements: !!res.hasUnreadableElements,
        ...(diff ? { diff: { added: diff.added, removed: diff.removed, changed: diff.changed, counts: { added: diff.added.length, removed: diff.removed.length, changed: diff.changed.length } } } : {}),
        windows: Array.isArray(res.windows) ? res.windows.map(w => ({ windowId: w.windowId, title: w.title, bounds: w.bounds, isOnScreen: w.isOnScreen !== false })) : [],
      };
    }
    case 'liveframe': {
      // Live preview source for the isolated desktop: silently refresh one small frame of the
      // window the agent last touched (or the largest/foreground window) into a fixed file.
      try {
        const rows = (await enumerateWindows(true)).filter(r => r && r.isOnScreen !== false && (r.title || r.app));
        if (!rows.length) return { ok: true, empty: true, active: !!activeRow, ts: Date.now() };
        let row = rows.find(r => sandboxLastHwnd && String(r.hwnd) === sandboxLastHwnd);
        if (!row) row = rows.find(r => r.foreground);
        if (!row) row = rows.slice().sort((a, b) => ((b.bounds?.width || 0) * (b.bounds?.height || 0)) - ((a.bounds?.width || 0) * (a.bounds?.height || 0)))[0];
        const outFile = path.join(STATE_DIR, 'sandbox_live.png');
        const tmpFile = path.join(STATE_DIR, `sandbox_live_${process.pid}_tmp.png`);
        let got = false;
        try {
          // Direct capture: no preview touch, no border animator, no user cursor.
          await getAppForRow(row);
          const res = await helper.call('screenshot', buildScreenshotParams(row));
          const b64 = res && res.data ? res.data : '';
          if (b64) { fs.writeFileSync(tmpFile, Buffer.from(b64, 'base64')); got = true; }
        } catch (e) {}
        if (!got && process.env.WIN_DO_SANDBOX) {
          const pc = await nativeCall(['printshot', String(row.hwnd), tmpFile, '520', '520']);
          got = !!(pc && pc.ok);
        }
        if (!got) return { ok: false, error: 'capture failed', active: !!activeRow, title: row.title || row.app || '' };
        try { fs.renameSync(tmpFile, outFile); } catch { try { fs.copyFileSync(tmpFile, outFile); fs.unlinkSync(tmpFile); } catch {} }
        return { ok: true, path: outFile, hwnd: String(row.hwnd), title: row.title || row.app || '', active: !!activeRow, ts: Date.now() };
      } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    }
    case 'screenshot': {
      const maxWidth = Number(args.maxWidth) > 0 ? Math.trunc(Number(args.maxWidth)) : 0;
      const maxEdge = Number(args.maxEdge) > 0 ? Math.trunc(Number(args.maxEdge)) : 0;
      const ts = Date.now();
      const fullScreen = !!args.fullScreen;
      if (args.region !== undefined && args.region !== null) {
        const okRegion = Array.isArray(args.region) && args.region.length === 4
          && args.region.every(v => Number.isFinite(Number(v)))
          && Number(args.region[2]) > 0 && Number(args.region[3]) > 0;
        if (!okRegion) throw fail('invalid_argument', 'region 必须是 [x, y, width, height] 四个数字，且 width/height > 0');
      }
      const baseName = fullScreen ? 'screen' : null;
      let rawFile, bounds, srcW, srcH, captureWidth, captureHeight, row = null, res = null;
      if (fullScreen) {
        rawFile = path.join(SHOT_DIR, `${ts}-${baseName}.png`);
        // 原图抓取，不在这里缩边：先裁剪再缩放才能保证 region+maxWidth 尺寸正确。
        const cap = await nativeCall(['screencap', rawFile, '0', '0']);
        if (!cap.ok) throw fail(cap.code || 'action_failed', cap.error || 'screen capture failed');
        captureWidth = cap.width; captureHeight = cap.height;
        srcW = cap.sourceWidth || cap.width; srcH = cap.sourceHeight || cap.height;
        bounds = { x: cap.originX || 0, y: cap.originY || 0, width: srcW, height: srcH };
      } else {
        row = await rowCache();
        rawFile = path.join(SHOT_DIR, `${ts}-${row.windowId}.png`);
        try {
          res = await windowCall(row, 'screenshot', buildScreenshotParams(row));
          const b64 = res.data || '';
          if (!b64) throw new Error('empty window capture');
          fs.writeFileSync(rawFile, Buffer.from(b64, 'base64'));
        } catch (capErr) {
          // Isolated desktop (non-active Windows desktop): DSH capture has no usable frame,
          // fall back to PrintWindow via the native helper running on that desktop.
          if (!process.env.WIN_DO_SANDBOX) throw capErr;
          const pc = await nativeCall(['printshot', String(row.hwnd), rawFile, '0', '0']);
          if (!pc.ok) throw capErr;
          res = { pixelWidth: pc.sourceWidth, pixelHeight: pc.sourceHeight, bounds: row.bounds, windowId: row.windowId };
        }
        bounds = res.bounds || row.bounds || { x: 0, y: 0, width: res.pixelWidth, height: res.pixelHeight };
        srcW = res.pixelWidth; srcH = res.pixelHeight;
        captureWidth = res.pixelWidth; captureHeight = res.pixelHeight;
      }
      let finalFile = rawFile;
      let scale = 1, originX = 0, originY = 0, regionApplied = null;
      let imgInfo = null;
      const wantRegion = Array.isArray(args.region) && args.region.length === 4;
      if (wantRegion || maxWidth || maxEdge) {
        let cx = 0, cy = 0, cw = srcW, ch = srcH;
        try {
          if (wantRegion) {
            const [rx, ry, rw, rh] = args.region.map(Number);
            cx = Math.max(0, Math.round(rx - bounds.x));
            cy = Math.max(0, Math.round(ry - bounds.y));
            if (cx >= srcW || cy >= srcH) throw fail('invalid_argument', `region 不在截图范围内（x=${rx},y=${ry} 超出 ${srcW}x${srcH}）`);
            cw = Math.min(Math.max(1, Math.round(rw)), srcW - cx);
            ch = Math.min(Math.max(1, Math.round(rh)), srcH - cy);
            regionApplied = [bounds.x + cx, bounds.y + cy, cw, ch];
          }
          finalFile = path.join(SHOT_DIR, `${ts}-${fullScreen ? baseName : row.windowId}-edit.png`);
          imgInfo = await nativeCall(['img', rawFile, finalFile, cx, cy, cw, ch, maxWidth, maxEdge]);
          if (!imgInfo.ok) throw fail(imgInfo.code || 'action_failed', imgInfo.error || 'image processing failed');
          srcW = cw; srcH = ch; scale = imgInfo.scale || 1; originX = cx; originY = cy;
          try { fs.unlinkSync(rawFile); } catch {}
        } catch (cropErr) {
          try { fs.unlinkSync(rawFile); } catch {}
          if (finalFile && finalFile !== rawFile) { try { fs.unlinkSync(finalFile); } catch {} }
          throw cropErr;
        }
      }
      // img 已用 System.Drawing 读出新尺寸，直接用返回值，不再读整个 PNG 解析文件头
      const finalSize = finalFile === rawFile
        ? { width: captureWidth, height: captureHeight }
        : { width: imgInfo.width, height: imgInfo.height };
      const shotId = path.basename(finalFile, '.png');
      const screenRect = { x: bounds.x + originX, y: bounds.y + originY, width: srcW, height: srcH };
      const entry = { ts, path: finalFile, width: finalSize.width, height: finalSize.height, scale, windowId: fullScreen ? '' : String(row.windowId), bounds, originX, originY };
      storeLimited(shotStore, shotId, entry);
      if (process.env.WIN_DO_SANDBOX && !fullScreen) {
        try {
          fs.writeFileSync(path.join(STATE_DIR, 'sandbox_last.json'), JSON.stringify({ shotPath: finalFile, hwnd: String(row.hwnd), title: row.title || row.app || '', ts }));
          fs.appendFileSync(path.join(STATE_DIR, 'sandbox_shots.txt'), finalFile + '\n');
        } catch {}
      }
      const out = {
        ok: true, shotId, path: finalFile, width: finalSize.width, height: finalSize.height,
        imageSize: { width: finalSize.width, height: finalSize.height }, scale,
        screenRect, bounds,
        coordinateSpace: fullScreen ? 'screen-pixels' : 'window-pixels',
        regionApplied: regionApplied || undefined,
        maxWidth: maxWidth || undefined, maxEdge: maxEdge || undefined,
      };
      if (fullScreen) out.fullScreen = true;
      else {
        out.windowId = res.windowId || row.windowId;
        out.identity = { hwnd: String(row.hwnd), title: row.title, app: row.app, exe: row.exe };
      }
      return out;
    }
    case 'click': {
      const row = await rowCache();
      const a = resolvePointerSpace(row, args);
      if (!a.elementId && typeof a.label === 'number' && (a.snapId || a.snapshotId) && !snapshotStore.has(String(a.snapId || a.snapshotId))) {
        throw fail('stale_snapshot', 'snapId has expired; take a fresh snapshot');
      }
      const p = buildClickParams(row, a);
      const ptrArgs = Object.assign({}, a, p);
      const res = await windowCall(row, 'click', p, ptrArgs, true);
      return { ok: true, windowId: row.windowId, result: res, ...(a._shotMapped ? { mapped: { x: p.x, y: p.y } } : {}) };
    }
    case 'hover':
    case 'mouseMove':
    case 'mousemove': {
      const row = await rowCache();
      const a = resolvePointerSpace(row, args);
      const p = buildMoveParams(row, a);
      const ptrArgs = Object.assign({}, a, p);
      const res = await windowCall(row, 'mouseMove', p, ptrArgs, true);
      return { ok: true, windowId: row.windowId, result: res };
    }
    case 'drag': {
      const row = await rowCache();
      const a = resolvePointerSpace(row, args);
      const p = buildDragParams(row, a);
      const ptrArgs = Object.assign({}, a, p);
      const res = await windowCall(row, 'drag', p, ptrArgs, true);
      return { ok: true, windowId: row.windowId, result: res };
    }
    case 'scroll': {
      const row = await rowCache();
      const a = resolvePointerSpace(row, args);
      if (typeof a.x !== 'number' || typeof a.y !== 'number') throw fail('invalid_argument', 'scroll 需要 x/y');
      let px = Math.round(a.x), py = Math.round(a.y);
      if (a.relative === true && !a.space) {
        const rb = row.bounds || { width: 0, height: 0 };
        px = Math.round((Number(rb.width) || 0) * a.x / 1000);
        py = Math.round((Number(rb.height) || 0) * a.y / 1000);
      }
      const dY = Number(a.deltaLinesY) || 0;
      const dX = Number(a.deltaLinesX) || 0;
      if (!dY && !dX) throw fail('invalid_argument', 'scroll 需要 deltaLinesY 或 deltaLinesX');
      const humanInput = a.takeover === true || a.useSystemInput === true;
      presentTarget(row, { hideCursor: humanInput });
      guiBusy++;
      try {
        const rb = row.bounds || { x: 0, y: 0 };
        const sx = Math.round((Number(rb.x) || 0) + px);
        const sy = Math.round((Number(rb.y) || 0) + py);
        if (humanInput) {
          // 真键鼠/完全仿人类：真实移动系统光标并发送系统滚轮事件，不走后台 PostMessage。
          const res = await nativeCall(['realwheel', String(sx), String(sy), String(dY), String(dX)]);
          if (!res || res.ok === false) throw fail((res && res.code) || 'action_failed', (res && res.error) || 'real scroll failed');
          return { ok: true, windowId: row.windowId, result: Object.assign({ scroll: 'system', dy: dY, dx: dX, realCursor: true }, res) };
        }
        // 指针先滑到落点播滚动光圈；滚轮走 PostMessage 后台消息，不切前台、不动真实鼠标
        await cursor.point(row, { x: px, y: py, gesture: { kind: 'scroll' } }, 6000);
        const bg = await nativeCall(['bgscroll', String(row.hwnd), String(sx), String(sy), String(dY), String(dX)]);
        if (!bg || bg.ok === false) throw fail((bg && bg.code) || 'action_failed', (bg && bg.error) || 'background scroll failed');
        return { ok: true, windowId: row.windowId, result: { scroll: 'background', dy: dY, dx: dX, target: bg.target, sent: bg.sent, foregroundUntouched: true } };
      } finally { guiBusy--; }
    }
    case 'type':
    case 'typeText': {
      const row = await rowCache();
      const p = buildTypeTextParams(row, args);
      const res = await windowCall(row, 'typeText', p, args, false);
      return { ok: true, windowId: row.windowId, result: res };
    }
    case 'paste': {
      const row = await rowCache();
      const p = buildPasteParams(row, args);
      const res = await windowCall(row, 'paste', p, args, false);
      return { ok: true, windowId: row.windowId, result: res };
    }
    case 'key':
    case 'pressKey': {
      const row = await rowCache();
      const p = buildPressKeyParams(row, args);
      const res = await windowCall(row, 'pressKey', p, args, false);
      return { ok: true, windowId: row.windowId, result: res };
    }
    case 'sendKeyEvent': {
      const row = await rowCache();
      const p = buildSendKeyEventParams(row, args);
      const res = await windowCall(row, 'sendKeyEvent', p, args, false);
      return { ok: true, windowId: row.windowId, result: res };
    }
    case 'invoke': {
      const row = await rowCache();
      const p = buildInvokeParams(row, args);
      const res = await windowCall(row, 'invoke', p, args, false);
      return { ok: true, windowId: row.windowId, result: res };
    }
    case 'setValue': {
      const row = await rowCache();
      const p = buildSetValueParams(row, args);
      const res = await windowCall(row, 'setValue', p, args, false);
      return { ok: true, windowId: row.windowId, result: res };
    }
    case 'activate': {
      const row = await rowCache();
      const prevFg = await getForegroundHwnd();
      const human = args.takeover === true || args.useSystemInput === true;
      let res;
      try {
        res = await helper.call('activate', { appHandle: row.appHandle });
      } catch (e) {
        const raw = String((e && e.message) || e);
        if ((e && e.code === 'FOREGROUND_DENIED') || /FOREGROUND_DENIED|refused foreground|foreground access/i.test(raw)) {
          const name = row.title || row.app || row.hwnd;
          throw fail('FOREGROUND_DENIED',
            `Windows 拒绝把「${name}」切到前台（FOREGROUND_DENIED）：这是系统前台锁限制，通常是因为你正在使用其他窗口。` +
            '请先手动点一下目标窗口（或任务栏图标）再重试；已授权真键鼠时，也可在目标可见位置用 click takeover:true 把焦点带过去。' +
            `原始错误：${raw}`);
        }
        throw e;
      }
      presentTarget(row);
      // 真实接管模式下保持目标前台，避免下一步 L1 操作焦点丢失；普通模式仍把前台还给用户。
      if (!human) {
        await returnFocus(row, prevFg);
        armForegroundGuard(row, prevFg);
      }
      return { ok: true, result: res };
    }
    case 'show': {
      const row = await rowCache();
      const prevFg = await getForegroundHwnd();
      const p = { appHandle: row.appHandle, windowId: row.windowId };
      const res = await helper.call('show', p);
      presentTarget(row);
      const human = args.takeover === true || args.useSystemInput === true;
      if (!human) {
        await returnFocus(row, prevFg); // show must not steal focus
        armForegroundGuard(row, prevFg);
      }
      return { ok: true, result: res };
    }
    case 'launch': {
      let selector = args.selector || args.exe || '';
      if (!selector) {
        const q = String(args.app || '').toLowerCase();
        if (!q) throw fail('invalid_argument', 'launch 需要 selector / exe / app');
        const apps = await helper.call('listApps', {});
        const found = apps.find(a => String(a.id).toLowerCase() === q || String(a.name).toLowerCase().includes(q));
        if (!found) throw fail('invalid_argument', '未找到要启动的应用，请传 exe 绝对路径或 selector');
        selector = found.id;
      }
      const cfg = getConfig();
      if (cfg.appLaunchAllowed === false) throw fail('app_launch_denied', 'appLaunchAllowed is false in policy.json');
      if (Array.isArray(cfg.appLaunchAllow) && cfg.appLaunchAllow.length > 0) {
        const allow = cfg.appLaunchAllow.map(String).map(s => s.toLowerCase());
        const targets = [String(args.target || ''), String(args.app || ''), String(args.selector || ''), String(args.exe || '')].filter(Boolean).map(s => s.toLowerCase());
        if (!targets.some(t => allow.includes(t))) throw fail('app_launch_denied', 'target is not in appLaunchAllow');
      }
      const prevFgLaunch = await getForegroundHwnd();
      const got = await helper.call('getApp', { selector });
      const res = await helper.call('launchApp', { appHandle: got.appHandle });
      // 拉起应用后如果新窗口把前台抢了，还回用户原来的窗口；真实接管模式下保留新窗口前台。
      const humanLaunch = args.takeover === true || args.useSystemInput === true;
      if (prevFgLaunch && !humanLaunch) {
        try {
          const cur = await getForegroundHwnd();
          if (cur && cur !== prevFgLaunch) {
            await restoreForeground(prevFgLaunch);
            await new Promise((r) => setTimeout(r, 70));
          }
        } catch {}
      }
      return { ok: true, result: res };
    }
    case 'openUrl': {
      // Open a URL INSIDE the given browser window (hwnd), never via
      // Start-Process msedge (which lands in whichever Edge window happens to
      // be most recently active — wrong when the user has several).
      const url = String(args.url || '').trim();
      if (!url) throw fail('invalid_argument', 'openUrl 需要 url');
      let row;
      if (args.hwnd || args.windowId) row = await rowCache();
      else if (args.app || args.title || args.kind) {
        // 免 hwnd：直接按 app/title/kind 匹配窗口（省掉一次 windows 往返）。
        const rows = await enumerateWindows(true);
        const mapped = rows.map(r => ({
          hwnd: r.hwnd, windowId: r.hwnd, app: r.app, appId: r.exe || r.app, kind: r.kind || 'app',
          title: r.title, pid: r.pid, exe: r.exe, bounds: r.bounds,
          isOnScreen: r.isOnScreen !== false, minimized: !!r.minimized, foreground: !!r.foreground,
        }));
        const matches = filterWindowRows(mapped, args);
        if (!matches.length) {
          return {
            ok: false, code: 'window_unavailable',
            error: 'openUrl 没有匹配到窗口；从 windows 列表选一个 hwnd 重新调用',
            windows: mapped.filter(r => r.isOnScreen).slice(0, 20)
              .map(r => ({ hwnd: r.hwnd, app: r.app, kind: r.kind, title: r.title, foreground: r.foreground })),
          };
        }
        const pick = matches.find(r => r.foreground) || matches.find(r => r.isOnScreen) || matches[0];
        row = rows.find(r => r.hwnd === pick.hwnd);
        if (!row) throw fail('window_unavailable', 'openUrl 选中的窗口已消失，请重试');
      } else throw fail('invalid_argument', 'openUrl 需要 hwnd，或 app/title/kind 选择器');
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const keyCall = async (key, modifiers) => {
        const ka = { key };
        if (modifiers) ka.modifiers = modifiers;
        if (args.useSystemInput !== undefined) ka.useSystemInput = args.useSystemInput;
        if (args.takeover === true) ka.takeover = true;
        const p = buildPressKeyParams(row, ka);
        return windowCall(row, 'pressKey', p, ka, false);
      };
      // Reuse the current tab when it is still a blank new-tab page (e.g. the
      // one just created by launch), otherwise open a new tab. An explicit
      // newTab:true/false always wins. A failed open rolls the fresh blank tab
      // back (Ctrl+W) so no orphan "新标签页" is left behind.
      const blankTab = /新标签页|新建标签页|New Tab|about:blank/i.test(String(row.title || ''));
      const newTab = args.newTab === undefined ? !blankTab : args.newTab !== false;
      const outerFg = await getForegroundHwnd();
      guiBusy++;
      let typed = false, lastErr = null, opened = false;
      try {
        if (newTab) { await keyCall('T', ['CTRL']); opened = true; await sleep(650); }
        await keyCall('L', ['CTRL']); await sleep(220);
        const tp = buildTypeTextParams(row, { text: url });
        for (let i = 0; i < 5 && !typed; i++) {
          try { await windowCall(row, 'typeText', tp, args, false); typed = true; }
          catch (e) {
            lastErr = e;
            if (!/USER_ACTIVE/i.test(String((e && e.message) || e))) throw e;
            await sleep(1500);
          }
        }
        if (!typed) throw lastErr || new Error('typeText failed');
        await sleep(180);
        await keyCall('ENTER');
      } catch (e) {
        if (opened) { try { await keyCall('W', ['CTRL']); } catch {} }
        throw e;
      } finally {
        guiBusy--;
        const humanOpen = args.takeover === true || args.useSystemInput === true;
        if (!humanOpen) {
          await returnFocus(row, outerFg);
          armForegroundGuard(row, outerFg);
        }
      }
      return { ok: true, windowId: row.windowId, title: row.title, url, newTab, reusedTab: !newTab };
    }
    case 'monitors': {
      const res = await nativeCall(['monitors']);
      if (!res.ok) throw fail(res.code || 'action_failed', res.error || 'monitors failed');
      return res;
    }
    case 'get': {
      const row = await rowCache();
      presentTarget(row);
      let query = args.elementName ? String(args.elementName) : '';
      if (!query && args.label !== undefined) {
        const sid = args.snapId || args.snapshotId;
        if (!sid) throw fail('invalid_argument', 'label requires snapId');
        query = elementQueryFromSnapshot(sid, args.label);
      }
      if (!query) throw fail('invalid_argument', 'get needs elementName or label+snapId');
      const res = await nativeCall(['get', row.windowId, String(args.property || 'value'), query]);
      if (!res.ok) throw fail(res.code || 'uia_probe_failed', res.error || 'get failed');
      return Object.assign({ windowId: row.windowId }, res);
    }
    case 'focus': {
      const row = await rowCache();
      let query = args.elementName ? String(args.elementName) : '';
      if (!query && args.label !== undefined) {
        const sid = args.snapId || args.snapshotId;
        if (!sid) throw fail('invalid_argument', 'label requires snapId');
        query = elementQueryFromSnapshot(sid, args.label);
      }
      if (!query) throw fail('invalid_argument', 'focus needs elementName or label+snapId');
      const res = await nativeCall(['focus', row.windowId, query]);
      if (!res.ok) throw fail(res.code || 'action_failed', res.error || 'focus failed');
      presentTarget(row);
      return Object.assign({ windowId: row.windowId }, res);
    }
    case 'wait': {
      const cond = String(args.condition || 'element');
      const timeoutMs = Math.max(0, Math.min(30000, args.timeoutMs === undefined ? 3000 : Number(args.timeoutMs)));
      const started = Date.now();
      if (!['element', 'window', 'idle'].includes(cond)) throw fail('invalid_argument', 'condition must be element|window|idle');
      if (cond === 'element') {
        let query = args.elementName ? String(args.elementName) : '';
        if (!query && args.label !== undefined) {
          const sid = args.snapId || args.snapshotId;
          if (!sid) throw fail('invalid_argument', 'label requires snapId');
          query = elementQueryFromSnapshot(sid, args.label);
        }
        if (!query) throw fail('invalid_argument', 'condition=element needs elementName');
        const row = await rowCache();
        const state = args.state === 'enabled' ? 'enabled' : 'exists';
        const res = await nativeCall(['waitel', row.windowId, query, state, timeoutMs], timeoutMs + 4000);
        if (res.ok) return Object.assign({ condition: cond, windowId: row.windowId, state }, res, { elapsedMs: res.elapsedMs ?? (Date.now() - started) });
        if (res.code === 'timeout') return { ok: false, code: 'timeout', detail: 'timeout', condition: cond, windowId: row.windowId, elapsedMs: res.elapsedMs ?? (Date.now() - started), note: 'the condition did not hold inside timeoutMs; this is an answer, not a failure' };
        throw fail(res.code || 'action_failed', res.error || 'wait element failed');
      }
      if (cond === 'window') {
        const needle = String(args.titleContains || '').toLowerCase();
        if (!needle) throw fail('invalid_argument', 'condition=window needs titleContains');
        while (true) {
          const rows = await enumerateWindows(true);
          const hit = rows.find(r => String(r.title || '').toLowerCase().includes(needle));
          if (hit) return { ok: true, condition: cond, found: true, elapsedMs: Date.now() - started, window: { hwnd: hit.hwnd, windowId: hit.hwnd, title: hit.title, app: hit.app, pid: hit.pid, bounds: hit.bounds, foreground: !!hit.foreground } };
          if (Date.now() - started >= timeoutMs) return { ok: false, code: 'timeout', detail: 'timeout', condition: cond, elapsedMs: Date.now() - started };
          await new Promise(r => setTimeout(r, Math.min(100, Math.max(1, timeoutMs - (Date.now() - started)))));
        }
      }
      const idleNeed = Number(args.idleMs);
      if (!(idleNeed > 0)) throw fail('invalid_argument', 'condition=idle needs idleMs > 0');
      while (true) {
        const r = await nativeCall(['idle']);
        const idleNow = r && r.ok ? Number(r.idleMs) : 0;
        if (idleNow >= idleNeed) return { ok: true, condition: cond, idleMs: idleNow, elapsedMs: Date.now() - started };
        if (Date.now() - started >= timeoutMs) return { ok: false, code: 'timeout', detail: 'timeout', condition: cond, elapsedMs: Date.now() - started };
        await new Promise(r2 => setTimeout(r2, Math.min(100, Math.max(1, timeoutMs - (Date.now() - started)))));
      }
    }
    case 'clipboard': {
      const op = String(args.op || 'read').toLowerCase();
      if (op === 'read' || op === 'get') {
        const fmt = String(args.format || 'text').toLowerCase();
        if (fmt === 'image') {
          const out = path.join(SHOT_DIR, `${Date.now()}-clip.png`);
          const res = await nativeCall(['clip', 'get', 'image', out]);
          if (!res.ok) throw fail(res.code || 'action_failed', res.error || 'clipboard read failed');
          if (res.present) {
            const shotId = path.basename(out, '.png');
            storeLimited(shotStore, shotId, { ts: Date.now(), path: out, width: res.width, height: res.height, scale: 1, windowId: '', originX: 0, originY: 0 });
            return { ok: true, op: 'read', format: 'image', present: true, path: out, shotId, width: res.width, height: res.height };
          }
          return { ok: true, op: 'read', format: 'image', present: false };
        }
        const res = await nativeCall(['clip', 'get', 'text']);
        if (!res.ok) throw fail(res.code || 'action_failed', res.error || 'clipboard read failed');
        const txt = String(res.text || '');
        const capped = txt.length > 65536 ? txt.slice(0, 65536) : txt;
        return { ok: true, op: 'read', format: 'text', length: res.length, text: capped, truncated: txt.length > 65536 };
      }
      if (op === 'write' || op === 'set') {
        const fmt = String(args.format || 'text').toLowerCase();
        if (fmt === 'image') {
          const shot = shotStore.get(String(args.shotId || ''));
          if (!shot || !fs.existsSync(shot.path)) throw fail('stale_screenshot', 'format=image needs a valid shotId');
          const res = await nativeCall(['clip', 'setimage', shot.path]);
          if (!res.ok) throw fail(res.code || 'action_failed', res.error || 'clipboard write failed');
          return { ok: true, op: 'write', format: 'image', width: res.width, height: res.height, length: 0 };
        }
        if (typeof args.text !== 'string') throw fail('invalid_argument', 'clipboard write needs text');
        if (args.text.length > 65536) throw fail('invalid_argument', 'clipboard text exceeds 64 KB cap');
        const res = await nativeCall(['clip', 'set', args.text]);
        if (!res.ok) throw fail(res.code || 'action_failed', res.error || 'clipboard write failed');
        return { ok: true, op: 'write', format: 'text', length: args.text.length };
      }
      if (op === 'clear') {
        const res = await nativeCall(['clip', 'clear']);
        if (!res.ok) throw fail(res.code || 'action_failed', res.error || 'clipboard clear failed');
        return { ok: true, op: 'clear' };
      }
      throw fail('invalid_argument', 'clipboard op must be read|write|clear');
    }
    case 'pageText': {
      // 页面正文文本：走 UI Automation 的 TextPattern 直接读（winnative doctext），
      // 不发任何按键、不碰剪贴板、不改选区、不抢前台。比「截图 + 视觉识别」快
      // 且没有副作用；读不到就如实报 no_text（改用 screenshot），绝不退回 Ctrl+A。
      const row = await rowCache();
      presentTarget(row);
      const maxLen = Math.max(500, Math.min(60000, Number(args.maxLength) > 0 ? Math.trunc(Number(args.maxLength)) : 16000));
      let res;
      try {
        res = await nativeCall(['doctext', String(row.windowId), String(Math.min(200000, maxLen + 1))], 15000);
      } catch (e) {
        throw fail((e && e.code) || 'no_text', String((e && e.message) || e));
      }
      if (!res || !res.ok) throw fail((res && res.code) || 'no_text', (res && res.error) || 'no text from window');
      const text = String(res.text || '');
      return {
        ok: true, windowId: row.windowId, title: row.title || '', source: 'uia',
        length: text.length, truncated: text.length > maxLen,
        text: text.length > maxLen ? text.slice(0, maxLen) : text,
      };
    }
    case 'window': {
      const row = await rowCache();
      const opMap = { minimize: 'min', min: 'min', restore: 'rest', rest: 'rest', maximize: 'max', max: 'max', move: 'move', resize: 'resize', topmost: 'topmost', get: 'get' };
      const op = opMap[String(args.op || '').toLowerCase()];
      if (!op) throw fail('invalid_argument', 'window op must be min|rest|move|resize|topmost|get|maximize');
      const argv = ['window', op, row.windowId];
      if (op === 'move') {
        if (typeof args.x !== 'number' || typeof args.y !== 'number') throw fail('invalid_argument', 'window move needs x,y');
        argv.push(Math.round(args.x), Math.round(args.y));
      } else if (op === 'resize') {
        if (!(Number(args.width) >= 1) || !(Number(args.height) >= 1)) throw fail('invalid_argument', 'window resize needs width,height >= 1');
        argv.push(Math.round(Number(args.width)), Math.round(Number(args.height)));
      } else if (op === 'topmost') {
        argv.push(args.topmost === false || args.on === false ? '0' : '1');
      }
      let target = op;
      // Native helper does not implement "max" with that spelling: use rest for max fallback? handled below.
      if (target === 'max') { argv[1] = 'max'; }
      const res = await nativeCall(argv);
      if (!res.ok) throw fail(res.code || 'window_unavailable', res.error || 'window op failed');
      if (op !== 'min') presentTarget(row);
      return Object.assign({ op }, res);
    }
    case 'mouse': {
      const direction = String(args.direction || '').toLowerCase();
      if (direction !== 'down' && direction !== 'up') throw fail('invalid_argument', 'mouse needs direction=down|up');
      const btn = String(args.mouseButton || 'left').toLowerCase();
      if (!['left', 'right', 'middle'].includes(btn)) throw fail('invalid_argument', 'mouseButton must be left|right|middle');
      const res = await nativeCall(['mouse', direction, btn]);
      if (!res.ok) throw fail(res.code || 'mouse_inject_unavailable', res.error || 'mouse injection failed');
      return res;
    }
    case 'handoff': {
      const op = String(args.op || 'status').toLowerCase();
      const now = Date.now();
      if (lease && lease.expiresAt <= now) lease = null;
      if (op === 'hold') {
        const ttlMs = Math.max(1000, Math.min(3600000, Number(args.ttlMs) > 0 ? Number(args.ttlMs) : 600000));
        lease = { owner: String(args.owner || 'owner'), ttlMs, acquiredAt: now, expiresAt: now + ttlMs };
        return { ok: true, op: 'hold', lease: Object.assign({}, lease, { remainingMs: ttlMs }) };
      }
      if (op === 'release') { lease = null; return { ok: true, op: 'release', active: false }; }
      if (op === 'status') return { ok: true, op: 'status', active: !!lease, lease: lease ? Object.assign({}, lease, { remainingMs: Math.max(0, lease.expiresAt - now) }) : null };
      throw fail('invalid_argument', 'handoff op must be hold|release|status');
    }
    case 'highlight': {
      // Focus indicator for non-wscall executors (e.g. local CDP browser workflows):
      // keep the same single-window cobalt border + preview as normal window actions.
      if (args.off) {
        try { await previews.stopAll(); } catch {}
        releaseTarget();
        return { ok: true, off: true, previews: previews.activeHwnds() };
      }
      if (!args.hwnd) throw fail('invalid_argument', 'highlight requires hwnd or off:true');
      const row = await findWindow(args.hwnd, true);
      previews.open(row);
      presentTarget(row);
      return { ok: true, hwnd: String(row.hwnd), windowId: row.windowId, previews: previews.activeHwnds() };
    }
    case 'preview': {
      if (args.off) {
        if (args.hwnd) previews.closeHwnd(args.hwnd);
        else { previews.closeAllForUser(); releaseTarget(); }
        return { ok: true, previews: previews.activeHwnds() };
      }
      if (args.hwnd || args.on) {
        let row;
        if (args.hwnd) {
          row = await findWindow(args.hwnd, true);
        } else {
          row = await rowCache();
        }
        previews.open(row);
        presentTarget(row);
        return { ok: true, previews: previews.activeHwnds() };
      }
      return { ok: true, previews: previews.activeHwnds() };
    }
    case 'status': {
      const now = Date.now();
      if (lease && lease.expiresAt <= now) lease = null;
      const cfg = getConfig();
      return {
        ok: true, pid: process.pid, port: PORT,
        engine: 'dsh-cua-native', helperReady: helper.isReady(), animatorRunning: animator.isRunning(), cursorRunning: cursor.isRunning(), cursorLastMoveMs: cursor.lastMoveMs,
        previews: previews.activeHwnds(),
        focus: animator.lastFocus || '', queue: queueDepth,
        lease: lease ? Object.assign({}, lease, { remainingMs: Math.max(0, lease.expiresAt - now) }) : null,
        policy: cfg.policy,
        gates: { takeoverAllowed: !!cfg.takeoverAllowed, mouseInjectAllowed: !!cfg.mouseInjectAllowed, keyInjectAllowed: !!cfg.keyInjectAllowed, appLaunchAllowed: cfg.appLaunchAllowed !== false },
        auditFile: AUDIT_FILE,
        uptimeSec: Math.round((now - startedAt) / 1000),
      };
    }
    default:
      throw fail('invalid_argument', `未知 action: ${action}`);
  }
}

// ---------------------------------------------------------------------------
// Policy / audit / level (metadata mirrors DSH's four tiers; our bridge defaults to balanced)
//   L4 silent:    windows, monitors, status, snapshot, screenshot, preview, get, wait, apps, handoff, window get
//   L3 background restore: click/type/key/scroll/hover/drag/invoke/setValue/paste/window ops/openUrl/focus/clipboard/launch
//   L2 foreground flash: activate/show
//   L1 system input: useSystemInput:true, takeover:true, mouse down/up (requires policy=full + switches)
// ---------------------------------------------------------------------------
// 策略表与分级/只读放行判定统一在 lib/policy.mjs（单一真源，可单测）。
function auditArgs(args) {
  const out = {};
  if (!args || typeof args !== 'object') return out;
  for (const k of ['action', 'hwnd', 'windowId', 'space', 'shotId', 'snapshotId', 'snapId', 'label', 'elementId', 'elementName', 'property', 'condition', 'op', 'state', 'format', 'mouseButton', 'key', 'url', 'timeoutMs', 'ttlMs', 'maxElements', 'maxWidth', 'maxEdge', 'fullScreen']) {
    if (args[k] !== undefined) out[k] = args[k];
  }
  if (typeof args.text === 'string') out.textLength = args.text.length;
  if (typeof args.value === 'string') out.valueLength = args.value.length;
  if (Array.isArray(args.actions)) out.steps = args.actions.length;
  if (Array.isArray(args.steps)) out.steps = args.steps.length;
  return out;
}
async function handleAction(args) {
  const action = String((args && args.action) || '').trim();
  const isBatch = Array.isArray(args && args.actions) || (action === 'sequence' && Array.isArray(args && args.steps));
  if (isBatch) return handleActionInner(args);
  const cfg = getConfig();
  const { level, door } = classifyAction(action, args);
  const started = Date.now();
  try {
    if (!action) throw fail('invalid_argument', '缺少 action');
    if (cfg.policy === 'readonly' && !readonlyAllowed(action, args)) {
      throw fail('policy_denied', `policy=readonly refuses write action '${action}'`);
    }
    if (!['readonly', 'quiet', 'balanced', 'full'].includes(cfg.policy)) throw fail('policy_denied', `unknown policy '${cfg.policy}'`);
    if (level === 1) {
      if (action === 'mouse') {
        if (!(cfg.policy === 'full' && cfg.takeoverAllowed && cfg.mouseInjectAllowed && args.takeover === true)) {
          throw fail(cfg.policy !== 'full' ? 'policy_denied' : 'mouse_inject_unavailable',
            'action=mouse needs policy=full + takeoverAllowed + mouseInjectAllowed in policy.json and explicit takeover:true (and keyInjectAllowed if applicable)');
        }
      } else if (!(cfg.policy === 'full' && cfg.takeoverAllowed && args.takeover === true)) {
        throw fail(cfg.policy !== 'full' ? 'policy_denied' : 'takeover_unavailable',
          'L1 system-input needs policy=full + takeoverAllowed in policy.json and explicit takeover:true');
      }
    }
    const resp = await handleActionInner(args);
    if (resp && typeof resp === 'object') {
      if (resp.level === undefined) resp.level = level;
      if (resp.door === undefined) resp.door = door;
    }
    if (action !== 'liveframe') auditEvent({ action, args: auditArgs(args), level, door, ok: !(resp && resp.ok === false), code: resp && resp.code, ms: Date.now() - started });
    return resp;
  } catch (e) {
    if (action !== 'liveframe') auditEvent({ action, args: auditArgs(args), level, door, ok: false, code: e.code || 'action_failed', error: String(e.message || e).slice(0, 240), ms: Date.now() - started });
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Server loop
// ---------------------------------------------------------------------------
let server = null;
let shuttingDown = false;
let shutdownPromise = null;
const startedAt = Date.now();

function shutdown(reason, opts = {}) {
  if (shutdownPromise) return shutdownPromise;
  shuttingDown = true;
  shutdownPromise = (async () => {
    log('[shutdown]', reason || '');
    try { stopFgGuard(); } catch {}
    try { if (activeBeat) { clearInterval(activeBeat); activeBeat = null; } activeRow = null; } catch {}
    const pipes = [];
    if (winenumPipe) pipes.push(winenumPipe); winenumPipe = null;
    if (nativePipe) pipes.push(nativePipe); nativePipe = null;
    for (const p of pipes) { try { p.kill(); } catch {} }
    await Promise.all(pipes.map(p => waitChildExit(p, 300)));
    try { await previews.stopAll(); } catch {}
    try { await cursor.close(); } catch {}
    try { await animator.close(); } catch {}
    try { await helper.close(); } catch {}
    try { server && server.close(); } catch {}
    try { fs.unlinkSync(PID_FILE); } catch {}
    try { flushLog(); } catch {}
    if (!opts.deferExit) setTimeout(() => process.exit(0), 10);
  })();
  return shutdownPromise;
}

let chain = Promise.resolve();
let queueDepth = 0;
let liveframeQueued = false;
function enqueue(fn) {
  queueDepth++;
  const run = () => { queueDepth = Math.max(0, queueDepth - 1); return fn(); };
  const next = chain.then(run, run);
  chain = next.catch(() => {});
  return next;
}

function startServer() {
  server = net.createServer(conn => {
    let buf = '';
    conn.setEncoding('utf8');
    conn.on('error', () => {});
    conn.on('data', chunk => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let req;
        try { req = JSON.parse(line); } catch (e) {
          conn.write(JSON.stringify({ ok: false, error: 'bad json: ' + e.message }) + '\n');
          continue;
        }
        if (req._ping) { conn.write(JSON.stringify({ ok: true, pong: true }) + '\n'); continue; }
        if (req._stop) req.action = 'stop';
        const isLive = req.action === 'liveframe';
        if (isLive) {
          // Live preview polling must not keep the bridge alive and must not queue up
          // behind slow actions: drop frames while one is already waiting.
          if (liveframeQueued) { conn.write(JSON.stringify({ ok: true, skipped: true }) + '\n'); continue; }
          liveframeQueued = true;
        } else {
          lastActivity = Date.now();
          idleHandled = false;
        }
        enqueue(async () => {
          try {
            if (req.action === 'stop') {
              // 先把 helper/animator/cursor/预览窗全部收干净并等待退出，再回复调用方；
              // 否则 wscall --stop 返回时子进程还在收尾，调用方立刻查进程会看到残留。
              await shutdown('stop action', { deferExit: true });
              try {
                await new Promise(resolve => {
                  let done = false;
                  const fin = () => { if (done) return; done = true; clearTimeout(t); resolve(); };
                  const t = setTimeout(fin, 500);
                  t.unref?.();
                  try { conn.write(JSON.stringify({ ok: true, stopped: true }) + '\n', fin); } catch { fin(); }
                });
              } catch {}
              process.exit(0);
              return;
            }
            let resp;
            try {
              resp = await handleAction(req);
            } catch (e) {
              resp = { ok: false, error: e.message || String(e), code: e.code || undefined };
              log('[action error]', req.action, e.message);
            }
            try { conn.write(JSON.stringify(resp) + '\n'); } catch {}
          } finally {
            if (isLive) liveframeQueued = false;
          }
        });
      }
    });
  });
  server.on('error', err => {
    log('[server error]', PORT, err.code || '', err.message);
    try {
      if (fs.existsSync(PID_FILE) && fs.readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) fs.unlinkSync(PID_FILE);
    } catch {}
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    try { fs.writeFileSync(PID_FILE, String(process.pid)); } catch {}
    log('[server listening]', PORT, 'pid', process.pid);
  });
  setInterval(() => {
    if (shuttingDown) return;
    const now = Date.now();
    if (!idleHandled && now - lastActivity > SOFT_IDLE_MS) {
      // 没有新请求：若当前仍处于「接管态」（activeRow 在），高光/预览/指针由心跳续着，
      // 直到桥空闲退出或显式释放；没有接管目标时才兜底清一次残留。
      idleHandled = true;
      if (!activeRow) {
        if (animator.isRunning()) animator.clear().catch(() => {});
        if (cursor.isRunning()) cursor.hide().catch(() => {});
      }
    }
    previews.cleanupIdle(now, SOFT_IDLE_MS, DETACHED_IDLE_MS);
    if (now - lastActivity > IDLE_MS) shutdown('idle');
  }, 2000);
}

// --daemon 参数保留兼容，两种启动方式行为一致（都直接监听）
startServer();

process.on('SIGINT', () => shutdown('sigint'));
process.on('SIGTERM', () => shutdown('sigterm'));