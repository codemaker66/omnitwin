# T-1074: a colleague's newer price is never written over unseen, and the sales desks leave nothing out

- Status: In review, in the pull request that adds this file. No database change.
- Impact: 3. Effort: one day. Dependencies: none.
- Source: points of the December 2026 review, each read again on master before any change, taken by goal 23
  ([T-924](T-924-the-house-behind-the-room.md)).

## What was wrong

- **A price was written over unseen.** The price list is read, then a rate is changed some minutes later. When a colleague had
  saved another price in between, the second save replaced it, and neither person was told.
- **An old open follow-up dropped off its deal.** The deal showed the newest hundred follow-ups, done ones among them. An open
  one older than those was on no list of the deal.
- **"Coming up" on the Clients desk stayed on yesterday** when the page stood open over midnight. A page left open is how the
  desk is used.
- **A draft proposal was called "v0"** in the Clients list, and a deal showed a proposal's newest saved version with nothing to
  say that the client has an earlier one.
- **An event's hours could be set against its own bookings.** `PATCH /events/:id` kept them, and the next change in the Diary
  put the old ones back without a word.
- **The list of client accounts stopped at 500 people** across all of them, in no order, so an account could look shorter than it
  is. It read 500 lines of the log beside that, which no screen shows.
- **A billing record sent whole could lose its references**: one that was left out was taken for one to clear.
- Two comments in the schema described a billing gate and a webhook that were never built.

## What changed

- A change to a rate goes with what the page showed of it (`seen`): the fields it changes and what each is read with, a price with
  how it is charged, one end of a time or of a period with the other. The API holds the rate while it compares. What a colleague
  has changed since is refused with 409 `PRICING_RULE_CHANGED_SINCE_SEEN` and shown, and nothing is written.
  - The form keeps what was typed. A field that both changed has the saved value beside it, and any other that stood in the way
    is said in words. A second press saves over what has by then been seen.
  - A least number of guests and one of hours are held apart, so neither is ever read as the other. One typed for a way of
    charging that a colleague has changed since is left out, and the desk says so with the number: in the refusal, or in the form
    where the price list was read again before anything was refused.
  - The same value set by both is no quarrel. Nor is a colleague's change to something this change says nothing of: a new name
    beside a new price. A colleague's other end of a time or of a period stays theirs, unless the two no longer go together.
  - Both places that change a rate do this, the Pricing desk and the venue's panel. A page opened before this sends no `seen` and
    is served as it was; an API from before passes over it.
  - A rate retired meanwhile is called that: "This rate is no longer on the price list, so nothing was saved."
- A deal shows every open follow-up, however old. The API's answer also holds the newest hundred of those done or cancelled,
  which no screen lists.
- The Clients desk asks again when the venue's day turns. What is on the screen stands until the new lists come, and if they do
  not.
- A draft has no version number, and a deal says "version 3, the client was sent version 2" where the two differ.
- An event's hours that its live bookings contradict are refused (409 `EVENT_TIMES_FOLLOW_DIARY`), with the Diary's own.
- The list of client accounts holds the newest 200 accounts, each with all of its people, projects and subscriptions. The log's
  lines are left out; the answer keeps its shape for a page opened before this.
- A billing record sent whole has to name every reference.

Described in [the Pricing desk](../../engineering/pricing-desk.md) and [the bind](../../engineering/the-bind.md).

## Held by

- Types: `pricing.test.ts` ("what a change to a rule says it saw"), `onboarding-seen.test.ts`.
- On PostgreSQL: `pricing-desk-postgres` ("a change held to what was seen of the rate", with two prices sent at the same moment),
  `opportunities-postgres`, `booking-event-bind-postgres`, `onboarding-postgres`.
- The pages: `PricingKeptWords` ("a rate a colleague has changed since the list was read", with five cases on a least number of
  guests or of hours, and "over a rate that a colleague has charged another way before the desk was opened again"), `PricingDesk`, `AdminPanel`, `ClientsDesk`, `PipelineDesk`.

## Going back

A revert of this change alone, at any time. It stores nothing that an older version cannot read.

## Open

- A least number of guests or of hours that a colleague changes under a new price is not named: the change says what it saw of the
  price and of how it is charged.
- Retiring a rate, and bringing one back, do not ask what was seen of it.
- A rate's guest bands and its adjustments by day and season are changed on no page, so nothing holds them.
