# 22 · The platform on Studio: the room people prefer, with the whole house behind it

Written Saturday 19 December 2026, at the founder's request for a goal he can run. Task **T-923** (an umbrella: each slice takes its own number, pull request and record file from the merges chat). Status: running since 19 December 2026; slice S0 in progress (the record is [T-923](../docs/state/tasks/T-923-the-platform-on-studio.md)). Written against origin/master `7edffc10f` and against Trades Hall Studio as it ran privately that day (the review build, which is ahead of the newest numbered installation, 18.64, in its planning tools).

## The /goal block

```text
/goal Read goals/22-the-platform-on-studio.md, then deliver it end to end under AGENTS.md and .claude/conventions/shipping-changes.md: Trades Hall Studio becomes the planner the platform serves, with sign-in, saving, sending, the staff desks and the hallkeeper's sheet behind it, and every finding of the planner's quality-of-life ledger (T-817) fixed or closed on it. Go as fast as sound work allows: run independent slices side by side in separate worktrees cut from origin/master (never the shared checkout), each lane with its own files, effort and model. Keep Studio's look, motion and handling as they are; build the house behind it through the one bridge and its written contract. Nothing built may daunt the person using it: follow .claude/conventions/product-experience.md and show the founder real frames for every look decision. Before each slice read Codex's dated session log and the shared log, write what you are about to touch, and have Codex review the slice; never change a Studio module without an entry agreed there. Two tracks: full proof (a failing-first test, planted faults, repeats under load, an independent review) for anything that can lose, expose or misreport someone's work; themed batches with proof in proportion for the rest. PASSED before every merge, then deploy and check the changed flow live. Ask the founder only by button and only what blocks. Print the scorecard in the conversation at the end of every slice.
Done when the scorecard command has been run and its output printed in this conversation with every line met: (1) every row of the parity table works in the Studio planner on production, or is closed by the founder's button; (2) each of the 306 ledger findings is fixed in a batch that was checked live, shown not to exist in Studio with the file that shows it, taken by a named owner, or declined by the founder, and none is untouched; (3) the four job scripts pass in CI on the Studio planner inside their budgets; (4) the break-it-on-purpose matrix keeps the work in every scenario; (5) blind first runs by fresh agents finish each job unaided at desk and phone sizes; (6) the independent review and Codex's review of every screen against the product experience brief have no open point, and the founder has seen the frames; (7) the production route pass is green on the deployed commit; (8) the shared log has an entry from both sides for every slice. Until then keep working, taking the next unmet line. If every unmet line waits on a button already put to the founder, print the scorecard, say what waits, and stop.
```

The block can be pasted again in a new chat at any time: the scorecard says which line is next.

## Outcome

The founder prefers Studio's room and planner to the planner the platform serves today. He asked for three things together:

1. Studio becomes the planner, with the platform's admin and back-end side built onto it. Studio has almost none of that side today.
2. Every friction point the planner's quality-of-life review found (T-817, 306 findings) is fixed or closed on it, as fast as sound work allows.
3. Nothing built may daunt the person using it. They should feel productive and competent, on a tool finished well enough that working in it feels good. [The product experience brief](../.claude/conventions/product-experience.md) is the standard, and the founder judges the look.

He also asked that Claude sessions and Codex each know what the other is doing throughout.

The four people this serves are the ones T-817 reviewed for: an organiser with no account, often on a phone; a returning client with a plan code; a venue professional; a hallkeeper.

## What this goal absorbs, so nothing has two owners

- T-817's ledger and its unfinished proof work: whole-job timings, job scripts with budgets in CI, blind first runs and the staff session kit. T-817's own lane keeps its open pull request and the fixes it has already built until they land.
- Goal 03 (the planner): slice 0 reads it and records which of its open slices this goal replaces.
- Not here: Studio's own look, camera, motion and presentation, which stay Codex's work; the captured room's reconstruction quality (goals 13, 20 and 21); the Diary, the Day Board and the conversation themselves (goals 05 and 19), which this goal only connects to.

## The line between this goal and goal 23

Goal 23 (the house behind the room) was written the same day from the same request.

- **This goal owns the plan, up to and including its frozen snapshot.** Studio as the planner, the bridge and its contract, the plan records in `packages/types`, the placed-object and configuration routes, plan codes, sending, locking and freezing, and every screen a person sees inside the planner.
- **Goal 23 owns everything that uses a frozen snapshot or an event.** The enquiries and staff desks, prices, quotes, proposals and deposits, the Diary and the Day Board, the hallkeeper's sheet and event-day tools, guest records, stock records and the December review's findings. Goal 23 builds no bridge.
- **They meet at three written things:** the snapshot's schema, a set of real Studio plans kept as fixtures that goal 23's sheet and prices are tested against, and the address by which a desk opens a plan in the room. A desk's buttons call this goal's routes; a desk never writes a plan itself.
- The December review's planner findings come to this goal's ledger as a list (file, line, harm, state) and are merged with T-817's in slice 0, one entry for each distinct problem. A finding that harms people on the live planner today is fixed there now, on the full-proof track, and its test joins the bridge's suite. It does not wait for the cut-over.

## Where we are (read 19 December 2026)

Lines marked (C) are Codex's reading of Studio's code that day, kept with the task's local notes. Slice 0 checked them the same day, and the lines below carry its corrections. What it found is in [the task's record](../docs/state/tasks/T-923-the-platform-on-studio.md).

**Studio**

- A standalone plain-JavaScript Three.js application, kept outside this repository. It draws the Grand Hall with its balcony, street, entrance and first-floor neighbours; lays out a room in four styles for a guest count and presents the result; selects, moves, groups, joins and stacks furniture with undo; walks the room in first person; plans guest flow between rooms; and keeps name cards and seat notes. Its own read-me and dated session logs describe each part and the checks behind it. Two Codex chats build it.
- It has no sign-in, roles, server saving, locks, sending or second-person updates (C). It tells the person "Saved on this device" and "No booking made".
- A plan is not one document. It is separate browser records keyed by room: the room's pieces, rigid groups, the event with its schedule and guest flow, the guest list and the name cards (C).
- A placed piece carries the same fields as the platform's placed object: catalogue id, position, rotation, scale, order, group, linen and setting fields and notes (read in Studio's room link module). The room writes an empty note on each new piece and reads none; only the 2D editor reads or writes a note or a label. Studio adds its own: stacked pieces held under their base and numbered table services. All 47 catalogue entries equal the platform's, in id, category, size and shape.
- There is no single save function. Loads and saves pass through a small known set of modules (the room link, layout replacement, the event desk, groups, the name-card store and three functions inside the 2D bundle), and they are synchronous: start-up reads return at once and commits answer true or false (C). Reading a room that has no record seeds it with sample tables (C), which a plan opened from the server must never do.
- Its bundled 2D editor comes from this repository's 2D planner, on the branch of that planner's own unmerged pull request (586), but it is a build of no commit here: it also holds changes that no branch has. Its network calls are answered locally and its built file is patched by text against a pinned hash. So part of the platform is already inside Studio, by a route that breaks on any rebuild, and a build from source has to recover or rewrite those changes (S8).
- Its venue material (model assets, survey photographs and film stills, about 1.4 GB) is kept outside this repository, and some survey geometry is embedded in its source. All of it may be served publicly (D6).
- Known defects that day (C): replacing a draft with a previewed stack of ten chairs keeps one; "Restore previous layout" compares only top-level pieces, so it survives a change to a stack. Both were confirmed by reading and not run. Interactive WebGL appearance and frame rate are unverified on any device, by Studio's own logs.
- In the 3D room only the Grand Hall reads a stored layout and can be furnished. The Saloon shows three fixed tables, and the other rooms are bare. The 2D editor opens and saves six rooms.
- Studio applies its own doorway margins and guest-count ranges. The platform has founder-decided rules for door spaces and chair stock. Slice 0 lists each difference; the platform's rule stands unless the founder says otherwise.

**The platform** (this repository)

- Sign-in, roles and venue tenancy; venues and spaces; configurations, placed objects and public drafts; sending, review and approval; events, guest lists and seating; pricing, quotes, proposals, contracts and deposits; the Diary, the Day Board, requests and conversations; the hallkeeper's sheet and event-day tools; enquiries and the staff desks; inventory and reservations. The routes are in `packages/api/src/routes` and the pages in `packages/web/src/pages`.
- Plan codes do not yet work from end to end. The server makes a six-character code for each public draft and can resolve one, but no screen shows a code, the web application never resolves one, and the public read takes only a full id. S1 and S3 build that path.
- There are two ways to send, and only one freezes. Submitting for review freezes a snapshot and locks the layout. An organiser's enquiry freezes nothing and locks nothing today; S3 makes it freeze what was sent.
- The layout save is a full sync, read on master in `packages/api/src/routes/placed-objects.ts`: it stores the complete layout against the revision it was read at and removes any piece left out; it takes at most 500 pieces; a piece is named by its stored id or by the identity its planner gave it, never both. Studio's 2D editor allows 1,000 pieces (C), and the stored rows have no typed place yet for stacked pieces, rigid groups or numbered table services (C).
- Its planner draws every room from its stored row. Its stores already tell apart a plan that will not open, a save that failed and a clash with another tab. A refused send is held only inside the screen that sent it.

**The ledger** (T-817)

- 306 findings about today's planner when this goal was written, and 308 when slice 0 read the ledger. Of the 306: 6 where work can be lost, 33 serious, 186 moderate and 81 minor. About half are confirmed line by line in the code. Four fixes are merged, one is in review and three are built. The record is `docs/state/tasks/T-817-planner-quality-of-life.md`.
- Not done: whole-job timings, job scripts with budgets in CI, blind first runs and staff sessions.

## The system in one breath

Studio stays what people see and touch: the room, the camera, the furniture, the presentation. The platform becomes what it stands on: who you are, where the plan is kept, who may change it, what the venue has agreed and what the hallkeeper sets out. Between them is one bridge with a written contract. Before Studio starts, the bridge loads the plan this person may see and puts it where Studio already reads. Every change Studio makes goes back through the bridge to the server against the plan's revision, and the person always sees one of four plain states: Saving, Saved, Offline (kept on this device) or Changed elsewhere (with a choice). Staff tools open the same plan in the same room.

## Decided

- **D1. Studio's look and handling are not this goal's to change.** Its rendering, camera, motion, interaction, geometry, seating logic, undo and presentation are Codex's work and the founder's preference. A change inside a Studio module is proposed in the shared log and made by Codex or agreed with it first.
- **D2. One bridge, one contract.** The bridge is the only code that knows both sides. After a single authorised load it puts the plan where Studio already reads it, so Studio's start-up reads stay immediate, and it saves the complete layout by a conditional write against the server's revision. The transport is this goal's; the adapter inside Studio is Codex's. Whether Studio's working copy is its own device records under keys scoped to the person, venue, event and layout, or a store in memory, is settled with Codex in slice 0. No Studio module calls the API itself, and Studio is not embedded in a frame (its host forbids framing).
- **D3. The platform's document is the record.** Studio's records map onto versioned types in `packages/types`, validated at runtime. Nothing Studio stores is dropped on a round trip (stacked pieces, table services, labels, groups, name cards, guest flow), and a round-trip test proves it for every record kind.
- **D4. Work is never lost.** The device copy stays as the offline queue, never as the record. Every failure has a tested path: the break-it-on-purpose matrix is a gate.
- **D5. The 2D editor inside Studio is built from this repository's source**, with the bridge as its real adapter. The text-patched bundle is retired.
- **D6. Venue material is served, not committed (founder decision, 19 December 2026).** All of Studio's venue material, photographs and films included, may be served publicly. Photographs and films are served from hosting and are not committed to this repository.
- **D7. Fixes run on two tracks (founder decision, 19 December 2026).** Anything that can lose, expose or misreport someone's work gets full proof: a failing-first test, planted faults, repeats under load and an independent review. Everything else ships in themed batches, by screen or by job, with proof in proportion: a regression test for each behaviour, the normal gates, one browser pass at desk and phone sizes and one independent read of the batch. Proof follows what a change can break, not how small the finding looks.
- **D8. Nothing daunts.** Each new surface starts from the person's next step, shows one clear action, says the real consequence before acting, keeps staff controls off the organiser's screen and uses plain factual words. Encouragement is in design and finish, never in praise. The founder judges the look from real frames.
- **D9. The planner never misstates where work is.** "Saved on this device" appears only while that is the whole truth.
- **D10. Speed comes from lanes with separate files and owners working side by side.** PASSED before merge, deployment and a live check for each slice all stay.
- **D11. Studio's source comes into this repository as a package, unchanged (founder decision, 19 December 2026).** The changes the bridge needs inside Studio are prepared apart and merge only after Studio's builder has agreed them. The platform side and the bridge go ahead meanwhile.
- **D12. Guests' names, dietary and access needs may be kept on the server with the plan (founder decision, 19 December 2026)**, under these rules: seen only by the plan's owner and that venue's staff; never in a view-only link; removed 30 days after the event; erased on request; said plainly before the first save; the privacy page updated first.

## Slices

Each is shippable alone. S0 comes first and S1 second; after S1 the lanes run side by side.

| | Slice | Done when |
|---|---|---|
| S0 | **Ground truth and the contract.** The record file and a worktree. With Codex: fix the reference build by file hashes and write the contract (a schema for every record kind, the load, the conditional save and the error states). The parity table: every capability that reads or writes a plan, or that a person reaches from inside the planner, with who uses it, whether Studio has it and where it will appear. The ledger merged with goal 23's planner list and re-sorted against Studio: carries over, not in Studio, platform side, or Codex's. The scorecard command. H1, H2 and H7 asked. | Codex has reviewed the contract; the table and the merged ledger are recorded; goal 23's list is acknowledged; the scorecard prints. |
| S1 | **The bridge, reading.** Open a plan in Studio from the server by its code or id, as the person entitled to see it. A device draft that already exists is kept and shown as a choice, never overwritten. A plan with no pieces opens empty, never with sample tables. | Round-trip tests pass for every record kind; three identities get the right plans and are refused the wrong ones on the deployed API, and in Studio once it is served. |
| S2 | **Saving** (full proof). The conditional save of the complete layout, the four states, the offline queue, the clash choice, two tabs, a lost answer, and a layout larger than the save accepts. | The break-it-on-purpose matrix keeps the work in every scenario. |
| S3 | **The organiser's path.** Start with no account, get a plan code, come back on another device, sign in to keep it, fill in event details, send to the venue and see exactly what was sent. | The organiser's and the returning client's job scripts pass in CI inside their budgets, at desk and phone sizes. |
| S4 | **The venue's view of a plan.** A sent plan opens in the same room for staff, from the address a desk uses. Approving or asking for changes goes through this goal's routes. Stock limits and the room's booked time are shown inside the planner, read from goal 23's records. | The planner legs of the venue professional's job script pass; approval freezes one snapshot that the desks and the sheet both read. |
| S5 | **What the sheet needs from the plan.** The frozen snapshot carries every Studio record in typed form (stacks, platforms, table services, name cards), with real Studio plans kept as fixtures for goal 23's sheet. The approved room opens on a phone. | Goal 23's sheet tests run against the fixtures; the planner legs of the hallkeeper's job script pass. |
| S6 | **Seats.** Seat assignments and name cards belong to the plan and travel through the bridge. Guests' names, dietary and access needs travel with them under the rules of D12, and stay on the device until this slice opens. Guest records themselves are goal 23's. | A seat change, and the name on its card, survive a save and a reload on another device; no name or need is sent before the notice is accepted, and none is in a view-only link; the privacy page said so first. |
| S7 | **The ledger on Studio.** Themed batches by job; phones and tablets; keyboard and screen reader; reduced motion; frame rate on the declared devices. | No finding is untouched; blind first runs finish each job unaided. |
| S8 | **The 2D editor from source** (may start after S1). The 2D planner's own pull request (586) lands by its lane; then Studio's 2D editor is built from master with the bridge as its adapter. | Built by a command from this repository; no file is patched by text. |
| S9 | **Cut-over.** Studio serves the planner's address for everyone, on the founder's button (H3). Every stored plan opens in it, proven on a copy first. | The production route pass is green; the old chrome is retired after a quiet period. |

## The scorecard (done when)

S0 builds one command that prints these eight lines, each met or not met with its evidence. The goal is done when all eight are met.

1. Every row of the parity table works in the Studio planner on production, or is closed by the founder's button.
2. Each of the 306 ledger findings, and each planner finding goal 23 hands over, is fixed in a batch that was checked live, shown not to exist in Studio with the file that shows it, taken by a named owner, or declined by the founder. None is untouched.
3. The four job scripts pass in CI on the Studio planner inside their budgets. This goal owns the organiser's and the returning client's scripts end to end, and the planner legs of the venue professional's and the hallkeeper's; goal 23 owns their desk and sheet legs, and the line counts the legs this goal owns.
4. The break-it-on-purpose matrix keeps the work in every scenario.
5. Blind first runs by fresh agents finish each job unaided at desk and phone sizes.
6. An independent review and Codex's review of every screen against the product experience brief have no open point, and the founder has seen the frames.
7. The production route pass is green on the deployed commit.
8. The shared log has an entry from both sides for every slice.

What shows the result is right, other than the builder or the founder: the job scripts and their budgets in CI, the failure matrix, blind first runs by agents that have never seen the planner, Codex's review as a second reader built differently, read-only live checks after each deploy, and one 20-minute session with five Trades Hall staff (H6).

## Working with Codex

- Codex writes a dated session log beside Studio's working copy and publishes files by hash. Read the newest entries before each slice, and compare hashes before treating Studio's code as current.
- Claude sessions on this goal and on goal 23 write one shared log, newest first: what is about to be touched, what was changed and anything asked of Codex. The founder points each of the two Codex chats at it.
- Each slice goes to Codex for review through the codex tool, continuing one conversation so it keeps its reading of Studio. Its report is evidence to check, like any reviewer's. A second conversation's answers on the seam (ids, the save, what must survive a round trip, which of Studio's functions are safe to call) were gathered for goal 23 the same day: read them in slice 0 and open no third.
- Ownership: Studio's modules are Codex's. The bridge's transport, the contract, `packages/types`, `packages/api`, the tests and CI are this goal's. A change that crosses the line is agreed in the log first.
- Where the logs, the working copies and the ledger are kept is in the task's local run sheet, outside the repository.

## Forbidden

- Changing a Studio file without an agreed entry in the shared log. Restyling Studio.
- Committing Studio's photographs or films to this repository (D6).
- A second place where a plan is the record, or a Studio module that calls the API itself.
- Building a desk, a price, a sheet or a guest record here: those are goal 23's.
- Weakening or skipping a check to pass it. Merging without PASSED. Tests against a production database.
- Praise copy, badges or points; a visibly reduced phone mode; a new loading or working state that does not follow the activity convention.
- In anything bound for this repository: local folders, session ids, quoted conversation or private ledger keys.

## Human inputs (each asked by button, with frames)

- **H1.** Decided 19 December 2026: all of Studio's venue material, photographs and films included, may be served publicly (D6).
- **H2.** Decided 19 December 2026: Studio's source is kept in this repository, as a package; photographs and films are served from hosting and not committed (D6, D11).
- **H3.** The cut-over in S9.
- **H4.** The four open questions from T-817's review, already written up with frames.
- **H5.** The look of each new surface, from real frames.
- **H6.** A 20-minute session with five Trades Hall staff. The session kit is drafted.
- **H7.** Decided 19 December 2026: guests' names, dietary and access needs may be kept on the server with the plan, under the rules of D12.
