# Trades Hall poster selection review

Four collections, `/poster-selections-wedding/`, `/poster-selections-corporate/` and, since 2 December 2026, the
second collections `/poster-selections-wedding-2/` and `/poster-selections-corporate-2/`, each let
people Blake sends the link to look through twenty A1 pavement-sign posters, like any number of them, star one
top favourite, comment on each and add an overall comment. Blake reads every response on the collection's private
`results.html`. It follows the [card review](./README-card-review.md) in every safeguard and shares its dedicated
database, restricted runtime role, owner capability and rate secret; nothing touches the venue database, Clerk or
the Railway API.

`api/poster-review.js` is a Node Vercel Function. Its responses live in their own `poster_review` schema in the
dedicated review database (`trades_hall_card_review`; preview and tests use `trades_hall_card_review_test_20261002`).
The schema is `poster-review-schema.sql`; `migrations/20261201-add-poster-review.sql` adds it and grants the runtime
role `card_review_runtime` exactly the card review's privileges on it: response SELECT/INSERT/UPDATE (no deletion)
and rate-limit SELECT/INSERT/UPDATE/DELETE. It was applied as the database owner to the test database and then to
production before the first deployment; `card_review` is untouched. `migrations/20261202-add-second-collections.sql`
widens the two collection constraints (`responses_deck_check`, `responses_check`) to the second collections, IDs
`m01`-`m20` and `h01`-`h20`; additive, applied the same way, test first.

## HTTP contract

Every request names its collection, `?deck=wedding`, `corporate`, `wedding-2` or `corporate-2`, and carries `Authorization: Bearer
<token>`: 32 random bytes as 43 base64url characters, made in the browser and kept only there (one token per
browser serves both collections). The server stores only its SHA-256 digest.

- `GET /api/poster-review?deck=…`: `{response: null | Response}` for the caller's token in that collection.
- `POST /api/poster-review?deck=…`: body `{reviewerName, favourites, top, comments, generalComment, revision}`.
  Returns `{response: Response}`.
- `GET /api/poster-review?deck=…&view=all`: owner token only. Returns `{responses: Response[], updatedAt}`. The
  owner token cannot submit responses.

Response fields: `id`, `deck`, `reviewerName`, `favourites` (liked IDs in the collection's order), `top` (null or
one of `favourites`), `comments` (keyed by poster ID), `generalComment`, `revision`, `createdAt`, `updatedAt` (ISO
strings on the wire). No session digests or secret values are returned.

IDs are fixed: `w01`–`w20` and `m01`–`m20` for the two wedding collections, `c01`–`c20` and `h01`–`h20` for the two
corporate ones, checked in code (`DECKS` in `poster-review-core.mjs`) and again by the database. Name is required
(100 characters); comments 2,000 characters
each; at least one liked poster or nonempty comment is needed. Initial POST uses revision 0; an edit supplies the
saved revision, and a stale save receives 409 `STALE_RESPONSE`. Origin checks, the 64 KiB body limit, hourly rate
limits (60 POSTs, 240 GETs per source address, kept only as a keyed digest) and no-store caching are as for cards.

Each person sees the twenty in their own order, shuffled from their browser token, so position on the list does not
decide the choice. The page shows each poster on its own. It shows no view of the poster in the sign: those views
stand on a street scene drawn from a licensed photograph of the Hall's front and stay private (Blake, 2 Dec 2026:
"Take them off (Recommended)"); the release guard refuses them.

## Owner access

The owner link is `https://venviewer.com/poster-selections-<deck>/results.html#<owner token>`, the card review's
owner token, kept with the other owner links outside Git in Blake's `deploy-secrets`. The fragment never enters an
HTTP request or referrer; the page moves it into the tab's session storage and removes it from the address bar.
Share only the ordinary selection URL.

## Verification

`node scripts/verify-poster-review.mjs` (part of the web test command) checks every published collection's twenty
IDs and images, that `designs.json` holds only client-facing fields, that no in-the-sign view is published, and that
no secret of the server appears in public text, known to the machine or not. `node --test server/poster-review.test.mjs` covers the HTTP handler.
`CARD_REVIEW_TEST_DATABASE_URL=… node --test server/poster-review-postgres.test.mjs` covers real Neon persistence,
the collections' separation, concurrent first saves and edits, rate counting and the database's own ID checks; it
refuses every database but the review test database and removes its own fixtures.

The same script checks the three review sheets (`/posters-weddings/`, `/posters-corporate-tours/` and `/posters/`)
through `scripts/poster-sheets-check.mjs`: every card's thumbnail, srcset candidates (each as wide as its descriptor),
full-size file (2376 × 3364) and any view outside the Hall exist; codes are unique on a page; every card with a view
outside the Hall is listed in its page's `outside-views.json`, which carries a non-empty `source` and `permission` (and
optionally the `stage`) and no local path. All three pages must be there, each loading the shared viewer
(`/posters/viewer.js`, as a module) and the shared `layout.css` and `viewer.css` (markup in a comment does not count);
`/posters/` also loads its filter (`sheet.js`), and its pills' and links' counts must match the cards. Cards are found
by their class whatever the order of their attributes, and every file a card names must be its own (`<code>.jpg`,
`<code>_full.jpg`, `<code>_outside_full.jpg` with `<code>_outside.jpg` beside it). `node --test
scripts/poster-sheets-check.test.mjs` proves each fault is caught. The sheets' chooser and viewer are `public/posters/viewer.js` and `viewer.css`, their shared grid and touch
states `public/posters/layout.css`.

The posters themselves are made in the Trades Hall posters project and exported here with its
`build/venviewer_deck.py`.
