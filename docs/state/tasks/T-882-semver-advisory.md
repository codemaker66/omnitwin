# T-882: the lockfile takes semver past a new denial-of-service advisory

- Status: in review. Pull request opened on 16 December 2026.
- Impact: 4. Effort: under an hour. Dependencies: none.
- Source: GHSA-rfgr-cjwv-66j6, published on 15 December 2026 at 21:16 UTC: a regular-expression denial of service in node-semver's range parsing, rated moderate. From then on `pnpm audit --audit-level=moderate` failed on the lockfile's semver 6.3.1 and 7.8.5, so every CI run's Security Audit job failed. That job is not a required check, but the deploy runs only when the whole CI run succeeds, so no run of the default branch could deploy.

## What the pull request changes

- `package.json`: `pnpm.overrides` gains two range pins beside the existing pins of the same kind: `"semver@>=6 <6.3.2": "6.3.2"` and `"semver@>=7 <7.8.6": "7.8.6"`. These are the newest releases of their lines (npm's `latest-6` and `latest` tags).
- `pnpm-lock.yaml`: resolved again with pnpm 9.15.4 (lockfile only). semver 6.3.1 becomes 6.3.2 and 7.8.5 becomes 7.8.6 wherever they were resolved, and the two pins are recorded. Nothing else in the lockfile changes.

## Checked

- `pnpm audit --audit-level=moderate` on the default branch's lockfile at 0ce5c2c92: two moderate findings, both GHSA-rfgr-cjwv-66j6 in semver. On this branch's lockfile: no known vulnerabilities.
- The lockfile's diff touches only semver entries and the two override lines.
- The pull request's own CI run is the check of the whole build and every suite.
