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
DefaultLoadingManager.setURLModifier((url) => come.get(url) ?? url);

/** Fetch the model behind every picture. Tells whether it came, and never rejects. */
export async function fetchMeshAhead(url: string, signal: AbortSignal): Promise<boolean> {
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

/** Its loader has read the file, or could not, or nobody wants it: whoever asks next has a new one. */
export function letGoOfMesh(url: string): void {
  const here = come.get(url);
  if (here === undefined) return;
  come.delete(url);
  URL.revokeObjectURL(here);
}
