import { useThree } from "@react-three/fiber";
import { act } from "@testing-library/react";
import { useState } from "react";
import { BufferGeometry, Color, Material, Mesh, type Object3D } from "three";
import { describe, expect, it, vi } from "vitest";
import { getCatalogueItemBySlug, type CatalogueItem } from "../../../../lib/catalogue.js";
import { FurnitureProxy } from "../../../FurnitureProxy.js";
import { mountInStubRoot } from "../../../__tests__/stub-r3f-root.js";
import { CraftedFurniture } from "../CraftedFurniture.js";
import { createCraftedFurniture } from "../crafted-registry.js";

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

  it("draws the piece that is chosen, and the next one when the choice changes", () => {
    const table = getCatalogueItemBySlug("poseur-table");
    const clothed = getCatalogueItemBySlug("poseur-table-black");
    const lectern = getCatalogueItemBySlug("lectern");
    if (table === undefined || clothed === undefined || lectern === undefined) throw new Error("Missing catalogue fixture");
    // The second has the size of the first: only which piece it is differs.
    expect([clothed.width, clothed.depth, clothed.height]).toEqual([table.width, table.depth, table.height]);
    const shapes = (root: Object3D): unknown[] => {
      const seen: unknown[] = [];
      root.traverse((node) => { if (node instanceof Mesh) seen.push(node.geometry); });
      return seen;
    };
    let choose: (item: CatalogueItem) => void = () => undefined;
    const Hand = (): React.ReactElement => {
      const [item, setItem] = useState(table);
      choose = setItem;
      return <FurnitureProxy item={item} position={[0, 0, 0]} />;
    };
    const mounted = mountInStubRoot(<Hand />);
    try {
      for (const item of [table, clothed, lectern]) {
        act(() => { choose(item); });
        // Copies of a piece share its geometry, so the drawn shapes are the very ones of another copy.
        const copy = createCraftedFurniture(item);
        const own = shapes(copy.object);
        copy.dispose();
        const drawn = shapes(mounted.scene);
        expect(own.length).toBeGreaterThan(0);
        expect(drawn).toHaveLength(own.length);
        drawn.forEach((shape, index) => { expect(shape === own[index], item.slug).toBe(true); });
      }
    } finally {
      mounted.unmount();
    }
  });

  it("lets go of its own materials when it unmounts, and keeps the geometry that copies share", () => {
    const item = getCatalogueItemBySlug("chiavari-chair");
    if (item === undefined) throw new Error("Missing catalogue fixture chiavari-chair");
    const mounted = mountInStubRoot(<CraftedFurniture item={item} />);
    const own: (() => void)[] = [];
    const shared: (() => void)[] = [];
    mounted.scene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const material: unknown = node.material;
      const geometry: unknown = node.geometry;
      if (!(material instanceof Material) || !(geometry instanceof BufferGeometry)) throw new Error(`${node.name} is not drawn`);
      own.push(vi.spyOn(material, "dispose"));
      shared.push(vi.spyOn(geometry, "dispose"));
    });
    expect(own.length).toBeGreaterThan(1);
    for (const dispose of own) expect(dispose).not.toHaveBeenCalled();
    mounted.unmount();
    for (const dispose of own) expect(dispose).toHaveBeenCalledOnce();
    for (const dispose of shared) expect(dispose).not.toHaveBeenCalled();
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
    /** Each drawn material itself, by its id, its colour and opacity; the shadow casters draw nothing. */
    const looks = (): (readonly [string, string | null, number])[] => {
      const seen: (readonly [string, string | null, number])[] = [];
      mounted.scene.traverse((node) => {
        const material: unknown = node instanceof Mesh ? node.material : null;
        if (!(material instanceof Material) || material.name.startsWith("crafted:shadow-")) return;
        seen.push([material.uuid, "color" in material && material.color instanceof Color ? material.color.getHexString() : null, material.opacity]);
      });
      return seen;
    };
    try {
      const own = looks();
      expect(own.length).toBeGreaterThan(0);
      const told = (look: Look): typeof own => { act(() => { tell(look); }); return looks(); };
      // The same materials each time: telling a piece a look does not build it anew.
      expect(told({ opacity: 0.5 })).toEqual(own.map(([id, colour, opacity]) => [id, colour, opacity / 2]));
      expect(told({ opacity: 0.5, colour: "#33cc66" })).toEqual(own.map(([id, , opacity]) => [id, "33cc66", opacity / 2]));
      expect(told({ colour: "#33cc66" })).toEqual(own.map(([id, , opacity]) => [id, "33cc66", opacity]));
      expect(told({})).toEqual(own);
    } finally {
      mounted.unmount();
    }
  });
});
