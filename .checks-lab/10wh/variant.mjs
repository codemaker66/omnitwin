// Puts one lab switch into the checkout's tour, or takes it out again: node variant.mjs <web folder> <name>. "probe" only adds a note of when a view stands on stage.
import fs from "node:fs"; const [web, name] = process.argv.slice(2);
const edit = (file, from, to) => { const at = `${web}/src/twin/${file}`; const s = fs.readFileSync(at, "utf8").replaceAll("\r\n", "\n"); if (s.split(from).length !== 2) throw new Error(`${name}: ${file} does not hold "${from.slice(0, 60)}" once`); fs.writeFileSync(at, s.replace(from, () => to)); };
const sets = {
  probe: () => { edit("TwinViewer.tsx", `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {`, `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {\n    (window as any).__tiers?.push([nodeId, tier, performance.now()]);\n    requestAnimationFrame(() => requestAnimationFrame((t) => (window as any).__stage?.push(["painted", nodeId, tier === "base" ? 4096 : 512, t])));`);
    // When the stage begins to ask for its view's pictures, and when each of them is decoded.
    edit("useEquirectTexture.ts", `    setState({ texture: slot.live, lod: slot.applied, settled: false });\n`, `    setState({ texture: slot.live, lod: slot.applied, settled: false });\n    (window as any).__stage?.push(["asks", nodeId, 0, performance.now()]);\n`);
    edit("useEquirectTexture.ts", `        const texture = await acquireTexture(nodeId, base, lod, controller.signal).catch(() => null);\n`, `        const texture = await acquireTexture(nodeId, base, lod, controller.signal).catch(() => null);\n        (window as any).__stage?.push(["decoded", nodeId, lod, performance.now()]);\n`);
    edit("TwinViewer.tsx", `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {`, `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {\n    (window as any).__tiers?.push([nodeId, "failed", performance.now()]);`);
    edit("TwinViewer.tsx", `  activePanoRef.current = {`, `  (window as any).__hopTo = (id: string) => { setUsherQueue([]); walk.hopTo(id); };\n  activePanoRef.current = {`);
    // The building's model stands in the walk from here on: a step has its depth.
    edit("ParallaxStage.tsx", `const gltf = useGLTF(meshUrl);`, `const gltf = useGLTF(meshUrl);\n  (window as any).__model ??= performance.now();`);
    edit("DollhouseStage.tsx", `const gltf = useGLTF(meshUrl, true, true, configureDollhouseLoader);`, `const gltf = useGLTF(meshUrl, true, true, configureDollhouseLoader);\n  (window as any).__dollhouse ??= performance.now();`); },
  // A browser that does not know "priority" passes over it: the same request without the word.
  nopriority: () => { edit("mesh-bytes.ts", `{ signal, priority: "low" }`, `{ signal }`); },
  // The fetched file is not handed over: its loader has to find it in the browser's own store.
  store: () => { edit("mesh-bytes.ts", `    come.set(url, URL.createObjectURL(file));\n`, ``); },
};
sets[name]();
