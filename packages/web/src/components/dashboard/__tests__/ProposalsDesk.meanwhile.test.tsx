import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import type { ProposalEmailHeldBack } from "@omnitwin/types";
import { forgetWords } from "../proposals/proposal-memory.js";
import {
  CATHERINE, FIONA, GALA, MOIRA, NOW, UNKNOWN, answer, closePage, desk, freshPage, later, letter, open, press, withClient, type DeskApi, type Panel,
} from "../../../test/proposals-desk-api.js";

// ---------------------------------------------------------------------------
// The Proposals desk when something has changed since its page was opened. The
// API answers a press with what is so now and sends nothing; the open question
// says it and leaves one press to go on. Nothing goes by itself.
// ---------------------------------------------------------------------------

let api: DeskApi;
beforeEach(() => { api = freshPage(); });
afterEach(closePage);

/** The question open on the proposal, its letter read. */
async function asked(): Promise<Panel> {
  desk();
  const panel = await open();
  press(panel, "Send to the client…");
  await panel.findByTestId("email-send");
  return panel;
}
const refuse = (body: ProposalEmailHeldBack): void => {
  api.takesPress = () => {
    api.takesPress = null;
    return answer(body, 409);
  };
};
/** What the open question says of the last press. */
const said = async (panel: Panel, words: string): Promise<void> => {
  await waitFor(() => { expect(panel.getByTestId("email-said").textContent).toBe(words); });
};
const NEWER: ProposalEmailHeldBack = {
  code: "PROPOSAL_VERSION_CHANGED", version: 3, mayHaveGone: false, error: "A newer version has been saved since you opened this, so your letter has not gone.",
};
const HERS = letter({ sentBy: MOIRA, email: { state: "sent", sentAt: "2026-10-02T09:12:00.000Z", why: null, canSendAgain: false } });
const SINCE: ProposalEmailHeldBack = {
  code: "PROPOSAL_EMAILED_SINCE", mayHaveGone: false, seen: [HERS.id], error: "This proposal has been emailed to the client since you opened this, so your letter has not gone.",
  since: { id: HERS.id, what: "sent", at: "2026-10-02T09:12:00.000Z", byName: "Moira Reid", version: 2 },
};

describe("a press on a page that something has changed under", () => {
  it("shows the newer version's letter, and the next press sends that one", async () => {
    const panel = await asked();
    refuse(NEWER);
    api.change(GALA, { currentVersion: 3 });
    api.message = "We have moved your table plan.";
    press(panel, "Send it by email");
    await said(panel, "Version 3 has been saved since you opened this. This is the letter now. Nothing has been sent.");
    expect(panel.getByText("Send version 3 to Fiona Baird?")).toBeDefined();
    expect(panel.getByTestId("email-question").textContent).toContain("We have moved your table plan.");
    // The keyboard is in the question, and nothing has gone by itself.
    expect(panel.getByTestId("email-question").contains(document.activeElement)).toBe(true);
    expect(api.presses).toHaveLength(1);
    press(panel, "Send it by email");
    expect(await panel.findByText(/^Emailed to .* version 3\./u)).toBeDefined();
    expect(api.presses[1]).toMatchObject({ version: 3, to: FIONA });
    expect(api.presses[1]?.clientKey).not.toBe(api.presses[0]?.clientKey);
  });

  it("shows no letter and nothing to press until the letter is read again", async () => {
    const panel = await asked();
    refuse(NEWER);
    api.change(GALA, { currentVersion: 3 });
    const reads = later();
    api.readsEmails = reads.answers;
    press(panel, "Send it by email");
    await said(panel, "Version 3 has been saved since you opened this. Nothing has been sent.");
    expect(panel.getByText("Reading the letter…")).toBeDefined();
    expect(panel.queryByText("Read your proposal")).toBeNull();
    expect(panel.queryByTestId("email-send")).toBeNull();
    api.readsEmails = null;
    await reads.settle(answer({ data: api.emails(GALA) }));
    expect(await panel.findByTestId("email-send")).toBeDefined();
  });

  it("shows the client's address now, and the next press goes there", async () => {
    const panel = await asked();
    refuse({ code: "CLIENT_ADDRESS_CHANGED", to: "new@example.test", mayHaveGone: false, error: "The client's address is new@example.test now, so your letter has not gone." });
    api.sending = { to: "new@example.test" };
    press(panel, "Send it by email");
    await said(panel, "The client's address is new@example.test now, so your letter has not gone.");
    expect(await panel.findByText("It goes to new@example.test. Their answer will come to events@venue.test.")).toBeDefined();
    press(panel, "Send it by email");
    expect(await panel.findByText(/^Emailed to new@example\.test/u)).toBeDefined();
    expect(api.presses[1]).toMatchObject({ to: "new@example.test" });
  });

  it("says where the proposal stands now, and the next press goes on from there", async () => {
    const panel = await asked();
    refuse({ code: "PROPOSAL_STATUS_CHANGED", status: "sent", mayHaveGone: false, error: "The proposal has been sent to the client since you opened this, so your letter has not gone." });
    api.proposals = [withClient(), ...api.proposals.slice(1)];
    press(panel, "Send it by email");
    await said(panel, "The proposal has been sent to the client since you opened this, so your letter has not gone.");
    await panel.findByTestId("email-send");
    press(panel, "Send it by email");
    expect(await panel.findByText(/^Emailed to/u)).toBeDefined();
    expect(api.presses.map((one) => one.expectedStatus)).toEqual(["draft", "sent"]);
  });

  it("offers a link where it can only be linked to now, and nothing where it was withdrawn", async () => {
    const panel = await asked();
    const error = "This proposal has been accepted, so it cannot be emailed. The link the client has still opens it.";
    api.takesPress = () => answer({ code: "NOT_OPEN_TO_SEND", error, mayHaveGone: false }, 422);
    api.sending = { refusal: { code: "NOT_OPEN_TO_SEND", error } };
    api.proposals = [withClient({ status: "accepted" }), ...api.proposals.slice(1)];
    press(panel, "Send it by email");
    await said(panel, error);
    expect(await panel.findByText("Issue a new link to the accepted proposal?")).toBeDefined();
    expect(panel.getByRole("button", { name: "Issue the link" })).toBeDefined();
    expect(panel.queryByRole("button", { name: /by email/u })).toBeNull();
    await closePage();

    api = freshPage();
    const gone = await asked();
    const withdrawn = "This proposal has been withdrawn, so it cannot be emailed.";
    api.takesPress = () => answer({ code: "NOT_OPEN_TO_SEND", error: withdrawn, mayHaveGone: false }, 422);
    api.sending = { refusal: { code: "NOT_OPEN_TO_SEND", error: withdrawn } };
    api.change(GALA, { status: "withdrawn" });
    press(gone, "Send it by email");
    await said(gone, withdrawn);
    await waitFor(() => { expect(gone.queryByRole("button", { name: "Withdraw…" })).toBeNull(); });
    press(gone, "Leave it");
    expect(gone.queryByTestId("email-said")).toBeNull();
    expect(gone.queryByText(withdrawn)).toBeNull();
  });

  it("asks once more where its key had made another letter, with a key of its own", async () => {
    const panel = await asked();
    refuse({ code: "IDEMPOTENCY_KEY_REUSED", mayHaveGone: false, email: letter({ version: 1 }), error: "This press already sent another letter, so this one has not gone." });
    press(panel, "Send it by email");
    await said(panel, "This press already sent another letter, so this one has not gone.");
    await panel.findByTestId("email-send");
    expect(api.presses).toHaveLength(1);
    press(panel, "Send it by email");
    expect(await panel.findByText(/^Emailed to/u)).toBeDefined();
    expect(api.presses[1]?.clientKey).not.toBe(api.presses[0]?.clientKey);
  });
});

describe("a colleague who emailed it since", () => {
  const theirs = async (body: ProposalEmailHeldBack = SINCE): Promise<Panel> => {
    const panel = await asked();
    refuse(body);
    api.letters.set(GALA, [HERS]);
    api.wentOut(GALA, 2);
    press(panel, "Send it by email");
    await panel.findByTestId("email-said");
    return panel;
  };

  it("is named with the version and the time, and by default nothing goes", async () => {
    const panel = await theirs();
    await said(panel, "Moira Reid emailed version 2 at 10:12, so yours has not gone.");
    const question = within(panel.getByTestId("email-question"));
    const leave = await question.findByRole("button", { name: "Leave it" });
    expect(leave.className).toBe("enq-cta");
    expect(question.getByRole("button", { name: "Send another" }).className).toBe("enq-quiet");
    expect(question.queryByRole("button", { name: /by email/u })).toBeNull();
    press(panel, "Leave it");
    expect(panel.queryByTestId("email-question")).toBeNull();
    expect(api.presses).toHaveLength(1);
    // What was sent stands in its place, and the proposal is with the client.
    expect(await panel.findByText(`Emailed to ${FIONA} today at 10:12, version 2. Not opened yet.`)).toBeDefined();
    expect(await panel.findByRole("button", { name: "Send it again by email…" })).toBeDefined();
  });

  it("is sent another beside, knowing of it", async () => {
    const panel = await theirs();
    await panel.findByRole("button", { name: "Send another" });
    press(panel, "Send another");
    expect(await panel.findByText(`Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`)).toBeDefined();
    expect(api.presses[1]).toMatchObject({ seen: [HERS.id], expectedStatus: "sent" });
    expect(await panel.findByText("1 earlier email")).toBeDefined();
  });

  it.each<[string, Partial<Extract<ProposalEmailHeldBack, { code: "PROPOSAL_EMAILED_SINCE" }>>, string]>([
    ["when nobody can tell whether theirs went", { since: { ...SINCE.since, what: "written" } },
      "Moira Reid wrote a letter with version 2 at 10:12, and nobody can tell yet whether it went, so yours has not gone."],
    ["when it was the person's own, from another page", { since: { ...SINCE.since, byName: CATHERINE.name } }, "You emailed version 2 at 10:12, so this one has not gone."],
    ["when their account has gone and the version is not known", { since: { ...SINCE.since, byName: null, version: null } }, "Somebody emailed this proposal at 10:12, so yours has not gone."],
    ["when an earlier press of this letter may have gone", { mayHaveGone: true }, "Moira Reid emailed version 2 at 10:12. Nobody can tell whether your letter went before."],
  ])("is said %s", async (_name, over, words) => {
    await said(await theirs({ ...SINCE, ...over }), words);
  });
});

describe("a press that something else stood in the way of", () => {
  it.each<[string, number, string, string, string]>([
    ["no sign-in", 401, "UNAUTHORIZED", "Sign in", "Your sign-in has expired, so the email has not gone. Sign in again in another tab, then press Send: the letter stays here."],
    ["no right to", 403, "FORBIDDEN", "Forbidden", "Your account may not email this venue's clients, so the email has not gone."],
    ["thirty in an hour", 429, "TOO_MANY_PROPOSAL_EMAILS", "Your venue has emailed 30 proposals in the last hour, so this one has not gone. Try again in a little while.",
      "Your venue has emailed 30 proposals in the last hour, so this one has not gone. Try again in a little while."],
    ["too many requests", 429, "RATE_LIMITED", "Slow down", "Too much was asked of Venviewer in a short time, so the email has not gone. Wait a minute, then press Send."],
    ["a sign-in that cannot be checked", 503, "SIGN_IN_UNAVAILABLE", "Unavailable", "Venviewer could not check your sign-in just now, so the email has not gone. Wait a minute, then press Send."],
    ["the proposal gone", 404, "NOT_FOUND", "Proposal not found", "This proposal is no longer on the desk, so the email has not gone."],
    ["anything else", 400, "VALIDATION_ERROR", "Invalid", "Venviewer could not take the letter as it is, so the email has not gone."],
  ])("says so: %s", async (_name, status, code, error, words) => {
    const panel = await asked();
    api.takesPress = () => answer({ error, code }, status);
    press(panel, "Send it by email");
    await said(panel, words);
    // The letter stays, to be pressed again.
    expect(panel.getByTestId("email-send").textContent).toBe("Send it by email");
    expect(api.presses).toHaveLength(1);
  });

  it.each([[401, "UNAUTHORIZED"], [403, "FORBIDDEN"], [429, "TOO_MANY_PROPOSAL_EMAILS"], [429, "RATE_LIMITED"], [503, "SIGN_IN_UNAVAILABLE"]])(
    "never says that it has not gone where an earlier press may have (%s %s)", async (status, code) => {
      const panel = await asked();
      api.takesPress = () => { throw new TypeError("Failed to fetch"); };
      press(panel, "Send it by email");
      await said(panel, "No clear answer came, so nobody can tell yet whether the email went. When the connection is back, press Send it again: it is the same letter, and they get it once.");
      api.takesPress = () => answer({ error: "so this one has not gone", code }, status);
      press(panel, "Send it again");
      await waitFor(() => { expect(panel.getByTestId("email-said").textContent).toContain("nobody can tell yet whether the email went"); });
      expect(panel.getByTestId("email-said").textContent).not.toContain("not gone");
      // It is still the same letter.
      api.takesPress = null;
      press(panel, "Send it again");
      expect(await panel.findByText(/^Emailed to/u)).toBeDefined();
      expect(new Set(api.presses.map((one) => one.clientKey)).size).toBe(1);
    });

  it("keeps the doubt over an earlier press of the letter when a newer version stops the next", async () => {
    const panel = await asked();
    refuse({ ...NEWER, mayHaveGone: true });
    api.change(GALA, { currentVersion: 3 });
    press(panel, "Send it by email");
    await said(panel, "Version 3 has been saved since you opened this. This is the letter now. Nobody can tell whether your letter went before.");
  });

  it.each<[string, () => void, string, string, { readonly version: number; readonly to: string }]>([
    ["another version", () => { api.change(GALA, { currentVersion: 3 }); },
      "No clear answer came, so nobody can tell yet whether version 2 went. Another version has been saved since, so read its letter before you send it.",
      "Send version 3 to Fiona Baird?", { version: 3, to: FIONA }],
    ["another address", () => { api.sending = { to: "fiona.now@example.test" }; },
      "No clear answer came, so nobody can tell yet whether the email went. The client's address is fiona.now@example.test now, so read the letter before you send it.",
      "Send version 2 to Fiona Baird?", { version: 2, to: "fiona.now@example.test" }],
  ])("sends no letter unread after an answer that was lost: %s", async (_what, moves, words, question, goes) => {
    const panel = await asked();
    api.takesPress = () => { throw new TypeError("Failed to fetch"); };
    press(panel, "Send it by email");
    await panel.findByTestId("email-said");
    press(panel, "Not yet");
    api.takesPress = null;
    moves();
    fireEvent(window, new Event("online"));
    await waitFor(() => { expect(panel.getByTestId("proposal-emailed").textContent).toContain(words); });
    // The button opens what would go now, and sends nothing.
    expect(panel.queryByRole("button", { name: "Send it again" })).toBeNull();
    press(panel, "Read the letter");
    expect(await panel.findByText(question)).toBeDefined();
    await said(panel, words);
    expect(api.presses).toHaveLength(1);
    press(panel, "Send it by email");
    expect(await panel.findByText(/^Emailed to/u)).toBeDefined();
    expect(api.presses[1]).toMatchObject(goes);
    expect(api.presses[1]?.clientKey).not.toBe(api.presses[0]?.clientKey);
  });

  it("names no press that is not there, where it cannot be emailed any more after an answer that was lost", async () => {
    const panel = await asked();
    api.takesPress = () => { throw new TypeError("Failed to fetch"); };
    press(panel, "Send it by email");
    await panel.findByTestId("email-said");
    press(panel, "Not yet");
    api.sending = { refusal: { code: "NO_ADDRESS", error: "There is no email address for this client, so the proposal cannot be emailed. Add one to their deal or their enquiry." }, to: null };
    fireEvent(window, new Event("online"));
    await waitFor(() => {
      expect(panel.getByTestId("proposal-emailed").textContent).toContain("No clear answer came, so nobody can tell yet whether the email went. Ask them whether they have it.");
    });
    expect(panel.queryByRole("button", { name: "Send it again" })).toBeNull();
  });

  it("says nothing of it once it is put away, but that nobody can tell", async () => {
    const panel = await asked();
    api.takesPress = () => answer({ error: "Forbidden", code: "FORBIDDEN" }, 403);
    press(panel, "Send it by email");
    await panel.findByTestId("email-said");
    press(panel, "Not yet");
    press(panel, "Send to the client…");
    await panel.findByTestId("email-send");
    expect(panel.queryByTestId("email-said")).toBeNull();
    api.takesPress = () => { throw new TypeError("Failed to fetch"); };
    press(panel, "Send it by email");
    await panel.findByTestId("email-said");
    press(panel, "Not yet");
    expect(panel.queryByTestId("email-question")).toBeNull();
    expect(panel.getByTestId("proposal-emailed").textContent).toContain("nobody can tell yet whether the email went");
    api.takesPress = null;
    press(panel, "Send it again");
    expect(await panel.findByText(`Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`)).toBeDefined();
    expect(api.presses[2]?.clientKey).toBe(api.presses[1]?.clientKey);
    expect(api.presses[2]?.clientKey).not.toBe(api.presses[0]?.clientKey);
  });

  it("keeps no press of a person who has signed out leaving their words", async () => {
    const panel = await asked();
    api.takesPress = () => { throw new TypeError("Failed to fetch"); };
    press(panel, "Send it by email");
    await panel.findByTestId("email-said");
    forgetWords(CATHERINE.id);
    await waitFor(() => { expect(panel.queryByTestId("email-said")).toBeNull(); });
    expect(panel.queryByText(/nobody can tell/u)).toBeNull();
  });
});

it("speaks of the latest letter from beside the question, whatever was pressed", async () => {
  api.letters.set(GALA, [letter({ sentBy: MOIRA, email: { ...UNKNOWN, canSendAgain: false }, writtenAt: NOW })]);
  const panel = await asked();
  expect(panel.getByTestId("proposal-emailed").textContent).toBe("Nobody can tell whether the email went: the email service did not say. Ask them whether they have it.");
});
