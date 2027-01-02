# Current Deploy Flow

**Delivery policy, 7 September 2026:** apply the
[build, ship and verify contract](../../.claude/conventions/shipping-changes.md).
The agent owns a requested product change through its appropriate release and
live check. Coordinate existing release owners without turning their ownership
into another user approval or a local-only stopping point. The provider details
below are dated evidence to verify, not fresh permission requirements. Deploy
only affected services; a web-only or docs-only change does not require an
unchanged API to be rebuilt just to match a commit identifier.

Last reviewed: 2026-06-07.

This document records the deploy flow that can be inferred from the repository
and existing operator notes. It is a current-state map, not the target release
system. T-093 owns the gated v1 deploy orchestration.

## Source Evidence

| Area | Evidence |
|---|---|
| Web build config | `packages/web/vercel.json` builds `@omnitwin/types` then `@omnitwin/web`, outputs `dist`, rewrites SPA routes to `index.html`, and redirects `omnitwin-web.vercel.app` to `venviewer.com`. |
| API deploy config | `.railway/railway.ts`, applied to Railway's stored settings, builds the root `Dockerfile`, starts `node --conditions=omnitwin-dist dist/index.js`, runs one replica, and probes `/health/ready`. |
| API container | `Dockerfile` builds `@omnitwin/types` then `@omnitwin/api`, deploys a production-only API bundle, runs as a non-root user, and defines a `/health/live` Docker healthcheck. |
| CI | `.github/workflows/ci.yml` runs audit, lint, typecheck, build, native image, tests, eight E2E shards, the required GPU job and the browser release gate on pushes to `master` and `release/**` and on PRs targeting either. A PR into `master` that changes only the record files, only the web app or only the API skips the jobs its change cannot reach (the `changes` job says which). The GPU job needs a manual operator run per CI request (`.github/gpu/README.md`). |
| Migration workflow | `.github/workflows/deploy.yml` runs only after the `CI` workflow succeeds on `master`, checks out the CI head SHA, and runs `pnpm --filter @omnitwin/api db:migrate` with the production `DATABASE_URL` secret. |
| Manual ops workflows | `.github/workflows/cleanup.yml` is a scheduled database operation that can also be started by hand, not general deploy orchestration. |
| Health probes | The API exposes `/health`, `/health/live`, `/health/db`, `/health/ready`, and `/health/version`. |

The API's Railway settings live in `.railway/railway.ts`, Railway's new format, and reach Railway's stored settings through a reviewed apply. Until T-722 they were in `railway.json`, which was deleted because Railway stops reading such files on 1 December 2026: [the Railway config move](railway-config-move.md).

## Current Flow

1. A commit reaches `master`.
2. GitHub Actions starts `CI` for that commit.
3. The web deployment is expected to be handled by the Vercel project connected
   to this repository, using `packages/web/vercel.json`. For some seconds a new
   page can still be answered for one of its files by the build before, which
   has not got it: that answer is never to be kept, and the page asks again
   ([T-1083](../state/tasks/T-1083-open-after-a-release-switches-over.md)). So a
   new header rule that has files kept for long also needs its rewrite to
   `packages/web/api/missing-file.js` (`vercel-cache-headers.test.ts` asks for it).
4. The API deployment is handled by Railway's GitHub integration, using
   Railway's stored settings (declared in `.railway/railway.ts`) and the root
   `Dockerfile`. Railway builds on the push, runs
   the pre-deploy command that migrates inside the image
   ([Deploy ordering](../engineering/deploy-ordering.md), PR #63), and keeps the
   previous container live until the new one answers `/health/ready` with a
   2xx, which since T-653 also requires the bundled journal to be fully applied
   (see [Readiness waits for migrations](#readiness-waits-for-migrations-t-653)).
5. If GitHub Actions `CI` succeeds, `.github/workflows/deploy.yml` runs Drizzle
   migrations against production Neon with `DATABASE_URL`.
6. Operators verify the live web route and API health endpoints manually.

The repository does not contain a Vercel CLI deploy step, a Railway API deploy
step, or a promotion step. Vercel and Railway deployment timing therefore
depends on external project settings that must be verified in the provider
dashboards before a release.

## Current Gaps

- There is no single release controller for web, API, and database migrations.
- The repo does not prove that Vercel waits for GitHub Actions `CI`.
- Railway builds the API container before the migration workflow runs; the
  pre-deploy command migrates before promotion (PR #63) and `/health/ready`
  refuses while the image's journal is ahead of the database (T-653), so the
  container never serves ahead of its schema. The web deployment waits for
  neither: the new web build can talk to the previous API until Railway
  promotes the new one, two and a half to three minutes after the push, and
  for longer if the pre-deploy command or the probe refuses.
- `deploy.yml` applies migrations after CI, but it does not poll Railway,
  Vercel, or live health checks before declaring the release usable.
- There is no repo-level release ID shared across web, API, database migration,
  and post-deploy smoke checks.
- Railway is configured for `numReplicas: 1`, so API deploys should be treated
  as a single-instance replacement unless the Railway dashboard says otherwise.
- Rollback is manual: redeploy an earlier provider deployment, the API's only
  back to the newest database change
  ([deploy ordering](../engineering/deploy-ordering.md#reversing-a-data-migration-and-rolling-back-past-one)),
  or revert through a pull request that keeps every migration's file and its
  journal entry. No rule below may be broken either way. Database rollback is not
  automatic and must follow expand-contract discipline.
  - Standing rule, in force from 3 December 2026: while a web build from before
    #388 (merge `4af5bc3b134fff3c1528dc189f369bb0ce23fe0c`) could still be
    served, never roll the API back past #507 (T-759's API half, merge
    `b11fc11e1aa5841b2610d8c652196616f9610a4e`). A web build without #388
    opens a guest plan's link through the public read, which under #389
    withholds the guest's notes; with #507 live, venue staff's next save
    through the signed-in batch keeps every note it sends no word of, and is
    refused whole if it would change a note or remove a piece that holds one.
    Without #507 that save would store every piece without its note, erasing
    them all. The rule of 25 November (never roll the web back past #388 while
    #389 is live, unless #389 is rolled back first) is retired: #507 guards
    that path on the API.
  - With that API guard live, a planner page on a build without the flag
    (#505, T-759's web half) cannot lose a note it did not change: every
    other note stays as stored, and a note it clears is answered as saved but
    kept. A save from that page that carries a note change, or the removal of
    a piece that holds a note, is refused whole, so the page's other unsaved
    edits wait until the person takes their words off the note or undoes the
    removal. What a reload then does depends on why the page has no flag:
    - a tab opened before #505's deploy: the reload opens #505's planner,
      which saves the work the tab kept as it stands, the refused change
      included. To keep the piece or the note, undo the change in the tab
      before reloading;
    - a web rolled back past #505: the reload meets the same refusal, and
      undoing then discards the work the page kept.

    No note is exposed either way: staff on the signed-in routes always read
    the notes.
  - Standing rule, from the day a planner that sends piece identities is live
    (T-798, the planner's half of #638): never roll the API back past #638.
    That step stores a new piece under the identity its planner made for it,
    so a save sent again after its answer was lost places the piece once. An
    API from before it drops the identity, and that save is stored a second
    time on the same spot, where nobody sees it and every count is wrong.
    Until such a planner is live no page sends an identity, and the rollback
    is safe.
  - Standing rule, from the day T-935's API is live (Event details saves
    merged field by field): never roll the web back past T-935 while that API
    is served. A planner from before T-935 sends a save of Event details
    without the copy its sheet opened with. That API writes nothing of it,
    answers 428 and tells the person to reload, and on a web rolled back the
    reload opens the same planner: nothing already stored is lost, but nobody
    can save Event details. Roll the API back past T-935 first, then the web.
    The API rolled back on its own breaks no page, but until it is forward
    again two people's saves of Event details overwrite each other silently,
    allergy notes included, as they did before T-935.
  - Standing rule, from the day the switch that opens saving a plan as one
    document is first turned on (T-926, `src/scripts/set-plan-switches.ts` in
    `packages/api`): never roll the API back past the release that brought
    migration `plan_format_two`, by the provider's own rollback or
    otherwise. From that day a plan can be stored whose pieces are written from
    its document. An API from before that release cannot save one, and the
    note-keeping pass and the erasure of one from before T-993 do not reach its
    document. Saving is taken back by the same script,
    `--save closed`: every such plan is then look only, with nothing lost, until
    it is opened again. Until the switch has been turned on once, a revert that
    goes forward is safe; it keeps the migration's file and its journal entry.
  - Standing rule, from 24 December 2026, when the 24-month pass that erases
    people was switched on: before any way back to code from before that day,
    empty the repository variable `PEOPLE_RETENTION_STARTS_ON`, and the API's own
    setting of that name if it has one. The nightly clean-up runs the code on
    `master`, and earlier code counts less as being in touch with somebody (not an
    enquiry that gave only their phone number, for one), so it could erase a
    person who should stay. Set the day again once the newer code is back
    ([the pass](erasure-requests.md#the-24-month-pass)).
  - Standing rule, from the day the switch that opens sending such a plan to its
    venue is first turned on (T-1052, the same script, `--send open`): never roll
    the API back past the release that brought migration `plan_sends`, by the
    provider's own rollback or otherwise. A page that is open then sends a plan
    by its revision and its digest, under a key. An API from before that release
    takes the same request, passes over all three, and sends whatever stands: a
    plan that somebody has changed since goes to the venue without its sender
    having seen it, and a press that comes again after a lost answer is not
    known for the same press. Turning the switch off first does not make it
    safe, because an API from before does not read it. Sending is taken back by
    the script, `--send closed`: the next load of a plan says that it cannot be
    sent, a press on a page still open is told that sending is not open, and
    what the venue has already stays with it. Until the switch has been turned
    on once, a revert that goes forward is safe; it keeps the migration's file
    and its journal entry.
  - Going back past migration `event_participants` (who on the client's side may
    see an event) loses nothing, and changes who is let in while it lasts: an
    API from before it goes by who owns a plan linked to the event. Somebody
    whom the venue let in without such a plan sees nothing of the event, and
    somebody whom it took off, and who has one, sees it again. An erasure made
    by such an API does not reach the table: note whose it was, and have their
    rows taken away once the release serves again. A revert goes forward and
    keeps the migration's file and its journal entry.
- A data migration that changes pieces is a writer like any other. From migration
  `plan_format_two` on it changes the stored documents of the plans it
  touches in the same file, the digest beside each included, and declares itself
  to the row guard first (`SELECT set_config('venviewer.plan_rows_writer',
  'document', true)`). Without that the guard refuses it on the first plan kept as
  one document, and the deploy stops there with the database as it was. The
  lists that `packages/api/src/__tests__/helpers/plan-writers.inventory.ts`
  holds fail for a migration that nobody has classified.
- Manual database workflows exist for specific historical repairs; they are not
  a substitute for a general release process.

## Readiness waits for migrations (T-653)

Observed on 9 October 2026: Railway rebuilt the API on the master push and
had it live within three minutes, while `deploy.yml` applied migration 0087
only after master CI, fourteen minutes later. The new API selected columns
that did not exist yet for about eleven minutes. Two layers now keep a
container from serving ahead of its schema:

1. **The pre-deploy migrate** ([Deploy ordering](../engineering/deploy-ordering.md),
   PR #63): Railway's pre-deploy command, declared in `.railway/railway.ts`,
   runs the tail gate and applies pending migrations inside the built image,
   with the service's own
   `DATABASE_URL`, before Railway promotes the container. This is what does
   the work on an ordinary release.
2. **The readiness probe** (T-653): `GET /health/ready` still runs the
   `SELECT 1` reachability probe (503 `DB_UNREACHABLE` on failure, with the
   kind of failure),
   then compares the journal the image ships
   (`packages/api/drizzle/meta/_journal.json`, read once at start) with
   `drizzle.__drizzle_migrations`. While any journal timestamp is not recorded
   it answers 503 `MIGRATIONS_PENDING` with `pendingTags`,
   `migrations.applied` and `migrations.local`; otherwise 200 with the
   counts. A database without the migrations table counts as entirely
   unmigrated. When the table cannot be read for another reason the answer is
   503 `MIGRATIONS_UNREADABLE`, and the failure is reported. `/health/db` is
   unchanged: reachability only.

On an ordinary release the pre-deploy has already migrated when the first
probe arrives, so the probe passes at once and nothing waits. The probe
matters when the first layer did not run: a removed or skipped pre-deploy
command, a stored setting that drifted from `.railway/railway.ts`, or a ledger
the pre-deploy failed to write. Then Railway retries the probe until a 2xx
and only then makes the new deployment active (its documented behaviour),
so the previous container keeps serving while the Deploy workflow's own
migration lands; `healthcheckTimeout`, first in `railway.json` and now in
`.railway/railway.ts`, was raised from 60 s to
2700 s to cover CI plus Deploy. If the probe never passes within 45 minutes
the deployment is marked failed and the old one stays, so a cancelled or
red master CI never puts a migration-bearing build live. A release without
a new migration passes the probe at once.

How to watch one: the Railway deploy log shows the pre-deploy's
`"status":"migrated"` line (a release that applies the spine's links
migration prints one `"status":"notice"` line of its join of old records
before it, the only migration notice the log carries; what each of its three
lines means is in [the spine's note](../engineering/the-spine.md)), or, when
the probe is doing the waiting, the 503
answers with the pending tags until `gh run watch` reports the Deploy run's
"Migrations applied for commit <sha>"; the next probe then answers 200, the
deployment goes active and `/health/version` reports the new `gitSha`. If
the Deploy workflow was cancelled by a later master push, the later commit's
own Railway deployment supersedes the waiting one; if CI failed, fix master
and push, or re-run the Deploy workflow for a green commit and redeploy from
the Railway dashboard.

What neither layer covers: Vercel still publishes the web build on the push,
so for a migration-bearing release the new web can talk to the previous API
until promotion. Additive, backward-compatible API changes keep that window
harmless; a breaking API change still needs the expand-contract discipline
below.

## Required Operator Check Before Pushing

Run the relevant local release gate for the change. For a broad release, use:

```bash
pnpm audit --audit-level=moderate
pnpm lint
pnpm typecheck
pnpm test
VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck pnpm build
```

For web-visible changes, also run the affected Playwright slices. For the
Trades Hall visual route, include:

```bash
pnpm --filter @omnitwin/web e2e e2e/trades-hall-visual.spec.ts --workers=1
```

Before pushing `master`, confirm:

- `git status --short --branch` shows the intended branch and no unrelated dirty
  files.
- `git log --oneline origin/master..HEAD` contains only the commits intended for
  release.
- T-091 and T-091A are not marked done unless a real captured runtime asset has
  been registered, loaded, and evidenced.
- The public claim guard still passes.
- No real asset is represented by a fixture, demo, manual arbitrary URL, or
  Spark fixture path.

## Manual Post-Deploy Verification

After a push, verify the exact commit that providers deployed:

1. Check the Vercel deployment for the web project and confirm the deployed git
   SHA matches the pushed release commit. The page itself names it, in
   `<meta name="venviewer-release">` (no script does, so that a release does not
   rename every script):

```bash
curl -s https://venviewer.com/ | grep -o 'venviewer-release" content="[^"]*'
```

2. If API source or its deployment inputs changed, verify that Railway deployed
   the intended API revision. Otherwise verify the retained API is healthy and
   compatible; do not rebuild unchanged services solely to align SHA labels.
3. Check relevant CI and any required migration workflow against the intended
   release. Do not invent a migration requirement for a change with no schema delta.
4. Hit API health:

```bash
curl https://api.venviewer.com/health/live
curl https://api.venviewer.com/health/ready
curl https://api.venviewer.com/health/version
```

5. Open the live web routes that changed. An address under `/dev/` exists only in
   a development build: the live site answers it with its "not found" page.

If an affected provider is on an unintended revision, or required migrations failed,
stop treating the release as verified and investigate before making customer
claims or registering new runtime assets.

## Release 1 Migration Policy (Ship Friday, 2026-09-15)

**A record, not a path.** Release 1 shipped in September 2026. Migrations now
run in Railway's pre-deploy command and nobody applies them from a laptop
([deploy ordering](../engineering/deploy-ordering.md)). The state report named
below, `apply-diary-rollout.ts`, left the repository on
23 December 2026; git history at `da3cb9d89` holds it.

Plan 18 §4.0 sets the database path for Release 1. For this release it replaces
reliance on `deploy.yml` applying migrations after CI.

- **Allocation.** The Ship Friday captain allocates migration numbers serially
  and publishes them under "Ship Friday" in `goals/EXECUTION.md`. Only the owner
  of a number touches `packages/api/drizzle/meta/_journal.json`; every other PR
  contains no `drizzle/` change. If a reservation moves, the captain renumbers at
  merge.
- **Integration.** Migrations land in `release/r1` in their merge window and are
  exercised on the disposable PostgreSQL stack only, never on production.
- **Application.** Production receives them once, on the Friday release, applied
  by the captain before master receives `release/r1`:
  1. Create a Neon backup branch from production named `pre-deploy-YYYY-MM-DD`
     and record its id in the day's session log.
  2. Check out the exact `release/r1` sha in a clean worktree.
  3. Set `DATABASE_URL` from the file outside the repository described in
     [diary-deploy-checklist.md §3](diary-deploy-checklist.md), confirm the
     printed host is the production endpoint, then run the read-only state report
     (`pnpm --filter @omnitwin/api exec tsx src/scripts/apply-diary-rollout.ts`)
     and `pnpm --filter @omnitwin/api db:verify-tail`.
  4. Only if migrations are pending, run `pnpm --filter @omnitwin/api db:migrate`,
     re-run the state report, spot-check the new constraints, and remove
     `DATABASE_URL` from the session.
  5. Push that `release/r1` sha to master. Railway builds the API and Vercel the
     web from it; `/health/version` must show the sha before any live check.
- **Friday-only migration.** 0073 (the `asset_definitions` reconcile) is applied
  only in step 4, because the live planner reads those rows until the web deploy.
- **`deploy.yml`.** Its migrate job still runs after green CI on master and finds
  nothing pending after step 4. Decision 9 (a required reviewer on the GitHub
  `production` environment) makes it wait for approval; until that exists, the
  hand path above is the only intended path. `apply-diary-rollout.ts --apply` is
  an emergency tool and is not part of this path.
- **Expand-contract.** Release 1 migrations are additive. Web code that needs a
  new route or column stays feature-gated until `/health/version` shows the
  pushed sha. Rollback is the Neon backup branch.
- **Railway.** `railway up` only if the git build does not fire, and only from a
  checkout that `railway status` shows linked to the existing service; an
  unlinked `railway up` creates a new project.

## Target V1 Owned By T-093

T-093 should replace the current loose flow with a single gated release path:

- Create one release ID for the commit.
- Run CI once for that release ID.
- Apply database migrations under an explicit lock.
- Enforce expand-contract migrations for all live data changes.
- Build or promote web and API artifacts from the same release ID.
- Poll Vercel, Railway, `/health/ready`, and `/health/version`.
- Run a small live smoke suite against the deployed SHA.
- Record the release result and rollback instructions.
- Require at least two API replicas where the platform and cost envelope support
  it.

Until T-093 lands, releases remain operator-verified rather than fully
orchestrated.
