# Disaster recovery

Written 26 October 2026 (T-068). A living page: change it when a provider, a
setting or a measured time changes. Times marked *measured* come from a real
run; the rest are estimates from how the provider works, to be replaced by a
measurement at the next drill.

## What the service stands on

| Part | Provider | What happens when it is down |
|---|---|---|
| Front door, planner, dashboards | Vercel (`venviewer.com`) | Nothing loads. |
| API | Railway, one replica, health `/health/ready` | Pages load but nothing saves, signs in past Clerk, or sends. |
| Database | Neon Postgres, aws-eu-west-2 | The API stays up and refuses: `/health/ready` fails. |
| Sign-in | Clerk | Staff and clients cannot sign in. Guests can still plan a room and send an enquiry. |
| DNS and email routing | Cloudflare (`venviewer.com` zone) | Every name stops resolving, including the API's. |
| Files and room captures | Cloudflare R2 | Uploads fail; captured rooms do not load. The planner's drawn room still works. |
| Code and deploys | GitHub, with Vercel and Railway deploying from `master` | No new release; the running service is unaffected. |

## How we find out

- **Sentry uptime monitors** (set up 25 October): `api.venviewer.com/health/live`
  and `venviewer.com` every 60 seconds, and `/health/ready` every 30 minutes
  (it queries the database, so a one-minute check would keep Neon's compute
  awake). The alert rule emails the Sentry organisation's active members on
  down, repeat and recovery. A fire drill on 25 October fired the rule within a
  minute.
- **Sentry issues** for errors in the web app and the API.
- **The venue team.** They will often notice first, so they have Blake's number.

## Scenarios

### A bad release (the most likely)

- **Signal:** errors rise in Sentry, or `/health/ready` fails after a deploy.
- **Recover:** read the rules under [Current Gaps](deploy-flow-current.md#current-gaps) first, for several releases may
  not be gone back past.
  - **Web:** Vercel, the project's Deployments, the last good one, **Instant Rollback**, only when no rule there
    forbids it.
  - **API:** Railway, the service's Deployments, the last good one, **Redeploy**, which works only back to the newest
    database change; otherwise a revert through a pull request that keeps every migration's file and its journal
    entry ([the runbook](../RUNBOOK.md#rollback)). Railway keeps the old container serving until the new one is
    ready, and `/health/ready` refuses while the database is behind the image's migrations (T-653).
  - **Migrations:** a migration that did damage is a database problem: go to the next section.
- **RTO:** about 5 minutes per service, or as long as a release where only a revert is left (estimate). **RPO:** nothing is
  lost while those rules are kept.

### Data damaged or deleted by mistake

- **Signal:** a person reports it, or a check finds it.
- **Recover:** the database keeps a 7-day point-in-time history and a daily snapshot at 04:00 UTC, kept 14 days.
  The production branch is protected, so it cannot be deleted or reset by accident. Follow
  [the restore drill](backup-restore-drill.md):
  1. Restore to a new branch just before the damage, **never finalized**, and **without the drill's expiry date**:
     step 3 may put this branch in production's place, and Neon deletes a branch for good on its expiry date.
  2. Compare it with production.
  3. Put the damage right, by the first of these that can do it:
     - **Some rows:** copy them back from the new branch. An enquiry deleted before the last clean-up comes back
       without the files sent for it: the clean-up has deleted them, and a restore of the database does not bring
       them back.
     - **Wide damage, no more than 7 days ago:** Blake restores production **in place** on Neon's site: the production
       branch, **Backup & Restore**, **Restore from history**, to just before the damage. Connections drop for a few
       seconds. The branch, its address and its passwords stay, so the API can connect again without a change. Neon
       keeps the state from before as a copy, which is protected too; its name ends in `_old_` and the time.
     - **Older damage, or data that only a snapshot has:** finalize the restore, so the restored branch takes
       production's place. **The hostname stays, but every database password changes**, because production is
       protected: the API cannot reach the database until Blake puts the new `DATABASE_URL` in Railway. The Deploy
       workflow and the nightly jobs can't until he puts it in two GitHub environments too, `Production` and
       `scheduled-jobs`. Have him ready before you finalize. Neon can't restore a branch in place that was
       made from a snapshot, so from then on production has only its daily snapshots.

     Nobody has done either of the last two here. They are from Neon's pages, read in December 2026:
     [in place](https://neon.com/docs/postgres/backup-restore/branch-restore),
     [a protected branch](https://neon.com/docs/guides/protected-branches),
     [a snapshot](https://neon.com/docs/guides/backup-restore).
  4. After either of the last two, **`/health/ready` refuses if a migration has run since the restore point**, because
     the database is now behind the server ([deploy ordering](../engineering/deploy-ordering.md)):
     - **That migration did no harm:** re-run the last green run of the Deploy workflow, which Blake approves. It applies
       the migration again, and the server is ready without a new deployment. Don't count on a redeploy on Railway for
       this: Railway's pages don't say whether one runs the migration step.
     - **That migration did the damage:** every deployment that carries it can run it again, also one that a changed
       variable starts on Railway. So Blake redeploys the release from before it, and nothing else goes onto `master`
       until the migration is corrected there. After a finalized restore, make sure that this older release has the new
       `DATABASE_URL`: Railway's own rollback brings back the variables of that time.
  5. What was saved after the restore point is then only in the branch that is left over. Once the data is back and
     checked, copy over what is still needed. **First stop the nightly clean-up** (the Scheduled Cleanup workflow,
     disabled on GitHub) and run no `POST /admin/cleanup` until the copy is complete, and copy `enquiries` before
     `files`: it deletes day-old files whose enquiry is not there, ten in a run, and nothing brings one back.
     **Production is the branch with production's endpoint.** Neither the name nor the protection shows it: a finalized
     restore swaps the names, and after a restore in place the copy is protected as well.
  6. Then ask Blake, and give every branch that is left over, and any snapshot taken for the rescue, an expiry date
     ([how far away](../engineering/neon.md)). If Neon refuses, look again where production's endpoint is, and **stop if
     it is on that branch**. If it isn't, tell Blake the same day, because he clears it on Neon's site: he takes the
     protection off the copy (each one counts toward the plan's limit), makes production's branch the default, or
     decides about the branches that were made from the left-over one. Then it gets its date, or he deletes it.
- **Before the service reopens, and once that copy is complete:** where the Scheduled Cleanup workflow was disabled,
  **enable it again**, and look that GitHub shows it as active: a disabled workflow makes no noise, and the allergy notes
  and the 24-month erasures would stand still unseen. Then run the retention pass (`POST /admin/cleanup`), which also
  redoes the nightly 24-month erasures. One run erases at most 100 people, 200 enquiries and 200 invitations to an event's
  page, and starts no new one after two and a half minutes, so **repeat it until `data.people.deferred` is 0 for all
  three**, and write each run's counts and
  deferred numbers in the recovery record. The last run must also show **`data.dietaryNotes.allergyFailures`
  empty and `data.dietaryNotes.pieceNotes.failed` at 0** (and `data.people.failed` at 0 while the 24-month pass is
  on). An allergy failure names the copy that kept the guests' note (`layouts`, `sheets` or `actionLog`, the logged
  changes) and on how many layouts; the logged changes go in one statement for every layout, so that failure has no
  layout to count or name. A piece-note failure counts the layouts that kept their piece notes. The message
  says each by its count and SQLSTATE, the audit log names each layout (`retention.allergy_note_failed` with the
  copy, `retention.piece_notes_failed`), and every other layout and copy was cleared: run it again once the cause is
  cleared. A 500 `CLEANUP_INCOMPLETE` from the route means that one pass or more could not run at all (for the notes,
  the due layouts could not be listed). The others ran: its message names those that did not, `failedPasses` lists
  them, and `details` holds what the others did. Run it again once the cause is cleared. Then repeat **every** erasure in the private erasure log since the restore point, whether it was
  done through the erase route or by hand ([erasure requests](erasure-requests.md)). The route's own
  `people.erased` audit rows live in the same database and are lost with it, so the log is the record. The
  privacy page promises that anything deleted since a backup is deleted again before the service reopens.
- **RTO:** 64 seconds to verified data in the 25 October drill (*measured*); about 15 minutes with the comparison
  and the copy-back (estimate). **RPO:** to the second, within 7 days.

### Neon region failure

- **Signal:** `/health/ready` fails; Neon's status page names aws-eu-west-2.
- **Recover:** wait for Neon. Today there is **no copy outside the region**: the history and the snapshots are
  Neon's, in the same region. A weekly `pg_dump` to storage with another provider would close the gap; that is
  an open decision for Blake, because the dump holds personal data and its home needs the same care as the
  database.
- **RTO and RPO:** Neon's. Tell the venue team at once (see below).

### Railway outage

- **Signal:** `/health/live` fails; Railway's status page.
- **Recover:** wait for Railway. The API is one container built from the repository's `Dockerfile`, so it could
  run elsewhere. It would need the production variables, which today live only in Railway; keeping a copy in a
  password manager is an open decision. Pages keep loading; saves and sign-in wait.
- **RTO:** Railway's, or about an hour to stand the container up elsewhere (estimate). **RPO:** nothing is lost,
  because the database is separate.

### Vercel outage

- **Signal:** the `venviewer.com` monitor fails; Vercel's status page.
- **Recover:** wait for Vercel. The web app is a static build (`packages/web`, output `dist`) and could be served
  by another static host behind the same DNS name; that has not been rehearsed.
- **RTO:** Vercel's. **RPO:** nothing is lost.

### Cloudflare outage, DNS or R2

- **Signal:** both monitors fail at once (DNS), or room captures and uploads fail (R2).
- **Recover:** wait for Cloudflare. The domain's DNS lives there, so moving it would take the registrar's change
  time as well. R2 holds uploads and the room captures; the planner's drawn rooms do not need them.
- **RTO:** Cloudflare's. **RPO:** nothing is lost unless R2 loses objects. Neither the upload bucket nor the
  published captures has a second copy that this page can vouch for (an open item).

### Clerk outage

- **Signal:** sign-in fails while the API is healthy. Requests are refused with 503 `SIGN_IN_UNAVAILABLE`, and the log
  says `sign_in_ready.failing` once, and `sign_in_ready.well` when Clerk answers again. People at work are let in for up
  to five minutes on what is held.
- **Recover:** wait for Clerk. Guests can still plan and send enquiries; staff can read nothing that needs sign-in.
- **RTO:** Clerk's. **RPO:** nothing is lost, because accounts are linked to our own user rows.

### GitHub account compromise

- **Signal:** unexpected pushes, settings changes, or GitHub's security email.
- **Recover, in this order:**
  1. Change the password, and check two-factor, its recovery codes and the account's e-mail addresses. Revoke every
     personal access token, SSH key, deploy key, OAuth app and GitHub App sign-in, also those you know, because a stolen
     one looks familiar. Then sign in again where you need to. GitHub's own list:
     [preventing unauthorized access](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/preventing-unauthorized-access).
  2. Disable every nightly workflow that holds a password: today **Scheduled Cleanup** and **Event rules** (Actions, the
     workflow, **Disable workflow**). They run `master`'s code with the live database's address, and ask nobody.
  3. Check the security log, the collaborators and the webhooks. If a bad change reached `master`, roll back as for a bad
     release, and then take the change off `master` too, before any password is changed: a rollback leaves it there, and
     a deployment that carries it would read the new ones.
  4. Change what GitHub holds, because a workflow can read it: the database's password at Neon and the private uploads
     bucket's key at Cloudflare. Put both in Railway at once, because the API cannot work without them. If a bad change
     reached `master`, change every other password among the API's variables on Railway as well, because it may have run
     with all of them.
  5. Check the `master` ruleset, the Production environment's reviewer, and which branches the two environments admit
     (`scheduled-jobs`: `master` alone). Only then put the new `DATABASE_URL` in the GitHub environments `Production` and
     `scheduled-jobs`, and the new `PRIVATE_UPLOADS_R2_*` in `scheduled-jobs`.
  6. Check the access of the Vercel and Railway GitHub apps, and enable the nightly workflows again.
- **Limits on an attacker:** the ruleset requires a pull request and passing checks, and blocks force pushes and
  deletion. The Production environment needs Blake's approval before the migration job runs.
- **RTO:** an hour (estimate). **RPO:** nothing if the database was left alone. GitHub holds its address, so compare the
  data as well, and put damage right as [above](#data-damaged-or-deleted-by-mistake).

## Telling people

There is no status page. During any outage longer than a few minutes, Blake
tells the Trades Hall events team by phone or email: what is down, what still
works (guests can usually still plan and enquire), and when he will next update
them. After it, a short record of its own in `docs/state/tasks/`: what happened,
how it was found, how long it lasted, what was lost (if anything) and what
changes.

## Open items

- No copy of the database outside Neon's region.
- The production variables exist only in Railway.
- Neither the upload bucket nor the published captures has a verified second copy.
- A web or API move to another host has not been rehearsed.
