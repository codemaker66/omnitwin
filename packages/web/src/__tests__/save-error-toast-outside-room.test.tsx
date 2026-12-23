import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TRADES_HALL_ROOMS, placementsOutsideFloor, positionUnchanged } from "@omnitwin/types";
import type { Space } from "../api/spaces.js";
import { getCatalogueItemBySlug } from "../lib/catalogue.js";
import { SaveErrorToast } from "../pages/EditorPage.js";
import { useEditorStore, type EditorObject } from "../stores/editor-store.js";
import { useSelectionStore } from "../stores/selection-store.js";
import { useLayoutTimelinePreviewStore } from "../stores/layout-timeline-preview-store.js";

// ---------------------------------------------------------------------------
// A save the API refuses for a piece outside the room (422
// PLACEMENT_OUT_OF_BOUNDS). The banner said why and never which piece, so a
// page whose table had gone past a wall could not save again and its person
// could not tell what to move. It names the piece, offers to show it, and
// ends each sentence once.
//
// "Which piece" is the API's own judgement: a new piece, or one moved from
// where its last save left it, whose centre is more than a millimetre off the
// stored outline (placementsOutsideFloor with positionUnchanged, as the API's
// placement-validation calls them). Over generated layouts the banner names
// exactly those pieces.
// ---------------------------------------------------------------------------

const REFUSAL = "One or more placements fall outside the space's floor plan.";
const ROUND = getCatalogueItemBySlug("round-table-6ft-white")?.id ?? "missing-round";
const GRAND_HALL: Space = {
  id: "s-gh", venueId: "v-th", name: "Grand Hall", slug: "grand-hall",
  widthM: "21.14", lengthM: "10.59", heightM: "6.70",
  floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline],
};

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Names no other line of a layout would make of a number: one piece, one name. */
const NAMES = ["Candles", "Roses", "Thistle", "Heather", "Lantern", "Harbour", "Orchard", "Meadow", "Juniper", "Bracken", "Saltire", "Larch"] as const;

function table(id: string, label: string, x: number, z: number): EditorObject {
  return {
    id, assetDefinitionId: ROUND, label, notes: "", positionX: x, positionY: 0, positionZ: z, rotationX: 0, rotationY: 0, rotationZ: 0,
    scale: 1, sortOrder: 0, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null,
  };
}

beforeEach(() => {
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
  useSelectionStore.getState().clearSelection();
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().reset();
  useSelectionStore.getState().clearSelection();
});

/** A coordinate near a wall of the hall's stored outline: inside, on it, or past it by up to a few millimetres, or well inside. */
function near(half: number, next: () => number): number {
  const side = next() < 0.5 ? -1 : 1;
  const offsets = [-0.003, -0.0015, -0.001, -0.0005, 0, 0.0005, 0.001, 0.0011, 0.002, 0.5, 3];
  const offset = offsets[Math.floor(next() * offsets.length)] ?? 0;
  return side * (half + offset * (next() < 0.8 ? -1 : 1));
}

describe("a save refused for a piece outside the room", () => {
  it("names exactly the pieces the API refuses, over generated layouts, and Show selects them", () => {
    const next = seeded(20_261_216);
    let named = 0;
    for (let layout = 0; layout < 60; layout += 1) {
      cleanup();
      useSelectionStore.getState().clearSelection();
      const count = 3 + Math.floor(next() * 6);
      const objects: EditorObject[] = [];
      const base: EditorObject[] = [];
      for (let i = 0; i < count; i += 1) {
        const onX = next() < 0.5;
        const x = onX ? near(10.57, next) : (next() - 0.5) * 18;
        const z = onX ? (next() - 0.5) * 8 : near(5.295, next);
        const piece = table(`piece-${String(i)}`, NAMES[i] ?? `Piece ${String(i)}`, x, z);
        objects.push(piece);
        // Kept where its last save left it, moved from there, or new.
        const history = next();
        if (history < 0.35) base.push(piece);
        else if (history < 0.7) base.push({ ...piece, positionX: piece.positionX * 0.5, positionZ: piece.positionZ * 0.5 });
      }
      const stored = new Map(base.map((piece) => [piece.id, piece]));
      const refused = new Set(placementsOutsideFloor(
        objects.map((piece) => ({ positionX: piece.positionX, positionZ: piece.positionZ })),
        GRAND_HALL.floorPlanOutline,
        (index) => {
          const piece = objects[index];
          const standing = piece === undefined ? undefined : stored.get(piece.id);
          return piece !== undefined && standing !== undefined
            && positionUnchanged({ positionX: piece.positionX, positionZ: piece.positionZ }, { positionX: standing.positionX, positionZ: standing.positionZ });
        },
      ).map(({ index }) => objects[index]?.id ?? ""));
      if (refused.size === 0) continue;
      useEditorStore.setState({
        configId: "plan", space: GRAND_HALL, objects, baseObjects: base,
        isDirty: true, saveError: REFUSAL, saveErrorCode: "PLACEMENT_OUT_OF_BOUNDS",
      });
      render(<SaveErrorToast message={REFUSAL} isAuthenticated conflict={null} />);
      const text = screen.getByRole("status").textContent ?? "";
      for (const piece of objects) {
        if (refused.has(piece.id)) expect(text, `layout ${String(layout)}: ${piece.label ?? ""} is refused`).toContain(piece.label ?? "?");
        else expect(text, `layout ${String(layout)}: ${piece.label ?? ""} saves`).not.toContain(piece.label ?? "?");
      }
      expect(text).toContain("outside the room's walls");
      expect(text).not.toMatch(/\.\./u);
      fireEvent.click(screen.getByRole("button", { name: "Show" }));
      expect([...useSelectionStore.getState().selectedIds].sort()).toEqual([...refused].sort());
      named += 1;
    }
    expect(named).toBeGreaterThanOrEqual(30);
  });

  it("says which table in a sentence a person can act on, once ended, and does not offer the same refusal again", () => {
    // The run's table: saved at -2, -1, then carried past the west wall to -11, 1.
    const carried = table("t3", "Table 3", -11, 1);
    const still = table("t4", "Table 4", -2, -1);
    useEditorStore.setState({
      configId: "plan", space: GRAND_HALL, objects: [carried, still], baseObjects: [{ ...carried, positionX: -2, positionZ: -1 }, still],
      isDirty: true, saveError: REFUSAL, saveErrorCode: "PLACEMENT_OUT_OF_BOUNDS",
    });
    render(<SaveErrorToast message={REFUSAL} isAuthenticated conflict={null} />);
    expect(screen.getByRole("status").textContent).toContain(
      "Couldn't save — Table 3 stands outside the room's walls. Move it back inside to save; your changes are held in this tab until then.",
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect([...useSelectionStore.getState().selectedIds]).toEqual(["t3"]);
    expect(useEditorStore.getState().selectedObjectId).toBe("t3");
  });
});

describe("a save refused for a piece outside the room, the piece since brought back in", () => {
  const BACK_INSIDE = "The next save can go: no piece would be refused now for standing outside the room's walls. Your changes are held in this tab until they save: press Retry, or your next change will try again.";

  it("no longer says that anything stands outside, and offers to try again", () => {
    // The run's table, refused at -11, 1, then taken back to -2, 1 before the next save has landed.
    const back = table("t3", "Table 3", -2, 1);
    useEditorStore.setState({
      configId: "plan", space: GRAND_HALL, objects: [back], baseObjects: [{ ...back, positionX: -2, positionZ: -1 }],
      isDirty: true, saveError: REFUSAL, saveErrorCode: "PLACEMENT_OUT_OF_BOUNDS",
    });
    render(<SaveErrorToast message={REFUSAL} isAuthenticated conflict={null} />);
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).toContain(BACK_INSIDE);
    expect(text).not.toMatch(/stands? outside|fall outside/u);
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("does not say that every piece stands inside while a piece stored outside, and not moved, still stands there", () => {
    // Table 3 is back inside. Table 5 was stored outside the wall before the hall's outline was what it is, and was not
    // touched: a save re-sends it where it is stored and does not judge it, so the next save can go; it still stands outside.
    const back = table("t3", "Table 3", -2, 1);
    const left = table("t5", "Table 5", -11, 2);
    useEditorStore.setState({
      configId: "plan", space: GRAND_HALL, objects: [back, left], baseObjects: [{ ...back, positionX: -2, positionZ: -1 }, left],
      isDirty: true, saveError: REFUSAL, saveErrorCode: "PLACEMENT_OUT_OF_BOUNDS",
    });
    render(<SaveErrorToast message={REFUSAL} isAuthenticated conflict={null} />);
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).not.toMatch(/every piece stands inside/iu);
    expect(text).toContain(BACK_INSIDE);
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  /** The words must not say a piece is back inside when it is not: the line holds for the layout, whatever stands where. */
  function neverSaysInside(text: string): void {
    expect(text).toContain(BACK_INSIDE);
    expect(text).not.toMatch(/back inside|every piece/iu);
    expect(text).not.toMatch(/stands? outside|fall outside/u);
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  }

  it("does not say that a piece is back inside when it was dragged to another place outside and the move was undone", () => {
    // Table 5 is stored outside the west wall. Dragged in the 2D plan to another place outside, the save is refused and names it.
    const stored = table("t5", "Table 5", -11, 2);
    const dragged = table("t5", "Table 5", -11.6, 2);
    useEditorStore.setState({
      configId: "plan", space: GRAND_HALL, objects: [dragged], baseObjects: [stored],
      isDirty: true, saveError: REFUSAL, saveErrorCode: "PLACEMENT_OUT_OF_BOUNDS",
    });
    render(<SaveErrorToast message={REFUSAL} isAuthenticated conflict={null} />);
    expect(screen.getByRole("status").textContent).toContain("Table 5 stands outside the room's walls");
    // Ctrl+Z puts it back where it is stored, which is outside still: a save re-sends it where it is stored and does not judge it.
    act(() => { useEditorStore.setState({ objects: [stored] }); });
    neverSaysInside(screen.getByRole("status").textContent ?? "");
  });

  it("does not say that a piece is back inside when it was dragged to another place outside and then removed", () => {
    const stored = table("t5", "Table 5", -11, 2);
    const dragged = table("t5", "Table 5", -11.6, 2);
    const inside = table("t3", "Table 3", -2, 1);
    useEditorStore.setState({
      configId: "plan", space: GRAND_HALL, objects: [dragged, inside], baseObjects: [stored, inside],
      isDirty: true, saveError: REFUSAL, saveErrorCode: "PLACEMENT_OUT_OF_BOUNDS",
    });
    render(<SaveErrorToast message={REFUSAL} isAuthenticated conflict={null} />);
    expect(screen.getByRole("status").textContent).toContain("Table 5 stands outside the room's walls");
    // Removed: no piece stands outside the layout the next save sends, though the stored one stood there.
    act(() => { useEditorStore.setState({ objects: [inside] }); });
    neverSaysInside(screen.getByRole("status").textContent ?? "");
  });
});

describe("a refused save's line", () => {
  it("ends the API's own sentence once, not twice", () => {
    useEditorStore.setState({ configId: "plan", isDirty: true, saveError: REFUSAL, saveErrorCode: "PLACEMENT_OUT_OF_BOUNDS" });
    // With no room loaded the planner cannot say which piece: the API's words stand, ended once.
    render(<SaveErrorToast message={REFUSAL} isAuthenticated conflict={null} />);
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).toContain(`Couldn't save — ${REFUSAL} Your changes are held in this tab until they save`);
    expect(text).not.toMatch(/\.\./u);
  });
});
