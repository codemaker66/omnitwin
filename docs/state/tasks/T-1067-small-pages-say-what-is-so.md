# T-1067: price lists read out in pairs, and staff pages that keep and say what is so

- Status: In progress.
- Impact: 2. Effort: small repairs. Dependencies: none. Web only: no database change, no route.
- Source: faults already on the project's own list, each read again on the current code before it was taken up. Built in a cloud
  session as [T-1041](T-1041-small-fixes-from-cloud-sessions.md) describes, read whole here, and by a second reader.

## What changed

**On the front page and the About page** (`pages/RoomsHomePage.tsx`, `pages/fresh/FreshPage.tsx`)
- Each wedding package is read out with its own price, under a heading for its year. The year was the only name in the list, and
  every package and price stood under it as one row of answers. Nothing looks different.

**On the list of rooms and their scans** (`pages/TradesHallAssetStatusPage.tsx`, staff)
- The badge says what is recorded about a room now. It showed the word the catalogue began with, which never changes.
- Where this site does not show scans, the row says "Room view not open on this site". It offered a link to a page that is held shut.

**On the scan intake page** (`pages/CaptureIntakePage.tsx`, staff)
- A step that is not done has an arrow, and a screen reader hears "done" or "not done". The third and fourth steps had a tick from
  the start.

**On the layout comparison page** (`pages/EventArchitectPage.tsx`, staff)
- A comparison just made has its own address, so a reload or a link sent to a colleague shows it again. Back goes to the one before.
  The page kept the bare address before, and a reload lost the three layouts.
- Somebody who has left the page, or is leaving it while the next page is still being fetched, is not brought back by an answer
  that comes late. Whoever turns round finds the page as it stood; pressing again with the same words brings that comparison.
- A choice stays with its own comparison. An answer that came after a new comparison was made locked the new one, and showed the
  other one's plan there; a failure was told there too.

**In a number field** (`lib/whole-number.ts`, used by the comparison page and by the client's own requests in
`components/events/ClientRequests.tsx`)
- "1e2", which a browser takes as 100, asks for 100 guests or chairs. It asked for 1. The staff's own request form is mended with
  another task.

**Notes put right**: the two notes on the focus ring give its real width and what was measured.

## New sentence on a screen

- List of rooms: "Room view not open on this site".

## Left as it is, and known

- "Return to the brief" after a comparison that could not be read closes the message and leaves the address as it was.
- A comparison made for somebody who left before it came is kept by the server, and nothing on the page lists it.
- "That option could not be saved. No selection was changed; try again." is also said when only the answer was lost. Opening the
  comparison again shows whether the choice was kept.
- "Generate three options" is switched off while it sends, so somebody working by keyboard loses their place on the page.
- The list of rooms still says "Internal visual disabled" where a room's view is switched off, in the words it had.
- Where the room view is shut, the row's older line "Open the internal runtime view" still stands beside the new words.

## Checked

On GitHub's machines, on this change over master 2cbe9c6c3:
- 13 test files, 348 cases, three times side by side and twice on a machine made slow on purpose. Types and lint.
- The price lists of both pages drawn before and after, on a desk and a phone, light and dark: the same picture, byte for byte.
  What a screen reader is given was read before and after, on a desk.
- The list of rooms with the room view shut and open, the scan intake page, and the comparison page, in a real browser on a desk
  and a phone. On the comparison page: "1e2" typed key by key, a reload, Back, a choice whose answer comes after the next
  comparison, and leaving while the next page is still being fetched.
  Its four cases ran five times each: 20 of 20.
- 33 mistakes put in on purpose, one at a time: each is caught.

Not tried: a real phone, a screen reader itself, the live server's own comparisons.
