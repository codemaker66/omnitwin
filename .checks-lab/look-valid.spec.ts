import { expect, test, type Page, type Route } from "@playwright/test";
import { VENUE, HALL, MORAG, hallCalendar, rotaWeek, shift } from "../src/components/dashboard/rota/__tests__/rota-fixtures.js";
import { demandAssessment, demandIds } from "../src/components/dashboard/inventory/__tests__/inventory-demand-fixtures.js";
import { unreadableText } from "./support/readability.js";

// Pictures of what changed in T-1035, route-mocked, at phone and desktop size. Every name, time and amount is made up.
const API = "http://localhost:3001";
const OUT = process.env.LAB_OUT ?? "test-results";
const NOW = "2026-10-03T12:00:00.000Z";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const HASH = "c".repeat(64);
const json = (route: Route, data: unknown): void => { void route.fulfill({ json: { data } }); };

async function start(page: Page, role: string, venue: string | null, at: string, platformRole = "none"): Promise<void> {
  await page.clock.setFixedTime(new Date(at));
  await page.addInitScript(([r, v, p]) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "00000000-0000-4000-8000-0000000000d1", email: "staff@e2e.test", role: r, platformRole: p, venueId: v, name: "E2E Staff" }, writable: false });
  }, [role, venue, platformRole] as const);
  await page.route(`${API}/**`, (route) => { void route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } }); });
  await page.route(`${API}/notifications**`, (route) => { json(route, route.request().url().includes("unread-count") ? { unread: 0 } : []); });
  if (venue !== null) await page.route(`${API}/venues/${venue}`, (route) => {
    json(route, { id: venue, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] });
  });
}
/** Several desks lie on a sheet drawn as a ::before, which the reading of what is behind a text
 *  passes over: for as long as it reads, the element has its sheet's colour. */
async function sheets(page: Page, laid: boolean): Promise<void> {
  await page.evaluate((lay) => {
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      if (!lay) { if (element.dataset["sheet"] !== undefined) { element.style.backgroundColor = ""; delete element.dataset["sheet"]; } continue; }
      if (element.style.backgroundColor !== "") continue;
      for (const part of ["::before", "::after"]) {
        const drawn = getComputedStyle(element, part), box = element.getBoundingClientRect();
        if (drawn.content === "none" || drawn.position !== "absolute" || /rgba\(0, 0, 0, 0\)|transparent/u.test(drawn.backgroundColor)) continue;
        if (Number.parseFloat(drawn.width) < box.width * 0.9 || Number.parseFloat(drawn.height) < box.height * 0.9 || box.width === 0) continue;
        element.style.backgroundColor = drawn.backgroundColor;
        element.dataset["sheet"] = "";
      }
    }
  }, laid);
}
/** Text too small or too faint for the sheet it stands on. */
async function faint(page: Page, root: string, name: string): Promise<string[]> {
  await sheets(page, true);
  const found = await unreadableText(page, root, name);
  await sheets(page, false);
  return found;
}
async function picture(page: Page, name: string, w: string, fullPage: boolean): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // A day just picked fades to its new colours: read it when it has arrived.
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await page.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage });
  const root = await page.getByRole("dialog").count() > 0 ? "[role='dialog']" : "body";
  const words = await faint(page, root, `${name} at ${w}`);
  if (words.length > 0) console.log(`FAINT ${JSON.stringify(words)}`);
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} at ${w}: nothing runs off the side`).toBeLessThanOrEqual(1);
}
const SIZES = [{ width: 390, height: 844 }, { width: 1440, height: 900 }] as const;

const pack = {
  pack: { id: uuid(201), eventId: uuid(202), configId: uuid(203), snapshotId: uuid(204), snapshotHash: HASH, version: 2, status: "compiled",
    sourceLabel: "Approved configuration snapshot v7", summary: "Grand Hall dinner, compiled from approved snapshot v7.", createdBy: null, compiledAt: NOW, updatedAt: NOW },
  taskGroups: [], opsTasks: [], furniturePickList: { id: uuid(230), handoffPackId: uuid(201), title: "Pick list", totalItems: 0, createdAt: NOW }, pickListItems: [],
  supplierInstructions: [], loadInSequence: [], breakdownSequence: [], roomFlipPlans: [],
  beoDocument: { id: uuid(280), handoffPackId: uuid(201), title: "BEO", body: "Internal BEO.", sourceSnapshotHash: HASH, safeStatus: "internal_operations_handoff", createdAt: NOW },
  snapshotDiff: { id: uuid(290), handoffPackId: uuid(201), previousSnapshotHash: null, currentSnapshotHash: HASH, addedCount: 0, removedCount: 0, changedCount: 0, summary: "First pack.", payload: { added: [], removed: [], changed: [] }, createdAt: NOW },
};

for (const size of SIZES) {
  const w = String(size.width);
  test.describe(w, () => {
    test.use({ viewport: size });
    test.setTimeout(180_000);

    test("handoff", async ({ page }) => {
      await start(page, "staff", VENUE, NOW);
      let broken = true;
      await page.route(`${API}/ops/handoff-packs/**`, (route) => { if (broken) { void route.fulfill({ status: 500, json: { error: "x", code: "INTERNAL_ERROR" } }); } else json(route, pack); });
      await page.goto(`/ops/handoff/${uuid(201)}`);
      await expect(page.getByText("Handoff pack unavailable")).toBeVisible({ timeout: 50_000 });
      await picture(page, "handoff-unavailable", w, false);
      broken = false;
      await page.getByRole("button", { name: "Retry" }).click();
      await expect(page.getByText("Internal · pack v2")).toBeVisible();
      await picture(page, "handoff", w, false);
    });

    test("rota", async ({ page }) => {
      await start(page, "admin", VENUE, "2026-10-05T09:00:00.000Z");
      const night = shift({ id: "00000000-0000-4000-8000-0000000000b8", staffMemberId: MORAG, role: "bar", startsAt: "2026-10-09T17:00:00.000Z", endsAt: "2026-10-10T01:00:00.000Z", status: "published", publishedAt: "2026-10-01T09:00:00.000Z" });
      const fromSunday = shift({ id: "00000000-0000-4000-8000-0000000000b9", staffMemberId: MORAG, role: "setup", startsAt: "2026-10-04T21:00:00.000Z", endsAt: "2026-10-05T01:00:00.000Z", breakMinutes: 0, status: "published", publishedAt: "2026-10-01T09:00:00.000Z" });
      await page.route(`${API}/venues/${VENUE}/rota/week**`, (route) => { json(route, rotaWeek({ shifts: [fromSunday, night] })); });
      await page.route(`${API}/calendar**`, (route) => { json(route, hallCalendar()); });
      await page.goto("/dashboard?view=rota&week=2026-10-05");
      await expect(page.getByRole("heading", { name: "Rota", level: 1 })).toBeVisible({ timeout: 50_000 });
      await expect(page.getByText(/^Until 02:00/u).first()).toBeAttached();
      await picture(page, "rota", w, true);
      if (size.width < 760) {
        await page.getByRole("tab", { name: /Saturday/u }).click();
        await picture(page, "rota-saturday", w, true);
      }
    });

    test("inventory", async ({ page }) => {
      const venue = demandIds.venue;
      await start(page, "admin", venue, "2026-10-24T09:00:00.000Z");
      await page.route(`${API}/venues/${venue}/inventory`, (route) => {
        json(route, { items: [{ catalogue: { id: demandIds.asset, name: "Chiavari chair", category: "chair" }, stock: { venueId: venue, assetDefinitionId: demandIds.asset, revision: 3, ownedQuantity: 200, damagedQuantity: 20, unavailableQuantity: 0, hires: [], storageLocation: "East store", status: "active", effectiveAt: "2026-09-05T09:00:00.000Z" } }], availability: { status: "requires_assessment", reason: "TIME_WINDOW_REQUIRED" } });
      });
      await page.route(`${API}/venues/${venue}/inventory/${demandIds.asset}/history**`, (route) => { json(route, []); });
      await page.route(`${API}/venues/${venue}/inventory/assessment**`, (route) => {
        const url = new URL(route.request().url());
        json(route, { ...demandAssessment, window: { startsAt: url.searchParams.get("from"), endsAt: url.searchParams.get("to") } });
      });
      await page.goto("/dashboard?view=inventory");
      const filter = page.locator("details.inventory-period > summary").first();
      await expect(filter).toBeVisible({ timeout: 50_000 });
      await filter.click();
      const from = page.getByLabel("From", { exact: true }).first();
      await expect(from).toBeEnabled();
      // By hand, key by key, beside a plain field that no code touches.
      const failures: string[] = []; page.on("pageerror", (error) => failures.push(error.message));
      await page.evaluate(() => { const plain = document.createElement("input"); plain.type = "datetime-local"; plain.id = "plain"; plain.style.cssText = "position:fixed;top:0;left:0;z-index:99999"; document.body.append(plain); });
      let keys = ["2", "4", "1", "0", "2", "0", "2", "6", "ArrowRight", "0", "1", "3", "0"];
      const typed = async (field: typeof from): Promise<string[]> => {
        const seen: string[] = []; await field.focus();
        for (const key of keys) { await page.keyboard.press(key); await page.waitForTimeout(60); seen.push(`${key}:${await field.inputValue()}`); }
        return seen;
      };
      const plain = page.locator("#plain"); await plain.fill(await from.inputValue());
      // A browser in American English asks for the month first, and for AM or PM last.
      await plain.focus(); await page.keyboard.press("1"); await page.keyboard.press("2");
      if ((await plain.inputValue()).slice(5, 7) === "12") keys = ["1", "0", "2", "4", "2", "0", "2", "6", "ArrowRight", "0", "1", "3", "0", "a"];
      await plain.fill(await from.inputValue()); await plain.evaluate((element) => { element.blur(); });
      const before = await from.inputValue();
      const mine = await typed(from); const theirs = await typed(plain);
      console.log(w, "before", before, "\nmine  ", mine.join(" "), "\nplain ", theirs.join(" "), failures);
      expect(failures).toEqual([]); expect(mine).toEqual(theirs); await expect(from).toHaveValue("2026-10-24T01:30");
      await plain.evaluate((element) => { element.remove(); });
      await from.fill("12026-10-24T01:30");
      await page.getByRole("button", { name: "Assess demand" }).first().click();
      console.log(w, "five digits", await from.inputValue(), await page.getByRole("alert").first().textContent());
      await picture(page, "inventory-wrong-year", w, false);
      expect(failures).toEqual([]);
      await from.fill("2026-10-25T01:30");
      await expect(page.getByLabel(/^Which 01:30/u)).toBeVisible();
      await page.getByLabel(/^Which 01:30/u).scrollIntoViewIfNeeded();
      await picture(page, "inventory-twice", w, false);
      await from.fill("2027-03-28T01:30");
      await page.getByLabel("Until", { exact: true }).first().fill("2027-03-28T09:00");
      await page.getByRole("button", { name: "Assess demand" }).first().click();
      await expect(page.getByText(/There is no 01:30 at the venue that night/u)).toBeVisible();
      await page.getByText(/There is no 01:30 at the venue that night/u).scrollIntoViewIfNeeded();
      await picture(page, "inventory-skipped", w, false);
    });

    test("analytics", async ({ page }) => {
      await start(page, "admin", null, NOW, "admin");
      let unread = true;
      await page.route(`${API}/venues`, (route) => { if (unread) { void route.fulfill({ status: 500, json: { error: "x", code: "INTERNAL_ERROR" } }); } else json(route, [{ id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] }]); });
      await page.goto("/dashboard?view=analytics");
      await expect(page.getByRole("button", { name: "Read it again" })).toBeVisible({ timeout: 50_000 });
      await picture(page, "analytics-no-list", w, false);
      const statusCounts = { draft: 0, sent: 0, accepted: 2, changes_requested: 0 };
      await page.route(`${API}/analytics/venue-dashboard**`, (route) => { json(route, { generatedAt: NOW, currency: "GBP", pipelineValueMinor: 475_000, enquiryConversionPercent: 0, proposalStatusCounts: statusCounts, roomUtilisation: [], revenueScenarios: [], comfortFloorWarnings: [], reviewBottlenecks: [], disclosure: "Commercial planning insight - review constraints preserved" }); });
      await page.route(`${API}/analytics/pipeline-summary**`, (route) => { json(route, { currency: "GBP", pipelineValueMinor: 475_000, enquiryCount: 0, proposalCount: 2, acceptedProposalCount: 2, conversionPercent: 0, proposalStatusCounts: statusCounts }); });
      unread = false;
      await page.getByRole("button", { name: "Read it again" }).click();
      const picker = page.getByRole("combobox").first();
      await picker.selectOption({ label: "Trades Hall Glasgow" });
      await expect(page.getByText("No enquiries", { exact: true })).toBeVisible();
      await picture(page, "analytics-no-enquiries", w, false);
      await page.route(`${API}/analytics/venue-dashboard**`, (route) => { json(route, { generatedAt: NOW, currency: "GBP", pipelineValueMinor: 475_000, enquiryConversionPercent: 100, proposalStatusCounts: { ...statusCounts, accepted: 3 }, roomUtilisation: [], revenueScenarios: [], comfortFloorWarnings: [], reviewBottlenecks: [], disclosure: "Commercial planning insight - review constraints preserved" }); });
      await page.route(`${API}/analytics/pipeline-summary**`, (route) => { json(route, { currency: "GBP", pipelineValueMinor: 475_000, enquiryCount: 2, proposalCount: 3, acceptedProposalCount: 3, conversionPercent: 100, proposalStatusCounts: { ...statusCounts, accepted: 3 } }); });
      await page.getByRole("button", { name: /^Refresh/u }).click();
      await expect(page.getByText("No enquiries", { exact: true })).toHaveCount(0);
      await picture(page, "analytics-more-than-asked", w, false);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      expect(await page.locator("#dashboard-main").evaluate((main) => main.scrollWidth - main.clientWidth)).toBeLessThanOrEqual(0);
    });

    test("supplier passes", async ({ page }) => {
      await start(page, "admin", VENUE, "2026-12-02T12:00:00.000Z");
      const event = uuid(500);
      const passRow = (id: string, extra: Record<string, unknown>) => ({ id, title: "Bloom & Co", supplierId: uuid(501), supplierName: "Bloom & Co", contactName: "Sam", contactEmail: null, contactPhone: null, status: "issued", live: true, createdAt: "2026-12-01T14:02:00.000Z", issuedAt: "2026-12-01T14:02:00.000Z", expiresAt: "2026-12-12T23:00:00.000Z", expiryAssumed: false, revokedAt: null, builtFromCompiledAt: "2026-12-01T09:00:00.000Z", planChangedAt: null, madeBy: null, items: [{ title: "Table centrepieces", arrivalWindow: "07:00-08:00" }], link: { tokenPrefix: "abcdefgh", createdAt: "2026-12-01T14:02:00.000Z", expiresAt: "2026-12-12T23:00:00.000Z", revokedAt: null, lastViewedAt: null }, openedAt: null, acknowledgements: [], ...extra });
      await page.route(`${API}/events/${event}/ops-board`, (route) => {
        json(route, { event: { id: event, venueId: VENUE, createdBy: null, name: "Robertson dinner", eventType: "dinner", status: "confirmed", startsAt: "2026-12-05T13:00:00.000Z", endsAt: "2026-12-05T23:00:00.000Z", guestCount: 80, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW }, phases: [], handoffPack: null, assignments: [], issues: [], statusUpdates: [], setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 }, supplierArrivals: [], escalationNotes: [], changesSinceLastHandoff: { handoffPackId: null, currentSnapshotHash: null, previousSnapshotHash: null, summary: "No handoff yet.", added: [], removed: [], changed: [] }, sourceStatus: "missing_handoff" });
      });
      await page.route(`${API}/supplier-coordination/events/${event}/passes`, (route) => {
        json(route, { eventId: event, venueName: "Trades Hall Glasgow", venueAddress: "85 Glassford Street, Glasgow G1 1UH", venueTimeZone: "Europe/London", eventStartsAt: "2026-12-05T13:00:00.000Z", eventLastMomentAt: "2026-12-05T23:00:00.000Z", rooms: ["Grand Hall"], defaultExpiresAt: "2026-12-12T23:00:00.000Z", latestExpiresAt: "2027-01-04T23:00:00.000Z", canIssue: true, handoff: { id: uuid(502), compiledAt: "2026-12-01T09:00:00.000Z" }, issuer: null, scope: [{ instructionId: uuid(503), supplierId: uuid(501), category: "florist", title: "Table centrepieces", detail: "Twelve low arrangements.", arrivalWindow: "07:00-08:00" }], suppliers: [{ id: uuid(501), name: "Bloom & Co", category: "florist", contactName: "Sam", email: null, phone: null }], passes: [passRow(uuid(504), {}), passRow(uuid(505), { status: "draft", live: false, createdAt: "2026-12-02T09:00:00.000Z", issuedAt: null, link: null })] });
      });
      let refuse = false;
      await page.route(`${API}/supplier-coordination/packs/**`, (route) => {
        void (refuse ? route.fulfill({ status: 429, json: { error: "Too many links were made in the last hour. Wait a few minutes.", code: "RATE_LIMITED" } }) : route.fulfill({ status: 503, json: { error: "x", code: "UNAVAILABLE" } }));
      });
      await page.goto(`/ops/events/${event}`);
      const ready = page.getByText("Link ready").first();
      await expect(ready).toBeVisible({ timeout: 50_000 });
      await ready.scrollIntoViewIfNeeded();
      await picture(page, "passes", w, false);
      await page.getByRole("button", { name: /Make the link|Finish/u }).first().click();
      await expect(page.getByText(/^Their earlier pass/u)).toBeVisible();
      await page.waitForTimeout(1_200); // the sheet has come to rest
      await picture(page, "pass-replaces", w, false);
      await page.getByRole("dialog").getByRole("button", { name: "Make the link" }).click();
      await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
      await expect(page.getByRole("dialog").getByRole("alert")).toContainText("If the link was made after all, their earlier pass has already stopped working.");
      await picture(page, "pass-no-answer", w, false);
      refuse = true;
      await page.getByRole("dialog").getByRole("button", { name: /Make the link/u }).click();
      await expect(page.getByRole("dialog").getByRole("alert")).toContainText("The last try for Bloom & Co was refused.");
      await picture(page, "pass-refused-after", w, false);
      await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      refuse = false;
      await page.getByRole("button", { name: /^New link/u }).first().click();
      await page.getByRole("dialog").getByRole("button", { name: /link/iu }).first().click();
      await expect(page.getByRole("dialog").getByRole("alert")).toContainText("If the link was made after all, the link they have has already stopped working.");
      await picture(page, "pass-new-link-no-answer", w, false);
    });
  });
}
void HALL;
