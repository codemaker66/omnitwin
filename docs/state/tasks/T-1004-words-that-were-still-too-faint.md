# T-1004: words and edges that were still too faint, and two buttons with no focus ring

- Status: In review. Styles only: no page's words or behaviour changed.
- Impact: 3. Effort: a few hours. Dependencies: none. Part of T-924 (goal 23). It follows T-982, whose walk of 89 pages met none of
  these: each shows in a state the walk's data did not hold, or only to an administrator.
- Source: the December 2026 review's findings on contrast and focus that were still open after T-982, each read again in the styles
  and measured.

## What changed

- **The setup sheet's critical lines**, what a guest needs before arriving and allergies, take the palette's red for words: 5.9:1 on
  their pale red ground, where the brighter red read 2.9:1. The bar beside them keeps the bright red.
- **The event-day board**: an issue's urgency and state, once it is resolved, 5.2:1 (4.46:1 before).
- **The Capture Factory**: the figure labels, the list labels and the small headings, 4.8:1 or more (3.4 to 4.2:1).
- **The Event Architect**: a layout's button under the pointer has dark words on its light ground (ivory on mint, 1.1:1).
- **"Opening your workspace…"**: 6.4:1 (2.6:1).
- **The showcase deck**, an administrator's page: two captions, 5.1:1 or more (3.9:1).
- **A pricing field** is outlined with the desk's own colour for a control's edge, so an empty one can be found (3:1 or more; 1.9:1).
- **The visual lab**, an administrator's page: a rail button and a phase card show the app's one focus ring; they had switched it off.

## Held by

- `packages/web/src/__tests__/page-text-contrast.test.ts`: a case for each, read from the rule as it stands, through the token it names,
  against the ground it sits on.

## Open

- What has no contrast case and is met by no walk may still hold others. A walk of open panels, menus and error states has not been made.
