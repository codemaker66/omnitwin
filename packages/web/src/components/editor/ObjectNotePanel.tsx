import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { currentPieceId, useEditorStore } from "../../stores/editor-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { cutToLength } from "../../lib/whole-characters.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import { getCatalogueItem } from "../../lib/catalogue.js";
import { canApplyTableLinenToItem, isDiningTableItem } from "../../lib/furniture-semantics.js";
import { HELD_NOTE_LINE, heldNoteIds, noteHeldOn } from "../../lib/guest-plan-notes.js";
import { GOLD, BORDER, CARD_BG, TEXT_SEC, TEXT_MUT } from "../../constants/ui-palette.js";
import { ActivityStatus } from "../shared/Activity.js";
import { useOnlineStatus } from "../../hooks/use-online-status.js";
import { flushAutoSave } from "./EditorBridge.js";
import type { EditorObject } from "../../stores/editor-store.js";

// ---------------------------------------------------------------------------
// ObjectNotePanel — the note for the hallkeeper on the selected table (or
// the one piece selected), with the table's dressing.
//
// The note propagates through the editor store → auto-save batch →
// placed_objects.metadata.notes → manifest row notes → PDF + tablet
// display. One sentence of text becomes operational context for the
// hallkeeper on the day of the event ("this table is VIP", "HDMI
// cable routes through here", "keep chair at exact angle").
//
// The note is never lost (approved spec 4.5, QoL B-04/C-14): it saves as you
// type, 400 ms after the last keystroke, and at once on blur, on a change of
// selection, on unmount, as the page goes out of sight or away, and as the
// browser steps back or forward. The dressing's chair style and centrepiece
// are written on blur and on each of those same ways out, when the person has
// changed them. Words written as the page goes travel in the save that goes
// with it (or wait for one already on its way), which outlives the page only
// when the layout's save is small enough (api/client.ts,
// KEEPALIVE_BODY_LIMIT_BYTES), as for all unsaved work. A phase preview
// refuses every write: words typed before it are held here until it ends.
//
// With several pieces selected the note belongs to the table of the
// selection's unit, never to whichever id came first (often a chair); with
// several tables, or none, the panel says so and takes no note.
//
// A guest plan's notes go only to the browser that made the plan. In any other
// browser a piece that holds one shows a single line in place of the field
// (HELD_NOTE_LINE): the note cannot be read here, so it cannot be written over
// here either. A piece that holds none takes a note as ever.
//
// Privacy: the note is written only through the editor store's
// setObjectNotes, the one recorded path. That path also lands the text in the
// layout's action log, as it did before; the redaction the log still needs
// lives outside this file (T-674 v1-hardening report).
// ---------------------------------------------------------------------------

const MAX_NOTE = 500;
/** Typing pause after which the note is written into the layout. */
export const NOTE_SAVE_DELAY_MS = 400;
const MAX_CHAIR_STYLE = 40;
const MAX_CENTERPIECE = 80;

const segmentStyle = (active: boolean): React.CSSProperties => ({
  padding: "5px 10px", fontSize: 11, fontWeight: active ? 700 : 500,
  background: active ? "rgba(201, 138, 91,0.16)" : "transparent",
  color: active ? GOLD : TEXT_SEC,
  border: `1px solid ${active ? GOLD : BORDER}`, borderRadius: 6,
  cursor: "pointer", fontFamily: "inherit",
});

const dressingInputStyle: React.CSSProperties = {
  width: "100%", boxSizing: "border-box",
  padding: "6px 8px", borderRadius: 6,
  background: "#111", color: "#eee",
  border: `1px solid ${BORDER}`,
  fontSize: 12, fontFamily: "inherit",
};

const rowLabelStyle: React.CSSProperties = {
  fontSize: 11, fontWeight: 600, letterSpacing: "0.06em",
  color: TEXT_SEC, textTransform: "uppercase",
};

/**
 * Words still in a field go into the layout as the page goes out of sight or
 * away, and as the browser steps back or forward. The planner's page-leave
 * save (EditorBridge, watchPlannerPageLeave) reads the layout as the page
 * goes, and it began listening first. These listeners capture, so they run
 * before it: for visibilitychange always (the bridge hears it at the
 * document), for pagehide where the engine runs capturing listeners first at
 * the window, as the DOM standard now asks. Its one request then carries the
 * words. Words written as the page goes ask for that save here as well, which
 * sends them when the planner's save has nothing of its own to send; a save
 * already on its way is waited for, and a closing page may not see it end.
 * A step through history leaves the save to the layout's own leaving
 * (saveBeforeLayoutChange, or the bridge's as the planner unmounts).
 */
function useWordsKeptAsThePageGoes(write: () => void): void {
  useEffect(() => {
    const going = (): void => {
      const before = useEditorStore.getState().objects;
      write();
      if (useEditorStore.getState().objects !== before) saveAsThePageGoes();
    };
    const hidden = (): void => {
      if (document.visibilityState === "hidden") going();
    };
    const stepped = (): void => { write(); };
    window.addEventListener("pagehide", going, true);
    // Fired at the document, and heard here on its way down, before the
    // document's own listeners.
    window.addEventListener("visibilitychange", hidden, true);
    window.addEventListener("popstate", stepped, true);
    return () => {
      window.removeEventListener("pagehide", going, true);
      window.removeEventListener("visibilitychange", hidden, true);
      window.removeEventListener("popstate", stepped, true);
    };
  }, [write]);
}

/** Words just written as the page goes are sent with it, as the planner's
 *  page-leave save sends unsaved work: a keepalive request, which outlives the
 *  page only when the layout's save is small enough (api/client.ts); a larger
 *  one goes while the page stays, and not after.
 *  Offline it could only fail: the words wait on this device with the rest of
 *  the layout's unsaved work, as the planner's own page-leave save leaves it. */
function saveAsThePageGoes(): void {
  if (useEditorStore.getState().isOnline) void flushAutoSave({ keepalive: true });
}

/**
 * DRESSING (C2) — segmented linen / place-setting controls plus free-text
 * chair style and centrepiece for the selected table. Linen and tableware
 * write through the placement store (the single catalogue-gated path the
 * command deck already uses); chair style and centrepiece are placement
 * metadata written through the editor store, so all four reach the
 * hallkeeper sheet through the same auto-save batch as the note below.
 */
function DressingSection({ objectId, onLeave }: {
  readonly objectId: string;
  /** Takes the words in the fields on every way out of them. Stable. */
  readonly onLeave: (words: DressingWords) => void;
}): React.ReactElement | null {
  const assetDefinitionId = useEditorStore((s) => {
    const o = s.objects.find((x) => x.id === objectId);
    return o === undefined ? null : o.assetDefinitionId;
  });
  const clothed = useEditorStore((s) => s.objects.find((x) => x.id === objectId)?.clothed ?? false);
  const clothStyle = useEditorStore((s) => s.objects.find((x) => x.id === objectId)?.clothStyle ?? null);
  const tableSetting = useEditorStore((s) => s.objects.find((x) => x.id === objectId)?.tableSetting ?? null);
  const savedChairStyle = useEditorStore((s) => s.objects.find((x) => x.id === objectId)?.chairStyle ?? null);
  const savedCenterpiece = useEditorStore((s) => s.objects.find((x) => x.id === objectId)?.centerpiece ?? null);

  const [chairDraft, setChairDraft] = useState("");
  const [centerpieceDraft, setCenterpieceDraft] = useState("");
  // The piece and the saved words the drafts were last seeded from.
  const seeded = useRef<({ readonly objectId: string } & DressingFields) | null>(null);
  // The drafts as last set, the words of that piece. The ways out of the
  // fields read them here: what is on screen can still be the last piece's
  // words for a moment after another is chosen.
  const drafts = useRef<DressingFields>({ chair: "", centerpiece: "" });

  // Same draft law as the note below. Another piece is seeded from its own
  // words. On the same piece, a draft the person has not changed follows the
  // saved words, so a colleague's change or an undo shows here and a click in
  // and out never commits the older words back over it (audit lib-3-2); a
  // draft they have changed keeps their words until it is committed, through
  // autosave and drag store ticks alike.
  useEffect(() => {
    const chair = savedChairStyle ?? "";
    const centerpiece = savedCenterpiece ?? "";
    const previous = seeded.current;
    seeded.current = { objectId, chair, centerpiece };
    // The same piece under the id a save gave it is not another piece: words
    // being typed stay and are committed to it (audit editor-save-5).
    if (previous === null || (previous.objectId !== objectId && currentPieceId(previous.objectId) !== objectId)) {
      drafts.current = { chair, centerpiece };
    } else {
      const shown = drafts.current;
      drafts.current = {
        chair: shown.chair.trim() === previous.chair.trim() ? chair : shown.chair,
        centerpiece: shown.centerpiece.trim() === previous.centerpiece.trim() ? centerpiece : shown.centerpiece,
      };
    }
    setChairDraft(drafts.current.chair);
    setCenterpieceDraft(drafts.current.centerpiece);
  }, [objectId, savedChairStyle, savedCenterpiece]);

  // The words go to the piece they were typed for: on blur, and on every other
  // way out (another piece chosen, the panel closing or unmounting, the page
  // going). The panel writes them (writeDressing), and holds them while a
  // phase preview, which takes these fields away, refuses the write.
  const writeDrafts = useCallback((): void => {
    const at = seeded.current;
    if (at !== null) onLeave({ id: at.objectId, seeded: at, typed: drafts.current });
  }, [onLeave]);
  // Another piece chosen, or the fields gone with the panel: this piece's
  // words are written first.
  useEffect(() => writeDrafts, [objectId, writeDrafts]);
  useWordsKeptAsThePageGoes(writeDrafts);

  const catalogueItem = assetDefinitionId === null ? undefined : getCatalogueItem(assetDefinitionId);
  if (catalogueItem === undefined || !canApplyTableLinenToItem(catalogueItem)) return null;
  const dining = isDiningTableItem(catalogueItem);

  const onEnterBlur = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Enter") e.currentTarget.blur();
  };

  const linen: "none" | "white" | "black" = clothed ? (clothStyle === "white" ? "white" : "black") : "none";
  const placement = usePlacementStore.getState;

  return (
    <div style={{ marginBottom: 12, paddingBottom: 12, borderBottom: `1px solid ${BORDER}` }}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", color: GOLD, textTransform: "uppercase", marginBottom: 8 }}>
        Dressing
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: dining ? 8 : 0 }}>
        <span style={rowLabelStyle}>Linen</span>
        <div style={{ display: "flex", gap: 4 }} role="group" aria-label="Table linen">
          <button type="button" aria-pressed={linen === "none"} style={segmentStyle(linen === "none")}
            onClick={() => { if (clothed) placement().toggleCloth(objectId); }}>
            None
          </button>
          <button type="button" aria-pressed={linen === "white"} style={segmentStyle(linen === "white")}
            onClick={() => { placement().applyTableCloth(new Set([objectId]), "white"); }}>
            White
          </button>
          <button type="button" aria-pressed={linen === "black"} style={segmentStyle(linen === "black")}
            onClick={() => { placement().applyTableCloth(new Set([objectId]), "black"); }}>
            Black
          </button>
        </div>
      </div>

      {dining && (
        <>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <span style={rowLabelStyle}>Place setting</span>
            <div style={{ display: "flex", gap: 4 }} role="group" aria-label="Place setting">
              <button type="button" aria-pressed={tableSetting === null} style={segmentStyle(tableSetting === null)}
                onClick={() => { placement().clearTableSetting(objectId); }}>
                None
              </button>
              <button type="button" aria-pressed={tableSetting === "dinner"} style={segmentStyle(tableSetting === "dinner")}
                onClick={() => { placement().applyTableSetting(new Set([objectId]), "dinner"); }}>
                Dinner
              </button>
            </div>
          </div>

          <label style={{ display: "block", marginBottom: 8 }}>
            <span style={{ ...rowLabelStyle, display: "block", marginBottom: 3 }}>Chair style</span>
            <input
              type="text"
              value={chairDraft}
              maxLength={MAX_CHAIR_STYLE}
              placeholder="e.g. Chiavari gold, house banquet"
              onChange={(e) => {
                drafts.current = { ...drafts.current, chair: e.target.value };
                setChairDraft(e.target.value);
              }}
              onBlur={writeDrafts}
              onKeyDown={onEnterBlur}
              style={dressingInputStyle}
            />
          </label>

          <label style={{ display: "block" }}>
            <span style={{ ...rowLabelStyle, display: "block", marginBottom: 3 }}>Centrepiece</span>
            <input
              type="text"
              value={centerpieceDraft}
              maxLength={MAX_CENTERPIECE}
              placeholder="e.g. low white florals, candelabra"
              onChange={(e) => {
                drafts.current = { ...drafts.current, centerpiece: e.target.value };
                setCenterpieceDraft(e.target.value);
              }}
              onBlur={writeDrafts}
              onKeyDown={onEnterBlur}
              style={dressingInputStyle}
            />
          </label>
        </>
      )}
    </div>
  );
}

type NoteTarget =
  | { readonly kind: "piece"; readonly id: string }
  | { readonly kind: "many-tables" }
  | { readonly kind: "no-table" };

const NO_HELD_NOTES: ReadonlySet<string> = new Set<string>();

// HELD_NOTE_LINE (lib/guest-plan-notes) stands in place of the note field on a
// piece whose note this browser is not shown: a guest plan's notes go only to
// the browser that made the plan, and every other one is told which pieces
// hold one. An empty field there took the person's words and the save refused
// them.

/**
 * Which piece the note belongs to. The tables in the selection, or in the
 * group of anything selected, are counted by unit (a table group, or a set of
 * trestles sharing one group). One unit: its table, the one already holding a
 * note first. Several units: no target. No table: the one piece selected, or
 * no target when several are.
 */
export function noteTargetFor(
  objects: readonly Pick<EditorObject, "id" | "assetDefinitionId" | "groupId" | "notes">[],
  selectedIds: ReadonlySet<string>,
  /** Pieces holding a note this browser is not shown (lib/guest-plan-notes.ts):
   *  such a table holds the unit's note as much as one whose note is on screen. */
  heldIds: ReadonlySet<string> = NO_HELD_NOTES,
): NoteTarget | null {
  const selected = objects.filter((object) => selectedIds.has(object.id));
  if (selected.length === 0) return null;
  const groups = new Set(selected.flatMap((object) => object.groupId === null ? [] : [object.groupId]));
  const tables = objects.filter((object) => getCatalogueItem(object.assetDefinitionId)?.category === "table"
    && (selectedIds.has(object.id) || (object.groupId !== null && groups.has(object.groupId))));
  const units = new Set(tables.map((table) => table.groupId ?? table.id));
  if (units.size > 1) return { kind: "many-tables" };
  const table = tables.find((candidate) => candidate.notes.trim().length > 0 || heldIds.has(candidate.id)) ?? tables[0];
  if (table !== undefined) return { kind: "piece", id: table.id };
  const only = selected.length === 1 ? selected[0] : undefined;
  return only === undefined ? { kind: "no-table" } : { kind: "piece", id: only.id };
}

function targetCode(target: NoteTarget | null): string {
  return target === null ? "" : target.kind === "piece" ? `piece:${target.id}` : target.kind;
}

function targetFromCode(code: string): NoteTarget | null {
  if (code === "") return null;
  if (code === "many-tables" || code === "no-table") return { kind: code };
  return { kind: "piece", id: code.slice("piece:".length) };
}

interface PendingNote {
  readonly id: string;
  readonly text: string;
}

interface DressingFields {
  readonly chair: string;
  readonly centerpiece: string;
}

/** A table's dressing fields as they are left: the saved words they were last seeded with, and the words in them. */
interface DressingWords {
  readonly id: string;
  readonly seeded: DressingFields;
  readonly typed: DressingFields;
}

/** The piece words were typed for. A save may have renamed it since (a new
 *  table's local id, now the server's): it is then the piece under its new id. */
function pieceTypedFor(id: string): EditorObject | undefined {
  const { objects } = useEditorStore.getState();
  return objects.find((object) => object.id === id) ?? objects.find((object) => object.id === currentPieceId(id));
}

/** Writes the note into the layout unless it already holds that text.
 *  False while a frozen phase preview refuses writes. */
function writeNote(pending: PendingNote): boolean {
  if (isLayoutTimelineMutationLocked()) return false;
  const object = pieceTypedFor(pending.id);
  if (object === undefined) return true;
  const text = pending.text.trim();
  if (text !== object.notes) useEditorStore.getState().setObjectNotes(object.id, text);
  return true;
}

/**
 * Writes the dressing words the person changed. A field is written only when
 * its words differ from those it was seeded with, never because the layout
 * moved: an undo, a redo or a colleague's save can change the saved words in
 * the same step that takes the panel off the piece, before the fields have
 * followed them, and the words a field still shows are then the older ones. A
 * field the piece already matches is not written.
 * False while a frozen phase preview refuses the words.
 */
function writeDressing({ id, seeded, typed }: DressingWords): boolean {
  const chair = typed.chair.trim();
  const centerpiece = typed.centerpiece.trim();
  const chairChanged = chair !== seeded.chair.trim();
  const centerpieceChanged = centerpiece !== seeded.centerpiece.trim();
  if (!chairChanged && !centerpieceChanged) return true;
  if (isLayoutTimelineMutationLocked()) return false;
  const piece = pieceTypedFor(id);
  if (piece === undefined) return true;
  const patch: { chairStyle?: string; centerpiece?: string } = {};
  if (chairChanged && chair !== (piece.chairStyle ?? "")) patch.chairStyle = chair;
  if (centerpieceChanged && centerpiece !== (piece.centerpiece ?? "")) patch.centerpiece = centerpiece;
  if (patch.chairStyle !== undefined || patch.centerpiece !== undefined) useEditorStore.getState().setObjectDressing(piece.id, patch);
  return true;
}

export function ObjectNotePanel({ embedded = false, mobile = false, viewMode = "3d" }: {
  readonly embedded?: boolean;
  readonly mobile?: boolean;
  readonly viewMode?: "3d" | "2d";
}): React.ReactElement | null {
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  // A primitive code keeps the subscription stable across store ticks. The
  // 2D drawing may hold its one selection on the editor store only.
  const code = useEditorStore((s) => targetCode(noteTargetFor(
    s.objects,
    selectedIds.size > 0 || s.selectedObjectId === null ? selectedIds : new Set([s.selectedObjectId]),
    heldNoteIds(s),
  )));
  const target = targetFromCode(code);
  const selectedId = target?.kind === "piece" ? target.id : null;
  const activeMode = useCockpitStore((s) => s.activeMode);
  const placingItemId = useCatalogueStore((s) => mobile ? s.selectedItemId : null);
  const timelinePreviewActive = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const [dockHost, setDockHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setDockHost(mobile && viewMode === "3d"
      ? document.getElementById("mobile-object-notes")
      : embedded ? document.getElementById("reference-object-notes") : null);
  }, [embedded, mobile, viewMode, code, activeMode, timelinePreviewActive, placingItemId]);
  // Subscribe to the notes primitive only, not the whole object: `.find()`
  // returns a fresh reference on every mutation (drag, rotate, autosave), and
  // the string is Object.is-stable until the note itself changes.
  const savedNotes = useEditorStore((s) => {
    if (selectedId === null) return null;
    const o = s.objects.find((x) => x.id === selectedId);
    return o === undefined ? null : o.notes;
  });
  // The piece holds a note this browser is not shown: no field, only the line.
  const noteHeld = useEditorStore((s) => selectedId !== null && noteHeldOn(s, selectedId));
  const layoutDirty = useEditorStore((s) => s.isDirty);
  const layoutSaving = useEditorStore((s) => s.isSaving);
  const layoutSaveFailed = useEditorStore((s) => s.saveError !== null);
  const online = useOnlineStatus();

  const [draft, setDraft] = useState("");
  const [waiting, setWaiting] = useState(false);
  const pending = useRef<PendingNote | null>(null);
  // Dressing words a phase preview refused. Its fields are gone for as long as
  // it lasts, so no others can be typed until these are written.
  const heldDressing = useRef<DressingWords | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const leaveDressing = useCallback((words: DressingWords): void => {
    if (!writeDressing(words)) heldDressing.current = words;
  }, []);

  const flush = useCallback((): void => {
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; }
    // A frozen phase preview refuses writes; the words wait for it to end.
    if (heldDressing.current !== null && writeDressing(heldDressing.current)) heldDressing.current = null;
    const note = pending.current;
    if (note === null) return;
    if (!writeNote(note)) return;
    pending.current = null;
    setWaiting(false);
  }, []);

  // A new target: the previous target's typing is written first (the effect's
  // cleanup, which also runs on unmount), then the field shows the new note.
  // The same piece under the id a save gave it is not a new target: its
  // words, written by that cleanup to the new id, stay in the field
  // (audit editor-save-5).
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    const previous = shownFor.current;
    shownFor.current = selectedId;
    const renamed = previous !== null && selectedId !== null && previous !== selectedId && currentPieceId(previous) === selectedId;
    if (!renamed) {
      const current = selectedId === null ? undefined : useEditorStore.getState().objects.find((o) => o.id === selectedId);
      setDraft(current?.notes ?? "");
    }
    return flush;
  }, [selectedId, flush]);

  // The same target's note changed under the field: a colleague's save
  // adopted in the live room, or an undo. With nothing typed and unsent, the
  // field shows the note as the layout now holds it, so the next words build
  // on it and the field never writes back words the person did not type
  // (audit lib-3-2). Typing still waiting keeps its words. The panel's own
  // write is the field's words trimmed, so a trailing space being typed stays.
  // Store ticks that leave the note alone (drag, autosave) change nothing here.
  useEffect(() => {
    if (savedNotes === null || selectedId === null || pending.current !== null) return;
    const held = useEditorStore.getState().objects.find((o) => o.id === selectedId)?.notes;
    if (held === undefined) return;
    setDraft((shown) => (shown.trim() === held ? shown : held));
  }, [savedNotes, selectedId]);

  useEffect(() => {
    if (!timelinePreviewActive) flush();
  }, [timelinePreviewActive, flush]);

  // The page going, or the browser stepping back or forward, does not wait
  // for the pause: the note goes into the layout first.
  useWordsKeptAsThePageGoes(flush);

  const onType = (next: string): void => {
    if (selectedId === null) return;
    setDraft(next);
    pending.current = { id: selectedId, text: next };
    setWaiting(true);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(flush, NOTE_SAVE_DELAY_MS);
  };

  // Keep the component mounted so words typed just before a preview survive
  // it, but remove its editing surface while the scene is read-only.
  if (timelinePreviewActive || target === null) return null;
  if (target.kind === "piece" && savedNotes === null) return null;

  const handleClear = (): void => {
    if (selectedId === null || isLayoutTimelineMutationLocked()) return;
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; }
    pending.current = null;
    setWaiting(false);
    setDraft("");
    useEditorStore.getState().setObjectNotes(selectedId, "");
  };

  const hasNote = (savedNotes ?? "").length > 0;
  const charsLeft = MAX_NOTE - draft.length;
  const inDisclosure = embedded || mobile;
  const unsent = waiting || layoutDirty || layoutSaving;
  const status = !hasNote && !waiting
    ? <>Prints on the function sheet</>
    : !online && unsent
      ? <>Offline · not saved yet</>
      : layoutSaveFailed && unsent
        ? <>Not saved yet</>
        : unsent
          // The 400 ms pause, then the layout's own autosave: work under way.
          ? <ActivityStatus>Saving…</ActivityStatus>
          : <>Saved · prints on the function sheet</>;

  const content = (
    <section
      role="region"
      aria-label="Dressing and note for the hallkeeper"
      style={{
        position: inDisclosure ? "static" : "fixed",
        bottom: 20, right: 20,
        width: inDisclosure ? "auto" : 320, maxWidth: "calc(100vw - 40px)",
        padding: inDisclosure ? "14px 0 0" : 14, borderRadius: inDisclosure ? 0 : 12,
        background: inDisclosure ? "transparent" : CARD_BG,
        border: inDisclosure ? 0 : `1px solid ${BORDER}`,
        boxShadow: inDisclosure ? "none" : "0 10px 30px rgba(0,0,0,0.5)",
        zIndex: 40,
        color: "#ddd",
        fontFamily: "'Inter', system-ui, sans-serif",
      }}
    >
      {selectedId !== null && <DressingSection objectId={selectedId} onLeave={leaveDressing} />}

      <div id="object-note-label" style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", color: GOLD, textTransform: "uppercase", marginBottom: 8 }}>
        Note for the hallkeeper
      </div>

      {target.kind !== "piece" ? (
        <p role="status" data-testid="object-note-refusal" style={{ margin: 0, fontSize: 12, color: TEXT_SEC, lineHeight: 1.5 }}>
          {target.kind === "many-tables"
            ? "Several tables are selected. Select one table to write its note."
            : "There is no table in this selection. Select a table to write its note."}
        </p>
      ) : noteHeld ? (
        <p role="status" data-testid="object-note-held" style={{ margin: 0, fontSize: 12, color: TEXT_SEC, lineHeight: 1.5 }}>
          {HELD_NOTE_LINE}
        </p>
      ) : (
        <>
          <textarea
            aria-labelledby="object-note-label"
            aria-describedby="object-note-status"
            value={draft}
            onChange={(e) => { onType(cutToLength(e.target.value, MAX_NOTE)); }}
            onBlur={flush}
            placeholder="e.g. VIP table, needs HDMI run, keep exit clear…"
            rows={3}
            style={{
              width: "100%", boxSizing: "border-box",
              padding: 8, borderRadius: 6,
              background: "#111", color: "#eee",
              border: `1px solid ${BORDER}`,
              fontSize: 13, fontFamily: "inherit",
              resize: "vertical", minHeight: 60,
            }}
          />

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 8 }}>
            <div id="object-note-status" data-testid="object-note-status" aria-live="polite" style={{ fontSize: 11, color: TEXT_SEC }}>
              {status}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11, color: charsLeft < 40 ? GOLD : TEXT_MUT }}>
                {charsLeft} left
              </span>
              {(hasNote || draft.length > 0) && (
                <button
                  type="button"
                  onClick={handleClear}
                  style={{
                    padding: "6px 10px", fontSize: 11,
                    background: "transparent", color: TEXT_SEC,
                    border: `1px solid ${BORDER}`, borderRadius: 6,
                    cursor: "pointer", fontFamily: "inherit",
                  }}
                >
                  Clear note
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
  if (mobile) {
    const disclosure = <details className="mobile-object-notes"><summary>Notes and styling details{waiting ? " · saving" : ""}</summary>{content}</details>;
    // The component remains mounted through view changes, preserving its
    // draft. The 2D view has no 3D action sheet, so it owns a compact fallback.
    if (viewMode === "2d") return <div className="mobile-object-notes-fallback">{disclosure}</div>;
    return dockHost === null ? null : createPortal(disclosure, dockHost);
  }
  if (!embedded) return content;
  return dockHost === null || activeMode !== "design" ? null : createPortal(
    <details className="reference-model-provenance"><summary>Notes and styling details</summary>{content}</details>,
    dockHost,
  );
}
