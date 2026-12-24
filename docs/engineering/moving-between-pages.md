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
- **A control that is not a link** names the address in `data-opens`, as the staff
  header's buttons do.
- **The page has finished.** The front door, the about page, the staff pages and an
  event's sheet name the few places people go to from them (`CodeAhead` in `router.tsx`). A phone has no
  hover, so there this is the only head start. It waits for the page's load event and a
  quiet moment, takes one page at a time, and does nothing with Data Saver on, on a
  slow line or in a hidden tab.

Links to the planner are the exception: they are whole-page loads with
[a way of their own](../../packages/web/src/lib/planner-intent.ts), and the planner's
routes name no code.

Rules that keep this safe:

- **Only code, never data.** The page's guard still decides whether it opens and what it
  reads, and nothing is asked of the API for a page nobody has opened.
- **Nobody is sent to another company before they press.** The sign-in form's scripts
  come from Clerk, and asking for them tells Clerk the address of the visitor's device.
  The privacy page says that Clerk has to do with people who sign in, so they are asked
  for as "Log in" goes down, never while someone passes it. A browser that has been to
  sign-in before (Clerk's own `__client_uat` cookie says so) gets them ahead like any
  other code (`SignInForm` in `router.tsx`, `components/auth/clerk-scripts.ts`).
- **A failure ahead of the press costs nothing.** It never reloads the page in use
  (`loadAhead` in `route-error-boundary.tsx`); if the page is then opened, it is asked
  for again, and what fails then is shown.
- **Links inside the site are `<Link>`s.** A plain `<a href>` throws the running page
  away and loads the app again. What a whole load gave for free is kept by hand
  (`lib/new-page.tsx`): the new page opens at its top and its title is said.
- **A page that is late says so.** React keeps the old page up until the new one's code
  has come. After 500 ms of that, `PageOpening` says that the page is on its way.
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
