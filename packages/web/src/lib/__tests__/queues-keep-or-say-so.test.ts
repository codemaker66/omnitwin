import { describe, expect, it } from "vitest";
import { memoryBackend, withBackend } from "../idb-cache.js";
import { createEventDayQueue, type QueuedEventDayOp, type RequestStepInput } from "../event-day-offline-queue.js";
import { enqueueProgress, listPendingProgress } from "../progress-sync-queue.js";

// ---------------------------------------------------------------------------
// A queue on a device that cannot keep work says so.
//
// happy-dom has no IndexedDB, so the tick queue below is opened exactly as a
// browser without it opens one: over a store in the page's memory. Work
// accepted there would be called saved on the device and be gone at the next
// reload, so the queues refuse it, and the pages say it could not be saved.
// ---------------------------------------------------------------------------

const TASK_ID = "00000000-0000-4000-8000-000000003002";
const EVENT_ID = "00000000-0000-4000-8000-000000003001";
const ISSUE = { title: "Lift unavailable", detail: "Use the north stair.", severity: "urgent" as const };
const ANSWER: RequestStepInput = {
  venueId: "00000000-0000-4000-8000-000000003003", requestId: "00000000-0000-4000-8000-000000003004", bookingId: null, summary: "Chairs × 10",
  transition: { to: "resolved", outcome: "not_possible", note: "We have none left." }, expectedState: "sent", expectedOwnerUserId: null,
  commandId: "00000000-0000-4000-8000-000000003005", authorUserId: "00000000-0000-4000-8000-000000003006", authorName: "Elaine",
};

describe("a queue on a device with no storage that outlasts the page", () => {
  it("refuses a hallkeeper's tick, and holds nothing", async () => {
    expect(typeof indexedDB).toBe("undefined");
    await expect(enqueueProgress("cfg-no-storage", "furniture|Centre|Round table|0", true)).rejects.toThrow(/no storage that outlasts the page/u);
    expect(await listPendingProgress()).toEqual([]);
  });

  it("refuses a task status and an issue, and holds nothing", async () => {
    const queue = createEventDayQueue(withBackend<QueuedEventDayOp>(memoryBackend(), false));
    await expect(queue.enqueueTaskStatus(TASK_ID, { status: "done" })).rejects.toThrow(/no storage that outlasts the page/u);
    await expect(queue.enqueueIssueCreate(EVENT_ID, ISSUE)).rejects.toThrow(/no storage that outlasts the page/u);
    expect(await queue.list()).toEqual([]);
  });

  it("refuses a step on a request, and the words that go with it, and holds nothing", async () => {
    const queue = createEventDayQueue(withBackend<QueuedEventDayOp>(memoryBackend(), false));
    await expect(queue.enqueueRequestStep(ANSWER)).rejects.toThrow(/no storage that outlasts the page/u);
    expect(await queue.list()).toEqual([]);
  });

  it("takes all three where the device keeps them", async () => {
    const queue = createEventDayQueue(withBackend<QueuedEventDayOp>(memoryBackend()));
    await queue.enqueueTaskStatus(TASK_ID, { status: "done" });
    await queue.enqueueIssueCreate(EVENT_ID, ISSUE);
    await queue.enqueueRequestStep(ANSWER);
    expect((await queue.list()).map((op) => op.kind).sort()).toEqual(["issue_create", "request_step", "task_status"]);
  });
});
