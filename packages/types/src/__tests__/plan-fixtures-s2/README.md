# The sample plans that came with saving

Each is written in `plans.ts` from a description, with what it must come to in Studio written beside it by hand. The kit
for Studio's own tests writes them out as files, together with the plans of `../plan-fixtures`
(`packages/studio-bridge/scripts/pack-kit.mjs`). Everything in them is made up.

| Plan | What it is there for |
| --- | --- |
| `centre-at-limit`, `centre-past-limit` | A piece whose centre is at the last millimetre that Studio draws, and one two millimetres further, which it refuses. |
| `zero-scale` | A dinner in which one lectern has no size: refused, with an inspection drawing of the rest. |
| `nine-tables` | Tables on both sides of the hall, so that Studio's order of numbers is worked out and not guessed. |
| `older-table-2` | Tables whose older numbers are not the ones Studio would give. |
| `empty-document` | A plan that was saved with nothing in it. |
| `former-theatre` | Sixty-four theatre chairs, of which Studio would move twelve if it put the rows right by itself. |
| `stack-of-ten`, `rigid-groups` | A full stack; pieces that move as one, with the layout before kept beside them. |
| `over-ceiling`, `at-the-ceiling` | 1,012 pieces, which nobody can change; and exactly 1,000. |
| `at-every-bound`, `every-service`, `exact-numbers` | Every field at its limit, every table service, and numbers that no rounding leaves as they are. |

Two plans that a reader might look for are not here, because neither can reach a device: one whose rows hold keys that the
platform keeps to itself, and one whose notes no document can hold. The API's own tests have them.
