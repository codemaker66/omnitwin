// Copied into packages/web on the runner, never committed there: the project's own config, the error reporter's plugin
// as a release build has it (no token, nothing uploaded), a change to show, and a list of each script's modules.
// LAB_MARKS: steady (the project's own, once it has them), theirs (the reporter's own marks), none (no reporter: the least a release can rename).
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { mergeConfig, type ConfigEnv, type UserConfig } from "vite";
import base from "./vite.config";
// Written by run.sh for each build: the project's own two functions, or nothing for a version from before them.
import { sentryPlugins, sentryUploadOptions } from "./lab-own";
const release = process.env["LAB_RELEASE"]!; const touch = process.env["LAB_TOUCH"] ?? ""; const add = process.env["LAB_ADD"] ?? "";
const marks = process.env["LAB_MARKS"] ?? "steady"; const maps = process.env["LAB_MAPS"] === "1";
const PAGE = resolve("src/lab-added-page.ts"); const PART = resolve("src/lab-shared-part.ts");
const short = (id: string) => id.replace(/\\/g, "/").replace(/^.*?\/(?=packages\/|node_modules\/)/, "");
export default async (env: ConfigEnv) => {
  // Each script as its author would know it: before the marks (which move the minifier's choice of letters too) and before
  // it is made small, with the other files named by what they hold and not by Rollup's count.
  const written = new Map<string, string>();
  const cfg = await (base as (e: ConfigEnv) => UserConfig | Promise<UserConfig>)(env);
  const options = sentryUploadOptions !== undefined
    ? sentryUploadOptions({ authToken: "", org: "org", project: "project", release })
    : { org: "org", project: "project", release: { name: release, setCommits: false }, telemetry: false,
        bundleSizeOptimizations: { excludeReplayCanvas: true, excludeReplayIframe: true, excludeReplayShadowDom: true, excludeReplayWorker: true } };
  const quiet = { ...options, authToken: undefined, silent: true, release: { ...options.release, create: false, finalize: false }, sourcemaps: { disable: "disable-upload" as const } };
  return mergeConfig(cfg, {
    build: { copyPublicDir: process.env["LAB_PUBLIC"] === "1", outDir: process.env["LAB_OUT"], emptyOutDir: true, ...(maps ? { sourcemap: "hidden" } : {}) },
    plugins: [
      { name: "lab-written", enforce: "pre" as const, renderChunk(code: string, chunk: any, _o: unknown, { chunks }: { chunks: Record<string, any> }) {
        const holds = new Map(Object.values(chunks).flatMap((c) => (c.fileName.match(/!~\{[\w$]+\}~/g) ?? []).map((s: string) => [s, `${c.name} ${short(c.facadeModuleId ?? c.moduleIds[0] ?? "")}`] as const)));
        written.set(chunk.fileName, createHash("sha256").update(code.replace(/!~\{[\w$]+\}~/g, (s) => holds.get(s) ?? s)).digest("hex")); return null;
      } },
      ...(marks === "none" ? [] : marks === "steady" && sentryPlugins !== undefined ? sentryPlugins(quiet) : sentryVitePlugin(quiet)),
      { name: "lab-change", enforce: "pre" as const,
        resolveId(id: string) { return id === "lab-added-page" ? PAGE : id === "lab-shared-part" ? PART : null; },
        load(id: string) {
          if (id === PAGE) return 'import { useAuthStore } from "./stores/auth-store.js";\n(globalThis as Record<string, unknown>)["__labPage"] = useAuthStore;\n';
          return id === PART ? '(globalThis as Record<string, unknown>)["__labPart"] = performance.now();\n' : null;
        },
        transform(code: string, id: string) {
          const at = id.replace(/\\/g, "/");
          if (touch !== "" && at.endsWith(touch)) return { code: `${code}\n(globalThis as Record<string, unknown>)["__labTouch"] = 1;\n`, map: null };
          if (add === "page" && at.endsWith("/src/router.tsx")) return { code: `(globalThis as Record<string, unknown>)["__labAdd"] = () => import("lab-added-page");\n${code}`, map: null };
          if (add === "part" && /\/src\/pages\/(PricingPage|LegalPage)\.tsx$/.test(at)) return { code: `import "lab-shared-part";\n${code}`, map: null };
          if (process.env["LAB_THROW"] === "1" && at.endsWith("/src/pages/RoomsHomePage.tsx")) return { code: `${code}\nif (location.hash === "#lab-throw") setTimeout(() => { throw new Error("thrown by the lab"); }, 1500);\n`, map: null };
          return null;
        } },
      { name: "lab-stats", generateBundle(_o: unknown, bundle: Record<string, any>) {
        writeFileSync(process.env["LAB_STATS"]!, JSON.stringify(Object.values(bundle).filter((c) => c.type === "chunk").map((c) => ({
          file: c.fileName, written: written.get(c.preliminaryFileName), name: c.name, entry: c.isEntry, facade: c.facadeModuleId === null ? null : short(c.facadeModuleId), imports: c.imports, dynamicImports: c.dynamicImports,
          css: [...(c.viteMetadata?.importedCss ?? [])], modules: Object.entries(c.modules).map(([id, m]: [string, any]) => [short(id), m.renderedLength]) }))));
      } },
    ],
  });
};
