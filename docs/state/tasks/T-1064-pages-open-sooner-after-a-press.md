# T-1064: pages open sooner after a press

- Status: in progress; the pull request that adds this file.
- Impact: 4. Effort: 3 days. Dependencies: goes on from T-685's route start ([#598](https://github.com/codemaker66/omnitwin/pull/598)), which did this for the planner's lists. Joins T-1051 (the enquiry form), T-1047 and T-1049 (the staff header).
- Source: the owner asked that a page be there in under half a second after its button is pressed, and that it be tried and measured until it is. No main button is blue (24 pages looked at), so it was taken for every main button and link that opens another page.
- Terms: from the press to the frame in which the new page's own heading and main content are painted; nothing counts that is not the page's own. Under 500 ms at the 90th percentile on a desktop, the first time and again, and on a phone again; the first time on a phone as low as it goes, with what is left said. The pages whose main content is the hall in 3D (`/plan`, `/tour`, `/room/:slug`) and the planner's arrival are left alone.

## What somebody notices

- Pages open sooner. That is meant to be all.
- "Ask about a date" goes straight to near the form and glides only the last half window. It used to glide the whole page.
- The front door fades in once, as a visit begins, and no longer on every return to it.
- A page that is not there after half a second says "Opening the page…" at the foot of the window. Nothing was said before.
- The about and legal pages open at their top and without the site loading again, and the way back from them is immediate.
- Back leads to the place on the page where the person was. An enquiry that was begun is still in the form then, for ten minutes, and one that was sent is still said to be sent. A page opened by a link begins empty.
- No waiting line flashes on a page that is already there.

## What was in the way

- Each page's code, and then its stylesheet, began to download with the press.
- Links on the about, legal and room pages were plain addresses, which throw the running app away and load it again.
- A staff page asked for its data only once it stood on the screen, a quarter of a second after the press on a phone.
- The Day Board drew the day to midnight, then read the venue's own hour, asked for the right day and drew again.
- A page whose code was already there still opened on its waiting line, and React holds back what replaces such a line for up to half a second. A staff page stood behind three of them.
- Clerk's scripts for the sign-in form came one after the other.
- Fades on arrival, and a glide of up to three quarters of a second.

How each is done now, and the rules that keep it safe, are in [Moving between pages](../../engineering/moving-between-pages.md).

## Three rules, and the test that holds each

- **An answer asked for ahead of a page does not outlive a sign-out, or a change of person, venue or role.** Each is held to the sign-in it was given to (`answers-ahead.test.ts`: "is never handed to someone else who has signed in since"), and all are let go the moment the person, their venue or their role changes (`staff-questions-ahead.test.tsx`: "lets go of what was asked for a person when …", four cases). They are handed over once and within four seconds of coming, and let go at the next press, at any change made here and at whatever the Diary's live line tells (`answers-ahead.test.ts`, `diary-command-channel.test.ts`, `useDiaryLive.test.tsx`). `clerk-session-hint.ts` keeps nothing: it only reads whether Clerk's own cookie is there.
- **Nothing is asked ahead with Data Saver on or on a slow line.** Slow is what the browser measures as 3G or worse; Safari and Firefox do not say, and count as ordinary. Nothing then comes before the click, which opens the page (`route-ahead.test.tsx`: "asks for nothing before the click when …" and "asks for nothing when …", two cases each).
- **Clerk is asked for ahead only by a browser that has been to sign-in before.** To anybody else, asking tells another company the address of a visitor who may never sign in; the privacy page says that Clerk has to do with people who do. So their scripts come as "Log in" is pressed with a mouse, and at the click for a finger, whose landing may be the start of a scroll (`GuardedPagePreload.test.tsx`, `route-ahead.test.tsx`).

## Measurements

Hosted runners (Ubuntu, 4 cores), the built site of this change and of master before it, turn about on one machine, with a stand-in API that answers in 60 ms plus the line and compresses as the real one does. Desktop: 50 Mbit/s, 20 ms. Phone: 390 by 844, processor slowed 4 times, 9 Mbit/s, 60 ms. Weak phone: the same at 1.6 Mbit/s, 150 ms; the browser still calls that line ordinary. It is a slowed desktop browser and not a phone. Milliseconds, middle / 90th of ten, before to after, first time a page is opened (five runs before where marked *).

| Phone | first time | again |
| --- | --- | --- |
| Enquiries to the Diary | 627 / 658 to 366 / 371 | 331 / 333 to 250 / 253 |
| Enquiries to the Day Board | 945 / 962 to 500 / 512 | 477 / 488 to 297 / 308 |
| Enquiries to Proposals | 397 / 403 to 279 / 292 | 286 / 291 to 192 / 202 |
| Enquiries to Clients | 355 / 358 to 242 / 249 | 265 / 295 to 166 / 167 |
| Enquiries to the pipeline | 382 / 384 to 265 / 275 * | 274 / 278 to 179 / 183 * |
| Enquiries to Settings | 354 / 359 to 288 / 300 * | 303 / 316 to 215 / 231 * |
| the Diary to Enquiries | 966 / 975 to 420 / 431 * | 396 / 403 to 308 / 321 * |
| a sheet to the Day Board | 1212 / 1252 to 566 / 572 * | 527 / 540 to 310 / 318 * |
| the Day Board to a sheet | 764 / 764 to 643 / 654 * | 416 / 429 to 435 / 444 * |

These were taken before the Day Board opened on the venue's own hour, which is the last step for its two rows. The public pages, the desktop and the state that is put up for review are measured together in the last round, and this table is brought up to date with it.

`packages/web/scripts/page-moves/measure.mjs` makes these again.

## Open

- The event's sheet, opened from the Day Board on a phone, stays over: 643 / 654 the first time. It asks for the sheet and then for its checks, one after the other, about 185 ms each. Asked together it would be about 190 ms less. Its tests pin that a sheet that is refused asks for nothing more, and its checks are the floor's record of work, so that is left to whoever keeps that page.
- The sign-in form on a phone, the first time in a browser: Clerk's own scripts are the time.
