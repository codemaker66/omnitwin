import { useId, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactElement } from "react";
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
import { parsePoundsToMinor, formatMinorAsCurrency } from "../../../lib/money-input.js";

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

/**
 * One figure at the start of a rate's text, after one optional "£" and
 * spaces, then whatever follows it. The figure is whole pounds, plain or in
 * full thousands form whose first group does not start with 0 ("2,800"),
 * with a point and up to two decimals or a trailing point while the pence
 * are still to come ("42."), or a point and one or two decimals alone (".5").
 */
const LEADING_FIGURE = /^(?:£\s*)?((?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d{0,2})?|\.\d{1,2})(.*)$/su;

/** A tail may begin, after any spaces, with "/", "+" or "pp" as a whole word in either case. */
const TAIL_START = /^\s*(?:\/|\+|pp(?![\p{L}\p{N}_]))/iu;

/** What may follow the figure: nothing, or text with no number of any kind
 *  that begins, after any spaces, with "/", "+" or "pp" ("45/hr", "45 + VAT",
 *  "45 pp"). Plain words are not read ("2800 p.a.", "120 guests"). */
function isTailAfterAFigure(tail: string): boolean {
  return tail === "" || (TAIL_START.test(tail) && !/\p{N}/u.test(tail));
}

/**
 * The pence a rate field's text stands for, or null when it stands for none.
 * Empty text is 0. Otherwise the text must be one figure at its start (see
 * LEADING_FIGURE) followed only by a tail isTailAfterAFigure takes; anything
 * else stands for no amount, so a time ("12:30", "7.30 pm"), a date
 * ("12/6/27", "12 June"), a range ("40-50"), pence ("50p", "50 pence"), a
 * sign ("-42"), brackets, another currency ("€45", "45 euros"), an exponent
 * ("1e3"), a stray key ("2800#"), a second figure ("42 50") or any word after
 * a space is not read as some number of pounds. The figure is the pounds
 * parser's to read, so its limits (seven digits of pounds) hold here too.
 */
function rateFieldMinor(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return 0;
  const match = LEADING_FIGURE.exec(trimmed);
  const figure = match?.[1];
  if (figure === undefined || !isTailAfterAFigure(match?.[2] ?? "")) return null;
  const plain = figure.replace(/,/gu, "");
  const pounds = plain.startsWith(".") ? `0${plain}` : plain.endsWith(".") ? plain.slice(0, -1) : plain;
  return parsePoundsToMinor(pounds);
}

/**
 * What a rate's text may still be on its way to: one more digit, two or
 * three for a thousands group, or the second "p" of "pp". With these, every
 * proper beginning of a text the field reads is itself read or completed by
 * one of them ("£" and "." by a digit, "2," by "000", "2,8" by "00", "45p" by
 * "p"); without any one of them that stops being so.
 */
const FIGURE_ENDINGS = ["0", "00", "000", "p"] as const;

/**
 * Whether text that stands for no amount is still on its way to a figure:
 * one of FIGURE_ENDINGS added would make it read ("2,8" on the way to
 * "2,800"). The field already reads "42." as a figure in progress; this
 * extends that to text that cannot be read yet. It is judged by the reader
 * itself, so there is no second grammar to drift from it.
 */
function isFigureInProgress(text: string): boolean {
  return rateFieldMinor(text) === null && FIGURE_ENDINGS.some((ending) => rateFieldMinor(`${text}${ending}`) !== null);
}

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
 * Enter says the text is done: it is then judged whole and marked if unread,
 * until the next change. Leaving the field judges it the same way: text the
 * field does not read stays in it, marked, with the line naming the rate the
 * totals use, until it is changed; it is the field's own state and is not
 * saved, so the lens opened again shows the stored rate.
 */
function RateField({
  label, minor, onMinor, testId,
}: {
  readonly label: string;
  readonly minor: number;
  readonly onMinor: (minor: number) => void;
  readonly testId: string;
}): ReactElement {
  const [typed, setTyped] = useState<string | null>(null);
  /** Whether the text is judged whole: set by Enter (not one that ends an input
   *  method's composition) and by leaving the field with text it does not read;
   *  cleared by the next change. */
  const [judged, setJudged] = useState(false);
  const unreadId = useId();
  /** The rate when this edit began, and the last rate the edit set. */
  const edit = useRef<{ readonly began: number; lastSet: number | null } | null>(null);
  const onChange = (event: ChangeEvent<HTMLInputElement>): void => {
    setTyped(event.target.value);
    setJudged(false);
    const current = edit.current ?? { began: minor, lastSet: null };
    edit.current = current;
    const next = rateFieldMinor(event.target.value);
    if (next !== null) {
      onMinor(next);
      current.lastSet = next;
    } else if (current.lastSet === null || current.lastSet === minor) {
      onMinor(current.began);
      current.lastSet = current.began;
    }
  };
  const leave = (): void => {
    edit.current = null;
    // Text the field does not read stays as typed, judged whole and so marked,
    // until it is changed: leaving must not drop it without a word. The rate is
    // untouched. Text it reads gives way to the stored amount, as always.
    if (typed !== null && rateFieldMinor(typed) === null) {
      setJudged(true);
      return;
    }
    setTyped(null);
    setJudged(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // An Enter that an input method is composing with only ends the composition.
    if (event.key === "Enter" && !event.nativeEvent.isComposing) setJudged(true);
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

  const model = buildCostScenario(quantities, {
    roomHireMinor,
    cateringPerCoverMinor,
    furniturePerTableMinor,
    avPerItemMinor,
    lightingPerFixtureMinor,
    marginPercent,
  });

  const onMargin = (event: ChangeEvent<HTMLInputElement>): void => {
    const parsed = Number.parseInt(event.target.value, 10);
    setMarginPercent(Number.isFinite(parsed) ? parsed : 0);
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
        <RateField label="Room hire (£)" minor={roomHireMinor} onMinor={setRoomHireMinor} testId="cost-room-hire" />
        <RateField label="Catering (£/cover)" minor={cateringPerCoverMinor} onMinor={setCateringPerCoverMinor} testId="cost-catering" />
        <RateField label="Furniture (£/table)" minor={furniturePerTableMinor} onMinor={setFurniturePerTableMinor} testId="cost-furniture" />
        <RateField label="AV (£/item)" minor={avPerItemMinor} onMinor={setAvPerItemMinor} testId="cost-av" />
        <RateField label="Lighting (£/fixture)" minor={lightingPerFixtureMinor} onMinor={setLightingPerFixtureMinor} testId="cost-lighting" />
        <label className="lens-panel__field lens-panel__field--inline">
          <span className="lens-panel__field-label">Margin (%)</span>
          <input
            className="lens-panel__input"
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            value={String(marginPercent)}
            onChange={onMargin}
            data-testid="cost-margin"
            aria-label="Margin percent"
          />
        </label>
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
        {model.marginMinor > 0 && (
          <LensPanelMetric label={`Margin (${String(marginPercent)}%)`} value={formatMinorAsCurrency(model.marginMinor)} />
        )}
        <div className="lens-panel__cost-line lens-panel__cost-line--total" data-testid="cost-total">
          <span className="lens-panel__cost-line-label">
            Total at example rates
            <small>
              {model.perCoverMinor !== null
                ? `${formatMinorAsCurrency(model.perCoverMinor)} per cover`
                : "Set guest count for price per cover"}
            </small>
          </span>
          <span className="lens-panel__cost-line-amount">{formatMinorAsCurrency(model.totalMinor)}</span>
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
