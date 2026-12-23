# T-1007: the web app no longer carries code that nothing uses

- Status: In review
- In the pull request that adds this file. Web app and its notes only. No database change.
- Impact: 2. Effort: one day. Dependencies: none. Part of T-924 (goal 23).
- Source: the December 2026 review of the whole repository, which found parts of the web app that no page, script or test
  of a living part uses. Each was looked up again on the code of 22 December before it was taken out.

## What has changed

Nothing a visitor or a member of staff can reach is meant to look or work differently. Each part left in a commit of its
own, with the tests that tested only it:

- the first catalogue drawer, the camera bookmark buttons, the planner's old top bar with its model, the builder of the
  phase cards, the old account menu and the old status pill;
- the timber frame with its geometry and its wood grain, which no room ever drew;
- the escape-route arithmetic for England and for the United States, which no screen has read since October. The
  planner still says nothing about either, and the guard over its words stays;
- the layout advisor, the merge of two diverging rooms, and the loader that looked up a plan's short code;
- the planner's layout summary panel with its arithmetic and its 389 lines of style. It was drawn only for a laptop that had
  not been told to be compact, and since 6 September the planner has told every laptop to be;
- the button and panel for hiding walls (the walls that hide by themselves stay), an unused hook in the captured room's
  scene, and the dark colours of a proposal's layout drawing.

Kept, because it tests something alive: seven cases on the store of camera views, which stood in the bookmark buttons'
test, now in `packages/web/src/stores/__tests__/bookmark-store-navigation.test.ts`.

New, because the change passed through these lines and older cases held only part of them (browser cases see the deck on a
desk; the proposal page's test names the table's outline):

- `packages/web/src/__tests__/App.command-deck.test.tsx`: where the planner's command deck is drawn and where it is not;
- one case in `ProposalLayoutVisual.test.tsx`: a proposal's drawing uses the client document's colours.

## Checked

- 22 December, by reading: every file, export, style class, test id and custom property taken out was searched for in all the
  repository's text, and the web app's imports were followed from its one page, before and after. 1,358 source files were
  reached before and 1,356 after: the two are the layout summary and its arithmetic. No other file stopped being reached.
- 23 December, on hosted runners: types and lint of every package, the whole web suite and 28 browser suites of the
  planner, the proposals, the tour and the desks pass. The new cases ran eight times under load without a failure. Of twelve
  planted faults ten were caught; the other two are in behaviour this change leaves as it was, which had no test before it either.
- The site was built before and after and compared file by file. No file came or went: 2,554 are the same, 132 differ only in
  the names of the files they load, and 12 changed. Four of those are smaller: the planner's script and its styles, which lose
  the layout summary, the arithmetic behind it, and the proposal drawing's dark colours. The other eight are the same size and
  differ only in the short names the build tool gives, compared word by word.
- On the code as it was, on a narrow and a wide screen, with a mouse and with touch: the layout summary was never drawn.

## Not in this change

- The class names `cockpit-topbar` and `planner-spatial-hud` are still asked for by a few living parts, which look for
  them to keep out of their way. They find nothing, as they found nothing before. Those lines go when those parts are next
  worked on.
- Old plans, audits and session notes still name what is gone. They are history and stay as written.
- `packages/web/public/th-building.png`, the picture on the button for hiding walls, now has only the cache rules and
  their test naming it. An address on the public site is left alone here.
- One more line of the planner's App draws only for a laptop that is not compact, and no laptop is: the section slider's
  dock. The badge for stand-in furniture, still mounted on a phone and a tablet, has drawn nothing on any screen since
  October.
- The keys 1 to 9 for the camera's views went when the buttons left the planner in April. A new home for them, and one line
  of facts with the room's capacity, are asked for in the plan of the platform and are not made here.
- Left with no user in the app: `LayoutResolveResponseSchema` (its type is used), `comfortBandLabel`, the switches
  `toggleCeiling`, `toggleDome`, `toggleMenu`, `toggleLayers` and `setLayersOpen` with what they switch, the catalogue
  store's `openDrawer`, `closeDrawer` and `toggleDrawer`, and the `.planner-status-header` rules.
