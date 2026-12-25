import {
  ENQUIRY_OCCASION_KEYS, ENQUIRY_SENTENCE_MAX_LENGTH, GUEST_ENQUIRY_LIMITS, GuestEnquiryEmailSchema, isCalendarDate, isUsablePhone,
  normaliseEmail, normalisePhone, occasionLabel, type EnquirySentenceReading, type KnownCaller, type KnownCallers, type LogCallRequest, type LoggedCall,
} from "@omnitwin/types";
import { eventDateLong, guestsPhrase } from "./enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// A call being written down (T-1024): what the person typed, what was read
// from it, and what they put right. Pure, so every rule is tested directly;
// CallIntake.tsx draws it and desk-words.ts keeps it.
//
// A field shows what the person wrote in it, else what was read from their
// note. Once they have touched a field no later reading changes it, and when
// the note says something else there, the field says so.
// ---------------------------------------------------------------------------

export const CALL_FIELDS = ["name", "phone", "date", "guests", "occasion", "spaceId", "email"] as const;
export type CallField = (typeof CALL_FIELDS)[number];
/** Every field as its control holds it: "" for nothing. */
export type CallFields = Readonly<Record<CallField, string>>;

/** Whom the person said the caller is: somebody the venue knows, or somebody new. */
export type CallerChoice = { readonly contactId: string } | "new";

/** Their choice, with the number and address it was made for and whom the venue knew there then. */
interface CallerChosen {
  readonly who: CallerChoice;
  readonly at: string;
  readonly known: KnownCallers;
}

/** What an earlier press of the call came to: no answer came, so nobody can
 *  tell; or it is in the list as it was then, and has been changed here since.
 *  null while none was made, or none was kept. */
export type EarlierPress = "unanswered" | { readonly enquiryId: string | undefined } | null;

export interface CallWords {
  readonly venueId: string;
  /** What every press of it is sent under, so that it is one call. */
  readonly key: string;
  readonly earlier: EarlierPress;
  /** The note, as typed. */
  readonly sentence: string;
  /** The latest reading, with the note it was read from. */
  readonly read: { readonly sentence: string; readonly reading: EnquirySentenceReading } | null;
  /** Fields the person wrote themselves, or cleared. */
  readonly own: Partial<CallFields>;
  /** The date's box holds something that is not a whole date yet. */
  readonly dateUnfinished: boolean;
  /** They spoke to the caller; false for a message somebody left. */
  readonly spoke: boolean;
  /** Whom they chose; null while they have chosen nobody. */
  readonly caller: CallerChosen | null;
  /** The call is on its way. */
  readonly sending: boolean;
}

export function newCall(venueId: string): CallWords {
  return { venueId, key: crypto.randomUUID(), earlier: null, sentence: "", read: null, own: {}, dateUnfinished: false, spoke: true, caller: null, sending: false };
}

/** The number as the note has it, spaces and all, unless more than the number was read there. */
function phoneSaid(phone: EnquirySentenceReading["phone"]): string {
  if (phone === null) return "";
  return normalisePhone(phone.from) === phone.value && phone.from.length <= GUEST_ENQUIRY_LIMITS.phoneLength ? phone.from : phone.value;
}

function readFields(reading: EnquirySentenceReading | null): CallFields {
  return {
    name: reading?.name?.value ?? "",
    phone: phoneSaid(reading?.phone ?? null),
    email: reading?.email?.value ?? "",
    date: reading?.date?.value ?? "",
    guests: reading?.guests === null || reading?.guests === undefined ? "" : String(reading.guests.value),
    occasion: reading?.occasion?.value ?? "",
    spaceId: reading?.room?.value.spaceId ?? "",
  };
}

/** What every field shows. */
export function callFields(words: CallWords): CallFields {
  return { ...readFields(words.read?.reading ?? null), ...words.own };
}

/**
 * The same words as a call of its own, beside the one already in the list.
 * "Somebody else" was said for that one, which may have made their record by
 * now: it is not said again for them. Somebody chosen by name stays chosen.
 */
export function asAnotherCall(words: CallWords): CallWords {
  return { ...words, key: crypto.randomUUID(), earlier: null, caller: words.caller?.who === "new" ? null : words.caller };
}

/** Whether anything has been written that would be lost. */
export function isCallWritten(words: CallWords): boolean {
  return words.sentence.trim() !== "" || words.dateUnfinished || Object.values(words.own).some((value) => value.trim() !== "");
}

/** The note that has still to be read; null when there is none, or it has been. */
export function sentenceToRead(words: CallWords): string | null {
  const sentence = words.sentence.trim();
  return sentence === "" || sentence.length > ENQUIRY_SENTENCE_MAX_LENGTH || words.read?.sentence === sentence ? null : sentence;
}

/** The note changed. One emptied takes what was read from it along. */
export function withSentence(words: CallWords, sentence: string): CallWords {
  return { ...words, sentence, read: sentence.trim() === "" ? null : words.read };
}

/** A reading landed: kept only while the note is still the one it was read from. */
export function withReading(words: CallWords, sentence: string, reading: EnquirySentenceReading): CallWords {
  return words.sentence.trim() === sentence ? { ...words, read: { sentence, reading } } : words;
}

/** The person wrote in a field. */
export function withField(words: CallWords, field: CallField, value: string, dateUnfinished = false): CallWords {
  return { ...words, own: { ...words.own, [field]: value }, dateUnfinished: field === "date" ? dateUnfinished : words.dateUnfinished };
}

/** They took the note's word for a field after all. */
export function withFieldFromNote(words: CallWords, field: CallField): CallWords {
  const own = Object.fromEntries(Object.entries(words.own).filter(([name]) => name !== field));
  return { ...words, own, dateUnfinished: field === "date" ? false : words.dateUnfinished };
}

/** What the note says a field is, in words, when the field holds something else; null when it does not. */
export function noteDiffers(words: CallWords, field: CallField): string | null {
  const own = words.own[field];
  const reading = words.read?.reading ?? null;
  const said = readFields(reading)[field];
  if (own === undefined || reading === null || said === "" || said === own.trim()) return null;
  switch (field) {
    case "date": return eventDateLong(said) ?? said;
    case "occasion": return occasionLabel(said) ?? said;
    case "spaceId": return reading.room?.value.name ?? null;
    default: return said;
  }
}

/** Why what a field shows is only a guess; null when it was said plainly, or is the person's own. */
export function whyGuessed(words: CallWords, field: CallField): string | null {
  const reading = words.read?.reading ?? null;
  if (reading === null || words.own[field] !== undefined) return null;
  if (field === "date") return reading.date?.why ?? reading.dayNotRead?.why ?? null;
  return (field === "spaceId" ? reading.room : reading[field])?.why ?? null;
}

/** The parts of the note that are in no field, as written. */
export function notInAField(words: CallWords): readonly string[] {
  return words.read?.reading.notUnderstood ?? [];
}

// ---------------------------------------------------------------------------
// What cannot be kept as it is
// ---------------------------------------------------------------------------

export interface CallProblem {
  readonly at: CallField | "sentence";
  readonly says: string;
}

/** The whole number a guests box holds; null for none, NaN for anything else. */
function guestsIn(text: string): number | null {
  const typed = text.trim().replace(/^(\d{1,3}),(\d{3})$/u, "$1$2");
  if (typed === "") return null;
  return /^\d{1,6}$/u.test(typed) ? Number(typed) : Number.NaN;
}

/** What has to be put right before the call can be kept, in the order the box shows it. */
export function callProblems(words: CallWords): readonly CallProblem[] {
  const fields = callFields(words);
  const problems: CallProblem[] = [];
  const long = words.sentence.trim().length - ENQUIRY_SENTENCE_MAX_LENGTH;
  if (long > 0) problems.push({ at: "sentence", says: `The note is ${long.toLocaleString("en-GB")} characters too long to keep. Shorten it.` });
  if (fields.name.trim().length > GUEST_ENQUIRY_LIMITS.nameLength) problems.push({ at: "name", says: "That is too long for a name." });
  const phone = fields.phone.trim();
  const email = fields.email.trim();
  if (phone !== "" && (!isUsablePhone(phone) || phone.length > GUEST_ENQUIRY_LIMITS.phoneLength)) {
    problems.push({ at: "phone", says: "That is not a whole phone number." });
  } else if (phone === "" && email === "") {
    problems.push({ at: "phone", says: "A phone number or an email is needed, so that somebody can answer them." });
  }
  if (words.dateUnfinished) problems.push({ at: "date", says: "That date is not finished." });
  else if (fields.date !== "" && !isCalendarDate(fields.date)) problems.push({ at: "date", says: "There is no such day." });
  const guests = guestsIn(fields.guests);
  if (guests !== null && !(guests >= 1 && guests <= GUEST_ENQUIRY_LIMITS.guestCount)) {
    problems.push({ at: "guests", says: `Guests is a whole number, from 1 to ${GUEST_ENQUIRY_LIMITS.guestCount.toLocaleString("en-GB")}.` });
  }
  if (email !== "" && (email.length > 255 || !GuestEnquiryEmailSchema.safeParse(email).success)) {
    problems.push({ at: "email", says: "That is not a whole email address." });
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Whose record it joins
// ---------------------------------------------------------------------------

/** What the venue's people are looked up by: only a whole number and a whole address. */
export function callerHeldBy(fields: CallFields): { readonly phone: string | null; readonly email: string | null } | null {
  const phone = fields.phone.trim();
  const email = fields.email.trim();
  const held = {
    phone: isUsablePhone(phone) && phone.length <= GUEST_ENQUIRY_LIMITS.phoneLength ? phone : null,
    email: email.length <= 255 && GuestEnquiryEmailSchema.safeParse(email).success ? email : null,
  };
  return held.phone === null && held.email === null ? null : held;
}

const TITLES = new Set(["mr", "mrs", "ms", "miss", "mx", "dr", "prof", "sir", "lady", "lord", "rev"]);

function nameWords(name: string): readonly string[] {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "" && !TITLES.has(word));
}

/** Whether two names may be one person's: "Mrs Baird" and "Morag Baird", "S. Jones" and "Sarah Jones"; never "Tom Jones" and "Sarah Jones". */
export function mayBeOneName(one: string, other: string): boolean {
  const [a, b] = [nameWords(one), nameWords(other)];
  const [firstOfA, firstOfB] = [a[0], b[0]];
  if (firstOfA === undefined || firstOfB === undefined) return false;
  if (a.length === 1 || b.length === 1) return a.some((word) => b.includes(word));
  if (firstOfA === firstOfB) return true;
  const initial = (firstOfA.length === 1 || firstOfB.length === 1) && firstOfA.charAt(0) === firstOfB.charAt(0);
  return initial && a[a.length - 1] === b[b.length - 1];
}

/**
 * Who the caller is taken for until the person says otherwise; null when
 * nobody can be taken for them, and the call then joins no record.
 *
 * Whoever holds the address they gave comes first. A number is shared more
 * often (an office's switchboard, a couple's phone), so its holder is taken
 * for the caller only when no name was given or the names may be one
 * person's; a caller with another name is somebody new. So is one whose own
 * address nobody holds, when nothing says which holder of the number rang:
 * the server keeps to the address in the same way.
 */
export function takenFor(known: KnownCallers, name: string, email: string | null): CallerChoice | null {
  const only = (people: readonly KnownCaller[]): CallerChoice | null => {
    const [one] = people;
    return one !== undefined && people.length === 1 ? { contactId: one.contactId } : null;
  };
  const byAddress = known.people.filter((person) => person.matchedBy.includes("email"));
  const holders = byAddress.length > 0 ? byAddress : known.people;
  const named = name.trim() === "" ? [] : holders.filter((person) => mayBeOneName(person.name, name));
  if (named.length > 0) return only(named);
  if (byAddress.length > 0) return only(byAddress);
  if (name.trim() !== "") return "new";
  return (known.more ? null : only(holders)) ?? (email === null ? null : "new");
}

/** The number and the address written now, however the number is spaced. */
function reachedAt(words: CallWords): string {
  const held = callerHeldBy(callFields(words));
  return JSON.stringify([normalisePhone(held?.phone), normaliseEmail(held?.email)]);
}

/** The person said who the caller is, of those the venue knows there. */
export function withCaller(words: CallWords, who: CallerChoice, known: KnownCallers): CallWords {
  return { ...words, caller: { who, at: reachedAt(words), known } };
}

/**
 * What the person said of the caller, while it still stands. Somebody they
 * chose does while the venue knows them there. "Somebody else" was said of one
 * number and address and of the people shown for them: once another number
 * brings up somebody they were not shown, nothing has been said yet. With no
 * answer to go by (null), either stands for the number and address it was made for.
 */
export function choiceStanding(words: CallWords, known: KnownCallers | null): CallerChoice | null {
  const { caller } = words;
  if (caller === null) return null;
  const { who } = caller;
  if (known === null) return caller.at === reachedAt(words) ? who : null;
  const wasShown = (one: KnownCaller): boolean => caller.known.people.some((person) => person.contactId === one.contactId);
  const stands = who === "new"
    ? caller.at === reachedAt(words) || (!known.more && known.people.every(wasShown))
    : known.people.some((person) => person.contactId === who.contactId);
  return stands ? who : null;
}

/** Whom the call is sent for: the person's own choice while it still stands, else whom they are taken for. */
export function callerOf(words: CallWords, known: KnownCallers | null): CallerChoice | null {
  if (known !== null && known.people.length === 0) return null;
  const said = choiceStanding(words, known);
  if (said !== null || known === null) return said;
  const fields = callFields(words);
  return takenFor(known, fields.name, callerHeldBy(fields)?.email ?? null);
}

/** The call as it is sent. */
export function callRequest(words: CallWords, known: KnownCallers | null): LogCallRequest {
  const fields = callFields(words);
  const said = (text: string): string | null => text.trim() === "" ? null : text.trim();
  const caller = callerOf(words, known);
  return {
    sentence: said(words.sentence),
    name: said(fields.name),
    phone: said(fields.phone),
    email: said(fields.email),
    date: said(fields.date),
    guests: guestsIn(fields.guests),
    occasion: said(fields.occasion),
    spaceId: said(fields.spaceId),
    spoke: words.spoke,
    contactId: caller === null || caller === "new" ? null : caller.contactId,
    // Left out unless it is meant, for a server that does not know it yet.
    ...(caller === "new" ? { newPerson: true } : {}),
  };
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** What a call not logged yet is called in a list: whom it is from, else how it begins. */
export function callTitle(words: CallWords): string {
  const { name, phone, email } = callFields(words);
  const whom = [name, phone, email].map((said) => said.trim()).find((said) => said !== "");
  if (whom !== undefined) return whom;
  const note = words.sentence.trim().replace(/\s+/gu, " ");
  if (note === "") return "a call";
  return note.length > 40 ? `“${note.slice(0, 40).trimEnd()}…”` : `“${note}”`;
}

/** What the list says above the calls kept here: that they are not logged, only while that is certain. */
export function keptCallsSaid(calls: readonly CallWords[]): string {
  const one = calls.length === 1;
  if (calls.some((call) => call.earlier !== null)) return `You have not finished with ${one ? "a call" : "these calls"}:`;
  return `You have ${one ? "a call" : "calls"} not logged yet:`;
}

/** What was read, said once to somebody who cannot see the fields fill. */
export function readingSaid(reading: EnquirySentenceReading): string {
  const parts = [
    reading.name?.value, reading.phone === null ? undefined : phoneSaid(reading.phone), reading.email?.value,
    reading.date === null ? undefined : eventDateLong(reading.date.value) ?? reading.date.value,
    reading.guests === null ? undefined : guestsPhrase(reading.guests.value),
    reading.occasion === null ? undefined : occasionLabel(reading.occasion.value) ?? undefined,
    reading.room?.value.name,
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? "Nothing in the note could be put in a field." : `Read: ${parts.join(", ")}.`;
}

/** Beside the button: whose record the call will join, which may be further down than the person has looked. */
export function whereItGoes(caller: CallerChoice | null, known: KnownCallers | null): string {
  if (known === null || known.people.length === 0) return "Nothing is sent to the caller. Your team sees it in Venviewer.";
  if (caller === "new") return "The caller gets a record of their own. Nothing is sent to them.";
  const holder = caller === null ? undefined : known.people.find((person) => person.contactId === caller.contactId);
  return holder === undefined
    ? "It joins nobody’s record until you choose who rang. Nothing is sent to the caller."
    : `It joins ${holder.name}’s record. Nothing is sent to the caller.`;
}

/** What the desk says once the call is kept. */
export function loggedSaid(logged: LoggedCall): string {
  if (logged.person === null) return "More than one person the venue knows can be reached there, so it joined nobody’s record.";
  return logged.person.isNew ? `${logged.person.name} has a record now.` : `It joined ${logged.person.name}’s record.`;
}

/** The occasions the venue offers, in its order. */
export const OCCASION_CHOICES: readonly { readonly key: string; readonly label: string }[] =
  ENQUIRY_OCCASION_KEYS.map((key) => ({ key, label: occasionLabel(key) ?? key }));
