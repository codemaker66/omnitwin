# T-1066: a page whose own files will not load says so and opens again, in Safari too

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: a day. Dependencies: none. No migration, no change to the API, no graphics code.
- Source: a check of the site in real browsers on 24 December 2026, after the new planner's work on weak connections (T-1059)
  had measured what each browser does with a file that breaks off.

## What was wrong

1. **When the app's first file did not load, the page stayed on "Opening Venviewer…" for good**, in Safari, Chrome, Edge and
   Firefox alike: no words, no button. The first file is the app's own script, or the piece of React it cannot start without. The
   words for that moment existed ("Venviewer could not start. Reload this page to try again.") but stood in an attribute of the
   script's tag, and the build writes that tag anew. No visitor ever read them. The same happened when the file never came at all.
2. **Safari handed a broken file on to the next page.** A file that a page asks for ahead and that breaks off half way is kept by
   Safari, for this page and for the one after it. The app's own reload after such a break was given the same broken file, without
   the server being asked, and the visitor read "Something went wrong. Importing a module script failed." until they pressed
   "Reload Page", once or twice.
3. **The same failure read differently in each browser.** With the tab's one automatic reload spent, Chrome's visitors read
   "Couldn't reach the server" and Safari's the browser's own sentence.

## What changes

The first script in the page's head (`packages/web/index.html`) watches over the page's own files until the app runs. Once it
runs, `route-error-boundary.tsx` answers for a page's parts, as before.

- The first file will not load: the page asks its server and, if that answers, opens itself again, once a minute at the most for a
  tab (the same guard and the same rules as the app's). Otherwise it says "Couldn't reach the server. Check your internet
  connection, then try again.", with a button: the recovery screen's own words.
- The first file never comes: after twelve seconds, and again after twenty-four, the page asks one small question. That is what
  makes Chrome and Edge notice a line that has died; they then ask for every file again by themselves. After 25 seconds "This is
  taking longer than usual." and "Try again" stand beside the opening, which goes on, since the files may still come.
- Safari lets go of a broken file, because the page asks for it in another way (a question it calls off at once).
- The recovery screen has one wording for a part that will not load, in every browser.
