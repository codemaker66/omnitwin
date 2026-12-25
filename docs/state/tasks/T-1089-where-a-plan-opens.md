# T-1089: a plan saved in the new planner opens there from its one address

- Status: in review, in the pull request that adds this file. What its checks said is in that pull request's description.
- Impact: 3. Effort: half a day. Dependencies: T-926 (a plan saved as one document), on master. Studio's pages at `/studio/` (T-991) are not needed for it to land: while they are not there, nobody is led anywhere.
- Source: section 3.2 and rows 15 and 76 of [the contract](../../engineering/studio-bridge.md) between the Studio planner and the platform.

## Why

Every link to a plan names `/plan/<id>`: the ones in mails already sent, on the venue's desks and in people's bookmarks. Once the new planner has saved a plan, only the new planner can change it. Without this change such a link would open the older planner, let the person work, and refuse to save what they did.

## What has changed

- **The API says where a plan opens** (`lib/configuration-answer.ts`). The older load answers carry `openIn: "studio"` for a plan kept as a document. For every other plan they are what they were, key for key.
- **The older planner's page leads on** (`stores/editor-store.ts`, `loadConfiguration`). It asks `/studio/state.json` whether Studio is open (`lib/studio-open.ts`), only for such a plan, and waits three seconds at most. If it is, the page gives its place to the plan's page in Studio before it has drawn anything, so Back does not come round to it again.
- **It stays where only it can help.** Work that this planner kept on the device for that plan, under the person's own account or from before they signed in, can be read nowhere else, so the plan opens here with it. It also stays when work on another layout was lost on the way in, because this page is the one that says so.
- **A refused save says where to go.** When the API refuses a save because the plan was last saved in Studio, the slate said "The last save did not reach Venviewer. Try again.", which was not true, and trying again could only be refused again. The slate and the save notice now give the API's own sentence, say where the work is kept, and have one button, "Open it there".

There is no migration and no new route. No plan on the live site is kept as a document yet, so nobody sees any of this until saving in the new planner is opened.

## Decisions

- 25 December 2026. The answer carries a word for what to do and not the number a plan is stored under.
- 25 December 2026. Whether Studio is open is asked when it is needed and not built into the page: a page somebody opened yesterday has to be right about today.
- 25 December 2026. Only whether there is kept work is asked, never what it says or whether it can still be read. Studio asks the same way before it offers the link back, and the two have to agree or the link would go round in a circle.

## Open

- The page at `/blueprint/<id>` changes a plan's pieces too and does not lead on yet. Its save of such a plan is refused by the API. The file is being changed elsewhere, so this waits for that to land.
- A link that opens a plan inside an event or a venue's address comes through the same load and is led on with it. That way in has not been tried in a browser.
- Trying the whole way on the real pages, there and back, belongs to the release that opens `/studio/`.
