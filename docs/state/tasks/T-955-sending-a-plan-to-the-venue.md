# T-955: sending a plan to the venue sends what was typed and says what was sent

- Status: in two parts. Part one is done:
  [#698](https://github.com/codemaker66/omnitwin/pull/698) merged on 21 December 2026 at 21:54 UTC (master
  df26d1cf5) and is live on production, where a read-only check passed the same night: a guest count of "1e2" was
  held with "Enter a whole number, such as 120." and nothing was sent. Part two is the follow-up change that carries
  this version of the record; "The two parts" below says what each does.
- Impact: 4. Effort: 1 day. Dependencies: none. One file, `GuestEnquiryModal.tsx`, and its tests.
- Source: findings of the December 2026 review of the planner, taken by goal 22 (T-923) as its batch "sending a plan
  to the venue". The form a visitor sends a plan with could send a guest count other than the one typed, could name
  on its thank-you an address the venue never got, and showed one person's contact details to the next person in the
  same tab. A Send that never answered held the form with no end.

## The two parts

- **Part one, the merged #698.** The guest count reads whole digits only. The thank-you names the address and the
  layout that were sent. Contact details fill the next Send of the same plan only. A Send with no answer is let go
  after 15 seconds and said to be one that may or may not have arrived, only an answer in the 400s counts as a
  refusal, and a late answer reaches the form open on that plan or is said when it next opens. Before Send the form
  says who is emailed; the event type opens with the planner's own answer; the thank-you lists the plan's view-only
  links with Stop; Close sits in the header and Send stays in reach; the small words can be read.
- **Part two, the follow-up.** Against part one: the keyboard stays where it was while an enquiry is on its way,
  because nothing is switched off; the form waits 35 seconds, past the API's own limit, where part one waited 15; a
  refusal is said in the form's own words, with the hourly limit's wait where the refusal gives it, where part one
  showed the API's; the thank-you says that the team opens the layout as last saved, where part one's said to send it
  again; the message's length is heard once; what went with an enquiry is not kept once it has arrived, where part one
  kept its sender's name, email and phone for the plan's next Send; and that an enquiry has arrived is a standing
  fact, said by every form opened on the plan afterwards, with every sentence about a later Send speaking of that Send
  alone.

"What has changed" below describes the form with both parts in, and says in each item which part it came with. There,
"before" means before part one unless it names part one.

## What has changed

- **The guest count** (part one). A text field that reads whole digits only. "1e2", "100.5", "about 100", "-5" and
  "1,200" are held at Send with "Enter a whole number, such as 120." beside the field, which takes the focus; over
  10,000 it says "Enter a number up to 10,000.". The sentence is brought into view, which on a laptop's short window
  would otherwise sit below what scrolls, and the field's edge is marked. Before, the field was a number field: the
  browser refused "100.5", "-5" and words at Send in its own words, but it let exponent forms through, and "1e2"
  reached the venue as 1. "0012" was already sent as 12, and still is.
- **What the thank-you says** (naming what was sent, part one; its advice, and which of two Sends it names, part two).
  It names the address that was sent and the layout as it stood when Send was pressed, never the fields as they are
  when the answer comes; of two Sends that arrive, it names the later one made. The enquiry keeps no copy of the
  layout: the venue's team opens the plan itself, as last saved, and a guest's plan can be changed until the venue
  takes it into review. So the thank-you says "The team opens your layout as last saved, so changes you make later
  reach them too, until it is with them for review. If you change something, mention it when they reply", with ", or
  ring the venue on" and the number where the venue publishes one. Part one's thank-you said "To change anything, send
  it again and say what is different.", which was untrue and made a second enquiry.
- **Contact details** (within one plan, part one; removed on arrival, part two). Once an answer says an enquiry has
  arrived, the draft it was sent from is removed from the tab: nothing of what went fills the next form, on that plan
  or any other. If the draft was changed after that Send (the answer was late, and the form had given the fields
  back), it has not been sent: it is kept, as part one kept it, and is in the fields at the next opening. What is
  typed after an arrival, for another enquiry from the plan, is a draft again, kept until that one arrives. Until an
  arrival the draft is kept under its plan's id for the tab's life, so closing the form never loses what was typed: a
  draft never sent, one whose Send was refused, and one whose Send has had no answer, which may have arrived without
  the tab hearing (the page went before the answer came, the connection dropped, or the server answered with an
  error). Before part one, the name, email and phone of the last Send filled every plan's form in the tab; part one
  kept them, under the plan's own id, to fill that plan's next Send. The one key the build before part one kept them
  under, for every plan, is removed when the form opens. What part one's build stored in a tab that stays open across
  this change is not removed (Open).
- **The keyboard while it sends** (part two). Send, the fields and Close are held, never switched off: a switched-off
  control that has the keyboard drops it to the page, as T-950 found for the planner's other Sends, and as part one's
  form, which switched all three off, still did. Send says it is busy (`aria-busy`) and takes no press
  (`aria-disabled`), and keeps the name it was pressed by, so a screen reader hears "Sending your layout…" ("Sending
  another enquiry…" once one from the plan has arrived) once, from the status beside it. The fields are read-only, and
  the event type's list, which has no read-only state, says it takes no choice and does not open. Close says it takes
  no press, with "Please wait, 35 seconds at most." as its description. A second press, Enter in a held field, or a
  press in the moment between the answer and the page showing it sends nothing more. No fieldset is switched off, so
  the shared focus trap, which counts the fields of a switched-off fieldset as reachable, has nothing to swallow Tab
  on.
- **A Send with no answer** (part one; the 35 seconds, where part one waited 15, and "Send another" are part two's).
  The form waits 35 seconds ("Please wait, 35 seconds at most." under the title), then says "We have not heard back,
  so your layout may or may not have arrived. Nothing you typed is lost. Check your connection and send it again, and
  the team may then get it twice. Or ring the venue." Where the venue publishes a telephone number, the last sentence
  gives it, to ring: "Or ring the venue on +44 141 552 2418." for Trades Hall. The fields and Close are free again and
  the button reads "Send it again" ("Send another" once one has arrived). The request is never cancelled: an answer
  that comes later still shows the thank-you, also in a form put away and opened again, and the screen that opened the
  form is told. A form opened again says what became of the plan's earlier Sends in this tab before anything else can
  be sent, and once an enquiry from the plan has arrived it says that, "and {venue} will reply to the address you
  gave", without the address itself (below).
- **What counts as a refusal** (part one). Only an answer in the 400s, which the API gives before it stores anything.
  Anything else may have arrived and is treated as no answer: a dropped connection, a server error, an answer that
  cannot be read, and an answer cut off part way, which the browser reports as a plain network error after the enquiry
  was stored. Before, an error nobody had listed counted as a refusal, so a stored enquiry could be reported as
  refused and the next press send it twice without a word.
- **A refusal in the form's own words** (part two). The route's codes are said in words a person can act on, never
  the API's own ("Validation failed", "Configuration not found", "Too many requests"), which part one's form showed.
  Each begins with the Send it speaks of, "Your layout was not sent." until an enquiry from the plan has arrived (the
  table below gives every beginning):
  - the hourly limit (`RATE_LIMITED`): "Enquiries from this connection have reached the hourly limit. Nothing you
    typed is lost. You can send it again in about 12 minutes, or ring the venue", with the wait the refusal gives in
    `details.retryAfterSeconds` rounded up to whole minutes ("in about a minute" for a minute or less); where it gives
    none, or anything but a number above 0 and at most 3,600, "when the limit clears, at most an hour from now". Said
    on a later opening, the wait is counted down from when it was given, and once run out it is the second form. The
    limit is counted by connection, so a whole office shares it: it never says the person sent too many;
  - a field the route could not take (`VALIDATION_ERROR`, whose details name it): "The venue's system could not take
    the event date. Check it and send again.", naming each field it gave;
  - a plan or venue it takes no enquiries for (`NOT_FOUND`): "The venue is not taking enquiries for this plan. Ring
    the venue";
  - anything else, or a refusal naming no field of the form: "The venue's system did not accept it. Ring the venue".
  The venue's number follows "ring the venue" where it publishes one.
- **A refusal that comes late** (part one; what is said after an arrival, of the latest Send alone, and to a form
  showing only a thank-you, part two). It reaches the form open on that plan, even one put away and opened again,
  which then says "The layout you sent before did not reach the venue." with the reason (once one has arrived, that
  another enquiry did not), stops saying it may have arrived, and Send reads as it did before that Send was made. With
  no form open, or only a thank-you, the next one to open says it, until another is sent. Only the plan's latest Send
  is said to have been refused: an earlier one has been sent again since, and the later Send's own outcome is what is
  said. Before, a late refusal reached only the form that had sent it, which was gone, so the form open went on saying
  "may or may not have arrived" and the next one said nothing.
- **That an enquiry has arrived is a standing fact** (part two). Once an answer says an enquiry from a plan has
  arrived, every form opened on that plan in the tab says so first, whether or not its thank-you was seen, and goes on
  saying it while it is open; no later Send undoes it, and Send reads "Send another". Every sentence about a later
  Send then speaks of that Send alone, never of the layout at large, which the team already has and opens as last
  saved: "This enquiry was not sent", "Another enquiry from this plan did not reach the venue", "We have not heard
  back about another enquiry from this plan". Each answer takes its own Send off the count of those with no answer, so
  another Send still on its way after an arrival is said as one that may have arrived. What only that Send said (a
  corrected address, a new date) is another matter from the layout: it is with nobody unless that Send arrived. So of
  another Send with no answer the form says what the team has, and to send it again or ring the venue if it said
  anything new; it never says that nothing is lost. In part one, each Send undid what was known of an arrival, so a
  later Send with no answer, or refused, made the form say "your layout may or may not have arrived" or "The layout
  you sent before did not reach the venue", as if nothing had arrived. The table below lists every sentence.
- **Heard once** (part one; the message's length and the thank-you's status, part two). What a form opened again says
  of earlier Sends describes the dialog, so a screen reader hears it as the form opens, and describes Send, so it is
  heard again there before a second enquiry can be sent. What a Send came to is an alert, since the keyboard stays
  where the person put it; where focus had left the form (a click on the page behind it), it takes the focus instead,
  named by its own words. The guest count's sentence and the message's length are each their field's description, read
  as focus moves there, and an alert only when Send was pressed with focus already in that field. In part one, the
  message's length was an alert that then took focus to a field it described, which a screen reader can read twice,
  and the thank-you's status was put into the page already holding its words, which is not reliably read out: it is
  now in the page, empty, from the moment the form opens.
- **Who is emailed, said before Send** (part one). "Your details are shared only with the {venue} events team. They
  get an email when you send. You get one too, to say it arrived, at most once a day." This is what the public
  enquiries route does: each of the venue's sales, manager and hallkeeper users is emailed (or the venue's fallback
  address), and the sender's acknowledgement goes at most once in 24 hours to one address.
- **The event type** (part one) opens with the planner's own answer where the two lists agree (wedding, corporate). It
  can be changed, and a choice made in the form is kept with the draft.
- **The thank-you's links** (part one) are the shared view-only link actions, which list the plan's working links with
  a Stop beside each: at the limit of five, "Stop one below" now has something below.
- **A way out that stays in reach** (part one). A Close in the header, 44 pixels square. Send, and the sentence on who
  it emails, sit below the fields and never scroll away, with what the last Send came to just above them; on the
  thank-you, "Back to layout" does the same. Name and phone stand one above the other on a narrow card. The email
  field and the thank-you's address are drawn exactly as typed: the typeface's alternates drew "1366x641" as
  "1366×641".
- **Words that can be read** (part one). The small words (the layout summary, "No account needed.", the sentence above
  Send, "recommended", what an empty field asks for) were drawn at 25 to 45 per cent white, under 4.5:1. They are now
  at 4.5:1 or more in the form and on the thank-you, measured in Chromium against the pixels behind them.

## What the form says of each Send (the state table)

The rows are whether an enquiry from the plan has arrived before; the cells, where a later Send stands. The
cases in `GuestEnquiryModal.sending.test.tsx` ("the state table") check each moment of each cell as written here.

What a screen reader is given follows one rule in every cell. What is above the fields describes the dialog, heard as
it opens, and Send, heard on reaching it. What is beside Send is one alert as it is said, once (where focus had left
the form, it takes the focus instead), and describes Send.
While a Send is on its way, Send keeps the name it was pressed by and the work is one polite status, said once. The
thank-you takes the focus, and its status says "Layout sent. {venue} will reply to {address}." once. A form never shows
the sentences above the fields of earlier Sends after one of its own Sends has said what it came to, except that an
enquiry has arrived, which stays.

The sentences ("[ on {number}]" where the venue publishes a telephone number):

- **Arrived:** "The enquiry you sent before has arrived, and {venue} will reply to the address you gave." With nothing
  else, followed by "Sending now sends another."
- **Unanswered:** "We have not heard back, so your layout may or may not have arrived. Nothing you typed is lost.
  Check your connection and send it again, and the team may then get it twice. Or ring the venue[ on {number}]."
- **An earlier one unanswered** (beside the refusal of a later Send): "We have not heard back about an earlier enquiry
  from this plan, so it may or may not have arrived."
- **Another unanswered:** "We have not heard back about another enquiry from this plan, so it may or may not have
  arrived. The team already has the one that arrived, and opens your layout as last saved. If the other one said
  anything new, send it again or ring the venue[ on {number}]." Above the fields it stands between "Arrived" and
  "Sending now sends another." It never says that nothing is lost: what only the other enquiry said is lost if it did
  not arrive. "The one that arrived" and "the other one" are used because either of two Sends can be the one that
  arrived.
- **Refused**, a beginning and then the reason. Beginnings: "Your layout was not sent." (beside Send) or "The layout
  you sent before did not reach the venue." (before this form opened); with an earlier Send unanswered, "This enquiry
  was not sent." or "The last enquiry you sent did not reach the venue."; once one has arrived, "This enquiry was not
  sent. The team already has your earlier one." or "Another enquiry from this plan did not reach the venue. The team
  already has the one that arrived." Reasons: for a field, "The venue's system could not take {the event date}. Check
  it and send again."; for the plan, "The venue is not taking enquiries for this plan. Ring the venue[ on {number}].";
  for the hourly limit, as above, with its wait or "when the limit clears, at most an hour from now"; for anything
  else, "The venue's system did not accept it. Ring the venue[ on {number}]."
- **Send:** "Send to Events Team"; "Send it again" while a Send of the plan has no answer; "Send another" once one has
  arrived. While sending: "Sending your layout…", or "Sending another enquiry…" once one has arrived.

The tab keeps, per plan: that one arrived (from then on), how many Sends have no answer, and a refusal of the latest
Send that no form could say (until another is sent); and the draft, until an answer says the enquiry it went as has
arrived (a draft changed since that Send has not gone, and stays), and again once something is typed for another
enquiry. Two Sends "in flight" are a first with no answer in 35 seconds and a second, pressed after it, with the
address changed, so the draft is the second's from then on.

| Where a later Send stands | No enquiry from the plan has arrived | An enquiry from the plan has arrived |
|---|---|---|
| None yet, form opened | Nothing above the fields. Send to Events Team. Keeps: the draft. | Above: Arrived. Send another. Keeps: arrived. |
| Sending | Send held, "Sending your layout…". Keeps: 1 unanswered, the draft. | Above: Arrived, still. "Sending another enquiry…". Keeps: arrived, 1 unanswered. |
| No answer in 35 seconds | Beside Send: Unanswered. Send it again. Keeps: 1 unanswered, the draft. Opened again: above, Unanswered. | Above: Arrived. Beside: Another unanswered. Send another. Opened again: above, Arrived with Another unanswered. |
| Refused for a field, the plan, the hourly limit, anything else | Beside: "Your layout was not sent." and the reason. Send to Events Team. Said, so not kept; opened again, nothing. | Above: Arrived. Beside: "This enquiry was not sent. The team already has your earlier one." and the reason. Send another. Opened again: Arrived. |
| Arrived | The thank-you, naming the address that went. The draft goes, unless it was changed after that Send (the answer came late): then it stays, and is in the fields when the form is opened again. Opened again: Arrived; Send another. | The same. |
| Arrived while the form was put away | Opened: Arrived; Send another. | The same. |
| Refused while the form was put away | Opened: "The layout you sent before did not reach the venue." and the reason, in red, until another is sent. Send to Events Team. | Opened: Arrived, then "Another enquiry from this plan did not reach the venue. The team already has the one that arrived." and the reason, in red. Send another. |
| Two in flight: the first arrives, then the second | The thank-you names the first's address, then the second's. The second's draft stays until the second arrives, then goes. Opened again: Arrived. | The same. |
| Two in flight: the second arrives, then the first | The thank-you names the second's address throughout: the latest Send that has arrived. | The same. |
| Two in flight: the first arrives, then the second is refused | The thank-you (the first); the refusal cannot be said there, so it is kept, and so is the second's draft. Opened again: Arrived, then "Another enquiry ... did not reach the venue" with the reason, above the second's words in the fields. | The same. |
| Two in flight: the second is refused, then the first arrives | Beside: "This enquiry was not sent." and the reason, then An earlier one unanswered. Send it again. Then the thank-you (the first); the second's draft stays, and is in the fields when the form is opened again. Put away before the first arrived: opened, Arrived, then "Another enquiry ... did not reach the venue", above the second's words. | Beside: "This enquiry was not sent. The team already has your earlier one." and the reason, then Another unanswered. Send another. Then as before. |
| Two in flight: the first is refused, then the second arrives | Nothing of the first, which the second superseded: still sending. Then the thank-you (the second). | The same, with Arrived above while sending. |
| Two in flight: the second arrives, then the first is refused | The thank-you (the second). The first's refusal is neither said nor kept. | The same. |
| Two in flight: both refused, the first first | Nothing of the first; then beside: "Your layout was not sent." and the reason. Send to Events Team. | Beside: "This enquiry was not sent. The team already has your earlier one." and the reason. Send another. |
| Two in flight: both refused, the second first | Beside: "This enquiry was not sent." and the reason, with An earlier one unanswered; then the latter goes and the refusal stays as said. Send to Events Team. | The same with the beginning after an arrival and Another unanswered. Send another. |
| Two in flight: the first arrives, the second never answers | The thank-you (the first). Keeps: arrived, 1 unanswered, the second's draft. Opened again: Arrived with Another unanswered, above the second's words in the fields, to send again. | The same. |

## Decisions

- **35 seconds, past the API's own limit.** Once a request has reached the API, it is answered, or its connection
  dropped, within the socket's 30 seconds of silence (`SOCKET_IDLE_TIMEOUT_MS`); the 20-second deadline for waiting on
  the database (`db/connection-wait.ts`) falls inside that. A shorter wait offered "send it again" for an enquiry the
  API was still storing, so in the very minute the system is slowest the venue's desk got a second enquiry and the
  person a doubtful message and a decision to make. In the usual case the answer comes in under a second and the wait
  is not seen. In a busy minute, up to 35 seconds of "Sending your layout…", with the time stated and the keyboard
  where it was, ends in a definite answer: sent, or not sent and why. That is the lighter load for a tired person than
  a "may or may not have arrived" at 15 seconds, and for the team than a duplicate. The limit is now met only where
  the connection itself has stalled, or the request was slow to reach the API, and there "may or may not have arrived"
  is the truth; an answer that comes after it is still shown.
- **What went with an enquiry is not kept once it has arrived; what was changed after its Send is.** planner-qol E-08
  found that a stray click or Escape threw away everything typed; its fix kept the draft, and also started the next
  Send from the last sender's name, email and phone. That second part is narrowed away: on a shared screen the next
  person at a plan can be someone else, and once an enquiry has arrived nothing in this form needs its sender's
  details again (the thank-you says how to tell the team of a change, which is not by sending again). The first part
  stands as part one has it: the form takes the stored draft at the press of Send, and when the answer says the
  enquiry arrived it removes the draft only if it is still the same. What was changed in the form after Send, while
  the answer was late, has not been sent, so it is one more unsent draft: it is kept, and is in the fields at the next
  opening. An earlier head of this part removed that too, so that the next person at the plan would not see it. The
  review found that this deleted words nobody else had (a telephone number added, a date corrected) and told nobody,
  while a draft never sent, one refused and one unanswered are all kept with the same details; so part one's rule was
  put back. The fields still ask the browser to offer a person their own saved details (`autocomplete`). What the tab
  keeps, under `venviewer.enquiry-draft.<plan>` and `venviewer.enquiry-sends.<plan>` in session storage, for the tab's
  life at most: the draft, until an answer says the enquiry it was sent as has arrived (so also while a Send is
  unanswered, or after it was refused), a draft changed after that Send, and again from the first key typed for
  another enquiry after that; how many Sends are unanswered; why the latest was refused where no form could say it (a
  kind, and for the hourly limit when it clears, none of the person's words), until another is sent; and that one
  arrived, from then on. A Send that never gets an answer the form can read (the page went, the connection dropped, or
  the server answered with an error) leaves its draft, since the tab cannot tell that it arrived. Where the draft was
  not changed after Send, no address, name or phone of the enquiry is kept once an answer says it has arrived, not
  even to say where the reply will go. Where it was changed, the whole draft is kept as it stands, the fields that
  were not changed among them. What is typed afterwards, for another enquiry, is that enquiry's draft. This is what
  this form writes. What part one's build wrote in a tab that is still open is under Open.
- **The hourly limit's wait.** The form reads one shape, `details.retryAfterSeconds` in whole seconds, and uses it
  only when it is a number above 0 and at most 3,600; anything else (missing, words, zero, below zero, not finite,
  longer) gets "when the limit clears, at most an hour from now". That is true as written: the route takes ten an
  hour from one address and counts a fixed hour from the first, and a refused Send does not lengthen it. The wait is
  rounded up and said with "about", so it is never promised too early. Today the answer that reaches the browser
  carries no wait (the API's error normaliser passes on only `error`, `code` and `details`, and another site's page
  cannot read `Retry-After`), so the form says the second form until the API sends the wait in `details`, which
  belongs to the enquiry-limits change.
- **Only the latest Send's refusal is said; each answer takes its own Send off the count.** A refusal of a Send that
  a later Send of the plan superseded is not said: the person has sent again, and two refusals or a refusal and a
  doubt would otherwise speak of two Sends as if they were one. Its Send is still taken off the count of those with
  no answer. An arrival takes off only its own Send, so another still on its way stays counted and is said as
  another that may have arrived, and a refusal kept for the next opening stays. Which Send is the latest is known
  for the page's life, which is as long as an answer can come.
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

- On GitHub's hosted runners (checks run 50950397519), on this change's code, on master as part one left it: 191 cases
  in the form's two test files, all passing, among them the state table (every moment of each cell in both rows), the
  hourly limit's wait with the field, without it and with values it must not promise, the cases for another enquiry
  with no answer once one has arrived, and the cases for a draft changed after Send. Of those cases 109 fail on the
  merged #698's form, which is master's, and 143 on the form before #698. Nineteen fail on the follow-up's form as it
  was before the "Another unanswered" sentence was reworded. Fourteen fail on the follow-up's form as its pull request
  first had it (commit 88068217e), which removed a draft changed after Send: the three cases of a late answer after
  the form was changed, ten moments of the state table with two Sends on their way, and the later opening after
  another enquiry had no answer. 36 more test files pass, with no case failing (682 cases passed, 7 skipped): those
  that import the form or a screen that opens it, and the guards that read the whole web source. Lint and the web
  typecheck of `src` and `e2e` pass. The two files ran ten times beside three busy processes without a failure. The
  commit that was checked (71c34b47c) differs from the one that carries this version of the record by this section
  alone.
- In that run seventy-seven planted faults were each caught, among them: the promise that nothing is lost said again
  of another enquiry with no answer, what to do about it left unsaid, or the venue's number left off it; an arrival
  undone by a later Send; a sentence after an arrival speaking of the layout at large; the arrival said no more once a
  Send has answered; a superseded Send's refusal said; an arrival clearing other Sends or a kept refusal; the
  thank-you going back to an earlier Send; the hourly wait rounded to the nearest minute, said without "about",
  promised over the hour or from words; the limit blaming the person; Send, the fields or Close switched off while
  sending; Send renamed while it works; a second press let through while held, or in the moment between the answer and
  the page showing it; the event type's list free while held; the hourly limit, a refused field or an unknown plan
  said as any refusal, or a refusal not said to be unsent; the wait at 15 or 30 seconds; the old advice back on the
  thank-you; the message's length said twice or not at all; contact details, or the address of an enquiry that
  arrived, kept in the tab; a draft changed after Send deleted when that Send arrives, or the draft that went kept
  when its answer comes late; the thank-you's status put into the page already holding its words; and the earlier
  ones, from the count read by its first digits to a dropped connection read as a refusal.
- The package-scope guard, run in this branch's checkout (`node --test .github/scripts/package-scope.test.mjs`): 26 of
  26 pass, with the sending test's two reads of the API's source declared. The follow-up's first pushed head failed it
  in its own checks (run 50939482664, "Browser gate tooling", 1 of 112).
- An earlier run (checks run 50932667236) was of the follow-up's form as its pull request first had it: its 190 cases
  passed and seventy-seven planted faults were caught, one of them the rule now put back, planted then as a fault.
- An earlier run (checks run 50842904040) was of the follow-up before the rewording and before master was taken in,
  with the form and its two test files otherwise as they are here. Its 187 cases passed, and 68 of them failed on the
  follow-up as it stood before an arrival was made a standing fact: every cell that was wrong (after an arrival, the
  hourly limit, two Sends in flight, the arrival while the form was away), while the cells that were right passed.
- As drawn (frames run 50846278372): production builds of the same follow-up code, before the rewording, and of the
  follow-up as it stood before an arrival was made a standing fact, opened as a visitor in Chromium against the
  product's own API and a disposable database on the runner, at 1366 by 641 and 390 by 844, with where the keyboard is
  and what a screen reader is given read from Chromium's own accessibility tree. That run ended in failure, on one
  expectation alone: at 1366 by 641, a form opened after a refusal while it was away did not have its notice in the
  window (Open, the first point). The same opening at 390 by 844 met it, and so did every other expectation. While the
  layout was sending, the keyboard stayed on Send, which kept its name and said it was busy and took no press, and Tab
  went round to Close; Send pressed again where it is drawn, and Enter on it, sent nothing more. Enter in the guest
  count left the keyboard there, the field read-only. The form waited 35 seconds; an answer held back for 25 seconds
  showed the layout sent. The API's own refusals were said in the form's words: a date it could not take, by name,
  with what to check; a plan it takes no enquiries for, and its hourly limit, with the venue's number. The hourly
  limit's answer reached the page with no wait in its body, and its `Retry-After` header was not among those the page
  may read; given that wait in its details in the browser, as the enquiry-limits change will send it, the form said it
  in whole minutes. The thank-you said the team opens the layout as last saved. Once it was closed the tab kept
  nothing of the sender, and the same plan's form opened empty of it, saying the enquiry had arrived, with Send for
  another. An answer that came after the form had stopped waiting, and after the person had changed the address and
  the guest count, showed the address that went, and the tab then held no draft for the plan. Then, after an arrival:
  another Send with no answer was said as another that may have arrived, beside the arrival, and so again on opening,
  in the sentence as it was before the rewording; another refused after the form was put away and opened again,
  refused while it was away, and refused beside Send, was each said as that enquiry's alone, never as the layout's,
  with the arrival still said; two Sends on their way at once, answered in each order, left the thank-you naming the
  later one made, and a later one refused after the first arrived was said on the next opening, beside the arrival.
  The build from before the standing fact said, on the same paths, "your layout may or may not have arrived" and "The
  layout you sent before did not reach the venue." after an arrival. Every piece of news reached a screen reader once,
  and every painted word read 4.5:1 or more. Earlier runs drew the merged #698's form and the follow-up's first
  commit: with #698's the keyboard fell to the page and Tab did nothing, and it offered to send again at 15 seconds;
  with the follow-up's first commit, what was typed after Send was kept once the answer came late.
- The reworded sentence, as drawn (frames run 50934775131: a production build of this follow-up's code as its pull
  request first had it, the same journey at the same two sizes). After an arrival, another Send with no answer was
  said once, in the new words, with the venue's number as a link, at 1366 by 641 and at 390 by 844. Opened again, the
  form said the arrival and the new sentence together, in the window at both sizes, heard as the form opens and at
  Send. 172 expectations were met. The run ended in failure on the same one expectation as the run before and on no
  other: at 1366 by 641, a form opened after a refusal while it was away did not have its notice in the window (Open,
  the first point).
- What was changed after Send, as drawn (frames run 50951877200: a production build of commit 71c34b47c, the same
  journey at the same two sizes). A Send with its answer held back, the address and the guest count changed once the
  form said it had not heard back, then the answer let go: the thank-you named the address that went, the venue held
  one enquiry, as sent, and the tab kept the changed address and count and not the address that went. The same plan's
  form then opened with the changed words in its fields, said that the enquiry had arrived, and Send read "Send
  another". The same held with the form put away before the answer came. With two Sends on their way, the first
  arrived and the second refused for its date: the form opened again said both, and the address the refused Send
  carried was in its field. 176 expectations were met. The run ended in failure on the same one expectation as the
  runs before and on no other: at 1366 by 641, a form opened after a refusal while it was away did not have its notice
  in the window (Open, the first point).

## Open

- **Short windows.** On a laptop window 641 pixels tall, a form opened after an arrival, with another Send's
  hourly-limit refusal kept, has two notices above its fields that together are taller than the room above the email
  field, which takes the focus as the form opens: the arrival sentence and the refusal's first line are scrolled above
  the window. What stays in view still says, in red, that the team has the enquiry that arrived, that the connection
  has reached the hourly limit, when to send again and the venue's number, with Send reading "Send another"; the rest
  is one scroll away, a screen reader is given both notices whole, and on a phone 390 by 844 they fit, as does the
  shorter refusal for a date at the desk. The frames run failed its own "in the window" expectation on this opening
  (Checked). A phone held on its side leaves less room still: by the styles' numbers, well under 100 pixels for the
  part that scrolls, so no notice above the fields can be in view once the email field takes the focus. That is
  inferred, not drawn, and the layout is part one's, live already. One remedy serves both: the notices before the
  layout's summary, or the email field focused without scrolling them away. It needs its own frames.
- **"Nothing you typed is lost." above empty fields, in one sequence.** Two Sends carried the same words, the first
  arrived, so its draft was removed, and the second was then refused by the hourly limit: the next opening says the
  refusal with those words over an empty form. The team has those words, so nothing is lost; the clause reads oddly
  over empty fields. This is read from the code; no case runs it. Where the second Send carried other words, they are
  kept and are in the fields (Decisions), as the state table's cases hold.
- **The sending test puts two API files in full scope.** It reads the API's server file and its enquiry route, to hold
  the form's sentences and its wait to what the API answers and allows, so both are now left in full scope by the
  package-scope guard: a change to either runs every job, where a change to the API alone otherwise skips the
  browser's and the web app's. On master the server file changed eleven times in the last thirty days and the route
  eight. Moving the values the test reads into a small file of their own would take the server file off that list.
- **What part one's build keeps in a tab that stays open across this change.** It wrote
  `venviewer.enquiry-contact.<plan>` (name, email, phone) on every Send that arrived, and kept the address as
  `arrivedFor` inside `venviewer.enquiry-sends.<plan>`. This form removes only the older key that has no plan in it,
  and reads only `arrived`, `unanswered` and `refusedWith`. So in such a tab the contact key is never removed (nothing
  reads it, so nobody is shown it); an enquiry that arrived while the form was away is no longer said, and its address
  stays until the plan's next Send; and a kept refusal, which that build stored as the API's words, is dropped without
  a word. Two lines close it: remove the plan's contact key as the form opens, and read a stored `arrivedFor` as an
  arrival.
- **A keystroke in the same moment as a late answer** can write the draft back after it was removed: the draft's
  effect checks what is drawn, while the removal and the thank-you come from the answer. One more check there closes
  it. It needs a key pressed within a few milliseconds of the answer.
- **Unanswered for the tab's life.** A Send that never gets an answer the form can read stays counted as unanswered
  for as long as the tab lives: the page went before the answer, the connection dropped, or the server answered with
  an error. After a later arrival, every opening then says "We have not heard back about another enquiry from this
  plan" for good. It is true, since the tab cannot tell whether that Send arrived, but it never ends, and it lengthens
  the notices of the first point.
- **Moments the table does not list,** each made of listed sentences: the second of two Sends arrives and the first
  never answers; an arrival with one Send unanswered and a kept refusal together, which puts three sentences above the
  fields, two of them about "another enquiry".
- **While held, the event type's list takes every key but Tab,** browser shortcuts included, for up to 35 seconds
  while the focus is there.
- **Read-only on a phone.** A read-only date field may still be changed in some phone browsers (not checked), and the
  fields' change handlers are not guarded while held, as the list's is. A change made then would show in the form and
  not be in what was sent.
- **A screen reader was not heard.** What it is given was read from Chromium's accessibility tree. While Send has the
  focus, what a Send came to is an alert and also describes Send, in the same words, and Send's name changes in the
  same moment; the frames count alerts and the focused control's name, not its description. Safari and a real phone,
  with its keyboard open, were not checked either.
- **A limit's wait that has run out by a later opening** falls back to "at most an hour from now", though by the wait
  it stated the limit has cleared. True as an upper bound.
- The hourly limit's wait reaches the form only once the API sends `details.retryAfterSeconds` (the enquiry-limits
  change). That change also counts enquiries per plan, per sender and per network; when both are in, the limit's
  sentence should follow the limit its refusal names, since "from this connection" fits only the present one, and the
  case that reads the route's answers from its source has to read the new ones.
- On master since #665 the enquiry route answers a full database pool with 503 `DB_POOL_FULL` or `DB_UNREACHABLE`
  before anything is stored. The form reads every 5xx as "may or may not have arrived": true, but more cautious than
  it need be for those two codes.
- The view-only link actions, shared with the Share lens, still offer "Try again" at the limit of five, keep the
  limit's sentence on screen after a link is stopped, say twice that stopping is immediate, and after an hourly limit
  mention a PDF this screen does not offer. They belong to the sharing batch.
- While a thank-you is showing, what another Send of the plan comes to is not said there: a refusal is said on the
  next opening, and no answer is said there as another that may have arrived. What was typed for the second of two
  Sends, if it differed, is kept when the first arrives, so it is in the form to send again; the form says to send it
  again or ring the venue. A late answer shown in a form opened from another of the planner's screens tells only the
  screen the Send came from that it arrived.
- The enquiry route keeps, but emails nobody about, a Send made under 3 seconds after its form opened. A form filled
  by the browser and sent at once could meet that, and the sentence above Send would then be untrue. That threshold is
  the API's to decide, not this form's.
- The browser suites (`e2e`) were typechecked, not run, by the checks above; a pull request's own checks run them.
