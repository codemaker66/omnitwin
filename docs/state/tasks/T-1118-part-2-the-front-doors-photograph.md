# T-1118, part 2: the front door's photograph at half its weight

- Status: in review, in the pull request that adds this file. Web only: no server code, no migration.
- Impact: 4. Effort: a day. Dependencies: [part 1](T-1118-a-picture-is-asked-for-once.md), whose one picture component it uses, and
  [T-1078](T-1078-the-front-doors-first-screen.md), whose first screen shows the same photograph.
- Source: the owner's request of 24 December 2026 for pages that open at once. About to the front door's rooms was still over half a second
  on a phone (T-1080), and the hall's photograph was most of what it waited for.

## What was wrong

A phone was given the hall at 395 KB, 1535 pixels wide, and showed the middle of it: an upright screen draws the photograph at least 62 % of
its height tall, so of those 1535 pixels at most the middle 1239 are ever on it. The sides were fetched and never seen.

## What changed

The photograph has new files, in `public/images/venue/front-door`, made from the supplied JPEG, which stays as it is.

| Screen | was | is |
| --- | ---: | ---: |
| an upright phone, 3 dots to the pixel | 395 KB | 211 KB |
| an upright phone, 2.6 | 223 KB | 211 KB |
| an upright phone, 2 | 124 KB | 138 KB, at one and a half times the sharpness |
| a tablet or a computer | 395 KB | 259 KB |

- An upright phone gets the middle of the photograph at its full height and no more. Every other screen gets all of it.
- They are AVIF at quality 65. Measured against the photograph itself they are nearer to it than the WebP files they stand in for: a
  likeness (SSIM) of 0.977 for the wide one and 0.976 for the upright one, where the WebP has 0.970.
- A browser that cannot read AVIF is given the WebP files of before.
- `lib/front-door-photo.ts` names the files once, for the page and for whoever asks ahead of it. `index.html` asks for the same file
  before the app is there, and T-1078's first screen holds the same `<picture>`.
- `scripts/build-image-ladders.mjs` makes them: it can write AVIF now, and cut the middle out of a picture first.

## What must hold

- Three places choose the file: the script in `index.html`, the first screen in the document, and the page. Where one of them chose another,
  the hall would come twice.
- As the page takes over from the first screen, the whole `<picture>` moves and never the `<img>` alone: without its `<source>`s that would
  fetch the WebP, and show nothing until it came.
- Both photographs stay `decoding="sync"`, and nobody calls `decode()` on them (T-1078).

## Held by

- `RoomsHomePage.test.tsx`, `front-door-first-screen.test.tsx`, `home-route-preload-plugin.test.ts` and `front-door-routes.test.tsx`: the three
  places, and a link that asks ahead, name the same files.
- `image-ladders.test.ts`: every file against its entry in `provenance.json`, its size and how near it is to the photograph.
- `vercel-cache-headers.test.ts`: the new files are kept as long as the others.
- `e2e/front-door-first-screen.spec.ts`: in a browser the hall is there in every frame as the page takes over.

CI has Chrome only. That Firefox and Safari's engine choose one file as well is measured, not held: see below.

## Measurements

**When the hall is painted on the front door,** in milliseconds from the opening of the page, half of the visits / nine in ten. The built site
with T-1078's first screen, without and with both parts of T-1118, turn about on one hosted machine, over a real narrow line (9 Mbit/s, 30 ms each
way); eight visits each in Chrome (run 52166594663), ten each in the others (run 52168445143).

| | before | now |
| --- | ---: | ---: |
| Chrome, a phone at 3x | 1,268 / 1,280 | 1,024 / 1,028 |
| Chrome, a phone at 2x | 892 / 896 | 912 / 916 |
| Chrome, a computer | 1,276 / 1,292 | 1,092 / 1,104 |
| Safari's engine, an iPhone at 3x | 1,284 / 1,401 | 1,159 / 1,170 |
| Safari's engine, an iPhone at 2x | 974 / 983 | 1,001 / 1,009 |
| Firefox, a computer | 1,123 / 1,174 | 939 / 984 |

At 3x the file has come 0.24 s sooner on the iPhone. There it meets the app as that starts, so it is painted 0.12 to 0.23 s sooner. At 2x a phone waits
20 to 27 ms longer, for one and a half times the sharpness.

**One file in every engine** (run 52159093602, and every visit above): phones at 3x and 2.6x take the upright one of 1239 pixels, at 2x that of 929,
tablets and computers the wide one.

**Unpacking it** takes Chrome 21 ms for the new file on a phone at 3x, where the old one took 35; 14 for 11 at 2x; 25 for 35 on a computer.

**The press from About to the front door's rooms,** on a phone, the first time, until its heading and the hall are painted: 566 / 571 ms on the live
site's code, **372 / 381** now. With everything else that waited for the same release and without T-1118 it was 566 / 580 (run 52169588440, ten to
twelve presses each, turn about on one machine).

## Checked

- **The front door's 22 browser cases** in Chrome (run 52153377298), and which file each of three engines takes (run 52159093602).
- **Joined with the changes that wait beside it** (T-1058, T-1078, T-1080, T-1109 and part 1), on master of 29 December: lint and types of the web app
  and the server, `.github`'s own tests (run 52438089547); every page test of the web app, 25,871 of them (runs 52449331557, 52449411349, 52449505511 and
  52449597127); the 435 browser cases that CI runs on its processors (runs 52450018161, 52450284313, 52450317799, 52450994094, 52451419301,
  52451827916, 52452166347 and 52452253959); and the built site (run 52452585590).
- **Eleven pages beside those of master,** on a phone and on a computer, in Chrome and in Safari's engine (run 52459881064): of the 44 pictures 39 are the
  same to the dot, one is of a page that moves by itself, and the four that differ are the front door's, by this photograph.

## Not known

- No real phone was at hand. The engines are Chromium 147, Firefox 148 and the one of Safari 26.4, as Playwright builds them for Linux.
- On an Android phone in Firefox the window gets lower while the keyboard is open, and may then count as a wide one: it would fetch the
  whole photograph too, once.
- A tablet with 2 dots to the pixel fetches a second photograph of the hall, 372 KB, for the enquiry part further down. It did before.
