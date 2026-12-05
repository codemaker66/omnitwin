// The production web build with a per-chunk composition dump, without editing
// packages/web/vite.config.ts. Vite bundles this file and the real config
// together when it loads it, so the build is exactly the real one (same
// plugins, chunking and define values) plus three plugins that only observe:
//
//   - audit-chunk-composition (below): for the main build and every worker
//     build, each emitted chunk with its final bytes and gzip bytes, and each
//     module inside it with its rendered bytes (before minification), gzip of
//     those bytes, and original source bytes. Written to
//     $AUDIT_BUNDLE_OUT/chunk-composition.json.
//   - rollup-plugin-visualizer twice: raw-data JSON and a treemap HTML.
//
// Run from packages/web, as CI's Build job builds it:
//   AUDIT_BUNDLE_OUT=/abs/out VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck \
//     pnpm --filter @omnitwin/web exec vite build --config ../../tools/audit-instruments/bundle/vite.audit.config.mjs
//
// rollup-plugin-visualizer is installed at the workspace root on the audit
// runner only (pnpm add -Dw), which is where this file resolves it from.

import { mkdirSync, writeFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { visualizer } from "rollup-plugin-visualizer";
import productionConfig from "../../../packages/web/vite.config.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const outDir = resolve(process.env.AUDIT_BUNDLE_OUT ?? resolve(repoRoot, "audit-out", "bundle"));
const composition = { schema: "venviewer.audit.bundle-composition.v1", gzipLevel: 9, builds: [] };

const gzipBytes = (text) => gzipSync(text, { level: 9 }).length;

function repoPath(id) {
  if (id.startsWith("\0")) return id;
  const file = id.split("?")[0];
  const path = relative(repoRoot, file);
  return path.startsWith("..") ? file : path.split(sep).join("/");
}

function compositionPlugin(label) {
  return {
    name: "audit-chunk-composition",
    apply: "build",
    // After Vite's own plugins, so each chunk's code is the code it emits.
    enforce: "post",
    generateBundle(_outputOptions, bundle) {
      const chunks = [];
      const assets = [];
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk") {
          const modules = Object.entries(output.modules)
            .map(([id, module]) => ({
              id: repoPath(id),
              renderedBytes: module.renderedLength,
              renderedGzipBytes: typeof module.code === "string" && module.code.length > 0 ? gzipBytes(module.code) : 0,
              originalBytes: module.originalLength,
            }))
            .sort((a, b) => b.renderedBytes - a.renderedBytes);
          chunks.push({
            fileName: output.fileName,
            name: output.name,
            isEntry: output.isEntry,
            isDynamicEntry: output.isDynamicEntry,
            facadeModuleId: output.facadeModuleId === null ? null : repoPath(output.facadeModuleId),
            imports: output.imports,
            dynamicImports: output.dynamicImports,
            bytes: Buffer.byteLength(output.code),
            gzipBytes: gzipBytes(output.code),
            moduleCount: modules.length,
            modules,
          });
        } else {
          const bytes = typeof output.source === "string" ? Buffer.byteLength(output.source) : output.source.byteLength;
          assets.push({ fileName: output.fileName, bytes });
        }
      }
      chunks.sort((a, b) => b.bytes - a.bytes);
      composition.builds.push({ label, chunks, assets });
      mkdirSync(outDir, { recursive: true });
      writeFileSync(resolve(outDir, "chunk-composition.json"), `${JSON.stringify(composition, null, 2)}\n`);
    },
  };
}

export default async function auditBuildConfig(configEnv) {
  const base = typeof productionConfig === "function" ? await productionConfig(configEnv) : await productionConfig;
  const baseWorker = base.worker ?? {};
  const baseWorkerPlugins = typeof baseWorker.plugins === "function" ? baseWorker.plugins : () => [];
  return {
    ...base,
    plugins: [
      ...(base.plugins ?? []),
      compositionPlugin("main"),
      visualizer({ template: "raw-data", filename: resolve(outDir, "visualizer-raw-data.json"), gzipSize: true, projectRoot: repoRoot }),
      visualizer({ template: "treemap", filename: resolve(outDir, "visualizer-treemap.html"), gzipSize: true, projectRoot: repoRoot, title: "Web bundle composition" }),
    ],
    worker: {
      ...baseWorker,
      plugins: () => [...baseWorkerPlugins(), compositionPlugin("worker")],
    },
  };
}
