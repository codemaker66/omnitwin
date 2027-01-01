import { archivedUnsignedNote, archivedUnsignedVersionIn, colleagueName, occasionLabel, PAYMENT_IN_FULL, type AcceptedDue, type DepositDue, type DeskAgreement, type DeskDeposit, type PricingType, type ProposalFacts, type ProposalNextVersion, type ProposalVersionPayload, type VatTreatment } from "@omnitwin/types";
import type { DeskProposal, ProposalDeskGroup, ProposalHistoryEntry } from "../../../api/proposals.js";
import { signedByHandWords } from "../../../lib/agreement-words.js";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { statedGuestCount } from "../../../lib/stated-guest-count.js";
import { documentFacts, type StandingAcceptance } from "../../proposal/proposal-document-format.js";
import { acceptedAsOf, awaitsYes, type PaymentsAsOf } from "../../proposal/schedule-words.js";
import { proposalStatusWords } from "../clients/clients-desk-format.js";
import { relativeAge, venueCalendarDate, venueMoment, type SummaryPart } from "../enquiries/enquiry-desk-format.js";
import { acceptedByVenueWords } from "./acceptance-format.js";
import { otherwiseStated, vatNotCarried, type QuoteReading } from "./composer-vat.js";
import { paymentsOf, samePayments, type PaymentRow } from "./payments-draft.js";
import { hourlyWords, readQuoteLines, type QuoteLineRead } from "./quote-lines.js";
import { rowDue, rowFirstDue } from "./standing-format.js";

// ---------------------------------------------------------------------------
// The Proposals desk's words (roadmap X1): the groups a booker works in, what
// each row says about when it last moved, the opening sentence, where a new
// version starts from and what it changes, and the proposal's history told
// as what happened rather than as status codes.
// ---------------------------------------------------------------------------

/** What the list shows: a group, every proposal, the accepted ones with no
 *  whole deposit on record (one asked for and still to come, or none asked for
 *  here and no payment written down), or the accepted ones whose agreement
 *  nobody has signed. */
export type ProposalFilter = ProposalDeskGroup | "all" | MissingFilter;
/** The two that list what an accepted proposal still lacks, beside its group. */
export type MissingFilter = "agreement_unsigned" | "deposit_to_come";

export function isMissingFilter(filter: ProposalFilter): filter is MissingFilter {
  return filter === "agreement_unsigned" || filter === "deposit_to_come";
}

/** What a filter asks the API for. */
export function filterQuery(filter: ProposalFilter): { readonly group?: ProposalDeskGroup; readonly deposit?: "to_come"; readonly agreement?: "unsigned" } {
  if (filter === "all") return {};
  if (filter === "agreement_unsigned") return { agreement: "unsigned" };
  return filter === "deposit_to_come" ? { deposit: "to_come" } : { group: filter };
}

/** What the list says when a filter finds none. */
export function emptyFilterWords(filter: ProposalFilter): { readonly title: string; readonly hint: string } {
  if (filter === "all") return { title: "No proposals yet", hint: "A proposal is drafted from a deal in the pipeline, or with New proposal." };
  if (filter === "agreement_unsigned") {
    return { title: "No agreement is waiting to be signed", hint: "Each agreement prepared for an accepted proposal is signed. Choose All to see every proposal." };
  }
  if (filter === "deposit_to_come") {
    return { title: "No deposit is missing", hint: "Each accepted proposal has had its deposit, or a payment, on record, or none is due. Choose All to see every proposal." };
  }
  return { title: `Nothing under ${groupWords(filter)}`, hint: "Choose All to see every proposal." };
}

/** Each group's statuses, as the API groups them (GET /proposals/desk). */
export const GROUP_STATUSES: Readonly<Record<ProposalDeskGroup, readonly string[]>> = {
  waiting: ["changes_requested"],
  drafts: ["draft"],
  with_client: ["sent"],
  accepted: ["accepted"],
  closed: ["declined", "withdrawn", "expired", "archived"],
};

export const GROUP_ORDER: readonly ProposalDeskGroup[] = ["waiting", "drafts", "with_client", "accepted", "closed"];

const GROUP_WORDS: Readonly<Record<ProposalDeskGroup, string>> = {
  waiting: "Waiting on you",
  drafts: "Drafts",
  with_client: "With the client",
  accepted: "Accepted",
  closed: "Closed",
};

export function groupWords(group: ProposalDeskGroup): string {
  return GROUP_WORDS[group];
}

export function groupOf(status: string): ProposalDeskGroup {
  return GROUP_ORDER.find((group) => GROUP_STATUSES[group].includes(status)) ?? "closed";
}

/** Copper for what the client sent back, amber for a draft in hand, sage for
 *  accepted, brick for what is closed; with the client is quiet. */
export type ProposalTone = "new" | "review" | "withdrawn" | "approved" | "declined";

const GROUP_TONES: Readonly<Record<ProposalDeskGroup, ProposalTone>> = {
  waiting: "new",
  drafts: "review",
  with_client: "withdrawn",
  accepted: "approved",
  closed: "declined",
};

export function groupTone(group: ProposalDeskGroup): ProposalTone {
  return GROUP_TONES[group];
}

export function proposalTone(status: string): ProposalTone {
  if (status === "declined") return "declined";
  if (status === "withdrawn" || status === "expired" || status === "archived") return "withdrawn";
  return GROUP_TONES[groupOf(status)];
}

export { proposalStatusWords };

export interface ProposalGroup {
  readonly key: ProposalDeskGroup;
  readonly label: string;
  readonly rows: readonly DeskProposal[];
}

/** The rows under their groups, in the order a booker works them, keeping
 *  each group's own order (the API's: most recently changed first). */
export function groupRows(rows: readonly DeskProposal[]): readonly ProposalGroup[] {
  return GROUP_ORDER
    .map((key) => ({ key, label: GROUP_WORDS[key], rows: rows.filter((row) => groupOf(row.status) === key) }))
    .filter((group) => group.rows.length > 0);
}

function money(minor: number, currency: string): string {
  return formatMinorAsCurrency(minor, currency).replace(/\.00$/u, "");
}

/** Who a proposal is for, to be found by: their name, or the number somebody who gave none is filed under. Null for nobody. */
export function filedUnder(row: Pick<DeskProposal, "clientFiledUnder" | "clientName">): string | null {
  return row.clientFiledUnder ?? row.clientName;
}

/** "160 guests", and "160 guests, 140 guaranteed" once the client guarantees a number. */
function rowGuests(row: DeskProposal): string | null {
  const guaranteed = row.guestsGuaranteed ?? null;
  const expected = statedGuestCount(row.guestCount);
  const guests = (count: number): string => `${count.toLocaleString("en-GB")} ${count === 1 ? "guest" : "guests"}`;
  if (guaranteed === null) return expected === null ? null : guests(expected);
  return expected === null || expected === guaranteed
    ? `${guests(guaranteed)} guaranteed`
    : `${guests(expected)}, ${guaranteed.toLocaleString("en-GB")} guaranteed`;
}

/** "£1,330", and "£1,330, VAT not stated" where the venue is registered for VAT and the version says nothing of it. */
export function latestTotalWords(row: Pick<DeskProposal, "latestTotalMinor" | "latestCurrency"> & Partial<Pick<DeskProposal, "latestVatUnstated">>): string | null {
  if (row.latestTotalMinor === null) return null;
  return `${money(row.latestTotalMinor, row.latestCurrency ?? "GBP")}${(row.latestVatUnstated ?? null) === null ? "" : ", VAT not stated"}`;
}

/** "Ailsa Henderson · Wedding · 160 guests · £18,400" as its parts, and where an accepted one's agreement stands. */
export function rowDetails(row: DeskProposal): string[] {
  return [
    filedUnder(row),
    occasionLabel(row.eventType),
    rowGuests(row),
    latestTotalWords(row),
    rowAgreement(row.agreement ?? null),
  ].filter((part): part is string => part !== null);
}

/** The money of an accepted one, which has a line of its own and is never cut: its deposit, what is due after it, and what is on its way for that. */
export function rowMoney({ deposit = null }: Pick<DeskProposal, "deposit">): string[] {
  const onItsWay = deposit?.onItsWayMinor === undefined ? null : onItsWayWords(money(deposit.onItsWayMinor, deposit.currency));
  return [rowDeposit(deposit), rowDue(deposit), onItsWay].filter((part): part is string => part !== null);
}

const onItsWayWords = (amount: string): string => `${amount} bank payment on its way`;

/** Where an accepted proposal's agreement stands, in a few words, and why
 *  there is none; null where the list does not say, or says it in a way this
 *  page does not know. */
export function rowAgreement(agreement: DeskAgreement | null): string | null {
  if (agreement === null) return null;
  switch (agreement.state) {
    case "not_prepared":
      switch (agreement.why) {
        // Nothing was priced, so there is no agreement to miss.
        case "no_price": return null;
        case "no_terms": return "no agreement prepared, the venue keeps no terms";
        case "older_version": return "agreement prepared for an earlier version only";
        default: return "no agreement prepared yet";
      }
    case "to_sign": return agreement.onLink ? "agreement waiting for the client" : "agreement not signed, no email for a link";
    case "signed": return "agreement signed on their link";
    case "recorded": {
      const how = signedByHandWords(agreement.how);
      return how === null ? "agreement signed, recorded here" : `agreement signed ${how}, recorded here`;
    }
    default: return null;
  }
}

/** Whether a signature can be written down on it now: an agreement is there, and nobody has signed. */
export function awaitsSignature(row: Pick<DeskProposal, "agreement">): boolean {
  return row.agreement?.state === "to_sign";
}

/** Where an accepted proposal's deposit stands, in a few words; null where the
 *  list does not say, or says it in a way this page does not know. */
export function rowDeposit(deposit: DeskDeposit | null): string | null {
  if (deposit === null) return null;
  const held = money(deposit.heldMinor, deposit.currency);
  if (deposit.state === "not_asked") return deposit.heldMinor > 0 ? `${held} received` : deposit.noneAgreed === true ? "no deposit agreed" : "no deposit held";
  if (deposit.amountMinor === null) return null;
  const amount = money(deposit.amountMinor, deposit.currency);
  // The one payment that is all of it is called what the panel calls it.
  const inFull = deposit.first?.name === PAYMENT_IN_FULL;
  const what = inFull ? "payment in full" : "deposit";
  switch (deposit.state) {
    case "requested": {
      const due = rowFirstDue(deposit);
      if (deposit.heldMinor <= 0) return `${amount} ${what}${due ?? " due"}`;
      const received = `${held} of ${amount} ${what} received`;
      return due === null ? received : `${received}, ${money(deposit.amountMinor - deposit.heldMinor, deposit.currency)}${due}`;
    }
    case "processing": return onItsWayWords(amount);
    case "mismatch": return "deposit paid does not match";
    case "paid": return inFull ? `${amount} paid in full` : `${amount} deposit paid`;
    case "partially_refunded": return "deposit paid, part given back";
    case "refunded": return "deposit given back";
    default: return null;
  }
}

/** Whether a payment can be written down against it now: asked for or never
 *  asked for, and none on its way that the page would have to wait for. */
export function awaitsRecord(row: Pick<DeskProposal, "deposit">): boolean {
  const deposit = row.deposit ?? null;
  return deposit !== null && deposit.toCome && (deposit.state === "requested" || deposit.state === "not_asked");
}

/** Whether the client's link has been opened since the proposal was last
 *  sent: "opened yesterday", "not opened yet". A link can be opened by anyone
 *  it reaches, so this says the link was opened, never who opened it. */
export function linkOpenedWords(linkOpenedAt: string | null, nowMs: number): string {
  const at = linkOpenedAt ?? null;
  if (at === null) return "not opened yet";
  const age = relativeAge(at, nowMs);
  return age === null ? "opened" : `opened ${age}`;
}

/** The panel's sentence for the same: "The link was last opened Tue 29 Sep,
 *  14:10." With no link made nothing records opens; the older share code
 *  records none. */
export function linkOpenedSentence(linkOpenedAt: string | null, hasLink = true): string {
  if (!hasLink) return "It has no link that records being opened. Issue a new link if the client needs one.";
  const at = (linkOpenedAt ?? null) === null ? null : venueMoment(linkOpenedAt ?? "");
  return at === null ? "The link has not been opened since it was sent." : `The link was last opened ${at}.`;
}

type LayoutFields = Pick<DeskProposal, "configurationId" | "layoutRoomName" | "layoutFromEnquiry">;

/** The layout a proposal carries, as its panel names it: the client's own
 *  from their enquiry and its room, another layout's room, one removed, or
 *  none. Nothing when the API does not say, so nothing untrue is shown. Once
 *  it is with the client, a removed layout is not said: the version they were
 *  sent keeps its drawing. */
export function layoutFact(proposal: LayoutFields, inHand = true): { readonly words: string; readonly muted: boolean } | null {
  if (proposal.layoutRoomName === undefined) return null;
  if (proposal.configurationId === null) return { words: "None", muted: true };
  if (proposal.layoutRoomName === null) return inHand ? { words: "Removed", muted: true } : null;
  return {
    words: proposal.layoutFromEnquiry === true ? `Their own, ${proposal.layoutRoomName}` : proposal.layoutRoomName,
    muted: false,
  };
}

/** What staff may do with a proposal's layout while it is in hand (A10): leave
 *  the client's own out of the versions saved from now, or include it (put it
 *  back, or add it where it never was). Only
 *  their enquiry's own layout, and only while the API names it (live, in a
 *  live room, with the proposal's links agreeing), so whatever is done here
 *  can be undone here and the server takes it. */
export interface LayoutChoice {
  readonly change: "leave_out" | "take_back";
  readonly label: string;
  /** The room of their layout. */
  readonly room: string;
  /** What the proposal carries once it is done: none, or their layout. */
  readonly configurationId: string | null;
}

export function layoutChoice(proposal: Pick<DeskProposal, "configurationId" | "enquiryLayoutId" | "enquiryLayoutRoomName">): LayoutChoice | null {
  const theirs = proposal.enquiryLayoutId ?? null;
  const room = proposal.enquiryLayoutRoomName ?? null;
  if (theirs === null || room === null) return null;
  if (proposal.configurationId === theirs) return { change: "leave_out", label: "Leave their layout out", room, configurationId: null };
  if (proposal.configurationId === null) return { change: "take_back", label: `Include their ${room} layout`, room, configurationId: theirs };
  return null;
}

/** What Send would still share after the choice made (A10), from the check of
 *  what a version saved now would change against the saved one: the saved
 *  version still shows their layout once it is left out, or shows none once
 *  it is included. Nothing while no check is made for the saved version, or
 *  when the client would see no difference (their layout has nothing placed). */
export function savedLayoutWords(choice: LayoutChoice | null, check: Pick<ProposalNextVersion, "basedOn" | "layout"> | null,
  currentVersion: number): string | null {
  if (choice === null || check === null || check.basedOn !== currentVersion) return null;
  const saved = String(check.basedOn);
  const next = String(check.basedOn + 1);
  if (choice.change === "take_back" && check.layout === "removed") {
    return `Version ${saved}, the one Send shares, still shows their layout. Save version ${next} to send it without.`;
  }
  if (choice.change === "leave_out" && check.layout === "added") {
    return `Version ${saved}, the one Send shares, shows no layout. Save version ${next} to include theirs.`;
  }
  return null;
}

/** What the composer says of the layout a version will carry, only while
 *  there is one to take. It promises no drawing: a layout with nothing
 *  placed has none. Preview shows only a saved version, so it is offered for
 *  this one once it is saved. */
export function composerLayoutLine(proposal: LayoutFields): string | null {
  if (proposal.configurationId === null || proposal.layoutRoomName === undefined || proposal.layoutRoomName === null) return null;
  const whose = proposal.layoutFromEnquiry === true ? "Their layout" : "The layout";
  return `${whose} is taken as it stands when you save. Once the version is saved, Preview as the client shows it as they will see it.`;
}

type LinkCounts = Partial<Pick<DeskProposal, "openLinks" | "closedLinks">>;

/** Whether links to it were closed and none opens now. An API that does not
 *  count them says nothing of it. */
export function linksClosed(row: LinkCounts): boolean {
  return row.openLinks === 0 && (row.closedLinks ?? 0) > 0;
}

/** The statuses a client's link can be made in. An accepted proposal is signed
 *  and its deposit paid on the client's link, and a link is never shown twice,
 *  so a client who has lost theirs needs another. */
const LINKABLE: readonly string[] = ["draft", "changes_requested", "sent", "accepted"];

/** Whether a client's link to it can be made here, as it stands. */
export function linkCanBeMade(row: Pick<DeskProposal, "status" | "currentVersion">): boolean {
  return LINKABLE.includes(row.status) && row.currentVersion >= 1;
}

/** Said wherever the desk would speak of what the client does on their link and every one is closed (`linksClosed`). */
export const NO_LINK_OPENS = "The client has no link that opens.";

/** The same, with the way on where a new link can be made: "… Issue a new one so that they can sign." */
export function issueOneTo(does: string): string {
  return `${NO_LINK_OPENS} Issue a new one so that they can ${does}.`;
}

/** What the client's link shows of something, as a sentence with a space after it: of a new one where every link is
 *  closed, and nothing where none can be made any more. */
export function linkShows(row: Pick<DeskProposal, "status" | "currentVersion"> & LinkCounts, what: string): string {
  if (!linksClosed(row)) return `The client’s link ${what}. `;
  return linkCanBeMade(row) ? `The client has no link that opens; a new one ${what}. ` : "";
}

/** What the client reads on their link beside the proposal: null for what has not been read here. */
export interface BehindTheLinks {
  readonly agreement: boolean | null;
  readonly payments: boolean | null;
}

/** Asked before its links are closed: until when nobody can open it by one, or that it is for good, with what the
 *  client can no longer read then. `behind` null: neither hangs on a proposal that stands so. */
export function closeLinksQuestion(row: Pick<DeskProposal, "status" | "currentVersion">, behind: BehindTheLinks | null): string {
  const nobody = "Nobody can open this proposal by a link you have sent, the client included,";
  if (linkCanBeMade(row)) return `${nobody} until you send a new one.`;
  const forGood = `${nobody} and no new link can be made for it.`;
  if (behind === null) return forGood;
  const { agreement, payments } = behind;
  if (agreement === null || payments === null) return `${forGood} If an agreement or a payment stands on it, the client can no longer read it there.`;
  if (!agreement && !payments) return forGood;
  return `${forGood} The client can no longer read ${agreement ? payments ? "the agreement or their payments" : "the agreement" : "their payments"} there.`;
}

/** Said once they are closed, in the place of the button that did it. */
export function linksClosedWords(row: Pick<DeskProposal, "status" | "currentVersion">): string {
  return linkCanBeMade(row) ? "The links sent so far are closed, so nobody can open this proposal by one. Issue a new link if the client should read it."
    : "The links sent so far are closed, so nobody can open this proposal by one, and no new link can be made for it.";
}

/** What becomes of the links made before when another is made: a closed one
 *  stays closed. `keep` says it of links none of which was closed. */
function earlierLinks(row: LinkCounts, keep: string, does: string): string {
  if ((row.closedLinks ?? 0) === 0) return `${keep} ${does}.`;
  return linksClosed(row) ? "The links closed before stay closed." : `Links made since the others were closed ${does}.`;
}

/** Which version the client's link shows, beside the latest saved: "; the
 *  client's link shows version 2", or that a closed link showed it. */
export function linkVersionWords(row: Pick<DeskProposal, "sentVersion" | "currentVersion"> & Partial<Pick<DeskProposal, "linkOpen">> & LinkCounts): string {
  const sent = row.sentVersion ?? null;
  if (sent === null || sent === row.currentVersion) return "";
  return row.linkOpen === false || linksClosed(row)
    ? `; the client's link, which showed version ${String(sent)}, no longer opens`
    : `; the client's link shows version ${String(sent)}`;
}

/** When the proposal last moved, beside its status: "Sent 3 days ago,
 *  opened yesterday", "Version 2, changed today". A proposal in hand says its
 *  version, since a new one saved since the client asked is the booker's own
 *  change. */
export function rowWhen(
  row: Pick<DeskProposal, "status" | "sentAt" | "updatedAt" | "currentVersion" | "linkOpenedAt"> & Partial<Pick<DeskProposal, "lastSentAt" | "hasLink">> & LinkCounts,
  nowMs: number,
): string {
  const age = (iso: string): string => relativeAge(iso, nowMs) ?? "";
  switch (row.status) {
    case "draft":
    case "changes_requested":
      return row.currentVersion === 0 ? "Nothing written yet" : `Version ${String(row.currentVersion)}, changed ${age(row.updatedAt)}`;
    case "sent": {
      const sent = `Sent ${age(row.lastSentAt ?? row.sentAt ?? row.updatedAt)}`;
      if (linksClosed(row)) return `${sent}, links closed`;
      return row.hasLink === false ? sent : `${sent}, ${linkOpenedWords(row.linkOpenedAt, nowMs)}`;
    }
    case "accepted":
      // It is signed and its deposit paid on a link.
      return `${proposalStatusWords(row.status)} ${age(row.updatedAt)}${linksClosed(row) ? ", links closed" : ""}`;
    default:
      return `${proposalStatusWords(row.status)} ${age(row.updatedAt)}`;
  }
}

function count(n: number, one: string, many: string): string {
  return `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
}

/** "2 clients asked for changes, and 3 drafts are yours to finish. 4
 *  proposals are with clients." Null until the list has been read. */
export function proposalsSummary(counts: Readonly<Record<string, number>> | null): readonly SummaryPart[] | null {
  if (counts === null) return null;
  const waiting = counts["changes_requested"] ?? 0;
  const drafts = counts["draft"] ?? 0;
  const out = counts["sent"] ?? 0;
  const owed: SummaryPart[] = waiting > 0 && drafts > 0
    ? [{ strong: count(waiting, "client", "clients"), tone: "new" }, " asked for changes, and ", { strong: count(drafts, "draft", "drafts") },
      drafts === 1 ? " is yours to finish." : " are yours to finish."]
    : waiting > 0
      ? [{ strong: count(waiting, "client", "clients"), tone: "new" }, " asked for changes."]
      : drafts > 0
        ? [{ strong: count(drafts, "draft", "drafts") }, drafts === 1 ? " is yours to finish." : " are yours to finish."]
        : ["Nothing is waiting on you."];
  const withClients: SummaryPart[] = out === 0 ? []
    : [" ", { strong: count(out, "proposal", "proposals") }, out === 1 ? " is with a client." : " are with clients."];
  return [...owed, ...withClients];
}

// ---------------------------------------------------------------------------
// A new version starts from the latest one, and says what it changes
// ---------------------------------------------------------------------------

/** The price-list entry a line was added from, as it was added, so the line
 *  can be kept in a template as the entry while its words are unchanged. It
 *  is never part of a saved version. */
export interface ListedLine {
  readonly pricingRuleId: string;
  readonly ruleType: PricingType;
  readonly description: string;
  /** The entry's own VAT, where it has one: the line's too, however its words and price are changed. */
  readonly vatTreatment?: VatTreatment | null;
}

export interface QuoteLineDraft {
  readonly description: string;
  readonly quantity: string;
  readonly pounds: string;
  readonly listed?: ListedLine;
  /** How it stands with VAT, as somebody said of this line, or as the version it was carried over from has it. */
  readonly vat?: VatTreatment;
  /** Which line of that version it is, from 0, however its words and its price are changed since. */
  readonly carried?: number;
}

export const EMPTY_LINE: QuoteLineDraft = { description: "", quantity: "1", pounds: "" };

/** Whether the booker has written anything in a line: its words, a price,
 *  or a quantity other than a new line's. */
export function lineHasWords(line: QuoteLineDraft): boolean {
  const quantity = line.quantity.trim();
  return line.description.trim() !== "" || line.pounds.trim() !== "" || (quantity !== "" && quantity !== EMPTY_LINE.quantity);
}

export interface ComposerDraft {
  readonly message: string;
  readonly capacityNote: string;
  readonly lines: readonly QuoteLineDraft[];
  /** The message is an AI draft not yet read through: marked until the booker
   *  says they have read it, or empties it. Never part of a version. */
  readonly aiUnread?: boolean;
  /** Everything on the quote at the standard rate of VAT, as somebody set or cleared it; not there while the venue's settings decide. */
  readonly whole?: boolean;
  /** When it is to be paid, as somebody wrote it here; null once they left it out, absent while its version decides (paymentsOf). */
  readonly payments?: readonly PaymentRow[] | null;
}

export const EMPTY_DRAFT: ComposerDraft = { message: "", capacityNote: "", lines: [] };

/** The most a capacity note holds, as its field and the version keep it. */
export const CAPACITY_NOTE_LIMIT = 500;

export type GuidanceInsert =
  | { readonly ok: true; readonly note: string }
  | { readonly ok: false; readonly problem: string };

/** The capacity note with the venue's guidance put in. Words already in the
 *  note stay as they are, and the guidance goes after them, once. When the two
 *  would not fit in the note, nothing changes and the reason is given. */
export function noteWithGuidance(current: string, guidance: string, limit = CAPACITY_NOTE_LIMIT): GuidanceInsert {
  const written = current.trimEnd();
  if (written.trim() !== "" && written.includes(guidance)) return { ok: true, note: current };
  const note = written.trim() === "" ? guidance : `${written} ${guidance}`;
  if (note.length > limit) {
    return {
      ok: false,
      problem: written.trim() === ""
        ? `Nothing was put in: the note holds ${String(limit)} characters, and the guidance comes to ${String(note.length)}.`
        : `Nothing was put in: the note holds ${String(limit)} characters, and the guidance after the words already there would come to ${String(note.length)}. Shorten the note first.`,
    };
  }
  return { ok: true, note };
}

/** How much AI wording, in characters, a message must take in to count as
 *  bringing AI words back: more than any greeting or phrase two writers share. */
export const AI_WORDS_RUN = 40;
/** An AI text shorter than this ("Dear Elaine,") is not watched at all. */
export const AI_WORDS_SHORTEST = 20;

function flat(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

function runsOf(text: string): Set<string> {
  const runs = new Set<string>();
  for (let at = 0; at + AI_WORDS_RUN <= text.length; at += 1) runs.add(text.slice(at, at + AI_WORDS_RUN));
  return runs;
}

/** Watches for AI wording the booker has not read coming into the message:
 *  given the AI texts in play (drafts used or shown, unread kept copies) and
 *  the messages the booker has said they read through, whether a change from
 *  `before` to `after` brings in a run of unread AI words (or a short text
 *  whole) that `before` did not hold, as an undo, a paste or a copy from the
 *  draft does. Typing, deleting a little at a time, and moving or editing
 *  words already there or already read do not; a 40-character run the
 *  booker types that an AI text also holds would, and errs towards asking. */
export function aiWordsWatch(sources: readonly string[], read: readonly string[] = []): (before: string, after: string) => boolean {
  const readFlat = read.map(flat);
  const readRuns = new Set<string>();
  for (const text of readFlat) for (const run of runsOf(text)) readRuns.add(run);
  const watched = new Set<string>();
  const whole: string[] = [];
  for (const source of sources.map(flat)) {
    if (source.length >= AI_WORDS_RUN) {
      for (const run of runsOf(source)) if (!readRuns.has(run)) watched.add(run);
    } else if (source.length >= AI_WORDS_SHORTEST && !readFlat.some((text) => text.includes(source))) {
      whole.push(source);
    }
  }
  if (watched.size === 0 && whole.length === 0) return () => false;
  return (before, after) => {
    const now = flat(after);
    const was = flat(before);
    if (whole.some((source) => now.includes(source) && !was.includes(source))) return true;
    let had: Set<string> | null = null;
    for (let at = 0; at + AI_WORDS_RUN <= now.length; at += 1) {
      const run = now.slice(at, at + AI_WORDS_RUN);
      if (!watched.has(run)) continue;
      had ??= runsOf(was);
      if (!had.has(run)) return true;
    }
    return false;
  };
}

/** A version that did not save, and which composer wrote it: that composer
 *  still holds the words; once it is gone they are shown to copy. `why` says
 *  why words never sent were put aside (the proposal moved on while they were
 *  written); a refused save is explained by its refusal instead. */
export interface KeptVersion {
  readonly draft: ComposerDraft;
  readonly composer: number;
  readonly why: string | null;
}

const CLOSED_WORDS: Readonly<Record<string, string>> = {
  sent: "It is with the client now, so a new version cannot be written.",
  accepted: "It has been accepted, so a new version cannot be written.",
  declined: "It has been declined, so a new version cannot be written.",
  expired: "It has expired, so a new version cannot be written.",
  withdrawn: "It has been withdrawn, so a new version cannot be written.",
  archived: "It has been archived, so a new version cannot be written.",
};

/** Why a composer's words were put aside unsaved: another version was saved
 *  meanwhile, so the composer starts again from it, or the proposal left the
 *  booker's hands, so it closes. */
export function putAsideWords(status: string, composable: boolean, startsFrom: number): string {
  if (!composable) return CLOSED_WORDS[status] ?? "A new version cannot be written now.";
  return `Version ${String(startsFrom)} was saved meanwhile, so the next version starts from it.`;
}

/** Why words were put aside when the booker started the version again. */
export function startedAgainWords(fromVersion: number | null): string {
  return fromVersion === null ? "You started the first version again." : `You started again from version ${String(fromVersion)}.`;
}

/** What went wrong on a proposal that is no longer the one open, for the
 *  person to hear where they are: its name, and what did not happen or could
 *  not be confirmed. Opened again, it says the rest in its place. */
export function elsewhereWords(title: string, where: "step" | "version" | "reply" | "layout" | "title" | "links", unconfirmed: boolean): string {
  const of = `“${title}”`;
  if (unconfirmed) {
    const what = {
      step: `the last step on ${of} went through`, version: `the version of ${of} saved`, reply: `the reply on ${of} was posted`,
      layout: `the layout on ${of} changed`, title: `the name of ${of} changed`, links: `the links to ${of} were closed`,
    }[where];
    return `We could not confirm whether ${what}. Open it to see where it stands.`;
  }
  const what = {
    step: `The last step on ${of} did not go through.`, version: `The version of ${of} did not save.`, reply: `The reply on ${of} was not posted.`,
    layout: `The layout on ${of} did not change.`, title: `The name of ${of} did not change.`, links: `The links to ${of} were not closed.`,
  }[where];
  return `${what} Open it to see why.`;
}

/** The client's answer as the desk can record it for them. */
export type ClientAnswer = "accepted" | "declined" | "changes_requested";
/** An answer that is not an acceptance: a yes is written down with who, how and when (acceptance-format.ts). */
export type OtherAnswer = Exclude<ClientAnswer, "accepted">;

export const CLIENT_ANSWERS: readonly { readonly to: ClientAnswer; readonly label: string }[] = [
  { to: "accepted", label: "They accept it" },
  { to: "declined", label: "They decline it" },
  { to: "changes_requested", label: "They want changes" },
];

/** What recording an answer does: to the proposal, to what the client's link
 *  shows, and to its deal when it has one. The desk does not know the deal's
 *  stage, and one already closed never moves (api services/
 *  deal-stage-from-proposal.ts), so each says which deals do. `noLink`: every
 *  link they had is closed. */
export function answerConsequence(answer: ClientAnswer, version: number, hasDeal: boolean, noLink = false): string {
  const it = `Version ${String(version)}`;
  switch (answer) {
    case "accepted":
      return `${it} is marked accepted${noLink ? `, with this name, way and day. ${NO_LINK_OPENS} A new one says that the venue recorded it.` : ", and their link says that the venue recorded it, with this name, way and day."}${hasDeal ? " Its deal, if still open, is marked won." : ""} The contract is prepared from the venue's own terms, or here by you while it keeps none, and you can ask for the deposit. It cannot be taken back here.`;
    case "declined":
      return `${it} is marked declined${noLink ? "" : ", and their link says so"}.${hasDeal ? " Its deal, if still open, is marked lost." : ""} It cannot be sent again.`;
    case "changes_requested":
      return `You can write the next version here${noLink ? ", and send it in a new link." : `. Until you send it, their link shows version ${String(version)}, on hold.`}${hasDeal ? " Its deal, if it stands at Proposal sent, moves to Negotiation." : ""}`;
  }
}

/** Before a version is sent that says nothing of VAT although the venue is registered for it. It stops nobody. */
function vatUnstatedWords({ currentVersion, latestTotalMinor, latestCurrency, latestVatUnstated }: Parameters<typeof sendConsequence>[0]): string {
  const version = `Version ${String(currentVersion)}`;
  if (latestVatUnstated === "added") {
    return `${version} comes to ${formatMinorAsCurrency(latestTotalMinor ?? 0, latestCurrency ?? "GBP")} and does not say whether VAT is in that. The venue's prices are before VAT now. Save a new version before it goes, and write any price that already has VAT in it without. `;
  }
  return latestVatUnstated === "included" ? `${version} says nothing about VAT. Save a new version first if the client should see it. ` : "";
}

/** What making the link does, said before it is made. */
export function sendConsequence(
  proposal: Pick<DeskProposal, "status" | "currentVersion"> & Partial<Pick<DeskProposal, "sentVersion" | "latestTotalMinor" | "latestCurrency" | "latestVatUnstated">> & LinkCounts,
): string {
  const made = "Nothing is emailed; you send the link.";
  const current = String(proposal.currentVersion);
  const sentVersion = proposal.sentVersion ?? null;
  if (proposal.status === "accepted") {
    return `It opens the version the client accepted, with its contract and deposit. ${earlierLinks(proposal, "Links they already have", "keep working")} ${made}`;
  }
  const showIt = earlierLinks(proposal, "Links the client already has", `will show version ${current} too`);
  if (proposal.status === "sent") {
    return `${sentVersion !== null && sentVersion !== proposal.currentVersion ? showIt : earlierLinks(proposal, "Links the client already has", "keep working")} ${made}`;
  }
  const marks = `${vatUnstatedWords(proposal)}Making the link marks the proposal Sent.`;
  if (proposal.status !== "changes_requested" || sentVersion === null) return `${marks} ${made}`;
  // Asked for changes: the same version again answers nothing, so it is said.
  return sentVersion === proposal.currentVersion
    ? `No version has been saved since the one they asked you to change, so they will see version ${current} again. ${marks} ${made}`
    : `${marks} ${showIt} ${made}`;
}

/** Where the client reads a reply, by where their link stands. */
export function replyReadWords(proposal: Pick<DeskProposal, "status"> & Partial<Pick<DeskProposal, "linkOpen">> & LinkCounts): string {
  if (proposal.status === "draft") return "The client reads it on their link, once the proposal is sent.";
  if (proposal.linkOpen === false) return "Their link no longer opens, so the client will not see it.";
  if (linksClosed(proposal)) return "The links sent so far are closed, so the client reads it only if you send them a new one.";
  return "The client reads it on their link. Nothing is emailed.";
}

/** Whether two drafts begun from the same version say the same, as a version would keep them. */
export function sameWords(a: ComposerDraft, b: ComposerDraft): boolean {
  const lines = (of: ComposerDraft): string => JSON.stringify([of.whole ?? null, ...of.lines.map((line) => [line.description.trim(), line.quantity.trim(), line.pounds.trim(), line.vat ?? null])]);
  return a.message.trim() === b.message.trim() && a.capacityNote.trim() === b.capacityNote.trim() && lines(a) === lines(b)
    && (a.payments === undefined) === (b.payments === undefined) && samePayments(a.payments ?? null, b.payments ?? null);
}

/** Whether the words differ from those they started with, so there is
 *  something to lose: for a first version, anything written at all. The
 *  venue's `usual` payments, which it starts with, nobody wrote. */
export function draftDiffers(from: ProposalVersionPayload | null, draft: ComposerDraft, usual: readonly PaymentRow[] | null = null): boolean {
  const { payments, ...words } = draft;
  return !sameWords(draftFromVersion(from), words) || !samePayments(paymentsOf(from, undefined, usual), paymentsOf(from, payments, usual));
}

/** The latest version's words and quote, ready to be changed rather than
 *  typed again; its payments stay its own until somebody writes (paymentsOf). Each line stands with VAT as it did; where one stands
 *  otherwise than at the standard rate, the whole quote does not, so the tick
 *  stays clear whatever the occasion. */
export function draftFromVersion(payload: ProposalVersionPayload | null): ComposerDraft {
  if (payload === null) return EMPTY_DRAFT;
  const otherwise = (payload.quote?.lineItems ?? []).some(({ vat }) => vat !== undefined && vat.treatment !== "standard" && vat.treatment !== "outside");
  return {
    ...(otherwise ? { whole: false } : {}),
    message: payload.clientMessage ?? "",
    capacityNote: payload.capacityNote ?? "",
    lines: (payload.quote?.lineItems ?? []).map((item, carried) => ({
      description: item.description,
      quantity: String(item.quantity),
      pounds: (item.unitAmountMinor / 100).toFixed(2).replace(/\.00$/u, ""),
      ...(item.vat === undefined ? {} : { vat: item.vat.treatment }),
      carried,
    })),
  };
}

type SaidLine = Pick<QuoteLineRead, "description" | "quantity" | "unitAmountMinor">;

/** Whether two quotes have the same lines, whatever they say of VAT: that an hourly price is before it, too. */
export function sameLines(a: readonly SaidLine[], b: readonly SaidLine[]): boolean {
  return a.length === b.length && a.every((line, index) => {
    const other = b[index];
    return other !== undefined && hourlyWords(other.description, false) === hourlyWords(line.description, false)
      && other.quantity === line.quantity && other.unitAmountMinor === line.unitAmountMinor;
  });
}

/** Whether a saved version says just what a save was to say: its words, its
 *  quote's lines, their VAT and its payments. A lost save is known by it. */
export function versionSays(saved: ProposalVersionPayload, sent: Pick<ProposalVersionPayload, "title" | "clientMessage" | "capacityNote" | "quote" | "schedule">): boolean {
  const said = ({ quote }: Pick<ProposalVersionPayload, "quote">): string => JSON.stringify([
    quote?.vat?.basis, quote?.vat?.vatMinor, quote?.lineItems.map(({ description, quantity, unitAmountMinor, vat }) =>
      [description, quantity, unitAmountMinor, vat?.treatment, vat?.rateBasisPoints, vat?.vatMinor]),
  ]);
  return saved.title === sent.title && saved.clientMessage === sent.clientMessage && saved.capacityNote === sent.capacityNote && said(saved) === said(sent)
    && samePayments(paymentsOf(saved, undefined), paymentsOf(sent, undefined));
}

/** The proposal's name when the version it starts from was saved under
 *  another, in the start line's words: the client's page shows the name a
 *  version was saved under. */
export function nameChange(from: ProposalVersionPayload | null, title: string): readonly string[] {
  return from === null || from.title === title ? [] : [`the name from “${from.title}” to “${title}”`];
}

/** What the new version changes from the latest one: "the message", "the
 *  quote from £18,400 to £18,900". Empty when nothing is changed yet. A quote
 *  whose lines cannot all be read yet is "the quote" without a total, and so is
 *  one whose VAT nobody can work out yet (`quote` is null). Payments are named
 *  for another share or day, not for an amount that follows the total. */
export function draftChanges(from: ProposalVersionPayload | null, draft: ComposerDraft, quote: QuoteReading | null): readonly string[] {
  if (from === null) return [];
  const changes: string[] = [];
  if ((from.clientMessage ?? "") !== draft.message.trim()) changes.push("the message");
  if ((from.capacityNote ?? "") !== draft.capacityNote.trim()) changes.push("the capacity note");
  const after = quote ?? readQuoteLines(draft.lines);
  const [currency, before] = [from.quote?.currency ?? "GBP", from.quote?.totalMinor ?? 0];
  const now = quote?.ok === true ? quote.totalMinor : before;
  const totals = `from ${money(before, currency)} to ${money(now, currency)}`;
  if (!after.ok) changes.push("the quote");
  else if (!sameLines(from.quote?.lineItems ?? [], after.lines)) changes.push(before === now ? "the quote" : `the quote ${totals}`);
  else if (quote?.ok === true && otherwiseStated(from, quote)) {
    changes.push(before === now || quote.vat?.basis !== from.quote?.vat?.basis ? "the VAT" : `the VAT, which takes the quote ${totals}`);
  }
  const payments = draft.lines.length === 0 ? null : paymentsOf(from, draft.payments);
  if (!samePayments(paymentsOf(from, undefined), payments)) changes.push(payments === null ? "when payments are due (now left out)" : "when payments are due");
  return changes;
}

/** Whether an item carries its own comma or "and", so it would run into the
 *  next: a thousands separator ("£18,400") does not. */
function runsOn(item: string): boolean {
  // No lookbehind: older Safari cannot parse it, and would lose the module.
  const words = item.replace(/(\d),(?=\d{3}(?!\d))/gu, "$1");
  return words.includes(",") || words.includes(" and ");
}

/** "the message, the capacity note and the quote". A list whose items carry
 *  their own comma or "and" is set apart more clearly: two items with a comma
 *  ("the message, and the room and layout descriptions (now left out)"), more
 *  with semicolons ("the date from Saturday 5 June 2027 to Saturday 12 June
 *  2027; the occasion from Wedding to Dinner and dance; and the layout
 *  drawing"). */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  const last = items[items.length - 1] ?? "";
  const rest = items.slice(0, -1);
  if (!items.some(runsOn)) return `${rest.join(", ")} and ${last}`;
  return items.length === 2 ? `${rest.join("")}, and ${last}` : `${rest.join("; ")}; and ${last}`;
}

/** Where the composer's check of what a save would take stands: still on
 *  its way, not answered, or answered (GET /proposals/:id/versions/next). */
export type TakenCheck =
  | { readonly status: "waiting" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly next: ProposalNextVersion };

const FACT_NOUNS: readonly (readonly [string, string])[] = [
  ["Date", "the date"],
  ["Guests", "the guest count"],
  ["Occasion", "the occasion"],
  ["Room", "the room"],
];

/** What a version saved now would take that the latest does not show its
 *  client, in the words and the order of the client's page: the event's
 *  facts, then the drawing. What the page does not show (no guests against
 *  none, an occasion of "other") is not said. A version from before facts were
 *  kept shows its client today's, but never a number guaranteed. */
export function takenChanges(next: ProposalNextVersion): readonly string[] {
  const { saved, now } = next.facts;
  const changes = [...eventChanges(saved ?? { ...now, guestsGuaranteed: undefined }, now)];
  if (next.layout === "changed") changes.push("the layout drawing");
  else if (next.layout === "added") changes.push("the layout drawing (now included)");
  else if (next.layout === "removed") changes.push("the layout drawing (now left out)");
  return changes;
}

/** How the event's facts have moved between two readings, in those words. */
function eventChanges(from: ProposalFacts, to: ProposalFacts): readonly string[] {
  const was = documentFacts(from);
  const now = documentFacts(to);
  const changes: string[] = [];
  for (const [label, noun] of FACT_NOUNS) {
    const before = was.find((fact) => fact.label === label)?.value ?? null;
    const after = now.find((fact) => fact.label === label)?.value ?? null;
    if (before === after) {
      // Another room of the same name: its photograph may not be the same.
      if (label === "Room" && after !== null && from.roomSlug !== to.roomSlug) changes.push(`${noun} (another room named ${after})`);
    } else if (before !== null && after !== null) {
      changes.push(`${noun} from ${before} to ${after}`);
    } else if (after !== null) {
      changes.push(`${noun} (now ${after})`);
    } else {
      changes.push(`${noun} (now left out)`);
    }
  }
  return changes;
}

/** Said beside the price of a version the client holds, when the number they
 *  guarantee is not the one it was saved with. The version keeps its lines and
 *  its sum: a new price is a new version, which somebody writes and sends.
 *  `now` is undefined from an API that does not say. */
export function guaranteedSinceWords(saved: ProposalFacts | null, now: number | null | undefined): string | null {
  const was = saved?.guestsGuaranteed ?? null;
  if (now === undefined || now === was) return null;
  const said = (count: number): string => count.toLocaleString("en-GB");
  const guests = (count: number): string => `${said(count)} ${count === 1 ? "guest is" : "guests are"} guaranteed now`;
  if (now === null) return `No number is guaranteed now. This version was saved with ${said(was ?? 0)} guaranteed, and stays as it was sent.`;
  return was === null
    ? `${guests(now)}. This version was saved before that, and stays as it was sent.`
    : `${guests(now)}. This version was saved with ${said(was)}, and stays as it was sent.`;
}

/** The acceptance an accepted proposal stands on, from its history: the
 *  version sent, the day the move was written, and whether the venue wrote it
 *  down, as its client's page has it. Null while the history cannot say. */
export function acceptanceOnRecord({ sentVersion }: Pick<DeskProposal, "sentVersion">, history: readonly ProposalHistoryEntry[] | null): StandingAcceptance | null {
  const last = (history ?? []).filter(({ toStatus }) => toStatus === "accepted").sort((a, b) => a.createdAt.localeCompare(b.createdAt)).pop();
  if (sentVersion === null || last === undefined) return null;
  return { version: sentVersion, byVenue: (last.acceptedHow ?? null) !== null, on: venueCalendarDate(last.createdAt) };
}

/** What the days of a version's payments are held against on the desk: the day
 *  that version was accepted, or today while its client may still say yes. Null
 *  where neither is known. */
export function paymentsAsOf(proposal: Pick<DeskProposal, "status" | "sentVersion">, version: number, history: readonly ProposalHistoryEntry[] | null, nowMs: number): PaymentsAsOf {
  if (proposal.status === "accepted") return acceptedAsOf(acceptanceOnRecord(proposal, history), version);
  const today = venueCalendarDate(new Date(nowMs).toISOString());
  return today !== null && awaitsYes({ ...proposal, version }) ? { accepted: false, day: today } : null;
}

/** Where a first version starts: from nothing, so what is said is how the
 *  event has moved since these words were begun (`begun`), which nothing
 *  saved could show. A quote for 100 guests is not saved for 120 unseen. */
export function firstVersionWords(begun: ProposalFacts | null, check: TakenCheck): string {
  const start = "The first version.";
  if (check.status === "failed") return `${start} Whether the event's details have changed could not be checked.`;
  if (check.status !== "ready" || begun === null) return start;
  const changes = eventChanges(begun, check.next.facts.now);
  return changes.length === 0 ? start : `${start} The event has changed since you began: ${listWords(changes)}. Check what you have written against it.`;
}

/** What the version started from shows its client that a new one leaves
 *  out, in the start line's words: the Share lens's descriptions and list,
 *  which the composer has no place for, and what of the quote is VAT where the
 *  new one says nothing of it (`vatLeftOut`). */
export function droppedChanges(from: ProposalVersionPayload | null, vatLeftOut: boolean): readonly string[] {
  if (from === null) return [];
  const room = (from.roomSummary ?? null) !== null;
  const layout = (from.layoutSummary ?? null) !== null;
  const dropped: string[] = [];
  if (room && layout) dropped.push("the room and layout descriptions (now left out)");
  else if (room) dropped.push("the room description (now left out)");
  else if (layout) dropped.push("the layout description (now left out)");
  if ((from.packageSummary ?? []).length > 0) dropped.push("the list of what is included (now left out)");
  const vat = vatLeftOut ? vatNotCarried(from) : null;
  if (vat !== null) dropped.push(vat.dropped);
  return dropped;
}

/** Whether a check answers for the version the words came from. */
export function checkIsFor(check: TakenCheck, fromVersion: number | null): check is { readonly status: "ready"; readonly next: ProposalNextVersion } {
  return check.status === "ready" && fromVersion !== null && check.next.basedOn === fromVersion;
}

/** Where the composer starts, once there is a version, and what the next will change from it.
 *  Until the check is back it speaks only of what is typed here, as the
 *  drawing and the event's facts are taken when the version is saved; once
 *  back, of those too, and of what the new version leaves out. A check for
 *  another version is not yet this one's; one that could not be made says
 *  so, rather than leave the rest unknown without a word. `news`: what the VAT
 *  changes, though nobody typed it, in a sentence of its own. */
export function composerStartWords(fromVersion: number, typed: readonly string[], check: TakenCheck, dropped: readonly string[], news: string | null): string {
  const says = (...sentences: readonly (string | null)[]): string => [`Starts from version ${String(fromVersion)}.`, ...sentences].filter((one) => one !== null).join(" ");
  if (checkIsFor(check, fromVersion)) {
    const changes = [...typed, ...takenChanges(check.next), ...dropped];
    return says(changes.length > 0 ? `Changed: ${listWords(changes)}.` : news === null ? "Nothing is changed from it yet." : null, news);
  }
  const said = typed.length > 0 ? `You have changed ${listWords(typed)}.` : null;
  if (check.status !== "failed") return says(said, news);
  return says(said ?? "You have not changed anything here yet.", news, "Whether the layout or the event's details have changed could not be checked.");
}

/** What the version started from shows its client that a new one does not
 *  carry: the editor's Share lens writes descriptions of the room and layout
 *  that the composer has no place for. Nothing when there is none. */
export function notCarriedWords(from: ProposalVersionPayload | null, vatLeftOut: boolean): string | null {
  if (from === null) return null;
  const room = (from.roomSummary ?? null) !== null;
  const layout = (from.layoutSummary ?? null) !== null;
  const included = (from.packageSummary ?? []).length > 0;
  const sentences: string[] = [];
  if (room && layout) sentences.push("Its descriptions of the room and layout are not carried over.");
  else if (room) sentences.push("Its description of the room is not carried over.");
  else if (layout) sentences.push("Its description of the layout is not carried over.");
  if (included) sentences.push("Its list of what is included is not carried over.");
  const vat = vatLeftOut ? vatNotCarried(from) : null;
  if (vat !== null) sentences.push(vat.sentence);
  return sentences.length === 0 ? null : sentences.join(" ");
}

// ---------------------------------------------------------------------------
// The contract and the deposit once accepted, and what keeps it accepted
// ---------------------------------------------------------------------------

/**
 * How the contract and the deposit show: to work on while the proposal is
 * accepted; read only once it is archived from acceptance, as the client's
 * link still shows them (an archived proposal's link opens only when it was
 * archived from accepted, which is what `linkOpen` says of it); else not at
 * all.
 */
export function recordsShown(row: Pick<DeskProposal, "status" | "linkOpen">): "open" | "read only" | null {
  if (row.status === "accepted") return "open";
  return row.status === "archived" && row.linkOpen ? "read only" : null;
}

const DEPOSIT_DUE_WORDS: Readonly<Record<DepositDue, string>> = {
  unpaid: "Not archived while the deposit asked for is unpaid.",
  paying: "Not archived until Stripe confirms the deposit's bank payment.",
  mismatch: "Not archived while Stripe's payment does not match the deposit asked for.",
};

/** Why it was not archived, one sentence for each thing still due, as the API said it. */
export function dueSentences(due: AcceptedDue): readonly string[] {
  const sentences: string[] = [];
  if (due.deposit !== null) sentences.push(DEPOSIT_DUE_WORDS[due.deposit]);
  if (due.contract === "unsigned") sentences.push("Not archived until the client signs the contract.");
  return sentences;
}

/** Said when archiving without the signature was refused for another contract version than the one it named:
 *  true whoever prepared it, a colleague or the person pressing. */
export function latestVersionWords(version: number): string {
  return `Contract version ${String(version)} is now the latest.`;
}

/** What a section below last read is due on it, and under which read of the records. The contract's
 *  also says the number of the latest version it shows (null when it shows none), and the deposit's whether
 *  any money is on record (null while it cannot say). */
export interface SectionDue<T> {
  readonly due: T | null;
  readonly read: number;
  readonly latest?: number | null;
  readonly money?: boolean | null;
}

/**
 * The reasons that stand after a refusal. Once a section has read again
 * since the refusal (`since`: the read the refusal asked for), its own reading
 * is what stands, whatever the refusal said: money still due in other words (a
 * bank payment on its way after a withdrawal was pressed) or newly due (a
 * deposit asked for since) is said, and only nothing due takes a reason away.
 * A section not yet read again leaves the reason as the API gave it.
 *
 * The contract's reason goes only when the section shows the version the
 * refusal named (`refusedVersion`, its number) or a newer one, signed: a
 * refused version the section cannot show (its stored document unreadable,
 * so an older one shows as the latest) is still unsigned.
 */
export function dueStillStanding(
  due: AcceptedDue,
  since: number,
  deposit: SectionDue<DepositDue> | null,
  contract: SectionDue<"unsigned"> | null,
  refusedVersion?: number,
): AcceptedDue {
  const depositNow = deposit !== null && deposit.read >= since ? deposit.due : due.deposit;
  let contractNow = contract !== null && contract.read >= since ? contract.due : due.contract;
  if (contractNow === null && due.contract === "unsigned" && refusedVersion !== undefined && (contract?.latest ?? 0) < refusedVersion) {
    contractNow = "unsigned";
  }
  return { deposit: depositNow, contract: contractNow };
}

// ---------------------------------------------------------------------------
// The history, told as what happened
// ---------------------------------------------------------------------------

export interface HistoryMoment {
  readonly key: string;
  readonly at: string;
  readonly sentence: string;
  readonly quote: string | null;
}

function historySentence(entry: ProposalHistoryEntry): string {
  const byClient = entry.changedBy === null;
  switch (entry.toStatus) {
    case "sent": return "Sent to the client.";
    case "changes_requested": return byClient ? "The client asked for changes." : "Marked as changes asked for.";
    // One the venue wrote down never reads as the client's own press, whoever is still named beside it.
    case "accepted": return byClient && (entry.acceptedHow ?? null) === null ? "The client accepted it." : acceptedByVenueWords(entry.acceptedHow, entry.acceptedOn, entry.changedByName);
    case "declined": return byClient ? "The client declined it." : "Marked declined.";
    case "withdrawn": return "Withdrawn.";
    case "expired": return "It ran out.";
    case "archived": return "Archived.";
    case "draft": return "Back to a draft.";
    default: return `Now ${proposalStatusWords(entry.toStatus).toLowerCase()}.`;
  }
}

/** The history's own record of an archive made with the contract unsigned,
 *  told with the person who made it when the API names them. Only a move a
 *  person made from accepted to archived carries it: the same words on any
 *  other move are someone's note. */
function unsignedArchiveSentence(entry: ProposalHistoryEntry): string | null {
  if (entry.fromStatus !== "accepted" || entry.toStatus !== "archived" || entry.changedBy === null || entry.note === null) return null;
  const version = archivedUnsignedVersionIn(entry.note);
  if (version === null) return null;
  const who = colleagueName(entry.changedByName);
  return who === null ? archivedUnsignedNote(version) : `${who} archived it with contract version ${String(version)} unsigned.`;
}

/** Every move, newest first, with what was said about it, and when the
 *  proposal was started. An archive made with the contract unsigned says so
 *  as its own sentence, with who made it: the API's record, not a note. */
export function historyMoments(history: readonly ProposalHistoryEntry[], startedAt: string | null): readonly HistoryMoment[] {
  const moments: HistoryMoment[] = history.map((entry) => {
    const note = entry.note === null ? "" : entry.note.trim();
    const unsigned = unsignedArchiveSentence(entry);
    if (unsigned !== null) return { key: `move:${entry.id}`, at: entry.createdAt, sentence: unsigned, quote: null };
    return { key: `move:${entry.id}`, at: entry.createdAt, sentence: historySentence(entry), quote: note === "" ? null : note };
  });
  if (startedAt !== null) moments.push({ key: "started", at: startedAt, sentence: "The proposal was started.", quote: null });
  return moments.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
