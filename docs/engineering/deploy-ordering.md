# Deploy ordering: the API never runs ahead of its schema

**Since 10 October 2026.** Two things happen when master moves:

1. Railway's GitHub integration rebuilds the API image (watch patterns in
   `.railway/watch-patterns.json`, applied to Railway's stored settings) and
   promotes the new container once `/health/ready` is green, about two and a
   half minutes after the push.
2. The Deploy workflow (`.github/workflows/deploy.yml`) waits for master's CI to
   pass (about fourteen minutes), runs the read-only migration tail gate, then
   `drizzle-kit migrate` against the production database.

Until this change the API therefore served new code against the old schema in
the gap. On 9 October 2026 the requests routes selected migration 0087's columns
for eleven minutes before the columns existed (02:37 to 02:48 UTC; no staff screen
was on).

## What runs now

Railway's stored settings carry a pre-deploy command, declared in
`.railway/railway.ts`:

```
node --conditions=omnitwin-dist dist/scripts/migrate-before-deploy.js
```

Railway runs it inside the built image, with the service's own `DATABASE_URL`,
before traffic switches. The script (`packages/api/src/scripts/migrate-before-deploy.ts`):

- runs the same compiled tail gate the workflow runs
  (`verify-migration-tail-readiness.js --deploy-gate`) as a child process with the
  same Node flags, so a deployment is refused on exactly what CI refuses;
- applies what is pending through drizzle-orm's migrator with the driver the API
  itself uses for the URL (Neon serverless in production, `pg` for a local URL),
  reading `packages/api/drizzle`, which `pnpm deploy --prod` copies into the image;
- writes the same `drizzle.__drizzle_migrations` ledger drizzle-kit writes (tag
  hash and `when`), so the workflow's second pass finds nothing pending and the
  gate's comparison of applied `created_at` values still holds;
- refuses the deployment if the ledger does not reach the journal's count.

A failed gate or migration fails the deployment and Railway keeps the previous
container serving. `preDeployTimeoutSeconds` (900) turns a hung pre-deploy into a
failed deployment rather than a blocked pipeline; drizzle-orm applies the pending
files inside one transaction, so a kill at the cap leaves the ledger consistent.
The workflow remains the audited second pass and keeps the explicit 0044
approval gate.

The pre-deploy command and its timeout live in `.railway/railway.ts`, Railway's new format, and reach Railway's stored settings through a reviewed apply. Until T-722 they were in `railway.json`, which was deleted because Railway stops reading such files on 1 December 2026: [the Railway config move](../operations/railway-config-move.md).

## Reversing a data migration, and rolling back past one

The migrator only goes forward. A migration that rewrites rows can carry a
guarded reverse at `packages/api/drizzle/reverse/<tag>.sql`, which an operator
runs in one transaction, a dry run first, with
`dist/scripts/reverse-data-migration.js` (`--host` names the database, `--apply`
commits). **Against production, `--apply` runs only with Blake's explicit yes;
the dry run needs none**, though it is a write that is rolled back and briefly
locks the rows it would change. The reverse leaves the forward migration's
ledger row in place.

Once a migration is in production's ledger, never roll the API back to an image
whose journal lacks it: the tail gate, which this pre-deploy script runs first,
refuses a ledger longer than the journal, so every such deploy is refused.

Master must never carry a migration's journal entry while production's ledger
lacks its row. CI runs on every push to master with no path filter, the Deploy
workflow runs `drizzle-kit migrate` after every green master CI (Railway's watch
patterns skip only the API build), and drizzle runs every journal entry later
than the ledger's newest `created_at`: any deploy of a master that carries the
migration runs it again, including the Deploy workflow on a docs-only push. So a
rollback past a data migration goes, in order: reverse the data while the
current image serves (`--apply` on Blake's explicit yes); merge a revert that
drops only that migration's file and journal entry, which both gates refuse
while the ledger still holds it, so the current image keeps serving; remove its
ledger row, a production write on Blake's explicit yes, after which the serving
image answers `/health/ready` 503 until the next step; redeploy the revert. A
revert that keeps the migration and the removal of its row exclude each other.
With later migrations applied, drop only that migration's file and entry, and
never redeploy an image older than the newest applied migration. An older image
is redeployed only with the Deploy workflow and Railway's auto-deploy disabled
until master no longer carries the migration. T-773's procedure, with what
fails in each window, is in [Room floors](room-floors.md).

## Evidence

`packages/api/src/__tests__/migrate-before-deploy-postgres.test.ts` on the
disposable cluster: a database that has never been migrated reaches the whole
journal in one run, the living timetable's tables exist afterwards, the ledger
holds one row per journal entry, and a second run applies nothing and reports the
same counts.

The compiled script, run from `dist/scripts` against the disposable database,
spawns the gate with the same Node flags and exits 1 with the redacted reason when
the gate refuses. The gate itself speaks only Neon's serverless transport, so a
plain local PostgreSQL cannot pass its preflight; the success path is proven by
the first Railway deployment log after the change, which carries the
`"status":"migrated"` line before promotion.

## Checking a deploy

- `gh api repos/codemaker66/omnitwin/deployments?sha=<sha>` lists Railway's and
  Vercel's records; `.../deployments/<id>/statuses` gives their outcome.
- The Railway deployment log shows the pre-deploy command's JSON line
  (`{"status":"migrated","appliedBefore":…,"appliedAfter":…,"local":…}`) or its
  redacted failure reason.
- `https://api.venviewer.com/health/version` reports the running commit.
