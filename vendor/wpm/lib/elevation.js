// elevation.js -- the host half of the privileged helper: identity, and the one UAC prompt.
//
// WHY THE IDENTITY IS BORN HERE. The pipe name and the HMAC token are shared by three processes -- the
// worker (which forwards), the helper (which serves), and this host (which launches the helper) -- and a
// secret that three parties need must have exactly one owner. The worker cannot hand its secret to the host
// without a protocol round trip that also has to happen BEFORE the host can start anything, so the host
// generates the pair and passes it down through the worker's environment at spawn. One generation site,
// two consumers, no handshake to get wrong.
//
// WHY A CHILD POWERSHELL FOR THE PROMPT. See src/engine/elevate.ps1: the consent dialog is answered by a
// human on unbounded time, so nothing that holds the worker's request budget may wait for it. Running the
// launcher as a child gives the host a real cancellation path (kill the launcher, no helper is left) and a
// timeout that is ours to choose rather than the worker protocol's.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

/** The pipe-name half: 16 random bytes as hex, matching [guid]::NewGuid().ToString('N')'s 32-char shape. */
export function newElevGuid() {
  return randomBytes(16).toString('hex');
}

/** The HMAC key half: 32 bytes as hex, which is the block size of SHA-256 itself. */
export function newElevToken() {
  return randomBytes(32).toString('hex');
}

/**
 * Resolve the launcher script. Lives with the engine because it is PowerShell, and a plugin whose
 * elevation entry point sits in `lib/` would be the one file a packager could plausibly drop.
 * @param {string} engineRootDir
 * @returns {string}
 */
export function elevateScript(engineRootDir) {
  return join(engineRootDir, 'elevate.ps1');
}

/**
 * Ask the owner for one elevation and wait for the helper to answer its pipe.
 *
 * Resolves -- it does not throw -- for every ORDINARY outcome: declined consent, helper that started and
 * exited, budget that ran out. Those are decisions and states the caller has to report, and a refusal that
 * arrives as a rejected promise becomes `action_failed` at the layer above, which is the vocabulary this
 * plugin reserves for "the engine never got to decide".
 *
 * @param {object} o
 * @param {string} o.powershellPath  resolved PowerShell executable (the same one the worker runs on)
 * @param {string} o.script          absolute path of elevate.ps1
 * @param {string} o.guid            pipe identity half
 * @param {string} o.token           HMAC identity half
 * @param {number} o.parentPid       the WORKER pid: the helper's lifetime is bound to it
 * @param {number} [o.timeoutMs]     kill the launcher after this; default 45s
 * @returns {Promise<{ok: boolean, reason: string, helperPid: number, waitedMs: number, raw?: string, killed?: boolean}>}
 */
export function startElevatedHelper(o) {
  const { powershellPath, script, guid, token, parentPid } = o;
  const timeoutMs = o.timeoutMs ?? 45000;
  if (!script || !existsSync(script)) {
    return Promise.resolve({ ok: false, reason: 'launcher-missing', helperPid: 0, waitedMs: 0 });
  }
  if (!parentPid || parentPid <= 0) {
    // Refusing to try is the honest answer. A helper started with no parent to watch outlives the worker
    // that authorised it and runs elevated on the desktop with nobody to kill it -- the exact artifact this
    // feature is supposed to avoid producing.
    return Promise.resolve({ ok: false, reason: 'no-worker-pid', helperPid: 0, waitedMs: 0 });
  }
  const args = [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', script,
    '-PipeGuid', String(guid),
    '-SessionToken', String(token),
    '-ParentPid', String(parentPid),
    // Inside the launcher's own budget, so the outer kill is the one that fires when the HUMAN is slow and
    // the inner one when the helper is. Two different waits, two different answers.
    '-OpenBudgetMs', String(Math.max(3000, timeoutMs - 5000)),
  ];
  const started = Date.now();
  return new Promise((resolve) => {
    /** @type {import('node:child_process').ChildProcess} */
    let child;
    try {
      child = spawn(powershellPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ ok: false, reason: 'spawn-failed', helperPid: 0, waitedMs: Date.now() - started, raw: String(/** @type {any} */ (err)?.message ?? err) });
      return;
    }
    // stdio is declared as 'pipe' above, so these are streams and not null; the casts record that
    // invariant rather than adding a dead branch, and they are the same shape lib/engine.js uses for the
    // same reason (`/** @type {import('node:child_process').ChildProcess} */`).
    const stdout = /** @type {import('node:stream').Readable} */ (child.stdout);
    const stderr = /** @type {import('node:stream').Readable} */ (child.stderr);
    let out = '';
    let errTail = '';
    let settled = false;
    /** Kill the LAUNCHER only. If the consent was already granted this can leave a helper running, and
     * that is correct: the helper is bound to the worker pid, which is still alive, so it will serve the
     * next call or idle out. Killing it from here would need the elevated token this process does not have,
     * and pretending otherwise would be a cleanup step that silently does nothing. */
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* already gone */ }
      resolve({ ok: false, reason: 'consent_timeout', helperPid: 0, waitedMs: Date.now() - started, killed: true, raw: out.trim() });
    }, timeoutMs);
    /** @param {() => void} fn @returns {void} */
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    stdout.setEncoding('utf8');
    stdout.on('data', (c) => { out += String(c); });
    stderr.setEncoding('utf8');
    stderr.on('data', (c) => { errTail += String(c).slice(0, 400); });
    child.on('error', (e) => finish(() => resolve({
      ok: false, reason: 'spawn-failed', helperPid: 0, waitedMs: Date.now() - started, raw: String(e && e.message),
    })));
    child.on('close', (code) => finish(() => {
      // LAST non-empty line, because the launcher writes exactly one answer and a stray warning line from
      // a profile or an execution-policy notice must not be parsed as the result. It is a real class of
      // failure on this host: -NoProfile removes most of it, not all.
      const line = out.split(/\r?\n/).filter((l) => l.trim().startsWith('{')).pop() ?? '';
      /** @type {any} */
      let parsed = null;
      try { parsed = line ? JSON.parse(line) : null; } catch { parsed = null; }
      if (!parsed) {
        resolve({
          ok: false, reason: code === 0 ? 'unparsable-answer' : 'launcher-failed',
          helperPid: 0, waitedMs: Date.now() - started,
          raw: (line || errTail).slice(0, 240),
        });
        return;
      }
      resolve({
        ok: parsed.ok === true,
        reason: String(parsed.reason ?? ''),
        helperPid: Number(parsed.helperPid) || 0,
        waitedMs: Number(parsed.waitedMs) || (Date.now() - started),
        raw: line,
      });
    }));
  });
}
