# T-NNN: a supplier gets their page by email from the product

- Status: in the change that adds this file.
- Impact: 4. Effort: large. Dependencies: [T-1167](T-1167-the-office-sends-a-proposal-by-email.md) (what goes once, the link of an
  email, and what is said of one).
- No database change and no setting.
- Source: job 15 of the everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): give a supplier what they
  need, in three clicks, with nothing typed, sent from the product, for a supplier already on file.

A supplier's page could be made on the event's own day, and its link was then copied, taken to somebody's own mail program, given an
address and a letter, and sent. The board said "Link ready", and whether the caterer had ever been written to it could not say.

## What is there now

- **"Send pass" makes the page and emails it, in one press.** The sheet opens with the supplier chosen, their part ticked, their
  arrival from the Day Board, the address on file and the email itself as it will read. A firm that is on the Day Board and not on file
  is chosen by its name there, so that its address is all there is to type.
- **The email** says the day, the rooms, when to arrive and by which door, the address, whom to ring and until when the link opens,
  with one button and its address in full below. It has no client's name, no price and no other supplier.
- **The first screen says how many events of the next fourteen days have a supplier's page to send**, in the line of what waits there,
  and opens the soonest at its passes. From the first screen to a page that went is three clicks.
- **The board says what became of it**: sent to whom and when, not sent yet, refused and why, on its way, that nobody can tell, or that
  the link was copied and not sent from here. "Send" stands beside a pass that was not sent, "Send again" beside one that was.
- **"Copy the message instead"** is the quiet second way, and the only one where there is no address or no email can go from here.
- **A fresh pass in the place of one that was emailed** says so in its email, with the day the first one went.
- **A link that no longer opens says why**: withdrawn, replaced by a newer one, or past its last day.
- **Withdrawing asks first**, in place, and says what it does. It emails nobody.
- **A pass that would stop before its event ends says so**, with the press that mends it beside it.

[The note](../../engineering/supplier-passes.md) ("Sending it by email") holds where everything lives.

## The rules

- One press is one email. A press after a lost answer has the same key and is the same email; it can't be changed before it is sent
  again. Every other press has a new key.
- Nothing goes past what the page showed: a plan compiled since, a pass that a colleague made for the same supplier, or their email of one
  that the page knew, another address on file or on the pass, an address taken off it, a withdrawal. Each is said in the sheet, and
  nothing goes until somebody presses again.
- An arrival that the Day Board has moved since the sheet was opened goes as it stands now, and the board says what the email says
  otherwise than the sheet did.
- Withdrawn, replaced, its event cancelled or its address erased between the press and the email's turn: it does not go.
- The address is the one in the supplier's record. Where there is none, or it is not one whole address, one is typed, for that pass
  alone. Nothing is written to the supplier's record. A pass that is sent again can go to another address on a press.
- Thirty in an hour for a venue, and five for one pass; one that certainly did not go counts towards neither.
- A letter says that it takes the place of a page that this supplier may have had and that no longer opens, though one in between never went.
- Two suppliers on file by one name: the sheet chooses neither, and the list tells them apart.
- Staff, managers and administrators send. A hallkeeper reads the board.
- A new link gets a stop date worked out from the event as it is then. The first link of a pass keeps the day that somebody chose, as
  long as it does not lie before the event's end.
- With an API of the release before, the desk is what it was, and says nothing of email.

## What it never says

- That an email was delivered or read: that the email service took it, or that its link was opened, and never by whom.
- That an email has not gone, when an earlier press of it may have sent it.
- The email's link: in no answer, no log line, no row and no title. Nor the key of the press that made it.
- At a test venue, that an email went to the supplier: it goes to the venue's own address.

## What is kept of people

- The contact on the pass, as before, and the email's receipt: the address, the subject, what became of it and when.
- The contact, and the address on the receipt, go a year after the event's last booking ended, with the supplier's contact for the day.
  The pass, the firm's name and that it was sent, when and by whom stay. An erasure of a person takes out the same.

## Found on the way, and mended

- One press withdrew a pass, with no way back.
- A pass's stop date was worked out once: when the Diary moved the event, the link stopped before it, and nothing said so. A new link
  kept the old date.
- A link that was withdrawn, replaced or past its day said one sentence for all three.

## Proof

- `supplier-pass-emails-postgres.test.ts` plays the presses on a migrated database with a stand-in for the email service: sent, sent
  again, twice at one moment, two people at once, no answer, refused, a withdrawal beside a send, everything that may have changed
  meanwhile, the limits, another venue, a hallkeeper, and a search of every answer and log line for the link, the key and the address.
- `supplier-pass-contacts-postgres.test.ts` plays the night with dates on both sides of the day, and an erasure.
  `supplier-passes-to-send-postgres.test.ts` plays whom the first screen counts, and everything it does not.
- `supplier-pass-message.test.ts` holds the words of the message and of the email, `supplier-pass-email.test.ts` that the email prints
  those and nothing else, `supplier-pass-sending.test.ts` what a press may carry.
- `send-pass.test.tsx` plays the sheet and the board through every end of a press, `withdraw-asks-first.test.tsx` the question,
  `pass-stops-before-the-event.test.tsx` the stop date, `pass-email-words.test.ts` the sentences.
- `job-15-give-a-supplier-what-they-need.journey.ts` walks the whole way on the real stack: three clicks, nothing typed, one email to
  that address, whose link opens the supplier's page without signing in, and a second person who reads on the board that it was sent.

## Going back

There is no migration. Going back is a revert of the code. Emails that went stay as they are, and their links keep working. The board then
says "Link ready" of them, and nothing of the email. The contacts on passes stay until the code that clears them is back.

## Open

- No page of the product puts a supplier on file, so a supplier with an address there is one that was entered another way.
- The plan's compiler names no supplier in a plan. Until it does, the sheet finds the supplier by the arrival on the Day Board, and only
  where one supplier on file has that name.
- A pass is made from a compiled plan, so an event without one has nothing to send, and the first screen does not count it.
- An email that nobody can tell of can be sent again only from the page that pressed it, for that page alone has its key. Any other page
  says "Send it again, or ask them": sent again from there, it is a new link and a second email in the place of the first.
- A supplier's own name and address on their reply, and the supplier's record, are kept as before.
