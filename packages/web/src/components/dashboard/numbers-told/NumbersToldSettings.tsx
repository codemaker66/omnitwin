import { useId, useLayoutEffect, useMemo, useRef, type ReactElement } from "react";
import { DEPARTMENT_NAME_MAX, type NumbersToldStanding } from "@omnitwin/types";
import { getNumbersTold, numbersToldFromRefusal, saveNumbersTold } from "../../../api/numbers-seen.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { NUMBERS_TOLD_PLACE } from "../../shared/guest-numbers/guest-numbers-link.js";
import { keepWords, recallWords } from "../desk-words.js";
import { VenueRule, type VenueRuleFields, type VenueRuleKept } from "../venue-rule/VenueRule.js";
import {
  LIST_WORDS, TAKE_OFF_CONSEQUENCE, consequenceWords, draftOf, mayAdd, mistakesOf, sameTold, standingWords, toldOf, wordsOver, type NumbersToldDraft,
} from "./numbers-told-format.js";
import "./NumbersToldSettings.css";

// ---------------------------------------------------------------------------
// Who is told the numbers (T-1160): the departments that have to know when an
// event's guest numbers change, as the venue calls them. Each event then shows
// which of them know (components/shared/guest-numbers). A venue that names
// nobody works as before: the floor is asked, and nobody else.
// ---------------------------------------------------------------------------

function DepartmentFields({ draft, change, saving, tried }: VenueRuleFields<NumbersToldDraft>): ReactElement {
  const id = useId();
  const fieldsRef = useRef<HTMLFieldSetElement>(null);
  /** Where the keyboard goes once a field has come or gone. */
  const focusNext = useRef<number | null>(null);
  const mistakes = tried ? mistakesOf(draft) : [];
  useLayoutEffect(() => {
    if (focusNext.current === null) return;
    const fields = fieldsRef.current?.querySelectorAll("input");
    fields?.[Math.min(focusNext.current, fields.length - 1)]?.focus();
    focusNext.current = null;
  });
  return (
    <fieldset ref={fieldsRef} className="numbers-told__fields" disabled={saving}>
      <legend className="numbers-told__legend">Departments that are told</legend>
      <p id={`${id}-hint`} className="numbers-told__hint">Write each as you call it, for example Kitchen. Name departments, not people.</p>
      <ol className="numbers-told__list">
        {draft.names.map((name, at) => {
          const nth = `Department ${String(at + 1)}`;
          const mistake = mistakes[at] ?? null;
          return (
            // A field is its place in the list: the names move up when one goes.
            <li key={at} className="numbers-told__field">
              <label htmlFor={`${id}-${String(at)}`}>{nth}</label>
              <div className="numbers-told__line">
                <input id={`${id}-${String(at)}`} type="text" value={name} maxLength={DEPARTMENT_NAME_MAX} autoComplete="off"
                  aria-invalid={mistake !== null} aria-describedby={`${id}-hint${mistake === null ? "" : ` ${id}-${String(at)}-mistake`}`}
                  {...(at === 0 ? { "data-focus": "panel" } : {})}
                  onChange={(event) => { change({ names: draft.names.map((one, index) => (index === at ? event.target.value : one)) }); }} />
                {draft.names.length > 1 && (
                  <button type="button" className="venue-rule__quiet" aria-label={`Take off: ${name.trim() === "" ? nth : name.trim()}`}
                    onClick={() => {
                      focusNext.current = at;
                      change({ names: draft.names.filter((_, index) => index !== at) });
                    }}>Take off</button>
                )}
              </div>
              {mistake !== null && <p id={`${id}-${String(at)}-mistake`} className="numbers-told__mistake">{mistake}</p>}
            </li>
          );
        })}
      </ol>
      {mayAdd(draft) ? (
        <button type="button" className="venue-rule__quiet numbers-told__add" onClick={() => {
          focusNext.current = draft.names.length;
          change({ names: [...draft.names, ""] });
        }}>Add another</button>
      ) : <p className="numbers-told__hint">That is as many as the list holds.</p>}
    </fieldset>
  );
}

export interface NumbersToldSettingsProps {
  readonly venueId: string;
  /** Whether this person may name the departments: the venue's own administrators
   *  and managers (NUMBERS_TOLD_ROLES). The API enforces the same. */
  readonly canSet: boolean;
}

export function NumbersToldSettings({ venueId, canSet }: NumbersToldSettingsProps): ReactElement {
  const person = useAuthStore((state) => state.user?.id ?? "");
  // A list half written is the person's until they save it or let it go
  // (desk-words.ts), whichever desk they look at meanwhile.
  const kept = useMemo((): VenueRuleKept<NumbersToldDraft, NumbersToldStanding> => ({
    pickUp: (standing) => {
      const words = recallWords(person, "told", venueId);
      if (words === null) return null;
      const left = wordsOver(words.draft, standing);
      if (left === null) keepWords(person, "told", venueId, null);
      return left === null ? null : { draft: words.draft, changed: words.seen !== standing.revision };
    },
    keep: (draft, standing) => { keepWords(person, "told", venueId, wordsOver(draft, standing)); },
    letGo: (sent) => {
      if (sent === undefined || recallWords(person, "told", venueId)?.draft === sent) keepWords(person, "told", venueId, null);
    },
  }), [person, venueId]);
  return (
    <VenueRule venueId={venueId} canSet={canSet} name="numbers-told" id={NUMBERS_TOLD_PLACE}
      title="Who is told the numbers"
      intro="The departments that have to know when an event’s guest numbers change, such as the kitchen. Each event then shows which of them know, and whoever tells them says so there. Nothing is sent to them. The floor is always asked, and is not named here."
      formName="The departments that are told"
      turnOffConsequence={TAKE_OFF_CONSEQUENCE}
      words={LIST_WORDS}
      read={getNumbersTold} save={saveNumbersTold} fromRefusal={numbersToldFromRefusal} same={sameTold}
      standingWords={standingWords}
      draftOf={draftOf} ruleOf={toldOf}
      consequence={consequenceWords}
      kept={kept}
      fields={(panel) => <DepartmentFields {...panel} />} />
  );
}
