// Audit lab: a copy of the committed two-browser spec in which the waits are longer and the second person is really cut
// off in the case that says so. The committed case routes the page's sockets only once the page is open; the browser
// driver takes a socket route in only as a page loads, so that one does nothing and the page is back in the room within
// about a second. Here a route stands on the second person's page before it loads (it passes everything on), so the
// case's own later route works as written, and the socket already open is dropped through it.
//   node .audit-lab/longer-waits.mjs <the spec> <the copy>
// The runner has no graphics card: each page draws its hall on the processor, and one look at a page can take tens of
// seconds. What each case does and checks stays as committed. The budget for a change to be seen (400 ms) becomes the
// wait itself here, and the measured times are printed: they are compared between two clients on the same runner.
// Every line below must be found exactly as often as stated, or nothing is written.
import { readFileSync, writeFileSync } from "node:fs";

const [from, to] = process.argv.slice(2);
let text = readFileSync(from, "utf8").replaceAll("\r\n", "\n");
const changes = [
  ['test.describe.configure({ mode: "serial", timeout: 120_000 });', 'test.describe.configure({ mode: "serial", timeout: 600_000 });', 1],
  ["const LIVE_BUDGET_MS = 400;", "const LIVE_BUDGET_MS = 120_000;", 1],
  ["timeoutMs = 5_000", "timeoutMs = 120_000", 1],
  ["{ timeout: 60_000 }", "{ timeout: 180_000 }", 2],
  ["{ timeout: 20_000 }", "{ timeout: 180_000 }", 1],
  ["test.setTimeout(180_000);", "test.setTimeout(900_000);", 1],
  ["z: 0.5 }, 30_000)", "z: 0.5 }, 180_000)", 1],
  ["{ timeout: 15_000 }", "{ timeout: 120_000 }", 1],
  ["{ timeout: 5_000 }", "{ timeout: 120_000 }", 2],
  ["x: 6 }, 40_000)", "x: 6 }, 180_000)", 1],
  ["{ timeout: 10_000 }", "{ timeout: 120_000 }", 1],
  // --- the cut-off ---
  ["  await page.goto(`/plan/${configId}`);\n", [
    "  if (person.id === GRAHAM.id) {",
    "    await page.routeWebSocket(/\\/ws\\/configurations\\//u, (ws) => {",
    "      const server = ws.connectToServer();",
    "      layoutSockets.set(page, async () => { await server.close(); await ws.close(); });",
    "    });",
    "  }",
    "  await page.goto(`/plan/${configId}`);",
    "",
  ].join("\n"), 1],
  ["async function openPlanner(", "const layoutSockets = new Map<Page, () => Promise<void>>();\n\nasync function openPlanner(", 1],
  ['    await expect(graham.getByTestId("layout-live-layer")).toContainText("Reconnecting to the room"',
    '    const drop = layoutSockets.get(graham);\n    if (drop === undefined) throw new Error("the second person\'s layout socket was never routed");\n    await drop();\n'
    + '    await expect(graham.getByTestId("layout-live-layer")).toContainText("Reconnecting to the room"', 1],
];
for (const [old, longer, times] of changes) {
  const found = text.split(old).length - 1;
  if (found !== times) {
    console.log(`longer-waits: "${old}" stands ${String(found)} times in the spec, not ${String(times)}: no copy written`);
    process.exit(1);
  }
  text = text.replaceAll(old, longer);
}
writeFileSync(to, text);
console.log(`longer-waits: ${String(changes.length)} places changed: longer waits, and a real cut-off`);
