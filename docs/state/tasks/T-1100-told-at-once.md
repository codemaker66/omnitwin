# T-1100: somebody signed in who has no account here is told so at once

- Status: in review, in the pull request that adds this file.
- Impact: 2. Effort: half a day. Dependencies: none. No migration, no new setting.
- Source: a search for the waits that could become ten times shorter, 24 December 2026.

## What it does now

A sign-in with Clerk is not yet an account here. Somebody signed in for whom nothing is on record (no account under this
sign-in or this address, no invitation for the address or its domain, no approved domain) is answered 403
`INVITATION_REQUIRED`. It took about ten questions to the database and takes one. A request, a live line and Clerk's own notice of
a new account each answer what they answered before.

`answerInOneRead` in `middleware/auth.ts` is that question. It was already there for the person who is on record, and says both
now: one statement reads the accounts under this sign-in or this address, and whether an invitation waits. Somebody whose sign-in is
linked to an account here, with no invitation waiting, is let in as before, with one question.

## Decided, and why

- **One statement, not two.** A first sign-in takes up its invitation and writes its account in one commit. A request beside it
  that read the accounts before that commit and the invitations after it would find neither, and turn an invited person away.
- **Everything else is decided where it was, in the same transaction as before:** a first sign-in, an account made ahead of its
  person, an address that another sign-in holds, a deleted sign-in account, an invitation of any kind, an approved domain.
- **Nothing about a refusal is remembered.** An invitation sent a moment later counts at the first request after it is saved.
- **Nobody waits any more for something that is still being written while they ask.** An invitation counts from the moment it is
  saved: somebody who asks before that is refused, and let in at their first request after it. That is usually milliseconds, and a
  few seconds when a whole team is invited at once, so more than one request can be refused. The same goes for a sign-in account
  whose very first sign-in is being written under another address. Clerk's notice of a new account is not sent again: if it comes in
  that time, the account is made at the person's first request, with a name made from the address, as already happens to anybody who
  signs up before they are invited.

## Held by

`onboarding-postgres.test.ts`, "answered by one question", on a real database, beside the cases there were: who gets one
statement; the three doors; an address held by another account; an invitation for a whole domain; a second request while the first
one signs in; an invitation sent just after the question. Each rule was taken out of the finished code in turn, and a case noticed.
The transaction judges by itself whether an invitation has run out: "a customer whose account was made for them stays one ...".

## Beside it

Four timed cases of the foundry's `local-offline-normalization-preview.test.ts` could end before there was a helper to end, on a
slow machine, and were red with nothing wrong. Their clock now stands still until the helper is there. A fifth, "automatically
discards a retained result when its permit expires", gives a whole run 900 ms on the real clock. It is left as it was.
