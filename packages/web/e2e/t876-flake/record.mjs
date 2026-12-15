// T-876: does a great deal of header on the 302 make the hold come first? And the browser's own events for the redirected read, kept from Playwright's protocol log, for tries that missed
// the read and for a few that did not. One browser at a time.
process.env.DEBUG = 'pw:protocol';
process.env.DEBUG_COLORS = '0';
const { default: warmOld } = await import('./warm-old.ts');
const { default: warmNew } = await import('./warm-new.ts');
const newStands = await import('./stands-new.ts');
const write = process.stderr.write.bind(process.stderr);
let kept = [];
process.stderr.write = (chunk, ...rest) => { const text = String(chunk); if (text.includes('pw:protocol')) { kept.push([performance.now(), text]); return true; } return write(chunk, ...rest); };
const forms = {
  old: { warm: warmOld, pair: () => newStands.pair('its own origin', true) },
  new: { warm: warmNew, pair: () => newStands.pair('its own origin', true) },
};
function account() {
  const rows = []; const ids = new Set(); let first = null;
  const parsed = kept.flatMap(([at, text]) => { const m = /(SEND ►|◀ RECV) (\{.*\})/su.exec(text); if (!m) return []; try { return [[at, m[1][0] === 'S' ? 'sent' : 'got', JSON.parse(m[2])]]; } catch { return []; } });
  for (const [, , m] of parsed) { const p = m.params ?? {}; if (/moved-file/u.test(p.request?.url ?? '')) { if (p.networkId) ids.add(p.networkId); ids.add(p.requestId); } }
  for (const [at, way, m] of parsed) {
    const p = m.params ?? {}; if (!ids.has(p.requestId) && !ids.has(p.networkId)) continue;
    first ??= at;
    rows.push(`    ${(at - first).toFixed(1).padStart(7)} ms ${way} ${m.method} id=${p.requestId}${p.networkId ? ` network=${p.networkId}` : ''}${p.request ? ` ${p.request.method} ${new URL(p.request.url).host}` : ''}${p.response ? ` ${p.response.status} ${new URL(p.response.url).host}` : ''}${p.redirectResponse ? ` redirectResponse=${p.redirectResponse.status}` : ''}${p.redirectedRequestId ? ` redirectedRequestId=${p.redirectedRequestId}` : ''}${p.errorText ? ` ${p.errorText}` : ''}`);
  }
  for (const [at, , m] of parsed) if (m.method === 'Page.lifecycleEvent' && ['load', 'networkIdle'].includes(m.params.name) && first !== null && at > first - 50) rows.push(`    ${(at - first).toFixed(1).padStart(7)} ms got ${m.params.name}`);
  return rows.join('\n');
}
const order = () => {
  const parsed = kept.flatMap(([, text]) => { const m = /◀ RECV (\{.*\})/su.exec(text); if (!m) return []; try { return [JSON.parse(m[1])]; } catch { return []; } });
  const told = parsed.findIndex((m) => m.method === 'Network.requestWillBeSent' && m.params.redirectResponse !== undefined && /moved-file/u.test(m.params.request.url));
  if (told < 0) return 'never announced';
  const to = parsed[told].params.request.url;
  const hold = parsed.findIndex((m) => m.method === 'Fetch.requestPaused' && m.params.request.url === to);
  return hold < 0 ? 'never held' : hold < told ? 'hold first' : 'announced first';
};
for (const deal of [0, 20_000, 100_000, 200_000]) {
  globalThis.T876_DEAL = deal;
  for (const [name, hang] of [['old', false], ['new', false], ['new', true]]) {
    globalThis.T876_HANG = hang; const seen = {}; const n = deal === 200_000 ? 100 : 25;
    for (let i = 0; i < n; i += 1) {
      kept = [];
      const stands = await forms[name].pair();
      let outcome = 'missed';
      try { await forms[name].warm({ projects: [{ use: { baseURL: stands.site.origin } }] }, () => {}); } catch (error) { outcome = /something other than a read/u.test(error.message) ? 'caught' : `other: ${error.message.slice(0, 160)}`; }
      const k = `${order()}, ${outcome}, arrived ${stands.api.seen.length}`; seen[k] = (seen[k] ?? 0) + 1;
      await stands.close();
    }
    console.log(`RECORD ${new Date().toISOString().slice(11, 19)} ${deal} characters, ${name === 'old' ? "master's check" : 'fixed check'}, the read is ${hang ? 'hung up on' : 'answered'}: ${JSON.stringify(seen)}`);
  }
}
process.exit(0);
