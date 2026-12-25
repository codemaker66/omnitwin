// Puts one lab switch into the checkout's tour, or takes it out again: node variant.mjs <web folder> <name>. "probe" only adds a note of when a view stands on stage.
import fs from "node:fs"; const [web, name] = process.argv.slice(2);
const edit = (file, from, to) => { const at = `${web}/src/twin/${file}`; const s = fs.readFileSync(at, "utf8").replaceAll("\r\n", "\n"); if (s.split(from).length !== 2) throw new Error(`${name}: ${file} does not hold "${from.slice(0, 60)}" once`); fs.writeFileSync(at, s.replace(from, () => to)); };
const sets = {
  probe: () => { edit("TwinViewer.tsx", `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {`, `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {\n    (window as any).__tiers?.push([nodeId, tier, performance.now()]);`);
    edit("TwinViewer.tsx", `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {`, `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {\n    (window as any).__tiers?.push([nodeId, "failed", performance.now()]);`);
    edit("TwinViewer.tsx", `  activePanoRef.current = {`, `  (window as any).__hopTo = (id: string) => { setUsherQueue([]); walk.hopTo(id); };\n  activePanoRef.current = {`);
    // The building's model stands in the walk from here on: a step has its depth.
    edit("ParallaxStage.tsx", `const gltf = useGLTF(meshUrl);`, `const gltf = useGLTF(meshUrl);\n  (window as any).__model ??= performance.now();`); },
  // The change without anything around the building's model: what becomes of a download that breaks.
  bare: () => { edit("TwinViewer.tsx", `import { MeshErrorBoundary } from "../components/MeshErrorBoundary.js";\n`, `const MeshErrorBoundary = ({ children }: any) => children;\n`); },
  // The neighbours' small previews between the view's own preview and its own large picture: what does somebody in a hurry gain, and what does the opening pay?
  previews: () => { edit("useTwinPrefetch.ts", `await Promise.all([arrival(hold(ownId, 512)), arrival(hold(ownId, 4096))]);`, `await arrival(hold(ownId, 512)); if (hasLeft()) return; await Promise.all(neighborIds.map((id) => warm(id, 512))); if (hasLeft()) return; await arrival(hold(ownId, 4096));`); },
  // The building's model as early as on today's tour: 2.5 seconds after the page stands, whatever is on the line.
  model: () => { edit("TwinViewer.tsx", `const [meshTurn, setMeshTurn] = useState(false);`, `const [meshTurn, setMeshTurn] = useState(true);`); },
  // The nearest neighbour's large picture beside the view's own: would the first step be faster, and what does the first picture pay?
  beside: () => { edit("useTwinPrefetch.ts", `await Promise.all([arrival(hold(ownId, 512)), arrival(hold(ownId, 4096))]);`, `await Promise.all([arrival(hold(ownId, 512)), arrival(hold(ownId, 4096)), ...neighborIds.slice(0, 1).map((id) => arrival(hold(id, 4096)))]);`); },
};
sets[name]();
