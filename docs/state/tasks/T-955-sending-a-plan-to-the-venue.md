# T-955: sending a plan to the venue sends what was typed and says what was sent

- Status: in pull request #698, with a second commit answering its first review; not merged.
- Impact: 4. Effort: 1 day. Dependencies: none. One file, `GuestEnquiryModal.tsx`, and its tests.
- Source: findings of the December 2026 review of the planner, taken by goal 22 (T-923) as its batch "sending a plan
  to the venue". The form a visitor sends a plan with could send a guest count other than the one typed, could name
  on its thank-you an address the venue never got, and showed one person's contact details to the next person in the
  same tab. A Send that never answered held the form with no end.

## What has changed

- **The guest count.** A text field that reads whole digits only. "1e2", "100.5", "about 100", "-5" and "1,200" are
  held at Send with "Enter a whole number, such as 120." beside the field, which takes the focus; over 10,000 it says
  "Enter a number up to 10,000.". The sentence is brought into view, which on a laptop's short window would otherwise
  sit below what scrolls, and the field's edge is marked. Before, the field was a number field: the browser refused
  "100.5", "-5" and words at Send in its own words, but it let exponent forms through, and "1e2" reached the venue
  as 1. "0012" was already sent as 12, and still is.
- **What the thank-you says.** It names the address that was sent and the layout as it stood when Send was pressed,
  never the fields as they are when the answer comes. The enquiry keeps no copy of the layout: the venue's team opens
  the plan itself, as last saved, and a guest's plan can be changed until the venue takes it into review. So the
  thank-you says "The team opens your layout as last saved, so changes you make later reach them too, until it is
  with them for review. If you change something, mention it when they reply", with ", or ring the venue on" and the
  number where the venue publishes one. Before, it said to send it again and say what was different, which was
  untrue and made a second enquiry.
- **Contact details.** Nothing of a sent enquiry is kept in the tab: once it has arrived, the next form on that plan,
  or on any other, opens empty. An unsent draft is kept under its plan's id until it is sent or the tab closes, so
  closing the form never loses what was typed. Before, the name, email and phone of the last Send filled every plan's
  form in the tab. The one key an earlier build kept them under is removed when the form opens.
- **The keyboard while it sends.** Send, the fields and Close are held, never switched off: a switched-off control
  that has the keyboard drops it to the page, as T-950 found for the planner's other Sends. Send says it is busy
  (`aria-busy`) and takes no press (`aria-disabled`), and keeps the name it was pressed by, so a screen reader hears
  "Sending your layout…" once, from the status beside it. The fields are read-only, and the event type's list, which
  has no read-only state, says it takes no choice and does not open. Close says it takes no press, with "Please wait,
  35 seconds at most." as its description. A second press, Enter in a held field, or a press in the moment between
  the answer and the page showing it sends nothing more. No fieldset is switched off, so the shared focus trap, which
  counts the fields of a switched-off fieldset as reachable, has nothing to swallow Tab on.
- **A Send with no answer.** The form waits 35 seconds ("Please wait, 35 seconds at most." under the title), then
  says "We have not heard back, so your layout may or may not have arrived. Nothing you typed is lost. Check your
  connection and send it again, and the team may then get it twice. Or ring the venue." Where the venue publishes a
  telephone number, the last sentence gives it, to ring: "Or ring the venue on +44 141 552 2418." for Trades Hall.
  The fields and Close are free again and the button reads "Send it again". The request is never cancelled: an
  answer that comes later still shows the thank-you, also in a form put away and opened again, and the screen that
  opened the form is told. A form opened again says what became of the plan's earlier Sends in this tab before
  anything else can be sent: one that arrived while it was put away is said to have arrived, "and {venue} will reply
  to the address you gave", without the address itself. One Send's answer says nothing of another's: a second Send
  still without an answer is still said to be so when the first one's answer comes.
- **What counts as a refusal.** Only an answer in the 400s, which the API gives before it stores anything. Anything
  else may have arrived and is treated as no answer: a dropped connection, a server error, an answer that cannot be
  read, and an answer cut off part way, which the browser reports as a plain network error after the enquiry was
  stored. Before, an error nobody had listed counted as a refusal, so a stored enquiry could be reported as refused
  and the next press send it twice without a word.
- **A refusal in the form's own words.** The route's codes are said in words a person can act on, never the API's
  own ("Validation failed", "Configuration not found", "Too many requests"). Each begins "Your layout was not sent.":
  - the hourly limit (`RATE_LIMITED`): "Enquiries from one internet connection are limited each hour, and this
    connection has reached the limit. Nothing you typed is lost. You can send it again when the limit clears, at most
    an hour from now, or ring the venue";
  - a field the route could not take (`VALIDATION_ERROR`, whose details name it): "The venue's system could not take
    the event date. Check it and send again.", naming each field it gave;
  - a plan or venue it takes no enquiries for (`NOT_FOUND`): "The venue is not taking enquiries for this plan. Ring
    the venue";
  - anything else, or a refusal naming no field of the form: "The venue's system did not accept it. Ring the venue".
  The venue's number follows "ring the venue" where it publishes one.
- **A refusal that comes late.** It reaches the form open on that plan, even one put away and opened again, which
  then says "The layout you sent before did not reach the venue." with the reason, stops saying it may have arrived,
  and offers a first Send again. With no form open, the next one to open says it, until another is sent. Before, it
  reached only the form that had sent it, which was gone, so the form open went on saying "may or may not have
  arrived" and the next one said nothing.
- **Heard once.** What a form opened again says of earlier Sends describes the dialog, so a screen reader hears it
  as the form opens, and describes Send, so it is heard again there before a second enquiry can be sent. What a Send
  came to is an alert, since the keyboard stays where the person put it; where focus had left the form (a click on
  the page behind it), it takes the focus instead, named by its own words. The guest count's sentence and the
  message's length are each their field's description, read as focus moves there, and an alert only when Send was
  pressed with focus already in that field. Before, the message's length was an alert that then took focus to a
  field it described, which a screen reader can read twice. The thank-you's status is in the page, empty, from the
  moment the form opens, since one put into the page already holding its words is not reliably read out.
- **Who is emailed, said before Send.** "Your details are shared only with the {venue} events team. They get an email
  when you send. You get one too, to say it arrived, at most once a day." This is what the public enquiries route
  does: each of the venue's sales, manager and hallkeeper users is emailed (or the venue's fallback address), and the
  sender's acknowledgement goes at most once in 24 hours to one address.
- **The event type** opens with the planner's own answer where the two lists agree (wedding, corporate). It can be
  changed, and a choice made in the form is kept with the draft.
- **The thank-you's links** are the shared view-only link actions, which list the plan's working links with a Stop
  beside each: at the limit of five, "Stop one below" now has something below.
- **A way out that stays in reach.** A Close in the header, 44 pixels square. Send, and the sentence on who it emails,
  sit below the fields and never scroll away, with what the last Send came to just above them; on the thank-you,
  "Back to layout" does the same. Name and phone stand one above the other on a narrow card. The email field and the
  thank-you's address are drawn exactly as typed: the typeface's alternates drew "1366x641" as "1366×641".
- **Words that can be read.** The small words (the layout summary, "No account needed.", the sentence above Send,
  "recommended", what an empty field asks for) were drawn at 25 to 45 per cent white, under 4.5:1. They are now at 4.5:1
  or more in the form and on the thank-you, measured in Chromium against the pixels behind them.

## Decisions

- **35 seconds, past the API's own limit.** Once a request has reached the API, it is answered, or its connection
  dropped, within the socket's 30 seconds of silence (`SOCKET_IDLE_TIMEOUT_MS`); the 20-second deadline for waiting
  on the database (`db/connection-wait.ts`) falls inside that. A shorter wait offered "send it again" for an enquiry the API was still
  storing, so in the very minute the system is slowest the venue's desk got a second enquiry and the person a
  doubtful message and a decision to make. In the usual case the answer comes in under a second and the wait is not
  seen. In a busy minute, up to 35 seconds of "Sending your layout…", with the time stated and the keyboard where it
  was, ends in a definite answer: sent, or not sent and why. That is the lighter load for a tired person than a
  "may or may not have arrived" at 15 seconds, and for the team than a duplicate. The limit is now met only where
  the connection itself has stalled, or the request was slow to reach the API, and there "may or may not have
  arrived" is the truth; an answer that comes after it is still shown.
- **Nothing of a sent enquiry is kept.** planner-qol E-08 found that a stray click or Escape threw away everything
  typed; its fix kept the draft, which still holds, and also started the next Send from the last sender's name,
  email and phone. That second part is narrowed away: on a shared screen the next person at a plan can be someone
  else, and once an enquiry has arrived nothing in this form needs its sender's details again (the thank-you
  says how to tell the team of a change, which is not by sending again). The fields still ask the browser to offer a
  person their own saved details (`autocomplete`). What the tab keeps, under `venviewer.enquiry-draft.<plan>` and
  `venviewer.enquiry-sends.<plan>` in session storage, for the tab's life at most: an unsent draft, until it is sent;
  how many Sends are unanswered; why one was refused while the form was away (a kind, none of the person's words);
  and that one arrived while the form was put away, until the next Send of that plan. No address, name or phone is
  kept once an enquiry has arrived, not even to say where the reply will go.
- **The hourly limit's wait is not given in minutes.** The rate limit computes the wait, but the answer that reaches
  the browser carries none: the API's error normaliser passes a limit's body on as `{ error, code }` only, and its
  `Retry-After` header is not among the headers the API lets another site's page read. The form says the limit is
  per hour and that it can be sent again when the limit clears, at most an hour from now, which is true of the
  route's fixed hourly window, and gives the venue's number. Giving the wait itself needs the API to expose
  `Retry-After` (Open).
- The API has no key that tells a second enquiry from the first, so the form never sends again by itself and says,
  when it has not heard back, that a second Send may reach the team twice. Keyed sends belong to the Studio send
  screen.
- The planner's "something else" is not carried into the form, which offers more exact kinds to choose from.
- The view-only link's own sentences that mention a PDF belong to the sharing batch and are unchanged here.
- The telephone number is the venue's own published one (its public profile in `@omnitwin/types`), read through the
  planner's existing check of which venue the plan belongs to. A venue that publishes none gets the sentences without
  a number; nothing is guessed.
- The shared focus trap (`use-focus-trap.ts`) is unchanged: nothing in this form is switched off any more.

## Checked

- On GitHub's hosted runners, on this pull request's final code: 124 cases in the form's two test files, all passing.
  Of the cases the second commit adds or changes, 43 fail on the code the pull request first proposed, each on the
  behaviour it names; 77 of the 124 fail on master's code. 36 more test files pass: those that import the form or a
  screen that opens it, and the guards that read the whole web source. Lint and the web typecheck of `src` and `e2e`
  pass. The two files ran ten times beside three busy processes without a failure.
- Fifty-four planted faults were each caught, among them: Send, the fields or Close switched off while sending; Send
  renamed while it works; a second press let through while held, or in the moment between the answer and the page
  showing it; the event type's list free while held; the hourly limit, a refused field or an unknown plan said as any
  refusal, or a refusal not said to be unsent; the wait at 15 or 30 seconds; the old advice back on the thank-you;
  the message's length said twice or not at all; contact details, or the address of an enquiry that arrived while
  the form was away, kept in the tab; one answer clearing another Send's "may have arrived"; the thank-you's status
  put into the page already holding its words; and the earlier ones, from the count read by its first digits to a
  dropped connection read as a refusal.
- As drawn: production builds of the final code and of the pull request's first commit, opened as a visitor in
  Chromium against the product's own API and a disposable database on the runner, at 1366 by 641 and 390 by 844, with
  where the keyboard is and what a screen reader is given read from Chromium's own accessibility tree. While the
  layout was sending, the keyboard stayed on Send, which kept its name and said it was busy and took no press, and
  Tab went round to Close; before, the keyboard fell to the page and Tab did nothing. Enter in the guest count left
  the keyboard there, the field read-only. The form waited 35 seconds; an answer held back for 25 seconds showed the
  layout sent, where the first commit had offered to send it again at 15. The API's own refusals, a date it could
  not take, a plan it takes no enquiries for, and its hourly limit, were said in the form's words with the venue's
  number; the hourly limit's answer reached the page with no wait in its body, and its `Retry-After` header was not
  among those the page may read. The thank-you said the team opens the layout as last saved. Once it was closed the
  tab kept nothing of the sender, and the same plan's form opened empty. The message's length and every other piece
  of news reached a screen reader once. Every painted word read 4.5:1 or more; "Sending your layout…" on Send reads
  6.53:1.

## Open

- The hourly limit's wait in minutes: the API would need to list `Retry-After` among the headers another site's page
  may read, or keep `retryAfterSeconds` in the limit's body, and the web client to keep it on its error. Then "within
  the hour" can become the wait itself.
- On master since #665 the enquiry route answers a full database pool with 503 `DB_POOL_FULL` or `DB_UNREACHABLE`
  before anything is stored. The form reads every 5xx as "may or may not have arrived": true, but more cautious than
  it need be for those two codes.
- The view-only link actions, shared with the Share lens, still offer "Try again" at the limit of five, keep the
  limit's sentence on screen after a link is stopped, say twice that stopping is immediate, and after an hourly limit
  mention a PDF this screen does not offer. They belong to the sharing batch.
- Two Sends in flight at once: if the first arrives and its thank-you is showing when the second is refused, the
  refusal is not shown there or later (nothing was sent, so nothing is lost); if the second gets no answer, it is not
  shown there, and the next opening says it may have arrived. A late answer shown in a form opened from another of
  the planner's screens tells only the screen the Send came from that it arrived.
  If the first arrives while the form is put away and the second is then refused, the form opened again shows the
  refusal alone: it says the layout did not reach the venue when the first one did. A third Send at worst, never a
  lost enquiry.
- The enquiry route keeps, but emails nobody about, a Send made under 3 seconds after its form opened. A form filled
  by the browser and sent at once could meet that, and the sentence above Send would then be untrue. That threshold
  is the API's to decide, not this form's.
- The browser suites (`e2e`) were typechecked, not run, on this branch; the pull request's own checks run them.
