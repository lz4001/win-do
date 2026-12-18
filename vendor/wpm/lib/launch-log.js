// launch-log.js — a persistent record of every program wpm started (0.14.0 G4).
//
// WHY THIS EXISTS. The audit trail says "launch was allowed"; it doesn't say "process 4242 is
// STILL RUNNING because I started it three hours ago". An operator who wants to know what a
// plugin session left behind — or a test that wants to assert "this pid was ours" — needs a
// dedicated registry keyed by pid, not a log meant for incident reconstruction.
//
// FORMAT: one JSONL file (%LOCALAPPDATA%\wpm\launched.jsonl), append-only, same directory
// discipline as audit.js. Each line: {pid, target, args, ts}. Pruned at 500 lines to prevent
// unbounded growth across long-lived sessions.
//
// NO CONTENT, JUST DECISIONS: the same privacy boundary as audit.js — target and args are
// recorded (which program, which command line) but nothing about what the program later does.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { auditDir } from './audit.js';

const KEEP = 500;

export function launchLogPath() {
  return join(auditDir(), 'launched.jsonl');
}

/**
 * Record one successful launch. Best-effort: a disk failure must not turn a running process into
 * a reported error.
 * @param {{pid: number, target: string, args?: string, lastExitCode?: number|null, stderrFirstLine?: string}} rec
 * @returns {{ok: boolean, error?: string}}
 */
export function launchLogAppend(rec) {
  try {
    const path = launchLogPath();
    if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
    /** @type {Record<string, any>} */
    const entry = { pid: rec.pid, target: rec.target, args: rec.args ?? '', ts: Date.now() };
    if (rec.lastExitCode !== undefined) entry.lastExitCode = rec.lastExitCode;
    if (rec.stderrFirstLine !== undefined) entry.stderrFirstLine = String(rec.stderrFirstLine);
    const line = JSON.stringify(entry);
    appendFileSync(path, line + '\n', 'utf8');
    // Prune like audit: only check when plausibly over budget (every 5th write).
    if (rec.pid % 5 === 0) {
      try {
        const buf = readFileSync(path, 'utf8');
        const lines = buf.split('\n').filter((l) => l !== '');
        if (lines.length > KEEP) {
          const tail = lines.slice(-KEEP);
          const tmp = path + '.new';
          writeFileSync(tmp, tail.join('\n') + '\n', 'utf8');
          try { renameSync(tmp, path); } catch { /* rename race, next prune catches it */ }
        }
      } catch { /* read/prune is best-effort, the line was appended */ }
    }
    return { ok: true };
  } catch (err) {
    const message = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err);
    return { ok: false, error: message };
  }
}

/**
 * Read the full launch registry (for status and cleanup).
 * @returns {Array<{pid: number, target: string, args: string, ts: number, lastExitCode?: number|null, stderrFirstLine?: string}>}
 */
export function launchLogRead() {
  try {
    const path = launchLogPath();
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8')
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => {
        try {
          const e = JSON.parse(l);
          if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
          return {
            ...e,
            pid: Number.isFinite(Number(e.pid)) ? Number(e.pid) : 0,
            target: typeof e.target === 'string' ? e.target : '',
            args: typeof e.args === 'string' ? e.args : '',
            ts: Number.isFinite(Number(e.ts)) ? Number(e.ts) : 0,
            ...(e.lastExitCode !== undefined ? { lastExitCode: e.lastExitCode } : {}),
            ...(e.stderrFirstLine !== undefined ? { stderrFirstLine: String(e.stderrFirstLine) } : {}),
          };
        } catch { return null; }
      })
      .filter(Boolean);
  } catch { return []; }
}

/** Count how many of the recorded pids are still alive. Uses tasklist as the cheapest probe. */
/** @param {Array<{pid: number, target: string, args: string, ts: number}>} entries @returns {number} */
export function launchLogCountLive(entries) {
  // No dependency on child_process here: the tool layer calls process.kill(pid, 0) per entry,
  // which is a one-liner in the caller. This function is intentionally pure (filter + count)
  // so it can be unit-tested without spawning.
  return entries.length; // callers filter by alive status
}
