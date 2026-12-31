import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import type { UploadObjectStore } from "../services/cleanup.js";

// The daily scheduled cleanup (.github/workflows/cleanup.yml runs
// `pnpm --filter @omnitwin/api cleanup`). The privacy policy and the planner
// promise that a guest's allergy note leaves a layout and its event sheets 30
// days after the event, and the words beside the "remember" box promise that
// a remembered note unused for the agreed period is removed. Both passes must
// run on the schedule, report counts only, and fail the job (rather than pass
// silently) when they cannot run. The job's log is public with the repository.
// The enquiry funnel's engagement events (migration 0100) are kept no longer
// than the privacy page keeps an enquiry, so their retention pass runs here too,
// and so does the field web vitals' (goal 07). So does the pass that clears a
// supplier's contact and note a year after their booking ends, as the privacy
// page says (Blake, 12 November 2026).

const { previewMock, orphanMock, lapsedMock, rememberedMock, peopleMock, engagementMock, vitalsMock, supplierMock } = vi.hoisted(() => ({
  peopleMock: vi.fn(),
  previewMock: vi.fn(),
  orphanMock: vi.fn(),
  lapsedMock: vi.fn(),
  rememberedMock: vi.fn(),
  engagementMock: vi.fn(),
  vitalsMock: vi.fn(),
  supplierMock: vi.fn(),
}));

vi.mock("../services/cleanup.js", () => ({
  cleanupPreviewConfigurations: previewMock,
  cleanupOrphanedFiles: orphanMock,
}));
vi.mock("../services/dietary-memory.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/dietary-memory.js")>(),
  removeUnusedRememberedNotes: rememberedMock,
}));
vi.mock("../services/dietary-retention.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/dietary-retention.js")>(),
  removeLapsedDietaryNotes: lapsedMock,
}));
vi.mock("../services/people-retention.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/people-retention.js")>(),
  eraseLapsedPeople: peopleMock,
}));
vi.mock("../services/enquiry-funnel.js", () => ({
  removeExpiredEngagementEvents: engagementMock,
}));
vi.mock("../services/web-vitals.js", () => ({
  removeExpiredWebVitalSamples: vitalsMock,
}));
vi.mock("../services/supplier-arrival-retention.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/supplier-arrival-retention.js")>(),
  clearLapsedSupplierContacts: supplierMock,
}));

const { runScheduledCleanup, storageEnvFrom } = await import("../scripts/run-cleanup.js");
const { describeFailure } = await import("../observability/failure-name.js");
const { DietaryMemoryWriteError } = await import("../services/dietary-memory.js");
const { DietaryRetentionError } = await import("../services/dietary-retention.js");
const { SupplierContactRetentionError } = await import("../services/supplier-arrival-retention.js");
const { PeopleRetentionError, peopleRetentionStartsOn } = await import("../services/people-retention.js");

/** The people pass's result, as eraseLapsedPeople returns it. */
function peopleResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    dryRun: false, off: false, people: 1, keptForBooking: 2, inTouch: 0, enquiries: 3, eventPages: 8, billTo: 9, billToWithPeople: 2, billToLeft: 1, failed: 0, failedStates: [],
    looked: 6, deferred: { people: 0, enquiries: 0, eventPages: 0, billTo: 0 }, outOfTime: false, kept: [], ...overrides,
  };
}

const db = {} as Database;
// The buckets, as the job reaches them; the orphan pass itself is mocked here
// (cleanup-orphaned-files-postgres.test.ts runs it on PostgreSQL).
const objects: UploadObjectStore = { remove: () => Promise.resolve(true) };

// The 24-month switch unset here, whatever the developer's own environment says.
afterEach(() => { vi.unstubAllEnvs(); });
beforeEach(() => {
  vi.stubEnv("PEOPLE_RETENTION_STARTS_ON", "");
  vi.clearAllMocks();
  previewMock.mockResolvedValue(2);
  orphanMock.mockResolvedValue({ deleted: 5, ofEnquiries: 3, enquiryFilesWaiting: 37, kept: 2 });
  lapsedMock.mockResolvedValue({ dryRun: false, layouts: 4, sheets: 5, actionLog: 6, allergyFailures: [],
    pieceNotes: { layouts: 2, pieces: 7, revisions: 3, sheets: 1, actionLog: 4, opsTasks: 2, changedLines: 0, gangways: 0, failed: 0, failedStates: [] } });
  rememberedMock.mockResolvedValue({ dryRun: false, removed: 3 });
  peopleMock.mockResolvedValue(peopleResult());
  engagementMock.mockResolvedValue(4);
  vitalsMock.mockResolvedValue(6);
  supplierMock.mockResolvedValue({ dryRun: false, arrivals: 7 });
});

describe("runScheduledCleanup", () => {
  it("does not run on import: only the script's own entry calls main", () => {
    expect(previewMock).not.toHaveBeenCalled();
    expect(lapsedMock).not.toHaveBeenCalled();
    expect(rememberedMock).not.toHaveBeenCalled();
  });

  it("runs both allergy-note passes for real, after the existing passes, and logs counts only", async () => {
    const lines: string[] = [];
    const result = await runScheduledCleanup(db, objects, (line) => { lines.push(line); });

    expect(result).toEqual({
      deletedConfigs: 2,
      deletedFiles: 5,
      deletedEnquiryFiles: 3,
      waitingEnquiryFiles: 37,
      keptOrphanedFiles: 2,
      lapsedNoteLayouts: 4,
      lapsedNoteSheets: 5,
      loggedNotesRemoved: 6,
      lapsedPieceNoteLayouts: 2,
      rememberedNotesRemoved: 3,
      peopleErased: 1,
      peopleKeptForBooking: 2,
      enquiriesErased: 3,
      eventPagesRemoved: 8,
      billToRemoved: 9,
      billToRemovedWithPeople: 2,
      billToLeft: 1,
      peopleDeferred: 0,
      peopleStepsFailed: 0,
      supplierContactsCleared: 7,
      engagementEventsRemoved: 4,
      webVitalSamplesRemoved: 6,
    });
    // The orphan pass gets the buckets, so objects go with their rows.
    expect(orphanMock).toHaveBeenCalledWith(db, objects);
    // Called with the database alone: no dry run, so the notes really go.
    expect(lapsedMock).toHaveBeenCalledTimes(1);
    expect(lapsedMock).toHaveBeenCalledWith(db);
    expect(rememberedMock).toHaveBeenCalledTimes(1);
    expect(rememberedMock).toHaveBeenCalledWith(db);
    const order = (mock: typeof previewMock): number => mock.mock.invocationCallOrder[0] ?? 0;
    expect(order(orphanMock)).toBeLessThan(order(lapsedMock));
    expect(order(lapsedMock)).toBeLessThan(order(rememberedMock));
    // The 24-month pass runs for real too, before the engagement pass.
    expect(peopleMock).toHaveBeenCalledWith(db);
    expect(order(rememberedMock)).toBeLessThan(order(peopleMock));
    expect(order(peopleMock)).toBeLessThan(order(engagementMock));
    expect(lines).toEqual([
      "[cleanup] Deleted 2 stale preview configuration(s)",
      "[cleanup] Deleted 5 orphaned file(s) and their stored objects, 3 of them sent for an enquiry that is gone (37 more of those wait for the next runs); kept 2 whose object could not be deleted",
      "[cleanup] Removed the allergy note from 4 layout(s) and 5 event sheet(s) past their retention, and from 6 logged change(s)",
      "[cleanup] Removed the notes on single pieces from 2 layout(s) past their retention",
      "[cleanup] Removed 3 remembered allergy note(s) unused for the agreed period",
      "[cleanup] Erased 1 person(s) and 3 enquiry(ies) 24 months after the last contact; kept 2 person(s) for a booking; deleted 8 invitation(s) to an event's page 24 months after the event and 9 name(s) for invoices on proposals of nobody's, 24 months after their last change, with 2 more that went with those person(s) and enquiry(ies) and 1 left where another client's proposal names one of them; left 0 for the next night",
      "[cleanup] Cleared the contact and note from 7 supplier arrival(s) past their retention",
      "[cleanup] Removed 4 engagement event(s) past their retention period",
      "[cleanup] Removed 6 web vital sample(s) past their retention period",
    ]);
  });

  it("clears suppliers' contacts for real, after the note passes, and fails the job with nothing from a contact in the error", async () => {
    await runScheduledCleanup(db, objects, () => undefined);
    // Called with the database alone: no dry run, so the contacts really go.
    expect(supplierMock).toHaveBeenCalledTimes(1);
    expect(supplierMock).toHaveBeenCalledWith(db);
    expect(rememberedMock.mock.invocationCallOrder[0]).toBeLessThan(supplierMock.mock.invocationCallOrder[0] ?? 0);

    const failure = new SupplierContactRetentionError(
      Object.assign(new Error("Failing row contains (Morven 07700 900123)"), { code: "23514" }),
    );
    supplierMock.mockRejectedValue(failure);
    const lines: string[] = [];
    await expect(runScheduledCleanup(db, objects, (line) => { lines.push(line); })).rejects.toBe(failure);
    expect(failure.message).toBe("Supplier contact retention pass failed (SQLSTATE 23514)");
    expect(lines.join("\n")).not.toContain("07700");
  });

  it("runs the engagement retention pass once, after the notes, and fails the job when it cannot run", async () => {
    await runScheduledCleanup(db, objects, () => undefined);
    expect(engagementMock).toHaveBeenCalledTimes(1);
    expect(engagementMock).toHaveBeenCalledWith(db);
    expect(rememberedMock.mock.invocationCallOrder[0]).toBeLessThan(engagementMock.mock.invocationCallOrder[0] ?? 0);

    const failure = new Error("connection terminated");
    engagementMock.mockRejectedValue(failure);
    await expect(runScheduledCleanup(db, objects, () => undefined)).rejects.toBe(failure);
  });

  it("runs the web vitals retention pass once, last, and fails the job when it cannot run", async () => {
    await runScheduledCleanup(db, objects, () => undefined);
    expect(vitalsMock).toHaveBeenCalledTimes(1);
    expect(vitalsMock).toHaveBeenCalledWith(db);
    expect(engagementMock.mock.invocationCallOrder[0]).toBeLessThan(vitalsMock.mock.invocationCallOrder[0] ?? 0);

    const failure = new Error("connection terminated");
    vitalsMock.mockRejectedValue(failure);
    await expect(runScheduledCleanup(db, objects, () => undefined)).rejects.toBe(failure);
  });

  it("fails the job when the retention pass fails, with nothing from the note in the error", async () => {
    const failure = new DietaryRetentionError(
      Object.assign(new Error("Failing row contains (Two guests: sesame)"), { code: "23514" }),
    );
    lapsedMock.mockRejectedValue(failure);
    const lines: string[] = [];

    await expect(runScheduledCleanup(db, objects, (line) => { lines.push(line); })).rejects.toBe(failure);
    expect(failure.message).toBe("Allergy note retention pass failed (SQLSTATE 23514)");
    expect(lines.join("\n")).not.toContain("sesame");
  });

  it("runs every later pass when one fails, then fails the job", async () => {
    const failure = new DietaryRetentionError(Object.assign(new Error("Failing row contains (sesame)"), { code: "57014" }));
    lapsedMock.mockRejectedValue(failure);
    const lines: string[] = [];

    await expect(runScheduledCleanup(db, objects, (line) => { lines.push(line); })).rejects.toBe(failure);
    expect(rememberedMock).toHaveBeenCalledTimes(1);
    expect(peopleMock).toHaveBeenCalledTimes(1);
    expect(engagementMock).toHaveBeenCalledTimes(1);
    expect(lines).toContain("[cleanup] The allergy note retention pass failed; the passes after it still run");
  });

  it("keeps the people being erased out of the public log when the people pass fails", async () => {
    // Drizzle's own message quotes the query and its parameters: the very
    // addresses the pass was erasing.
    const driver = Object.assign(
      new Error("Failed query: delete from \"guest_leads\" where lower(\"email\") in ($1)\nparams: jane.smith@example.test"),
      { code: "40P01" },
    );
    const failure = new PeopleRetentionError(driver);
    peopleMock.mockRejectedValue(failure);
    const lines: string[] = [];

    await expect(runScheduledCleanup(db, objects, (line) => { lines.push(line); })).rejects.toBe(failure);
    expect(failure.message).toBe("The 24-month people pass failed (SQLSTATE 40P01)");
    expect(lines.join("\n")).not.toContain("jane");
    expect(engagementMock).toHaveBeenCalledTimes(1);
    // What the script's last line prints: names and SQLSTATEs, never a message.
    expect(describeFailure(failure)).toBe("PeopleRetentionError (SQLSTATE 40P01)");
    expect(describeFailure(driver)).toBe("Error (SQLSTATE 40P01)");
    expect(describeFailure(new AggregateError([failure, new Error("params: jane.smith@example.test")])))
      .toBe("PeopleRetentionError (SQLSTATE 40P01); Error");
  });

  it("fails the job, after every pass, when people steps failed, logging counts and SQLSTATEs only", async () => {
    peopleMock.mockResolvedValue(peopleResult({ failed: 2, failedStates: ["40P01", "40P01"], deferred: { people: 3, enquiries: 1, eventPages: 2, billTo: 4 } }));
    const lines: string[] = [];

    await expect(runScheduledCleanup(db, objects, (line) => { lines.push(line); })).rejects.toThrow("2 people step(s) failed");
    expect(engagementMock).toHaveBeenCalledTimes(1);
    expect(lines).toContain(
      "[cleanup] Erased 1 person(s) and 3 enquiry(ies) 24 months after the last contact; kept 2 person(s) for a booking; deleted 8 invitation(s) to an event's page 24 months after the event and 9 name(s) for invoices on proposals of nobody's, 24 months after their last change, with 2 more that went with those person(s) and enquiry(ies) and 1 left where another client's proposal names one of them; left 10 for the next night",
    );
    expect(lines).toContain("[cleanup] 2 person, enquiry, event page or invoice name step(s) failed (SQLSTATE 40P01); the next night tries them again");
  });

  it("fails the job, after every pass, when the 24-month pass ran out of time before its first step", async () => {
    peopleMock.mockResolvedValue(peopleResult({ people: 0, keptForBooking: 0, enquiries: 0, looked: 0, outOfTime: true, deferred: { people: 3, enquiries: 1, eventPages: 2, billTo: 4 } }));
    const lines: string[] = [];

    await expect(runScheduledCleanup(db, objects, (line) => { lines.push(line); })).rejects.toThrow("The 24-month people pass ran out of time before its first step");
    for (const later of [supplierMock, engagementMock, vitalsMock]) expect(later).toHaveBeenCalledTimes(1);
    expect(lines).toContain("[cleanup] The 24-month people pass ran out of time before its first step: 10 due, and none looked at");
  });

  it("ends well when the 24-month pass did part of its work in its time, and says what it left", async () => {
    // One look is work done, whether or not it removed anybody: the next night goes on from there.
    peopleMock.mockResolvedValue(peopleResult({ people: 0, keptForBooking: 0, enquiries: 0, eventPages: 0, billTo: 0, billToWithPeople: 0, billToLeft: 0, inTouch: 1, looked: 1, outOfTime: true, deferred: { people: 3, enquiries: 1, eventPages: 2, billTo: 4 } }));
    const lines: string[] = [];

    await expect(runScheduledCleanup(db, objects, (line) => { lines.push(line); })).resolves.toMatchObject({ peopleErased: 0, peopleDeferred: 10 });
    expect(lines).toContain(
      "[cleanup] Erased 0 person(s) and 0 enquiry(ies) 24 months after the last contact; kept 0 person(s) for a booking; deleted 0 invitation(s) to an event's page 24 months after the event and 0 name(s) for invoices on proposals of nobody's, 24 months after their last change, with 0 more that went with those person(s) and enquiry(ies) and 0 left where another client's proposal names one of them; left 10 for the next night (its time ran out)",
    );
    expect(lines.join("\n")).not.toContain("before its first step");
  });

  it("fails the job, after every pass, when a layout's piece notes could not be removed, logging counts and SQLSTATEs only", async () => {
    lapsedMock.mockResolvedValue({ dryRun: false, layouts: 4, sheets: 5, actionLog: 6, allergyFailures: [],
      pieceNotes: { layouts: 2, pieces: 7, revisions: 3, sheets: 1, actionLog: 4, opsTasks: 2, changedLines: 0, gangways: 0, failed: 3, failedStates: ["57014", "40P01", "57014"] } });
    const lines: string[] = [];

    await expect(runScheduledCleanup(db, objects, (line) => { lines.push(line); })).rejects.toThrow("3 piece-note layout(s) failed");
    for (const later of [rememberedMock, peopleMock, supplierMock, engagementMock, vitalsMock]) expect(later).toHaveBeenCalledTimes(1);
    expect(lines).toContain("[cleanup] Removed the allergy note from 4 layout(s) and 5 event sheet(s) past their retention, and from 6 logged change(s)");
    expect(lines).toContain("[cleanup] 3 layout(s) failed their piece-note removal (SQLSTATE 57014, 40P01); the next night tries them again");
  });

  it("fails the job, after every pass, when an allergy copy kept its note, logging its kind, counts and SQLSTATEs only", async () => {
    lapsedMock.mockResolvedValue({ dryRun: false, layouts: 4, sheets: 5, actionLog: 0,
      allergyFailures: [
        { copy: "layouts", layouts: 1, failedStates: ["55P03"] },
        { copy: "sheets", layouts: 2, failedStates: ["55P03", "40P01"] },
        { copy: "actionLog", layouts: null, failedStates: ["57014"] },
      ],
      pieceNotes: { layouts: 2, pieces: 7, revisions: 3, sheets: 1, actionLog: 4, opsTasks: 2, changedLines: 0, gangways: 0, failed: 0, failedStates: [] } });
    const lines: string[] = [];

    await expect(runScheduledCleanup(db, objects, (line) => { lines.push(line); })).rejects.toThrow("3 allergy note cop(ies) kept their note");
    for (const later of [rememberedMock, peopleMock, supplierMock, engagementMock, vitalsMock]) expect(later).toHaveBeenCalledTimes(1);
    // The usual count lines, then one sentence for each kind of copy.
    expect(lines.slice(2, 7)).toEqual([
      "[cleanup] Removed the allergy note from 4 layout(s) and 5 event sheet(s) past their retention, and from 0 logged change(s)",
      "[cleanup] Removed the notes on single pieces from 2 layout(s) past their retention",
      "[cleanup] 1 layout(s) kept their allergy note (SQLSTATE 55P03); the next night tries them again",
      "[cleanup] 2 layout(s) kept the allergy note on their event sheets (SQLSTATE 55P03, 40P01); the next night tries them again",
      "[cleanup] The logged changes kept their allergy notes (SQLSTATE 57014); the next night tries them again",
    ]);
  });

  it("fails the job when the remembered-note pass fails, with nothing from the note in the error", async () => {
    const failure = new DietaryMemoryWriteError(
      Object.assign(new Error("Failing row contains (Two guests: sesame)"), { code: "23514" }),
    );
    rememberedMock.mockRejectedValue(failure);
    const lines: string[] = [];

    await expect(runScheduledCleanup(db, objects, (line) => { lines.push(line); })).rejects.toBe(failure);
    expect(failure.message).toBe("Remembered dietary note write failed (SQLSTATE 23514)");
    expect(lines.join("\n")).not.toContain("sesame");
  });

  it("runs every later pass when one fails, then fails the job with that failure", async () => {
    const failure = new DietaryRetentionError(
      Object.assign(new Error("Failing row contains (Two guests: sesame)"), { code: "23514" }),
    );
    lapsedMock.mockRejectedValue(failure);
    const lines: string[] = [];

    await expect(runScheduledCleanup(db, objects, (line) => { lines.push(line); })).rejects.toBe(failure);
    // One broken pass holds back no other's retention promise: the 90-day
    // web vitals deletion, and every pass between, still ran.
    for (const later of [rememberedMock, engagementMock, vitalsMock]) expect(later).toHaveBeenCalledTimes(1);
    expect(lines).toContain("[cleanup] The allergy note retention pass failed; the passes after it still run");
    expect(lines).toContain("[cleanup] Removed 6 web vital sample(s) past their retention period");
    expect(lines.join("\n")).not.toContain("sesame");
  });

  it("names every failure when more than one pass fails", async () => {
    const first = new Error("connection terminated");
    const second = new Error("canceling statement due to statement timeout");
    previewMock.mockRejectedValue(first);
    engagementMock.mockRejectedValue(second);

    const outcome = await runScheduledCleanup(db, objects, () => undefined).then(() => undefined, (error: unknown) => error);
    expect(outcome).toBeInstanceOf(AggregateError);
    expect((outcome as AggregateError).errors).toEqual([first, second]);
    expect(vitalsMock).toHaveBeenCalledTimes(1);
  });

  // The release lead's M2 (13 November 2026), as #247 prints it: the job's
  // last line is in a public log, and a database error's message quotes the
  // query's parameters.
  it("prints a failed job's errors by name and SQLSTATE only, never their messages", () => {
    const driver = Object.assign(
      new Error("Failed query: update \"configurations\" set \"dietary_note\" = null\nparams: Severe walnut allergy"),
      { code: "57014" },
    );
    const failure = new DietaryRetentionError(driver);
    expect(describeFailure(failure)).toBe("DietaryRetentionError (SQLSTATE 57014)");
    expect(describeFailure(driver)).toBe("Error (SQLSTATE 57014)");
    expect(describeFailure(new AggregateError([failure, new Error("params: jane.smith@example.test")])))
      .toBe("DietaryRetentionError (SQLSTATE 57014); Error");
    expect(describeFailure("a string")).toBe("string");
  });
});

describe("the 24-month pass's switch (Blake, 18 Nov 2026: off until a first day is named)", () => {
  it("reads a first day only as a real YYYY-MM-DD date; anything else keeps the pass off", () => {
    expect(peopleRetentionStartsOn(undefined)).toBeNull();
    expect(peopleRetentionStartsOn("")).toBeNull();
    expect(peopleRetentionStartsOn("soon")).toBeNull();
    expect(peopleRetentionStartsOn("2027-1-5")).toBeNull();
    expect(peopleRetentionStartsOn("2027-02-30")).toBeNull();
    expect(peopleRetentionStartsOn("2027-13-01")).toBeNull();
    expect(peopleRetentionStartsOn(" 2027-01-05 ")?.toISOString()).toBe("2027-01-05T00:00:00.000Z");
  });

  it("says the pass is off and counts nothing as erased or failed while it is", async () => {
    peopleMock.mockResolvedValue(peopleResult({ off: true, people: 0, keptForBooking: 0, enquiries: 0, eventPages: 0, billTo: 0, billToWithPeople: 0, billToLeft: 0 }));
    const lines: string[] = [];
    const result = await runScheduledCleanup(db, objects, (line) => { lines.push(line); });
    expect(lines).toContain(
      "[cleanup] The 24-month people pass is off (PEOPLE_RETENTION_STARTS_ON is unset); nothing was looked at or erased");
    expect(lines.some((line) => line.includes("24 months after the last contact"))).toBe(false);
    expect(result).toMatchObject({ peopleErased: 0, peopleKeptForBooking: 0, enquiriesErased: 0, eventPagesRemoved: 0, billToRemoved: 0, billToRemovedWithPeople: 0, billToLeft: 0, peopleDeferred: 0, peopleStepsFailed: 0 });
  });
});

describe("the job's bucket settings", () => {
  it("reads the private uploads bucket from the environment, and treats a blank value as unset", () => {
    const env = storageEnvFrom({
      PRIVATE_UPLOADS_R2_ACCOUNT_ID: " account ",
      PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: "key",
      PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY: "secret",
      PRIVATE_UPLOADS_R2_BUCKET: "omnitwin-private-uploads",
      R2_BUCKET_NAME: "",
    });
    expect(env).toMatchObject({
      PRIVATE_UPLOADS_R2_ACCOUNT_ID: "account",
      PRIVATE_UPLOADS_R2_BUCKET: "omnitwin-private-uploads",
      R2_BUCKET_NAME: undefined,
      R2_ACCOUNT_ID: undefined,
    });
  });
});
