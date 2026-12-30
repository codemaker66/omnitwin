// node bp-named.mjs <file with the groups> <share> <folder> : writes the groups of one share, each with its own settings.  { "<share>": [ { "files": […], "focus": {…} }, … ] }
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'; const [file, share, out] = process.argv.slice(2); const l = JSON.parse(readFileSync(file, 'utf8'))[share];
l.forEach((g, i) => { writeFileSync(`${out}/group-${i + 1}.json`, JSON.stringify(g.files, null, 1)); mkdirSync(`${out}/g${i + 1}`, { recursive: true }); writeFileSync(`${out}/g${i + 1}/focus.json`, JSON.stringify(g.focus)); });
console.log(`share ${share}: ${new Set(l.flatMap((g) => g.files)).size} test files in ${l.length} groups by name: ${l.map((g) => g.files.length).join(', ')}`);
