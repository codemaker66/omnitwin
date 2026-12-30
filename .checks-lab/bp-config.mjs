// writes the runner and a settings file into a package of a playing copy:  configOf(treeRoot, 'packages/web')
import { writeFileSync, copyFileSync, existsSync } from 'node:fs';
export function configOf(root, pack) {
  const web = pack === 'packages/web'; const types = `${root}/packages/types/src`; const rf = `${root}/packages/reconstruction-foundry/src/index.ts`; const cli = `${root}/tools/reconstruction-foundry/src/index.ts`;
  copyFileSync(new URL('./bp-runner.mjs', import.meta.url), `${root}/${pack}/broken-runner.mjs`); copyFileSync(new URL('./bp-react.cjs', import.meta.url), `${root}/${pack}/broken-react.cjs`); if (process.env.BROKEN_PG === '1' && pack === 'packages/api') for (const f of ['broken-pg.mjs', 'broken-pg-data.mjs']) copyFileSync(new URL(`./${f}`, import.meta.url), `${root}/${pack}/${f}`);
  const alias = [`{ find: /^@omnitwin\\/types$/, replacement: "${types}/index.ts" }`, `{ find: /^@omnitwin\\/types\\/(.*)$/, replacement: "${types}/$1.ts" }`]; if (existsSync(rf)) alias.push(`{ find: /^@omnitwin\\/reconstruction-foundry$/, replacement: "${rf}" }`); if (existsSync(cli)) alias.push(`{ find: /^@omnitwin\\/reconstruction-foundry-cli$/, replacement: "${cli}" }`);
  writeFileSync(`${root}/${pack}/vitest.broken.config.ts`, `import { defineConfig } from "vitest/config";
import { BaseSequencer } from "vitest/node";
import { readFileSync } from "node:fs";
const order: string[] = process.env.BROKEN_PLAN ? (JSON.parse(readFileSync(process.env.BROKEN_PLAN, "utf8")).order ?? []) : [];
const at = (id: string): number => { const p = id.replace(/\\\\/g, "/"); const i = order.findIndex((t) => p.endsWith(t)); return i < 0 ? 1e9 : i; };
class InOrder extends BaseSequencer { override async sort(files: Parameters<BaseSequencer["sort"]>[0]) { return order.length === 0 ? super.sort(files) : [...files].sort((a, b) => at(a.moduleId) - at(b.moduleId)); } }
process.env.TZ = "UTC";
const inst: Record<string, string> = process.env.BROKEN_INST ? JSON.parse(readFileSync(process.env.BROKEN_INST, "utf8")) : {};
export default defineConfig({
  cacheDir: "${root}/.vite-cache-broken-${pack.replace(/\W+/g, '-')}" + (process.env.BROKEN_CACHE ?? ""),
  plugins: [{ name: "broken-places", enforce: "pre", transform(_code: string, id: string) { const [p, q] = id.replace(/\\\\/g, "/").split("?"); if (q && /raw|url|worker/.test(q)) return; const f = inst[p!.toLowerCase()]; if (!f) return; return { code: readFileSync(f, "utf8"), map: null }; } }],
  resolve: { alias: [${alias.join(', ')}] },
  test: { runner: process.env.BROKEN_PLAN ? "./broken-runner.mjs" : undefined, include: ["src/**/*.test.ts", "src/**/*.test.tsx"], ${web ? 'setupFiles: ["./src/test/vitest-setup.ts"], environment: "happy-dom", ' : ''}globals: false, sequence: { sequencer: InOrder }, includeTaskLocation: true, testTimeout: 60000, hookTimeout: 60000, pool: "forks", maxWorkers: Number(process.env.BROKEN_WORKERS ?? 1), fileParallelism: Number(process.env.BROKEN_WORKERS ?? 1) > 1, dangerouslyIgnoreUnhandledErrors: true, execArgv: ["--max-old-space-size=4096", "--require", "${root}/${pack}/broken-react.cjs"] },
});
`);
}
