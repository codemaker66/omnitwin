# Browser release verification

The reviewed browser inventory has 498 cases. Eight hosted CPU shards execute
492 cases, a hosted built-site job executes one, and the five Twin performance
cases execute on the existing RTX 4090 through WSL D3D12. The final hosted job
reconciles every case against the reviewed inventory, including the original
skips; no case is expected to fail. What it holds the others against, the list of every
case of the committed suite and the digest of every committed file, is collected
by a job of its own (`browser-inventory`) from its own checkout. That job runs
beside the others, so the final job, for which every change waits, only
compares; it requires that job to have succeeded, as it does the others, and
takes what it collected only by the digest that job gave.

**Built site (T-965, 21 December 2026).** The page-load case times the site a
visitor loads, not the development server the CPU shards serve. A job of its
own downloads this run's Build job dist, checks that it is the dist that job
made, file for file, and runs the cases `built-site-tests.txt` names against
Vite's preview of it. The CPU shards leave those cases out. Playwright takes
one list of cases to leave out, so the shards join this list to
`gpu-tests.txt` when they run. The final job reads the same list, requires
each line to name one case of the reviewed inventory, and requires those cases
from the built-site job alone: its report must record Vite's preview on
127.0.0.1:4176, and its receipt the digest of the dist it served, hashed after
the run by a Node copy of the Build job's pipeline (a test pins the copy to the
pipeline's output), which must equal the digest the Build job wrote. A case
missing from every job, run in two, run where no list puts it, or skipped in
the built-site job fails the gate. The built-site job runs on both sides of
the GPU scope.

**GPU scope (Blake, 26 September 2026).** The GPU run is required only when a
change can reach what it measures: the renderer, the tour, the benchmark and
the toolchain that serves them. A change to the gate's own tooling under
`.github/gpu/` is in scope too, so it proves itself on its own GPU run (release
lead, 3 Dec 2026). That rule works by exclusion, so anything new there is in.
Only top-level files that never run in the GPU gate stay out: its `*.md`, the
CPU browser gate's `browser-baseline.json` and `reconcile-browser*.mjs`, and
unit tests (`*.test.mjs`, `test_*.py`). `gpu-scope.mjs` holds the rules; its tests list
examples on both sides. A change it cannot compare with a base commit is always
in scope. Inside the scope, the final job requires both paths, and a missing GPU
result is a failed gate, never an exemption. Outside it, the GPU job is skipped
and the final job requires the complete CPU partition. It records the five GPU
cases as not in scope, never as passed (`cpu-browser-gate-passed-gpu-not-in-scope`).
The inventory job makes the scope decision again on its own, and the final job
fails if the two disagree. Shared code outside these rules, such as the
application shell and global styles, can still move the Twin byte budgets. Such
a regression surfaces at the next in-scope run.

The original 353 identities and 42 skips are retained,
except one identity the role vocabulary retired, seven the front door
retired and the 26 old quiz cases replaced on 30 September; the four expected
failures became ordinary cases on 30 December 2026. The 2026-09-24 admission adds three ordinary Hallkeeper regressions:
approved sheet load failure and retry, approved PDF failure invalidating
printable contents, and a successful non-PDF response being rejected. The first
2026-09-26 admission adds three ordinary staff Enquiries regressions (T-632,
T-633): newest-first paging with its total, the pre-ordering API fallback, and
triage beside the list. The second replaces the button audit's `executive` case
one for one: that role was never in the vocabulary, and no role now has only
the analytics cockpit, so the case asserts that a manager is offered and can
open the cockpit, Pipeline and Proposals, and that platform-only views fail
closed on a typed URL. The third and fourth follow the front door (T-616): the
older home pages left their public addresses, so the Rite's six responsive
cases give way to six front-door cases at `/` (the same five viewports, and
every Ask about a date reaching the enquiry form), and the button audit's room
showcase case is restated on the front door's enquiry composer. Each replaces
its retired identities one for one, so the totals are unchanged. The fifth adds two ordinary Diary timetable regressions
(T-619): the week opening with its decisions due and tray and booking where it
is clicked, and on a phone a finger panning the lane while a long press lifts a
block that follows the finger. Fourteen on 27 September each add one ordinary case: the dashboard
shell's navigation on a phone, loadout captions at the photo grid's narrowest
column, the Diary holding steady while a week loads, every Diary label readable,
Go to date, the setup sheet read on a phone, the sheet's facts in view, the
sheet's checklist and plan taking turns on a phone, a rejected sheet's band,
the Day Board kept still and readable (its own spec, `day-board.spec.ts`),
Mission Control keeping what waits within reach (`mission-control.spec.ts`),
the handoff pack printed as a sheet (`ops-handoff-print.spec.ts`), each room's
ready-by time and checked rows on the Day Board, and the event-day board's
writes kept offline and sent once (`event-day-offline.spec.ts`). A fifteenth
adds two: the Enquiries desk naming and picturing no room a guest did not
choose, on a desktop and on a phone (`enquiries-desk-truth.spec.ts`). A
sixteenth adds one: Create opportunity landing on its one deal, selected in the
pipeline, however often it is pressed (`enquiries-hand-offs.spec.ts`). A
seventeenth adds one beside it: Hold a date in the Diary opening the Diary on
the date asked for with the hold ready, and the hold on the board once made. An
eighteenth adds one: the staff header staying the same element from the
Enquiries desk to the Diary and the Day Board (`staff-shell.spec.ts`). A
nineteenth adds two: the Layout reviews desk, a keyboard-only triage of three
layouts with no new tab opened, and the open review surviving a reload through
its address with a colleague's presence at 4.5:1 or better
(`reviews-desk.spec.ts`). Two more restate a case each one for one, as the
desk asks for a change request inline rather than in a dialog: the keyboard
audit's focus-trap case and the button audit's change-request case. A twentieth
adds three: the Clients desk, finding the Hendersons from the keyboard, opening
one onto a reload and closing it with the browser's Back onto the same results;
a name spelt as it was heard reaching the search as typed, under the
accessibility audit; and a phone, where the client replaces the list with no
sideways scroll (`clients-desk.spec.ts`). A twenty-first adds three: the
Pipeline desk, opening the overdue deal from its row and closing it as won
with its reason; the open deal surviving a reload through its
address, under the accessibility audit; and a phone, where the deal replaces the
ledger with no sideways scroll (`pipeline-desk.spec.ts`). A twenty-second adds
three: the Proposals desk, answering the client who asked for changes with a
version that starts from the last and is sent only after asking; a sent
proposal surviving a reload through its address, under the accessibility audit;
and a phone, where the proposal replaces the ledger with no sideways scroll
(`proposals-desk.spec.ts`). Three more keep their titles as the desk replaces
the view: the button audit's two proposal cases and the keyboard audit's. A
twenty-third and twenty-fourth add three for the client's proposal page: on a
link, accepting asks the name and sends the version read, and a newer version
is shown rather than accepted unseen; the page printed as a document
(`proposal-share-link.spec.ts`); and Preview as the client, which draws the
latest version and calls no client route (`proposals-desk.spec.ts`). One on 28
September adds one: the Proposals desk saying which layout goes out, the
client's own, read across the panel on a desk and on a phone with no sideways
scroll (`proposals-desk.spec.ts`). One on 29 September adds one: a price
picked from the venue's list in the proposal composer, priced for the event,
from the keyboard on a desk and on phones (`proposals-desk.spec.ts`). One on
3 October adds two: a proposal kept as a template starting the next,
priced from the list as it stands, and a template over words already written
adding only what is new or keeping them to copy, with Undo after Remove
(`proposals-desk.spec.ts`). One on 4 October adds two: an AI draft of the
message used and read through before Save, from the keyboard on a desk and
on phones, and nothing about AI without a provider, a failed draft drafted
again, words kept to copy and AI taken away when it is not available
(`proposals-desk.spec.ts`). One on 8 October adds two: Find in the staff
header, a client, a date answered room by room in the Diary and a booking on
the board found from the keyboard on a desk with the accessibility audit open,
and on phones a magnifier opening a sheet that fits 390 and 320 px, with sales
offered dates and pages and never the client search, and an admin's full
header row held without overflow at every width it changes at
(`find-anything.spec.ts`). The next, on 9 October 2026, restates the Day
Board's two cases one for one and adds two, as the board is rebuilt on the
attention system (goal 19 S3, T-651): the board breathing only where the
attention system says, with its legend in the slots' words and the keyboard
stepping the day; one room at a time on a phone with the day running down the
screen and a slot opened to its sheet; every word kept and every breath lost
under reduced motion; and the dark wall register without the day controls,
readable from across the room (`day-board.spec.ts`). The next, on 10 October
2026, adds four cases as expected skips: the living timetable with three
identities (goal 19 S4, T-651), the office, a hallkeeper and a client against
the real stack, asserting the copper ring on the hallkeeper's slab within a
second of the client's request by timestamps, exactly one owner under a
double accept with the loser told who has it and the client seeing the same
name, a staff-private note never reaching the client, and a deleted plan
closing the client's door at once
(`living-timetable-three-identities.spec.ts`). Like the Diary's live cases
they run only with the live stack (`E2E_LIVING_TIMETABLE=1`), so the hosted
shards record them as skips; this changes the inventory from 385 to 389 and
the expected skips from 42 to 46. The next, also on 10 October 2026, adds two
ordinary cases for requests and conversations on the slot (goal 19 S4,
T-651), route-mocked: the hallkeeper reading the client's ask on the slot's
card in the paper register, one tab per thread with the copper badge only on
the thread the client can read, the floor's first note opening the floor's
thread and sent under one key, and the request taken and handed to a named
colleague; and the client asking for ten more chairs on the live slot in one
gesture, reading who has it in the house's own words on the poll, and being
closed out in one sentence when the link is revoked
(`living-timetable-slot.spec.ts`); this changes the inventory from 389 to 391
and the CPU partition from 384 to 386. The next, on 16 October 2026, adds two
ordinary route-mocked cases for the enquiry's Diary answer (T-635): the
Enquiries desk answering with nothing to press and Approve holding its place,
on a desk and on a phone (`enquiries-diary-answer.spec.ts`); this changes the
inventory from 391 to 393 and the CPU partition from 386 to 388. The next, on
18 October 2026, adds eight cases as expected skips: live co-editing v1
(T-664), two signed-in venue staff on one layout against the real stack, the
presence row with the room each is viewing, a move, a placement and a delete
reaching the other browser's scene within the budget by timestamps and then
committing, the later write on one table winning with the person it overrode
told, a dropped connection resyncing from the server, the saved layout holding
exactly the last writes, and a client seeing nothing new
(`layout-live-coediting.spec.ts`). They run only with the live stack
(`E2E_LAYOUT_LIVE=1`), so the hosted shards record them as skips; this changes
the inventory from 393 to 401, the CPU partition from 388 to 396 and the
expected skips from 46 to 54. The next, on 26 October 2026, adds three
ordinary cases for the Grand Assembly behind `?assembly=accio` (PR #172): a
saved Grand Hall layout that assembles itself, comes to rest as placed and
hands the camera back on its final framing without writing anything, Escape
snapping it to the true state, and the layout simply opening without the flag
(`grand-assembly.spec.ts`); this changes the inventory from 401 to 404 and the
CPU partition from 396 to 399. The next, on 26 October 2026, adds one
ordinary case for phone touch on the planner (PR #196, card-dock lane P): real
CDP touches on a phone-sized planner with the API stubbed, where a quick swipe
with a round in hand turns the view and places nothing, a quick tap places one,
a hold, a slide and a lift place it with the camera still, a still finger on a
placed round lifts and carries it, and two fingers walk and zoom
(`planner-touch-arbiter.spec.ts`); this changes the inventory from 404 to 405
and the CPU partition from 399 to 400. Also on 26 October the Assembly went on
for everyone (Blake), so its third case is restated one for one: with no flag a
layout plays the first time it opens, the visible Skip hurries it to its end,
and after a reload it opens as placed. The totals are unchanged.
The next, on 27 October 2026, adds six
ordinary cases for planner work that outlives the page or the layout (PR #279,
cloud lane C, QoL D-01 and D-X3), against an in-memory layout server two browser
contexts share: in both chromes a move reaches the server as soon as the page is
hidden and a move cut off by closing the tab comes back on this device with a
receipt, then saves; in the new chrome a move made just before switching to the
Saloon reaches the server and a second browser, and a switch whose save cannot
arrive still opens the Saloon and says the move is kept here
(`planner-work-survives.spec.ts`); this changes the inventory from 405 to 411
and the CPU partition from 400 to 406.
The next, on 29 October 2026, adds eight ordinary cases for Plan 19 L5's
deposits and contract signature (PR #284): three in `proposal-contract.spec.ts`,
four in `proposal-deposit.spec.ts` and one in `proposals-desk.spec.ts`, against
route-mocked API responses with Stripe's page stubbed; this changes the
inventory from 411 to 419 and the CPU partition from 406 to 414.
The next (dated 28 October 2026, admitted after L5's) adds two ordinary cases
for a request step pressed with no connection (L9): the slot's card says the
press is waiting to send and still
says nobody owns it, the press survives a reload in the browser's own store and
goes as the same step under the same key when the connection is back, and when
someone else took it first the slot says so by name and the press is put away
(`living-timetable-offline-steps.spec.ts`); this changes the inventory from
419 to 421 and the CPU partition from 414 to 416.
On 10 November 2026 Blake chose concept C for the Day Board, the rooms in the
desks' register, so its phone case is restated one for one: it no longer shows
one room at a time with the day running down the screen, and now proves every
room in one column no wider than the phone, the present on the hours above the
rooms and on every room's bar, and a slot opened under its own room to its sheet
(`day-board.spec.ts`). The other three Day Board cases keep their identities.
The totals are unchanged.

After it, a case written on 6 November 2026 adds one ordinary case for the new
chrome cleared away (T-680 in T-671's chrome, behind `?chrome=v2`): `\` and the slate's crest
hide every zone but the crest, which stays where it stood; one Esc brings the
tools back; the room takes the pointer where the chrome has gone; and L and `/`
open their panels with the tools back (`planner-chrome-v2-clear.spec.ts`); this
changes the inventory from 421 to 422 and the CPU partition from 416 to 417.

On 13 November 2026 the planner's first-open event question is admitted again,
with five cases (PR #253, T-674; first admitted on that branch on 26 October,
against 405, again with three on 12 November, and placed after the clear-all
case above on 17 November). Five ordinary cases: a new, empty layout on a booted
planner with the API stubbed asks what the event is, the 2 key answers a
corporate event and Lay out then starts from theatre rows; a wedding picked with
a click is kept on the device, so a reload opens the layout without asking and
names its event; on the Grand Hall the welcome hands the question back with the
first panel in hand and showing it; an Escape that dismisses that welcome on a
page nobody has touched leaves the question asking, and Enter answers it; and a
signed-in planner's own layout writes its answer into the layout's metadata, the
PATCH body asserted (`plan-event-kind.spec.ts`). The rest of the suite runs on a
device told not to ask, through the default `storageState` in
`playwright.config.ts`, so no other identity or status changes; this changes the
inventory from 422 to 427 and the CPU partition from 417 to 422.

After it, the admission of 12 November 2026, placed after #253's when master was
merged into #388 on 22 November 2026, adds five ordinary cases for a table
holding a note this browser is not shown (PR #388, the web half of the guest plan notes),
against an in-memory layout server given #389's rules for held notes: in
today's chrome Delete leaves such a table and the notice names it, a save
refused for leaving one out says the server's sentence with no Retry, and a
table holding the person's own note goes in two saves; in the new chrome Keep
mine keeps a table someone has since written a note on, and Undo will not take
one away (`planner-held-notes.spec.ts`); this changes the inventory from 427
to 432 and the CPU partition from 422 to 427. On 22 November 2026 the spec reads
the new chrome's line in its receipt and its Keep mine case goes on to a reload
that puts a table back; no identity changed, and the admission's source commit
and hashes were taken again from that spec.

On 25 November 2026 the planner's kit, stage 1a (PR #472, T-719) is admitted
with sixteen ordinary cases, in two admissions placed after the held-notes
admission above, #388 having merged first (the kit was first admitted on its
branch on 22 November with fifteen, against 427). Seven are the guest list's
journey with the API intercepted before transport: a planner pastes 180 names,
takes the room's 18 tables, seats everyone and reaches the print dialog within
10 clicks and 3 typed fields, with every request and WebSocket recorded and a
canary name in none of them; the list is still there after a reload; the three
list sheets carry their version on every printed page and place cards on none,
read from Chromium's own PDF, with every name printed and each card's name
inside its card; two cases prove the socket check and the footer check notice
what they are there to catch; and at three laptop window sizes the wheel over
the list reaches its last guest (`guest-list-journey.spec.ts`). Nine are the
route accessibility audit's new routes, each at desktop, tablet and mobile: the
guest list with no guests, the same list seated, and the paper's table plan
(`accessibility-route-audit.spec.ts`, whose 33 earlier cases keep their
identities); this changes the inventory from 432 to 448 and the CPU partition
from 427 to 443.

On 7 December 2026 one ordinary case is admitted to the Day Board's spec for
what changed (the release lead's re-review of #361), placed after the planner's
kit's two admissions: a Diary move's waiting change marks its slot, the panel
says its Was and Now, and Got it pressed from the keyboard stays pressable and
keeps the keyboard while it sends, then hands it to the line saying who has the
changes (`day-board.spec.ts`); this changes the inventory from 448 to 449 and
the CPU partition from 443 to 444.

On 9 December 2026 one ordinary case is admitted to the Grand Assembly's spec
for a device that asks for reduced motion (T-820, Blake's choice of the day
before), placed after the Day Board's what-changed admission: the layout
opens as placed and no Skip appears, a double-click on Present plays the
show, the Skip's first press ends it, and a link that names the show plays it
as the layout opens (`grand-assembly.spec.ts`); this changes the inventory
from 449 to 450 and the CPU partition from 444 to 445.

On 14 December 2026 six ordinary cases are admitted to the planner's
mobile-shell spec (T-876), placed after the Grand Assembly's admission. The
two cases that passed nearest their time limit are split so that each has
room: three cases in place of one for the desktop hints and four in place of
one for a signed-out visitor's small-phone journey, the two former names kept
with their ids. One case is new, for a visitor who asks for reduced motion
(`editor-mobile-shell.spec.ts`); this changes the inventory from 450 to 456
and the CPU partition from 445 to 451.

On 14 December 2026 one ordinary case is admitted in a new spec for the
planner's arrival curtain (T-866, AL1), placed after the last admission above.
On a saved layout's address the curtain stays up while the layout's room is
still being read, though the canvas already draws the plain fallback scene,
and the known room's own frames lift it once the read is let go
(`planner-arrival-curtain.spec.ts`). The room is an uncaptured one, so no
capture welcome takes the arrival over. This changes the inventory from
456 to 457 and the CPU partition from 451 to 452.

On 14 December 2026 three more ordinary cases are admitted, in a spec of
their own placed after the arrival curtain's admission (T-876). They hold the
warm-up that CI's browser shards run before their first case to reading the
development server: with stand-in servers, nothing its page sends reaches an
API, on another origin or through the server itself, on open or as the page
is left (`warm-the-server.spec.ts`); this changes the inventory from 457 to
460 and the CPU partition from 452 to 455.

On 16 December 2026 one ordinary case is admitted to the planner's submit
spec, placed after the shard warm-up's admission (T-856). A layout whose room
could not be loaded is not sent for approval: the room's read fails, the
review panel says so and says to reload, and the submit endpoint is not called
(`planner-submit.spec.ts`); this changes the inventory from 460 to 461 and
the CPU partition from 455 to 456.

On 10 December 2026 one ordinary case is admitted in a new spec for named
guest seating and portraits on the guest list, and re-admitted on 14 December,
when it gained its print and list-store checks, and on 15 and 17 December,
placed after the last admission above: twelve guests are seated at a 12-seat
round table, their portrait files are matched by name while a file that names
no guest is never guessed, the table's ring shows the portraits kept on the
device and switches to Names and to the ivory card, a round table stops at 12
seats, one click swaps two seats and the swap survives a reload, the Host &
VIP guide draws its twelve portraits on screen and in print media, each
decoded over its guest's monogram, while Covers holds no name or picture, and
deleting the list removes its record and every portrait of the plan from the
device (`guest-list-portraits.spec.ts`); this changes the inventory from 461
to 462 and the CPU partition from 456 to 457.

On 19 December 2026 three ordinary cases are admitted to the phone planner's
spec, placed after the guest seating admission (T-887). A tap that can set
nothing down says why above the bottom bar and the card it carries, where it
can be read. As a phone's own browser answers, with touch and a coarse
pointer, the notice of a table in front of a door stands whole above that
table's card with its button under a finger, and the furniture list scrolls
under a finger that lands on a row, with nothing picked up
(`editor-mobile-shell.spec.ts`); this changes the inventory from 462 to
465 and the CPU partition from 457 to 460.

On 19 December 2026 one ordinary case is admitted to the planner's editor
spec, placed after the phone notices admission (T-901). A browser that
refuses the site its storage opens a layout with the room drawn, and a stroke
drawn on its floor is still there after the 2D plan and back; the case has a
describe of its own and opens the planner once (`editor.spec.ts`); this
changes the inventory from 465 to 466 and the CPU partition from 460 to 461.

On 19 December 2026 one ordinary case is admitted to the visitor's Send spec,
placed after the editor spec's admission of the same day (T-884). A layout that could not be
sent says why over the Send button, with nothing drawn over the sentence, the
sentence lying over nothing a person presses or reads, and the view switch,
the save notice's Retry and the schedule card's key still taking a press, the
card folded and open (`public-config-flow.spec.ts`); this changes the
inventory from 466 to 467 and the CPU partition from 461 to
462.

On 19 December 2026 one ordinary case is admitted to the visitor's Send spec,
placed after that spec's own admission of the same day (T-906). A table
removed on a desk is told of clear of the planner's bars and columns, in a
narrow window too, and the Undo beside the words puts it back
(`public-config-flow.spec.ts`); this changes the inventory from
467 to 468 and the CPU partition from 462 to
463.

On 19 December 2026 one ordinary case is admitted to the phone planner's
shell spec, placed after the desk case of the same change (T-906). A table
removed on a phone is told of above the bar, and the Undo beside the words
takes a press and puts it back (`editor-mobile-shell.spec.ts`); this changes
the inventory from 468 to 469 and the CPU partition from 463
to 464.

On 21 December 2026 the page-load case is restated one for one in the
performance spec (T-965). It times the built site in a job of its own (see
"Built site" above), against a budget chosen from the built site's measured
loads, so its title no longer names ten seconds (`performance.spec.ts`). The
inventory stays at 469; the CPU partition goes from 464 to 463, and the
built-site partition holds the one case.

On 22 November 2026 Blake chose the sentence first for the Day Board (T-753):
the day's sentence heads it, the next action offers Take it, one line of counts
filters the rooms, and each room is a card with its photograph, what it is
doing now and what comes then, with no bar of the day and no hours above the
rooms. So its phone case is restated one for one: it no longer proves the
present on the hours above the rooms and on every room's bar, and now proves the
rooms one to a row no wider than the phone, each with a small square
photograph, the next action held at the top, and a slot opened under its own
room to its sheet (`day-board.spec.ts`). The other three Day Board cases keep
their identities, and so does the case for what changed admitted on 7 December.
The totals are unchanged. This admission merged after those of 21
December, so it is the seventy-fourth, placed after the last admission above.

On 23 December 2026 one ordinary case is admitted in a spec of its own (T-1027).
A row of chairs dragged with a chair turned by two presses of Q runs under the
pointer, and the 2D plan shows a slanted table leaning as it stands in the room
(`planner-turned-pieces.spec.ts`). This changes the inventory from 469 to 470
and the CPU partition from 463 to 464.

On 23 December 2026 one more ordinary case is admitted in a spec of its own
(T-1029). On a phone every field of the Event details sheet can be read and
tapped, its heading stays in view, and a door taken off by a tap comes back with
its times (`event-details-by-touch.spec.ts`). This changes the inventory from 470 to 471
and the CPU partition from 464 to 465.

On 23 December 2026 two ordinary cases are admitted to the spec for planner work
that survives leaving (T-883). A phone and another page save the same layout,
and the phone's save meets the other's version. In the first that version opens
with the phone's own an Undo away, and only "Keep mine" replaces it; the notice
of a save that plainly failed is then measured on that phone. In the second a
"Keep mine" meets no connection, the page closes, and opened again it asks once
more (`planner-work-survives.spec.ts`). This changes the inventory from 471 to
473 and the CPU partition from 465 to 467.

On 24 December 2026 one ordinary case is admitted to the Day Board's spec
(T-1054). A room being set up for another day's event is on the board as in use;
Enter on the line of a request with no booking puts the keyboard on its card and
Escape puts it back; and the printed day holds every room though the screen was
narrowed to one (`day-board.spec.ts`). This changes the inventory from 473 to
474 and the CPU partition from 467 to 468.

On 24 December 2026 four ordinary cases are admitted in a spec of their own for
the enquiry form on the public front pages (T-1051). The questions, the room's
words and the letter never lie over each other from a small phone to a wide
screen; a letter that was taken is confirmed at once and its copy leaves without
widening the page, while a refused one stays; a press on Send counts while a
mistake is being named; and a jump to the form stops clear of the fixed header
(`enquiry-letter.spec.ts`). This changes the inventory from 474 to 478
and the CPU partition from 468 to 472.

Also on 24 December 2026 one ordinary case joins `navigation.spec.ts` for a page
whose own first file will not load (T-1066). The page opens again by itself; with
the file still broken it says that the server could not be reached, in place of
"Opening Venviewer…" for good; and its button opens it once the file is there.
This changes the inventory from 478 to 479 and the CPU partition from 472 to 473.

On 24 December 2026 one ordinary case is admitted to the Day Board's spec
(T-696). On a phone, one press on "Today's sheets" saves one file under the
server's own name though it was pressed twice, the keyboard goes to Cancel while
it prepares and back, and a dropped connection and a refusal are said beside the
button (`day-board.spec.ts`). This changes the inventory from 479 to 480 and
the CPU partition from 473 to 474.

On 24 December 2026 one more ordinary case is admitted to the Day Board's spec
(T-1057). In a page the browser has translated, the board goes on to the next day
and back, no error is left uncaught, and a check that is ticked is counted
(`day-board.spec.ts`). This changes the inventory from 480 to 481 and the CPU
partition from 474 to 475.

On 25 December 2026 one ordinary case joins `navigation.spec.ts` for a file that
the browser was told to keep as missing, as could happen while a release switches
over (T-1083). The page has it asked for anew, past the browser's own store, and
opens by itself. This changes the inventory from 481 to 482 and the CPU
partition from 475 to 476.

On 25 December 2026 three ordinary cases are admitted in a spec of their own (T-1089):
a plan that was saved in Trades Hall Studio opens there from its one address, and
Back goes to where the link was; it opens in the older planner after all when the
browser asks before it leaves and the person stays; work that the older planner kept
on the device is refused in words that lead to Studio, and the way back arrives with
that work (`planner-opens-in-studio.spec.ts`). This changes the
inventory from 482 to 485 and the CPU partition from 476 to 479.

On 26 December 2026 eight ordinary cases join in `floor-work-its-author.spec.ts`
for a tablet that two people use in turn (T-1049). A task with an issue, a fact
about a room, checks on the setup sheet, and work without a name are each kept
with no connection, told to the next person and sent once under the one who did
them, on a phone and at a desk. This changes the inventory from 485 to 493 and
the CPU partition from 479 to 487.

On 26 December 2026 one ordinary case joins the tour's walk spec for a building
model that does not come (T-1070). On a phone the tour stands though the
model's download breaks unseen; a press on Dollhouse asks once more and then
says so; "Try again" brings the model and leaves the keyboard on the mode; and
a failure from a line that has come back does not answer a new press
(`twin-walk.spec.ts`). This changes the inventory from 493 to 494 and the CPU
partition from 487 to 488.

On 30 December 2026 one ordinary navigation case is admitted for a front door
that is left early (T-1080). On a phone it is left while the code behind its
links is still on its way: it does not fetch the picture that the planner opens
on beside the next page's photograph, and once that is here the next page asks
for it (`navigation.spec.ts`). This changes the inventory from 494 to 495
and the CPU partition from 488 to 489.

On 31 December 2026 one ordinary case is admitted in a spec of its own for the
front door's first screen, which stands in the document before the page is
there. On a phone and a computer the page takes its place with every property of
every element as it was, never a frame without the hall's name or its photograph,
the keyboard on the same link and the link under a resting mouse still lit;
"Ask about a date" pressed before the page is there leads to the form; and
another address shows none of it (`front-door-first-screen.spec.ts`).
This changes the inventory from 495 to 496
and the CPU partition from 489 to 490.

On 30 December 2026 one ordinary Day Board case is admitted for what the board
says when something on it could not be read. On a computer and on the smallest
phone, a day that cannot be read again, the parts beside it and a lost line are
said at the foot of the screen, and no room, button or line of the page moves
for it, nor anything to press or to write in inside an opened function: a tap
aimed at a room before the notice came opens that room, and "Try again",
pressed from the keyboard far down, leaves the page where it is
(`day-board.spec.ts`). This changes the inventory from 496 to 497 and the CPU
partition from 490 to 491.

On 30 December 2026 one ordinary case is admitted for the words on the about
page's card for the panorama tour, which stood across the bright middle of its
picture on a phone. In seven windows, from the smallest phone to a laptop, it
draws the page without its words and sets their colour against every point
under them, and it reads the words that stand in for a picture that is lost
(`front-door-responsive.spec.ts`). This changes the inventory from 497 to 498
and the CPU partition from 491 to 492.

On 30 December 2026 the last four expected failures become ordinary cases of
the same identity. They held two faults of the hint that a first visit to the
tour shows: for whoever asks for less motion it stood half off a phone's
screen, and on an upright phone it lay over "See the plan"
(`twin-tour-responsive.spec.ts`). The inventory stays at 498, and the policy
holds the number of expected failures at none.

The 30 September admission follows Blake's replacement of the Craft quiz with
The Amissing Book (T-641). The old quiz's 26 threshold, questionnaire and result
layout cases retire with that public experience. Seven ordinary game cases in
`amissing-book-integration.spec.ts` cover desktop and phone opening narration,
branching choices and exact save/resume, three existing public entry aliases,
malformed checkpoint preservation and denied storage. They serve the original
game export after the same resume and content-based audio packaging as production.
All 370 unrelated identities and statuses remain unchanged, including the 42
skips, four expected failures and five GPU cases. The admission records the
reviewed source's base commit and exact file hash without claiming the new file
was already in that commit. This changes the required inventory from 396 to 377;
it does not waive execution or turn a failed case into a skip.

**Reviewed benchmark.** `source_manifest.py` and `verify-receipt.mjs` pin the
SHA-256 of `packages/web/e2e/twin-performance.spec.ts`. Any benchmark change
needs a reviewed re-pin of both. On 26 September 2026 the owner approved
the re-pin to `3560350f52bc0db11331a545d07df87d55ba86cdef9426b719b4a0a6fa3a2d15`.
The self-hosted fonts change (`777e3985`) had replaced the benchmark's blocks on
Google's font hosts with a block on the self-hosted `.woff` and `.woff2` files,
so the byte budgets keep measuring what they were set on. This benchmark version
has no GPU evidence yet; the next in-scope run supplies it. The baseline's
`inventoryAdmissions` records their exact source and listing provenance;
the historical `sourceRunId` and `sourceReports` do not claim to have executed
these additions. A listing enumerates identities only: test-body `test.fail`
and conditional `test.skip` statuses remain pinned to their reviewed execution
policy, and the final gate still requires every current case to execute with
its expected status.

**Re-pin of 22 December 2026.** On that day the owner approved the re-pin to
`070510f8348b1a16a76e4d66942eebe08d7d805aa425f1825d3e935bc11c47c7`
(T-971). In the two drag cases another page of the same browser now draws until
the press, so that a wait in the gate machine's graphics driver is over before
the measured drag begins. The cases also hold that the tour's first drag builds
no shader program and uploads no texture. Every limit, fixture, size, case name
and attachment is as it was. The grounds and the runs are in
`docs/state/tasks/T-971-first-drag-stall.md`.

**Re-pin of 1 January 2027.** On that day the owner approved the re-pin to
`4fef44a15098cf292615002f595b08e3eb59c02fa5542b02e5d19220dbe4e379`
(T-1180). Four of its five cases used to wait for Playwright's `networkidle`,
which a page reaches once: on a busy machine its half second of silence passes
before the tour has asked for its model, and every later wait for it is over at
once. They now wait until the tour has been drawn and has asked for nothing,
waited for nothing and built nothing for half a second. Every limit, fixture,
size, launch flag, case name and attachment is as it was. The grounds and the
runs are in `docs/state/tasks/T-1180-the-tour-check-waits-for-the-tour.md`.

The GPU profile is an observed reference workstation, not qualification of an
iPhone, iPad, ordinary office PC, photographic reconstruction or aesthetic
acceptance. Frame intervals measure renderer submissions and RAF, not physical
display presentation. All original pixel sizes, fixtures and limits remain.

On 8 October 2026 Blake approved re-pinning the profile's WSL kernel from
6.18.33.2 to 6.18.40.1 after WSL updated itself; Node, Playwright, Chromium, the
NVIDIA driver and the renderer were unchanged, and the five cases passed on the
new kernel (CI run 37691663611, attempt 2) before the re-pin.

On 16 October 2026 Blake approved the same re-pin from 6.18.40.1 to 6.18.54.1
after WSL updated itself again; the rest of the runtime was unchanged, and the
five cases passed on the new kernel (CI run 38873316500, attempt 1, PR #88's
merge ref 1f53ab8f) before publication refused the runtime.

On 14 November 2026 Blake approved the same re-pin from 6.18.54.1 to 6.18.58.1
after WSL updated itself overnight (the last gate on 6.18.54.1 passed at 01:20 UTC;
the operator refused PR #388's gate at 16:54 on the new kernel). Node 22.23.2,
Playwright's Chromium 147.0.7727.15, NVIDIA 616.92 and the renderer were unchanged.
The five cases passed on the new kernel (CI run 43624511341, attempt 2, PR #411's
merge ref 235b6843; 5 passed in 55.1 s) before publication refused the runtime.

On 30 December 2026 the owner approved the same kind of re-pin for the NVIDIA driver, from
616.92 to 621.47, which was installed on the reference workstation on 29 December
2026 (the last gate on 616.92 passed at 14:35 UTC that day). Node 22.23.2,
Playwright's Chromium 147.0.7727.15, the WSL kernel 6.18.58.1 and the renderer were
unchanged. The five cases passed on the new driver (CI run 52589406819, attempt 1,
master ee40ebb7; 5 passed in 42.0 s) before publication refused the runtime. In the
operator's second round of that run one case failed, orbiting the dollhouse, with two
sustained stalls where one is allowed, while other work ran on the workstation.

## One explicitly admitted local run

This is an operator-invoked, temporary process. No self-hosted GitHub runner,
daemon, GitHub App, rented GPU or branch-protection change is required. The
operator must be available while the hosted request is pending. Future runs
without an available operator expire and fail; this is not an unattended service.

1. Inspect the current CI run and the actual checkout SHA in the early
   `gpu-request-RUN_ID-RUN_ATTEMPT` artifact. Pull requests use the merge checkout,
   which can differ from the PR head. Admit that exact reviewed source explicitly.
2. Download the named artifact into a fresh request directory using `gh run
   download`. Preserve `request.json`, `trusted.json` and `READY.json` exactly.
3. Fetch the exact Git object into the local repository and independently run
   `source_manifest.py --repo REPOSITORY_PATH --commit FULL_SHA`. Confirm the
   source map matches the request. Create a fresh native Linux workspace with
   `git -c core.autocrlf=false archive`; do not reuse a mutable development tree.
4. Install the frozen dependencies and build outputs from that reviewed source
   with pnpm 9.15.4 and Node 22.23.2, using the existing offline pnpm store and a
   clean environment. Dependency preparation is a separate trusted operator
   step; it is not execution inside the browser sandbox. Retain its log. Only
   the two declared shared-package build directories and build-info files are
   permitted alongside tracked source and dependencies.
5. Run the prepared checkout's `.github/gpu/run-worker.py` with explicit
   `--workspace`, `--request-dir`, new `--output`, `--bwrap`, `--browser-cache`,
   `--pnpm` and `--lease` paths. Serialize benchmark work on this workstation.
   `--pnpm` is the self-contained installed 9.15.4 tool directory, not its binary.
   Use the same lease for every participating local benchmark controller.
6. Inspect the retained log, source checks and actual before/after runtime
   observations. Run `publish-result.mjs` with the explicit request/output/repo,
   run ID, attempt and admitted source SHA. It independently authenticates the
   original artifact and source, checks raw results, then publishes the bounded
   evidence blob and owner-authored commit status. Credentials stay in this
   controller and are never passed into the worker.
7. Wait for the hosted GPU verification and final complete-inventory gate.
   Preserve their normal Actions artifacts. An unreferenced Git blob is only
   the transport; its indefinite retention is not assumed.

The worker requires the reviewed Ubuntu bubblewrap 0.9.0 binary with SHA-256
`52231e1caf55bcbc667b269f49c63599a6f7db4767ae6a039580d0ff853db712`.
The qualification used the Ubuntu `bubblewrap_0.9.0-1ubuntu0.1_amd64.deb` package
downloaded and extracted into a temporary directory, without system installation.
Its archive SHA-256 is
`1b506492bd9c7fd0cdb4f02ac822f1d3e336b0aead5113c1239baf8db5db562a`.

## Clock and publication recovery

A `case start outside claimed run interval` rejection can expose a real host
clock fault. Preserve the rejected raw report, execution envelope and publisher
output. Do not edit timestamps, invent an envelope or relax the verifier. Compare
consecutive wall-clock and monotonic deltas, Windows/WSL UTC, the relevant boot's
`journalctl` output, Hyper-V implicit time synchronization and Ubuntu's
`systemd-timesyncd` state. A small net difference between run endpoints does not
exclude clock jumps within the run.

The [Goal17 investigation](../../docs/reports/browser-release-confidence-2026-09-15.md)
observed backward clock jumps and diagnosed competing Hyper-V and guest NTP
corrections as the cause; individual kernel adjustments were not traced.
Its reversible workaround kept one existing WSL session alive, recorded the
initial active NTP service, temporarily stopped `systemd-timesyncd`, and verified
stable wall/monotonic samples before invoking the unchanged worker. Hyper-V
remained the time authority. Restore the original service state in guaranteed
cleanup and retain that confirmation; do not permanently disable synchronization
or manually set timestamps. The diagnostic controller was an output-only
qualification artifact, not a committed runner command. Retain clock samples,
journals, service states and rejected results alongside qualification receipts.

After correcting the cause, use a new worker output directory and verify the
request belongs to the still-active, unexpired hosted attempt. An expired request
requires a new hosted attempt and its fresh request. The normal source, runtime,
clock, performance and publication checks still determine acceptance.

The publisher settles an uncertain blob or status POST itself, by reading GitHub
and re-sending identical bytes only where that is safe ([publishing](PUBLISHING.md)).
If publication still stops after its durable intent is written, do not delete
the intent or blindly rerun the publisher. Inspect the retained intent, bundle
and any blob/status responses, then query the exact nonce-bound status context
and Git blob. Verify the source/run/attempt, actor and exact bundle hashes before
deciding what happened. A missing local response does not establish that a remote
write failed; an uploaded blob alone is not a published or accepted result.

## Boundaries and evidence

The browser gets new user, process, network, IPC, UTS and cgroup namespaces;
read-only source/dependencies/tools; private writable caches/results; a private
Xvfb display; and `/dev/dxg`. External networking, host sockets, home directories,
mounts and credentials are absent. The process drops capabilities and cannot
create nested user namespaces. GPU access still exposes the graphics driver.
This is a specific tested boundary for reviewed source, not proof against every
host-kernel vulnerability.

Namespace UID 65534 maps to host UID 0 in the measured WSL setup. Isolation
comes from the mounts, namespaces and capability policy; this is not a separate
unprivileged host account. `exclusiveBenchmarkLease` and receipt `exclusive`
mean that participating benchmark controllers use one nonblocking lease. They
do not assert that the host desktop or every unrelated GPU process is absent.

The full source map and actual runner helper hashes are checked before and after
execution. Runtime probes observe Chromium, Playwright, Node, OS/kernel, driver,
renderer and a WebGL pixel readback; the profile supplies expectations only.
An outer timeout bounds execution and the private namespace owns child cleanup.

Receipt v2 keeps wall timestamps for recorded-start freshness and uses measured
monotonic durations for elapsed-time checks. Playwright reports these clocks
separately. It does not infer a wall-clock end by adding monotonic duration to a
wall start. The controller must record elapsed time during the actual run;
historical missing measurements must never be invented.

The operator status authenticates an execution assertion, not hardware remote
attestation. The hosted verifier independently checks the exact report, request,
source, actor, run/attempt, nonce, expiry and raw performance observations. A
durable publication intent prevents blind retries after an uncertain GitHub
write: the publisher re-sends a status only after reading that it is absent.
Inspect retained responses before resolving an interrupted publication.

These are mandatory CI workflow dependencies and the release procedure. They
do not claim that GitHub server-side rules prohibit every direct branch push.
See [hosted protocol](HOSTED_GATE.md) for the request and evidence formats.
