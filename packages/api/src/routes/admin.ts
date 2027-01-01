import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Database } from "../db/client.js";
import { authenticate, authorizePlatformAdmin } from "../middleware/auth.js";
import { longPass } from "../middleware/long-request.js";
import { describeFailure } from "../observability/failure-name.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { cleanupPreviewConfigurations, cleanupOrphanedFiles, type UploadObjectStore } from "../services/cleanup.js";
import {
  DEFAULT_SNAPSHOT_RETENTION,
  pruneArchivedConfigSnapshots,
  pruneSnapshotsForConfig,
} from "../services/sheet-snapshot.js";
import { runHoldReminderPass } from "../services/hold-reminders.js";
import { isEmailDeliveryConfigured } from "../services/email.js";
import { allergyFailureSentences, removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import {
  describePeopleRetentionStart,
  eraseLapsedPeople,
  PEOPLE_RETENTION_START_VARIABLE,
  peopleFailureSentence,
  peopleRetentionSwitch,
} from "../services/people-retention.js";
import { pieceNoteFailureSentence } from "../services/piece-note-retention.js";
import { planGuestFailureSentence, removeLapsedPlanGuests } from "../services/plan-guest-retention.js";
import { removeUnusedRememberedNotes } from "../services/dietary-memory.js";
import { enquiryVersionsFailureSentence, removeVersionsOfGoneEnquiries } from "../services/enquiry-versions.js";
import { clearLapsedSupplierContacts } from "../services/supplier-arrival-retention.js";
import { runPageChecks } from "../services/competitor-watch-data.js";
import { createHttpsPageFetcher, type PageFetcher } from "../services/page-check.js";

// ---------------------------------------------------------------------------
// The hold-reminder workflow's identity (T-619).
//
// The reminder pass has to run unattended, and an unattended runner cannot
// hold a Clerk session. `DIARY_CRON_TOKEN` is therefore a second accepted
// identity for THAT ONE ROUTE: a shared secret, compared in constant time,
// valid only when the deployment sets it. Everything else about the route is
// unchanged — a signed-in platform administrator still reaches it the normal
// way, and when the variable is unset the scheduled path does not exist
// rather than falling open.
// ---------------------------------------------------------------------------

/** The EnvSchema floor, repeated so a deployment that skipped startup
 *  validation still fails closed here. */
const CRON_TOKEN_MIN_LENGTH = 32;

/** A failure sentence as one more clause of a message; nothing on a clean run. */
function sentence(failure: string | null): string {
  return failure === null ? "" : `; ${failure}`;
}

/** Constant-time equality over the raw bytes. Lengths are compared first
 *  because `timingSafeEqual` throws on a length mismatch; the length of a
 *  secret is not the secret. */
function secretEquals(presented: string, expected: string): boolean {
  const a = Buffer.from(presented, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** The workflow tokens, one per unattended route, so one leaked secret
 *  reaches one pass only. */
type CronTokenVariable = "DIARY_CRON_TOKEN" | "COMPETITOR_WATCH_CRON_TOKEN";

/** True when the request carries the configured workflow token. */
function hasCronToken(request: FastifyRequest, variable: CronTokenVariable = "DIARY_CRON_TOKEN"): boolean {
  const configured = process.env[variable];
  // An unset — or implausibly short — token never authenticates anything.
  if (configured === undefined || configured.length < CRON_TOKEN_MIN_LENGTH) return false;
  const header = request.headers.authorization;
  if (header === undefined || !header.startsWith("Bearer ")) return false;
  return secretEquals(header.slice("Bearer ".length), configured);
}

// ---------------------------------------------------------------------------
// Error-reporting check.
//
// Proves that a production failure reaches Sentry, through the same path a
// real one takes: the handler throws, the error normaliser logs it and hands
// the raw error to the Sentry capture hook, the event is scrubbed, and the
// caller receives the ordinary 500 envelope. Run it after a deploy or a DSN
// change; a 500 here plus a SentryVerificationError issue in the venviewer-api
// project means errors are arriving. It reads and writes no data.
// ---------------------------------------------------------------------------

/** The deliberate error the check throws; its name keeps it grouped as one
 *  Sentry issue, apart from any real failure. */
export class SentryVerificationError extends Error {
  override readonly name = "SentryVerificationError";
}

// ---------------------------------------------------------------------------
// Plugin — admin-only endpoints
// ---------------------------------------------------------------------------

export async function adminRoutes(
  server: FastifyInstance,
  opts: {
    db: Database;
    pageFetcher?: PageFetcher;
    /** Where orphaned uploads' objects are deleted; without it, orphans wait. */
    uploadObjects?: UploadObjectStore;
  },
): Promise<void> {
  const { db } = opts;
  const uploadObjects: UploadObjectStore = opts.uploadObjects ?? { remove: () => Promise.resolve(false) };
  const pageFetcher = opts.pageFetcher ?? createHttpsPageFetcher({ log: server.log });

  // POST /admin/cleanup — trigger manual cleanup of the versions of a layout
  // that came with an enquiry which has gone, stale preview configs,
  // orphaned uploads, guests' allergy notes past their retention, remembered
  // allergy notes unused for the period the client agreed to, people and lone
  // enquiries past 24 months, and suppliers' contacts and notes a year after
  // their booking ends.
  //
  // Every pass runs even when one before it could not, as in the nightly job
  // (scripts/run-cleanup.ts): each keeps a promise of its own. The answer is
  // then 500 CLEANUP_INCOMPLETE, naming the passes that could not run by their
  // failure's class and SQLSTATE only, with what the others did under the
  // names a whole run gives them and null where nobody knows.
  server.post("/cleanup", {
    preHandler: [authenticate, authorizePlatformAdmin()],
  }, (request, reply) => longPass(request, async () => {
    const did: string[] = [];
    const failures: { readonly pass: string; readonly why: string }[] = [];
    async function pass<T>(name: string, run: () => Promise<T>, say: (result: T) => string): Promise<T | null> {
      try {
        const result = await run();
        did.push(say(result));
        return result;
      } catch (error) {
        failures.push({ pass: name, why: describeFailure(error) });
        reportFailureAfterWrite(request.log, error, {
          event: "cleanup.pass_failed",
          message: "A clean-up pass could not run; the passes after it still run",
          fields: { pass: name },
          tags: { "cleanup.pass": name },
        });
        return null;
      }
    }

    // First, as in the scheduled job: such a version alone would keep its layout from the sweep.
    const enquiryVersions = await pass("versions of removed enquiries", () => removeVersionsOfGoneEnquiries(db),
      (result) => `removed ${String(result.versions)} version(s) of a layout whose enquiry has gone` + sentence(enquiryVersionsFailureSentence(result)));
    const deletedConfigs = await pass("stale preview configurations", () => cleanupPreviewConfigurations(db),
      (count) => `deleted ${String(count)} stale preview configuration(s)`);
    const orphanedFiles = await pass("orphaned files", () => cleanupOrphanedFiles(db, uploadObjects),
      (files) => `deleted ${String(files.deleted)} orphaned file(s)`);
    const dietaryNotes = await pass("allergy notes", () => removeLapsedDietaryNotes(db),
      (notes) => `removed the allergy note from ${String(notes.layouts)} layout(s) and ${String(notes.sheets)} event sheet(s)`
        + ` past their retention, and from ${String(notes.actionLog)} logged change(s)`
        + allergyFailureSentences(notes).map((kept) => `; ${kept}`).join("")
        + `; removed the notes on single pieces from ${String(notes.pieceNotes.layouts)} layout(s)`
        + sentence(pieceNoteFailureSentence(notes.pieceNotes)));
    const planGuests = await pass("guests of plans", () => removeLapsedPlanGuests(db),
      (guests) => `removed ${String(guests.guests)} guest(s) from ${String(guests.plans)} plan(s) that were deleted or whose day has come`
        + sentence(planGuestFailureSentence(guests)));
    const rememberedNotes = await pass("remembered allergy notes", () => removeUnusedRememberedNotes(db),
      (notes) => `removed ${String(notes.removed)} remembered note(s) unused for the agreed period`);
    const people = await pass("24-month people", () => eraseLapsedPeople(db),
      (lapsed) => (lapsed.off
        ? `the 24-month people pass is off (${describePeopleRetentionStart(process.env[PEOPLE_RETENTION_START_VARIABLE])})`
        : `erased ${String(lapsed.people)} person(s) and ${String(lapsed.enquiries)} enquiry(ies) 24 months after the last contact`
          + `, leaving ${String(lapsed.deferred.people + lapsed.deferred.enquiries)} for another run`
          + sentence(peopleFailureSentence(lapsed))));
    const supplierContacts = await pass("supplier contacts", () => clearLapsedSupplierContacts(db),
      (contacts) => `cleared the contact and note from ${String(contacts.arrivals)} supplier arrival(s) past their retention`);

    const counts = {
      enquiryVersions,
      deletedConfigs,
      deletedFiles: orphanedFiles?.deleted ?? null,
      keptOrphanedFiles: orphanedFiles?.kept ?? null,
      dietaryNotes,
      planGuests,
      rememberedNotes,
      people,
      supplierContacts,
    };
    if (failures.length === 0) return { data: { ...counts, message: `Clean-up done: ${did.join("; ")}` } };
    const passes = String(did.length + failures.length);
    const named = failures.map((failure) => `${failure.pass}: ${failure.why}`).join("; ");
    return reply.status(500).send({
      error: (did.length === 0
        ? `None of the ${passes} clean-up passes could run: ${named}.`
        : `${String(failures.length)} of the ${passes} clean-up passes could not run: ${named}. The others ran: ${did.join("; ")}.`)
        + " Run it again once the cause is cleared.",
      code: "CLEANUP_INCOMPLETE",
      details: { ...counts, failedPasses: failures.map((failure) => failure.pass) },
    });
  }));

  // POST /admin/retention/supplier-contacts — what the supplier contact pass
  // would clear now, changing nothing. The rehearsal before a real pass.
  server.post("/retention/supplier-contacts", {
    preHandler: [authenticate, authorizePlatformAdmin()],
  }, (request) => longPass(request, async () => ({ data: await clearLapsedSupplierContacts(db, { dryRun: true }) })));

  // POST /admin/retention/dietary-notes — what the retention pass would
  // remove now, changing nothing. The rehearsal before a real pass.
  server.post("/retention/dietary-notes", {
    preHandler: [authenticate, authorizePlatformAdmin()],
  }, (request) => longPass(request, async () => {
    const layoutNotes = await removeLapsedDietaryNotes(db, { dryRun: true });
    const rememberedNotes = await removeUnusedRememberedNotes(db, { dryRun: true });
    return { data: { ...layoutNotes, rememberedNotes } };
  }));

  // POST /admin/retention/plan-guests — how many guests the pass would take
  // away now, and from how many plans, changing nothing.
  server.post("/retention/plan-guests", {
    preHandler: [authenticate, authorizePlatformAdmin()],
  }, (request) => longPass(request, async () => ({ data: await removeLapsedPlanGuests(db, { dryRun: true }) })));

  // POST /admin/retention/people — what the 24-month pass would do now,
  // changing nothing: every step runs inside one transaction that is rolled
  // back, so the counts are exactly the night's. It also lists, by id only,
  // the people kept for a booking or a contract (the six-year rule is done by
  // hand, docs/operations/erasure-requests.md); the nightly log carries counts.
  server.post("/retention/people", {
    preHandler: [authenticate, authorizePlatformAdmin()],
  }, (request) => longPass(request, async () => ({
    data: {
      ...await eraseLapsedPeople(db, { dryRun: true }),
      // POST /admin/cleanup's own setting, from the API's environment: the
      // first day, whether a real run here erases now, and why. The nightly
      // job reads the repository variable instead, and its log says its own.
      firstDay: peopleRetentionSwitch(process.env[PEOPLE_RETENTION_START_VARIABLE], new Date()),
    },
  })));

  // -------------------------------------------------------------------------
  // POST /admin/prune-snapshots — retention for `configuration_sheet_snapshots`
  //
  // Two modes:
  //   - body.configId absent   → prune across EVERY archived config
  //   - body.configId present  → prune just that config (admin override
  //                               for an explicit ask)
  //
  // Non-archived configs are never touched by the global-mode path;
  // see the `pruneArchivedConfigSnapshots` comment for rationale.
  // Retention count defaults to 3 (see `DEFAULT_SNAPSHOT_RETENTION`);
  // operators can override via body.keep.
  //
  // Idempotent: re-running produces deleted=0 on the second pass.
  // -------------------------------------------------------------------------

  const PruneBody = z.object({
    configId: z.uuid().optional(),
    keep: z.number().int().min(1).max(100).optional(),
  });

  server.post("/prune-snapshots", {
    preHandler: [authenticate, authorizePlatformAdmin()],
  }, async (request, reply) => {
    const body = PruneBody.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({
        error: "Invalid body",
        code: "VALIDATION_ERROR",
        details: body.error.issues,
      });
    }
    const keep = body.data.keep ?? DEFAULT_SNAPSHOT_RETENTION;
    const { configId } = body.data;
    const result = await longPass(request, () => (configId !== undefined
      ? pruneSnapshotsForConfig(db, configId, keep)
      : pruneArchivedConfigSnapshots(db, keep)));
    return {
      data: {
        scope: body.data.configId !== undefined ? "single-config" : "all-archived",
        configId: body.data.configId ?? null,
        keep,
        deleted: result.deleted,
        kept: result.kept,
      },
    };
  });

  // -------------------------------------------------------------------------
  // POST /admin/diary/hold-reminders — run the T-7/3/1 hold-reminder
  // delivery pass (T-527). Idempotent: `email_sends` unique keys dedupe
  // repeats, so the workflow can retry within a morning without double
  // sends. `dryRun: true` reports what WOULD send without sending — the
  // rehearsal Blake checks before the schedule is switched on (T-619).
  //
  // Two identities reach it (T-619): a signed-in platform administrator, or
  // the scheduled workflow presenting `DIARY_CRON_TOKEN`. The token path skips
  // Clerk entirely — there is no `request.user` to set and none is read here.
  //
  // A real pass is refused while email delivery is not configured: without
  // RESEND_API_KEY every send is recorded as "dev_mode" under the reminder's
  // idempotency key, so the pass would report success and that reminder
  // could never be sent afterwards. A dry run still reports, and says so.
  // -------------------------------------------------------------------------

  // Strict: a misspelt `dryRun` must be refused, never taken for a real pass.
  const HoldRemindersBody = z.object({
    dryRun: z.boolean().optional(),
  }).strict();

  // Two preHandlers rather than one wrapper: when `authenticate` answers 401
  // Fastify stops the lifecycle, so the second never runs. Nothing here
  // inspects `reply.sent` — a wrapper that guessed wrong would run the admin
  // check against an unset `request.user`.
  const cronAuthorised = new WeakSet<FastifyRequest>();

  const authenticateOrCron = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (hasCronToken(request)) {
      cronAuthorised.add(request);
      request.log.info({ actor: "diary-cron" }, "hold-reminder pass authorised by service token");
      return;
    }
    await authenticate(request, reply);
  };

  const platformAdminOrCron = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (cronAuthorised.has(request)) return;
    await authorizePlatformAdmin()(request, reply);
  };

  server.post("/diary/hold-reminders", {
    preHandler: [authenticateOrCron, platformAdminOrCron],
  }, async (request, reply) => {
    const body = HoldRemindersBody.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({
        error: "Invalid body",
        code: "VALIDATION_ERROR",
        details: body.error.issues,
      });
    }
    const dryRun = body.data.dryRun ?? false;
    const emailDelivery = isEmailDeliveryConfigured() ? "configured" : "not_configured";
    if (!dryRun && emailDelivery === "not_configured") {
      return reply.status(503).send({
        error: "Email delivery is not configured on this API (RESEND_API_KEY is unset). No reminder was sent and none was marked as sent.",
        code: "EMAIL_NOT_CONFIGURED",
      });
    }
    const summary = await longPass(request, () => runHoldReminderPass({ db, dryRun, logger: request.log }));
    return { data: { ...summary, emailDelivery } };
  });

  // -------------------------------------------------------------------------
  // POST /admin/competitor-watch/page-checks — the competitor watch's
  // page-change pass for every venue: each page a person has recorded as
  // allowed (terms and robots.txt read), at most weekly, robots.txt obeyed,
  // a hash and a date kept, never a price. The same pass a venue's own
  // "Check the pages now" runs for its set (routes/competitor-watch.ts).
  //
  // Two identities, as for the hold reminders: a signed-in platform
  // administrator, or the Competitor page check workflow presenting
  // COMPETITOR_WATCH_CRON_TOKEN (its own secret, so the reminder token
  // cannot run it). The workflow's schedule stays commented out until Blake
  // approves it. The answer carries counts only: the workflow's summary is
  // public, so it never names a venue or a competitor.
  // -------------------------------------------------------------------------

  const pageCheckCron = new WeakSet<FastifyRequest>();

  const authenticateOrPageCheckCron = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (hasCronToken(request, "COMPETITOR_WATCH_CRON_TOKEN")) {
      pageCheckCron.add(request);
      request.log.info({ actor: "competitor-watch-cron" }, "page-check pass authorised by service token");
      return;
    }
    await authenticate(request, reply);
  };

  const platformAdminOrPageCheckCron = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (pageCheckCron.has(request)) return;
    await authorizePlatformAdmin()(request, reply);
  };

  server.post("/competitor-watch/page-checks", {
    preHandler: [authenticateOrPageCheckCron, platformAdminOrPageCheckCron],
  }, async (request) => {
    const scheduled = pageCheckCron.has(request);
    const run = await longPass(request, () => runPageChecks(db, {
      venueId: null,
      now: new Date(),
      fetcher: pageFetcher,
      log: request.log,
      runBy: scheduled ? "schedule" : "person",
      triggeredBy: scheduled ? null : request.user.id,
    }));
    const outcomes: Record<string, number> = {};
    for (const result of run.results) outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
    return { data: { checkedAt: run.checkedAt, pages: run.results.length, outcomes } };
  });

  // POST /admin/observability/sentry-check — see SentryVerificationError.
  server.post("/observability/sentry-check", {
    preHandler: [authenticate, authorizePlatformAdmin()],
  }, async () => {
    throw new SentryVerificationError(
      "Deliberate error from POST /admin/observability/sentry-check, raised to prove production errors reach Sentry.",
    );
  });
}
