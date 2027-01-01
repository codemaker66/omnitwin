import { expect, test, type BrowserContext, type Locator, type Page, type Route, type TestInfo } from "@playwright/test";
import {
  CalendarResponseSchema, EventDayIssueSchema, EventDayOpsBoardSchema, HallkeeperSheetV2Schema, OpsTaskSchema, SlotObservationSchema,
  type EventDayOpsBoard, type OpsTaskStatus, type SlotObservation,
} from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: one tablet, two people in turn (T-1049), route-mocked.
//
// Elaine works the floor of a dinner with no connection: a fact about the
// room, a check on the setup sheet, a task set to done and an issue. All four
// stay on the tablet, in the browser's own store. Graham signs in on it with
// the connection back. Nothing of hers is sent under his name and nothing goes;
// each place tells him what waits, whose it is and what he can do. When Elaine
// signs in again each goes once, under her, with the key and time of her press.
//
// The API here is a stand-in that keeps what it is sent and, like the real
// one, takes the author of a write from the token it came with: what this
// proves is what the tablet sends, to whom it is told, and what stays.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [HALL, OTHER_VENUE, ROOM, BOOKING, EVENT, PACK, TASK, SHEET, THEIR_SHEET] = [uuid(2), uuid(3), uuid(10), uuid(20), uuid(301), uuid(302), uuid(303), uuid(401), uuid(402)];
const TABLE = "furniture|Centre|6ft Round Table|0";
const LECTERN = "furniture|Centre|Lectern|0";
const HASH = "d".repeat(64);
/** A time on Saturday 3 October 2026 by the hall's clock. */
const at = (hhmm: string, day = "2026-10-03"): string => new Date(`${day}T${hhmm}:00.000+01:00`).toISOString();

interface Person { readonly id: string; readonly name: string; readonly venueId: string }
const ELAINE: Person = { id: uuid(901), name: "Elaine", venueId: HALL };
const GRAHAM: Person = { id: uuid(902), name: "Graham", venueId: HALL };
const MORAG: Person = { id: uuid(903), name: "Morag", venueId: OTHER_VENUE };

const ARRIVES = { timeout: 15_000 };
const SIZES = [["a phone", 390, 844], ["a desk", 1440, 900]] as const;

const DAY = (venueId: string): unknown => CalendarResponseSchema.parse({
  venueId,
  range: { from: at("00:00"), to: at("00:00", "2026-10-04") },
  rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
  entries: venueId === HALL ? [{
    entryType: "booking", id: BOOKING, spaceId: ROOM, kind: "ink", status: "active", state: "ink", title: "Chamber dinner",
    eventType: "dinner", startsAt: at("14:30"), endsAt: at("23:00"), rank: null, jointFlag: false, decisionAt: null,
    ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null, guestCount: 120,
  }] : [],
  conflicts: {
    conflicts: [],
    checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
    },
  },
});

const ITEM = { qty: 1, afterDepth: 0, isAccessory: false, notes: "" };
/** A sheet says the hall's own time as it is read, and the presses made on it are timed by that. */
const setupSheet = (id: string, readAt: string): unknown => HallkeeperSheetV2Schema.parse({
  venue: { name: id === SHEET ? "Trades Hall Glasgow" : "Another house", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
  space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
  config: { id, name: "Chamber dinner", layoutStyle: "dinner-banquet", guestCount: 120 },
  timing: null, instructions: null, diagramUrl: null, approval: null,
  phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
    { key: TABLE, name: "6ft Round Table", category: "table", ...ITEM }, { key: LECTERN, name: "Lectern", category: "other", ...ITEM },
  ] }] }],
  totals: { entries: [], totalRows: 2, totalItems: 2 },
  webViewUrl: `http://localhost:5173/hallkeeper/${id}`, generatedAt: readAt,
});

function task(status: OpsTaskStatus): unknown {
  return {
    id: TASK, handoffPackId: PACK, taskGroupId: null, phaseId: null, kind: "setup", title: "Set 18 round tables",
    detail: "From the approved Grand Hall dinner layout.", status, sortOrder: 0, dueLabel: "Before doors",
    sourceRef: "handoff-pack-v2", createdAt: at("08:00"), updatedAt: at("08:00"),
  };
}

function boardWith(status: OpsTaskStatus, issues: readonly unknown[]): EventDayOpsBoard {
  const done = status === "done" ? 1 : 0;
  return EventDayOpsBoardSchema.parse({
    event: {
      id: EVENT, venueId: HALL, createdBy: null, name: "Chamber dinner", eventType: "dinner", status: "ready_for_ops",
      startsAt: at("14:30"), endsAt: null, guestCount: 120, clientName: null, notes: null, createdAt: at("08:00"), updatedAt: at("08:00"),
    },
    phases: [],
    handoffPack: {
      pack: {
        id: PACK, eventId: EVENT, configId: uuid(304), snapshotId: uuid(305), snapshotHash: HASH, version: 2, status: "compiled",
        sourceLabel: "Approved configuration snapshot v2", summary: "Grand Hall dinner handoff.", createdBy: null, compiledAt: at("08:00"), updatedAt: at("08:00"),
      },
      taskGroups: [], opsTasks: [task(status)],
      furniturePickList: { id: uuid(306), handoffPackId: PACK, title: "Pick list", totalItems: 18, createdAt: at("08:00") },
      pickListItems: [], supplierInstructions: [], loadInSequence: [], breakdownSequence: [], roomFlipPlans: [],
      beoDocument: {
        id: uuid(307), handoffPackId: PACK, title: "BEO", body: "Internal operations handoff.", sourceSnapshotHash: HASH,
        safeStatus: "internal_operations_handoff", createdAt: at("08:00"),
      },
      snapshotDiff: {
        id: uuid(308), handoffPackId: PACK, previousSnapshotHash: null, currentSnapshotHash: HASH, addedCount: 0, removedCount: 0,
        changedCount: 0, summary: "No changes.", payload: { added: [], removed: [], changed: [] }, createdAt: at("08:00"),
      },
    },
    assignments: [], issues, statusUpdates: [],
    setupProgress: { totalTasks: 1, doneTasks: done, blockedTasks: 0, activeTasks: 1 - done, percent: done * 100 },
    supplierArrivals: [], escalationNotes: [],
    changesSinceLastHandoff: {
      handoffPackId: PACK, summary: "No changes.", added: [], removed: [], changed: [], currentSnapshotHash: HASH, previousSnapshotHash: null,
    },
    sourceStatus: "ready",
  });
}

interface Sent {
  /** Whose token it came with. */
  readonly by: string;
  readonly what: "fact" | "check" | "task" | "issue";
  readonly body: Readonly<Record<string, unknown>>;
}

/** The hall's records, and everything written to them. */
interface Hall {
  /** While true, every request fails as a dropped connection would. */
  cut: boolean;
  /** The hall's own time. */
  now: string;
  readonly sent: Sent[];
  readonly facts: SlotObservation[];
  readonly checked: Map<string, string>;
  readonly issues: unknown[];
  taskStatus: OpsTaskStatus;
}

async function serve(context: BrowserContext): Promise<Hall> {
  const hall: Hall = { cut: false, now: at("14:02"), sent: [], facts: [], checked: new Map(), issues: [], taskStatus: "todo" };
  const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
  const caller = (route: Route): Person => {
    const token = JSON.parse((route.request().headers()["authorization"] ?? "Bearer {}").replace(/^Bearer /u, "")) as { readonly id?: string };
    return [ELAINE, GRAHAM, MORAG].find((person) => person.id === token.id) ?? { id: "", name: "nobody", venueId: "" };
  };
  const write = (route: Route, what: Sent["what"]): Sent["body"] => {
    const body = route.request().postDataJSON() as Sent["body"];
    hall.sent.push({ by: caller(route).name, what, body });
    return body;
  };
  const on = (path: string, answer: (route: Route) => Promise<void>): Promise<unknown> => context.route(`${API}${path}`, answer);
  const refuse = (code: string) => (route: Route): Promise<void> => route.fulfill({ status: 404, json: { error: "Not in this fixture", code } });

  await on("/**", refuse("NOT_FOUND"));
  await on("/notifications**", (route) => json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []));
  for (const venueId of [HALL, OTHER_VENUE]) {
    await on(`/venues/${venueId}`, (route) => json(route, {
      id: venueId, name: venueId === HALL ? "Trades Hall Glasgow" : "Another house", slug: "a-house", address: "85 Glassford Street",
      logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [],
    }));
    await on(`/venues/${venueId}/requests?**`, (route) => json(route, []));
    await on(`/venues/${venueId}/threads?**`, (route) => json(route, []));
  }
  await on("/calendar?**", (route) => json(route, DAY(caller(route).venueId)));
  await on(`/venues/${OTHER_VENUE}/observations**`, (route) => json(route, []));
  await on(`/venues/${HALL}/observations**`, (route) => {
    if (route.request().method() === "GET") return json(route, hall.facts);
    const body = write(route, "fact");
    const by = caller(route);
    const fact = SlotObservationSchema.parse({
      id: uuid(500 + hall.facts.length), venueId: HALL, spaceId: ROOM, recordedAt: hall.now, actorUserId: by.id, actorName: by.name, actorRole: "hallkeeper", ...body,
    });
    hall.facts.push(fact);
    return json(route, fact, 201);
  });
  for (const id of [SHEET, THEIR_SHEET]) await on(`/hallkeeper/${id}/v2**`, (route) => json(route, setupSheet(id, hall.now)));
  await on(`/hallkeeper/${THEIR_SHEET}/progress**`, (route) => json(route, { configId: THEIR_SHEET, eventId: null, linkedEvents: 0, checked: {} }));
  await on(`/hallkeeper/${SHEET}/progress**`, (route) => {
    if (route.request().method() === "GET") return json(route, { configId: SHEET, eventId: null, linkedEvents: 0, checked: Object.fromEntries(hall.checked) });
    const { rowKey, checked } = write(route, "check") as { readonly rowKey: string; readonly checked: boolean };
    if (!checked) hall.checked.delete(rowKey);
    else if (!hall.checked.has(rowKey)) hall.checked.set(rowKey, hall.now);
    return json(route, { configId: SHEET, eventId: null, rowKey, checked });
  });
  await on(`/events/${EVENT}/ops-board`, (route) => json(route, boardWith(hall.taskStatus, hall.issues)));
  for (const feed of ["change-feed**", "changes-awaiting-acknowledgement", "change-acknowledgements**"]) await on(`/events/${EVENT}/${feed}`, (route) => json(route, []));
  await on(`/ops-tasks/${TASK}/status`, (route) => {
    hall.taskStatus = (write(route, "task") as { readonly status: OpsTaskStatus }).status;
    return json(route, OpsTaskSchema.parse(task(hall.taskStatus)));
  });
  await on(`/events/${EVENT}/issues`, (route) => {
    const body = write(route, "issue");
    const issue = EventDayIssueSchema.parse({
      id: body["id"] ?? uuid(600 + hall.issues.length), eventId: EVENT, phaseId: null, opsTaskId: null, title: body["title"], detail: body["detail"],
      status: "open", severity: body["severity"], source: "hallkeeper", reportedBy: null, assignedTo: null, escalationNote: null,
      createdAt: hall.now, updatedAt: hall.now, resolvedAt: null,
    });
    hall.issues.push(issue);
    return json(route, issue, 201);
  });
  // Registered last, so it runs first: no answer while the connection is cut.
  await on("/**", (route) => (hall.cut ? route.abort("internetdisconnected") : route.fallback()));

  // Whoever the cookie names is signed in when a page opens: the tablet, its
  // browser and what it keeps are the same for all of them.
  await context.addInitScript(() => {
    const seeded = /(?:^|; )on-shift=([^;]+)/u.exec(document.cookie)?.[1];
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seeded === undefined ? null : JSON.parse(decodeURIComponent(seeded)), writable: false });
  });
  return hall;
}

/** The tablet in the hands of one person after another. */
class Tablet {
  constructor(readonly page: Page, readonly hall: Hall, private readonly testInfo: TestInfo, private readonly size: string) {}

  /** `person` signs in on the tablet at a time of the day, with the connection as it is. */
  async takenBy(person: Person, hhmm: string, day?: string): Promise<void> {
    // The page before it is left first, so that nothing of it runs on.
    await this.page.goto("about:blank");
    await this.clock(hhmm, day);
    const user = { ...person, email: `${person.name.toLowerCase()}@hall.test`, role: "hallkeeper", platformRole: "none" };
    await this.page.context().addCookies([{ name: "on-shift", value: encodeURIComponent(JSON.stringify(user)), url: this.testInfo.project.use.baseURL ?? "http://localhost:5173" }]);
  }

  async clock(hhmm: string, day?: string): Promise<void> {
    this.hall.now = at(hhmm, day);
    await this.page.clock.setFixedTime(new Date(this.hall.now));
  }

  // Each page is waited for as long as a dev server may take to serve it the
  // first time; how fast it opens is not what is proved here.
  async board(): Promise<void> {
    await this.page.goto(`/ops/events/${EVENT}`);
    await expect(this.page.getByRole("heading", { name: "Chamber dinner" })).toBeVisible(ARRIVES);
  }

  async slot(): Promise<Locator> {
    await this.page.goto("/hallkeeper/today");
    await this.page.getByRole("button", { name: /^Chamber dinner,/u }).first().click();
    const slot = this.page.getByRole("region", { name: "Grand Hall: Chamber dinner" });
    await expect(slot).toBeVisible();
    return slot;
  }

  async sheet(id = SHEET): Promise<void> {
    await this.page.goto(`/hallkeeper/${id}`);
    await expect(this.row("6ft Round Table")).toBeVisible(ARRIVES);
  }

  row(name: string): Locator {
    return this.page.getByRole("checkbox", { name: new RegExp(`^${name}`, "u") });
  }

  /** A line about work that waits here, by what waits. */
  line(item: string): Locator {
    return this.page.getByRole("group", { name: new RegExp(`^${item} waits? on this device$`, "u") });
  }

  /** The browser goes offline and comes back: the page hears "online". */
  async connectionBack(): Promise<void> {
    this.hall.cut = false;
    await this.page.context().setOffline(true);
    await this.page.context().setOffline(false);
  }

  /** A picture of what is said, which must be readable and within the page. */
  async picture(name: string, said: Locator): Promise<void> {
    await said.scrollIntoViewIfNeeded();
    await expect(said).toBeVisible();
    const wide = await this.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(wide, `${name}: the page does not scroll sideways`).toBeLessThanOrEqual(0);
    await this.page.screenshot({ path: this.testInfo.outputPath(`${name}, ${this.size}.png`) });
  }
}

/** Rows as a page of before this release left them on the tablet. */
async function leaveOnTablet(page: Page, dbName: string, storeName: string, rows: Readonly<Record<string, unknown>>): Promise<void> {
  await page.evaluate(({ dbName, storeName, rows }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(dbName, 1);
    open.onupgradeneeded = () => { if (!open.result.objectStoreNames.contains(storeName)) open.result.createObjectStore(storeName); };
    open.onerror = () => { reject(new Error("the tablet's store did not open")); };
    open.onsuccess = () => {
      const write = open.result.transaction(storeName, "readwrite");
      for (const [key, value] of Object.entries(rows)) write.objectStore(storeName).put({ storedAt: new Date().toISOString(), value }, key);
      write.oncomplete = () => { open.result.close(); resolve(); };
      write.onerror = () => { reject(new Error("the tablet did not keep the rows")); };
    };
  }), { dbName, storeName, rows });
}

const EVENT_DAY = ["omnitwin-event-day", "ops-queue"] as const;
const SHEET_TICKS = ["omnitwin-hallkeeper", "progress-queue"] as const;
const ISSUE_WORDS = { title: "Fire door propped open", detail: "North stair, beside the cloakroom." };

for (const [size, width, height] of SIZES) {
  test.describe(`One tablet, two people in turn, on ${size}`, () => {
    test.use({ viewport: { width, height } });

    test("a task and an issue wait for Elaine, are told to Graham, and go under her name", async ({ page, context }, testInfo) => {
      const hall = await serve(context);
      const tablet = new Tablet(page, hall, testInfo, size);
      await tablet.takenBy(ELAINE, "14:02");
      await tablet.board();
      hall.cut = true;
      await page.getByLabel("Set 18 round tables status actions").getByRole("button", { name: "Done" }).click();
      await expect(page.getByText("1 pending sync", { exact: true })).toBeVisible();
      await page.getByLabel("Title").fill(ISSUE_WORDS.title);
      await page.getByLabel("Detail").fill(ISSUE_WORDS.detail);
      await page.getByRole("button", { name: "Log issue" }).click();
      await expect(page.getByText("2 pending sync", { exact: true })).toBeVisible();

      // She signs out: the page says first what still waits under her name.
      await page.getByRole("button", { name: "Account: Elaine" }).click();
      await page.getByRole("button", { name: "Sign Out" }).click();
      const leaving = page.getByRole("dialog", { name: "Sign out with work not sent yet?" });
      await expect(leaving).toContainText("2 changes you made on this device have not been sent. They stay here under your name, and are sent when you sign in here again.");
      await tablet.picture("signing out", leaving);
      await leaving.getByRole("button", { name: "Try sending now" }).click();
      await expect(leaving.getByRole("alert")).toHaveText("Not everything could be sent just now. Nothing is lost: try again, or sign out and sign in here later.");
      expect(await unreadableText(page, "[role=dialog]", "the question before sign-out")).toEqual([]);
      await tablet.picture("signing out, not sent", leaving);
      // On a window shorter than the question (a desk's own at four times its size), both its ends can be reached.
      await page.setViewportSize({ width: 320, height: 256 });
      for (const end of [leaving.getByRole("button", { name: "Sign out", exact: true }), leaving.getByRole("heading")]) {
        await end.scrollIntoViewIfNeeded();
        await expect(end).toBeInViewport({ ratio: 1 });
      }
      await page.setViewportSize({ width, height });
      hall.cut = false;
      await leaving.getByRole("button", { name: "Sign out", exact: true }).click();
      await expect(leaving).toBeHidden();
      expect(hall.sent).toEqual([]);

      // Graham has the tablet, and a connection.
      await tablet.takenBy(GRAHAM, "14:20");
      await tablet.board();
      const task = tablet.line("“Set 18 round tables” set to Done by Elaine");
      await expect(task).toContainText("Elaine set “Set 18 round tables” to Done at 14:02 on this device. It is sent when Elaine signs in here. To have it on the board now, press it yourself.");
      const issue = tablet.line("issue “Fire door propped open” by Elaine");
      await expect(issue).toContainText("Elaine wrote the issue “Fire door propped open” at 14:02 on this device. It says: “North stair, beside the cloakroom.” It is sent when Elaine signs in here. If it matters now, log it under your name.");
      await expect(page.getByText(/pending sync/u)).toHaveCount(0);
      await tablet.connectionBack();
      await tablet.picture("the board, a colleague’s task", task);
      await tablet.picture("the board, a colleague’s issue", issue);
      expect(await unreadableText(page, "main", "the board with a colleague's work")).toEqual([]);
      expect(hall.sent).toEqual([]);

      // The issue matters now: he logs it as his own, from her words.
      await issue.getByRole("button", { name: /^Log it under my name/u }).click();
      await expect(page.getByLabel("Title")).toHaveValue(ISSUE_WORDS.title);
      await expect(page.getByLabel("Detail")).toHaveValue(ISSUE_WORDS.detail);
      await page.getByRole("button", { name: "Log issue" }).click();
      await expect(issue).toHaveCount(0);
      expect(hall.sent.map(({ by, what }) => `${what} by ${by}`)).toEqual(["issue by Graham"]);
      await expect(task).toBeVisible();

      // Elaine is back: her task goes as she pressed it, and she is told of the issue.
      await tablet.takenBy(ELAINE, "15:30");
      await tablet.board();
      const told = page.getByRole("group", { name: "Your issue “Fire door propped open” was logged by a colleague" });
      await expect(told).toContainText("Graham logged your issue “Fire door propped open” at 14:20, from what you saved on this device. There is nothing left for you to send.");
      await tablet.picture("the board, what a colleague logged", told);
      await expect(page.getByText("Synced", { exact: true })).toBeVisible();
      expect(hall.sent.map(({ by, what }) => `${what} by ${by}`)).toEqual(["issue by Graham", "task by Elaine"]);
      expect(hall.sent[1]?.body).toMatchObject({ status: "done", expectedStatus: "todo" });
      await told.getByRole("button", { name: /^Dismiss/u }).click();
      await expect(told).toHaveCount(0);
    });

    test("a fact about a room waits for Elaine, is told to Graham in its slot, and goes under her name with the time of her tap", async ({ page, context }, testInfo) => {
      const hall = await serve(context);
      const tablet = new Tablet(page, hall, testInfo, size);
      await tablet.takenBy(ELAINE, "14:02");
      const hers = await tablet.slot();
      hall.cut = true;
      await hers.getByRole("button", { name: "Doors open", exact: true }).click();
      await expect(hers.getByText(/queued, sends when the connection is back/u)).toBeVisible();
      hall.cut = false;

      await tablet.takenBy(GRAHAM, "14:20");
      const his = await tablet.slot();
      const fact = tablet.line("“Doors open” by Elaine");
      await expect(fact).toContainText("Elaine recorded “Doors open” at 14:02 on this device. It is sent when Elaine signs in here. To have it on the board now, record it yourself.");
      await expect(his.getByRole("button", { name: "Doors open", exact: true })).toBeEnabled();
      await tablet.connectionBack();
      await tablet.picture("the Day Board, a colleague’s fact", fact);
      expect(await unreadableText(page, ".dayboard-detail", "the slot with a colleague's fact")).toEqual([]);
      expect(hall.sent).toEqual([]);

      await tablet.takenBy(ELAINE, "15:30");
      await tablet.slot();
      await expect.poll(() => hall.sent.map(({ by, what }) => `${what} by ${by}`)).toEqual(["fact by Elaine"]);
      expect(hall.facts[0]).toMatchObject({ kind: "doors-open", observedAt: at("14:02"), actorName: "Elaine" });
    });

    test("checks on the sheet wait for Elaine, are told to Graham on their rows, and go under her name", async ({ page, context }, testInfo) => {
      const hall = await serve(context);
      const tablet = new Tablet(page, hall, testInfo, size);
      await tablet.takenBy(ELAINE, "14:05");
      await tablet.sheet();
      hall.cut = true;
      await tablet.row("6ft Round Table").click();
      await tablet.row("Lectern").click();
      await expect(page.getByRole("status", { name: /2 .*pending sync/u })).toBeVisible();
      hall.cut = false;

      // Somebody of another venue is told that something waits, and no more.
      await tablet.takenBy(MORAG, "14:10");
      await tablet.sheet(THEIR_SHEET);
      const another = tablet.line("Work of another venue");
      await expect(another).toContainText("Work of another venue waits on this device. It is sent when the person who saved it signs in here; there is nothing for you to do.");
      await expect(page.getByText(/Elaine/u)).toHaveCount(0);
      await tablet.picture("the sheet, work of another venue", another);

      // Graham reads whose they are where they belong.
      await tablet.takenBy(GRAHAM, "14:20");
      await tablet.sheet();
      const checks = tablet.line("2 changes by Elaine");
      await expect(checks).toContainText("Elaine made 2 changes to this sheet on this device, the last at 14:05. Each is sent if Elaine signs in here within twelve hours of it; after that, this sheet asks first. Each is marked on its row; to have one on the sheet now, set that row yourself.");
      await expect(tablet.row("6ft Round Table")).toHaveAttribute("aria-checked", "false");
      await expect(tablet.row("6ft Round Table")).toContainText("Elaine checked this at 14:05 on this device. It is sent if Elaine signs in here within twelve hours of that; after that, this sheet asks first.");
      await tablet.connectionBack();
      await tablet.picture("the sheet, a colleague’s checks", checks);
      await tablet.picture("the sheet, a colleague’s check on its row", tablet.row("6ft Round Table"));
      expect(await unreadableText(page, "main", "the sheet with a colleague's checks")).toEqual([]);
      expect(hall.sent).toEqual([]);
      // The lectern he sees himself: his check is his, and hers has nothing left to say.
      await tablet.row("Lectern").click();
      await expect(tablet.line("“6ft Round Table” checked by Elaine")).toBeVisible();
      await expect.poll(() => hall.sent.map(({ by, what }) => `${what} by ${by}`)).toEqual(["check by Graham"]);

      // Elaine is back: the other goes once, as hers.
      await tablet.takenBy(ELAINE, "15:30");
      await tablet.sheet();
      await expect(tablet.row("6ft Round Table")).toHaveAttribute("aria-checked", "true");
      await expect.poll(() => hall.sent.map(({ by, what }) => `${what} by ${by}`)).toEqual(["check by Graham", "check by Elaine"]);
      expect(hall.sent[1]?.body).toEqual({ rowKey: TABLE, checked: true, quantity: 1, pressedAt: expect.any(String) });
    });

    test("work that nobody’s name is with goes on a person’s word, and old work is asked about", async ({ page, context }, testInfo) => {
      const hall = await serve(context);
      const tablet = new Tablet(page, hall, testInfo, size);
      await tablet.takenBy(GRAHAM, "14:20");
      await tablet.board();
      const [first, second] = [uuid(701), uuid(702)];
      await leaveOnTablet(page, ...EVENT_DAY, {
        [`observation:${first}`]: {
          kind: "observation_record", queueKey: `observation:${first}`, venueId: HALL, queuedAt: at("13:40"),
          input: { bookingId: BOOKING, kind: "set", observedAt: at("13:40"), idempotencyKey: first },
        },
        [`task:${TASK}`]: {
          kind: "task_status", queueKey: `task:${TASK}`, opsTaskId: TASK, queuedAt: at("13:41"),
          input: { status: "done", expectedStatus: "todo", idempotencyKey: second },
        },
      });
      await leaveOnTablet(page, ...SHEET_TICKS, {
        [`${SHEET}:${LECTERN}`]: { configId: SHEET, eventId: null, rowKey: LECTERN, desiredChecked: true, queuedAt: at("13:42") },
        [`${SHEET}:${TABLE}`]: {
          configId: SHEET, eventId: null, rowKey: TABLE, desiredChecked: true, queuedAt: at("20:15", "2026-10-02"), tappedAt: at("20:15", "2026-10-02"),
          opId: uuid(703), authorUserId: GRAHAM.id, authorName: GRAHAM.name, venueId: HALL,
        },
      });

      await tablet.board();
      const task = tablet.line("“Set 18 round tables” set to Done");
      await expect(task).toContainText("Saved on this device, and nobody’s name is with it: “Set 18 round tables” set to Done at 13:41. Send it under your name if you know that it was so, or remove it.");
      await tablet.connectionBack();
      await tablet.picture("the board, nobody’s name", task);
      expect(hall.sent).toEqual([]);
      await task.getByRole("button", { name: /^Send it under my name/u }).click();
      await expect.poll(() => hall.sent.map(({ by, what }) => `${what} by ${by}`)).toEqual(["task by Graham"]);
      expect(hall.sent[0]?.body).toMatchObject({ idempotencyKey: second });
      // The hall has it; the tablet lets go of it once it hears so. Left before that, the next page sends it again, under the same key.
      await expect(page.getByText("Synced", { exact: true })).toBeVisible();

      await tablet.slot();
      const fact = tablet.line("“Room set”");
      await expect(fact).toContainText("Saved on this device, and nobody’s name is with it: “Room set”, recorded at 13:40.");
      await fact.getByRole("button", { name: /^Remove it/u }).click();
      await expect(fact).toContainText("Remove the “Room set”, recorded at 13:40, from this device? It was never sent, and it cannot be brought back.");
      await tablet.picture("the Day Board, nobody’s name, asked in place", fact);
      await fact.getByRole("button", { name: "Remove it", exact: true }).click();
      await expect(fact).toHaveCount(0);
      await expect(page.getByText("Removed from this device.", { exact: true })).toBeVisible();

      // His own check of the evening before is not sent by itself.
      await tablet.sheet();
      const nobodys = tablet.line("“Lectern” checked");
      await expect(nobodys).toContainText("Saved on this device, and nobody’s name is with it: “Lectern” checked at 13:42.");
      const old = tablet.line("Your change, “6ft Round Table” checked,");
      await expect(old).toContainText("You checked “6ft Round Table” yesterday at 20:15. The sheet does not have it.");
      await tablet.picture("the sheet, asked about yesterday", old);
      expect(await unreadableText(page, "main", "the sheet that asks")).toEqual([]);
      await old.getByRole("button", { name: /^Check it now/u }).click();
      await expect(old).toHaveCount(0);
      await nobodys.getByRole("button", { name: /^Send it under my name/u }).click();
      await expect(nobodys).toHaveCount(0);
      await expect.poll(() => hall.sent.map(({ by, what }) => `${what} by ${by}`)).toEqual(["task by Graham", "check by Graham", "check by Graham"]);
      expect(hall.facts).toEqual([]);
    });
  });
}
