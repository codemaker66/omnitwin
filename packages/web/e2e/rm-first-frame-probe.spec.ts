import { captureLaunchOptions } from "./support/capture-launch.js";
import { stubPlannerBootstrap } from "./support/plan-bootstrap.js";
import { evidenceDeadline, readStageTimeline, recordStageTimeline, stageMilestone } from "./support/stage-timeline.js";
import { test } from "./support/staged-reception.js";

// A measurement on a throwaway branch, never to be merged. It opens the planner exactly as
// plan-room-resolve-reduced-motion.spec.ts does, waits up to ninety seconds for the stage to read developing, and
// prints what the page did meanwhile: each WebGL context asked for and how long that took, a context lost, long
// tasks, slow requests, and what the stage said as it changed. It always passes.
// The trace is always kept here, so that a slow run's can be read; the case it stands in for keeps one on failure.
test.use({ launchOptions: captureLaunchOptions, trace: { mode: "on", screenshots: false } });

declare global {
  interface Window { __rmMarks?: string[] }
}

test.describe("first frame probe", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("what the page does until the stage reads developing", async ({ page, stagedReception, workerEventLoop }, testInfo) => {
    test.setTimeout(240_000);
    void stagedReception;
    const answerBy = evidenceDeadline(testInfo, workerEventLoop.startedAt);
    const said: string[] = [];
    page.on("pageerror", (error) => { said.push(`pageerror ${error.message.slice(0, 200)}`); });
    page.on("console", (message) => { if (message.type() === "error" || message.type() === "warning") said.push(`${message.type()} ${message.text().slice(0, 200)}`); });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await recordStageTimeline(page);
    await page.addInitScript(() => {
      if (window.top !== window) return;
      const marks: string[] = [];
      window.__rmMarks = marks;
      const at = (): number => Math.round(performance.now());
      const wrap = (proto: { getContext: (...args: unknown[]) => unknown }, where: string): void => {
        const get = proto.getContext;
        proto.getContext = function (this: EventTarget & { __rm?: boolean }, ...args: unknown[]): unknown {
          const began = performance.now();
          const context = get.apply(this, args);
          marks.push(`${String(at())} ${where}.getContext(${String(args[0])}) took ${String(Math.round(performance.now() - began))} ms -> ${context === null ? "null" : "a context"}`);
          if (context !== null && this.__rm !== true) {
            this.__rm = true;
            this.addEventListener("webglcontextlost", () => { marks.push(`${String(at())} context LOST`); });
            this.addEventListener("webglcontextrestored", () => { marks.push(`${String(at())} context restored`); });
          }
          return context;
        };
      };
      wrap(HTMLCanvasElement.prototype as never, "canvas");
      if (typeof OffscreenCanvas !== "undefined") wrap(OffscreenCanvas.prototype as never, "offscreen");
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) if (entry.duration >= 300) marks.push(`${String(Math.round(entry.startTime))} long task of ${String(Math.round(entry.duration))} ms`);
        }).observe({ type: "longtask", buffered: true });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) if (entry.duration >= 1_500) marks.push(`${String(Math.round(entry.startTime))} request of ${String(Math.round(entry.duration))} ms: ${entry.name.replace(location.origin, "").slice(0, 90)}`);
        }).observe({ type: "resource", buffered: true });
      } catch {
        marks.push("no performance observers");
      }
      // Requests still unanswered, a main thread or a frame loop that stopped, and workers as they start and first answer.
      const inFlight = new Map<number, string>();
      let asked = 0;
      const realFetch = window.fetch.bind(window);
      window.fetch = (...args: Parameters<typeof fetch>): Promise<Response> => {
        const id = (asked += 1);
        const began = performance.now();
        const input = args[0];
        const url = (typeof input === "string" ? input : input instanceof URL ? input.href : input.url).replace(location.origin, "").slice(0, 90);
        inFlight.set(id, `${url} since ${String(Math.round(began))}`);
        const done = (how: string): void => {
          inFlight.delete(id);
          const took = performance.now() - began;
          if (took >= 1_000) marks.push(`${String(at())} fetch ${how} after ${String(Math.round(took))} ms: ${url}`);
        };
        return realFetch(...args).then((response) => { done(`answered ${String(response.status)}`); return response; }, (error: unknown) => { done("failed"); throw error; });
      };
      const RealWorker = window.Worker;
      window.Worker = class extends RealWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          const began = performance.now();
          const name = String(url).replace(location.origin, "").slice(0, 70);
          marks.push(`${String(at())} worker started: ${name}`);
          this.addEventListener("message", () => { marks.push(`${String(at())} worker first answered after ${String(Math.round(performance.now() - began))} ms: ${name}`); }, { once: true });
          this.addEventListener("error", () => { marks.push(`${String(at())} worker ERROR: ${name}`); });
        }
      };
      let lastTick = performance.now();
      window.setInterval(() => {
        const now = performance.now();
        if (now - lastTick >= 1_500) marks.push(`${String(at())} the main thread was held for ${String(Math.round(now - lastTick))} ms`);
        lastTick = now;
      }, 100);
      let lastFrame = performance.now();
      const frame = (): void => {
        const now = performance.now();
        if (now - lastFrame >= 1_500) marks.push(`${String(at())} no frame for ${String(Math.round(now - lastFrame))} ms, visibility ${document.visibilityState}`);
        lastFrame = now;
        window.requestAnimationFrame(frame);
      };
      window.requestAnimationFrame(frame);
      window.setInterval(() => {
        if (performance.now() > 8_000 && window.__rmMarks !== undefined && !marks.some((mark) => mark.includes("stage: developing"))) {
          marks.push(`${String(at())} still waiting; unanswered: ${[...inFlight.values()].slice(0, 6).join(", ") || "nothing"}; requests finished: ${String(performance.getEntriesByType("resource").length)}`);
        }
      }, 3_000);
      let last = "";
      window.setInterval(() => {
        const stages = document.querySelectorAll(".cockpit-stage");
        const stage = stages[stages.length - 1];
        const text = (stage?.textContent ?? document.body.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, 100);
        const now = `${stage?.getAttribute("data-resolve-phase") ?? "no stage"} | canvases ${String(document.querySelectorAll("canvas").length)} | ${text}`;
        if (now !== last) { last = now; marks.push(`${String(at())} stage: ${now}`); }
      }, 250);
    });
    await stubPlannerBootstrap(page);

    await page.goto("/plan?capture=1&space=reception-room", { waitUntil: "commit" });
    const developing = await stageMilestone(page, "developing", 90_000, answerBy);
    const timeline = await readStageTimeline(page);
    const marks = await page.evaluate(() => window.__rmMarks ?? []).catch(() => ["the page did not answer"]);
    const slow = developing === null || developing > 9_000;
    // eslint-disable-next-line no-console -- the measurement's output
    console.log(`RMPROBE ${slow ? "SLOW" : "ok"} developing=${String(developing)} documents=${String(timeline?.documents)} firstPaint=${String(timeline?.firstPaint)}`);
    if (slow) {
      // eslint-disable-next-line no-console -- the measurement's output
      console.log(`RMPROBE-MARKS ${marks.join(" || ")}`);
      // eslint-disable-next-line no-console -- the measurement's output
      console.log(`RMPROBE-SAID ${said.slice(0, 20).join(" || ")}`);
    } else {
      // eslint-disable-next-line no-console -- the measurement's output
      console.log(`RMPROBE-CONTEXTS ${marks.filter((mark) => /getContext|LOST|long task|worker|held|no frame|fetch/u.test(mark)).join(" || ")}`);
    }
  });
});
