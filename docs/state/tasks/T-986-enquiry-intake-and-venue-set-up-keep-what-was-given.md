# T-986: enquiry intake and venue set-up keep what was given and say what happened

Status: In review
Source: nine findings of the December review of the platform; one of them (a change and its audit row in one
transaction, on the onboarding pages) was already on the default branch.

## What changed

- **A failure nobody catches has one answer.** A promise rejected with nothing to catch it ended the API for every venue,
  or was passed over in the API's own log, depending on whether error monitoring was on. It is logged and reported now, every
  time, and the API goes on serving.
- **The API will not start in test mode beside real people's data**: with live sign-in keys, on a deployed server or on
  the hosted database. In test mode it believes whoever a caller says they are. Where `packages/api/.env` holds live sign-in
  keys, the suites that start the whole API now stop with that message: point `DOTENV_CONFIG_PATH` at a settings file of
  your own and run them again.
- **When a set-up became ready is kept** when the ready project is edited, and taken anew only when it is made ready again.
- **A guest's name is kept whole.** Names were cut by storage units, not characters, so a long name with emoji or rarer
  letters lost some that the record holds.
- **Photos added at once get a place each**, so a loadout has one cover. Two that already share a place are shown in the
  order they were added.
- **A new room's address and size are checked at the door**: one that no layout could later be frozen in (an address
  with a doubled or trailing hyphen, a side of 0 m or over 200 m) is refused when the room is made, or its outline changed.
- **A competitor's figure is due a check when its page changed later the same day**, and one seen before the change stays
  due a check however late it was written down.
- **A brochure on Google Drive, or a venue's own site on Google Sites, can be a competitor's source.** Only the search
  engines' own pages are refused.

## Held by

`packages/api`: `unhandled-rejection.test.ts`, `cut-text.test.ts` (new), `env.test.ts`, `spaces.test.ts`, and on PostgreSQL
`onboarding-postgres.test.ts`, `reference-loadouts-postgres.test.ts`, `competitor-watch-postgres.test.ts`,
`public-enquiry-intake-postgres.test.ts`. `packages/types`: `competitor-watch.test.ts`.

## Checked

- 22 December, on GitHub's runners, joined with the default branch: runs 51062108234 (together with one other finished change) and
  51068796526. 11 of the changed files' cases failed on the code before, all 176 pass on this change, those on PostgreSQL three and five
  times over beside three busy processes; 21 planted faults, all caught; the platform gate, the types suite and lint passed.
- One new case was wrong in the first run: it moved a recorded figure back in time, which the append-only table refuses. It
  marks the page as changed after the figure now, and that is what the second run measured. The API's whole suite passed in the
  first but for that case.

## Not in this change

- An exception thrown outside a promise and never caught still ends the process, as Node does by default.
- The competitor watch and the enquiry funnel keep two lists of listing sites, for two questions.
