import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { renameWithRetry, replaceFile } from "../atomic-file.js";

/**
 * The tick's lock, `<workRoot>/tick.lock`: one tick at a time. A tick that
 * holds it writes a fresh time into it every minute and between its passes. A
 * lock whose time is ten minutes old (or more than two minutes in the future,
 * further than a clock should drift) is taken over as a dead tick's. A PC that
 * sleeps can still stop a working tick's refreshes long enough for the next
 * tick to take over: the old tick then finds its lock gone at its next
 * refresh, begins nothing more and writes no board.
 */

export const TICK_LOCK = "tick.lock";
export const TICK_LOCK_STALE_MS = 10 * 60_000;
/** A lock dated further ahead than this was not written by a clock this machine trusts. */
const CLOCK_SKEW_MS = 2 * 60_000;
const REFRESH_MS = 60_000;

const lockSchema = z.object({ pid: z.number(), at: z.iso.datetime({ offset: true }), token: z.string() });

const codeOf = (error: unknown): unknown => (error instanceof Error && "code" in error ? error.code : undefined);

function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const lockText = (token: string, at: Date): string => `${JSON.stringify({ pid: process.pid, at: at.toISOString(), token })}\n`;

/** What the work running under the lock can ask of it. */
export interface TickLockHandle {
  /** Writes a fresh time into the lock while it is still this tick's; false once another tick has it. */
  refresh(): Promise<boolean>;
  /** True once a refresh found the lock in another tick's hands. */
  isLost(): boolean;
}

/** The token in the lock file now; null when it is gone or is not a lock. Other read errors throw. */
async function tokenIn(file: string): Promise<string | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  }
  const parsed = lockSchema.safeParse(jsonOrNull(text));
  return parsed.success ? parsed.data.token : null;
}

class HeldLock implements TickLockHandle {
  private queue: Promise<boolean> = Promise.resolve(true);
  private lost = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly file: string,
    private readonly token: string,
    private readonly now: () => Date,
  ) {}

  isLost(): boolean {
    return this.lost;
  }

  /** Refreshes run one after another, so the timer's and the passes' never race each other or the release. */
  refresh(): Promise<boolean> {
    this.queue = this.queue.then(() => this.write());
    return this.queue;
  }

  private async write(): Promise<boolean> {
    if (this.lost) return false;
    try {
      if ((await tokenIn(this.file)) !== this.token) {
        this.lost = true;
        return false;
      }
      await replaceFile(this.file, lockText(this.token, this.now()));
      return true;
    } catch {
      // A read or write that failed leaves the lock as it was; the next refresh tries again.
      return true;
    }
  }

  keepFresh(refreshMs: number): void {
    this.timer = setInterval(() => {
      void this.refresh();
    }, refreshMs);
    this.timer.unref();
  }

  /** Stops the refreshes, lets the last one finish, and removes the lock only while it is still this tick's. */
  async release(): Promise<void> {
    if (this.timer !== undefined) clearInterval(this.timer);
    await this.queue;
    try {
      if ((await tokenIn(this.file)) === this.token) await rm(this.file, { force: true });
    } catch {
      // Unreadable: nothing of this tick's to remove; it goes stale.
    }
  }
}

/** Creates the lock file only if there is none ("wx"), holding this process's id, the time and a token of its own. */
async function tryCreate(file: string, now: () => Date): Promise<HeldLock | null> {
  const token = randomBytes(8).toString("hex");
  let handle;
  try {
    handle = await open(file, "wx");
  } catch (error) {
    if (codeOf(error) === "EEXIST") return null;
    throw error;
  }
  try {
    await handle.writeFile(lockText(token, now()), "utf8");
  } catch (error) {
    await handle.close();
    await rm(file, { force: true });
    throw error;
  }
  await handle.close();
  return new HeldLock(file, token, now);
}

/** The lock's text and when it was taken: its own time, or the file's time when the text cannot be read (a crash mid-write). Null once it is gone. */
async function lockTaken(file: string): Promise<{ readonly text: string; readonly at: number } | null> {
  try {
    const text = await readFile(file, "utf8");
    const parsed = lockSchema.safeParse(jsonOrNull(text));
    return { text, at: parsed.success ? Date.parse(parsed.data.at) : (await stat(file)).mtimeMs };
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  }
}

/** Puts a lock back only where no lock stands now ("wx"), never over a newer one. */
async function restoreLock(file: string, text: string): Promise<void> {
  try {
    const handle = await open(file, "wx");
    try {
      await handle.writeFile(text, "utf8");
    } finally {
      await handle.close();
    }
  } catch {
    // A newer lock stands, or the folder is unwritable: nothing is overwritten.
  }
}

/**
 * The lock, or null when another tick holds it. A stale lock is renamed to a
 * name of this tick's own, checked to be the lock that was judged stale, and
 * only then replaced. Nothing is deleted and re-created in its place, so two
 * ticks that both find it stale cannot both win. If another tick took it over
 * between the look and the rename, its lock is put back where no newer one
 * stands; if one does, that tick finds its lock gone at its next refresh and
 * stops. The renamed file never stays behind.
 */
async function acquire(file: string, now: () => Date): Promise<HeldLock | null> {
  const fresh = await tryCreate(file, now);
  if (fresh !== null) return fresh;
  let held;
  try {
    held = await lockTaken(file);
  } catch {
    return null; // it cannot be read just now: stand aside this time
  }
  if (held === null) return tryCreate(file, now);
  const age = now().getTime() - held.at;
  if (age < TICK_LOCK_STALE_MS && -age <= CLOCK_SKEW_MS) return null;
  const aside = `${file}.stale-${randomBytes(6).toString("hex")}`;
  try {
    await renameWithRetry(file, aside);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return tryCreate(file, now);
    throw error;
  }
  const moved = await readFile(aside, "utf8").catch(() => null);
  if (moved !== held.text) {
    if (moved !== null) await restoreLock(file, moved);
    await rm(aside, { force: true });
    return null;
  }
  await rm(aside, { force: true });
  return tryCreate(file, now);
}

/**
 * Runs `fn` holding `<workRoot>/tick.lock`, or returns "busy" having touched
 * nothing when another tick holds it. While `fn` runs the lock's time is
 * refreshed every `refreshMs` (a minute by default); `fn` may refresh it
 * itself and learn whether it still holds it.
 */
export async function withTickLock<T>(workRoot: string, now: () => Date, fn: (lock: TickLockHandle) => Promise<T>, options: { readonly refreshMs?: number } = {}): Promise<T | "busy"> {
  await mkdir(workRoot, { recursive: true });
  const lock = await acquire(path.join(workRoot, TICK_LOCK), now);
  if (lock === null) return "busy";
  lock.keepFresh(options.refreshMs ?? REFRESH_MS);
  try {
    return await fn(lock);
  } finally {
    await lock.release();
  }
}
