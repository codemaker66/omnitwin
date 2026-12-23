import { sql } from "drizzle-orm";
import { generalAuditLog } from "../db/schema.js";
import type { Database } from "../db/client.js";

// ---------------------------------------------------------------------------
// Whose a record was before it was given on.
//
// A deal or a proposal can be given to another client (its enquiry, its deal
// or its contact changed), and a date moved out of the event it was pencilled
// on. The record keeps its own words: a deal's title, a proposal's versions,
// an event's name. So each time one is given on, whose it was is kept in the
// audit log, and an erasure (people-erasure.ts, findGivenOn) takes the
// person's name out of it with the rest of theirs.
//
// Ids only: the record's, the enquiry's and the person's, never a name. A row
// outlives the enquiry it names, as the log's other rows do. The person is
// kept beside the enquiry, because a kept person's enquiry that never became
// a booking goes before they do (people-retention.ts).
// ---------------------------------------------------------------------------

export const RECORD_GIVEN_ON = "record.given_on";

export type GivenOnKind = "opportunity" | "proposal" | "event";

const SUMMARIES: Readonly<Record<GivenOnKind, string>> = {
  opportunity: "Deal given to another client",
  proposal: "Proposal given to another client",
  event: "Date moved out of the event",
};

type Conn = Pick<Database, "execute" | "insert">;

/** Whose the record was: the enquiry and the deal it leaves, and the contact who led it. Null for one it keeps or never had. */
export interface GivenOnFrom {
  readonly enquiryId: string | null;
  readonly dealId?: string | null;
  readonly contactId?: string | null;
}

/**
 * Keeps whose a record was, in the transaction that gives it on. The left
 * enquiry's person and the left deal's contact are read here. Nothing is
 * kept when it leaves neither.
 */
export async function keepWhoseItWas(
  conn: Conn,
  given: { readonly venueId: string; readonly kind: GivenOnKind; readonly id: string; readonly from: GivenOnFrom; readonly actorUserId: string | null },
): Promise<void> {
  const { enquiryId, dealId = null, contactId = null } = given.from;
  if (enquiryId === null && dealId === null && contactId === null) return;
  const { rows } = await conn.execute<{ id: string }>(sql`
    select "id" from (
      select ${contactId}::uuid as "id"
      union select q."contact_id" from "enquiries" as q where q."id" = ${enquiryId}::uuid
      union select d."primary_contact_id" from "opportunities" as d where d."id" = ${dealId}::uuid
    ) as "whose" where "id" is not null order by "id"`);
  if (enquiryId === null && rows.length === 0) return;
  await conn.insert(generalAuditLog).values({
    actorUserId: given.actorUserId,
    action: RECORD_GIVEN_ON,
    targetType: given.kind,
    targetId: given.id,
    summary: SUMMARIES[given.kind],
    metadata: { venueId: given.venueId, fromEnquiryId: enquiryId, fromContactIds: rows.map((row) => row.id) },
  });
}

/** The venue's deals, proposals and events that were these people's, or came from these enquiries, when they were
 *  given on. One given back since is among them: the caller knows what is theirs now. */
export async function recordsGivenOnBy(
  conn: Conn,
  venueId: string,
  from: { readonly enquiryIds: readonly string[]; readonly contactIds: readonly string[] },
): Promise<Readonly<Record<GivenOnKind, readonly string[]>>> {
  const found: Record<GivenOnKind, string[]> = { opportunity: [], proposal: [], event: [] };
  if (from.enquiryIds.length + from.contactIds.length === 0) return found;
  const list = (ids: readonly string[]) => sql`${JSON.stringify(ids)}::jsonb`;
  const { rows } = await conn.execute<{ kind: GivenOnKind; id: string }>(sql`
    select distinct "target_type" as "kind", "target_id" as "id" from "general_audit_log"
    where "action" = ${RECORD_GIVEN_ON} and "metadata"->>'venueId' = ${venueId}
      and case "target_type"
        when 'opportunity' then exists (select 1 from "opportunities" as r where r."id" = "target_id"::uuid and r."venue_id" = ${venueId}::uuid)
        when 'proposal' then exists (select 1 from "proposals" as r where r."id" = "target_id"::uuid and r."venue_id" = ${venueId}::uuid)
        when 'event' then exists (select 1 from "events" as r where r."id" = "target_id"::uuid and r."venue_id" = ${venueId}::uuid)
        else false end
      and (${list(from.enquiryIds)} ? ("metadata"->>'fromEnquiryId')
        or exists (select 1 from jsonb_array_elements_text("metadata"->'fromContactIds') as "was"("id") where ${list(from.contactIds)} ? "was"."id"))
    order by "target_type", "target_id"`);
  for (const row of rows) found[row.kind].push(row.id);
  return found;
}
