import assert from 'node:assert/strict';
import test from 'node:test';
import { canRunSteps, readWorkflow, runStep, workflowText } from './workflow-steps.mjs';

// The image check of ci.yml starts the API with the image's own command. Docker is a stand-in here: these cases hold what the
// step makes of its answers. Whether the real image comes up is what the step itself finds out, in CI.

const STEP = readWorkflow(workflowText('ci.yml')).jobs.get('native-image').step("Start the API with the image's own command, as far as it goes without a database");
const IMAGE = `sha256:${'a'.repeat(64)}`;
/** Docker, answering as it is told: after how many questions the API answers, and whether the container is still there. */
const docker = `echo "$*" >> asked.txt
case "$1" in
  run) echo c0ffee ;;
  exec) [ "$(grep -c '^exec' asked.txt)" -gt "$SILENT_FOR" ] && echo '{"status":"ok"}' ;;
  ps) [ "$STAYS" = yes ] && echo c0ffee || true ;;
  logs) echo 'what the API wrote'; echo 'and its errors' >&2 ;;
  rm) ;;
  *) exit 9 ;;
esac`;
const run = (SILENT_FOR, STAYS, keep = 'asked.txt', programs = {}) => runStep(STEP, { env: { SILENT_FOR: String(SILENT_FOR), STAYS, RUNNER_TEMP: '.' },
  programs: { docker, sleep: 'true', ...programs }, files: { 'native-image-results/image-id.txt': IMAGE }, keep });

test('nothing takes the place of the image\'s own start command, and it has no network', (t) => {
  if (!canRunSteps(t)) return;
  const { status, kept } = run(0, 'yes');
  assert.equal(status, 0);
  const [started] = kept.split('\n');
  // The image is the last word: whatever followed it would be run instead of its own command.
  assert.match(started, new RegExp(`^run --detach --network none .* ${IMAGE}$`, 'u'));
  assert.doesNotMatch(started, /--entrypoint/u);
  assert.match(kept, /^exec c0ffee wget -q -T 5 -t 1 -O - http:\/\/127\.0\.0\.1:3001\/health\/live$/mu);
  assert.match(kept, /^rm --force c0ffee$/mu);
});

test('the API may take a moment to come up, and what it said is kept', (t) => {
  if (!canRunSteps(t)) return;
  const { status, stdout, kept } = run(7, 'yes', 'native-image-results/start-log.txt');
  assert.equal(status, 0);
  assert.match(stdout, /says: \{"status":"ok"\}/u);
  assert.equal(kept, 'what the API wrote\nand its errors\n');
});

test('an API that stops, never answers or cannot be started at all fails the check, with what it wrote', (t) => {
  if (!canRunSteps(t)) return;
  const stopped = run(99, 'no'), silent = run(99, 'yes');
  for (const { status, stdout } of [stopped, silent]) {
    assert.equal(status, 1);
    assert.match(stdout, /^::error::The API did not come up with the image's own start command/mu);
    assert.match(stdout, /what the API wrote/u);
  }
  // One that has stopped is not asked sixty times.
  const asked = ({ kept }) => kept.split('\n').filter((line) => line.startsWith('exec')).length;
  assert.deepEqual([asked(stopped), asked(silent)], [1, 60]);
  assert.notEqual(run(0, 'yes', null, { docker: 'exit 125' }).status, 0);
});

test('the settings it starts with are made up, and complete but for the database', (t) => {
  if (!canRunSteps(t)) return;
  const { kept } = run(0, 'yes', 'made-up-settings');
  const settings = Object.fromEntries(kept.trimEnd().split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  // What the API asks for before it starts in production, written out here from packages/api/src/env.ts: without one of them it
  // stops there. One more that it asks for some day shows in the step itself, whose image then does not come up.
  const bucket = (whose, last) => ['ACCOUNT_ID', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY', last].map((name) => `${whose}_R2_${name}`);
  assert.deepEqual(Object.keys(settings).sort(), ['DATABASE_URL', 'CLERK_SECRET_KEY', 'CLERK_WEBHOOK_SECRET', 'FRONTEND_URL', 'PUBLIC_API_ORIGIN',
    ...bucket('RUNTIME_PROFILE', 'PRIVATE_BUCKET'), ...bucket('PRIVATE_UPLOADS', 'BUCKET')].sort());
  // A port of its own machine that nobody listens on: the image has no network, and this could name no real database anyway.
  assert.equal(new URL(settings.DATABASE_URL).host, '127.0.0.1:1');
  for (const [name, value] of Object.entries(settings)) assert.match(value, /made-up|\.example\.invalid$|^postgresql:\/\/nobody:nothing@127\.0\.0\.1:1\/nowhere$/u, name);
  assert.equal(STEP.env.DATABASE_URL, undefined);
});
