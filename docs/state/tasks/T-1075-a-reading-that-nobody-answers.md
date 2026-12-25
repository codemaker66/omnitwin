# T-1075: a page on a dead line opens by itself, and one that gets no answer says so

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: half a day. Dependencies: after T-1064, which it builds on. No migration, no change to the API, no graphics code.
- Source: on 25 December 2026 a test of the hall team's room plans met an answer that never came. The page said "Loading venue
  references…" for as long as anybody watched (216 seconds), with nothing to press.

## What was wrong

A line can go dead without a word: in a lift, on a train, when a router starts again. Chrome and Edge do not notice, and wait for
good (T-1066 measured it). `packages/web/src/api/client.ts`, through which nearly every page asks the API, set no limit of its own. So
a page whose first question went out on such a line kept its "Loading…" until it was loaded again by hand. Eleven of the app's
readings had a limit of their own; about a hundred had none.

## What changes

**The page finds a dead line out, and opens by itself.** Chrome and Edge test a line only when something new is asked of it more
than ten seconds after its last byte. Ten seconds later they drop it and ask everything that was open on it again, by themselves.
So a reading (GET) that has been silent for 11 seconds asks the API something tiny, and again every 5 seconds while the silence
lasts. One reading asks for all that wait on the page.

- It asks `GET /health/live`: no sign-in, no database, and outside the limit on requests.
- **It asks nothing while a change without an Idempotency-Key is on its way.** The browser asks a change again with all the rest,
  and without a key the API could make it twice. Today any press on another page does the same; this adds no new way to it.

**Where that does not help, the page says so.** A reading ends when nothing has come for 35 seconds: no start of an answer, or no
more of one that has begun. It then fails as a reading without a connection does, with the words "No answer came. Try again in a
moment.", and the page shows what it has always shown for a failed reading, in most places with its own "Try again".

- **35 seconds** is past the API's own limit: it drops a request on which it has written nothing for 30, so nothing more can come.
- **An answer that still arrives is never cut off.** Each piece of it starts the time again, on however slow a line.
- **A change (POST, PUT, PATCH, DELETE) is as it was.** It may have been made although no answer came, and the screen that sent it
  says so in its own words and in its own time.
- A page that stops its own reading, or has a shorter limit, goes first and hears its own reason, as before.
- The wait for the sign-in service's token, and for an answer that was asked for ahead of the page (T-1064), count as well.
- A phone that was locked in the meantime has not waited: the time starts again when the page wakes, so that an answer which came
  while it slept is shown and not thrown away.

Both are one small file, `packages/web/src/api/reading-limit.ts`.

## Measured on a line that dies

The built site before and after this change, in Chromium on a hosted machine, with a stand-in API behind a relay. The relay goes
silent as the page opens: what stands open carries nothing more in either direction and is not closed, and a new line works. 41
pages were opened so; 34 of them ask the API something.

| | before | after |
| --- | --- | --- |
| Still waiting | 33 of 34, after 60 seconds | one, the hallkeeper's sheet (see the end) |
| What the others do | nothing, and they say nothing | they open by themselves, 21 to 26 seconds after their first question |
| What a person has to do | load the page again | nothing |

- Each of them had asked its tiny question two or three times by then, and none asked it again once its answers had come.
- "Opened" means that every question was answered. The stand-in has no answer for some of them; there the page says so with its own
  "Try again", as it does on a good line.
- The one page that did not wait before, the event-day board, asks every ten seconds. That had made Chrome test the line all along.
- The Diary's "Connecting…" stays. It speaks of the live line, which is no reading and which the stand-in does not have.

The limit of 35 seconds is for a line that no new one replaces. It was measured before the tiny question was added: all but the sheet
said 35 to 36 seconds after their question that it could not be read, 30 pages offered another try, and pressed, it brought the answer
on the 24 for which the stand-in has one. Three say it without a button: Clients (its search still works), the Event Architect and the
proposal's preview.

## Checked

- Hosted machines, 25 December: run 51824256641 opened the 41 pages, and run 51829277200 passed 399 tests, the ones that read the
  whole tree among them, with lint and types.
- 21 new cases for the limit and the tiny question, and one more in the tests of the API client.
- 33 faults were put into the code one at a time, and a test noticed each.
- The pictures of all 41 pages were looked at, on the dead line and after it.
- Not checked: a real phone in a real lift, and Safari and Firefox. Plain test pages had shown the day before that Safari tests a
  silent line by itself after about 12 seconds and Firefox after about 65, so in Firefox the limit comes first.

## Left as it is

What a page says when a reading fails is that page's own, and this change makes such failures end sooner, not better. All pages were
read for it. About a hundred places say it and offer another try; thirteen say it without a button. These four can mislead, today
with a failed connection as with this limit, and stand on the list of the task that owns the staff pages:

1. An open enquiry whose venue could not be read says "room: Not known", and leaves out the words that a room is too small.
2. The hallkeeper's sheet whose review could not be read shows no band, also where the layout was rejected; so does its printed copy.
3. A saved plan whose room could not be read is drawn inside the Grand Hall.
4. After midnight the Day Board turns to the new day when the venue's own hour could not be read.

The hallkeeper's sheet, its shared checks and the PDFs ask the API without this file (`HallkeeperPage.tsx`,
`api/hallkeeper-day-pdf.ts`, `api/visitor-plan.ts`) and are not covered here. The sheet and its checks have no limit at all; T-1080,
which changes how the sheet is asked for, gives them this one. The day's PDF must keep its own of 60 seconds: the API may stay silent
for 45 while it draws.
