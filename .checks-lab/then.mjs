// then.mjs <copy> : lays the files that this change touches, as they were before it, over a copy of the repository.
// then.json: { commit, files: { "<path>": null (take it from that public commit) | "<file of this folder>" } }
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
const [copy] = process.argv.slice(2), HERE = import.meta.dirname, { commit, files } = JSON.parse(readFileSync(join(HERE, 'then.json'), 'utf8'));
let put = 0, other = 0;
for (const [path, kept] of Object.entries(files)) {
  const now = readFileSync(join(copy, path));
  if (kept !== null) copyFileSync(join(HERE, kept), join(copy, path));
  else {
    const got = spawnSync('git', ['show', `${commit}:${path}`], { maxBuffer: 1 << 28 });
    if (got.status !== 0) { console.log(`no ${path} in ${commit}: ${got.stderr}`); process.exit(1); }
    writeFileSync(join(copy, path), got.stdout);
  }
  put += 1; if (!readFileSync(join(copy, path)).equals(now)) other += 1;
}
console.log(`${put} files as they were before, ${other} of them not as they are now`);
if (other !== put) process.exit(1);
