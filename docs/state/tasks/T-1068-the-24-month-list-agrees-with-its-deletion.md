# T-1068: the 24-month pass's list of lone enquiries says what its deletion does

- Status: built on its branch. API only: one reading and its tests. No migration, no setting. Nothing merged.
- Impact: 2. Effort: small. Dependencies: none.
- Source: the review of December 2026.

## What was wrong

The nightly pass deletes an enquiry that belongs to no person in the People Book once nobody has been in touch about it for 24
months, unless a booking, a contract or a deposit keeps it. One reading, `loneEnquiryDue`, chooses whom the night looks at, 500 at
most, oldest first. The step that deletes asks the same reading again before and after it has locked the records, then decides for
itself. The two did not agree, in both directions:

- **It took in what the step keeps.** The reading did not follow the enquiry to its deal's event and the bookings on it, to the
  contract or deposit on a proposal that hangs off the deal alone, or to work on the deal and those proposals. The step does, and
  keeps such an enquiry. So it stayed on the list, among the oldest, and took one of the night's looks every night: 500 of them,
  and no newer enquiry would ever have been deleted.
- **It left out what the step would delete.** A booking made from the enquiry that sits in the event of a deal another live
  person now leads is that person's, and does not keep the enquiry. The reading counted it as keeping. Because the step asks the
  reading first, such an enquiry would have stayed past its 24 months, and nothing counted it.

Nothing has gone wrong yet: the first record falls due in 2028.

## What changed

`loneEnquiryDue` (`services/people-retention.ts`) now reads what the erasure of one lone enquiry reads (`findEnquiryRecords`,
then `lastInTouch` and `keptRecord` in `services/people-erasure.ts`), by the same links: the deals made from it, its own or led by
another live person; its proposals and its deals'; the events it, they and their layouts reach, by whichever road; and of those the
events that keep it, which leaves out another live person's. What the step does is untouched.

It reads more than before and takes less time, because each list of records is worked out once (`offset 0`; without it, 540 enquiries
ran past a 30-second limit). On a PC busy with other work, the just-in-time compiler off as the pass has it, all of one venue:

| made-up enquiries | the reading before | the reading now |
|---|---|---|
| 1,000 | 2.1 and 2.4 s | 2.2 and 2.3 s |
| 5,000 | 43.2 and 43.2 s | 19.4 and 20.9 s |

About 18 s of the 20.9 s at 5,000 is the older check that no live person holds the enquiry's address, which reads every person of the
venue for every enquiry; it is as it was. Asked again for one enquiry, as the step does, either takes about 20 ms.

## Held by

`packages/api/src/__tests__/people-erasure-postgres.test.ts`, "which lone enquiries a night looks at", on the migrated database:

- "puts one on the list exactly when the step would delete it: by every road to an event, whatever stands there and whoever's it is";
- "spends no night's look on one the step keeps, so the newer one behind them goes that night";
- "deletes one whose own booking stands in an event of another live person's deal, and leaves them the deal, the event and the
  booking".

## Going back

Reverting this change alone puts the older reading back. Nothing it did needs undoing: it writes nothing, and what the pass
deletes is decided by the step as before.
