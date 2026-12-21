# Plan fixtures

Plans with invented content, one file each, for any test that needs a stored plan and the document it must give
(T-925). Read them as files; nothing builds or exports them.

Row plans, as the database keeps every plan today:

| File | What it is |
| --- | --- |
| `dinner.json` | A dinner for 32 at four dressed round tables, as today's planner stores it. Two pieces hold a note. |
| `theatre.json` | A talk for 40: stage decks, a lectern standing on them, rows of chairs either side of an aisle. One note. |
| `empty.json` | A plan with nothing in it. |
| `odd-values.json` | One piece for each odd value a stored plan can hold. |
| `group-id-odd.json` | Three tables with four chairs each. Two sets' stored group holds a space or an @; the third's is an ordinary id. |
| `numbers-replaced.json` | Three pieces whose stored numbers no writer makes, each replaced; one piece for each of five other reports (a sort order below 0, a label too long, details that are no record and a group that is no text, each kept on the server, and a note that cannot be read); and one piece read as stored. |

Each holds:

- `room`: the venue's slug and the room's slug. The Grand Hall's outline is in the API's seed.
- `plan`: its name and its stored guest count; in the two written last, also the plan's id.
- `rows`: its pieces as the database answers them, numbers as text and details as stored.
- `document`: the `plan-document.v1` those rows must give a reader who is shown notes.
- `carried`: what each piece's row holds that no document that travels may hold.
- `unfit`: each known value the document could not hold. A note that does not fit is named without its words.
- `decisions`, in the two written last: what the answer says of each stored value the document does not carry as
  stored, by piece id, kind and field, and never by value (the contract's 1.8 and 3.4).

The first four are kept as they were first written, because Studio's own tests hold them. Since they were written, a
group of text the document cannot hold travels under an opaque id made from the plan's id and the text, and the answer
gained its report. Of the four, only `odd-values.json` gives a different document now: four of its pieces carry such an
id. `odd-values.report.json` has, for one plan id, the id each of those four groups travels under and the report the
answer gives; the other three are given as written, with an empty report.

Plans saved as a document (from slice S2), whose notes a reader by link is not shown:

| File | What it is |
| --- | --- |
| `held-member.json` | A table with four chairs, and a stack of five chairs whose third member (the fourth chair up) holds a note. |
| `held-base.json` | A dining table that holds a note, with four chairs, and a stack of three chairs whose base holds a note. |

Each holds `room`, `plan`, the `document` as a reader shown notes receives it, the same as a reader by link receives
it (`asLink`), and the ids of the pieces and stack members that hold a note, in the order of the document
(`heldForLink`).

`document`, `carried`, `unfit`, `decisions`, `asLink` and the opaque ids were written from a description of each plan,
the ids by the contract's rule worked out apart from the function under test, and not by the functions they test.
