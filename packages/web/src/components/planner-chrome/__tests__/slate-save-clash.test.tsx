import type { ReactElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as configApi from "../../../api/configurations.js";
import type { Configuration, PlacedObject } from "../../../api/configurations.js";
import { ApiError } from "../../../api/client.js";
import { leftBehindWords } from "../../../lib/editor-save-status.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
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

  async function chooseTheSaloon(): Promise<void> {
    fireEvent.click(screen.getByRole("button", { name: /The room/u }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Saloon,/u }));
      await Promise.resolve();
    });
  }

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

  it("lets a guest go, whose slate draws no choice", async () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    visitor.signedIn = false;
    act(() => { useEditorStore.getState().updateObject(TABLE, { positionX: 7.5 }); });

    await chooseTheSaloon();

    await screen.findByText("Your changes to this layout have not reached Venviewer yet.");
    fireEvent.click(key("Open the Saloon without them"));
    await waitFor(() => { expect(inTheSaloon()).toBe(true); });
  });
});
