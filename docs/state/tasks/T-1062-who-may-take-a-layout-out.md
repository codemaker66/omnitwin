# T-1062: one address for a layout's stored sheet, and who may take a layout out

- Status: in review, in the pull request that adds this file. What its checks said is in that pull request's description.
- Impact: 2. Effort: half a day. Dependencies: none.
- Source: the inventory of the API's addresses made for the new planner ([studio-parity.md](../../engineering/studio-parity.md)).

## What has changed

- **`GET /configurations/:configId/snapshot/:version` is taken out.** No screen, script or test used it, and neither did the web app's own function for it, which goes too. A layout's stored sheet is read by one address, `/snapshot/latest`.
- **`DELETE /configurations/:id` goes by one rule, in one transaction** (`services/layout-removal.ts`). No screen calls it yet; it is how the venue closes a client's door to an event.
  - Whoever made a layout may take it out while it is theirs alone: its review does not hold it, and no event of the venue uses it.
  - The venue's office (staff, managers, admins) may take out any layout of the venue, one that an event uses too.
  - The review lock holds here as it holds every other write to a layout. While the venue is judging a layout or has approved it, only the venue's own admin can take it out.
  - It is still a soft delete: the row stays, and every read passes it over.
- **Each removal writes one line in the audit log,** with who did it, the state its review was in and whether an event used it. The line and the removal are stored together or not at all.

## Decisions

- **An event uses a layout** when it is linked to it or has it among its candidates.
- **The venue's admin may take out an approved layout.** Taking the plan out is the only way to close a client's door to an event, and near its day an event has an approved plan.
- **The layout's row is held `FOR UPDATE`,** so that an event being tied to the layout at that moment is waited for and seen. Its foreign key would pass a weaker hold.

## How it is held

- `layout-removal-postgres.test.ts`, new and in the platform gate: ten people at every kind of layout, every state of a review, two presses at once, a line that cannot be written, and two races against a writer that holds the row.
- `routes-inventory.test.ts`: a stored sheet has one address.

## Going live, and back

It can go live at any time and be taken back at any time. There is no migration.

## Open

- When a screen offers this, it has to say each refusal in its own words: `LAYOUT_HAS_EVENT`, `CONFIG_LOCKED` and `RETRY`.
