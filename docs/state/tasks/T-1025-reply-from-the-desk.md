# T-1025: a reply to an enquiry, read and sent from the desk

- Status: in review, in the pull request that adds this file. Held until the owner has seen its pictures and the privacy page
  says that the venue keeps its replies.
- Impact: 5. Effort: large. Dependencies: [T-1024](T-1024-a-phone-enquiry-kept.md) (an enquiry can have no email address),
  T-635 (the Diary's answer beside an enquiry), T-704 (the spine's events).
- Source: the venue office's job "reply to a web enquiry". The desk opened the person's own mail program with an empty letter.

Somebody answering their ninth enquiry before lunch types the same letter for the ninth time, looks the day up in the Diary, and
comes back to press "Record a reply". What was written stays in one person's outbox.

## What is there now

- **The letter is already written.** An enquiry that waits for its first reply opens with what they wrote and, under it, a letter:
  who they are, what they asked for, how their room stands in the Diary that day, one question, and the name of whoever sends it.
  Rules write it from what the venue holds; no model does. What the venue does not know, the letter asks.
- **One press sends it**, from the venue's own address, and their answer comes to the venue's inbox. It is the enquiry's first
  reply once the email service has taken it, and its words stand in the timeline for the whole team.
- **Nobody gets two letters.** A press after a lost answer is the same letter. A colleague's reply, a decision or a withdrawal
  since the letter was written stops it, and says who and when.
- **The Diary is read once more** when what the letter says of the day is over two minutes old. If the day has changed, nothing
  goes, and the page says what changed.
- **The email of a decision** says under the decision whether it went, and has "Send it again" where that is safe.

[The note](../../engineering/enquiry-funnel.md) ("Replying from the desk") holds the rules and where everything lives.

## What it never says

- That a letter was delivered or read: only that the email service took it.
- That a letter has not gone, when an earlier press of it may have sent it; or that a colleague's went, when nobody can tell.
- That a room is held for somebody, unless a hold of theirs stands first in the Diary.
- Who else has a room, or what for.
- At a test venue, that a letter went to the client: it goes to the venue's own address.

## Found on the way, and mended

- A decision was announced as emailed whatever became of the email, and an email that failed still stood as the first reply. An
  enquiry whose decision email did not go left the reply alarm. Now the stamp follows the email, the desk says what became of it,
  and the alarm keeps it.
- A decision email that could not be prepared was told to nobody. It is recorded as one that did not go.
- An email whose answer from the provider was lost was tried again without the provider's key: two copies. What must go once now
  carries the key.

## The way there, counted

Job 2 has its journey (`packages/web/e2e/journeys/job-02-reply-to-an-enquiry.journey.ts`): two presses and no typing, from the
first screen after sign-in. Its target is not changed.

## Going back

Migration 0125 adds one table, and changes nothing that stands. The code before it runs on the database after it, so
going back is a revert of the code alone; the letters sent meanwhile stay, and are erased with their enquiries.

## Open

- The privacy page's words on the venue's own replies. They are the owner's, and nothing of this is live before they are agreed.
- The letter says that a room is free without regard to how many it holds. The desk says so beside the button.
- Words not sent live as long as the page does, as all of the desk's do.
- The reply alarm counts an enquiry whose decision email did not go with those that nobody has answered, in one sentence.
- A decision email that failed before this change went without the provider's key. In the rare case that it had arrived after all,
  "Send it again" makes a second copy.
