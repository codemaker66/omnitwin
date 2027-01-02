# T-NNN: Small things on three staff screens

**State:** built and tested on its own branch; not reviewed by somebody else yet, not live.

What changes for the people who use the pages:

- **The setup sheet adds up.** Where the same table stands in more than one part of the room, or tables of one kind
  seat different numbers, the stage's list begins with the sums: "11× 6ft Round Table", "118 chairs at the tables".
  They are the whole part's, whatever is searched for or ticked, and the same sums as on the printed sheet. Where the
  venue has changed how many tables are set, the chairs are still the plan's, and the line says "as approved". Nothing
  is said where each line is a sum by itself (`sheetInAll` in `packages/types/src/sheet-brief.ts`).
- **A proposal that is with its client says that nothing is due yet.** "Not accepted yet, so no deposit has been asked
  for here and no agreement signed." Only where its history has been read and holds no earlier acceptance: after one,
  both can be on record.
- **The event day's three task buttons say which one holds.** Start, Done or Block is marked, for the eye and for a
  screen reader. Nothing moves. A finger has 44 px on each (42 before), and 34 on the brand's name (22 before).

What is left: a hallkeeper still ticks in two places, the setup sheet and the event day's tasks. One shared list of
setup work is a change of how the two pages work, and the owner's to decide.

Tests: `sheet-brief`, `HallkeeperWorkspace`, `proposals-desk-format`, `ProposalsDesk.steps`, `EventDayOpsPage`.
