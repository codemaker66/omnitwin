# T-NNN: the printable leaflet is there in seconds on a phone

- Status: In review
- In the pull request that adds this file. Web app only: one static page, its pictures, a test. No database change.
- Impact: 2. Effort: half a day. Dependencies: none.
- Source: a measurement in December 2026 of what each public page fetches. The leaflet fetched 24 supplied pictures,
  8.0 MB, on every screen, though a phone draws its sheets at 0.3 of their size.

## What has changed

- `packages/web/scripts/build-image-ladders.mjs` writes one more set: two WebP copies of each of the 24 pictures, in
  `packages/web/public/trades-house-media/assets/leaflet/`, with their sources, hashes and measured error beside them.
- `packages/web/public/trades-house-media/leaflet.html` names the copies. A window up to 500 px wide starts with the small
  set (0.4 MB), and its script puts the large set (1.9 MB) in once all of it has arrived, for a closer look and for paper.
  Every other window has the large set from the start.
- The supplied pictures are unchanged. The leaflet's words, sizes and alternative texts are as they were.
- `docs/operations/trades-house-leaflet-source-2026-07-10.md` says how the copies are made and used.

## Checked

The figures, the looks on screens and on paper, and what happens on a line that drops are in the pull request.

- `packages/web/src/__tests__/trades-house-leaflet-pictures.test.ts` holds that the page names two copies of each picture and
  no supplied one, what each set may weigh, that each copy comes from its source, and that a phone keeps the small set until
  the last large picture is there, also when the line drops in between.
