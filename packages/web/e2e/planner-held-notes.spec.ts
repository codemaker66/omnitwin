import { expect, test, type Locator, type Page } from "@playwright/test";
import { HELD_PIECE_OMITTED_SENTENCE, PlannerSaveServer, SAVE_GRAND_HALL, signInAs, type SeedUser } from "./support/planner-save-server.js";

// ---------------------------------------------------------------------------
// E2E: a table holding a note this browser is not shown (review of #388).
//
// A guest plan's notes go only to the browser that made it; any other reader
// is told which pieces hold one and nothing of what they say. Such a piece is
// never destroyed from here: Delete leaves it and says so, "Keep mine" over a
// newer version keeps a table someone has since written a note on, and Undo
// will not take away a table that has come to hold one. A save the server
// refuses for leaving such a piece out says the server's sentence and offers
// no Retry; and a table holding the person's own note still goes when they
// remove it, in the two saves the planner makes for that.
//
// Where the person reads it: today's chrome (v1) shows the planner's
// placement notice under the room. "Keep mine" is offered only by the new
// chrome's slate (v2), and only to someone signed in; the new chrome shows the
// same line in its receipt above the dock (the release lead's ruling of 22
// November 2026 on #388's merge with master), and it is read there, once on
// the page, a line standing when the chrome arrives included.
//
// Edits go through the planner's own stores and commands, by importing the
// modules Vite serves to the app (one module instance per URL), as
// planner-work-survives.spec.ts does. The plan lives in an in-memory server
// given the API's rules for held notes.
// ---------------------------------------------------------------------------

interface StoreApi<S> { getState(): S }
interface EditorObjectLike { readonly id: string; readonly positionX: number }
interface EditorStateLike {
  readonly configId: string | null;
  readonly objects: readonly EditorObjectLike[];
  readonly history: { readonly past: readonly unknown[] };
  saveToServer(isAuthenticated?: boolean): Promise<boolean>;
  beginHistoryGesture(): symbol | null;
  endHistoryGesture(token: symbol): void;
  updateObject(id: string, patch: { positionX: number }): void;
  setObjectNotes(id: string, notes: string): void;
  undo(): void;
}
interface EditorModule { readonly useEditorStore: StoreApi<EditorStateLike> }
interface SelectionModule { readonly useSelectionStore: StoreApi<{ selectMultiple(ids: readonly string[]): void }> }
interface KeymapModule {
  removeSelection(): boolean;
  copySelection(): boolean;
  pasteAt(at: { readonly x: number; readonly z: number } | null): boolean;
}
interface NoticeModule { readonly usePlacementNoticeStore: StoreApi<{ readonly notice: { readonly text: string } | null }> }
interface NotesModule { heldNoteIds(state: EditorStateLike): ReadonlySet<string> }
interface BridgeModule { setAutoSaveDelayOverride(delayMs: number | null): void }
interface PlacementModule { readonly usePlacementStore: StoreApi<{ readonly placedItems: readonly { readonly id: string }[] }> }

const PLAN = "e2e-held-notes-plan";
const TABLE_1 = `${PLAN}-table-1`;
const TABLE_2 = `${PLAN}-table-2`;
const THEIR_NOTE = "TEST ONLY nut allergy, seat by the door";
const MY_NOTE = "TEST ONLY by the window";
/** Signed in and off the venue's floor: a guest plan reaches them by the public route, without its notes. */
const CLIENT: SeedUser = {
  id: "00000000-0000-4000-8000-000000007101",
  email: "client@fixture.test",
  role: "client",
  platformRole: "none",
  venueId: null,
  name: "Fixture Client",
};

test.describe.configure({ timeout: 120_000 });

/** A guest's plan, made in another browser: Table 1 and Table 2, in the Grand Hall. */
function guestPlan(): PlannerSaveServer {
  const server = new PlannerSaveServer();
  server.seedLayout({ id: PLAN, spaceId: SAVE_GRAND_HALL.id, userId: "maker", name: "TEST ONLY guest plan", tablesAtX: [5, 9] });
  const layout = server.layout(PLAN);
  if (layout === undefined) throw new Error("no plan");
  layout.isPublicPreview = true;
  layout.userId = null;
  layout.objects = layout.objects.map((object, index) => ({ ...object, metadata: { ...object.metadata, displayLabel: `Table ${String(index + 1)}` } }));
  server.previewsOffTheFloor = true;
  return server;
}

/** Someone with the plan's notes writes one on this row: a newer version. */
function theyWriteANoteOn(server: PlannerSaveServer, rowId: string): void {
  const layout = server.layout(PLAN);
  if (layout === undefined) throw new Error("no plan");
  server.heldNotes.set(rowId, THEIR_NOTE);
  layout.revision += 1;
  layout.updatedAt = new Date().toISOString();
}

function storedIds(server: PlannerSaveServer): readonly string[] {
  return server.layout(PLAN)?.objects.map((object) => object.id) ?? [];
}

/**
 * Open the plan, wait until the planner holds it, and leave saving to the
 * spec. The commands act on the scene's pieces, which the scene bridge copies
 * from the editor's document after it loads, so it waits for those too.
 */
async function openPlan(page: Page, chrome: "v1" | "v2"): Promise<void> {
  await page.goto(`/plan/${PLAN}?chrome=${chrome}`);
  await expect.poll(() => page.evaluate(async (id) => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    const placement = await import("/src/stores/placement-store.ts") as PlacementModule;
    const state = editor.useEditorStore.getState();
    const placed = new Set(placement.usePlacementStore.getState().placedItems.map((piece) => piece.id));
    return state.configId === id && state.objects.length > 0 && state.objects.every((object) => placed.has(object.id));
  }, PLAN), { timeout: 60_000 }).toBe(true);
  await page.evaluate(async () => {
    const bridge = await import("/src/components/editor/EditorBridge.tsx") as BridgeModule;
    bridge.setAutoSaveDelayOverride(600_000);
  });
}

async function pieceIds(page: Page): Promise<readonly string[]> {
  return page.evaluate(async () => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    return editor.useEditorStore.getState().objects.map((object) => object.id);
  });
}

async function heldIds(page: Page): Promise<readonly string[]> {
  return page.evaluate(async () => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    const notes = await import("/src/lib/guest-plan-notes.ts") as NotesModule;
    return [...notes.heldNoteIds(editor.useEditorStore.getState())].sort();
  });
}

async function tableX(page: Page, id: string): Promise<number | null> {
  return page.evaluate(async (tableId) => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    return editor.useEditorStore.getState().objects.find((object) => object.id === tableId)?.positionX ?? null;
  }, id);
}

async function undoSteps(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    return editor.useEditorStore.getState().history.past.length;
  });
}

/** The line the new chrome shows above its dock, in its receipt. */
function lineAboveTheDock(page: Page): Locator {
  return page.locator("[data-pc-zone='above-dock'] .pc-receipt .pc-receipt__text");
}

/** The planner's placement notice store: what any chrome would show. */
async function noticeLine(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const notices = await import("/src/stores/placement-notice-store.ts") as NoticeModule;
    return notices.usePlacementNoticeStore.getState().notice?.text ?? null;
  });
}

/** Selects these pieces and runs a selection command, as its key does. */
async function onSelection(page: Page, ids: readonly string[], command: "removeSelection" | "copySelection"): Promise<boolean> {
  return page.evaluate(async ({ selected, name }) => {
    const selection = await import("/src/stores/selection-store.ts") as SelectionModule;
    const keymap = await import("/src/lib/planner-keymap.ts") as KeymapModule;
    selection.useSelectionStore.getState().selectMultiple(selected);
    return keymap[name]();
  }, { selected: ids, name: command });
}

/** Pastes the copied pieces at the middle of the room. */
async function pasteInTheMiddle(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const keymap = await import("/src/lib/planner-keymap.ts") as KeymapModule;
    return keymap.pasteAt({ x: 0, z: 0 });
  });
}

/** The move a drag ends in: one gesture, released. */
async function moveTable(page: Page, id: string, x: number): Promise<void> {
  await page.evaluate(async ({ tableId, to }) => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    const state = editor.useEditorStore.getState();
    const token = state.beginHistoryGesture();
    state.updateObject(tableId, { positionX: to });
    if (token !== null) editor.useEditorStore.getState().endHistoryGesture(token);
  }, { tableId: id, to: x });
}

async function saveByHand(page: Page, signedIn: boolean): Promise<boolean> {
  return page.evaluate(async (authenticated) => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    return editor.useEditorStore.getState().saveToServer(authenticated);
  }, signedIn);
}

async function undo(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    editor.useEditorStore.getState().undo();
  });
}

/** Writes a note on a piece, as its note field does. */
async function writeNote(page: Page, id: string, note: string): Promise<void> {
  await page.evaluate(async ({ pieceId, words }) => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    editor.useEditorStore.getState().setObjectNotes(pieceId, words);
  }, { pieceId: id, words: note });
}

test("v1: Delete leaves a table holding a note this browser is not shown, and the notice under the room names it", async ({ page }) => {
  const server = guestPlan();
  server.heldNotes.set(TABLE_1, THEIR_NOTE);
  await server.attach(page);
  await openPlan(page, "v1");
  expect(await heldIds(page)).toEqual([TABLE_1]);

  await onSelection(page, [TABLE_1], "removeSelection");
  await expect(page.getByTestId("placement-notice")).toHaveText("Nothing was removed: Table 1 has a note that cannot be shown here.");
  expect(await pieceIds(page)).toContain(TABLE_1);

  // Table 2 holds none, and goes as asked.
  await onSelection(page, [TABLE_2], "removeSelection");
  await expect.poll(() => pieceIds(page), { timeout: 10_000 }).toEqual([TABLE_1]);
});

test("v1: a save refused for leaving out a table holding a note says the server's sentence, and offers no Retry", async ({ page }) => {
  const server = guestPlan();
  await server.attach(page);
  await openPlan(page, "v1");

  // Table 2 holds no note this browser knows of, so it goes as asked.
  await onSelection(page, [TABLE_2], "removeSelection");
  await expect.poll(() => pieceIds(page), { timeout: 10_000 }).toEqual([TABLE_1]);
  // Meanwhile the server has come to hold a note on it, by a write that left the plan's revision as it
  // was: this browser's copy does not mark it, so only the server can refuse the save that leaves it out.
  server.heldNotes.set(TABLE_2, THEIR_NOTE);
  const savesBefore = server.saves.length;

  expect(await saveByHand(page, false)).toBe(false);

  // #389's own words (public-configs.ts HELD_PIECE_OMITTED_REFUSAL), in full: the description must match the whole of it.
  const sentence = HELD_PIECE_OMITTED_SENTENCE;
  await expect(page.getByRole("status").filter({ hasText: sentence }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /retry/iu })).toHaveCount(0);
  await expect(page.getByText(/press Retry|will try again|Couldn't save/u)).toHaveCount(0);
  // The header's Save button keeps its name, and the sentence describes it.
  await expect(page.locator(".reference-save")).toHaveAccessibleName("Save layout");
  await expect(page.locator(".reference-save")).toHaveAccessibleDescription(sentence);
  // Nothing was stored: Table 2 and its note are on the server as they were.
  expect(server.saves.length).toBe(savesBefore);
  expect(storedIds(server)).toContain(TABLE_2);
  expect(server.heldNotes.get(TABLE_2)).toBe(THEIR_NOTE);
});

test("v1: a table holding the person's own note goes when they remove it, in the two saves the planner makes for that", async ({ page }) => {
  const server = guestPlan();
  await server.attach(page);
  await openPlan(page, "v1");

  // The person writes a note on Table 2 here, and the save confirms it to this browser.
  await writeNote(page, TABLE_2, MY_NOTE);
  expect(await saveByHand(page, false)).toBe(true);
  expect(server.heldNotes.get(TABLE_2)).toBe(MY_NOTE);
  expect(await heldIds(page)).toEqual([]);

  // They remove Table 2. The server cannot tell their note from one kept from them, and refuses a save
  // that leaves out a piece holding a note: the planner clears the note by name first, then removes the piece.
  await onSelection(page, [TABLE_2], "removeSelection");
  await expect.poll(() => pieceIds(page), { timeout: 10_000 }).toEqual([TABLE_1]);
  const savesBefore = server.saves.length;
  expect(await saveByHand(page, false)).toBe(true);

  expect(server.saves.slice(savesBefore).map((save) => save.objectCount)).toEqual([2, 1]);
  expect(storedIds(server)).toEqual([TABLE_1]);
  expect(server.heldNotes.has(TABLE_2)).toBe(false);
  expect(await pieceIds(page)).toEqual([TABLE_1]);
  // The removal is told of, in the planner's own words, for as long as its line stands; and nothing is said of the note:
  // the table went, as asked, and nothing stayed. Whether the line still stands by now depends on the time the saves took.
  const said = await noticeLine(page);
  expect(said === null || said === "Removed Table 2").toBe(true);
  await expect(page.getByTestId("placement-notice").filter({ hasText: /note|stayed|Nothing was removed/u })).toHaveCount(0);
});

test("v2: Keep mine over a newer version keeps a table someone has since written a note on", async ({ page }) => {
  const server = guestPlan();
  await server.attach(page);
  await signInAs(page, CLIENT);
  await openPlan(page, "v2");
  expect(await heldIds(page)).toEqual([]);

  // Table 2 holds no note yet, so it goes as asked; meanwhile someone writes one on it.
  // The scene bridge carries the removal into the editor's document.
  await onSelection(page, [TABLE_2], "removeSelection");
  await expect.poll(() => pieceIds(page), { timeout: 10_000 }).toEqual([TABLE_1]);
  theyWriteANoteOn(server, TABLE_2);

  // The save meets the newer version, and the slate offers the choice.
  expect(await saveByHand(page, true)).toBe(false);
  await page.getByRole("button", { name: "Keep mine" }).first().click();

  // Said where the person reads it, above the dock, and only there.
  const stayed = "Table 2 stayed where it is, because it has a note that cannot be shown here.";
  await expect(lineAboveTheDock(page)).toHaveText(stayed);
  await expect(page.getByText(stayed, { exact: true })).toHaveCount(1);
  await expect.poll(() => server.layout(PLAN)?.revision, { timeout: 15_000 }).toBe(3);
  // The server has it before the page has heard so, and until then the page makes no other save.
  await expect(page.locator(".pc-slate__status")).toHaveText("Saved");
  expect(storedIds(server)).toContain(TABLE_2);
  expect(server.heldNotes.get(TABLE_2)).toBe(THEIR_NOTE);
  expect(await pieceIds(page)).toEqual(expect.arrayContaining([TABLE_1, TABLE_2]));
  expect(await heldIds(page)).toEqual([TABLE_2]);

  // Table 1 holds no note this browser knows of, so it goes; meanwhile the server comes to hold one on it, by a
  // write that leaves the revision as it was, and refuses the save that leaves it out. The reload its sentence
  // asks for puts Table 1 back as the page opens, and the new chrome, arriving after, says so.
  await onSelection(page, [TABLE_1], "removeSelection");
  await expect.poll(() => pieceIds(page), { timeout: 10_000 }).toEqual([TABLE_2]);
  server.heldNotes.set(TABLE_1, THEIR_NOTE);
  expect(await saveByHand(page, true)).toBe(false);
  await openPlan(page, "v2");
  const stayedOnReload = "Table 1 stayed where it is, because it has a note that cannot be shown here.";
  await expect(lineAboveTheDock(page)).toHaveText(stayedOnReload);
  await expect(page.getByText(stayedOnReload, { exact: true })).toHaveCount(1);
  expect(await pieceIds(page)).toEqual(expect.arrayContaining([TABLE_1, TABLE_2]));
  expect(storedIds(server)).toContain(TABLE_1);
  expect(server.heldNotes.get(TABLE_1)).toBe(THEIR_NOTE);
});

test("v2: Undo will not take away a table that has come to hold a note this browser is not shown", async ({ page }) => {
  const server = guestPlan();
  await server.attach(page);
  await signInAs(page, CLIENT);
  await openPlan(page, "v2");

  // The person sets a copy of Table 1 down in the middle of the room, and it saves.
  expect(await onSelection(page, [TABLE_1], "copySelection")).toBe(true);
  expect(await pasteInTheMiddle(page)).toBe(true);
  await expect.poll(async () => (await pieceIds(page)).length, { timeout: 10_000 }).toBe(3);
  expect(await saveByHand(page, true)).toBe(true);
  const copy = (await pieceIds(page)).find((id) => id !== TABLE_1 && id !== TABLE_2);
  if (copy === undefined) throw new Error("no copy was set down");
  expect(storedIds(server)).toContain(copy);

  // Someone writes a note on the copy; the person's next save meets that version, and they keep theirs.
  theyWriteANoteOn(server, copy);
  await moveTable(page, TABLE_2, 8);
  expect(await saveByHand(page, true)).toBe(false);
  await page.getByRole("button", { name: "Keep mine" }).first().click();
  await expect.poll(() => heldIds(page), { timeout: 15_000 }).toEqual([copy]);

  // Undo takes back the move, which takes nothing away.
  await undo(page);
  expect(await tableX(page, TABLE_2)).toBe(9);
  // The step before set the copy down: undoing it would take the copy, and its note, away.
  const steps = await undoSteps(page);
  await undo(page);
  expect(await pieceIds(page)).toContain(copy);
  expect(await undoSteps(page)).toBe(steps);
  // Said where the person reads it, above the dock, and only there.
  const refused = /^Nothing was undone: .+ has a note that cannot be shown here\.$/u;
  await expect(lineAboveTheDock(page)).toHaveText(refused);
  await expect(page.getByText(refused)).toHaveCount(1);
  expect(storedIds(server)).toContain(copy);
  expect(server.heldNotes.get(copy)).toBe(THEIR_NOTE);
});
