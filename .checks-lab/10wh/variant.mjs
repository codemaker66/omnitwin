// Puts one lab switch into the checkout's tour, or takes it out again: node variant.mjs <web folder> <name>. "probe" only adds a note of when a view stands on stage.
import fs from "node:fs"; const [web, name] = process.argv.slice(2);
const edit = (file, from, to) => { const at = `${web}/src/twin/${file}`; const s = fs.readFileSync(at, "utf8"); if (s.split(from).length !== 2) throw new Error(`${name}: ${file} does not hold "${from.slice(0, 60)}" once`); fs.writeFileSync(at, s.replace(from, () => to)); };
const sets = {
  probe: () => { edit("TwinViewer.tsx", `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {`, `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {\n    (window as any).__tiers?.push([nodeId, tier, performance.now()]);`);
    edit("TwinViewer.tsx", `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {`, `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {\n    (window as any).__tiers?.push([nodeId, "failed", performance.now()]);`);
    edit("TwinViewer.tsx", `  activePanoRef.current = {`, `  (window as any).__hopTo = (id: string) => { setUsherQueue([]); walk.hopTo(id); };\n  activePanoRef.current = {`); },
  // The building's model as it is today: asked for 2.5 seconds after the page stands, whatever is on the line.
  model: () => { edit("TwinViewer.tsx", `const [meshTurn, setMeshTurn] = useState(false);`, `const [meshTurn, setMeshTurn] = useState(true);`); },
  // The view's own two pictures one after the other, not both at once.
  inturn: () => { edit("useTwinPrefetch.ts", `        await Promise.all([arrival(hold(ownId, 512)), arrival(hold(ownId, 4096))]);\n`, `        await arrival(hold(ownId, 512));\n        if (hasLeft()) return;\n        await arrival(hold(ownId, 4096));\n`); },
};
sets[name]();
