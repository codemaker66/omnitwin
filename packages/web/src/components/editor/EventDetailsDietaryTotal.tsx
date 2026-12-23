import type { ReactElement } from "react";
import { useInRouterContext } from "react-router-dom";
import type { DietarySummary } from "@omnitwin/types";
import { useLinkedEvent } from "../../hooks/use-linked-event.js";
import { dietaryTotal, type GuestsExpected } from "../../lib/event-details-dietary-total.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { TEXT_SEC } from "../../constants/ui-palette.js";

// ---------------------------------------------------------------------------
// EventDetailsDietaryTotal: what the dietary counts add up to, beside the guests
// expected (T-1029). The guests are the planner's own: the count given in it
// comes first, then the linked event's, as the planner's status line has them.
// ---------------------------------------------------------------------------

export interface EventDetailsDietaryTotalProps {
  readonly id: string;
  readonly counts: DietarySummary;
}

export function EventDetailsDietaryTotal(props: EventDetailsDietaryTotalProps): ReactElement {
  const planned = useCockpitStore((state) => state.plannedGuestCount);
  // The event is named in the page's address, so there is one to read only on a page.
  const onAPage = useInRouterContext();
  if (planned !== null) return <Total {...props} guests={planned} />;
  return onAPage ? <BesideTheEvent {...props} /> : <Total {...props} guests="not recorded" />;
}

function BesideTheEvent(props: EventDetailsDietaryTotalProps): ReactElement {
  const { status, graph } = useLinkedEvent(useEditorStore((state) => state.venueId));
  // An event is made with 0 guests until somebody says how many.
  const recorded = graph !== null && graph.event.guestCount > 0 ? graph.event.guestCount : "not recorded";
  return <Total {...props} guests={status === "loading" ? "being read" : status === "error" ? "not read" : recorded} />;
}

function Total({ id, counts, guests }: EventDetailsDietaryTotalProps & { readonly guests: GuestsExpected }): ReactElement {
  const { words, look } = dietaryTotal(counts, guests);
  return (
    <p id={id} style={{ margin: 0, fontSize: 12, lineHeight: 1.45, color: TEXT_SEC }}>
      {words}{look !== null && <> <span style={{ color: "#eee" }}>{look}</span></>}
    </p>
  );
}
