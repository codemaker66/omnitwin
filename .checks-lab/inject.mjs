// node inject.mjs <built site> <port>: puts recorder.js into every page of a build, before anything else runs.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [dir, port] = process.argv.slice(2);
const code = readFileSync(new URL("recorder.js", import.meta.url), "utf8").replace("__PORT__", port).replaceAll("</script", "<\\/script");
let n = 0;
for (const e of readdirSync(dir, { recursive: true })) { if (!String(e).endsWith(".html")) continue; const f = join(dir, String(e)), t = readFileSync(f, "utf8"); if (!/<head[^>]*>/i.test(t)) continue; writeFileSync(f, t.replace(/<head[^>]*>/i, (h) => `${h}<script>${code}</script>`)); n += 1; console.log(`recorder in ${String(e)}`); }
process.exit(n > 0 ? 0 : 1);
