# T-1170: the lockfile takes ws, js-yaml and glob past new advisories

- Status: in review.
- Impact: 5. Effort: two hours. Dependencies: none.
- Source: five advisories that the registry's audit took up on the evening of 30 December 2026: GHSA-rx28-c24h-x234 (ws, high), GHSA-2xrw-5p2q-h55j (js-yaml, high), GHSA-c2rc-mfgr-7g6v and GHSA-hp5p-9wvv-f553 (glob, moderate) between 21:02 and 21:10 UTC, and GHSA-ph72-6qx5-m2gq (glob, moderate) by 23:29 UTC, when this change's first run met it. The audit of 20:53 UTC still passed on the same lockfile; since then every CI run's Security Audit job fails. That job is not a required check, but the Deploy workflow, the second pass that applies database changes, starts only after a CI run of the default branch that is green in every job.

## Where they are used

- ws: the server's live connections (through `@fastify/websocket`), and happy-dom in the page tests.
- js-yaml: ESLint's configuration reader. glob: the web build's Sentry plug-in, which asks it for the source maps to send and then to delete, and the mail preview (react-email). minimatch: glob, and ESLint's TypeScript parser. Development dependencies, reading our own files.

## What the pull request changes

- `package.json`, four `pnpm.overrides` entries:
  - `"ws@>=8.0.0 <8.23.0": "8.23.0"` becomes `"ws@>=8.0.0 <8.23.4": "8.23.4"`. The audit asks for 8.23.2. ws's own notes name two more advisories of the same kind that 8.23.4 mends (GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525) and that the audit did not know yet, so the entry goes there at once.
  - `"js-yaml": "4.3.2"` becomes `"4.3.3"`, the first release with the fix.
  - `"glob@>=9.0.0 <14.0.6": "14.0.6"` becomes `"glob@>=9.0.0 <15.0.20": "15.0.20"`. The audit asks for 15.0.5, a major version on, because no 14.x has the fix of GHSA-ph72-6qx5-m2gq; 15.0.20 mends two more that glob's makers name (GHSA-w4g8-mp59-hhc3, GHSA-c239-qjhw-c3qg, both low).
  - `"minimatch@>=7.0.0 <11.0.25": "11.0.25"` becomes `"minimatch@>=7.0.0 <11.0.31": "11.0.31"`: glob 15.0.20 asks for it, and it mends GHSA-j45f-28x4-x885 (low).
- `pnpm-lock.yaml`: resolved again with pnpm 9.15.4 (lockfile only). ws, js-yaml, glob, minimatch and path-scurry (glob's own, 3.0.0 to 4.1.8) change, lru-cache 11.3.5 drops out, and nothing else moves.
- `packages/types/src/__tests__/dependency-pins.test.ts`: the test that holds the audited pins expects the four entries.
- `packages/api/src/__tests__/helpers/open-socket.ts`, used by the five test files that open a socket without a port: `@fastify/websocket` 11.2.0 writes the version header of its own test helper as a number, and ws has compared that header as text since 8.23.1, so the helper alone was refused with 400. A header that comes over a connection is text. No product code changes.

## Checked

- `pnpm audit` on this branch's lockfile: no known vulnerabilities, at any level.
- None of the packages has an install script, and none brings a new dependency. The integrity of ws and js-yaml was counted again from the package itself; the registry's signatures of glob 15.0.20 and of everything it brings were verified.
- glob 15 against 14 with the two questions that the web build's Sentry plug-in asks (`./dist/assets/**` and `./dist/assets/**/*.map`), on a tree of 1,870 files shaped like the build's output, odd names included: the same 1,866 files and the same 905 source maps.
- Every changed line of ws's and js-yaml's code was read. ws: the four fixes, stricter reading of what a client offers when it connects (a browser's own offer is the same), and two headers more on two refusals. js-yaml: a limit on how a list used as a key is written out. glob 15 is a rewrite of its walk: its notes were read, not every line.
- The faults of ws were tried on a local computer against both releases: gone with 8.23.4.
- A server built as ours is, on a local port: ws's own client, Node's built-in WebSocket and handshakes written by hand (versions 13 and 8) get in with 8.23.0 and with 8.23.4.
- The API's live-connection tests that need no database: 92 of 92. Without the helper 18 of them are refused with 400.
- The pull request's own CI run is the check of every suite.

## Known, and not changed here

- `@fastify/websocket` 11.3.8 writes the header as text itself. It also changes how the server handles a connection's errors and its own closing, so it is a change of its own.

## Later

The entries can go when `@fastify/websocket`, happy-dom, ESLint, react-email and the Sentry plug-in ask for these releases themselves.
