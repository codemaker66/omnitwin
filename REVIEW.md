# Review instructions

Failure in this repository means one of four things, and each is always Important:

- one venue, client or supplier can read or change what belongs to another (tenancy or access control);
- personal details are collected, shown, sent or kept beyond what was agreed, or anything private reaches this
  public repository: a personal or account detail, a folder on someone's computer or a private note, in the diff,
  a commit message or the pull request's text;
- a hold, booking, deposit, signature or price is recorded or shown wrongly, or lost on a concurrent update;
- stored data is lost or corrupted in a way that cannot be rolled back, by a migration, a backfill or a cleanup.

How to report:

- A claim about behaviour needs a file and a line as evidence. Say what input or state makes it go wrong.
- If a bug is part of a pattern, say so and list the other places, so that every case gets fixed.
- Style and naming are a Nit. Report five Nits at most.
- On a second review of the same pull request, look only at what changed since the last one.

Where to look harder:

- A route or query that reads or writes venue data: check that the venue scope is enforced in the query itself,
  not only in the interface, and that a test covers another venue's request.
- A migration: check it against [the deploy ordering](docs/engineering/deploy-ordering.md), that running code
  still works between the migration and the deploy, and that a backfill can be run twice.
- A claim that the database keeps something isolated or atomic: a mocked database does not prove it; look for a
  PostgreSQL suite that does.
- A loading or working state: it uses `packages/web/src/components/shared/Activity.tsx` and keeps honest progress,
  cancellation and reduced motion.
- The splat renderer: the native canvas lifecycle, decoder cancellation and global sorting stay intact
  ([the renderer note](docs/engineering/native-splats.md)).

Skip lockfiles, generated files, snapshots and anything CI already checks: lint, types, the build, the audit and
added lines that name a folder on someone's computer.
