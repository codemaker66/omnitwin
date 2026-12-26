# T-1083: who opens the site while a release switches over is not locked out afterwards

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: a day. Dependencies: T-1066, whose first script it adds to. No migration, no change to the API, no graphics code.
- Source: the live site on 25 December 2026, opened seconds after a new build had gone live.

## What was wrong

A release changes over in a few seconds, and in them a visitor can get the new page and, for one of its files, the answer of the
build before: "there is no such file". Every file under `/assets/` is sent with the word to keep it for a year, because its name
changes with its contents. The hosting adds that word by the address alone, so the "no such file" had it too, and the browser kept
that for a year. Measured at the release of 15:01:57 UTC that day, from one place, on six connections for 45 seconds: one of 1,100
questions was still answered by the build before, 4.7 seconds after the new one was first seen.

From then on the page said "Couldn't reach the server". The app's own reload, "Try again" and the address typed anew were each
answered out of the browser's own store, and the server was never asked. Only another release that happened to change that file's
name would have freed the visitor. Nothing of it reached the error reports, because the app had not started.

## What changes

1. **No browser is told to keep a "no such file".** What no file answers, under the three rules that say a year (`/assets/`, the
   furniture models, the numbered voices), now goes to a small answer of its own (`packages/web/api/missing-file.js`): not there,
   and not to be kept. Files that exist are served as before; the hosting looks for them first.
2. **A page mends what a browser has kept.** When one of its files will not load, the first script in `index.html` looks for it in
   the browser's own store, which asks nobody. A refusal found there is asked for anew, past the store. The reload that follows
   anyway (T-1066) waits for that, five seconds at the most, and so does the app's own (`route-error-boundary.tsx`).
3. **The site's style sheet is asked for once more** when it will not load. Until now the page stood there bare, and nothing asked
   again.

Nothing of this runs while a page's files load.

## Measured in real browsers

The built site as it was and as this change builds it, over https, with each browser's own store kept between visits, on a hosted
machine (run 51801588756). One file is refused once, with the word to keep that for a year. "Shut out" means that "Try again", the
address typed anew and a visit on another day all ended at "Couldn't reach the server", and the server was not asked once.

| The file | Chrome's engine, before | Safari's engine, before | Firefox, before | Now, in all three |
|---|---|---|---|---|
| The app's first script | shut out | opened by itself | opened by itself | opens by itself |
| The piece it needs (React) | shut out | opened by itself | opened by itself | opens by itself |
| The site's style sheet | bare, on another day too | bare, on another day too | bare, right on another day | opens, with its style |
| The page's own part | shut out | the words, one press | opened by itself | opens by itself |
| The page's own style sheet | shut out | shut out | opened by itself | opens by itself |

- "By itself" is within 0.7 seconds of the first visit, one reload included.
- A visitor who was shut out before this change is let in at the first visit after it.
- A file that breaks off, once or each time, and one that never comes go as T-1066 left them.
- If the old build still answers when the page reloads itself, two or six seconds long, the visitor reads the words, and the first
  press of "Try again" opens the page once the file is there. That holds with the hosting's half; where a refusal is still told to
  be kept, Chrome's engine needs a second go.

## Checked

- 41 test files around the change, 1,007 cases passed, on a hosted machine; lint, types, the build and the checks of the finished pages.
- 22 faults put in one at a time, in the script, the app, the hosting's rules and its answer; a test noticed each.
- One new browser case in `navigation.spec.ts`: a small server refuses a file once and says to keep that for a year, and the page
  opens by itself. Ten times out of ten, and red without the change.
- The hosting builds it: a preview was made of it, with the small answer in it.

## Not checked

- That the hosting lets the small answer's "not to be kept" stand over the rule for the address. Its documentation says so. The live
  site shows it in a minute: a made-up name under `/assets/` must answer 404 with `Cache-Control: no-store`, and the page's own
  files 200 with their year.
- Safari on a Mac or a phone. Its engine was played on Linux.

## Left as it is

- The seconds of the changeover themselves. Skew Protection, a setting of the hosting account, would close them: a page would go on
  being answered by its own build. For a site built like this one each request would have to carry the build's name, and it would not
  cover a page that is opened anew. It is the owner's to switch, and after this change it is not needed.
- A page kept as somebody's old copy of a script's address, from before 16 October 2026, when a missing file was still answered with
  the front page. None has arisen since.
