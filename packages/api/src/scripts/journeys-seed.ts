import { createHash, randomUUID } from "node:crypto";
import {
  addRotaDays, contractDocumentDigest, depositFromPercent, normaliseEmail, normalisePhone, polygonBoundingBox, proposalVersionPayloadDigest,
  PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, rotaInstant, rotaLocalDate, rotaWeekdayIndex,
  type ClientFileEntryKind, type FloorPlanPoint, type HoldRule, type ProposalTemplateLine, type ProposalVersionPayload,
} from "@omnitwin/types";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  activities, assetDefinitions, bookings, configurations, contactPoints, contacts, enquiries, eventConfigurationLinks, eventParticipants, events, followUpTasks, guestLeads, opportunities, payments,
  placedObjects, pricingRules, proposalContractSignatures, proposalContractVersions, proposalDepositRequests, proposals, proposalShareTokens, proposalStatusHistory,
  proposalTemplates, proposalVersions, spaces, users, venueConfirmRules, venueContractTerms, venueHoldRules, venueNumbersTold, venues,
} from "../db/schema.js";
import { contractDocument } from "../services/contracts.js";
import { insertBoundBookings } from "../services/event-binding.js";
import { approveSnapshot, createSnapshot } from "../services/sheet-snapshot.js";
import { JOURNEYS_VENUE_SLUG, JOURNEYS_WEB_ORIGIN } from "./journeys-stack-target.js";

// ---------------------------------------------------------------------------
// The journeys' venue: the records each journey starts from, and nothing more.
//
// One venue, marked as a fixture, with three rooms, a rate list, one member of
// staff for each role, a client, the Diary records the first journeys start
// from, one enquiry from the website that waits for its answer and one that
// waits for its date to be held, at a venue with a rule for what a new hold
// says, one that a proposal is to be written for, with the one template that
// fits it and the prices it is made of, one client with a history, who is on record three times over, one with
// a deal open, whom a note is written about, the venue's own terms for
// agreements, one proposal waiting for its client's answer and one whose
// agreement was signed on paper, two proposals whose clients accepted them and
// were asked for a deposit, one hold whose proposal is accepted, signed and
// paid for, at a venue that asks for all three before it confirms a booking,
// tomorrow's evening with its approved setup sheet, the plan that makes today's
// dinner the client's own, one confirmed dinner whose client has accepted,
// signed and paid, and whom nobody has let in to its page yet, and one confirmed
// dinner dance in five days whose number of guests two departments have yet to
// be told.
// Every person is on a reserved example.test address. Every id is fixed but the
// events' own, which the Diary's writer gives; the manifest returned here is
// what the stack hands the journeys, so the web side holds no id of its own.
// Each journey has somebody of its own besides, who does its job (WHO_DOES).
//
// One journey reads a date, so its records sit on a fixed one (June 2031), and
// the manifest names the clock its browser is set to. The client's history sits
// on fixed dates too, but is read on the day it is run: what is past is in 2025
// and 2026, and what is to come is in 2031. Two read the present (today's
// events, a fact about a room now): the API refuses a fact ahead of its own
// clock, so their records are anchored on the clock the seed is given, from an
// hour before it to five hours after. One reads the present week: the Diary
// opens on the week the server's clock is in, so the hold it moves is on another
// day of that week. One starts from the line on the first screen about the
// guests of the days ahead, so its dinner dance is on one of those.
//
// Bookings are written through insertBoundBookings, so each hold and each
// confirmed booking has its event exactly as the API would have made it.
// ---------------------------------------------------------------------------

/** The mark on every booking and event this seed writes (bookings.fixture_source). */
export const JOURNEYS_FIXTURE_SOURCE = "journeys:stack";

const id = (n: number): string => `7a000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const VENUE_ID = id(1);
const VENUE_TIME_ZONE = "Europe/London";
const ROOMS = {
  assemblyHall: { id: id(21), name: "Assembly Hall", slug: "assembly-hall", widthM: 21, lengthM: 10, heightM: 7 },
  gardenRoom: { id: id(22), name: "Garden Room", slug: "garden-room", widthM: 12, lengthM: 7, heightM: 4 },
  library: { id: id(23), name: "Library", slug: "library", widthM: 8, lengthM: 6, heightM: 3 },
} as const;

export interface JourneyPerson {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: string;
  /** The venue the person works at; null for the client, who belongs to none. */
  readonly venueId: string | null;
}

const person = (n: number, role: string, name: string, venueId: string | null): JourneyPerson =>
  ({ id: id(n), email: `${name.toLowerCase().replace(/\s+/gu, ".")}@example.test`, name, role, venueId });

/** One person for each role. The records are already by them, and the journeys' results are read back as the admin. */
export const PEOPLE = {
  admin: person(11, "admin", "Ada Admin", VENUE_ID),
  manager: person(12, "manager", "Morag Manager", VENUE_ID),
  staff: person(13, "staff", "Stuart Staff", VENUE_ID),
  sales: person(14, "sales", "Sorcha Sales", VENUE_ID),
  hallkeeper: person(15, "hallkeeper", "Hamish Hallkeeper", VENUE_ID),
  client: person(16, "client", "Catriona Client", null),
} as const;

/**
 * Who does each job: somebody new for every journey, in the role that does it
 * in an office. The API answers each person a hundred questions a minute, and
 * the journeys do a day's work in two, so two that signed in as one person
 * would share that person's minute.
 */
export const WHO_DOES = {
  job1: person(101, "sales", "Sheena Sales", VENUE_ID),
  job2: person(102, "sales", "Shona Sales", VENUE_ID),
  job3: person(103, "sales", "Skye Sales", VENUE_ID),
  job4: person(104, "staff", "Selkie Staff", VENUE_ID),
  job5: person(105, "staff", "Stella Staff", VENUE_ID),
  job6: person(106, "sales", "Saoirse Sales", VENUE_ID),
  job7: person(107, "manager", "Mairi Manager", VENUE_ID),
  job8: person(108, "sales", "Struan Sales", VENUE_ID),
  job9: person(109, "staff", "Sandy Staff", VENUE_ID),
  job10: person(110, "staff", "Senga Staff", VENUE_ID),
  job11: person(111, "sales", "Seonaid Sales", VENUE_ID),
  job11Colleague: person(211, "staff", "Sorley Staff", VENUE_ID),
  job12: person(112, "staff", "Sheila Staff", VENUE_ID),
  job12Hallkeeper: person(212, "hallkeeper", "Hughina Hallkeeper", VENUE_ID),
  job13: person(113, "staff", "Senara Staff", VENUE_ID),
  job13Hallkeeper: person(213, "hallkeeper", "Hebe Hallkeeper", VENUE_ID),
  job16: person(116, "manager", "Malcolm Manager", VENUE_ID),
  job17: person(117, "hallkeeper", "Heather Hallkeeper", VENUE_ID),
  job18: person(118, "manager", "Maisie Manager", VENUE_ID),
  job18Hallkeeper: person(218, "hallkeeper", "Hector Hallkeeper", VENUE_ID),
  job20: person(120, "hallkeeper", "Hazel Hallkeeper", VENUE_ID),
  job20Office: person(220, "staff", "Selma Staff", VENUE_ID),
  job21: person(121, "staff", "Shuna Staff", VENUE_ID),
  job21Client: person(221, "client", "Greta Lennox", null),
} as const;

/** One Diary record a journey starts from. */
export interface JourneyBooking {
  readonly bookingId: string;
  readonly title: string;
  readonly kind: "ink" | "hold";
  readonly roomId: string;
  readonly roomName: string;
  readonly eventId: string | null;
  readonly startsAt: string;
  readonly endsAt: string;
  /** A hold's place on its date's ladder; null for a confirmed booking. */
  readonly rank: number | null;
}

/** What the stack hands the journeys: who does each job and which records it starts from. */
export interface JourneysManifest {
  readonly venue: { readonly id: string; readonly name: string; readonly slug: string; readonly timeZone: string };
  readonly rooms: readonly { readonly id: string; readonly name: string }[];
  /** The one a journey signs in as, and no other journey. */
  readonly whoDoes: Readonly<Record<keyof typeof WHO_DOES, JourneyPerson>>;
  readonly people: Readonly<Record<keyof typeof PEOPLE, JourneyPerson>>;
  /** Job 2: an enquiry sent from the website that nobody has answered. It asks for job 3's day, in the room that is taken. */
  readonly replyToAnEnquiry: { readonly enquiryId: string; readonly name: string; readonly email: string };
  /** Job 3: one day across the rooms. The browser's clock is set to `clock`. */
  readonly checkADate: {
    readonly clock: string;
    readonly date: string;
    readonly confirmed: JourneyBooking;
    readonly hold: JourneyBooking;
    readonly freeRoom: { readonly id: string; readonly name: string };
  };
  /** Job 4: an enquiry for a day no other journey reads, in a room the guest chose, and the venue's rule for what its hold says. */
  readonly placeAHold: {
    readonly enquiryId: string;
    readonly name: string;
    readonly date: string;
    readonly room: { readonly id: string; readonly name: string };
    readonly rule: HoldRule;
  };
  /** Job 5: a hold on another day of the week the stack was started in, moved later by `moveMinutes`. */
  readonly moveAHold: { readonly hold: JourneyBooking; readonly moveMinutes: number };
  /** Job 6: an enquiry with all that a proposal needs, the one template that fits it, and what that comes to on the venue's price list. */
  readonly writeAProposal: {
    readonly enquiryId: string;
    readonly name: string;
    readonly email: string;
    readonly date: string;
    readonly guests: number;
    readonly room: { readonly id: string; readonly name: string };
    readonly template: { readonly name: string; readonly message: string };
    /** Each line as the template puts it in: its words, how many, and one of it in pence. */
    readonly lines: readonly { readonly description: string; readonly quantity: number; readonly unitAmountMinor: number }[];
    readonly totalMinor: number;
  };
  /** Jobs 16, 17 and 20: today, as the stack's own clock had it when it seeded. */
  readonly today: {
    readonly anchoredAt: string;
    readonly confirmed: JourneyBooking;
    readonly hold: JourneyBooking;
    readonly emptyRoom: { readonly id: string; readonly name: string };
  };
  /** Job 10: one client who is on record three times, and every record of their history. */
  readonly findAClient: {
    readonly name: string;
    readonly email: string;
    readonly phone: string;
    /** The People Book person, the account and the guest record that are all this one client. */
    readonly standsAs: { readonly contactId: string; readonly userId: string; readonly leadId: string };
    readonly history: ClientHistory;
    /** Someone else of the same surname, who is nobody's second record. */
    readonly namesake: { readonly contactId: string; readonly name: string };
  };
  /** Job 7: one proposal its client is about to accept and sign on their link, and one whose agreement came back signed on paper. */
  readonly recordAnAgreement: {
    readonly onTheLink: SentProposal & { readonly clientEmail: string };
    readonly onPaper: SentProposal;
    /** The venue's own terms: what an agreement that prepares itself says. */
    readonly terms: string;
    /** How many accepted proposals start with an agreement nobody has signed: the one signed on paper, and job 8's two, accepted before the venue kept its terms. */
    readonly notSigned: number;
  };
  /** Job 8: two deposits the venue has asked for, one the client will pay by card and one that comes to the bank. */
  readonly recordADeposit: {
    readonly byCard: AskedDeposit;
    readonly byHand: AskedDeposit;
    /** How many accepted proposals start with no deposit on record: these two, job 7's one signed on paper, and job 10's wedding,
     *  whose deposits nobody asked for. Job 7's client accepts another as that journey runs. */
    readonly notOnRecord: number;
  };
  /** Job 9: the one hold that has all the venue asks for, and another hold on the same room at that time. */
  readonly confirmABooking: {
    readonly ready: JourneyBooking;
    readonly clientName: string;
    readonly proposalId: string;
    readonly acceptedVersion: number;
    readonly amountMinor: number;
    /** Held by sales, so that somebody else has to be told. */
    readonly alsoHeld: JourneyBooking;
  };
  /** Job 11: somebody with one deal open, whom a colleague writes a call down about. */
  readonly writeANote: {
    readonly name: string;
    readonly contactId: string;
    readonly deal: { readonly id: string; readonly title: string; readonly occasion: string; readonly date: string };
    /** Someone else of the same surname. */
    readonly namesake: { readonly contactId: string; readonly name: string };
  };
  /** Job 12: a confirmed dinner dance with a number on every record that holds one, and the departments the venue tells it, which have heard none. */
  readonly finalNumbers: {
    readonly dinner: JourneyBooking & { readonly eventId: string };
    /** Its day at the venue. */
    readonly day: string;
    readonly enquiryId: string;
    readonly dealId: string;
    /** A proposal nobody has written a version of yet: a line put on it now is counted by the deal's guests. */
    readonly proposalId: string;
    /** The layout, approved with the number that stood. */
    readonly configurationId: string;
    readonly expected: number;
    readonly departments: readonly string[];
  };
  /** Job 13: the approved setup sheet of tomorrow's silver wedding, in the hall. One of its lines is the tables'. */
  readonly changeALine: {
    readonly booking: JourneyBooking;
    readonly configurationId: string;
    /** The tables' line, as its sheet names it. */
    readonly line: { readonly name: string; readonly zone: string; readonly quantity: number };
  };
  /** Job 18: the event that is `people.client`'s own, today's confirmed dinner. They have asked for nothing yet: the journey asks for them. */
  readonly answerAClient: { readonly eventId: string };
  /** Job 21: a confirmed dinner whose client accepted, signed and paid. Nobody on their side can open its page. They are `whoDoes.job21Client`. */
  readonly letAClientIn: { readonly proposalId: string; readonly dinner: JourneyBooking };
}

/** One proposal sent to its client by a link of their own. */
export interface SentProposal {
  readonly proposalId: string;
  readonly title: string;
  readonly clientName: string;
  /** What the client's link ends in. */
  readonly linkToken: string;
}

/** One accepted proposal and the deposit its client was asked for. */
export interface AskedDeposit extends SentProposal {
  readonly requestId: string;
  readonly acceptedTotalMinor: number;
  readonly amountMinor: number;
}

/** One record of a client's history, by the kind their file gives it. */
export interface FiledRecord { readonly kind: ClientFileEntryKind; readonly id: string }

const HISTORY = {
  dinnerEnquiry: { kind: "enquiry", id: id(51) },
  weddingEnquiry: { kind: "enquiry", id: id(52) },
  deal: { kind: "deal", id: id(53) },
  call: { kind: "deal-note", id: id(54) },
  followUp: { kind: "follow-up", id: id(55) },
  proposal: { kind: "proposal", id: id(56) },
  proposalVersion: { kind: "proposal-version", id: id(57) },
  agreement: { kind: "agreement", id: id(58) },
  signature: { kind: "signature", id: id(59) },
  dinnerBooking: { kind: "booking", id: id(36) },
  weddingBooking: { kind: "booking", id: id(37) },
} as const satisfies Readonly<Record<string, FiledRecord>>;

/** Every record the venue has of the client, the two events the bookings brought with them among them. */
export type ClientHistory = Readonly<Record<keyof typeof HISTORY | "dinnerEvent" | "weddingEvent", FiledRecord>>;

/**
 * The day that a journey's enquiry, deal or proposal is for. What stands in the
 * Diary is `diaryRows`. Several journeys read the whole venue's day, so no two
 * meet on one unless they are meant to: this seed's test says which are.
 */
export const ASKED_FOR = {
  job2: "2031-06-14", job4: "2031-09-20", job6: "2031-10-25", job7: "2031-10-11", job8: "2031-10-11", job9: "2031-11-15", job11: "2032-06-12", job21: "2031-09-27",
} as const;

/** Job 2. Sent the day before the stack was started, so it waits on the desk among the newest. */
const WAITING = { enquiryId: id(65), name: "Isla Marchbank", email: "isla.marchbank@example.test" } as const;

/** Job 4. Sent two days before the stack was started, for a Saturday that is no other journey's. */
const TO_HOLD = {
  enquiryId: id(66), name: "Nairn Abercrombie", date: ASKED_FOR.job4, room: { id: ROOMS.library.id, name: ROOMS.library.name },
  rule: { decideDays: 14, decideTime: "12:00", nextStep: "Ring to ask how they are getting on", nextStepDaysBefore: 2, fridayBefore: true },
} as const;

/** What the venue's rooms are let for by the day, in pounds, as its price list has them. */
const FULL_DAY = [
  { ruleId: id(141), room: ROOMS.assemblyHall, pounds: 1200 },
  { ruleId: id(70), room: ROOMS.gardenRoom, pounds: 600 },
  { ruleId: id(142), room: ROOMS.library, pounds: 350 },
] as const;
const nameOfFullDay = (room: { readonly name: string }): string => `${room.name} — Full day`;

/**
 * Job 6. Sent three hours before the stack was started, for a Saturday that is
 * no other journey's. The template is for its room and its occasion, and is
 * the venue's only one; the breakfast's price ends in pence, so that a total
 * that lost any would show it.
 */
const TO_PROPOSE = {
  enquiryId: id(67), name: "Ailsa Renwick", email: "ailsa.renwick@example.test", date: ASKED_FOR.job6, guests: 62,
  room: { id: ROOMS.gardenRoom.id, name: ROOMS.gardenRoom.name },
  template: { id: id(68), name: "Garden Room wedding", message: "Thank you for thinking of the Garden Room for your wedding. Here is the day as we would plan it." },
  hire: FULL_DAY[1],
  breakfast: { ruleId: id(69), name: "Wedding breakfast", pence: 4_875 },
} as const;
const PROPOSED_LINES = [
  { description: nameOfFullDay(TO_PROPOSE.room), quantity: 1, unitAmountMinor: TO_PROPOSE.hire.pounds * 100 },
  { description: TO_PROPOSE.breakfast.name, quantity: TO_PROPOSE.guests, unitAmountMinor: TO_PROPOSE.breakfast.pence },
] as const;

const CLIENT = {
  name: "Elspeth Drummond", email: "elspeth.drummond@example.test", phone: "07700 900412",
  standsAs: { userId: id(41), leadId: id(42), contactId: id(43) },
} as const;
const NAMESAKE = { contactId: id(44), name: "Ewan Drummond" } as const;
const WRITTEN_ABOUT = {
  name: "Elaine Murray", contactId: id(45),
  deal: { id: id(46), title: "Murray wedding", occasion: "wedding", date: ASKED_FOR.job11 },
  namesake: { contactId: id(47), name: "Ross Murray" },
} as const;

/** Job 12's: asked for on the website, won as a deal, and given a layout. */
const FINAL_NUMBERS = {
  enquiryId: id(131), contactId: id(132), dealId: id(133), configurationId: id(134), proposalId: id(135), bookingId: id(136),
  title: "Buchanan dinner dance", clientName: "Iona Buchanan", clientEmail: "iona.buchanan@example.test", expected: 120, departments: ["Kitchen", "Bar"],
} as const;

/** Job 13. Twelve tables in the middle of the hall, which are one line of its sheet. */
const APPROVED_SHEET = {
  configurationId: id(138), tableId: id(139), title: "Buchan silver wedding",
  line: { name: "Journey round table", zone: "Centre", quantity: 12 },
} as const;

const DEPOSIT_BASIS_POINTS = 2_500;
const askedDeposit = (first: number, title: string, clientName: string, acceptedTotalMinor: number, linkToken: string): AskedDeposit => ({
  proposalId: id(first), requestId: id(first + 1), title, clientName, acceptedTotalMinor,
  amountMinor: depositFromPercent(acceptedTotalMinor, DEPOSIT_BASIS_POINTS), linkToken,
});
const DEPOSITS = {
  byCard: askedDeposit(61, "Kinnear retirement dinner", "Isla Kinnear", 250_000, "journeys-link-to-the-kinnear-proposal"),
  byHand: askedDeposit(63, "Muir ceilidh", "Rosetta Muir", 320_000, "journeys-link-to-the-muir-proposal"),
} as const;

/** The venue's own terms, saved once the deposits' two clients had accepted. */
const TERMS = "1. Fixture terms for the journeys suite; not a real agreement.\n2. The room is open from ten in the morning.";
const AGREEMENTS = {
  onTheLink: {
    proposalId: id(73), title: "Baird anniversary dinner", clientName: "Fergus Baird", clientEmail: "fergus.baird@example.test",
    linkToken: "journeys-link-to-the-baird-proposal",
  },
  onPaper: { proposalId: id(76), title: "Ogilvie reunion lunch", clientName: "Una Ogilvie", linkToken: "journeys-link-to-the-ogilvie-proposal" },
} as const;

/** A proposal its client accepted on their link, signed the agreement of and paid the deposit for. */
interface PaidProposal {
  readonly proposalId: string;
  readonly requestId: string;
  readonly agreementId: string;
  readonly signatureId: string;
  readonly paymentId: string;
  readonly pressId: string;
  /** The deal it was made for, where there is one on record. */
  readonly opportunityId: string | null;
  readonly title: string;
  readonly clientName: string;
  readonly clientEmail: string;
  readonly acceptedTotalMinor: number;
  /** In the Garden Room, on this evening. */
  readonly day: string;
  readonly guestCount: number;
  readonly occasion: string;
}
const PAID_FOR: PaidProposal = {
  proposalId: id(83), requestId: id(84), agreementId: id(85), signatureId: id(86), paymentId: id(87), pressId: id(88), opportunityId: null,
  title: "Baird golden wedding", clientName: "Rhona Baird", clientEmail: "rhona.baird@example.test", acceptedTotalMinor: 200_000,
  day: ASKED_FOR.job9, guestCount: 70, occasion: "anniversary",
};
/** Job 21's. Their address is on the deal's person, where the office wrote it down. */
const LET_IN: PaidProposal & { readonly opportunityId: string; readonly contactId: string } = {
  proposalId: id(93), requestId: id(94), agreementId: id(95), signatureId: id(96), paymentId: id(97), pressId: id(98), opportunityId: id(49), contactId: id(48),
  title: "Lennox retirement dinner", clientName: WHO_DOES.job21Client.name, clientEmail: WHO_DOES.job21Client.email, acceptedTotalMinor: 180_000,
  day: ASKED_FOR.job21, guestCount: 50, occasion: "dinner",
};

function rectangle(widthM: number, lengthM: number): FloorPlanPoint[] {
  const halfWidth = widthM / 2;
  const halfLength = lengthM / 2;
  return [{ x: -halfWidth, y: -halfLength }, { x: halfWidth, y: -halfLength }, { x: halfWidth, y: halfLength }, { x: -halfWidth, y: halfLength }];
}

const QUARTER_HOUR_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * The day of the hold that job 5 moves: tomorrow, or on a Sunday the day before.
 * It is always in the week the Diary opens on, which is the week of today from
 * Monday to Sunday, and never on today, whose board and rooms are jobs 16 and 17's.
 */
export function dayOfTheMovedHold(nowMs: number): string {
  const today = rotaLocalDate(nowMs, VENUE_TIME_ZONE);
  return addRotaDays(today, rotaWeekdayIndex(today) === 6 ? -1 : 1);
}

/**
 * The day of job 12's dinner dance: in five days, so that the first screen
 * asks who has been told its number of guests, whatever day the stack is
 * started on, and no journey reads that day.
 */
export function dayOfTheFinalNumbers(nowMs: number): string {
  return addRotaDays(rotaLocalDate(nowMs, VENUE_TIME_ZONE), 5);
}

type BookingInsert = typeof bookings.$inferInsert;

function described(row: BookingInsert & { readonly id: string }, room: { readonly id: string; readonly name: string }): JourneyBooking {
  if (row.kind !== "ink" && row.kind !== "hold") throw new Error("A journey starts from a hold or a confirmed booking");
  return {
    bookingId: row.id, title: row.title, kind: row.kind, roomId: room.id, roomName: room.name, eventId: row.eventId ?? null,
    startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(), rank: row.rank ?? null,
  };
}

/** Made at one moment and not touched since. */
const madeAt = (at: string): { readonly createdAt: Date; readonly updatedAt: Date } => ({ createdAt: new Date(at), updatedAt: new Date(at) });

/**
 * Job 10. Elspeth Drummond gave a dinner at the venue in 2025 and is to be
 * married there in August 2031. She is on record three times, as people come to
 * be: the guest record her first enquiry made on the website, the account she
 * signed in with later, and the People Book person the office made from that
 * enquiry. Only the first enquiry names all three; the second was sent from the
 * account and names no person, so a file that misses a link misses half of her.
 *
 * Her bookings are not written here: insertBoundBookings writes every booking.
 */
async function seedTheClientsHistory(db: Database): Promise<void> {
  const { name, email, phone, standsAs } = CLIENT;
  await db.insert(users).values({ id: standsAs.userId, email, name, role: "client", ...madeAt("2026-10-14T19:00:00+01:00") });
  await db.insert(enquiries).values([
    {
      id: HISTORY.dinnerEnquiry.id, venueId: VENUE_ID, spaceId: ROOMS.library.id, userId: standsAs.userId, name, email,
      guestName: name, guestEmail: email, guestPhone: phone, state: "archived", eventType: "dinner", preferredDate: "2025-09-20",
      estimatedGuests: 40, fixtureSource: JOURNEYS_FIXTURE_SOURCE, ...madeAt("2025-02-03T10:20:00Z"),
    },
    {
      id: HISTORY.weddingEnquiry.id, venueId: VENUE_ID, spaceId: ROOMS.assemblyHall.id, userId: standsAs.userId, name, email,
      state: "approved", eventType: "wedding", preferredDate: "2031-08-30", estimatedGuests: 120,
      fixtureSource: JOURNEYS_FIXTURE_SOURCE, ...madeAt("2026-10-14T19:05:00+01:00"),
    },
  ]);
  await db.insert(guestLeads).values({
    id: standsAs.leadId, email, phone, name, firstEnquiryId: HISTORY.dinnerEnquiry.id, convertedToUserId: standsAs.userId,
    ...madeAt("2025-02-03T10:20:00Z"),
  });
  await db.insert(contacts).values([
    { id: standsAs.contactId, venueId: VENUE_ID, name, email, phone, sourceEnquiryId: HISTORY.dinnerEnquiry.id, ...madeAt("2025-02-04T09:30:00Z") },
    { id: NAMESAKE.contactId, venueId: VENUE_ID, name: NAMESAKE.name, email: "ewan.drummond@example.test", ...madeAt("2024-05-07T11:00:00+01:00") },
  ]);
  await db.insert(contactPoints).values([
    { venueId: VENUE_ID, contactId: standsAs.contactId, kind: "email", value: normaliseEmail(email) ?? email, displayValue: email, isPrimary: true },
    { venueId: VENUE_ID, contactId: standsAs.contactId, kind: "phone", value: normalisePhone(phone) ?? phone, displayValue: phone, isPrimary: true },
  ]);

  await db.insert(opportunities).values({
    id: HISTORY.deal.id, venueId: VENUE_ID, title: "Drummond wedding", primaryContactId: standsAs.contactId, sourceEnquiryId: HISTORY.weddingEnquiry.id,
    ownerUserId: PEOPLE.sales.id, stage: "won", eventType: "wedding", preferredDate: "2031-08-30", guestCount: 120, estimatedValueMinor: 480_000,
    closedAt: new Date("2026-11-25T16:40:00Z"), ...madeAt("2026-10-15T09:10:00+01:00"),
  });
  await db.insert(activities).values({
    id: HISTORY.call.id, venueId: VENUE_ID, opportunityId: HISTORY.deal.id, type: "call", body: "Rang about the ceilidh band: they finish at midnight",
    createdBy: PEOPLE.sales.id, createdAt: new Date("2026-10-21T14:00:00+01:00"),
  });
  await db.insert(followUpTasks).values({
    id: HISTORY.followUp.id, opportunityId: HISTORY.deal.id, assignedTo: PEOPLE.staff.id, title: "Send the menu choices",
    dueAt: new Date("2031-04-15T12:00:00+01:00"), ...madeAt("2026-12-01T11:00:00Z"),
  });

  const payload: ProposalVersionPayload = {
    schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, title: "Drummond wedding", clientMessage: null,
    configurationId: null, layoutRevision: null, capacityNote: null,
    quote: {
      quoteId: null, currency: "GBP", subtotalMinor: 480_000, totalMinor: 480_000,
      lineItems: [{ description: "Assembly Hall, wedding", quantity: 1, unitAmountMinor: 480_000, lineTotalMinor: 480_000 }],
    },
    facts: { eventDate: "2031-08-30", guestCount: 120, occasion: "wedding", roomName: ROOMS.assemblyHall.name, roomSlug: ROOMS.assemblyHall.slug },
  };
  const proposalVersionHash = proposalVersionPayloadDigest(payload);
  await db.insert(proposals).values({
    id: HISTORY.proposal.id, venueId: VENUE_ID, opportunityId: HISTORY.deal.id, enquiryId: HISTORY.weddingEnquiry.id, title: payload.title,
    status: "accepted", currentVersion: 1, sentVersion: 1, sentAt: new Date("2026-11-04T10:00:00Z"), acceptedName: name,
    createdBy: PEOPLE.sales.id, ...madeAt("2026-11-03T15:00:00Z"),
  });
  await db.insert(proposalVersions).values({
    id: HISTORY.proposalVersion.id, proposalId: HISTORY.proposal.id, version: 1, payload, sourceHash: proposalVersionHash,
    createdBy: PEOPLE.sales.id, createdAt: new Date("2026-11-03T15:30:00Z"),
  });
  // Her agreement as the API makes one: a document whose stored hash it can check, without which no read shows it.
  const preparedAt = new Date("2026-11-18T09:00:00Z");
  const document = contractDocument(
    { proposalTitle: payload.title, proposalVersion: 1, proposalVersionHash, payload, venue: { name: "Journey House", address: "A fixture for the journeys suite; not a real venue" } },
    { name, email }, "Fixture terms for the journeys suite.", 1, preparedAt,
  );
  const documentHash = contractDocumentDigest(document);
  await db.insert(proposalContractVersions).values({
    id: HISTORY.agreement.id, venueId: VENUE_ID, proposalId: HISTORY.proposal.id, version: 1, proposalVersion: 1, proposalVersionHash,
    document, documentHash, createdBy: PEOPLE.sales.id, createdAt: preparedAt,
  });
  await db.insert(proposalContractSignatures).values({
    id: HISTORY.signature.id, venueId: VENUE_ID, contractVersionId: HISTORY.agreement.id, documentHash, signerName: name, signerEmail: email,
    consentStatement: "A fixture's consent for the journeys suite.", signedAt: new Date("2026-11-25T16:40:00Z"),
  });
}

/** A proposal sent to its client by a link of their own, and accepted by them on it when `answered` says when. */
async function seedASentProposal(db: Database, sent: SentProposal & {
  readonly day: string; readonly totalMinor: number; readonly opportunityId: string | null; readonly answered: Date | null;
}): Promise<{ readonly payload: ProposalVersionPayload; readonly sourceHash: string }> {
  const { proposalId, title, clientName, linkToken, day, totalMinor, opportunityId, answered } = sent;
  const payload: ProposalVersionPayload = {
    schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, title, clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null,
    quote: {
      quoteId: null, currency: "GBP", subtotalMinor: totalMinor, totalMinor,
      lineItems: [{ description: `${ROOMS.gardenRoom.name}, evening`, quantity: 1, unitAmountMinor: totalMinor, lineTotalMinor: totalMinor }],
    },
    facts: { eventDate: day, guestCount: 60, occasion: "dinner", roomName: ROOMS.gardenRoom.name, roomSlug: ROOMS.gardenRoom.slug },
  };
  const sourceHash = proposalVersionPayloadDigest(payload);
  const sentAt = new Date("2026-11-09T10:00:00Z");
  await db.insert(proposals).values({
    id: proposalId, venueId: VENUE_ID, opportunityId, title, status: answered === null ? "sent" : "accepted", currentVersion: 1, sentVersion: 1, sentAt,
    acceptedName: answered === null ? null : clientName, createdBy: PEOPLE.sales.id, createdAt: new Date("2026-11-08T15:00:00Z"), updatedAt: answered ?? sentAt,
  });
  await db.insert(proposalVersions).values({
    proposalId, version: 1, payload, sourceHash, createdBy: PEOPLE.sales.id, createdAt: new Date("2026-11-08T15:30:00Z"),
  });
  await db.insert(proposalShareTokens).values({
    proposalId, tokenHash: createHash("sha256").update(linkToken, "utf8").digest("hex"), tokenPrefix: linkToken.slice(0, 8),
    createdBy: PEOPLE.sales.id, createdAt: sentAt,
  });
  if (answered !== null) await db.insert(proposalStatusHistory).values({ proposalId, fromStatus: "sent", toStatus: "accepted", createdAt: answered });
  return { payload, sourceHash };
}

/**
 * Job 7. The venue keeps its own terms, so the agreement of the next client to
 * accept prepares itself. One client has their proposal and has not answered;
 * the deal it is for names them and their email, which a signature on the link
 * records. The other accepted, and signed the agreement that was prepared for
 * them on paper, which is nowhere on record yet.
 */
async function seedTheAgreements(db: Database): Promise<void> {
  await db.insert(venueContractTerms).values({ venueId: VENUE_ID, terms: TERMS, updatedBy: PEOPLE.manager.id, updatedAt: new Date("2026-11-20T09:00:00Z") });

  const { onTheLink, onPaper } = AGREEMENTS;
  const contactId = id(71);
  const dealId = id(72);
  await db.insert(contacts).values({ id: contactId, venueId: VENUE_ID, name: onTheLink.clientName, email: onTheLink.clientEmail, ...madeAt("2026-11-06T10:00:00Z") });
  await db.insert(opportunities).values({
    id: dealId, venueId: VENUE_ID, title: onTheLink.title, primaryContactId: contactId, ownerUserId: PEOPLE.sales.id, stage: "proposal_sent",
    eventType: "dinner", preferredDate: ASKED_FOR.job7, guestCount: 60, estimatedValueMinor: 290_000, ...madeAt("2026-11-06T10:05:00Z"),
  });
  await seedASentProposal(db, { ...onTheLink, day: ASKED_FOR.job7, totalMinor: 290_000, opportunityId: dealId, answered: null });

  const { payload, sourceHash } = await seedASentProposal(db, { ...onPaper, day: ASKED_FOR.job7, totalMinor: 180_000, opportunityId: null, answered: new Date("2026-11-21T12:10:00Z") });
  const preparedAt = new Date("2026-11-21T12:10:00Z");
  const document = contractDocument(
    { proposalTitle: onPaper.title, proposalVersion: 1, proposalVersionHash: sourceHash, payload, venue: { name: "Journey House", address: "A fixture for the journeys suite; not a real venue" } },
    { name: onPaper.clientName, email: "una.ogilvie@example.test" }, TERMS, 1, preparedAt,
  );
  await db.insert(proposalContractVersions).values({
    id: id(77), venueId: VENUE_ID, proposalId: onPaper.proposalId, version: 1, proposalVersion: 1, proposalVersionHash: sourceHash,
    document, documentHash: contractDocumentDigest(document), createdBy: null, createdAt: preparedAt,
  });
}

/**
 * Job 8. Two clients each accepted a proposal sent to them by a link of their
 * own, and the venue asked each for a quarter of it as the deposit. Neither has
 * paid. Their proposals stand on their own, with no enquiry, deal or booking, so
 * no other journey meets them.
 */
async function seedTheDeposits(db: Database): Promise<void> {
  for (const asked of Object.values(DEPOSITS)) {
    const { proposalId, requestId, acceptedTotalMinor, amountMinor } = asked;
    const { sourceHash } = await seedASentProposal(db, {
      ...asked, day: ASKED_FOR.job8, totalMinor: acceptedTotalMinor, opportunityId: null, answered: new Date("2026-11-12T19:20:00Z"),
    });
    await db.insert(proposalDepositRequests).values({
      id: requestId, venueId: VENUE_ID, proposalId, proposalVersion: 1, proposalVersionHash: sourceHash, basis: "percent",
      percentBasisPoints: DEPOSIT_BASIS_POINTS, quoteTotalMinor: acceptedTotalMinor, amountMinor, currency: "GBP",
      requestedBy: PEOPLE.sales.id, createdAt: new Date("2026-11-13T09:40:00Z"),
    });
  }
}

/**
 * Jobs 9 and 21. A proposal for an event: accepted, its agreement signed, and
 * its deposit received by bank transfer. For job 9 it is what the venue's rule
 * asks for, so that hold alone is ready to confirm; job 21's is for a dinner
 * that is confirmed. The signature and the deposit are on record, so neither
 * job 7 nor job 8 counts them among those that are not.
 */
async function seedAPaidProposal(db: Database, eventId: string, paid: PaidProposal): Promise<number> {
  const { proposalId, requestId, agreementId, signatureId, paymentId, pressId, opportunityId, title, clientName, clientEmail, acceptedTotalMinor } = paid;
  await db.update(events).set({ clientName }).where(eq(events.id, eventId));
  const payload: ProposalVersionPayload = {
    schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, title, clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null,
    quote: {
      quoteId: null, currency: "GBP", subtotalMinor: acceptedTotalMinor, totalMinor: acceptedTotalMinor,
      lineItems: [{ description: `${ROOMS.gardenRoom.name}, evening`, quantity: 1, unitAmountMinor: acceptedTotalMinor, lineTotalMinor: acceptedTotalMinor }],
    },
    facts: { eventDate: paid.day, guestCount: paid.guestCount, occasion: paid.occasion, roomName: ROOMS.gardenRoom.name, roomSlug: ROOMS.gardenRoom.slug },
  };
  const proposalVersionHash = proposalVersionPayloadDigest(payload);
  await db.insert(proposals).values({
    id: proposalId, venueId: VENUE_ID, eventId, opportunityId, title, status: "accepted", currentVersion: 1, sentVersion: 1, sentAt: new Date("2026-11-16T10:00:00Z"),
    acceptedName: clientName, createdBy: PEOPLE.sales.id, createdAt: new Date("2026-11-15T15:00:00Z"), updatedAt: new Date("2026-11-18T18:30:00Z"),
  });
  await db.insert(proposalVersions).values({
    proposalId, version: 1, payload, sourceHash: proposalVersionHash, createdBy: PEOPLE.sales.id, createdAt: new Date("2026-11-15T15:30:00Z"),
  });
  await db.insert(proposalStatusHistory).values({ proposalId, fromStatus: "sent", toStatus: "accepted", createdAt: new Date("2026-11-18T18:30:00Z") });
  const preparedAt = new Date("2026-11-19T09:00:00Z");
  const document = contractDocument(
    { proposalTitle: title, proposalVersion: 1, proposalVersionHash, payload, venue: { name: "Journey House", address: "A fixture for the journeys suite; not a real venue" } },
    { name: clientName, email: clientEmail }, "Fixture terms for the journeys suite.", 1, preparedAt,
  );
  const documentHash = contractDocumentDigest(document);
  await db.insert(proposalContractVersions).values({
    id: agreementId, venueId: VENUE_ID, proposalId, version: 1, proposalVersion: 1, proposalVersionHash,
    document, documentHash, createdBy: PEOPLE.sales.id, createdAt: preparedAt,
  });
  await db.insert(proposalContractSignatures).values({
    id: signatureId, venueId: VENUE_ID, contractVersionId: agreementId, documentHash, signerName: clientName, signerEmail: clientEmail,
    consentStatement: "A fixture's consent for the journeys suite.", signedAt: new Date("2026-11-21T20:10:00Z"),
  });
  const amountMinor = depositFromPercent(acceptedTotalMinor, DEPOSIT_BASIS_POINTS);
  await db.insert(proposalDepositRequests).values({
    id: requestId, venueId: VENUE_ID, proposalId, proposalVersion: 1, proposalVersionHash, basis: "percent",
    percentBasisPoints: DEPOSIT_BASIS_POINTS, quoteTotalMinor: acceptedTotalMinor, amountMinor, currency: "GBP",
    requestedBy: PEOPLE.sales.id, createdAt: new Date("2026-11-22T09:40:00Z"),
  });
  await db.insert(payments).values({
    id: paymentId, venueId: VENUE_ID, proposalId, kind: "received", amountMinor, currency: "GBP", method: "bank_transfer", paidOn: "2026-11-24",
    depositRequestId: requestId, idempotencyKey: pressId, recordedBy: PEOPLE.sales.id, recordedAt: new Date("2026-11-25T10:05:00Z"),
  });
  return amountMinor;
}

/** Job 6. An enquiry with a room its sender chose, an occasion, a date, its guests and an address, and the template that fits it. */
async function seedWhatAProposalIsMadeOf(db: Database, askedAt: Date): Promise<void> {
  const { enquiryId, name, email, date, guests, room, template, hire, breakfast } = TO_PROPOSE;
  await db.insert(enquiries).values({
    id: enquiryId, venueId: VENUE_ID, spaceId: room.id, roomChosen: true, name, email, guestName: name, guestEmail: email, state: "submitted",
    eventType: "wedding", preferredDate: date, estimatedGuests: guests, message: "Could you send us a proposal for our day?", source: "website",
    fixtureSource: JOURNEYS_FIXTURE_SOURCE, createdAt: askedAt, updatedAt: askedAt,
  });
  const lines: readonly ProposalTemplateLine[] = [
    { kind: "price_list", pricingRuleId: hire.ruleId, name: nameOfFullDay(room), ruleType: "flat_rate", quantity: 1 },
    { kind: "price_list", pricingRuleId: breakfast.ruleId, name: breakfast.name, ruleType: "per_head", quantity: null },
  ];
  await db.insert(proposalTemplates).values({
    id: template.id, venueId: VENUE_ID, spaceId: room.id, occasion: "wedding", name: template.name, message: template.message, lines,
    createdBy: PEOPLE.manager.id, updatedBy: PEOPLE.manager.id, ...madeAt("2026-11-02T09:00:00Z"),
  });
}

/** Job 11. Elaine Murray is to be married at the venue in June 2032, and her deal is still open. Nothing is written down about her yet. */
async function seedWhoIsWrittenAbout(db: Database): Promise<void> {
  const { name, contactId, deal, namesake } = WRITTEN_ABOUT;
  await db.insert(contacts).values([
    { id: contactId, venueId: VENUE_ID, name, email: "elaine.murray@example.test", ...madeAt("2026-11-02T10:00:00Z") },
    { id: namesake.contactId, venueId: VENUE_ID, name: namesake.name, email: "ross.murray@example.test", ...madeAt("2025-06-04T11:00:00+01:00") },
  ]);
  await db.insert(opportunities).values({
    id: deal.id, venueId: VENUE_ID, title: deal.title, primaryContactId: contactId, ownerUserId: PEOPLE.sales.id, stage: "qualified",
    eventType: deal.occasion, preferredDate: deal.date, guestCount: 100, estimatedValueMinor: 390_000, ...madeAt("2026-11-02T10:05:00Z"),
  });
}

/** Job 21. The deal the dinner came from, won, with the client as its person: the one place their address is written down. */
async function seedTheDealBehindTheDinner(db: Database): Promise<void> {
  const { contactId, opportunityId, title, clientName: name, clientEmail: email, day, guestCount, occasion, acceptedTotalMinor } = LET_IN;
  await db.insert(contacts).values({ id: contactId, venueId: VENUE_ID, name, email, ...madeAt("2026-11-12T10:00:00Z") });
  await db.insert(opportunities).values({
    id: opportunityId, venueId: VENUE_ID, title, primaryContactId: contactId, ownerUserId: PEOPLE.sales.id, stage: "won", eventType: occasion,
    preferredDate: day, guestCount, estimatedValueMinor: acceptedTotalMinor, closedAt: new Date("2026-11-25T10:05:00Z"), ...madeAt("2026-11-12T10:05:00Z"),
  });
}

/** Job 12. The dinner dance as it was asked for, and the deal it became. */
async function seedWhoAskedForTheDinnerDance(db: Database, day: string): Promise<void> {
  const { enquiryId, contactId, dealId, title, clientName: name, clientEmail: email, expected } = FINAL_NUMBERS;
  await db.insert(enquiries).values({
    id: enquiryId, venueId: VENUE_ID, spaceId: ROOMS.assemblyHall.id, roomChosen: true, name, email, guestName: name, guestEmail: email,
    state: "approved", eventType: "dinner dance", preferredDate: day, estimatedGuests: expected, source: "website",
    fixtureSource: JOURNEYS_FIXTURE_SOURCE, ...madeAt("2026-10-05T10:00:00+01:00"),
  });
  await db.insert(contacts).values({ id: contactId, venueId: VENUE_ID, name, email, sourceEnquiryId: enquiryId, ...madeAt("2026-10-05T14:00:00+01:00") });
  await db.insert(opportunities).values({
    id: dealId, venueId: VENUE_ID, title, primaryContactId: contactId, sourceEnquiryId: enquiryId, ownerUserId: PEOPLE.sales.id, stage: "won",
    eventType: "dinner dance", preferredDate: day, guestCount: expected, estimatedValueMinor: 600_000, closedAt: new Date("2026-10-20T15:00:00+01:00"),
    ...madeAt("2026-10-05T14:05:00+01:00"),
  });
}

/**
 * Job 12. The event's own number, which its deal and its enquiry hold too; a
 * layout approved with it; a proposal for the extras, with nothing on it yet;
 * and the departments the venue tells, which nobody has told this one.
 */
async function seedTheFinalNumbers(db: Database, eventId: string): Promise<void> {
  const { enquiryId, dealId, configurationId, proposalId, title, expected, departments } = FINAL_NUMBERS;
  await db.update(events).set({ guestCount: expected, headcountExpected: expected }).where(eq(events.id, eventId));
  await db.update(enquiries).set({ eventId }).where(eq(enquiries.id, enquiryId));
  await db.update(opportunities).set({ eventId }).where(eq(opportunities.id, dealId));
  await db.insert(proposals).values({
    id: proposalId, venueId: VENUE_ID, opportunityId: dealId, enquiryId, eventId, title: `${title}, extras`, status: "draft",
    createdBy: PEOPLE.sales.id, ...madeAt("2026-11-02T11:00:00Z"),
  });
  await db.insert(configurations).values({
    id: configurationId, spaceId: ROOMS.assemblyHall.id, venueId: VENUE_ID, userId: PEOPLE.staff.id, name: title, layoutStyle: "dinner-rounds",
    guestCount: expected, ...madeAt("2026-11-10T10:00:00Z"),
  });
  await db.insert(eventConfigurationLinks).values({ eventId, configurationId, linkType: "source_configuration" });
  const { snapshot } = await createSnapshot(db, { configId: configurationId, createdBy: PEOPLE.staff.id, baseUrl: JOURNEYS_WEB_ORIGIN });
  await approveSnapshot(db, snapshot.id, PEOPLE.manager.id);
  await db.insert(venueNumbersTold).values({ venueId: VENUE_ID, departments, revision: 1, changedBy: PEOPLE.manager.id });
}

/**
 * Job 18. Today's dinner is the client's: a plan of the hall on their own
 * account, linked to its event as claiming it would link it, and the client let
 * in to the event's page, as the office lets a client in. Nothing is in the
 * plan, and it puts nothing in the Diary, so jobs 16 and 17 read the same day.
 */
async function seedTheClientsOwnEvent(db: Database, eventId: string): Promise<void> {
  const configurationId = id(91);
  await db.insert(configurations).values({
    id: configurationId, spaceId: ROOMS.assemblyHall.id, venueId: VENUE_ID, userId: PEOPLE.client.id, name: "Stewart anniversary dinner",
    layoutStyle: "dinner-rounds", ...madeAt("2026-11-20T18:30:00Z"),
  });
  await db.insert(eventConfigurationLinks).values({ eventId, configurationId, linkType: "source_configuration" });
  const letInAt = new Date("2026-11-20T18:45:00Z");
  await db.insert(eventParticipants).values({
    eventId, venueId: VENUE_ID, email: PEOPLE.client.email.toLowerCase(), name: PEOPLE.client.name, part: "client",
    userId: PEOPLE.client.id, takenUpAt: letInAt, origin: "staff", addedBy: PEOPLE.sales.id, addedAt: letInAt,
  });
}

/**
 * The day of job 13's event: the one after the day the Day Board opens on, which
 * begins at midnight here, because this venue has set no hour of its own. One
 * press takes the board there.
 */
export function dayOfTheChangedLine(nowMs: number): string {
  return addRotaDays(rotaLocalDate(nowMs, VENUE_TIME_ZONE), 1);
}

/**
 * Job 13. A layout of the hall with twelve tables, linked to its event and
 * approved as the office approves one: a version is made of it as it stands,
 * and that version is approved.
 */
async function seedTheApprovedSheet(db: Database, eventId: string): Promise<void> {
  const { configurationId, tableId, title, line } = APPROVED_SHEET;
  await db.insert(assetDefinitions).values({ id: tableId, name: line.name, category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75" });
  await db.insert(configurations).values({
    id: configurationId, spaceId: ROOMS.assemblyHall.id, venueId: VENUE_ID, userId: PEOPLE.staff.id, name: title, layoutStyle: "dinner-rounds",
    guestCount: 120, ...madeAt("2026-11-23T10:00:00Z"),
  });
  // Two rows of six, clear of every wall, so that the sheet has them on one line.
  await db.insert(placedObjects).values(Array.from({ length: line.quantity }, (_, index) => ({
    configurationId, assetDefinitionId: tableId, positionX: String((index % 6) * 2 - 5), positionY: "0", positionZ: index < 6 ? "-1.2" : "1.2",
    metadata: {}, coordinateWriteToken: randomUUID(),
  })));
  await db.insert(eventConfigurationLinks).values({ eventId, configurationId, linkType: "source_configuration" });
  const { snapshot } = await createSnapshot(db, { configId: configurationId, createdBy: PEOPLE.staff.id, baseUrl: JOURNEYS_WEB_ORIGIN });
  await approveSnapshot(db, snapshot.id, PEOPLE.manager.id);
}

/** When a seeded hold is decided: the time asked for, or its start when that
 *  comes sooner. The API refuses a hold decided after it has begun. */
export function decidedBy(startsAt: Date, wishedMs: number): Date {
  return new Date(Math.min(wishedMs, startsAt.getTime()));
}

/** The quarter of an hour the stack is started in: what today's records are anchored on. */
const anchorOf = (nowMs: number): number => Math.floor(nowMs / QUARTER_HOUR_MS) * QUARTER_HOUR_MS;

/**
 * Every record the Diary starts with, under the journey it is for; `today` is
 * what jobs 16, 17, 18 and 20 read. insertBoundBookings writes them, and gives
 * each its event.
 */
export function diaryRows(nowMs: number) {
  // A hold always carries a decision date, an owner and a dated next action, as the API requires of one.
  const held = (decisionAt: Date, owner: JourneyPerson, nextAction: string): Pick<BookingInsert, "rank" | "decisionAt" | "ownerUserId" | "nextAction" | "nextActionDueAt"> =>
    ({ rank: 1, decisionAt, ownerUserId: owner.id, nextAction, nextActionDueAt: new Date(decisionAt.getTime() - 2 * DAY_MS) });
  const base = { venueId: VENUE_ID, createdBy: PEOPLE.admin.id, fixtureSource: JOURNEYS_FIXTURE_SOURCE } as const;

  // Job 3. Saturday 14 June 2031 (British Summer Time): the hall confirmed, the Garden Room held, the Library free.
  const dateConfirmed = {
    ...base, id: id(31), spaceId: ROOMS.assemblyHall.id, kind: "ink", title: "Fraser wedding", eventType: "wedding",
    startsAt: new Date("2031-06-14T13:00:00+01:00"), endsAt: new Date("2031-06-14T23:00:00+01:00"),
  } satisfies BookingInsert;
  const dateHold = {
    ...base, id: id(32), spaceId: ROOMS.gardenRoom.id, kind: "hold", title: "Lindsay dinner", eventType: "dinner",
    startsAt: new Date("2031-06-14T18:00:00+01:00"), endsAt: new Date("2031-06-14T23:00:00+01:00"),
    ...held(new Date("2031-05-30T12:00:00+01:00"), PEOPLE.sales, "Ring the client about numbers"),
  } satisfies BookingInsert;

  // Job 5. A hold from 12:00 to 17:00 by the venue's clock, on another day of this week. A stack started in the last
  // minutes of a Sunday can be read on the Monday after, when the Diary opens on the next week: start it again.
  const movedDay = dayOfTheMovedHold(nowMs);
  const movedHold = {
    ...base, id: id(33), spaceId: ROOMS.gardenRoom.id, kind: "hold", title: "Hartley reception", eventType: "reception",
    startsAt: new Date(rotaInstant(movedDay, 12 * 60, VENUE_TIME_ZONE)), endsAt: new Date(rotaInstant(movedDay, 17 * 60, VENUE_TIME_ZONE)),
    ...held(decidedBy(new Date(rotaInstant(movedDay, 12 * 60, VENUE_TIME_ZONE)), nowMs + 5 * DAY_MS), WHO_DOES.job5, "Send the menu choices"),
  } satisfies BookingInsert;

  // Jobs 16, 17 and 20. Today, whatever day the stack is started on: a dinner under way in the hall and a hold later
  // in the Garden Room. Both span the present, so they are on today's board wherever the venue's day begins.
  const anchor = anchorOf(nowMs);
  const todayConfirmed = {
    ...base, id: id(34), spaceId: ROOMS.assemblyHall.id, kind: "ink", title: "Stewart anniversary dinner", eventType: "dinner",
    startsAt: new Date(anchor - HOUR_MS), endsAt: new Date(anchor + 5 * HOUR_MS),
  } satisfies BookingInsert;
  const todayHold = {
    ...base, id: id(35), spaceId: ROOMS.gardenRoom.id, kind: "hold", title: "Guild committee meeting", eventType: "meeting",
    startsAt: new Date(anchor - HOUR_MS), endsAt: new Date(anchor + 3 * HOUR_MS),
    ...held(decidedBy(new Date(anchor - HOUR_MS), anchor + 7 * DAY_MS), PEOPLE.sales, "Confirm the room layout"),
  } satisfies BookingInsert;

  // Job 10. The client's two functions, each booked from the enquiry that asked for it: one past, one to come.
  const clientDinner = {
    ...base, id: HISTORY.dinnerBooking.id, spaceId: ROOMS.library.id, enquiryId: HISTORY.dinnerEnquiry.id, kind: "ink",
    title: "Drummond anniversary dinner", eventType: "dinner", ...madeAt("2025-03-10T12:00:00Z"),
    startsAt: new Date("2025-09-20T18:00:00+01:00"), endsAt: new Date("2025-09-20T23:00:00+01:00"),
  } satisfies BookingInsert;
  const clientWedding = {
    ...base, id: HISTORY.weddingBooking.id, spaceId: ROOMS.assemblyHall.id, enquiryId: HISTORY.weddingEnquiry.id, kind: "ink",
    title: "Drummond wedding", eventType: "wedding", ...madeAt("2026-11-26T09:00:00Z"),
    startsAt: new Date("2031-08-30T14:00:00+01:00"), endsAt: new Date("2031-08-31T00:30:00+01:00"),
  } satisfies BookingInsert;

  // Job 9. Saturday 15 November 2031, on no other journey's day: two holds on the Garden Room.
  const paidFor = {
    ...base, id: id(81), spaceId: ROOMS.gardenRoom.id, kind: "hold", title: PAID_FOR.title, eventType: "anniversary",
    startsAt: new Date("2031-11-15T18:00:00Z"), endsAt: new Date("2031-11-15T23:30:00Z"),
    ...held(new Date("2031-10-01T12:00:00+01:00"), PEOPLE.admin, "Send the menu choices"),
  } satisfies BookingInsert;
  const alsoHeld = {
    ...base, id: id(82), spaceId: ROOMS.gardenRoom.id, kind: "hold", title: "Rankine ceilidh", eventType: "ceilidh",
    startsAt: new Date("2031-11-15T19:00:00Z"), endsAt: new Date("2031-11-16T00:00:00Z"),
    ...held(new Date("2031-10-01T12:00:00+01:00"), PEOPLE.sales, "Ring the client about the band"), rank: 2,
  } satisfies BookingInsert;

  // Job 12. In five days, from half past six to half past eleven by the venue's clock.
  const danceDay = dayOfTheFinalNumbers(nowMs);
  const dinnerDance = {
    ...base, id: FINAL_NUMBERS.bookingId, spaceId: ROOMS.assemblyHall.id, enquiryId: FINAL_NUMBERS.enquiryId, kind: "ink", title: FINAL_NUMBERS.title,
    eventType: "dinner dance", ...madeAt("2026-10-20T15:05:00+01:00"),
    startsAt: new Date(rotaInstant(danceDay, 18 * 60 + 30, VENUE_TIME_ZONE)), endsAt: new Date(rotaInstant(danceDay, 23 * 60 + 30, VENUE_TIME_ZONE)),
  } satisfies BookingInsert;

  // Job 21. Saturday 27 September 2031, on no other journey's day: a confirmed dinner in the Garden Room.
  const theirDinner = {
    ...base, id: id(92), spaceId: ROOMS.gardenRoom.id, kind: "ink", title: LET_IN.title, eventType: LET_IN.occasion, ...madeAt("2026-11-26T09:00:00Z"),
    startsAt: new Date(`${LET_IN.day}T18:30:00+01:00`), endsAt: new Date(`${LET_IN.day}T23:00:00+01:00`),
  } satisfies BookingInsert;

  // Job 13. The evening after the Day Board's today, in the hall.
  const changedDay = dayOfTheChangedLine(nowMs);
  const silverWedding = {
    ...base, id: id(38), spaceId: ROOMS.assemblyHall.id, kind: "ink", title: APPROVED_SHEET.title, eventType: "anniversary",
    startsAt: new Date(rotaInstant(changedDay, 18 * 60, VENUE_TIME_ZONE)), endsAt: new Date(rotaInstant(changedDay, 23 * 60, VENUE_TIME_ZONE)),
  } satisfies BookingInsert;

  return {
    job3: [dateConfirmed, dateHold], job5: [movedHold], today: [todayConfirmed, todayHold], job10: [clientDinner, clientWedding],
    job9: [paidFor, alsoHeld], job12: [dinnerDance], job13: [silverWedding], job21: [theirDinner],
  } as const;
}

/**
 * Writes the journeys' venue into an empty, migrated database and returns its
 * manifest. `nowMs` is the clock today's records are anchored on.
 */
export async function seedJourneys(db: Database, nowMs: number): Promise<JourneysManifest> {
  await db.insert(venues).values({
    id: VENUE_ID,
    name: "Journey House",
    slug: JOURNEYS_VENUE_SLUG,
    address: "A fixture for the journeys suite; not a real venue",
    timezone: VENUE_TIME_ZONE,
  });

  await db.insert(spaces).values(Object.values(ROOMS).map((room, index) => {
    const outline = rectangle(room.widthM, room.lengthM);
    const box = polygonBoundingBox(outline);
    return {
      id: room.id, venueId: VENUE_ID, name: room.name, slug: room.slug,
      widthM: String(box.widthM), lengthM: String(box.lengthM), heightM: String(room.heightM),
      floorPlanOutline: outline, sortOrder: index,
    };
  }));

  await db.insert(users).values([...Object.values(PEOPLE), ...Object.values(WHO_DOES)].map((one) => ({
    id: one.id, email: one.email, name: one.name, role: one.role, venueId: one.venueId,
  })));

  await db.insert(pricingRules).values([
    ...FULL_DAY.map(({ ruleId, room, pounds }) => ({
      id: ruleId, venueId: VENUE_ID, spaceId: room.id, name: nameOfFullDay(room), type: "flat_rate", amount: String(pounds), currency: "GBP", isActive: true,
    })),
    {
      id: TO_PROPOSE.breakfast.ruleId, venueId: VENUE_ID, name: TO_PROPOSE.breakfast.name, type: "per_head", amount: (TO_PROPOSE.breakfast.pence / 100).toFixed(2),
      currency: "GBP", isActive: true,
    },
  ]);

  // Job 2. For Saturday 14 June 2031 in the Assembly Hall, which is confirmed that day for somebody else.
  const sentAt = new Date(nowMs - DAY_MS);
  await db.insert(enquiries).values({
    id: WAITING.enquiryId, venueId: VENUE_ID, spaceId: ROOMS.assemblyHall.id, name: WAITING.name, email: WAITING.email,
    guestName: WAITING.name, guestEmail: WAITING.email, state: "submitted", eventType: "wedding", preferredDate: ASKED_FOR.job2,
    estimatedGuests: 90, message: "We are getting married and would love to have the evening with you.", source: "website",
    fixtureSource: JOURNEYS_FIXTURE_SOURCE, createdAt: sentAt, updatedAt: sentAt,
  });

  // Job 4. For Saturday 20 September 2031 in the Library, whose Diary is empty that day.
  const askedAt = new Date(nowMs - 2 * DAY_MS);
  await db.insert(enquiries).values({
    id: TO_HOLD.enquiryId, venueId: VENUE_ID, spaceId: TO_HOLD.room.id, roomChosen: true, name: TO_HOLD.name, email: "nairn.abercrombie@example.test",
    guestName: TO_HOLD.name, guestEmail: "nairn.abercrombie@example.test", state: "submitted", eventType: "dinner", preferredDate: TO_HOLD.date,
    estimatedGuests: 24, source: "website", fixtureSource: JOURNEYS_FIXTURE_SOURCE, createdAt: askedAt, updatedAt: askedAt,
  });
  await db.insert(venueHoldRules).values({ venueId: VENUE_ID, ...TO_HOLD.rule, revision: 1, changedBy: PEOPLE.admin.id });

  await seedWhatAProposalIsMadeOf(db, new Date(nowMs - 3 * HOUR_MS));

  await seedTheClientsHistory(db);
  await seedWhoIsWrittenAbout(db);
  await seedTheDeposits(db);
  await seedTheAgreements(db);
  await seedTheDealBehindTheDinner(db);
  // Job 9. The venue asks for the proposal accepted, the agreement signed and the deposit received before it confirms a booking.
  await db.insert(venueConfirmRules).values({
    venueId: VENUE_ID, needsAccepted: true, needsSigned: true, needsDeposit: true, allowsException: false, revision: 1, changedBy: PEOPLE.admin.id,
  });

  // Job 12's host asked for the evening on the website, so the enquiry is there before its booking.
  await seedWhoAskedForTheDinnerDance(db, dayOfTheFinalNumbers(nowMs));
  const {
    job3: [dateConfirmed, dateHold], job5: [movedHold], today: [todayConfirmed, todayHold], job10: [clientDinner, clientWedding],
    job9: [paidFor, alsoHeld], job12: [dinnerDance], job13: [silverWedding], job21: [theirDinner],
  } = diaryRows(nowMs);
  const rows = [dateConfirmed, dateHold, movedHold, todayConfirmed, todayHold, clientDinner, clientWedding, paidFor, alsoHeld, dinnerDance, silverWedding, theirDinner];
  const written = await insertBoundBookings(db, rows);
  if (written.length !== rows.length) throw new Error("The journeys' seed did not write every Diary record");
  const eventOf = (bookingId: string): FiledRecord => {
    const eventId = written.find((row) => row.id === bookingId)?.eventId ?? null;
    if (eventId === null) throw new Error("A booking of the journeys' venue has no event");
    return { kind: "event", id: eventId };
  };
  const amountMinor = await seedAPaidProposal(db, eventOf(paidFor.id).id, PAID_FOR);
  await seedAPaidProposal(db, eventOf(theirDinner.id).id, LET_IN);
  const dinnerToday = eventOf(todayConfirmed.id).id;
  await seedTheClientsOwnEvent(db, dinnerToday);
  const danceEvent = eventOf(dinnerDance.id).id;
  await seedTheFinalNumbers(db, danceEvent);
  await seedTheApprovedSheet(db, eventOf(silverWedding.id).id);
  // Told with the event that the booking was given as it was written, which is what the Diary's pages send back.
  const told = (row: BookingInsert & { readonly id: string }, room: { readonly id: string; readonly name: string }): JourneyBooking =>
    described({ ...row, eventId: eventOf(row.id).id }, room);

  return {
    venue: { id: VENUE_ID, name: "Journey House", slug: JOURNEYS_VENUE_SLUG, timeZone: VENUE_TIME_ZONE },
    rooms: Object.values(ROOMS).map((room) => ({ id: room.id, name: room.name })),
    whoDoes: WHO_DOES,
    people: PEOPLE,
    replyToAnEnquiry: WAITING,
    checkADate: {
      clock: "2031-03-03T10:00:00.000Z",
      date: ASKED_FOR.job2,
      confirmed: told(dateConfirmed, ROOMS.assemblyHall),
      hold: told(dateHold, ROOMS.gardenRoom),
      freeRoom: { id: ROOMS.library.id, name: ROOMS.library.name },
    },
    placeAHold: TO_HOLD,
    moveAHold: { hold: told(movedHold, ROOMS.gardenRoom), moveMinutes: 120 },
    writeAProposal: {
      enquiryId: TO_PROPOSE.enquiryId, name: TO_PROPOSE.name, email: TO_PROPOSE.email, date: TO_PROPOSE.date, guests: TO_PROPOSE.guests, room: TO_PROPOSE.room,
      template: { name: TO_PROPOSE.template.name, message: TO_PROPOSE.template.message },
      lines: PROPOSED_LINES, totalMinor: PROPOSED_LINES.reduce((sum, { quantity, unitAmountMinor }) => sum + quantity * unitAmountMinor, 0),
    },
    today: {
      anchoredAt: new Date(anchorOf(nowMs)).toISOString(),
      confirmed: told(todayConfirmed, ROOMS.assemblyHall),
      hold: told(todayHold, ROOMS.gardenRoom),
      emptyRoom: { id: ROOMS.library.id, name: ROOMS.library.name },
    },
    findAClient: {
      ...CLIENT,
      history: { ...HISTORY, dinnerEvent: eventOf(clientDinner.id), weddingEvent: eventOf(clientWedding.id) },
      namesake: NAMESAKE,
    },
    recordAnAgreement: { ...AGREEMENTS, terms: TERMS, notSigned: Object.keys(DEPOSITS).length + 1 },
    recordADeposit: { ...DEPOSITS, notOnRecord: Object.keys(DEPOSITS).length + 2 },
    confirmABooking: {
      ready: told(paidFor, ROOMS.gardenRoom), clientName: PAID_FOR.clientName, proposalId: PAID_FOR.proposalId, acceptedVersion: 1, amountMinor,
      alsoHeld: told(alsoHeld, ROOMS.gardenRoom),
    },
    writeANote: WRITTEN_ABOUT,
    finalNumbers: {
      dinner: { ...told(dinnerDance, ROOMS.assemblyHall), eventId: danceEvent }, day: dayOfTheFinalNumbers(nowMs), enquiryId: FINAL_NUMBERS.enquiryId, dealId: FINAL_NUMBERS.dealId,
      proposalId: FINAL_NUMBERS.proposalId, configurationId: FINAL_NUMBERS.configurationId, expected: FINAL_NUMBERS.expected,
      departments: FINAL_NUMBERS.departments,
    },
    changeALine: { booking: told(silverWedding, ROOMS.assemblyHall), configurationId: APPROVED_SHEET.configurationId, line: APPROVED_SHEET.line },
    answerAClient: { eventId: dinnerToday },
    letAClientIn: { proposalId: LET_IN.proposalId, dinner: told(theirDinner, ROOMS.gardenRoom) },
  };
}
