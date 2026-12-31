import assert from "node:assert/strict";
import { test } from "node:test";
import { phoneDragVerdict } from "./phone-drag-verdict.mjs";

const QUIET_CPU = 15;
const GOOD = { work: true, passes: true, compiles: true, cameraStill: true, placed: true, lifted: true };

/** A run at the phone's speed on a quiet machine with everything in order, but for what a case changes. */
const verdict = (changes = {}) => phoneDragVerdict({
  throttle: 4, cpuBefore: 3, cpuAfter: 4, quietCpu: QUIET_CPU, hardFault: false, gestures: [GOOD, GOOD], ...changes,
});

/** The machines a frame's work cannot be measured on, with the text a person has always been given there. */
const UNQUIET = [
  { machine: "a machine at 90 % before the run", cpu: { cpuBefore: 90 }, says: "unmeasured: system CPU 90 % / 4 % (needs < 15 %)" },
  { machine: "a machine at 90 % after the run", cpu: { cpuAfter: 90 }, says: "unmeasured: system CPU 3 % / 90 % (needs < 15 %)" },
  { machine: "a machine whose load cannot be read", cpu: { cpuBefore: null, cpuAfter: null }, says: "unmeasured: system CPU null % / null % (needs < 15 %)" },
  { machine: "a machine whose load can be read only once", cpu: { cpuAfter: null }, says: "unmeasured: system CPU 3 % / null % (needs < 15 %)" },
];

for (const { machine, cpu, says } of UNQUIET) {
  test(`a run that broke off, or could not draw, fails on ${machine}`, () => {
    assert.equal(verdict({ ...cpu, hardFault: true }), "fail");
    assert.equal(verdict({ ...cpu, hardFault: true, gestures: [] }), "fail");
  });

  // The last one stands for a check that is added later: it fails the run until somebody says otherwise.
  for (const check of ["passes", "compiles", "cameraStill", "placed", "lifted", "aCheckNobodyKnowsYet"]) {
    test(`"${check}" not met, in either gesture, fails on ${machine}`, () => {
      assert.equal(verdict({ ...cpu, gestures: [{ ...GOOD, [check]: false }, GOOD] }), "fail");
      assert.equal(verdict({ ...cpu, gestures: [GOOD, { ...GOOD, work: false, [check]: false }] }), "fail");
    });
  }

  test(`only the frame's work is left unmeasured on ${machine}`, () => {
    assert.equal(verdict({ ...cpu, gestures: [{ ...GOOD, work: false }, GOOD] }), says);
    assert.equal(verdict(cpu), says);
  });
}

test("too much work in a frame fails on a quiet machine", () => {
  assert.equal(verdict({ gestures: [GOOD, { ...GOOD, work: false }] }), "fail");
});

test("at the machine's own speed the work is judged however busy it is", () => {
  for (const { cpu } of UNQUIET) {
    assert.equal(verdict({ ...cpu, throttle: 1, gestures: [{ ...GOOD, work: false }] }), "fail");
    assert.equal(verdict({ ...cpu, throttle: 1 }), "pass");
  }
});

test("everything in order passes on a quiet machine, and exactly the limit is still quiet", () => {
  assert.equal(verdict(), "pass");
  assert.equal(verdict({ cpuBefore: QUIET_CPU, cpuAfter: QUIET_CPU }), "pass");
  assert.equal(verdict({ cpuBefore: QUIET_CPU, cpuAfter: QUIET_CPU, gestures: [{ ...GOOD, work: false }] }), "fail");
});
