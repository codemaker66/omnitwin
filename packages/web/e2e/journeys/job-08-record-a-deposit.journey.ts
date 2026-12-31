import { expect, test, type Locator } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import {
  answerForTheCardProvider, asMemberOfStaff, countDepositsNotOnRecord, countQuestions, exactly, journeyStack, landAfterSignIn, pounds, readDeposits, readPayments,
  readPaymentsOnTheLink, signIn,
} from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 8: record a deposit. It has two legs, and both must pass.
//
// By card, nobody at the venue does anything: the client opens their link, pays
// on the card provider's page (a stand-in on this machine that takes no card)
// and comes back, and the deposit is on record as paid.
//
// By hand, the money came to the bank. The first screen after sign-in says how
// many deposits are not on record; that line leads to the proposals they are
// for, the proposal pressed opens with the payment written out as it is most
// likely to be, and one press records it: three presses, and nothing typed.
//
// The staff's hands are counted over both legs. It ends by reading both
// deposits back through the API as the venue's admin, and the second as the
// client's own link is given it.
// ---------------------------------------------------------------------------

test("job 8: a deposit paid by card records itself, and one paid to the bank is three presses from the first screen", async ({ browser, context, page }, testInfo) => {
  const { people, recordADeposit, venue, whoDoes } = await journeyStack();
  const { byCard, byHand } = recordADeposit;
  const admin = await asMemberOfStaff(people.admin);
  // As the venue stands now: a client who accepted in another journey since the stack was started has no deposit on record either.
  const notOnRecord = await countDepositsNotOnRecord(admin);
  expect(notOnRecord).toBeGreaterThanOrEqual(recordADeposit.notOnRecord);
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job8);
  const questionsAsked = countQuestions(page);

  // By card: the client, on their own device, with the link they were sent.
  const theirs = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: venue.timeZone });
  await countHands(theirs, WEB_ORIGIN);
  await answerForTheCardProvider(theirs);
  const client = await theirs.newPage();
  await client.goto(`/proposal-share/${byCard.linkToken}`);
  const deposit = client.getByRole("region", { name: "Your deposit", exact: true });
  await expect(deposit).toContainText(`A deposit of ${pounds(byCard.amountMinor)}, 25% of the ${pounds(byCard.acceptedTotalMinor)} you accepted in version 1.`);
  await deposit.getByRole("button", { name: `Pay ${pounds(byCard.amountMinor)}`, exact: true }).click();
  await expect(client).toHaveURL(/^https:\/\/checkout\.stripe\.com\//u);
  await client.getByRole("button", { name: `Pay ${pounds(byCard.amountMinor)}`, exact: true }).click();
  // Back on their proposal: it is paid, and cannot be paid again.
  await expect(client).toHaveURL((url) => url.origin === WEB_ORIGIN && url.pathname === `/proposal-share/${byCard.linkToken}`);
  await expect(deposit.getByText(new RegExp(`^${exactly(pounds(byCard.amountMinor))} paid on `, "u"))).toBeVisible();
  await expect(deposit.getByRole("button", { name: /^Pay /u })).toHaveCount(0);
  await theirs.close();

  // By hand. The first screen counts one deposit fewer, and nobody at the venue has pressed anything.
  await landAfterSignIn(page, "/dashboard");
  // Click 1: the line that says how many are not on record.
  await page.getByRole("link", { name: `${String(notOnRecord - 1)} deposits not on record: show them on the Proposals desk`, exact: true }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("view") === "proposals");
  const row = (title: string): Locator => page.getByRole("button", { name: new RegExp(`^${exactly(title)}, `, "u") });
  await expect(row(byHand.title)).toBeVisible();
  await expect(row(byCard.title)).toHaveCount(0);
  // Click 2: the proposal the money is for.
  await row(byHand.title).click();
  const payments = page.getByRole("region", { name: "Payments the venue took itself", exact: true });
  await expect(payments.getByLabel("Amount in pounds", { exact: true })).toHaveValue((byHand.amountMinor / 100).toFixed(2));
  await expect(payments.getByLabel("Bank transfer", { exact: true })).toBeChecked();
  // Click 3: record it. The desk says so, and whose word it is.
  await payments.getByRole("button", { name: `Record ${pounds(byHand.amountMinor)} received`, exact: true }).click();
  await expect(payments.getByText(`${pounds(byHand.amountMinor)} received is on record.`, { exact: true })).toBeVisible();
  await expect(payments.getByText(`The venue holds ${pounds(byHand.amountMinor)} of the ${pounds(byHand.acceptedTotalMinor)} accepted.`, { exact: true })).toBeVisible();
  questionsAsked(8);

  // Read back as a second member of staff: the deposit paid by card, with nothing written down by hand beside it,
  const cardRequests = (await readDeposits(admin, byCard.proposalId)).requests;
  expect(cardRequests.map(({ id, state, amountMinor }) => ({ id, state, amountMinor }))).toEqual([{ id: byCard.requestId, state: "paid", amountMinor: byCard.amountMinor }]);
  expect((await readPayments(admin, byCard.proposalId)).payments).toEqual([]);
  // and the one paid to the bank: one payment, for that deposit, that day, in the name of whoever pressed.
  const stored = await readPayments(admin, byHand.proposalId);
  await admin.dispose();
  expect(stored.payments).toEqual([expect.objectContaining({
    direction: "received", amountMinor: byHand.amountMinor, currency: "GBP", method: "bank_transfer", paidOn: stored.today,
    depositRequestId: byHand.requestId, recordedBy: whoDoes.job8.name, takenBack: null,
  })]);
  expect(stored.heldMinor).toBe(byHand.amountMinor);
  // The client's link shows the money and the day, and not who wrote it down.
  const onTheLink = await readPaymentsOnTheLink(byHand.linkToken);
  expect(onTheLink.payments).toEqual([
    { direction: "received", amountMinor: byHand.amountMinor, currency: "GBP", method: "bank_transfer", paidOn: stored.today, depositRequestId: byHand.requestId, correctedOn: null },
  ]);

  await expectInsideTarget(context, testInfo, targetFor(8));
});
