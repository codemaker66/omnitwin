# T-1167: the office sends a proposal by email

- Status: in the change that adds this file.
- Impact: 5. Effort: large. Dependencies: [T-1025](T-1025-reply-from-the-desk.md) (a reply sent from the desk: what goes once,
  and what is said of an email).
- No database change and no setting.
- Source: sending a proposal from the desk.

To send a proposal, somebody at the venue made a link, copied it, opened their own mail program, found the address, wrote a letter
round the link and sent it. What the product then called sent was a link that was made. Whether the client was written to, it could
not say.

## What is there now

- **"Send to the client…" shows the letter as it will go**: to whom, where the client's answer will come, the subject and the
  words, with its button marked as one. "Send it by email" sends it, from the venue's own address. "Make a link instead" does what
  it did before.
- **The letter** greets the client once: by the team's own message where that begins with a greeting, otherwise "Dear Isla,". It
  carries that message, or one line on what the proposal is for, and one button with its address in full below it. It names no price.
- **The letter's link is its own.** It is made for that letter alone, and nobody on the desk is shown it.
- **It is called sent only when it went.** The status, the version the client reads, the first reply to the enquiry, the event and
  the deal's move are recorded when the email service has taken the letter, as they are for a send by link.
- **What became of it stands where the link stands**: when it went and to whom, whether its link has been opened, that it is on its
  way, that it did not go and why, or that nobody can tell. The letters before it stand behind their number, a line each.
- **A proposal with the client can be emailed again**, beside "Issue a new link…". Only one button is filled at a time, and none
  while a letter is on its way or nobody can tell whether it went.
- **Whoever goes on to another proposal** leaves the letter to finish. They are told what became of it, on the desk or by a notice.
- **Where it cannot be sent from here**, a sentence says why, and the link is the way, as before. Where the client has no address,
  their deal is one press away.
- **Whoever is writing a reply on the enquiry** is told of a proposal that was emailed meanwhile, as of one sent by link; and of a
  letter that may have gone, as that.
- **The list** does not count the link of a letter that did not go: nobody has it.

[The note](../../engineering/enquiry-funnel.md) ("A proposal sent by email") holds where everything lives.

## The rules

- One press is one letter. A press after a lost answer, or after a letter that did not go, has the same key and is the same letter.
  Where another version has been saved since a lost answer, or the client's address has changed, it is not: the button is *Read
  the letter* then, and opens the one that would go now.
- Nothing goes past what the page showed: another version, another address, another state, or a letter it did not know of. Each is
  said in the open question, with the letter as it is now, and nothing goes until somebody presses again.
- Nothing goes, and nothing is written, where there is no version, no address for the client, no email service, no sending address
  of the venue's own or no public address for the link, or where the proposal is accepted, declined, withdrawn, expired or archived.
- A proposal withdrawn, deleted or answered between the press and the letter's turn stops the letter, and so does a changed address,
  a withdrawn link or an erasure. Once the letter is with the email service it can't be stopped.
- A letter for an older version never takes the client's page back from a newer one sent meanwhile.
- When nobody can tell whether a letter went, that is what is said, until the client opens the link: that proves that it arrived.
- One venue emails at most thirty proposals in an hour.
- The emails of a proposal are read once somebody has stopped at it, not for each one that is passed with the keyboard.
- Nothing is sent, or said, in the name of somebody who has signed out.
- With an API of the release before, the desk is what it was, and says nothing of email.

## What it never says

- That a letter was delivered or read: that the email service took it, or that its link was opened, and never by whom.
- That a letter has not gone, when an earlier press of it may have sent it.
- The letter's link: in no answer, no log line, no row and no error. Nor the key of the press that made it.
- At a test venue, that a letter went to the client: it goes to the venue's own address.

## What is kept of people

- The letter's receipt, as for every email: the address, the subject (which holds the proposal's title), what became of it and when.
  An erasure of the client deletes it, and ends the link.
- The link's row, as for every link: a hash, its first eight characters, who made it and when, and when it was first and last
  opened. The words of the letter are not kept again: they are the version's.
- The page keeps the press, with the client's address and the key, in its own memory until the letter has gone, the person signs out
  or the page is closed. The key goes in the request's body: in no address, header, log, error report or browser storage.

## Found on the way, and mended

- The first words of a letter, which an inbox shows under its subject, could be cut through the middle of an emoji. It no longer is,
  in a reply either.

## Proof

- `proposal-emails-postgres.test.ts` plays the routes on a migrated database with a stand-in for the email service: a letter beside
  a send by link, field by field; the same press twice at one moment, fifty times over; two people at one moment; a service that
  refuses, and one that never answers; the client's open meeting the late answer, a hundred times over; a proposal withdrawn,
  deleted, accepted or its client erased on either side of the letter's turn; who may; and a search of every table, line and answer
  for the link and the key. `proposal-email.test.ts` holds the letter's words, `proposal-link.test.ts` the link's.
- `ProposalsDesk.email.test.tsx` plays the letter and the press on the desk: an answer that is lost, late or never comes, two
  presses, somebody who has gone on, and somebody who has signed out. `ProposalsDesk.emailed.test.tsx` plays what is said
  afterwards, `ProposalsDesk.meanwhile.test.tsx` everything that can have changed meanwhile.
- `send-proposal.test.ts` holds the press and its key, `proposal-email-said.test.ts` the sentences, `letters-said.test.ts` the
  Enquiries desk's.

## Going back

There is no migration. Going back is a revert of the code. Then:

- letters that went stay as they are, their links keep working, and what was recorded stays; the desk makes links as before;
- a letter that nobody could tell of opens nothing, unless its proposal was sent some other way: the code before this does not
  settle it.

## Open

- An enquiry has no way of its own from the Proposals desk. Where a proposal has an enquiry and no deal, the reason names the
  enquiry, and it is opened from its own desk.
- A letter that nobody can tell of can be sent again only from the page that pressed it, for that page alone has its key. Any other
  page says to ask the client.
