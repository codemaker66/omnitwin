// Puts one lab switch into the checkout's tour, or takes it out again: node variant.mjs <web folder> <name>. "probe" only adds a note of when a view stands on stage.
import fs from "node:fs"; const [web, name] = process.argv.slice(2);
const edit = (file, from, to) => { const at = `${web}/src/twin/${file}`; const s = fs.readFileSync(at, "utf8"); if (s.split(from).length !== 2) throw new Error(`${name}: ${file} does not hold "${from.slice(0, 60)}" once`); fs.writeFileSync(at, s.replace(from, () => to)); };
const sets = {
  probe: () => { edit("TwinViewer.tsx", `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {`, `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {\n    (window as any).__tiers?.push([nodeId, tier, performance.now()]);`);
    edit("TwinViewer.tsx", `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {`, `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {\n    (window as any).__tiers?.push([nodeId, "failed", performance.now()]);`);
    edit("TwinViewer.tsx", `  activePanoRef.current = {`, `  (window as any).__hopTo = (id: string) => { setUsherQueue([]); walk.hopTo(id); };\n  activePanoRef.current = {`); },
  // The neighbours' small pictures in front of the view's own large one.
  early: () => { edit("useTwinPrefetch.ts", `        await arrival(hold(ownId, 4096));\n`, `        await Promise.all(neighborIds.map((id) => warm(id, 512)));\n        if (hasLeft()) return;\n        await arrival(hold(ownId, 4096));\n`);
    edit("useTwinPrefetch.ts", `      setTurn({ view, line: "neighbours" });\n      await Promise.all(neighborIds.map((id) => warm(id, 512)));`, `      setTurn({ view, line: "neighbours" });`); },
  // A picture that is half here when somebody steps to it starts again.
  drop: () => { edit("useTwinPrefetch.ts", `if (isPanoHeld(address(ownId, 4096))) hold(ownId, 4096);`, `void isPanoHeld;`);
    edit("useTwinPrefetch.ts", `      queueMicrotask(() => {\n        for (const letGo of held) letGo();\n      });`, `      for (const letGo of held) letGo();`); },
  // The view's own large picture is asked for on arrival, not on setting off.
  arrive: () => { edit("TwinViewer.tsx", `const ownViewId = walk.targetId ?? walk.currentId;`, `const ownViewId = walk.currentId;`); },
  // Only the order of the walk's pictures: the model and the decoding ahead as they are today.
  order: () => { sets.last(); edit("TwinViewer.tsx", `const [meshTurn, setMeshTurn] = useState(false);`, `const [meshTurn, setMeshTurn] = useState(true);`); },
  // The model last, the decoding ahead as it is today.
  last: () => { edit("TwinViewer.tsx", `resting={line === "own"}`, `resting={false}`); edit("TwinViewer.tsx", `if (fetching !== ownViewRef.current.nodeId) leaving.abort();`, `void fetching; void ownViewRef;`); },
};
sets[name]();
