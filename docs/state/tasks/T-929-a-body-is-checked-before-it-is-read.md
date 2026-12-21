# T-929: a request body is checked before it is read

- Status: built on branch `claude/g23-request-body-check`, not yet merged. The pull request is opened by goal 23's
  release lead.
- Dependencies: none. A slice of T-924 (goal 23), on its full-proof track: failing-first tests and planted faults.
- Source: goal 23 (T-924). Goal 22's lead agreed on 19 December 2026 that this task edits `packages/types/src/action.ts`
  and `packages/api/src/routes/action-log.ts`, and nothing else of the planner's.

## What has changed

- `packages/types/src/json-shape.ts` (new) exports `checkJsonShape(value, limits)`. It looks a value over before any
  schema reads it: how deep it nests, whether a record in it holds one of the caller's forbidden keys as its own key,
  and whether every number in it is finite. It walks the value with its own stack, so a value deeper than a call stack
  is handled like any other; it looks at each value once and stops at the first one it refuses. It returns null, or
  a refusal of a reason (`too-deep`, `forbidden-key` or `non-finite-number`), a path and a message. The path has at
  most `maxDepth` steps and a key in it is cut at 64 characters, so a refusal is small whatever the value held. It
  imports nothing and knows no schema; any schema or route can call it with its own limits. Depth is counted as the
  existing `jsonDepth` counts it (a value that holds nothing is 1). A caller may also give a budget of values
  (`maxValues`): every value the walk meets counts one, the whole value included, and the first past the budget is
  refused (`too-many-values`). The check is made for parsed JSON; its notes say what it counts on any other value (a
  list or record met twice is walked again, a list with holes counts its declared length).
- `packages/types/src/action.ts`: `JsonValueSchema`, which every action's payload and inverse go through, calls the
  check first, with `JSON_VALUE_MAX_DEPTH` (32, new) and `FORBIDDEN_JSON_KEYS`. A value refused there gets one issue
  that names its place, and the level-by-level schema never reads it. That schema now reads a list's and a record's
  members through itself, so the check runs once for the whole value, not once per level.
- `packages/api/src/routes/action-log.ts`: the action log's write checks the whole body before anything else it does
  with it, with a depth of `ACTION_MAX_DEPTH + 2` (an action sits two levels down in a body) and the same forbidden
  keys. A body refused there is answered 400 at once, in the form of the route's other refusals: one detail of code,
  path and message (the path cut to the entry and its field) and the route's limits. The batch schema is not handed
  that body. A body whose list of actions is longer than the batch limit is refused next, in the same form, naming
  the list, and the batch schema is not handed it either.
- Nothing the route or the schemas took before is refused. Every body the check refuses is one the batch schema
  refused already. No limit on size, number of actions or rate changed, and what the route stores is unchanged.

## Decisions

- Depth. The deepest action the planner writes nests 9 levels, the action counted: an Event details save holding a
  door schedule (action, payload, instructions, door schedule, its doors, a door, its times, a time, the time's
  text), 11 in the request body. The web app's contract test now saves a full door schedule and holds both figures,
  and that no action it sends nests deeper. The action log
  already refused an action deeper than 32 levels. The value schema's limit is 32, so no value the log's bounded
  schemas take is refused. The route's limit is 34, so the bodies it refuses for depth are the ones the schema
  refused for an action's depth.
- Non-finite numbers are refused by the check as well as forbidden keys. A request body can spell one (`1e999` parses
  as Infinity), and the value schema refused it already, so nothing new is refused. The check now refuses it first.
- The access check still comes after the body is read. Putting it first would change the answer someone with no part
  in the layout gets for a malformed body (400 today, 403 or 404 then) and add a database read to every malformed
  body. With the check in front, reading a body is cheap either way.
- The route gives the check no budget of values: on a parsed body the walk looks at each value at most once and stops
  at the first refusal, and the route's body limit already bounds a body. The budget is there for callers whose
  values are not bounded that way.
- The batch schema's installed version already counts a list before it parses its members, but only while the size
  limit is the list's first check. The route counts the list itself, so this holds whatever the schema's checks
  become.

## Checked

- Failing first, then green, one test file per run: `packages/types/src/__tests__/json-shape.test.ts` (new; the run
  failed to import the missing module), `packages/types/src/__tests__/action.test.ts` (7 of the value schema's new
  cases failed on the code before the change), `packages/api/src/__tests__/action-log-routes.test.ts` (4 of the 5 new
  cases failed on the route before its change) and `packages/api/src/__tests__/action-log-postgres.test.ts` (the new
  case failed on the route before its change), the last on a disposable migrated PostgreSQL database.
- After merging master `e8c6dd003`, green: those four files, and unchanged on the changed code
  `action-log-batch.test.ts` and `ai-action-adapter.test.ts` (types), `action-log-schema.test.ts` (API), and in the
  web app `action-log-contract.test.tsx` (every kind of action the planner writes, built with its own builders) and
  `action-log-api.test.ts`.
- Planted faults: 19, each a one-line change to the fixed code that would bring the old behaviour back, each caught by
  the named test file and then put back. One of them, the value schema's depth constant moved up by one level, went
  uncaught at first; the case "refuses on its own a value one level deeper than the action log's bounded schemas
  take" was added for it and catches it. The list is in the pull request.
- The types package's typecheck and build, the API's typecheck against that build, and eslint on every changed file.
- After merging master `3216a3f3f`, the last four changes (the depth note, the door schedule in the contract test, the
  budget of values and the route's count of the list) are left to the pull request's own checks: no test, typecheck
  or lint was run on them on the building machine, and no planted fault has been run for them yet.

## Open

- Goal 22 may call `checkJsonShape` from its plan-document schemas with their own limits.
