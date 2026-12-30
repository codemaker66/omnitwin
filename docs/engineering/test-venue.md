# The marked test venue

One venue on the live site may be a test venue: checks of flows that write (an enquiry, a hold, an invitation, a request)
happen inside it and nowhere else, and their rows stay in it. An ordinary venue becomes nothing of the kind by accident,
and a test venue behaves as an ordinary one to the people signed in to it, except for the four rules below.

A venue is a test venue when `venues.test_mail_to` is set (migration `_marked_test_venue`). The mark and the address are
one column, so a test venue with nowhere to send cannot be stored.

## The four rules

| Rule | Where it is held |
| --- | --- |
| The mark is given when the venue is made, by a platform admin, and never changes | `routes/venues.ts`: only `POST /venues` takes `testMailTo`; `PATCH` answers 400 to it, whatever it holds. The trigger `venues_test_mark_final` refuses the same to anything else that writes to the database |
| It is in no public list, and its business is in no list or figure a platform admin reads over every venue | `GET /venues` (rows and count), `services/public-discovery.ts`, the unattended competitor page checks, and `outsideTestVenues` in the lists a platform admin reads: enquiries, clients, the pipeline and its value, deals, proposals, quotes, and the bell with its number. A person's file is opened there only when no other venue holds the person |
| Its email goes to `test_mail_to` alone, and nothing is pushed to a device | `services/email.ts` and `services/push.ts`, the only two ways out; not their callers |
| It takes no money | `depositAvailability` in `services/deposits.ts` answers "off" for it, whatever the payment settings say. Its clients are shown no bank details (`payToForClient` in `services/pay-to.ts`), and nobody is sent an email when they are changed (`savePayTo`) |

## Making one

A platform admin sends `POST /venues` with `name`, `slug`, `address` and `testMailTo`. There is no form for it. The body is
strict: a misspelt field is refused, so a test venue is never made as a real one by a typing mistake. A wrong address
cannot be corrected: delete the venue and make another under a new slug, since a deleted venue keeps its slug. A venue
with a booking or an event's phase still to come is not deleted (409 `VENUE_HAS_BOOKINGS`): release or cancel those first.

Still shown to a platform admin, on purpose or for now: the set-up page and the stuck-work page, which are where the venue is
looked after; the two lists of layouts (`GET /configurations` and `GET /configurations/reviews/pending`); and the newest saved
guest-flow replay, asked for with no layout or event named.

The address is the venue's data. It is never written in the repository, and only `POST /venues`, the onboarding summary and
`POST /onboarding/managed-workspaces` for a venue that exists, all three a platform admin's, answer with it. `PUBLIC_VENUE_COLUMNS` leaves it out, and `PATCH /venues/:id`, which the venue's own
administrators may use, never reads it back.

Two things to know when setting it up:

- The public enquiry form files an enquiry only at a venue whose slug is in `TWIN_PUBLIC_VENUE_SLUGS`, a test venue
  included.
- A platform admin finds the venue by its id or its workspace. The Admin page's list of venues is filled from `GET /venues`, so
  the venue is not in it: its rooms are added with `POST /venues/:id/spaces`. Its own team sees it as any team sees its venue.

## Before a live check

- **Sign in as someone of the test venue, not as a platform admin.** A platform admin's desks and bell leave the venue out, so
  work that was done there looks lost.
- **Open its planner by a layout's own id.** "Plan" in the menu opens the first venue of the public list, a real one, and a
  layout begun there is written there.
- **Do not reply to an email from it.** The sender's name and the reply address are the deployment's own, so a reply goes to the
  real venue's inbox.

## Going back

Once a test venue exists, **release or cancel what is still to come in it, then delete it (`DELETE /venues/:id`), before the
API goes back past this change.** While something is still to come the deletion is refused (409). Older code does not know the
mark: it would put the venue on the public list, and its emails would go to whoever they are written to.

## What still works, on purpose

A read that names the venue, or one record of its, goes on working: the venue by its id, a room, a proposal by its link, an
enquiry sent to its slug. None of them tells anybody that the venue exists who was not given its id, slug or link. Search
boxes find its records too: a platform admin who types a test guest's name gets the test guest.

The jobs that run over every venue (retention, clean-up, reminders, escalations) run in a test venue too. That is wanted:
they are part of what is checked, and old test records are removed by the same rules as anyone's.

## Email

`sendEmail` does not take a venue. Each email's idempotency key names the record it is about (`enquiry-approved:<enquiry id>`),
and `services/email-venue.ts` reads the venue from that record. For a test venue the recipient is replaced, the subject
starts with "[Test venue]", and the `email_sends` row names the address it really went to.

- If the venue cannot be read, nothing is sent, and `email.venue_unread` is logged.
- If the stored address is not one plain address, nothing is sent, and the row says `not_sent`. The column's check already
  refuses such an address.
- If the record no longer exists, its venue cannot be known, and the email goes as it always has. Every caller stores the
  record before it sends.

**A new kind of email must be added to `EMAIL_RECORDS`.** `test-venue-messages.test.ts` reads the source for the keys callers
make and fails while one is missing. It also fails if a second file calls the mail, push or payment provider.

## Push

A device cannot be redirected to an address, so a test venue's notice is recorded in `push_sends` as `not_sent` and handed to
no push service.

## A new list or figure over every venue

Add `outsideTestVenues(<the column that holds the venue>)` to its `WHERE`, the count's as well as the rows'. A query already held
to one venue does not need it.

## Tests

`test-venue.test.ts` and `test-venue-messages.test.ts` read what the routes and services ask of the database, without one.
`test-venue-postgres.test.ts` (the platform database gate) seeds a marked venue beside an ordinary one. The refused deposit is in
`deposits-postgres.test.ts`.
