import { expect, test } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import { asMemberOfStaff, exactly, journeyStack, landAfterSignIn, readObservations, signIn } from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 17: record a room observation.
//
// The hall is set for tonight's dinner, and the hallkeeper says so. They land
// on the Day Board after sign-in, press the room's slot, and press the fact:
// Room set. Nothing is typed.
//
// It ends by reading the venue's observations back through the API as the
// venue's admin: one fact, that kind, on that booking, by that hallkeeper.
//
// This job records the present, and the API refuses a fact ahead of its own
// clock, so the booking is anchored on the stack's clock and the browser keeps
// the real one.
// ---------------------------------------------------------------------------

test("job 17: a hallkeeper records that a room is set in two clicks, from the first screen", async ({ context, page }, testInfo) => {
  const stack = await journeyStack();
  const { today, people, venue } = stack;
  const dinner = today.confirmed;
  await countHands(context, WEB_ORIGIN);
  await signIn(context, people.hallkeeper);
  await landAfterSignIn(page, "/hallkeeper/today");

  // Click 1: the room's slot on the Day Board.
  await page.getByRole("region", { name: dinner.roomName, exact: true })
    .getByRole("button", { name: new RegExp(`^${exactly(dinner.title)}, `, "u") }).click();
  // Click 2: the fact.
  const slot = page.getByRole("region", { name: `${dinner.roomName}: ${dinner.title}`, exact: true });
  await slot.getByRole("group", { name: "Record what the room is doing" }).getByRole("button", { name: "Room set", exact: true }).click();

  // The board says the fact was recorded, not only sent.
  await expect(slot.getByText("Room set · recorded", { exact: true })).toBeVisible();

  // Read back as a second member of staff: one fact is stored, and it is this one.
  const admin = await asMemberOfStaff(people.admin);
  const facts = await readObservations(admin, venue.id,
    new Date(Date.parse(dinner.startsAt) - 3_600_000).toISOString(), new Date(Date.parse(dinner.endsAt) + 3_600_000).toISOString());
  await admin.dispose();
  expect(facts.map((fact) => ({ booking: fact.bookingId, room: fact.spaceId, kind: fact.kind, by: fact.actorUserId, as: fact.actorRole }))).toEqual([
    { booking: dinner.bookingId, room: dinner.roomId, kind: "set", by: people.hallkeeper.id, as: "hallkeeper" },
  ]);

  await expectInsideTarget(context, testInfo, targetFor(17));
});
