import { expect, test, type Locator } from "@playwright/test";
import { CONTRACT_CONSENT_STATEMENT } from "@omnitwin/types";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import {
  asMemberOfStaff, countQuestions, exactly, journeyStack, landAfterSignIn, readAgreement, readAgreementOnTheLink, readAgreementVersions, signIn,
} from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 7: record a signed agreement. It has two legs, and both must pass.
//
// When the client signs, nobody at the venue does anything: the client accepts
// the proposal on their link, the agreement is there at once from the venue's
// own terms, and they sign it on the same page.
//
// By hand, the agreement came back signed on paper. The first screen after
// sign-in says how many are not signed; that line leads to the proposals they
// are for, the proposal pressed opens with the signature written out as it is
// most likely to be, and one press records it: three presses, nothing typed.
//
// The staff's hands are counted over both legs. It ends by reading both
// agreements back through the API as the venue's admin, and the second as the
// client's own link is given it.
//
// The manager does it, as anybody on the commercial team may: the README says
// why the desk's jobs are shared out.
// ---------------------------------------------------------------------------

/** A day as the desk's buttons write one of this year: "26 December". */
const dayAndMonth = (day: string): string =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

test("job 7: an agreement signed on the client's link records itself, and one signed on paper is three presses from the first screen", async ({ browser, context, page }, testInfo) => {
  const { people, recordAnAgreement, venue, whoDoes } = await journeyStack();
  const { onTheLink, onPaper, terms, notSigned } = recordAnAgreement;
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job7);
  const questionsAsked = countQuestions(page);

  // On the link: the client, on their own device, with the link they were sent.
  const theirs = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: venue.timeZone });
  await countHands(theirs, WEB_ORIGIN);
  const client = await theirs.newPage();
  await client.goto(`/proposal-share/${onTheLink.linkToken}`);
  const decision = client.getByRole("region", { name: "Your decision", exact: true });
  await decision.getByLabel("Your name", { exact: true }).fill(onTheLink.clientName);
  await decision.getByRole("button", { name: "Accept version 1", exact: true }).click();
  // The agreement is on the same page, in the venue's own terms, before anybody at the venue has pressed anything.
  const agreement = client.getByRole("region", { name: "Your contract", exact: true });
  for (const line of terms.split("\n")) await expect(agreement).toContainText(line);
  await agreement.getByLabel("Your full name", { exact: true }).fill(onTheLink.clientName);
  await agreement.getByRole("checkbox", { name: CONTRACT_CONSENT_STATEMENT, exact: true }).check();
  await agreement.getByRole("button", { name: "Sign version 1", exact: true }).click();
  await expect(agreement.getByText(new RegExp(`^Signed by ${exactly(onTheLink.clientName)} on `, "u"))).toBeVisible();
  await expect(agreement.getByRole("button", { name: /^Sign /u })).toHaveCount(0);
  await theirs.close();

  // On paper. The first screen counts it among the ones nobody has signed, and not the one just signed.
  const admin = await asMemberOfStaff(people.admin);
  const { today } = await readAgreement(admin, onPaper.proposalId);
  await landAfterSignIn(page, "/dashboard");
  // Click 1: the line that says how many are not signed.
  await page.getByRole("link", { name: `${String(notSigned)} agreements not signed: show them on the Proposals desk`, exact: true }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("view") === "proposals");
  const row = (title: string): Locator => page.getByRole("button", { name: new RegExp(`^${exactly(title)}, `, "u") });
  await expect(row(onPaper.title)).toBeVisible();
  await expect(row(onTheLink.title)).toHaveCount(0);
  // Click 2: the proposal the signed copy is for.
  await row(onPaper.title).click();
  const signatures = page.getByRole("group", { name: "Signed away from the client’s link", exact: true });
  await expect(signatures.getByLabel("On paper", { exact: true })).toBeChecked();
  await expect(signatures.getByLabel("The day it was signed", { exact: true })).toHaveValue(today);
  await expect(signatures.getByLabel("Who signed it", { exact: true })).toHaveValue(onPaper.clientName);
  // What follows is said above the button, before it is pressed.
  await expect(signatures.getByText(/^Version 1 of the contract then counts as signed\. /u)).toBeVisible();
  // Click 3: record it. The desk says so, and whose word it is.
  const as = `signed on paper on ${dayAndMonth(today)} by ${onPaper.clientName}`;
  await signatures.getByRole("button", { name: `Record it as ${as}`, exact: true }).click();
  await expect(signatures.getByText("It is on record.", { exact: true })).toBeVisible();
  await expect(page.getByText(`S${as.slice(1)}, recorded by the venue.`, { exact: true })).toBeVisible();
  questionsAsked(7);

  // Read back as a second member of staff: the one signed on the link, prepared by nobody, with nothing written down by hand beside it,
  const [version, ...others] = (await readAgreementVersions(admin, onTheLink.proposalId)).versions;
  expect(others).toEqual([]);
  expect(version).toMatchObject({
    version: 1, proposalVersion: 1, createdByLabel: null, document: { client: { name: onTheLink.clientName, email: onTheLink.clientEmail }, terms },
    signature: { signerName: onTheLink.clientName, signerEmail: onTheLink.clientEmail, documentHash: version?.documentHash },
  });
  expect(await readAgreement(admin, onTheLink.proposalId)).toMatchObject({ agreement: { state: "signed", toSign: false }, recorded: [] });
  // and the one signed on paper: one signature, that day, in the name of whoever pressed, and never as the client's own.
  const stored = await readAgreement(admin, onPaper.proposalId);
  const ownSignatures = (await readAgreementVersions(admin, onPaper.proposalId)).versions.map(({ signature }) => signature);
  await admin.dispose();
  expect(stored.agreement).toMatchObject({ state: "recorded", version: 1, signerName: onPaper.clientName, signedOn: today, how: "paper", toSign: false });
  expect(stored.recorded).toEqual([expect.objectContaining({
    contractVersion: 1, signerName: onPaper.clientName, how: "paper", signedOn: today, note: null, recordedBy: whoDoes.job7.name, takenBack: null,
  })]);
  expect(ownSignatures).toEqual([null]);
  // The client's link says how and when, and not who wrote it down.
  expect(await readAgreementOnTheLink(onPaper.linkToken)).toEqual({
    recorded: { contractVersion: 1, signerName: onPaper.clientName, how: "paper", signedOn: today },
  });

  await expectInsideTarget(context, testInfo, targetFor(7));
});
