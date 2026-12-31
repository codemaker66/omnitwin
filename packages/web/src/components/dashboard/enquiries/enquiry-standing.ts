import { publishedRoomCapacity, TRADES_HALL_PUBLIC_PROFILE, type Booking, type RoomCapacity } from "@omnitwin/types";
import type { Enquiry } from "../../../api/enquiries.js";
import { BOARD_COPY } from "../../../pages/diary/board-copy.js";
import { bookingTimeLabel } from "../../../pages/diary/lib/board-overview.js";
import { formatInlineDay } from "../../../pages/diary/lib/board-time.js";
import { freeRoomsSaid, type DayAnswerLine, type DayAnswerRoom, type DayAnswerTaken } from "../../../pages/diary/lib/day-answer.js";
import { HOLDABLE_ENQUIRY_STATES } from "../../../pages/diary/lib/enquiry-link.js";
import { ENQUIRY_EVENT_TYPES } from "../../../pages/fresh/enquiry-fit.js";
import { theRoom } from "../proposals/template-format.js";
import { enquiryAddress } from "./enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// Where an enquiry stands in the Diary, in the panel's words (T-635, roadmap
// Tier A #4; docs/design/enquiry-day-answer-2026-10-13): the fact beside the
// date, guests and room, the In the Diary list, and what Approve says before
// the client is emailed. Pure: use-enquiry-day.ts brings the asked day's
// rooms and entries and the enquiry's own live bookings, and every state is
// worded here. A day's lines are the Diary's own (day-answer.ts), so a date
// reads the same here as on the board and in Find.
// ---------------------------------------------------------------------------

type Format = keyof RoomCapacity;

/** The published figure a room is read by for an occasion, as the public
 *  composer measures it: a wedding or a dinner seated for dinner, a
 *  conference theatre style, a drinks reception standing. Null for any other
 *  occasion, so no fit is guessed. */
export function occasionFormat(eventType: string | null): Format | null {
  const key = eventType?.trim().toLowerCase() ?? "";
  return ENQUIRY_EVENT_TYPES.find((type) => type.key === key)?.format ?? null;
}

const FIGURE_WORDS: Readonly<Record<Format, (count: number) => string>> = {
  dinner: (count) => `seats ${String(count)} for dinner`,
  theatre: (count) => `seats ${String(count)} theatre style`,
  classroom: (count) => `seats ${String(count)} classroom style`,
  reception: (count) => `holds ${String(count)} standing`,
};

const LIST = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });

/** A room of a venue whose rooms could not be read. */
const ROOM_UNREAD = "a room (its name could not be read)";

export interface StandingInput {
  readonly enquiry: Pick<Enquiry, "state" | "spaceId" | "roomChosen" | "estimatedGuests" | "eventType" | "guestEmail" | "email">;
  /** The day asked for, room by room in the Diary's words, with its bounds;
   *  null when no day is read (no date asked, or a closed enquiry). */
  readonly day: { readonly rooms: readonly DayAnswerRoom[]; readonly startMs: number; readonly endMs: number } | null;
  /** The enquiry's own live bookings. */
  readonly own: readonly Booking[];
  /** The venue's rooms by id: names for the enquiry's own bookings, slugs
   *  for the published figures. */
  readonly rooms: ReadonlyMap<string, { readonly name: string; readonly slug: string }>;
  /** The venue publishes its rooms' figures (Trades Hall's, confirmed by its
   *  team); another venue's rooms of the same name never borrow them. Null
   *  while the venue has not been read: nobody can then tell whether a room is
   *  large enough. Where the words would say that it is not, of a free room or
   *  of the room this enquiry holds, they say that instead of nothing. */
  readonly published: boolean | null;
  readonly nowMs: number;
}

export interface StandingLine {
  readonly key: string;
  readonly kind: DayAnswerLine["kind"];
  readonly text: string;
  /** The enquiry's own booking, marked "For this enquiry". */
  readonly own: boolean;
  /** What it is to an option of the enquiry's in the room: a phase of its own
   *  event, something provisional, or something firm. Only what is firm takes
   *  the room from them. Null for a free line. */
  readonly beside: "theirs" | "provisional" | "firm" | null;
}

export interface StandingRoom {
  readonly id: string;
  readonly name: string;
  /** The room the guest asked for. */
  readonly asked: boolean;
  /** The room's published figure for the occasion: "seats 180 for dinner". */
  readonly figure: string | null;
  readonly free: boolean;
  readonly lines: readonly StandingLine[];
  /** The enquiry's own bookings here, by id, that something else is ahead of. */
  readonly behind: readonly string[];
}

export interface EnquiryStanding {
  /** One fact, read at a glance: "Free · seats 60 for dinner". */
  readonly fact: string;
  /** How the fact is marked: free, taken, the enquiry's own, or nothing to mark. */
  readonly mark: "free" | "taken" | "own" | "none";
  /** What the panel's polite region says once the answer lands. */
  readonly said: string;
  /** The enquiry's own live bookings that the day's list does not show. */
  readonly elsewhere: readonly { readonly key: string; readonly text: string }[];
  /** The day asked for, room by room: the room asked for, the rooms that hold
   *  the guests, then the rest. Empty when no day was read. */
  readonly rooms: readonly StandingRoom[];
  /** The rooms would have their figures, had the venue been read. */
  readonly figuresUnread: boolean;
  /** The words would say more, had the venue been read: which room, or whether
   *  it is large enough. */
  readonly waitsForRooms: boolean;
  /** What Approve says before the client is emailed. */
  readonly approve: string;
  /** What of theirs is confirmed and not over, "the Grand Hall on Sat 18 Sept 2027"; null where nothing is. */
  readonly booked: string | null;
}

function byStart(a: Booking, b: Booking): number {
  return Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id);
}

function sentenceStart(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** A room's lines as one fact: the line itself, or several briefly, their
 *  titles left to the list: "2 bookings: Confirmed 08:00–11:00 · 1st option
 *  18:00–23:00, decides Tue 1 Dec". */
function roomSays(room: DayAnswerRoom, joiner: ": " | ", "): string {
  const [first] = room.lines;
  if (room.lines.length === 1 && first !== undefined) return first.text;
  const briefs = room.lines.map((line) => line.brief).join(" · ");
  const bookings = room.lines.every((line) => line.kind === "confirmed" || line.kind === "hold" || line.kind === "block");
  return bookings ? `${String(room.lines.length)} bookings${joiner}${briefs}` : briefs;
}

export function enquiryStanding(input: StandingInput): EnquiryStanding {
  const { enquiry, day, nowMs } = input;
  const open = HOLDABLE_ENQUIRY_STATES.includes(enquiry.state);
  const askedId = enquiry.roomChosen === false ? null : enquiry.spaceId;
  const guests = enquiry.estimatedGuests !== null && enquiry.estimatedGuests > 0 ? enquiry.estimatedGuests : null;
  const format = occasionFormat(enquiry.eventType);
  const nameOf = (roomId: string): string | null => input.rooms.get(roomId)?.name ?? null;
  let waitsForRooms = false;
  // A room that has no name here is one the Diary no longer lists, unless
  // the rooms could not be read.
  const unnamed = (): string => {
    if (input.published !== null) return BOARD_COPY.decisions.roomUnknown;
    waitsForRooms = true;
    return ROOM_UNREAD;
  };
  /** A room said inside a sentence, "the Grand Hall". */
  const roomPhrase = (name: string | null): string => name === null ? unnamed() : theRoom(name);
  // What Approve says of the email, only where one is sent: a caller who gave
  // no address is rung instead.
  const emailed = enquiryAddress(enquiry) !== null;
  const figureOf = (roomId: string): number | null => {
    const slug = input.rooms.get(roomId)?.slug;
    if (input.published !== true || format === null || slug === undefined) return null;
    return publishedRoomCapacity(TRADES_HALL_PUBLIC_PROFILE, slug)?.[format] ?? null;
  };

  // The enquiry's own bookings, in the Diary's hold words. A viewing (a
  // show-round, migration 0100) holds nothing, so it never stands for where
  // the enquiry is in the Diary: it is listed with its room, day and time.
  const ownIds = new Set(input.own.map((booking) => booking.id));
  const own = [...input.own].sort(byStart);
  const held = own.filter((booking) => booking.kind !== "viewing");
  const place = (booking: Booking): string => booking.kind === "ink" ? BOARD_COPY.goTo.places.confirmed
    : booking.kind === "prospect" ? "Interest only"
      : booking.kind === "internal_block" ? BOARD_COPY.goTo.places.block
        : booking.kind === "viewing" ? BOARD_COPY.legend.viewing
          : BOARD_COPY.decisions.option(booking.rank, booking.jointFlag);
  const decision = (booking: Booking): string => {
    if (booking.kind !== "hold" || booking.decisionAt === null) return "";
    const decisionMs = Date.parse(booking.decisionAt);
    return `, ${BOARD_COPY.goTo.decision(formatInlineDay(decisionMs, nowMs), decisionMs < nowMs)}`;
  };
  const dayOf = (booking: Booking): string => formatInlineDay(Date.parse(booking.startsAt), nowMs);
  // A viewing is booked for a time, so its time is said with its day.
  const whenOf = (booking: Booking): string =>
    booking.kind === "viewing" ? `${dayOf(booking)}, ${bookingTimeLabel(booking)}` : dayOf(booking);
  const confirmed = own.filter((booking) => booking.kind === "ink" && Date.parse(booking.endsAt) > nowMs);
  const booked = confirmed.length === 0 ? null
    : LIST.format(confirmed.map((booking) => `${roomPhrase(nameOf(booking.spaceId))} on ${dayOf(booking)}`));
  // An approval's email names the room and the day they asked for; one that says they are booked names what is confirmed instead.
  const namesAsked = emailed && booked === null;
  const unsaid = namesAsked ? " The email does not mention it." : "";
  const ownElsewhere = (booking: Booking): string =>
    `${place(booking)} for this enquiry: ${nameOf(booking.spaceId) ?? unnamed()}, ${whenOf(booking)}${decision(booking)}`;

  const askedRoom = askedId === null ? undefined : day?.rooms.find((room) => room.id === askedId);
  const shownIn = (room: DayAnswerRoom | undefined, bookingId: string): boolean =>
    room?.lines.some((line) => line.bookingId === bookingId) ?? false;
  const shownAnywhere = (bookingId: string): boolean => day?.rooms.some((room) => shownIn(room, bookingId)) ?? false;
  const startsOnDay = (booking: Booking): boolean => day !== null
    && Date.parse(booking.startsAt) >= day.startMs && Date.parse(booking.startsAt) < day.endMs;
  // What is ahead of the enquiry's own booking in its room: the first thing
  // that has any of a hold's time and does not give way to it (a confirmed
  // booking, the house's own closure, a confirmed event's phase), whether the
  // day's list shows the hold beside it (it has part) or leaves the hold out
  // (it has all); and for interest only, the first of anything that has. One
  // that only meets it, or is over before it, is not ahead of it; nor is a
  // phase of the event the enquiry itself is booked for.
  const ownEvents = new Set(input.own.map((booking) => booking.eventId).filter((id) => id !== null));
  // The house's rule, as the server counts what clashes with an option
  // (calendar-conflicts.ts): another option does not, and an event's phase
  // only where that event is confirmed. Where an older API says nothing of the
  // event, its phase is taken for firm.
  const beside = ({ line, eventId, eventBooking }: DayAnswerTaken): StandingLine["beside"] => {
    if (line.kind === "in_use" && eventId !== null && ownEvents.has(eventId)) return "theirs";
    return line.kind === "hold" || eventBooking === "hold" || eventBooking === null ? "provisional" : "firm";
  };
  const givesWay = (other: DayAnswerTaken): boolean => beside(other) !== "firm";
  const aheadOf = (booking: Booking, room = askedRoom): string | null => {
    if (booking.kind !== "hold" && booking.kind !== "prospect") return null;
    const startMs = Date.parse(booking.startsAt);
    const endMs = Date.parse(booking.endsAt);
    return room?.taken.find((other) => other.line.bookingId !== booking.id
      && (booking.kind === "prospect" || !givesWay(other))
      && other.startMs < endMs && other.endMs > startMs)?.line.text ?? null;
  };
  // In the room asked for, that day: shown among its lines, or behind what
  // holds it (a hold behind a confirmed booking, or interest only).
  const here = askedId === null || day === null ? [] : held.filter((booking) => booking.spaceId === askedId
    && (shownIn(askedRoom, booking.id) || startsOnDay(booking)));
  const upcoming = held.filter((booking) => Date.parse(booking.endsAt) > nowMs);
  const shownHere = here.filter((booking) => shownIn(askedRoom, booking.id));
  const lead = shownHere.find((booking) => aheadOf(booking) === null) ?? shownHere[0] ?? here[0] ?? upcoming[0] ?? held[held.length - 1];
  const more = own.length > 1 ? ` · ${String(own.length - 1)} more below` : "";

  // The day, room by room: the room asked for, the rooms that hold the
  // guests, then the rest, each in the Diary's order.
  const holdsGuests = (roomId: string): boolean => {
    const figure = figureOf(roomId);
    return guests !== null && figure !== null && figure >= guests;
  };
  const rank = (room: DayAnswerRoom): number => room.id === askedId ? 0 : holdsGuests(room.id) ? 1 : 2;
  const rooms: StandingRoom[] = (day?.rooms ?? [])
    .map((room, index) => ({ room, index }))
    .sort((a, b) => rank(a.room) - rank(b.room) || a.index - b.index)
    .map(({ room }) => {
      const figure = figureOf(room.id);
      return {
        id: room.id,
        name: room.name,
        asked: room.id === askedId,
        figure: figure === null || format === null ? null : FIGURE_WORDS[format](figure),
        free: room.free,
        lines: room.lines.map((line) => {
          const taken = room.taken.find((each) => each.line === line);
          return {
            key: line.key, kind: line.kind, text: line.text, own: line.bookingId !== null && ownIds.has(line.bookingId),
            beside: taken === undefined ? null : beside(taken),
          };
        }),
        behind: held.filter((booking) => booking.spaceId === room.id && aheadOf(booking, room) !== null).map((booking) => booking.id),
      };
    });
  const elsewhere = own.filter((booking) => !shownAnywhere(booking.id))
    .map((booking) => ({ key: booking.id, text: ownElsewhere(booking) }));

  const figuresUnread = input.published === null && format !== null && rooms.length > 0;
  const standing = (fact: string, mark: EnquiryStanding["mark"], approve: string): EnquiryStanding =>
    ({ fact, mark, said: `In the Diary: ${fact}.`, elsewhere, rooms, figuresUnread, waitsForRooms, approve, booked });
  // What nobody can say of a room while the venue's figures are unread.
  const untold = (room: string): string | null => {
    if (!figuresUnread || guests === null) return null;
    waitsForRooms = true;
    return `cannot tell yet whether ${room} ${FIGURE_WORDS[format](guests)}`;
  };
  /** The figure of a room that is too small for the guests: "seats 180 for dinner". */
  const tooSmall = (roomId: string): string | null => {
    const figure = figureOf(roomId);
    return format !== null && guests !== null && figure !== null && figure < guests ? FIGURE_WORDS[format](figure) : null;
  };

  // A closed enquiry reads no day; it says only what it still holds.
  if (!open) {
    if (lead === undefined) return standing("Nothing held for this enquiry", "none", "");
    return standing(
      `Still held for this enquiry: ${place(lead)}, ${nameOf(lead.spaceId) ?? unnamed()}, ${dayOf(lead)}${more}`,
      "own", "",
    );
  }

  // The enquiry's own booking leads, wherever it is.
  if (lead !== undefined) {
    if (here.includes(lead) && askedRoom !== undefined) {
      const askedPhrase = roomPhrase(askedRoom.name);
      const ahead = aheadOf(lead);
      // A room is not large enough because it is held: Approve says when it is
      // too small, or when nobody can tell yet.
      const [small, unsure] = [tooSmall(askedRoom.id), untold("the room")];
      const size = small !== null ? ` The room ${small}.` : unsure !== null ? ` This page ${unsure}.` : "";
      if (ahead === null && shownIn(askedRoom, lead.id)) {
        return standing(`${place(lead)} for this enquiry${decision(lead)}${more}`, "own",
          `The Diary holds ${askedPhrase} for this enquiry: ${place(lead)}${decision(lead)}.${size}`);
      }
      if (askedRoom.free) {
        return standing(`${place(lead)} for this enquiry · ${roomSays(askedRoom, ": ")}${more}`, "own",
          `${sentenceStart(askedPhrase)} is free that day; this enquiry has ${place(lead).toLowerCase()} there.${size}${unsaid}`);
      }
      if (ahead === null) {
        return standing(`${place(lead)} for this enquiry · ${roomSays(askedRoom, ": ")}${more}`, "own",
          `That day the Diary has ${askedPhrase}: ${roomSays(askedRoom, ", ")}. This enquiry has ${place(lead).toLowerCase()} there.${size}${unsaid}`);
      }
      return standing(`${place(lead)} for this enquiry, behind ${ahead}${more}`, "own",
        `That day the Diary has ${askedPhrase}: ${ahead}. This enquiry is held behind it (${place(lead)}).${size}${unsaid}`);
    }
    const leadRoom = roomPhrase(nameOf(lead.spaceId));
    const sameDay = day !== null && (shownAnywhere(lead.id) || startsOnDay(lead));
    const approve = sameDay
      ? askedId === null
        ? `The Diary holds ${leadRoom} for this enquiry that day: ${place(lead)}${decision(lead)}.`
        : `The Diary holds ${leadRoom} for this enquiry that day (${place(lead)}), not ${roomPhrase(nameOf(askedId))}, ${namesAsked ? "which the email names" : "which they asked for"}.`
      : day === null
        ? `The Diary holds ${leadRoom} on ${dayOf(lead)} for this enquiry: ${place(lead)}${decision(lead)}.`
        : `The Diary holds ${leadRoom} on ${dayOf(lead)} for this enquiry (${place(lead)}), not the date ${namesAsked ? "the email names" : "they asked for"}.`;
    return standing(`${ownElsewhere(lead)}${more}`, "own", approve);
  }

  if (day === null) return standing("No date to look up", "none", "No date was given, so the Diary was not read.");

  // The room asked for, that day.
  if (askedId !== null) {
    if (askedRoom === undefined) {
      return standing("The room asked for is not in the Diary", "none",
        "The room asked for is not in the Diary, so this does not say whether it is free.");
    }
    const askedPhrase = roomPhrase(askedRoom.name);
    if (askedRoom.free) {
      const small = tooSmall(askedRoom.id);
      const unsure = untold("it");
      if (unsure !== null) {
        return standing(`${roomSays(askedRoom, ": ")} · ${unsure}`, "free",
          `${sentenceStart(askedPhrase)} is free that day. This page ${unsure}. Nothing holds it for this enquiry yet.`);
      }
      return standing(`${roomSays(askedRoom, ": ")}${small === null ? "" : ` · ${small}`}`, "free",
        `${sentenceStart(askedPhrase)} is free that day${small === null ? "" : ` and ${small}`}. Nothing holds it for this enquiry yet.`);
    }
    return standing(roomSays(askedRoom, ": "), "taken",
      `That day the Diary has ${askedPhrase}: ${roomSays(askedRoom, ", ")}.${unsaid}`);
  }

  // No room chosen: the rooms that hold the guests and are free, or, without
  // a guest count or a format, how many rooms are free.
  if (guests !== null && format !== null && input.published === true) {
    const seats = FIGURE_WORDS[format](guests);
    const fitting = day.rooms.filter((room) => holdsGuests(room.id));
    const free = fitting.filter((room) => room.free).map((room) => room.name);
    if (free.length > 0) {
      return standing(`Free and ${seats}: ${LIST.format(free)}`, "free",
        `No room was chosen. Free that day and ${seats}: ${LIST.format(free)}.`);
    }
    // A room with no published figure is not a room that is too small: it is
    // named when it is free, and while it is taken nobody can say that no
    // room of the venue holds the guests.
    const unrecorded = day.rooms.filter((room) => figureOf(room.id) === null);
    const unrecordedFree = unrecorded.filter((room) => room.free).map((room) => room.name);
    if (unrecordedFree.length > 0) {
      const names = LIST.format(unrecordedFree);
      return standing(`Free, capacity not recorded: ${names}`, "none",
        `No room was chosen. By the published figures, no room that ${seats} is free that day. Free, with no capacity recorded: ${names}.${unsaid}`);
    }
    if (fitting.length === 0 && unrecorded.length === 0) {
      return standing(`No room ${seats}`, "taken", `No room was chosen, and no room ${seats}.${unsaid}`);
    }
    return standing(`No room that ${seats} is free`, "taken",
      `No room was chosen. No room that ${seats} is free that day.${unsaid}`);
  }
  const count = freeRoomsSaid(day.rooms, true);
  const anyFree = day.rooms.some((room) => room.free);
  // Where none is free the figures would still say more, "No room seats 300
  // for dinner": those words wait for them as well.
  const [unsure, unsureOfThem] = [untold("one"), untold("one of them")];
  if (anyFree && unsure !== null && unsureOfThem !== null) {
    return standing(`${count} · ${unsure}`, "none", `No room was chosen. ${count} that day. This page ${unsureOfThem}.`);
  }
  return standing(count, anyFree ? "free" : "taken", `No room was chosen. ${count} that day.`);
}

/** What Approve says when the Diary could not be read for the enquiry. */
export function approveUnread(enquiry: Pick<Enquiry, "roomChosen" | "preferredDate">, askedName: string | null): string {
  if (enquiry.preferredDate === null) return "The Diary could not be read, so this does not say what it holds for this enquiry.";
  if (enquiry.roomChosen === false) return "The Diary could not be read, so this does not say which rooms are free that day.";
  return `The Diary could not be read, so this does not say whether ${askedName === null ? "the room" : theRoom(askedName)} is free.`;
}
