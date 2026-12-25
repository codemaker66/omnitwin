// node take-out.mjs <the service's untouched source> <where to write it> <number | none>: the source with that one arm taken out. Prints the arm's name.
import { readFileSync, writeFileSync } from "node:fs"; import { ARMS, without } from "./arms.mjs";
const [from, to, n] = process.argv.slice(2); const source = readFileSync(from, "utf8").replaceAll("\r\n", "\n"); if (n === "count") { console.log(ARMS.length); process.exit(0); }
writeFileSync(to, n === "none" ? source : without(source, ARMS[Number(n)])); console.log(n === "none" ? "nothing taken out" : ARMS[Number(n)][0]);
