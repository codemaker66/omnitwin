import { PLAN_BRIEF_ROOMS, type PlanActivity, type PlanBrief } from "@omnitwin/types/plan-brief";
import { PLAN_AROUND_BOOKED, type PlanAct, type PlanAround, type PlanAroundEvent, type PlanBooked } from "@omnitwin/types/plan-around";
import type { Diary, DiaryAct, DiaryEvent, DiaryLayout } from "../../ports/studio-surface.js";
import { isChosen, type ActsState } from "./acts.js";
import { isWithheld } from "./phase.js";
import type { PlanAbout } from "../records/types.js";
import type { BridgeState } from "./state.js";
import { ACT_WORDS, wholeDay, whenThere } from "./words.js";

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

const CLOCKS = new Map<string, Intl.DateTimeFormat | null>();
/** The clock of a venue. It is made once, which takes a phone longer than anything else here. Null where the device does not know it. */
function clockOf(timeZone: string): Intl.DateTimeFormat | null {
  const known = CLOCKS.get(timeZone);
  if (known !== undefined) return known;
  let made: Intl.DateTimeFormat | null = null;
  try { made = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); } catch { /* Nothing is said of it. */ }
  CLOCKS.set(timeZone, made);
  return made;
}

/** A moment by the venue's clock. */
function localTime(iso: string, venues: Intl.DateTimeFormat): Local {
  const parts = venues.formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((one) => one.type === type)?.value ?? "";
  return { day: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}` };
}

const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/** What a clock says, and "midnight" where something ends by one: "until 00:00" may be read as the night before. */
const clock = (time: string): string => (time === "00:00" ? "midnight" : time);

/** "Thursday 14 January 2027, 14:00 to 23:00", and over midnight "14:00 to 01:00 the next day". On the plan's own day the times alone: that day stands at the head of the plan. */
function whenKept({ startsAt, endsAt }: PlanBooked, venues: Intl.DateTimeFormat, planDay: string): string {
  const [from, to] = [localTime(startsAt, venues), localTime(endsAt, venues)], days = daysBetween(from.day, to.day);
  const until = days === 0 || (days === 1 && to.time === "00:00") ? clock(to.time) : days === 1 ? `${to.time} the next day` : `${wholeDay(to.day)}, ${to.time}`;
  return `${from.day === planDay ? "" : `${wholeDay(from.day)}, `}${from.time} to ${until}`;
}

const minutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** One end of a time that a room is kept: minutes after the plan's day began, what a clock says then, and whether it is booked or only held. */
interface Edge { readonly at: number; readonly time: string; readonly isBooked: boolean }
interface Kept { readonly from: Edge; readonly to: Edge }

/** An evening that ends in the small hours is not the next day's. One that is kept for days has them all. */
const MORNING = 6 * 60;
const isOnTheDay = ({ from, to }: Kept): boolean => from.at < DAY_MINUTES && (from.at >= 0 ? true : to.at > MORNING);

/** Times that touch or lie over each other, as one. They come in the order in which they begin. */
function joined(times: readonly Kept[]): readonly Kept[] {
  const whole: Kept[] = [];
  for (const next of times) {
    const last = whole.at(-1);
    if (last === undefined || next.from.at > last.to.at) whole.push(next);
    else if (next.to.at > last.to.at) whole[whole.length - 1] = { from: last.from, to: next.to };
  }
  return whole;
}

/** How one event stands with the plan: `day`, that it has no room on the plan's day; else, by the place of an activity in the running order, how far its room is off and what is said of that. */
interface Standing { readonly day: string | null; readonly rooms: ReadonlyMap<number, { readonly off: number; readonly words: readonly string[] }> }
const NO_ROOM = 2;

/** Where the plan's own day, times and rooms do not agree with what is kept for the event. Null where nothing can be said of that. */
function standingOf({ date, schedule, exclusive }: PlanBrief, { booked }: PlanAroundEvent, venues: Intl.DateTimeFormat): Standing | null {
  if (date === "" || booked.length === 0) return null;
  const edge = (iso: string, isBooked: boolean): Edge => {
    const { day, time } = localTime(iso, venues);
    return { at: daysBetween(date, day) * DAY_MINUTES + minutes(time), time, isBooked };
  };
  const onTheDay = booked.map((one) => ({ slug: one.roomSlug, name: one.roomName, kept: { from: edge(one.startsAt, one.isConfirmed), to: edge(one.endsAt, one.isConfirmed) } })).filter(({ kept }) => isOnTheDay(kept));
  // With as many times as one answer holds there may be more, and none is said to be missing.
  const hasAll = booked.length < PLAN_AROUND_BOOKED;
  if (onTheDay.length === 0) return !hasAll ? null : { day: `This plan is for ${wholeDay(date)}. The venue’s diary has no room for the event on that day.`, rooms: new Map() };
  const missed = new Set<string>();
  return { day: null, rooms: new Map(schedule.flatMap((activity, place) => {
    const slug = PLAN_BRIEF_ROOMS[activity.room], there = onTheDay.filter((one) => one.slug === slug), [first] = there;
    if (first !== undefined) {
      const words = clashOf(activity, first.name, there.map(({ kept }) => kept));
      return [[place, { off: words.length, words }] as const];
    }
    // The foyer and the stairs are nobody's to book, and whoever has the whole house has every room in it.
    if (slug === null || exclusive || !hasAll || missed.has(slug)) return [];
    missed.add(slug);
    return [[place, { off: NO_ROOM, words: [`${activity.use} in the ${roomOf(slug)}: the venue’s diary does not have that room for the event on that day.`] }] as const];
  })) };
}

/** A plan may be for two events of one evening: nothing is said to be wanting for one of them that the other has. */
function clashesOf(its: Standing, others: readonly Standing[]): readonly string[] {
  if (its.day !== null) return others.some(({ day }) => day === null) ? [] : [its.day];
  return [...its.rooms].flatMap(([place, { off, words }]) => (others.some(({ rooms }) => (rooms.get(place)?.off ?? NO_ROOM) < off) ? [] : words));
}

/** "grand-hall" is the Grand Hall: the diary has no other name for a room that it does not keep. */
const roomOf = (slug: string): string => slug.split("-").map((word) => word.slice(0, 1).toUpperCase() + word.slice(1)).join(" ");

/** An activity in a room that is kept on that day, but not for all of it. */
function clashOf({ use, time, setup, finish }: PlanActivity, roomName: string, there: readonly Kept[]): readonly string[] {
  const first = setup === "" ? time : setup;
  if (first === "") return [];
  const begins = minutes(first), last = finish === "" ? time : finish, lasts = last === "" ? 0 : (minutes(last) - begins + DAY_MINUTES) % DAY_MINUTES;
  // One of the small hours is told by its time alone, so it may be of the morning that the day begins with or of the night it ends with.
  const nights = begins < MORNING ? [begins, begins + DAY_MINUTES] : [begins];
  const outside = ({ from, to }: Kept, starts: number): number => Math.max(0, from.at - starts) + Math.max(0, starts + lasts - to.at);
  const nearest = (times: readonly Kept[]): { readonly kept: Kept; readonly starts: number; readonly by: number } | null => {
    const all = times.flatMap((kept) => nights.map((starts) => ({ kept, starts, by: outside(kept, starts) })));
    return all.reduce<(typeof all)[number] | null>((best, one) => (best === null || one.by < best.by ? one : best), null);
  };
  const booked = nearest(joined(there.filter(({ from }) => from.isBooked))), any = nearest(joined(there));
  if (any === null || booked?.by === 0 || (any.by === 0 && booked === null)) return [];
  // All of it is kept, and some of that is only held.
  const isHeld = any.by === 0, { kept, starts } = isHeld && booked !== null ? booked : any;
  const isEarly = starts < kept.from.at, isLate = !isEarly && starts >= kept.to.at, at = isEarly ? kept.from : kept.to, word = isEarly ? "from" : "until";
  const does = isEarly || isLate ? `begins at ${clock(first)}${setup === "" ? "" : ", with its setting up"}` : `goes on until ${clock(last)}`;
  const more = isHeld ? `, and held ${word} ${clock((isEarly ? any.kept.from : any.kept.to).time)}` : "";
  // A room that is kept twice on that day is not said to be free on the other side of the gap.
  const spans = joined(there), beyond = isEarly ? spans.filter(({ to }) => to.at < any.kept.from.at).at(-1) : spans.find(({ from }) => from.at > any.kept.to.at);
  const again = beyond === undefined ? "" : isEarly ? `, and before that until ${clock(beyond.to.time)}` : `, and again from ${beyond.from.time}`;
  return [`${use} in the ${roomName} ${does}. The room is ${at.isBooked ? "booked" : "held"} ${word} ${clock(at.time)}${more}${again}.`];
}

const LAYOUT_WORDS = {
  draft: "Not sent yet", submitted: "With the venue", under_review: "With the venue", approved: "Approved", rejected: "Turned down",
  changes_requested: "Changes asked for", withdrawn: "Taken back", archived: "Put away",
} as const satisfies Readonly<Record<PlanAroundEvent["layouts"][number]["reviewStatus"], string>>;

/** With `actId` it opens at the version that this act goes by. */
type AddressOf = (planId: string, opensHere: boolean, actId?: string) => string;

/** Whoever has the plan asks the venue. To the venue's own people its name is not said, nor whom they should ask. */
function calledOff(about: Pick<PlanAbout, "reader" | "venue"> | null): Pick<DiaryEvent, "over" | "overAsks"> {
  if (about?.reader !== "owner") return { over: "The diary says this event is no longer going ahead.", overAsks: null };
  return { over: `${about.venue.name ?? "The venue"}’s diary says this event is no longer going ahead.`, overAsks: "Ask them before you plan further." };
}

/** "19:00", and "00:30 the next day" for what goes on after midnight. With another day than the plan's, or none, its own day stands before it. */
function whenBegun(startsAt: string, venues: Intl.DateTimeFormat, planDay: string): string {
  const { day, time } = localTime(startsAt, venues), days = planDay === "" ? null : daysBetween(planDay, day);
  return days === 0 ? time : days === 1 && minutes(time) < MORNING ? `${time} the next day` : `${wholeDay(day)}, ${time}`;
}

/** What one part of the day goes by, and what whoever is here can do about it. A layout of another room is not one for it. */
function actOf({ id, name, startsAt, roomName, isThisRoom, layout }: PlanAct, { mayChoose, timeZone }: PlanAroundEvent, venues: Intl.DateTimeFormat, planDay: string, { acts, isAsRead, wallNow, addressOf }: Around): DiaryAct {
  // Only of the room that the diary was read beside: after a change here it goes by the plan as it was, and the time says which.
  const isByThis = layout?.isThisPlan === true, isAsItIs = isByThis && !layout.hasChanged && isAsRead, isWorking = isChosen(acts, id), trouble = acts.troubles[id];
  const chosen = layout === null ? "" : whenThere(layout.chosenAt, wallNow, timeZone);
  return {
    id, name, when: ACT_WORDS.when(startsAt === null ? null : whenBegun(startsAt, venues, planDay), roomName),
    stands: layout === null ? ACT_WORDS.none : isAsItIs ? ACT_WORDS.byThis : isByThis ? ACT_WORDS.byEarlier(chosen) : ACT_WORDS.byAnother(chosen),
    // Its own page opens it at that version, where it can. Else it opens as it is by now, and that is said before anybody goes there.
    layout: layout === null || isByThis ? null : {
      name: layout.name, address: addressOf(layout.planId, layout.opensHere, layout.isShown ? id : undefined),
      detail: layout.isShown ? null : layout.opensHere ? ACT_WORDS.opensAsItIs : ACT_WORDS.opensElsewhere,
    },
    // What was chosen before anybody wrote down which version it was cannot be shown.
    see: isByThis && !isAsItIs && layout.revision !== null ? ACT_WORDS.see : null,
    use: !mayChoose || !isThisRoom || isAsItIs || isWorking ? null : layout === null ? ACT_WORDS.use : isByThis ? ACT_WORDS.useNow : ACT_WORDS.useInstead,
    working: isWorking ? ACT_WORDS.working : null, problem: trouble === undefined ? null : ACT_WORDS.trouble[trouble],
  };
}

function eventOf(event: PlanAroundEvent, venues: Intl.DateTimeFormat, planDay: string, about: Pick<PlanAbout, "reader" | "venue"> | null, clashes: readonly string[], around: Around): DiaryEvent {
  return {
    id: event.id, name: event.name, ...(event.isCalledOff ? calledOff(about) : { over: null, overAsks: null }),
    booked: event.booked.map((one) => ({ room: one.roomName, when: whenKept(one, venues, planDay), held: one.isConfirmed ? null : "Held, not confirmed yet", isThisRoom: one.isThisRoom })),
    clashes,
    layouts: event.layouts.map(({ id, name, roomName, reviewStatus, opensHere }): DiaryLayout => ({
      id, name, detail: `${roomName} · ${LAYOUT_WORDS[reviewStatus]}${opensHere ? "" : " · Opens in the earlier planner"}`, address: around.addressOf(id, opensHere),
    })),
    // Nobody sets up for an event that is no longer going ahead.
    day: event.isCalledOff || event.acts === null || event.acts.length === 0 ? null
      : { title: ACT_WORDS.title, acts: event.acts.map((act) => actOf(act, event, venues, planDay, around)) },
  };
}

/** What the plan has more of than the hall can use. `counts`: how many of each piece it has now. */
function shortOf({ events, stock }: PlanAround, counts: Readonly<Record<string, number>>): readonly string[] {
  const isKept = events.some(({ booked }) => booked.some((one) => one.isThisRoom));
  return (stock ?? []).flatMap(({ assetDefinitionId, name, usable }) => {
    const has = counts[assetDefinitionId] ?? 0;
    return has > usable ? [`${name}: this plan uses ${has.toLocaleString("en-GB")}. The hall has ${usable.toLocaleString("en-GB")}${isKept ? " for this booking" : ""}, and other events may need some of them.`] : [];
  });
}

/** What stands beside the diary's own words: the presses made here, whether the room here is still the one that it was read beside, the time, and where an address leads. */
export interface Around { readonly acts: ActsState; readonly isAsRead: boolean; readonly wallNow: number; readonly addressOf: AddressOf }

export function diaryOf(known: PlanAround, brief: PlanBrief | null, counts: Readonly<Record<string, number>>, about: Pick<PlanAbout, "reader" | "venue"> | null, around: Around): Diary {
  const read = known.events.flatMap((event) => {
    const venues = clockOf(event.timeZone);
    return venues === null ? [] : [{ event, venues, stands: brief === null || event.isCalledOff ? null : standingOf(brief, event, venues) }];
  });
  const all = read.map(({ event, venues, stands }) => eventOf(event, venues, brief?.date ?? "", about, stands === null ? [] : clashesOf(stands, read.flatMap((one) => (one.stands === null || one.stands === stands ? [] : [one.stands]))), around));
  let left = CLASHES_TOLD;
  const more = all.reduce((sum, { clashes }) => sum + clashes.length, 0) - CLASHES_TOLD;
  const events = all.map((event): DiaryEvent => {
    const told = event.clashes.slice(0, left), isLast = left > 0 && told.length === left;
    left -= told.length;
    const named = (sentence: string): string => (all.length === 1 ? sentence : `${event.name}: ${sentence}`);
    return { ...event, over: event.over === null ? null : named(event.over), clashes: [...told.map(named), ...(isLast && more > 0 ? [`${more.toLocaleString("en-GB")} more of the plan’s times or rooms ${more === 1 ? "does" : "do"} not agree with the diary.`] : [])] };
  });
  return { events, further: known.further === 0 ? null : `${known.further.toLocaleString("en-GB")} more ${known.further === 1 ? "event" : "events"} in the diary ${known.further === 1 ? "has" : "have"} this plan.`, short: shortOf(known, counts) };
}
