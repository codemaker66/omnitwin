import { expect, test, type Locator } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import { asMemberOfStaff, exactly, journeyStack, landAfterSignIn, readBooking, signIn, venueTime } from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 5: move a hold.
//
// A client rings to say their reception starts two hours later. A member of
// staff opens the Diary from the first screen after sign-in, shows the week as
// a timeline, and drags the hold to its new time. A hold is saved the moment
// it is dropped.
//
// It ends by reading the booking back through the API as the venue's admin:
// the new times, the same room, and still its place on the date's ladder.
//
// The Diary opens on the week the server's clock is in, so the hold is on
// another day of the week the stack was started in and the browser keeps the
// real clock: a made-up one would only be corrected.
//
// The device has met the Diary before: its one-time welcome is already read.
// A first visit shows that welcome once and costs one more click to close it.
// ---------------------------------------------------------------------------

/** Where a block stands once the board has stopped moving under it. */
async function settledBox(block: Locator): Promise<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number }> {
  let last = await block.boundingBox();
  await expect.poll(async () => {
    const now = await block.boundingBox();
    const still = last !== null && now !== null && now.x === last.x && now.y === last.y && now.width === last.width && now.height === last.height;
    last = now;
    return still;
  }, { intervals: [150, 150, 250, 400] }).toBe(true);
  if (last === null) throw new Error("the hold's block is not on the board");
  return last;
}

test("job 5: a hold dragged on the Diary's timeline is saved at its new time, from the first screen", async ({ context, page }, testInfo) => {
  const stack = await journeyStack();
  const { moveAHold, people, venue, whoDoes } = stack;
  const { hold, moveMinutes } = moveAHold;
  const time = (instant: string): string => venueTime(instant, venue.timeZone);
  const later = (instant: string): string => new Date(Date.parse(instant) + moveMinutes * 60_000).toISOString();
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job5, { metTheDiaryBefore: true });
  await landAfterSignIn(page, "/dashboard");

  // Click 1: the Diary, in the staff header.
  await page.getByRole("navigation", { name: "Staff dashboard" }).getByRole("link", { name: "Diary", exact: true }).click();
  // Click 2: the timeline, where a booking can be dragged.
  const timeline = page.getByRole("group", { name: "Board presentation" }).getByRole("button", { name: "Timeline", exact: true });
  await timeline.click();
  await expect(timeline).toHaveAttribute("aria-pressed", "true");

  // Click 3: the hold, dragged two hours later. On the timeline a block says how it is lifted.
  const block = page.getByRole("button", {
    name: new RegExp(`^${exactly(`${hold.title} — Provisional, ${time(hold.startsAt)}–${time(hold.endsAt)}, ${hold.roomName}`)}.*Space lifts the block`, "u"),
  });
  await expect(block).toBeVisible();
  await block.scrollIntoViewIfNeeded();
  const box = await settledBox(block);
  // The block is as wide as the hold is long, so its own width gives the distance for the move.
  const lengthMinutes = (Date.parse(hold.endsAt) - Date.parse(hold.startsAt)) / 60_000;
  const travel = box.width * (moveMinutes / lengthMinutes);
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + travel, from.y, { steps: 8 });
  await page.mouse.up();

  // The Diary says it moved, and the block now reads its new time.
  await expect(page.getByText(`Moved ${hold.title}.`, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", {
    name: new RegExp(`^${exactly(`${hold.title} — Provisional, ${time(later(hold.startsAt))}–${time(later(hold.endsAt))}, ${hold.roomName}`)}`, "u"),
  })).toBeVisible();

  // Read back as a second member of staff: the stored booking stands where it was dropped.
  const admin = await asMemberOfStaff(people.admin);
  const stored = await readBooking(admin, hold.bookingId);
  await admin.dispose();
  expect({
    startsAt: Date.parse(stored.startsAt), endsAt: Date.parse(stored.endsAt), room: stored.spaceId,
    kind: stored.kind, status: stored.status, rank: stored.rank,
  }).toEqual({
    startsAt: Date.parse(later(hold.startsAt)), endsAt: Date.parse(later(hold.endsAt)), room: hold.roomId,
    kind: "hold", status: "active", rank: hold.rank,
  });

  await expectInsideTarget(context, testInfo, targetFor(5));
});
