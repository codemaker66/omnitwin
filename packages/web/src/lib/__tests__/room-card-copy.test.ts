import { describe, expect, it } from "vitest";
import { roomSplatBundle } from "../../data/room-splat-bundles.js";
import { footprint, stateLine } from "../room-card-copy.js";

// The front door's card copy, as data. Alignment confidence (can the mesh
// frame be trusted) and walkability (can the walk box hold a visitor) are
// orthogonal, so the state line is pinned here rather than left to
// whatever today's manifest happens to contain.
function bundle(slug: string) {
  const found = roomSplatBundle(slug);
  if (found === null) throw new Error(`fixture room missing: ${slug}`);
  return found;
}

describe("room card copy", () => {
  // T-616 / gate line 3: these two used to pin the WORDS "alignment in review",
  // "not yet walkable" and "Dimensions under review" — our vocabulary for our
  // problems, printed to a couple looking for a wedding venue. The guarantee
  // they were written to protect is asked of the page: an unmeasured room prints
  // no dimensions (RoomsHomePage.test.tsx), nor does a closed one
  // (splat-access.test.tsx). Only the reader-facing string changed, so the
  // withholding stays pinned and the jargon does not.
  it("says that a room is closed, even when its mesh alignment is confident", () => {
    const reception = bundle("reception-room");
    const state = stateLine(reception, false);
    // A closed room still says so — in words a visitor owns.
    expect(state).not.toBeNull();
    expect(state).not.toMatch(/alignment|walkable|scan/iu);
  });

  it("says nothing of a walkable room whose scan did not measure cleanly", () => {
    const saloon = bundle("saloon");
    expect(saloon.alignmentConfidence).toBe("review");
    // No caption of ours explaining why: the absence is the whole message.
    expect(stateLine(saloon, true)).toBeNull();
  });

  it("has nothing to add for a room that is confident and walkable", () => {
    expect(stateLine(bundle("deacon-conveners-room"), true)).toBeNull();
  });

  it("prints the footprint as width by depth by height in metres", () => {
    const [width, height, depth] = bundle("reception-room").extentM;
    expect(footprint(bundle("reception-room")))
      .toBe(`${width.toFixed(1)} × ${depth.toFixed(1)} × ${height.toFixed(1)} m`);
  });
});
