# T-1099, first part: an event's handoff keeps the planner's and the client's words

- Status: In review, in the pull request that adds this file.
- Impact: 3. Effort: small. Dependencies: none. API only: no migration, no setting and no new route.
- Source: the project's own list of faults, and once more the reading of the whole code from 24 to 26 December 2026. T-1099 holds two small mends in the
  Diary as well. They follow later, with their own record.

## What was wrong

The handoff of an event is the crew's own working paper. A rule for what the venue may say in public ran over it, and reworded nine set phrases of what
the planner and the client had written. "Johnnie Walker Black Label" on a bar's note became "Johnnie Walker review-gated tier", and "not fire approved" was turned
round. The hallkeeper's sheet for the same table kept the real words, so the two papers disagreed.

## What changes

- In a pack made for an event, the set-up tasks, the event's document, the pick list and the names of rooms, phases and layouts say what was written.
- What a supplier can be sent keeps the public wording in every pack: their lines, the tasks copied from them, the source label, the sentence about what
  changed, and the pack's summary, from which the page drafts a message to a supplier.
- A pack without an event keeps the public wording throughout. The layout's own owner can open that one, and may be a client.

## To know after the release

A pack already made is not rewritten. When a layout whose words held one of these phrases is compiled again, a new pack is made, and each task whose words
changed starts again as "to do": the compiler's rule for every changed line. A supplier's open pass then says that the venue's plan changed.

## Left as it is, and known

An access note with the words "legally compliant safe" stops the making of a pack, before this change and after it: the public wording of the first phrase
makes the second. Nobody has reported one.

## Checks

- 13 new cases: 11 on the compiler, and 2 that make, store and read a pack through the routes on a real PostgreSQL.
- On hosted machines, with the rest of T-1099 beside it: types of the API and the web app, lint of the changed files, and every API test that reaches the
  change, each with the database it asks for. Mistakes planted one at a time were each caught, among them a supplier's line left as written.
- The pack on the screen and on paper, with "Black Label" and "not fire approved" in it, looked at in a browser on a computer and a phone.
- `scripts/check.sh` was not run as one command. Its parts, lint, types and the related tests, ran on those machines.
- Two readers before it went live: a second reader of the server part, and the release lead. Every other test: the pull request's own run on hosted machines.
- Not tried: Safari, a real phone. How many packs on the live site hold such a phrase is not known.
