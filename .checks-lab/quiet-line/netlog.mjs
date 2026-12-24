// The few lines of Chrome's network log that tell why a connection was given up, or no longer used.
import { readFileSync } from "node:fs";
export function netlog(file) {
  const t = readFileSync(file, "utf8"); let d; try { d = JSON.parse(t); } catch { d = JSON.parse(t.trimEnd().replace(/,$/, "") + "]}"); }
  const flip = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k])), T = flip(d.constants.logEventTypes), E = flip(d.constants.netError);
  const t0 = Number(d.events[0].time), host = new Map(), full = new Set(), out = [];
  for (const e of d.events) {
    const p = e.params ?? {}, s = JSON.stringify(p), n = T[e.type], at = ((Number(e.time) - t0) / 1000).toFixed(1).padStart(6);
    if (n === "HTTP2_SESSION" && p.host) host.set(e.source.id, p.host);
    if (/^(NETWORK_(CHANGED|IP_ADDRESSES_CHANGED|CONNECTIVITY_CHANGED)|CERTIFICATE_DATABASE_.*|CERT_VERIFY_PROC_CREATED|PROXY_CONFIG_CHANGED)$/.test(n)) out.push(`${at} ALL ${n} ${s.slice(0, 160)}`);
    const h = host.get(e.source.id); if (!h?.includes("localhost")) continue;
    if (n === "HTTP2_SESSION_STALLED_MAX_STREAMS") { if (!full.has(h)) out.push(`${at} ${h} full: ${s.slice(0, 120)}`); full.add(h); }
    else if (/^HTTP2_SESSION_(PING|CLOSE|RECV_GOAWAY|POOL_REMOVE_SESSION)$/.test(n)) out.push(`${at} ${h} ${n.slice(14)} ${E[p.net_error] ?? ""} ${s.slice(0, 140)}`);
  }
  return out.slice(0, 200).join("\n");
}
