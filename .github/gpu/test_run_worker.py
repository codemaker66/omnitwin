"""Read-boundary regressions; no browser, GPU, network or publication."""
import datetime
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import sys
import tempfile
import types
import unittest
from unittest import mock

_spec = importlib.util.spec_from_file_location('run_worker', Path(__file__).with_name('run-worker.py'))
run_worker = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(run_worker)


class WorkerReadBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.workspace = self.root / 'source'
        (self.workspace / 'packages/web').mkdir(parents=True)
        self.file = self.workspace / 'app.txt'
        self.file.write_bytes(b'reviewed source\n')
        self.source = {'commitSha': 'a' * 40, 'treeSha': 'b' * 40,
                       'sourceHashes': {'app.txt': hashlib.sha256(self.file.read_bytes()).hexdigest()}}

    def test_exact_source_is_accepted(self):
        self.assertEqual(run_worker.source_check(self.workspace, self.source)['checkedFiles'], 1)

    def test_uncommitted_runner_cannot_execute(self):
        with self.assertRaises(ValueError):
            run_worker.runner_check(self.source)

    def test_runner_matches_all_four_committed_helpers(self):
        hashes = {'.github/gpu/' + name: run_worker.digest(run_worker.HERE / name)
                  for name in run_worker.RUNNER_FILES}
        self.assertEqual(len(run_worker.runner_check({'sourceHashes': hashes})), 4)
        hashes['.github/gpu/worker-inner.sh'] = '0' * 64
        with self.assertRaises(ValueError):
            run_worker.runner_check({'sourceHashes': hashes})

    def test_mutated_source_is_rejected(self):
        self.file.write_bytes(b'changed source\n')
        with self.assertRaises(ValueError):
            run_worker.source_check(self.workspace, self.source)

    def test_untracked_production_environment_is_rejected(self):
        (self.workspace / 'packages/web/.env.local').write_text('SECRET=fake-test-value')
        with self.assertRaises(ValueError):
            run_worker.source_check(self.workspace, self.source)

    def test_untracked_vite_javascript_override_is_rejected(self):
        (self.workspace / 'packages/web/vite.config.js').write_text('export default {}')
        with self.assertRaises(ValueError):
            run_worker.source_check(self.workspace, self.source)

    def test_parent_symlink_cannot_escape_source(self):
        outside = self.root / 'outside'
        outside.mkdir()
        (outside / 'file.txt').write_bytes(b'reviewed source\n')
        (self.workspace / 'link').symlink_to(outside, target_is_directory=True)
        self.source['sourceHashes'] = {'link/file.txt': self.source['sourceHashes']['app.txt']}
        with self.assertRaises(ValueError):
            run_worker.source_check(self.workspace, self.source)

    def test_parent_traversal_cannot_escape_source(self):
        (self.root / 'file.txt').write_bytes(b'reviewed source\n')
        self.source['sourceHashes'] = {'../file.txt': self.source['sourceHashes']['app.txt']}
        with self.assertRaises(ValueError):
            run_worker.source_check(self.workspace, self.source)

    def test_json_symlink_is_rejected(self):
        target = self.root / 'input.json'
        target.write_text(json.dumps({'safe': True}))
        link = self.root / 'link.json'
        link.symlink_to(target)
        with self.assertRaises(ValueError):
            run_worker.read_json(link)

    def test_missing_json_is_rejected(self):
        with self.assertRaises(ValueError):
            run_worker.read_json(self.root / 'missing.json')

    def test_large_json_is_rejected(self):
        path = self.root / 'too-large.json'
        with path.open('wb') as stream:
            stream.truncate(run_worker.MAX_REQUEST_FILE + 1)
        with self.assertRaises(ValueError):
            run_worker.read_json(path)


class WorkerRunTests(unittest.TestCase):
    """The whole controller on a made-up request. The command that would start the browser is a stand-in."""

    EXPIRY = 1_800_000_000

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.workspace, self.request_dir = self.root / 'workspace', self.root / 'request'
        for name in ['workspace/.github/gpu', 'workspace/node_modules', 'workspace/packages/web/node_modules', 'request']:
            (self.root / name).mkdir(parents=True)
        for name in run_worker.RUNNER_FILES:
            shutil.copyfile(run_worker.HERE / name, self.workspace / '.github/gpu' / name)
        for name in ['bwrap', 'browser-cache', 'pnpm']:
            (self.root / name).write_bytes(b'stand-in')
        source = {'commitSha': 'a' * 40, 'treeSha': 'b' * 40, 'sourceHashes': {
            '.github/gpu/' + name: run_worker.digest(run_worker.HERE / name) for name in run_worker.RUNNER_FILES}}
        self.trusted = {'schemaVersion': 1, 'runNonce': 'S' * 32, 'source': source}
        self.write('trusted.json', self.trusted)
        expires = datetime.datetime.fromtimestamp(self.EXPIRY, datetime.timezone.utc)
        self.request = {'runNonce': 'S' * 32, 'sourceCommit': 'a' * 40, 'sourceTree': 'b' * 40,
                        'expiresAt': expires.strftime('%Y-%m-%dT%H:%M:%S.000Z'), 'trustedSha256': self.sha('trusted.json')}
        self.write('request.json', self.request)
        self.ready = {'schemaVersion': 1, 'requestSha256': self.sha('request.json'), 'trustedSha256': self.sha('trusted.json')}
        self.write('READY.json', self.ready)

    def write(self, name, value):
        (self.request_dir / name).write_text(json.dumps(value, indent=2) + '\n', encoding='utf8')

    def sha(self, name):
        return run_worker.digest(self.request_dir / name)

    def run_with(self, *left):
        """Runs main() with the request's remaining seconds as each look at the clock finds them, the last one again and
        again. Gives the command that was started, or None, and the request files that were opened, in order."""
        looks, opened, started = list(left), [], []
        real_open = Path.open

        def clock():
            return self.EXPIRY - (looks.pop(0) if len(looks) > 1 else looks[0])

        def noted_open(path, *args, **kwargs):
            if path.parent == self.request_dir:
                opened.append(path.name)
            return real_open(path, *args, **kwargs)

        def start(command, **_):
            started.append(command)
            return types.SimpleNamespace(returncode=0)

        arguments = ['run-worker.py']
        for name in ['workspace', 'output', 'bwrap', 'browser-cache', 'pnpm', 'lease']:
            arguments += ['--' + name, str(self.root / name)]
        arguments += ['--request-dir', str(self.request_dir)]
        failure = None
        with mock.patch.object(run_worker, 'BWRAP_SHA256', run_worker.digest(self.root / 'bwrap')), \
                mock.patch.object(sys, 'argv', arguments), mock.patch.object(run_worker.time, 'time', clock), \
                mock.patch.object(run_worker.subprocess, 'run', start), mock.patch.object(Path, 'open', noted_open), \
                mock.patch.object(run_worker, 'print', create=True):
            try:
                run_worker.main()
            except ValueError as error:
                failure = str(error)
        return types.SimpleNamespace(failure=failure, command=started[0] if started else None, opened=opened)

    def assert_nothing_began(self, result, why):
        self.assertRegex(result.failure or 'it ran', why)
        self.assertIsNone(result.command)
        self.assertFalse((self.root / 'output').exists())

    def test_whole_request_runs_and_each_of_its_files_is_read_once(self):
        result = self.run_with(1_000)
        self.assertIsNone(result.failure)
        self.assertEqual(result.command[:4], ['timeout', '--signal=TERM', '--kill-after=5s', '180s'])
        self.assertEqual(result.opened, ['request.json', 'trusted.json', 'READY.json'])
        execution = json.loads((self.root / 'output/execution.json').read_bytes())
        self.assertEqual(execution['requestSha256'], self.sha('request.json'))

    def test_folder_without_its_marker_is_refused_before_the_lease(self):
        (self.request_dir / 'READY.json').unlink()
        self.assert_nothing_began(self.run_with(1_000), 'READY.json is missing')
        self.assertFalse((self.root / 'lease').exists())

    def test_marker_that_names_other_files_is_refused_before_the_lease(self):
        for change in [{'requestSha256': '0' * 64}, {'trustedSha256': '0' * 64}, {'schemaVersion': 2}, {'more': True}]:
            self.write('READY.json', {**self.ready, **change})
            self.assert_nothing_began(self.run_with(1_000), 'incomplete or changed')
        self.write('READY.json', [])
        self.assert_nothing_began(self.run_with(1_000), 'incomplete or changed')
        self.assertFalse((self.root / 'lease').exists())

    def test_trusted_file_that_the_request_does_not_name_is_refused(self):
        self.write('trusted.json', {**self.trusted, 'more': True})
        self.write('READY.json', {**self.ready, 'trustedSha256': self.sha('trusted.json')})
        self.assert_nothing_began(self.run_with(1_000), 'Request binding mismatch')

    def test_large_request_file_is_refused_before_any_of_it_is_read(self):
        with (self.request_dir / 'request.json').open('wb') as stream:
            stream.truncate(run_worker.MAX_REQUEST_FILE + 1)
        result = self.run_with(1_000)
        self.assert_nothing_began(result, 'request.json is missing, no plain file or over 2097152 bytes')
        self.assertEqual(result.opened, [])

    def test_expired_request_is_refused_before_the_lease(self):
        for left in [-1, 0, 0.5]:
            self.assert_nothing_began(self.run_with(left), '^Request expired$')
        self.assertFalse((self.root / 'lease').exists())

    def test_request_that_expires_while_the_source_is_checked_starts_nothing(self):
        self.assert_nothing_began(self.run_with(1, -1), '^Request expired$')

    def test_run_is_given_no_longer_than_the_request_lives(self):
        self.assertEqual(self.run_with(300, 95.7).command[3], '95s')


if __name__ == '__main__':
    unittest.main()
