import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { firstPlanStart, settleHere, type WhereItOpens } from "../../lib/studio-start.js";
import { ActivityStatus } from "../shared/Activity.js";
import { ArrivalCurtainLift } from "../shared/ArrivalCurtainLift.js";
import { PlannerSuspenseUnderlay } from "./PlannerArrivalShell.js";

/** The browser may ask before it leaves a page, and the person may stay, or Studio's own page may not come. */
const STILL_HERE_MS = 10_000;

interface LeadToStudioProps {
  /** Asks where it opens. Never throws, and answers in time. A new function is asked anew. */
  readonly ask: () => Promise<WhereItOpens>;
  /** This planner has it, or the person goes on in it meanwhile. */
  readonly onHere: () => void;
  /** What has not opened, when it hasn't. */
  readonly stuck: string;
  /** What is under way when it is tried again. */
  readonly working: string;
}

/**
 * Leads from an address of this planner to Trades Hall Studio, without this planner being loaded or asked. What is seen
 * meanwhile is this planner's own arrival. When nobody can say where to go, or Studio's page does not come, the page says
 * so and asks again. When their plan is there and Studio is closed, it says that, and offers to plan here meanwhile.
 */
export function LeadToStudio({ ask, onHere, stuck, working }: LeadToStudioProps): React.ReactElement {
  const [trouble, setTrouble] = useState<{ readonly what: "stuck" | "closed"; readonly tries: number } | null>(null);
  const [isTrying, setIsTrying] = useState(true);
  const isGone = useRef(false);
  const isAsking = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const leads = useCallback((): void => {
    if (isAsking.current) return;
    isAsking.current = true;
    clearTimeout(timer.current);
    setIsTrying(true);
    const says = (what: "stuck" | "closed"): void => {
      isAsking.current = false;
      setIsTrying(false);
      setTrouble((before) => ({ what, tries: (before?.tries ?? 0) + 1 }));
    };
    void ask().then((where) => {
      // Somebody who has gone to another page meanwhile is not taken away from it.
      if (isGone.current) return;
      if (where === "here") {
        onHere();
        return;
      }
      if (typeof where !== "object") {
        says(where === "closed" ? "closed" : "stuck");
        return;
      }
      // In this page's place, so that Back does not come to one that leads on again.
      window.location.replace(where.there);
      timer.current = setTimeout(says, STILL_HERE_MS, "stuck");
    });
  }, [ask, onHere]);
  useEffect(() => {
    isGone.current = false;
    leads();
    return () => {
      isGone.current = true;
      isAsking.current = false;
      clearTimeout(timer.current);
    };
  }, [leads]);
  const waits = trouble?.what === "stuck" && !isTrying;
  useEffect(() => {
    if (!waits) return;
    window.addEventListener("online", leads);
    return () => { window.removeEventListener("online", leads); };
  }, [waits, leads]);

  if (trouble === null) return <PlannerSuspenseUnderlay />;
  return (
    <div className="vv-route-state">
      <ArrivalCurtainLift />
      <section className="vv-state-panel">
        {/* A new one each time, or the same words would not be read out again. */}
        <div role="alert" key={trouble.tries}>
          <h1>{trouble.what === "stuck" ? stuck : "Your last plan can’t be opened just now"}</h1>
          <p>
            {trouble.what === "stuck"
              ? "The planner didn’t answer in time. Check your connection, then try again."
              : "It is in the new planner, which isn’t open at the moment. You can try again, or plan here meanwhile."}
          </p>
        </div>
        <div className="vv-state-actions">
          <button type="button" className="vv-button primary" aria-disabled={isTrying} onClick={leads}>Try again</button>
          {trouble.what === "closed" && !isTrying && <button type="button" className="vv-button" onClick={onHere}>Plan here</button>}
          {isTrying && <ActivityStatus>{working}</ActivityStatus>}
        </div>
      </section>
    </div>
  );
}

/** Why a new plan has not been begun, and that it is being tried again. */
export const PLANNER_STUCK = { stuck: "Couldn’t open the planner", working: "Opening the planner…" } as const;

/**
 * The planner's own address for somebody who has begun nothing in this planner with this browser and is not signed in: a
 * visitor's first press on "Plan an event", or one that comes back to a plan in Studio. They are led there before this
 * planner's code has come, which is what most of the wait would be. For anybody else this planner looks first for what
 * they have here, and leads there itself (EditorPage.tsx).
 */
export function NewPlanLead({ venueSlug, spaceSlug, another, onHere }: {
  readonly venueSlug: string | undefined;
  readonly spaceSlug: string;
  readonly another: boolean;
  readonly onHere: () => void;
}): React.ReactElement {
  const start = useMemo(() => firstPlanStart({ venueSlug, spaceSlug, another }), [venueSlug, spaceSlug, another]);
  const ask = useCallback((): Promise<WhereItOpens> => start?.ask() ?? Promise.resolve("here"), [start]);
  const { key } = useLocation();
  const isHere = useCallback((): void => {
    settleHere(key);
    onHere();
  }, [key, onHere]);
  return <LeadToStudio ask={ask} onHere={isHere} {...PLANNER_STUCK} />;
}
