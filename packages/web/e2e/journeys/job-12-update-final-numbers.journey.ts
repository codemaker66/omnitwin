import { expect, test } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget, settledHands } from "./support/hands.js";
import {
  asMemberOfStaff, exactly, journeyStack, landAfterSignIn, makeHandoffPack, readDealGuests, readEnquiries, readGuestsForANewLine, readHandoffPack,
  readNumbers, readNumbersToPassOn, readPaper, readWhoKnows, signIn,
} from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 12: update the final number of guests everywhere, and know who has it.
//
// A dinner dance is in five days, and its host rings: 130 are coming, not 120.
// The first screen says that an event has a number to pass on. That line opens
// the event at its guest numbers, where one number is typed and saved once. The
// form says beforehand that the floor will be asked and that the kitchen and
// the bar are told by whoever saves it; once they have been, a press beside
// each writes it down.
//
// A hallkeeper acknowledges the change on their own page of the event, and the
// office's page says so by itself.
//
// It ends by reading every copy back as somebody else: the event, its deal, its
// enquiry and what a new line of a proposal is counted by say 130, and so do
// the setup sheet, its paper and the day's paper, which say besides with how
// many the layout was approved. A handoff pack made before the change goes on
// saying which number it was made with, and the next one says the new one.
//
// The office's hands are scored. The hallkeeper's are counted for nobody.
// ---------------------------------------------------------------------------

test("job 12: the final number is typed once, every copy says it, the floor acknowledges it and each department is marked as told", async ({ browser, context, page }, testInfo) => {
  const { finalNumbers, people, venue, whoDoes } = await journeyStack();
  const { configurationId, day, dealId, departments, enquiryId, expected, proposalId } = finalNumbers;
  const { eventId } = finalNumbers.dinner;
  const given = expected + 10;
  const three = (count: number): Record<string, number | null> => ({ headcountGuaranteed: null, headcountExpected: count, headcountSetFor: null });
  const eventPage = `/ops/events/${eventId}`;

  // Before: everything says the old number, and nobody has told the departments even that one.
  const admin = await asMemberOfStaff(people.admin);
  expect(await readNumbersToPassOn(admin)).toEqual({ events: 1, soonest: eventId });
  expect(await readNumbers(admin, eventId)).toMatchObject({ numbers: three(expected), follows: { deal: { guests: expected }, enquiries: [{ id: enquiryId, guests: expected }] } });
  const packBefore = await makeHandoffPack(admin, configurationId, eventId);
  expect(packBefore.beoDocument.body).toContain(`Guests when this pack was made: ${String(expected)} expected.`);

  // The office. What it writes to the event is watched: the number is given once.
  const saves: unknown[] = [];
  page.on("request", (request) => { if (request.method() === "PATCH" && new URL(request.url()).pathname === `/events/${eventId}`) saves.push(request.postDataJSON()); });
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job12);
  await landAfterSignIn(page, "/dashboard");
  // Click 1: the line about it. The event opens at its guest numbers.
  await page.getByRole("link", { name: "1 event with guest numbers to pass on: open it at its guest numbers", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === eventPage);
  const place = page.getByRole("region", { name: "Guest numbers", exact: true });
  await expect(place.getByRole("heading", { level: 2, name: "Guest numbers", exact: true })).toBeFocused();
  const knowing = (of: string) => place.getByRole("list", { name: "Who knows the numbers", exact: true }).getByRole("listitem").filter({ hasText: new RegExp(`^${exactly(of)}`, "u") });
  for (const name of departments) await expect(knowing(name)).toContainText("No word yet that they know this number.");

  // Click 2: change them. Typed field 1: the number, with whom it will reach said before it is saved.
  await place.getByRole("button", { name: "Change the guest numbers", exact: true }).click();
  const form = place.getByRole("form", { name: "Change the guest numbers", exact: true });
  await form.getByRole("textbox", { name: "Expected", exact: true }).fill(String(given));
  await expect(form).toContainText(`The floor will be asked to acknowledge it. You tell ${departments.join(" and ")} yourself: nothing is sent to them.`);
  // Click 3: save it. The page says what took it.
  await form.getByRole("button", { name: "Save the numbers", exact: true }).click();
  await expect(place).toContainText(`Saved: ${String(given)} expected. The deal and the enquiry now say ${String(given)}. The floor is asked to acknowledge it.`);
  await expect(knowing("Floor")).toContainText("Asked to acknowledge this number.");
  // Clicks 4 and 5: each department, once it has been told.
  for (const name of departments) {
    await place.getByRole("button", { name: `They know: ${name}`, exact: true }).click();
    await expect(knowing(name)).toContainText(`${whoDoes.job12.name} says they know this number.`);
  }
  const theOffice = await settledHands(context);

  // The floor, on their own device, has the change to acknowledge.
  const theirs = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: venue.timeZone });
  await countHands(theirs, WEB_ORIGIN);
  await signIn(theirs, whoDoes.job12Hallkeeper);
  const floor = await theirs.newPage();
  await floor.goto(eventPage);
  await floor.getByRole("button", { name: "Acknowledge change", exact: true }).click();
  const acknowledged = `Acknowledged by ${whoDoes.job12Hallkeeper.name}.`;
  await expect(floor.getByRole("region", { name: "Guest numbers", exact: true })).toContainText(acknowledged);
  // And the sheet the room is set by, as they open it.
  await floor.goto(`/hallkeeper/${configurationId}?eventId=${eventId}`);
  await expect(floor.getByText(`${String(given)} expected`).first()).toBeVisible();
  const drawnForAnother = `This layout was approved with ${String(expected)}. Set what is drawn, and ask the duty manager.`;
  await expect(floor.getByText(drawnForAnother).first()).toBeVisible();
  await theirs.close();
  // The office's page has heard it, and nobody pressed there.
  await expect(knowing("Floor")).toContainText(acknowledged);

  // Read back as the venue's admin: one save, of one number, and every copy says it.
  expect(saves).toEqual([expect.objectContaining({ headcountExpected: given })]);
  const stored = await readNumbers(admin, eventId);
  expect(stored).toMatchObject({
    numbers: three(given), follows: { deal: { id: dealId, guests: given }, enquiries: [{ id: enquiryId, guests: given }] }, keeps: { layouts: [{ id: configurationId, guests: expected }] },
  });
  expect(await readDealGuests(admin, dealId)).toBe(given);
  expect((await readEnquiries(admin, venue.id)).find((one) => one.id === enquiryId)?.estimatedGuests).toBe(given);
  expect(await readGuestsForANewLine(admin, proposalId)).toBe(given);
  // The papers say the new number, and that the layout was approved with the old one.
  for (const paper of [`/hallkeeper/${configurationId}/sheet?eventId=${eventId}`, `/hallkeeper/venues/${venue.id}/days/${day}/sheet`]) {
    const says = await readPaper(admin, paper);
    expect(says, paper).toContain(`${String(given)} expected`);
    expect(says, paper).not.toContain(`${String(expected)} expected`);
    expect(says, paper).toContain(`This layout was approved with ${String(expected)}.`);
  }
  // The pack from before says which number it was made with; one made now says the new one.
  expect((await readHandoffPack(admin, packBefore.pack.id)).beoDocument.body).toBe(packBefore.beoDocument.body);
  expect((await makeHandoffPack(admin, configurationId, eventId)).beoDocument.body)
    .toContain(`Guests when this pack was made: ${String(given)} expected. This layout was approved with ${String(expected)}.`);
  // Who knows it, in whose word, and that nothing is left to pass on.
  const knows = await readWhoKnows(admin, eventId);
  expect(knows.floor).toMatchObject({ state: "acknowledged", by: whoDoes.job12Hallkeeper.name });
  expect(knows.departments).toEqual(departments.map((name) => ({ name, last: expect.objectContaining({ numbers: three(given), saidBy: whoDoes.job12.name }) })));
  expect(await readNumbersToPassOn(admin)).toEqual({ events: 0, soonest: null });
  await admin.dispose();

  expect(theOffice).toEqual({ clicks: 3 + departments.length, fields: 1, left: [] });
  await expectInsideTarget(context, testInfo, targetFor(12));
});
