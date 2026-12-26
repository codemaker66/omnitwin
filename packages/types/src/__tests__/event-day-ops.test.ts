import { describe, expect, it } from "vitest";
import {
  BOARD_EVERY_ROOM,
  BOARD_ROOMS_HEADER,
  CreateEventDayIssueInputSchema,
  EventDayIssueSchema,
  EventDayOpsBoardSchema,
  EventDaySafeTextSchema,
  EventDaySupplierArrivalSchema,
  OpsStatusUpdateSchema,
  TaskCompletionEventSchema,
  UpdateEventDayIssueInputSchema,
  MAX_EARLIER_PRESS_KEYS,
  UpdateOpsTaskStatusConflictSchema,
  UpdateOpsTaskStatusInputSchema,
  eventDaySetupProgress,
  type EventDayOpsBoard,
} from "../event-day-ops.js";
import { PUBLIC_CLAIM_PHRASES, type OpsTask } from "../ops-compiler.js";

const NOW = "2026-06-12T09:00:00.000Z";
const HASH = "a".repeat(64);

function boardFixture(): EventDayOpsBoard {
  return {
    event: {
      id: "00000000-0000-4000-8000-000000001001",
      venueId: "00000000-0000-4000-8000-000000001002",
      createdBy: "00000000-0000-4000-8000-000000001003",
      name: "Wedding event day",
      eventType: "wedding",
      status: "ready_for_ops",
      startsAt: NOW,
      endsAt: null,
      guestCount: 120,
      clientName: "Morgan",
      notes: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    phases: [],
    handoffPack: null,
    assignments: [],
    issues: [{
      id: "00000000-0000-4000-8000-000000001004",
      eventId: "00000000-0000-4000-8000-000000001001",
      phaseId: null,
      opsTaskId: null,
      title: "Supplier late",
      detail: "Catering arrival is ten minutes behind the planning window.",
      status: "open",
      severity: "attention",
      source: "hallkeeper",
      reportedBy: "00000000-0000-4000-8000-000000001003",
      assignedTo: null,
      escalationNote: null,
      createdAt: NOW,
      updatedAt: NOW,
      resolvedAt: null,
    }],
    statusUpdates: [],
    setupProgress: {
      totalTasks: 0,
      doneTasks: 0,
      blockedTasks: 0,
      activeTasks: 0,
      percent: 0,
    },
    supplierArrivals: [],
    escalationNotes: [],
    changesSinceLastHandoff: {
      handoffPackId: null,
      summary: "No compiled handoff pack is linked to this event yet.",
      added: [],
      removed: [],
      changed: [],
      currentSnapshotHash: null,
      previousSnapshotHash: null,
    },
    sourceStatus: "missing_handoff",
  };
}

describe("event-day ops contracts", () => {
  it("accepts the mobile board missing-handoff safe state", () => {
    expect(EventDayOpsBoardSchema.safeParse(boardFixture()).success).toBe(true);
  });

  it("accepts task status updates with idempotency keys", () => {
    const result = UpdateOpsTaskStatusInputSchema.safeParse({
      status: "done",
      idempotencyKey: "tablet-queue-1",
      note: "Completed during setup.",
    });
    expect(result.success).toBe(true);
  });

  // #418: a status queued offline carries the status the task held when it
  // was pressed; the server refuses its replay (409, with the task as it
  // stands) once the task has moved on. A live press carries it too; only an
  // older page's live press carries none.
  it("carries, optionally, the known status a queued press was made against", () => {
    expect(UpdateOpsTaskStatusInputSchema.safeParse({
      status: "done",
      idempotencyKey: "tablet-queue-1",
      expectedStatus: "in_progress",
    }).success).toBe(true);
    expect(UpdateOpsTaskStatusInputSchema.parse({ status: "done" }).expectedStatus).toBeUndefined();
    expect(UpdateOpsTaskStatusInputSchema.safeParse({ status: "done", expectedStatus: "fire approved" }).success).toBe(false);
  });

  // #418 round four, ruling A: and the keys of the device's earlier presses
  // for the task, at most MAX_EARLIER_PRESS_KEYS, each a key as the device makes them.
  it("carries, optionally, up to twenty earlier press keys, each a key as the device makes them", () => {
    const keys = Array.from({ length: MAX_EARLIER_PRESS_KEYS }, (_, index) => `event-day:task:done:${String(index)}`);
    expect(MAX_EARLIER_PRESS_KEYS).toBe(20);
    expect(UpdateOpsTaskStatusInputSchema.safeParse({ status: "done", expectedStatus: "todo", earlierPressKeys: keys }).success).toBe(true);
    expect(UpdateOpsTaskStatusInputSchema.safeParse({ status: "done", expectedStatus: "todo", earlierPressKeys: [] }).success).toBe(true);
    expect(UpdateOpsTaskStatusInputSchema.safeParse({ status: "done", earlierPressKeys: [...keys, "one-more"] }).success).toBe(false);
    expect(UpdateOpsTaskStatusInputSchema.safeParse({ status: "done", earlierPressKeys: ["k".repeat(161)] }).success).toBe(false);
    expect(UpdateOpsTaskStatusInputSchema.safeParse({ status: "done", earlierPressKeys: [" "] }).success).toBe(false);
  });

  it("answers a refused replay with the task as it stands, and nothing else", () => {
    const task = {
      id: "00000000-0000-4000-8000-000000001010",
      handoffPackId: "00000000-0000-4000-8000-000000001011",
      taskGroupId: null,
      phaseId: null,
      kind: "setup",
      title: "Set 12 x Round Table",
      detail: "Place in Centre during Furniture.",
      status: "done",
      sortOrder: 0,
      dueLabel: null,
      sourceRef: null,
      createdAt: NOW,
      updatedAt: NOW,
    };
    expect(UpdateOpsTaskStatusConflictSchema.parse({ task })).toEqual({ task });
    expect(UpdateOpsTaskStatusConflictSchema.safeParse({}).success).toBe(false);
    expect(UpdateOpsTaskStatusConflictSchema.safeParse({ task, extra: true }).success).toBe(false);
  });

  it("accepts issue creation and rejects empty issue updates", () => {
    expect(CreateEventDayIssueInputSchema.safeParse({
      title: "Late supplier",
      detail: "Supplier has not arrived inside the planning window.",
      severity: "urgent",
    }).success).toBe(true);

    expect(UpdateEventDayIssueInputSchema.safeParse({}).success).toBe(false);
  });

  it("blocks unsafe event-day language", () => {
    const unsafe = EventDaySafeTextSchema.safeParse("This layout is certified safe.");
    expect(unsafe.success).toBe(false);
  });

  // Staff's own words to each other are not held to the rule that stops the
  // venue making claims in public (the owner's decision of 5 December 2026).
  // In two steps: the first READS them (an issue's detail, a completion note,
  // the board's escalation notes) as plain text, trimmed, 1 to 4,000
  // characters; this second one lets the inputs take them too. The rule stays
  // on the rest.
  describe("staff's own words", () => {
    const words = "Supplier says the drapes are fire approved but has no certificate on site.";
    const issue = boardFixture().issues[0];
    const completion = {
      id: "00000000-0000-4000-8000-000000001020",
      opsTaskId: "00000000-0000-4000-8000-000000001010",
      eventId: "00000000-0000-4000-8000-000000001001",
      actorUserId: null,
      fromStatus: "in_progress",
      toStatus: "blocked",
      idempotencyKey: "tablet-queue-2",
      note: words,
      createdAt: NOW,
    };

    it("are read in an issue, on the board, in its escalation notes and in a completion note", () => {
      expect(EventDayIssueSchema.safeParse({ ...issue, detail: words }).success).toBe(true);
      expect(EventDayOpsBoardSchema.safeParse({ ...boardFixture(), issues: [{ ...issue, detail: words }] }).success).toBe(true);
      expect(EventDayOpsBoardSchema.safeParse({ ...boardFixture(), escalationNotes: [`Stage drapes: ${words}`] }).success).toBe(true);
      expect(TaskCompletionEventSchema.safeParse(completion).success).toBe(true);
      expect(TaskCompletionEventSchema.safeParse({ ...completion, note: null }).success).toBe(true);
    });

    it("are taken on the way in: a new issue, a changed issue and a task's note, trimmed, 1 to 4,000 characters", () => {
      expect(CreateEventDayIssueInputSchema.safeParse({ title: "Stage drapes", detail: words, severity: "attention" }).success).toBe(true);
      expect(UpdateEventDayIssueInputSchema.safeParse({ detail: words }).success).toBe(true);
      expect(UpdateOpsTaskStatusInputSchema.safeParse({ status: "blocked", note: words }).success).toBe(true);
      expect(CreateEventDayIssueInputSchema.parse({ title: "Stage drapes", detail: `  ${words}  ` }).detail).toBe(words);
      expect(CreateEventDayIssueInputSchema.safeParse({ title: "Long", detail: "x".repeat(4000) }).success).toBe(true);
      expect(CreateEventDayIssueInputSchema.safeParse({ title: "Long", detail: "x".repeat(4001) }).success).toBe(false);
      expect(UpdateOpsTaskStatusInputSchema.safeParse({ status: "blocked", note: " " }).success).toBe(false);
    });

    it("are read as trimmed text of 1 to 4,000 characters", () => {
      expect(EventDayIssueSchema.parse({ ...issue, detail: `  ${words}  ` }).detail).toBe(words);
      expect(EventDayIssueSchema.safeParse({ ...issue, detail: "  " }).success).toBe(false);
      expect(EventDayIssueSchema.safeParse({ ...issue, detail: "x".repeat(4001) }).success).toBe(false);
      expect(TaskCompletionEventSchema.safeParse({ ...completion, note: "x".repeat(4001) }).success).toBe(false);
      expect(EventDayOpsBoardSchema.safeParse({ ...boardFixture(), escalationNotes: [" "] }).success).toBe(false);
    });

    it("leave the rule on everything else the board carries, an issue's escalation note included", () => {
      expect(CreateEventDayIssueInputSchema.safeParse({ title: "Stage drapes", detail: "Drapes.", escalationNote: words }).success).toBe(false);
      expect(UpdateEventDayIssueInputSchema.safeParse({ escalationNote: words }).success).toBe(false);
      expect(EventDayIssueSchema.safeParse({ ...issue, escalationNote: words }).success).toBe(false);
      expect(OpsStatusUpdateSchema.safeParse({
        id: "00000000-0000-4000-8000-000000001030", eventId: "00000000-0000-4000-8000-000000001001", phaseId: null, kind: "general",
        message: words, createdBy: null, createdAt: NOW,
      }).success).toBe(false);
      expect(EventDaySupplierArrivalSchema.safeParse({
        instructionId: "00000000-0000-4000-8000-000000001040", title: "Drapes", category: "Decor",
        arrivalWindow: null, detail: words, statusLabel: "Expected 14:00",
      }).success).toBe(false);
    });
  });

  // The phrases are exported so that exempt staff text can be served to a
  // reader carrying the rule with each phrase held together; the rule reads
  // the same list, and joining relies on every phrase having a space or a
  // hyphen to hold.
  it("reads exactly its exported phrases, each with a space or a hyphen to hold together", () => {
    for (const phrase of PUBLIC_CLAIM_PHRASES) {
      expect(EventDaySafeTextSchema.safeParse(`Note: ${phrase}.`).success).toBe(false);
      expect(EventDaySafeTextSchema.safeParse(`Note: ${phrase.toUpperCase()}.`).success).toBe(false);
      expect(/[ -]/u.test(phrase)).toBe(true);
      expect(EventDaySafeTextSchema.safeParse(`Note: ${phrase.replace(/ /gu, "\u00a0").replace(/-/gu, "\u2011")}.`).success).toBe(true);
    }
  });

  // A report sent again because its answer never came is the same report:
  // the device makes the issue's id when it is logged, and sends it each time.
  it("carries, optionally, the issue's own id, made on the device", () => {
    const report = { title: "Lift", detail: "Use the north stair.", severity: "urgent" as const };
    expect(CreateEventDayIssueInputSchema.parse({ ...report, id: "00000000-0000-4000-8000-000000001050" }).id)
      .toBe("00000000-0000-4000-8000-000000001050");
    expect(CreateEventDayIssueInputSchema.parse(report).id).toBeUndefined();
    expect(CreateEventDayIssueInputSchema.safeParse({ ...report, id: "issue-made-on-the-device" }).success).toBe(false);
  });

  // Sent only to a page that asked for every room (BOARD_ROOMS_HEADER): a page
  // from before the key refuses a board that has it, so no other page gets it.
  it("reads a board with its rooms, and one without", () => {
    const rooms = [
      { handoffPackId: "00000000-0000-4000-8000-000000001060", configId: "00000000-0000-4000-8000-000000001061",
        roomName: "Grand Hall", version: 3, sourceLabel: "Approved configuration snapshot v2" },
      { handoffPackId: "00000000-0000-4000-8000-000000001062", configId: "00000000-0000-4000-8000-000000001063",
        roomName: "S".repeat(200), version: 1, sourceLabel: "Approved configuration snapshot v1" },
    ];
    expect(EventDayOpsBoardSchema.parse({ ...boardFixture(), roomPacks: rooms }).roomPacks).toEqual(rooms);
    expect(EventDayOpsBoardSchema.parse({ ...boardFixture(), roomPacks: [] }).roomPacks).toEqual([]);
    expect("roomPacks" in EventDayOpsBoardSchema.parse(boardFixture())).toBe(false);
    for (const wrong of [{ ...rooms[0], guests: 120 }, { ...rooms[0], roomName: " " }, { ...rooms[0], roomName: "S".repeat(201) }, { ...rooms[0], version: 0 }]) {
      expect(EventDayOpsBoardSchema.safeParse({ ...boardFixture(), roomPacks: [wrong] }).success).toBe(false);
    }
    // The question's own words: a released page sends them, so they never change.
    expect([BOARD_ROOMS_HEADER, BOARD_EVERY_ROOM]).toEqual(["x-board-rooms", "every-room"]);
  });

  it("requires valid snapshot hashes in changes since handoff", () => {
    const board = boardFixture();
    const result = EventDayOpsBoardSchema.safeParse({
      ...board,
      changesSinceLastHandoff: {
        ...board.changesSinceLastHandoff,
        currentSnapshotHash: HASH,
      },
    });
    expect(result.success).toBe(true);
  });
});

// The board lists set-up and room-flip lines with a button to tick. It counted
// every line of the pack, so a finished room read "8 of 12 tasks done, 67%"
// for ever: nobody could tick the other four.
describe("eventDaySetupProgress", () => {
  function line(kind: OpsTask["kind"], status: OpsTask["status"]): Pick<OpsTask, "kind" | "status"> {
    return { kind, status };
  }

  it("counts only the lines a hallkeeper can tick", () => {
    expect(eventDaySetupProgress([
      line("setup", "done"),
      line("setup", "done"),
      line("room_flip", "done"),
      line("supplier", "todo"),
      line("breakdown", "blocked"),
      line("setup", "waived"),
    ])).toEqual({ totalTasks: 3, doneTasks: 3, blockedTasks: 0, activeTasks: 0, percent: 100 });
  });

  it("counts what is under way and what is stuck among them", () => {
    expect(eventDaySetupProgress([
      line("setup", "done"),
      line("setup", "todo"),
      line("room_flip", "in_progress"),
      line("room_flip", "blocked"),
    ])).toEqual({ totalTasks: 4, doneTasks: 1, blockedTasks: 1, activeTasks: 2, percent: 25 });
  });

  it("is never 100% while one line is open", () => {
    const allButOne = [...Array.from({ length: 199 }, () => line("setup", "done")), line("setup", "todo")];
    expect(eventDaySetupProgress(allButOne)).toEqual({ totalTasks: 200, doneTasks: 199, blockedTasks: 0, activeTasks: 1, percent: 99 });
  });

  it("counts nothing as nothing", () => {
    const nothing = { totalTasks: 0, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 };
    expect(eventDaySetupProgress([])).toEqual(nothing);
    expect(eventDaySetupProgress([line("setup", "waived"), line("room_flip", "waived")])).toEqual(nothing);
  });
});
