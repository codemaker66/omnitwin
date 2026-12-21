import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NOTE_SAVE_DELAY_MS, ObjectNotePanel, noteTargetFor } from "../ObjectNotePanel.js";
import { placedItemToEditor } from "../EditorBridge.js";
import { createPlacedItem, type PlacedItem } from "../../../lib/placement.js";
import { createTableGroup } from "../../../lib/table-group.js";
import { getCatalogueItemBySlug } from "../../../lib/catalogue.js";
import { editorToBatch, useEditorStore } from "../../../stores/editor-store.js";
import { useCockpitStore } from "../../../stores/cockpit-store.js";
import { useSelectionStore } from "../../../stores/selection-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ApiError } from "../../../api/client.js";
import type { Configuration, PlacedObject } from "../../../api/configurations.js";
import type { EditorObject } from "../../../stores/editor-store.js";

// Only the network is stood in for: the save and adoption cases below run the
// editor store's real save, conflict and adoption paths.
vi.mock("../../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/configurations.js")>(),
  authBatchSave: vi.fn(),
  publicBatchSave: vi.fn(),
  getConfig: vi.fn(),
}));
vi.mock("../../../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));

const configApi = await import("../../../api/configurations.js");

function catalogueId(slug: string): string {
  const item = getCatalogueItemBySlug(slug);
  if (item === undefined) throw new Error(`Missing catalogue fixture ${slug}`);
  return item.id;
}

function DockFixture(): React.ReactElement {
  const mode = useCockpitStore((state) => state.activeMode);
  const preview = useLayoutTimelinePreviewStore((state) => state.mode);
  return <>{mode === "design" && preview === "inactive" && <div id="reference-object-notes" />}<ObjectNotePanel embedded /></>;
}

function load(items: readonly PlacedItem[]): void {
  useEditorStore.setState({ objects: items.map((item) => placedItemToEditor(item, undefined)) });
}

function noteOf(id: string): string | undefined {
  return useEditorStore.getState().objects.find((object) => object.id === id)?.notes;
}

function field(container: HTMLElement): HTMLTextAreaElement {
  const note = container.querySelector("textarea");
  if (note === null) throw new Error("Missing note input");
  return note;
}

let firstTable: PlacedItem;
let secondTable: PlacedItem;

beforeEach(() => {
  useEditorStore.getState().reset();
  useCockpitStore.getState().reset();
  useLayoutTimelinePreviewStore.getState().clear();
  useSelectionStore.getState().clearSelection();
  const round = catalogueId("round-table-6ft");
  firstTable = createPlacedItem(round, 0, 0);
  secondTable = createPlacedItem(round, 4, 0);
  load([firstTable, secondTable]);
  useSelectionStore.getState().select(firstTable.id);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  useLayoutTimelinePreviewStore.getState().clear();
  useSelectionStore.getState().clearSelection();
  useEditorStore.getState().reset();
});

describe("docked ObjectNotePanel", () => {
  it("keeps one note surface in the inspector, in the venue's words, with no save button", () => {
    const { container } = render(<DockFixture />);
    const region = screen.getByRole("region", { name: "Dressing and note for the hallkeeper", hidden: true });
    expect(region.closest("#reference-object-notes")).not.toBeNull();
    expect(container.querySelectorAll('[aria-label="Dressing and note for the hallkeeper"]')).toHaveLength(1);
    fireEvent.click(screen.getByText("Notes and styling details"));
    expect(screen.getByRole("textbox", { name: "Note for the hallkeeper" })).toBe(field(container));
    expect(container.textContent).not.toMatch(/planner note|save note|SAVED/u);
    expect(screen.queryByRole("button", { name: /save/iu })).toBeNull();
  });

  it("saves as you type, 400 ms after the last key, through the real editor action, once per pause", () => {
    vi.useFakeTimers();
    const write = vi.spyOn(useEditorStore.getState(), "setObjectNotes");
    const { container } = render(<DockFixture />);
    fireEvent.change(field(container), { target: { value: "V" } });
    act(() => { vi.advanceTimersByTime(NOTE_SAVE_DELAY_MS - 100); });
    fireEvent.change(field(container), { target: { value: "VIP, needs HDMI" } });
    act(() => { vi.advanceTimersByTime(NOTE_SAVE_DELAY_MS - 1); });
    expect(noteOf(firstTable.id)).toBe("");
    expect(screen.getByTestId("object-note-status").textContent).toBe("Saving…");
    act(() => { vi.advanceTimersByTime(1); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(noteOf(firstTable.id)).toBe("VIP, needs HDMI");
    act(() => { useEditorStore.setState({ isDirty: false }); });
    expect(screen.getByTestId("object-note-status").textContent).toBe("Saved · prints on the function sheet");
  });

  it("writes the typed note to its own table when the selection changes before the pause (B-04, C-14)", () => {
    const { container } = render(<DockFixture />);
    fireEvent.change(field(container), { target: { value: "Table for the speakers" } });
    act(() => { useSelectionStore.getState().select(secondTable.id); });
    expect(noteOf(firstTable.id)).toBe("Table for the speakers");
    expect(noteOf(secondTable.id)).toBe("");
    expect(field(container).value).toBe("");
  });

  it("writes the typed note at once on blur, on deselect and on unmount", () => {
    const view = render(<DockFixture />);
    fireEvent.change(field(view.container), { target: { value: "Blurred" } });
    fireEvent.blur(field(view.container));
    expect(noteOf(firstTable.id)).toBe("Blurred");
    fireEvent.change(field(view.container), { target: { value: "Deselected" } });
    act(() => { useSelectionStore.getState().clearSelection(); });
    expect(noteOf(firstTable.id)).toBe("Deselected");
    act(() => { useSelectionStore.getState().select(secondTable.id); });
    fireEvent.change(field(view.container), { target: { value: "Unmounted" } });
    view.unmount();
    expect(noteOf(secondTable.id)).toBe("Unmounted");
  });

  it("cuts a note at its length on a whole character, never leaving half of an emoji", () => {
    const view = render(<DockFixture />);
    fireEvent.change(field(view.container), { target: { value: `${"a".repeat(499)}\u{1F95C} for table 5` } });
    fireEvent.blur(field(view.container));
    expect(noteOf(firstTable.id)).toBe("a".repeat(499));
    fireEvent.change(field(view.container), { target: { value: `${"a".repeat(498)}\u{1F95C} for table 5` } });
    fireEvent.blur(field(view.container));
    expect(noteOf(firstTable.id)).toBe(`${"a".repeat(498)}\u{1F95C}`);
  });

  it("files a group's note on its table even when a chair comes first in the selection", () => {
    const group = createTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 4);
    const table = group[0];
    const chair = group[1];
    if (table === undefined || chair === undefined) throw new Error("Missing group fixture");
    load([...group.slice(1), table]);
    act(() => { useSelectionStore.getState().selectMultiple([chair.id, ...group.slice(2).map((item) => item.id), table.id]); });
    const { container } = render(<DockFixture />);
    fireEvent.change(field(container), { target: { value: "Bride's parents" } });
    fireEvent.blur(field(container));
    expect(noteOf(table.id)).toBe("Bride's parents");
    expect(noteOf(chair.id)).toBe("");
  });

  it("takes no note with two tables selected, and says why", () => {
    act(() => { useSelectionStore.getState().selectMultiple([firstTable.id, secondTable.id]); });
    const { container } = render(<DockFixture />);
    expect(container.querySelector("textarea")).toBeNull();
    expect(screen.getByTestId("object-note-refusal").textContent).toBe("Several tables are selected. Select one table to write its note.");
  });

  it("takes no note with several pieces and no table, and says so", () => {
    const chairId = catalogueId("banquet-chair");
    const chairs = [createPlacedItem(chairId, 0, 0), createPlacedItem(chairId, 1, 0)];
    load(chairs);
    act(() => { useSelectionStore.getState().selectMultiple(chairs.map((chair) => chair.id)); });
    const { container } = render(<DockFixture />);
    expect(container.querySelector("textarea")).toBeNull();
    expect(screen.getByTestId("object-note-refusal").textContent).toBe("There is no table in this selection. Select a table to write its note.");
  });

  it("keeps a draft across lens changes and a phase preview, and writes it once the preview ends", () => {
    const { container } = render(<DockFixture />);
    fireEvent.change(field(container), { target: { value: "Keep this draft" } });
    act(() => { useCockpitStore.getState().setMode("flow"); });
    expect(container.querySelector("textarea")).toBeNull();
    act(() => { useCockpitStore.getState().setMode("design"); });
    expect(field(container).value).toBe("Keep this draft");
    act(() => { useLayoutTimelinePreviewStore.getState().showPending("Reading phase"); });
    expect(container.querySelector("textarea")).toBeNull();
    expect(noteOf(firstTable.id)).toBe("");
    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(field(container).value).toBe("Keep this draft");
    expect(noteOf(firstTable.id)).toBe("Keep this draft");
  });

  it("keeps a chair style and centrepiece being typed through a phase preview, and writes them once the preview ends", () => {
    const { container } = render(<DockFixture />);
    fireEvent.change(chairField(container), { target: { value: "Silver chiavari" } });
    fireEvent.change(centrepieceField(container), { target: { value: "Candelabra" } });
    act(() => { useLayoutTimelinePreviewStore.getState().showPending("Reading phase"); });
    expect(container.querySelector("input")).toBeNull();
    expect(pieceOf(firstTable.id)?.chairStyle).toBeNull();
    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("Silver chiavari");
    expect(pieceOf(firstTable.id)?.centerpiece).toBe("Candelabra");
    expect(chairField(container).value).toBe("Silver chiavari");
    expect(centrepieceField(container).value).toBe("Candelabra");
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it("never says saved while the browser is offline with the note unsent", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { container } = render(<DockFixture />);
    act(() => { window.dispatchEvent(new Event("offline")); });
    fireEvent.change(field(container), { target: { value: "Gluten-free starter" } });
    fireEvent.blur(field(container));
    expect(screen.getByTestId("object-note-status").textContent).toBe("Offline · not saved yet");
  });

  it("records one note edit per typing burst, through the one recorded path, with no log write of its own", () => {
    vi.useFakeTimers();
    useActionLogStore.getState().beginLog("00000000-0000-4000-8000-000000000001");
    const append = vi.spyOn(useActionLogStore.getState(), "append");
    const { container } = render(<DockFixture />);
    for (const text of ["N", "Nu", "Nut", "Nut-free"]) {
      fireEvent.change(field(container), { target: { value: text } });
      act(() => { vi.advanceTimersByTime(100); });
    }
    act(() => { vi.advanceTimersByTime(NOTE_SAVE_DELAY_MS); });
    expect(noteOf(firstTable.id)).toBe("Nut-free");
    expect(useEditorStore.getState().history.past.filter((entry) => entry.label === "Edit note")).toHaveLength(1);
    // The open entry is not in the log until a later gesture or save seals it.
    expect(append).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// The field shows the words the layout holds. A colleague's save adopted in
// the live room, or an undo, changes them under an open field: with nothing
// typed and unsent, the field follows, so the next words build on the newer
// ones and nothing writes the older ones back (audit lib-3-2). Words still
// being typed keep their place. The dressing fields keep the same law.
// ---------------------------------------------------------------------------

const LAYOUT_ID = "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4a00";

/** The layout opens holding these words on a piece (both the working and the confirmed copy). */
function opensWith(id: string, patch: Partial<EditorObject>): void {
  const next = useEditorStore.getState().objects.map((object) => (object.id === id ? { ...object, ...patch } : object));
  useEditorStore.setState({ objects: next, baseObjects: next, isDirty: false });
}

/** A piece as the API sends it, holding exactly what the editor holds. */
function wireOf(id: string, object: EditorObject): PlacedObject {
  const sent = editorToBatch(object);
  return {
    id,
    configurationId: LAYOUT_ID,
    assetDefinitionId: sent.assetDefinitionId,
    positionX: String(sent.positionX),
    positionY: String(sent.positionY),
    positionZ: String(sent.positionZ),
    rotationX: String(sent.rotationX),
    rotationY: String(sent.rotationY),
    rotationZ: String(sent.rotationZ),
    scale: String(sent.scale),
    sortOrder: sent.sortOrder,
    metadata: sent.metadata ?? null,
  };
}

function serverCopy(revision: number, objects: readonly PlacedObject[]): Configuration {
  return {
    id: LAYOUT_ID,
    spaceId: "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4b01",
    venueId: "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4b02",
    userId: null,
    name: "TEST ONLY layout",
    isPublicPreview: false,
    revision,
    objects: [...objects],
  };
}

/** A colleague's save, adopted as the live room adopts a newer copy: these words on one piece, the rest as the layout holds it. */
function colleagueSaves(id: string, patch: Partial<EditorObject>): void {
  const state = useEditorStore.getState();
  const theirs = state.baseObjects.map((object) => (object.id === id ? { ...object, ...patch } : object));
  const outcome = state.adoptServerConfiguration(serverCopy((state.configRevision ?? 1) + 1, theirs.map((object) => wireOf(object.id, object))));
  expect(outcome.status).toBe("adopted");
}

function pieceOf(id: string): EditorObject | undefined {
  return useEditorStore.getState().objects.find((object) => object.id === id);
}

function textInput(container: HTMLElement, placeholderStart: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input[placeholder^="${placeholderStart}"]`);
  if (input === null) throw new Error(`Missing input ${placeholderStart}`);
  return input;
}

const chairField = (container: HTMLElement): HTMLInputElement => textInput(container, "e.g. Chiavari");
const centrepieceField = (container: HTMLElement): HTMLInputElement => textInput(container, "e.g. low white");

const NEWER = "Blue linen. Leave wheelchair access";

describe("an open field whose note changes under it", () => {
  beforeEach(() => {
    // An open, saved layout in the live room, nothing unsaved.
    useEditorStore.setState({ configId: LAYOUT_ID, configRevision: 1, isPublicPreview: false, baseObjects: useEditorStore.getState().objects });
  });

  it("shows a colleague's newer note when nothing is typed, and the next words build on it", () => {
    vi.useFakeTimers();
    opensWith(firstTable.id, { notes: "Blue linen" });
    const { container } = render(<DockFixture />);
    expect(field(container).value).toBe("Blue linen");

    act(() => { colleagueSaves(firstTable.id, { notes: NEWER }); });
    expect(field(container).value).toBe(NEWER);

    fireEvent.change(field(container), { target: { value: `${field(container).value} for lunch` } });
    act(() => { vi.advanceTimersByTime(NOTE_SAVE_DELAY_MS); });
    expect(noteOf(firstTable.id)).toBe(`${NEWER} for lunch`);
  });

  it("keeps words still being typed when the note changes under them, and writes them", () => {
    vi.useFakeTimers();
    opensWith(firstTable.id, { notes: "Blue linen" });
    const { container } = render(<DockFixture />);
    fireEvent.change(field(container), { target: { value: "Blue linen, VIP" } });

    act(() => { colleagueSaves(firstTable.id, { notes: NEWER }); });
    expect(field(container).value).toBe("Blue linen, VIP");
    act(() => { vi.advanceTimersByTime(NOTE_SAVE_DELAY_MS); });
    expect(noteOf(firstTable.id)).toBe("Blue linen, VIP");
  });

  it("keeps a trailing space in the field when its own pause writes the note", () => {
    vi.useFakeTimers();
    const { container } = render(<DockFixture />);
    fireEvent.change(field(container), { target: { value: "Blue linen " } });
    act(() => { vi.advanceTimersByTime(NOTE_SAVE_DELAY_MS); });
    expect(noteOf(firstTable.id)).toBe("Blue linen");
    expect(field(container).value).toBe("Blue linen ");
  });

  it("shows what an undo brings back on the table still selected", () => {
    const { container } = render(<DockFixture />);
    fireEvent.change(field(container), { target: { value: "First words" } });
    fireEvent.blur(field(container));
    expect(noteOf(firstTable.id)).toBe("First words");

    act(() => { useEditorStore.getState().undo(); });
    expect(noteOf(firstTable.id)).toBe("");
    expect(field(container).value).toBe("");
  });

  it("dressing: a click in and out of a field writes nothing back over a colleague's chair style or centrepiece", () => {
    opensWith(firstTable.id, { chairStyle: "Chiavari gold", centerpiece: "Low florals" });
    const { container } = render(<DockFixture />);
    expect(chairField(container).value).toBe("Chiavari gold");

    act(() => { colleagueSaves(firstTable.id, { chairStyle: "House banquet", centerpiece: "Candelabra" }); });
    fireEvent.blur(chairField(container));
    fireEvent.blur(centrepieceField(container));
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("House banquet");
    expect(pieceOf(firstTable.id)?.centerpiece).toBe("Candelabra");
    expect(chairField(container).value).toBe("House banquet");
    expect(centrepieceField(container).value).toBe("Candelabra");
  });

  it("dressing: keeps a chair style being typed when the saved one changes, and writes it on blur", () => {
    opensWith(firstTable.id, { chairStyle: "Chiavari gold" });
    const { container } = render(<DockFixture />);
    fireEvent.change(chairField(container), { target: { value: "Gold ballroom" } });

    act(() => { colleagueSaves(firstTable.id, { chairStyle: "House banquet" }); });
    expect(chairField(container).value).toBe("Gold ballroom");
    fireEvent.blur(chairField(container));
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("Gold ballroom");
  });
});

// ---------------------------------------------------------------------------
// A table placed in this session has a local id until the autosave lands and
// the server gives it its own. The save renames it under an open field: the
// words being typed stay in the field and go to the table under its new id
// (audit editor-save-5). They used to be written to the old id, which no
// longer existed, and wiped from the field.
// ---------------------------------------------------------------------------

const SERVER_FIRST = "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4a01";
const SERVER_SECOND = "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4a02";

function bothTables(): readonly [EditorObject, EditorObject] {
  const [first, second] = useEditorStore.getState().objects;
  if (first === undefined || second === undefined) throw new Error("Missing tables");
  return [first, second];
}

describe("a new table given its server id by the autosave", () => {
  it("keeps the note and chair style being typed, and writes them to the table under its new id", async () => {
    vi.useFakeTimers();
    useEditorStore.setState({ configId: LAYOUT_ID, configRevision: 1, isPublicPreview: false });
    const write = vi.spyOn(useEditorStore.getState(), "setObjectNotes");
    const { container } = render(<DockFixture />);
    // Mid-sentence: the space before the next word is typed already.
    fireEvent.change(field(container), { target: { value: "Speakers' table " } });
    fireEvent.change(chairField(container), { target: { value: "Gold ballroom" } });

    const [first, second] = bothTables();
    vi.mocked(configApi.authBatchSave).mockResolvedValue({
      objects: [wireOf(SERVER_FIRST, first), wireOf(SERVER_SECOND, second)],
      revision: 2,
    });
    await act(async () => { await useEditorStore.getState().saveToServer(true); });
    expect(useSelectionStore.getState().selectedIds.has(SERVER_FIRST)).toBe(true);

    // The field is the same table's, not a new one seeded from the stored
    // (trimmed) note, so the space stays and the next word does not join on.
    expect(field(container).value).toBe("Speakers' table ");
    expect(chairField(container).value).toBe("Gold ballroom");
    act(() => { vi.advanceTimersByTime(NOTE_SAVE_DELAY_MS); });
    expect(noteOf(SERVER_FIRST)).toBe("Speakers' table");
    expect(write).toHaveBeenCalledWith(SERVER_FIRST, "Speakers' table");
    fireEvent.blur(chairField(container));
    expect(pieceOf(SERVER_FIRST)?.chairStyle).toBe("Gold ballroom");
  });

  it("still seeds the field from the other table's own note when the person moves to it after the save", async () => {
    useEditorStore.setState({ configId: LAYOUT_ID, configRevision: 1, isPublicPreview: false });
    opensWith(secondTable.id, { notes: "Top table" });
    const { container } = render(<DockFixture />);
    const [first, second] = bothTables();
    vi.mocked(configApi.authBatchSave).mockResolvedValue({
      objects: [wireOf(SERVER_FIRST, first), wireOf(SERVER_SECOND, second)],
      revision: 2,
    });
    await act(async () => { await useEditorStore.getState().saveToServer(true); });
    fireEvent.change(field(container), { target: { value: "Speakers' table" } });

    act(() => { useSelectionStore.getState().select(SERVER_SECOND); });
    expect(field(container).value).toBe("Top table");
    expect(noteOf(SERVER_FIRST)).toBe("Speakers' table");
  });

  it("keeps the note being typed when a newer revision holding exactly this document is taken as this save done", async () => {
    // This save landed and its answer was lost: the browser sent it again by
    // itself, and that copy is refused for revision 2, which holds both tables
    // under the identities this page sent them with.
    useEditorStore.setState({ configId: LAYOUT_ID, configRevision: 1, isPublicPreview: false });
    const { container } = render(<DockFixture />);
    fireEvent.change(field(container), { target: { value: "Speakers' table" } });

    const [first, second] = bothTables();
    let sentAs: readonly (string | undefined)[] = [];
    vi.mocked(configApi.authBatchSave).mockImplementation((_configId, objects) => {
      sentAs = objects.map((piece) => piece.newId);
      return Promise.reject(new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT",
        { expectedRevision: 1, currentRevision: 2, changedBy: null, changedAt: null }));
    });
    vi.mocked(configApi.getConfig).mockImplementation(() => Promise.resolve(serverCopy(2, [wireOf(sentAs[0] ?? "", first), wireOf(sentAs[1] ?? "", second)])));
    let saved = false;
    await act(async () => { saved = await useEditorStore.getState().saveToServer(true); });
    expect(saved).toBe(true);
    const placedFirst = sentAs[0] ?? "";
    expect(placedFirst).not.toBe("");
    expect(useSelectionStore.getState().selectedIds.has(placedFirst)).toBe(true);

    expect(noteOf(placedFirst)).toBe("Speakers' table");
    expect(field(container).value).toBe("Speakers' table");
  });

  it("keeps the note being typed on a table brought back during a save when it takes its own id back", () => {
    // A guest plan read without its notes. The table is taken away and
    // brought back while a save is on its way, so it returns under a fresh
    // local id. That save's answer says the table has since come to hold a
    // note this browser is not shown: at the next save it takes its own id
    // back (putBackHeldNotePieces).
    const round = catalogueId("round-table-6ft");
    load([createPlacedItem(round, 0, 0, 0, null, 0, SERVER_FIRST), createPlacedItem(round, 4, 0, 0, null, 0, SERVER_SECOND)]);
    useEditorStore.setState({
      configId: LAYOUT_ID, configRevision: 1, isPublicPreview: true, notesIncluded: false,
      baseObjects: useEditorStore.getState().objects,
    });
    act(() => {
      useEditorStore.setState({ isSaving: true });
      useEditorStore.getState().removeObject(SERVER_FIRST);
      useEditorStore.getState().undo();
      useEditorStore.setState({ isSaving: false });
    });
    const copy = useEditorStore.getState().objects.find((object) => object.id !== SERVER_SECOND)?.id ?? "";
    expect(copy).toMatch(/^local-/u);
    useEditorStore.setState({
      baseObjects: useEditorStore.getState().baseObjects.map((object) => (object.id === SERVER_FIRST ? { ...object, noteHeld: true } : object)),
    });
    act(() => { useSelectionStore.getState().select(copy); });
    const { container } = render(<DockFixture />);
    fireEvent.change(field(container), { target: { value: "Speakers' table" } });

    vi.mocked(configApi.publicBatchSave).mockReturnValue(new Promise(() => undefined));
    act(() => { void useEditorStore.getState().saveToServer(true); });
    expect(useSelectionStore.getState().selectedIds.has(SERVER_FIRST)).toBe(true);

    // The words are the person's own, on the table under its own id: shown,
    // so they can be read and taken off, never dropped.
    expect(noteOf(SERVER_FIRST)).toBe("Speakers' table");
    expect(field(container).value).toBe("Speakers' table");
  });
});

// ---------------------------------------------------------------------------
// A guest plan's notes go only to the browser that made the plan. Any other
// browser is told which pieces hold one (the server's noteHeld, on the last
// document it confirmed). Such a piece used to look bare: an empty field that
// took the person's words and, at the next save, lost them (review of #375).
// ---------------------------------------------------------------------------

const HELD_NOTE_LINE = "This piece has a note that cannot be shown or changed here.";

/** The open plan as a browser that is not shown its notes holds it, the first table holding one. */
function openWithHeldNote(notesIncluded: boolean): void {
  const objects = useEditorStore.getState().objects;
  useEditorStore.setState({
    isPublicPreview: true,
    notesIncluded,
    baseObjects: objects.map((object) => object.id === firstTable.id ? { ...object, noteHeld: true } : object),
  });
}

describe("a piece whose note this browser is not shown", () => {
  it("says the piece has a note, with nothing to type into and nothing to clear", () => {
    openWithHeldNote(false);
    const { container } = render(<DockFixture />);
    expect(screen.getByTestId("object-note-held").textContent).toBe(HELD_NOTE_LINE);
    expect(container.querySelector("textarea")).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear note", hidden: true })).toBeNull();
    expect(screen.queryByTestId("object-note-status")).toBeNull();

    // A piece that holds none takes a note as ever.
    act(() => { useSelectionStore.getState().select(secondTable.id); });
    expect(screen.queryByTestId("object-note-held")).toBeNull();
    fireEvent.change(field(container), { target: { value: "By the window" } });
    fireEvent.blur(field(container));
    expect(noteOf(secondTable.id)).toBe("By the window");
  });

  it("offers the note as ever in a plan read with its notes", () => {
    openWithHeldNote(true);
    const { container } = render(<DockFixture />);
    expect(screen.queryByTestId("object-note-held")).toBeNull();
    expect(field(container).value).toBe("");
  });

  it("shows the person a note of their own on such a piece, so they can take it off", () => {
    // Work kept on this device wrote on a piece that has since come to hold a
    // note: the save is refused until theirs comes off, so it must be in reach.
    openWithHeldNote(false);
    useEditorStore.setState({
      objects: useEditorStore.getState().objects.map((object) => object.id === firstTable.id ? { ...object, notes: "Typed here" } : object),
    });
    const { container } = render(<DockFixture />);
    expect(screen.queryByTestId("object-note-held")).toBeNull();
    expect(field(container).value).toBe("Typed here");
    fireEvent.click(screen.getByRole("button", { name: "Clear note", hidden: true }));
    expect(noteOf(firstTable.id)).toBe("");
    expect(screen.getByTestId("object-note-held").textContent).toBe(HELD_NOTE_LINE);
  });
});

describe("noteTargetFor", () => {
  it("prefers the table already holding a note in a set sharing one group, and has no target with nothing selected", () => {
    const round = catalogueId("round-table-6ft");
    const a = { ...placedItemToEditor(createPlacedItem(round, 0, 0), undefined), groupId: "set-1" };
    const b = { ...placedItemToEditor(createPlacedItem(round, 2, 0), undefined), groupId: "set-1", notes: "Top table" };
    expect(noteTargetFor([a, b], new Set([a.id]))).toEqual({ kind: "piece", id: b.id });
    expect(noteTargetFor([a, b], new Set())).toBeNull();
  });

  it("prefers the table holding a note this browser is not shown, so a second note is not written beside it", () => {
    const round = catalogueId("round-table-6ft");
    const a = { ...placedItemToEditor(createPlacedItem(round, 0, 0), undefined), groupId: "set-1" };
    const b = { ...placedItemToEditor(createPlacedItem(round, 2, 0), undefined), groupId: "set-1" };
    expect(noteTargetFor([a, b], new Set([a.id]))).toEqual({ kind: "piece", id: a.id });
    expect(noteTargetFor([a, b], new Set([a.id]), new Set([b.id]))).toEqual({ kind: "piece", id: b.id });
  });
});
