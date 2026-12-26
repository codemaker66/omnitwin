// One line for each go with a dead line: when the document and the style sheets came, the small questions the page asked, when the page was there, what it said. node dead.mjs <results>
import { readFileSync, readdirSync } from "node:fs";
const dir = process.argv[2];
for (const name of readdirSync(dir).filter((n) => /^visit-.*\.json$/u.test(n)).sort()) {
  const { args, rows } = JSON.parse(readFileSync(`${dir}/${name}`, "utf8"));
  for (const r of rows) {
    const path = new URL(args.url).pathname, doc = r.files[0] ?? { from: "never" }, sheets = r.files.filter((f) => f.type === "Stylesheet"), asked = r.files.filter((f) => f.type === "Fetch" && f.url === path);
    const span = (f) => `${f.from}-${f.to ?? "never"}${f.failed ? ` (${f.failed})` : ""}`;
    console.log(`${args.label.padEnd(26)} go ${args.go} | document ${span(doc)} | sheets ${sheets.map(span).join(", ") || "never asked for"} | asked again at ${asked.map((f) => f.from).join(", ") || "never"} | words ${r.ready ?? "never"}, page ${r.alive ?? "never"} | at the end ${JSON.stringify(r.after)}`);
  }
}
