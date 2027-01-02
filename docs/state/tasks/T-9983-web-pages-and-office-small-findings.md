# T-9983: web app, pages and office: what nothing uses, and what says the same twice

- Status: In review, in the pull request that adds this file.
- Impact: 1. Effort: small. Dependencies: none. Nobody should see a difference; no migration, no setting.
- Source: 209 small findings of the reading of the whole code from 24 to 26 December 2026, in the web app's pages, helpers and office desks. The owner said yes on 28 December to taking out, in small steps, what it proved is not needed, with the
  site looking and working the same.
- Before, a case went only when nobody was changing its file. Now a single case may go when no change that is waiting to land alters the test that asks the same, or the lines of the
  product that decide its answer. Whatever belongs to sign-in, access, payments, deposits, or what is kept about people, still stays.

## What went: 1,090 lines net, in 126 files

1,173 lines go and 83 come back. 36 of the files are tests, with 195 of the net lines.

**First commit, 363 lines net: remarks and test cases that prove nothing new.** Banners and remarks, most of which repeat a name or the line below them; a second name for a
type, a type that nothing used, a declaration that the build tool's own types make as well, and a switch that nothing reads, which nine tests and scripts put into the browser's storage. Nine cases:
eight that another case asks, and one that asked only a helper of its own test file. Single checks beside a check of the whole value, and two that could not fail. The program is the same.

**Second commit, 241 lines net: code that nothing in the product calls.** The section slider and the plan view in their free-standing form, which tests alone drew; the planner
shows both inside its settings. Fourteen second exports of parts and pages. Fields that are worked out and that no screen reads. A shift that cannot be
opened: nothing in the product asks for it. Two functions of one line with one caller each, written where they are used, and one that three files each had
and now share.

**Third commit, 117 lines net: steps that run and change nothing.** Parts of answers that were checked and thrown away; the road for a server that cannot read on in the list of
requests, which every server since 23 December can; six names of things that no page draws, in lists of what the planner's small windows keep clear of (two of the six still stand in other such lists); a form
emptied when it closes, though every opening fills it.

**Fourth commit, 369 lines net: styles that no element takes,** that say what already holds, or that a stronger or later rule overrules. The largest is the status header that the planner had before
its command deck. The commit stands alone, so that it can be dropped alone.

## Left in, and why

Of the 209 findings 69 went whole and 24 in part, and 3 had gone before. 2 lie in pages that the owner decided on 1 January 2027 to take out whole, in another step. 111 stay:

- 20 are in files that draw in 3D, or in the tests beside them, and go with the next change there, which owes the check on a real graphics card;
- 10 belong to the rule above: who may open which desk, sign-in, the privacy policy, what is kept about people;
- 13 wait, because a change that is still to land uses the name or touches the code they ask about;
- 14 need lines written anew, and this step only takes away;
- 54 hold something: an older answer of the server that stays readable, a word for a screen reader, a check that something is absent, a case that alone would see a fault, or as many
  lines rewritten as would go.

## How it was shown

- The names that went were looked for in the whole repository, in strings, styles, scripts and browser cases as well, in the new planner's folder, and in the 78 changes that wait to land.
- 59 faults were planted one at a time in the lines that the removed cases asked about or that were written anew, also by leaving something out. 55 turned a case red that stays.
  Three of the other four nobody noticed on the old text either: one listener left behind, two left behind, and a colleague's change lost while the diary's board is not drawn yet. The fourth, no error
  boundary for a list of one single route, only a case that went had noticed; the app hands over its whole table of routes in one call, so it never meets that.
- Where a case that went had opened a page, the page's own line was broken as well. Where the case that stays does something first that the other did not, the fault was one that bites only without that
  step. Nine faults were noticed by no unit case that stays, only by five that had been taken out; two more, planted afterwards in the front door itself, only by a sixth. All six came back: a false craft in the address of the front door; a craft that the front door itself puts into the letter of a visitor who has none; the words that the page for operations
  must never say; a press of "Retry asset registry" that gives the button no focus, as in Safari; a finger that moves over the diary's board at once; and a list of notices that starts empty.
- Styles were read against the rule that wins, by weight and by order; no picture was compared. The browser cases that open these pages on the built site pass with the shorter styles.
- 35 of the 36 test files that change and 105 others, chosen among those that import what changed, read it as text or ask the same: green, one by one. The 36th, `hud-chunk-isolation.test.ts`, reads a
  finished build; without one it skipped its seven cases here, and the hosted build job runs them. One of the others, on the sign-in pages, needed a longer time limit than its own on a crowded machine.

## Test cases

The 36 test files that change open 1,374 cases before and 1,364 after, with 4,977 checks before and 4,935 after.

## Seen on the way, not changed here

- In Mission Control the line about a run that failed to start is drawn in quiet grey; its own rule would make it brick red.
- On the plan page Shift with a click selects that piece alone: the press adds it to the selection, and the click that follows takes the others away.
- On the client's home the ring of the keyboard stands outside the row, where the page's own rule means it inside.
- On /pricing five of the rules for a phone name classes that no element wears, so the price card and the sections keep their desktop spacing there.
- On /fresh the small movement of a pressed button is cancelled for a mouse by a rule against a hover effect that has gone.
- `visual-check.mjs` still looks for three parts of the planner that no page draws under those names, and `trades-hall-visual.spec.ts` has a skipped case that waits for a sentence that has gone.

## Checked

On GitHub's machines, on one tree with every finished step of the clear-up and this one among them:

- The whole suite of the web app: 24,589 cases in 1,258 files pass, 46 skip themselves there. The browser cases on the built site: 435 pass, 54 skip themselves there.
- `scripts/check.sh`, and the lint and the types of every package.
- The three tests that read the finished build (the sizes of its scripts, what lies in which of them, words that were retired).
- Four tests were red there, the same four as on every such tree. One of the 205 tests of the workflows' own scripts reads every workflow file, and those machines bring one of their own, which is not in the repository. Three of `tools/xgrids-xbag` need a picture library that those machines don't have; CI does not run them.
- Everything runs again in the pull request's own CI.
