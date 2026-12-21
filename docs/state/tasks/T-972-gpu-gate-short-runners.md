# T-972: the GPU gate no longer gives up because other jobs wait for runners

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: 1 day. Dependencies: T-873 (done), whose rule this narrows.
- Source: on 21 December 2026 five GPU jobs failed in their Prepare step with "CI run did not become in_progress within the preparation window": the default branch's run 50734643807 (attempt 1), 50804234392 (attempts 1 and 2), 50808747822 and 50809652355. None had asked for a measurement yet.
- Terms: readiness is judged by this GPU job's own state through the jobs API, or by a window bounded by the job's time limit, never by a run that reads queued while other jobs wait for runners. A missed gate on a push to the default branch queues its own full rerun. Planted cases for both, one of them a run that reads queued well past five minutes with this job in progress, and a real case if one can be had.

## Cause

- GitHub reads a whole run as `queued` for as long as any job of it waits for a runner, however many of its jobs are running. T-873 waited on that reading: at most 185 seconds in the 87 attempts it measured, so five minutes were enough. With runners short they are not. Each of the five jobs above said that the run read `queued` and gave up five minutes later, to within four seconds, and each was itself running all that time.
- Seen as it happened: at 13:51:55 UTC all four CI runs in flight read `queued`, and three of them had two or three jobs running. Run 50809652355 was one of those: 24 jobs had completed, three were in progress and one was queued. Its GPU job had been in progress since 13:47:25 and gave up at 13:52:50.
- The same reading held up three more steps. The hosted waiter fetches and accepts nothing on it, the publisher sends nothing on it, and the operator looks for requests only among runs that read `in_progress`. A longer window in Prepare alone would have moved the failure to one of them.

## What has changed

- `gpuJobIsRunning` in `.github/gpu/hosted-gate.mjs` settles a queued run by the GPU job of the assigned attempt. It counts as running only when exactly one job of that attempt bears the name, it is of this run, this attempt and the run's own commit, and it reads in progress with no conclusion. A job not listed yet or not started yet leaves the attempt unproven and the caller waiting. An ended job, another attempt's or commit's, or a second job of the name is refused.
- Preparation and the waiter ask it on a queued reading and nowhere else, so a run that reads in progress is handled as before. The publisher, which works outside the run, asks it after every reading: before anything is prepared, before the intent is written and before each status is sent. It now also refuses when the GPU job has ended in a run that goes on without it, where it used to send a result that nothing waited for. In preparation the job asked about is the job asking, so a queued run costs one more read and no wait. The five-minute window stays, for the case where GitHub does not list the job as started.
- What this gives up: evidence is no longer accepted, and a status no longer sent, only between two readings of the run in progress. Each such reading may now be a queued run whose GPU job is in progress. The release review allowed it on two conditions: the publisher asks for the job when it publishes, after the measurement, and refuses if it has ended; and the evidence stays bound to the run, the attempt, the commit and the request's nonce, which this does not touch.
- The operator's half is outside the repository: it must also list the runs that read `queued`, and rerun a missed gate on the default branch by itself.

## Checked

- **Old against new, in one real run.** Run 50817340526, on a throwaway branch, held a job on a runner label nobody has, so GitHub read the whole run as `queued` from its start at 14:02 to its end at 14:11 while its GPU job ran. In it the gate as it was on the default branch gave up after 300.2 seconds. The gate as changed went on after 0.6 seconds, and prepared its request in 4.1 with the source check included. For the evidence wait, each version was given four polls: the old one read the run four times and nothing else, and the new one looked the status up on every poll.
- **The natural case.** A read-only recorder of the CI runs in flight found run 50813467022, a pull request's, reading `queued` from 14:03:55 to 14:04:31 with its GPU job in progress. GitHub's own answers for it, and for run 50809652355 just after its GPU job gave up, are replayed in the gate's tests.
- **Tests.** The gate folder's tests cover a run that reads `queued` at every reading in preparation, in the evidence wait (also with evidence arriving ten minutes in) and in the publisher, and refuse every other state of the job. The older cases keep their meaning: in them the GPU job has not started, so a `queued` reading still holds.
- **Planted faults.** 23 in the change as first written, each noticed by a failing test. The publisher was then made to ask for the job after every reading, not only a queued one, with a case of its own at each of its three points.
- **Not proven by these:** a request issued, measured, published and accepted inside a run that reads `queued`. The first live run in which that happens is to be noted here.

## Open

- The operator's change, with the coordinating session that owns its script.
