import type { Page, Route } from "@playwright/test";
import {
  EVENT_NUMBERS_CHANGED_SINCE_SEEN, EVENT_NUMBER_FIELDS, EventDayOpsBoardSchema, EventNumbersReadingSchema, EventNumbersWrittenSchema, UpdateEventSchema,
  eventNumbersChangedSinceSeen, type CalendarBookingEntry, type EventNumbers,
} from "@omnitwin/types";
import type { Enquiry } from "../../src/api/enquiries.js";
import type { PipelineOpportunity } from "../../src/api/crm.js";
import { nobodyNamed } from "./numbers-seen.js";

// ---------------------------------------------------------------------------
// One wedding, held as the API holds it: an event with its three numbers, and
// the deal, the enquiry, the booking and the part of the day that go with it.
// Every page reads the same world, and a change is refused, written and carried
// by the shared rules the real route uses (updateEventCore), so what a page
// shows afterwards is what it read and not what a test told it.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const id = (n: number): string => `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const WEDDING = { event: id(1), deal: id(2), enquiry: id(3), booking: id(4), dinner: id(5) } as const;
const VENUE = id(10), HALL = id(11), ME = id(12), PROPOSAL = id(13), EVENING = id(14);
export const NOW = "2026-10-06T09:00:00.000Z";
const STARTS = "2027-05-14T12:00:00.000Z", ENDS = "2027-05-14T22:00:00.000Z";
const HALL_FACTS = {
  id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
  spaces: [{ id: HALL, venueId: VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }],
};

export interface GuestNumbersWorld {
  numbers: EventNumbers;
  /** What each PATCH of the event sent. */
  readonly changes: unknown[];
  /** The next change is written and its answer lost, or lost on its way there. */
  nextAnswer: "arrives" | "lost" | "never sent";
  /** A colleague gives the event this number: the deal, the enquiry and Dinner take it too. */
  readonly colleagueGives: (expected: number) => void;
}

export async function serveWedding(page: Page, role: "staff" | "hallkeeper" | "admin" = "staff"): Promise<GuestNumbersWorld> {
  const world: GuestNumbersWorld = {
    numbers: { headcountExpected: 120, headcountGuaranteed: 100, headcountSetFor: null }, changes: [], nextAnswer: "arrives",
    colleagueGives: (expected) => {
      world.numbers = { ...world.numbers, headcountExpected: expected };
      Object.assign(guests, { deal: expected, enquiry: expected, dinner: expected });
    },
  };
  const guests = { deal: 120 as number | null, enquiry: 120 as number | null, dinner: 120 as number | null };
  let writtenAt = NOW;

  const event = () => ({
    id: WEDDING.event, venueId: VENUE, createdBy: null, name: "Sinclair wedding", eventType: "wedding", status: "confirmed", startsAt: STARTS, endsAt: ENDS,
    guestCount: world.numbers.headcountExpected ?? 0, clientName: "Anna Sinclair", notes: null, createdAt: NOW, updatedAt: writtenAt,
  });
  const deal = (): PipelineOpportunity => ({
    id: WEDDING.deal, venueId: VENUE, clientAccountId: null, primaryContactId: null, sourceEnquiryId: WEDDING.enquiry, ownerUserId: ME, title: "Sinclair wedding",
    stage: "negotiation", eventType: "wedding", preferredDate: "2027-05-14", guestCount: guests.deal, estimatedValueMinor: 1_840_000, currency: "GBP",
    nextAction: "Agree the menu", nextActionDueAt: "2026-10-08T11:00:00.000Z", createdAt: NOW, updatedAt: writtenAt, closedAt: null, deletedAt: null,
    contactName: "Anna Sinclair", eventId: WEDDING.event,
  });
  const enquiry = (): Enquiry => ({
    id: WEDDING.enquiry, venueId: VENUE, spaceId: HALL, configurationId: null, userId: null, guestEmail: "anna@example.test", guestPhone: null, guestName: "Anna Sinclair",
    state: "approved", name: "Anna Sinclair", email: "anna@example.test", preferredDate: "2027-05-14", eventType: "wedding", estimatedGuests: guests.enquiry,
    message: "We would love the Grand Hall.", createdAt: NOW, updatedAt: writtenAt, eventId: WEDDING.event,
  });
  const booking = (): CalendarBookingEntry => ({
    entryType: "booking", id: WEDDING.booking, spaceId: HALL, kind: "ink", status: "active", state: "ink", title: "Sinclair wedding", eventType: "wedding",
    startsAt: STARTS, endsAt: ENDS, rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
    eventId: WEDDING.event, seriesId: null, eventName: "Sinclair wedding", clientName: "Anna Sinclair", guestCount: world.numbers.headcountExpected ?? 0,
  });
  const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });

  const change = async (route: Route): Promise<void> => {
    if (world.nextAnswer === "never sent") {
      world.nextAnswer = "arrives";
      return route.abort("connectionreset");
    }
    const body: unknown = route.request().postDataJSON();
    world.changes.push(body);
    const { seen = {}, ...given } = UpdateEventSchema.parse(body);
    const fields = eventNumbersChangedSinceSeen(world.numbers, seen, given);
    if (fields.length > 0) {
      return route.fulfill({ status: 409, json: { error: "These numbers have changed since they were shown.", code: EVENT_NUMBERS_CHANGED_SINCE_SEEN, details: { fields, numbers: world.numbers } } });
    }
    const was = world.numbers.headcountExpected;
    world.numbers = { ...world.numbers, ...Object.fromEntries(EVENT_NUMBER_FIELDS.filter((field) => given[field] !== undefined).map((field) => [field, given[field]])) };
    const now = world.numbers.headcountExpected;
    const copy = (record: string, held: number | null) => (now === null || held === now ? [] : [{ id: record, was: held, now }]);
    const carried = {
      deal: copy(WEDDING.deal, guests.deal)[0] ?? null,
      enquiries: copy(WEDDING.enquiry, guests.enquiry),
      phases: was !== now && guests.dinner === was ? [{ id: WEDDING.dinner, name: "Dinner", was, now }] : [],
    };
    if (now !== null) { guests.deal = now; guests.enquiry = now; }
    if (guests.dinner === was) guests.dinner = now;
    writtenAt = new Date(Date.parse(writtenAt) + 60_000).toISOString();
    if (world.nextAnswer === "lost") {
      world.nextAnswer = "arrives";
      return route.abort("connectionreset");
    }
    return route.fulfill({ json: { data: event(), numbers: EventNumbersWrittenSchema.parse({ ...world.numbers, carried }) } });
  };

  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ seededRole, venueId, userId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: userId, email: "catherine@example.test", role: seededRole, platformRole: "none", venueId, name: "Catherine Tait" }, writable: false,
    });
    window.localStorage.setItem(`venviewer:diary-welcome-seen:${userId}`, "1");
  }, { seededRole: role, venueId: VENUE, userId: ME });

  const answers: Readonly<Record<string, (route: Route, url: URL) => Promise<void>>> = {
    "/venues": (route) => json(route, [HALL_FACTS]),
    [`/venues/${VENUE}`]: (route) => json(route, HALL_FACTS),
    [`/venues/${VENUE}/turnaround-rules`]: (route) => json(route, { rules: [], rooms: [{ id: HALL, name: "Grand Hall" }], eventTypes: ["wedding"] }),
    "/notifications/unread-count": (route) => json(route, { unread: 0 }),
    "/crm/pipeline": (route) => json(route, {
      opportunities: [deal()], todayTasks: [], stageCounts: { negotiation: 1 }, stageValues: { negotiation: 1_840_000 }, due: { overdue: 0, today: 0 },
      pipelineValueMinor: 1_840_000, currency: "GBP", page: { total: 1, limit: 50, offset: 0, taskTotal: 0, taskLimit: 50, taskOffset: 0 },
    }),
    [`/opportunities/${WEDDING.deal}`]: (route) => json(route, {
      opportunity: deal(), activities: [], tasks: [], proposals: [], history: [], contact: null, room: "Grand Hall", latestQuote: null,
    }),
    "/enquiries": (route) => route.fulfill({ json: { data: [enquiry()], meta: { total: 1, limit: 20, offset: 0, order: "created_desc" } } }),
    [`/enquiries/${WEDDING.enquiry}`]: (route) => json(route, enquiry()),
    [`/enquiries/${WEDDING.enquiry}/history`]: (route) => json(route, []),
    "/bookings": (route) => json(route, []),
    "/calendar": (route, url) => {
      const from = url.searchParams.get("from") ?? NOW, to = url.searchParams.get("to") ?? NOW;
      return json(route, {
        venueId: VENUE, range: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
        rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
        entries: Date.parse(STARTS) < Date.parse(to) && Date.parse(ENDS) > Date.parse(from) ? [booking()] : [],
        conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Every gap is covered." } } },
        turnaroundRules: [], decisionsDue: { holds: [], total: 0 }, nextActionsDue: { holds: [], total: 0 }, contested: { dates: [], total: 0 },
      });
    },
    [`/events/${WEDDING.event}/ops-board`]: (route) => json(route, EventDayOpsBoardSchema.parse({
      event: event(), phases: [], handoffPack: null, assignments: [], issues: [], statusUpdates: [],
      setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 }, supplierArrivals: [], escalationNotes: [],
      changesSinceLastHandoff: { handoffPackId: null, summary: "No handoff yet.", added: [], removed: [], changed: [], currentSnapshotHash: null, previousSnapshotHash: null },
      sourceStatus: "missing_handoff",
    })),
    [`/events/${WEDDING.event}/change-feed`]: (route) => json(route, []),
    [`/events/${WEDDING.event}/changes-awaiting-acknowledgement`]: (route) => json(route, []),
    [`/events/${WEDDING.event}/change-acknowledgements`]: (route) => json(route, []),
    [`/events/${WEDDING.event}/numbers`]: (route) => json(route, EventNumbersReadingSchema.parse({
      numbers: world.numbers,
      follows: {
        deal: { id: WEDDING.deal, name: "Sinclair wedding", guests: guests.deal },
        enquiries: [{ id: WEDDING.enquiry, name: "Anna Sinclair", guests: guests.enquiry }],
        phases: guests.dinner === null || guests.dinner === world.numbers.headcountExpected ? [{ id: WEDDING.dinner, name: "Dinner", guests: guests.dinner }] : [],
      },
      keeps: {
        phases: [{ id: EVENING, name: "Evening guests", guests: 180 }],
        proposals: [{ id: PROPOSAL, name: "Sinclair wedding", guests: 120, version: 2 }],
        layouts: [],
      },
    })),
    [`/events/${WEDDING.event}/numbers-seen`]: (route) => json(route, nobodyNamed(0, {
      numbers: world.numbers, floor: world.changes.length === 0 ? { state: "not_asked" } : { state: "asked", since: writtenAt },
    })),
    [`/events/${WEDDING.event}`]: change,
  };
  await page.route(`${API}/**`, (route) => {
    const url = new URL(route.request().url());
    const answer = answers[url.pathname];
    if (answer !== undefined) return answer(route, url);
    if (url.pathname.startsWith("/notifications")) return json(route, []);
    return route.fulfill({ status: 404, json: { error: `Not in this fixture: ${url.pathname}`, code: "NOT_FOUND" } });
  });
  await page.routeWebSocket(`${API.replace(/^http/u, "ws")}/ws/diary`, (ws) => {
    ws.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as { type: string };
      if (message.type === "auth") ws.send(JSON.stringify({ type: "hello", venueId: VENUE, presence: [{ userId: ME, name: "Catherine Tait", role }] }));
    });
  });
  return world;
}
