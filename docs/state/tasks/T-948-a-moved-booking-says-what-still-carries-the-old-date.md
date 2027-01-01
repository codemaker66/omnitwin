# T-948: a moved booking says what still carries the old date

- Status: In progress.
- Impact: 4. Effort: large. Dependencies: none. No migration and no setting.
- Source: the owner's decision of 19 December 2026: name it and offer. The office moved a held wedding from a Saturday to the Friday
  before, the enquiry, the deal and the proposal already sent went on saying the Saturday, and nobody was told.

## What changed

**The Diary, after a move to another day**
- An event may be on several days: Friday to set up, the wedding on Saturday, in one booking or in two. Nothing stored says which of
  them the wedding is on. So where the event is on more than one day now, the person is asked: "Which day is it now?", with a button
  for each day, and a list where there are more than four. No day is chosen for them or called likely. Where the event is still on the
  day that the records say, "It is right as it is" is an answer too. It writes nothing.
- It says where the booking stands now, with Undo, and below it what still says the old day: "Still on Saturday 13 March: the
  enquiry, the deal, and the proposal Ailsa Grant has (sent 2 February)." The notice stays until it is closed, everything has come
  along, or the booking is put back.
- One press brings the enquiry and the deal: "Bring the enquiry and the deal to 12 March". The move itself never does it. A date that
  a colleague changed meanwhile is left as it is and said. Pressed twice, or after an answer that never came, it is done once.
- An open record is named where its day is none of the event's days now, or where the booking that was moved stood on its day and went
  from it: as a whole, or by letting that day go. A day added in front or behind, while the booking goes on standing on the record's
  day, leaves nothing to say.
- Moved twice, what the first move left is still named, with the days as they are now.
- Undo puts the booking back, and what is as it was before the move is not named. Where the dates had been brought along, they are
  named again, with the days to choose from.

**A proposal that was sent, or accepted**
- It is never changed. It is marked "Out of date: made for Saturday 13 March, the hall is held for Friday 12 March." on the proposals
  desk, on its deal and in the enquiry's panel, until a version for the new day has been sent, or the booking and its deal are on the
  old day again. The mark is worked out as the page is read; nothing of it is stored.
- "Write a new version" on the proposal says first what it does, then takes the proposal back in hand and goes to where the version
  is written. Its history says why.
- A version takes its day from the deal, or from the enquiry. Where that still says the old day the panel says so and offers to bring
  it along first.
- Where the hall is held on the day of the client's version, and the deal says another, the mark says that: "Made for Saturday 13
  March. Its deal now says Sunday 14 March." If no hall is held on the deal's day either, as after an Undo, only the deal is wrong:
  the panel offers to bring it back, and no new version, which would be for the wrong day.
- Where the event is on several days, in one booking or in two, the panel asks which of them it is now, as the Diary does.
- The client of a version from before each kept its own day reads the deal's date. That is said before the press.
- The mark and the notice change nothing on the client's page, and no email goes to anybody. Starting a new version does change it:
  the page then says "Changes were asked for on this version. The venue team will send the next one." The press says so first.

**The line at the top of the proposals desk** counts proposals that need their next version. It said that so many clients had asked
for changes, which is not so of one whose booking was moved.

**Who may**
- A deal's date is brought along by those who may edit a deal. An enquiry's is brought by those who may move the booking: by hand,
  only a platform administrator may change it once the enquiry is sent.
- Whoever may not read the venue's deals and proposals is told nothing of them, in the answer itself.

**What it does not tell**
- One save that moves the wedding to the Friday and keeps the hall until the Saturday: from the booking that looks like a day added in
  front, and nothing is said. Nor is it where a booking of two days is moved by a day in two saves, first its end and then its start.
- Two bookings, the wedding moved first and the set-up then onto the wedding's old day: the second answer names nothing, because the
  event is on the records' day again. The first move did ask, and its question stands until it is answered or closed.
- Where the wedding's own booking is let go and only the set-up's is left, the hall is held for the set-up's day alone, and a proposal's
  panel offers that day.

## Checks

- On PostgreSQL: `moved-date-postgres`, with events on one day and on several, and a walk over bookings and moves made at random from a
  fixed seed: after a move no day is offered alone that is not the wedding's, and while no record says the wedding's day, an answer or a
  mark does. The desk asks the database five times for a page without a sent proposal, as before, and six times for one with any number.
- Without a database: `moved-date` (the shared types), `diary-commands`, `bookings-routes`, `pool-work-after-a-commit`.
- In the web app: `DiaryBoardPage.left-behind`, `useLeftBehind`, `diary-left-behind`, `moved-date-words`, `ProposalsDesk.out-of-date`,
  `EnquiriesOutOfDate`, `OutOfDateProposals`, `PipelineDesk`, `role-capabilities`, and the suites beside them.
