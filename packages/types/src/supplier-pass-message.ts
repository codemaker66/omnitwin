import { z } from "zod";
import { greetedAs } from "./enquiry-letter.js";
import type { SentEmail } from "./enquiry-reply.js";
import { SUPPLIER_PASS_LINE_TITLES } from "./supplier-coordination.js";

// ---------------------------------------------------------------------------
// The words a supplier gets with their pass, by whichever way they go: the
// message staff copy into a text, and the letter the product emails. Both are
// made here from the same facts by the same lines, and so is what the desk
// shows before the press, so what a colleague reads is what the supplier gets.
//
// They hold what is on the supplier's own page and nothing else: no client's
// name, no price, no other supplier, and not the event's name, in which a
// client's often stands.
// ---------------------------------------------------------------------------

const DEFAULT_ZONE = "Europe/London";

// --- Days and times on the venue's clock --------------------------------------

function inTheZone(iso: string | null | undefined, options: Intl.DateTimeFormatOptions): string | null {
  if (iso === null || iso === undefined) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat("en-GB", options).format(date);
}

/** "Saturday 24 October". */
export function passLongDay(iso: string | null | undefined, timeZone: string = DEFAULT_ZONE): string | null {
  return inTheZone(iso, { weekday: "long", day: "numeric", month: "long", timeZone });
}

/** "Sat 31 Oct". */
export function passShortDay(iso: string | null | undefined, timeZone: string = DEFAULT_ZONE): string | null {
  return inTheZone(iso, { weekday: "short", day: "numeric", month: "short", timeZone });
}

/** "21 September". */
export function passPlainDay(iso: string | null | undefined, timeZone: string = DEFAULT_ZONE): string | null {
  return inTheZone(iso, { day: "numeric", month: "long", timeZone });
}

/** Joined as a person would say them: "a", "a and b", "a, b and c"; null for none. */
export function saidTogether(things: readonly string[]): string | null {
  if (things.length < 2) return things[0] ?? null;
  return `${things.slice(0, -1).join(", ")} and ${things[things.length - 1] ?? ""}`;
}

/** One line of what somebody typed: a line break in it is a space. */
function oneLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
}

// --- The facts ----------------------------------------------------------------

/** An arrival time on a pass, by the part it stands on; the Day Board's own has SUPPLIER_PASS_LINE_TITLES.arrival. */
export const SupplierPassArrivalTimeSchema = z.object({ title: z.string(), window: z.string() });
export type SupplierPassArrivalTime = z.infer<typeof SupplierPassArrivalTimeSchema>;

/** What the message and the letter say, each as it is said; null for what nobody has recorded. */
export const SupplierPassFactsSchema = z.object({
  venueName: z.string().nullable(),
  day: z.string().nullable(),
  rooms: z.string().nullable(),
  arrivals: z.array(SupplierPassArrivalTimeSchema).readonly(),
  address: z.string().nullable(),
  contact: z.object({ name: z.string(), phone: z.string().nullable() }).nullable(),
  /** The last day the link opens. */
  until: z.string().nullable(),
});
export type SupplierPassFacts = z.infer<typeof SupplierPassFactsSchema>;

export interface SupplierPassFactsSource {
  readonly venueName: string | null;
  readonly timeZone: string;
  readonly eventStartsAt: string | null;
  readonly rooms: readonly string[];
  readonly arrivals: readonly SupplierPassArrivalTime[];
  readonly address: string | null;
  readonly contact: { readonly name: string; readonly phone: string | null } | null;
  readonly expiresAt: string | null;
}

export function supplierPassFacts(source: SupplierPassFactsSource): SupplierPassFacts {
  return {
    venueName: source.venueName,
    day: passLongDay(source.eventStartsAt, source.timeZone),
    rooms: saidTogether(source.rooms),
    arrivals: source.arrivals,
    address: source.address,
    contact: source.contact,
    until: passShortDay(source.expiresAt, source.timeZone),
  };
}

/** How many arrival times the words carry; the page has them all. */
export const PASS_ARRIVALS_SAID = 3;

/** "Saturday 24 October, Grand Hall"; null while the Diary has neither. */
function whereAndWhen(facts: Pick<SupplierPassFacts, "day" | "rooms">): string | null {
  const said = [facts.day, facts.rooms].filter((part): part is string => part !== null).join(", ");
  return said === "" ? null : said;
}

/** When to come, where, and whom to ring: the lines that both the message and the letter carry. */
function factLines(facts: SupplierPassFacts): string[] {
  return [
    // The Day Board's arrival is for them, and not for one of their parts.
    ...facts.arrivals.slice(0, PASS_ARRIVALS_SAID).map(({ title, window }) =>
      title === SUPPLIER_PASS_LINE_TITLES.arrival ? `Arrive ${window}.` : `Arrive ${window} (${title}).`),
    ...(facts.address === null ? [] : [`Address: ${facts.address}.`]),
    ...(facts.contact === null ? [] : [`Questions: ${facts.contact.name}${facts.contact.phone === null ? "" : `, ${facts.contact.phone}`}.`]),
  ];
}

const worksUntil = (until: string): string => `The link works until ${until}.`;

// --- The message ----------------------------------------------------------------

/** The message staff paste into a text, WhatsApp or email. It carries the
 *  essentials itself, so it still helps with no signal at the kerb. */
export function passMessage(input: SupplierPassFacts & { readonly url: string }): string {
  return [
    `${input.venueName ?? "The venue"}: your brief for ${whereAndWhen(input) ?? "the event"}.`,
    ...factLines(input),
    `Your brief: ${input.url}`,
    ...(input.until === null ? [] : [worksUntil(input.until)]),
  ].join("\n");
}

// --- The letter -----------------------------------------------------------------

/** The page a pass takes the place of: when its email went, or null where a link of it was made and nobody can tell. */
export interface SupplierPassEarlierPage { readonly sentAt: string | null }

/** What a letter says of the link before this one. A link that was made may have reached them, unless it was emailed and
 *  that email certainly did not go. */
export function earlierPageOf(earlier: {
  readonly emailed: Pick<SentEmail, "state" | "sentAt"> | null;
  /** A link to it was ever made. */
  readonly handedOut: boolean;
}): SupplierPassEarlierPage | null {
  if (!earlier.handedOut || earlier.emailed?.state === "not_sent") return null;
  return { sentAt: earlier.emailed?.state === "sent" ? earlier.emailed.sentAt : null };
}

/** The one to speak of where there were several: the last that is known to have gone, else one that may have. */
export function lastPageOf(pages: readonly (SupplierPassEarlierPage | null)[]): SupplierPassEarlierPage | null {
  const had = pages.filter((page) => page !== null);
  const sent = had.flatMap(({ sentAt }) => sentAt === null ? [] : [sentAt]).sort((a, b) => Date.parse(b) - Date.parse(a));
  return sent[0] !== undefined ? { sentAt: sent[0] } : had[0] ?? null;
}

export interface SupplierPassLetterFacts extends SupplierPassFacts {
  /** The person or firm the pass is addressed to. */
  readonly addressedTo: string | null;
  readonly earlier: SupplierPassEarlierPage | null;
  /** The venue's clock, for the day the earlier page was sent. */
  readonly timeZone?: string;
}

/** The letter in its order: its words, the button, and what is said under it, each paragraph as its lines. */
export interface SupplierPassLetter {
  readonly subject: string;
  readonly opening: readonly (readonly string[])[];
  readonly button: string;
  readonly closing: readonly (readonly string[])[];
}

/** As long as any subject the desk sends. */
const SUBJECT_LENGTH = 200;

/** Cut between two characters, never through one written as a pair. */
function cutTo(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/u, "").trimEnd()}…`;
}

export function supplierPassLetter(facts: SupplierPassLetterFacts): SupplierPassLetter {
  const venue = oneLine(facts.venueName ?? "") || "the venue";
  const greeted = greetedAs(oneLine(facts.addressedTo ?? ""));
  const { earlier } = facts;
  const replaces = earlier === null ? null
    : earlier.sentAt === null ? "If you have an earlier link from us for this event, it no longer opens: this one takes its place."
      : `This takes the place of the page we sent on ${passPlainDay(earlier.sentAt, facts.timeZone) ?? "an earlier day"}: its link no longer opens.`;
  return {
    subject: cutTo(`Your ${earlier === null ? "" : "updated "}brief for ${facts.day ?? "the event"}: ${venue}`, SUBJECT_LENGTH),
    opening: [
      [greeted === null ? "Hello," : `Dear ${greeted},`],
      [oneLine(`Here is your brief for ${whereAndWhen(facts) ?? "the event"}.`)],
      // Whoever copies the message can add when to come. Nobody stands beside an email.
      [...(facts.arrivals.length === 0 ? ["No arrival time is written here yet: ask us when to come."] : []), ...factLines(facts)].map(oneLine),
      ...(replaces === null ? [] : [[replaces]]),
    ],
    button: SUPPLIER_PASS_LETTER_BUTTON,
    closing: [
      [`${facts.until === null ? "" : `${worksUntil(facts.until)} `}You do not need an account.`],
      ["Anybody with this link can read your brief, so send it on only to people who should see it."],
      [`You can also reply to this email. It reaches ${venue}.`],
    ],
  };
}

/** The words of the letter's button. */
export const SUPPLIER_PASS_LETTER_BUTTON = "Open your brief";

// --- When something moved in between ---------------------------------------------

/** What the email says otherwise than the sheet did when Send was pressed: the Day Board and the Diary win, and it is said. */
export function movedSinceShown(shown: SupplierPassFacts, sent: SupplierPassFacts): string[] {
  const [event, windows] = [whereAndWhen(sent), (facts: SupplierPassFacts) => saidTogether(facts.arrivals.map((arrival) => arrival.window))];
  const arrival = windows(sent);
  return [
    ...(event === whereAndWhen(shown) ? [] : [event === null ? "The event has no day in the Diary now, so the email gives none." : `The event is ${event} now, so the email says that.`]),
    ...(arrival === windows(shown) ? [] : [arrival === null ? "No arrival time is on it now, and the email says so." : `The arrival is ${arrival} now, so the email says that.`]),
    ...(sent.until === shown.until || sent.until === null ? [] : [worksUntil(sent.until)]),
  ];
}

// --- Whom it goes to --------------------------------------------------------------

/** As long as the column that keeps it. */
const ADDRESS_LENGTH = 255;

export type OneEmailAddress =
  | { readonly ok: true; readonly address: string }
  | { readonly ok: false; readonly why: "empty" | "several" | "not_whole"; readonly error: string };

/** The one address in what somebody typed, or in a supplier's record, which nobody ever checked. */
export function oneEmailAddress(typed: string): OneEmailAddress {
  const text = typed.trim();
  if (text === "") return { ok: false, why: "empty", error: "Type the email address it goes to." };
  if ((text.match(/@/gu) ?? []).length > 1) {
    return { ok: false, why: "several", error: "That is more than one address. A pass goes to one: leave the one it should go to." };
  }
  return text.length <= ADDRESS_LENGTH && z.email().safeParse(text).success ? { ok: true, address: text }
    : { ok: false, why: "not_whole", error: "That is not a whole email address. It looks like bookings@firm.example, with no spaces." };
}
