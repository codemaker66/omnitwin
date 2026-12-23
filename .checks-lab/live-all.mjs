// Measuring only: the sessions of save-clash-live-walk.test.ts, each to its end or its first fault, every fault told. node live-all.mjs <sessions> [first] [lost]   (lost: the walk with answers lost after the save was stored)
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const DIR = "src/lib/layout-live/__tests__/";
const [count = "160", first = "1", which = "answered"] = process.argv.slice(2);
const WALK = which === "lost" ? "with answers lost" : "with each save answered";
const swap = (from, to, all) => { const n = all.split(from).length - 1; if (n !== 1) throw new Error(`${String(n)} times: ${from}`); return all.replace(from, () => to); };
let out = readFileSync(`${DIR}save-clash-live-walk.test.ts`, "utf8").replace(/\r\n/gu, "\n");
out = swap("    for (let seed = 1; seed <= SESSIONS; seed += 1) {\n", `    const faults: string[] = [];\n    for (let seed = ${first}; seed < ${first} + SESSIONS; seed += 1) {\n      try {\n`, out);
out = swap("      page.close();\n      planner = null;\n      await vi.advanceTimersByTimeAsync(1_000);\n    }\n", `      page.close();
      planner = null;
      await vi.advanceTimersByTimeAsync(1_000);
      } catch (error) {
        faults.push(\`SESSION \${String(seed)}\\n\${error instanceof Error ? error.message : String(error)}\`);
        try { planner?.close(); } catch { /* the next session opens its own */ }
        planner = null;
        await vi.advanceTimersByTimeAsync(20_000);
      }
    }
    (await import("node:fs")).writeFileSync("live-reached.txt", \`REACHED \${JSON.stringify([...reached])}\\nFAULTS \${String(faults.length)}\\n\${faults.join("\\n\\n")}\n\`);
    expect(faults.length).toBe(0);
`, out);
out = swap("const SESSIONS = 160;", `const SESSIONS = ${count};`, out).replace("}, 120_000);", "}, 900_000);");
writeFileSync(`${DIR}save-clash-live-walk-all.test.ts`, out);
const ran = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", `${DIR}save-clash-live-walk-all.test.ts`, "-t", WALK], { encoding: "utf8", maxBuffer: 1e9 });
rmSync(`${DIR}save-clash-live-walk-all.test.ts`);
if (existsSync("live-reached.txt")) { console.log(readFileSync("live-reached.txt", "utf8")); rmSync("live-reached.txt"); }
else { console.log((ran.stdout + ran.stderr).slice(0, 20000)); console.log("NOTHING WAS PLAYED"); process.exit(9); }
console.log((ran.stdout.match(/Duration.*/u) ?? [""])[0]);
process.exit(ran.status ?? 1);
