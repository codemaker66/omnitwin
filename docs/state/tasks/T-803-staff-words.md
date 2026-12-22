# T-803: staff's own words on the event day

- Status: in progress, for one thing only. Staff's own words are done: both steps merged on 19 December 2026 and
  are live, step one as 120703d46 (#649) and step two as b3b6bfe1f (#676). Still open is the other half of the
  task's row, a record of who queued a change offline (last section).
- Dependencies: T-798 (#541).
- Source: the owner's decisions of 5 and 6 December 2026: staff's issue reports and task notes to each other are not
  held to the rule that stops the venue making claims in public. Its row in [the older task list](../tasks.md) holds
  the earlier plan.

## What it does

The rule that stops the venue making claims in public ("fire approved", "certified safe" and the rest) refused a
hallkeeper's own report on the event-day board, such as "Supplier says the drapes are fire approved but has no
certificate on site". It now stays on everything a client, a supplier or the public reads, and on an issue's
escalation note, and no longer applies to what staff write to each other. In two steps, so that neither order of the
web and the API, and no rollback of one step, leaves a page or an API unable to read what is stored:

1. Step one (#649) made every reader ready. The board, the hallkeeper's sheet and the API show staff's words as
   written; a page from before them is served the same words with each refused phrase held together by no-break
   characters, which its rule lets pass. A report sent again is logged once, under the id the tablet made for it.
   The inputs still refused the rule's phrases.
2. Step two lets the inputs take them: an issue's detail, new or changed, and a task's note. Trimmed, 1 to 4,000
   characters. An issue's escalation note keeps the rule.

## Step two: order of release and rollback

- The API first, or the web first: either is safe. A board of step two whose report meets an API that still refuses
  the words (while the web runs ahead, or after step two's API is rolled back) keeps the report on the tablet as
  pending and sends it once the API takes them. A report pressed live is told at once that it was not logged, and
  the draft stays.
- Rolled back alone, step two leaves step one, which reads everything step two stores. A report in staff's own words
  queued by step two's board waits on the tablet under step one's board, which refuses those words before sending,
  and goes once step two's board is back.
- How far back the API can go. Once step two has taken one report whose detail holds a phrase of the rule, do not roll
  the API back past step one (120703d46). An API from before step one reads every issue of an event with the rule,
  whatever its status, so one such detail makes that event's board answer 400 for everyone, with nothing in the error
  log. If the API must go further back, first list every such issue with this read-only query (the rule's own
  phrases, without its word boundaries, so it may also list a row the rule would pass), and change each detail
  through `PATCH /events/{event_id}/issues/{id}`. Step one's own query before a rollback reads titles only, and
  would miss these rows.

  ```sql
  select id, event_id, status
  from event_day_issues
  where detail ~* '(fire approved|certified safe|legally compliant|survey-grade|approved for occupancy|guaranteed accessible|black label|production ready|photoreal digital twin)';
  ```

## 19 December 2026: merged, and read live

- Step one, #649, merged at 17:54 UTC. The live site was read at 18:16, signed out: the API reported 120703d46 and
  answered as ready, it lets the venue's pages ask for staff's words as written, and the event-day code the site
  served asks for them.
- Step two, #676, merged at 23:19 UTC. The live site was read at 23:22, signed out: the API reported b3b6bfe1f and
  answered as ready, and the event-day code the site served holds the rule that keeps a report waiting when an API
  refuses its words, for an issue's detail and for a task's note.
- Nothing was written in either reading.
- Not read live, because it needs a staff sign-in or a write: the event-day board itself, an issue logged in staff's
  own words, and the same issue on the hallkeeper's sheet. Those rest on the cases of the two pull requests, run on
  PostgreSQL through the real routes.

## What it does not do

- Who queued a change, and when, is not recorded on the server: the event's records have no place for it without a
  migration. The row on the tablet keeps it.
- A change refused for good goes without a word on the board, as before.
- "Check the wording" names the wrong cause for a report refused only because the API is behind. What it should say is
  the owner's to choose.
- An issue whose title or detail holds a NUL character passes the checks and would then be refused by the database, so
  a queued report would be sent again for ever. Read in the code, not run; it is older than this task and has a number
  of its own, T-949.

## Open

- The record of who queued a change offline, checked by the server. The owner's decisions of 5 and 6 December 2026 ask
  for it beside staff's own words. Neither step carries it, because the event's records have no place for it without a
  migration.
