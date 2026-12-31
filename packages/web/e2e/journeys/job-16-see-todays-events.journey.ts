import { expect, test } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import { asMemberOfStaff, exactly, journeyStack, landAfterSignIn, readDiary, signIn } from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 16: see today's events.
//
// A manager wants to know what is on in the building today. From the first
// screen after sign-in they press Hallkeeper in the staff header, and the Day
// Board shows today's rooms and what each is doing. (A hallkeeper lands on the
// Day Board itself and presses nothing; this is the office's path, the upper
// end of the target.)
//
// It ends by reading today back through the API as the venue's admin.
//
// This job reads the present, so its records are anchored on the stack's own
// clock and the browser keeps the real one: the Day Board sets itself by the
// server's clock, so a made-up one would only be corrected.
// ---------------------------------------------------------------------------

test("job 16: today's events are on the Day Board, one click from the first screen", async ({ context, page }, testInfo) => {
  const stack = await journeyStack();
  const { today, people, venue, whoDoes } = stack;
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job16);
  await landAfterSignIn(page, "/dashboard");

  // Click 1: Hallkeeper, in the staff header.
  await page.getByRole("navigation", { name: "Staff dashboard" }).getByRole("link", { name: "Hallkeeper", exact: true }).click();

  // The Day Board, on today, with each room in use and what is on in it.
  await expect(page).toHaveURL((url) => url.pathname === "/hallkeeper/today");
  await expect(page.getByRole("heading", { level: 1, name: "The Day Board" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Today", exact: true })).toHaveAttribute("aria-pressed", "true");
  for (const booking of [today.confirmed, today.hold]) {
    const room = page.getByRole("region", { name: booking.roomName, exact: true });
    await expect(room.getByRole("button", { name: new RegExp(`^${exactly(booking.title)}, `, "u") })).toBeVisible();
  }
  await expect(page.getByText(new RegExp(`Also free today:\\s*${exactly(today.emptyRoom.name)}\\.`, "u"))).toBeVisible();

  // Read back as a second member of staff: what is stored for today is what the board showed.
  const admin = await asMemberOfStaff(people.admin);
  const stored = await readDiary(admin, venue.id,
    new Date(Date.parse(today.confirmed.startsAt) - 3_600_000).toISOString(), new Date(Date.parse(today.confirmed.endsAt) + 3_600_000).toISOString());
  await admin.dispose();
  const bookings = stored.entries.filter((entry) => entry.entryType === "booking").filter((entry) => entry.status === "active");
  expect(bookings.map((entry) => ({ id: entry.id, room: entry.spaceId, kind: entry.kind, title: entry.title })).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
    { id: today.confirmed.bookingId, room: today.confirmed.roomId, kind: "ink", title: today.confirmed.title },
    { id: today.hold.bookingId, room: today.hold.roomId, kind: "hold", title: today.hold.title },
  ]);
  expect(bookings.some((entry) => entry.spaceId === today.emptyRoom.id)).toBe(false);

  await expectInsideTarget(context, testInfo, targetFor(16));
});
