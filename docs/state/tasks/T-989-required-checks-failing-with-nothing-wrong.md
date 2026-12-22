# T-989: three required checks stop failing with nothing wrong in the change

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: two hours. Dependencies: none. No product code changes: one script's time limit, one option on two CI
  database services, and one test.
- Source: the reviewer's reading of raw CI logs on 21 December 2026. Each of the three failed a run whose change could not
  have caused it.

## What changes

1. **The platform database check may take eight minutes, not five.** `packages/api/src/scripts/run-platform-postgres-tests.ts`
   stops its own Vitest run after a fixed time. The CI step round it allows ten minutes, so the script still stops first and
   says why. Its two sister scripts take under half a minute and keep their limits.
2. **Both test database services start with `--init`.** `.github/workflows/ci.yml`, services `platform-postgres` and
   `route-postgres`. PostgreSQL is then no longer the container's first process.
3. **The foundry case looks at property names.** `tools/reconstruction-foundry/src/__tests__/local-offline-normalization-preview.test.ts`,
   "sends only strict evidence and a dedicated transferable byte buffer to the helper", forbade four words anywhere in the
   serialized message. It now forbids them in the message's property names, at every depth.

## What it rests on

**The time limit.** The reviewer measured the step in the 28 hosted runs before this change: 201 to 299 seconds against a limit
of 300, two of them within six seconds of it. A change that adds one test file took 273. Hosted run 50856390364 of that change
was stopped by the limit with 74 of 78 files reported and none failing.

**The restart.** Run 50919173421, job 157184410544 ("Test (API 4/4)"), on a change to one document. Read from that job's log:

- At 22:59:00.174 UTC the server wrote "server process (PID 242) exited with exit code 2" and "terminating any other active
  server processes"; at 22:59:01.092 process 243 wrote "could not send data to client: Broken pipe"; then the server recovered.
- At 23:04:06.152 the same with processes 1552 and 1553, five seconds into a timed checkpoint. Connections made in the next
  two seconds were refused with "the database system is in recovery mode", and two test files failed on it.
- Both times the two process numbers are adjacent. The process that ended with code 2 was a client, and the very next process
  was the server's worker for that client, which then had nobody to write to. The service's health probe is `pg_isready`, run
  every 2 seconds and stopped by Docker after 3; `pg_isready` ends with code 2 when it gets no answer.
- PostgreSQL's main process treats the ending of any process it is handed as one of its own workers', and a code other than 0
  or 1 as a crash. As the container's first process it is handed every process in the container whose parent has gone. With
  `--init` a small first process takes those instead.
- The reviewer found this in 1 of the 60 newest failed CI runs. It can also happen unseen in runs that pass.

**The chance failure.** Master's run 50918639717, job 157181875241 ("Test (packages)"), on a change to documents only: the
case expected 'verified' and received 'failed'. The message it inspects carries a fresh ed25519 signature in base64. The
reviewer counted 143 of 400,000 such signatures that hold the letters "url", about one in 2,800. That run did not log its
signature, so this is the most likely cause, not a proven one.

## Open

- The four words are matched as written, as before. A property named `sourceUrl` would pass, as it did before.
- Not measured here: starting these throwaway databases with `fsync` off, which may shorten every database check.
