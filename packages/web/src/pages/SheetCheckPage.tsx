import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import {
  describePaperClaim,
  parseSheetPaperLink,
  type PaperCopyClaim,
  type SheetPaperCheckQuery,
  type SheetPaperCheckResult,
} from "@omnitwin/types";
import { ActivityIndicator } from "../components/shared/Activity.js";
import { ApiError } from "../api/client.js";
import { checkSheetPaper } from "../api/sheet-paper-check.js";
import "./SheetCheckPage.css";

// ---------------------------------------------------------------------------
// /sheet-check — "is this printed sheet current?"
//
// The page a printed hallkeeper sheet's QR code opens. No sign-in: it is
// read at 06:00 with paper in hand, sometimes in a cellar. It answers one
// question in one sentence and offers the next step, and it shows nothing
// from the sheet itself — only the version the paper claims (from its own
// link), the version state the server returns, and whether the lines and the
// hours printed on a copy still stand, never which line or which hours. How many the room is set
// for is not compared: the page says "layout" where it says "current", and
// that the number is to be asked for.
//
// With no signal it says so and repeats what the paper says about itself.
// A small service worker (public/sheet-check-sw.js), registered on the first
// visit, gives the same answer when the phone cannot reach the site at all.
// ---------------------------------------------------------------------------

type Tone = "current" | "superseded" | "pending" | "neutral";

export interface SheetCheckAnswer {
  readonly tone: Tone;
  readonly headline: string;
  readonly lede: string;
  /** The version to read in large type, with what it means. */
  readonly numeral: { readonly value: string; readonly caption: string } | null;
}

/** One answer per state, in the venue's words. Every "no" names the next step. */
export function describeSheetCheck(result: SheetPaperCheckResult, claim: PaperCopyClaim): SheetCheckAnswer {
  switch (result.state) {
    case "current":
      // The version is in force, but the crew would set up to the wrong hour. No numeral: a large "v7" reads as a yes.
      if (result.hours === "changed") {
        return {
          tone: "superseded",
          headline: "Not current: the hours have changed.",
          lede: "The hours on this copy are no longer the ones on the sheet. Ask the duty manager for a new print before setting up.",
          numeral: null,
        };
      }
      return {
        tone: "current",
        headline: "This is the current layout.",
        // Left out, nobody compared them: an older print, a sheet that had no hours, or a server older than this page.
        lede: result.hours === "as_printed"
          ? "No newer version has been issued for this room, and the hours on this copy still stand. This check did not compare the number of guests: ask the duty manager whether it still stands."
          : "No newer version has been issued for this room. This check did not compare the hours or the number of guests: ask the duty manager whether they still stand.",
        numeral: { value: `v${String(result.version)}`, caption: "In force" },
      };
    case "superseded": {
      // A copy that names no event. A new one would be printed the same: only the sheet opened from its event has the number that holds.
      if (result.lines === "changed_for_its_event" || result.lines === "changed_for_one_of_its_events") {
        return {
          tone: "superseded",
          headline: "Not current: a line has changed.",
          lede: `A line of this sheet has been changed for ${result.lines === "changed_for_its_event" ? "its event" : "one of its events"} since it was approved. This copy does not show it. Ask the venue for the number that holds.`,
          numeral: null,
        };
      }
      // The version is in force, and a line of it was changed since. No numeral: a large "v3" reads as a yes.
      if (result.lines !== undefined) {
        return {
          tone: "superseded",
          headline: "Not current: ask for a new copy.",
          lede: result.lines === "changed"
            ? "A line has changed since this copy was printed. Ask for a new one."
            : "A line may have changed since this copy was printed. Ask for a new one.",
          numeral: null,
        };
      }
      const version = `v${String(result.currentVersion)}`;
      return claim.kind === "issued"
        ? {
          tone: "superseded",
          headline: "Superseded.",
          lede: `Ask the duty manager for ${version} before setting up.`,
          numeral: { value: version, caption: "The version to use" },
        }
        : {
          tone: "superseded",
          headline: "Not the approved sheet.",
          lede: `This copy was printed before approval. Ask the duty manager for ${version}.`,
          numeral: { value: version, caption: "The version to use" },
        };
    }
    case "not_approved":
      return claim.kind === "issued"
        ? {
          tone: "pending",
          headline: "Being revised.",
          lede: "The venue is changing this room's layout. Ask the duty manager before setting up from this copy.",
          numeral: null,
        }
        : {
          tone: "pending",
          headline: "Not approved yet.",
          lede: "This room's layout is still being prepared. Ask the duty manager before setting up from this copy.",
          numeral: null,
        };
    case "retired":
      return {
        tone: "neutral",
        headline: "No longer in use.",
        lede: "This room's layout has been closed. Ask the duty manager for the sheet you need.",
        numeral: null,
      };
    case "unknown":
      return {
        tone: "neutral",
        headline: "Can't confirm this copy.",
        lede: "Ask the duty manager which version to use.",
        numeral: null,
      };
  }
}

/** An answer older than this is asked for again when the page is looked at again. */
const ANSWER_STANDS_MS = 30_000;
/** How often a page left in view asks again. */
const ASK_AGAIN_MS = 2 * 60_000;

const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

type CheckState =
  | { readonly kind: "checking" }
  | { readonly kind: "answered"; readonly result: SheetPaperCheckResult; readonly at: number }
  | { readonly kind: "offline" }
  | { readonly kind: "failed" };

function isOffline(error: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  return error instanceof ApiError && error.code === "NETWORK_ERROR";
}

/** Install the offline answer for the next scan on this phone. Best effort. */
function registerOfflineAnswer(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sheet-check-sw.js", { scope: "/sheet-check" }).catch(() => undefined);
}

export function SheetCheckPage(): ReactElement {
  const [searchParams] = useSearchParams();
  const link = useMemo(() => parseSheetPaperLink(searchParams), [searchParams]);

  useEffect(() => {
    document.title = "Sheet check · Venviewer";
    registerOfflineAnswer();
  }, []);

  if (link === null) {
    return <SheetCheckFrame tone="neutral">
      <h1 className="sheet-check__headline">This link is not a sheet check.</h1>
      <p className="sheet-check__lede">Scan the code at the foot of a printed hallkeeper sheet, or ask the duty manager.</p>
    </SheetCheckFrame>;
  }
  return <SheetCheck query={link.query} claim={link.claim} />;
}

function SheetCheck({ query, claim }: { readonly query: SheetPaperCheckQuery; readonly claim: PaperCopyClaim }): ReactElement {
  const [state, setState] = useState<CheckState>({ kind: "checking" });
  // A quiet ask keeps the answer on screen until the next one; it is made
  // while the page stays in view, so nothing is read aloud for no news.
  const [ask, setAsk] = useState<{ readonly count: number; readonly quiet: boolean }>({ count: 0, quiet: false });
  const retry = useCallback(() => { setAsk((last) => ({ count: last.count + 1, quiet: false })); }, []);
  const quietAskOut = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    quietAskOut.current = ask.quiet;
    if (!ask.quiet) setState({ kind: "checking" });
    checkSheetPaper(query, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        quietAskOut.current = false;
        setState({ kind: "answered", result, at: Date.now() });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        quietAskOut.current = false;
        setState({ kind: isOffline(error) ? "offline" : "failed" });
      },
    );
    return () => { controller.abort(); };
  }, [query, ask]);

  // When signal returns, ask again without a tap. Listen from the commit that
  // shows "no signal", before anything can see it: a passive effect runs after
  // the browser gets the event loop back, and a signal returning in between
  // would be missed for good (T-736).
  useLayoutEffect(() => {
    if (state.kind !== "offline") return undefined;
    window.addEventListener("online", retry);
    return () => { window.removeEventListener("online", retry); };
  }, [state.kind, retry]);

  // A newer version may be issued while the phone is in a pocket. An answer is
  // asked for again when the page is looked at again, and now and then while
  // it stays in view, so "current" is never an old answer.
  const answeredAt = state.kind === "answered" ? state.at : null;
  useEffect(() => {
    if (answeredAt === null) return undefined;
    const onShown = (): void => {
      if (document.visibilityState === "visible" && Date.now() - answeredAt >= ANSWER_STANDS_MS) retry();
    };
    const whileInView = (): void => {
      if (document.visibilityState !== "visible") return;
      // The last quiet ask has had no answer: the old one no longer stands.
      if (quietAskOut.current) retry();
      else setAsk((last) => ({ count: last.count + 1, quiet: true }));
    };
    const timer = window.setInterval(whileInView, ASK_AGAIN_MS);
    document.addEventListener("visibilitychange", onShown);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShown);
    };
  }, [answeredAt, retry]);

  const claimLine = describePaperClaim(claim);

  if (state.kind === "checking") {
    return <SheetCheckFrame tone="neutral" busy>
      <p className="sheet-check__checking"><ActivityIndicator size={56} /><span>Checking this copy…</span></p>
      <p className="sheet-check__claim">{claimLine}</p>
    </SheetCheckFrame>;
  }

  if (state.kind === "offline" || state.kind === "failed") {
    const offline = state.kind === "offline";
    return <SheetCheckFrame tone="neutral">
      <h1 className="sheet-check__headline">{offline ? "Can't check: no signal." : "Can't check right now."}</h1>
      <p className="sheet-check__lede">{offline ? claimLine : "Try again in a minute, or ask the duty manager."}</p>
      {!offline && <p className="sheet-check__claim">{claimLine}</p>}
      <button type="button" className="sheet-check__retry" onClick={retry}>Try again</button>
    </SheetCheckFrame>;
  }

  const answer = describeSheetCheck(state.result, claim);
  return <SheetCheckFrame tone={answer.tone} checkedAt={state.at}>
    {answer.numeral !== null && <p className="sheet-check__numeral">
      <span className="sheet-check__numeral-value">{answer.numeral.value}</span>
      <span className="sheet-check__numeral-caption">{answer.numeral.caption}</span>
    </p>}
    <h1 className="sheet-check__headline">{answer.headline}</h1>
    <p className="sheet-check__lede">{answer.lede}</p>
    <p className="sheet-check__claim">{claimLine}</p>
  </SheetCheckFrame>;
}

/** One sheet on the sage ground. The answer sits in one polite live region,
 *  held busy while checking so a screen reader hears the answer, not the wait. */
function SheetCheckFrame({ tone, busy = false, checkedAt = null, children }: {
  readonly tone: Tone;
  readonly busy?: boolean;
  /** When the answer on screen was given. It stands outside the live region. */
  readonly checkedAt?: number | null;
  readonly children: ReactNode;
}): ReactElement {
  return <main className="sheet-check" data-register="ivory">
    <article className="sheet-check__sheet" data-tone={tone} data-register={tone === "current" ? "forest" : "ivory"}
      aria-labelledby="sheet-check-overline">
      <p id="sheet-check-overline" className="sheet-check__overline">Hallkeeper sheet check</p>
      <div className="sheet-check__answer" aria-live="polite" aria-busy={busy}>{children}</div>
      <p className="sheet-check__note">{checkedAt === null ? "" : `Checked at ${CLOCK.format(checkedAt)}. `}This check is only of the layout, its lines and the hours on a printed copy. It shows nothing from the sheet itself.</p>
    </article>
  </main>;
}
