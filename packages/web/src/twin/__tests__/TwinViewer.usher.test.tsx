import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Children, isValidElement, type ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { TwinManifestSchema } from "@omnitwin/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TravelControlsProps } from "../TravelControls.js";
import { TWIN_FIXTURE_MANIFEST_NO_MESH } from "../__fixtures__/twin-fixture.js";

// ---------------------------------------------------------------------------
// A room picked in the Rooms panel while the walk is gliding is reached, on
// the page itself (T-1005). What the ride is made of is planUsherRide's and
// tested there; that the page tells it where the glide in flight lands is
// tested here. The canvas is not drawn: its travel controls are read off it,
// and a step taken with them. requestAnimationFrame is a hand-cranked queue,
// as in twin-url-writes.test.tsx.
// ---------------------------------------------------------------------------

const canvas = vi.hoisted(() => ({ travel: null as TravelControlsProps | null }));

vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children?: ReactNode }) => {
    const inspect = (nodes: ReactNode): void => {
      Children.forEach(nodes, (node) => {
        if (!isValidElement(node)) return;
        if (typeof node.type === "function" && node.type.name === "TravelControls") canvas.travel = node.props as TravelControlsProps;
        else inspect((node.props as { children?: ReactNode }).children);
      });
    };
    inspect(children);
    return <div data-testid="canvas" />;
  },
  useFrame: (): void => undefined,
  useThree: (): undefined => undefined,
}));
vi.mock("@react-three/drei", () => ({
  OrbitControls: (): null => null,
  useGLTF: vi.fn(() => ({ scene: {} })),
}));
vi.mock("three/examples/jsm/libs/meshopt_decoder.module.js", () => ({
  MeshoptDecoder: { ready: Promise.resolve(), supported: true },
}));

const { TwinViewer } = await import("../TwinViewer.js");

/** The Reception Room's viewpoint, then two along the landing in a line from it. */
const RECEPTION = "scan_126";
const LANDING = "scan_010";
const FAR_END = "scan_011";
const viewpoint = (id: string, index: number): unknown => ({
  id, index, pose: { q: [1, 0, 0, 0], t: [index * 2.5, 0, 1.5] }, floor: 0, roomSlug: null,
});
const MANIFEST = TwinManifestSchema.parse({
  ...TWIN_FIXTURE_MANIFEST_NO_MESH,
  capture: { ...TWIN_FIXTURE_MANIFEST_NO_MESH.capture, scanCount: 3 },
  entryNodeId: LANDING,
  nodes: [viewpoint(RECEPTION, 0), viewpoint(LANDING, 1), viewpoint(FAR_END, 2)],
  edges: [{ a: RECEPTION, b: LANDING, distanceM: 2.5 }, { a: LANDING, b: FAR_END, distanceM: 2.5 }],
});

function Address(): ReactNode {
  return <p data-testid="address">{useLocation().search}</p>;
}

let clock = 0;
let lastId = 0;
const frames = new Map<number, FrameRequestCallback>();
function flushFrames(count: number): void {
  for (let frame = 0; frame < count; frame += 1) {
    clock += 16;
    const due = [...frames.values()];
    frames.clear();
    act(() => { for (const callback of due) callback(clock); });
  }
}
function controls(): TravelControlsProps {
  if (canvas.travel === null) throw new Error("The walk is not on the page.");
  return canvas.travel;
}
const address = (): string | null => screen.getByTestId("address").textContent;

beforeEach(() => {
  canvas.travel = null;
  clock = 0;
  frames.clear();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
    lastId += 1;
    frames.set(lastId, callback);
    return lastId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number): void => { frames.delete(id); });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("a room picked in the Rooms panel", () => {
  const mount = (): void => {
    render(<MemoryRouter initialEntries={[`/twin?node=${LANDING}`]}>
      <TwinViewer manifest={MANIFEST} assetBase="/twin/test" />
      <Address />
    </MemoryRouter>);
  };
  const pickTheReceptionRoom = (): void => {
    fireEvent.click(screen.getByRole("button", { name: /rooms/iu }));
    fireEvent.click(screen.getByRole("button", { name: /Reception Room/u }));
  };

  it("is reached from a glide that was on its way elsewhere, by way of where that glide lands", () => {
    mount();
    act(() => { controls().onTravel(FAR_END); });
    flushFrames(3);
    expect(controls().hopping).toBe(true);
    pickTheReceptionRoom();
    flushFrames(600);
    expect(controls().hopping).toBe(false);
    expect(address()).toBe(`?node=${RECEPTION}`);
  });

  it("is reached from where the visitor stands, at rest", () => {
    mount();
    pickTheReceptionRoom();
    flushFrames(300);
    expect(address()).toBe(`?node=${RECEPTION}`);
  });
});
