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
// Ids only: the record's, the enquiry's, the deal's and the person's, never a
// name. A row outlives the enquiry it names, as the log's other rows do. The
// person is kept beside the enquiry, because a kept person's enquiry that
// never became a booking goes before they do (people-retention.ts); and with
// them everyone merged into them, because a merge can be undone.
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
 * enquiry's person, and the left deal's contact and own enquiry (a proposal
 * of the deal may name none), are read here. Nothing is kept when it leaves
 * none of the three.
 */
export async function keepWhoseItWas(
  conn: Conn,
  given: { readonly venueId: string; readonly kind: GivenOnKind; readonly id: string; readonly from: GivenOnFrom; readonly actorUserId: string | null },
): Promise<void> {
  const { enquiryId, dealId = null, contactId = null } = given.from;
  if (enquiryId === null && dealId === null && contactId === null) return;
  const { rows: [whose] } = await conn.execute<{ enquiryId: string | null; contactIds: readonly string[] }>(sql`
    with recursive "deal" as (
      select d."source_enquiry_id", d."primary_contact_id" from "opportunities" as d where d."id" = ${dealId}::uuid
    ), "whose"("id") as (
      select "id" from (
        select ${contactId}::uuid as "id"
        union select q."contact_id" from "enquiries" as q
          where q."id" = ${enquiryId}::uuid or q."id" = (select "source_enquiry_id" from "deal")
        union select "primary_contact_id" from "deal"
      ) as "led" where "id" is not null
      union
      select merged."id" from "contacts" as merged join "whose" on merged."merged_into_id" = "whose"."id"
    )
    select coalesce(${enquiryId}::uuid, (select "source_enquiry_id" from "deal")) as "enquiryId",
      coalesce((select jsonb_agg("id" order by "id") from "whose"), '[]'::jsonb) as "contactIds"`);
  if (whose === undefined) throw new Error("Whose the record was could not be read");
  await conn.insert(generalAuditLog).values({
    actorUserId: given.actorUserId,
    action: RECORD_GIVEN_ON,
    targetType: given.kind,
    targetId: given.id,
    summary: SUMMARIES[given.kind],
    metadata: { venueId: given.venueId, fromEnquiryId: whose.enquiryId, fromDealId: dealId, fromContactIds: whose.contactIds },
  });
}

/** The venue's deals, proposals and events that were these people's, or came from these enquiries, when they were
 *  given on, and every proposal that has left such a deal, which may have taken its title. One given back since is
 *  among them: the caller knows what is theirs now. */
export async function recordsGivenOnBy(
  conn: Conn,
  venueId: string,
  from: { readonly enquiryIds: readonly string[]; readonly contactIds: readonly string[] },
): Promise<Readonly<Record<GivenOnKind, readonly string[]>>> {
  const found: Record<GivenOnKind, string[]> = { opportunity: [], proposal: [], event: [] };
  if (from.enquiryIds.length + from.contactIds.length === 0) return found;
  const list = (ids: readonly string[]) => sql`${JSON.stringify(ids)}::jsonb`;
  const { rows } = await conn.execute<{ kind: GivenOnKind; id: string }>(sql`
    with "given" as (
      select "target_type" as "kind", "target_id" as "id", "metadata" from "general_audit_log"
      where "action" = ${RECORD_GIVEN_ON} and "metadata"->>'venueId' = ${venueId}
        and case "target_type"
          when 'opportunity' then exists (select 1 from "opportunities" as r where r."id" = "target_id"::uuid and r."venue_id" = ${venueId}::uuid)
          when 'proposal' then exists (select 1 from "proposals" as r where r."id" = "target_id"::uuid and r."venue_id" = ${venueId}::uuid)
          when 'event' then exists (select 1 from "events" as r where r."id" = "target_id"::uuid and r."venue_id" = ${venueId}::uuid)
          else false end
    ), "theirs" as (
      select "kind", "id" from "given"
      where ${list(from.enquiryIds)} ? ("metadata"->>'fromEnquiryId')
        or exists (select 1 from jsonb_array_elements_text("metadata"->'fromContactIds') as "was"("id") where ${list(from.contactIds)} ? "was"."id")
    )
    select "kind", "id" from "theirs"
    union
    select g."kind", g."id" from "given" as g join "theirs" as d on d."kind" = 'opportunity' and d."id" = g."metadata"->>'fromDealId'
    order by "kind", "id"`);
  for (const row of rows) found[row.kind].push(row.id);
  return found;
}
