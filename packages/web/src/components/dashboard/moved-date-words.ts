import {
  eachDay, isOnOneOf, sameDays, type BookingMovedAgain, type BringAlongInput, type BroughtAlong, type DayLeftBehind, type HeldDays, type ProposalOutOfDate,
} from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { eventDateLong, venueCalendarDate } from "./enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// The words for a booking that was moved while its enquiry, its deal or a
// proposal its client has still says the day it left (T-948): said by the
// Diary as the move is made, and on the desks for as long as it is so.
// ---------------------------------------------------------------------------

/** "Saturday 13 March", with its year where the days said beside it are not all in one. */
export function dayWords(day: string, beside: readonly string[] = []): string {
  const long = eventDateLong(day);
  if (long === null) return day;
  return beside.some((other) => other.slice(0, 4) !== day.slice(0, 4)) ? long : long.replace(/ \d{4}$/u, "");
}

/** "13 March": the same without its weekday, for a button and for the day something was sent. */
function shortDay(day: string, beside: readonly string[]): string {
  return dayWords(day, beside).replace(/^\S+ /u, "");
}

function listed(parts: readonly string[]): string {
  if (parts.length < 3) return parts.join(" and ");
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1] ?? ""}`;
}

const isOneDay = ({ from, to }: HeldDays): boolean => from === to;

/** "Friday 12 March", "Friday 19 to Saturday 20 March", "Wednesday 31 March to Thursday 1 April". */
function rangeWords(held: HeldDays, beside: readonly string[]): string {
  const { from, to } = held;
  const around = [from, to, ...beside];
  if (isOneDay(held)) return dayWords(from, around);
  const first = dayWords(from, around);
  return `${from.slice(0, 7) === to.slice(0, 7) ? first.replace(/^(\S+ \d+) .*$/u, "$1") : first} to ${dayWords(to, around)}`;
}

/** Where a booking stands: "on Friday 12 March", or "from Friday 19 to Saturday 20 March". */
export function standsWords(held: HeldDays, beside: readonly string[] = []): string {
  return `${isOneDay(held) ? "on" : "from"} ${rangeWords(held, beside)}`;
}

/** What the hall is held for, by each booking of the event: "for Friday 12 March and Saturday 27 March", "from Friday 19 to Saturday 20 March". */
function heldForWords(heldOn: readonly HeldDays[], beside: readonly string[]): string {
  const around = [...beside, ...heldOn.flatMap(({ from, to }) => [from, to])];
  const allOfOneDay = heldOn.every(isOneDay);
  const said = heldOn.slice(0, heldOn.length > 3 ? 2 : 3)
    .map((held, index) => `${allOfOneDay && index > 0 ? "" : isOneDay(held) ? "for " : "from "}${rangeWords(held, around)}`);
  const more = heldOn.length - said.length;
  return listed(more > 0 ? [...said, `${String(more)} more ${allOfOneDay ? "days" : "bookings"}`] : said);
}

const ends = (heldOn: readonly HeldDays[]): string[] => heldOn.flatMap(({ from, to }) => [from, to]);

type Mark = Pick<ProposalOutOfDate, "madeFor" | "heldOn" | "takesFrom">;

/** "Made for Saturday 13 March. Its deal now says Sunday 14 March." What tells where the hall is held on the first day too. */
function saysAnotherWords({ madeFor, heldOn, takesFrom }: Mark): string | null {
  return takesFrom === null || !isOnOneOf(heldOn, madeFor) ? null
    : `Made for ${dayWords(madeFor, [takesFrom.day])}. Its ${takesFrom.record} now says ${dayWords(takesFrom.day, [madeFor])}.`;
}

/** The mark on a proposal: "Out of date: made for Saturday 13 March, the hall is held for Friday 12 March." */
export function outOfDateWords(mark: Mark): string {
  const { madeFor, heldOn } = mark;
  return saysAnotherWords(mark) ?? `Out of date: made for ${dayWords(madeFor, ends(heldOn))}, the hall is held ${heldForWords(heldOn, [madeFor])}.`;
}

/** Why a proposal that is with its client is written anew, for its history. */
export function writtenForWords(mark: Mark): string {
  const { madeFor, heldOn } = mark;
  return saysAnotherWords(mark) ?? `Made for ${dayWords(madeFor, ends(heldOn))}. The hall is held ${heldForWords(heldOn, [madeFor])} now.`;
}

/** The day that its deal (or its enquiry) says, which a version written now would be for. Null when there is nothing to say of it. */
export function takesDayWords({ madeFor, heldOn, takesFrom }: ProposalOutOfDate, writes: boolean): string | null {
  if (takesFrom === null) return writes ? "Neither its deal nor its enquiry has a date, so a version written now would have none." : null;
  const { record, day } = takesFrom;
  const said = dayWords(day, [madeFor, ...ends(heldOn)]);
  if (isOnOneOf(heldOn, day)) return writes ? `A version written now is for ${said}.` : null;
  // The version is right, and the mark has said already what the record says.
  if (isOnOneOf(heldOn, madeFor)) return writes ? `A version written now would be for ${said}, and no hall is held then.` : `No hall is held on ${said}.`;
  const its = `Its ${record} ${day === madeFor ? "still says" : "says"} ${said}`;
  return writes ? `${its}, so a version written now would be for that day${day === madeFor ? " too" : ""}.` : `${its}.`;
}

type Proposal = DayLeftBehind["proposals"][number];

function sentWords(sentAt: string | null, beside: readonly string[]): string | null {
  const day = sentAt === null ? null : venueCalendarDate(sentAt);
  return day === null ? null : shortDay(day, beside);
}

function proposalWords(proposal: Proposal): string {
  const sent = sentWords(proposal.sentAt, [proposal.madeFor]);
  const whose = proposal.clientName === null ? `the proposal “${proposal.title}”`
    : proposal.status === "accepted" ? `the proposal ${proposal.clientName} accepted` : `the proposal ${proposal.clientName} has`;
  return sent === null ? whose : `${whose} (sent ${sent})`;
}

function kindWords(count: number, one: string, many: string): readonly string[] {
  return count === 0 ? [] : [count === 1 ? `the ${one}` : `the ${String(count)} ${many}`];
}

/** "Still on Saturday 13 March: the enquiry, the deal, and the proposal Ailsa Grant has (sent 2 February)." One sentence for each day still said. */
export function stillOnWords({ held, enquiries, deals, proposals }: DayLeftBehind): string {
  const days = [...new Set([...enquiries, ...deals].map(({ day }) => day).concat(proposals.map(({ madeFor }) => madeFor)))].sort();
  return days.map((day) => {
    const named = [
      ...kindWords(enquiries.filter((enquiry) => enquiry.day === day).length, "enquiry", "enquiries"),
      ...kindWords(deals.filter((deal) => deal.day === day).length, "deal", "deals"),
      ...proposals.filter(({ madeFor }) => madeFor === day).map(proposalWords),
    ];
    return `Still on ${dayWords(day, [...days, held.from, held.to])}: ${listed(named)}.`;
  }).join(" ");
}

/** What can be brought along together: records that say the same day. */
export interface Offer extends Pick<BringAlongInput, "eventDays" | "from" | "enquiryIds" | "dealIds"> {
  /** Every day of the event, in order. One alone is offered; of several, the person says which it is. */
  readonly days: readonly string[];
}

/** One press on an offer: to that day. */
export function askedOf({ eventDays, from, enquiryIds, dealIds }: Offer, to: string): BringAlongInput {
  return { eventDays, from, to, enquiryIds, dealIds };
}

/** What can be brought along, of the records that are this person's to change. */
export function offersOf({ eventDays, enquiries, deals }: DayLeftBehind): readonly Offer[] {
  const days = eachDay(eventDays);
  const mine = [...enquiries, ...deals].filter(({ mayBring }) => mayBring);
  const idsOn = (rows: readonly { readonly id: string; readonly day: string; readonly mayBring: boolean }[], on: string): string[] =>
    rows.filter(({ day, mayBring }) => mayBring && day === on).map(({ id }) => id);
  return [...new Set(mine.map(({ day }) => day))].sort()
    .map((from) => ({ eventDays, from, days, enquiryIds: idsOn(enquiries, from), dealIds: idsOn(deals, from) }));
}

/** "Which day is it now?", and of which record where more than one is asked about. */
export function whichDayWords({ enquiryIds, dealIds }: Pick<Offer, "enquiryIds" | "dealIds">, alone = true): string {
  return alone ? "Which day is it now?" : `Which day is it now for ${recordsWords(enquiryIds.length, dealIds.length)}?`;
}

/** The day on its button, under that question. */
export function choiceWords(day: string, { from, days }: Pick<Offer, "from" | "days">): string {
  return dayWords(day, [from, ...days]);
}

/** The answer that the day the records say is right, and what is said once it has been given. */
export const RIGHT_AS_IT_IS = "It is right as it is";
export function staysWords({ enquiryIds, dealIds, from }: Pick<Offer, "enquiryIds" | "dealIds" | "from">): string {
  return `${upper(recordsWords(enquiryIds.length, dealIds.length))} ${enquiryIds.length + dealIds.length === 1 ? "stays" : "stay"} on ${dayWords(from)}.`;
}

function recordsWords(enquiries: number, deals: number): string {
  return listed([...kindWords(enquiries, "enquiry", "enquiries"), ...kindWords(deals, "deal", "deals")]);
}

/** "Bring the enquiry and the deal to 12 March". */
export function bringWords(offer: BringAlongInput): string {
  return `Bring ${recordsWords(offer.enquiryIds.length, offer.dealIds.length)} to ${shortDay(offer.to, [offer.from])}`;
}

/** The same while it is being done. */
export function bringingWords(offer: BringAlongInput): string {
  return `Bringing ${recordsWords(offer.enquiryIds.length, offer.dealIds.length)} to ${shortDay(offer.to, [offer.from])}`;
}

/**
 * Said before the press, for a version from before each kept its own day: its
 * client reads the day of its deal (or its enquiry) as that stands, so moving
 * that date changes what they read.
 */
export function showingWords(left: DayLeftBehind, offer: Offer): readonly string[] {
  return left.showing
    .filter(({ record, recordId }) => (record === "deal" ? offer.dealIds : offer.enquiryIds).includes(recordId))
    .map((proposal) => readsItsRecord(proposal, proposal.record, offer));
}

function readsItsRecord({ title, sentAt }: { readonly title: string; readonly sentAt: string | null }, record: "enquiry" | "deal", { from, days }: Offer): string {
  const sent = sentWords(sentAt, [from]);
  const [to] = days;
  const reads = to === undefined || days.length > 1 ? "the day you choose" : shortDay(to, [from]);
  return `The proposal ${sent === null ? `“${title}”` : `sent on ${sent}`} shows the ${record}’s date. If you move the ${record}, its client reads ${reads}.`;
}

/** The same beside the proposal itself. */
export function readsRecordWords(proposal: { readonly title: string; readonly sentAt: string | null }, offer: Offer): string {
  return readsItsRecord(proposal, offer.dealIds.length > 0 ? "deal" : "enquiry", offer);
}

const upper = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/** One record of several by its name, so that the person knows which was left. */
function whichWords(record: "enquiry" | "deal", id: string, asked: BringAlongInput, named: DayLeftBehind | null): string {
  if ((record === "deal" ? asked.dealIds : asked.enquiryIds).length === 1) return `The ${record}`;
  const name = record === "deal" ? named?.deals.find((deal) => deal.id === id)?.title : named?.enquiries.find((enquiry) => enquiry.id === id)?.name;
  return name === undefined || name.trim() === "" ? `One ${record}` : `The ${record} “${name}”`;
}

/** What a press did: what is on the new day now, and what was left as it is and why, each in a sentence.
 *  `named`: what was left behind before it, which has their names. */
export function broughtWords(
  { brought, left }: Pick<BroughtAlong, "brought" | "left">, asked: BringAlongInput, named: DayLeftBehind | null = null,
): readonly string[] {
  const done = brought.enquiryIds.length + brought.dealIds.length;
  const beside = [asked.from, asked.to];
  const said = done === 0 ? []
    : [`${upper(recordsWords(brought.enquiryIds.length, brought.dealIds.length))} ${done === 1 ? "is" : "are"} now on ${dayWords(asked.to, beside)}.`];
  for (const { record, id, why, date } of left) {
    const reason = why === "not_open" ? `it is no longer an open ${record} of this event`
      : why === "not_allowed" ? "its date is for the venue’s office to change"
        : date === null ? "it has no date" : `its date has been changed to ${dayWords(date, beside)} since`;
    said.push(`${whichWords(record, id, asked, named)} was left as it is: ${reason}.`);
  }
  return said;
}

/** A press refused before anything was changed. */
export function notBroughtWords(caught: unknown): string {
  const status = caught instanceof ApiError ? caught.status : 0;
  if (status === 401) return "You have been signed out, so nothing was changed. Sign in again, then press once more.";
  if (status === 403) return "These dates are not for your account to change, so nothing was changed.";
  if (status === 404) return "This booking could not be found, so nothing was changed. Refresh the page and look again.";
  return "The dates could not be changed just now, so nothing was changed. Press again in a moment.";
}

/** A press that nobody answered. */
export const BROUGHT_UNHEARD = "No answer came back, so it is not known whether the dates were changed. Press again: they are changed once, however often you press.";

/** Nothing was brought along, because the event is not on those days any more. `was`: where this page had the booking itself. */
export function movedAgainWords({ held }: BookingMovedAgain, was: HeldDays | null, asked: BringAlongInput): string {
  if (held === null) return "This booking no longer holds a day, so nothing was changed.";
  return was !== null && sameDays(held, was)
    ? "The days of this event have changed since, so nothing was changed."
    : `This booking has been moved again and is now ${standsWords(held, [asked.from])}, so nothing was changed.`;
}
