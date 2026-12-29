import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { HallkeeperSheetV2Schema, type HallkeeperFloorPlan, type HallkeeperSheetV2 } from "@omnitwin/types";
import { unreadableOnPaper, unreadableText } from "./support/readability.js";

// Pictures of the notes on single guests' chairs on the live setup sheet: the list of them above the furniture, the same
// numbers on the plan, one that is looked for, two guests side by side, a long note, a sheet with none, and the page's own
// print; on a phone and at a desk. Every name is made up and the API is a stand-in. Not part of the product.
//
//   Copy beside packages/web/e2e/support as packages/web/e2e/look-phone.spec.ts; LAB_OUT names the folder for the pictures.

test.use({ launchOptions: { args: ["--lang=en-GB"] }, locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block" });

const API = "http://localhost:3001";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [HALL, ROOM, EVENT, SHEET] = [uuid(2), uuid(10), uuid(301), uuid(401)];
const NOW = "2026-10-03T08:41:00.000Z";
const at = (hhmm: string): string => new Date(`2026-10-03T${hhmm}:00.000+01:00`).toISOString();
const ELAINE = { id: uuid(901), name: "Elaine Muir", email: "elaine@venue.test", role: "hallkeeper", platformRole: "none", venueId: HALL } as const;

const SESAME = "Sesame allergy: no bread basket at this place", WHEELCHAIR = "Uses a wheelchair: leave the chair out", CUSHION = "Two cushions";
const LONG = "Mrs Abernethy-Cholmondeley sits here. She is 94, hears on her left side only, and wants the chair with arms from the Reception Room, not a banquet chair. Her nephew is beside her and cuts up her food; the kitchen has been told.";
type Piece = HallkeeperFloorPlan["objects"][number];
type Notes = Readonly<Record<string, string>>;
/** Ten round tables of ten in the Grand Hall, in two rows of five, and a note at a chair by its table and place. */
function pieces(notes: Notes): readonly Piece[] {
  return Array.from({ length: 10 }, (_, t) => {
    const [x, z] = [2.6 + (t % 5) * 3.95, t < 5 ? 3.1 : 7.4];
    const base = { scale: 1, rotationY: 0 };
    return [
      ...Array.from({ length: 10 }, (_chair, c): Piece => {
        const turn = (c / 10) * Math.PI * 2, note = notes[`${String(t + 1)}.${String(c + 1)}`];
        return { ...base, objectId: uuid(2000 + t * 20 + c), assetDefinitionId: uuid(951), name: "Banquet Chair", category: "chair", x: x + Math.sin(turn) * 1.2, z: z - Math.cos(turn) * 1.2,
          rotationY: -turn, widthM: 0.45, depthM: 0.5, collisionType: "box", ...(note === undefined ? {} : { note }) };
      }),
      { ...base, objectId: uuid(2000 + t * 20 + 15), assetDefinitionId: uuid(950), name: "6ft Round Table", category: "table", x, z, widthM: 1.83, depthM: 1.83, collisionType: "cylinder" as const,
        ...(t === 0 ? { note: "Keep the aisle to the north doors clear" } : {}) },
    ];
  }).flat();
}

function sheetOf(notes: Notes): HallkeeperSheetV2 {
  const objects = pieces(notes), tables = objects.filter((one) => one.category === "table");
  const line = { afterDepth: 0, isAccessory: false, notes: "", positions: [] };
  const names = ["Lectern", "Folding screen, oak and linen, four panels", "6ft Trestle Table", "Coat rail", "Easel"];
  return HallkeeperSheetV2Schema.parse({
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
    space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 }, config: { id: SHEET, name: "Chamber dinner", layoutStyle: "dinner-rounds", guestCount: 100 },
    timing: { eventStart: at("18:30"), setupBy: at("16:00"), bufferMinutes: 150 }, instructions: null, diagramUrl: null,
    approval: { version: 3, approvedAt: "2026-10-01T15:12:00.000Z", approverName: "Fiona Grant" },
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
      { ...line, key: "tables", name: "6ft Round Table with 10 chairs", category: "table", qty: 10, notes: "Keep the aisle to the north doors clear", positions: tables.map(({ objectId, x, z, rotationY }) => ({ objectId, x, z, rotationY })) },
      ...names.map((name, n) => ({ ...line, key: `more-${String(n)}`, name, category: "decor", qty: n + 1 })),
    ] }] }],
    totals: { entries: [], totalRows: 6, totalItems: 25 }, webViewUrl: `http://localhost:5173/hallkeeper/${SHEET}`, generatedAt: NOW,
    floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10.5 }, { x: 0, z: 10.5 }], objects },
  });
}

async function serve(context: BrowserContext, notes: Notes): Promise<string[]> {
  const unanswered: string[] = [], sheet = sheetOf(notes);
  let checked: Record<string, string> = {};
  const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
  const none = (route: Route): Promise<void> => route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } });
  const on = (path: string, answer: (route: Route) => Promise<void>): Promise<unknown> => context.route(`${API}${path}`, answer);
  await on("/**", (route) => { unanswered.push(route.request().url()); return none(route); });
  await on("/notifications**", (route) => json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []));
  const room = { id: ROOM, venueId: HALL, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }] };
  await on(`/venues/${HALL}`, (route) => json(route, { id: HALL, name: "Trades Hall Glasgow", slug: "a-house", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [room] }));
  await on(`/configurations/${SHEET}`, (route) => json(route, {
    id: SHEET, spaceId: ROOM, venueId: HALL, userId: null, name: "Chamber dinner", isPublicPreview: false, revision: 3, objects: [], metadata: null, reviewStatus: "approved", guestCount: 100,
  }));
  await on(`/configurations/${SHEET}/review/available-transitions`, (route) => json(route, { configurationId: SHEET, currentStatus: "approved", availableTransitions: [], internalDemoReviewEligible: false }));
  await on(`/configurations/${SHEET}/snapshot/latest`, none);
  await on(`/hallkeeper/${SHEET}/v2**`, (route) => json(route, sheet));
  await on(`/hallkeeper/${SHEET}/progress**`, async (route) => {
    const scope = { configId: SHEET, eventId: EVENT, linkedEvents: 1 };
    if (route.request().method() === "GET") return json(route, { ...scope, checked, quantities: {} });
    const body = route.request().postDataJSON() as { rowKey: string; checked: boolean; quantity?: number };
    checked = { ...checked, [body.rowKey]: NOW };
    return json(route, { ...scope, rowKey: body.rowKey, checked: body.checked, checkedAt: NOW, quantity: body.quantity ?? null });
  });
  await context.addInitScript((user) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
  }, ELAINE);
  return unanswered;
}

const kept = (name: string): string => `${process.env["LAB_OUT"] ?? "test-results"}/${name.replaceAll(", ", "-").replaceAll(" ", "-")}`;
const block = (page: Page) => page.getByRole("region", { name: "On chairs at the tables", exact: true });
const plan = (page: Page) => page.getByRole("group", { name: "Interactive saved floor plan" });

for (const [size, width, height] of [["a phone", 390, 844], ["a small phone", 320, 640], ["a desk", 1440, 900]] as const) {
  test.describe(`a note on a guest's chair, on ${size}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 768 });
    const phone = width < 768;

    async function open(page: Page): Promise<void> {
      await page.clock.setFixedTime(new Date(NOW));
      await page.goto(`/hallkeeper/${SHEET}`);
      await expect(page.getByRole("checkbox", { name: /6ft Round Table with/u })).toBeEnabled({ timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
    }
    async function look(page: Page, name: string): Promise<void> {
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect.soft(wide, `${name}: the page does not scroll sideways`).toBeLessThanOrEqual(0);
      expect.soft(await unreadableText(page, ".hkf-app", name)).toEqual([]);
      const low = await page.locator(".hkf-chair-notes button, .hkf-plan-footer:has(.hkf-chair-note) button").evaluateAll((all) => all.filter((one) => one.getClientRects().length > 0 && (one.getBoundingClientRect().height < 44 || one.getBoundingClientRect().width < 44)).map((one) => one.getAttribute("aria-label") ?? one.textContent));
      if (phone) expect.soft(low, `${name}: a finger's size`).toEqual([]);
      await page.screenshot({ path: kept(`${name}, ${String(width)}, as it stands.png`) });
      await page.screenshot({ path: kept(`${name}, ${String(width)}.png`), fullPage: true });
    }

    test("three notes, listed, looked for, and pressed on the plan", async ({ page, context }) => {
      const unanswered = await serve(context, { "2.4": SESAME, "4.7": WHEELCHAIR, "4.8": WHEELCHAIR, "9.2": CUSHION });
      await open(page);
      await expect(block(page).getByRole("listitem")).toHaveCount(3);
      await look(page, "a the list");
      await block(page).getByRole("button", { name: "Locate note 3 on floor plan", exact: true }).click();
      await expect(plan(page)).toBeVisible();
      await expect(plan(page).locator('[data-highlighted="true"]')).toHaveCount(2);
      await look(page, "b one that is looked for");
      await plan(page).getByRole("button", { name: `Note 2: ${SESAME}` }).click();
      await expect(page.locator(".hkf-plan-footer")).toContainText(SESAME);
      const mark = await plan(page).getByRole("button", { name: `Note 2: ${SESAME}` }).boundingBox();
      console.log(`MARK at ${String(width)}: ${(mark?.width ?? 0).toFixed(1)} by ${(mark?.height ?? 0).toFixed(1)} px`);
      await look(page, "c pressed on the plan");
      await page.getByRole("button", { name: "Clear selection", exact: true }).click();
      await look(page, "d the plan with nothing looked for");
      if (phone) {
        await page.getByRole("group", { name: "Show on this phone" }).getByRole("button", { name: "Checklist", exact: true }).click();
        await expect(block(page)).toBeVisible();
      }
      expect.soft(unanswered).toEqual([]);
    });

    test("two guests side by side, and a long note", async ({ page, context }) => {
      await serve(context, { "3.3": SESAME, "3.4": LONG, "3.5": CUSHION, "8.1": SESAME });
      await open(page);
      await look(page, "e a long note in the list");
      await block(page).getByRole("button", { name: "Locate note 3 on floor plan", exact: true }).click();
      await look(page, "f a long note under the plan");
    });

    test("none", async ({ page, context }) => {
      await serve(context, {});
      await open(page);
      await expect(block(page)).toHaveCount(0);
      await look(page, "g no chair has a note");
    });

    if (!phone) {
      test("the page's own print", async ({ page, context }) => {
        await serve(context, { "2.4": SESAME, "4.7": WHEELCHAIR, "4.8": WHEELCHAIR, "3.4": LONG });
        await open(page);
        await page.emulateMedia({ media: "print" });
        await page.setViewportSize({ width: 794, height: 1123 });
        const paper = page.locator(".hk-print-only");
        await expect(paper.locator(".hk-chair-notes")).toBeVisible();
        expect.soft(await unreadableOnPaper(page, ".hk-print-only", "printed")).toEqual([]);
        await page.screenshot({ path: kept("h printed.png"), fullPage: true });
      });
    }
  });
}
