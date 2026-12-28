import {
  JOIN_TO_ENQUIRY, NO_PROPOSAL_JOINED, longDay, occasionLabel, whatIsMissing, type BookingReadiness, type ConfirmRule, type JoinOption, type JoinOptions,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// The words for saying whose a booking is, in its drawer (T-1116).
// ---------------------------------------------------------------------------

/** "Fiona MacLeod's enquiry", as it stands in a sentence. */
export function whose({ kind, name }: Pick<JoinOption, "kind" | "name">): string {
  return name === null ? `the ${kind} that gives no name` : `${name}'s ${kind}`;
}

function bookingDays({ from, to }: Pick<JoinOptions, "from" | "to">): string {
  return from === to ? longDay(from) : `${longDay(from)} to ${longDay(to)}`;
}

/** "Open enquiry · Wedding · 120 guests · Saturday 10 May 2031", and nothing for what it does not say. The day is
 *  left out where the list it stands in is of that day (`listDay`), and says so above it. */
export function optionLine({ kind, eventType, guests, day }: JoinOption, listDay: string | null = null): string {
  return [
    kind === "proposal" ? "Accepted proposal" : "Open enquiry",
    occasionLabel(eventType),
    guests === null ? null : `${String(guests)} ${guests === 1 ? "guest" : "guests"}`,
    day === null ? "names no date" : day === listDay ? null : longDay(day),
  ].filter((part) => part !== null).join(" · ");
}

/** Both dates, where they are not the same: said before the press. */
export function twoDates({ kind, day }: JoinOption, booking: Pick<JoinOptions, "from" | "to">): string | null {
  if (day === null || (booking.from <= day && day <= booking.to)) return null;
  return `Their ${kind} is for ${longDay(day)}, and this booking is for ${bookingDays(booking)}.`;
}

/** What a booking lacks, as its own drawer says it: the way to join it stands there, below the words. */
export function missingHere(rule: ConfirmRule, readiness: Pick<BookingReadiness, "basis" | "unknown" | "days" | "depositFor" | "enquiry">): string {
  return readiness.unknown === "no_proposal" && readiness.enquiry === undefined
    ? `${NO_PROPOSAL_JOINED}. “${JOIN_TO_ENQUIRY}”, below, says whose it is` : whatIsMissing(rule, readiness);
}

export const JOIN_COPY = {
  press: JOIN_TO_ENQUIRY,
  pressAnother: "Join it to another enquiry",
  /** Joined, and nothing on record for it yet. */
  waits: (name: string | null): string => `It is joined to ${whose({ kind: "enquiry", name })}, which has no proposal yet.`,
  question: "Whose booking is this?",
  consequence: "Press the one it is for. The booking keeps its option, its owner and its times, and you can undo it here.",
  sameDay: (booking: Pick<JoinOptions, "from" | "to">): string => `For ${bookingDays(booking)}`,
  noneThatDay: (booking: Pick<JoinOptions, "from" | "to">): string => `No open enquiry and no accepted proposal is for ${bookingDays(booking)}.`,
  reading: "Reading the enquiries for that day…",
  unread: "The enquiries and proposals could not be read.",
  readAgain: "Read again",
  search: "Search the others by name",
  searchHint: "Two letters or more.",
  searching: "Searching the enquiries and proposals…",
  found: (count: number): string => `${String(count)} found.`,
  foundFor: (search: string): string => `With “${search}” in the name`,
  noneFound: (search: string): string =>
    `Nothing found for “${search}”. Closed enquiries are not shown, nor one whose dates already lead to more than one event.`,
  more: "There are more than these. Write more of the name.",
  leave: "Leave it as it is",
  joining: (option: JoinOption): string => `Joining it to ${whose(option)}…`,
  joined: (option: JoinOption): string => `Joined to ${whose(option)}. Its option, its owner and its times are as they were.`,
  undo: "Undo",
  undoing: "Putting it back…",
  undone: "Undone. This booking is as it was before.",
  notJoined: "Not joined.",
  notUndone: "Not undone.",
  changedSince: "This booking was changed elsewhere since. It is shown as it stands now.",
  unheardJoin: "The Diary did not say whether this booking was joined. Ask again to find out: it is not joined twice.",
  unheardUndo: "The Diary did not say whether this was undone. Ask again to find out: it is not undone twice.",
  ask: "Ask again",
} as const;
