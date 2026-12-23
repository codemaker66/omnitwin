import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import {
  SEATS_MIN,
  effectiveTableShape,
  maxSeatsForShape,
  type Guest,
  type KitTable,
  type TableShape,
} from "../../lib/guest-list/model.js";
import { DEFAULT_PAN_Y, type CropAdjust, type PhotoRefusalReason } from "../../lib/guest-list/photo-normalize.js";
import {
  compactSeatLabel,
  computeTableRingLayout,
  type SeatLabelMode,
} from "../../lib/guest-list/table-ring-layout.js";
import type { PhotoSaveOutcome } from "../../lib/guest-list/use-guest-photos.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { GuestAvatar } from "./GuestAvatar.js";

// ---------------------------------------------------------------------------
// TableRing — interactive radial / rectangular / top-table seating composer.
//
// Shows each seat around the table's real shape with circular guest portraits
// (or editorial monograms) and radially placed initials outside the ring.
// Supports:
//   - Click empty seat while moving a guest -> seats them there
//   - Click occupied seat while moving another guest -> swaps their seats
//   - Click occupied seat -> opens inline Seat Inspector bar (edit/move/photo)
//   - Drag & drop guests between seats (moves or swaps in one gesture)
//   - Drag & drop an image file onto any occupied seat -> attaches portrait
//   - Paste (Ctrl/Cmd+V) an image onto a focused/selected seat -> attaches portrait
//   - Arrow keys step clockwise / counter-clockwise around the table
//
// Uses positioned native <button> elements over a decorative <svg> so focus
// rings, keyboard navigation, screen readers and print work without
// <foreignObject> bugs. A guest's name appears only as visible text and in
// accessible names (aria-label), as the kit's no-names-leave guard allows;
// never in a class, an id or a data attribute.
// ---------------------------------------------------------------------------

const GUEST_DRAG_MIME = "application/x-venviewer-seat-guest";

const PHOTO_REFUSAL_WORDS: Readonly<Record<PhotoRefusalReason, string>> = {
  "too-large": "That photo is over 15 MB. Choose a smaller image.",
  "not-an-image": "Choose a JPEG, PNG, WebP, AVIF or GIF picture.",
  "decode-failed": "That image could not be opened on this device.",
  "encode-failed": "That photograph could not be prepared. Try another image.",
};

export interface TableRingProps {
  readonly table: KitTable;
  readonly seated: ReadonlyMap<number, Guest>;
  /** Local `blob:` URLs keyed by photoId. */
  readonly photoUrls: ReadonlyMap<string, string>;
  /** Currently chosen guest being moved, if any. */
  readonly moving: string | null;
  readonly onChoose: (guestId: string) => void;
  readonly onPlace: (tableId: string, seat?: number) => void;
  readonly onDropGuest?: (guestId: string, tableId: string, seat: number) => void;
  readonly onSwap?: (guestIdA: string, guestIdB: string) => void;
  readonly onShapeChange?: (shape: TableShape) => void;
  readonly onSeatsChange?: (seats: number) => void;
  readonly onAttachPhoto?: (guestId: string, file: Blob, adjust?: CropAdjust) => Promise<PhotoSaveOutcome>;
  readonly onRemovePhoto?: (guestId: string) => Promise<void>;
  readonly onNotice?: (words: string) => void;
}

type RingGround = "dark" | "ivory";

function pct(value: number, total: number): string {
  return `${((value / Math.max(1, total)) * 100).toFixed(3)}%`;
}

/** Below this share of its layout's width the stage scrolls sideways instead of shrinking further. */
const RING_MIN_SCALE = 0.75;

/**
 * The stage keeps its layout's proportions. Seats and labels are sized against the stage in
 * GuestListPage.css (container units over `--ring-w`), so they shrink with it and never meet:
 * the layout keeps them apart in its own units.
 */
function ringStageStyle(width: number, height: number): CSSProperties {
  return {
    aspectRatio: `${String(width)} / ${String(height)}`,
    maxWidth: `${String(width)}px`,
    minWidth: `${String(Math.round(width * RING_MIN_SCALE))}px`,
    "--ring-w": String(width),
  } as CSSProperties;
}

function firstImageFile(files: FileList | null | undefined): File | null {
  if (files === null || files === undefined || files.length === 0) return null;
  for (let i = 0; i < files.length; i += 1) {
    const file = files.item(i);
    if (file !== null && (file.type === "" || file.type.startsWith("image/"))) return file;
  }
  return files.item(0);
}

function clipboardImage(event: ClipboardEvent): File | null {
  const items = event.clipboardData.items;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item !== undefined && item.kind === "file" && item.type.startsWith("image/")) {
      return item.getAsFile();
    }
  }
  return null;
}

export function TableRing({
  table,
  seated,
  photoUrls,
  moving,
  onChoose,
  onPlace,
  onDropGuest,
  onSwap,
  onShapeChange,
  onSeatsChange,
  onAttachPhoto,
  onRemovePhoto,
  onNotice,
}: TableRingProps): ReactElement {
  const id = useId();
  const shape: TableShape = effectiveTableShape(table);
  const maxSeats = maxSeatsForShape(shape);
  const [labelMode, setLabelMode] = useState<SeatLabelMode>("initials");
  const [ground, setGround] = useState<RingGround>("dark");
  const [inspectedSeat, setInspectedSeat] = useState<number | null>(null);
  const [dragOverSeat, setDragOverSeat] = useState<number | null>(null);
  const [workingSeat, setWorkingSeat] = useState<number | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [reframeOpen, setReframeOpen] = useState(false);
  const [panX, setPanX] = useState(0);
  /** Null until the planner moves the slider: the default crop keeps a tall portrait's upper third. */
  const [panY, setPanY] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  /** The file a portrait was last made from, and whose portrait it is: framing applies only to that guest. */
  const [lastRaw, setLastRaw] = useState<{ readonly guestId: string; readonly file: Blob } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoButtonRef = useRef<HTMLButtonElement>(null);
  const seatRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const scrollRef = useRef<HTMLDivElement>(null);
  /** The table is wider than the card, so part of it is out of view: a phone shows no scrollbar to say so. */
  const [overflows, setOverflows] = useState(false);

  const layout = useMemo(
    () => computeTableRingLayout(shape, table.seats, { avatarSize: 44, wideLabels: labelMode === "short" }),
    [shape, table.seats, labelMode],
  );

  // Whether the table runs past the card, checked as the card or the table changes size.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null || typeof ResizeObserver === "undefined") return;
    const check = (): void => { setOverflows(scroller.scrollWidth > scroller.clientWidth + 1); };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(scroller);
    return () => { observer.disconnect(); };
  }, [layout.width]);

  // If the inspected seat loses its guest or exceeds table seats, close cleanly.
  const inspectedGuest = inspectedSeat === null ? undefined : seated.get(inspectedSeat);
  useEffect(() => {
    if (inspectedSeat !== null && inspectedGuest === undefined) {
      setInspectedSeat(null);
      setReframeOpen(false);
      setLastRaw(null);
    }
  }, [inspectedSeat, inspectedGuest]);

  // Another guest in the inspected seat (a swap, a drag, a placement): the framing tools close and start again.
  const inspectedGuestId = inspectedGuest?.id ?? null;
  const framedGuestRef = useRef<string | null>(inspectedGuestId);
  useEffect(() => {
    if (framedGuestRef.current === inspectedGuestId) return;
    framedGuestRef.current = inspectedGuestId;
    setReframeOpen(false);
    setPanX(0);
    setPanY(null);
    setZoom(1);
  }, [inspectedGuestId]);
  const rawForInspected = lastRaw !== null && inspectedGuest !== undefined && lastRaw.guestId === inspectedGuest.id
    ? lastRaw.file
    : null;

  const tableHeading = table.name.trim() !== ""
    ? `Table ${String(table.number)} · ${table.name.trim()} · ${String(seated.size)} of ${String(table.seats)} seats`
    : `Table ${String(table.number)} · ${String(seated.size)} of ${String(table.seats)} seats`;

  const applyPhoto = async (guest: Guest, seat: number, file: Blob, adjust?: CropAdjust): Promise<void> => {
    if (onAttachPhoto === undefined) return;
    setWorkingSeat(seat);
    setPhotoError(null);
    try {
      const outcome = await onAttachPhoto(guest.id, file, adjust);
      if (!outcome.ok) {
        // Stopped by the desk (a delete began, or the page went): there is nothing to say here.
        if (outcome.reason !== "stopped") setPhotoError(PHOTO_REFUSAL_WORDS[outcome.reason]);
        return;
      }
      setLastRaw({ guestId: guest.id, file });
      onNotice?.(outcome.kept
        ? "Portrait saved on this device."
        : "Portrait added for this visit only: it could not be kept on this device.");
    } finally {
      setWorkingSeat(null);
    }
  };

  const handleSeatClick = (seat: number, guest: Guest | undefined): void => {
    setPhotoError(null);
    if (moving !== null) {
      if (guest === undefined) {
        onPlace(table.id, seat);
        return;
      }
      if (guest.id === moving) {
        onChoose(guest.id);
        return;
      }
      if (onSwap !== undefined) {
        onSwap(moving, guest.id);
        return;
      }
      onChoose(guest.id);
      return;
    }
    if (guest === undefined) {
      setInspectedSeat(null);
      return;
    }
    setInspectedSeat((was) => (was === seat ? null : seat));
    setReframeOpen(false);
    setPanX(0);
    setPanY(null);
    setZoom(1);
    setLastRaw(null);
  };

  const handleSeatKeyDown = (event: KeyboardEvent<HTMLButtonElement>, seat: number): void => {
    const total = table.seats;
    if (total <= 1) return;
    let nextSeat: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextSeat = (seat % total) + 1;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextSeat = seat === 1 ? total : seat - 1;
    } else if (event.key === "Escape" && inspectedSeat !== null) {
      event.preventDefault();
      setInspectedSeat(null);
      setReframeOpen(false);
      return;
    }
    if (nextSeat !== null) {
      event.preventDefault();
      seatRefs.current.get(nextSeat)?.focus();
    }
  };

  const handleSeatPaste = (event: ClipboardEvent, seat: number, guest: Guest | undefined): void => {
    if (guest === undefined || onAttachPhoto === undefined) return;
    const file = clipboardImage(event);
    if (file === null) return;
    event.preventDefault();
    // The card listens for a paste too: one paste attaches one portrait, to this seat's guest.
    event.stopPropagation();
    setInspectedSeat(seat);
    void applyPhoto(guest, seat, file);
  };

  const handleDragStart = (event: DragEvent<HTMLButtonElement>, guest: Guest): void => {
    event.dataTransfer.setData(GUEST_DRAG_MIME, guest.id);
    event.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (event: DragEvent<HTMLButtonElement>, seat: number): void => {
    const hasGuest = event.dataTransfer.types.includes(GUEST_DRAG_MIME);
    const hasFiles = event.dataTransfer.types.includes("Files");
    if (!hasGuest && !hasFiles) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = hasFiles ? "copy" : "move";
    if (dragOverSeat !== seat) setDragOverSeat(seat);
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>, seat: number, targetGuest: Guest | undefined): void => {
    event.preventDefault();
    setDragOverSeat(null);

    const draggedGuestId = event.dataTransfer.getData(GUEST_DRAG_MIME);
    if (draggedGuestId !== "") {
      if (targetGuest === undefined) {
        if (onDropGuest !== undefined) onDropGuest(draggedGuestId, table.id, seat);
        else onChoose(draggedGuestId);
      } else if (targetGuest.id !== draggedGuestId && onSwap !== undefined) {
        onSwap(draggedGuestId, targetGuest.id);
      }
      return;
    }

    const image = firstImageFile(event.dataTransfer.files);
    if (image !== null && targetGuest !== undefined) {
      setInspectedSeat(seat);
      void applyPhoto(targetGuest, seat, image);
    }
  };

  const onFileInput = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = firstImageFile(event.target.files);
    event.target.value = "";
    if (file === null || inspectedGuest === undefined || inspectedSeat === null) return;
    void applyPhoto(inspectedGuest, inspectedSeat, file);
  };

  const applyReframe = (): void => {
    if (inspectedGuest === undefined || inspectedSeat === null || rawForInspected === null) return;
    void applyPhoto(inspectedGuest, inspectedSeat, rawForInspected, panY === null ? { panX, zoom } : { panX, panY, zoom });
  };

  const inspectedPhotoUrl = inspectedGuest?.photoId !== undefined && inspectedGuest.photoId !== null
    ? photoUrls.get(inspectedGuest.photoId)
    : undefined;

  return (
    <div
      className="gl-ring-card"
      data-register={ground === "dark" ? "forest" : "ivory"}
      data-ring-ground={ground === "dark" ? "dark" : "ivory"}
      data-testid="table-ring"
      onPaste={(event) => {
        if (inspectedSeat !== null) handleSeatPaste(event, inspectedSeat, inspectedGuest);
      }}
    >
      <div className="gl-ring-card__head">
        <div className="gl-ring-card__titles">
          <p className="gl-ring-card__eyebrow">Seating &amp; Capacity</p>
          <p className="gl-ring-card__title">{tableHeading}</p>
        </div>
        <div className="gl-ring-card__controls" role="group" aria-label="Table diagram options">
          {onShapeChange !== undefined && (
            <div className="gl-ring-seg" role="group" aria-label="Table shape">
              <button
                type="button"
                className="gl-ring-seg__btn"
                aria-pressed={shape === "round"}
                onClick={() => { onShapeChange("round"); }}
              >
                Round
              </button>
              <button
                type="button"
                className="gl-ring-seg__btn"
                aria-pressed={shape === "rectangular"}
                onClick={() => { onShapeChange("rectangular"); }}
              >
                Long
              </button>
              <button
                type="button"
                className="gl-ring-seg__btn"
                aria-pressed={shape === "top-table"}
                title="Seated on one side, facing the room"
                onClick={() => { onShapeChange("top-table"); }}
              >
                One-sided
              </button>
            </div>
          )}
          {onSeatsChange !== undefined && (
            <div className="gl-ring-seg gl-ring-stepper" role="group" aria-label={`Seat count for Table ${String(table.number)}`}>
              <button
                type="button"
                className="gl-ring-seg__btn gl-ring-stepper__btn"
                aria-label="Fewer seats"
                disabled={table.seats <= SEATS_MIN}
                onClick={() => { onSeatsChange(Math.max(SEATS_MIN, table.seats - 1)); }}
              >
                −
              </button>
              <span className="gl-ring-stepper__value" aria-live="polite">
                {`${String(table.seats)} / ${String(maxSeats)}`}
              </span>
              <button
                type="button"
                className="gl-ring-seg__btn gl-ring-stepper__btn"
                aria-label="More seats"
                disabled={table.seats >= maxSeats}
                onClick={() => { onSeatsChange(Math.min(maxSeats, table.seats + 1)); }}
              >
                +
              </button>
            </div>
          )}
          <div className="gl-ring-seg" role="group" aria-label="Seat label style">
            <button
              type="button"
              className="gl-ring-seg__btn"
              aria-pressed={labelMode === "initials"}
              onClick={() => { setLabelMode("initials"); }}
            >
              Initials
            </button>
            <button
              type="button"
              className="gl-ring-seg__btn"
              aria-pressed={labelMode === "short"}
              onClick={() => { setLabelMode("short"); }}
            >
              Names
            </button>
          </div>
          <button
            type="button"
            className="gl-ring-seg__btn gl-ring-seg__btn--single"
            onClick={() => { setGround((was) => (was === "dark" ? "ivory" : "dark")); }}
          >
            {ground === "dark" ? "Ivory card" : "Dark card"}
          </button>
        </div>
      </div>

      <div className="gl-ring-scroll" ref={scrollRef}>
        <div
          className="gl-ring-stage"
          style={ringStageStyle(layout.width, layout.height)}
          role="group"
          aria-label={`Seating diagram for Table ${String(table.number)}`}
        >
          <svg
            className="gl-ring-svg"
            viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`}
            aria-hidden="true"
          >
            {layout.table.shape === "round" ? (
              <circle
                className="gl-ring-table"
                cx={layout.table.cx}
                cy={layout.table.cy}
                r={layout.table.rx}
              />
            ) : (
              <rect
                className="gl-ring-table"
                x={layout.table.cx - layout.table.rx}
                y={layout.table.cy - layout.table.ry}
                width={layout.table.rx * 2}
                height={layout.table.ry * 2}
                rx={10}
              />
            )}
            {layout.table.shape === "top-table" && (
              <line
                className="gl-ring-facing"
                x1={layout.table.cx - layout.table.rx * 0.45}
                y1={layout.table.cy + layout.table.ry + 12}
                x2={layout.table.cx + layout.table.rx * 0.45}
                y2={layout.table.cy + layout.table.ry + 12}
              />
            )}
          </svg>

          {layout.seats.map((spot) => {
            const guest = seated.get(spot.seat);
            const photoUrl = guest?.photoId !== undefined && guest.photoId !== null
              ? photoUrls.get(guest.photoId)
              : undefined;
            const isMovingThis = guest !== undefined && moving === guest.id;
            const isInspected = inspectedSeat === spot.seat && guest !== undefined;
            const isDropTarget = dragOverSeat === spot.seat;
            const isBusy = workingSeat === spot.seat;
            const seatAria = guest === undefined
              ? moving !== null
                ? `Seat ${String(spot.seat)}, empty — place guest here`
                : `Seat ${String(spot.seat)}, empty`
              : moving !== null && moving !== guest.id
                ? `Seat ${String(spot.seat)}: ${guest.name} — swap seats`
                : `Seat ${String(spot.seat)}: ${guest.name}${guest.party !== "" ? `, ${guest.party}` : ""}`;

            return (
              <div key={spot.seat} className="gl-ring-slot">
                <button
                  ref={(node) => {
                    if (node === null) seatRefs.current.delete(spot.seat);
                    else seatRefs.current.set(spot.seat, node);
                  }}
                  type="button"
                  className="gl-ring-seat"
                  style={{ left: pct(spot.x, layout.width), top: pct(spot.y, layout.height) }}
                  data-empty={guest === undefined ? "true" : undefined}
                  data-selected={isInspected ? "true" : undefined}
                  data-drop={isDropTarget ? "true" : undefined}
                  data-eager={moving !== null && guest === undefined ? "true" : undefined}
                  aria-label={seatAria}
                  aria-pressed={isMovingThis || isInspected}
                  draggable={guest !== undefined}
                  onClick={() => { handleSeatClick(spot.seat, guest); }}
                  onKeyDown={(event) => { handleSeatKeyDown(event, spot.seat); }}
                  onPaste={(event) => { handleSeatPaste(event, spot.seat, guest); }}
                  onDragStart={(event) => { if (guest !== undefined) handleDragStart(event, guest); }}
                  onDragOver={(event) => { handleDragOver(event, spot.seat); }}
                  onDragLeave={() => { if (dragOverSeat === spot.seat) setDragOverSeat(null); }}
                  onDrop={(event) => { handleDrop(event, spot.seat, guest); }}
                >
                  {isBusy ? (
                    <ActivityIndicator size={20} />
                  ) : guest !== undefined ? (
                    <GuestAvatar guestName={guest.name} party={guest.party} photoUrl={photoUrl} size="md" />
                  ) : (
                    <span className="gl-ring-seat__num" aria-hidden="true">{String(spot.seat)}</span>
                  )}
                </button>
                {guest !== undefined && (
                  <span
                    className="gl-ring-label"
                    style={{ left: pct(spot.labelX, layout.width), top: pct(spot.labelY, layout.height) }}
                    data-align={spot.labelHorizontal === "start" ? "start" : spot.labelHorizontal === "end" ? "end" : "middle"}
                    data-valign={spot.labelVertical === "above" ? "above" : spot.labelVertical === "below" ? "below" : "middle"}
                    aria-hidden="true"
                  >
                    {compactSeatLabel(guest.name, labelMode)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {overflows && (
        <p className="gl-ring-hint gl-ring-hint--scroll">Scroll sideways to see every seat.</p>
      )}

      <p className="gl-ring-hint">
        Choose a guest to add a photo or swap seats. You can also drop a photo onto a seat, or select a seat and paste a picture.
      </p>

      {workingSeat !== null && (
        <ActivityStatus className="gl-ring-status">Preparing portrait…</ActivityStatus>
      )}

      {photoError !== null && (
        <p className="gl-ring-error" role="alert">{photoError}</p>
      )}

      {inspectedGuest !== undefined && inspectedSeat !== null && (
        <div className="gl-ring-inspector" role="region" aria-labelledby={`${id}-seat-name`}>
          <div className="gl-ring-inspector__who">
            <GuestAvatar guestName={inspectedGuest.name} party={inspectedGuest.party} photoUrl={inspectedPhotoUrl} size="lg" />
            <div className="gl-ring-inspector__meta">
              <p className="gl-ring-inspector__seat">{`Seat ${String(inspectedSeat)} of ${String(table.seats)}`}</p>
              <p className="gl-ring-inspector__name" id={`${id}-seat-name`}>{inspectedGuest.name}</p>
              {inspectedGuest.party !== "" && (
                <p className="gl-ring-inspector__party">{inspectedGuest.party}</p>
              )}
            </div>
          </div>

          <div className="gl-ring-inspector__actions">
            {onAttachPhoto !== undefined && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
                  className="gl-sr-only"
                  tabIndex={-1}
                  aria-label={`Choose portrait for ${inspectedGuest.name}`}
                  onChange={onFileInput}
                />
                <button
                  ref={photoButtonRef}
                  type="button"
                  className="gl-ring-action gl-ring-action--primary"
                  disabled={workingSeat !== null}
                  onClick={() => { fileInputRef.current?.click(); }}
                >
                  {inspectedPhotoUrl !== undefined ? "Change photo" : "Add photo"}
                </button>
              </>
            )}
            {inspectedPhotoUrl !== undefined && rawForInspected !== null && (
              <button
                type="button"
                className="gl-ring-action"
                aria-expanded={reframeOpen}
                onClick={() => { setReframeOpen((was) => !was); }}
              >
                Adjust framing
              </button>
            )}
            {inspectedPhotoUrl !== undefined && onRemovePhoto !== undefined && (
              <button
                type="button"
                className="gl-ring-action"
                disabled={workingSeat !== null}
                onClick={() => {
                  void onRemovePhoto(inspectedGuest.id);
                  setReframeOpen(false);
                  setLastRaw(null);
                  // This button goes with the picture: the keyboard moves to the one that adds a photo.
                  photoButtonRef.current?.focus();
                }}
              >
                Remove photo
              </button>
            )}
            <button
              type="button"
              className="gl-ring-action"
              onClick={() => { onChoose(inspectedGuest.id); }}
            >
              Move or swap
            </button>
            <button
              type="button"
              className="gl-ring-action"
              onClick={() => {
                const seat = inspectedSeat;
                setInspectedSeat(null);
                setReframeOpen(false);
                // The inspector closes: the keyboard goes back to the seat it was opened from.
                seatRefs.current.get(seat)?.focus();
              }}
            >
              Done
            </button>
          </div>

          {reframeOpen && rawForInspected !== null && (
            <div className="gl-ring-reframe" role="group" aria-label="Portrait framing">
              <label className="gl-ring-reframe__slider">
                <span>Zoom</span>
                <input
                  type="range"
                  min={1}
                  max={2.4}
                  step={0.1}
                  value={zoom}
                  onChange={(event) => { setZoom(Number(event.target.value)); }}
                />
              </label>
              <label className="gl-ring-reframe__slider">
                <span>Horizontal</span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={panX}
                  onChange={(event) => { setPanX(Number(event.target.value)); }}
                />
              </label>
              <label className="gl-ring-reframe__slider">
                <span>Vertical</span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={panY ?? DEFAULT_PAN_Y}
                  onChange={(event) => { setPanY(Number(event.target.value)); }}
                />
              </label>
              <button
                type="button"
                className="gl-ring-action gl-ring-action--primary"
                disabled={workingSeat !== null}
                onClick={applyReframe}
              >
                Apply framing
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
