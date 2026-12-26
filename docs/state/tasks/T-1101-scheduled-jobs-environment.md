# T-1101: the scheduled jobs take their secrets from an environment that only master can use

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: half a day. Dependencies: none. No product code, no migration.
- Source: Blake's go-ahead of 26 December 2026.

## What changed

- **A new GitHub environment, `scheduled-jobs`** (Settings → Environments). It admits the branch `master` and nothing else, and it
  asks for nobody's approval, so nothing holds a nightly run.
- **Four workflows name it:** `cleanup.yml` and `event-rules.yml`, which run every night, and `diary-hold-reminders.yml` and
  `competitor-page-check.yml`, whose schedules are still off. `deploy.yml` keeps the environment it had, `Production`.
- **`deployment: false`**, because none of the four deploys anything. GitHub then keeps no deployment record of a run, and the
  Production receipt, which lists a commit's records, stays about deployments.
- **`cleanup.yml` runs on master's code only**, also when it is started by hand, as `event-rules.yml` already did.
- **No job that holds a secret restores a shared package cache.** `cleanup.yml`, `event-rules.yml` and `deploy.yml` take their
  packages from the registry, by the lockfile. The set-up action keeps a cache by itself unless it is told not to, so each of the
  three says so in one line.
- **The documents say where each secret stands.** [Disaster recovery](../../operations/disaster-recovery.md) named one place on
  GitHub for a new `DATABASE_URL`. There are two: the Deploy workflow has had its own in `Production` since September, so after a
  restore that changes the passwords it would have gone on with the old one. Its part on a break-in at GitHub now gives one order
  to follow, and says which passwords to change: those that GitHub holds, and the API's others too when a bad change reached
  `master`.

## Held by

`.github/scripts/pinned-actions.test.mjs`: every job that reads a secret names one of the two environments, and no workflow reads a
secret outside its jobs. One that reads a secret restores no shared cache and runs only the three actions that are known (checkout,
the set-up of Node.js and of pnpm), each fixed to a commit. One of our own is not allowed there, because the test does not look
inside it. The run's own `GITHUB_TOKEN` does not count. The rule of an environment itself is set on GitHub, where no test here can
see it. To read it:

```bash
gh api repos/codemaker66/omnitwin/environments/scheduled-jobs/deployment-branch-policies --jq '.branch_policies[] | [.type, .name] | @tsv'
```

## Checked

- The new test fails on the four workflows as they were, and passes on them now.
- On GitHub, with made-up values that are gone again: a job on another branch that named the environment was refused before it was
  given a machine, with and without a deployment record. A job that its environment admitted got that environment's own secrets,
  none of another's, and the repository's variables as before.
- Without the cache the packages took 20 to 29 seconds on GitHub's machines; with it, 23 to 26.

## Not shown yet

- A real night: both nightly jobs green from the new environment. Noted on the pull request once seen.
