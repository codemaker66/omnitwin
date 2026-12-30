# T-1173: each line of the access note on its own line, on the setup sheet's web page

- Status: In progress.
- Impact: 4. Effort: small. Dependencies: T-1166, whose `TypedLines` it uses. The setup sheet's web page and what a browser prints of it: no migration, no
  setting, no new route and no new words.
- Source: left open by T-1166; the owner asked for it on 30 December 2026.

## What was wrong, and what changes

Somebody can write a line for each guest in the planner's box for access needs. The setup sheet's page ran the lines together: "Mrs Baird, table 2: wheelchair, leave her
place by the aisle without a chair Mr Okafor, table 5: guide dog". It was so under *Access needs* in *Keep in view*, under *Accessibility* in *Brief & contacts*, and
on the copy that a browser prints. A word too long for its line was cut at the edge of the phone in *Brief & contacts* and at the edge of the paper, and the browser
made all the type on the sheet smaller to fit it.

- Every typed line stands on a line of its own in all three places, as the allergies do. What a long line runs on to is set in.
- Empty lines are left out, and so are spaces before and after a line. Nothing else is left out, sorted or joined.
- A note of one line stays the sentence it was.
- In *Keep in view* the note is as heavy as the needs that stand above it, as it was.
- A word that is too long for the screen or the paper goes on below.
- On paper the box is never divided between two pages, unless it is longer than a page.

[T-1166's record](T-1166-each-tables-allergy-on-its-own-line.md) says that a note about access needs is shown in one piece still: that was so until this change.

## Left as it is

- The planner's special instructions and the notes on getting in kept their lines already.
- A copy that a browser printed before this does not change. The copy for a coming event is printed again.

## Checks

- Seen first as it was: *Keep in view* at 320, 390, 768 and 1440 wide, *Brief & contacts*, and the copy on A4, with four notes: three guests, one line, a very long word,
  and Windows line ends with empty lines between. The same four looked at again with the change.
- `KeepInView.test.tsx` has a case more, `HallkeeperPage.chair-notes.test.tsx` two: the lines in all three places, two lines, an empty line, a note of one line, and a
  word wider than the paper. They are red with the note in one piece, as it was. The case for allergies has a note of two lines now too.
- In Chromium the phone's story in `hallkeeper.spec.ts` has three lines about access beside its allergies: each stands below the one before it and none is wider than its
  place, at 390 and 320 wide and in print. No browser case was added.
- 72 papers printed with the box a little lower on each: it was whole on every one. Without the rule for it, 4 of 72 had the guests on two pages and 7 more had the
  heading *Accessibility* alone at the foot of one.
- A note of forty-five lines, longer than a page, prints in full: its box goes on overleaf.
- Not tried: Safari, Firefox, a real printer, and a real screen reader.
