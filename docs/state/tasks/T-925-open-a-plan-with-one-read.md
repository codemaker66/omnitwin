# T-925: a plan is opened with one read

- Status: done. [#714](https://github.com/codemaker66/omnitwin/pull/714) merged on 22 December 2026 (master 32a81dbd1)
  and is live. Its refusals were read on the live API without a sign-in; no plan has been opened there yet, so the end
  check under Open still stands, as does what must hold before anything calls the route. What is marked for slice S2 is
  taken up in [T-926](T-926-saving-a-plan-document.md).
- Impact: 4. Effort: 3 days. Dependencies: T-923 (the platform on the Studio planner), of which this is the first
  slice's platform side. The bridge inside Studio's pages is a later part of the same task.
- Source: slice S1 of [the contract](../../engineering/studio-bridge.md) between the Studio planner and the platform.
  This change does not edit the contract. What it adds to the contract's words (the order of tied pieces, the report,
  the opaque group id, the query rule, the lock, the two-step read) goes into the contract's next draft, in its own
  change; until that lands, this record says what is built, and the section numbers below are that draft's.

## What has changed

- `GET /plans/:ref` opens a plan by its id or its six-character code, with a sign-in or without one. It answers with
  the plan, its room, what this reader may do, its review, its document and a report of what the document does not
  carry as stored, read in one snapshot of the database. It changes no plan (a person's first signed-in request can
  make or link their account, here as on every route), and nothing in the web application calls it yet. It takes no
  query but the two the contract names for a frozen version, and refuses those until one can be opened.
- `packages/types` has the typed plan document (`plan-document.ts`), the document a plan's stored rows give
  (`plan-rows.ts`), what a table is laid with (`plan-table-service.ts`), the rooms Studio furnishes (`plan-rooms.ts`)
  and the answer's shape (`plan-envelope.ts`). A client reads an answer in two steps (`readPlanLoadResponse`): the
  envelope, whole or refused, and then its document, so a document of a later shape leaves the rest readable.
- `packages/types/src/__tests__/plan-fixtures/` holds six row plans and two plans saved as a document, with invented
  content, as files any test can read.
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
venue's note with a review, nor, in this answer, that a note could not be read. Guest counts, names of tables and how
they are dressed are shown to all, as today.

A plan in a room since closed, or at a venue since taken out of use, opens as any other, with the room's name, size
and outline and the venue's name and slug as they are kept now, to every reader who may open it, a reader by link
included (the contract's 3.4). Today's venue and room reads hide both once they are out of use; nothing else of the
venue is given. A room is never shown as another venue's: a plan whose room is not one of its venue's does not open.

A claim secret opens only the public preview it was given for: another plan's secret, or one that is made up, is a
link. Somebody not signed in learns nothing from a plan they may not open: its answer, its headers and the work the
server does for it are those of a plan that is not there.

## What a stored plan gives

Every stored plan opens, whatever its rows hold. The answer's `decisions` names, piece by piece, every value of the
document's own fields that it does not carry as stored, by the piece's id, the field and why, and never by the value
(the four keys it ignores and other services' keys are neither carried nor named):

- `number-replaced`: a place, turn or size that is not a number, or is past its bound, stands as 0, or 1 for a scale.
- `group-opaque`: a group whose text the document cannot hold (a space, an @, empty, longer than 120) travels under
  one opaque id for the whole group in the plan, made from the plan's id and the text, so chairs stay with their
  table. The text itself stays on the server; the id is not secret (see the decision below).
- `kept-on-server`: any other detail the document cannot hold, under the document's name for it.
- `note-unreadable`: a note the document cannot hold; its piece is marked as holding one. Not told to a reader by
  link, to whom every note is withheld.

## How it is proven

`packages/api/src/__tests__/plan-load-postgres.test.ts`, on a migrated PostgreSQL, through the whole app:

- Fifteen kinds of reader against sixteen kinds of plan (every review state, a room Studio does not furnish, a plan
  an account that has gone left behind, deleted plans), each by id and by code. Each answer is held to its exact
  status, code and fields, its report included, to a list of fields that must be absent at any depth, and to what
  today's routes tell the same caller of the same plan: nobody who can open a plan today is refused it, nobody opens
  one they cannot, and every value given of a piece is one that today's answers give that caller. There is one
  exception, made on purpose: a token that is sent and does not stand is refused at every plan, a public preview too,
  which today's public read opens without looking at the token.
- A token that has ended, a false one, a header of another kind, and the three refusals of a token that stands, at
  every plan and at none, by id and by code.
- The same statements, answer and headers for a plan a stranger may not open as for no plan at all.
- A save that commits between the load's statements is wholly in the answer or wholly out of it.
- One allowance of thirty codes a minute over this route and the resolver; a request by id has the general limit.
- A plan in a room since closed and at a venue since taken out of use, for a reader by link, by id and by code, its
  maker, somebody signed in and the owner. A plan whose room holds what no writer makes (an outline that is not a
  polygon, a measure that is not a number, a room of another venue) is a failure of the server, with the room named
  in the log and none of its points, for every reader who may open it, and nothing to anybody else.
- The six row fixtures from real rows, for the owner and by link, each to its document and its report; groups of
  text kept under one opaque id for each group, the same on every read, by id and by code, for every reader, and
  another in another plan, with the text in no answer and no log line.
- A request with any other query, the Studio planner's own page query among them, is refused before the sign-in.

`packages/types`: `documentFromRows` over generated rows, each held to the report the contract gives it; the groups,
numbers and other values of the report; tied pieces in the order of their tables' numbers, after the sort order; no
table sets and an empty list of them kept apart in the schema, the digests and a reader by link's copy; a held note on
a stack member and on a stack base, marked on that piece alone for a reader by link; an answer whose document is of a
later shape, or holds a key a copy of it would leave out, read but for its document. A planted fault for each rule of
access, of what is withheld and of these, each of which the cases catch.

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
  is never shown. Today's reads open such a plan, because they read the plan and its room apart and check neither;
  this answer is one record a client reads whole, which cannot carry a measure that is no number, and must not show
  one venue's room under another venue's access. No writer makes either, and no stored room is known to hold one;
  the end check below counts them.
- 21 December 2026. Tied pieces go by the number of a "Table N" label, then by id (the contract's 1.8, as revised). The
  older planner stores a piece placed in its 3D room at sort order 0, and writes "Table N" on a dining table only
  while its table numbers are on, which they are not unless a device asks for its newer frame. So a table placed in
  its default frame is stored with no label, and tied tables with none go by id, as before. How many stored plans tie,
  or wear such labels, is not known: no stored plan was read. The order is in every digest from slice S2.
- 21 December 2026. The answer is read in two steps, the envelope and then its document as it was sent (the
  contract's 1.10, item 7). With the document inside the envelope's schema, a brief or a later name made the whole
  answer unreadable to an earlier bridge, which then could not open the plan to look at.
- 21 December 2026. A group whose text the document cannot hold is kept, under an opaque id, and never dropped. Any
  text is a group to the older planner, which moves a table and its chairs together by it, and the Studio planner
  seats a chair at the nearest dining table of its group; as first built such a group was left out and the caller
  told nothing, so chairs would come loose from their tables. The id is `g-` and the first 32 lower-case hex digits
  of the SHA-256 of three lines joined by one line feed each, none at the end: the rule's name
  (`venviewer.plan-group.v1`), the plan's id in lower case, and the text as `JSON.stringify` writes it, hashed as
  UTF-8. It is the same on every read and different in every other plan. It holds none of the text, which may be a
  person's words, but it is not secret: whoever holds the plan's id can hash candidate texts, so a short or common
  text, a name among them, can be found from it by trying texts (an independent review measured about 342,000 tries a
  second on one thread, so a billion names and forms in under an hour). It keeps the text out of the document and
  stops plans being matched by it, and nothing more. This route gives the id only to readers who can already read the
  text itself through today's routes. Test value: plan `c4e2a7d1-58f0-4b39-a6e3-91d7f02c5b18` with "top table" gives
  `g-1e8f2b477e35e52892a53267e1bf5c2f`.
- 21 December 2026. The answer names every value of the document's own fields that it does not carry as stored,
  piece by piece (`decisions`). As first built a turn or a scale that was no number became 0 or 1 in silence. A plan
  with a decision is answered as any other; the bridge decides what it may do with one.
- 21 December 2026. No lock on a piece is carried. The Studio planner reads one, and no writer of the platform stores
  one, so a stored `metadata.locked` is no lock a planner set, and stays with other services' keys on the server.
- 21 December 2026. No table sets and an empty list of them are two things, kept apart everywhere; the contract's 3.9
  is to write the room record as its 3.7 does, with no `groups` for the first.
- 21 December 2026. Any query this address does not name is refused, before the sign-in. A key the server does not
  name is never answered as if it were not there, and the Studio planner's own page query names a tab `view`, so
  passed on it would be taken for a frozen version on some pages and ignored on others.

## Open

- Older plans' table numbers. Whether an older plan keeps the number its organiser saw on each table, and how, waits
  for an agreed design. The order of tied pieces stays as it is until then.
- For slice S2: what the first save writes for a piece whose group travelled under an opaque id (the contract's 10).
  Proposed: the opaque id, so every row of the group carries one id and nothing groups them differently, and no copy
  of the text taken into the stored document. Condition: an opaque id made from a person's words is those words for
  erasure, which finds a person by their name as text and would not find it in a hex id. So nothing stores an opaque
  id (in the document, the history, a frozen version or a device copy) until it is made with a key only the server
  holds (an HMAC), or until the erasure can find and replace it.
- For slice S2: a document a device sends must hold no `noteHeld` mark (the contract's 4.7). The document's schema
  accepts the mark both ways, so the save refuses or strips it itself.
- Every other route's refusal for too many requests still has no seconds to wait in its body. The contract asks for
  them everywhere; they are needed when saving opens (slice S2), and adding them now would change those routes.
- The slugs of the rooms are the database's as the seed and the applied migrations have them. They are still to be
  compared with the live venue's rooms, read only, after the deploy.
- The end check, read only, after the deploy: the deployed route read with three identities; and each of these, which
  this route answers with a 500, counted:
  - rooms whose outline is not a list of three points or more:
    `SELECT id FROM spaces WHERE CASE WHEN jsonb_typeof(floor_plan_outline) = 'array' THEN jsonb_array_length(floor_plan_outline) < 3 ELSE true END;`
    and each point of the rest read by the outline's own schema;
  - rooms whose width, length or height is not a number:
    `SELECT id FROM spaces WHERE width_m::text IN ('NaN', 'Infinity', '-Infinity') OR length_m::text IN ('NaN', 'Infinity', '-Infinity') OR height_m::text IN ('NaN', 'Infinity', '-Infinity');`
  - plans whose room is another venue's:
    `SELECT count(*) AS plans, count(*) FILTER (WHERE c.deleted_at IS NULL) AS live FROM configurations c JOIN spaces s ON s.id = c.space_id WHERE s.venue_id <> c.venue_id;`
- 22 December 2026. Nothing people use may call this route until the design for older table numbers is agreed. The
  older planner works a table's number out from the floor, or stores it as the table's label, and Studio numbers
  tables by their order, so a plan can open with its tables numbered otherwise than the venue's papers have them.
- 22 December 2026. Among rows of the same sort order a numbered table comes first, by its number, and then the rest,
  by id. With tied rows, a chair equally near two tables of its group can be seated at either.
