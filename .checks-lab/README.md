# Bridge checks lab (T-926)

Measuring only. This folder exists on instrument branches and is never merged.

Two pieces of one release, both built on the same skeleton. The shared types of saving a plan document: a save's id,
the rows a stored document is written as, held notes, the texts a person writes, the save request with its answers and
refusals, and the pinned digests of the documents the written-down plans' rows give. And the API's routes that save a
plan and say where it stands, which only refuse for now, with the load of a plan from its own stored document.

For each: the new cases on the skeleton (each file must fail there), built, and ten times over beside busy processes;
the packages' lint, typecheck and suites; the platform database gate with the two new PostgreSQL files added to its
list on the runner; and planted faults, each of which a case must catch.
