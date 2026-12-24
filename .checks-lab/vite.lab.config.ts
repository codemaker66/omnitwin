// Copied into packages/web on the runner, never committed there: the project's own config, the error reporter's plugin
// as a release build has it (no token, nothing uploaded), an optional one-page change, and a list of each chunk's modules.
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { mergeConfig, type ConfigEnv, type UserConfig } from "vite";
import base from "./vite.config";
const release = process.env["LAB_RELEASE"]!; const touch = process.env["LAB_TOUCH"] ?? "";
export default async (env: ConfigEnv) => {
  const cfg = await (base as (e: ConfigEnv) => UserConfig | Promise<UserConfig>)(env);
  // After the change the options are the project's own; before it they stood in vite.config.ts, with nothing said about `inject`.
  const own = resolve("src/lib/sentry-upload.ts");
  const options = existsSync(own)
    ? (await import(pathToFileURL(own).href)).sentryUploadOptions({ authToken: "", org: "org", project: "project", release })
    : { org: "org", project: "project", release: { name: release, setCommits: false }, telemetry: false,
        bundleSizeOptimizations: { excludeReplayCanvas: true, excludeReplayIframe: true, excludeReplayShadowDom: true, excludeReplayWorker: true } };
  return mergeConfig(cfg, {
    build: { copyPublicDir: process.env["LAB_PUBLIC"] === "1", outDir: process.env["LAB_OUT"], emptyOutDir: true },
    plugins: [
      ...sentryVitePlugin({ ...options, authToken: undefined, silent: true, release: { ...options.release, create: false, finalize: false }, sourcemaps: { disable: "disable-upload" } }),
      { name: "lab-touch", enforce: "pre" as const, transform(code: string, id: string) {
        return touch !== "" && id.replace(/\\/g, "/").endsWith(touch) ? { code: `${code}\n(globalThis as Record<string, unknown>)["__labTouch"] = 1;\n`, map: null } : null;
      } },
      { name: "lab-stats", generateBundle(_o: unknown, bundle: Record<string, any>) {
        writeFileSync(process.env["LAB_STATS"]!, JSON.stringify(Object.values(bundle).filter((c) => c.type === "chunk").map((c) => ({
          file: c.fileName, entry: c.isEntry, imports: c.imports, dynamicImports: c.dynamicImports,
          modules: Object.entries(c.modules).map(([id, m]: [string, any]) => [id.replace(/\\/g, "/").replace(/^.*?\/(?=packages\/|node_modules\/)/, ""), m.renderedLength]) }))));
      } },
    ],
  });
};
