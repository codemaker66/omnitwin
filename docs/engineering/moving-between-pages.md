# Moving between pages

**Read this when:** adding a page or a link to one, changing how a page's code is
loaded, or somebody says that a press takes long.

The owner's target, from December 2026: press a link or button that leads to another
page and that page is there to use in under 500 ms, at the 90th percentile. The pages
whose main content is the hall in 3D (`/plan`, `/tour`, `/room/:slug`) have their own
work and their own notes ([planner rendering](planner-rendering.md)).

## What makes a press quick

Every page is a chunk of its own, so without help its download starts with the press.
[`lib/route-ahead.ts`](../../packages/web/src/lib/route-ahead.ts) starts it sooner:

- **Someone reaches for a link.** A pointer or the keyboard resting on it for 65 ms, or
  the press itself, asks for the code of the page it leads to. One listener on the
  document does this for every link. The route says which code that is
  (`opens(...)` in `router.tsx`), so a new page needs that one word on its route.
- **The first screen is a photograph** on the front door and the about page, so their
  routes name that too ([`lib/picture-ahead.ts`](../../packages/web/src/lib/picture-ahead.ts)).
  It is asked for only as someone reaches for the link, never by a quiet page.
- **A control that is not a link** names the address in `data-opens`, as the staff
  header's buttons do.
- **The page has finished.** The front door, the about page, the staff pages and an
  event's sheet name the few places people go to from them (`CodeAhead` in `router.tsx`). A phone has no
  hover, so there this is the only head start. It waits for the page's load event and a
  quiet moment, takes one page at a time, and does nothing in a hidden tab.

With Data Saver on, or on a slow line, none of this comes before the click. The click
opens the page, and the page's code and its first questions are then asked for together.
A line is slow when the browser measures it as 3G or worse
([`lib/connection.ts`](../../packages/web/src/lib/connection.ts)), which begins at about
270 ms there and back. Safari and Firefox do not say, and count as an ordinary line.

A staff page also needs its data, and used to ask for it only once it was on the
screen: on a phone, a quarter of a second after the press. Now, as a link of the staff
header goes down, the first questions of the page it opens are asked with its code
([`lib/staff-questions-ahead.ts`](../../packages/web/src/lib/staff-questions-ahead.ts)),
and the page is handed the answers as it asks for the same things. The Day Board's day
runs to an hour that its venue sets, so the board starts from the hour that press has
just read (`pages/hallkeeper/lib/boundary-hours.ts`); without it, it asks for and draws
the day to midnight first and then the right one.

Links to the planner are the exception: they are whole-page loads with
[a way of their own](../../packages/web/src/lib/planner-intent.ts), and the planner's
routes name no code.

Code that is here is drawn at once ([`lib/lazy-with-preload.ts`](../../packages/web/src/lib/lazy-with-preload.ts)).
A plain `React.lazy` page shows its waiting line first even then, and React holds back
whatever replaces such a line for up to half a second, so give a page that people move to
`lazyWithPreload`.

Rules that keep this safe:

- **Data only at the press, and never kept.** Nothing is asked of the API for a page
  someone is only reaching for. An answer asked for at the press
  ([`api/answers-ahead.ts`](../../packages/web/src/api/answers-ahead.ts)) is handed over
  once, only to the sign-in it was given to, and only within a second of its coming: the
  page writes down the moment it took it as the time it read ("Updated 14:02"). All of
  them are let go when the person signs out, another signs in, or their venue or role
  changes; at the next press; at any change sent through the API client or the Diary's
  live line; and whenever that line comes up or tells of a colleague's change, because
  the page takes its next read as everything up to then. A question that failed
  is asked again by the page, which then says what went wrong. The page's guard still decides
  whether it opens. Change what a desk asks first and `staff-questions-ahead.test.tsx`
  fails until the two agree again.
- **Nobody is sent to another company before they press.** The sign-in form's scripts
  come from Clerk, and asking for them tells Clerk the address of the visitor's device.
  The privacy page says that Clerk has to do with people who sign in, so they are asked
  for as "Log in" goes down, never while someone passes it. A browser that has been to
  sign-in before (Clerk's own `__client_uat` cookie says so) has Clerk itself ready
  behind the front door and the about page (`PublicPagesAhead` and `SignInForm` in
  `router.tsx`, `components/auth/clerk-scripts.ts`).
- **A failure ahead of the press costs nothing.** It never reloads the page in use
  (`loadAhead` in `route-error-boundary.tsx`); if the page is then opened, it is asked
  for again, and what fails then is shown.
- **Links inside the site are `<Link>`s.** A plain `<a href>` throws the running page
  away and loads the app again. What a whole load gave for free is kept by hand
  (`lib/new-page.tsx`): the new page opens at its top and its title is said.
- **A page that is late says so.** React keeps the old page up until the new one's code
  has come. After 500 ms of that, `PageOpening` says that the page is on its way.
- **No long glide.** A link to a place far down its own page ("Ask about a date") comes
  up to it at once and glides only the last half window (`lib/use-hash-target.ts`); the
  browser's own glide took three quarters of a second. Back still returns to where the
  person was.
- **No fade on arrival.** A fade holds a finished page back for as long as it lasts, on
  every visit. The front door fades in once, as a visit begins.

`front-door-routes.test.tsx` fails when a public page links to an address whose route
names no code, `DashboardLayout.test.tsx` when a header button does not say where it
leads, and `GuardedPagePreload.test.tsx` when the staff pages stop bringing each other's
code.

## Measuring it

[`scripts/page-moves/measure.mjs`](../../packages/web/scripts/page-moves/measure.mjs)
presses the main links of a built site and times each from the press to the frame in
which the next page's heading and main content are painted: in a new browser with
nothing loaded, on the way back, and a second time. Its first lines say how to build the
site for it and what each option does. The clock runs in the page itself. An element
counts once it is inside the window, opaque and not covered, so a page that is still
faded or behind a curtain is not there yet.

There are four profiles: a desktop on an office line and on a hall's shared Wi-Fi, a
phone on good 4G and on weak 4G. The phone is a slowed desktop browser, not a phone:
read it for what changed between two builds, and check a real phone before you promise
anyone a number. Run the tool with `--plant 300` once before you rely on it: the moves
that wait for the API have to come out later by as much.

The sign-in form is Clerk's, and Clerk answers only under the site's own name. `--as`
serves a build under that name in the test browser alone, so that a change to it can be
timed before it is live.
