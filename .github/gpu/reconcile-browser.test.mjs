import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { BROWSER_POLICY, distDigest, finalGpuExpectations, listedCaseIds, parseCaseList, readGpuScope, reconcileBrowser,
  requireSuccessfulJobs } from './reconcile-browser.mjs';
import { makeRequest, validateRequest } from './hosted-gate.mjs';

const baseline = JSON.parse(readFileSync(new URL('./browser-baseline.json', import.meta.url), 'utf8'));
const builtSiteList = readFileSync(new URL('./built-site-tests.txt', import.meta.url), 'utf8');
const expected = { repository: 'codemaker66/omnitwin', runId: '12345', runAttempt: '2',
  commitSha: 'a'.repeat(40), treeSha: 'b'.repeat(40), runUrl: 'https://github.com/codemaker66/omnitwin/actions/runs/12345',
  distSha256: '9'.repeat(64) };
const PREVIEW = 'pnpm exec vite preview --host 127.0.0.1 --port 4176';

// Synthetic reports use the retained identities and expected statuses, but they
// are unit fixtures only. They never become hosted or hardware evidence.
function report(rows, shard, execution = false) {
  const root = { config: { version: BROWSER_POLICY.playwright, shard, workers: 1,
    updateSnapshots: 'none', projects: [{ id: 'chromium', repeatEach: 1 }],
    metadata: { ci: { commitHash: expected.commitSha, buildHref: expected.runUrl }, gitCommit: { hash: expected.commitSha } } },
  errors: [], suites: [], stats: { expected: 0, unexpected: 0, flaky: 0, skipped: 0 } };
  for (const row of rows) {
    let children = root.suites, parent;
    for (const title of row.suitePath) {
      parent = children.find((entry) => entry.title === title);
      if (!parent) { parent = { title, suites: [], specs: [] }; children.push(parent); }
      children = parent.suites;
    }
    const status = row.expectedStatus === 'skipped' ? 'skipped' : 'expected';
    parent.specs.push({ id: row.id, file: row.file, title: row.title,
      tests: [{ projectId: row.project, expectedStatus: row.expectedStatus,
        results: execution ? [{ status: row.expectedStatus, retry: 0, duration: 20 }] : [],
        status: execution ? status : 'skipped' }] });
    if (execution) root.stats[status]++;
  }
  return root;
}

const builtSiteIds = listedCaseIds(baseline.cases, parseCaseList(builtSiteList, 'built-site list'), 'built-site list');
function builtSiteArtifacts(rows) {
  const results = report(rows, null, true);
  results.config.webServer = { command: PREVIEW, url: 'http://127.0.0.1:4176' };
  return { inventory: report(rows, null), results, inventorySha256: 'e'.repeat(64), resultsSha256: 'f'.repeat(64),
    identity: { schemaVersion: 1, ...expected, partition: 'built-site', inventorySha256: 'e'.repeat(64), resultsSha256: 'f'.repeat(64) } };
}
function fixture() {
  const cpu = baseline.cases.filter((row) => row.file !== BROWSER_POLICY.gpuFile && !builtSiteIds.includes(row.id));
  const gpu = baseline.cases.filter((row) => row.file === BROWSER_POLICY.gpuFile);
  const built = baseline.cases.filter((row) => builtSiteIds.includes(row.id));
  return { inventory: report(baseline.cases, null), baseline: structuredClone(baseline), expected: structuredClone(expected),
    builtSite: builtSiteArtifacts(built), builtSiteList,
    gpuReport: report(gpu, null, true), cpuShards: Array.from({ length: BROWSER_POLICY.cpuShards }, (_, index) => index + 1).map((shard) => {
      const rows = cpu.filter((_, index) => index % BROWSER_POLICY.cpuShards === shard - 1);
      return { inventory: report(rows, { current: shard, total: BROWSER_POLICY.cpuShards }),
        results: report(rows, { current: shard, total: BROWSER_POLICY.cpuShards }, true), inventorySha256: 'c'.repeat(64), resultsSha256: 'd'.repeat(64),
        identity: { schemaVersion: 1, ...expected, shard, inventorySha256: 'c'.repeat(64), resultsSha256: 'd'.repeat(64) } };
    }) };
}

function specs(report) {
  const rows = [];
  function walk(suites) { for (const suite of suites) { rows.push(...suite.specs); walk(suite.suites ?? []); } }
  walk(report.suites); return rows;
}
function testRow(input, expectedStatus = 'passed') {
  for (const shard of input.cpuShards) {
    const spec = specs(shard.results).find((entry) => entry.tests[0].expectedStatus === expectedStatus);
    if (spec) return { shard, spec, test: spec.tests[0] };
  }
  throw new Error('fixture case not found');
}
function rejected(title, mutate, pattern) {
  test(title, () => { const input = fixture(); mutate(input); assert.throws(() => reconcileBrowser(input), pattern); });
}

test('the full 507 union requires 501 CPU, the one built-site case and all 5 GPU, with the original 54 skips and 4 executed expected failures', () => {
  const result = reconcileBrowser(fixture());
  assert.equal(result.verdict, 'complete-browser-gate-passed');
  assert.deepEqual(result.gpuScope, { required: true, cases: 5, executed: 5 });
  assert.deepEqual(result.totals, { inventory: 507, cpu: 501, builtSite: 1, gpu: 5, ordinaryPasses: 449,
    expectedFailures: 4, originalSkips: 54, failed: 0, flaky: 0, retries: 0,
    missing: 0, duplicated: 0, interrupted: 0, unrun: 0 });
});

test('outside the GPU scope the complete CPU partition passes and the five GPU cases are not in scope, not passed', () => {
  const input = fixture();
  const result = reconcileBrowser({ ...input, gpuReport: null, gpuRequired: false });
  assert.equal(result.verdict, 'cpu-browser-gate-passed-gpu-not-in-scope');
  assert.deepEqual(result.gpuScope, { required: false, cases: 5, executed: 0 });
  assert.equal(result.totals.cpu, 501);
  assert.equal(result.totals.builtSite, 1);
  assert.equal(result.totals.gpu, 0);
  assert.equal(result.totals.ordinaryPasses, 444);
  assert.match(result.limits.at(-1), /not in scope, not passed/);
});
rejected('outside the GPU scope a missing CPU case still fails', (input) => {
  input.gpuReport = null; input.gpuRequired = false;
  input.cpuShards[0].inventory.suites.shift();
}, /missing or extra/);
rejected('outside the GPU scope a GPU report cannot stand in for the decision', (input) => { input.gpuRequired = false; }, /cannot stand in/);
rejected('outside the GPU scope the built-site case is still required', (input) => {
  input.gpuReport = null; input.gpuRequired = false;
  input.builtSite = builtSiteArtifacts([]);
}, /built-site partition: missing or extra/);
rejected('inside the GPU scope a missing GPU report fails', (input) => { input.gpuReport = null; }, /authenticated GPU report is required/);
rejected('a missing GPU scope decision fails', (input) => { input.gpuRequired = 'false'; }, /GPU scope decision missing/);

test('the GPU scope decision must be well formed, for this commit and consistent with its reasons', () => {
  const scope = { schemaVersion: 1, policy: 'venviewer-gpu-scope-v1', head: expected.commitSha, required: false, reasons: [] };
  assert.equal(readGpuScope(scope, expected), false);
  assert.equal(readGpuScope({ ...scope, required: true, reasons: [{ path: 'packages/web/src/twin/TwinViewer.tsx', rule: 'tour' }] }, expected), true);
  assert.throws(() => readGpuScope({ ...scope, policy: 'other' }, expected), /invalid GPU scope/);
  assert.throws(() => readGpuScope({ ...scope, head: 'e'.repeat(40) }, expected), /another commit/);
  assert.throws(() => readGpuScope({ ...scope, reasons: [{ path: 'x', rule: 'tour' }] }, expected), /inconsistent/);
  assert.throws(() => readGpuScope({ ...scope, required: true }, expected), /inconsistent/);
});

// The README opens by saying how many cases the inventory holds and how they are divided. An
// admission changes the policy's numbers, and that sentence has been left behind before, so it
// is read here: the four numbers it states, the two in figures and the two in words, or nothing
// when the sentence is not there to be read.
const COUNT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const countOf = (word) => (/^\d+$/u.test(word) ? Number(word) : COUNT_WORDS.indexOf(word.toLowerCase()));
function statedCounts(readme) {
  const stated = /The reviewed browser inventory has (\d+) cases\. (\w+) hosted CPU shards execute (\d+) cases, a hosted built-site job executes (\w+), and the (\w+) Twin performance cases execute/u
    .exec(readme.replace(/\s+/gu, ' '));
  return stated === null ? null
    : { total: Number(stated[1]), cpuShards: countOf(stated[2]), cpu: Number(stated[3]), builtSite: countOf(stated[4]), gpu: countOf(stated[5]) };
}
test('the README opens with the counts the policy holds', () => {
  const held = { total: BROWSER_POLICY.total, cpuShards: BROWSER_POLICY.cpuShards, cpu: BROWSER_POLICY.cpu,
    builtSite: BROWSER_POLICY.builtSite, gpu: BROWSER_POLICY.gpu };
  assert.deepEqual(statedCounts(readFileSync(new URL('./README.md', import.meta.url), 'utf8')), held,
    'the opening sentence of .github/gpu/README.md and BROWSER_POLICY disagree: an admission changes both, and a reworded sentence changes this test with it');
  // The reading itself: other counts read as other counts, across a line break and in figures or
  // words, and a sentence that says it another way reads as nothing, which is never what the policy holds.
  assert.deepEqual(statedCounts('# Title\n\nThe reviewed browser inventory has 450 cases. Eight hosted CPU shards execute\n444 cases, a hosted built-site job executes one, and the five Twin performance cases execute on the card.'),
    { total: 450, cpuShards: 8, cpu: 444, builtSite: 1, gpu: 5 });
  assert.deepEqual(statedCounts('The reviewed browser inventory has 12 cases. 3 hosted CPU shards execute 8 cases, a hosted built-site job executes 2, and the Two Twin performance cases execute on the card.'),
    { total: 12, cpuShards: 3, cpu: 8, builtSite: 2, gpu: 2 });
  assert.equal(statedCounts('The inventory holds 450 cases, 445 of them on eight CPU shards.'), null);
  assert.equal(statedCounts('The reviewed browser inventory has many cases. Eight hosted CPU shards execute 444 cases, a hosted built-site job executes one, and the five Twin performance cases execute on the card.'), null);
  // The sentence as it stood before the built-site job, which no longer says how the cases are divided.
  assert.equal(statedCounts('The reviewed browser inventory has 467 cases. Eight hosted CPU shards execute 462 cases; the five Twin performance cases execute on the card.'), null);
});

const approvedSheetAdditions = [
  'd04ac5b0eb52f15c1dda-b7dfb525a73709529c30',
  'd04ac5b0eb52f15c1dda-78f7a968c6554c1a7848',
  'd04ac5b0eb52f15c1dda-3381bf636d92993e3b62',
];
test('the approved-sheet inventory admission adds exactly three ordinary Hallkeeper cases', () => {
  assert.equal(baseline.inventoryAdmissions.length, 90);
  assert.deepEqual(baseline.inventoryAdmissions[0].caseIds, [...approvedSheetAdditions].sort());
  for (const id of approvedSheetAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'hallkeeper.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
});
for (const id of approvedSheetAdditions) {
  rejected(`new approved-sheet case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const enquiriesDeskAdditions = [
  '56d246b2b7e3b26e1a5b-a722a3056e8d7fb868a8',
  '56d246b2b7e3b26e1a5b-d947bd593a7261e63c26',
  '56d246b2b7e3b26e1a5b-2ee24d7db2e8644a450f',
];
test('the Enquiries desk inventory admission adds exactly three ordinary paging and triage cases', () => {
  const admission = baseline.inventoryAdmissions[1];
  assert.equal(admission.date, '2026-09-26');
  assert.equal(admission.sourceFile, 'packages/web/e2e/enquiries-list-paging.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [...enquiriesDeskAdditions].sort());
  for (const id of enquiriesDeskAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'enquiries-list-paging.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
});
for (const id of enquiriesDeskAdditions) {
  rejected(`new Enquiries desk case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const managerRestatement = '2a7be7d54f62686846cb-58cc5679eec69ffec6a7';
const retiredExecutiveCase = '2a7be7d54f62686846cb-8265ef7314e9066c80fb';
test('the role vocabulary admission replaces the retired executive case one for one', () => {
  const admission = baseline.inventoryAdmissions[2];
  assert.equal(admission.date, '2026-09-26');
  assert.equal(admission.sourceFile, 'packages/web/e2e/button-action-audit.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [managerRestatement]);
  assert.equal(baseline.cases.some((entry) => entry.id === retiredExecutiveCase), false);
  const row = baseline.cases.find((entry) => entry.id === managerRestatement);
  assert.equal(row?.file, 'button-action-audit.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the manager restatement cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === managerRestatement);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
rejected('the retired executive identity cannot come back', (input) => {
  specs(input.inventory).find((row) => row.id === managerRestatement).id = retiredExecutiveCase;
}, /missing or extra/);
const frontDoorAdditions = [
  '87761e13124b3ec60b88-54331050a4e4e5daa3ad',
  '87761e13124b3ec60b88-5dafcbe99c38ba7d6fa4',
  '87761e13124b3ec60b88-5ef777fb2ff1af133fa7',
  '87761e13124b3ec60b88-b156cb90e948bf3e6bb0',
  '87761e13124b3ec60b88-b366ac1306fa98f80f89',
  '87761e13124b3ec60b88-cfc541647b682352b7b0',
];
const retiredRiteCases = [
  '9c15d4faad25ce62ae44-292eb8734eeaf3aa8b29',
  '9c15d4faad25ce62ae44-47b818eb1a47a7096fef',
  '9c15d4faad25ce62ae44-59443cffc153ce0d39b9',
  '9c15d4faad25ce62ae44-5a8986d3b416c37c0306',
  '9c15d4faad25ce62ae44-9e802feeec6712050fbb',
  '9c15d4faad25ce62ae44-a1d49f20f71860af2d42',
];
test('the front door admission replaces the Rite responsive cases one for one', () => {
  const admission = baseline.inventoryAdmissions[3];
  assert.equal(admission.date, '2026-09-26');
  assert.equal(admission.sourceFile, 'packages/web/e2e/front-door-responsive.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [...frontDoorAdditions].sort());
  for (const id of frontDoorAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'front-door-responsive.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  for (const id of retiredRiteCases) assert.equal(baseline.cases.some((entry) => entry.id === id), false);
  assert.equal(baseline.cases.filter((entry) => entry.file === 'landing-rite-responsive.spec.ts').length, 0);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of frontDoorAdditions) {
  rejected(`new front door case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
rejected('a retired Rite identity cannot come back', (input) => {
  specs(input.inventory).find((row) => row.id === frontDoorAdditions[0]).id = retiredRiteCases[0];
}, /missing or extra/);
const composerRestatement = '2a7be7d54f62686846cb-b5882cfaa717d60c4bb7';
const retiredShowcaseCase = '2a7be7d54f62686846cb-86e7512f5819faee972d';
test('the composer restatement replaces the retired room showcase case one for one', () => {
  const admission = baseline.inventoryAdmissions[4];
  assert.equal(admission.date, '2026-09-26');
  assert.equal(admission.sourceFile, 'packages/web/e2e/button-action-audit.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [composerRestatement]);
  assert.equal(baseline.cases.some((entry) => entry.id === retiredShowcaseCase), false);
  const row = baseline.cases.find((entry) => entry.id === composerRestatement);
  assert.equal(row?.file, 'button-action-audit.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the composer restatement cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === composerRestatement);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
rejected('the retired room showcase identity cannot come back', (input) => {
  specs(input.inventory).find((row) => row.id === composerRestatement).id = retiredShowcaseCase;
}, /missing or extra/);
const diaryTimetableAdditions = [
  '7bffe49ce87053aabb53-e28d53e66163015b7bc1',
  '7bffe49ce87053aabb53-0c089f96b25fad709433',
];
test('the Diary timetable inventory admission adds exactly two ordinary Diary cases', () => {
  const admission = baseline.inventoryAdmissions[5];
  assert.equal(admission.date, '2026-09-26');
  assert.equal(admission.sourceFile, 'packages/web/e2e/diary-timetable.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [...diaryTimetableAdditions].sort());
  for (const id of diaryTimetableAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'diary-timetable.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of diaryTimetableAdditions) {
  rejected(`new Diary timetable case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const dashboardPhoneAddition = '2a7be7d54f62686846cb-ac2aff39c47cf155b19e';
test('the dashboard phone admission adds exactly one ordinary button-audit case', () => {
  const admission = baseline.inventoryAdmissions[6];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/button-action-audit.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [dashboardPhoneAddition]);
  const row = baseline.cases.find((entry) => entry.id === dashboardPhoneAddition);
  assert.equal(row?.file, 'button-action-audit.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the dashboard phone case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === dashboardPhoneAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const loadoutCaptionAddition = '2a7be7d54f62686846cb-3c8558010ac96be320bd';
test('the loadout caption admission adds exactly one ordinary button-audit case', () => {
  const admission = baseline.inventoryAdmissions[7];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/button-action-audit.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [loadoutCaptionAddition]);
  const row = baseline.cases.find((entry) => entry.id === loadoutCaptionAddition);
  assert.equal(row?.file, 'button-action-audit.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the loadout caption case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === loadoutCaptionAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const diarySteadyAddition = '7bffe49ce87053aabb53-e85128afb7e7ef756469';
test('the steady Diary admission adds exactly one ordinary timetable case', () => {
  const admission = baseline.inventoryAdmissions[8];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/diary-timetable.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [diarySteadyAddition]);
  const row = baseline.cases.find((entry) => entry.id === diarySteadyAddition);
  assert.equal(row?.file, 'diary-timetable.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the steady Diary case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === diarySteadyAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const diaryReadableAddition = '7bffe49ce87053aabb53-1976117654afc8f112b7';
test('the readable Diary admission adds exactly one ordinary timetable case', () => {
  const admission = baseline.inventoryAdmissions[9];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/diary-timetable.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [diaryReadableAddition]);
  const row = baseline.cases.find((entry) => entry.id === diaryReadableAddition);
  assert.equal(row?.file, 'diary-timetable.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the readable Diary case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === diaryReadableAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const diaryGoToAddition = '7bffe49ce87053aabb53-6009b1633e255c3a44d8';
test('the Go to date admission adds exactly one ordinary timetable case', () => {
  const admission = baseline.inventoryAdmissions[10];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/diary-timetable.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [diaryGoToAddition]);
  const row = baseline.cases.find((entry) => entry.id === diaryGoToAddition);
  assert.equal(row?.file, 'diary-timetable.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the Go to date case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === diaryGoToAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const sheetOnAPhoneAddition = 'd04ac5b0eb52f15c1dda-3671875dd8bd93721565';
test('the sheet-on-a-phone admission adds exactly one ordinary Hallkeeper case', () => {
  const admission = baseline.inventoryAdmissions[11];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/hallkeeper.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [sheetOnAPhoneAddition]);
  const row = baseline.cases.find((entry) => entry.id === sheetOnAPhoneAddition);
  assert.equal(row?.file, 'hallkeeper.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the sheet-on-a-phone case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === sheetOnAPhoneAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const factsInViewAddition = 'd04ac5b0eb52f15c1dda-0f82e100d17e356ec5b9';
test('the facts-in-view admission adds exactly one ordinary Hallkeeper case', () => {
  const admission = baseline.inventoryAdmissions[12];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/hallkeeper.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [factsInViewAddition]);
  const row = baseline.cases.find((entry) => entry.id === factsInViewAddition);
  assert.equal(row?.file, 'hallkeeper.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the facts-in-view case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === factsInViewAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const phoneTurnsAddition = 'd04ac5b0eb52f15c1dda-b094ea32fb1c7d2f42d1';
test('the phone-turns admission adds exactly one ordinary Hallkeeper case', () => {
  const admission = baseline.inventoryAdmissions[13];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/hallkeeper.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [phoneTurnsAddition]);
  const row = baseline.cases.find((entry) => entry.id === phoneTurnsAddition);
  assert.equal(row?.file, 'hallkeeper.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the phone-turns case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === phoneTurnsAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const rejectedBandAddition = 'd04ac5b0eb52f15c1dda-2223fe6b81fd757ce5e7';
test('the rejected-band admission adds exactly one ordinary Hallkeeper case', () => {
  const admission = baseline.inventoryAdmissions[14];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/hallkeeper.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [rejectedBandAddition]);
  const row = baseline.cases.find((entry) => entry.id === rejectedBandAddition);
  assert.equal(row?.file, 'hallkeeper.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the rejected-band case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === rejectedBandAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const dayBoardAddition = '1b07f1b6eeb3a7bdbe8c-1030efa1e1333500384f';
test('the Day Board admission added one ordinary case in its own spec, since restated by the living-timetable admission', () => {
  const admission = baseline.inventoryAdmissions[15];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/day-board.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [dayBoardAddition]);
  // Restated one for one on 9 October 2026 (the thirty-ninth admission): the identity is retired.
  assert.equal(baseline.cases.some((entry) => entry.id === dayBoardAddition), false);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the retired Day Board identity cannot come back', (input) => {
  specs(input.inventory).find((row) => row.id === '1b07f1b6eeb3a7bdbe8c-efe6e715638c5ecf202e').id = dayBoardAddition;
}, /missing or extra/);
const missionControlAddition = '02d795642a60b2700198-a0dbff5f707516a8cab6';
test('the Mission Control admission adds exactly one ordinary case in its own spec', () => {
  const admission = baseline.inventoryAdmissions[16];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/mission-control.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [missionControlAddition]);
  const row = baseline.cases.find((entry) => entry.id === missionControlAddition);
  assert.equal(row?.file, 'mission-control.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the Mission Control case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === missionControlAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const handoffPrintAddition = '5c1048b22e59bfa551de-71d5d61e86d22ce7f309';
test('the handoff print admission adds exactly one ordinary case in its own spec', () => {
  const admission = baseline.inventoryAdmissions[17];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/ops-handoff-print.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [handoffPrintAddition]);
  const row = baseline.cases.find((entry) => entry.id === handoffPrintAddition);
  assert.equal(row?.file, 'ops-handoff-print.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the handoff print case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === handoffPrintAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const sheetProgressAddition = '1b07f1b6eeb3a7bdbe8c-542cfb6aca0a4807d9ce';
test('the Day Board progress admission added one ordinary case to its spec, since restated by the living-timetable admission', () => {
  const admission = baseline.inventoryAdmissions[18];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/day-board.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [sheetProgressAddition]);
  // Restated one for one on 9 October 2026 as the phone's case: the identity is retired.
  assert.equal(baseline.cases.some((entry) => entry.id === sheetProgressAddition), false);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the retired Day Board progress identity cannot come back', (input) => {
  specs(input.inventory).find((row) => row.id === '1b07f1b6eeb3a7bdbe8c-a0299c7f9aaa3a456d2e').id = sheetProgressAddition;
}, /missing or extra/);
const offlineAddition = '02e2c49c5135f0c0642b-6b5e71904176cd01affe';
test('the event-day offline admission adds exactly one ordinary case in its own spec', () => {
  const admission = baseline.inventoryAdmissions[19];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/event-day-offline.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [offlineAddition]);
  const row = baseline.cases.find((entry) => entry.id === offlineAddition);
  assert.equal(row?.file, 'event-day-offline.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the event-day offline case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === offlineAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const deskTruthAdditions = ['b67e2c2a64ecdcab9584-9267af156c6688670414', 'b67e2c2a64ecdcab9584-2cea25214bef25cb31ce'];
test('the Enquiries desk truth admission adds exactly two ordinary cases in their own spec', () => {
  const admission = baseline.inventoryAdmissions[20];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/enquiries-desk-truth.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [...deskTruthAdditions].sort());
  for (const id of deskTruthAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'enquiries-desk-truth.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('an Enquiries desk truth case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === deskTruthAdditions[1]);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const handOffAddition = '7b9624289ed6d12b445b-6fa162adff4dadf1f357';
test('the Enquiries hand-off admission adds exactly one ordinary case in its own spec', () => {
  const admission = baseline.inventoryAdmissions[21];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/enquiries-hand-offs.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [handOffAddition]);
  const row = baseline.cases.find((entry) => entry.id === handOffAddition);
  assert.equal(row?.file, 'enquiries-hand-offs.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the Enquiries hand-off case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === handOffAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const holdDateAddition = '7b9624289ed6d12b445b-b6702d3165727e31079f';
test('the Enquiries hold-a-date admission adds exactly one ordinary case beside the hand-off', () => {
  const admission = baseline.inventoryAdmissions[22];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/enquiries-hand-offs.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [holdDateAddition]);
  const row = baseline.cases.find((entry) => entry.id === holdDateAddition);
  assert.equal(row?.file, 'enquiries-hand-offs.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the Enquiries hold-a-date case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === holdDateAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const staffShellAddition = 'a7170f42603661c54e53-e871335c788cdc8a4191';
test('the staff shell admission adds exactly one ordinary case in its own spec', () => {
  const admission = baseline.inventoryAdmissions[23];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/staff-shell.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [staffShellAddition]);
  const row = baseline.cases.find((entry) => entry.id === staffShellAddition);
  assert.equal(row?.file, 'staff-shell.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the staff shell case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === staffShellAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const reviewsDeskAdditions = [
  '9e9155fe8db93c902ffe-1330379a89a6caa01005',
  '9e9155fe8db93c902ffe-74252d0053cd3be8de8a',
];
test('the reviews desk admission adds exactly two ordinary cases in its own spec', () => {
  const admission = baseline.inventoryAdmissions[24];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/reviews-desk.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [...reviewsDeskAdditions].sort());
  for (const id of reviewsDeskAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'reviews-desk.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of reviewsDeskAdditions) {
  rejected(`new reviews desk case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const inlineReviewRestatements = [
  { index: 25, file: 'keyboard-focus-performance.spec.ts', id: '203e5a905de9618d8ebf-709cc8aeff438810fed0',
    retired: '203e5a905de9618d8ebf-53d6b74a46fa0a60a244' },
  { index: 26, file: 'button-action-audit.spec.ts', id: '2a7be7d54f62686846cb-2984429f06c00d2a846c',
    retired: '2a7be7d54f62686846cb-0e87fb2d72252c5333b7' },
];
for (const restatement of inlineReviewRestatements) {
  test(`the inline review confirmation replaces the ${restatement.file} dialog case one for one`, () => {
    const admission = baseline.inventoryAdmissions[restatement.index];
    assert.equal(admission.date, '2026-09-27');
    assert.equal(admission.sourceFile, `packages/web/e2e/${restatement.file}`);
    assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
    assert.deepEqual(admission.caseIds, [restatement.id]);
    assert.equal(baseline.cases.some((entry) => entry.id === restatement.retired), false);
    const row = baseline.cases.find((entry) => entry.id === restatement.id);
    assert.equal(row?.file, restatement.file);
    assert.equal(row?.expectedStatus, 'passed');
    assert.equal(baseline.cases.length, BROWSER_POLICY.total);
  });
  rejected(`the ${restatement.file} restatement cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === restatement.id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
  rejected(`the retired ${restatement.file} dialog identity cannot come back`, (input) => {
    specs(input.inventory).find((row) => row.id === restatement.id).id = restatement.retired;
  }, /missing or extra/);
}
const clientsDeskAdditions = [
  '3e3b1414eeabcd03b8d4-72b37e7c867bb61f775e',
  '3e3b1414eeabcd03b8d4-a70e2bf62e1742711c92',
  '3e3b1414eeabcd03b8d4-f5c507da60e26d87789d',
];
test('the Clients desk admission adds exactly three ordinary cases in its own spec', () => {
  const admission = baseline.inventoryAdmissions[27];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/clients-desk.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(admission.caseIds, [...clientsDeskAdditions].sort());
  for (const id of clientsDeskAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'clients-desk.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of clientsDeskAdditions) {
  rejected(`new Clients desk case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const pipelineDeskAdditions = [
  '67f30a9724b64d86d09f-8fb152b8a91570f92f2e',
  '67f30a9724b64d86d09f-ad667d25db293381c83e',
  '67f30a9724b64d86d09f-323b4fbf0e740285809a',
];
test('the Pipeline desk admission adds exactly three ordinary cases in its own spec', () => {
  const admission = baseline.inventoryAdmissions[28];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/pipeline-desk.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(admission.caseIds, [...pipelineDeskAdditions].sort());
  for (const id of pipelineDeskAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'pipeline-desk.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of pipelineDeskAdditions) {
  rejected(`new Pipeline desk case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const proposalsDeskAdditions = [
  '3d60696039542bd5f8df-d8c8ae0c14d4217057eb',
  '3d60696039542bd5f8df-7ee0a30779e97cef074d',
  '3d60696039542bd5f8df-d7ae8773cfedf792d352',
];
test('the Proposals desk admission adds exactly three ordinary cases in its own spec', () => {
  const admission = baseline.inventoryAdmissions[29];
  assert.equal(admission.date, '2026-09-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/proposals-desk.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(admission.caseIds, [...proposalsDeskAdditions].sort());
  for (const id of proposalsDeskAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'proposals-desk.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of proposalsDeskAdditions) {
  rejected(`new Proposals desk case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const clientPageAdditions = [
  ['packages/web/e2e/proposal-share-link.spec.ts', 'proposal-share-link.spec.ts', 30, [
    '15e01bc256dfab8f74e3-a3bc29d68edd9824f700',
    '15e01bc256dfab8f74e3-d29553f4335cccadbfd8',
  ]],
  ['packages/web/e2e/proposals-desk.spec.ts', 'proposals-desk.spec.ts', 31, [
    '3d60696039542bd5f8df-2ea22200879023ac08bc',
  ]],
];
test('the client page admissions add exactly three ordinary cases, each in its own spec', () => {
  for (const [sourceFile, file, index, ids] of clientPageAdditions) {
    const admission = baseline.inventoryAdmissions[index];
    assert.equal(admission.date, '2026-09-27');
    assert.equal(admission.sourceFile, sourceFile);
    assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
    assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
    assert.deepEqual(admission.caseIds, [...ids].sort());
    for (const id of ids) {
      const row = baseline.cases.find((entry) => entry.id === id);
      assert.equal(row?.file, file);
      assert.equal(row?.expectedStatus, 'passed');
    }
  }
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of clientPageAdditions.flatMap(([, , , ids]) => ids)) {
  rejected(`new client page case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const proposalLayoutAddition = '3d60696039542bd5f8df-0244d81e64a8c4718988';
test('the proposal layout admission adds exactly one ordinary Proposals desk case', () => {
  const admission = baseline.inventoryAdmissions[32];
  assert.equal(admission.date, '2026-09-28');
  assert.equal(admission.sourceFile, 'packages/web/e2e/proposals-desk.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(admission.caseIds, [proposalLayoutAddition]);
  const row = baseline.cases.find((entry) => entry.id === proposalLayoutAddition);
  assert.equal(row?.file, 'proposals-desk.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected(`new proposal layout case ${proposalLayoutAddition} cannot become a skip`, (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === proposalLayoutAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const priceListAddition = '3d60696039542bd5f8df-1c84e283bfd91fd18132';
test('the price list admission adds exactly one ordinary Proposals desk case', () => {
  const admission = baseline.inventoryAdmissions[33];
  assert.equal(admission.date, '2026-09-29');
  assert.equal(admission.sourceFile, 'packages/web/e2e/proposals-desk.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(admission.caseIds, [priceListAddition]);
  const row = baseline.cases.find((entry) => entry.id === priceListAddition);
  assert.equal(row?.file, 'proposals-desk.spec.ts');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected(`new price list case ${priceListAddition} cannot become a skip`, (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === priceListAddition);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
const amissingBookAdditions = [
  '14142275415b11e2c874-154e2ed4b2c70d3b3e21',
  '14142275415b11e2c874-23704f2eeca4af15d0bc',
  '14142275415b11e2c874-5d46ce620e17e6acfbc6',
  '14142275415b11e2c874-8c21765e28e540c79f99',
  '14142275415b11e2c874-93ca956a6b8f7b0f401f',
  '14142275415b11e2c874-c7058662ae54480e5136',
  '14142275415b11e2c874-d03fe4fea92538ad6afb',
];
test('the Amissing Book admission replaces only the retired quiz with seven ordinary game cases', () => {
  const admission = baseline.inventoryAdmissions[34];
  assert.equal(admission.date, '2026-09-30');
  assert.equal(admission.sourceFile, 'packages/web/e2e/amissing-book-integration.spec.ts');
  assert.match(admission.sourceBaseCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileSha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.retiredSourceFile, 'packages/web/e2e/trades-house-craft-quiz-responsive.spec.ts');
  assert.match(admission.retiredSourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(admission.caseIds, amissingBookAdditions);
  assert.equal(admission.expectedStatus, 'passed');
  assert.equal(admission.retiredCaseIds.length, 26);
  assert.equal(new Set(admission.retiredCaseIds).size, 26);
  for (const id of admission.retiredCaseIds) {
    assert.match(id, /^8729f5c7952d2ababb60-/u);
    assert.equal(baseline.cases.some((entry) => entry.id === id), false);
  }
  assert.equal(baseline.cases.some((entry) => entry.file === 'trades-house-craft-quiz-responsive.spec.ts'), false);
  assert.equal(baseline.cases.filter((entry) => entry.file === 'amissing-book-integration.spec.ts').length, 7);
  for (const id of amissingBookAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'amissing-book-integration.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
});
for (const id of amissingBookAdditions) {
  rejected(`new Amissing Book case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
rejected('a retired quiz identity cannot replace a current game case', (input) => {
  specs(input.inventory).find((row) => row.id === amissingBookAdditions[0]).id =
    '8729f5c7952d2ababb60-06dc7448310920144e6a';
}, /missing or extra/);

const templateAdditions = [
  '3d60696039542bd5f8df-610a694deacee71e83fe',
  '3d60696039542bd5f8df-c5e643ce945c7965e556',
];
test('the proposal template admission adds exactly two ordinary Proposals desk cases', () => {
  const admission = baseline.inventoryAdmissions[35];
  assert.equal(admission.date, '2026-10-03');
  assert.equal(admission.sourceFile, 'packages/web/e2e/proposals-desk.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(admission.caseIds, templateAdditions);
  for (const id of templateAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'proposals-desk.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of templateAdditions) {
  rejected(`new proposal template case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const aiDraftAdditions = [
  '3d60696039542bd5f8df-3eeb146a3cede34f9695',
  '3d60696039542bd5f8df-5976f4a719210163edba',
];
test('the AI message draft admission adds exactly two ordinary Proposals desk cases', () => {
  const admission = baseline.inventoryAdmissions[36];
  assert.equal(admission.date, '2026-10-04');
  assert.equal(admission.sourceFile, 'packages/web/e2e/proposals-desk.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(admission.caseIds, aiDraftAdditions);
  for (const id of aiDraftAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'proposals-desk.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of aiDraftAdditions) {
  rejected(`new AI message draft case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const findAdditions = [
  'f1b385506003d739eb58-2cc4dc15153ef88f4760',
  'f1b385506003d739eb58-660214026e3d877c8d5d',
];
test('the Find admission adds exactly two ordinary staff header cases', () => {
  const admission = baseline.inventoryAdmissions[37];
  assert.equal(admission.date, '2026-10-08');
  assert.equal(admission.sourceFile, 'packages/web/e2e/find-anything.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(admission.caseIds, findAdditions);
  for (const id of findAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'find-anything.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of findAdditions) {
  rejected(`new Find case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const livingTimetableAdditions = [
  '1b07f1b6eeb3a7bdbe8c-0ea22414db33ce2b5918',
  '1b07f1b6eeb3a7bdbe8c-8210e69e29a1b1d1fa8a',
  '1b07f1b6eeb3a7bdbe8c-8bfc478dd2dc1cc21f4d',
  '1b07f1b6eeb3a7bdbe8c-efe6e715638c5ecf202e',
];
const livingTimetableRetirements = ['1b07f1b6eeb3a7bdbe8c-1030efa1e1333500384f', '1b07f1b6eeb3a7bdbe8c-542cfb6aca0a4807d9ce'];
// The phone's case, restated one for one on 10 November 2026 when the board
// became the rooms (the fifty-fifth admission).
const roomsPhoneRetired = '1b07f1b6eeb3a7bdbe8c-0ea22414db33ce2b5918';
const roomsPhoneCase = '1b07f1b6eeb3a7bdbe8c-63ca41fae157497f7f90';
// Restated again one for one on 22 November 2026 when the board put the
// sentence first (the seventy-fourth admission).
const sentencePhoneCase = '1b07f1b6eeb3a7bdbe8c-a0299c7f9aaa3a456d2e';
test("the living-timetable admission restates the Day Board's two cases one for one and adds two", () => {
  const admission = baseline.inventoryAdmissions[38];
  assert.equal(admission.date, '2026-10-09');
  assert.equal(admission.sourceFile, 'packages/web/e2e/day-board.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(admission.caseIds, livingTimetableAdditions);
  for (const id of livingTimetableAdditions) {
    const row = baseline.cases.find((entry) => entry.id === id);
    if (id === roomsPhoneRetired) {
      // Restated one for one on 10 November 2026: the identity is retired.
      assert.equal(row, undefined);
      continue;
    }
    assert.equal(row?.file, 'day-board.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  for (const id of livingTimetableRetirements) assert.equal(baseline.cases.find((entry) => entry.id === id), undefined);
  // Five since the what-changed admission (7 December 2026) added one more.
  assert.equal(baseline.cases.filter((row) => row.file === 'day-board.spec.ts').length, 8);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
const threeIdentityCases = [
  '741fe9c46e84b9a6d2fb-09deb1db1f9d987681da',
  '741fe9c46e84b9a6d2fb-1f7083cad4474a7d81e6',
  '741fe9c46e84b9a6d2fb-7849726fb992ebc77d07',
  '741fe9c46e84b9a6d2fb-b43644f0c4d2167e371f',
];
test("the three-identities admission adds four self-gated live cases as expected skips", () => {
  const admission = baseline.inventoryAdmissions[39];
  assert.equal(admission.date, '2026-10-10');
  assert.equal(admission.sourceFile, 'packages/web/e2e/living-timetable-three-identities.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'skipped');
  assert.deepEqual(admission.caseIds, threeIdentityCases);
  for (const id of threeIdentityCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'living-timetable-three-identities.spec.ts');
    assert.equal(row?.expectedStatus, 'skipped');
  }
  assert.equal(baseline.cases.filter((row) => row.file === 'living-timetable-three-identities.spec.ts').length, 4);
  assert.equal(baseline.cases.filter((row) => row.expectedStatus === 'skipped').length, BROWSER_POLICY.skipped);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
const slotConversationCases = [
  '548c386e48552feb0131-08e905dd329bbda36a3b',
  '548c386e48552feb0131-6f1f41cc25f3874e45c3',
];
test('the slot conversation admission adds two ordinary route-mocked cases', () => {
  const admission = baseline.inventoryAdmissions[40];
  assert.equal(admission.date, '2026-10-10');
  assert.equal(admission.sourceFile, 'packages/web/e2e/living-timetable-slot.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, slotConversationCases);
  for (const id of slotConversationCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'living-timetable-slot.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((row) => row.file === 'living-timetable-slot.spec.ts').length, 2);
  assert.equal(baseline.cases.filter((row) => row.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of slotConversationCases) {
  rejected(`new slot conversation case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
const diaryAnswerCases = [
  'd1e9d7646eae4b9882f5-0275ca92183c89888f36',
  'd1e9d7646eae4b9882f5-fccefc5787b1c9613b41',
];
test('the Diary answer admission adds two ordinary route-mocked cases', () => {
  const admission = baseline.inventoryAdmissions[41];
  assert.equal(admission.date, '2026-10-16');
  assert.equal(admission.sourceFile, 'packages/web/e2e/enquiries-diary-answer.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, diaryAnswerCases);
  for (const id of diaryAnswerCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'enquiries-diary-answer.spec.ts');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((row) => row.file === 'enquiries-diary-answer.spec.ts').length, 2);
  assert.equal(baseline.cases.filter((row) => row.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of diaryAnswerCases) {
  rejected(`new Diary answer case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
// The restated phone case is held by the rooms admission's own rejection.
for (const id of livingTimetableAdditions.filter((candidate) => candidate !== roomsPhoneRetired)) {
  rejected(`new Day Board case ${id} cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}
rejected('missing CPU shard cannot pass', (input) => input.cpuShards.pop(), new RegExp(`: ${BROWSER_POLICY.cpuShards} CPU shard artifacts required$`, 'u'));
rejected('full inventory cannot silently omit a case', (input) => input.inventory.suites.shift(), /missing or extra/);
rejected('new test identity requires reviewed baseline update', (input) => specs(input.inventory)[0].id = 'new-case', /missing or extra/);
rejected('same ID cannot hide changed test title', (input) => specs(input.inventory)[0].title = 'different assertion', /identity changed/);
rejected('a CPU result cannot be missing while its inventory remains', (input) => {
  const { shard, spec } = testRow(input); function remove(suites) { for (const suite of suites) {
    suite.specs = suite.specs.filter((entry) => entry !== spec); remove(suite.suites ?? []); } }
  remove(shard.results.suites); shard.results.stats.expected--;
}, /missing or extra/);
rejected('a skipped original must not become an unrun ordinary case', (input) => {
  const { test } = testRow(input, 'skipped'); test.expectedStatus = 'passed';
}, /policy changed/);
rejected('new skips cannot replace successful execution', (input) => {
  const { test } = testRow(input); test.expectedStatus = 'skipped'; test.results[0].status = 'skipped'; test.status = 'skipped';
}, /policy changed/);
rejected('expected failure must actually execute and fail', (input) => {
  const { test } = testRow(input, 'failed'); test.results[0].status = 'skipped'; test.status = 'skipped';
}, /failed, flaky, interrupted, or unrun/);
rejected('unexpected pass does not erase expected-failure debt', (input) => testRow(input, 'failed').test.results[0].status = 'passed', /failed, flaky/);
rejected('failed first attempt and green retry stay unqualified', (input) => {
  const { test } = testRow(input); test.results.unshift({ status: 'failed', retry: 0, duration: 1 });
  test.results[1].retry = 1; test.status = 'flaky';
}, /retried or repeated/);
rejected('interrupted attempt is not a skip', (input) => testRow(input, 'skipped').test.results[0].status = 'interrupted', /interrupted/);
rejected('empty execution result is unrun', (input) => testRow(input).test.results = [], /missing, retried/);
rejected('forged aggregate cannot conceal a failure', (input) => input.cpuShards[0].results.stats.expected++, /aggregate/);
rejected('nonzero retry index cannot masquerade as a first try', (input) => testRow(input).test.results[0].retry = 1, /nonzero retry/);
rejected('wrong source SHA is rejected', (input) => input.cpuShards[0].identity.commitSha = 'e'.repeat(40), /source\/run identity/);
rejected('wrong GitHub run metadata is rejected', (input) => input.cpuShards[0].results.config.metadata.ci.buildHref += '1', /wrong hosted run/);
rejected('mixed rerun artifacts are rejected', (input) => input.cpuShards[0].identity.runAttempt = 1, /source\/run identity/);
rejected('altered raw report does not match its recorded hash', (input) => input.cpuShards[0].resultsSha256 = 'e'.repeat(64), /artifact hash/);
rejected('shard labels cannot be swapped', (input) => input.cpuShards.reverse(), /shard configuration/);
rejected('duplicate cases are rejected', (input) => input.cpuShards[0].results.suites.push(structuredClone(input.cpuShards[0].results.suites[0])), /duplicate case/);
rejected('missing GPU case cannot pass a green CPU union', (input) => {
  input.gpuReport.suites[0].specs.pop(); input.gpuReport.stats.expected--;
}, /missing or extra/);
rejected('GPU timing failure cannot be hidden behind authenticated transport', (input) => specs(input.gpuReport)[0].tests[0].results[0].status = 'failed', /failed, flaky/);
rejected('snapshot generation cannot count as visual qualification', (input) => input.cpuShards[0].results.config.updateSnapshots = 'missing', /snapshot updates/);
rejected('global browser error rejects otherwise green cases', (input) => input.gpuReport.errors.push({ message: 'worker died' }), /global browser error/);
rejected('a second browser project cannot silently enlarge scope', (input) => input.inventory.config.projects.push({ id: 'webkit' }), /browser project/);
rejected('inventory that already contains result attempts is not independent listing', (input) => specs(input.inventory)[0].tests[0].results.push({ status: 'passed' }), /inventory contains/);

// The built-site partition (T-965): the cases built-site-tests.txt names run in a job of their own,
// against Vite's preview of this run's Build job dist, and nowhere else.
const pageLoadRetired = 'b15d6361b2fc38288977-2af04d84518c9f1d1ff5';
const pageLoadBuiltSite = 'b15d6361b2fc38288977-ba13e1553c40e97fc8ea';
test('the built-site list names the page-load case alone, restated one for one by its admission', () => {
  assert.deepEqual(builtSiteIds, [pageLoadBuiltSite]);
  const admission = baseline.inventoryAdmissions[72];
  assert.equal(admission.date, '2026-12-21');
  assert.equal(admission.sourceFile, 'packages/web/e2e/performance.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(admission.caseIds, [pageLoadBuiltSite]);
  assert.equal(baseline.cases.some((entry) => entry.id === pageLoadRetired), false);
  const row = baseline.cases.find((entry) => entry.id === pageLoadBuiltSite);
  assert.deepEqual([row?.file, row?.title, row?.expectedStatus], ['performance.spec.ts', 'page loads within its budget, on the built site', 'passed']);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
test('a case list is read as Playwright writes it, one whole case a line', () => {
  assert.deepEqual(parseCaseList('# a note\n\n[chromium] \u203A a.spec.ts \u203A Suite \u203A one\n[chromium] > b.spec.ts > two\n', 'list'),
    [{ file: 'a.spec.ts', titlePath: ['Suite', 'one'] }, { file: 'b.spec.ts', titlePath: ['two'] }]);
  assert.throws(() => parseCaseList('performance.spec.ts > Performance > x', 'list'), /each line must be/);
  assert.throws(() => parseCaseList('[webkit] > performance.spec.ts > x', 'list'), /each line must be/);
  assert.throws(() => parseCaseList('[chromium] > performance.spec.ts', 'list'), /each line must be/);
  assert.throws(() => parseCaseList('[chromium] > a.spec.ts > x\n[chromium] > a.spec.ts > x', 'list'), /duplicate/);
  assert.throws(() => parseCaseList(undefined, 'list'), /list missing/);
});
// The three the release lead asked to see fail (T-965): a case missing from every partition, a
// case in two partitions, and a case run in a partition that no list gives it.
rejected('the built-site case missing from every partition fails the gate', (input) => {
  input.builtSite = builtSiteArtifacts([]);
}, /built-site partition: missing or extra/);
rejected('the built-site case run by a CPU shard as well as its own job fails the gate', (input) => {
  const row = baseline.cases.find((entry) => entry.id === pageLoadBuiltSite);
  const rows = [...specs(input.cpuShards[0].inventory).map((spec) => baseline.cases.find((entry) => entry.id === spec.id)), row];
  const shard = { current: 1, total: BROWSER_POLICY.cpuShards };
  input.cpuShards[0].inventory = report(rows, shard); input.cpuShards[0].results = report(rows, shard, true);
}, /CPU partition: missing or extra/);
rejected('the built-site case run by a CPU shard instead of its own job fails the gate', (input) => {
  const row = baseline.cases.find((entry) => entry.id === pageLoadBuiltSite);
  const rows = [...specs(input.cpuShards[0].inventory).map((spec) => baseline.cases.find((entry) => entry.id === spec.id)), row];
  const shard = { current: 1, total: BROWSER_POLICY.cpuShards };
  input.cpuShards[0].inventory = report(rows, shard); input.cpuShards[0].results = report(rows, shard, true);
  input.builtSite = builtSiteArtifacts([]);
}, /CPU partition: missing or extra/);
rejected('a CPU case run by the built-site job, a partition no list gives it, fails the gate', (input) => {
  const extra = baseline.cases.find((entry) => entry.file === 'performance.spec.ts' && entry.id !== pageLoadBuiltSite);
  input.builtSite = builtSiteArtifacts([baseline.cases.find((entry) => entry.id === pageLoadBuiltSite), extra]);
}, /built-site partition: missing or extra/);
rejected('a list line that names no case of the inventory fails the gate', (input) => {
  input.builtSiteList = '[chromium] > performance.spec.ts > Performance > page loads within 10 seconds\n';
}, /names 0 cases of the reviewed inventory, not one/);
rejected('a list line that names a describe, which Playwright would read as every case in it, fails the gate', (input) => {
  input.builtSiteList = '[chromium] > performance.spec.ts > Performance\n';
}, /names 0 cases of the reviewed inventory, not one/);
rejected('a GPU case cannot be moved to the built-site job by the list', (input) => {
  const gpu = baseline.cases.find((entry) => entry.file === BROWSER_POLICY.gpuFile);
  input.builtSiteList = `[chromium] > ${gpu.file} > ${gpu.title}\n`;
}, /cannot also be a built-site case/);
rejected('a second built-site case needs a reviewed policy change', (input) => {
  const extra = baseline.cases.find((entry) => entry.file === 'performance.spec.ts' && entry.id !== pageLoadBuiltSite);
  input.builtSiteList += `[chromium] > performance.spec.ts > Performance > ${extra.title}\n`;
}, /built-site case count changed/);
rejected('a built-site result from the development server fails the gate', (input) => {
  input.builtSite.results.config.webServer = { command: 'pnpm dev', url: 'http://localhost:5173' };
}, /not run against a preview of the built site/);
rejected('a built-site result with no server recorded fails the gate', (input) => { delete input.builtSite.results.config.webServer; },
  /not run against a preview of the built site/);
rejected('a built-site result whose page was sent to another address fails the gate, though the preview ran', (input) => {
  input.builtSite.results.config.webServer.url = 'http://localhost:5173';
}, /not run against a preview of the built site/);
// The likeliest quiet failure: the job without E2E_WEB_SERVER=preview, where the case skips and Playwright exits 0.
// Planted as Playwright writes a test.skip() called in the case: its expected status becomes skipped too.
rejected('the page-load case skipping in the built-site job fails the gate', (input) => {
  const test = specs(input.builtSite.results)[0].tests[0];
  test.expectedStatus = 'skipped'; test.results[0].status = 'skipped'; test.status = 'skipped';
  input.builtSite.results.stats.expected--; input.builtSite.results.stats.skipped++;
}, /built-site job: skip\/expected-failure policy changed/);
rejected("a built-site result on a dist other than this run's Build job's fails the gate", (input) => {
  input.builtSite.identity.distSha256 = '8'.repeat(64);
}, /not the dist this run's Build job made/);
rejected("a built-site result fails the gate when the Build job's digest is missing", (input) => {
  delete input.expected.distSha256; delete input.builtSite.identity.distSha256;
}, /not the dist this run's Build job made/);
rejected('a missing built-site artifact fails the gate', (input) => { input.builtSite = undefined; }, /built-site job: artifacts required/);

// The receipt's digest is the served dist's, hashed after the run: it must be the Build job's
// own pipeline on Linux, find -type f, LC_ALL=C sort -z, sha256sum in text mode, then sha256sum.
// The constant was made by that pipeline on these files, a hidden folder, a space, a capital,
// a two-byte name and an empty file among them.
const DIST_FIXTURE = { 'index.html': '<!doctype html>\n', '.well-known/security.txt': 'Policy: https://example.com/security\n',
  'assets/a b.js': 'export {};\n', 'assets/Z.css': 'body{}\n', 'assets/\u00e9.js': '', 'nested/deeper/x.bin': Buffer.from([0, 255, 10, 13]) };
function distFixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'dist-digest-'));
  for (const [path, bytes] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), bytes); }
  return root;
}
test("the receipt's dist digest is the Build job's own, file for file", () => {
  const root = distFixture(DIST_FIXTURE);
  try {
    assert.equal(distDigest(root), '2c0eaf1151559c4ec86e1419649bf963064ed1541a57558d7a42ebf6ae90e1e4');
    writeFileSync(join(root, 'assets/a b.js'), 'export { changed };\n');
    assert.notEqual(distDigest(root), '2c0eaf1151559c4ec86e1419649bf963064ed1541a57558d7a42ebf6ae90e1e4', 'one changed byte changes it');
  } finally { rmSync(root, { recursive: true, force: true }); }
  const empty = distFixture({});
  try { assert.throws(() => distDigest(empty), /holds no file/); } finally { rmSync(empty, { recursive: true, force: true }); }
});
test('a dist file name that sha256sum would escape is refused, not hashed another way', { skip: process.platform === 'win32' }, () => {
  const root = distFixture({ 'odd\\name.js': 'x' });
  try { assert.throws(() => distDigest(root), /would escape/); } finally { rmSync(root, { recursive: true, force: true }); }
});
rejected('a CPU shard receipt cannot stand in for the built-site one', (input) => { input.builtSite.identity.shard = 1; }, /source\/run identity mismatch/);
rejected('a built-site receipt from another run attempt fails the gate', (input) => { input.builtSite.identity.runAttempt = '1'; }, /source\/run identity mismatch/);
rejected('a built-site report that does not match its recorded hash fails the gate', (input) => { input.builtSite.resultsSha256 = '0'.repeat(64); }, /artifact hash/);
rejected('a retried built-site case fails the gate', (input) => {
  const test = specs(input.builtSite.results)[0].tests[0];
  test.results.unshift({ status: 'failed', retry: 0, duration: 1 }); test.results[1].retry = 1; test.status = 'flaky';
}, /retried or repeated/);
rejected('a failed built-site case fails the gate', (input) => {
  const test = specs(input.builtSite.results)[0].tests[0];
  test.results[0].status = 'failed'; test.status = 'unexpected';
}, /failed, flaky, interrupted, or unrun/);
rejected('a built-site run cut into shards fails the gate', (input) => {
  input.builtSite.results.config.shard = { current: 1, total: 2 };
}, /unexpected shard configuration/);

test('final gate requires successful tooling, every CPU shard group, the scope job and the GPU job in scope', () => {
  const green = { TOOLING_JOB_RESULT: 'success', INVENTORY_JOB_RESULT: 'success', CPU_JOB_RESULT: 'success', BUILD_JOB_RESULT: 'success', BUILT_SITE_JOB_RESULT: 'success',
    GPU_SCOPE_JOB_RESULT: 'success', GPU_SCOPE_OUTPUT: 'true', GPU_JOB_RESULT: 'success' };
  assert.doesNotThrow(() => requireSuccessfulJobs(green, true));
  for (const key of ['TOOLING_JOB_RESULT', 'INVENTORY_JOB_RESULT', 'CPU_JOB_RESULT', 'BUILD_JOB_RESULT', 'BUILT_SITE_JOB_RESULT', 'GPU_SCOPE_JOB_RESULT', 'GPU_JOB_RESULT']) {
    for (const status of ['skipped', 'failure', 'cancelled', undefined])
      assert.throws(() => requireSuccessfulJobs({ ...green, [key]: status }, true), /all required upstream/);
  }
  assert.throws(() => requireSuccessfulJobs({ ...green, GPU_SCOPE_OUTPUT: 'false' }, true), /disagree/);
});

test('outside the GPU scope the GPU job must have been skipped, and the scope job must agree', () => {
  const quiet = { TOOLING_JOB_RESULT: 'success', INVENTORY_JOB_RESULT: 'success', CPU_JOB_RESULT: 'success', BUILD_JOB_RESULT: 'success', BUILT_SITE_JOB_RESULT: 'success',
    GPU_SCOPE_JOB_RESULT: 'success', GPU_SCOPE_OUTPUT: 'false', GPU_JOB_RESULT: 'skipped' };
  assert.doesNotThrow(() => requireSuccessfulJobs(quiet, false));
  for (const status of ['success', 'failure', 'cancelled', undefined])
    assert.throws(() => requireSuccessfulJobs({ ...quiet, GPU_JOB_RESULT: status }, false), /must be skipped/);
  assert.throws(() => requireSuccessfulJobs({ ...quiet, GPU_SCOPE_OUTPUT: 'true' }, false), /disagree/);
  for (const key of ['TOOLING_JOB_RESULT', 'INVENTORY_JOB_RESULT', 'CPU_JOB_RESULT', 'BUILD_JOB_RESULT', 'BUILT_SITE_JOB_RESULT', 'GPU_SCOPE_JOB_RESULT'])
    for (const status of ['skipped', 'failure', 'cancelled', undefined])
      assert.throws(() => requireSuccessfulJobs({ ...quiet, [key]: status }, false), /all required upstream/);
});

function gpuIdentityFixture() {
  const profile = JSON.parse(readFileSync(new URL('./worker-profile.json', import.meta.url), 'utf8'));
  const repository = { full_name: 'codemaker66/omnitwin', private: false, id: 1234,
    owner: { type: 'User', login: 'codemaker66', id: 5678 } };
  const prepared = makeRequest({ source: { repository: repository.full_name, commitSha: expected.commitSha,
    treeSha: expected.treeSha, sourceHashes: {} }, profile, profileBytes: Buffer.from(JSON.stringify(profile)),
    verifierSha256: 'e'.repeat(64), repository,
    context: { runId: expected.runId, runAttempt: expected.runAttempt, commitSha: expected.commitSha } });
  return { profile, ...prepared, env: { GITHUB_REPOSITORY_ID: '1234', GITHUB_REPOSITORY_OWNER_ID: '5678' } };
}

test('final GPU identity uses automatic GitHub numeric IDs and committed runtime profile', () => {
  const input = gpuIdentityFixture();
  const actual = finalGpuExpectations(input);
  assert.deepEqual(actual, { repositoryId: 1234, operatorId: 5678 });
  assert.doesNotThrow(() => validateRequest({ ...input, expected: actual }));
  for (const key of ['GITHUB_REPOSITORY_ID', 'GITHUB_REPOSITORY_OWNER_ID']) {
    const changed = finalGpuExpectations({ ...input, env: { ...input.env, [key]: '9999' } });
    assert.throws(() => validateRequest({ ...input, expected: changed }), /Unexpected repositoryId|Unexpected operator/);
  }
});

test('missing or unsafe automatic GitHub IDs fail closed', () => {
  const input = gpuIdentityFixture();
  for (const key of ['GITHUB_REPOSITORY_ID', 'GITHUB_REPOSITORY_OWNER_ID']) {
    for (const value of [undefined, '', '0', '-1', '1.2', ' 1234', '01234', '9007199254740992'])
      assert.throws(() => finalGpuExpectations({ ...input, env: { ...input.env, [key]: value } }), /invalid automatic/);
  }
});

test('self-consistent request runtime must still match the committed worker profile', () => {
  const input = gpuIdentityFixture();
  assert.throws(() => finalGpuExpectations({ ...input,
    trusted: { ...input.trusted, renderer: 'ANGLE (different NVIDIA hardware)' } }), /trusted renderer differs/);
  for (const field of Object.keys(input.profile.runtime))
    assert.throws(() => finalGpuExpectations({ ...input, trusted: { ...input.trusted,
      runtime: { ...input.trusted.runtime, [field]: 'different' } } }), /differs from committed worker profile/);
  assert.throws(() => finalGpuExpectations({ ...input, trusted: { ...input.trusted,
    runtime: { ...input.trusted.runtime, unknown: 'extra' } } }), /profile fields differ/);
});
const liveCoeditingCases = [
  'd49c9bb26209fd5aba1e-1a13636c3035a4725ef3',
  'd49c9bb26209fd5aba1e-30572d5653683c0224ea',
  'd49c9bb26209fd5aba1e-41270c02eebe4e99243c',
  'd49c9bb26209fd5aba1e-43927289fc4f3028e31c',
  'd49c9bb26209fd5aba1e-89c416b8b98eee1dccb8',
  'd49c9bb26209fd5aba1e-a7eda5b3f4ae00427290',
  'd49c9bb26209fd5aba1e-aef40d126e3579145bbd',
  'd49c9bb26209fd5aba1e-bb4bc7f902068a6cab52',
];
test('the live co-editing admission adds eight self-gated live cases as expected skips', () => {
  const admission = baseline.inventoryAdmissions[42];
  assert.equal(admission.date, '2026-10-18');
  assert.equal(admission.sourceFile, 'packages/web/e2e/layout-live-coediting.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'skipped');
  assert.deepEqual(admission.caseIds, liveCoeditingCases);
  for (const id of liveCoeditingCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'layout-live-coediting.spec.ts');
    assert.equal(row?.expectedStatus, 'skipped');
  }
  assert.equal(baseline.cases.filter((row) => row.file === 'layout-live-coediting.spec.ts').length, 8);
  assert.equal(baseline.cases.filter((row) => row.expectedStatus === 'skipped').length, BROWSER_POLICY.skipped);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
// The planner on a phone (PR #118) hides the event schedule card from
// anonymous visitors, so two cases are restated one for one.
const plannerPhoneRestatements = [
  { index: 43, file: 'editor-mobile-shell.spec.ts', current: '0566ce7e918d6e1cf20c-15fe0152b3208f80750d',
    retired: '0566ce7e918d6e1cf20c-94d9d10d92fb1b1e647c' },
  { index: 44, file: 'public-config-flow.spec.ts', current: '098b539f18aead5c39f5-4002f671ea2c5386d172',
    retired: '098b539f18aead5c39f5-f4847f7a36ef5d419a55' },
];
for (const { index, file, current, retired } of plannerPhoneRestatements) {
  test(`the planner-on-a-phone admission restates ${file}'s case one for one`, () => {
    const admission = baseline.inventoryAdmissions[index];
    assert.equal(admission.date, '2026-10-18');
    assert.equal(admission.sourceFile, `packages/web/e2e/${file}`);
    assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
    assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
    assert.equal(admission.expectedStatus, 'passed');
    assert.deepEqual(admission.caseIds, [current]);
    assert.equal(baseline.cases.some((entry) => entry.id === retired), false);
    const row = baseline.cases.find((entry) => entry.id === current);
    assert.equal(row?.file, file);
    assert.equal(row?.expectedStatus, 'passed');
    assert.equal(baseline.cases.length, BROWSER_POLICY.total);
  });
  rejected(`the restated ${file} case cannot become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === current);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
  rejected(`the retired ${file} identity cannot come back`, (input) => {
    specs(input.inventory).find((row) => row.id === current).id = retired;
  }, /missing or extra/);
}
// One keyboard owner for the planner (PR #159, T-671 slice 5): Escape no
// longer leaves Walk, so the skipped walk-exit case is restated one for one
// and stays an expected skip.
const walkEscapeRestatement = {
  current: '3f352fcb62a55bd2f17a-57d7982324e643088dc0',
  retired: '3f352fcb62a55bd2f17a-0588accbacaa6669e855',
};
test('the keyboard-owner admission restates the walk Escape case one for one, still a skip', () => {
  const admission = baseline.inventoryAdmissions[45];
  assert.equal(admission.date, '2026-10-21');
  assert.equal(admission.sourceFile, 'packages/web/e2e/plan-room-resolve.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'skipped');
  assert.deepEqual(admission.caseIds, [walkEscapeRestatement.current]);
  assert.equal(baseline.cases.some((entry) => entry.id === walkEscapeRestatement.retired), false);
  const row = baseline.cases.find((entry) => entry.id === walkEscapeRestatement.current);
  assert.equal(row?.file, 'plan-room-resolve.spec.ts');
  assert.equal(row?.title, 'walk stays on Escape (T-560 GL teleport wedge on the walk entry)');
  assert.equal(row?.expectedStatus, 'skipped');
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'skipped').length, BROWSER_POLICY.skipped);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the restated walk Escape case cannot quietly become a pass', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === walkEscapeRestatement.current);
  spec.tests[0].expectedStatus = 'passed';
  spec.tests[0].results[0].status = 'passed';
  spec.tests[0].status = 'expected';
}, /policy changed/);
rejected('the retired walk Escape identity cannot come back', (input) => {
  specs(input.inventory).find((row) => row.id === walkEscapeRestatement.current).id = walkEscapeRestatement.retired;
}, /missing or extra/);
// The Grand Assembly on for everyone (26 Oct): "without the flag the layout
// simply opens" is restated as the first-open, Skip and seen case, one for one.
const grandAssemblyRestatement = {
  retired: 'f1c17e56d03862f173b0-b202453e704508f538aa',
  current: 'f1c17e56d03862f173b0-bf9fe7baa65eb50ddff8',
};
// The Grand Assembly behind ?assembly=accio (PR #172): three ordinary cases
// prove the flag, the hold, the hand-back and that nothing is written.
const grandAssemblyCases = [
  'f1c17e56d03862f173b0-4db02b1b18a5e2b83dea',
  'f1c17e56d03862f173b0-62c265c6c8234b64a9ce',
  'f1c17e56d03862f173b0-b202453e704508f538aa',
];
test('the Grand Assembly admission adds three ordinary cases', () => {
  const admission = baseline.inventoryAdmissions[46];
  assert.equal(admission.date, '2026-10-26');
  assert.equal(admission.sourceFile, 'packages/web/e2e/grand-assembly.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, grandAssemblyCases);
  // The third case was restated on 26 Oct (below); its admission's identities stay as admitted.
  for (const id of grandAssemblyCases.map((admitted) => (admitted === grandAssemblyRestatement.retired ? grandAssemblyRestatement.current : admitted))) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'grand-assembly.spec.ts');
    assert.deepEqual(row?.suitePath, ['grand-assembly.spec.ts', 'Grand Assembly behind ?assembly=accio']);
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((entry) => entry.file === 'grand-assembly.spec.ts').length, 4);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
// Phone touch on the planner (PR #196, card-dock lane P): one ordinary case
// drives the touch arbiter's five gestures through real CDP touches.
const touchArbiterCase = '5596f33d6d2d5857ecfb-063336bbdae863fd1fe2';
test('the touch arbiter admission adds one ordinary phone-gesture case', () => {
  const admission = baseline.inventoryAdmissions[47];
  assert.equal(admission.date, '2026-10-26');
  assert.equal(admission.sourceFile, 'packages/web/e2e/planner-touch-arbiter.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [touchArbiterCase]);
  const row = baseline.cases.find((entry) => entry.id === touchArbiterCase);
  assert.equal(row?.file, 'planner-touch-arbiter.spec.ts');
  assert.equal(row?.title, 'a swipe looks, a tap and a hold place, a hold lifts, two fingers walk');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.filter((entry) => entry.file === 'planner-touch-arbiter.spec.ts').length, 1);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the touch arbiter case cannot quietly become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === touchArbiterCase);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);
test('the Grand Assembly restatement replaces its third case one for one', () => {
  const admission = baseline.inventoryAdmissions[48];
  assert.equal(admission.date, '2026-10-26');
  assert.equal(admission.sourceFile, 'packages/web/e2e/grand-assembly.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [grandAssemblyRestatement.current]);
  assert.equal(baseline.cases.some((entry) => entry.id === grandAssemblyRestatement.retired), false);
  const row = baseline.cases.find((entry) => entry.id === grandAssemblyRestatement.current);
  assert.equal(row?.title, 'with no flag a layout plays the first time it opens, the Skip hurries it to its end, and it then opens as placed');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the retired Grand Assembly "without the flag" identity cannot come back', (input) => {
  specs(input.inventory).find((row) => row.id === grandAssemblyRestatement.current).id = grandAssemblyRestatement.retired;
}, /missing or extra/);
// Planner work survives leaving the page or the layout (PR #279, cloud lane C,
// QoL D-01 and D-X3): six ordinary cases against an in-memory layout server.
const leavingCases = [
  '0d8ceb1ff5fdd4fd6824-118c52bf2ca6c356c4dc',
  '0d8ceb1ff5fdd4fd6824-9cf16d6e3498bd10148d',
  '0d8ceb1ff5fdd4fd6824-a91b2017b2398cbd1e22',
  '0d8ceb1ff5fdd4fd6824-aa359cd59c632e7de56e',
  '0d8ceb1ff5fdd4fd6824-c44d41d0c204ebfd45e8',
  '0d8ceb1ff5fdd4fd6824-d29889765ea86557db4d',
];
test('the planner-leaving admission adds six ordinary cases', () => {
  const admission = baseline.inventoryAdmissions[49];
  assert.equal(admission.date, '2026-10-27');
  assert.equal(admission.sourceFile, 'packages/web/e2e/planner-work-survives.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, leavingCases);
  for (const id of leavingCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'planner-work-survives.spec.ts');
    assert.deepEqual(row?.suitePath, ['planner-work-survives.spec.ts']);
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((entry) => entry.file === 'planner-work-survives.spec.ts').length, 8);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('a planner-leaving case cannot quietly become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === leavingCases[0]);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);

// Plan 19 L5 (PR #284): Stripe test-mode deposits and the contract's signature,
// eight ordinary cases admitted one spec file at a time.
const l5Admissions = [
  ['proposal-contract.spec.ts', [
    '7464f673d45a424e32b1-1582916390638dc3050a',
    '7464f673d45a424e32b1-273cc36760e173754902',
    '7464f673d45a424e32b1-b55d4287696ba1559753',
  ]],
  ['proposal-deposit.spec.ts', [
    'cb8c5693a9e4a0a7646c-a579e8d4bce43d37f5b5',
    'cb8c5693a9e4a0a7646c-b020c5bd67914b048882',
    'cb8c5693a9e4a0a7646c-e9881ce283c19bfebc1d',
    'cb8c5693a9e4a0a7646c-f73ce78162c3eb88ae0a',
  ]],
  ['proposals-desk.spec.ts', [
    '3d60696039542bd5f8df-510b318343bad76b3bf4',
  ]],
];
l5Admissions.forEach(([file, ids], offset) => {
  test(`the L5 admission for ${file} adds its ordinary cases`, () => {
    const admission = baseline.inventoryAdmissions[50 + offset];
    assert.equal(admission.date, '2026-10-29');
    assert.equal(admission.sourceFile, `packages/web/e2e/${file}`);
    assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
    assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
    assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
    assert.equal(admission.expectedStatus, 'passed');
    assert.deepEqual(admission.caseIds, [...ids].sort());
    for (const id of ids) {
      const row = baseline.cases.find((entry) => entry.id === id);
      assert.equal(row?.file, file);
      assert.equal(row?.expectedStatus, 'passed');
    }
    assert.equal(baseline.cases.length, BROWSER_POLICY.total);
  });
  for (const id of ids) {
    rejected(`L5 case ${id} cannot quietly become a skip`, (input) => {
      const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
      spec.tests[0].expectedStatus = 'skipped';
      spec.tests[0].results[0].status = 'skipped';
      spec.tests[0].status = 'skipped';
    }, /policy changed/);
  }
});
// A request step pressed with no connection (L9): two ordinary cases prove the
// slab's waiting state, the reload over real IndexedDB, one key per press and
// the honest refusal when someone else took it first.
const offlineStepCases = [
  '3458cb52a1c58b716d7b-1e0c8e8cfb6cf207394e',
  '3458cb52a1c58b716d7b-2353530f81e2ff804d8a',
];
test('the offline request step admission adds two ordinary cases', () => {
  const admission = baseline.inventoryAdmissions[53];
  assert.equal(admission.date, '2026-10-28');
  assert.equal(admission.sourceFile, 'packages/web/e2e/living-timetable-offline-steps.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, offlineStepCases);
  for (const id of offlineStepCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'living-timetable-offline-steps.spec.ts');
    assert.deepEqual(row?.suitePath, ['living-timetable-offline-steps.spec.ts', 'A request step pressed with no connection']);
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((entry) => entry.file === 'living-timetable-offline-steps.spec.ts').length, 2);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
// The Day Board in the desks' register (concept C, 10 November 2026): the
// phone's case restated one for one, every room in one column.
test("the rooms admission restates the Day Board phone case one for one", () => {
  const admission = baseline.inventoryAdmissions[54];
  assert.equal(admission.date, '2026-11-10');
  assert.equal(admission.sourceFile, 'packages/web/e2e/day-board.spec.ts');
  assert.equal(admission.retiredSourceFile, 'packages/web/e2e/day-board.spec.ts');
  assert.match(admission.sourceBaseCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.retiredSourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [roomsPhoneCase]);
  assert.deepEqual(admission.retiredCaseIds, [roomsPhoneRetired]);
  // Restated one for one on 22 November 2026 (the seventy-fourth admission):
  // the identity is retired.
  assert.equal(baseline.cases.some((entry) => entry.id === roomsPhoneCase), false);
  assert.equal(baseline.cases.some((entry) => entry.id === roomsPhoneRetired), false);
  // Five since the what-changed admission (7 December 2026) added one more.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'day-board.spec.ts').length, 8);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the retired Day Board phone identity cannot come back', (input) => {
  specs(input.inventory).find((row) => row.id === sentencePhoneCase).id = roomsPhoneRetired;
}, /missing or extra/);
rejected('the rooms phone identity cannot come back either', (input) => {
  specs(input.inventory).find((row) => row.id === sentencePhoneCase).id = roomsPhoneCase;
}, /missing or extra/);

// The Day Board, the sentence first (22 November 2026, T-753): the phone's
// case restated one for one, the rooms one to a row with their photographs.
test("the sentence-first admission restates the Day Board phone case one for one and keeps the other three", () => {
  const admission = baseline.inventoryAdmissions[73];
  assert.equal(admission.date, '2026-11-22');
  assert.equal(admission.sourceFile, 'packages/web/e2e/day-board.spec.ts');
  assert.equal(admission.retiredSourceFile, 'packages/web/e2e/day-board.spec.ts');
  assert.match(admission.sourceBaseCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.retiredSourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [sentencePhoneCase]);
  assert.deepEqual(admission.retiredCaseIds, [roomsPhoneCase]);
  const row = baseline.cases.find((entry) => entry.id === sentencePhoneCase);
  assert.equal(row?.file, 'day-board.spec.ts');
  assert.deepEqual(row?.suitePath, ['day-board.spec.ts', 'Day Board']);
  assert.equal(row?.expectedStatus, 'passed');
  // The other three Day Board cases keep their identities.
  for (const id of livingTimetableAdditions.filter((candidate) => candidate !== roomsPhoneRetired)) {
    assert.equal(baseline.cases.find((entry) => entry.id === id)?.file, 'day-board.spec.ts');
  }
  // Four, with the case for what changed admitted on 7 December beside them.
  assert.ok(baseline.cases.some((entry) => entry.id === '1b07f1b6eeb3a7bdbe8c-261a9a2c3db7fdea89db' && entry.file === 'day-board.spec.ts'));
  assert.equal(baseline.cases.filter((entry) => entry.file === 'day-board.spec.ts').length, 8);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('the restated Day Board phone case cannot become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === sentencePhoneCase);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);

const newChromeClearCases = ['df731816584c275999c2-303f9888e47935db3be0'];
test('the new chrome clear-all admission adds one ordinary case', () => {
  const admission = baseline.inventoryAdmissions[55];
  assert.equal(admission.date, '2026-11-06');
  assert.equal(admission.sourceFile, 'packages/web/e2e/planner-chrome-v2-clear.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, newChromeClearCases);
  const row = baseline.cases.find((entry) => entry.id === newChromeClearCases[0]);
  assert.equal(row?.file, 'planner-chrome-v2-clear.spec.ts');
  assert.deepEqual(row?.suitePath, ['planner-chrome-v2-clear.spec.ts']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.filter((entry) => entry.file === 'planner-chrome-v2-clear.spec.ts').length, 1);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
// The planner's first-open event question (PR #253, T-674): five ordinary cases
// prove the question, its number key, Lay out's starting shape, the kept answer,
// the panel in hand after the Grand Hall's welcome, an Escape meant for that
// welcome leaving the question asking, and a signed-in layout's metadata write.
const eventQuestionCases = [
  '6b097722dcdc7ba760e2-11eb910a698057511a96',
  '6b097722dcdc7ba760e2-26babb6d496d0ab8daab',
  '6b097722dcdc7ba760e2-61a5258d9539abd77b65',
  '6b097722dcdc7ba760e2-679373a4f8959d3607fb',
  '6b097722dcdc7ba760e2-cea9c94e4fcf1d1566ad',
];
test('the event question admission adds five ordinary cases', () => {
  const admission = baseline.inventoryAdmissions[56];
  assert.equal(admission.date, '2026-11-13');
  assert.equal(admission.sourceFile, 'packages/web/e2e/plan-event-kind.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, eventQuestionCases);
  for (const id of eventQuestionCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'plan-event-kind.spec.ts');
    assert.deepEqual(row?.suitePath, ['plan-event-kind.spec.ts', 'the first-open event question']);
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((entry) => entry.file === 'plan-event-kind.spec.ts').length, 5);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('an event question case cannot quietly become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === eventQuestionCases[1]);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);

// A table holding a note this browser is not shown (PR #388): five ordinary
// cases in one spec file, against an in-memory server given #389's rules,
// admitted after the event question (#253) when master was merged in.
const heldNoteCases = [
  '3bc0e3d67bc9f1130b3f-11caae3b7804427ee5cf',
  '3bc0e3d67bc9f1130b3f-39e5c14090058158c594',
  '3bc0e3d67bc9f1130b3f-c6f0bee7ee5954b583e8',
  '3bc0e3d67bc9f1130b3f-c780ed80249f68975b77',
  '3bc0e3d67bc9f1130b3f-d1906fc1d1ae9f66a4f5',
];
test('the held-notes admission adds five ordinary cases', () => {
  const admission = baseline.inventoryAdmissions[57];
  assert.equal(admission.date, '2026-11-12');
  assert.equal(admission.sourceFile, 'packages/web/e2e/planner-held-notes.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, heldNoteCases);
  for (const id of heldNoteCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'planner-held-notes.spec.ts');
    assert.deepEqual(row?.suitePath, ['planner-held-notes.spec.ts']);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((entry) => entry.file === 'planner-held-notes.spec.ts').length, 5);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
for (const id of heldNoteCases) {
  rejected(`held-notes case ${id} cannot quietly become a skip`, (input) => {
    const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === id);
    spec.tests[0].expectedStatus = 'skipped';
    spec.tests[0].results[0].status = 'skipped';
    spec.tests[0].status = 'skipped';
  }, /policy changed/);
}

// The planner's kit, stage 1a (PR #472, T-719): a guest list kept on the
// planner's own device. Seven journey cases in their own spec, and nine cases
// the route accessibility audit gains for the kit's pages, in two admissions
// placed after the held-notes admission, #388 having merged first.
const guestListJourneyCases = [
  'bbd1071729c1c81f8dd4-07dc197fcfa6b3fff895',
  'bbd1071729c1c81f8dd4-091679297164c175b894',
  'bbd1071729c1c81f8dd4-6334e3e858922fd41578',
  'bbd1071729c1c81f8dd4-63b4ca9d5d706979190e',
  'bbd1071729c1c81f8dd4-6ebe2b97d878547b4c26',
  'bbd1071729c1c81f8dd4-953780f01564727da078',
  'bbd1071729c1c81f8dd4-b8cf704dec6652a982cf',
];
test('the guest list journey admission adds seven ordinary cases', () => {
  const admission = baseline.inventoryAdmissions[58];
  assert.equal(admission.date, '2026-11-25');
  assert.equal(admission.sourceFile, 'packages/web/e2e/guest-list-journey.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, guestListJourneyCases);
  for (const id of guestListJourneyCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'guest-list-journey.spec.ts');
    assert.deepEqual(row?.suitePath, ['guest-list-journey.spec.ts', 'the guest list journey']);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((entry) => entry.file === 'guest-list-journey.spec.ts').length, 7);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('a guest list journey case cannot quietly become a skip', (input) => {
  const spec = input.cpuShards.flatMap((shard) => specs(shard.results)).find((row) => row.id === guestListJourneyCases[5]);
  spec.tests[0].expectedStatus = 'skipped';
  spec.tests[0].results[0].status = 'skipped';
  spec.tests[0].status = 'skipped';
}, /policy changed/);

const guestListAuditCases = [
  'c44af26be19d92edde78-005a21cf4c5bb6031439',
  'c44af26be19d92edde78-00d942d4ff8252df6ab7',
  'c44af26be19d92edde78-23e204cf091af128b973',
  'c44af26be19d92edde78-41b6c07a2e70d0e615dd',
  'c44af26be19d92edde78-4bc9c7a4b31db2516008',
  'c44af26be19d92edde78-5aa6a258dd47c0e03659',
  'c44af26be19d92edde78-6e1b0329abf09cd3bfb0',
  'c44af26be19d92edde78-79f2259a52bcb0e73c98',
  'c44af26be19d92edde78-95363ac17aa5254189df',
];
const GUEST_LIST_AUDIT_TITLE = /^the planner's (?:guest list|guest list, seated|paper, a seated list's table plan) has named controls, landmarks, reduced motion, contrast, and focus-visible at (?:desktop|tablet|mobile)$/u;
test('the guest list route audit admission adds nine ordinary cases to the audit, three routes at three widths', () => {
  const admission = baseline.inventoryAdmissions[59];
  assert.equal(admission.date, '2026-11-25');
  assert.equal(admission.sourceFile, 'packages/web/e2e/accessibility-route-audit.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, guestListAuditCases);
  const titles = new Set();
  for (const id of guestListAuditCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'accessibility-route-audit.spec.ts');
    assert.deepEqual(row?.suitePath, ['accessibility-route-audit.spec.ts']);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
    assert.match(row?.title, GUEST_LIST_AUDIT_TITLE);
    titles.add(row?.title);
  }
  assert.equal(titles.size, 9);
  assert.equal(baseline.cases.filter((entry) => entry.file === 'accessibility-route-audit.spec.ts').length, 42);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
rejected('a guest list audit case cannot go missing from the listed suite', (input) => {
  specs(input.inventory).find((row) => row.id === guestListAuditCases[0]).id = `${'0'.repeat(20)}-${'0'.repeat(20)}`;
}, /missing or extra/);

const whatChangedCase = '1b07f1b6eeb3a7bdbe8c-261a9a2c3db7fdea89db';
test('the Day Board what-changed admission adds one ordinary case to its spec', () => {
  const admission = baseline.inventoryAdmissions[60];
  assert.equal(admission.date, '2026-12-07');
  assert.equal(admission.sourceFile, 'packages/web/e2e/day-board.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [whatChangedCase]);
  const row = baseline.cases.find((entry) => entry.id === whatChangedCase);
  assert.equal(row?.file, 'day-board.spec.ts');
  assert.deepEqual(row?.suitePath, ['day-board.spec.ts', 'Day Board']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const askedAssemblyCase = 'f1c17e56d03862f173b0-905d80a7c6ed8583f235';
test('the asked-for Grand Assembly admission adds one ordinary case to its spec', () => {
  const admission = baseline.inventoryAdmissions[61];
  assert.equal(admission.date, '2026-12-09');
  assert.equal(admission.sourceFile, 'packages/web/e2e/grand-assembly.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [askedAssemblyCase]);
  const row = baseline.cases.find((entry) => entry.id === askedAssemblyCase);
  assert.equal(row?.file, 'grand-assembly.spec.ts');
  assert.deepEqual(row?.suitePath, ['grand-assembly.spec.ts', 'Grand Assembly behind ?assembly=accio']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const mobileShellSplitCases = [
  '0566ce7e918d6e1cf20c-34792d5ff43a43e69a64',
  '0566ce7e918d6e1cf20c-6821c8f3b9e216d3cc7f',
  '0566ce7e918d6e1cf20c-68a9671622f0d300fd60',
  '0566ce7e918d6e1cf20c-69eb8da2190c2f9d34da',
  '0566ce7e918d6e1cf20c-839c8bef037127665620',
  '0566ce7e918d6e1cf20c-da06f8ca065e5740ab5b',
];
test('the mobile-shell split admission adds six ordinary cases to its spec and keeps the two split names', () => {
  const admission = baseline.inventoryAdmissions[62];
  assert.equal(admission.date, '2026-12-14');
  assert.equal(admission.sourceFile, 'packages/web/e2e/editor-mobile-shell.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [...mobileShellSplitCases].sort());
  for (const id of mobileShellSplitCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'editor-mobile-shell.spec.ts');
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  // The two cases that were split keep their names, so their ids stand and neither is admitted again.
  for (const title of ['desktop keeps keyboard shortcut hints', 'a signed-out visitor places and saves a table through touch']) {
    const kept = baseline.cases.filter((entry) => entry.file === 'editor-mobile-shell.spec.ts' && entry.title === title);
    assert.equal(kept.length, 1);
    assert.equal(mobileShellSplitCases.includes(kept[0].id), false);
  }
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const curtainHoldsForRoomCase = '8d390f5dc479fa7de503-17a50ef44f09efb24c02';
test('the arrival curtain admission adds one ordinary case in its own spec', () => {
  const admission = baseline.inventoryAdmissions[63];
  assert.equal(admission.date, '2026-12-14');
  assert.equal(admission.sourceFile, 'packages/web/e2e/planner-arrival-curtain.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [curtainHoldsForRoomCase]);
  const row = baseline.cases.find((entry) => entry.id === curtainHoldsForRoomCase);
  assert.equal(row?.file, 'planner-arrival-curtain.spec.ts');
  assert.deepEqual(row?.suitePath, ['planner-arrival-curtain.spec.ts']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const shardWarmUpCases = [
  'ec20a0f1dafbbe94e724-20ac2ee2ae9426520ec7',
  'ec20a0f1dafbbe94e724-260c571505a46d50d933',
  'ec20a0f1dafbbe94e724-665b135f1421712b6d4a',
];
test('the shard warm-up admission adds three ordinary cases in a spec of their own', () => {
  const admission = baseline.inventoryAdmissions[64];
  assert.equal(admission.date, '2026-12-14');
  assert.equal(admission.sourceFile, 'packages/web/e2e/warm-the-server.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [...shardWarmUpCases].sort());
  for (const id of shardWarmUpCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'warm-the-server.spec.ts');
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  // The spec is new with this admission: nothing in it was in the baseline before.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'warm-the-server.spec.ts').length, shardWarmUpCases.length);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const unknownRoomRefusalCase = '0f4d6526277b5a781f19-83c473162ec66a06abdf';
test('the unknown-room admission adds one ordinary case to the submit spec', () => {
  const admission = baseline.inventoryAdmissions[65];
  assert.equal(admission.date, '2026-12-16');
  assert.equal(admission.sourceFile, 'packages/web/e2e/planner-submit.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [unknownRoomRefusalCase]);
  const row = baseline.cases.find((entry) => entry.id === unknownRoomRefusalCase);
  assert.equal(row?.file, 'planner-submit.spec.ts');
  assert.equal(row?.title, 'a layout whose room could not be loaded is not sent, and the panel says to reload');
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  // One case more in a spec that was in the baseline already: its other cases keep their identities.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'planner-submit.spec.ts').length, 4);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const guestPortraitsCase = 'd93e3c383c6d89c7f27e-7e89bd1713825fe84d61';
test('the guest seating and portraits admission adds one ordinary case in its own new spec', () => {
  const admission = baseline.inventoryAdmissions[66];
  assert.equal(admission.date, '2026-12-17');
  assert.equal(admission.sourceFile, 'packages/web/e2e/guest-list-portraits.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [guestPortraitsCase]);
  const row = baseline.cases.find((entry) => entry.id === guestPortraitsCase);
  assert.equal(row?.file, 'guest-list-portraits.spec.ts');
  assert.deepEqual(row?.suitePath, ['guest-list-portraits.spec.ts', 'named guest seating rings and local portraits']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.filter((entry) => entry.file === 'guest-list-portraits.spec.ts').length, 1);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const phoneNoticeCases = {
  '0566ce7e918d6e1cf20c-b7466a1ce42d592aaec8': 'a tap that can set nothing down says why above the bar and its card, where it can be read',
  '0566ce7e918d6e1cf20c-6a77b51bb020126cb71f': 'the notice of a table before a door stands whole above that table\'s card, and its button moves the table clear',
  '0566ce7e918d6e1cf20c-3f59a7f3cba851fcbd93': 'the furniture list scrolls under a finger that lands on a row, and the finger picks nothing up',
};
test('the phone notices admission adds three ordinary cases to the mobile shell spec', () => {
  const admission = baseline.inventoryAdmissions[67];
  assert.equal(admission.date, '2026-12-19');
  assert.equal(admission.sourceFile, 'packages/web/e2e/editor-mobile-shell.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, Object.keys(phoneNoticeCases).sort());
  for (const [id, title] of Object.entries(phoneNoticeCases)) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'editor-mobile-shell.spec.ts');
    assert.equal(row?.title, title);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  // Three cases more in a spec that was in the baseline already: its other cases keep their identities.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'editor-mobile-shell.spec.ts').length, 18);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const refusedStorageCase = 'd2f56d7d370f0ba02e91-fb2aedfcfa8e83bc9c9d';
test('the refused-storage admission adds one ordinary case to the editor spec', () => {
  const admission = baseline.inventoryAdmissions[68];
  assert.equal(admission.date, '2026-12-19');
  assert.equal(admission.sourceFile, 'packages/web/e2e/editor.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [refusedStorageCase]);
  const row = baseline.cases.find((entry) => entry.id === refusedStorageCase);
  assert.equal(row?.file, 'editor.spec.ts');
  assert.equal(row?.title, 'a browser that refuses the site its storage opens the layout, and a drawing stays through the 2D plan and back');
  assert.deepEqual(row?.suitePath, ['editor.spec.ts', 'A browser that refuses the site its storage']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  // One case more in a spec that was in the baseline already: its other cases keep their identities.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'editor.spec.ts').length, 16);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const sendSaysWhyCases = {
  '098b539f18aead5c39f5-de75abf3efbe0ae356b2': 'a layout that could not be sent says why over the Send button, clear of the view switch, the save notice and the schedule card',
};
test('the Send says why admission adds one ordinary case to the public config flow spec', () => {
  const admission = baseline.inventoryAdmissions[69];
  assert.equal(admission.date, '2026-12-19');
  assert.equal(admission.sourceFile, 'packages/web/e2e/public-config-flow.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, Object.keys(sendSaysWhyCases).sort());
  for (const [id, title] of Object.entries(sendSaysWhyCases)) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'public-config-flow.spec.ts');
    assert.equal(row?.title, title);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  // One case more in a spec that was in the baseline already: its other cases keep their identities.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'public-config-flow.spec.ts').length, 16);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const removalSaysWhatWentDeskCases = {
  '098b539f18aead5c39f5-c6f12b6766987c588618': 'a table removed on a desk is told of clear of the planner\'s bars and columns, in a narrow window too, and the Undo beside it puts the table back',
};
test('the removal says what went admission adds one ordinary case to the public config flow spec', () => {
  const admission = baseline.inventoryAdmissions[70];
  assert.equal(admission.date, '2026-12-19');
  assert.equal(admission.sourceFile, 'packages/web/e2e/public-config-flow.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, Object.keys(removalSaysWhatWentDeskCases).sort());
  for (const [id, title] of Object.entries(removalSaysWhatWentDeskCases)) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'public-config-flow.spec.ts');
    assert.equal(row?.title, title);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  // One case more in a spec that was in the baseline already: its other cases keep their identities.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'public-config-flow.spec.ts').length, 16);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const removalSaysWhatWentPhoneCases = {
  '0566ce7e918d6e1cf20c-4d7b2d3f3387d4da8dd1': 'a table removed on a phone is told of above the bar, and the Undo beside it takes a press and puts the table back',
};
test('the removal says what went admission adds one ordinary case to the mobile shell spec', () => {
  const admission = baseline.inventoryAdmissions[71];
  assert.equal(admission.date, '2026-12-19');
  assert.equal(admission.sourceFile, 'packages/web/e2e/editor-mobile-shell.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, Object.keys(removalSaysWhatWentPhoneCases).sort());
  for (const [id, title] of Object.entries(removalSaysWhatWentPhoneCases)) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'editor-mobile-shell.spec.ts');
    assert.equal(row?.title, title);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  // One case more in a spec that was in the baseline already: its other cases keep their identities.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'editor-mobile-shell.spec.ts').length, 18);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const turnedPiecesCase = '070d581a58a896c4a942-8c0e86e5d13670afe84a';
test('the turned pieces admission adds one ordinary case in its own spec', () => {
  const admission = baseline.inventoryAdmissions[74];
  assert.equal(admission.date, '2026-12-23');
  assert.equal(admission.sourceFile, 'packages/web/e2e/planner-turned-pieces.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [turnedPiecesCase]);
  const row = baseline.cases.find((entry) => entry.id === turnedPiecesCase);
  assert.equal(row?.file, 'planner-turned-pieces.spec.ts');
  assert.equal(row?.title, 'a row drawn with a turned chair runs under the pointer, and the 2D plan shows a slanted table as it stands');
  assert.deepEqual(row?.suitePath, ['planner-turned-pieces.spec.ts']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  // The only case of a new spec.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'planner-turned-pieces.spec.ts').length, 1);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const eventDetailsByTouchCase = '1f9acf1391062a4800ce-c7bac5f8b53f6f7452ae';
test('the Event details by touch admission adds one ordinary case in its own spec', () => {
  const admission = baseline.inventoryAdmissions[75];
  assert.equal(admission.date, '2026-12-23');
  assert.equal(admission.sourceFile, 'packages/web/e2e/event-details-by-touch.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [eventDetailsByTouchCase]);
  const row = baseline.cases.find((entry) => entry.id === eventDetailsByTouchCase);
  assert.equal(row?.file, 'event-details-by-touch.spec.ts');
  assert.equal(row?.title, 'on a phone every field of Event details can be read and tapped, and a door taken off by a tap comes back with its times');
  assert.deepEqual(row?.suitePath, ['event-details-by-touch.spec.ts']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  // The only case of a new spec.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'event-details-by-touch.spec.ts').length, 1);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const newerVersionPhoneCases = [
  ['0d8ceb1ff5fdd4fd6824-40e40128a649bd79a5ba', 'v1 on a phone: a Keep mine that met no connection has chosen nothing, and the page opened again asks once more'],
  ['0d8ceb1ff5fdd4fd6824-bd374da2509399033b34', 'v1 on a phone: a newer version saved from another page opens with this one an Undo away, and only Keep mine replaces it'],
];
test('the newer version admission adds two ordinary cases to the planner leaving spec', () => {
  const admission = baseline.inventoryAdmissions[76];
  assert.equal(admission.date, '2026-12-23');
  assert.equal(admission.sourceFile, 'packages/web/e2e/planner-work-survives.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, newerVersionPhoneCases.map(([id]) => id));
  for (const [id, title] of newerVersionPhoneCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'planner-work-survives.spec.ts');
    assert.equal(row?.title, title);
    assert.deepEqual(row?.suitePath, ['planner-work-survives.spec.ts']);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  // Two cases more in a spec that was in the baseline already: its other cases keep their identities.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'planner-work-survives.spec.ts').length, 8);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const looseRequestCase = '1b07f1b6eeb3a7bdbe8c-5f32695fbb8a24881926';
test('the Day Board request-with-no-booking admission adds one ordinary case to its spec', () => {
  const admission = baseline.inventoryAdmissions[77];
  assert.equal(admission.date, '2026-12-24');
  assert.equal(admission.sourceFile, 'packages/web/e2e/day-board.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [looseRequestCase]);
  const row = baseline.cases.find((entry) => entry.id === looseRequestCase);
  assert.equal(row?.file, 'day-board.spec.ts');
  assert.equal(row?.title, 'opens a request that has no booking and gives the keyboard back, and prints the whole day whatever the screen was narrowed to');
  assert.deepEqual(row?.suitePath, ['day-board.spec.ts', 'Day Board']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.filter((entry) => entry.file === 'day-board.spec.ts').length, 8);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const enquiryLetterCases = [
  ['e0f477fd55e0377354fe-183a058234218cd6f5f1', "the questions, the room's words and the letter never lie over each other, from a small phone to a wide screen"],
  ['e0f477fd55e0377354fe-505d1429423ed610d768', "a press on Send counts while a mistake is being named, and every mistake is named at once"],
  ['e0f477fd55e0377354fe-818f5b09eba039502fd6', "a jump to the form stops with its heading and the letter's first line clear of the header"],
  ['e0f477fd55e0377354fe-a1ff2485834ac868679b', "a letter that was taken is confirmed at once, folds and goes; one that was refused stays where it is"],
];
test('the enquiry letter admission adds four ordinary cases in a spec of their own', () => {
  const admission = baseline.inventoryAdmissions[78];
  assert.equal(admission.date, '2026-12-24');
  assert.equal(admission.sourceFile, 'packages/web/e2e/enquiry-letter.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, enquiryLetterCases.map(([id]) => id));
  for (const [id, title] of enquiryLetterCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'enquiry-letter.spec.ts');
    assert.equal(row?.title, title);
    assert.deepEqual(row?.suitePath, ['enquiry-letter.spec.ts']);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  // Every case of a new spec.
  assert.equal(baseline.cases.filter((entry) => entry.file === 'enquiry-letter.spec.ts').length, 4);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const firstFileCase = ['5d2868f7d23420c27cca-cb01fa8b35d119db553e', 'a page whose first file will not load opens again by itself, and says so when it still will not'];
test('the first-file admission adds one ordinary case to the navigation spec', () => {
  const admission = baseline.inventoryAdmissions[79];
  assert.equal(admission.date, '2026-12-24');
  assert.equal(admission.sourceFile, 'packages/web/e2e/navigation.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [firstFileCase[0]]);
  const row = baseline.cases.find((entry) => entry.id === firstFileCase[0]);
  assert.equal(row?.file, 'navigation.spec.ts');
  assert.equal(row?.title, firstFileCase[1]);
  assert.deepEqual(row?.suitePath, ['navigation.spec.ts', 'Navigation']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const daySheetsCase = '1b07f1b6eeb3a7bdbe8c-45cae18ab63914d06db7';
test('the day-sheets admission adds one ordinary case to the Day Board spec', () => {
  const admission = baseline.inventoryAdmissions[80];
  assert.equal(admission.date, '2026-12-24');
  assert.equal(admission.sourceFile, 'packages/web/e2e/day-board.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [daySheetsCase]);
  const row = baseline.cases.find((entry) => entry.id === daySheetsCase);
  assert.equal(row?.file, 'day-board.spec.ts');
  assert.equal(row?.title, "saves the day's sheets under their own name on one press, and says so when they do not arrive or may not be had");
  assert.deepEqual(row?.suitePath, ['day-board.spec.ts', 'Day Board']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.filter((entry) => entry.file === 'day-board.spec.ts').length, 8);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const translatedBoardCase = '1b07f1b6eeb3a7bdbe8c-268a291c304373d1dce8';
test('the translated Day Board admission adds one ordinary case to its spec', () => {
  const admission = baseline.inventoryAdmissions[81];
  assert.equal(admission.date, '2026-12-24');
  assert.equal(admission.sourceFile, 'packages/web/e2e/day-board.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [translatedBoardCase]);
  const row = baseline.cases.find((entry) => entry.id === translatedBoardCase);
  assert.equal(row?.file, 'day-board.spec.ts');
  assert.equal(row?.title, 'goes on from day to day in a page the browser has translated');
  assert.deepEqual(row?.suitePath, ['day-board.spec.ts', 'Day Board']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
});

const keptRefusalCase = '5d2868f7d23420c27cca-b0f5d2bd01c3cbd177aa';
test('the kept-refusal admission adds one ordinary case to the navigation spec', () => {
  const admission = baseline.inventoryAdmissions[82];
  assert.equal(admission.date, '2026-12-25');
  assert.equal(admission.sourceFile, 'packages/web/e2e/navigation.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [keptRefusalCase]);
  const row = baseline.cases.find((entry) => entry.id === keptRefusalCase);
  assert.equal(row?.file, 'navigation.spec.ts');
  assert.equal(row?.title, 'a file that the browser was told to keep as missing is asked for anew, and the page opens by itself');
  assert.deepEqual(row?.suitePath, ['navigation.spec.ts', 'Navigation']);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
});

const opensThereCases = [
  ['4017dff0163ed13a06f1-3a2addd0ecad7300c9f4', "a link to a plan that Studio saved opens Studio, and Back goes to where the link was"],
  ['4017dff0163ed13a06f1-d1d0c3c04f8098c88bac', "a link to a plan that Studio saved, and the person stays when the browser asks before it leaves: the plan opens here"],
  ['4017dff0163ed13a06f1-bc6d4b7c4e047c459596', "work kept here on a plan that Studio has saved since: the refused save leads there, and the way back arrives with the work"],
];
test('the admission of where a plan opens adds three ordinary cases in a spec of their own', () => {
  const admission = baseline.inventoryAdmissions[83];
  assert.equal(admission.date, '2026-12-25');
  assert.equal(admission.sourceFile, 'packages/web/e2e/planner-opens-in-studio.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, opensThereCases.map(([id]) => id).sort());
  for (const [id, title] of opensThereCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'planner-opens-in-studio.spec.ts');
    assert.equal(row?.title, title);
    assert.deepEqual(row?.suitePath, ['planner-opens-in-studio.spec.ts']);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((entry) => entry.file === 'planner-opens-in-studio.spec.ts').length, 3);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const floorWorkCases = [
  { id: '1c53bf9b7defc5b8f4b3-cc1a5416403efd29edfc', title: 'a task and an issue wait for Elaine, are told to Graham, and go under her name',
    suitePath: ['floor-work-its-author.spec.ts', 'One tablet, two people in turn, on a phone'] },
  { id: '1c53bf9b7defc5b8f4b3-799a39f9e736260dd07b', title: 'a fact about a room waits for Elaine, is told to Graham in its slot, and goes under her name with the time of her tap',
    suitePath: ['floor-work-its-author.spec.ts', 'One tablet, two people in turn, on a phone'] },
  { id: '1c53bf9b7defc5b8f4b3-cf5055d9c6de848346af', title: 'checks on the sheet wait for Elaine, are told to Graham on their rows, and go under her name',
    suitePath: ['floor-work-its-author.spec.ts', 'One tablet, two people in turn, on a phone'] },
  { id: '1c53bf9b7defc5b8f4b3-d5d4131bdf41fb11f0ac', title: 'work that nobody’s name is with goes on a person’s word, and old work is asked about',
    suitePath: ['floor-work-its-author.spec.ts', 'One tablet, two people in turn, on a phone'] },
  { id: '1c53bf9b7defc5b8f4b3-6e16d926008ad722e328', title: 'a task and an issue wait for Elaine, are told to Graham, and go under her name',
    suitePath: ['floor-work-its-author.spec.ts', 'One tablet, two people in turn, on a desk'] },
  { id: '1c53bf9b7defc5b8f4b3-e4861ca634c357c60d57', title: 'a fact about a room waits for Elaine, is told to Graham in its slot, and goes under her name with the time of her tap',
    suitePath: ['floor-work-its-author.spec.ts', 'One tablet, two people in turn, on a desk'] },
  { id: '1c53bf9b7defc5b8f4b3-3ad48d60756aa5a0c833', title: 'checks on the sheet wait for Elaine, are told to Graham on their rows, and go under her name',
    suitePath: ['floor-work-its-author.spec.ts', 'One tablet, two people in turn, on a desk'] },
  { id: '1c53bf9b7defc5b8f4b3-6481afdc2ef78d6617bb', title: 'work that nobody’s name is with goes on a person’s word, and old work is asked about',
    suitePath: ['floor-work-its-author.spec.ts', 'One tablet, two people in turn, on a desk'] },
];
test('the floor-work admission adds exactly eight ordinary cases to its own spec', () => {
  const admission = baseline.inventoryAdmissions[84];
  assert.equal(admission.date, '2026-12-26');
  assert.equal(admission.sourceFile, 'packages/web/e2e/floor-work-its-author.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, floorWorkCases.map((entry) => entry.id).sort());
  for (const entry of floorWorkCases) {
    const row = baseline.cases.find((one) => one.id === entry.id);
    assert.equal(row?.file, 'floor-work-its-author.spec.ts');
    assert.equal(row?.title, entry.title);
    assert.deepEqual(row?.suitePath, entry.suitePath);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
});

const lostModelCase = ['13a7f61ee2630e1495c4-3272121268a355550526', 'a building model that does not come leaves the tour standing, says so, and comes when it is asked for again'];
test('the lost-model admission adds one ordinary case to the tour walk spec', () => {
  const admission = baseline.inventoryAdmissions[85];
  assert.equal(admission.date, '2026-12-26');
  assert.equal(admission.sourceFile, 'packages/web/e2e/twin-walk.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, [lostModelCase[0]]);
  const row = baseline.cases.find((entry) => entry.id === lostModelCase[0]);
  assert.equal(row?.file, 'twin-walk.spec.ts');
  assert.equal(row?.title, lostModelCase[1]);
  assert.deepEqual(row?.suitePath, ['twin-walk.spec.ts', "on a phone, where only the visitor asks for the building's model"]);
  assert.equal(row?.project, 'chromium');
  assert.equal(row?.expectedStatus, 'passed');
  assert.equal(baseline.cases.filter((entry) => entry.file === 'twin-walk.spec.ts').length, 13);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const bridgeCases = [
  ['d6b8fc1a7ed91b570d3e-b4dbc2b6a67d1a290656', "a move is saved, and with no connection the plan opens again from this device and saves later"],
  ['d6b8fc1a7ed91b570d3e-555a4fcc56446f288302', "two tabs of one plan hold the same room, and one of them saves it"],
  ['d6b8fc1a7ed91b570d3e-5682985869fe5078ea85', "a choice made in the tab that does not save is carried out by the one that does"],
  ['d6b8fc1a7ed91b570d3e-58227eae7f7fbde19e6e', "somebody else's plan is not opened, and nothing of it is given to the page"],
];
test('the bridge admission adds four ordinary cases in a spec of their own', () => {
  const admission = baseline.inventoryAdmissions[86];
  assert.equal(admission.date, '2026-12-26');
  assert.equal(admission.sourceFile, 'packages/web/e2e/studio-bridge.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, bridgeCases.map(([id]) => id).sort());
  for (const [id, title] of bridgeCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'studio-bridge.spec.ts');
    assert.equal(row?.title, title);
    assert.deepEqual(row?.suitePath, ['studio-bridge.spec.ts']);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((entry) => entry.file === 'studio-bridge.spec.ts').length, 5);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const bridgeSendCases = [
  ['d6b8fc1a7ed91b570d3e-e8c3e5eb2c74fd856469', "a plan is sent once although the first answer is lost, is looked at while the venue has it, and is changed again once it is withdrawn"],
];
test('the sending admission adds one ordinary case to the spec of the bridge', () => {
  const admission = baseline.inventoryAdmissions[87];
  assert.equal(admission.date, '2026-12-28');
  assert.equal(admission.sourceFile, 'packages/web/e2e/studio-bridge.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, bridgeSendCases.map(([id]) => id).sort());
  for (const [id, title] of bridgeSendCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'studio-bridge.spec.ts');
    assert.equal(row?.title, title);
    assert.deepEqual(row?.suitePath, ['studio-bridge.spec.ts']);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((entry) => entry.file === 'studio-bridge.spec.ts').length, 5);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const sentLayoutCases = [
  ['2b0f1e7e3dd84dedba2e-e7c1460b663ef76fcc30', "the layout that came with an enquiry is drawn as it was sent, and moves nothing when it comes (desk)"],
  ['2b0f1e7e3dd84dedba2e-2985436f0d16ae473cee', "where its answer is lost the desk says so, reads it again at a press, and moves nothing (desk)"],
  ['2b0f1e7e3dd84dedba2e-0426206ff541c3771ea5', "the layout that came with an enquiry is drawn as it was sent, and moves nothing when it comes (phone)"],
  ['2b0f1e7e3dd84dedba2e-5feed6d0e92021c646bc', "where its answer is lost the desk says so, reads it again at a press, and moves nothing (phone)"],
  ['2b0f1e7e3dd84dedba2e-26510db2dc0c0346907f', "the layout that came with an enquiry is drawn as it was sent, and moves nothing when it comes (small phone)"],
  ['2b0f1e7e3dd84dedba2e-4138e1a42a5ec6decf89', "where its answer is lost the desk says so, reads it again at a press, and moves nothing (small phone)"],
];
test('the sent-layout admission adds six ordinary cases in a spec of their own', () => {
  const admission = baseline.inventoryAdmissions[88];
  assert.equal(admission.date, '2026-12-31');
  assert.equal(admission.sourceFile, 'packages/web/e2e/enquiries-sent-layout.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, sentLayoutCases.map(([id]) => id).sort());
  for (const [id, title] of sentLayoutCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'enquiries-sent-layout.spec.ts');
    assert.equal(row?.title, title);
    assert.deepEqual(row?.suitePath, ['enquiries-sent-layout.spec.ts']);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((entry) => entry.file === 'enquiries-sent-layout.spec.ts').length, 6);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});

const eventStartCases = [
  ['d7209f7546a222b0f027-d7a09591adacd8333cba', "one press begins an event's first layout in Studio, and Back goes to where the link was"],
  ['d7209f7546a222b0f027-fe4f7014aed9fad48175', "an answer that is lost on a phone: the page says that it can't know, and the next press opens the layout that was made"],
];
test('the event-start admission adds two ordinary cases in a spec of their own', () => {
  const admission = baseline.inventoryAdmissions[89];
  assert.equal(admission.date, '2026-12-31');
  assert.equal(admission.sourceFile, 'packages/web/e2e/event-starts-in-studio.spec.ts');
  assert.match(admission.sourceCommit, /^[0-9a-f]{40}$/u);
  assert.match(admission.sourceFileGitBlobSha256, /^[0-9a-f]{64}$/u);
  assert.match(admission.inventorySha256, /^[0-9a-f]{64}$/u);
  assert.equal(admission.expectedStatus, 'passed');
  assert.deepEqual(admission.caseIds, eventStartCases.map(([id]) => id).sort());
  for (const [id, title] of eventStartCases) {
    const row = baseline.cases.find((entry) => entry.id === id);
    assert.equal(row?.file, 'event-starts-in-studio.spec.ts');
    assert.equal(row?.title, title);
    assert.deepEqual(row?.suitePath, ['event-starts-in-studio.spec.ts']);
    assert.equal(row?.project, 'chromium');
    assert.equal(row?.expectedStatus, 'passed');
  }
  assert.equal(baseline.cases.filter((entry) => entry.file === 'event-starts-in-studio.spec.ts').length, 2);
  assert.equal(baseline.cases.filter((entry) => entry.expectedStatus === 'passed').length,
    BROWSER_POLICY.total - BROWSER_POLICY.skipped - BROWSER_POLICY.expectedFailures);
  assert.equal(baseline.cases.length, BROWSER_POLICY.total);
});
