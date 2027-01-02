// ---------------------------------------------------------------------------
// When ribbon copy — every user-facing string on the ribbon, as data
// (Day Board S2; docs/plan/hallkeeper-day-board-plan.md §2).
//
// Same doctrine as the Diary's board-copy.ts: planning-support language only.
// Turnaround is a GUIDELINE the team judges, never a requirement the tool
// enforces; the only hard wall the ribbon claims is the database's own
// ink-vs-ink exclusion. The claim-guard test pins the vocabulary.
// ---------------------------------------------------------------------------

/** What has become of a booking since the person last saw it: moved in time or
 *  to another room, confirmed (alone, or with either), taken out of the Diary
 *  (released, called off: no longer active), put on another event, or
 *  something else. */
export type BookingChange = "moved" | "moved-confirmed" | "room" | "room-confirmed" | "confirmed" | "left" | "other-event" | "changed";

/** "This booking has been moved since you last saw it, so nothing was changed." */
function changedSinceWords(booking: string, change: BookingChange, asked: "move" | "confirm"): string {
  const became: Readonly<Record<BookingChange, string>> = {
    moved: "has been moved",
    "moved-confirmed": "has been moved and confirmed",
    room: "has been moved to another room",
    "room-confirmed": "has been moved to another room and confirmed",
    confirmed: "has been confirmed",
    left: "has left the Diary",
    "other-event": "has been moved to another event",
    changed: "has been changed",
  };
  const isConfirmed = change === "confirmed" || change === "moved-confirmed" || change === "room-confirmed";
  const refused = asked === "confirm"
    ? (isConfirmed ? "there is nothing more to confirm" : "it was not confirmed")
    : (change === "changed" ? "nothing was saved" : "nothing was changed");
  return `${booking} ${became[change]} since you last saw it, so ${refused}.`;
}

export const RIBBON_COPY = {
  /** Rail heading over the strip. */
  heading: "When",
  disclosure:
    "Planning support only — turnaround gaps are guidance for the team's own judgement, never a ruling.",

  notInDiary: "This plan isn't in the Diary yet — times live in the Diary.",
  /** The bar has gone (its booking left the Diary or this room, or moved to
   *  another event) and the event has no booking left: it was in the Diary a
   *  moment ago, so "yet" would not be true. */
  noBookingNow: "This plan has no booking in the Diary now — times live in the Diary.",
  /** The plan's event has a booking in the Diary, but none in the plan's own
   *  room: the ribbon shows and changes only this room's booking. `where` is
   *  that booking's room and day ("Saloon, Wed 16 Sept"), with how many more
   *  there are. */
  notInThisRoom: (where: string): string => `This event is booked in another room: ${where} — times live in the Diary.`,
  elsewhere: (room: string | null, day: string, more: number): string =>
    `${room === null ? "" : `${room}, `}${day}${more > 0 ? `, and ${String(more)} more` : ""}`,
  openDiary: "Open the Diary",
  readOnly: "Read-only — booking times are changed by the house team.",
  loadFailed: "The Diary could not be reached, so the ribbon is resting.",
  tryAgain: "Try again",

  bufferWarning: (minutes: number, ruleName: string): string =>
    `Inside the ${ruleName} turnaround guideline (${String(minutes)} minutes). Planning support only — the team judges what is workable.`,
  pencilUnderInk: (title: string): string =>
    `Lands under "${title}" — a provisional hold here cannot be confirmed while that booking stands.`,

  inkConfirm: (range: string): string => `Move the confirmed booking to ${range}?`,
  inkConfirmYes: "Move it",
  inkConfirmNo: "Leave it",

  moved: (range: string): string => `Moved to ${range}.`,
  undo: "Undo",
  slotTaken: "That slot was just confirmed by someone else — the ribbon has been refreshed.",
  moveFailed: "The Diary could not record that change. The booking keeps its previous time.",
  /** The same failure's first sentence alone, where the second is not known
   *  to be true: the booking has left the Diary, a read has landed since, or
   *  the bar was held while no read had shown where the booking is. */
  moveNotRecorded: "The Diary could not record that change.",
  /** A move, an Undo or a confirmation the Diary refused, changing nothing,
   *  because the booking had been changed after this planner last read it:
   *  what changed, then what the person can do. It never says the ribbon
   *  shows where the booking stands: the bar is still at the refused place
   *  until the Diary has been read again, which may take a while. */
  changedSince: (change: BookingChange, asked: "move" | "confirm"): string => {
    const said = changedSinceWords("This booking", change, asked);
    switch (change) {
      case "moved":
        return asked === "move"
          ? `${said} Move it again from where it now stands if it still needs to change.`
          : `${said} Confirm it where it now stands if that time is right.`;
      case "room":
      case "room-confirmed":
        return `${said} The Diary shows where it stands.`;
      case "confirmed":
        return asked === "move" ? `${said} Move it again if it still needs to change: you will be asked first.` : said;
      case "moved-confirmed":
        return asked === "move"
          ? `${said} Move it again if it still needs to change: you will be asked first.`
          : `${said} Check the time it now stands at.`;
      case "left":
      case "other-event":
        return said;
      case "changed":
        return `${said} Check how it now stands before you ${asked} it.`;
    }
  },
  /** The refusal's first sentence alone, what happened: said in place of the
   *  whole where a time typed meanwhile was set aside, so the line gives one
   *  thing to do, not two. */
  changedSinceSaid: (change: BookingChange, asked: "move" | "confirm"): string => changedSinceWords("This booking", change, asked),
  /** The bar has gone from the booking a change was asked of to another of
   *  the event's bookings in this room (`where`: its day and hours), which can
   *  look just like it. */
  otherBookingShown: (where: string): string =>
    `The ribbon now shows another booking of this event in this room: ${where}. Check it is the one you mean before you change it.`,
  /** The refusal, said once the bar shows that other booking. */
  changedSinceOther: (change: BookingChange, asked: "move" | "confirm", where: string): string =>
    `${RIBBON_COPY.changedSinceOtherSaid(change, asked)} ${RIBBON_COPY.otherBookingShown(where)}`,
  changedSinceOtherSaid: (change: BookingChange, asked: "move" | "confirm"): string =>
    changedSinceWords(`The booking you asked to ${asked}`, change, asked),

  dragHint: "Drag to move · pull an end to resize · Shift for minute steps",
  keyboardHint:
    "Arrow keys move by 15 minutes, Shift+arrows by one; Alt+arrows adjust the end; Enter commits; Escape cancels.",

  announceMove: (range: string): string => `Proposed ${range}. Enter commits, Escape cancels.`,
  announceBlocked: (title: string): string =>
    `Stopped at "${title}" — two confirmed bookings cannot share a room.`,

  // --- goal 19 S6: typed entry, the client's proposal, the office's confirm,
  //     phase handles, the price line and the opt-in tick -------------------
  typedLabel: "Type a time",
  typedPlaceholder: "Type a time, like 12-4pm or 7 till 11",
  /** "7 for 7:30": a booking and a proposal hold a start and an end, and the
   *  start is the first time. What becomes of the second is said, never left
   *  to be found out. (To the office, Doors too: the booking starts with its
   *  set-up, so the first time is not when guests come.) No full stop: the
   *  echo it stands in adds one. A client can write to the office only about
   *  a time the house holds, which a proposal is from the moment it is sent. */
  secondTimeOffice: (time: string): string => `${time} is not set here: Doors and Live have their own markers`,
  secondTimeClient: (time: string): string => `${time} is not part of your proposal: once that is sent, tell the office with “Ask for something” in Event details`,
  /** The same once it has been sent. */
  secondTimeSent: (time: string): string => `${time} is not part of it: tell the office with “Ask for something” in Event details`,
  /** The same when the typed hours are the bar's own, so nothing is asked: a
   *  client who has never proposed has no time with the office yet. */
  secondTimeUnasked: (time: string, held: boolean): string =>
    `${time} is not set here: ${held ? "" : "once you have proposed a time, "}tell the office with “Ask for something” in Event details`,
  typedSet: "Set",
  typedBlocked: "That time is already booked in this room. Try another.",
  /** An Enter (or Set) pressed while a write was out, the bar was held or the
   *  bar's own move had no answer: the time is kept, and once the Diary has
   *  answered it is sent if the bar still stands where it stood at the press,
   *  or set aside with a sentence that says why. It is not promised either way. */
  typedKept: "The time you typed is not sent yet: it waits for the Diary to answer.",
  /** That kept time set aside, said while the field still holds it, when the
   *  booking now stands somewhere other than where the person knows it to be:
   *  where the bar showed it at the press, where the bar's own move or Undo
   *  then out or untold (or an untold one before it) went from or asked for,
   *  and where the person has moved it since; once one of those moves is told
   *  as made, where it put the booking, in place of the press and the moves
   *  before it. It has been moved by a change not made here (`where`: its
   *  hours, with its day when that changed too). */
  typedNotSentMoved: (where: string): string =>
    `The time you typed was not sent, because the booking has since moved to ${where}. Press Set to send it.`,
  /** The bar now shows another of the event's bookings in this room. */
  typedNotSentOther: (where: string): string =>
    `The time you typed was not sent, because the ribbon now shows another booking of this event in this room: ${where}. Check it is the one you mean before you press Set.`,
  /** The bar has gone: nothing of the event stands in this room. */
  typedNotSentGone: "The time you typed was not sent.",
  /** That kept time set aside, with the booking where the person last saw it
   *  drawn, was told it stood, or sent it: where the bar showed it at the
   *  press (it went, and came back), unless a move of theirs has been told as
   *  made since; where it stood before the bar's own move or Undo that was
   *  refused or never landed; or where the person has moved it. Nothing new is
   *  said of where it stands. */
  typedNotSent: "The time you typed was not sent. Press Set to send it.",
  /** What the client's side sees of everyone else's bookings in the room. */
  busySpan: "Booked",
  heldSpan: "Held",
  /** A booking stored without a title whose event has no name either (API-9):
   *  the office's word for it, and the client's for their own. */
  untitledBooking: "Untitled booking",
  clientUntitledBooking: "Your booking",
  venueRuleName: "venue's",
  clientHint: "Drag to move · pull an end to resize · or type a time, then propose it",
  clientDraftNote: "Nothing is booked yet. Place the bar where you would like your event, then propose that time to the office.",
  clientWaitingNote: "Proposed · waiting for the office to confirm.",
  clientConfirmedNote: "Confirmed by the office. Ask the office if it needs to change.",
  roomDayLoading: "Loading the room's day…",
  roomDayFailed: "The room's day could not be reached, so the ribbon is resting.",
  signedOut: "You have been signed out. Sign in again to see the room's day.",
  /** The day on screen could not be read again: what it shows is the last read. */
  roomDayStale: "The room's bookings could not be read again, so newer ones may be missing.",
  proposeConfirm: (range: string): string => `Propose ${range} to the office?`,
  /** Beside a time that is not wholly on the day drawn: the strip shows no other day's bookings. */
  dayNotShown: (day: string): string => `The bookings on ${day} are not shown here.`,
  proposeYes: "Propose this time",
  proposeNo: "Leave it",
  proposed: (range: string): string => `Proposed ${range} · waiting for the office.`,
  proposeFailed: "The office could not record that proposal. Your time keeps its previous place.",
  proposeSignedOut: "Nothing was proposed: you have been signed out. Sign in again, then propose your time.",
  /** Said before the read that follows it: neither claims the ribbon has been refreshed. */
  proposeDecided: "The office has confirmed your time, so only they can change it now.",
  proposeSlotTaken: "That slot was just confirmed by someone else.",
  confirmTime: "Confirm this time",
  /** What the press does, and no more: it writes to nobody. */
  confirmQuestion: (range: string, title: string): string =>
    `Confirm ${range} for ${title}? The Diary will show it as confirmed, and so will the client's own plan.`,
  confirmYes: "Confirm it",
  confirmNo: "Not yet",
  confirmed: (range: string): string => `Confirmed ${range}.`,
  confirmFailed: "The Diary could not confirm that. The time stays provisional.",
  handleHint: "Drag a marker to set setup, doors, live and clear-down. The bar's edges stay the booking.",
  handleSetup: "Setup",
  handleDoors: "Doors",
  handleLive: "Live",
  handleClearDown: "Clear-down",
  handleEnd: "Ends",
  handleSaved: "Phases saved.",
  /** A save that stored a marker the person did not move, at the time drawn
   *  for it: "Phases saved, with Live at 20:00." (a first Doors move writes
   *  the guests' arrival to Live as drawn). */
  handleSavedWith: (markers: readonly string[]): string => `Phases saved, with ${markers.join(" and ")}.`,
  /** Live moved where Doors is only drawn: nothing is sent, and the line
   *  offers to set Doors at the time shown, with the Live asked for. */
  doorsFirst: "Set Doors first. Live ends the guests' arrival, which starts at Doors.",
  doorsSetAt: (time: string): string => `Set Doors at ${time}`,
  doorsLeave: "Leave it",
  /** A question spoken with its choices, as the screen reader hears it when
   *  the question opens: "… Set Doors at 19:30, or Leave it." */
  askAloud: (question: string, yes: string, no: string): string => `${question} ${yes}, or ${no}.`,
  handleFailed: "The phases could not be saved. The markers show the saved times.",
  /** The same failure's first sentence alone, where the second would not be
   *  true: the saved times are not known yet, or the move was not saved. */
  handleNotSaved: "The phases could not be saved.",
  priceLine: (amount: string): string => `${amount} · the venue's current rate for this window`,
  /** What to do comes first: where the foot is short, the note gives way from its end. */
  priceNoSlot: "Ask the office for a price: the venue's price sheet has no slot for this window.",
  priceSameDayOnly: "A price is shown for same-day windows only.",
  tickOn: "Tick on snap: on",
  tickOff: "Tick on snap: off",
  tickHint: "A soft tick each time the bar snaps. Your choice, kept on this device only.",
} as const;
