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

Hosted runners (Ubuntu, 4 cores), the built site of this change and of master before it, turn about on one machine, with a stand-in API that answers in 60 ms plus the line and compresses as the real one does. Desktop: 50 Mbit/s, 20 ms. Phone: 390 by 844, processor slowed 4 times, 9 Mbit/s, 60 ms. It is a slowed desktop browser and not a phone. Milliseconds from the press to the frame in which the page's own heading and main content are painted, middle / 90th, master to this change (six runs, then ten). What is still over half a second stands in bold.

| Press, on a phone | first time | again |
| --- | --- | --- |
| the front door to "Log in" | 374 / 407 to 210 / 220 | 134 / 138 to 161 / 169 |
| the front door to About | 1274 / 1327 to **1095 / 1145** | 152 / 158 to 174 / 181 |
| the front door, "Ask about a date" | 472 / 489 to 138 / 142 | 473 / 475 to 113 / 114 |
| the front door to the privacy page | 578 / 617 to 286 / 326 | 474 / 481 to 171 / 182 |
| About to the front door's rooms | 1136 / 1151 to **619 / 643** | 988 / 1017 to 202 / 212 |
| About to "Log in" | 596 / 645 to 273 / 281 | 495 / 498 to 201 / 212 |
| Enquiries to the Diary | 588 / 648 to 337 / 355 | 322 / 331 to 231 / 258 |
| Enquiries to the Day Board | 916 / 953 to 487 / **507** | 470 / 493 to 282 / 292 |
| Enquiries to Proposals | 377 / 391 to 264 / 267 | 270 / 286 to 184 / 188 |
| Enquiries to Clients | 339 / 354 to 223 / 240 | 258 / 293 to 164 / 165 |
| Enquiries to the pipeline | 368 / 378 to 252 / 257 | 262 / 275 to 171 / 177 |
| Enquiries to Settings | 329 / 365 to 271 / 280 | 293 / 309 to 205 / 211 |
| the Diary to Enquiries | 898 / 970 to 371 / 387 | 376 / 398 to 288 / 300 |
| the Day Board to a sheet | 720 / 736 to **618 / 636** | 396 / 401 to 428 / 434 |
| a sheet to the Day Board | 1121 / 1148 to **550 / 597** | 491 / 505 to 282 / 311 |

- Back is under half a second everywhere; the slowest is a sheet, 416 / 449.
- Three presses take 22 to 32 ms longer the second time than before: "Log in", About and a sheet.
- On a desktop the staff pages take 111 to 188 the first time (before: 181 to 457), but the sheet, which takes 327 / 329 (before: 359 / 364).
- Clerk's own sign-in form, in a browser that has been to sign-in before: desktop 609 / 672 to 211 / 220, phone 2117 / 2183 to 789 / 1021. In any other: desktop 641 / 671 to 488 / 517, phone 2163 / 2197 to 1945 / 2008.
- On a weak phone line (1.6 Mbit/s, 150 ms), taken on an earlier state of this change: Enquiries to the Diary 1161 to 528, to the Day Board 1883 to 586; the sheet was the same, about 1480.
- A delay of 300 ms put into the stand-in API on purpose shows as 301.
- The live API takes 100 requests a minute from one person, so they were counted: each press asks as many as before or one fewer. Ten scrolls on a phone that begin on a staff link ask two in all; before, none.

`packages/web/scripts/page-moves/measure.mjs` makes these again.

## Open

- **Five presses are still over half a second on a phone, the first time.**
  - The front door to About, 1095 / 1145: its heading is there after 232 ms, but its photograph shares the line with the planner's 1.3 MB, which the front door fetches by itself on a phone once it is quiet. Pressed before that has begun, About takes 347 / 378. To do: let the planner's files step aside when somebody leaves the front door, and come again once the next page is quiet.
  - About to the front door's rooms, 619 / 643: a phone is given the hall's photograph at 395 KB. A crop of its own for a tall screen would be about 120 KB.
  - The Day Board to a sheet, 618 / 636: it asks for the sheet and then for its checks, one after the other, about 185 ms each. Its tests pin that a sheet that is refused asks for nothing more, and its checks are the floor's record of work, so this is left to whoever keeps that page.
  - Into the Day Board, 550 / 597 from a sheet and 487 / 507 from Enquiries: drawing the board and the staff header on a slowed processor.
- The sign-in form on a phone, the first time in a browser: Clerk's own scripts are the time.

## Checked

- `scripts/check.sh`, every check passed: 535 test files, 12,797 cases, 14 skipped.
- 79 faults were put into the code one at a time, and a test noticed each.
- The 26 browser specs that open these pages: 220 cases passed. Two that failed there, a planner case and the front door's frame budget, passed six times out of six each afterwards on a machine of their own, and the frame budget 36 of 36 beside master's 36 of 36.
- Back and Forward in Chromium, Firefox and WebKit, at desktop and phone size: in all 42 journeys the page stands where it was left, and an enquiry that was begun is still there. On master 34 of the same 42 came back somewhere else or with an empty form.
- 145 pictures of the pages, quiet, slow and failing, at both sizes, were looked at. A page as it opens and the same page six seconds later are the same to the pixel on all 22 pairs, so nothing arrives late or moves.
- Not checked: a real phone, a real sign-in, and the live site.
