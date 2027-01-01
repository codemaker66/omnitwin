# Visitor plan hand-off

Fix-first item 11 of the 16 October 2026 upgrade brief: an organiser with no
account must be able to send their plan to someone (a partner, a boss) without
being told to "sign in as venue staff", and without handing that person the
power to edit it.

## The boundary that shapes everything

An anonymous plan's configuration id is its edit capability.
`POST /public/configurations/:configId/objects/batch` needs only the id, and
`/plan/:shortCode` resolves to the same plan. So nothing given to a third party
may carry the id, the short code or the planner URL.

An unclaimed public preview is hard-deleted once it has gone more than 72 hours
without a save (`services/plan-keep.ts` holds the rule, `services/cleanup.ts`
carries it out, daily via `cleanup.yml`), unless it is
in somebody's work or a view-only link to it is still working (below). In
somebody's work means any row that points at it other than its own pieces: an
enquiry, an event link, a proposal, a review, an approved sheet and the rest of
`PLAN_KEPT_BY`. `preview-sweep-kept-postgres.test.ts` reads every foreign key
into `configurations` from the migrated catalogue and fails when a new one has
not been given a meaning, so a new table that points at a plan cannot be
swept away unnoticed. A version of a plan that came with an enquiry is a part of
that enquiry: once the enquiry is removed, the next clean-up takes the version
first (`services/enquiry-versions.ts`), so it keeps no plan from the sweep.

## The PDF (round 1)

- `GET /public/configurations/:configId/plan.pdf` (`routes/public-configs.ts`,
  `services/visitor-plan-pdf.ts`). The organiser's own browser asks with the id
  it already holds, under exactly the anonymous GET's rule: a live public
  preview whose room belongs to the configuration's venue. A claimed, deleted,
  cross-venue or unknown plan answers the same bare 404. Rate-limited to 30 an
  hour. `Cache-Control: no-store`.
- The PDF is one A4 page in the house register (forest ink, copper-ink labels,
  mono-printer safe): venue, room, "Drawn by a visitor; not reviewed by the
  venue.", when it last changed in the venue's clock, the vector plan from
  catalogue footprints with a scale bar (`renderHallkeeperFloorPlan`), and counts
  by the name the planner shows (below). Staging and floor panels are painted
  first, whatever their ids: every fill is solid, and one painted later would
  hide the table or lectern standing on it. Each dining table wears its number,
  painted last: a plan kept as one document counts them in its own order, as its
  screen does, and an older plan shows a number only where the table's label is
  "Table" and a number. Any other label may name a person, so it is never
  printed (`tableNumbersOf`). The PDF's own letters know only western
  Europe's, so a name with any other is set in the faces that the hallkeeper's sheet
  carries (Polish, Greek, Cyrillic and more). Emoji are left out, and where no face
  has a name's letters the page says so in its place. That order is the renderer's alone.
  `buildHallkeeperFloorPlan` keeps the pieces by id, because its order is part of
  the hallkeeper sheet's fingerprint. The PDF has no prices, no capacity verdict,
  no id, no short code and no URL. The footer gives the way forward: the venue's
  events team confirms prices, availability and what the room can hold.
- `hooks/use-visitor-plan-pdf.ts` first calls `lib/saved-as-drawn`, then fetches
  the PDF and keeps it on the device as a `File`. One flush is not enough: a save
  carries the pieces as they were when it left, so a chair moved on its way is
  still unsaved when it lands. `savedAsDrawn` saves again until the editor store
  says nothing is unsaved, nothing is on its way and no revision conflict stands
  (it reads the store, not the flush's answer, which is false for a flush that
  meets another caller's save). A conflict stands once a save of this tab's has
  met another tab's newer layout; while it does the server holds that layout and
  no save settles it, so it answers false at once, and the PDF says so in the
  planner's own words rather than "Check the connection". A PDF that arrives while
  such a clash stands is not offered either. A newer layout this tab has not met
  is not seen: guest plans have no live layer, so a tab learns of another's save
  only when a save of its own is refused, and the PDF's answer names no revision
  to compare. It waits for a piece in the hand to be put down, asks for at most
  five saves and 30 seconds (not shorter than the API's own deadline for one save,
  and a save it stops waiting for is not cut off), answers false whenever it
  cannot say yes, and starts no save once its caller's signal is aborted (the
  PDF's Cancel). The file is withdrawn ("The plan has changed since this PDF was
  made.") when the drawn geometry changes afterwards, or when, at any moment while
  it was being made, this tab sent a save of a plan that draws differently or
  learnt that one had been saved (put back since or not: the server may have drawn
  it in between). Where the browser can share files, `navigator.share` hands it to
  the phone's share sheet; everywhere else, Download.
- While the PDF is prepared its button says it is busy and takes no press
  (`aria-busy`, `aria-disabled`) and is not switched off, so the keyboard stays
  on it and Tab reaches Cancel. When the file is ready the keyboard, if it was
  left on the bare page, goes to the file's first offer.

## The view-only link (round 2, migration `configuration_view_tokens`)

- **Table.** `configuration_view_tokens (id, configuration_id → configurations
  ON DELETE CASCADE, token_prefix, token_hash UNIQUE, created_at, expires_at NOT
  NULL, revoked_at)`, with checks that the hash is 64 hex characters and that a
  link expires after it was made. Drizzle: `configurationViewTokens` in
  `db/schema.ts`. Provisional number 0091; the final number is assigned at merge.
- **Token.** `randomBytes(32).toString("base64url")`: 256 bits, 43 characters.
  It is returned once, in the answer that makes it, and stored only as its
  SHA-256; the first eight characters are kept to recognise a link. The shape is
  `PlanViewTokenSchema` in `@omnitwin/types` (`plan-view.ts`).
- **Organiser routes** (`routes/public-plan-views.ts`, the plan's own id):
  `POST /public/configurations/:configId/view-tokens` makes a link (10 an hour;
  only for a plan whose PDF could be drawn; at most 5 working links per plan,
  then 409 `VIEW_LINK_LIMIT`; a row lock on the plan keeps concurrent requests
  inside the limit); `GET …/view-tokens` lists working links without tokens.
  Each link, made or listed, carries its venue's `timezone` (optional in
  `PlanViewLinkSchema`, so a page or an API from before it works in either order);
  `POST …/view-tokens/:linkId/revoke` stops one (POST, as the other public
  configuration writes are; idempotent, keeps the first stop time; another
  plan's id answers 404).
- **Recipient routes** (the token only): `GET /public/plan-views/:token` returns
  `PlanViewSchema` (room, venue, the room's whole outline whatever its number of
  points, footprints and counts by planner name,
  the provenance line, last changed, when the link stops), never an id, short
  code or price; `GET /public/plan-views/:token/plan.pdf` is the same PDF. Both
  are `no-store`, `noindex` and `no-referrer`. Every token that does not work
  (malformed, unknown, stopped, expired, or its plan claimed, deleted or swept)
  gets the same 404. No write verb exists under `/plan-views`, and every plan
  route demands a UUID, so a token is never accepted where an id is.
- **Lifetime and retention.** A link works for 30 days (`PLAN_VIEW_LINK_DAYS`)
  unless stopped sooner. `cleanupPreviewConfigurations` now deletes in one
  statement that spares a plan with a working link (not revoked, not expired),
  so a plan gaining a link during the sweep is judged as its row is deleted;
  placed objects and links go with their plan by cascade. Because every link
  expires, no anonymous plan is kept indefinitely by a forgotten link. The link
  is live: it shows the plan as saved, including later changes. Claiming the
  plan into an account ends a link that these routes made, as their page says
  beside it.
- **A plan that belongs to somebody.** Its owner makes, lists and stops links
  signed in, and the maker of a plan that is nobody's by the plan's secret,
  through `routes/plan-link-routes.ts` and `services/plan-share-links.ts` (`GET`
  and `POST /plans/:id/links`, `POST /plans/:id/links/:linkId/stop`). A link made
  so goes on when the plan is saved to an account. What a link's maker was told is
  kept with the link (`outlives_claim`): one of the public routes made before the
  claim is not shown to the owner, does not count, and never works again. While
  the plan is nobody's, a list of its links says of each which it is
  (`outlivesClaim`), because links of both kinds can stand in it. The answer to the
  list also says whether the venue uses the room (`roomInUse`): a link to a room
  that is out of use opens nothing, and none can be made for it.
- **The same page on paper.** Whoever may make such a link may also take the
  plan away as the PDF that a link's reader is offered: `GET /plans/:id/paper`
  (`services/plan-paper.ts`), 30 an hour for whoever is signed in and else from one
  network address, with the same refusals. The answer says which version of the plan
  the file shows, and the venue's time zone, by which the file tells the time.
  Nothing is stored.
  `canShare` (`services/plan-access.ts`) is the one rule of who may: the maker of
  a plan that is nobody's, its owner, and the venue's staff, managers and
  administrators for a plan that is the venue's own. The venue may not give out a
  client's plan, and a platform administrator none. The load says the same in
  `access.can.share`. The page chooses a link's id and its token, so an ask whose
  answer was lost can be sent again and is still one link with one address, and
  nothing changes the address of a link that somebody may have been sent. The
  page and its PDF say how the plan stands (`planViewStandingLine`): a visitor's,
  the organiser's, the venue's own, approved and on which day, or put away; never
  that it was sent, answered or turned down. An approval is said as it was given:
  an administrator may change an approved plan, and the line then goes on naming
  the day of the approval. "Last changed" is when the plan was last saved, not when
  it was sent or renamed. A link and its plan are read at one moment, so nobody is
  shown a plan as a visitor's in the instant in which it is saved to an account.
- **When the person goes.** Deleting an account stops every link to its plans, a
  customer's too, because nobody would be left to stop them; leaving a venue's
  team stops those to the plans that become the venue's, and the ones that the
  person made for plans that were the venue's own already
  (`stopLinksLeftBehind`, `services/offboarding.ts`). For that, and for nothing
  else, a link to the venue's own plan keeps who made it (`made_by`); a visitor's
  or a client's never does. Making a link reads the account again, and holds it
  until the link is made, so none appears behind a person who is leaving.
- **Web.** `api/plan-view.ts`; `hooks/use-visitor-plan-links.ts` (saved first by
  `lib/saved-as-drawn`, as the PDF is; make, copy, list, stop; the list is read
  again after any failed make, so a link whose answer was lost is listed with its
  Stop, and "If one was made, it is listed below" is said, outside the alert, only
  once that read has answered; a link stopped in this view is never listed again,
  whatever a read in flight answers, and a stop that goes through clears what a
  failed make said and offers Make again; the last day is read in the venue's
  clock, as the recipient's page reads it);
  `components/editor/VisitorPlanLinkActions.tsx` (Stop asks first in the row, and
  answers Escape through `lib/planner-keys` while the keyboard is on the question;
  the line after a stop comes first in the block, so Tab from it stays inside the
  phone's sheet; Make and the Stop at work say they are busy and keep the
  keyboard, and every Stop takes no press while one link is stopped), shown as "Or
  send a link" beside the PDF in the Share lens and in the phone's "Send your
  plan" sheet (the top-bar button is now named "Send your plan"), and by itself on
  the screen after a guest's enquiry is sent (`GuestEnquiryModal.tsx`). The
  recipient's page is `pages/PlanViewPage.tsx` at `/plan-view/:token`: an ivory
  sheet with the provenance line first, the plan drawn to scale
  (`lib/plan-view-drawing.ts`, the same footprint geometry as the hallkeeper's
  saved plan), counts with a swatch and a name, Download as PDF, and the way on.
  The shared Activity marks every wait.
- **Deploy note.** When the public route allowlist in `vercel.json`
  (public-truth branch) lands, `/plan-view/:token` needs its rewrite there, or
  Vercel will serve the link a 404.

## Names a guest reads

The planner, the PDF and the view-only page name furniture the same way:
`assetDisplayName` (`@omnitwin/types`) gives an item's `plainName` where its
catalogue name is a maker's model reference, else its stored name. Today only
the Burgess Turini 18/3 has one ("Velvet Banquet Chair", the velvet sibling of
the Checked Banquet Chair); the planner's subtitle keeps "Burgess Turini 18/3"
so staff still find it, and the database, inventory and hallkeeper sheet keep
the stock name.

## Checks

```sh
TZ=UTC pnpm --filter @omnitwin/api exec vitest run src/__tests__/visitor-plan-pdf.test.ts --maxWorkers=1
# Route, migration and sweep guarantees on a private disposable PostgreSQL
# (port 55417, database venviewer_visitor_plan_test), one file per run:
VENVIEWER_VISITOR_PLAN_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55417/venviewer_visitor_plan_test \
  TZ=UTC pnpm --filter @omnitwin/api exec vitest run src/__tests__/visitor-plan-postgres.test.ts --maxWorkers=1
VENVIEWER_VISITOR_PLAN_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55417/venviewer_visitor_plan_test \
  TZ=UTC pnpm --filter @omnitwin/api exec vitest run src/__tests__/plan-view-links-postgres.test.ts --maxWorkers=1
TZ=UTC pnpm --filter @omnitwin/types exec vitest run src/__tests__/plan-view.test.ts src/__tests__/asset-catalogue.test.ts --maxWorkers=1
TZ=UTC pnpm --filter @omnitwin/web exec vitest run src/components/editor/__tests__/VisitorPlanPdfActions.test.tsx \
  src/components/editor/__tests__/VisitorPlanLinkActions.test.tsx src/pages/__tests__/PlanViewPage.test.tsx \
  src/lib/__tests__/plan-view-drawing.test.ts src/lib/__tests__/saved-as-drawn.test.ts \
  src/components/editor/__tests__/visitor-plan-pdf-as-drawn.test.tsx \
  src/components/editor/__tests__/GuestEnquiryModal.sending.test.tsx --maxWorkers=1
```
