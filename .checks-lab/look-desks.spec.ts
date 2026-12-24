import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import {
  CalendarResponseSchema,
  EventDayIssueSchema,
  EventDayOpsBoardSchema,
  EventPhaseGraphSchema,
  HallkeeperSheetV2Schema,
  InventoryAssessmentResponseSchema,
  NotificationSchema,
  OpsTaskSchema,
  type CalendarBookingEntry,
  type EventDayOpsBoard,
  type InventoryAssessmentItem,
  type InventoryReservationPhase,
  type InventoryReservationRelease,
  type InventoryStock,
  type InventoryWindow,
  type Notification,
  type OpsTask,
  type OpsTaskStatus,
} from "@omnitwin/types";
import type { Activity, PipelineOpportunity, StageMove } from "../src/api/crm.js";
import type { Enquiry } from "../src/api/enquiries.js";
import type { DeskRule, PricingAdvice, PricingDesk } from "../src/api/pricing-desk.js";

// ---------------------------------------------------------------------------
// Pictures of the screens that T-1047 changes, for a person to look at.
//
// Each test opens one screen in one state, at the size of a desk or of a
// phone, waits for the words the state is about, and takes two pictures: the
// screen as it stands, and the changed place alone. It runs twice, with
// LOOK=after on the changed code and with LOOK=before on the code it was made
// from; before, a test asks only that the screen and its row are there.
//
// Every call to the API is answered here. One that has no answer gets a 501
// and is printed, and nothing is let through to any other host. The people
// and events are made up.
// ---------------------------------------------------------------------------

const LOOK: "before" | "after" = process.env["LOOK"] === "before" ? "before" : "after";
const API = "http://localhost:3001";
/** 14:00 in Glasgow on Saturday 17 October 2026. */
const NOW = new Date("2026-10-17T13:00:00.000Z");
/** On a first visit the development server sends a staff page file by file. */
const ARRIVAL = { timeout: 20_000 };
const HEARD = { timeout: 8_000 };

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const VENUE = id(104701);
const HALL = id(104702);
const SALOON = id(104703);
const LADY_CONVENORS = id(104704);
const PERSON = id(104791);
const EVENT = id(104710);

type Size = "phone" | "desk";
const SIZES: readonly (readonly [Size, number, number])[] = [["desk", 1440, 900], ["phone", 390, 844]];

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

type Reply = (asked: { readonly route: Route; readonly url: URL }) => Promise<void>;
/** By method and path, "GET /enquiries". A test may change one as it goes. */
type Answers = Record<string, Reply>;

const data = (value: unknown): Reply => ({ route }) => route.fulfill({ json: { data: value } });
const refusal = (status: number, body: unknown): Reply => ({ route }) => route.fulfill({ status, json: body });
/** A 5xx with no words of its own, as from something in front of the API. */
const unavailable: Reply = refusal(503, {});

/** A call may still be answered as its test ends, so the test is named by who asks. */
function say(title: string, words: string): void {
  // eslint-disable-next-line no-console -- deliberate: what a stub lacks is read in the runner's output
  console.log(`[look-desks] ${title}: ${words}`);
}

interface Network {
  /** While true, every call fails as a dropped connection would. */
  away: boolean;
}

/** Answers every call of the page, and lets none of them out. */
async function serve(page: Page, answers: Answers): Promise<Network> {
  const network: Network = { away: false };
  const { title } = test.info();
  await page.route((url) => url.protocol.startsWith("http") && url.hostname !== "localhost" && url.hostname !== "127.0.0.1", async (route) => {
    say(title, `refused a call to another host: ${route.request().method()} ${route.request().url()}`);
    await route.abort("blockedbyclient").catch(() => undefined);
  });
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const key = `${request.method()} ${url.pathname}`;
    try {
      if (network.away) {
        await route.abort("internetdisconnected");
        return;
      }
      const reply = answers[key];
      if (reply === undefined) {
        say(title, `UNANSWERED ${key}${url.search}`);
        await route.fulfill({ status: 501, json: { error: `This test has no answer for ${key}`, code: "NOT_ANSWERED" } });
        return;
      }
      await reply({ route, url });
    } catch (cause) {
      // The page may have gone, or an answer of this file may not fit its own schema.
      say(title, `no answer reached the page for ${key}: ${cause instanceof Error ? cause.message.slice(0, 600) : String(cause)}`);
      await route.fulfill({ status: 501, json: { error: `The answer for ${key} failed`, code: "NOT_ANSWERED" } }).catch(() => undefined);
    }
  });
  return network;
}

type Role = "admin" | "manager" | "staff" | "hallkeeper";

async function signIn(page: Page, role: Role, name: string): Promise<void> {
  await page.addInitScript((user) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
  }, { id: PERSON, email: `${role}@example.test`, role, platformRole: "none", venueId: VENUE, name });
}

const ROOMS = [
  { id: HALL, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7" },
  { id: SALOON, name: "Saloon", slug: "saloon", widthM: "12", lengthM: "7", heightM: "4" },
  { id: LADY_CONVENORS, name: "Lady Convenors Room", slug: "lady-convenors-room", widthM: "7", lengthM: "5", heightM: "4" },
] as const;

const VENUE_RECORD = {
  id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null,
  timezone: "Europe/London", spaces: ROOMS.map((room) => ({ ...room, venueId: VENUE, floorPlanOutline: [] })),
};

/** What every staff page asks for. */
function everyPage(): Answers {
  return {
    [`GET /venues/${VENUE}`]: data(VENUE_RECORD),
    "GET /venues": data([VENUE_RECORD]),
    "GET /notifications/unread-count": data({ unread: 0 }),
    "GET /notifications": data([]),
    "GET /ai/status": data({ configured: false, provider: null, model: null, disabledReason: null }),
    "GET /enquiries/reply-alarm": data({ thresholdHours: 24, asOf: NOW.toISOString(), overdue: 0, longest: null, enquiries: [], nextDueAt: null }),
  };
}

function booking(n: number, spaceId: string, kind: "ink" | "hold", title: string, startsAt: string, endsAt: string, eventId: string | null = null): CalendarBookingEntry {
  return {
    entryType: "booking", id: id(104720 + n), spaceId, kind, status: "active", state: kind, title, eventType: "dinner", startsAt, endsAt,
    rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
    eventId, seriesId: null,
  };
}

/** The Diary, as GET /calendar answers for the days it is asked about. */
const diary = (entries: readonly CalendarBookingEntry[]): Reply => ({ route, url }) => {
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const answer = CalendarResponseSchema.parse({
    venueId: VENUE, range: { from, to },
    rooms: ROOMS.map(({ id: room, name, slug }, sortOrder) => ({ id: room, name, slug, sortOrder })),
    entries: entries.filter((entry) => Date.parse(entry.startsAt) < Date.parse(to) && Date.parse(entry.endsAt) > Date.parse(from)),
    conflicts: { conflicts: [], checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Every gap is covered by a turnaround rule." },
    } },
  });
  return route.fulfill({ json: { data: answer } });
};

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

/** Under LAB_OUT where it is set, else beside this test's other results. */
function picture(name: string, size: Size): string {
  const file = `${name}-${size}-${LOOK}.png`;
  const folder = process.env["LAB_OUT"];
  return folder === undefined || folder === "" ? test.info().outputPath(file) : join(folder, file);
}

/** In the middle of the screen, or, where it is taller than that, from just below the sticky header. */
async function bringIntoView(place: Locator): Promise<void> {
  await place.evaluate((element) => {
    if (!(element instanceof HTMLElement)) return;
    const header = document.querySelector(".dashboard-layout-header");
    const covered = header === null ? 0 : Math.max(0, header.getBoundingClientRect().bottom);
    const tall = element.getBoundingClientRect().height > window.innerHeight - covered - 32;
    const margin = element.style.scrollMarginTop;
    element.style.scrollMarginTop = `${String(covered + 16)}px`;
    element.scrollIntoView({ block: tall ? "start" : "center", inline: "nearest", behavior: "instant" });
    element.style.scrollMarginTop = margin;
  });
}

/** The screen with the place in view, and the place alone. A place the old
 *  code does not have leaves the screen as it stands. The checks are soft and
 *  come last, so a fault still leaves its pictures. Paper has no width to scroll. */
async function shoot(page: Page, scene: string, size: Size, place: Locator, also: { readonly whole?: boolean; readonly paper?: boolean } = {}): Promise<void> {
  const there = (await place.count()) === 1;
  if (there) await bringIntoView(place);
  else say(test.info().title, `${scene}: the changed place is not on the screen`);
  await page.waitForTimeout(600);
  await page.screenshot({ path: picture(scene, size), animations: "disabled" });
  if (there) await place.screenshot({ path: picture(`${scene}-detail`, size), animations: "disabled" });
  if (also.whole === true) await page.screenshot({ path: picture(`${scene}-whole`, size), animations: "disabled", fullPage: true });
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (LOOK === "before") {
    if (sideways > 0) say(test.info().title, `${scene}: scrolls sideways by ${String(sideways)} px`);
    return;
  }
  expect.soft(there, `${scene}: the changed place is on the screen`).toBe(true);
  if (also.paper !== true) expect.soft(sideways, `${scene}: no sideways scrolling`).toBeLessThanOrEqual(0);
}

/** The new words, asked of the changed code alone. */
async function reads(place: Locator, words: string | RegExp): Promise<void> {
  if (LOOK === "after") await expect.soft(place).toContainText(words, HEARD);
}

async function neverReads(place: Locator, words: string | RegExp): Promise<void> {
  if (LOOK === "after") await expect.soft(place).not.toContainText(words);
}

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

function rate(n: number, name: string, amount: string, extra: Partial<DeskRule> = {}): DeskRule {
  return {
    id: id(104730 + n), venueId: VENUE, spaceId: HALL, name, type: "flat_rate", amount, currency: "GBP", minHours: null, minGuests: null,
    tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, appliesFrom: "19:00:00", appliesUntil: "00:30:00", isActive: true,
    validFrom: null, validTo: null, createdAt: "2026-05-04T09:00:00.000Z", updatedAt: "2026-09-02T10:15:00.000Z", deletedAt: null,
    history: [{ action: "updated", at: "2026-09-02T10:15:00.000Z", by: "Rhona Baird", summary: "Price changed" }], ...extra,
  };
}

const EVENING = rate(1, "Grand Hall, evening", "2800.00");
const JUNE = rate(2, "Grand Hall, June evenings", "3200.00", { validFrom: "2027-06-01", validTo: "2027-06-30" });
const GALA = rate(3, "Grand Hall, gala night", "3500.00", { validFrom: "2027-06-12", validTo: "2027-06-12" });
const MIDSUMMER = rate(4, "Grand Hall, midsummer weekend", "3900.00", { validFrom: "2027-06-18", validTo: "2027-06-20" });
const RECEPTION = rate(5, "Drinks reception", "500.00", {
  spaceId: SALOON, type: "tiered", appliesFrom: null, appliesUntil: null,
  tiers: [{ upTo: 50, amount: 500 }, { upTo: 100, amount: 800 }, { upTo: 150, amount: 1050 }],
});
const CONFERENCE = rate(6, "Conference day", "900.00", {
  spaceId: LADY_CONVENORS, type: "tiered", appliesFrom: null, appliesUntil: null, tiers: null,
});

const PRICES: PricingDesk = {
  venue: { id: VENUE, name: VENUE_RECORD.name, timezone: "Europe/London" },
  rooms: ROOMS.map(({ id: room, name }) => ({ id: room, name })),
  rules: [EVENING, JUNE, GALA, MIDSUMMER, RECEPTION, CONFERENCE], retired: [], setters: ["Rhona Baird"], canSetPrices: true,
};

const ADVICE: PricingAdvice = {
  computedAt: NOW.toISOString(), timezone: "Europe/London", from: "2026-10-17", through: "2027-10-17", recordsBegin: null,
  basis: { bookings: 0, enquiries: 0, acceptedQuoteLines: 0 }, conversion: null, checked: 0, rateHolds: 0, tooLittleHistory: 0,
  dismissed: 0, total: 0, items: [],
};

/** The Pricing desk with one rate's own form open. */
async function openRate(page: Page, rule: DeskRule): Promise<Locator> {
  await signIn(page, "manager", "Rhona Baird");
  await page.clock.setFixedTime(NOW);
  await serve(page, {
    ...everyPage(),
    [`GET /venues/${VENUE}/pricing-desk`]: data(PRICES),
    [`GET /venues/${VENUE}/pricing-desk/advice`]: data(ADVICE),
    [`GET /venues/${VENUE}/competitor-watch`]: data({
      today: "2026-10-17", timezone: "Europe/London", limit: 12, suggestedSetOffered: false, competitors: [],
    }),
  });
  await page.goto("/dashboard?view=pricing");
  const row = page.locator(`[data-row-key="rate:${rule.id}"]`);
  await expect(row).toBeVisible(ARRIVAL);
  await row.click();
  await page.getByRole("button", { name: "Change this rate", exact: true }).click();
  const form = page.getByRole("form", { name: rule.name, exact: true });
  await expect(form).toBeVisible();
  return form;
}

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

const DEAL_ID = id(104740);
const DEAL: PipelineOpportunity = {
  id: DEAL_ID, venueId: VENUE, clientAccountId: null, primaryContactId: null, sourceEnquiryId: id(104741), ownerUserId: PERSON,
  title: "Kerr and Lindsay wedding", stage: "qualified", eventType: "wedding", preferredDate: "2027-06-05", guestCount: 160,
  estimatedValueMinor: 1_840_000, currency: "GBP", nextAction: "Draft the proposal", nextActionDueAt: "2026-10-20T11:00:00.000Z",
  createdAt: "2026-10-12T09:05:00.000Z", updatedAt: "2026-10-15T14:30:00.000Z", closedAt: null, deletedAt: null, contactName: "Morven Kerr",
};
const DEAL_MOVES: readonly StageMove[] = [
  { id: id(104743), fromStage: "new", toStage: "qualified", note: "They came to see the hall and want the first Saturday in June.",
    changedByName: "Catriona Muir", createdAt: "2026-10-15T14:30:00.000Z" },
  { id: id(104742), fromStage: "new", toStage: "new", note: "Created from enquiry", changedByName: "Euan Dalgleish", createdAt: "2026-10-12T09:05:00.000Z" },
];
const DEAL_NOTES: readonly Activity[] = [
  { id: id(104745), opportunityId: DEAL_ID, type: "note", body: "Morven asks whether the piper may play on the stair as guests arrive.",
    createdBy: PERSON, createdAt: "2026-10-14T10:20:00.000Z" },
  { id: id(104744), opportunityId: DEAL_ID, type: "system", body: "Opportunity created from enquiry. Planning details still require venue-team review.",
    createdBy: PERSON, createdAt: "2026-10-12T09:05:00.000Z" },
];
const STAGES = ["new", "qualified", "proposal_drafting", "proposal_sent", "negotiation", "won", "lost", "archived"] as const;

const perStage = (qualified: number): Record<string, number> =>
  Object.fromEntries(STAGES.map((stage) => [stage, stage === "qualified" ? qualified : 0]));

// ---------------------------------------------------------------------------
// Stock
// ---------------------------------------------------------------------------

const CHAIR = id(104750);
const CHAIR_EVENT = id(104751);
const RELEASE = id(104752);
const SUPPER = "Harbour Lights supper";
const OCCUPIED: InventoryWindow = { startsAt: "2026-10-18T12:00:00.000Z", endsAt: "2026-10-19T00:30:00.000Z" };
const CHAIRS = { assetDefinitionId: CHAIR, name: "Chiavari chair", category: "chair" };
const CHAIR_DEMAND = [{ ...CHAIRS, quantity: 120 }];
const LAYOUT: InventoryReservationPhase = {
  phaseId: id(104753), name: "Supper", window: OCCUPIED, mode: "frozen_layout", snapshotId: id(104754), canonicalSnapshotId: id(104755),
  proofDigest: "c".repeat(64), snapshotDigest: "d".repeat(64),
  objects: Array.from({ length: 120 }, (_, index) => ({ objectId: id(105000 + index), assetDefinitionId: CHAIR })),
};
const APPROVED: InventoryReservationRelease = {
  id: RELEASE, venueId: VENUE, eventId: CHAIR_EVENT, spaceId: HALL, revision: 1, action: "approved", supersedesReleaseId: null,
  sourceDigest: "b".repeat(64), occupiedWindow: OCCUPIED, occupiedWindowConfirmed: true, demands: CHAIR_DEMAND,
  bookings: [{ id: id(104756), window: OCCUPIED, updatedAt: "2026-10-08T09:00:00.000Z" }], phases: [LAYOUT], actorUserId: PERSON,
  actorRole: "admin", recordedAt: "2026-10-09T10:01:00.000Z", reason: "Checked against the approved layout.",
};
const CHAIR_STOCK: InventoryStock = {
  venueId: VENUE, assetDefinitionId: CHAIR, revision: 3, ownedQuantity: 200, damagedQuantity: 8, unavailableQuantity: 12, hires: [],
  storageLocation: "Chair store, lower ground", status: "active", effectiveAt: "2026-10-01T09:00:00.000Z",
};

function chairsOver(window: InventoryWindow, past: boolean): InventoryAssessmentItem {
  if (past) return { ...CHAIRS, stockRevision: 3, availability: null, unavailableReason: "historical_unsupported" };
  return { ...CHAIRS, stockRevision: 3, unavailableReason: null, availability: {
    venueId: VENUE, assetDefinitionId: CHAIR, stockRevision: 3, minimumRemainingQuantity: 60, maximumShortageQuantity: 0,
    segments: [{ ...window, ownedQuantity: 200, hiredQuantity: 0, totalQuantity: 200, usableQuantity: 180, reservedQuantity: 120,
      remainingQuantity: 60, shortageQuantity: 0, commitmentIds: [RELEASE], eventIds: [CHAIR_EVENT] }],
  } };
}

/** The period asked for, with its one approved reservation: from before now,
 *  the stock records cannot say what was free. */
const assessed: Reply = ({ route, url }) => {
  const window = {
    startsAt: new Date(url.searchParams.get("from") ?? "").toISOString(), endsAt: new Date(url.searchParams.get("to") ?? "").toISOString(),
  };
  const past = Date.parse(window.startsAt) < NOW.getTime();
  return route.fulfill({ json: InventoryAssessmentResponseSchema.parse({ data: {
    venueId: VENUE, timeZone: "Europe/London", window, assessedAt: NOW.toISOString(), assessmentDigest: "a".repeat(64),
    coverage: past ? "historical_unsupported" : "complete", demandScope: "frozen_placed_catalogue_objects_only",
    scopeDisclosure: "Only placed catalogue objects in verified frozen layouts are counted. Accessories are not mapped.",
    issues: [], items: [chairsOver(window, past)],
    sources: [{
      eventId: CHAIR_EVENT, spaceId: HALL, eventName: SUPPER, spaceName: "Grand Hall", bookingIds: [id(104756)], occupiedWindow: OCCUPIED,
      sourceDigest: "b".repeat(64), state: "approved", issues: [], demands: CHAIR_DEMAND, phases: [LAYOUT], approvedRelease: APPROVED,
      latestReleaseId: RELEASE, releaseRevision: 1, proposalImpact: [chairsOver(OCCUPIED, past)],
    }],
    remedies: [],
  } }) });
};

/** The review of the approved reservation, from a period in the past or the one the desk opens with. */
async function openReview(page: Page, past: boolean): Promise<Locator> {
  await signIn(page, "admin", "Iona Rennie");
  await page.clock.setFixedTime(NOW);
  await serve(page, {
    ...everyPage(),
    [`GET /venues/${VENUE}/inventory`]: data({
      items: [{ catalogue: { id: CHAIR, name: CHAIRS.name, category: CHAIRS.category }, stock: CHAIR_STOCK }],
      availability: { status: "requires_assessment", reason: "TIME_WINDOW_REQUIRED" },
    }),
    [`GET /venues/${VENUE}/inventory/assessment`]: assessed,
    [`GET /venues/${VENUE}/inventory/reservations/${CHAIR_EVENT}/${HALL}/history`]: data([APPROVED]),
  });
  await page.goto("/dashboard?view=inventory");
  const review = page.getByRole("button", { name: `Review reservation · ${SUPPER} · Grand Hall`, exact: true });
  await expect(review).toBeVisible(ARRIVAL);
  if (past) {
    await page.getByText("Choose period", { exact: true }).click();
    await page.getByLabel("From", { exact: true }).fill("2026-10-16T09:00");
    await page.getByLabel("Until", { exact: true }).fill("2026-10-20T09:00");
    const answered = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/inventory/assessment"));
    await page.getByRole("button", { name: "Assess demand", exact: true }).click();
    await answered;
    await expect(page.getByRole("heading", { name: "Historical stock evidence unavailable" })).toBeVisible();
  }
  await review.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Review reservation" })).toBeVisible();
  await expect(dialog).toContainText(SUPPER);
  return dialog;
}

// ---------------------------------------------------------------------------
// The event day
// ---------------------------------------------------------------------------

const PACK = id(104760);
const TASK = id(104761);
const TASK_TITLE = "Set 18 round tables";
const EVENT_NAME = "Clydeside Rowers dinner";
const DOORS = "2026-10-17T17:00:00.000Z";
const READ_AT = "2026-10-17T12:30:00.000Z";
const HASH = "d".repeat(64);

function opsTask(n: number, title: string, detail: string, status: OpsTaskStatus, updatedAt = READ_AT, kind: "setup" | "room_flip" = "setup"): OpsTask {
  return OpsTaskSchema.parse({
    id: id(104761 + n), handoffPackId: PACK, taskGroupId: null, phaseId: null, kind, title, detail, status, sortOrder: n,
    dueLabel: "Before doors", sourceRef: "handoff-pack-v2", createdAt: "2026-10-16T09:00:00.000Z", updatedAt,
  });
}

const tables = (status: OpsTaskStatus, updatedAt = READ_AT): OpsTask =>
  opsTask(0, TASK_TITLE, "From the approved Grand Hall dinner layout.", status, updatedAt);

function phase(n: number, name: string, startsAt: string, durationMinutes: number): unknown {
  return {
    id: id(104770 + n), eventId: EVENT, spaceId: HALL, templateKey: null, name, sortOrder: n, startsAt, durationMinutes, guestCount: 180,
    opsTasksCount: 0, reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Not checked", staffConflictsStatus: "not_checked",
    staffConflictsLabel: "Not checked", notes: null, createdAt: READ_AT, updatedAt: READ_AT,
  };
}

/** The dinner's board, with its first task as it stands on the server. */
function dayBoard(first: OpsTask, startsAt: string | null = DOORS): EventDayOpsBoard {
  const tasks = [
    first,
    opsTask(1, "Lay the stage", "Six metres by four, against the north wall.", "done"),
    opsTask(2, "Dress the top table", "Ivory cloths and the long runner.", "todo"),
    opsTask(3, "Clear the floor for dancing", "Eight tables go to the Saloon after the speeches.", "todo", READ_AT, "room_flip"),
  ];
  const count = (...statuses: readonly OpsTaskStatus[]): number => tasks.filter((task) => statuses.includes(task.status)).length;
  return EventDayOpsBoardSchema.parse({
    event: {
      id: EVENT, venueId: VENUE, createdBy: null, name: EVENT_NAME, eventType: "dinner", status: "ready_for_ops", startsAt, endsAt: null,
      guestCount: 180, clientName: null, notes: null, createdAt: READ_AT, updatedAt: READ_AT,
    },
    phases: startsAt === null ? [] : [
      phase(0, "Arrival", DOORS, 60), phase(1, "Dinner", "2026-10-17T18:00:00.000Z", 120), phase(2, "Dancing", "2026-10-17T20:30:00.000Z", 150),
    ],
    handoffPack: {
      pack: {
        id: PACK, eventId: EVENT, configId: id(104780), snapshotId: id(104781), snapshotHash: HASH, version: 2, status: "compiled",
        sourceLabel: "Approved configuration snapshot v2", summary: "Grand Hall dinner handoff.", createdBy: null, compiledAt: READ_AT, updatedAt: READ_AT,
      },
      taskGroups: [],
      opsTasks: tasks,
      furniturePickList: { id: id(104782), handoffPackId: PACK, title: "Pick list", totalItems: 18, createdAt: READ_AT },
      pickListItems: [], supplierInstructions: [], loadInSequence: [], breakdownSequence: [], roomFlipPlans: [],
      beoDocument: {
        id: id(104783), handoffPackId: PACK, title: "BEO", body: "Internal operations handoff.", sourceSnapshotHash: HASH,
        safeStatus: "internal_operations_handoff", createdAt: READ_AT,
      },
      snapshotDiff: {
        id: id(104784), handoffPackId: PACK, previousSnapshotHash: null, currentSnapshotHash: HASH, addedCount: 0, removedCount: 0,
        changedCount: 0, summary: "No changes.", payload: { added: [], removed: [], changed: [] }, createdAt: READ_AT,
      },
    },
    assignments: [],
    issues: [EventDayIssueSchema.parse({
      id: id(104785), eventId: EVENT, phaseId: null, opsTaskId: null, title: "Lamp out in the cloakroom", detail: "The one over the rail nearest the door.",
      status: "open", severity: "attention", source: "hallkeeper", reportedBy: null, assignedTo: null, escalationNote: null,
      createdAt: READ_AT, updatedAt: READ_AT, resolvedAt: null,
    })],
    statusUpdates: [],
    setupProgress: {
      totalTasks: tasks.length, doneTasks: count("done"), blockedTasks: count("blocked"), activeTasks: count("todo", "in_progress"),
      percent: Math.round((count("done") / tasks.length) * 100),
    },
    supplierArrivals: [],
    escalationNotes: [],
    changesSinceLastHandoff: {
      handoffPackId: PACK, summary: "No changes.", added: [], removed: [], changed: [], currentSnapshotHash: HASH, previousSnapshotHash: null,
    },
    sourceStatus: "ready",
  });
}

const STATUS_CALL = `PATCH /ops-tasks/${TASK}/status`;
const BOARD_CALL = `GET /events/${EVENT}/ops-board`;

async function openDay(page: Page, board: EventDayOpsBoard): Promise<{ readonly answers: Answers; readonly network: Network; readonly task: Locator }> {
  await signIn(page, "hallkeeper", "Fergus Boyd");
  await page.clock.setFixedTime(NOW);
  const answers: Answers = {
    ...everyPage(),
    [BOARD_CALL]: data(board),
    [`GET /events/${EVENT}/change-feed`]: data([]),
    [`GET /events/${EVENT}/changes-awaiting-acknowledgement`]: data([]),
    [`GET /events/${EVENT}/change-acknowledgements`]: data([]),
    [`GET /events/${EVENT}/mission`]: refusal(404, { error: "No mission", code: "NOT_FOUND" }),
    "GET /calendar": diary([booking(1, HALL, "ink", EVENT_NAME, DOORS, "2026-10-17T23:00:00.000Z", EVENT)]),
  };
  const network = await serve(page, answers);
  await page.goto(`/ops/events/${EVENT}`);
  await expect(page.getByRole("heading", { level: 1, name: EVENT_NAME })).toBeVisible(ARRIVAL);
  const task = page.locator("article.event-day-task").filter({ has: page.getByRole("heading", { name: TASK_TITLE, exact: true }) });
  await expect(task).toBeVisible();
  return { answers, network, task };
}

async function pressDone(page: Page): Promise<void> {
  await page.getByLabel(`${TASK_TITLE} status actions`).getByRole("button", { name: "Done", exact: true }).click();
}

// ---------------------------------------------------------------------------
// Enquiries
// ---------------------------------------------------------------------------

function enquiry(n: number, name: string, extra: Partial<Enquiry> = {}): Enquiry {
  const email = `guest${String(n)}@example.test`;
  return {
    id: id(104800 + n), venueId: VENUE, spaceId: HALL, configurationId: null, userId: null, guestEmail: email, guestPhone: null, guestName: name,
    state: "under_review", name, email, preferredDate: "2027-05-14", eventType: "dinner", estimatedGuests: 120, message: null,
    source: "website", roomChosen: false, createdAt: "2026-10-16T09:00:00.000Z", updatedAt: "2026-10-16T09:00:00.000Z", ...extra,
  };
}

const ACCESS = enquiry(1, "Isla Cairncross", {
  eventType: "venue-access", state: "submitted", preferredDate: null, estimatedGuests: null,
  message: "I started on the events team this week and need to see the diary.",
});
const DINNER = enquiry(2, "Struan Abernethy", { message: "Our rowing club dinner, about 120 of us. Which room would suit?" });

/** The Enquiries desk with one enquiry open. */
async function openEnquiry(page: Page, role: "admin" | "staff", row: Enquiry, entries: readonly CalendarBookingEntry[] = []): Promise<Locator> {
  await signIn(page, role, role === "admin" ? "Iona Rennie" : "Catriona Muir");
  await page.clock.setFixedTime(NOW);
  await serve(page, {
    ...everyPage(),
    "GET /enquiries": ({ route }) => route.fulfill({ json: { data: [row], meta: { total: 1, limit: 20, offset: 0, order: "created_desc" } } }),
    [`GET /enquiries/${row.id}`]: data(row),
    [`GET /enquiries/${row.id}/history`]: data([]),
    "GET /bookings": data([]),
    "GET /calendar": diary(entries),
  });
  await page.goto("/dashboard?view=enquiries");
  const listed = page.locator("button.enq-row").filter({ hasText: row.name });
  await expect(listed).toBeVisible(ARRIVAL);
  await listed.click();
  const panel = page.getByRole("region", { name: row.name, exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

/** A request's next step: its actions, and what happens after them. */
const nextStep = (panel: Locator): Locator => panel.locator("section.enq-section").filter({ hasText: "Nothing is emailed from here." });

/** What the desk says of the day asked for, and then what Approve says of it. */
async function shootTheDay(page: Page, scene: string, size: Size, panel: Locator, fact: string, approve: string): Promise<void> {
  const diaryFact = panel.locator(".enq-facts__diary");
  await expect(diaryFact).toBeVisible();
  await expect.soft(diaryFact).not.toContainText("Reading the Diary", HEARD);
  await reads(diaryFact, fact);
  await shoot(page, scene, size, diaryFact);
  await panel.getByRole("button", { name: "Approve…", exact: true }).click();
  const asks = panel.locator(".enq-confirm");
  await expect(asks).toBeVisible();
  await reads(asks, approve);
  await shoot(page, `${scene}-approve`, size, asks);
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

const PAGE_OF_NOTIFICATIONS = 12;
const HEADLINES = [
  ["Extra chairs asked for", "The Saloon needs ten more chairs before 18:00."],
  ["New enquiry", "A dinner for 120 in May."],
  ["Layout sent for review", "The Grand Hall layout for the rowing club dinner."],
] as const;

/** Fifteen unread, the newest first: a whole page, and three more. */
function unreadNotifications(): Notification[] {
  return Array.from({ length: PAGE_OF_NOTIFICATIONS + 3 }, (_, index) => {
    const [headline, body] = HEADLINES[index % HEADLINES.length] ?? HEADLINES[0];
    return NotificationSchema.parse({
      id: id(104900 + index), changeId: null, eventId: null, venueId: VENUE, audienceRole: "hallkeeper", recipientUserId: null,
      title: `${headline} (${String(index + 1)})`, body, severity: index % 3 === 0 ? "attention" : "info", actionPath: null,
      createdAt: new Date(NOW.getTime() - (index + 1) * 600_000).toISOString(), readAt: null,
    });
  });
}

/** The list with its first page read, one by one, and the next page asked for:
 *  `next` answers that second reading. */
async function readAWholePage(page: Page, next: (page: Reply) => Reply): Promise<Locator> {
  await signIn(page, "staff", "Catriona Muir");
  await page.clock.setFixedTime(NOW);
  const unread = unreadNotifications();
  const first = unread.slice(0, PAGE_OF_NOTIFICATIONS);
  const listed: Reply = ({ route }) => route.fulfill({ json: { data: unread.slice(0, PAGE_OF_NOTIFICATIONS) } });
  const second = next(listed);
  const answers: Answers = {
    ...everyPage(),
    "GET /enquiries": ({ route }) => route.fulfill({ json: { data: [], meta: { total: 0, limit: 20, offset: 0, order: "created_desc" } } }),
    "GET /notifications/unread-count": ({ route }) => route.fulfill({ json: { data: { unread: unread.length } } }),
    "GET /notifications": (asked) => (unread.length > 3 ? listed(asked) : second(asked)),
  };
  for (const item of first) {
    answers[`PATCH /notifications/${item.id}/read`] = ({ route }) => {
      const at = unread.findIndex((other) => other.id === item.id);
      if (at !== -1) unread.splice(at, 1);
      return route.fulfill({ json: { data: { ...item, readAt: NOW.toISOString() } } });
    };
  }
  await serve(page, answers);
  await page.goto("/dashboard?view=enquiries");
  const bell = page.getByTestId("nav-unread-notifications");
  await expect(bell).toBeVisible(ARRIVAL);
  await bell.click();
  const list = page.getByRole("region", { name: "Notifications", exact: true });
  await expect(list.getByRole("listitem")).toHaveCount(PAGE_OF_NOTIFICATIONS);
  for (const item of first) {
    await list.getByRole("button", { name: `Mark read: ${item.title}`, exact: true }).click();
    await expect(list.getByRole("heading", { name: item.title, exact: true })).toHaveCount(0);
  }
  return list;
}

// ---------------------------------------------------------------------------
// The setup sheet
// ---------------------------------------------------------------------------

const CONFIG = id(104820);
const SHEET = HallkeeperSheetV2Schema.parse({
  venue: { name: VENUE_RECORD.name, address: "85 Glassford Street, Glasgow", logoUrl: null, timezone: "Europe/London" },
  space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
  config: { id: CONFIG, name: "Rowing club dinner", layoutStyle: "dinner-banquet", guestCount: 120 },
  timing: null,
  instructions: null,
  phases: [
    { phase: "structure", zones: [{ zone: "North wall", rows: [
      { key: "structure|North wall|Stage platform|0", name: "Stage platform", category: "stage", qty: 1, afterDepth: 0, isAccessory: false, notes: "" },
    ] }] },
    { phase: "furniture", zones: [{ zone: "Centre", rows: [
      { key: "furniture|Centre|6ft round table with 10 chairs|0", name: "6ft round table with 10 chairs", category: "table", qty: 12, afterDepth: 0, isAccessory: false, notes: "" },
    ] }] },
    { phase: "dress", zones: [{ zone: "Centre", rows: [
      { key: "dress|Centre|Ivory tablecloth|0", name: "Ivory tablecloth", category: "decor", qty: 12, afterDepth: 0, isAccessory: true, notes: "" },
    ] }] },
  ],
  totals: {
    entries: [
      { name: "6ft round table with 10 chairs", category: "table", qty: 12 },
      { name: "Ivory tablecloth", category: "decor", qty: 12 },
      { name: "Stage platform", category: "stage", qty: 1 },
    ],
    totalRows: 3, totalItems: 25,
  },
  diagramUrl: null,
  webViewUrl: `http://localhost:5173/hallkeeper/${CONFIG}`,
  generatedAt: "2026-10-16T10:00:00.000Z",
  approval: null,
});

/** The sheet as its event link opens it, with more answers than the sheet's own. */
async function openSheet(page: Page, more: Answers): Promise<Locator> {
  await signIn(page, "hallkeeper", "Fergus Boyd");
  await page.clock.setFixedTime(NOW);
  await serve(page, {
    ...everyPage(),
    [`GET /hallkeeper/${CONFIG}/v2`]: data(SHEET),
    [`GET /hallkeeper/${CONFIG}/progress`]: data({ configId: CONFIG, checked: {} }),
    [`GET /configurations/${CONFIG}/review/available-transitions`]: refusal(404, { error: "No review record", code: "NOT_FOUND" }),
    [`GET /configurations/${CONFIG}/snapshot/latest`]: refusal(404, { error: "No snapshot", code: "NOT_FOUND" }),
    ...more,
  });
  await page.goto(`/hallkeeper/${CONFIG}?eventId=${EVENT}`);
  const sheet = page.getByRole("main", { name: `Hallkeeper sheet for ${SHEET.config.name} at ${SHEET.venue.name}` });
  await expect(sheet).toBeVisible(ARRIVAL);
  await expect(page.getByRole("heading", { level: 1, name: "Grand Hall" })).toBeVisible();
  return sheet;
}

/** The dinner's own record, cancelled, still linked to this layout. */
function cancelledAnswers(): Answers {
  const graph = EventPhaseGraphSchema.parse({
    event: {
      id: EVENT, venueId: VENUE, createdBy: null, name: EVENT_NAME, eventType: "dinner", status: "cancelled", startsAt: "2026-10-24T17:00:00.000Z",
      endsAt: null, guestCount: 120, clientName: null, notes: null, createdAt: READ_AT, updatedAt: READ_AT,
    },
    phases: [], scenarios: [], layoutVariants: [], phaseLayoutSnapshots: [],
    configurationLinks: [{ id: id(104821), eventId: EVENT, configurationId: CONFIG, layoutVariantId: null, linkType: "source_configuration", createdAt: READ_AT }],
  });
  const board = EventDayOpsBoardSchema.parse({
    event: graph.event, phases: [], handoffPack: null, assignments: [], issues: [], statusUpdates: [],
    setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 }, supplierArrivals: [], escalationNotes: [],
    changesSinceLastHandoff: {
      handoffPackId: null, summary: "No handoff", added: [], removed: [], changed: [], currentSnapshotHash: null, previousSnapshotHash: null,
    },
    sourceStatus: "missing_handoff",
  });
  return {
    [`GET /configurations/${CONFIG}`]: data({
      id: CONFIG, venueId: VENUE, spaceId: HALL, name: SHEET.config.name, userId: null, isPublicPreview: false, revision: 1,
    }),
    "GET /configurations/summaries": data([{ id: CONFIG, name: SHEET.config.name, spaceId: HALL, venueId: VENUE }]),
    [`GET /events/${EVENT}/phase-graph`]: data(graph),
    [BOARD_CALL]: data(board),
  };
}

// ---------------------------------------------------------------------------
// Room captures
// ---------------------------------------------------------------------------

/** The five tiles that the Reception Room is served in, the shell last. */
const FIRST_TILE = "0_2_0_0_0.sog";
const LAST_TILE = "env.sog";

/** The page with every tile answered by one small tile of the repository,
 *  except where `other` answers. No tile is fetched from anywhere. */
async function openCaptures(page: Page, other: (file: string, route: Route) => Promise<void> | null): Promise<Locator> {
  // Nobody is signed in: the page is open to anyone with its address.
  await page.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: null, writable: false });
  });
  await serve(page, {});
  const small = await readFile(resolve("public/splats/reception/env.sog"));
  await page.route(/\/splats\/trades-hall\//u, async (route) => {
    const file = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
    await (other(file, route) ?? route.fulfill({ status: 200, contentType: "application/octet-stream", body: small }));
  });
  await page.goto("/venues/trades-hall/captures/reception-room");
  await expect(page.getByRole("heading", { level: 1, name: "Room captures" })).toBeVisible(ARRIVAL);
  await expect(page.getByRole("navigation", { name: "Captured rooms" }).getByRole("button").first()).toBeVisible();
  return page.getByTestId("captures-status");
}

// ---------------------------------------------------------------------------
// The scenes
// ---------------------------------------------------------------------------

test.describe.configure({ timeout: 40_000 });

for (const [size, width, height] of SIZES) {
  test.describe(size, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height });
    });

    test("pricing-bands: a rate charged by its guest bands", async ({ page }) => {
      const form = await openRate(page, RECEPTION);
      await form.getByLabel("Name, as the price list shows it").fill("Drinks reception, standing");
      await reads(form, "This rate charges by its guest bands. Up to 50 guests: £500; up to 100 guests: £800; up to 150 guests: £1,050. More guests pay the last band.");
      await shoot(page, "pricing-bands", size, form.locator(".pdk-fields"));
      await shoot(page, "pricing-bands-save", size, form.locator(".pdk-consequence"));
    });

    test("pricing-no-bands: a rate by guest numbers with no bands", async ({ page }) => {
      const form = await openRate(page, CONFERENCE);
      await form.getByLabel("Name, as the price list shows it").fill("Conference day, weekday");
      await reads(form, "It has no guest bands, so quotes and estimates do not use it.");
      await shoot(page, "pricing-no-bands", size, form.locator(".pdk-fields"));
      await shoot(page, "pricing-no-bands-save", size, form.locator(".pdk-consequence"));
    });

    test("pricing-dates: a rate for June, between the everyday one and two for fewer dates", async ({ page }) => {
      const form = await openRate(page, JUNE);
      await form.getByLabel("Price, £", { exact: true }).fill("3100");
      const saving = form.locator(".pdk-consequence");
      await expect(saving).toBeVisible();
      await reads(saving, "From 1 Jun 2027 to 30 Jun 2027 it takes the place of “Grand Hall, evening” (£2,800), except on the dates below.");
      await reads(saving, "On Sat 12 Jun 2027 “Grand Hall, gala night” (£3,500) takes the place of this rate, because it is for fewer dates.");
      await reads(saving, "From 18 Jun 2027 to 20 Jun 2027 “Grand Hall, midsummer weekend” (£3,900) takes the place of this rate, because it is for fewer dates.");
      await shoot(page, "pricing-dates", size, saving);
    });

    test("pipeline-timeline: a deal opened from an enquiry", async ({ page }) => {
      await signIn(page, "staff", "Catriona Muir");
      await page.clock.setFixedTime(NOW);
      await serve(page, {
        ...everyPage(),
        "GET /crm/pipeline": data({
          opportunities: [DEAL], todayTasks: [], stageCounts: perStage(1), stageValues: perStage(DEAL.estimatedValueMinor),
          due: { overdue: 0, today: 0 }, pipelineValueMinor: DEAL.estimatedValueMinor, currency: "GBP",
          page: { total: 1, limit: 50, offset: 0, taskTotal: 0, taskLimit: 50, taskOffset: 0 },
        }),
        [`GET /opportunities/${DEAL_ID}`]: data({
          opportunity: DEAL, activities: DEAL_NOTES, tasks: [], proposals: [], history: DEAL_MOVES, contact: null, room: "Grand Hall", latestQuote: null,
        }),
      });
      await page.goto(`/dashboard?view=pipeline&opportunity=${DEAL_ID}`);
      const panel = page.getByRole("region", { name: DEAL.title, exact: true });
      await expect(panel).toBeVisible(ARRIVAL);
      const timeline = panel.locator("ol.enq-timeline");
      await expect(timeline.getByRole("listitem").first()).toBeVisible(ARRIVAL);
      await reads(timeline, "Euan Dalgleish opened the deal from an enquiry.");
      await shoot(page, "pipeline-timeline", size, timeline);
    });

    test("stock-past: a reservation reviewed from a period that has begun", async ({ page }) => {
      const dialog = await openReview(page, true);
      await reads(dialog, "This period starts in the past, or before the stock records for it begin, so no reservation can be approved or revoked from it.");
      await reads(dialog, "To revoke this reservation, assess a period that starts after now and overlaps its approved times.");
      await shoot(page, "stock-past", size, dialog.locator("p.inventory-notice"));
    });

    test("stock-future: the same reservation from a period to come", async ({ page }) => {
      const dialog = await openReview(page, false);
      await reads(dialog, "Reason for reservation decision");
      await neverReads(dialog, "This period starts in the past");
      if (LOOK === "after") await expect.soft(dialog.getByRole("button", { name: "Revoke reservation", exact: true })).toBeVisible();
      await shoot(page, "stock-future", size, dialog.locator(".inventory-field"));
    });

    test("event-day-read: the board as read", async ({ page }) => {
      const { task } = await openDay(page, dayBoard(tables("in_progress")));
      const hero = page.locator(".event-day-hero");
      await reads(hero, "18:00");
      await reads(hero, "180 guests");
      await shoot(page, "event-day-read", size, hero, { whole: true });
      await shoot(page, "event-day-tasks", size, task);
    });

    test("event-day-no-date: an event with no start", async ({ page }) => {
      await openDay(page, dayBoard(tables("in_progress"), null));
      const hero = page.locator(".event-day-hero");
      await reads(hero, /Date not set.* · 180 guests/u);
      await neverReads(hero, "--:--");
      await shoot(page, "event-day-no-date", size, hero);
    });

    test("event-day-waiting: a change waiting for the connection", async ({ page, context }) => {
      const { network, task } = await openDay(page, dayBoard(tables("in_progress")));
      network.away = true;
      await context.setOffline(true);
      await pressDone(page);
      const hero = page.locator(".event-day-hero");
      await expect.soft(hero).toContainText("1 pending sync", HEARD);
      await reads(task, "Task saved on this device and will sync when the connection returns.");
      await shoot(page, "event-day-waiting", size, task);
      await shoot(page, "event-day-waiting-top", size, hero);
    });

    test("event-day-refused: a colleague changed the task first", async ({ page }) => {
      const { answers, task } = await openDay(page, dayBoard(tables("in_progress")));
      const blocked = tables("blocked", "2026-10-17T12:58:00.000Z");
      answers[STATUS_CALL] = ({ route }) => {
        answers[BOARD_CALL] = data(dayBoard(blocked));
        return route.fulfill({ status: 409, json: { error: "The task has changed since it was read", code: "TASK_STATUS_CONFLICT", details: { task: blocked } } });
      };
      await pressDone(page);
      await expect.soft(task.locator(".event-day-said")).not.toBeEmpty(HEARD);
      await reads(task, "Task not updated: it was changed elsewhere first, and is now Blocked. If Done is still right, choose it once more.");
      await shoot(page, "event-day-refused", size, task);
    });

    test("event-day-taken: taken, and the reading after it failed", async ({ page }) => {
      const { answers, task } = await openDay(page, dayBoard(tables("in_progress")));
      answers[STATUS_CALL] = ({ route }) => {
        answers[BOARD_CALL] = unavailable;
        return route.fulfill({ json: { data: tables("done", "2026-10-17T13:00:00.000Z") } });
      };
      const readAgain = page.waitForResponse((response) => response.url().endsWith("/ops-board") && response.status() === 503);
      await pressDone(page);
      await readAgain;
      await expect.soft(task.locator(".event-day-said")).not.toBeEmpty(HEARD);
      await reads(task, "Task status updated.");
      await shoot(page, "event-day-taken", size, task);
      await shoot(page, "event-day-taken-top", size, page.locator(".event-day-hero"));
    });

    test("event-day-unread: taken, its answer unreadable, and the reading after it failed", async ({ page }) => {
      const { answers, task } = await openDay(page, dayBoard(tables("in_progress")));
      answers[STATUS_CALL] = ({ route }) => {
        answers[BOARD_CALL] = unavailable;
        return route.fulfill({ json: { data: {} } });
      };
      await pressDone(page);
      await expect.soft(task.locator(".event-day-said")).not.toBeEmpty(HEARD);
      await reads(task, "It reached us, but the answer could not be read. Reload to see where it stands before you try again.");
      await shoot(page, "event-day-unread", size, task);
    });

    test("enquiries-access-admin: somebody asks to join, read by an administrator", async ({ page }) => {
      const panel = await openEnquiry(page, "admin", ACCESS);
      await reads(panel, "If they work for this venue, invite them from Team with their email address. Nothing is emailed from here.");
      if (LOOK === "after") await expect.soft(panel.getByRole("link", { name: "Open Team", exact: true })).toBeVisible();
      await shoot(page, "enquiries-access-admin", size, nextStep(panel));
    });

    test("enquiries-access-staff: the same, read by a member of staff", async ({ page }) => {
      const panel = await openEnquiry(page, "staff", ACCESS);
      await reads(panel, "The venue’s administrators invite people to its team, from Team. Nothing is emailed from here.");
      await shoot(page, "enquiries-access-staff", size, nextStep(panel));
    });

    test("enquiries-capacity: the one free room has no capacity recorded", async ({ page }) => {
      const panel = await openEnquiry(page, "staff", DINNER, [
        booking(1, HALL, "ink", "Weavers of Partick dinner", "2027-05-14T16:00:00.000Z", "2027-05-14T22:30:00.000Z"),
        booking(2, SALOON, "ink", "Quiz night", "2027-05-14T17:00:00.000Z", "2027-05-14T21:00:00.000Z"),
      ]);
      await shootTheDay(page, "enquiries-capacity", size, panel, "Free, capacity not recorded: Lady Convenors Room",
        "No room was chosen. By the published figures, no room that seats 120 for dinner is free that day. Free, with no capacity recorded: Lady Convenors Room.");
    });

    test("enquiries-no-room: no room was chosen, and one that holds them is free", async ({ page }) => {
      const panel = await openEnquiry(page, "staff", DINNER, [
        booking(2, SALOON, "ink", "Quiz night", "2027-05-14T17:00:00.000Z", "2027-05-14T21:00:00.000Z"),
      ]);
      await shootTheDay(page, "enquiries-no-room", size, panel, "Free and seats 120 for dinner: Grand Hall",
        "No room was chosen. Free that day and seats 120 for dinner: Grand Hall.");
    });

    test("notifications-more: a whole page read, and three more to come", async ({ page }) => {
      let release = (): void => undefined;
      const held = new Promise<void>((answered) => { release = () => { answered(); }; });
      const list = await readAWholePage(page, (listed) => async (asked) => {
        await held;
        await listed(asked);
      });
      await reads(list, "Loading notifications…");
      await neverReads(list, "Nothing waiting on you.");
      await shoot(page, "notifications-more", size, list);
      release();
      if (LOOK === "after") await expect.soft(list.getByRole("listitem")).toHaveCount(3, HEARD);
      await shoot(page, "notifications-next", size, list);
    });

    test("notifications-failed: a whole page read, and the next cannot be", async ({ page }) => {
      const list = await readAWholePage(page, () => unavailable);
      await reads(list, "Notifications could not be loaded.");
      await neverReads(list, "Nothing waiting on you.");
      await shoot(page, "notifications-failed", size, list);
    });

    test("sheet-room-unchecked: the room could not be checked", async ({ page }) => {
      await openSheet(page, { [`GET /configurations/${CONFIG}`]: unavailable });
      const keep = page.locator(".hkf-keep");
      await expect(keep.getByRole("button", { name: "Retry context", exact: true })).toBeVisible();
      if (size === "phone") await page.getByRole("group", { name: "Show on this phone" }).getByRole("button", { name: "Plan", exact: true }).click();
      const plan = page.getByRole("region", { name: "Room plan", exact: true });
      await plan.getByRole("button", { name: "Room plan", exact: true }).click();
      await expect(plan.getByRole("heading", { name: "Room reference unavailable" })).toBeVisible();
      await reads(plan, "The room could not be checked. Retry context in Keep in view above to see its drawing.");
      await neverReads(plan, "No supplied architectural drawing is linked to this verified room.");
      await shoot(page, "sheet-room-unchecked", size, plan.locator(".hkf-reference-preview"));
      await shoot(page, "sheet-room-unchecked-keep", size, keep);
    });

    test("sheet-cancelled: the event is no longer going ahead", async ({ page }) => {
      await openSheet(page, cancelledAnswers());
      const keep = page.locator(".hkf-keep");
      await reads(keep, "The requested event is no longer going ahead. The setup sheet remains available.");
      await shoot(page, "sheet-cancelled", size, keep, { whole: true });
      // The copy a crew takes to the room: what the browser prints of this screen.
      await page.emulateMedia({ media: "print" });
      const paper = page.locator(".hk-print-only");
      await expect(paper).toBeVisible();
      await reads(paper, "The requested event is no longer going ahead.");
      await reads(paper, "No longer going ahead");
      await neverReads(paper, "No booking holds this room yet");
      await shoot(page, "sheet-cancelled-print", size, paper, { paper: true });
    });

    test("captures-loading: the last tile still on its way", async ({ page }) => {
      // Never answered: the tile is still loading when the picture is taken.
      const status = await openCaptures(page, (file) => (file === LAST_TILE ? new Promise<void>(() => undefined) : null));
      test.setTimeout(150_000);
      await expect(status).toContainText("Loading 4/5 tiles", { timeout: 120_000 });
      await shoot(page, "captures-loading", size, status);
    });

    test("captures-failed: one tile failed, and the rest are drawn", async ({ page }) => {
      const status = await openCaptures(page, (file, route) => (file === FIRST_TILE ? route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" }) : null));
      await expect.soft(status).toContainText(LOOK === "after" ? "1 tile failed" : "1 tiles failed", { timeout: 8_000 });
      if (LOOK === "after") await expect.soft(status).toContainText("across 4 tiles", { timeout: 8_000 });
      await shoot(page, "captures-failed", size, status);
    });
  });
}
