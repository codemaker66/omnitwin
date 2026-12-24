// ---------------------------------------------------------------------------
// Which of the app's own modules go into the "app-shared" file.
//
// The entry holds the router, and the router's code names every page's file.
// A page that changes gets a new file name, so the entry changes with every
// release that touches any page. Left to itself the bundler also puts into the
// entry whatever the entry and the pages both use (the stores, the working
// lines, the API client), and then every page imports the entry: one changed
// word on one desk gave all of them new names, and a returning visitor
// downloaded each again.
//
// So the modules that the entry and at least one page both load get a file of
// their own, which only changes when one of them does. The entry keeps what it
// alone uses. The set is closed: whatever a shared module imports is itself
// loaded by the entry and by that page, so this file never imports the entry
// back.
// ---------------------------------------------------------------------------

/** The part of Rollup's module record this reads. */
export interface GraphModule {
  readonly importedIds: readonly string[];
  readonly dynamicallyImportedIds: readonly string[];
}

export interface ModuleGraph {
  readonly getModuleIds: () => Iterable<string>;
  readonly getModuleInfo: (id: string) => GraphModule | null;
}

function normalised(id: string): string {
  return id.replace(/\\/gu, "/");
}

/** Every module these load outright, themselves included. */
function reachedFrom(starts: Iterable<string>, graph: ModuleGraph): ReadonlySet<string> {
  const reached = new Set<string>();
  const pending = [...starts];
  while (pending.length > 0) {
    const id = pending.pop();
    if (id === undefined || reached.has(id)) continue;
    reached.add(id);
    pending.push(...(graph.getModuleInfo(id)?.importedIds ?? []));
  }
  return reached;
}

/** The app's own source: this package and the shared contracts, never a dependency or a bundler's helper. */
export function isOwnSource(id: string): boolean {
  const path = normalised(id);
  return !path.startsWith("\0") && !path.includes("/node_modules/") && /\/packages\/(?:web|types)\//u.test(path);
}

/** The app's own modules that the entry and a page loaded on demand both load outright. */
export function modulesSharedWithTheEntry(entrySource: string, graph: ModuleGraph): ReadonlySet<string> {
  const ids = [...graph.getModuleIds()];
  const entry = ids.filter((id) => normalised(id).endsWith(entrySource));
  if (entry.length !== 1) {
    // Sharing nothing would bring the whole re-download back without a sign.
    throw new Error(`shared-chunk: ${String(entry.length)} modules end in ${entrySource}; was the entry renamed?`);
  }
  const onDemand = new Set(ids.flatMap((id) => [...(graph.getModuleInfo(id)?.dynamicallyImportedIds ?? [])]));
  const byPages = reachedFrom(onDemand, graph);
  return new Set([...reachedFrom(entry, graph)].filter((id) => byPages.has(id) && isOwnSource(id)));
}
