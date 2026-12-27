// What waited on the line when the second visit began, beside when its document came. Bytes on the line (tc) and in the server's sockets.
import { readFileSync, readdirSync } from "node:fs";
const dir = process.argv[2];
for (const f of readdirSync(dir).filter((n) => /^visit-(shut-|before-|after-)/u.test(n)).sort()) {
  const r = JSON.parse(readFileSync(`${dir}/${f}`, "utf8")).rows.find((x) => x.visit === "again"); if (r?.line == null) continue;
  const { shut, begins, after } = r.line, kb = (w) => `${Math.round((w.line ?? 0) / 1024)} + ${Math.round(w.server / 1024)} kB`;
  console.log(`${f.slice(6, -5).padEnd(34)} shut with ${kb(shut)} waiting; second visit begins${after === undefined ? "" : ` after ${after} ms`} with ${kb(begins)} waiting; its document there at ${r.files[0].to}, usable ${r.alive}, that is ${r.alive - r.files[0].to} after it`);
}
