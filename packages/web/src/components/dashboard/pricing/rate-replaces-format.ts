import { chargesOf, rateReplacements, standingRates, whyRateCannotReplace, type RateReplacesRefusal, type RateSpecificityFields } from "@omnitwin/types";
import type { CreatePricingRuleInput, PricingRule } from "../../../api/pricing.js";
import type { DeskRule } from "../../../api/pricing-desk.js";
import {
  chargeIsGone, chargedBesideLines, datesWords, firstToCome, keepsOffLines, keptOff, leftOffLines, listedRates, madeForOthersLines, namesWords, offMeanwhileWords, piecesToCome,
  priced, priceWords, readDraft, sameGroup, specificityOf, spoken, stretchesOf, whenWords,
  type ListedRate, type RateDraft, type RateLine,
} from "./pricing-desk-format.js";

// ---------------------------------------------------------------------------
// Which charge a rate for particular dates takes the place of: what the form
// asks, and what the list says of a rate that has not been told, or whose
// charge has gone. Nobody answers it but a person: an answer that the page had
// chosen would be kept as if somebody had given it. Pure. Which rate is charged on a date
// is the shared rule's to say (@omnitwin/types); here are only the question,
// what can be answered to it, and its words.
//
// A price list read from a server from before the question says nothing of it
// for any rate (`replaces` is undefined): then nothing is asked, or said.
// ---------------------------------------------------------------------------

export const REPLACES_QUESTION = "Which charge does it take the place of?";
export const REPLACES_NONE = "None: it is added on these dates";
export const REPLACES_NEEDED = "Say which charge it takes the place of.";

export interface ReplacesQuestion {
  /** The charges it could be for, as the list has them. */
  readonly choices: readonly DeskRule[];
  /** The id of one of them, or "none"; "" while nobody has said. */
  readonly chosen: string;
  /** That a choice was taken back, and why. */
  readonly said: string | null;
  /** Nothing can be saved until somebody says. */
  readonly needed: boolean;
  /** There are several to choose from, and whichever it is, any other stays on the quote. */
  readonly othersStay: boolean;
}

/** The charges that a rate could be made for: of the rates for more dates than
 *  it, of its room, time and way of charging, those charged on its dates still
 *  to come. One that only stands in for another of them is left out, where a
 *  rate made for that other does the same as one made for it. */
export function chargesToChoose(own: RateSpecificityFields, others: readonly DeskRule[], today: string): readonly DeskRule[] {
  const wider = listedRates(others.filter((rule) => rule.isActive)).filter((rate) => whyRateCannotReplace(own, rate) === null);
  const pieces = piecesToCome(own, wider, today).map(({ valid }) => ({ valid, standsInFor: chargesOf(valid) }));
  const charged = [...new Set(pieces.flatMap(({ valid }) => standingRates(valid)))];
  const standing = (valid: readonly ListedRate[], rate: ListedRate): string =>
    standingRates<RateSpecificityFields>([{ ...own, replaces: { kind: "rate", ruleId: rate.rule.id } }, ...valid]).map(({ id }) => id).join(" ");
  const onlyStandsIn = (rate: ListedRate): boolean => charged.some((other) => other !== rate && pieces.every(({ valid, standsInFor }) =>
    !valid.includes(rate) || (standsInFor.get(rate)?.includes(other) === true && standing(valid, rate) === standing(valid, other))));
  const choices = charged.filter((rate) => !onlyStandsIn(rate)).map(({ rule }) => rule);
  return others.filter((rule) => choices.includes(rule));
}

/** Whether, whichever of these a rate is made for, every other charge stays:
 *  each is there on all of its dates, and nothing else goes with it. */
function othersStay(own: RateSpecificityFields, choices: readonly DeskRule[], others: readonly DeskRule[], today: string): boolean {
  return choices.length > 1 && choices.every((charge) => {
    const said: RateSpecificityFields = { ...own, replaces: { kind: "rate", ruleId: charge.id } };
    return keepsOffLines(said, others, today).length === 0
      && piecesToCome(said, listedRates(others.filter((rule) => rule.isActive)), today).every(({ valid }) => !chargeIsGone(said, valid));
  });
}

const TAKEN_BACK: Readonly<Record<RateReplacesRefusal, string>> = {
  itself: "is this rate itself",
  room: "is for another room",
  time: "is for another time of day",
  charging: "is charged another way",
  dates: "is not for more dates than this rate",
  never_together: "is not on the list on these dates",
};

/** Why a charge that was chosen can no longer be the one; null while it can. */
function takenBack(own: RateSpecificityFields, chosen: string, others: readonly DeskRule[], today: string): string | null {
  const named = others.find((rule) => rule.id === chosen);
  if (named === undefined) return "The charge it was for is no longer on the list.";
  const first = firstToCome(own, today);
  const ended = named.validTo !== null && first !== null && named.validTo < first;
  const why = whyRateCannotReplace(own, specificityOf(named, named.id)) ?? (ended ? "never_together" : null);
  return why === null ? null : `“${named.name}” ${TAKEN_BACK[why]}, so it is no longer chosen.`;
}

/** The question as the form asks it, or null where there is none to ask: a rate
 *  for every date, dates or a time that cannot be read yet, nothing that it
 *  could take the place of, or a server that cannot be told. */
export function replacesQuestion(input: {
  readonly draft: RateDraft;
  /** The rate being changed; null for a new one. */
  readonly rule: DeskRule | null;
  readonly others: readonly DeskRule[];
  /** The day it is at the venue. */
  readonly today: string;
}): ReplacesQuestion | null {
  const { draft, rule, others, today } = input;
  if ([...others, ...(rule === null ? [] : [rule])].some((rate) => rate.replaces === undefined)) return null;
  // A name or a price still to be typed is no reason not to ask.
  const reading = readDraft({ ...draft, name: "-", amount: "1", minGuests: "", minHours: "" });
  if (!reading.ok) return null;
  const own = specificityOf(reading.body, rule?.id);
  if (own.validFrom === null && own.validTo === null) return null;
  const charges = chargesToChoose(own, others, today);
  const back = draft.replaces === "" || draft.replaces === "none" ? null : takenBack(own, draft.replaces, others, today);
  if (draft.replaces !== "" && back === null) {
    const choices = others.filter((one) => one.id === draft.replaces || charges.includes(one));
    return { choices, chosen: draft.replaces, said: null, needed: false, othersStay: othersStay(own, choices, others, today) };
  }
  if (charges.length === 0 && back === null) return null;
  // Neither the only one there is nor another than was chosen is taken for the
  // answer: what the rate is for may not be on the list yet.
  return { choices: charges, chosen: "", said: back, needed: charges.length > 0 && draft.isActive, othersStay: othersStay(own, charges, others, today) };
}

/** The rate as it is saved: with what the question says. One for every date
 *  takes no charge's place; where nothing was asked for another reason, what is
 *  stored stays. */
export function draftToSave(draft: RateDraft, question: ReplacesQuestion | null, standing: RateDraft | null): RateDraft {
  const everyDate = draft.validFrom.trim() === "" && draft.validTo.trim() === "";
  const replaces = question !== null ? question.chosen : everyDate ? "" : standing?.replaces ?? "";
  return replaces === draft.replaces ? draft : { ...draft, replaces };
}

/** One of the charges to choose from: "Evening hire, £2,400". */
export function choiceWords(rule: DeskRule): string {
  const dated = rule.validFrom !== null || rule.validTo !== null;
  return [rule.name, priceWords(rule), ...(dated ? [datesWords(rule)] : []), ...(rule.isActive ? [] : ["not in use"])].join(", ");
}

/** What a rate says it takes the place of, for somebody who left it as it was. */
export function replacesFieldWords(replaces: string, others: readonly DeskRule[]): string {
  if (replaces === "") return "not said";
  if (replaces === "none") return "none, it is added on its dates";
  return others.find((rule) => rule.id === replaces)?.name ?? "a charge no longer on the list";
}

/** "Evening hire (£2,400) and Evening cleaning (£300)"; two of one name are told apart by their dates. */
function listed(rules: readonly PricingRule[]): string {
  return namesWords(rules.map((rule) =>
    `${rule.name} (${[priceWords(rule), ...(rules.some((other) => other !== rule && other.name === rule.name) ? [datesWords(rule)] : [])].join(", ")})`));
}

/** A rate on the list with dates still to come and in use, beside the others it
 *  can meet on them; null where the server cannot be told, and for any other rate. */
function stillToCome<T extends PricingRule>(rule: PricingRule, live: readonly T[], today: string): { readonly own: RateSpecificityFields; readonly others: readonly T[] } | null {
  if (!rule.isActive || (rule.validFrom === null && rule.validTo === null)) return null;
  if ((rule.validTo !== null && rule.validTo < today) || live.some((rate) => rate.replaces === undefined)) return null;
  const own = specificityOf(rule, rule.id);
  return { own, others: live.filter((other) => other.id !== rule.id && sameGroup(own, specificityOf(other, other.id))) };
}

/** What the list asks of a rate, or null where it is quiet: nobody has said
 *  what it is for, and it takes the place of several charges, or of one that is
 *  not known to have been on the list before it, or is in the way of what was
 *  said of another; or the one it was made for is not there on its dates. */
export function sayWhichWords(rule: DeskRule, live: readonly DeskRule[], today: string): string | null {
  if (rule.deletedAt !== null) return null;
  if ((rule.replaces ?? null) !== null) return chargeGoneWords(rule, live, today);
  const found = stillToCome(rule, live, today);
  if (found === null) return null;
  const { own, others } = found;
  const ahead = stretchesOf(own, others).filter(({ to }) => to === null || to >= today);
  const taken = chargesToChoose(own, others, today).filter((charge) => ahead.some(({ takesPlaceOf }) => takesPlaceOf.includes(charge)));
  if (taken.length > 1) return `It takes the place of ${String(taken.length)} charges: ${listed(taken)}. Say which one it is for.`;
  const [one] = taken;
  // What it was typed for cannot be a charge that nobody had typed yet; of two kept at one moment, nobody can tell.
  const [itsTime, ownTime] = [Date.parse(one?.createdAt ?? ""), Date.parse(rule.createdAt)];
  if (itsTime > ownTime) return `It takes the place of ${listed(taken)}, a charge added after it. Say which one it is for.`;
  return inTheWayWords(rule, others, today) ?? (itsTime === ownTime ? `It takes the place of ${listed(taken)}, a charge added at the same moment. Say which one it is for.` : null);
}

/** Where a rate of which nobody has said keeps a charge off the dates of one
 *  that was told what it is for: that answer does not hold until this one is given. */
function inTheWayWords(rule: DeskRule, others: readonly DeskRule[], today: string): string | null {
  const rates = listedRates([rule, ...others.filter((other) => other.isActive)]);
  const [own] = rates;
  if (own === undefined) return null;
  const found = piecesToCome(own, rates, today).flatMap(({ valid }) => keptOff(valid).filter(({ tell }) => tell === own)
    .map(({ rate, now }) => ({ off: rate.rule, answered: now.filter((one) => one.replaces?.kind === "rate" && !chargeIsGone(one, valid)).map((one) => one.rule) })))
    .filter(({ answered }) => answered.length > 0);
  if (found.length === 0) return null;
  const answered = others.filter((other) => found.some((one) => one.answered.includes(other)));
  const names = namesWords(answered.map(({ name }) => `“${name}”`));
  const off = others.filter((other) => found.some((one) => one.off === other));
  const what = off.length === 0 ? `${names} ${answered.length === 1 ? "takes" : "take"} its place`
    : `${namesWords(off.map(priced))} ${off.length === 1 ? "is" : "are"} off on the dates of ${names}`;
  return `Nobody has said which charge it is for, so ${what} too. Say which one it is for.`;
}

/** What the list asks of a rate whose own charge is not there on its dates. */
function chargeGoneWords(rule: PricingRule, live: readonly PricingRule[], today: string): string | null {
  const found = stillToCome(rule, live, today);
  const said = rule.replaces ?? null;
  if (found === null || said?.kind !== "rate") return null;
  const { own, others } = found;
  const gone = piecesToCome(own, listedRates(others.filter((other) => other.isActive)), today).map(({ valid }) => chargeIsGone(own, valid));
  if (!gone.includes(true)) return null;
  // Where it takes some other charge's place meanwhile.
  const lost = stretchesOf(own, others).filter(({ to, itsChargeIsGone }) => itsChargeIsGone && (to === null || to >= today));
  const named = live.find((other) => other.id === said.ruleId);
  const why = named === undefined ? null : whyRateCannotReplace(own, specificityOf(named, named.id));
  if (named !== undefined && why !== null && why !== "never_together") {
    return `“${named.name}”, the charge it was made for, ${TAKEN_BACK[why]}. Say which one it is for now.`;
  }
  if (named !== undefined && !named.isActive) {
    return lost.length === 0 ? null : `“${named.name}”, the charge it was made for, is not in use. Say which one it is for now.`;
  }
  if (!gone.includes(false)) return "The charge it was made for is no longer on the list on these dates. Say which one it is for now.";
  // A charge for more dates than the rate is missing at one end of its dates only.
  const [one] = lost;
  if (one === undefined) return null;
  const first = firstToCome(own, today);
  const from = one.from === null || (first !== null && one.from < first) ? first : one.from;
  return `${whenWords(from, lost[lost.length - 1]?.to ?? null)} the charge it was made for is not on the list. Give those dates a rate of their own, or say which one it is for now.`;
}

/** What a rate has been told, where that holds, and what is charged with it,
 *  for whoever reads it; nothing where nobody has said. */
function toldLines(rule: PricingRule, live: readonly PricingRule[], today: string): readonly RateLine[] {
  const found = stillToCome(rule, live, today);
  const said = rule.replaces ?? null;
  if (found === null || said === null) return [];
  const { own, others } = found;
  const pieces = piecesToCome(own, listedRates(others.filter((other) => other.isActive)), today);
  // A rate for fewer dates may take its place on some of them, or its charge may not be there.
  const holds = pieces.map(({ valid }) => {
    const replaced = rateReplacements<RateSpecificityFields>([own, ...valid]);
    return said.kind === "none" ? !replaced.has(own) : valid.some((one) => one.rule.id === said.ruleId && replaced.get(one)?.includes(own) === true);
  });
  const when = holds.every(Boolean) ? "on its dates" : "on some of its dates";
  const named = others.find((other) => said.kind === "rate" && other.id === said.ruleId);
  return [
    ...(holds.includes(true) ? [{ words: named === undefined ? `It takes no charge's place: it is added ${when}.` : `It takes the place of “${named.name}” ${when}.`, asks: false }] : []),
    ...chargedBesideLines(own, others, today),
  ];
}

/** What a rate's own panel says of the dates on which others are charged with
 *  it, or in its place: of one in use, and of the dates still to come. */
export function besideOthersWords(rule: DeskRule, live: readonly DeskRule[], today: string, setsPrices = true): readonly string[] {
  if (!rule.isActive || rule.deletedAt !== null) return [];
  const others = live.filter((other) => other.id !== rule.id);
  const own = specificityOf(rule, rule.id);
  return spoken([
    ...toldLines(rule, live, today), ...keepsOffLines(own, others, today), ...leftOffLines(own, others, today), ...madeForOthersLines(own, others, today),
  ], setsPrices);
}

/** Said before a change is saved: the rates that were made for this one and will
 *  not find it on their dates any more, and this one where it was made for a
 *  charge that it can no longer be for. The list will ask of each. */
export function leavesAskingLines(rule: PricingRule, body: CreatePricingRuleInput, others: readonly PricingRule[], today: string): readonly RateLine[] {
  const changed: PricingRule = { ...rule, ...specificityOf(body), id: rule.id, type: body.type, isActive: body.isActive !== false };
  const asks = (other: PricingRule, now: PricingRule): boolean => chargeGoneWords(other, [...others, now], today) !== null;
  const left = madeFor(rule, others, today).filter((other) => asks(other, changed) && !asks(other, rule));
  const own = specificityOf(changed, rule.id);
  const named = others.find(({ id }) => changed.replaces?.kind === "rate" && id === changed.replaces.ruleId);
  const why = named === undefined ? null : whyRateCannotReplace(own, specificityOf(named, named.id));
  return [
    ...(left.length === 0 ? [] : [{
      words: `${namesWords(left.map(({ name }) => `“${name}”`))} ${left.length === 1 ? "was" : "were"} made for this rate and will not find it on ${left.length === 1 ? "its" : "their"} dates: the list will ask which charge ${left.length === 1 ? "it is" : "they are"} for.${offMeanwhileWords(left.length, offMeanwhile(left, [...others, changed], today))}`,
      asks: true,
    }]),
    ...(named === undefined || why === null || !asks(changed, changed) ? [] : [{
      words: `“${named.name}”, the charge it was made for, ${TAKEN_BACK[why]}: the list will ask which charge it is for now.`, asks: true,
    }]),
  ];
}

/** The other charges that these rates keep off their dates, still to come, while
 *  the one each was made for is not there: nobody has said that they may. */
export function offMeanwhile<T extends PricingRule>(rates: readonly PricingRule[], live: readonly T[], today: string): readonly T[] {
  const stretches = rates.flatMap((rate) => {
    const found = stillToCome(rate, live, today);
    return found === null ? [] : stretchesOf(found.own, found.others);
  }).filter(({ to, itsChargeIsGone }) => itsChargeIsGone && (to === null || to >= today));
  return live.filter((other) => stretches.some(({ takesPlaceOf }) => takesPlaceOf.includes(other)));
}

/** The rates in use, with dates still to come, that say they were made for this one. */
export function madeFor<T extends PricingRule>(rule: PricingRule, live: readonly T[], today: string): readonly T[] {
  return live.filter((other) => other.replaces?.kind === "rate" && other.replaces.ruleId === rule.id && stillToCome(other, live, today) !== null);
}
