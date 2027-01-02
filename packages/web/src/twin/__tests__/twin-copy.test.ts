import { describe, expect, it } from "vitest";
import * as copy from "../twin-copy.js";

// The claim guard sweeps allTwinCopy() (TwinPage.test.tsx), so a line that is
// not on that list is checked by nobody. Several were missing, and taking the
// phone's first hint off it broke no test.

const VENUE = "Trades Hall Glasgow";
/** What each function of the module can say, by example. */
const EXAMPLES: Readonly<Record<string, readonly (string | null)[]>> = {
  twinOpeningViewLine: [copy.twinOpeningViewLine(null), copy.twinOpeningViewLine("Grand Hall")],
  twinStageLine: [copy.twinStageLine(1), copy.twinStageLine(149)],
  whereStanding: [copy.whereStanding("scan_000"), copy.whereStanding("scan_046")],
  twinNodeLabel: [copy.twinNodeLabel("scan_000", VENUE), copy.twinNodeLabel("scan_046", VENUE)],
  twinNodeLabelVenue: [copy.twinNodeLabelVenue(VENUE)],
  twinViewerLabel: [copy.twinViewerLabel(VENUE)],
  twinViewpointAnnouncement: [copy.twinViewpointAnnouncement("scan_000"), copy.twinViewpointAnnouncement("scan_046")],
  twinEnquireAria: [copy.twinEnquireAria(VENUE)],
  twinEnquireTitle: [copy.twinEnquireTitle(VENUE)],
  twinEnquireSuccessBody: [copy.twinEnquireSuccessBody(VENUE)],
};

describe("the list of the tour's words", () => {
  const { allTwinCopy, ...said } = copy;

  it.each(Object.entries(said))("holds what %s says", (name, value) => {
    const lines = typeof value === "string" ? [value] : EXAMPLES[name];
    if (lines === undefined) throw new Error(`${name} is new: add an example of what it says here, and to allTwinCopy()`);
    for (const line of lines) expect(allTwinCopy()).toContain(line);
  });
});
