# T-925: a plan is opened with one read

- Status: in review.
- Impact: 4. Effort: 3 days. Dependencies: T-923 (the platform on the Studio planner), of which this is the first
  slice's platform side. The bridge inside Studio's pages is a later part of the same task.
- Source: slice S1 of [the contract](../../engineering/studio-bridge.md) between the Studio planner and the platform.

## What has changed

- `GET /plans/:ref` opens a plan by its id or its six-character code, with a sign-in or without one. It answers with
  the plan, its room, what this reader may do, its review and its document, read in one snapshot of the database. It
  writes nothing, and nothing in the web application calls it yet.
- `packages/types` has the typed plan document (`plan-document.ts`), the document a plan's stored rows give
  (`plan-rows.ts`), what a table is laid with (`plan-table-service.ts`), the rooms Studio furnishes (`plan-rooms.ts`)
  and the answer's shape (`plan-envelope.ts`). A client reads an answer in two steps (`readPlanLoadResponse`): the
  envelope, whole or refused, and then its document, so a document of a later shape leaves the rest readable.
- `packages/types/src/__tests__/plan-fixtures/` holds four plans with invented content, as files any test can read.
- The code resolver, `GET /layouts/resolve`, answers as before. Its allowance of thirty codes a minute is now one
  allowance for the two routes that take a code.
- A plan's id or code in the new address is taken out of request logs and error reports, as in the others.

## Who may open a plan, and what each is shown

The rule is today's, read from the plan's own row.

| Plan | Who may open it |
| --- | --- |
| A public preview | Whoever holds its id or code. |
| One an account owns | Its owner, the venue's floor, a platform administrator. |
| The venue's own: no owner, not a public preview | The venue's floor and a platform administrator. |

Somebody signed in who may not open a plan is told so (403 `PLAN_NOT_YOURS`). Nobody signed in is told that no plan
was found (404 `PLAN_NOT_FOUND`), in the same words as for a plan that is not there. A token that is sent and does
not stand is refused (401 `SIGN_IN_ENDED`) and never read as no token.

Whoever opens a public preview by its link is not shown the notes on its pieces, only that a piece has one, nor the
venue's note with a review. Guest counts, names of tables and how they are dressed are shown to all, as today.

A plan in a room since closed, or at a venue since taken out of use, opens as any other, with the room's name, size
and outline and the venue's name and slug as they are kept now, to every reader who may open it, a reader by link
included (the contract's 3.4). Today's venue and room reads hide both once they are out of use; nothing else of the
venue is given. A room is never shown as another venue's: a plan whose room is not one of its venue's does not open.

A claim secret opens only the public preview it was given for: another plan's secret, or one that is made up, is a
link. Somebody not signed in learns nothing from a plan they may not open: its answer, its headers and the work the
server does for it are those of a plan that is not there.

## How it is proven

`packages/api/src/__tests__/plan-load-postgres.test.ts`, on a migrated PostgreSQL, through the whole app:

- Fifteen kinds of reader against sixteen kinds of plan (every review state, a room Studio does not furnish, a plan
  an account that has gone left behind, deleted plans), each by id and by code. Each answer is held to its exact
  status, code and fields, to a list of fields that must be absent at any depth, and to what today's routes tell the
  same caller of the same plan: nobody who can open a plan today is refused it, nobody opens one they cannot, and
  every value given of a piece is one that today's answers give that caller.
- A token that has ended, a false one, a header of another kind, and the three refusals of a token that stands, at
  every plan and at none, by id and by code.
- The same statements, answer and headers for a plan a stranger may not open as for no plan at all.
- A save that commits between the load's statements is wholly in the answer or wholly out of it.
- One allowance of thirty codes a minute over this route and the resolver; a request by id has the general limit.
- A plan in a room since closed and at a venue since taken out of use, for a reader by link, by id and by code, its
  maker, somebody signed in and the owner. A plan whose room holds what no writer makes (an outline that is not a
  polygon, a measure that is not a number, a room of another venue) is a failure of the server, with the room named
  in the log and none of its points, for every reader who may open it, and nothing to anybody else.
- `documentFromRows` over generated rows (`packages/types`), with tables' numbers that repeat; tied pieces in the
  order of their tables' numbers, after the sort order; and an answer whose document is of a later shape, or holds a
  key a copy of it would leave out, read but for its document. A planted fault for each rule of access, of what is
  withheld and of these, each of which the cases catch.

## Decisions

- 19 December 2026. Having no owner never opens a plan. Only the public-preview flag does.
- 19 December 2026. A stored plan always opens. A detail the document cannot hold is kept on the server and reported by
  its field, never by its value. A note that cannot be held stays on its row, and its piece says that it holds one.
- 20 December 2026. Every plan is answered to look at, because no document can be saved yet. Where more than one thing
  is true the reason given is, in order: the review that holds the plan, a room Studio does not furnish, saving not open.
- 20 December 2026. The versions of a plan that were sent or approved are answered as null until a send freezes a
  document, and claiming and sending from Studio are answered as not offered until their own slice.
- 20 December 2026. A request that asks for a frozen version is refused until one can be opened. It is never answered
  with the plan as it stands.
- 20 December 2026. The review is a reason only for a reader it holds back, as today's lock does: never the venue's
  own admin or a platform administrator (the contract's 3.3). Their reason is the room, or that saving is not open.
- 20 December 2026. A room's outline that is not a polygon of three points or more fails the load. Every writer of an
  outline holds it to that shape, and drawing a room the venue did not record would be worse than saying so.
- 21 December 2026. That failure is the server's: a 500 with the API's two fields, and the room named in the error
  log and report. As first built it was a 400 with the schema's complaints in `details` and nothing written down,
  which told a person their request was wrong and nobody that a room needs putting right.
- 21 December 2026. A plan in a room since closed or at a venue since taken out of use opens with that room and
  venue as they are kept now, for a reader by link as well (the contract's 3.4). They are the venue's facts of its
  rooms and nobody's words, and today's public read opens such a plan too. A plan is made only in a room that is
  open, but a room can still be changed after its venue is taken out of use, and a reader then sees it as changed.
  For the release lead to confirm.
- 21 December 2026. Who may open a plan is decided by its venue, so its room must be one of that venue's. Every
  writer of a plan takes its venue from its room; the database does not hold the two together. A plan whose room is
  another venue's, or whose room's measure is not a number, is the server's failure as the outline is, and the room
  is never shown.
- 21 December 2026. Tied pieces go by the number of a "Table N" label, then by id (the contract's 1.8, revised).
  The older planner stores a piece placed in its 3D room at sort order 0, so most stored plans will tie, and Studio
  numbers dining tables by their order. By id, tied tables came in the order of their random ids, and Studio's first
  save would have renumbered them; by number, when all a plan's dining tables share one sort order and wear Table 1
  to 12, each number once, they keep every number. Otherwise (a number missing or worn twice, a dining table with no
  number, a lower number at a later sort order) Studio's first save renumbers them in this order. That most stored
  plans tie is inferred from the planner's source; no stored plan was read. Settled now because from slice S2 the
  order is in every stored digest. For the release lead to confirm.
- 21 December 2026. The answer is read in two steps, the envelope and then its document as it was sent (the
  contract's 1.10, item 7). With the document inside the envelope's schema, a brief or a later name made the whole
  answer unreadable to an earlier bridge, which then could not open the plan to look at.

## Open

- Every other route's refusal for too many requests still has no seconds to wait in its body. The contract asks for
  them everywhere; they are needed when saving opens (slice S2), and adding them now would change those routes.
- The slugs of the rooms are the database's as the seed and the applied migrations have them. They are still to be
  compared with the live venue's rooms, read only, after the deploy.
- The end check: the deployed route read with three identities, read only; and every room's stored outline read,
  read only, to see that none fails the load.
- For slice S2: a document a device sends must hold no `noteHeld` mark (the contract's 4.7). The document's schema
  accepts the mark both ways, so the save refuses or strips it itself.
