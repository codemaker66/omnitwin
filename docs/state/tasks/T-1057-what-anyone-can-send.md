# T-1057: whatever anyone sends, the answer says what is wrong, and a translated page stays open

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: large. Dependencies: none. Server and web; no database change, no new setting.
- Source: the owner's request of 24 December 2026 to try the product with inputs that could crash it, and three reports of the
  error service that were to be looked into.

Two new tools send the product what nobody thought of. One asks every address of the server, as every role and as nobody, with
extreme values, broken text and ids that do not exist. The other presses, types and drags at random in a real browser while the
answers go wrong. What they found and what was then read beside it is below. "Failed" means that the server answered with its own
"something went wrong" and nobody was told what to change.

## What changed

**Text, dates and numbers that cannot be kept**
- A character that cannot be saved, half an emoji in some fields, the year 0 or a number beyond what a field holds: some 45 addresses
  failed. All of them now say so, and the log names the address, so that its own form can be made to say which field it was.
- An enquiry typed in by staff took a day that does not exist and any number of guests, and then failed. It has the limits of the
  guest's own form, and names the field.
- A guest called '-Bob lost the apostrophe when a downloaded guest list was pasted back.
- In a date and time field, a year that is still being typed was told that the clocks skip that hour.

**Events**
- A new event that ends before it starts, and a layout that is added to the same event twice, failed. Each is now told what is wrong.
- An issue on the day, an incident of a running event and a deal's task were given to whoever was named, and failed for a person
  who is not there. Each goes to someone of the venue, or to whoever takes it on. The screens offer nothing else today.
- A comfort check that asks for a review and says that none is needed failed.

**What a platform administrator does**
- Naming a venue that is not there failed on nine addresses, a new deal and a new proposal among them. They say that the venue was
  not found.
- A connection to another service with a stored password's name but not where it is kept, or the other way round, failed.

**The server itself**
- When it was replaced by a new version while someone's laptop slept with a live page open, it waited longer than it is given, was cut
  off, and lost its last batch of speed measurements. It now waits three seconds.
- A live connection asked for at an address that has none was left open for good.
- A refused command of the event's mission or the Event Architect was answered rightly, and then logged as a failure of the server.
- A message of some thousands of nested brackets to the address for AI assistants failed.

**A page that the browser has translated**
- The browser's own translation takes the words out of the page and puts others there. When such a page then changed, it was lost: the
  recovery screen came instead of the Diary or the Day Board. It stays open now, and a number or a word that changes is shown as
  it now is, in English until the browser translates it again.
- The same guard keeps a page open that nobody translated and that has lost a part all the same. That would be a fault of ours, or an
  extension's, so the error service is told once per page: what React was doing and the names of the two elements, never their words.

## Found here, mended elsewhere

- A hold with a place among the options fails when an administrator's override puts it back to interest only. T-1033 mends it. The
  server's tool knows this one, names it at the end of a run and does not count it as new.

## The two tools

`packages/api/README.md` and `packages/web/README.md` say how to run them. Neither runs in CI. The same seed asks the same things again.

## What it rests on

- **The refusals.** `refused-input-postgres.test.ts` sends each through the whole app to a real database. Without the changes 25 of its
  27 cases fail; the two others hold what has to go on working. One case of `ops-phase-postgres.test.ts` holds the incident.
- **The server's connections.** `server-lets-connections-go.test.ts` starts the real server and a client that never answers.
- **The translated page.** `e2e/day-board.spec.ts` replaces every text of the Day Board as a translation does, goes from day to day and
  ticks a check. Without the guard the page is lost; with one that only kept the page open, the count stayed at 0 of 2.
- **The same page twice**, one of them translated in kind after every step, the same presses in both: on the Diary, the Day Board and the
  rooms 117 steps said the same in both. With the guard that only kept the page, the Diary went on saying 17% and 25% for two rooms at 0%.
- **What was sent**: more than a million requests in 19 runs, to all 439 addresses as every role and as nobody, and 13,060 random steps
  in the browser.

## What the guard for a translated page does not do

- It was tried with an imitation: every text exchanged for a `<font>` element. No browser's own translation was run.
- A translation that takes a text away and leaves no `<font>` for it gets the first half only: the page stays open, and the words the
  translation left may be out of date. Firefox does not work with `<font>`: the part of its source that was read writes into the page's
  own texts. That was not tried either.
- While React changes the page the guard looks away, so that a page nobody translated does not pay for it. What it does cost is below.

## Checked

Open until the last hosted run: what the guard costs a page that nobody translated, the same page twice for a visitor, and
`scripts/check.sh` on this head.
