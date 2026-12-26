# T-1089: a plan saved in the new planner opens there from its one address

- Status: in review, in the pull request that adds this file. What its checks said is in that pull request's description.
- Impact: 3. Effort: half a day. Dependencies: T-926 (a plan saved as one document), on master. Studio's pages at `/studio/` (T-991) are not needed for it to land: while they are not there, nobody is led anywhere.
- Source: section 3.2 and rows 15 and 76 of [the contract](../../engineering/studio-bridge.md) between the Studio planner and the platform.

## Why

Every link to a plan names `/plan/<id>`: the ones in mails already sent, on the venue's desks and in people's bookmarks. Once the new planner has saved a plan, only the new planner can change it. Without this change such a link would open the older planner, let the person work, and refuse to save what they did.

## What has changed

- **The API says where a plan opens** (`lib/configuration-answer.ts`). The older load answers carry `openIn: "studio"` for a plan kept as a document. For every other plan they are what they were, key for key.
- **The older planner's page leads on** (`stores/editor-store.ts`, `loadConfiguration`). It asks `/studio/state.json` whether Studio is open (`lib/studio-open.ts`), only for such a plan, and waits three seconds at most. If it is, the page gives its place to the plan's page in Studio before it has drawn the room, so Back does not come round to it again. A person who has gone to another page meanwhile is not taken away from it. When the browser asks before it leaves, as it does over words not sent, and the person stays, the plan opens here after ten seconds.
- **It stays where only it can help.** Work that this planner kept on the device for that plan can be read nowhere else, so the plan opens here with it: work under the person's own account, or, while the plan is a visitor's, from before anybody signed in. It also stays when it has something to say of another layout, whose work was lost on the way in or waits on this device, because this page is the one that says so.
- **Kept work is not offered where it cannot go.** It can be older than the version Studio saved. The planner then asks which of the two goes on, and used to say that "Keep mine" replaces the newer one, which the API would refuse. For such a plan it says that the plan can only be changed in the new planner now, where the person's changes are, and has "Open it there" and "Show the newer version".
- **A refused save says where to go.** When the API refuses a save because the plan was last saved in Studio, the slate said "The last save did not reach Venviewer. Try again.", which was not true, and trying again could only be refused again. The slate and the save notice now give the API's own sentence, say where the work is kept, and have one button, "Open it there".

There is no migration and no new route. No plan on the live site is kept as a document yet, so nobody sees any of this until saving in the new planner is opened.

## Decisions

- 25 December 2026. The answer carries a word for what to do and not the number a plan is stored under.
- 25 December 2026. Whether Studio is open is asked when it is needed and not built into the page: a page somebody opened yesterday has to be right about today.
- 25 December 2026. Only whether there is kept work is asked, never what it says or whether it can still be read. Studio asks the same way before it offers the link back, and the two have to agree or the link would go round in a circle.

- 25 December 2026. Nobody's work, left on the device from before a plan was claimed, does not hold a plan that is somebody's: this planner opens such a plan without it.

## Open

- A visitor's plan may not be moved to the new planner before the new planner can make it theirs. This page does that when they open it signed in, and one that opens in Studio never gets here; unclaimed, it is deleted at night. It is written into the contract (8.5, step 4).
- Before a plan that is somebody's can be moved there, Studio's side has to ask after nobody's work as this page now does, or its link to that work would lead round in a circle.
- Kept work on such a plan cannot be given up from any screen, so on that device each link to the plan stops here first, with the way on beside it.
- The page at `/blueprint/<id>` changes a plan's pieces too and does not lead on yet. Its save of such a plan is refused by the API. The file is being changed elsewhere, so this waits for that to land.
- A link that opens a plan inside an event or a venue's address comes through the same load and is led on with it. That way in has not been tried in a browser.
- Trying the whole way on the real pages, there and back, belongs to the release that opens `/studio/`.
