import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { Resend } from "resend";
import { templateCapabilityPaths } from "@omnitwin/types";
import { emailSends } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { keptUntilClosed, unattended } from "../db/connection-wait.js";
import { scrubErrorMessage } from "../observability/redact.js";
import { captureBackgroundError } from "../observability/sentry.js";
import { testMailAddressFor } from "./email-venue.js";
import { TEST_MAIL_ADDRESS, TEST_VENUE_SUBJECT } from "./test-venue.js";

// ---------------------------------------------------------------------------
// Email service
//
// Transactional sends go through five guarantees:
//
//   1. Idempotency. Every send has an `idempotencyKey` that the caller
//      derives from the business event ("enquiry-approved:{id}",
//      "enquiry-new:{enquiryId}:{hallkeeperId}"). Before calling Resend
//      we INSERT a row into `email_sends` keyed on that value. The
//      column has a UNIQUE constraint — a concurrent or replayed attempt
//      hits PG error 23505, which we treat as "already sent", and the
//      second send is a no-op. Survives process restarts. The exception is
//      a send that failed: a replay reclaims its row (compare-and-set from
//      "failed" to "pending", so one concurrent replay wins) and tries the
//      provider again. The hold-reminder pass replays by design. A send
//      may also keep a limit (SendLimit): it is decided under the limit's
//      advisory lock in the transaction that writes its row, and one the
//      limit refuses is recorded as "suppressed" and never sent. A replay
//      that reclaims a failed row is decided under the limit again.
//
//   2. Bounded retry with exponential backoff. Network errors, 5xx and
//      429 responses retry (250, 500, 1000, 2000 ms). 4xx responses are
//      permanent and fail immediately — no point retrying a bad address.
//
//   3. Structured logging. Every attempt, success, failure, and dedup
//      emits a record with {event, idempotencyKey, ...}. The logger is
//      injected — routes pass `request.log` (Fastify pino) so the request
//      id is in every line; tests inject a capture. No record names the
//      recipient: an address in the logs is personal data copied to every
//      log reader and drain. The `email_sends` row keyed by the same
//      idempotencyKey holds it for whoever may read the database.
//
//   4. Audit trail. The `email_sends` row is updated with final status
//      ("sent" / "failed" / "dev_mode"), the provider message id, and
//      the attempt count. A reviewer can reconstruct every send.
//
//   5. A test venue's email reaches nobody else. Before anything is
//      written, the venue the email is about is read from the record its key
//      names (services/email-venue.ts). When that is a marked test venue the
//      email goes to the venue's one controlled address, its subject says so
//      and its row names that address. Without an address it could go to,
//      the row says "not_sent" and no provider is called. When the venue
//      cannot be read, nothing goes: not knowing is no reason to send.
//
// A send with `once` (OnceOnlySend) keeps a sixth: pressed again after an
// answer nobody got, it is still one email. The provider is given its key,
// so a try it took and never answered is answered on the next, and a row
// left "pending" by a try that ended badly may be taken over while the
// provider still remembers the key.
//
// Known gaps of a send without `once` (documented rather than hidden):
//   - If a process crashes between the INSERT and the Resend call, the
//     row stays at status="pending". No future attempt will retry it;
//     a human has to inspect and requeue. The same holds when the provider
//     accepts the email and recording "sent" fails: the row stays pending
//     and `email.sent_unrecorded` is logged, so it is never sent twice.
//     A durable worker with
//     pending-row timeouts is the next evolution — out of scope for the
//     first shipping version.
//   - If a concurrent duplicate arrives mid-flight (before the first
//     attempt finishes), the concurrent caller gets a "success"
//     response even though delivery is still in flight. This is fine
//     operationally — the original attempt WILL finish — but it means
//     "success" reads as "already being handled", not "already
//     delivered". Callers must not use this return as a write-trigger
//     for downstream side effects.
// ---------------------------------------------------------------------------

export interface EmailPayload {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
}

/** Minimal structural subset of Fastify's `FastifyBaseLogger` / pino. */
export interface EmailLogger {
  readonly info: (obj: Record<string, unknown>, msg?: string) => void;
  readonly warn: (obj: Record<string, unknown>, msg?: string) => void;
  readonly error: (obj: Record<string, unknown>, msg?: string) => void;
}

const NOOP_LOGGER: EmailLogger = {
  info: () => { /* noop */ },
  warn: () => { /* noop */ },
  error: () => { /* noop */ },
};

/** The transaction a send's limit reads in. */
export type EmailTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * A limit a send keeps, decided in the transaction that records the send. The
 * transaction first takes the advisory lock on `lockKey`'s hash, so two sends
 * under one key are decided one after the other and the second sees the
 * first's row; `allows` then reads, under that lock, whether this one may go.
 * One it refuses is recorded as "suppressed" and handed to no provider. A
 * replay that takes over a send that failed is decided again, the same way.
 * The key is hashed, never stored or logged; it holds nothing the row does not.
 */
export interface SendLimit {
  readonly lockKey: string;
  readonly allows: (tx: EmailTransaction) => Promise<boolean>;
}

export interface SendOptions {
  readonly db: Database;
  /** Stable key deduping business-level duplicates. See module comment. */
  readonly idempotencyKey: string;
  readonly logger?: EmailLogger;
  /** A limit this send keeps (SendLimit); none when absent. */
  readonly limit?: SendLimit;
  /** Test hook — override the retry sleep so tests don't burn real ms. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Asked again before each retry after a failure the provider may recover
   *  from: false when the email is no longer to go (its recipient is no
   *  longer the one to tell). The send stops there, recorded as failed, so a
   *  later replay decides afresh; one that goes once is left as nobody can
   *  tell where an earlier try of it may have been taken. Absent, every retry
   *  goes. */
  readonly stillWanted?: () => Promise<boolean>;
  /** A send that goes once, however often it is asked for (OnceOnlySend).
   *  `limit` is not read for it. */
  readonly once?: OnceOnlySend;
  /** Told when an earlier send under this key had already settled it (sent,
   *  begun and not finished, or held back), so nothing went this time. Not
   *  finished may mean never: see the known gaps above. The answer stays
   *  true; a caller that counts what it sent needs the difference. */
  readonly onSettledBefore?: () => void;
}

const RETRY_DELAYS_MS: readonly number[] = [250, 500, 1000, 2000];

// ---------------------------------------------------------------------------
// A send that goes once, however often it is asked for
//
// A letter somebody wrote and pressed Send on: a second copy in the same inbox
// is worse than a delay. Without this, a try the provider took but never
// answered was followed by another, and both arrived. So the provider is given
// the send's own key (its Idempotency-Key): for 24 hours it answers the same
// key with the email it already took, sends nothing more, and keeps no memory
// of a request it refused.
//
// Its row then tells four things apart, for whoever reads it by its key
// (services/email-standing.ts):
//
//   sent                     the provider took it
//   failed                   the provider refused it: nothing went
//   pending, `last_error`    every try ended without an answer that says
//                            whether it was taken
//   pending, no `last_error` on its way, or, once it has been still for
//                            ONCE_QUIET_SECONDS, left behind by a process that
//                            stopped
//
// Asked for again, a send that did not go is begun afresh, and one nobody can
// tell of is handed over under the same key for ONCE_KNOWN_HOURS after it was
// begun (`first_tried_at`), while the provider still remembers it. After that
// it is never handed over again.
// ---------------------------------------------------------------------------

export interface OnceOnlySend {
  /** Asked in the transaction that begins the send, before its row is written.
   *  What it locks is held until that commits, so a row that names somebody is
   *  never written behind an erasure of them. False: what the email is about
   *  has gone, so nothing is recorded and nothing is sent. */
  readonly stillThere: (tx: EmailTransaction) => Promise<boolean>;
  /** Run in the transaction that records the email as sent, before its row is
   *  written: what is true only once the email has gone. */
  readonly whenSent: (tx: EmailTransaction) => Promise<void>;
  /** The key is only ever used for one letter to one address, whose words can have changed between two tries: a name
   *  put right, an event moved. The provider keeps a key once it has taken an email under it, so "this key came with
   *  other contents" then says that the letter went, in the words it had. Left out where the address can change too: of
   *  that one nobody can tell from here whom it reached. */
  readonly oneAddress?: true;
}

/** Longer than every try of one send takes: a row still for this long has nobody working on it. */
export const ONCE_QUIET_SECONDS = 75;
/** Inside the provider's 24 hours. */
export const ONCE_KNOWN_HOURS = 23;
/** How long one try waits for the provider; its library waits without end. */
const ONCE_TRY_MS = 10_000;

// ---------------------------------------------------------------------------
// Sender identity — EMAIL_FROM / EMAIL_REPLY_TO
//
// EMAIL_FROM is set per deployment (a Railway variable) to the VENUE's name
// and sending address, e.g. `Trades Hall Glasgow <events@example.test>`, so a
// client acknowledgement arrives from the venue rather than from the platform.
// EMAIL_REPLY_TO is the monitored inbox a reply must land in; when it is unset,
// replies fall back to the From address.
//
// The fallback below is the platform identity and is deliberately reported in
// logs: if a production send is going out as VenViewer, the variable is not
// set, and that is a configuration fault to fix — not a silent default.
// ---------------------------------------------------------------------------

export const DEFAULT_EMAIL_FROM = "VenViewer <notifications@venviewer.com>";

/** The From header this process will actually send with. */
export function resolveEmailFrom(): string {
  const configured = (process.env["EMAIL_FROM"] ?? "").trim();
  return configured === "" ? DEFAULT_EMAIL_FROM : configured;
}

/** The monitored Reply-To, or null to let replies go to the From address. */
export function resolveEmailReplyTo(): string | null {
  const configured = (process.env["EMAIL_REPLY_TO"] ?? "").trim();
  return configured === "" ? null : configured;
}

/** True when EMAIL_FROM is still the platform fallback — i.e. nobody has set
 *  the venue's sending identity for this deployment. */
export function isDefaultEmailFrom(): boolean {
  return resolveEmailFrom() === DEFAULT_EMAIL_FROM;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

// ---------------------------------------------------------------------------
// Resend client — lazy singleton so tests can populate RESEND_API_KEY after
// import order has already run.
// ---------------------------------------------------------------------------

let resendClient: Resend | null = null;
let resendInitialized = false;

function getResendClient(): Resend | null {
  if (resendInitialized) return resendClient;
  resendInitialized = true;
  const apiKey = process.env["RESEND_API_KEY"];
  if (apiKey !== undefined && apiKey !== "") {
    resendClient = new Resend(apiKey);
  }
  return resendClient;
}

/** True when this process can hand email to the provider. Without it every
 *  send is recorded as "dev_mode" — and the idempotency key it writes means
 *  that reminder will never be sent later either. Callers that run
 *  unattended check this first (POST /admin/diary/hold-reminders, T-619). */
export function isEmailDeliveryConfigured(): boolean {
  return (process.env["RESEND_API_KEY"] ?? "") !== "";
}

/** Test-only: reset the lazy singleton so a fresh RESEND_API_KEY can take effect. */
export function __resetResendClientForTests(): void {
  resendClient = null;
  resendInitialized = false;
}

// ---------------------------------------------------------------------------
// Error classification
// ---------------------------------------------------------------------------

function statusCodeOf(err: unknown): number | undefined {
  if (err === null || typeof err !== "object") return undefined;
  const candidate = (err as { statusCode?: unknown }).statusCode;
  if (typeof candidate === "number") return candidate;
  const alt = (err as { status?: unknown }).status;
  if (typeof alt === "number") return alt;
  return undefined;
}

/**
 * Transient failures retry. Network errors (no status) + 5xx + 429 are
 * transient. 4xx is permanent (bad address, auth, malformed payload).
 */
function isTransientError(err: unknown): boolean {
  if (err === null || err === undefined) return false;
  if (providerErrorName(err) === STILL_IN_PROGRESS) return true;
  const code = statusCodeOf(err);
  if (code === undefined) return true; // no statusCode → network/timeout
  return code >= 500 || code === 429;
}

/** The provider's own name for what went wrong; null when it gave none. */
function providerErrorName(err: unknown): string | null {
  if (err === null || typeof err !== "object") return null;
  const name = (err as { name?: unknown }).name;
  return typeof name === "string" && /^[a-z_]+$/u.test(name) ? name : null;
}

/** Answers only a send whose key the provider has can meet: an earlier try
 *  with the key is not finished; or the key came back with other contents. */
const STILL_IN_PROGRESS = "concurrent_idempotent_requests";
const OTHER_CONTENTS = "invalid_idempotent_request";

/** Whether the provider may have taken the email on a try that failed: it gave
 *  no answer, it met a fault of its own, or it knows the key from an earlier
 *  try. Any other answer is a refusal, for good or for now. */
function mayHaveTaken(err: unknown): boolean {
  const name = providerErrorName(err);
  if (name === STILL_IN_PROGRESS || name === OTHER_CONTENTS) return true;
  const code = statusCodeOf(err);
  return code === undefined || code >= 500;
}

/**
 * How a send that goes once is left when its last try fails. "failed" only
 * when the provider itself says that nothing went: every try was refused, or
 * the last refused the contents, which it would have refused each time. The
 * provider's number and name for it go first, for whoever says why.
 */
function onceLeftAs(err: unknown, lastError: string, untold: boolean): { readonly status: "failed" | "pending"; readonly lastError: string } {
  const code = statusCodeOf(err);
  const name = providerErrorName(err);
  const contentsRefused = (code === 400 || code === 422) && !mayHaveTaken(err);
  const named = [...(code === undefined ? [] : [String(code)]), ...(name === null ? [] : [name])].join(" ");
  return { status: untold && !contentsRefused ? "pending" : "failed", lastError: named === "" ? lastError : `${named}: ${lastError}` };
}

// Read for the log and for `email_sends.last_error`. A drizzle failure's
// message carries the query parameters (the recipient, the subject), so every
// message goes through `scrubErrorMessage`, which also replaces the address a
// provider's refusal can quote. A link it quotes out of the letter loses the
// part that opens it.
function errorMessage(err: unknown): string {
  return scrubErrorMessage(templateCapabilityPaths(rawErrorMessage(err)));
}

function rawErrorMessage(err: unknown): string {
  if (err === null || err === undefined) return "unknown error";
  if (err instanceof Error) return err.message;
  if (typeof err === "object") {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string") return msg;
    try {
      return JSON.stringify(err);
    } catch {
      return "unknown error";
    }
  }
  if (typeof err === "string") return err;
  if (typeof err === "number" || typeof err === "boolean") return String(err);
  return "unknown error";
}

/** PostgreSQL error code 23505 = unique_violation. */
function isUniqueViolation(err: unknown): boolean {
  if (err === null || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  if (code === "23505") return true;
  const cause = (err as { cause?: unknown }).cause;
  if (typeof cause === "object" && cause !== null && (cause as { code?: unknown }).code === "23505") {
    return true;
  }
  const msg = errorMessage(err);
  return msg.includes("duplicate key value") || msg.includes("unique constraint");
}

// ---------------------------------------------------------------------------
// Main send routine
// ---------------------------------------------------------------------------

export async function sendEmail(
  asked: EmailPayload,
  options: SendOptions,
): Promise<boolean> {
  const { db, idempotencyKey, once } = options;
  const logger = options.logger ?? NOOP_LOGGER;
  const sleep = options.sleep ?? defaultSleep;

  // 0. Whose email this is, and where a test venue's goes instead (guarantee
  // 5). From here on `payload` is the only one there is to send.
  let testMailTo: string | null;
  try {
    testMailTo = await testMailAddressFor(db, idempotencyKey);
  } catch (err) {
    logger.error({
      event: "email.venue_unread",
      idempotencyKey,
      error: errorMessage(err),
    }, "email.venue_unread");
    return false;
  }
  if (testMailTo !== null && !TEST_MAIL_ADDRESS.test(testMailTo)) {
    return recordNotSent(db, logger, asked, idempotencyKey);
  }
  // Whether an earlier try may have reached the provider, whatever this one's end.
  let untold = false;
  const payload: EmailPayload = testMailTo === null
    ? asked
    : { to: testMailTo, subject: `${TEST_VENUE_SUBJECT} ${asked.subject}`, html: asked.html };

  // 1. Atomic dedup via the UNIQUE(idempotency_key) constraint. A send under
  // a limit is decided and recorded in one transaction (SendLimit).
  let recorded: RecordedAs = "pending";
  try {
    if (once === undefined) {
      recorded = await recordSend(db, payload, idempotencyKey, options.limit);
    } else {
      const begun = await beginOnce(db, payload, idempotencyKey, once);
      if (begun === "gone") {
        logger.info({ event: "email.record_gone", idempotencyKey }, "email.record_gone");
        return false;
      }
      if (begun === "settled") {
        logger.info({ event: "email.dedup_skip", idempotencyKey }, "email.dedup_skip");
        options.onSettledBefore?.();
        return true;
      }
      untold = begun === "resumed";
      if (begun !== "new") logger.info({ event: "email.retry_after_failure", idempotencyKey }, "email.retry_after_failure");
    }
  } catch (err) {
    if (!isUniqueViolation(err)) {
      logger.error({
        event: "email.audit_insert_failed",
        idempotencyKey,
        error: errorMessage(err),
      }, "email.audit_insert_failed");
      return false;
    }
    // Sent, still in flight, held back by its limit or recorded in dev mode:
    // already handled. A send that failed is the one state a replay may take
    // over, and only one replay can: the status is part of the UPDATE's own
    // WHERE. Under a limit the replay is decided again (reclaimFailedSend).
    let reclaimed: RecordedAs | null;
    try {
      reclaimed = await reclaimFailedSend(db, payload, idempotencyKey, options.limit);
    } catch (reclaimError) {
      logger.error({
        event: "email.audit_insert_failed",
        idempotencyKey,
        error: errorMessage(reclaimError),
      }, "email.audit_insert_failed");
      return false;
    }
    if (reclaimed === null) {
      logger.info({
        event: "email.dedup_skip",
        idempotencyKey,
      }, "email.dedup_skip");
      options.onSettledBefore?.();
      return true;
    }
    recorded = reclaimed;
    if (reclaimed === "pending") {
      logger.info({
        event: "email.retry_after_failure",
        idempotencyKey,
      }, "email.retry_after_failure");
    }
  }
  if (recorded === "suppressed") {
    logger.info({
      event: "email.suppressed",
      idempotencyKey,
    }, "email.suppressed");
    return true;
  }

  // 2. Dev mode — no API key set. Audit row records a clear "dev_mode"
  // status so a reviewer can distinguish "no provider" from "provider
  // succeeded".
  const client = getResendClient();
  const emailFrom = resolveEmailFrom();
  const replyTo = resolveEmailReplyTo();
  if (client !== null && isDefaultEmailFrom()) {
    // Not fatal, but a client acknowledgement signed by the venue and sent
    // from the platform's address is a configuration fault worth seeing.
    logger.warn({
      event: "email.default_sender",
      idempotencyKey,
      from: emailFrom,
    }, "email.default_sender");
  }
  if (client === null) {
    logger.warn({
      event: "email.dev_mode_skip",
      idempotencyKey,
    }, "email.dev_mode_skip");
    await db.update(emailSends)
      .set({ status: "dev_mode", sentAt: new Date(), updatedAt: new Date() })
      .where(eq(emailSends.idempotencyKey, idempotencyKey));
    return true;
  }

  // 3. Retry loop. `attempt` runs 0..N where N = RETRY_DELAYS_MS.length;
  // the loop exits either on success, permanent failure, or exhaustion.
  // Only the provider call is retried. Recording its outcome is a database
  // write whose failure says nothing about the provider: a database error
  // has no HTTP status, so classifying it would read it as a network fault
  // and send an email the provider had already accepted a second time.
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    let result: unknown;
    let providerError: unknown;
    let failed = false;
    let event: "email.send_exception" | "email.send_attempt_failed" = "email.send_attempt_failed";
    try {
      const message = {
        from: emailFrom,
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
        // Omitted entirely when unset so Resend keeps its own default
        // (replies go to From) rather than receiving an empty header.
        ...(replyTo === null ? {} : { replyTo }),
      };
      result = once === undefined
        ? await client.emails.send(message)
        : await answeredWithin(ONCE_TRY_MS, client.emails.send(message, { idempotencyKey }));
      // Resend's SDK returns `{ data, error }` — inspect error first.
      providerError = (result as { error?: unknown }).error;
      failed = providerError !== null && providerError !== undefined;
    } catch (err) {
      providerError = err;
      failed = true;
      event = "email.send_exception";
    }

    // The key came back with other contents: an earlier try took the letter, in the words it had then.
    const wentBefore = failed && once?.oneAddress === true && providerErrorName(providerError) === OTHER_CONTENTS;
    if (failed && !wentBefore) {
      const lastError = errorMessage(providerError);
      const transient = isTransientError(providerError);
      logger.warn({
        event,
        idempotencyKey,
        attempt,
        transient,
        error: lastError,
      }, event);
      // Why the send ends here, or null while another try is to come.
      let ended = !transient || attempt >= RETRY_DELAYS_MS.length ? lastError : null;
      let calledOff = false;
      if (ended === null) {
        const delay = RETRY_DELAYS_MS[attempt];
        if (delay !== undefined) await sleep(delay);
        if (options.stillWanted !== undefined && !(await options.stillWanted())) {
          ended = "No longer to be sent: asked again before a retry";
          calledOff = true;
        }
      }
      untold ||= mayHaveTaken(providerError);
      if (ended === null) continue;
      // One that was called off did not stop for what the provider said of the try before, so nothing of that is its reason.
      const outcome = once === undefined ? { status: "failed", lastError: ended } as const
        : calledOff ? { status: untold ? "pending" : "failed", lastError: ended } as const : onceLeftAs(providerError, ended, untold);
      await recordFailure(db, logger, idempotencyKey, { ...outcome, attempt });
      return false;
    }

    const messageId = wentBefore ? null : (result as { data?: { id?: string } | null }).data?.id ?? null;
    try {
      await recordSent(db, idempotencyKey, { messageId, attempts: attempt + 1, wentBefore }, once);
    } catch (recordError) {
      // Delivered but not recorded. The row stays "pending", which no replay
      // takes over, so the email is never sent twice; someone reconciles it
      // from this record (see "Known gaps" above). One that goes once is taken
      // over when it is asked for again, and the provider answers for it.
      logger.error({
        event: "email.sent_unrecorded",
        idempotencyKey,
        attempt,
        providerMessageId: messageId,
        error: errorMessage(recordError),
      }, "email.sent_unrecorded");
      return true;
    }
    const sentEvent = wentBefore ? "email.sent_before" : "email.sent";
    logger.info({
      event: sentEvent,
      idempotencyKey,
      attempt,
      providerMessageId: messageId,
    }, sentEvent);
    return true;
  }

  // Unreachable — every iteration either returns or continues.
  return false;
}

/** A test venue's email with no address it may go to: its row says so, and no
 *  provider is called. The column's check stores no such address; this holds if
 *  one is ever there all the same. */
async function recordNotSent(
  db: Database,
  logger: EmailLogger,
  asked: EmailPayload,
  idempotencyKey: string,
): Promise<boolean> {
  try {
    await db.insert(emailSends).values({
      idempotencyKey, recipient: asked.to, subject: asked.subject, status: "not_sent",
      lastError: "The test venue has no address its email may go to",
    }).onConflictDoNothing({ target: emailSends.idempotencyKey });
  } catch (err) {
    logger.error({
      event: "email.audit_insert_failed",
      idempotencyKey,
      error: errorMessage(err),
    }, "email.audit_insert_failed");
    return false;
  }
  logger.warn({
    event: "email.not_sent_test_venue",
    idempotencyKey,
  }, "email.not_sent_test_venue");
  return true;
}

/** How a send's row was first written. */
type RecordedAs = "pending" | "suppressed";

/** Writes the send's row before any provider is called: "pending", or, for a
 *  send its limit refuses, "suppressed" (decided under the limit's lock). */
async function recordSend(
  db: Database,
  payload: EmailPayload,
  idempotencyKey: string,
  limit: SendLimit | undefined,
): Promise<RecordedAs> {
  const row = (status: RecordedAs): typeof emailSends.$inferInsert =>
    ({ idempotencyKey, recipient: payload.to, subject: payload.subject, status });
  if (limit === undefined) {
    await db.insert(emailSends).values(row("pending"));
    return "pending";
  }
  return db.transaction(async (tx) => {
    const status = await decidedUnder(limit, tx);
    await tx.insert(emailSends).values(row(status));
    return status;
  });
}

/** How a send that goes once stands when it is asked for: "new"; "again", one
 *  that did not go; "resumed", one an earlier try may have handed over; already
 *  "settled" (sent, or on its way now, or too old to be sure of); or "gone". */
type Begun = "new" | "again" | "resumed" | "settled" | "gone";

/** Begins a send that goes once, or says why there is nothing to begin. Every
 *  way in is one statement on the row, so of two at once one hands it over. */
async function beginOnce(db: Database, payload: EmailPayload, idempotencyKey: string, once: OnceOnlySend): Promise<Begun> {
  return db.transaction(async (tx) => {
    if (!await once.stillThere(tx)) return "gone";
    const begun = { recipient: payload.to, subject: payload.subject, status: "pending", lastError: null, updatedAt: sql`now()` };
    const [written] = await tx.insert(emailSends)
      .values({ ...begun, idempotencyKey, firstTriedAt: sql`now()` })
      .onConflictDoNothing({ target: emailSends.idempotencyKey })
      .returning({ id: emailSends.id });
    if (written !== undefined) return "new";
    const own = eq(emailSends.idempotencyKey, idempotencyKey);
    // Refused, or handed to nobody: the provider holds nothing under the key.
    const [again] = await tx.update(emailSends).set({ ...begun, firstTriedAt: sql`now()` })
      .where(and(own, inArray(emailSends.status, ["failed", "dev_mode", "not_sent"])))
      .returning({ id: emailSends.id });
    if (again !== undefined) return "again";
    const [resumed] = await tx.update(emailSends).set(begun)
      .where(and(
        own,
        eq(emailSends.status, "pending"),
        or(isNotNull(emailSends.lastError), sql`${emailSends.updatedAt} < now() - make_interval(secs => ${ONCE_QUIET_SECONDS})`),
        sql`${emailSends.firstTriedAt} > now() - make_interval(hours => ${ONCE_KNOWN_HOURS})`,
      ))
      .returning({ id: emailSends.id });
    return resumed === undefined ? "settled" : "resumed";
  });
}

/** What the provider answers within the time, or an error that says it did not:
 *  the try itself may still land, which is what its key is for. */
async function answeredWithin<T>(ms: number, asked: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      asked,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { reject(new Error(`The provider did not answer within ${String(ms)} ms`)); }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Records that the provider took the email. For one that goes once, what is
 *  true only now is written in the same transaction and before the row, so
 *  that the record it is about is locked first, as an erasure locks it. One
 *  that an earlier try took went when it was first tried, as nearly as can be
 *  said here. */
async function recordSent(
  db: Database,
  idempotencyKey: string,
  sent: { readonly messageId: string | null; readonly attempts: number; readonly wentBefore: boolean },
  once: OnceOnlySend | undefined,
): Promise<void> {
  const taken = { status: "sent", providerMessageId: sent.messageId, attemptCount: sent.attempts } as const;
  if (once === undefined) {
    await db.update(emailSends).set({ ...taken, sentAt: new Date(), updatedAt: new Date() }).where(eq(emailSends.idempotencyKey, idempotencyKey));
    return;
  }
  await db.transaction(async (tx) => {
    await once.whenSent(tx);
    // One whose client had opened it before the provider answered was recorded then (services/proposal-emails.ts).
    const went = sent.wentBefore ? sql`coalesce(${emailSends.firstTriedAt}, now())` : sql`now()`;
    const sentAt = sql`CASE WHEN ${emailSends.status} = 'sent' THEN ${emailSends.sentAt} ELSE ${went} END`;
    await tx.update(emailSends).set({ ...taken, lastError: null, sentAt, updatedAt: sql`now()` })
      .where(eq(emailSends.idempotencyKey, idempotencyKey));
  });
}

/** Whether a send may go, decided under its limit's lock: "pending" when it
 *  may, "suppressed" when the limit refuses it. The lock lasts until the
 *  transaction ends, so the row written next is seen by the next to ask. */
async function decidedUnder(limit: SendLimit, tx: EmailTransaction): Promise<RecordedAs> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${limit.lockKey}, 0))`);
  return await limit.allows(tx) ? "pending" : "suppressed";
}

/** Takes over a send that failed, for a replay of its key: the row becomes
 *  "pending" again, or, when the send keeps a limit that now refuses it,
 *  "suppressed" (decided under the limit's lock, as a first send is). Null
 *  when the row is in any other state: another attempt owns it. */
async function reclaimFailedSend(
  db: Database,
  payload: EmailPayload,
  idempotencyKey: string,
  limit: SendLimit | undefined,
): Promise<RecordedAs | null> {
  const failed = and(eq(emailSends.idempotencyKey, idempotencyKey), eq(emailSends.status, "failed"));
  const taken = (status: RecordedAs): Partial<typeof emailSends.$inferInsert> =>
    ({ status, recipient: payload.to, subject: payload.subject, lastError: null, updatedAt: new Date() });
  if (limit === undefined) {
    const rows = await db.update(emailSends).set(taken("pending")).where(failed).returning({ id: emailSends.id });
    return rows.length === 0 ? null : "pending";
  }
  return db.transaction(async (tx) => {
    const status = await decidedUnder(limit, tx);
    const rows = await tx.update(emailSends).set(taken(status)).where(failed).returning({ id: emailSends.id });
    return rows.length === 0 ? null : status;
  });
}

/** The provider did not take the email. Mark the row failed so a replay may
 *  try again; if even that write fails, say so rather than throw. A send that
 *  goes once and may have been taken stays "pending", with why. */
async function recordFailure(
  db: Database,
  logger: EmailLogger,
  idempotencyKey: string,
  { status, lastError, attempt }: { readonly status: "failed" | "pending"; readonly lastError: string; readonly attempt: number },
): Promise<void> {
  try {
    // Never over a later try's "sent", should this one have been taken for dead.
    await db.update(emailSends)
      .set({ status, lastError, attemptCount: attempt + 1, updatedAt: new Date() })
      .where(and(eq(emailSends.idempotencyKey, idempotencyKey), eq(emailSends.status, "pending")));
  } catch (recordError) {
    logger.error({
      event: "email.failure_unrecorded",
      idempotencyKey,
      attempt,
      error: errorMessage(recordError),
    }, "email.failure_unrecorded");
  }
  const event = status === "failed" ? "email.send_failed" : "email.send_untold";
  logger.error({
    event,
    idempotencyKey,
    attempt,
    error: lastError,
  }, event);
}

// ---------------------------------------------------------------------------
// Fire-and-forget wrapper
//
// Routes respond to the HTTP request before delivery completes. The audit
// row is INSERTED on the next tick (not before the response), so there's
// still a window where the response ships before the row exists. For the
// shipping business (customer emails, hallkeeper notifications) this is
// acceptable: the API's 200 means "the transition is recorded", not "the
// email has landed in the inbox".
//
// Nobody waits for it, so its waits for a database connection take the
// pool's own limit, not the request's (db/connection-wait.ts): a busy minute
// delays the email instead of dropping it, and a closing pool waits for it.
// ---------------------------------------------------------------------------

export function sendEmailAsync(payload: EmailPayload, options: SendOptions): void {
  // Kept at once, before its next tick: a pool that closes in between still
  // waits for it, where one registered in the next tick could be cut off.
  void keptUntilClosed(unattended(() => new Promise<void>((resolve) => { setImmediate(resolve); })
    .then(() => sendEmail(payload, options)).catch((err: unknown) => {
      // sendEmail answers false for every failure it logs, so one that
      // rejects is one it did not (the dev-mode record, a throwing logger).
      // It is reported to error monitoring and logged here, never left as a
      // rejection nobody catches. The report goes first, as the logger may be
      // what failed; it never throws, and a logger that throws again is
      // caught, as there is nowhere left to say so.
      captureBackgroundError(err, { "email.event": "email.send_threw", "email.key": options.idempotencyKey });
      try {
        (options.logger ?? NOOP_LOGGER).error({
          event: "email.send_threw",
          idempotencyKey: options.idempotencyKey,
          error: errorMessage(err),
        }, "email.send_threw");
      } catch {
        // Nothing left to log with.
      }
    })));
}
