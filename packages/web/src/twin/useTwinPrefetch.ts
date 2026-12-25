import { useEffect, useState } from "react";
import type { TwinEquirectLod } from "@omnitwin/types";
import { twinEquirectPath } from "@omnitwin/types/twin";
import { holdPano, isPanoHeld, type HeldPano } from "./pano-bytes.js";

/** Whose the line is: their own view's, its neighbours', or free for the rest. */
export type TwinLine = "own" | "neighbours" | "free";

/**
 * Fetches the walk's pictures in the order visitors need them, so that on a
 * slow line nothing speculative stands in front of the view they look at:
 *
 *   1. their own view: the small 512 preview, then the sharp 4096 base (about
 *      1.3 MB). "Their own" is the view they are walking to from the moment
 *      they set off, so its base is on the way during the glide;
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
 * @param attempt changes when they ask for their own view again.
 * @returns whose turn it is, for the viewer's other takers of the line. A
 *   picture that fails does not hold up the next one, but the line is only
 *   "free" when every picture came: after a failure it may be gone.
 */
export function useTwinPrefetch(
  ownId: string | null,
  neighborIds: readonly string[],
  base: string,
  attempt: number,
): TwinLine {
  const view = ownId === null ? null : JSON.stringify([base, ownId, attempt]);
  const [turn, setTurn] = useState<{ readonly view: string | null; readonly line: TwinLine } | null>(null);

  useEffect(() => {
    if (ownId === null || typeof fetch !== "function") return;
    const held = new Set<() => void>();
    let left = false;
    const hasLeft = (): boolean => left;
    let missed = 0;

    const address = (id: string, lod: TwinEquirectLod): string => `${base}/${twinEquirectPath(id, lod)}`;
    const hold = (id: string, lod: TwinEquirectLod): HeldPano => {
      const picture = holdPano(address(id, lod));
      held.add(picture.letGo);
      return picture;
    };
    const arrival = async (picture: HeldPano): Promise<void> => {
      if ((await picture.bytes) === null) missed += 1;
    };
    /** Read one neighbour's picture into the browser's cache, and no further. */
    const warm = async (id: string, lod: TwinEquirectLod): Promise<void> => {
      if (hasLeft()) return;
      const picture = hold(id, lod);
      await arrival(picture);
      picture.letGo();
      held.delete(picture.letGo);
    };

    void (async () => {
      // Without createImageBitmap a stage loads its view as an <img>, which
      // cannot share a request: asking here too would send it twice.
      if (typeof createImageBitmap === "function") {
        // A base already on its way (they step to the neighbour it was fetched
        // ahead for) is held before the last view lets go of it.
        if (isPanoHeld(address(ownId, 4096))) hold(ownId, 4096);
        await arrival(hold(ownId, 512));
        if (hasLeft()) return;
        await arrival(hold(ownId, 4096));
        if (hasLeft()) return;
      }
      setTurn({ view, line: "neighbours" });
      await Promise.all(neighborIds.map((id) => warm(id, 512)));
      for (const id of neighborIds) await warm(id, 4096);
      if (!hasLeft() && missed === 0) setTurn({ view, line: "free" });
    })();

    return () => {
      left = true;
      // Once the next view has taken hold: the picture on its way may be of the
      // view they are walking to, and must go on rather than start again.
      queueMicrotask(() => {
        for (const letGo of held) letGo();
      });
    };
  }, [view, ownId, neighborIds, base]);

  if (view === null || typeof fetch !== "function") return "free";
  return turn?.view === view ? turn.line : "own";
}
