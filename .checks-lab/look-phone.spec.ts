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
/** Ten round tables of ten in the Grand Hall, in two rows of five, and a note at a chair by its table and place; "name|note" where the seat has a name. */
function pieces(notes: Notes): readonly Piece[] {
  return Array.from({ length: 10 }, (_, t) => {
    const [x, z] = [2.6 + (t % 5) * 3.95, t < 5 ? 3.1 : 7.4];
    const base = { scale: 1, rotationY: 0 };
    return [
      ...Array.from({ length: 10 }, (_chair, c): Piece => {
        const turn = (c / 10) * Math.PI * 2, words = notes[`${String(t + 1)}.${String(c + 1)}`], cut = words?.indexOf("|") ?? -1;
        const label = cut < 0 ? "" : words?.slice(0, cut) ?? "", note = cut < 0 ? words : words?.slice(cut + 1);
        return { ...base, objectId: uuid(2000 + t * 20 + c), assetDefinitionId: uuid(951), name: "Banquet Chair", category: "chair", x: x + Math.sin(turn) * 1.2, z: z - Math.cos(turn) * 1.2,
          rotationY: -turn, widthM: 0.45, depthM: 0.5, collisionType: "box", ...(label === "" ? {} : { label }), ...(note === undefined || note === "" ? {} : { note }) };
      }),
      { ...base, objectId: uuid(2000 + t * 20 + 15), assetDefinitionId: uuid(950), name: "6ft Round Table", category: "table", x, z, widthM: 1.83, depthM: 1.83, collisionType: "cylinder" as const,
        ...(t === 0 ? { note: "Keep the aisle to the north doors clear" } : {}) },
    ];
  }).flat();
}

/** What the planner filled in of the event's details: needs of their own boxes, and words of theirs in another. */
const DETAILS = {
  specialInstructions: "The bride's grandmother uses a wheelchair: the aisle side of table 3, please.",
  accessibility: { hearingLoopRequested: true, hearingLoopZone: "Centre", wheelchairSpaces: 1, notes: "" },
  dietary: { vegetarian: 8, glutenFree: 2, otherAllergies: "Table 5: severe peanut allergy, carries an adrenaline pen." },
};
type Details = Partial<typeof DETAILS> | null;
function sheetOf(notes: Notes, instructions: Details = null, bare = false): HallkeeperSheetV2 {
  const objects = pieces(notes), tables = objects.filter((one) => one.category === "table");
  const line = { afterDepth: 0, isAccessory: false, notes: "", positions: [] };
  const names = ["Lectern", "Folding screen, oak and linen, four panels", "6ft Trestle Table", "Coat rail", "Easel"];
  return HallkeeperSheetV2Schema.parse({
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
    space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 }, config: { id: SHEET, name: "Chamber dinner", layoutStyle: "dinner-rounds", guestCount: 100 },
    timing: { eventStart: at("18:30"), setupBy: at("16:00"), bufferMinutes: 150 }, instructions, diagramUrl: null,
    approval: { version: 3, approvedAt: "2026-10-01T15:12:00.000Z", approverName: "Fiona Grant" },
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
      { ...line, key: "tables", name: "6ft Round Table with 10 chairs", category: "table", qty: 10, notes: bare ? "" : "Keep the aisle to the north doors clear", positions: tables.map(({ objectId, x, z, rotationY }) => ({ objectId, x, z, rotationY })) },
      ...names.map((name, n) => ({ ...line, key: `more-${String(n)}`, name, category: "decor", qty: n + 1 })),
    ] }] }],
    totals: { entries: [], totalRows: 6, totalItems: 25 }, webViewUrl: `http://localhost:5173/hallkeeper/${SHEET}`, generatedAt: NOW,
    floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10.5 }, { x: 0, z: 10.5 }], objects },
  });
}

async function serve(context: BrowserContext, notes: Notes, instructions: Details = null, bare = false): Promise<string[]> {
  const unanswered: string[] = [], sheet = sheetOf(notes, instructions, bare);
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

const ONE: Notes = { "2.4": SESAME };
const NEIGHBOURS: Notes = { "4.7": WHEELCHAIR, "4.8": LONG };
const SIX: Notes = Object.fromEntries(["1.3", "2.6", "3.10", "6.2", "7.7", "10.5"].map((place) => [place, SESAME]));
/** One seat with a name alone, its neighbour with a name and a note, and one whose name is the model's, as the planner offers it. */
const NAMED: Notes = { "4.7": "Mrs Brown, wheelchair|", "4.8": `Mrs Brown's nephew|${SESAME}`, "8.2": "Banquet Chair|" };
const TEN: Notes = { "1.3": SESAME, "1.4": WHEELCHAIR, "2.6": CUSHION, "3.1": "Vegan", "3.10": "High chair", "6.2": "Hearing loop", "6.3": "Halal", "7.7": "No nuts", "8.8": "Left-handed", "9.1": "Speaks at nine" };

/** What the plan shows of the numbers, in the screen's pixels. */
const drawn = (page: Page) => plan(page).evaluate((drawing) => {
  const boxes = (selector: string): DOMRect[] => [...drawing.querySelectorAll(selector)].map((element) => element.getBoundingClientRect());
  const plates = boxes("[data-note-number] rect");
  const covered = (chairs: DOMRect[]): number => chairs.filter((chair) => plates.some((plate) => { const x = chair.left + chair.width / 2, y = chair.top + chair.height / 2; return x > plate.left && x < plate.right && y > plate.top && y < plate.bottom; })).length;
  return {
    sought: covered(boxes('[data-highlighted="true"] [data-footprint-shape]')),
    digits: [...drawing.querySelectorAll<SVGTextElement>("[data-note-number] text")].map((text) => Number.parseFloat(getComputedStyle(text).fontSize) * (text.getScreenCTM()?.a ?? 0)),
    pressed: boxes("[data-chair-note]").map(({ width, height }) => Math.min(width, height)),
  };
});

/** Where the sought chair and the note's words stand on the screen, from its top. */
const seen = (page: Page): Promise<string> => page.evaluate(() => ["[data-highlighted=true] [data-footprint-shape]", ".hkf-plan-footer > span"].map((selector) => {
  const box = document.querySelector(selector)?.getBoundingClientRect();
  return box === undefined ? "none" : `${box.top.toFixed(0)}-${box.bottom.toFixed(0)}${box.top >= 0 && box.bottom <= innerHeight ? " seen" : " NOT seen"}`;
}).join(", "));

for (const [size, width, height] of [["a phone on its side", 844, 390], ["a small phone", 320, 640], ["a phone", 390, 844], ["a tablet", 768, 1024], ["a wide tablet", 1024, 768], ["a desk", 1440, 900]] as const) {
  test.describe(`a note on a guest's chair, on ${size}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1100 });
    const phone = width < 641, touch = width < 1100;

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
      if (touch) expect.soft(low, `${name}: a finger's size`).toEqual([]);
      if (await plan(page).isVisible()) {
        const { sought, digits, pressed } = await drawn(page);
        expect.soft(sought, `${name}: chairs that are looked for and lie under a number`).toBe(0);
        expect.soft(Math.min(...digits, 99), `${name}: digits`).toBeGreaterThanOrEqual(12);
        await expect.soft(page.getByText("Numbers in circles are notes on chairs, not table numbers.").filter({ visible: true }), `${name}: what the numbers are`).toHaveCount(digits.length > 0 ? 1 : 0);
        console.log(`${name} at ${String(width)}: digits ${digits.map((px) => px.toFixed(1)).join(" ")}; pressed ${pressed.map((px) => px.toFixed(0)).join(" ")}`);
      }
      await page.screenshot({ path: kept(`${name}, ${String(width)}, as it stands.png`) });
      await page.screenshot({ path: kept(`${name}, ${String(width)}.png`), fullPage: true });
    }
    const locate = (page: Page, number: number) => block(page).getByRole("button", { name: `Locate note ${String(number)} on floor plan`, exact: true });

    // The table by the north doors has a note as well, on its own line: where it comes first on the paper, the chairs' notes begin at 2.
    for (const [name, notes, chairs] of [["a one note", ONE, 1], ["b two neighbours", NEIGHBOURS, 1], ["c one note on six chairs", SIX, 6], ["d ten notes", TEN, 1], ["g names on seats", NAMED, 1]] as const) {
      test(name.slice(2), async ({ page, context }) => {
        const unanswered = await serve(context, notes);
        await open(page);
        await look(page, `${name}, the list`);
        if (notes === NAMED) {
          await expect.soft(block(page).locator(".hkf-chair-note").filter({ hasText: /^Mrs Brown, wheelchair1 chair$/u })).toHaveCount(1);
          await expect.soft(block(page).locator(".hkf-chair-note").filter({ hasText: `Mrs Brown's nephew: ${SESAME}1 chair` })).toHaveCount(1);
          await expect.soft(block(page).getByRole("button", { name: /^Locate note/u })).toHaveCount(2);
        }
        const [first] = await block(page).getByRole("button", { name: /^Locate note/u }).evaluateAll((all) => all.map((one) => Number(/\d+/u.exec(one.getAttribute("aria-label") ?? "")?.[0])));
        if (first === undefined) throw new Error("no note is listed");
        await locate(page, first).click();
        await expect(plan(page).locator('[data-highlighted="true"]')).toHaveCount(chairs);
        await look(page, `${name}, looked for`);
        if (phone) {
          await expect.soft(page.locator(".hkf-plan-footer > span")).toBeFocused();
          await expect.soft(page.locator(".hkf-plan-footer > span")).toBeInViewport();
        }
        else {
          const last = block(page).getByRole("button", { name: /^Locate note/u }).last();
          await last.click();
          await page.screenshot({ path: kept(`${name}, the last, ${String(width)}, as it stands.png`) });
          // Where the page has not been scrolled the words can stand below the screen: they are in the list, beside the button.
          if (Object.keys(notes).length > 3 && chairs === 1) await expect.soft(page.locator(".hkf-plan-footer > span"), `${name}: the words`).toBeInViewport({ ratio: 0.9 });
          await expect.soft(plan(page).locator('[data-highlighted="true"]').first(), `${name}: the chair`).toBeInViewport({ ratio: 0.9 });
          const [now, before] = [await seen(page), await page.addStyleTag({ content: ".hkf-work-area > .hkf-plan { position: static !important; align-self: stretch !important; }" }).then(async (style) => { const as = await seen(page); await style.evaluate((element) => { (element as Element).remove(); }); return as; })];
          console.log(`${name} at ${String(width)}x${String(height)}, the last one pressed: now ${now}; with the plan as it was ${before}`);
        }
        await page.getByRole("button", { name: "Clear selection", exact: true }).click();
        await look(page, `${name}, none looked for`);
        if (phone) {
          await page.getByRole("group", { name: "Show on this phone" }).getByRole("button", { name: "Checklist", exact: true }).click();
          await expect.soft(locate(page, first)).toBeFocused();
        }
        if (Object.keys(notes).length > 3 && chairs === 1) {
          await block(page).getByRole("button", { name: "Hide these notes", exact: true }).click();
          await look(page, `${name}, put away`);
        }
        expect.soft(unanswered).toEqual([]);
      });
    }

    // The band at the top: nothing entered but notes, needs entered and notes as well, and nobody's words anywhere.
    test("what the top of the sheet says of needs", async ({ page, context }) => {
      for (const [name, notes, details, bare, says] of [
        ["f nothing entered, notes", ONE, null, false, "None entered here. Read the setup's notes too."],
        ["f nothing entered, the planner's words", {}, { specialInstructions: DETAILS.specialInstructions }, true, "None entered here. Read the planner's notes too."],
        ["f needs entered, and notes", ONE, DETAILS, false, "Read the planner's notes and the setup's notes too."],
        ["f nobody's words", {}, null, true, "None entered here."],
      ] as const) {
        await context.unrouteAll({ behavior: "ignoreErrors" });
        await serve(context, notes, details, bare);
        await open(page);
        await expect.soft(page.locator(".hkf-keep").getByText(says, { exact: true })).toHaveCount(1);
        await look(page, name);
        await page.locator(".hkf-keep").screenshot({ path: kept(`${name}, close, ${String(width)}.png`) });
      }
    });

    if (width === 1440) {
      test("the page's own print", async ({ page, context }) => {
        await serve(context, { ...TEN, "4.7": LONG });
        await open(page);
        await page.emulateMedia({ media: "print" });
        // A4 less its margins of 12 mm, as the printer lays it out.
        await page.setViewportSize({ width: 703, height: 1032 });
        const paper = page.locator(".hk-print-only");
        await expect(paper.locator(".hk-chair-notes")).toBeVisible();
        expect.soft(await unreadableOnPaper(page, ".hk-print-only", "printed")).toEqual([]);
        await page.screenshot({ path: kept("h printed.png"), fullPage: true });
        await page.pdf({ path: kept("h printed.pdf"), format: "A4", printBackground: true, preferCSSPageSize: true });
      });
    }
  });
}
