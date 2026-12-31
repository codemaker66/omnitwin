import type { BrowserContext, Request, Route } from "@playwright/test";
import {
  CalendarResponseSchema, CloseNightSchema, NIGHTS_PAGE, NightSchema, NightsSchema, OPERATING_SETTINGS_DEFAULTS, RecordObservationSchema,
  RemoveNightItemSchema, ReopenNightSchema, ReviewNightSchema, SetLastGuestSchema, SlotObservationSchema, SupplierArrivalSchema, WriteNightItemSchema,
  nightItemIsChargeable, nightStanding, nightWindow,
  type BuildingCheckMark, type Night, type NightItem, type NightSummary, type SlotObservation, type SupplierArrival, type WriteNightItemData,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// The hall in memory, for the browser stories of closing the night (T-1087):
// its bookings, its lock-up, its suppliers, its nights and the photographs'
// own store, which is another machine than the venue's.
//
// It keeps the promises of docs/engineering/night-close.md that a page counts
// on: a press sent twice is one press, a change names what it was made from,
// the author of a write is whoever its token says, and each answer is the
// night as it then stands. Every body is read by the same schema as the real
// API's. That the real one keeps those promises is its own suites' proof;
// what is proved here is what the page sends, and what it says.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
/** Where the photographs go and are read from. */
const STORE = "https://photographs.hall.test";

export const uuid = (n: number): string => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const HALL = uuid(1);

export interface HousePerson {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}
/** Elaine and Jamie work the floor, Fiona is of the office. */
export const ELAINE: HousePerson = { id: uuid(901), name: "Elaine Kerr", role: "hallkeeper" };
export const JAMIE: HousePerson = { id: uuid(902), name: "Jamie Orr", role: "hallkeeper" };
export const FIONA: HousePerson = { id: uuid(903), name: "Fiona Shaw", role: "staff" };
const PEOPLE: readonly HousePerson[] = [ELAINE, JAMIE, FIONA];
const ofTheOffice = (person: HousePerson): boolean => ["staff", "manager", "admin"].includes(person.role);

export const ROOMS = [
  { id: uuid(11), name: "Grand Hall" }, { id: uuid(12), name: "Saloon" }, { id: uuid(13), name: "Reception Room" }, { id: uuid(14), name: "Robert Adam Room" },
] as const;
export const [GRAND_HALL, SALOON] = ROOMS;

/** A moment by the hall's clock, in the winter half of the year. */
export const at = (day: string, hhmm: string): string => `${day}T${hhmm}:00.000Z`;

/** A use of a room, on the night of `day`. */
export interface HouseBooking {
  readonly id: string;
  readonly day: string;
  readonly room: { readonly id: string; readonly name: string };
  readonly title: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly guests: number;
}

/** A thing as somebody of the venue writes it straight on a night, without this page. */
export interface HouseThing {
  readonly id: string;
  readonly kind: NightItem["kind"];
  readonly words: string;
  readonly quantity?: number;
  readonly booking?: HouseBooking;
  readonly room?: { readonly id: string };
  readonly photographs?: number;
}

/** One write that got there, and whose token it came with. */
export interface Sent {
  readonly by: string;
  readonly what: "thing" | "taken away" | "last guest" | "close" | "reopen" | "review" | "photograph" | "fact" | "tick" | "supplier";
  readonly body: unknown;
}

interface KeptNight {
  readonly items: Map<string, NightItem & { readonly removedBy: string | null }>;
  readonly closes: { readonly id: string; readonly key: string; readonly closedAt: string; readonly by: HousePerson; undoneAt: string | null }[];
  lastGuest: Night["lastGuest"];
  review: { readonly at: string; readonly byName: string; readonly note: string | null } | null;
  decisionTakenOff: boolean;
}

interface Answer { readonly status: number; readonly body: unknown }
const ok = (data: unknown, status = 200): Answer => ({ status, body: { data } });
const no = (status: number, code: string, error: string): Answer => ({ status, body: { error, code } });
const badly = (): Answer => no(400, "VALIDATION_ERROR", "That could not be read.");

/** A picture that can only be a stand-in for a photograph: plain shapes, and its number. */
function drawn(number: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
    <rect width="1200" height="900" fill="#5b5146"/><rect y="640" width="1200" height="260" fill="#3a332b"/>
    <path d="M470 250h260v300H470z" fill="none" stroke="#d8b978" stroke-width="26"/><path d="M455 550h290v40H455z" fill="#7a2f35"/>
    <path d="M480 590v190M720 590v90l46 96" fill="none" stroke="#d8b978" stroke-width="24"/>
    <text x="60" y="110" fill="#f3ead8" font-family="sans-serif" font-size="44">Stand-in ${String(number)}, not a photograph</text></svg>`;
}

export class NightHouse {
  /** While true, nothing gets to the venue or to the photographs' store, as with no connection. */
  cut = false;
  /** The next write of this kind is taken, and its answer never comes back. */
  losesAnswerTo: Sent["what"] | null = null;
  /** While true, the venue answers a read of a night with its own failure. */
  nightsFail = false;
  /** The venue's own time. */
  now: string;
  /** The hour its day runs to; null for a venue whose settings cannot be read. */
  dayBoundaryHour: number | null = 4;

  readonly bookings: HouseBooking[] = [];
  readonly suppliers: SupplierArrival[] = [];
  readonly facts: SlotObservation[] = [];
  readonly lockup: { readonly id: string; readonly label: string }[] = [];
  /** Every write that got there, in order. */
  readonly sent: Sent[] = [];
  /** What the venue would not take, by its code: a story in which nothing is refused says so. */
  readonly refused: string[] = [];
  /** Each photograph that was given a place, whoever asked for it, and whether it got there. */
  readonly photographs: { readonly id: string; readonly by: string; readonly bytes: number; readonly type: string; stored: boolean }[] = [];

  private readonly ticks = new Map<string, BuildingCheckMark>();
  private readonly nights = new Map<string, KeptNight>();
  private made = 5000;

  constructor(now: string) { this.now = now; }

  private newId(): string {
    this.made += 1;
    return uuid(this.made);
  }

  private of(day: string): KeptNight {
    const known: KeptNight = this.nights.get(day) ?? { items: new Map(), closes: [], lastGuest: null, review: null, decisionTakenOff: false };
    this.nights.set(day, known);
    return known;
  }

  private standing(night: KeptNight): readonly NightItem[] {
    const close = this.liveClose(night);
    return [...night.items.values()].filter((item) => item.removedBy === null)
      .map(({ removedBy: _removedBy, ...item }) => ({ ...item, afterClose: close !== null && item.writtenAt > close.closedAt }));
  }

  private liveClose(night: KeptNight): KeptNight["closes"][number] | null {
    return night.closes.find((close) => close.undoneAt === null) ?? null;
  }

  private standsAs(night: KeptNight): Night["standing"] {
    return nightStanding({
      closed: this.liveClose(night) !== null, reviewedAt: night.review?.at ?? null,
      undecided: this.standing(night).filter((item) => !item.decided).length + (night.decisionTakenOff ? 1 : 0),
    });
  }

  private seen(bookingId: string, kind: SlotObservation["kind"]): string | null {
    return this.facts.filter((fact) => fact.bookingId === bookingId && fact.kind === kind).map((fact) => fact.observedAt).sort().at(-1) ?? null;
  }

  /** The night as `reader` is answered it. */
  night(day: string, reader: HousePerson = FIONA): Night {
    const night = this.of(day);
    const close = this.liveClose(night);
    const figuresShown = ofTheOffice(reader);
    // In the venue's own order: as their rooms were first used.
    const bookings = this.bookings.filter((booking) => booking.day === day)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.room.name.localeCompare(b.room.name));
    return NightSchema.parse({
      day, standing: this.standsAs(night), figuresShown, currency: "GBP",
      rooms: bookings.map((booking) => ({
        bookingId: booking.id, spaceId: booking.room.id, spaceName: booking.room.name, title: booking.title, startsAt: booking.startsAt, endsAt: booking.endsAt,
        doneAt: this.seen(booking.id, "done"), cleanedAt: this.seen(booking.id, "cleaned"), eventEndedAt: null,
      })),
      lockup: { ticked: this.lockup.filter((check) => this.ticks.has(`${check.id} ${day}`)).length, of: this.lockup.length },
      suppliersStillIn: this.suppliers.filter((one) => one.arrivedAt !== null && one.leftAt === null && bookings.some((booking) => booking.id === one.bookingId)).length,
      lastGuest: night.lastGuest,
      items: this.standing(night).map((item) => (figuresShown ? item : { ...item, chargeMinor: null, chargeNote: null })),
      close: close === null ? null : { id: close.id, closedAt: close.closedAt, closedByUserId: close.by.id, closedByName: close.by.name },
      review: night.review === null ? null : { ...night.review, note: figuresShown ? night.review.note : null, decisionTakenOff: night.decisionTakenOff },
    });
  }

  private summary(day: string): NightSummary {
    const night = this.of(day);
    const close = this.liveClose(night);
    const items = this.standing(night);
    const standing = this.standsAs(night);
    const count = (kind: NightItem["kind"]): number => items.filter((item) => item.kind === kind).length;
    return {
      day, standing, closedAt: close?.closedAt ?? null, closedByName: close?.by.name ?? null, reviewedByName: standing === "reviewed" ? night.review?.byName ?? null : null,
      used: count("used"), damage: count("damage"), building: count("building"), chargeMinor: items.reduce((sum, item) => sum + (item.chargeMinor ?? 0), 0),
    };
  }

  private list(before: string | null): Answer {
    const days = [...this.nights].filter(([, night]) => this.liveClose(night) !== null || night.lastGuest !== null || this.standing(night).length > 0)
      .map(([day]) => day).sort().reverse();
    const from = days.filter((day) => before === null || day < before);
    return ok(NightsSchema.parse({
      nights: from.slice(0, NIGHTS_PAGE).map((day) => this.summary(day)), more: from.length > NIGHTS_PAGE,
      toLookThrough: days.filter((day) => this.summary(day).standing === "closed").length,
    }));
  }

  // -------------------------------------------------------------------------
  // The writes, each answered with the night as it then stands
  // -------------------------------------------------------------------------

  private put(by: HousePerson, day: string, id: string, body: WriteNightItemData): Answer {
    const night = this.of(day);
    const known = night.items.get(id);
    if (known !== undefined) {
      if (known.removedBy !== null) return no(409, "NIGHT_ITEM_REMOVED", `${known.removedBy} took this away since you opened it. Write it as a new one if it should stay.`);
      const same = known.kind === body.kind && known.words === body.words && known.quantity === body.quantity && known.bookingId === body.bookingId
        && known.spaceId === body.spaceId && known.photos.map((photo) => photo.id).join() === body.photoIds.join();
      if (same) return ok(this.night(day, by));
      if (!ofTheOffice(by) && known.writtenByUserId !== by.id) return no(403, "NIGHT_ITEM_NOT_YOURS", `${known.writtenByName} wrote this. Only they, or the office, can change it.`);
      if (!ofTheOffice(by) && known.decided) return no(409, "NIGHT_ITEM_DECIDED", "The office has looked at this one, so only the office can change it now.");
      if (known.revision !== body.revision) return no(409, "NIGHT_ITEM_CHANGED", "This has changed since you opened it.");
      if (known.decided) night.decisionTakenOff = true;
    } else if (body.revision !== null) return no(404, "NIGHT_ITEM_NOT_FOUND", "That is not on this night.");
    if (body.photoIds.some((photo) => !this.photographs.some((one) => one.id === photo && one.stored))) {
      return no(409, "NIGHT_PHOTO_GONE", "One of the photographs is no longer there to keep with this. Add it again.");
    }
    night.items.set(id, {
      id, kind: body.kind, words: body.words, quantity: body.quantity, bookingId: body.bookingId, spaceId: body.spaceId,
      photos: body.photoIds.map((photo) => ({ id: photo, readUrl: `${STORE}/${photo}` })), photosGone: false,
      writtenAt: known?.writtenAt ?? (body.writtenAt > this.now ? this.now : body.writtenAt),
      writtenByUserId: known?.writtenByUserId ?? by.id, writtenByName: known?.writtenByName ?? by.name, revision: (known?.revision ?? 0) + 1,
      afterClose: false, decided: false, chargeMinor: null, chargeNote: null, removedBy: null,
    });
    return ok(this.night(day, by));
  }

  private takeAway(by: HousePerson, day: string, id: string, revision: number): Answer {
    const night = this.of(day);
    const known = night.items.get(id);
    if (known === undefined) return no(404, "NIGHT_ITEM_NOT_FOUND", "That is not on this night.");
    if (known.removedBy !== null) return ok(this.night(day, by));
    if (!ofTheOffice(by) && known.writtenByUserId !== by.id) return no(403, "NIGHT_ITEM_NOT_YOURS", `${known.writtenByName} wrote this. Only they, or the office, can change it.`);
    if (known.revision !== revision) return no(409, "NIGHT_ITEM_CHANGED", "This has changed since you opened it.");
    if (known.decided) night.decisionTakenOff = true;
    night.items.set(id, { ...known, removedBy: by.name });
    return ok(this.night(day, by));
  }

  private guestLeft(by: HousePerson, day: string, leftAt: string | null, was: string | null): Answer {
    const night = this.of(day);
    const stands = night.lastGuest?.leftAt ?? null;
    if (stands === leftAt) return ok(this.night(day, by));
    if (stands !== was) return no(409, "NIGHT_CHANGED", `${night.lastGuest?.saidByName ?? "Someone"} has changed when the last guest left since you opened this.`);
    night.lastGuest = leftAt === null ? null : { leftAt, saidByName: by.name };
    return ok(this.night(day, by));
  }

  private close(by: HousePerson, day: string, key: string, closedAt: string): Answer {
    const night = this.of(day);
    if (night.closes.some((close) => close.key === key) || this.liveClose(night) !== null) return ok(this.night(day, by));
    if (night.closes.some((close) => (close.undoneAt ?? "") > closedAt)) {
      return no(409, "NIGHT_REOPENED_SINCE", "Someone opened this night again after you closed it. Look through it and close it again.");
    }
    night.closes.push({ id: this.newId(), key, closedAt, by, undoneAt: null });
    return ok(this.night(day, by));
  }

  private reopen(by: HousePerson, day: string, closeId: string, reopenedAt: string): Answer {
    const night = this.of(day);
    const close = night.closes.find((one) => one.id === closeId);
    if (close === undefined) return no(404, "NIGHT_CLOSE_NOT_FOUND", "That close is not on this night.");
    if (close.undoneAt !== null) return ok(this.night(day, by));
    if (!ofTheOffice(by) && close.by.id !== by.id) return no(403, "NIGHT_CLOSE_NOT_YOURS", `${close.by.name} closed this night. Only they, or the office, can open it again.`);
    if (night.review !== null) return no(409, "NIGHT_REVIEWED", "The office has looked through this night, so it stays closed.");
    close.undoneAt = reopenedAt > close.closedAt ? reopenedAt : close.closedAt;
    return ok(this.night(day, by));
  }

  private lookThrough(by: HousePerson, day: string, said: unknown): Answer {
    const read = ReviewNightSchema.safeParse(said);
    if (!read.success) return badly();
    const body = read.data;
    const night = this.of(day);
    const close = this.liveClose(night);
    if (close === null) return no(409, "NIGHT_NOT_CLOSED", "This night is open again. It can be looked through once it is closed.");
    const items = this.standing(night);
    const asked = new Map(body.items.map((item) => [item.id, item]));
    if (close.id !== body.closeId || items.length !== asked.size || items.some((item) => asked.get(item.id)?.revision !== item.revision)) {
      return no(409, "NIGHT_CHANGED", "Something on this night has changed since you opened it. Look at it again before you decide.");
    }
    if (items.some((item) => !nightItemIsChargeable(item.kind) && (asked.get(item.id)?.chargeMinor ?? null) !== null)) {
      return no(400, "NIGHT_ITEM_NOT_CHARGEABLE", "A note about the building is not something to charge for.");
    }
    const unchanged = night.review !== null && !night.decisionTakenOff && night.review.note === body.note && items.every((item) => {
      const decision = asked.get(item.id);
      return item.decided && item.chargeMinor === decision?.chargeMinor && item.chargeNote === decision.note;
    });
    if (unchanged) return ok(this.night(day, by));
    if ((night.review?.at ?? null) !== body.was) {
      return no(409, "NIGHT_CHANGED", `This night, last looked through by ${night.review?.byName ?? "someone"}, has changed since you opened it. Read it again before you change it.`);
    }
    for (const item of items) {
      const kept = night.items.get(item.id);
      const decision = asked.get(item.id);
      if (kept !== undefined) night.items.set(item.id, { ...kept, decided: true, chargeMinor: decision?.chargeMinor ?? null, chargeNote: decision?.note ?? null });
    }
    night.review = { at: this.now, byName: by.name, note: body.note };
    night.decisionTakenOff = false;
    return ok(this.night(day, by));
  }

  // -------------------------------------------------------------------------
  // What happens at the venue without this page: from other devices, or before
  // -------------------------------------------------------------------------

  private done(answer: Answer): void {
    if (answer.status >= 400) throw new Error(`The hall in memory would not take that: ${JSON.stringify(answer.body)}`);
  }

  private meanwhile(moment: string, happens: () => void): void {
    const now = this.now;
    this.now = moment;
    happens();
    this.now = now;
  }

  /** `by` writes something on the night of `day`, at `moment`. */
  writes(by: HousePerson, moment: string, day: string, thing: HouseThing): void {
    this.meanwhile(moment, () => {
      const photoIds = Array.from({ length: thing.photographs ?? 0 }, () => {
        const id = this.newId();
        this.photographs.push({ id, by: by.name, bytes: 180_000, type: "image/jpeg", stored: true });
        return id;
      });
      this.done(this.put(by, day, thing.id, {
        kind: thing.kind, words: thing.words, quantity: thing.quantity ?? null, bookingId: thing.booking?.id ?? null,
        spaceId: thing.booking?.room.id ?? thing.room?.id ?? null, photoIds, writtenAt: moment, revision: null,
      }));
    });
  }

  saysLastGuestLeft(by: HousePerson, day: string, leftAt: string): void { this.done(this.guestLeft(by, day, leftAt, this.of(day).lastGuest?.leftAt ?? null)); }

  closes(by: HousePerson, moment: string, day: string): void {
    this.meanwhile(moment, () => { this.done(this.close(by, day, this.newId(), moment)); });
  }

  /** `by` looks the whole night through at `moment`, with these amounts in pence and nothing for the rest. */
  looksThrough(by: HousePerson, moment: string, day: string, charges: Readonly<Record<string, number>> = {}): void {
    this.meanwhile(moment, () => {
      const night = this.of(day);
      this.done(this.lookThrough(by, day, {
        closeId: this.liveClose(night)?.id ?? "", was: night.review?.at ?? null, note: null,
        items: this.standing(night).map((item) => ({ id: item.id, revision: item.revision, chargeMinor: charges[item.id] ?? null, note: null })),
      }));
    });
  }

  sees(by: HousePerson, moment: string, booking: HouseBooking, kind: SlotObservation["kind"]): void {
    this.meanwhile(moment, () => { this.done(this.record(by, { bookingId: booking.id, kind, observedAt: moment, idempotencyKey: this.newId() })); });
  }

  /** A supplier of `booking`, in the building since `arrivedAt`. */
  supplierIn(id: string, supplierName: string, booking: HouseBooking, arrivedAt: string): void {
    this.suppliers.push(SupplierArrivalSchema.parse({
      id, venueId: HALL, bookingId: booking.id, supplierName, category: null, arrivesAt: arrivedAt, leavesBy: null, entrance: null, contact: null, note: null,
      arrivedAt, arrivedByName: JAMIE.name, leftAt: null, leftByName: null, revision: 2, updatedAt: arrivedAt,
    }));
  }

  private record(by: HousePerson, said: unknown): Answer {
    const read = RecordObservationSchema.safeParse(said);
    const booking = this.bookings.find((one) => read.success && one.id === read.data.bookingId);
    if (!read.success || booking === undefined) return badly();
    const known = this.facts.find((fact) => fact.idempotencyKey === read.data.idempotencyKey);
    if (known !== undefined) return ok(known);
    const fact = SlotObservationSchema.parse({
      ...read.data, id: this.newId(), venueId: HALL, spaceId: booking.room.id, recordedAt: this.now, actorUserId: by.id, actorName: by.name, actorRole: by.role,
    });
    this.facts.push(fact);
    return ok(fact, 201);
  }

  // -------------------------------------------------------------------------
  // The answers over the wire
  // -------------------------------------------------------------------------

  private toANight(method: string, day: string, rest: string, by: HousePerson, body: unknown): { readonly what: Sent["what"]; readonly take: () => Answer } | null {
    const inTime = (moment: string, take: () => Answer) => (): Answer => {
      const nowMs = Date.parse(this.now);
      const window = nightWindow(day, Date.parse(moment), nowMs, { dayBoundaryHour: this.dayBoundaryHour ?? 0, timeZone: "Europe/London" }, ofTheOffice(by));
      if (window === "ahead") return no(400, "NIGHT_CLOCK_AHEAD", "This device’s clock is ahead of the venue’s.");
      if (window === "not_yet") return no(400, "NIGHT_NOT_YET", "That night has not begun yet.");
      return window === "open" ? take() : no(409, "NIGHT_OVER", "That night can no longer be written on.");
    };
    const item = /^items\/([^/]+)(\/remove)?$/u.exec(rest);
    const id = item?.[1];
    if (method === "PUT" && id !== undefined && item?.[2] === undefined) {
      const read = WriteNightItemSchema.safeParse(body);
      return { what: "thing", take: read.success ? inTime(read.data.writtenAt, () => this.put(by, day, id, read.data)) : badly };
    }
    if (method === "POST" && id !== undefined) {
      const read = RemoveNightItemSchema.safeParse(body);
      return { what: "taken away", take: read.success ? inTime(read.data.removedAt, () => this.takeAway(by, day, id, read.data.revision)) : badly };
    }
    if (method === "PUT" && rest === "last-guest") {
      const read = SetLastGuestSchema.safeParse(body);
      return { what: "last guest", take: read.success ? inTime(read.data.writtenAt, () => this.guestLeft(by, day, read.data.leftAt, read.data.was)) : badly };
    }
    if (method === "POST" && rest === "close") {
      const read = CloseNightSchema.safeParse(body);
      return { what: "close", take: read.success ? inTime(read.data.closedAt, () => this.close(by, day, read.data.key, read.data.closedAt)) : badly };
    }
    if (method === "POST" && rest === "reopen") {
      const read = ReopenNightSchema.safeParse(body);
      return { what: "reopen", take: read.success ? inTime(read.data.reopenedAt, () => this.reopen(by, day, read.data.closeId, read.data.reopenedAt)) : badly };
    }
    if (method === "POST" && rest === "review") {
      return { what: "review", take: () => (ofTheOffice(by) ? this.lookThrough(by, day, body) : no(403, "FORBIDDEN", "Only the office looks a night through.")) };
    }
    return null;
  }

  private checksOf(day: string): unknown {
    return { day, opening: [], lockup: this.lockup.map(({ id, label }) => ({ id, kind: "lockup", label, retired: false, mark: this.ticks.get(`${id} ${day}`) ?? null })) };
  }

  private calendar(url: URL): Answer {
    const range = { from: url.searchParams.get("from") ?? "", to: url.searchParams.get("to") ?? "" };
    return ok(CalendarResponseSchema.parse({
      venueId: HALL, range,
      rooms: ROOMS.map((room, sortOrder) => ({ ...room, slug: room.name.toLowerCase().replaceAll(" ", "-"), sortOrder })),
      entries: this.bookings.filter((booking) => booking.startsAt < range.to && booking.endsAt > range.from).map((booking) => ({
        entryType: "booking", id: booking.id, spaceId: booking.room.id, kind: "ink", status: "active", state: "ink", title: booking.title, eventType: "dinner",
        startsAt: booking.startsAt, endsAt: booking.endsAt, rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
        eventId: null, seriesId: null, guestCount: booking.guests,
      })),
      conflicts: {
        conflicts: [],
        checks: {
          inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
        },
      },
    }));
  }

  /** What a write is, and how it is taken; null for a read, or for what this hall does not know. */
  private writeOf(request: Request, url: URL, by: HousePerson): { readonly what: Sent["what"]; readonly take: () => Answer; readonly body: unknown } | null {
    const method = request.method();
    if (method === "GET") return null;
    const body: unknown = method === "DELETE" ? null : request.postDataJSON();
    const path = url.pathname.replace(`/venues/${HALL}/`, "");
    const night = /^nights\/([^/]+)\/(.+)$/u.exec(path);
    if (night?.[1] !== undefined && night[2] !== undefined) {
      const write = this.toANight(method, night[1], night[2], by, body);
      return write === null ? null : { ...write, body };
    }
    const check = /^building-checks\/([^/]+)\/marks$/u.exec(path)?.[1];
    if (check !== undefined) {
      const day = method === "DELETE" ? url.searchParams.get("day") ?? "" : (body as { readonly day: string }).day;
      return { what: "tick", body, take: () => {
        const known = this.lockup.find((one) => one.id === check);
        if (known === undefined) return no(404, "NOT_FOUND", "That check is not on the list.");
        if (method === "DELETE") this.ticks.delete(`${check} ${day}`);
        else if (!this.ticks.has(`${check} ${day}`)) this.ticks.set(`${check} ${day}`, { doneAt: this.now, doneByUserId: by.id, doneByName: by.name });
        return ok({ ...known, kind: "lockup", retired: false, mark: this.ticks.get(`${check} ${day}`) ?? null });
      } };
    }
    const supplier = /^supplier-arrivals\/([^/]+)\/left$/u.exec(path)?.[1];
    if (supplier !== undefined && method === "POST") {
      return { what: "supplier", body: supplier, take: () => {
        const index = this.suppliers.findIndex((one) => one.id === supplier);
        const known = this.suppliers[index];
        if (known === undefined) return no(404, "NOT_FOUND", "That supplier is not on the list.");
        const left = known.leftAt === null ? { ...known, leftAt: this.now, leftByName: by.name, revision: known.revision + 1, updatedAt: this.now } : known;
        this.suppliers[index] = left;
        return ok(left);
      } };
    }
    if (path === "observations") return { what: "fact", body, take: () => this.record(by, body) };
    return null;
  }

  private reading(url: URL, by: HousePerson): Answer {
    const path = url.pathname.replace(`/venues/${HALL}/`, "");
    const night = /^nights\/([^/]+)$/u.exec(path)?.[1];
    if (night !== undefined || path === "nights") {
      if (this.nightsFail) return no(500, "INTERNAL_ERROR", "Something went wrong at the venue.");
      if (night !== undefined) return ok(this.night(night, by));
      return ofTheOffice(by) ? this.list(url.searchParams.get("before")) : no(403, "FORBIDDEN", "Only the office reads the list of nights.");
    }
    switch (path) {
      case `/venues/${HALL}`: return ok({
        id: HALL, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
        spaces: ROOMS.map((room) => ({ ...room, venueId: HALL, slug: room.id, widthM: "10", lengthM: "20", heightM: "6", floorPlanOutline: [] })),
      });
      case "operating-settings":
        return this.dayBoundaryHour === null ? no(503, "UNAVAILABLE", "The settings could not be read.") : ok({ ...OPERATING_SETTINGS_DEFAULTS, dayBoundaryHour: this.dayBoundaryHour });
      case "building-checks": return ok(this.checksOf(url.searchParams.get("day") ?? ""));
      case "observations": return ok(this.facts);
      case "supplier-arrivals": {
        const booking = this.bookings.find((one) => one.id === url.searchParams.get("bookingId"));
        if (!url.searchParams.has("bookingId")) return ok(this.suppliers.filter((one) => one.arrivesAt >= (url.searchParams.get("from") ?? "") && one.arrivesAt < (url.searchParams.get("to") ?? "")));
        return ok({ booking: booking === undefined ? null : { startsAt: booking.startsAt, endsAt: booking.endsAt }, arrivals: this.suppliers.filter((one) => one.bookingId === booking?.id) });
      }
      case "requests": case "threads": case "/notifications": return ok([]);
      case "/notifications/unread-count": return ok({ unread: 0 });
      case "/calendar": return this.calendar(url);
      default: return no(404, "NOT_FOUND", "Not in this story.");
    }
  }

  /** The photographs' store and the way to it: a place is given first, the file goes there by itself. */
  private async photograph(route: Route, by: HousePerson, url: URL): Promise<boolean> {
    const request = route.request();
    if (url.origin === STORE) {
      const id = url.pathname.slice(1);
      const index = this.photographs.findIndex((one) => one.id === id);
      const known = this.photographs[index];
      if (known === undefined) await route.fulfill({ status: 404, body: "" });
      else if (request.method() === "PUT") {
        known.stored = true;
        // The file itself carries no sign-in, there as here: it is whoever its place was given to.
        this.sent.push({ by: known.by, what: "photograph", body: { bytes: known.bytes, type: known.type } });
        await route.fulfill({ status: 200, body: "" });
      } else await route.fulfill({ status: 200, contentType: "image/svg+xml", body: drawn(index + 1) });
      return true;
    }
    if (url.pathname !== "/uploads/presigned") return false;
    const asked = request.postDataJSON() as { readonly contentType: string; readonly contentLengthBytes: number; readonly context: string; readonly contextId: string };
    if (asked.context !== "night_close" || asked.contextId !== HALL) throw new Error("A photograph of a night goes to the hall's own private store.");
    const id = this.newId();
    this.photographs.push({ id, by: by.name, bytes: asked.contentLengthBytes, type: asked.contentType, stored: false });
    await route.fulfill({ json: { data: { uploadUrl: `${STORE}/${id}`, fileKey: `night-close/${id}`, publicUrl: null, readUrl: null, fileId: id, visibility: "private" } } });
    return true;
  }

  async answer(route: Route): Promise<void> {
    if (this.cut) return route.abort("internetdisconnected");
    const request = route.request();
    const url = new URL(request.url());
    const token = JSON.parse((request.headers()["authorization"] ?? "Bearer {}").replace(/^Bearer /u, "")) as { readonly id?: string };
    const by = PEOPLE.find((person) => person.id === token.id) ?? { id: "", name: "nobody", role: "" };
    if (await this.photograph(route, by, url)) return;
    const write = this.writeOf(request, url, by);
    if (write === null) {
      const { status, body } = this.reading(url, by);
      return route.fulfill({ status, json: body });
    }
    this.sent.push({ by: by.name, what: write.what, body: write.body });
    const { status, body } = write.take();
    if (status >= 400) this.refused.push((body as { readonly code: string }).code);
    if (this.losesAnswerTo === write.what) {
      this.losesAnswerTo = null;
      return route.abort("connectionreset");
    }
    return route.fulfill({ status, json: body });
  }

  /** Answers everything this browser asks the venue, for whoever the cookie names (takenBy). */
  async serve(context: BrowserContext): Promise<void> {
    await context.route(`${API}/**`, (route) => this.answer(route));
    await context.route(`${STORE}/**`, (route) => this.answer(route));
    // The tablet, its browser and what it keeps are the same for whoever has it.
    await context.addInitScript(() => {
      const seeded = /(?:^|; )on-shift=([^;]+)/u.exec(document.cookie)?.[1];
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seeded === undefined ? null : JSON.parse(decodeURIComponent(seeded)), writable: false });
    });
  }
}

/** `person` has this browser from the next page on. */
export async function takenBy(context: BrowserContext, person: HousePerson, baseURL = "http://localhost:5173"): Promise<void> {
  const user = { ...person, email: `${person.name.toLowerCase().replace(" ", ".")}@hall.test`, venueId: HALL, platformRole: "none" };
  await context.addCookies([{ name: "on-shift", value: encodeURIComponent(JSON.stringify(user)), url: baseURL }]);
}
