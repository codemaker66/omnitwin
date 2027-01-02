import { expect, test, type Page, type Route } from "@playwright/test";
import {
  EventDayOpsBoardSchema, SupplierPassBoardSchema, SupplierSafePackViewSchema, dietaryNeedsAboveGuests, supplierDietaryDetail, supplierDietaryNeeds, withPlanSaid,
  type SupplierDietaryCounts, type SupplierPassBoard, type SupplierSafePackView,
} from "@omnitwin/types";
import { unreadableOnPaper, unreadableText } from "./support/readability.js";

// Pictures of how many guests need what: on the caterer's page (six needs, one need, nothing filled in, written notes beside
// the numbers and alone, a number above the guests, a newer plan of the room that says others, an older one, needs written since, also where nothing was
// filled in, a plan that cannot be read, two plans of one day, a second room with a plan of its own, the plan taken off the event, two other plans of the
// room, a pass from before the numbers), on paper, and on the office's sheet before the
// press and its list of passes (who is a caterer, asked and on file with another trade, among them). The API is a stand-in
// whose answers go through the shared schemas. The six numbers and what follows them are the product's own words; what the
// API says of the plan is written here as services/supplier-pass-dietary.ts writes it, and held there by its own tests.
// Every name, number and time is made up. Not part of the product.
//
//   Copy beside packages/web/e2e/support as packages/web/e2e/look-caterer.spec.ts; LAB_OUT names the folder for the pictures.

test.use({ launchOptions: { args: ["--lang=en-GB"] }, locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block" });

const API = "http://localhost:3001";
const uuid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [HALL, EVENT, HANDOFF, KITCHEN, FLOWERS, RIVERBANK, BLOOM, DUE, ALDER] = [uuid(2), uuid(500), uuid(502), uuid(503), uuid(504), uuid(505), uuid(506), uuid(507), uuid(508)];
const NOW = "2026-12-02T12:00:00.000Z";
const TOKEN = "riverbank-".padEnd(43, "k");
const NOTHING: SupplierDietaryCounts = { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0 };
const FROM = "From the plan for the Grand Hall, approved on Tue 1 December.";
const SALOON = "The Saloon has its own plan: ask the office about it.";
const SINCE = "The venue has written other dietary needs since that plan was approved: ask the office for them.";
const EARLIER = "An earlier plan for the Grand Hall, approved on Mon 30 November, says: 6 vegetarian \u00b7 2 vegan \u00b7 2 no nuts.";
const WHETHER = "Ask the office whether it counts for you too.";
const CHANGED = "An earlier plan for the Grand Hall, approved on Mon 30 November, says: 9 vegetarian. The venue has written other needs since that plan was approved.";
const NOTHING_IN = "Nothing is filled in under dietary needs in the approved plan. That does not mean there are none.";
const SINCE_NOTHING = "The venue has written dietary needs since that plan was approved: ask the office for them.";
const BOTH = `A newer plan for the Grand Hall, approved on Wed 2 December, says: 4 halal. ${CHANGED}`;
/** The line as the API sends it: the needs, whose plan they are from, and to ask. */
const says = (counts: Partial<SupplierDietaryCounts>, notes = false, ...besides: readonly string[]): string =>
  withPlanSaid(supplierDietaryDetail({ counts: { ...NOTHING, ...counts }, notes }), [FROM, ...besides]);

const SIX = { vegetarian: 16, vegan: 12, glutenFree: 10, nutFree: 12, halal: 14, kosher: 11 };
const USUAL = { vegetarian: 6, vegan: 2, nutFree: 2 };
const TO_ASK = "The venue has dietary needs on record. They are not on this page: ask for the numbers before you order.";
const SEVERAL = "One guest can be in more than one of these.";
const LAST = "These numbers may not be everything: ask the office about allergies before you order.";
const ASK_FIRST = "Ask Kerry Mackay before you order.";

interface Scene { readonly name: string; readonly detail: string; readonly now?: string; readonly needs: readonly string[]; readonly reads: readonly (string | RegExp)[] }
const USUAL_NEEDS = ["6 vegetarian", "2 vegan", "2 no nuts"];
const SCENES: readonly Scene[] = [
  { name: "a six needs", detail: says(SIX), needs: ["16 vegetarian", "12 vegan", "10 gluten free", "12 no nuts", "14 halal", "11 kosher"], reads: [SEVERAL, FROM, LAST] },
  { name: "b one need", detail: says({ kosher: 1 }), needs: ["1 kosher"], reads: [FROM, LAST] },
  { name: "c nothing filled in", detail: says({}), needs: [], reads: [NOTHING_IN, FROM, "Ask the office about allergies before you order."] },
  { name: "d notes beside the numbers", detail: says(USUAL, true), needs: USUAL_NEEDS,
    reads: [SEVERAL, FROM, "The venue has written notes besides the numbers, and they can be about allergies.", "ask the office about the notes and any allergies before you order."] },
  { name: "e notes alone", detail: says({}, true), needs: [],
    reads: ["No numbers are filled in under dietary needs in this plan.", "The venue has written notes, and they can be about allergies.", "Ask the office about the notes and any allergies before you order."] },
  { name: "f moved since", detail: says(USUAL), now: "A newer plan for the Grand Hall, approved on Wed 2 December, says: 7 vegetarian \u00b7 2 vegan \u00b7 2 no nuts \u00b7 3 halal.", needs: USUAL_NEEDS,
    reads: [LAST, /A newer plan for the Grand Hall, approved on Wed 2 December, says: 7\svegetarian\s· 2\svegan\s· 2\sno\snuts\s· 3\shalal\. Ask Kerry Mackay before you order\./u] },
  { name: "g notes alone since", detail: says({ kosher: 1 }), now: "A newer plan for the Grand Hall, approved on Wed 2 December, has no numbers, but written notes, and they can be about allergies.", needs: ["1 kosher"],
    reads: [`A newer plan for the Grand Hall, approved on Wed 2 December, has no numbers, but written notes, and they can be about allergies. ${ASK_FIRST}`] },
  { name: "h more than the guests", detail: says({ ...USUAL, vegetarian: 9999 }), needs: ["9999 vegetarian", "2 vegan", "2 no nuts"], reads: [LAST] },
  { name: "i a pass from before", detail: TO_ASK, needs: [], reads: [TO_ASK] },
  { name: "j a second room", detail: says(USUAL, false, SALOON), needs: USUAL_NEEDS, reads: [FROM, SALOON, LAST] },
  { name: "k written since", detail: says(USUAL, false, SINCE), needs: USUAL_NEEDS, reads: [FROM, SINCE, LAST] },
  { name: "l taken off the event", detail: says(USUAL, true, SALOON), now: "The plan that this page was made from has been taken off the event.", needs: USUAL_NEEDS,
    reads: [SALOON, `The plan that this page was made from has been taken off the event. ${ASK_FIRST}`] },
  { name: "n an earlier plan", detail: says({}, false, EARLIER, WHETHER), needs: [], reads: [NOTHING_IN, FROM, EARLIER, WHETHER] },
  { name: "o taken off for a newer plan", detail: says(USUAL), now: "The plan that this page was made from has been taken off the event. A newer plan for the Grand Hall, approved on Wed 2 December, says: 6 vegetarian \u00b7 2 vegan \u00b7 5 no nuts. The venue has written other needs since that plan was approved.", needs: USUAL_NEEDS,
    reads: ["has been taken off the event. A newer plan for the Grand Hall", "The venue has written other needs since that plan was approved."] },
  { name: "p a dinner and a drinks party", detail: says(USUAL, false, CHANGED, WHETHER),
    now: "A newer plan for the Grand Hall, approved on Wed 2 December, says: 4 halal.", needs: USUAL_NEEDS,
    reads: [FROM, CHANGED, WHETHER, /A newer plan for the Grand Hall, approved on Wed 2 December, says: 4\shalal\. Ask Kerry Mackay before you order\./u] },
  { name: "q nothing filled in and written since", detail: says({}, false, SINCE_NOTHING, SALOON, EARLIER, WHETHER), needs: [], reads: [NOTHING_IN, FROM, SINCE_NOTHING, SALOON, EARLIER, WHETHER] },
  { name: "r cannot be read", detail: withPlanSaid(supplierDietaryDetail(null), [FROM]), now: "A newer plan for the Grand Hall, approved on Wed 2 December, says: 4 halal.", needs: [],
    reads: ["The dietary needs in this plan could not be read.", FROM, "Ask the office for them, and about any allergies, before you order.", /says: 4\shalal\. Ask Kerry Mackay before you order\./u] },
  { name: "s two plans of one day", detail: says(USUAL).replace("Tue 1 December", "Tue 1 December at 09:05"), now: "A newer plan for the Grand Hall, approved on Tue 1 December at 14:30, says: 4 halal.", needs: USUAL_NEEDS,
    reads: ["approved on Tue 1 December at 09:05.", /approved on Tue 1 December at 14:30, says: 4\shalal\./u] },
];

function brief(scene: Scene): SupplierSafePackView {
  const line = { kind: "handoff_instruction", arrivalWindow: null, sourceRef: null } as const;
  return SupplierSafePackViewSchema.parse({
    title: "Riverbank Catering", venueName: "Trades Hall Glasgow", supplierName: "Riverbank Catering", contactName: "Alex", contactEmail: null, contactPhone: null,
    status: "issued", safeStatus: "supplier_safe_operations_handoff", issuedAt: "2026-12-01T14:02:00.000Z", expiresAt: "2026-12-12T23:00:00.000Z",
    items: [
      { ...line, title: "How many guests", detail: "About 80 guests expected. The final number is not settled yet.", sortOrder: 0, line: { kind: "guests", changed: null } },
      { ...line, title: "When they eat and drink", detail: "Guests arrive at 17:30.\nDrinks reception at 18:00.\nDinner at 19:00, for 80 guests.", sortOrder: 1, line: { kind: "meals", changed: null } },
      { ...line, title: "Dietary needs", detail: scene.detail, sortOrder: 2, line: { kind: "dietary", changed: scene.now === undefined ? null : { now: scene.now } } },
      { ...line, title: "Your arrival", detail: "Arrive at 14:30.\nDoor: the side door.\nRoom: Saloon.\nLeave by 23:30.", kind: "load_in_window", arrivalWindow: "14:30, the side door", sortOrder: 3, line: { kind: "arrival", changed: null } },
    ],
    acknowledgements: [], supplierNotice: "Your part of the event, from the venue's approved plan. Check anything unclear with the venue before you arrive.",
    passDetails: {
      addressedTo: "Alex", eventStartsAt: "2026-12-05T17:30:00.000Z", eventEndsAt: "2026-12-05T23:30:00.000Z", rooms: ["Grand Hall", "Saloon"], venueAddress: "85 Glassford Street, Glasgow G1 1UH",
      venueTimeZone: "Europe/London", updatedAt: "2026-12-01T14:02:00.000Z", planChangedAt: null, changesForYou: null, venueContact: { name: "Kerry Mackay", phone: "0141 496 0100" },
    },
  });
}

/** Anything asked for that has no answer here is a fault of the story: it is kept and looked at in the end. */
async function start(page: Page, signedIn: boolean): Promise<string[]> {
  const unanswered: string[] = [];
  await page.clock.setFixedTime(new Date(NOW));
  if (signedIn) await page.addInitScript((venue) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "00000000-0000-4000-8000-0000000000d1", email: "staff@e2e.test", role: "admin", platformRole: "none", venueId: venue, name: "Kerry Mackay" }, writable: false });
  }, HALL);
  await page.route(`${API}/**`, (route) => { unanswered.push(`${route.request().method()} ${route.request().url()}`); return route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } }); });
  return unanswered;
}
const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });
const kept = (name: string): string => `${process.env["LAB_OUT"] ?? "test-results"}/${name.replaceAll(", ", "-").replaceAll(" ", "-")}`;
/** The page has come to rest: its letters are there and nothing that ends is still moving. */
async function settled(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForFunction(() => document.getAnimations().every((one) => one.playState !== "running" || one.effect?.getComputedTiming().endTime === Infinity), undefined, { timeout: 10_000 });
}
const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** The needs whose number and word do not stand on one row, or that reach past the column they stand in. */
async function parted(page: Page): Promise<readonly string[]> {
  return page.locator(".supplier-pass__needs li").evaluateAll((all) => all.filter((item) => {
    const words = document.createRange();
    words.selectNodeContents(item);
    const rows = new Set([...words.getClientRects()].map((box) => Math.round(box.top))), column = item.parentElement?.getBoundingClientRect();
    return rows.size !== 1 || column === undefined || item.getBoundingClientRect().right > column.right + 0.5;
  }).map((item) => item.textContent ?? ""));
}

for (const [size, width, height] of [["a small phone", 320, 640], ["a phone", 390, 844], ["a tablet", 768, 1024], ["a desk", 1440, 900]] as const) {
  test.describe(`the caterer's page on ${size}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1100 });
    for (const scene of SCENES) {
      test(scene.name.slice(2), async ({ page }) => {
        const unanswered = await start(page, false);
        await page.route(`${API}/supplier-share/${TOKEN}**`, (route) => json(route, brief(scene)));
        await page.goto(`/supplier-share/${TOKEN}`);
        const line = page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: "Dietary needs" }) });
        await expect(line).toBeVisible({ timeout: 30_000 });
        await settled(page);
        // What a screen reader hears: a list with an entry to each need, or no list at all.
        await expect.soft(line.getByRole("list")).toHaveCount(scene.needs.length === 0 ? 0 : 1);
        await expect.soft(line.getByRole("list").getByRole("listitem")).toHaveText([...scene.needs]);
        for (const words of scene.reads) await expect.soft(line).toContainText(words);
        // An earlier plan's needs stand lighter than the page's own.
        await expect.soft(line.locator("p:not(.supplier-pass__aside)").filter({ hasText: /^An earlier plan/u })).toHaveCount(0);
        await expect.soft(line).not.toContainText(/\b0 |\bIt says now\b|This has changed|which one stands/u);
        expect.soft(await parted(page), `${scene.name} at ${String(width)}: a number parted from its word`).toEqual([]);
        expect.soft(await sideways(page), `${scene.name} at ${String(width)}: the page scrolls sideways`).toBeLessThanOrEqual(0);
        expect.soft(await unreadableText(page, ".supplier-pass", `${scene.name} at ${String(width)}`)).toEqual([]);
        await page.screenshot({ path: kept(`${scene.name}, ${String(width)}, as it opens.png`) });
        await line.scrollIntoViewIfNeeded();
        await line.screenshot({ path: kept(`${scene.name}, ${String(width)}, the line.png`) });
        await page.screenshot({ path: kept(`${scene.name}, ${String(width)}.png`), fullPage: true });
        expect.soft(unanswered).toEqual([]);
      });
    }
  });
}

test.describe("the caterer's page on paper", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  for (const scene of SCENES.filter(({ name }) => /^[adfjlopq] /u.test(name))) {
    test(scene.name.slice(2), async ({ page }) => {
      await start(page, false);
      await page.route(`${API}/supplier-share/${TOKEN}**`, (route) => json(route, brief(scene)));
      await page.goto(`/supplier-share/${TOKEN}`);
      await expect(page.getByRole("heading", { level: 3, name: "Dietary needs" })).toBeVisible({ timeout: 30_000 });
      await settled(page);
      await page.emulateMedia({ media: "print" });
      // A4 less margins of 12 mm, as the printer lays it out: the line is never cut, and fits on one sheet.
      await page.setViewportSize({ width: 703, height: 1032 });
      const line = page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: "Dietary needs" }) });
      const { height, foot } = await line.evaluate((item) => ({ height: item.getBoundingClientRect().height, foot: item.getBoundingClientRect().bottom + window.scrollY }));
      test.info().annotations.push({ type: "the foot of the line, of 1032", description: String(Math.round(foot)) });
      expect.soft(height, `${scene.name}: the height of the line`).toBeLessThanOrEqual(1032);
      expect.soft(await parted(page)).toEqual([]);
      expect.soft(await line.evaluate((item) => getComputedStyle(item).breakInside)).toBe("avoid");
      expect.soft(await unreadableOnPaper(page, ".supplier-pass", `${scene.name} on paper`)).toEqual([]);
      await page.screenshot({ path: kept(`${scene.name}, print.png`), fullPage: true });
      await page.pdf({ path: kept(`${scene.name}, print.pdf`), format: "A4", margin: { top: "12mm", bottom: "12mm", left: "12mm", right: "12mm" } });
    });
  }
});

const ops = EventDayOpsBoardSchema.parse({
  event: { id: EVENT, venueId: HALL, createdBy: null, name: "Robertson dinner", eventType: "dinner", status: "confirmed", startsAt: "2026-12-05T17:30:00.000Z", endsAt: "2026-12-05T23:30:00.000Z", guestCount: 80, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW },
  phases: [], handoffPack: null, assignments: [], issues: [], statusUpdates: [], setupProgress: { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 }, supplierArrivals: [], escalationNotes: [],
  changesSinceLastHandoff: { handoffPackId: null, currentSnapshotHash: null, previousSnapshotHash: null, summary: "No handoff yet.", added: [], removed: [], changed: [] }, sourceStatus: "missing_handoff",
});

const FOR_THE_SALOON = "Their earlier pass has the needs of the Grand Hall, and this one gives those of the Saloon in their place. To send the Grand Hall's, compile that room's handoff pack in the planner first.";
type Earlier = NonNullable<NonNullable<SupplierPassBoard["passes"][number]["eventLines"]>["dietary"]>;
interface OfficeScene {
  readonly name: string;
  readonly counts: Partial<SupplierDietaryCounts>;
  readonly notes?: boolean;
  /** What the API says beside the part, for the office alone. */
  readonly look?: readonly string[];
  /** The pass they have already, as the list tells of it. */
  readonly earlier?: Earlier;
  readonly listed?: readonly (string | RegExp)[];
  readonly to?: "Riverbank Catering" | "Bloom & Co" | "Alder Table";
}
const ABOVE = { ...NOTHING, ...USUAL, vegetarian: 120, vegan: 90 };
const COMPILE = "open Ops in the planner and press “Compile ops handoff pack”";
const SAYS_SO = "Their page says so, and to ask you.";
const WILL_SAY_SO = "Their page will say so too, and to ask you.";
const FRESH = `Make a fresh pass from the plan that is for them. One made now comes from the plan approved on Tue 1 December: for another, ${COMPILE} on that one first.`;
const UNTIL = "That stays so until a plan with those needs is approved and they have a pass from it.";
const TELL = "A pass gives what a plan was approved with, not what was written in it since: tell them that yourself.";
const OFFICE: readonly OfficeScene[] = [
  { name: "1 six needs", counts: SIX },
  { name: "2 one need", counts: { kosher: 1 } },
  { name: "3 nothing filled in", counts: {} },
  { name: "4 notes beside the numbers", counts: USUAL, notes: true },
  { name: "5 more than the guests", counts: ABOVE, look: [`${dietaryNeedsAboveGuests(supplierDietaryNeeds(ABOVE), 80) ?? ""} The pass says it as the plan has it, so check the plan first.`] },
  { name: "6 words elsewhere in the plan", counts: USUAL, look: ["Look at the plan's special instructions, access notes and names on seats too: an allergy written there is not on the pass.",
    "A note on this plan's sheet was changed after the plan was approved. Read it too: an allergy written there is not on the pass."] },
  { name: "7 moved since", counts: { ...USUAL, vegetarian: 7, halal: 3 }, notes: true,
    earlier: { given: true, rooms: null, otherPlanNow: null, look: [`A newer plan for the Grand Hall, approved on Wed 2 December, says: 7 vegetarian \u00b7 2 vegan \u00b7 2 no nuts \u00b7 3 halal. It has written notes too, and they can be about allergies. ${SAYS_SO} ${FRESH.replace("Tue 1", "Wed 2")}`] },
    listed: [/A newer plan for the Grand Hall, approved on Wed 2 December, says: 7\svegetarian/u, "It has written notes too, and they can be about allergies.", SAYS_SO] },
  { name: "8 a newer plan not compiled", counts: USUAL, look: [`A newer plan for the Grand Hall, approved on Wed 2 December, says: 7 vegetarian \u00b7 2 vegan \u00b7 5 no nuts. ${WILL_SAY_SO} If that is the plan for them, ${COMPILE} on it first.`],
    earlier: { given: true, rooms: null, otherPlanNow: null, look: [`A newer plan for the Grand Hall, approved on Wed 2 December, says: 7 vegetarian \u00b7 2 vegan \u00b7 5 no nuts. ${SAYS_SO} ${FRESH}`] },
    listed: [/A newer plan for the Grand Hall, approved on Wed 2 December, says: 7\svegetarian/u, "One made now comes from the plan approved on Tue 1 December"] },
  { name: "13 written since", counts: USUAL,
    look: ["The plan's Event details were given other dietary needs after it was approved. The pass does not give them: it tells the caterer to ask you.",
      "The plan's Event details have other special instructions and access notes since it was approved. Read them too: an allergy written there is not on the pass."],
    earlier: { given: true, rooms: null, otherPlanNow: null, look: [`The plan's Event details were given other dietary needs after it was approved. Their page does not give them: it tells them to ask you. ${UNTIL}`] },
    listed: [`Their page does not give them: it tells them to ask you. ${UNTIL}`] },
  { name: "14 an earlier plan with the needs", counts: {}, look: [`${EARLIER} ${WILL_SAY_SO} If that is the plan for them, ${COMPILE} on it first.`],
    earlier: { given: true, rooms: "Its dietary needs are for the Grand Hall. A newer plan for the Grand Hall, approved on Wed 2 December, has nothing filled in under dietary needs.", look: [], otherPlanNow: null },
    listed: ["A newer plan for the Grand Hall, approved on Wed 2 December, has nothing filled in under dietary needs."] },
  { name: "15 a dinner and a drinks party", counts: USUAL, look: [`${BOTH} ${WILL_SAY_SO} If one of those is the plan for them, ${COMPILE} on it first.`],
    earlier: { given: true, rooms: "Its dietary needs are for the Grand Hall. An earlier plan for the Grand Hall, approved on Sun 29 November, says: 1 kosher. Their page says so too, and to ask you.", otherPlanNow: null,
      look: [`A newer plan for the Grand Hall, approved on Wed 2 December, says: 4 halal. ${CHANGED} ${SAYS_SO} ${TELL} ${FRESH}`] },
    listed: [/says: 4\shalal/u, /says: 9\svegetarian/u, TELL, /says: 1\skosher/u] },
  { name: "9 two rooms", counts: { halal: 4 }, look: ["The Grand Hall has its own plan. The pass does not give its dietary needs: it tells the caterer to ask you."],
    earlier: { given: true, rooms: "Its dietary needs are for the Grand Hall. The Saloon has its own plan.", look: [], otherPlanNow: FOR_THE_SALOON },
    listed: ["Its dietary needs are for the Grand Hall. The Saloon has its own plan."] },
  { name: "16 two plans of one day", counts: USUAL, look: [`A newer plan for the Grand Hall, approved on Tue 1 December at 14:30 (\u201cDrinks, standing\u201d), says: 4 halal. ${WILL_SAY_SO} If that is the plan for them, ${COMPILE} on it first.`],
    earlier: { given: true, rooms: null, otherPlanNow: null, look: [`A newer plan for the Grand Hall, approved on Tue 1 December at 14:30 (\u201cDrinks, standing\u201d), says: 4 halal. ${SAYS_SO} ${FRESH.replace("Tue 1 December", "Tue 1 December at 09:05 (\u201cDinner, round tables\u201d)")}`] },
    listed: [/at 14:30 \(\u201cDrinks, standing\u201d\), says: 4\shalal/u, "approved on Tue 1 December at 09:05 (\u201cDinner, round tables\u201d)"] },
  { name: "10 a pass from before", counts: USUAL, earlier: { given: false, rooms: null, otherPlanNow: null, look: ["This pass says only that there are dietary needs. A fresh pass can give a caterer the numbers."] },
    listed: ["This pass says only that there are dietary needs."] },
  { name: "11 another trade", counts: USUAL, to: "Bloom & Co" },
  { name: "12 whether they are the caterer", counts: USUAL, to: "Alder Table" },
];

function office({ name, counts, notes = false, look = [], earlier }: OfficeScene): SupplierPassBoard {
  const line = (named: Partial<SupplierDietaryCounts>, noted: boolean, room = "Grand Hall"): string => says(named, noted).replace("for the Grand Hall,", `for the ${room},`).replace("Tue 1 December", name.startsWith("7 ") ? "Wed 2 December" : name.startsWith("16 ") ? "Tue 1 December at 09:05" : "Tue 1 December");
  const pass = (dietary: Earlier) => ({
    id: uuid(601), title: "Riverbank Catering", supplierId: RIVERBANK, supplierName: "Riverbank Catering", contactName: "Alex", contactEmail: null, contactPhone: null, status: "issued", live: true,
    createdAt: "2026-12-01T14:02:00.000Z", issuedAt: "2026-12-01T14:02:00.000Z", expiresAt: "2026-12-12T23:00:00.000Z", expiryAssumed: false, revokedAt: null, builtFromCompiledAt: "2026-12-01T09:00:00.000Z", planChangedAt: null, madeBy: null,
    items: [{ title: "Dietary needs", arrivalWindow: null }], link: { tokenPrefix: "riverban", createdAt: "2026-12-01T14:02:00.000Z", expiresAt: "2026-12-12T23:00:00.000Z", revokedAt: null, lastViewedAt: null }, openedAt: null, acknowledgements: [],
    eventLines: { changed: [], arrivalId: null, dietary },
  });
  return SupplierPassBoardSchema.parse({
    eventId: EVENT, venueName: "Trades Hall Glasgow", venueAddress: "85 Glassford Street, Glasgow G1 1UH", venueTimeZone: "Europe/London", eventStartsAt: "2026-12-05T17:30:00.000Z", eventLastMomentAt: "2026-12-05T23:30:00.000Z",
    rooms: ["Grand Hall", "Saloon"], defaultExpiresAt: "2026-12-12T23:30:00.000Z", latestExpiresAt: "2027-01-04T23:30:00.000Z", canIssue: true, handoff: { id: HANDOFF, compiledAt: "2026-12-01T09:00:00.000Z" }, issuer: { name: "Kerry Mackay", phone: "0141 496 0100" },
    scope: [
      { instructionId: KITCHEN, supplierId: null, category: "catering", title: "Catering notes", detail: "Catering should review the hallkeeper sheet.", arrivalWindow: null },
      { instructionId: FLOWERS, supplierId: BLOOM, category: "florist", title: "Table centrepieces", detail: "Twelve low arrangements, LED candles only.", arrivalWindow: "07:00-08:00" },
    ],
    suppliers: [
      { id: BLOOM, name: "Bloom & Co", category: "florist", contactName: null, email: null, phone: null },
      { id: RIVERBANK, name: "Riverbank Catering", category: "catering", contactName: "Alex", email: null, phone: null },
      { id: ALDER, name: "Alder Table", category: "food van", contactName: null, email: null, phone: null },
    ],
    passes: earlier === undefined ? [] : [pass(earlier)],
    eventLines: {
      catering: [{ instructionId: KITCHEN, inPlaceOfItsWords: true, lines: [
        { kind: "guests", title: "How many guests", detail: "About 80 guests expected. The final number is not settled yet." },
        { kind: "meals", title: "When they eat and drink", detail: "Guests arrive at 17:30.\nDrinks reception at 18:00.\nDinner at 19:00, for 80 guests." },
        { kind: "dietary", title: "Dietary needs", detail: line(counts, notes, name.startsWith("9 ") ? "Saloon" : undefined) },
      ] }],
      arrivals: [{ id: DUE, supplierName: "Riverbank Catering", category: "catering", arrivalWindow: "14:30, the side door" }],
      dietary: { look },
    },
  });
}

for (const [size, width, height] of [["a phone", 390, 844], ["a desk", 1440, 900]] as const) {
  test.describe(`the office on ${size}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1100 });
    for (const scene of OFFICE) {
      const { name, to = "Riverbank Catering", look = [], earlier, listed } = scene;
      test(name.replace(/^\d+ /u, ""), async ({ page }) => {
        const unanswered = await start(page, true);
        const board = office(scene);
        await page.route(`${API}/events/${EVENT}/ops-board`, (route) => json(route, ops));
        await page.route(`${API}/supplier-coordination/events/${EVENT}/passes**`, (route) => {
          expect(new URL(route.request().url()).search).toBe("?eventLines=true&dietaryNumbers=true");
          return json(route, board);
        });
        const sent: unknown[] = [];
        await page.route(`${API}/supplier-coordination/packs`, (route) => { sent.push(route.request().postDataJSON()); return route.fulfill({ status: 503, json: { error: "Not in this story", code: "UNAVAILABLE" } }); });
        await page.goto(`/ops/events/${EVENT}`);
        const passes = page.getByRole("button", { name: "Issue pass" });
        await expect(passes).toBeEnabled({ timeout: 50_000 });
        await settled(page);
        if (listed !== undefined) {
          const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: "Riverbank Catering" }) });
          for (const words of listed) await expect.soft(row).toContainText(words);
          await row.scrollIntoViewIfNeeded();
          expect.soft(await sideways(page), `${name} at ${String(width)}: the list scrolls sideways`).toBeLessThanOrEqual(0);
          await page.screenshot({ path: kept(`${name}, the list, ${String(width)}.png`) });
        }
        await passes.click();
        const sheet = page.getByRole("dialog");
        await sheet.getByRole("combobox", { name: /^Supplier/u }).selectOption({ label: to });
        const part = sheet.getByRole("checkbox", { name: /Catering notes/u });
        await part.check();
        const make = sheet.getByRole("button", { name: "Make the pass" });
        const label = sheet.locator("label.issue-pass-part").filter({ hasText: "Catering notes" });
        const asked = sheet.getByRole("group", { name: "Is Alder Table the caterer?" });
        await expect.soft(asked).toHaveCount(to === "Alder Table" ? 1 : 0);
        if (to === "Alder Table") {
          // Nothing of the needs, and no pass, before somebody has said.
          await expect.soft(label).not.toContainText("Dietary needs");
          await expect.soft(asked).toContainText("They are on file as food van, which does not say.");
          await expect.soft(sheet).toContainText("Say whether Alder Table is the caterer.");
          await page.waitForTimeout(1_200); // the sheet has come to rest
          await asked.scrollIntoViewIfNeeded();
          await page.screenshot({ path: kept(`${name}, asked, ${String(width)}.png`) });
          await asked.getByRole("radio", { name: "Yes, they feed the guests" }).check();
        }
        await page.waitForTimeout(1_200);
        await expect.soft(label).toContainText("guests and times as the event has them now");
        if (to === "Bloom & Co") {
          await expect.soft(label).toContainText("Dietary needs go to a caterer only, and Bloom & Co is on file as florist.");
          await expect.soft(label).not.toContainText(/vegetarian|no nuts/u);
        } else {
          await expect.soft(label).toContainText(/From the plan for the (?:Grand Hall|Saloon), approved on (?:Tue 1|Wed 2) December(?: at 09:05)?\./u);
          await expect.soft(sheet.locator("label.issue-pass-part").filter({ hasText: "Table centrepieces" })).toHaveCount(0); // another firm's part is not offered to this one
        }
        const instead = to === "Riverbank Catering" ? earlier?.otherPlanNow ?? null : null;
        await expect.soft(sheet.locator(".issue-pass-looks li")).toHaveText([...(instead === null ? [] : [instead]), ...look]);
        expect.soft(await sideways(page), `${name} at ${String(width)}: the page scrolls sideways`).toBeLessThanOrEqual(0);
        expect.soft(await unreadableText(page, "[role='dialog']", `${name} at ${String(width)}`)).toEqual([]);
        await label.scrollIntoViewIfNeeded();
        await sheet.getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: /Catering notes/u }) }).screenshot({ path: kept(`${name}, the part, ${String(width)}.png`) });
        await page.screenshot({ path: kept(`${name}, the sheet, ${String(width)}.png`) });
        await make.click();
        await expect.poll(() => sent.length).toBe(1);
        expect.soft(sent[0]).toMatchObject({ supplierInstructionIds: expect.arrayContaining([KITCHEN]) as unknown, eventLines: { dietaryNumbers: true, ...(to === "Alder Table" ? { holderIsCaterer: true } : {}) } });
        if (to !== "Alder Table") expect.soft(JSON.stringify(sent[0])).not.toContain("holderIsCaterer");
        expect.soft(JSON.stringify(sent[0])).not.toMatch(/vegetarian|kosher|nuts/u);
        expect.soft(unanswered.filter((url) => !/\/(?:notifications|venues|events|calendar)\b/u.test(url))).toEqual([]);
      });
    }
  });
}
