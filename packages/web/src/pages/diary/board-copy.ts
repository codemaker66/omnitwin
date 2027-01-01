// ---------------------------------------------------------------------------
// The Board — copy as data (T-493; Canon §18 copy locks, claim-safety
// doctrine). Every user-facing string lives here so the claim guard can
// sweep it: planning-support language only, no compliance vocabulary, and a
// confirmed booking is never a "strong enquiry".
//
// Every string uses Blake's hold words (26 September 2026): "Provisional",
// "1st option", "2nd option", "Joint 1st", "Confirmed". The internal words
// (pencil, ink, prospect, ladder position) never reach the screen: a hold is
// provisional, an ink is confirmed, and a prospect is "Interest only".
//
// A viewing (migration 0100) is a show-round: someone is shown a room. It is
// "Viewing" on a label and "the viewing" inside a sentence, and it is never a
// commitment of the date (Blake, 19 October 2026).
// ---------------------------------------------------------------------------

import { occasionLabel, type BookingLostReason } from "@omnitwin/types";
import { statedGuestCount } from "../../lib/stated-guest-count.js";

/** Why a booking was lost, in the words the person marking it chooses from
 *  (Blake, 19 October 2026). */
const LOST_REASON_WORDS: Readonly<Record<BookingLostReason, string>> = {
  price: "Price",
  date_taken: "Date taken by someone else",
  room_unsuitable: "Room or capacity didn't suit",
  chose_elsewhere: "Chose another venue",
  plans_changed: "Plans changed or cancelled",
  no_reply: "Stopped replying",
  other: "Other",
};

/** "Week of Mon, 21 Sept 2026" → "the week of Mon, 21 Sept 2026", so a
 *  range title reads inside a sentence; a day's title stands as it is. */
function rangePhrase(title: string): string {
  return /^(Week|Fortnight) of /u.test(title) ? `the ${title.charAt(0).toLowerCase()}${title.slice(1)}` : title;
}

/** "A", "A and B", "A, B and C". */
function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""}`;
}

/** Indexed as Date's getUTCDay: 0 is Sunday. */
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** 1 → "1st", 2 → "2nd", 11 → "11th": the option numbers in Blake's words. */
export function ordinal(rank: number): string {
  const mod100 = rank % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${String(rank)}th`;
  const suffix = rank % 10 === 1 ? "st" : rank % 10 === 2 ? "nd" : rank % 10 === 3 ? "rd" : "th";
  return `${String(rank)}${suffix}`;
}

/** A length of time inside a sentence: "2 h 30" never ends one line and
 *  begins the next. */
const unbroken = (duration: string): string => duration.replace(/ /gu, "\u00a0");

export const BOARD_COPY = {
  title: "The Diary",
 disclosure:
    "Planning support only. Venue staff review conflicts and turnaround gaps.",

  loading: "Opening the diary…",
  errorTitle: "The diary could not load.",
  /** A range on its way while the rooms stay on screen (roadmap N3). */
  opening: (rangeTitle: string): string => `Opening ${rangePhrase(rangeTitle)}…`,
  refreshing: "Refreshing the Diary…",
  /** A refresh that did not land: the board keeps what it last read, and
   *  says from when once that is a different minute. */
  refreshFailed: (at: string, readAt: string | null): string =>
    readAt === null || readAt === at ? `Couldn't refresh at ${at}.` : `Couldn't refresh at ${at}. Showing the Diary as it was at ${readAt}.`,
  rangeError: (rangeTitle: string): string => {
    const phrase = rangePhrase(rangeTitle);
    return `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)} could not be read.`;
  },
  retry: "Try again",
  refresh: "Refresh",
  noVenue: "Your account has no venue assigned — ask an administrator to link one.",
  /** The server refused this account the venue's diary: what the board had
   *  read has gone with it. */
  accessRefused: "Your account can no longer read this venue's diary, so nothing from it is shown — ask an administrator if it should.",
  readOnly: "Read-only · A venue coordinator can make changes.",
  /** The timeline inside the page: rooms down the side, time across. */
  timelineLabel: "Room timeline",
  emptyRange: "No bookings in this range.",
  showExited: "Show released & cancelled",
  /** The reduced toolbar (roadmap N3): what changes how the board is read,
   *  rather than where it looks, sits one step away. */
  viewMenu: { open: "View" } as const,
  /** A key printed beside its control's name, as its tooltip. */
  withKey: (name: string, key: string): string => `${name} (${key})`,

  // Three zooms, and only three (T-619). The month board was retired; an old
  // `?view=month` link lands on the week its date falls in.
  views: { day: "Day", week: "Week", "2w": "2W" } as const,

  /** The Command Centre card face (C1). Doors language, never compliance;
   *  the countdown is minute-granular on the shared board clock. */
  card: {
    doorsIn: (label: string): string => `Doors in ${label}`,
    /** A hold's decision age, in copper once a week or less remains (roadmap N3). */
    decidesToday: "Decides today",
    decidesTomorrow: "Decides tomorrow",
    decidesIn: (days: number): string => `Decides in ${String(days)} days`,
    decisionOverdue: "Decision overdue",
    guests: (count: number): string => `${String(count)} guests`,
    segments: { setup: "Setup", live: "Live", teardown: "Teardown" } as const,
    /** Beside a gap shorter than its room's changeover time (T-637). */
    tightGap: (needed: string): string => `needs ${needed}`,
  },

  /** The changeover sheet (T-637): a gap between two functions, the time the
   *  room needs, who set it, and, for the venue's administrators, the change.
   *  Durations arrive formatted as Venue settings shows them ("1 h 30"). */
  changeover: {
    title: "Changeover",
    close: "Close",
    gapLabel: (room: string, gap: string, before: string, after: string): string =>
      `Changeover in ${room}: ${gap} between ${before} and ${after}`,
    between: (before: string, endsAt: string, after: string, startsAt: string): string =>
      `${before} ends at ${endsAt}. ${after} starts at ${startsAt}.`,
    loading: "Reading the changeover times…",
    loadFailed: "The changeover times could not be read.",
    retry: "Try again",
    ruleHeading: "The time this room needs",
    noRule: (room: string): string =>
      `${room} has no changeover time yet, so the Diary does not check this gap.`,
    everyRoom: "This time is for every room without its own.",
    enough: "Enough time",
    short: (by: string): string => `${by} short`,
    unchecked: {
      provisional: "Checked once both functions are confirmed",
      closure: "Not checked beside a closure of the room",
      same_event: "Not checked between two days of one event",
    } as const,
    /** The board moved on under an open sheet. */
    changed: (was: string): string => `Changed while this was open. It was ${unbroken(was)}.`,
    movedTogether: "Changed while this was open. The gap is as long as it was.",
    gone: (before: string, after: string): string =>
      `${before} and ${after} no longer follow one another in this room.`,
    elsewhere: "The Diary is showing other dates now. This is the gap as it was last read.",
    keep: (duration: string): string => `Keep ${duration}`,
    change: "Change",
    changeLabel: (scope: string): string => `Change the time for ${scope}`,
    setForRoom: (room: string): string => `Set a time for ${room}`,
    minutes: "Minutes",
    minutesFor: (scope: string): string => `Minutes for ${scope}`,
    minutesHint: "Enter 0 to 1,440 minutes",
    save: "Save",
    saving: "Saving…",
    cancel: "Cancel",
    saved: (scope: string, duration: string): string => `${scope} now needs ${unbroken(duration)}.`,
    stale: (duration: string): string => `Someone changed this a moment ago. It now says ${unbroken(duration)}.`,
    exists: (duration: string): string => `This room already has its own time: ${unbroken(duration)}. It is shown above.`,
    saveFailed: "The time could not be saved. Try again.",
    /** "Save", or "Keep 1 h 30": whichever it was. */
    unheard: "The Diary did not say whether that time was saved. Press the same button again to find out.",
    /** A time saved unheard, found standing when another was saved over it. */
    earlierStands: (duration: string): string => `The time you saved before was stored: ${unbroken(duration)}. This one was not. Change it again if you need to.`,
    allTimes: "All changeover times",
    readOnly: "The venue's administrators set changeover times.",
  },

  /** What the board adds to the staff header's Find (Ctrl/Cmd-K): what it
   *  has read, under its own heading. */
  palette: {
    label: "On the board",
    kinds: { room: "Room", booking: "Booking", enquiry: "Enquiry" } as const,
    roomDetail: "Jump to lane",
    enquiryDetail: "Hold a date for it",
  },

  /** Lane rail extras (C1). */
  rail: {
    utilisationNote:
      "Booked share of this range.",
  },

  /** Create-in-context (T-619): the controls that open the drawer at the
   *  room and time the coordinator pointed at. */
  create: {
    cellLabel: (room: string, day: string): string => `New booking — ${room}, ${day}`,
    cellHint: "New",
    // A pointer picks a TIME on the lane; the keyboard, which has no
    // position to offer, picks the DAY the board is showing. The name says
    // the day, because the keyboard is who hears it.
    laneLabel: (room: string, day: string): string =>
      `New booking — ${room}, ${day}. Click the lane for a particular time.`,
  },

  /** The venue-wide list the Diary opens with (T-619, Blake's decision of
   *  26 September 2026): provisional holds whose decision date has passed or
   *  falls within the next seven days, whatever the booking's own date. */
  decisions: {
    title: "Decisions due",
    overdue: "Overdue",
    soon: "Next 7 days",
    empty: "No decision dates in the next 7 days.",
    option: (rank: number | null, jointFlag: boolean): string => {
      if (rank === null) return "Provisional";
      if (rank === 1 && jointFlag) return "Joint 1st";
      return `${ordinal(rank)} option`;
    },
    decideBy: (day: string): string => `Decide by ${day}`,
    wasDue: (day: string): string => `Decision was due ${day}`,
    noOwner: "No owner",
    roomUnknown: "Room not listed",
    more: (shown: number, total: number): string =>
      `Showing the ${String(shown)} most urgent of ${String(total)}.`,
  },

  /** The week on a phone (roadmap N3): day by day, in time order. */
  agenda: {
    label: "Bookings by day",
    free: "Nothing booked.",
    openDay: (day: string): string => `Open ${day} in Day view`,
    add: "Add",
    addLabel: (day: string): string => `Add a booking on ${day}`,
    continues: "continues from the day before",
  },

  /** The venue's contested dates for the year ahead (roadmap N3): each room
   *  and time more than one booking wants, with its ladder. The place words
   *  and decision dates are the decisions list's own. */
  contested: {
    title: "Contested dates",
    empty: "No date in the year ahead is wanted by more than one booking.",
    confirmed: "Confirmed",
    when: (room: string, day: string): string => `${room} · ${day}`,
    more: (shown: number, total: number): string =>
      `Showing the ${String(shown)} soonest of ${String(total)}.`,
  },
  today: "Today",
  previous: "Earlier",
  next: "Later",

  legend: {
    ink: "Confirmed",
    hold: "Provisional",
    prospect: "Interest only",
    internal_block: "House block",
    viewing: "Viewing",
    phase: "Occupancy footprint",
  } as const,

  lane: {
    inkCount: (count: number): string => `${String(count)} confirmed`,
    holdCount: (count: number): string => `${String(count)} provisional`,
  },

  block: {
    jointFirst: "Joint 1st",
    /** Joint 1st on a block too narrow for the words: the British "equal first". */
    jointFirstShort: "=1st",
    rank: (ordinal: string): string => `${ordinal} option`,
    unranked: "Provisional, no option yet",
  },

  drag: {
    grabHint: "Space lifts the block for arrow-key moves; Enter opens it.",
    /** Beside a booking dragged off the rooms, and once it is let go there. */
    outsideHint: "Let go here and it stays where it is.",
    outside: (title: string): string =>
      `${title.trim() === "" ? "That booking" : title.trim()} was let go outside the rooms, so it was not moved.`,
    blockedDrop: "That placement is blocked — the block returned to its slot.",
    /** One that a colleague took off these dates while it was being moved. */
    gone: (title: string): string =>
      `${title.trim() === "" ? "That booking" : title.trim()} is no longer on the board, so it was not moved.`,
    /** The same, where ended bookings are shown and it is drawn still. */
    ended: (title: string): string =>
      `${title.trim() === "" ? "That booking" : title.trim()} has ended since, so it was not moved.`,
  },

  drawer: {
    createTitle: "New booking",
    editTitle: "Booking details",
    convertTitle: "Hold a date for this enquiry",
    /** The drawer opened from an enquiry, booking a viewing instead. */
    viewingTitle: "Book a viewing for this enquiry",
    close: "Close",
    cancel: "Discard",
    submit: {
      create: "Add to the diary",
      edit: "Save changes",
      convert: "Hold the date",
      viewing: "Book the viewing",
    } as const,
    /** Neither moves the enquiry on: it stays at the stage it is at, new or
     *  in review. */
    convertNote: (name: string): string =>
      `A provisional date for ${name}. The enquiry stays at the stage it is at.`,
    viewingNote: (name: string): string =>
      `A viewing of a room for ${name}. It does not hold the date, and the enquiry stays at the stage it is at.`,
    /** What the drawer opened from an enquiry books: a hold, as it always
     *  has, or a viewing for the same enquiry. */
    convertChoice: {
      legend: "For this enquiry",
      hold: "Hold a date",
      viewing: "Book a viewing",
    } as const,
    hygieneLegend: "Keeping the hold current",
    hygieneNeeds: "A provisional hold needs a decision date, a next action and the day it is due.",
    /** Where a new hold's three details come from (T-1157): the venue's own
     *  rule, filled in to be read and changed, or why it fills nothing in. */
    holdRule: {
      reading: "Reading the venue's rule for holds…",
      filled: "Filled in from the venue's rule for holds. A change here is for this hold only.",
      sooner: "Filled in from the venue's rule for holds, but sooner than it says: this booking is close.",
      partly: (fields: readonly string[]): string => `From the venue's rule for holds: ${listNames(fields)}.`,
      tooClose: "This booking is too close for the venue's rule to give a date. The dates are yours to choose.",
      passed: "The day the venue's rule gives has passed already. The dates are yours to choose.",
      stepPassed: "From the venue's rule for holds, but its day for the next action has passed: choose one.",
      unread: "The venue's rule for holds could not be read. These details are yours to fill in.",
      /** Beside the button, for whoever has not scrolled to the dates. */
      says: (decision: string, nextAction: string | null): string =>
        `Decide by ${decision}.${nextAction === null ? "" : ` Next action by ${nextAction}.`}`,
      /** Once, to somebody who may set one, while the venue has none. */
      canKeep: "The venue can keep a rule that fills these in on every new hold:",
      set: "set it in Venue settings",
      newTab: " (opens in a new tab)",
    },
    /** Who may change a booking, for someone who may not. */
    readOnly: "Read-only booking details. A venue coordinator can make changes.",
    /** A booking that was released, expired, cancelled or lost. */
    ended: "This booking has ended. It is kept as a record and can no longer be changed.",
    /** The same, found out when a change to it was refused. */
    endedSince: "This booking has ended since you last saw it, so nothing was changed.",
    /** Confirmed bookings have the room and time asked for, by name where the
     *  board has read them. */
    slotTaken: (titles: readonly string[], room: string | null): string =>
      titles.length === 0
        ? "Another booking is confirmed in that room at that time, so nothing was changed."
        : `${listNames(titles)} ${titles.length === 1 ? "is" : "are"} confirmed in ${room ?? "that room"} at that time, so nothing was changed.`,
    ownerNote: "You will own this hold.",
    viewingOwnerNote: "You will host this viewing.",
    /** What a field needs, in plain words (roadmap N3). The schema's own
     *  words ("endsAt must be after startsAt", "Invalid uuid") never reach
     *  the booker; its hold requirements already read plainly and pass as
     *  they are. */
    problems: {
      optionTaken: "Another hold has this option.",
      room: "Choose a room.",
      titleMissing: "Give the booking a title.",
      titleLong: "Keep the title to 200 characters.",
      eventTypeLong: "Keep the event type to 80 characters.",
      startsMissing: "Choose when it starts.",
      endsMissing: "Choose when it ends.",
      endsBeforeStart: "It must end after it starts.",
      option: "The option is a whole number, 1 or more.",
      nextActionMissing: "Write the next action.",
      nextActionLong: "Keep the next action to 500 characters.",
      notesLong: "Keep the notes to 2,000 characters.",
      owner: "Choose who owns the hold.",
      date: "Enter a valid date and time.",
      /** A time the clocks jump over in spring: it does not happen that day. */
      skipped: "The clocks go forward that night and skip this time. Choose an earlier or a later one.",
      commitment: "Choose a commitment.",
      needsDecision: "A provisional hold needs a decision date.",
      needsNextAction: "A provisional hold needs a next action.",
      needsNextActionDate: "A provisional hold needs a date for its next action.",
      unreadable: "This booking cannot be saved as it stands. Close it and open it again.",
    },
    /** What already holds the room and time a new hold is placed in (roadmap
     *  N3); its option follows this ladder until the booker sets one. */
    ladder: {
      open: (room: string): string => `Nothing else holds the ${room} then.`,
      held: (holds: readonly { readonly title: string; readonly place: string }[]): string =>
        `Held then: ${listNames(holds.map((hold) => `${hold.title} (${hold.place.toLowerCase()})`))}.`,
      confirmed: (titles: readonly string[]): string =>
        `${listNames(titles)} ${titles.length === 1 ? "is" : "are"} confirmed then; a hold cannot be confirmed while ${titles.length === 1 ? "it stands" : "they stand"}.`,
      reading: "Reading that date…",
      unread: "That date could not be read, so no option is suggested.",
      readAgain: "Read it again",
    },
    // The edit drawer's facts (T-619). Each absence is stated as an answer
    // rather than left as a blank line to interpret.
    summaryLabel: "Booking summary",
    whenLabel: "When",
    roomLabel: "Room",
    roomUnknown: "Room not listed",
    decideByLabel: "Decide by",
    decisionWasDueLabel: "Decision was due",
    ownerLabel: "Owner",
    ownerUnassigned: "Nobody yet",
    clientLabel: "Client",
    clientNone: "No client linked",
    eventLabel: "Event",
    guestsLabel: "Guests",
    saveFailed: "That change could not be saved — nothing was altered.",
    /** The Diary gave no answer, or one that settles nothing: said where the
     *  button was pressed, with the way to find out. */
    unheard: {
      added: (title: string): string =>
        `The Diary did not say whether ${title} was added. Ask again to find out: it is not added twice.`,
      saved: "The Diary did not say whether this was saved. Ask again to find out: it is not saved twice.",
      ask: "Ask again",
      /** Said on the page once the drawer has gone. */
      left: (title: string): string =>
        `The Diary did not say whether ${title} was saved. Look for it on the board before you do it again.`,
      refusedAfter: (title: string, reason: string): string => `${title} was not saved. ${reason}`,
    },
    created: (title: string): string => `Added ${title} to the diary.`,
    saved: (title: string): string => `Saved ${title}.`,
    converted: (title: string): string => `Held a provisional date for ${title}.`,
    viewingBooked: (title: string): string => `Booked a viewing: ${title}.`,
    /** A viewing asked for that the enquiry already has in that room at that
     *  start, with another end, host, title or note. Nothing is booked or
     *  changed, and the drawer stays open with what was typed. `when`: the
     *  viewing that stands, as the summary says a booking's day and hours. */
    viewingExists: (when: string | null): string =>
      `This enquiry already has a viewing in this room starting then${when === null ? "" : ` (${when})`}, so nothing was booked and nothing written here was saved. To change that viewing, open it on the board.`,
    transitioned: (title: string, action: string): string => `${action}: ${title}.`,
    /** The booking's next step, under its facts (roadmap N3). */
    transitionsTitle: "Next step",
    /** A live hold's decision moved on (roadmap N3's Extend). */
    extendTo: (day: string): string => `Extend to ${day}`,
    extended: (title: string, day: string): string => `${title} now decides by ${day}.`,
    /** A next step pressed while the form holds changes nobody saved. A step
     *  that lands closes the drawer, and the changes with it, so it waits and
     *  names the fields, as their labels say them. */
    stepWaits: (fields: readonly string[]): string =>
      `Your changes to ${listNames(fields)} are not saved yet, so this step was not taken. Save or discard them first.`,
    planTitle: "Floor plan",
    planOpen: "Open the plan",
    /** Interest only has no event yet: making it provisional or confirmed
     *  makes one with it (the bind, migration 0090). */
    planWhenHeld: "The floor plan starts when this date is made provisional or confirmed.",
    /** The room list's first line while no room is chosen: an enquiry
     *  whose guest named none is not held on the room it is filed under. */
    chooseRoom: "Choose a room",
    fields: {
      kind: "Commitment",
      room: "Room",
      title: "Title",
      eventType: "Event type",
      startsAt: "Starts",
      endsAt: "Ends",
      rank: "Option",
      jointFlag: "Joint 1st",
      decisionAt: "Decision date",
      nextAction: "Next action",
      nextActionDueAt: "Next action due",
      notes: "Notes",
    } as const,
  },

  /** Go to date (roadmap N3): a date as it was said, and what each room
   *  holds that day. */
  goTo: {
    open: "Go to date",
    label: "Go to date",
    go: "Go",
    close: "Close",
    hint: "As you would say it: 5 Jun 27, 05/06/2027 or 5th June.",
    notADate: "The Diary cannot read that as a date. Try 5 Jun 27 or 05/06/2027.",
    /** Each booking in a room that day, as the board labels it. */
    confirmed: (title: string, time: string): string => `Confirmed, ${title}, ${time}`,
    /** `decision`: worded by `decision` below. */
    hold: (rank: number | null, jointFlag: boolean, title: string, time: string, decision: string | null): string => {
      const place = rank === null ? "Provisional," : rank === 1 && jointFlag ? "Joint 1st" : `${ordinal(rank)} option`;
      return `${place} ${title}, ${time}${decision === null ? "" : `, ${decision}`}`;
    },
    /** A hold's decision inside its line: "decides Tue 1 Dec", or once that
     *  moment has passed, the Diary's own "decision was due Mon 5 Oct". */
    decision: (day: string, passed: boolean): string => passed ? `decision was due ${day}` : `decides ${day}`,
    block: (title: string, time: string): string => `House block, ${title}, ${time}`,
    /** Another event's timed phase in a room it has no booking in (the board's
     *  occupancy footprint): its drinks in the Saloon while it holds the Grand Hall. */
    inUse: (eventName: string, phase: string, time: string): string => `In use for ${eventName} (${phase}), ${time}`,
    /** A line among several, its title left to the full list: "Confirmed
     *  08:00–11:00", "1st option 18:00–23:00, decides Tue 1 Dec". A hold's place
     *  is decisions.option. */
    brief: (place: string, time: string, decision: string | null): string =>
      `${place} ${time}${decision === null ? "" : `, ${decision}`}`,
    places: { confirmed: "Confirmed", block: "House block", inUse: "In use" },
    /** `from`: the night before's event ends in the small hours ("01:00"). */
    free: (interest: readonly string[], from: string | null): string => {
      const free = from === null ? "Free" : `Free from ${from}`;
      return interest.length === 0 ? free : `${free}, interest only from ${listNames(interest)}`;
    },
    /** How many of a day's rooms nothing holds, inside a sentence. */
    roomsFree: (free: number, total: number): string => total > 0 && free === total ? `all ${String(total)} rooms free`
      : free === 0 ? "no room free" : `${String(free)} of ${String(total)} rooms free`,
    /** A venue of one room names it. */
    oneRoom: (name: string, free: boolean): string => `${name} is ${free ? "free" : "taken"}`,
    /** A weekday said with the date that is not the date's own (0 is Sunday). */
    otherWeekday: (actual: number, said: number): string =>
      `That date is a ${WEEKDAY_NAMES[actual] ?? ""}, not a ${WEEKDAY_NAMES[said] ?? ""}.`,
  },

  /** Making an interest-only booking provisional (roadmap N3): a live hold
   *  carries its place, a decision date and a dated next action, so the
   *  drawer asks for them before it acts. */
  promotion: {
    question: (title: string): string => `Make ${title} provisional?`,
    needs: "A provisional hold has an option, a decision date and a dated next action.",
    confirm: "Make it provisional",
    saving: "Making it provisional…",
    keep: "Keep it as interest only",
    done: (title: string, place: string): string => `${title} is provisional, ${place.toLowerCase()}.`,
  },

  /** The lifecycle's confirmation (roadmap N3). A change that ends a
   *  booking's claim on its date says, before it runs, what ends, who stands
   *  first on the date afterwards and that nothing reaches the client. A
   *  booking's history keeps the reason; hold reminders go only to staff. */
  ending: {
    question: {
      released: (title: string): string => `Release ${title}?`,
      expired: (title: string): string => `Mark ${title} expired?`,
      lost: (title: string): string => `Mark ${title} lost?`,
      cancelled: (title: string): string => `Cancel ${title}?`,
    },
    confirm: { released: "Release it", expired: "Mark expired", lost: "Mark lost", cancelled: "Cancel the booking" },
    saving: { released: "Releasing…", expired: "Marking expired…", lost: "Marking lost…", cancelled: "Cancelling…" },
    done: {
      released: (title: string): string => `Released ${title}.`,
      expired: (title: string): string => `Marked ${title} expired.`,
      lost: (title: string): string => `Marked ${title} lost.`,
      cancelled: (title: string): string => `Cancelled ${title}.`,
    },
    /** "Grand Hall, Thu 17 Sept 18:00–23:00: the confirmed booking ends." */
    ends: (room: string, when: string, what: string): string => `${room}, ${when}: ${what} ends.`,
    what: {
      ink: "the confirmed booking",
      hold: "the provisional hold",
      prospect: "the interest",
      internal_block: "the house block",
      viewing: "the viewing",
    },
    /** A viewing's only exit is being called off: it says so in its own
     *  words, never "the booking" (migration 0100). */
    cancelViewing: "Cancel the viewing",
    /** Marking a booking lost may say why, from a short fixed list (Blake,
     *  19 October 2026); unchosen, the booking is still marked lost. */
    lostReason: {
      label: "Why it was lost (optional)",
      none: "No reason chosen",
      words: LOST_REASON_WORDS,
    },
    promoted: (titles: readonly string[]): string => `${listNames(titles)} ${titles.length === 1 ? "becomes" : "become"} 1st option.`,
    /** `place`: the hold's own, "1st option". */
    free: (holds: readonly { readonly title: string; readonly place: string }[]): string => holds.length === 1
      ? `${holds.map((hold) => `${hold.title}, ${hold.place}`).join("")}, can then be confirmed.`
      : `No confirmed booking then stands over ${listNames(holds.map((hold) => `${hold.title} (${hold.place})`))}.`,
    /** Holds the board cannot name: it has not read all their time, or two
     *  stand level. */
    ladderUnread: "Any hold behind it on that date moves up.",
    nothingSent: "Nothing is sent to the client.",
    noteLabel: "Reason (optional, kept with this change)",
    keep: "Keep it",
    nowFirst: (titles: readonly string[]): string => `${listNames(titles)} ${titles.length === 1 ? "is" : "are"} now 1st option.`,
    nowFree: (holds: readonly { readonly title: string; readonly place: string }[]): string => holds.length === 1
      ? `${holds.map((hold) => `${hold.title}, ${hold.place}`).join("")}, can now be confirmed.`
      : `No confirmed booking now stands over ${listNames(holds.map((hold) => `${hold.title} (${hold.place})`))}.`,
  },

  transitions: {
    prospect: "Make it interest only",
    hold: "Make it provisional",
    ink: "Confirm it",
    internal_block: "Make it a house block",
    // Never offered: no booking can become a viewing (the matrix lists no
    // move into one, and the API refuses it). A viewing is booked as its
    // own booking, which is what this says.
    viewing: "Book a viewing as its own booking",
    released: "Release",
    expired: "Mark expired",
    cancelled: "Cancel the booking",
    lost: "Mark lost",
  } as const,

  presence: {
    live: "Live",
    /** Before the first time colleagues' changes reach this page, and after
     *  that has stopped. */
    connecting: "Connecting…",
    offline: "Reconnecting…",
    here: (names: readonly string[]): string =>
      names.length === 0 ? "Only you are here." : `Also here: ${names.join(", ")}.`,
    screensTitle: "The screens on beyond this one. When no hallkeeper screen is on, an unowned request reaches the duty admin after the venue's window.",
  },

  trayEnquiries: {
    dragHint: "Drag a slip onto a room lane to hold its date.",
    dropAt: (time: string): string => `Hold at ${time}`,
    dropSeeking: "Drop on a room lane",
    title: "Open enquiries",
    empty: "No open enquiries right now.",
    more: (shown: number): string =>
      `Showing the ${String(shown)} newest open enquiries. Older ones are not listed here.`,
    convert: "Hold a date…",
    /** "Wedding · 120 guests · in 8 months": the lead is the enquiries
     *  desk's own ("today", "date has passed"), or `noDate`. */
    detail: (eventType: string | null, guests: number | null, when: string): string => {
      const stated = statedGuestCount(guests);
      const parts = [occasionLabel(eventType), stated === null ? null : `${String(stated)} ${stated === 1 ? "guest" : "guests"}`, when];
      return parts.filter((part): part is string => part !== null).join(" · ");
    },
    noDate: "date to be confirmed",
    /** The tile of an enquiry with no date, as the enquiries desk shows it. */
    openDate: { word: "Date", tbc: "TBC" },
    /** The date tile's name: pressing it shows that date on the board. */
    showDate: (spoken: string): string => `Show ${spoken} on the board`,
  },

  /** An enquiry the Enquiries desk sent here to hold a date for (roadmap N6).
   *  Each refusal says that no date was held, and why. */
  enquiryLink: {
    opening: "Opening the enquiry…",
    unread: "The enquiry could not be read, so no date was held.",
    notFound: "That enquiry could not be found, so no date was held.",
    otherVenue: (name: string): string => `${name}'s enquiry is for another venue, so no date was held here.`,
    noDateAsked: (name: string): string => `${name} did not ask for a date, so there is nothing to hold.`,
    closed: (name: string, state: string): string =>
      `${name}'s enquiry was ${state === "rejected" ? "declined" : state === "withdrawn" ? "withdrawn" : "closed"}, so no date was held.`,
    dismiss: "Dismiss",
  },

  /** Confirming by the venue's rule (T-1116). What a rule asks for, what is
   *  missing and what a confirmation rests on are said by @omnitwin/types and
   *  lib/confirm-words.ts, as the first screen says them. */
  confirming: {
    title: "What this venue asks for",
    confirmedTitle: "How it was confirmed",
    reading: "Reading what is on record…",
    unread: "What is on record for this booking could not be read. It is checked again when the booking is confirmed.",
    readAgain: "Read again",
    ready: "Ready to confirm.",
    readyForStaff: "Ready to confirm. Staff or an administrator can confirm it.",
    /** The same where the venue has closed the room then: it is not called ready. */
    onRecord: "All of it is on record.",
    onRecordForStaff: "All of it is on record. Staff or an administrator can confirm it.",
    notReady: "Not ready. It can be confirmed once the rest is on record.",
    notReadyReason: "Not ready. Until the rest is on record, it can only be confirmed with a written reason.",
    /** The proposal is for another day than the booking: nothing more on record would settle that. */
    notReadyDay: "Not ready. It can be confirmed once the two dates agree.",
    notReadyDayReason: "Not ready. Until the two dates agree, it can only be confirmed with a written reason.",
    openProposal: "Open the proposal",
    openProposals: "Open the Proposals desk",
    refused: (missing: string): string => `Not confirmed: ${missing}.`,
    /** Asked where the venue allows a booking to be confirmed all the same. */
    question: (title: string): string => `Confirm ${title.trim() === "" ? "this booking" : title.trim()} all the same?`,
    consequence: (missing: string): string =>
      `${missing.charAt(0).toUpperCase()}${missing.slice(1)}. This venue confirms a booking like that only with a reason. The reason is kept with the confirmation, and colleagues can read it.`,
    reasonLabel: "Why it is confirmed all the same",
    reasonHint: "Never write a card number here.",
    reasonMissing: "Write why first.",
    confirm: "Confirm with this reason",
    saving: "Confirming…",
    keep: "Leave it as it is",
    /** The press met a rule or a record that had changed. */
    since: "Not confirmed yet: this is not all on record.",
  },
  /** The bookings that can be confirmed now, across the venue. */
  ready: {
    title: "Ready to confirm",
    mark: "Ready to confirm",
    more: (shown: number, total: number): string => `Showing the ${String(shown)} soonest of ${String(total)}.`,
    none: "No booking is ready to confirm now.",
  },
  /** A booking opened from a notice, or from the first screen. */
  bookingLink: {
    opening: "Opening the booking…",
    unread: "The booking could not be read, so it was not opened.",
    notFound: "That booking could not be found.",
    otherVenue: "That booking is at another venue.",
  },

  confirmInk: {
    title: (name: string): string => (name.trim() === "" ? "Move this confirmed booking?" : `Move ${name.trim()}?`),
    from: "From",
    to: "To",
    body: "This booking is confirmed: the move changes the client's time or room.",
    confirm: "Move it",
    cancel: "Keep it where it is",
  },

  welcome: {
    title: "Using the Diary",
    intro:
      "Bookings use four commitment types.",
    entries: [
      {
        term: "Provisional",
        detail:
          "A 1st, 2nd or Joint 1st option, with an owner, a decision date and a next action. Provisional holds may overlap.",
      },
      {
        term: "Confirmed",
        detail:
          "Two confirmed bookings cannot share a room at the same time.",
      },
      {
        term: "House block & interest only",
        detail:
          "A house block reserves venue time. Interest only never holds the room.",
      },
      {
        term: "Viewing",
        detail:
          "A room shown to an enquirer. It never holds the date; the Diary warns when it falls during a confirmed booking, its set-up or clearing, or a house block.",
      },
      {
        term: "The tray",
        detail:
          "Open enquiries and overdue next actions.",
      },
      {
        term: "Keyboard",
        detail: "Space lifts a block for arrow-key moves. Enter opens it.",
      },
      {
        term: "Live",
        detail:
          "Colleagues' changes appear automatically.",
      },
    ],
    /** The board's keys (design system 4.4), printed as a legend. */
    keysTitle: "Keys",
    keys: [
      { keys: ["T"], does: "Today" },
      { keys: ["[", "]"], does: "Earlier and later" },
      { keys: ["G"], does: "Go to a date" },
      { keys: ["D", "W", "F"], does: "Day, week and fortnight" },
      { keys: ["O"], does: "Overview or timeline" },
      { keys: ["↑", "↓", "←", "→"], does: "Move round the overview" },
      { keys: ["N"], does: "New booking" },
      { keys: ["Ctrl", "K"], does: "Find anything" },
      { keys: ["Ctrl", "Z"], does: "Undo" },
      { keys: ["?"], does: "This guide" },
    ],
    dismiss: "Open Diary",
    reopen: "How the Diary works",
  },

  undo: {
    moved: (title: string): string => `Moved ${title}.`,
    action: "Undo",
    undone: "Move undone.",
    failed: "That move could not be saved — the board has been restored.",
    /** Stays until it is dismissed, so it says nothing of this moment. */
    unheard: (title: string): string =>
      `The Diary did not say whether ${title.trim() === "" ? "that booking" : title.trim()} was moved. Look where it stands on the board before you move it again.`,
    slotTaken: "Another booking is confirmed in that room at that time, so nothing was moved. The board is being read again.",
    /** A move refused because the booking ended or changed its standing as
     *  the move was made. */
    changedSince: (title: string): string =>
      `${title.trim() === "" ? "This booking" : title.trim()} has changed since you last saw it, so nothing was moved. The board is being read again.`,
    /** A move or an Undo refused because the booking was moved after the
     *  board here last read it (the owner's decision of 5 December 2026). */
    movedSince: (title: string): string =>
      `${title.trim() === "" ? "This booking" : title.trim()} has been moved since you last saw it, so nothing was changed. The board has been refreshed.`,
  },

  /** The notice after a move that left something on the old day (T-948). Its
   *  sentences are the desks' too: components/dashboard/moved-date-words.ts. */
  leftBehind: {
    about: (title: string): string => title.trim() === "" ? "This booking" : title.trim(),
    /** `stands`: "on Friday 12 March", or "from Friday 19 to Saturday 20 March". */
    heading: (stands: string | null, back: boolean): string => stands === null ? "No longer held"
      : !back ? `Now ${stands}` : stands.startsWith("on ") ? `Back ${stands}` : `Back as it was, ${stands}`,
    write: "Write a new version",
    open: "Open the proposal",
    of: (title: string): string => `, ${title}`,
    close: "Close this notice",
    waiting: (more: number): string => `Then ${String(more)} more moved ${more === 1 ? "booking" : "bookings"}.`,
  },

  /** A change refused because someone else changed the booking after the
   *  drawer opened it (the owner's decision of 5 December 2026: "Show both
   *  notes, let them choose"). Their words beside the person's, as the
   *  planner puts two versions of a layout. */
  seen: {
    notSaved: (when: string): string => `This booking was changed elsewhere ${when}, so nothing was saved.`,
    /** Said after notSaved only where a saved value is shown beside the draft. */
    shownBeside: "The saved version is shown beside yours.",
    notChanged: (when: string): string =>
      `This booking was changed elsewhere ${when}, so nothing was changed. It now stands as shown above.`,
    atTime: (time: string): string => `at ${time}`,
    onDay: (day: string, time: string): string => `on ${day} at ${time}`,
    savedElsewhere: (value: string): string => `Saved elsewhere: ${value}`,
    /** A detail the person wrote that the booking, as it now stands, no longer
     *  has (confirmed or ended elsewhere): never sent, said so they can copy it. */
    notSavedDetail: (label: string, written: string): string => `Not saved: ${label}, ${written}`,
    /** The label a "Not saved" line gives the reason typed for a step that no
     *  longer applies. */
    reason: "Reason",
    /** And the one chosen from the list for a loss. */
    lostReason: "Why it was lost",
    /** The group of the two notes, named for what it holds. */
    noteVersions: "The two versions of the note",
    /** Said in that group when Save is pressed before one of the three. */
    chooseNote: "Choose which note to keep, then save.",
    blank: "left blank",
    ticked: "ticked",
    notTicked: "not ticked",
    theirs: "Theirs",
    mine: "Mine",
    keepTheirs: "Keep theirs",
    keepMine: "Keep mine",
    keepBoth: "Keep both",
  },

  tray: {
    title: "Needs attention",
    /** An older server sends no venue-wide list: the board's range is all
     *  this panel has read, and it says so. */
    empty: "No overdue next actions in this range.",
    /** Needs attention across the venue (roadmap N3): next actions overdue or
     *  due within seven days, whatever the booking's date. */
    emptyVenue: "No next actions due in the next 7 days.",
    overdue: "Overdue",
    soon: "Next 7 days",
    /** Holds on the board with no place on their ladder yet. */
    noOption: "No option yet",
    noActionWritten: "No next action written.",
    wasDue: (day: string, owner: string | null): string => `Was due ${day} · ${owner ?? "No owner"}`,
    due: (day: string, owner: string | null): string => `Due ${day} · ${owner ?? "No owner"}`,
    more: (shown: number, total: number): string => `Showing the ${String(shown)} most urgent of ${String(total)}.`,
    open: (count: number): string =>
      `${String(count)} provisional ${count === 1 ? "hold needs" : "holds need"} attention`,
  },

  conflicts: {
    title: "Conflicts",
    none: "No conflicts detected in this range.",
    checksTitle: "What was checked",
    severity: {
      blocking: "Blocking",
      warning: "Warning",
      info: "Options",
    } as const,
    turnaround: {
      checked: "Turnaround gaps: checked",
      partial: "Turnaround gaps: partly checked",
      not_checked: "Turnaround gaps: not checked",
    } as const,
  },

  nowLabel: "Now",
} as const;
