import type { ReactElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import * as configApi from "../../../api/configurations.js";
import type { Configuration, PlacedObject } from "../../../api/configurations.js";
import { ApiError } from "../../../api/client.js";
import { persistAnonymousPlannerDraft } from "../../../lib/anonymous-planner-draft.js";
import { leftBehindWords } from "../../../lib/editor-save-status.js";
import { signedInPlannerDraftKey } from "../../../lib/planner-draft-storage.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { keepUnsavedWorkOnDevice, useEditorStore } from "../../../stores/editor-store.js";
import { Slate } from "../Slate.js";
import type { SlateAudience } from "../slate-data.js";

// ---------------------------------------------------------------------------
// A save clash on the slate, the newer chrome's one place for it: the same
// choice from the same store as today's planner (components/editor
// SaveClashNotice). A keyboard on the answer goes to the save status once the
// notice has gone, and Undo from the newer version brings the choice back.
// Another room can be asked for while the person's own version is set aside:
// what stays on this device, and what does not, is said each time.
// ---------------------------------------------------------------------------

vi.mock("../../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/configurations.js")>(),
  getConfig: vi.fn(),
  authBatchSave: vi.fn(),
  publicBatchSave: vi.fn(),
}));
vi.mock("../../../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));
vi.mock("../../../api/action-log.js", () => ({ postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })) }));
const visitor = vi.hoisted(() => ({ signedIn: true }));
vi.mock("../slate-data.js", () => ({
  useSlateAudience: (): SlateAudience => ({ event: null, graph: null, staff: false, signedIn: visitor.signedIn, eventId: null }),
  useEventHold: () => null,
}));
vi.mock("../../../hooks/use-planner-venue-identity.js", () => ({
  usePlannerVenueIdentity: () => ({ name: "Trades Hall", logoUrl: null, loading: false, known: true }),
}));

const LAYOUT = "0f0f0f0f-0000-4000-8000-000000000002";
const VENUE = "0f0f0f0f-0000-4000-8000-0000000000fe";
const TABLE = "0a0a0a0a-0000-4000-8000-00000000000b";

function wire(positionX: number): PlacedObject {
  return {
    id: TABLE, configurationId: LAYOUT, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa",
    positionX: String(positionX), positionY: "0", positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0,
    metadata: { displayLabel: "Table 1" },
  };
}

function onServer(revision: number, positionX: number): Configuration {
  return { id: LAYOUT, spaceId: "0f0f0f0f-0000-4000-8000-00000000005a", venueId: VENUE, userId: "test-staff", name: "TEST ONLY layout", isPublicPreview: false, revision, objects: [wire(positionX)] };
}

function Where(): ReactElement {
  return <output data-testid="where">{useLocation().search}</output>;
}

const tableAt = (): number | undefined => useEditorStore.getState().objects.at(0)?.positionX;
const key = (name: string): HTMLElement => within(screen.getByRole("alert")).getByRole("button", { name });

/** The person moved the table to 7 m; the save meets the colleague's, at 4 m. */
beforeEach(async () => {
  vi.clearAllMocks();
  visitor.signedIn = true;
  window.localStorage.clear();
  useEditorStore.getState().reset();
  useAuthStore.getState().setUser({ id: "test-staff", role: "staff", platformRole: "none", venueId: VENUE, name: "TEST ONLY Staff", email: "staff@example.test" });
  vi.mocked(configApi.getConfig).mockResolvedValue(onServer(2, 1));
  await useEditorStore.getState().loadConfiguration(LAYOUT, true);
  useEditorStore.getState().updateObject(TABLE, { positionX: 7 });
  vi.mocked(configApi.getConfig).mockResolvedValue(onServer(3, 4));
  vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT", {
    expectedRevision: 2, currentRevision: 3, changedBy: { userId: "test-colleague", name: "Morag" }, changedAt: "2026-12-22T19:00:00.000Z",
  }));
  await useEditorStore.getState().saveToServer(true);
  render(
    <MemoryRouter initialEntries={[`/plan/${LAYOUT}?chrome=v2`]}>
      <Routes><Route path="*" element={<><Slate /><Where /></>} /></Routes>
    </MemoryRouter>,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  useEditorStore.getState().reset();
  useAuthStore.getState().setUser(null);
  window.localStorage.clear();
});

describe("a save clash on the slate", () => {
  it("opens the colleague's version with the keyboard on the save status, and Undo brings mine back with the choice", async () => {
    key("Show Morag's version").focus();
    fireEvent.click(key("Show Morag's version"));

    await waitFor(() => { expect(tableAt()).toBe(4); });
    await waitFor(() => { expect(screen.queryByRole("alert")).toBeNull(); });
    expect(document.activeElement?.className).toContain("pc-slate__status");

    act(() => { useEditorStore.getState().undo(); });
    expect(tableAt()).toBe(7);
    expect(key("Keep mine")).toBeTruthy();
    expect(configApi.authBatchSave).toHaveBeenCalledTimes(1);
  });

  it("leaves the keyboard where it is when the choice could not be carried out", async () => {
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(new ApiError(500, "Something went wrong", "INTERNAL"));
    const keep = key("Keep mine");
    keep.focus();
    fireEvent.click(keep);
    await waitFor(() => { expect(configApi.authBatchSave).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(useEditorStore.getState().isSaving).toBe(false); });
    expect(useEditorStore.getState().saveConflict).not.toBeNull();
    expect(document.activeElement).toBe(key("Keep mine"));
  });
});

describe("another room, with my version set aside for the colleague's", () => {
  const NO_ANSWER = new ApiError(503, "Service unavailable", "UNAVAILABLE");
  const inTheSaloon = (): boolean => screen.getByTestId("where").textContent?.includes("space=saloon") === true;
  const noteLeft = (): string => {
    const note = useEditorStore.getState().leftBehind;
    return note === null ? "" : leftBehindWords(note);
  };

  /** The colleague's version is open; the table is moved there, that saves, and Undo takes it back: unsaved, on this page alone. */
  async function aMoveThereSavedAndUndone(): Promise<void> {
    fireEvent.click(key("Show Morag's version"));
    await waitFor(() => { expect(tableAt()).toBe(4); });
    await waitFor(() => { expect(useEditorStore.getState().isSaving).toBe(false); });
    vi.mocked(configApi.authBatchSave).mockResolvedValueOnce({ revision: 4, objects: [wire(9)] });
    await act(async () => {
      useEditorStore.getState().bumpHistoryEpoch();
      useEditorStore.getState().updateObject(TABLE, { positionX: 9 });
      expect(await useEditorStore.getState().saveToServer(true)).toBe(true);
    });
    act(() => { useEditorStore.getState().undo(); });
    expect(tableAt()).toBe(4);
  }

  async function chooseRoom(name: RegExp): Promise<void> {
    fireEvent.click(screen.getByRole("button", { name: /The room/u }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
      await Promise.resolve();
    });
  }
  const chooseTheSaloon = (): Promise<void> => chooseRoom(/^Saloon,/u);

  it("waits for what I changed there, and says that mine is kept", async () => {
    await aMoveThereSavedAndUndone();
    vi.mocked(configApi.authBatchSave).mockRejectedValue(NO_ANSWER);

    await chooseTheSaloon();

    const held = await screen.findByText("What you changed on the newer version has not reached Venviewer yet.");
    expect(held.closest("[role=alert]")?.textContent).toContain("Your version is kept on this device. This browser cannot keep both, so the Saloon waits until the changes are saved.");
    expect(inTheSaloon()).toBe(false);

    fireEvent.click(key("Open the Saloon without them"));

    await waitFor(() => { expect(inTheSaloon()).toBe(true); });
    expect(noteLeft()).toBe("Your version of that layout is kept on this device. What you changed on the newer version did not reach Venviewer, and this browser could not keep it.");
  });

  it("goes on once Try again has saved it, and says that mine is kept", async () => {
    await aMoveThereSavedAndUndone();
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_ANSWER).mockResolvedValueOnce({ revision: 5, objects: [wire(4)] });
    await chooseTheSaloon();
    await screen.findByText("What you changed on the newer version has not reached Venviewer yet.");

    fireEvent.click(key("Try again"));

    await waitFor(() => { expect(inTheSaloon()).toBe(true); });
    expect(noteLeft()).toBe("Your changes to that layout are kept on this device.");
  });

  const FIRST = /^Choose a version first, then open the Saloon\. /u;
  const NEWER_STILL = new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT", {
    expectedRevision: 4, currentRevision: 5, changedBy: { userId: "test-colleague", name: "Morag" }, changedAt: "2026-12-22T19:05:00.000Z",
  });

  it("leaves the choice where it can be made, when that meets a newer version still", async () => {
    await aMoveThereSavedAndUndone();
    vi.mocked(configApi.getConfig).mockResolvedValue(onServer(5, 12));
    vi.mocked(configApi.authBatchSave).mockRejectedValue(NEWER_STILL);

    await chooseTheSaloon();

    await screen.findByText(FIRST);
    expect(key("Keep mine")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(inTheSaloon()).toBe(false);

    // One was chosen: brought back by Undo, the choice says nothing more of the Saloon.
    fireEvent.click(key("Show Morag's version"));
    await waitFor(() => { expect(tableAt()).toBe(12); });
    act(() => { useEditorStore.getState().undo(); });
    expect(key("Keep mine")).toBeTruthy();
    expect(screen.queryByText(FIRST)).toBeNull();
  });

  it("gives way to the choice when Try again meets a newer version still, and does not come back after it", async () => {
    await aMoveThereSavedAndUndone();
    vi.mocked(configApi.getConfig).mockResolvedValue(onServer(5, 12));
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_ANSWER).mockRejectedValueOnce(NEWER_STILL).mockResolvedValueOnce({ revision: 6, objects: [wire(4)] });
    await chooseTheSaloon();
    await screen.findByText("What you changed on the newer version has not reached Venviewer yet.");

    fireEvent.click(key("Try again"));

    await screen.findByText(FIRST);
    expect(key("Keep mine")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(key("Keep mine"));
    await waitFor(() => { expect(useEditorStore.getState().configRevision).toBe(6); });
    await waitFor(() => { expect(screen.queryByRole("alert")).toBeNull(); });
    expect(inTheSaloon()).toBe(false);
  });

  const HELD = "What you changed on the newer version has not reached Venviewer yet.";
  /** This device keeps nothing more until the call this gives back, or the case ends. restoreAllMocks does not take a spy off this environment's storage. */
  const deviceIsFull = (): () => void => {
    const full = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    const roomAgain = (): void => { full.mockRestore(); };
    onTestFinished(roomAgain);
    return roomAgain;
  };
  const DRAFT_KEY = signedInPlannerDraftKey("test-staff", LAYOUT);
  const said = (): string => screen.queryByRole("alert")?.textContent ?? "";
  const keys = (): (string | null)[] => screen.queryAllByRole("alert").flatMap((alert) => within(alert).queryAllByRole("button")).map((button) => button.textContent);

  /** Another tab of this browser, with the same layout open, keeps its own work on this device; this page gets the browser's event. */
  function anotherTabKeeps(positionX: number): void {
    const { spaceId, configRevision, baseObjects } = useEditorStore.getState();
    expect(persistAnonymousPlannerDraft({
      configId: LAYOUT, spaceId, venueId: VENUE, configRevision, isPublicPreview: false, objects: baseObjects.map((piece) => ({ ...piece, positionX })), baseObjects,
      isDirty: true, ownerUserId: "test-staff", writerPageId: "another-page", notesIncluded: true,
    })).toBe(true);
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: DRAFT_KEY, newValue: window.localStorage.getItem(DRAFT_KEY) })); });
  }

  /** No clash any more: mine went over the colleague's. Then a change that is not saved, and that another tab's copy stands in the way of keeping here. */
  async function aChangeNeitherSavedNorKept(): Promise<void> {
    vi.mocked(configApi.authBatchSave).mockResolvedValueOnce({ revision: 4, objects: [wire(7)] });
    fireEvent.click(key("Keep mine"));
    await waitFor(() => { expect(useEditorStore.getState().configRevision).toBe(4); });
    await waitFor(() => { expect(screen.queryByRole("alert")).toBeNull(); });
    act(() => { useEditorStore.getState().updateObject(TABLE, { positionX: 7.5 }); });
    anotherTabKeeps(3);
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_ANSWER);
    await chooseTheSaloon();
    await screen.findByText("Your changes to this layout have not reached Venviewer yet.");
  }

  it("says nothing more of my version once I work on there, and this device keeps that instead", async () => {
    await aMoveThereSavedAndUndone();
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_ANSWER);
    await chooseTheSaloon();
    await screen.findByText(HELD);

    act(() => {
      useEditorStore.getState().bumpHistoryEpoch();
      useEditorStore.getState().updateObject(TABLE, { positionX: 12 });
    });

    expect(useEditorStore.getState().keptOnDevice).toBe(true);
    const alert = screen.getByRole("alert").textContent;
    expect(alert).toContain("Your changes are kept on this device.");
    expect(alert).not.toContain("Your version");
    expect(alert).not.toContain("the Saloon");
    expect(inTheSaloon()).toBe(false);
  });

  it("has nothing left to say of the Saloon once the change is saved by itself, nor when another one waits, nor beside the choice", async () => {
    await aMoveThereSavedAndUndone();
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_ANSWER)
      .mockResolvedValueOnce({ revision: 5, objects: [wire(4)] }).mockResolvedValueOnce({ revision: 6, objects: [wire(11)] });
    await chooseTheSaloon();
    await screen.findByText(HELD);

    await act(async () => { expect(await useEditorStore.getState().saveToServer(true)).toBe(true); });

    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => {
      useEditorStore.getState().bumpHistoryEpoch();
      useEditorStore.getState().updateObject(TABLE, { positionX: 11 });
      expect(await useEditorStore.getState().saveToServer(true)).toBe(true);
    });
    act(() => { useEditorStore.getState().undo(); });
    expect(useEditorStore.getState()).toMatchObject({ isDirty: true, keptOnDevice: false });
    expect(screen.queryByRole("alert")).toBeNull();
    act(() => { while (useEditorStore.getState().saveConflict === null) useEditorStore.getState().undo(); });
    expect(tableAt()).toBe(7);
    expect(key("Keep mine")).toBeTruthy();
    expect(screen.queryByText(FIRST)).toBeNull();
  });

  /** What a press began has run to its end: the answers here come at once, so a turn of the clock is after them all. */
  const everythingAnswered = (): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });

  /** This device keeps nothing: my table stands at 8, and the colleague's version is open over it. */
  async function mineIsOnThisPageAlone(): Promise<() => void> {
    const roomAgain = deviceIsFull();
    window.localStorage.clear();
    act(() => { useEditorStore.getState().updateObject(TABLE, { positionX: 8 }); });
    fireEvent.click(key("Show Morag's version"));
    await waitFor(() => { expect(tableAt()).toBe(4); });
    await waitFor(() => { expect(screen.queryByRole("alert")).toBeNull(); });
    return roomAgain;
  }

  /** On the colleague's version the table is moved, that saves, and Undo takes it back: with mine, two versions are unsaved on this page alone. */
  async function mineAndAMoveThereAreOnThisPageAlone(): Promise<() => void> {
    const roomAgain = await mineIsOnThisPageAlone();
    vi.mocked(configApi.authBatchSave).mockResolvedValueOnce({ revision: 4, objects: [wire(9)] });
    await act(async () => {
      useEditorStore.getState().bumpHistoryEpoch();
      useEditorStore.getState().updateObject(TABLE, { positionX: 9 });
      expect(await useEditorStore.getState().saveToServer(true)).toBe(true);
    });
    act(() => { useEditorStore.getState().undo(); });
    return roomAgain;
  }

  it("waits for my version where this device cannot keep it, and brings it back with the choice", async () => {
    await mineIsOnThisPageAlone();

    await chooseTheSaloon();

    const held = await screen.findByText("Your version of this layout has not reached Venviewer yet.");
    expect(held.closest("[role=alert]")?.textContent).toContain("This browser cannot keep it on this device, so the Saloon waits. Bring it back to choose which version goes on.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await everythingAnswered();
    expect(inTheSaloon()).toBe(false);

    key("Bring it back").focus();
    fireEvent.click(key("Bring it back"));
    expect(tableAt()).toBe(8);
    await screen.findByText(FIRST);
    expect(document.activeElement?.className).toContain("pc-slate__status");
    expect(configApi.authBatchSave).toHaveBeenCalledTimes(1);
    vi.mocked(configApi.authBatchSave).mockResolvedValueOnce({ revision: 4, objects: [wire(8)] });
    fireEvent.click(key("Keep mine"));
    await waitFor(() => { expect(useEditorStore.getState().configRevision).toBe(4); });
    await waitFor(() => { expect(screen.queryByRole("alert")).toBeNull(); });

    await chooseTheSaloon();
    await waitFor(() => { expect(inTheSaloon()).toBe(true); });
  });

  it("does not go on where Try again has saved what is open and my version is still on this page alone", async () => {
    await mineAndAMoveThereAreOnThisPageAlone();
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_ANSWER).mockResolvedValueOnce({ revision: 5, objects: [wire(4)] });
    await chooseTheSaloon();
    await screen.findByText("Your version of this layout, and what you changed on the newer one, have not reached Venviewer yet.");

    fireEvent.click(key("Try again"));

    await screen.findByText("Your version of this layout has not reached Venviewer yet.");
    expect(useEditorStore.getState().configRevision).toBe(5);
    await everythingAnswered();
    expect(inTheSaloon()).toBe(false);
  });

  it("says which of two versions of mine is kept, and goes without the other only when I say so", async () => {
    await aMoveThereSavedAndUndone();
    vi.mocked(configApi.getConfig).mockResolvedValue(onServer(5, 12));
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NEWER_STILL);
    await act(async () => { expect(await useEditorStore.getState().saveToServer(true)).toBe(false); });
    fireEvent.click(key("Show Morag's version"));
    await waitFor(() => { expect(tableAt()).toBe(12); });

    await chooseTheSaloon();

    const held = await screen.findByText("What you changed on a newer version has not reached Venviewer yet.");
    expect(held.closest("[role=alert]")?.textContent).toContain("Your version is kept on this device. This browser cannot keep both, so the Saloon waits. Bring what you changed back");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await everythingAnswered();
    expect(inTheSaloon()).toBe(false);
    fireEvent.click(key("Open the Saloon without it"));
    await waitFor(() => { expect(inTheSaloon()).toBe(true); });
    expect(noteLeft()).toBe("Your version of that layout is kept on this device. What you changed on the newer version did not reach Venviewer, and this browser could not keep it.");
  });

  /** The colleague has saved a newer version still, which this page's save meets, and that one is open. */
  async function aNewerOneStillIsOpen(): Promise<void> {
    vi.mocked(configApi.getConfig).mockResolvedValue(onServer(5, 12));
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NEWER_STILL);
    await act(async () => { expect(await useEditorStore.getState().saveToServer(true)).toBe(false); });
    fireEvent.click(key("Show Morag's version"));
    await waitFor(() => { expect(tableAt()).toBe(12); });
    await waitFor(() => { expect(screen.queryByRole("alert")).toBeNull(); });
  }

  const BOTH_WAIT = "Your version of this layout, and what you changed on a newer one, have not reached Venviewer yet.";

  it("names both where two versions of mine wait, and brings back the one changed last and then my own, each with the choice", async () => {
    await mineAndAMoveThereAreOnThisPageAlone();
    await aNewerOneStillIsOpen();

    await chooseTheSaloon();

    await screen.findByText(BOTH_WAIT);
    expect(said()).toContain("This browser cannot keep them on this device, so the Saloon waits. Bring back what you changed last and choose which version goes on. Your own can be brought back after that.");
    expect(keys()).toEqual(["Bring it back", "Open the Saloon without them"]);

    fireEvent.click(key("Bring it back"));
    expect(tableAt()).toBe(4);
    await screen.findByText(FIRST);
    vi.mocked(configApi.authBatchSave).mockResolvedValueOnce({ revision: 6, objects: [wire(4)] });
    fireEvent.click(key("Keep mine"));
    await waitFor(() => { expect(useEditorStore.getState().configRevision).toBe(6); });
    vi.mocked(configApi.getConfig).mockResolvedValue(onServer(6, 4));
    await waitFor(() => { expect(screen.queryByRole("alert")).toBeNull(); });

    await chooseTheSaloon();
    await screen.findByText("Your version of this layout has not reached Venviewer yet.");
    expect(inTheSaloon()).toBe(false);
    expect(keys()).toEqual(["Bring it back", "Open the Saloon without it"]);

    fireEvent.click(key("Bring it back"));
    expect(tableAt()).toBe(8);
    await screen.findByText(FIRST);
    vi.mocked(configApi.authBatchSave).mockResolvedValueOnce({ revision: 7, objects: [wire(8)] });
    fireEvent.click(key("Keep mine"));
    await waitFor(() => { expect(useEditorStore.getState().configRevision).toBe(7); });
    expect(vi.mocked(configApi.authBatchSave).mock.lastCall?.[2]).toBe(6);
    await waitFor(() => { expect(screen.queryByRole("alert")).toBeNull(); });
    await chooseTheSaloon();
    await waitFor(() => { expect(inTheSaloon()).toBe(true); });
  });

  it("names both once another tab's copy stands where mine was kept, and says why where neither can be saved", async () => {
    await aMoveThereSavedAndUndone();
    await aNewerOneStillIsOpen();
    await chooseTheSaloon();
    await screen.findByText("What you changed on a newer version has not reached Venviewer yet.");

    anotherTabKeeps(3);

    expect(said()).toContain(BOTH_WAIT);
    expect(said()).not.toContain("is kept on this device");
    expect(keys()).toEqual(["Bring it back", "Open the Saloon without them"]);
    act(() => { useEditorStore.setState({ reviewStatus: "submitted", lockReason: "in-review" }); });
    expect(said()).toContain("and they cannot be saved now that this layout has gone to the venue and is locked");
    expect(keys()).toEqual(["Open the Saloon without them"]);
  });

  it("brings my version back in one press where a move there and back again had been saved, so no step on the way saves by itself", async () => {
    await mineIsOnThisPageAlone();
    vi.mocked(configApi.authBatchSave).mockResolvedValueOnce({ revision: 4, objects: [wire(4)] });
    await act(async () => {
      for (const positionX of [9, 4]) {
        useEditorStore.getState().bumpHistoryEpoch();
        useEditorStore.getState().updateObject(TABLE, { positionX });
      }
      expect(await useEditorStore.getState().saveToServer(true)).toBe(true);
    });
    await chooseTheSaloon();
    await screen.findByText("Your version of this layout has not reached Venviewer yet.");

    fireEvent.click(key("Bring it back"));

    expect(tableAt()).toBe(8);
    expect(useEditorStore.getState().saveConflict?.currentRevision).toBe(4);
    await screen.findByText(FIRST);
  });

  it("says that my version cannot be saved while the layout is with the venue, and offers no choice that is not there", async () => {
    vi.mocked(configApi.getConfig).mockResolvedValue({ ...onServer(3, 4), reviewStatus: "submitted" });
    await mineIsOnThisPageAlone();

    await chooseTheSaloon();

    await screen.findByText("Your version of this layout has not reached Venviewer yet.");
    expect(said()).toContain("it cannot be saved now that this layout has gone to the venue and is locked, so the Saloon waits.");
    expect(keys()).toEqual(["Open the Saloon without it"]);
    act(() => { useEditorStore.getState().undo(); });
    expect(said()).toContain("they cannot be saved now that this layout has gone to the venue and is locked");
    expect(keys()).toEqual(["Open the Saloon without them"]);
  });

  it("stops saying that my version is kept here once another tab's copy stands in its place", async () => {
    await aMoveThereSavedAndUndone();
    vi.mocked(configApi.authBatchSave).mockRejectedValue(NO_ANSWER);
    await chooseTheSaloon();
    await screen.findByText(HELD);

    anotherTabKeeps(3);

    expect(said()).toContain("Your version of this layout, and what you changed on the newer one, have not reached Venviewer yet.This browser cannot keep them on this device");
    expect(said()).not.toContain("is kept on this device");
  });

  it("says nothing more of my version where a full device keeps neither it nor my change on the newer one", async () => {
    await aMoveThereSavedAndUndone();
    vi.mocked(configApi.authBatchSave).mockRejectedValue(NO_ANSWER);
    await chooseTheSaloon();
    await screen.findByText(HELD);
    deviceIsFull();

    act(() => {
      useEditorStore.getState().bumpHistoryEpoch();
      useEditorStore.getState().updateObject(TABLE, { positionX: 12 });
    });

    expect(said()).toContain("Your changes to this layout have not reached Venviewer yet.");
    expect(said()).not.toContain("Your version");
  });

  it("says that my version is kept from the moment it is", async () => {
    const roomAgain = await mineAndAMoveThereAreOnThisPageAlone();
    vi.mocked(configApi.authBatchSave).mockRejectedValue(NO_ANSWER);
    await chooseTheSaloon();
    await screen.findByText(/^Your version of this layout, and what you changed on the newer one,/u);

    roomAgain();
    act(() => { keepUnsavedWorkOnDevice(); });

    expect(said()).toContain(`${HELD}Your version is kept on this device.`);
  });

  it("opens when it is chosen again, once this device keeps the change after all", async () => {
    await aChangeNeitherSavedNorKept();
    // The person looks at the other tab and comes back: this page has kept its work as it was hidden.
    act(() => { keepUnsavedWorkOnDevice(); });
    expect(useEditorStore.getState().keptOnDevice).toBe(true);
    await everythingAnswered();
    expect(said()).not.toContain("the Saloon");
    expect(inTheSaloon()).toBe(false);

    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(NO_ANSWER);
    await chooseTheSaloon();

    await waitFor(() => { expect(inTheSaloon()).toBe(true); });
    expect(noteLeft()).toBe("Your changes to that layout are kept on this device and save when you open it again.");
  });

  /** The save that Try again sends goes out, and is answered when the call this gives back is made. */
  async function tryAgainIsOut(): Promise<() => Promise<void>> {
    await aChangeNeitherSavedNorKept();
    let answer: (value: Awaited<ReturnType<typeof configApi.authBatchSave>>) => void = () => undefined;
    vi.mocked(configApi.authBatchSave).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    fireEvent.click(key("Try again"));
    await everythingAnswered();
    return async () => {
      await act(async () => { answer({ revision: 5, objects: [wire(7.5)] }); await Promise.resolve(); });
      await everythingAnswered();
      expect(useEditorStore.getState().configRevision).toBe(5);
    };
  }

  it("does not open by itself when Try again's save lands after the words that said it waits have gone", async () => {
    const landed = await tryAgainIsOut();
    act(() => { keepUnsavedWorkOnDevice(); });
    await everythingAnswered();
    expect(said()).not.toContain("the Saloon");

    await landed();

    expect(inTheSaloon()).toBe(false);
  });

  it("gives way to the room asked for after it, while Try again's save is out", async () => {
    const landed = await tryAgainIsOut();
    await chooseRoom(/^Reception Room,/u);

    await landed();
    await everythingAnswered();
    await everythingAnswered();

    // Read once nothing is on its way any more: the Saloon would have opened over it.
    expect(screen.getByTestId("where").textContent).toContain("reception");
  });

  it("does not ask a guest to sign in: their plan saves without it", async () => {
    deviceIsFull();
    window.localStorage.clear();
    visitor.signedIn = false;
    act(() => {
      useEditorStore.setState({ isPublicPreview: true, saveConflict: null, saveError: null, saveErrorCode: null });
      useEditorStore.getState().updateObject(TABLE, { positionX: 7.5 });
    });
    vi.mocked(configApi.publicBatchSave).mockRejectedValue(NO_ANSWER);

    await chooseTheSaloon();

    await screen.findByText("Your changes to this layout have not reached Venviewer yet.");
    expect(said()).toContain("This browser cannot keep them on this device, so the Saloon waits until they are saved.");
    expect(keys()).toEqual(["Try again", "Open the Saloon without them"]);
  });

  it("lets somebody go whose sign-in has ended, whose slate draws no choice", async () => {
    deviceIsFull();
    visitor.signedIn = false;
    act(() => { useEditorStore.getState().updateObject(TABLE, { positionX: 7.5 }); });

    await chooseTheSaloon();

    await screen.findByText("Your changes to this layout have not reached Venviewer yet.");
    expect(said()).toContain("they cannot be saved until you sign in, so the Saloon waits.");
    expect(keys()).toEqual(["Open the Saloon without them"]);
    fireEvent.click(key("Open the Saloon without them"));
    await waitFor(() => { expect(inTheSaloon()).toBe(true); });
  });
});
