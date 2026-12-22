# T-982: staff, client and public pages meet the house standard for text, contrast and focus

- Status: In review. Styles only: no page's words or behaviour changed.
- Impact: 3. Effort: a day. Dependencies: none. Part of T-924 (goal 23), whose third done-when line this is.
- Source: a walk of 89 staff, client and public pages at four sizes on 9 December, then every stylesheet of those pages read
  for what a walk of landing states cannot reach (closed panels, rows its made-up data did not hold).

## What changed

- **Text under 12 px, on the pages listed, is 12 px.** 88 sizes between 9 and 11.8 px: the date tiles of the enquiry,
  pipeline, proposal and review lists, the rota's and the price list's, the event-day page, the Event Architect, the room
  plans, the admin, inventory, onboarding and capture pages, the client's event and notes pages, the legal pages, the top
  bar of the setup sheet's loading and error screens, and the time beside a task in the sheet's Reset view, which drew at 10.
- **The date tiles are a little wider for it** (62 px at a desk, 60 on a phone; the letters of the month closer), so "Sept ’28",
  the widest month, stays inside its frame. "No figure" in Competitor watch, which ran past its tile before, takes two lines.
- **Words stand out from what is behind them (4.5:1; 3:1 for large ones).** The room plans' four grey labels, the client's
  event label and phase numbers, the pricing page's plan names, and the lit word and drop capital of the about page
  (`/fresh`), which take a deeper ochre on light paper only. On the printed setup sheet the zone names and ticked rows are darker;
  its sizes, and so its length, are as they were.
- **A date or time field shows the app's focus ring on its calendar button too.** Tabbing onto that button left the
  field with no ring on every page but the public enquiry form and the guest list. The rule is the shared one now.

## Held by

- `packages/web/src/__tests__/house-tokens.test.ts`: every page's text at 12 px or more, in px, rem, the shorthand and
  inline; what draws inside a room, and what is only ever printed, is named as outside it. It does not see text with no size
  of its own, em, %, `clamp()`, a drawing's own units or an `.html` file.
- `packages/web/src/__tests__/page-text-contrast.test.ts`: the changed colours against their own grounds, read from the
  stylesheets (all but the pricing page's plan names), and the date field's ring.

## Open

- The planner, the room viewers and the landing page's small capitals keep the 11 px floor: they are other tasks' screens.
  The twin is held to no floor, with labels down to 9 px. `/demo` is exempt as before.
- The scale's label on a saved floor plan is drawn in the plan's own units and comes out near 7 px on a tablet.
- `/dev/hallkeeper-walkthrough`, an administrator's page, frames a document with 13 labels at 11 px.
- A walk of open panels, menus and error states, and of every control's ring by keyboard, has not been made.
