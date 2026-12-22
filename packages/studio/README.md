# Trades Hall Studio

Studio is the 3D and 2D planner for the rooms of Trades Hall: plain JavaScript modules, styles,
pages and data that a browser runs as they are. There is no build step.

This folder is an exact copy of the code of one build, `84096cc4`, read on 19 December 2026.
Nothing was edited. When it was read, the build was served from folders outside version control.
Studio has changed since that day: this is that build, not a later one.

## What is here

- The 335 text files of that build, each at its own path: scripts, styles, pages, data, the shaders
  inside the scripts, and three.js under `vendor/`. Every script and style sheet that they import or
  load by a fixed path is among them. The survey pictures are not: each is wrapped in a script that
  the page loads from `survey/` by the name of its station, and those scripts are not kept here.
- `hallGrade.js`, the colour table of the hall look. It is sampled from AgX as Blender ships it, and
  included with credit: see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
- `plan/review.js`, the 2D plan and the guest pages. It is a built file, not source: one minified
  bundle of 2 MB, made from the packages named in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)
  and from this repository's 2D planner work as of commit `623469037`, which is on a branch of its
  own and not in `master`. The change of that last commit is in it, and a search for the texts that
  the planner's commits add to the web app found in it every one that it could read, which is not a
  proof that all are there. Its entry script, which holds a sample event and stands in for the
  server, and some changes to the code it was built from, are in no repository. The sample event's
  guests are invented. It reaches no server. Read it as output.
- `check/`, this file and THIRD-PARTY-NOTICES.md, which did not come with the build.

## What is not here

- Photographs, figures, films, fonts and the survey pictures under `survey/`. They are kept
  elsewhere, not in this folder. When the build was read, nothing served them to Studio but its own
  local server, on the computer Studio is built on. Some of the same files are in this repository:
  the web app serves 18 of the pictures, and three of the fonts are among the API's own. The planner
  asks for most of these files, so it does not open from this folder alone. The manifest lists each
  one with its length and SHA-256, so that wherever they are put can be compared with the build. It
  also says which of them only the two gallery pages show, and which two no line of the code was
  found to name. The build's one drawn picture file, `assets/entry-landing.svg`, is text and is here.
- The two generated gallery pages of `stills/`, the working notes, the launchers, the local server
  and the scripts that render the films.

`check/manifest.json` names every file that was left out, with the reason.

## Before anything is served from here

Nothing is served from this folder yet. These are settled first:

- **The source of `plan/review.js`.** Nobody can review or repair 2 MB of minified code, so a task
  of its own puts its source back in the repository before anything is served from here.
- **Two sentences in `index.html` that speak of Studio as private.** Line 431 calls it a private
  study, and line 421 says that some directions are restricted where the capture is incomplete or
  private. Visitors would read them.
- **The switches tied to `http://127.0.0.1:48932`** in `rayStudio.js` (line 11) and
  `stills/gallery.js` (line 149). Each compares the page's own address with that one and turns a
  feature off anywhere else.
- **The credits that no page shows yet**, for the arrival film, the figures and the griffins. Their
  lines are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
- **The griffins' licence.** Their panels were traced from a photograph under CC BY-SA 4.0, and
  whether its share-alike terms reach the traced panels is not settled.

## Changing it

The code is changed only with the agreement of its builder. A changed file makes another build: the
file and its row in the manifest then change together, in one pull request. For a script, style
sheet, page or JSON file outside `assets/`, `stills/` and `survey/`, the build's id changes with them,
because the check takes the id over the rows of those files.

The folder has no `package.json` on purpose. pnpm takes a folder under `packages/` for a workspace
package only when it finds one, so lint, typecheck, build, test and the lockfile pass this one by.
Git is told to change no line end here, because some of the files mix both kinds.

## Checking it

```
node packages/studio/check/check.mjs
```

It compares every file with the manifest, refuses a file that is not on it and a link in place of a
file, and prints what was left out and why. CI runs the same check in
`.github/scripts/studio-package.test.mjs`.
