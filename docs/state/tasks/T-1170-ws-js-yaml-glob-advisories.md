# T-1170: the lockfile takes ws, js-yaml and glob past new advisories

- Status: in review.
- Impact: 5. Effort: two hours. Dependencies: none.
- Source: four advisories that the registry's audit took up on 30 December 2026 between 21:02 and 21:10 UTC: GHSA-rx28-c24h-x234 (ws, high), GHSA-2xrw-5p2q-h55j (js-yaml, high), GHSA-c2rc-mfgr-7g6v and GHSA-hp5p-9wvv-f553 (glob, moderate). The audit of 20:53 UTC still passed on the same lockfile; since then every CI run's Security Audit job fails. That job is not a required check, but the Deploy workflow, the second pass that applies database changes, starts only after a CI run of the default branch that is green in every job.

## Where they are used

- ws: the server's live connections (through `@fastify/websocket`), and happy-dom in the page tests.
- js-yaml: ESLint's configuration reader. glob: the web build's Sentry plug-in and the mail preview (react-email). Development dependencies, reading our own files.

## What the pull request changes

- `package.json`, three `pnpm.overrides` entries:
  - `"ws@>=8.0.0 <8.23.0": "8.23.0"` becomes `"ws@>=8.0.0 <8.23.4": "8.23.4"`. The audit asks for 8.23.2. ws's own notes name two more advisories of the same kind that 8.23.4 mends (GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525) and that the audit did not know yet, so the entry goes there at once.
  - `"js-yaml": "4.3.2"` becomes `"4.3.3"`, the first release with the fix.
  - `"glob@>=9.0.0 <14.0.6": "14.0.6"` becomes `"glob@>=9.0.0 <14.0.9": "14.0.9"`, the first release with both fixes. It asks for minimatch `^11.0.8`; the lockfile gives it 11.0.25 (T-1152).
- `pnpm-lock.yaml`: resolved again with pnpm 9.15.4 (lockfile only). These three packages change and nothing else.
- `packages/types/src/__tests__/dependency-pins.test.ts`: the test that holds the audited pins expects the three entries.
- `packages/api/src/__tests__/helpers/open-socket.ts`, used by the five test files that open a socket without a port: `@fastify/websocket` 11.2.0 writes the version header of its own test helper as a number, and ws has compared that header as text since 8.23.1, so the helper alone was refused with 400. A header that comes over a connection is text. No product code changes.

## Checked

- `pnpm audit` on this branch's lockfile: no known vulnerabilities, at any level.
- Each of the three packages: the lockfile's integrity was counted again from the package itself; none has an install script; none brings a new dependency.
- Every changed line of ws's and js-yaml's code, and of glob's `ignore` module, was read. ws: the four fixes, stricter reading of what a client offers when it connects (a browser's own offer is the same), and two headers more on two refusals. js-yaml: a limit on how a list used as a key is written out. glob: how an absolute `ignore` is escaped.
- The faults of ws were tried on a local computer against both releases: gone with 8.23.4.
- A server built as ours is, on a local port: ws's own client, Node's built-in WebSocket and handshakes written by hand (versions 13 and 8) get in with 8.23.0 and with 8.23.4.
- The API's live-connection tests that need no database: 92 of 92. Without the helper 18 of them are refused with 400.
- The pull request's own CI run is the check of every suite.

## Known, and not changed here

- glob's makers list three more advisories, all rated low by them, that no 14.x release mends (GHSA-ph72-6qx5-m2gq, GHSA-w4g8-mp59-hhc3, GHSA-c239-qjhw-c3qg). They are mended in 15.0.20, a major version on, and the audit does not name them today.
- minimatch 11.0.31 mends GHSA-j45f-28x4-x885 (low); the lockfile has 11.0.25.

- `@fastify/websocket` 11.3.8 writes the header as text itself. It also changes how the server handles a connection's errors and its own closing, so it is a change of its own.

## Later

The entries can go when `@fastify/websocket`, happy-dom, ESLint, react-email and the Sentry plug-in ask for these releases themselves.
