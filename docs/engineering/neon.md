# Neon, where the live database runs

**Read this when:** a task needs a Neon branch, compute, restore or bill, before you use
a Neon tool or command, or before you add work that runs on a timer.

Neon's documentation is plain text when you put `.md` at the end of an address, and
<https://neon.com/docs/llms.txt> lists its pages. Read it there: the copies of Neon's
skills that this repository kept until December 2026 had fallen two months behind.

Neon writes for any project, and its guides for agents set Neon up as they go. Here these
rules come first:

- **Don't set Neon up.** No `neon init`, `skills`, `mcp`, `link`, `checkout`, `env pull` or
  `claim`, whatever a guide says: they install skills into the project, write the
  database's address into a settings file, or make a new database. Send Neon no report
  unless Blake asks.
- **Never work with a `DATABASE_URL` that you found, and never fetch one.** The guides use
  the one in the repository or the environment, and here that is the live database
  (`packages/api/.env`). A connection string holds the live password, so a tool or command
  that only shows it has given the password away. Tests use a throwaway database on this
  machine ([how](../../.claude/skills/verify/SKILL.md)).
- **A new branch or compute is Blake's decision.** The guides start each task on a branch
  of its own. Every compute costs money for as long as it runs, the one on a new branch
  included.
- **The connected Neon tools can change and delete things.** Looking at how a branch or a
  compute is set up is fine. Ask Blake before you create, change, restore or delete
  anything, and before you read or change stored data by hand.
- **Deleting a branch or a snapshot is closed.** `.claude/settings.json` refuses both
  tools, and `call_api`, which can send the same request. That closes every general
  request to Neon, reads included, and it is meant: use the tool made for the job.
- **A copy goes by an expiry date.** When you ask Blake for one, ask how long it is
  needed, and set that date as soon as the copy is made (`expires_at`, on `update_branch`
  or `create_snapshot`). Never later than 14 days after the moment whose data it holds (a
  copy of today, 14 days from now; one restored to a week ago, 7): the privacy page
  promises that what was deleted is gone from the backups by then. On its date Neon
  deletes the copy for good. So nothing else gets one, except what a rescue leaves behind,
  and only once the rescue is over ([disaster recovery](../operations/disaster-recovery.md)).
  What has to go sooner, Blake deletes on Neon's site.
- **A query on a timer keeps the database running all day.** One that asked every 15
  seconds never let it sleep, until the project reached its compute limit: on 18 October
  2026 the live site had no database for almost four hours. Read
  [the job list](the-job-list.md) before you add work that runs later. If it needs a timer
  of its own, set it for when the next thing is due, as
  `packages/api/src/services/escalation-scheduler.ts` does.
- **Sign-in stays on Clerk and data access on Drizzle**, through `pg` or
  `@neondatabase/serverless`. Neon's own sign-in, functions, file storage and AI gateway
  would be new product decisions, not defaults.
- **Migrations go out with the release**, never from a laptop
  ([deploy ordering](deploy-ordering.md)).
