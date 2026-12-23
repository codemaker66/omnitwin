import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../../api/configurations.js";
import { placedObjectToEditor, useEditorStore } from "../editor-store.js";

// A piece's chair style and centerpiece ride in every recorded gesture that
// adds or removes the piece, so a cut that splits an emoji would put half of
// one in the change record, which PostgreSQL cannot store.

function wire(metadata: PlacedObject["metadata"]): PlacedObject {
  return {
    id: "00000000-0000-4000-8000-0000000000e1",
    configurationId: "00000000-0000-4000-8000-0000000000e2",
    assetDefinitionId: "7f1fb7a2-5210-57b1-9108-11255c059520",
    positionX: "1.5", positionY: "0", positionZ: "-2.25",
    rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0,
    metadata,
  };
}

describe("a piece read from the server keeps whole characters", () => {
  it("cuts a long chair style and centerpiece without leaving half of an emoji", () => {
    const piece = placedObjectToEditor(wire({
      chairStyle: `${"c".repeat(39)}\u{1FA91} gold`,
      centerpiece: `${"f".repeat(79)}\u{1F490} tall`,
    }));
    expect(piece.chairStyle).toBe("c".repeat(39));
    expect(piece.centerpiece).toBe("f".repeat(79));
  });
});

describe("a piece dressed in the planner keeps whole characters", () => {
  it("cuts a typed chair style and centerpiece without leaving half of an emoji", () => {
    useEditorStore.getState().reset();
    const piece = placedObjectToEditor(wire({}));
    useEditorStore.setState({ objects: [piece] });
    useEditorStore.getState().setObjectDressing(piece.id, {
      chairStyle: `${"c".repeat(39)}\u{1FA91} gold`,
      centerpiece: `${"f".repeat(79)}\u{1F490} tall`,
    });
    const dressed = useEditorStore.getState().objects[0];
    expect(dressed?.chairStyle).toBe("c".repeat(39));
    expect(dressed?.centerpiece).toBe("f".repeat(79));
  });
});
