import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { basisWords, diaryBookingPath, occasionLabel, type BookingClient, type ReadyBooking, type ReadyToConfirm as ReadyAnswer } from "@omnitwin/types";
import { correctedNowMs } from "../../../lib/clock-offset.js";
import { confirmationWords, wereTold, whoIsTold } from "../../../lib/confirm-words.js";
import { formatInlineDay, formatWallTime } from "../../../pages/diary/lib/board-time.js";
import { clientTold, confirmedTells, confirmingTells } from "../../../pages/diary/lib/client-told.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { confirmOffered, confirmPress, letGoOfPress, useConfirmPress, type ConfirmPress } from "./confirm-press.js";
import { venueCalendarDate, venueDate } from "./enquiry-desk-format.js";
import { offerOf, useReadyToConfirm, type ReadyOffer } from "./use-ready-to-confirm.js";
import "./ReadyToConfirm.css";

// ---------------------------------------------------------------------------
// "Ready to confirm" on the first screen (T-1116): the soonest booking that has
// all its venue asks for, what that is, who will be told, and one press that
// confirms it. What the press did is said in the same place until it is let go
// of. Nothing at all where none is ready, the venue has no rule, or it is not
// known.
//
// It stands above the stages and the list, so it may not push them away from
// under a finger. It opens by itself only as the page itself is first drawn,
// or for a mouse that is not over anything beneath it. An answer that comes
// later is one line in the space above the stages, which moves nothing, and a
// press opens it. Once open it changes only for whoever presses something.
// ---------------------------------------------------------------------------

/** The Diary's own list of them (DiaryBoardPage). */
const ALL_READY_HREF = "/diary?ready=1";
const MOUSE = "(hover: hover) and (pointer: fine)";

interface ReadyToConfirmProps {
  /** The venue whose bookings this person may confirm; null for whoever may not. */
  readonly venueId: string | null;
  /** Whether the list beneath has been drawn. */
  readonly drawn: boolean;
  /** A booking was confirmed here, which may have approved its enquiry: the list beneath is read again. */
  readonly onConfirmed?: () => void;
}

export function ReadyToConfirm({ venueId, drawn, onConfirmed }: ReadyToConfirmProps): ReactElement | null {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  if (venueId === null) return null;
  const owner = `${userId ?? ""}|${venueId}`;
  return <ReadyPlace key={owner} owner={owner} venueId={venueId} drawn={drawn} onConfirmed={onConfirmed} />;
}

/** Whether a later answer names the same booking and says the same of it. */
function saysTheSame(one: ReadyOffer, other: ReadyOffer | null): boolean {
  return other !== null && JSON.stringify(one.first) === JSON.stringify(other.first);
}

function ReadyPlace({ owner, venueId, drawn, onConfirmed }: ReadyToConfirmProps & { readonly owner: string; readonly venueId: string }): ReactElement {
  const place = useRef<HTMLDivElement>(null);
  const press = useConfirmPress(owner);
  /** What the open block offers, as it was read when it opened. */
  const [open, setOpen] = useState<ReadyOffer | null>(null);
  const [latest, setLatest] = useState<ReadyAnswer | null>(null);
  /** The open block's height, kept when an answer nobody asked for changes what it says. */
  const [height, setHeight] = useState<number | undefined>(undefined);

  // The page counts as still being drawn until its list has come once, or
  // somebody has begun to use it.
  const inUse = useRef(false);
  useEffect(() => { if (drawn) inUse.current = true; }, [drawn]);
  useEffect(() => {
    const begun = (): void => { inUse.current = true; };
    window.addEventListener("pointerdown", begun, true);
    window.addEventListener("scroll", begun, true);
    return () => {
      window.removeEventListener("pointerdown", begun, true);
      window.removeEventListener("scroll", begun, true);
    };
  }, []);

  const mayOpenByItself = useCallback((): boolean => {
    const here = place.current;
    if (here === null) return false;
    for (let beneath = here.nextElementSibling; beneath !== null; beneath = beneath.nextElementSibling) {
      if (beneath.matches(":hover")) return false;
    }
    if (!inUse.current) return true;
    return window.matchMedia(MOUSE).matches && here.getBoundingClientRect().top >= 0;
  }, []);

  const readAgain = useReadyToConfirm(venueId, (answer) => {
    setLatest(answer);
    if (confirmPress(owner) !== null) return;
    const offer = offerOf(answer);
    if (open !== null) setHeight(place.current?.offsetHeight);
    else if (offer !== null && mayOpenByItself()) setOpen(offer);
  });

  // Once a press is settled, what is ready next is read, to be there when it is let go of.
  const settled = press !== null && (press.outcome === "confirmed" || press.outcome === "refused");
  const wasSettled = useRef(settled);
  useEffect(() => {
    if (settled && !wasSettled.current) {
      readAgain();
      // The button pressed has gone: whoever pressed it with a key goes on from here.
      if (document.activeElement === document.body) place.current?.focus({ preventScroll: true });
    }
    wasSettled.current = settled;
  }, [settled, readAgain]);
  const confirmed = press?.outcome === "confirmed";
  const wasConfirmed = useRef(confirmed);
  useEffect(() => {
    if (confirmed && !wasConfirmed.current) onConfirmed?.();
    wasConfirmed.current = confirmed;
  }, [confirmed, onConfirmed]);

  const next = offerOf(latest);
  /** Opened, or changed, by somebody's own press: their place on the page goes with it. */
  const show = (offer: ReadyOffer | null): void => {
    setHeight(undefined);
    setOpen(offer);
    place.current?.focus();
  };
  const letGo = (): void => {
    const about = press?.offer.first.booking.id;
    letGoOfPress(owner);
    // An answer from before the confirmation still names the booking confirmed.
    show(next !== null && !(confirmed && next.first.booking.id === about) ? next : null);
  };

  const shown = press?.offer ?? open;
  return (
    <div ref={place} className="ready-place" tabIndex={-1} style={press === null && open !== null ? { minHeight: height } : undefined}>
      {shown !== null ? (
        <ReadyBlock offer={shown} press={press} changed={press === null && latest !== null && !saysTheSame(shown, next)}
          onConfirm={() => { setOpen(null); void confirmOffered(owner, shown); }} onLetGo={letGo} onShowLatest={() => { show(next); }} />
      ) : next !== null && (
        <button type="button" className="enq-link ready-late" onClick={() => { show(next); }}>
          {next.others === 0 ? "Show the booking ready to confirm" : `Show ${String(next.others + 1)} bookings ready to confirm`}
        </button>
      )}
    </div>
  );
}

interface ReadyBlockProps {
  readonly offer: ReadyOffer;
  readonly press: ConfirmPress | null;
  /** What is ready has been read again since, and is not this any more. */
  readonly changed: boolean;
  readonly onConfirm: () => void;
  readonly onLetGo: () => void;
  readonly onShowLatest: () => void;
}

function ReadyBlock({ offer, press, changed, onConfirm, onLetGo, onShowLatest }: ReadyBlockProps): ReactElement {
  const ids = useId();
  const { first, others, timeZone } = offer;
  const { booking, readiness } = first;
  const title = titleOf(first);
  const sending = press?.outcome === "sending";
  // Once it is confirmed or refused, what it would rest on is no longer the matter.
  const stillOffered = press === null || sending || press.outcome === "unheard";
  const calledOff = press?.outcome === "refused" && press.calledOff;
  const day = venueCalendarDate(booking.startsAt, timeZone);
  return (
    <section className="ready-block" aria-labelledby={`${ids}-heading`} data-outcome={press?.outcome ?? "none"}>
      <div className="ready-block__facts">
        <h2 id={`${ids}-heading`}>{press?.outcome === "confirmed" ? "Booking confirmed" : calledOff ? "Booking called off" : "Ready to confirm"}</h2>
        <p className="ready-block__title">{title}</p>
        <p>{[whatFor(first, title), first.roomName, whenWords(first, timeZone)].filter((part) => part !== null).join(" · ")}</p>
        {stillOffered && (
          <div id={`${ids}-rests`}>
            {readiness.rule !== null && <p>On record: {basisWords(readiness.rule, readiness.basis)}.</p>}
            <p>{whoIsTold(readiness.alsoHeldBy, readiness.closedFor)}</p>
            {readiness.client !== undefined && <p>{confirmingTells(readiness.client)}</p>}
          </div>
        )}
        {/* Stays mounted, so that what became of the press is read out. */}
        <div role="status" className="ready-block__said">
          {press !== null && outcomeWords(press, title, timeZone).map((words) => <p key={words}>{words}</p>)}
        </div>
      </div>
      <div className="ready-block__act">
        {/* What is pressed and what is said of it share one place, so that a
            second press right after the first meets nothing else. */}
        {stillOffered && !changed ? (
          <button type="button" className="enq-button ready-block__confirm" aria-describedby={`${ids}-rests`}
            aria-disabled={sending} aria-busy={sending} onClick={() => { if (!sending) onConfirm(); }}>
            {sending && <ActivityIndicator size={16} />}
            {sending ? "Confirming the booking…" : press === null ? "Confirm it" : "Confirm it again"}
          </button>
        ) : (
          <p className="ready-block__stamp">{press?.outcome === "confirmed" ? "Confirmed" : calledOff ? "Called off" : press?.outcome === "refused" ? "Not confirmed" : "Changed since it was read"}</p>
        )}
        <div className="ready-block__more">
          {day !== null && !changed && <Link to={diaryBookingPath(day, booking.id)}>Open it in the Diary</Link>}
          {press === null && others > 0 && !changed && (
            <Link to={ALL_READY_HREF}>{others === 1 ? "1 more is ready" : `${others.toLocaleString("en-GB")} more are ready`}</Link>
          )}
          {changed && <button type="button" className="enq-link" onClick={onShowLatest}>Show what is ready now</button>}
          {press !== null && !sending && (
            <button type="button" className="enq-link" aria-label={`Dismiss: ${title}`} onClick={onLetGo}>Dismiss</button>
          )}
        </div>
      </div>
    </section>
  );
}

function titleOf({ booking }: ReadyBooking): string {
  return booking.title.trim() === "" ? "This booking" : booking.title.trim();
}

/** The occasion and the client, each where the title does not say it already. */
function whatFor({ booking, clientName }: ReadyBooking, title: string): string | null {
  const parts = [occasionLabel(booking.eventType), clientName]
    .filter((part): part is string => part !== null && !title.toLowerCase().includes(part.toLowerCase()));
  return parts.length === 0 ? null : parts.join(", ");
}

/** "Fri 18 Sep, 17:00 to 23:00", or "to 00:30 on Sat 19 Sep". */
function whenWords({ booking }: ReadyBooking, timeZone: string): string {
  const [start, end, now] = [Date.parse(booking.startsAt), Date.parse(booking.endsAt), correctedNowMs()];
  const day = formatInlineDay(start, now, timeZone);
  const lastDay = formatInlineDay(end, now, timeZone);
  return `${day}, ${formatWallTime(start, timeZone)} to ${formatWallTime(end, timeZone)}${lastDay === day ? "" : ` on ${lastDay}`}`;
}

/** What became of telling the client: of the email as it was read since, or what there is to do where none was to go. */
function clientSaid(offered: BookingClient | undefined, since: BookingClient | undefined): string | null {
  // Where they gave no address, what was offered says how else to tell them.
  const told = since === undefined || (since.email === null && offered?.unsent === "no_address") ? null : clientTold(since, correctedNowMs());
  if (told !== null && told.says !== null) return told.says;
  return offered === undefined ? null : confirmedTells(offered, "Open it in the Diary");
}

/** What became of the press, no more and no less than is known. */
function outcomeWords(press: ConfirmPress, title: string, timeZone: string): readonly string[] {
  switch (press.outcome) {
    case "sending":
      return [];
    case "unheard":
      return [`No answer came, so nobody can tell yet whether ${title} is confirmed. Press “Confirm it again” to find out: it is confirmed once, however often you press.`];
    case "refused":
      return [press.why ?? `${title} is not confirmed. Open it in the Diary to see how it stands.`];
    case "confirmed": {
      const { kept, elsewhere, atOnce } = press;
      const already = elsewhere ? [`${title} had been confirmed already.`] : [];
      // The newest comes first.
      const confirmation = kept?.confirmations[0];
      if (kept === null || confirmation === undefined) {
        return [...already, `${title} is confirmed. Whether a colleague or the client was told could not be read here: open it in the Diary to see what is kept with it.`];
      }
      // Confirmed a while ago, another hold may have another owner by now than the one who was told: then nobody is named.
      const client = clientSaid(press.offer.first.readiness.client, kept.client);
      return [...already, confirmationWords(confirmation, (at) => venueDate(at, timeZone) ?? at), wereTold(confirmation.told, atOnce ? kept.alsoHeldBy : [], kept.closedFor),
        ...(client === null ? [] : [client])];
    }
  }
}
