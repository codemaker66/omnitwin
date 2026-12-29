import { VAT_TREATMENTS } from "@omnitwin/types";
import { useId, type FormEvent, type ReactElement, type RefObject } from "react";
import type { CreatePricingRuleInput } from "../../../api/pricing.js";
import type { DeskRule } from "../../../api/pricing-desk.js";
import { useFigureFault } from "../../../hooks/use-figure-fault.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { treatmentName } from "../billing-details/billing-details-form.js";
import { useDeskWords } from "../desk-words.js";
import { WINDOW_COPY } from "../pricing-rule-window.js";
import { changedByBoth, changeRecord, unsavedChanges, withChanges, type Changes } from "../record-changes.js";
import { besideWords, chargedSinceWords, rateFieldWords, rateRecord, rateStanding, shownChanges, type RateOpened, type RateWords, type UnfinishedDate } from "./pricing-unsaved.js";
import {
  amountMinor,
  consequenceWords,
  guestBandsWords,
  rateAmountRefusal,
  readDraft,
  type DraftField,
  type RateDraft,
} from "./pricing-desk-format.js";
import { choiceHint, choiceWords, type ListVat } from "./rate-vat.js";

// ---------------------------------------------------------------------------
// Add or change a rate, in the forest panel beside the list. What saving
// does is said above Save before it is pressed; nothing is sent until it is.
// A form opened from a suggestion says so, and is the person's to change.
// What is typed stays when the form is put away (desk-words.ts), over the
// rate as it then stands: a colleague's change shows in every field left
// alone, and beside the person's own words in one they both changed.
// ---------------------------------------------------------------------------

const TYPES: readonly { readonly value: RateDraft["type"]; readonly label: string }[] = [
  { value: "flat_rate", label: "For the booking" },
  { value: "per_hour", label: "By the hour" },
  { value: "per_head", label: "By the head" },
];

/** The parts of a rate that each part of the form holds. */
const FIELDS_OF: Readonly<Record<DraftField | "room" | "type" | "offered" | "vat", readonly (keyof RateDraft)[]>> = {
  name: ["name"], amount: ["amount"], time: ["from", "until"], dates: ["validFrom", "validTo"], minimum: ["minGuests", "minHours"],
  room: ["spaceId"], type: ["type"], offered: ["isActive"], vat: ["vatTreatment"],
};

export interface RateFormProps {
  readonly venueId: string;
  readonly form: RateOpened;
  /** The rate being changed, as it is now; null for a new one. */
  readonly rule: DeskRule | null;
  readonly rooms: readonly { readonly id: string; readonly name: string }[];
  readonly currency: string;
  /** The venue's other live rates, to say which of them a dated rate replaces,
   *  and which take its place. */
  readonly others: readonly DeskRule[];
  /** How the list stands with VAT; null where a rate's is not asked. */
  readonly vat: ListVat | null;
  readonly saving: boolean;
  /** Another change is being saved, and this one waits for it. */
  readonly waiting: boolean;
  readonly error: string | null;
  readonly headingRef: RefObject<HTMLHeadingElement>;
  readonly onCancel: () => void;
  /** The rate it stands on, for a change; null for a new one. */
  readonly onSave: (draft: RateDraft, body: CreatePricingRuleInput, standing: RateDraft | null) => void;
}

export function RateForm(props: RateFormProps): ReactElement {
  const { venueId, form, rule, rooms, currency, others, waiting, error, headingRef } = props;
  const { mode } = form;
  // A rate whose VAT could not be read is not asked for it, and keeps it.
  const vat = rule !== null && rule.vatTreatment === undefined ? null : props.vat;
  const [kept, keep] = useDeskWords("rate", rateRecord(venueId, form));
  const [presses] = useDeskWords("presses", venueId);
  const own = (presses ?? []).filter(({ ruleId }) => ruleId === form.ruleId).map(({ sent }) => sent);
  // Sent from here, or from a desk the person has left and come back to.
  const saving = props.saving || kept?.sending === true;
  const { standing, opened: openedWith } = rateStanding(form, rule);
  // The rate as it is now, not as typed.
  const tiered = standing.type === "tiered";
  const original = mode === "edit" ? standing : null;
  // All that was typed is kept; what the rate no longer takes is neither
  // shown, nor said above Save, nor sent, and is here again if it does.
  const typed = kept === null ? openedWith : kept.changes;
  const shown = (all: Changes<RateDraft>): Changes<RateDraft> => shownChanges(standing, all, vat !== null);
  const changes = shown(typed);
  const draft = withChanges(standing, changes);
  const dirty = kept !== null;
  const both = original === null ? [] : changedByBoth(standing, changes);
  const unfinished = kept?.unfinished ?? [];
  // A colleague has taken it off the list: nothing can be saved on it there.
  const retired = rule !== null && rule.deletedAt !== null;
  const ids = { title: useId(), problem: useId(), time: useId(), dates: useId(), consequence: useId(), elsewhere: useId(), bands: useId(), charged: useId(), vat: useId() };

  const reading = readDraft(draft, vat !== null);
  const problem: { readonly field: DraftField; readonly text: string } | null = unfinished.length > 0
    ? { field: "dates", text: "Finish the date, or clear it." }
    : reading.ok ? null : { field: reading.field, text: reading.problem };
  const price = useFigureFault(draft.amount, amountMinor, rateAmountRefusal);
  // Said beside the price itself; the foot of the form only points to it.
  const saidAbove = problem?.field === "amount" && price.fault !== null;
  const unchanged = original !== null && unsavedChanges(standing, changes).length === 0;
  const consequence = reading.ok && problem === null && !unchanged
    ? consequenceWords({ mode, original, body: reading.body, currency, others, tiers: rule?.tiers, vat })
    : [];

  const words = (next: Changes<RateDraft>, begun: readonly UnfinishedDate[]): RateWords =>
    ({ venueId, form, ruleName: rule?.name ?? form.original?.name ?? null, changes: next, unfinished: begun, sending: false });
  const hold = (next: Changes<RateDraft>, begun: readonly UnfinishedDate[]): void => {
    // A date field says so as it closes for a save: what is on its way stays as it was sent.
    if (saving) return;
    // Put back to what the form opened with, there is nothing to keep.
    const shows = (all: Changes<RateDraft>): string => JSON.stringify(withChanges(standing, shown(all)));
    const asOpened = begun.length === 0 && shows(next) === shows(openedWith);
    keep(asOpened ? null : words(next, begun));
  };
  const set = <K extends keyof RateDraft>(key: K, value: RateDraft[K]): void => {
    hold(changeRecord(standing, typed, { [key]: value }), unfinished);
  };
  const readDate = (key: UnfinishedDate, input: HTMLInputElement): void => {
    const others = unfinished.filter((date) => date !== key);
    hold(changeRecord(standing, typed, { [key]: input.value }), input.validity.badInput ? [...others, key] : others);
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (saving || waiting || retired || problem !== null || unchanged || !reading.ok) return;
    // A suggestion saved as it stands is the person's from this press, like words typed.
    if (kept === null) keep(words(changes, unfinished));
    props.onSave(draft, reading.body, original);
  };

  const elsewhereId = (field: keyof RateDraft): string => `${ids.elsewhere}-${field}`;
  /** What a colleague, or an earlier press of this person's own, has saved in a field they have changed too. */
  const savedElsewhere = (field: keyof RateDraft, part = ""): ReactElement | null => !both.some((change) => change.field === field) ? null : (
    <p className="pdk-quiet pdk-field--wide" id={elsewhereId(field)}>{part}{besideWords(field, rateFieldWords(field, standing, rooms, vat), rule, own)}</p>
  );

  const describedBy = (field: DraftField | "room" | "type" | "offered" | "vat", ...more: string[]): string | undefined => {
    const said = both.filter((change) => FIELDS_OF[field].includes(change.field)).map((change) => elsewhereId(change.field));
    const list = [problem?.field === field && !saidAbove ? ids.problem : "", ...said, ...more].filter((id) => id !== "");
    return list.length === 0 ? undefined : list.join(" ");
  };
  // What a refusal has just said below is not said twice.
  const chargedSince = chargedSinceWords((kept?.form ?? form).original, standing, typed).filter((line) => error?.includes(line) !== true);
  const least = draft.type === "per_head" ? "minGuests" : draft.type === "per_hour" ? "minHours" : null;
  const types = tiered ? [...TYPES, { value: "tiered" as const, label: "Tiered by guest numbers" }] : TYPES;
  const priceLabel = draft.type === "per_head" ? "Price a head, £" : draft.type === "per_hour" ? "Price an hour, £" : "Price, £";

  return (
    <form className="pdk-form" aria-labelledby={ids.title} onSubmit={submit} noValidate>
      <p className="enq-eyebrow">{form.fromAdvice ?? (mode === "create" ? "New rate" : "Change a rate")}</p>
      <h2 id={ids.title} ref={headingRef} tabIndex={-1} className="enq-panel__name">
        {mode === "create" ? "Add a rate" : rule?.name ?? form.original?.name ?? "Change this rate"}
      </h2>

      <div className="pdk-fields">
        <label className="pdk-field pdk-field--wide">
          <span>Name, as the price list shows it</span>
          <input type="text" value={draft.name} maxLength={200} autoComplete="off" disabled={saving}
            aria-invalid={problem?.field === "name"} aria-describedby={describedBy("name")}
            onChange={(event) => { set("name", event.target.value); }} />
        </label>
        {savedElsewhere("name")}

        <label className="pdk-field">
          <span>Room</span>
          <select value={draft.spaceId} disabled={saving} aria-describedby={describedBy("room")} onChange={(event) => { set("spaceId", event.target.value); }}>
            {rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
            <option value="">Every room</option>
          </select>
        </label>
        {savedElsewhere("spaceId")}

        <label className="pdk-field">
          <span>Charged</span>
          <select value={draft.type} disabled={saving || tiered} aria-describedby={describedBy("type", tiered ? ids.bands : "", chargedSince.length > 0 ? ids.charged : "")}
            onChange={(event) => { set("type", event.target.value as RateDraft["type"]); }}>
            {types.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
          </select>
        </label>
        {savedElsewhere("type")}
        {chargedSince.length > 0 && <p className="pdk-quiet pdk-field--wide" id={ids.charged}>{chargedSince.join(" ")}</p>}

        {tiered ? (
          <p className="pdk-quiet pdk-field--wide" id={ids.bands}>
            {rule !== null && rule.tiers !== undefined && (rule.tiers ?? []).length === 0 ? "This rate is set to charge by guest bands." : "This rate charges by its guest bands."} {guestBandsWords(rule ?? { tiers: undefined, currency })} The bands, and how it is charged, cannot be changed here. To charge something else, add a new rate and retire this one.
          </p>
        ) : (
          <label className="pdk-field">
            <span>{priceLabel}</span>
            <input type="text" inputMode="decimal" value={draft.amount} autoComplete="off" disabled={saving}
              aria-invalid={problem?.field === "amount" || price.fault !== null}
              aria-describedby={describedBy("amount", price.fault === null ? "" : price.faultId)}
              onBlur={price.leave} onChange={(event) => { set("amount", event.target.value); }} />
          </label>
        )}
        {price.fault !== null && <p className="pdk-problem pdk-field--wide" id={price.faultId} role="alert">{price.fault}</p>}
        {savedElsewhere("amount")}

        {vat !== null && (
          <>
            <label className="pdk-field">
              <span>VAT</span>
              <select value={draft.vatTreatment} disabled={saving} aria-describedby={describedBy("vat", ids.vat)}
                onChange={(event) => { set("vatTreatment", event.target.value as RateDraft["vatTreatment"]); }}>
                <option value="">{choiceWords("", vat).replace("as", "As")}</option>
                {VAT_TREATMENTS.map((treatment) => <option key={treatment} value={treatment}>{treatmentName(treatment, vat.day)}</option>)}
              </select>
            </label>
            <p className="pdk-hint" id={ids.vat}>{choiceHint(draft.vatTreatment, vat)}</p>
            {savedElsewhere("vatTreatment")}
          </>
        )}

        {least !== null && (
          <label className="pdk-field">
            <span>{least === "minGuests" ? "At least, guests" : "At least, hours"}</span>
            <input type="text" inputMode="numeric" value={draft[least]} autoComplete="off" disabled={saving}
              aria-invalid={problem?.field === "minimum"} aria-describedby={describedBy("minimum")}
              onChange={(event) => { set(least, event.target.value); }} />
          </label>
        )}
        {least !== null && savedElsewhere(least)}

        <fieldset className="pdk-pair pdk-field--wide" aria-describedby={describedBy("time", ids.time)}>
          <legend>Time of day</legend>
          <label className="pdk-field">
            <span>From</span>
            <input type="text" inputMode="numeric" placeholder="19:00" value={draft.from} autoComplete="off" disabled={saving}
              aria-invalid={problem?.field === "time"} onChange={(event) => { set("from", event.target.value); }} />
          </label>
          <label className="pdk-field">
            <span>Until</span>
            <input type="text" inputMode="numeric" placeholder="00:30" value={draft.until} autoComplete="off" disabled={saving}
              aria-invalid={problem?.field === "time"} onChange={(event) => { set("until", event.target.value); }} />
          </label>
          {savedElsewhere("from", "From: ")}
          {savedElsewhere("until", "Until: ")}
          <p className="pdk-hint" id={ids.time}>{WINDOW_COPY.hint}</p>
        </fieldset>

        <fieldset className="pdk-pair pdk-field--wide" aria-describedby={describedBy("dates", ids.dates)}>
          <legend>Dates</legend>
          <label className="pdk-field">
            <span>First date</span>
            <input type="date" value={draft.validFrom} disabled={saving} aria-invalid={problem?.field === "dates"}
              onChange={(event) => { readDate("validFrom", event.currentTarget); }}
              onBlur={(event) => { readDate("validFrom", event.currentTarget); }} />
          </label>
          <label className="pdk-field">
            <span>Last date</span>
            <input type="date" value={draft.validTo} disabled={saving} aria-invalid={problem?.field === "dates"}
              onChange={(event) => { readDate("validTo", event.currentTarget); }}
              onBlur={(event) => { readDate("validTo", event.currentTarget); }} />
          </label>
          {savedElsewhere("validFrom", "First date: ")}
          {savedElsewhere("validTo", "Last date: ")}
          <p className="pdk-hint" id={ids.dates}>Leave both empty for every date. A rate for particular dates takes the place of the everyday rate for the same room, time and charge on those dates.</p>
        </fieldset>

        <label className="pdk-check pdk-field--wide">
          <input type="checkbox" checked={draft.isActive} disabled={saving} aria-describedby={describedBy("offered")} onChange={(event) => { set("isActive", event.target.checked); }} />
          <span>Offer this rate in quotes and estimates</span>
        </label>
        {savedElsewhere("isActive")}
      </div>

      {problem !== null && <p className="pdk-problem" id={ids.problem}>{saidAbove ? "Put the price right, above, to save this." : problem.text}</p>}
      {unchanged && problem === null && !retired && <p className="pdk-problem">Nothing has changed yet.</p>}
      {retired && <p className="pdk-problem">This rate has been retired since you opened it. Bring it back from Retired before you change it.</p>}

      {consequence.length > 0 && (
        <div className="enq-confirm pdk-consequence" id={ids.consequence}>
          <p className="enq-confirm__question">When you save</p>
          {consequence.map((line) => <p key={line} className="enq-confirm__consequence">{line}</p>)}
        </div>
      )}

      {error !== null && <p className="enq-confirm__error" role="alert">{error}</p>}
      {waiting && <p className="pdk-problem">Waiting for the other change to save.</p>}

      <div className="enq-actions pdk-form__actions">
        <button type="submit" className="enq-cta" aria-busy={saving} aria-describedby={consequence.length > 0 ? ids.consequence : undefined}
          disabled={saving || waiting || retired || problem !== null || unchanged}>
          {saving && <ActivityIndicator size={18} />}
          {saving ? "Saving…" : mode === "create" ? "Save rate" : "Save change"}
        </button>
        <button type="button" className="enq-quiet" disabled={saving} onClick={() => { keep(null); props.onCancel(); }}>{dirty ? "Discard changes" : "Cancel"}</button>
      </div>
    </form>
  );
}
