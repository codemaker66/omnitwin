import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import type { EnquiryPlan } from "@omnitwin/types/enquiry-plan";
import { ArrowUpRight } from "lucide-react";
import { ApiError } from "../../../api/client.js";
import { getEnquiryPlan, type Enquiry } from "../../../api/enquiries.js";
import { ActivityStatus } from "../../shared/Activity.js";
import { prepareFrozenPlan } from "../../../lib/hallkeeper-frozen-plan.js";
import { SentPlanItems, SentPlanThumbnail } from "../sent-plan.js";
import { venueMoment } from "./enquiry-desk-format.js";
import { PANEL_OPENING_MS } from "./enquiry-landing.js";

// ---------------------------------------------------------------------------
// The layout that came with an enquiry: the version its sender had on screen,
// drawn beside their words, so that whoever answers sees what is asked for
// without opening a planner. "Open their layout" opens it as it is saved now,
// which need not be the same, and the desk says which of the two it is.
// ---------------------------------------------------------------------------

type Unread = "removed" | "signed-out" | "refused" | "failed";
/** Whether its place may close round what came: only of an answer that came while the panel was opening. */
type Settles = { readonly settles: boolean };
type PlanRead = { readonly status: "reading" } | ({ readonly status: Unread } & Settles) | ({ readonly status: "read"; readonly plan: EnquiryPlan } & Settles);

const UNREAD_WORDS: Readonly<Record<Unread, string>> = {
  removed: "Their layout has been removed since, so it cannot be shown.",
  "signed-out": "Your sign-in has expired. Sign in again, then try again.",
  refused: "The layout they sent is not open to your role.",
  failed: "The layout they sent could not be read.",
};

function unreadFor(error: unknown): Unread {
  if (!(error instanceof ApiError)) return "failed";
  if (error.code === "NO_LAYOUT_SENT") return "removed";
  if (error.status === 401) return "signed-out";
  return error.status === 403 ? "refused" : "failed";
}

/** The drawing is read when the enquiry is opened. What it shows cannot change, so it is read once. */
export function LayoutTheySent({ enquiryId: id, configurationId, planSent, layoutAsSent }: {
  readonly enquiryId: string;
  readonly configurationId: string;
  readonly planSent: NonNullable<Enquiry["planSent"]>;
  /** Whether the layout is still what came with the enquiry, read since it was opened; null while nobody knows. */
  readonly layoutAsSent: boolean | null;
}): ReactElement {
  const [read, setRead] = useState<PlanRead>({ status: "reading" });
  const [asked, setAsked] = useState(0);
  const noteId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const wayToIt = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController(), begun = performance.now();
    const isOpening = (): boolean => asked === 0 && performance.now() - begun <= PANEL_OPENING_MS;
    setRead({ status: "reading" });
    void getEnquiryPlan(id, controller.signal)
      .then((plan) => { if (!controller.signal.aborted) setRead({ status: "read", plan, settles: isOpening() }); })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const status = unreadFor(error);
        // The way to a layout goes with it, and the keyboard may be standing there.
        if (status === "removed" && wayToIt.current?.contains(document.activeElement) === true) heading.current?.focus();
        // One that can be asked for again keeps the place that its drawing would take.
        setRead({ status, settles: status !== "failed" && status !== "signed-out" && isOpening() });
      });
    return () => { controller.abort(); };
  }, [id, asked]);

  // Said from the enquiry itself, so that it stands before the drawing has come and also where it never does.
  const sent = venueMoment(planSent.sentAt);
  const version = `Version ${planSent.version.toLocaleString("en-GB")}${sent === null ? "" : `, sent ${sent}`}`;
  const drawing = read.status === "read" ? read.plan.drawing : null;
  const frozen = drawing === null ? null : prepareFrozenPlan(drawing.floorPlan);
  const isDrawn = frozen?.kind === "saved";
  const said = read.status === "reading" ? "" : read.status !== "read" ? UNREAD_WORDS[read.status]
    : isDrawn ? "The layout they sent is shown."
    : drawing !== null ? "It cannot be drawn here. This is what was on it:" : "It cannot be shown here. Open their layout to see it as it stands now.";
  // "Open their layout" opens it as it is saved now, which need not be what came with this enquiry. That it still is, is
  // said only when it was read since the enquiry was opened.
  const note = read.status === "removed" ? null : planSent.savedSince || layoutAsSent === false ? "Their layout has been changed since they sent this enquiry."
    : layoutAsSent === true ? "Their layout is as it was when they sent this enquiry." : null;
  return (
    <section className={read.status !== "reading" && read.settles ? "enq-section enq-sent enq-sent--settled" : "enq-section enq-sent"}>
      <h3 ref={heading} tabIndex={-1}>The layout they sent</h3>
      <p className="rev-plan__version">{version}</p>
      {/* The place of the drawing and of its list is there from the start, and what goes wrong is said inside it: nothing
          that can be pressed below moves when an answer comes. One that comes while the panel is opening takes only the
          room it needs. */}
      <div className="enq-sent__place">
        {drawing !== null && frozen?.kind === "saved" && <SentPlanThumbnail plan={frozen.plan} drawnAs="The layout as they sent it" room={drawing.room} />}
        {/* One line from the start, which is then given its words: one that comes with them is not reliably read out. */}
        <div className={isDrawn ? "vv-sr-only" : "enq-sent__said"}>
          {read.status === "reading" && <ActivityStatus className="enq-panel__activity">Reading the layout they sent…</ActivityStatus>}
          <p className="enq-next__hint" role="status">{said}</p>
          {/* The button goes while it is read again: the keyboard waits at the heading, not at the top of the page. */}
          {(read.status === "failed" || read.status === "signed-out") && (
            <button type="button" className="enq-quiet" onClick={() => { heading.current?.focus(); setAsked((times) => times + 1); }}>Try again</button>
          )}
        </div>
        {drawing !== null && <div className="enq-sent__items"><SentPlanItems items={drawing.items} /></div>}
      </div>
      <div className="enq-actions rev-tools" ref={wayToIt}>
        {read.status !== "removed" && <LayoutLink configurationId={configurationId} noteId={note === null ? undefined : noteId} />}
      </div>
      <p className="enq-tools__note enq-sent__note" id={noteId}>{note}</p>
    </section>
  );
}

/** Opens the layout as it is saved now. */
export function LayoutLink({ configurationId, noteId }: { readonly configurationId: string; readonly noteId?: string | undefined }): ReactElement {
  return (
    <a className="enq-quiet" href={`/plan/${configurationId}`} target="_blank" rel="noreferrer" aria-describedby={noteId}>
      Open their layout <ArrowUpRight size={16} aria-hidden="true" />
      <span className="vv-sr-only"> (opens in a new tab)</span>
    </a>
  );
}
