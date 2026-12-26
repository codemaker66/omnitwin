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

All on GitHub's own machines, 26 December 2026.

- **It happens by chance.** On a port that nobody listens on, 5 of 300,000 askings of 55476 were joined to themselves; of 55477 none of
  300,000; of 55476, kept back, none of 300,000. After one such asking a server may not take the port, neither while the asker is there nor
  once it has gone.
- **It gives exactly the log of the red job.** In a lane where every asker is handed the lane's own port, PostgreSQL never answered. Its
  container ran on. The first stream ended with "ready for start up". On the second stood `could not bind IPv4 address "0.0.0.0": Address
  already in use`. The same lane with the port kept back answered after 1.2 seconds (run 51963627842).
- **The script itself, with real databases** (run 51964344131): four lanes as they are now, each reached its database. With every asker
  handed the lane's port and the port not kept back, the step gave up after 90 seconds and said why, in PostgreSQL's own words.
- Before the cause was known: 2,000 lanes on a machine that already had the image, and 432 on one that unpacked it anew each round, all
  came up. So neither the image nor the disk was to blame.
- Each of eight faults put back once was named by a test: the port not kept back, another port kept back, only one stream read, both
  streams of every answer read, the state left out, the log left out, giving up at once, giving up too late.
- All tests of `.github` pass (788 on Linux, none left out, run 51977086174).
- Not known: how often it would have come. It was seen once in 91 jobs, 364 lanes. By the first figure it is rarer than that: at about a
  dozen askings a lane, once in some 5,000 lanes. So that sighting was luck, or the kernel hands this port out more often on a busy
  machine. Either way nobody is handed it now.
