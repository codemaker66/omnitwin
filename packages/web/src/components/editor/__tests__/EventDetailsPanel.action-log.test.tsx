import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { emptyDietarySummary, emptyEventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";

// G4 Slice 2: saving event details logs event.details.update whose inverse
// is the blob the server held BEFORE the save — hydrated at panel-open and
// advanced after each successful save, so chained saves chain their
// inverses. A save that changes nothing writes nothing and logs nothing.

const { getConfigMock, patchMock } = vi.hoisted(() => ({
  getConfigMock: vi.fn(),
  patchMock: vi.fn(() => Promise.resolve({})),
}));

vi.mock("../../../api/configurations.js", () => ({
  getConfig: getConfigMock,
  patchConfigMetadata: patchMock,
}));

function loggedIntents(): readonly string[] {
  return useActionLogStore.getState().entries.map((entry) => entry.intent);
}

beforeEach(() => {
  vi.clearAllMocks();
  getConfigMock.mockResolvedValue({
    metadata: {
      instructions: { ...emptyEventInstructions(), specialInstructions: "Old text" },
    },
  });
  useAuthStore.getState().setUser(null);
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(cleanup);

async function openPanelAndAwaitHydration(): Promise<HTMLElement> {
  render(<EventDetailsPanel open onClose={() => undefined} />);
  return await screen.findByDisplayValue("Old text");
}

describe("event details save actions", () => {
  it("a changed save logs event.details.update with the pre-save blob as inverse; chained saves chain inverses", async () => {
    const textarea = await openPanelAndAwaitHydration();

    fireEvent.change(textarea, { target: { value: "New text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });

    await waitFor(() => { expect(loggedIntents()).toEqual(["event.details.update"]); });
    const first = useActionLogStore.getState().entries[0];
    if (first === undefined) throw new Error("expected a logged action");
    expect(first.provenance).toEqual({ surface: "planner", tool: "event-details" });
    const payload = first.payload as { instructions: { specialInstructions: string } };
    const inverse = first.inverse as { instructions: { specialInstructions: string } };
    expect(payload.instructions.specialInstructions).toBe("New text");
    expect(inverse.instructions.specialInstructions).toBe("Old text");

    // Second edit + save: the inverse must be the FIRST save's blob, not the
    // original hydration — the panel's notion of server truth advances.
    fireEvent.change(screen.getByDisplayValue("New text"), { target: { value: "Third text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(2); });

    await waitFor(() => {
      expect(loggedIntents()).toEqual(["event.details.update", "event.details.update"]);
    });
    const second = useActionLogStore.getState().entries[1];
    const secondInverse = second?.inverse as { instructions: { specialInstructions: string } };
    expect(secondInverse.instructions.specialInstructions).toBe("New text");
  });

  it("logs nothing of instructions past their length, which are kept and not cut, and logs them whole once shortened", async () => {
    const textarea = await openPanelAndAwaitHydration();
    // An emoji takes two of the 4,000 units, and stands across the last of them.
    const tooLong = `${"a".repeat(3999)}\u{1F95C}`;
    fireEvent.change(textarea, { target: { value: tooLong } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(textarea).toHaveProperty("value", tooLong);
    expect(patchMock).not.toHaveBeenCalled();
    expect(loggedIntents()).toEqual([]);

    fireEvent.change(textarea, { target: { value: tooLong.slice(1) } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(loggedIntents()).toEqual(["event.details.update"]); });
    const payload = useActionLogStore.getState().entries[0]?.payload as { instructions: { specialInstructions: string } };
    expect(payload.instructions.specialInstructions).toBe(tooLong.slice(1));
  });

  it("a save that changes nothing writes nothing and stays out of the log", async () => {
    // The PATCH replaces the whole instructions blob, and the sheet read it
    // only when it opened. An untouched sheet saved after a colleague's save
    // would put its stale copy back over theirs, allergy note and all.
    await openPanelAndAwaitHydration();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // Give a PATCH, had one been started, the time to start.
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    expect(patchMock).not.toHaveBeenCalled();
    expect(loggedIntents()).toEqual([]);
    expect(screen.getByText("No unsaved changes")).toBeTruthy();
  });

  it("an edit undone before saving writes nothing either", async () => {
    const textarea = await openPanelAndAwaitHydration();

    fireEvent.change(textarea, { target: { value: "New text" } });
    fireEvent.change(textarea, { target: { value: "Old text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    expect(patchMock).not.toHaveBeenCalled();
    expect(loggedIntents()).toEqual([]);
  });

  it("a save that resolves after a config switch logs nothing into the new config's log (reviewer CRITICAL)", async () => {
    // The panel survives client-side /plan/A → /plan/B navigation (same
    // route element, no remount). A PATCH for A resolving late must not
    // fabricate a record in B's freshly-opened log — its inverse would be
    // built from B's hydration and belong to no real state of either
    // config.
    let releasePatch: (() => void) | undefined;
    patchMock.mockImplementationOnce(
      () => new Promise<object>((resolve) => { releasePatch = () => { resolve({}); }; }),
    );
    const textarea = await openPanelAndAwaitHydration();

    fireEvent.change(textarea, { target: { value: "New text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });

    // The config boundary while the PATCH is in flight (what
    // loadConfiguration does: store configId advances, log switches scope).
    useEditorStore.setState({ configId: "cfg-other" });
    useActionLogStore.getState().beginLog("cfg-other");

    if (releasePatch === undefined) throw new Error("patch was never started");
    releasePatch();
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Saving…" })).toBeNull(); });

    expect(loggedIntents()).toEqual([]); // B's log carries no fabricated A-record
    expect(screen.queryByText(/Saved at/)).toBeNull(); // nor is B's sheet called saved
  });

  it("a save that lands after the sheet is closed and reopened logs what the server held before it, not nothing", async () => {
    let releasePatch: (() => void) | undefined;
    patchMock.mockImplementationOnce(
      () => new Promise<object>((resolve) => { releasePatch = () => { resolve({}); }; }),
    );
    const { rerender } = render(<EventDetailsPanel open onClose={() => undefined} />);
    const textarea = await screen.findByDisplayValue("Old text");

    fireEvent.change(textarea, { target: { value: "New text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });

    // Closed from outside during the save and opened again, the sheet starts
    // a fresh read, which is still in flight when the PATCH lands.
    getConfigMock.mockImplementationOnce(() => new Promise(() => undefined));
    rerender(<EventDetailsPanel open={false} onClose={() => undefined} />);
    rerender(<EventDetailsPanel open onClose={() => undefined} />);

    if (releasePatch === undefined) throw new Error("patch was never started");
    releasePatch();
    await waitFor(() => { expect(loggedIntents()).toEqual(["event.details.update"]); });
    const inverse = useActionLogStore.getState().entries[0]?.inverse as { instructions: { specialInstructions: string } | null };
    expect(inverse.instructions?.specialInstructions).toBe("Old text");
  });

  it("a failed save logs nothing", async () => {
    patchMock.mockRejectedValueOnce(new Error("server down"));
    const textarea = await openPanelAndAwaitHydration();

    fireEvent.change(textarea, { target: { value: "New text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(patchMock).toHaveBeenCalledTimes(1); });
    await screen.findByRole("alert");

    expect(loggedIntents()).toEqual([]);
  });
});

// T-635 N5, item 9: a click beside the sheet closed it and threw away edits
// that had not been saved.
describe("event details keep unsaved edits", () => {
  it("stays open when the space beside it is clicked with unsaved edits, and says so", async () => {
    const onClose = vi.fn();
    render(<EventDetailsPanel open onClose={onClose} />);
    const textarea = await screen.findByDisplayValue("Old text");
    expect(screen.getByText("No unsaved changes")).toBeTruthy();

    fireEvent.change(textarea, { target: { value: "New text" } });
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    fireEvent.click(screen.getByRole("dialog", { name: "Event details" }));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.queryByText("Unsaved changes")).toBeNull(); });
    expect(screen.getByText(/^Saved at /u)).toBeTruthy();
    fireEvent.click(screen.getByRole("dialog", { name: "Event details" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // It closed at once, and the edits with it, until T-881. What it asks, and every answer, is in
  // EventDetailsPanel.closing.test.tsx.
  it("asks before the Close button closes it over unsaved edits", async () => {
    const onClose = vi.fn();
    render(<EventDetailsPanel open onClose={onClose} />);
    fireEvent.change(await screen.findByDisplayValue("Old text"), { target: { value: "New text" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0] ?? document.body);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: "Save before closing?" })).toBeTruthy();
  });
});

// Release audit people-privacy-3: the guests' allergy note went into the
// log's payload and inverse, and from there into the audit trail for good.
// The layout's PATCH carries it; the log records only that it changed.
describe("event details log no allergy note", () => {
  it("saves the new note but logs neither it nor the one it replaced", async () => {
    getConfigMock.mockResolvedValue({
      metadata: {
        instructions: { ...emptyEventInstructions(), dietary: { ...emptyDietarySummary(), vegan: 2, otherAllergies: "OLD-SHELLFISH seat 4" } },
      },
    });
    render(<EventDetailsPanel open onClose={() => undefined} />);
    fireEvent.change(await screen.findByDisplayValue("OLD-SHELLFISH seat 4"), { target: { value: "NEW-COELIAC seat 12" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => { expect(loggedIntents()).toEqual(["event.details.update"]); });
    const patched = (patchMock.mock.calls[0] as unknown[] | undefined)?.[1] as { instructions: { dietary: { otherAllergies: string } } };
    expect(patched.instructions.dietary.otherAllergies).toBe("NEW-COELIAC seat 12");
    const logged = JSON.stringify(useActionLogStore.getState().entries);
    expect(logged).not.toContain("SHELLFISH");
    expect(logged).not.toContain("COELIAC");
    const entry = useActionLogStore.getState().entries[0];
    const dietary = (entry?.payload as { instructions: { dietary: Record<string, unknown> } }).instructions.dietary;
    expect(dietary).toMatchObject({ vegan: 2, otherAllergies: "", otherAllergiesRedacted: true });
  });
});
