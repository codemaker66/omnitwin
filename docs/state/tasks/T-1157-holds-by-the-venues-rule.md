# T-1157: place a hold in three presses, its dates filled in from the venue's rule

- Status: In progress
- One table, migration 0131. No setting to change: every venue starts without a rule.
- Impact: 4. Effort: two days. Dependencies: T-1116 (the venue's rule for confirming), whose section of Venue settings it shares.
- Source: job 4 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): place a
  provisional hold.

## What changes

Holding a date for an enquiry took three presses and three fields: the date by which the client decides, what is done next, and
when that is due. Whoever placed it worked the dates out from what the venue always does, and two people could do it differently.

- **A venue can say what a new hold gets**: how many days a client has to decide, at what time of day that ends, what is done next,
  how many days before the decision, and whether a date on a weekend is the Friday before instead. Its administrators and managers
  set it in Venue settings, under Holds, which says with real dates what a hold placed today would get, before it is saved.
- **The hold's form opens with the three filled in**, for one from an enquiry and for one written straight into the Diary. They can
  be read and changed, and one line says where they come from. What is saved is what the form shows.
- **The dates make sense by themselves.** They are never later than the day before the event, never in the past, and the next step
  is never after the decision. Where the event is so near that the rule gives no such date, the field stays empty and the line says why.
  They follow the event's start while nobody has touched them.
- **The button is always in view.** A new booking's buttons stand at the bottom edge of its form, with the dates that will be kept
  in one line above them. The order of the fields is as it was.
- **Whoever may set the rule is told once that there can be one**, in the form, with the way to it. Nobody else is.
- **Job 4 is walked** ([the journeys](T-940-the-journeys.md)): the enquiry, Hold a date in the Diary, Hold the date; nothing typed;
  read back by a second member of staff.

## What stays as it is

- **A venue that has set no rule places a hold as it did.** The migration writes no rule for any venue, and the form asks for the three
  fields as before.
- **Every hold keeps the dates it has.** The migration reads and changes no booking. Setting a rule, changing it or turning it off
  changes no hold: only a new form reads it.
- Moving a hold, extending it, and changing one that is there already are as they were, and so is who may write the Diary.
- A viewing asks for none of it.

## What is kept about people

One new table, and no new column on an older one. A venue that has never set a rule has nothing in it.

| Column | Whom it can name | What an erasure does |
|---|---|---|
| `venue_hold_rules.next_step` | nobody, by what it is for: the venue's own words for every new hold, up to 200 characters. The form says to name no client, and refuses a card number | stays. A client's name typed there by mistake is taken out by hand, in Venue settings and on the holds placed by it since ([erasure requests](../../operations/erasure-requests.md)) |
| `venue_hold_rules.changed_by` | the administrator or manager who set the rule last, by the id of their account | stays, as with the rule for confirming. The page reads the name from the account |

The words on a hold are the booking's own next action, kept and erased as before.

## Rules

- Nothing lapses or is released by a clock, and nothing is sent to the client. A named person presses.
- No number of ours stands in the venue's form. What we would suggest is written beside a field as an example.
- Days are counted by the venue's calendar on its own clock, so the time of day stays the same across a clock change.
- What a person has changed is theirs: a rule that comes late, or an event that moves, leaves it alone.
- A save made over a rule that a colleague changed meanwhile is refused and shows theirs. Two pressed at once: one is kept.
- How it works inside: [the Diary](../../engineering/diary.md).

## Going back

By a new change that keeps migration 0131 and its table, with what was written in it. The form then asks for the three fields again, and
every hold placed by the rule keeps its dates. The site and the API go live some minutes apart: a newer page beside an older API shows
the form as it was, and says in Venue settings that the rule could not be loaded; an older page never asks for it.

## Proof

- The dates, as a table of real days: `hold-rule.test.ts` in the shared types.
- On a real database: `hold-rule-postgres.test.ts`, `hold-rule-table-postgres.test.ts`. The migration's own words, for a database that
  has it already: `hold-rule-migration.test.ts`.
- On the pages: `HoldRuleSettings.test.tsx`, `hold-rule-format.test.ts`, `useHoldRule.test.tsx`, `BookingDrawer.hold-rule.test.tsx`,
  `DiaryBoardPage.test.tsx`, `VenueSettings.test.tsx`.
- In a browser: the journey of job 4, and in `enquiries-hand-offs.spec.ts` a hold placed at three sizes, the smallest 320 by 568:
  the button in view as the form opens, a refusal in view beside it, and no field with the keyboard under it.

## Open

- A booking of interest that is made provisional later asks for its dates by hand: that form does not read the rule.
- The venue's own numbers are the venue's to give.
