/**
 * The drag check's verdict (phone-drag-budget.mjs), apart from the browser so that a test can hold it.
 *
 * Only the time a frame's work takes depends on how busy the machine is, so only that ("work") can go
 * unmeasured. A run that broke off, a shader that does not compile, a camera that moved, a piece that never
 * landed, or any check added later, fails the run on any machine.
 *
 * @param {{
 *   throttle: number,
 *   cpuBefore: number | null,
 *   cpuAfter: number | null,
 *   quietCpu: number,
 *   hardFault: boolean,
 *   gestures: Record<string, boolean>[],
 * }} run `cpuBefore` and `cpuAfter` are the system's load, %, null where it cannot be read, quiet up to and
 *   including `quietCpu`; `hardFault` is true when the run threw or the graphics reported errors; `gestures`
 *   holds the `checks` of each measured gesture.
 * @returns {string} "fail", "pass", or "unmeasured: " and why.
 */
export function phoneDragVerdict({ throttle, cpuBefore, cpuAfter, quietCpu, hardFault, gestures }) {
  const unmet = gestures.flatMap((checks) => Object.keys(checks).filter((name) => !checks[name]));
  if (hardFault || unmet.some((name) => name !== "work")) return "fail";
  const loud = [cpuBefore, cpuAfter].some((cpu) => cpu === null || cpu > quietCpu);
  if (throttle >= 4 && loud) {
    return `unmeasured: system CPU ${String(cpuBefore)} % / ${String(cpuAfter)} % (needs < ${String(quietCpu)} %)`;
  }
  return unmet.length > 0 ? "fail" : "pass";
}
