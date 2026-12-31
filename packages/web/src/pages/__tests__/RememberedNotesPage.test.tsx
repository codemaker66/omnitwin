import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DIETARY_MEMORY_CONSENT, DIETARY_NOTE_RETENTION, type RememberedDietaryNote } from "@omnitwin/types";
import { RememberedNotesPage } from "../RememberedNotesPage.js";
import { ApiError } from "../../api/client.js";
import { bareAnswer, clientFailure, jsonAnswer, unreadableAnswer } from "../../test/client-failure.js";

// The client's own page for remembered allergy notes: they can see what is
// kept, from which layout, what they agreed to and when, and remove it at
// any time, with the consequence said before they press.

const { listMock, removeMock } = vi.hoisted(() => ({ listMock: vi.fn(), removeMock: vi.fn() }));
vi.mock("../../api/dietary-memory.js", () => ({
  listRememberedDietaryNotes: listMock,
  removeRememberedDietaryNote: removeMock,
}));

const WORDING = `${DIETARY_MEMORY_CONSENT.question} ${DIETARY_MEMORY_CONSENT.detail}`;

function note(overrides: Partial<RememberedDietaryNote> = {}): RememberedDietaryNote {
  return {
    id: "00000000-0000-4000-8000-0000000000f1",
    venueId: "00000000-0000-4000-8000-000000000001",
    venueName: "Trades Hall",
    otherAllergies: "Two guests: sesame, severe.",
    consentWording: WORDING,
    consentedAt: "2026-10-17T10:00:00.000Z",
    updatedAt: "2026-11-03T09:00:00.000Z",
    sourceLayout: { id: "00000000-0000-4000-8000-0000000000aa", name: "Annual dinner" },
    ...overrides,
  };
}

function renderPage(): void {
  render(<MemoryRouter><RememberedNotesPage /></MemoryRouter>);
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

describe("remembered allergy notes", () => {
  it("shows each note with where it came from, when it was agreed and the words agreed to", async () => {
    listMock.mockResolvedValue([note()]);
    renderPage();
    expect(screen.getByText("Loading your remembered notes…")).toBeTruthy();

    const item = (await screen.findByText("Two guests: sesame, severe.")).closest("li");
    if (item === null) throw new Error("note card missing");
    const card = within(item);
    expect(card.getByText("Trades Hall")).toBeTruthy();
    expect(item.textContent).toContain("Remembered on 17 October 2026 · last saved 3 November 2026 · from your layout “Annual dinner”");
    expect(card.getByText("What you agreed to")).toBeTruthy();
    expect(card.getByText(WORDING)).toBeTruthy();
    const remove = card.getByRole("button", { name: "Remove this note" });
    const consequence = document.getElementById(remove.getAttribute("aria-describedby") ?? "");
    expect(consequence?.textContent).toContain(`keeps it until ${String(DIETARY_NOTE_RETENTION.daysAfterEvent)} days`);
  });

  it("dates a note by the venue's own clock", async () => {
    // Half past midnight in Glasgow on 18 July; a venue in New York is still on the 17th.
    const late = "2026-07-17T23:30:00.000Z";
    listMock.mockResolvedValue([
      note({ consentedAt: late, updatedAt: late, venueTimeZone: "Europe/London" }),
      note({ id: "00000000-0000-4000-8000-0000000000f2", venueName: "Harbour House", consentedAt: late, updatedAt: late, venueTimeZone: "America/New_York" }),
    ]);
    renderPage();
    const cards = await screen.findAllByRole("listitem");
    const of = (venue: string): string => cards.map((card) => card.textContent ?? "").find((words) => words.includes(venue)) ?? "";
    expect(of("Trades Hall")).toContain("Remembered on 18 July 2026");
    expect(of("Harbour House")).toContain("Remembered on 17 July 2026");
  });

  it("removes a note at once and says what that means for the next layout", async () => {
    listMock.mockResolvedValue([note()]);
    removeMock.mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Remove this note" }));
    await waitFor(() => { expect(removeMock).toHaveBeenCalledWith(note().id); });
    const status = await screen.findByRole("status");
    expect(status.textContent).toMatch(/^Removed from your account on .+\. Your next layout at Trades Hall will not be filled in\.$/u);
    expect(screen.queryByText("Two guests: sesame, severe.")).toBeNull();
  });

  it("says the day a note was removed by the venue's own clock", async () => {
    // The 18th already in Glasgow and on a device that keeps UTC; Harbour House, in New York, is still on the 17th.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-07-18T01:30:00.000Z") });
    try {
      listMock.mockResolvedValue([note({ venueName: "Harbour House", venueTimeZone: "America/New_York" })]);
      removeMock.mockResolvedValue(undefined);
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: "Remove this note" }));
      expect((await screen.findByRole("status")).textContent)
        .toBe("Removed from your account on 17 July 2026. Your next layout at Harbour House will not be filled in.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the note, does not say that it was not removed, and offers a way forward when no answer comes", async () => {
    listMock.mockResolvedValue([note()]);
    removeMock.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Remove this note" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("The note may not have been removed. Network error — check your connection. Try again, or ask the venue's events team to remove it.");
    expect(screen.getByText("Two guests: sesame, severe.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove this note" })).toBeTruthy();
  });

  // The answers the removal can meet, as the API and the proxy in front of it send them: the API's own failure and its
  // limiter in its catch-all words, which the page says plainly; its refusal for want of a database connection; and a
  // proxy's bare status while the API restarts. Each asks for another go once, in the page's own words.
  it.each([
    ["the API's own failure", jsonAnswer({ error: "Internal server error.", code: "INTERNAL_ERROR" }, 500),
      "The note may not have been removed. No clear answer came back (error 500). Try again, or ask the venue's events team to remove it."],
    ["the API's limit on requests", jsonAnswer({ error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: { retryAfterSeconds: 42 } }, 429),
      "The note was not removed. That did not work (error 429). Try again, or ask the venue's events team to remove it."],
    ["no database connection in time", jsonAnswer({ error: "Venviewer is too busy to do this just now. Try again in a moment.", code: "DB_POOL_FULL" }, 503),
      "The note may not have been removed. Venviewer is too busy to do this just now. Try again, or ask the venue's events team to remove it."],
    ["a proxy's bare 502", bareAnswer(502),
      "The note may not have been removed. No clear answer came back (error 502). Try again, or ask the venue's events team to remove it."],
  ])("asks for another go once after %s, in the page's own words", async (_case, answer, said) => {
    listMock.mockResolvedValue([note()]);
    removeMock.mockRejectedValue(await clientFailure(answer, "DELETE"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Remove this note" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(said);
  });

  it("never says that the note was not removed when the API took the removal and its answer could not be read", async () => {
    listMock.mockResolvedValue([note()]);
    removeMock.mockRejectedValue(await clientFailure(unreadableAnswer(), "DELETE"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Remove this note" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("It reached us, but the answer could not be read. Reload to see where it stands before you try again.");
  });

  it("asks only for the sign-in again when it has run out, which another go would meet the same", async () => {
    listMock.mockResolvedValue([note()]);
    removeMock.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Remove this note" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The note was not removed. Session expired — please sign in again.");
  });

  // The route's own answer when the note is not on the account: a removal before this one went through unanswered (a
  // bare 502, then Try again), or the events team took it off. What the guest asked for is so.
  it("takes the route's answer that the note is not remembered as the note gone, and asks nothing more", async () => {
    listMock.mockResolvedValue([note()]);
    removeMock.mockRejectedValue(await clientFailure(jsonAnswer({
      error: "That note is not remembered with your account. It may already have been removed; reload to see what is kept.",
      code: "NOT_FOUND",
    }, 404), "DELETE"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Remove this note" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toBe("No longer remembered with your account. Your next layout at Trades Hall will not be filled in.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Two guests: sesame, severe.")).toBeNull();
  });

  // A switched-off button that has the keyboard drops it. While the removal works the button only says it takes no
  // press; the test page does not drop focus as a browser does, so what tells this from the switched-off button here is
  // aria-disabled present and disabled absent. The lab's journey reads where a browser puts the keyboard.
  it("says Remove is busy while it works, keeps it a button that has the keyboard, and removes once however often pressed", async () => {
    let answer: (failure: unknown) => void = () => undefined;
    listMock.mockResolvedValue([note()]);
    removeMock.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { answer = reject; }));
    renderPage();
    const remove = await screen.findByRole("button", { name: "Remove this note" });
    act(() => { remove.focus(); });
    fireEvent.click(remove);
    const busy = await screen.findByRole("button", { name: "Removing…" });
    expect(busy).toBe(remove);
    expect(busy.getAttribute("aria-disabled")).toBe("true");
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(busy);
    fireEvent.click(busy);
    fireEvent.click(busy);
    expect(removeMock).toHaveBeenCalledTimes(1);

    await act(async () => { answer(await clientFailure(bareAnswer(502), "DELETE")); });
    await screen.findByRole("alert");
    const again = screen.getByRole("button", { name: "Remove this note" });
    expect(again.getAttribute("aria-disabled")).toBeNull();
    expect(again.getAttribute("aria-busy")).toBe("false");
    expect(document.activeElement).toBe(again);
  });

  it("puts the keyboard on the page's heading when the card that had it leaves, never on nothing", async () => {
    listMock.mockResolvedValue([note()]);
    removeMock.mockResolvedValue(undefined);
    renderPage();
    const remove = await screen.findByRole("button", { name: "Remove this note" });
    act(() => { remove.focus(); });
    fireEvent.click(remove);
    await screen.findByRole("status");
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Remembered allergy notes" })); });
  });

  it("says plainly when nothing is remembered, and that nothing is kept without a tick", async () => {
    listMock.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText("No allergy notes are remembered with your account.")).toBeTruthy();
    expect(screen.getByText(/nothing is kept unless you tick it/u)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the planner" }).getAttribute("href")).toBe("/plan");
  });

  it("says plainly that the notes could not be loaded when the API answers with its own catch-all", async () => {
    listMock.mockRejectedValueOnce(await clientFailure(jsonAnswer({ error: "Internal server error.", code: "INTERNAL_ERROR" }, 500), "GET"));
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.querySelector("p")?.textContent).toBe("Your remembered notes could not be loaded. That did not work (error 500). Try again in a moment.");
  });

  it("offers to try again when the notes cannot be loaded", async () => {
    listMock.mockRejectedValueOnce(new ApiError(503, "The service is busy.", "UNAVAILABLE")).mockResolvedValueOnce([note()]);
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Your remembered notes could not be loaded. The service is busy.");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Two guests: sesame, severe.")).toBeTruthy();
    expect(listMock).toHaveBeenCalledTimes(2);
  });
});
