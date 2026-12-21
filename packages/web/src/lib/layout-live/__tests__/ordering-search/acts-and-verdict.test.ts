import { describe, expect, it } from "vitest";
import {
  ActsRecord, MAX_SETTLE_ROUNDS, NOBODYS, judge, recordOf, removalGaveWay, screenValue, settle,
  type Act, type Delivery, type PageEnding, type Screen, type SettleHost, type StoredRevision, type WorldRecord,
} from "./acts-and-verdict.js";

// ---------------------------------------------------------------------------
// The verdict over plain data. Every rule is shown by a case that ends the
// other way when the rule is taken out.
// ---------------------------------------------------------------------------

const act = (person: string, table: string, value: string | null, index: number, heldRevision = 1, sentAt: number | null = null): Act => ({
  person, table, value, index, heldRevision, sentAt,
});

const revision = (at: number, tables: Readonly<Record<string, readonly string[]>>): StoredRevision => ({ revision: at, tables });

const settled = (person: string): PageEnding => ({ person, dirty: false, asked: false, heldRevision: 5, storedRevision: 5 });

function world(parts: Partial<WorldRecord>): WorldRecord {
  return { endings: {}, acts: [], deliveries: [], stored: [], originals: {}, pages: [settled("A"), settled("B")], ...parts };
}

describe("a table stored twice", () => {
  const acts = [act("A", "T", "v", 1)];

  it("is lost when the head stores it twice and master once", () => {
    const verdict = judge(world({ endings: { T: ["v", "v"] }, acts }), world({ endings: { T: ["v"] }, acts }));
    expect(verdict.losses.map((loss) => loss.class)).toEqual(["stored-twice"]);
    expect(verdict.losses[0]?.table).toBe("T");
  });

  it("is an older defect when master stores it twice too, and no loss", () => {
    const verdict = judge(world({ endings: { T: ["v", "v"] }, acts }), world({ endings: { T: ["v", "v"] }, acts }));
    expect(verdict.losses).toEqual([]);
    expect(verdict.sharedOlder).toEqual(["T"]);
  });

  it("is better on the head when only master stores it twice", () => {
    const verdict = judge(world({ endings: { T: ["v"] }, acts }), world({ endings: { T: ["v", "v"] }, acts }));
    expect(verdict.losses).toEqual([]);
    expect(verdict.headBetter).toEqual(["T"]);
  });
});

describe("a table that is nobody's", () => {
  const acts = [act("A", "T", "y", 3)];

  it("is lost when the head ends it as no act left it and master ends it as an act did", () => {
    const verdict = judge(world({ endings: { T: ["x"] }, acts }), world({ endings: { T: ["y"] }, acts }));
    expect(verdict.losses.map((loss) => loss.class)).toEqual(["nobodys"]);
  });

  it("is lost when the head ends it nobody's and master ends it as it opened", () => {
    const opened = { originals: { T: "o" } };
    const verdict = judge(world({ endings: { T: ["x"] }, acts, ...opened }), world({ endings: { T: ["o"] }, acts: [], ...opened }));
    expect(verdict.losses.map((loss) => loss.class)).toEqual(["nobodys"]);
  });

  it("is an older defect when both end it nobody's", () => {
    const verdict = judge(world({ endings: { T: ["x"] }, acts }), world({ endings: { T: ["z"] }, acts }));
    expect(verdict.losses).toEqual([]);
    expect(verdict.sharedOlder).toEqual(["T"]);
  });

  it("is better on the head when only master ends it nobody's", () => {
    const verdict = judge(world({ endings: { T: ["y"] }, acts }), world({ endings: { T: ["x"] }, acts }));
    expect(verdict.losses).toEqual([]);
    expect(verdict.headBetter).toEqual(["T"]);
  });
});

describe("where a table stands in the record of acts", () => {
  it("is the latest act that left it as it ends", () => {
    const record = world({ endings: { T: ["v"] }, acts: [act("A", "T", "v", 2), act("B", "T", "w", 4), act("B", "T", "v", 6)] });
    expect(recordOf(record, "T")).toBe(6);
  });

  it("is 0 for a table nobody acted on that is as it opened", () => {
    expect(recordOf(world({ endings: { T: ["o"] }, originals: { T: "o" } }), "T")).toBe(0);
  });

  it("is nobody's for a table nobody acted on that is not as it opened, and for one that has gone", () => {
    expect(recordOf(world({ endings: { T: ["x"] }, originals: { T: "o" } }), "T")).toBe(NOBODYS);
    expect(recordOf(world({ endings: { T: [] }, originals: { T: "o" } }), "T")).toBe(NOBODYS);
  });

  it("is nobody's for a table that is stored twice, and for one whose acts left it some other way", () => {
    expect(recordOf(world({ endings: { T: ["v", "v"] }, acts: [act("A", "T", "v", 1)] }), "T")).toBe(NOBODYS);
    expect(recordOf(world({ endings: { T: ["o"] }, originals: { T: "o" }, acts: [act("A", "T", "v", 1)] }), "T")).toBe(NOBODYS);
  });

  it("counts a table taken away as an act that left it gone", () => {
    expect(recordOf(world({ endings: { T: [] }, acts: [act("A", "T", null, 2)] }), "T")).toBe(2);
  });
});

describe("a table older than master's", () => {
  it("is lost when the head ends on a removal that master's later put-back overtook", () => {
    const acts = [act("A", "T", null, 2), act("C", "T", "v", 5)];
    const verdict = judge(world({ endings: { T: [] }, acts }), world({ endings: { T: ["v"] }, acts }));
    expect(verdict.losses.map((loss) => loss.class)).toEqual(["older-than-master"]);
  });

  it("is only told when both keep a person's act and the acts differ", () => {
    const acts = [act("A", "T", "x", 2), act("C", "T", "y", 5)];
    const verdict = judge(world({ endings: { T: ["x"] }, acts }), world({ endings: { T: ["y"] }, acts }));
    expect(verdict.losses).toEqual([]);
    expect(verdict.swapped).toEqual(["T"]);
  });

  it("is better on the head when the head ends on the later act", () => {
    const acts = [act("C", "T", "v", 2), act("A", "T", null, 5)];
    const verdict = judge(world({ endings: { T: [] }, acts }), world({ endings: { T: ["v"] }, acts }));
    expect(verdict.losses).toEqual([]);
    expect(verdict.headBetter).toEqual(["T"]);
  });

  it("is nothing when both end the same", () => {
    const acts = [act("A", "T", null, 2)];
    const verdict = judge(world({ endings: { T: [] }, acts }), world({ endings: { T: [] }, acts }));
    expect(verdict).toMatchObject({ losses: [], gaveWay: [], swapped: [], headBetter: [], sharedOlder: [] });
  });
});

describe("a page that does not come to rest", () => {
  const dirty: PageEnding = { person: "A", dirty: true, asked: false, heldRevision: 5, storedRevision: 5 };

  it("is lost when the head's page is left with work unsent and master's is not", () => {
    const verdict = judge(world({ pages: [dirty, settled("B")] }), world({}));
    expect(verdict.losses).toMatchObject([{ class: "unsettled", person: "A", table: null }]);
    expect(verdict.absolute).toEqual(["page A unsettled"]);
  });

  it("is lost when it is asked, or holds another revision than the stored one", () => {
    const asked: PageEnding = { person: "A", dirty: false, asked: true, heldRevision: 5, storedRevision: 5 };
    const behind: PageEnding = { person: "A", dirty: false, asked: false, heldRevision: 4, storedRevision: 5 };
    expect(judge(world({ pages: [asked, settled("B")] }), world({})).losses.map((loss) => loss.class)).toEqual(["unsettled"]);
    expect(judge(world({ pages: [behind, settled("B")] }), world({})).losses.map((loss) => loss.class)).toEqual(["unsettled"]);
  });

  it("is an older defect when master's page is left so too, and the head's own check still names it", () => {
    const verdict = judge(world({ pages: [dirty, settled("B")] }), world({ pages: [dirty, settled("B")] }));
    expect(verdict.losses).toEqual([]);
    expect(verdict.absolute).toEqual(["page A unsettled"]);
  });
});

describe("what the head is held to with no master beside it", () => {
  it("names a save that named a row twice, a stray row and an error nobody planned", () => {
    const verdict = judge(world({}), world({}), { namedTwice: 2, strays: 1, unplanned: ["save failed: Gone"] });
    expect(verdict.absolute).toEqual(["a save named a row twice (2)", "a stray row (1)", "an error the stand-in did not plan: save failed: Gone"]);
    expect(verdict.losses).toEqual([]);
  });
});

describe("a removal that gives way to a colleague's later change", () => {
  // The colleague changes the table at revision 3 (move 3). A, who has read only revision 1, takes it away at move 4 and
  // sends the removal at move 5. The head keeps the colleague's change; master keeps the removal.
  const stored = [revision(1, { T: ["o"] }), revision(2, { T: ["o"] }), revision(3, { T: ["c"] })];
  const acts = [act("C", "T", "c", 3, 2), act("A", "T", null, 4, 1, 5)];
  const kept = (deliveries: readonly Delivery[] = [], extra: Partial<WorldRecord> = {}): readonly [WorldRecord, WorldRecord] => [
    world({ endings: { T: ["c"] }, acts, stored, deliveries, originals: { T: "o" }, ...extra }),
    world({ endings: { T: [] }, acts, stored: [], originals: { T: "o" } }),
  ];

  it("is excused when the remover had not been delivered the change", () => {
    const [head, master] = kept();
    const verdict = judge(head, master);
    expect(verdict.losses).toEqual([]);
    expect(verdict.gaveWay).toMatchObject([{ table: "T", person: "A", changeRevision: 3 }]);
  });

  it("is a loss when the remover had been delivered the change by a read before it sent the removal", () => {
    const [head, master] = kept([{ person: "A", revision: 3, index: 4, kind: "read" }]);
    const verdict = judge(head, master);
    expect(verdict.gaveWay).toEqual([]);
    expect(verdict.losses.map((loss) => loss.class)).toEqual(["older-than-master"]);
  });

  it("is a loss when the remover had been delivered it as the answer to its own save", () => {
    const [head, master] = kept([{ person: "A", revision: 4, index: 5, kind: "answer" }], { stored: [...stored, revision(4, { T: ["c"] })] });
    expect(judge(head, master).losses.map((loss) => loss.class)).toEqual(["older-than-master"]);
  });

  it("is excused when the change reached the remover only after the removal was sent", () => {
    const [head, master] = kept([{ person: "A", revision: 3, index: 6, kind: "read" }]);
    expect(judge(head, master).gaveWay).toHaveLength(1);
  });

  it("is excused when what the remover was delivered is older than the change", () => {
    const [head, master] = kept([{ person: "A", revision: 2, index: 4, kind: "read" }]);
    expect(judge(head, master).gaveWay).toHaveLength(1);
  });

  it("is not helped by a delivery to someone else", () => {
    const [head, master] = kept([{ person: "B", revision: 3, index: 4, kind: "read" }]);
    expect(judge(head, master).gaveWay).toHaveLength(1);
  });

  it("is told from the move of the act when no save has carried it", () => {
    const unsent = [act("C", "T", "c", 3, 2), act("A", "T", null, 4, 1, null)];
    const head = (index: number): WorldRecord => world({
      endings: { T: ["c"] }, acts: unsent, stored, originals: { T: "o" }, deliveries: [{ person: "A", revision: 3, index, kind: "read" }],
    });
    const master = world({ endings: { T: [] }, acts: unsent, originals: { T: "o" } });
    expect(judge(head(4), master).gaveWay).toEqual([]);
    expect(judge(head(5), master).gaveWay).toHaveLength(1);
  });

  it("is a loss when the change was no change: the remover's page already held the table as the head keeps it", () => {
    const held = [revision(1, { T: ["c"] }), revision(2, { T: ["c"] }), revision(3, { T: ["c"] })];
    const [head, master] = kept([], { stored: held });
    const verdict = judge(head, master);
    expect(verdict.gaveWay).toEqual([]);
    expect(verdict.losses.map((loss) => loss.class)).toEqual(["older-than-master"]);
  });

  it("is a loss when no stored revision after the remover's read holds the table as the head keeps it", () => {
    const [head, master] = kept([], { stored: [revision(1, { T: ["o"] }), revision(2, { T: ["o"] })] });
    expect(judge(head, master).losses.map((loss) => loss.class)).toEqual(["older-than-master"]);
  });

  it("is not excused for a head that removed where master kept the change", () => {
    const [head, master] = kept();
    const verdict = judge(master, head);
    expect(verdict.gaveWay).toEqual([]);
  });

  it("names why it is not excused", () => {
    const [head, master] = kept([{ person: "A", revision: 3, index: 4, kind: "read" }]);
    expect(removalGaveWay(head, master, "T")).toMatchObject({ excused: false, person: "A", changeRevision: 3 });
    expect(removalGaveWay(head, master, "T").why).toContain("before it sent the removal");
    expect(removalGaveWay(world({ endings: { T: [] } }), master, "T").excused).toBe(false);
    expect(removalGaveWay(head, world({ endings: { T: ["c"] } }), "T").excused).toBe(false);
    expect(removalGaveWay(head, world({ endings: { T: [] } }), "T").excused).toBe(false);
  });
});

describe("the record of acts", () => {
  const screen = (entries: readonly (readonly [string, readonly string[]])[]): Screen => new Map(entries);

  it("notes an act on each table whose value changed, and none on a table that did not", () => {
    const record = new ActsRecord();
    record.moved("A", screen([["T", ["a"]], ["U", ["b"]]]), screen([["T", ["c"]], ["U", ["b"]]]), 2, 7);
    expect(record.list()).toEqual([{ person: "A", table: "T", value: "c", index: 2, heldRevision: 7, sentAt: null }]);
  });

  it("notes a table taken away as an act that left none, and a table that appears as one that left its value", () => {
    const record = new ActsRecord();
    record.moved("A", screen([["T", ["a"]]]), screen([]), 2, 1);
    record.moved("A", screen([]), screen([["V", ["n"]]]), 3, 1);
    expect(record.list().map((one) => [one.table, one.value])).toEqual([["T", null], ["V", "n"]]);
  });

  it("notes Keep mine as an act on every table of the screen", () => {
    const record = new ActsRecord();
    record.keptMine("A", screen([["T", ["a"]], ["U", ["b"]]]), 4, 2);
    expect(record.list().map((one) => [one.table, one.value, one.index])).toEqual([["T", "a", 4], ["U", "b", 4]]);
  });

  it("gives up a person's acts that no save stored, and nobody else's", () => {
    const record = new ActsRecord();
    record.moved("A", screen([]), screen([["T", ["a"]]]), 1, 1);
    record.moved("A", screen([]), screen([["U", ["b"]]]), 2, 1);
    record.moved("B", screen([]), screen([["V", ["c"]]]), 3, 1);
    record.gaveUp("A", (one) => one.table === "T");
    expect(record.list().map((one) => one.table)).toEqual(["T", "V"]);
  });

  it("marks the acts a save carries by the move that sent it, only the first time", () => {
    const record = new ActsRecord();
    record.moved("A", screen([]), screen([["T", ["a"]]]), 1, 1);
    record.sent("A", 2);
    record.moved("A", screen([["T", ["a"]]]), screen([["T", ["b"]]]), 3, 1);
    record.sent("A", 4);
    record.sent("B", 5);
    expect(record.list().map((one) => one.sentAt)).toEqual([2, 4]);
  });

  it("tells a table shown twice as such", () => {
    expect(screenValue(["b", "a"])).toBe("twice a + b");
    expect(screenValue([])).toBeNull();
    expect(screenValue(undefined)).toBeNull();
  });
});

describe("the settle policy", () => {
  function host(parts: { requests?: number; asked?: string[]; dirty?: string[]; endless?: boolean } = {}): SettleHost & { readonly calls: string[] } {
    const state = { requests: parts.requests ?? 0, asked: [...(parts.asked ?? [])], dirty: [...(parts.dirty ?? [])] };
    const calls: string[] = [];
    return {
      calls,
      releaseRequests: (order) => {
        calls.push(`release ${order}`);
        const held = state.requests;
        state.requests = 0;
        return parts.endless === true ? 1 : held;
      },
      bringLinksUp: () => 0,
      releaseReads: () => 0,
      askedPages: () => state.asked.splice(0),
      answer: (person, choice) => { calls.push(`${person} ${choice}`); },
      dirtyIdlePages: () => state.dirty.splice(0),
      send: (person) => { calls.push(`${person} sends`); state.requests += 1; },
    };
  }

  it("answers what is asked, sends what is dirty and answers what that sent, until nothing moves", () => {
    const rig = host({ requests: 1, asked: ["A"], dirty: ["B"] });
    const result = settle(rig, "keep-mine");
    expect(result).toEqual({ rounds: 2, rested: true });
    expect(rig.calls).toContain("A keep-mine");
    expect(rig.calls).toContain("B sends");
  });

  it("passes the choice and the order of answering on", () => {
    const rig = host({ asked: ["A"], requests: 2 });
    settle(rig, "show-theirs", "newest-first");
    expect(rig.calls).toContain("A show-theirs");
    expect(rig.calls.filter((call) => call === "release newest-first").length).toBeGreaterThan(0);
    expect(rig.calls.filter((call) => call === "release oldest-first")).toEqual([]);
  });

  it("gives up after forty rounds and says it did not rest", () => {
    const result = settle(host({ endless: true }), "keep-mine");
    expect(result).toEqual({ rounds: MAX_SETTLE_ROUNDS, rested: false });
    expect(MAX_SETTLE_ROUNDS).toBe(40);
  });
});
