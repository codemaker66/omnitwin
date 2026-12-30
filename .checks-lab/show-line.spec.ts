import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import {
  ChangeFeedItemSchema, EventDayOpsBoardSchema, HallkeeperSheetSummarySchema, HallkeeperSheetV2Schema, NextSetupSheetsSchema, SHEET_LINE_REFUSALS, SheetPaperCheckResultSchema, lineChangeWords, linesSinceApproved, sheetLineSource,
  type ChangeSheetLine, type HallkeeperSheetV2, type NextSetupSheet, type NextSetupSheets, type SheetLineChange, type SheetLineChanges, type SheetPaperCheckResult,
} from "@omnitwin/types";
import type { Enquiry } from "../src/api/enquiries.js";
import { unreadableOnPaper, unreadableText } from "./support/readability.js";

test.use({ deviceScaleFactor: 2, locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });

/** The moment as the owner is to see it: a window that holds the whole form, and put back as it was. */
async function show(page: Page, name: string, width: number, at: string | null, tall: number, block: "start" | "center" | "end" | "only" = "start", phone = 844): Promise<void> {
  if (width !== 390 && width !== 1440) return;
  const was = page.viewportSize();
  await page.setViewportSize({ width, height: width < 500 ? phone : tall });
  await page.waitForTimeout(600);
  const file = `${process.env["LAB_OUT"] ?? "test-results"}/${name}-${String(width)}.png`;
  if (at !== null && block === "only") {
    // A picture of a part taller than the window catches the hidden link of the page's head in its middle.
    await page.addStyleTag({ content: ".dashboard-layout-skip:not(:focus) { visibility: hidden !important; }" });
    await page.locator(at).first().screenshot({ path: file, animations: "disabled" });
    if (was !== null) await page.setViewportSize(was);
    return;
  }
  if (at !== null) await page.locator(at).first().evaluate((one, where) => { one.scrollIntoView({ block: where, behavior: "instant" }); }, block === "only" ? "start" : block);
  await page.waitForTimeout(500);
  await page.screenshot({ path: file });
  if (was !== null) await page.setViewportSize(was);
}

const planOf = (top: number, chairsAtTop: number, lectern: boolean): unknown => {
  let made = 0;
  const one = (name: string, category: string, x: number, z: number, widthM: number, depthM: number, rotationY = 0, collisionType = "box"): unknown => {
    made += 1;
    return { objectId: `90000000-0000-4000-8000-${String(made).padStart(12, "0")}`, assetDefinitionId: "90000000-0000-4000-9000-000000000001", name, category, x, z, rotationY, scale: 1, widthM, depthM, collisionType };
  };
  const rounds = Array.from({ length: 12 }, (_, at) => ({ x: 2.6 + (at % 6) * 3.16, z: at < 6 ? 4.35 : 7.85 }));
  return {
    coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10 }, { x: 0, z: 10 }],
    objects: [
      ...rounds.flatMap(({ x, z }) => [one("6ft Round Table", "table", x, z, 1.83, 1.83, 0, "cylinder"), ...Array.from({ length: 10 }, (_, seat) => {
        const turn = (seat / 10) * 2 * Math.PI + Math.PI / 10;
        return one("Banquet Chair", "chair", x + Math.cos(turn) * 1.22, z + Math.sin(turn) * 1.22, 0.45, 0.5, Math.PI / 2 - turn);
      })]),
      ...Array.from({ length: top }, (_, at) => one("6ft Trestle Table", "table", 10.5 + (at - (top - 1) / 2) * 1.83, 1.05, 1.83, 0.76)),
      ...Array.from({ length: chairsAtTop }, (_, at) => one("Banquet Chair", "chair", 10.5 + (at - (chairsAtTop - 1) / 2) * 0.72, 0.36, 0.45, 0.5)),
      ...(lectern ? [one("Lectern", "other", 6.2, 1.05, 0.6, 0.5)] : []),
    ],
  };
};

// Pictures of one line of the approved setup sheet, changed by the venue: at rest, open, changed, changed back, by a
// colleague meanwhile, refused, not told whether it went, a sheet with four changes, the hallkeeper's view, the public
// check of an old copy, words that wait in a form that was closed, a line nobody can tell about seen from the next page
// of the list, a doubt that ends by itself, the cloths' line under its tables' new note, the changes of another plan of
// the room, a sheet that is read for no event (by an owner who is not let in, by the venue, and from its printed copy),
// the change in the event's list with its way to the sheet, the words above the pack's tasks, and the printed page; on
// a phone and at a desk. Then the first screen after sign-in, which names
// the next approved sheets, at 1440, 1200 and 1024. Every name is made up, and the API is a
// stand-in that lays its changes over the sheet as the real one does. Not part of the product.
//
//   Copy beside packages/web/e2e/support as packages/web/e2e/look-line.spec.ts and play it like any browser case;
//   LAB_OUT names the folder for the pictures.

test.use({ launchOptions: { args: ["--lang=en-GB"] }, locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block" });

const API = "http://localhost:3001";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [HALL, ROOM, EVENT, SHEET, SNAPSHOT] = [uuid(2), uuid(10), uuid(301), uuid(401), uuid(501)];
const NOW = "2026-10-03T08:41:00.000Z";
const at = (hhmm: string): string => new Date(`2026-10-03T${hhmm}:00.000+01:00`).toISOString();

const TABLE = "furniture|Centre|6ft Round Table|0";
const CLOTH = "dress|Centre|White table cloth, floor length|1";
const PLAN = {
  [TABLE]: { name: "6ft Round Table", category: "table", qty: 12, notes: "Keep the aisle to the north doors clear" },
  "furniture|Centre|Banquet Chair|0": { name: "Banquet Chair", category: "chair", qty: 120, notes: "" },
  "furniture|North wall|Lectern|0": { name: "Lectern", category: "lectern", qty: 1, notes: "" },
  "furniture|North wall|Folding screen, oak and linen, four panels|0": { name: "Folding screen, oak and linen, four panels", category: "decor", qty: 2, notes: "" },
  "furniture|South wall|6ft Trestle Table|0": { name: "6ft Trestle Table", category: "table", qty: 4, notes: "" },
  "furniture|South wall|Coat rail|0": { name: "Coat rail", category: "other", qty: 3, notes: "By the cloakroom door" },
  "furniture|South wall|Easel|0": { name: "Easel", category: "other", qty: 1, notes: "" },
  // The cloths repeat the note of the tables they lie on.
  [CLOTH]: { name: "White table cloth, floor length", category: "decor", qty: 12, notes: "Keep the aisle to the north doors clear" },
} as const satisfies Record<string, { name: string; category: string; qty: number; notes: string }>;
type Row = keyof typeof PLAN;
const EVERY_ROW = Object.keys(PLAN) as Row[];
/** The four lines of the sheet; one with a second page of its list has the three of the south wall as well. */
const ROWS = EVERY_ROW.filter((key) => !key.includes("|South wall|") && key !== CLOTH);
const isRow = (key: string): key is Row => key in PLAN;
const zoneOf = (key: Row): string => key.split("|")[1] ?? "";

const FIONA = { id: uuid(902), name: "Fiona Grant", email: "fiona@venue.test", role: "manager" } as const;
const ELAINE = { id: uuid(901), name: "Ross Hay", email: "elaine@venue.test", role: "hallkeeper" } as const;
/** Drew the plan, from outside the venue; the venue has not let them in to its event. */
const MORAG = { id: uuid(903), name: "Morag Kerr", email: "morag@planner.test", role: "planner" } as const;
type Person = typeof FIONA | typeof ELAINE | typeof MORAG;

interface Hall {
  made: SheetLineChange[];
  otherPlans: SheetLineChanges["otherPlans"];
  /** The sheet is read for no event, and a line was changed for one: what its reader does next. */
  forNoEvent: SheetLineChanges["changedForEvent"] | null;
  /** The answers of a press and of a reading, where they are not the server's own. */
  press: "takes it" | "is cut off" | "is made and cut off" | "signed out"; reading: "answers" | "is cut off";
  checked: Record<string, string>; quantities: Record<string, number>;
  standing: SheetPaperCheckResult;
  rows: readonly Row[];
  readonly unanswered: string[];
}

const change = (hall: Pick<Hall, "made">, rowKey: Row, nowQuantity: number, more: Partial<SheetLineChange> = {}): SheetLineChange => ({
  number: hall.made.length + 1, rowKey, name: PLAN[rowKey].name, zone: zoneOf(rowKey), wasQuantity: numberOf(hall, rowKey), nowQuantity,
  why: null, by: FIONA.name, mine: false, at: NOW, ...more,
});
const ownOf = (hall: Pick<Hall, "made">, rowKey: Row): SheetLineChange[] => hall.made.filter((made) => made.rowKey === rowKey);
const numberOf = (hall: Pick<Hall, "made">, rowKey: Row): number => ownOf(hall, rowKey).at(-1)?.nowQuantity ?? PLAN[rowKey].qty;
const noted = (hall: Pick<Hall, "made">, rowKey: Row): SheetLineChange | undefined => ownOf(hall, rowKey).filter((made) => made.note !== undefined).at(-1);
/** The change that a line's note stands from: its own, or for the cloths their tables'. */
const noteChange = (hall: Pick<Hall, "made">, rowKey: Row): SheetLineChange | undefined => noted(hall, rowKey) ?? (rowKey === CLOTH ? noted(hall, TABLE) : undefined);
const noteOf = (hall: Pick<Hall, "made">, rowKey: Row): string => noteChange(hall, rowKey)?.note?.now ?? PLAN[rowKey].notes;

function sheetOf(hall: Hall, reader: Person): HallkeeperSheetV2 {
  const changed = hall.rows.filter((key) => ownOf(hall, key).length > 0 || noteChange(hall, key) !== undefined);
  const phases = [...new Set(hall.rows.map((key) => (key === CLOTH ? "dress" as const : "furniture" as const)))];
  return HallkeeperSheetV2Schema.parse({
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
    space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
    config: { id: SHEET, name: "Chamber dinner", layoutStyle: "dinner-banquet", guestCount: 120 },
    timing: { eventStart: at("18:30"), setupBy: at("16:00"), bufferMinutes: 150 },
    instructions: null, diagramUrl: null, floorPlan: planOf(0, 0, true),
    approval: { version: 3, approvedAt: "2026-10-01T15:12:00.000Z", approverName: FIONA.name },
    phases: phases.map((phase) => {
      const rows = hall.rows.filter((key) => (key === CLOTH) === (phase === "dress"));
      return { phase, zones: ["Centre", "North wall", "South wall"].filter((zone) => rows.some((key) => zoneOf(key) === zone)).map((zone) => ({
        zone, rows: rows.filter((key) => zoneOf(key) === zone).map((key) => ({
          key, name: PLAN[key].name, category: PLAN[key].category, qty: numberOf(hall, key), afterDepth: 0, isAccessory: key === CLOTH, notes: noteOf(hall, key),
        })),
      })) };
    }),
    totals: { entries: [], totalRows: hall.rows.length, totalItems: hall.rows.reduce((sum, key) => sum + PLAN[key].qty, 0) },
    webViewUrl: `http://localhost:5173/hallkeeper/${SHEET}`, generatedAt: NOW,
    paperCheck: {
      url: `http://localhost:5173/sheet-check?s=${SNAPSHOT}&v=3&h=0123456789abcdef`,
      qr: { size: 21, rows: Array.from({ length: 21 }, (_, y) => Array.from({ length: 21 }, (_cell, x) => ((x * y) % 3 === 0 ? "1" : "0")).join("")) },
    },
    lineChanges: hall.forNoEvent !== null
      ? { version: 3, eventId: null, mayChange: false, made: [], otherPlans: [], lines: [], changedForEvent: hall.forNoEvent } satisfies SheetLineChanges
      : {
        version: 3, eventId: EVENT, mayChange: reader.role === "manager", made: hall.made.map((made) => ({ ...made, mine: made.by === reader.name })), otherPlans: hall.otherPlans,
        lines: changed.map((key) => {
          const note = noteChange(hall, key);
          return {
            rowKey: key, onPlan: PLAN[key].qty, noteChanged: note !== undefined, last: Math.max(ownOf(hall, key).at(-1)?.number ?? 0, note?.number ?? 0),
            ...(note === undefined ? {} : { approvedNote: PLAN[key].notes, ...(note.rowKey === key ? {} : { noteBy: note.number }) }),
          };
        }),
      } satisfies SheetLineChanges,
  });
}

async function serve(context: BrowserContext, reader: Person): Promise<Hall> {
  const hall: Hall = { made: [], otherPlans: [], forNoEvent: null, press: "takes it", reading: "answers", checked: {}, quantities: {}, standing: { state: "current", version: 3, lines: "as_printed" }, rows: ROWS, unanswered: [] };
  const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
  const refuse = (route: Route, status: number, code: string, error: string, details?: unknown): Promise<void> => route.fulfill({ status, json: { error, code, details } });
  const on = (path: string, answer: (route: Route) => Promise<void>): Promise<unknown> => context.route(`${API}${path}`, answer);
  await on("/**", (route) => { hall.unanswered.push(route.request().url()); return refuse(route, 404, "NOT_FOUND", "Not in this fixture"); });
  await on("/notifications**", (route) => json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []));
  const room = { id: ROOM, venueId: HALL, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10 }, { x: 0, y: 10 }] };
  await on(`/venues/${HALL}`, (route) => json(route, {
    id: HALL, name: "Trades Hall Glasgow", slug: "a-house", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [room],
  }));
  await on(`/configurations/${SHEET}`, (route) => json(route, {
    id: SHEET, spaceId: ROOM, venueId: HALL, userId: null, name: "Chamber dinner", isPublicPreview: false, revision: 3, objects: [], metadata: null, reviewStatus: "approved", guestCount: 120,
  }));
  await on(`/configurations/${SHEET}/review/available-transitions`, (route) => json(route, { configurationId: SHEET, currentStatus: "approved", availableTransitions: [], internalDemoReviewEligible: false }));
  // An approved sheet's page asks for the last version sent for approval: none waits.
  await on(`/configurations/${SHEET}/snapshot/latest`, (route) => refuse(route, 404, "NOT_FOUND", "No snapshot"));
  await on("/public/sheet-check**", (route) => json(route, SheetPaperCheckResultSchema.parse(hall.standing)));
  await on(`/hallkeeper/${SHEET}/v2**`, (route) => (hall.reading === "is cut off" ? route.abort("connectionreset") : json(route, sheetOf(hall, reader))));
  await on(`/hallkeeper/${SHEET}/progress**`, async (route) => {
    const scope = { configId: SHEET, eventId: EVENT, linkedEvents: 1 };
    if (route.request().method() === "GET") return json(route, { ...scope, checked: hall.checked, quantities: hall.quantities });
    const body = route.request().postDataJSON() as { rowKey: string; checked: boolean; quantity?: number };
    if (body.checked) { hall.checked = { ...hall.checked, [body.rowKey]: NOW }; hall.quantities = { ...hall.quantities, [body.rowKey]: body.quantity ?? 0 }; }
    return json(route, { ...scope, rowKey: body.rowKey, checked: body.checked, checkedAt: NOW, quantity: body.quantity ?? null });
  });
  await on(`/hallkeeper/${SHEET}/line-changes/looked`, (route) => { hall.otherPlans = []; return route.fulfill({ status: 204 }); });
  await on(`/hallkeeper/${SHEET}/line-changes`, (route) => {
    if (hall.press === "is cut off") return route.abort("connectionreset");
    if (hall.press === "signed out") return refuse(route, 401, "UNAUTHORIZED", "Sign in");
    const body = route.request().postDataJSON() as ChangeSheetLine;
    if (!isRow(body.rowKey)) return refuse(route, 409, SHEET_LINE_REFUSALS.noSuchLine, "The approved sheet has no such line. Read it again.");
    const last = ownOf(hall, body.rowKey).at(-1);
    if ((last?.number ?? 0) !== body.read) {
      return refuse(route, 409, SHEET_LINE_REFUSALS.changedSince, "Somebody changed this line.", { quantity: numberOf(hall, body.rowKey), note: noteOf(hall, body.rowKey), by: last?.by ?? null, at: last?.at ?? NOW, last: last?.number ?? 0 });
    }
    hall.made = [...hall.made, change(hall, body.rowKey, body.quantity, {
      by: reader.name, press: route.request().headers()["idempotency-key"], why: body.why ?? null,
      ...(body.note === undefined ? {} : { note: { was: noteOf(hall, body.rowKey), now: body.note } }),
    })];
    if (hall.press === "is made and cut off") return route.abort("connectionreset");
    return json(route, { change: hall.made.length, sheet: sheetOf(hall, reader) }, 201);
  });
  await context.addInitScript((user) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
  }, { ...reader, platformRole: "none", venueId: HALL });
  return hall;
}

/** The event's own page on the day: a changed line and a changed number of guests in its list, and two tasks from the plan's handoff pack. */
async function serveTheEvent(context: BrowserContext, hall: Hall, reader: Person): Promise<void> {
  const [pack, hash] = [uuid(601), "d".repeat(64)];
  const task = (n: number, title: string): Record<string, unknown> => ({
    id: uuid(610 + n), handoffPackId: pack, taskGroupId: null, phaseId: null, kind: "setup", title, detail: "From the approved plan of the Grand Hall.",
    status: "todo", sortOrder: n, dueLabel: "Before doors", sourceRef: "handoff-pack-v1", createdAt: NOW, updatedAt: NOW,
  });
  const board = EventDayOpsBoardSchema.parse({
    event: { id: EVENT, venueId: HALL, createdBy: null, name: "Chamber dinner", eventType: "dinner", status: "ready_for_ops", startsAt: at("18:30"), endsAt: at("23:30"), guestCount: 120, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW },
    phases: [],
    handoffPack: {
      pack: { id: pack, eventId: EVENT, configId: SHEET, snapshotId: SNAPSHOT, snapshotHash: hash, version: 1, status: "compiled", sourceLabel: "Approved configuration snapshot v3", summary: "Grand Hall dinner handoff.", createdBy: null, compiledAt: NOW, updatedAt: NOW },
      taskGroups: [], opsTasks: [task(1, "Set 12 x 6ft Round Table"), task(2, "Set 120 x Banquet Chair")],
      furniturePickList: { id: uuid(620), handoffPackId: pack, title: "Pick list", totalItems: 132, createdAt: NOW },
      pickListItems: [], supplierInstructions: [], loadInSequence: [], breakdownSequence: [], roomFlipPlans: [],
      beoDocument: { id: uuid(621), handoffPackId: pack, title: "BEO", body: "Internal operations handoff.", sourceSnapshotHash: hash, safeStatus: "internal_operations_handoff", createdAt: NOW },
      snapshotDiff: { id: uuid(622), handoffPackId: pack, previousSnapshotHash: null, currentSnapshotHash: hash, addedCount: 0, removedCount: 0, changedCount: 0, summary: "No changes.", payload: { added: [], removed: [], changed: [] }, createdAt: NOW },
    },
    assignments: [], issues: [], statusUpdates: [], setupProgress: { totalTasks: 2, doneTasks: 0, blockedTasks: 0, activeTasks: 2, percent: 0 }, supplierArrivals: [], escalationNotes: [],
    changesSinceLastHandoff: { handoffPackId: pack, summary: "No changes.", added: [], removed: [], changed: [], currentSnapshotHash: hash, previousSnapshotHash: null },
    sourceStatus: "ready",
  });
  const entry = {
    id: uuid(631), eventId: EVENT, venueId: HALL, configurationId: SHEET, proposalId: null, handoffPackId: null, actorUserId: FIONA.id, actorRole: "staff", actorLabel: FIONA.name,
    sourceKind: "event", sourceId: sheetLineSource("0123456789abcdef0123456789abcdef01234567"), title: "One line of the setup sheet changed",
    summary: `${lineChangeWords({ name: "6ft Round Table", place: "Centre", wasQuantity: 12, nowQuantity: 13 })} Grand Hall, version 3 of the sheet.`, beforeSummary: "12 × 6ft Round Table", afterSummary: "13 × 6ft Round Table",
    affectedSurfaces: ["furniture"], audienceRoles: ["staff", "hallkeeper"], riskLevel: "attention", requiresHallkeeperAcknowledgement: true, createdAt: at("09:41"),
  };
  const waiting = [entry, { ...entry, id: uuid(632), sourceId: uuid(633), title: "Guest count changed", summary: "130 guests, was 120.", beforeSummary: "120", afterSummary: "130" }].map((one) => ChangeFeedItemSchema.parse(one));
  const answer = (path: string, data: () => unknown): Promise<unknown> => context.route(`${API}${path}`, (route) => route.fulfill({ json: { data: data() } }));
  await answer(`/events/${EVENT}/ops-board`, () => board);
  await answer(`/events/${EVENT}/change-feed**`, () => waiting);
  await answer(`/events/${EVENT}/changes-awaiting-acknowledgement`, () => waiting);
  await answer(`/events/${EVENT}/change-acknowledgements**`, () => []);
  await context.route(`${API}/events/${EVENT}/mission`, (route) => route.fulfill({ status: 404, json: { error: "No mission", code: "NOT_FOUND" } }));
  await answer(`/hallkeeper/${SHEET}/summary**`, () => HallkeeperSheetSummarySchema.parse({
    configId: SHEET, readyBy: at("16:00"), eventStart: at("18:30"), total: hall.rows.length, checked: 0, changedLines: linesSinceApproved(sheetOf(hall, reader)),
  }));
}

async function openSheet(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(`/hallkeeper/${SHEET}`);
  await expect(page.getByRole("checkbox", { name: /6ft Round Table/u })).toBeEnabled({ timeout: 30_000 });
}
/** The page takes no second tap of the same finger: half a second passes before the next press. */
const settle = (page: Page): Promise<void> => page.waitForTimeout(700);
const kept = (name: string): string => `${process.env["LAB_OUT"] ?? "test-results"}/${name.replaceAll(", ", "-").replaceAll(" ", "-")}`;
const changeButton = (page: Page) => page.getByRole("button", { name: "Change 6ft Round Table, Centre", exact: true });
const form = (page: Page) => page.getByRole("form", { name: "Change 6ft Round Table, Centre" });
const field = (page: Page) => page.getByRole("textbox", { name: "6ft Round Table: how many now?", exact: true });
const line = (page: Page) => page.getByRole("checkbox", { name: /6ft Round Table/u });

for (const [size, width, height] of [["a phone", 390, 844], ["a desk", 1440, 900]] as const) {
  test.describe(`one line of the sheet, on ${size}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 768 });

    /** One state: nothing wider than the page, nothing unreadable, every button a finger's height, and its two pictures. */
    async function look(page: Page, name: string): Promise<void> {
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(wide, `${name}: the page does not scroll sideways`).toBeLessThanOrEqual(0);
      expect(await unreadableText(page, ".hkf-app", name)).toEqual([]);
      const low = await page.locator(".hkf-change button, .hkf-change input, .hkf-change textarea, .hkf-change-line, .hk-changes summary, .hk-changes button, .hkf-line-news button")
        .evaluateAll((all) => all.filter((one) => one.getClientRects().length > 0 && one.getBoundingClientRect().height < 44).map((one) => one.textContent));
      expect(low, `${name}: a finger's height`).toEqual([]);
      await page.screenshot({ path: kept(`${name}, ${size}, as it stands.png`) });
      await page.screenshot({ path: kept(`${name}, ${size}.png`), fullPage: true });
      await settle(page);
    }
    /** The words that answer a press are where they are looked for: wholly on the screen, above its edge. */
    const inSight = (page: Page): Promise<void> => expect(form(page).getByRole("alert")).toBeInViewport({ ratio: 1 });

    test("at rest, open, changed, and changed back", async ({ page, context }) => {
      const hall = await serve(context, FIONA);
      hall.checked = { [TABLE]: at("09:20") };
      hall.quantities = { [TABLE]: 12 };
      await openSheet(page);
      await expect(line(page)).toBeChecked();
      await look(page, "1 at rest");

      await changeButton(page).scrollIntoViewIfNeeded();
      const top = (await line(page).boundingBox())?.y;
      await changeButton(page).click();
      await expect(field(page)).toBeFocused();
      expect(await field(page).evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0))).toBe("12");
      await expect(form(page)).toContainText("This line was checked at 09:20. That check will not stand once the line is changed.");
      // The whole form is in sight, and where it had room already nothing moved to make it.
      await expect(form(page), "the form is in sight, once the page has come to rest").toBeInViewport({ ratio: 1 });
      test.info().annotations.push({ type: "the line's place before and after", description: `${String(top)} and ${String((await line(page).boundingBox())?.y)}` });
      await look(page, "2 open");
      await page.keyboard.type("13");
      const press = page.getByRole("button", { name: "Change to 13", exact: true });
      await expect(press).toBeVisible();
      await look(page, "2 typed");
      await show(page, "line-form", width, ".hkf-change", 1000, "center");
      await press.click();
      await expect(line(page)).toContainText("Was 12. Changed by you, 09:41. The plan shows 12.");
      await expect(line(page)).not.toBeChecked();
      await expect(changeButton(page)).toBeFocused();
      await look(page, "3 changed");
      hall.made = [...hall.made, change(hall, "furniture|Centre|Banquet Chair|0", 130, { at: at("09:41") })];
      await openSheet(page);
      await show(page, "line-changed", width, null, 1000);

      await changeButton(page).click();
      await page.keyboard.type("12");
      await page.getByRole("button", { name: "Change to 12", exact: true }).click();
      await expect(line(page)).toContainText("As approved. Changed back by you, 09:41.");
      await look(page, "4 changed back");
      expect(hall.unanswered, "every question the sheet asks has an answer").toEqual([]);
    });

    test("with its note and why, and a number that is none", async ({ page, context }) => {
      const hall = await serve(context, FIONA);
      await openSheet(page);
      await changeButton(page).click();
      await field(page).fill("a dozen");
      await page.keyboard.press("Enter");
      await expect(form(page).getByRole("alert")).toContainText("Write a whole number");
      await look(page, "5 not a number");
      await field(page).fill("13");
      await page.getByRole("button", { name: "Change the note, or say why", exact: true }).click();
      await page.getByRole("textbox", { name: "Note on this line", exact: true }).fill("Keep the aisle to the north doors clear. The thirteenth stands by the east windows, where the tea urn was on the plan.");
      await page.getByRole("textbox", { name: "Why (optional)", exact: true }).fill("Ten more are coming");
      await look(page, "5 note and why");
      await page.getByRole("button", { name: "Change to 13 and the note", exact: true }).click();
      await expect(line(page)).toContainText("The thirteenth stands by the east windows");
      await look(page, "5 note changed");
      expect(hall.unanswered).toEqual([]);
    });

    test("changed by a colleague meanwhile", async ({ page, context }) => {
      const hall = await serve(context, FIONA);
      await openSheet(page);
      await changeButton(page).click();
      await page.keyboard.type("13");
      hall.made = [change(hall, TABLE, 14, { by: "Ailsa Reid", at: at("09:40") })];
      await page.getByRole("button", { name: "Change to 13", exact: true }).click();
      await expect(form(page).getByRole("alert")).toContainText("Ailsa Reid changed this line at 09:40, after you had read it. It says 14 now.");
      await expect(field(page)).toHaveValue("13");
      await inSight(page);
      await look(page, "6 by a colleague, at the press");
      // Closing a line that was changed meanwhile reads the sheet again: what is asked before that has come is asked of the older reading.
      const readAgain = page.waitForResponse((answer) => new URL(answer.url()).pathname.endsWith(`/hallkeeper/${SHEET}/v2`));
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await readAgain;
      await settle(page);

      // The open sheet asks whether it still stands, as it does when the connection comes back.
      hall.standing = { state: "superseded", currentVersion: 3, lines: "changed" };
      await page.evaluate(() => { window.dispatchEvent(new Event("online")); });
      const mark = page.getByRole("alert", { name: "A line has changed" });
      await expect(mark).toBeVisible();
      await look(page, "6 by a colleague, on the open sheet");
      hall.standing = { state: "current", version: 3, lines: "as_printed" };
      await mark.getByRole("button", { name: "Read the sheet again", exact: true }).click();
      await expect(mark).toHaveCount(0);
      expect(hall.unanswered).toEqual([]);
    });

    test("scrolled away by the scrollbar while the sheet is still being read again", async ({ page, context }) => {
      const hall = await serve(context, FIONA);
      await openSheet(page);
      let arrives = (): void => undefined;
      const late = new Promise<void>((done) => { arrives = done; });
      await page.route((url) => url.pathname.endsWith(`/hallkeeper/${SHEET}/v2`), async (route) => { await late; await route.fallback(); });
      await changeButton(page).click();
      await page.keyboard.type("13");
      hall.made = [change(hall, TABLE, 14, { by: "Ailsa Reid", at: at("09:40") })];
      await page.getByRole("button", { name: "Change to 13", exact: true }).click();
      const answer = form(page).getByRole("alert");
      await expect(answer).toContainText("It says 14 now.");
      await inSight(page);
      await settle(page);
      // A scrollbar sends no wheel, no finger and no key: only the scroll itself.
      const away = await answer.evaluate((said) => {
        window.scrollTo({ top: 0, behavior: "instant" });
        const { top, bottom } = said.getBoundingClientRect();
        return bottom <= 0 || top >= window.innerHeight;
      });
      process.stdout.write(`SCROLLBAR out of sight: ${String(away)}\n`);
      arrives();
      await expect(line(page)).toContainText("Was 12. Changed by Ailsa Reid");
      await settle(page);
      if (away) expect(await page.evaluate(() => window.scrollY)).toBe(0);
      expect(hall.unanswered).toEqual([]);
    });

    test("refused, and not told whether it went", async ({ page, context }) => {
      const hall = await serve(context, FIONA);
      await openSheet(page);
      await changeButton(page).click();
      await page.keyboard.type("13");
      const press = page.getByRole("button", { name: "Change to 13", exact: true });
      hall.press = "signed out";
      await press.click();
      await expect(form(page).getByRole("alert")).toContainText("Your sign-in has expired, so nothing was changed.");
      await inSight(page);
      await look(page, "7 refused");
      hall.press = "is cut off";
      hall.reading = "is cut off";
      await press.click();
      await expect(form(page).getByRole("alert")).toContainText("nobody can tell from here whether the line was changed");
      await expect(field(page)).toHaveValue("13");
      await inSight(page);
      await look(page, "8 nobody can tell");
      hall.press = "signed out";
      await press.click();
      await expect(form(page).getByRole("alert")).toContainText("nobody can tell from here whether the line was changed the first time");
      await inSight(page);
      await look(page, "8 refused after no answer");
      hall.press = "takes it";
      hall.reading = "answers";
      await press.click();
      await expect(line(page)).toContainText("Was 12. Changed by you");
      expect(hall.made).toHaveLength(1);
      expect(hall.unanswered).toEqual([]);
    });

    test("words that wait, and a line nobody can tell about, seen from the next page of the list", async ({ page, context }) => {
      const hall = await serve(context, FIONA);
      hall.rows = EVERY_ROW;
      await openSheet(page);
      await changeButton(page).click();
      await page.keyboard.type("13");
      await page.keyboard.press("Escape");
      await expect(form(page)).toHaveCount(0);
      await expect(changeButton(page)).toBeFocused();
      await expect(changeButton(page)).toHaveAccessibleDescription("What you typed is not sent. It is still here when you press Change again.");
      await look(page, "8a closed with words waiting");
      await page.getByRole("button", { name: "Next setup items", exact: true }).click();
      await expect(page.getByText("What you typed for “6ft Round Table” is not sent. It is still at the line.", { exact: true })).toBeVisible();
      await look(page, "8a words waiting, from the next page of the list");
      await page.getByRole("button", { name: "Go to the line", exact: true }).click();
      await expect(field(page)).toHaveValue("13");
      await settle(page);

      hall.press = "is cut off";
      hall.reading = "is cut off";
      await page.getByRole("button", { name: "Change to 13", exact: true }).click();
      await expect(form(page).getByRole("alert")).toContainText("nobody can tell from here whether the line was changed");
      await settle(page);
      await page.getByRole("button", { name: "Next setup items", exact: true }).click();
      await expect(page.getByText("Nobody can tell yet whether “6ft Round Table” was changed: what to do is said at the line.", { exact: true })).toBeVisible();
      await look(page, "8b nobody can tell, from the next page of the list");
      expect(hall.unanswered).toEqual([]);
    });

    test("a doubt that ends by itself, and a colleague's change after one's own", async ({ page, context }) => {
      const hall = await serve(context, FIONA);
      await openSheet(page);
      await changeButton(page).click();
      await page.keyboard.type("13");
      hall.press = "is cut off";
      hall.reading = "is cut off";
      await page.getByRole("button", { name: "Change to 13", exact: true }).click();
      await expect(form(page).getByRole("alert")).toContainText("nobody can tell from here whether the line was changed");
      // The connection is back: the page reads the sheet by itself, and the sheet does not have it.
      hall.reading = "answers";
      await page.evaluate(() => { window.dispatchEvent(new Event("online")); });
      await expect(form(page).getByRole("alert")).toContainText("the sheet as it is now does not have your change");
      await look(page, "8c the doubt has ended, not on the sheet");
      // Pressed again it is made, and that answer is lost too; a colleague changes the line before the page can look.
      await settle(page);
      hall.reading = "is cut off";
      hall.press = "is made and cut off";
      await page.getByRole("button", { name: "Change to 13", exact: true }).click();
      await expect(form(page).getByRole("alert")).toContainText("nobody can tell from here whether the line was changed");
      hall.made = [...hall.made, change(hall, TABLE, 14, { by: "Ailsa Reid" })];
      hall.reading = "answers";
      await page.evaluate(() => { window.dispatchEvent(new Event("online")); });
      await expect(page.getByText("6ft Round Table. Your change to 13 was made. Ailsa Reid has changed it since: it says 14 now.", { exact: true }).locator("visible=true").first()).toBeVisible();
      await expect(form(page)).toHaveCount(0);
      await look(page, "8d made, and changed since by a colleague");
      expect(hall.unanswered).toEqual([]);
    });

    test("the cloths' line, once the tables' note was changed", async ({ page, context }) => {
      const hall = await serve(context, ELAINE);
      hall.rows = [...ROWS, CLOTH];
      hall.made = [change(hall, TABLE, 12, { at: at("09:41"), note: { was: PLAN[TABLE].notes, now: "Table 4: nut allergy. Clean cloths only" } })];
      hall.made = [...hall.made, change(hall, CLOTH, 13, { at: at("09:41") })];
      hall.checked = { [CLOTH]: at("09:20") };
      hall.quantities = { [CLOTH]: 13 };
      await openSheet(page);
      // The list shows one part of the setup at a time, and the cloths are laid after the furniture.
      await page.getByLabel("Setup category").selectOption("dress");
      const cloth = page.getByRole("checkbox", { name: /White table cloth/u });
      await cloth.scrollIntoViewIfNeeded();
      await expect(cloth).toContainText("Table 4: nut allergy. Clean cloths only");
      await expect(cloth).not.toContainText("Keep the aisle to the north doors clear");
      await look(page, "9a the cloths line under the tables new note");
      expect(hall.unanswered).toEqual([]);
    });

    test("a sheet that is read for no event: by its owner from outside the venue, by the venue, and from its paper", async ({ page, context }) => {
      const hall = await serve(context, MORAG);
      hall.forNoEvent = "ask_the_venue";
      await openSheet(page);
      const mark = page.getByRole("alert", { name: "A line has changed" });
      await expect(mark).toContainText("The venue has changed a line of this sheet for its event. Ask the venue for the number that holds.");
      await expect(mark.getByRole("button")).toHaveCount(0);
      await look(page, "14 the owner who is not let in");
      hall.forNoEvent = "open_its_event";
      await openSheet(page);
      await expect(mark).toContainText("Open the sheet from its event to see the number that holds.");
      await look(page, "14 the venue, from no event");
      hall.standing = { state: "superseded", currentVersion: 3, lines: "changed_for_its_event" };
      await page.goto(`/sheet-check?s=${SNAPSHOT}&v=3&h=0123456789abcdef&p=2026-10-03T08:02`);
      await expect(page.getByText("This copy does not show it. Ask the venue for the number that holds.", { exact: false })).toBeVisible({ timeout: 30_000 });
      expect(await unreadableText(page, "article", "the check of a copy for no event")).toEqual([]);
      await page.screenshot({ path: kept(`14 the check of its paper, ${size}.png`), fullPage: true });
      expect(hall.unanswered).toEqual([]);
    });

    test("the event's page: the changed line with its way to the sheet, and the words above the pack's tasks", async ({ page, context }) => {
      const hall = await serve(context, ELAINE);
      hall.made = [change(hall, TABLE, 13, { at: at("09:41") })];
      await serveTheEvent(context, hall, ELAINE);
      await page.clock.setFixedTime(new Date(NOW));
      await page.goto(`/ops/events/${EVENT}`);
      const way = page.getByRole("link", { name: "Open the setup sheet", exact: true });
      await expect(way).toHaveAttribute("href", `/hallkeeper/${SHEET}?eventId=${EVENT}`, { timeout: 30_000 });
      expect((await way.boundingBox())?.height ?? 0, "a finger's height").toBeGreaterThanOrEqual(44);
      await way.scrollIntoViewIfNeeded();
      await page.screenshot({ path: kept(`15 the entry with its way to the sheet, ${size}, as it stands.png`) });
      const said = page.getByText("Made from the plan as approved. A line has been changed since: the setup sheet has the number that holds.", { exact: true });
      await said.scrollIntoViewIfNeeded();
      await page.screenshot({ path: kept(`15 above the tasks of the pack, ${size}, as it stands.png`) });
      expect(await unreadableText(page, "main", "the event's page")).toEqual([]);
      await page.screenshot({ path: kept(`15 the page of the event, ${size}.png`), fullPage: true });
      // The page has other parts (the guest numbers, the client's page, suppliers' passes), which are not served here and say so themselves.
      test.info().annotations.push({ type: "not served in this scene", description: [...new Set(hall.unanswered)].join(" ") });
    });

    test("a sheet with four changes, those of another plan of the room, and its printed page", async ({ page, context }) => {
      const hall = await serve(context, FIONA);
      const first = { made: [] as SheetLineChange[] };
      first.made = [change(first, TABLE, 11, { by: "Ailsa Reid", at: "2026-09-30T10:12:00.000Z" })];
      first.made = [...first.made, change(first, "furniture|North wall|Lectern|0", 2, { by: "Ailsa Reid", at: "2026-09-30T10:14:00.000Z" })];
      hall.otherPlans = [{ snapshotId: uuid(502), name: "Chamber dinner, first plan", made: first.made }];
      await openSheet(page);
      const other = page.getByText("2 lines were changed on “Chamber dinner, first plan” before this one was approved. They are not in this one.", { exact: true });
      await expect(other).toBeVisible();
      await look(page, "9 changes of another plan");
      await page.getByRole("button", { name: "I have looked at these", exact: true }).click();
      await expect(other).toHaveCount(0);
      const [, chairs, lectern, screen] = ROWS;
      if (chairs === undefined || lectern === undefined || screen === undefined) throw new Error("four lines");
      for (const [key, now, more] of [
        [TABLE, 13, { by: "Ailsa Reid", at: at("09:05"), why: "Ten more are coming" }],
        [chairs, 130, { by: "Ailsa Reid", at: at("09:06") }],
        [lectern, 0, { at: at("09:20") }],
        [screen, 2, { at: at("09:31"), note: { was: "", now: "Linen side to the room" } }],
      ] as const) hall.made = [...hall.made, change(hall, key, now, more)];
      await openSheet(page);
      const list = page.locator("summary", { hasText: "Version 3, with 4 changes" });
      await look(page, "10 four changes");
      await list.click();
      await expect(page.locator(".hkf-app .hk-changes__list li")).toHaveCount(4);
      await look(page, "10 four changes, listed");

      await page.emulateMedia({ media: "print" });
      const paper = page.locator(".hk-print-only").first();
      await expect(paper).toContainText("Version 3, with 4 changes");
      await expect(paper).toContainText("Was 12. Changed by Ailsa Reid, 3 Oct 09:05. The plan shows 12.");
      expect(await unreadableOnPaper(page, ".hk-print-only", "the printed page")).toEqual([]);
      await page.screenshot({ path: kept(`11 printed page, ${size}.png`), fullPage: true });
      expect(hall.unanswered).toEqual([]);
    });

    test("as the hallkeeper reads it", async ({ page, context }) => {
      const hall = await serve(context, ELAINE);
      hall.checked = { [TABLE]: at("09:20") };
      hall.quantities = { [TABLE]: 12 };
      hall.made = [change(hall, TABLE, 13, { at: at("09:41") })];
      hall.made = [...hall.made, change(hall, "furniture|Centre|Banquet Chair|0", 130, { at: at("09:42") })];
      await openSheet(page);
      await expect(line(page)).not.toBeChecked();
      await expect(line(page)).toContainText("Was 12. Changed by Fiona Grant, 09:41. The plan shows 12.");
      await expect(page.getByRole("button", { name: /^Change /u })).toHaveCount(0);
      await look(page, "12 the hallkeepers view");
      await show(page, "line-floor", width, ".hkf-panel-heading .hkf-progress-number", 1000);
      expect(hall.unanswered).toEqual([]);
    });

    test("the public check of a copy printed before", async ({ page, context }) => {
      const hall = await serve(context, ELAINE);
      hall.standing = { state: "superseded", currentVersion: 3, lines: "changed" };
      await page.clock.setFixedTime(new Date(NOW));
      await page.goto(`/sheet-check?s=${SNAPSHOT}&v=3&h=0123456789abcdef&p=2026-10-03T08:02`);
      await expect(page.getByText("A line has changed since this copy was printed. Ask for a new one.", { exact: true })).toBeVisible({ timeout: 30_000 });
      expect(await unreadableText(page, "article", "the public check")).toEqual([]);
      await page.screenshot({ path: kept(`13 the public check, ${size}.png`), fullPage: true });
      expect(hall.unanswered).toEqual([]);
    });
  });
}

// ---------------------------------------------------------------------------
// The first screen after sign-in: the desk, and beside it the panel with the
// next approved sheets. At 1024 there is no panel, and nothing is asked for.
// ---------------------------------------------------------------------------

const ASKED: Enquiry = {
  id: uuid(601), venueId: HALL, spaceId: ROOM, roomChosen: true, configurationId: null, userId: null, guestEmail: null, guestPhone: null, guestName: null,
  state: "submitted", name: "Morag Kerr", email: "morag@example.test", preferredDate: "2027-06-12", eventType: "Wedding", estimatedGuests: 110, message: null,
  createdAt: "2026-10-02T15:20:00.000Z", updatedAt: "2026-10-02T15:20:00.000Z",
};
const next = (n: number, title: string, room: string, from: string, to: string, layout: string | null = null): NextSetupSheet =>
  ({ configurationId: n === 1 ? SHEET : uuid(700 + n), eventId: n === 1 ? EVENT : uuid(800 + n), title, room, layout, startsAt: from, endsAt: to });
const THREE: readonly NextSetupSheet[] = [
  next(1, "Chamber dinner", "Grand Hall", at("18:30"), at("23:30")),
  next(2, "Hammermen lunch", "Grand Hall", "2026-10-04T11:00:00.000Z", "2026-10-04T14:00:00.000Z"),
  next(3, "Guild lunch", "Saloon", "2026-10-08T11:30:00.000Z", "2026-10-08T14:00:00.000Z"),
];
const FIVE: readonly NextSetupSheet[] = [
  ...THREE.slice(0, 1),
  next(4, "The Incorporation of Bonnetmakers and Dyers of Glasgow, annual dinner and prize-giving with their guests", "Reception Room", "2026-10-04T13:00:00.000Z", "2026-10-04T23:00:00.000Z"),
  next(5, "Morrison wedding", "Grand Hall", "2026-10-05T11:00:00.000Z", "2026-10-05T23:00:00.000Z", "Ceremony"),
  next(5, "Morrison wedding", "Grand Hall", "2026-10-05T11:00:00.000Z", "2026-10-05T23:00:00.000Z", "Dinner"),
  ...THREE.slice(2),
].map((sheet, index) => ({ ...sheet, configurationId: index === 0 ? SHEET : uuid(700 + index) }));

interface Desk { readonly asked: string[]; readonly unanswered: string[] }

/** The desk's own questions, over the sheet's. */
async function serveTheDesk(context: BrowserContext, waiting: readonly Enquiry[], sheets: NextSetupSheets): Promise<Desk> {
  const hall = await serve(context, FIONA);
  const asked: string[] = [];
  const answer = (route: Route, body: Record<string, unknown>): Promise<void> => route.fulfill({ json: body });
  await context.route(`${API}/enquiries**`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== "/enquiries") return answer(route, { data: [] });
    const status = url.searchParams.get("status");
    const rows = waiting.filter((row) => status === null || row.state === status);
    return answer(route, { data: rows, meta: { total: rows.length, limit: 20, offset: 0, order: "created_desc" } });
  });
  await context.route(`${API}/enquiries/reply-alarm`, (route) => route.fulfill({ status: 404, json: { error: "Not found", code: "NOT_FOUND" } }));
  await context.route(`${API}/requests/waiting`, (route) => answer(route, { data: { count: 1 } }));
  await context.route(`${API}/proposals**`, (route) => answer(route, { data: [], meta: { total: 0, limit: 1, offset: 0 } }));
  await context.route(`${API}/bookings**`, (route) => answer(route, { data: [] }));
  await context.route(`${API}/ai/status`, (route) => answer(route, { data: { enabled: false } }));
  await context.route(`${API}/hallkeeper/venues/${HALL}/next-sheets`, (route) => {
    asked.push(route.request().url());
    return answer(route, { data: NextSetupSheetsSchema.parse(sheets) });
  });
  return { asked, unanswered: hall.unanswered };
}

for (const [width, height] of [[1440, 900], [1200, 800], [1024, 768]] as const) {
  test.describe(`the first screen, ${String(width)} wide`, () => {
    test.use({ viewport: { width, height } });
    const panelled = width >= 1180;

    /** One state: nothing wider than the page, nothing unreadable, every row a finger's height, and its picture. */
    async function look(page: Page, name: string): Promise<void> {
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(wide, `${name}: the page does not scroll sideways`).toBeLessThanOrEqual(0);
      if (panelled) {
        expect(await unreadableText(page, ".enq-panel", name)).toEqual([]);
        const low = await page.locator(".enq-sheets a").evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 44).map((one) => one.textContent));
        expect(low, `${name}: a finger's height`).toEqual([]);
      }
      await page.screenshot({ path: kept(`${name}, ${String(width)}.png`) });
    }

    async function openDesk(page: Page): Promise<void> {
      await page.clock.setFixedTime(new Date(NOW));
      await page.goto("/dashboard");
      await expect(page.getByRole("heading", { name: "Enquiries", exact: true }).first()).toBeVisible({ timeout: 30_000 });
      if (panelled) await expect(page.getByRole("region", { name: "Setup sheets, next seven days", exact: true })).toBeVisible();
      else await page.waitForLoadState("networkidle");
    }

    test("with three sheets, under the enquiry that waits longest", async ({ page, context }) => {
      const desk = await serveTheDesk(context, [ASKED], { timeZone: "Europe/London", sheets: [...THREE], more: 0 });
      await openDesk(page);
      await look(page, "14 first screen, three sheets");
      await show(page, "line-first", width, null, 900);
      expect(desk.asked).toHaveLength(panelled ? 1 : 0);
      if (panelled) {
        const row = page.getByRole("link", { name: "Setup sheet: Chamber dinner, today, Saturday 3 October, 18:30, Grand Hall", exact: true });
        await row.focus();
        await page.keyboard.press("Tab");
        await look(page, "14 first screen, the keyboard on a row");
        await row.click();
        await expect(page).toHaveURL(new RegExp(`/hallkeeper/${SHEET}\\?eventId=${EVENT}$`, "u"));
        await expect(changeButton(page)).toBeVisible({ timeout: 30_000 });
      }
    });

    test("all caught up, with five sheets, a very long name and more on the Day Board", async ({ page, context }) => {
      await serveTheDesk(context, [], { timeZone: "Europe/London", sheets: [...FIVE], more: 3 });
      await openDesk(page);
      if (panelled) {
        const rest = page.getByRole("link", { name: "And 3 more on the Day Board", exact: true });
        await rest.scrollIntoViewIfNeeded();
        await expect(rest).toBeInViewport();
      }
      await look(page, "15 first screen, five sheets");
    });
  });
}
