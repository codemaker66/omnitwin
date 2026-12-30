# T-1152: the lockfile takes minimatch past a new denial-of-service advisory

- Status: in review.
- Impact: 4. Effort: under an hour. Dependencies: none.
- Source: GHSA-p9q2-3w37-w9wr (moderate), published on 30 December 2026 at 00:40 UTC: minimatch 11.0.0 to 11.0.24 can be made to use the processor for seconds by one long pattern written for it. The audits of 00:49 and 01:47 UTC still passed; at 04:37 UTC `pnpm audit --audit-level=moderate` failed on the same lockfile's minimatch 11.0.10, and since then every CI run's Security Audit job fails. That job is not a required check, but the Deploy workflow, the second pass that applies database changes, starts only after a CI run of the default branch that is green in every job: while the audit is red it does not start. The hosts bring the site and the server out on every landing all the same.

## Where it is used

Only developer tools bring it in: typescript-eslint in every package, the web build's Sentry plug-in and the mail preview (react-email), the last two through glob. All three are development dependencies. The patterns they read are our own.

## What the pull request changes

- `package.json`: the existing `pnpm.overrides` entry `"minimatch@>=7.0.0 <11.0.10": "11.0.10"` becomes `"minimatch@>=7.0.0 <11.0.25": "11.0.25"`, the first release with the fix.
- `package.json`: the entry `"brace-expansion@>=4"` moves from 5.0.12 to 5.1.6. minimatch 11.0.25 asks for `^5.1.6`, and an override is laid over that range in silence: with the first entry alone the lockfile gave it 5.0.12, and neither the install nor the audit said so. Nothing but minimatch 11 uses this line of brace-expansion.
- `pnpm-lock.yaml`: resolved again with pnpm 9.15.4 (lockfile only). Three packages change: minimatch 11.0.25, brace-expansion 5.1.6 and `@isaacs/nonrecursive-glob-match` 1.1.14 (from 1.1.0; minimatch 11.0.25 asks for `^1.1.13`). Nothing else changes; minimatch 3.1.5 and brace-expansion 1.1.21, which ESLint itself uses, stay.
- `packages/types/src/__tests__/dependency-pins.test.ts`: the test that holds the audited pins expects both entries, so that the one is not raised without the other.

## Checked

- `pnpm audit --audit-level=moderate` on the default branch's lockfile: this one finding. On this branch's lockfile: no known vulnerabilities, at any level.
- Each of the three packages: the lockfile's integrity is the registry's, and was counted again from the package itself; each was published from its own project's workflow with signed provenance for that tag; none has an install script.
- Twenty ordinary patterns with five sets of options against 31 file names gave the same answers with the old three packages and the new.
- `@isaacs/nonrecursive-glob-match` 1.1.14 was two days old, so its packed source was compared with 1.1.0's. Beside formatting: a limit on the work of one match and quicker bookkeeping, and three corrections in character classes (a class whose range runs backwards, such as `[b-a]`, no longer spoils the rest of the pattern; `[!b-a]` matches any character; `^` is escaped inside a class). It loads nothing but its own files. On 14,372 made-up patterns against 20 names, old and new gave different answers only for patterns with such a backwards range, and the minified file that is loaded answered as the readable one does. minimatch's range also takes 1.1.13 (25 December), which has the limit and lacks the first two corrections; holding it back would need an override of its own.
- The fault itself, with a pattern of the advisory's kind: 6,529 characters kept minimatch 11.0.10 busy for 11.9 seconds and 11.0.25 for 1.0, on the same computer and with the same result.
- A real install from the new lockfile (pnpm 9.15.4, Node 22.18), then: the lint of all nine packages, 0 errors (the one warning, an unused directive in a test of the web app, is on the default branch too); the build of every package; the pins' test, which fails when either entry is left behind. typescript-eslint loads 11.0.25, and glob finds the same files as a plain search.
- The pull request's own CI run is the check of every suite.

## Known, and not changed here

glob 14.0.6 loads a copy of minimatch that is built into its own file. No override reaches that copy, and the advisory and the audit speak of the package only. The patterns that reach glob are our tools' own.

## Later

Both entries can go when typescript-eslint and glob ask for these releases themselves.
