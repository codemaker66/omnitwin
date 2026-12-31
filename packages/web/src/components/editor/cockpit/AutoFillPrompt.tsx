import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactElement } from "react";
import { ActivityStatus } from "../../shared/Activity.js";
import { usePlacementStore } from "../../../stores/placement-store.js";
import { useRoomDimensionsStore } from "../../../stores/room-dimensions-store.js";
import { useDoorClearSpaceStore } from "../../../stores/door-clear-space-store.js";
import { doorKeepOuts } from "../../../lib/door-clear-spaces.js";
import { useCockpitStore } from "../../../stores/cockpit-store.js";
import { usePlannerEventStore } from "../../../stores/planner-event-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { RENDER_SCALE } from "../../../constants/scale.js";
import { MAX_PLANNED_GUESTS } from "../../../lib/planned-guests.js";
import { getCatalogueItemBySlug } from "../../../lib/catalogue.js";
import { DEFAULT_PLANNER_ROUND_TABLE_SLUG, plannerChairSlug } from "../../../lib/furniture-defaults.js";
import { heldNoteIds } from "../../../lib/guest-plan-notes.js";
import { plannerFeatureEnabled } from "../../../lib/planner-features.js";
import { banquetSeatsPerTable } from "../../../lib/table-group.js";
import { guestsAbovePublished, type PublishedCapacityAnswer } from "../../../lib/planner-truth.js";
import {
  FILL_AISLE_RULE,
  autoFillActionLabel,
  autoFillBasis,
  autoFillPlacedLine,
  autoFillStyleOption,
  fillConsequence,
  fillConsequenceLine,
  fillKeptForNotesLine,
  fillOverActionLabel,
  fillOverDoneLine,
  nothingToLayLine,
  planAutoFill,
  planRoomFill,
  publishedFigureFor,
  publishedFigureLine,
  roomAtSpacingLine,
  roomExits,
  type AutoFillPlan,
  type AutoFillStyle,
  type NoRoomFill,
  type RoomFill,
} from "../../../lib/auto-fill.js";
import "./AutoFill.css";

// ---------------------------------------------------------------------------
// AutoFillPrompt — "How many guests?" before anything is placed.
//
// Choosing "Banquet rounds" or "Theatre" no longer fills the floor at once
// (redteam fix-first 15). The lens section turns, in place, into one number
// field, prefilled with the guest count when one is set, beside the venue's
// published figure for that style and who stated it. As the number changes,
// the button states what it will place ("Place 14 tables and 140 chairs")
// and, when the room cannot take that many at this spacing, a plain line says
// so before anything moves. No modal: it lives in the lens, on a desk or in
// the phone's lens sheet.
// ---------------------------------------------------------------------------

/** A whole number of guests from 1 to the planner's maximum, or null. */
export function parseGuestDraft(draft: string): number | null {
  const trimmed = draft.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  return value >= 1 && value <= MAX_PLANNED_GUESTS ? value : null;
}

export interface AutoFillPromptProps {
  readonly style: AutoFillStyle;
  /** The venue's published figures for the open room. */
  readonly published: PublishedCapacityAnswer;
  /** Called with what was placed and, for a fill over a laid floor, the line saying what it did to the rounds there. */
  readonly onPlaced: (plan: AutoFillPlan, doneLine: string | null) => void;
  readonly onCancel: () => void;
}

export function AutoFillPrompt({ style, published, onPlaced, onCancel }: AutoFillPromptProps): ReactElement {
  const plannedGuestCount = useCockpitStore((state) => state.plannedGuestCount);
  const dimensions = useRoomDimensionsStore((state) => state.dimensions);
  // Rows are set with the event's chair, so the figure follows the event.
  const eventChair = usePlannerEventStore((state) => plannerChairSlug(state.eventKind));
  // The open room's doors, as the placement store keeps them: what the button says is what lands.
  const doorSpaces = useDoorClearSpaceStore((state) => state.spaces);
  const [draft, setDraft] = useState(() => (plannedGuestCount === null ? "" : String(plannedGuestCount)));
  const inputRef = useRef<HTMLInputElement>(null);
  const baseId = useId();
  const hintId = `${baseId}-published`;
  const basisId = `${baseId}-basis`;
  const option = autoFillStyleOption(style);

  useEffect(() => {
    const input = inputRef.current;
    if (input === null) return;
    input.focus({ preventScroll: true });
    input.select();
    if (typeof input.scrollIntoView === "function") input.scrollIntoView({ block: "nearest" });
  }, []);

  const guests = parseGuestDraft(draft);
  // Fill over the layout behind fillKeepOuts: the same plan the store will lay, over what is placed now, to the room's own doors.
  const fillsOver = style === "dinner-rounds" && plannerFeatureEnabled("fillKeepOuts");
  const placedItems = usePlacementStore((state) => (fillsOver ? state.placedItems : null));
  // The room's ways out are its recorded survey's, with its doors (the door store's recorded room: the recorded hall's alone).
  const recordedRoom = useDoorClearSpaceStore((state) => state.recordedRoom);
  const objects = useEditorStore((state) => state.objects);
  // A round with a note this browser is not shown stays where it stands: the preview is given what the store reads.
  const heldNotes = useEditorStore((state) => heldNoteIds(state));
  const exits = useMemo(() => roomExits(recordedRoom), [recordedRoom]);
  // A round's seats are the event's chair as well (its table group reads it), so both plans follow the event.
  const preview = useMemo((): { readonly plan: AutoFillPlan | null; readonly fill: RoomFill | NoRoomFill | null; readonly nothing: string | null } | null => {
    if (guests === null) return null;
    const widthM = dimensions.width / RENDER_SCALE;
    const lengthM = dimensions.length / RENDER_SCALE;
    const keepOuts = doorKeepOuts(doorSpaces);
    const table = getCatalogueItemBySlug(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
    if (fillsOver && placedItems !== null && table !== undefined) {
      const fill = planRoomFill({ table, seatsPerTable: banquetSeatsPerTable(table), guests, roomWidthM: widthM, roomLengthM: lengthM, exits, rule: FILL_AISLE_RULE, doorSpaces: keepOuts, floor: dimensions.floor }, placedItems, (id) => heldNotes.has(id));
      return { plan: fill.plan, fill, nothing: fill.plan === null ? nothingToLayLine(style, guests, widthM, lengthM, eventChair) : null };
    }
    // The room's own floor, as the placement store hands it over: what the button says is what lands.
    const options = { doorSpaces: keepOuts, floor: dimensions.floor };
    const planned = planAutoFill(style, guests, widthM, lengthM, eventChair, options);
    return { plan: planned, fill: null, nothing: planned === null ? nothingToLayLine(style, guests, widthM, lengthM, eventChair, options) : null };
  }, [guests, style, dimensions, fillsOver, placedItems, exits, eventChair, doorSpaces, heldNotes]);
  const plan = preview?.plan ?? null;
  // What a fill over a laid floor does to the rounds already there, said before it is pressed (planner-qol C-02).
  const consequence = useMemo(() => {
    const fill = preview?.fill ?? null;
    if (fill === null || fill.plan === null || placedItems === null) return null;
    const noted = new Set(objects.filter((object) => object.notes.trim() !== "").map((object) => object.id));
    return fillConsequence(placedItems, fill.refillIds, fill.plan, (id) => noted.has(id));
  }, [preview, placedItems, objects]);
  // Rounds left where they stand for their notes can be what leaves the fill no room: said beside the room's line (review of #388, KG2).
  const keptWithoutRoom = plan === null && preview !== null && preview.fill !== null ? fillKeptForNotesLine(preview.fill.keptForNotes) : null;
  const figure = publishedFigureFor(published, option.format);
  const short = plan === null ? null : roomAtSpacingLine(plan, figure);
  // Only when the room takes them: above the published figure is its own fact.
  const above = short === null && published.kind === "published"
    ? guestsAbovePublished(guests, published.capacity, option.format)
    : null;

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (guests === null || plan === null) return;
    useCockpitStore.getState().setPlannedGuestCount(guests);
    const placement = usePlacementStore.getState();
    let placed: AutoFillPlan | null = null;
    if (style === "dinner-rounds") {
      const table = getCatalogueItemBySlug(DEFAULT_PLANNER_ROUND_TABLE_SLUG);
      if (table !== undefined) placed = placement.autoArrangeBanquet(table.id, guests, banquetSeatsPerTable(table), exits);
    } else {
      const chair = getCatalogueItemBySlug(eventChair);
      if (chair !== undefined) placed = placement.autoArrangeTheatre(chair.id, guests);
    }
    if (placed === null) return;
    const done = consequence !== null && placed.style === "dinner-rounds" ? fillOverDoneLine(placed, consequence) : null;
    // Rounds the fill left where they stood for a note that cannot be shown here: the lens says so after what it did.
    const stayed = fillKeptForNotesLine(preview?.fill?.keptForNotes ?? []);
    onPlaced(placed, stayed === null ? done : `${done ?? autoFillPlacedLine(placed)} ${stayed}`);
  };

  const describedBy = [figure !== null ? hintId : null, plan !== null ? basisId : null]
    .filter((id): id is string => id !== null)
    .join(" ");

  return (
    <form
      className="auto-fill"
      onSubmit={submit}
      aria-label={`${option.label}: how many guests?`}
      data-testid="auto-fill-prompt"
      data-style={style}
    >
      <p className="auto-fill__style">{option.label}</p>
      <label className="auto-fill__field">
        <span className="auto-fill__question">How many guests?</span>
        <input
          ref={inputRef}
          className="lens-panel__input auto-fill__input"
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_PLANNED_GUESTS}
          step={1}
          value={draft}
          onChange={(event) => { setDraft(event.target.value); }}
          aria-describedby={describedBy === "" ? undefined : describedBy}
          data-testid="auto-fill-guests"
        />
      </label>

      {published.kind === "reading" && (
        <ActivityStatus className="auto-fill__basis">Reading the venue&apos;s published figures…</ActivityStatus>
      )}
      {figure !== null && (
        <p className="auto-fill__hint" id={hintId} data-testid="auto-fill-published">
          <span>{publishedFigureLine(figure)}</span>
          <span className="auto-fill__stated">{figure.source}</span>
        </p>
      )}

      {draft.trim() !== "" && guests === null && (
        <p className="auto-fill__note" data-testid="auto-fill-invalid">
          Enter a number of guests from 1 to {MAX_PLANNED_GUESTS.toLocaleString("en-GB")}.
        </p>
      )}
      {preview !== null && preview.nothing !== null && (
        <p className="auto-fill__note" data-testid="auto-fill-no-room">{preview.nothing}</p>
      )}
      {keptWithoutRoom !== null && (
        <p className="auto-fill__note" data-testid="auto-fill-kept-for-notes">{keptWithoutRoom}</p>
      )}
      {plan !== null && (
        <p className="auto-fill__basis" id={basisId} data-testid="auto-fill-basis">{autoFillBasis(plan)}</p>
      )}
      {consequence !== null && (
        <p className="auto-fill__note" data-testid="auto-fill-consequence">{fillConsequenceLine(consequence)}</p>
      )}
      {short !== null && <p className="auto-fill__short" data-testid="auto-fill-short">{short}</p>}
      {above !== null && <p className="auto-fill__short" data-testid="auto-fill-above">{above}</p>}

      <div className="auto-fill__actions">
        <button
          type="submit"
          className="lens-panel__button"
          disabled={plan === null}
          data-testid="auto-fill-place"
        >
          {plan === null
            ? "Lay out the room"
            : consequence !== null && plan.style === "dinner-rounds" ? fillOverActionLabel(plan) : autoFillActionLabel(plan)}
        </button>
        <button
          type="button"
          className="lens-panel__button lens-panel__button--ghost auto-fill__back"
          onClick={onCancel}
          data-testid="auto-fill-back"
        >
          Back
        </button>
      </div>
    </form>
  );
}
