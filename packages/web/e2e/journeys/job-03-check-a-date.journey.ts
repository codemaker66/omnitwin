import { expect, test } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import { asMemberOfStaff, exactly, journeyStack, landAfterSignIn, readDiary, signIn, venueDay, venueTime } from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 3: check a date across rooms.
//
// Someone on the sales team is asked on the phone whether a Saturday is free.
// From the first screen after sign-in they open Find in the staff header and
// type the date as it was said. The answer arrives in the row, room by room,
// in the Diary's own words: no Enter, and no page left.
//
// It ends by reading that day back through the API as the venue's admin, and
// holding what the screen said to what is stored.
// ---------------------------------------------------------------------------

test("job 3: a date typed into Find is answered room by room, from the first screen", async ({ context, page }, testInfo) => {
  const stack = await journeyStack();
  const { checkADate, people, venue } = stack;
  await countHands(context, WEB_ORIGIN);
  // The job reads a date, so the day it is asked on is fixed.
  await context.clock.setFixedTime(new Date(checkADate.clock));
  await signIn(context, people.sales);
  await landAfterSignIn(page, "/dashboard");

  // Click 1: Find, in the staff header.
  await page.getByRole("button", { name: "Find", exact: true }).click();
  const find = page.getByRole("dialog", { name: "Find" });
  // Typed field 1: the date, as it was said on the phone.
  await find.getByRole("combobox", { name: "Find" }).fill("14 Jun 2031");

  // The answer, with nothing more pressed: each room and what holds it that day.
  const { confirmed, hold, freeRoom } = checkADate;
  const time = (instant: string): string => venueTime(instant, venue.timeZone);
  const answer = find.getByRole("option", { name: /^Saturday 14 June 2031/u });
  await expect(answer).toHaveAccessibleName(new RegExp(exactly(
    `${confirmed.roomName}: Confirmed, ${confirmed.title}, ${time(confirmed.startsAt)}–${time(confirmed.endsAt)}.`), "u"));
  await expect(answer).toHaveAccessibleName(new RegExp(exactly(
    `${hold.roomName}: 1st option ${hold.title}, ${time(hold.startsAt)}–${time(hold.endsAt)}, decides `), "u"));
  await expect(answer).toHaveAccessibleName(new RegExp(exactly(`${freeRoom.name}: Free.`), "u"));
  await expect(find.getByText(`Saturday 14 June 2031: 1 of ${String(stack.rooms.length)} rooms free.`, { exact: true })).toBeAttached();

  // Read back as a second member of staff: the day as it is stored is the day the screen said.
  const admin = await asMemberOfStaff(people.admin);
  const day = await readDiary(admin, venue.id, "2031-06-13T23:00:00.000Z", "2031-06-14T23:00:00.000Z");
  await admin.dispose();
  const held = day.entries.filter((entry) => entry.entryType === "booking");
  expect(day.rooms.map((room) => room.name)).toEqual(stack.rooms.map((room) => room.name));
  expect(held.map((entry) => ({ id: entry.id, room: entry.spaceId, kind: entry.kind, rank: entry.rank, title: entry.title })).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
    { id: confirmed.bookingId, room: confirmed.roomId, kind: "ink", rank: null, title: confirmed.title },
    { id: hold.bookingId, room: hold.roomId, kind: "hold", rank: 1, title: hold.title },
  ]);
  expect(held.some((entry) => entry.spaceId === freeRoom.id)).toBe(false);
  // The decision day the screen gave for the hold is the one stored for it.
  const stored = held.find((entry) => entry.id === hold.bookingId);
  if (stored?.decisionAt === null || stored?.decisionAt === undefined) throw new Error("the hold has no decision date stored");
  await expect(answer).toHaveAccessibleName(new RegExp(exactly(`decides ${venueDay(stored.decisionAt, venue.timeZone)}.`), "u"));

  await expectInsideTarget(context, testInfo, targetFor(3));
});
