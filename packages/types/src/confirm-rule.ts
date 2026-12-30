import { z } from "zod";
import { refuseUnstorable } from "./event-day-ops.js";
import { holdsCardNumber } from "./payments.js";

// ---------------------------------------------------------------------------
// The venue's rule for confirming a booking (T-1116): what must be on record
// before a provisional booking becomes a confirmed one, what a booking has of
// it, and what a confirmation rested on.
//
// A venue sets its rule itself, and a venue that has set none works without
// one: nothing is refused, and nothing is called ready. Nothing is ever
// confirmed by a clock. A named person presses, and what stood then is kept.
//
// The words that say a rule, a refusal and a confirmation are here, so the API
// and every page say them the same way.
// ---------------------------------------------------------------------------

/** What can be asked for, in the order it usually comes. */
export const CONFIRM_FACTS = ["accepted", "signed", "deposit"] as const;
export type ConfirmFact = (typeof CONFIRM_FACTS)[number];

export const ConfirmRuleSchema = z.object({
  needsAccepted: z.boolean(),
  needsSigned: z.boolean(),
  needsDeposit: z.boolean(),
  /** Whether a booking may be confirmed without all of it, for a reason that is kept. */
  allowsException: z.boolean(),
});
export type ConfirmRule = z.infer<typeof ConfirmRuleSchema>;

export function ruleNeeds(rule: ConfirmRule, fact: ConfirmFact): boolean {
  switch (fact) {
    case "accepted": return rule.needsAccepted;
    case "signed": return rule.needsSigned;
    case "deposit": return rule.needsDeposit;
  }
}

/** Who sets a venue's rule: its own administrators and managers. */
export const CONFIRM_RULE_ROLES = ["admin", "manager"] as const;

/**
 * The rule as Venue settings shows it. `rule` is null while the venue has none:
 * it never set one, or turned it off. `revision` counts the changes, 0 before
 * the first, so that a save says which rule it was made over.
 */
export const ConfirmRuleStandingSchema = z.object({
  rule: ConfirmRuleSchema.nullable(),
  revision: z.number().int().min(0),
  /** Who made the last change, or FORMER_COLLEAGUE; null before the first. */
  changedBy: z.string().nullable(),
  changedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type ConfirmRuleStanding = z.infer<typeof ConfirmRuleStandingSchema>;

/** Setting the rule, or turning it off (null). A rule asks for something. */
export const SaveConfirmRuleSchema = z.object({
  rule: ConfirmRuleSchema.strict()
    .refine((rule) => CONFIRM_FACTS.some((fact) => ruleNeeds(rule, fact)), "Choose at least one thing the rule asks for.")
    .nullable(),
  /** The revision the page showed. */
  seen: z.number().int().min(0),
}).strict();
export type SaveConfirmRule = z.infer<typeof SaveConfirmRuleSchema>;

/** The API's code when the rule was changed after the page read it; its details are the ConfirmRuleStanding that stands. */
export const CONFIRM_RULE_CHANGED = "CONFIRM_RULE_CHANGED";
/** The API's code when a booking has not what the rule asks for; its details are the BookingReadiness. */
export const CONFIRM_RULE_NOT_MET = "CONFIRM_RULE_NOT_MET";

export const CONFIRM_EXCEPTION_REASON_MAX = 500;
/** Why a booking is confirmed without all of what the rule asks for: kept with the confirmation. */
export const ConfirmExceptionReasonSchema = z.string().trim().min(1).max(CONFIRM_EXCEPTION_REASON_MAX)
  .superRefine(refuseUnstorable)
  .refine((text) => !holdsCardNumber(text), "This looks like a card number. Never write one here.");

// ---------------------------------------------------------------------------
// What a booking has of it
// ---------------------------------------------------------------------------

/**
 * met: on record. missing: looked for, and not there. not_known: nobody can say
 * what is on record for this booking (CONFIRM_UNKNOWN_REASONS), or the deposit
 * that is on record is for another date.
 */
export const CONFIRM_FACT_STATES = ["met", "missing", "not_known"] as const;
export const ConfirmFactStateSchema = z.enum(CONFIRM_FACT_STATES);
export type ConfirmFactState = z.infer<typeof ConfirmFactStateSchema>;

/**
 * Why the facts are not known: no proposal is joined to the booking; two are
 * accepted; the accepted one is for another date than the booking; or it names
 * no date, and its event has bookings on more than one.
 */
export const CONFIRM_UNKNOWN_REASONS = ["no_proposal", "two_accepted", "other_day", "no_day"] as const;

const Instant = z.iso.datetime({ offset: true });
const VenueDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);

/** How a deposit came: on the card page, or written down by the venue. */
export const DEPOSIT_CAME_BY = ["card", "written_down"] as const;

/** Each fact with the record it was read from. `at` is when the client accepted or signed; for what the venue wrote down, noon of the day they did. */
export const ConfirmBasisSchema = z.object({
  accepted: z.object({
    state: ConfirmFactStateSchema,
    proposalId: z.uuid().nullable(),
    version: z.number().int().nullable(),
    at: Instant.nullable(),
  }),
  signed: z.object({
    state: ConfirmFactStateSchema,
    agreementId: z.uuid().nullable(),
    version: z.number().int().nullable(),
    at: Instant.nullable(),
  }),
  deposit: z.object({
    state: ConfirmFactStateSchema,
    /** The request it was paid against; null where the venue asked for none here. */
    requestId: z.uuid().nullable(),
    /** Where the deposit stands, as the Proposals desk says it (DeskDeposit.state). */
    stands: z.string().nullable(),
    cameBy: z.enum(DEPOSIT_CAME_BY).nullable(),
    /** What was asked for, and what is on record. Null for a reader who may not see sums, and where there is none. */
    amountMinor: z.number().int().nullable(),
    onRecordMinor: z.number().int().nullable(),
    currency: z.string().nullable(),
    /** The accepted version agrees payments, and the first of them is the measure: its amount, and what is on record of it. Absent otherwise. */
    agreed: z.boolean().optional(),
    /** It agrees payments, and none before the event. Absent otherwise. */
    noneAgreed: z.boolean().optional(),
  }),
});
export type ConfirmBasis = z.infer<typeof ConfirmBasisSchema>;

/** One confirmation, as it was made. Nothing of it changes afterwards. */
export const BookingConfirmationSchema = z.object({
  id: z.uuid(),
  /** The colleague's name, or FORMER_COLLEAGUE. */
  confirmedBy: z.string(),
  confirmedAt: Instant,
  /** The rule as it stood then. */
  rule: ConfirmRuleSchema,
  basis: ConfirmBasisSchema,
  /** Why it was confirmed without all of what the rule asked for; null when it had it all. */
  exceptionReason: z.string().nullable(),
  exception: z.boolean(),
  /** The reason was taken out when somebody's details were erased. */
  reasonRemoved: z.boolean(),
  /** How many other holds at that time were there, whose owners were told. */
  told: z.number().int().min(0),
});
export type BookingConfirmation = z.infer<typeof BookingConfirmationSchema>;

export const BookingReadinessSchema = z.object({
  bookingId: z.uuid(),
  /** The venue's rule now; null where it has none, and then nothing is ready or not ready. */
  rule: ConfirmRuleSchema.nullable(),
  /** The rule is met: the booking can be confirmed. */
  ready: z.boolean(),
  basis: ConfirmBasisSchema,
  /** Why the facts are not known, where they are not. */
  unknown: z.enum(CONFIRM_UNKNOWN_REASONS).nullable(),
  /** The day the accepted proposal is for, and the booking's first and last, where they are not the same date (other_day); absent otherwise. */
  days: z.object({ proposal: VenueDay, from: VenueDay, to: VenueDay }).optional(),
  /** The day the deposit on record is for, where that is another date than this booking's; absent otherwise. */
  depositFor: VenueDay.optional(),
  /** The enquiry the booking is joined to, where that has no proposal yet: whose it is, or null where they gave no name. `own`: the booking was made from it. Absent otherwise. */
  enquiry: z.object({ name: z.string().nullable(), own: z.boolean() }).optional(),
  /** The proposal to look at to put right what is missing: the accepted one, else the newest. */
  proposalId: z.uuid().nullable(),
  /** Who holds another option on the room at that time, and is told once this is confirmed, or was: the owner's name, or null where the office is told, because nobody owns the hold, its owner has left, or they have a role that owns no hold. */
  alsoHeldBy: z.array(z.string().nullable()),
  /** What the venue has closed the room for on some of that time; absent where it is open. The Diary lets it be confirmed all the same, and nothing offers it. */
  closedFor: z.array(z.string()).min(1).optional(),
  /** What each confirmation of this booking rested on, the newest first. */
  confirmations: z.array(BookingConfirmationSchema),
});
export type BookingReadiness = z.infer<typeof BookingReadinessSchema>;

// ---------------------------------------------------------------------------
// The way to one booking
// ---------------------------------------------------------------------------

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const BOOKING_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * `/diary?goto=2026-06-13&booking=<id>`: the Diary opens on the day with that
 * booking in its drawer. An older page opens on the day. The id is how an
 * erasure finds a notice that names the booking.
 */
export function diaryBookingPath(venueDay: string, bookingId: string): string {
  if (!DAY_PATTERN.test(venueDay)) throw new Error("A booking's path needs a YYYY-MM-DD day");
  if (!BOOKING_PATTERN.test(bookingId)) throw new Error("A booking's path needs a booking id");
  return `/diary?${new URLSearchParams({ goto: venueDay, booking: bookingId }).toString()}`;
}

/** The booking such an address names, or null. */
export function bookingFromDiarySearch(params: URLSearchParams): string | null {
  const id = params.get("booking");
  return id !== null && BOOKING_PATTERN.test(id) ? id : null;
}

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

function listed(parts: readonly string[]): string {
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.slice(-1).join("")}`;
}

/** "Saturday 17 May 2031", of a venue's YYYY-MM-DD day. Put together from its parts: ICU's own en-GB pattern has a comma, which the house leaves out. */
export function longDay(day: string): string {
  const part = (options: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(new Date(`${day}T12:00:00.000Z`));
  return [part({ weekday: "long" }), part({ day: "numeric" }), part({ month: "long" }), part({ year: "numeric" })].join(" ");
}

const ASKED: Readonly<Record<ConfirmFact, string>> = {
  accepted: "its proposal is accepted",
  signed: "its agreement is signed",
  deposit: "its deposit is received",
};

/** "its proposal is accepted, its agreement is signed and its deposit is received". */
export function ruleAsks(rule: ConfirmRule): string {
  return listed(CONFIRM_FACTS.filter((fact) => ruleNeeds(rule, fact)).map((fact) => ASKED[fact]));
}

/** What the rule does from now on, said before it is saved. */
export function ruleConsequence(rule: ConfirmRule): string {
  const without = rule.allowsException
    ? "whoever confirms one without that has to write down why, and the reason is kept"
    : "nobody can confirm one without that";
  return `From now on, a booking can be confirmed once ${ruleAsks(rule)}; ${without}.`;
}

const NOT_THERE: Readonly<Record<ConfirmFact, string>> = {
  accepted: "the proposal is not accepted",
  signed: "the agreement is not signed",
  deposit: "the deposit is not received",
};

/** The facts the rule asks for and the booking has not, in their order. */
export function missingFacts(rule: ConfirmRule, basis: ConfirmBasis): readonly ConfirmFact[] {
  return CONFIRM_FACTS.filter((fact) => ruleNeeds(rule, fact) && basis[fact].state !== "met");
}

/** What a booking has on record, as far as the words need it. */
export type FactsOnRecord = Pick<BookingReadiness, "basis" | "unknown" | "days" | "depositFor" | "enquiry">;

/** Said by itself where the way to join one stands beside it (the drawer). */
export const NO_PROPOSAL_JOINED = "no proposal is joined to this booking, so nobody can say what is on record for it";
/** The press that says whose a booking is. */
export const JOIN_TO_ENQUIRY = "Join it to its enquiry";

/** "the deposit on record is for Saturday 17 May 2031": there is one, and it does not count here. */
export function depositElsewhere(depositFor: string | undefined): string {
  return depositFor === undefined ? "nobody can say which date the deposit on record is for" : `the deposit on record is for ${longDay(depositFor)}`;
}

/** What is missing of the deposit. A sum only where payments were agreed, and only for a reader who was given one. */
function depositMissing({ agreed, noneAgreed, amountMinor, onRecordMinor, currency }: ConfirmBasis["deposit"]): string {
  if (noneAgreed === true) return "no payment is agreed before the event";
  if (agreed !== true) return NOT_THERE.deposit;
  if (amountMinor === null || onRecordMinor === null || currency === null) return "the agreed deposit is not received";
  const whole = `the agreed deposit of ${sum(amountMinor, currency)}`;
  return onRecordMinor > 0 ? `${sum(amountMinor - onRecordMinor, currency)} of ${whole} is not received` : `${whole} is not received`;
}

/** What keeps a booking from being ready, as the end of a sentence. */
export function whatIsMissing(rule: ConfirmRule, { basis, unknown, days, depositFor, enquiry }: FactsOnRecord): string {
  if (unknown === "no_proposal") {
    return `${NO_PROPOSAL_JOINED}. ${enquiry === undefined
      ? `“${JOIN_TO_ENQUIRY}”, in the booking's details in the Diary, says whose it is` : "It is joined to an enquiry that has no proposal yet"}`;
  }
  if (unknown === "two_accepted") return "two proposals for this event are accepted, so nobody can say which one counts";
  if (unknown === "no_day") return "their proposal names no date, and this event has bookings on more than one, so nobody can say which it is for";
  if (unknown === "other_day") {
    if (days === undefined) return "their proposal is for another date than this booking";
    return `their proposal is for ${longDay(days.proposal)}, and this booking is for ${longDay(days.from)}${days.to === days.from ? "" : ` to ${longDay(days.to)}`}`;
  }
  return listed(missingFacts(rule, basis).map((fact) => {
    if (fact !== "deposit") return NOT_THERE[fact];
    return basis.deposit.state === "not_known" ? depositElsewhere(depositFor) : depositMissing(basis.deposit);
  }));
}

/**
 * The refusal, whole: a page that does not know the code shows this sentence
 * and nothing else, so it names the rule, what is missing and where to look.
 */
export function refusedByRule(rule: ConfirmRule, readiness: FactsOnRecord): string {
  const exception = rule.allowsException ? ", or give a reason to confirm it all the same" : "";
  return `Not confirmed: ${whatIsMissing(rule, readiness)}. This venue confirms a booking once ${ruleAsks(rule)}. Open the booking in the Diary to see what is on record${exception}.`;
}

/** The same for a new booking written as confirmed at once: it is not saved, and there is another way. */
export function newBookingRefusedByRule(rule: ConfirmRule, readiness: FactsOnRecord): string {
  return `Not saved: ${whatIsMissing(rule, readiness)}. This venue confirms a booking once ${ruleAsks(rule)}. Save it as provisional, and confirm it from there.`;
}

/** A sum in the words of a sentence: £500.00. */
function sum(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(minor / 100);
}

/**
 * What a confirmation rests on, or would: "accepted (version 3), signed,
 * £500.00 of £500.00 on record". What the rule asked for and was not there is
 * said too. No sum where the reader was given none.
 */
export function basisWords(rule: ConfirmRule, basis: ConfirmBasis): string {
  const parts: string[] = [];
  if (basis.accepted.state === "met") {
    parts.push(basis.accepted.version === null ? "accepted" : `accepted (version ${String(basis.accepted.version)})`);
  } else if (rule.needsAccepted) parts.push(basis.accepted.state === "missing" ? "not accepted" : "acceptance not known");
  if (basis.signed.state === "met") parts.push("signed");
  else if (rule.needsSigned) parts.push(basis.signed.state === "missing" ? "not signed" : "signature not known");
  const { state, amountMinor, onRecordMinor, currency } = basis.deposit;
  if (state === "met") {
    parts.push(onRecordMinor === null || currency === null
      ? "deposit received"
      : amountMinor === null ? `${sum(onRecordMinor, currency)} on record` : `${sum(onRecordMinor, currency)} of ${sum(amountMinor, currency)} on record`);
  } else if (rule.needsDeposit) parts.push(state === "missing" ? "deposit not received" : "deposit not known");
  return parts.join(", ");
}
