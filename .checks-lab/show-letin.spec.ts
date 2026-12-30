import { expect, test, type Page, type Route } from "@playwright/test";
import { EventParticipantsSchema, type EventClientsForOffice, type EventParticipant, type EventParticipants, type LetInCandidate, type SentEmail } from "@omnitwin/types";
import { NOW, WEDDING, serveWedding } from "./support/guest-numbers-server.js";
import { unreadableText } from "./support/readability.js";
import { LETTERS } from "./look-office-letters.js";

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

// Pictures of "The client's own page" on an event's day, every state at phone and desktop size, and the letter at both.
// Put beside the browser stories (packages/web/e2e/) with look-office-letters.ts; LAB_OUT names the folder. Every name is made up.
//
// Each state gives two pictures: the screen as the person has it, and the panel alone from top to bottom.
const OUT = process.env.LAB_OUT ?? "test-results";
const ARRIVES = { timeout: 20_000 };
const id = (n: number): string => `60000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ANNA: LetInCandidate = { email: "anna@example.test", name: "Anna Sinclair", from: "accepted_proposal" };
const PLANNER: LetInCandidate = { email: "isla@planners.example.test", name: "Isla Marchbank", from: "enquiry" };
/** Without a gap, and wider than a phone. */
const LONG: LetInCandidate = { email: "a.very.long.address.for.the.two.of.us.together@planners-of-weddings.example.test", name: null, from: "enquiry" };
const letter = (state: SentEmail["state"], more: Partial<SentEmail> = {}): SentEmail => ({ state, sentAt: state === "sent" ? "2026-10-06T08:41:00.000Z" : null, why: null, canSendAgain: false, ...more });
const person = (n: number, of: LetInCandidate, more: Partial<EventParticipant> = {}): EventParticipant => ({
  id: id(n), email: of.email, name: of.name, part: "client", takenUp: false, takenUpAt: null, addedAt: "2026-10-06T08:41:00.000Z", addedByName: "Catherine Tait",
  removedAt: null, removedByName: null, letter: letter("sent"), ...more,
});
const office = (more: Partial<EventClientsForOffice> = {}): EventClientsForOffice => ({
  mayChange: true, eventId: WEDDING.event, goingAhead: true, participants: [], candidates: [],
  letter: { venueName: "Trades Hall Glasgow", eventName: "Sinclair wedding", day: "2027-05-14", signedBy: "Catherine Tait" },
  pageUrl: `https://venviewer.test/events/${WEDDING.event}`, sending: { refusal: null, answersTo: "events@venue.example.test", testVenue: false }, ...more,
});
const only = (of: Partial<EventParticipant>): EventParticipants => office({ participants: [person(1, ANNA, of)] });

const panel = (page: Page) => page.getByRole("region", { name: "The client’s own page", exact: true });
const press = (page: Page, name: string | RegExp) => panel(page).getByRole("button", { name, exact: typeof name === "string" }).first().click();
const json = (route: Route, data: unknown, status = 200): Promise<void> => route.fulfill({ status, json: { data } });

async function look(page: Page, name: string, width: number): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await panel(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  await panel(page).screenshot({ path: `${OUT}/${name}-close-${String(width)}.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} at ${String(width)} is not wider than the screen`).toBeLessThanOrEqual(1);
  expect.soft(await unreadableText(page, ".client-page", `${name} at ${String(width)}`)).toEqual([]);
  const heights = await page.locator(".client-page :is(button, a, input, summary):visible").evaluateAll((all) => all
    .map((one) => ({ words: one.textContent?.trim() ?? "", button: one.tagName === "BUTTON", high: Math.round(one.getBoundingClientRect().height) })));
  expect.soft(heights.filter(({ high }) => high < 44), `${name} at ${String(width)}: what a finger presses is 44 px high`).toEqual([]);
  expect.soft(heights.filter(({ button, high }) => button && high > 60), `${name} at ${String(width)}: no button is stretched past 60 px`).toEqual([]);
}
/** From now on the list cannot be read. */
async function notReadAgain(page: Page): Promise<void> {
  await page.route(`**/events/${WEDDING.event}/participants`, (route) => (route.request().method() === "GET" ? route.abort("connectionreset") : route.fallback()));
}

interface Asked {
  /** What the page is told of who can open it. Never an answer while it is null, and a failure while it is "failed". */
  readonly clients: EventParticipants | "failed" | null;
  readonly role?: "staff" | "hallkeeper";
  readonly hash?: boolean;
  /** What a press is answered with. */
  readonly answer?: (route: Route) => Promise<void>;
}

async function opened(page: Page, width: number, { clients, role = "staff", hash = false, answer }: Asked): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await serveWedding(page, role);
  const told = clients === null || clients === "failed" ? clients : EventParticipantsSchema.parse(clients);
  await page.route(`**/events/${WEDDING.event}/participants**`, async (route) => {
    if (route.request().method() !== "GET") { await (answer ?? (() => new Promise<void>(() => undefined)))(route); return; }
    if (told === null) return;
    if (told === "failed") { await route.fulfill({ status: 500, json: { error: "Internal server error", code: "INTERNAL_ERROR" } }); return; }
    await json(route, told);
  });
  await page.goto(`/ops/events/${WEDDING.event}${hash ? "#client-page" : ""}`);
  await expect(panel(page)).toBeVisible(ARRIVES);
  if (clients !== null) await expect(panel(page).getByText("Reading who can open the client’s page…")).toHaveCount(0, ARRIVES);
}

interface State extends Asked { readonly name: string; readonly then?: (page: Page) => Promise<void> }
const form = (page: Page) => panel(page).getByRole("form");
const STATES: readonly State[] = [
  { name: "01-reading", clients: null },
  { name: "02-could-not-be-read", clients: "failed" },
  { name: "03-nobody-yet-and-the-client-is-known", clients: office({ candidates: [ANNA] }) },
  { name: "04-the-form-with-the-letter", clients: office({ candidates: [ANNA] }), then: async (page) => { await press(page, "Let Anna Sinclair in"); await expect(form(page)).toBeVisible(); } },
  { name: "05-the-form-from-the-proposal", clients: office({ candidates: [ANNA] }), hash: true, then: async (page) => { await expect(form(page)).toBeVisible(); } },
  { name: "06-two-are-known", clients: office({ candidates: [ANNA, PLANNER] }) },
  { name: "07-no-address-is-known", clients: office() },
  { name: "08-an-address-is-written-down", clients: office(), then: async (page) => {
    await press(page, "Let somebody in");
    await form(page).getByLabel("Their name", { exact: true }).fill("Anna Sinclair");
    await form(page).getByLabel("Their email address", { exact: true }).fill("anna@example");
    await page.keyboard.press("Tab");
    await expect(form(page).getByText("This is not a whole email address yet.")).toBeVisible();
  } },
  { name: "09-letting-in", clients: office({ candidates: [ANNA] }), hash: true, then: async (page) => { await press(page, "Let them in and send the letter"); await expect(form(page).getByRole("button", { name: "Letting them in…" })).toBeVisible(); } },
  { name: "10-letter-on-its-way", clients: only({ letter: letter("going") }) },
  { name: "11-letter-went-not-opened-yet", clients: only({}) },
  { name: "12-just-let-in", clients: office({ candidates: [ANNA] }), hash: true, answer: (route) => json(route, person(1, ANNA), 201), then: async (page) => { await press(page, "Let them in and send the letter"); await expect(panel(page).getByText("Anna Sinclair was let in.")).toBeVisible(); } },
  { name: "13-signed-in-for-it", clients: only({ takenUp: true, takenUpAt: "2026-10-06T08:55:00.000Z" }) },
  { name: "14-address-refused", clients: only({ letter: letter("not_sent", { why: "address_refused" }) }) },
  { name: "15-email-service-busy", clients: only({ letter: letter("not_sent", { why: "service_busy", canSendAgain: true }) }) },
  { name: "16-did-not-go", clients: only({ letter: letter("not_sent", { canSendAgain: true }) }) },
  { name: "17-nobody-can-tell", clients: only({ letter: letter("unknown", { canSendAgain: true }) }) },
  { name: "18-nobody-can-tell-any-more", clients: only({ letter: letter("unknown") }) },
  { name: "19-two-are-let-in", clients: office({ participants: [person(1, ANNA, { takenUp: true, takenUpAt: "2026-10-06T08:55:00.000Z" }), person(2, PLANNER)] }) },
  { name: "20-take-off-is-asked", clients: only({}), then: async (page) => { await press(page, "Take them off"); await expect(panel(page).getByText("Take Anna Sinclair off this event’s page?")).toBeVisible(); } },
  { name: "21-somebody-taken-off", clients: office({ participants: [person(2, PLANNER), person(1, ANNA, { removedAt: "2026-10-06T08:58:00.000Z", removedByName: "Morag Bell", letter: null })] }), then: async (page) => { await panel(page).locator("summary").click(); } },
  { name: "22-address-put-right", clients: only({ email: "ana@example.test", letter: letter("not_sent", { why: "address_refused" }) }), then: async (page) => { await press(page, "Put the address right"); await form(page).getByLabel("Their email address", { exact: true }).fill("anna@example.test"); } },
  { name: "23-may-read-but-not-change", role: "hallkeeper", clients: { mayChange: false, eventId: WEDDING.event, people: [{ id: id(1), name: "Anna Sinclair", takenUp: true }, { id: id(2), name: null, takenUp: false }] } },
  { name: "24-called-off", clients: office({ goingAhead: false, participants: [person(1, ANNA)], candidates: [PLANNER] }) },
  { name: "25-email-not-set-up", clients: office({ candidates: [ANNA], sending: { refusal: "EMAIL_NOT_SET_UP", answersTo: "events@venue.example.test", testVenue: false } }), hash: true, then: async (page) => { await expect(form(page)).toBeVisible(); } },
  { name: "26-test-venue", clients: office({ candidates: [ANNA], sending: { refusal: null, answersTo: "events@venue.example.test", testVenue: true } }), hash: true, then: async (page) => { await expect(form(page)).toBeVisible(); } },
  { name: "27-the-event-changed-meanwhile", clients: office({ candidates: [ANNA] }), hash: true,
    answer: (route) => route.fulfill({ status: 409, json: { error: "The event's name or day has changed since you opened this, so nobody was let in and no letter has gone.", code: "EVENT_CHANGED" } }),
    then: async (page) => { await press(page, "Let them in and send the letter"); await expect(form(page).getByRole("alert")).toContainText("name or day has changed"); } },
  { name: "28-no-answer-came", clients: office({ candidates: [ANNA] }), hash: true, answer: (route) => route.abort("connectionreset"),
    then: async (page) => { await press(page, "Let them in and send the letter"); await expect(form(page).getByRole("alert")).toContainText("No answer came", ARRIVES); } },
  { name: "33-a-long-address", clients: only({ email: LONG.email, name: null, letter: letter("not_sent", { why: "address_refused", canSendAgain: true }) }), then: async (page) => {
    await press(page, "Put the address right");
    await form(page).getByLabel("Their email address", { exact: true }).fill(`${LONG.email}.uk`);
    await expect(form(page).getByRole("region", { name: "The letter they get" })).toBeVisible();
  } },
  { name: "34-only-the-name", clients: only({ name: "Ana Sinclair" }), then: async (page) => {
    await press(page, "Put the address right");
    await form(page).getByLabel("Their name", { exact: true }).fill("Anna Sinclair");
    await expect(form(page).getByRole("button", { name: "Put the name right", exact: true })).toBeVisible();
  } },
  { name: "35-words-wait-for-two", clients: office({ participants: [person(1, ANNA), person(2, PLANNER)] }), then: async (page) => {
    await press(page, "Let somebody else in");
    await form(page).getByLabel("Their name", { exact: true }).fill("Callum Reid");
    await press(page, "Put the address right");
    await form(page).getByLabel("Their email address", { exact: true }).fill("anna.sinclair@example.test");
    await panel(page).getByRole("button", { name: "Put the address right", exact: true }).nth(1).click();
    await press(page, "Not now");
    await expect(panel(page).getByText("What you typed waits here.")).toHaveCount(2);
  } },
  { name: "36-refused-after-one-that-nobody-heard", clients: office({ candidates: [ANNA] }), hash: true, answer: (route) => route.abort("connectionreset"), then: async (page) => {
    await notReadAgain(page);
    await press(page, "Let them in and send the letter");
    await expect(form(page).getByRole("alert")).toContainText("nobody can tell yet", ARRIVES);
    await page.route(`**/events/${WEDDING.event}/participants`, (route) => (route.request().method() === "POST" ? route.fulfill({ status: 401, json: { error: "Unauthorized", code: "UNAUTHORIZED" } }) : route.fallback()));
    await press(page, "Let them in and send the letter");
    await expect(form(page).getByRole("alert")).toContainText("Nobody can tell yet whether the press before let them in.", ARRIVES);
  } },
  { name: "37-as-many-as-an-hour-takes", clients: office({ candidates: [ANNA] }), hash: true,
    answer: (route) => route.fulfill({ status: 429, json: { error: "60 people were let in to events here in the last hour, which is as many as can be at once. Try again in an hour. Nobody was let in now.", code: "TOO_MANY_LET_IN" } }),
    then: async (page) => { await press(page, "Let them in and send the letter"); await expect(form(page).getByRole("alert")).toContainText("60 people were let in", ARRIVES); } },
];

for (const width of [390, 1440]) {
  test.describe(`the client's own page at ${String(width)}`, () => {
    for (const { name, then, ...asked } of STATES) {
      test(name, async ({ page }) => {
        await opened(page, width, asked);
        await then?.(page);
        await look(page, name, width);
        await show(page, name.startsWith("04") ? "letin-form" : "letin-came", width, ".client-page", 1180);
      });
    }
    for (const [name, html] of Object.entries(LETTERS)) {
      test(`the letter, ${name}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.setContent(html);
        await page.screenshot({ path: `${OUT}/40-letter-${name}-${String(width)}.png`, fullPage: true });
        await show(page, "letin-letter", width, null, 820);
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "the letter is not wider than the screen").toBeLessThanOrEqual(1);
      });
    }
  });
}

test("the narrowest phone, a high-contrast theme, and the form by keyboard", async ({ page }) => {
  await opened(page, 320, { clients: office({ candidates: [ANNA] }), hash: true });
  await look(page, "30-narrowest", 320);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ forcedColors: "active" });
  await look(page, "31-high-contrast", 1440);
  await page.emulateMedia({ forcedColors: "none" });
  await form(page).getByLabel("Their email address", { exact: true }).focus();
  await page.keyboard.press("Tab");
  await look(page, "32-focus-on-the-press", 1440);
  expect(NOW).toBe("2026-10-06T09:00:00.000Z");
});
