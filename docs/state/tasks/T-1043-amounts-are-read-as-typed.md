# T-1043: amounts are read as they are typed, and a new deal pressed twice is one deal

- Status: In review.
- Impact: 4. Effort: two days. Dependencies: T-1011 (it stands on that change).
- Source: a review of the venue's money desks, and the venue owner's rule for commas in amounts.

## What it does

**Commas**

- Every money box in the office and in the event brief reads a thousands comma: "2,800" is two thousand eight hundred. A
  comma before one or two last digits ("42,50") is refused and never read as thousands. So is more money than can be
  kept, with the most there can be: a million pounds, and £9,999,999.99 for an event's budget.
- What is refused is marked on the box itself, with the reason beside it, when the person leaves the box or presses the
  button. For a deal's value the reason stands under the form's buttons. The mark goes as soon as the amount is changed.
  This holds for a deal's value, who won and what they asked, a rate on the price list, another venue's prices, a
  quote's lines, a deposit, the older admin panel's rates and an event's budget. On the price list the reason stood only at the foot of a long form, where the button cannot be
  pressed; the foot now points to the price.
- The older admin panel's rate box was a number field, which the browser empties or misreads when a comma is typed. It
  is a text box now, read as the others are.

**A new deal is opened once**

- The page gives a new deal its own id before it is sent. The same id sent again is answered with the deal that was
  opened, and no second one is made, also when both presses arrive together. An id that belongs to another venue's deal
  or to a removed one is refused, and says no more than that.
- When no answer comes, the page says that the deal may have been opened and that pressing again is safe. What was typed
  since that the opened deal does not hold is named in a notice that stays until it is closed.
- The form stays while its press is out. If somebody closes it all the same, a notice says what became of the deal, and a
  second form opened meanwhile keeps what is typed in it.
- On a desk the form's date box lay over the edge of the guests box. Each has its own room now.
- An older page sends no id and works as before. An older API ignores the id, so a second press there can still open a
  second deal: only for the minutes between the two going live.

**A first version is held to what it was written for**

- Before a proposal has a version, the composer now checks the event as it does for later ones. If the guest count, the
  date or the room changes while the first quote is written, the save is refused, the words stay, and the page says what
  changed. Before, a quote worked out for 100 guests could be saved as a proposal for 120.
- The page says it from the moment the words were begun, also after leaving them and coming back, and also when an AI
  draft takes the message's place: the quote's lines are still the ones worked out before.

**Two charges for one date**

- When two rates for particular dates stand together in an everyday rate's place (a hall hire and a piper on Hogmanay),
  a template now adds both, as the estimate charges both and the price list offers both. It used to add the first and
  leave the other out. The sentence that says so names both, also when one rate was entered twice by mistake: both lines
  stand in the quote, where one can be taken off.

**A deal's latest quote**

- A proposal's quote is written just before the version that carries it. One whose save never finished is no longer
  offered as the deal's latest figure.

**Half pennies and pounds**

- A price raised or lowered by a percentage can land exactly on a half penny. The venue's rule is the even penny, but
  the computer's own fractions hid the tie. The estimate and the price list now round through one function, so £1.15
  with 10 percent more is £1.26 on both. This settles what T-927 and T-928 left open: the rule is unchanged, and it is
  now kept.
- Quotes, proposals, contracts and deposits that are already stored keep their figures. Nothing is worked out again.
- A deal kept in another currency names that currency where its value is typed. A lost deal's figure is asked for in
  pounds and kept in pounds, whatever the deal is kept in. The pricing advice makes no suggestion for a rate in another
  currency, because a suggestion is taken up in pounds.

## Compatibility

- No migration. The check before a first version answers `basedOn: 0`; an older page never asks for it. A newer page on
  an older API is told that there is no version yet, says it could not check, and saves as before.
- For the minutes between the page and the API going live, the estimate and the price list can differ by a penny a head where a
  price lands exactly on a half penny.

## Open

- A rate a colleague changed since the price list was read is still replaced unseen.
- An existing deal in another currency can be put right in that currency only. Nothing in the office moves it to pounds.
- Figures of lost deals recorded before this keep the currency they were recorded under.
- An amount between a million pounds and £9,999,999.99 is read by the page and refused by the server, in the server's
  words.
