import {
  PASS_ARRIVALS_SAID,
  SUPPLIER_PASS_LINE_TITLES,
  passLongDay as longDay,
  passMessage,
  passPlainDay,
  passShortDay as shortDay,
  saidTogether,
  type SupplierPassFacts,
} from "@omnitwin/types";
import type {
  SupplierPassArrival,
  SupplierPassBoard,
  SupplierPassLineChanged,
  SupplierPassScopeItem,
  SupplierPassSummary,
} from "../../api/supplier-coordination.js";

// ---------------------------------------------------------------------------
// The words of supplier passes (A Door for Everyone Outside, stage 1), for
// the staff sheet and the supplier's own page alike. Plain British English in
// the venue's clock: no system words, nothing claimed that nobody checked,
// and every "no" with a next step.
// ---------------------------------------------------------------------------

const DEFAULT_ZONE = "Europe/London";

function validDate(iso: string | null | undefined): Date | null {
  if (iso === null || iso === undefined) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

// The days, and the message staff copy, are the words that the pass's email is made of: one source for both
// (@omnitwin/types supplier-pass-message.ts).
export { longDay, passMessage, shortDay };

/** "14:02" on the venue's clock. */
export function clockTime(iso: string | null | undefined, timeZone: string = DEFAULT_ZONE): string | null {
  const date = validDate(iso);
  if (date === null) return null;
  return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
}

/** "Thu 15 Oct, 14:02". */
export function dayAndTime(iso: string | null | undefined, timeZone: string = DEFAULT_ZONE): string | null {
  const day = shortDay(iso, timeZone);
  const time = clockTime(iso, timeZone);
  return day === null || time === null ? null : `${day}, ${time}`;
}

/** "Updated 14:02, Thu 15 Oct". */
export function updatedWords(iso: string | null | undefined, timeZone: string = DEFAULT_ZONE): string | null {
  const day = shortDay(iso, timeZone);
  const time = clockTime(iso, timeZone);
  return day === null || time === null ? null : `Updated ${time}, ${day}`;
}

/** "Grand Hall", "Grand Hall and Saloon", "Saloon, Grand Hall and Hall of Fame". */
export function roomList(rooms: readonly string[]): string | null {
  return saidTogether(rooms);
}

/** "1 part" / "3 parts". */
export function partCount(count: number): string {
  return `${String(count)} ${count === 1 ? "part" : "parts"}`;
}

// ---------------------------------------------------------------------------
// The staff board.
// ---------------------------------------------------------------------------

export type PassState = "live" | "draft" | "withdrawn" | "ended";

export function passState(pass: SupplierPassSummary): PassState {
  if (pass.revokedAt !== null || pass.status === "revoked") return "withdrawn";
  if (pass.status === "draft" || pass.link === null) return "draft";
  return pass.live ? "live" : "ended";
}

/** The pass's link, said plainly. */
export function linkWords(pass: SupplierPassSummary, timeZone: string): string {
  switch (passState(pass)) {
    case "withdrawn": {
      const when = dayAndTime(pass.revokedAt, timeZone);
      return when === null ? "Withdrawn. The link no longer opens." : `Withdrawn ${when}. The link no longer opens.`;
    }
    case "draft":
      // Where the board speaks of emails, that it was not sent is said over this line.
      return pass.emailed === undefined ? "Not sent: no link made yet." : "No link made yet.";
    case "ended": {
      const until = shortDay(pass.expiresAt, timeZone);
      return until === null ? "The link no longer opens." : `Stopped working ${until}.`;
    }
    case "live": {
      const until = shortDay(pass.expiresAt, timeZone);
      const assumed = pass.expiryAssumed ? " (7 days after the event)" : "";
      return until === null ? "The link opens." : `Works until ${until}${assumed}.`;
    }
  }
}

/** A pass that still opens and will stop before the event's last moment, said with what mends it; null for any other.
 *  A pass keeps the date it was made with, so the Diary can move its event past it, and a person can choose a day
 *  before the event is over. */
export function stopsBeforeTheEvent(
  pass: SupplierPassSummary, eventLastMomentAt: string | null, timeZone: string, canIssue: boolean,
): string | null {
  const [stops, ends] = [validDate(pass.expiresAt), validDate(eventLastMomentAt)];
  if (passState(pass) !== "live" || stops === null || ends === null || stops.getTime() >= ends.getTime()) return null;
  const [stopDay, endDay] = [passPlainDay(pass.expiresAt, timeZone) ?? "", passPlainDay(eventLastMomentAt, timeZone) ?? ""];
  const said = stopDay === endDay
    ? `on ${stopDay} at ${clockTime(pass.expiresAt, timeZone) ?? ""}, before the event ends at ${clockTime(eventLastMomentAt, timeZone) ?? ""}`
    : `on ${stopDay}, before the event ends on ${endDay}`;
  return `This link stops ${said}. ${canIssue ? "Send a fresh pass." : "Ask the events team for a fresh pass."}`;
}

/** What is asked before a pass is withdrawn: whose, and what the press does. */
export function withdrawQuestion(pass: SupplierPassSummary): string {
  const link = !wentOut(pass) ? "Its link" : pass.emailed?.email.state === "sent" ? "The link we sent" : "The link they may have";
  return `Withdraw ${pass.title}'s pass? ${pass.link === null ? "It has no link yet, so nobody has it." : `${link} stops opening at once.`}`;
}

/** Whether its newest link went to them by email, for all anybody knows. */
export function wentOut(pass: SupplierPassSummary): boolean {
  return pass.emailed !== undefined && pass.emailed !== null && pass.emailed.email.state !== "not_sent";
}

/** Whether the holder has opened it and said they have read it. The name is
 *  whatever the holder of the link typed, so it is reported as given. */
export function readWords(pass: SupplierPassSummary, timeZone: string): string {
  const read = [...pass.acknowledgements].reverse().find((ack) => ack.status === "acknowledged");
  if (read !== undefined) {
    const when = dayAndTime(read.createdAt, timeZone) ?? "";
    return read.acknowledgedByName === null ? `Read ${when}.` : `Read ${when}. Name given: ${read.acknowledgedByName}.`;
  }
  const opened = dayAndTime(pass.openedAt, timeZone);
  if (opened !== null) return `Opened ${opened}; not marked as read yet.`;
  return passState(pass) === "live" ? "Not opened yet." : "Never opened.";
}

/** The newest question the holder sent, if it is the last thing they said. */
export function openQuestion(pass: SupplierPassSummary): SupplierPassSummary["acknowledgements"][number] | null {
  const last = pass.acknowledgements[pass.acknowledgements.length - 1];
  return last !== undefined && last.status === "needs_clarification" ? last : null;
}

/** What the office calls each line that a pass takes from the event's record, by the title it has there. */
const EVENT_LINES: readonly (readonly [title: string, word: string])[] = [
  [SUPPLIER_PASS_LINE_TITLES.guests, "guests"], [SUPPLIER_PASS_LINE_TITLES.meals, "times"], [SUPPLIER_PASS_LINE_TITLES.parts, "times"],
  [SUPPLIER_PASS_LINE_TITLES.dietary, "dietary needs"], [SUPPLIER_PASS_LINE_TITLES.arrival, "arrival"],
];

/** What a pass gives its holder, summarised for the board: the parts that were
 *  ticked for them, and where a pass holds none, what it says of the event. */
export function partsSummary(pass: SupplierPassSummary): string {
  if (pass.items.length === 0) return "No parts";
  const arrive = pass.items.find((item) => item.arrivalWindow !== null)?.arrivalWindow ?? null;
  const [first, ...others] = pass.items.filter((item) => !EVENT_LINES.some(([title]) => title === item.title));
  const said = first === undefined
    ? EVENT_LINES.filter(([title, word]) => (arrive === null || word !== "arrival") && pass.items.some((item) => item.title === title)).map(([, word]) => word)
    : [first.title, ...(others.length === 0 ? [] : [`${String(others.length)} more`])];
  const words = said.length < 2 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said[said.length - 1] ?? ""}`;
  const summary = [words === "" ? null : `${words.charAt(0).toUpperCase()}${words.slice(1)}`, arrive === null ? null : `${words === "" ? "Arrives" : "arrives"} ${arrive}`];
  return summary.filter((part) => part !== null).join(" · ");
}

/** "The plan changed on Thu 15 Oct at 16:10, after this pass was made." */
export function planChangedWords(iso: string | null, timeZone: string): string | null {
  const day = shortDay(iso, timeZone);
  const time = clockTime(iso, timeZone);
  if (day === null || time === null) return null;
  return `The plan changed on ${day} at ${time}, after this pass was made.`;
}

/** What the office calls a line of a pass from the event's own record. */
const LINE_FOR_THE_OFFICE: Readonly<Record<SupplierPassLineChanged["kind"], string>> = {
  guests: "Guests", meals: "Times", dietary: "Dietary needs", arrival: "Arrival",
};

/** The sentences of a line from the event's record, which come one under the other. */
export function sentencesOf(detail: string): readonly string[] {
  return detail.split("\n").map((sentence) => sentence.trim()).filter((sentence) => sentence !== "");
}

/** The same line as one run of words. */
export function inOneBreath(detail: string): string {
  return sentencesOf(detail).join(" ");
}

/** "Guests: the pass says “About 120 guests expected.” Now: “134 guests, guaranteed.”" */
export function lineChangedWords(change: SupplierPassLineChanged): string {
  const said = `${LINE_FOR_THE_OFFICE[change.kind]}: the pass says “${inOneBreath(change.said)}”`;
  return change.now === null
    ? `${said} ${change.kind === "arrival" ? "It is no longer on the Day Board." : "Nothing is recorded now."}`
    : `${said} Now: “${inOneBreath(change.now)}”`;
}

// ---------------------------------------------------------------------------
// The issue sheet.
// ---------------------------------------------------------------------------

/** A name as two people might write it: "Clyde  catering" is "Clyde Catering". */
export function sameName(a: string, b: string): boolean {
  const plain = (value: string): string => value.trim().toLocaleLowerCase("en-GB").replace(/\s+/gu, " ");
  return plain(a) === plain(b);
}

/** A supplier as the list names them: where another on file has the name too, with what tells them apart. */
export function supplierChoice(entry: SupplierPassBoard["suppliers"][number], onFile: SupplierPassBoard["suppliers"]): string {
  if (onFile.filter(({ name }) => sameName(name, entry.name)).length < 2) return entry.name;
  const apart = [entry.email, entry.contactName, entry.phone, entry.category].find((detail) => (detail ?? "").trim() !== "");
  return `${entry.name} (${apart ?? "on file twice"})`;
}

/** The Day Board's arrival that is this supplier's beyond doubt: the only one
 *  there under their name. With two of that name, or none, somebody chooses. */
export function theirArrival(arrivals: readonly SupplierPassArrival[], holderName: string): SupplierPassArrival | null {
  const named = arrivals.filter((arrival) => sameName(arrival.supplierName, holderName));
  return named.length === 1 ? named[0] ?? null : null;
}

/** "Clyde Catering, 14:30, the side door": an arrival as the sheet lists it. */
export function arrivalChoice(arrival: SupplierPassArrival): string {
  return `${arrival.supplierName}, ${arrival.arrivalWindow}`;
}

/** "Caterer" on the Day Board, "catering" on file and in the plan: one trade. */
const sameTrade = (a: string, b: string): boolean => sameName(a, b) || [a, b].every((trade) => /^\s*cater/iu.test(trade));

/** The parts a pass for this holder starts with: everything the plan names
 *  for that supplier. General notes are offered, never chosen for them; but
 *  where the plan names nothing for them, `trade` (what their record, or the
 *  Day Board, says they do) chooses the notes that it writes for that trade:
 *  the catering notes for a caterer. */
export function defaultScope(scope: readonly SupplierPassScopeItem[], supplierId: string | null, trade: string | null = null): readonly string[] {
  const theirs = supplierId === null ? [] : scope.filter((item) => item.supplierId === supplierId);
  const forTheirTrade = theirs.length > 0 || trade === null ? [] : scope.filter((item) => item.supplierId === null && sameTrade(item.category, trade));
  return [...theirs, ...forTheirTrade].map((item) => item.instructionId);
}

/** The parts that may go on a pass for this holder: theirs and the general
 *  notes, never a part the plan gives another supplier. */
export function offerableScope(scope: readonly SupplierPassScopeItem[], supplierId: string | null): readonly SupplierPassScopeItem[] {
  return scope.filter((item) => item.supplierId === null || (supplierId !== null && item.supplierId === supplierId));
}

/** What the holder will and will not see, said before anything is made. */
export function seeSentence(input: {
  readonly holder: string;
  readonly day: string | null;
  readonly rooms: string | null;
  readonly parts: number;
  /** How many of those parts have an arrival time. */
  readonly arrivals: number;
  /** The Day Board arrival that goes with them: "14:30, the side door". */
  readonly due: string | null;
  readonly hasAddress: boolean;
  readonly contact: { readonly name: string; readonly phone: string | null } | null;
}): { readonly will: string; readonly willNot: string } {
  const when = [input.day, input.rooms].filter((part): part is string => part !== null).join(", ");
  const ticked = `the ${partCount(input.parts)} you ticked`;
  const facts = [
    when.length > 0 ? when : "the day and room once the Diary has them",
    input.parts > 0 && input.arrivals === 0
      ? input.due === null ? `${ticked} (no arrival time is written on ${input.parts === 1 ? "it" : "them"})` : ticked
      : `${ticked}, with any arrival times`,
    ...(input.due === null ? [] : [`when to arrive (${input.due})`]),
    ...(input.hasAddress ? ["the venue's address"] : []),
    input.contact === null
      ? "the venue team as their contact"
      : `you as their contact (${input.contact.phone === null ? input.contact.name : `${input.contact.name}, ${input.contact.phone}`})`,
  ];
  return {
    will: `${input.holder} will see ${facts.slice(0, -1).join(", ")} and ${facts[facts.length - 1] ?? ""}.`,
    // A part is somebody's own note and goes as it was written, so what is
    // promised is about the rest of the pass, never about what the note says.
    willNot: "Each part goes word for word, so read it first: a price or a client's details written in one goes too. "
      + "Nothing else shows them prices, the client's details, other suppliers' parts or anything you did not tick.",
  };
}

/** "4 passes · 2 read · 1 question waiting", or how the board stands empty. */
export function boardSummary(passes: readonly SupplierPassSummary[]): string {
  if (passes.length === 0) return "No passes made for this event yet.";
  const current = passes.filter((pass) => passState(pass) !== "withdrawn");
  if (current.length === 0) return `${String(passes.length)} withdrawn; none open.`;
  const read = current.filter((pass) => pass.acknowledgements.some((ack) => ack.status === "acknowledged")).length;
  const questions = current.filter((pass) => openQuestion(pass) !== null).length;
  const parts = [`${String(current.length)} ${current.length === 1 ? "pass" : "passes"}`, `${String(read)} read`];
  if (questions > 0) parts.push(`${String(questions)} ${questions === 1 ? "question" : "questions"} waiting`);
  return parts.join(" · ");
}

/** Whether a pass belongs to this holder: the same supplier on file, or,
 *  for someone not on file, the same name. The API holds the same rule. */
export function sameHolder(
  pass: Pick<SupplierPassSummary, "supplierId" | "title">,
  holder: { readonly supplierId: string | null; readonly name: string },
): boolean {
  if (pass.supplierId !== null || holder.supplierId !== null) return pass.supplierId === holder.supplierId;
  return sameName(pass.title, holder.name);
}

/** The pass a fresh one for this holder replaces: the one that opens now,
 *  before a newer draft or one that has ended, which open nothing. Else their
 *  newest that has not been withdrawn. */
export function passToReplace(
  passes: readonly SupplierPassSummary[],
  holder: { readonly supplierId: string | null; readonly name: string },
): SupplierPassSummary | null {
  const theirs = passes
    .filter((pass) => passState(pass) !== "withdrawn" && sameHolder(pass, holder))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return theirs.find((pass) => passState(pass) === "live") ?? theirs[0] ?? null;
}

/** What is said over the message once a pass is ready: only what the message
 *  holds, and that no arrival time is in it when none is. */
export function messageCarries(input: Pick<SupplierPassFacts, "day" | "rooms" | "address" | "arrivals" | "contact">): string {
  const arrivals = input.arrivals.length;
  const held = saidTogether([
    ...(input.day !== null ? ["the day"] : input.rooms !== null ? ["the room"] : []),
    // passMessage gives three at most.
    ...(arrivals === 0 ? [] : [arrivals === 1 ? "the arrival time" : arrivals <= PASS_ARRIVALS_SAID ? "the arrival times" : "the first three arrival times"]),
    ...(input.address === null ? [] : ["the address"]),
    ...(input.contact === null ? [] : ["who to ask for"]),
  ]);
  return [
    "Copy the message and send it by text, WhatsApp or email.",
    ...(held === null ? [] : [`It carries ${held}, so it still helps with no signal.`]),
    ...(arrivals === 0 ? ["No arrival time is written on these parts, so the message gives none: tell them when to arrive."] : []),
  ].join(" ");
}

/** The calendar day of an instant on the venue's clock, as a date input
 *  holds it ("2026-10-31"). */
export function venueDateInput(iso: string | null | undefined, timeZone: string = DEFAULT_ZONE): string {
  const date = validDate(iso);
  if (date === null) return "";
  const parts = new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).formatToParts(date);
  const part = (type: string): string => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function zoneOffsetMinutes(instant: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(instant).find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const match = /GMT([+-])(\d{2}):?(\d{2})?/u.exec(name);
  if (match === null) return 0;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3] ?? "0"));
}

/** The last minute of a chosen day on the venue's clock, as an instant. A
 *  pass chosen to stop "on Saturday" works until Saturday night is over. */
export function endOfVenueDay(dateInput: string, timeZone: string = DEFAULT_ZONE): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(dateInput);
  if (match === null) return null;
  const wallClock = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 0);
  if (Number.isNaN(wallClock)) return null;
  const offset = zoneOffsetMinutes(new Date(wallClock), timeZone);
  return new Date(wallClock - offset * 60_000);
}
