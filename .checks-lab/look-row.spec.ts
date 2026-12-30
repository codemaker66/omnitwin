import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { CalendarResponseSchema, ClientEventScheduleSchema, EventPhaseGraphSchema } from "@omnitwin/types";
import { apiDefaultPhases } from "../src/components/editor/cockpit/__tests__/event-phase-fixtures.js";
import { unreadableText } from "./support/readability.js";

// Pictures of what the row's four late mends put on the page: the planner's strip when the venue's rule refuses "Confirm this time", and a
// client's own event before its day. Put beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the folder. Every name is made up.
const OUT = process.env["LAB_OUT"] ?? "test-results";
const DRAWN = join(process.cwd(), "src", "look-ribbon-drawn.tsx");
const API = "http://localhost:3001";
const VENUE = "20000000-0000-4000-8000-000000000002", HALL = "30000000-0000-4000-8000-000000000001", CONFIG = "70000000-0000-4000-8000-000000000001";
const BOOKING = "50000000-0000-4000-8000-000000000002", EVENT = "60000000-0000-4000-8000-000000000001", ELAINE = "e0000000-0000-4000-8000-000000000001", MORAG = "e0000000-0000-4000-8000-000000000002";
const at = (day: string, hhmm: string): string => new Date(`${day}T${hhmm}:00.000+01:00`).toISOString();
const DAY = "2026-10-03", NOW = new Date(at("2026-09-28", "13:00"));
const WHY = "Not confirmed: the agreement is not signed and the deposit is not received. This venue confirms a booking once its proposal is accepted, its agreement is signed and its deposit is received. "
  + "Open the booking in the Diary to see what is on record, or give a reason to confirm it all the same.";
const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });

test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(DRAWN, `import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { WhenRibbon } from "./components/editor/cockpit/WhenRibbon.js";
import { useAuthStore } from "./stores/auth-store.js";
import { useEditorStore } from "./stores/editor-store.js";
import "./global.css";
import "./components/editor/cockpit/PlannerCockpit.css";
import "./components/editor/cockpit/ReferenceViewer.css";
useAuthStore.getState().setUser({ id: "${ELAINE}", email: "elaine@example.test", role: "staff", platformRole: "none", venueId: "${VENUE}", name: "Elaine" });
useEditorStore.setState({ spaceId: "${HALL}", configId: "${CONFIG}", venueId: "${VENUE}" });
createRoot(document.getElementById("root")!).render(<BrowserRouter><div className={"cockpit-shell reference-viewer"} style={{ position: "relative", height: "100vh" }}><details className="reference-when-ribbon" open><summary>When</summary><WhenRibbon /></details></div></BrowserRouter>);
`);
});
test.afterAll(() => { rmSync(DRAWN, { force: true }); });

async function look(page: Page, name: string, width: number, within: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png`, fullPage: true });
  expect.soft(await unreadableText(page, within, `${name} at ${String(width)}`), `${name} at ${String(width)}: every word can be read`).toEqual([]);
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
}

for (const width of [1024, 1440] as const) {
  test(`the planner says why a time was not confirmed at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    await page.addInitScript(() => { Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false }); });
    const calendar = CalendarResponseSchema.parse({
      venueId: VENUE, range: { from: at(DAY, "00:00"), to: at("2026-10-04", "00:00") },
      rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
      entries: [{ entryType: "booking", id: BOOKING, spaceId: HALL, kind: "hold", status: "active", state: "hold", title: "Hall dinner", eventType: "dinner", startsAt: at(DAY, "18:30"), endsAt: at(DAY, "23:30"),
        rank: 1, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: EVENT, seriesId: null, guestCount: 120 }],
      conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } } },
    });
    const graph = EventPhaseGraphSchema.parse({
      event: { id: EVENT, venueId: VENUE, createdBy: null, name: "Hall dinner", eventType: "dinner", status: "in_planning", startsAt: at(DAY, "18:30"), endsAt: at(DAY, "23:30"), guestCount: 120, clientName: null, notes: null,
        createdAt: at("2026-09-01", "12:00"), updatedAt: at("2026-09-01", "12:00") },
      phases: apiDefaultPhases(EVENT), scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
    });
    await page.route(`${API}/**`, (route) => route.fulfill({ status: 404, json: { error: "Not in this look", code: "NOT_FOUND" } }));
    await page.route(`${API}/calendar?**`, (route) => json(route, calendar));
    await page.route(`${API}/events/${EVENT}/phase-graph**`, (route) => json(route, graph));
    await page.route(`${API}/bookings/${BOOKING}/transition`, (route) => route.fulfill({ status: 409, json: { error: WHY, code: "CONFIRM_RULE_NOT_MET" } }));
    await page.route((url) => url.pathname === "/plan/look", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Strip</title><link rel="stylesheet" href="/src/styles/fonts/site-slim.css">
<script type="module">import refresh from "/@react-refresh"; refresh.injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (type) => type; window.__vite_plugin_react_preamble_installed__ = true;</script>
<script type="module" src="/src/look-ribbon-drawn.tsx"></script></head><body><div id="root"></div></body></html>` }));
    await page.goto(`/plan/look?eventId=${EVENT}`);
    await expect(page.getByTestId("when-ribbon-ingot")).toBeVisible({ timeout: 90_000 });
    await look(page, "planner-a-before", width, ".when-ribbon");
    await page.getByTestId("when-ribbon-confirm-hold").click();
    await expect(page.getByText("so will the client's own plan.", { exact: false }).first()).toBeVisible();
    await look(page, "planner-b-asked", width, ".when-ribbon");
    await page.getByText("Confirm it", { exact: true }).click();
    const said = page.getByRole("alert").filter({ hasText: "Not confirmed" });
    await expect(said).toHaveText(WHY);
    await look(page, "planner-c-refused", width, ".when-ribbon");
    const cut = await said.evaluate((one) => ({ hidden: one.scrollWidth > one.clientWidth + 1, box: one.getBoundingClientRect().toJSON() as { left: number; right: number; top: number; bottom: number }, w: innerWidth, h: innerHeight }));
    expect.soft(cut.hidden, "the whole sentence can be read").toBe(false);
    expect.soft(cut.box.left >= 0 && cut.box.right <= cut.w && cut.box.top >= 0 && cut.box.bottom <= cut.h, `inside the window: ${JSON.stringify(cut)}`).toBe(true);
  });
}

for (const width of [390, 1440] as const) {
  for (const [name, now, heading] of [["client-before-the-day", NOW, "Questions for the venue"], ["client-on-the-day", new Date(at(DAY, "14:00")), "Requests"]] as const) {
    test(`a client's own event, ${name}, at ${String(width)}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
      await page.clock.install({ time: now });
      await page.addInitScript((seeded) => {
        Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
        Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seeded, writable: false });
      }, { id: MORAG, email: "client@e2e.test", role: "client", venueId: null, name: "Morag" });
      const schedule = ClientEventScheduleSchema.parse({
        event: { id: EVENT, venueId: VENUE, name: "Hall dinner", eventType: "dinner", status: "ready_for_ops", startsAt: at(DAY, "18:30"), endsAt: at(DAY, "23:30"), guestCount: 120 },
        venue: { id: VENUE, name: "Trades Hall Glasgow", timezone: "Europe/London" }, scheduleState: "working", phases: [],
        layouts: [{ id: CONFIG, name: "Banquet 120", space: { id: HALL, name: "Grand Hall" } }],
        slots: [{ bookingId: BOOKING, kind: "ink", title: "Hall dinner", space: { id: HALL, name: "Grand Hall" }, startsAt: at(DAY, "18:30"), endsAt: at(DAY, "23:30") }],
      });
      await page.route(`${API}/me/event-invitations/take-up`, (route) => json(route, { takenUp: 0, worksForAVenue: false }));
      await page.route(`${API}/events/${EVENT}/client-schedule**`, (route) => json(route, schedule));
      await page.route(`${API}/events/${EVENT}/conversation**`, (route) => json(route, { eventId: EVENT, threads: [], messages: [], cursor: 0, serverNowMs: now.getTime() }));
      await page.route(`${API}/events/${EVENT}/requests`, (route) => json(route, []));
      await page.goto(`/events/${EVENT}`);
      const region = page.getByRole("region", { name: heading, exact: true });
      await expect(region).toBeVisible({ timeout: 90_000 });
      await look(page, name, width, ".client-requests");
      await region.getByRole("button", { name: "Ask for something" }).click();
      await look(page, `${name}-asking`, width, ".client-requests");
      expect.soft(await page.locator("body").innerText(), "no word of the house").not.toMatch(/\bthe house\b/iu);
    });
  }
}
