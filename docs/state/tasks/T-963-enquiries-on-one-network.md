# T-963: guests on one network can each send their enquiry, and the team's email links it

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: 1 day. Dependencies: none.
- Source: two findings of the December 2026 review of the public enquiry route, taken by goal 22: the hourly limit
  refused every guest after the tenth on one network, and the events team's email about a sent plan had no way back to
  the layout.

## What has changed

- `POST /public/enquiries` took ten an hour from one network address. At an open evening on the venue's Wi-Fi, an
  office or a phone network, the eleventh guest in an hour was refused, whoever they were.
- Three limits now hold, each by the network address the request came from and never by a signed-in token
  (`services/enquiry-limits.ts`):
  - Each sender, at most 10 enquiries an hour. A sender is a guest plan when the request carries the plan's claim
    secret and it matches the hash stored for the plan (only the browser that made the plan was given it), counted by
    the plan's id as the database holds it. Any other enquiry's sender is the email address it gives, in any letter
    case, from that network address: the website's own form, the walkthrough, the pricing page, the access request,
    or a plan opened from a link.
  - The network, at most 60 enquiries an hour from one address, every sender together.
  - Posts of any kind, at most 100 a minute from one address, counted by the API's own limiter before the body is read
    or the database is asked anything. It keeps floods off the route.
- The two hourly limits count only the enquiries they take. A post the route cannot read, a plan or venue it cannot
  find, an enquiry either limit refuses, and one taken but then not written (the database refused it) change no count,
  so one guest pressing Send again and again uses up their own ten and never the network's sixty.
- A refusal stores nothing and sets `Retry-After`. Its body, in the API's error envelope, carries a sentence and
  details: the limit met (`plan`, `email`, `network` or `posts`), how many it takes, and the wait in seconds, to the
  end of the window that refused. When the sender's and the network's limits are both full, the later wait is named;
  a network refused for its posts whose sixty for the hour are also taken is told the hour's wait, not the minute's.
  Others on the same network may use its share again before the wait is over.
- The website's front door, the pricing page, the access request and the walkthrough make their own words from those
  details (`api/enquiry-limit-words.ts`), never the API's message, with the wait rounded up: "This plan has been sent
  10 times in the last hour. You can send it again in 37 minutes.", "This email address has sent 10 enquiries in the
  last hour. You can send another in 37 minutes.", "Many enquiries have been sent from this network in the last hour.
  You can send yours in 40 minutes." or "Too many enquiries are coming from this network just now. You can send yours
  in a minute." The route's sentence says the same, for any other caller. A refusal without readable details (from an
  API before them) gets each form's own words for a failure. Each of these forms keeps what was typed in its fields.
  The walkthrough also says its other failures in its own words ("Something went wrong — please try again."), where it
  showed the API's or the client's ("Validation failed", "Network error — check your connection").
- The walkthrough's form now keeps a draft, so closing it to wait and opening it again loses nothing. What it keeps:
  the seven fields as typed (email, phone, name, event date and type, guests, message), under one key in the tab's
  session storage, from the first change until the enquiry is sent. Sent, the draft is let go, unless it was changed
  while the enquiry was on its way: that newer typing is kept. The browser drops it when the tab is closed (a tab it
  reopens from its history may bring its storage back), and anyone who opens the form in the same tab before then sees
  it, as with the planner's draft for each plan. A form opened with a kept draft sends no time with its hidden trap, as
  the planner's does, so a guest who sends at once is not taken for a script and their emails are not held back. The
  thank-you names the address the enquiry went to.
- The planner's form keeps what was typed, in its fields and the plan's draft, when a send is refused. The planner
  sends the plan's claim secret with an enquiry about a plan made in that browser, in the `X-Plan-Claim-Secret` header
  its reads and saves already use; never in the address or the body, and never a signed-in person's token.
- The team's email about an enquiry linked `/dashboard`. Its button now opens the enquiry on the Enquiries desk:
  `/dashboard?view=enquiries&enquiry=<id>`. For a plan sent from the planner it says "They sent their layout with it.
  It opens from the enquiry." and the button reads "Open the enquiry and layout"; a line under it says "Opens in
  Venviewer. Sign in if you are asked." The dashboard opens the enquiry the address names; moving to another desk
  takes it out of the address.
- The rate limiter's setup moved from `index.ts` to `middleware/rate-limits.ts`, unchanged, so tests can put the app's
  own limiter in front of one route.

## Decisions

- The numbers, and the spam case. From one network address, whatever it sends (plans it made itself, invented
  secrets or email addresses, any number of signed-in accounts), at most 60 enquiries are kept and reach the team in
  each hour counted from the first, against 10 before. From each sender (one plan sent by its own browser, or one email
  address from that network), at most 10. As with the limiter's own counts, the windows are fixed: the end of one hour
  and the start of the next can fall within the same sixty minutes. Sixty is the number of plans one address may
  already make in an hour (12 November 2026, "Plans 60/h, enquiries 10/h"), so an open evening that can make its plans
  can send them. The guest's acknowledgement keeps its own limit of one a day to one address, and the hidden trap still
  holds back the emails of an enquiry that hits it.
- Posts of any kind: 100 a minute from one address, before the body is read, the API's baseline for every route.
  While a flood goes on, everyone on that network is refused, and for up to a minute after it stops. Up to 100 posts
  a minute from one address now reach the route, where 10 an hour did before: each readable one is looked up in the
  database (the plan, or the venue and its first room) before the hourly limits are asked, and only the enquiries they
  take are written.
- Why a plan-less sender is its email address. Different people on one connection give different addresses, so the
  website's form and the walkthrough are counted apart at an open evening as the planner is. A script can cycle
  addresses, as it can cycle plans it makes itself (each a request, sixty an hour), so neither is what stops it: the
  network's sixty is. Ten per sender is there so one person sending again and again is stopped, and so a mistake on
  one phone does not use up the room's share. The address is held with the network address, as a digest only, so
  nobody elsewhere can use up a guest's ten by typing their address.
- The claim secret is the plan's proof because it already exists, only the plan's own browser holds it (32 random
  bytes, stored as a SHA-256 and compared in constant time) and the server checks it. A plan's ten follows it from one
  network to another, as the guest's phone does.
- Why a refusal carries details, and the forms make the words. The web app calls the API from another origin, and
  beyond the few headers every browser may read, the API exposes only `x-content-sha256` and `idempotency-replay`, so
  a form cannot read `Retry-After`: the wait has to come in the body. With the limit met and the wait as data, each
  form says a refusal in its own words and never shows the API's, whose other refusals ("Too many requests — please
  slow down.") were never written for a guest. The details sit in the envelope's `details`, which the error normaliser
  passes on whole, so the posts' refusal, which passes through it, carries them as the hourly refusals do.
- The hourly counts are kept beside the route, by the limiter's own rule (a fixed window from the first enquiry taken,
  in this process, at most 10,000 counts, the one used longest ago dropped first), because the limiter counts every
  request at its arrival and skips any second limiter on it, and so cannot count only the enquiries taken.
- The email's link is the Enquiries desk behind sign-in, not the planner. `/plan/<id>` is the guest's own address: it
  opens and edits the plan for anyone holding it, so a forwarded email would hand the plan to whoever received it. The
  desk link holds the enquiry's id only, `/dashboard` admits only the venue's workspace roles, and `GET /enquiries/:id`
  only the venue's team.
- No picture of the layout in the email. The stored plan has one (a JPEG or PNG data URL of up to 270,000 characters,
  about 200 KB, written just before the enquiry is sent), but none of the three ways to show it is safe and small:
  Gmail and Outlook do not show a data URL inside an email; a linked picture needs an address that opens without
  sign-in, which would publish a guest's plan; and attaching it needs attachment support the email path does not
  have, would add up to about 200 KB per recipient, and would put in the venue's own email a picture that anyone
  holding the plan's id may replace (the picture route asks for no secret).

## Checked

On hosted runners (Linux, Node 22, a disposable PostgreSQL 16), 21 December 2026, on this branch over master
`780be7e16`:

- The new cases fail on the code before the change, each for the reason it names: 16 API cases (the eleventh guest on
  one network refused, from the planner and from the website's form; ten from one network and then the old words, with
  no wait and no details; posts the route cannot read using up the network's ten; the email's link to `/dashboard`
  alone) and 14 web cases (the planner sending no secret, the dashboard opening no enquiry from the address, the front
  door, pricing page and access request showing fixed words, the walkthrough losing what was typed and showing the
  API's words for a failure).
- 11 of them also fail on an earlier version of this change, each showing a gap it had: one plan's id written in
  capitals counted as another plan; a signed-in token taking a sixty of its own; one guest's refused sends and
  unreadable posts using up the network's share; the website's form still held to its network's ten; and refusals
  with no details. The cases for a refusal's details and the forms' own words fail on the version of this change
  that showed the API's message (7 API cases and 11 web cases): a refusal without details, and a form showing the
  limiter's "Too many requests — please slow down." or the walkthrough "Validation failed".
- With the change: 104 API cases in five files, on the route test database behind the app's own limiter and error
  envelope, and 102 web cases in eight files pass; so do all 90 API test files (1,550 cases) and 97 web test files
  (1,958 cases) that import the changed modules, the platform PostgreSQL gate (77 files, 1,167 cases, the whole app
  among them) and the integration gate (49 cases).
- The planner's refusal case passes on this branch's planner form and on the one in pull request 698 at `9185e6d66`:
  it pins what the form keeps when the route refuses, not how the form words a refusal.
- Ten repeats of the new API cases and ten of the web cases beside three busy processes: no failure.
- Lint of every changed file; typecheck of the API, the shared types, the web app and its browser specs.
- 50 planted faults, each changing one decision, all caught: among them the plan counted by its id as typed, a
  signed-in token given its own posts, the network counted per sender, refused or unkept enquiries counted, the posts
  refused for an hour or held to sixty, the earlier of two waits named, the minute named when the hour is full,
  plan-less senders sharing one count, an email counted by letter case or on every network, a secret trusted without
  its hash, a refused enquiry kept, the limits off in the app, a refusal sent without its details or with the wait in
  minutes, the email linking `/plan/<id>` or holding a secret, a form taking the API's message for its words or its
  own number for the limit, every form's fixed words, the walkthrough showing the API's words for a failure, its draft
  not kept, kept after sending, or timed by the trap, and the dashboard ignoring the link.
- Photographs of a production build in Chromium, against a stand-in API that answers the send with the route's
  refusal: the website's form on a phone and a laptop shows the network's words in its own error line, above Send and
  the hall's number, with what was typed kept; with the app's other limiter's body, which has no details, it shows its
  own words for a failure and not the limiter's; the planner's form on a phone keeps the email and message. The
  pricing page's form is not shown to a visitor, and the walkthrough was not photographed: it needs the hall's
  captured rooms.

## Open

- Both hourly counts and the posts a minute are kept in the API's process: a restart starts them again, and so would
  more than one copy of the API running at once (one runs now). They read the wall clock, as the limiter does: a
  server clock set back or forward would make one stated wait wrong.
- One network address is one IPv6 address. A device given a /64 can use many addresses, so the network's sixty does not
  bound it; that was so of the ten before, and is so of every limit by address in the app. Whether the API's host takes
  client connections over IPv6 was not checked.
- The planner's form does not read a refusal's details (the limit met and the wait).
- On the walkthrough, the pricing page and the access request, Send is switched off (`disabled`) while the enquiry is
  on its way, and a switched-off button drops the keyboard's focus to the page in Chromium, as T-950 found for the
  planner. The walkthrough's sentence about a message's length is an alert and also the description of the message,
  where focus goes, so a screen reader hears it twice. Both were so before this change, which does not touch them.
- The Enquiries desk's "Open their layout" still opens `/plan/<id>`, the guest's own address, in a new tab, and the
  address `?enquiry=` from the team's email stays while the person moves between enquiries on that desk.
- Other limits on an open evening's path were not part of this: a guest's plan saves (60 a minute from one address)
  and plan pictures (20 an hour from one address) are shared by everyone on the network.
