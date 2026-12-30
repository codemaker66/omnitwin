import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { timersOfThePage } from "../page-ends.js";

const { setTimeout: wait, setInterval: every } = globalThis;
const goBy = (ms: number): Promise<void> => new Promise((resolve) => { wait(resolve, ms); });

// The set-up of every test file sees to it, as the file's last hook. Only what a beforeAll returns runs behind that one.
const leftBehind = vi.fn();
beforeAll(() => async () => {
  await goBy(80);
  expect(leftBehind, "a timer that this file had still set").not.toHaveBeenCalled();
});
afterAll(() => { wait(leftBehind, 20); });

afterEach(() => { globalThis.setTimeout = wait; globalThis.setInterval = every; });

describe("the end of a page in a page test", () => {
  it("takes with it the timers that the page had still set, as a browser does", async () => {
    const close = timersOfThePage();
    const came = vi.fn();
    window.setTimeout(came, 5, "once");
    window.setTimeout(came, 60, "too late");
    window.setInterval(came, 60, "again and again");
    await goBy(30);
    expect(came.mock.calls).toEqual([["once"]]);
    close();
    await goBy(120);
    expect(came).toHaveBeenCalledTimes(1);
  });
});
