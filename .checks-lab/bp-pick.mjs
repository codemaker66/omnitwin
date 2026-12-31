// node bp-pick.mjs <list.json> <skip list or -> <share> <of> <files in a group> <folder> : deals the test files that lost lines out to the shares, the heaviest first,
// and cuts this share into groups that are worked one after another, so that whatever is done when the time is up is done completely.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const [list, skip, share, of, size, out] = process.argv.slice(2); const N = Number(of), S = Number(share), G = Number(size);
const no = new Set(skip !== '-' && existsSync(skip) ? readFileSync(skip, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) : []);
const all = JSON.parse(readFileSync(list, 'utf8')).filter(([p]) => !no.has(p) && !/postgres/.test(p)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
const bins = Array.from({ length: N }, () => ({ w: 0, l: [] })); for (const [p, n] of all) { const b = bins.reduce((x, y) => (y.w < x.w ? y : x)); b.l.push([p, n]); b.w += n + 15; }
const mine = bins[S - 1].l; const k = Math.max(1, Math.ceil(mine.length / G)); const groups = Array.from({ length: k }, () => []); mine.forEach(([p], i) => { const r = Math.floor(i / k) % 2 === 0 ? i % k : k - 1 - (i % k); groups[r].push(p); });
groups.forEach((g, i) => writeFileSync(`${out}/group-${i + 1}.json`, JSON.stringify(g, null, 1)));
console.log(`share ${S} of ${N}: ${mine.length} of ${all.length} test files (${no.size} left out by name), in ${k} groups: ${groups.map((g) => g.length).join(', ')}`);
