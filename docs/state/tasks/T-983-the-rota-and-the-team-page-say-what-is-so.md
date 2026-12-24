# T-983: the staff rota and the Team page say what is so

Status: In review
Source: four findings of the December review of the platform.

## What changed

- **A break is asked for over shifts that run on from each other.** A set-up to 13:00 and a bar shift from 13:00 were each
  judged alone, so eight hours without a break said nothing. Shifts with no gap between them as long as the break needed (20
  minutes; 30 for someone under 18) are one stretch of work now, held to the same limit as one long shift (six hours; four
  and a half). It is a warning, as before, said once, on the shift that takes the stretch over the limit. A shift too long on
  its own still says so itself. One that overlaps another only says the double booking, until that is settled.
  ([T-1038](T-1038-a-page-says-what-it-last-read.md) replaced the last two rules: the whole stretch is said on the last shift
  that made it longer, one that overlaps another included.)
- **On the eve of an 18th birthday a shift may run past midnight.** The bar on work between midnight and 04:00 went by the
  day the shift started, so it refused the first hours of the birthday, when the person is already 18. It still refuses the
  small hours of any day before it, and still warns about work from 22:00 to midnight.
- **"Joined" on the Team page is the day a person joined the venue.** It was the day their account was made, which for someone
  who had one already can be years earlier. It is now the first invitation they accepted at the venue since they were last
  taken off a team; a second invitation that changes their role does not move it.
- **What each role opens, in the words an administrator reads before granting it.** The hallkeeper's line did not say that a
  hallkeeper can approve or decline an enquiry, which emails the client; the events staff's did not say they can change the
  venue's details and rooms; the manager's did not name enquiries. All three do now, on the Team page and in the
  invitation's email. Nobody's access changed.

## Held by

- `packages/types/src/__tests__/staff-rota-checks.test.ts`: "breaks within a shift" and "under-18s".
- `packages/api/src/__tests__/venue-team-postgres.test.ts`: "says when each person joined the venue, not when their account was
  made".
- `packages/api/src/__tests__/venue-team-role-words.test.ts`: each role's line against what the API lets that role do.
- 22 December, on GitHub's runners (run 51045610999), joined with the default branch at f474ae138: the changed cases failed on
  the code before and passed here; 12 of 13 planted faults were caught, and the thirteenth (a long gap counted as one stretch
  of work) has had its case since; the API's and the types' whole suites, typecheck and lint passed.

## Not in this change

- A person on the team with no accepted invitation on record still shows the day their account was made, as the only date
  there is. Saying "not recorded" there needs a change to the page as well.
- Someone on the team from before invitations were recorded, who later accepts one for another role, shows the day of that
  one: there is no older date on record.
