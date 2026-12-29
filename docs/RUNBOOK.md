# OMNITWIN — Production Runbook

Day-2 operations manual. Read this when something is broken, or when you
need to do a deploy / migration / env change and don't want to re-learn the
plumbing from scratch. Complement to `docs/PRODUCTION.md` (first-time
provisioning).

Last updated: 2026-04-20; the lines for Claude on 22 December 2026.

---

## URLs + IDs

| Surface       | URL / ID                                                                    |
| ------------- | --------------------------------------------------------------------------- |
| Web (landing) | `https://omnitwin-web.vercel.app/`                                          |
| Web (editor)  | `https://omnitwin-web.vercel.app/editor`                                    |
| API           | `https://omnitwinapi-production.up.railway.app`                             |
| API health    | `/health/live`, `/health/ready`, `/health/version`                          |
| GitHub        | `https://github.com/codemaker66/omnitwin`                                   |
| Vercel        | Project: `omnitwin-web` · builds on push to `master`                        |
| Railway       | Project `bubbly-solace` (`e82eb03e-10b4-403c-876c-fa4093f3b5ea`)            |
| Railway svc   | `@omnitwin/api` (`38c3240d-3540-4d69-936c-0b3041e48aad`), region `europe-west4` |
| Neon          | Project `OMNITWIN` (`misty-pine-24061977`), region `aws-eu-west-2`, pg 17   |
| Clerk         | Test instance — sterling-goldfish-6.clerk.accounts.dev                     |

---

## SS++ reliability proof pack

Operational hardening records live under `docs/operations/`:

- `production-monitoring-checklist.md` covers Sentry, metrics, uptime checks, alert routing, and the public-safe `/health/observability` probe.
- `backup-restore-drill.md` defines the restore verification procedure. A drill is not complete until its dated evidence section is filled in from a real restore.
- `status-page-entry.md` gives the status-page component names and draft incident/update text.
- `performance-budgets.md` records route, bundle, lazy-loading, planner frame, and large-layout budgets.
- `accessibility-audit-2026-06-12.md` records the current route audit and follow-up checks.

Do not mark T-060, T-061, or T-062 complete from documentation alone. They close only when the external Sentry project/alerts, uptime monitor, and backup restore drill have been performed and recorded.

---

## Deploying a change

### Web (Vercel)

1. Merge the change to `master` ([how a change ships](../.claude/conventions/shipping-changes.md)).
   Vercel builds automatically (1-2 min).
2. If a build doesn't appear: check Vercel dashboard → `omnitwin-web` →
   Deployments. A stuck build usually means the Git integration was
   disconnected.

### API (Railway)

1. **Railway rebuilds the API only when a watched path changes.** The paths
   live in `.railway/watch-patterns.json` and are applied to Railway's stored
   settings: the `Dockerfile`, `.railwayignore`, the root manifests and
   lockfile, and the packages and tools the image is built from. A change
   elsewhere (docs, the web package) deploys nothing on Railway. To deploy
   anyway, deploy the latest commit from Railway's dashboard. (Until
   2 September 2026 only `/packages/api/**` was watched.)
2. First build is slow (~2-3 min: Docker multi-stage + pnpm install +
   tsc build). Subsequent builds with cached layers: ~45-60s.
3. Deploy status: `railway status`, or via Claude
   `mcp__railway__list_deployments`.

---

## Rollback

### Web

Vercel → Deployments → find the last green build → "Promote to production".
~10 seconds. First read the standing rules in
[the deploy flow](operations/deploy-flow-current.md): some releases are never
gone back past.

### API

Railway → Deployments → find the last green deployment → "..." menu →
"Redeploy". Re-pulls the old image; no new build. ~90 seconds. The same
standing rules come first, and most of them are about the API.

---

## Older plans in the new planner

A plan made in the older planner is kept as rows, one for each piece. Its first
save in the new planner takes it over: from then on the new planner keeps it,
and the older one shows it and can no longer change its layout. This is closed,
and no release opens it. Opening it is the owner's decision each time, and the
standing rules on these switches are in
[the deploy flow](operations/deploy-flow-current.md).

### Letting named plans be taken over

**Which plans.** The team's own test plans, and no others, until every condition
under "The guard on opening" in
[the contract](engineering/studio-bridge.md#85-the-order-of-release-and-the-guard-on-opening)
holds: naming one plan opens a write as much as opening to all does. The command
does not ask for them. Whoever names a plan does.

**What else has to be open.** Saving in the new planner. And sending: the older
planner cannot send a plan that was taken over to its venue, so with sending
closed nobody could. The command refuses to name a plan while sending is closed;
`--send open` may be given with it. Closing sending later is never refused: then
close adoption too, or no plan that is taken over from then on can be sent.

**What to ask before a plan is named**, because no command can see it:

- Whether the new planner asks first where the same device holds unsaved work of
  the older one. Until it does, name only plans that nobody has unsaved work in.
- Whether the plan's Event details name a table by its number ("Table 5, seat 4:
  nut allergy"). The new planner numbers its tables by their place, so once a
  table is taken out there the ones after it move up, and the venue's sheet draws
  the ring round another table. Such a plan is not named.

The command runs in the API's container, with the service's own `DATABASE_URL`,
and never from a laptop.

1. See how the switches stand. This changes nothing:
   `node --conditions=omnitwin-dist dist/scripts/set-plan-switches.js --host <database host>`
2. Name the plans by their ids, and who opens it, in words and with no address:
   `--adoption named --plans <id>,<id> --by "the release owner"`. It is printed
   and not made. The ids are the whole list: a plan named before and left out
   now is closed to it again. It refuses an id under which no plan stands, and a
   visitor's plan that belongs to nobody yet, and says which of them it is by
   its place in the list.
3. The same with `--apply` makes it. See the switches again.
4. Open each of the plans in the new planner. It can be changed there, or it says
   that it can only be looked at: a room the new planner does not furnish, a
   visitor's plan, and a plan with something in it that would not come through as
   it is, are not taken over, whatever the switch says. The likeliest reason is a
   dining table without a name of its own. The older planner's list may show
   "Table 3" beside it, but works that number out on the screen and stores none,
   and the new planner would number the tables in another order. Name every dining
   table in the older planner, with a right click on it, and nothing else by a
   table's number; save, and open the plan in the new one again. Words will always
   do ("Top table"). A number will do where it is the one the new planner gives.
5. To stop: `--adoption closed`, the same way. No plan is changed by it. One that
   was taken over stays with the new planner; every other is as it was. An API
   from before the release that brought this takes no plan over, whatever the
   switch says, and goes on saving those that were taken over.

There is no `--adoption open` in this version, and the command says why.

### Putting one plan back

A plan that was taken over goes back to the older planner only by hand. The
version that took it over holds it as it stood then: every row whole, its guest
count, how the room was arranged, and the review of its gangways if it had one.
What was done to it in the new planner since then is left out. It stays in the
plan's history, where the new planner still shows it, and nobody loses it, but
the older planner does not show it. So
first ask whoever works on the plan to stop and close it, in both planners.

This changes the live database by hand: it needs the owner's yes for that plan.

1. Close adoption, or take the plan off the list (above). Otherwise its next
   save in the new planner takes it over again. A plan that is with its venue, or
   approved, is not put back: what the venue has is the new planner's version.
   Whoever sent it takes it back from the venue first.
2. Put the plan's id in place of `THE-PLAN-ID`, and run this as one piece. When
   it reports an error, nothing of it was done. When the change of the plan
   itself (`UPDATE`) reports 0, the plan is not one that was taken over, or it is
   with its venue, and nothing was changed.

```sql
BEGIN;
SELECT set_config('venviewer.put_back', 'THE-PLAN-ID', true), set_config('venviewer.plan_rows_writer', 'document', true);

-- Held as a save holds it, so that nobody saves in between.
SELECT id FROM configurations WHERE id = current_setting('venviewer.put_back')::uuid FOR UPDATE;

-- The version that took the plan over: only that one says what its guest count was. A plan made in the new planner has none.
CREATE TEMPORARY TABLE as_it_stood ON COMMIT DROP AS
  SELECT h.configuration_id AS plan_id, h.payload
  FROM configuration_layout_revisions h JOIN configurations c ON c.id = h.configuration_id
  WHERE c.id = current_setting('venviewer.put_back')::uuid AND c.plan_format = 2 AND h.payload #> '{earlier,guestCount}' IS NOT NULL
    AND c.review_status IN ('draft', 'changes_requested', 'rejected', 'withdrawn')
  ORDER BY h.revision DESC LIMIT 1;

DELETE FROM placed_objects p USING as_it_stood s WHERE p.configuration_id = s.plan_id;
INSERT INTO placed_objects (id, configuration_id, asset_definition_id, position_x, position_y, position_z,
    rotation_x, rotation_y, rotation_z, scale, sort_order, metadata, coordinate_write_token)
  SELECT piece.id, s.plan_id, "assetDefinitionId", "positionX", "positionY", "positionZ",
    "rotationX", "rotationY", "rotationZ", scale, "sortOrder", metadata, gen_random_uuid()
  FROM as_it_stood s, jsonb_to_recordset(s.payload -> 'objects') AS piece(id uuid, "assetDefinitionId" uuid,
    "positionX" numeric, "positionY" numeric, "positionZ" numeric, "rotationX" numeric, "rotationY" numeric, "rotationZ" numeric,
    scale numeric, "sortOrder" integer, metadata jsonb);

UPDATE configurations c
  SET plan_format = 1, revision = c.revision + 1, updated_at = now(),
    guest_count = (s.payload #>> '{earlier,guestCount}')::integer,
    layout_style = coalesce(s.payload #>> '{earlier,layoutStyle}', 'custom'),
    metadata = CASE WHEN s.payload #> '{earlier,gangwayReview}' IS NULL THEN c.metadata - 'gangwayReview'
      ELSE coalesce(c.metadata, '{}') || jsonb_build_object('gangwayReview', s.payload #> '{earlier,gangwayReview}') END
  FROM as_it_stood s WHERE c.id = s.plan_id;

-- The nightly check counts a document beside the rows of an older plan as a mismatch.
DELETE FROM plan_documents d USING as_it_stood s WHERE d.configuration_id = s.plan_id;
COMMIT;
```

3. Open the plan in the older planner: it is there, and it can be changed. What
   its venue was sent from the new planner stays among the versions it has.

An error that names `placed_objects_pkey` says that one of its pieces stands in
another plan by now. That is for whoever knows the two plans to settle first.
Words that were removed from the plan for privacy since it was taken over are
gone from that version too, so they do not come back.

---

## Logs

### API runtime

- **Claude:** `mcp__railway__get_logs log_type=deploy lines=100`
- **CLI:** `railway logs`
- Filter: `level=error` or `search="rate limit"` for Claude,
  `--filter "@level:error"` for the CLI.

### API build

Same tool with `log_type=build`. Shows the Dockerfile stage where a build
actually failed — `[deps 4/9] RUN npm install -g pnpm@...`, etc.

### Web

Vercel dashboard → Deployments → click the build → "Build Logs" tab for
build output; "Functions" / "Runtime Logs" tab for request-time logs.

---

## Environment variables (API)

Railway-only; the API refuses to boot if required vars are missing (Zod
validates `env.ts` on startup, exits with a clear error).

### Required in production

| Variable                | Where it comes from                                        |
| ----------------------- | ---------------------------------------------------------- |
| `NODE_ENV`              | Set to `production`                                        |
| `DATABASE_URL`          | Neon console → branch `production` → Pooled connection     |
| `JWT_SECRET`            | `openssl rand -hex 32`                                     |
| `CLERK_SECRET_KEY`      | Clerk dashboard → API Keys (`sk_live_...`)                 |
| `CLERK_WEBHOOK_SECRET`  | Clerk dashboard → Webhooks → endpoint → Signing Secret (`whsec_...`) |
| `CORS_ORIGINS`          | Comma-separated, no trailing slash. Production value: `https://venviewer.com,https://www.venviewer.com` |
| `FRONTEND_URL`          | Production value: `https://venviewer.com`: the links in emails start with it |
| `RESEND_API_KEY`        | Resend dashboard → API Keys                                |
| `EMAIL_FROM`            | Verified sender address (use `onboarding@resend.dev` for testing, a verified domain for production) |
| `R2_*`                  | Cloudflare R2 dashboard → bucket `omnitwin-uploads`        |

### Who hears about an enquiry, and where a reply goes

All three are optional. A reply address that is not one, and a list that names no venue, are named in the deploy log when the
server starts. A misspelt venue is not: its form is closed, and nothing says so.

| Variable | What it decides |
| --- | --- |
| `EMAIL_REPLY_TO` | The inbox a reply to one of our emails lands in, for example `events@example.test`. Not set: replies go to the `EMAIL_FROM` address. |
| `ENQUIRY_FALLBACK_EMAIL` | Who is emailed about a web enquiry at a venue with no sales, manager or hallkeeper account. One address serves every venue, so the email names the venue and nothing of the guest. Not set: nobody is emailed, and the notice in the app still appears. A value that is not an email address stops the server from starting. |
| `TWIN_PUBLIC_VENUE_SLUGS` | The venues whose public enquiry form is open, as slugs separated by commas. Not set: Trades Hall only. Set but blank: no venue. |

### Setting a var

```bash
railway variables --set "VARNAME=value" --service @omnitwin/api
```

A secret never goes through a chat: Blake sets it on Railway's own site. Claude
changes no live variable without his yes, because the change puts the server
live again.

Setting a var triggers a redeploy by default. Pass `--skip-deploys` to
batch multiple var changes and redeploy once at the end.

### Reading current vars

```bash
railway variables --service @omnitwin/api
```

Not in a chat: Claude's `mcp__railway__list_variables` answers with every value,
secrets included, and so does this command with `--kv` or `--json`.

---

## Database migrations

Migrations live in `packages/api/drizzle/00NN_*.sql` and are recorded in the
ledger `drizzle.__drizzle_migrations`. **The deploy applies them. Nobody
applies one by hand.**

### How a migration reaches production

Two things apply pending migrations, and both write the ledger:

- Railway's pre-deploy command (declared in `.railway/railway.ts`, applied to
  Railway's stored settings:
  `node --conditions=omnitwin-dist dist/scripts/migrate-before-deploy.js`)
  runs inside the new image before traffic switches. A failed gate or a failed
  migration fails the deployment, and the previous container keeps serving.
- The Deploy workflow (`.github/workflows/deploy.yml`) runs after master's CI
  passes and then finds nothing pending.

[Deploy ordering](engineering/deploy-ordering.md) says how this works and how
to check a deploy. [The current deploy flow](operations/deploy-flow-current.md)
lists every moving part.

### What not to do

Do not paste a migration's SQL into Neon, and do not write a one-shot script,
to apply a new migration.

- Most migrations cannot be run twice: a plain `CREATE TABLE` or `ADD COLUMN`
  fails the second time (0091, 0092 and 0101 are examples).
- SQL applied outside the ledger leaves its tables in place with no ledger
  row. The next deploy's gate then finds a pending migration whose target
  table already exists (`verify-migration-tail-readiness.ts`) and refuses
  every deployment until the ledger is repaired by hand.

Migrations 0009 to 0018 were applied that way, before the ledger was the rule.
Their scripts (`apply-migration-0009.ts` to `apply-migration-0018.ts`) left the
repository on 23 December 2026; git history at `da3cb9d89` holds them.

### Verifying a migration landed

- The Railway deployment log carries the pre-deploy command's line:
  `{"status":"migrated","appliedBefore":…,"appliedAfter":…}`, or its failure
  reason.
- `GET /health/ready` compares the journal the image ships with the ledger,
  so it is not green on a container that is ahead of its schema.
- To look at the schema itself, read-only:

```
mcp__neon__get_database_tables project_id=misty-pine-24061977
```

  or query `information_schema.columns` for a new column:

```sql
SELECT column_name FROM information_schema.columns
WHERE table_name = 'configurations' AND column_name = 'review_status';
```

### An old note: the ledger was once behind

On 20 April 2026 the ledger was seven rows behind the journal (0009 to 0016
had been applied by hand and not recorded). The deploy gate has since required
the ledger to reach the journal's count before a deployment is promoted, so
that note describes April, not now. This section was corrected on 11 November
2026 without reading production's ledger.

---

## "API is returning 500s"

1. Check `/health/ready` — if that's 503, the issue is startup/env/DB.
2. Check `mcp__railway__get_logs log_type=deploy lines=50` for the actual
   error.
3. Common culprits:
   - **Missing env var** — crashed with `Environment validation failed: XYZ`. Fix: Blake sets it on Railway's site.
   - **Missing table/column** — `relation "..." does not exist` or `column "..." does not exist`. The deploy applies migrations (see above): read the Railway deployment log for the pre-deploy line and why it failed. Do not apply the SQL by hand.
   - **DB connection** — `ECONNREFUSED`, `password authentication failed`. Fix: check Neon dashboard → project suspended? Password rotated? `DATABASE_URL` still valid?
   - **Clerk auth** — `Invalid publishable key`. Fix: confirm that the API's `CLERK_SECRET_KEY` and the web app's `VITE_CLERK_PUBLISHABLE_KEY` belong to the same, active Clerk instance.

---

## "Web is returning a blank page"

1. Check Vercel deploy status. Green?
2. Open browser devtools → Network. Is `index.html` 200? Is the JS bundle
   loading?
3. `CORS_ORIGINS` mismatch: API rejects the web origin. Fix: update
   `CORS_ORIGINS` on Railway to include the exact address in the browser's
   address bar (no trailing slash).
4. Clerk publishable key mismatch: web was built with `pk_test_...` but API
   has `pk_live_...` (or vice versa). Both must be from the same Clerk
   instance. Rebuild web with the matching key.

---

## Clerk webhooks

- **Configure:** Clerk dashboard → Webhooks → Add Endpoint → URL
  `https://omnitwinapi-production.up.railway.app/webhooks/clerk` → select
  events (`user.created`, `user.updated` at minimum) → copy Signing Secret
  → set `CLERK_WEBHOOK_SECRET` on Railway.
- **Verify firing:** Clerk dashboard → Webhooks → endpoint → "Attempts" tab
  shows delivery history. Failed deliveries show the HTTP response code
  from our API.
- **Local dev:** Clerk's dev instance posts webhooks to the dev tunnel URL
  (e.g., ngrok). Don't mix dev/production secrets.

---

## Permissions / secrets

- **Never commit secrets.** `.env` is in `.gitignore`. Only `.env.example`
  and `.env.production.example` live in the repo.
- **Rotate compromised keys** via the issuing provider's dashboard, then
  update Railway + Vercel var immediately. Redeploy. The database's address
  and the private uploads bucket's key also stand in GitHub's environments
  ([which goes where](operations/disaster-recovery.md#github-account-compromise)).
- **Production Clerk keys start with `pk_live_` / `sk_live_`.** The
  current `pk_test_...` / `sk_test_...` in Railway are dev keys — fine for
  testing, but swap to `_live_` before onboarding real customers.

---

## What Claude Code is refused

The permission rules in `.claude/settings.json` only refuse; they allow nothing
in advance. They close the usual ways to put the server or the website live from
a PC, to migrate or seed a database, to delete the live one or a copy of it, to
throw away unsaved work and to read secret files. They can't catch every way, so
[AGENTS.md](../AGENTS.md#closed-doors) closes the same doors by rule, and only
Blake opens one. Don't add an `allow` line for any of them, nor for a push to
`master` or a change of the live variables, which put something live too. A chat
takes the file of the folder it starts in, so a checkout that is behind has older
rules.

---

## Incident response — 5-minute checklist

1. **What's broken?** Hit `/health/ready` (API) and `/` (web). Note the
   codes.
2. **Check the latest deploy.** `mcp__railway__list_deployments limit=3`.
   Recent FAILED status? That's your first suspect.
3. **Pull runtime logs.** `mcp__railway__get_logs log_type=deploy lines=50`.
   Look for panics, stack traces, "relation does not exist", env errors.
4. **Rollback decision.**
   - Last green deploy < 24h old and can't identify the bug in 2 minutes
     → rollback, investigate in a branch.
   - Obvious bug (missing env var, missing migration) → fix forward.
5. **Tell your team.** Don't fix silently. Even a one-line Slack post
   prevents duplicated diagnostic effort.

---

## Who owns what

| System        | Escalation                                         |
| ------------- | -------------------------------------------------- |
| Web (Vercel)  | Frontend lead — any engineer on the team           |
| API (Railway) | Backend lead — any engineer on the team            |
| DB (Neon)     | Backend lead; account owner: Blake (`org-mute-butterfly-58698341`) |
| Auth (Clerk)  | Whoever created the Clerk org                      |
| DNS           | Blake                                              |

---

## Known flakes (logged here so future engineers don't rediscover them)

- **Railway cache-mount BuildKit error** — `Cache mount ID is not prefixed with cache key`. Means the Dockerfile uses `--mount=type=cache,id=xxx` with an unprefixed id. Railway requires `s/<service-id>-...`. Workaround: drop the cache mount.
- **Corepack signature verification** — `Cannot find matching keyid`. Node's bundled corepack in 22.12 has stale keys. Use `npm install -g pnpm@<version>` instead of `corepack prepare`.
- **Railway watchPatterns scoping (historical, fixed on 2 September 2026)** — until then the service watched only `/packages/api/**`, so pure-infra changes (Dockerfile, root configs) did not trigger builds. The watch list now covers every file the image depends on: see `.railway/watch-patterns.json`.
- **Railway's start command vs Dockerfile `CMD`** — Railway's stored start command, declared in `.railway/railway.ts` (`railway.json`'s `startCommand` until T-722), overrides the Dockerfile's `CMD`. After `pnpm deploy`, the runtime image is flattened to `/app/{package.json, dist/, node_modules/}`, so the start command is `node --conditions=omnitwin-dist dist/index.js`: not `node packages/api/dist/index.js`, and never without `--conditions=omnitwin-dist`, without which the foundry packages resolve to TypeScript source and the API cannot boot.
