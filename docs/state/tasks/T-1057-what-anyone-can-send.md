# T-1057: whatever anyone sends, the answer says what is wrong, and a translated page stays open

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: large. Dependencies: none. Server and web; no database change, no new setting.
- Source: the owner's request of 24 December 2026 to try the product with inputs that could crash it, and three reports of the
  error service that were to be looked into.

Three new tools send the product what nobody thought of. One asks every address of the server, as every role and as nobody, with
extreme values, broken text and ids that do not exist. One presses, types and drags at random in a real browser while the answers
go wrong. The third translates random pages the way each browser does it while they go on changing. What they found and what was
then read beside it is below. "Failed" means that the server answered with its own "something went wrong" and nobody was told what
to change.

## What changed

**Text, dates and numbers that cannot be kept**
- A character that cannot be saved, half an emoji in some fields, the year 0 or a number beyond what a field holds: some 45 addresses
  failed. All of them now say so, and the log names the address, so that its own form can be made to say which field it was.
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
  it now is, in English until the browser translates it again. That holds for each way it is done: Chrome and Edge put something in
  the place of each text; Safari takes all the texts of a sentence out and puts in as many as its own sentence needs, in its own
  order; Firefox does the same with the page's own texts.
- The same guard keeps a page open that nobody translated and that has lost a part all the same. That would be a fault of ours, or an
  extension's, so the error service is told once per page: what React was doing and the names of the two elements, never their words.

## Found here, mended elsewhere

- A hold with a place among the options fails when an administrator's override puts it back to interest only. T-1033 mends it. The
  server's tool knows this one, names it at the end of a run and does not count it as new.
- An enquiry typed in by staff took a day that does not exist and any number of guests, and then failed. T-1047 has mended it.

## The three tools

`packages/api/README.md` and `packages/web/README.md` say how to run them. None runs in CI. The same seed asks the same things again.

## What it rests on

- **The refusals.** `refused-input-postgres.test.ts` sends each through the whole app to a real database. Without the changes 26 of its
  29 cases fail; the three others hold what has to go on working. One case of `ops-phase-postgres.test.ts` holds the incident.
- **The server's connections.** `server-lets-connections-go.test.ts` starts the real server and a client that never answers.
- **The translated page.** `e2e/day-board.spec.ts` replaces the texts of the Day Board in each of the three ways, goes from day to day
  and ticks a check. Without the guard the page is lost; with one that only kept the page open, the count stayed at 0 of 2.
  `lib/__tests__/translated-page.test.tsx` holds 37 written cases; each of 49 mistakes put into the guard on purpose makes one fail.
- **Random pages**, 6,000 of them with 38,419 translations in Chromium, Firefox and WebKit: every line said what a page nobody translated
  said, or was as the browser had left it. Without the guard the first page is lost in each of them.
- **Safari's own exchange of words**, the function of WebKit that its translation calls, on a Mac (macOS 15.8.3), with made-up words:
  without the guard the page was lost in 20 of 21 looks. A first guard, which knew only the way of Chrome, had 124 of 210 lines wrong;
  this one has none of 680.
- **The same page twice**, one of them translated in kind after every step, the same presses in both: 411 steps through the public pages,
  the hall's pages and the office in the ways of Safari and Firefox, and 120 in the way of Chrome. No page was lost and no word was out of
  date. After eleven steps the two differed for another reason: the server's own limit on requests had held one of them back, the planner
  could not open because the test refuses every change, or a press had met the key's neighbour as the head of the page moved. Two pages of
  which neither was translated differed about as often. With the guard that only kept the page, the Diary went on saying 17% and 25% for
  two rooms at 0%.
- **What was sent**: more than a million requests in 19 runs, to all 439 addresses as every role and as nobody, and 13,060 random steps
  in the browser.

## What the guard for a translated page does not do

- No translation service was asked: the words were made up. Safari's exchange was its own; those of Chrome, Edge and Firefox were
  imitated from what their source does.
- Where a translated sentence leaves an element without words, and the page empties that element in the same moment, the old words stay
  until the next change there.
- While React changes the page the guard looks away, so that a page nobody translated does not pay for it. What it does cost is below.

## Checked

- **What the guard costs a page that nobody translated**: over a whole page's life nothing that can be measured. 20,000 rows drawn,
  changed and taken away, five times over, in twelve rounds turn about: 5,739 and 5,758 ms without it, 5,402 ms with it. One part of that
  costs more: a word that changes takes 3.7 millionths of a second and not 2.2.
- **Browser cases that a slow machine could fail**, the one in `public-config-flow.spec.ts` seen to: they press the Undo beside a
  line that leaves after six seconds. The page now puts the keyboard on that key as it is drawn, which keeps the line
  (`e2e/support/placement-notice.ts`), so that the machine's own speed no longer decides. With 6.5 seconds put in after the press they
  fail without this and pass with it, and all pass on a busy machine, five times each. Two are mended here. The third, the removed table
  in `editor-mobile-shell.spec.ts`, was tried with them and follows in T-1058: a change to that file needs the graphics check.
