import { useCallback, useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactElement } from "react";
import { CircleDollarSign } from "lucide-react";
import { LensPanel, LensPanelSection, LensPanelMetric } from "./LensPanel.js";
import { usePlacementStore } from "../../../stores/placement-store.js";
import { useCockpitStore } from "../../../stores/cockpit-store.js";
import { useCostStore } from "../../../stores/cost-store.js";
import { useLightingRigStore } from "../../../stores/lighting-rig-store.js";
import { usePlannerTruth, type PlannerTruth } from "../../../hooks/use-planner-truth.js";
import {
  costQuantitiesFromLayout,
  buildCostScenario,
  coversSourceLabel,
  type CostQuantities,
} from "../../../lib/cockpit-cost-model.js";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { isFigureInProgress, rateFieldMinor } from "../../../lib/rate-field-text.js";

// ---------------------------------------------------------------------------
// CostsLensPanel — what this plan costs, said honestly to each viewer.
//
// Clients and visitors never see an example price: the planner's built-in
// rates (£750 room hire, £45 a cover…) are not Trades Hall's, and a "Total
// estimate" built on them once read £5,044 against a published £2,800. They
// see "Ask us for a quote", with the plan's own numbers carried in the drafted
// question. A published rate could stand here only with its year, its source,
// VAT and every compulsory charge; the venue's published wedding rates do not
// yet record VAT or compulsory charges, so none is shown (redteam fix-first 3).
//
// Venue staff keep the editable scenario, every rate marked as an example and
// not the venue's price. Staff is the planner's existing gate (usePlannerTruth
// → canReadInternalEventData). Exact integer-pence arithmetic throughout.
// ---------------------------------------------------------------------------

/** Integer minor units as the field shows them: "750", "42.50". */
function minorAsPoundsText(minor: number): string {
  return (minor / 100).toFixed(2).replace(/\.00$/u, "");
}

/** How long after a composition ends an Enter is taken as the one that confirmed it, in milliseconds. */
const CONFIRMING_ENTER_MS = 100;

/** The margin field's label: the share of the price that is not cost. */
const MARGIN_LABEL = "Margin (%)";

/** What the line under the margin field says when the margin leaves no total:
 *  a price is cost ÷ (1 − margin), so at 100% no price leaves that margin. */
const NO_TOTAL_WORDS = "A margin of 100% leaves none of the price to cover the cost, so there is no total. Enter a margin below 100.";

/** What the line under a rate field says while its text stands for no
 *  amount: the rate the totals use, and the form the field reads. */
function unreadRateWords(minor: number): string {
  return `Not read as pounds: the totals use ${formatMinorAsCurrency(minor)}. Type the amount, like 42.50 or 42.50/hr.`;
}

/**
 * An editable pounds rate field bound to integer minor units in the store.
 * While it is being edited it shows exactly what the person typed and never
 * refuses a key, because a refused key puts the old figure back for the next
 * keys to land on. The rate only ever changes to an amount the whole text
 * stands for: each change that stands for one sets the store to it. One that
 * stands for none marks the field invalid and puts the rate back to what it
 * was when the edit began, unless the rate has been changed elsewhere since
 * the edit last set it, which is then left alone. The typed text is shown
 * while it stands for no amount or for exactly the stored amount; otherwise,
 * and once the field is left with text it reads, it shows the stored amount.
 *
 * Text that stands for no amount is shown as such: the field is marked
 * invalid (an amber border) and a line under it, which the field names as its
 * description, says which rate the totals use. The line is not a live region,
 * so it is not read out on every key. While the field has focus, text still on
 * its way to a figure (isFigureInProgress: "2,8", "£", "45p") is not marked,
 * so typing a good figure never flashes the mark; it still counts no amount,
 * so the totals keep the rate the edit began with, as for any unread text.
 * Enter says the text is done: unread text is then judged whole and marked,
 * until the next change, and the field keeps focus so it can be fixed; with
 * nothing to fix, Enter leaves the field, as the planner's other fields do.
 * Leaving the field judges it the same way: text the field does not read
 * stays in it, marked, with the line naming the rate the
 * totals use, until it is changed; it is the field's own state and is not
 * saved, so the lens opened again shows the stored rate. When text becomes
 * judged and unread (on leaving, on Enter, or by a change without focus) it
 * is said once in the panel's polite live region, as the field's label and
 * the line. The same judged text met again (a second Enter, leaving after
 * Enter, coming back and leaving it untouched) is not said again; text
 * changed and judged again is. Typing clears the region, and nothing is said
 * while text is typed.
 */
function RateField({
  label, minor, onMinor, testId, onAnnounce,
}: {
  readonly label: string;
  readonly minor: number;
  readonly onMinor: (minor: number) => void;
  readonly testId: string;
  /** Says words in the panel's live region when text is judged and not read,
   *  or clears it (null) while the person types. */
  readonly onAnnounce: (words: string | null) => void;
}): ReactElement {
  /** What the live region says when this field judges text it does not read:
   *  its own label, then the line under it. */
  const judgedUnread = (rate: number): void => { onAnnounce(`${label}. ${unreadRateWords(rate)}`); };
  const [typed, setTyped] = useState<string | null>(null);
  /** Whether the text is judged whole: set by Enter (not one that ends an input
   *  method's composition), by leaving the field with text it does not read, and
   *  by a change that reaches the field without focus; cleared by a change made
   *  with focus, and by leaving the field with text it reads. */
  const [judged, setJudged] = useState(false);
  /** Whether the field has focus: only then is text on its way left unmarked. */
  const focused = useRef(false);
  /** The time stamp of the last composition end not yet answered by an Enter.
   *  An Enter during a composition carries the event's own composing mark, but
   *  Safari ends the composition first and sends the Enter that confirmed it
   *  afterwards, no longer composing. So the first Enter after a composition
   *  ends uses this record up: it is held when its time stamp is no more than
   *  CONFIRMING_ENTER_MS after the end, or before it (a browser may stamp the
   *  key with the moment it was pressed), and acts when it comes later. A second
   *  composition's end replaces the first's; a composition that never ends
   *  holds nothing. */
  const compositionEndedAt = useRef<number | null>(null);
  const unreadId = useId();
  /** The rate when this edit began, and the last rate the edit set. */
  const edit = useRef<{ readonly began: number; lastSet: number | null } | null>(null);
  const onChange = (event: ChangeEvent<HTMLInputElement>): void => {
    setTyped(event.target.value);
    // A change that arrives without focus (a drop, an assistive set-value) has
    // no person typing it to wait for, so it is judged at once.
    setJudged(!focused.current);
    const current = edit.current ?? { began: minor, lastSet: null };
    edit.current = current;
    const next = rateFieldMinor(event.target.value);
    let rate = next ?? minor;
    if (next !== null) {
      onMinor(next);
      current.lastSet = next;
    } else if (current.lastSet === null || current.lastSet === minor) {
      onMinor(current.began);
      current.lastSet = current.began;
      rate = current.began;
    }
    if (next === null && !focused.current) judgedUnread(rate);
    else onAnnounce(null);
    // A change without focus is a whole edit of its own: the next one begins
    // from the rate as it now stands.
    if (!focused.current) edit.current = null;
  };
  const leave = (): void => {
    focused.current = false;
    edit.current = null;
    // Text the field does not read stays as typed, judged whole and so marked,
    // until it is changed: leaving must not drop it without a word. The rate is
    // untouched. Text it reads gives way to the stored amount, as always. Text
    // already judged since its last change is not announced again.
    if (typed !== null && rateFieldMinor(typed) === null) {
      if (!judged) judgedUnread(minor);
      setJudged(true);
      return;
    }
    setTyped(null);
    setJudged(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // An Enter that an input method is composing with only ends the composition.
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    // So does the first Enter just after a composition ended (Safari's order).
    const endedAt = compositionEndedAt.current;
    compositionEndedAt.current = null;
    if (endedAt !== null && event.nativeEvent.timeStamp - endedAt <= CONFIRMING_ENTER_MS) return;
    // Text it cannot read stays, judged and marked, so the person can fix it;
    // with nothing to fix, Enter leaves the field, as the planner's other fields do.
    if (typed !== null && rateFieldMinor(typed) === null) {
      if (!judged) judgedUnread(minor);
      setJudged(true);
      return;
    }
    event.currentTarget.blur();
  };
  const typedMinor = typed === null ? null : rateFieldMinor(typed);
  const showTyped = typed !== null && (typedMinor === null || typedMinor === minor);
  const unread = showTyped && typedMinor === null && (judged || !isFigureInProgress(typed));
  return (
    <>
      <label className="lens-panel__field lens-panel__field--inline">
        <span className="lens-panel__field-label">{label}</span>
        <input
          className="lens-panel__input"
          type="text"
          inputMode="decimal"
          value={showTyped ? typed : minorAsPoundsText(minor)}
          aria-invalid={unread ? true : undefined}
          aria-describedby={unread ? unreadId : undefined}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onCompositionEnd={(event) => { compositionEndedAt.current = event.nativeEvent.timeStamp; }}
          onFocus={() => { focused.current = true; }}
          onBlur={leave}
          data-testid={testId}
          aria-label={label}
        />
      </label>
      {unread && (
        <p className="lens-panel__field-hint" id={unreadId} data-testid={`${testId}-unread`}>{unreadRateWords(minor)}</p>
      )}
    </>
  );
}

/** The plan's own quantities: what a quote is built from. No prices. */
function LayoutQuantities({ quantities }: { readonly quantities: CostQuantities }): ReactElement {
  return (
    <LensPanelSection label="From the layout">
      <LensPanelMetric label="Covers" value={`${String(quantities.covers)} · ${coversSourceLabel(quantities.coversSource)}`} />
      <LensPanelMetric label="Tables" value={String(quantities.tables)} />
      <LensPanelMetric label="Chairs" value={String(quantities.chairs)} />
      <LensPanelMetric label="AV items" value={String(quantities.avItems)} />
      <LensPanelMetric label="Lighting fixtures" value={`${String(quantities.lightingFixtures)} · from the rig`} />
    </LensPanelSection>
  );
}

/** Clients and visitors: the way to a real price, never an example one. */
function QuoteCosts({
  quantities, guestCount, truth,
}: {
  readonly quantities: CostQuantities;
  readonly guestCount: number | null;
  readonly truth: PlannerTruth;
}): ReactElement {
  const ask = truth.ask({ kind: "quote", guests: guestCount, tables: quantities.tables, chairs: quantities.chairs });
  return (
    <LensPanel
      title="Costs"
      icon={<CircleDollarSign size={18} />}
      source="Quote"
      testId="costs-lens-panel"
      footer="Every price comes from the venue's events team."
    >
      <LensPanelSection label="Price">
        <div className="lens-panel__quote" data-testid="costs-quote">
          <p className="lens-panel__paragraph">
            The events team prices each event for its date, room and needs. Your question carries this plan&apos;s numbers.
          </p>
          {ask.href !== null ? (
            <a className="lens-panel__ask" href={ask.href} data-testid="costs-quote-ask">{ask.label}</a>
          ) : (
            <span className="lens-panel__unrecorded-hint" data-testid="costs-quote-next">{ask.fallback}</span>
          )}
        </div>
      </LensPanelSection>
      <LayoutQuantities quantities={quantities} />
    </LensPanel>
  );
}

/** Venue staff: the editable scenario, at example rates marked as such. */
function ExampleCosts({ quantities }: { readonly quantities: CostQuantities }): ReactElement {
  const roomHireMinor = useCostStore((state) => state.roomHireMinor);
  const cateringPerCoverMinor = useCostStore((state) => state.cateringPerCoverMinor);
  const furniturePerTableMinor = useCostStore((state) => state.furniturePerTableMinor);
  const avPerItemMinor = useCostStore((state) => state.avPerItemMinor);
  const lightingPerFixtureMinor = useCostStore((state) => state.lightingPerFixtureMinor);
  const marginPercent = useCostStore((state) => state.marginPercent);
  const setRoomHireMinor = useCostStore((state) => state.setRoomHireMinor);
  const setCateringPerCoverMinor = useCostStore((state) => state.setCateringPerCoverMinor);
  const setFurniturePerTableMinor = useCostStore((state) => state.setFurniturePerTableMinor);
  const setAvPerItemMinor = useCostStore((state) => state.setAvPerItemMinor);
  const setLightingPerFixtureMinor = useCostStore((state) => state.setLightingPerFixtureMinor);
  const setMarginPercent = useCostStore((state) => state.setMarginPercent);

  const rates = {
    roomHireMinor,
    cateringPerCoverMinor,
    furniturePerTableMinor,
    avPerItemMinor,
    lightingPerFixtureMinor,
  };
  const model = buildCostScenario(quantities, { ...rates, marginPercent });
  const noTotal = model.totalMinor === null;
  const noTotalId = useId();

  // One polite announcement when a rate field judges text it does not read, so
  // a person who has just left the field hears it. Each one is a new node in
  // the region, so the same words a second time are still announced.
  const [announcement, setAnnouncement] = useState<{ readonly words: string; readonly n: number } | null>(null);
  const announced = useRef(0);
  const announce = useCallback((words: string | null): void => {
    if (words === null) { setAnnouncement(null); return; }
    announced.current += 1;
    setAnnouncement({ words, n: announced.current });
  }, []);

  // A margin that leaves no total is said once in the same region, as the
  // field's label and the line under it; any other margin clears the region.
  const onMargin = (event: ChangeEvent<HTMLInputElement>): void => {
    const parsed = Number.parseInt(event.target.value, 10);
    setMarginPercent(Number.isFinite(parsed) ? parsed : 0);
    const stored = useCostStore.getState().marginPercent;
    const leavesNoTotal = buildCostScenario(quantities, { ...rates, marginPercent: stored }).totalMinor === null;
    announce(leavesNoTotal ? `${MARGIN_LABEL}. ${NO_TOTAL_WORDS}` : null);
  };

  return (
    <LensPanel
      title="Cost scenario"
      icon={<CircleDollarSign size={18} />}
      source="Example rates"
      testId="costs-lens-panel"
      footer="Example rates for venue staff, not the venue's prices and not a quote. Clients and visitors see “Ask us for a quote” here."
    >
      <LensPanelSection label="Example rates">
        <p className="lens-panel__field-hint" data-testid="cost-example-note">Example rates, not the venue&apos;s prices. Replace them with real figures to plan.</p>
        <RateField label="Room hire (£)" minor={roomHireMinor} onMinor={setRoomHireMinor} testId="cost-room-hire" onAnnounce={announce} />
        <RateField label="Catering (£/cover)" minor={cateringPerCoverMinor} onMinor={setCateringPerCoverMinor} testId="cost-catering" onAnnounce={announce} />
        <RateField label="Furniture (£/table)" minor={furniturePerTableMinor} onMinor={setFurniturePerTableMinor} testId="cost-furniture" onAnnounce={announce} />
        <RateField label="AV (£/item)" minor={avPerItemMinor} onMinor={setAvPerItemMinor} testId="cost-av" onAnnounce={announce} />
        <RateField label="Lighting (£/fixture)" minor={lightingPerFixtureMinor} onMinor={setLightingPerFixtureMinor} testId="cost-lighting" onAnnounce={announce} />
        <label className="lens-panel__field lens-panel__field--inline">
          <span className="lens-panel__field-label">{MARGIN_LABEL}</span>
          <input
            className="lens-panel__input"
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            value={String(marginPercent)}
            onChange={onMargin}
            aria-invalid={noTotal ? true : undefined}
            aria-describedby={noTotal ? noTotalId : undefined}
            data-testid="cost-margin"
            aria-label="Margin percent"
          />
        </label>
        {noTotal && (
          <p className="lens-panel__field-hint" id={noTotalId} data-testid="cost-margin-no-total">{NO_TOTAL_WORDS}</p>
        )}
        <p className="vv-sr-only" role="status" aria-live="polite" data-testid="cost-rate-announcement">
          {announcement !== null && <span key={announcement.n}>{announcement.words}</span>}
        </p>
      </LensPanelSection>

      <LensPanelSection label="At these rates">
        {model.lineItems.map((line) => (
          <div key={line.key} className="lens-panel__cost-line">
            <span className="lens-panel__cost-line-label">
              {line.label}
              <small>{line.detail}</small>
            </span>
            <span className="lens-panel__cost-line-amount">{formatMinorAsCurrency(line.amountMinor)}</span>
          </div>
        ))}
        <LensPanelMetric label="Subtotal" value={formatMinorAsCurrency(model.subtotalMinor)} />
        {model.marginMinor !== null && model.marginMinor > 0 && (
          <LensPanelMetric label={`Margin (${String(marginPercent)}%)`} value={formatMinorAsCurrency(model.marginMinor)} />
        )}
        <div className="lens-panel__cost-line lens-panel__cost-line--total" data-testid="cost-total">
          <span className="lens-panel__cost-line-label">
            Total at example rates
            <small>
              {model.totalMinor === null
                ? `At a ${String(marginPercent)}% margin`
                : model.perCoverMinor !== null
                  ? `${formatMinorAsCurrency(model.perCoverMinor)} per cover`
                  : "Set guest count for price per cover"}
            </small>
          </span>
          <span className="lens-panel__cost-line-amount">
            {model.totalMinor === null ? "No total" : formatMinorAsCurrency(model.totalMinor)}
          </span>
        </div>
      </LensPanelSection>

      <LayoutQuantities quantities={quantities} />
    </LensPanel>
  );
}

export function CostsLensPanel(): ReactElement {
  const placedItems = usePlacementStore((state) => state.placedItems);
  const plannedGuestCount = useCockpitStore((state) => state.plannedGuestCount);
  const rigCounts = useLightingRigStore((state) => state.counts);
  const truth = usePlannerTruth();
  const lightingFixtures = useMemo(
    () => Object.values(rigCounts).reduce((sum, n) => sum + n, 0),
    [rigCounts],
  );
  const quantities = costQuantitiesFromLayout(placedItems, plannedGuestCount, lightingFixtures);

  return truth.staff
    ? <ExampleCosts quantities={quantities} />
    : <QuoteCosts quantities={quantities} guestCount={plannedGuestCount} truth={truth} />;
}
