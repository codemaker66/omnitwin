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
  quiet moment, takes one page at a time, and does nothing in a hidden tab. The planner's
  own head start on a phone (below) does not take these files for a page that is still busy.

With Data Saver on, or on a slow line, none of this comes before the click. The click
opens the page, and the page's code and its first questions are then asked for together.
A line is slow when the browser measures it as 3G or worse
([`lib/connection.ts`](../../packages/web/src/lib/connection.ts)), which begins at about
270 ms there and back. Safari and Firefox do not say, and count as an ordinary line.

A staff page also needs its data, and used to ask for it only once it was on the
screen: on a phone, a quarter of a second after the press. Now, as a link of the staff
header goes down, the first questions of the page it opens are asked with its code
([`lib/staff-questions-ahead.ts`](../../packages/web/src/lib/staff-questions-ahead.ts)),
and the page is handed the answers as it asks for the same things. A link to the desk that
is on the screen already asks nothing. The Day Board's day
runs to an hour that its venue sets, so the board starts from the hour that press has
just read (`pages/hallkeeper/lib/boundary-hours.ts`); without it, it asks for and draws
the day to midnight first and then the right one.

Links to the planner are the exception. They have
[a way of their own](../../packages/web/src/lib/planner-intent.ts), which on a slow line
waits for the press, and the planner's routes name no code. On the public pages they are
whole-page loads; the staff header's opens inside the app.

Code that is here is drawn at once ([`lib/lazy-with-preload.ts`](../../packages/web/src/lib/lazy-with-preload.ts)).
A plain `React.lazy` page shows its waiting line first even then, and React holds back
whatever replaces such a line for up to half a second, so give a page that people move to
`lazyWithPreload`.

Rules that keep this safe:

- **Data only at the press, and never kept.** Nothing is asked of the API for a page that a
  pointer or the keyboard only rests on. A finger's landing counts as a press, though it may
  be the start of a scroll: after one that was, a finger's questions wait for its click for a
  minute. An answer asked for at the press
  ([`api/answers-ahead.ts`](../../packages/web/src/api/answers-ahead.ts)) is handed over
  once, only to the sign-in it was given to, and only within four seconds of its coming. That
  is long enough for the page's code to follow it on a slow line, and short because the
  page writes down the moment it took it as the time it read ("Updated 14:02"). All of
  them are let go when the person signs out, another signs in, or their venue or role
  changes; at the next press; at any change sent through the API client or the Diary's
  live line; and whenever that line comes up or tells of a colleague's change, because
  the page takes its next read as everything up to then. A question that failed
  is asked again by the page, which then says what went wrong; only "too many requests" is
  handed over as it is, because asking again would add to them. The page's guard still decides
  whether it opens. Change what a desk asks first and `staff-questions-ahead.test.tsx`
  fails until the two agree again.
- **Nobody is sent to another company before they press.** The sign-in form's scripts
  come from Clerk, and asking for them tells Clerk the address of the visitor's device.
  The privacy page says that Clerk has to do with people who sign in, so they are asked
  for as a mouse goes down on "Log in", or with a finger's click, never while someone passes
  or scrolls over it. A browser that has been to
  sign-in before (Clerk's own `__client_uat` cookie says so) has Clerk itself ready
  behind the front door and the about page (`PublicPagesAhead` and `SignInForm` in
  `router.tsx`, `components/auth/clerk-scripts.ts`).
- **A failure ahead of the press is forgotten.** It never reloads the page in use
  (`loadAhead` in `route-error-boundary.tsx`); if the page is then opened, its code is asked
  for again, and what fails then is shown. So is a stylesheet, also one that several pages
  share: the build's own loader takes any sheet that the document names for one that has
  come, so `lib/page-styles.ts` looks whether it has.
- **Links inside the site are `<Link>`s.** A plain `<a href>` throws the running page
  away and loads the app again. What a browser does for a whole load, and on the way back
  to one, is done by hand:
  - the new page opens at its top, Back and Forward return to where the person was on it,
    and the new page's title is said (`lib/new-page.tsx`). So every page gives itself a
    title, and none puts an earlier page's title back as it goes;
  - an enquiry half written, on its way or sent is there again on the way back
    (`pages/fresh/kept-enquiry.ts`), for ten minutes and in memory only. A page opened by a
    link begins with an empty form: on a shared screen that may be the next person.
- **A page that is late says so.** React keeps the old page up until the new one's code
  has come. After 500 ms of that, `PageOpening` says that the page is on its way. A line can
  die without the browser noticing, so it asks our own server one small question after 2, 12
  and 24 seconds, which makes Chrome and Edge look; after 25 it offers "Try again", which
  loads the page whole. A page that waits for Clerk offers the same after as long: Clerk
  gives its scripts up by itself, never what they go on to ask (who is signed in, how the
  form is set), so "Checking access…" and "Loading secure sign-in." could stand for good.
  A new page that waits to hear who is here uses `components/shared/LongWait.tsx`; one that
  shows a form of Clerk's uses `components/auth/SignInPlace.tsx`, whose words stay until the
  form itself is drawn. Neither belongs inside a planner: to begin again there could cost
  somebody their work.
- **No long glide.** A link to a place far down its own page ("Ask about a date") comes
  up to it at once and glides only the last half window (`lib/use-hash-target.ts`); the
  browser's own glide took three quarters of a second. Back still returns to where the
  person was.
- **No fade on arrival.** A fade holds a finished page back for as long as it lasts, on
  every visit. The front door fades in once, as a visit begins, and only where its first
  screen did not stand there already (below).

`app-frame.test.tsx` fails when a piece of what stands around every page is taken out, or
when a public page's link loads the app again; `front-door-routes.test.tsx` when a public
page links to an address whose route
names no code, `DashboardLayout.test.tsx` when a header button does not say where it
leads, and `GuardedPagePreload.test.tsx` when the staff pages stop bringing each other's
code.

## The front door's first screen

A whole load of "/" shows the head, the hall's photograph and name and the ways in before
any script has come: `index.html` carries them, and the page takes their place. The build
writes them there ([`lib/front-door-block-plugin.ts`](../../packages/web/src/lib/front-door-block-plugin.ts)).

- **To change that screen, change the page** (`RoomsHomePage.tsx`, and
  `pages/front-door/first-screen.css` for the rules both use). `front-door-first-screen.test.tsx`
  then fails and says how to write the words anew. Never edit `first-screen.html` by hand.
  A line that only one kind of build has ends with whose it is: `walk` where the hall may be
  drawn (development, a preview), `tour` on the live site. The measured line's rules are in
  `walk.css`, which only the first kind carries.
- **Every rule in `first-screen.css` is on the line before the first word is,** and at every
  other address that `index.html` is served for: the tour, the sign-in, the staff pages. The
  whole screen is about 2.5 kB there, compressed. So what only the rest of the page needs
  belongs in `RoomsHomePage.css`. The test fails for a rule that nothing on the screen uses, and
  for a rule about that screen in `RoomsHomePage.css`, which only the page would have.
- **It stands at "/" alone,** though `index.html` is served for every address without a
  document of its own. It lies in a `<template>`, which shows nothing. Firefox reads
  ahead in there for pictures, so the photograph's address waits under `data-src` and `data-srcset`;
  a small script brings it out at "/" and takes it away everywhere else, and the titled
  copies (`route-documents.ts`) are written without it.
- **It stays behind the opening screen in the file.** Its script waits for the style sheets and
  holds up whatever is below it, and the watch over a dead line (T-1066) does nothing before
  the opening screen is there. `public-copy-sweep.test.ts` holds the built pages to it. At "/"
  `Activity.css` keeps the opening screen unseen for its first second, so it never flashes up.
- **It asks for no web font on a first visit.** The app does: fonts asked for
  earlier hold the app back on a weak line, and the page could be used later than without
  the screen. The words stand in the browser's own type.
- **The page goes on in that type until its own faces have come** (`keepType` in
  `lib/front-door-block.ts`). In place of a word whose face is on its way Firefox shows nothing for the
  first 100 ms, with `font-display: swap` as well: every word was gone for a moment as the page took
  over. The page asks for every upright weight itself and waits for them; an italic, or a family of
  its own, would have to be added there. The browser case fails for a word set in a face whose file has
  not come; the unit cases hold that every weight is waited for, which Chrome cannot show: it takes a
  weight that nobody asked for from the file it has, where Firefox asks anew. This holds only where the
  screen stands in the browser's own type. Whoever has kept the style sheets but not the faces, or comes
  to "/" from inside the app before they are there, sees what every other page of the site shows.
- **The page takes its place before the browser paints** (`lib/front-door-block.ts`): the
  keyboard stays on its link, the link under a resting mouse stays lit, and a link that somebody
  is pressing just then is left alone until the press has done its work.
- **The hall stays as the page takes over.** The photograph on the screen stays beneath until the page's
  own has come (for good only where it never does): on a slow line it is still on its way, and a
  browser that may not use the picture it has any more asks for it anew. The page listens for its
  `load` and never calls `decode()`: while a decoding that this asked for runs, Safari's engine draws
  nothing for the photograph, and the two share one picture, so both go dark.
- **Both photographs say `decoding="sync"`,** the one in the document and the page's own: they are drawn
  in the same frame as the words around them, not whenever the browser likes.
- **The files are asked for in this order:** the site's style sheets, then the app and the page's
  own code, then the photograph, which is larger than the rest together. In front of the page's code,
  on a server that sends each file whole, it kept an old phone on a weak line from using the page for
  two and a half seconds more. The live site's server sends the files in pieces by turns, so the order
  counts for less there: measure a change to it on that server too. The document itself has it, because
  not every browser reads ahead: a server's own list of five visits each shows Chrome and Firefox
  asking for the sheets and the app before the scripts in `<head>` have run, and Safari's engine as
  it comes to them. So the build names the sheets first and moves the app's scripts to the page's
  (`filesInOrder` in `home-route-preload-plugin.ts`, for every address), and `index.html` has the
  photograph's script behind them. The build stops if a file is not where it looks for it.
  Over HTTP/1.1 Firefox asks for no picture while a style sheet is still on its way: if a sheet is
  held up there, the words and links stand and the photograph follows once it has come.
- **The wait and what went wrong stand below it** (`standing.css`), in the words that
  `index.html` and the app have for them.

`e2e/front-door-first-screen.spec.ts` compares the two screens in a browser, element by
element and property by property, once nothing fades any more; the typefaces' names and what
only the boxes around the hall have are left out. It counts the frames without the hall's
name, and those in which the link under the keyboard or the mouse changes its colours.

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
