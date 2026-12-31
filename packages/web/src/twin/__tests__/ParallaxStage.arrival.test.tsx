import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { Group, Texture } from "three";
import { TwinManifestSchema } from "@omnitwin/types";
import type { ParallaxStageProps } from "../ParallaxStage.js";
import { TWIN_FIXTURE_MANIFEST_EQUIRECT } from "../__fixtures__/twin-fixture.js";

/** The view they leave has its picture from the moment this holds one. */
const picture = vi.hoisted(() => ({ here: null as unknown }));
vi.mock("@react-three/fiber", () => ({
  useThree: (pick: (state: unknown) => unknown): unknown => pick({ gl: {}, invalidate: (): void => undefined }),
}));
vi.mock("@react-three/drei", () => ({ useGLTF: (): unknown => ({ scene: new Group() }) }));
vi.mock("../texture-residency.js", () => ({
  ensureTextureResident: (): void => undefined,
  isTextureResident: (): boolean => true,
  whenTextureResident: (): (() => void) => () => undefined,
}));
vi.mock("../useEquirectTexture.js", () => ({
  isEquirectBaseWarm: (): boolean => false,
  retainEquirectTexture: (): (() => void) => () => undefined,
  useEquirectTexture: (): unknown => ({ texture: picture.here, lod: picture.here === null ? 0 : 512, settled: false }),
}));
const { ParallaxStage } = await import("../ParallaxStage.js");

const [FROM, TO] = TwinManifestSchema.parse(TWIN_FIXTURE_MANIFEST_EQUIRECT).nodes;
let visible: boolean | undefined;
/** Puts up what the stage puts up, and notes whether it shows. */
function Look(props: ParallaxStageProps): ReactElement {
  const group = ParallaxStage(props) as ReactElement<{ readonly visible: boolean; readonly children: ReactNode }>;
  visible = group.props.visible;
  return <>{group.props.children}</>;
}

afterEach(cleanup);

describe("the building's model, when it lands in the middle of a step", () => {
  it("shows only once the view they leave has its picture on it", () => {
    if (FROM === undefined || TO === undefined) throw new Error("the fixture has two viewpoints");
    const at = (progress: number): ReactElement =>
      <Look meshUrl="/dollhouse.glb" assetBase="/twin" currentNode={FROM} targetNode={TO} progress={progress} />;
    const { rerender } = render(at(0.4));
    expect(visible).toBe(false);
    picture.here = new Texture();
    act(() => { rerender(at(0.5)); });
    act(() => { rerender(at(0.6)); });
    expect(visible).toBe(true);
    act(() => { rerender(at(1)); });
    expect(visible).toBe(false);
  });
});
