# T-921: CI's postgres services listen on loopback only, so a runner's own connection cannot take their port

- Status: in review. Pull request opened on 17 December 2026.
- Impact: 3. Effort: under an hour. Dependencies: none.
- Source: on 17 December 2026 the default branch's run on 3586abaa8 (50056617248) went red because one API shard's postgres service never started: "failed to bind host port 0.0.0.0:55476/tcp: address already in use", seconds after its image pull. No test ran in that shard, and every other job was green. One full rerun of the run was the remedy.

## Cause

The service ports 55476 and 55477 have been fixed since September 2026, and both lie inside Linux's default range for ports the kernel picks on its own (32768-60999). Measured on a Linux kernel with that range:

- A connected client socket on the machine's network address at port 55476 makes a listen on 0.0.0.0:55476 fail with EADDRINUSE, with or without SO_REUSEADDR. That is the CI error.
- A listen on 127.0.0.1:55476 binds beside it. The same holds for a port the kernel itself picked for a connect().
- connect() picked an even port in 400 of 400 tries: Linux gives connect() the even ports of the range and bind(0) the odd ones. So 55476, which is even, can be taken by any outbound connection, such as the image pull's, while 55477, which is odd, practically cannot. That is why only the API service failed. Both are bound to loopback anyway.

## What the pull request changes

- `.github/workflows/ci.yml`, the database gates' service: `55477:5432` becomes `127.0.0.1:55477:5432`.
- `.github/workflows/ci.yml`, the API suites' service: `55476:5432` becomes `127.0.0.1:55476:5432`.
- One comment line beside each says why.
- No test, guard or script changes. The suites' guards name 55476 and 55477 as part of naming their disposable target, so the port numbers stay. Every suite connects to 127.0.0.1 (the guards refuse `localhost`), and nothing in the workflow reaches the services off loopback: the only `docker run` is the API image's boundary check, with `--network none`.

## Why not the other designs

- A port Docker picks would mean loosening every guard that requires 55476 or 55477.
- A new fixed port below 32768 would rewrite every guard and break each open pull request that adds a suite.

## Checked

- The edited workflow parses, and both services publish on 127.0.0.1 only.
- The pull request's own run is the proof. It must be green on the full path. The service-start lines must show `-p 127.0.0.1:55476:5432` in all four API shards and `-p 127.0.0.1:55477:5432` in the database gates. The required-suites receipts must show the suites ran rather than skipped.
