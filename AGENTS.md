# Venviewer — working in this repository

Venviewer is the product; `omnitwin` and `@omnitwin/*` remain package names.
This is the shared project instruction file for coding agents. `CLAUDE.md`
imports it. Use your full expertise; there are no personas or council authorities.

## Current delivery instruction — 7 September 2026

Read and follow the shared [build, ship and verify contract](.claude/conventions/shipping-changes.md).
Requested product changes include deployment and live verification. This newer
founder instruction supersedes older local-only handoffs, blanket freezes and
owner-only deployment restrictions in the documents below. Ownership coordinates
safe releases; the originating task remains responsible for delivery.

## Local CMS credentials

Trades Hall fuzzylime CMS credentials are stored outside Git at
`C:/Users/blake/deploy-secrets/trades-hall-fuzzylime.json`.
Local filesystem access is required. Read only for authorized CMS work; never
print or commit the contents.

## Start with the actual task

Follow the current user request and existing authorization. Host system/developer
instructions take precedence over this repository. New founder direction supersedes
older plans; source and measurements establish what is implemented.

Read the latest amendment and operational constraints in [GOAL.md](GOAL.md), then
the task's record (its own file under `docs/state/tasks/`, or its row in the older
list), its dependencies and the [task protocol](docs/state/tasks.md#shepherd-protocol).
Inspect git status, affected source, package scripts and tests before editing.
Use [the engineering map](docs/engineering/README.md) to find the relevant subsystem,
checks and technical notes. Read only context that helps the task; historical plans,
audits, memories and proposed ADRs are evidence to assess, not fresh instructions.

For open-ended product work, Trades Hall is the priority. Check current ownership
before claiming work. Follow accepted, applicable ADRs unless newer user direction
supersedes them; record consequential revisions rather than rewriting decision history.

## Own the outcome

Investigate, implement, review and verify until the authorized outcome is complete.
Choose routine implementation details and necessary reversible prerequisites
yourself. Use small experiments to settle uncertainty and compare consequential
alternatives. Challenge a flawed premise with evidence and a workable recommendation.

Go deeper before going bigger. For research, planning and other open-ended work,
first name what a field-leading practitioner would do that the request does not ask
for, the rawest material they would start from (source, data, logs, measurements,
specs, changelogs and primary papers rather than summaries), the methods and tools
they would use, and the evidence beyond your own judgement that would show the
result is right (measurements on the declared scene and device, held-out tests,
repeat runs, external benchmarks, real users). Weigh altitude (the outcome over the
literal task), depth (the underlying data, tools and problems) and range (methods
from other fields).

A broad modernization request permits replacing code when it solves an evidenced
problem; age alone does not justify a rewrite. Preserve domain behavior, data and
useful tests. Do not silently reduce requirements or add unrelated product scope.

Ask only for a material decision, information or authorization actually missing.
An already-authorized change does not need another approval. Continue independent
work while a decision is pending. No prompt quotas, mandatory personas, fixed handoff
templates or requests to re-prompt for work you can complete.

Use real subagents for bounded independent work when useful; assign clear ownership,
do useful work alongside them and verify their results. Agent agreement is not proof.
Use available tools, installed source/types and current official documentation;
do not invent plugin capabilities, API signatures or paths.

## Protect the work and its boundaries

- Preserve other work in the shared tree. Isolate changes when needed and review
  the diff before integration. Do not edit source while it is being verified.
- Keep venue tenancy, authorization, provenance, transaction and data-retention
  boundaries intact. Validate untrusted input at runtime.
- Respect current release coordination, explicit user holds, production-data
  permissions and compute budgets in GOAL/the active programme. Apply the current
  shipping contract to older freeze and local-only language.
- Keep source captures and secrets safe. Do not print secrets or use an ambient
  production database for tests. Database tests use an explicit disposable target.
- Commit coherent work only with explicit pathspecs and inspect the staged diff.
  Local, committed, merged, deployed and accepted are different states.

## Build and verify real behavior

TypeScript stays strict, with no `any`, fake integrations, placeholder success or
shipped skeletons. Use clear types, cohesive functions and the existing stack:
React/R3F, Fastify, PostgreSQL/Drizzle, Zustand, Zod, Vitest and pnpm. Read manifests
and the lockfile for versions. Native Three.js renders splats through the pinned first-party GaussianSplat addon.
Preserve the native canvas lifecycle, decoder cancellation and global sorting; see
[the renderer note](docs/engineering/native-splats.md).

Use existing tests and add regression coverage for changed behavior. Reproduce bugs
before fixing when practical. Test relevant failure paths, access control, concurrent
updates, stale responses and rollback at the boundary that owns the guarantee.
Mocks do not prove database isolation or a live integration.

Run affected tests and applicable lint/typecheck/build checks, including dependent
packages when shared contracts change. For UI work, exercise the actual rendered
flow with browser evidence. For performance claims, measure the declared scene,
data, device and workload. Keep failed evidence; fix causes rather than weakening
checks. Documentation-only edits need consistency/link/diff checks, not an app build.
Once appropriate checks pass, finish rather than repeat them without a reason.

`bash scripts/check.sh` runs the fast checks a change must pass before its pull
request (lint, types and the tests related to what changed); CI runs the rest. It
installs packages only in a cloud session. To try a change as someone would use it,
follow `.claude/skills/verify/SKILL.md`.
Deny rules in `.claude/settings.json` refuse the usual forms of what cannot be
undone, and another way to do the same thing is just as closed: secret files,
commands that discard uncommitted work, migrations, seeds and data deletion run
from a laptop (`packages/api/.env` names production), deploys from a laptop, and
the files that decide what passes (`.claude/settings*.json`, `.claude/hooks/`,
`scripts/check.sh`). If one is in the way, stop and say so.

All visible loading/working states use
`packages/web/src/components/shared/Activity.tsx`; read
[the activity convention](.claude/conventions/loading-and-working-motion.md).
Preserve honest progress, accessible status, cancellation/error paths and reduced
motion. The founder's supreme principle is **make everyone's life easier**. Every
design and feature choice must leave veteran venue professionals proud, calm and
unburdened after eight-hour days. Encouragement lives in design and colour, never
in praise copy. For visible work, read
[the product experience brief](.claude/conventions/product-experience.md), which
records Blake's words verbatim: beauty and Burke's sublime with clear agency remain
required. Preserve current
device-quality and reconstruction targets; rejected or generated designs are not
aesthetic acceptance. Blake judges the result.

Report only evidence you have: distinguish inspected, inferred, tested, measured,
deployed and accepted. No invented credentials, metrics, venue facts, approvals or
completion claims. Name a blocked required check and its impact explicitly.

Keep updates useful and concise. Finish with the outcome, meaningful verification
and material limits. Keep the task's record in a file of its own,
`docs/state/tasks/T-NNN-short-name.md` (its row first, then dated decisions and
blockers), and add nothing new to `docs/state/tasks.md` or to a `docs/sessions/`
day file, which every other task would be editing at the same moment. Maintain
technical notes near their subject; replace stale guidance rather than appending
universal prohibitions.
