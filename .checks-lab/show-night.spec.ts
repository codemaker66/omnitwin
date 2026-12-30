import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { at, ELAINE, FIONA, GRAND_HALL, JAMIE, NightHouse, ROOMS, SALOON, takenBy, uuid, type HouseBooking, type HousePerson } from "./support/night-house.js";
import { unreadableText } from "./support/readability.js";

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

// Pictures of T-1087, closing the night and looking it through, with the hall in memory. Not a test of the repository:
// copy it into packages/web/e2e beside close-the-night.spec.ts, run it with LAB_OUT set to a folder, and take it out again.
// Every person, booking and thing is made up; the rooms are the hall's own; the photographs are drawn and say so.
//
// Each picture is as long as the page: where the forest panel scrolls inside itself, the window is made that much taller.
const OUT = process.env.LAB_OUT ?? "test-results";
const [THURSDAY, FRIDAY, SATURDAY, SUNDAY] = ["2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15"] as const;
const SOON = { timeout: 15_000 };
const RECEPTION = ROOMS[2];

const DINNER: HouseBooking = { id: uuid(101), day: SATURDAY, room: GRAND_HALL, title: "Hammermen dinner", startsAt: at(SATURDAY, "18:00"), endsAt: at(SATURDAY, "23:45"), guests: 140 };
const DRINKS: HouseBooking = { id: uuid(102), day: SATURDAY, room: SALOON, title: "Drinks reception", startsAt: at(SATURDAY, "17:00"), endsAt: at(SATURDAY, "20:00"), guests: 80 };
const TASTING: HouseBooking = { id: uuid(103), day: SATURDAY, room: RECEPTION, title: "Whisky tasting", startsAt: at(SATURDAY, "19:00"), endsAt: at(SATURDAY, "22:00"), guests: 32 };
const CEILIDH: HouseBooking = { id: uuid(104), day: FRIDAY, room: GRAND_HALL, title: "Staff ceilidh", startsAt: at(FRIDAY, "19:00"), endsAt: at(FRIDAY, "23:30"), guests: 110 };
const CONCERT: HouseBooking = { id: uuid(105), day: THURSDAY, room: SALOON, title: "Chamber concert", startsAt: at(THURSDAY, "19:30"), endsAt: at(THURSDAY, "21:45"), guests: 60 };

/** The Saturday, with nothing said yet: three bookings, four lock-up checks, a band still in. */
function saturday(now: string): NightHouse {
  const house = new NightHouse(now);
  house.bookings.push(DRINKS, TASTING, DINNER);
  house.lockup.push({ id: uuid(301), label: "Side gate bolted" }, { id: uuid(302), label: "Kitchen gas off" }, { id: uuid(303), label: "Windows shut, first floor" }, { id: uuid(304), label: "Alarm set" });
  return house;
}
const band = (house: NightHouse): void => { house.supplierIn(uuid(401), "Braes Ceilidh Band", DINNER, at(SATURDAY, "17:30")); };
/** Everything that the board can know is known. */
function allDone(house: NightHouse): void {
  house.sees(JAMIE, at(SATURDAY, "20:10"), DRINKS, "done");
  house.sees(JAMIE, at(SATURDAY, "20:45"), DRINKS, "cleaned");
  house.sees(JAMIE, at(SATURDAY, "22:15"), TASTING, "done");
  house.sees(JAMIE, at(SATURDAY, "22:50"), TASTING, "cleaned");
  house.sees(ELAINE, at(SUNDAY, "00:12"), DINNER, "done");
  house.sees(ELAINE, at(SUNDAY, "00:30"), DINNER, "cleaned");
}
/** Three nights that the floor has closed, for the morning. */
function threeNights(now: string): NightHouse {
  const house = saturday(now);
  house.bookings.push(CEILIDH, CONCERT);
  // Its ticks are kept where the page puts them, so a night closed before the page opened has no list to tick.
  house.lockup.length = 0;
  allDone(house);
  house.writes(JAMIE, at(THURSDAY, "21:50"), THURSDAY, { id: uuid(221), kind: "used", words: "extra music stands", quantity: 4, booking: CONCERT });
  house.closes(JAMIE, at(THURSDAY, "22:15"), THURSDAY);
  house.writes(ELAINE, at(FRIDAY, "23:40"), FRIDAY, { id: uuid(211), kind: "damage", words: "a wine glass in the bar, swept up", booking: CEILIDH });
  house.writes(ELAINE, at(FRIDAY, "23:52"), FRIDAY, { id: uuid(212), kind: "building", words: "The light on the back stair flickers. Someone should look at it before Tuesday." });
  house.saysLastGuestLeft(ELAINE, FRIDAY, at(FRIDAY, "23:55"));
  house.closes(ELAINE, at(SATURDAY, "00:20"), FRIDAY);
  house.writes(JAMIE, at(SATURDAY, "22:30"), SATURDAY, { id: uuid(201), kind: "used", words: "bottles of house red", quantity: 3, booking: DINNER });
  house.writes(JAMIE, at(SATURDAY, "23:10"), SATURDAY, { id: uuid(202), kind: "used", words: "an hour more of the bar", booking: DINNER });
  house.writes(ELAINE, at(SUNDAY, "00:21"), SATURDAY, { id: uuid(203), kind: "damage", words: "a gilt chair, back leg split", booking: DINNER, photographs: 2 });
  house.writes(ELAINE, at(SUNDAY, "00:24"), SATURDAY, { id: uuid(204), kind: "building", words: "The rear door sticks and needs a shoulder to lock." });
  house.saysLastGuestLeft(ELAINE, SATURDAY, at(SUNDAY, "00:05"));
  house.closes(ELAINE, at(SUNDAY, "00:42"), SATURDAY);
  return house;
}

async function opens(context: BrowserContext, page: Page, house: NightHouse, person: HousePerson, path: string): Promise<void> {
  await house.serve(context);
  await context.addInitScript(() => { Object.defineProperty(Notification, "permission", { get: () => "default", configurable: true }); });
  await context.routeWebSocket("ws://localhost:3001/ws/diary", (ws) => { ws.onMessage((raw) => { if (String(raw).includes('"auth"')) ws.send(JSON.stringify({ type: "hello", venueId: uuid(1), presence: [] })); }); });
  await takenBy(context, person, test.info().project.use.baseURL);
  await page.clock.setFixedTime(new Date(house.now));
  await page.goto(path);
}
async function clockSays(page: Page, house: NightHouse, moment: string): Promise<void> {
  house.now = moment;
  await page.clock.setFixedTime(new Date(moment));
}
async function connectionBack(context: BrowserContext, house: NightHouse): Promise<void> {
  house.cut = false;
  await context.setOffline(true);
  await context.setOffline(false);
}
const settles = (page: Page): Promise<void> => page.waitForTimeout(700);
const lineOf = (page: Page, day: string): Locator => page.locator(`.night-line-item[data-night="${day}"] .night-line`);
/** The night's own panel, opened from its line. */
async function panelOf(page: Page, day: string): Promise<Locator> {
  await lineOf(page, day).click(SOON);
  const night = page.locator(".night-panel");
  await expect(night.getByRole("list", { name: /the night/iu }).first()).toBeVisible(SOON);
  return night;
}

/** Drawn and named as drawn: a chair with a split leg, or the leg by itself. */
async function drawn(page: Page, which: "chair" | "leg"): Promise<{ readonly name: string; readonly mimeType: string; readonly buffer: Buffer }> {
  const address = await page.evaluate((part) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1600;
    canvas.height = 1200;
    const ink = canvas.getContext("2d");
    if (ink === null) throw new Error("This browser draws nothing.");
    ink.fillStyle = "#5b5146"; ink.fillRect(0, 0, 1600, 1200);
    ink.fillStyle = "#3a332b"; ink.fillRect(0, 850, 1600, 350);
    ink.strokeStyle = "#d8b978"; ink.lineWidth = part === "chair" ? 34 : 96; ink.lineCap = "round";
    ink.beginPath();
    if (part === "chair") {
      ink.rect(620, 330, 360, 380); ink.moveTo(640, 780); ink.lineTo(640, 1050); ink.moveTo(960, 780); ink.lineTo(960, 900); ink.lineTo(1030, 1040);
    } else { ink.moveTo(720, 160); ink.lineTo(760, 560); ink.moveTo(860, 620); ink.lineTo(1010, 1040); }
    ink.stroke();
    if (part === "chair") { ink.fillStyle = "#7a2f35"; ink.fillRect(600, 720, 400, 58); }
    ink.fillStyle = "#f3ead8"; ink.font = "52px sans-serif"; ink.fillText("Drawn, not a photograph", 60, 120);
    return canvas.toDataURL("image/jpeg", 0.9);
  }, which);
  return { name: `${which}.jpg`, mimeType: "image/jpeg", buffer: Buffer.from(address.slice(address.indexOf(",") + 1), "base64") };
}

/** One picture, as long as the page and what scrolls in it, with what cannot be read or pressed told. */
async function look(page: Page, name: string, width: number, root: string): Promise<void> {
  const height = width < 500 ? 844 : 900;
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(500);
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, `${name} at ${String(width)} is not wider than the screen`).toBeLessThanOrEqual(0);
  // First as it meets the eye, at the size of the screen.
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}-screen.png` });
  const hidden = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll<HTMLElement>("main *, [role=main] *, body *")]
    .filter((one) => /auto|scroll/u.test(getComputedStyle(one).overflowY) && one.clientHeight > 200).map((one) => one.scrollHeight - one.clientHeight)));
  if (hidden > 0) await page.setViewportSize({ width, height: height + Math.ceil(hidden) + 8 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png`, fullPage: true });
  if (hidden > 0) await page.setViewportSize({ width, height });
  const off = await page.locator('button[aria-disabled="true"], button:disabled').allInnerTexts();
  const unreadable = await unreadableText(page, root, `${name} at ${String(width)}`);
  expect.soft(unreadable.filter((line) => !off.some((words) => words.trim() !== "" && line.includes(`"${words.trim()}"`)))).toEqual([]);
  if (width < 500) {
    const small = await page.locator(root).first().evaluate((element) => [...element.querySelectorAll<HTMLElement>("button, a[href], select, textarea, input:not([type=checkbox]):not([type=file]), label:has(input), input[type=file] + label")]
      .filter((one) => one.checkVisibility()).map((one) => ({ box: one.getBoundingClientRect(), words: (one.getAttribute("aria-label") ?? one.textContent ?? "").trim() }))
      .filter(({ box }) => box.height < 43.5 || box.width < 43.5).map(({ box, words }) => `${words} ${String(Math.round(box.width))}x${String(Math.round(box.height))}`));
    if (small.length > 0) console.log(`SMALL ${name}: ${small.join(", ")}`);
  }
  const said = (await page.locator("[role=alert]:visible, [role=status]:visible").allInnerTexts()).map((one) => one.trim()).filter(Boolean);
  if (said.length > 0) console.log(`WORDS ${name} ${String(width)}: ${said.join(" | ")}`);
}

for (const width of [390, 1440]) {
  test.describe(`at ${String(width)}`, () => {
    test.use({ viewport: { width, height: width < 500 ? 844 : 900 } });
    test.setTimeout(120_000);

    test("a: the line, quiet in the afternoon, due, and closed", async ({ page, context }) => {
      const house = saturday(at(SATURDAY, "15:10"));
      await opens(context, page, house, ELAINE, "/hallkeeper/today");
      await expect(lineOf(page, SATURDAY)).toContainText("0 of 3 rooms done", SOON);
      await look(page, "a1-the-line-quiet", width, ".night-lines");
      allDone(house);
      await clockSays(page, house, at(SUNDAY, "00:31"));
      await page.reload();
      await expect(lineOf(page, SATURDAY)).toContainText("Next", SOON);
      await look(page, "a2-the-line-due", width, ".night-lines");
await show(page, "night-line", width, ".night-lines", 900, "center");
      house.closes(JAMIE, at(SUNDAY, "00:40"), SATURDAY);
      await clockSays(page, house, at(SUNDAY, "00:44"));
      await page.reload();
      await expect(lineOf(page, SATURDAY)).toContainText("Closed at 00:40 by Jamie Orr", SOON);
      await look(page, "a3-the-line-closed", width, ".night-lines");
    });

    test("b: at ten to midnight, with much missing, and a chair with two photographs", async ({ page, context }) => {
      const house = saturday(at(SATURDAY, "23:50"));
      band(house);
      house.sees(JAMIE, at(SATURDAY, "20:10"), DRINKS, "done");
      house.sees(JAMIE, at(SATURDAY, "20:45"), DRINKS, "cleaned");
      house.sees(JAMIE, at(SATURDAY, "22:15"), TASTING, "done");
      await opens(context, page, house, ELAINE, "/hallkeeper/today");
      const night = await panelOf(page, SATURDAY);
      await expect(night).toContainText("not said yet:", SOON);
      await look(page, "b1-much-missing", width, ".night-panel");
      await night.getByRole("button", { name: "Something damaged" }).click();
      await night.getByLabel("What was damaged").fill("a gilt chair, back leg split");
      await night.getByLabel("Take a photograph").setInputFiles(await drawn(page, "chair"));
      await expect(night.getByRole("img", { name: "Photograph 1" })).toBeVisible(SOON);
      await night.getByLabel("Take another").setInputFiles(await drawn(page, "leg"));
      await expect(night.getByRole("img", { name: "Photograph 2" })).toBeVisible(SOON);
      await night.getByRole("img", { name: "Photograph 2" }).scrollIntoViewIfNeeded();
      await look(page, "b2-a-chair-and-two-photographs", width, ".night-panel");
await show(page, "night-chair", width, '[aria-label="What was damaged"], .night-panel textarea', 1240, "center");
    });

    test("c: no connection, and three things waiting", async ({ page, context }) => {
      const house = saturday(at(SUNDAY, "00:31"));
      allDone(house);
      await opens(context, page, house, ELAINE, "/hallkeeper/today");
      const night = await panelOf(page, SATURDAY);
      house.cut = true;
      await night.getByRole("button", { name: "Save", exact: true }).click();
      await settles(page);
      await night.getByRole("button", { name: "Something used" }).click();
      await night.getByLabel("What was used").fill("bottles of house red");
      await night.getByLabel("How many").fill("3");
      await night.getByRole("button", { name: "Add", exact: true }).click();
      await settles(page);
      await night.getByRole("button", { name: "About the building" }).click();
      await night.getByLabel("What the office should know").fill("The rear door sticks and needs a shoulder to lock.");
      await night.getByRole("button", { name: "Add", exact: true }).click();
      await expect(lineOf(page, SATURDAY)).toContainText("3 things wait on this device to be sent", SOON);
      await look(page, "c1-no-connection-three-waiting", width, ".night-panel");
    });

    test("d: nothing missing, then closed", async ({ page, context }) => {
      const house = saturday(at(SUNDAY, "00:38"));
      allDone(house);
      house.saysLastGuestLeft(ELAINE, SATURDAY, at(SUNDAY, "00:05"));
      house.writes(ELAINE, at(SUNDAY, "00:21"), SATURDAY, { id: uuid(203), kind: "damage", words: "a gilt chair, back leg split", booking: DINNER, photographs: 1 });
      await opens(context, page, house, ELAINE, "/hallkeeper/today");
      const night = await panelOf(page, SATURDAY);
      const [first, ...others] = house.lockup;
      if (first !== undefined) await night.getByText(first.label, { exact: true }).click();
      await expect(night.getByRole("checkbox", { name: first?.label ?? "" })).toBeChecked(SOON);
      await look(page, "d0-one-check-ticked", width, ".night-panel");
      for (const check of others) await night.getByText(check.label, { exact: true }).click();
      await expect(night).toContainText("The lock-up is ticked, 4 of 4.", SOON);
      await look(page, "d1-nothing-missing", width, ".night-panel");
      await clockSays(page, house, at(SUNDAY, "00:42"));
      await settles(page);
      await night.getByRole("button", { name: "Close the night", exact: true }).click();
      await expect(night.locator(".night-stamp")).toHaveText("Closed at 00:42 by Ross Hay.", SOON);
      await look(page, "d2-closed", width, ".night-panel");
    });

    test("e: a colleague's work waits on this device", async ({ page, context }) => {
      const house = saturday(at(SUNDAY, "00:31"));
      allDone(house);
      await opens(context, page, house, JAMIE, "/hallkeeper/today");
      let night = await panelOf(page, SATURDAY);
      house.cut = true;
      await night.getByRole("button", { name: "Something damaged" }).click();
      await night.getByLabel("What was damaged").fill("a brass lamp on the landing, dented");
      await night.getByRole("button", { name: "Add", exact: true }).click();
      await settles(page);
      await night.getByRole("button", { name: "Close the night", exact: true }).click();
      await expect(night.locator(".night-stamp")).toContainText("waiting to send", SOON);
      // Elaine takes the tablet, with the connection back.
      house.cut = false;
      await takenBy(context, ELAINE, test.info().project.use.baseURL);
      await clockSays(page, house, at(SUNDAY, "00:50"));
      await page.goto("/hallkeeper/today");
      await expect(lineOf(page, SATURDAY)).toContainText("Jamie", SOON);
      night = await panelOf(page, SATURDAY);
      await expect(night).toContainText("when Jamie Orr signs in here", SOON);
      await look(page, "e1-a-colleagues-work-waits", width, ".night-panel");
    });

    test("f: the venue did not take one, and both are read", async ({ page, context }) => {
      const house = saturday(at(SUNDAY, "00:31"));
      allDone(house);
      await opens(context, page, house, ELAINE, "/hallkeeper/today");
      const night = await panelOf(page, SATURDAY);
      house.cut = true;
      await night.getByLabel("When the last guest left", { exact: true }).fill("00:05");
      await night.getByRole("button", { name: "Save", exact: true }).click();
      await expect(lineOf(page, SATURDAY)).toContainText("1 thing waits on this device", SOON);
      house.saysLastGuestLeft(JAMIE, SATURDAY, at(SUNDAY, "00:20"));
      await connectionBack(context, house);
      await expect(lineOf(page, SATURDAY)).toContainText("the venue did not take 1 thing you pressed", SOON);
      await look(page, "f1-refused", width, ".night-panel");
      await night.getByRole("button", { name: /^Read both/u }).click(SOON);
      await settles(page);
      await look(page, "f2-both-versions", width, ".night-panel");
    });

    test("g: a board opened without the venue's hours", async ({ page, context }) => {
      const house = saturday(at(SUNDAY, "00:31"));
      house.dayBoundaryHour = null;
      await opens(context, page, house, ELAINE, "/hallkeeper/today");
      await expect(page.locator(".night-line-unplaced")).toBeVisible({ timeout: 40_000 });
      await look(page, "g1-which-night-is-not-known", width, ".night-lines");
    });

    test("h: the office's morning, amounts half given, and all looked through", async ({ page, context }) => {
      const house = threeNights(at(SUNDAY, "09:20"));
      await opens(context, page, house, FIONA, "/hallkeeper/today");
      await expect(page.locator(".night-line-office").first()).toBeVisible(SOON);
      await look(page, "h0-the-boards-line-for-the-office", width, ".night-lines");
      await page.goto("/dashboard?view=nights");
      const desk = page.locator(".nights-desk");
      await expect(desk).toContainText("3 nights are still to look through.", SOON);
      await expect(desk).toContainText("The light on the back stair flickers.", SOON);
      await look(page, "h1-the-morning-with-three-nights", width, ".nights-desk");
if (width > 1180) await show(page, "night-morning", width, null, 1240);
      if (width < 1180) await page.locator(`button[data-night="${SATURDAY}"]`).click();
      const night = page.getByRole("region", { name: "Saturday 14 November" });
      const about = (sentence: RegExp): Locator => night.getByRole("group", { name: sentence });
      await expect(night).toContainText("Closed at 00:42 by Ross Hay.", SOON);
      if (width < 500) await show(page, "night-morning", width, ".nights-panel", 1240, "start", 1240);
      await about(/^Used: 3/u).getByLabel("Charge in pounds").fill("66");
      await about(/^Damaged: a gilt chair/u).getByLabel("Charge in pounds").fill("42,50");
      const press = night.getByRole("button", { name: "Looked through", exact: true });
      await look(page, "h2-amounts-half-given", width, ".nights-panel");
      await press.click();
      await look(page, "h3-pressed-too-soon", width, ".nights-panel");
      await about(/^Used: an hour more/u).getByLabel("Charge in pounds").fill("120");
      await about(/^Damaged: a gilt chair/u).getByLabel("Charge in pounds").fill("42.50");
      await expect(night).toContainText("£228.50 in all.");
      await press.click();
      await expect(night).toContainText("Looked through. £228.50 is kept here for the invoice.", SOON);
      await look(page, "h4-looked-through", width, ".nights-panel");
      await settles(page);
      for (const [title, things] of [["Friday 13 November", 1], ["Thursday 12 November", 1]] as const) {
        await page.getByRole("button", { name: `Open ${title}` }).click();
        const next = page.getByRole("region", { name: title });
        for (let index = 0; index < things; index += 1) await next.getByLabel("Nothing to charge").nth(index).check(SOON);
        if (title.startsWith("Friday")) await look(page, "h4b-nothing-to-charge-ticked", width, ".nights-panel");
        await next.getByRole("button", { name: "Looked through", exact: true }).click();
        await expect(next).toContainText("Looked through.", SOON);
        await settles(page);
      }
      await expect(page.getByRole("region", { name: "Thursday 12 November" })).toContainText("Every night that was closed has been looked through.");
      await look(page, "h5-the-last-one-looked-through", width, ".nights-panel");
      await page.keyboard.press("Escape");
      await expect(desk).toContainText("Every night that was closed has been looked through.", SOON);
      await look(page, "h6-every-night-looked-through", width, ".nights-desk");
    });
  });
}
