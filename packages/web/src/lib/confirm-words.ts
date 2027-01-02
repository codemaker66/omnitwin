import {
  BOOKING_EXIT_STATES,
  CONFIRM_FACTS,
  basisWords,
  depositElsewhere,
  ruleNeeds,
  type BookingConfirmation,
  type BookingState,
  type ConfirmBasis,
  type ConfirmFact,
  type ConfirmRule,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// The words for confirming a booking by the venue's rule (T-1116), shared by the
// first screen and the booking's drawer in the Diary, so that both say the same
// of one booking. What a rule asks for, what is missing and what a confirmation
// rests on are said by @omnitwin/types, as the API says them.
// ---------------------------------------------------------------------------

/** How a day is said where the words stand: the first screen by the venue's
 *  own clock, the drawer as the Diary says every other day. */
export type SayDay = (instant: string) => string;

export interface FactLine {
  readonly fact: ConfirmFact;
  readonly met: boolean;
  readonly words: string;
}

/** The same words where a sentence begins with them. */
export function capital(words: string): string {
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

function money(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(minor / 100);
}

/** "£200.00 of £500.00", or null where no sum was sent: a reader who may not
 *  see money is sent none, and none is made up for them. */
function sums({ amountMinor, onRecordMinor, currency }: ConfirmBasis["deposit"]): string | null {
  if (onRecordMinor === null || currency === null) return null;
  return amountMinor === null ? money(onRecordMinor, currency) : `${money(onRecordMinor, currency)} of ${money(amountMinor, currency)}`;
}

function factWords(fact: ConfirmFact, basis: ConfirmBasis, sayDay: SayDay, depositFor: string | undefined): string {
  const on = (at: string | null): string => (at === null ? "" : `, ${sayDay(at)}`);
  switch (fact) {
    case "accepted": {
      const { state, version, at } = basis.accepted;
      if (state !== "met") return "Proposal not accepted";
      return `Proposal accepted${version === null ? "" : ` (version ${String(version)})`}${on(at)}`;
    }
    case "signed":
      return basis.signed.state === "met" ? `Agreement signed${on(basis.signed.at)}` : "Agreement not signed";
    case "deposit": {
      if (basis.deposit.state === "not_known") return capital(depositElsewhere(depositFor));
      const paid = sums(basis.deposit);
      const recorded = paid === null || basis.deposit.onRecordMinor === 0 ? "" : `: ${paid} on record`;
      if (basis.deposit.noneAgreed === true) return "No payment is agreed before the event";
      const { agreed, amountMinor, currency } = basis.deposit;
      // Agreed with the client: named with its sum, where the reader was given one that nothing has come of yet.
      const what = agreed !== true ? "Deposit" : recorded === "" && amountMinor !== null && currency !== null ? `Agreed deposit of ${money(amountMinor, currency)}` : "Agreed deposit";
      if (basis.deposit.state !== "met") return `${what} not received${recorded}`;
      // Every payment by card that the venue has on record was made in Stripe's test mode: deposit_payments holds no other (migration 0104).
      const byCard = basis.deposit.cameBy === "card";
      // Of an agreed one a part can have come another way.
      if (agreed === true) return `${what} received${recorded}${byCard ? ". What came by card was in Stripe's test mode: no real money moved" : ""}`;
      return `${what} received${recorded}${byCard ? ", by card in Stripe's test mode: no real money moved" : ""}`;
    }
  }
}

/** One line for each thing the rule asks for: on record, or not, or on record for another date. */
export function factLines(rule: ConfirmRule, basis: ConfirmBasis, sayDay: SayDay, depositFor?: string): readonly FactLine[] {
  return CONFIRM_FACTS.filter((fact) => ruleNeeds(rule, fact))
    .map((fact) => ({ fact, met: basis[fact].state === "met", words: factWords(fact, basis, sayDay, depositFor) }));
}

function namesInALine(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.slice(-1).join("")}`;
}

/** The people among the holds beside a booking, each once. */
function owners(alsoHeldBy: readonly (string | null)[]): readonly string[] {
  return [...new Set(alsoHeldBy.filter((name): name is string => name !== null))];
}

/** What a press that confirmed a booking is told where the answer finds it confirmed no longer: a press sent
 *  again is answered with the booking as it stands by then. Null while it is confirmed. */
export function noLongerConfirmed(state: BookingState): { readonly why: string; readonly calledOff: boolean } | null {
  if (state === "ink") return null;
  return (BOOKING_EXIT_STATES as readonly BookingState[]).includes(state)
    ? { why: "This booking has been called off since.", calledOff: true }
    : { why: "This booking was confirmed, and has been changed since. It is not confirmed now.", calledOff: false };
}

/** "The room is closed then: Floor being sanded." The venue's own words for why, where it gave some. */
export function closedWords(closedFor: readonly string[]): string {
  const why = namesInALine(closedFor.map((title) => title.trim().replace(/\.$/u, "")).filter((title) => title !== ""));
  return why === "" ? "The room is closed then." : `The room is closed then: ${why}.`;
}

/** Who is told once it is confirmed: whoever holds the same room then, by name;
 *  the office of a hold that nobody owns. A room that is closed then is said
 *  before them, and never that nobody else holds it. */
export function whoIsTold(alsoHeldBy: readonly (string | null)[], closedFor?: readonly string[]): string {
  if (closedFor !== undefined) return [closedWords(closedFor), ...(alsoHeldBy.length === 0 ? [] : [whoIsTold(alsoHeldBy)])].join(" ");
  if (alsoHeldBy.length === 0) return "Nobody else holds the room then.";
  const names = owners(alsoHeldBy);
  const ownerless = alsoHeldBy.filter((name) => name === null).length;
  const office = `office will be told about ${ownerless === 1 ? "a hold" : `${String(ownerless)} holds`} on the room then that nobody owns`;
  if (names.length === 0) return `The ${office}.`;
  const people = `${namesInALine(names)}, who ${names.length === 1 ? "holds" : "hold"} the room then too, will be told`;
  return ownerless === 0 ? `${people}.` : `${people}, and the ${office}.`;
}

/** Who was told, once it is confirmed: `told` is what the confirmation keeps,
 *  and the names are said only where they are of those same holds. They are who
 *  holds the room now, so they are given only right after the press that
 *  confirmed it: a hold can have another owner later, whom nobody told. */
export function wereTold(told: number, alsoHeldBy: readonly (string | null)[], closedFor?: readonly string[]): string {
  if (told === 0) return closedFor === undefined ? "Nobody else held the room then." : closedWords(closedFor);
  if (alsoHeldBy.length === told && !alsoHeldBy.includes(null)) {
    const names = owners(alsoHeldBy);
    return `${namesInALine(names)}, who ${names.length === 1 ? "holds" : "hold"} the room then too, ${names.length === 1 ? "has" : "have"} been told. Nothing was released.`;
  }
  return told === 1
    ? "One other hold was on the room then, and a notice about it went out. Nothing was released."
    : `${String(told)} other holds were on the room then, and notices about them went out. Nothing was released.`;
}

/**
 * A confirmation as it was made: "Confirmed by Sam Example on Sat 26 Dec:
 * accepted (version 3), signed, £500.00 of £500.00 on record." A reason it was
 * given for is said too, or that it has been taken out.
 */
export function confirmationWords(confirmation: BookingConfirmation, sayDay: SayDay): string {
  const { confirmedBy, confirmedAt, rule, basis, exception, exceptionReason, reasonRemoved } = confirmation;
  const said = `Confirmed by ${confirmedBy} on ${sayDay(confirmedAt)}: ${basisWords(rule, basis)}.`;
  if (!exception) return said;
  if (exceptionReason !== null) return `${said} The reason given: ${exceptionReason}`;
  return reasonRemoved ? `${said} A reason was given; it has been removed.` : said;
}
