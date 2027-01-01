/* eslint-disable no-console */
// ---------------------------------------------------------------------------
// Scheduled cleanup — standalone script for cron / GitHub Actions
//
// Usage:
//   DATABASE_URL=<connection-string> pnpm --filter @omnitwin/api cleanup
//
// Runs daily from .github/workflows/cleanup.yml:
//   1. Stale preview configurations (unclaimed, >72h old, no enquiry)
//   2. Orphaned uploads, >24h old: a loadout's or a night's photograph that
//      nothing names, and a file sent for an enquiry that is gone. Each object
//      is deleted from its bucket, then its row; of the files of gone
//      enquiries no more than ENQUIRY_FILES_A_RUN a run. With no bucket
//      settings in the job's environment the orphans are kept and counted.
//   3. Guests' allergy notes past their retention
//      (DIETARY_NOTE_RETENTION.daysAfterEvent days after the event, as the
//      privacy policy and the planner say), from layouts, event sheets and
//      logged changes; then the planners' notes on single pieces, one layout
//      at a time (removeLapsedDietaryNotes).
//   4. Remembered allergy notes unused for the period the client agreed to
//      (DIETARY_MEMORY_RETENTION). The words beside the "remember" box promise
//      this removal.
//   5. People and lone enquiries 24 months after our last contact
//      (eraseLapsedPeople, services/people-retention.ts), as the privacy page
//      promises, and what let somebody the venue has no record of in to an
//      event's own page, 24 months after the event; from the first day
//      PEOPLE_RETENTION_STARTS_ON names, and off until then.
//   6. Suppliers' contacts and notes on the Day Board, cleared
//      SUPPLIER_ARRIVAL_RETENTION.daysAfterBooking days after their booking
//      ends (clearLapsedSupplierContacts), as the privacy policy says. The
//      supplier's name, times and door marks stay (Blake, 12 November 2026).
//   7. Engagement events older than ENGAGEMENT_RETENTION_MONTHS (migration
//      0100): the enquiry funnel keeps them no longer than the privacy page
//      keeps an enquiry, whether or not their enquiry or proposal remains.
//   8. Field web vitals older than WEB_VITAL_RETENTION_DAYS (goal 07).
//
// The note, people and supplier contact passes run on the schedule, not only
// when someone calls POST /admin/cleanup, because the product promises them.
// Their errors carry a SQLSTATE only, never the note, the person or the contact: this job's log
// is public with the repository. Only the orphaned upload pass touches object
// storage (PR #130 stopped storing sheet PDFs). The job needs DATABASE_URL, the
// PRIVATE_UPLOADS_R2_* settings to delete orphaned uploads' objects (pass 2),
// and PEOPLE_RETENTION_STARTS_ON (optional, YYYY-MM-DD) to start the 24-month
// pass.
//
// Each pass runs even when an earlier one fails, and the job then exits 1. It
// exits 1 as well when the 24-month pass runs out of time before its first
// step; one that did part of its work leaves the rest for the next night.
//
// Exit codes: 0 = success, 1 = error
// ---------------------------------------------------------------------------

import { createDb, type Database } from "../db/client.js";
import { startedWithThisFile } from "../lib/operator-script.js";
import { cleanupPreviewConfigurations, cleanupOrphanedFiles, type UploadObjectStore } from "../services/cleanup.js";
import { uploadObjectStore, type UploadStorageEnv } from "../routes/uploads.js";
import { removeUnusedRememberedNotes } from "../services/dietary-memory.js";
import { allergyFailureSentences, removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import { removeExpiredEngagementEvents } from "../services/enquiry-funnel.js";
import { clearLapsedSupplierContacts } from "../services/supplier-arrival-retention.js";
import { describePeopleRetentionStart, eraseLapsedPeople, PEOPLE_RETENTION_START_VARIABLE, peopleFailureSentence, peopleLeft, peopleNotBegunSentence } from "../services/people-retention.js";
import { pieceNoteFailureSentence } from "../services/piece-note-retention.js";
import { removeExpiredWebVitalSamples } from "../services/web-vitals.js";
import { describeFailure } from "../observability/failure-name.js";

export interface ScheduledCleanupResult {
  readonly deletedConfigs: number;
  readonly deletedFiles: number;
  /** Those of them that were sent for an enquiry that is gone. */
  readonly deletedEnquiryFiles: number;
  /** How many more of those wait: one run deletes only a few of them. */
  readonly waitingEnquiryFiles: number;
  /** Orphaned uploads whose object could not be deleted, kept for the next run. */
  readonly keptOrphanedFiles: number;
  /** Layouts and event sheets whose allergy note passed its retention. */
  readonly lapsedNoteLayouts: number;
  readonly lapsedNoteSheets: number;
  /** Action log entries that still held an allergy note. */
  readonly loggedNotesRemoved: number;
  /** Layouts whose notes on single pieces passed their retention. */
  readonly lapsedPieceNoteLayouts: number;
  readonly rememberedNotesRemoved: number;
  /** People and lone enquiries past the privacy page's 24 months. */
  readonly peopleErased: number;
  readonly peopleKeptForBooking: number;
  readonly enquiriesErased: number;
  /** Invitations to an event's page past 24 months after the event. */
  readonly eventPagesRemoved: number;
  /** Names and addresses for the invoices of a proposal of nobody's, past 24 months. */
  readonly billToRemoved: number;
  /** The same that went with the people and enquiries above. */
  readonly billToRemovedWithPeople: number;
  /** The same left as they are, on another client's proposal that names one of those people. */
  readonly billToLeft: number;
  /** People, lone enquiries, invitations and invoice names due but left for the next night. */
  readonly peopleDeferred: number;
  /** Person, enquiry, invitation or invoice name steps that failed, to be tried again next night. */
  readonly peopleStepsFailed: number;
  /** Supplier arrivals whose contact and note passed their retention. */
  readonly supplierContactsCleared: number;
  readonly engagementEventsRemoved: number;
  readonly webVitalSamplesRemoved: number;
}

/**
 * Every scheduled pass, in order. Each log line carries counts only. A pass
 * runs even when one before it failed, so one broken pass never holds back
 * another's retention promise (the allergy notes', the web vitals' 90 days);
 * the job still fails, after the last pass, with the failure (or, when
 * several failed, an AggregateError of them all).
 */
export async function runScheduledCleanup(
  db: Database,
  uploadObjects: UploadObjectStore,
  log: (line: string) => void = (line) => { console.log(line); },
): Promise<ScheduledCleanupResult> {
  const failures: unknown[] = [];
  async function pass<T>(name: string, run: () => Promise<T>): Promise<T | undefined> {
    try {
      return await run();
    } catch (error) {
      failures.push(error);
      // The pass's name only: an error may hold what it was removing.
      log(`[cleanup] The ${name} pass failed; the passes after it still run`);
      return undefined;
    }
  }

  const deletedConfigs = await pass("stale preview configuration", async () => {
    const count = await cleanupPreviewConfigurations(db);
    log(`[cleanup] Deleted ${String(count)} stale preview configuration(s)`);
    return count;
  });

  const orphanedFiles = await pass("orphaned file", async () => {
    const result = await cleanupOrphanedFiles(db, uploadObjects);
    log(`[cleanup] Deleted ${String(result.deleted)} orphaned file(s) and their stored objects, ${String(result.ofEnquiries)} of them sent for an enquiry that is gone (${String(result.enquiryFilesWaiting)} more of those wait for the next runs); kept ${String(result.kept)} whose object could not be deleted`);
    return result;
  });

  const lapsed = await pass("allergy note retention", async () => {
    const result = await removeLapsedDietaryNotes(db);
    log(`[cleanup] Removed the allergy note from ${String(result.layouts)} layout(s) and ${String(result.sheets)} event sheet(s) past their retention, and from ${String(result.actionLog)} logged change(s)`);
    log(`[cleanup] Removed the notes on single pieces from ${String(result.pieceNotes.layouts)} layout(s) past their retention`);
    // Counts, the kind of copy and SQLSTATEs only; the audit log names each
    // layout whose copy kept its note.
    const keptCopies = allergyFailureSentences(result);
    for (const kept of keptCopies) log(`[cleanup] ${kept}`);
    if (keptCopies.length > 0) failures.push(new Error(`${String(keptCopies.length)} allergy note cop(ies) kept their note`));
    const failedLayouts = pieceNoteFailureSentence(result.pieceNotes);
    if (failedLayouts !== null) {
      // Counts and SQLSTATEs only; each layout was rolled back alone, and the
      // audit log names it for staff.
      log(`[cleanup] ${failedLayouts}`);
      failures.push(new Error(`${String(result.pieceNotes.failed)} piece-note layout(s) failed`));
    }
    return result;
  });

  const remembered = await pass("remembered allergy note", async () => {
    const result = await removeUnusedRememberedNotes(db);
    log(`[cleanup] Removed ${String(result.removed)} remembered allergy note(s) unused for the agreed period`);
    return result;
  });

  const lapsedPeople = await pass("24-month people", async () => {
    const result = await eraseLapsedPeople(db);
    if (result.off) {
      log(`[cleanup] The 24-month people pass is off (${describePeopleRetentionStart(process.env[PEOPLE_RETENTION_START_VARIABLE])}); nothing was looked at or erased`);
      return result;
    }
    log(`[cleanup] Erased ${String(result.people)} person(s) and ${String(result.enquiries)} enquiry(ies) 24 months after the last contact; kept ${String(result.keptForBooking)} person(s) for a booking; deleted ${String(result.eventPages)} invitation(s) to an event's page 24 months after the event and ${String(result.billTo)} name(s) for invoices on proposals of nobody's, 24 months after their last change, with ${String(result.billToWithPeople)} more that went with those person(s) and enquiry(ies) and ${String(result.billToLeft)} left where another client's proposal names one of them; left ${String(peopleLeft(result))} for the next night${result.outOfTime ? " (its time ran out)" : ""}`);
    const failedSteps = peopleFailureSentence(result);
    if (failedSteps !== null) {
      // Counts and SQLSTATEs only; the people pass already rolled each one back.
      log(`[cleanup] ${failedSteps}`);
      failures.push(new Error(`${String(result.failed)} people step(s) failed`));
    }
    const notBegun = peopleNotBegunSentence(result);
    if (notBegun !== null) {
      log(`[cleanup] ${notBegun}`);
      failures.push(new Error("The 24-month people pass ran out of time before its first step"));
    }
    return result;
  });

  // A supplier's contact and note go a year after their booking ends (Blake,
  // 12 November 2026); the supplier's name and door times stay as the record.
  const supplierContacts = await pass("supplier contact retention", async () => {
    const result = await clearLapsedSupplierContacts(db);
    log(`[cleanup] Cleared the contact and note from ${String(result.arrivals)} supplier arrival(s) past their retention`);
    return result;
  });

  const engagementEventsRemoved = await pass("engagement event retention", async () => {
    const count = await removeExpiredEngagementEvents(db);
    log(`[cleanup] Removed ${String(count)} engagement event(s) past their retention period`);
    return count;
  });

  const webVitalSamplesRemoved = await pass("web vital retention", async () => {
    const count = await removeExpiredWebVitalSamples(db);
    log(`[cleanup] Removed ${String(count)} web vital sample(s) past their retention period`);
    return count;
  });

  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, `${String(failures.length)} cleanup passes failed`);

  // Every pass ran, so every count is here.
  return {
    deletedConfigs: deletedConfigs ?? 0,
    deletedFiles: orphanedFiles?.deleted ?? 0,
    deletedEnquiryFiles: orphanedFiles?.ofEnquiries ?? 0,
    waitingEnquiryFiles: orphanedFiles?.enquiryFilesWaiting ?? 0,
    keptOrphanedFiles: orphanedFiles?.kept ?? 0,
    lapsedNoteLayouts: lapsed?.layouts ?? 0,
    lapsedNoteSheets: lapsed?.sheets ?? 0,
    loggedNotesRemoved: lapsed?.actionLog ?? 0,
    lapsedPieceNoteLayouts: lapsed?.pieceNotes.layouts ?? 0,
    rememberedNotesRemoved: remembered?.removed ?? 0,
    peopleErased: lapsedPeople?.people ?? 0,
    peopleKeptForBooking: lapsedPeople?.keptForBooking ?? 0,
    enquiriesErased: lapsedPeople?.enquiries ?? 0,
    eventPagesRemoved: lapsedPeople?.eventPages ?? 0,
    billToRemoved: lapsedPeople?.billTo ?? 0,
    billToRemovedWithPeople: lapsedPeople?.billToWithPeople ?? 0,
    billToLeft: lapsedPeople?.billToLeft ?? 0,
    peopleDeferred: lapsedPeople === undefined ? 0 : peopleLeft(lapsedPeople),
    peopleStepsFailed: lapsedPeople?.failed ?? 0,
    supplierContactsCleared: supplierContacts?.arrivals ?? 0,
    engagementEventsRemoved: engagementEventsRemoved ?? 0,
    webVitalSamplesRemoved: webVitalSamplesRemoved ?? 0,
  };
}

async function main(): Promise<void> {
  const databaseUrl = process.env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl === "") {
    console.error("[cleanup] DATABASE_URL is not set");
    process.exit(1);
  }

  const db = createDb(databaseUrl);

  // Red until the last pass has run: only the exit below says otherwise. A
  // pass can wait for a connection that never comes (a database that refuses
  // BEGIN costs the driver one of its ten connections each time). Node then
  // has nothing left to wait for and ends with this code, where it would
  // have ended with 0, having removed nothing and said nothing.
  process.exitCode = 1;
  console.log("[cleanup] Starting scheduled cleanup...");
  await runScheduledCleanup(db, uploadObjectStore(storageEnvFrom(process.env)));
  console.log("[cleanup] Done");
  process.exit(0);
}

/** The buckets' settings from the job's environment. Without the private
 *  bucket's, orphaned uploads are kept (and counted) rather than forgotten. */
export function storageEnvFrom(source: Readonly<Record<string, string | undefined>>): UploadStorageEnv {
  const read = (name: string): string | undefined => {
    const value = source[name]?.trim();
    return value === undefined || value === "" ? undefined : value;
  };
  return {
    R2_ACCOUNT_ID: read("R2_ACCOUNT_ID"),
    R2_ACCESS_KEY_ID: read("R2_ACCESS_KEY_ID"),
    R2_SECRET_ACCESS_KEY: read("R2_SECRET_ACCESS_KEY"),
    R2_BUCKET_NAME: read("R2_BUCKET_NAME"),
    PRIVATE_UPLOADS_R2_ACCOUNT_ID: read("PRIVATE_UPLOADS_R2_ACCOUNT_ID"),
    PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: read("PRIVATE_UPLOADS_R2_ACCESS_KEY_ID"),
    PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY: read("PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY"),
    PRIVATE_UPLOADS_R2_BUCKET: read("PRIVATE_UPLOADS_R2_BUCKET"),
  };
}

// Runs only as the script itself, so tests can import runScheduledCleanup.
if (startedWithThisFile(process.argv[1], import.meta.url)) {
  main().catch((err: unknown) => {
    // Never the error itself: its message can quote what a pass was removing.
    console.error(`[cleanup] Fatal error: ${describeFailure(err)}`);
    process.exit(1);
  });
}
