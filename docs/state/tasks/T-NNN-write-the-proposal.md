# T-NNN: "Write the proposal" on an enquiry

- Status: in the change that adds this file.
- Impact: 5. Effort: large. Dependencies: [T-1167](T-1167-the-office-sends-a-proposal-by-email.md) (a proposal goes to its client by email).
- No database change and no setting.
- Source: the everyday jobs of an office, job 6: build a proposal and send it, in three presses and with nothing typed.

To answer an enquiry with a proposal, somebody at the venue made an opportunity, opened it, moved it on, drafted a proposal, opened that, chose a template, saved a version,
and only then sent it. Every fact was on the enquiry already.

## What changes

- **"Write the proposal" stands on every enquiry for an event** that was sent and is still open, for whoever is offered "Create opportunity". On an approved one it is the main button and
  "Create opportunity" the quiet one beside it. Before that it stands under the client's name, and the state's own main button is what it was.
- **One press makes the deal and its proposal, or finds them.** The Proposals desk opens on it, with the keyboard on its name.
- **A proposal that the press made starts itself.** The one template that fits the event best goes in, priced from today's list for the event's guests. Where nobody had to be asked anything it is
  saved as version 1, and the question to send it opens.
- **Beside that question stands what the client will read**: the room, the date, the guests and the total of that version, or that one of them is not recorded; and "See what they will read".
  It stands there for every proposal that is sent from the desk.
- **Where a person is needed it waits for them.** Several templates fit equally well: the list opens on them, and says how many. None fits: the composer is as before, with the keyboard in the message.
  A price is missing, a line has something to say, the message still has a gap to fill in, or the version could not be checked against the event: the template is in, unsaved, with the keyboard at the
  first thing to see to.
- **What somebody would have noticed on the way is looked for.** The Diary has the client booked for another day or another room by now, or the day has passed: it waits, unsaved, and says so. Said beside the
  question to send, where it stops nothing: the enquiry came from somebody else than the one who is written to; more guests come than the room takes in any layout.

## The rules

- One enquiry has one deal, and that deal one proposal in hand, whoever presses, however often, and beside "Create opportunity" in the same moment.
- Nothing is started from an enquiry that was not sent, was declined, withdrawn or archived, or that asks to book nothing; nor on a deal that is lost or archived. Whoever is told no leaves nothing behind.
- It starts itself only while nobody has begun it: a draft without a version, and none of that person's words kept for it. Opened by its address, by a reload, by Back or from a link it starts nothing.
- It is never quicker than the person. Whoever writes, opens the templates or goes elsewhere has it in their own hands from then on, and the page says so.
- Nothing goes to the client without a press that names them. The question opens with the keyboard on the question, never on the press.
- No answer is said as that. After a press that nobody can tell of, the next press opens the proposal there is, or makes it.

## What is kept

What the presses of before kept: the deal with its history and its next step, the proposal and its version. Nothing new, and nothing more about anybody.

## Left as it is

- The task "Draft proposal and confirm planning assumptions" that comes with a new deal stays open, though the draft is made in the same press.
- A lost deal cannot be opened again from the pipeline, and a deal made there by hand cannot name its enquiry. The refusal says to open a new deal.
- A proposal that was made from the enquiry's plan in the planner names that plan alone, and no enquiry. The press does not find it and makes one beside it, as the pipeline's button does.
- Of two rates for the same room and dates a template names one, and that one is charged: the choice is the template's.
- What the price list charges on that day or in that month is in the price already, and is said beside the question to send. It stops nothing: at a venue with a Saturday rate most weddings would have waited for it.

## Checks

- `write-proposal-from-enquiry-postgres`, through the routes: beside the same made by hand; pressed again, at once by three, beside a decision, a withdrawal, a deal marked lost and an erasure in the same
  moment; every refusal and what it leaves; who may.
- The page tests `look-first`, `EnquiriesView.write-proposal`, `ProposalsDesk.started`, `DashboardPage.from-enquiry`, `write-proposal`, `start-from-enquiry`, `proposal-arrival`, `template-format` and `proposal-memory`.
- The journey `job-06-build-and-send-a-proposal`, on the whole product with a made-up venue: three presses, nothing typed, one message at the stand-in mail service, the total to the penny.
- Not tried: a real mail service, or a real screen reader.
