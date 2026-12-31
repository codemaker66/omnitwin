import { expect, test } from "@playwright/test";
import { z } from "zod";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget, settledHands } from "./support/hands.js";
import {
  asMemberOfStaff, exactly, journeyStack, landAfterSignIn, messagesHandedToTheMailProvider, readSupplierPasses, readSupplierPassesToSend, signedOut, signIn,
} from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 15: give a supplier what they need.
//
// A dinner is in nine days, its plan is compiled, and its caterer is on the Day
// Board for it. They are on file, with an address, and have no page yet. The
// first screen says so, and that line opens the event at its supplier passes.
// The sheet stands filled in: the caterer, their part, their arrival, the
// address on file and the email as it will go. One press makes the page and
// sends it, and the board says to whom it went and when.
//
// The caterer opens the letter's link on a device where nobody is signed in,
// and finds their part, their time and their door.
//
// It ends by reading back as somebody else: one letter at the mail provider,
// to that address; one pass, sent, by whom; and a first screen with nothing
// left to say. What the caterer does is counted for nobody.
// ---------------------------------------------------------------------------

test("job 15: a caterer who is due gets their page by one email, from the first screen in three presses, and opens it", async ({ browser, context, page }, testInfo) => {
  const { people, tellASupplier, venue, whoDoes } = await journeyStack();
  const { arrives, dinner, supplier } = tellASupplier;
  const { eventId } = dinner;

  // Before: they are due, and nobody has given them anything.
  const admin = await asMemberOfStaff(people.admin);
  expect(await readSupplierPassesToSend(admin)).toEqual({ events: 1, soonest: eventId });
  expect((await readSupplierPasses(admin, eventId)).passes).toEqual([]);
  const mailBefore = (await messagesHandedToTheMailProvider()).length;

  // The office.
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job15);
  await landAfterSignIn(page, "/dashboard");
  // Click 1: the line about it. The event opens at its supplier passes.
  await page.getByRole("link", { name: "1 event with a supplier's page to send: open it at its supplier passes", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === `/ops/events/${eventId}`);
  const passes = page.getByRole("region", { name: "Supplier passes", exact: true });
  await expect(passes.getByRole("heading", { level: 2, name: "Supplier passes", exact: true })).toBeFocused();
  // Click 2: the sheet. Nothing is typed or chosen: it stands filled in from the venue's records.
  await passes.getByRole("button", { name: "Issue pass", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Issue pass", exact: true });
  await expect(sheet.getByRole("combobox", { name: /^Supplier/u })).toHaveValue(`supplier:${supplier.id}`);
  await expect(sheet.getByRole("checkbox", { name: /^Catering notes/u })).toBeChecked();
  await expect(sheet.getByLabel("On the Day Board", { exact: true }).locator("option:checked")).toHaveText(new RegExp(`${exactly(arrives.at)}, ${exactly(arrives.door)}$`, "u"));
  await expect(sheet.getByText(`Goes to: ${supplier.email}`, { exact: true })).toBeVisible();
  const letter = sheet.getByRole("group", { name: "The email", exact: true });
  for (const said of [dinner.roomName, arrives.at, arrives.door, whoDoes.job15.name]) await expect(letter).toContainText(said);
  // Whose dinner it is stands on no supplier's page.
  await expect(letter).not.toContainText(dinner.title);
  // Click 3: the page is made, and the letter goes.
  await sheet.getByRole("button", { name: "Send pass", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(passes.getByRole("status")).toContainText(new RegExp(`^Sent to ${exactly(supplier.name)} on .+\\.`, "u"));
  const row = passes.getByRole("listitem").filter({ hasText: `Emailed to ${supplier.email} by ${whoDoes.job15.name}.` });
  await expect(row).toContainText(`Sent to ${supplier.name} on `);
  const theOffice = await settledHands(context);

  // One message at the mail provider: to the address on file, in the venue's name, with the words that were read before the press.
  const board = await readSupplierPasses(admin, eventId);
  const [pass, ...others] = board.passes;
  expect(others).toEqual([]);
  expect(pass).toMatchObject({ title: supplier.name, supplierId: supplier.id, live: true, emailed: { to: supplier.email, sentByName: whoDoes.job15.name, email: { state: "sent" } } });
  const handed = (await messagesHandedToTheMailProvider()).slice(mailBefore);
  expect(handed).toEqual([expect.objectContaining({
    to: supplier.email, subject: expect.stringMatching(new RegExp(`^Your brief for .+: ${exactly(venue.name)}$`, "u")),
    from: expect.stringMatching(new RegExp(`^${exactly(venue.name)} <[^<>]+>$`, "u")), key: `supplier-pass-emailed:${pass?.id ?? ""}:${pass?.emailed?.id ?? ""}`,
  })]);
  const html = z.string().parse(handed[0]?.html);
  for (const said of [dinner.roomName, arrives.at, arrives.door]) expect(html).toContain(said);
  expect(html).not.toContain(dinner.title);
  const links = [...html.matchAll(/href="([^"]+)"/gu)].map((found) => found[1] ?? "").filter((href) => href.startsWith(WEB_ORIGIN));
  expect(new Set(links).size).toBe(1);
  const link = links[0] ?? "";
  // The link is the caterer's alone: the office's page and its address hold none of it.
  const token = new URL(link).pathname.split("/").at(-1) ?? "";
  expect(token.length).toBeGreaterThan(30);
  expect(`${page.url()} ${await page.title()} ${await page.content()} ${JSON.stringify(board)}`).not.toContain(token.slice(0, 20));

  // The caterer opens it where nobody is signed in.
  const theirs = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: venue.timeZone });
  await countHands(theirs, WEB_ORIGIN);
  await signedOut(theirs);
  const own = await theirs.newPage();
  await own.goto(link);
  await expect(own.getByRole("heading", { level: 1, name: supplier.name, exact: true })).toBeVisible();
  await expect(own).toHaveURL(link);
  await expect(own.getByRole("main")).toContainText(`Arrive at ${arrives.at}`);
  await expect(own.getByRole("main")).toContainText(arrives.door);
  await expect(own.getByRole("main")).toContainText(dinner.roomName);
  expect(await own.title()).not.toContain(token);
  await theirs.close();

  // Nobody is left without a page, opening it sent nobody another letter, and the desk hears that it was opened.
  expect(await readSupplierPassesToSend(admin)).toEqual({ events: 0, soonest: null });
  expect((await messagesHandedToTheMailProvider()).slice(mailBefore)).toHaveLength(1);
  expect((await readSupplierPasses(admin, eventId)).passes[0]?.openedAt).not.toBeNull();
  await admin.dispose();

  expect(theOffice).toEqual({ clicks: 3, fields: 0, left: [] });
  await expectInsideTarget(context, testInfo, targetFor(15));
});
