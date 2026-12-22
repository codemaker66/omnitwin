# T-988: a passed change goes live by auto-merge, and the review blocks only serious faults

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: an hour. Dependencies: none. No product code changes.
- Source: two decisions Blake made on 21 December 2026, on the measurement below, so that a finished change goes live sooner.

## What changes

`.claude/conventions/shipping-changes.md`:

- A new section says what a review may block, how a passed change goes live, and what that asks of the reviewer and the task. It
  replaces older rules that changes are merged by hand one at a time, such as D4 in goal 23.
- A short section on keeping the queue short: finish before starting, leave to CI what CI runs, and ask the release owner for a
  task number. This section is the task's own proposal from the same measurement, not a decision of Blake's. Its last point was
  house practice but written nowhere, which is how T-990 came to be taken without asking.
- The coordination section and the small-change path said that the release owner merges by hand, one change at a time. They now
  say the same as the new section.

## Decisions

- **Review bar.** Blake chose that a review stops a change only for serious faults (lost work, privacy, access, money, wrong data or
  broken behaviour), and that smaller bugs, wording and records go into one follow-up change, accepting that a small flaw may be live
  for about a day. Not chosen: blocking small bugs too, or blocking on everything as before.
- **Going live.** Blake chose that a passed change goes live by GitHub's auto-merge, for exactly the version that was read, with
  database changes still merged by hand one at a time, accepting that a change may go live while master has an unrelated failing
  check. Not chosen: keeping it by hand.
- **Who does what.** The reviewer gives PASSED or NOT PASSED and switches nothing on. The release owner's script switches auto-merge on.
- **Guards the release owner asked for,** after checking the repository's rules: auto-merge is switched on by its script only, which
  passes the reviewer's subject and body and refuses a change with a migration, and nothing is pushed after PASSED, because GitHub
  compares the commit only when auto-merge is switched on.

## What it rests on

Measured on 21 December 2026 from the last 100 pull requests merged, 13 to 21 December, and their CI runs:

- Counted two ways, CI was running for 4% and 7% of the time these changes were open. For about three quarters of it they were green
  and waiting, and for just under a fifth red and waiting. Waiting includes the time a task spent on its next version.
- Median from opened to merged, leaving out documentation-only changes: 0.8 hours up to 150 changed lines (20 changes), 2.4 up to
  1,000 (29) and 30 above that (24).
- Over eight large pull requests (700 to 3,700 changed lines) the lead's replies took 17 hours in all and the corrections 81, or about
  51 without idle time. In a sample of 84 points sent back, one reader classed about 18% as serious, 30%
  as small bugs and 52% as wording, records, tests or measurements. That split is a judgement, not a count anyone has repeated.
- One change passed on 16 December had been left unmerged for five days.

## Open

- The release owner's tools are its own, outside the repository, and were in use on 21 December 2026: one script switches auto-merge
  on, and another switches it off when a pull request's head moves and follows each new commit on master to production. The first
  change to go live this way was #698, that evening.
- To see whether it worked, measure the same figures again after a week.
