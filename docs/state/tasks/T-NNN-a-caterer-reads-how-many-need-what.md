# T-NNN: a caterer's page says how many guests need what

- Status: In progress
- No database change.
- Impact: 4. Effort: one day. Dependencies: T-1107 (the caterer's page), and the venue's yes to its privacy page's words.
- Source: the owner's decision of 30 December 2026: numbers only, never who they are.

## What went wrong

A caterer read how many guests come and when they eat. Of the guests' needs their page said only that there are some, and
to ask for the numbers before ordering. The numbers stand on the approved plan, so somebody read them out over the
telephone, and nobody was told when they changed.

## What changes

- **The line "Dietary needs" gives the numbers**: "6 vegetarian · 2 vegan · 2 no nuts", under how many guests come and when
  they eat. They are the six counts of the approved plan that the pass is made from, and the line says which room's plan
  that is and when it was approved.
- **Nobody is named and nothing is quoted.** Not a guest's name, not a chair, not a word of a note. Where the plan has
  written notes besides, the line says that there are some, that they can be about allergies, and to ask the office. The
  API asks the database whether there are any, and never fetches one.
- **Nobody is to take the numbers for all there is.** The line always ends by asking the caterer to ask the office about
  allergies before they order. Where nothing is filled in, it says that, and that it does not mean there are none.
  Where the plan has special instructions, access notes or names on seats, the office's sheet says which of them to look at.
  Where a line's note was changed after the plan was approved, it says to read that too.
- **Needs that were written after the approval are told.** An approved plan's Event details can still be changed. The
  caterer then reads that the venue has written other needs and to ask the office for them, and the office reads it before
  it makes a pass and on its list. The numbers written there are given to nobody: no plan has them.
- **Only a caterer holds the numbers.** The trade on file says who is one. A florist, a band or a photographer on file who
  is given the kitchen's part reads how many guests come and when they eat, and nothing of the needs. Where the trade
  cannot be told, or somebody is not on file, the sheet asks whether they are the caterer, and no pass is made before
  somebody has said.
- **Each room's numbers are its own.** Where another room of the event has a plan, the caterer, the office's sheet and its
  list read which room the numbers are for and that the other has its own. Two rooms are never added up.
- **Needs are not people.** They are never added up, and beside more than one of them stands "One guest can be in more than
  one of these." A count of nought is left out, because it does not say that nobody needs it.
- **The office reads the line before it makes the pass**, as the pass will say it. Where a need is counted for more guests
  than the event has, the sheet says so, and so does the list when fewer guests come later. The pass gives the number as the
  plan has it.
- **Where the room has another approved plan with other needs, both sides read it.** An approved plan is never approved
  again: a venue whose needs change has another plan of the room approved, and the drinks can follow the dinner in the same
  room. The product cannot tell which of the two it is, so it does not guess. The caterer's page gives the needs of the plan
  it was made from, as approved. Every other plan of the room is held against them by what it holds today: its Event details
  where they have other needs than it was approved with, and what it was approved with otherwise. The same numbers and no new
  note, and nobody reads a word of it. Otherwise the page names it by the day it was approved, with the numbers it was
  approved with, and asks the caterer to ask the office. The office reads the same sentence on its list and before it makes
  a pass, and how to make one from the plan that is for them. That holds for a pass from a plan with nothing filled in too.
- **A fresh pass ends a call, and the next change calls again.** The office's list calls for a look at what changed after the
  pass was made: another plan approved, one put on the event, or one saved with other needs. What stood before is named
  beside the pass and calls nobody: the sheet said it before the press. Needs written into the pass's own plan call until a
  plan is approved with them and the caterer has a pass from it. Then nothing is left to look at, though no plan was put away.
  A plan that was put away counts no more, and one with nothing filled in, such as the ceremony's before the dinner, is no
  change.
- **When the plan forgets its notes, so does every pass made from it.** The same nightly run that removes the notes takes
  the sentence about them off the passes, replaced and withdrawn ones too.
- **A supplier's link ends thirty days after the event at the latest, by the date the event has on the day it is opened.**
  An event that is brought forward takes its passes with it.

## What it does on the first day

- A new pass for a caterer gives the numbers.
- A pass that is already out gives none by itself. It goes on saying that there are needs and to ask. The office's list says
  that a fresh pass can give a caterer the numbers, where a pass made now would.
- An office page left open from before this change makes passes as it did, without the numbers.

## Left as it is

- The six counts stay with the plan, its sheets and the pass for good, as they did on the plan and its sheets.
- Two notes are the same only where their words are. Where another plan's note is worded otherwise, the page says that it has
  other written notes, whatever the difference: nobody but the office can read whether it matters.
- The numbers are not in the message that staff send. They stand on the page alone.
- A pass is made from the plan of the event that was compiled last. To send another room's, its handoff pack is compiled
  first; the sheet says so where a caterer's earlier pass is for the other room. One holder has one live pass for an event.
- No page has a button that takes an approved plan off an event, so a plan that was replaced stays named beside the new one
  as long as it has other needs.
- Two plans of a room approved within one minute have the same day and time for the caterer. The office reads their names.
- "The plan changed" on the office's list and the caterer's page goes by the event's newest plan, whichever room it is for,
  as it did.

## Checks

- `supplier-dietary-line.test.ts`, `supplier-coordination.test.ts` (shared types): the words, the order, what is left out,
  which trades are a caterer's, and that only a page that asked is answered with more.
- `supplier-pass-lines.test.ts`, `supplier-pass-dietary.test.ts`: the marks, and which line a part and a holder are given.
- `supplier-passes.test.ts`: a pass ends with an event that is brought forward.
- `supplier-pass-other-plans-postgres.test.ts`, on PostgreSQL and by the product's own routes, with the caterer's page, the
  office's list and the sheet read after every press: a pass from a plan with nothing filled in; what the office is asked to
  do, followed until nothing is left to do, and one need more, with the note typed again in other words and with a number that
  comes back; two plans that were both changed; the dinner and the drinks of one room; notes of the same and of other words; a
  plan that comes onto the event later; and a walk through every state of two and three plans, each held against what is true,
  worked out in the test's own plain code.
- `supplier-pass-scope-postgres.test.ts`, on PostgreSQL: that the line is on a caterer's pass and on no other; that no word
  of the plan is in any answer, on any pass or in the audit log; which plan the numbers come from; several rooms, compiled in
  either order; a newer plan of the room, compiled or not, and one with nothing filled in; a plan that was put away; needs
  written after the approval; what both sides are told.
- `dietary-retention-postgres.test.ts`, `people-erasure-postgres.test.ts`, on PostgreSQL: what a pass loses with the plan's
  notes, and that an erasure leaves it as it was.
- `IssuePassSheet.test.tsx`, `SupplierPassesSection.test.tsx`, `SupplierPortalPage.test.tsx`, `supplier-pass-words.test.ts`,
  `api/__tests__/supplier-coordination.test.ts`: the sheet, the office's list and the caterer's page.
