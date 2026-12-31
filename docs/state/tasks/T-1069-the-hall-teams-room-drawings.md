# T-1069: the hall team's room drawings open at once

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: hours. Dependencies: none. No migration, no change to the API, no graphics code.
- Source: a search for tenfold speed-ups on the running product, 24 December 2026.

## What was slow

A room's cleaned drawing, on the room plans page and under "Room plan" on the event sheet, was a PNG of 737 kB to 1.18 MB. The hall
team opens it on a phone while walking the building. On a weak phone, another room's drawing took 6.2 seconds to appear; it now
takes 0.6.

## A decision that this changes

The five PNGs hold a signed statement (C2PA) that an image generator made them on 7 September 2026, and it lists a hidden mark in
their pixels. For that statement's sake the review of 24 September 2026 left them as they were, and the note on image budgets made
it a rule: such images are not re-encoded. The rule is rewritten here, not dropped: such an image keeps its original file, and its
display copy repeats the statement in its own metadata.

- The PNGs stay byte for byte, signed statement and all. The page falls back to them.
- Each copy names the IPTC digital source type that its PNG states (`trainedAlgorithmicMedia`), as XMP, and the PNG that holds the
  signed statement. The script reads the value out of the PNG's own manifest.
- A copy cannot carry the signature, which is over the PNG's own bytes. Whether the hidden mark can still be read in a copy, nobody
  here can test. Nothing is done to take it out: the copies are ordinary WebP.

## What changes

- The page shows a WebP copy (quality 96) of 52 to 66 kB, 13 to 18 times lighter, with the same number of pixels wide and high.
  `packages/web/scripts/build-image-ladders.mjs` cuts it from the PNG and writes both checksums and the copy's error beside it, as it
  does for the other pictures.
- If the copy will not load, the page asks for the PNG before it says that the drawing could not be loaded.
- The supplied originals (16 to 53 kB) are shown, opened and downloaded as before.

## Why it looks the same

- On lines and letters the brightness of a copy is at most 8 of 255 away from the PNG's, about 1 on average; a single colour at most
  17, because WebP keeps colour at half the size. On the paper it is at most 9, about 1 on average.
- Qualities 80, 86, 92, 96, 98 and 100 were cut and measured. Above 96 a copy gains weight and nothing that can be seen.
- The smallest letters, door arcs and thinnest lines of all five drawings were compared with the PNG side by side at 100 % and 200 %:
  no difference to the eye.
- From the measuring run, 30 pairs of pictures were looked at side by side: all six rooms' drawings on a phone, an office screen and
  a large screen, five drawings enlarged five times, six whole pages and the printed page, the larger ones made smaller to fit. No
  difference to the eye. Dot by dot, 45 such pairs and the print are nowhere more than 14 of 255 apart in one colour. Places, sizes,
  links and the words for a screen reader were the same in all 75 comparisons.

## Measured

On one hosted machine, before and after in turns (run 51718076544, 25 December 2026): seconds from the press, or from opening the
address, until the drawing is decoded and painted. The middle one of 3 to 5 goes.

| What a hallkeeper does | Weak phone | Phone | Office computer |
|---|---|---|---|
| Opens another room's drawing (the Saloon, the heaviest) | 6.19 → 0.57 | 1.19 → 0.21 | 0.30 → 0.08 |
| Presses "Room plan" on the event sheet (the Grand Hall) | 3.93 → 0.54 | 0.81 → 0.18 | 0.20 → 0.07 |
| Opens the page, app kept, a room not seen before | 6.6 → 2.3 | 2.0 → 1.3 | 0.55 → 0.37 |
| Opens the page for the first time (1,403 → 723 kB) | 9.5 → 6.0 | 2.6 → 1.9 | 0.76 → 0.63 |
| Opens a drawing or the page again | no difference | no difference | no difference |

- Weak phone: 1.6 Mbit/s, 150 ms, processor slowed down 6 times. Phone: 9 Mbit/s, 60 ms, 4 times. Office computer: 50 Mbit/s, 20 ms.
  All three are Chromium on a computer; no real phone was used.
- One of the four second visits by the office computer on the old version stopped before the page had asked for any drawing. It is
  not counted, and the run does not say why it happened.
- The project's own checks passed on these files (run 51716413027: lint, types, 492 tests in 22 files). Of the 22 tests in
  the three files nearest to this change, 6 fail on the code as it was.

## When something goes wrong

One go each, on the phone unless it says otherwise.

- A little worse than before: when the line breaks halfway through a drawing and then nothing answers, the page said "could not load"
  after 0.6 s, and now it stays at "Loading room reference…" (the words it always showed when an answer never comes), still so 5 s
  after the line is back, until somebody presses Original and then Cleaned.
- The line breaks halfway and then works again: the PNG comes by itself after 1.6 s, where the page said that it could not load.
- The line breaks halfway every time: the same message, after 1.0 s instead of 0.6 s.
- The copy is missing on the server: the PNG is shown, 0.02 to 0.12 s later than before.
- Neither the copy nor the PNG is there, no answer ever comes, or there is no connection at all: as before.
- A very slow line (0.2 Mbit/s): the Saloon takes 3.3 s instead of 48.2 s.
- Three rooms pressed one after the other on the weak phone: the last one after 0.9 s instead of 9.5 s, and it is the right room.

## Held by

- `HallkeeperRoomPlansPage.test.tsx`: no drawing the page shows weighs more than 72 kB, each has its PNG's number of pixels, every
  cleaned PNG still stands there with its stamp, every copy repeats what its PNG states, and a copy that will not load gives way to
  the PNG.
- `image-ladders.test.ts`: the checksums of the PNGs and of the copies, and the copies' error. The two older sets keep their limits.

## Left as it is

- The browser's own "save image" on a cleaned drawing now saves the copy, which says where it comes from but is not signed. The page
  never offered that PNG as a file; "Download original" gives the supplied drawing, as before.
- Other pictures on the site hold the same kind of statement. Their light copies were made before this rule and do not repeat it yet.
- No test would notice a copy that somebody blurs by hand and gives a renewed checksum: the copies' error is read from the script's
  record, not measured again.
