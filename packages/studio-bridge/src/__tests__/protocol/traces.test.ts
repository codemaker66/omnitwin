import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { annasPlan, documentOf, moved, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { acted, serverWith, type ServerState } from "../../model/protocol/server.js";
import { Session, START, type Tab } from "../../model/protocol/session.js";
import { replayed, startOf, traceOf, written, type SaveTraceV1 } from "../../model/protocol/trace.js";
import { walked } from "../../model/protocol/walk.js";

// The sessions whose requests the API's own suite sends to the real route. `pnpm traces:export <folder>` writes them, and
// each release of the bridge keeps its own in packages/types, where the made-up platform here and the real one there are
// held to the same answers.
const KEPT = fileURLToPath(new URL("../../../../types/src/__tests__/plan-vectors/save-traces/", import.meta.url));
const NOW = new Date(START).toISOString();
const again = (trace: SaveTraceV1): readonly string[] => replayed(trace, startOf(trace), NOW, (server, act) => acted(server, act, NOW));

/** Made-up sessions, by number, that between them meet every kind of answer. The older planner's plans come with their taking over. */
const CHOSEN = [862, 616, 246, 882, 54, 98, 1242, 591, 1218, 178, 954, 154, 1316, 702, 1318, 1232, 664, 1452, 1212, 402, 502, 56, 104, 203, 994, 1362, 558, 858, 532, 1438, 274, 1427, 1734, 1786];
/** Or the first so many of them, for a longer run: BRIDGE_TRACES=2000. */
const COUNT = Number(process.env["BRIDGE_TRACES"] ?? 0);
const NUMBERS = COUNT > 0 ? Array.from({ length: COUNT }, (_, n) => n + 1).filter((seed) => seed % 5 !== 0) : CHOSEN;

const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;
const pass = { type: "retention-pass", planId: PLAN } as const;
const loses = async (session: Session): Promise<void> => {
  const [sending] = session.wire;
  if (sending === undefined) return;
  session.arrive(sending);
  const back = session.wire.find((one) => one.answered === sending.answered);
  if (back !== undefined) session.lose(back);
  await session.settle();
};

const SESSIONS: readonly { readonly name: string; readonly start: ServerState; readonly run: (session: Session, tab: Tab) => Promise<void> }[] = [
  { name: "an edit saved", start: annasPlan(), run: async (session, tab) => { await tab.change(moved(3)); await session.pass(5000); } },
  { name: "a lost answer, repeated", start: annasPlan(), run: async (session, tab) => {
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await loses(session);
    session.answers = true;
    await session.pass(5000);
  } },
  { name: "a lost answer, the page closed and the change undone", start: annasPlan(), run: async (session, tab) => {
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await tab.undo();
    await loses(session);
    session.answers = true;
    await tab.reopen();
    await session.pass(10_000);
  } },
  { name: "a clash, and Keep mine", start: annasPlan(), run: async (session, tab) => {
    session.act(colleague);
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("mine");
    await session.pass(5000);
  } },
  { name: "the very same change, which a colleague saved first", start: annasPlan(), run: async (session, tab) => {
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(3)(documentOf(piece(1), piece(2))) });
    await tab.change(moved(3));
    await session.pass(5000);
    session.act(colleague);
    await tab.change(moved(4));
    await session.pass(5000);
  } },
  { name: "notes taken out, and then the work", start: serverWith([planOf(documentOf(piece(1, { notes: "Allergy" }), piece(2)))]), run: async (session, tab) => {
    await tab.change(worded(2, { label: "By the door" }));
    session.act(pass);
    await session.pass(5000);
    await tab.press("reload");
    await session.pass(5000);
  } },
  { name: "a name and an address side by side, erased as one", start: annasPlan(), run: async (session, tab) => {
    await tab.change(worded(1, { label: "Table of Mary Smith, mary.smith@example.test" }));
    await session.pass(5000);
    session.act({ type: "erasure", planId: PLAN, name: ["Mary Smith", "mary.smith@example.test"] });
    await tab.change(moved(3, 1));
    await session.pass(61_000);
    await tab.press("reload");
    await session.pass(5000);
    await tab.change(moved(4, 1));
    await session.pass(5000);
  } },
  { name: "sent to the venue while a change was unsent", start: annasPlan(), run: async (session, tab) => {
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(5000);
  } },
];

async function traced({ name, start, run }: (typeof SESSIONS)[number]): Promise<SaveTraceV1> {
  const session = new Session(start);
  await run(session, await session.open(PLAN));
  return traceOf(name, start, session.steps);
}

function keep(trace: SaveTraceV1): void {
  const folder = process.env["BRIDGE_TRACES_TO"];
  if (folder === undefined || folder === "") return;
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${trace.name.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-")}.json`), written(trace));
}

describe("a session's requests, as a file", () => {
  it.each(SESSIONS)("$name: the same requests give the same answers from the start", async (one) => {
    const trace = await traced(one);
    expect(trace.steps.filter((step) => "request" in step && step.request.what === "save").length).toBeGreaterThan(0);
    expect(again(JSON.parse(written(trace)) as SaveTraceV1)).toEqual([]);
    keep(trace);
  });

  it("and so do made-up ones, of every kind of answer", async () => {
    const wrong: string[] = [];
    for (const seed of NUMBERS) {
      const trace = (await walked(seed)).trace();
      wrong.push(...again(JSON.parse(written(trace)) as SaveTraceV1).map((one) => `${String(seed)}: ${one}`));
      keep(trace);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  }, 1_200_000);

  it("the platform made up here answers as it did, whatever a released bridge asked it", () => {
    const files = readdirSync(KEPT, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".json"));
    expect(files.length).toBeGreaterThan(30);
    expect(files.flatMap((name) => again(JSON.parse(readFileSync(join(KEPT, name), "utf8")) as SaveTraceV1).map((one) => `${name}: ${one}`)).slice(0, 5)).toEqual([]);
  });
});
