# T-1099: the crew's papers keep the planner's words, and two small mends in the Diary

- Status: In progress.
- Impact: 3. Effort: small. Dependencies: none. No migration, no setting and no new route.
- Source: faults already on the project's own list, each read again on the current code before it was taken up. Built in three cloud
  sessions as [T-1041](T-1041-small-fixes-from-cloud-sessions.md) describes, read whole here; the two server parts by a second reader as well.

## What changed

**The operations handoff of an event**
- It says what the planner and the client wrote, as they wrote it. A rule that stops the venue from making claims in public also ran
  over the crew's own working paper: "Johnnie Walker Black Label" on a bar's note read "Johnnie Walker review-gated tier", and "not
  fire approved" was turned round.
- What a supplier can be sent keeps the public wording in every pack: their lines, the tasks copied from them, the source label, the
  sentence about what changed, and the pack's summary, from which the page drafts a message to a supplier.
- A pack without an event keeps the public wording throughout. The layout's own owner can open that one, and may be a client.

**The Diary**
- A date can be typed straight through. The year took six digits, so the hour ran into it: "25 12 2026 19 00" became the year 202619
  and the field stayed empty. It takes four now, in all six date fields of the drawer.
- On the form that holds a date for an enquiry, a date left empty is called missing, as on the other two forms. It was called invalid.
- "Make it provisional" says on its three fields that they are required, for somebody who hears the page.
- When a release was saved and its answer was lost on the way, the second answer names the hold that is 1st option now, as the first
  would have. That is the client to ring. A hold that has been released, confirmed or put behind another since is not named.

## To know after the release

- Packs already made are not rewritten. When a layout whose words held one of nine such phrases is compiled again, a new pack is made, and each
  task whose words changed starts again as "to do". That is the compiler's rule for every changed line: the crew was told something
  else before. A supplier's open pass then says that the venue's plan changed.

## Checks

- Typed with real keys in Chrome 156, two fields side by side: without the limit "25/12/202619 00:--" and no value; with it
  "25/12/2026 19:00".

On hosted Linux machines, on the master of 25 December, 21:02 UTC, with T-1086 and T-1094, which have landed before it:

- Types of the API and the web app; lint of every changed file.
- Every web test that reaches a changed file: 254 files, 7,347 cases, and the 327 that read the source as text. All green.
- Every API test that reaches one: 90 files without the shared database (1,654 cases), then 137 with it (2,734 cases), each file with the
  database it asks for. All green, none skipped. One file played its 46 cases in the first pass and could not begin again in the second,
  on the database that it had filled.
- 17 planted mistakes, one at a time, each caught by the case that should notice it: five in the Diary's form, and twelve in the pack and in
  the release that is asked twice, among them a supplier's line left as written, another venue's hold named, and a hold that left on
  another day.
- In a browser, on a computer and a phone: the pack on the screen and on paper with "Black Label" and "not fire approved" in it; the form
  that holds a date, sent empty, then typed key by key. The three things it needs are named, each under its field, and the first has
  the keyboard. The day, the month, four digits of the year and the hour typed straight on give that date and that hour. With the limit
  taken away, as it was before, the same keys make the year 202712 and no date at all.

## Not done

- In the Diary's form a reminder stands under its field until the form is sent again, also once the field has been filled. It did so
  before this change.
- An access note with the words "legally compliant safe" stops the making of a pack, before this change and after it: the public
  wording of the first phrase makes the second. Nobody has reported one.
- Someone who runs the whole platform and releases a hold at a venue other than their own is not told who moved up when they ask twice.
