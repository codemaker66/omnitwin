import { desc, inArray, sql } from "drizzle-orm";
import { PlanBriefSchema, planBriefGuests, type PlanActivity, type PlanBrief, type PlanBriefRoom } from "@omnitwin/types/plan-brief";
import { FROZEN_PLAN_KEY } from "@omnitwin/types/plan-snapshot";
import { rotaLongDay } from "@omnitwin/types/staff-rota-checks";
import type { Database } from "../db/client.js";
import { configurationSheetSnapshots } from "../db/schema.js";

// ---------------------------------------------------------------------------
// What a plan says of its event, for the venue that is asked about it.
//
// Somebody who plans in the Studio planner may give the event's name, its day,
// how many come, its running order, and that they ask about exclusive hire.
// It is their word, and no event of the venue's: a day given here is held in no
// Diary, and is shown as theirs beside what the Diary says.
//
// It is read from the version that was sent, never from the plan as it is now:
// while a plan is back with its planner, what they change is not yet meant for
// the venue. A plan of the older planner's says nothing of its event.
// ---------------------------------------------------------------------------

export interface PlannedActivity {
  readonly room: string;
  readonly use: string;
  /** The venue's wall time, or null while nobody has said. */
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  readonly setUpFrom: string | null;
  readonly layout: Exclude<PlanActivity["layout"], ""> | null;
  readonly guests: number | null;
  readonly covers: number | null;
  /** The number of guests changed after the covers were given, and nobody has said yet whether they still stand. */
  readonly coversToConfirm: boolean;
}

export interface PlannedEvent {
  readonly title: string | null;
  /** A calendar date, "2027-10-02". */
  readonly date: string | null;
  readonly guests: number | null;
  /** They ask about having the whole venue. */
  readonly exclusive: boolean;
  /** By the clock, as Studio shows them, and those with no time last. */
  readonly activities: readonly PlannedActivity[];
}

/** The rooms and passages of Trades Hall by the names that Studio gives them. A case holds the two together. */
const ROOM_NAMES: Readonly<Record<PlanBriefRoom, string>> = {
  foyer: "Entrance foyer",
  stairs: "Staircase",
  reception: "Reception Room",
  "robert-adam": "Robert Adam Room",
  saloon: "Saloon",
  "grand-hall": "Grand Hall",
  lady: "Lady Convener’s Room",
  deacon: "Deacon Convener’s Room",
  north: "North Gallery",
  south: "South Gallery",
};

const given = (text: string): string | null => (text === "" ? null : text);
const number = (text: string): number | null => (text === "" ? null : Number(text));

/** Where an activity stands in the running order. On the night the clocks go back an hour comes twice, and `fold` says which. */
const placeOf = ({ time, fold }: PlanActivity): string => (time === "" ? "~" : `${time.slice(0, 2)}${String(fold)}${time.slice(2)}`);

function inOrder(one: PlanActivity, other: PlanActivity): number {
  const [mine, theirs] = [placeOf(one), placeOf(other)];
  if (mine === theirs) return 0;
  return mine < theirs ? -1 : 1;
}

/** "Saturday 2 October 2027", for the venue's mail. */
export function plannedDayWords(date: string): string {
  return `${rotaLongDay(date)} ${date.slice(0, 4)}`;
}

/** What a brief says, with null for whatever nobody gave. */
export function plannedEventOf(brief: PlanBrief): PlannedEvent {
  return {
    title: given(brief.title),
    date: given(brief.date),
    guests: planBriefGuests(brief),
    exclusive: brief.exclusive,
    activities: [...brief.schedule].sort(inOrder).map((activity) => ({
      room: ROOM_NAMES[activity.room],
      use: activity.use,
      startsAt: given(activity.time),
      endsAt: given(activity.finish),
      setUpFrom: given(activity.setup),
      layout: activity.layout === "" ? null : activity.layout,
      guests: number(activity.guests),
      covers: number(activity.covers),
      coversToConfirm: activity.coversReview,
    })),
  };
}

/**
 * Of each layout, what the version sent last says of its event. One that says nothing is not in the answer, and neither
 * is one that cannot be read: a row of the desk's queue never fails for it.
 */
export async function plannedEvents(db: Database, configurationIds: readonly string[]): Promise<ReadonlyMap<string, PlannedEvent>> {
  if (configurationIds.length === 0) return new Map();
  const rows = await db.selectDistinctOn([configurationSheetSnapshots.configurationId], {
    configurationId: configurationSheetSnapshots.configurationId,
    // The brief alone: a version holds the whole sheet, and a queue may be long.
    brief: sql<unknown>`${configurationSheetSnapshots.payload} -> ${FROZEN_PLAN_KEY}::text -> 'document' -> 'brief'`,
  })
    .from(configurationSheetSnapshots)
    .where(inArray(configurationSheetSnapshots.configurationId, [...configurationIds]))
    .orderBy(configurationSheetSnapshots.configurationId, desc(configurationSheetSnapshots.version));

  const planned = new Map<string, PlannedEvent>();
  for (const { configurationId, brief } of rows) {
    const read = PlanBriefSchema.safeParse(brief);
    if (read.success) planned.set(configurationId, plannedEventOf(read.data));
  }
  return planned;
}
