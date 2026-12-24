// take-out.mjs list | <n>: takes one mend out of its page. The words must be there exactly once, or nothing is written.
import { readFileSync, writeFileSync } from "node:fs";
const effect = (page, test, name, first) => ({ page, test, name, mended: `  useLayoutEffect(() => {\n${first}`, before: `  useEffect(() => {\n${first}` });
const LINKS = "src/components/editor/VisitorPlanLinkActions.tsx";
const LINKS_TEST = "src/components/editor/__tests__/VisitorPlanLinkActions.test.tsx";
const MENDS = [
  { page: "src/components/events/ClientRequests.tsx", test: "src/pages/__tests__/ClientEventPage.requests.test.tsx", name: "the event goes with its sentence",
    mended: "  useLayoutEffect(() => { if (closed) onWithdrawn?.(); }", before: "  useEffect(() => { if (closed) onWithdrawn?.(); }" },
  effect("src/pages/ProposalPage.tsx", "src/__tests__/ProposalPage.test.tsx", "the proposal's quick second try", '    if (state.kind === "loading") return;\n'),
  effect("src/components/guest-list/BulkPhotoMatch.tsx", "src/components/guest-list/__tests__/BulkPhotoMatch.test.tsx", "Done as the run ends", "    if (outcome !== null)"),
  effect("src/pages/hallkeeper/DayBoardSuppliers.tsx", "src/pages/hallkeeper/__tests__/DayBoardSuppliers.test.tsx", "Change once it is saved", "    const target = focusTarget.current;\n"),
  effect("src/pages/hallkeeper/DayBoardSuppliers.tsx", "src/pages/hallkeeper/lib/__tests__/use-supplier-arrivals.test.tsx", "the form that goes with a word", "    if (lost === null) return;\n"),
  effect(LINKS, LINKS_TEST, "Copy once the link is copied", "    if (making) {\n"),
  effect(LINKS, LINKS_TEST, "Stop as the list is loaded", '    if (listPhase !== "ready"'),
  effect(LINKS, LINKS_TEST, "what happened, once a stop is answered", "    if (stopNote === null) {\n"),
  { page: "src/components/editor/cockpit/RoomLayoutTimelineDock.tsx", test: "src/components/editor/cockpit/__tests__/CockpitBottom.test.tsx", name: "the phase the stage shows",
    mended: "stage.transition?.toFrame ?? stage.activeFrame ?? frame", before: "stage.transition?.toFrame ?? frame" },
];
if (process.argv[2] === "list") { console.log(MENDS.map((_, n) => n).join(" ")); process.exit(0); }
const { page, test, name, mended, before } = MENDS[Number(process.argv[2])];
const words = readFileSync(page, "utf8");
if (words.split(mended).length !== 2) { console.error(`NOT ONCE in ${page}: ${mended}`); process.exit(2); }
writeFileSync(page, words.replace(mended, before));
console.log(`${page}|${test}|${name}`);
