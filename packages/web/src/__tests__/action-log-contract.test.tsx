import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// ---------------------------------------------------------------------------
// The action log's contract with the API. Every kind of action the planner
// writes (lib/action-log-intents.ts) is made here by the planner's own
// builders, at the sizes a real plan reaches, flushed by the planner's own
// sender, and parsed exactly as the API parses it: the JSON body the browser
// sends, through ActionLogBatchSchema from @omnitwin/types, the schema
// POST /configurations/:configId/actions runs before anything else.
// ---------------------------------------------------------------------------

const { sent, refusals } = vi.hoisted(() => ({
  sent: [] as { readonly configId: string; readonly body: string }[],
  refusals: [] as string[],
}));

vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
vi.mock("../api/configurations.js", () => ({
  getConfig: vi.fn(),
  getPublicConfig: vi.fn(),
  createPublicConfig: vi.fn(),
  publicBatchSave: vi.fn(),
  authBatchSave: vi.fn(),
  updatePublicThumbnail: vi.fn(),
  claimConfig: vi.fn(),
  patchConfigMetadata: vi.fn(),
  submitGuestEnquiry: vi.fn(),
}));
vi.mock("../api/spaces.js", () => ({
  listVenues: vi.fn(),
  listSpaces: vi.fn(),
  getSpace: vi.fn(),
}));
// The browser's request, answered as the API answers it: the same body, the
// same schema, refused with the API's words when the schema refuses it.
vi.mock("../api/action-log.js", async () => {
  const { ActionLogBatchSchema } = await import("@omnitwin/types");
  return {
    getActionLog: vi.fn(),
    postActionBatch: vi.fn((configId: string, batch: unknown) => {
      const body = JSON.stringify(batch);
      sent.push({ configId, body });
      const parsed = ActionLogBatchSchema.safeParse(JSON.parse(body));
      if (!parsed.success) {
        const sizes = (batch as { readonly actions: readonly unknown[] }).actions.map((action) => JSON.stringify(action).length);
        refusals.push(`${parsed.error.issues.map((issue) => issue.message).join("; ")} (action sizes ${sizes.join(", ")})`);
        return Promise.reject(new Error("Invalid action batch"));
      }
      return Promise.resolve({ accepted: parsed.data.actions.length, duplicates: 0 });
    }),
  };
});

const React = await import("react");
const { render, cleanup } = await import("@testing-library/react");
const { ACTION_LOG_MAX_REQUEST_BYTES, emptyEventInstructions } = await import("@omnitwin/types");
const { useEditorStore, beginActionLogForConfig, closeLayout } = await import("../stores/editor-store.js");
const { usePlacementStore } = await import("../stores/placement-store.js");
const { useRoomDimensionsStore } = await import("../stores/room-dimensions-store.js");
const { useActionLogStore, MAX_ACTION_LOG_ENTRIES } = await import("../stores/action-log-store.js");
const { flushActionLog } = await import("../stores/action-log-sync.js");
const { logPlannerAction, plannerActionContext } = await import("../stores/planner-action-log.js");
const { useMarkupStore } = await import("../stores/markup-store.js");
const { useLightingRigStore } = await import("../stores/lighting-rig-store.js");
const { postActionBatch } = await import("../api/action-log.js");
const { EditorBridge, __resetEditorBridgeMountCountForTests } = await import("../components/editor/EditorBridge.js");
const { getCatalogueItemBySlug } = await import("../lib/catalogue.js");
const { DEFAULT_PLANNER_ROUND_TABLE_SLUG, plannerChairSlug } = await import("../lib/furniture-defaults.js");
const { banquetSeatsPerTable } = await import("../lib/table-group.js");
const { grandHallExits } = await import("../lib/auto-fill.js");
const { GRAND_HALL_RENDER_DIMENSIONS } = await import("../constants/scale.js");
const { setPlannerFeaturesForTesting } = await import("../lib/planner-features.js");
const { planRestore } = await import("../lib/time-machine.js");
const { LAYOUT_RESTORE_INTENT, PLANNER_ACTION_INTENTS } = await import("../lib/action-log-intents.js");

function tick(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, 0); });
}

/** "Lay out" for this many guests, as the prompt's button does it for rounds. */
function layOutRounds(guests: number): number {
  const table = getCatalogueItemBySlug(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
  if (table === undefined) throw new Error("no round table in the catalogue");
  const plan = usePlacementStore.getState().autoArrangeBanquet(table.id, guests, banquetSeatsPerTable(table), grandHallExits());
  if (plan === null) throw new Error(`Lay out placed nothing for ${String(guests)} guests`);
  return usePlacementStore.getState().placedItems.length;
}

/** A pointer's path across the floor, as raycasts give it: full-precision
 *  coordinates, each step farther than the markup store's minimum. */
function pointerPath(points: number, seed: number): readonly { readonly x: number; readonly z: number }[] {
  return Array.from({ length: points }, (_, i) => ({
    x: -9 + ((i * 0.0731 + seed * 1.37) % 18) + Math.sin(i * 0.37 + seed) * 0.0123456789,
    z: -4 + ((seed * 0.613 + Math.cos(i * 0.11) * 3.9) % 8) + i * 1e-7,
  }));
}

function drawStroke(points: number, seed: number): void {
  const markup = useMarkupStore.getState();
  const path = pointerPath(points, seed);
  const first = path[0];
  if (first === undefined) return;
  markup.beginStroke(first);
  for (const point of path.slice(1)) useMarkupStore.getState().appendPoint(point);
  useMarkupStore.getState().commitStroke();
}

const LONG_NOTE = "Guests arrive through the main door; the hearing loop covers the front rows. ";

/** Sends the open log's unsent tail through the planner's sender, as every save does. */
async function flushOpenLog(): Promise<void> {
  await flushActionLog({ revision: 4, post: postActionBatch });
}

function bodyBytes(body: string): number {
  return new TextEncoder().encode(body).length;
}

beforeEach(() => {
  localStorage.clear();
  sent.length = 0;
  refusals.length = 0;
  useEditorStore.getState().reset();
  usePlacementStore.setState({ placedItems: [] });
  useRoomDimensionsStore.setState({ dimensions: GRAND_HALL_RENDER_DIMENSIONS });
  useActionLogStore.getState().reset();
  useMarkupStore.setState({ active: false, strokes: [], draftStroke: null, nextStrokeIndex: 1, clearedStrokes: null });
  useLightingRigStore.getState().startNewLayout();
  __resetEditorBridgeMountCountForTests();
  setPlannerFeaturesForTesting(null);
});

afterEach(() => {
  cleanup();
  setPlannerFeaturesForTesting(null);
});

describe("the action log's contract with the API", () => {
  it("records Lay out for 90 guests on a new draft: the batch the planner sends is accepted whole", async () => {
    const configId = "00000000-0000-4000-8000-0000000000c0";
    useEditorStore.setState({ configId, configRevision: 2, isPublicPreview: false });
    beginActionLogForConfig(configId);
    const { unmount } = render(React.createElement(EditorBridge));

    expect(layOutRounds(90)).toBe(99);
    await tick();
    expect(useEditorStore.getState().history.past.at(-1)?.label).toBe("Place 99 items");

    // Leaving the layout seals the gesture and sends the log's tail, as a save does.
    closeLayout();
    await vi.waitFor(() => { expect(sent.length).toBeGreaterThan(0); });
    await tick();

    expect(refusals).toEqual([]);
    const intents = sent.flatMap((request) => (JSON.parse(request.body) as { readonly actions: readonly { readonly intent: string }[] }).actions.map((action) => action.intent));
    expect(intents).toEqual(["object.place"]);
    unmount();
  });

  it("accepts one of every kind the planner writes, built by its own builders at the sizes a real plan reaches", async () => {
    const run = await recordOneOfEveryKind("00000000-0000-4000-8000-0000000000c1");
    expect(refusals).toEqual([]);
    expect(run.sentCount).toBe(run.entries);
    expect(run.setAside).toEqual([]);
    expect(run.foldedFirst).toBe("log.summarized");

    // Every listed kind was made and sent: a kind added to the list without a
    // case here fails this line.
    const intents = new Set(sentActions().map((action) => action.intent));
    expect([...PLANNER_ACTION_INTENTS].filter((intent) => !intents.has(intent))).toEqual([]);
    expect([...intents].filter((intent) => !(PLANNER_ACTION_INTENTS as readonly string[]).includes(intent))).toEqual([]);
    // Each request fits the body the API takes, and nothing was set aside.
    expect(sent.map((request) => bodyBytes(request.body)).filter((bytes) => bytes > ACTION_LOG_MAX_REQUEST_BYTES)).toEqual([]);
    expect(useActionLogStore.getState().setAside).toEqual([]);
  });

  it("records a placed piece only under kinds the nightly note retention pass clears", async () => {
    // A note on one piece ("Table 5, seat 4: severe peanut allergy") is health
    // information with a removal date. The nightly retention pass removes it
    // from every copy, the change record's included, and finds the record's
    // copies by their kind: a kind starting "object." or "layout.restore"
    // (the API's services/piece-note-retention.ts). A kind that can carry a
    // piece and is not one of those would keep the note past its date, so a
    // new kind that carries pieces fails here until someone decides how its
    // copies are cleared.
    await recordOneOfEveryKind("00000000-0000-4000-8000-0000000000c3");
    const actions = sentActions();

    // Every kind the planner lists was made, so every one is judged below.
    const made = new Set(actions.map((action) => action.intent));
    expect([...PLANNER_ACTION_INTENTS].filter((intent) => !made.has(intent))).toEqual([]);

    const carrying = [...new Set(actions
      .filter((action) => holdsPiece(action.payload) || holdsPiece(action.inverse))
      .map((action) => action.intent))].sort();
    expect(carrying.filter((intent) => !clearedByNoteRetention(intent))).toEqual([]);
    // The test sees pieces where they are: every gesture kind and the restore.
    expect(carrying).toEqual(expect.arrayContaining(["layout.restore", "object.batch", "object.place", "object.remove", "object.update"]));
    expect(actions.some((action) => action.intent === LAYOUT_RESTORE_INTENT && JSON.stringify(action.payload).includes(PIECE_NOTE))).toBe(true);
  });
});

/** A piece's note, as a planner writes one. */
const PIECE_NOTE = "Table 5, seat 4: severe peanut allergy";

/** The kinds whose stored copies the nightly note retention pass clears, as
 *  the server matches them: by these literal names, so renaming a kind on
 *  this side takes it out of the pass. */
function clearedByNoteRetention(intent: string): boolean {
  return intent.startsWith("object.") || intent === "layout.restore";
}

/** Whether a stored payload or inverse holds a placed piece: a whole piece
 *  (it names its asset) or a piece's note. Both come from a parsed request
 *  body, so each is JSON (an inverse may be null) and serializes to text. */
function holdsPiece(value: unknown): boolean {
  const text = JSON.stringify(value);
  return text.includes("\"assetDefinitionId\"") || text.includes(PIECE_NOTE);
}

/** Every action the planner's sender sent, in order. */
function sentActions(): readonly { readonly intent: string; readonly payload: unknown; readonly inverse: unknown }[] {
  return sent.flatMap((request) => (JSON.parse(request.body) as { readonly actions: readonly { readonly intent: string; readonly payload: unknown; readonly inverse: unknown }[] }).actions);
}

/** One action of every kind the planner writes, made by its own builders at
 *  the sizes a real plan reaches, with a note on one piece, and sent by its
 *  own sender. Returns the open log as it stood after the first send, and
 *  the first kind of the log that overflowed. */
async function recordOneOfEveryKind(configId: string): Promise<{
  readonly sentCount: number;
  readonly entries: number;
  readonly setAside: readonly unknown[];
  readonly foldedFirst: string | undefined;
}> {
  useEditorStore.setState({ configId, configRevision: 3, isPublicPreview: false });
  beginActionLogForConfig(configId);
  const { unmount } = render(React.createElement(EditorBridge));

  // The undo timeline's kinds, from real layout work in the Grand Hall.
  layOutRounds(90); // object.place: 9 rounds and 90 chairs
  await tick();
  // A note on one piece (object.update), so the gestures and the restore below carry it.
  const noted = useEditorStore.getState().objects[0];
  if (noted === undefined) throw new Error("nothing laid out");
  useEditorStore.getState().setObjectNotes(noted.id, PIECE_NOTE);
  await tick();
  const laidOut = useEditorStore.getState().objects.map((object) => ({ ...Object.fromEntries(Object.entries(object)), id: object.id }));
  const firstTable = usePlacementStore.getState().placedItems[0];
  if (firstTable === undefined) throw new Error("nothing laid out");
  usePlacementStore.getState().moveItem(firstTable.id, firstTable.x + 0.75, firstTable.z - 0.5); // object.update
  await tick();
  const chair = getCatalogueItemBySlug(plannerChairSlug(null));
  if (chair === undefined) throw new Error("no planner chair in the catalogue");
  usePlacementStore.getState().autoArrangeTheatre(chair.id, 250); // object.batch: the rounds become rows
  await tick();
  layOutRounds(220); // object.batch: the rows become the room's most rounds
  await tick();
  usePlacementStore.getState().clearAll(); // object.remove: the whole floor
  await tick();
  useEditorStore.getState().undo(); // history.undo
  await tick();
  useEditorStore.getState().redo(); // history.redo
  await tick();

  // A restore the time machine builds: the room back to the first layout.
  const current = useEditorStore.getState().objects.map((object) => ({ ...Object.fromEntries(Object.entries(object)), id: object.id }));
  const restore = planRestore(current, laidOut, plannerActionContext(), { targetOrdinal: 1 });
  if (restore === null) throw new Error("the restore planned nothing");
  useActionLogStore.getState().append(restore); // layout.restore

  // Markup: a long stroke at the store's longest, a drawing, its undo, a Clear and its undo.
  useMarkupStore.getState().setActive(true);
  drawStroke(900, 1); // markup.draw
  for (let stroke = 2; stroke <= 24; stroke += 1) drawStroke(300, stroke);
  useMarkupStore.getState().undoStroke(); // markup.erase
  useMarkupStore.getState().clearStrokes(); // markup.clear: every stroke in its inverse
  useMarkupStore.getState().undoStroke(); // markup.restore

  // The lighting rig, every change it records.
  const rig = useLightingRigStore.getState();
  rig.setCount("profile", 12); // lighting.rig.set-count
  const spot = { manufacturer: "Test Only Lights", name: "Spot 700", family: "spot" as const, channels: 24, weightKg: 18.5, modeName: "Standard 24ch" };
  const wash = { manufacturer: "Test Only Lights", name: "Wash 400", family: "wash" as const, channels: 16, weightKg: 9.2, modeName: "Basic" };
  rig.addImportedFixture(spot, 4); // lighting.rig.import-fixture
  rig.addImportedFixture(spot, 2);
  rig.addImportedFixture(wash, 6);
  const [spotId, washId] = useLightingRigStore.getState().imported.map((fixture) => fixture.id);
  if (spotId === undefined || washId === undefined) throw new Error("fixtures not imported");
  useLightingRigStore.getState().setImportedCount(spotId, 8); // lighting.rig.set-imported-count
  useLightingRigStore.getState().setImportedCount(washId, 0); // lighting.rig.remove-fixture
  useLightingRigStore.getState().removeImportedFixture(spotId);
  useLightingRigStore.getState().reset(); // lighting.rig.reset
  useLightingRigStore.getState().setCount("wash", 20);
  useLightingRigStore.getState().clear(); // lighting.rig.clear

  // Event details at the instructions' longest, as the panel records a save.
  const instructions = {
    ...emptyEventInstructions(),
    specialInstructions: LONG_NOTE.repeat(40).slice(0, 4000),
    accessNotes: LONG_NOTE.repeat(16).slice(0, 1500),
  };
  logPlannerAction({
    intent: "event.details.update",
    tool: "event-details",
    payload: { instructions },
    inverse: { instructions: emptyEventInstructions() },
  });

  await flushOpenLog();
  const written = useActionLogStore.getState();
  const first = { sentCount: written.sentCount, entries: written.entries.length, setAside: written.setAside };

  // A full log folds its oldest entries into one summary (log.summarized).
  const foldConfig = "00000000-0000-4000-8000-0000000000c2";
  useActionLogStore.getState().beginLog(foldConfig);
  for (let n = 0; n <= MAX_ACTION_LOG_ENTRIES; n += 1) {
    useLightingRigStore.getState().setCount("par", n % 2 === 0 ? 4 : 6);
  }
  const foldedFirst = useActionLogStore.getState().entries[0]?.intent;
  await flushOpenLog();
  unmount();
  return { ...first, foldedFirst };
}
