import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement } from "react";
import { fetchDayPdf, type DayPdfResult } from "../../api/hallkeeper-day-pdf.js";
import { ActivityStatus } from "../../components/shared/Activity.js";
import { hasRole, VENUE_FLOOR_ROLES } from "../../lib/role-capabilities.js";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// The day's sheets (T-696 F): one PDF from the Day Board, the venue day's
// cover and then each event's setup sheet, beside "Print today" and in its
// look. It asks for the calendar day the board shows. Preparing can take up
// to 30 s, so the wait says so in the shared activity and can be cancelled;
// leaving the page or the day stops it, and a wait nobody answers ends by
// itself. Every refusal is said in words, never a code or a status number.
// ---------------------------------------------------------------------------

export const DAY_SHEETS_COPY = {
  today: "Today’s sheets",
  otherDay: "This day’s sheets",
  description: "One PDF: the day’s cover, then each event’s setup sheet.",
  preparing: "Preparing the day’s sheets…",
  cancel: "Cancel",
  downloading: "The day’s sheets are downloading.",
  signedOut: "Your sign-in couldn’t be confirmed. Sign in again to get the day’s sheets.",
  forbidden: "This account cannot print this venue’s sheets.",
  notFound: "This venue was not found.",
  notAvailable: "The day’s sheets are not available right now. Print each event’s sheet from the Day Board.",
  rateLimited: "Too many requests for the day’s sheets. Try again in a minute.",
  badDay: "This day could not be read. Pick the day again.",
  failed: "The day’s sheets could not be downloaded. Try again, or print each event’s sheet.",
  notArrived: "The day’s sheets did not arrive. Check the connection, then try again.",
  noAnswer: "The day’s sheets are taking too long. Try again, or print each event’s sheet.",
} as const;

/** How long the board waits for the PDF: past the 45 s its request may stay silent at the server, so a wait that long has lost its answer. */
export const DAY_SHEETS_WAIT_MS = 60_000;
/** A key pressed on Cancel this soon after the start is the start pressed twice: the keyboard's place had only just moved there. */
export const SECOND_PRESS_MS = 700;
/** How long the saved file's address is kept before it is let go. */
export const DOWNLOAD_ADDRESS_KEPT_MS = 10_000;

/** Whether this account may print the venue's sheets: the route's
 *  `canManageVenue` (packages/api/src/utils/query.ts), which admits a
 *  platform administrator and the venue's own floor. Anyone else would only
 *  meet a 403, so is offered nothing. */
export function printsVenueSheets(user: Pick<AuthUser, "role" | "venueId" | "platformRole"> | null, venueId: string): boolean {
  if (user === null) return false;
  return user.platformRole === "admin" || (user.venueId === venueId && hasRole(VENUE_FLOOR_ROLES, user.role));
}

type Refusal = Extract<DayPdfResult, { kind: "refused" }>;

/** What a refusal says. The day's own refusals (too many sheets, too long to
 *  prepare) carry the route's words; any other 422 or 503 might carry a
 *  server's detail, so it says the plain failure instead. Only the route's
 *  own missing-venue refusal names the venue: any other 404 (the API's
 *  catch-all, for a route not yet deployed or rolled back) would tell
 *  someone standing in the venue that it is missing. Decided by the code
 *  alone, never by the words. */
export function refusalWords(refusal: Refusal): string {
  switch (refusal.status) {
    case 400: return DAY_SHEETS_COPY.badDay;
    case 401: return DAY_SHEETS_COPY.signedOut;
    case 403: return DAY_SHEETS_COPY.forbidden;
    case 404: return refusal.code === "VENUE_NOT_FOUND" ? DAY_SHEETS_COPY.notFound : DAY_SHEETS_COPY.notAvailable;
    case 429: return DAY_SHEETS_COPY.rateLimited;
    case 422: return refusal.code === "DAY_TOO_LARGE" ? (refusal.message ?? DAY_SHEETS_COPY.failed) : DAY_SHEETS_COPY.failed;
    case 503: return refusal.code === "DAY_RENDER_TIMEOUT" ? (refusal.message ?? DAY_SHEETS_COPY.failed) : DAY_SHEETS_COPY.failed;
    default: return DAY_SHEETS_COPY.failed;
  }
}

interface Said {
  readonly tone: "status" | "alert";
  readonly text: string;
}

/** One ask: which (`op`), for which venue and day (`subject`), and where it stands. */
interface Ask {
  readonly op: number;
  readonly subject: string;
  readonly working: boolean;
  readonly said: Said | null;
}

/** Hand the PDF to the browser under its name. Some browsers (Safari) read the
 *  file after the click returns, so its address is let go only after a while. */
function saveFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => { URL.revokeObjectURL(url); }, DOWNLOAD_ADDRESS_KEPT_MS);
}

/** Ask for the day and save what comes back; null once the ask was stopped. */
async function askForDay(venueId: string, date: string, signal: AbortSignal): Promise<Said | null> {
  try {
    const result = await fetchDayPdf(venueId, date, signal);
    if (signal.aborted) return null;
    if (result.kind === "refused") return { tone: "alert", text: refusalWords(result) };
    saveFile(result.blob, result.filename);
    return { tone: "status", text: DAY_SHEETS_COPY.downloading };
  } catch (error) {
    if (signal.aborted) return null;
    // fetch rejects with a TypeError when no answer came, or it broke off on the way.
    return { tone: "alert", text: error instanceof TypeError ? DAY_SHEETS_COPY.notArrived : DAY_SHEETS_COPY.failed };
  }
}

export interface DayBoardDayPdfProps {
  /** The signed-in account's venue; with none, nothing is offered. */
  readonly venueId: string | null;
  /** The calendar day the board shows on the venue's clock, YYYY-MM-DD. */
  readonly date: string;
  /** Whether that day is the board's today. */
  readonly today: boolean;
}

export function DayBoardDayPdf({ venueId, date, today }: DayBoardDayPdfProps): ReactElement | null {
  const user = useAuthStore((state) => state.user);
  if (venueId === null || !printsVenueSheets(user, venueId)) return null;
  return <DaySheetsControl venueId={venueId} date={date} today={today} />;
}

function DaySheetsControl({ venueId, date, today }: {
  readonly venueId: string;
  readonly date: string;
  readonly today: boolean;
}): ReactElement {
  const subject = `${venueId}/${date}`;
  const [ask, setAsk] = useState<Ask | null>(null);
  const opRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const startedAtRef = useRef(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // A disabled button drops the keyboard's place: it moves to Cancel while
  // the PDF is prepared, and back when Cancel goes.
  const focusNext = useRef<"cancel" | "button" | null>(null);
  const descriptionId = useId();

  // Leaving the page, or the day on the board, stops what was asked for that
  // day and lets its words go. A layout cleanup, so it runs while Cancel is
  // still on the page: if Cancel holds the keyboard's place, the place goes
  // to the button, not the page. Its state update renders again before the
  // browser paints, so the old day's wait is never seen beside the new day.
  useLayoutEffect(() => () => {
    if (cancelRef.current !== null && document.activeElement === cancelRef.current) focusNext.current = "button";
    opRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    setAsk(null);
  }, [subject]);

  // The keyboard's place moves once its target is drawn and enabled, before
  // the browser paints: a key pressed as Cancel goes must not fall on the
  // page. Until then the wish waits for the next render.
  useLayoutEffect(() => {
    const target = focusNext.current === "cancel" ? cancelRef.current : focusNext.current === "button" ? buttonRef.current : null;
    if (target === null || target.disabled) return;
    focusNext.current = null;
    target.focus();
  });

  const working = ask?.working === true;
  // An old day's words are never said beside a new day, not even for the one
  // render before the cleanup above clears them.
  const said = ask !== null && ask.subject === subject ? ask.said : null;

  const start = (): void => {
    if (working) return;
    opRef.current += 1;
    startedAtRef.current = performance.now();
    const op = opRef.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    if (document.activeElement === buttonRef.current) focusNext.current = "cancel";
    setAsk({ op, subject, working: true, said: null });
    // The first to end it says what happened: the answer, or the wait running out.
    const settle = (next: Said | null): void => {
      window.clearTimeout(waiting);
      if (next === null || opRef.current !== op || controllerRef.current !== controller) return;
      controllerRef.current = null;
      if (document.activeElement === cancelRef.current) focusNext.current = "button";
      setAsk((last) => (last !== null && last.op === op ? { ...last, working: false, said: next } : last));
    };
    const waiting = window.setTimeout(() => {
      settle({ tone: "alert", text: DAY_SHEETS_COPY.noAnswer });
      controller.abort();
    }, DAY_SHEETS_WAIT_MS);
    void askForDay(venueId, date, controller.signal).then(settle);
  };

  const cancel = (event: MouseEvent<HTMLButtonElement>): void => {
    // No pointer made this click, so a key did (its count of clicks is 0).
    if (event.detail === 0 && performance.now() - startedAtRef.current < SECOND_PRESS_MS) return;
    opRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    focusNext.current = "button";
    setAsk(null);
  };

  // Enter held down would press the button, then Cancel, then the button again.
  const pressOnce = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.repeat && event.key === "Enter") event.preventDefault();
  };

  return (
    <div className="dayboard-daypdf">
      <button
        ref={buttonRef}
        type="button"
        disabled={working}
        aria-busy={working}
        aria-describedby={descriptionId}
        onClick={start}
        onKeyDown={pressOnce}
      >
        {today ? DAY_SHEETS_COPY.today : DAY_SHEETS_COPY.otherDay}
      </button>
      <span id={descriptionId} hidden>{DAY_SHEETS_COPY.description}</span>
      {working && (
        <span className="dayboard-daypdf-working">
          <ActivityStatus>{DAY_SHEETS_COPY.preparing}</ActivityStatus>
          <button ref={cancelRef} type="button" onClick={cancel} onKeyDown={pressOnce}>{DAY_SHEETS_COPY.cancel}</button>
        </span>
      )}
      {said !== null && <p className="dayboard-daypdf-note" role={said.tone}>{said.text}</p>}
    </div>
  );
}
