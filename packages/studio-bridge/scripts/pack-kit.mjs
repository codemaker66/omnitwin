// Packs the kit for Studio's own tests into one folder that needs nothing installed:
// `node scripts/pack-kit.mjs <a new folder>`. It holds the stand-in bridge as one module, the sample plans as files, and
// the read-me. What is in it is made from the code as it stands, so a packed kit is named after its commit.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, runnerImport } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const FILE = "venviewer-bridge-fake.js";
const PLANS = join(root, "../types/src/__tests__/plan-fixtures-s2/plans.ts");

/** The stand-in as one module, with nothing left in it to import. */
async function moduleOf() {
  const made = await build({
    root, configFile: false, envDir: false, publicDir: false, logLevel: "warn",
    build: {
      write: false, target: "es2022", modulePreload: false, minify: false,
      rollupOptions: {
        input: join(root, "src/kit/index.ts"),
        preserveEntrySignatures: "strict",
        output: { format: "es", entryFileNames: FILE, inlineDynamicImports: true },
      },
    },
  });
  const files = [made].flat().flatMap(({ output }) => output);
  const [module] = files;
  if (files.length !== 1 || module.type !== "chunk") throw new Error(`The kit is to be one file, and came out as ${files.map(({ fileName }) => fileName).join(", ")}`);
  const asks = [...module.imports, ...module.dynamicImports];
  if (asks.length > 0) throw new Error(`The kit still imports ${asks.join(", ")}`);
  return module.code;
}

/** Every sample plan by its name: the ones written first, and the ones that came with saving. */
async function plansOf() {
  const { module } = await runnerImport(PLANS, { root, configFile: false, envDir: false, logLevel: "warn" });
  return new Map([...module.FIRST_PLAN_NAMES.map((name) => [name, module.firstPlan(name)]), ...module.SAMPLE_PLAN_NAMES.map((name) => [name, module.samplePlan(name)])]);
}

/** Writes the kit into a folder that is not there yet, and answers what is in it. */
export async function packInto(folder) {
  if (existsSync(folder)) throw new Error("That folder is there already: a kit that was handed over is never written over");
  const [code, plans, readMe] = [await moduleOf(), await plansOf(), await readFile(join(root, "src/kit/README.md"), "utf8")];
  await mkdir(join(folder, "fixtures"), { recursive: true });
  await writeFile(join(folder, FILE), code);
  await writeFile(join(folder, "READ-ME.md"), readMe.replaceAll("\r\n", "\n"));
  for (const [name, plan] of plans) await writeFile(join(folder, "fixtures", `${name}.json`), `${JSON.stringify(plan, null, 1)}\n`);
  return { kilobytes: code.length / 1024, plans: [...plans.keys()] };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv[2] === undefined) throw new Error("Say which folder: node scripts/pack-kit.mjs <a new folder>");
    const { kilobytes, plans } = await packInto(resolve(process.argv[2]));
    process.stdout.write(`${FILE} (${kilobytes.toFixed(0)} KB), READ-ME.md and ${String(plans.length)} plans\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
