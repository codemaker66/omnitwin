# Auth Access Policy

Venviewer treats authentication and authorization as separate gates. A valid
Clerk session proves identity; it does not grant planner access by itself.

## User creation policy

The API may create or link a local `users` row only when one of these is true:

- A pre-provisioned local user row already exists for the verified email.
- A pending `user_invitations` record matches the verified email or email domain.
- An approved-domain policy is explicitly configured in environment variables.
- A venue has let the verified email in to an event of its own, and nobody has
  taken that up yet (a live row in `event_participants`).

They are asked in this order, and the first that holds decides alone. An account
that is there is never changed by the last one.

**What the last one gives.** A client's account: role `client`, no venue, no
platform role, whatever part the venue gave the person at the event. Signing in
opens nothing by itself. The person's own page then takes the event up, and from
that moment they see that event and no other
([client event access](../engineering/event-client-access.md)). The account is
named as the venue wrote the person's name, or after the address where it wrote
none that reads as a name.

The letter that tells the person of it holds the plain address of the event's
page. It is no sign-in and no proof of anything: whoever has the letter still has
to prove the address.

**When it does not hold.** The email must be this very address, in any letter
case. A row counts for nothing once the person was taken off the event, once
somebody took it up, or when the event or its venue was deleted. An event that
was cancelled or lost still counts: whoever was let in to it can still open it.

Missing email, invalid email, and unverified email fail closed. A session
token may carry the email with an explicit verified claim, such as
`email_verified=true` or a supported `*_verification_status=verified` claim. For
a token without one, which is what Clerk sends by default, the API asks Clerk for
the account and refuses it when it is banned or locked, or when its primary
address is not verified.

Somebody whose sign-in is not linked to an account here yet, and for whom none of
the four is true, is answered 403 `INVITATION_REQUIRED`, from one read of the
database. The answer is the same for everybody and never says that there is an
event, a venue or an invitation. The venue in turn is not told whether an address
has an account, only whether somebody has taken its event up. Nothing about the
answer is remembered, so an invitation, or being let in to an event, counts at
their first request after it is saved.

## What the check holds in memory, and for how long

Nothing here is written down: it lives in the API's memory and ends with the
process (`packages/api/src/middleware/clerk-email.ts`, `clerk-keys.ts` and
`sign-in-ready.ts`).

- Clerk's signing keys, and each person's verdict (their verified address, or the
  refusal), for five minutes at most from the moment they were asked for; a
  refusal for one minute.
- The keys and the team's verdicts are asked for again every half minute, so that
  nobody on the team waits for Clerk. The team is whoever holds a venue role or a
  platform role; it is read from the database again within a minute of any
  request, and whoever left it is no longer asked for. A day after the last
  request nobody is, and the list of their ids is let go of. Clients and planners
  are asked for as they come.
- Clerk's webhook ends a person's verdict at once, and an answer asked for before
  the notice is not kept after it. For five minutes from then on only an answer
  about that person alone counts, not what the question about the team says. The
  same holds for whoever Clerk refused when it was asked for them alone. For that
  their account's id is held for those five minutes, also when the account is gone.
- Somebody back after five minutes of silence is asked for anew. A verdict less
  than a minute old lets them in meanwhile; with an older one they wait.
- A live line (the Diary's, a layout's) stays open for hours once it is let in. It
  opens on an answer about that person alone, asked for within the last five
  minutes, or waits for a new one.
- When Clerk cannot be reached, nobody is let in who is not covered by an answer
  still held. The refusal is a 503 with the code `SIGN_IN_UNAVAILABLE`: it says
  that Clerk did not answer, not that the sign-in has ended. Nobody waits longer
  than five seconds for an answer. The question itself stays open for 25 at most,
  whoever comes meanwhile waits for the same one, and an answer that comes late
  counts for the next request. One that was lost on the way is put a second time;
  one without any answer is put again every five seconds beside the one still
  open, and the first answer to any of them counts. One that fails without an
  answer ends nothing while another is open.
- A token is judged by Clerk's library with every option of
  `clerkTokenVerificationOptions`. When Clerk's answer about its keys cannot be
  read here, the library reads them for itself, as it does by default.

## Invitation records

`user_invitations` records carry the authorized email/domain, role, optional
venue scope, expiry, and acceptance audit fields. When an invitation creates a
local user, the API marks the invitation `accepted` and records `accepted_at`
and `accepted_by`.

## Approved-domain policy

Domain approval is disabled unless configured. The supported environment
variables are:

- `VENVIEWER_APPROVED_AUTH_DOMAINS`: comma-separated email domains.
- `VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE`: role for domain-approved users,
  defaulting to `planner`.
- `VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID`: optional venue scope.

Use invitation records as the primary production path. Domain approval is for
explicit, reviewed venue/staff domains only; never configure a broad public
email domain.
