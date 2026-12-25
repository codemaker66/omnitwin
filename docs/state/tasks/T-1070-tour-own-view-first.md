# T-1070: the public tour fetches the visitor's own view first

- Status: in review, in the pull request that adds this file. Web app only: no setting, no picture touched.
- Impact: 4. Effort: a day. Dependencies: none.
- Source: a measuring pass over every page's requests, 24 December 2026.

## What was slow

Every viewpoint of the tour has a small preview (about 18 kB) and a sharp picture (about 1.3 MB). The page asked for the
previews and the sharp pictures of all neighbouring viewpoints, four to eight of them, before it asked for the visitor's own.
On a slow line their own view shared the line with all of those. On a computer the building's 7.6 MB model joined in as well.

## What changed

- `useTwinPrefetch.ts` fetches in the order visitors need: their own preview, their own sharp picture, the neighbours'
  previews together, then their sharp pictures one at a time, nearest first. "Their own" is the view they are walking to from
  the moment they set off.
- `pano-bytes.ts`: one request for one picture. The page fetches ahead, shows and decodes ahead in three places; they now share
  a request, and it stops when the last of them lets go. A picture that is half here when they step to its view goes on.
- `TwinViewer.tsx`: decoding ahead on a computer rests while the visitor's own view waits for its pictures. Once they set off it lets
  no other picture out, but what has come is still made ready while they walk. The model goes the first time that a view has
  had everything it wants. A press, a hover or the focus on the dollhouse still sends for it at once.
- `mesh-bytes.ts`: the walk fetches the model itself, at low priority, so that the pictures of a view they step to meanwhile
  overtake it. The model's loader cannot ask that way; it gets the file handed over, so it comes down the line once. A press on
  the dollhouse while it is on its way waits for that file and sends no second request.
- A model that does not come no longer takes the page with it. Its loader throws where it stands on the canvas, and nothing
  stood around it, so a line that broke during the download turned a tour that was fine into "Something went wrong". Now the
  walk goes on without it, and the dollhouse and the plan say so and offer "Try again" (`MeshErrorBoundary`, `onError`).
  There a first failure is answered by asking again, with "Loading the building model…": the loader may have kept it from a
  line that has long come back. In the walk three views ask for the model at most.
- The box with "Retry view" and "Try again" no longer covers part of Enquire on a phone, and its button is 44 px high.

## What must hold

- Nothing speculative beside the visitor's own preview and sharp picture. (The 8192 picture for zooming in is asked for when
  somebody zooms, and may share the line with a neighbour's.) Asking for the model early looks harmless and is not: at the
  priority of a picture, the next step's picture waits behind it.
- The fetched model goes to its loader by hand and not through the browser's own store: a private window may keep no file of
  that size, and would fetch it twice.
- What that costs: on a computer with a slow line the steps are a plain fade until the model is there, without the building's
  depth, and somebody who never pauses may not see it at all.
- After a failure the model is not asked for until a next view has had everything: the line may be gone.
- The model's loader keeps a failure and throws it at whoever asks next. `useGLTF.clear` has to go before every new try, and
  nothing fetches the model ahead while the dollhouse or the plan is open: a failure nobody saw would answer "Try again".
- "Retry view" sends a new request (`renewPano`). It must not join the old one: what came may have been no picture at all.
- No picture is asked for twice at the same time. One that was stopped is asked for again when it is wanted.
  `e2e/twin-performance.spec.ts` counts requests and bytes with the browser's own store switched off.

## Held by

- `TwinViewer.line.test.tsx`: what is asked for, in which order, at the opening, on a step, after a failure, on "Retry view", when
  the page is left, and on a computer the model and the decoding ahead; what happens when the model does not come, and that
  it is asked for once when somebody presses or reaches for the dollhouse meanwhile.
- `e2e/twin-walk.spec.ts`: the lost model on a phone, in a real browser.
- `pano-bytes.test.ts`: one request shared, stopped by the last holder, asked afresh after a failure.
- `useEquirectTexture.test.ts`: a stage reads on from a picture that is already coming.

## Tried and left out

- The nearest neighbour's sharp picture beside the visitor's own, to make the next step quicker on an old phone: the opening
  pays for it, and the ordinary step was no quicker.
- The model as early as before: a step then waits behind it.

## Left for later

- The first press on the dollhouse or the plan shows an empty stage until the model is there, as before this change.
- After "Retry view" the keyboard's place is lost, as before this change.
- "Measure" is offered in the dollhouse while there is no model to measure.
- A browser without `createImageBitmap` (Safari before 15) shows its own view through an `<img>`, which cannot share a request:
  there the neighbours still go beside it, though one at a time.
