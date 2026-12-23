import type { InventoryAssessment, InventoryRemedy, InventoryReservationSource, InventoryWindow } from "@omnitwin/types";
import { keepWords, recallWords } from "../desk-words.js";
import type { InventoryPendingAction } from "./inventory-action-pending.js";

// ---------------------------------------------------------------------------
// What a person has typed about a stock decision and not recorded: the reason
// for a reservation, or an internal request half made. Stock changes while
// they write, and the server then asks for a fresh assessment: the facts are
// read again and the confirmation asked again, but never the words.
// ---------------------------------------------------------------------------

export type RequestKind = InventoryRemedy["kind"];

export interface ReservationWords {
  readonly venueId: string;
  readonly eventId: string;
  readonly spaceId: string;
  /** The event and the room, to name it by. */
  readonly name: string;
  /** A period that holds it, to find it again from another one. */
  readonly window: InventoryWindow;
  readonly reason: string;
}

export interface RequestWords {
  readonly venueId: string;
  readonly assetDefinitionId: string;
  readonly name: string;
  /** The period on the form when it was begun. */
  readonly window: InventoryWindow;
  readonly kind: RequestKind;
  /** Null while it follows the shortage in the assessment. */
  readonly quantity: string | null;
  /** Null while it is the one the form opened with. */
  readonly reason: string | null;
  /** The earlier request it is being made afresh from, whose reason the form opens with. */
  readonly again: InventoryRemedy | null;
}

export type KeptDecision =
  | { readonly form: "reservation"; readonly record: string; readonly words: ReservationWords }
  | { readonly form: "request"; readonly record: string; readonly words: RequestWords };

export function reservationRecord(venueId: string, eventId: string, spaceId: string): string {
  return `${venueId}:${eventId}:${spaceId}`;
}

export function requestRecord(venueId: string, assetDefinitionId: string): string {
  return `${venueId}:${assetDefinitionId}`;
}

export function requestKindName(kind: RequestKind): string {
  return kind === "hire_request" ? "Hire request" : "Stock inspection";
}

export function reservationName(source: InventoryReservationSource): string {
  return `${source.eventName} · ${source.spaceName}`;
}

export function decisionTitle({ form, words }: KeptDecision): string {
  return form === "reservation" ? `Reservation decision · ${words.name}` : `${requestKindName(words.kind)} · ${words.name}`;
}

export function sameWindow(one: InventoryWindow, other: InventoryWindow): boolean {
  return Date.parse(one.startsAt) === Date.parse(other.startsAt) && Date.parse(one.endsAt) === Date.parse(other.endsAt);
}

/** The most the item is short by in this assessment; 0 when it is not short, or when its stock is not recorded. */
export function shortageOf(item: InventoryAssessment["items"][number]): number {
  return item.availability?.maximumShortageQuantity ?? 0;
}

/** What was typed for an action, as the form it was sent from keeps it. */
export function typedFor(venueId: string, action: InventoryPendingAction): KeptDecision | null {
  switch (action.kind) {
    case "reserve":
    case "revoke": {
      const { eventId, spaceId, window, reason } = action.input;
      return { form: "reservation", record: reservationRecord(venueId, eventId, spaceId),
        words: { venueId, eventId, spaceId, name: action.title, window, reason } };
    }
    case "prepare": {
      const { assetDefinitionId, window, kind, quantity, reason } = action.input;
      return { form: "request", record: requestRecord(venueId, assetDefinitionId), words: { venueId, assetDefinitionId,
        name: action.title.replace(`${requestKindName(kind)} · `, ""), window, kind, quantity: String(quantity), reason, again: null } };
    }
    case "approve": return null;
  }
}

/** The action is on record: its words have done their work. */
export function forgetTyped(person: string, venueId: string, action: InventoryPendingAction): void {
  const typed = typedFor(venueId, action);
  if (typed !== null) keepWords(person, typed.form, typed.record, null);
}

/** Nothing was recorded: the words stay, put back from the action itself when
 *  the page has been loaded again since they were typed. */
export function keepTyped(person: string, venueId: string, action: InventoryPendingAction): boolean {
  const typed = typedFor(venueId, action);
  if (typed === null) return false;
  if (typed.form === "reservation") {
    if (recallWords(person, "reservation", typed.record) === null) keepWords(person, "reservation", typed.record, typed.words);
  } else if (recallWords(person, "request", typed.record) === null) keepWords(person, "request", typed.record, typed.words);
  return true;
}
