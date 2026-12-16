import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  approveLeavingWithoutWork,
  releaseHeldLeaving,
  usePlannerHeldLeaving,
  type HeldLeaving,
} from "../lib/planner-held-leaving.js";
import { useAuthStore } from "../stores/auth-store.js";
import { useEditorStore } from "../stores/editor-store.js";

/**
 * Another layout held for the open one's work (lib/planner-held-leaving), and
 * the person's two ways on: once Try again has saved the work, or by choosing
 * to go without it. Either goes where they were going, in the same history
 * entry; or, where no address asked, opens the layout that was asked for.
 */
export function useHeldLeaving(): {
  readonly held: HeldLeaving | null;
  /** The work is saved: go on. Nothing happens while any of it is unsaved. */
  readonly goOnSaved: () => void;
  /** "Open … without them". */
  readonly openWithoutThem: () => void;
} {
  const held = usePlannerHeldLeaving((state) => state.held);
  const navigate = useNavigate();
  const go = useCallback((leaving: HeldLeaving): void => {
    releaseHeldLeaving();
    if (leaving.going !== null) {
      void navigate(leaving.going, { replace: true });
      return;
    }
    void useEditorStore.getState().loadConfiguration(leaving.opening, useAuthStore.getState().isAuthenticated);
  }, [navigate]);
  const goOnSaved = useCallback((): void => {
    const now = usePlannerHeldLeaving.getState().held;
    const editor = useEditorStore.getState();
    if (now === null || editor.isDirty || editor.configId !== now.leaving) return;
    go(now);
  }, [go]);
  const openWithoutThem = useCallback((): void => {
    const now = usePlannerHeldLeaving.getState().held;
    if (now === null) return;
    approveLeavingWithoutWork(now.leaving);
    go(now);
  }, [go]);
  return { held, goOnSaved, openWithoutThem };
}
