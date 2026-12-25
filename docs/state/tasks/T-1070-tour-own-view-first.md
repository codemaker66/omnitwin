# T-1070: the public tour fetches the visitor's own view first

- Status: in review, in the pull request that adds this file. Web app only: no setting, no picture touched.
- Impact: 4. Effort: a day. Dependencies: none.
- Source: a measuring pass over every page's requests, 24 December 2026.

## What was slow

Every viewpoint of the tour has a small preview (about 18 kB) and a sharp picture (about 1.3 MB). The page asked for the
previews and the sharp pictures of all neighbouring viewpoints, four to eight of them, before it asked for the visitor's own.
On a slow line their own view came last. On a computer the building's 7.6 MB model joined in as well.

## What changed

- `useTwinPrefetch.ts` fetches in the order visitors need: their own preview, their own sharp picture, the neighbours'
  previews together, then their sharp pictures one at a time, nearest first. "Their own" is the view they are walking to from
  the moment they set off.
- `pano-bytes.ts`: one request for one picture. The page fetches ahead, shows and decodes ahead in three places; they now share
  a request, and it stops when the last of them lets go. A picture that is half here when they step to its view goes on.
- `TwinViewer.tsx`: decoding ahead on a computer rests while the visitor's own view waits for its pictures, and the model goes the first
  time that a view has had everything it wants. A press, a hover or the focus on the dollhouse still sends for it at once.

## What must hold

- Nothing speculative beside the visitor's own pictures. Asking for the model early looks harmless and is not: once it is on its
  way, the next step's picture waits behind it.
- After a failure the model is not asked for: the line may be gone, and a model that fails to load takes the page with it.
- "Retry view" sends a new request (`renewPano`). It must not join the old one: what came may have been no picture at all.
- No picture is asked for twice. `e2e/twin-performance.spec.ts` counts requests and bytes with the browser's own store switched off.

## Held by

- `TwinViewer.line.test.tsx`: what is asked for, in which order, at the opening, on a step, after a failure, on "Retry view", when
  the page is left, and on a computer the model and the decoding ahead.
- `pano-bytes.test.ts`: one request shared, stopped by the last holder, asked afresh after a failure.
- `useEquirectTexture.test.ts`: a stage reads on from a picture that is already coming.

## Left for later

- A browser without `createImageBitmap` (Safari before 15) shows its own view through an `<img>`, which cannot share a request:
  there the neighbours still go beside it, though one at a time.
