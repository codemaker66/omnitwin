import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import type { FastifyInstance } from "fastify";

// ---------------------------------------------------------------------------
// The dietary-note retention pass through the house cleanup endpoints
// (fix-first item 18): who may run it, that the rehearsal changes nothing,
// and that the real pass runs with no storage step (sheets are never stored).
// The same endpoints run the remembered notes' unused period ("ask once,
// then remember"), and clear suppliers' contacts and notes a year after their
// booking ends. Each pass is proven in its -postgres test.
// ---------------------------------------------------------------------------

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";
process.env["CLERK_SECRET_KEY"] = "sk_test_not_a_real_clerk_secret_key";

const RESULT = { dryRun: false, layouts: 2, sheets: 3, actionLog: 5, allergyFailures: [],
  pieceNotes: { layouts: 1, pieces: 4, revisions: 2, sheets: 1, actionLog: 3, opsTasks: 1, failed: 0, failedStates: [] } };

const removeLapsedDietaryNotes = vi.fn();
vi.mock("../services/dietary-retention.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/dietary-retention.js")>(),
  removeLapsedDietaryNotes: (...args: unknown[]) => removeLapsedDietaryNotes(...args) as unknown,
}));
const removeUnusedRememberedNotes = vi.fn();
vi.mock("../services/dietary-memory.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/dietary-memory.js")>(),
  removeUnusedRememberedNotes: (...args: unknown[]) => removeUnusedRememberedNotes(...args) as unknown,
}));
const removeLapsedPlanGuests = vi.fn();
vi.mock("../services/plan-guest-retention.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/plan-guest-retention.js")>(),
  removeLapsedPlanGuests: (...args: unknown[]) => removeLapsedPlanGuests(...args) as unknown,
}));
const clearLapsedSupplierContacts = vi.fn();
vi.mock("../services/supplier-arrival-retention.js", () => ({
  clearLapsedSupplierContacts: (...args: unknown[]) => clearLapsedSupplierContacts(...args) as unknown,
}));
const eraseLapsedPeople = vi.fn();
vi.mock("../services/people-retention.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/people-retention.js")>(),
  eraseLapsedPeople: (...args: unknown[]) => eraseLapsedPeople(...args) as unknown,
}));
const removeVersionsOfGoneEnquiries = vi.fn();
vi.mock("../services/enquiry-versions.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/enquiry-versions.js")>(),
  removeVersionsOfGoneEnquiries: (...args: unknown[]) => removeVersionsOfGoneEnquiries(...args) as unknown,
}));
const cleanupPreviewConfigurations = vi.fn();
const cleanupOrphanedFiles = vi.fn();
vi.mock("../services/cleanup.js", () => ({
  cleanupPreviewConfigurations: (...args: unknown[]) => cleanupPreviewConfigurations(...args) as unknown,
  cleanupOrphanedFiles: (...args: unknown[]) => cleanupOrphanedFiles(...args) as unknown,
}));
const captureBackgroundError = vi.fn();
vi.mock("../observability/sentry.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../observability/sentry.js")>(),
  captureBackgroundError: (...args: unknown[]) => { captureBackgroundError(...args); },
}));

const { buildServer } = await import("../index.js");

let server: FastifyInstance;
beforeAll(async () => { server = await buildServer(); });
afterAll(async () => { await server.close(); });
// The 24-month switch unset here, whatever the developer's own .env says.
afterEach(() => { vi.unstubAllEnvs(); });
beforeEach(() => {
  vi.stubEnv("PEOPLE_RETENTION_STARTS_ON", "");
  captureBackgroundError.mockReset();
  removeVersionsOfGoneEnquiries.mockReset();
  removeVersionsOfGoneEnquiries.mockResolvedValue({ versions: 0, failed: 0, failedStates: [] });
  cleanupPreviewConfigurations.mockReset();
  cleanupPreviewConfigurations.mockResolvedValue(0);
  cleanupOrphanedFiles.mockReset();
  cleanupOrphanedFiles.mockResolvedValue({ deleted: 0, kept: 0 });
  removeLapsedDietaryNotes.mockReset();
  removeUnusedRememberedNotes.mockReset();
  removeLapsedPlanGuests.mockReset();
  removeLapsedPlanGuests.mockResolvedValue({ dryRun: false, plans: 0, guests: 0, failed: 0, failedStates: [] });
  clearLapsedSupplierContacts.mockReset();
  // A default for the cases that are not about suppliers.
  clearLapsedSupplierContacts.mockResolvedValue({ dryRun: false, arrivals: 0 });
  eraseLapsedPeople.mockReset();
  eraseLapsedPeople.mockResolvedValue({ dryRun: false, off: false, people: 2, keptForBooking: 1, enquiries: 3, deferred: { people: 4, enquiries: 1 }, outOfTime: false });
});

const token = (payload: Record<string, unknown>): string => JSON.stringify(payload);
const platformAdmin = token({ id: "u1", email: "admin@test.com", role: "admin", platformRole: "admin", venueId: "v1" });
const venueAdmin = token({ id: "u2", email: "venue@test.com", role: "admin", platformRole: "none", venueId: "v1" });

describe("POST /admin/retention/dietary-notes (the rehearsal)", () => {
  it("is for platform administrators only", async () => {
    expect((await server.inject({ method: "POST", url: "/admin/retention/dietary-notes" })).statusCode).toBe(401);
    const res = await server.inject({
      method: "POST", url: "/admin/retention/dietary-notes", headers: { authorization: `Bearer ${venueAdmin}` },
    });
    expect(res.statusCode).toBe(403);
    expect(removeLapsedDietaryNotes).not.toHaveBeenCalled();
    expect(removeUnusedRememberedNotes).not.toHaveBeenCalled();
  });

  it("reports who the 24-month pass would erase, changing nothing, to a platform admin only", async () => {
    const forbidden = await server.inject({
      method: "POST", url: "/admin/retention/people", headers: { authorization: `Bearer ${venueAdmin}` },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(eraseLapsedPeople).not.toHaveBeenCalled();
    eraseLapsedPeople.mockResolvedValueOnce({ dryRun: true, people: 4, keptForBooking: 1, enquiries: 6 });
    const res = await server.inject({
      method: "POST", url: "/admin/retention/people", headers: { authorization: `Bearer ${platformAdmin}` },
    });
    expect(res.statusCode).toBe(200);
    // With POST /admin/cleanup's own setting: here, off.
    expect(res.json<{ data: unknown }>().data).toEqual({ dryRun: true, people: 4, keptForBooking: 1, enquiries: 6,
      firstDay: { startsOn: null, on: false, reason: "PEOPLE_RETENTION_STARTS_ON is unset" } });
    expect(eraseLapsedPeople.mock.calls[0]?.[1]).toEqual({ dryRun: true });
  });

  it("runs the pass as a dry run and reports it", async () => {
    removeLapsedDietaryNotes.mockResolvedValueOnce({ ...RESULT, dryRun: true });
    removeUnusedRememberedNotes.mockResolvedValueOnce({ dryRun: true, removed: 4 });
    const res = await server.inject({
      method: "POST", url: "/admin/retention/dietary-notes", headers: { authorization: `Bearer ${platformAdmin}` },
    });
    expect(res.statusCode).toBe(200);
    const data = res.json<{ data: { dryRun: boolean; rememberedNotes: unknown } }>().data;
    expect(data.dryRun).toBe(true);
    expect(data.rememberedNotes).toEqual({ dryRun: true, removed: 4 });
    expect(removeLapsedDietaryNotes.mock.calls[0]?.[1]).toEqual({ dryRun: true });
    expect(removeUnusedRememberedNotes.mock.calls[0]?.[1]).toEqual({ dryRun: true });
  });
});

describe("POST /admin/retention/plan-guests (the rehearsal)", () => {
  it("is a platform administrator's, counts and removes nothing", async () => {
    const ask = (token?: string) => server.inject({
      method: "POST", url: "/admin/retention/plan-guests", headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
    });
    expect([(await ask()).statusCode, (await ask(venueAdmin)).statusCode]).toEqual([401, 403]);
    expect(removeLapsedPlanGuests).not.toHaveBeenCalled();
    const counted = { dryRun: true, plans: 2, guests: 130, failed: 0, failedStates: [] };
    removeLapsedPlanGuests.mockResolvedValueOnce(counted);
    const res = await ask(platformAdmin);
    expect([res.statusCode, res.json()]).toEqual([200, { data: counted }]);
    expect(removeLapsedPlanGuests.mock.calls.map(([, options]) => options as unknown)).toEqual([{ dryRun: true }]);
  });
});

describe("POST /admin/cleanup", () => {
  it("removes lapsed notes and says what it did", async () => {
    removeLapsedDietaryNotes.mockResolvedValueOnce(RESULT);
    removeUnusedRememberedNotes.mockResolvedValueOnce({ dryRun: false, removed: 1 });
    clearLapsedSupplierContacts.mockResolvedValueOnce({ dryRun: false, arrivals: 6 });
    const res = await server.inject({
      method: "POST", url: "/admin/cleanup", headers: { authorization: `Bearer ${platformAdmin}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: { dietaryNotes: unknown; rememberedNotes: unknown; message: string } }>().data;
    expect(body.dietaryNotes).toEqual(RESULT);
    expect(body.rememberedNotes).toEqual({ dryRun: false, removed: 1 });
    expect(body.message).toContain("removed the allergy note from 2 layout(s) and 3 event sheet(s) past their retention, and from 5 logged change(s)");
    expect(body.message).toContain("removed the notes on single pieces from 1 layout(s)");
    expect(body.message).toContain("removed 1 remembered note(s) unused for the agreed period");
    expect(body.message).toContain("erased 2 person(s) and 3 enquiry(ies) 24 months after the last contact, leaving 5 for another run");
    expect(eraseLapsedPeople.mock.calls[0]?.[1]).toBeUndefined();
    expect(body.message).toContain("cleared the contact and note from 6 supplier arrival(s) past their retention");
    // A clean run says nothing of failures.
    expect(body.message).not.toContain("failed");
    expect(removeUnusedRememberedNotes.mock.calls[0]?.[1]).toBeUndefined();
    expect(removeLapsedPlanGuests.mock.calls[0]?.[1]).toBeUndefined();
    expect(clearLapsedSupplierContacts.mock.calls[0]?.[1]).toBeUndefined();
    // The real pass: no dry run and no storage step.
    expect(removeLapsedDietaryNotes.mock.calls[0]?.[1]).toBeUndefined();
  });

  it("says in the job's own sentences when a layout or a person's step failed, and still answers 200", async () => {
    removeVersionsOfGoneEnquiries.mockResolvedValueOnce({ versions: 4, failed: 1, failedStates: ["55P03"] });
    removeLapsedDietaryNotes.mockResolvedValueOnce({ ...RESULT,
      pieceNotes: { ...RESULT.pieceNotes, failed: 3, failedStates: ["55P03", "40P01", "55P03"] } });
    removeUnusedRememberedNotes.mockResolvedValueOnce({ dryRun: false, removed: 0 });
    eraseLapsedPeople.mockResolvedValueOnce({ dryRun: false, off: false, people: 0, keptForBooking: 0, enquiries: 0, failed: 1,
      failedStates: ["40001"], deferred: { people: 0, enquiries: 0 }, outOfTime: false });
    removeLapsedPlanGuests.mockResolvedValueOnce({ dryRun: false, plans: 1, guests: 40, failed: 2, failedStates: ["55P03", "55P03"] });
    const res = await server.inject({
      method: "POST", url: "/admin/cleanup", headers: { authorization: `Bearer ${platformAdmin}` },
    });
    expect(res.statusCode).toBe(200);
    const message = res.json<{ data: { message: string } }>().data.message;
    // Before the sweep, which such a version alone would keep from its layout.
    expect(message).toContain("Clean-up done: removed 4 version(s) of a layout whose enquiry has gone; 1 layout(s) kept a version whose enquiry has gone (SQLSTATE 55P03); the next night tries them again; deleted 0 stale preview configuration(s)");
    expect(message).toContain("removed the notes on single pieces from 1 layout(s); 3 layout(s) failed their piece-note removal (SQLSTATE 55P03, 40P01); the next night tries them again;");
    expect(message).toContain("removed 40 guest(s) from 1 plan(s) that were deleted or whose day has come; 2 plan(s) kept their guests' names past their day (SQLSTATE 55P03); the next night tries them again;");
    expect(message).toContain("leaving 0 for another run; 1 person or enquiry step(s) failed (SQLSTATE 40001); the next night tries them again;");
  });

  it("says in the job's own sentences which allergy copies kept their note, still answers 200, and runs the passes behind it", async () => {
    removeLapsedDietaryNotes.mockResolvedValueOnce({ ...RESULT, allergyFailures: [
      { copy: "layouts", layouts: 1, failedStates: ["55P03"] },
      { copy: "actionLog", layouts: null, failedStates: ["57014"] },
    ] });
    removeUnusedRememberedNotes.mockResolvedValueOnce({ dryRun: false, removed: 2 });
    const res = await server.inject({
      method: "POST", url: "/admin/cleanup", headers: { authorization: `Bearer ${platformAdmin}` },
    });
    expect(res.statusCode).toBe(200);
    const message = res.json<{ data: { message: string } }>().data.message;
    expect(message).toContain("and from 5 logged change(s); 1 layout(s) kept their allergy note (SQLSTATE 55P03); the next night tries them again;"
      + " The logged changes kept their allergy notes (SQLSTATE 57014); the next night tries them again; removed the notes on single pieces");
    expect(message).toContain("removed 2 remembered note(s) unused for the agreed period");
    expect(eraseLapsedPeople).toHaveBeenCalledTimes(1);
    expect(clearLapsedSupplierContacts).toHaveBeenCalledTimes(1);
  });

  it("says the 24-month pass is off, and why, while no first day has come", async () => {
    removeLapsedDietaryNotes.mockResolvedValueOnce(RESULT);
    removeUnusedRememberedNotes.mockResolvedValueOnce({ dryRun: false, removed: 0 });
    eraseLapsedPeople.mockResolvedValueOnce({ dryRun: false, off: true, people: 0, keptForBooking: 0, enquiries: 0,
      deferred: { people: 0, enquiries: 0 }, outOfTime: false });
    const res = await server.inject({
      method: "POST", url: "/admin/cleanup", headers: { authorization: `Bearer ${platformAdmin}` },
    });
    expect(res.statusCode).toBe(200);
    const message = res.json<{ data: { message: string } }>().data.message;
    expect(message).toContain("the 24-month people pass is off (PEOPLE_RETENTION_STARTS_ON is unset)");
    expect(message).not.toContain("24 months after the last contact");
  });
});

// One pass that throws held back every pass behind it: a stale plan that could
// not be deleted kept guests' allergy notes and people past their promised day.
describe("POST /admin/cleanup when a pass cannot run", () => {
  /** What drizzle throws: the statement's own values are in its message. */
  const databaseRefusal = (values: string, state: string): Error =>
    new Error(`Failed query: delete from "x"\nparams: ${values}`, { cause: Object.assign(new Error("refused"), { code: state }) });

  interface Incomplete {
    readonly error: string;
    readonly code: string;
    readonly details: Readonly<Record<string, unknown>>;
  }

  const run = async (): Promise<{ status: number; body: Incomplete; raw: string }> => {
    const res = await server.inject({
      method: "POST", url: "/admin/cleanup", headers: { authorization: `Bearer ${platformAdmin}` },
    });
    return { status: res.statusCode, body: res.json<Incomplete>(), raw: res.payload };
  };

  it("runs the six passes behind one that fails, and answers with a failure that says which it was and what the others did", async () => {
    cleanupPreviewConfigurations.mockRejectedValueOnce(databaseRefusal("Morag Baird", "55P03"));
    cleanupOrphanedFiles.mockResolvedValueOnce({ deleted: 7, kept: 1 });
    removeLapsedDietaryNotes.mockResolvedValueOnce(RESULT);
    removeUnusedRememberedNotes.mockResolvedValueOnce({ dryRun: false, removed: 1 });
    clearLapsedSupplierContacts.mockResolvedValueOnce({ dryRun: false, arrivals: 6 });
    const { status, body, raw } = await run();

    for (const pass of [cleanupOrphanedFiles, removeLapsedDietaryNotes, removeLapsedPlanGuests, removeUnusedRememberedNotes, eraseLapsedPeople, clearLapsedSupplierContacts]) {
      expect(pass).toHaveBeenCalledTimes(1);
    }
    expect(status).toBe(500);
    expect(body.code).toBe("CLEANUP_INCOMPLETE");
    expect(body.error).toContain("1 of the 8 clean-up passes could not run: stale preview configurations: Error (SQLSTATE 55P03).");
    expect(body.error).toContain("deleted 7 orphaned file(s)");
    expect(body.error).toContain("cleared the contact and note from 6 supplier arrival(s) past their retention");
    // Nothing is said of what the failed pass did: nobody knows.
    expect(body.error).not.toContain("deleted 0 stale");
    // The counts the recovery record needs, under the names a whole run gives them.
    expect(body.details).toMatchObject({ deletedConfigs: null, deletedFiles: 7, keptOrphanedFiles: 1, dietaryNotes: RESULT,
      rememberedNotes: { removed: 1 }, people: { people: 2, enquiries: 3 }, supplierContacts: { arrivals: 6 },
      failedPasses: ["stale preview configurations"] });
    // The failure's own text can hold what the pass was removing.
    expect(raw).not.toContain("Morag");
    expect(raw).not.toContain("Failed query");
    // The route answers for itself, so it reports the failure itself.
    expect(captureBackgroundError).toHaveBeenCalledTimes(1);
  });

  it("names every pass that failed, and reports each", async () => {
    removeLapsedDietaryNotes.mockRejectedValueOnce(databaseRefusal("nut allergy at seat 4", "57014"));
    removeUnusedRememberedNotes.mockResolvedValueOnce({ dryRun: false, removed: 1 });
    eraseLapsedPeople.mockRejectedValueOnce(new Error("Isla Kerr could not be erased"));
    const { status, body, raw } = await run();
    expect(status).toBe(500);
    expect(body.error).toContain("2 of the 8 clean-up passes could not run: allergy notes: Error (SQLSTATE 57014); 24-month people: Error.");
    expect(body.details).toMatchObject({ dietaryNotes: null, people: null, supplierContacts: { arrivals: 0 },
      failedPasses: ["allergy notes", "24-month people"] });
    expect(clearLapsedSupplierContacts).toHaveBeenCalledTimes(1);
    expect(raw).not.toMatch(/nut allergy|Isla/u);
    expect(captureBackgroundError).toHaveBeenCalledTimes(2);
  });

  it("claims nothing for the others when none could run", async () => {
    for (const pass of [removeVersionsOfGoneEnquiries, cleanupPreviewConfigurations, cleanupOrphanedFiles, removeLapsedDietaryNotes, removeLapsedPlanGuests, removeUnusedRememberedNotes, eraseLapsedPeople, clearLapsedSupplierContacts]) {
      pass.mockRejectedValueOnce(new Error("no"));
    }
    const { status, body } = await run();
    expect(status).toBe(500);
    expect(body.error).toMatch(/^None of the 8 clean-up passes could run: versions of removed enquiries: Error; stale preview configurations: Error; .*supplier contacts: Error\. Run it again/u);
    expect(body.error).not.toContain("The others");
  });
});

describe("POST /admin/retention/supplier-contacts (the rehearsal)", () => {
  it("is for platform administrators only, and runs the pass as a dry run", async () => {
    expect((await server.inject({ method: "POST", url: "/admin/retention/supplier-contacts" })).statusCode).toBe(401);
    const refused = await server.inject({
      method: "POST", url: "/admin/retention/supplier-contacts", headers: { authorization: `Bearer ${venueAdmin}` },
    });
    expect(refused.statusCode).toBe(403);
    expect(clearLapsedSupplierContacts).not.toHaveBeenCalled();

    clearLapsedSupplierContacts.mockResolvedValueOnce({ dryRun: true, arrivals: 2 });
    const res = await server.inject({
      method: "POST", url: "/admin/retention/supplier-contacts", headers: { authorization: `Bearer ${platformAdmin}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ data: unknown }>().data).toEqual({ dryRun: true, arrivals: 2 });
    expect(clearLapsedSupplierContacts.mock.calls[0]?.[1]).toEqual({ dryRun: true });
  });
});
