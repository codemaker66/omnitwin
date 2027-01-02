import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";

/**
 * The lock a booking holds from its look at the ledger to its line, so two
 * windows booking one session at the same moment (a collect --book and the
 * launcher that followed it, say) cannot both find no line and both write one.
 *
 * It is a file beside the ledger, `<ledger>.lock`, held for a few milliseconds
 * and never across a wait. Everything here is synchronous, as the booking is: a
 * signal handler then never runs while the lock is held or waited for. Other
 * writers to the ledger need not take it: an appended line is never lost, and
 * they book other sessions.
 */

/** A lock older than this was left by a process that was killed while it held it, and is taken over. */
export const LOCK_STALE_MS = 5_000;
/** How long `collect --book` waits, past LOCK_STALE_MS: a lock left behind is always taken over within it. */
export const COLLECT_LOCK_WAIT_MS = 8_000;
/** How long a run that has spent waits before it writes its line without the lock. */
export const RUN_LOCK_WAIT_MS = 3_000;
/** The same for the booking at a second stop signal or a closed window, which has about five seconds in all. */
export const AT_ONCE_LOCK_WAIT_MS = 1_000;
const LOCK_POLL_MS = 15;

export function lockFileOf(ledgerFile: string): string {
  return `${ledgerFile}.lock`;
}

function codeOf(error: unknown): string {
  return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "";
}

/** What a file that exists, or is just being removed, answers on Windows, Linux or macOS. */
const BUSY: ReadonlySet<string> = new Set(["EEXIST", "EPERM", "EACCES", "EBUSY"]);

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Makes `file` holding `token`; false when it exists (or Windows is still removing it). */
function make(file: string, token: string): boolean {
  let fd: number;
  try {
    fd = openSync(file, "wx");
  } catch (error) {
    if (BUSY.has(codeOf(error))) return false;
    throw error;
  }
  try {
    writeSync(fd, token);
  } catch (error) {
    closeSync(fd);
    remove(file);
    throw error;
  }
  closeSync(fd);
  return true;
}

/** Whether `file` is there and older than LOCK_STALE_MS. One dated ahead of this machine's clock never is. */
function isStale(file: string): boolean {
  try {
    return Date.now() - statSync(file).mtimeMs > LOCK_STALE_MS;
  } catch {
    return false;
  }
}

function remove(file: string): void {
  // Windows refuses for a moment while a virus scanner, say, has the file open; one that stays is stale in LOCK_STALE_MS.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      unlinkSync(file);
      return;
    } catch (error) {
      if (!BUSY.has(codeOf(error))) return;
      pause(LOCK_POLL_MS);
    }
  }
}

/**
 * Removes a stale lock. Only one process does at a time, and it looks again
 * once it is that one: otherwise a second could remove the lock that the first
 * has just taken in the stale one's place.
 */
function clearStale(lock: string, token: string): void {
  const clearing = `${lock}.clearing`;
  if (isStale(clearing)) remove(clearing);
  if (!make(clearing, token)) return;
  try {
    if (isStale(lock)) remove(lock);
  } finally {
    remove(clearing);
  }
}

/**
 * Runs `work` while this process holds the ledger's lock, and lets go. When
 * the lock is not free within `waitMs`, or cannot be made, `work` runs all the
 * same with `held` false: what then is for it to say. `work` must have written
 * its line by the time it returns.
 */
export function underLedgerLock<T>(ledgerFile: string, waitMs: number, work: (held: boolean) => T): T {
  const lock = lockFileOf(ledgerFile);
  const token = `${String(process.pid)} ${randomUUID()}`;
  const until = performance.now() + waitMs;
  const take = (): boolean => {
    try {
      for (;;) {
        if (make(lock, token)) return true;
        if (performance.now() >= until) return false;
        if (isStale(lock)) clearStale(lock, token);
        else pause(LOCK_POLL_MS);
      }
    } catch {
      // No folder, a full disk: the ledger's own read or write says it better.
      return false;
    }
  };
  const held = take();
  try {
    return work(held);
  } finally {
    if (held && holds(lock, token)) remove(lock);
  }
}

/** Whether the lock is still this process's: one held past LOCK_STALE_MS (a machine put to sleep) may have been taken over. */
function holds(lock: string, token: string): boolean {
  try {
    return readFileSync(lock, "utf8") === token;
  } catch {
    return false;
  }
}

/** Why a booking that must not go on without the lock did not get it, and what to do. */
export function lockRefusal(ledgerFile: string): string {
  const lock = lockFileOf(ledgerFile);
  return existsSync(lock)
    ? `another window is booking in this ledger (${lock} exists); nothing was booked. Run the command again; if no other launcher is open, delete that file first`
    : `the ledger's lock file ${lock} could not be made; nothing was booked. Check that its folder can be written to, and run the command again`;
}
