// ---------------------------------------------------------------------------
// What server.mjs answers in the API's place. Every person, booking and price
// here is made up, and none of it goes anywhere but a page being timed: enough
// of each desk's day for its page to have real rows to draw, and "not found"
// for anything else, which the pages already bear. When a page asks for more
// than it did, the run says so (measure.mjs lists what was not answered).
// ---------------------------------------------------------------------------

import { TRADES_HALL_ROOMS } from "@omnitwin/types";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const midnight = new Date().setUTCHours(0, 0, 0, 0);
/** Today's dinner has been going for an hour whenever this runs: a board folds a finished function away. */
const dinnerAt = midnight + Math.max(0, new Date().getUTCHours() - 1) * HOUR;
const iso = (ms) => new Date(ms).toISOString();
const date = (ms) => iso(ms).slice(0, 10);
const id = (block, n) => `${String(block)}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const many = (count, make) => Array.from({ length: count }, (_, n) => make(n));

export const STAFF = "00000000-0000-4000-8000-000000009791";
export const VENUE_ID = "20000000-0000-4000-8000-000000000002";
export const EVENT = id(6, 1);
export const LAYOUT = id(7, 1);

const ROOMS = [
  ["Grand Hall", "grand-hall", "21.14", "10.59"],
  ["Saloon", "saloon", "12", "8"],
  ["Reception Room", "reception-room", "13", "9"],
  ["Robert Adam Room", "robert-adam-room", "9.7", "5.6"],
  ["North Gallery", "north-gallery", "10", "5"],
  ["South Gallery", "south-gallery", "10", "5"],
].map(([name, slug, widthM, lengthM], n) => ({ id: id(3, n + 1), name, slug, widthM, lengthM }));

/** The planner draws the modelled hall, with its photographs, for the recorded floor alone (isRecordedGrandHall). */
const RECORDED_HALL = { heightM: "7", floorPlanOutline: TRADES_HALL_ROOMS.find((room) => room.slug === "grand-hall").floorPlanOutline };
const PLAIN_ROOM = { heightM: "6", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 0, y: 8 }] };

const VENUE = {
  id: VENUE_ID, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street, Glasgow",
  logoUrl: null, brandColour: null, timezone: "Europe/London",
  spaces: ROOMS.map((room) => ({ ...room, venueId: VENUE_ID, ...(room.slug === "grand-hall" ? RECORDED_HALL : PLAIN_ROOM) })),
};

/** A visitor's new plan, as making it is answered and as it is read again: the hall, empty. */
const NEW_PLAN = {
  id: id(9, 1), spaceId: ROOMS[0].id, venueId: VENUE_ID, userId: null, name: "New layout", isPublicPreview: true, revision: 1,
  objects: [], notesIncluded: true,
};

const PEOPLE = [
  "Elaine Fraser", "Iain Robertson", "Ailsa Henderson", "Fiona MacDonald", "Kirsty Campbell", "Calum Stewart", "Morag Sinclair",
  "Ewan Paterson", "Isla Murray", "Rory Drummond", "Catriona Ross", "Hamish Reid", "Eilidh Grant", "Struan Kerr", "Mairi Boyd",
  "Angus Lennox", "Shona Muir", "Gregor Walls", "Una Baird", "Fergus Orr",
];
const KINDS = ["wedding", "dinner", "conference", "ceilidh"];
const person = (n) => PEOPLE[n % PEOPLE.length];
const kind = (n) => KINDS[n % KINDS.length];

const ENQUIRIES = many(20, (n) => ({
  id: id(1, n + 1), venueId: VENUE_ID, spaceId: ROOMS[n % ROOMS.length].id, configurationId: null, userId: null,
  guestEmail: `guest${String(n)}@example.test`, guestPhone: null, guestName: person(n), name: person(n), email: `guest${String(n)}@example.test`,
  state: ["submitted", "under_review", "approved"][n % 3], preferredDate: date(midnight + (40 + n * 9) * DAY),
  eventType: kind(n), estimatedGuests: 60 + n * 7, message: "Could you tell us whether the date is free, and what the hall holds for dinner?",
  source: "walkthrough", roomChosen: true, createdAt: iso(Date.now() - n * 9 * HOUR), updatedAt: iso(Date.now() - n * 9 * HOUR),
}));

/** One page of them, in the state asked for: a question that only counts asks for one row. */
function enquiries({ searchParams }) {
  const states = (searchParams.get("status") ?? searchParams.get("states") ?? "").split(",").filter((state) => state !== "");
  const [limit, offset] = [Number(searchParams.get("limit") ?? 20), Number(searchParams.get("offset") ?? 0)];
  const rows = ENQUIRIES.filter((enquiry) => states.length === 0 || states.includes(enquiry.state));
  return { data: rows.slice(offset, offset + limit), meta: { total: rows.length, limit, offset, order: "created_desc" } };
}

const CLIENTS = ENQUIRIES.slice(0, 10).map((enquiry) => ({
  id: enquiry.id, state: "submitted", name: enquiry.name, email: enquiry.email, guestEmail: enquiry.email, guestPhone: null,
  guestName: enquiry.name, userId: null, eventType: enquiry.eventType, preferredDate: enquiry.preferredDate, createdAt: enquiry.createdAt, leadId: null,
}));

const PROPOSALS = many(24, (n) => ({
  id: id(8, n + 1), venueId: VENUE_ID, opportunityId: null, enquiryId: null, configurationId: null, title: `${person(n)} ${kind(n)} proposal`,
  status: ["changes_requested", "draft", "sent", "accepted"][Math.floor(n / 6)], currentVersion: 1, shareCode: null,
  sentAt: n < 6 ? null : iso(midnight - n * DAY), createdBy: STAFF, createdAt: iso(midnight - 30 * DAY), updatedAt: iso(midnight - n * DAY), deletedAt: null,
  dealTitle: null, clientName: person(n), eventDate: date(midnight + (60 + n * 5) * DAY), guestCount: 80 + n * 4, eventType: kind(n),
  latestTotalMinor: 440_000 + n * 21_000, latestCurrency: "GBP", linkOpenedAt: null, sentVersion: null, lastSentAt: null, hasLink: false, linkOpen: false,
}));

const DEALS = many(16, (n) => ({
  id: id(9, n + 1), venueId: VENUE_ID, clientAccountId: null, primaryContactId: null, sourceEnquiryId: null, ownerUserId: null,
  title: `${kind(n)}: ${person(n)}`, stage: ["new", "qualified", "proposal_sent", "negotiating"][n % 4], eventType: kind(n),
  preferredDate: date(midnight + (50 + n * 6) * DAY), guestCount: 90 + n, estimatedValueMinor: 500_000, currency: "GBP",
  nextAction: "Send the revised menu", nextActionDueAt: null, createdAt: iso(midnight - 20 * DAY), updatedAt: iso(midnight - 3 * DAY), closedAt: null, deletedAt: null,
}));

/** A Diary half full: three of the six rooms a day, and all six today, where the Chamber dinner has the layout the sheet draws. */
function calendar(url) {
  const from = Date.parse(url.searchParams.get("from") ?? iso(midnight));
  const to = Date.parse(url.searchParams.get("to") ?? iso(midnight + DAY));
  const entries = [];
  for (let day = Math.floor(from / DAY); day * DAY < to; day += 1) {
    const today = day * DAY === midnight;
    for (const [room, { id: spaceId }] of ROOMS.entries()) {
      const startsAt = (today ? dinnerAt : day * DAY + 12 * HOUR) + room * HOUR;
      const endsAt = startsAt + 5 * HOUR;
      if ((!today && (day + room) % 2 === 1) || startsAt >= to || endsAt <= from) continue;
      const theDinner = today && room === 0;
      const hold = room % 3 === 2;
      entries.push({
        entryType: "booking", id: id(5, day * 10 + room), spaceId, kind: hold ? "hold" : "ink", state: hold ? "hold" : "ink", status: "active",
        title: theDinner ? "Chamber dinner" : `${person(day + room).split(" ")[1]} ${kind(day + room)}`, eventType: kind(day + room),
        startsAt: iso(startsAt), endsAt: iso(endsAt), rank: hold ? 1 : null, jointFlag: false, decisionAt: hold ? iso(startsAt - 20 * DAY) : null,
        ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: theDinner ? EVENT : null, seriesId: null, guestCount: 120,
      });
    }
  }
  return {
    venueId: VENUE_ID, range: { from: iso(from), to: iso(to) },
    rooms: ROOMS.map((room, sortOrder) => ({ id: room.id, name: room.name, slug: room.slug, sortOrder })), entries,
    conflicts: { conflicts: [], checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Every gap is covered by a turnaround rule." },
    } },
    turnaroundRules: [], decisionsDue: { holds: [], total: 0 }, nextActionsDue: { holds: [], total: 0 }, contested: { dates: [], total: 0 },
  };
}

const DINNER = {
  event: {
    id: EVENT, venueId: VENUE_ID, createdBy: null, name: "Chamber dinner", eventType: "dinner", status: "ready_for_ops",
    startsAt: iso(dinnerAt), endsAt: iso(dinnerAt + 5 * HOUR), guestCount: 120, clientName: null, notes: null,
    createdAt: iso(midnight - 9 * DAY), updatedAt: iso(midnight - 9 * DAY),
  },
  phases: [], scenarios: [], layoutVariants: [], phaseLayoutSnapshots: [],
  configurationLinks: [{
    id: id(8, 900), eventId: EVENT, configurationId: LAYOUT, layoutVariantId: null, linkType: "source_configuration", createdAt: iso(midnight - 9 * DAY),
  }],
};

const sheetPhase = (phase, zone, name, category, qty) => ({
  phase, zones: [{ zone, rows: [{ key: `${phase}|${zone}|${name}|0`, name, category, qty, afterDepth: 0, isAccessory: false, notes: "" }] }],
});
const SHEET = {
  venue: { name: VENUE.name, address: VENUE.address, logoUrl: null, timezone: VENUE.timezone },
  space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
  config: { id: LAYOUT, name: "Annual Gala", layoutStyle: "dinner-banquet", guestCount: 120 },
  timing: null, instructions: null,
  phases: [
    sheetPhase("structure", "North wall", "Stage Platform", "stage", 1),
    sheetPhase("furniture", "Centre", "6ft Round Table with 10 chairs", "table", 12),
    sheetPhase("dress", "Centre", "Ivory Tablecloth", "decor", 12),
  ],
  totals: {
    entries: [
      { name: "6ft Round Table with 10 chairs", category: "table", qty: 12 },
      { name: "Ivory Tablecloth", category: "decor", qty: 12 },
      { name: "Stage Platform", category: "stage", qty: 1 },
    ],
    totalRows: 3, totalItems: 25,
  },
  diagramUrl: null, webViewUrl: `https://site.localhost/hallkeeper/${LAYOUT}`, generatedAt: iso(midnight), approval: null,
};

/** Nobody on the week's rota, and no draft to tell of. */
function rotaWeek({ searchParams }) {
  const from = Date.parse(searchParams.get("start") ?? date(midnight));
  return {
    venueId: VENUE_ID, timeZone: VENUE.timezone, weekStart: date(from), from: iso(from), to: iso(from + 7 * DAY), access: "read",
    people: [], records: [], shifts: [], unavailability: [], rooms: [], accounts: [],
  };
}

const venuePath = `/venues/${VENUE_ID}`;
const empty = () => ({ data: [] });
/** Each address the pages read, and the body it is answered with. */
const ANSWERS = {
  "/venues": () => ({ data: [VENUE] }),
  [venuePath]: () => ({ data: VENUE }),
  [`${venuePath}/spaces`]: () => ({ data: VENUE.spaces }),
  ...Object.fromEntries(VENUE.spaces.map((space) => [`${venuePath}/spaces/${space.id}`, () => ({ data: space })])),
  [`/public/configurations/${NEW_PLAN.id}`]: () => ({ data: NEW_PLAN }),
  [`${venuePath}/turnaround-rules`]: () => ({ data: { rules: [], rooms: [], eventTypes: [] } }),
  [`${venuePath}/forward-book`]: () => ({ data: { rooms: [] } }),
  [`${venuePath}/requests`]: empty,
  [`${venuePath}/supplier-arrivals`]: empty,
  [`${venuePath}/handlers`]: empty,
  // What the API's own table starts a venue at, with the day running to four in the morning.
  [`${venuePath}/operating-settings`]: () => ({ data: {
    escalationNowSeconds: 120, escalationSoonSeconds: 300, escalationRoutineSeconds: 900, quietHoursStart: "22:00", quietHoursEnd: "07:00",
    dutyAdminUserId: null, dayBoundaryHour: 4, handoverReliefSeconds: 300, wallShowsGuestDetails: false,
  } }),
  // A quiet day behind the bookings: nothing seen in a room yet, no list for the building, no word and no change waiting for anybody.
  [`${venuePath}/observations`]: empty,
  [`${venuePath}/threads`]: empty,
  [`${venuePath}/rota/week`]: (url) => ({ data: rotaWeek(url) }),
  [`${venuePath}/building-checks`]: ({ searchParams }) => ({ data: { day: searchParams.get("day"), opening: [], lockup: [] } }),
  "/events/awaiting-acknowledgement": ({ searchParams }) => ({ data: (searchParams.get("eventIds") ?? "").split(",").filter((event) => event !== "").map((eventId) => (
    { eventId, changes: [], truncated: false, lastAcknowledgement: null })) }),
  "/enquiries/reply-alarm": () => ({ data: { thresholdHours: 24, asOf: iso(Date.now()), overdue: 0, longest: null, enquiries: [], nextDueAt: null } }),
  [`${venuePath}/ai-usage`]: () => ({ data: {
    venueId: VENUE_ID, currency: "USD", priceTableVersion: "made-up", months: [],
    allowance: { month: date(midnight).slice(0, 7), limitMicroUsd: 20_000_000, spentMicroUsd: 0, heldMicroUsd: 0, remainingMicroUsd: 20_000_000 },
  } }),
  [`${venuePath}/proposal-templates`]: empty,
  [`${venuePath}/pricing`]: empty,
  "/notifications/unread-count": () => ({ data: { unread: 2 } }),
  "/notifications": empty,
  "/bookings": empty,
  "/ai/status": () => ({ data: { enabled: false } }),
  "/enquiries": enquiries,
  "/requests/waiting": () => ({ data: { count: 2 } }),
  "/proposals/desk": () => ({
    data: PROPOSALS, meta: { total: PROPOSALS.length, limit: 50, offset: 0 }, statusCounts: { changes_requested: 6, draft: 6, sent: 6, accepted: 6 },
  }),
  "/clients/upcoming": () => ({ data: CLIENTS.slice(0, 6) }),
  "/clients/recent": () => ({ data: CLIENTS }),
  "/crm/pipeline": () => ({ data: {
    opportunities: DEALS, todayTasks: [], stageCounts: { new: 4, qualified: 4, proposal_sent: 4, negotiating: 4 }, pipelineValueMinor: 8_000_000, currency: "GBP",
    page: { total: DEALS.length, limit: 50, offset: 0, taskTotal: 0, taskLimit: 50, taskOffset: 0 },
  } }),
  "/calendar": (url) => ({ data: calendar(url) }),
  [`/events/${EVENT}/phase-graph`]: () => ({ data: DINNER }),
  "/configurations/summaries": () => ({ data: [{ id: LAYOUT, name: "Banquet 120", spaceId: ROOMS[0].id, venueId: VENUE_ID }] }),
  [`/hallkeeper/${LAYOUT}/summary`]: () => ({ data: {
    configId: LAYOUT, readyBy: iso(dinnerAt), eventStart: iso(dinnerAt), total: 43, checked: 12,
  } }),
  [`/hallkeeper/${LAYOUT}/v2`]: () => ({ data: SHEET }),
  [`/hallkeeper/${LAYOUT}/progress`]: () => ({ data: { configId: LAYOUT, checked: {} } }),
  [`/configurations/${LAYOUT}`]: () => ({ data: { ...NEW_PLAN, id: LAYOUT, userId: STAFF, name: "Banquet 120", isPublicPreview: false } }),
  // Nobody has sent it for a review. Its latest approved copy is therefore "not found" from the API as well.
  [`/configurations/${LAYOUT}/review/available-transitions`]: () => ({ data: {
    configurationId: LAYOUT, currentStatus: "draft", availableTransitions: ["submitted"], internalDemoReviewEligible: false,
  } }),
};

/** { status, json } for a request; 404 for one no page in moves.mjs needs. */
export function answer(method, url) {
  // Opening the planner makes a plan: the one thing a page writes without being asked to.
  if (method === "POST" && url.pathname === "/public/configurations") return { status: 201, json: { data: NEW_PLAN } };
  if (method === "GET") {
    const known = ANSWERS[url.pathname];
    if (known !== undefined) return { status: 200, json: known(url) };
    if (/^\/enquiries\/[^/]+\/history$/u.test(url.pathname)) return { status: 200, json: { data: [] } };
  }
  return { status: 404, json: { error: `Not answered here: ${method} ${url.pathname}`, code: "NOT_FOUND" } };
}
