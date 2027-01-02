import { expect, test } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import {
  asMemberOfStaff, journeyStack, landAfterSignIn, messagesHandedToTheMailProvider, readEnquiries, readReplies, signIn,
} from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 2: reply to an enquiry from the website.
//
// Isla Marchbank asked yesterday about a wedding on a day when the room she
// wants is taken. Whoever does the enquiries presses her name in the list on
// the first screen after sign-in, reads the letter that is already written,
// and presses Send. The letter says what the Diary has on that day: that her
// room is booked, not by whom, and which other room is free, though not held.
//
// It ends by reading the letter and the enquiry back through the API as the
// venue's admin, and by asking the stand-in mail provider what it was handed:
// one message, to her, in the venue's name, with the words that were read.
// ---------------------------------------------------------------------------

const SUBJECT = "Your enquiry to Journey House, Saturday 14 June 2031";
const LETTER = [
  "Dear Isla,",
  "Thank you for your enquiry about a wedding at Journey House on Saturday 14 June 2031, for 90 guests in the Assembly Hall.",
  "As I write, the Assembly Hall already has a booking that day. The Library is free that day. I have not held it for you: tell me if you would like me to.",
  "Would another of our rooms suit you, or would you rather look at another date?",
  "Kind regards,",
  "Morag Manager\nJourney House",
].join("\n\n");

test("job 2: an enquiry is answered in two presses, with a letter already written, and she gets it once", async ({ context, page }, testInfo) => {
  const { people, replyToAnEnquiry, venue } = await journeyStack();
  const { email, enquiryId, name } = replyToAnEnquiry;
  const mailBefore = (await messagesHandedToTheMailProvider()).length;
  await countHands(context, WEB_ORIGIN);
  // Not sales: jobs 1, 3 and 8 are theirs, and the API answers each person a hundred questions a minute.
  await signIn(context, people.manager);
  await landAfterSignIn(page, "/dashboard");

  // Click 1: her name, in the list. The letter is there to be read, and nothing is typed.
  await page.getByRole("button", { name: new RegExp(`^${name},`, "u") }).click();
  const reply = page.getByRole("region", { name: "Reply", exact: true });
  await expect(reply.getByLabel("Letter", { exact: true })).toHaveValue(LETTER);
  await expect(reply.getByLabel("Subject", { exact: true })).toHaveValue(SUBJECT);
  await expect(reply.getByText(email, { exact: true })).toBeVisible();

  // Click 2: Send reply. The page says that it went, and to whom.
  await reply.getByRole("button", { name: "Send reply", exact: true }).click();
  await expect(reply.getByText(`Sent to ${email}`, { exact: false })).toBeVisible();
  await expect(reply.getByRole("button", { name: "Send reply", exact: true })).toHaveCount(0);

  // Read back as a second member of staff: the letter, who sent it, and the enquiry's first reply. Its status has not moved.
  const admin = await asMemberOfStaff(people.admin);
  const { replies } = await readReplies(admin, enquiryId);
  const enquiry = (await readEnquiries(admin, venue.id)).find((each) => each.id === enquiryId);
  await admin.dispose();
  expect(replies).toEqual([expect.objectContaining({
    to: email, subject: SUBJECT, body: LETTER, sentBy: { id: people.manager.id, name: people.manager.name }, email: expect.objectContaining({ state: "sent" }),
  })]);
  expect(enquiry).toMatchObject({ state: "submitted", firstResponseChannel: "email", firstResponseBy: people.manager.id });

  // One message at the mail provider: to her, in the venue's name, under the letter's own key, with every line of it.
  const handed = (await messagesHandedToTheMailProvider()).slice(mailBefore);
  expect(handed).toEqual([expect.objectContaining({
    to: email, subject: SUBJECT, from: expect.stringMatching(new RegExp(`^${venue.name} <[^<>]+>$`, "u")), key: `enquiry-reply:${enquiryId}:${replies[0]?.id ?? ""}`,
  })]);
  for (const line of LETTER.split("\n").filter((each) => each !== "")) expect(handed[0]?.html).toContain(line);

  await expectInsideTarget(context, testInfo, targetFor(2));
});
