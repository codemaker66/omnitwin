# Erasure requests

Written 26 October 2026 and rewritten 13 November 2026 (release audit people-privacy-5). The privacy page
says a person can ask us to delete their enquiry sooner, and that enquiries that did not become bookings,
and the contact record of somebody with no booking or contract, go 24 months after our last contact. A
contact record with a booking or a contract is kept with it, for as long as the booking's own records.

- **The erase route** (below) erases a person who has no booking and no contract, in one transaction, and
  says exactly what it did.
- **The nightly 24-month pass** (below) does the same for people we have not been in touch with for 24
  months, and for enquiries nobody holds.
- **By hand** (sections 1 to 4): a person the route refuses (a booking or a contract the venue keeps), an
  account, and the few stores the route leaves, listed under the route.

**The clock:** one month from the day the request arrives (UK GDPR Article 12(3)).
Write the date down when it arrives.

## 1. Receive and record

1. Confirm who is asking: reply to the email address on the enquiry, not to a new one. A caller who gave no address
   (T-1024): ring the number on the enquiry.
2. Start an entry in the erasure log (private, never in this repository). Write:
   - the date received and the deadline (one month later);
   - the venue;
   - the ids you find in step 2 (ids only, never the name or email);
   - how it was erased (the route, or by hand), and the ids of any Neon snapshot taken for it.

   The [disaster-recovery](disaster-recovery.md) page relies on this log: after a restore from backup, every
   erasure in it since the restore point is done again, route and by hand alike. The route's own audit rows
   are in the same database and are lost with it, so **log every request, route or not**.

## 2. Find everything (read-only)

Find the person and everything that carries them, at **one venue**: `:venue_id` is the venue the request is
about, `:email` the address on the request (lower-cased). Read only; change nothing yet. An address another
live person at the venue also holds (a couple sharing one inbox) identifies nobody alone: go by the person,
not the address, and leave what is the other person's. An enquiry a colleague wrote down from a phone call can hold no
address at all (T-1024): find it by its number, `guest_phone`, compared by its digits (`07700 900123` is
`+44 7700 900123`), and only when no other live person at the venue holds that number. A deal made from their enquiry that another live person
now leads (a PA enquired; her director became the main contact) is that person's, with its proposals, events and
bookings: only the erased person's name leaves it.

| Store | What it holds | How to find it | Route |
|---|---|---|---|
| `contacts` | name, email, phone, given/family name, job title, role, postal address, notes, import ids | `venue_id = :venue_id and lower(email) = :email`, plus every tombstone whose `merged_into_id` chain leads to it (a merged-away person keeps its details) | cleared, row kept |
| `contact_points` | emails and phones | by `contact_id` | deleted |
| `account_memberships` | role label | by `contact_id` | cleared |
| `client_accounts` | a household's name, address, notes, VAT number | the person's own household (they are its only live member); one they belong to with another live member | their own: cleared, row kept. Shared: stays the other member's (one they led is handed to them), their name taken out |
| `record_merges.snapshot` | a full copy of a merged person, their contact points, fields copied between records | `survivor_id` or `merged_id` in the person's ids | the copy cleared |
| `enquiries` (and `enquiry_status_history`) | name, email, guest name/email/phone, message | linked to them (`contact_id`), or linked to nobody and sent from an address only they hold, or, with no address on it, from a number only they hold | deleted |
| `enquiry_replies` | the letters the venue's team sent from the Enquiries desk: the address each went to, its subject and its words | by `enquiry_id` | deleted with the enquiry (the database does it). A letter on somebody else's enquiry that names them stays (**by hand**: read the text) |
| `files`, context `enquiry` | a file sent for an enquiry: the name it had on the sender's device (`filename`) and the file itself, in the private bucket | by `context_id`: the enquiries above | goes with its enquiry: the nightly clean-up deletes the object, then the row, in the next nights once the enquiry is deleted and the file is a day old, no more than ten of these files a night and the oldest first. The run's log counts them (`sent for an enquiry that is gone`) and says how many more wait; one whose object could not be deleted is counted as kept and tried again the next night. A file of an enquiry that stays, stays: look at it **by hand**, and where it has to go a developer deletes the object first and then its row (no route deletes one) |
| `guest_leads` | email, phone, name | `lower(email)` = one of their addresses or their enquiries'. No venue: kept while any enquiry anywhere uses the address | deleted |
| `email_sends` | recipient, subject | receipts about their enquiries, and of the letter that opened an event's own page to them (the key carries the enquiry's id, or that of their row in `event_participants`); others by `lower(recipient) = :email` | those deleted; others **by hand**. On somebody else's letter about an event of theirs, a subject that says their name is emptied |
| `event_plan_notifications` | an enquiry's in-app notice ("Morag Smith enquired about …"); notices about their proposals and their Diary holds | the venue's notices opening with the enquiry's name, address or number within ten minutes of its arrival, or pointing at their proposal, a change copying them, or their booking; the Diary's notices about another hold that say their full name, as the booking that went, moved back or stood over it; the notice that a booking is ready to confirm, or that another is confirmed over a hold, by the booking its link opens | deleted, or their name taken out. An enquiry notice another enquiry kept here could equally have written stays (**by hand**) |
| `proposals`, `proposal_versions`, `proposal_share_tokens` | accepted name, title; every text of each version sent (title, message, summaries, quote lines, the occasion); the client's link | by their enquiry or deal; on someone else's proposal, by the name they typed to accept | accepted name cleared (on someone else's, their name taken out), name taken out of every version text (the version's digest made again; another person's proposal with a contract or deposit keeps its versions), their links revoked |
| `proposal_comments` | what the client wrote: author name, email, words | on their proposals; on someone else's, signed with an address only they hold, signed with their name (in any case: a field that is only a name), or under their name in the change feed | on their proposals: client comments deleted (one signed with an address another live person holds is that person's: kept, without the erased person's name), staff comments lose the name. On someone else's proposal: kept for that client, without their name and address |
| `proposal_status_history` | notes, including the client's words when they asked for changes or accepted, and the note a colleague wrote with an acceptance given by phone, by email, on paper or in person | on their proposals | client notes cleared; staff notes lose the name. How and on which day an acceptance came stays: it names nobody |
| `event_plan_changes` | the client's name (`actor_label`) and words copied into the event's change feed | `source_kind` `proposal_comment` (the comment's id) or `proposal_response` (the proposal's id); a client change on someone else's proposal labelled with their name (an acceptance they typed it into); other changes on their events | the copies of their own proposals' answers deleted; the rest lose the name, a client's label included (a member of staff's label stays) |
| `opportunities`, `opportunity_status_history` | deal title ("Wedding — Morag Smith"), next action, the note written when the deal moved stage (closing one requires it) | by `primary_contact_id` or `source_enquiry_id` | name taken out |
| `activities` | the calls and notes the team kept (`body`), each on one or more of a person, an organisation or household, an enquiry, a deal, an event and a booking | by any of its links: `contact_id` (them and every record merged into them), `client_account_id` (their household, one they share with somebody included, and the organisations they lead), `enquiry_id`, `opportunity_id`, `event_id` and `booking_id` (the rows found above and below); and by their full name or their address in the words of any other note of the venue | on them, an enquiry that is deleted, an event made for such an enquiry that nothing else is left on or their own household, and on nothing else: deleted. On anything the venue keeps as well: stays, name taken out |
| `bookings`, `booking_status_history`, `events`, `event_phases` | Diary titles, the note staff type on a Diary transition (a release), event name, client name, notes, phase notes | from their enquiries; on their deals', households' and organisations' events, and on events made from their proposal's layout (`event_configuration_links`) | name taken out; a client name that is only their full name, in any case and spacing, becomes "Erased" (a booking the venue keeps refuses the route) |
| `booking_supplier_arrivals`, `booking_supplier_arrival_events` | who comes to the building for a booking: the supplier's name, times and door, who to ring on the day (`contact`) and the office's note (free text that can name the client or a supplier's person), and the door's marks, with the names of the staff who marked a supplier in and out (`arrived_by_name`, `left_by_name`, the history's `actor_name`) | by `booking_id`: the bookings above. A supplier's own contact who asks is not in the People Book: find their arrivals by the name or number in `contact` | contact and note: name taken out, the revision moved so a form opened before cannot save them back (the nightly clean-up clears both a year after the booking ends in any case). The supplier's name, times and door, and the staff names on the door's marks, are **kept** as the venue's record of who was in the building (Blake, 12 November 2026), after a member of staff's account is deleted too. A supplier's own contact: clear their `contact` and any `note` naming them **by hand**, or with the office's Change |
| `venue_nights`, `venue_night_items`, `venue_night_item_photos` (and their pictures in `files`, context `night_close`) | what the floor writes down when the building is shut: things used, things damaged and notes about the building (`words`), the office's note on a charge (`charge_note`) and on the night (`review_note`), photographs of damage, and the names of the staff who wrote, closed and reviewed | every night of the venue whose words name them, whoever's booking it was; the photographs by `booking_id`: the bookings above that are theirs | full name and email address taken out, the thing's revision and the review's time moved on so a page opened before cannot save them back. The photographs of what was written on their own bookings go, and their pictures with the nightly clean-up, within two nights; one on somebody else's booking, or on none, stays (**by hand**: nobody can search a picture for a face, so look at the nights they were in the building; every photograph goes twelve months after its night in any case). What was written before the erasure and still waits on somebody's device arrives when that device finds a connection, up to seven days later, with the name in it: look through the nights they were in the building once more after seven days. What was used, broken and charged, and the staff names, are **kept** as the venue's record of its building |
| `hallkeeper_progress`, `hallkeeper_unticks` | the setup sheet's ticks and the last time each row's tick was taken off: the row (an item and its place in the room), the number, when, and the account of the member of staff who did it (`checked_by`, `unticked_by`, an id) | by layout and event | **kept** while the layout and the event are: staff's own act on the room, and no guest is named. An account is emptied in place (step 3's last item), so its id then names nobody |
| `sheet_line_changes` | one line of an approved setup sheet that the venue changed: the note it was changed to (`note`) and why (`why`), both free text that can name anybody; the numbers before and after, when, and the accounts of whoever changed it and whoever looked at it on another plan of the room (`changed_by`, `looked_by`, ids) | every change of the venue whose words name them by their full name (in any case) or an address of theirs, whoever's event it was | their name taken out of the note, which the floor sets the room by, or the note whole where it names them in other letters than they are on record in; a reason that names them goes whole. The change, its number and when it was made stay, and `words_removed_at` says that words went (the one change to them that the table allows: migration `*_sheet_line_changes`). A removed note reads "Its words are no longer kept". The nightly note removal takes both whole with the notes of the layout. An account is emptied in place (step 3's last item), so its id then names nobody |
| `gangway_decisions` | what the venue decided on a tight gangway of a layout sent to it: the note (`note`), free text that can name anybody; the place, its width, the decision, when, and the account of whoever decided (`decided_by`, an id) | every decision of the venue whose note names them by their full name (in any case) or an address of theirs, whoever's event it was | their name taken out of the note, or the note whole where it names them in other letters than they are on record in. The decision stays, and `words_removed_at` says that words went (the one change that the table allows: migration `*_gangway_decisions`). The message that took the note to the planner (`configurations.review_note`, `configuration_review_history.note`) is reworded in the same way. The nightly note removal takes the note whole with the notes of the layout, and the same words out of that message. An account is emptied in place (step 3's last item), so its id then names nobody |
| `threads`, `messages`, `requests`, `request_status_history`, `event_plan_change_acknowledgements`, `event_day_issues`, `task_completion_events`, `ops_status_updates`, `layout_variants` | the team's conversations and requests (with their resolve notes), acknowledgements, issues logged on the day (with their escalation notes), task notes, the day's status lines (a task's move quotes its title) and layout variants (name and notes) about those bookings and events | by booking, event or request | name taken out; a message's author that is only their full name, in any case and spacing, becomes "Erased", and so does the name of the client who asked for a request or took a step of it. A member of staff keeps their own name on both, also when it is the same one |
| `event_participants` | who the venue let in to an event's own page: an address, the name staff gave with it, the account that took it up, and who added or removed them and when. Somebody taken off keeps the row, marked removed | by `lower(email)`: one of their addresses or their enquiries' that no other live person at the venue holds; by the account (`user_id`) whose sign-in address is one of those now; on an event of theirs, by their full name in `name`; on any other event, by their full name | theirs: deleted, the ones they were taken off included, each with the record of its letter. On somebody else's: the row stays, its name cleared. One of somebody the venue has no record of: deleted 24 months after the event (the pass, below) |
| `handoff_packs`, `beo_documents`, `ops_tasks`, `snapshot_diffs` | a handoff pack's summary and label, the BEO compiled from it (title and body copy the event's name and notes), its tasks (they copy access and phase notes) and the diffs between its versions | packs compiled for their events or from their layouts | name taken out |
| `configurations`, `placed_objects`, `plan_documents`, `configuration_layout_revisions`, `configuration_sheet_snapshots` | a layout's name and planner instructions: the day-of contact the hallkeeper rings (name, role, phone, email), special instructions, access and accessibility notes, phase-deadline reasons; the pieces placed on it (a piece's note, label, chair style and centrepiece, and what other parts of the platform keep on it); for a layout kept as one stored document (`plan_documents`; none before saving in the new planner is opened) the same words, all but the notes, again in that document, with the account that saved it last (`updated_by`, an id); the layout's saved revisions; each event sheet freezes a copy, its layout's name with it; the sheet of a version sent to the venue as a stored document holds that document as it was sent, too, with the id of the account that sent it (`payload.plan`; none before sending from the new planner is opened); and a legacy sheet may hold a public PDF address | the layouts of their enquiries, of the proposals around them, of their events and the nearby ones (a staff link, a layout variant), and, when they asked to be erased, those an account of theirs owns (`configurations.user_id`; the route below says whose account counts) | a day-of contact who is them (their full name in any case, an address, or a phone number of theirs, from their record, their points or their enquiries, that no other live person at the venue holds: an office line or a household landline identifies nobody alone) cleared; their name out of every other text, the pieces' texts, the stored document, the document frozen in a sheet, the revisions and the layout's name. "Erased" can be longer than the name it stands for: a piece's text that fitted its field is cut to fit it still, and the stored document and the pieces still say the same; a document frozen in a sheet is cut by the same rule. The stored document's digest is made again (one that cannot be read keeps its own); a frozen document keeps its digest, which names the version that went, and the venue, room and furniture names frozen beside it stay, being the venue's own. When the stored document was saved, and by whom, stay: an account is emptied in place (step 3's last item), so its id then names nobody. Each layout changed has its count of removals (`configurations.removals`) moved on by one, by which a save made from an older copy, or a send of one to the venue, is told that words have gone (`WORDS_REMOVED`): both ask it of a layout kept as one document, and no save of a layout kept as rows asks it yet; a changed sheet loses its PDF address and keeps its source hash |
| `plan_sends` | each time a layout kept as one document went to the venue: the sender's key, the layout's revision, the version that went, when, and the account that sent it (`sent_by`, an id). It holds no name, address or word of the layout | by the layout | **kept**, and goes with the layout. An account that is closed stays as a row and is emptied in place (step 3's last item), so its id then names nobody |
| `decisions` | the reason given for a prepared decision about a booking (free text) | `subject_kind = 'booking'` and `subject_id` one of their bookings, or a booking of a deal another live person leads that was made from their enquiry | erased (set to null), the only change a decision allows (migration 0108): always on a booking pencilled from their enquiries; on the other bookings, when it names them |
| `proposal_contract_versions`, `proposal_contract_signatures` | the client's name and email in the contract, the signer's name, email and browser; on a signature the venue wrote down (`given = 'recorded'`), the signer's name, the way, the day and the colleague who wrote it down, with no email and no browser | on their proposals | **kept**: a contract is kept with the booking's records for six years and no statement can change it (migration 0104), also when nobody has signed it or a recorded signature was taken back. The route refuses (`PERSON_HAS_CONTRACT`). Where the venue keeps terms of its own a contract is prepared the moment a client accepts, so everybody who accepts from then on has one. Their name as the signer of **another** client's contract stays: it is that client's record |
| `proposal_contract_signature_notes`, `proposal_contract_signature_withdrawals` | the free words a colleague wrote beside a recorded signature, and beside one taken back ("Jane brought it in") | on their proposals; on any other proposal at the venue, by their full name (in any case) or an address of theirs in the words | on theirs **kept** with the contract, and the route refuses; on someone else's, the words are taken out whole and the signature stays (the one change these tables allow: migration `*_agreements_recorded`) |
| `venue_contract_terms` | the venue's own terms, with the account that saved them last (`updated_by`, an id) | one row a venue | **kept**: the venue's own words, about no client. A client's name typed into them by mistake is **by hand**, in Venue settings |
| `venue_billing_details` | who the venue is on paper and how its prices stand with VAT: the name and the address on invoices, the company number, whom to ask about a bill, the VAT number, with the account that saved them last (`updated_by`, an id) | one row a venue | **kept**: the venue's own particulars, about no client, also where a client has the same name. Where the venue is one person, the name and the address are that person's own; they change or empty them themselves, in Venue settings, under Billing details and VAT |
| `venue_payment_plans` | when the venue's clients usually pay: shares and days (`parts`), no word that anybody types, with the account that saved them last (`updated_by`, an id) | one row a venue | **kept**: about no client |
| `venue_pay_to` | where the venue's clients pay by bank transfer: the name on the account, the sort code and the account number, with the account that saved them last (`updated_by`, an id) | one row a venue | **kept**: the venue's own, about no client. Of a venue that is one person they are that person's own bank details, and changed or taken away **by hand**, in Venue settings by an administrator. The audit log (`venue_pay_to.changed`), the notices and the emails to the venue's administrators and managers say who changed them and when, never a number |
| `venue_pay_to_revisions` | the same three details, or none, as they stood after each change that was ever made, with the account that made it (`changed_by`, an id) and when | rows of the venue | **kept** with the venue's payment records: which account a client was told to pay into on a day. About no client. Of a venue that is one person they are that person's own bank details, and they stay when the present ones are taken away. A trigger refuses every change and removal: a person who asks for theirs to go is told so, and the release owner decides. How long they are kept is still to be said by the owner; six years are proposed |
| `proposal_bill_to` | whom an accepted proposal's invoices are made out to, as the client or the office wrote it: a name, a postal address and the client's own reference, with the side that gave it, the colleague who wrote it down (`updated_by`, an id) and when. Where these words were taken out the row stays as the mark of that: when (`cleared_at`), by an erasure or because the time was over (`cleared_for`), and no word of what was there | on their proposals; on any other proposal at the venue, by an address of theirs in the words, or by their name ([how it is found](#how-their-name-is-found-in-whom-invoices-are-made-out-to)) | on theirs: emptied, with the title and the messages of the proposal; where the proposal has a contract or a deposit the route refuses first. On someone else's: where the name or the address names them the row is emptied, because the postal address may be theirs, the client's page asks again and the desk says on which day the details were removed; where only the client's own reference names them, their name leaves that and the rest stays. The count of the saves goes on either way, so a form opened before cannot save the old words back. Where the name could be another living person's in the venue's People Book too, the row stays as it is and the route names the proposal ([when](#how-their-name-is-found-in-whom-invoices-are-made-out-to)). The 24-month pass empties the row of a proposal of nobody's too, and at night another client's only once that proposal is at rest (below) |
| `venue_hold_rules` | what the venue fills in on every new hold: how long a client has to decide, and the next step in the venue's own words (`next_step`), with the account that set it last (`changed_by`, an id) | one row a venue | **kept**: the venue's own words, about no client. A client's name typed into them by mistake is **by hand**, in Venue settings, under Holds, and on the holds placed by it since (`bookings.next_action`) |
| `venue_numbers_told`, `event_numbers_told` | the names of the departments that are told an event's guest numbers, with the account that set the list last (`changed_by`, an id); and each time a colleague said that one of them knows the numbers, or took that back: the department's name, the numbers, the account (`said_by`, an id) and when | one row a venue; by event | **kept**: the venue's own words for its departments, about no client, and which colleague told whom. No statement changes or deletes a row of `event_numbers_told`. A person's name typed as a department's is **by hand**: taken off the list in Venue settings, under Who is told the numbers; where it was pressed for, tell the release owner, because only a migration can take it out |
| `proposal_deposit_requests`, `deposit_payments` | the deposit and its payment record | on their proposals or events | **kept** for six years with the booking's records; the route refuses |
| `payments` | money the venue recorded itself: amount, way, day, a reference and a note in staff's words (a transfer often names who paid), who recorded it, and of money given back which payment it was | on their proposals; on any other proposal at the venue, by their full name (in any case) or an address of theirs in the reference or the note | on theirs **kept** for six years with the booking's records, and the route refuses (`PERSON_HAS_CONTRACT`); on someone else's, the reference and the note are taken out whole and the money stays (the one change the table allows: migration `*_payments`) |
| `booking_confirmations` | what a booking was confirmed on by the venue's rule: the rule, the records it rested on, who confirmed it, and for an exception the reason in staff's words | on a booking pencilled from their enquiries; on any other booking at the venue, by their full name (in any case) or an address of theirs in the reason | the reason is taken out whole and the rest stays (the one change the table allows: migration `*_confirm_rule`) |
| `quotes`, `follow_up_tasks` | staff-written text that may name the person | by `enquiry_id`, `proposal_id` or the deal | **by hand**: read the text |
| `users` | email, name, phone, organisation | only if the person has an account | **by hand** (step 3's last item) |
| `remembered_dietary_notes` | an allergy note | by the person's user id | **by hand** |

**A booking or a contract changes the answer.** An enquiry that became a booking, and its contract and
deposit, are kept for six years after the financial year of the event (the privacy page's accounting rule).
Erase the contact details nobody needs for that, keep the booking's records, and say so in the reply.

## 3. Erase by hand, in one transaction, rehearsed first

Only for what the route refuses or leaves. Run the change twice:
1. **Dry run:** inside a transaction that ends `ROLLBACK`, with a count check after each statement.
2. **Real run:** the same transaction ending `COMMIT`.

Take a Neon snapshot first, as for any hand change to production, **with an expiry no more than 14 days
away**, and write its id in the erasure log. A snapshot that never expires
keeps the erased person past the privacy page's promise that backups lose them within 14 days.

- **The person and every tombstone of theirs:**
  - Set `name = 'Erased'`, and set `email`, `phone`, `given_name`, `family_name`, `job_title`, `role_label`,
    `postal_address`, `notes`, `source_system` and `source_id` to null.
  - Set `erased_at = now()`, and `deleted_at = now()` where it is still null.
  - Keep the rows, because bookings and history point at them. An erased person is no longer live anywhere, and a
    merge involving them can no longer be undone (`ERASED`).
- **Their contact points:** delete them. **Their membership role labels:** set to null.
- **Their own household:** set `name = 'Erased'`, and `address`, `notes`, `website`, `vat_number`,
  `source_system` and `source_id` to null. A household another live member stays in is that member's: if the
  erased person led it, make the other member its main contact; take only the erased person's name out of its
  name and notes.
- **Decision reasons:** on bookings pencilled from their enquiries, and on any other booking where the reason names them,
  set `decisions.reason` to null (nothing else in a decision can change).
- **Merge snapshots that mention them:**
  - in `person`, keep `id` and the timestamps, and set the other fields to null or `'Erased'`;
  - set `contactPoints` and `survivorFilled` to `[]`, and each membership's `roleLabel` to null.
- **Calls and notes about them alone:** delete the `activities` rows that are on the person, on their enquiries that
  go or on their own household, and on nothing else. Do this before the enquiries: a note has to be on something, so
  the database refuses to delete an enquiry that is all a note is on (`activities_linked_check`). Then those on an event
  that was made for such an enquiry and has nothing else left on it: no booking, layout, deal or anything else points at
  it. An event in use keeps its notes, with their name taken out.
- **Unbooked enquiries:** delete them; their status history and the letters sent about them (`enquiry_replies`) go
  with them, and links from other tables are set to null. A booked enquiry is kept, with `guest_name`, `guest_email`,
  `guest_phone` and `message` set to null where the booking does not need them; delete its `enquiry_replies` rows too,
  unless the booking needs what they say.
- **`guest_leads`:** delete the row, unless an enquiry anywhere still uses the email.
- **`email_sends`:** delete the person's rows (they are delivery receipts).
- **What the client wrote:** delete their `proposal_comments`, the `event_plan_changes` copying them (their
  notices go with them), and set the client's notes in `proposal_status_history` to null; null `accepted_name`
  on unbooked proposals.
- **Notices:** delete the enquiry's in-app notice and the notices about their proposals.
- **Whom an event's page lets in:** delete the `event_participants` rows under their addresses (`lower(email)`) and under
  their account (`user_id`), the ones they were taken off included, and set `name` to null on anybody else's row that
  gives their full name. Closing an account ends its rows and deletes none.
- **Staff text:** edit any free text that names the person in the stores above.
- **A layout kept as one document** (`plan_format` 2; none before saving in the new planner is opened) says a piece's words, all but its note, twice: on
  the piece (`placed_objects.metadata`) and in `plan_documents.document`. Each version sent to the venue as a document
  (none before sending is opened) says them again, as they were sent, in its sheet (`configuration_sheet_snapshots`, under
  `payload.plan.document`): reword that copy too, keep every text within its field's length, or the version can no
  longer be read, and leave its `contentDigest`. Do not change the first two with SQL alone: the
  document's digest has to be made again by the platform's own code (`planStoredContentDigest` in `packages/types`),
  and the check that would report a layout whose pieces and document differ (`scripts/run-plan-nightly.ts`) runs on no
  schedule yet. Use the route, or have a developer change both in one transaction that also adds one to
  `configurations.removals`. The database refuses a change to such a layout's
  pieces (`VP001`) unless the transaction has first said which writer it is:
  `select set_config('venviewer.plan_rows_writer', 'erasure', true)`.
- **An account, if they have one:** run the route first. It finds the account by its sign-in address, which the second
  step below blanks. For a person the route refuses, reword the layouts under the account by hand first, as above
  (`configurations.user_id`). Closing an account leaves a customer's own layouts under it, so somebody who closed theirs before
  they asked is still found; one that had a role at a venue or on the platform loses them. Then:
  1. delete the user in Clerk (the webhook unlinks it);
  2. then set the `users` row's `email` to `erased-<user id>@erased.invalid`, `name` to `Erased`, and
     `display_name`, `phone` and `organization_name` to null;
  3. remove any remembered allergy note (`note` null, `removed_at` set, which keeps the consent record without
     the note).

## 4. Confirm

1. Run step 2's queries again: each should find nothing, or only what a booking or a contract keeps. The `files` of
   an enquiry that went are still there until the clean-up has taken them, ten a night at most: look at them again once its
   log says that none waits, before you reply.
2. Reply to the person: what was erased, what is kept and why (a booking's or a contract's six-year rule), and
   that backups lose it within 14 days.
3. Throw away the note of their postal address, if it is still there, and close the entry in the erasure log with the date.

## The erasure route

**Before you run it, look at whose addresses, numbers and names stand on the record.** A record made from an enquiry has the
address and the number it was sent with, under the name of the client. When a planner or a PA sent it, those are the planner's:
the route would then take the planner's account for the client's, clear the planner as the day-of contact of every layout made
under it and of the sheets issued from those, and take their address out of the rest. It answers with its counts, and none of it can be undone. The
name on each enquiry filed under the record counts as theirs as well, and the enquiry is deleted, whichever client it was about.
The files sent for that enquiry go with it, the venue's own papers among them.
- Where an address, a number or a name on the record or on its enquiries is somebody else's, first add that person to the People
  Book here with it, as a record of their own. The route then leaves it alone everywhere, with the account and the layouts under it.
- Where an enquiry filed under the record is about somebody else altogether, the route deletes it all the same: keep what the venue
  still needs of it first.
- **Write down the person's postal address**, from their record and from their organisation's. What is looked for by hand afterwards
  (below) needs it, and once the route has run nothing says what to look for. Note it where the request itself is kept, on its paper or in
  its folder: not in the erasure log, which holds ids only, and not in Venviewer. Throw the note away as soon as the search by hand is
  done, on the same day, and before you close the entry (section 4).

**Somebody with an account and no record here** (they made a plan and never enquired, or the 24-month pass below erased their record
and left their plans) answers 404. Add them to the People Book with their sign-in address, and run the route on that record.

`POST /people/:personId/erase` (the venue's administrators and managers; another venue's person is not found; a
record merged into someone else answers `MERGED` with who to erase instead) erases, in one transaction:
- the person and every record merged into them: every personal field above cleared, the rows kept;
- their contact points and membership role labels;
- the merge snapshots that copy them;
- their own household's name, address, notes and VAT number. A household they belong to with another live member
  stays that member's (one they led passes to them), and only their name leaves its name and notes;
- their enquiries at the venue: linked to them, or linked to nobody and sent from an address only they hold, or, for a
  call written down with no address, from a number only they hold (T-1024). An
  address or a number another live person at the venue holds finds nothing: the other person's enquiries, comments and
  lead stay. Each enquiry goes with its status history, the venue's email receipts for it and its in-app notice;
- the calls and notes the team kept on them, on those enquiries or on their own household, and on nothing else, and
  those on an event made for one of those enquiries once nothing but notes is left on it. One
  that is also on something the venue keeps (a deal, an event in use, a booking, an organisation, another person) stays
  there, without their name;
- the guest lead of each of their addresses, and of the addresses their enquiries came from, when no other
  enquiry uses it;
- what the client wrote on their proposals (comments and answers, signed or not), every copy of those words in the
  change feed and its notices, the client's status notes, and the name typed to accept. Their share links are
  revoked, so a link stops working for anyone it was forwarded to as well. A comment there signed with an address
  another live person holds is that person's: it stays, without the erased person's name;
- what they wrote on **someone else's** proposal (signed from an address only they hold, or under their name: an
  acceptance a PA typed for her director) is that client's record: it stays, with every copy in the change feed and
  notices and the name typed to accept, without their name and address;
- what let them in to an event's own page, and what did before they were taken off it: found by their addresses, their
  enquiries' and the account that took it up. On an event of theirs a row under an address nobody knew goes by their full
  name. A row that is somebody else's stays and loses the name when it is theirs;
- a deal made from their enquiry that another live person leads stays that person's, with its proposals, comments,
  acceptance and share links: only their name leaves it;
- a deal or a proposal of theirs given to another client since stays that client's, and so do the proposals under such a
  deal; the event a date of theirs was moved out of stays as it is. Only their name leaves these. They are found by the
  ids kept when each was given on (`general_audit_log`, `record.given_on`, with no names);
- the layouts at this venue that an account of theirs owns, whether or not an enquiry, a proposal or an event leads to
  one, such as a plan they made and never sent, or one they deleted: only their name and addresses leave those. The
  layout stays, and so does the account (step 3's last item). An account is theirs when its sign-in address is on their
  own record here and on no other live person's. An address that stands only on an enquiry of theirs does not count.
  But a record made from an enquiry has the address it was sent from, which can be a planner's: look first, as said above;
- their full name and addresses, wherever they appear as whole words in the text the venue keeps: deal titles, next
  actions and stage notes, every call and note of the venue, Diary bookings and their events (name, client name, notes, phase notes),
  the reference and the note of a payment recorded by hand on any other proposal at the venue (these go whole, and the money stays),
  the note beside a signature the venue wrote down on any other proposal, and beside one taken back (whole too, and the signature stays),
  whom the invoices of any other proposal are made out to (all of it goes where the name or the address names them; from the client's own reference only the name goes: by a narrower rule than the rest of this list, below),
  why a booking was confirmed without all the venue's rule asks for (whole, on a booking pencilled from their enquiries, and on any other that names them; what it was confirmed on stays),
  the note that a line of any approved setup sheet of the venue was changed to, and why (the reason goes whole; the change stays),
  a supplier's contact and the office's note on those bookings (the supplier's name and the door's marks stay), proposal titles and the versions sent (title and message; another person's proposal with a contract or deposit
  keeps its versions), staff comments and status notes, change feed entries and notices. The reason given for a
  decision is erased on a booking pencilled from their enquiries, and on their other bookings and the nearby deal's
  where it names them. A full name is two words or more; it matches as written, in every casing
  it was written in ("isla erasable" typed into an enquiry as well as "Isla Erasable" on the record); an address
  matches in any case, and only where it stands by itself: `smith@example.test` leaves `anna.smith@example.test`,
  which is somebody else's. A full name another live person at the venue also goes by is left: that text may be theirs.
  Somebody who gave no name is filed under the number they rang from (T-1024). It is taken out of the same texts as a
  name is, as it was written there, unless another live person at the venue holds it.
  "Erased" can be longer than the name, so a text that filled its field is cut at its end to fit it still: a layout's
  event details, a sheet and a proposal sent can be opened afterwards as before.
  Their answers on someone else's proposal are found by their address, by their full name typed to accept or to sign
  a comment (in any case), or by their full name on the client's change in the feed, so a client who is not in the
  People Book and has the same full name loses it there too.

It answers with the counts and writes a `people.erased` row to `general_audit_log` with them (no names). `notes` counts
the calls and notes that were deleted; one that stayed without their name is among `reworded`. `eventPages` counts the
rows that let them in to an event's page and were deleted.
Beside the counts, the answer and the audit row name the proposals whose words about invoices it touched, by id (`billTo`): `emptied`,
where everything went; `reworded`, where the name went from the client's own reference; and `leftToNamesakes`, where the words that name them
name somebody else in the People Book as well, so those were not changed: the very name, the name turned round (Craig Stuart, Stuart Craig),
or one of two people filed as one ("Sarah & James Smith" are also Sarah Smith and James Smith). Read those last ones yourself, and empty by hand
(below) what is the erased person's. Look through `emptied` too: a living client whom the People Book has by an initial, a short name or a title alone
("J Smith", "Jim Smith", "Mr & Mrs Smith") cannot be told from a James Smith who is erased, and neither can two people filed as one in a less
usual way ("Sarah Jane & James Smith", "Sarah & James Smith, Glasgow", "Smith (Sarah & James)"). Where a proposal there is another client's, ask them again. The desk says on the first ones that the details were removed, and when, never why.

### How their name is found in whom invoices are made out to

These are a few words that somebody typed by hand, and often another client's own address. Taking those by mistake is as bad as leaving the
person's, so a name is found there only as follows. Case, accents, apostrophes, hyphens, marks that nobody sees, a title before the name and
letters after it make no difference anywhere, and "Weiß" and "Weiss" are one.
- **In the name:** where the whole of what is said of one person is their full name, surname first or last. "and", "&", "+", "/", a comma
  and a new line part two people. "Effie and Tom Paymaster" names both, and "Mr and Mrs Tom Paymaster" names Tom. More names than the
  person has are somebody else ("Mary Ann Smith" is not Ann Smith), but for one middle name or its initial that the People Book has. An
  initial in the People Book is not asked for.
- **In the address:** only where their name is all that stands between two commas or line ends, with no number before it on that line and no
  word of a place in it, such as House, Road or Church. Lane, Drive, Court, Close, Hall, Grove, Parade and Bank are not among those words,
  because they are surnames too: "Victoria Lane, Glasgow" goes with somebody called Victoria Lane, and the answer names its proposal.
- **In a list of three the order decides.** "Tom, Effie and Una Paymaster" names Effie Paymaster, "Effie, Tom and Una Paymaster" does not: that
  one is found by hand, by the surname.
- **In the client's own reference:** only the whole name in one run of words, and never one word of it.
- **A name of one word** ("Rosalind"), or an initial and a surname, is found in the name alone, where it is all that is said of one person,
  as it is on the record.
- **Where the person's own record is of two people** ("Sarah & James Smith"), neither of the two is looked for alone, nor the pair written the
  other way round, nor their names in somebody else's address. Search for those by hand, by the surname.

It refuses, changing nothing:
- `PERSON_HAS_BOOKING`: a confirmed booking, or a live provisional one, from one of their enquiries or on an event
  of theirs (an event one of their enquiries was booked into, even when the date was confirmed on the event itself;
  the event of a deal, or an organisation, they are the main contact for; the event of a household they belong to;
  an event made from their proposal's layout). A booking on the event of a deal another live person leads is that
  person's, even when it was pencilled from their enquiry.
  A released or lost hold is not a booking;
- `PERSON_HAS_CONTRACT`: a contract prepared or signed, a deposit requested, or a payment recorded, on a proposal of theirs;
- `RETRY`: someone changed one of their records at the same moment; try again.

The erasure finds what is theirs with plain reads, then locks it in the house order the other writers use for the
same rows: decisions, bookings, proposals, enquiries, deals, events, layouts, the layouts' pieces and saved revisions
whose text names them, sheets, the changed lines of approved sheets (as a decision's approval, a Diary transition, a proposal's send, save, acceptance,
contract or deposit, a layout link, a phase freeze, a sheet's submission or approval, the handoff compile, a
hallkeeper's sheet tick, the planner and the piece-note retention each take them). Their households are locked before
all of these. A layout's stored document is
taken after its sheets; nothing takes one without its layout. The payments recorded by hand whose words name them come last, after them the notes beside recorded signatures, then whom other proposals' invoices are made out to, and then the reasons kept with a confirmed booking. What lets them in to an event's page is taken after all of these, by its id, as every writer of several such rows takes them. A call or a note holds what it is on while it is written.
One on them, or on an enquiry that goes, is found by the erasure, or finds it gone and is refused (404). One on
something the venue keeps, or on somebody else, is found, or is written after the erasure with the name as it was
typed, as any later note is: read those by hand (below). A hallkeeper's update of an
issue writes only what it changes, so one that waited on the erasure leaves its words reworded. A client's comment or acceptance that
waited on the erasure finds their link revoked and is refused. Every announcement of a proposal's change (the change
feed, the team's notices) is written in a transaction that first holds the proposal. One whose change committed a
moment before the erasure took the proposal waits for the erasure, then is written with the proposal's title as it
now reads; a client's copy is left out, because their link is revoked or what they wrote has lost their name. One
written before the erasure takes the proposal is found by it. A client's answer on someone else's proposal, or a payment
or a signature written down on one, that commits after the erasure's reads counts as made after the erasure.

A booking written from one of their enquiries, or onto one of their events, or a deal or proposal made for them or
given to someone else, or a layout made or taken over under an account of theirs, or a layout linked to one of their
events, or the layout of one of their enquiries or proposals linked to another event, between the erasure's reads and
its locks makes the erasure answer `RETRY` itself (nothing is half-done; try again). A link that waited for the erasure
is written after it, and what it leads to keeps its words: read that by hand (below).

These can still meet the erasure in a circle, a real deadlock that PostgreSQL ends by rolling one side back: two
erasures of one household's members at the same moment (erase household members one after the other); a call or a
note being written on their household and on one of their enquiries, deals, events or bookings at once, which takes the
household last; the demo
layout review; and an enquiry the person sends from their own public-preview layout at that moment. When the erasure
is the side rolled back, it answers `RETRY`. When the other side is, the call or note answers `RETRY` and nothing of it
is kept, the review fails, or the enquiry is kept with no
person, and the erasure completes. That enquiry was not there when the erasure read theirs, so it keeps their name,
address, phone and message, and their address's guest lead stays with it: erase both by hand (below).

A hallkeeper's task tick, logged issue, issue update or acknowledgement, a sheet tick and a handoff compile take
the event or the layout first, so they wait for the erasure instead of meeting it. A tick then writes only its
status, and an issue update only the fields it names, quoting the title as its update returns it; a tick and a
logged issue write their copy in the change feed, and its notices, in the same transaction, so an erasure that comes
after them finds the copy with them; the compile reads only after the lock, so it copies what the erasure left; an
acknowledgement reads its change again and answers that it is not found if the erasure deleted it. Each waits as
long as the erasure, or a people rehearsal (up to its 150-second budget), holds the rows. A request kept waiting
past the API's 30-second connection timeout loses its connection while its write still commits; trying it again is
safe (a tick sent with its idempotency key is answered from the first, an acknowledgement returns the one already
made, an issue update applies the same change again), except for a logged issue: logging it again makes a second
issue, with its own change-feed copy and notices, so look at the event's issues before logging it again.

The nightly note removal waits at most five seconds for a row. Past that it leaves the layout to the next run and
the job ends red. While it takes one layout's notes it holds that layout as a save does, so a save of the layout
waits for it, and so does an erasure. So run an erasure by hand or a rehearsal only while no Scheduled Cleanup run is
queued or under way, and run the clean-up again after one that overlapped.

Then erase by hand what the booking or the contract does not need (section 3).

**Still by hand after the route:** an account (step 3's last item); email receipts sent to their address that are
not about one of their enquiries or an event they were let in to (`email_sends` by recipient: a planner account's review emails, for example);
`quotes` and `follow_up_tasks` text; a payment recorded by hand on another client's proposal that names them as a bank
prints a name, without its accents, with an initial or run together ("JOSE GARCIA", "J SMITH"): search
`payments.reference` and `payments.note`, and take the words out whole (`words_removed_at` with both empty, the one change
the table allows); the note beside a signature the venue wrote down on another client's contract that names them in such a
way: search `proposal_contract_signature_notes.note` and `proposal_contract_signature_withdrawals.note`, and take it out the
same way; whom another client's invoices are made out to, where the narrow rule above does not find them: only their postal address (the
note made before the route ran says it), an initial for a first name that the People Book has in full ("E. Paymaster"), the surname alone, another spelling
("Juergen" for Jürgen), a middle name that the People Book does not have, a firm with their name in it, their name among other words with
nothing to part them, or on a line of the address after a house number or with a word of a place, and one word of a name in an address or
a reference: search `proposal_bill_to.name`, `.address` and `.reference` by the surname and by the first line of the postal address, and read
the proposals that the route's answer names under `leftToNamesakes`. Do not delete such a row, or a page that is still open puts the words
back: empty it as the route does (`name`, `address`, `reference`, `given_by` and `updated_by` null, `cleared_at` now, `cleared_for`
'erasure', `revision` one more); a reason for confirming a booking that prints a name in the same way: search
`booking_confirmations.exception_reason` (`reason_removed_at`); a line of a setup sheet that was changed with a note or a
reason naming them in the same way: search `sheet_line_changes.note` and `sheet_line_changes.why` (`words_removed_at` with both empty);
a note on a tight gangway naming them in the same way: search `gangway_decisions.note` (`words_removed_at` with the note empty); a call or a note that was written while the erasure ran
or after it, with the name as it was typed: read the calls and notes made in those minutes;
a layout linked to one of their events, or an event that the layout of one of their enquiries or proposals
was linked to, when the link waited for the erasure: look at the links made in those minutes
(`event_configuration_links.created_at`); a layout that stands on one of their events only through a phase
(`phase_layout_snapshots.configuration_id`, with no row in `event_configuration_links`), which the route does not follow;
a saved layout that is tied to
no enquiry, proposal or event, and that no account of theirs owns: one started from an event's link that was never linked to
the event (T-960), one made by somebody who was not signed in, one that another account has taken over, a
plan somebody named by hand: search `configurations.name`, and read the pieces, stored document, saved revisions and versions
sent to the venue of any you find, which all keep a name typed on a piece; the layouts under an account with an address that is not on their record here, or that another
live person here holds too (a couple's one inbox); those under an
account on this venue's own team, or a platform administrator's (somebody on the team who is erased as a client: the
house's layouts name them as the one to ring, and the route leaves those alone); a phone number of theirs typed into free text, such as a call or a note, or a supplier arrival's
contact or note (the route takes out names and addresses, and a number only where it is what they are filed under); an
address of theirs typed straight after a word and a full stop ("Doors at six.morag@example.test"), which the route cannot
tell from another person's; their name typed into an arrival on their
bookings as the supplier, what they do or the door (the bride's mother, who is the client, bringing the favours in
herself, entered as "Morag Smith (bride's family)"): the route takes names out of an arrival's contact and note only.
The supplier's name and the door stay as the venue's record of who was in the building (Blake, 12 November 2026), and
so does the door history's copy of the supplier's name, written with every mark, mark taken back and removal
(`booking_supplier_arrival_events.supplier_name`): count them among what is kept when you reply (section 4). What
they do is the office's own words: take their name out of it by hand, or with the office's Change; any staff text that names them in words other than their full name or address
(their first name on its own, which the route leaves because "Will", "May" or "Rose" are words in other sentences
too; a full name another live person at the venue also goes by; a name typed differently, a nickname; "the bride");
an enquiry's in-app notice another enquiry kept here could equally have written (the same name within the same
minutes, a partner's from the shared inbox), or written under an address since corrected on the enquiry (the notice
holds no enquiry id); the planner's change log of a layout's event details (`action_log` payload and inverse), which
can repeat a day-of contact and pieces' labels and notes; an event's mission (`event_mission_tasks`, `event_mission_incidents`,
`event_mission_acknowledgements`), whose tasks are replayed from a baseline the mission checks by its digest, so the
route leaves those copies as they are: read them; a layout frozen for one of their events' phases, with the evidence kept
beside it (`phase_layout_snapshots`, `canonical_layout_snapshots`: the layout's name, its instructions and its pieces'
labels, chair words and centrepieces), which takes no change at all (T-912): count it among what is kept when you reply;
a reviewer's note on a layout (`configurations.review_note`, `configuration_review_history.note`) that names them in other letters than they are on record in; their layouts once more, some days later (a planner who had one open
before the erasure can still save the name back: no save of a layout kept as rows compares `configurations.removals` yet, and a save or a send of one kept as one document does); a name that stands as what a field on a piece is called, and not as what the field holds (the route rewords what fields hold); a field that holds only their name, typed in a casing written
nowhere else, other than an event's client name or a message's author; a decision prepared on one of their bookings at the very moment of the erasure (it
takes no lock the erasure holds, so its reason can stay: read the decisions on their bookings afterwards); an enquiry
they sent from their own public-preview layout while the erasure ran, kept with no person when PostgreSQL rolled its
link back (read the enquiries from their address in those minutes); and a
**deleted** record of theirs (a
duplicate deleted instead of merged): the route does not treat it as theirs, the 24-month pass erases it in time,
or erase it by hand. Read the step 2 stores' text before replying.

## The 24-month pass

**On since 24 December 2026**, the first day that the owner chose. `PEOPLE_RETENTION_STARTS_ON` holds it (YYYY-MM-DD),
and the pass erases from 00:00 UTC that day. Empty it before any way back to code from before then
([the rule](deploy-flow-current.md)). The nightly job is
scheduled for 02:00 UTC, but that is not when it runs: GitHub started the 20 runs to 14 December 2026 between 02:52 and 23:53 UTC,
most of them in the working day. Check the workflow's runs, not the clock. Set it as a repository variable (Settings,
Secrets and variables, Actions, Variables) for the nightly job, and in the API's environment for `POST /admin/cleanup`.
Unset, empty or not a real date, the pass is off and nothing is read or changed; the night's log and the admin
route say which (unset, not a date, or the day it starts).
`POST /admin/retention/people` still rehearses it and counts what it would do, with `POST /admin/cleanup`'s own setting
(`firstDay`: the first day, whether a run there erases now, and why), to choose the date by; the nightly job reads the
repository variable, and its log says its own state.

The nightly cleanup (`scripts/run-cleanup.ts`, `services/people-retention.ts`) runs the same erasure:
- for every person we have not been in touch with for 24 calendar months (the run's time minus 24 months, counted
  by the database: 1 March 2028 reaches back to 1 March 2026, 731 days). "In touch" is any contact about anything of theirs: the People Book's last contact, and their
  enquiries, deals and every note on one, the calls, emails and meetings kept on them, on their enquiries, events and
  bookings or on a household or organisation of theirs, proposals (made, changed or sent), client comments and answers, and Diary
  bookings, and work on a deal another live person leads that was made from their enquiry. So is the end of an event whose
  page they are let in to (its start, when no end is written), unless it was cancelled, lost or deleted or they were taken off it: while it is
  ahead they are kept. Being let in is no contact by itself. Their enquiries are those
  linked to them and those linked to nobody from an address only they hold, or, with no address, from a number only
  they hold. An edit to their record alone does not count, and nor does a remark (a note) kept about them on anything but a deal: it is the team's own word, not contact
  with them;
- for a person kept for a booking or a contract: their enquiries that never became one are deleted, with the calls and
  notes that were on nothing else, and the person is kept, never half-erased. The event made for such an enquiry goes
  out of use when nothing but notes is left on it: it loses its name, whatever that says, the notes on it alone are
  deleted, and one that is on the person too stays with them only. When something is left on it (a hold that was released, a layout), it stays, and a note on it, on that hold
  or on the enquiry that names nobody is put on the person: nothing takes their name out of it that night, so this is
  how their own erasure finds it later. One on an event that somebody else's enquiry, deal or proposal points at too
  stays as it is, since it may be about them: read those by hand when the person asks to be erased;
- for every enquiry linked to nobody, sent from an address (or, with none, a number) no live person at its venue holds, last touched more
  than 24 months ago (a call kept on it, on a hold it had or on an event it reaches is a touch, a remark is not) and
  never booked or contracted, and whose address is let in to the page of no event that is ahead or ended in those 24 months, with
  its receipts, notices, guest lead and the calls and notes that were on nothing else or on an event it leaves with
  nothing but notes. The name in the enquiry leaves the rest;
- for every row that let somebody in to an event's own page (`event_participants`), 24 months after the last day of the event, taken
  up or not, and taken off or not: the row is deleted, with the record of its letter, where the venue has no record of the person. A record is a person in the People
  Book or an enquiry with the row's address, or with the address of the account that took it up, or a person by the row's own name (one
  deleted from the Book counts until it is erased). Such a row goes with that record, or the night after, so somebody kept for a
  booking keeps theirs. The last day is the event's end, or its start when no end is written. An event that never got a day has none:
  there it counts from the last change to the event or to the row. The account of whoever took one up stays;
- for every row that says whom a proposal's invoices are made out to (`proposal_bill_to`), once that proposal is **at rest**, where it hangs on
  no enquiry and on no deal with an enquiry or a living person on it (one that was opened by itself, or for an organisation alone, or whose person is
  erased), so that no person above takes it along: the row is emptied, and nothing else of the proposal is touched. At rest is a proposal
  whose event is over or off, as is the day asked for on its deal or its enquiry, 24 months after the last that happened on it, and with no live booking, contract,
  payment or deposit. What happened on it is its making, its sending, every change and move, a comment, a change of its deal or its enquiry, a call, an email or
  a meeting on one of them, on its event or on one of the event's bookings, any note on its deal, the event's bookings, and the last save of the row itself; that somebody opened the link is not.

A night takes nothing from a wedding that is still on, whoever pays for it: where **another** client's proposal names a person whose 24 months are over
as the one to invoice, that row is emptied or reworded only if that proposal is at rest as well. Otherwise it stays, the erasure's audit row names it under `leftWhileOn`,
and the night's log counts it. It is not looked at again for that person, who is gone: it goes with its own client, or by hand. An erasure that somebody asked for waits for nothing.

It does not look in the layouts under an account of theirs, as the route does: nobody asked, the account goes on, and they may
be planning there. A layout that one of their other records leads to loses their name all the same.

Who is looked at is decided from their own records first: someone in touch through those is not a candidate, and
nor is someone kept for a booking or a contract whose every enquiry that never became a booking is kept too, read
through the same links their step reads and, as the step reads them, through their venue's deals, proposals and
events only, so such people do not hold the queue up night after night. The step then
checks everything of theirs, the records merged into them included: it can still keep a few the reading took up
(what keeps them is on a merged record, or the reading counts as another person's an event the step counts as
theirs).
Which enquiries linked to nobody are looked at follows the step exactly: the same deals, proposals, layouts, events and
bookings, and the same rule for whose an event is. One that a booking, a contract or a deposit keeps takes none of the
night's looks, and one that only another live person's booking stands beside is deleted.
A night acts on at most 100 people, 200 lone enquiries, 200 of the rows that let somebody in and 200 of those for invoices, looks at no more than 500 of each, oldest first, starts
no step after two and a half minutes (the job stops at thirty, and the passes after this one need their time), and
leaves the rest for the next night (the People Book's backfill falls due together in 2028, so expect a few nights of
catching up then). One person, enquiry or row for invoices, or the night's rows of event pages together, failing is rolled back, counted with its SQLSTATE only, and tried again
the next night; the job then fails, after every pass has run. The log carries counts and SQLSTATEs only.
A record of theirs, or a lone enquiry, edited while its step runs is such a failure: the step answers RETRY
(SQLSTATE 40001) rather than erase what it read before the edit, and the next night reads what the edit wrote: an
edit that stamps an enquiry, deal, proposal or booking of theirs as changed (an edit of an enquiry's details
through the API does) is itself contact, so that person, or that enquiry, is then not due for another 24 months. A
night whose only failures are 40001 needs nothing done.

`POST /admin/retention/people` (platform admins) runs every step in one transaction and rolls it back, so its counts
are exactly what the night would do now. A step that changes nothing is rolled back at once; the erasures it
rehearses hold their rows until it finishes, so run it out of hours. It also lists, by id only, **who is kept for a
booking or a contract**: those people wait for the six-year rule, which is done by hand (sections 2 to 4) once the
booking's financial year is six years past. Each erasure writes a
`people.erased` row to `general_audit_log`, with "24 months after the last contact" as its summary and no actor.
The first production record falls due in 2028.
