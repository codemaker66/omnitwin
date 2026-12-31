import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";
import { API_ORIGIN, WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import {
  asMemberOfStaff, countQuestions, exactly, journeyStack, landAfterSignIn, messagesHandedToTheMailProvider, pounds, readDealStage, readEnquiries,
  readLatestVersion, readProposalLetters, readProposalsFor, signedOut, signIn,
} from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 6: build a proposal and send it.
//
// Ailsa Renwick asked this morning for a proposal for a wedding in the Garden
// Room. Whoever does the enquiries presses her name in the list on the first
// screen after sign-in, and Write the proposal. The venue has one template for
// a wedding in that room, so the proposal is there: its words, priced from the
// venue's list for her guests, saved as version 1, with the question whether
// to send it to her, the letter under it and what it comes to beside it. The
// third press sends it.
//
// It ends by reading the proposal, its letter, its deal and the enquiry back
// through the API as the venue's admin; by asking the stand-in mail provider
// what it was handed, one message, to her, in the venue's name; and by opening
// that message's own link as she would. The link is a secret between the
// letter and its reader: nothing that the office's browser was told has it.
// ---------------------------------------------------------------------------

/** Everything the API and the console tell this page, as text, from before its first screen. */
function overhear(page: Page): () => Promise<string> {
  const heard: Promise<string>[] = [];
  page.on("response", (response) => { if (new URL(response.url()).origin === API_ORIGIN) heard.push(response.text().catch(() => "")); });
  page.on("console", (message) => { heard.push(Promise.resolve(message.text())); });
  return async () => [...await Promise.all(heard), page.url(), await page.content()].join("\n");
}

test("job 6: a proposal is written, priced and sent with three presses on its enquiry, and the client gets it once", async ({ browser, context, page }, testInfo) => {
  const { people, venue, whoDoes, writeAProposal } = await journeyStack();
  const { date, email, enquiryId, guests, lines, name, room, template, totalMinor } = writeAProposal;
  const admin = await asMemberOfStaff(people.admin);
  expect(await readProposalsFor(admin, enquiryId)).toEqual([]);
  const mailBefore = (await messagesHandedToTheMailProvider()).length;

  const questionsAsked = countQuestions(page);
  const toldTheOffice = overhear(page);
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job6);
  await landAfterSignIn(page, "/dashboard");

  // Click 1: her name, in the list. The way to her proposal stands under it, in sight.
  await page.getByRole("button", { name: new RegExp(`^${exactly(name)},`, "u") }).click();
  const write = page.getByRole("region", { name, exact: true }).getByRole("button", { name: "Write the proposal", exact: true });
  await expect(write).toBeInViewport({ ratio: 1 });

  // Click 2: Write the proposal. It is started, priced and saved by itself, and the question to send it stands open.
  await write.click();
  const question = page.getByRole("group", { name: `Send version 1 to ${name}?`, exact: true });
  await expect(question.getByRole("button", { name: "Send it by email", exact: true })).toBeVisible();
  await expect(page.getByText(`Started from ${template.name} and saved as version 1. Nothing has gone to the client.`, { exact: true })).toBeVisible();
  expect((await messagesHandedToTheMailProvider()).slice(mailBefore), "nothing goes without a press that names her").toEqual([]);
  // What she will read, at a glance, and the letter as it will go.
  for (const [what, words] of [["Room", room.name], ["Date", "Saturday 25 October 2031"], ["Guests", String(guests)], ["Comes to", pounds(totalMinor)]] as const) {
    await expect(question.getByRole("term").filter({ hasText: what }).locator("xpath=following-sibling::dd")).toHaveText(words);
  }
  for (const line of ["Dear Ailsa,", template.message]) await expect(question).toContainText(line);
  // The address says which proposal it is, and nothing of where it came from.
  const proposalId = z.uuid().parse(new URL(page.url()).searchParams.get("proposal"));
  expect([...new URL(page.url()).searchParams.keys()].sort()).toEqual(["proposal", "view"]);

  // Click 3: Send it by email. The page says that it went, and to whom.
  await question.getByRole("button", { name: "Send it by email", exact: true }).click();
  await expect(page.getByText(`Emailed to ${email}`, { exact: false }).first()).toBeVisible();
  await expect(question).toHaveCount(0);
  questionsAsked(6);

  // Read back as a second member of staff: one proposal for the enquiry, sent; its version as the template has it, for
  // her day and guests, and its total the price list's own, to the penny.
  const [proposal, ...others] = await readProposalsFor(admin, enquiryId);
  expect(others).toEqual([]);
  expect(proposal).toMatchObject({ id: proposalId, status: "sent", currentVersion: 1 });
  const { version, payload } = await readLatestVersion(admin, proposalId);
  expect(version).toBe(1);
  expect(payload).toMatchObject({
    clientMessage: template.message, facts: { eventDate: date, guestCount: guests, occasion: "wedding", roomName: room.name },
    quote: { currency: "GBP", totalMinor, lineItems: lines.map((line) => ({ ...line, lineTotalMinor: line.quantity * line.unitAmountMinor })) },
  });
  // The deal says that its proposal is with her, and the enquiry has its answer, from whoever pressed. Its status has not moved.
  expect(await readDealStage(admin, z.uuid().parse(proposal?.opportunityId))).toBe("proposal_sent");
  const enquiry = (await readEnquiries(admin, venue.id)).find((one) => one.id === enquiryId);
  expect(enquiry).toMatchObject({ state: "submitted", firstResponseChannel: "proposal", firstResponseBy: whoDoes.job6.id });

  // One message at the mail provider: to her, in the venue's name, under the letter's own key, with the template's words.
  const { emails } = await readProposalLetters(admin, proposalId);
  expect(emails).toEqual([expect.objectContaining({
    to: email, version: 1, sentBy: { id: whoDoes.job6.id, name: whoDoes.job6.name }, email: expect.objectContaining({ state: "sent" }), openedAt: null,
  })]);
  const handed = (await messagesHandedToTheMailProvider()).slice(mailBefore);
  expect(handed).toEqual([expect.objectContaining({
    to: email, subject: `Your proposal from ${venue.name}: ${proposal?.title ?? ""}`, from: expect.stringMatching(new RegExp(`^${exactly(venue.name)} <[^<>]+>$`, "u")),
    key: `proposal-emailed:${proposalId}:${emails[0]?.id ?? ""}:1`,
  })]);
  const html = z.string().parse(handed[0]?.html);
  expect(html).toContain(template.message);

  // Its one link is her own. Nothing that the office's browser was told, shown or left in its log has it.
  const links = new Set([...html.matchAll(/href="([^"]+)"/gu)].map((found) => found[1] ?? "").filter((href) => href.startsWith(WEB_ORIGIN)));
  expect(links.size).toBe(1);
  const link = [...links][0] ?? "";
  const secret = /\/proposal-share\/([\w-]{20,})$/u.exec(link)?.[1] ?? "";
  expect(secret, "the letter's link ends in its secret").not.toBe("");
  expect((await toldTheOffice()).includes(secret), "the letter's link is told to nobody but its reader").toBe(false);

  // She opens it, with no account: it is her proposal, at that total.
  const theirs = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: venue.timeZone });
  await countHands(theirs, WEB_ORIGIN);
  await signedOut(theirs);
  const own = await theirs.newPage();
  await own.goto(link);
  await expect(own.getByTestId("proposal-total")).toContainText(pounds(totalMinor));
  await expect(own.getByText(template.message, { exact: true })).toBeVisible();
  await theirs.close();
  await admin.dispose();
  expect((await messagesHandedToTheMailProvider()).slice(mailBefore), "reading it sent nobody another").toHaveLength(1);

  await expectInsideTarget(context, testInfo, targetFor(6));
});
