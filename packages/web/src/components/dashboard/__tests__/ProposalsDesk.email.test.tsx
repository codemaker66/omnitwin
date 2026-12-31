import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useAuthStore } from "../../../stores/auth-store.js";
import {
  DEAL, FIONA, GALA, GOING, MOIRA, NOT_SENT, NOW, answer, closePage, desk, freshPage, later, noRoute, notices, open, press, signIn, withClient, type DeskApi, type Panel,
} from "../../../test/proposals-desk-api.js";

// ---------------------------------------------------------------------------
// The Proposals desk sending a proposal to its client by email: the letter as
// it will go, and one press, against the API's own answers. What is said of a
// letter afterwards stands in ProposalsDesk.emailed.test.tsx, and what changed
// while the page stood open in ProposalsDesk.meanwhile.test.tsx.
// ---------------------------------------------------------------------------

let api: DeskApi;
beforeEach(() => { api = freshPage(); });
afterEach(closePage);

const GOES = `It goes to ${FIONA}. Their answer will come to events@venue.test.`;
/** Opens the question on the proposal, with its letter read. */
async function asked(): Promise<Panel> {
  const panel = await open();
  press(panel, "Send to the client…");
  await panel.findByTestId("email-send");
  return panel;
}
const names = (panel: Panel, testId: string): readonly string[] =>
  within(panel.getByTestId(testId)).getAllByRole("button").map((button) => button.textContent ?? "");

describe("the letter, before it goes", () => {
  it("is read, and goes with one press more", async () => {
    desk();
    const panel = await open();
    press(panel, "Send to the client…");
    expect(await panel.findByText(GOES)).toBeDefined();
    expect(panel.getByText("Send version 2 to Fiona Baird?")).toBeDefined();
    press(panel, "Send it by email");
    expect(await screen.findByText(`Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`)).toBeDefined();
    expect(api.presses).toHaveLength(1);
    expect(api.presses[0]).toEqual({
      clientKey: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u) as string,
      version: 2, to: FIONA, seen: [], expectedStatus: "draft",
    });
    expect(api.status(GALA)).toBe("sent");
    // The question has gone, with the keyboard back at the proposal's name.
    expect(panel.queryByTestId("email-question")).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Autumn gala" })); });
  });

  it("is shown as it will go, with its button marked as one and nothing of its link", async () => {
    desk();
    const panel = await open();
    const reads = later();
    api.readsEmails = reads.answers;
    press(panel, "Send to the client…");
    expect(await panel.findByText("Reading the letter…")).toBeDefined();
    expect(panel.queryByTestId("email-send")).toBeNull();
    api.readsEmails = null;
    await reads.settle(answer({ data: api.emails(GALA) }));
    const letter = (await panel.findByText("Read your proposal")).closest("blockquote");
    expect(letter?.textContent).toBe([
      "Your proposal from Trades Hall Glasgow: Autumn gala", "Dear Fiona,", "Thank you for coming to see us.", "Read your proposal(a button)",
      "You can also reply to this email. It reaches Trades Hall Glasgow.",
    ].join("\n\n"));
    // Its words, and nothing to press or to follow: the page knows nothing of the letter's link.
    expect(within(letter as HTMLElement).queryAllByRole("button")).toHaveLength(0);
    expect(within(letter as HTMLElement).queryAllByRole("link")).toHaveLength(0);
    expect(document.body.innerHTML).not.toContain("proposal-share");
    expect(names(panel, "email-question")).toEqual(["Show less: the letter", "Send it by email", "Make a link instead", "Not yet"]);
    expect(panel.getByTestId("email-consequence").textContent).toBe("The proposal is marked Sent once the email has gone.");
    expect(panel.getByTestId("link-does").textContent).toBe("Making the link marks the proposal Sent. Nothing is emailed; you send the link.");
  });

  it("marks the button and not a line of the message that says the same", async () => {
    api.message = "Read your proposal";
    desk();
    const panel = await asked();
    const letter = panel.getByTestId("email-question").querySelector("blockquote");
    expect(letter?.textContent).toContain("Dear Fiona,\n\nRead your proposal\n\nRead your proposal(a button)");
  });

  it("names the address where the client has no name on record", async () => {
    api.change(GALA, { clientName: null });
    desk();
    const panel = await asked();
    expect(panel.getByText(`Send version 2 to ${FIONA}?`)).toBeDefined();
  });

  it("says at a test venue that it goes to the venue itself", async () => {
    api.sending = { testVenue: true };
    desk();
    const panel = await asked();
    expect(panel.getByText("This is a test venue, so it goes to the venue's own address and not to the client. Their answer will come to events@venue.test.")).toBeDefined();
    expect(panel.queryByText(GOES)).toBeNull();
  });

  it("says where a message is written when the version holds none of the team's own", async () => {
    api.message = null;
    desk();
    const panel = await asked();
    expect((await panel.findByTestId("letter-no-message")).textContent)
      .toBe("This version has no message of your own. Write one in the message to the client, below: it goes with the next version.");
    cleanup();
    api.message = "Thank you for coming to see us.";
    desk();
    expect((await asked()).queryByTestId("letter-no-message")).toBeNull();
  });

  it("says of words being written and not saved that they do not go with it", async () => {
    desk();
    const panel = await open();
    fireEvent.change(await panel.findByTestId("composer-message"), { target: { value: "New words" } });
    press(panel, "Send to the client…");
    await panel.findByTestId("email-send");
    expect(panel.getByTestId("send-unsaved").textContent)
      .toBe("What you are writing below is not saved, so it does not go with this letter. To send it, save it as version 3 first.");
  });

  it("says what sending does to one they asked to have changed, and to links they have", async () => {
    api.change(GALA, { status: "changes_requested", sentVersion: 2, hasLink: true, linkOpen: true });
    desk();
    const panel = await asked();
    expect(panel.getByTestId("email-consequence").textContent)
      .toBe("No version has been saved since the one they asked you to change, so they will read version 2 again. The proposal is marked Sent once the email has gone.");
    cleanup();
    api.change(GALA, { currentVersion: 3 });
    desk();
    expect((await asked()).getByTestId("email-consequence").textContent)
      .toBe("The proposal is marked Sent once the email has gone. Links the client already has will show version 3 too.");
  });

  it("is put away by Escape, which leaves the proposal open", async () => {
    desk();
    const panel = await asked();
    panel.getByTestId("email-send").focus();
    fireEvent.keyDown(panel.getByTestId("email-send"), { key: "Escape" });
    expect(panel.queryByTestId("email-question")).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Autumn gala" })).toBeDefined();
    expect(api.presses).toHaveLength(0);
  });

  it("is made a link of instead, as a link always was", async () => {
    desk();
    const panel = await asked();
    press(panel, "Make a link instead");
    expect((await panel.findByTestId("share-link")).textContent).toContain("/proposal-share/made-by-hand");
    expect(panel.getByTestId("share-link-note").textContent).toBe("Not emailed. Copy it into your message to the client.");
    expect(panel.queryByTestId("email-question")).toBeNull();
    expect(api.presses).toHaveLength(0);
    expect(api.times("POST", "/share-token")).toBe(1);
  });
});

describe("a letter that cannot be sent from here", () => {
  it("says why in the API's words, and the link is the way", async () => {
    const error = "Sending email is not set up here, so this would reach nobody. Make a link and send it from the venue's own mailbox.";
    api.sending = { refusal: { code: "EMAIL_NOT_SET_UP", error } };
    desk();
    const panel = await open();
    press(panel, "Send to the client…");
    expect((await panel.findByTestId("email-refusal")).textContent).toBe(error);
    expect(panel.queryByRole("button", { name: /email/iu })).toBeNull();
    expect(panel.getByTestId("send-button").className).toBe("enq-cta");
    expect(panel.getByTestId("send-consequence").textContent).toBe("Making the link marks the proposal Sent. Nothing is emailed; you send the link.");
    press(panel, "Make the link");
    expect(await panel.findByTestId("share-link")).toBeDefined();
  });

  it("opens the deal where the address is put in", async () => {
    api.sending = { to: null, refusal: { code: "NO_ADDRESS", error: "There is no email address for this client, so the proposal cannot be emailed. Add one to their deal or their enquiry." } };
    const onOpenDeal = vi.fn();
    desk(onOpenDeal);
    const panel = await open();
    press(panel, "Send to the client…");
    await panel.findByTestId("email-refusal");
    press(panel, "Open the deal to add it");
    expect(onOpenDeal).toHaveBeenCalledExactlyOnceWith(DEAL);
  });

  it.each([
    ["has no such route", noRoute],
    ["answers what this page cannot read", () => answer({ data: { proposalId: GALA, sendings: [] } })],
  ])("is not spoken of where the API %s", async (_name, readsEmails) => {
    api.readsEmails = readsEmails;
    desk();
    const panel = await open();
    press(panel, "Send to the client…");
    expect(await panel.findByRole("button", { name: "Make the link" })).toBeDefined();
    expect(panel.getByText("Send version 2 to Fiona Baird?")).toBeDefined();
    expect(panel.getByTestId("send-consequence").textContent).toBe("Making the link marks the proposal Sent. Nothing is emailed; you send the link.");
    expect(panel.queryByText(/letter|by email|could not be read/iu)).toBeNull();
    press(panel, "Make the link");
    expect(await panel.findByTestId("share-link")).toBeDefined();
  });

  it("is read again when it could not be, with the link there meanwhile", async () => {
    desk();
    const panel = await open();
    api.readsEmails = () => answer({ error: "Something went wrong", code: "INTERNAL" }, 500);
    press(panel, "Send to the client…");
    expect(await panel.findByText("The letter could not be read just now, so it cannot be emailed from here yet.")).toBeDefined();
    expect(panel.getByRole("button", { name: "Make the link" })).toBeDefined();
    api.readsEmails = null;
    press(panel, "Try again");
    expect(await panel.findByTestId("email-send")).toBeDefined();
    // The button that was pressed has gone: the keyboard is still in the question.
    await waitFor(() => { expect(panel.getByTestId("email-question").contains(document.activeElement)).toBe(true); });
  });

  it("does not keep anybody from a link while it is slow to be read", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
    desk();
    const panel = await open();
    api.readsEmails = later().answers;
    press(panel, "Send to the client…");
    await panel.findByText("Reading the letter…");
    expect(panel.queryByRole("button", { name: "Make a link instead" })).toBeNull();
    act(() => { vi.advanceTimersByTime(4_000); });
    press(panel, "Make a link instead");
    expect(await panel.findByTestId("share-link")).toBeDefined();
  });
});

describe("one press", () => {
  it("is one letter however often it is pressed, and holds everything else meanwhile", async () => {
    const answers = later();
    api.takesPress = answers.answers;
    desk();
    const panel = await asked();
    const send = panel.getByTestId("email-send");
    act(() => { send.focus(); });
    fireEvent.click(send);
    fireEvent.click(send);
    fireEvent.keyDown(send, { key: "Enter" });
    await waitFor(() => { expect(send.textContent).toBe("Sending the email…"); });
    expect(send.getAttribute("aria-busy")).toBe("true");
    // It keeps the keyboard: it is never switched off under it.
    expect(document.activeElement).toBe(send);
    fireEvent.click(send);
    for (const id of ["send-open", "withdraw-button", "link-instead"]) expect(panel.getByTestId(id)).toHaveProperty("disabled", true);
    expect(panel.getByRole("button", { name: "Not yet" })).toHaveProperty("disabled", true);
    api.takesPress = null;
    const [first] = api.presses;
    if (first === undefined) throw new Error("nothing was pressed");
    await answers.settle(api.keep(GALA, first));
    expect(await panel.findByText(/^Emailed to/u)).toBeDefined();
    expect(api.presses).toHaveLength(1);
  });

  it("is the same letter when its answer was lost, and the client gets it once", async () => {
    desk();
    const panel = await asked();
    api.takesPress = () => { throw new TypeError("Failed to fetch"); };
    press(panel, "Send it by email");
    expect((await panel.findByTestId("email-said")).textContent)
      .toBe("No clear answer came, so nobody can tell yet whether the email went. When the connection is back, press Send it again: it is the same letter, and they get it once.");
    api.takesPress = null;
    press(panel, "Send it again");
    expect(await panel.findByText(/^Emailed to/u)).toBeDefined();
    expect(api.presses).toHaveLength(2);
    expect(api.presses[1]?.clientKey).toBe(api.presses[0]?.clientKey);
    expect(api.of(GALA)).toHaveLength(1);
  });

  it("is found to have gone once the connection is back, without a second press", async () => {
    desk();
    const panel = await asked();
    api.takesPress = (id, pressed) => {
      api.keep(id, pressed);
      throw new TypeError("Failed to fetch");
    };
    press(panel, "Send it by email");
    expect(await panel.findByText(`Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`)).toBeDefined();
    await waitFor(() => { expect(panel.queryByTestId("email-question")).toBeNull(); });
    expect(panel.queryByText(/nobody can tell/iu)).toBeNull();
    expect(api.presses).toHaveLength(1);
  });

  it("keeps the question for somebody who comes back to the proposal, with the same key", async () => {
    desk();
    const panel = await asked();
    api.takesPress = () => { throw new TypeError("Failed to fetch"); };
    press(panel, "Send it by email");
    await panel.findByTestId("email-said");
    await open("Winter dinner");
    api.takesPress = null;
    const back = await open();
    expect((await back.findByTestId("email-said")).textContent).toContain("nobody can tell yet whether the email went");
    await back.findByTestId("email-send");
    press(back, "Send it again");
    expect(await back.findByText(/^Emailed to/u)).toBeDefined();
    expect(api.presses[1]?.clientKey).toBe(api.presses[0]?.clientKey);
  });

  it("keeps its key in the request's body and nowhere else", async () => {
    const written: string[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, method).mockImplementation((...said: unknown[]) => { written.push(JSON.stringify(said)); });
    desk();
    const panel = await asked();
    api.takesPress = () => { throw new TypeError("Failed to fetch"); };
    press(panel, "Send it by email");
    await panel.findByTestId("email-said");
    const key = api.presses[0]?.clientKey ?? "";
    expect(key).not.toBe("");
    const kept = (store: Storage): string => JSON.stringify(Object.entries(store));
    expect(kept(window.localStorage) + kept(window.sessionStorage) + document.cookie + window.location.href + JSON.stringify(window.history.state)).not.toContain(key);
    expect(document.documentElement.outerHTML).not.toContain(key);
    expect(written.join()).not.toContain(key);
    for (const { url, headers } of api.asked) expect(url + JSON.stringify(headers)).not.toContain(key);
  });
});

describe("a press whose person has gone on", () => {
  async function pressedAndLeft(): Promise<{ readonly settle: ReturnType<typeof later>["settle"]; readonly keep: DeskApi["keep"] }> {
    const answers = later();
    api.takesPress = answers.answers;
    desk();
    press(await asked(), "Send it by email");
    await waitFor(() => { expect(api.presses).toHaveLength(1); });
    await open("Winter dinner");
    return { settle: answers.settle, keep: api.keep.bind(api) };
  }
  const pressed = (): DeskApi["presses"][number] => {
    const [first] = api.presses;
    if (first === undefined) throw new Error("nothing was pressed");
    return first;
  };

  it("finishes without them, and a notice says that it went", async () => {
    const { settle, keep } = await pressedAndLeft();
    await settle(keep(GALA, pressed()));
    await waitFor(() => { expect(notices()).toEqual([{ message: "The email with “Autumn gala” has gone.", type: "success", stays: false }]); });
    // Its row has moved to those with the client.
    await waitFor(() => { expect(screen.getByRole("button", { name: "With the client, 1" })).toBeDefined(); });
    expect(screen.getByRole("heading", { level: 2, name: "Winter dinner" })).toBeDefined();
  });

  it("says on the desk that it did not go, until that is read", async () => {
    const { settle, keep } = await pressedAndLeft();
    await settle(keep(GALA, pressed(), NOT_SENT));
    const said = await screen.findByTestId("failed-elsewhere");
    expect(said.textContent).toContain("The email with “Autumn gala” did not go. The email service takes no more for now: try again in a little while. Open it to see what to do.");
    fireEvent.click(within(said).getByRole("button", { name: "Open it" }));
    await screen.findByRole("heading", { level: 2, name: "Autumn gala" });
    expect(await screen.findByText(/^The email did not go\./u)).toBeDefined();
  });

  it("says on the desk that nobody can tell, and that a stopped one has not gone", async () => {
    const { settle } = await pressedAndLeft();
    await settle(new TypeError("Failed to fetch"));
    expect((await screen.findByTestId("failed-elsewhere")).textContent).toContain("Nobody can tell yet whether the email with “Autumn gala” went. Open it to see what to do.");
    cleanup();
    api = freshPage();
    const second = await pressedAndLeft();
    await second.settle(answer({ error: "Forbidden", code: "FORBIDDEN" }, 403));
    expect((await screen.findByTestId("failed-elsewhere")).textContent).toContain("The email with “Autumn gala” has not gone. Open it to see what to do.");
  });

  it("stays as a notice for somebody who left the desk", async () => {
    const answers = later();
    api.takesPress = answers.answers;
    desk();
    press(await asked(), "Send it by email");
    await waitFor(() => { expect(api.presses).toHaveLength(1); });
    cleanup();
    await answers.settle(new TypeError("Failed to fetch"));
    await waitFor(() => {
      expect(notices()).toEqual([{ message: "Nobody can tell yet whether the email with “Autumn gala” went. Open it to see what to do.", type: "error", stays: true }]);
    });
  });

  it("is said to nobody who signs in after them, and sends nothing more in their name", async () => {
    const { settle, keep } = await pressedAndLeft();
    act(() => { useAuthStore.getState().setUser(null); });
    signIn(MOIRA);
    await settle(keep(GALA, pressed(), GOING));
    await act(async () => { await Promise.resolve(); });
    expect(notices()).toEqual([]);
    const panel = await open();
    expect(panel.queryByTestId("email-question")).toBeNull();
    expect(panel.queryByText(/clear answer|did not go/u)).toBeNull();
    expect(api.presses).toHaveLength(1);
  });

  it("is shown as it stands on a proposal opened again meanwhile", async () => {
    const { settle, keep } = await pressedAndLeft();
    const panel = await open();
    expect(await panel.findByText("Sending the email…")).toBeDefined();
    expect(panel.queryByTestId("email-send")).toBeNull();
    await settle(keep(GALA, pressed()));
    expect(await panel.findByText(`Emailed to ${FIONA} today at 11:00, version 2. Not opened yet.`)).toBeDefined();
    expect(notices()).toEqual([]);
  });
});

describe("a proposal with the client", () => {
  it("is sent again by email from beside its link", async () => {
    api.proposals = [withClient(), ...api.proposals.slice(1)];
    api.change(GALA, { currentVersion: 3 });
    desk();
    const panel = await open();
    expect((await panel.findByRole("button", { name: "Send it again by email…" })).className).toBe("enq-quiet");
    expect(panel.getByRole("button", { name: "Issue a new link…" }).className).toBe("enq-quiet");
    press(panel, "Send it again by email…");
    expect(await panel.findByText("Send version 3 to Fiona Baird?")).toBeDefined();
    expect(panel.getByTestId("email-question").textContent).toContain("Your updated proposal from Trades Hall Glasgow: Autumn gala");
    expect(panel.getByTestId("link-does").textContent).toBe("With a new link, nothing is emailed; you send the link.");
    press(panel, "Send it by email");
    expect(await panel.findByText(`Emailed to ${FIONA} today at 11:00, version 3. Not opened yet.`)).toBeDefined();
    expect(api.presses[0]).toMatchObject({ version: 3, expectedStatus: "sent" });
  });

  it("has its link alone with an API one release behind", async () => {
    api.proposals = [withClient(), ...api.proposals.slice(1)];
    api.readsEmails = noRoute;
    desk();
    const panel = await open();
    await waitFor(() => { expect(api.times("GET", "/emails")).toBe(1); });
    expect(panel.getByRole("button", { name: "Issue a new link…" }).className).toBe("enq-cta");
    expect(panel.queryByRole("button", { name: /email/iu })).toBeNull();
    press(panel, "Issue a new link…");
    expect(panel.getByRole("button", { name: "Issue the link" })).toBeDefined();
  });
});

it("reads nothing of emails for a proposal with no version, and offers none", async () => {
  api.change(GALA, { currentVersion: 0 });
  desk();
  const panel = await open();
  expect(panel.queryByRole("button", { name: "Send to the client…" })).toBeNull();
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 300); }); });
  expect(api.times("GET", "/emails")).toBe(0);
});
