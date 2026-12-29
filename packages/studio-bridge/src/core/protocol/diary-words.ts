import { PLAN_BRIEF_ROOMS, type PlanActivity, type PlanBrief } from "@omnitwin/types/plan-brief";
import type { PlanAround, PlanAroundEvent, PlanBooked } from "@omnitwin/types/plan-around";
import type { Diary, DiaryEvent, DiaryLayout } from "../../ports/studio-surface.js";
import { isWithheld } from "./phase.js";
import type { BridgeState } from "./state.js";
import { wholeDay } from "./words.js";

// ---------------------------------------------------------------------------
// What is said of the venue's diary beside a plan (contract 6.8). The diary is
// the venue's and the plan is theirs, and here neither is put right by the
// other: where the two do not agree, it says so.
//
// Times are the venue's own, whatever clock the device goes by.
// ---------------------------------------------------------------------------

/** Whose it is, the venue's people and the platform's: somebody who is given the plan by a link, or made it with no account, is told nothing of what the venue has written down. */
export const isToldOfIt = (state: BridgeState): boolean =>
  state.started && !state.ended && state.record !== null && ["owner", "venue", "platform"].includes(state.record.about.reader) && !isWithheld(state);

const DAY_MINUTES = 1_440;
/** Of times that do not agree, the first few: the rest are put right by the same look. */
const CLASHES_TOLD = 3;

interface Local { readonly day: string; readonly time: string }

/** A moment by the venue's clock. */
function localTime(iso: string, timeZone: string): Local {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((one) => one.type === type)?.value ?? "";
  return { day: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}` };
}

const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/** "Thursday 14 January 2027, 14:00 to 23:00", and over midnight "14:00 to 01:00 the next day". */
function whenKept({ startsAt, endsAt }: PlanBooked, timeZone: string): string {
  const [from, to] = [localTime(startsAt, timeZone), localTime(endsAt, timeZone)], days = daysBetween(from.day, to.day);
  const until = days === 0 ? to.time : days === 1 ? `${to.time} the next day` : `${wholeDay(to.day)}, ${to.time}`;
  return `${wholeDay(from.day)}, ${from.time} to ${until}`;
}

const minutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

interface Kept { readonly from: number; readonly to: number; readonly booked: PlanBooked; readonly begins: string; readonly ends: string }

/** Where the plan's own day and times do not agree with what is kept for the event. */
function clashes({ date, schedule }: PlanBrief, { booked, timeZone }: PlanAroundEvent): readonly string[] {
  if (date === "" || booked.length === 0) return [];
  const kept = booked.map((one): Kept => {
    const [from, to] = [localTime(one.startsAt, timeZone), localTime(one.endsAt, timeZone)];
    return { booked: one, begins: from.time, ends: to.time, from: daysBetween(date, from.day) * DAY_MINUTES + minutes(from.time), to: daysBetween(date, to.day) * DAY_MINUTES + minutes(to.time) };
  });
  if (!kept.some(({ from, to }) => from < DAY_MINUTES && to > 0)) return [`This plan is for ${wholeDay(date)}. The venue’s diary has no room for the event on that day.`];
  return schedule.flatMap((activity) => clashOf(activity, kept)).slice(0, CLASHES_TOLD);
}

/** An activity in a room that is kept on that day, but not for all of it. */
function clashOf({ room, use, time, setup, finish }: PlanActivity, kept: readonly Kept[]): readonly string[] {
  const slug = PLAN_BRIEF_ROOMS[room], first = setup === "" ? time : setup;
  const there = kept.filter(({ booked, from, to }) => booked.roomSlug === slug && from < DAY_MINUTES && to > 0);
  if (first === "" || there.length === 0) return [];
  const starts = minutes(first), last = finish === "" ? time : finish, ends = last === "" ? starts : minutes(last) + (minutes(last) < starts ? DAY_MINUTES : 0);
  // One that follows midnight is told by its time alone, so it may be of this night or of the next.
  if (there.some(({ from, to }) => [0, DAY_MINUTES].some((later) => starts + later >= from && ends + later <= to))) return [];
  const [near] = there.filter(({ from, to }) => starts < to && ends > from), at = near ?? there[0];
  if (at === undefined) return [];
  const what = `${use} in the ${at.booked.roomName}`, isKept = at.booked.isConfirmed ? "booked" : "held";
  return [starts < at.from
    ? `${what} begins at ${first}${setup === "" ? "" : ", with its setting up"}. The room is ${isKept} from ${at.begins}.`
    : `${what} goes on until ${last === "" ? first : last}. The room is ${isKept} until ${at.ends}.`];
}

const LAYOUT_WORDS = {
  draft: "Not sent yet", submitted: "With the venue", under_review: "With the venue", approved: "Approved", rejected: "Turned down",
  changes_requested: "Changes asked for", withdrawn: "Taken back", archived: "Put away",
} as const satisfies Readonly<Record<PlanAroundEvent["layouts"][number]["reviewStatus"], string>>;

function eventOf(event: PlanAroundEvent, brief: PlanBrief | null, addressOf: (planId: string) => string): DiaryEvent {
  return {
    id: event.id, name: event.name,
    booked: event.booked.map((one) => ({ room: one.roomName, when: whenKept(one, event.timeZone), held: one.isConfirmed ? null : "Held, not confirmed yet", isThisRoom: one.isThisRoom })),
    clashes: brief === null ? [] : clashes(brief, event),
    layouts: event.layouts.map(({ id, name, roomName, reviewStatus }): DiaryLayout => ({ id, name, detail: `${roomName} · ${LAYOUT_WORDS[reviewStatus]}`, address: addressOf(id) })),
  };
}

/** What the plan has more of than the hall can use. `counts`: how many of each piece it has now. */
function shortOf(stock: PlanAround["stock"], counts: Readonly<Record<string, number>>): readonly string[] {
  return (stock ?? []).flatMap(({ assetDefinitionId, name, usable }) => {
    const has = counts[assetDefinitionId] ?? 0;
    return has > usable ? [`${name}: ${has.toLocaleString("en-GB")} in this plan, and the hall has ${usable.toLocaleString("en-GB")} to use.`] : [];
  });
}

export function diaryOf(known: PlanAround, brief: PlanBrief | null, counts: Readonly<Record<string, number>>, addressOf: (planId: string) => string): Diary {
  return { events: known.events.map((event) => eventOf(event, brief, addressOf)), short: shortOf(known.stock, counts) };
}
