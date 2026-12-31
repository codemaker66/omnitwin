import type { ReactElement } from "react";
import { useInRouterContext } from "react-router-dom";
import type { DietarySummary } from "@omnitwin/types";
import { useLinkedEvent } from "../../hooks/use-linked-event.js";
import { dietaryTotal, type GuestsExpected } from "../../lib/event-details-dietary-total.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { INK, SIZE } from "./event-details-look.js";

// ---------------------------------------------------------------------------
// EventDetailsDietaryTotal: what the dietary counts add up to, beside the guests
// expected (T-1029). The guests are the planner's own: the count given in it
// comes first, then the linked event's, as the planner's status line has them.
// ---------------------------------------------------------------------------

export interface EventDetailsDietaryTotalProps {
  readonly id: string;
  readonly counts: DietarySummary;
  /** The guests of the plan that a page of its own is about, null where it does not say. Not given in the planner. */
  readonly guests?: number | null | undefined;
}

export function EventDetailsDietaryTotal({ guests, ...props }: EventDetailsDietaryTotalProps): ReactElement {
  const planned = useCockpitStore((state) => state.plannedGuestCount);
  // The event is named in the page's address, and only staff may read it (use-linked-event). A client who comes from their
  // own event, and staff who open the layout from a list, have none to read here: then only the sum is said.
  const onAPage = useInRouterContext();
  // The planner may have another plan open than the page is about: what it knows is not this plan's.
  if (guests !== undefined) return <Total {...props} guests={guests ?? "unknown"} />;
  if (planned !== null) return <Total {...props} guests={planned} />;
  return onAPage ? <BesideTheEvent {...props} /> : <Total {...props} guests="unknown" />;
}

type SumProps = Omit<EventDetailsDietaryTotalProps, "guests">;

function BesideTheEvent(props: SumProps): ReactElement {
  const { status, graph } = useLinkedEvent(useEditorStore((state) => state.venueId));
  if (graph === null) return <Total {...props} guests={status === "error" ? "not read" : "unknown"} />;
  // An event is made with 0 guests until somebody says how many.
  return <Total {...props} guests={graph.event.guestCount > 0 ? graph.event.guestCount : "not recorded"} />;
}

function Total({ id, counts, guests }: SumProps & { readonly guests: GuestsExpected }): ReactElement {
  const { words, look } = dietaryTotal(counts, guests);
  return (
    <p id={id} style={{ margin: 0, fontSize: SIZE.line, lineHeight: 1.45, color: INK.quiet }}>
      {words}{look !== null && <> <span style={{ color: INK.text }}>{look}</span></>}
    </p>
  );
}
