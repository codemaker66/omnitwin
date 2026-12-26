import { DefaultLoadingManager } from "three";

// -----------------------------------------------------------------------------
// mesh-bytes — the building's model, fetched ahead of its loader.
//
// The loader cannot ask at low priority, and a picture that somebody steps to
// while the ~7 MB are on their way would wait for all of them. So the walk
// fetches the file itself, and the loader finds it here under the address it
// asks for. The browser's cache would not do: a private window may keep no file
// of this size, and would fetch it a second time.
// -----------------------------------------------------------------------------

const come = new Map<string, string>();
/** What its loader has unpacked, and keeps for as long as the page is open. */
const unpacked = new Set<string>();
DefaultLoadingManager.setURLModifier((url) => come.get(url) ?? url);

/** Fetch the model behind every picture, unless its loader has it. Tells whether it is here, and never rejects. */
export async function fetchMeshAhead(url: string, signal: AbortSignal): Promise<boolean> {
  if (unpacked.has(url)) return true;
  try {
    const response = await fetch(url, { signal, priority: "low" });
    const file = await response.blob();
    if (!response.ok || signal.aborted) return false;
    come.set(url, URL.createObjectURL(file));
    return true;
  } catch {
    return false;
  }
}

/** Its loader is through with the file: it has the model now, or it could not read it. */
export function meshWasRead(url: string, well: boolean): void {
  if (well) unpacked.add(url);
  else unpacked.delete(url);
  letGoOfMesh(url);
}

/** Nobody needs the file any more: whoever asks next has a new one. */
export function letGoOfMesh(url: string): void {
  const here = come.get(url);
  if (here === undefined) return;
  come.delete(url);
  URL.revokeObjectURL(here);
}
