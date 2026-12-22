# T-753 · The Day Board, the sentence first

- [T-753](../tasks.md) is in progress. Pull request #501.
- Blake chose this direction on 22 November 2026. The design is in
  [the design note](../../superpowers/specs/2026-11-22-day-board-sentence-first-design.md).

## 22 December 2026

The branch is brought up to date with the default branch and carries the
colour cues of [T-688](T-688-day-board-signals.md). The release review of the
last version asked for these, and they are in:

- A room's card says its next instruction, a change to read and a risk in words
  and an icon, on what it is doing now and on what comes then. The closed
  "All of today" says how many functions under it are at risk, have changed or
  ask for something.
- On the wall a long reason is cut to one line before anything else gives way,
  so what comes then is always whole. A browser case fills the wall with four
  rooms at risk, at 1920 by 1080 and 1280 by 720, and fails if a line is cut.
- A link or a press that opens a room clears a filter that hides it.
- The keyboard stays in its room when the function it was on goes under
  "All of today". This was wrong in Chrome only, which reports that focus has
  left while it is still removing the element. The browser case holds it.
- The coloured edge stands clear of the words on every size of card.
- The legend shows only the marks that the board draws.

Decided by the design, and different from the board that is live: the panel
lists urgent requests first and then the longest wait (Blake chose the order
on 11 December 2026), and a request puts no colour on a room's card.

To do: the release review, the merge, the live check and Blake's signed-in look.
