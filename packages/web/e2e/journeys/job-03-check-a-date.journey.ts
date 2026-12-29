import { expect, test, type Locator } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import { asMemberOfStaff, exactly, journeyStack, landAfterSignIn, readDiary, signIn, venueDay, venueTime } from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 3: check a date across rooms.
//
// Someone on the sales team is asked on the phone whether a Saturday is free.
// From the first screen after sign-in they open Find in the staff header, which
// puts the cursor in its field, and type the date as it was said. The answer
// arrives in the row, room by room, in the Diary's own words: no Enter, and no
// page left.
//
// It ends by reading that day back through the API as the venue's admin, and
// holding what the screen said to what is stored.
// ---------------------------------------------------------------------------

test("job 3: a date typed into Find is answered room by room, from the first screen", async ({ context, page }, testInfo) => {
  const stack = await journeyStack();
  const { checkADate, people, venue, whoDoes } = stack;
  await countHands(context, WEB_ORIGIN);
  // The job reads a date, so the day it is asked on is fixed.
  await context.clock.setFixedTime(new Date(checkADate.clock));
  await signIn(context, whoDoes.job3);
  await landAfterSignIn(page, "/dashboard");

  // Click 1: Find, in the staff header. Find opens with the cursor already in its field; a person types straight away.
  await page.getByRole("button", { name: "Find", exact: true }).click();
  const find = page.getByRole("dialog", { name: "Find" });
  await expect(find.getByRole("combobox", { name: "Find" })).toBeFocused();
  // Typed field 1: the date, as it was said on the phone, typed at the keyboard wherever the cursor is.
  await page.keyboard.type("14 Jun 2031");

  // The answer, with nothing more pressed: each room and what holds it that day, as it is read out and as it is shown.
  const { confirmed, hold, freeRoom } = checkADate;
  const time = (instant: string): string => venueTime(instant, venue.timeZone);
  const answer = find.getByRole("option", { name: /^Saturday 14 June 2031/u });
  await expect(answer).toHaveAccessibleName(new RegExp(exactly(
    `${confirmed.roomName}: Confirmed, ${confirmed.title}, ${time(confirmed.startsAt)}–${time(confirmed.endsAt)}.`), "u"));
  await expect(answer).toHaveAccessibleName(new RegExp(exactly(
    `${hold.roomName}: 1st option ${hold.title}, ${time(hold.startsAt)}–${time(hold.endsAt)}, decides `), "u"));
  await expect(answer).toHaveAccessibleName(new RegExp(exactly(`${freeRoom.name}: Free.`), "u"));
  // The rooms as the row shows them (that part is hidden from assistive technology, which reads the name above).
  const shown = (room: string): Locator => answer.locator(".find__answer-room").filter({ has: page.getByText(room, { exact: true }) });
  await expect(shown(confirmed.roomName).getByText(`Confirmed, ${confirmed.title}, ${time(confirmed.startsAt)}–${time(confirmed.endsAt)}`, { exact: true })).toBeVisible();
  await expect(shown(hold.roomName).getByText(new RegExp(`^${exactly(`1st option ${hold.title}, ${time(hold.startsAt)}–${time(hold.endsAt)}, decides `)}`, "u"))).toBeVisible();
  await expect(shown(freeRoom.name).getByText("Free", { exact: true })).toBeVisible();
  await expect(find.getByText(`Saturday 14 June 2031: 1 of ${String(stack.rooms.length)} rooms free.`, { exact: true })).toBeVisible();

  // Read back as a second member of staff: the day as it is stored is the day the screen said.
  const admin = await asMemberOfStaff(people.admin);
  const day = await readDiary(admin, venue.id, "2031-06-13T23:00:00.000Z", "2031-06-14T23:00:00.000Z");
  await admin.dispose();
  const held = day.entries.filter((entry) => entry.entryType === "booking");
  expect(day.rooms.map((room) => room.name)).toEqual(stack.rooms.map((room) => room.name));
  const stands = (entry: (typeof held)[number]): Record<string, unknown> => ({
    id: entry.id, room: entry.spaceId, kind: entry.kind, status: entry.status, rank: entry.rank, title: entry.title,
    startsAt: Date.parse(entry.startsAt), endsAt: Date.parse(entry.endsAt),
  });
  expect(held.map(stands).sort((a, b) => String(a["id"]).localeCompare(String(b["id"])))).toEqual([
    { id: confirmed.bookingId, room: confirmed.roomId, kind: "ink", status: "active", rank: null, title: confirmed.title,
      startsAt: Date.parse(confirmed.startsAt), endsAt: Date.parse(confirmed.endsAt) },
    { id: hold.bookingId, room: hold.roomId, kind: "hold", status: "active", rank: 1, title: hold.title,
      startsAt: Date.parse(hold.startsAt), endsAt: Date.parse(hold.endsAt) },
  ]);
  expect(held.some((entry) => entry.spaceId === freeRoom.id)).toBe(false);
  // The decision day the screen gave for the hold is the one stored for it.
  const stored = held.find((entry) => entry.id === hold.bookingId);
  if (stored?.decisionAt === null || stored?.decisionAt === undefined) throw new Error("the hold has no decision date stored");
  await expect(answer).toHaveAccessibleName(new RegExp(exactly(`decides ${venueDay(stored.decisionAt, venue.timeZone)}.`), "u"));

  await expectInsideTarget(context, testInfo, targetFor(3));
});
