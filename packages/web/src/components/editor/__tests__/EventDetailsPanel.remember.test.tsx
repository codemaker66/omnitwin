import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  DIETARY_MEMORY_CONSENT,
  emptyDietarySummary,
  emptyEventInstructions,
  type EventInstructions,
  type RememberedDietaryNote,
} from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { ApiError } from "../../../api/client.js";
import { bareAnswer, clientFailure, jsonAnswer, unreadableAnswer } from "../../../test/client-failure.js";

// "Ask once, then remember" in the planner's Event details sheet: the box
// beside a client's allergy note starts unticked, a tick remembers the note
// after the layout saves, the client's next layout is filled in from it, an
// untick removes it, and nobody else is offered the box.

const { getConfigMock, patchMock, listMock, rememberMock, removeMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn((_configId: string, _body: { readonly instructions: EventInstructions }) => Promise.resolve({})),
  listMock: vi.fn(),
  rememberMock: vi.fn(),
  removeMock: vi.fn(() => Promise.resolve()),
}));

vi.mock("../../../api/configurations.js", () => ({
  getConfig: getConfigMock,
  patchConfigMetadata: patchMock,
}));
vi.mock("../../../api/dietary-memory.js", () => ({
  listRememberedDietaryNotes: listMock,
  rememberDietaryNote: rememberMock,
  removeRememberedDietaryNote: removeMock,
}));

const CLIENT: AuthUser = { id: "client-1", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "Morag" };
const STAFF: AuthUser = { id: "staff-1", email: "staff@example.test", role: "staff", platformRole: "none", venueId: "venue-1", name: "Callum" };
const NOTE = "Two guests: sesame, severe.";

function remembered(overrides: Partial<RememberedDietaryNote> = {}): RememberedDietaryNote {
  return {
    id: "00000000-0000-4000-8000-0000000000f1",
    venueId: "venue-1",
    venueName: "Trades Hall",
    otherAllergies: NOTE,
    consentWording: `${DIETARY_MEMORY_CONSENT.question} ${DIETARY_MEMORY_CONSENT.detail}`,
    consentedAt: "2026-10-17T10:00:00.000Z",
    updatedAt: "2026-10-17T10:00:00.000Z",
    sourceLayout: { id: "cfg-last-year", name: "Annual dinner 2026" },
    ...overrides,
  };
}

function layout(options: { owner?: string; dietaryNote?: string | null; instructions?: boolean } = {}) {
  const note = options.dietaryNote ?? null;
  const instructions = options.instructions ?? true;
  return {
    id: "cfg-now",
    venueId: "venue-1",
    userId: options.owner ?? CLIENT.id,
    metadata: instructions
      ? { instructions: { ...emptyEventInstructions(), specialInstructions: "Loaded", dietary: note === null ? null : { ...emptyDietarySummary(), otherAllergies: note } } }
      : null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks keeps a once-only answer a test left unused, which would
  // then answer the next test's opening read. Each test gives getConfig its own.
  getConfigMock.mockReset();
  listMock.mockResolvedValue([]);
  useAuthStore.getState().setUser(CLIENT);
  useEditorStore.setState({ configId: "cfg-now", isPublicPreview: false });
});
afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
  // The page keeps a sheet that went unanswered (event-details-kept.ts): the next test has a page of its own.
  forgetUnsentWords();
});

function box(): HTMLInputElement {
  return screen.getByRole("checkbox", { name: DIETARY_MEMORY_CONSENT.question });
}

async function openWithNote(note: string): Promise<void> {
  render(<EventDetailsPanel open onClose={() => undefined} />);
  await screen.findByDisplayValue("Loaded");
  if (screen.queryByPlaceholderText(/One guest: shellfish/u) === null) {
    fireEvent.click(screen.getByRole("button", { name: /Add dietary counts/u }));
  }
  fireEvent.change(screen.getByPlaceholderText(/One guest: shellfish/u), { target: { value: note } });
}

describe("the first ask", () => {
  it("offers the box, unticked, with the words the API records, once a note is written", async () => {
    getConfigMock.mockResolvedValue(layout());
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue("Loaded");
    fireEvent.click(screen.getByRole("button", { name: /Add dietary counts/u }));
    expect(screen.queryByRole("checkbox", { name: DIETARY_MEMORY_CONSENT.question })).toBeNull();

    fireEvent.change(screen.getByPlaceholderText(/One guest: shellfish/u), { target: { value: NOTE } });
    expect(box().checked).toBe(false);
    const detailId = box().getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(detailId)?.textContent).toBe(DIETARY_MEMORY_CONSENT.detail);
  });

  it("without a tick, saves the layout and remembers nothing", async () => {
    getConfigMock.mockResolvedValue(layout());
    await openWithNote(NOTE);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    expect(rememberMock).not.toHaveBeenCalled();
    expect(removeMock).not.toHaveBeenCalled();
  });

  it("with a tick, saves the layout first and then remembers its note", async () => {
    getConfigMock.mockResolvedValue(layout());
    rememberMock.mockResolvedValue(remembered({ sourceLayout: { id: "cfg-now", name: "This year" } }));
    await openWithNote(NOTE);
    fireEvent.click(box());
    expect(screen.getByText("Unsaved changes")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(rememberMock).toHaveBeenCalledWith("cfg-now"); });
    expect(patchMock.mock.invocationCallOrder[0]).toBeLessThan(rememberMock.mock.invocationCallOrder[0] ?? 0);
    await screen.findByText(/Remembered with your account since 17 October 2026\./u);
    expect(box().checked).toBe(true);
  });

  it("does not call the next layout's sheet saved when the note it was still remembering is", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    let land: () => void = () => undefined;
    rememberMock.mockReturnValueOnce(new Promise((resolve) => { land = () => { resolve(remembered()); }; }));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue("Loaded");
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(rememberMock).toHaveBeenCalledTimes(1); });
    getConfigMock.mockResolvedValue(layout({ dietaryNote: "One guest: milk." }));
    act(() => { useEditorStore.setState({ configId: "cfg-next" }); });
    await screen.findByDisplayValue("One guest: milk.");

    await act(async () => { land(); await Promise.resolve(); });

    await waitFor(() => { expect(screen.queryByRole("button", { name: "Saving…" })).toBeNull(); });
    expect(patchMock).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Saved at/u)).toBeNull();
  });

  it("says plainly when the layout saved but the note was not remembered", async () => {
    getConfigMock.mockResolvedValue(layout());
    rememberMock.mockRejectedValue(new ApiError(503, "The service is busy.", "UNAVAILABLE"));
    await openWithNote(NOTE);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    // A server's failure can come after its commit: "was not" is a refusal's word.
    expect(alert.textContent).toBe("Your layout is saved, but the note may not have been remembered. The service is busy. Save again to try once more.");
  });

  it("says once how to try again after a bare 502, in the sheet's own words", async () => {
    getConfigMock.mockResolvedValue(layout());
    rememberMock.mockRejectedValue(await clientFailure(bareAnswer(502), "PUT"));
    await openWithNote(NOTE);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("Your layout is saved, but the note may not have been remembered. No clear answer came back (error 502). Save again to try once more.");
  });

  // The API's catch-all answers, as it sends them: its own failure, and its limiter's (the wait in its details).
  it.each([
    ["its own failure", jsonAnswer({ error: "Internal server error.", code: "INTERNAL_ERROR" }, 500), "may not have been", "No clear answer came back (error 500)."],
    ["its limit on requests", jsonAnswer({ error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: { retryAfterSeconds: 42 } }, 429), "was not", "That did not work (error 429)."],
  ])("says the API's answer of %s in plain words, and once how to try again", async (_case, answer, was, said) => {
    getConfigMock.mockResolvedValue(layout());
    rememberMock.mockRejectedValue(await clientFailure(answer, "PUT"));
    await openWithNote(NOTE);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe(`Your layout is saved, but the note ${was} remembered. ${said} Save again to try once more.`);
  });

  it("never says that a note is remembered when the API no longer has the layout it is on", async () => {
    getConfigMock.mockResolvedValue(layout());
    rememberMock.mockRejectedValue(await clientFailure(jsonAnswer({ error: "That layout is not one of your saved layouts. Open it from your account and save it again.", code: "NOT_FOUND" }, 404), "PUT"));
    await openWithNote(NOTE);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Your layout is saved, but the note was not remembered. That layout is not one of your saved layouts.");
  });

  it("never says the note was not remembered when the API took it and only its answer could not be read", async () => {
    getConfigMock.mockResolvedValue(layout());
    rememberMock.mockRejectedValue(await clientFailure(unreadableAnswer(), "PUT"));
    await openWithNote(NOTE);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("Your layout is saved. The note reached us, but the answer could not be read. Reload to see whether it is remembered before you save again.");
  });

  it("saving again after that tries the note once more without writing the layout a second time", async () => {
    // The box started ticked, so after the layout saves nothing on the sheet
    // differs from what it opened with: the second Save must still do what
    // the words above promise.
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    rememberMock
      .mockRejectedValueOnce(new ApiError(503, "The service is busy.", "UNAVAILABLE"))
      .mockResolvedValueOnce(remembered({ otherAllergies: `${NOTE} One vegan.`, sourceLayout: { id: "cfg-now", name: "This year" } }));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    fireEvent.change(await screen.findByDisplayValue(NOTE), { target: { value: `${NOTE} One vegan.` } });
    expect(box().checked).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/Save again to try once more\./u);
    expect(patchMock).toHaveBeenCalledTimes(1);
    // The layout now holds the note this save wrote.
    getConfigMock.mockResolvedValue(layout({ dietaryNote: `${NOTE} One vegan.` }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(rememberMock).toHaveBeenCalledTimes(2); });
    expect(patchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

// The API remembers the note the layout holds when it is asked: it copies it
// there. A save that writes the layout puts the sheet's note there first. One
// that writes nothing (only the box changed, or a retry) must not remember
// words a colleague saved since the sheet opened: the client never saw them,
// and their consent was given for the note on their screen.
describe("remembering a note the client has not seen", () => {
  const STAFF_NOTE = `${NOTE} One guest: peanut, severe.`;
  const CHANGED = "This layout's allergy note has changed since you opened it. Reopen the details to see it.";

  /** Presses Save and waits until the save has settled (the button is Save again, and enabled). */
  async function saveAndSettle(): Promise<void> {
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false); });
  }

  it("remembers nothing when the box alone changed and the layout's note has changed since, and says so", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    rememberMock.mockResolvedValue(remembered({ otherAllergies: STAFF_NOTE, sourceLayout: { id: "cfg-now", name: "This year" } }));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    // A colleague saves a newer note while the sheet is open.
    getConfigMock.mockResolvedValue(layout({ dietaryNote: STAFF_NOTE }));

    fireEvent.click(box());
    await saveAndSettle();
    expect(rememberMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(CHANGED);
    expect(patchMock).not.toHaveBeenCalled();
    expect(screen.queryByText(/Saved at/u)).toBeNull();
  });

  it("remembers nothing on an untouched sheet whose box started ticked once the note has changed, and says so", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    rememberMock.mockResolvedValue(remembered({ otherAllergies: STAFF_NOTE, sourceLayout: { id: "cfg-now", name: "This year" } }));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    expect(box().checked).toBe(true);
    getConfigMock.mockResolvedValue(layout({ dietaryNote: STAFF_NOTE }));

    await saveAndSettle();
    // Nothing on this sheet is unsaved, so a refused save that still claimed
    // a time would show it here.
    expect(screen.getByText("No unsaved changes")).toBeTruthy();
    expect(rememberMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(CHANGED);
    expect(patchMock).not.toHaveBeenCalled();
  });

  it("remembers nothing when the layout cannot be read again, says so, and remembers it on the next save", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    rememberMock.mockResolvedValue(remembered({ sourceLayout: { id: "cfg-now", name: "This year" } }));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    fireEvent.click(box());
    getConfigMock.mockRejectedValueOnce(new ApiError(503, "The service is busy.", "UNAVAILABLE"));

    await saveAndSettle();
    expect(rememberMock).not.toHaveBeenCalled();
    // This save wrote nothing to the layout, so it says nothing of saving it.
    expect(screen.getByRole("alert").textContent).toBe("The note was not remembered. The service is busy. Save again to try once more.");

    await saveAndSettle();
    expect(rememberMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(patchMock).not.toHaveBeenCalled();
  });

  it("remembers nothing when the layout's details no longer read as this sheet reads them", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    rememberMock.mockResolvedValue(remembered({ sourceLayout: { id: "cfg-now", name: "This year" } }));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    fireEvent.click(box());
    // The very note on the sheet, beside a value this build's schema refuses:
    // only the refusal of an unreadable copy can keep the note unremembered.
    getConfigMock.mockResolvedValue({
      ...layout({ dietaryNote: NOTE }),
      metadata: {
        instructions: { ...emptyEventInstructions(), specialInstructions: "Loaded", dietary: { ...emptyDietarySummary(), otherAllergies: NOTE } },
        eventKind: "gala",
      },
    });

    await saveAndSettle();
    expect(rememberMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(CHANGED);
  });

  it("remembers the note once when the layout still holds the one on the sheet", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    rememberMock.mockResolvedValue(remembered({ sourceLayout: { id: "cfg-now", name: "This year" } }));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);

    fireEvent.click(box());
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(rememberMock).toHaveBeenCalledTimes(1); });
    // Read once on opening and once, just before, to see the note is the same.
    expect(getConfigMock).toHaveBeenCalledTimes(2);
    expect(patchMock).not.toHaveBeenCalled();
    // The save was the remembered note alone: saved once that step is done.
    expect(await screen.findByText(/Saved at/u)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("remembers nothing on a retry once a colleague has changed the note since the layout saved", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    rememberMock.mockRejectedValueOnce(new ApiError(503, "The service is busy.", "UNAVAILABLE"));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    fireEvent.change(await screen.findByDisplayValue(NOTE), { target: { value: `${NOTE} One vegan.` } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/Save again to try once more\./u);
    getConfigMock.mockResolvedValue(layout({ dietaryNote: STAFF_NOTE }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(CHANGED);
    expect(rememberMock).toHaveBeenCalledTimes(1);
    expect(patchMock).toHaveBeenCalledTimes(1);
  });
});

describe("the next event", () => {
  it("fills in a new layout from the remembered note, says where it came from, and saves it as use", async () => {
    getConfigMock.mockResolvedValue(layout({ instructions: false }));
    listMock.mockResolvedValue([remembered()]);
    rememberMock.mockResolvedValue(remembered({ sourceLayout: { id: "cfg-now", name: "This year" } }));
    render(<EventDetailsPanel open onClose={() => undefined} />);

    expect(await screen.findByDisplayValue(NOTE)).toBeTruthy();
    expect(screen.getByText("Filled in from the note you asked us to remember on 17 October 2026.")).toBeTruthy();
    expect(box().checked).toBe(true);
    expect(screen.getByText("Unsaved changes")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    expect(patchMock.mock.calls[0]?.[1].instructions.dietary?.otherAllergies).toBe(NOTE);
    await waitFor(() => { expect(rememberMock).toHaveBeenCalledWith("cfg-now"); });
  });

  it("lets the client leave the remembered note out of this event", async () => {
    getConfigMock.mockResolvedValue(layout({ instructions: false }));
    listMock.mockResolvedValue([remembered()]);
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    fireEvent.click(screen.getByRole("button", { name: "Leave it out of this event" }));
    expect(screen.queryByDisplayValue(NOTE)).toBeNull();
    expect(screen.getByRole("button", { name: "Fill in your remembered note" })).toBeTruthy();
  });

  it("does not fill in a layout already worked on, but offers the note by hand", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: "" }));
    listMock.mockResolvedValue([remembered()]);
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue("Loaded");
    expect(screen.queryByDisplayValue(NOTE)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Fill in your remembered note" }));
    expect(screen.getByDisplayValue(NOTE)).toBeTruthy();
    expect(box().checked).toBe(true);
  });

  it("never fills in from a note remembered for another venue", async () => {
    getConfigMock.mockResolvedValue(layout({ instructions: false }));
    listMock.mockResolvedValue([remembered({ venueId: "venue-2" })]);
    render(<EventDetailsPanel open onClose={() => undefined} />);
    expect(await screen.findByRole("button", { name: /Add dietary counts/u })).toBeTruthy();
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByDisplayValue(NOTE)).toBeNull();
    expect(screen.queryByRole("button", { name: "Fill in your remembered note" })).toBeNull();
  });
});

// T-881: the sheet asks before it closes over something not saved.
describe("closing the sheet over the allergy note", () => {
  const closeSheet = (): void => { fireEvent.click(within(screen.getByRole("contentinfo")).getByRole("button", { name: "Close" })); };
  const saveAndClose = (): void => { fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Save and close" })); };

  it("asks about a note filled in from the last event, which is not on this layout until it is saved", async () => {
    getConfigMock.mockResolvedValue(layout({ instructions: false }));
    listMock.mockResolvedValue([remembered()]);
    rememberMock.mockResolvedValue(remembered({ sourceLayout: { id: "cfg-now", name: "This year" } }));
    const onClose = vi.fn();
    render(<EventDetailsPanel open onClose={onClose} />);
    await screen.findByDisplayValue(NOTE);

    closeSheet();
    expect(onClose).not.toHaveBeenCalled();
    saveAndClose();

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
    expect(patchMock.mock.calls[0]?.[1].instructions.dietary?.otherAllergies).toBe(NOTE);
  });

  it("has the browser ask nothing about a note the sheet filled in by itself, and ask once the client has changed something", async () => {
    getConfigMock.mockResolvedValue(layout({ instructions: false }));
    listMock.mockResolvedValue([remembered()]);
    render(<EventDetailsPanel open onClose={() => undefined} />);
    const note = await screen.findByDisplayValue(NOTE);
    const browserAsks = (): boolean => {
      const leaving = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(leaving);
      return leaving.defaultPrevented;
    };
    // Opened again after a reload, it is filled in again.
    expect(browserAsks()).toBe(false);

    fireEvent.change(note, { target: { value: `${NOTE} One: nuts.` } });

    expect(browserAsks()).toBe(true);
  });

  it("asks about a box ticked while it waited for the save, and not over the box", async () => {
    getConfigMock.mockResolvedValue(layout());
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((resolve) => { land = () => { resolve({}); }; }));
    const onClose = vi.fn();
    render(<EventDetailsPanel open onClose={onClose} />);
    await screen.findByDisplayValue("Loaded");
    fireEvent.click(screen.getByRole("button", { name: /Add dietary counts/u }));
    fireEvent.change(screen.getByPlaceholderText(/One guest: shellfish/u), { target: { value: NOTE } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    closeSheet();

    // A change of mind about the box is going on with the sheet too: the close is called off.
    fireEvent.click(box());
    await act(async () => { land(); await Promise.resolve(); });

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    closeSheet();
    expect(screen.getByRole("alertdialog", { name: "Save before closing?" })).toBeTruthy();
  });

  it("stays called off when the box is put back as it was before the save lands", async () => {
    getConfigMock.mockResolvedValue(layout());
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((resolve) => { land = () => { resolve({}); }; }));
    const onClose = vi.fn();
    render(<EventDetailsPanel open onClose={onClose} />);
    await screen.findByDisplayValue("Loaded");
    fireEvent.click(screen.getByRole("button", { name: /Add dietary counts/u }));
    fireEvent.change(screen.getByPlaceholderText(/One guest: shellfish/u), { target: { value: NOTE } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    closeSheet();
    fireEvent.click(box());
    fireEvent.click(box());

    await act(async () => { land(); await Promise.resolve(); });

    await waitFor(() => { expect(screen.queryByRole("button", { name: "Saving…" })).toBeNull(); });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("does not close for a click beside it while the note is still being remembered, so that a refusal is seen", async () => {
    getConfigMock.mockResolvedValue(layout({ instructions: false }));
    listMock.mockResolvedValue([remembered()]);
    let refuse: (reason: unknown) => void = () => undefined;
    rememberMock.mockReturnValue(new Promise((_resolve, reject) => { refuse = reject; }));
    const onClose = vi.fn();
    render(<EventDetailsPanel open onClose={onClose} />);
    await screen.findByDisplayValue(NOTE);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // The layout is saved by now, and nothing typed is unsaved; the note is still on its way to being remembered.
    await waitFor(() => { expect(rememberMock).toHaveBeenCalledTimes(1); });

    fireEvent.click(screen.getByRole("dialog", { name: "Event details" }));
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { refuse(new ApiError(503, "The service is busy.", "UNAVAILABLE")); await Promise.resolve(); });
    expect((await screen.findByRole("alert")).textContent).toContain("the note may not have been remembered");
  });

  it("still asks when the save that landed changed what is remembered as well as the layout", async () => {
    getConfigMock.mockResolvedValue(layout({ instructions: false }));
    listMock.mockResolvedValue([remembered()]);
    rememberMock.mockResolvedValue(remembered({ sourceLayout: { id: "cfg-now", name: "This year" } }));
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce(() => new Promise<object>((resolve) => { land = () => { resolve({}); }; }));
    const onClose = vi.fn();
    render(<EventDetailsPanel open onClose={onClose} />);
    const note = await screen.findByDisplayValue(NOTE);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    fireEvent.change(note, { target: { value: `${NOTE} One: nuts.` } });
    closeSheet();

    await act(async () => { land(); await Promise.resolve(); });

    expect(await screen.findByRole("alertdialog", { name: "Save before closing?" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not wait for ever for the note to be remembered, and does not say it was not", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      getConfigMock.mockResolvedValue(layout({ instructions: false }));
      listMock.mockResolvedValue([remembered()]);
      rememberMock.mockReturnValue(new Promise(() => undefined));
      const onClose = vi.fn();
      render(<EventDetailsPanel open onClose={onClose} />);
      await screen.findByDisplayValue(NOTE);
      closeSheet();
      saveAndClose();
      await waitFor(() => { expect(rememberMock).toHaveBeenCalledTimes(1); });
      expect(onClose).not.toHaveBeenCalled();

      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });

      expect(screen.getByRole("alert").textContent).toBe("Your layout is saved, but the note may not have been remembered. The server did not answer in time. Save again to try once more.");
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes once saved, and never asks again, when the words typed and ticked are the ones already remembered from this layout", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: "One guest: nuts." }));
    listMock.mockResolvedValue([remembered({ sourceLayout: { id: "cfg-now", name: "This year" } })]);
    const onClose = vi.fn();
    render(<EventDetailsPanel open onClose={onClose} />);
    fireEvent.change(await screen.findByDisplayValue("One guest: nuts."), { target: { value: NOTE } });
    fireEvent.click(box());

    closeSheet();
    saveAndClose();

    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
    expect(patchMock).toHaveBeenCalledTimes(1);
    expect(rememberMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("taking it back", () => {
  it("unticking says what saving will do, then removes the remembered note", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    expect(box().checked).toBe(true);

    fireEvent.click(box());
    expect(screen.getByText("Saving removes the remembered note from your account. This layout keeps its note until 30 days after the event or, "
      + "with no dated event, until 24 months after the layout last changed.")).toBeTruthy();
    // The box's own words, recorded as what the client agreed to, give the period after an event alone (T-1016).
    expect(document.getElementById(screen.getByDisplayValue(NOTE).getAttribute("aria-describedby") ?? "")?.textContent)
      .toContain("With no dated event, this layout's note is removed 24 months after the layout last changed.");
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(removeMock).toHaveBeenCalledWith(remembered().id); });
    expect(rememberMock).not.toHaveBeenCalled();
    // Only the box changed: the layout's details, read when the sheet opened,
    // are not written back over whatever a colleague has saved since.
    expect(patchMock).not.toHaveBeenCalled();
    // Saved once the remembered note is removed.
    expect(await screen.findByText(/Saved at/u)).toBeTruthy();
  });

  it("says only that the remembered note may not have been removed when the box alone changed and removing it fails", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    removeMock.mockRejectedValueOnce(new ApiError(503, "The service is busy.", "UNAVAILABLE"));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);

    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    // This save wrote nothing to the layout, so it says nothing of saving it.
    expect(alert.textContent).toBe("The remembered note may not have been removed. The service is busy. Save again to try once more.");
    expect(patchMock).not.toHaveBeenCalled();
  });

  it("says that the removal went through when the API took it and only its answer could not be read", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    removeMock.mockRejectedValueOnce(await clientFailure(unreadableAnswer(), "DELETE"));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);

    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    // This save wrote nothing to the layout, so it says nothing of saving it.
    expect(alert.textContent).toBe("The removal reached us, but the answer could not be read. Reload to see whether the note is still remembered before you save again.");
    expect(patchMock).not.toHaveBeenCalled();
  });

  // The API's own answer that the note is not on the account: an earlier removal went through unanswered, or it was
  // taken off on the remembered notes page or by the events team. What the client asked for is so.
  const GONE = (): Promise<ApiError> => clientFailure(jsonAnswer({
    error: "That note is not remembered with your account. It may already have been removed; reload to see what is kept.", code: "NOT_FOUND",
  }, 404), "DELETE");
  const isTakenBack = async (): Promise<void> => {
    expect(await screen.findByText(/Saved at/u)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/was not removed|may not have been removed/u)).toBeNull();
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(box().checked).toBe(false);
    expect(patchMock).not.toHaveBeenCalled();
  };

  it("is done when a second Save finds the note gone, after the first one's answer was lost", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    removeMock.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "DELETE")).mockRejectedValueOnce(await GONE());
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The remembered note may not have been removed.");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await isTakenBack();
    expect(removeMock).toHaveBeenCalledTimes(2);
  });

  it("is done when the note was taken off elsewhere while the sheet was open", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    removeMock.mockRejectedValueOnce(await GONE());
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await isTakenBack();
    expect(removeMock).toHaveBeenCalledTimes(1);
  });

  it("never takes a note for gone from a 404 that is not the API's own", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    removeMock.mockRejectedValueOnce(await clientFailure(bareAnswer(404), "DELETE"));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The remembered note was not removed.");
    expect(screen.queryByText(/Saved at/u)).toBeNull();
  });

  it("says the layout is saved when it was, and that the remembered note may not have been removed", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    removeMock.mockRejectedValueOnce(new ApiError(503, "The service is busy.", "UNAVAILABLE"));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    fireEvent.change(await screen.findByDisplayValue(NOTE), { target: { value: `${NOTE} One vegan.` } });

    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Your layout is saved, but the remembered note may not have been removed. The service is busy. Save again to try once more.");
    expect(patchMock).toHaveBeenCalledTimes(1);
  });

  it("ticking the box on a note already saved remembers it and writes nothing to the layout", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    rememberMock.mockResolvedValue(remembered({ sourceLayout: { id: "cfg-now", name: "This year" } }));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    expect(box().checked).toBe(false);

    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(rememberMock).toHaveBeenCalledTimes(1); });
    expect(rememberMock).toHaveBeenCalledWith("cfg-now");
    expect(patchMock).not.toHaveBeenCalled();
    expect(removeMock).not.toHaveBeenCalled();
  });

  it("emptying the note on one layout leaves the remembered note alone", async () => {
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    render(<EventDetailsPanel open onClose={() => undefined} />);
    fireEvent.change(await screen.findByDisplayValue(NOTE), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    expect(removeMock).not.toHaveBeenCalled();
    expect(rememberMock).not.toHaveBeenCalled();
  });
});

describe("who is offered the box", () => {
  it("never staff, who cannot agree for a client", async () => {
    useAuthStore.getState().setUser(STAFF);
    getConfigMock.mockResolvedValue(layout({ dietaryNote: NOTE }));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    expect(screen.queryByRole("checkbox", { name: DIETARY_MEMORY_CONSENT.question })).toBeNull();
    expect(listMock).not.toHaveBeenCalled();
  });

  it("never on another person's layout, and saving there remembers nothing", async () => {
    getConfigMock.mockResolvedValue(layout({ owner: "someone-else", dietaryNote: NOTE }));
    listMock.mockResolvedValue([remembered()]);
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue(NOTE);
    expect(screen.queryByRole("checkbox", { name: DIETARY_MEMORY_CONSENT.question })).toBeNull();
    fireEvent.change(screen.getByDisplayValue(NOTE), { target: { value: `${NOTE} One vegan.` } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    expect(rememberMock).not.toHaveBeenCalled();
    expect(removeMock).not.toHaveBeenCalled();
  });
});
