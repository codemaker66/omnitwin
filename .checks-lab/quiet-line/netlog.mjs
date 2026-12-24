// The few lines of Chrome's network log that tell why a connection was given up, or no longer used.
import { readFileSync } from "node:fs";
export function netlog(file, port) {
  let t = readFileSync(file, "utf8"), d; try { d = JSON.parse(t); } catch { d = JSON.parse(t.trimEnd().replace(/,$/, "") + "]}"); }
  const T = Object.fromEntries(Object.entries(d.constants.logEventTypes).map(([k, v]) => [v, k])), E = Object.fromEntries(Object.entries(d.constants.netError).map(([k, v]) => [v, k]));
  const t0 = Number(d.events[0].time), host = new Map(), out = [];
  for (const e of d.events) { const p = e.params ?? {}, s = JSON.stringify(p), n = T[e.type]; if (/^HTTP2_SESSION(_INITIALIZED)?$/.test(n) && p.host) host.set(e.source.id, p.host);
    const at = ((Number(e.time) - t0) / 1000).toFixed(1).padStart(6);
    if (/NETWORK_CHANGED|NETWORK_IP_ADDRESSES_CHANGED|CERT_VERIF.*CHANGED|CERT_DATABASE|CONNECTIVITY_CHANGED|DNS_CONFIG_CHANGED|SSL_CONFIG/.test(n)) out.push(`${at} ${n} ${s.slice(0, 140)}`);
    const own = String(host.get(e.source.id) ?? "").includes("localhost");
    if (own && /HTTP2_SESSION_(PING|CLOSE|GOAWAY|SEND_RST|STALLED|RECV_GOAWAY)|HTTP2_SESSION_STALLED_MAX_STREAMS|HTTP2_STREAM_.*STALL/.test(n)) out.push(`${at} ${host.get(e.source.id)} ${n} ${E[p.net_error] ?? ""} ${s.slice(0, 150)}`);
  }
  return out.slice(0, 90).join("\n");
}
