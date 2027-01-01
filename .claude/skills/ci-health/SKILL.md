---
name: ci-health
description: How to see how long CI makes a change wait, which job is to blame and which checks failed with nothing wrong, and how to put it right. Use for the weekly look at CI, when somebody says CI is slow or flaky, and before and after a change to .github/workflows.
---

# How CI is doing, and what to do about it

The aim: nine changes in ten have their answer in under five minutes, and a red check always means something.

## 1. Measure

```bash
node .github/scripts/ci-health.mjs --json week.json     # the last 7 days, in about a minute; --days 21 for longer
```

It reads GitHub's own record of the runs and changes nothing. Keep each week's file, outside the repository, and compare
with the one before: how long a change waits (half the time, and nine times in ten), how long each job runs, how long it
waits for a machine, how often it was the last to finish, and which jobs failed and then passed on the same commit.

## 2. Mend one thing, the one that costs most

| What the report shows | What to do |
| --- | --- |
| Jobs wait long for a machine | The machines are the limit, not the jobs. Spend fewer machine minutes: a job that uses one core of four, set-up that every shard repeats, a run nobody waits for. More shards make this worse. |
| One job ends last in most runs | Shorten that one alone. Look first at what it does before its first test. |
| The shards of one suite are uneven | Renew their measured times from a green run, below. |
| A job's nine-in-ten is far above its half | Something outside the repository is slow now and then: a download, an image, a mirror. Read the step times of the slowest run, and do without it. |
| A job failed, then passed on the same commit | Read the first failure in its log and find the cause, as [below](#3-a-check-that-failed-with-nothing-wrong). |

Renewing the times by which the work is shared out, from one green run on master:

```bash
# The API's files, by measured time
gh run download <run> --pattern 'api-vitest-report-*' --dir <folder> && node .github/scripts/api-shard-times.mjs <folder>
# The browser cases, better from two or three runs. Its own header gives the command, which writes the file to commit.
less .github/scripts/e2e-shard-weights.mjs
# Lint: the three times are in the job's log; the shares are at the top of the script.
less .github/scripts/lint-in-parts.mjs
```

What must not change: every test still runs, exactly once; no check is made weaker, optional or allowed to fail; no time
limit is raised to let a slow test pass. `.github/scripts/record-only-scope.test.mjs` holds the shape of the workflow and says
why for each part. The number of machines that may run at once is private to the account: never write it down here.

## 3. A check that failed with nothing wrong

A retry hides a fault that will come back. Take the failed attempt's log, not the one that passed, and find what it waited
for or raced. The usual causes here, most common first:

- a page test that looks before the page has caught up, or presses straight after the page first shows ([React's own
  turns](../../../docs/engineering/README.md#page-tests-on-a-slow-machine) no longer cause it);
- a fixed wait, or a limit in milliseconds, on a machine that was busy;
- something left running by the test before: an e-mail, a timer, a connection;
- a database or a browser that could not start;
- a download of the code that crawled: the log holds `Operation too slow` and `Waiting … seconds before trying again`, and the job goes on by
  itself (T-1106). Three in a row in one job fail it: that is GitHub's network, not the change.

Show the cause before mending it: make the slow thing slow on purpose and see the test fail every time. After the mend,
run it many times on a machine that is kept busy. If it only fails less often, the cause is still there.

## 4. Prove a change to CI

A branch whose name starts with `claude/` and that carries a small workflow of its own can time an arrangement on GitHub's
machines without touching the real one. Compare the list of tests that ran, not only the time. Then let the pull request's
own checks be the last proof, and put both numbers, before and after, into the task's record.
