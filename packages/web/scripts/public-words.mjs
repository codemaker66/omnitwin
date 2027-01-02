import { readFileSync, readdirSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';

// What a published page may never hold: a secret of the review pages' server. Asked by its value where the machine has
// it, and by its shape everywhere: the checks before a release run where no secret is known, so the value alone is
// never found there.
const SECRETS = ['CARD_REVIEW_DATABASE_URL', 'CARD_REVIEW_OWNER_TOKEN', 'CARD_REVIEW_RATE_SECRET'];
const SHAPES = [
  ['the address of a database with its password', /\bpostgres(?:ql)?:\/\/[^\s"'`<>/@]*:[^\s"'`<>@]*@/iu],
  ['a token for signing in', /\bBearer\s+[\w.~+/=-]{16,}/u],
  ['a setting of the review server', new RegExp(`\\b(?:${SECRETS.join('|')})["'\`]?\\s*[=:]\\s*["'\`]?[^\\s"'\`]`, 'u')],
];

/** What a text holds that only the server may know, in words and never the thing itself; null where there is nothing. */
export function privateIn(text, env = process.env) {
  const values = SECRETS.map((key) => env[key]).filter((value) => value && value !== '[SENSITIVE]');
  if (values.some((value) => text.includes(value))) return 'a secret of this machine';
  return SHAPES.find(([, shape]) => shape.test(text))?.[0] ?? null;
}

/** Reads every public text under a folder and calls `fail` with what is wrong; `base` is what its paths are named from. */
export function inspectPublicText(directory, base, fail) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) fail('symbolic links are not public collection assets');
    if (entry.isDirectory()) { inspectPublicText(path, base, fail); continue; }
    if (!['.html', '.js', '.json', '.css', '.md', '.txt', '.svg'].includes(extname(path))) continue;
    const found = privateIn(readFileSync(path, 'utf8'));
    if (found !== null) fail(`private data found in ${relative(base, path)}: ${found}`);
  }
}
