# T-948: a moved booking says what still carries the old date

- Status: In progress.
- Impact: 4. Effort: large. Dependencies: none. No migration and no setting.
- Source: the owner's decision of 19 December 2026: name it and offer. The office moved a held wedding from a Saturday to the Friday
  before, the enquiry, the deal and the proposal already sent went on saying the Saturday, and nobody was told.

## What changed

**The Diary, after a move to another day**
- A booking may stand on several days: Friday to set up, the wedding on Saturday. A record keeps its place among them, so a wedding
  on the second of two days is brought to the second of the new two, never to the day of the setting up. Where the booking has
  changed its length nobody can tell, and the person is asked: "Which day are the enquiry and the deal for now?"
- It says where the booking stands now, with Undo, and below it what still says the old day: "Still on Saturday 13 March: the
  enquiry, the deal, and the proposal Ailsa Grant has (sent 2 February)." The notice stays until it is closed, everything has come
  along, or the booking is put back.
- One press brings the enquiry and the deal: "Bring the enquiry and the deal to 12 March". The move itself never does it. A date that
  a colleague changed meanwhile is left as it is and said. Pressed twice, or after an answer that never came, it is done once.
- A date that was already another one before the move is not named, and nothing is said while another booking of the event stands on
  the old day.
- Moved twice, what the first move left is still named, with the offer to where the booking stands now.
- Undo puts the booking back. Where the dates had been brought along, they are named the same way, with the same offer.

**A proposal that was sent, or accepted**
- It is never changed. It is marked "Out of date: made for Saturday 13 March, the hall is held for Friday 12 March." on the proposals
  desk, on its deal and in the enquiry's panel, until a version for the new day has been sent or the booking stands on the old day
  again. The mark is worked out as the page is read; nothing of it is stored.
- "Write a new version" on the proposal says first what it does, then takes the proposal back in hand and goes to where the version
  is written. Its history says why.
- A version takes its day from the deal, or from the enquiry. Where that still says the old day the panel says so and offers to bring
  it along first.
- The client of a version from before each kept its own day reads the deal's date. That is said before the press.
- The mark and the notice change nothing on the client's page, and no email goes to anybody. Starting a new version does change it:
  the page then says "Changes were asked for on this version. The venue team will send the next one." The press says so first.

**The line at the top of the proposals desk** counts proposals that need their next version. It said that so many clients had asked
for changes, which is not so of one whose booking was moved.

**Who may**
- A deal's date is brought along by those who may edit a deal. An enquiry's is brought by those who may move the booking: by hand,
  only a platform administrator may change it once the enquiry is sent.
- Whoever may not read the venue's deals and proposals is told nothing of them, in the answer itself.

## Checks

- On PostgreSQL: `moved-date-postgres`, with bookings of one day and of several. The desk asks the database five times for a page without a sent proposal, as before, and six times for one with any number.
- Without a database: `moved-date` (the shared types), `diary-commands`, `bookings-routes`, `pool-work-after-a-commit`.
- In the web app: `DiaryBoardPage.left-behind`, `useLeftBehind`, `diary-left-behind`, `moved-date-words`, `ProposalsDesk.out-of-date`,
  `EnquiriesOutOfDate`, `OutOfDateProposals`, `PipelineDesk`, `role-capabilities`, and the suites beside them.
