import { useId, useState, type ReactElement } from "react";
import type { BringAlongInput } from "@omnitwin/types";
import { ActivityIndicator } from "../shared/Activity.js";
import { RIGHT_AS_IT_IS, askedOf, bringWords, bringingWords, choiceWords, whichDayWords, type Offer } from "./moved-date-words.js";

/** So many days have a button each; of more, one is picked from a list. */
const BUTTONS_AT_MOST = 4;

/**
 * The press that brings an enquiry's or a deal's date along with a moved
 * booking (T-948), on the Diary and beside a proposal. Where the event is on
 * several days it asks which of them it is now, and never chooses one itself
 * or calls one likely. Where it is on the day that the records say still, that
 * they are right as they are is an answer too.
 */
export function BringAlongOffer({ offer, alone = true, working, busy, onBring, onRight, className }: {
  readonly offer: Offer;
  /** Nothing else is asked beside it. */
  readonly alone?: boolean;
  /** The press on its way, of this offer or of another beside it. */
  readonly working: BringAlongInput | null;
  /** Nothing can be pressed just now. */
  readonly busy: boolean;
  readonly onBring: (asked: BringAlongInput) => void;
  readonly onRight?: (offer: Offer) => void;
  readonly className: string;
}): ReactElement {
  const questionId = useId();
  const [picked, setPicked] = useState("");
  const others = offer.days.filter((day) => day !== offer.from);
  const button = (day: string, words: string): ReactElement => {
    const asked = askedOf(offer, day);
    const isOnItsWay = working !== null && working.from === asked.from && working.to === day
      && [...working.enquiryIds, ...working.dealIds].join() === [...asked.enquiryIds, ...asked.dealIds].join();
    return (
      <button key={day} type="button" className={className} aria-disabled={busy} aria-busy={isOnItsWay} onClick={() => { if (!busy) onBring(asked); }}>
        {isOnItsWay ? <ActivityIndicator size={18} /> : null}
        {isOnItsWay ? bringingWords(asked) : words}
      </button>
    );
  };
  if (offer.days.length === 1) return <>{others.map((day) => button(day, bringWords(askedOf(offer, day))))}</>;
  const chosen = others.find((day) => day === picked);
  return (
    <div className="bring-along" role="group" aria-labelledby={questionId}>
      <p id={questionId} className="bring-along__question">{whichDayWords(offer, alone)}</p>
      <div className="bring-along__days">
        {offer.days.length <= BUTTONS_AT_MOST ? others.map((day) => button(day, choiceWords(day, offer))) : (
          <>
            <select className="bring-along__list" aria-labelledby={questionId} value={chosen ?? ""} onChange={(event) => { setPicked(event.target.value); }}>
              <option value="" disabled>Pick a day</option>
              {others.map((day) => <option key={day} value={day}>{choiceWords(day, offer)}</option>)}
            </select>
            {chosen === undefined ? null : button(chosen, bringWords(askedOf(offer, chosen)))}
          </>
        )}
        {onRight === undefined || !offer.days.includes(offer.from) ? null : (
          <button type="button" className={className} aria-disabled={busy} onClick={() => { if (!busy) onRight(offer); }}>{RIGHT_AS_IT_IS}</button>
        )}
      </div>
    </div>
  );
}
