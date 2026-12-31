import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlanByShortCode } from "../PlanByShortCode.js";

// A plan's six characters lead to Trades Hall Studio where it is open, and to this planner where it is not.

const PLANNER = "This planner";
const STUCK = "This plan hasn’t openedThe planner didn’t answer in time. Check your connection, then try again.";
const TRY_AGAIN = (): HTMLElement => screen.getByRole("button", { name: "Try again" });
let left: string[] = [];
let answers: ((answer: Response) => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  left = [];
  answers = [];
  vi.spyOn(window.location, "replace").mockImplementation((address) => { left.push(String(address)); });
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { answers.push(resolve); })));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const page = (code = "k7m2pq"): React.ReactElement => <PlanByShortCode code={code} planner={<p>{PLANNER}</p>} />;
const passes = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function says(studio: "open" | "closed"): Promise<void> {
  answers.at(-1)?.(Response.json({ studio }));
  await passes(0);
}

describe("a plan's six characters", () => {
  it("open it in Studio, in this page's place, and this planner is never drawn", async () => {
    render(page());
    expect([left, screen.queryByText(PLANNER)]).toEqual([[], null]);
    await says("open");
    expect([left, screen.queryByText(PLANNER)]).toEqual([["/studio/index.html?plan=k7m2pq"], null]);
    // The person stayed when the browser asked first, or Studio's page doesn't come. This planner could only say that there is no such plan.
    await passes(9_999);
    expect(screen.queryByRole("alert")).toBeNull();
    await passes(1);
    expect([screen.queryByText(PLANNER), screen.getByRole("alert").textContent]).toEqual([null, STUCK]);
    fireEvent.click(TRY_AGAIN());
    await says("open");
    expect(left).toEqual(["/studio/index.html?plan=k7m2pq", "/studio/index.html?plan=k7m2pq"]);
  });

  it("open this planner where the site says that Studio is not open", async () => {
    render(page());
    await says("closed");
    expect([left, screen.queryByText(PLANNER) !== null]).toEqual([[], true]);
  });

  it("where nobody answers, the page says so, and Try again asks again", async () => {
    render(page());
    await passes(9_999);
    expect(screen.queryByRole("alert")).toBeNull();
    await passes(1);
    expect([left, screen.queryByText(PLANNER), screen.getByRole("alert").textContent]).toEqual([[], null, STUCK]);
    expect(screen.queryByRole("status")).toBeNull();
    // An answer that comes too late leads nobody anywhere.
    await says("open");
    expect(left).toEqual([]);

    const asked = answers.length;
    TRY_AGAIN().focus();
    fireEvent.click(TRY_AGAIN());
    fireEvent.click(TRY_AGAIN());
    expect(answers).toHaveLength(asked + 1);
    expect([screen.getByRole("status").textContent, TRY_AGAIN().getAttribute("aria-disabled"), document.activeElement === TRY_AGAIN()]).toEqual(["Opening the plan…", "true", true]);
    await passes(10_000);
    expect([screen.queryByRole("status"), TRY_AGAIN().getAttribute("aria-disabled")]).toEqual([null, "false"]);
    fireEvent.click(TRY_AGAIN());
    await says("open");
    expect(left).toEqual(["/studio/index.html?plan=k7m2pq"]);
  });

  it("a connection that comes back asks by itself, and only while the page is stuck", async () => {
    render(page());
    window.dispatchEvent(new Event("online"));
    expect(answers).toHaveLength(1);
    await passes(10_000);
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
    expect(answers).toHaveLength(2);
    await says("closed");
    expect([left, screen.queryByText(PLANNER) !== null]).toEqual([[], true]);
    window.dispatchEvent(new Event("online"));
    expect(answers).toHaveLength(2);
  });

  it("take nobody away from a page they have gone to meanwhile", async () => {
    const { unmount } = render(page());
    unmount();
    await says("open");
    await passes(10_000);
    expect(left).toEqual([]);
  });
});
