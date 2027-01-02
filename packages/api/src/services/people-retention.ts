import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { contacts, enquiries, eventParticipants, events, proposalBillTo, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { outerColumn } from "../utils/outer-column.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { clearBillTo, type ErasedBillTo } from "./bill-to-erasure.js";
import { forgetInvitations } from "./event-invitations.js";
import { eventsMadeFor } from "./events-made-for.js";
import {
  ENQUIRY_FIELDS,
  eraseFoundPerson,
  findEnquiryRecords,
  findPersonRecords,
  goesAhead,
  holdsNoAddress,
  inTouchKind,
  keptRecord,
  lastInTouch,
  letInUnder,
  phoneTailOf,
  removeEnquiryRecords,
  tiedToAnotherPerson,
} from "./people-erasure.js";
import type { PeopleTx } from "./people-records.js";

// ---------------------------------------------------------------------------
// The 24-month pass (release audit people-privacy-5). The privacy page
// promises that an enquiry which did not become a booking is deleted 24
// months after our last contact with the person, and their contact record on
// the same rule. Every night this pass:
//   - erases each person we have not been in touch with for 24 months,
//     through the erase route's own erasure (services/people-erasure.ts), one
//     person per transaction. "In touch" is any contact about anything of
//     theirs: the People Book's last contact, and their enquiries, deals
//     with the notes on them, the calls, emails and meetings kept on anything
//     of theirs (the person, an enquiry, an event, a booking, or an
//     organisation or household of theirs), proposals, client answers and
//     Diary bookings, and the day of an event whose page they were let in to
//     (lastInTouch), so a person the team is still working
//     with is never taken, and a staff edit to their record, or a remark
//     kept about them anywhere but on a deal, does not hold them alone;
//   - keeps a person with a booking or a contract the venue must keep, never
//     half-erased, but deletes their enquiries that never became one (an
//     event the join made from one loses the name and client name it copied
//     while it still holds them); the result lists who was kept (ids only),
//     for the six-year rule by hand;
//   - deletes each enquiry linked to nobody, sent from an address (or, for a
//     caller who gave none, a phone number) no live
//     person at its venue holds, last in touch 24 months ago and never
//     booked, with what hangs off it (its guest lead included);
//   - deletes each row that let somebody in to an event's own page
//     (event-participation.ts), 24 months after the last day of the event,
//     whether anybody took it up or not and whether they were taken off or
//     not, where the venue has no record of the person: the row of somebody
//     it has one of goes with that record, and stays with a person it keeps
//     (eventPageDue);
//   - takes out whom the invoices of a proposal are to be made out to, 24
//     months after the last that happened on that proposal and never before
//     its event is over, where it hangs on no enquiry and on no deal with
//     somebody on it, so that no person or enquiry above would take it along
//     (billToDue). The proposal itself stays, and the row as a mark that it
//     went (bill-to-erasure.ts).
// Whom ANOTHER client's invoices are made out to is taken along with a person
// only where the same can be said of that client's proposal (billToAtRest): a
// night takes nothing from a wedding that is still on, whoever pays for it.
// What it left there is counted, and the log of the erasure has the proposals.
// The 24 months are calendar months: the run's time (the app's clock, or
// the time a test gives) minus 24 months, counted by the database
// (`interval '1 month'` times 24), not 730 days.
//
// Who is looked at is decided in one SQL query from each person's own
// records, by the erasure's own rule of what is theirs (lapsedPeople):
// someone in touch through those is not a candidate, and nor is someone kept
// for a booking or a contract whose every enquiry that never became a booking
// is kept too, read through the same links the step reads, so such people do
// not crowd the front of the queue night after night. The step then checks
// everything of theirs, the records merged into them included (lastInTouch,
// keptRecord): it can still keep a few the reading took up (what keeps them
// is on a merged record, or the reading counts as another person's an event
// the step counts as theirs). The other way, the reading can read as kept an
// enquiry the step would remove: such a person is not looked at, and that
// enquiry stays until the two are made to agree in every case (T-763). The
// reading chooses who is looked at; the step alone decides what is kept and
// what is removed.
//
// One person or enquiry failing is counted (its SQLSTATE only) and the rest
// go on; the next night tries it again. A night acts on at most
// PEOPLE_PASS_LIMITS people, lone enquiries, event pages and such proposals,
// oldest first, looks at no more than `examined` of each, starts no step after
// PEOPLE_PASS_BUDGET_MS, and reports what it left for the next. The rows of
// event pages are one step: nothing hangs off them.
//
// A dry run does every step in one transaction, each in its own savepoint,
// and rolls the whole of it back: the later steps see the earlier ones, as
// they would that night, so the counts are exactly what a real run would do
// on the data as it stands. A step that changes nothing is rolled back at
// once, so the people kept or in touch are not held locked; the erasures it
// rehearses hold their rows until it finishes.
// ---------------------------------------------------------------------------

/** The privacy page's 24 months after our last contact. */
export const PEOPLE_RETENTION_MONTHS = 24;

/** At most this many people, lone enquiries, event pages and proposals of
 *  nobody's acted on in one run, and looked at, so a backlog (the People
 *  Book's backfill falls due together in 2028) finishes over several nights
 *  instead of overrunning the job. */
export const PEOPLE_PASS_LIMITS = { people: 100, enquiries: 200, eventPages: 200, billTo: 200, examined: 500 } as const;

/** No new step starts after this long, so the nightly job (cleanup.yml stops
 *  it at thirty minutes) keeps time for the passes after this one. Measured on
 *  the public run 43398620096: about 6 s an erasure, 3 s a look. */
export const PEOPLE_PASS_BUDGET_MS = 150_000;

/**
 * The 24-month pass erases nothing until the venue names its first day
 * (Blake's decision, 18 November 2026):
 * this variable holds that day as YYYY-MM-DD, and every real run reads it,
 * the nightly job's and POST /admin/cleanup's alike. Unset, empty or not a
 * date, the pass is off. A rehearsal counts what it would do either way.
 */
export const PEOPLE_RETENTION_START_VARIABLE = "PEOPLE_RETENTION_STARTS_ON";

/** The switch as an operator reads it: unset, not a date, or the day the
 *  pass starts (from 00:00 UTC that day; the nightly job runs at 02:00). */
export function describePeopleRetentionStart(value: string | undefined, now: Date = new Date()): string {
  return peopleRetentionSwitch(value, now).reason;
}

/** The switch's state at `now`: the first day (YYYY-MM-DD) or null, whether
 *  a real run then erases, and why. */
export function peopleRetentionSwitch(
  value: string | undefined,
  now: Date,
): { readonly startsOn: string | null; readonly on: boolean; readonly reason: string } {
  if ((value?.trim() ?? "") === "") return { startsOn: null, on: false, reason: `${PEOPLE_RETENTION_START_VARIABLE} is unset` };
  const day = peopleRetentionStartsOn(value);
  if (day === null) return { startsOn: null, on: false, reason: `${PEOPLE_RETENTION_START_VARIABLE} is not a real YYYY-MM-DD date` };
  const startsOn = day.toISOString().slice(0, 10);
  const on = Number.isFinite(now.getTime()) && now.getTime() >= day.getTime();
  return { startsOn, on, reason: on ? `it has been on since ${startsOn} at 00:00 UTC` : `it starts on ${startsOn} at 00:00 UTC` };
}

/** The first day the 24-month pass erases (from 00:00 UTC), or null while
 *  it is off. */
export function peopleRetentionStartsOn(value: string | undefined): Date | null {
  const text = value?.trim() ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return null;
  const day = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text) ? day : null;
}

export interface PeopleRetentionLimits {
  readonly people: number;
  readonly enquiries: number;
  readonly eventPages: number;
  readonly billTo: number;
  readonly examined: number;
}

export interface PeopleRetentionOptions {
  readonly now?: Date;
  readonly dryRun?: boolean;
  readonly limits?: Partial<PeopleRetentionLimits>;
  /** Milliseconds after which no new step starts (PEOPLE_PASS_BUDGET_MS). */
  readonly budgetMs?: number;
  /** The first day a real run erases. Left out, PEOPLE_RETENTION_STARTS_ON
   *  says; null keeps it off. A rehearsal is never off. */
  readonly startsOn?: Date | null;
}

export interface KeptPerson {
  readonly venueId: string;
  readonly personId: string;
}

export interface PeopleRetentionResult {
  readonly dryRun: boolean;
  /** A real run that did nothing: no first day is set, or it is still ahead. */
  readonly off: boolean;
  /** People erased (or who would be). */
  readonly people: number;
  /** People past the 24 months who are kept for a booking or a contract. */
  readonly keptForBooking: number;
  /** People looked at and found in touch by the full check (lastInTouch: the
   *  records merged into them, a deal made from their enquiry, an event of
   *  their proposal's layout). Those in touch by their own records are never
   *  looked at, and not counted here. */
  readonly inTouch: number;
  /** Enquiries deleted with a person, of a kept person, or on their own. */
  readonly enquiries: number;
  /** Rows deleted that let somebody the venue has no record of in to an
   *  event's page. Those of a person erased go with them, and are not counted. */
  readonly eventPages: number;
  /** Proposals of nobody's whose words went that said whom to make the
   *  invoices out to. */
  readonly billTo: number;
  /** The same of the proposals of a person or an enquiry that went, and of
   *  another client's that named such a person. */
  readonly billToWithPeople: number;
  /** Another client's that named such a person and was left as it is: its
   *  proposal is still in use, or somebody else has the very name. */
  readonly billToLeft: number;
  /** Steps that failed and were rolled back; each is tried again next night. */
  readonly failed: number;
  /** Their SQLSTATEs, nothing else: this result reaches the public log. */
  readonly failedStates: readonly string[];
  /** The people, lone enquiries, event pages and proposals looked at tonight. */
  readonly looked: number;
  /** Due, and left for the next night by the limits or the time budget. */
  readonly deferred: { readonly people: number; readonly enquiries: number; readonly eventPages: number; readonly billTo: number };
  /** The time budget ran out before every due step was looked at. */
  readonly outOfTime: boolean;
  /** Who was kept for a booking or a contract (ids only). */
  readonly kept: readonly KeptPerson[];
}

/** How much the pass left for the next night, of everything it looks at. */
export function peopleLeft(result: Pick<PeopleRetentionResult, "deferred">): number {
  return result.deferred.people + result.deferred.enquiries + result.deferred.eventPages + result.deferred.billTo;
}

/** The scheduled job's sentence for the steps that failed, or null when none
 *  did: a count and SQLSTATEs, never a person or a database message. */
export function peopleFailureSentence(result: Pick<PeopleRetentionResult, "failed" | "failedStates">): string | null {
  return result.failed > 0
    ? `${String(result.failed)} person, enquiry, event page or invoice name step(s) failed (SQLSTATE ${[...new Set(result.failedStates)].join(", ")}); the next night tries them again`
    : null;
}

/** The scheduled job's sentence for a night whose time ran out before its
 *  first step, or null. The search that spent it would spend it again
 *  tomorrow, so nobody would ever be erased by a job that ends well. A night
 *  that began its work and left some of it is no failure: the next goes on. */
export function peopleNotBegunSentence(result: Pick<PeopleRetentionResult, "outOfTime" | "looked" | "deferred">): string | null {
  return result.outOfTime && result.looked === 0
    ? `The 24-month people pass ran out of time before its first step: ${String(peopleLeft(result))} due, and none looked at`
    : null;
}

/** The pass failed as a whole. Carries the SQLSTATE and nothing else: the
 *  database's own error can quote the query's parameters (the very addresses
 *  being erased), and the nightly job's log is public with the repository. */
export class PeopleRetentionError extends Error {
  readonly sqlState: string | null;
  constructor(cause: unknown) {
    const sqlState = sqlStateOf(cause);
    super(`The 24-month people pass failed${sqlState === null ? "" : ` (SQLSTATE ${sqlState})`}`);
    this.name = "PeopleRetentionError";
    this.sqlState = sqlState;
  }
}

/** Thrown to roll a rehearsal back. */
class Rehearsal extends Error {}

/** Thrown to roll back a rehearsed step that changed nothing, with its tally. */
class Unchanged extends Error {
  constructor(readonly tally: Tally) {
    super("unchanged");
  }
}

interface Tally {
  readonly people: number;
  readonly keptForBooking: number;
  readonly inTouch: number;
  readonly enquiries: number;
  readonly eventPages: number;
  readonly billTo: number;
  readonly billToWithPeople: number;
  readonly billToLeft: number;
  readonly kept: KeptPerson | null;
}

const NONE: Tally = { people: 0, keptForBooking: 0, inTouch: 0, enquiries: 0, eventPages: 0, billTo: 0, billToWithPeople: 0, billToLeft: 0, kept: null };

/** What a step did to whom invoices are made out to, as it is counted. */
function billToOf(...erased: readonly ErasedBillTo[]): Pick<Tally, "billToWithPeople" | "billToLeft"> {
  const left = new Set(erased.flatMap((one) => [...one.leftToNamesakes, ...one.leftWhileOn]));
  return { billToWithPeople: erased.reduce((sum, one) => sum + one.emptied.length, 0), billToLeft: left.size };
}

/** Whether a step erased or deleted something. */
function acted(tally: Tally): boolean {
  return tally.people > 0 || tally.enquiries > 0 || tally.eventPages > 0 || tally.billTo > 0;
}

/** A real run while the pass is off: nothing read, nothing changed. */
const OFF: PeopleRetentionResult = {
  dryRun: false, off: true, people: 0, keptForBooking: 0, inTouch: 0, enquiries: 0, eventPages: 0, billTo: 0, billToWithPeople: 0, billToLeft: 0, failed: 0, failedStates: [],
  looked: 0, deferred: { people: 0, enquiries: 0, eventPages: 0, billTo: 0 }, outOfTime: false, kept: [],
};

function before(column: SQL, cutoff: Date): SQL {
  return sql`${column} < ${cutoff.toISOString()}::timestamptz`;
}

/** A booking the venue keeps: confirmed, or provisional and still live. */
function liveBooking(alias: string): SQL {
  return sql.raw(`${alias}."deleted_at" is null and (${alias}."kind" = 'ink' or (${alias}."kind" = 'hold' and ${alias}."status" = 'active'))`);
}

/** A live person (not deleted, merged away or erased), by alias. */
function livePerson(alias: string): SQL {
  return sql.raw(`${alias}."deleted_at" is null and ${alias}."merged_into_id" is null and ${alias}."erased_at" is null`);
}

/** The day of the last event whose page these addresses are let in to, as
 *  lastInTouch reads it. */
function lastDayLetInTo(venueId: SQL, addresses: SQL): SQL {
  return sql`(select max(coalesce(le."ends_at", le."starts_at")) from "event_participants" as li join "events" as le on le."id" = li."event_id"
    where li."venue_id" = ${venueId} and li."removed_at" is null and ${goesAhead("le")} and ${letInUnder("li", addresses)})`;
}

/** One row of lapsedPeople. */
interface LapsedRow extends Record<string, unknown> {
  readonly id: string;
  readonly venueId: string;
  /** Out of touch by their own records. */
  readonly lapsed: boolean;
  /** A booking, a contract or a deposit of theirs keeps them. */
  readonly kept: boolean;
  /** An enquiry of theirs that never became a booking or a contract is left. */
  readonly spare: boolean;
}

/**
 * Every person whose own record is past the cutoff, oldest first, with what
 * their own records show, each set read once per person (lateral): the last
 * contact, whether a booking or a contract keeps them, and whether an
 * enquiry of theirs that never became one is left to remove. "Theirs" is
 * findPersonRecords' rule (people-erasure.ts), from the person's own row:
 *   - their addresses that no other live person at the venue holds, and their
 *     phone numbers likewise, for an enquiry that holds no address;
 *   - their enquiries: linked to them, or linked to nobody from one of those;
 *   - their deals: led by them, or made from their enquiries and led by no
 *     other live person. A deal made from their enquiries that another live
 *     person leads is that person's ("near"): it counts only as contact;
 *   - their accounts, the proposals of their enquiries and deals (one on a
 *     near deal is near), and the events of their deals, accounts and
 *     proposals' layouts and of their enquiries' holds, but never a near
 *     deal's event, nor a booking pencilled from their enquiry onto one;
 *   - the events their enquiries, deals and proposals (near ones included)
 *     point at themselves (the spine's links), and those made for one of
 *     them, by a live writer or by the join, whose link has moved since
 *     (eventsMadeFor, as erasure's linkedEvents reads them): theirs, unless another live
 *     person's record points at one too (tiedToAnotherPerson, the erasure's
 *     own expression), which makes it near. A booking pencilled from their
 *     enquiry onto an event near only for that reason is still theirs, and so
 *     is that event for what keeps them (own_events, and an enquiry's
 *     its_events): only a near deal's event (deal_events) makes either another
 *     person's, as erasure's guardEventIds reads it.
 * PostgreSQL would fold a side query of the form select array(...) into every
 * place that names it, and read its set again at each: `offset 0` keeps each
 * one a single read, once a person (its_proposals and its_events: once for
 * each of their enquiries). A condition that picks people by joining another
 * table may then be worked out only after these sets have been read for
 * everybody past the cutoff: pick people by a plain condition on contacts.
 * The records merged into them are left to the step, which follows the
 * chain: it can only find more of theirs, so nobody this reads as kept or in
 * touch is someone the step would take.
 */
function lapsedPeople(cutoff: Date): SQL {
  const at = sql`${cutoff.toISOString()}::timestamptz`;
  return sql`
    select c."id", c."venue_id" as "venueId", (t."last_contact" < ${at}) as "lapsed", t."kept", t."spare"
    from "contacts" as c
    cross join lateral (
      select coalesce(array_agg(own."address"), '{}'::text[]) as "list" from (
        select lower(oc."email") as "address" from "contacts" as oc where oc."id" = c."id"
        union select lower(op."value") from "contact_points" as op where op."contact_id" = c."id" and op."kind" = 'email'
        union select lower(oe."email") from "enquiries" as oe where oe."contact_id" = c."id"
        union select lower(og."guest_email") from "enquiries" as og where og."contact_id" = c."id"
      ) as own
      where own."address" is not null
        and not exists (select 1 from "contacts" as rc where rc."venue_id" = c."venue_id" and rc."id" <> c."id"
          and ${livePerson("rc")} and lower(rc."email") = own."address")
        and not exists (select 1 from "contact_points" as rp join "contacts" as rpc on rpc."id" = rp."contact_id"
          where rp."venue_id" = c."venue_id" and rp."kind" = 'email' and rp."contact_id" <> c."id" and ${livePerson("rpc")}
            and lower(rp."value") = own."address")
    ) as addr
    cross join lateral (
      select array(
        select e."id" from "enquiries" as e where e."contact_id" = c."id"
        union
        select u."id" from "enquiries" as u
        where cardinality(addr."list") > 0 and u."venue_id" = c."venue_id" and u."contact_id" is null
          and (lower(u."email") = any(addr."list") or lower(u."guest_email") = any(addr."list"))
        union
        select n."id" from "enquiries" as n
        where n."venue_id" = c."venue_id" and n."contact_id" is null
          and ${holdsNoAddress(sql`n."email"`, sql`n."guest_email"`)}
          and ${phoneHeld(sql`n."guest_phone"`, sql`c."venue_id"`, sql`nh."id" = c."id"`)}
          and not ${phoneHeld(sql`n."guest_phone"`, sql`c."venue_id"`, sql`nh."id" <> c."id" and ${livePerson("nh")}`)}
      ) as "ids" offset 0
    ) as linked
    cross join lateral (
      select coalesce(array_agg(d."id") filter (where not d."near"), '{}'::uuid[]) as "own",
             coalesce(array_agg(d."id") filter (where d."near"), '{}'::uuid[]) as "near"
      from (
        select o."id", (o."primary_contact_id" is not null and o."primary_contact_id" <> c."id" and exists (
          select 1 from "contacts" as ol where ol."id" = o."primary_contact_id" and ${livePerson("ol")})) as "near"
        from "opportunities" as o
        where o."venue_id" = c."venue_id" and (o."primary_contact_id" = c."id" or o."source_enquiry_id" = any(linked."ids"))
      ) as d
    ) as deals
    cross join lateral (
      select array(
        select ca."id" from "client_accounts" as ca where ca."venue_id" = c."venue_id" and ca."primary_contact_id" = c."id"
        union
        select m."client_account_id" from "account_memberships" as m
          join "client_accounts" as hh on hh."id" = m."client_account_id"
          where m."contact_id" = c."id" and hh."kind" = 'household'
      ) as "ids" offset 0
    ) as accounts
    cross join lateral (
      select coalesce(array_agg(p."id") filter (where p."opportunity_id" is null or p."opportunity_id" = any(deals."own")), '{}'::uuid[]) as "own",
             coalesce(array_agg(p."id"), '{}'::uuid[]) as "all",
             coalesce(array_agg(p."configuration_id") filter (
               where p."opportunity_id" is not null and not (p."opportunity_id" = any(deals."own")) and p."configuration_id" is not null
             ), '{}'::uuid[]) as "near_layouts"
      from "proposals" as p
      where p."venue_id" = c."venue_id" and (p."enquiry_id" = any(linked."ids") or p."opportunity_id" = any(deals."own" || deals."near"))
    ) as props
    cross join lateral (
      select array(
        select ol."layout" from (
          select op."configuration_id" as "layout" from "proposals" as op where op."id" = any(props."own")
          union select oe2."configuration_id" from "enquiries" as oe2 where oe2."id" = any(linked."ids")
        ) as ol
        where ol."layout" is not null and not (ol."layout" = any(props."near_layouts"))
      ) as "own" offset 0
    ) as layouts
    cross join lateral (
      select array(
        select le."event_id" from "enquiries" as le where le."id" = any(linked."ids") and le."event_id" is not null
        union
        select lo."event_id" from "opportunities" as lo where lo."id" = any(deals."own" || deals."near") and lo."event_id" is not null
        union
        select lp."event_id" from "proposals" as lp where lp."id" = any(props."all") and lp."event_id" is not null
        union
        select lm."event_id" from (${eventsMadeFor({
          venueId: sql`c."venue_id"`,
          records: {
            enquiry: (id) => sql`${id} = any(linked."ids")`,
            opportunity: (id) => sql`${id} = any(deals."own" || deals."near")`,
            proposal: (id) => sql`${id} = any(props."all")`,
          },
        })}) as lm
      ) as "ids" offset 0
    ) as links
    cross join lateral (
      select array(
        (select ne."id" from "events" as ne
          where ne."opportunity_id" = any(deals."near") and not coalesce(ne."client_account_id" = any(accounts."ids"), false)
        union
        select nl."event_id" from "event_configuration_links" as nl where nl."configuration_id" = any(props."near_layouts"))
        except
        select oll."event_id" from "event_configuration_links" as oll where oll."configuration_id" = any(layouts."own")
      ) as "ids" offset 0
    ) as deal_events
    cross join lateral (
      select array(
        select de."id" from unnest(deal_events."ids") as de("id")
        union
        (select te."id" from "events" as te
          where te."id" = any(links."ids") and ${tiedToAnotherPerson(sql`te."id"`, sql`array[c."id"]`)}
            and not coalesce(te."opportunity_id" = any(deals."own"), false)
            and not coalesce(te."client_account_id" = any(accounts."ids"), false)
        except
        select oll."event_id" from "event_configuration_links" as oll where oll."configuration_id" = any(layouts."own"))
      ) as "ids" offset 0
    ) as near_events
    cross join lateral (
      select array(
        select ev."id" from "events" as ev
        where ev."venue_id" = c."venue_id" and (ev."opportunity_id" = any(deals."own") or ev."client_account_id" = any(accounts."ids"))
        union
        select ecl."event_id" from "event_configuration_links" as ecl join "events" as le on le."id" = ecl."event_id"
        where le."venue_id" = c."venue_id" and ecl."configuration_id" = any(layouts."own")
        union
        select bk."event_id" from "bookings" as bk
        where bk."enquiry_id" = any(linked."ids") and bk."event_id" is not null and not (bk."event_id" = any(deal_events."ids"))
        union
        select lk."id" from unnest(links."ids") as lk("id") where not (lk."id" = any(near_events."ids"))
      ) as "ids" offset 0
    ) as own_events
    cross join lateral (
      select
        greatest(
          coalesce(c."last_contact_at", c."created_at"),
          (select max(greatest(e2."created_at", e2."updated_at")) from "enquiries" as e2 where e2."id" = any(linked."ids")),
          (select max(greatest(o2."created_at", o2."updated_at")) from "opportunities" as o2 where o2."id" = any(deals."own" || deals."near")),
          -- The calls and notes, by each thing one can be on (theirNotes,
          -- people-erasure.ts), each through its own index: every one on a
          -- deal, and on anything else those that are contact (inTouchKind).
          (select max(a1."created_at") from "activities" as a1 where a1."opportunity_id" = any(deals."own" || deals."near")),
          (select max(a2."created_at") from "activities" as a2 where a2."contact_id" = c."id" and ${inTouchKind(sql`a2."type"`)}),
          (select max(a3."created_at") from "activities" as a3 where a3."enquiry_id" = any(linked."ids") and ${inTouchKind(sql`a3."type"`)}),
          (select max(a4."created_at") from "activities" as a4 where a4."event_id" = any(own_events."ids" || near_events."ids") and ${inTouchKind(sql`a4."type"`)}),
          (select max(a5."created_at") from "bookings" as b5 join "activities" as a5 on a5."booking_id" = b5."id"
            where (b5."enquiry_id" = any(linked."ids") or b5."event_id" = any(own_events."ids" || near_events."ids")) and ${inTouchKind(sql`a5."type"`)}),
          (select max(a6."created_at") from "activities" as a6 where a6."client_account_id" = any(accounts."ids") and ${inTouchKind(sql`a6."type"`)}),
          (select max(greatest(p2."created_at", p2."updated_at", p2."sent_at")) from "proposals" as p2 where p2."id" = any(props."all")),
          (select max(pc."created_at") from "proposal_comments" as pc where pc."proposal_id" = any(props."all")),
          (select max(greatest(b2."created_at", b2."updated_at")) from "bookings" as b2
            where b2."enquiry_id" = any(linked."ids") or b2."event_id" = any(own_events."ids" || near_events."ids")),
          -- The day of an event whose page they were let in to (lastInTouch).
          ${lastDayLetInTo(sql`c."venue_id"`, sql`addr."list"`)}
        ) as "last_contact",
        (
          exists (select 1 from "bookings" as kb
            where (kb."event_id" = any(own_events."ids")
                or (kb."enquiry_id" = any(linked."ids") and (kb."event_id" is null or not (kb."event_id" = any(deal_events."ids")))))
              and ${liveBooking("kb")})
          or exists (select 1 from "proposal_contract_versions" as cv where cv."proposal_id" = any(props."own"))
          or exists (select 1 from "payments" as pay where pay."proposal_id" = any(props."own"))
          or exists (select 1 from "proposal_deposit_requests" as dr
            where dr."proposal_id" = any(props."own") or dr."event_id" = any(own_events."ids"))
        ) as "kept",
        -- An enquiry of theirs the step would remove: what keeps it is what
        -- keeps the step's records of that enquiry alone (keptRecord): a live
        -- booking pencilled out of it or on its events (those of its bookings, of the
        -- layouts of its proposals and its own, of deals made out of it, and the
        -- events its own records point at: its link, its deals' and proposals'
        -- links, and the events made for any of them, by a live writer or by
        -- the join of old records, as eventsMadeFor reads them), and a contract,
        -- a deposit or a payment on its proposals or events. Its deals and proposals, and the
        -- events its deals and layouts reach, are the person's venue's only, as
        -- the step reads them (around()): a row of another venue tied to it, which
        -- the API never writes, keeps nothing here because it keeps nothing there.
        -- A linked event is counted only
        -- when no near deal's event, no near layout's event and no event another
        -- live person's record points at: the reading leaves out at least what the
        -- step leaves out. So it may still read as spare an enquiry the step keeps:
        -- such a person is looked at and nothing of theirs is removed. It can also
        -- read as kept an enquiry the step would remove (the header above says what
        -- follows); making the two agree in every case is its own task (T-763).
        exists (
          select 1 from unnest(linked."ids") as se("id")
          cross join lateral (
            select array(
              select sp."id" from "proposals" as sp
              where sp."venue_id" = c."venue_id"
                and (sp."enquiry_id" = se."id"
                  or sp."opportunity_id" in (select sd."id" from "opportunities" as sd
                    where sd."source_enquiry_id" = se."id" and sd."venue_id" = c."venue_id"))
                and not coalesce(sp."opportunity_id" = any(deals."near"), false)
            ) as "ids" offset 0
          ) as its_proposals
          cross join lateral (
            select array(
              select sb0."event_id" from "bookings" as sb0
              where sb0."enquiry_id" = se."id" and sb0."event_id" is not null and not (sb0."event_id" = any(deal_events."ids"))
              union
              select sl."event_id" from "event_configuration_links" as sl join "events" as sle on sle."id" = sl."event_id"
              where sle."venue_id" = c."venue_id"
                and not (sl."event_id" = any(deal_events."ids")) and sl."configuration_id" in (
                select spl."configuration_id" from "proposals" as spl where spl."id" = any(its_proposals."ids")
                union select sel."configuration_id" from "enquiries" as sel where sel."id" = se."id")
              union
              select sev."id" from "events" as sev
              where sev."venue_id" = c."venue_id" and sev."opportunity_id" = any(deals."own")
                and sev."opportunity_id" in (select sd2."id" from "opportunities" as sd2 where sd2."source_enquiry_id" = se."id")
              union
              select lk."id" from (
                select sq."event_id" as "id" from "enquiries" as sq where sq."id" = se."id"
                union
                select so."event_id" from "opportunities" as so where so."source_enquiry_id" = se."id" and so."venue_id" = c."venue_id"
                union
                select spe."event_id" from "proposals" as spe
                where spe."venue_id" = c."venue_id"
                  and (spe."enquiry_id" = se."id"
                    or spe."opportunity_id" in (select sd3."id" from "opportunities" as sd3
                      where sd3."source_enquiry_id" = se."id" and sd3."venue_id" = c."venue_id"))
                union
                select sm."event_id" from (${eventsMadeFor({
                  venueId: sql`c."venue_id"`,
                  records: {
                    enquiry: (id) => sql`${id} = se."id"`,
                    opportunity: (id) => sql`${id} in (select sd4."id" from "opportunities" as sd4
                      where sd4."source_enquiry_id" = se."id" and sd4."venue_id" = c."venue_id")`,
                    proposal: (id) => sql`${id} in (select sp4."id" from "proposals" as sp4
                      where sp4."venue_id" = c."venue_id"
                        and (sp4."enquiry_id" = se."id"
                          or sp4."opportunity_id" in (select sd5."id" from "opportunities" as sd5
                            where sd5."source_enquiry_id" = se."id" and sd5."venue_id" = c."venue_id")))`,
                  },
                })}) as sm
              ) as lk
              where lk."id" is not null
                and not exists (select 1 from "events" as nde where nde."id" = lk."id" and nde."opportunity_id" = any(deals."near"))
                and not exists (select 1 from "event_configuration_links" as ndl
                  where ndl."event_id" = lk."id" and ndl."configuration_id" = any(props."near_layouts"))
                and not ${tiedToAnotherPerson(sql`lk."id"`, sql`array[c."id"]`)}
            ) as "ids" offset 0
          ) as its_events
          where not exists (select 1 from "bookings" as sb where sb."enquiry_id" = se."id" and ${liveBooking("sb")}
              and (sb."event_id" is null or not (sb."event_id" = any(deal_events."ids"))))
            and not exists (select 1 from "bookings" as sb1 where sb1."event_id" = any(its_events."ids") and ${liveBooking("sb1")})
            and not exists (select 1 from "proposal_contract_versions" as scv where scv."proposal_id" = any(its_proposals."ids"))
            and not exists (select 1 from "payments" as spay where spay."proposal_id" = any(its_proposals."ids"))
            and not exists (select 1 from "proposal_deposit_requests" as sdr
              where sdr."proposal_id" = any(its_proposals."ids") or sdr."event_id" = any(its_events."ids"))
        ) as "spare"
    ) as t
    where c."erased_at" is null and c."merged_into_id" is null and coalesce(c."last_contact_at", c."created_at") < ${at}
    order by coalesce(c."last_contact_at", c."created_at"), c."id"`;
}

/** A person whose own record is older than the cutoff: the cheap test, before
 *  the full one (lastInTouch) inside their step. */
function personDue(cutoff: Date): SQL {
  return and(
    isNull(contacts.erasedAt),
    isNull(contacts.mergedIntoId),
    before(sql`coalesce(${outerColumn(contacts.lastContactAt)}, ${outerColumn(contacts.createdAt)})`, cutoff),
  ) ?? sql`false`;
}

/** Whether one of the people `who` picks (`nh`, a person at the venue) holds
 *  the phone number, on their record or among their points: compared as the
 *  erasure compares two numbers (phoneTailOf). Few enquiries ask: only those
 *  linked to nobody that hold no address. */
function phoneHeld(phone: SQL, venueId: SQL, who: SQL): SQL {
  return sql`exists (
    select 1 from "contacts" as nh
    where nh."venue_id" = ${venueId} and ${who}
      and (${phoneTailOf(sql`nh."phone"`)} = ${phoneTailOf(phone)}
        or exists (select 1 from "contact_points" as np
          where np."contact_id" = nh."id" and np."kind" = 'phone' and ${phoneTailOf(sql`np."value"`)} = ${phoneTailOf(phone)}))
  )`;
}

/**
 * An enquiry linked to nobody that the step would delete: out of touch since
 * the cutoff, never booked or contracted, from an address no live person at
 * its venue holds, nor, when it holds no address, the phone number it gave
 * (such an enquiry goes with that person).
 *
 * The step asks this three times: to choose who is looked at, and before and
 * after it has locked what hangs off the enquiry. So what it leaves out stays
 * for good and is counted nowhere, and what it takes in without need takes one
 * of the night's looks from a newer enquiry, every night again. It says
 * neither more nor less than the erasure of one lone enquiry reads
 * (findEnquiryRecords, then lastInTouch and keptRecord), by the same links:
 *   - deals made from it, its own or near (another live person leads one);
 *   - proposals: its own and its deals', one on somebody else's deal being
 *     near, with the layout it was made from;
 *   - events it reaches: its deals', those laid out from its layouts, those a
 *     booking of its sits in, and those it, a deal or a proposal points at or
 *     that were made for one;
 *   - the events that keep it (guardEventIds): all of those but a near deal's
 *     or a near layout's (deal_events), and but one it only points at that a
 *     record of another live person points at too.
 * What was done with any of them is contact; a live booking, a contract or a
 * deposit keeps it only on its own proposals and on the events that keep it.
 * people-erasure-postgres.test.ts holds the two against each other over every
 * one of these roads; a change to either is made in both.
 *
 * `offset 0` has PostgreSQL work a list out once for each enquiry. Without it
 * the list is worked out again wherever it is used, and a few hundred
 * enquiries take longer than a night has.
 */
export function loneEnquiryDue(cutoff: Date): SQL {
  const id = outerColumn(enquiries.id);
  const venueId = outerColumn(enquiries.venueId);
  const asked = sql`(lower(${outerColumn(enquiries.email)}), lower(${outerColumn(enquiries.guestEmail)}))`;
  const itsOwnTimes = sql`${outerColumn(enquiries.createdAt)}, ${outerColumn(enquiries.updatedAt)}`;
  return and(
    isNull(enquiries.contactId),
    // Its own two times first: they rule out most without a read of anything else.
    before(sql`greatest(${itsOwnTimes})`, cutoff),
    sql`exists (
      select 1 from (
        select coalesce(array_agg(d."id") filter (where not d."near"), '{}'::uuid[]) as "own",
               coalesce(array_agg(d."id") filter (where d."near"), '{}'::uuid[]) as "near"
        from (
          select o."id", (o."primary_contact_id" is not null and exists (
            select 1 from "contacts" as ol where ol."id" = o."primary_contact_id" and ${livePerson("ol")})) as "near"
          from "opportunities" as o where o."venue_id" = ${venueId} and o."source_enquiry_id" = ${id}
        ) as d
      ) as deals
      cross join lateral (
        select coalesce(array_agg(p."id") filter (where p."opportunity_id" is null or p."opportunity_id" = any(deals."own")), '{}'::uuid[]) as "own",
               coalesce(array_agg(p."id"), '{}'::uuid[]) as "all",
               coalesce(array_agg(p."configuration_id") filter (where p."configuration_id" is not null), '{}'::uuid[]) as "layouts",
               coalesce(array_agg(p."configuration_id") filter (
                 where p."opportunity_id" is not null and not (p."opportunity_id" = any(deals."own")) and p."configuration_id" is not null
               ), '{}'::uuid[]) as "near_layouts"
        from "proposals" as p
        where p."venue_id" = ${venueId} and (p."enquiry_id" = ${id} or p."opportunity_id" = any(deals."own" || deals."near"))
      ) as props
      cross join lateral (
        select coalesce(array_agg(ll."event_id") filter (where not (ll."configuration_id" = any(props."near_layouts"))), '{}'::uuid[]) as "own",
               coalesce(array_agg(ll."event_id") filter (where ll."configuration_id" = any(props."near_layouts")), '{}'::uuid[]) as "near"
        from "event_configuration_links" as ll join "events" as lle on lle."id" = ll."event_id"
        where lle."venue_id" = ${venueId}
          and (ll."configuration_id" = any(props."layouts") or ll."configuration_id" = ${outerColumn(enquiries.configurationId)})
      ) as laid
      cross join lateral (
        select coalesce(array_agg(h."id") filter (where h."opportunity_id" = any(deals."own")), '{}'::uuid[]) as "own",
               coalesce(array_agg(h."id") filter (where h."opportunity_id" = any(deals."near")), '{}'::uuid[]) as "near"
        from "events" as h where h."venue_id" = ${venueId} and h."opportunity_id" = any(deals."own" || deals."near")
      ) as held
      cross join lateral (
        select array(select b."event_id" from "bookings" as b where b."enquiry_id" = ${id} and b."event_id" is not null) as "ids" offset 0
      ) as booked
      cross join lateral (
        select array(
          select ${outerColumn(enquiries.eventId)} where ${outerColumn(enquiries.eventId)} is not null
          union
          select lo."event_id" from "opportunities" as lo where lo."id" = any(deals."own" || deals."near") and lo."event_id" is not null
          union
          select lp."event_id" from "proposals" as lp where lp."id" = any(props."all") and lp."event_id" is not null
          union
          select lm."event_id" from (${eventsMadeFor({
            venueId,
            records: {
              enquiry: (madeFor) => sql`${madeFor} = ${id}`,
              opportunity: (madeFor) => sql`${madeFor} = any(deals."own" || deals."near")`,
              proposal: (madeFor) => sql`${madeFor} = any(props."all")`,
            },
          })}) as lm
        ) as "ids" offset 0
      ) as links
      cross join lateral (
        select array(select n."id" from unnest(held."near" || laid."near") as n("id") where not (n."id" = any(laid."own"))) as "ids" offset 0
      ) as deal_events
      cross join lateral (
        select held."own" || held."near" || laid."own" || laid."near" || booked."ids" || links."ids" as "all",
          held."own" || laid."own"
          || array(select g."id" from unnest(booked."ids") as g("id") where not (g."id" = any(deal_events."ids")))
          || array(select k."id" from unnest(links."ids") as k("id")
               where not (k."id" = any(deal_events."ids")) and not ${tiedToAnotherPerson(sql`k."id"`, sql`'{}'::uuid[]`)}) as "keeping"
        offset 0
      ) as its_events
      where ${before(sql`greatest(
          ${itsOwnTimes},
          (select max(greatest(o2."created_at", o2."updated_at")) from "opportunities" as o2 where o2."id" = any(deals."own" || deals."near")),
          (select max(a1."created_at") from "activities" as a1 where a1."opportunity_id" = any(deals."own" || deals."near")),
          (select max(a2."created_at") from "activities" as a2 where a2."enquiry_id" = ${id} and ${inTouchKind(sql`a2."type"`)}),
          (select max(a3."created_at") from "activities" as a3 where a3."event_id" = any(its_events."all") and ${inTouchKind(sql`a3."type"`)}),
          (select max(a4."created_at") from "bookings" as b4 join "activities" as a4 on a4."booking_id" = b4."id"
            where (b4."enquiry_id" = ${id} or b4."event_id" = any(its_events."all")) and ${inTouchKind(sql`a4."type"`)}),
          (select max(greatest(p2."created_at", p2."updated_at", p2."sent_at")) from "proposals" as p2 where p2."id" = any(props."all")),
          (select max(pc."created_at") from "proposal_comments" as pc where pc."proposal_id" = any(props."all")),
          (select max(greatest(b2."created_at", b2."updated_at")) from "bookings" as b2
            where b2."enquiry_id" = ${id} or b2."event_id" = any(its_events."all")),
          ${lastDayLetInTo(venueId, sql`array[lower(${outerColumn(enquiries.email)}), lower(${outerColumn(enquiries.guestEmail)})]`)}
        )`, cutoff)}
        and not exists (select 1 from "bookings" as kb
          where ((kb."enquiry_id" = ${id} and kb."event_id" is null) or kb."event_id" = any(its_events."keeping")) and ${liveBooking("kb")})
        and not exists (select 1 from "proposal_contract_versions" as cv where cv."proposal_id" = any(props."own"))
        and not exists (select 1 from "payments" as pay where pay."proposal_id" = any(props."own"))
        and not exists (select 1 from "proposal_deposit_requests" as dr
          where dr."proposal_id" = any(props."own") or dr."event_id" = any(its_events."keeping"))
    )`,
    sql`not exists (
      select 1 from "contacts" as holder
      where holder."venue_id" = ${venueId} and ${livePerson("holder")}
        and lower(holder."email") in ${asked}
    )`,
    sql`not exists (
      select 1 from "contact_points" as point join "contacts" as holder on holder."id" = point."contact_id"
      where point."venue_id" = ${venueId} and point."kind" = 'email'
        and ${livePerson("holder")} and lower(point."value") in ${asked}
    )`,
    sql`not (${holdsNoAddress(outerColumn(enquiries.email), outerColumn(enquiries.guestEmail))}
      and ${phoneHeld(outerColumn(enquiries.guestPhone), outerColumn(enquiries.venueId), livePerson("nh"))})`,
  ) ?? sql`false`;
}

/** The last day of the event that a row lets somebody in to. An event that
 *  never got a day has none to count from: there it is the last time that
 *  anybody changed the event, or the row. */
function lastDayOfItsEvent(): SQL {
  return sql`coalesce(${outerColumn(events.endsAt)}, ${outerColumn(events.startsAt)}, greatest(${outerColumn(events.updatedAt)},
    ${outerColumn(eventParticipants.addedAt)}, ${outerColumn(eventParticipants.takenUpAt)}, ${outerColumn(eventParticipants.removedAt)}))`;
}

/**
 * A row that let somebody in to an event's page, for a query that joins its
 * event: 24 months after the event's last day, of somebody the venue has no
 * record of. Whether they took it up, were taken off, or the event was
 * cancelled or deleted since makes no difference to its end.
 *
 * A record is what an erasure finds such a row by, or finds the row's address
 * by (findPersonRecords, removeFromEventPages in people-erasure.ts): a person
 * in the People Book, or an enquiry, with the row's address or with the
 * address of the account that took it up; or a person by the row's own name.
 * A person deleted from the Book or merged into another still counts, as an
 * erasure and this pass reach them too; one that was erased does not. Such a
 * row goes with that record and not before, so a person the venue keeps for a
 * booking keeps theirs, and nobody loses one who is still in touch.
 *
 * The name errs towards keeping: it may be a namesake's. The row then stays
 * as long as the namesake's record does.
 */
function eventPageDue(cutoff: Date): SQL {
  const venueId = outerColumn(eventParticipants.venueId);
  const itsAddresses = sql`(${outerColumn(eventParticipants.email)}, (select lower(au."email") from "users" as au where au."id" = ${outerColumn(eventParticipants.userId)}))`;
  const plain = (name: SQL): SQL => sql`lower(regexp_replace(btrim(${name}), '\\s+', ' ', 'g'))`;
  return and(
    before(lastDayOfItsEvent(), cutoff),
    sql`not exists (
      select 1 from "contacts" as kc
      where kc."venue_id" = ${venueId} and kc."erased_at" is null
        and (lower(kc."email") in ${itsAddresses} or ${plain(sql`kc."name"`)} = ${plain(outerColumn(eventParticipants.name))})
    )`,
    sql`not exists (
      select 1 from "contact_points" as kp join "contacts" as kpc on kpc."id" = kp."contact_id"
      where kp."venue_id" = ${venueId} and kp."kind" = 'email' and kpc."erased_at" is null
        and lower(kp."value") in ${itsAddresses}
    )`,
    sql`not exists (
      select 1 from "enquiries" as ke
      where ke."venue_id" = ${venueId}
        and (lower(ke."email") in ${itsAddresses} or lower(ke."guest_email") in ${itsAddresses})
    )`,
  ) ?? sql`false`;
}

/** The events a proposal is for, by the links that the readings above follow: those that it, its deal or its enquiry points at, those made for one of the three,
 *  those of its deal, those that a booking of its enquiry sits in, and those laid out from its layout. */
function eventsOfProposal(): SQL {
  const [id, venueId] = [outerColumn(proposals.id), outerColumn(proposals.venueId)];
  const [dealId, enquiryId] = [outerColumn(proposals.opportunityId), outerColumn(proposals.enquiryId)];
  return sql`(select ${outerColumn(proposals.eventId)} where ${outerColumn(proposals.eventId)} is not null
    union select pd."event_id" from "opportunities" as pd where pd."id" = ${dealId} and pd."event_id" is not null
    union select pq."event_id" from "enquiries" as pq where pq."id" = ${enquiryId} and pq."event_id" is not null
    union select pde."id" from "events" as pde where pde."opportunity_id" = ${dealId}
    union select pb."event_id" from "bookings" as pb where pb."enquiry_id" = ${enquiryId} and pb."event_id" is not null
    union select pm."event_id" from (${eventsMadeFor({ venueId, records: {
      proposal: (madeFor) => sql`${madeFor} = ${id}`, opportunity: (madeFor) => sql`${madeFor} = ${dealId}`, enquiry: (madeFor) => sql`${madeFor} = ${enquiryId}`,
    } })}) as pm
    union select pl."event_id" from "event_configuration_links" as pl join "events" as ple on ple."id" = pl."event_id"
      where ple."venue_id" = ${venueId} and pl."configuration_id" = ${outerColumn(proposals.configurationId)})`;
}

/** The last that happened on a proposal, for a query of its invoice name: what
 *  the pass counts as contact on any proposal, on its deal, its enquiry, its
 *  events and their bookings, its moves, and the last time that somebody said
 *  whom to invoice. Whoever opened its link did nothing. */
function lastOnProposal(): SQL {
  const [id, dealId, enquiryId] = [outerColumn(proposals.id), outerColumn(proposals.opportunityId), outerColumn(proposals.enquiryId)];
  return sql`greatest(${outerColumn(proposals.createdAt)}, ${outerColumn(proposals.updatedAt)}, ${outerColumn(proposals.sentAt)}, ${outerColumn(proposalBillTo.updatedAt)},
    (select max(lc."created_at") from "proposal_comments" as lc where lc."proposal_id" = ${id}),
    (select max(lh."created_at") from "proposal_status_history" as lh where lh."proposal_id" = ${id}),
    (select max(greatest(lo."created_at", lo."updated_at")) from "opportunities" as lo where lo."id" = ${dealId}),
    (select max(ld."created_at") from "activities" as ld where ld."opportunity_id" = ${dealId}),
    (select max(greatest(lq."created_at", lq."updated_at")) from "enquiries" as lq where lq."id" = ${enquiryId}),
    (select max(la."created_at") from "activities" as la left join "bookings" as lab on lab."id" = la."booking_id"
      where (la."enquiry_id" = ${enquiryId} or la."event_id" in ${eventsOfProposal()} or lab."event_id" in ${eventsOfProposal()}) and ${inTouchKind(sql`la."type"`)}),
    (select max(greatest(lb."created_at", lb."updated_at")) from "bookings" as lb where lb."event_id" in ${eventsOfProposal()}))`;
}

/**
 * Whether a proposal is at rest, for a query of its invoice name: its event is
 * over or off, as is the day asked for on its deal or its enquiry; nothing has
 * happened on it for the 24 months; and none of what keeps a person's records
 * stands on it: a live booking, an agreement, a payment or a deposit, taken
 * back or not. Whether it was deleted, withdrawn or accepted since makes no
 * difference.
 */
export function billToAtRest(cutoff: Date, now: Date): SQL<boolean> {
  const id = outerColumn(proposals.id);
  const today = sql`${now.toISOString()}::timestamptz`;
  return sql<boolean>`(${before(lastOnProposal(), cutoff)}
    and not exists (select 1 from "events" as ae where ae."id" in ${eventsOfProposal()} and ${goesAhead("ae")} and coalesce(ae."ends_at", ae."starts_at") >= ${today})
    and not exists (select 1 from "opportunities" as ao where ao."id" = ${outerColumn(proposals.opportunityId)} and ao."deleted_at" is null and ao."preferred_date" >= (${today})::date)
    and not exists (select 1 from "enquiries" as aq where aq."id" = ${outerColumn(proposals.enquiryId)} and aq."preferred_date" >= (${today})::date)
    and not exists (select 1 from "bookings" as kb where kb."event_id" in ${eventsOfProposal()} and ${liveBooking("kb")})
    and not exists (select 1 from "proposal_contract_versions" as kv where kv."proposal_id" = ${id})
    and not exists (select 1 from "payments" as kp where kp."proposal_id" = ${id})
    and not exists (select 1 from "proposal_deposit_requests" as kd where kd."proposal_id" = ${id} or kd."event_id" in ${eventsOfProposal()}))`;
}

/**
 * Whom a proposal's invoices are to be made out to, for a query that joins the
 * proposal: once it is at rest (billToAtRest), where it is nobody's. One that
 * hangs on an enquiry, or on a deal with an enquiry or a person of its own,
 * goes with them, by their rule; a deal that was opened by itself, or for a
 * firm, or whose person is erased, leads to nobody who could take it along.
 */
export function billToDue(cutoff: Date, now: Date): SQL {
  return and(
    isNull(proposalBillTo.clearedAt),
    isNull(proposals.enquiryId),
    sql`not exists (select 1 from "opportunities" as od left join "contacts" as oc on oc."id" = od."primary_contact_id"
      where od."id" = ${outerColumn(proposals.opportunityId)} and (od."source_enquiry_id" is not null or (oc."id" is not null and oc."erased_at" is null)))`,
    billToAtRest(cutoff, now),
  ) ?? sql`false`;
}

/**
 * A transaction of the pass, with PostgreSQL's just-in-time compiler off for
 * as long as it lasts. The pass's read of people is a very large statement
 * that finds few of them: once a venue holds a few thousand enquiries its
 * estimated cost passes the mark at which PostgreSQL compiles and optimises
 * the whole of it on every run: seconds of work, for a read that takes a
 * fraction of one. Every statement of the pass that reads or writes a table
 * runs inside one of these: outside a transaction SET LOCAL does nothing, and
 * a plain SET would stay on a pooled connection for whoever is given it next.
 * Only the cutoff's sum, which reads none, is asked plainly.
 */
async function uncompiled<T>(db: Database, work: (tx: PeopleTx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local jit = off`);
    return work(tx);
  });
}

/** now minus 24 calendar months, as the database counts them. */
async function cutoffFor(db: Database, now: Date): Promise<Date> {
  const result = await db.execute<{ ms: number | string }>(sql`
    select (extract(epoch from (${now.toISOString()}::timestamptz - ${PEOPLE_RETENTION_MONTHS}::int * interval '1 month')) * 1000)::float8 as ms`);
  const ms = Number(result.rows[0]?.ms);
  if (!Number.isFinite(ms)) throw new Error("The database gave no cutoff");
  return new Date(ms);
}

export async function eraseLapsedPeople(db: Database, options: PeopleRetentionOptions = {}): Promise<PeopleRetentionResult> {
  try {
    return await runPass(db, options);
  } catch (error) {
    throw error instanceof PeopleRetentionError ? error : new PeopleRetentionError(error);
  }
}

async function runPass(db: Database, options: PeopleRetentionOptions): Promise<PeopleRetentionResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? false;
  const startsOn = options.startsOn === undefined
    ? peopleRetentionStartsOn(process.env[PEOPLE_RETENTION_START_VARIABLE])
    : options.startsOn;
  // Off unless both instants are real and the first day has come: an
  // invalid date can only ever keep it off, the reversible direction.
  if (!dryRun && (startsOn === null || !Number.isFinite(startsOn.getTime()) || !Number.isFinite(now.getTime())
    || now.getTime() < startsOn.getTime())) return OFF;
  const limits: PeopleRetentionLimits = { ...PEOPLE_PASS_LIMITS, ...options.limits };
  const cutoff = await cutoffFor(db, now);
  const deadline = Date.now() + (options.budgetMs ?? PEOPLE_PASS_BUDGET_MS);
  if (!dryRun) return runSteps({ db, outer: null, cutoff, now, limits, dryRun, deadline });

  const rehearsed: { result: PeopleRetentionResult | null } = { result: null };
  try {
    await uncompiled(db, async (outer) => {
      rehearsed.result = await runSteps({ db, outer, cutoff, now, limits, dryRun, deadline });
      throw new Rehearsal();
    });
  } catch (error) {
    if (!(error instanceof Rehearsal)) throw error;
  }
  if (rehearsed.result === null) throw new Error("The rehearsal returned no result");
  return rehearsed.result;
}

async function runSteps(input: {
  readonly db: Database;
  /** The rehearsal's transaction, or null for a real run. */
  readonly outer: PeopleTx | null;
  readonly cutoff: Date;
  readonly now: Date;
  readonly limits: PeopleRetentionLimits;
  readonly dryRun: boolean;
  /** Date.now() after which no new step starts. */
  readonly deadline: number;
}): Promise<PeopleRetentionResult> {
  const { db, outer, cutoff, now, limits, deadline } = input;
  let outOfTime = false;
  /** Whether another step may start: within the limits and the time. */
  const mayGoOn = (actedOn: number, actLimit: number, looked: number): boolean => {
    if (actedOn >= actLimit || looked >= limits.examined) return false;
    if (Date.now() >= deadline) {
      outOfTime = true;
      return false;
    }
    return true;
  };
  let people = 0;
  let keptForBooking = 0;
  let inTouch = 0;
  let enquiryCount = 0;
  let eventPages = 0;
  let billTo = 0;
  let billToWithPeople = 0;
  let billToLeft = 0;
  /** What a person's erasure may take of another client's proposal on a night. */
  const nightly = billToAtRest(cutoff, now);
  const failedStates: string[] = [];
  const kept: KeptPerson[] = [];

  /** One step in its own transaction (a savepoint in a rehearsal, rolled back
   *  at once when it changed nothing). A failure rolls the step back, is
   *  counted by its SQLSTATE, and the pass goes on. Returns whether the step
   *  acted (erased or deleted something). */
  async function step(work: (tx: PeopleTx) => Promise<Tally>): Promise<boolean> {
    const run = async (tx: PeopleTx): Promise<Tally> => {
      const tally = await work(tx);
      if (outer !== null && !acted(tally)) throw new Unchanged(tally);
      return tally;
    };
    let tally: Tally;
    try {
      tally = outer === null ? await uncompiled(db, run) : await outer.transaction(run);
    } catch (error) {
      if (!(error instanceof Unchanged)) {
        failedStates.push(sqlStateOf(error) ?? "unknown");
        return false;
      }
      tally = error.tally;
    }
    people += tally.people;
    keptForBooking += tally.keptForBooking;
    inTouch += tally.inTouch;
    enquiryCount += tally.enquiries;
    eventPages += tally.eventPages;
    billTo += tally.billTo;
    billToWithPeople += tally.billToWithPeople;
    billToLeft += tally.billToLeft;
    if (tally.kept !== null) kept.push(tally.kept);
    return acted(tally);
  }

  /** Reads the candidates where the steps run, so a rehearsal sees its own; on
   *  a real night in a transaction that ends with the read, before any step. */
  async function candidates<T>(read: (reader: PeopleTx) => Promise<T>): Promise<T> {
    return outer === null ? uncompiled(db, read) : read(outer);
  }

  // Out of touch by their own records. Kept with nothing left to remove:
  // listed for the six-year rule, not looked at. The rest are tonight's queue.
  const lapsed = (await candidates((reader) => reader.execute<LapsedRow>(lapsedPeople(cutoff))))
    .rows.filter((row) => row.lapsed);
  const keptAlready: KeptPerson[] = lapsed.filter((row) => row.kept && !row.spare)
    .map((row) => ({ venueId: row.venueId, personId: row.id }));
  const duePeople = lapsed.filter((row) => !(row.kept && !row.spare));
  let peopleActedOn = 0;
  let peopleLooked = 0;
  for (const candidate of duePeople) {
    if (!mayGoOn(peopleActedOn, limits.people, peopleLooked)) break;
    peopleLooked += 1;
    const changed = await step(async (tx) => {
      // Locked and read again: someone may have written to them meanwhile.
      const [person] = await tx.select().from(contacts)
        .where(and(eq(contacts.id, candidate.id), personDue(cutoff))).for("update");
      if (person === undefined) return NONE;
      const records = await findPersonRecords(tx, person);
      const last = await lastInTouch(tx, records);
      if (last !== null && last >= cutoff) return { ...NONE, inTouch: 1 };
      const erased = await eraseFoundPerson(tx, person, records, { actorUserId: null, now, nightly });
      if (erased.ok) return { ...NONE, people: 1, enquiries: erased.counts.enquiries, ...billToOf(erased.billTo) };
      // Kept for a booking or a contract: what never became one still goes.
      let removed = 0;
      const billTos: ErasedBillTo[] = [];
      for (const enquiry of records.enquiries) {
        const one = await findEnquiryRecords(tx, enquiry, { reword: false, writers: records.ids, lock: false });
        if ((await keptRecord(tx, one)) !== null) continue;
        const gone = await removeEnquiryRecords(tx, one, { now, nightly });
        removed += gone.counts.enquiries;
        billTos.push(gone.billTo);
      }
      return { ...NONE, keptForBooking: 1, enquiries: removed, ...billToOf(...billTos), kept: { venueId: person.venueId, personId: person.id } };
    });
    if (changed) peopleActedOn += 1;
  }

  const dueEnquiries = await candidates((reader) => reader.select({ id: enquiries.id }).from(enquiries)
    .where(loneEnquiryDue(cutoff))
    .orderBy(asc(sql`greatest(${outerColumn(enquiries.createdAt)}, ${outerColumn(enquiries.updatedAt)})`), asc(enquiries.id)));
  let enquiriesActedOn = 0;
  let enquiriesLooked = 0;
  for (const candidate of dueEnquiries) {
    if (!mayGoOn(enquiriesActedOn, limits.enquiries, enquiriesLooked)) break;
    enquiriesLooked += 1;
    const changed = await step(async (tx) => {
      // Read, then locked by findEnquiryRecords in the other writers' order
      // (bookings before their enquiry), then checked again under the lock:
      // someone may have linked or booked it meanwhile.
      const [enquiry] = await tx.select(ENQUIRY_FIELDS).from(enquiries)
        .where(and(eq(enquiries.id, candidate.id), loneEnquiryDue(cutoff)));
      if (enquiry === undefined) return NONE;
      const records = await findEnquiryRecords(tx, enquiry, { reword: true });
      const [still] = await tx.select({ id: enquiries.id }).from(enquiries)
        .where(and(eq(enquiries.id, candidate.id), loneEnquiryDue(cutoff)));
      if (still === undefined) return NONE;
      const last = await lastInTouch(tx, records);
      if (last !== null && last >= cutoff) return NONE;
      if ((await keptRecord(tx, records)) !== null) return NONE;
      const gone = await removeEnquiryRecords(tx, records, { now, nightly });
      return { ...NONE, enquiries: gone.counts.enquiries, ...billToOf(gone.billTo) };
    });
    if (changed) enquiriesActedOn += 1;
  }

  // After the people and the enquiries, whose rows went with them: what is
  // left belongs to nobody the venue has a record of.
  const duePages = await candidates((reader) => reader.select({ id: eventParticipants.id }).from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .where(eventPageDue(cutoff)).orderBy(asc(lastDayOfItsEvent()), asc(eventParticipants.id)));
  const pagesTonight = duePages.slice(0, Math.min(limits.eventPages, limits.examined)).map((row) => row.id);
  const pagesLooked = pagesTonight.length > 0 && mayGoOn(0, limits.eventPages, 0) ? pagesTonight.length : 0;
  if (pagesLooked > 0) {
    await step(async (tx) => {
      // Held in the order every writer of several rows takes them, and asked
      // again under the lock. The addresses' own lock is not taken: a night's
      // rows have many addresses, and a first sign-in reads its row under a
      // share lock, so it waits for this and finds it gone (letInByAVenue,
      // middleware/auth.ts).
      const held = await tx.select({ id: eventParticipants.id }).from(eventParticipants)
        .innerJoin(events, eq(events.id, eventParticipants.eventId))
        .where(and(inArray(eventParticipants.id, pagesTonight), eventPageDue(cutoff)))
        .orderBy(asc(eventParticipants.id)).for("update", { of: eventParticipants });
      await forgetInvitations(tx, held.map((row) => row.id));
      if (held.length > 0) await tx.delete(eventParticipants).where(inArray(eventParticipants.id, held.map((row) => row.id)));
      return { ...NONE, eventPages: held.length };
    });
  }

  const dueBillTo = await candidates((reader) => reader.select({ id: proposalBillTo.proposalId }).from(proposalBillTo)
    .innerJoin(proposals, eq(proposals.id, proposalBillTo.proposalId))
    .where(billToDue(cutoff, now)).orderBy(asc(lastOnProposal()), asc(proposalBillTo.proposalId)));
  let billToActedOn = 0;
  let billToLooked = 0;
  for (const candidate of dueBillTo) {
    if (!mayGoOn(billToActedOn, limits.billTo, billToLooked)) break;
    billToLooked += 1;
    const changed = await step(async (tx) => {
      // The proposal is held first, as every save of the name holds it, and the row asked about again under it.
      await tx.select({ id: proposals.id }).from(proposals).where(eq(proposals.id, candidate.id)).for("update");
      const [still] = await tx.select({ id: proposalBillTo.proposalId }).from(proposalBillTo)
        .innerJoin(proposals, eq(proposals.id, proposalBillTo.proposalId))
        .where(and(eq(proposalBillTo.proposalId, candidate.id), billToDue(cutoff, now)));
      if (still === undefined) return NONE;
      await clearBillTo(tx, eq(proposalBillTo.proposalId, still.id), { at: now, reason: "time" });
      return { ...NONE, billTo: 1 };
    });
    if (changed) billToActedOn += 1;
  }

  return {
    dryRun: input.dryRun,
    off: false,
    people,
    keptForBooking: keptForBooking + keptAlready.length,
    inTouch,
    enquiries: enquiryCount,
    eventPages,
    billTo,
    billToWithPeople,
    billToLeft,
    failed: failedStates.length,
    failedStates,
    looked: peopleLooked + enquiriesLooked + pagesLooked + billToLooked,
    deferred: {
      people: duePeople.length - peopleLooked,
      enquiries: dueEnquiries.length - enquiriesLooked,
      eventPages: duePages.length - pagesLooked,
      billTo: dueBillTo.length - billToLooked,
    },
    outOfTime,
    kept: [...kept, ...keptAlready],
  };
}
