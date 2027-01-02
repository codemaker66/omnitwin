import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { resolveRotaTimeZone, rotaLocalDate } from "@omnitwin/types";
import { planGuestDayHasCome, planGuestDayToGo, planGuestEventDay, planGuestPlanDay, planGuestRemovalDay, type PlanGuestDates, type PlanGuestDayNoted, type PlanGuestEvent } from "@omnitwin/types/plan-guests";
import { planDocuments, planGuests } from "../db/plan-schema.js";
import { configurations, venues } from "../db/schema.js";
import { outerColumn } from "../utils/outer-column.js";
import { latestEventEnd } from "./layout-event-end.js";
import type { Transaction } from "./plan-access.js";

// ---------------------------------------------------------------------------
// The day on which a plan's guests are taken away (docs/engineering/
// studio-bridge.md, 7.5).
//
// The rule is one function of the types package, over dates alone. This is the
// one place that gathers the dates: the load, a save and the nightly pass all
// read them here, so none of them can tell somebody another day than the one
// on which the names go. An event that is moved in the Diary moves it.
//
// A day can also jump: a year typed wrong, a booking ended to be entered anew,
// a date taken out. Then every guest would go the same night, and nothing
// would bring them back. So the record notes the day that it was found to be
// and from when they may go by it, and another day than the noted one is acted
// on a week later at the soonest.
//
// The Diary has the event of a plan that is linked to it, or that was sent
// with an enquiry from which a booking was made. A plan that a client made in
// their own account is neither as a rule, and once it is with the venue they
// cannot change its date either. So whoever may change its guests can say the
// day by itself, and it counts for as long as the plan's own date is still
// the one that it was said instead of.
//
// Every date is a day of the venue's own calendar. An event that ends at half
// past midnight ends on the day that has just begun there, whatever the
// server's clock calls it, in winter and in summer time.
// ---------------------------------------------------------------------------

/** What dates a plan's guests, as the database has it. */
export interface GuestDayFacts {
  readonly timeZone: string;
  readonly diaryEnd: Date | null;
  readonly briefDate: string | null;
  readonly enquiryDay: string | null;
}

/**
 * The facts of the outer query's plan. The query is from `configurations` and joins `venues`: with one table alone
 * drizzle would leave the tables' names out of the statements inside, and each column would find the nearest of its name.
 */
export function guestDayFields() {
  return {
    timeZone: venues.timezone,
    diaryEnd: latestEventEnd(),
    briefDate: sql<string | null>`(select ${planDocuments.document} #>> '{brief,date}' from ${planDocuments} where ${planDocuments.configurationId} = ${outerColumn(configurations.id)})`,
    // Of one that was sent and not turned down since: nobody is coming on the day that another one asks for.
    enquiryDay: sql<string | null>`(select max(asked."preferred_date")::text from "enquiries" as asked
      where asked."configuration_id" = ${outerColumn(configurations.id)} and asked."state" not in ('draft', 'rejected', 'withdrawn'))`,
  } as const;
}

const DaySchema = z.iso.date();
/** A day, or null for what is none: a brief that nobody has dated holds "". */
const dayOr = (text: string | null): string | null => DaySchema.safeParse(text).data ?? null;

/** What the record of a plan's guests has of their day. */
export const GUEST_RECORD_DAYS = { removalDay: planGuests.removalDay, removalFrom: planGuests.removalFrom, saidEventDay: planGuests.saidEventDay, saidInsteadOf: planGuests.saidInsteadOf } as const;
export type GuestRecordDays = Pick<typeof planGuests.$inferSelect, keyof typeof GUEST_RECORD_DAYS>;

/**
 * Whether a plan keeps anybody, which decides from when their days are counted where no event dates them, and whether
 * there is anybody to have a week's grace. "nobody": there is no last change to count from. "first": they are written
 * down now, where there was nobody: their day is no other than it was.
 */
export type GuestsThere = "nobody" | { readonly changedAt: Date; readonly are: "first" | "kept" };

export interface GuestDay {
  /** The event's day, by which the names go; null with no date for it. */
  readonly event: PlanGuestEvent | null;
  /** The date that the plan itself has for it, or its enquiry. */
  readonly planDay: string | null;
  /** The day on which the names go; null while nothing dates them. */
  readonly removeOn: string | null;
  /** Whether that day has come, where the venue is. */
  readonly hasCome: boolean;
  /** What the record is to note of it. Null with nobody there. */
  readonly noted: PlanGuestDayNoted | null;
}

export function guestDayOf(facts: GuestDayFacts, record: GuestRecordDays | null, there: GuestsThere, now: Date): GuestDay {
  const timeZone = resolveRotaTimeZone(facts.timeZone);
  const dayThere = (at: Date | null): string | null => (at === null ? null : rotaLocalDate(at.getTime(), timeZone));
  const today = rotaLocalDate(now.getTime(), timeZone);
  const said = record === null || record.saidEventDay === null ? null : { day: record.saidEventDay, insteadOf: record.saidInsteadOf };
  const dates: PlanGuestDates = {
    diaryDay: dayThere(facts.diaryEnd), briefDay: dayOr(facts.briefDate), enquiryDay: dayOr(facts.enquiryDay), changedDay: there === "nobody" ? null : dayThere(there.changedAt), said,
  };
  const eventDay = planGuestEventDay(dates), day = planGuestRemovalDay(dates);
  const before = record === null || record.removalDay === null || record.removalFrom === null ? null : { day: record.removalDay, from: record.removalFrom };
  const removeOn = day === null || there === "nobody" || there.are === "first" ? day : planGuestDayToGo(day, before, today);
  return {
    event: eventDay === null ? null : { day: eventDay, inDiary: dates.diaryDay !== null }, planDay: planGuestPlanDay(dates),
    removeOn, hasCome: planGuestDayHasCome(removeOn, today), noted: day === null || removeOn === null || there === "nobody" ? null : { day, from: removeOn },
  };
}

/** The same as the record's columns. */
export const notedDays = (noted: PlanGuestDayNoted | null): Pick<GuestRecordDays, "removalDay" | "removalFrom"> => ({ removalDay: noted?.day ?? null, removalFrom: noted?.from ?? null });

/** The facts of one plan, in the caller's transaction. */
export async function readGuestDayFacts(tx: Transaction, planId: string): Promise<GuestDayFacts> {
  const [facts] = await tx.select(guestDayFields()).from(configurations)
    .innerJoin(venues, eq(venues.id, configurations.venueId))
    .where(eq(configurations.id, planId)).limit(1);
  if (facts === undefined) throw new Error("The plan whose guests are dated is not there");
  return facts;
}
