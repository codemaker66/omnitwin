# OMNITWIN — Production Runbook

Day-2 operations manual. Read this when something is broken, or when you
need to do a deploy / migration / env change and don't want to re-learn the
plumbing from scratch. Complement to `docs/PRODUCTION.md` (first-time
provisioning).

Last updated: 2026-04-20; the lines for Claude on 22 December 2026; the addresses, the settings
and the sign-in keys checked against the code and the live site on 24 December 2026.

---

## URLs + IDs

| Surface       | URL / ID                                                                    |
| ------------- | --------------------------------------------------------------------------- |
| Web           | `https://venviewer.com/` (`www.` redirects to it; so do the pages of the old `omnitwin-web.vercel.app`, all but its front page) |
| Web (planner) | `https://venviewer.com/plan`                                                |
| API           | `https://api.venviewer.com`; Railway's own name for it is `https://omnitwinapi-production.up.railway.app` |
| API health    | `/health/live`, `/health/ready`, `/health/version`                          |
| GitHub        | `https://github.com/codemaker66/omnitwin`                                   |
| Vercel        | Project: `omnitwin-web` · builds on push to `master`                        |
| Railway       | Project `bubbly-solace` (`e82eb03e-10b4-403c-876c-fa4093f3b5ea`)            |
| Railway svc   | `@omnitwin/api` (`38c3240d-3540-4d69-936c-0b3041e48aad`), region `europe-west4` |
| Neon          | Project `OMNITWIN` (`misty-pine-24061977`), region `aws-eu-west-2`, pg 17   |
| Clerk         | Production instance: the live site carries a `pk_live_` key. The test instance is for development |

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

**Read the rules under [Current Gaps](operations/deploy-flow-current.md#current-gaps)
first.** They name the releases that the API or the web may not go back past.
Going past one can lose what people have saved, or stop them saving.

### Web

Only when no rule there forbids it: Vercel → Deployments → find the last green
build → "Promote to production". ~10 seconds.

### API

- **Back to the newest database change, and no further:** Railway → Deployments
  → find the last green deployment → "..." menu → "Redeploy". Re-pulls the old
  image; no new build. ~90 seconds. The deployment that brought the newest
  database change is the one of this commit on `master`:

  ```bash
  git log -1 --format='%h %cI %s' origin/master -- packages/api/drizzle/meta/_journal.json
  ```

- **Further back than that:** a revert through a pull request that keeps every
  migration's file and its journal entry. An image from before the newest
  database change lacks that entry, and the gate that runs before each
  deployment refuses it ([deploy ordering](engineering/deploy-ordering.md#reversing-a-data-migration-and-rolling-back-past-one)):
  the API that is live stays as it is, and the time is lost.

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

`packages/api/.env.production.example` lists the settings with their comments, and
`packages/api/src/env.ts` decides.

### Required in production

Without any one of these the API does not start:

| Variable                | Where it comes from                                        |
| ----------------------- | ---------------------------------------------------------- |
| `NODE_ENV`              | Set to `production`                                        |
| `DATABASE_URL`          | Neon console → branch `production` → Pooled connection     |
| `CLERK_SECRET_KEY`      | Clerk dashboard → API Keys (`sk_live_...`)                 |
| `CLERK_WEBHOOK_SECRET`  | Clerk dashboard → Webhooks → endpoint → Signing Secret (`whsec_...`) |
| `FRONTEND_URL`          | `https://venviewer.com`: the links in emails start with it |
| `PUBLIC_API_ORIGIN`     | `https://api.venviewer.com`: https, nothing after the name |
| `RUNTIME_PROFILE_R2_ACCOUNT_ID`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_PRIVATE_BUCKET` | Cloudflare R2: a private bucket of its own, with its own token |
| `PRIVATE_UPLOADS_R2_ACCOUNT_ID`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_BUCKET` | Cloudflare R2: another private bucket, with a token that opens nothing else |

It starts without these, but not as it should be:

| Variable                | Without it                                                 |
| ----------------------- | ---------------------------------------------------------- |
| `CORS_ORIGINS`          | Browsers cannot call the API. Comma-separated, no trailing slash: `https://venviewer.com,https://www.venviewer.com` |
| `RESEND_API_KEY`        | No email goes out; each is only written to the log         |
| `EMAIL_FROM`            | Emails come from the address in `env.ts`. Its domain must be verified at Resend |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL` | No public uploads. All five or none: with only some of them the API does not start |
| `SENTRY_DSN`, `METRICS_TOKEN` | No error reports; no `/metrics`                      |

`VITEST` must not be set, and the three `STRIPE_*` settings for deposits take a test key
only ([deposits](engineering/deposits-and-signatures.md)): with a live key the API does not start.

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

1. Check `/health/ready` — if that answers 503 or nothing, the issue is startup/env/DB.
2. Check `mcp__railway__get_logs log_type=deploy lines=50` for the actual
   error.
3. Common culprits:
   - **Missing env var** — crashed with `Environment validation failed: XYZ`. Fix: Blake sets it on Railway's site.
   - **Missing table/column** — `relation "..." does not exist` or `column "..." does not exist`. The deploy applies migrations (see above): read the Railway deployment log for the pre-deploy line and why it failed. Do not apply the SQL by hand.
   - **DB connection** — `ECONNREFUSED`, `password authentication failed`. Fix: check Neon dashboard → project suspended? Password rotated? `DATABASE_URL` still valid?
   - **Clerk auth** — everyone is refused with a 401. Fix: confirm that the API's `CLERK_SECRET_KEY` and the web's `VITE_CLERK_PUBLISHABLE_KEY` belong to the same Clerk instance.

---

## "Web is returning a blank page"

1. Check Vercel deploy status. Green?
2. Open browser devtools → Network. Is `index.html` 200? Is the JS bundle
   loading?
3. `CORS_ORIGINS` mismatch: API rejects the web origin. Fix: update
   `CORS_ORIGINS` on Railway to include the exact address in the browser's
   address bar (no trailing slash).
4. Clerk publishable key mismatch: the web was built with one Clerk instance's
   key and the API holds another's. Both must be from the same instance (a
   production build of the web refuses a `pk_test_...` key outright). Rebuild
   the web with the matching key.

---

## Clerk webhooks

- **Configure:** Clerk dashboard → Webhooks → Add Endpoint → URL
  `https://omnitwinapi-production.up.railway.app/webhooks/clerk` → select
  events `user.created`, `user.updated` and `user.deleted` (without the last,
  someone removed at Clerk keeps their role and venue here) → copy Signing Secret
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
- **Production Clerk keys start with `pk_live_` / `sk_live_`.** The web build
  refuses a `pk_test_...` key; the API does not check its own.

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
     → go back as [Rollback](#rollback) says, its rules first; investigate in
     a branch.
   - Obvious bug (missing env var, missing migration), or a rule there forbids
     going back → fix forward.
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
