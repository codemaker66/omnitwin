import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ProposalEmail, SentEmail } from "@omnitwin/types";
import { useAuthStore } from "../../../stores/auth-store.js";
import {
  CATHERINE, FIONA, GALA, GOING, MOIRA, NOT_SENT, NOW, SENT, UNKNOWN, closePage, desk, freshPage, letter, notices, open, press, signIn, withClient, type DeskApi, type Panel,
} from "../../../test/proposals-desk-api.js";

// ---------------------------------------------------------------------------
// What the Proposals desk says of a proposal's emails afterwards: of each, one
// of four things, and never more than is known.
// ---------------------------------------------------------------------------

let api: DeskApi;
beforeEach(() => { api = freshPage(); });
afterEach(closePage);

/** Whose id ends in these two characters. */
const named = (end: string, over: Partial<ProposalEmail>): ProposalEmail => letter({ id: `00000000-0000-4000-8000-0000000002${end}`, ...over });
/** The proposal open, with these letters on it. */
async function withLetters(...letters: readonly ProposalEmail[]): Promise<Panel> {
  api.letters.set(GALA, [...letters]);
  desk();
  const panel = await open();
  await waitFor(() => { expect(api.times("GET", "/emails")).toBeGreaterThan(0); });
  return panel;
}
const said = async (panel: Panel, words: string): Promise<void> => {
  await waitFor(() => { expect(within(panel.getByTestId("proposal-emailed")).getByRole("status").textContent).toBe(words); });
};
const again = (panel: Panel): HTMLElement | null => panel.queryByRole("button", { name: "Send it again" });
/** The buttons the panel leads to: the filled ones. */
const leadsTo = (panel: Panel): readonly string[] =>
  within(panel.getByRole("region", { name: "Next step" })).queryAllByRole("button").filter((button) => button.classList.contains("enq-cta")).map((button) => button.textContent ?? "");
/** The clock and its timers in the case's hands, from now on. */
function holdTimers(): void {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
}
const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe("what is known of the latest letter", () => {
  const yesterday = "2026-10-01T09:12:00.000Z";
  it.each<[string, Partial<ProposalEmail>, string]>([
    ["that went today", {}, `Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`],
    ["that went yesterday, and was opened today", { email: { ...SENT, sentAt: yesterday }, openedAt: "2026-10-02T09:40:00.000Z" },
      `Emailed to ${FIONA} on Thu 1 Oct, 10:12, version 2. The link in it was first opened today at 10:40.`],
  ])("says of one %s when and to whom, and whether its link was opened", async (_name, over, words) => {
    api.proposals = [withClient({ lastSentAt: over.email?.sentAt ?? NOW }), ...api.proposals.slice(1)];
    const panel = await withLetters(letter(over));
    await said(panel, words);
    expect(again(panel)).toBeNull();
    // What the panel says of the link's openings is not said twice.
    expect(panel.queryByText("The link has not been opened since it was sent.")).toBeNull();
    expect(panel.queryByTestId("share-link-note")).toBeNull();
  });

  it("does not say an opening over again that was noted twice within its minute", async () => {
    api.proposals = [withClient({ lastSentAt: NOW, linkOpenedAt: "2026-10-02T09:40:41.000Z" }), ...api.proposals.slice(1)];
    const panel = await withLetters(letter({ openedAt: "2026-10-02T09:40:07.000Z" }));
    await said(panel, `Emailed to ${FIONA} today at 11:00, version 2. The link in it was first opened today at 10:40.`);
    expect(panel.queryByTestId("link-opened")).toBeNull();
  });

  it("goes on saying when the link was last opened, once that is another opening", async () => {
    api.proposals = [withClient({ lastSentAt: NOW, linkOpenedAt: "2026-10-02T09:55:00.000Z" }), ...api.proposals.slice(1)];
    const panel = await withLetters(letter({ openedAt: "2026-10-02T09:40:00.000Z" }));
    await said(panel, `Emailed to ${FIONA} today at 11:00, version 2. The link in it was first opened today at 10:40.`);
    expect(panel.getByTestId("link-opened").textContent).toBe("The link was last opened Fri 2 Oct, 10:55.");
  });

  it.each<[string, SentEmail, string]>([
    ["draft", NOT_SENT, "The email did not go. The email service takes no more for now: try again in a little while. It is still a draft."],
    ["changes_requested", { ...NOT_SENT, why: null }, "The email did not go. Changes are still asked for."],
    ["sent", { ...NOT_SENT, why: null }, "The email did not go. The proposal is still with the client, as it was."],
  ])("says of one that did not go why, and that the proposal (%s) is what it was", async (status, email, words) => {
    api.proposals = [status === "draft" ? api.find(GALA) : withClient({ status }), ...api.proposals.slice(1)];
    const panel = await withLetters(letter({ email }));
    await said(panel, words);
    expect(again(panel)).not.toBeNull();
  });

  it("offers no second time where the address would not take it", async () => {
    const panel = await withLetters(letter({ email: { state: "not_sent", sentAt: null, why: "address_refused", canSendAgain: false } }));
    await said(panel, "The email did not go. The address would not take it: check it with them. It is still a draft.");
    expect(again(panel)).toBeNull();
    expect(panel.getByRole("button", { name: "Send to the client…" })).toBeDefined();
  });

  it("says that nobody can tell, and asks them to ask", async () => {
    const panel = await withLetters(letter({ email: { ...UNKNOWN, canSendAgain: false } }));
    await said(panel, "Nobody can tell whether the email went: the email service did not say. Ask them whether they have it.");
    expect(again(panel)).toBeNull();
  });

  it("asks them to ask as well where this page does not hold the letter's own press: a second letter could make two", async () => {
    const panel = await withLetters(letter({ sentBy: MOIRA, email: UNKNOWN }));
    await said(panel, "Nobody can tell whether the email went: the email service did not say. Ask them whether they have it.");
    expect(again(panel)).toBeNull();
  });

  it("says of a test venue's that it went to the venue itself", async () => {
    api.sending = { testVenue: true };
    api.proposals = [withClient({ lastSentAt: NOW }), ...api.proposals.slice(1)];
    const panel = await withLetters(letter({ to: "venue@example.test" }));
    await said(panel, "Emailed to venue@example.test today at 11:00, version 2. Not opened yet. This is a test venue, so it went to the venue's own address and not to the client.");
  });

  it("is read again once a colleague has sent the same version again, though nothing else of the proposal has moved", async () => {
    api.proposals = [withClient({ lastSentAt: "2026-10-02T09:12:00.000Z" }), ...api.proposals.slice(1)];
    const panel = await withLetters(named("01", { email: { ...SENT, sentAt: "2026-10-02T09:12:00.000Z" } }));
    await said(panel, `Emailed to ${FIONA} today at 10:12, version 2. Not opened yet.`);
    const asked = api.times("GET", "/emails");
    api.letters.set(GALA, [named("02", { sentBy: MOIRA }), ...(api.letters.get(GALA) ?? [])]);
    api.proposals = [withClient({ lastSentAt: NOW }), ...api.proposals.slice(1)];
    vi.setSystemTime(new Date(Date.parse(NOW) + 60_000));
    act(() => { window.dispatchEvent(new Event("focus")); });
    await said(panel, `Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`);
    expect(api.times("GET", "/emails")).toBe(asked + 1);
  });

  it("says nothing more of one that did not go once the proposal has been sent since", async () => {
    api.proposals = [withClient({ lastSentAt: "2026-10-02T09:30:00.000Z" }), ...api.proposals.slice(1)];
    const panel = await withLetters(letter({ writtenAt: "2026-10-02T09:00:00.000Z", email: { ...NOT_SENT, why: null } }));
    expect(await panel.findByText("1 earlier email")).toBeDefined();
    await said(panel, "");
    expect(again(panel)).toBeNull();
  });
});

describe("the letters before it", () => {
  it("stand a line each behind their number, newest first", async () => {
    api.proposals = [withClient({ lastSentAt: NOW }), ...api.proposals.slice(1)];
    const panel = await withLetters(
      named("04", {}),
      named("03", { sentBy: MOIRA, writtenAt: "2026-10-02T08:10:00.000Z", email: UNKNOWN }),
      named("02", { version: 1, writtenAt: "2026-10-01T13:00:00.000Z", email: { ...SENT, sentAt: "2026-10-01T13:00:00.000Z" }, openedAt: "2026-10-01T14:30:00.000Z" }),
      named("01", { version: 1, to: null, sentBy: null, writtenAt: "2026-09-30T13:00:00.000Z", email: { ...NOT_SENT, why: null } }),
    );
    const summary = await panel.findByText("3 earlier emails");
    const details = summary.closest("details");
    expect(details?.open).toBe(false);
    expect(within(details as HTMLElement).getAllByRole("listitem", { hidden: true }).map((line) => line.textContent)).toEqual([
      `Version 2 to ${FIONA}, by Moira Reid, today at 09:10. Nobody can tell whether it went.`,
      `Version 1 to ${FIONA}, by you, on Thu 1 Oct, 14:00. It went, and its link was first opened on Thu 1 Oct, 15:30.`,
      "Version 1, on Wed 30 Sep, 14:00. It did not go.",
    ]);
  });
});

describe("the one step the panel leads to", () => {
  const other = { ...NOT_SENT, canSendAgain: false };
  it.each<[string, Partial<ProposalEmail> | null, readonly string[]]>([
    ["is to send it, while no letter was sent", null, ["Send to the client…"]],
    ["is the same letter again, after one that did not go", { email: NOT_SENT }, ["Send it again"]],
    ["is another letter, where the same one cannot go again", { email: other }, ["Send to the client…"]],
    ["is none, where nobody can tell whether one went: they are asked first", { email: { ...UNKNOWN, canSendAgain: false } }, []],
    ["is none, while one is on its way", { email: GOING }, []],
  ])("%s", async (_name, over, buttons) => {
    const panel = await withLetters(...(over === null ? [] : [letter(over)]));
    await waitFor(() => { expect(leadsTo(panel)).toEqual(buttons); });
    // Another letter can still be sent.
    expect(panel.getByRole("button", { name: "Send to the client…" })).toBeDefined();
  });

  it("is the same letter again on the page that pressed one nobody can tell of", async () => {
    api.becomes = UNKNOWN;
    desk();
    const panel = await open();
    press(panel, "Send to the client…");
    await panel.findByTestId("email-send");
    press(panel, "Send it by email");
    await panel.findByRole("button", { name: "Send it again" });
    expect(leadsTo(panel)).toEqual(["Send it again"]);
  });
});

describe("a letter that did not go", () => {
  it("is the same letter when it is sent again, by one press", async () => {
    api.becomes = NOT_SENT;
    desk();
    const panel = await open();
    press(panel, "Send to the client…");
    await panel.findByTestId("email-send");
    press(panel, "Send it by email");
    await said(panel, "The email did not go. The email service takes no more for now: try again in a little while. It is still a draft.");
    expect(panel.queryByTestId("email-question")).toBeNull();
    expect(api.status(GALA)).toBe("draft");
    api.becomes = SENT;
    press(panel, "Send it again");
    await said(panel, `Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`);
    expect(api.presses).toHaveLength(2);
    expect(api.presses[1]?.clientKey).toBe(api.presses[0]?.clientKey);
    expect(api.of(GALA)).toHaveLength(1);
    // Its button has gone from under the keyboard, which is at the proposal's name.
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Autumn gala" })); });
  });

  it("is a letter of its own for a page that does not hold its press, and is read first where another version would go", async () => {
    const panel = await withLetters(letter({ email: NOT_SENT }));
    await panel.findByRole("button", { name: "Send it again" });
    press(panel, "Send it again");
    await said(panel, `Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`);
    expect(api.presses).toHaveLength(1);
    await closePage();

    api = freshPage();
    api.change(GALA, { currentVersion: 3 });
    const later = await withLetters(letter({ email: NOT_SENT }));
    await later.findByRole("button", { name: "Send it again" });
    press(later, "Send it again");
    expect(await later.findByText("Send version 3 to Fiona Baird?")).toBeDefined();
    expect(api.presses).toHaveLength(0);
  });

  it("offers nothing to press where it cannot be sent from here any more", async () => {
    api.sending = { refusal: { code: "NO_ADDRESS", error: "There is no email address for this client, so the proposal cannot be emailed. Add one to their deal or their enquiry." }, to: null };
    const panel = await withLetters(letter({ email: NOT_SENT }));
    await said(panel, "The email did not go. The email service takes no more for now: try again in a little while. It is still a draft.");
    expect(again(panel)).toBeNull();
  });
});

describe("a letter that nobody can tell of", () => {
  it("is sent again by the page that pressed it, under the same key", async () => {
    api.becomes = UNKNOWN;
    desk();
    const panel = await open();
    press(panel, "Send to the client…");
    await panel.findByTestId("email-send");
    press(panel, "Send it by email");
    await said(panel, "Nobody can tell whether the email went: the email service did not say. Send it again: it is the same letter, and they get it once.");
    api.becomes = SENT;
    press(panel, "Send it again");
    await said(panel, `Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`);
    expect(api.presses[1]?.clientKey).toBe(api.presses[0]?.clientKey);
    expect(api.of(GALA)).toHaveLength(1);
  });
});

describe("a letter on its way", () => {
  const goes = async (): Promise<Panel> => {
    api.becomes = GOING;
    holdTimers();
    desk();
    const panel = await open();
    press(panel, "Send to the client…");
    await panel.findByTestId("email-send");
    press(panel, "Send it by email");
    await said(panel, `The email to ${FIONA} is on its way.`);
    return panel;
  };
  const became = (email: SentEmail): void => {
    api.letters.set(GALA, api.of(GALA).map((one) => ({ ...one, email })));
    if (email.state === "sent") api.wentOut(GALA, 2);
  };

  it("is asked after by itself, and the desk moves once it has gone", async () => {
    const panel = await goes();
    expect(panel.queryByTestId("email-question")).toBeNull();
    expect(screen.getByRole("button", { name: "With the client, 0" })).toBeDefined();
    became(SENT);
    await pass(10_000);
    await said(panel, `Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`);
    await waitFor(() => { expect(screen.getByRole("button", { name: "With the client, 1" })).toBeDefined(); });
    expect(await panel.findByText("Version 2, saved Wed 30 Sep, 10:00")).toBeDefined();
    // The panel has said it, so no notice does.
    await pass(120_000);
    expect(notices()).toEqual([]);
  });

  it("is told of by a notice that stays to somebody who has gone on, when it did not go", async () => {
    await goes();
    await open("Winter dinner");
    became({ ...NOT_SENT, why: null });
    await pass(10_000);
    await waitFor(() => { expect(notices()).toEqual([{ message: "The email with “Autumn gala” did not go. Open it to see what to do.", type: "error", stays: true }]); });
  });

  it("is told of by a notice when it went, and the desk's row moves", async () => {
    await goes();
    await open("Winter dinner");
    became(SENT);
    await pass(10_000);
    await waitFor(() => { expect(notices()).toEqual([{ message: "The email with “Autumn gala” has gone.", type: "success", stays: false }]); });
    await waitFor(() => { expect(screen.getByRole("button", { name: "With the client, 1" })).toBeDefined(); });
  });

  it("is not asked after any more once its person has signed out", async () => {
    await goes();
    await open("Winter dinner");
    act(() => { useAuthStore.getState().setUser(null); });
    signIn(MOIRA);
    const asked = api.asked.filter(({ url }) => url.endsWith(`/${GALA}/emails`)).length;
    became({ ...NOT_SENT, why: null });
    await pass(120_000);
    expect(api.asked.filter(({ url }) => url.endsWith(`/${GALA}/emails`))).toHaveLength(asked);
    expect(notices()).toEqual([]);
  });

  it("is said to be unknown when nothing was heard of it in all that time", async () => {
    await goes();
    await open("Winter dinner");
    for (let turn = 0; turn < 10; turn += 1) await pass(10_000);
    await waitFor(() => {
      expect(notices()).toEqual([{ message: "Nobody can tell yet whether the email with “Autumn gala” went. Open it to see what to do.", type: "error", stays: true }]);
    });
  });
});

describe("a link made by hand", () => {
  it("is still said not to be emailed, beside a letter that was", async () => {
    api.proposals = [withClient({ lastSentAt: NOW }), ...api.proposals.slice(1)];
    const panel = await withLetters(letter());
    await said(panel, `Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`);
    expect(panel.queryByText(/^Not emailed/u)).toBeNull();
    press(panel, "Issue a new link…");
    press(panel, "Issue the link");
    expect((await panel.findByTestId("share-link-note")).textContent).toBe("Not emailed. Copy it into your message to the client.");
    await said(panel, `Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`);
  });
});

it("keeps what is known when the letters cannot be read again", async () => {
  api.proposals = [withClient({ lastSentAt: NOW }), ...api.proposals.slice(1)];
  const panel = await withLetters(letter({ sentBy: CATHERINE }));
  await said(panel, `Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`);
  api.readsEmails = () => { throw new TypeError("Failed to fetch"); };
  fireEvent(window, new Event("online"));
  await waitFor(() => { expect(api.times("GET", "/emails")).toBeGreaterThan(1); });
  await said(panel, `Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`);
});
