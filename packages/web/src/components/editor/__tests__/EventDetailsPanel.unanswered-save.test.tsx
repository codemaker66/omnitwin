import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ApiError } from "../../../api/client.js";

// T-935: a save that ended with no answer may be on the layout all the same.
// Words the person then took back out, by putting the old ones back, counted as
// nobody's change, so the next save left them on the layout and said nothing.
// The sheet now reads the layout again before that next save.

interface Collision { readonly at: string; readonly stored?: unknown }

const { getConfigMock, patchMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn((_configId: string, _body: { readonly instructions: EventInstructions }, _signal?: AbortSignal, _options?: { readonly instructionsBase?: EventInstructions; readonly instructionsToReplace?: readonly Collision[] }) =>
    Promise.resolve<object>({})),
}));

vi.mock("../../../api/configurations.js", () => ({
  getConfig: getConfigMock,
  patchConfigMetadata: patchMock,
}));

const OPENED: EventInstructions = {
  ...emptyEventInstructions(),
  specialInstructions: "Old text",
  dietary: { ...emptyDietarySummary(), otherAllergies: "One guest: shellfish." },
};
const MINE: EventInstructions = { ...OPENED, specialInstructions: "Piper arrives at 18:40" };
const LOST = new ApiError(0, "Network error: check your connection", "NETWORK_ERROR");
const NOT_CHECKED = "Your last save had no answer, and the layout couldn't be read to check it. What you typed is still here and may not be saved: check your connection, then save again.";

const holding = (instructions: EventInstructions): object => ({ id: "cfg-evt", venueId: "venue-1", userId: null, metadata: { instructions } });

beforeEach(() => {
  vi.clearAllMocks();
  patchMock.mockReset().mockImplementation((_id, body) => Promise.resolve(holding(body.instructions)));
  getConfigMock.mockReset().mockResolvedValue(holding(OPENED));
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(() => { cleanup(); });

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const button = (name: string): HTMLElement => within(footer()).getByRole("button", { name });
const press = (name: string): void => { fireEvent.click(button(name)); };
const instructions = (): HTMLElement => screen.getByPlaceholderText(/^e\.g\. Fire exits/u);
const access = (): HTMLElement => screen.getByPlaceholderText(/^Service entrance/u);
const type = (field: HTMLElement, words: string): void => { fireEvent.change(field, { target: { value: words } }); };
const alertWords = (): string | null => within(footer()).queryByRole("alert")?.textContent ?? null;
const saves = (): number => patchMock.mock.calls.length;
/** What the sheet sent with its nth save, from the first. */
const sent = (n: number): { readonly mine: EventInstructions | undefined; readonly base: EventInstructions | undefined } => {
  const [, body, , options] = patchMock.mock.calls[n - 1] ?? [];
  return { mine: body?.instructions, base: options?.instructionsBase };
};
const logged = (): readonly unknown[] => useActionLogStore.getState().entries.map(({ payload, inverse }) => [inverse, payload].map((side) =>
  (side as { readonly instructions: EventInstructions }).instructions.specialInstructions));

/** The sheet with words typed in Special instructions, and a save of them whose answer never came. `held` is what the layout has by the next read. */
async function unanswered(held: EventInstructions, onClose: () => void = () => undefined): Promise<void> {
  patchMock.mockRejectedValueOnce(LOST);
  render(<EventDetailsPanel open onClose={onClose} />);
  await screen.findByDisplayValue("Old text");
  type(instructions(), MINE.specialInstructions);
  press("Save");
  await within(footer()).findByRole("alert");
  expect(getConfigMock).toHaveBeenCalledTimes(1);
  getConfigMock.mockResolvedValue(holding(held));
}

describe("an Event details save after one that had no answer (T-935)", () => {
  it("takes back out words that were stored after all, when the person has put the old ones back", async () => {
    await unanswered(MINE);
    type(instructions(), "Old text");
    // Nobody knows yet whether the layout holds them, so nothing here is called saved.
    expect(within(footer()).getByText("Unsaved changes")).toBeTruthy();

    press("Save");

    await within(footer()).findByText(/^Saved at /u);
    expect(getConfigMock).toHaveBeenCalledTimes(2);
    expect(saves()).toBe(2);
    expect(sent(2)).toEqual({ mine: OPENED, base: MINE });
    expect(alertWords()).toBeNull();
  });

  it("does the same before it saves and closes, and closes only once that has landed", async () => {
    const onClose = vi.fn();
    await unanswered(MINE, onClose);
    type(instructions(), "Old text");
    type(access(), "Side door only");
    let land: () => void = () => undefined;
    patchMock.mockImplementationOnce((_id, body) => new Promise<object>((resolve) => { land = () => { resolve(holding(body.instructions)); }; }));

    press("Close");
    press("Save and close");

    await waitFor(() => { expect(saves()).toBe(2); });
    expect(sent(2)).toEqual({ mine: { ...OPENED, accessNotes: "Side door only" }, base: MINE });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { land(); await Promise.resolve(); });
    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
  });

  it("asks before it closes, though the sheet reads as it did when it opened", async () => {
    const onClose = vi.fn();
    await unanswered(MINE, onClose);
    type(instructions(), "Old text");

    press("Close");

    expect(within(footer()).getByRole("alertdialog")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    press("Save and close");
    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
    expect(sent(2)).toEqual({ mine: OPENED, base: MINE });
  });

  // Whichever of their two values the sheet shows is sent as a change from the other, so the API refuses it over the colleague's.
  it.each<[string, EventInstructions, EventInstructions]>([
    ["put back the old words", OPENED, MINE],
    ["kept the new ones", MINE, OPENED],
  ])("has a colleague's change made in between to the same field asked about, when the person has %s", async (_what, mine, base) => {
    await unanswered({ ...OPENED, specialInstructions: "Their text" });
    type(instructions(), mine.specialInstructions);
    patchMock.mockRejectedValueOnce(new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED", { sections: ["specialInstructions"], collisions: [{ at: "specialInstructions", stored: "Their text" }] }));

    press("Save");

    expect((await within(footer()).findByRole("group", { name: /^These details changed/u })).textContent).toContain("Their text");
    expect(sent(2)).toEqual({ mine, base });
    expect(instructions()).toHaveProperty("value", mine.specialInstructions);
  });

  it("leaves a colleague's change made in between to another field as it is, and shows it once saved", async () => {
    const both = { ...MINE, accessNotes: "Their access note" };
    await unanswered(both);
    type(instructions(), "Old text");
    patchMock.mockResolvedValueOnce(holding({ ...OPENED, accessNotes: "Their access note" }));

    press("Save");

    await within(footer()).findByText(/^Saved at /u);
    expect(sent(2)).toEqual({ mine: OPENED, base: MINE });
    expect(access()).toHaveProperty("value", "Their access note");
  });

  it("calls the words saved without sending them again when the layout holds them, and records that change once", async () => {
    await unanswered({ ...MINE, accessNotes: "Their access note" });
    expect(logged()).toEqual([]);

    press("Save");

    await within(footer()).findByText(/^Saved at /u);
    expect(saves()).toBe(1);
    expect(alertWords()).toBeNull();
    expect(logged()).toEqual([["Old text", "Piper arrives at 18:40"]]);
    expect(access()).toHaveProperty("value", "Their access note");
    // Settled: the next change is saved from there, with no reading first.
    type(instructions(), "Piper arrives at 18:50");
    press("Save");
    await waitFor(() => { expect(saves()).toBe(2); });
    expect(sent(2).base).toEqual({ ...MINE, accessNotes: "Their access note" });
    expect(getConfigMock).toHaveBeenCalledTimes(2);
    await within(footer()).findByText(/^Saved at /u);
  });

  it("sends them from the opening copy when the layout does not hold them, and says nothing is unsaved when they were put back", async () => {
    await unanswered(OPENED);
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(sent(2)).toEqual({ mine: MINE, base: OPENED });

    cleanup();
    vi.clearAllMocks();
    useActionLogStore.getState().reset();
    useActionLogStore.getState().beginLog("cfg-evt");
    await unanswered(OPENED);
    type(instructions(), "Old text");
    press("Save");
    // Nothing was sent by this press, so it is not called saved either.
    await within(footer()).findByText("No unsaved changes");
    expect(saves()).toBe(1);
    expect(logged()).toEqual([]);
  });

  it("sends nothing, calls nothing saved and keeps the typing when the layout cannot be read, and reads it again the next time", async () => {
    const onClose = vi.fn();
    await unanswered(MINE, onClose);
    getConfigMock.mockRejectedValueOnce(LOST).mockResolvedValueOnce({ id: "cfg-evt", metadata: { instructions: { specialInstructions: 5 } } });
    type(instructions(), "Old text");

    press("Close");
    press("Save and close");
    expect((await within(footer()).findByText(NOT_CHECKED)).getAttribute("role")).toBe("alert");
    expect(onClose).not.toHaveBeenCalled();
    // Nor when what comes back does not read as event details.
    press("Save");
    await waitFor(() => { expect(getConfigMock).toHaveBeenCalledTimes(3); });
    await waitFor(() => { expect(button("Save")).toHaveProperty("disabled", false); });
    expect(alertWords()).toBe(NOT_CHECKED);

    expect(saves()).toBe(1);
    expect(instructions()).toHaveProperty("value", "Old text");
    expect(within(footer()).getByText("Unsaved changes")).toBeTruthy();

    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(sent(2)).toEqual({ mine: OPENED, base: MINE });
  });

  it("gives up on that reading as it does on a save, after fifteen seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await unanswered(MINE);
      getConfigMock.mockReturnValueOnce(new Promise(() => undefined));
      press("Save");
      await act(async () => { await vi.advanceTimersByTimeAsync(15_500); });
      expect(alertWords()).toBe(NOT_CHECKED);
      expect(saves()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves what is typed while the layout is being read as typed, and still to be saved", async () => {
    await unanswered({ ...MINE, accessNotes: "Their access note" });
    let answer: () => void = () => undefined;
    getConfigMock.mockReturnValueOnce(new Promise((resolve) => { answer = () => { resolve(holding({ ...MINE, accessNotes: "Their access note" })); }; }));
    press("Save");
    type(instructions(), "Piper arrives at 18:40, then speeches");

    await act(async () => { answer(); await Promise.resolve(); });

    await waitFor(() => { expect(button("Save")).toHaveProperty("disabled", false); });
    expect(instructions()).toHaveProperty("value", "Piper arrives at 18:40, then speeches");
    expect(access()).toHaveProperty("value", "");
    expect(within(footer()).getByText("Unsaved changes")).toBeTruthy();
  });

  it("reads nothing again after a save the server refused", async () => {
    patchMock.mockRejectedValueOnce(new ApiError(403, "You can't change this layout.", "FORBIDDEN"));
    render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue("Old text");
    type(instructions(), MINE.specialInstructions);
    press("Save");
    await within(footer()).findByRole("alert");
    type(instructions(), "Old text");
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();
    type(instructions(), MINE.specialInstructions);
    press("Save");
    await within(footer()).findByText(/^Saved at /u);
    expect(getConfigMock).toHaveBeenCalledTimes(1);
  });

  it("forgets the unanswered save once the sheet has been opened afresh", async () => {
    patchMock.mockRejectedValueOnce(LOST);
    const sheet = render(<EventDetailsPanel open onClose={() => undefined} />);
    await screen.findByDisplayValue("Old text");
    type(instructions(), MINE.specialInstructions);
    press("Save");
    await within(footer()).findByRole("alert");

    sheet.rerender(<EventDetailsPanel open={false} onClose={() => undefined} />);
    getConfigMock.mockResolvedValue(holding(MINE));
    sheet.rerender(<EventDetailsPanel open onClose={() => undefined} />);

    await screen.findByDisplayValue(MINE.specialInstructions);
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();
  });
});
