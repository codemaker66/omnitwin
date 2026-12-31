import type { BringAlongInput, BroughtAlong, DayLeftBehind, ProposalOutOfDate } from "@omnitwin/types";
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

/** The mark on a proposal: "Out of date: made for Saturday 13 March, the hall is held for Friday 12 March." */
export function outOfDateWords({ madeFor, heldOn }: Pick<ProposalOutOfDate, "madeFor" | "heldOn">): string {
  const held = heldOn.slice(0, heldOn.length > 3 ? 2 : 3).map((day) => dayWords(day, [madeFor, ...heldOn]));
  const more = heldOn.length - held.length;
  return `Out of date: made for ${dayWords(madeFor, heldOn)}, the hall is held for ${listed(more > 0 ? [...held, `${String(more)} more days`] : held)}.`;
}

/** Why a proposal that is with its client is written anew, for its history. */
export function writtenForWords({ madeFor, heldOn }: Pick<ProposalOutOfDate, "madeFor" | "heldOn">): string {
  return `Made for ${dayWords(madeFor, heldOn)}. The hall is held for ${listed(heldOn.map((day) => dayWords(day, [madeFor, ...heldOn])))} now.`;
}

/** The day that its deal (or its enquiry) says, which a version written now would be for. Null when there is nothing to say of it. */
export function takesDayWords({ madeFor, heldOn, takesFrom }: ProposalOutOfDate, writes: boolean): string | null {
  if (takesFrom === null) return writes ? "Neither its deal nor its enquiry has a date, so a version written now would have none." : null;
  const { record, day } = takesFrom;
  const said = dayWords(day, [madeFor, ...heldOn]);
  if (heldOn.includes(day)) return writes ? `A version written now is for ${said}.` : null;
  const its = `Its ${record} ${day === madeFor ? "still says" : "says"} ${said}`;
  return writes ? `${its}, so a version written now would be for that day${day === madeFor ? " too" : ""}.` : `${its}.`;
}

type Proposal = DayLeftBehind["proposals"][number];

function sentWords(sentAt: string | null, beside: readonly string[]): string | null {
  const day = sentAt === null ? null : venueCalendarDate(sentAt);
  return day === null ? null : shortDay(day, beside);
}

function proposalWords(proposal: Proposal, left: DayLeftBehind): string {
  const sent = sentWords(proposal.sentAt, [left.from]);
  const whose = proposal.clientName === null ? `the proposal “${proposal.title}”`
    : proposal.status === "accepted" ? `the proposal ${proposal.clientName} accepted` : `the proposal ${proposal.clientName} has`;
  return sent === null ? whose : `${whose} (sent ${sent})`;
}

function kindWords(count: number, one: string, many: string): readonly string[] {
  return count === 0 ? [] : [count === 1 ? `the ${one}` : `the ${String(count)} ${many}`];
}

/** "Still on Saturday 13 March: the enquiry, the deal, and the proposal Ailsa Grant has (sent 2 February)." */
export function stillOnWords(left: DayLeftBehind): string {
  const named = [
    ...kindWords(left.enquiries.length, "enquiry", "enquiries"),
    ...kindWords(left.deals.length, "deal", "deals"),
    ...left.proposals.map((proposal) => proposalWords(proposal, left)),
  ];
  return `Still on ${dayWords(left.from, [left.to])}: ${listed(named)}.`;
}

/** What one press would bring along: the records that are this person's to change. Null when there are none. */
export function offerOf(left: DayLeftBehind): BringAlongInput | null {
  const mine = (records: readonly { readonly id: string; readonly mayBring: boolean }[]): string[] =>
    records.filter((record) => record.mayBring).map((record) => record.id);
  const offer = { from: left.from, to: left.to, enquiryIds: mine(left.enquiries), dealIds: mine(left.deals) };
  return offer.enquiryIds.length + offer.dealIds.length === 0 ? null : offer;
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
export function showingWords(left: DayLeftBehind, offer: BringAlongInput): readonly string[] {
  return left.showing
    .filter(({ record, recordId }) => (record === "deal" ? offer.dealIds : offer.enquiryIds).includes(recordId))
    .map((proposal) => readsItsRecord(proposal, proposal.record, left));
}

function readsItsRecord({ title, sentAt }: { readonly title: string; readonly sentAt: string | null }, record: "enquiry" | "deal", { from, to }: Pick<BringAlongInput, "from" | "to">): string {
  const sent = sentWords(sentAt, [from]);
  return `The proposal ${sent === null ? `“${title}”` : `sent on ${sent}`} shows the ${record}’s date. If you move the ${record}, its client reads ${shortDay(to, [from])}.`;
}

/** The same beside the proposal itself. */
export function readsRecordWords(proposal: { readonly title: string; readonly sentAt: string | null }, offer: BringAlongInput): string {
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

/** Nothing was brought along, because the booking does not stand on that day any more. */
export function movedAgainWords(day: string | null, asked: BringAlongInput): string {
  if (day === null) return "This booking no longer holds a day, so nothing was changed.";
  return day === asked.to
    ? `Another booking of this event stands on ${dayWords(asked.from, [asked.to])}, so nothing was changed.`
    : `This booking has been moved again, to ${dayWords(day, [asked.from])}, so nothing was changed.`;
}
