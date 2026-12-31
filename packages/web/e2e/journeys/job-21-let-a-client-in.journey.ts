import { expect, test } from "@playwright/test";
import { z } from "zod";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget, settledHands } from "./support/hands.js";
import {
  asMemberOfStaff, asTheClient, exactly, journeyStack, landAfterSignIn, messagesHandedToTheMailProvider, readTheirRequests, readWhoCanOpen, signedOut, signIn,
} from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 21: let a client in to their own event.
//
// The client has accepted, signed and paid, and nobody has let them in: their
// event's page is closed to them. The office opens the accepted proposal and
// presses the one line that leads to the event's own day. The form stands there
// filled in from the venue's records, with the letter as it will go, and one
// press lets them in and sends it.
//
// The client opens the letter's link on their own device. Nobody is signed in
// there, so the page asks them to, and brings them back to their event and to
// nowhere else: its phases, its room, and a place to ask the venue for
// something, which they do.
//
// It ends by reading back through the API: who is let in, by whom, and that
// they have come; one letter at the mail provider, to the client; and the
// client's own request. How the sign-in itself is made is the provider's, and
// planted here, as in every journey.
//
// The count that is scored is the office's, from the first screen. What the job
// costs from the proposal, where the office stands when the client has paid, is
// held beside it by the same counter. What the client does is counted for
// nobody.
// ---------------------------------------------------------------------------

test("job 21: a client is let in to their event with two presses on their proposal, and comes by the one letter and asks for something", async ({ browser, context, page }, testInfo) => {
  const { letAClientIn, people, venue, whoDoes } = await journeyStack();
  const { bookingId, eventId, roomName, title } = letAClientIn.dinner;
  const { email, name } = whoDoes.job21Client;
  const eventPage = `/events/${eventId}`;

  // Before: nobody on the client's side can open the page, and the venue knows who the client is.
  const admin = await asMemberOfStaff(people.admin);
  expect(await readWhoCanOpen(admin, eventId)).toMatchObject({ mayChange: true, participants: [], candidates: [{ email, name, from: "accepted_proposal" }] });
  const mailBefore = (await messagesHandedToTheMailProvider()).length;

  // The office.
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job21);
  await landAfterSignIn(page, "/dashboard");
  // Click 1: the menu. Click 2: the proposals. Click 3: the one this client accepted.
  const menu = page.getByRole("navigation", { name: "Staff dashboard" });
  await menu.getByRole("button", { name: "More", exact: true }).click();
  await menu.getByRole("button", { name: "Proposals", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(`^${exactly(title)}, `, "u") }).click();
  const toTheirPage = page.getByRole("link", { name: "Let them in, or see who can open it", exact: true });
  await expect(toTheirPage).toBeVisible();
  const onTheProposal = await settledHands(context);
  // Click 4: the line that leads to the client's own page.
  await toTheirPage.click();
  await expect(page).toHaveURL((url) => url.pathname === `/ops/events/${eventId}`);
  const panel = page.getByRole("region", { name: "The client’s own page", exact: true });
  const form = panel.getByRole("form", { name: `Let ${name} in to this event’s page`, exact: true });
  // Filled in from the venue's records, with the letter as it will go: nothing is typed.
  await expect(form.getByLabel("Their name", { exact: true })).toHaveValue(name);
  await expect(form.getByLabel("Their email address", { exact: true })).toHaveValue(email);
  const subject = `Your event at ${venue.name}: ${title}`;
  const words = [
    "Dear Greta,",
    `${venue.name} has opened a page for your event, ${title}, on Saturday 27 September 2031.`,
    "On it you can see the times and rooms, and ask the venue for something.",
    `The page opens for you when you sign in with this address: ${email}. If you have no account yet, you can make one there with the same address.`,
    whoDoes.job21.name,
  ];
  const letter = form.getByRole("region", { name: "The letter they get", exact: true });
  for (const line of [email, subject, ...words]) await expect(letter).toContainText(line);
  // Click 5: they are let in, and the letter goes.
  await form.getByRole("button", { name: "Let them in and send the letter", exact: true }).click();
  await expect(panel.getByText(/^Can open the event’s page\. The letter went.*\. They have not opened the page yet\.$/u)).toBeVisible();
  await expect(form).toHaveCount(0);

  // One message at the mail provider: to the client, in the venue's name, under the key of the one row, as it was read.
  const letIn = await readWhoCanOpen(admin, eventId);
  if (!letIn.mayChange) throw new Error("The venue's admin may let people in");
  const [row, ...others] = letIn.participants;
  expect(others).toEqual([]);
  expect(row).toMatchObject({ email, name, takenUp: false, addedByName: whoDoes.job21.name, letter: { state: "sent" } });
  const handed = (await messagesHandedToTheMailProvider()).slice(mailBefore);
  expect(handed).toEqual([expect.objectContaining({
    to: email, subject, from: expect.stringMatching(new RegExp(`^${exactly(venue.name)} <[^<>]+>$`, "u")), key: `event-invitation:${row?.id ?? ""}`,
  })]);
  const html = z.string().parse(handed[0]?.html);
  for (const line of words) expect(html).toContain(line);
  // Its one link is the page's plain address.
  const links = [...html.matchAll(/href="([^"]+)"/gu)].map((found) => found[1] ?? "").filter((href) => href.startsWith(WEB_ORIGIN));
  expect(new Set(links)).toEqual(new Set([`${WEB_ORIGIN}${eventPage}`]));
  const link = links[0] ?? "";

  // The client opens it where nobody is signed in: they are asked to sign in, and to come back to this event.
  const firstVisit = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: venue.timeZone });
  await countHands(firstVisit, WEB_ORIGIN);
  await signedOut(firstVisit);
  const asked = await firstVisit.newPage();
  await asked.goto(link);
  await expect(asked).toHaveURL((url) => url.pathname === "/login" && url.searchParams.get("returnTo") === eventPage);
  const backTo = new URL(asked.url()).searchParams.get("returnTo") ?? "";
  await firstVisit.close();

  // Signed in with the address the letter went to, the page they are brought back to is their event.
  const theirs = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: venue.timeZone });
  await countHands(theirs, WEB_ORIGIN);
  await signIn(theirs, whoDoes.job21Client);
  const own = await theirs.newPage();
  await own.goto(backTo);
  await expect(own.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
  // They ask for something, long before the day: ten chairs, for the room they have.
  const requests = own.getByRole("region", { name: "Questions for the venue", exact: true });
  await requests.getByRole("button", { name: "Ask for something", exact: true }).click();
  const wish = requests.getByRole("form", { name: "Ask the venue for something", exact: true });
  await wish.getByLabel("How many", { exact: true }).fill("10");
  await wish.getByRole("button", { name: "Send it", exact: true }).click();
  await expect(requests.getByRole("list", { name: "Your requests", exact: true }).getByRole("listitem").filter({ hasText: roomName })).toHaveCount(1);
  await expect(wish).toHaveCount(0);
  await theirs.close();

  // Read back: they have come, and the venue holds what they asked for.
  const came = await readWhoCanOpen(admin, eventId);
  expect(came.mayChange && came.participants.map((one) => ({ id: one.id, takenUp: one.takenUp }))).toEqual([{ id: row?.id, takenUp: true }]);
  const client = await asTheClient(whoDoes.job21Client);
  expect(await readTheirRequests(client, eventId)).toEqual([expect.objectContaining({ bookingId, kind: "chairs", quantity: 10, state: "sent", ownerName: null })]);
  await client.dispose();
  await admin.dispose();
  // Opening the page, signing in and asking sent nobody another letter.
  expect((await messagesHandedToTheMailProvider()).slice(mailBefore)).toHaveLength(1);

  // The office's whole path, and what it is from the proposal.
  expect(await settledHands(context)).toEqual({ clicks: 5, fields: 0, left: [] });
  expect(onTheProposal).toEqual({ clicks: 3, fields: 0, left: [] });
  await expectInsideTarget(context, testInfo, targetFor(21));
});
