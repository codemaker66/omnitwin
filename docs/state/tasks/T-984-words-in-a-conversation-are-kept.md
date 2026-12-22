# T-984: words written in a conversation or a request are kept until they are sent

- Status: part 1 built on its branch. The other parts follow in their own changes.
- Impact: 4. Effort: half a day for part 1. Dependencies: none.
- Source: a review of the slot's conversation and the client's event page.

## What part 1 does

Each conversation of a slot keeps its own unsent words.

- Every tab has a box of its own: its words, the key they are sent with, whether they are on their way, and what was said
  when they could not be sent. All of it is there when the person comes back to the tab.
- The box goes with the tab that is shown. When a conversation leaves the list the floor's tab is shown, with the floor's
  own words, and writing there keeps the person there if the other comes back.
- When a send lands, only what was sent leaves the box, in the tab it was sent from. Words typed after it stay, and so does
  a new message begun in its place.
- A send that failed is said beside its words. While another tab is shown, its own tab reads "Not sent", and a screen reader
  is told which conversation it was.
- The floor's first note, which opens the floor's thread on its way, no longer brings the person back from a tab they
  have moved to.

Files: `packages/web/src/components/conversations/SlotConversation.tsx` and its stylesheet.

## Checked

- `packages/web/src/components/conversations/__tests__/SlotConversation.test.tsx` holds fourteen cases for it.
- The hosted run's figures are added before the push.

## Open

- The words live as long as the open slot. Closing it or loading the page again lets them go: part 2.
- A message changed after a failed send still goes under the first one's key, so if the first had arrived the server answers
  with that one: part 2 says so and keeps the changed words.
- The client's event page and the request form: part 2.
