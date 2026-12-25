// Puts one lab switch into the checkout's tour, or takes it out again: node variant.mjs <web folder> <name>. "probe" only adds a note of when a view stands on stage.
import fs from "node:fs"; const [web, name] = process.argv.slice(2);
const edit = (file, from, to) => { const at = `${web}/src/twin/${file}`; const s = fs.readFileSync(at, "utf8"); if (s.split(from).length !== 2) throw new Error(`${name}: ${file} does not hold "${from.slice(0, 60)}" once`); fs.writeFileSync(at, s.replace(from, () => to)); };
const sets = {
  probe: () => { edit("TwinViewer.tsx", `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {`, `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {\n    (window as any).__tiers?.push([nodeId, tier, performance.now()]);`);
    edit("TwinViewer.tsx", `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {`, `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {\n    (window as any).__tiers?.push([nodeId, "failed", performance.now()]);`); },
  // The neighbours' small pictures in front of his own large one.
  early: () => { edit("useTwinPrefetch.ts", `        await hold(ownId, 4096).bytes;\n        if (left) return;\n`, `        const small = Promise.all(neighborIds.map((id) => warm(id, 512)));\n        await small;\n        if (left) return;\n        await hold(ownId, 4096).bytes;\n        if (left) return;\n`);
    edit("useTwinPrefetch.ts", `      setServedView(view);\n      await Promise.all(neighborIds.map((id) => warm(id, 512)));`, `      setServedView(view);`); },
  // A picture that is half here when he steps to it starts again.
  drop: () => { edit("useTwinPrefetch.ts", `if (isPanoHeld(address(ownId, 4096))) hold(ownId, 4096);`, `void isPanoHeld;`);
    edit("useTwinPrefetch.ts", `      queueMicrotask(() => {\n        for (const letGo of held) letGo();\n      });`, `      for (const letGo of held) letGo();`); },
  // The model and the decoding ahead start as they do today.
  model: () => { edit("TwinViewer.tsx", `if (!stageLive || !ownViewServed || parallaxReady) {`, `if (!stageLive || parallaxReady) {`); edit("TwinViewer.tsx", `(desktopCanWarm && parallaxReady) || warmMesh`, `desktopCanWarm || warmMesh`); edit("TwinViewer.tsx", `                ownViewServed={ownViewServed}`, `                ownViewServed`); },
  // His own large picture is asked for when he arrives, not when he sets off.
  arrive: () => { edit("TwinViewer.tsx", `const ownViewId = walk.targetId ?? walk.currentId;`, `const ownViewId = walk.currentId;`); },
};
sets[name]();
