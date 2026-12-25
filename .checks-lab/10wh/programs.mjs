import { readFileSync } from "node:fs";
const sessions = new WeakMap();
/** Memory (MB, shared parts divided) of the browser's own programs: the page, and the one that holds shapes and pictures for the (missing) graphics card. */
export async function programs(browser) {
  const out = {}; try {
    if (!sessions.has(browser)) sessions.set(browser, await browser.newBrowserCDPSession());
    const { processInfo } = await sessions.get(browser).send("SystemInfo.getProcessInfo");
    for (const p of processInfo) { try { const mb = Number(/Pss:\s+(\d+)/u.exec(readFileSync(`/proc/${p.id}/smaps_rollup`, "utf8"))?.[1] ?? 0) / 1024; const k = p.type.toLowerCase(); out[k] = Math.round(Math.max(out[k] ?? 0, mb)); } catch { /* gone, or not ours to read */ } }
  } catch { /* not here */ } return out;
}
