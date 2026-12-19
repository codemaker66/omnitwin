import { describe, expect, it } from "vitest";
import { z } from "zod";
import { placedObjectToEditor, type EditorObject } from "../../stores/editor-store.js";
import { nameBasedUuid } from "../name-based-uuid.js";
import { DERIVED_REPLACEMENTS, replacedIn, replacementIdentity, replacementsOf } from "../unheard-save.js";

// ---------------------------------------------------------------------------
// The identity a piece takes when another layout has taken its own: made from
// the refused one and the layout, the same on every page of every release, so
// that two people who bring one removed piece back store it once. The values
// are fixed for good. The store's use of them is in
// layout-live/__tests__/piece-identity.test.ts.
// ---------------------------------------------------------------------------

const TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const LAYOUT = "00000000-0000-4000-8000-00000000c0f1";
const ANOTHER_LAYOUT = "00000000-0000-4000-8000-00000000c0f2";
const FIRST = "00000000-0000-4000-8000-000000000001";
const SECOND = "00000000-0000-4000-8000-000000000002";
const MINE = "00000000-0000-4000-8000-0000000000e1";
const ALSO_MINE = "00000000-0000-4000-8000-0000000000e2";
const THEIRS = "00000000-0000-4000-8000-000000000777";

function piece(id: string, positionX: number): EditorObject {
  return placedObjectToEditor({
    id, configurationId: "c", assetDefinitionId: TABLE,
    positionX: positionX.toFixed(3), positionY: "0.000", positionZ: "1.000",
    rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: 0, metadata: null,
  });
}

describe("the identity a piece takes when another layout has taken its own", () => {
  it("is this fixed one, made from the refused identity and the layout, in every release", () => {
    expect(replacementIdentity(SECOND, LAYOUT)).toBe("f88201af-c3fd-5487-986f-3a31352024f4");
    expect(replacementsOf(SECOND, LAYOUT)).toEqual(["f88201af-c3fd-5487-986f-3a31352024f4", "5e950f6b-519f-52fc-bc94-856dba0c5cd0"]);
    expect(replacementsOf(SECOND, LAYOUT)).toHaveLength(DERIVED_REPLACEMENTS);
  });

  it("is the name-based UUID of the layout and the refused identity, in the namespace named for it in the catalogue's", () => {
    const namespace = nameBasedUuid("43033bd6-17fd-599e-b305-0bd60dec57f0", "piece-identity-replacement");
    expect(replacementIdentity(MINE, LAYOUT)).toBe(nameBasedUuid(namespace, `${LAYOUT}:${MINE}`));
  });

  it("is another in another layout, the same whatever the case of the names, and one the schemas take", () => {
    expect(replacementIdentity(SECOND, ANOTHER_LAYOUT)).toBe("d3e38c39-fd00-5b97-b3ef-987d863dfd41");
    expect(replacementIdentity(SECOND.toUpperCase(), LAYOUT.toUpperCase())).toBe(replacementIdentity(SECOND, LAYOUT));
    expect(z.uuid().safeParse(replacementIdentity(MINE, LAYOUT)).success).toBe(true);
  });

  it("never comes back to an earlier one, nor to the refused one", () => {
    const chain = [MINE, ...replacementsOf(MINE, LAYOUT)];
    expect(new Set(chain).size).toBe(chain.length);
  });

  it("is followed in a copy that holds a piece's replacement and not its identity, and only then", () => {
    const identities = new Map([["local-1", SECOND], ["local-2", MINE], ["local-3", ALSO_MINE]]);
    const second = replacementsOf(MINE, LAYOUT)[1] ?? "";
    const copy = [piece(FIRST, 1), piece(replacementIdentity(SECOND, LAYOUT), 2), piece(MINE, 6), piece(second, 6), piece(THEIRS, 8)];
    expect(new Map(replacedIn(copy, identities, LAYOUT))).toEqual(new Map([["local-1", replacementIdentity(SECOND, LAYOUT)]]));
    expect(new Map(replacedIn([piece(second, 6)], identities, LAYOUT))).toEqual(new Map([["local-2", second]]));
    expect(replacedIn([piece(FIRST, 1)], identities, ANOTHER_LAYOUT).size).toBe(0);
  });
});
