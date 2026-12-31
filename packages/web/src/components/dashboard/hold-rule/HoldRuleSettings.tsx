import { useId, useMemo, type ReactElement } from "react";
import { HOLD_NEXT_STEP_MAX, type HoldRuleStanding } from "@omnitwin/types";
import { getHoldRule, holdRuleFromRefusal, saveHoldRule } from "../../../api/hold-rule.js";
import { correctedNowMs } from "../../../lib/clock-offset.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { keepWords, recallWords } from "../desk-words.js";
import { VenueRule, type VenueRuleFields, type VenueRuleKept } from "../venue-rule/VenueRule.js";
import {
  TURN_OFF_CONSEQUENCE, draftOf, mistakesOf, placedToday, ruleOf, sameRule, standingWords, wordsOver, type HoldRuleDraft,
} from "./hold-rule-format.js";
import "./HoldRuleSettings.css";

// ---------------------------------------------------------------------------
// Holds (T-1157): how long a client has to decide, and what is done before then,
// set by the venue itself. The Diary fills a new hold's form in from it. A venue
// that sets nothing works as before; what we would suggest stands beside a field
// as an example, never in it.
// ---------------------------------------------------------------------------

/** Where the Diary's link to this section arrives. */
export const HOLD_RULE_PLACE = "holds";

type TextField = Exclude<keyof HoldRuleDraft, "fridayBefore">;

function HoldFields({ draft, change, saving, tried }: VenueRuleFields<HoldRuleDraft>): ReactElement {
  const id = useId();
  const mistakes = tried ? mistakesOf(draft) : {};
  /** What a field shares with the others: its value, its mistake, and what it is read out with. */
  const field = (name: TextField) => ({
    id: `${id}-${name}`,
    value: draft[name],
    autoComplete: "off",
    "aria-invalid": mistakes[name] !== undefined,
    "aria-describedby": `${id}-${name}-hint${mistakes[name] === undefined ? "" : ` ${id}-${name}-mistake`}`,
    onChange: (event: { readonly target: { readonly value: string } }) => { change({ ...draft, [name]: event.target.value }); },
  });
  const beside = (name: TextField, hint: string): ReactElement => (
    <>
      <p id={`${id}-${name}-hint`} className="hold-rule__hint">{hint}</p>
      {mistakes[name] !== undefined && <p id={`${id}-${name}-mistake`} className="hold-rule__mistake">{mistakes[name]}</p>}
    </>
  );
  return (
    <fieldset className="hold-rule__fields" disabled={saving}>
      <div className="hold-rule__field">
        <label htmlFor={`${id}-decideDays`}>Days the client has to decide</label>
        <input {...field("decideDays")} type="text" inputMode="numeric" maxLength={4} data-focus="panel" />
        {beside("decideDays", "For example: 14")}
      </div>
      <div className="hold-rule__field">
        <label htmlFor={`${id}-decideTime`}>Time of day it ends</label>
        <input {...field("decideTime")} type="time" />
        {beside("decideTime", "For example: 12:00")}
      </div>
      <div className="hold-rule__field hold-rule__field--wide">
        <label htmlFor={`${id}-nextStep`}>What is done next</label>
        <input {...field("nextStep")} type="text" maxLength={HOLD_NEXT_STEP_MAX} />
        {beside("nextStep", "For example: Ring to ask how they are getting on. It goes on every new hold, so name no client.")}
      </div>
      <div className="hold-rule__field hold-rule__field--wide">
        <label htmlFor={`${id}-nextStepDaysBefore`}>Days before the decision that it is due</label>
        <input {...field("nextStepDaysBefore")} type="text" inputMode="numeric" maxLength={4} />
        {beside("nextStepDaysBefore", "For example: 2")}
      </div>
      <div className="venue-rule__choices hold-rule__field--wide">
        <label>
          <input type="checkbox" checked={draft.fridayBefore} onChange={(event) => { change({ ...draft, fridayBefore: event.target.checked }); }} />
          <span>Move a date on a Saturday or a Sunday to the Friday before</span>
        </label>
      </div>
    </fieldset>
  );
}

export interface HoldRuleSettingsProps {
  readonly venueId: string;
  /** Whether this person may set the rule: the venue's own administrators and
   *  managers (HOLD_RULE_ROLES). The API enforces the same. */
  readonly canSet: boolean;
}

export function HoldRuleSettings({ venueId, canSet }: HoldRuleSettingsProps): ReactElement {
  const person = useAuthStore((state) => state.user?.id ?? "");
  // A rule half written is the person's until they save it or let it go
  // (desk-words.ts), whichever desk they look at meanwhile.
  const kept = useMemo((): VenueRuleKept<HoldRuleDraft, HoldRuleStanding> => ({
    pickUp: (standing) => {
      const words = recallWords(person, "holds", venueId);
      if (words === null) return null;
      const left = wordsOver(words.draft, standing);
      if (left === null) keepWords(person, "holds", venueId, null);
      return left === null ? null : { draft: words.draft, changed: words.seen !== standing.revision };
    },
    keep: (draft, standing) => { keepWords(person, "holds", venueId, wordsOver(draft, standing)); },
    letGo: (sent) => {
      if (sent === undefined || recallWords(person, "holds", venueId)?.draft === sent) keepWords(person, "holds", venueId, null);
    },
  }), [person, venueId]);
  return (
    <VenueRule venueId={venueId} canSet={canSet} name="hold-rule" id={HOLD_RULE_PLACE}
      title="Holds"
      intro="How long a client has to decide, and what is done before then. The Diary fills these in on a new hold, never later than the day before the booking, and whoever places it can change them. Nothing lapses by itself, and nothing is sent to the client."
      formName="The rule for a new hold"
      turnOffConsequence={TURN_OFF_CONSEQUENCE}
      read={getHoldRule} save={saveHoldRule} fromRefusal={holdRuleFromRefusal} same={sameRule}
      standingWords={standingWords}
      draftOf={draftOf} ruleOf={ruleOf}
      consequence={(draft, standing) => placedToday(draft, correctedNowMs(), standing.timeZone)}
      kept={kept}
      fields={(panel) => <HoldFields {...panel} />} />
  );
}
