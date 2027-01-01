# Deploy ordering: the API never runs ahead of its schema

**Since 10 October 2026.** Two things happen when master moves:

1. Railway's GitHub integration rebuilds the API image (watch patterns in
   `.railway/watch-patterns.json`, applied to Railway's stored settings) and
   promotes the new container once `/health/ready` is green, about two and a
   half minutes after the push.
2. The Deploy workflow (`.github/workflows/deploy.yml`) waits for master's CI to
   pass (about fourteen minutes), then for the Production environment's required
   reviewer, and only then runs the read-only migration tail gate and
   `drizzle-kit migrate` against the production database, for the commit that CI
   run tested if master contains it.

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

## The release before goes on serving

Between the migration and the switch, and for as long as a failed switch lasts,
the release before runs on the new schema. A migration that only adds leaves it
alone. One that drops, renames or narrows something that release still names
breaks it: 0101 dropped the key by which the API then running saved a tick on a
setup sheet. So take a thing away one release after the code that used it, and
say in the migration's header what the release before does while it stands ("The
release before this one …"): `migration-tail-readiness.test.ts` asks for that
line in every one from 0122 on that takes something away.

## Bringing up a new database

After a disaster, or for a second site, the API's `DATABASE_URL` may name a
database that has no table yet. The gate refuses it at first, because an empty
database is also what a mistyped address leads to: it says so, and nothing is
changed. If it is meant to be a new one, set `BRING_UP_NEW_DATABASE` on the
service to **that database's own name** for this one deployment, and take the
variable away afterwards. The gate then lets the migrator run the whole journal.

The variable opens nothing else. A database of another name is refused, and so
is one that has tables but no record of a migration: what stands in it is not
known, so it is looked at by hand first. Where a copy of the live database can
be restored, restore that ([Neon](neon.md)) and leave this alone.

## Reversing a data migration, and rolling back past one

The migrator only goes forward. A migration that rewrites rows can carry a
guarded reverse at `packages/api/drizzle/reverse/<tag>.sql`, which an operator
runs in one transaction, a dry run first, with
`dist/scripts/reverse-data-migration.js` (`--host` names the database, `--apply`
commits). **Against production, `--apply` runs only with Blake's explicit yes;
the dry run needs none**, though it is a write that is rolled back and briefly
locks the rows it would change. The reverse leaves the forward migration's
ledger row in place.

Once a migration is in production's ledger, an image whose journal lacks it is
refused: the tail gate, which this pre-deploy script runs first, refuses a
ledger longer than the journal. A rollback past a data migration is therefore
not an image rollback. Reverse the data while the serving image stays
(`--apply` on Blake's explicit yes), and if code must go too, roll forward a
revert that keeps the migration's file and journal entry. Never remove its
ledger row: every deployment and commit that carries the migration then finds
nothing pending, so Railway redeploys and CI or Deploy re-runs apply nothing,
while without the row any of them would apply it again (the gate passes a
ledger that is a prefix of their journal, and drizzle runs every entry later
than the ledger's newest `created_at`). Bringing the data back later is a new
migration. T-773's procedure is in [Room floors](room-floors.md).

## Evidence

`packages/api/src/__tests__/migrate-before-deploy-postgres.test.ts` on the
disposable cluster: a database that has never been migrated reaches the whole
journal in one run, the living timetable's tables exist afterwards, the ledger
holds one row per journal entry, and a second run applies nothing and reports the
same counts.

The same suite runs the gate itself on that cluster: it speaks `pg` to a local
address and Neon's serverless transport to any other, as the migrator does. A
database without a table is refused with a reason, let through when it is named,
and refused when another is named; one with tables and no record is refused
either way; a migrated one passes.

`schema-says-the-database-postgres.test.ts` holds `src/db/schema.ts` against a
database that the migrations made: every key and what a delete takes with it,
every index and unique constraint, every column, every table. A migration that
adds one without a word in that file turns it red.

## Checking a deploy

- `gh api repos/codemaker66/omnitwin/deployments?sha=<sha>` lists Railway's and
  Vercel's records; `.../deployments/<id>/statuses` gives their outcome.
- The Railway deployment log shows the pre-deploy command's JSON line
  (`{"status":"migrated","appliedBefore":…,"appliedAfter":…,"local":…}`) or its
  redacted failure reason.
- `https://api.venviewer.com/health/version` reports the running commit.

## A piece's identity: the API first, and never rolled back past it

The batch save learned to store a new piece under the identity its planner made
for it (`newId`, docs: [planner saving](planner-saving.md)) one release before
the planner sends identities, and the two go live in that order:

- **API step live, old page:** the page sends no identity and is answered as
  before. Rolling the API step back alone is safe while no page sends identities.
- **Both live:** a save sent again after its answer was lost stores each piece
  once, and nobody is asked when a newer version is nothing but their own save.
- **New page, old API** (the planner live first, or the API rolled back past its
  step while the planner is live): the API drops `newId` and gives every new
  piece an id of its own, so the same work sent again after a lost answer is
  stored twice for a signed-in person, and a guest is asked, where the old
  planner's likeness used to recognise it.

So **while the planner step is live, the API must not be rolled back past its
own step.** Rolling the planner back alone is safe: the API goes on answering
saves without identities as before.
