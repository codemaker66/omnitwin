# T-963: guests on one network are no longer refused after the tenth enquiry, and the team's email opens the enquiry

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: 2 days. Dependencies: none.
- Source: two findings of the December 2026 review of the public enquiry route. Its hourly limit refused every guest
  after the tenth on one network, and the team's email about a sent plan had no way back to the enquiry.

## What it was, and what it is

`POST /public/enquiries` took ten posts an hour from one network address, whoever sent them and whatever they held. At
an open evening on the venue's Wi-Fi, or in one office, the eleventh guest was refused and the venue never heard of
them. Three limits hold now (`packages/api/src/services/enquiry-limits.ts`), each by the network address the request
came from, never by a signed-in token:

| Limit | Holds | Counted |
| --- | --- | --- |
| One sender | 10 enquiries an hour | A guest plan, when the request carries the plan's claim secret (`X-Plan-Claim-Secret`, which only the browser that made the plan was given); otherwise the email address given, from that network address |
| One network | 60 enquiries an hour | Every sender from the address together |
| Posts | 100 a minute | Anything posted from the address, before the body is read or the database is asked |

- The hourly limits count only enquiries that are kept. A post that cannot be read, a plan or venue that is not found,
  a refused enquiry and one whose write fails count for nothing. So a guest who presses Send again and again takes at
  most their own ten of the network's sixty, and the presses that are refused take none of it.
- A refusal stores nothing. Its body is `{ error, code: "RATE_LIMITED", details: { limit, max, retryAfterSeconds } }`,
  where `limit` is `plan`, `email`, `network` or `posts`, and `Retry-After` says the same wait. When the sender's and
  the network's limits are both full, the later of the two is named, and a network refused for its posts whose hour is
  full as well is given the hour's wait.
- The limiter's setup moved from `index.ts` to `middleware/rate-limits.ts` with no change to what it does, so that
  tests can put the app's own limiter in front of one route.
- The team's email about an enquiry linked `/dashboard`. Its button now opens that enquiry on the Enquiries desk
  (`/dashboard?view=enquiries&enquiry=<id>`), and for a plan sent from the planner it says that the layout opens from
  the enquiry.
- The privacy policy said "ten submissions an hour from one source". It now says "ten enquiries an hour from one sender
  and sixty an hour from one internet address", and it and the sitemap are dated 23 December 2026. By the page's own
  rule that is to be the day the change goes live, so if that is another day, the date moves with it.

## Why these numbers

The numbers stand in one place, `ENQUIRY_LIMITS`. Another one is a change of one line there, of the cases that say it,
and of the privacy policy's sentence, which a case holds to the two hourly numbers (`LegalPage.test.tsx`).

- **Ten from one sender.** Ten an hour was the route's limit before; it now stops one person, or one stuck phone, and
  no longer the room. Different guests give different email addresses, so the website's form is counted apart as the
  planner is.
- **Sixty from one network.** The limit for one network is the owner's decision (23 December 2026); it was ten. One
  address may already make sixty plans in an hour, so an open evening that can make its plans can send them.
- **A hundred posts a minute** is the API's own baseline for a route. It keeps a flood off the route. Up to a hundred
  a minute from one address now reach its look-ups in the database, where ten an hour did.
- **For somebody who sends junk:** they can invent email addresses and make plans, so the sender's ten does not stop
  them. The network's sixty does. From one network address at most 60 enquiries are kept, and can reach the team, in
  each hour counted from the first, where it was 10. The windows are fixed, so the end of one hour and the start of
  the next can fall close together. The hidden trap still holds back the emails of an enquiry that sets it off.
- **What one person can do to everyone else on the network.** With invented email addresses they can use up the sixty,
  and then everyone there is refused until that hour ends; before, ten enquiries did the same. A flood of posts that
  cannot be read uses up none of the sixty, but everyone there is refused while it lasts and for up to a minute after.
- **The acknowledgement emails** keep their own limit, one a day to one address. So a network that may send sixty can
  cause at most sixty of them an hour, each to a different address, against ten before.

## What a person reads

The forms make their own sentences from the refusal's details (`packages/web/src/api/enquiry-limit-words.ts`), never
from the API's message. The web app is on another origin and cannot read `Retry-After`, so the wait has to be in the
body. It is rounded up to whole minutes: "in a minute", "in 37 minutes", "in an hour".

| Limit | Beside the Send it answers | Later, when the form is opened again |
| --- | --- | --- |
| `plan` (planner) | The team already has this plan: it has been sent 10 times in the last hour. | The team already has this plan: it had been sent 10 times in an hour. |
| `email` | This email address has sent 10 enquiries in the last hour. | The email address it gave had sent 10 enquiries in an hour. |
| `network` | Many enquiries have been sent from this network in the last hour. | Many enquiries had been sent from the same network in an hour. |
| `posts` | Too many enquiries are coming from this network just now. | Too many enquiries were coming from the same network at once. |

- The website's front door, the pricing page and the walkthrough begin with "This enquiry was not sent."; the request
  for access with "That request did not send." They end "You can send it again in 37 minutes."
- The planner keeps the frame of T-955: what was not sent, why, "Nothing you typed is lost.", when to send again, and
  the venue's telephone number. The plan's own limit never says that the layout was not sent, because the team has it.
  A refusal that came while the form was closed is said when it opens again, with the wait counted down, and with
  "now" once it has run out.
- **A refusal without readable details claims no wait.** Planner: "A limit on enquiries was reached. Nothing you typed
  is lost. Send it again later, or ring the venue on …". The others say their own words for a refusal.
- **Only a refusal says "not sent".** The API answers in the 400s before it stores anything. A send with no answer, a
  server error or an answer that cannot be read may have arrived, and each form says that instead: the front door "No
  answer came back to say whether this enquiry reached the hall. Please call before you send it again.", the pricing
  page "We could not confirm that this enquiry arrived. Sending it again may send it twice.", the walkthrough "We have
  not heard back, so your enquiry may or may not have arrived. …". The planner (T-955) and the request for access
  already did.
- **A refusal that follows such a send says so too.** "Not sent" is true of the press it answers and not of the one
  before, so the front door, the pricing page and the request for access add "An earlier one you sent may have
  arrived." They remember it while the form stays on the page. The planner says it in its own way (T-955).
- **The walkthrough's form keeps nothing yet.** Closing it loses what was typed, as it did before this change, so a
  guest who is told to wait has to leave it open. What is typed stays in the open form, as it does in the others.

## Decisions worth knowing before changing this

- The claim secret is the plan's proof because only the plan's own browser holds it and the server can check it. A
  request without it is counted by its email address, so nobody else can use up a plan's ten. The email address is
  held with the network address, as a digest only, so nobody on another network can use up a guest's.
- The hourly counts live beside the route, in the API's process. The limiter counts every request as it arrives, so it
  cannot count only the enquiries that are kept.
- The email opens the desk, behind sign-in, and not `/plan/<id>`: that address opens and edits the plan for anyone who
  holds it, so a forwarded email would give the plan away. There is no picture of the layout in the email either: many
  mail programs do not show one placed in the message, and a linked one would need an address that opens without
  signing in.

## Checked

On 23 December 2026, on hosted runners, at commit `3145d0592` of this change, which has master `6038c470d` in it (run
51337764316; the pictures of the privacy policy are from run 51346084493, at the same commit). After it came this file
and one test file, `enquiries-acknowledgement-postgres.test.ts`: its clean-up between two cases emptied the tables in the
opposite order to the one in which an email still under way reads them, and the two could lock each other out. It now takes
them in the email's order, and a case holds that. Joined with master `60166a121`, that file and the open evening's were run
again (run 51369005314), and with them every browser case that runs without a graphics card: 411 passed, and 54 are
left out by their own files.

- **Without the change the cases fail.** With master's own code under them, 16 of the 66 cases of the route's and the
  email's files fail, and 80 of the 554 of the forms' and the privacy policy's. Through the whole app, master refuses
  the eleventh guest of an open evening.
- **With it they pass:** 106 API cases in 5 files and 620 web cases in 14. The open evening
  (`public-enquiry-open-evening-postgres.test.ts`, 15 cases) runs on a real PostgreSQL behind the app's own limiter.
  That file, the limits' own and the 14 web files ran ten times each beside three busy processes without a failure.
- **What leans on it:** 742 test files that reach a changed module or read source, without a failure (744 were asked for,
  and two of them had no case that runs there); the platform, integration and event access gates; lint and the typechecks.
- **82 planted faults,** 33 in the API's code and 49 in the web app's: a failed expectation caught each of them, and none
  was counted for a crash.
- **In a browser:** 17 end-to-end specs that open the changed screens (204 cases passed; 3 of `public-config-flow`
  skip themselves). Ten states of the front door, the planner's form and the request for access, and the privacy
  policy's sentence and date, were photographed at 390 by 844 and 1366 by 768, before and after, and looked at on
  contact sheets. The browser drew in software against a stand-in API.

Not checked: a real screen reader, a real phone, the browser against the real API, and the live site. The walkthrough
and the pricing page were read and tested, not photographed.

## Open

- **A second press after a lost answer makes a second enquiry when the first one arrived.** The route has no
  idempotency key and compares nothing with what it holds: it keeps each enquiry it can read, within the limits. The
  forms can only warn.
- **An enquiry the email links and the desk cannot read** (it was erased, it belongs to another venue than the
  signed-in one, or the connection dropped) gets a passing "Failed to load enquiry" and then the ordinary desk, with no
  reason and no way to try again. The email now makes that somebody's first screen.
- An enquiry with a character that the database cannot store passes `GuestEnquirySchema` and ends as a server error. It
  counts for neither hourly limit, so only the hundred posts a minute holds a run of them, where ten an hour did. The
  schema should refuse it.
- Several guests who send the same plan from one tablet are one sender. The eleventh in an hour is told that the team
  already has this plan, which is true, but the team has not had that guest's name. The eleventh was refused before too.
- "In 37 minutes" is when the full limit clears for what it had counted. Others on the same network may have used its
  share again by then.
- The walkthrough's form does not remember a send that had no answer: a refusal of the next press speaks of that press
  alone. T-1005 changes that form next; this, and what it keeps when it is closed, belong there.
- The API's general limiter, which guards the other routes, gives its wait in the `Retry-After` header alone, which
  the web app cannot read. Only the planning routes (`/plans`) put it in the body as well. The enquiry route's
  refusals are its own, so none of them is that limiter's.
- The counts are in the process's memory: a restart begins them again, and a second copy of the API would keep its
  own.
- One IPv6 address is one network address here, as it is for every limit by address in the app. A device is often
  given a whole /64 of them, and that range is not bounded by the sixty.
- A server error that the API gives before it stores anything (a full database pool) is told as "may have arrived":
  more cautious than it need be.
- Only the planner's form stops waiting for an answer, after 35 seconds. The others wait for as long as the browser
  does.
- On the walkthrough, the pricing page and the request for access, Send is switched off while the enquiry is on its
  way, which drops the keyboard's focus in Chromium. The walkthrough's sentence about a message's length is heard
  twice by a screen reader. Both were so before this change.
- What these sentences sound like in a real screen reader has not been heard.
- Everyone on a network still shares its limits for making plans (60 an hour), saving them (60 a minute) and their
  pictures (20 an hour). In the planner, Send saves the layout first. A guest who meets the limit on saves is told "Not
  sent: your latest changes did not save. Send again to try once more.", with neither the limit nor the wait named.
- "Open their layout" on the Enquiries desk still opens `/plan/<id>` in a new tab, and `?enquiry=` stays in the
  address while the person moves between enquiries.
