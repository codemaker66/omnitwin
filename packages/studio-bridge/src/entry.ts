import { opener, type Open } from "./browser/open.js";
import type { PageSettings } from "./browser/parts.js";

// ---------------------------------------------------------------------------
// What the one built module gives Studio's first module: `open`, and no more.
// scripts/build.mjs writes the settings in. Loading it does nothing by itself.
// ---------------------------------------------------------------------------

declare const VENVIEWER_BRIDGE: PageSettings & { readonly version: string };

let opens: Open | null = null;

export const open: Open = (request) => {
  opens ??= opener(window, VENVIEWER_BRIDGE, VENVIEWER_BRIDGE.version);
  return opens(request);
};
