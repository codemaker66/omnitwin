# One explicit local GPU result

The trusted operator runs this command outside the worker, from the reviewed
repository containing the committed controller. Every value is explicit:

```text
node .github/gpu/publish-result.mjs --request-dir PATH --worker-output PATH --repo PATH --run-id ID --attempt NUMBER --source EXACT_SHA
```

`gh` supplies its existing authenticated operator identity. The command rejects
an operator who is not the personal repository owner. The worker receives no
GitHub credentials. No daemon, runner registration, repository setting, release,
comment or production record is created.

The publisher obtains the live CI attempt, exact commit and original
`gpu-request-ID-attempt` artifact from GitHub. It verifies the archive's recorded
digest, reads only its three fixed regular files without extraction, and compares
every request/trusted/READY byte with the selected local request. The source map
comes independently from Git objects. Controller, profile, verifier and actual
runner-helper hashes must match that admitted commit.

The bounded worker output must contain matching source-before/source-after checks,
runtime-before/runtime-after probes, an execution record and the raw Playwright
report. The execution record binds the request, source, four runner helpers,
sandbox binary and measured monotonic duration. `exclusiveBenchmarkLease` means
the controller held its nonblocking benchmark lock; it does not assert that the
founder's desktop GPU had no other consumer. Runtime values come from the actual
namespace probes. All five unchanged cases and raw timing assertions must pass
the current verifier before any publication begins.

After verification and a fresh live-attempt/expiry check, the publisher writes an
exclusive, synced intent file under the repository's Git common directory at
`venviewer-gpu-publications/ID-attempt-nonce.json`. This ledger prevents accidental
replay even if output directories are copied. It then creates one evidence Git
blob and one source-bound owner commit status, or a second identical one after
an uncertain POST. The status authenticates the
controller's execution evidence; it is not a claim of GitHub-hosted GPU hardware.

`publisher-evidence/` beneath the worker output retains the original archive,
bundle, verification, sanitized authentication record, durable intent and exact
publication responses. It never includes CLI stderr or ambient credentials.
The hosted waiter downloads and independently verifies the raw bundle before
its own check can succeed and retains it as a normal Actions artifact.

An existing intent or output evidence directory makes a repeated invocation fail,
and the intent is never deleted to retry. The publisher settles an uncertain POST
(a timeout, or no definite response) itself, in the same invocation, without
writing a new intent or changing the existing one:

- The blob POST may take 120 s and the status POST 60 s; reads keep 30 s. GitHub
  ends a REST request after 10 s of processing, so the remainder is the gh
  process, the connection and the upload.
- A Git blob is named by its content, so an uncertain blob POST is sent again with
  identical bytes, up to four sends in all.
- After an uncertain status POST the publisher waits (15 s at first, longer than
  GitHub's processing limit), then reads the commit's statuses and takes the
  newest whose context matches this request's, as the hosted waiter does. If it
  is this publication's status (the exact context with its nonce, this bundle's
  digest and this blob, in state success), success is recorded without another
  POST, once validation confirms the operator created it within the request's
  lifetime; another creator fails publication. If none holds
  the context, the identical status body is sent again, up to four sends in all.
  If another status holds the context, publication stops for inspection. Without
  a successful read nothing is sent again. A re-send that meets a status GitHub
  took but did not yet list adds a second, identical status, which the waiter
  reads as the same evidence.
- A read after the intent that fails or times out is read again: up to three reads
  in all, with pauses of 15 s and 30 s. Before each status send the run is read
  again and must still be the active attempt, so nothing is sent once it stops.
- No POST starts once the request has expired.

Each uncertain send and each read back is kept beside the responses as
`blob-post-N-uncertain.json`, `status-post-N-uncertain.json` and
`status-read-N.json`, with only the publisher's own error wording. If the
publisher still fails, inspect those records and GitHub's state before anything
else. A blob uploaded after which the job expires does not produce a success
status. Provider failures remain failures.

Unit tests inject all GitHub operations and use expressly synthetic identity
envelopes. The archive tests operate only in memory. Neither unit success nor a
retained historical renderer report authorizes publication for a new nonce.
