import type { ReactElement } from "react";
import type { PendingReviewEntry, PlannedActivity } from "../../../api/configuration-reviews.js";
import { eventDateLong } from "../enquiries/enquiry-desk-format.js";
import { countOf, plannedDayBesideDiary } from "./review-desk-format.js";

// ---------------------------------------------------------------------------
// What the plan says of its event, for the reviewer. It is the planner's word:
// the day in it is held in no Diary, so it stands under what the Diary says
// and never in its place. What nobody gave is left out, and what the panel
// says already (the layout's name, its number of guests) is not said twice.
// ---------------------------------------------------------------------------

const LAYOUT_WORDS: Readonly<Record<NonNullable<PlannedActivity["layout"]>, string>> = {
  theatre: "theatre layout",
  classroom: "classroom layout",
  dinner: "dinner layout",
  reception: "reception layout",
};

/** "Until 22:00", or "Until 01:00 the next day" for what goes on after midnight. */
function untilWords({ startsAt, endsAt }: PlannedActivity): string | null {
  if (endsAt === null) return null;
  return startsAt !== null && endsAt < startsAt ? `Until ${endsAt} the next day` : `Until ${endsAt}`;
}

/** "Until 22:00 · Grand Hall · set up from 16:30 · 96 covers, to be confirmed". */
export function activityDetails(activity: PlannedActivity): string {
  const covers = activity.covers === null ? null : countOf(activity.covers, "cover", "covers");
  return [
    untilWords(activity),
    activity.room,
    activity.guests === null ? null : countOf(activity.guests, "guest", "guests"),
    activity.setUpFrom === null ? null : `set up from ${activity.setUpFrom}`,
    activity.layout === null ? null : LAYOUT_WORDS[activity.layout],
    covers === null || !activity.coversToConfirm ? covers : `${covers}, to be confirmed`,
  ].filter((part) => part !== null).join(" · ");
}

/** The plan's own day, under the Diary's, where the Diary does not say the same. */
export function PlannedDay({ entry }: { readonly entry: PendingReviewEntry }): ReactElement | null {
  const day = eventDateLong(plannedDayBesideDiary(entry));
  return day === null ? null : <dd className="rev-planned__day">{`Planned for ${day}`}</dd>;
}

export function PlannedEvent({ entry }: { readonly entry: PendingReviewEntry }): ReactElement | null {
  const { planned } = entry;
  if (planned === null) return null;
  const title = planned.title === entry.name ? null : planned.title;
  const guests = planned.guests === null || planned.guests === entry.guestCount ? null : `${countOf(planned.guests, "guest", "guests")} in all`;
  const heading = [title, guests].filter((part) => part !== null).join(" · ");
  if (heading === "" && !planned.exclusive && planned.activities.length === 0) return null;
  return (
    <section className="enq-section" data-testid="review-planned-event">
      <h3>The event, as planned</h3>
      {heading !== "" && <p className="rev-planned__line">{heading}</p>}
      {planned.exclusive && <p className="rev-planned__line">They ask about exclusive hire.</p>}
      {planned.activities.length > 0 && (
        <ol className="rev-planned__order" aria-label="Running order">
          {planned.activities.map((activity, index) => (
            <li key={index}>
              <span className="rev-planned__time">{activity.startsAt ?? <span className="rev-planned__none">Not set</span>}</span>
              <span className="rev-planned__what">
                {activity.use}
                <span className="rev-planned__more">{activityDetails(activity)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
