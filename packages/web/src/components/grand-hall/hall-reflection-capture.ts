import { useHallViewStore } from "../../stores/hall-view-store.js";

/**
 * Takes the drawn hall's reflections: captures them and hands the capture on, then settles the capture the arrival
 * is owed, whether it worked or not (T-866). A failed capture leaves the previous environment standing, and the
 * arrival must never wait on a capture that will not come. Returns whether the capture was used.
 */
export function takeHallReflections<T>(capture: () => T, use: (captured: T) => void): boolean {
  try {
    use(capture());
    return true;
  } catch {
    return false;
  } finally {
    useHallViewStore.getState().takeReflection();
  }
}
