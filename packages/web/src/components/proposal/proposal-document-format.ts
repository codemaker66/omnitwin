import { MAX_PROPOSAL_LAYOUT_ITEMS, occasionLabel, type ProposalLayoutSnapshot } from "@omnitwin/types";
import type { PublicProposal } from "../../api/proposals.js";
import { formatMinorAsCurrency } from "../../lib/money-input.js";
import { acceptedByHandWords } from "../../lib/agreement-words.js";
import { SUPPLIED_ROOM_STILLS, roomPosterSources, type RoomPosterSources } from "../../lib/room-posters.js";
import { VENUE_TIME_ZONE } from "../../pages/diary/lib/board-time.js";
import { eventDateLong } from "../dashboard/enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// The client's proposal as a document (roadmap X1): its facts, the sentence
// that says where it stands, the version it is and when it was prepared, and
// the room's photograph. Only what the venue holds is said; nothing is
// guessed, and nothing reads as a promise the system does not keep.
// ---------------------------------------------------------------------------

/** The venue whose own photographs the room pictures are. */
export const TRADES_HALL_SLUG = "trades-hall-glasgow";

export interface DocumentFact {
  readonly label: string;
  readonly value: string;
}

/** How many are coming: "126"; and once the client guarantees a number, which
 *  is what a price a head is charged for at least, "126 expected, 110
 *  guaranteed", or "110 guaranteed" where they are one number or no other is
 *  known. Null while neither is. */
export function guestsWords(expected: number | null, guaranteed: number | null | undefined): string | null {
  const said = (count: number): string => count.toLocaleString("en-GB");
  const coming = expected !== null && expected > 0 ? expected : null;
  const least = guaranteed ?? null;
  if (least === null) return coming === null ? null : said(coming);
  return coming === null || coming === least ? `${said(least)} guaranteed` : `${said(coming)} expected, ${said(least)} guaranteed`;
}

/** Whether the guests are said as two numbers, which takes a line of its own. */
export function saysTwoNumbers(facts: Pick<PublicProposal["facts"], "guestCount" | "guestsGuaranteed">): boolean {
  return facts.guestsGuaranteed !== undefined && facts.guestCount !== null && facts.guestCount > 0 && facts.guestCount !== facts.guestsGuaranteed;
}

/** The event, as the facts row reads it, leaving out what is not known.
 *  "Other occasion" says nothing, so it is left out too. */
export function documentFacts(facts: PublicProposal["facts"]): readonly DocumentFact[] {
  const out: DocumentFact[] = [];
  const date = eventDateLong(facts.eventDate);
  if (date !== null) out.push({ label: "Date", value: date });
  const guests = guestsWords(facts.guestCount, facts.guestsGuaranteed);
  if (guests !== null) out.push({ label: "Guests", value: guests });
  const occasion = facts.occasion === null || facts.occasion.trim().toLowerCase() === "other" ? null : occasionLabel(facts.occasion);
  if (occasion !== null) out.push({ label: "Occasion", value: occasion });
  if (facts.roomName !== null && facts.roomName.trim() !== "") out.push({ label: "Room", value: facts.roomName });
  return out;
}

const LONG_DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: VENUE_TIME_ZONE });

/** "1 October 2026", on the venue's calendar. */
export function venueLongDate(iso: string | null): string | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? LONG_DATE.format(ms) : null;
}

const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: VENUE_TIME_ZONE });

/** "1 October 2026 at 14:05", on the venue's calendar and clock. */
export function venueLongMoment(ms: number): string {
  return `${LONG_DATE.format(ms)} at ${CLOCK.format(ms)}`;
}

/** "Version 2 · prepared 29 September 2026". */
export function preparedLine(version: number, preparedAt: string | null): string {
  const prepared = venueLongDate(preparedAt);
  return prepared === null ? `Version ${String(version)}` : `Version ${String(version)} · prepared ${prepared}`;
}

type RecordedAcceptance = NonNullable<NonNullable<PublicProposal["accepted"]>["recorded"]>;

/** An acceptance the venue wrote down, as its client reads it: "The venue
 *  recorded your acceptance on 27 December 2026, as Ada Client gave it by
 *  phone on 26 December 2026." They never pressed Accept here, so it is said
 *  whose word it is, and what to do if it is wrong. */
function recordedAcceptanceSentence({ by, how, on, at }: RecordedAcceptance): string {
  const written = venueLongDate(at);
  const given = venueLongDate(on);
  const name = by?.trim() ?? "";
  const telling = [
    name === "" ? "given" : `as ${name} gave it`, acceptedByHandWords(how), given === null ? null : given === written ? "that day" : `on ${given}`,
  ].filter((part): part is string => part !== null).join(" ");
  return `The venue recorded your acceptance${written === null ? "" : ` on ${written}`}, ${telling}. If that is not right, please tell the venue team.`;
}

/** The acceptance a contract and a deposit stand on: the version accepted now, and whether it is the venue's record of it. */
export interface StandingAcceptance {
  readonly version: number;
  readonly byVenue: boolean;
}

export function standingAcceptance({ version, accepted }: Pick<PublicProposal, "version" | "accepted">): StandingAcceptance {
  return { version, byVenue: (accepted?.recorded ?? null) !== null };
}

/** "you accepted", or "the venue recorded as accepted" where the client did
 *  not press it themselves. Null for any version but the one accepted now:
 *  the page cannot tell whose word an earlier one was. */
export function acceptedWords(acceptance: StandingAcceptance | null, version: number): string | null {
  if (acceptance === null || acceptance.version !== version) return null;
  return acceptance.byVenue ? "the venue recorded as accepted" : "you accepted";
}

/** Where the proposal stands, said once near the top; null while it waits
 *  on the client's decision, which the foot of the page asks for. */
export function standingSentence(proposal: Pick<PublicProposal, "status" | "accepted">): string | null {
  switch (proposal.status) {
    case "accepted": {
      const recorded = proposal.accepted?.recorded ?? null;
      if (recorded !== null) return recordedAcceptanceSentence(recorded);
      const on = venueLongDate(proposal.accepted?.at ?? null);
      const by = proposal.accepted?.by ?? null;
      if (by !== null && on !== null) return `Accepted by ${by} on ${on}.`;
      if (on !== null) return `Accepted on ${on}.`;
      return "Accepted.";
    }
    case "changes_requested":
      return "Changes were asked for on this version. The venue team will send the next one.";
    case "declined":
      return "This proposal was declined.";
    case "expired":
      return "This proposal has expired. Ask the venue team for a current one.";
    default:
      return null;
  }
}

/** The sentence a printed copy carries in place of the decision. */
export function printedDecision(proposal: Pick<PublicProposal, "status" | "accepted">): string {
  return standingSentence(proposal) ?? "Not yet accepted.";
}

/** Exact money, pence and all, as a quote states it. */
export function documentMoney(minor: number, currency: string): string {
  return formatMinorAsCurrency(minor, currency);
}

/** A line of a contract's price, the same to the venue and the client, with the
 *  number it is counted for: "Dinner × 110: £7,150.00". */
export function contractLineWords(line: { readonly description: string; readonly quantity: number; readonly lineTotalMinor: number }, currency: string): string {
  return `${line.description}${line.quantity === 1 ? "" : ` × ${line.quantity.toLocaleString("en-GB")}`}: ${documentMoney(line.lineTotalMinor, currency)}`;
}

/** "Crawford wedding proposal — Trades Hall Glasgow — version 2": the tab's
 *  name, and so a saved PDF's. */
export function documentTitle(proposal: Pick<PublicProposal, "title" | "venueName" | "version">): string {
  return [proposal.title, proposal.venueName, `version ${String(proposal.version)}`]
    .filter((part): part is string => part !== null && part.trim() !== "")
    .join(" — ");
}

/** The room's photograph: only a supplied photograph of Trades Hall's own
 *  room. Another venue's room of the same name is not this one, and a
 *  render from a scan is not a photograph. */
export function roomPhotograph(venueSlug: string | null, roomSlug: string | null): RoomPosterSources | null {
  if (venueSlug !== TRADES_HALL_SLUG || roomSlug === null) return null;
  if (!Object.hasOwn(SUPPLIED_ROOM_STILLS, roomSlug)) return null;
  return roomPosterSources(roomSlug);
}

/** Who wrote a comment, as the client reads it: as the venue recorded it,
 *  never from the name, which the client types. */
export function commentAuthor(comment: { readonly authorName: string | null; readonly from: "venue" | "client" }): string {
  if (comment.from === "venue") return "The venue team";
  // Said as the client's, whatever name was typed: a link reaches more than
  // one person, and a name alone could pass for the venue's.
  const name = comment.authorName?.trim() ?? "";
  return name === "" ? "The client" : `${name} (client)`;
}

/** The conversation, without the note written automatically with an
 *  acceptance: the acceptance is said once, where the decision is. */
export function conversation<T extends { readonly kind: string }>(comments: readonly T[] | undefined): readonly T[] {
  return (comments ?? []).filter((comment) => comment.kind !== "approval_note");
}

/** What the drawing of the layout leaves out, or null when every piece is in
 *  it. A drawing holds only so many pieces; a full one saved before the rest
 *  were counted cannot say how many there are. */
export function layoutLeavesOut(snapshot: ProposalLayoutSnapshot): string | null {
  const drawn = snapshot.items.length;
  if (snapshot.itemsOmitted === undefined) {
    return drawn < MAX_PROPOSAL_LAYOUT_ITEMS ? null : `Only the first ${drawn.toLocaleString("en-GB")} pieces are drawn, and the layout may hold more.`;
  }
  return snapshot.itemsOmitted === 0 ? null
    : `Only the first ${drawn.toLocaleString("en-GB")} of its ${(drawn + snapshot.itemsOmitted).toLocaleString("en-GB")} pieces are drawn.`;
}

/** The line under the drawing: what it shows, and where it is not the whole room or layout. */
export function layoutCaption(snapshot: ProposalLayoutSnapshot): string {
  return [
    "Seen from above, to scale.",
    snapshot.outline === undefined ? "The room is drawn as a plain rectangle of its full length and width." : null,
    layoutLeavesOut(snapshot),
  ].filter((part) => part !== null).join(" ");
}
