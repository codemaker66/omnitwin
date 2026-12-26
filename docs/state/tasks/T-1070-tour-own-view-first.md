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
- `TwinViewer.tsx`: decoding ahead on a computer rests while the visitor's own view waits for its pictures, and the model goes the first
  time that a view has had everything it wants. A press, a hover or the focus on the dollhouse still sends for it at once.
- `mesh-bytes.ts`: the walk fetches the model itself, at low priority, so that the pictures of a view they step to meanwhile
  overtake it. The model's loader cannot ask that way; it gets the file handed over, so it comes down the line once. A press on
  the dollhouse while it is on its way waits for that file and sends no second request. Once the loader has the model the file
  is given back, and nobody fetches it again while the page is open, also when they leave the tour and come back.
- On a computer the walk used to warm the dollhouse 2.5 seconds after its turn as well. The depth of the steps had always asked
  for the same model by then, so that timer is gone. Now the walk's own download warms it, or whoever reaches for the switch.
- `ParallaxStage.tsx`: a model that lands in the middle of a step stays hidden until it carries the picture of the view they
  leave. It comes while people walk more often now, and without a picture it is drawn black.
- A model that does not come no longer takes the page with it. Its loader throws where it stands on the canvas, and nothing
  stood around it, so a line that broke during the download turned a tour that was fine into "Something went wrong". Now the
  walk goes on without it, and the dollhouse and the plan say so and offer "Try again" (`MeshErrorBoundary`, `onError`).
  There a first failure is answered by asking again: the loader may have kept it from a line that has long come back. In the
  walk three views ask for the model at most.
- Whoever stands in the dollhouse or the plan without the model is told "Loading the building model…" after one second, and
  until it is there. The stage used to be empty without a word, on a phone at every first visit. A model that is there within
  the second brings no words: they would only flicker. The walk never says it.
- The box with "Retry view" and "Try again" no longer covers part of Enquire on a phone, and its button is 44 px high.
- `neighbour-warm.ts`: a decoded picture no longer waits for the opening's camera move to end before it goes onto the graphics
  card. A step of that upload was put off in every slice of idle time under 12 ms, and each time the wait of one second began
  again, so it never ended while the page moved. Now it runs on, 250 ms for each step of at most 8 MiB.

## What must hold

- Nothing speculative beside the visitor's own preview and sharp picture. (The 8192 picture for zooming in is asked for when
  somebody zooms, and may share the line with a neighbour's.) Asking for the model early looks harmless and is not: at the
  priority of a picture, the next step's picture waits behind it.
- The fetched model goes to its loader by hand and not through the browser's own store: a private window may keep no file of
  that size, and would fetch it twice.
- What that costs: on a computer with a slow line the steps are a plain fade until the model is there, without the building's
  depth, and somebody who never pauses may not see it at all. If they press Dollhouse straight after such a walk they wait for
  the model, where it used to be there. After such a walk it is still there sooner than it was, counted from the
  opening. Somebody who stands still may get it later than before: the pictures around them go first.
- After a failure the model is not asked for until a next view has had everything: the line may be gone.
- The model's loader keeps a failure and throws it at whoever asks next. `useGLTF.clear` has to go before every new try, and
  nothing fetches the model ahead while the dollhouse or the plan is open: a failure nobody saw would answer "Try again".
- "Retry view" sends a new request (`renewPano`). It must not join the old one: what came may have been no picture at all.
- No picture is asked for twice at the same time. One that was stopped is asked for again when it is wanted.
  `e2e/twin-performance.spec.ts` counts requests and bytes with the browser's own store switched off.

## Held by

- `TwinViewer.line.test.tsx`: what is asked for, in which order, at the opening, on a step, after a failure, on "Retry view", when
  the page is left, and on a computer the model and the decoding ahead; what happens when the model does not come, and that
  it is asked for once when somebody presses or reaches for the dollhouse meanwhile. When the words for the wait come and go.
- `e2e/twin-walk.spec.ts`: the lost model on a phone, in a real browser. It is admitted to the reviewed browser
  inventory in `.github/gpu/`, among the cases that run without a graphics card.
- `mesh-bytes.test.ts`: the model's real loader takes the file that is handed over. If an upgrade of three, drei or fiber ends
  that, the tour still works and every computer downloads the model twice: this is where it shows.
- `ParallaxStage.arrival.test.tsx`: the model that lands in the middle of a step.
- `neighbour-warm.test.ts`: the upload goes on, a step every 250 ms, while every slice of idle time is short.
- `pano-bytes.test.ts`: one request shared, stopped by the last holder, asked afresh after a failure.
- `useEquirectTexture.test.ts`: a stage reads on from a picture that is already coming.

## Measured

On hosted Linux machines with Chrome, today's tour and this one in the same job and in turns, with the real pictures and a line
made narrow. No graphics card. "Before" is the tour of master at `0d692ed0b20` (#837), on which this change stands. All of it but
the goes on the real card came before the last mend (`neighbour-warm.ts`), which acts on computers only.

Somebody who looks around for four seconds before each step (seconds, the middle, before and after; runs 51958854085 and
51966737238):

| line | first picture | own view sharp | first step, until sharp | end of the walk |
|---|---|---|---|---|
| old phone, 1.6 Mbit/s, three pairs | 10.8 to 7.0 | 22.0 to 13.2 | 10.3 to 3.1 | 101.4 to 62.2 |
| phone, 9 Mbit/s, seven pairs | 2.4 to 2.2 | 4.6 to 3.2 | 1.6 to 1.5 | 10.2 to 8.7 |
| computer, 9 Mbit/s, five pairs | 2.3 to 1.7 | 4.7 to 2.8 | 2.0 to 1.7 | 36.8 to 31.9 |
| computer, 25 Mbit/s, four pairs | 3.3 to 3.3 | 4.7 to 4.8 | **1.8 to 3.3** | **25.9 to 28.1** |
| computer, 50 Mbit/s, five pairs | 1.4 to 1.3 | 2.0 to 1.8 | **1.0 to 1.9** | 21.4 to 21.5 |

The phone and the 50 Mbit/s row ran alone on their machine, the others beside a second browser. The opening at 25 Mbit/s, alone,
eight pairs: first picture 1.4 and 1.4, sharp 2.4 to 1.8. A first measuring had shown the phone's first picture later (3.8 to 5.1
and 5.5): three of its six goes with the change began while another page was opening, none of those before the change. Alone it is
sooner in seven of seven pairs.

**The first step on a computer with a good line** was slower there (the two numbers in bold), and on a real card too: an RTX 4090
through D3D11 on a Windows computer that was busy with other work, first step after four seconds. The next view's sharp picture was
long fetched but not on the card, so they arrived at the small one. It used to be put there before the visitor's own view was sharp;
now it comes after that, in the opening's camera move, and there it waited for idle time that never came (see "What changed"). At 25
the model also landed in the middle of the step in two of four hosted goes. On the card, in milliseconds until sharp:

| line | before the change | the change without the last mend | with it |
|---|---|---|---|
| 50 Mbit/s | 692, 1052, 709, 693; second run 986, 695 | 1186, 1027, 1020 | 693, 694, 699, 695 |
| 25 Mbit/s | 993, 989, 1002 | not measured | 689, 839, 694 |

At 25 the model lands 0.15 to 0.54 seconds after that step began, where it was there a second before it. So the step is a plain fade
(three of three goes, and two of four at 50), and in one go unpacking the model held the glide up: the 839.

Frames over 25 ms in the four seconds of the opening: 5 to 7 before the change, where the model landed in those seconds every time.
With the change 10 and 8 where it did, the longest 120 to 190 ms in both versions; 1 to 3 in the five goes where it did not, about
one of 28 ms for each picture made ready. Not measured again without a card, nor on a slower one.

`whenTextureResident`, which puts the visitor's own sharp picture on the card, does not have that fault: it refuses no slice. But a
short slice sends one strip of 2 MiB, sixteen for a picture, and it has no time limit, so a page that never idles would never end it.

Dollhouse, from the press until the model stands (seconds; four or five pairs, the old phone three):

| line | pressed as soon as something shows | after four seconds' look | when half of the model used to be here |
|---|---|---|---|
| old phone, 1.6 Mbit/s | 55.5 to 43.1 | 54.5 to 43.8 | not measured |
| computer, 9 Mbit/s | 10.1 to 7.8 | **4.3 to 6.9** | **2.2 to 3.3** |
| computer, 25 Mbit/s | **3.1 to 3.6** | 0.1 to 0.1 | **1.4 to 3.4** |
| computer, 50 Mbit/s | **2.0 to 2.4** | 0.1 to 0.1 | **1.1 to 2.4** |

Part of that is not the line: once the file is here the model takes 0.1 to 0.3 seconds longer to stand on a computer at 9 and 25,
and 1.5 to 2 longer on the phones. The first suspect is the moving sign beside the words, which the same processor draws. Not proven.

A second visit at 25 Mbit/s, alone, eight pairs: in a new tab sharp after 1.6 and 1.7; with the browser started again 2.1 to 2.2,
later in all eight.

Six quick steps on a computer, then a press on Dollhouse (run 51825613882, an earlier state of this change with the same order of
requests: five pairs at 9 Mbit/s, ten at 25 and at 50; seconds, the middle, before and after):

| line | views that were empty | last view sharp | model there after the press | model there, from the opening |
|---|---|---|---|---|
| 9 Mbit/s | 24 of 30 to none | 4.4 to 2.0 | 0 to 7.3 | 20.8 to 17.3 |
| 25 Mbit/s | 13 of 60 to none | 2.8 to 1.8 | 0 to 1.4 | 13.6 to 11.8 |
| 50 Mbit/s | none, none | 2.4 to 2.7 | 0, 0 | 14.3 to 12.7 |

At 50 Mbit/s two browsers shared the machine there. Alone, six pairs on the last state: last view sharp 1.9 to 1.8, end of the walk
10.1 to 9.3.

In the same walks the steps moved through the building's own shape 11 of 30 times before and never after at 9 Mbit/s, 24 of 60
and never at 25, 40 of 60 and 24 of 60 at 50 (alone 24 of 36 and 12 of 36). With four seconds' look before each step: 25 of 30 and
15 of 30 at 9 Mbit/s, 16 of 16 and 14 of 16 at 25, every step at 50.

## Tried and left out

Each measured against the change as it is, on the lines where it could have helped (seconds, the middle).

- The nearest neighbour's sharp picture beside the visitor's own: somebody in a hurry on an old phone then sees more of an empty
  view than before the change (21.5 to 24.9 in six steps).
- The neighbours' previews before the visitor's own sharp picture: on an old phone that picture is sharp 1.3 later, and a step
  takes 1.1 longer.
- The model as early as before: at 9 Mbit/s the first step then took 3.5, as before the change, and 0.8 with the model behind the
  pictures.
- The model at the priority of a picture: at 25 Mbit/s 5 of 60 views in a hurried walk were empty, and none of 84 at low priority.
- Decoding ahead while somebody walks: the walk ended sooner in 5 of 8 pairs, by 0.18 in the middle. Not proven, so not built.

## Left for later

- The first step on a computer without a good graphics card: measure it again, now that a waiting upload no longer waits for ever.
- The moving sign beside "Loading the building model…": whether it holds up the unpacking of the model on a phone.
- After "Retry view" the keyboard's place is lost, as before this change.
- On a computer, somebody who rests, steps to a neighbour whose large picture is half here and walks on at once: that picture is
  still fetched to its end, as before this change.
- "Measure" is offered in the dollhouse while there is no model to measure.
- A browser without `createImageBitmap` (Safari before 15) shows its own view through an `<img>`, which cannot share a request:
  there the neighbours still go beside it, though one at a time.
