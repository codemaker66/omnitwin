# Hosted verification of a local GPU job

The hosted job issues a fresh request and independently verifies returned raw
evidence. The five browser cases execute on the isolated local GPU; a hosted
verifier is not a claim that GitHub supplied the graphics hardware. No status,
blob, worker or GitHub configuration is created by this module.

Run both commands from the exact repository checkout, using a new output directory
whose parent already exists:

```text
node .github/gpu/hosted-gate.mjs prepare --output-dir PATH
node .github/gpu/hosted-gate.mjs wait --output-dir PATH
```

Required environment: `GITHUB_REPOSITORY`, `GITHUB_SHA`, `GITHUB_RUN_ID`,
`GITHUB_RUN_ATTEMPT`, and a read-only `GH_TOKEN` or `GITHUB_TOKEN`. The exact
checkout SHA is authoritative, including the merge checkout for pull requests.
The repository must be public, personally owned `codemaker66/omnitwin`.
Repository and owner numeric IDs are read from authenticated GitHub metadata.
Python 3 derives the full committed source map independently on prepare and wait.
`worker-profile.json`, the verifier, source builder and bridge must match their
committed bytes. The profile is an expectation, not observed worker evidence.

Preparation writes `request.json`, `trusted.json`, then `READY.json` last, using
exclusive creation. The request binds repository/operator IDs, source commit/tree,
run/attempt, a random 32-character nonce, a 25-minute expiry, status context and
trusted/profile/verifier digests. The trusted file follows `verify-receipt.mjs`'s
unchanged contract. The original prepared directory stays in the hosted job.
A request is issued only for an attempt shown to be running. GitHub reads the
whole run as queued for as long as any job of it waits for a runner, however
many of its jobs are running, so that reading is not waited on: it is settled by
the GPU job of the assigned attempt, through the jobs API. That job must be the
only one of its name there, of this run, attempt and commit, in progress and
with no conclusion. It is the job preparation runs in, so a queued run costs it
one more read and no wait (T-972). On 21 December 2026 runners were short, every
run in flight read queued past the five minutes then allowed, and GPU jobs that
were running gave up on it. Where the job is not listed as started, preparation
reads both again for up to five minutes, says once in the job's log that it is
waiting, and fails after them; an ended GPU job, another attempt's or another
commit's is refused at once. The window, the limit of the step that waits for
evidence and two minutes for the rest must fit in the GPU job's time limit; a
test holds that sum.

The external trusted controller must independently admit the source, enforce
single execution and expiry, verify the isolated worker's source/runtime and
raw result, then upload a sanitized JSON Git blob containing exactly:

```text
{schemaVersion: 1, requestSha256, receipt, resultsBase64}
```

`requestSha256` covers the exact request bytes; `receipt` uses the existing
verifier schema; `resultsBase64` preserves the exact raw Playwright JSON bytes.
Controller credentials never enter the worker. An owner-authored status on
`request.sourceCommit` uses `request.statusContext`, description
`sha256:<SHA256 of exact bundle bytes>`, and target URL
`https://api.github.com/repos/codemaker66/omnitwin/git/blobs/<blob SHA>`.
Only the trusted controller may publish success after real execution/verification.
Historical local reports must never receive a freshly invented execution envelope.

The hosted waiter checks the still-active run attempt, paginates statuses newest
first, verifies numeric creator ID, nonce/context and freshness, restricts the
blob URL, verifies Git-object and SHA-256 identities, and reruns all existing raw
receipt checks. Failure, wrong identity, missing data, cancellation and expiry
return nonzero. A run that reads queued is settled by its GPU job as in
preparation: while that job reads in progress the attempt is running and the
poll goes on. Where it does not, the waiter holds the poll back: it fetches no
status and no receipt, and accepts nothing, and it says so once in the job's log
for each stretch of such polls. Evidence is accepted only between two readings
of one poll that each show the attempt running, one before the status lookup and
one after the receipt is verified. Any other run status ends the wait at once,
and so does an ended GPU job. An attempt not shown to be running on the last
poll before expiry is refused. A new run attempt requires a new request. Gate/history verification
may be repeated after expiry, but new evidence cannot be accepted after expiry.
Receipt execution and status creation must lie within the original request window.

Successful output includes `accepted-bundle.json`, `accepted-status.json`, exact
`results.json`, `receipt.json`, `verification.json` and the final
`authenticated-result.json`. Upload these alongside the original prepared files
as the hosted artifact immediately; unreferenced Git-blob retention is not assumed.
The final browser reconciler must independently compare source/run/attempt and
require both CPU/GPU jobs plus the complete case inventory. The controller-owned
status authenticates the execution attestation; it is not hardware attestation or
physical-device acceptance. Unit fixtures never count as qualification evidence.
