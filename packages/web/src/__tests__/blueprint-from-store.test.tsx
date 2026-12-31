import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CANONICAL_ASSETS } from "@omnitwin/types";
import { Object3D, Vector3 } from "three";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BlueprintPage } from "../pages/BlueprintPage.js";
import { MobilePlannerTopBar } from "../components/editor/MobilePlannerTopBar.js";
import { useEditorStore, type EditorObject } from "../stores/editor-store.js";
import { useCockpitStore } from "../stores/cockpit-store.js";
import { usePlacementNoticeStore } from "../stores/placement-notice-store.js";
import { GuestsLensPanel } from "../components/editor/cockpit/GuestsLensPanel.js";
import { MAX_GUEST_FLOW_AGENTS } from "../lib/guest-flow-layout-input.js";
import { useSelectionStore } from "../stores/selection-store.js";
import { ObjectNotePanel } from "../components/editor/ObjectNotePanel.js";

// ---------------------------------------------------------------------------
// BlueprintFromStore — the 2D paper view of the live editor store.
// The canvas toolbar's undo/redo buttons must drive the same editor-store
// history as the 3D view, so a change made in 3D can be undone from 2D
// and vice versa (one timeline across both views).
// ---------------------------------------------------------------------------

beforeEach(() => {
  useEditorStore.getState().reset();
  useCockpitStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().reset();
  useCockpitStore.getState().reset();
});

function object(id: string, slug: string, groupId: string | null): EditorObject {
  const asset = CANONICAL_ASSETS.find((item) => item.slug === slug);
  if (asset === undefined) throw new Error(`Missing fixture asset: ${slug}`);
  return {
    id, assetDefinitionId: asset.id, groupId,
    positionX: 0, positionY: 0, positionZ: 0,
    rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0,
    clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, notes: "",
  };
}

function furnishedHall(): EditorObject[] {
  return Array.from({ length: 18 }, (_unused, table) => {
    const group = `table-${String(table)}`;
    return [
      object(group, "round-table-6ft", group),
      ...Array.from({ length: 8 }, (_value, chair) => object(`${group}-chair-${String(chair)}`, "banquet-chair", group)),
    ];
  }).flat();
}

function guestDisplay(): string | null | undefined {
  return screen.getByLabelText("Increase guest count").parentElement?.querySelector("span")?.textContent;
}

// A slanted table was drawn as its mirror image (T-1027). The truth is three.js's own turn of the piece in the room,
// seen from above; the drawing is read back from the page's own rect and its transform.
describe("BlueprintFromStore turned pieces", () => {
  it.each([-75, -45, -30, -15, 0, 15, 30, 45, 60, 90, 180])("draws a table turned %i degrees the way it stands in the room", (degrees) => {
    const rotationY = (degrees * Math.PI) / 180;
    const table = { ...object("table", "trestle-6ft", null), rotationY };
    useEditorStore.getState().replaceObjectsFromScene([table]);
    const { container } = render(<BlueprintPage source="editor-store" />);

    const rects = [...container.querySelectorAll(".bp-furn > rect")];
    expect(rects).toHaveLength(1);
    const rect = rects[0];
    const group = rect?.parentElement;
    if (rect === undefined || group === null || group === undefined) throw new Error("The table was not drawn");
    const read = (name: string): number => Number(rect.getAttribute(name));
    const turn = /^rotate\((\S+) (\S+) (\S+)\)$/u.exec(group.getAttribute("transform") ?? "rotate(0 0 0)");
    if (turn === null) throw new Error("The table's turn could not be read");
    const angle = (Number(turn[1]) * Math.PI) / 180;
    // The rect's far corner from its middle, turned as SVG turns it.
    const halfW = read("width") / 2;
    const halfH = read("height") / 2;
    if (degrees !== 0) {
      expect(Number(turn[2])).toBeCloseTo(read("x") + halfW, 6);
      expect(Number(turn[3])).toBeCloseTo(read("y") + halfH, 6);
    }
    const drawn = {
      x: halfW * Math.cos(angle) - halfH * Math.sin(angle),
      y: halfW * Math.sin(angle) + halfH * Math.cos(angle),
    };

    const piece = new Object3D();
    piece.rotation.set(0, rotationY, 0);
    piece.updateMatrixWorld();
    const stands = new Vector3(halfW, 0, halfH).applyMatrix4(piece.matrixWorld);
    expect(halfW).toBeGreaterThan(halfH);
    expect(drawn.x).toBeCloseTo(stands.x, 6);
    expect(drawn.y).toBeCloseTo(stands.z, 6);
  });
});

describe("BlueprintFromStore save status", () => {
  it("renders room divider and servery labels as equipment footprints", () => {
    useEditorStore.getState().replaceObjectsFromScene([
      object("divider", "room-divider", null), object("servery", "servery-unit", null),
    ]);
    render(<BlueprintPage source="editor-store" />);
    const divider = CANONICAL_ASSETS.find((item) => item.slug === "room-divider");
    const servery = CANONICAL_ASSETS.find((item) => item.slug === "servery-unit");
    expect(divider).toBeDefined();
    expect(servery).toBeDefined();
    expect(screen.getAllByText(divider?.name ?? "Missing divider").length).toBeGreaterThan(0);
    expect(screen.getAllByText(servery?.name ?? "Missing servery").length).toBeGreaterThan(0);
    expect(screen.getByText("Seats placed").parentElement?.textContent).toBe("Seats placed0");
  });

  it("tracks saved, dirty, in-flight, failed and conflicted state instead of always claiming clean", () => {
    useEditorStore.setState({ configId: "saved-layout", lastSavedAt: new Date(Date.now() - 120_000) });
    const { container } = render(<><BlueprintPage source="editor-store" /><MobilePlannerTopBar mode="2d" onModeChange={() => undefined} /></>);
    const chrome = (): string => container.querySelector(".bp-chrome")?.textContent ?? "";
    const mobile = (): string => screen.getByTestId("mobile-planner-topbar").textContent ?? "";
    expect(chrome()).toContain("Saved 2m ago");
    expect(mobile()).toContain("Layout saved");
    act(() => { useEditorStore.setState({ isDirty: true }); });
    expect(chrome()).toContain("Unsaved changes");
    expect(mobile()).toContain("Unsaved changes");
    act(() => { useEditorStore.setState({ isSaving: true }); });
    expect(chrome()).toContain("Saving…");
    expect(mobile()).toContain("Saving…");
    act(() => { useEditorStore.setState({ isSaving: false, saveError: "Failed" }); });
    expect(chrome()).toContain("Save failed - retry");
    expect(mobile()).toContain("Save failed - retry");
    act(() => { useEditorStore.setState({ saveConflict: { expectedRevision: 1, currentRevision: 2, message: "Changed elsewhere",
      changedBy: null, changedAt: null, byYou: false, theirChange: null } }); });
    expect(chrome()).toContain("Choose a version");
    expect(mobile()).toContain("Choose a version");
    // Put away, or tried while offline, the choice leaves no error standing. Nothing is saved until it is made, so
    // a phone's bar, the only control there that answers it, goes on offering it.
    act(() => { useEditorStore.getState().putConflictAway(); });
    act(() => { useEditorStore.setState({ saveError: null, saveErrorCode: null, isDirty: true }); });
    expect(chrome()).toContain("Choose a version");
    fireEvent.click(screen.getByRole("button", { name: "Choose a version" }));
    expect(useEditorStore.getState().putAwayConflict).toBeNull();
    act(() => { useEditorStore.setState({ isDirty: false, saveError: null, saveConflict: null, lastSavedAt: null }); });
    expect(chrome()).toContain("Layout saved");
    expect(mobile()).toContain("Layout saved");
    expect(chrome()).not.toContain("Not saved");
  });

  // A save the API refused over a note this browser is not shown is unsaved
  // work, not a save to retry: the same save meets the same refusal (delta
  // review of #388, D8). The save notice carries the API's sentence.
  it.each([
    ["NOTE_HELD", "A note on this plan cannot be changed from here, and this save tried to change it. Clear the note you wrote on that piece."],
    ["HELD_PIECE_OMITTED", "Nothing was saved: this save would remove a piece with a note that cannot be shown here. Reload the page to put it back."],
  ])("calls a save refused over a held note unsaved changes, and offers no retry (%s)", (code, refusal) => {
    useEditorStore.setState({ configId: "saved-layout", lastSavedAt: new Date(Date.now() - 120_000), isDirty: true, saveError: refusal, saveErrorCode: code });
    const { container } = render(<BlueprintPage source="editor-store" />);
    const chrome = (): string => container.querySelector(".bp-chrome")?.textContent ?? "";
    expect(chrome()).toContain("Unsaved changes");
    expect(chrome()).not.toMatch(/retry/iu);
    // Any other failed save still reads as one to retry.
    act(() => { useEditorStore.setState({ saveError: "Failed", saveErrorCode: "NETWORK_ERROR" }); });
    expect(chrome()).toContain("Save failed - retry");
  });

  // A refused clear of a note leaves nothing unsaved while its notice stands,
  // and the saves made since land (ruling R1(b) on #388): the 2D view never
  // says the layout saved until the person dismisses it (delta review at 33a8e0ad, T3).
  it("never says the layout saved while a refused clear's notice stands, across a save that lands", () => {
    useEditorStore.getState().replaceObjectsFromScene([object("table-7", "round-table-6ft", null)]);
    useEditorStore.setState({
      configId: "saved-layout", isDirty: false, isSaving: false, lastSavedAt: new Date(Date.now() - 120_000),
      saveError: "Table 7's note was not removed: it was changed somewhere else, and that note cannot be shown here.",
      saveErrorCode: "NOTE_HELD", noteClearsRefused: ["table-7"],
    });
    const { container } = render(<BlueprintPage source="editor-store" />);
    const chrome = (): string => container.querySelector(".bp-chrome")?.textContent ?? "";
    const seen = [chrome()];
    act(() => { useEditorStore.setState({ isSaving: true }); });
    seen.push(chrome());
    act(() => { useEditorStore.setState({ isSaving: false, lastSavedAt: new Date() }); });
    seen.push(chrome());
    expect(seen.filter((text) => /\bsaved\b/iu.test(text) && !/unsaved/iu.test(text))).toEqual([]);
    expect(chrome()).toContain("Unsaved changes");

    act(() => { useEditorStore.getState().dismissRefusedClears(); });
    expect(chrome()).toContain("Saved");
    expect(chrome()).not.toContain("Unsaved");
  });
});

describe("BlueprintFromStore seating and guests", () => {
  it("reports 144 placed seats for 18 tables and 144 chairs without inventing attendance", () => {
    useEditorStore.getState().replaceObjectsFromScene(furnishedHall());
    useEditorStore.getState().selectObject("table-0");
    render(<BlueprintPage source="editor-store" />);
    expect(screen.getByText("Seats placed").parentElement?.textContent).toBe("Seats placed144");
    expect(screen.getByText("Rounds").parentElement?.textContent).toBe("Rounds18");
    expect(guestDisplay()).toBe("Not set");
    expect(screen.queryByText("1620")).toBeNull();
    expect(screen.getAllByText("10 cap.")).toHaveLength(18);
    expect(screen.getByText("18 placed")).toBeTruthy();
    expect(screen.queryByText("18 / 0 placed")).toBeNull();
  });

  it("keeps imported round-table capacity unknown while reporting its 16 placed chairs", () => {
    const importedGroups = Array.from({ length: 2 }, (_unused, index) => {
      const groupId = `imported-${String(index)}`;
      return [
        object(groupId, "round-table-6ft-white", groupId),
        ...Array.from({ length: 8 }, (_chair, chair) =>
          object(`${groupId}-chair-${String(chair)}`, "burgess-turini-18-3", groupId)),
      ];
    }).flat();
    useEditorStore.getState().replaceObjectsFromScene(importedGroups);
    useEditorStore.getState().selectObject("imported-0");
    const { container } = render(<BlueprintPage source="editor-store" />);

    expect(screen.getByText("Seats placed").parentElement?.textContent).toBe("Seats placed16");
    expect(screen.getAllByText("Round")).toHaveLength(2);
    expect(screen.queryByText("0 cap.")).toBeNull();
    expect(screen.queryByText(/capacity/i)).toBeNull();
    expect(container.querySelectorAll('circle[opacity="0.9"]')).toHaveLength(16);
    expect(guestDisplay()).toBe("Not set");
  });

  it("shares guest changes with the actual 3D Guests panel and survives view remounts", () => {
    const { rerender } = render(<><BlueprintPage source="editor-store" /><GuestsLensPanel /></>);
    fireEvent.change(screen.getByLabelText("Expected guests"), { target: { value: "144" } });
    expect(guestDisplay()).toBe("144");
    fireEvent.click(screen.getByLabelText("Increase guest count"));
    expect(screen.getByLabelText<HTMLInputElement>("Expected guests").value).toBe("149");
    rerender(<GuestsLensPanel />);
    rerender(<><BlueprintPage source="editor-store" /><GuestsLensPanel /></>);
    expect(guestDisplay()).toBe("149");
    fireEvent.change(screen.getByLabelText("Expected guests"), { target: { value: "" } });
    expect(guestDisplay()).toBe("Not set");
    fireEvent.click(screen.getByLabelText("Decrease guest count"));
    expect(useCockpitStore.getState().plannedGuestCount).toBeNull();
    act(() => { useCockpitStore.getState().setPlannedGuestCount(MAX_GUEST_FLOW_AGENTS); });
    fireEvent.click(screen.getByLabelText("Increase guest count"));
    expect(useCockpitStore.getState().plannedGuestCount).toBe(MAX_GUEST_FLOW_AGENTS);
  });

  it("updates placed seats through chair undo/redo without changing the guest target", () => {
    useEditorStore.getState().replaceObjectsFromScene(furnishedHall());
    useCockpitStore.getState().setPlannedGuestCount(150);
    render(<BlueprintPage source="editor-store" />);
    const extra = object("extra-chair", "banquet-chair", null);
    act(() => { useEditorStore.getState().addObject(extra.assetDefinitionId, 0, 0, 0); });
    expect(screen.getByText("Seats placed").parentElement?.textContent).toBe("Seats placed145");
    fireEvent.click(screen.getByTitle("Undo (⌘Z)"));
    expect(screen.getByText("Seats placed").parentElement?.textContent).toBe("Seats placed144");
    fireEvent.click(screen.getByTitle("Redo (⌘⇧Z)"));
    expect(screen.getByText("Seats placed").parentElement?.textContent).toBe("Seats placed145");
    expect(guestDisplay()).toBe("150");
    expect(useCockpitStore.getState().plannedGuestCount).toBe(150);
  });

  it("does not draw invented chairs for a bare table and labels its catalogue capacity", () => {
    const table = object("bare-table", "round-table-6ft", null);
    useEditorStore.getState().replaceObjectsFromScene([table]);
    useEditorStore.getState().selectObject(table.id);
    const { container } = render(<BlueprintPage source="editor-store" />);
    expect(screen.getByText("Seats placed").parentElement?.textContent).toBe("Seats placed0");
    expect(screen.getByText("Table capacity").parentElement?.textContent).toBe("Table capacity10");
    expect(container.querySelectorAll('circle[opacity="0.9"]')).toHaveLength(0);
  });

  it("does not turn a missing catalogue capacity into a zero-capacity claim", () => {
    const table = object("trestle", "trestle-6ft", null);
    useEditorStore.getState().replaceObjectsFromScene([table]);
    useEditorStore.getState().selectObject(table.id);
    render(<BlueprintPage source="editor-store" />);
    expect(screen.queryByText(/capacity 0/i)).toBeNull();
    expect(screen.queryByText("Table capacity")).toBeNull();
    expect(screen.getByText("Seats placed").parentElement?.textContent).toBe("Seats placed0");
  });
});

describe("BlueprintFromStore undo toolbar", () => {
  it("renders the canonical mic stand with a truthful floor-equipment label", () => {
    const micStand = CANONICAL_ASSETS.find((asset) => asset.slug === "mic-stand");
    expect(micStand).toBeDefined();
    if (micStand === undefined) return;
    useEditorStore.getState().addObject(micStand.id, 0, 0, 0);

    render(<BlueprintPage source="editor-store" />);

    expect(screen.getAllByText("Mic stand").length).toBeGreaterThan(0);
    expect(screen.getByText("MIC STAND · 0.5×0.5M")).toBeTruthy();
    expect(screen.queryByText(/MIC STAND.*SEAT/i)).toBeNull();
  });

  it("disables undo and redo when the editor history is empty", () => {
    render(<BlueprintPage source="editor-store" />);

    const undo = screen.getByTitle<HTMLButtonElement>("Undo (⌘Z)");
    const redo = screen.getByTitle<HTMLButtonElement>("Redo (⌘⇧Z)");
    expect(undo.disabled).toBe(true);
    expect(redo.disabled).toBe(true);
  });

  it("undoes and redoes editor-store changes from the 2D toolbar", () => {
    useEditorStore.getState().addObject("a1", 1, 0, 2);
    expect(useEditorStore.getState().objects).toHaveLength(1);

    render(<BlueprintPage source="editor-store" />);

    const undo = screen.getByTitle<HTMLButtonElement>("Undo (⌘Z)");
    expect(undo.disabled).toBe(false);

    fireEvent.click(undo);
    expect(useEditorStore.getState().objects).toHaveLength(0);

    const redo = screen.getByTitle<HTMLButtonElement>("Redo (⌘⇧Z)");
    expect(redo.disabled).toBe(false);

    fireEvent.click(redo);
    expect(useEditorStore.getState().objects).toHaveLength(1);
  });
});

// The planner's placement notices (Undo's and Redo's refusals, the line that
// says a piece stayed) were posted only to the notice the 3D view mounts, so in
// the 2D view a refused Undo did nothing and said nothing (delta review of
// #388 at 713dc3f1, C2). The 2D view shows them in the same polite status.
describe("BlueprintFromStore placement notices", () => {
  beforeEach(() => { usePlacementNoticeStore.getState().dismiss(); });

  it("says why its Undo did nothing, when the step would take a piece that has come to hold a note this browser is not shown", () => {
    const table: EditorObject = { ...object("held-table", "round-table-6ft", null), label: "Table 3" };
    // A guest plan read without its notes: the person placed Table 3 and saved it.
    useEditorStore.setState({ configId: "guest-plan", configRevision: 2, isPublicPreview: true, notesIncluded: false });
    act(() => { useEditorStore.getState().replaceObjectsFromScene([table]); });
    // Since then the maker has written a note on it, and the confirmed copy says it holds one.
    act(() => { useEditorStore.setState({ baseObjects: [{ ...table, noteHeld: true }], isDirty: false }); });
    render(<BlueprintPage source="editor-store" />);

    fireEvent.click(screen.getByTitle("Undo (⌘Z)"));

    expect(useEditorStore.getState().objects.map((piece) => piece.id)).toEqual(["held-table"]);
    const region = screen.getByTestId("placement-notice-region");
    expect(region.getAttribute("role")).toBe("status");
    expect(region.textContent).toBe("Nothing was undone: Table 3 has a note that cannot be shown here.");
  });
});

// ---------------------------------------------------------------------------
// Nothing offered that does nothing (T-635 N5, item 2). The planner's 2D view
// wired Rotate 90°, Remove, zoom and "Send for quote" to no-ops; the demo at
// /blueprint answered "Send for quote" with "Plan sent — our events team will
// respond within 24 hours" while sending nothing at all.
// ---------------------------------------------------------------------------
describe("BlueprintPage offers nothing that does nothing", () => {
  it("in the planner's 2D view, leaves out Rotate, Remove and the send, and zooms for real", () => {
    const micStand = CANONICAL_ASSETS.find((asset) => asset.slug === "mic-stand");
    if (micStand === undefined) throw new Error("Missing fixture asset: mic-stand");
    useEditorStore.getState().addObject(micStand.id, 0, 0, 0);
    const placed = useEditorStore.getState().objects[0];
    if (placed === undefined) throw new Error("expected the placed object");
    useEditorStore.getState().selectObject(placed.id);

    render(<BlueprintPage source="editor-store" />);

    // The inspector shows the selection, but not the two buttons that did nothing.
    expect(screen.getAllByText("Mic stand").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Rotate 90°" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove selected item" })).toBeNull();
    expect(screen.queryByText(/Send for quote/u)).toBeNull();
    expect(screen.queryByRole("link", { name: /Ask about a date/u })).toBeNull();

    // Zoom is the view's own, and it now moves.
    const reset = screen.getByTitle("Reset zoom");
    expect(reset.textContent).toBe("100%");
    fireEvent.click(screen.getByTitle("Zoom in"));
    expect(reset.textContent).toBe("125%");
    fireEvent.click(reset);
    expect(reset.textContent).toBe("100%");
  });

  it("in the demo, links to the venue's enquiry form and claims nothing was sent", () => {
    render(<BlueprintPage />);

    const ask = screen.getByRole("link", { name: "Ask about a date →" });
    expect(ask.getAttribute("href")).toBe("/#enquire");
    expect(screen.queryByText(/Send for quote/u)).toBeNull();
    fireEvent.click(ask);
    expect(screen.queryByText(/Plan sent/u)).toBeNull();
    // The demo's own editing is untouched: its inspector still rotates and removes.
    expect(screen.queryAllByRole("button", { name: "Rotate 90°" }).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Escape routes and the room's maximum are the venue's fire risk assessment's
// to state, and no plan records them (the Grand Hall's four recorded doors
// keep floor clear in front of them and say nothing of a route out): the
// status bar says so, with the person to ask, as the 3D view's Evidence lens
// does, and never "Looks clear" (docs/engineering/planner-honest-numbers.md).
// ---------------------------------------------------------------------------
describe("the 2D view gives no verdict on the exits", () => {
  it.each([["the planner's 2D view", "editor-store"], ["the demo", "demo"]] as const)(
    "in %s, escape routes read Not recorded with the person to ask",
    (_view, source) => {
      useEditorStore.getState().replaceObjectsFromScene([object("table", "round-table-6ft", null)]);
      const { container } = render(<BlueprintPage source={source} />);
      const bar = container.querySelector(".bp-status-bar")?.textContent ?? "";
      expect(bar).not.toContain("Looks clear");
      expect(bar).not.toContain("Egress");
      expect(bar).toContain("Escape routes and maximum");
      expect(bar).toContain("Not recorded");
      expect(bar).toContain("Ask the venue's events team when you send your enquiry.");
    },
  );
});

// ---------------------------------------------------------------------------
// The note and dressing panel follows the shared selection first. A table
// picked in 2D is that selection too, so a note typed for it lands on it,
// even when another table was still selected from the 3D view.
// ---------------------------------------------------------------------------
describe("a note typed in 2D goes to the table picked in 2D", () => {
  afterEach(() => { useSelectionStore.getState().clearSelection(); });

  it("after the 3D view left a table selected, picking another table writes the note to the one picked", () => {
    const first: EditorObject = { ...object("table-a", "round-table-6ft", null), notes: "A: VIP" };
    const second: EditorObject = { ...object("table-b", "poseur-table", null), positionX: 3 };
    useEditorStore.getState().replaceObjectsFromScene([first, second]);
    // Selected in 3D: the shared selection, which the bridge copies to the editor.
    act(() => {
      useSelectionStore.getState().select("table-a");
      useEditorStore.getState().selectObject("table-a");
    });
    render(<><BlueprintPage source="editor-store" /><ObjectNotePanel viewMode="2d" /></>);

    const row = screen.getAllByRole("listitem").find((item) => item.textContent?.startsWith("Poseur table") === true);
    if (row === undefined) throw new Error("expected the second table's layer row");
    fireEvent.click(row);

    const panel = screen.getByRole("region", { name: "Dressing and note for the hallkeeper" });
    const note = within(panel).getByRole("textbox", { name: "Note for the hallkeeper" });
    expect((note as HTMLTextAreaElement).value).toBe("");
    fireEvent.change(note, { target: { value: "B: cake" } });
    fireEvent.blur(note);

    const notesOf = (id: string): string | undefined => useEditorStore.getState().objects.find((o) => o.id === id)?.notes;
    expect(notesOf("table-a")).toBe("A: VIP");
    expect(notesOf("table-b")).toBe("B: cake");
  });
});
