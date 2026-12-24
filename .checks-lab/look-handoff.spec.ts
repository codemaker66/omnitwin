import { expect, test, type Page, type Route } from "@playwright/test";
import { OpsHandoffPackBundleSchema } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// E2E: the ops handoff pack on paper (/ops/handoff/:id), roadmap N4.
//
// Printed at A4 width the pack is a function sheet: the app's navigation
// stays on screen, each pick-list line is one row of three columns, the
// overview is one row, and every label reads at 4.5:1 on white paper, as a
// printer that leaves backgrounds out puts it. The page count is Chromium's
// own PDF. The API is intercepted before transport.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const NOW = "2026-10-03T12:00:00.000Z";
const VENUE = "20000000-0000-4000-8000-000000000002";
const PACK = "20000000-0000-4000-8000-000000000201";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const HASH = "c".repeat(64);
const SETUP = uuid(210);

const PICK_LIST: readonly (readonly [string, string, number])[] = [
  ["Round table, 5 ft 6 in", "table", 18], ["Trestle table, 6 ft", "table", 6], ["Gold Chiavari chair", "chair", 180],
  ["Ivory tablecloth, round", "linen", 18], ["Ivory napkin", "linen", 190], ["Lectern", "staging", 1],
  ["Stage riser, 8 by 4", "staging", 4], ["Easel", "display", 2], ["Cake table", "table", 1],
  ["Cocktail poseur", "table", 8], ["Poseur cover, black", "linen", 8], ["Coat rail", "cloakroom", 3],
];

const said = (what: string, from: number, to: number): string => Array.from({ length: to - from + 1 }, (_, index) =>
  `${what} ${String(from + index)}: leave the east side clear until the piano is in.`).join(" ");
const REST = said("Instruction", 38, 48);
const FIRST = Array.from({ length: 7 }, (_, table) => `Table ${String(table + 1)}: ${said("Point", 1, 7)}`).join(" \u00b7 ");
const SECOND = `Table 8: ${said("Point", 1, 7)} \u00b7 Table 9: leave space for a wheelchair.`;

const BUNDLE = OpsHandoffPackBundleSchema.parse({
  pack: {
    id: PACK, eventId: uuid(202), configId: uuid(203), snapshotId: uuid(204), snapshotHash: HASH, version: 3, status: "compiled",
    sourceLabel: "Approved configuration snapshot v3",
    summary: "Grand Hall dinner, compiled from approved snapshot v3: 12 pick-list lines, 3 tasks, 2 supplier notes.",
    createdBy: null, compiledAt: NOW, updatedAt: NOW,
  },
  taskGroups: [{ id: SETUP, handoffPackId: PACK, title: "Setup tasks", kind: "setup", sortOrder: 0, createdAt: NOW }],
  opsTasks: [
    ["Read the rest of the special instructions (2 of 2)", REST],
    ["Set 12 x Round table, 5 ft 6 in with 10 chairs", `Place in Centre during Furniture. Its notes go on in the next task. Notes: ${FIRST}`],
    ["Set 12 x Round table, 5 ft 6 in with 10 chairs: more notes (2 of 2)", `The same pieces as in the task before, not more of them. Notes: ${SECOND}`],
    ["Set 1 x Lectern", "Place in North edge during Technical."],
  ].map(([title, detail], index) => ({
    id: uuid(220 + index), handoffPackId: PACK, taskGroupId: SETUP, phaseId: null, kind: "setup", title, detail,
    status: "todo", sortOrder: index, dueLabel: null, sourceRef: "handoff-pack-v3", createdAt: NOW, updatedAt: NOW,
  })),
  furniturePickList: { id: uuid(230), handoffPackId: PACK, title: "Grand Hall pick list", totalItems: 439, createdAt: NOW },
  pickListItems: PICK_LIST.map(([name, category, quantity], index) => ({
    id: uuid(240 + index), pickListId: uuid(230), name, category, quantity, sourcePhase: null, sourceZone: "Grand Hall",
    notes: null, sortOrder: index, createdAt: NOW,
  })),
  supplierInstructions: [
    ["catering", "Caterer's load-in", "Staff entrance only; keep the guest route clear.", "15:30-16:00"],
    ["floral", "Florist", "After the linen check, before centrepieces.", "16:00-16:30"],
  ].map(([category, title, detail, arrivalWindow], index) => ({
    id: uuid(260 + index), handoffPackId: PACK, supplierId: null, category, title, detail, arrivalWindow,
    sourceRef: "supplier notes", sortOrder: index, createdAt: NOW,
  })),
  loadInSequence: [{ id: uuid(270), handoffPackId: PACK, kind: "load_in", stepNumber: 1, title: "Tables and linen", detail: "Tables before linen and florals.", sortOrder: 0, createdAt: NOW }],
  breakdownSequence: [{ id: uuid(271), handoffPackId: PACK, kind: "breakdown", stepNumber: 1, title: "Centrepieces", detail: "Florals out before the linen count.", sortOrder: 0, createdAt: NOW }],
  roomFlipPlans: [],
  beoDocument: {
    id: uuid(280), handoffPackId: PACK, title: "Grand Hall BEO internal handoff",
    body: `BEO internal operations handoff for Grand Hall dinner.\nVenue: Trades Hall Glasgow; room: Grand Hall.\nSpecial instructions (the rest is in the setup tasks): ${said("Instruction", 1, 37)}\nClient/event notes: The bride arrives at 17:00.\nReview note: this is an internal operations handoff from approved planning data.`,
    sourceSnapshotHash: HASH, safeStatus: "internal_operations_handoff", createdAt: NOW,
  },
  snapshotDiff: {
    id: uuid(290), handoffPackId: PACK, previousSnapshotHash: null, currentSnapshotHash: HASH, addedCount: 1, removedCount: 0, changedCount: 1,
    summary: "One setup row added and the chair count changed since the previous approved snapshot.",
    payload: { added: ["Accessible route check"], removed: [], changed: ["Gold Chiavari chair: 170 -> 180"] }, createdAt: NOW,
  },
});

async function openPack(page: Page): Promise<void> {
  await page.addInitScript((venueId) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "e2e-user-staff", email: "staff@e2e.test", role: "staff", venueId, name: "E2E Staff" },
      writable: false,
    });
  }, VENUE);
  const json = (route: Route, data: unknown): void => { void route.fulfill({ json: { data } }); };
  await page.route(`${API}/**`, (route) => { void route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } }); });
  await page.route(`${API}/notifications**`, (route) => {
    json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []);
  });
  await page.route(`${API}/venues/${VENUE}`, (route) => {
    json(route, { id: VENUE, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] });
  });
  await page.route(`${API}/ops/handoff-packs/${PACK}`, (route) => { json(route, BUNDLE); });
  await page.route(`${API}/ai/status`, (route) => {
    json(route, { configured: false, provider: null, model: null, disabledReason: "AI drafts are off until a provider is configured." });
  });
  await page.goto(`/ops/handoff/${PACK}`);
  await expect(page.getByRole("heading", { name: "Ops handoff pack" })).toBeVisible();
}

for (const width of [390, 1440]) {
  test(`a pack with long instructions at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await openPack(page);
    const out = process.env["LAB_OUT"] ?? "test-results";
    await expect(page.getByText("leave space for a wheelchair.", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("The bride arrives at 17:00.", { exact: false }).first()).toBeVisible();
    // Nothing runs off the side of the page.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${out}/handoff-${String(width)}.png`, fullPage: true });
  });
}
