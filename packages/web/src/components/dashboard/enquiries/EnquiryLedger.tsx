import { useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { occasionLabel } from "@omnitwin/types";
import { Building2, KeyRound } from "lucide-react";
import type { Enquiry } from "../../../api/enquiries.js";
import { statedGuestCount } from "../../../lib/stated-guest-count.js";
import { StageChip } from "./EnquiryStages.js";
import type { RoomLookup } from "./use-venue-rooms.js";
import {
  eventDateParts, eventLead, groupByReceived, guestsPhrase, messageExcerpt, relativeAge, requestKind, requestWords,
  spokenEventDate, stageTone, venueYear,
} from "./enquiry-desk-format.js";
import { waitedFor } from "./reply-format.js";

// ---------------------------------------------------------------------------
// The ledger: enquiries grouped by when they arrived, each row led by the
// event date because a booker reads a request as "which day, how many, which
// room". One row is in the tab order; the arrow keys (or j and k) move
// between rows and Enter opens one.
// ---------------------------------------------------------------------------

export interface LedgerStamp {
  readonly id: string;
  /** Changes with every new stamp so the chip replays it. */
  readonly key: number;
}

interface EnquiryLedgerProps {
  readonly rows: readonly Enquiry[];
  readonly selectedId: string | null;
  readonly nowMs: number;
  readonly room: RoomLookup;
  /** Every enquiry the filter holds is listed, so each group's count is whole. */
  readonly complete: boolean;
  readonly stamp: LedgerStamp | null;
  /** When each enquiry the reply-time alarm flags arrived, by id. */
  readonly overdueSince?: ReadonlyMap<string, number>;
  /** The enquiries that were decided and whose client may not have been told. */
  readonly untold?: ReadonlySet<string>;
  readonly onOpen: (enquiry: Enquiry) => void;
}

const MOVE_KEYS: Readonly<Record<string, (index: number, last: number) => number>> = {
  ArrowDown: (index, last) => Math.min(last, index + 1),
  j: (index, last) => Math.min(last, index + 1),
  ArrowUp: (index) => Math.max(0, index - 1),
  k: (index) => Math.max(0, index - 1),
  Home: () => 0,
  End: (_, last) => last,
};

export function enquiryName(enquiry: Enquiry): string {
  return enquiry.guestName ?? enquiry.name;
}

/** The name as a title or heading. A request usually arrives with only an
 *  email address, which may then break before its "@" rather than mid-word. */
export function EnquiryNameText({ enquiry }: { readonly enquiry: Enquiry }): ReactElement {
  const name = enquiryName(enquiry);
  const at = name.indexOf("@");
  return at <= 0 ? <>{name}</> : <>{name.slice(0, at)}<wbr />{name.slice(at)}</>;
}

/** What a booker qualifies a request by, in the order they weigh it. An access
 *  request or Venviewer enquiry names itself instead: it asks for no date or
 *  room, and the room it was filed under is only where the inbox keeps it. */
export function enquiryDetails(enquiry: Enquiry, roomName: string | null | undefined): string[] {
  const request = requestKind(enquiry.eventType);
  if (request !== null) return [requestWords(request).label];
  const details: string[] = [];
  const occasion = occasionLabel(enquiry.eventType);
  if (occasion !== null) details.push(occasion);
  const guests = statedGuestCount(enquiry.estimatedGuests);
  if (guests !== null) details.push(guestsPhrase(guests));
  if (roomName !== null && roomName !== undefined) details.push(roomName);
  if (enquiry.configurationId !== null) details.push("layout attached");
  return details;
}

export function EnquiryLedger({ rows, selectedId, nowMs, room, complete, stamp, overdueSince, untold, onOpen }: EnquiryLedgerProps): ReactElement {
  const ledgerRef = useRef<HTMLDivElement>(null);
  const headingIds = useId();
  const [focusId, setFocusId] = useState<string | null>(null);
  const groups = groupByReceived(rows, nowMs);
  const year = venueYear(nowMs);
  const tabbableId = [focusId, selectedId].find((id) => id !== null && rows.some((row) => row.id === id)) ?? rows[0]?.id;

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const move = MOVE_KEYS[event.key];
    if (move === undefined) return;
    const buttons = [...(ledgerRef.current?.querySelectorAll<HTMLButtonElement>("button[data-enquiry-id]") ?? [])];
    const index = buttons.findIndex((button) => button === document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    buttons[move(index, buttons.length - 1)]?.focus();
  };

  return (
    <div className="enq-ledger" ref={ledgerRef} onKeyDown={moveFocus}>
      {groups.map((group, index) => (
        <section key={group.key} aria-labelledby={`${headingIds}-${String(index)}`}>
          <h2 className="enq-group" id={`${headingIds}-${String(index)}`}>
            {group.label}
            {(complete || index < groups.length - 1) && (
              <span className="enq-group__count">
                <span className="vv-sr-only">, </span>
                {group.rows.length.toLocaleString("en-GB")}
              </span>
            )}
          </h2>
          <ul className="enq-rows">
            {group.rows.map((enquiry) => (
              <li key={enquiry.id}>
                <LedgerRow
                  enquiry={enquiry}
                  selected={enquiry.id === selectedId}
                  tabbable={enquiry.id === tabbableId}
                  nowMs={nowMs}
                  year={year}
                  roomName={room(enquiry)?.name ?? null}
                  stampKey={stamp !== null && stamp.id === enquiry.id ? stamp.key : null}
                  overdueSinceMs={overdueSince?.get(enquiry.id) ?? null}
                  untold={untold?.has(enquiry.id) ?? false}
                  onOpen={onOpen}
                  onFocus={setFocusId}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

interface LedgerRowProps {
  readonly enquiry: Enquiry;
  readonly selected: boolean;
  readonly tabbable: boolean;
  readonly nowMs: number;
  readonly year: number;
  readonly roomName: string | null;
  readonly stampKey: number | null;
  /** When it arrived, if it has waited past the reply-time alarm's mark. */
  readonly overdueSinceMs: number | null;
  /** It was decided, and its client may not have been told. */
  readonly untold: boolean;
  readonly onOpen: (enquiry: Enquiry) => void;
  readonly onFocus: (id: string) => void;
}

function LedgerRow({ enquiry, selected, tabbable, nowMs, year, roomName, stampKey, overdueSinceMs, untold, onOpen, onFocus }: LedgerRowProps): ReactElement {
  const request = requestKind(enquiry.eventType);
  const date = eventDateParts(enquiry.preferredDate);
  const passed = eventLead(enquiry.preferredDate, nowMs) === "date has passed";
  const details = enquiryDetails(enquiry, roomName);
  const quote = messageExcerpt(enquiry.message);
  const age = relativeAge(enquiry.createdAt, nowMs);
  // The alarm's own record, read with the list: a reply recorded here since
  // clears the mark at once.
  const waiting = overdueSinceMs !== null && (enquiry.firstResponseAt ?? null) === null ? waitedFor(overdueSinceMs, nowMs) : null;

  return (
    <button
      type="button"
      className="enq-row"
      data-tone={stageTone(enquiry.state)}
      data-enquiry-id={enquiry.id}
      aria-current={selected ? "true" : undefined}
      tabIndex={tabbable ? 0 : -1}
      onClick={() => { onOpen(enquiry); }}
      onFocus={() => { onFocus(enquiry.id); }}
    >
      {/* Named by what a person would say to pick it out, in this order: who
          it is, what decides whether to open it (what it asks for, the stage,
          its age, no reply), then the event's whole date, and in full what "May
          not know" stands for. The date tile, whose date is said in full, and the
          cut-off message are for the eye alone. */}
      {request !== null ? (
        <span className="enq-date enq-date--request" aria-hidden="true">
          {request === "access" ? <KeyRound size={20} strokeWidth={1.5} /> : <Building2 size={20} strokeWidth={1.5} />}
        </span>
      ) : date === null ? (
        <span className="enq-date enq-date--open" aria-hidden="true" data-unspoken>
          <span className="enq-date__weekday">Date</span>
          <span className="enq-date__day">TBC</span>
        </span>
      ) : (
        <span className={`enq-date${passed ? " enq-date--past" : ""}`} aria-hidden="true" data-unspoken>
          <span className="enq-date__weekday">{date.weekday}</span>
          <span className="enq-date__day">{date.day}</span>
          <span className="enq-date__month">
            {date.month}{Number(date.year) === year ? "" : ` ’${date.year.slice(2)}`}
          </span>
        </span>
      )}
      <span className="enq-row__main">
        <span className="enq-row__title"><EnquiryNameText enquiry={enquiry} /></span>
        {details.length > 0 && <>{" "}<span className="enq-row__meta">{details.join(" · ")}</span></>}
        {quote !== null && <span className="enq-row__quote" aria-hidden="true" data-unspoken>“{quote}”</span>}
      </span>
      <span className="enq-row__side">
        {" "}<StageChip key={stampKey ?? "still"} state={enquiry.state} stamped={stampKey !== null} request={request !== null} />
        {age !== null && <>{" "}<span className="enq-row__age">{age}</span></>}
        {waiting !== null && <>{" "}<span className="enq-row__alarm" data-testid="reply-alarm-mark">No reply · {waiting}</span></>}
        {untold && <>{" "}<span className="enq-row__alarm" data-testid="untold-mark">May not know</span></>}
      </span>
      {request === null && <span className="vv-sr-only">, {spokenEventDate(enquiry.preferredDate, nowMs)}</span>}
      {untold && <span className="vv-sr-only">, they may not have been told what was decided</span>}
    </button>
  );
}
