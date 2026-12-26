// Puts one lab switch into the checkout's tour, or takes it out again: node variant.mjs <web folder> <name>. "probe" only adds a note of when a view stands on stage.
import fs from "node:fs"; const [web, name] = process.argv.slice(2);
const edit = (file, from, to) => { const at = `${web}/src/twin/${file}`; const s = fs.readFileSync(at, "utf8").replaceAll("\r\n", "\n"); if (s.split(from).length !== 2) throw new Error(`${name}: ${file} does not hold "${from.slice(0, 60)}" once`); fs.writeFileSync(at, s.replace(from, () => to)); };
const sets = {
  probe: () => { edit("TwinViewer.tsx", `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {`, `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {\n    (window as any).__tiers?.push([nodeId, tier, performance.now()]);`);
    edit("TwinViewer.tsx", `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {`, `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {\n    (window as any).__tiers?.push([nodeId, "failed", performance.now()]);`);
    edit("TwinViewer.tsx", `  activePanoRef.current = {`, `  (window as any).__hopTo = (id: string) => { setUsherQueue([]); walk.hopTo(id); };\n  activePanoRef.current = {`); },
  // The change without anything around the building's model: what becomes of a download that breaks.
  bare: () => { edit("TwinViewer.tsx", `import { MeshErrorBoundary } from "../components/MeshErrorBoundary.js";\n`, `const MeshErrorBoundary = ({ children }: any) => children;\n`); },
  // The nearest neighbour's large picture beside the view's own: would the first step be faster, and what does the first picture pay?
  beside: () => { edit("useTwinPrefetch.ts", `await Promise.all([arrival(hold(ownId, 512)), arrival(hold(ownId, 4096))]);`, `await Promise.all([arrival(hold(ownId, 512)), arrival(hold(ownId, 4096)), ...neighborIds.slice(0, 1).map((id) => arrival(hold(id, 4096)))]);`); },
  // One part of the change taken out or turned round: a test must go red.
  "ahead-goes-on": () => { edit("TwinViewer.tsx", `      if (fetching !== ownViewRef.current.nodeId) leaving.abort();\n`, ``); },
  "ahead-turned-round": () => { edit("TwinViewer.tsx", `if (fetching !== ownViewRef.current.nodeId) leaving.abort();`, `if (fetching === ownViewRef.current.nodeId) leaving.abort();`); },
  "model-as-urgent-as-a-picture": () => { edit("mesh-bytes.ts", `{ signal, priority: "low" }`, `{ signal }`); },
  "model-left-to-the-browsers-store": () => { edit("mesh-bytes.ts", `    come.set(url, URL.createObjectURL(file));\n`, ``); },
  "file-kept-after-it-was-no-model": () => { edit("TwinViewer.tsx", `      meshWasRead(meshUrl, false);\n`, ``); },
  "file-kept-in-the-walk-after-it-was-read": () => { edit("TwinViewer.tsx", `                  />\n                  <ModelArrival onThere={onMeshThere} />\n                </Suspense>`, `                  />\n                </Suspense>`); },
  "model-again-on-coming-back": () => { edit("mesh-bytes.ts", `  if (unpacked.has(url)) return true;\n`, ``); },
  "model-fetched-beside-its-loader": () => { edit("TwinViewer.tsx", `    if (mode === "walk" && meshAsk !== "failed") setWarmMesh(true);\n`, ``); },
  "model-handed-to-another-manager": () => { edit("mesh-bytes.ts", `import { DefaultLoadingManager } from "three";`, `import { LoadingManager } from "three";\nconst DefaultLoadingManager = new LoadingManager();`); },
  "model-black-in-the-middle-of-a-step": () => { edit("ParallaxStage.tsx", `const shown = hopping && uniforms.uMapA.value !== null;`, `const shown = hopping;`); },
  "file-kept-when-the-page-is-left": () => { edit("TwinViewer.tsx", `  useEffect(() => () => {\n    if (meshUrl !== null) letGoOfMesh(meshUrl);\n  }, [meshUrl]);\n`, ``); },
  "model-goes-on-when-the-page-is-left": () => { edit("TwinViewer.tsx", `    return () => {\n      leaving.abort();\n    };\n  }, [meshTurn, meshUrl]);\n`, `  }, [meshTurn, meshUrl]);\n`); },
  "dollhouse-asks-beside-the-model-under-way": () => { edit("TwinViewer.tsx", `meshAsk !== "failed" && meshTurn !== "comes" && (`, `meshAsk !== "failed" && (`); },
  "hover-asks-beside-the-model-under-way": () => { edit("TwinViewer.tsx", `meshUrl === null || meshTurn === "comes" ||`, `meshUrl === null ||`); },
  "model-asked-for-again-after-the-dollhouse": () => { edit("TwinViewer.tsx", `    setMeshTurn("loads");\n    setMeshHere(true);`, `    setMeshHere(true);`); },
  "missing-model-put-up": () => { edit("mesh-bytes.ts", `!response.ok || signal.aborted`, `signal.aborted`); },
  "lost-model-put-up": () => { edit("mesh-bytes.ts", `    return false;\n  }\n}`, `    return true;\n  }\n}`); },
  "old-failure-told": () => { edit("TwinViewer.tsx", `ask === "first" ? "again" : "failed"`, `ask === "first" ? "failed" : "failed"`); },
  "warms-in-the-dollhouse": () => { edit("TwinViewer.tsx", `if (mode !== "walk" || meshUrl === null ||`, `if (meshUrl === null ||`); },
  "put-up-anew-in-the-plan": () => { edit("TwinViewer.tsx", `setMeshAsk(mode === "walk" || meshAsk === "failed" ? "first" : meshAsk);`, `setMeshAsk("first");`); },
  "says-nothing-on-the-first-wait": () => { edit("TwinViewer.tsx", `{meshAwaited && meshWaitTold && (`, `{meshAwaited && meshWaitTold && meshAsk === "again" && (`); },
  "words-flash": () => { edit("TwinViewer.tsx", `const MESH_WAIT_UNTOLD_MS = 1000;`, `const MESH_WAIT_UNTOLD_MS = 0;`); },
  "words-flash-after-an-old-failure": () => { edit("TwinViewer.tsx", `{meshAwaited && meshWaitTold && (`, `{meshAwaited && (meshWaitTold || meshAsk === "again") && (`); },
  "words-stay-when-it-stands-there": () => { edit("TwinViewer.tsx", `meshAsk !== "failed" && !meshHere;`, `meshAsk !== "failed";`); },
  "words-in-the-walk": () => { edit("TwinViewer.tsx", `const meshAwaited = mode !== "walk" && meshAsk`, `const meshAwaited = meshAsk`); },
  "put-up-anew-when-it-comes": () => { edit("TwinViewer.tsx", `key={meshAsk === "first" ? "first" : "again"}`, `key={meshHere ? "there" : meshAsk === "first" ? "first" : "again"}`); },
  "focus-lost": () => { edit("TwinViewer.tsx", `viewerRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();`, ``); },
  "walk-asks-for-ever": () => { edit("TwinViewer.tsx", `const WALK_MESH_TRIES = 3;`, `const WALK_MESH_TRIES = 300;`); },
};
sets[name]();
