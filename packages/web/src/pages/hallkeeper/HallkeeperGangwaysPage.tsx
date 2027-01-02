import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { gangwaysOf, type GangwayPlace, type GangwaysPlan, type ReviewGangways as Gangways } from "@omnitwin/types";
import { DashboardLayout } from "../../components/dashboard/DashboardLayout.js";
import { VenueNotConnected } from "../../components/dashboard/VenueNotConnected.js";
import { venueMoment } from "../../components/dashboard/enquiries/enquiry-desk-format.js";
import { NotesWithoutPlace, ReviewGangways } from "../../components/dashboard/reviews/ReviewGangways.js";
import { useReviewGangways } from "../../components/dashboard/reviews/use-review-gangways.js";
import { ActivityIndicator, ActivityStatus } from "../../components/shared/Activity.js";
import { PlanThumbnail } from "../../components/shared/PlanThumbnail.js";
import { correctedNowMs } from "../../lib/clock-offset.js";
import { useDrawnScale } from "../../lib/drawn-scale.js";
import { gangwayMarks } from "../../lib/gangway-marks.js";
import { prepareFrozenPlan } from "../../lib/hallkeeper-frozen-plan.js";
import { namesOnPlan } from "../../lib/plan-names.js";
import { REVIEW_QUEUE_ROLES, awaitsVenue, hasRole } from "../../lib/role-capabilities.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { formatLongDay, formatWallTime } from "../diary/lib/board-time.js";
import { NOT_DECIDED_NOW, NOT_HERE_YET, NOT_THEIRS, NO_SUCH_LAYOUT, NO_VERSION, ON_THE_FLOOR, otherVersionWords } from "./lib/gangways-on-the-floor-words.js";
import { useGangwaysPlan, type GangwaysPlanAnswer, type GangwaysPlanRead } from "./lib/use-gangways-plan.js";
import "../../components/dashboard/enquiries/EnquiriesDesk.css";
import "../../components/dashboard/reviews/ReviewsDesk.css";
import "./hallkeeper-gangways.css";

// ---------------------------------------------------------------------------
// A layout's tight gangways, decided where the room is set.
//
// The Day Board says that a gangway waits, and this is what its line opens: on
// the ivory sheet whose event it is, who sent the layout, and the plan with
// each place marked; on the forest panel beside it, below it on a phone, the
// gangways with the presses of the reviews desk (ReviewGangways), the same
// keys, line and kept notes. Nothing else of the review is here: approving the
// layout and sending it back are the office's.
//
// The plan and the gangways are two reads. The marks are drawn, and a gangway
// can be decided, where both are of one version. Whichever is behind is read
// again.
// ---------------------------------------------------------------------------

const BOARD = "/hallkeeper/today";
/** What a unit of the plan is taken for until it is on a screen: a phone's. */
const UNMEASURED = 0.35;
const NOT_SAVED = "You were writing this, and it was not saved";
const NO_PLACES: readonly GangwayPlace[] = [];

export function HallkeeperGangwaysPage(): ReactElement {
  const { configId = "" } = useParams();
  const notConnected = useAuthStore((state) => awaitsVenue(state.user));
  if (notConnected) {
    return (
      <DashboardLayout mainLabel="Tight gangways" surface="rota">
        <VenueNotConnected title="Tight gangways" consequence="there are no gangways to decide" />
      </DashboardLayout>
    );
  }
  return (
    <DashboardLayout mainLabel="Tight gangways" surface="desk">
      <LayoutsGangways key={configId} configId={configId} />
    </DashboardLayout>
  );
}

const WHY_NOTHING: Readonly<Record<Exclude<GangwaysPlanAnswer["kind"], "plan">, string>> = {
  refused: NOT_THEIRS, gone: NO_SUCH_LAYOUT, "not here yet": NOT_HERE_YET,
};

function LayoutsGangways({ configId }: { readonly configId: string }): ReactElement {
  const read = useGangwaysPlan(configId);
  const { answer } = read;
  if (answer?.kind === "plan") return <ToDecide configId={configId} plan={answer.plan} read={read} />;
  return (
    <div className="enq-desk hk-gangways" data-register="ivory">
      <section className="hk-gangways__sheet" aria-labelledby="hk-gangways-title">
        <BackToTheBoard />
        <h1 id="hk-gangways-title">Tight gangways</h1>
        {answer !== null ? <p className="hk-gangways__say" role="status">{WHY_NOTHING[answer.kind]}</p>
          : read.trouble !== null ? <NotRead what="The layout could not be read." read={read} />
          : <ActivityStatus>Reading the layout…</ActivityStatus>}
        {answer !== null && <div className="hk-gangways__kept" data-register="forest"><NotesWithoutPlace configId={configId} places={NO_PLACES} because={NOT_SAVED} /></div>}
      </section>
    </div>
  );
}

function BackToTheBoard(): ReactElement {
  return <Link className="hk-gangways__back" to={BOARD}><ArrowLeft size={16} aria-hidden="true" /> Back to the Day Board</Link>;
}

function NotRead({ what, read }: { readonly what: string; readonly read: GangwaysPlanRead }): ReactElement {
  return (
    <div className="hk-gangways__trouble" role="status">
      <p>{`${what} ${read.trouble ?? ""}`.trim()}</p>
      <button type="button" aria-disabled={read.reading} aria-busy={read.reading} onClick={() => { if (!read.reading) read.again(); }}>
        {read.reading && <ActivityIndicator size={16} />}{read.reading ? "Reading it again…" : "Try again"}
      </button>
    </div>
  );
}

/** The time, by the minute: a decision made today is said with its hour alone. */
function useMinute(): number {
  const [nowMs, setNowMs] = useState(() => correctedNowMs());
  useEffect(() => {
    const timer = window.setInterval(() => { setNowMs(correctedNowMs()); }, 60_000);
    return () => { window.clearInterval(timer); };
  }, []);
  return nowMs;
}

/** A version of the gangways, and whether they can be decided: what the two reads have to agree on. */
const standing = (snapshotId: string | undefined, open: boolean): string => (snapshotId === undefined ? "none" : `${snapshotId} ${open ? "open" : "closed"}`);

function ToDecide({ configId, plan, read }: { readonly configId: string; readonly plan: GangwaysPlan; readonly read: GangwaysPlanRead }): ReactElement {
  const nowMs = useMinute();
  const section = useRef<HTMLElement>(null);
  const reviews = useAuthStore((state) => state.user !== null && hasRole(REVIEW_QUEUE_ROLES, state.user.role));
  const name = plan.event?.name ?? plan.layoutName;
  const readPlanAgain = read.again;
  const desk = useReviewGangways({ configId, name, reviewStatus: plan.reviewStatus, onMovedOn: readPlanAgain });
  const readGangwaysAgain = desk.again;

  // A width is judged on the plan of its own version.
  const waits = desk.value === null || desk.value.snapshotId === plan.version?.snapshotId ? null : otherVersionWords(plan.version?.version ?? null, desk.value.version);

  // Whichever of the two has moved, the other is read again, once.
  const why = NOT_DECIDED_NOW[plan.reviewStatus];
  const nothing = why ?? (desk.status === "none" ? NO_VERSION : null);
  const byThePlan = standing(plan.version?.snapshotId, why === null);
  const byTheGangways = desk.status === "none" ? "none" : desk.value === null ? null : standing(desk.value.snapshotId, desk.value.mayDecide);
  const stands = useRef({ byThePlan, byTheGangways });
  stands.current = { byThePlan, byTheGangways };
  useEffect(() => { if (byTheGangways !== null && byTheGangways !== stands.current.byThePlan) readPlanAgain(); }, [byTheGangways, readPlanAgain]);
  useEffect(() => {
    const was = stands.current.byTheGangways;
    if (was !== null && was !== byThePlan) readGangwaysAgain();
  }, [byThePlan, readGangwaysAgain]);
  // A press that was refused or had no answer: the layout may have moved, or no longer be this person's.
  const said = [...desk.problems].map(([target, words]) => `${target} ${words}`).join("\n");
  useEffect(() => { if (said !== "") readPlanAgain(); }, [said, readPlanAgain]);

  return (
    <div className="enq-desk hk-gangways" data-register="ivory" data-beside="true">
      <section className="hk-gangways__sheet" aria-labelledby="hk-gangways-title">
        <BackToTheBoard />
        <p className="hk-gangways__over">Tight gangways</p>
        <h1 id="hk-gangways-title">{name}</h1>
        <Facts plan={plan} name={name} nowMs={nowMs} />
        {read.trouble !== null && <NotRead what="This page is as it was last read." read={read} />}
        <ThePlan plan={plan} gangways={desk.value} />
      </section>
      <section className="enq-panel hk-gangways__panel" data-register="forest" aria-label="Decide on the gangways">
        <div className="enq-panel__body">
          {/* On the page before it says anything, so that a layout that moves on while it is open is heard to. */}
          <div role="status">{nothing !== null && <p className="hk-gangways__say">{nothing}</p>}</div>
          {plan.reviewStatus === "approved" && <Link className="enq-quiet hk-gangways__on" to={`/hallkeeper/${configId}`}>Open the setup sheet</Link>}
          <ReviewGangways configId={configId} desk={desk} nowMs={nowMs} sectionRef={section} onBack={null} says={ON_THE_FLOOR} waits={waits} />
          {desk.status === "none" && <NotesWithoutPlace configId={configId} places={NO_PLACES} because={NOT_SAVED} />}
          <div className="enq-actions hk-gangways__on">
            {reviews && why === null && <Link className="enq-quiet" to={`/dashboard?view=reviews&review=${configId}`}>Open the review</Link>}
            <Link className="enq-quiet" to={BOARD}>Back to the Day Board</Link>
          </div>
        </div>
      </section>
    </div>
  );
}

function Facts({ plan: { event, layoutName, roomName, timeZone, version }, name, nowMs }: { readonly plan: GangwaysPlan; readonly name: string; readonly nowMs: number }): ReactElement {
  const startsAt = event?.startsAt ?? null, sentAtIso = version?.sentAt ?? null;
  const startsAtMs = startsAt === null ? null : Date.parse(startsAt);
  const sentAt = sentAtIso === null ? null : venueMoment(sentAtIso, timeZone);
  const facts: readonly (readonly [string, ReactNode])[] = [
    ["Day", startsAtMs === null ? "No day recorded" : `${formatLongDay(startsAtMs, nowMs, timeZone)}, from ${formatWallTime(startsAtMs, timeZone)}`],
    ["Room", roomName ?? "Not recorded"],
    ...(layoutName === name ? [] : [["Layout", layoutName] as const]),
    ...(version === null ? [] : [
      ["Version", version.version.toLocaleString("en-GB")] as const,
      ["Sent", sentAt === null ? "Not recorded" : `${sentAt}${version.sentBy === null ? ", by somebody whose name is not shown here" : `, by ${version.sentBy}`}`] as const,
    ]),
  ];
  return <dl className="hk-gangways__facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

/** The version as it was sent, large enough to find a place on it, with the mark of each. */
function ThePlan({ plan: { version, layoutName, roomName }, gangways }: { readonly plan: GangwaysPlan; readonly gangways: Gangways | null }): ReactElement | null {
  const [drawing, scale] = useDrawnScale({ width: 1000, height: 600, until: UNMEASURED, measured: true });
  const floorPlan = version?.floorPlan ?? null;
  const frozen = useMemo(() => {
    const prepared = prepareFrozenPlan(floorPlan);
    return prepared.kind === "saved" ? prepared.plan : null;
  }, [floorPlan]);
  const names = useMemo(() => (frozen === null ? [] : namesOnPlan(frozen, scale)), [frozen, scale]);
  if (version === null) return null;
  if (frozen === null) return <p className="hk-gangways__say">This version came without a plan that can be drawn. Its gangways are listed by their names.</p>;
  // The marks belong to one version: beside another they would stand in the wrong places.
  const places = gangways?.snapshotId === version.snapshotId ? gangways.places : NO_PLACES;
  const marks = gangwayMarks(places, frozen, names.map(({ box }) => box));
  return (
    <figure className="hk-gangways__plan rev-plan" data-marked="true">
      <PlanThumbnail plan={frozen} name={layoutName} room={roomName ?? "room"} marks={marks} tight={gangwaysOf(places).length} names={names} drawing={drawing} />
      <figcaption>{`The plan as it was sent, version ${version.version.toLocaleString("en-GB")}.${marks.length === 0 ? "" : " Each mark is a place on a tight gangway."}`}</figcaption>
    </figure>
  );
}
