# T-9984: planner and hall staff's pages: what nothing uses, and what says the same twice

- Status: In review, in the pull request that adds this file.
- Impact: 1. Effort: small. Dependencies: none. The site looks and works the same; no migration, no setting.
- Source: 131 small findings of the reading of the whole code from 24 to 26 December 2026, in the browser cases, the planner's parts and the hall staff's pages of the web app. The owner said yes on 28 December to taking out, in small steps, what it proved is not needed, with the
  site looking and working the same.
- Before, a case went only when nobody was changing its file. Now a single case may go when no change that is waiting to land alters the test that asks the same, or the lines of the product that decide its answer. Whatever
  belongs to sign-in, access or what is kept about people still stays.

## What went: 638 lines net, in 59 files

657 lines go and 19 come back. 33 of the files are tests or stand-ins, with 513 of the net lines.

**First commit, 275 lines net: remarks and test cases that prove nothing new.** Banners and remarks that repeat what stands below them, a type declared twice, fourteen page and unit cases that another
case asks or that could not fail, and single checks beside a check of the whole value. The program is the same.

**Second commit, 36 lines net: code that nothing in the product calls.** The sentence on missing seats that no place asked for, two second exports, a name handed on from the shared types, two times
given to a slot's requests that nobody read.

**Third commit, 60 lines net: styles that no element takes,** or that a stronger rule overrules: folding and pointing at rows that are drawn for paper only, names for colours that nothing reads,
black set again in print. The commit stands alone, so that it can be dropped alone.

**Fourth commit, 44 lines net: the way round an API without the newer answer.** The event day asks for the changes that still wait to be acknowledged. Where an API did not know the question it read the
newest hundred changes. Answer and way round came together on 11 November, and an API from before cannot be put back (`docs/engineering/deploy-ordering.md`). The API's older address stays for tabs
that were opened before. The page case of the way round goes with it.

**Fifth commit, 223 lines net: stand-ins in browser cases that no page asks for,** and bare banners. No case and no check goes.

## Left in, and why

Of the 131 findings 49 went whole and 7 in part, and 75 stay:

- 10 ask about whole browser cases. Those change the counts of the browser cases, which many waiting changes write in, and are kept for a request of their own;
- 16 are in files that draw in 3D, or in the tests beside them, and go with the next change there, which owes the check on a real graphics card;
- 5 belong to the rule above: who may open what, sign-in, what is kept about people;
- 5 wait, because a change that is still to land touches the code they ask about, or the case that would hold them;
- 17 need lines written anew, and this step only takes away;
- 22 hold something: an answer that an open page still needs, a step or a road that no other case walks, a word a person can see.

## How it was shown

- Each name was looked for in the whole repository, in strings, styles, scripts and browser cases as well, in the new planner's folder, and in the 78 changes that wait to land.
- 45 faults were planted one at a time in the lines that the page and unit cases on the list asked about, also by leaving something out. 45 turned a case red that stays.
- Each case that goes for another was read beside it once more: does the other ask it for the same steps and states, and does it ask the page, or only the function behind it? Six page cases and one
  run of a tool that had been on the list stay for that: a fault in what they ask went unnoticed without them.
- None of the 78 changes that wait to land alters a case that was named as the one that asks the same. Seven old ones began before some of those cases were written and get them from master.
- The stand-ins that go from the browser cases were read against the addresses that the pages ask for. Without them the browser cases ran on GitHub's machines, on the built site: 435 pass, 54 skip themselves there.
- Styles were read against the rule that wins, by weight and by order; no picture was compared.
- The 20 page and unit test files that change and 37 others that import what changed or read it as text: green.

## Test cases

The 20 page and unit test files that change open 1,432 cases before and 1,417 after, with 6,195 checks (`expect(`) before and 6,151 after. No browser case comes or goes.
No limit is lowered.

## Seen on the way, not changed here

- In the event day's list of changes the word of a blocker is green, though the rule above it says that no word is coloured by its state.
- If the setting for the tour's files were ever lost, the page would say that the tour is being prepared, where "couldn't load" with Try again would be the truth.
- No test asks that /hallkeeper leads to /hallkeeper/today.
- "Back with the planner" is asked by one browser case alone.
- `GET /events/:id/change-feed` has no caller in the web app any more; the API's address can go some weeks later.

## Checked

On GitHub's machines, on one tree with every finished step of the clear-up and this one among them:

- The whole suite of the web app: 24,589 cases in 1,258 files pass, 46 skip themselves there. The browser cases on the built site: 435 pass, 54 skip themselves there.
- `scripts/check.sh`, and the lint and the types of every package.
- The three tests that read the finished build (the sizes of its scripts, what lies in which of them, words that were retired).
- Four tests were red there, the same four as on every such tree. One of the 205 tests of the workflows' own scripts reads every workflow file, and those machines bring one of their own, which is not in the repository. Three of `tools/xgrids-xbag` need a picture library that those machines don't have; CI does not run them.
- Everything runs again in the pull request's own CI.
