import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { exportFileName, toCsv } from "../../lib/guest-list/export.js";
import { SEATS_DEFAULT, SEATS_MAX, SEATS_MIN, TABLES_MAX, type GuestList } from "../../lib/guest-list/model.js";
import type { Sheet } from "../../lib/guest-list/paper.js";
import type { PlanTableSpec, PlanTables } from "../../lib/guest-list/plan-tables.js";
import { seatEveryone, summary } from "../../lib/guest-list/seating.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { counted, DELETE_HELD, deleteQuestion, FILE_ASKED, keepingLine, NOT_DELETED, NOT_YET_PRINTED, printedOn, shortDay, tablesChangedWords, weekday, type DeleteAsked } from "./words.js";

// ---------------------------------------------------------------------------
// The forest panel beside the sheet: the event's three facts, the one next
// step (chosen by the list's state), what is still needed before the paper,
// the four sheets, and the list's keeping: where it is kept and until when,
// downloading it, deleting it (asked here, never in a browser dialog) and
// undoing the last change.
// ---------------------------------------------------------------------------

/** What the one read of the plan found. */
export type RoomState =
  | { readonly status: "waiting" }
  | { readonly status: "ready"; readonly name: string; readonly tables: PlanTables; readonly tableSpecs?: readonly PlanTableSpec[] }
  | { readonly status: "failed" };

export type NextStep =
  | { readonly kind: "paste" }
  | { readonly kind: "room-tables"; readonly count: number }
  | { readonly kind: "set-tables" }
  | { readonly kind: "seat" }
  | { readonly kind: "print" };

/** The one next step, in this order: paste, tables, seat everyone, print. */
export function nextStep(list: GuestList, room: RoomState): NextStep {
  const counts = summary(list);
  if (counts.guests === 0) return { kind: "paste" };
  if (counts.tables === 0) {
    const fromRoom = room.status === "ready" ? Math.min(room.tables.tables, TABLES_MAX) : 0;
    return fromRoom > 0 ? { kind: "room-tables", count: fromRoom } : { kind: "set-tables" };
  }
  // Seating everyone is offered only while it would seat someone: a party too
  // large for every free stretch stays to seat, and the paper comes next.
  if (counts.toSeat > 0 && counts.freeSeats > 0 && summary(seatEveryone(list)).seated > counts.seated) {
    return { kind: "seat" };
  }
  return { kind: "print" };
}

/** A sheet's address. It carries the kit's switch, so a device that cannot remember it still reaches the paper. */
export function paperAddress(planId: string, sheet: Sheet): string {
  return `/plan/${planId}/guests/paper?kit=on&sheet=${sheet}`;
}

/** How long the downloaded file's address is kept before it is let go. */
const DOWNLOAD_ADDRESS_KEPT_MS = 10_000;

/** The list as a file the planner keeps: made here, handed over, never sent. */
function download(list: GuestList, title: string): void {
  const url = URL.createObjectURL(new Blob([toCsv(list)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = exportFileName(title, list.eventDate);
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers (Safari) read the file after the click returns: its address is let go only after a while.
  window.setTimeout(() => { URL.revokeObjectURL(url); }, DOWNLOAD_ADDRESS_KEPT_MS);
}

export interface GuestPanelProps {
  readonly planId: string;
  readonly list: GuestList;
  /** The event's name as shown: the list's title, else the plan's name. */
  readonly title: string;
  readonly kept: boolean;
  /** False while a list may be kept here that the page could not read: deleting is not offered then. */
  readonly canDelete: boolean;
  readonly canUndo: boolean;
  readonly room: RoomState;
  readonly tablesFormOpen: boolean;
  /** Takes the next step's control, to move focus to it after a step. */
  readonly nextRef: (element: HTMLElement | null) => void;
  readonly tablesFieldRef: (element: HTMLInputElement | null) => void;
  readonly onPaste: () => void;
  readonly onUseRoomTables: () => void;
  readonly onOpenTablesForm: () => void;
  readonly onCloseTablesForm: () => void;
  /** Returns false when the numbers change nothing (a blank one). */
  readonly onSetTables: (count: number, seats: number) => boolean;
  readonly onSeatEveryone: () => void;
  readonly onUndo: () => void;
  /** A delete is going: everything here but the delete itself is held still. */
  readonly deleting: boolean;
  /** The planner says they have the file this very list was downloaded to. */
  readonly onHaveFile: () => void;
  /** The browser refused the last delete asked for here, and it has not been asked for again. */
  readonly deleteRefused: boolean;
  /** The delete's question is being asked, about the list as it is now. */
  readonly onAskErase: () => void;
  readonly onErase: () => Promise<Erased>;
}

/**
 * How a delete ended. "gone", or "refused" by the browser (`deleteRefused` says so from then on).
 * "changed" and "kept-over": the list was no longer the one the question was
 * about, so nothing was deleted and it is asked anew. "busy" and "not-seen":
 * the list kept here could not be compared with that one, and nothing was deleted.
 */
export type Erased = "gone" | "refused" | Exclude<DeleteAsked, "first"> | keyof typeof DELETE_HELD;

/** A ref that puts its elements out of reach of the pointer, the keyboard and a screen reader while `held`. React 18 has no property for it. */
export function useHeldStill(held: boolean): (element: HTMLElement | null) => void {
  return useCallback((element: HTMLElement | null) => { element?.toggleAttribute("inert", held); }, [held]);
}

export function GuestPanel(props: GuestPanelProps): ReactElement {
  const { planId, list, title, kept, canUndo, room } = props;
  const still = useHeldStill(props.deleting);
  /**
   * The very list last handed over as a file. The browser never says whether the file was saved or its
   * dialog cancelled, so where it is not keeping the list the planner is asked, for as long as this is
   * the list on the page: after a change, the file no longer holds what would be lost.
   */
  const [handedOver, setHandedOver] = useState<GuestList | null>(null);
  const id = useId();
  const counts = summary(list);
  const step = nextStep(list, room);

  const owed: { readonly text: string; readonly aside?: string }[] = [];
  if (counts.toSeat > 0) owed.push({ text: `${counted(counts.toSeat, "guest has", "guests have")} no seat` });
  if (counts.tables === 0) owed.push({ text: "There are no tables yet" });
  // The version belongs to the paper as a whole (all four sheets), so these speak of the paper.
  if (list.paperVersion === 0 || list.printedAt === null) {
    owed.push({ text: "The paper is not yet printed" });
  } else if (list.changedSincePrint) {
    owed.push({ text: "The paper has changed since it was printed", aside: printedOn(list.printedAt) });
  }

  const sheets: readonly { readonly sheet: Sheet; readonly label: string; readonly aside: string }[] = [
    { sheet: "table-plan", label: "Table plan for the door", aside: list.paperVersion > 0 ? `Version ${String(list.paperVersion)}` : NOT_YET_PRINTED },
    { sheet: "by-table", label: "Guests by table", aside: counted(counts.tables, "table", "tables") },
    { sheet: "place-cards", label: "Place cards", aside: counted(counts.seated, "card", "cards") },
    { sheet: "host-guide", label: "Host & VIP guide", aside: "Private · portraits" },
    { sheet: "covers", label: "Covers by table, for the caterer", aside: "No names" },
  ];

  return (
    <aside className="gl-panel" data-register="forest" aria-label="The event">
      <div className="gl-panel__body">
        <div className="gl-panel__head">
          <p className="gl-eyebrow">The event</p>
          <h2 className="gl-panel__title" translate="no">{title}</h2>
        </div>

        <div className="gl-facts">
          <div>
            <b>{list.eventDate === null ? "Not set" : shortDay(list.eventDate)}</b>
            <span>{list.eventDate === null ? "date" : weekday(list.eventDate)}</span>
          </div>
          <div><b>{String(counts.guests)}</b><span>{counts.guests === 1 ? "guest" : "guests"}</span></div>
          <div><b>{String(counts.tables)}</b><span>{counts.tables === 1 ? "table" : "tables"}</span></div>
        </div>

        <section className="gl-panel__section" aria-labelledby={`${id}-next`} ref={still}>
          <h3 className="gl-eyebrow" id={`${id}-next`}>Next step</h3>
          {props.tablesFormOpen ? (
            <SetTablesForm list={list} firstRef={props.tablesFieldRef} onSet={props.onSetTables} onCancel={props.onCloseTablesForm} />
          ) : (
            <div className="gl-actions">
              {step.kind === "paste" && (
                <button type="button" ref={props.nextRef} className="gl-button gl-button--primary" onClick={props.onPaste}>Paste a list</button>
              )}
              {step.kind === "room-tables" && (
                <button type="button" ref={props.nextRef} className="gl-button gl-button--primary" onClick={props.onUseRoomTables}>
                  {`Use the room's ${String(step.count)} tables`}
                </button>
              )}
              {step.kind === "set-tables" && (
                <button type="button" ref={props.nextRef} className="gl-button gl-button--primary" onClick={props.onOpenTablesForm}>Set the tables</button>
              )}
              {step.kind === "seat" && (
                <button type="button" ref={props.nextRef} className="gl-button gl-button--primary" onClick={props.onSeatEveryone}>Seat everyone</button>
              )}
              {step.kind === "print" && (
                <Link ref={props.nextRef} className="gl-button gl-button--primary" to={paperAddress(planId, "table-plan")}>Print the table plan</Link>
              )}
              <Link className="gl-button gl-button--quiet" to={`/plan/${planId}`}>Open the room</Link>
            </div>
          )}
          {step.kind === "set-tables" && room.status === "waiting" && (
            <ActivityStatus className="gl-panel__working">Counting the room's tables…</ActivityStatus>
          )}
        </section>

        <section className="gl-panel__section" aria-labelledby={`${id}-owed`}>
          <h3 className="gl-eyebrow" id={`${id}-owed`}>Still needed</h3>
          {owed.length === 0 ? (
            <p className="gl-panel__note">Nothing else is needed for the paper.</p>
          ) : (
            <ul className="gl-owed">
              {owed.map((line) => (
                <li key={line.text}>
                  <span>{line.text}</span>
                  {line.aside !== undefined && <small>{line.aside}</small>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="gl-panel__section" aria-labelledby={`${id}-paper`} ref={still}>
          <h3 className="gl-eyebrow" id={`${id}-paper`}>Paper</h3>
          <ul className="gl-paper">
            {sheets.map((sheet) => (
              <li key={sheet.sheet}>
                <Link className="gl-paper__link" to={paperAddress(planId, sheet.sheet)}>{sheet.label}</Link>
                <small>{sheet.aside}</small>
              </li>
            ))}
          </ul>
        </section>

        <section className="gl-panel__section gl-keeping" aria-label="Keeping the list">
          {kept && <p className="gl-panel__note">{keepingLine(list)}</p>}
          <div className="gl-actions" ref={still}>
            <button
              type="button"
              className="gl-button gl-button--quiet"
              onClick={() => {
                download(list, title);
                setHandedOver(list);
              }}
            >
              Download the list
            </button>
            {/* Never disabled: the last step back is taken with the keyboard on it, which would drop off the page. */}
            <button
              type="button"
              className="gl-button gl-button--quiet"
              aria-disabled={!canUndo}
              onClick={() => { if (canUndo) props.onUndo(); }}
            >
              Undo
            </button>
          </div>
          {/* Always on the page, so that what appears in it is read out. */}
          <p className="gl-panel__note gl-file-asked" role="status">{!kept && handedOver === list ? FILE_ASKED : ""}</p>
          {!kept && handedOver === list && (
            <div className="gl-actions" ref={still}>
              <button
                type="button"
                className="gl-button gl-button--quiet"
                onClick={() => {
                  setHandedOver(null);
                  props.onHaveFile();
                }}
              >
                I have the file
              </button>
            </div>
          )}
          {props.canDelete && <DeleteList guests={counts.guests} refused={props.deleteRefused} onAsk={props.onAskErase} onErase={props.onErase} />}
        </section>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Setting the tables by hand: two numbers. A blank number changes nothing.
// ---------------------------------------------------------------------------

interface SetTablesFormProps {
  readonly list: GuestList;
  readonly firstRef: (element: HTMLInputElement | null) => void;
  readonly onSet: (count: number, seats: number) => boolean;
  readonly onCancel: () => void;
}

function numberIn(field: string): number {
  return field.trim() === "" ? Number.NaN : Number(field);
}

function SetTablesForm({ list, firstRef, onSet, onCancel }: SetTablesFormProps): ReactElement {
  const id = useId();
  /** The tables the typed number was meant for: which they are, not how many. */
  const tablesNow = list.tables.map((table) => table.id).join(" ");
  /** The planner's own number, and the tables there were as they typed it. Null shows how many there are. */
  const [typed, setTyped] = useState<{ readonly count: string; readonly tables: string } | null>(null);
  const [seats, setSeats] = useState(String(SEATS_DEFAULT));
  const [missing, setMissing] = useState(false);
  /** A typed number was meant for other tables, and was not used. */
  const [changed, setChanged] = useState(false);
  const count = typed?.count ?? (list.tables.length > 0 ? String(list.tables.length) : "");

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    // A number typed for the tables as they were could take away one another tab has just added, with its guests' seats.
    if (typed !== null && typed.tables !== tablesNow) {
      setTyped(null);
      setChanged(true);
      setMissing(false);
      return;
    }
    setChanged(false);
    setMissing(!onSet(numberIn(count), numberIn(seats)));
  };

  return (
    <form className="gl-tables-form" aria-label="Set the tables" onSubmit={submit}>
      <div className="gl-fields">
        <div className="gl-field">
          <label className="gl-field__label" htmlFor={`${id}-count`}>Tables</label>
          <input
            ref={firstRef}
            id={`${id}-count`}
            className="gl-input gl-input--number"
            type="number"
            inputMode="numeric"
            min={0}
            max={TABLES_MAX}
            value={count}
            onChange={(event) => {
              setTyped({ count: event.target.value, tables: tablesNow });
              setMissing(false);
              setChanged(false);
            }}
          />
        </div>
        <div className="gl-field">
          <label className="gl-field__label" htmlFor={`${id}-seats`}>
            {list.tables.length > 0 ? "Seats at each new table" : "Seats at each table"}
          </label>
          <input
            id={`${id}-seats`}
            className="gl-input gl-input--number"
            type="number"
            inputMode="numeric"
            min={SEATS_MIN}
            max={SEATS_MAX}
            value={seats}
            onChange={(event) => { setSeats(event.target.value); setMissing(false); }}
          />
        </div>
      </div>
      {missing && <p className="gl-field__error" role="alert">Both numbers are needed.</p>}
      {changed && <p className="gl-field__error" role="alert">{tablesChangedWords(list.tables.length)}</p>}
      <div className="gl-actions">
        <button type="submit" className="gl-button gl-button--primary">Set the tables</button>
        <button type="button" className="gl-button gl-button--quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Deleting the list from this device: asked here, in two steps, with the
// safe answer first under the keyboard.
// ---------------------------------------------------------------------------

/** How long a question just put takes no pointer's press for its answer: the reach of a double click's second press. */
const ASKED_SETTLE_MS = 500;

interface DeleteListProps {
  readonly guests: number;
  readonly refused: boolean;
  readonly onAsk: () => void;
  readonly onErase: () => Promise<Erased>;
}

function DeleteList({ guests, refused, onAsk, onErase }: DeleteListProps): ReactElement {
  const id = useId();
  /** The question on the page, or null. */
  const [asked, setAsked] = useState<DeleteAsked | null>(null);
  const [erasing, setErasing] = useState(false);
  /** Why the last press deleted nothing, when the list kept here could not be compared with the one asked about. */
  const [held, setHeld] = useState<keyof typeof DELETE_HELD | null>(null);
  /** The keyboard has been put back on the button after a question. */
  const [back, setBack] = useState(true);
  const keepRef = useRef<HTMLButtonElement>(null);
  const askRef = useRef<HTMLButtonElement>(null);
  const saidRef = useRef<HTMLParagraphElement>(null);
  const wasAsked = useRef(false);
  /** A delete was pressed here. What is said of one from before this page was opened moves nothing. */
  const pressed = useRef(false);
  /** When the question was put, on the clock the browser gives a press its moment by. */
  const putAt = useRef(0);

  // Asked, or asked anew, the safe answer is under the keyboard: a second press of the key deletes nothing unread.
  // It waits for the delete to have ended, as a browser gives no focus to a button that is off.
  useEffect(() => {
    if (asked === null) {
      if (wasAsked.current) askRef.current?.focus();
      setBack(true);
    } else if (!erasing) {
      putAt.current = performance.now();
      keepRef.current?.focus();
    }
    wasAsked.current = asked !== null;
  }, [asked, erasing]);

  const said = !back ? "" : held !== null ? DELETE_HELD[held] : refused ? NOT_DELETED : "";
  // The keyboard's move brings the button into sight, which leaves it at the window's foot, and these words below that.
  useEffect(() => {
    if (said !== "" && pressed.current) saidRef.current?.scrollIntoView({ block: "nearest" });
  }, [said]);

  const ask = (): void => {
    onAsk();
    setBack(false);
    setHeld(null);
    setAsked("first");
  };

  const erase = async (): Promise<void> => {
    if (erasing) return;
    pressed.current = true;
    setErasing(true);
    let end: Erased = "refused";
    try {
      end = await onErase();
    } finally {
      setErasing(false);
      setAsked(end === "changed" || end === "kept-over" ? end : null);
      setHeld(end === "busy" || end === "not-seen" ? end : null);
    }
  };

  const keep = (): void => { setAsked(null); };

  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || erasing) return;
    event.preventDefault();
    keep();
  };

  return (
    <>
      {asked === null ? (
        <button ref={askRef} type="button" className="gl-button gl-button--quiet" onClick={ask}>
          Delete the list from this device
        </button>
      ) : (
        <div className="gl-confirm" role="group" aria-labelledby={`${id}-question`} onKeyDown={onKey}>
          <p className="gl-confirm__question" id={`${id}-question`} role={asked === "first" ? undefined : "alert"}>{deleteQuestion(guests, asked)}</p>
          <div className="gl-actions">
            <button
              type="button"
              className="gl-button gl-button--alert"
              aria-busy={erasing}
              aria-disabled={erasing}
              onClick={(event) => {
                // A pointer's press so soon after the question was put was meant for what stood here before it:
                // the button that asks, or this one with another number. The keys (no count) answer at once.
                if (event.detail !== 0 && event.timeStamp - putAt.current < ASKED_SETTLE_MS) return;
                void erase();
              }}
            >
              {erasing && <ActivityIndicator size={16} />}
              {erasing ? "Deleting the list…" : guests > 0 ? `Delete ${counted(guests, "name", "names")} for good` : "Delete the list for good"}
            </button>
            <button ref={keepRef} type="button" className="gl-button gl-button--quiet" disabled={erasing} onClick={keep}>
              Keep the list
            </button>
          </div>
        </div>
      )}
      {/* Always on the page, so that what appears in it is read out: once the keyboard is back on the button above
          it, as a screen reader drops words that come just before a move of the keyboard. */}
      <p ref={saidRef} className="gl-keeping__said" role="status">{said}</p>
    </>
  );
}
