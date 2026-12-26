# T-1104: a test database that ran, and nobody could reach it

- Status: in review, in the pull request that adds this file. Checks only: no product code, no migration.
- Impact: 3. Effort: hours. Dependencies: none.
- Source: the owner's request of 24 December 2026 to find every flaky fault in CI's own data and mend its cause. On 26 December the job
  "Test (API 1/3)" of run 51949904153 went red: one of its four test databases had not answered after a minute and a half. No test had
  failed. The log said that PostgreSQL was "ready for start up", and nothing after it.

## What was wrong

**Our own question took the database's port away.** Since T-1056 several test databases run side by side on one machine, each in a network
of its own (`.github/scripts/lanes.mjs`). From the first moment the script asks each of them, every quarter of a second, whether it is
ready. Until PostgreSQL listens, the kernel refuses. But the port, 55476, is one of those that the kernel itself hands to whoever connects.
Now and then an asker was handed 55476 to ask from: the question went from the port to itself, and Linux joins the two. The port then
stayed taken for a minute after the asker had left. PostgreSQL came, was told "Address already in use", and started without it. It ran, it
said it was ready, and nobody could reach it at the address the tests use.

It is the cousin of T-921, where a runner's own connection had taken the same port on the machine's network. The other port, 55477, is odd,
and Linux hands even ones to whoever connects, so the database gates were as good as safe.

**And the log hid it.** A container's log has two streams. The script read the first, which holds how the image sets itself up. What
PostgreSQL says for itself is on the second.

## What changed

- The port is kept back for PostgreSQL in each lane's network (`net.ipv4.ip_local_reserved_ports`): nobody who connects is handed it.
- When a database does not answer, the step says how its container stands and what it said on both streams.

## Held by

`.github/scripts/lanes.test.mjs`: every lane is started with its port kept back; one that never answers is asked for a minute and a half, and
then the step says how it stands and what it said; and of a log both streams are read.

## Checked

@CHECKED@
