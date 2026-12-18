// engine.js — the sidecar client: one long-lived PowerShell worker, driven over JSON lines.
//
// WHY THE WORKER EXISTS AT ALL. The engine (src/engine/*.ps1) is PowerShell because the OS APIs it
// needs -- UIA COM, GetGUIThreadInfo, AttachThreadInput -- are cheapest there and cost zero install
// (findings.md TS-1). But UIA wants an STA apartment and a PowerShell process cannot both host that
// apartment and stay responsive while blocking on stdin. So the worker owns the apartment and the
// line protocol, and this file owns the process lifetime. Same division the sibling competitor
// measured to work.
//
// WHAT THIS FILE IS RESPONSIBLE FOR, and each one is a failure already seen in this repo or in the
// ecosystem:
//   * LAZY START. Spawning PowerShell + Add-Type + assembly load on plugin load would put that cost
//     in the host's boot path for a tool nobody has called yet. First call pays; nobody else does.
//   * BOUNDED RESTARTS, THEN AN HONEST REFUSAL. A crashed worker must not become a permanently-dead
//     tool that reports nothing, and it must not become an infinite respawn loop either: the
//     `restarts` counter is capped by `maxRestarts` (0.11.0), and past the cap the client refuses
//     with the `worker_wedged` code instead of spawning yet another process that is likely to die
//     the same way. Before 0.11.0 the counter existed but nobody read it — the G3 defect: every
//     call against a wedging worker paid the full timeout again, forever, invisibly.
//   * NO SILENT STALL. Every request has a deadline. A worker that stops answering (STA thread
//     wedged inside a cross-process SendMessage is the realistic case) would otherwise leave the
//     model waiting forever with no diagnostic.
//   * STDOUT IS THE PROTOCOL AND NOTHING ELSE. A stray line means a broken parse; the reader
//     therefore keeps only lines that parse as an object with an `id`, and preserves everything else
//     as diagnostics rather than throwing it away.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The same latch path the engine computes: %LOCALAPPDATA%\wpm\takeover-abort.<worker pid>.
 * One function knows where, shared by both host halves (0.11.0): the cancellation arm in
 * lib/index.js writes it while the worker is meant to keep running, and the timeout arm below
 * writes it immediately before killing the worker. A path kept in two files is a path that
 * eventually points at two different files.
 * @param {number|string} pid @returns {string}
 */
export function abortLatchPath(pid) {
  const base = process.env.LOCALAPPDATA || tmpdir();
  return join(base, 'wpm', `takeover-abort.${pid}`);
}

/** Absolute path of the engine directory shipped inside the package. */
export function engineRoot(from = HERE) {
  return resolve(from, '..', 'src', 'engine');
}

/** Resolve the worker script for this package. */
export function workerScript(from = HERE) {
  return join(engineRoot(from), 'worker.ps1');
}

/**
 * Locate a PowerShell executable. Windows PowerShell 5.1 is the floor: it ships with Windows, it has
 * UIAutomationClient, and it needs no installation — which is the project's only citable difference
 * against competitors that require uv/Python or an MSVC runtime (findings.md TS-1). pwsh is accepted
 * when the operator points at it, because it is a superset for these calls.
 * @param {string} [explicitPath]
 * @param {Record<string, string|undefined>} [env]
 * @returns {string}
 */
export function resolvePowerShell(explicitPath, env = process.env) {
  if (explicitPath && existsSync(explicitPath)) return explicitPath;
  const win = env.SystemRoot ? join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '';
  if (win && existsSync(win)) return win;
  return 'powershell.exe';
}

/**
 * A refusing-or-answering client for one worker process.
 *
 * Deliberately not an EventEmitter: there is exactly one consumer (the tool), and a second listener
 * surface would make "who restarts the worker" ambiguous.
 */
export class WorkerClient {
  /**
   * @param {object} options
   * @param {string} [options.powershellPath]
   * @param {string} [options.script]
   * @param {number} [options.requestTimeoutMs]
   * @param {number} [options.queueTimeoutMs]
   * @param {number} [options.maxRestarts]
   * @param {(line: string) => void} [options.onStderr]
   * @param {(info: {restarted: boolean, code: number|null, signal: string|null}) => void} [options.onExit]
   * @param {(info: {pid: number, action: any}) => void} [options.onTimeoutKill]
   */
  constructor(options = {}) {
    this.powershellPath = resolvePowerShell(options.powershellPath);
    this.script = options.script ?? workerScript();
    this.requestTimeoutMs = options.requestTimeoutMs ?? 20000;
    // 0.12.0 G4: WAITING for the worker and being IGNORED by it are different failures, and one
    // deadline cannot describe both. Queue time past this bound is refusal `engine_busy` (retry
    // later, the worker is fine); only a SILENT in-flight request earns the kill.
    this.queueTimeoutMs = options.queueTimeoutMs ?? 5000;
    this.maxRestarts = options.maxRestarts ?? 3;
    this.onStderr = options.onStderr ?? (() => {});
    this.onExit = options.onExit ?? (() => {});
    this.onTimeoutKill = options.onTimeoutKill ?? (() => {});

    /** @type {import('node:child_process').ChildProcess | null} */
    this.child = null;
    /** Pending requests keyed by id. With the 0.12.0 FIFO exactly one entry is ever in flight;
     * the map stays the id->entry index the stdout reader resolves answers against. */
    this.pending = new Map();
    this.seq = 0;
    // 0.12.0 G4: the worker is a single serial loop (worker.ps1 reads one line, answers, reads
    // the next), so concurrent requests are NOT actually concurrent -- before this they just
    // queued inside stdin while each caller's own deadline ran from its WRITE moment. A slow
    // action therefore used to kill the worker on a QUEUED request's timeout and take the
    // in-flight normal call down with it (F5). The chain makes queueing explicit: one request
    // is in flight at a time, its timer starts when it is actually written, and everything
    // else waits with observable depth (busyness()).
    /** @type {Promise<void>} */
    this.queueTail = Promise.resolve();
    this.queueDepth = 0;   // requests waiting for the in-flight one to finish
    this.inFlight = false; // true while a request is written and awaiting its answer
    this.lastActionAt = 0; // ms epoch of the last written action (0 = none this process)
    // 0.26.0: WHICH action that was. The status line answers "may I retry?" with one word, and the
    // word depends on the action -- so the name has to travel with the timestamp or the answer would
    // be a guess about the most recent call. Empty until the first action.
    this.lastActionName = '';
    /** Set once the worker has been started, so a restart is distinguishable from a first start. */
    this.started = false;
    this.restarts = 0;
    /** Last worker exit facts (0.36.0): read by status and the launch log, never inferred. */
    /** @type {{code: number|null, signal: string|null, stderrLast: string} | null} */
    this.lastExit = null;
    // ---- 0.22.0 the elevation identity, regenerated on EVERY spawn --------------------------------
    // The pipe name and the HMAC key are how a High-IL helper is addressed, and a helper is bound to the
    // worker pid that consented it. Reusing one identity across a worker restart would let a new worker
    // reach a helper whose parent is dead -- it is still within that helper's exit window, and it still
    // holds a token this process did not just issue. A fresh pair per spawn makes an orphaned helper
    // unreachable by construction rather than by timing, which is the difference between a guarantee and a
    // race that usually goes the right way. The cost is one extra UAC consent after a restart, and a
    // restart means the worker was dying anyway.
    this.elevGuid = '';
    this.elevToken = '';
    /** Last stderr lines, kept because a worker that dies usually explains itself there. */
    /** @type {string[]} */
    this.stderrTail = [];
    this.buffer = '';
  }

  get alive() {
    return this.child !== null && this.child.exitCode === null && !this.child.killed;
  }

  /**
   * The worker's pid, or 0 when it is not running. The elevated helper binds its lifetime to THIS number
   * (it polls for the parent and exits when the parent is gone), so "who owns the privileged process" has
   * one answer and it is readable rather than inferred.
   * @returns {number}
   */
  get workerPid() {
    return this.child && this.child.pid ? this.child.pid : 0;
  }

  /**
   * Client-side queue snapshot (0.12.0). These facts live HERE, not in the worker: a busy worker
   * cannot answer a question about its own busyness, and "was anything queued behind the call I
   * just made" is exactly what turns a slow stretch into a diagnosable one. 0 = never happened.
   * @returns {{workerBusy: boolean, queueDepth: number, lastActionAgeMs: number, lastAction: string}}
   */
  busyness() {
    return {
      workerBusy: this.inFlight,
      queueDepth: this.queueDepth,
      lastActionAgeMs: this.lastActionAt ? Date.now() - this.lastActionAt : 0,
      lastAction: this.lastActionName || '',
    };
  }

  /**
   * Record the fields a died worker leaves behind. Pure state write, separated from the child-process
   * event so the tri-state diagnosis can be unit-tested without spawning PowerShell.
   * @param {number|null} code @param {string|null} signal
   * @returns {{code: number|null, signal: string|null, stderrLast: string}}
   */
  recordExit(code, signal) {
    const stderrLast = this.stderrTail.length ? this.stderrTail[this.stderrTail.length - 1] : '';
    this.lastExit = { code: code ?? null, signal: signal ?? null, stderrLast };
    return this.lastExit;
  }

  /**
   * Start the worker if it is not running. Costs one PowerShell launch on first call; a no-op
   * afterwards. Throws if the script is missing, because a missing engine is a broken install and
   * pretending otherwise would surface as a confusing refusal later. Throws a `worker_wedged`
   * refusal once the restart cap is reached (0.11.0) — the restart counter only means something
   * if the boundary it draws is actually enforced here.
   */
  start() {
    if (this.alive) return this;
    // The G3 fix. A worker that dies after having already been restarted maxRestarts times is
    // wedged by any measure this product can make from the host; spawning another copy would buy
    // the caller one more timeout on a process that keeps dying, and the audit trail would not
    // show which attempt number this was. Refuse with a code instead — the message carries the
    // count because the count IS the diagnosis.
    if (this.started && this.restarts >= this.maxRestarts) {
      const err = new Error(
        `engine worker will not be restarted again: it has died ${this.restarts}/${this.maxRestarts} restart-allowed times; no action was attempted. Next step is human: read the worker stderr tail in the plugin log (a wedging UIA target or a broken install both end here), not another retry`,
      );
      /** @type {any} */
      (err).refusal = 'worker_wedged';
      throw err;
    }
    if (!existsSync(this.script)) {
      throw new Error(`dsh-windows-parallel-mcp: engine worker not found at ${this.script}`);
    }
    const args = [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA',
      '-File', this.script,
    ];
    this.elevGuid = randomBytes(16).toString('hex');
    this.elevToken = randomBytes(32).toString('hex');
    const child = spawn(this.powershellPath, args, {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      // The identity travels as environment, not as a protocol frame: a request line is written into the
      // audit log and, in a debugging mode, into the stderr tail -- a secret must not have a path into
      // either. Environment is inherited by the helper this worker's CONSENT starts only through the
      // explicit command line in elevate.ps1, never implicitly.
      env: { ...process.env, WPM_ELEV_GUID: this.elevGuid, WPM_ELEV_TOKEN: this.elevToken },
    });
    this.child = child;
    this.buffer = '';
    this.stderrTail = [];

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => this.#onStdout(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (!line.trim()) continue;
        this.stderrTail.push(line);
        if (this.stderrTail.length > 40) this.stderrTail.shift();
        this.onStderr(line);
      }
    });
    child.on('error', (err) => this.#failAll(`worker failed to start: ${err.message}`));
    child.on('exit', (code, signal) => {
      const wasStarted = this.started;
      this.recordExit(code, signal);
      this.child = null;
      // An exit with outstanding requests is a crash from the caller's point of view, and each of
      // those callers is told so with the worker's own last words attached -- a bare 'worker
      // exited' would send the reader looking in the wrong place.
      this.#failAll(this.#exitMessage(code, signal));
      if (wasStarted) {
        this.restarts += 1;
        this.onExit({ restarted: true, code, signal });
      }
    });
    this.started = true;
    return this;
  }

  /**
   * @param {number|null} code
   * @param {string|null} signal
   * @returns {string}
   */
  #exitMessage(code, signal) {
    const tail = this.stderrTail.length ? ` :: ${this.stderrTail.slice(-3).join(' | ')}` : '';
    return `engine worker exited (code=${code ?? 'null'} signal=${signal ?? 'null'})${tail}`;
  }

  /** @param {string} chunk */
  #onStdout(chunk) {
    this.buffer += chunk;
    let idx;
    // Only complete lines are protocol. A partial line stays buffered: JSON split across chunks is
    // normal, and parsing the fragment would produce a spurious malformed-response error.
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const raw = this.buffer.slice(0, idx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(idx + 1);
      if (!raw.trim()) continue;
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        // Not protocol. Keep it as a diagnostic instead of teaching the caller a fake failure.
        this.stderrTail.push(`[unparsed stdout] ${raw}`);
        continue;
      }
      if (!msg || typeof msg !== 'object' || !('id' in msg)) {
        this.stderrTail.push(`[stdout without id] ${raw}`);
        continue;
      }
      const entry = this.pending.get(String(msg.id));
      if (!entry) continue; // a late answer for a request that already timed out
      this.pending.delete(String(msg.id));
      clearTimeout(entry.timer);
      entry.resolve(msg);
    }
  }

  /** @param {string} reason */
  #failAll(reason) {
    // A dead worker answers nothing, so whatever was in flight is over: the flag must not stay
    // true until the next timeout wraps a perfectly healthy restart.
    this.inFlight = false;
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  /**
   * Write one already-started request and await its response envelope. Only ever called from
   * inside the FIFO chain, so `id`/`line` are minted by request() before queueing.
   * @param {string} id @param {string} line @param {string} [action] name only, for the kill audit
   * @returns {Promise<any>}
   */
  #send(id, line, action) {
    const child = /** @type {import('node:child_process').ChildProcess} */ (this.child);
    return new Promise((resolvePromise, rejectPromise) => {
      this.inFlight = true;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        // The worker is presumed wedged. It is killed rather than left running: a wedged STA thread
        // inside a cross-process wait will not recover, and the next call deserves a clean process.
        // Restart is bounded by the `restarts` counter read by the tool layer.
        // 0.11.0 G7: a bare kill leaves the wedge half-cleaned. Arm the latch FIRST -- a loop that
        // is only half-stuck still polls it and unwinds (cursor restored, takeover accounted), which
        // kill() alone never does -- and tie the file's lifetime to the process: an orphaned
        // takeover-abort.<pid> whose number gets recycled would abort an unrelated worker's
        // takeover with nobody remembering we wrote it.
        const pid = child.pid ?? 0;
        const latch = pid ? abortLatchPath(pid) : '';
        if (latch) {
          try {
            mkdirSync(dirname(latch), { recursive: true });
            writeFileSync(latch, 'abort', 'utf8');
            child.once('exit', () => { try { rmSync(latch, { force: true }); } catch { /* best effort; start() re-arms on the next wedge */ } });
          } catch { /* a latch the disk refuses still dies by kill */ }
        }
        rejectPromise(new Error(
          `engine worker did not answer within ${this.requestTimeoutMs} ms (action=${action}); the worker was killed and will be restarted on the next call`,
        ));
        try { child.kill(); } catch { /* already gone */ }
        try { this.onTimeoutKill({ pid, action }); } catch { /* audit is best-effort by design */ }
      }, this.requestTimeoutMs);
      this.pending.set(id, {
        resolve: (/** @type {any} */ msg) => { this.inFlight = false; resolvePromise(msg); },
        reject: (/** @type {any} */ err) => { this.inFlight = false; rejectPromise(err); },
        timer,
      });
      // The cast sits at the call site rather than in a `const stdin = ...` line so the emitted
      // JavaScript keeps exactly the statements it had: this file's shape is reviewed as a document,
      // and a typing exercise is not allowed to restructure it. `stdin` is `Writable | null` upstream
      // but this class always spawns with stdio 'pipe'.
      /** @type {import('node:stream').Writable} */ (child.stdin).write(line, 'utf8', (err) => {
        if (!err) return;
        this.pending.delete(id);
        clearTimeout(timer);
        this.inFlight = false;
        rejectPromise(new Error(`could not write to the engine worker: ${err.message}`));
      });
    });
  }

  /**
   * Send one request and await its response object. Resolves with the whole envelope, so the caller
   * decides what a refusal means; this layer never turns a refusal into an exception.
   *
   * 0.12.0 G4: the write goes through a FIFO chain -- with a serial worker a second concurrent
   * request could only ever wait in the stdin buffer, so making that wait explicit costs nothing
   * and buys two things: the request deadline now starts when the line is actually written (not
   * when an earlier call started to hog the STA thread), and the wait is observable via
   * busyness(). `abort` bypasses the queue by design: it is the request sent WHILE a slow action
   * is in flight, and a queue-jumping abort is the whole cancellation story (the worker polls the
   * latch file as the belt-and-braces channel -- see armAbort in lib/index.js).
   * @param {any} payload
   * @returns {Promise<any>}
   */
  request(payload) {
    if (payload?.action === 'abort') {
      // Written against whatever child exists right now; start() would only wait for the cap check.
      try {
        this.start();
      } catch (err) {
        return Promise.reject(err);
      }
      const id = String(++this.seq);
      return this.#send(id, JSON.stringify({ id, ...payload }) + '\n', payload?.action).catch((err) => {
        // Fire-and-forget caller (lib/index.js armAbort); keep the rejection handled.
        void err;
      });
    }
    const bus = this.busyness();
    if (!bus.workerBusy) { this.lastActionAt = Date.now(); this.lastActionName = String(payload?.action || ''); }
    this.queueDepth += 1;
    const enqueuedAt = Date.now();
    let dequeued = false;
    let abandoned = false; // caller left via the queue deadline -- never write the stale request
    /** @type {(err: any) => void} */
    let rejectOuter = () => {};
    const task = this.queueTail.then(() => {
      dequeued = true;
      this.queueDepth -= 1;
      if (abandoned) {
        // The caller was refused with engine_busy; sending now would execute an action nobody is
        // waiting for -- a click that lands after its own deadline is the G1 disease returned.
        const err = new Error('request abandoned at its queue deadline; it was never sent');
        /** @type {any} */
        (err).refusal = 'engine_busy';
        throw err;
      }
      this.start();
      const id = String(++this.seq);
      return this.#send(id, JSON.stringify({ id, ...payload }) + '\n', payload?.action);
    });
    // The queue deadline is its OWN timer (0.12.0): the request-timeout arm above starts only when
    // the line is actually written, so before this split a long legitimate action made every
    // waiting caller kill the worker -- "busy" was reported as "broken", and the in-flight call
    // died with it. clearImmediate-equivalent via the dequeued flag: a request that reached its
    // turn is now governed by requestTimeoutMs alone.
    const queueTimer = setTimeout(() => {
      if (dequeued) return;
      abandoned = true;
      this.queueDepth -= 1;
      const err = new Error(
        `engine worker is busy: this request waited ${Date.now() - enqueuedAt} ms behind an in-flight action (queueTimeoutMs=${this.queueTimeoutMs}) and was never sent. Nothing was executed and the worker was NOT killed -- retry later, or read action=status (workerBusy/queueDepth) to see what is holding the serial loop`,
      );
      /** @type {any} */
      (err).refusal = 'engine_busy';
      rejectOuter(err);
    }, this.queueTimeoutMs);
    // The caller sees whichever settles first: its own turn's answer, or the queue deadline.
    // Once answered the other path is inert -- a timed-out caller must not resurrect when the
    // abandoned slot eventually runs, and a resolved answer must not be followed by a stray
    // rejection. `task` keeps its chain slot either way (the FIFO drains regardless).
    const out = new Promise((resolvePromise, rejectPromiseOuter) => {
      let settled = false;
      rejectOuter = (/** @type {any} */ err) => {
        if (settled) return;
        settled = true;
        clearTimeout(queueTimer);
        rejectPromiseOuter(err);
      };
      task.then(
        (/** @type {any} */ msg) => { if (!settled) { settled = true; clearTimeout(queueTimer); resolvePromise(msg); } },
        (/** @type {any} */ err) => { rejectOuter(err); },
      );
    });
    // The chain must survive a rejected request: swallow the failure once for sequencing purposes
    // and let the caller-facing promise above carry the original error.
    this.queueTail = task.then(() => {}, () => {});
    return out;
  }

  /** Clean shutdown: close stdin (the worker exits its read loop), then make sure it is gone. */
  async dispose() {
    const child = this.child;
    this.child = null;
    this.#failAll('engine worker disposed');
    if (!child) return;
    // Cast at the call site, not into a `const`: same reason as in request() -- the statements here
    // must stay exactly what they are. `stdin` is `Writable | null` upstream; this class always
    // spawns with stdio 'pipe', so the cast states the invariant instead of adding a dead branch.
    try { /** @type {import('node:stream').Writable} */ (child.stdin).end(); } catch { }
    // The `@param` hint is what TS2810 asks for under checkJs: it wants "this resolve may be called
    // with no argument" stated, because the promise never carries a value. Documentation only -- the
    // emitted JavaScript is byte-identical to the unhinted form.
    await new Promise(/** @param {(value?: void) => void} done */ (done) => {
      const t = setTimeout(() => { try { child.kill(); } catch { } done(); }, 1500);
      child.once('exit', () => { clearTimeout(t); done(); });
    });
  }
}
