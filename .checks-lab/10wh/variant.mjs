// Puts one lab switch into the checkout's tour, or takes it out again: node variant.mjs <web folder> <name>. "probe" only adds a note of when a view stands on stage.
import fs from "node:fs"; const [web, name] = process.argv.slice(2);
const edit = (file, from, to) => { const at = `${web}/src/twin/${file}`; const s = fs.readFileSync(at, "utf8").replaceAll("\r\n", "\n"); if (s.split(from).length !== 2) throw new Error(`${name}: ${file} does not hold "${from.slice(0, 60)}" once`); fs.writeFileSync(at, s.replace(from, () => to)); };
const sets = {
  probe: () => { edit("TwinViewer.tsx", `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {`, `const onPanoTier = useCallback((nodeId: string, tier: "preview" | "base") => {\n    (window as any).__tiers?.push([nodeId, tier, performance.now()]);`);
    edit("TwinViewer.tsx", `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {`, `const onPanoFailure = useCallback((nodeId: string, hasPreview: boolean) => {\n    (window as any).__tiers?.push([nodeId, "failed", performance.now()]);`);
    edit("TwinViewer.tsx", `  activePanoRef.current = {`, `  (window as any).__hopTo = (id: string) => { setUsherQueue([]); walk.hopTo(id); };\n  activePanoRef.current = {`);
    // The building's model stands in the walk from here on: a step has its depth.
    edit("ParallaxStage.tsx", `const gltf = useGLTF(meshUrl);`, `const gltf = useGLTF(meshUrl);\n  (window as any).__model ??= performance.now();`);
    edit("DollhouseStage.tsx", `const gltf = useGLTF(meshUrl, true, true, configureDollhouseLoader);`, `const gltf = useGLTF(meshUrl, true, true, configureDollhouseLoader);\n  (window as any).__dollhouse ??= performance.now();`); },
  // The change without anything around the building's model: what becomes of a download that breaks.
  bare: () => { edit("TwinViewer.tsx", `import { MeshErrorBoundary } from "../components/MeshErrorBoundary.js";\n`, `const MeshErrorBoundary = ({ children }: any) => children;\n`); },
  // The neighbours' small previews between the view's own preview and its own large picture: what does somebody in a hurry gain, and what does the opening pay?
  previews: () => { edit("useTwinPrefetch.ts", `await Promise.all([arrival(hold(ownId, 512)), arrival(hold(ownId, 4096))]);`, `await arrival(hold(ownId, 512)); if (hasLeft()) return; await Promise.all(neighborIds.map((id) => warm(id, 512))); if (hasLeft()) return; await arrival(hold(ownId, 4096));`); },
  // The neighbours' decoding ahead goes on while the visitor sets off, as on today's tour; only a download beside the picture of the view they walk to is left out.
  goeson: () => { const at = `${web}/src/twin/TwinViewer.tsx`; const s = fs.readFileSync(at, "utf8").replaceAll("\r\n", "\n"); const a = s.indexOf("  useEffect(() => {\n    if (resting) return;"), end = "  }, [queue, assetBase, gl, resting, ownViewRef]);\n"; const b = s.indexOf(end, a); if (a < 0 || b < 0) throw new Error("goeson: the warmer reads otherwise");
    fs.writeFileSync(at, `${s.slice(0, a)}  const [turnOf, setTurnOf] = useState<readonly string[] | null>(null);
  if (!resting && turnOf !== queue) setTurnOf(queue);
  const begun = turnOf === queue;
  const restingRef = useRef(resting);
  restingRef.current = resting;
  const fetchingRef = useRef<{ readonly id: string; readonly line: AbortController } | null>(null);
  useEffect(() => {
    if (resting && fetchingRef.current !== null && fetchingRef.current.id !== ownViewRef.current.nodeId) fetchingRef.current.line.abort();
  }, [resting, ownViewRef]);
  useEffect(() => {
    if (!begun) return;
    const dispose = runNeighbourWarmQueue<Texture>({
      ids: queue,
      acquire: async (id) => {
        if (restingRef.current && id !== ownViewRef.current.nodeId) return null;
        const fetching = { id, line: new AbortController() };
        fetchingRef.current = fetching;
        const slot: { texture: Texture | null } = { texture: null };
        const release = await warmEquirectBase(id, assetBase, (texture) => {
          slot.texture = texture;
        }, fetching.line.signal);
        if (fetchingRef.current === fetching) fetchingRef.current = null;
        const texture = slot.texture;
        if (texture === null) {
          release();
          return null;
        }
        return { texture, release };
      },
      upload: (texture, deadline) =>
        advanceTextureResidency(gl, texture, () => canUploadInSlice(deadline)),
      requestSlice: requestWarmSlice,
      cancelSlice: cancelWarmSlice,
      releaseOnDispose: deferWarmReleases,
    });
    return () => {
      dispose();
      if (fetchingRef.current?.id !== ownViewRef.current.nodeId) fetchingRef.current?.line.abort();
    };
  }, [queue, assetBase, gl, begun, ownViewRef]);
${s.slice(b + end.length)}`); },
  // The building's model is fetched ahead at low priority, which a step's pictures overtake, and put up out of the browser's store.
  quiet: () => { edit("TwinViewer.tsx", `  useEffect(() => {
    if (line === "free" && walkMeshMisses.current < WALK_MESH_TRIES) setMeshTurn(true);
  }, [line]);
`, ""); edit("TwinViewer.tsx", `  // "In motion" holds true through the sub-frame gaps BETWEEN chained hops, so`, `  const meshAhead = useRef<AbortController | null>(null);
  useEffect(() => () => { meshAhead.current?.abort(); }, []);
  useEffect(() => {
    if (line !== "free" || !parallaxReady || meshTurn || meshUrl === null || meshAhead.current !== null || walkMeshMisses.current >= WALK_MESH_TRIES) return;
    const leaving = new AbortController();
    meshAhead.current = leaving;
    void fetch(meshUrl, { signal: leaving.signal, priority: "low" }).then(async (response) => response.ok && (await response.blob()).size > 0).catch(() => false).then((there) => {
      meshAhead.current = null;
      if (leaving.signal.aborted) return;
      if (there) setMeshTurn(true);
      else walkMeshMisses.current += 1;
    });
  }, [line, parallaxReady, meshTurn, meshUrl]);
  // "In motion" holds true through the sub-frame gaps BETWEEN chained hops, so`); },
  both: () => { sets.goeson(); sets.quiet(); },
  // The building's model as early as on today's tour: 2.5 seconds after the page stands, whatever is on the line.
  model: () => { edit("TwinViewer.tsx", `const [meshTurn, setMeshTurn] = useState(false);`, `const [meshTurn, setMeshTurn] = useState(true);`); },
  // The nearest neighbour's large picture beside the view's own: would the first step be faster, and what does the first picture pay?
  beside: () => { edit("useTwinPrefetch.ts", `await Promise.all([arrival(hold(ownId, 512)), arrival(hold(ownId, 4096))]);`, `await Promise.all([arrival(hold(ownId, 512)), arrival(hold(ownId, 4096)), ...neighborIds.slice(0, 1).map((id) => arrival(hold(id, 4096)))]);`); },
};
sets[name]();
