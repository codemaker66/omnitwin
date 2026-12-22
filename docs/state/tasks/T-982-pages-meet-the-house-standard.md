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
- **Seen on the finished pages, and put right with them.** The setup sheet's six steps keep their words inside their tiles on a
  phone ("Handback" ran 6 px past its own at 390 px and 11 at 360); the pricing desk's five counts stand in two rows on a phone (they
  printed over each other, and the page scrolled 4 px sideways); the inventory desk's cards have the picture over the name there
  ("Handheld Microphone" ran 24 px past its card), and its counts keep whole numbers ("180" broke into 18 and 0 at 360 px); the approval stamp on the printed setup sheet is in ink,
  in a frame (it was white on a dark ground that is not printed).

## Held by

- `packages/web/src/__tests__/house-tokens.test.ts`: every page's text at 12 px or more, in px, rem, the shorthand and
  inline; what draws inside a room, and what is only ever printed, is named as outside it. It does not see text with no size
  of its own, em, %, `clamp()`, a drawing's own units or an `.html` file.
- `packages/web/src/__tests__/page-text-contrast.test.ts`: the changed colours against their own grounds, read from the
  stylesheets (all but the pricing page's plan names), and the date field's ring.

## Checked

- 22 December, on GitHub's runners (run 51060166613), joined with the default branch at e82dcf47a and with two other finished changes:
  14 of the two guard files' 50 cases failed on the styles before, all 50 pass on this change; 10 planted faults, all caught; the web
  app's whole suite, typecheck and lint passed. What was seen on the finished pages was put right after that run.

## Looked at

- 22 December, a build of the site with this change and made-up data, 89 staff, client and public pages at 1440 x 900 and 390 x 844: none
  with text under 12 px, none failing the contrast rules of axe-core, every tab stop with a visible ring. One page was too wide for
  a phone (the pricing desk, above). A second walk at 360 x 800 and 390 x 844 looked for words past the edge of their own frame: the sheet's steps, the pricing desk's counts and the inventory desk's cards, all put right here, and no other.
- The setup sheet printed on A4: three pages, as before.
- The 22 stored comparison pictures of the dashboard, operations and public pages, renewed on GitHub's runner (run 51093477298) and each
  looked at before and after: three were over the 2% limit with the larger labels, five more changed with them within it, and the rest had drifted within it before.

## Open

- The planner, the room viewers and the landing page's small capitals keep the 11 px floor: they are other tasks' screens.
  The twin is held to no floor, with labels down to 9 px. `/demo` is exempt as before.
- The scale's label on a saved floor plan is drawn in the plan's own units and comes out near 7 px on a tablet.
- `/dev/hallkeeper-walkthrough`, an administrator's page, frames a document with 13 labels at 11 px.
- A walk of open panels, menus and error states has not been made, and the ring was looked for on the first forty tab stops of each
  page only.
