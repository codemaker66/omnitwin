// T-876: the browser's own events for the redirected read, kept from Playwright's protocol log, for tries that missed
// the read and for a few that did not. One browser at a time.
process.env.DEBUG = 'pw:protocol';
process.env.DEBUG_COLORS = '0';
const { default: warmOld } = await import('./warm-old.ts');
const { default: warmNew } = await import('./warm-new.ts');
const oldStands = await import('./stands-old.ts');
const newStands = await import('./stands-new.ts');
const write = process.stderr.write.bind(process.stderr);
let kept = [];
process.stderr.write = (chunk, ...rest) => { const text = String(chunk); if (text.includes('pw:protocol')) { kept.push([performance.now(), text]); return true; } return write(chunk, ...rest); };
const forms = {
  old: { warm: warmOld, pair: () => oldStands.pair('its own origin', true) },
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
for (const name of ['old', 'new']) {
  let missed = 0, shownMissed = 0, shownHit = 0; const n = 60;
  for (let i = 0; i < n; i += 1) {
    kept = [];
    const stands = await forms[name].pair();
    let hit = false;
    try { await forms[name].warm({ projects: [{ use: { baseURL: stands.site.origin } }] }, () => {}); } catch (error) { hit = /something other than a read/u.test(error.message); if (!hit) console.log('other:', error.message.slice(0, 200)); }
    if (!hit) missed += 1;
    if ((!hit && shownMissed < 4) || (hit && shownHit < 2)) {
      if (hit) shownHit += 1; else shownMissed += 1;
      console.log(`  ${name} try ${i + 1}: ${hit ? 'failed as it must' : 'MISSED IT'}; site is ${new URL(stands.site.origin).host}, api is ${new URL(stands.api.origin).host}; arrived at the api ${stands.api.seen.length}\n${account()}`);
    }
    await stands.close();
  }
  console.log(`RECORD ${name}: missed ${missed} of ${n}`);
}
process.exit(0);
