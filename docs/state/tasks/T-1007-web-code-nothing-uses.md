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
- the escape-route arithmetic for England and for the United States, which no screen read. The planner still says nothing
  about either, and the guard over its words stays;
- the layout advisor, the merge of two diverging rooms, and the loader that looked up a plan's short code;
- the planner's layout summary panel with its arithmetic and its 389 lines of style. It was drawn only for a laptop that had
  not been told to be compact, and the planner tells every laptop to be;
- the button and panel for hiding walls (the walls that hide by themselves stay), an unused hook in the captured room's
  scene, and the dark colours of a proposal's layout drawing.

Kept, because it tests something alive: seven cases on the store of camera views, which stood in the bookmark buttons'
test, now in `packages/web/src/stores/__tests__/bookmark-store-navigation.test.ts`.

New, because the change passed through these lines and no case held them:

- `packages/web/src/__tests__/App.command-deck.test.tsx`: where the planner's command deck is drawn and where it is not;
- one case in `ProposalLayoutVisual.test.tsx`: a proposal's drawing uses the client document's colours.

## Checked

- 22 December, by reading: every file, export, style class, test id and custom property taken out was searched for in all the
  repository's text, and the web app's imports were followed from its one page, before and after. 1,358 source files were
  reached before and 1,356 after: the two are the layout summary and its arithmetic. No other file stopped being reached.
- Not yet run when this was written: the web app's tests, types and lint, and a build of the site before and after. Whether
  the built site is the same is for that build to show. The pull request says what has run since.

## Not in this change

- The class names `cockpit-topbar` and `planner-spatial-hud` are still asked for by a few living parts, which look for
  them to keep out of their way. They find nothing, as they found nothing before. Those lines go when those parts are next
  worked on.
- Old plans, audits and session notes still name what is gone. They are history and stay as written.
- `packages/web/public/th-building.png`, the picture on the button for hiding walls, now has only the cache rules and
  their test naming it. An address on the public site is left alone here.
- A few lines of the planner's App that draw only for a laptop that is not compact: the section slider's dock and the badge
  for stand-in furniture.
