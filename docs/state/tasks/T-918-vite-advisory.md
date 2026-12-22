# T-918: Vite moves past a critical advisory on its development server

- Status: in review. Pull request opened on 16 December 2026.
- Impact: 4. Effort: under an hour. Dependencies: none.
- Source: GHSA-p4f5-76q4-ffq7, rated critical: Vite's development server could be reached over the network in versions from 4.0.0 up to but not including 6.4.6. From 16 December 2026 `pnpm audit --audit-level=moderate` failed on the lockfile's vite 6.4.5, so every CI run's Security Audit failed. That job is not a required check, but the deploy runs only when the whole CI run succeeds, so no run of the default branch could deploy. The default branch's run on a9e57be6a (CI 49877790202) failed on this alone.

## What the pull request changes

- `package.json`: the existing `pnpm.overrides` pin `"vite": "6.4.5"` becomes `"6.4.6"`, the first release with the fix.
- `packages/web/package.json`: the web app's own pin of vite moves from 6.4.5 to 6.4.6 with it.
- `packages/types/src/__tests__/dependency-pins.test.ts`: the test that holds the audited pins expects 6.4.6 for both, and its comment names this advisory beside the two before it. The pull request's first run failed on it alone (`expected '6.4.6' to be '6.4.5'`), which is what the test is for.
- `pnpm-lock.yaml`: resolved again with pnpm 9.15.4 (lockfile only). vite 6.4.5 becomes 6.4.6 wherever it was resolved, including in the peer names of the packages that depend on it; no other package changes.

## Checked

- `pnpm audit --audit-level=moderate` on the default branch's lockfile at a9e57be6a: three critical findings, all GHSA-p4f5-76q4-ffq7 in vite (CI 49877790202, Security Audit). On this branch's lockfile: no known vulnerabilities.
- Every changed lockfile line is a vite version, a peer name that carries it, or vite's own integrity line.
- The pull request's own CI run is the check of the build, the browser suites and the GPU gate.
