import { create } from "zustand";
import type { GuidelineData, WallHit } from "../lib/guideline.js";
import { computeGuideline } from "../lib/guideline.js";
import { useRoomDimensionsStore } from "./room-dimensions-store.js";

export interface GuidelineState {
  /** Whether the tape measure tool is active (listening for wall clicks). */
  readonly active: boolean;
  readonly guidelines: readonly GuidelineData[];
  readonly nextId: number;
  readonly activate: () => void;
  readonly deactivate: () => void;
  readonly toggle: () => void;
  readonly placeGuideline: (wallHit: WallHit) => void;
  readonly removeGuideline: (id: number) => void;
  /** Clear all guidelines. */
  readonly clearAll: () => void;
}

export const useGuidelineStore = create<GuidelineState>()((set, get) => ({
  active: false,
  guidelines: [],
  nextId: 1,

  activate: () => {
    set({ active: true });
  },

  deactivate: () => {
    set({ active: false });
  },

  toggle: () => {
    set((state) => ({ active: !state.active }));
  },

  placeGuideline: (wallHit: WallHit) => {
    const state = get();
    if (!state.active) return;

    // Across the room actually loaded, so the line meets the walls drawn.
    const guideline = computeGuideline(wallHit, state.nextId, useRoomDimensionsStore.getState().dimensions);
    set({
      guidelines: [...state.guidelines, guideline],
      nextId: state.nextId + 1,
    });
  },

  removeGuideline: (id: number) => {
    const state = get();
    set({
      guidelines: state.guidelines.filter((g) => g.id !== id),
    });
  },

  clearAll: () => {
    set({ guidelines: [] });
  },
}));
