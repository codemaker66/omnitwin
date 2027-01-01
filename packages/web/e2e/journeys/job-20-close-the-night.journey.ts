import { expect, test } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget, settledHands } from "./support/hands.js";
import { asMemberOfStaff, exactly, journeyStack, landAfterSignIn, readNight, readNights, signIn } from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 20: close out.
//
// Tonight's dinner has cost the hall a chair. The hallkeeper lands on the Day
// Board after sign-in, opens the night on its own line, writes down the chair,
// saves the time offered for the last guest and closes the night. Nothing is
// asked for twice, and what nobody has said (the dinner is still in its room)
// is named beside the close and holds nobody back.
//
// The job is done once the office has read it. A second member of staff opens
// the night from the menu, sees what was damaged and in which room, writes
// what it costs and has looked it through.
//
// It ends by reading the night back through the API as the venue's admin: one
// night, closed by that hallkeeper at that press, with the chair, the last
// guest and the amount, each under the name of whoever gave it.
//
// The count that is scored is the hallkeeper's, whose job it is. What it costs
// the office is held beside it, by the same counter.
//
// The API refuses a night that has not begun by its own clock, so the browser
// keeps the real one, and the night is the stack's own today. There is no
// photograph: the stack has no store for one.
// ---------------------------------------------------------------------------

const BROKEN = "a gilt chair, back leg split";

test("job 20: a hallkeeper closes the night with something damaged, and the office has it with its amount", async ({ browser, context, page }, testInfo) => {
  const { today, people, venue, whoDoes } = await journeyStack();
  const dinner = today.confirmed;
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job20);
  await landAfterSignIn(page, "/hallkeeper/today");

  // Click 1: tonight's own line on the board. It opens where it stands.
  await page.getByRole("region", { name: "The night", exact: true }).getByRole("button", { name: /^Close the night/u }).click();
  const night = page.getByRole("region", { name: "Close the night", exact: true });
  await expect(night.getByText("When the last guest left is not recorded.", { exact: true })).toBeVisible();

  // Click 2: something damaged. The cursor is in the form, and the dinner is the booking it is put to.
  await night.getByRole("button", { name: "Something damaged", exact: true }).click();
  await expect(night.getByRole("textbox", { name: "What was damaged" })).toBeFocused();
  // Typed field 1: what it is.
  await page.keyboard.type(BROKEN);
  // Click 3: added.
  await night.getByRole("button", { name: "Add", exact: true }).click();
  const damaged = `Damaged: ${BROKEN}, in the ${dinner.roomName}, ${dinner.title}.`;
  await expect(night.getByText(damaged, { exact: true })).toBeVisible();

  // Click 4: when the last guest left, as it is offered.
  await night.getByRole("button", { name: "Save", exact: true }).click();
  await expect(night.getByText(/^The last guest left at \d{2}:\d{2}\.$/u)).toBeVisible();

  // Click 5: the close. Once the venue has it, the panel says who closed it and when.
  const tapped = Date.now();
  await night.getByRole("button", { name: "Close the night", exact: true }).click();
  const closed = page.getByRole("region", { name: "The night is closed", exact: true });
  await expect(closed.getByText(new RegExp(`^Closed at \\d{2}:\\d{2} by ${exactly(whoDoes.job20.name)}\\.$`, "u"))).toBeVisible();
  const said = Date.now();

  // The office, at a desk of its own, from its own first screen.
  const office = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: venue.timeZone });
  await countHands(office, WEB_ORIGIN);
  await signIn(office, whoDoes.job20Office);
  const desk = await office.newPage();
  await landAfterSignIn(desk, "/dashboard");
  // Click 1: the menu, which says how many nights wait. Click 2: the nights, with the newest open beside the list.
  const menu = desk.getByRole("navigation", { name: "Staff dashboard" });
  await menu.getByRole("button", { name: "More", exact: true }).click();
  await menu.getByRole("button", { name: "Nights 1 to look through", exact: true }).click();
  const thing = desk.getByRole("group", { name: damaged, exact: true });
  await expect(thing).toBeVisible();
  // Click 3 and the one typed field: what it costs.
  await thing.getByLabel("Charge in pounds", { exact: true }).click();
  await desk.keyboard.type("45");
  // Click 4: looked through.
  await desk.getByRole("button", { name: "Looked through", exact: true }).click();
  await expect(desk.getByText("Looked through. £45.00 is kept here for the invoice.", { exact: true })).toBeVisible();
  expect(await settledHands(office)).toEqual({ clicks: 4, fields: 1, left: [] });
  await office.close();

  // Read back as a third member of staff: one night is kept, with all of it and nothing else.
  const admin = await asMemberOfStaff(people.admin);
  const { nights, toLookThrough } = await readNights(admin, venue.id);
  expect(nights.map(({ standing }) => standing)).toEqual(["reviewed"]);
  expect(toLookThrough).toBe(0);
  const kept = await readNight(admin, venue.id, nights[0]?.day ?? "");
  await admin.dispose();
  expect(kept.items.map((item) => ({
    kind: item.kind, words: item.words, booking: item.bookingId, room: item.spaceId, by: item.writtenByUserId, chargeMinor: item.chargeMinor, afterClose: item.afterClose,
  }))).toEqual([
    { kind: "damage", words: BROKEN, booking: dinner.bookingId, room: dinner.roomId, by: whoDoes.job20.id, chargeMinor: 4500, afterClose: false },
  ]);
  expect(kept.close?.closedByUserId).toBe(whoDoes.job20.id);
  expect(kept.lastGuest?.saidByName).toBe(whoDoes.job20.name);
  expect(kept.review?.byName).toBe(whoDoes.job20Office.name);
  // And it was closed at the press: the board stamps it with its clock, corrected to the server's, both on this machine.
  const closedAt = Date.parse(kept.close?.closedAt ?? "");
  expect(closedAt, "the night was closed at the press").toBeGreaterThanOrEqual(tapped - 5_000);
  expect(closedAt, "the night was closed at the press").toBeLessThanOrEqual(said + 5_000);

  await expectInsideTarget(context, testInfo, targetFor(20));
});
