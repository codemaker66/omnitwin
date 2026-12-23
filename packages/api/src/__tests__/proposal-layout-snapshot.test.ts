import { describe, expect, it } from "vitest";
import { MAX_PROPOSAL_LAYOUT_ITEMS, MAX_PROPOSAL_ROOM_OUTLINE_POINTS, ProposalLayoutSnapshotSchema, TRADES_HALL_ROOM_FLOORS, type FloorPlanPoint } from "@omnitwin/types";
import {
  buildProposalLayoutSnapshot,
  roomSizeWithheldFor,
  type SnapshotAssetDims,
  type SnapshotPlacedObject,
} from "../services/proposal-layout-snapshot.js";

// A 20m × 10m room whose origin is offset (minX=5, minZ=2) so the relative-
// coordinate projection is exercised, not just the easy 0-origin case.
const OFFSET_ROOM: readonly FloorPlanPoint[] = [
  { x: 5, y: 2 },
  { x: 25, y: 2 },
  { x: 25, y: 12 },
  { x: 5, y: 12 },
];

const ROUND_TABLE = "asset-round";
const TRESTLE = "asset-trestle";
const CHAIR = "asset-chair";
const STAGE = "asset-stage";

const ASSETS = new Map<string, SnapshotAssetDims>([
  [ROUND_TABLE, { widthM: 1.8, depthM: 1.8, category: "table", name: "6ft Round Table" }],
  [TRESTLE, { widthM: 1.83, depthM: 0.76, category: "table", name: "6ft Trestle" }],
  [CHAIR, { widthM: 0.45, depthM: 0.45, category: "chair", name: "Banquet Chair" }],
  [STAGE, { widthM: 2, depthM: 1, category: "stage", name: "Stage Deck" }],
]);

function placed(overrides: Partial<SnapshotPlacedObject> & { assetDefinitionId: string }): SnapshotPlacedObject {
  return { positionX: 7, positionZ: 4, rotationY: 0, scale: 1, ...overrides };
}

describe("buildProposalLayoutSnapshot", () => {
  it("returns null for a degenerate outline", () => {
    expect(buildProposalLayoutSnapshot([{ x: 0, y: 0 }, { x: 1, y: 1 }], [], ASSETS)).toBeNull();
  });

  it("returns null when there are no renderable items", () => {
    expect(buildProposalLayoutSnapshot(OFFSET_ROOM, [], ASSETS)).toBeNull();
    expect(
      buildProposalLayoutSnapshot(OFFSET_ROOM, [placed({ assetDefinitionId: "unknown" })], ASSETS),
    ).toBeNull();
  });

  it("derives room dimensions from the outline bounding box", () => {
    const snapshot = buildProposalLayoutSnapshot(OFFSET_ROOM, [placed({ assetDefinitionId: ROUND_TABLE })], ASSETS);
    expect(snapshot).not.toBeNull();
    expect(snapshot?.roomWidthM).toBe(20);
    expect(snapshot?.roomLengthM).toBe(10);
  });

  it("keeps the room's own corners, measured from the room's origin, so that a room that is not a box is drawn as it is", () => {
    const withAnAlcove: readonly FloorPlanPoint[] = [
      { x: 5, y: 2 }, { x: 25, y: 2 }, { x: 25, y: 12 }, { x: 12, y: 12 }, { x: 12, y: 9 }, { x: 5, y: 9 },
    ];
    const snapshot = buildProposalLayoutSnapshot(withAnAlcove, [placed({ assetDefinitionId: ROUND_TABLE })], ASSETS);
    expect([snapshot?.roomWidthM, snapshot?.roomLengthM]).toEqual([20, 10]);
    expect(snapshot?.outline).toEqual([
      { xM: 0, zM: 0 }, { xM: 20, zM: 0 }, { xM: 20, zM: 10 }, { xM: 7, zM: 10 }, { xM: 7, zM: 7 }, { xM: 0, zM: 7 },
    ]);
    expect(ProposalLayoutSnapshotSchema.safeParse(snapshot).success).toBe(true);
  });

  it("draws a room of more corners than a version holds as its box, rather than dropping the drawing", () => {
    const round = Array.from({ length: MAX_PROPOSAL_ROOM_OUTLINE_POINTS + 1 }, (_, at): FloorPlanPoint => {
      const angle = (at / (MAX_PROPOSAL_ROOM_OUTLINE_POINTS + 1)) * 2 * Math.PI;
      return { x: 10 + 10 * Math.cos(angle), y: 10 + 10 * Math.sin(angle) };
    });
    const snapshot = buildProposalLayoutSnapshot(round, [placed({ assetDefinitionId: CHAIR })], ASSETS);
    expect(snapshot?.items).toHaveLength(1);
    expect(snapshot !== null && "outline" in snapshot).toBe(false);
    expect(buildProposalLayoutSnapshot(round.slice(1), [placed({ assetDefinitionId: CHAIR })], ASSETS)?.outline).toHaveLength(MAX_PROPOSAL_ROOM_OUTLINE_POINTS);
  });

  it("counts the pieces past the most a drawing holds, and only those that could have been drawn", () => {
    const chairs = (n: number): SnapshotPlacedObject[] => Array.from({ length: n }, () => placed({ assetDefinitionId: CHAIR }));
    const under = buildProposalLayoutSnapshot(OFFSET_ROOM, chairs(MAX_PROPOSAL_LAYOUT_ITEMS - 1), ASSETS);
    expect(under !== null && "itemsOmitted" in under).toBe(false);
    expect(buildProposalLayoutSnapshot(OFFSET_ROOM, chairs(MAX_PROPOSAL_LAYOUT_ITEMS), ASSETS)?.itemsOmitted).toBe(0);
    const over = buildProposalLayoutSnapshot(
      OFFSET_ROOM, [...chairs(MAX_PROPOSAL_LAYOUT_ITEMS), placed({ assetDefinitionId: "unknown" }), ...chairs(37)], ASSETS,
    );
    expect(over?.items).toHaveLength(MAX_PROPOSAL_LAYOUT_ITEMS);
    expect(over?.itemsOmitted).toBe(37);
    expect(ProposalLayoutSnapshotSchema.safeParse(over).success).toBe(true);
  });

  it("projects positions relative to the room origin", () => {
    const snapshot = buildProposalLayoutSnapshot(
      OFFSET_ROOM,
      [placed({ assetDefinitionId: ROUND_TABLE, positionX: 7, positionZ: 4 })],
      ASSETS,
    );
    const item = snapshot?.items[0];
    expect(item?.xM).toBeCloseTo(2); // 7 - minX(5)
    expect(item?.zM).toBeCloseTo(2); // 4 - minZ(2)
  });

  it("infers round tables as circles and everything else as rectangles", () => {
    const snapshot = buildProposalLayoutSnapshot(
      OFFSET_ROOM,
      [
        placed({ assetDefinitionId: ROUND_TABLE }),
        placed({ assetDefinitionId: TRESTLE }),
        placed({ assetDefinitionId: CHAIR }),
        placed({ assetDefinitionId: STAGE }),
      ],
      ASSETS,
    );
    expect(snapshot?.items.map((i) => [i.kind, i.shape])).toEqual([
      ["table", "round"],
      ["table", "rect"],
      ["chair", "rect"],
      ["stage", "rect"],
    ]);
  });

  it("applies the placed-object scale to the footprint and converts rotation to degrees", () => {
    const snapshot = buildProposalLayoutSnapshot(
      OFFSET_ROOM,
      [placed({ assetDefinitionId: ROUND_TABLE, scale: 2, rotationY: Math.PI })],
      ASSETS,
    );
    const item = snapshot?.items[0];
    expect(item?.widthM).toBeCloseTo(3.6); // 1.8 × 2
    expect(item?.depthM).toBeCloseTo(3.6);
    expect(item?.rotationDeg).toBeCloseTo(180);
  });

  it("clamps out-of-bounds positions into the room and treats non-positive scale as 1", () => {
    const snapshot = buildProposalLayoutSnapshot(
      OFFSET_ROOM,
      [placed({ assetDefinitionId: CHAIR, positionX: 100, positionZ: -100, scale: 0 })],
      ASSETS,
    );
    const item = snapshot?.items[0];
    expect(item?.xM).toBe(20); // clamped to roomWidthM
    expect(item?.zM).toBe(0); // clamped from negative
    expect(item?.widthM).toBeCloseTo(0.45); // scale 0 → 1
  });

  it("produces a schema-valid snapshot with origin-relative non-negative coords", () => {
    const snapshot = buildProposalLayoutSnapshot(
      OFFSET_ROOM,
      [placed({ assetDefinitionId: ROUND_TABLE }), placed({ assetDefinitionId: CHAIR })],
      ASSETS,
    );
    expect(snapshot).not.toBeNull();
    for (const item of snapshot?.items ?? []) {
      expect(item.xM).toBeGreaterThanOrEqual(0);
      expect(item.zM).toBeGreaterThanOrEqual(0);
      expect(item.xM).toBeLessThanOrEqual(snapshot?.roomWidthM ?? 0);
      expect(item.zM).toBeLessThanOrEqual(snapshot?.roomLengthM ?? 0);
    }
  });
});

// Blake's decision of 5 December 2026: a new proposal version gives no size for the Trades Hall Reception Room
// (his rule of 24 November: no Reception Room size until the venue confirms one). The other rooms keep theirs, and
// versions already saved keep what they say.
describe("a new version's room size, withheld for the Trades Hall Reception Room", () => {
  it("withholds it only for Trades Hall's room whose published size is withheld, by venue and room slug", () => {
    expect(roomSizeWithheldFor("trades-hall-glasgow", "reception-room")).toBe(true);
    for (const room of ["saloon", "robert-adam-room", "grand-hall", "north-gallery", "constructor", "__proto__"]) {
      expect(roomSizeWithheldFor("trades-hall-glasgow", room), room).toBe(false);
    }
    // Another venue's room of the same slug, and the asset namespace of the same constant name.
    expect(roomSizeWithheldFor("another-venue", "reception-room")).toBe(false);
    expect(roomSizeWithheldFor("trades-hall", "reception-room")).toBe(false);
  });

  it("marks the snapshot of a withheld room and keeps its drawing; marks no other", () => {
    const reception = TRADES_HALL_ROOM_FLOORS["reception-room"].outline;
    const objects = [placed({ assetDefinitionId: ROUND_TABLE, positionX: 0, positionZ: 0 })];
    const withheld = buildProposalLayoutSnapshot(reception, objects, ASSETS, { roomSizeWithheld: true });
    const stated = buildProposalLayoutSnapshot(reception, objects, ASSETS);
    expect(withheld?.roomSizeWithheld).toBe(true);
    expect(stated).not.toHaveProperty("roomSizeWithheld");
    // The same drawing: only the flag differs.
    expect({ ...withheld, roomSizeWithheld: undefined }).toEqual({ ...stated, roomSizeWithheld: undefined });
    expect(ProposalLayoutSnapshotSchema.parse(withheld)).toEqual(withheld);
    // A version saved before the flag existed still parses as it was.
    expect(ProposalLayoutSnapshotSchema.parse(stated)).toEqual(stated);
  });
});
