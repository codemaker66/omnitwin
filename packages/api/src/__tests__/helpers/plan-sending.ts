import { randomUUID } from "node:crypto";
import { PLAN_SEND_KEY_HEADER, PlanSendAnswerSchema, type PlanSendAnswer, type PlanSendRequest } from "@omnitwin/types/plan-send";
import type { FastifyInstance } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import * as schema from "../../db/schema.js";
import { setPlanSwitches } from "../../services/plan-switches.js";
import { everythingStoredOf, type Answered, type DeviceCopy, type SavingBench } from "./plan-saving.js";

// ---------------------------------------------------------------------------
// A device that sends a plan kept as one document to its venue, beside the one
// that saves it (./plan-saving.ts), and what the database holds of a send
// (tests only). What is sent is composed from the device's own copy.
// ---------------------------------------------------------------------------

export interface ComposedSend { readonly key: string; readonly body: PlanSendRequest }

/** One press of Send on the plan as this device has it: a key made for it, and the version on screen. */
export function composeSend(copy: Pick<DeviceCopy, "revision" | "digest" | "removals">, changes: Partial<PlanSendRequest> = {}): ComposedSend {
  return { key: randomUUID(), body: { revision: copy.revision, digest: copy.digest, removals: copy.removals, ...changes } };
}

/** Whatever this body is, sent to the submit of this plan; `key` null sends none. */
export function submitTo(server: FastifyInstance, planId: string, body: unknown, headers: Record<string, string>, key: string | null = null): Promise<Answered> {
  return server.inject({
    method: "POST", url: `/configurations/${planId}/review/submit`,
    headers: { "content-type": "application/json", ...headers, ...(key === null ? {} : { [PLAN_SEND_KEY_HEADER]: key }) }, payload: JSON.stringify(body),
  });
}

export const sendPlan = (server: FastifyInstance, planId: string, { key, body }: ComposedSend, headers: Record<string, string>): Promise<Answered> =>
  submitTo(server, planId, body, headers, key);

/** What a send that went was answered, which must be one: its header says what its body says. */
export function sentAnswer(answer: Answered): PlanSendAnswer["data"] {
  if (answer.statusCode !== 200) throw new Error(`The plan was not sent: ${String(answer.statusCode)} ${answer.body}`);
  const { data } = PlanSendAnswerSchema.parse(answer.json());
  if (answer.headers["idempotency-replay"] !== String(data.replayed)) throw new Error("The answer's header and its body disagree on whether it is a replay");
  return data;
}

/** Opens or closes sending, and leaves the other switches as they are. */
export async function setSending(pool: Pool, sendRoute: "open" | "closed"): Promise<void> {
  await setPlanSwitches(drizzle(pool, { schema }) as never, { sendRoute }, "TEST ONLY sending suite");
}

/** Runs a case that has the document plans to itself with sending open too; it closes again whatever happens. */
export async function withSendingOpen<T>(pool: Pool, work: () => Promise<T>): Promise<T> {
  await setSending(pool, "open");
  try {
    return await work();
  } finally {
    await setSending(pool, "closed");
  }
}

/** The bench's whileOpen, with sending open too. */
export const whileSending = <T>(bench: SavingBench, work: () => Promise<T>): Promise<T> => bench.whileOpen(() => withSendingOpen(bench.pool, work));

export interface StoredVersion {
  readonly id: string; readonly version: number; readonly source_hash: string; readonly created_by: string | null;
  /** The sheet, with the plan frozen in its key `plan`. */
  readonly payload: Readonly<Record<string, unknown>> & { readonly config: { readonly name: string } };
}
export interface StoredSend {
  readonly send_key: string; readonly kind: string; readonly revision: number; readonly snapshot_id: string; readonly version_created: boolean;
  readonly sent_by: string | null; readonly sent_at: string;
}
export interface StoredMove { readonly from_status: string; readonly to_status: string; readonly changed_by: string | null; readonly note: string | null }

export async function versionsOf(pool: Pool, planId: string): Promise<readonly StoredVersion[]> {
  return (await pool.query<StoredVersion>("SELECT id, version, source_hash, created_by, payload FROM configuration_sheet_snapshots WHERE configuration_id = $1 ORDER BY version", [planId])).rows;
}
export async function sendsOf(pool: Pool, planId: string): Promise<readonly StoredSend[]> {
  return (await pool.query<StoredSend>(
    "SELECT send_key, kind, revision, snapshot_id, version_created, sent_by, to_jsonb(sent_at) #>> '{}' AS sent_at FROM plan_sends WHERE configuration_id = $1 ORDER BY sent_at, send_key", [planId])).rows;
}
export async function movesOf(pool: Pool, planId: string): Promise<readonly StoredMove[]> {
  return (await pool.query<StoredMove>("SELECT from_status, to_status, changed_by, note FROM configuration_review_history WHERE configuration_id = $1 ORDER BY created_at, id", [planId])).rows;
}

/** Everything the database holds of a plan and of its sends, as text. */
export async function everythingHeldOf(pool: Pool, planId: string): Promise<string> {
  return JSON.stringify([await everythingStoredOf(pool, planId), await versionsOf(pool, planId), await sendsOf(pool, planId), await movesOf(pool, planId)]);
}

export interface StoredEmail { readonly id: string; readonly idempotency_key: string; readonly recipient: string; readonly subject: string; readonly status: string }

/** Every email that told a venue of a submission of this plan. */
export async function submissionEmailsOf(pool: Pool, planId: string): Promise<readonly StoredEmail[]> {
  return (await pool.query<StoredEmail>(
    `SELECT e.id, e.idempotency_key, e.recipient, e.subject, e.status FROM email_sends e
      JOIN configuration_sheet_snapshots s ON split_part(e.idempotency_key, ':', 1) = 'config-submitted' AND split_part(e.idempotency_key, ':', 2) = s.id::text
      WHERE s.configuration_id = $1 ORDER BY e.idempotency_key`, [planId])).rows;
}

const PATIENCE_MS = 10_000;

/** Those emails once there are as many and each has been dealt with: they follow the answer in their own time. More than that, or fewer after a while, is an error. */
export async function emailsOnceThereAre(pool: Pool, planId: string, count: number): Promise<readonly StoredEmail[]> {
  // The bench's clock stands still, so the wait is measured by another.
  const until = performance.now() + PATIENCE_MS;
  for (;;) {
    const emails = await submissionEmailsOf(pool, planId);
    if (emails.length === count && emails.every(({ status }) => status !== "pending")) return emails;
    if (emails.length > count || performance.now() > until) throw new Error(`${String(count)} emails were awaited, and there are ${JSON.stringify(emails.map(({ idempotency_key: key, status }) => [key, status]))}`);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
}

export interface AskedAbout { readonly personId: string | null; readonly enquiryId: string }

/**
 * Somebody who asked the venue about this plan: their enquiry, whose proposal is the plan, and their own record in the
 * People Book unless `inTheBook` is false. An erasure of them, and the pass over old enquiries, reach the plan that way.
 */
export async function askedAbout(bench: SavingBench, planId: string, name: string, { inTheBook = true } = {}): Promise<AskedAbout> {
  const { venueId, hallId } = bench.them;
  const email = `${randomUUID()}@example.test`;
  const only = (rows: readonly { readonly id: string }[]): string => {
    const [row] = rows;
    if (row === undefined) throw new Error("Nothing was planted");
    return row.id;
  };
  const personId = inTheBook ? only(await bench.db.insert(schema.contacts).values({ venueId, name, email }).returning({ id: schema.contacts.id })) : null;
  if (personId !== null) {
    await bench.pool.query(
      "INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value, is_primary) VALUES ($1, $2, 'email', people_normalise_email($3), $3, true)", [venueId, personId, email]);
  }
  const enquiryId = only(await bench.db.insert(schema.enquiries)
    .values({ venueId, spaceId: hallId, name, guestName: name, email, guestEmail: email, contactId: personId }).returning({ id: schema.enquiries.id }));
  await bench.db.insert(schema.proposals).values({ venueId, enquiryId, title: "TEST ONLY proposal", configurationId: planId });
  return { personId, enquiryId };
}

/** Everybody a suite made with askedAbout, before its bench closes. */
export async function forgetWhoAsked(bench: SavingBench): Promise<void> {
  for (const table of ["proposals", "enquiries", "contacts"]) await bench.pool.query(`DELETE FROM ${table} WHERE venue_id = $1`, [bench.them.venueId]);
}
