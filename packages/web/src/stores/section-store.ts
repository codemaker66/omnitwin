import { create } from "zustand";

export interface SectionState {
  /** Current section plane height in meters. Everything above this is clipped. */
  readonly height: number;
  /** Maximum height (room ceiling). */
  readonly maxHeight: number;
  /** Set the section height (clamped to [0, maxHeight]). */
  readonly setHeight: (height: number) => void;
  /** Set the maximum height (called once when room dimensions are known). */
  readonly setMaxHeight: (maxHeight: number) => void;
}

/**
 * Section store — controls the ceiling clipping plane height.
 *
 * The single horizontal clipping plane slices the room from above,
 * letting users peel back the ceiling to see inside.
 */
export const useSectionStore = create<SectionState>()((set, get) => ({
  height: 7,
  maxHeight: 7,

  setHeight: (height: number) => {
    const { maxHeight } = get();
    set({ height: Math.max(0, Math.min(maxHeight, height)) });
  },

  setMaxHeight: (maxHeight: number) => {
    set((state) => ({
      maxHeight,
      height: Math.max(0, Math.min(maxHeight, state.height)),
    }));
  },
}));
