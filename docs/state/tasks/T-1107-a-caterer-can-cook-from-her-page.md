# T-1107: a caterer's page says how many, when they eat and when to come

- Status: In progress
- No database change.
- Impact: 4. Effort: one day. Dependencies: none.
- Source: a walk through one event from the enquiry to the morning after, as the venue's staff and as each person outside it.

## What went wrong

The caterer's page gave the day, the rooms and the address. Of the meal it said "Catering should review the hallkeeper
sheet", which a caterer cannot open. The number of guests, the time of dinner and their own arrival stood on the event, on
the timetable and on the Day Board, and on no page that the caterer has. On a day without dietary notes the plan had no part
for a caterer at all, so there was nothing to send one.

## What changes

- **Three lines at the head of their page**: how many guests (guaranteed, expected, or that no number is recorded yet), when
  guests arrive and each meal by the name the venue gave it, and, where the approved plan has dietary notes or the event's
  details have some when the page is made, that there are such needs and to ask for the numbers. Not a word and not a count of
  those needs is on the page. Counts that were put back to nought are no needs.
- **When to come.** The sheet that makes a pass offers the event's arrivals from the Day Board, for every supplier. It
  chooses one by itself only where a single one stands under the supplier's name, or where the pass being replaced was made
  with it. The time, the door, the room and when to be gone go on the pass. The contact and the note never do.
- **When the event moves on, both sides are told.** A pass never changes: it is what the supplier has read. The office's list
  says which line, what the pass says and what stands now, and offers a fresh pass. The supplier's page says the same beside
  the line, and whom to ask which to go by.
- **Every plan of a day with a meal has a catering part**, so there is always something to send. The template's parts, which
  every event starts with, are told to nobody as a meal until somebody has worked on the day.
- The office's list names the part that was ticked for them and when they arrive: "Guests, times and dietary needs · arrives 13:00, the side door".
- The sheet shows the lines before the press. The message to send says when to arrive, from the pass as it was made. The
  sentence over that message names only what is in it; with no arrival time in it, it says so, and to tell them when to come.

## What it does on the first day

- A plan that is compiled again after this release gets its catering part, where it had none, and with it one more line among
  the staff's supplier notes. As after every compile, passes made from the plan before it read "The plan changed".
- A pass made before this release has none of these lines, and reads as it did. A fresh pass has them.
- A page left open on the version before this keeps opening: the new fields are sent only to a page that asks for them.
- A supplier's page no longer needs the venue's own record of the plan (its version, its fingerprint, what changed), which it
  never showed. The API still sends it, for pages opened before this release.

## Left as it is

- A supplier's page is still sent by hand. Nobody is written to when the event moves on.
- Needs written in after the page was made are not told on either side: the page and the office's list keep to what the page
  said of them, and the office tells the caterer. A need taken out of the details after the plan was approved is still told of.
- Dietary needs by number: only once the venue's privacy page says that a caterer is told them.
- A part of the day is known for a meal by its name. One named after something else ("Awards") is listed with its time, and
  the page says that it is not recorded which part is a meal.

## Checks

- `supplier-pass-lines.test.ts`, `supplier-passes.test.ts`, `ops-compiler.test.ts`: the words, the marks, what counts as a
  meal, and the catering part.
- `supplier-pass-scope-postgres.test.ts`, on PostgreSQL: what is written; needs written after the plan was approved; that no contact, note, dietary word or other
  supplier is on the page or in the sheet's answer; that another event's or venue's arrival is refused in the same words as
  one that never was; that a page that does not ask is answered as before; and what both sides are told once the record moves.
- `IssuePassSheet.test.tsx`, `SupplierPassesSection.test.tsx`, `SupplierPortalPage.test.tsx`, `supplier-pass-words.test.ts`,
  `api/__tests__/supplier-coordination.test.ts`.
