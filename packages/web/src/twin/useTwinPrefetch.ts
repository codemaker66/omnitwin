import { useEffect, useState } from "react";
import type { TwinEquirectLod } from "@omnitwin/types";
import { twinEquirectPath } from "@omnitwin/types/twin";
import { holdPano, isPanoHeld, type HeldPano } from "./pano-bytes.js";

/**
 * Fetches the walk's pictures in the order a visitor needs them, so that on a
 * slow line nothing speculative stands in front of the view he is looking at:
 *
 *   1. his own view: the small 512 preview, then the sharp 4096 base (about
 *      1.3 MB). "His own" is the view he is walking to from the moment he sets
 *      off, so its base is on the way while he glides;
 *   2. the neighbours' previews (about 18 kB each), so a hop never sits on black;
 *   3. the neighbours' bases, one at a time in the order given.
 *
 * All at once, as it was until December 2026, the opening view's sharp picture
 * came last but one of ten on a 9 Mbit/s line: after 10 s instead of 3.
 *
 * Moving on lets go of whatever the new view does not need. No decode happens
 * here (useEquirectTexture does that when a stage takes the picture), and the
 * 8192 zoom tier is strictly on demand, never speculative traffic. Does nothing
 * where fetch is unavailable.
 *
 * @param ownId null while no panorama is on stage (dollhouse, plan).
 * @param neighborIds the neighbours of `ownId`, the likeliest next step first.
 * @param attempt changes when the visitor asks for his own view again.
 * @returns true once his own pictures have come, or have failed: from then on
 *   the line is free for work done ahead.
 */
export function useTwinPrefetch(
  ownId: string | null,
  neighborIds: readonly string[],
  base: string,
  attempt: number,
): boolean {
  const view = ownId === null ? null : JSON.stringify([base, ownId, attempt]);
  const [servedView, setServedView] = useState<string | null>(null);

  useEffect(() => {
    if (ownId === null || typeof fetch !== "function") return;
    const held = new Set<() => void>();
    let left = false;

    const address = (id: string, lod: TwinEquirectLod): string => `${base}/${twinEquirectPath(id, lod)}`;
    const hold = (id: string, lod: TwinEquirectLod): HeldPano => {
      const picture = holdPano(address(id, lod));
      held.add(picture.letGo);
      return picture;
    };
    /** Read one neighbour's picture into the browser's cache, and no further. */
    const warm = async (id: string, lod: TwinEquirectLod): Promise<void> => {
      if (left) return;
      const picture = hold(id, lod);
      await picture.bytes;
      picture.letGo();
      held.delete(picture.letGo);
    };

    void (async () => {
      // Without createImageBitmap a stage loads its view as an <img>, which
      // cannot share a request: asking here too would send it twice.
      if (typeof createImageBitmap === "function") {
        // A base already on its way (he steps to the neighbour it was fetched
        // ahead for) is held before the last view lets go of it.
        if (isPanoHeld(address(ownId, 4096))) hold(ownId, 4096);
        await hold(ownId, 512).bytes;
        if (left) return;
        await hold(ownId, 4096).bytes;
        if (left) return;
      }
      setServedView(view);
      await Promise.all(neighborIds.map((id) => warm(id, 512)));
      for (const id of neighborIds) await warm(id, 4096);
    })();

    return () => {
      left = true;
      // Once the next view has taken hold: the picture on its way may be the
      // very one he is walking to, and must go on rather than start again.
      queueMicrotask(() => {
        for (const letGo of held) letGo();
      });
    };
  }, [view, ownId, neighborIds, base]);

  return view === null || typeof fetch !== "function" || servedView === view;
}
