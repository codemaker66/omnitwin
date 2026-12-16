// T-876: the order in which Playwright loses a redirect hop's address, made certain. In this process alone, its own
// network manager is told of a redirect's later hop only after it has been told that the hop is held, which is an
// order the browser itself produces. Nothing else about it is changed. One browser at a time.
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(import.meta.url);
const core = path.dirname(createRequire(createRequire(require.resolve('@playwright/test')).resolve('playwright')).resolve('playwright-core/package.json'));
const { CRNetworkManager } = require(path.join(core, 'lib/server/chromium/crNetworkManager.js'));
const { default: warmOld } = await import('./warm-old.ts');
const { default: warmNew } = await import('./warm-new.ts');
const { pair } = await import('./stands-new.ts');
globalThis.T876_DEAL = 0;
const order = process.argv[2];
let turned = 0;
const proto = CRNetworkManager.prototype;
const told = proto._onRequestWillBeSent, held = proto._onRequestPaused;
proto._onRequestWillBeSent = function (info, event) {
  if (order === 'hold-first' && event.redirectResponse && !(this.t876Held ??= new Set()).has(event.requestId + event.request.url)) { (this.t876Told ??= new Map()).set(event.requestId + event.request.url, [info, event]); turned += 1; return; }
  told.call(this, info, event);
};
proto._onRequestPaused = function (info, event) {
  held.call(this, info, event);
  const key = event.networkId + event.request.url; (this.t876Held ??= new Set()).add(key);
  const waiting = this.t876Told?.get(key); if (waiting) { this.t876Told.delete(key); told.call(this, ...waiting); }
};
for (const [name, warm] of [["master's check", warmOld], ['fixed check', warmNew]]) {
  globalThis.T876_NO_WORKER = warm === warmOld; const seen = {}; turned = 0;
  for (let i = 0; i < 60; i += 1) {
    const stands = await pair('its own origin', true);
    let outcome = 'missed';
    try { await warm({ projects: [{ use: { baseURL: stands.site.origin } }] }, () => {}); } catch (error) { outcome = /something other than a read/u.test(error.message) ? 'caught' : `other: ${error.message.slice(0, 160)}`; }
    const k = `${outcome}, the page's read ${stands.api.seen.includes('GET /moved-file.json') ? 'arrived' : 'did not arrive'}`; seen[k] = (seen[k] ?? 0) + 1;
    await stands.close();
  }
  console.log(`FORCED ${order}, ${name}: ${JSON.stringify(seen)}; turned round by this file ${turned}, by the browser itself the rest`);
}
process.exit(0);
