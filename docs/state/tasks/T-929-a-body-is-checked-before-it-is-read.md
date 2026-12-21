# T-929: a request body is checked before it is read

- Status: built, not yet merged. The pull request is opened by goal 23's release lead.
- Dependencies: none. A slice of T-924 (goal 23), on its full-proof track: failing-first tests and planted faults.
- Source: goal 23 (T-924). Goal 22's lead agreed on 19 December 2026 that this task edits `packages/types/src/action.ts`
  and `packages/api/src/routes/action-log.ts`, and nothing else of the planner's.

## What has changed

- `packages/types/src/json-shape.ts` (new) exports `checkJsonShape(value, limits)`. It looks a value over before any
  schema reads it: how deep it nests, whether a record in it holds one of the caller's forbidden keys as its own key,
  and whether every number in it is finite. It walks the value with its own stack, looks at each value once, reads a
  list's positions and a record's members as it reaches them, and stops at the first value it refuses. It returns
  null, or a refusal of a reason (`too-deep`, `forbidden-key`, `non-finite-number` or `too-many-values`), a path and
  a message. The path has at most `maxDepth` steps and a key in it is cut at 64 characters, so a refusal is small
  whatever the value held. It imports nothing and knows no schema; any schema or route can call it with its own
  limits. Depth is counted as the existing `jsonDepth` counts it (a value that holds nothing is 1). A caller may also
  give a budget of values (`maxValues`): every value the walk meets counts one, the whole value included, and the
  first past the budget is refused. The budget bounds the values read and looked at; a record's own keys are still
  listed in full when the walk enters the record. The check is made for parsed JSON; its notes say what it counts on
  any other value (a list or record met twice is walked again, a list with holes counts its declared length).
- `packages/types/src/action.ts`: `JsonValueSchema`, which every action's payload and inverse go through, calls the
  check first, with `JSON_VALUE_MAX_DEPTH` (new) and `FORBIDDEN_JSON_KEYS`. A value refused there gets one issue that
  names its place, and the level-by-level schema never reads it. That schema reads a list's and a record's members
  through itself, so the check runs once for the whole value, not once per level.
- `packages/api/src/routes/action-log.ts`: the action log's write first counts the body's list of actions; a list
  longer than a batch holds is refused at once. It then looks the whole body over with the check, with a depth of
  `ACTION_MAX_DEPTH + 2` (an action sits two levels down in a body) and the same forbidden keys. A body refused at
  either step is answered 400 in the form of the route's other refusals: one detail of code, path and message (the
  path cut to the entry and its field, or naming the list) and the route's limits, and the batch schema is not handed
  it. When the batch schema refuses a key that a batch or an action does not take, the detail names it in fixed
  words ("unrecognized keys"), so the answer does not grow with the keys.
- What callers see. Nothing the action log's write or its bounded schemas (`ActionLogBatchSchema`,
  `BoundedJsonValueSchema`) took before is refused: every body the route's new steps refuse is one the batch schema
  refused already. `JsonValueSchema` and `ActionSchema` used on their own, outside those bounded schemas, now refuse a
  value nested deeper than `JSON_VALUE_MAX_DEPTH`, the depth the bounded schemas already stop at; before, they had
  no depth limit of their own. The one production caller of `ActionSchema` on its own, the web app's replay of the
  read log, is handed values the read path's bounded schema has already held to that depth. No limit on size, number
  of actions or rate changed, and what the route stores is unchanged.

## Decisions

- Depth. The value schema's limit is `JSON_VALUE_MAX_DEPTH`, the depth the action log's bounded schemas already stop
  at, so no value they take is refused. The route's limit is that depth plus the two levels an action sits under in
  a body, so the bodies it refuses for depth are the ones the schema refused for an action's depth. The deepest
  action the planner writes is an Event details save holding a door schedule; the web app's contract test saves a
  full door schedule, holds how deep that save and its request body nest, and holds that no action it sends nests
  deeper. That test is a compatibility test: it is expected to pass on the code before this change too.
- Numbers that are not finite are refused by the check as well as forbidden keys. A request body can spell a number
  that JSON parsing reads as not finite, and the value schema refused such a number already, so nothing new is
  refused; the check now refuses it first.
- The access check still comes after the body is parsed. Putting it first would change the answer someone with no
  part in the layout gets for a malformed body (400 today, 403 or 404 then) and add a database read to every
  malformed body. It is left for a decision of its own.
- The route gives the check no budget of values: the route's body limit bounds a body, and on a parsed body the walk
  looks at each value once and stops at the first refusal. The budget is there for callers whose values are not
  bounded that way.
- The route counts the list of actions itself, before the look over the body, so an over-long list is not walked and
  the refusal holds whatever the batch schema's own checks become.

## Checked

- Failing first, then green, one test file per run, on the building machine: `json-shape.test.ts` (new; the run
  failed to import the missing module), `action.test.ts` (7 of the value schema's new cases failed on the code before
  the change), `action-log-routes.test.ts` (4 of the first 5 new cases failed on the route before its change) and
  `action-log-postgres.test.ts` (the new case failed on the route before its change), the last on a disposable
  migrated PostgreSQL database.
- After an earlier merge of master, green: those four files, and unchanged on the changed code
  `action-log-batch.test.ts` and `ai-action-adapter.test.ts` (types), `action-log-schema.test.ts` (API), and in the
  web app `action-log-contract.test.tsx` and `action-log-api.test.ts`; the types package's typecheck and build, the
  API's typecheck against that build, and eslint on the changed files.
- Planted faults: 19, each a one-line change to the fixed code that would bring the old behaviour back, each caught by
  the named test file and then put back. One of them, the value schema's depth constant moved up by one level, went
  uncaught at first; the case "refuses on its own a value one level deeper than the action log's bounded schemas
  take" was added for it and catches it.
- Changes after the last merge of master (the door schedule in the contract test, the budget of values, the list
  of actions counted first, members read as reached, fixed words for unknown keys, one body sent byte for byte in the
  PostgreSQL case). On the building machine: `json-shape.test.ts` run on the check as it was before members were read
  as reached, where its new case failed (1 of 22), and `action-log-routes.test.ts` run on the route as it was before
  the list was counted first and unknown keys were named in fixed words, where its two new cases failed (2 of 20);
  then, at this head, `json-shape.test.ts` (22), `action.test.ts` (18) and `action-log-routes.test.ts` (20) green,
  and the types package's build, typecheck and eslint on its changed files clean. Not run on the building machine,
  and left to the pull request's own checks: `action-log-postgres.test.ts`, `action-log-contract.test.tsx`, the
  API's and the web app's typecheck, eslint on the API and web files, and the planted faults for these changes
  (listed in the pull request).

## Open

- Goal 22 may call `checkJsonShape` from its plan-document schemas with their own limits.
- Whether the access check should come before the body is parsed (see Decisions).
