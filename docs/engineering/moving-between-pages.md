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
  It is asked for as someone reaches for the link, not by a quiet page. The exception is the
  about page's on a phone, 0.1 MB, which the front door brings by itself.
- **A control that is not a link** names the address in `data-opens`, as the staff
  header's buttons do.
- **The page has finished.** The front door, the about page, the staff pages and an
  event's sheet name the few places people go to from them (`CodeAhead` in `router.tsx`). A phone has no
  hover, so there this is the only head start. It waits for the page's load event and a
  quiet moment, takes one page at a time, does nothing in a hidden tab, and ends with a click
  that leaves for another page: what that one needs would stand behind it. The next page
  begins a list of its own, also under a header that stays, and so does a page that the
  browser gives back, and one that somebody goes Back to before the next has come. The planner's
  own head start on a phone (below) does not take these files for a page that is still busy.
- **One thing after another.** The site's host hands out what it is asked for in one moment in
  no order that a page can rely on, whatever the browser calls important (28 December 2026).
  So what is needed first is asked for first, and the rest once it is here. The front door asks
  for its photograph; then for the code of the about page and of signing in, 45 KB
  (`BEFORE_THE_ROOMS` in `router.tsx`, `bringCodeNow`), and on a phone for the page that its Plan
  links open, 12 KB, and, where its own photograph has come within 1.5 seconds, for the picture
  that the planner opens on, 90 KB (`bringPlannerPageNow` in `lib/planner-intent.ts`); on a phone
  with a weaker line for that picture next, once the code is here, so that it does not stand in
  the way of "Log in" (`bringPhonePictureNow`); then for as many pictures of its rooms as stand
  side by side on the screen; then, on a computer, for the planner's; and last for the rooms'
  others. Whoever moves the row has all of them at once, behind nothing but the photograph at the
  top (`RoomsHomePage.tsx`). Whoever goes down the page has the code that its links open first, that
  of the links at the foot included, 25 KB more (`bringCodeOfTheFoot` in `router.tsx`), and once it is
  here the pictures on the way: the rooms' on the screen and the photograph beside the enquiry form,
  0.4 MB. Asked for in one moment with those, the code kept a press on "Privacy" waiting for 2.4
  seconds on a weak line. A press on Plan needs the planner's picture here, not on
  its way: Safari begins it anew with the next page, and Firefox asks for the rest of it. Behind two
  of the rooms' pictures it kept a press waiting for 1.4 seconds on a weak line. Asked for just in
  front of those pictures, 0.4 MB on a phone, the light code came with the last of them in 13 visits
  of 18, and behind them "Log in" took 1.1 to 1.9 seconds on a weak line. It takes 0.2 now.
  Somebody who has pressed for another page meanwhile has the line to it, and this one goes on
  once they are back before that page has come (`nobodyIsLeaving` in `lib/new-page.tsx`). Once that
  page stands in its place, none of these steps goes on (`lib/one-after-another.ts`). And no
  step waits for good: a second at the most for the code, five for the pictures on the screen and
  the planner's.
  The about page keeps the same order (`FreshPage.tsx`, `FROM_THE_ABOUT_PAGE`), and its
  photographs of the rooms come last: a browser asks for the first two, 0.4 MB on a phone, long
  before anybody has scrolled down to them, and whatever a press needed came behind them. The first
  comes alone and the others behind it, so that a press finds little in its way. Whoever scrolls has
  them all at once. The others wait five seconds for the first at the most: Safari and Firefox leave
  one that is far down for whoever comes near it, and then nobody hears that it is here.
- **Measure nothing before the page has been drawn.** A question such as where something stands
  has the browser lay the page out there and then, and it asks for its letters, 0.2 MB, in front of
  the photograph at the top. The about page's own came 0.26 seconds later for it at 9 Mbit/s and 1.1
  at 1.6 (29 December 2026). An effect is no way round that: React often runs them before the first
  drawing, on a computer in eight openings of eight. An `IntersectionObserver` is told once the page
  has been laid out for that drawing.
- **A page waits for its own stylesheets only.** The build's own loader waits for those that a
  page brings, and `lib/page-styles.ts` for any it shares with a page that asked for them
  before. It knows them by what the document names as the page's own code is asked for. One that
  another page asks for later is not waited for: with those too, "Log in" stood behind the
  privacy page's stylesheet, a second on a weak line, with all of its own files here.
- **What a page can be drawn without stands at the end of its body.** Safari paints nothing
  while a stylesheet in the head is on its way, whoever put it there. For the one that names the
  planner's letters, 1 KB behind a megabyte of code, its curtain came 1.5 seconds late there
  (`requestStylesheet` in `router.tsx`).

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
runs to an hour that its venue sets. Until the venue's settings have answered, the press
and the board both ask for the day by the hour that was last read in this tab or, where
nobody has read it yet, by the standard one (`pages/hallkeeper/lib/boundary-hours.ts`), also
when the board is opened by its address. The standard hour is only a guess: the board shows
nothing of such a day until the venue's own hour is in, cannot be read, or has kept it waiting
for three seconds (`useDayBoundary`). It used to draw its rooms, take them away as the settings
came, and draw them anew. A press on a link to an event's
sheet asks for the sheet and its shared checks side by side, and so does the sheet when it
is opened another way. Where checks made on this device still wait here to be sent, the
sheet reads those first.

Links to the planner are the exception. They have
[a way of their own](../../packages/web/src/lib/planner-intent.ts), which on a slow line
waits for the press, and the planner's routes name no code. On the public pages they are
whole-page loads; the staff header's opens inside the app. On a phone the front door also
fetches the planner by itself once it is quiet, on a slow line too: the owner chose every
phone but one with Data Saver on. The lightest files come first and no more than 100 KB of
them are on their way, and a click that opens another page calls those off; the rest is
asked for once that page has come and has finished. All of them at once kept the about page
waiting for a second. A file heavier than 100 KB comes alone, and there are three: 212, 274
and 498 KB. Safari takes two files at a time.

A file that has been called off does not stop at once: of the one of 498 KB the site's host
still sends 200 to 360 KB (28 December 2026). Calling it off is worth it all the same. A small
file asked for at the press came 0.3 to 0.5 seconds sooner for it on a weak line (1.6 Mbit/s),
and hardly sooner on one of 9. A picture of 0.4 MB the host has handed on whole by then, and
calling that off freed nothing, so pictures are left to come.

A page pressed for while the three were coming took up to 0.36 seconds on a phone, in nine tries
of ten. The front door therefore brings first what its other links need, and such a press takes
0.2: the about page, signing in, the privacy policy with the two pages that share its
code and, on a phone, behind all code, the about page's photograph. A new link on the front door
belongs in that list too (`FROM_THE_FRONT_DOOR` in `router.tsx`). Not the panorama tour: it is
the hall in 3D and shares its large files with the planner.

A whole-page load also needs the page itself: 12 KB, asked for only at the press, and then
behind whatever else is on the line. The front door and the about page therefore tell the
browser of it, by [speculation
rules](https://developer.chrome.com/docs/web-platform/implementing-speculation-rules), and a
press within the next five minutes opens it from memory, a second one as well. Chrome and Edge
ask for it last of all that is on the line, and a press waits for a page that is on its way.
So while a page's own pictures are coming it is left to the press, which asks for it first of
all. Its letters do not hold it back: on a weak line the front door's were on their way for a
second more, and then nothing brought the page at all. Once the pictures are here, a mouse or
the keyboard that reaches for a Plan link brings it at once and the planner's files a tenth of
a second later (`usePlannerIntent`). A phone gives no such sign. There both pages bring the
planner's by themselves, in front of the rooms' pictures (`bringPlannerPageNow`), or a moment later
where a small picture of their own, such as the arms, is still on its way (`bringPlannerPictureNow`).
Behind the rooms' it was not here for a press in the first seconds, and on a weak line the screen
then stood still for 1.4 seconds, and for 2.4 at the next press on Plan.

The picture of the hall that the planner's curtain shows comes by itself on both of these
pages, on every device (`bringCurtainPicture`): before the rooms' pictures that nobody sees
yet, and on a phone before all of them. It is 0.1 to 0.2 MB on a phone and up to 0.7 MB on a
large screen. The curtain covers the screen, so one held upright shows only the middle of the
picture. It gets the middle alone, as tall and as sharp as the whole at half its weight
(`UPRIGHT_SCREEN` in `components/shared/arrival-media.ts`); `index.html` makes the same choice
by hand, and a test fails when the two differ. With Data Saver on it is left to the press, and
on a line that the browser measures as 3G or worse it comes only on a phone's front door,
which brings the whole planner. Somebody who rests a mouse or the keyboard on the link before
that brings it too, but that alone was not enough: at most presses it was still on the line,
the planner's page opened from memory at once, and the change of page threw away what had come
of it. On a line of 9 Mbit/s a press after 0.3 seconds of rest then took 1.1 seconds, and with
the picture here it takes 0.14. The planner's files do not wait for it on these pages. With
the picture here, the curtain stands whole in its first frame, picture and words. Firefox says
so of a picture only once the script that drew it has ended, so the curtain looks a second
time then, still before that frame. One that comes while the words are still rising comes in
with them, and a later one dissolves in over half a second, as before (`RouteArrival.tsx`).
Left to the planner's page, it came half a second after the words on a phone, and they stood
on a dark screen until then.

The files then come in portions, as they do on a phone, and none are asked for at the press.
With all of them asked for at once, a page that only the press asked for came behind them:
1.4 seconds later on a line of 9 Mbit/s. And a hundred requests in the moment of a press held
up a quick line by 65 ms. The staff header's link needs no page and brings all of them at
once, at the press too.

Firefox has no such rules, and asks at the press as before. So does Safari, on purpose: it
has had them since 27.3 (December 2026), but by its source it keeps such a page without any
limit of age, so in a tab left open over a release a press would open the planner of before.
Nobody has tried that on an iPhone yet. The page is only ever fetched ahead. Never let a rule
`prerender` it: that would run it, and the planner makes a plan as it opens. A rule finds its
link by the address, to the letter, so both take that from `PUBLIC_PLAN`.

The planner's code is over a megabyte, and running it takes a phone half a second. It waits
until the arrival curtain has been drawn (`lib/once-drawn.ts`), so that whoever has the files
already sees at once what is opening. Two more things keep that curtain from waiting. Where
the planner opens, the app draws its first screen in the very task in which its first file
runs (`main.tsx`): in a task of React's own it came after whatever the browser had to hand to
the page by then. And of its hundred files the planner's page asks at first for six only, the
small ones that ask its first questions. The eight heavy ones, 1.2 MB, are asked for once the
app runs and the picture that the curtain opens on is here or will not come
(`plannerRoutePreloadScript` in `lib/home-route-preload-plugin.ts`, `lib/planner-picture.ts`),
and the ninety light ones follow with the page's own import. Handed all of them first, a phone
drew the curtain up to 140 ms later. And asked for in one moment with what that first screen
stands on, 240 KB, the heavy ones came mixed with it. Opened by its address on a weak line
(1.6 Mbit/s, the site's own host, nine visits each way), that screen had its files after 3.2
to 5.6 seconds, and now has them after 1.4 each time; pressed on another page, it waited 0.5
to 3.5 seconds for its picture, and now waits 0.6. The heavy files are all here 0.3 seconds
later than they were on a line of 9 Mbit/s, and no later on a weak one. Every other page is
left to React. Drawn at once as well, the front door and the about page showed their waiting
screen first, and then stood about 150 ms later on a phone.

Whatever has been asked for shares the line, however unimportant the browser calls it, so
whatever the planner needs first has to be asked for first (`lib/planner-route-start.ts`): its
questions to the API, its code, and the photographs of the hall, for which the plan's room has
to be known. The venue's rooms name a new plan's, and a saved plan's own answer names its
(`startHallOf`). The photographs are the last thing the curtain waits for. Left to the hall
itself, which asks for them once it has been built, and behind the film, they kept a saved
plan's room back for four seconds on a computer on shared Wi-Fi (5 Mbit/s). What the curtain
itself shows goes before them: the venue's answer, without which it shows nobody's picture,
and that picture. A saved plan's photographs start once both are here or have failed. Asked
for behind the photographs, both came after them, and the curtain stood dark until it lifted.
A new plan's address names its room, so `index.html` asks for its picture before anything
else. Its photographs start once the planner's own code is here (`codeHere`). Asked for as
soon as the venue's rooms were known, they came mixed with it: at the site's own host the code
was here after 2.6 seconds instead of 1.7 on a line of 9 Mbit/s, and after 13.9 instead of 8.1
on one of 1.6 (28 December, eight and seven visits each way). The last photograph comes 0.1 to
0.2 seconds later for it. Firefox passes over such an early request unless an address stands
beside the choice of files. A browser that cannot choose (Safari before 17.2) would fetch that
address whatever the page then shows, so it is given none.

Last of all comes the film that plays on the curtain, once the photographs are here and the 3D
view is being prepared (`filmMayCome` in `PlannerThreshold.tsx`). Asked for as the curtain
came, its 1.2 MB brought the 3D view 1.2 seconds later on a phone. Asked for behind the
photographs but before they were here, it still took up to 2.4 MB of that shared Wi-Fi from
them, and a new plan's room opened 1.7 seconds later for it, a saved one's 3: the site's
host hands out in turns whatever is wanted. On a quicker line they are here about as soon as the
3D view is being prepared, and the film loses nothing by waiting. With Data Saver on, the
photographs are left to the hall, and on a computer without WebGPU nothing says ahead which
ones it will take. It then fetches them itself, and says so when it has counted in the last. A
film that is still coming as the curtain goes is let go, and a curtain that already lifts asks
for none. On that Wi-Fi the still picture is all that is seen.

Code that is here is drawn at once ([`lib/lazy-with-preload.ts`](../../packages/web/src/lib/lazy-with-preload.ts)).
A plain `React.lazy` page shows its waiting line first even then, and React holds back
whatever replaces such a line for up to half a second, so give a page that people move to
`lazyWithPreload`.

An answer that is here already belongs in the page's first picture as well. The Diary and
the Day Board therefore begin to read before the browser draws them (`useCalendar.ts`), and
mostly it is. Read a moment later, the empty board is laid out and painted first, and the
full one after it.

What a slow phone pays for from then on is drawing, and the Day Board is one component of a
thousand lines, drawn whole whenever anything it holds changes. So a hook that reads for a page
**begins as it is about to be**. Five of the board's wrote down only after the first picture that
they were loading, and an empty list from the device's own store took the place of another empty
one. That was seven drawings to an opening, some of them with nothing new in them, and two
questions asked twice. Now it is four to six, by how the answers come, and
`DayBoardOpening.test.tsx` fails when the board is drawn again before anything has been answered,
or asks a question twice. Two smaller things of the same kind:

- **An answer is checked as it is** (`CHECKED_AS_IT_IS` in `api/answer-check.ts`). The first time
  zod checks something it writes a function for every object in it, and most answers are checked
  once. Without those functions it is the quicker up to about 300 entries, and 2 to 4 ms slower at
  1,000. On a slow phone the presses into the Day Board came 7 and 13 ms sooner. What it finds is
  the same.
- **The mark of work that has begun stands at once and moves later** (`components/shared/Activity.tsx`).
  Its 56 dots, 28 in a small one, are as many animations, and an empty Day Board shows 196 of them.
  Making them took a slow phone 0.04 to 0.09 seconds of a press into the board, and 0.05 of one into
  the Diary. It is one still drawing now, the first frame of the same dots, and they take its place
  when the work has lasted 0.3 seconds. On a weak line only the later presses gain by it.

A page that stands lets the phone rest. A movement costs for as long as it goes on, also where
nobody sees it:

- **Only what changes is written in** (`Inked` in `pages/fresh/letter-ink.tsx`). The first words at
  the foot of the front door and the about page faded in as the page opened. That part is left
  undrawn until somebody comes near it (`content-visibility: auto`), so the fade ended unseen, and
  Chrome then went on asking for a frame each time the screen is drawn. `enquiry-letter.spec.ts`
  asks that no animation is left once the front door stands.
- **A weight that a typeface has not been drawn in before costs ten times one that it has** (27 and
  2.3 ms on a phone slowed four times). The word "lit" in the about page's headline came to a new
  one with every frame, for as long as the page was open. It is lit once now, in forty steps over 3.4
  seconds, stays lit, and stands in the room of its heaviest from the start, so that nothing around
  it moves.

A browser compiles a function when it is first called, on the page's own thread, and drawing
a page calls nearly all of its functions at once. The scripts that every page loads first and
those of the staff's daily pages therefore begin with a line that has Chrome compile them
whole while they come, on another thread
([`lib/compile-hint.ts`](../../packages/web/src/lib/compile-hint.ts)). It brings the Day Board
about 80 ms sooner on a phone and costs memory, so it is not for the whole site.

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
  it comes to them. So the build names the sheets first (the code that the app shares with its pages has
  one of its own, `shared-chunk.ts`) and moves the app's scripts to the page's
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

What it must not do is change what it times. It scrolls to the link before the page
settles, because a scroll can bring pictures that then share the line with the page pressed
for. It keeps the venue's clock and time zone. It stands on each page for 2.5 seconds before the
next press or the Back button (`--between`): after 0.6, as it used to, a page that has just come
back has not begun to look ahead, and nobody presses that soon. And it never uses a locator or a wait of
Playwright's on the page: they leave listeners on the window for which Chrome holds back
the page's timers and its freshly loaded code while a finger is down, and every press on a
phone then looks slower than it is. `timer` in its JSON is the check on this: the
milliseconds until a timer set at the press ran. On the phone the press's own work takes
it to about 50; where something holds the page back it is over 100.

There are four profiles: a desktop on an office line and on a hall's shared Wi-Fi, a
phone on good 4G and on weak 4G. The phone is a slowed desktop browser, not a phone:
read it for what changed between two builds, and check a real phone before you promise
anyone a number. Run the tool with `--plant 300` once before you rely on it: the moves
that wait for the API have to come out later by as much.

The narrow line of these profiles is the browser's own imitation. It gives every file a share
of the line at once, where on a real one a new file waits for what has been sent already, so it
hides what a file fetched ahead costs the page that is pressed for. For that, narrow the line
itself and say `--narrowed`. On Linux,
[`narrow-line.sh`](../../packages/web/scripts/page-moves/narrow-line.sh) runs one command on
such a line, in a network of its own, so that nothing else is slowed:

```bash
bash scripts/page-moves/narrow-line.sh 9 60 node scripts/page-moves/measure.mjs --dist <folder> --profile phone --narrowed
```

It has a lane for each way. On a single one the requests, and the receipts for what has come,
wait behind the files that are coming, and a page behind many of them looks a fifth slower
than it is.

How near that is to the real site was measured in December 2026, on the same machine and the
same line, in seconds, middle and 90th percentile: a press on the about page took 1.16 / 1.21
there and 0.95 / 1.16 here, on the privacy page 1.03 / 1.22 and 1.05 / 1.10, and on Plan 2.68
/ 2.81 and 2.37 / 2.43. The tool's server does what the hosting does where it counts: it packs
as tightly, goes on with a picture that was cut off, and says so when the browser has a file
already. And like the hosting it hands out in no order what it is asked for in one moment: a
piece of 32 KB at a time, now of this file and now of that, whatever the browser calls urgent
(`handOut` in `server.mjs`; the visits behind it are in T-1080's record). While it still kept
the order of asking, it showed gains that no visitor got. So what must be here first is waited
for, and only then is the rest asked for. It differs in one thing: beside a heavy script on a
weak line the hosting lets a small file through sooner. The tool's browser keeps a page that
is left for another document, as every visitor's does.

The sign-in form is Clerk's, and Clerk answers only under the site's own name. `--as`
serves a build under that name in the test browser alone, so that a change to it can be
timed before it is live.
