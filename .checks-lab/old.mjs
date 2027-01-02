// Puts the test files as they were before this change beside today's in a copy of the repository: "zz-before-<name>", in the same folder.
//   node old.mjs <copy> <web|api>      from old.json: { "<path>": { as, commit | kept, change?: [[from, to]] } }; "kept" is a file of this folder
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
const [copy, pkg] = process.argv.slice(2), HERE = import.meta.dirname;
let put = 0;
for (const [path, { as, commit, kept, change = [] }] of Object.entries(JSON.parse(readFileSync(join(HERE, 'old.json'), 'utf8')))) {
  if (!path.startsWith(`packages/${pkg}/src/`)) continue;
  let text;
  if (kept !== undefined) text = readFileSync(join(HERE, kept), 'utf8');
  else {
    const got = spawnSync('git', ['show', `${commit}:${path}`], { encoding: 'utf8', maxBuffer: 1 << 28 });
    if (got.status !== 0) { console.log(`no ${path} in ${commit}: ${got.stderr}`); process.exit(1); }
    text = got.stdout;
  }
  for (const [from, to] of change) { if (!text.includes(from)) { console.log(`${path} does not say ${from}`); process.exit(1); } text = text.replaceAll(from, () => to); }
  writeFileSync(join(copy, as), text); put += 1;
}
console.log(`${put} old files stand beside today's`);
