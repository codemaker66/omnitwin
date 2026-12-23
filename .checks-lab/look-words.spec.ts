import { expect, test } from "@playwright/test";
import { EventDayIssueSchema, EventDayOpsBoardSchema, OpsTaskSchema, type EventDayOpsBoard } from "@omnitwin/types";
const OUT = process.env.LAB_OUT ?? ".";
const API = "http://localhost:3001";
type Reply = { status?: number; json: unknown } | "none";
type Said = Reply | undefined;
type Answer = Said | Promise<Said>;
type Server = (method: string, path: string, body: any, query: URLSearchParams) => Answer;
const ok = (data: unknown): Reply => ({ json: { data } });
const refuse = (status: number, code: string, error: string, details?: unknown): Reply => ({ status, json: { error, code, ...(details === undefined ? {} : { details }) } });
const SIZES = [["1440", 1440, 900], ["390", 390, 844], ["320", 320, 640]] as const;
const uuid = (n: string): string => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;

async function open(page: any, at: string, now: string, size: readonly [string, number, number], user: object, server: Server): Promise<void> {
  await page.setViewportSize({ width: size[1], height: size[2] });
  await page.clock.setFixedTime(new Date(now));
  await page.addInitScript((user: object) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
  }, user);
  await page.route(`${API}/**`, async (route: any) => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    let body: any = null; try { body = request.postDataJSON(); } catch { body = null; }
    let answer = await server(method, url.pathname, body, url.searchParams);
    if (answer === undefined) {
      if (url.pathname === "/notifications/unread-count") answer = ok({ unread: 0 });
      else if (url.pathname === "/notifications") answer = ok([]);
      else if (url.pathname === "/enquiries/reply-alarm") answer = ok({ thresholdHours: 24, overdue: 0, enquiries: [], waiting: 0 });
      else { console.log(`  not staged: ${method} ${url.pathname}`); answer = { status: 404, json: { error: "Not found", code: "NOT_FOUND" } }; }
    }
    if (answer === "none") return route.abort("connectionreset");
    await route.fulfill({ status: answer.status ?? 200, json: answer.json });
  });
  page.on("pageerror", (error: Error) => { console.log(`  PAGE ERROR ${error.message}`); });
  await page.goto(at);
}
async function shot(page: any, name: string, what?: any): Promise<void> {
  if (what !== undefined) await what.scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) console.log(`  ${name}: SIDEWAYS ${wide} px`);
}
const admin = (venueId: string | null, platformRole = "none"): object => ({ id: uuid("d1"), email: "elaine@look.test", role: "admin", platformRole, venueId, name: "Elaine MacGregor" });

const HASH = "d".repeat(64);

const NOW = "2026-10-03T12:00:00.000Z";
const VENUE = "20000000-0000-4000-8000-000000000002";
const EVENT = "20000000-0000-4000-8000-000000000301";
const PACK = "20000000-0000-4000-8000-000000000302";
const TASK = "20000000-0000-4000-8000-000000000303";
const eid = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function boardWith(taskStatus: "todo" | "done", issues: readonly unknown[]): EventDayOpsBoard {
  return EventDayOpsBoardSchema.parse({
    event: {
      id: EVENT, venueId: VENUE, createdBy: null, name: "Hammermen dinner", eventType: "dinner", status: "ready_for_ops",
      startsAt: NOW, endsAt: null, guestCount: 180, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW,
    },
    phases: [],
    handoffPack: {
      pack: {
        id: PACK, eventId: EVENT, configId: eid(304), snapshotId: eid(305), snapshotHash: HASH, version: 2, status: "compiled",
        sourceLabel: "Approved configuration snapshot v2", summary: "Grand Hall dinner handoff.", createdBy: null, compiledAt: NOW, updatedAt: NOW,
      },
      taskGroups: [],
      opsTasks: [{
        id: TASK, handoffPackId: PACK, taskGroupId: null, phaseId: null, kind: "setup", title: "Set 18 round tables",
        detail: "From the approved Grand Hall dinner layout.", status: taskStatus, sortOrder: 0, dueLabel: "Before doors",
        sourceRef: "handoff-pack-v2", createdAt: NOW, updatedAt: NOW,
      }],
      furniturePickList: { id: eid(306), handoffPackId: PACK, title: "Pick list", totalItems: 18, createdAt: NOW },
      pickListItems: [],
      supplierInstructions: [],
      loadInSequence: [],
      breakdownSequence: [],
      roomFlipPlans: [],
      beoDocument: {
        id: eid(307), handoffPackId: PACK, title: "BEO", body: "Internal operations handoff.", sourceSnapshotHash: HASH,
        safeStatus: "internal_operations_handoff", createdAt: NOW,
      },
      snapshotDiff: {
        id: eid(308), handoffPackId: PACK, previousSnapshotHash: null, currentSnapshotHash: HASH, addedCount: 0, removedCount: 0,
        changedCount: 0, summary: "No changes.", payload: { added: [], removed: [], changed: [] }, createdAt: NOW,
      },
    },
    assignments: [],
    issues,
    statusUpdates: [],
    setupProgress: { totalTasks: 1, doneTasks: taskStatus === "done" ? 1 : 0, blockedTasks: 0, activeTasks: taskStatus === "done" ? 0 : 1, percent: taskStatus === "done" ? 100 : 0 },
    supplierArrivals: [],
    escalationNotes: [],
    changesSinceLastHandoff: {
      handoffPackId: PACK, summary: "No changes.", added: [], removed: [], changed: [], currentSnapshotHash: HASH, previousSnapshotHash: null,
    },
    sourceStatus: "ready",
  });
}

const hallkeeper = { id: "e2e-user-hallkeeper", email: "hallkeeper@e2e.test", role: "hallkeeper", platformRole: "none", venueId: VENUE, name: "Moira Stewart" };

for (const size of SIZES) {
  test(`board ${size[0]}`, async ({ page, context }: any) => {
    let signedOut = true, silent = false; const issues: unknown[] = []; let task: "todo" | "done" = "todo";
    await open(page, `/ops/events/${EVENT}`, NOW, size, hallkeeper, (method, path, body) => {
      if (silent) return "none";
      if (path === `/events/${EVENT}/ops-board`) return ok(boardWith(task, issues));
      if (path === `/events/${EVENT}/mission`) return refuse(404, "NOT_FOUND", "No mission");
      if (/change-feed|changes-awaiting|change-acknowledgements/u.test(path)) return ok([]);
      if (path === `/ops-tasks/${TASK}/status`) {
        if (signedOut) return refuse(401, "UNAUTHORIZED", "Session expired");
        task = body.status;
        return ok(OpsTaskSchema.parse({ id: TASK, handoffPackId: PACK, taskGroupId: null, phaseId: null, kind: "setup", title: "Set 18 round tables", detail: "From the approved Grand Hall dinner layout.", status: task, sortOrder: 0, dueLabel: "Before doors", sourceRef: "handoff-pack-v2", createdAt: NOW, updatedAt: NOW }));
      }
      if (method === "POST" && path === `/events/${EVENT}/issues`) {
        if (signedOut) return refuse(401, "UNAUTHORIZED", "Session expired");
        const issue = EventDayIssueSchema.parse({ id: body.id ?? eid(320), eventId: EVENT, phaseId: null, opsTaskId: null, title: body.title, detail: body.detail, status: "open", severity: body.severity, source: "hallkeeper", reportedBy: null, assignedTo: null, escalationNote: null, createdAt: NOW, updatedAt: NOW, resolvedAt: null });
        issues.push(issue);
        return { status: 201, json: { data: issue } };
      }
      return undefined;
    });
    await page.getByText("Synced", { exact: true }).waitFor();
    await page.getByLabel("Title").fill("Fire door propped open");
    await page.getByLabel("Detail").fill("North stair, beside the cloakroom.");
    await page.getByRole("button", { name: "Log issue" }).click();
    await page.getByText("1 pending sync", { exact: true }).waitFor();
    await expect(page.getByText(/sign in/iu).first()).toBeVisible();
    await shot(page, `board-signed-out-issue-${size[0]}`, page.getByRole("button", { name: "Log issue" }));
    await page.evaluate(() => { window.scrollTo(0, 0); });
    await shot(page, `board-signed-out-top-${size[0]}`);
    await page.getByLabel("Set 18 round tables status actions").getByRole("button", { name: "Done" }).click();
    await page.waitForTimeout(800);
    await shot(page, `board-signed-out-task-${size[0]}`, page.getByLabel("Set 18 round tables status actions"));
    signedOut = false; silent = true;
    await context.setOffline(true);
    await page.getByLabel("Set 18 round tables status actions").getByRole("button", { name: "Done" }).click();
    await page.waitForTimeout(800);
    await shot(page, `board-offline-task-${size[0]}`, page.getByLabel("Set 18 round tables status actions"));
    silent = false;
    await context.setOffline(false);
    await page.getByText("Synced", { exact: true }).waitFor({ timeout: 30_000 });
    await shot(page, `board-sent-${size[0]}`, page.getByText("Fire door propped open").first());
  });

  test(`loadout ${size[0]}`, async ({ page }: any) => {
    const V = uuid("ab"), S = uuid("51"), L = uuid("10ad"); let answers = false;
    const photo = (n: string, filename: string, caption: string | null, sortOrder: number) => ({ id: uuid(n), fileId: uuid(`f${n}`), caption, sortOrder, fileKey: `k/${filename}`, filename, contentType: "image/jpeg", readUrl: null });
    const photos = [photo("a1", "main-entrance.jpg", "Main entrance", 0), photo("a2", "stage-left.jpg", null, 1)];
    await open(page, "/dashboard?view=loadouts", "2026-10-06T10:00:00.000Z", size, admin(V), (method, path, body) => {
      if (path === `/venues/${V}/spaces`) return ok([{ id: S, venueId: V, name: "Grand Hall", slug: "grand-hall", widthM: "10.5", lengthM: "21", heightM: "7", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10.5, y: 0 }, { x: 10.5, y: 21 }, { x: 0, y: 21 }], loadoutCount: 1 }]);
      if (path === `/venues/${V}/spaces/${S}/loadouts`) return ok([{ id: L, name: "Dinner reset", description: null, createdAt: "2026-06-19T11:00:00.000Z", photoCount: 2, coverFileKey: null }]);
      if (path === `/venues/${V}/spaces/${S}/loadouts/${L}`) return ok({ id: L, venueId: V, spaceId: S, name: "Dinner reset", description: null, createdAt: "2026-06-19T11:00:00.000Z", updatedAt: "2026-06-19T11:00:00.000Z", photos });
      const one = photos.find((p) => path === `/loadouts/${L}/photos/${p.id}`);
      if (one !== undefined && method === "PATCH") {
        if (!answers) return refuse(500, "INTERNAL", "The server could not answer.");
        one.caption = body.caption ?? null;
        return ok(one);
      }
      return undefined;
    });
    await page.getByRole("button", { name: "Open reference loadout Dinner reset" }).click();
    await page.getByRole("button", { name: "Main entrance", exact: true }).click();
    await page.getByRole("textbox", { name: "Caption for main-entrance.jpg" }).fill("Main entrance: keep the fire route clear of the cake table until 6 pm");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForTimeout(800);
    await shot(page, `caption-failed-${size[0]}`, page.getByText("main-entrance.jpg").first());
    await page.getByRole("button", { name: "Add caption…" }).click();
    await page.getByText("Not saved yet").first().waitFor();
    await shot(page, `caption-kept-${size[0]}`, page.getByText("Not saved yet").first());
    await page.getByRole("button", { name: /loadouts|back/iu }).first().click();
    await page.getByText("Captions not confirmed as saved").waitFor();
    await shot(page, `caption-on-the-list-${size[0]}`, page.getByText("Captions not confirmed as saved"));
    await page.getByRole("button", { name: /^Account: /u }).first().click();
    await page.getByRole("button", { name: "Sign out" }).first().click();
    await expect(page.getByRole("dialog").or(page.getByRole("alertdialog")).first()).toBeVisible();
    await shot(page, `caption-sign-out-${size[0]}`);
  });

  test(`deal ${size[0]}`, async ({ page }: any) => {
    const V = uuid("ab"), D = uuid("dea1"), G = uuid("dea2"); let silent = false; const now = "2026-10-06T09:00:00.000Z";
    const deal = (id: string, title: string, due: string | null) => ({ id, venueId: V, clientAccountId: null, primaryContactId: null, sourceEnquiryId: null, ownerUserId: uuid("d1"), title, stage: "proposal_sent", eventType: "wedding", preferredDate: "2027-06-05", guestCount: 160, estimatedValueMinor: 1_840_000, currency: "GBP", nextAction: "Chase their answer on the proposal", nextActionDueAt: due, createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-30T09:00:00.000Z", closedAt: null, deletedAt: null, contactName: "Ailsa Henderson" });
    const deals = [deal(D, "Henderson wedding", "2026-10-08T11:00:00.000Z"), deal(G, "Spring gala", null)];
    const stages = ["new", "qualified", "proposal_drafting", "proposal_sent", "negotiation", "won", "lost", "archived"];
    await open(page, `/dashboard?view=pipeline&opportunity=${D}`, now, size, admin(V), (method, path) => {
      if (path === "/crm/pipeline") return ok({ opportunities: deals, todayTasks: [], stageCounts: Object.fromEntries(stages.map((s) => [s, s === "proposal_sent" ? 2 : 0])), stageValues: Object.fromEntries(stages.map((s) => [s, s === "proposal_sent" ? 3_680_000 : 0])), due: { overdue: 0, today: 0 }, pipelineValueMinor: 3_680_000, currency: "GBP", page: { total: 2, limit: 50, offset: 0, taskTotal: 0, taskLimit: 50, taskOffset: 0 } });
      if (path === `/venues/${V}` || path === "/venues") { const venue = { id: V, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] }; return ok(path === "/venues" ? [venue] : venue); }
      const at = deals.find((one) => path.startsWith(`/opportunities/${one.id}`));
      if (at !== undefined) {
        if (method !== "GET") { silent = true; return "none"; }
        if (silent) return "none";
        const { contactName: _name, ...opportunity } = at;
        return ok({ opportunity: { ...opportunity, contactName: _name }, activities: [], tasks: [], proposals: [], history: [], contact: null, room: "Grand Hall", latestQuote: null });
      }
      return undefined;
    });
    const panel = page.getByRole("region", { name: "Henderson wedding" });
    await panel.getByRole("button", { name: "Change the value" }).click();
    await panel.getByLabel("Estimated value, in pounds").fill("21500");
    await panel.getByRole("button", { name: "Save the value" }).click();
    await panel.getByText(/may or may not have saved/u).waitFor({ timeout: 30_000 });
    await shot(page, `deal-value-${size[0]}`, panel.getByText(/may or may not have saved/u));
    silent = false;
    await panel.getByLabel("Add a note").fill("They will ring on Friday about the band.");
    await panel.getByRole("button", { name: "Add the note" }).click();
    await panel.getByText(/note may or may not have been added/u).waitFor({ timeout: 30_000 });
    await shot(page, `deal-note-${size[0]}`, panel.getByText(/note may or may not have been added/u));
  });

  test(`board-resolved ${size[0]}`, async ({ page }: any) => {
    const issueOf = (n: number, title: string, detail: string) => EventDayIssueSchema.parse({ id: eid(n), eventId: EVENT, phaseId: null, opsTaskId: null, title, detail, status: "open", severity: "attention", source: "hallkeeper", reportedBy: null, assignedTo: null, escalationNote: null, createdAt: NOW, updatedAt: NOW, resolvedAt: null });
    let issues: any[] = [issueOf(341, "Chair delivery short", "Twelve gilt chairs missing from the van."), issueOf(342, "Lift out of use", "Bring the trolleys up by the north stair."), issueOf(343, "Fire door propped open", "North stair, beside the cloakroom.")];
    await open(page, `/ops/events/${EVENT}`, NOW, size, hallkeeper, (method, path, body) => {
      if (path === `/events/${EVENT}/ops-board`) return ok(boardWith("todo", issues));
      if (path === `/events/${EVENT}/mission`) return refuse(404, "NOT_FOUND", "No mission");
      if (/changes-awaiting|change-feed|change-acknowledgements/u.test(path)) return ok([]);
      const at = issues.findIndex((one) => path === `/events/${EVENT}/issues/${one.id}`);
      if (method === "PATCH" && at >= 0) {
        issues = issues.map((one, index) => (index === at ? { ...one, status: body.status ?? one.status, resolvedAt: body.status === "resolved" ? NOW : one.resolvedAt } : one));
        return ok(issues[at]);
      }
      return undefined;
    });
    await page.getByRole("button", { name: "Resolve" }).first().waitFor();
    await shot(page, `board-issues-${size[0]}`, page.getByText("Lift out of use").first());
    await page.getByRole("button", { name: "Resolve" }).first().click();
    const resolved = page.getByText(/resolved\.$/iu).filter({ visible: true }).first();
    await resolved.waitFor();
    // Where the page stands after the press, and not brought there by this script.
    await shot(page, `board-resolved-${size[0]}`);
    await expect(resolved).toBeInViewport();
  });

  test(`board-no-answer ${size[0]}`, async ({ page }: any) => {
    const issue = EventDayIssueSchema.parse({ id: eid(320), eventId: EVENT, phaseId: null, opsTaskId: null, title: "Chair delivery short", detail: "Twelve gilt chairs missing from the van.", status: "open", severity: "attention", source: "hallkeeper", reportedBy: null, assignedTo: null, escalationNote: null, createdAt: NOW, updatedAt: NOW, resolvedAt: null });
    const change = { id: eid(330), eventId: EVENT, venueId: VENUE, configurationId: null, proposalId: null, handoffPackId: PACK, actorUserId: eid(331), actorRole: "staff", actorLabel: "Catherine Tait", sourceKind: "proposal", sourceId: eid(332), title: "Guest count changed", summary: "Guest count moved from 120 to 132 after handoff.", beforeSummary: "120 guests", afterSummary: "132 guests", affectedSurfaces: ["guest_count", "ops_tasks"], audienceRoles: ["hallkeeper"], riskLevel: "attention", requiresHallkeeperAcknowledgement: true, createdAt: NOW };
    await open(page, `/ops/events/${EVENT}`, NOW, size, hallkeeper, (method, path) => {
      if (method !== "GET") return "none";
      if (path === `/events/${EVENT}/ops-board`) return ok(boardWith("todo", [issue]));
      if (path === `/events/${EVENT}/mission`) return refuse(404, "NOT_FOUND", "No mission");
      if (/changes-awaiting/u.test(path)) return ok([change]);
      if (/change-feed|change-acknowledgements/u.test(path)) return ok([]);
      return undefined;
    });
    await page.getByRole("button", { name: "Resolve" }).click();
    const issueSaid = page.getByText(/^No answer came, so that change may or may not have saved\./u);
    await issueSaid.waitFor();
    await shot(page, `board-issue-no-answer-${size[0]}`, issueSaid);
    await page.getByRole("button", { name: /Acknowledge change/iu }).click();
    const changeSaid = page.getByText(/^No answer came, so that change may or may not be acknowledged\./u);
    await changeSaid.waitFor();
    await shot(page, `board-change-no-answer-${size[0]}`, changeSaid);
  });

  test(`loadout-left ${size[0]}`, async ({ page }: any) => {
    const V = uuid("ab"), S = uuid("51"), L = uuid("10ad"); let letGo: () => void = () => undefined; let saves = 0;
    const photo = (n: string, filename: string, caption: string | null, sortOrder: number) => ({ id: uuid(n), fileId: uuid(`f${n}`), caption, sortOrder, fileKey: `k/${filename}`, filename, contentType: "image/jpeg", readUrl: null });
    const photos = [photo("a1", "main-entrance.jpg", "Main entrance", 0), photo("a2", "stage-left.jpg", null, 1)];
    await open(page, "/dashboard?view=loadouts", "2026-10-06T10:00:00.000Z", size, admin(V), (method, path) => {
      if (path === `/venues/${V}/spaces`) return ok([{ id: S, venueId: V, name: "Grand Hall", slug: "grand-hall", widthM: "10.5", lengthM: "21", heightM: "7", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10.5, y: 0 }, { x: 10.5, y: 21 }, { x: 0, y: 21 }], loadoutCount: 1 }]);
      if (path === `/venues/${V}/spaces/${S}/loadouts`) return ok([{ id: L, name: "Dinner reset", description: null, createdAt: "2026-06-19T11:00:00.000Z", photoCount: 2, coverFileKey: null }]);
      if (path === `/venues/${V}/spaces/${S}/loadouts/${L}`) return ok({ id: L, venueId: V, spaceId: S, name: "Dinner reset", description: null, createdAt: "2026-06-19T11:00:00.000Z", updatedAt: "2026-06-19T11:00:00.000Z", photos });
      if (method === "PATCH" && path.startsWith(`/loadouts/${L}/photos/`)) {
        saves += 1;
        // The first is held until the page has been left and opened again; a colleague has written another caption by each answer.
        const first = saves === 1;
        const answer = (): Said => { photos[0]!.caption = first ? "Doors open at five" : "Doors open at six"; return "none"; };
        return first ? new Promise<Said>((done) => { letGo = () => { done(answer()); }; }) : answer();
      }
      return undefined;
    });
    await page.getByRole("button", { name: "Open reference loadout Dinner reset" }).click();
    await page.getByRole("button", { name: "Main entrance", exact: true }).click();
    await page.getByRole("textbox", { name: "Caption for main-entrance.jpg" }).fill("Keep the fire route clear of the cake table until 6 pm");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: /Back to loadouts/u }).click();
    await page.getByRole("button", { name: "Open reference loadout Dinner reset" }).waitFor();
    await expect(page.getByText("Captions not confirmed as saved")).toHaveCount(0);
    await page.getByRole("button", { name: "Open reference loadout Dinner reset" }).click();
    await page.getByText("Saving…").waitFor();
    await shot(page, `caption-on-its-way-${size[0]}`, page.getByText("Saving…"));
    letGo();
    await page.getByText("Not saved yet").waitFor();
    await shot(page, `caption-came-back-${size[0]}`, page.getByText("Not saved yet"));
    await page.getByRole("button", { name: /^Keep the fire route clear/u }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText(/now says “Doors open at six”/u).waitFor();
    await shot(page, `caption-changed-elsewhere-${size[0]}`, page.getByText(/now says “Doors open at six”/u));
  });

  test(`deal-overtaken ${size[0]}`, async ({ page }: any) => {
    const V = uuid("ab"), D = uuid("dea1"), now = "2026-10-06T09:00:00.000Z";
    let deal: Record<string, unknown> = { id: D, venueId: V, clientAccountId: null, primaryContactId: null, sourceEnquiryId: null, ownerUserId: uuid("d1"), title: "Henderson wedding", stage: "proposal_sent", eventType: "wedding", preferredDate: "2027-06-05", guestCount: 160, estimatedValueMinor: 1_840_000, currency: "GBP", nextAction: "Chase their answer on the proposal", nextActionDueAt: "2026-10-08T11:00:00.000Z", createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-30T09:00:00.000Z", closedAt: null, deletedAt: null, contactName: "Ailsa Henderson" };
    const stages = ["new", "qualified", "proposal_drafting", "proposal_sent", "negotiation", "won", "lost", "archived"];
    await open(page, `/dashboard?view=pipeline&opportunity=${D}`, now, size, admin(V), (method, path, body) => {
      if (path === "/crm/pipeline") return ok({ opportunities: [deal], todayTasks: [], stageCounts: Object.fromEntries(stages.map((s) => [s, s === deal["stage"] ? 1 : 0])), stageValues: Object.fromEntries(stages.map((s) => [s, 0])), due: { overdue: 0, today: 0 }, pipelineValueMinor: 1_840_000, currency: "GBP", page: { total: 1, limit: 50, offset: 0, taskTotal: 0, taskLimit: 50, taskOffset: 0 } });
      if (path === `/venues/${V}` || path === "/venues") { const venue = { id: V, name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] }; return ok(path === "/venues" ? [venue] : venue); }
      if (/competitor/u.test(path)) return ok([]);
      if (path.startsWith(`/opportunities/${D}`)) {
        if (method !== "GET") {
          // The answer is lost, and a colleague has changed the same thing by the time the deal is read again.
          deal = { ...deal, updatedAt: "2026-10-06T08:41:00.000Z", ...(body.stage === undefined ? { estimatedValueMinor: 1_900_000 } : { stage: "negotiation" }) };
          return "none";
        }
        return ok({ opportunity: deal, activities: [], tasks: [], proposals: [], history: [], contact: null, room: "Grand Hall", latestQuote: null });
      }
      return undefined;
    });
    const panel = page.getByRole("region", { name: "Henderson wedding" });
    await panel.getByRole("button", { name: "Change the value" }).click();
    await panel.getByLabel("Estimated value, in pounds").fill("21500");
    await panel.getByRole("button", { name: "Save the value" }).click();
    const valueSaid = panel.getByText("No answer came, and this deal was changed elsewhere at 09:41. The saved version is shown beside yours.");
    await valueSaid.waitFor();
    await shot(page, `deal-value-elsewhere-${size[0]}`, valueSaid);
    await panel.getByRole("button", { name: "Mark lost…" }).click();
    const form = page.getByTestId("deal-confirm-lost");
    await form.getByRole("button", { name: "Chose another venue" }).click();
    await form.getByRole("button", { name: "Mark lost", exact: true }).click();
    const moveSaid = panel.getByText("No answer came about that move. The deal is now at Negotiation. Your words are still here.");
    await moveSaid.waitFor();
    await shot(page, `deal-move-elsewhere-${size[0]}`, moveSaid);
  });
}
