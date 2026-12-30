import { describe, it, expect, vi } from "vitest";

// ---------------------------------------------------------------------------
// RoomMesh component tests
// ---------------------------------------------------------------------------

// Mock R3F
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children: unknown }) => children,
  useThree: () => ({
    gl: {},
    scene: {},
    camera: {},
    invalidate: vi.fn(),
    size: { width: 1440, height: 900 },
  }),
  useFrame: vi.fn(),
}));

vi.mock("@react-three/drei", () => ({
  OrbitControls: () => null,
}));

// Mock SectionPlane exports
vi.mock("../components/SectionPlane.js", () => ({
  sectionClipPlanes: [],
  noClipPlanes: [],
}));

describe("RoomMesh", () => {
  it("keeps the Grand Hall ornament layer out of mobile and tablet planner budgets", async () => {
    const { shouldRenderGrandHallOrnaments } = await import("../components/editor/RoomMesh.js");
    expect(shouldRenderGrandHallOrnaments({ isGrandHall: true, viewportWidth: 390 })).toBe(false);
    expect(shouldRenderGrandHallOrnaments({ isGrandHall: true, viewportWidth: 768 })).toBe(false);
    expect(shouldRenderGrandHallOrnaments({ isGrandHall: true, viewportWidth: 1440 })).toBe(true);
    expect(shouldRenderGrandHallOrnaments({ isGrandHall: false, viewportWidth: 1440 })).toBe(false);
  });

  it("uses the lean room shell for mobile and tablet planner canvases", async () => {
    const { shouldUseLeanPlannerRoomShell } = await import("../components/editor/RoomMesh.js");
    expect(shouldUseLeanPlannerRoomShell(390)).toBe(true);
    expect(shouldUseLeanPlannerRoomShell(768)).toBe(true);
    expect(shouldUseLeanPlannerRoomShell(1024)).toBe(true);
    expect(shouldUseLeanPlannerRoomShell(1440)).toBe(false);
  });

  it("allows route-level detail to force the lean or detailed shell", async () => {
    const { shouldUseRoomMeshLeanShell } = await import("../components/editor/RoomMesh.js");
    expect(shouldUseRoomMeshLeanShell("lean", 1440)).toBe(true);
    expect(shouldUseRoomMeshLeanShell("detailed", 390)).toBe(false);
    expect(shouldUseRoomMeshLeanShell("auto", 390)).toBe(true);
    expect(shouldUseRoomMeshLeanShell("auto", 1440)).toBe(false);
  });

  // RoomMesh.shell.test.tsx reads what is drawn, and the dome starts hidden: a dome in the lean shell is asked for here.
  it("builds no dome in the lean shell", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const source = await fs.readFile(path.resolve("src/components/editor/RoomMesh.tsx"), "utf-8");
    const lean = source.split('<RoomShellLayer name="room-mesh-lean-shell"')[1]?.split("</RoomShellLayer>")[0];
    expect(lean).toContain("<LeanWall");
    expect(lean).not.toContain("GrandHallDome");
  });
});
