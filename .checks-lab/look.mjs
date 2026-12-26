// Writes one browser spec for this look alone, on the made-up evening of the repository's own button inventory.
import { readFileSync, writeFileSync } from "node:fs";
const E2E = "packages/web/e2e/";
const text = readFileSync(`${E2E}button-action-audit.spec.ts`, "utf8").replaceAll("\r\n", "\n");
const at = text.indexOf('test.describe("SS++ button and action inventory"');
if (at < 0) throw new Error("the inventory's first group is not found");
writeFileSync(`${E2E}zz-look-rooms.spec.ts`, `${text.slice(0, at)}
const OUT = process.env["LAB_OUT"] ?? "test-results";
const SIZES = [["phone", 390, 844], ["small-phone", 320, 568], ["desktop", 1440, 900]] as const;
const SALOON_PACK = "00000000-0000-4000-8000-000000009001";
const SALOON_LAYOUT = "00000000-0000-4000-8000-000000009002";
const LONG = "The Deacon Convener's Reception Room";
interface Line { readonly id: string; readonly pack: string; readonly room: string; readonly title: string; status: OpsTask["status"] }
const lines = (room: string): Line[] => [
  { id: TASK_ID, pack: PACK_ID, room: "Grand Hall", title: "Set 10 x Round table with 10 chairs", status: "todo" },
  { id: "00000000-0000-4000-8000-000000009011", pack: PACK_ID, room: "Grand Hall", title: "Set 1 x Top table with 8 chairs", status: "done" },
  { id: "00000000-0000-4000-8000-000000009012", pack: SALOON_PACK, room, title: "Set 6 x Poseur table", status: "todo" },
];
const taskOf = (line: Line, named: boolean): OpsTask => ({ ...taskFixture(line.status), id: line.id, handoffPackId: line.pack, title: named ? \`\${line.room}: \${line.title}\` : line.title });
/** The board as the API answers this page: every room's lines when it asks for them, the newest pack's alone when it does not. */
const boardOf = (all: readonly Line[], asked: string | undefined, room: string): EventDayOpsBoard => {
  const every = asked === "every-room"; const plain = eventDayBoardFixture();
  const tasks = every ? all.map((line) => taskOf(line, true)) : all.filter((line) => line.pack === SALOON_PACK).map((line) => taskOf(line, false));
  const done = tasks.filter((task) => task.status === "done").length;
  if (plain.handoffPack === null) throw new Error("the fixture has a pack");
  return { ...plain,
    handoffPack: { ...plain.handoffPack, pack: { ...plain.handoffPack.pack, id: SALOON_PACK, configId: SALOON_LAYOUT }, opsTasks: tasks },
    setupProgress: { totalTasks: tasks.length, doneTasks: done, blockedTasks: 0, activeTasks: tasks.length - done, percent: Math.floor(done / tasks.length * 100) },
    ...(every ? { roomPacks: [
      { handoffPackId: PACK_ID, configId: CONFIG_ID, roomName: "Grand Hall", version: 3, sourceLabel: "Approved configuration snapshot v2" },
      { handoffPackId: SALOON_PACK, configId: SALOON_LAYOUT, roomName: room, version: 1, sourceLabel: "Approved configuration snapshot v1" },
    ] } : {}) };
};
for (const [name, width, height] of SIZES) {
  test(\`look: an event in two rooms, \${name}\`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width, height });
    await seedAuthenticatedUser(page, "hallkeeper");
    await mockEventDayRoutes(page);
    const all = lines(LONG); const asks: (string | undefined)[] = [];
    let answer: "ok" | "lost" = "ok";
    await page.route(\`\${API}/events/\${EVENT_ID}/ops-board\`, (route) => {
      asks.push(route.request().headers()["x-board-rooms"]);
      void route.fulfill({ json: { data: boardOf(all, route.request().headers()["x-board-rooms"], LONG) } });
    });
    await page.route(\`\${API}/ops-tasks/*/status\`, async (route) => {
      if (answer === "lost") { await route.abort("connectionreset"); return; }
      const id = new URL(route.request().url()).pathname.split("/").at(-2);
      const line = all.find((one) => one.id === id);
      const body = route.request().postDataJSON() as { readonly status: OpsTask["status"] };
      if (line === undefined) { await route.fulfill({ status: 404, json: { error: "Task not found", code: "NOT_FOUND" } }); return; }
      line.status = body.status;
      await route.fulfill({ json: { data: taskOf(line, route.request().headers()["x-board-rooms"] === "every-room") } });
    });
    const fits = async (): Promise<void> => { expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1); };

    await page.goto(\`/ops/events/\${EVENT_ID}\`);
    const papers = page.getByRole("navigation", { name: "Open hallkeeper documents" });
    await expect(papers.getByRole("link")).toHaveCount(5, { timeout: 30_000 });
    expect(new Set(asks)).toEqual(new Set(["every-room"]));
    await expect(page.getByText("Handoffs for 2 rooms. Setup sheets are current; a handoff is a saved version.")).toBeVisible();
    for (const link of await papers.getByRole("link").all()) {
      const box = await link.boundingBox();
      expect(box === null ? 0 : box.height).toBeGreaterThanOrEqual(43.5);
      expect(box === null ? width + 1 : box.x + box.width).toBeLessThanOrEqual(width + 1);
    }
    await expect(papers.getByRole("link", { name: \`\${LONG}: setup sheet\` })).toHaveAttribute("href", \`/hallkeeper/\${SALOON_LAYOUT}?eventId=\${EVENT_ID}\`);
    await expect(papers.getByRole("link", { name: "Grand Hall: version 3 handoff" })).toHaveAttribute("href", \`/ops/handoff/\${PACK_ID}\`);
    await papers.scrollIntoViewIfNeeded();
    await fits();
    await page.screenshot({ path: \`\${OUT}/rooms-\${name}-1-papers.png\` });

    // Every room's lines, each with its room, and one bar over them all.
    await expect(page.getByText("1 of 3 tasks done.")).toBeVisible();
    const tables = page.getByRole("heading", { level: 3, name: "Grand Hall: Set 10 x Round table with 10 chairs" });
    const poseurs = page.getByRole("heading", { level: 3, name: \`\${LONG}: Set 6 x Poseur table\` });
    await expect(tables).toHaveCount(1);
    await expect(poseurs).toHaveCount(1);
    await tables.scrollIntoViewIfNeeded();
    await fits();
    await page.screenshot({ path: \`\${OUT}/rooms-\${name}-2-tasks.png\` });

    // A press is answered with the task, which takes the row's place: its room stays before it.
    await page.locator("article.event-day-task").filter({ has: tables }).getByRole("button", { name: "Done" }).click();
    await expect(page.getByText("2 of 3 tasks done.")).toBeVisible();
    await expect(tables).toHaveCount(1);
    await page.waitForTimeout(600);
    await page.screenshot({ path: \`\${OUT}/rooms-\${name}-3-pressed.png\` });

    // The line drops during a press in the other room: the row says so under its own room's name.
    answer = "lost";
    await page.locator("article.event-day-task").filter({ has: poseurs }).getByRole("button", { name: "Done" }).click();
    await page.waitForTimeout(3000);
    await expect(poseurs).toHaveCount(1);
    await poseurs.scrollIntoViewIfNeeded();
    await fits();
    await page.screenshot({ path: \`\${OUT}/rooms-\${name}-4-line-lost.png\` });
  });
}
`);
