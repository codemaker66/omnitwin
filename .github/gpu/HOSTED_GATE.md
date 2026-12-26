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
Neither file may be over 2 MiB, the most that the worker and the publisher take:
preparation measures both and issues no request that could be run and then not
be published. The trusted file names every committed file, and was about 1.2 MB
in December 2026.
A request is issued only for an attempt shown to be running. GitHub reads the
whole run as queued for as long as any job of it waits for a runner, however
many of its jobs are running, so that reading is not waited on: it is settled by
the GPU job of the assigned attempt, through the jobs API. That job must be the
only one of its name there, of this run, attempt and commit, in progress and
with no conclusion. It is the job preparation runs in, so a queued run costs it
one more read and no wait (T-972). On 21 December 2026, with runners short, five
GPU jobs that were running gave up on that reading after the five minutes then
allowed. Where the job is not listed as started, preparation reads both again for
up to five minutes, says once in the job's log that it is waiting, and fails
after them; an ended GPU job, another attempt's or another commit's is refused at
once. A read that GitHub does not answer (403, 429, a 5xx, a redirect, a timeout or
a broken connection) is made again within the same five minutes. The window, the limit of the step that waits for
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
return nonzero. Every 20 seconds it reads the run and looks for the operator's
status: two reads, whether the run reads queued or in progress. That number
matters, because GitHub allows a repository's job tokens 1,000 reads an hour
between them and several gates can be waiting at once. Once there is evidence, a
run that reads queued is settled by its GPU job as in preparation. Where that job
does not read in progress, no receipt is fetched and nothing is accepted.
Evidence is accepted only between two readings of one poll that each show the
attempt running, one before the receipt is fetched and one after it is verified.
A read that GitHub does not answer, as above, holds its poll back: nothing is
accepted on it, and the whole poll is made again. The job's log says once for
each stretch of such polls why nothing is accepted. Any other run status ends the
wait at once, and so do a GPU job that has ended, a failure the operator reports
and an answer the waiter cannot use. An attempt not shown to be running on the
last poll before expiry is refused. A new run attempt requires a new request. Gate/history verification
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
