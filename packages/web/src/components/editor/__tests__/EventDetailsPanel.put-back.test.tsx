import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emptyDietarySummary, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { layoutStandIn, type LayoutStandIn } from "../../../test/event-details-layout.js";

// T-1016: after a save that had no answer, a field that somebody else has put
// back to exactly how this sheet opened it reads as one that save never reached.
// The next save wrote over it and asked nobody. The sheet now asks about that
// field, where the rest of the reading shows that it was put back, and nowhere
// else.

const { getConfigMock, patchMock } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));

const PUT_BACK = "Your last save had no answer. Somebody may have put these details back as they were, and what you typed is still here, but not saved.";
const CHECKING = "Checking your last save first…";
const letItPass = async (): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(12_500); }); };

let layout: LayoutStandIn;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  layout = layoutStandIn({ specialInstructions: "Old text", accessNotes: "South door." });
  getConfigMock.mockReset().mockImplementation(() => layout.read());
  patchMock.mockReset().mockImplementation((...save: Parameters<LayoutStandIn["lands"]>) => layout.lands(...save));
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const footer = (): HTMLElement => screen.getByRole("contentinfo");
const press = (name: string): void => { fireEvent.click(within(footer()).getByRole("button", { name })); };
const instructions = (): HTMLElement => screen.getByPlaceholderText(/^e\.g\. Fire exits/u);
const access = (): HTMLElement => screen.getByPlaceholderText(/^Service entrance/u);
const type = (field: HTMLElement, words: string): void => { fireEvent.change(field, { target: { value: words } }); };
const notice = (): HTMLElement | null => within(footer()).queryByRole("group");
const saves = (): number => patchMock.mock.calls.length;
const saved = async (): Promise<void> => { await within(footer()).findByText(/^Saved at /u); };

async function openSheet(onClose: () => void = () => undefined): Promise<void> {
  render(<EventDetailsPanel open onClose={onClose} />);
  await screen.findByDisplayValue(layout.details().specialInstructions);
}
async function saveWithNoAnswer(how: "storedButLost" | "neverArrives"): Promise<void> {
  patchMock.mockImplementationOnce((...save: Parameters<LayoutStandIn["lands"]>) => layout[how](...save));
  press("Save");
  await within(footer()).findByRole("alert");
}
/** Types "Mine" in Special instructions, and saves it with no answer. */
async function mineLost(how: "storedButLost" | "neverArrives"): Promise<void> {
  type(instructions(), "Mine");
  await saveWithNoAnswer(how);
}
/** Saves again, once the save that had no answer can no longer land. */
async function saveAgain(): Promise<void> {
  press("Save");
  await letItPass();
}
const changedAndPutBack = (): void => { layout.colleague({ specialInstructions: "Theirs" }); layout.colleague({ specialInstructions: "Old text" }); };

describe("a field put back by somebody else after a save with no answer (T-1016)", () => {
  it.each(["storedButLost", "neverArrives"] as const)("is asked about, and not written over, when that save was %s", async (how) => {
    await openSheet();
    await mineLost(how);
    changedAndPutBack();

    await saveAgain();

    await waitFor(() => { expect(notice()?.textContent).toContain(PUT_BACK); });
    expect(notice()?.textContent).toContain("Old text");
    expect(saves()).toBe(1);
    expect(layout.details().specialInstructions).toBe("Old text");
    expect(instructions()).toHaveProperty("value", "Mine");
    expect(footer().textContent).toContain("Unsaved changes");
    expect(footer().textContent).not.toMatch(/Saved at/u);
  });

  it("takes the person's words once they say so, and is not asked about again when that save is lost too", async () => {
    await openSheet();
    await mineLost("neverArrives");
    changedAndPutBack();
    await saveAgain();
    await waitFor(() => { expect(notice()).not.toBeNull(); });

    patchMock.mockImplementationOnce((...save: Parameters<LayoutStandIn["lands"]>) => layout.neverArrives(...save));
    press("Replace with mine");
    await within(footer()).findByRole("alert");
    expect(layout.details().specialInstructions).toBe("Old text");

    await saveAgain();
    await saved();
    expect(notice()).toBeNull();
    expect(layout.details().specialInstructions).toBe("Mine");
  });

  it("goes into the sheet when the person takes what is saved, with nothing left to save", async () => {
    const onClose = vi.fn();
    await openSheet(onClose);
    await mineLost("neverArrives");
    changedAndPutBack();
    await saveAgain();
    await waitFor(() => { expect(notice()).not.toBeNull(); });

    press("Use what is saved");

    expect(instructions()).toHaveProperty("value", "Old text");
    expect(within(footer()).getByRole("status").textContent).toBe("Now showing what is saved in Special instructions.");
    press("Close");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(saves()).toBe(1);
  });

  it("is asked about again, when the person took what was saved, typed once more and lost that save too", async () => {
    await openSheet();
    await mineLost("neverArrives");
    changedAndPutBack();
    await saveAgain();
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    press("Use what is saved");
    type(instructions(), "Mine after all");
    await saveWithNoAnswer("neverArrives");
    changedAndPutBack();

    await saveAgain();

    await waitFor(() => { expect(notice()?.textContent).toContain(PUT_BACK); });
    expect(layout.details().specialInstructions).toBe("Old text");
  });

  it("is asked about where this sheet has saved since it opened", async () => {
    await openSheet();
    type(access(), "Side door only.");
    press("Save");
    await saved();
    await mineLost("neverArrives");
    changedAndPutBack();

    await saveAgain();

    await waitFor(() => { expect(notice()?.textContent).toContain(PUT_BACK); });
    expect(layout.details()).toMatchObject({ specialInstructions: "Old text", accessNotes: "Side door only." });
  });

  it("leaves nothing to save once the person, having been asked, types the opening words themselves", async () => {
    await openSheet();
    await mineLost("neverArrives");
    changedAndPutBack();
    await saveAgain();
    await waitFor(() => { expect(notice()).not.toBeNull(); });

    type(instructions(), "Old text");

    expect(notice()).toBeNull();
    expect(within(footer()).getByText("No unsaved changes")).toBeTruthy();
  });

  it("is asked about alone, where the rest of that save is on the layout", async () => {
    await openSheet();
    type(access(), "Side door only.");
    await mineLost("storedButLost");
    layout.colleague({ specialInstructions: "Old text" });
    // A table moved since says nothing here: that save writes all its fields or none.
    layout.written({ revision: 5 });

    await saveAgain();

    await waitFor(() => { expect(notice()?.textContent).toContain(PUT_BACK); });
    expect(notice()?.textContent).not.toContain("Access");
    expect(layout.details()).toMatchObject({ specialInstructions: "Old text", accessNotes: "Side door only." });
    press("Replace with mine");
    await saved();
    expect(layout.details()).toMatchObject({ specialInstructions: "Mine", accessNotes: "Side door only." });
  });

  it("is asked about inside a section, by the field's own name", async () => {
    layout = layoutStandIn({ specialInstructions: "Old text", dietary: { ...emptyDietarySummary(), vegan: 3 } });
    await openSheet();
    fireEvent.change(screen.getByLabelText("Vegan"), { target: { value: "5" } });
    await saveWithNoAnswer("storedButLost");
    layout.colleague({ dietary: { ...emptyDietarySummary(), vegan: 3 } });

    await saveAgain();

    await waitFor(() => { expect(notice()?.textContent).toContain("Vegan"); });
    expect(layout.details().dietary?.vegan).toBe(3);
  });

  it("is asked about before the sheet saves and closes, which then stays", async () => {
    const onClose = vi.fn();
    await openSheet(onClose);
    await mineLost("neverArrives");
    changedAndPutBack();
    press("Close");
    press("Save and close");
    await letItPass();
    await waitFor(() => { expect(notice()?.textContent).toContain(PUT_BACK); });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("is not asked about once the person has put it back themselves", async () => {
    await openSheet();
    await mineLost("neverArrives");
    changedAndPutBack();
    type(instructions(), "Old text");
    await saveAgain();
    await within(footer()).findByText("No unsaved changes");
    expect(notice()).toBeNull();
    expect(saves()).toBe(1);
  });

  it("holds up nothing else the person typed, once they have put it back themselves", async () => {
    await openSheet();
    await mineLost("neverArrives");
    changedAndPutBack();
    type(instructions(), "Old text");
    type(access(), "Side door only.");
    await saveAgain();
    await saved();
    expect(notice()).toBeNull();
    expect(layout.details()).toMatchObject({ specialInstructions: "Old text", accessNotes: "Side door only." });
  });

  it("waits for that save to land first, and asks nothing when it does", async () => {
    await openSheet();
    let land: () => Promise<unknown> = () => Promise.resolve();
    patchMock.mockImplementationOnce((...save: Parameters<LayoutStandIn["lands"]>) => {
      land = () => layout.lands(...save);
      return layout.neverArrives(...save);
    });
    type(instructions(), "Mine");
    press("Save");
    await within(footer()).findByRole("alert");
    changedAndPutBack();
    press("Save");
    await within(footer()).findAllByText(CHECKING);
    expect(notice()).toBeNull();
    await act(async () => { await land(); });
    await letItPass();
    await saved();
    expect(notice()).toBeNull();
    expect(layout.details().specialInstructions).toBe("Mine");
  });
});

describe("a save after one with no answer that asks nobody (T-1016)", () => {
  const GANGWAY = { gangwayReview: { items: [] } };
  it.each<[string, () => void]>([
    ["nothing was written since", () => undefined],
    ["somebody saved another field", () => { layout.colleague({ accessNotes: "North door." }); }],
    ["somebody moved a table", () => { layout.written({ revision: 5 }); }],
    ["the gangway review was recorded", () => { layout.written({}, GANGWAY); }],
    ["the kind of event was set", () => { layout.written({}, { eventKind: "wedding" }); }],
    ["the layout was sent for review and taken back", () => { layout.written({ submittedAt: "2026-12-12T09:10:00.000Z", reviewStatus: "submitted" }); layout.written({ reviewStatus: "draft" }); }],
    ["the layout was given another name", () => { layout.written({ name: "Winter supper" }); }],
  ])("when %s", async (_what, meanwhile) => {
    await openSheet();
    await mineLost("neverArrives");
    meanwhile();
    press("Save");
    await saved();
    expect(notice()).toBeNull();
    expect(saves()).toBe(2);
    expect(layout.details().specialInstructions).toBe("Mine");
  });

  it("when the only save since the sheet opened was this sheet's own", async () => {
    await openSheet();
    type(access(), "Side door only.");
    press("Save");
    await saved();
    await mineLost("neverArrives");
    press("Save");
    await waitFor(() => { expect(layout.details()).toMatchObject({ specialInstructions: "Mine", accessNotes: "Side door only." }); });
    expect(notice()).toBeNull();
  });

  it("when this sheet itself had saved other words in that field before", async () => {
    await openSheet();
    type(instructions(), "First words");
    press("Save");
    await saved();
    await mineLost("neverArrives");
    press("Save");
    await waitFor(() => { expect(layout.details().specialInstructions).toBe("Mine"); });
    expect(notice()).toBeNull();
  });

  it("when an earlier lost save of this sheet's own landed late", async () => {
    await openSheet();
    await mineLost("storedButLost");
    type(instructions(), "Mine, and more");
    await saveAgain();
    await saved();
    expect(notice()).toBeNull();
    expect(layout.details().specialInstructions).toBe("Mine, and more");
  });

  it("when that save was typed over a colleague's words, taken from a refusal", async () => {
    await openSheet();
    type(instructions(), "Mine");
    layout.colleague({ specialInstructions: "Theirs" });
    press("Save");
    await waitFor(() => { expect(notice()).not.toBeNull(); });
    press("Use what is saved");
    expect(instructions()).toHaveProperty("value", "Theirs");
    // The sheet stands on the colleague's words now, and nobody has written anything since.
    type(instructions(), "Theirs, by the side door");
    await saveWithNoAnswer("neverArrives");

    await saveAgain();

    await saved();
    expect(notice()).toBeNull();
    expect(layout.details().specialInstructions).toBe("Theirs, by the side door");
  });

  it("on an ordinary save, which reads nothing first", async () => {
    await openSheet();
    changedAndPutBack();
    type(instructions(), "Mine");
    press("Save");
    await saved();
    expect(notice()).toBeNull();
    expect(getConfigMock).toHaveBeenCalledTimes(1);
    const details: EventInstructions = layout.details();
    expect(details.specialInstructions).toBe("Mine");
  });
});
