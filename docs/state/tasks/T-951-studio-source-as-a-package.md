# T-951: Trades Hall Studio's code as a package, unchanged

- Status: in review, in the pull request that adds this file. Its figures (the checks, their counts and what was
  not checked) are in that pull request's description.
- Impact: 4. Effort: 3 days. Dependencies: T-923 (goal 22, the platform on Studio), which this serves.
- Source: T-923's decisions of 19 December 2026: Studio's source comes into this repository as a package, imported
  unchanged; photographs and films are not committed.

## What it adds

- `packages/studio`: the 335 text files of Studio's build `84096cc4`, read on 19 December 2026, byte for byte and
  at their own paths, in a commit that holds nothing else. Studio's own folders have changed since that day; this
  is that build.
- `packages/studio/check`: a manifest of every file of the build (path, length, SHA-256): the 335 here, the 35 left
  out with the reason, and the 267 pictures, figures, films, fonts and survey pictures kept elsewhere, not in the
  folder (the web app serves 18 of the same pictures, and three of the fonts are among the API's own). The check
  refuses a changed byte, a missing file, a link in place of a file, a file that is not listed and a path listed
  twice, and the rows for the code files have to give the build's own id again. CI runs it in
  `.github/scripts/studio-package.test.mjs`.
- `packages/studio/README.md` and `THIRD-PARTY-NOTICES.md`.
- One line each in `.gitattributes` (Git changes no line end in the folder) and `.dockerignore` (the folder is not
  sent to build the API image), and three reviewed entries in the record scope rule's list of known mentions: the
  manifest rows that name Studio's own left-out notes.

## Decisions

- 19 December 2026. The copy is of one build, not of a working folder: the build's id is a hash over its code
  files, and the manifest has to give it again.
- 19 December 2026. No `package.json` in the folder, so pnpm, lint, typecheck, build, test and the lockfile pass it
  by.
- 20 December 2026. `hallGrade.js`, the colour table of the hall look, is included with credit.
- 21 December 2026. The pictures, figures, films and fonts of the build are kept elsewhere, not in the folder. When
  the build was read, nothing served them to Studio but its own local server, on the computer Studio is built on, so
  the folder's own text says that and not that they are hosted; a case in the package's test holds it to that until
  they are.
- Nothing is served from the folder yet. What has to be settled first is listed in its README.

## Open

- Studio's folders have moved on since build `84096cc4`. Bringing the package to a later build is a change of its
  own: a new copy, manifest and id, and the same reading for names, licences and private material.
- The source of `plan/review.js`, a built file, goes back into the repository before anything is served from the
  folder.
- `.railwayignore` does not name the folder, so a hand-run upload of the repository would carry it; add it the next
  time that file changes for another reason (it is on the API's deploy watch list).
