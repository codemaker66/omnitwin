import type { ReactElement } from "react";
import { CONFIRM_FACTS, ruleConsequence, ruleNeeds, type ConfirmFact, type ConfirmRule } from "@omnitwin/types";
import { getConfirmRule, ruleFromRefusal, saveConfirmRule } from "../../../api/confirm-rule.js";
import { VenueRule } from "../venue-rule/VenueRule.js";
import { FACT_CHOICES, NOTHING_CHOSEN, TURN_OFF_CONSEQUENCE, sameRule, standingWords } from "./confirm-rule-format.js";

// ---------------------------------------------------------------------------
// Confirming a booking (T-1116): what must be on record first, set by the
// venue itself. A venue that sets nothing works as before.
// ---------------------------------------------------------------------------

const NO_RULE: ConfirmRule = { needsAccepted: false, needsSigned: false, needsDeposit: false, allowsException: false };

function withFact(rule: ConfirmRule, fact: ConfirmFact, asked: boolean): ConfirmRule {
  switch (fact) {
    case "accepted": return { ...rule, needsAccepted: asked };
    case "signed": return { ...rule, needsSigned: asked };
    case "deposit": return { ...rule, needsDeposit: asked };
  }
}

/** A rule asks for something; one that asks for nothing is none. */
const asksForSomething = (rule: ConfirmRule): boolean => CONFIRM_FACTS.some((fact) => ruleNeeds(rule, fact));

export interface ConfirmRuleSettingsProps {
  readonly venueId: string;
  /** Whether this person may set the rule: the venue's own administrators and
   *  managers (CONFIRM_RULE_ROLES). The API enforces the same. */
  readonly canSet: boolean;
}

export function ConfirmRuleSettings({ venueId, canSet }: ConfirmRuleSettingsProps): ReactElement {
  return (
    <VenueRule venueId={venueId} canSet={canSet} name="confirm-rule"
      title="Confirming a booking"
      intro="What must be on record before a provisional booking is confirmed. Nothing is ever confirmed by itself: somebody in the office always presses."
      formName="The rule for confirming a booking"
      turnOffConsequence={TURN_OFF_CONSEQUENCE}
      read={getConfirmRule} save={saveConfirmRule} fromRefusal={ruleFromRefusal} same={sameRule}
      standingWords={standingWords}
      draftOf={(rule) => rule ?? NO_RULE}
      ruleOf={(draft: ConfirmRule) => (asksForSomething(draft) ? draft : null)}
      saveWaits
      consequence={(draft) => (asksForSomething(draft) ? ruleConsequence(draft) : NOTHING_CHOSEN)}
      fields={({ draft, change, saving }) => (
        <>
          <fieldset className="venue-rule__choices" disabled={saving}>
            <legend>Before a booking is confirmed</legend>
            {CONFIRM_FACTS.map((fact, index) => (
              <label key={fact}>
                <input type="checkbox" checked={ruleNeeds(draft, fact)} {...(index === 0 ? { "data-focus": "panel" } : {})}
                  onChange={(event) => { change(withFact(draft, fact, event.target.checked)); }} />
                <span>{FACT_CHOICES[fact]}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="venue-rule__choices" disabled={saving}>
            <legend>When some of it is missing</legend>
            <label>
              <input type="checkbox" checked={draft.allowsException}
                onChange={(event) => { change({ ...draft, allowsException: event.target.checked }); }} />
              <span>A booking may still be confirmed, for a written reason</span>
            </label>
          </fieldset>
        </>
      )} />
  );
}
