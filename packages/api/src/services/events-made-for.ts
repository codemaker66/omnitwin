import { sql, type SQL } from "drizzle-orm";

// ---------------------------------------------------------------------------
// The events made for a record (the spine): one definition, for every rule
// that follows the name an event was given from the record it was made for.
//
// Two makers name an event from a record. A live writer (makeEnquiryEvent,
// eventOfItsOwn, ensureProposalEvent, and the bind for a booking of an
// enquiry, through createEventFor) records it on the event itself:
// made_for_kind and made_for_id, written in the INSERT that makes it, ids
// only and with no key, so the record outlives an enquiry that goes. The join
// of old records (spine_join_old_records) records it in event_link_joins: a
// made row in force (event_made, not undone). An event is made for a record
// when either says so.
//
// The venue is a required argument and is tested inside: the event must be
// the venue's, and so must the join's row. made_for_id has no key, so an id
// that happens to name another venue's record never selects an event here.
//
// Nothing else in the API's TypeScript names made_for_kind, made_for_id or
// event_link_joins (events-made-for-guard.test.ts reads that code and fails
// when anything else names them): erasure's finder (linkedEvents, whose events
// a person's file and notes read too: eventsTheyPointAt) and the 24-month
// pass's readings (lapsedPeople, loneEnquiryDue) take their sets from it; the pass's
// rename (unnameLeftEvents) and an edit's carry of an enquiry's name
// (followEnquiryName; followRecordsEnquiry when a deal or proposal changes
// enquiry) take the events they may change from it, and which maker made each
// (made_by); and a proposal's edit asks it whether its event was made for it
// (isItsAlone in proposal-event.ts). Outside that code, the join of old records and
// its undo read event_link_joins in their own SQL (the spine's links
// migration), and a whole-row read of events carries the two columns without
// naming them; none of those uses them to follow a name.
// ---------------------------------------------------------------------------

/** The records an event can be made for, as both makers name them. */
export const MADE_FOR_KINDS = ["enquiry", "opportunity", "proposal"] as const;
export type MadeForKind = (typeof MADE_FOR_KINDS)[number];

/** Which records: for each kind asked about, a test of a record's id, given the SQL that holds the id. */
export type MadeForRecords = { readonly [Kind in MadeForKind]?: (recordId: SQL) => SQL };

/** Who made it: a live writer (the event's own record) or the join of old records (its made row). */
export type MadeBy = "writer" | "join";

export interface MadeForQuestion {
  /** The venue: the event's, and the join's row's. */
  readonly venueId: SQL;
  readonly records: MadeForRecords;
}

/**
 * The events made for the records, of the venue: a subquery of rows
 * ("event_id" uuid, "made_by" text, 'writer' or 'join'), to select from
 * (`select "event_id" from (${eventsMadeFor(...)}) as "made"`). A test of
 * one event's id against it is pushed into both branches by the planner.
 */
export function eventsMadeFor(question: MadeForQuestion): SQL {
  const asked = MADE_FOR_KINDS.flatMap((kind) => {
    const test = question.records[kind];
    return test === undefined ? [] : [{ kind, test }];
  });
  const anyOf = (kindColumn: SQL, idColumn: SQL): SQL => (asked.length === 0
    ? sql`false`
    : sql.join(asked.map(({ kind, test }) => sql`(${kindColumn} = ${kind} and ${test(idColumn)})`), sql` or `));
  const venue = question.venueId;
  return sql`select "made_for_event"."id" as "event_id", 'writer' as "made_by"
      from "events" as "made_for_event"
      where "made_for_event"."venue_id" = ${venue} and "made_for_event"."made_for_id" is not null
        and (${anyOf(sql`"made_for_event"."made_for_kind"`, sql`"made_for_event"."made_for_id"`)})
    union all
    select "made_for_join"."event_id", 'join'
      from "event_link_joins" as "made_for_join"
      join "events" as "made_for_joined" on "made_for_joined"."id" = "made_for_join"."event_id"
      where "made_for_join"."venue_id" = ${venue} and "made_for_joined"."venue_id" = ${venue}
        and "made_for_join"."event_made" and "made_for_join"."undone_at" is null
        and (${anyOf(sql`"made_for_join"."subject_kind"`, sql`"made_for_join"."subject_id"`)})`;
}
