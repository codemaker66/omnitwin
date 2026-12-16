# T-915: the sales desks keep a colleague's work

- Status: in-progress. Local commits on `claude/audit-t798-sales-desk`; proof runs on hosted runners before a pull request.
- Impact: 4. Effort: 2 days. Dependencies: none. The Diary's own version of the first rule is in review as [#631](https://github.com/codemaker66/omnitwin/pull/631).
- Source: found by T-798, the whole-repository audit, December 2026, and confirmed by reading the code.

## What changes

Sales staff, managers and reviewers work in these desks all day, often several on the same record. Four places let one person's save, or one press, undo or misstate what a colleague had done, without a word.

- **A deal's next step and value (Pipeline desk).** One person sets a new next step and date; a colleague whose panel still holds the old deal saves a next step of their own, and the first was gone. The value editor did the same. Now the editor sends only what the person changed, with what they saw of it, and the API judges that under the deal's row lock. A field a colleague has changed since refuses the whole save: nothing is written, the panel takes the deal as it stands, says "This deal was changed elsewhere at 15:32, so nothing was saved. The saved version is shown beside yours.", and the person's words stay in the box with "Saved elsewhere: ..." under each field both changed. A field the person left alone takes the saved value. Pressing Save again saves knowingly. The quote's total taken with "Use £..." says "..., so nothing was changed. It now stands as shown above." instead.
- **A venue in the competitor set (Pricing desk).** Change sent every field from the form's old copy, so saving a new reason put back a colleague's old price-page address and turned the weekly check they had allowed off. Now only the fields changed are sent, with what was seen of each, and the API writes only those, over the venue as it stands under its row lock. A field a colleague has changed since is refused as for a deal, in the same words, of "This venue".
- **An archived won deal (Clients desk).** Archive is the only move a won deal offers, and it cannot be undone; the client's won figure then dropped it. The contact's profile now says of each deal whether it was won: won now, or archived straight from won, read from the stage its newest move into archived came from, as an archived proposal's acceptance is already read. A deal moved out of won before it was archived is not counted.
- **A review decision before the version has loaded (Reviews desk).** Approve, Ask for changes and Reject were open while the submitted version was still loading or had failed to load, and sent no version, so the API decided on its latest, unseen. They now wait, with "Reading the submitted plan…" or "The submitted plan could not be read." and Try again where they are, and every decision names the version shown. Withdraw names none and stays open. A layout with no submitted version on record is decided as before: Ask for changes and Reject are recorded without a version, and Approve is refused by the API, which approves only a stored version.

The shape is the Diary's (#631): a change says what the person saw of exactly the fields it changes; the API refuses it with a code of its own (`OPPORTUNITY_CHANGED_SINCE_SEEN`, `COMPETITOR_CHANGED_SINCE_SEEN`), the fields and the record as it stands; two people changing different fields both still save. The words are the Diary's, with "deal" or "venue" for "booking". The desks' sentences are in one file, `packages/web/src/components/dashboard/changed-elsewhere.ts`.

While it goes live: a page from before says nothing of what it saw and saves as before (for a competitor, the API now writes only the fields named, but an older page names them all). A new deal page meeting the API from before has its word dropped and saves as before. A new competitor page meeting the API from before is refused for the word, and sends the change again without it. A new Clients page meeting the API from before counts by stage, as before. No migration.

## Other figures that count won deals

- The Pipeline desk's stage counts and values count deals by where they stand now; the desk shows only the open stages. Not changed.
- Executive analytics counts accepted proposals, archived ones included, by the same history rule, and the pipeline value counts open deals only. Not affected.
- The competitor watch counts deals lost to a rival from the loss record, which archiving leaves alone. Not affected.
- No export counts won deals.

## Checked

- Not yet. The proof is written: the deal and competitor cases on PostgreSQL through the real routes, two people in both orders, a colleague's change landing while a save waits for the row lock, two saves at once; the profile case on the migrated database; the desks' own cases for each moment a colleague's change can arrive; a planted fault for each rule; each new case run on master's code.

## Open

- A colleague's change is learnt of when Save is pressed, not before.
- The deal panel's other writes (a stage move has its own guard; follow-ups and notes add rather than replace) are unchanged.
- A competitor page from before still sends every field and can still put a colleague's back, until it is reloaded.
- The Clients desk's deal rows and timeline still say "Archived" of an archived won deal: true, but not that it was won.
