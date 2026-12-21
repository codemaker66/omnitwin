# T-955: sending a plan to the venue sends what was typed and says what was sent

- Status: built on its branch; not yet in a pull request.
- Impact: 4. Effort: 1 day. Dependencies: none. One file, `GuestEnquiryModal.tsx`, and its tests.
- Source: findings of the December 2026 review of the planner, taken by goal 22 (T-923) as its batch "sending a plan
  to the venue". The form a visitor sends a plan with could send a guest count other than the one typed, could name
  on its thank-you an address the venue never got, and showed one person's contact details to the next person in the
  same tab. A Send that never answered held the form with no end.

## What has changed

- **The guest count.** A text field that reads whole digits only. "1e2", "100.5", "about 100", "-5" and "1,200" are
  held at Send with "Enter a whole number, such as 120." beside the field, which takes the focus; over 10,000 it says
  "Enter a number up to 10,000.". The sentence is brought into view, which on a laptop's short window would otherwise
  sit below what scrolls, and the field's edge is marked. Before, a number field sent "1e2" as 1 and "100.5" as 100,
  and dropped words without saying so. "0012" was already sent as 12, and still is.
- **What the thank-you says.** It names the address that was sent and the layout as it stood when Send was pressed,
  never the fields as they are when the answer comes. The fields are held while the enquiry is on its way, and stay
  readable.
- **Contact details.** The name, email and phone given with a Send fill the next Send of the same plan only. Before,
  they filled every plan's form in the tab, so a second person at a shared screen saw the first one's details. The
  prefill itself was asked for in an earlier planner review (planner-qol E-08) and is kept within its plan. The one
  key an earlier build kept the last sender's details under, for every plan in the tab, is removed when the form
  opens; nothing read it any more.
- **A Send with no answer.** The form waits 15 seconds ("Please wait, 15 seconds at most." under the title, Close
  held), then says "We have not heard back, so your layout may or may not have arrived. Nothing you typed is lost.
  Check your connection and send it again, and the team may then get it twice. Or ring the venue." Where the venue
  publishes a telephone number, the last sentence gives it, to ring: "Or ring the venue on +44 141 552 2418." for
  Trades Hall. The fields and Close are free again and the button reads "Send it again". The request is never
  cancelled: an answer that comes later still shows the thank-you, also in a form put away and opened again, and the
  screen that opened the form is told. A form opened again says what became of the plan's earlier Sends in this tab
  before anything else can be sent.
- **What counts as a refusal.** Only an answer in the 400s, which the API gives before it stores anything; the form
  then says only the API's reason (for example the hourly limit). Anything else may have arrived and is treated as
  no answer: a dropped connection, a server error, an answer that cannot be read, and an answer cut off part way,
  which the browser reports as a plain network error after the enquiry was stored. Before, an error nobody had
  listed counted as a refusal, so a stored enquiry could be reported as refused and the next press send it twice
  without a word.
- **A refusal that comes late.** It reaches the form open on that plan, even one put away and opened again, which
  then says "The layout you sent before did not reach the venue:" with the reason, stops saying it may have arrived,
  and offers a first Send again. With no form open, the next one to open says it, until another is sent. Before, it
  reached only the form that had sent it, which was gone, so the form open went on saying "may or may not have
  arrived" and the next one said nothing.
- **Heard as well as seen.** What a form opened again says of earlier Sends describes the dialog, so a screen reader
  hears it as the form opens, and describes Send, so it is heard again there before a second enquiry can be sent.
  What a Send came to is said once: by focus, named by its own words, where holding the fields dropped the focus and
  it is taken there; as an alert where focus stays where the person put it. The guest count's sentence is the
  field's description, read as focus moves to it, and an alert only when Send was pressed from the field itself.
  Before, both were alerts that then took focus, which a screen reader can read twice.
- **Who is emailed, said before Send.** "Your details are shared only with the {venue} events team. They get an email
  when you send. You get one too, to say it arrived, at most once a day." This is what the public enquiries route
  does: each of the venue's sales, manager and hallkeeper users is emailed (or the venue's fallback address), and the
  sender's acknowledgement goes at most once in 24 hours to one address.
- **The event type** opens with the planner's own answer where the two lists agree (wedding, corporate). It can be
  changed, and a choice made in the form is kept with the draft.
- **The thank-you's links** are the shared view-only link actions, which list the plan's working links with a Stop
  beside each: at the limit of five, "Stop one below" now has something below. It also says "To change anything, send
  it again and say what is different."
- **A way out that stays in reach.** A Close in the header, 44 pixels square. Send, and the sentence on who it emails,
  sit below the fields and never scroll away, with what the last Send came to just above them; on the thank-you,
  "Back to layout" does the same. Name and phone stand one above the other on a narrow card. The email field and the
  thank-you's address are drawn exactly as typed: the typeface's alternates drew "1366x641" as "1366×641".
- **Words that can be read.** The small words (the layout summary, "No account needed.", the sentence above Send,
  "recommended", what an empty field asks for) were drawn at 25 to 45 per cent white, under 4.5:1. They are now at 4.5:1
  or more in the form and on the thank-you, measured in Chromium against the pixels behind them.

## Decisions

- The API has no key that tells a second enquiry from the first, so the form never sends again by itself and says,
  when it has not heard back, that a second Send may reach the team twice. Keyed sends belong to the Studio send
  screen.
- The planner's "something else" is not carried into the form, which offers more exact kinds to choose from.
- The view-only link's own sentences that mention a PDF belong to the sharing batch and are unchanged here.
- The telephone number is the venue's own published one (its public profile in `@omnitwin/types`), read through the
  planner's existing check of which venue the plan belongs to. A venue that publishes none gets the sentence without
  a number; nothing is guessed.

## Checked

- On GitHub's hosted runners, on this commit: 103 cases in the form's two test files; 52 of them fail on the code
  before this change and all pass after it. 36 more test files pass: those that import the form or a screen that
  opens it, and the guards that read the whole web source. Lint and the web typecheck of `src` and `e2e` pass. The two
  files ran ten times beside three busy processes without a failure.
- Thirty-two planted faults were each caught, among them: the count read by its first digits, the thank-you reading
  the live field, the fields free while sending, the contact kept for every plan, no time limit, a late answer
  dropped, a dropped connection or an error nobody listed read as a refusal, a late refusal not told to the form open
  now or forgotten while the form was put away, the notice unheard as the form opens or at Send, what a Send came to
  or the guest count's sentence said twice or not at all, the sentence under the count left out of view, no number to
  ring, and an address drawn other than as typed.
- As drawn: a production build opened as a visitor in Chromium against the product's own API and a disposable
  database on the runner, before and after, at 1366 by 641 and 390 by 844, with the answer to a Send held back in the
  browser. The venue held one enquiry with the count and address as sent; the late answer showed the thank-you; at the
  limit of five links the thank-you listed five with Stop; the next plan's form opened empty; "1e2" was held, with its
  sentence in the window. An enquiry that arrived while the form was put away was said when it opened again. With the
  API's own hourly limit used up for the browser's address, a refusal that came after the form was put away and
  opened again was said in that form, and one that came while it was put away was said at the next opening; the venue
  held only the enquiry that arrived. At each of these states what a screen reader is given was read from the page:
  each piece of news once, and the notice of earlier Sends both as the form opens and at Send.

## Open

- On master since #665 the enquiry route answers a full database pool with 503 `DB_POOL_FULL` or `DB_UNREACHABLE`
  before anything is stored. The form reads every 5xx as "may or may not have arrived": true, but more cautious than
  it need be for those two codes.
- The view-only link actions, shared with the Share lens, still offer "Try again" at the limit of five, keep the
  limit's sentence on screen after a link is stopped, say twice that stopping is immediate, and after an hourly limit
  mention a PDF this screen does not offer. They belong to the sharing batch.
- Two Sends in flight at once: if the first arrives and its thank-you is showing when the second is refused, the
  refusal is not shown there, and a reload no longer knows the second may have gone. A late answer shown in a form
  opened from another of the planner's screens tells only the screen the Send came from that it arrived.
  If the first arrives while the form is put away and the second is then refused, the form opened again shows the
  refusal alone: it says the layout did not reach the venue when the first one did. A third Send at worst, never a
  lost enquiry.
- The enquiry route keeps, but emails nobody about, a Send made under 3 seconds after its form opened. A form filled
  by the browser and sent at once could meet that, and the sentence above Send would then be untrue. That threshold
  is the API's to decide, not this form's.
- The browser suites (`e2e`) were typechecked, not run, on this branch; the pull request's own checks run them.
