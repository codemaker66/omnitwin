import { expect, test } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import {
  asMemberOfStaff, exactly, journeyStack, landAfterSignIn, messagesHandedToTheMailProvider, readNotesOn, signIn,
} from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 11: log a call or a note.
//
// Somebody the venue knows rings. Whoever answers has nothing of theirs open:
// they press "Write down" in the header of the first screen after sign-in and
// write one line, as on the pad by the phone. Whom it is about is found from
// the name in it, and stands there with their occasion and its day before
// anything is kept. One more press keeps it.
//
// A colleague then finds the person and reads the note on their page, in a
// browser of their own whose presses are not counted. It ends by reading the
// note back through the API as the venue's admin, and by asking the stand-in
// mail provider what it was handed: a note is sent to nobody.
//
// The words are watched on their way too: none of them is ever in an address.
// ---------------------------------------------------------------------------

test("job 11: a call is written down from the first screen, and a colleague reads it on the client's page", async ({ browser, context, page }, testInfo) => {
  const { people, venue, whoDoes, writeANote } = await journeyStack();
  const { contactId, deal, name, namesake } = writeANote;
  const words = `${name} rang, wants 120 chairs not 100, ring back Friday`;
  const mailBefore = (await messagesHandedToTheMailProvider()).length;
  const addresses: string[] = [];
  context.on("request", (request) => { addresses.push(decodeURIComponent(request.url())); });
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job11);
  await landAfterSignIn(page, "/dashboard");

  // Click 1: Write down, beside Find. The cursor is in the one field.
  await page.getByRole("button", { name: "Write down", exact: true }).click();
  const box = page.getByRole("dialog", { name: "Write down", exact: true });
  await expect(box.getByLabel("A call or a note", { exact: true })).toBeFocused();
  // Typed field 1: the note, as it is said.
  await page.keyboard.type(words);

  // Whom it is about, with enough to tell them from anybody else, and that it was a call, with nothing more pressed.
  await expect(box.getByText(name, { exact: true })).toBeVisible();
  await expect(box.getByText("wedding, Saturday 12 June 2032", { exact: true })).toBeVisible();
  await expect(box.getByText(namesake.name)).toHaveCount(0);
  await expect(box.getByRole("radio", { name: "They rang us", exact: true })).toBeChecked();
  await expect(box.getByText(`This counts as being in touch with ${name}.`, { exact: true })).toBeVisible();

  // Click 2: the button that says where it goes.
  await box.getByRole("button", { name: `Keep on ${name}’s record and deal`, exact: true }).click();
  await expect(page.getByText(`Kept on ${name}’s record and deal.`, { exact: false })).toBeVisible();
  await expect(box).toHaveCount(0);
  expect(addresses.filter((address) => /murray|120 chairs/iu.test(address))).toEqual([]);

  // A colleague, who finds the client by name and reads it on their page.
  const theirs = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block" });
  try {
    await countHands(theirs, WEB_ORIGIN);
    await signIn(theirs, whoDoes.job11Colleague);
    const desk = await theirs.newPage();
    await landAfterSignIn(desk, "/dashboard");
    await desk.getByRole("button", { name: "Find", exact: true }).click();
    await desk.keyboard.type(name);
    await desk.getByRole("option", { name: new RegExp(`^${exactly(name)}, client`, "u") }).click();
    const file = desk.getByRole("region", { name, exact: true });
    const read = file.getByRole("region", { name: "Calls and notes", exact: true }).getByRole("listitem");
    await expect(read).toHaveCount(1);
    await expect(read.getByText("They rang us", { exact: true })).toBeVisible();
    await expect(read.getByText(words, { exact: true })).toBeVisible();
    await expect(read.getByText(new RegExp(`^${exactly(whoDoes.job11.name)}, \\w{3} \\d{1,2} \\w{3,4} \\d{4}, \\d{2}:\\d{2}$`, "u"))).toBeVisible();
    await expect(read.getByText(`On the deal ${deal.title}`, { exact: true })).toBeVisible();
    // Only whoever wrote it can take it back.
    await expect(read.getByRole("button", { name: "Take it back" })).toHaveCount(0);
  } finally {
    await theirs.close();
  }

  // Read back as the venue's admin: one note, holding what was said, of whom, and who wrote it down.
  const admin = await asMemberOfStaff(people.admin);
  const stored = await readNotesOn(admin, venue.id, contactId);
  await admin.dispose();
  expect(stored.older).toBeNull();
  expect(stored.notes).toEqual([expect.objectContaining({ kind: "call", direction: "in", words, author: whoDoes.job11.name })]);
  expect(stored.notes[0]?.links.map((link) => `${link.kind}:${link.id}`)).toEqual([`contact:${contactId}`, `deal:${deal.id}`]);
  // Nobody was written to.
  expect((await messagesHandedToTheMailProvider()).length).toBe(mailBefore);

  await expectInsideTarget(context, testInfo, targetFor(11));
});
