# T-883: which version goes on

- Status: built, waiting for its review. Not merged, not live. The new browser case still has to wait for the arrival
  ("Checked").
- Impact: 3. Effort: 2 days. Dependencies: T-906 (the receipt's Undo, #677), T-950 (Send, #689), T-956 (#736) and
  T-957 (#745), all merged. A batch of goal 22 ([T-923](T-923-the-platform-on-studio.md)).
- Source: the planner's quality pass (T-817), then a review of the first build and nine points of goal 22's brief.
  When somebody else, or the same person's other tab, had saved a layout first, the planner's next save was refused
  and four controls stood ready: the Save icon in the desk's header, Save among the desk's tools, the retry in the
  phone's top bar, and "Reload" in the notice. Each fetched the newer version over the unsaved work on one press, with
  no word before it and no way back after it, and forgot the copy this device kept.

## What has changed

- No press lets go of the work. The notice asks which version goes on, in the words the newer chromes had: what the
  newer version changed, who saved it and when where the server says so, then "Show the newer version", "Keep mine"
  and "Not now". The three save controls bring that choice up and save nothing.
- Looking at the newer version costs nothing. It opens in place, with "The newer version is open. Undo brings yours
  back." The person's own version is set aside whole: its pieces, its undo steps, what each step was made on, and all
  the page keeps about it. One Undo brings it back as they left it, and the choice with it. Undo saves nothing: only
  "Keep mine" replaces a newer version, but for the third of the older faults under "Left as it is".
- While the newer version is only looked at, this device keeps the person's own, so a page closed, reloaded or crashed
  before the Undo opens with their work and the choice. Once they change the newer version, that work is what the
  device keeps, and the way back lasts until they leave the layout. The notice says so before the press: "until you
  leave this layout, Undo brings yours back."
- A colleague who saves again meanwhile is seen each time. While the choice waits, it is asked against the version
  they have reached; while their version is read, the newest of the two copies opens; and after the Undo the choice is
  against what stands then, whoever saved it. "Keep mine" saves over exactly the version the person was asked about,
  and asks again when the server has moved on.
- An Undo that would have to let go of a change waits and says why: "Nothing was undone: your last change to the newer
  version is not saved yet. Undo again once it is." That is while a save is on its way, or when a colleague's change
  took a step off the timeline whose work still stands unsaved.
- The newer version is read for ten seconds at most. Without an answer the choice opens with the copy it was put from,
  where there is one, and otherwise says "The newer version could not be read, so yours is still open. Try again."
- A choice at work keeps its name and the keyboard, takes no second press (two before the page has drawn the first
  among them), and what it is doing is said once in a line for screen readers. A keyboard on the notice as it goes, by
  a press or by itself, goes to the room. In the newer chromes it goes to the save status. On a phone, whose bar has
  no other line that says it, the bar's standing line gives a screen reader the notice's first line.
- "Keep mine" clears no note that staff wrote on a guest's plan. Work kept on a device can come from a read that did
  not show the plan's notes; when its save met a newer version read with them, "Keep mine" named a note the page had
  never shown as replaced by nothing, and the server cleared it. A case of this change found it; it was so on master
  too.
- "Not now" puts the notice away. The save controls then say "Choose a version", and any of them brings it back; so
  does a newer version still, a choice that could not be carried out, and Send or Submit stopped by the clash. The
  review panel now says one thing about it: "The layout has not gone to the venue: it was changed elsewhere. Choose
  which version to keep, then send it again." The line goes when the choice is made.
- The words no longer promise that the version not kept "stays in History". No screen opens it.
- A save the venue's review lock refuses is said in the planner's own words: "This layout has gone to the venue and is
  locked, so the changes on this screen are not saved. Your changes are kept on this device. To change the layout, ask
  the venue." (or "kept in this tab until it closes", where the device keeps nothing). There is no Retry, which the
  lock would refuse again. The words are as true of a layout approved or archived since as of one still waiting.
- On a phone the "Couldn't save" notice has the width of the screen less its margins, with its buttons under the words
  and 44 px high. It was half the screen wide. On a desk it is as it was. On a small phone the review panel, which
  opens by itself on a plan its planner can send, reached down over it: both notices of a save now stand over that
  panel.

## Decided here

- The person's version is set aside as a whole document, not as a step of edits to replay. As a step, a colleague's
  live change to the newer version took parts out of it, and undone it was sent over theirs with nobody asked.
- What the page keeps about the open document (which edits gave way to a colleague's, which went over theirs, pieces
  put back, identities, saves without an answer) is put by with the person's version and starts empty for the newer
  one. Left standing, it wrote older values over a colleague's next change, or took their rows off the plan. A case
  holds each but one: the list of pieces an Undo brought back while a save was on its way. "Keep mine" finds such a
  piece by its own id first, and no case could be made where the list decided.
- The receipt's Undo and the timeline's own are the same step, at the foot of the newer version's timeline. The limits
  on a timeline, and a save whose answer cannot be matched, may drop other steps but not that one.
- `reloadAfterConflict` stays in the store as it was. No screen calls it.

## Left as it is

- In the planner a signed-in person's page is on the live room, which merges most refused saves by itself. The choice
  is met by guests, by a page the live room cannot reach, and by work kept from an older version.
- A guest on the newer chromes, which are behind a switch, sees "Draft" and no notice of a clash.
- The header, the toolbox and the phone's bar still offer to try again when the lock has refused a save. The words
  beside them are the lock's.
- "Not sent: ... cannot be sent until that is settled." stays on the flat plan, which shows no notice of the choice.
- The review panel's aisle check says "This layout has not saved yet" during a clash, as before.
- Older than this change, and still so: a save is stored and its answer never arrives, the person takes that same
  change back, and the page closes before the next save. It opens again with the change standing, and nothing says so:
  the work kept on the device equals the version it was made on, so there seems to be nothing to bring back.
- Older too, and rarer: a table taken away and brought back by Undo, which somebody else has moved since. If "Keep
  mine" is then refused because they saved again, and the page is closed before the choice is made, it opens on theirs
  with no choice asked. That is the rule for a table put back (T-956), which gives way to a later change of somebody
  else's.
- Older too, and written down in `lib/unheard-save.ts` as what cannot be told apart: a save that takes a table away
  gets no answer and was not stored, the person puts the table back with Undo, and somebody else takes the same table
  away meanwhile. The page takes their removal for its own and stores the table again, with nobody asked.
- On a phone of 320 by 568 with the review panel open, a receipt comes under the panel, this one's Undo with it, as
  every receipt there does today. The timeline's Undo is the same step.

## Checked

Hosted run 51242353022 of 23 December 2026, on 7917ec3bf, joined with master 1a64ec5a2. After it only this record was
written.

- The loss, in Chromium with real clicks and touches while another page saves in between: on master's own sources one
  press of the header's Save, the toolbox's Save, the phone's retry or the notice's own button puts the person's table
  back from 7.25 to 5, at desk and phone size, and so does a page closed just after that press. The same six cases
  pass with the change.
- The 21 test files with new or changed cases, 437 cases: 125 fail on master's sources, some of them because the
  notice they ask for is not there at all. With the change all pass, and ten runs of the 21 beside three busy
  processes had no failure.
- The 215 web test files that reach a changed module: 4,862 cases pass, and 14 are left out by their own files. The
  146 other web test files that read source files: 3,446 pass, and 31 are left out. Lint of the changed files, both
  web typechecks, the package-scope guard and the browser gate's own tests pass.
- 104 planted faults, one changed decision each: every one is caught by a case.
- Made-up sessions of a person and a colleague on one layout (`save-clash-walk.test.ts`: moving, adding, removing,
  undoing, answers that are lost, pages closed and opened, the choice made each way), judged by an account of its own:
  nothing either of them did may be gone unless the person chose it. 600 sessions end with no fault. The first two of
  the older faults above are counted by name; the first came ten times in the 600. Of 3,000 sessions run on our own
  computer the judge stopped at one, which is the third.
- In Chromium the 29 cases of `planner-work-survives`, `planner-submit`, `planner-held-notes` and `public-config-flow`
  that are not left out by their own files pass. The new one takes 16.1 s: a second page really saves, and nothing is
  sent over it until "Keep mine", which names the version it replaces. Six planted faults, two in what saves and four
  in how the notices lie, each make it fail where they should.
- **Not settled:** beside three busy processes that new browser case failed five times in ten. Its first tap came
  while the planner's arrival still covered the screen, and gave up after ten seconds. It has to wait for the arrival
  to go first.
- Pictures, each looked at: thirty at 1366 by 641, 390 by 844 and 320 by 568 (run 51204585811, on c4e6a2b02), of the
  choice, put away, Submit stopped, the newer version open, undone, kept, the lock's refusal and a failed save, the
  last two with the review panel open and shut. Since then the notices were laid over the review panel, so the
  smallest size was photographed again in this run: ten pictures.

Not checked: a real screen reader, a real phone, the real API and the live site. `layout-live-coediting.spec.ts` needs
a live API beside the browser and was not run, nor were `scripts/check.sh` and the web test files that neither reach a
changed module nor read source files.
