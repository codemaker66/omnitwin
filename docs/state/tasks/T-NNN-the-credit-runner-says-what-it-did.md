# T-NNN: the credit runner says what it did

- Status: in review.
- Impact: 4. Effort: a day. Dependencies: none.
- Source: the December review's findings in `tools/credit-runner`, the operator's launcher for paid cloud sessions. Each was read again on today's code before anything was changed. The rule for all of them: nothing it says about money may be wrong, no session may be forgotten, and no finished work may be thrown away. Where two cures were possible, the one that refuses before money is spent was taken.

## What the operator notices

Money and sessions:

- After a ledger was lost or emptied, `collect --book` of one old session no longer hides the others. The startup check had started looking a day before the first line, and that line was dated the day of the booking. Such lines are now marked `recovered`, older ones are told by their shape, and the check looks back to its fixed first day for as long as one of them is the earliest.
- Changing `lane` in a config no longer makes the sessions of the old name vanish. The launcher keeps each config's lanes in `lanes.json` in the work folder, `run` and `status` name those sessions, and `collect --book --lane <old name>` books them.
- Every command the launcher prints names the config given with `--config`, so a copied command books in the right ledger.
- A session whose cost cannot be read is never booked below a figure the platform was already seen to report. The ledger, the review and the console use the same budget for it: the one the platform holds.
- Two windows that book one session at the same moment write one line. A booking holds `<ledger>.lock` for a few milliseconds.
- A run whose line could not be written does not start: a missing ledger folder read as an empty ledger before, and the run failed only after it had spent.
- `--budget` below one cent is refused, for a booking too.

Before a run spends:

- A git too old for the review, a spec whose command is only spaces, an agent whose bash is off and a key of another workspace each stop the start, with what to do.
- `setup` that fails half way goes on with the environment it made, and does not leave it behind.

During a run:

- Each call to the platform has a minute, and stopping a session ten at most. An answer that never comes no longer holds the run open past its limit with nothing booked.
- The time limit counts from the moment the session is asked for, also when that answer is lost and the session is found later.
- A stop that comes while the review runs ends the command as a stop does, and the finished review is named.

Afterwards:

- A finished session's files can be listed late. The launcher looks until every patch the verifier counted is there, and no longer rejects work as missing after the first list.
- `collect` into a folder that holds the run puts the new record together first, keeps the old one in `earlier-<time>/` beside it, and carries over what only the first launcher saw. It refuses another session's folder, and a spec or base that is not the session's own.
- A write that the disk takes only part of is carried on, or fails and leaves no file.

The review and the verifier:

- A test that one patch edits and a later one renames away counts as renamed away. Python's test files count as tests.
- The task's trailer must be a line of its own, and the run without the fix starts from a clean tree.
- A verifier that failed without a reason gives one in the review. Stripe's and Clerk's secret keys and webhook signing secrets are looked for. A `package.json` is read to its last character. A spec's title stays on its line as text.

Keys:

- `setup-keys.ps1` makes and changes nothing until a key is typed, and refuses a folder that holds anything but keys. A key is written to a new private file, which then takes the old one's place. A key file that is a link is refused, by the script and by the runner.

## What it does when things go wrong

- The lock is not free: `collect --book` waits eight seconds, books nothing and says which file to look at. A run that has already spent writes its line all the same, because a line too many can be taken out and a missing one is spend nobody counts. A lock left by a killed launcher is taken over after five seconds.
- A `collect` that fails before the new record is whole removes its own folder and leaves everything else as it was. One that cannot move the files says where both records are.
- `lanes.json` cannot be read: nothing starts, and the message says what to correct.

## Left as it is

- Ledgers and run folders from before this change are read as they are. `recovered` is a new optional field, and a session made before its metadata held the base is checked by what its verifier printed.
- Two launchers started at once can still both pass the spend check. Reserving the budget first is the conveyor's work.
- A lane that was changed before `lanes.json` was kept is not known. `--lane` books its sessions.
- The platform's side is known from its types and documentation, and was played by the fake API in the tests. No real session was made for this change.

## Checked

- Each rule about money, sessions, collected work, the verifier and the review has a test that failed on the old code for the reason given and passes now. Types and lint of the package pass.
- A mistake was planted for each of those rules, which puts the old behaviour back in the new code, and its test noticed it.
- An older test caught a mistake in this change before it was committed: a recovered line dated before the fixed first day would have looked back less far than before. It now never looks back less.
- `setup-keys.ps1` was run in Windows PowerShell 5.1 and in PowerShell 7 with an invented key, on folders made for it: a new folder, a key replaced, a skipped prompt, a key of the wrong kind, a folder with other files. Its check for a link was tried with a junction only.
- The command line was used by hand, without a key: `status` with a missing ledger folder, `collect --book` and `run --lane`.
- Not checked: the platform itself. Every session in the tests was played by the fake API.
