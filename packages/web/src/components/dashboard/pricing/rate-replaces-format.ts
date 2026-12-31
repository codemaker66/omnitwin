import { chargesOf, standingRates, whyRateCannotReplace, type RateReplacesRefusal, type RateSpecificityFields } from "@omnitwin/types";
import type { CreatePricingRuleInput } from "../../../api/pricing.js";
import type { DeskRule } from "../../../api/pricing-desk.js";
import {
  chargeIsGone, chargedBesideWords, datesWords, firstToCome, leftOffByWords, listedRates, madeForOthersWords, piecesOf, priceWords, readDraft, sameGroup,
  specificityOf, stretchesOf, whenWords,
  type ListedRate, type RateDraft, type SayItAt,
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
}

/** The charges that a rate could be made for: of the rates for more dates than
 *  it, of its room, time and way of charging, those charged on its dates still
 *  to come. One that only stands in for another of them there is left out,
 *  since a rate made for that other takes its place too. */
export function chargesToChoose(own: RateSpecificityFields, others: readonly DeskRule[], today: string): readonly DeskRule[] {
  const wider = listedRates(others.filter((rule) => rule.isActive)).filter((rate) => whyRateCannotReplace(own, rate) === null);
  const charged = new Set<ListedRate>();
  const standsInFor = new Map<ListedRate, Set<ListedRate>>();
  for (const { valid } of piecesOf(firstToCome(own, today), own.validTo, wider)) {
    for (const rate of standingRates(valid)) charged.add(rate);
    for (const [rate, belongs] of chargesOf(valid)) standsInFor.set(rate, new Set([...standsInFor.get(rate) ?? [], ...belongs]));
  }
  const choices = [...charged].filter((rate) => {
    const [one, ...more] = standsInFor.get(rate) ?? [];
    return one === undefined || one === rate || more.length > 0 || !charged.has(one);
  }).map(({ rule }) => rule);
  return others.filter((rule) => choices.includes(rule));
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
    return { choices: others.filter((one) => one.id === draft.replaces || charges.includes(one)), chosen: draft.replaces, said: null, needed: false };
  }
  if (charges.length === 0 && back === null) return null;
  // Neither the only one there is nor another than was chosen is taken for the
  // answer: what the rate is for may not be on the list yet.
  return { choices: charges, chosen: "", said: back, needed: charges.length > 0 && draft.isActive };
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

function listed(rules: readonly DeskRule[]): string {
  // Two of one name are told apart by their dates.
  const names = rules.map((rule) => rules.some((other) => other !== rule && other.name === rule.name) ? `${rule.name} (${datesWords(rule)})` : rule.name);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""}`;
}

/** A rate with dates still to come and in use, beside the others it can meet
 *  on them; null where the server cannot be told, and for any other rate. */
function stillToCome(rule: DeskRule, live: readonly DeskRule[], today: string): { readonly own: RateSpecificityFields; readonly others: readonly DeskRule[] } | null {
  if (!rule.isActive || rule.deletedAt !== null || (rule.validFrom === null && rule.validTo === null)) return null;
  if ((rule.validTo !== null && rule.validTo < today) || live.some((rate) => rate.replaces === undefined)) return null;
  const own = specificityOf(rule, rule.id);
  return { own, others: live.filter((other) => other.id !== rule.id && sameGroup(own, specificityOf(other, other.id))) };
}

/** What the list asks of a rate, or null where it is quiet: nobody has said
 *  what it is for, and it takes the place of several charges or of one that came
 *  onto the list after it; or the one it was made for is not there on its dates. */
export function sayWhichWords(rule: DeskRule, live: readonly DeskRule[], today: string): string | null {
  const found = stillToCome(rule, live, today);
  const said = rule.replaces ?? null;
  if (found === null || said?.kind === "none") return null;
  const { own, others } = found;
  const ahead = stretchesOf(own, others).filter(({ to }) => to === null || to >= today);
  if (said === null) {
    const taken = chargesToChoose(own, others, today).filter((charge) => ahead.some(({ takesPlaceOf }) => takesPlaceOf.includes(charge)));
    const [one] = taken;
    // What it was typed for cannot be a charge that nobody had typed yet.
    if (one !== undefined && taken.length === 1 && Date.parse(one.createdAt) > Date.parse(rule.createdAt)) {
      return `It takes the place of ${listed(taken)}, a charge added after it. Say which one it is for.`;
    }
    return taken.length < 2 ? null : `It takes the place of ${String(taken.length)} charges: ${listed(taken)}. Say which one it is for.`;
  }
  const first = firstToCome(own, today);
  const gone = piecesOf(first, own.validTo, listedRates(others.filter((other) => other.isActive))).map(({ valid }) => chargeIsGone(own, valid));
  if (!gone.includes(true)) return null;
  // Where it takes some other charge's place meanwhile.
  const lost = ahead.filter(({ itsChargeIsGone }) => itsChargeIsGone);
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
  const from = one.from === null || (first !== null && one.from < first) ? first : one.from;
  return `${whenWords(from, lost[lost.length - 1]?.to ?? null)} the charge it was made for is not on the list. Give those dates a rate of their own, or say which one it is for now.`;
}

/** What a rate has been told, and what is charged with it, for whoever reads
 *  it; nothing where nobody has said, or where it does not hold on every date
 *  still to come. */
function toldWords(rule: DeskRule, live: readonly DeskRule[], today: string): readonly string[] {
  const found = stillToCome(rule, live, today);
  const said = rule.replaces ?? null;
  if (found === null || said === null) return [];
  const { own, others } = found;
  const beside = chargedBesideWords(own, others, today);
  if (said.kind === "none") return ["It takes no charge's place: it is added on its dates.", ...beside];
  const named = others.find((other) => other.id === said.ruleId);
  const pieces = piecesOf(firstToCome(own, today), own.validTo, listedRates(others.filter((other) => other.isActive)));
  return named === undefined || pieces.some(({ valid }) => chargeIsGone(own, valid)) ? [] : [`It takes the place of “${named.name}” on its dates.`, ...beside];
}

/** What a rate's own panel says of the dates on which others are charged with
 *  it, or in its place: of one in use, and of the dates still to come. */
export function besideOthersWords(rule: DeskRule, live: readonly DeskRule[], today: string, at: SayItAt = "here"): readonly string[] {
  if (!rule.isActive || rule.deletedAt !== null) return [];
  const others = live.filter((other) => other.id !== rule.id);
  const own = specificityOf(rule, rule.id);
  return [...toldWords(rule, live, today), ...leftOffByWords(own, others, today, at), ...madeForOthersWords(own, others, today, at)];
}

/** Said before a change is saved: the rates that were made for this one and will
 *  not find it on their dates any more, of which the list will ask. */
export function leavesAskingWords(rule: DeskRule, body: CreatePricingRuleInput, others: readonly DeskRule[], today: string): readonly string[] {
  const changed: DeskRule = { ...rule, ...specificityOf(body), id: rule.id, type: body.type, isActive: body.isActive !== false };
  const asks = (other: DeskRule, now: DeskRule): boolean => sayWhichWords(other, [...others, now], today) !== null;
  return madeFor(rule, others, today).filter((other) => asks(other, changed) && !asks(other, rule))
    .map(({ name }) => `“${name}” was made for this rate and will not find it on its dates: the list will ask which charge it is for.`);
}

/** The rates in use, with dates still to come, that say they were made for this one. */
export function madeFor(rule: DeskRule, live: readonly DeskRule[], today: string): readonly DeskRule[] {
  return live.filter((other) => other.replaces?.kind === "rate" && other.replaces.ruleId === rule.id && stillToCome(other, live, today) !== null);
}
