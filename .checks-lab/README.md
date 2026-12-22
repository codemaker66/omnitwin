# Bridge checks lab (T-926)

Measuring only. This folder exists on instrument branches and is never merged.

The tests that hold the plan documents migration and the database's row guard: the new cases on a disposable
PostgreSQL, ten repeats under load, each planted fault against the case meant to catch it (a fault in the migration on
a database made with it), the API's existing PostgreSQL files and database gates with the guard's triggers in place,
and what the three triggers cost a 500-piece save through today's batch routes.

And the tests that hold the older write routes' refusal of a plan kept as one document: the new cases, the same
cases on the route code as it was before the change (one case must pass there, the one that holds a row plan's save to
what that code answers; each case that holds the refusal must fail there), ten repeats under load, each planted fault
against the cases meant to catch it, and the platform database gate with the two new PostgreSQL files added to its
list on the runner.

And the nightly check of plans kept as one document: its PostgreSQL cases on the skeleton (each must fail), built, and
ten times under load; each planted fault; the two inventories of who may write a plan's pieces and its document, each
against a scratch file or a scratch migration; the script run by its path; and what the row guard costs a 500-piece
save before and after its lookups were changed, where a lookup that reads the whole table of plans is wrong.
