import { describe, expect, it } from "vitest";
import { LOADER_FILE } from "./module-state-inventory.js";
import {
  buildSendInventory, formatSendPaths, scanReferences, scanSendSites, sendPathProblems, siteKey,
} from "./send-path-inventory.js";
import { CALL_PATHS, EXTERNAL_WRITERS, SEND_PATHS, SERVER_WRITE_MOVES, UNREPRODUCED, type CallPath, type SendPath } from "./send-paths.js";

// ---------------------------------------------------------------------------
// The send-path inventory over a small made-up planner, so that each way it fails
// is shown to fail: a send nobody mapped, a map for a send that has gone, a way into
// the layout save nobody mapped, and a map that contradicts itself.
// ---------------------------------------------------------------------------

const LOADER = [
  "export async function loadPlannerPage() {",
  '  return { store: await import("../../../stores/store.js") };',
  "}",
].join("\n");

const FILES: Readonly<Record<string, string>> = {
  [LOADER_FILE]: LOADER,
  "pages/EditorPage.tsx": 'import { saveToServer } from "../stores/store.js";\nexport function Page() { return () => saveToServer(); }',
  "pages/PlannerLabPage.tsx": "export const lab = 1;",
  "stores/store.ts": [
    'import { saveBatch } from "../api/configs.js";',
    "export async function saveDocument() { await saveBatch(); }",
    "export function saveToServer() { return saveDocument(); }",
  ].join("\n"),
  "api/client.ts": "export const api = { get: () => 1, post: () => 1 };",
  "api/configs.ts": [
    'import { api } from "./client.js";',
    'export function saveBatch() { return api.post("/c/objects/batch", {}); }',
    'export function readOne() { return api.get("/c"); }',
    'export async function ping() { await fetch("/x", { method: "POST" }); await fetch("/y"); await fetch("/z", { method: "GET" }); }',
  ].join("\n"),
  "lib/live.ts": 'export function hello(socket: { send(data: string): void }) { socket.send("x"); }',
};

const withLive = (files: Readonly<Record<string, string>>): Readonly<Record<string, string>> => ({
  ...files,
  "stores/store.ts": `import { hello } from "../lib/live.js";\n${FILES["stores/store.ts"] ?? ""}\nexport const wave = hello;`,
});

const reader = (files: Readonly<Record<string, string>>): ((file: string) => string | undefined) => (file) => files[file];

const MOVE = "change";
const PATHS: readonly SendPath[] = [
  { site: "api/configs.ts :: saveBatch :: api post", kind: "layout-rows", moves: [MOVE], reason: "the save" },
  { site: "api/configs.ts :: ping :: fetch post", kind: "other-record", moves: [], reason: "a ping" },
  { site: "lib/live.ts :: hello :: socket frame", kind: "live-room", moves: [], reason: "a hello" },
];
const CALLS: readonly CallPath[] = [
  { name: "saveBatch", file: "stores/store.ts", fn: "saveDocument", moves: [MOVE], reason: "the one place" },
  { name: "saveDocument", file: "stores/store.ts", fn: "saveToServer", moves: [MOVE], reason: "autosave" },
  { name: "saveToServer", file: "pages/EditorPage.tsx", fn: "Page", moves: [MOVE], reason: "a press" },
];

describe("the places in a module that send", () => {
  it("are each call of a write of the API client, of a fetch that is not a read, and of a socket's send", () => {
    const sites = scanSendSites("api/configs.ts", FILES["api/configs.ts"] ?? "");
    expect(sites.map(siteKey)).toEqual(["api/configs.ts :: saveBatch :: api post", "api/configs.ts :: ping :: fetch post"]);
    expect(sites[0]?.routes).toEqual(['"/c/objects/batch"']);
    expect(scanSendSites("lib/live.ts", FILES["lib/live.ts"] ?? "").map(siteKey)).toEqual(["lib/live.ts :: hello :: socket frame"]);
  });

  it("are not a read: the client's get, a fetch with no method, or one that names a read", () => {
    const source = 'import { api } from "./client.js";\nexport const a = () => api.get("/c");\nexport const b = () => fetch("/y");\nexport const c = () => fetch("/z", { method: "GET" });';
    expect(scanSendSites("api/reads.ts", source)).toEqual([]);
  });

  it("are the fetch that names its method only at run time, one through window, and a request made by hand", () => {
    const source = [
      "export const a = (init: RequestInit) => fetch('/a', init);",
      "export const b = () => window.fetch('/b', { method: 'DELETE' });",
      "export const c = () => new XMLHttpRequest();",
      "export const d = () => navigator.sendBeacon('/d', 'x');",
      "export const e = (options: object) => fetch('/e', { ...options });",
    ].join("\n");
    expect(scanSendSites("lib/odd.ts", source).map(siteKey)).toEqual([
      "lib/odd.ts :: a :: fetch dynamic", "lib/odd.ts :: b :: fetch delete", "lib/odd.ts :: c :: fetch dynamic",
      "lib/odd.ts :: d :: beacon beacon", "lib/odd.ts :: e :: fetch dynamic",
    ]);
  });

  it("are the API client held other than by a call of its methods, in a module that imports it", () => {
    const aliased = 'import { api } from "./client.js";\nexport const post = () => { const { post: send } = api; return send("/x"); };';
    expect(scanSendSites("lib/aliased.ts", aliased).map(siteKey)).toEqual(["lib/aliased.ts :: post :: api alias"]);
    const unrelated = "export function f() { const api = 'WebGL'; return api === 'WebGL'; }";
    expect(scanSendSites("lib/unrelated.ts", unrelated)).toEqual([]);
  });

  it("are told by the nearest named function, whatever unnamed ones they stand in", () => {
    const source = 'import { api } from "./client.js";\nexport function outer() { return [1].map(() => api.post("/p", {})); }';
    expect(scanSendSites("lib/nested.ts", source).map(siteKey)).toEqual(["lib/nested.ts :: outer :: api post"]);
  });
});

describe("the ways into the layout save", () => {
  it("are each reference to one of its names that is not its declaration, by the function it stands in", () => {
    const names = new Set(["saveDocument", "saveBatch"]);
    expect(scanReferences("stores/store.ts", FILES["stores/store.ts"] ?? "", names)).toEqual([
      "saveBatch <- stores/store.ts :: saveDocument", "saveDocument <- stores/store.ts :: saveToServer",
    ]);
  });

  it("are not a property that declares the name, an interface member or a parameter", () => {
    const source = [
      "interface Store { readonly saveToServer: () => void }",
      "const store: Store = { saveToServer: () => undefined };",
      "export function use(saveToServer: () => void) { return store; }",
    ].join("\n");
    expect(scanReferences("stores/x.ts", source, new Set(["saveToServer"]))).toEqual([]);
  });
});

describe("the inventory of a planner's send paths", () => {
  const files = withLive(FILES);

  it("is clean when every send and every way into the layout save is mapped", () => {
    const inventory = buildSendInventory(reader(files), { paths: PATHS, callPaths: CALLS });
    expect(sendPathProblems(inventory)).toEqual([]);
    expect(inventory.sites.map(siteKey).sort()).toEqual(PATHS.map((path) => path.site).sort());
  });

  it("prints the moves, each send path with its move and reason, and each way in", () => {
    const printed = formatSendPaths(buildSendInventory(reader(files), { paths: PATHS, callPaths: CALLS }), PATHS, CALLS);
    expect(printed).toContain("the writer's moves: change, remove");
    expect(printed).toContain("layout-rows    api/configs.ts :: saveBatch :: api post -> change - the save");
    expect(printed).toContain("live-room      lib/live.ts :: hello :: socket frame -> none - a hello");
    expect(printed).toContain("way in         saveToServer <- pages/EditorPage.tsx :: Page -> change - a press");
  });

  it("fails on a send no entry maps", () => {
    const inventory = buildSendInventory(reader(files), { paths: PATHS.slice(0, 2), callPaths: CALLS });
    expect(sendPathProblems(inventory)).toEqual(['a send path no entry maps: lib/live.ts :: hello :: socket frame ("x")']);
  });

  it("fails on a send that is new to a module", () => {
    const grown = { ...files, "api/configs.ts": `${files["api/configs.ts"] ?? ""}\nexport const wipe = () => api.delete("/c");` };
    expect(sendPathProblems(buildSendInventory(reader(grown), { paths: PATHS, callPaths: CALLS }))).toEqual([
      'a send path no entry maps: api/configs.ts :: wipe :: api delete ("/c")',
    ]);
  });

  it("fails on an entry whose send has gone", () => {
    const gone: SendPath = { site: "api/configs.ts :: oldSave :: api post", kind: "other-record", moves: [], reason: "was a save" };
    expect(sendPathProblems(buildSendInventory(reader(files), { paths: [...PATHS, gone], callPaths: CALLS }))).toEqual([
      "mapped but not there: api/configs.ts :: oldSave :: api post",
    ]);
  });

  it("fails on a way into the layout save no entry maps, and on one that has gone", () => {
    const another = { ...files, "pages/PlannerLabPage.tsx": 'import { saveToServer } from "../stores/store.js";\nexport function Lab() { return saveToServer(); }' };
    expect(sendPathProblems(buildSendInventory(reader(another), { paths: PATHS, callPaths: CALLS }))).toEqual([
      "a way into the layout save no entry maps: saveToServer <- pages/PlannerLabPage.tsx :: Lab",
    ]);
    const gone: CallPath = { name: "saveDocument", file: "stores/store.ts", fn: "oldPath", moves: [MOVE], reason: "was a path" };
    expect(sendPathProblems(buildSendInventory(reader(files), { paths: PATHS, callPaths: [...CALLS, gone] }))).toEqual([
      "mapped but not there: saveDocument <- stores/store.ts :: oldPath",
    ]);
  });

  it("fails on a write of the layout's rows that names no move, and on a send that is not one and names a move", () => {
    const rows: SendPath = { site: "api/configs.ts :: saveBatch :: api post", kind: "layout-rows", moves: [], reason: "the save" };
    const other: SendPath = { site: "api/configs.ts :: ping :: fetch post", kind: "other-record", moves: [MOVE], reason: "a ping" };
    const problems = sendPathProblems(buildSendInventory(reader(files), { paths: [rows, other, PATHS[2] as SendPath], callPaths: CALLS }));
    expect(problems).toEqual([
      "api/configs.ts :: saveBatch :: api post: a write of the layout's rows names no move",
      "api/configs.ts :: ping :: fetch post: not a write of the layout's rows, and it names moves",
    ]);
  });

  it("fails on a move the alphabet does not have, on a way in with no move, and on an entry made twice", () => {
    const strange: SendPath = { site: "api/configs.ts :: saveBatch :: api post", kind: "layout-rows", moves: ["teleport"], reason: "the save" };
    const bare: CallPath = { name: "saveToServer", file: "pages/EditorPage.tsx", fn: "Page", moves: [], reason: "a press" };
    const problems = sendPathProblems(buildSendInventory(reader(files), {
      paths: [strange, PATHS[1] as SendPath, PATHS[2] as SendPath, PATHS[1] as SendPath], callPaths: [CALLS[0] as CallPath, CALLS[1] as CallPath, bare],
    }));
    expect(problems).toEqual([
      "api/configs.ts :: saveBatch :: api post: names a move the alphabet does not have: teleport",
      "saveToServer <- pages/EditorPage.tsx :: Page: reaches the layout save and names no move",
      "api/configs.ts :: ping :: fetch post: mapped twice",
    ]);
  });

  it("lets a way in that is outside the sweeps' pieces name no move", () => {
    const outside: CallPath = { name: "saveToServer", file: "pages/EditorPage.tsx", fn: "Page", moves: [], outside: true, reason: "notes" };
    const inventory = buildSendInventory(reader(files), { paths: PATHS, callPaths: [CALLS[0] as CallPath, CALLS[1] as CallPath, outside] });
    expect(sendPathProblems(inventory)).toEqual([]);
  });

  it("fails when the page loader names no module, and on an import that leads nowhere", () => {
    expect(sendPathProblems(buildSendInventory(reader({ ...files, [LOADER_FILE]: "export const nothing = 1;" }), { paths: PATHS, callPaths: CALLS }))[0])
      .toBe("the page loader of the stand-in names no module");
    const broken = { ...files, "stores/store.ts": `import { nothing } from "../api/nowhere.js";\n${files["stores/store.ts"] ?? ""}` };
    expect(sendPathProblems(buildSendInventory(reader(broken), { paths: PATHS, callPaths: CALLS }))).toEqual([
      "an import that resolves to no module: stores/store.ts -> ../api/nowhere.js",
    ]);
  });
});

describe("the committed map", () => {
  it("names each send path once, each with a reason, and a move only for a write of the layout's rows", () => {
    const sites = SEND_PATHS.map((path) => path.site);
    expect(new Set(sites).size).toBe(sites.length);
    for (const path of SEND_PATHS) {
      expect(path.reason.length).toBeGreaterThan(8);
      expect(path.moves.length > 0).toBe(path.kind === "layout-rows");
    }
  });

  it("maps only to moves the alphabet has, and says what each move is", () => {
    const known = new Set(SERVER_WRITE_MOVES.map((move) => move.id));
    expect(known.size).toBe(SERVER_WRITE_MOVES.length);
    for (const move of SERVER_WRITE_MOVES) expect(move.what.length).toBeGreaterThan(20);
    for (const path of [...SEND_PATHS, ...CALL_PATHS, ...EXTERNAL_WRITERS]) for (const move of path.moves) expect(known.has(move)).toBe(true);
  });

  it("names the moves the plan lacks, which the inventory needs: a table placed, and several tables in one revision", () => {
    expect(SERVER_WRITE_MOVES.filter((move) => !move.fromDesign).map((move) => move.id)).toEqual(["place", "batch"]);
  });

  it("gives each way into the layout save its moves, or says it is outside", () => {
    for (const path of CALL_PATHS) expect(path.moves.length > 0 || path.outside === true).toBe(true);
  });

  it("says what a real page or the server can write that no move reproduces", () => {
    expect(UNREPRODUCED.length).toBeGreaterThanOrEqual(4);
    for (const one of UNREPRODUCED) {
      expect(one.what.length).toBeGreaterThan(20);
      expect(one.leaves.length).toBeGreaterThan(10);
    }
  });
});
