import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { ObjectNotePanel } from "../ObjectNotePanel.js";
import { EditorBridge, __resetEditorBridgeMountCountForTests, placedItemToEditor } from "../EditorBridge.js";
import { createPlacedItem, type PlacedItem } from "../../../lib/placement.js";
import { getCatalogueItemBySlug } from "../../../lib/catalogue.js";
import { plannerDraftKeyFor } from "../../../lib/anonymous-planner-draft.js";
import { canRedo } from "../../../lib/editor-history.js";
import { usePlannerToolKeys } from "../../../lib/planner-keymap.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { editorToBatch, useEditorStore, type EditorObject } from "../../../stores/editor-store.js";
import { useCockpitStore } from "../../../stores/cockpit-store.js";
import { useSelectionStore } from "../../../stores/selection-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import type { BatchObjectInput, Configuration, PlacedObject } from "../../../api/configurations.js";

// ---------------------------------------------------------------------------
// Words still in a note or dressing field when the person leaves it some way
// other than clicking out of it. The note waited 400 ms for its pause and the
// chair style and centrepiece waited for a blur, so choosing another piece,
// closing the panel, leaving the planner, stepping back in the browser or
// hiding or closing the tab could drop them before they reached the layout,
// and the hallkeeper set the room without them. Each of those ways out now
// writes them into the layout, through the editor store's own actions, and
// the save is asked for; as the page goes, the save that goes with it carries
// them, or the next one when a save is already on its way. A phase preview
// takes no words: those typed just before it are written when it ends. Only
// the network is stood in for: the saves are the store's own.
// ---------------------------------------------------------------------------

vi.mock("../../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/configurations.js")>(),
  authBatchSave: vi.fn(),
  publicBatchSave: vi.fn(),
  getConfig: vi.fn(),
}));
vi.mock("../../../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));
vi.mock("../../../api/spaces.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/spaces.js")>(),
  getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))),
}));

const configApi = await import("../../../api/configurations.js");

const LAYOUT_ID = "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4a10";
/** A table the server already holds, so its work can be kept on this device and restored. */
const KEPT_TABLE_ID = "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4c01";
/** The ids a save gives the two tables, which were placed in this session. */
const SAVED_FIRST = "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4c11";
const SAVED_SECOND = "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4c12";
const TOP_TABLE_GROUP = "group-top-table";
const PLANNER: AuthUser = {
  id: "user-planner", email: "planner@example.test", role: "planner", platformRole: "none",
  venueId: "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4b12", name: "Test planner",
};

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

/** The planner as EditorPage mounts it: the bridge first, the panel after it. */
function Planner(): React.ReactElement {
  return <><EditorBridge /><DockFixture /></>;
}

/** The planner's keys, as the planner page mounts them. */
function PlannerKeys(): null {
  usePlannerToolKeys();
  return null;
}

/** A key pressed with focus on `target`. */
function press(target: EventTarget, init: KeyboardEventInit): void {
  act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
}

function pieceOf(id: string): EditorObject | undefined {
  return useEditorStore.getState().objects.find((object) => object.id === id);
}

function noteField(container: HTMLElement): HTMLTextAreaElement {
  const note = container.querySelector("textarea");
  if (note === null) throw new Error("Missing note input");
  return note;
}

function textInput(container: HTMLElement, placeholderStart: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input[placeholder^="${placeholderStart}"]`);
  if (input === null) throw new Error(`Missing input ${placeholderStart}`);
  return input;
}

const chairField = (container: HTMLElement): HTMLInputElement => textInput(container, "e.g. Chiavari");
const centrepieceField = (container: HTMLElement): HTMLInputElement => textInput(container, "e.g. low white");

let visibility: DocumentVisibilityState = "visible";

/** The tab goes out of sight (a phone switching apps, another tab chosen) or comes back. */
function setVisibility(next: DocumentVisibilityState): void {
  visibility = next;
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

/** The tab closes or reloads. */
function pageHides(): void {
  act(() => { window.dispatchEvent(new Event("pagehide")); });
}

/** Lets a save asked for as the page goes run up to its request (it waits on nothing but promises). */
async function settle(): Promise<void> {
  await act(async () => {
    for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
  });
}

/** A piece as the API sends it back, holding exactly what the editor holds. */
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
    spaceId: "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4b11",
    venueId: "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4b12",
    userId: null,
    name: "TEST ONLY layout",
    isPublicPreview: false,
    revision,
    objects: [...objects],
  };
}

interface SentSave {
  /** What the save sent of the first table. */
  readonly firstTable: BatchObjectInput["metadata"];
  /** Whether it was sent to outlive the page. */
  readonly keepalive: boolean;
}

/** Every layout save sent. */
function savesSent(): SentSave[] {
  return vi.mocked(configApi.authBatchSave).mock.calls.map(([, objects, , options]) => ({
    firstTable: objects[0]?.metadata,
    keepalive: options?.keepalive === true,
  }));
}

/** The one layout save sent. */
function theOneSave(): SentSave {
  const saves = savesSent();
  expect(saves).toHaveLength(1);
  const [only] = saves;
  if (only === undefined) throw new Error("No save was sent");
  return only;
}

/** A save of the two new tables goes out and stays on its way until `land` is called: it then
 *  lands as it was sent, and the tables go on under the ids it gives them. */
async function saveOnItsWay(): Promise<{ readonly land: () => void }> {
  let answer: (saved: Awaited<ReturnType<typeof configApi.authBatchSave>>) => void = () => undefined;
  vi.mocked(configApi.authBatchSave).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
  act(() => { useEditorStore.setState({ isDirty: true }); });
  const [first, second] = useEditorStore.getState().objects;
  if (first === undefined || second === undefined) throw new Error("Missing tables");
  act(() => { void useEditorStore.getState().saveToServer(true); });
  await settle();
  expect(savesSent()).toHaveLength(1);
  return { land: () => { answer({ revision: 2, objects: [wireOf(SAVED_FIRST, first), wireOf(SAVED_SECOND, second)] }); } };
}

let firstTable: PlacedItem;
let secondTable: PlacedItem;

beforeEach(() => {
  __resetEditorBridgeMountCountForTests();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  useEditorStore.getState().reset();
  useCockpitStore.getState().reset();
  useLayoutTimelinePreviewStore.getState().clear();
  useSelectionStore.getState().clearSelection();
  const round = catalogueId("round-table-6ft");
  firstTable = createPlacedItem(round, 0, 0);
  secondTable = createPlacedItem(round, 4, 0);
  const objects = [firstTable, secondTable].map((item) => placedItemToEditor(item, undefined));
  // An open layout, saved: nothing unsaved until the person types.
  useEditorStore.setState({
    objects, baseObjects: objects, isDirty: false, isOnline: true,
    configId: LAYOUT_ID, configRevision: 1, isPublicPreview: false,
  });
  useSelectionStore.getState().select(firstTable.id);
  // A save on its way stays on its way: the page it was sent from is going.
  vi.mocked(configApi.authBatchSave).mockReturnValue(new Promise(() => undefined));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  vi.mocked(configApi.authBatchSave).mockReset();
  vi.mocked(configApi.getConfig).mockReset();
  useLayoutTimelinePreviewStore.getState().clear();
  useSelectionStore.getState().clearSelection();
  useEditorStore.getState().reset();
  useAuthStore.getState().setUser(null);
  window.localStorage.clear();
});

describe("words in a dressing field when the person moves on without clicking out", () => {
  it("writes a chair style being typed to its own table when another piece is chosen, and the next table's field shows its own", () => {
    const { container } = render(<DockFixture />);
    fireEvent.change(chairField(container), { target: { value: "Gold ballroom" } });

    act(() => { useSelectionStore.getState().select(secondTable.id); });
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("Gold ballroom");
    expect(pieceOf(secondTable.id)?.chairStyle).toBeNull();
    expect(chairField(container).value).toBe("");
    expect(useEditorStore.getState().isDirty).toBe(true);

    // And back: each table keeps the words typed for it, and no other's.
    fireEvent.change(chairField(container), { target: { value: "House banquet" } });
    act(() => { useSelectionStore.getState().select(firstTable.id); });
    expect(pieceOf(secondTable.id)?.chairStyle).toBe("House banquet");
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("Gold ballroom");
    expect(chairField(container).value).toBe("Gold ballroom");
  });

  it("writes a centrepiece being typed when the selection is cleared and the panel closes", () => {
    const { container } = render(<DockFixture />);
    fireEvent.change(centrepieceField(container), { target: { value: "Low white florals" } });

    act(() => { useSelectionStore.getState().clearSelection(); });
    expect(container.querySelector("input")).toBeNull();
    expect(pieceOf(firstTable.id)?.centerpiece).toBe("Low white florals");
  });

  it("writes the dressing being typed when another lens takes the inspector and the panel leaves it", () => {
    const { container } = render(<DockFixture />);
    fireEvent.change(chairField(container), { target: { value: "House banquet" } });

    act(() => { useCockpitStore.getState().setMode("flow"); });
    expect(container.querySelector("input")).toBeNull();
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("House banquet");
  });
});

describe("words in a field when the person leaves the planner inside the app", () => {
  it("sends the note and the chair style still being typed in the save that goes as the planner unmounts", async () => {
    const view = render(<Planner />);
    fireEvent.change(noteField(view.container), { target: { value: "VIP, needs HDMI" } });
    fireEvent.change(chairField(view.container), { target: { value: "Gold ballroom" } });

    view.unmount();
    await settle();
    expect(theOneSave().firstTable).toMatchObject({ notes: "VIP, needs HDMI", chairStyle: "Gold ballroom" });
  });

  it("writes the note still in its pause when the browser steps back to another page", () => {
    const { container } = render(<DockFixture />);
    fireEvent.change(noteField(container), { target: { value: "Top table" } });

    act(() => { window.dispatchEvent(new PopStateEvent("popstate")); });
    expect(pieceOf(firstTable.id)?.notes).toBe("Top table");
    expect(useEditorStore.getState().isDirty).toBe(true);
  });
});

describe("words in a field when the tab is hidden or closed", () => {
  it("sends the note still in its 400 ms pause in the save that goes as the tab closes", async () => {
    vi.useFakeTimers();
    const { container } = render(<Planner />);
    fireEvent.change(noteField(container), { target: { value: "Bride's parents" } });

    pageHides();
    await settle();
    const save = theOneSave();
    expect(save.firstTable).toMatchObject({ notes: "Bride's parents" });
    expect(save.keepalive).toBe(true);
  });

  it("sends a chair style still in its field in the save that goes as the tab is hidden", async () => {
    const { container } = render(<Planner />);
    fireEvent.change(chairField(container), { target: { value: "Chiavari gold" } });

    setVisibility("hidden");
    await settle();
    const save = theOneSave();
    expect(save.firstTable).toMatchObject({ chairStyle: "Chiavari gold" });
    expect(save.keepalive).toBe(true);
  });

  it("sends a centrepiece still in its field in the save that goes as the tab closes", async () => {
    const { container } = render(<Planner />);
    fireEvent.change(centrepieceField(container), { target: { value: "Candelabra" } });

    pageHides();
    await settle();
    const save = theOneSave();
    expect(save.firstTable).toMatchObject({ centerpiece: "Candelabra" });
    expect(save.keepalive).toBe(true);
  });

  it("puts the note in the one save the tab sends as it closes when other work was already unsaved", async () => {
    // A piece moved a moment ago: the planner's own page-leave save has work
    // of its own to send, and it listened first. One request carries both.
    const { container } = render(<Planner />);
    act(() => {
      useEditorStore.setState({
        objects: useEditorStore.getState().objects.map((object) => (object.id === secondTable.id ? { ...object, positionX: object.positionX + 1 } : object)),
        isDirty: true,
      });
    });
    fireEvent.change(noteField(container), { target: { value: "Speakers' table" } });

    pageHides();
    await settle();
    const save = theOneSave();
    expect(save.firstTable).toMatchObject({ notes: "Speakers' table" });
    expect(save.keepalive).toBe(true);
  });

  it("asks for the save itself as the tab closes, so the words go when the planner's own page-leave save has nothing to send", async () => {
    // The panel alone, with no planner bridge listening: only the panel's own ask can send them.
    const { container } = render(<DockFixture />);
    fireEvent.change(noteField(container), { target: { value: "Gluten-free starter" } });

    pageHides();
    await settle();
    const save = theOneSave();
    expect(save.firstTable).toMatchObject({ notes: "Gluten-free starter" });
    expect(save.keepalive).toBe(true);
  });

  it("puts the note in the copy this device keeps as the tab closes, even with a piece held mid-drag", () => {
    // A guest plan, which this device keeps. While a piece is held, the layout
    // keeps its copy only when asked (as the page goes) and sends no save: the
    // note has to be in the layout before the planner's own page-leave
    // keeping hears the page go.
    useEditorStore.setState({
      isPublicPreview: true, notesIncluded: true,
      spaceId: "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4b11", venueId: "7a1c0e52-3f4b-4d2a-9c61-0b5e8d2f4b12",
    });
    const key = plannerDraftKeyFor(LAYOUT_ID, null);
    const { container } = render(<Planner />);
    const held = useEditorStore.getState().beginHistoryGesture();
    try {
      fireEvent.change(noteField(container), { target: { value: "Keep the aisle clear" } });

      pageHides();
      const kept = window.localStorage.getItem(key);
      expect(kept).not.toBeNull();
      const copy = JSON.parse(kept ?? "{}") as { readonly objects?: readonly { readonly id: string; readonly notes?: string }[] };
      expect(copy.objects?.find((object) => object.id === firstTable.id)?.notes).toBe("Keep the aisle clear");
    } finally {
      if (held !== null) useEditorStore.getState().endHistoryGesture(held);
      window.localStorage.removeItem(key);
    }
  });

  it("sends the words after a save already on its way as the tab closes, not in it: they are in the layout until then", async () => {
    const { container } = render(<Planner />);
    const save = await saveOnItsWay();
    fireEvent.change(noteField(container), { target: { value: "Top table" } });

    pageHides();
    await settle();
    expect(pieceOf(firstTable.id)?.notes).toBe("Top table");
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(savesSent()).toHaveLength(1);
    expect(savesSent()[0]?.firstTable).not.toMatchObject({ notes: "Top table" });

    // The page stayed long enough for that save to settle: the words go in the next.
    save.land();
    await settle();
    expect(savesSent()).toHaveLength(2);
    expect(savesSent()[1]?.firstTable).toMatchObject({ notes: "Top table" });
    expect(savesSent()[1]?.keepalive).toBe(true);
  });

  it("keeps the note in the layout but sends no request as the tab closes offline, where it could only fail", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { container } = render(<Planner />);
    act(() => { window.dispatchEvent(new Event("offline")); });
    fireEvent.change(noteField(container), { target: { value: "Nut-free" } });

    pageHides();
    await settle();
    expect(pieceOf(firstTable.id)?.notes).toBe("Nut-free");
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(savesSent()).toEqual([]);
  });

  it("asks for no save of its own as the tab hides when it wrote nothing, even with other work unsaved", async () => {
    // The panel alone: other work waits for the planner's own save, not the panel's.
    render(<DockFixture />);
    act(() => { useEditorStore.setState({ isDirty: true }); });

    setVisibility("hidden");
    pageHides();
    await settle();
    expect(savesSent()).toEqual([]);
  });

  it("writes nothing and sends nothing when nothing was typed, and nothing over a colleague's newer dressing", async () => {
    const opened = useEditorStore.getState().objects.map((object) => (object.id === firstTable.id ? { ...object, chairStyle: "Chiavari gold", centerpiece: "Low florals", notes: "Top table" } : object));
    useEditorStore.setState({ objects: opened, baseObjects: opened });
    const { container } = render(<Planner />);
    expect(chairField(container).value).toBe("Chiavari gold");

    // A colleague's save is adopted while the fields sit untouched.
    const state = useEditorStore.getState();
    const theirs = state.baseObjects.map((object) => (object.id === firstTable.id ? { ...object, chairStyle: "House banquet", centerpiece: "Candelabra" } : object));
    act(() => {
      expect(state.adoptServerConfiguration(serverCopy(2, theirs.map((object) => wireOf(object.id, object)))).status).toBe("adopted");
    });

    setVisibility("hidden");
    setVisibility("visible");
    pageHides();
    await settle();
    expect(savesSent()).toEqual([]);
    expect(useEditorStore.getState().isDirty).toBe(false);
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("House banquet");
    expect(pieceOf(firstTable.id)?.centerpiece).toBe("Candelabra");
    expect(pieceOf(firstTable.id)?.notes).toBe("Top table");
  });
});

/** Two tables set as one top table (one group), both selected, the first dressed: the panel is on the first. */
function groupedTopTable(): void {
  const grouped = useEditorStore.getState().objects.map((object) => ({
    ...object,
    groupId: TOP_TABLE_GROUP,
    ...(object.id === firstTable.id ? { chairStyle: "Chiavari gold", centerpiece: "Low florals" } : {}),
  }));
  useEditorStore.setState({ objects: grouped, baseObjects: grouped });
  useSelectionStore.getState().selectMultiple([firstTable.id, secondTable.id]);
}

/** A colleague's save is adopted: it dresses the first table and writes a note on the second, so the note, and the
 *  panel with it, moves to the second table in the same step. */
function colleagueSaves(first: { readonly chairStyle: string; readonly centerpiece: string }): void {
  const state = useEditorStore.getState();
  const theirs = state.baseObjects.map((object) => (object.id === firstTable.id
    ? { ...object, ...first }
    : object.id === secondTable.id ? { ...object, notes: "Speeches from here" } : object));
  act(() => {
    expect(state.adoptServerConfiguration(serverCopy(2, theirs.map((object) => wireOf(object.id, object)))).status).toBe("adopted");
  });
}

describe("dressing words being typed as a phase preview opens over the panel", () => {
  it("are written to their own table when the preview ends, though a save renamed it and another table was chosen meanwhile", async () => {
    const { container } = render(<DockFixture />);
    const save = await saveOnItsWay();
    fireEvent.change(chairField(container), { target: { value: "Gold ballroom" } });

    act(() => { useLayoutTimelinePreviewStore.getState().showPending("Reading phase"); });
    save.land();
    await settle();
    act(() => { useSelectionStore.getState().select(SAVED_SECOND); });
    expect(pieceOf(SAVED_FIRST)?.chairStyle).toBeNull();

    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(pieceOf(SAVED_FIRST)?.chairStyle).toBe("Gold ballroom");
    expect(pieceOf(SAVED_SECOND)?.chairStyle).toBeNull();
    expect(chairField(container).value).toBe("");
  });

  it("leave a colleague's newer centrepiece, adopted during the preview, as it is", () => {
    const dressed = useEditorStore.getState().objects.map((object) => (object.id === firstTable.id ? { ...object, chairStyle: "Chiavari gold", centerpiece: "Low florals" } : object));
    useEditorStore.setState({ objects: dressed, baseObjects: dressed });
    const { container } = render(<DockFixture />);
    fireEvent.change(chairField(container), { target: { value: "Gold ballroom" } });

    act(() => { useLayoutTimelinePreviewStore.getState().showPending("Reading phase"); });
    colleagueSaves({ chairStyle: "House banquet", centerpiece: "Candelabra" });
    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("Gold ballroom");
    expect(pieceOf(firstTable.id)?.centerpiece).toBe("Candelabra");
    expect(centrepieceField(container).value).toBe("Candelabra");
  });
});

describe("a new table given its id by a save in the same moment as the panel closes", () => {
  it("takes the chair style being typed under its new id", async () => {
    const { container } = render(<DockFixture />);
    const save = await saveOnItsWay();
    fireEvent.change(chairField(container), { target: { value: "Silver chiavari" } });

    await act(async () => {
      save.land();
      for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
      useSelectionStore.getState().clearSelection();
    });
    expect(container.querySelector("input")).toBeNull();
    expect(pieceOf(SAVED_FIRST)?.chairStyle).toBe("Silver chiavari");
  });
});

describe("words the person did not change are never written back as the panel leaves a table", () => {
  it("takes a chair style away on Undo after Esc closed the panel on it, with the table chosen again", () => {
    const { container } = render(<><PlannerKeys /><DockFixture /></>);
    const field = chairField(container);
    act(() => { field.focus(); });
    fireEvent.change(field, { target: { value: "Silver chiavari" } });

    // Esc in the field steps the selection back: the panel closes and the words are kept.
    press(field, { key: "Escape", code: "Escape" });
    expect(container.querySelector("input")).toBeNull();
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("Silver chiavari");

    act(() => { useSelectionStore.getState().select(firstTable.id); });
    expect(chairField(container).value).toBe("Silver chiavari");
    press(document.body, { key: "z", code: "KeyZ", ctrlKey: true });
    expect(pieceOf(firstTable.id)?.chairStyle).toBeNull();
    expect(canRedo(useEditorStore.getState().history)).toBe(true);
    expect(useEditorStore.getState().history.past).toHaveLength(0);
  });

  it("takes a chair style away on Undo, and brings it back on Redo, after another table was chosen while it was being typed", () => {
    const { container } = render(<DockFixture />);
    fireEvent.change(chairField(container), { target: { value: "Silver chiavari" } });
    act(() => { useSelectionStore.getState().select(secondTable.id); });
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("Silver chiavari");

    // The step was written with the second table selected, so Undo and Redo each choose it again.
    act(() => { useSelectionStore.getState().select(firstTable.id); });
    act(() => { useEditorStore.getState().undo(); });
    expect(pieceOf(firstTable.id)?.chairStyle).toBeNull();
    expect(canRedo(useEditorStore.getState().history)).toBe(true);

    act(() => { useSelectionStore.getState().select(firstTable.id); });
    expect(chairField(container).value).toBe("");
    act(() => { useEditorStore.getState().redo(); });
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("Silver chiavari");
    expect(useEditorStore.getState().history.past).toHaveLength(1);
  });

  it("takes the dressing of work restored on this device back on Undo, with a restored table chosen and nothing typed", async () => {
    useAuthStore.getState().setUser(PLANNER);
    const table = placedItemToEditor(createPlacedItem(catalogueId("round-table-6ft"), 0, 0, 0, null, 0, KEPT_TABLE_ID), undefined);
    const saved = serverCopy(2, [wireOf(KEPT_TABLE_ID, table)]);
    // The table was dressed and the tab closed before the save: this device kept the work.
    useEditorStore.setState({
      objects: [table], baseObjects: [table], isDirty: false, isOnline: true,
      configId: LAYOUT_ID, configRevision: 2, isPublicPreview: false, spaceId: saved.spaceId, venueId: saved.venueId,
    });
    useEditorStore.getState().setObjectDressing(KEPT_TABLE_ID, { chairStyle: "Gold ballroom", centerpiece: "Candelabra" });
    expect(useEditorStore.getState().keptOnDevice).toBe(true);
    useEditorStore.getState().reset();

    // The layout opens again and restores that work as one undo step back to the saved layout.
    vi.mocked(configApi.getConfig).mockResolvedValue(saved);
    await act(async () => { await useEditorStore.getState().loadConfiguration(LAYOUT_ID, true); });
    expect(useEditorStore.getState().restoredFromDevice).not.toBeNull();
    useSelectionStore.getState().select(KEPT_TABLE_ID);
    const { container } = render(<DockFixture />);
    expect(chairField(container).value).toBe("Gold ballroom");

    act(() => { useEditorStore.getState().undo(); });
    expect(pieceOf(KEPT_TABLE_ID)?.chairStyle).toBeNull();
    expect(pieceOf(KEPT_TABLE_ID)?.centerpiece).toBeNull();
    expect(canRedo(useEditorStore.getState().history)).toBe(true);
  });

  it("leaves a colleague's newer chair style and centrepiece when their save also moves the panel to another table of the group", () => {
    groupedTopTable();
    const { container } = render(<Planner />);
    expect(chairField(container).value).toBe("Chiavari gold");

    colleagueSaves({ chairStyle: "House banquet", centerpiece: "Candelabra" });
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("House banquet");
    expect(pieceOf(firstTable.id)?.centerpiece).toBe("Candelabra");
    expect(useEditorStore.getState().isDirty).toBe(false);
    expect(chairField(container).value).toBe("");
  });

  it("writes nothing when the words being typed are what a colleague's save has just put there as the panel moves", () => {
    groupedTopTable();
    const { container } = render(<DockFixture />);
    fireEvent.change(chairField(container), { target: { value: "House banquet" } });

    colleagueSaves({ chairStyle: "House banquet", centerpiece: "Low florals" });
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("House banquet");
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it("still writes the words being typed when a colleague's save moves the panel to another table of the group", () => {
    groupedTopTable();
    const { container } = render(<DockFixture />);
    fireEvent.change(chairField(container), { target: { value: "Gold ballroom" } });

    // As on blur: words being typed are the person's own and are written, over the newer saved words.
    colleagueSaves({ chairStyle: "House banquet", centerpiece: "Low florals" });
    expect(pieceOf(firstTable.id)?.chairStyle).toBe("Gold ballroom");
    expect(useEditorStore.getState().isDirty).toBe(true);
  });
});
