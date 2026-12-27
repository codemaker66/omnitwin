import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { annasPlan, documentOf, moved, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { acted, serverWith, type ServerState } from "../../model/protocol/server.js";
import { Session, START, type Tab } from "../../model/protocol/session.js";
import { replayed, traceOf, type SaveTraceV1 } from "../../model/protocol/trace.js";

// The sessions whose requests the API's own suite sends to the real route. `pnpm traces:export <folder>` writes them.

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
  { name: "notes taken out, and then the work", start: serverWith([planOf(documentOf(piece(1, { notes: "Allergy" }), piece(2)))]), run: async (session, tab) => {
    await tab.change(worded(2, { label: "By the door" }));
    session.act(pass);
    await session.pass(5000);
    await tab.press("reload");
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

describe("a session's requests, as a file", () => {
  it.each(SESSIONS)("$name: the same requests give the same answers from the start", async (one) => {
    const trace = await traced(one);
    expect(trace.steps.filter((step) => "request" in step && step.request.what === "save").length).toBeGreaterThan(0);
    const read = JSON.parse(JSON.stringify(trace)) as SaveTraceV1;
    const now = new Date(START).toISOString();
    expect(replayed(read, one.start, now, (server, act) => acted(server, act, now))).toEqual([]);
    const folder = process.env["BRIDGE_TRACES_TO"];
    if (folder === undefined || folder === "") return;
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${one.name.toLowerCase().replaceAll(/[^a-z]+/gu, "-")}.json`), `${JSON.stringify(trace, null, 1)}\n`);
  });
});
