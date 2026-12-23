import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.js";
import * as configApi from "../api/configurations.js";
import type { Configuration, PlacedObject } from "../api/configurations.js";
import { MobilePlannerTopBar } from "../components/editor/MobilePlannerTopBar.js";
import { VerticalToolbox } from "../components/editor/VerticalToolbox.js";
import { ReferenceRoomHeader } from "../components/editor/cockpit/ReferenceRoomHeader.js";
import { SaveClashNotice } from "../components/editor/SaveClashNotice.js";
import { SaveErrorToast } from "../pages/EditorPage.js";
import { useAuthStore } from "../stores/auth-store.js";
import { useEditorStore } from "../stores/editor-store.js";

// ---------------------------------------------------------------------------
// Four save controls are on screen while somebody else's save waits to be
// settled: the desk's Save, the toolbox's Save, the phone bar's save line and
// the save notice. One press of any of them used to load the layout again and
// let the person's unsaved work go, with no word before or after (T-883).
//
// The real controls and the real store, its save and its parser of the
// refusal; only the network is replaced. Each press is followed to the end of
// everything it starts. What must hold after it: the person's work is still
// what is on screen, or one Undo brings it back.
// ---------------------------------------------------------------------------

vi.mock("../App.js", () => ({ App: () => null }));
vi.mock("../components/editor/cockpit/PlannerCockpit.js", () => ({ PlannerCockpit: () => null }));
vi.mock("../pages/BlueprintPage.js", () => ({ BlueprintPage: () => null }));
vi.mock("../api/spaces.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../api/spaces.js")>(),
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
  getVenue: vi.fn(async () => Promise.reject(new Error("no venue in tests"))),
}));
vi.mock("../api/action-log.js", () => ({ postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })) }));
vi.mock("../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../api/configurations.js")>(),
  getConfig: vi.fn(),
  authBatchSave: vi.fn(),
}));

const LAYOUT = "00000000-0000-4000-8000-00000000c0f3";
const SPACE = "00000000-0000-4000-8000-000000000053";
const VENUE = "00000000-0000-4000-8000-0000000000a3";
const TABLE = "00000000-0000-4000-8000-000000000021";
const COLLEAGUE = { userId: "test-colleague", name: "TEST ONLY Colleague" };

function wire(positionX: number): PlacedObject {
  return {
    id: TABLE, configurationId: LAYOUT, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa",
    positionX: String(positionX), positionY: "0", positionZ: "1",
    rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0,
    metadata: { displayLabel: "Table 1" },
  };
}

function onServer(revision: number, positionX: number): Configuration {
  return { id: LAYOUT, spaceId: SPACE, venueId: VENUE, userId: "test-staff", name: "TEST ONLY layout", isPublicPreview: false, revision, objects: [wire(positionX)] };
}

/**
 * The notice as the planner mounts it. Before this change the plain save
 * notice took the clash as a prop and offered Reload: run on those sources,
 * these cases show the loss.
 */
function Notice(): ReactElement | null {
  const asks = useEditorStore((state) => "putAwayConflict" in state && state.saveConflict !== null);
  const saveError = useEditorStore((state) => state.saveError);
  const conflict = useEditorStore((state) => state.saveConflict);
  if (asks) return <SaveClashNotice />;
  const shown = { message: saveError ?? "", isAuthenticated: true, conflict };
  return saveError === null ? null : <SaveErrorToast {...shown} />;
}

const tableAt = (): number | undefined => useEditorStore.getState().objects.find((piece) => piece.id === TABLE)?.positionX;

async function settle(): Promise<void> {
  for (let turn = 0; turn < 3; turn += 1) await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
}

/** The person moved Table 1 to 7 m while a colleague saved it at 4 m; the save was refused. */
async function meetTheClash(): Promise<void> {
  vi.mocked(configApi.getConfig).mockResolvedValue(onServer(2, 1));
  await act(async () => { await useEditorStore.getState().loadConfiguration(LAYOUT, true); });
  act(() => { useEditorStore.getState().updateObject(TABLE, { positionX: 7 }); });
  vi.mocked(configApi.getConfig).mockResolvedValue(onServer(3, 4));
  vi.mocked(configApi.authBatchSave).mockRejectedValue(new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT", {
    expectedRevision: 2, currentRevision: 3, changedBy: COLLEAGUE, changedAt: "2026-12-22T19:00:00.000Z",
  }));
  await act(async () => { await useEditorStore.getState().saveToServer(true); });
  expect(useEditorStore.getState().saveConflict?.currentRevision).toBe(3);
  expect(tableAt()).toBe(7);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  useEditorStore.getState().reset();
  useAuthStore.getState().setUser({ id: "test-staff", role: "staff", platformRole: "none", venueId: VENUE, name: "TEST ONLY Staff", email: "staff@example.test" });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().reset();
  useAuthStore.getState().setUser(null);
  window.localStorage.clear();
});

const THREE_SAVES: readonly (readonly [string, () => ReactElement, () => HTMLElement])[] = [
  ["the desk's Save", () => <ReferenceRoomHeader />, () => {
    const save = document.querySelector<HTMLElement>("button.reference-save");
    if (save === null) throw new Error("no Save in the header");
    return save;
  }],
  ["the toolbox's Save", () => <VerticalToolbox />, () => screen.getByRole("button", { name: /^(Reload layout|Choose a version)$/u })],
  ["the phone bar's save line", () => <MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />,
    () => screen.getByRole("button", { name: /^(Save conflict - reload|Choose a version)$/u })],
];

describe("a press on a save control while somebody else's save waits to be settled", () => {
  it.each(THREE_SAVES)("%s lets nothing of the person's go", async (_which, control, find) => {
    await meetTheClash();
    render(<MemoryRouter>{control()}<Notice /></MemoryRouter>);

    // Twice, before the page has drawn the first.
    act(() => {
      const save = find();
      fireEvent.click(save);
      fireEvent.click(save);
    });
    await settle();

    expect(tableAt()).toBe(7);
    expect(useEditorStore.getState().isDirty).toBe(true);
    // The newer version is still to be weighed: nothing was sent over it either.
    expect(useEditorStore.getState().saveConflict?.currentRevision).toBe(3);
    expect(configApi.authBatchSave).toHaveBeenCalledTimes(1);
  });

  it("the notice's own press shows the newer version, and one Undo brings the person's back", async () => {
    await meetTheClash();
    render(<MemoryRouter><Notice /></MemoryRouter>);

    act(() => {
      const show = screen.getByRole("button", { name: /^(Reload|Show .+)$/u });
      fireEvent.click(show);
      fireEvent.click(show);
    });
    await settle();
    expect(tableAt()).toBe(4);

    act(() => { useEditorStore.getState().undo(); });

    expect(tableAt()).toBe(7);
    expect(useEditorStore.getState().isDirty).toBe(true);
    // Which version goes on is asked again: the way back is not itself the choice.
    expect(screen.getByRole("button", { name: "Keep mine" })).toBeTruthy();
    expect(configApi.authBatchSave).toHaveBeenCalledTimes(1);
  });
});
