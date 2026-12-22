import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * A scratch git repository for the tests of the scope rules (record-only-scope.test.mjs and
 * package-scope.test.mjs), which try each rule on real commits.
 */
export function repository(prefix = 'record-scope-') {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'Scope Test', GIT_AUTHOR_EMAIL: 'scope@example.invalid',
      GIT_COMMITTER_NAME: 'Scope Test', GIT_COMMITTER_EMAIL: 'scope@example.invalid' } }).trim();
  git('init', '--quiet');
  git('config', 'core.autocrlf', 'false');
  const commit = (files, message) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    git('add', '--all'); git('commit', '--quiet', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  // Commits one entry straight from the index, so a test can make a tree that a working folder
  // could not hold on every system: a symlink, a submodule, a name with a colon.
  const commitEntry = (mode, path, message) => {
    const oid = mode === '160000' ? git('rev-parse', 'HEAD') : execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: root, encoding: 'utf8', input: 'entry\n' }).trim();
    git('-c', 'core.protectNTFS=false', '-c', 'core.protectHFS=false', 'update-index', '--add', '--cacheinfo', `${mode},${oid},${path}`);
    git('commit', '--quiet', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  return { root, git, commit, commitEntry, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
