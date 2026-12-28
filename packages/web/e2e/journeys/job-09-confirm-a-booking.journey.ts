import { expect, test } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import {
  asMemberOfStaff, exactly, journeyStack, landAfterSignIn, pounds, readBooking, readNotices, readReadiness, signIn, venueTime,
} from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 9: confirm a booking. The venue asks for an accepted proposal, a signed
// agreement and the deposit before it confirms one, and one hold has all three.
//
// The first screen after sign-in offers that hold with what it rests on and who
// will be told, and one press confirms it. Another hold has the same room at
// that time; it has nothing on record, so it is not offered, and it stays where
// it is.
//
// It ends by reading the booking back through the API as the venue's admin: it
// is confirmed, by whom and on what; and by reading the notices of whoever has
// the other hold: they have been told, once.
// ---------------------------------------------------------------------------

test("job 9: a booking that has all the venue asks for is confirmed with one press on the first screen", async ({ context, page }, testInfo) => {
  const { confirmABooking, people, venue, whoDoes } = await journeyStack();
  const { acceptedVersion, alsoHeld, amountMinor, clientName, proposalId, ready } = confirmABooking;
  const time = (instant: string): string => venueTime(instant, venue.timeZone);
  const onRecord = `accepted (version ${String(acceptedVersion)}), signed, ${pounds(amountMinor)} of ${pounds(amountMinor)} on record`;
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job9);
  await landAfterSignIn(page, "/dashboard");

  // Which booking it is, what it rests on and who will be told are all said before the press.
  const offered = page.getByRole("region", { name: "Ready to confirm", exact: true });
  await expect(offered.getByText(ready.title, { exact: true })).toBeVisible();
  await expect(offered.getByText(new RegExp(`${exactly(clientName)} · ${exactly(ready.roomName)} · .*, ${exactly(`${time(ready.startsAt)} to ${time(ready.endsAt)}`)}$`, "u"))).toBeVisible();
  await expect(offered.getByText(`On record: ${onRecord}.`, { exact: true })).toBeVisible();
  await expect(offered.getByText(`${people.sales.name}, who holds the room then too, will be told.`, { exact: true })).toBeVisible();
  await expect(offered.getByText(alsoHeld.title)).toHaveCount(0);

  // Click 1: confirm it. The page says so, by whom, on what, and that the other hold's owner has been told.
  await offered.getByRole("button", { name: "Confirm it", exact: true }).click();
  const confirmed = page.getByRole("region", { name: "Booking confirmed", exact: true });
  await expect(confirmed.getByText(new RegExp(`^${exactly(`Confirmed by ${whoDoes.job9.name} on `)}.*: ${exactly(onRecord)}\\.$`, "u"))).toBeVisible();
  await expect(confirmed.getByText(`${people.sales.name}, who holds the room then too, has been told. Nothing was released.`, { exact: true })).toBeVisible();

  // Read back as a second member of staff: confirmed, by whom, and on what.
  const admin = await asMemberOfStaff(people.admin);
  const [stored, rests, other] = [
    await readBooking(admin, ready.bookingId), await readReadiness(admin, ready.bookingId), await readBooking(admin, alsoHeld.bookingId),
  ];
  await admin.dispose();
  expect({ kind: stored.kind, status: stored.status, rank: stored.rank }).toEqual({ kind: "ink", status: "active", rank: null });
  expect(rests.confirmations).toHaveLength(1);
  expect(rests.confirmations[0]).toMatchObject({
    confirmedBy: whoDoes.job9.name, exception: false, exceptionReason: null, told: 1,
    rule: { needsAccepted: true, needsSigned: true, needsDeposit: true, allowsException: false },
    basis: {
      accepted: { state: "met", proposalId, version: acceptedVersion }, signed: { state: "met" },
      deposit: { state: "met", cameBy: "written_down", amountMinor, onRecordMinor: amountMinor, currency: "GBP" },
    },
  });
  // The other hold stands where it stood, and whoever has it has been told, once.
  expect({ kind: other.kind, status: other.status, rank: other.rank }).toEqual({ kind: "hold", status: "active", rank: alsoHeld.rank });
  const owner = await asMemberOfStaff(people.sales);
  const told = (await readNotices(owner)).filter((notice) => notice.actionPath?.endsWith(`booking=${alsoHeld.bookingId}`) === true);
  await owner.dispose();
  expect(told).toHaveLength(1);
  expect(told[0]?.recipientUserId).toBe(people.sales.id);
  expect(told[0]?.title).toMatch(/^Another booking is confirmed: /u);

  await expectInsideTarget(context, testInfo, targetFor(9));
});
