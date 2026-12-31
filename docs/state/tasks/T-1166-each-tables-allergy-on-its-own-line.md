# T-1166: each table's allergy on its own line, on the setup sheet's web page

- Status: In progress.
- Impact: 5. Effort: small. Dependencies: none. The setup sheet's web page and what a browser prints of it: no migration, no setting, no new
  route and no new words.
- Source: a reading of printed setup sheets, 28 December 2026; the owner asked for this part on 30 December 2026. The sheet's PDF had its own
  part (T-1151).

## What was wrong, and what changes

Somebody can type one table on each line of the planner's box for allergies. The setup sheet's page ran the lines together: "Table 3: nut allergy, carries an
EpiPen Table 5: sesame, tahini in dressings too Table 5, seat 4: no shellfish". No word was missing, but where one table's allergy ends had to
be guessed. It was so in *Keep in view* at the top of the page, under *Dietary* in *Brief & contacts*, and on the copy that a browser prints. On
that copy a word longer than the paper is wide was cut at its edge, and the browser made all the type on the sheet smaller to fit it.

- Every typed line stands on a line of its own in all three places. What a long line runs on to is set in, so that it never looks like the next one.
- Empty lines are left out, and so are spaces before and after a line. Nothing else is left out, sorted or joined.
- A note of one line stays the sentence it was.
- A word that is too long for the screen or the paper goes on below.
- On paper the box is never divided between two pages, unless it is longer than a page: a line overleaf would no longer say that it is an allergy.
- In the page itself the lines are a list, one item each.

`TypedLines` (`packages/web/src/components/hallkeeper/TypedLines.tsx`) holds it. It takes the typed lines apart as the sheet's PDF does. The PDF then divides a line at its
full stops too; the page does not. [T-1151's record](T-1151-each-tables-allergy-under-its-own-heading.md) says that the page and the browser's print show the note
in one piece: that was so until this change.

## Left as it is

- Two tables that somebody typed on one line stand on one line.
- The PDF gives each table a heading. The page does not: it shows the lines as they were typed.
- A note about access needs is shown in one piece still, on the page and on what the browser prints. It is a change of its own.
- A copy that a browser printed before this does not change. The copy for a coming event is printed again.

## Checks

- Seen first as it was: *Keep in view* at 320, 390, 768 and 1440 wide, and the copy on A4, with four notes: three tables, one line, a very long word, and
  Windows line ends with empty lines between. The same four looked at again with the change, *Brief & contacts* too.
- `KeepInView.test.tsx` and `HallkeeperPage.chair-notes.test.tsx` each have a case more: the lines in all three places, an empty line, the same allergy at
  two tables, and a note of one line. Both are red with the note in one piece, as it was.
  One more holds a one-line note with a word wider than the paper.
- In Chromium the phone's story in `hallkeeper.spec.ts` has the three lines too, one of them longer than the paper is wide: each stands below the one before
  it and none is wider than its place, at 390 and 320 wide and in print. No browser case was added.
- 72 papers printed with the box a little lower on each: it was whole on every one. Without the rule for it, 5 of 72 had the tables on two pages and 5 more had the
  heading *Dietary* alone at the foot of one. A list of sixty tables, longer than a page, prints in full.
- Not tried: Safari, a real printer, and a real screen reader.
