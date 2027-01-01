# T-NNN: The requests of one event have an index

**Status:** built, not live. Migration 0136 (renumbered on the day it lands).

A client's event page asks for the requests of its event, newest first, and the client file asks for them too. Both read through the requests of every venue, and so did the check that PostgreSQL runs when an event is deleted.

**What changes:** one index, `requests_event_idx` on `requests (event_id, created_at)`, in the migration and in `schema.ts`. No rows, columns or rules change, and no page looks different.

**Proof:** `api-hot-paths-postgres.test.ts` takes the statement that the reading really sends and asks PostgreSQL how it would answer it: from the index, in its order, without sorting. Without the index that case is red.

**Going back:** the index can stay when the code goes back: nothing names it.
