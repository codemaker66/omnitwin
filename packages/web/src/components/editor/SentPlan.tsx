import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { gangwaysOf, type ConfigurationSheetSnapshot, type ReviewGangways } from "@omnitwin/types";
import { getLatestSnapshot, safeParseSnapshot } from "../../api/configuration-reviews.js";
import { gangwayMarks } from "../../lib/gangway-marks.js";
import { prepareFrozenPlan } from "../../lib/hallkeeper-frozen-plan.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { PlanThumbnail } from "../shared/PlanThumbnail.js";

// ---------------------------------------------------------------------------
// The version that the venue answered, drawn small under its answer: the
// message calls each tight gangway by its mark ("1b"), and this is where the
// planner sees which one that is. It is the plan as it was sent, whatever has
// been moved in the room since.
// ---------------------------------------------------------------------------

type Read = { readonly kind: "reading" } | { readonly kind: "failed"; readonly trying: boolean } | { readonly kind: "ready"; readonly snapshot: ConfigurationSheetSnapshot | null };

export function SentPlan({ configId, gangways }: { readonly configId: string; readonly gangways: ReviewGangways }): ReactElement | null {
  const [read, setRead] = useState<Read>({ kind: "reading" });
  const [asks, setAsks] = useState(0);
  const figure = useRef<HTMLElement>(null);
  useEffect(() => {
    let left = false;
    void (async () => {
      let next: Read = { kind: "failed", trying: false };
      try { next = { kind: "ready", snapshot: safeParseSnapshot(await getLatestSnapshot(configId)) }; } catch { /* Said, with a way to try again. */ }
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- mutated by cleanup closure
      if (!left) setRead(next);
    })();
    return () => { left = true; };
  }, [configId, asks]);

  // The marks belong to one version: beside another they would stand in the wrong places.
  const sent = read.kind === "ready" && read.snapshot?.id === gangways.snapshotId ? read.snapshot : null;
  const plan = useMemo(() => {
    const frozen = sent === null ? null : prepareFrozenPlan(sent.payload.floorPlan);
    return frozen?.kind === "saved" ? { frozen: frozen.plan, marks: gangwayMarks(gangways.places, frozen.plan) } : null;
  }, [sent, gangways]);

  // The press that loaded it has gone with its line: the keyboard goes on to the plan.
  const pressed = asks > 0 && plan !== null;
  useEffect(() => { if (pressed && document.activeElement === document.body) figure.current?.focus(); }, [pressed]);

  if (read.kind === "reading") return <ActivityStatus className="submit-review__sent-reading">Loading the plan that was sent…</ActivityStatus>;
  if (read.kind === "failed") {
    return (
      <div className="submit-review__sent">
        <p>The plan that was sent could not be loaded.</p>
        <button type="button" className="submit-review__retry" aria-disabled={read.trying || undefined} aria-busy={read.trying}
          onClick={() => { if (!read.trying) { setRead({ kind: "failed", trying: true }); setAsks((count) => count + 1); } }}>
          {read.trying && <ActivityIndicator size={16} />}
          {read.trying ? "Loading it again…" : "Try again"}
        </button>
      </div>
    );
  }
  if (sent === null || plan === null) return null;
  return (
    <figure ref={figure} tabIndex={-1} className="submit-review__sent" data-testid="sent-plan">
      <PlanThumbnail plan={plan.frozen} name={sent.payload.config.name} room={sent.payload.space.name} marks={plan.marks} tight={gangwaysOf(gangways.places).length} />
      <figcaption>{`Version ${sent.version.toLocaleString("en-GB")}, as it was sent. Each mark is a place on a tight gangway.`}</figcaption>
    </figure>
  );
}
