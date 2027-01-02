import { ACCEPTED_BY_HAND_WAYS, FORMER_COLLEAGUE, MAX_SIGNER_NAME_LENGTH, RecordAcceptanceSchema, WRITE_WHO_ACCEPTED, colleagueName, type AcceptedByHandWay, type ProposalVersionPayload, type RecordAcceptance } from "@omnitwin/types";
import { acceptedByHandWords } from "../../../lib/agreement-words.js";
import { venueLongDate } from "../../proposal/proposal-document-format.js";
import { OF_CLIENT, scheduleSentence } from "../../proposal/schedule-words.js";
import { dayInWords } from "./agreement-format.js";

// ---------------------------------------------------------------------------
// An acceptance the office writes down (T-1115), in the booker's words: who
// accepted, how they told the venue and on which day, for the version that
// was sent. The way is not chosen for anybody: an acceptance cannot be taken
// back here, so nothing in it is a guess that went unnoticed. The name and
// the day are filled in, and the button says all three before the press.
// ---------------------------------------------------------------------------

/** Who the proposal is for as the form is filled in: the name they gave, and the record it was read from. */
export interface AcceptanceClient {
  readonly name: string | null;
  readonly recordId: string | null;
}

/** An acceptance being written down, as it is typed, for the version and the client it is about. */
export interface AcceptanceWords {
  readonly version: number;
  readonly clientRecordId: string | null;
  readonly acceptedBy: string;
  readonly how: AcceptedByHandWay | null;
  /** "2026-12-26"; empty while the date field holds none. */
  readonly acceptedOn: string;
}

/** Where the open proposal's acceptance is kept while it is being written down (proposal-memory.ts). */
export interface AcceptanceMemory {
  readonly recall: () => AcceptanceWords | null;
  readonly remember: (words: AcceptanceWords | null) => void;
}

/** What stopped it from being sent: the field it is in, and what to say there. */
export interface AcceptanceFault {
  readonly field: "name" | "how" | "day" | "note";
  readonly words: string;
}

export const ACCEPTED_BY_MAX = MAX_SIGNER_NAME_LENGTH;

export const ACCEPTED_WAY_CHOICES: readonly { readonly how: AcceptedByHandWay; readonly label: string }[] =
  ACCEPTED_BY_HAND_WAYS.map((how) => ({ how, label: { phone: "By phone", email: "By email", paper: "On paper", in_person: "In person" }[how] }));

/** The form as it opens: by the client the proposal is for, today, and no way chosen. */
export function startAcceptance(version: number, client: AcceptanceClient, today: string): AcceptanceWords {
  return { version, clientRecordId: client.recordId, acceptedBy: client.name?.trim() ?? "", how: null, acceptedOn: today };
}

/** The form for the version that was sent: as it was typed, or as it opens.
 *  What was typed about an earlier version keeps only the name: the way and
 *  the day were of another answer. What was typed about another client is of
 *  this one's not at all. */
export function acceptanceFor(typed: AcceptanceWords | null, version: number, client: AcceptanceClient, today: string): AcceptanceWords {
  const start = startAcceptance(version, client, today);
  if (typed === null || typed.clientRecordId !== client.recordId) return start;
  return typed.version === version ? typed : { ...start, acceptedBy: typed.acceptedBy };
}

/** What the form sends, or the first thing in it that cannot be sent. */
export function acceptanceBody(words: AcceptanceWords, note: string, today: string): { readonly body: RecordAcceptance } | { readonly fault: AcceptanceFault } {
  if (words.acceptedBy.trim() === "") return { fault: { field: "name", words: WRITE_WHO_ACCEPTED } };
  if (words.how === null) return { fault: { field: "how", words: "Choose how they told you." } };
  if (words.acceptedOn > today) return { fault: { field: "day", words: "That day is still to come. Choose the day they accepted." } };
  const body: RecordAcceptance = {
    version: words.version, clientRecordId: words.clientRecordId, acceptedBy: words.acceptedBy.trim(), how: words.how, acceptedOn: words.acceptedOn, note: note.trim() === "" ? null : note.trim(),
  };
  const checked = RecordAcceptanceSchema.safeParse(body);
  if (checked.success) return { body };
  const issue = checked.error.issues[0];
  switch (issue?.path[0]) {
    case "acceptedOn": return { fault: { field: "day", words: "Choose the day they accepted." } };
    case "acceptedBy": return { fault: { field: "name", words: issue.message } };
    default: return { fault: { field: "note", words: issue?.message ?? "That cannot be kept." } };
  }
}

/** The press, which says what it writes: "Record that Ada Client accepted version 2 by phone on 26 December". */
export function acceptPressWords(words: AcceptanceWords, today: string): string {
  const name = words.acceptedBy.trim();
  const day = dayInWords(words.acceptedOn, today);
  return ["Record that", name === "" ? "the client" : name, `accepted version ${String(words.version)}`, acceptedByHandWords(words.how), day === null ? null : `on ${day}`]
    .filter((part): part is string => part !== null).join(" ");
}

/** Above that press: the office speaks for the client, so it reads what it says yes to besides the price. `latest` is the
 *  newest version, or null while it cannot be read; of any other nothing is known here but that it may have payments. */
export function goesWithItWords(version: number, latest: { readonly version: number; readonly payload: Pick<ProposalVersionPayload, "quote" | "schedule"> } | null, eventDay: string | null, today: string): string | null {
  const its = `version ${String(version)}`;
  if (latest === null || latest.version !== version) return `If ${its} says when payments are due, that goes with it too.`;
  const { quote, schedule } = latest.payload;
  if (quote === null || schedule === undefined) return null;
  const said = scheduleSentence(schedule, eventDay, quote.currency, today, OF_CLIENT);
  return schedule.parts.length === 1 ? `With ${its} goes its payment: ${said.charAt(0).toLowerCase()}${said.slice(1)}` : `With ${its} go its payments: ${said}`;
}

/** An acceptance in the history that the client did not press themselves:
 *  "Accepted by phone on 26 December 2026, recorded by Catherine Tait." One
 *  from before the way and the day were kept says only who recorded it.
 *  `colleague`: no name once their account has gone or was emptied; undefined from an API that
 *  names nobody, and then it is the venue. */
export function acceptedByVenueWords(how: string | null | undefined, on: string | null | undefined, colleague: string | null | undefined): string {
  const day = venueLongDate(on ?? null);
  const who = colleague === undefined ? "the venue" : colleagueName(colleague) ?? FORMER_COLLEAGUE;
  return `${["Accepted", acceptedByHandWords(how), day === null ? null : `on ${day}`].filter((part): part is string => part !== null).join(" ")}, recorded by ${who}.`;
}
