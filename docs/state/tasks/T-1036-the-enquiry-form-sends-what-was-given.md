# T-1036: the public enquiry form sends what the visitor gave

- Status: Built and checked. The owner saw the form before and after, with every new sentence, and said yes on 24 December 2026.
  How it looks is a change of its own, after this one.
- Impact: 1 (a wrong enquiry reaches the hall). Effort: one form and four small repairs. Dependencies: T-958, which is live.
  Web, two sentences in the shared types, and the confirmation email: no database change, no route.
- Source: faults already on the project's own list, each read again on the current code before it was taken up. Built in cloud
  sessions as [T-1041](T-1041-small-fixes-from-cloud-sessions.md) describes, read whole here, and by a second reader.

## What was wrong

The form on the public home page said things nobody had told it. It opened on "Wedding" and 100 guests, so somebody who typed only
an email address asked the hall for a wedding for 100. "2e2" guests were sent as 2. "Ask about this room" forgot the room. A Craft's
introduction asked for a wedding. A number changed after Send stood above "Enquiry sent", though the hall had the old one. Nothing in
the code, the commits or the decision records says that the wedding for 100 was put there on purpose.

## What changed

**The form** (`pages/fresh/FreshEnquiry.tsx`, `enquiry-fit.ts`)
- No occasion is pressed and the guest field is empty until the visitor gives one. An occasion pressed again comes off. Only the email
  is required; Send, Copy, the telephone and the privacy line are there whatever the fields hold.
- The subject and the letter say what is known and name what is open ("guest numbers and date still open").
- A guest count is a whole number from 2 to 999, or Send says so beside the field, as it does of the date. It is never turned into
  another number. The sentence beside a field moves no other field.
- "Ask about this room" on `/fresh` brings the room into the form, where it can be taken off and put back. The letter says "We'd like
  to ask about the Saloon.", and the enquiry is filed under that room. The keyboard goes to it.
- With a Craft from the quiz the letter asks for the introduction, and speaks of an event only when one is given.
- From the press of Send the page shows what was sent. What is changed later stays in the fields and is said not to have been sent.
- "Copy the enquiry" says when the browser refused. The privacy page opens in a tab of its own, so that nothing typed is lost.

**Beside it**
- Room photographs and the pricing page's cards stay as they are under the mouse.
- The notes on figures and rates write their date as "9 July 2026".
- A legal page prints dark on white from the dark theme too.
- Styles and words that nothing used are gone.
- The confirmation email to somebody who gave only an address said "Here is what you told us:" and listed nothing. With no room, no
  occasion, no date and no number that line and the list are left out, and the next sentence begins "If you would like to add to it".

## Decided

- What nobody gave is neither sent nor shown as given, also where an example would have looked fuller.
- A room asked about and the room of a plan somebody was sent are one idea with two ways in, and one place in the form. The letter
  says which it was.
- The form does not say who will receive an email. The hall's own acknowledgement goes to one address at most once a day, so a line
  about it would not be true of every enquiry.

## Left as it is, and known

- On `/fresh`, on a wide screen, the heading "Ask about a date" ends half under the page's header after a jump to the form, before
  this change as after it.
- `FreshWalk.tsx`, which no page draws, stays: two tests still read it.

## Checked

- In a browser at 320, 390 and 1440 pixels wide, by pointer and by keyboard alone: with nothing given but an email, with everything
  given, a refusal, no answer, a change while the enquiry was on its way, a room asked about, a Craft, Copy refused, and the privacy
  page. Every enquiry was answered on the same computer; none was sent to the hall.
- 51 mistakes were planted one at a time: in the form, the letter, the page round it and the small repairs. The tests that came with
  the change caught 42. Eight more, five of them named by the second reader, are caught by tests written since. The last changes
  nothing anybody can see.
- On rented machines: the whole web suite 23,775 tests, the shared types' 4,807 and the repository's guard tests 114 all pass, the
  changed tests three times at once (304 each time), and the 75 browser cases that open the public pages. The types check first found
  one mistake, in a test of this change; it was mended.
- Asked for after the first look: the sentence beside the guests pushed the date 192 pixels to the right on a wide screen. The date
  now stays where it is at seven widths from 320 to 1440, with either sentence or both, and a browser case fails without the mend.
  After that mend the types, the changed tests, the types suite, the guards and the 75 browser cases ran again and pass.
- The tour prints the same note on the figures, so four of its stored pictures were recorded again. Each was laid over the old one:
  only the date differs.
- The email was looked at with an address alone and with everything given, at the width of a phone and of a desktop.
- Not tried: a real phone, a screen reader, or an enquiry sent through the live site.
