# T-984: words written in a conversation or a request are kept until they are sent

- Status: In review (part 1). The other parts follow in their own changes.
- Impact: 4. Effort: half a day for part 1. Dependencies: none.
- Source: a review of the slot's conversation and the client's event page.

## What part 1 does

Each conversation of a slot keeps its own unsent words.

- Every tab has a box of its own: its words, the key they are sent with, whether they are on their way, and what became of
  the last send. All of it is there when the person comes back to the tab.
- The box goes with the tab that is shown. When a conversation leaves the list the floor's tab is shown, with the floor's
  own words, and writing there keeps the person there if the other comes back.
- When a send lands, only what was sent leaves the box, in the tab it was sent from. Words typed after it stay, and so does
  a new message begun in its place.
- A send that failed is said beside its words. "Not sent" is said only of what the server refused, or of what never went to
  it. A dropped connection, an answer that cannot be read and a fault of the server's are "Not confirmed", with what to
  do: sent again unchanged, the message goes once. A refusal that follows such a try is "Not confirmed" too. While another tab is shown, the message's own tab carries those words,
  and a screen reader is told which conversation it was. An emptied box carries no mark.
- A key belongs to the words it was first sent with. A message changed after a lost answer is another message, so the server
  has both.
- The floor's first note, which opens the floor's thread on its way, no longer brings the person back from a tab they
  have moved to.

Files: `packages/web/src/components/conversations/SlotConversation.tsx` and its stylesheet.

## Checked

- `packages/web/src/components/conversations/__tests__/SlotConversation.test.tsx` holds seventeen cases for it, and
  `SlotConversation.lost-answer.test.tsx` beside it eight, through the app's real client over a network that loses the answer.
- 22 December, on GitHub's runners (run 51060166613), joined with the default branch at e82dcf47a and with two other finished
  changes: 23 of the two files' 32 cases failed on the code before, all 32 passed on this change, and eight times over beside
  three busy processes; 26 planted faults, all caught; the web app's whole suite, typecheck and lint passed. The last three
  lines of style (the tab wraps inside itself on a narrow phone) came after that run.
- Drawn with the real styles at 320, 360, 390 and 1440 pixels: the longest tab, "Not confirmed" beside "Client can read this",
  stays inside the page.

## Open

- The words live as long as the open slot. Closing it or loading the page again lets them go: part 2.
- A message typed over another while that one is on its way, which then fails: the sentence beside the box should name the
  message it means: part 2.
- The client's event page and the request form: part 2.
