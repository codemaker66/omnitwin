// Measuring only: the made-up sessions of save-clash-walk.test.ts, each to its end or its first fault, every fault told.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const DIR = "src/lib/layout-live/__tests__/";
const text = readFileSync(`${DIR}save-clash-walk.test.ts`, "utf8").replace(/\r\n/gu, "\n");
const swap = (from, to, all) => { const n = all.split(from).length - 1; if (n !== 1) throw new Error(`${String(n)} times: ${from}`); return all.replace(from, () => to); };
let out = swap("    for (let seed = 1; seed <= SESSIONS; seed += 1) {\n", "    const faults: string[] = [];\n    for (let seed = 1; seed <= SESSIONS; seed += 1) {\n      try {\n", text);
out = swap("      planner.close();\n      planner = null;\n      await vi.advanceTimersByTimeAsync(1_000);\n    }\n", `      planner.close();
      planner = null;
      await vi.advanceTimersByTimeAsync(1_000);
      } catch (error) {
        faults.push(\`SESSION \${String(seed)}\\n\${error instanceof Error ? error.message : String(error)}\`);
        try { planner?.close(); } catch { /* the next session opens its own */ }
        planner = null;
        await vi.advanceTimersByTimeAsync(20_000);
      }
    }
    (await import("node:fs")).writeFileSync("walk-reached.txt", \`REACHED \${JSON.stringify([...reached])}\\nFAULTS \${String(faults.length)}\\n\${faults.join("\\n\\n")}\n\`);
    expect(faults.length).toBe(0);
`, out);
out = out.replace("const SESSIONS = 160;", `const SESSIONS = ${process.argv[2] ?? "160"};`).replace("}, 120_000);", "}, 900_000);");
writeFileSync(`${DIR}save-clash-walk-all.test.ts`, out);
const ran = spawnSync("node", ["node_modules/vitest/vitest.mjs", "run", `${DIR}save-clash-walk-all.test.ts`], { encoding: "utf8", maxBuffer: 1e9 });
rmSync(`${DIR}save-clash-walk-all.test.ts`);
if (existsSync("walk-reached.txt")) { console.log(readFileSync("walk-reached.txt", "utf8")); rmSync("walk-reached.txt"); }
console.log((ran.stdout + ran.stderr).slice(0, 60000));
process.exit(ran.status ?? 1);
