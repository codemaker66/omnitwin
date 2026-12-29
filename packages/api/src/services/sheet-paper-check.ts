import { createHash } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import {
  ConfigurationReviewStatusSchema,
  SHEET_PAPER_FINGERPRINT_LENGTH,
  buildSheetPaperCheckUrl,
  isTerminalReviewStatus,
  isIssuedPaperQuery,
  paperFingerprint,
  type SheetPaperCheck,
  type SheetPaperCheckQuery,
  type SheetPaperCheckResult,
  type Timing,
} from "@omnitwin/types";
import { configurationSheetSnapshots, configurations } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { linesOnCopy, printedLinesMark, type LineChangeRecord } from "../lib/sheet-line-changes.js";
import { eventsGoingAhead, hoursOnRecord, linkedEventIds } from "./hallkeeper-sheet-v2-data.js";
import { lineChangesOfVersion } from "./sheet-line-changes.js";

// ---------------------------------------------------------------------------
// Paper that knows its version (One Living Record, first slice).
//
// A printed hallkeeper sheet carries a QR code leading to a page anyone can
// open without signing in. This service answers that page with version state
// only — current, superseded (with the version to ask for), not approved,
// retired or unknown — never event, room, guest or contact content.
//
// The version does not change when the Diary moves an evening, so for a
// current approved copy the answer also says whether the hours printed on it
// are still on record: yes or no, never which hours or what changed.
//
// Nor does it change when the venue changes one line of the sheet. A copy
// printed before that is answered as superseded by its own version, with that
// a line has changed: never which line, to what or by whom
// (lib/sheet-line-changes.ts linesOnCopy).
//
// It cannot be used to enumerate sheets: an issued copy is named by a random
// snapshot id AND a 64-bit fingerprint of that snapshot's source hash, and
// every failure (unknown id, wrong version, wrong fingerprint, deleted
// layout, damaged approval) gives the same "unknown". The public route adds
// a per-IP rate limit on top.
//
// Versions are per configuration (one room's layout). The answer is about
// "this room's sheet", not the whole event, until an event-level issue exists.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// How a working copy names its layout.
//
// A copy printed before approval has no approved snapshot to name, so its
// link names the layout. It never carries the layout's id: a visitor's plan
// is read, and saved over, by whoever holds its id (routes/public-configs.ts),
// and paper leaves the building. The link's `c` carries a handle instead: a
// SHA-256 digest of the id under this service's own prefix, cut to a UUID's
// length and marked version 8 (the standard's version for a maker's own
// scheme), so the check page, its offline answer and the public query read it
// exactly as they read `c` before. The id cannot be worked back from it, and
// nothing but this check answers to it.
//
// The derivation is fixed for good: a copy printed today must still be
// answered. Copies printed before the handle carry the layout's own id, and
// are answered by it as they always were.
//
// The check finds a handle's layout by working out the same handle for each
// layout inside PostgreSQL: a scan of the layouts table. Every function in
// the expression is immutable, so it can be given an index of its own; that
// is a migration, left until the table's size asks for it.
// ---------------------------------------------------------------------------

const WORKING_COPY_HANDLE_PREFIX = "venviewer:sheet-paper:working-copy:v1:";

/** A handle among UUIDs: version 8, variant "a". No id the database makes has this shape. */
const WORKING_COPY_HANDLE_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/u;

/** The handle a working copy's link carries for a layout. */
export function workingCopyHandle(configId: string): string {
  const digest = createHash("sha256")
    .update(WORKING_COPY_HANDLE_PREFIX, "utf8")
    .update(Buffer.from(configId.replaceAll("-", ""), "hex"))
    .digest("hex");
  const hex = `${digest.slice(0, 12)}8${digest.slice(13, 16)}a${digest.slice(17, 32)}`;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The same handle, worked out by PostgreSQL from a layout's row. */
const handleOfLayout = sql`(overlay(overlay(encode(substring(sha256(${
  sql.raw(`'\\x${Buffer.from(WORKING_COPY_HANDLE_PREFIX, "utf8").toString("hex")}'::bytea`)
} || uuid_send(${configurations.id})) from 1 for 16), 'hex') placing '8' from 13 for 1) placing 'a' from 17 for 1))::uuid`;

/** The layout a working copy's handle names, if any. */
async function layoutOfHandle(db: Database, handle: string): Promise<string | null> {
  const [row] = await db.select({ id: configurations.id })
    .from(configurations)
    .where(sql`${handleOfLayout} = ${handle}::uuid`)
    .limit(1);
  return row?.id ?? null;
}

// ---------------------------------------------------------------------------
// How an approved copy says which hours it prints.
//
// Approval freezes the layout, not the hours: Setup from, Ready by and Guests
// in are read from the Diary each time a sheet is opened. So an approved
// copy's link carries, in `t`, a mark of the hours printed on that very copy:
// 16 hex characters of a SHA-256 digest under this service's own prefix. The
// mark is never written into a snapshot.
//
// The layout's id is in the digest so that nobody can work the hours out from
// a link alone. There are few enough minutes in a year to try them all, but
// the link does not carry the id, and it cannot be guessed.
//
// Whole minutes, because the paper prints hours and minutes: 18:00:20 and
// 18:00:50 are the same print.
//
// The derivation is fixed for good, like the handle's: a copy printed today
// must still be answered.
// ---------------------------------------------------------------------------

const PRINTED_HOURS_PREFIX = "venviewer:sheet-paper:hours:v1:";

/** Whole minutes since 1970, rounded down; "-" for no time, or one that does not parse. */
function wholeMinutes(instant: string | null): string {
  const ms = instant === null ? Number.NaN : Date.parse(instant);
  return Number.isNaN(ms) ? "-" : String(Math.floor(ms / 60_000));
}

/** The mark an approved copy's link carries for the hours it prints. */
export function printedHoursMark(configId: string, timing: Timing): string {
  return createHash("sha256")
    .update(`${PRINTED_HOURS_PREFIX}${configId.toLowerCase()}:${wholeMinutes(timing.eventStart)}:${wholeMinutes(timing.setupBy)}`, "utf8")
    .digest("hex")
    .slice(0, SHEET_PAPER_FINGERPRINT_LENGTH);
}

/**
 * A layout's sheet is retired only in a state the review machine never
 * leaves (archived after the event). A rejected or withdrawn layout can be
 * revised and submitted again, so it is "not approved", never "closed".
 */
function isRetiredReviewStatus(reviewStatus: string): boolean {
  const parsed = ConfigurationReviewStatusSchema.safeParse(reviewStatus);
  return parsed.success && isTerminalReviewStatus(parsed.data);
}

const UNKNOWN: SheetPaperCheckResult = { state: "unknown" };

/** Everything the decision needs, read in one place so the rule is testable without a database. */
export interface SheetPaperFacts {
  /** What the paper claims: an issued version, or a working (unapproved) print. */
  readonly claim:
    | { readonly kind: "issued"; readonly snapshotId: string; readonly version: number; readonly fingerprint: string }
    | { readonly kind: "working" };
  /** The snapshot an issued copy names, as stored. Null when it does not exist. */
  readonly named: {
    readonly version: number;
    readonly sourceHash: string;
    readonly approvedAt: Date | null;
  } | null;
  /** The layout, unless it is unknown or deleted. */
  readonly config: { readonly reviewStatus: string; readonly approvedAt: Date | null } | null;
  /** The layout's newest approved snapshot, if any. */
  readonly latestApproved: { readonly id: string; readonly version: number; readonly approvedAt: Date } | null;
}

/**
 * The version in force for a layout, by the same rule the sheet itself is
 * served by (hallkeeper-sheet-v2-data.ts loadLatestApprovedSnapshot): the
 * layout is approved and its newest approved snapshot carries the layout's
 * own approval time. A mismatch is damaged evidence; it confirms nothing.
 */
function versionInForce(facts: SheetPaperFacts): { id: string; version: number } | "damaged" | null {
  const { config, latestApproved } = facts;
  if (config === null || config.reviewStatus !== "approved") return null;
  if (latestApproved === null || config.approvedAt === null
    || latestApproved.approvedAt.getTime() !== config.approvedAt.getTime()) {
    return "damaged";
  }
  return { id: latestApproved.id, version: latestApproved.version };
}

/** The whole rule. Pure. */
export function decideSheetPaperCheck(facts: SheetPaperFacts): SheetPaperCheckResult {
  if (facts.config === null) return UNKNOWN;
  const { claim } = facts;

  if (claim.kind === "issued") {
    // The named snapshot must exist, be an approved one, and match the
    // paper's version and fingerprint exactly. Anything else is not a copy
    // this system issued, and we say nothing more about it.
    const named = facts.named;
    if (named === null || named.approvedAt === null || named.version !== claim.version
      || paperFingerprint(named.sourceHash) !== claim.fingerprint) {
      return UNKNOWN;
    }
  }

  const inForce = versionInForce(facts);
  if (inForce === "damaged") return UNKNOWN;
  if (inForce !== null) {
    if (claim.kind === "working") return { state: "superseded", currentVersion: inForce.version };
    if (inForce.id === claim.snapshotId) return { state: "current", version: inForce.version };
    // Only a newer version can supersede a copy. An older "current" would
    // mean the record is inconsistent, and that is not a reason to say yes.
    return inForce.version > claim.version
      ? { state: "superseded", currentVersion: inForce.version }
      : UNKNOWN;
  }
  return isRetiredReviewStatus(facts.config.reviewStatus)
    ? { state: "retired" }
    : { state: "not_approved" };
}

/**
 * Read the facts for one scanned link and decide. Three reads at most, all
 * indexed but a working copy's handle (layoutOfHandle), for every answer but
 * one: a copy of the approved version in force. Its lines are compared with
 * what the venue has changed since, which reads the layout's events and that
 * version's changes; and where they still stand and it carries the mark of its
 * hours, those are compared with the Diary as it is now, which reads the
 * events' bookings, their phases and the changeover rules, each once however
 * many bookings there are (hoursOnRecord).
 *
 * A copy's hours stand when any set of hours a sheet of the layout can print
 * now has its mark: the same copy is right again when a booking is moved back.
 */
export async function resolveSheetPaperCheck(
  db: Database,
  query: SheetPaperCheckQuery,
): Promise<SheetPaperCheckResult> {
  let configId: string;
  let named: SheetPaperFacts["named"] = null;
  let claim: SheetPaperFacts["claim"];

  if (isIssuedPaperQuery(query)) {
    const [row] = await db.select({
      configurationId: configurationSheetSnapshots.configurationId,
      version: configurationSheetSnapshots.version,
      sourceHash: configurationSheetSnapshots.sourceHash,
      approvedAt: configurationSheetSnapshots.approvedAt,
    })
      .from(configurationSheetSnapshots)
      .where(eq(configurationSheetSnapshots.id, query.s))
      .limit(1);
    if (row === undefined) return UNKNOWN;
    configId = row.configurationId;
    named = { version: row.version, sourceHash: row.sourceHash, approvedAt: row.approvedAt };
    claim = { kind: "issued", snapshotId: query.s, version: query.v, fingerprint: query.h };
  } else {
    // A handle names its layout. Anything else in `c` is read as a layout's
    // own id, which a copy printed before the handle carries.
    const onPaper = query.c.toLowerCase();
    configId = (WORKING_COPY_HANDLE_SHAPE.test(onPaper) ? await layoutOfHandle(db, onPaper) : null) ?? query.c;
    claim = { kind: "working" };
  }

  const [config] = await db.select({
    spaceId: configurations.spaceId,
    venueId: configurations.venueId,
    reviewStatus: configurations.reviewStatus,
    approvedAt: configurations.approvedAt,
  })
    .from(configurations)
    .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
    .limit(1);
  if (config === undefined) return UNKNOWN;

  const [latest] = await db.select({
    id: configurationSheetSnapshots.id,
    version: configurationSheetSnapshots.version,
    approvedAt: configurationSheetSnapshots.approvedAt,
  })
    .from(configurationSheetSnapshots)
    .where(and(
      eq(configurationSheetSnapshots.configurationId, configId),
      isNotNull(configurationSheetSnapshots.approvedAt),
    ))
    .orderBy(desc(configurationSheetSnapshots.version))
    .limit(1);

  const answer = decideSheetPaperCheck({
    claim,
    named,
    config,
    latestApproved: latest === undefined || latest.approvedAt === null
      ? null
      : { id: latest.id, version: latest.version, approvedAt: latest.approvedAt },
  });
  if (answer.state !== "current" || !isIssuedPaperQuery(query)) return answer;

  const served = await eventsGoingAhead(db, await linkedEventIds(db, configId));
  const lines = linesOnCopy(query.l, { configId, snapshotId: query.s }, await lineChangesOfVersion(db, query.s, served));
  // Superseded by its own version: a page from before this knows that state, and sends its reader for a new copy.
  if (lines === "changed" || lines === "may_have_changed") return { state: "superseded", currentVersion: answer.version, lines };
  const current = lines === null ? answer : { ...answer, lines };
  if (query.t === undefined) return current;

  const onPaper = query.t;
  const onRecord = await hoursOnRecord(db, { id: configId, spaceId: config.spaceId, venueId: config.venueId });
  const stand = onRecord.some((timing) => printedHoursMark(configId, timing) === onPaper);
  return { ...current, hours: stand ? "as_printed" : "changed" };
}

/** The approved version a served sheet is, when it is one. */
export interface SheetIssue {
  readonly snapshotId: string;
  readonly version: number;
  readonly sourceHash: string;
}

/**
 * The paper check a served sheet carries: its check link and that link as a
 * QR matrix for renderers without an encoder (the web print). A working copy
 * is named by its layout's handle, never by the layout's id (workingCopyHandle).
 *
 * `timing` is the hours this very response prints, so that an approved copy's
 * link carries their mark (printedHoursMark); null when it prints none. A
 * working copy is never "current", so its link has nothing to say about hours.
 *
 * `lines` is the event this very response stands for with the changes laid
 * over it, so that the link carries their mark (printedLinesMark), also where
 * there is no change yet: the mark says whose sheet it was. Without an event
 * the link carries none.
 *
 * Returns null if the QR cannot be encoded; the sheet then prints no code at all
 * (hallkeeper-pdf-v2.ts sheetQrTarget), never a code for its own address, which names the layout by its id.
 */
export async function buildSheetPaperCheck(
  baseUrl: string,
  configId: string,
  issue: SheetIssue | null,
  timing: Timing | null = null,
  lines: { readonly eventId: string | null; readonly made: readonly LineChangeRecord[] } = { eventId: null, made: [] },
): Promise<SheetPaperCheck | null> {
  const url = buildSheetPaperCheckUrl(baseUrl, issue === null
    // The link's `c` takes the handle in the place the layout's id once stood.
    ? { kind: "working", configId: workingCopyHandle(configId) }
    : {
      kind: "issued",
      issue: {
        snapshotId: issue.snapshotId,
        version: issue.version,
        fingerprint: paperFingerprint(issue.sourceHash),
        hours: timing === null ? undefined : printedHoursMark(configId, timing),
        lines: lines.eventId === null ? undefined : printedLinesMark({ configId, snapshotId: issue.snapshotId, eventId: lines.eventId }, lines.made),
      },
    });
  try {
    const QRCode = await import("qrcode");
    const { modules } = QRCode.create(url, { errorCorrectionLevel: "M" });
    const rows: string[] = [];
    for (let row = 0; row < modules.size; row++) {
      let line = "";
      for (let col = 0; col < modules.size; col++) line += modules.get(row, col) === 1 ? "1" : "0";
      rows.push(line);
    }
    return { url, qr: { size: modules.size, rows } };
  } catch {
    return null;
  }
}
