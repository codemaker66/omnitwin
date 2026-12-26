# T-1113: the files sent for an enquiry go when the enquiry goes

- Status: In review, in the pull request that adds this file. API only. No migration, no page.
- Impact: 3. Effort: an hour. Dependencies: none.
- Source: a reading of what the nightly clean-up knows about uploads.

## What it does

The nightly clean-up deletes uploads that belong to nothing, the stored object first and its row after. It takes three
kinds: a loadout's photograph and a night's that nothing names, and a file sent for an enquiry (`files.context` is `enquiry`), once no such enquiry stands and the file is a day old. The same locks, the
same limit of 200 a night and the same rule for an object that cannot be deleted: its row stays, is counted, and is tried again the
next night.

It writes these apart from the others: "Deleted 5 orphaned file(s) and their stored objects, 3 of them sent for an enquiry that is
gone; kept 2 whose object could not be deleted". `POST /admin/cleanup` answers the same number as `deletedEnquiryFiles`.

## Gone, or not there yet?

| The enquiry | Its files |
|---|---|
| stands, in any state: a draft nobody ever sent, under way, or put away | stay with it, however old they are |
| is gone | go in the first run after they are a day old |
| goes in the moment between the upload's address being given and the file arriving | go in the first run after they are a day old |

There is no "not there yet" in the product. `POST /uploads/presigned` gives an address only for an enquiry that is there, and answers
403 for any other. One place in the code deletes an enquiry, the erasure of a person or of an enquiry past 24 months, and no code brings
one back under its id. An enquiry copied back by hand from a backup comes without its files once the clean-up has run, so
[disaster recovery](../../operations/disaster-recovery.md) says to stop the clean-up until such a copy is complete.

## How many to expect

None or a handful. No page of the product offers to send a file with an enquiry: the web app uploads photographs for a loadout and
evidence for competitor prices. Only somebody calling the API themselves can have sent one.

## Taking it back

A plain revert, at any time. Nothing stored depends on it. A file that has been deleted does not come back: the pass really deletes,
as it does for the other two kinds.

## Held by

`cleanup-orphaned-files-postgres` on PostgreSQL: enquiries that stand, in every state there is, keep their files, and one that goes takes its
own; a file younger than a day waits; one whose object could not be deleted keeps its row and is counted once it has gone; and no
file of another kind is touched, though no enquiry has the id it stands under. `run-cleanup` and `admin-dietary-retention`: the
number in the log and in the answer.

## Open

- A file of an enquiry that the venue keeps, when the person asks to be erased, is looked at by hand, as the runbook says.
