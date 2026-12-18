# T-867: named guest seating and portraits on the kit guest list

- Status: done. Merged on 17 December 2026 as 947766e79 (#573), and live on production, where a check in the browser passed on 18 December 2026 (below).
- Impact: 4. Effort: 1 day. Dependencies: T-719.
- Source: the founder's request of 10 December 2026 for named guest seating and guest portraits on the planner's kit guest list, shipped to production. These are additions to stage 1a beyond the 13 November design, still behind `?kit=on`. The task was numbered by the merges chat.
- Its notes up to 10 December 2026 are in `docs/sessions/2026-12-10.md`, in the section "Named guest seating and portraits on the guest list (T-867)". This file is the current record. The task has no row in `docs/state/tasks.md`.

## What it is

PR [#573](https://github.com/codemaker66/omnitwin/pull/573).

- **Seating rings.** Each table is drawn as a ring of seats: round tables take up to 12 seats, long and one-sided tables up to 24. Each seat shows a portrait or a monogram. Seats can be swapped by one click or a drag.
- **Host & VIP sheet.** A private printable guide.
- **Portraits stay on the device.**
  - A portrait is re-encoded on the device to WebP or JPEG of at most 40 KB.
  - It is kept in a second IndexedDB database, `venviewer-guest-photos`, and is erased with its list.
  - No name or portrait leaves the browser. Two checks hold this: the kit's no-names-leave guard, and the browser case, which allows only the plan's own read.
- **Stored list version 2.** A tab left open on the earlier kit across the release leaves such a list alone instead of writing over it. A version-1 list is read, and kept as version 2 from its next save.
- **Covers for the caterer** stays free of names and pictures.

## 11 December 2026: the release review

The release review did not pass the head a530b608, nor the head that only merged master into it (5f36708e). It asked for one push.

- **The blocker.** A portrait still being attached when the list was deleted was written after the delete.
- **Major: bulk attach.** It lost, without a word, the files dropped while it worked.
- **Major: phones.** On a phone every round ring was wider than its card, and the right-hand seats were out of view.
- **Fourteen minor findings**, each answered below.

## 12 December 2026: the fix round

### A delete and the portraits being attached

- Before a delete, the page stops every portrait still being prepared and waits for it. An attach checks before preparing the picture, after preparing it, and after storing it. One that finds the page stopping stores nothing, or takes back what it stored.
- Each attach is also stopped when the page goes. A delete then lets attaches start again.
- The portrait store erases a plan's portraits in one step of the store (one key range on IndexedDB). It does so after any portrait whose store was already under way has landed.
- An erase the store refuses is reported. The list is then kept, so the planner can press Delete again. Before this, the list went and its portraits stayed.
- Removing a list that cannot be read takes its portraits too.

### Attaching portraits in bulk

- While a run works, files dropped or picked are not taken, and the panel says so. The count is the run's own, fixed when it starts.
- Each portrait goes on its guest as it lands, so a run that is stopped or left keeps what it made. One Undo takes the whole run back, but only if nothing else is edited or undone while the run works: an edit or an Undo during a run splits it (a follow-up).
- The outcome counts only portraits that landed on a guest still on the list. It names each reason a file was left out: over 15 MB, not a picture, could not be opened, or could not be prepared. It also says which portraits last only for this visit.
- Stop takes Attach's place and the keyboard with it. The panel opens on its heading, and the keyboard returns to Match photos when it closes.

### Phones and touch

- On a screen 520 px wide or less, an open table gives its ring, seats and tools the row's full width.
- In Initials mode the label margins are sized to initials (46 layout units instead of 74). Every round table of 1 to 12 seats then fits a 300 px stage at three quarters of its size. With the padding trim of 14 December, a 12-seat Initials round needs 293 px; a 360 px phone gives it 299, 375 px gives 314 and 390 px gives 329.
- A ring wider than its card still scrolls sideways, and a line under it now says so.
- On a touch screen each seat takes touches across a circle of at least 44 px. The shape, label and seat-count buttons are 44 px or more. The seat inspector's actions are 44 px on every screen.
- The hidden file inputs are no longer tab stops. The segmented controls draw their focus ring inside their buttons.
- The keyboard goes back to the seat after the inspector's Done. It goes to Add photo after Remove photo.

### Labels, seat counts and framing

- In Names mode, straight rows of two seats or more stagger their labels by 20 layout units, which is more than a label's height. The head seats of a long table get the same label room as a round table's names (100 units).
- A test now checks every shape, seat count and label mode. In each, no label meets another label or a seat, or leaves the stage. Label widths are set wider than any real label: Inter at 13 units, up to 7.4 em for a first name and an initial.
- A table with no stored shape is capped at the shape its ring draws. With 12 seats or fewer it is round, so the seat field and the ring's stepper both stop at 12 and say why. Before this, the field allowed 24 and the drawing quietly turned long.
- The vertical framing slider now starts where the default crop is: the upper part of the picture, for tall and zoomed wide photos alike.

### Printing the Host & VIP guide

- Each portrait is drawn over its guest's monogram. A portrait that is not drawn prints as the monogram, and one the browser cannot draw is dropped. The screen avatar does the same.
- A long or one-sided table whose ring is wider than 520 units takes the guide's whole row. In one column it would print its portraits a few millimetres across. That is a long table of more than 14 seats, or a one-sided table of more than 9.
- When Print goes ahead before every portrait is drawn (the wait is at most four seconds), the page says the guide printed initials in their place.

### Portraits kept for Undo

- Removing a portrait from its list marks it released. A tidy-up keeps it for an hour from that mark, so Undo in any tab can still bring it back. Before this, the hour ran from when it was stored.
- The app's start-up sweep also keeps a portrait stored in the last hour, whose list may not be saved yet.
- A portrait this browser could not keep (storage full or refused, or the tab cannot read where its list stands) stays in memory until the page goes, so Undo can bring it back during the visit.

### Rollback is forward-only

A plain revert of #573 is not safe for planners' data, for two reasons.

- **Lists become unreadable.** The earlier kit cannot read a version-2 list. It would show every list saved since the release as one it cannot read. Its sweep would then remove each such list 90 days after its last save, whatever the event's date.
- **Portraits are stranded.** The earlier kit has no code for the portrait database, so neither its Delete nor its sweep could remove a portrait.

Any revert of the interface must keep the version-2 reader and the portrait erase and sweep code.

### Corrections to the 10 December log

The 10 December section stays as it was merged. These notes correct it:

- **The Vitest evidence.** It says the Vitest workers could not start locally, so the unit suites were proven by CI only. In order, that day: CI on cb47c1976 failed the seat-truth guard, which refused the words "up to 24 seats" in a notice and a comment. Later, the affected Vitest files (25 files and 988 tests, not including seat-truth) passed locally on the code of the review fixes (6492738c9). Then a530b608 changed the words, and the guard passed 51 of 51 in CI.
- **The earlier kit.** The pull request said a tab on the earlier kit would "write nothing over the list, and erase nothing". It writes nothing over a version-2 list, and removes nothing that it cannot read. But a Delete pressed there still deletes the list, and leaves its portraits until the new kit's next sweep.

### The browser gate and #501

#573 and #501 each admit one browser case to the reviewed inventory (and, since, #613 and T-876 too). The merges chat's rule, stated on 14 December, applies: whichever lands later merges master at push time, takes the next free admission index, sets the admission count and `BROWSER_POLICY` by everything already on master, and runs `node --test .github/gpu` on the merged tree. (An earlier version of this note said 64 and index 63, which held only while #573 and #501 were alone.)

This round re-admits the T-867 case, because its file changed: it now checks the guide in print media and that the list's own store record is gone after Delete.

## 13 December 2026: master merged, the case re-admitted, the evidence

- Master was merged in (7a1a3a31c: #557, #571, #582, #583, #584, #585, #592, #596, #597, #600). Two conflicts, both resolved by keeping both sides: the gate's inventory (451 cases, 446 on CPU) with master's eight CPU shards, in `reconcile-browser.mjs` and the gate README. The 10 December log keeps master's text whole and this task's section unchanged.
- The browser case was re-admitted under the commit that changed it (ce713c0f8), dated 13 December.
- Checks on the merged tree:
  - TypeScript for the app and for the browser tests: clean.
  - ESLint on every file this round changed: clean.
  - Vitest, the guest-list suites with the house guards (route inventory, slim fonts, seat truth, house tokens, no-names-leave): 1093 of 1093 tests in 30 files.
  - `node --test .github/gpu`: 455 of 455. The full browser listing matches the reviewed inventory (451 cases, none missing or extra).
- In a browser, against a local dev build:
  - The browser case passes in Chromium, including the guide in print media and the list's own record gone after Delete.
  - A geometry check in Chrome, at 1440, 1024, 794 and 390 px (390 as a touch phone) and in print, found no label meeting another label or a seat, in Initials or Names, on round, long or one-sided tables. The widest real label measured 94.4 units against its 100 units of room.
  - At 390 px an Initials round of 12 fits its card with no sideways scroll, its seats take 44 px touches, and the ring's buttons are 44 by 44 px. Names rings and long or one-sided tables scroll sideways, with the line saying so.
  - In print, a 24-seat long table takes the whole row with 9 mm portraits (the review estimated 4.3 mm before); a 24-seat one-sided table prints them at 4.9 mm (estimated 2.3 mm before).
- Each of these fixes was undone on purpose and its test failed, then the code was restored byte for byte: a delete waits for a portrait still being stored; a refused erase keeps the list; a removed portrait keeps its hour from its release; a delete stops a portrait still being prepared; a bulk run is one Undo step; files dropped while a run works are not taken; Names labels stagger on short rows. Seven of seven.

## 14 December 2026: the build's copy sweep, and master again

- CI's Build check failed at 3178bab9b on the public copy sweep. The bulk panel's note for files dropped while a run works said "being prepared", the front door's retired wording, which the sweep refuses anywhere in the built bundle. The note now reads "Still preparing these portraits. Add more once they are done." (cb95348c8). Every other check at that head passed, the browser release gate included.
- Master 6cae631cd was merged in (45ce6aa19). #614 (T-876) had admitted six browser cases, so the four gate files conflicted; both sides are kept. The inventory is 457 cases, 452 on CPU. T-876's admission stays at index 62; this task's moves to index 63, re-dated 14 December, with the merged tree's listing. The gate test expects 64 admissions. The gate README's opening sentence, which still said 450, now says 457.
- Checks on the merged tree:
  - The full browser listing matches the reviewed inventory: 457 cases, none missing or extra.
  - `node --test .github/gpu`: 461 of 461.
  - The web build, then CI's bundle checks on it (chunk budget, the public copy sweep, HUD chunk isolation): pass. The bulk panel's tests and no-names-leave: pass.

## 14 December 2026: the release review's second round

The release review did not pass 3178bab9b: one blocker, and five smaller items owed in the same push. The Build failure it also named was fixed on 14 December (cb95348c8).

- **A delete and another tab's attach.** A portrait attached in a second tab of the same plan while Delete ran was stored after the range delete, and kept for an hour or more. Now the erase leaves the plan's mark of erasure (`#erased:<plan>`, outside the plan's own keys) in the same IndexedDB transaction as its range delete. Each attach stores its portrait through one transaction that reads that mark and writes only if the plan was not erased at or after the moment the attach began. Readwrite transactions on one store run one at a time in every tab, so a portrait begun before an erase never lands after it. The attach then answers "stopped", and nothing is kept or shown. The mark holds no picture and leaves with the boot sweep once the hour's grace has passed. Tests: two stores over one backend, a write held across the other tab's erase, leave 0 rows; two desks, an attach begun before the other tab's Delete, is stopped with 0 rows. (The third round found that this rule left a bulk run open across another tab's Delete, and replaced it; see below.)
- **Transparent portraits.** A portrait is now drawn on opaque white, as the printed seat is, so the printed monogram no longer shows through its transparent parts, and the JPEG fallback no longer turns them black. Test: the canvas is filled with opaque white before the picture is drawn (the order of the calls is asserted; the picture's alpha is not decoded in the unit test).
- **360 px phones.** At 400 px and below, the sheet, an open table's row and the ring card give up 30 px of side padding between them. A 360 px phone then gives the ring a 299 px stage, which every Initials round of 1 to 12 seats fits at three quarters of its size (guest-list-css.test.ts works the stage out from the stylesheet).
- **The hook's guarantees, tested.** A write that lands after the desk has gone is taken back; a picture still being made when the desk goes stores nothing; an id leaving the list leaves its mark of release; and a portrait this browser could not keep comes back on Undo from the visit's own copy.
- **The record.** The merge of 7a1a3a31c is listed with all ten pull requests it brought in, the Vitest correction above is in its real order, and the claim that one Undo takes back a bulk run is narrowed: it holds only if nothing else is edited or undone while the run works.
- Checks, local, on this code:
  - ESLint clean on every file this round touched; TypeScript clean.
  - Vitest, the guest-list suites with the house guards: 1103 of 1103 in 31 files. The Delete page test now runs through the portrait store the desk shares, as on the device.
  - The web build, then CI's bundle checks on it: 54 of 54. `node --test .github/gpu`: 461 of 461.
  - Red checks: each guarantee above undone on purpose fails its test (6 of 6); the files restored byte for byte.
  - In Chrome as a touch phone, a 12-seat Initials round fits its card at 360 px (a 299 px stage), 375 px (314) and 390 px (329), its seats taking 44 px touches and no label meeting another or a seat. Names rings still scroll sideways there, with the line saying so.

## 14 December 2026: the release review's third round

The release review did not pass 10fbf1cfe. It proved the erase's mark correct for what it did: the guard's read and the write share one readwrite transaction, and the mark is written in the delete's own transaction. But the rule it served left a bulk run open. Each attach compared the mark with its own start, and a run stopped only when an attach was stopped. When another tab's Delete fell while a portrait was being written, that portrait went with the delete and answered "not kept", so the run went on. Its next files began after the mark, so they were stored, and they were only released once the tab learned of the delete: 2 to 14 per cent of Delete moments in the review's model.

- **Refused by the tab's view of its list, not by the clock.** Each tab records, as its view of a plan's list, the plan's mark of erasure as it stood when the tab last confirmed the list: before each read of the stored list (as the list opens, and as another tab's change is taken up), within each save, and on its own erase. An attach takes that view as it begins, and its portrait is stored, in the same IndexedDB transaction that reads the mark, only while the mark is still that view. Once the delete's mark is written, nothing begun for the erased list is stored in any tab, whenever it began and whatever the clocks say; if the mark cannot be written (storage full), no other tab is refused (the fourth round's limits). A tab with no view stores nothing.
- **A view is never newer than the list a tab shows.** A tab reads the mark before it reads the list, and a Delete leaves its mark only once the list has gone: the portraits first (the range alone), then the list, then the range again with the mark, in one transaction. A tab that reads the new mark reads no list after it. Saves run under the cross-tab lock, as deletes do, so the view a save confirms is that of the list it wrote. A save that finds its list removed elsewhere, or gives way to another tab's copy, confirms the view too, so the list the tab shows next keeps its portraits. (Not so in full: a read the page then threw away, or a sweep in the desk's own tab, still moved the view. The fourth round makes the page take the view only with the list it takes up.)
- **A run stops.** A bulk run ends at the first portrait refused, and as soon as the page takes up the stored list (another tab's change or its removal).
- **A device with no portrait database.** A Delete on a device that had never stored a portrait left no mark, so a tab still showing the list could store the first ones for it. The mark is now always written; it opens the portrait database, and holds no picture and no name.
- **A portrait attached on its own whose guest has left.** When its guest left the list while it was prepared (removed here, or taken up from another tab), it is taken back, as a bulk run's already was.
- **The mark lives thirty days**, far past the portraits' hour, and, since the sixth round, for as long as a list is stored for its plan. It holds no picture and no name, and a tab left open (or frozen) outlives it only if it stays so for more than thirty days with no list stored since. With the clock-free rule, a clock stepped back no longer matters.
- **Delete with storage full.** The portraits' range and the list are deleted first (a delete needs no room); the mark, with the range again, is written last. A mark that cannot be written does not stop the delete: the range is deleted alone once more.
- **The store's plain write is gone.** `put`, which read no mark and had no caller outside tests, is removed; every portrait is stored for a confirmed list.
- **What the tests cover.** The two-tab tests run on the in-memory backend, which runs each guarded write in one step. That IndexedDB runs overlapping readwrite transactions on one store one at a time, in creation order, across connections, is argued from the specification (IndexedDB 3.0); the release review also checked it on a fake IndexedDB written to the specification. No test runs two real IndexedDB connections.
- **The 360 px fit has its own test.** guest-list-css.test.ts reads the 400 px rules and the borders from the stylesheet, works out the stage a 360 px phone gives the ring, and checks that a 12-seat Initials round fits it at three quarters of its size. Removing the 400 px rules fails it.
- **The merge.** Master (27c17a0b2) is merged in, with #613, #581, #619 and #604. #613 (T-866) took admission index 63, so this branch's admission is at 64, re-admitted on the merged tree; the policy and the README's opening sentence say 458 cases, 453 on the CPU shards, as #619's test now requires.
- Checks, local, on the merged tree:
  - ESLint clean on every file this round touched; TypeScript clean for the app and for e2e.
  - Vitest, the guest-list suites with the house guards: 1115 of 1115 in 31 files.
  - The web build, then CI's bundle checks on it: 54 of 54. `node --test .github/gpu`: 463 of 463. The full browser listing matches the reviewed inventory: 458 cases, none missing or extra.
  - Red checks, each guarantee undone on purpose with its test failing and the file restored byte for byte: 10 of 10. An attach that reads the view when it stores rather than as it begins; each attach confirming the list as it begins (the per-attach freshness of the second round's rule); the 400 px padding trim; the mark's thirty days; the portraits cleared before the list; the mark only once the list has gone; the view read before the list; the confirmation by a save that finds its list removed; the mark on a device with no portrait database; and the page taking back a portrait whose guest has left.
  - The browser case was not run locally this round: the machine's memory did not admit a browser run. CI's E2E CPU shards run it on this head.

## 15 December 2026: the release review's fourth round

The release review did not pass 8d7035f08. Its model of last round's scenario, pointed at that head, left no portrait in any of 2001 Delete moments (117 at 10fbf1cfe), and the rest of the third round held. But the view still moved without the list: the list store recorded the mark as it read it, so a read the page then threw away (a refresh given way to a change made during it, or one whose read of the list failed) left the tab holding the new mark while it still showed the deleted list, and a sweep in the desk's own tab moved the view through its erase. The tab's next portrait was then stored for the deleted list, and only released.

- **The view moves only with a list the page takes up.** The list store now only reads the mark, records nothing, and answers with it: read before the list (and again after a read that finds no list, which has no list to protect), and within each save under the cross-tab lock. The page state takes that view as it takes up the list it was read with: as the list opens; on a refresh that takes another tab's change up or finds the list unchanged; on starting again; on the read after its own Delete; and on a save's answer. A refresh given way to a change made here, or one whose read of the list failed, takes nothing; an erase and a sweep move no view.
- **A removal taken up removes the removed list's portraits.** When the page takes up its list as removed, the portraits that list named (on the page, in its Undo and in the last give-way) leave the device at once, rather than waiting out the hour's grace: the list's Undo went with it.
- **A mark that cannot be read** (storage refused, or a damaged database) leaves the tab without a view. Its portraits are kept for the visit only, and say so, as in the second round, rather than refused as if the list had been erased.
- **A run stopped by another tab's change says why**: "Stopped after 1 file: the list was changed in another tab, so the rest were not attached." The portrait in hand is taken back and not counted.
- **The mark's thirty days are pinned where they are wired**: a list-store test keeps a Delete's mark through a sweep two days later, and sees it go at thirty-one.
- **The 360 px test reads the stylesheet as a browser does**: every padding form by its count of values, and the 520 px rules that give an open table's ring the row's full width.
- **Checks on this round's code** (master 27c17a0b2 merged in): TypeScript for the app and for e2e clean; ESLint clean on every file the round changed; Vitest 1122 of 1122 tests in 31 files (the guest-list suites, the page store, no-names-leave, slim fonts, seat truth, route inventory, house tokens, idb-cache and the guest-list CSS); the web build, then CI's bundle checks on it, 54 of 54; `node --test .github/gpu` 463 of 463; the browser listing matched the reviewed inventory (458 cases). Eighteen red checks, each failing its tests and restored byte for byte: eight new (the list store recording the view as it reads; an erase recording the view it leaves; a removal taken up releasing its portraits rather than removing them; a tab with no view refused rather than keeping its portraits for the visit; the list store's sweep keeping marks only the portraits' hour; a read that finds no list keeping the mark read before it; a bulk run not stopping on a take-up; the 520 px rules), and the third round's ten again.
- **Master merged again** (0ce5c2c92: #617, whose shard warm-up spec admitted three browser cases at index 64). Only the four gate files conflicted; they keep master's text, with this case's admission and row after #617's, at index 65: 461 cases, 456 on the CPU shards. #617 changes no guest-list file. On the merged tree `node --test .github/gpu` passed 464 of 464 and the browser listing matched the reviewed inventory (461 cases); the case is re-admitted at index 65 with that listing's identity, its spec unchanged since ce713c0f8. The merged tree's TypeScript, Vitest and build run in CI.
- **Limits.** With the mark unwritten (storage full), no other tab is refused by it: a portrait one stores meanwhile goes at that tab's next read of the list only when no other list is stored by then, and at its next save only when the stored list's count shows the removal (the fifth round); otherwise it stays until the list page next opens the plan afresh, after its hour's grace. A tab frozen for more than thirty days, across a Delete elsewhere and the mark's expiry with no list stored since, could still store portraits as it wakes, until it finds the list removed: a bulk run can store more than one before that take-up stops it, and each is removed at the take-up.

## 16 December 2026: the release review's fifth round

The release review closed the fourth round's main finding. In its model of two tabs, no guarded write by the other tab landed after a Delete's mark in any scenario with the lock and the mark, and each fault it planted was caught by the model and by this change's tests. It did not pass 3d8ab9fc2 for one older path, which it ruled a condition because it breaks the Delete promise: a save held while a phone's page was hidden (the browser drops a lock request when it suspends a page) could wake after another tab's Delete and that tab's first save of a new list. It met the new list as another tab's copy and wrote over it: the deleted names came back, the new list's guest was lost, and the tab took the new mark, so its next portraits were kept.

- **A save for a list removed since writes nothing over the list started after it.** When the stored copy is another tab's, a save first asks whether the list its tab loaded has been removed since. A Delete or a sweep leaves a new mark of erasure only once the list has gone, so a mark that is no longer the one the page took up with its list says so. When the mark could not be written (storage full), the stored list's count says so: every save counts one more than the larger of the stored copy's and its own loaded copy's, so a later copy of the list a tab loaded always counts higher, and a stored copy that does not was started after a removal. The count is read only when the save holds the cross-tab lock: a save made without it can land out of turn and count lower. Either way the save answers that the list was removed elsewhere, writes nothing and gives way to nothing; the page takes the removal up, its change goes with the removed list, and so do the removed list's portraits.
- **Tests.** The held save across another tab's Delete and new list, as the page lives it, with the mark written and with storage full for the mark: the new list stands with its guest, the page holds no guest of the deleted list, and no portrait is stored. At the store: the same two forms; a later copy of the loaded list still saved over under the lock; and, without the lock, a stored copy that counts no higher saved over as before. A read that finds the list answers the mark as it stood before the list was read, so a Delete landing just after that read leaves the tab a view that refuses its portraits. The removal test now also removes a portrait that only the page's Undo names.
- **Words.** The mark's thirty days, in the code as in the pull request; a mark left unwritten, which refuses no other tab, and whose portraits go when that tab finds the list removed, at its next read of the list only when no other list is stored by then and at its next save only when the count shows it (the sixth round's words); a read that finds no list, which is not refused for the Delete that removed the last one, while a second Delete in another tab, before that list is first saved, refuses its portraits until its first save.
- **Limits.** These guarantees rely on the browser's cross-tab lock (the Web Locks API). In a browser without it, or one that drops the request twice, a save can land between another tab's Delete steps and write the deleted list back, and no save reads a count there. With the mark unwritten, a held save finds the list removed by the count unless the new list has by then been saved more times than the copy it held.
- **Master merged three times.** bfea2b412 (#624, #544, #622, #621 and #626) and 3d1f8136c (#628, #629, #623 and #634) change no gate file and no guest-list file, and each merge is git's own, with no conflict. 0def3eb75 brought twenty-six more pull requests, among them #572 (T-856), whose unknown-room case took admission index 65: the four gate files keep master's text, with this case's admission and row after #572's, at index 66: 462 cases, 457 on the CPU shards. The case is re-admitted there with the merged tree's listing identity, its spec unchanged since ce713c0f8. #623 refuses a pull request that adds a line naming a folder on someone's own computer; its check finds none in this branch's commits or their messages.
- **Checks.** On the round's code, before the merges: twenty-five red checks, each failing its tests and restored byte for byte. Seven are new: the fourth round's save, with no check, which fails both forms of the held save, as the page lives it and at the store; the mark not compared with the page's view; the count not read; the count read without the lock; a stored copy that counts the same taken for a later copy; a read that finds the list answering the mark as read after it; and a removal taken up leaving the portraits only the Undo names. The fourth round's eighteen ran again. ESLint is clean on every file the round changed. With bfea2b412 merged: Vitest 1129 of 1129 tests in 31 files; the web build, then CI's bundle checks on it, 54 of 54; the browser listing matched the reviewed inventory (461 cases, none missing or extra); TypeScript for e2e clean. TypeScript for the app named one fault the round brought: the runner that asks the browser for the lock still declared its work as taking nothing, though the work is now told whether it holds the lock. That line is fixed, and the JavaScript it compiles to is unchanged byte for byte. With 3d1f8136c merged: TypeScript for the app and for e2e clean; `node --test .github/gpu` 464 of 464; CI's `.github/scripts` tests 96 passed and 1 skipped, of 97. On the head, with 0def3eb75 merged and its lockfile installed: TypeScript for the app and for e2e clean; Vitest 1129 of 1129 tests in 31 files; the web build, then CI's bundle checks on it, 54 of 54; the browser listing matched the reviewed inventory (462 cases, none missing or extra); `node --test .github/gpu` 465 of 465 on the merge and 465 of 465 after the re-admission.

## 17 December 2026: the release review's sixth round

The release review closed the fifth round's finding: a held save writes nothing over a list started after its own was removed, by the mark and, under the cross-tab lock, by the count. A read's mark, taken as it stood before the list was read, and the removal of a portrait that only the Undo names held; the master merges and the re-admission at index 66 were exact. It did not pass 4dfbd79a2 for a regression that round brought. The sweep let a plan's mark of erasure go after thirty days even while a list was stored for the plan, and the fifth round's check then read the missing mark as a Delete: a tab whose save was held (a phone suspending during the lock request, or a busy answer) and met that list's later copy answered that the list was removed elsewhere, and the page removed the live list's portraits, kept only on this device.

- **A mark stays while its plan has a stored list.** The tabs on that list hold the mark as their view, so the sweep takes a mark only once its plan has no stored list and its thirty days have passed. A mark other than the page's view then always means that a Delete or a sweep removed the list it was taken with.
- **A removal never costs a live list a portrait.** The portraits of a list taken up as removed are removed only where the list stored now does not name them, read in the same turn of the cross-tab lock as the removal. When the lock is not had in time, or what is stored cannot be read as a list, none is removed and the tidy-up decides. In a true removal this keeps nothing back, since the list started since has portraits of its own, under new ids. It holds for any answer that takes a live list for removed, such as the count misled by another tab's save made without the lock.
- **The page shows what is kept.** When a save finds its list deleted and another started in another tab, the page takes that list up in its place and says so: "This list was deleted in another tab, and the list started there since is shown here instead. Your last change here was not kept." Its next change is then saved over that list as the copy it loaded, so the other tab's guests stay. A press of the Print button that meets it prints nothing.
- **A tab that loaded no copy has none that could have been removed.** Its typed list is saved over a list another tab started after a second Delete, as before the fifth round, and the page says the list was also changed in another tab.
- **Tests.** The sweep thirty-one days on, at the store and on the page: the held save meets the other tab's later copy as before, and the page's portrait stays. The safety net at the store (kept where named; all removed with no list stored; none while the stored value cannot be read or the lock is held) and on the page (a locked save the count misleads keeps every portrait the stored list names). The page taking up the list started elsewhere, whose next change keeps the other tab's guest, and the paper's press stopping on it. The browser's own lock runner with stand-ins for its lock manager: a request granted, or dropped and then granted, runs the save holding the lock, so across an unwritten mark the count shows the removal; one dropped twice runs it without, and it goes over the list as before. The page's held save with the mark written now has the other tab save its new list twice, so only the mark can show the removal; the store's runs with and without the lock.
- **Words.** The unwritten mark says only what happens: its portraits go at the tab's next read of the list only when no other list is stored by then, and at its next save only when the count shows the removal; otherwise they stay until the list page next opens the plan afresh, after their hour's grace. So in the code, in the pull request and in this record's fourth and fifth rounds, corrected in place. The pull request's Delete paragraph is no longer stated as absolute, and its limits name a tab with no view and a mark that cannot be read. The save's and the removal check's descriptions in the code say what they do now.
- **Checks.** On the round's code, before the merges: thirty-six red checks, each failing its tests and restored byte for byte. Eleven are new: the sweep taking the mark of a plan whose list is stored; a removed list's portraits removed even where the list stored now names them; that removal run without the lock; a stored value that cannot be read as a list taken to name no portrait; a save that finds its list removed and another started not carrying that list; the page taking an empty list though the list started there is stored; a tab that loaded no copy answered that its list was removed; the lock runner telling granted work that it runs without the lock, and telling work refused twice that it holds it; a press not stopping on the list taken up in place of its own; and the notice of a list replaced elsewhere given the removal's words. The fifth round's twenty-five ran again. Each test file the round changed, on its own: the store's 111 of 111, the page store's 162 of 162, the paper page's 84 of 84. ESLint is clean on every file the round changed. With 3586abaa8 merged and its lockfile installed: TypeScript for the app and for e2e clean; Vitest 1143 of 1143 tests in 31 files; the web build, then CI's bundle checks on it, 54 of 54; the browser listing matched the reviewed inventory (462 cases, none missing or extra), the same listing the case was re-admitted from but for the run's own timing; `node --test .github/gpu` 465 of 465. Master's next two changes, merged after these checks, are documentation only.
- **Limits.** A save made without the cross-tab lock in another tab can land out of turn, and the next locked save here can then read the live list as removed: its last change is not kept, and the list stored is taken up and said to have been started elsewhere; no portrait it names is removed. A tab with no view (its mark could not be read) stores no portrait, keeps its portraits for the visit only, and knows a removal only by the count, under the lock.

## 17 December 2026: the release review's seventh round

The release review found every item of the sixth round done, by faults it planted itself and by its two-tab model re-run on e9a108a23. It did not pass that head for one new path, open only without the cross-tab lock. A save read the stored list before the plan's mark, and carried the list it answered with, or its own list once written, with the mark read after it. Another tab's Delete landing between the two reads left the page a deleted list with the newer mark as its view, so a portrait could be stored for that list, and the page's next save could write the list back.

- **A save answers with the mark it read before the stored list**, as `open` does, and each list its answer carries goes with that mark: a list started elsewhere, a copy it gives way to, and its own list once written. A Delete after that read leaves the page a view that refuses the list's portraits, and its next save finds the list removed. The no-lock limit still covers a deleted list written back; the take-up no longer adds a path to it. Tests: each of the three answers, without the lock, with another tab's Delete and new list landing between the save's reads.
- **Checks.** On the round's code, before the merge: forty red checks, each failing its tests and restored byte for byte: the sixth round's thirty-six again, two of them moved to the answer line the round changed, and four new: the list taken up as started elsewhere, the copy given way to and the save's own list each carried with the mark read after it, and the save's mark read after the stored list. Each test file the round touched or leans on, on its own: the store's 114 of 114, the page store's 162 of 162, the paper page's 84 of 84. ESLint is clean on both files the round changed. With 7e6efc94a merged and its lockfile installed: TypeScript for the app and for e2e clean; Vitest 1146 of 1146 tests in 31 files; the web build, then CI's bundle checks on it, 54 of 54; the browser listing matched the reviewed inventory (462 cases, none missing or extra; master's Diary change moved five of its cases down their file, and no case was added, removed or renamed); `node --test .github/gpu` 465 of 465.

## 18 December 2026: merged, and checked live

The release review passed 27355716e, the seventh round's head. It was squashed into master on 17 December 2026 at 16:50 UTC as 947766e79, whose tree is the reviewed head's.

- **Master and the deploy.** CI on 947766e79 passed, and so did the deploy workflow that followed it (the API's migrations; this change touches no API file). The production build of 947766e79 was ready at 16:52 UTC and serves venviewer.com; it was still the build served at the live check. Its scripts carry the change's own words, among them the sixth round's notice of a list started in another tab.
- **The live check**, on 18 December at 21:36 UTC, in headless Chrome against venviewer.com, at `/plan/<plan>/guests?kit=on`, with every request other than GET refused and recorded. The plan was a preview made for the check in the Grand Hall, fifteen round tables of twelve; as an unclaimed preview with no enquiry, the daily cleanup removes it three days after its last save.
  - twelve guests pasted, and seated at the room's fifteen tables: 12 of 12 have a seat;
  - twelve portraits matched by file name and attached; a thirteenth file, named for no guest, was left unguessed;
  - Table 1's ring at 12 / 12 with More seats turned off, its twelve portraits drawn from the device's own copies; Names, and the Ivory card; a long table taken to 13 / 24, then back to a round table's 12 / 12;
  - two guests swapped with one click, the swap kept across a reload;
  - the Host & VIP guide (`/plan/<plan>/guests/paper?kit=on&sheet=host-guide`) with the ring's twelve portraits; Covers for the caterer with no name and no picture.
- **Nothing left the page.** 67 requests, every one a GET, and none carried a body; the API was asked only for the plan's read, three times. No address held a guest's name or a portrait's file name. The console logged no error.
- **The test list is gone.** The page's own Delete removed it, and the device's two stores then held nothing for the plan.
- **A first run**, that evening, used the plan the check was written for, which the same cleanup had removed. The page said so ("The room for this plan could not be opened, so its tables were not counted. Your list is unaffected."), every request was a GET with no name in it, and its Delete left both stores empty.
- **Words.** The fourth round's limit for a tab frozen past thirty days is corrected in place, as the seventh round's review asked: a bulk run in that state can store more than one portrait before its take-up stops it, and each is removed at the take-up. The pull request's text says the same.
