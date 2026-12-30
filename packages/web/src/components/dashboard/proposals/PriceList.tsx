import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type { VatTreatment, VenueVat } from "@omnitwin/types";
import { listPricingRules, type PriceListRates } from "../../../api/pricing.js";
import type { Space } from "../../../api/spaces.js";
import { ActivityStatus } from "../../shared/Activity.js";
import { vatDay } from "../billing-details/billing-details-form.js";
import { composerVatWords, listVatOf, priceVatMark, saysOtherwise, vatMark, wholeBookingWords, wholeQuoteAtWords } from "../pricing/rate-vat.js";
import { addedWords, priceListView, type PriceListEvent, type PriceListGroup, type PriceListOffer } from "./price-list-format.js";
import { occasionKeyOf } from "./template-format.js";

// ---------------------------------------------------------------------------
// Add from price list (roadmap X1), beside Add a line. Each opening reads the
// venue's price list afresh, so a price changed meanwhile is the one added; a
// price picked is added as a line and said, and the list stays open for
// another. A price an hour, or a head with no guest count, hands focus to the
// new line's quantity. Done, or Escape from the list or its button, closes
// the list alone and gives focus back to the button that opened it. What was
// read is the composer's, which says by it how many its lines are for.
// ---------------------------------------------------------------------------

type ListRead = { readonly venueId: string } & (
  /** With the entries as they were last read, while they are read again. */
  | { readonly status: "idle" | "loading" | "error"; readonly rules: PriceListRates | null }
  | { readonly status: "ready"; readonly rules: PriceListRates });

export interface PriceListRead {
  readonly read: ListRead;
  readonly load: () => void;
}

/** The venue's price list, read when it is asked for. `vat` is how the venue
 *  stands with VAT as the composer has it, undefined while nobody knows. Once
 *  that has turned, a list from before says another thing than the total: it is
 *  read again, once, under what it shows. */
export function usePriceList(venueId: string, vat?: VenueVat | null): PriceListRead {
  const [read, setRead] = useState<ListRead>({ status: "idle", venueId, rules: null });
  // Each read is numbered, so an answer overtaken by another, or arriving
  // after the composer has gone, is dropped.
  const readNumber = useRef(0);
  useEffect(() => () => { readNumber.current += 1; }, []);
  // A list read for another venue is not this one's.
  const current: ListRead = read.venueId === venueId ? read : { status: "idle", venueId, rules: null };
  const { rules: known } = current;
  /** How the venue stood when the list was last asked for. */
  const askedBy = useRef<VenueVat | null | undefined>(undefined);
  const ask = useCallback((underIt: boolean) => {
    readNumber.current += 1;
    const mine = readNumber.current;
    askedBy.current = vat;
    if (!underIt) setRead({ status: "loading", venueId, rules: known });
    listPricingRules(venueId)
      .then((rules) => { if (readNumber.current === mine) setRead({ status: "ready", venueId, rules }); })
      .catch(() => { if (readNumber.current === mine) setRead({ status: "error", venueId, rules: known }); });
  }, [venueId, known, vat]);
  const load = useCallback(() => { ask(false); }, [ask]);
  useEffect(() => {
    if (vat === undefined || vat === askedBy.current || current.status !== "ready" || !saysOtherwise(current.rules.vat, vat)) return;
    ask(true);
  }, [vat, current, ask]);
  return { read: current, load };
}

interface PriceListProps {
  readonly list: PriceListRead;
  readonly event: PriceListEvent;
  /** Whether the quote has everything at one rate, as its tick stands; left out, or null, where it has none. */
  readonly whole?: boolean | null;
  readonly rooms: readonly Space[];
  readonly disabled: boolean;
  /** Adds the offer's line and gives back its number. */
  readonly onAdd: (offer: PriceListOffer) => number;
}

export function PriceList({ list: { read: current, load }, event, whole = null, rooms, disabled, onAdd }: PriceListProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [otherRooms, setOtherRooms] = useState(false);
  const [said, setSaid] = useState("");
  const panelId = useId();
  const titleId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const toggle = (): void => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setSaid("");
    load();
  };
  const close = (): void => {
    setOpen(false);
    toggleRef.current?.focus();
  };
  const onKeyDown = (keyboard: KeyboardEvent<HTMLElement>): void => {
    if (keyboard.key !== "Escape") return;
    // Only the list closes; the proposal stays open.
    keyboard.preventDefault();
    keyboard.stopPropagation();
    close();
  };
  const pick = (offer: PriceListOffer): void => {
    setSaid(addedWords(offer, onAdd(offer)));
  };

  return (
    <>
      <button type="button" className="enq-quiet" ref={toggleRef} data-testid="price-list-toggle" aria-expanded={open}
        aria-controls={open ? panelId : undefined} disabled={disabled} onClick={toggle} onKeyDown={open ? onKeyDown : undefined}>
        Add from price list
      </button>
      {open && (
        <div className="pr-prices" id={panelId} role="region" aria-labelledby={titleId} data-testid="price-list" onKeyDown={onKeyDown}>
          <p className="pr-prices__title" id={titleId}>Price list</p>
          {current.status === "loading" && <ActivityStatus>Reading the price list…</ActivityStatus>}
          {current.status === "error" && (
            <>
              <p className="enq-confirm__error" role="alert" data-testid="price-list-error">The price list could not be read.</p>
              <div className="enq-actions">
                <button type="button" className="enq-quiet" data-testid="price-list-retry" onClick={load}>Try again</button>
              </div>
            </>
          )}
          {current.status === "ready" && (
            <Offers rules={current.rules} rooms={rooms} event={event} whole={whole} disabled={disabled}
              otherRooms={otherRooms} onOtherRooms={() => { setOtherRooms((shown) => !shown); }} onPick={pick} />
          )}
          <p className="enq-next__hint" role="status" data-testid="price-list-said">{said}</p>
          <div className="enq-actions">
            <button type="button" className="enq-quiet" data-testid="price-list-done" onClick={close}>Done</button>
          </div>
        </div>
      )}
    </>
  );
}

function Offers({ rules, rooms, event, whole, disabled, otherRooms, onOtherRooms, onPick }: {
  readonly rules: PriceListRates;
  readonly rooms: readonly Space[];
  readonly event: PriceListEvent;
  readonly whole: boolean | null;
  readonly disabled: boolean;
  readonly otherRooms: boolean;
  readonly onOtherRooms: () => void;
  readonly onPick: (offer: PriceListOffer) => void;
}): ReactElement {
  const view = priceListView(rules, rooms, event);
  const othersId = useId();
  const nothing = view.first.length === 0 && view.rooms.length === 0;
  // With the event's room known, other rooms' prices wait behind a button;
  // with it unknown, every room's are shown.
  const roomKnown = event.spaceId !== null;
  const shownRooms = !roomKnown || otherRooms;
  // Where everything is at one rate, no price has a VAT of its own to say: by the quote's own tick, or, where there is none, by what the venue has for the event's occasion.
  const [day] = useState(() => vatDay(Date.now()));
  const vat = listVatOf(rules.vat, day);
  const forOccasion = vat === null ? null : wholeBookingWords(occasionKeyOf(event.occasion), vat, day);
  const wholeBooking = whole === null ? forOccasion : whole ? forOccasion ?? wholeQuoteAtWords(day) : null;
  const markOf = wholeBooking !== null ? null : (treatment: VatTreatment): string => vat === null ? vatMark(treatment, day) : priceVatMark(treatment, vat);
  return (
    <>
      {nothing && view.leftOut.length === 0 && <p className="enq-next__hint" data-testid="price-list-empty">The venue's price list is empty.</p>}
      {!nothing && <p className="enq-next__hint">Pick a price to add it as a line.</p>}
      {!nothing && vat !== null && composerVatWords(vat, wholeBooking).map((words) => <p key={words} className="enq-next__hint">{words}</p>)}
      {view.first.map((group) => <OfferGroup key={group.key} group={group} markOf={markOf} disabled={disabled} onPick={onPick} />)}
      {roomKnown && view.rooms.length > 0 && (
        <div className="enq-actions">
          <button type="button" className="enq-quiet" data-testid="price-list-other-rooms" aria-expanded={otherRooms}
            aria-controls={otherRooms ? othersId : undefined} onClick={onOtherRooms}>
            Other rooms' prices
          </button>
        </div>
      )}
      {shownRooms && view.rooms.length > 0 && (
        <div id={othersId} className="pr-prices__rooms">
          {view.rooms.map((group) => <OfferGroup key={group.key} group={group} markOf={markOf} disabled={disabled} onPick={onPick} />)}
        </div>
      )}
      {view.leftOut.length > 0 && (
        <div className="pr-prices__left" data-testid="price-list-left-out">
          {view.leftOut.map((sentence) => <p key={sentence} className="enq-next__hint">{sentence}</p>)}
        </div>
      )}
    </>
  );
}

function OfferGroup({ group, markOf, disabled, onPick }: {
  readonly group: PriceListGroup;
  /** A price's own VAT, in words; null where one sentence stands for all. */
  readonly markOf: ((treatment: VatTreatment) => string) | null;
  readonly disabled: boolean;
  readonly onPick: (offer: PriceListOffer) => void;
}): ReactElement {
  const headingId = useId();
  return (
    <div className="pr-prices__group" role="group" aria-labelledby={headingId}>
      <p className="pr-prices__heading" id={headingId}>{group.heading}</p>
      <ul className="pr-prices__list">
        {group.offers.map((offer) => (
          <li key={offer.id}>
            <button type="button" className="pr-price" data-testid={`price-${offer.id}`} disabled={disabled}
              onClick={() => { onPick(offer); }}>
              <span className="pr-price__name">{offer.name}</span>
              <span className="pr-price__figure">{offer.price}</span>
              {offer.adjustment !== null && <span className="pr-price__note">{offer.adjustment}</span>}
              {offer.otherVat !== undefined && markOf !== null && <span className="pr-price__note">{markOf(offer.otherVat)}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
