import { expect, test, type BrowserContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import { at, ELAINE, FIONA, GRAND_HALL, JAMIE, NightHouse, SALOON, takenBy, uuid, type HouseBooking, type HousePerson } from "./support/night-house.js";
import { unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: closing the night (T-1087), with the hall in memory.
//
// Elaine closes a Saturday at twenty to one, on the way out, with a chair
// broken and a photograph of it. She opens the night in the stair, where not
// even the page's own files can be reached, and the connection goes again half
// way through. What she writes is kept in the browser's own store, through a
// page opened again without a connection, and goes once it is back: the
// photograph, the chair and the close, in that order and each once, one of
// them after an answer was lost.
//
// Fiona, of the office, looks the night through in the morning. While she
// does, something that Jamie wrote comes in: nothing is saved over it, and
// what she has typed stays.
//
// What the venue does with what it is sent is proved by its own suites; here
// it is what the pages send, what they keep and what they say.
// ---------------------------------------------------------------------------

const THURSDAY = "2026-11-12";
const SATURDAY = "2026-11-14";
const SUNDAY = "2026-11-15";
const ARRIVES = { timeout: 15_000 };
const SIZES = [["a phone", 390, 844], ["a desk", 1440, 900]] as const;

const DINNER: HouseBooking = {
  id: uuid(101), day: SATURDAY, room: GRAND_HALL, title: "Hammermen dinner", startsAt: at(SATURDAY, "18:00"), endsAt: at(SUNDAY, "00:00"), guests: 140,
};
const DRINKS: HouseBooking = {
  id: uuid(102), day: SATURDAY, room: SALOON, title: "Drinks reception", startsAt: at(SATURDAY, "17:00"), endsAt: at(SATURDAY, "20:00"), guests: 80,
};
const [WINE, CHAIR, DOOR, PROSECCO] = [uuid(201), uuid(202), uuid(203), uuid(204)];

/** The Saturday as the board knows it by itself: the Saloon turned round, the Grand Hall still in use. */
function saturday(now: string): NightHouse {
  const house = new NightHouse(now);
  house.bookings.push(DINNER, DRINKS);
  house.lockup.push({ id: uuid(301), label: "Side gate bolted" }, { id: uuid(302), label: "Alarm set" });
  house.sees(JAMIE, at(SATURDAY, "20:10"), DRINKS, "done");
  house.sees(JAMIE, at(SATURDAY, "20:45"), DRINKS, "cleaned");
  return house;
}

async function opens(context: BrowserContext, page: Page, house: NightHouse, person: HousePerson, testInfo: TestInfo): Promise<void> {
  await house.serve(context);
  await takenBy(context, person, testInfo.project.use.baseURL);
  await page.clock.setFixedTime(new Date(house.now));
}

/** The hall's clock and the device's go on to a time. */
async function clockSays(page: Page, house: NightHouse, moment: string): Promise<void> {
  house.now = moment;
  await page.clock.setFixedTime(new Date(moment));
}

/** The browser goes offline and comes back: the page hears "online". */
async function connectionBack(context: BrowserContext, house: NightHouse): Promise<void> {
  house.cut = false;
  await context.setOffline(true);
  await context.setOffline(false);
}

/**
 * Listens for the file of what a night's line opens, from before the board is
 * opened. What it returns settles once the board has fetched that file with
 * all it is made of, and is what a press on the line needs.
 */
function whatTheLineOpens(page: Page): () => Promise<void> {
  const files: string[] = [];
  page.on("response", (response) => {
    if (/\/NightClose(?:\.tsx|-[\w-]+\.js)$/u.test(new URL(response.url()).pathname)) files.push(response.url());
  });
  return async () => {
    await expect.poll(() => files.length, ARRIVES).toBeGreaterThan(0);
    // The board has asked for it already: this waits for the same file and for those it needs.
    await page.evaluate(async (file) => { await import(/* @vite-ignore */ file); }, files[0] ?? "");
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][crossorigin]')].every((link) => link.sheet !== null)), ARRIVES).toBe(true);
  };
}

/** A button that comes where another was pressed takes no press for half a second, so that a double tap is one. */
const handSettles = (page: Page): Promise<void> => page.waitForTimeout(700);

/**
 * A picture as a phone takes it: 3000 by 2000 as its sensor lies, with the
 * note in the file that says it is to be shown a quarter turned.
 */
async function fromAPhone(page: Page): Promise<Buffer> {
  const address = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 3000;
    canvas.height = 2000;
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("This browser draws nothing.");
    context.fillStyle = "#5b5146";
    context.fillRect(0, 0, 3000, 2000);
    context.fillStyle = "#d8b978";
    context.fillRect(900, 500, 1200, 160);
    return canvas.toDataURL("image/jpeg", 0.9);
  });
  const jpeg = Buffer.from(address.slice(address.indexOf(",") + 1), "base64");
  // One Exif entry, "Orientation" (0x0112): 6, a quarter turn to the right.
  const turned = Buffer.from(["ffe10022", "457869660000", "4d4d002a00000008", "0001", "011200030000000100060000", "00000000"].join(""), "hex");
  return Buffer.concat([jpeg.subarray(0, 2), turned, jpeg.subarray(2)]);
}

/** Every control in `root` that a thumb would miss: under 44 pixels either way. A tick or a file is pressed by its label. */
async function hardToPress(root: Locator): Promise<readonly string[]> {
  return root.evaluate((element) => [...element.querySelectorAll<HTMLElement>("button, a[href], select, textarea, input:not([type=checkbox]):not([type=file]), label:has(input), input[type=file] + label")]
    .filter((control) => control.checkVisibility())
    .map((control) => ({ box: control.getBoundingClientRect(), name: control.getAttribute("aria-label") ?? control.textContent?.trim() ?? "" }))
    .filter(({ box }) => box.height < 43.5 || box.width < 43.5)
    .map(({ box, name }) => `${name} ${String(Math.round(box.width))}x${String(Math.round(box.height))}`));
}

/** The words under `scope` that cannot be read. A button that is switched off is left out: there is nothing to press. */
async function hardToRead(page: Page, scope: string, name: string): Promise<readonly string[]> {
  const off = await page.locator(scope).locator('button:disabled, button[aria-disabled="true"]').allInnerTexts();
  const isOff = (line: string): boolean => line.startsWith(`${name}: button.`) && off.some((words) => words.trim() !== "" && line.includes(`"${words.trim()}"`));
  return (await unreadableText(page, scope, name)).filter((line) => !isOff(line));
}

/** What is on screen can be read, stays within the page, and is kept as a picture. */
async function looks(page: Page, testInfo: TestInfo, name: string, size: string, scope: string): Promise<void> {
  expect(await hardToRead(page, scope, name)).toEqual([]);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide, `${name}: the page does not scroll sideways`).toBeLessThanOrEqual(0);
  await page.screenshot({ path: testInfo.outputPath(`${name}, ${size}.png`) });
}

for (const [size, width, height] of SIZES) {
  test.describe(`Closing the night, on ${size}`, () => {
    test.use({ viewport: { width, height } });

    test("a night is closed with a broken chair and its photograph, through a connection that goes and comes back", async ({ page, context }, testInfo) => {
      const house = saturday(at(SUNDAY, "00:20"));
      house.supplierIn(uuid(401), "Braes Ceilidh Band", DINNER, at(SATURDAY, "17:30"));
      await opens(context, page, house, ELAINE, testInfo);
      const fetched = whatTheLineOpens(page);
      await page.goto("/hallkeeper/today");
      const line = page.locator(`.night-line-item[data-night="${SATURDAY}"] .night-line`);
      await expect(line).toHaveText("Close the night 1 of 2 rooms done · lock-up 0 of 2 Next", ARRIVES);
      // In the stair neither the venue nor the page's own files can be reached. The board has fetched what the line opens.
      await fetched();
      house.cut = true;
      await context.setOffline(true);
      await line.click();
      const night = page.locator(".night-panel");
      await expect(night.getByRole("heading", { name: "Close the night" })).toBeVisible();
      const account = night.getByRole("list", { name: "The night so far" });
      await expect(account).toContainText("Nobody has pressed “Done” for the Grand Hall.", ARRIVES);
      await connectionBack(context, house);
      await expect(night).toContainText("not said yet: the Grand Hall is not done, when the last guest left, whether Braes Ceilidh Band has left, and 2 lock-up checks are not ticked. You can close without them.");
      if (width < 768) expect(await hardToPress(night)).toEqual([]);
      await looks(page, testInfo, "much is missing", size, ".night-panel");

      // Each sentence that lacks something has the press that completes it.
      await night.getByRole("button", { name: "Grand Hall: done" }).click();
      await expect(night.getByRole("button", { name: "Grand Hall: cleaned" })).toBeVisible();
      await handSettles(page);
      await night.getByRole("button", { name: "Grand Hall: cleaned" }).click();
      await expect(account).toContainText("The Saloon and the Grand Hall are done and cleaned.");
      await night.getByRole("button", { name: "Braes Ceilidh Band: gone" }).click();
      await expect(account).not.toContainText("still marked in");
      await night.getByText("Side gate bolted", { exact: true }).click();
      await expect(account).toContainText("1 of 2 lock-up checks is ticked.");
      await night.getByText("Alarm set", { exact: true }).click();
      await expect(account).toContainText("The lock-up is ticked, 2 of 2.");
      // The time offered is a suggestion until somebody saves one.
      const left = night.getByLabel("When the last guest left", { exact: true });
      await expect(left).toHaveValue("00:20");
      expect(house.night(SATURDAY).lastGuest).toBeNull();
      await left.fill("00:05");
      await night.getByRole("button", { name: "Save", exact: true }).click();
      await expect(account).toContainText("The last guest left at 00:05.");

      // The chair, with a photograph as a phone takes it. Half way through, the connection goes.
      await night.getByRole("button", { name: "Something damaged" }).click();
      await expect(night.getByLabel("What was damaged")).toBeFocused();
      await night.getByLabel("What was damaged").fill("a gilt chair, back leg split");
      await expect(night.getByLabel("Which booking").locator("option:checked")).toHaveText("Hammermen dinner, Grand Hall");
      house.cut = true;
      await night.getByLabel("Take a photograph").setInputFiles({ name: "IMG_2041.jpg", mimeType: "image/jpeg", buffer: await fromAPhone(page) });
      const photograph = night.getByRole("img", { name: "Photograph 1" });
      await expect(photograph).toBeVisible();
      // The right way up, and small enough to send.
      await expect.poll(() => photograph.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([1365, 2048]);
      if (width < 768) expect(await hardToPress(night)).toEqual([]);
      await photograph.scrollIntoViewIfNeeded();
      await looks(page, testInfo, "a chair and its photograph", size, ".night-panel");
      await night.getByRole("button", { name: "Add", exact: true }).click();
      await expect(account).toContainText("Damaged: a gilt chair, back leg split, in the Grand Hall, Hammermen dinner, 1 photograph, waiting to send.");
      await expect(night).toContainText("The venue cannot be reached from here just now. What you pressed waits here and is sent as soon as it can be.");
      await expect(night.getByRole("button", { name: "Something damaged" })).toBeFocused();
      await expect(line).toContainText("1 thing waits on this device to be sent");

      await clockSays(page, house, at(SUNDAY, "00:42"));
      await expect(night).toContainText("The office reads this in the morning.");
      await handSettles(page);
      await night.getByRole("button", { name: "Close the night", exact: true }).click();
      await expect(night.locator(".night-stamp")).toHaveText("Closed at 00:42, waiting to send.");
      await expect(night.locator(".night-stamp")).toBeFocused();
      await expect(night.getByRole("heading", { name: "Closed here, not sent yet" })).toBeVisible();
      await expect(line).toHaveText("The night closed at 00:42, waiting to send");
      await looks(page, testInfo, "closed, and waiting to be sent", size, ".night-panel");
      expect(house.night(SATURDAY)).toMatchObject({ standing: "open", items: [] });

      // The page is opened again with nothing to be reached: it is still Saturday's night, and what she pressed is there.
      await page.reload();
      await expect(line).toHaveText("The night closed at 00:42, waiting to send", ARRIVES);
      await line.click();
      await expect(night).toContainText("This night could not be read. What you press here is kept, and goes with the night all the same.", ARRIVES);
      await expect(night).toContainText("Damaged: a gilt chair, back leg split, 1 photograph, waiting to send.");
      await looks(page, testInfo, "opened again without a connection", size, ".night-panel");
      expect(house.sent.map(({ what }) => what)).toEqual(["fact", "fact", "supplier", "tick", "tick", "last guest"]);

      // It comes back for a moment: the chair gets there, and the answer does not.
      house.losesAnswerTo = "thing";
      await connectionBack(context, house);
      await expect.poll(() => house.losesAnswerTo, ARRIVES).toBeNull();
      await expect(night.getByText("Sending what you pressed…")).toBeHidden();
      await expect(night.locator(".night-stamp")).toHaveText("Closed at 00:42, waiting to send.");
      // And for good.
      await connectionBack(context, house);
      await expect(night.locator(".night-stamp")).toHaveText("Closed at 00:42 by Elaine Kerr.", ARRIVES);
      await expect(night.getByRole("heading", { name: "The night is closed" })).toBeVisible();
      await expect(account).toContainText("Damaged: a gilt chair, back leg split, in the Grand Hall, Hammermen dinner, 1 photograph.");
      await expect(night).not.toContainText("waiting to send");
      await expect(line).toHaveText("The night Closed at 00:42 by Elaine Kerr");
      await looks(page, testInfo, "closed", size, ".night-panel");

      // In order, each once but for the one nobody could tell of, which went again as it was; and all of it hers.
      const after = house.sent.slice(6);
      expect(after.map(({ what }) => what)).toEqual(["photograph", "thing", "thing", "close"]);
      expect(after[2]).toEqual(after[1]);
      expect(house.sent.every(({ by }) => by === ELAINE.name)).toBe(true);
      expect(house.refused).toEqual([]);
      expect(house.photographs).toMatchObject([{ type: "image/jpeg", stored: true }]);
      const kept = house.night(SATURDAY);
      expect(kept).toMatchObject({
        standing: "closed", lastGuest: { leftAt: at(SUNDAY, "00:05"), saidByName: ELAINE.name }, close: { closedAt: at(SUNDAY, "00:42"), closedByName: ELAINE.name },
        suppliersStillIn: 0, lockup: { ticked: 2, of: 2 },
      });
      expect(kept.items).toMatchObject([{ kind: "damage", words: "a gilt chair, back leg split", bookingId: DINNER.id, writtenAt: at(SUNDAY, "00:20"), revision: 1, afterClose: false }]);
    });

    test("the office looks the night through in the morning, and what a colleague wrote meanwhile is not passed over", async ({ page, context }, testInfo) => {
      const house = saturday(at(SUNDAY, "09:20"));
      house.sees(ELAINE, at(SUNDAY, "00:20"), DINNER, "done");
      house.sees(ELAINE, at(SUNDAY, "00:35"), DINNER, "cleaned");
      house.writes(JAMIE, at(SATURDAY, "22:30"), SATURDAY, { id: WINE, kind: "used", words: "bottles of house red", quantity: 3, booking: DINNER });
      house.writes(ELAINE, at(SUNDAY, "00:21"), SATURDAY, { id: CHAIR, kind: "damage", words: "a gilt chair, back leg split", booking: DINNER, photographs: 1 });
      house.writes(ELAINE, at(SUNDAY, "00:24"), SATURDAY, { id: DOOR, kind: "building", words: "The rear door sticks and needs a shoulder to lock." });
      house.saysLastGuestLeft(ELAINE, SATURDAY, at(SUNDAY, "00:05"));
      house.closes(ELAINE, at(SUNDAY, "00:42"), SATURDAY);
      house.closes(JAMIE, at(THURSDAY, "22:15"), THURSDAY);
      await opens(context, page, house, FIONA, testInfo);
      await page.goto("/dashboard?view=nights");
      const desk = page.locator(".nights-desk");
      await expect(desk).toContainText("2 nights are still to look through.", ARRIVES);
      await expect(desk).toContainText("The rear door sticks and needs a shoulder to lock.");
      await looks(page, testInfo, "the nights in the morning", size, ".nights-desk");
      const row = page.locator(`button[data-night="${SATURDAY}"]`);
      await expect(row).toHaveAccessibleName("Saturday 14 November. Closed at 00:42 by Elaine Kerr. 1 used, 1 damaged, 1 about the building. To look through.");
      // How a night stands is read with its date: beside it at a desk, and under the whole on a phone.
      const top = async (part: string): Promise<number> => (await row.locator(part).boundingBox())?.y ?? Number.NaN;
      const [stands, words] = [await top(".nights-row-standing"), await top(".nights-row-words")];
      if (width < 768) expect(stands).toBeGreaterThan(words);
      else expect(stands).toBeLessThan(words);
      // Beside the list the newest night is open already; on a phone it is opened from it.
      if (width < 1180) await row.click();
      const night = page.getByRole("region", { name: "Saturday 14 November" });
      const about = (sentence: RegExp): Locator => night.getByRole("group", { name: sentence });
      const [wine, chair, prosecco] = [about(/^Used: 3 × bottles of house red/u), about(/^Damaged: a gilt chair, back leg split/u), about(/^Used: 1 × bottle of prosecco/u)];
      await expect(night).toContainText("Closed at 00:42 by Elaine Kerr.");
      await expect(night).toContainText("This charges nobody and sends nothing. It is kept here for the invoice.");

      // Pressed before anything is chosen, it says what is still to choose and goes there. Nothing is sent.
      const press = night.getByRole("button", { name: "Looked through", exact: true });
      await press.click();
      await expect(wine.getByLabel("Charge in pounds")).toBeFocused();
      expect(house.sent).toEqual([]);

      // The amount, then on to the chair by the keyboard, with its photograph large.
      await wine.getByLabel("Charge in pounds").fill("45");
      await wine.getByLabel("Charge in pounds").press("Enter");
      await expect(chair.getByLabel("Charge in pounds")).toBeFocused();
      await night.getByRole("button", { name: "Open photograph, large" }).click();
      const large = page.getByRole("dialog", { name: "Photograph" });
      await expect(large.getByRole("img", { name: "Photograph" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(large).toBeHidden();
      await expect(night.getByRole("button", { name: "Open photograph, large" })).toBeFocused();
      await chair.getByLabel("Nothing to charge").check();
      if (width < 768) expect(await hardToPress(night)).toEqual([]);

      // Jamie's tablet had no signal in the cellar: what he wrote at five past one comes in now.
      house.writes(JAMIE, at(SUNDAY, "01:05"), SATURDAY, { id: PROSECCO, kind: "used", words: "bottle of prosecco, opened by mistake", quantity: 1, booking: DINNER });
      await press.click();
      await expect(night.getByRole("alert")).toContainText("Something came in or was changed after this night was read, so nothing was saved. What you typed is still here. Read what is new, then press again.");
      await expect(prosecco).toBeVisible();
      await expect(night).toContainText("New since you opened this night");
      await expect(night).toContainText("added at 01:05, after the close");
      await expect(wine.getByLabel("Charge in pounds")).toHaveValue("45");
      await expect(chair.getByLabel("Nothing to charge")).toBeChecked();
      expect(house.night(SATURDAY).items.some((item) => item.decided)).toBe(false);
      await prosecco.scrollIntoViewIfNeeded();
      await looks(page, testInfo, "a colleague's came in", size, ".nights-panel");

      await prosecco.getByLabel("Charge in pounds").fill("28.50");
      await expect(night).toContainText("£73.50 in all.");
      await press.click();
      await expect(night).toContainText("Looked through. £73.50 is kept here for the invoice.");
      await looks(page, testInfo, "looked through", size, ".nights-panel");
      const kept = house.night(SATURDAY);
      expect(kept).toMatchObject({ standing: "reviewed", review: { byName: FIONA.name } });
      expect(kept.items.map((item) => [item.id, item.chargeMinor])).toEqual([[WINE, 4500], [CHAIR, null], [DOOR, null], [PROSECCO, 2850]]);

      // And on to the one that is left, until none is.
      await expect(night).toContainText("One more night is still to look through.");
      await handSettles(page);
      await night.getByRole("button", { name: "Open Thursday 12 November" }).click();
      const thursday = page.getByRole("region", { name: "Thursday 12 November" });
      await expect(thursday).toContainText("Closed at 22:15 by Jamie Orr.");
      await thursday.getByRole("button", { name: "Looked through", exact: true }).click();
      await expect(thursday).toContainText("Every night that was closed has been looked through.");
      await looks(page, testInfo, "every night has been looked through", size, ".nights-panel");
      expect(house.sent.filter(({ what }) => what === "review").map(({ by }) => by)).toEqual([FIONA.name, FIONA.name, FIONA.name]);
      expect(house.refused).toEqual(["NIGHT_CHANGED"]);
    });
  });
}
