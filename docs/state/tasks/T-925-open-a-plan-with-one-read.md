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
  and the answer's shape (`plan-envelope.ts`).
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

## Open

- Every other route's refusal for too many requests still has no seconds to wait in its body. The contract asks for
  them everywhere; they are needed when saving opens (T-926).
- The slugs of the rooms are the database's as the seed and the applied migrations have them. They are still to be
  compared with the live venue's rooms, read only, after the deploy.
- The end check: the deployed route read with three identities, read only.
