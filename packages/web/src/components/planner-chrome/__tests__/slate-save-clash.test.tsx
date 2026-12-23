import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as configApi from "../../../api/configurations.js";
import type { Configuration, PlacedObject } from "../../../api/configurations.js";
import { ApiError } from "../../../api/client.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { Slate } from "../Slate.js";
import type { SlateAudience } from "../slate-data.js";

// ---------------------------------------------------------------------------
// A save clash on the slate, the newer chrome's one place for it: the same
// choice from the same store as today's planner (components/editor
// SaveClashNotice). A keyboard on the answer goes to the save status once the
// notice has gone, and Undo from the newer version brings the choice back.
// ---------------------------------------------------------------------------

vi.mock("../../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/configurations.js")>(),
  getConfig: vi.fn(),
  authBatchSave: vi.fn(),
}));
vi.mock("../../../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));
vi.mock("../../../api/action-log.js", () => ({ postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })) }));
vi.mock("../slate-data.js", () => ({
  useSlateAudience: (): SlateAudience => ({ event: null, graph: null, staff: false, signedIn: true, eventId: null }),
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

const tableAt = (): number | undefined => useEditorStore.getState().objects.at(0)?.positionX;
const key = (name: string): HTMLElement => within(screen.getByRole("alert")).getByRole("button", { name });

/** The person moved the table to 7 m; the save meets the colleague's, at 4 m. */
beforeEach(async () => {
  vi.clearAllMocks();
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
      <Routes><Route path="*" element={<Slate />} /></Routes>
    </MemoryRouter>,
  );
});

afterEach(() => {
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
