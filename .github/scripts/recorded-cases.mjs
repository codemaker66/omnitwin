import { appendFileSync } from 'node:fs';

// A Playwright reporter for "Record visual baselines": holds a recording to what was asked of it. A case that is skipped ends
// well for Playwright, and so does one that compares no picture. A recording of nothing then said "No baseline changed", in the
// very words of one whose pictures had all been drawn again and were the same.
//
// Every case that was asked for has to run and to compare at least one picture, or the run fails here and the workflow commits
// nothing. It is taken from the branch the workflow was started on and runs beside any older checkout, so it imports nothing
// of the repository's.

const PICTURE = /\b(?:toHaveScreenshot|toMatchSnapshot)\b/u;

/** How many pictures a result compared: Playwright names each comparison as a step, however deep in other steps it stands. */
export function picturesIn(steps) {
  return steps.reduce((sum, step) => sum + (step.category === 'expect' && PICTURE.test(step.title) ? 1 : picturesIn(step.steps ?? [])), 0);
}

/**
 * What is wrong with a recording, one line for each thing, and how much was compared. `asked` are the cases as they were typed
 * (e2e/<file>.spec.ts, or with :<line>). `cases` is every case Playwright took: { file, lines, title, ran, pictures }, where
 * `lines` are the case's own line and those of the groups it stands in, each of which may be asked for.
 */
export function judgeRecording(asked, cases) {
  const wrong = [];
  for (const request of asked) {
    const [, file, line] = /^(.+?\.spec\.ts)(?::(\d+))?$/u.exec(request) ?? [null, request];
    if (!cases.some((one) => one.file.endsWith(`/${file}`) && (line === undefined || one.lines.includes(Number(line))))) wrong.push(`${request} names no case`);
  }
  for (const { file, lines, title, ran, pictures } of cases) {
    const name = `${file.slice(file.lastIndexOf('/') + 1)}:${lines[0]} (${title})`;
    if (!ran) wrong.push(`${name} did not run: it was skipped`);
    else if (pictures === 0) wrong.push(`${name} compared no picture`);
  }
  if (cases.length === 0 && wrong.length === 0) wrong.push('no case ran');
  return { wrong, pictures: cases.reduce((sum, one) => sum + one.pictures, 0), cases: cases.length };
}

const count = (number, one) => `${number} ${one}${number === 1 ? '' : 's'}`;

export default class RecordedCases {
  // The line reporter beside it prints the run itself.
  printsToStdio() { return false; }

  onBegin(_, suite) { this.suite = suite; }

  onEnd({ status }) {
    // What failed for another reason has been said by Playwright, and fails the step by itself.
    if (status !== 'passed') return undefined;
    const cases = this.suite.allTests().map((test) => {
      const lines = [test.location.line], last = test.results.at(-1);
      for (let parent = test.parent; parent !== undefined; parent = parent.parent) if (parent.location !== undefined) lines.push(parent.location.line);
      return { file: test.location.file.replaceAll('\\', '/'), lines, title: test.title, ran: last?.status === 'passed', pictures: picturesIn(last?.steps ?? []) };
    });
    const { wrong, ...compared } = judgeRecording((process.env.SPECS ?? '').split(' ').filter(Boolean), cases);
    for (const line of wrong) process.stdout.write(`::error::${line}\n`);
    if (wrong.length > 0) {
      process.stdout.write('Nothing of this recording is kept: name only cases that run here and compare a picture, one by one with their lines if a file holds others too.\n');
      return { status: 'failed' };
    }
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `compared=${count(compared.pictures, 'picture')} of ${count(compared.cases, 'case')}\n`);
    return undefined;
  }
}
