import { expect, test, type Locator, type Page } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget, settledHands } from "./support/hands.js";
import { judgeHands } from "./support/scoreboard.js";
import {
  asMemberOfStaff, asTheClient, askTheHouse, exactly, journeyStack, landAfterSignIn, readRequestsWaiting, readTheirRequests, readWhatTheyAreTold, signIn,
} from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 18: answer a client's request. It has two legs, and both must pass.
//
// The client is at their dinner and asks the house for something on their own
// event page (here through the API, as themselves: what they do is not what is
// counted).
//
// The office lands on the Enquiries desk, whose first screen says that one
// request waits. That line leads to the request itself on the Day Board, with
// the cursor in its answer; the words are typed, and Done sends them with how
// it finished.
//
// A hallkeeper lands on the Day Board: the room's slot, the answer's field, the
// words, and how it finished. This one could not be done, which is when the
// words matter most.
//
// Each leg's hands are counted by themselves against the target; the office's,
// which begin furthest from the request, are the job's row. Each ends by
// reading the request back as the client: the words, how it finished and who
// had it, and before that that nobody had it.
//
// The dinner is on the stack's own today, and the browser keeps the real clock.
// ---------------------------------------------------------------------------

/** The two asks, as their cards say them. */
const CHAIRS = "Chairs × 10";
const WARMTH = "Room temperature";
const DONE = "They are at your table now, and two spare by the door.";
const COULD_NOT = "The heating is on a timer until ten, so we have opened the side doors instead.";

test("job 18: a client's request is answered in words, in three presses from the first screen, by the office and by a hallkeeper", async ({ browser, context, page }, testInfo) => {
  const { answerAClient, people, today, venue, whoDoes } = await journeyStack();
  const { eventId } = answerAClient;
  const dinner = today.confirmed;
  const client = await asTheClient(people.client);
  const admin = await asMemberOfStaff(people.admin);
  // One request's card on the slot: its answer's field, and how it finished.
  const card = (board: Page, asked: string): Locator =>
    board.getByRole("region", { name: `Requests for ${dinner.roomName}`, exact: true }).getByRole("listitem")
      .filter({ hasText: asked, has: board.getByRole("group", { name: "Finish it as" }) });
  // Once the answer is on record the card goes; until then it says that the press is on its way.
  const answered = async (board: Page, asked: string): Promise<void> => {
    await expect(board.getByRole("region", { name: `Requests for ${dinner.roomName}`, exact: true }).getByRole("listitem").filter({ hasText: asked })).toHaveCount(0);
  };
  const field = (board: Page, asked: string): Locator => card(board, asked).getByLabel("Reply to the client", { exact: true });
  const finish = (board: Page, asked: string, how: string): Locator =>
    card(board, asked).getByRole("group", { name: "Finish it as" }).getByRole("button", { name: how, exact: true });

  // The client asks, and reads that nobody has it yet.
  const chairs = await askTheHouse(client, eventId, {
    bookingId: dinner.bookingId, kind: "chairs", quantity: 10, urgency: "soon", detail: "Ten more for the top table, please.",
  });
  expect(await readTheirRequests(client, eventId)).toEqual([expect.objectContaining({ id: chairs.id, state: "sent", outcome: null, ownerName: null })]);
  expect(await readRequestsWaiting(admin)).toBe(1);

  // The office.
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job18);
  await landAfterSignIn(page, "/dashboard");
  // Click 1: the line that says one waits. The Day Board opens on it, with the cursor in the answer.
  await page.getByRole("link", { name: "1 request waiting: open it on the Day Board", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/hallkeeper/today" && !url.searchParams.has("request"));
  await expect(field(page, CHAIRS)).toBeFocused();
  await expect(card(page, CHAIRS)).toContainText("Ten more for the top table, please.");
  // Typed field 1: the words for the client.
  await page.keyboard.type(DONE);
  // Click 2: how it finished, which sends them.
  await finish(page, CHAIRS, "Done").click();
  await answered(page, CHAIRS);

  // Read back as the client: it is done, in those words, and whose hands it was in.
  expect(await readTheirRequests(client, eventId)).toEqual([
    expect.objectContaining({ id: chairs.id, state: "resolved", outcome: "done", outcomeNote: DONE, ownerUserId: whoDoes.job18.id, ownerName: whoDoes.job18.name }),
  ]);
  const said = async (threadId: string | null): Promise<readonly string[]> =>
    (await readWhatTheyAreTold(client, eventId)).filter((message) => message.threadId === threadId && message.kind === "system").map((message) => message.body);
  expect(await said(chairs.threadId)).toEqual([`Done: ${DONE}`]);
  expect(await readRequestsWaiting(admin)).toBe(0);

  // The second one, for the hallkeeper.
  const warmth = await askTheHouse(client, eventId, {
    bookingId: dinner.bookingId, kind: "temperature", quantity: null, urgency: "now", detail: "It is very warm by the stage.",
  });
  const theirs = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: venue.timeZone });
  await countHands(theirs, WEB_ORIGIN);
  await signIn(theirs, whoDoes.job18Hallkeeper);
  const board = await theirs.newPage();
  await landAfterSignIn(board, "/hallkeeper/today");
  // Click 1: the room's slot.
  await board.getByRole("region", { name: dinner.roomName, exact: true })
    .getByRole("button", { name: new RegExp(`^${exactly(dinner.title)}, `, "u") }).click();
  // Click 2: the answer's field. Typed field 1: the words.
  await field(board, WARMTH).click();
  await board.keyboard.type(COULD_NOT);
  // Click 3: how it finished.
  await finish(board, WARMTH, "Could not").click();
  await answered(board, WARMTH);

  // Read back as the client: both are answered, each by whoever answered it and in their own words.
  const both = await readTheirRequests(client, eventId);
  expect(both.map(({ id, state, outcome, outcomeNote, ownerName }) => ({ id, state, outcome, outcomeNote, ownerName })).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
    { id: chairs.id, state: "resolved", outcome: "done", outcomeNote: DONE, ownerName: whoDoes.job18.name },
    { id: warmth.id, state: "resolved", outcome: "not_possible", outcomeNote: COULD_NOT, ownerName: whoDoes.job18Hallkeeper.name },
  ].sort((a, b) => a.id.localeCompare(b.id)));
  expect((await said(warmth.threadId)).filter((words) => words.endsWith(`: ${COULD_NOT}`))).toHaveLength(1);
  expect(await readRequestsWaiting(admin)).toBe(0);
  await client.dispose();
  await admin.dispose();

  expect(judgeHands(await settledHands(theirs), targetFor(18)).reasons, "the hallkeeper's leg is inside the target").toEqual([]);
  await theirs.close();
  await expectInsideTarget(context, testInfo, targetFor(18));
});
