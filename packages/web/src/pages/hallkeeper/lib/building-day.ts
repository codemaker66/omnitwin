import type { CalendarPhaseEntry, SupplierArrival } from "@omnitwin/types";
import { wallInputToMs } from "../../diary/lib/board-time.js";
import type { DayBoardLane, DayBoardSlot } from "./day-board-state.js";

// ---------------------------------------------------------------------------
// The building's day (pure, T-693): when it must be open and when it can be
// locked up, and who was marked in and not out.
//
// Everything that needs the building is a span: each function's own hours to
// its clear-down, each of its phases on the Diary (a provisional one says
// so), and each supplier from their arrival to their leaving time. A setup
// phase is its own span, so a setup the evening before leaves the building
// empty overnight until the doors, rather than holding it all night. The
// day's read carries every phase that falls on the day, whichever day its
// booking is: a phase whose booking is not on this board (tomorrow's setup
// tonight, a breakdown after an exhibition that has ended) counts too, under
// its event's name, when its event is booked on the Diary, and provisional
// when it is only held. Spans that touch are one stretch of use. The board's
// own day runs from its boundary hour to the next; a stretch is that day's when
// it starts in it, so a night's late lock-up stays with the day it began and
// never becomes the next morning's. "Open by" is the first stretch the day
// begins; "Lock up after" is the last one's end, when that comes by the
// small hours after the day. A stretch already running as the day begins (a
// setup through the night) holds the building from before, and one that
// runs on past the night holds it after: each is named instead of a time.
// A booking running for days (an exhibition) has no daily hours on the
// Diary. Its first setup counts, and so does its last clear-down, which runs
// from its end as an ordinary booking's tail does and belongs to the night
// that end falls in (an end in the small hours is the night before's), and
// each phase of its own on the day, which opens the building as any phase does.
// Its setup ends the day only when its doors come after that night (a setup
// the night before that ends in the small hours); one the same day never
// does, since the booking runs on after it. Until the night the booking
// ends, no phase of its own ends the day either: the latest says only that
// the building is not locked up before it ends, and only when nothing else
// on the day keeps it later. On the night it ends its phases hold the
// lock-up as any other does. A phase of its event in another room counts
// as its own do. It is named on each day it runs, with what of its hours
// the Diary lacks that day: no phase of its own says when it opens or
// closes, so on its first day its closing hour is missing, on its last its
// opening hour, and in between both (startsToday, endsToday). A house block
// is a room taken out of use, not a reason to open the building, so it sets
// nothing.
// ---------------------------------------------------------------------------

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** The night after a board's day ends by this hour, or by its boundary when later. */
const NIGHT_ENDS_HOUR = 6;

export interface BuildingMoment {
  readonly atMs: number;
  /** Why then, in the floor's words: "Merchants' Breakfast Briefing sets up". */
  readonly why: string;
}

/** A booking holding the building across the edge of the day, or running for days. */
export interface BuildingHold {
  readonly title: string;
  readonly fromMs: number;
  readonly toMs: number;
  /** It sets up through the night (rather than running through it). */
  readonly setsUp: boolean;
  /** It runs for days: the Diary holds no daily hours for it. */
  readonly days: boolean;
  /** A provisional booking: the board says so wherever it names it. */
  readonly provisional: boolean;
}

/** A booking running for days, and where this day falls in it. */
export interface LongHold extends BuildingHold {
  readonly startsToday: boolean;
  /** Its own end (not its clear-down's) falls by the end of tonight, as its phases' "after" does. */
  readonly endsToday: boolean;
}

export interface BuildingDay {
  readonly openBy: BuildingMoment | null;
  readonly lockUpAfter: BuildingMoment | null;
  /**
   * Said instead of a lock-up time: a booking running on past tonight holds
   * the building until a phase of its own ends then, and the Diary holds
   * none of its hours after that, so the building is only known not to lock
   * up before it. Only when it is later than any lock-up time the day's
   * other needs give; then lockUpAfter is null.
   */
  readonly lockUpNotBefore: BuildingMoment | null;
  /** In use since before the day began; then there is no "open by". */
  readonly heldFrom: BuildingHold | null;
  /** Still in use after the night; then there is no "lock up after". */
  readonly heldUntil: BuildingHold | null;
  /**
   * Last night's lock-up, said on this board until the night is out: what ran
   * across the day's start and ends before the night hour. The board before
   * could not read it whole when part of it starts after its boundary (a
   * get-in after midnight on a board that turns at midnight).
   */
  readonly lastNightLockUpAfter: (BuildingMoment & { readonly untilMs: number }) | null;
  /** Last night's lock-up known only as "not before", as lockUpNotBefore is tonight's; then lastNightLockUpAfter is null. */
  readonly lastNightLockUpNotBefore: (BuildingMoment & { readonly untilMs: number }) | null;
  /** Bookings running for days that run on this day. */
  readonly longHolds: readonly LongHold[];
  /** Suppliers marked in and not out, earliest in first. */
  readonly stillIn: readonly SupplierArrival[];
}

interface Need {
  readonly fromMs: number;
  readonly toMs: number;
  /** Why the building opens for it, and why it can lock up after it; null where it does neither. */
  readonly opens: string | null;
  readonly closes: string | null;
  /** For a phase of a booking running for days, that booking's doors and its own end, which lockUpOf reads; null for anything else. */
  readonly long: { readonly doorsAtMs: number; readonly endsAtMs: number } | null;
  /**
   * It starts at a booking's end (a long booking's last clear-down), so it
   * belongs to the night that end falls in: starting in the small hours, it is
   * the night before's, as the end is.
   */
  readonly atEnd: boolean;
  readonly hold: BuildingHold;
}

function holdOf(slot: DayBoardSlot): BuildingHold {
  return {
    title: slot.title,
    fromMs: slot.setupStartsAtMs,
    toMs: Math.max(slot.endsAtMs, slot.segments.clearDownEndsAtMs),
    setsUp: slot.setupStartsAtMs < slot.startsAtMs,
    days: slot.endsAtMs - slot.startsAtMs >= DAY_MS,
    provisional: slot.kind === "hold",
  };
}

/** A phase's name as the middle of a sentence: "Setup" reads "setup", "AV check" stays. */
function phaseWords(name: string): string {
  const second = name.charAt(1);
  return second !== "" && second === second.toLowerCase() && second !== second.toUpperCase()
    ? `${name.charAt(0).toLowerCase()}${name.slice(1)}`
    : name;
}

/**
 * A phase on the Diary, as a span of its own. Before its booking's doors it
 * is the booking's setup; otherwise it is named for what it is.
 */
function phaseNeed(phase: CalendarPhaseEntry, title: string, provisional: boolean, doorsAtMs: number | null): Need {
  const fromMs = Date.parse(phase.startsAt);
  const toMs = Date.parse(phase.endsAt);
  const suffix = provisional ? " (provisional)" : "";
  if (doorsAtMs !== null && fromMs < doorsAtMs) {
    return {
      fromMs, toMs, opens: `${title} sets up${suffix}`, closes: `${title} setup ends${suffix}`, long: null, atEnd: false,
      hold: { title, fromMs, toMs, setsUp: true, days: false, provisional },
    };
  }
  const what = `${title} ${phaseWords(phase.name)}`;
  return {
    fromMs, toMs, opens: `${what} begins${suffix}`, closes: `${what} ends${suffix}`, long: null, atEnd: false,
    hold: { title: what, fromMs, toMs, setsUp: false, days: false, provisional },
  };
}

/**
 * A phase of a booking running for days. It opens the building as any phase
 * does: the Diary holds the building from then at least, whatever the
 * booking's own hours. Whether it closes it is for lockUpOf, night by night.
 */
function inLongBooking(need: Need, slot: DayBoardSlot): Need {
  return { ...need, long: { doorsAtMs: slot.startsAtMs, endsAtMs: slot.endsAtMs } };
}

/**
 * A function's spans: its own hours to its clear-down, and each of its phases.
 * A booking running for days gives what is known of it: its first setup, as
 * an instant; its last clear-down, from its end; and each of its phases on
 * the day (inLongBooking).
 */
function slotNeeds(slot: DayBoardSlot): readonly Need[] {
  if (slot.kind === "internal_block" || slot.kind === "prospect") return [];
  const provisional = slot.kind === "hold";
  const suffix = provisional ? " (provisional)" : "";
  const hold = holdOf(slot);
  if (hold.days) {
    const opens = `${slot.title} ${hold.setsUp ? "sets up" : "begins"}${suffix}`;
    const closes = `${slot.title} ${hold.toMs > slot.endsAtMs ? "clears" : "ends"}${suffix}`;
    return [
      { fromMs: hold.fromMs, toMs: hold.fromMs, opens, closes: null, long: null, atEnd: false, hold },
      // Its last clear-down runs from its end, as an ordinary booking's tail does.
      { fromMs: slot.endsAtMs, toMs: hold.toMs, opens: null, closes, long: null, atEnd: true, hold: { ...hold, fromMs: slot.endsAtMs, setsUp: false } },
      ...slot.phases.map((phase) => inLongBooking(phaseNeed(phase, slot.title, provisional, slot.startsAtMs), slot)),
    ];
  }
  const own: Need = {
    fromMs: slot.startsAtMs,
    toMs: hold.toMs,
    opens: `${slot.title} begins${suffix}`,
    closes: `${slot.title} ${hold.toMs > slot.endsAtMs ? "clears" : "ends"}${suffix}`,
    long: null,
    atEnd: false,
    hold: { ...hold, fromMs: slot.startsAtMs, setsUp: false },
  };
  return [own, ...slot.phases.map((phase) => phaseNeed(phase, slot.title, provisional, slot.startsAtMs))];
}

/**
 * The day's phases that no booking on this board holds: a setup tonight for
 * tomorrow's booking, a breakdown after one that has ended, a phase in a room
 * its event has no booking in. Under the booking's title when its event is on
 * the board in another room; otherwise under the event's own name. Only an
 * event booked on the Diary needs the building: one with neither a confirmed
 * booking nor a provisional option live (interest only, or nothing booked) is
 * the sales pipeline's, so its phases set nothing, and one only held is
 * provisional. A phase from an older server, which does not say, counts as
 * before: provisional when its event's booking on the board is. A phase of an
 * event with a booking on the board that runs for days counts as that
 * booking's own do, and under its title, whichever room comes first.
 */
function loosePhaseNeeds(slots: readonly DayBoardSlot[], phases: readonly CalendarPhaseEntry[]): readonly Need[] {
  const held = new Set(slots.flatMap((slot) => slot.phases.map((phase) => phase.id)));
  // Each event's booking: one running for days (the latest-ending) over any
  // other, else the last read, as before.
  const byEvent = new Map<string, DayBoardSlot>();
  for (const slot of slots) {
    if (slot.eventId === null) continue;
    const kept = byEvent.get(slot.eventId);
    if (kept === undefined || !holdOf(kept).days || (holdOf(slot).days && slot.endsAtMs >= kept.endsAtMs)) byEvent.set(slot.eventId, slot);
  }
  const seen = new Set<string>();
  return phases.flatMap((phase) => {
    if (held.has(phase.id) || seen.has(phase.id)) return [];
    seen.add(phase.id);
    if (phase.eventBooking === null) return [];
    const slot = byEvent.get(phase.eventId);
    const provisional = phase.eventBooking === undefined ? slot?.kind === "hold" : phase.eventBooking === "hold";
    const need = phaseNeed(phase, slot?.title ?? phase.eventName, provisional, null);
    return [slot !== undefined && holdOf(slot).days ? inLongBooking(need, slot) : need];
  });
}

function arrivalNeed(arrival: SupplierArrival): Need {
  const fromMs = Date.parse(arrival.arrivesAt);
  const opens = `${arrival.supplierName} due`;
  // With no leaving time, nobody knows when they go: the building is open for
  // them, and not locked up before they are due, which the line says.
  if (arrival.leavesBy === null) {
    return { fromMs, toMs: fromMs, opens, closes: `${arrival.supplierName} due, no leaving time given`, long: null, atEnd: false, hold: { title: arrival.supplierName, fromMs, toMs: fromMs, setsUp: false, days: false, provisional: false } };
  }
  const toMs = Date.parse(arrival.leavesBy);
  return { fromMs, toMs, opens, closes: `${arrival.supplierName} out`, long: null, atEnd: false, hold: { title: arrival.supplierName, fromMs, toMs, setsUp: false, days: false, provisional: false } };
}

interface Stretch {
  readonly fromMs: number;
  readonly toMs: number;
  /** The instant that says which board day it is: its start, or the night before's for one that starts at a booking's end. */
  readonly dayMs: number;
  readonly needs: readonly Need[];
}

/** Spans that overlap or touch, as stretches of use, earliest first, each placed by its earliest need's day. */
function stretchesOf(needs: readonly Need[], dayOf: (need: Need) => number): Stretch[] {
  const stretches: Stretch[] = [];
  for (const need of [...needs].sort((a, b) => a.fromMs - b.fromMs || a.toMs - b.toMs)) {
    const last = stretches[stretches.length - 1];
    if (last !== undefined && need.fromMs <= last.toMs) {
      stretches[stretches.length - 1] = { fromMs: last.fromMs, toMs: Math.max(last.toMs, need.toMs), dayMs: Math.min(last.dayMs, dayOf(need)), needs: [...last.needs, need] };
    } else {
      stretches.push({ fromMs: need.fromMs, toMs: need.toMs, dayMs: dayOf(need), needs: [need] });
    }
  }
  return stretches;
}

/** The first need that opens the building. */
function earliest(needs: readonly Need[]): (Need & { readonly opens: string }) | undefined {
  let first: (Need & { readonly opens: string }) | undefined;
  for (const need of needs) {
    const opens = need.opens;
    if (opens !== null && (first === undefined || need.fromMs < first.fromMs)) first = { ...need, opens };
  }
  return first;
}

type Closing = Need & { readonly closes: string };

/** The last need that closes it. */
function latest(needs: readonly Need[]): Closing | undefined {
  let last: Closing | undefined;
  for (const need of needs) {
    const closes = need.closes;
    if (closes !== null && (last === undefined || need.toMs > last.toMs)) last = { ...need, closes };
  }
  return last;
}

/**
 * How a need closes the building on the night ending at `nightEndsMs`: as
 * it says; only as a time the building is not locked up before; or not at
 * all. A phase of a booking running for days: its setup before the doors
 * closes it only on a night the doors come after, since by the doors the
 * booking is under way at hours the Diary does not hold; any other phase
 * only on the night the booking itself ends, and before that only bounds it.
 */
function closing(need: Need, nightEndsMs: number): "after" | "notBefore" | "none" {
  if (need.long === null) return "after";
  if (need.fromMs < need.long.doorsAtMs) return need.long.doorsAtMs > nightEndsMs ? "after" : "none";
  return need.long.endsAtMs > nightEndsMs ? "notBefore" : "after";
}

/**
 * When needs whose night ends at `nightEndsMs` let the building lock up:
 * after the last that closes it; or, when a phase of a booking running on
 * past that night ends later, only not before that phase ends.
 */
function lockUpOf(needs: readonly Need[], nightEndsMs: number): { readonly after: Closing | undefined; readonly notBefore: Closing | undefined } {
  const after = latest(needs.filter((need) => closing(need, nightEndsMs) === "after"));
  const notBefore = latest(needs.filter((need) => closing(need, nightEndsMs) === "notBefore"));
  return notBefore !== undefined && (after === undefined || notBefore.toMs > after.toMs)
    ? { after: undefined, notBefore }
    : { after, notBefore: undefined };
}

function momentOf(need: Closing): BuildingMoment {
  return { atMs: need.toMs, why: need.closes };
}

/** The need that keeps a stretch going longest, whether or not it closes the building. */
function longest(needs: readonly Need[]): Need | undefined {
  return needs.reduce<Need | undefined>((last, need) => (last === undefined || need.toMs > last.toMs ? need : last), undefined);
}

/** "YYYY-MM-DD" moved by whole calendar days. */
function nextDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days)).toISOString().slice(0, 10);
}

export function buildingDay(
  lanes: readonly DayBoardLane[],
  arrivals: readonly SupplierArrival[],
  day: {
    /** The board's day, YYYY-MM-DD on the venue's clock. */
    readonly date: string;
    readonly dayBoundaryHour: number;
    readonly timeZone: string;
  },
  /** Every phase the day's read holds, whichever day its booking is. */
  phases: readonly CalendarPhaseEntry[] = [],
): BuildingDay {
  const at = (date: string, hour: number): number => wallInputToMs(`${date}T${String(hour).padStart(2, "0")}:00`, day.timeZone) ?? Number.NaN;
  const nightHour = Math.max(day.dayBoundaryHour, NIGHT_ENDS_HOUR);
  const startMs = at(day.date, day.dayBoundaryHour);
  const endMs = at(nextDate(day.date, 1), day.dayBoundaryHour);
  // Last night's lock-up ends by this; tonight's by the next.
  const lastNightEndsMs = at(day.date, nightHour);
  const tonightEndsMs = at(nextDate(day.date, 1), nightHour);

  // A booking's end in the small hours is the night before's: the board day that night began.
  const nightOf = (ms: number): number => (ms >= startMs && ms < lastNightEndsMs ? startMs - 1 : ms >= endMs && ms < tonightEndsMs ? endMs - 1 : ms);
  const slots = lanes.flatMap((lane) => lane.slots);
  const needs = [...slots.flatMap(slotNeeds), ...loosePhaseNeeds(slots, phases), ...arrivals.map(arrivalNeed)];
  const stretches = stretchesOf(needs, (need) => (need.atEnd ? nightOf(need.fromMs) : need.fromMs));
  // A stretch running as the day begins, past last night's lock-up, holds the building from before.
  const carried = stretches.find((stretch) => stretch.dayMs < startMs && stretch.toMs > lastNightEndsMs);
  const own = stretches.filter((stretch) => stretch.dayMs >= startMs && stretch.dayMs < endMs);
  // One running as the day begins that ends before the night is out: last night's lock-up.
  const ranAcross = stretches.find((stretch) => stretch.dayMs < startMs && stretch.toMs > startMs && stretch.toMs <= lastNightEndsMs);
  const lastNight = lockUpOf(ranAcross?.needs ?? [], lastNightEndsMs);
  const opener = carried === undefined ? earliest(own.flatMap((stretch) => stretch.needs)) : undefined;
  const mine = [...(carried === undefined ? [] : [carried]), ...own];
  const last = mine.reduce<Stretch | undefined>((end, stretch) => (end === undefined || stretch.toMs > end.toMs ? stretch : end), undefined);
  const runsOn = last !== undefined && last.toMs > tonightEndsMs;
  const lockUp = lockUpOf(mine.flatMap((stretch) => stretch.needs), tonightEndsMs);
  const heldFrom = carried === undefined ? undefined : earliest(carried.needs) ?? carried.needs[0];
  // What holds it after the night: whatever is under way as the night ends.
  const heldUntil = runsOn
    ? longest(last.needs.filter((need) => need.fromMs <= tonightEndsMs && need.toMs > tonightEndsMs)) ?? longest(last.needs)
    : undefined;
  // Bookings running for days that run during this board day: begun by its
  // end, and ending after last night. Each ends on the night its own end falls
  // in, as closing() reads it; its clear-down after that is a span of its own.
  const longHolds = slots
    .filter((slot) => slot.kind !== "internal_block" && slot.kind !== "prospect")
    .map((slot) => ({ hold: holdOf(slot), endsAtMs: slot.endsAtMs }))
    .filter(({ hold, endsAtMs }) => hold.days && hold.fromMs < endMs && endsAtMs > lastNightEndsMs)
    .map(({ hold, endsAtMs }) => ({ ...hold, startsToday: hold.fromMs >= startMs, endsToday: endsAtMs <= tonightEndsMs }));

  return {
    openBy: opener === undefined ? null : { atMs: opener.fromMs, why: opener.opens },
    lockUpAfter: lockUp.after === undefined || runsOn ? null : momentOf(lockUp.after),
    lockUpNotBefore: lockUp.notBefore === undefined || runsOn ? null : momentOf(lockUp.notBefore),
    heldFrom: heldFrom?.hold ?? null,
    heldUntil: heldUntil?.hold ?? null,
    lastNightLockUpAfter: lastNight.after === undefined ? null : { ...momentOf(lastNight.after), untilMs: lastNightEndsMs },
    lastNightLockUpNotBefore: lastNight.notBefore === undefined ? null : { ...momentOf(lastNight.notBefore), untilMs: lastNightEndsMs },
    longHolds,
    stillIn: arrivals
      .filter((arrival) => arrival.arrivedAt !== null && arrival.leftAt === null)
      .sort((a, b) => Date.parse(a.arrivedAt ?? a.arrivesAt) - Date.parse(b.arrivedAt ?? b.arrivesAt)),
  };
}
