import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { resolveRotaTimeZone, rotaLocalDate } from "@omnitwin/types";
import { planGuestDayHasCome, planGuestEventDay, planGuestRemovalDay, type PlanGuestDates } from "@omnitwin/types/plan-guests";
import { planDocuments } from "../db/plan-schema.js";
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
// on which the names go. Nothing stores the day: an event that is moved in the
// Diary moves it.
//
// Every date is a day of the venue's own calendar. An event that ends at half
// past midnight ends on the day that has just begun there, whatever the
// server's clock calls it, in winter and in summer time.
// ---------------------------------------------------------------------------

/** What dates a plan's guests, as the database has it. */
interface GuestDayFacts {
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
    enquiryDay: sql<string | null>`(select max(asked."preferred_date")::text from "enquiries" as asked where asked."configuration_id" = ${outerColumn(configurations.id)})`,
  } as const;
}

const DaySchema = z.iso.date();
/** A day, or null for what is none: a brief that nobody has dated holds "". */
const dayOr = (text: string | null): string | null => DaySchema.safeParse(text).data ?? null;

export interface GuestDay {
  /** The event's day, by which the names go; null with no date for it. */
  readonly eventDay: string | null;
  /** The day on which the names go; null while nothing dates them. */
  readonly removeOn: string | null;
  /** Whether that day has come, where the venue is. */
  readonly hasCome: boolean;
}

/** `changedAt`: when the plan's guests last changed, or null for a plan that never had one. */
export function guestDayOf(facts: GuestDayFacts, changedAt: Date | null, now: Date): GuestDay {
  const timeZone = resolveRotaTimeZone(facts.timeZone);
  const dayThere = (at: Date | null): string | null => (at === null ? null : rotaLocalDate(at.getTime(), timeZone));
  const dates: PlanGuestDates = {
    diaryDay: dayThere(facts.diaryEnd), briefDay: dayOr(facts.briefDate), enquiryDay: dayOr(facts.enquiryDay), changedDay: dayThere(changedAt),
  };
  const removeOn = planGuestRemovalDay(dates);
  return { eventDay: planGuestEventDay(dates), removeOn, hasCome: planGuestDayHasCome(removeOn, rotaLocalDate(now.getTime(), timeZone)) };
}

/** The facts of one plan, in the caller's transaction. */
export async function readGuestDayFacts(tx: Transaction, planId: string): Promise<GuestDayFacts> {
  const [facts] = await tx.select(guestDayFields()).from(configurations)
    .innerJoin(venues, eq(venues.id, configurations.venueId))
    .where(eq(configurations.id, planId)).limit(1);
  if (facts === undefined) throw new Error("The plan whose guests are dated is not there");
  return facts;
}
