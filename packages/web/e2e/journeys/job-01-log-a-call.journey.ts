import { expect, test } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import {
  asMemberOfStaff, findPeople, journeyStack, landAfterSignIn, messagesHandedToTheMailProvider, readClientFile, readEnquiries, signIn,
} from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 1: log an enquiry that comes by phone.
//
// Somebody rings. Whoever answers presses "Log a call" on the first screen
// after sign-in and writes one note, as on a pad: who, their number, what for,
// when, which room, how many, and whatever else was said. The note is read
// back as fields while the caller is still there, with what the Diary has on
// that day, and one more press keeps it. The caller gives no email address.
//
// It ends by reading the enquiry and the caller's record back through the API
// as the venue's admin, and by asking the stand-in mail provider what it was
// handed: nothing is sent to somebody who rang.
// ---------------------------------------------------------------------------

const CALLER = { name: "Mhairi Lennox", phone: "07700 900461" } as const;

test("job 1: a call is one note read back as an enquiry, two presses from the first screen", async ({ context, page }, testInfo) => {
  const { checkADate, people, venue, whoDoes } = await journeyStack();
  const { confirmed, freeRoom } = checkADate;
  const note = `${CALLER.name}, ${CALLER.phone}, wedding on Saturday 14 June 2031 in the ${freeRoom.name}, about 40 guests, bringing her own cake`;
  const mailBefore = (await messagesHandedToTheMailProvider()).length;
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job1);
  await landAfterSignIn(page, "/dashboard");

  // Click 1: Log a call, beside the desk's own name. The cursor is in the note.
  await page.getByRole("button", { name: "Log a call", exact: true }).click();
  const call = page.getByRole("region", { name: "Log a call", exact: true });
  await expect(call.getByLabel("What they said", { exact: true })).toBeFocused();
  // Typed field 1: the note, as it is said.
  await page.keyboard.type(note);

  // Read back, field by field, with nothing more pressed, and nothing said to be a guess.
  await expect(call.getByLabel("Name", { exact: true })).toHaveValue(CALLER.name);
  await expect(call.getByLabel("Phone", { exact: true })).toHaveValue(CALLER.phone);
  await expect(call.getByLabel("Email", { exact: true })).toHaveValue("");
  await expect(call.getByLabel("Date of the event", { exact: true })).toHaveValue(checkADate.date);
  await expect(call.getByLabel("Guests", { exact: true })).toHaveValue("40");
  await expect(call.getByLabel("Occasion", { exact: true })).toHaveValue("wedding");
  await expect(call.getByLabel("Room", { exact: true })).toHaveValue(freeRoom.id);
  await expect(call.getByText("Check this.")).toHaveCount(0);
  await expect(call.getByText(/^Not in a field: .*own cake/u)).toBeVisible();
  // What the Diary has on that day, while the caller is still there to ask.
  const day = call.getByRole("region", { name: "That day in the Diary", exact: true });
  await expect(day.locator(".enq-diary__room").filter({ hasText: freeRoom.name })).toContainText("Free");
  await expect(day.locator(".enq-diary__room").filter({ hasText: confirmed.roomName })).toContainText(confirmed.title);

  // Click 2: Log it. The desk says whose record it is on, and opens it.
  await call.getByRole("button", { name: "Log it", exact: true }).click();
  await expect(page.getByText(`Logged. ${CALLER.name} has a record now.`, { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: CALLER.name, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Note of the call", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Log it", exact: true })).toHaveCount(0);

  // Read back as a second member of staff: one enquiry, holding what was said and who wrote it down.
  const admin = await asMemberOfStaff(people.admin);
  const logged = (await readEnquiries(admin, venue.id)).filter((enquiry) => enquiry.name === CALLER.name);
  expect(logged).toEqual([expect.objectContaining({
    guestPhone: CALLER.phone, email: null, preferredDate: checkADate.date, eventType: "wedding", estimatedGuests: 40,
    spaceId: freeRoom.id, roomChosen: true, message: note, source: "phone", state: "submitted",
    loggedByUserId: whoDoes.job1.id, firstResponseChannel: "phone", firstResponseBy: whoDoes.job1.id,
  })]);
  // And one person, whose file holds it.
  const found = await findPeople(admin, CALLER.name);
  expect(found.map((person) => person.name)).toEqual([CALLER.name]);
  const file = await readClientFile(admin, found[0]?.id ?? "");
  await admin.dispose();
  expect(file.person.phones).toEqual([CALLER.phone]);
  expect(file.entries.filter((entry) => entry.kind === "enquiry").map((entry) => entry.id)).toEqual(logged.map((enquiry) => enquiry.id));
  // Nobody was written to.
  expect((await messagesHandedToTheMailProvider()).length).toBe(mailBefore);

  await expectInsideTarget(context, testInfo, targetFor(1));
});
