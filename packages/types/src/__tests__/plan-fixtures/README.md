# Plan fixtures

Plans with invented content, one file each, for any test that needs a stored plan and the document it must give
(T-925). Read them as files; nothing builds or exports them.

| File | What it is |
| --- | --- |
| `dinner.json` | A dinner for 32 at four dressed round tables, as today's planner stores it. Two pieces hold a note. |
| `theatre.json` | A talk for 40: stage decks, a lectern standing on them, rows of chairs either side of an aisle. One note. |
| `empty.json` | A plan with nothing in it. |
| `odd-values.json` | One piece for each odd value a stored plan can hold. |

Each file holds:

- `room`: the venue's slug and the room's slug. The Grand Hall's outline is in the API's seed.
- `plan`: its name and its stored guest count.
- `rows`: its pieces as the database answers them, numbers as text and details as stored.
- `document`: the `plan-document.v1` those rows must give a reader who is shown notes.
- `carried`: what each piece's row holds that no document that travels may hold.
- `unfit`: each known value the document could not hold. A note that does not fit is named without its words.

`document`, `carried` and `unfit` were written from a description of each plan and not by the function they test.
