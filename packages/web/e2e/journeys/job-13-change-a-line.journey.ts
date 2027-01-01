import { expect, test, type Locator } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget, settledHands } from "./support/hands.js";
import { asMemberOfStaff, exactly, journeyStack, landAfterSignIn, readSheet, signIn } from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 13: change one line of the function sheet.
//
// Tomorrow's sheet is approved with twelve tables and has been printed. The
// client rings: thirteen. The first screen after sign-in names the approved
// sheets of the next seven days. A member of staff presses
//
//   1. that sheet, on the first screen,
//   2. Change, on the tables' line,
//   3. "Change to 13", with 13 typed in between.
//
// The line then says what it was, who changed it and what the plan still
// shows.
//
// The job is done once the floor has it. A hallkeeper, from a first screen of
// their own, finds the change on tomorrow's slot, says "Got it", opens the
// sheet and reads thirteen there; nothing on it lets them change a line.
//
// The copy that was printed before is then opened by its own address, as
// anybody who holds the paper would: it says that a line has changed, and to
// ask for a new one. It names no line, no number and nobody.
//
// It ends by reading the sheet back through the API as the venue's admin: one
// change, of that line, by that member of staff, on the version that was
// approved.
//
// The count that is scored is the office's part, from the first screen as
// every job's is: the three presses above and one typed field.
// ---------------------------------------------------------------------------

const NOW = 13;

/** Waits until this button has stopped moving: the page glides to the opened line, and a press on the way lands beside it. */
async function standsStill(button: Locator): Promise<void> {
  await button.scrollIntoViewIfNeeded();
  let last = await button.boundingBox();
  await expect.poll(async () => {
    const now = await button.boundingBox();
    const still = last !== null && now !== null && now.x === last.x && now.y === last.y;
    last = now;
    return still;
  }, { intervals: [150, 150, 250, 400] }).toBe(true);
}

test("job 13: one line of an approved sheet is changed, the floor has it, and the printed copy says it is out of date", async ({ browser, context, page }, testInfo) => {
  const { changeALine, people, venue, whoDoes } = await journeyStack();
  const { booking, configurationId, line } = changeALine;
  const slot = (on: typeof page) => on.getByRole("region", { name: booking.roomName, exact: true })
    .getByRole("button", { name: new RegExp(`^${exactly(booking.title)}, `, "u") });
  const row = (on: typeof page) => on.getByRole("checkbox", { name: new RegExp(exactly(line.name), "u") });

  // The copy on the wall was printed before anybody rang: this is the address on it.
  const admin = await asMemberOfStaff(people.admin);
  const approved = await readSheet(admin, configurationId, booking.eventId);
  expect(approved.lineChanges?.made).toEqual([]);
  const printed = new URL(approved.paperCheck?.url ?? "", WEB_ORIGIN).search;
  expect(printed, "the printed copy has an address to be checked by").not.toBe("");

  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job13);
  await landAfterSignIn(page, "/dashboard");
  // Click 1: tomorrow's sheet, below the desk's next move.
  const nextSheets = page.getByRole("region", { name: "Setup sheets, next seven days", exact: true });
  await nextSheets.getByRole("link", { name: new RegExp(`^Setup sheet: ${exactly(booking.title)}, .+, ${exactly(booking.roomName)}$`, "u") }).click();
  const change = page.getByRole("button", { name: `Change ${line.name}, ${line.zone}`, exact: true });
  await expect(change).toBeVisible();
  expect(await settledHands(context)).toEqual({ clicks: 1, fields: 0, left: [] });

  // Click 2: Change. The field opens with the number selected, so what is typed takes its place.
  await change.click();
  await expect(page.getByRole("textbox", { name: `${line.name}: how many now?`, exact: true })).toBeFocused();
  await expect(page.getByText("The hallkeepers are asked to look. A copy already printed says that it is out of date only when somebody scans it. Print the sheet again and swap the copies.", { exact: true })).toBeVisible();
  // Typed field 1: the number.
  await page.keyboard.type(String(NOW));
  // Click 3: the change.
  const press = page.getByRole("button", { name: `Change to ${String(NOW)}`, exact: true });
  await standsStill(press);
  await press.click();
  await expect(page.getByText(new RegExp(`^Was ${String(line.quantity)}\\. Changed by you, \\d{2}:\\d{2}\\. The plan shows ${String(line.quantity)}\\.$`, "u"))).toBeVisible();
  // The keyboard is back on the line.
  await expect(change).toBeFocused();
  expect(await settledHands(context)).toEqual({ clicks: 3, fields: 1, left: [] });

  // The floor, on a device of its own.
  const floor = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: venue.timeZone });
  await countHands(floor, WEB_ORIGIN);
  await signIn(floor, whoDoes.job13Hallkeeper);
  const board = await floor.newPage();
  await landAfterSignIn(board, "/hallkeeper/today");
  // Click 1: tomorrow, which is today already where midnight has passed since the stack was started.
  // Click 2: the hall's evening, which says what changed. Click 3: they have it.
  const itsDay = new Intl.DateTimeFormat("en-CA", { timeZone: venue.timeZone }).format(new Date(booking.startsAt));
  const day = board.getByLabel("Day", { exact: true });
  const toTheDay = await day.inputValue() === itsDay ? 0 : 1;
  if (toTheDay === 1) await board.getByRole("button", { name: "Next day", exact: true }).click();
  await expect(day).toHaveValue(itsDay);
  // Today's dinner in the hall runs past midnight when the stack is started in the evening. Tomorrow's card then
  // leads with the end of it and keeps the evening under "All of the day": one press more.
  const wholeDay = board.getByRole("region", { name: booking.roomName, exact: true }).getByRole("button", { name: /^All of the day/u });
  await expect(slot(board).or(wholeDay).first()).toBeVisible();
  const underAFold = await slot(board).isHidden();
  if (underAFold) await wholeDay.click();
  await slot(board).click();
  const news = board.getByRole("region", { name: "What changed", exact: true });
  await expect(news.getByText(/^One line of the setup sheet changed/u)).toBeVisible();
  await expect(news.getByText(`${String(NOW)} × ${line.name}`, { exact: true })).toBeVisible();
  await news.getByRole("button", { name: "Got it", exact: true }).click();
  await expect(news).toHaveCount(0);
  await expect(board.getByText(/^You last acknowledged a change to this event, /u)).toBeVisible();
  // Click 4: the sheet, which reads as the office left it, with who changed it, and has no Change for them.
  await board.getByRole("link", { name: /^Open setup sheet/u }).click();
  await expect(row(board)).toContainText(new RegExp(`Was ${String(line.quantity)}\\. Changed by ${exactly(whoDoes.job13.name)}, `, "u"));
  await expect(board.getByRole("button", { name: /^Change /u })).toHaveCount(0);
  expect(await settledHands(floor)).toEqual({ clicks: toTheDay + (underAFold ? 4 : 3), fields: 0, left: [] });
  await floor.close();

  // Whoever holds the old copy: no sign-in, on a phone.
  const holder = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", viewport: { width: 390, height: 844 } });
  await countHands(holder, WEB_ORIGIN);
  const phone = await holder.newPage();
  await phone.goto(`/sheet-check${printed}`);
  await expect(phone.getByText("A line has changed since this copy was printed. Ask for a new one.", { exact: true })).toBeVisible();
  const said = await phone.locator("body").innerText();
  for (const kept of [line.name, booking.title, whoDoes.job13.name]) expect(said).not.toContain(kept);
  await holder.close();

  // Read back as the venue's admin: one change, on the version that was approved, and the sheet reads with it.
  const stored = await readSheet(admin, configurationId, booking.eventId);
  await admin.dispose();
  expect(stored.approval?.version).toBe(approved.approval?.version);
  expect(stored.lineChanges?.made.map(({ number, name, zone, wasQuantity, nowQuantity, by, why }) => ({ number, name, zone, wasQuantity, nowQuantity, by, why }))).toEqual([
    { number: 1, name: line.name, zone: line.zone, wasQuantity: line.quantity, nowQuantity: NOW, by: whoDoes.job13.name, why: null },
  ]);
  const lines = stored.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows)).filter((one) => one.name === line.name);
  expect(lines.map((one) => one.qty)).toEqual([NOW]);

  await expectInsideTarget(context, testInfo, targetFor(13));
});
