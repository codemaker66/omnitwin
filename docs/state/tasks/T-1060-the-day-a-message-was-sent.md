# T-1060: a message says which day it was sent, and Sign Out asks about words not sent

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: half a day. Dependencies: T-1037 (the slot's conversations). No migration, no change to the API.
- Source: findings 6 and 10 of the reading of the web app on 24 December 2026.

## What was wrong

1. **A slot's conversation showed the time and never the day.** A message from last Thursday and one from this afternoon both
   read "14:02", and so did "Seen by Fiona 14:02". The client's own page has always said the day.
2. **Signing out lost a message somebody had written and not sent.** Sign Out asks about proposals and thirteen kinds of desk
   form. It knew nothing of words written in a conversation or in a client's request to the venue, and the browser did not ask
   either, because the page had already forgotten the person.

## What changes

1. A message, and the receipt under it, says the day when that day is not today: "Thu 8 Oct · 14:02", with the year when it is
   another year. Today is the venue's day, not the reader's, and the words change at midnight on a slot left open.
2. Sign Out names what is not sent ("a message about a slot", "2 messages about slots", "a request to the venue") in the same
   question it asks about everything else, on the staff pages and on the client's "Your events". Cancel keeps the words where
   they are. "Discard and sign out" forgets that person's and nobody else's.

## Left as it is

The way out of a page somebody may not open ("Use another account") asks about layouts kept on the device and not about words,
of a desk form or of a conversation. Reaching it with words unsent takes a typed address in the same tab.

## Checked

