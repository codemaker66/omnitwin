import { open, readFile } from "node:fs/promises";
import { z } from "zod";
import { localDay } from "./measures.js";

/**
 * The night shift's money record, version 2. Every job reserves its budget
 * before it starts and settles at the platform's figure when it ends, so jobs
 * running side by side cannot all pass the same spending check. Amounts are
 * integer cents. Under-counting is the failure that matters: whenever a line
 * is unclear, the sums below count more, never less.
 *
 * The file is the shift's own, `<workRoot>/ledger.jsonl` (R20), never the
 * ledger the older lanes share through src/sandbox/credit-ledger.ts. A line in
 * that older format is still read, as a settle in the pot "legacy", cycle
 * "legacy": spend is spend, but it never counts against a live cycle. An old
 * line marked `costKnown: false` (no final cost could be read, so it holds the
 * whole budget or more) stays marked unknown.
 */

const text = z.string().min(1);
const cents = z.number().int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
const common = { v: z.literal(2), ts: timestamp, pot: text, cycle: text, job: text };

const reserveSchema = z.strictObject({ ...common, kind: z.literal("reserve"), amountCents: cents });
const settleSchema = z.strictObject({
  ...common,
  kind: z.literal("settle"),
  sessionId: z.string().nullable(),
  costCents: cents,
  costKnown: z.boolean(),
  model: z.string(),
  requests: cents,
  inputTokens: cents,
  outputTokens: cents,
});
const releaseSchema = z.strictObject({ ...common, kind: z.literal("release") });
const lineSchema = z.discriminatedUnion("kind", [reserveSchema, settleSchema, releaseSchema]);

/**
 * A line with no `v`: the minimal spend line every lane writes, plus the
 * optional fields this lane's own old lines carry. The time must be one a Date
 * can read, or the line could not be placed on a day and would hide spend.
 */
const legacySchema = z.object({
  ts: z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), "not a readable time"),
  lane: z.string(),
  job: z.string(),
  costUsd: z.number().nonnegative(),
  model: z.string().optional(),
  requests: z.number().optional(),
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  batchId: z.string().nullable().optional(),
  costKnown: z.literal(false).optional(),
});

/** The pot and cycle every old-format line is read into. */
export const LEGACY = "legacy";

export type LedgerLine =
  | { readonly v: 2; readonly kind: "reserve"; readonly ts: string; readonly pot: string; readonly cycle: string; readonly job: string; readonly amountCents: number }
  | { readonly v: 2; readonly kind: "settle"; readonly ts: string; readonly pot: string; readonly cycle: string; readonly job: string; readonly sessionId: string | null; readonly costCents: number; readonly costKnown: boolean; readonly model: string; readonly requests: number; readonly inputTokens: number; readonly outputTokens: number }
  | { readonly v: 2; readonly kind: "release"; readonly ts: string; readonly pot: string; readonly cycle: string; readonly job: string };

export interface Ledger {
  readonly lines: readonly LedgerLine[];
  /** Lines that parse as neither version: a crash mid-write, a hand edit, another lane's mistake. */
  readonly badLines: number;
}

function parseLine(raw: string): LedgerLine | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value === "object" && value !== null && "v" in value) {
    const parsed = lineSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  }
  const legacy = legacySchema.safeParse(value);
  if (!legacy.success) return null;
  const old = legacy.data;
  return {
    v: 2,
    kind: "settle",
    ts: old.ts,
    pot: LEGACY,
    cycle: LEGACY,
    job: old.job,
    sessionId: old.batchId ?? null,
    costCents: Math.round(old.costUsd * 100),
    costKnown: old.costKnown !== false,
    model: old.model ?? "unknown",
    requests: old.requests ?? 0,
    inputTokens: old.inputTokens ?? 0,
    outputTokens: old.outputTokens ?? 0,
  };
}

/** A missing file is an empty ledger; one bad line is counted, not fatal. */
export async function readLedger(file: string): Promise<Ledger> {
  let content: string;
  try {
    content = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return { lines: [], badLines: 0 };
    throw error;
  }
  const lines: LedgerLine[] = [];
  let badLines = 0;
  for (const raw of content.split("\n")) {
    if (raw.trim() === "") continue;
    const line = parseLine(raw);
    if (line === null) badLines += 1;
    else lines.push(line);
  }
  return { lines, badLines };
}

/**
 * Validates, then writes exactly one line ending in a newline, flushed to the
 * disk before it returns: the shift acts on a line as soon as it is written (a
 * job is saved as reserved after its reserve line), so a power cut must not
 * take the line and leave what was done on it. A crash can leave the file
 * ending in a half-written line; a newline goes first so the new line is never
 * glued onto it. The broken line then stays one bad line.
 */
export async function appendLedger(file: string, line: LedgerLine): Promise<void> {
  const json = JSON.stringify(lineSchema.parse(line));
  const handle = await open(file, "a+");
  try {
    const { size } = await handle.stat();
    let lead = "";
    if (size > 0) {
      const last = Buffer.alloc(1);
      await handle.read(last, 0, 1, size - 1);
      if (last[0] !== 0x0a) lead = "\n";
    }
    await handle.appendFile(`${lead}${json}\n`, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export interface Commitment {
  readonly pot: string;
  readonly cycle: string;
  /** The job the line names. */
  readonly job: string;
  readonly ts: string;
  readonly cents: number;
  /** A reservation no settle or release has closed yet (money in flight), not a settled cost. */
  readonly open: boolean;
}

/** Job -> its reservation still open, by the rules of `commitments`: the latest reserve, until a settle or release in its own pot and cycle. */
function openReserves(ledger: Ledger): Map<string, Commitment> {
  const open = new Map<string, Commitment>();
  for (const line of ledger.lines) {
    if (line.kind === "reserve") {
      open.set(line.job, { pot: line.pot, cycle: line.cycle, job: line.job, ts: line.ts, cents: line.amountCents, open: true });
      continue;
    }
    const held = open.get(line.job);
    if (held !== undefined && held.pot === line.pot && held.cycle === line.cycle) open.delete(line.job);
  }
  return open;
}

/** The job's reservation still open in the ledger (its pot, cycle and amount), or null when none is. */
export function openReserveOf(ledger: Ledger, job: string): Commitment | null {
  return openReserves(ledger).get(job) ?? null;
}

/**
 * Every amount the ledger holds against a pot. Lines are taken in file order.
 * A job holds at most one reservation at a time: a reserve for job J supersedes
 * every reserve still open for J, in any pot and cycle (a crash after the
 * reserve line but before the job was saved leaves a dead reserve, and the job
 * may be re-reserved against another pot). A superseded reserve counts nothing.
 * The next settle or release for J in the open reserve's own pot and cycle
 * closes it. A settle counts its cost, with or without an open reserve. A
 * reserve still open at the end counts its amount, on the day it was written.
 * The board reads these for a pot's recent daily spend.
 */
export function commitments(ledger: Ledger): Commitment[] {
  const settled = ledger.lines.flatMap((line) => (line.kind === "settle" ? [{ pot: line.pot, cycle: line.cycle, job: line.job, ts: line.ts, cents: line.costCents, open: false }] : []));
  return [...settled, ...openReserves(ledger).values()];
}

/**
 * Settled cost plus every reserve that has no settle or release for the same job, in that pot and cycle.
 * A newer reserve for a job supersedes its earlier open ones in any pot and cycle, which count nothing.
 */
export function committedCents(ledger: Ledger, pot: string, cycle: string): number {
  return commitments(ledger)
    .filter((item) => item.pot === pot && item.cycle === cycle)
    .reduce((sum, item) => sum + item.cents, 0);
}

/**
 * How long a reservation whose job is not in the queue at all still counts on
 * the days after the one it was made on: a day. Its job folder was removed
 * while the job held a place (the tick's sweep books any session it left,
 * normally in that same tick), or it is the frames trial's, whose own run
 * lasts 40 minutes at most. Either way it ends, so no such reservation holds
 * the ceiling for good.
 */
export const UNQUEUED_RESERVATION_MS = 24 * 60 * 60_000;

/**
 * Whether a reservation is its queued job's own: made at or after that job
 * was admitted. One made before is an earlier job's of the same id, whose
 * folder was removed while it held a place and whose brief was added again:
 * its session may still be spending, so it is weighed as a reservation whose
 * job is not in the queue, never as the new job's own (the review's N3).
 */
export const madeSinceAdmission = (item: Pick<Commitment, "ts">, admittedAt: string | undefined): boolean =>
  admittedAt !== undefined && Date.parse(item.ts) >= Date.parse(admittedAt);

/** What the day's sum must know of the queue to weigh a reservation made on an earlier day (dayCommittedCents). */
export interface QueueView {
  /** Every job in the queue: true when it holds one of a pot's places (reserved, building or collected). */
  readonly holdsPlace: ReadonlyMap<string, boolean>;
  /** Every job in the queue: when it was admitted (madeSinceAdmission). */
  readonly admittedAt: ReadonlyMap<string, string>;
  /** The job folders whose state cannot be read: what each holds is not known. */
  readonly unreadable: ReadonlySet<string>;
  /** Now, to judge how old a reservation of a job not in the queue is. */
  readonly now: Date;
  /** The job about to be reserved: its own open reservation (madeSinceAdmission) counts nothing, since the new one supersedes it (R19). */
  readonly reserving?: string;
}

/**
 * What the day's ceiling counts against a local day (YYYY-MM-DD), over every
 * pot: each settle written on that day, each reservation still open that was
 * made on that day, and each reservation still open that was made on an
 * earlier day while it may still pay for a session: its job holds a place in
 * the queue (reserved, building or collected), its job's folder cannot be
 * read, or its job is not in the queue, or was admitted after it was made,
 * and it is less than a day old (UNQUEUED_RESERVATION_MS). The ceiling and the
 * board ask about today, with the queue as it stands.
 *
 * Never under the truth for a reservation that may pay for a session: a
 * session's spend is either settled (its whole figure, on the day it was
 * booked) or still held by its job's open reservation (the whole budget, the
 * most it may spend), and that reservation counts on every day its job holds
 * a place, so a job reserved late and settled after midnight cannot let the
 * new day commit past its ceiling. A job in the queue that holds no place has
 * no session its own reservation (one made since it was admitted) pays for:
 * it never began a start on it (the save after its reserve line failed, or
 * the tick was killed between the two), and its next reserve supersedes it;
 * so from the next day on it counts nothing, and can never hold the ceiling
 * for good. A job no longer in the queue may have left a session: its
 * reservation counts for a day, and the sweep, which runs before every
 * reserve pass, books that session as an extra on the day it stops it. A
 * reservation made before its queued job was admitted is weighed the same
 * way: it is an earlier job's of the same id, whose folder was removed while
 * it held a place and whose brief was added again (madeSinceAdmission).
 *
 * Without `queue` every reservation still open counts, whatever day it was
 * made on: the strictest reading.
 */
export function dayCommittedCents(ledger: Ledger, localDayText: string, queue?: QueueView): number {
  const counts = (item: Commitment): boolean => {
    const own = queue !== undefined && madeSinceAdmission(item, queue.admittedAt.get(item.job));
    if (item.open && own && queue.reserving === item.job) return false;
    if (localDay(new Date(item.ts)) === localDayText) return true;
    if (!item.open) return false;
    if (queue === undefined) return true;
    if (queue.holdsPlace.get(item.job) === true) return true;
    if (own) return false;
    if (queue.unreadable.has(item.job)) return true;
    return queue.now.getTime() - Date.parse(item.ts) < UNQUEUED_RESERVATION_MS;
  };
  return commitments(ledger)
    .filter(counts)
    .reduce((sum, item) => sum + item.cents, 0);
}
