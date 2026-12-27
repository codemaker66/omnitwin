# The Diary's first live week — operations pack (owner-run)

**Task:** T-527 · **Written:** 2026-07-18 · **Companions:** `diary-deploy-checklist.md` (the deploy itself), `diary-production-rollout-runbook.md` (migration state report / emergency tool)
**Scope:** the repeatable operations for the seven days after the Diary goes live: the smoke cadence and its triage tree, and the hold-reminder delivery cadence.

Everything here was dress-rehearsed against the seeded local stack on
2026-07-18 before the deploy; the outputs quoted below are real rehearsal
outputs. Nothing in this pack touches production until you run it there.

---

## 1. Smoke cadence

Run the production smoke suite (read-only by default) **after the deploy,
then every morning before the venue opens** for the first week:

```
PROD_SMOKE=1 E2E_START_SERVER=false \
SMOKE_BASE_URL=https://venviewer.com SMOKE_API_URL=https://api.venviewer.com \
SMOKE_EMAIL=<smoke-account> SMOKE_PASSWORD=<its-password> \
pnpm --filter @omnitwin/web exec playwright test e2e/production-smoke.spec.ts
```

- First run: production will likely challenge with an email code — capture a
  session once (`npx playwright codegen --save-storage=.smoke/auth.json`)
  and use `SMOKE_STORAGE_STATE=.smoke/auth.json` from then on (gitignored).
- The **write probe** (`SMOKE_ALLOW_WRITE=1`) is opt-in. Suggested: run it
  once on deploy day and once mid-week, not every morning. Its titles carry
  a per-run token; a failed probe logs the exact title to clean up by hand.
- Re-running the read-only suite is always safe; re-running the write probe
  is a deliberate act, never an automatic retry (the suite pins retries: 0).

### Results log

Append one line per run here — this table IS the first week's evidence:

| Date (BST) | health | front door | signed-in Diary | write probe | Notes |
| --- | --- | --- | --- | --- | --- |
| _example: 2026-07-21 08:30_ | ✅ | ✅ | ✅ | — | version SHA `abc1234` |

## 2. Smoke triage — which failure means what

Work top-down; the suite is serial, so an early failure skips later tests
(deliberately — never write into a system already looking sick).

**`the API answers on every health surface` fails**
→ The API is down or the deploy broke it. Check the Railway deployment
(build logs, deployed SHA vs the pushed master head), then
`curl https://api.venviewer.com/health/version`. If the SHA is right but
health fails, check Railway service logs for a crash loop (an env-schema
refusal prints exactly which variable is missing — `env.ts` fails fast).
Rollback: read the rules under [Current Gaps](deploy-flow-current.md#current-gaps) first, for
several releases may not be gone back past. Railway's Redeploy works only back to the newest
database change; otherwise a revert through a pull request that keeps every migration's file and
its journal entry ([the runbook](../RUNBOOK.md#rollback)).

**`the front door stands` fails**
→ Web-side: check the Vercel deployment (SHA, build log). A visitor may still
see the hall and its links: the page's first screen is in the document itself
(T-1078). The check asks for the page of the app, which takes its place, so the
app has not started. The API can be
healthy while the web is broken and vice versa — the suite separates them
deliberately. Rollback: promote the previous Vercel deployment, only when no rule under
[Current Gaps](deploy-flow-current.md#current-gaps) forbids it.

**`a signed-in coordinator reaches the Diary` fails**
→ Three distinct sub-causes, in the order the test asserts them:
1. **Sign-in itself** (never reaches /diary): Clerk. Check the Clerk
   dashboard status page and the smoke account's state (locked/banned).
   If every real user is also stuck, this is the incident.
2. **Lanes never render** ("Grand Hall" timeout): GET /calendar failing —
   check API logs for 500s (every ≥500 is request-logged); commonest cause
   in rehearsal was a database connectivity blip.
3. **The chip stays on `Reconnecting…` instead of `Live`**: the websocket
   channel. (The number after `Live ·` counts other people on the board, so
   a coordinator alone sees just `Live`, T-619.) The board still
   works without it (snapshot doctrine — data loads via REST); this is
   degraded, not down. Check API logs for /ws/diary upgrade errors. A
   single-replica restart clears a wedged hub.

**`write probe` fails**
→ Read the runner output FIRST: on a mid-probe failure it prints
`WRITE PROBE LEFT AN ACTIVE ROW — manual cleanup needed: open the block
titled "<exact title>" …`. Do that cleanup (open the block on the board →
Release) before any re-run. A 409 INK_SLOT_TAKEN during the probe means a
real booking landed in the 03:00 slot — that is the venue working; move on.

**Escalation rule of thumb:** one red morning = investigate before the
venue opens; the same surface red twice = treat as an incident and use the
rollback above. Log every red in the results table with what
you did.

## 3. Hold-reminder cadence (T-7/3/1 delivery)

The pass emails the member of staff who owns each provisional hold 7, 3 and
1 days before its decision date. Clients are never emailed by it (Blake,
26 September 2026). Blake's condition: **a dry run he can check before
anything is sent.**

- **The workflow (the standing path, T-619):**
  `.github/workflows/diary-hold-reminders.yml` calls
  `POST /admin/diary/hold-reminders` on the API with the `DIARY_CRON_TOKEN`
  service token. Its `schedule` trigger is committed **commented out**; it
  runs only by hand (`workflow_dispatch`) with a `dry_run` input that
  defaults to `true`. Operator steps, in order:
  1. Generate a token of at least 32 random characters
     (`openssl rand -base64 48`) and set it, byte for byte, as
     `DIARY_CRON_TOKEN` on the Railway API service and as the secret
     `DIARY_CRON_TOKEN` of the GitHub environment `scheduled-jobs`.
     Optionally set the repository variable `VENVIEWER_API_URL` (default
     `https://api.venviewer.com`).
  2. Run the workflow by hand with `dry_run: true`. The job summary gives
     counts only, because the repository is public and anyone can read a
     run's log and summary: holds scanned, reminders due at each stage
     (7/3/1 days before the decision), how many would send, fail or have no
     owner, and whether the API can deliver email (`RESEND_API_KEY`). It
     never names a hold, client, room, date or person.
  3. Blake reviews that summary beside the Diary's Decisions due list, which
     names every hold whose decision falls in the next seven days, with its
     owner, behind sign-in. For the per-reminder detail, a signed-in
     platform administrator asks the API itself (below).
  4. Only then enable the schedule: uncomment the `schedule:` block (GitHub
     runs schedules only from the default branch).
  The job fails, with a named reason, when the secret is missing, the API
  refuses the token, any send fails, or a real pass is asked of an API with
  no email delivery.
- **Manual (signed-in platform admin):** `POST /admin/diary/hold-reminders`
  with body `{"dryRun": true}` for the preview. Same service, same summary
  shape. Any other field in the body is refused, so a misspelt `dryRun` is
  never a real pass. (A script that ran the pass from a laptop, without the
  API's check that email can be sent, left the repository on 23 December
  2026.)

**Safety properties (rehearsed 2026-07-18):**
- Idempotent at the database: keys are
  `hold-reminder:{bookingId}:{decision-day}:t-{n}` on `email_sends`'
  UNIQUE constraint — overlapping crons, retries, and re-runs cannot
  double-send. Rehearsal proof: two consecutive real passes produced
  exactly one send row.
- A **moved decision date earns fresh reminders** (the day is in the key);
  reminders for the old date simply stop (the instants no longer match).
- Reminders are skipped rather than sent late (24h freshness window), and
  nothing sends once the decision moment has passed — no misinformation.
- Without `RESEND_API_KEY` the service records `dev_mode` rows instead of
  sending, and those keys then block the real send. The API route
  therefore refuses a real pass (503 `EMAIL_NOT_CONFIGURED`) until the key
  is set. Seeing `dev_mode` rows in `email_sends` after go-live means the key
  was missing.
- A due reminder on a hold with no owner is listed as `no_owner` and sent
  to no one. (A hold made in the Diary is owned by whoever makes it; the
  drawer cannot yet reassign an existing hold's owner.)

### Reminder triage

- `failed > 0` in the summary → the runner logged each failure with its
  idempotency key. Look up the row in `email_sends` (status, attempts,
  provider id) and the Resend dashboard. 4xx = bad address (fix the
  owner's email); 5xx/429 = provider trouble (the pass already retried
  with backoff). Either way, each later run within 24 hours of the
  reminder retries it: a replay reclaims a `failed` row and sends again,
  while a `sent` row is never sent twice.
- An owner reports "no reminder": check `email_sends` for their booking's
  key. No row = the hold missed the scan (was it `active`, with a decision
  date and an owner?). Row with `dev_mode` = the key problem above. Row
  with `sent` = delivery-side (spam folder, Resend logs).

## 4. What this pack deliberately does not do

- No auto-remediation — every rollback and cleanup is a human decision
  with the checklist open.
- The job list (`docs/engineering/the-job-list.md`) is to own timing, and the code
  owns being safe to repeat. Until its worker is switched on and the work moves onto
  it, the hold-reminder workflow above (its schedule is still committed off, so it
  runs by hand), the request-escalation wake and the clean-up passes still run outside
  the list.
- No compliance or delivery-guarantee claims: reminders are a planning
  nudge; the smoke suite is planning-support verification. Decisions stay
  with people.
