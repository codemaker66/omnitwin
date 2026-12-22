# The planner's figures: who stated them

What the planner may say about capacity, rigging, power, escape routes and price,
and to whom. Built from the red-teamed upgrade brief's fix-first items 1 to 3
(16 October 2026): the public planner said 339 standing in a Grand Hall the venue
publishes at 250, called a green "Within WLL" on a 500 kg nobody entered, and
showed a £5,044 "Total estimate" at made-up rates against a published £2,800.

## The rule

A figure appears with who stated it and when, or it does not appear. A fact
nobody recorded reads "Not recorded" with the person to ask. Nothing answers a
structural, electrical, egress or occupancy question with "within", "fits",
"pass", "valid" or "compliant".

## Where it lives

| Piece | Code | What it guarantees |
| --- | --- | --- |
| Published figures | `lib/planner-truth.ts` over `@omnitwin/types` `trades-hall-venue-truth.ts` | Only Trades Hall's own rooms carry its figures (the venue is read by id, not by room name); a room the venue publishes nothing for gets nothing invented. The label is written from `VENUE_TRUTH_STATEMENTS`: "Published guide · Trades Hall · 9 Jul 2026". |
| Layout to published format | `plannerLayoutStyle`, `publishedFormatForStyle` | Round and long tables read as dinner, rows of chairs as theatre, standing poseur tables as the planner's "cocktail" and so the venue's reception figure. Ceremony, cabaret, boardroom and custom layouts have no published figure. |
| Who is staff | `plannerViewerIsVenueStaff` in `lib/planner-truth.ts`, used by `hooks/use-planner-truth.ts` | The planner's existing gate, `canReadInternalEventData` (the venue floor at its own venue, or a platform administrator), narrowed to the venue whose room is open. A client, a planner, a visitor or another venue's team is not staff. |
| Computed counts | `lib/room-capacity.ts`, `lib/layout-capacity.ts` | Floor area ÷ generic spacing is shown to staff only, labelled "Estimate at generic spacing", in the Guests lens and the layout summary. Clients and visitors are counted against the published figure in the Guests lens, the layout summary, the enquiry form and the Share lens's capacity line. |
| Not recorded | `lib/unrecorded-ask.ts`, `components/editor/cockpit/NotRecorded.tsx` | Staff ask the hallkeeper (the mail opens with no recipient: the planner holds no address for him); clients and visitors ask the events team at the venue's published address, or are told who to ask when none is published. The question is drafted; the viewer sends it. |
| Rigging, power, doors, escape routes | `RiggingLensPanel`, `PowerLensPanel`, `FlowLensPanel`, `cockpit-evidence-model.ts` | The point WLL and rating, the supply's breaker, the door positions and the room's maximum start as not recorded. A figure typed in says "Entered here in this plan; not a check"; the only verdict left is "over" the figure entered. While any door was placed mid-wall, the Flow lens shows "Not recorded" with the Ask and no figure at all (travel times, peak density, bottleneck score, conflict counts, queue waits), and the scene and plan inset draw no conflict marker or density patch (`flowFiguresAllowed` in `cockpit-flow-panel-model.ts`); the routes still draw. |
| AV | `AVLensPanel.tsx` over `lib/av-spl.ts` | Speaker rating, coverage angle, listener distance, ambient noise and target start empty and read "Not recorded" with where each comes from. Only figures the person entered are worked through, with no verdict word ("Clear speech" is gone); the panel speaks only when a result is below the ambient or the target entered. |
| Share summary | `buildShareProposalDraft` in `lib/cockpit-share-model.ts` | States what is placed ("8 round tables · 64 chairs"), never the guest count as seating. When the chairs fall short of the guest count on a seated layout it adds "156 seats short of 220 guests", and the panel gives the way forward (place more chairs or lower the count; the events team can advise). |
| Count labels | `lib/count-label.ts` (`countLabel`) | One helper for a number before a noun: "1 issue", "1 seat", "1,200 guests". |
| Lighting rig | `stores/lighting-rig-store.ts` | Starts empty, so no fixture nobody added feeds Costs, Power or Rigging. |
| Costs | `CostsLensPanel.tsx`, `stores/cost-store.ts` | Clients and visitors see "Ask us for a quote" with the plan's numbers in the drafted question, and no price. Staff keep the example scenario, marked as example rates. |
| Tape measure (M) | `components/MeasurementTool.tsx`, `lib/measurement.ts` | Shows and speaks the length ("0.90m") and nothing else: no threshold, and the line, its ends and its label look the same at any length (the line in the T tape's dimension colour). It used to turn red under 1.05 m and say "narrower than the 1.05 m an exit route needs", England's figure; escape widths here are the venue's fire risk assessment's. |
| Egress codes | `types/src/solver/compliance.ts` | England's Approved Document B, the US NFPA 101 and an unverified BS 9999 table are not quoted on any planner surface; the solver's aisle and travel-distance messages name their planning setting, and its fire exit message does not (see Open). The web app holds no escape arithmetic of England's or the US's: `lib/egress.ts`, which nothing had imported since October 2026, was taken out in T-1007 and can still be read in the history. |

## Guards

- `src/__tests__/public-claim-guard.test.ts`, "banned safety verdicts on planner
  surfaces": scans the planner's components and the libraries that write their
  words for a verdict word near a safety subject, a Pass/Within/Fits chip, a
  foreign code citation, or a width, gap, aisle, gangway or way out said to meet,
  pass, suffice for, be clear for or fall short of a need or a minimum ("meets fire
  exit clearance", "Gangway too narrow", "Fire exit: clear"), while the tested
  instructions and pointers to the fire risk assessment pass. The word
  patterns are a net with known misses, not a proof: "Escape route: 0.85 m (min
  1.05 m)", "Exit route width is fine" or "Aisle too tight — fails fire code" pass it, and an
  instruction such as "Leave adequate clearance around the stage" would be
  refused. What the tape shows is held by its rendered case. The tape and its
  library are among the files the guard reads, and a case fails if either
  leaves its roots. A verdict it finds and leaves for the owner is listed by
  file, words and how many times they appear (`OWNERS_TO_RULE`): one more is
  refused as a new verdict, and a case fails if the count changes.
- `components/editor/cockpit/__tests__/banned-verdicts.test.tsx`: renders the
  Rigging, Power, Lighting, Evidence, Guests, Costs, Flow and AV lenses and the
  layout summary for a visitor, a client and staff, on an empty floor, under and
  over the published figure, and with figures typed in; none may show a verdict
  word. The Flow lens (the real engine's output for doors placed mid-wall) and
  the AV lens with nothing entered may show no figure that only an assumed input
  could produce: no density, queue, bottleneck, agent or attention count, no
  speech level or "Clear speech".

## Open

- A published rate is shown to clients only with its year, source, VAT and every
  compulsory charge. The venue's published wedding rates do not record VAT or
  compulsory charges, so the Costs lens shows none yet.
- The venue's own provenance calls its capacities a planning guide; the venue
  should re-confirm them.
- Outside the planner: the Event Architect page shows "Pass" statuses and a
  bottleneck percentage, and the Trades Hall visual page shows a bottleneck
  score.
- The shared layout solver (`types/src/solver/`, called by neither the web nor
  the API) keeps furniture 1.05 m from a fire exit by default (England's figure)
  and words a breach "below minimum clearance 1.1m" (the figure to one decimal
  place), where its aisle and travel-distance checks name their planning
  setting. The claim guard leaves those words for the owner to rule on.
