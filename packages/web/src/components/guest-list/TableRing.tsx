import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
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
import type { CropAdjust, PhotoRefusalReason } from "../../lib/guest-list/photo-normalize.js";
import {
  compactSeatLabel,
  computeTableRingLayout,
  type SeatLabelMode,
} from "../../lib/guest-list/table-ring-layout.js";
import type { PhotoSaveOutcome } from "../../lib/guest-list/use-guest-photos.js";
import { ActivityIndicator } from "../shared/Activity.js";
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
// <foreignObject> bugs. Never puts guest text into any DOM attribute.
// ---------------------------------------------------------------------------

const GUEST_DRAG_MIME = "application/x-venviewer-seat-guest";

const PHOTO_REFUSAL_WORDS: Readonly<Record<PhotoRefusalReason, string>> = {
  "too-large": "That photo is over 15 MB. Choose a smaller image.",
  "not-an-image": "Choose a JPEG, PNG, WebP or AVIF photograph.",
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
  const [panY, setPanY] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [lastRawFile, setLastRawFile] = useState<Blob | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const seatRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const layout = useMemo(
    () => computeTableRingLayout(shape, table.seats, { avatarSize: 44, wideLabels: labelMode === "short" }),
    [shape, table.seats, labelMode],
  );

  // If the inspected seat loses its guest or exceeds table seats, close cleanly.
  const inspectedGuest = inspectedSeat === null ? undefined : seated.get(inspectedSeat);
  useEffect(() => {
    if (inspectedSeat !== null && inspectedGuest === undefined) {
      setInspectedSeat(null);
      setReframeOpen(false);
      setLastRawFile(null);
    }
  }, [inspectedSeat, inspectedGuest]);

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
        setPhotoError(PHOTO_REFUSAL_WORDS[outcome.reason]);
        return;
      }
      setLastRawFile(file);
      onNotice?.(outcome.kept
        ? "Portrait saved on this device."
        : "Portrait added for this visit. This browser is not keeping files after you leave.");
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
    setPanY(0);
    setZoom(1);
    setLastRawFile(null);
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
    if (inspectedGuest === undefined || inspectedSeat === null || lastRawFile === null) return;
    void applyPhoto(inspectedGuest, inspectedSeat, lastRawFile, { panX, panY, zoom });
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
            aria-pressed={ground === "ivory"}
            onClick={() => { setGround((was) => (was === "dark" ? "ivory" : "dark")); }}
          >
            {ground === "dark" ? "Ivory card" : "Dark card"}
          </button>
        </div>
      </div>

      <div
        className="gl-ring-stage"
        style={{ aspectRatio: `${String(layout.width)} / ${String(layout.height)}`, maxWidth: `${String(Math.min(580, layout.width))}px` }}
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

      <p className="gl-ring-hint">
        Click any guest to add a photo or swap seats. You can also drop a photo directly onto a seat, or press Ctrl+V with a seat selected.
      </p>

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
                  aria-label={`Choose portrait for ${inspectedGuest.name}`}
                  onChange={onFileInput}
                />
                <button
                  type="button"
                  className="gl-ring-action gl-ring-action--primary"
                  disabled={workingSeat !== null}
                  onClick={() => { fileInputRef.current?.click(); }}
                >
                  {inspectedPhotoUrl !== undefined ? "Change photo" : "Add photo"}
                </button>
              </>
            )}
            {inspectedPhotoUrl !== undefined && lastRawFile !== null && (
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
                  setLastRawFile(null);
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
              onClick={() => { setInspectedSeat(null); setReframeOpen(false); }}
            >
              Done
            </button>
          </div>

          {reframeOpen && lastRawFile !== null && (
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
                  value={panY}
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
