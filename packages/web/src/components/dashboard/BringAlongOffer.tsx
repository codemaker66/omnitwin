import { useId, type ReactElement } from "react";
import type { BringAlongInput } from "@omnitwin/types";
import { ActivityIndicator } from "../shared/Activity.js";
import { askedOf, bringWords, bringingWords, choiceWords, whichDayWords, type Offer } from "./moved-date-words.js";

/**
 * The press that brings an enquiry's or a deal's date along with a moved
 * booking (T-948), on the Diary and beside a proposal. Where the booking has
 * several days and nobody can tell which of them the record is for, it asks,
 * with a button for each: it never chooses the day itself.
 */
export function BringAlongOffer({ offer, working, busy, onBring, className }: {
  readonly offer: Offer;
  /** The press on its way, of this offer or of another beside it. */
  readonly working: BringAlongInput | null;
  /** Nothing can be pressed just now. */
  readonly busy: boolean;
  readonly onBring: (asked: BringAlongInput) => void;
  readonly className: string;
}): ReactElement {
  const questionId = useId();
  const several = offer.days.length > 1;
  const buttons = offer.days.map((day) => {
    const asked = askedOf(offer, day);
    const isOnItsWay = working !== null && working.from === asked.from && working.to === day
      && [...working.enquiryIds, ...working.dealIds].join() === [...asked.enquiryIds, ...asked.dealIds].join();
    return (
      <button key={day} type="button" className={className} aria-disabled={busy} aria-busy={isOnItsWay} onClick={() => { if (!busy) onBring(asked); }}>
        {isOnItsWay ? <ActivityIndicator size={18} /> : null}
        {isOnItsWay ? bringingWords(asked) : several ? choiceWords(day, offer) : bringWords(asked)}
      </button>
    );
  });
  return several ? (
    <div className="bring-along" role="group" aria-labelledby={questionId}>
      <p id={questionId} className="bring-along__question">{whichDayWords(offer)}</p>
      <div className="bring-along__days">{buttons}</div>
    </div>
  ) : <>{buttons}</>;
}
