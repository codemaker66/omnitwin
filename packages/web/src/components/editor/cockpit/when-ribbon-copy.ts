// ---------------------------------------------------------------------------
// When ribbon copy — every user-facing string on the ribbon, as data
// (Day Board S2; docs/plan/hallkeeper-day-board-plan.md §2).
//
// Same doctrine as the Diary's board-copy.ts: planning-support language only.
// Turnaround is a GUIDELINE the team judges, never a requirement the tool
// enforces; the only hard wall the ribbon claims is the database's own
// ink-vs-ink exclusion. The claim-guard test pins the vocabulary.
// ---------------------------------------------------------------------------

export const RIBBON_COPY = {
  /** Rail heading over the strip. */
  heading: "When",
  disclosure:
    "Planning support only — turnaround gaps are guidance for the team's own judgement, never a ruling.",

  notInDiary: "This plan isn't in the Diary yet — times live in the Diary.",
  /** The plan's event has a booking in the Diary, but none in the plan's own
   *  room: the ribbon shows and changes only this room's booking. */
  notInThisRoom: "This event is booked in the Diary, but not in this room — times live in the Diary.",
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
   *  what changed, then what the person can do. The ribbon reads the Diary
   *  again, so the bar shows the booking as it now stands. */
  changedSince: (change: "moved" | "room" | "confirmed" | "changed", asked: "move" | "confirm"): string => {
    const refused = asked === "move" ? "so nothing was changed" : "so it was not confirmed";
    switch (change) {
      case "moved":
        return asked === "move"
          ? `This booking has been moved since you last saw it, ${refused}. The ribbon now shows where it stands: move it again from there if it still needs to change.`
          : `This booking has been moved since you last saw it, ${refused}. The ribbon now shows where it stands: confirm it there if that time is right.`;
      case "room":
        return `This booking has been moved to another room since you last saw it, ${refused}. The Diary shows where it stands.`;
      case "confirmed":
        return asked === "move"
          ? `This booking has been confirmed since you last saw it, ${refused}. Move it again if it still needs to change: you will be asked first.`
          : "This booking has been confirmed since you last saw it, so there is nothing more to confirm.";
      case "changed":
        return `This booking has been changed since you last saw it, ${asked === "move" ? "so nothing was saved" : refused}. The ribbon now shows it as it stands.`;
    }
  },

  dragHint: "Drag to move · pull an end to resize · Shift for minute steps",
  keyboardHint:
    "Arrow keys move by 15 minutes, Shift+arrows by one; Alt+arrows adjust the end; Enter commits; Escape cancels.",

  announceMove: (range: string): string => `Proposed ${range}. Enter commits, Escape cancels.`,
  announceBlocked: (title: string): string =>
    `Stopped at "${title}" — two confirmed bookings cannot share a room.`,

  // --- goal 19 S6: typed entry, the client's proposal, the office's confirm,
  //     phase handles, the price line and the opt-in tick -------------------
  typedLabel: "Type a time",
  typedPlaceholder: "Type a time, like 12-4pm or 7 for 7:30",
  typedSet: "Set",
  typedBlocked: "That time is already booked in this room. Try another.",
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
  /** The venue day after the bar's could not be read, though the bar's own
   *  was: which hours are not known, so that none of them is taken for free. */
  laterUnread: (from: string): string =>
    `The room's bookings from ${from} could not be read, so a time that ends near then or later is not checked against them.`,
  proposeConfirm: (range: string): string => `Propose ${range} to the office?`,
  proposeYes: "Propose this time",
  proposeNo: "Leave it",
  proposed: (range: string): string => `Proposed ${range} · waiting for the office.`,
  proposeFailed: "The office could not record that proposal. Your time keeps its previous place.",
  proposeDecided: "The office has confirmed your time, so only they can change it now. The ribbon has been refreshed.",
  confirmTime: "Confirm this time",
  confirmQuestion: (range: string, title: string): string =>
    `Confirm ${range} for ${title}? The Diary will show it as confirmed, and so will the client.`,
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
