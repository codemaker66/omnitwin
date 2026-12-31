import type { ReactElement } from "react";
import type { EnquiryPlan } from "@omnitwin/types/enquiry-plan";
import type { ProjectedFrozenPlan } from "../../lib/hallkeeper-frozen-plan.js";
import "./sent-plan.css";

// ---------------------------------------------------------------------------
// A version of a plan as the venue was given it, drawn small, and its largest
// items: at the reviews' desk the one that is reviewed, and at the enquiries'
// desk the one that came with the enquiry. Both draw what was frozen, never
// the layout as it stands now.
// ---------------------------------------------------------------------------

const PLAN_ITEMS_SHOWN = 5;

/** Its largest items, how many of each, and how many kinds there are besides. */
export function SentPlanItems({ items }: { readonly items: NonNullable<EnquiryPlan["drawing"]>["items"] }): ReactElement {
  const sorted = [...items].sort((a, b) => b.qty - a.qty);
  const shown = sorted.slice(0, PLAN_ITEMS_SHOWN);
  const more = sorted.length - shown.length;
  return (
    <>
      {shown.length === 0 ? (
        <p className="enq-next__hint">The plan has no furniture on it.</p>
      ) : (
        <dl className="rev-plan__items">
          {shown.map((item) => (
            <div key={`${item.category}:${item.name}`}>
              <dt>{item.name}</dt>
              <dd>{item.qty.toLocaleString("en-GB")}</dd>
            </div>
          ))}
        </dl>
      )}
      {more > 0 && <p className="enq-next__hint">and {more.toLocaleString("en-GB")} more {more === 1 ? "kind" : "kinds"} of item</p>}
    </>
  );
}

const FOOTPRINT_TONE: Readonly<Record<string, string>> = {
  table: "#264337",
  chair: "#8a8d7c",
  stage: "#9a4a25",
};

/** The frozen plan drawn small: the room's outline and every footprint. */
export function SentPlanThumbnail({ plan, drawnAs, room }: { readonly plan: ProjectedFrozenPlan; readonly drawnAs: string; readonly room: string }): ReactElement {
  const points = (list: readonly { readonly x: number; readonly y: number }[]): string =>
    list.map((point) => `${String(point.x)},${String(point.y)}`).join(" ");
  return (
    <svg className="rev-plan__thumb" viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid meet" role="img"
      aria-label={`${drawnAs}: ${String(plan.objects.length)} ${plan.objects.length === 1 ? "piece" : "pieces"} in the ${room}`}>
      <polygon points={points(plan.outline)} fill="#fffdf7" stroke="#6f6a5e" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      {plan.objects.map(({ object, center, corners, width, depth }) => {
        const tone = FOOTPRINT_TONE[object.category] ?? "#6f6a5e";
        return object.collisionType === "cylinder" ? (
          <ellipse key={object.objectId} cx={center.x} cy={center.y} rx={width / 2} ry={depth / 2} fill={tone} fillOpacity={0.28}
            stroke={tone} strokeWidth={1} vectorEffect="non-scaling-stroke"
            transform={`rotate(${String(-object.rotationY * 180 / Math.PI)} ${String(center.x)} ${String(center.y)})`} />
        ) : (
          <polygon key={object.objectId} points={points(corners)} fill={tone} fillOpacity={0.28} stroke={tone} strokeWidth={1}
            vectorEffect="non-scaling-stroke" />
        );
      })}
    </svg>
  );
}
