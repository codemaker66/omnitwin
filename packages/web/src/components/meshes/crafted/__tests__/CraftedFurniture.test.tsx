import { useThree } from "@react-three/fiber";
import { act } from "@testing-library/react";
import { useState } from "react";
import { Color, Material, Mesh } from "three";
import { describe, expect, it, vi } from "vitest";
import { getCatalogueItemBySlug } from "../../../../lib/catalogue.js";
import { FurnitureProxy } from "../../../FurnitureProxy.js";
import { mountInStubRoot } from "../../../__tests__/stub-r3f-root.js";
import { CraftedFurniture } from "../CraftedFurniture.js";

// The real watcher list, with every watch and stop recorded.
const watched = vi.hoisted(() => ({ wakes: [] as (() => void)[], stopped: 0 }));
vi.mock("../crafted-textures.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../crafted-textures.js")>();
  return {
    ...actual,
    onCraftedTexturePainted: (wake: () => void) => {
      watched.wakes.push(wake);
      const stop = actual.onCraftedTexturePainted(wake);
      return () => {
        watched.stopped += 1;
        stop();
      };
    },
  };
});

describe("CraftedFurniture", () => {
  it("watches for painted maps with its own canvas's invalidate, and stops when it unmounts", () => {
    const item = getCatalogueItemBySlug("chiavari-chair");
    if (item === undefined) throw new Error("Missing catalogue fixture chiavari-chair");
    const canvas: { invalidate: (() => void) | null } = { invalidate: null };
    function CanvasProbe(): null {
      canvas.invalidate = useThree((state) => state.invalidate);
      return null;
    }
    const mounted = mountInStubRoot(<><CanvasProbe /><CraftedFurniture item={item} /></>);
    try {
      expect(watched.wakes).toHaveLength(1);
      expect(watched.wakes[0]).toBe(canvas.invalidate);
      expect(watched.stopped).toBe(0);
    } finally {
      mounted.unmount();
    }
    expect(watched.stopped).toBe(1);
  });

  it("colours and fades a piece in the hand as it is told, and gives it back its own look", () => {
    const item = getCatalogueItemBySlug("chiavari-chair");
    if (item === undefined) throw new Error("Missing catalogue fixture chiavari-chair");
    interface Look { readonly opacity?: number; readonly colour?: string }
    let tell: (look: Look) => void = () => undefined;
    const Hand = (): React.ReactElement => {
      const [look, setLook] = useState<Look>({});
      tell = setLook;
      return <FurnitureProxy item={item} position={[0, 0, 0]} opacity={look.opacity} colorOverride={look.colour} />;
    };
    const mounted = mountInStubRoot(<Hand />);
    /** Each drawn material's name, colour and opacity; the shadow casters draw nothing. */
    const looks = (): (readonly [string, string | null, number])[] => {
      const seen: (readonly [string, string | null, number])[] = [];
      mounted.scene.traverse((node) => {
        const material: unknown = node instanceof Mesh ? node.material : null;
        if (!(material instanceof Material) || material.name.startsWith("crafted:shadow-")) return;
        seen.push([material.name, "color" in material && material.color instanceof Color ? material.color.getHexString() : null, material.opacity]);
      });
      return seen;
    };
    try {
      const own = looks();
      expect(own.length).toBeGreaterThan(0);
      const told = (look: Look): typeof own => { act(() => { tell(look); }); return looks(); };
      expect(told({ opacity: 0.5 })).toEqual(own.map(([name, colour, opacity]) => [name, colour, opacity / 2]));
      expect(told({ opacity: 0.5, colour: "#33cc66" })).toEqual(own.map(([name, , opacity]) => [name, "33cc66", opacity / 2]));
      expect(told({ colour: "#33cc66" })).toEqual(own.map(([name, , opacity]) => [name, "33cc66", opacity]));
      expect(told({})).toEqual(own);
    } finally {
      mounted.unmount();
    }
  });
});
