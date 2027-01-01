# T-NNN: a new database can be brought up, and the schema file says what the database does

- Status: In progress.
- Impact: 3. Effort: small. Dependencies: the row up to T-1164. No migration. One new setting, used only on the day a new
  database is brought up: `BRING_UP_NEW_DATABASE`.
- Source: findings of the December and November reviews about the release check and about `schema.ts`.

## What changed

**The release check lets a new database through, once it is named**
- The check that runs before every deployment read the migrations' own record first, and failed on a database that has none. So the API
  could not be brought up on a new, empty database, which is what a second site or a recovery without a copy needs.
- An empty database is refused with a reason until `BRING_UP_NEW_DATABASE` holds its own name for that deployment. An address with a
  mistake in it can lead to an empty database too, and the site must not go live on that one.
- One that has tables but no record of a migration is always refused, with a reason. It was refused before as well, with the database's
  own error.
- The check speaks `pg` to a local address, as the migrator already does, so a throwaway database can now prove it.

**The schema file says what the database does**
- `schema.ts` left out eight keys, seventeen indexes and three unique constraints that the migrations made, and on nine keys it said
  something else about what a deletion takes with it. It says all of them now. Nothing in the database changes.
- Two of those nine were the notes of a night: the file read as if a deleted booking or room took the venue off them as well. The
  database empties the booking or the room alone. Drizzle cannot say that at the key, so `EMPTIED_ALONE` says it for all twelve such keys.
- A test holds the file against a database that the migrations made: keys, indexes, columns, tables. What it leaves out stands in it by
  name, with the reason.

**A migration that takes something away says what the release before it does**
- The migration runs some minutes before the new API is switched on. A test asks each migration from 0122 on that drops, renames or
  narrows something for that line in its header.

## Left out

- The CHECK constraints: the migrations hold several hundred, and `schema.ts` names those it needs.
- The 24 tables of migration 0058, which no code reads or writes. Whether they go is a decision and a migration of its own.

## Checks

- `migrate-before-deploy-postgres.test.ts`, on a throwaway database: an empty one is refused until it is named, one with another name too; the named one is brought to
  the whole journal and is an ordinary database from then on; tables without a record are refused, named or not. The program that a deployment starts says the same.
- `schema-says-the-database-postgres.test.ts`: `schema.ts` against a database that the migrations made. On the file as it was it names every difference that is
  put right here.
- `migration-tail-readiness.test.ts`: the header line, and the source rules of the check as before.
- Not tried: a first deployment of the whole service on an empty database at the host.

## Going back

A plain revert. Nothing is stored in another way, and no migration comes with it.
