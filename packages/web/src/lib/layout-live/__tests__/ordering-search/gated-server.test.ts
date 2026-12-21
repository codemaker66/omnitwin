import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FIRST, SECOND, StandInServer, type SaveFate, type SaveRequest } from "../stand-in-layout.js";
import { FetchRouter, GATE_FATES, ReadGate, STAND_IN_FATE, SaveGate, UuidCounter, flushMicrotasks } from "./gated-server.js";

// ---------------------------------------------------------------------------
// The gates, the router and the counter of the rig, on their own: the stand-in is
// real, the planner is not. Each case ends the other way when its rule is taken out.
// ---------------------------------------------------------------------------

const request = (person = "A", expectedRevision = 2): SaveRequest => ({ person, expectedRevision, objects: [] });

describe("a gate on saves", () => {
  it("holds a save at the store until it is released, and then ends it as the fate says", async () => {
    const gate = new SaveGate();
    let ended: SaveFate | null = null;
    const waiting = gate.commit(request()).then((fate) => { ended = fate; });
    await flushMicrotasks();
    expect(ended).toBeNull();
    expect(gate.held().map((save) => save.id)).toEqual([1]);
    gate.release(1, "answer-lost");
    await waiting;
    expect(ended).toBe("dropped-after-commit");
    expect(gate.held()).toEqual([]);
  });

  it("gives each of the four fates the fate of the stand-in that reads it that way", async () => {
    expect(STAND_IN_FATE).toEqual({
      answer: "answered", "answer-lost": "dropped-after-commit", vanish: "dropped-before-commit", twice: "sent-twice-after-commit",
    });
    for (const fate of GATE_FATES) {
      const gate = new SaveGate();
      const waiting = gate.commit(request());
      gate.release(1, fate);
      expect(await waiting).toBe(STAND_IN_FATE[fate]);
    }
  });

  it("holds the answer as well, until it is delivered", async () => {
    const gate = new SaveGate();
    const sent = request();
    const committing = gate.commit(sent);
    gate.release(1, "answer");
    await committing;
    let delivered = false;
    const answering = gate.answer(sent).then(() => { delivered = true; });
    await flushMicrotasks();
    expect(delivered).toBe(false);
    expect(gate.awaiting().map((save) => save.id)).toEqual([1]);
    gate.deliver(1);
    await answering;
    expect(delivered).toBe(true);
    expect(gate.awaiting()).toEqual([]);
    expect(gate.arrived[0]).toMatchObject({ id: 1, phase: "ended", fate: "answer" });
  });

  it("remembers who sent each save, the revision it named and what it carried, in the order they came", () => {
    const gate = new SaveGate();
    void gate.commit(request("A", 2));
    void gate.commit({ person: "B", expectedRevision: 5, objects: [] });
    expect(gate.arrived.map((save) => [save.id, save.person, save.expectedRevision, save.phase])).toEqual([[1, "A", 2, "held"], [2, "B", 5, "held"]]);
  });

  it("lets the second save go before the first", async () => {
    const gate = new SaveGate();
    const first = gate.commit(request("A"));
    const second = gate.commit(request("B"));
    gate.release(2, "vanish");
    expect(await second).toBe("dropped-before-commit");
    expect(gate.held().map((save) => save.id)).toEqual([1]);
    gate.release(1, "answer");
    expect(await first).toBe("answered");
  });

  it("refuses to release a save twice, to deliver an answer that is not waiting, and to name a save that never came", () => {
    const gate = new SaveGate();
    void gate.commit(request());
    gate.release(1, "answer");
    expect(() => { gate.release(1, "answer"); }).toThrow(RangeError);
    expect(() => { gate.deliver(1); }).toThrow(RangeError);
    expect(() => { gate.release(9, "answer"); }).toThrow(/no save 9/u);
  });

  it("lets an answer through at once for a save that never came to it", async () => {
    await expect(new SaveGate().answer(request())).resolves.toBeUndefined();
  });
});

describe("a gate on the live client's read", () => {
  it("holds a read until it is served, as the copy was when it was issued", async () => {
    const server = new StandInServer();
    const gate = new ReadGate(server);
    let copy: unknown = null;
    void gate.fetch().then((read) => { copy = read; });
    server.colleagueMoves("c", FIRST, 5);
    await flushMicrotasks();
    expect(gate.holding).toBe(1);
    expect(copy).toBeNull();
    expect(gate.serve("issued")).toBe(true);
    await flushMicrotasks();
    const served = copy as { revision: number; notesIncluded: boolean; objects: { id: string; positionZ: string }[] };
    expect(served.revision).toBe(2);
    expect(served.notesIncluded).toBe(true);
    expect(served.objects.find((row) => row.id === FIRST)?.positionZ).toBe("1.000");
    expect(gate.holding).toBe(0);
  });

  it("serves the copy as the server is now when asked to", async () => {
    const server = new StandInServer();
    const gate = new ReadGate(server);
    let copy: unknown = null;
    void gate.fetch().then((read) => { copy = read; });
    server.colleagueMoves("c", FIRST, 5);
    gate.serve("now");
    await flushMicrotasks();
    const served = copy as { revision: number; objects: { id: string; positionZ: string }[] };
    expect(served.revision).toBe(3);
    expect(served.objects.find((row) => row.id === FIRST)?.positionZ).toBe("5.000");
  });

  it("serves the oldest read first, and says when there is none", async () => {
    const server = new StandInServer();
    const gate = new ReadGate(server);
    const order: string[] = [];
    void gate.fetch().then(() => { order.push("first"); });
    server.colleagueRemoves("c", SECOND);
    void gate.fetch().then((read) => { order.push(`second with ${String((read.objects ?? []).length)}`); });
    gate.serve("issued");
    await flushMicrotasks();
    expect(order).toEqual(["first"]);
    gate.serve("issued");
    await flushMicrotasks();
    expect(order).toEqual(["first", "second with 2"]);
    expect(gate.serve("now")).toBe(false);
  });
});

describe("one fetch for several stand-ins", () => {
  const instant = { commitMs: 0, answerMs: 0, announceMs: 0, readMs: 0 };
  const read = async (router: FetchRouter, token: string): Promise<number> => {
    const response = await router.fetch("http://stand-in.invalid/configurations/x", { headers: { Authorization: `Bearer ${token}` } });
    const body = (await response.json()) as { data: { revision: number } };
    return body.data.revision;
  };

  it("sends each request to the stand-in of the person whose token it carries", async () => {
    const one = new StandInServer({ timing: instant });
    const other = new StandInServer({ timing: instant });
    other.colleagueRemoves("c", FIRST);
    const router = new FetchRouter();
    router.route("planner-a", one);
    router.route("master-a", other);
    expect(await read(router, "planner-a")).toBe(2);
    expect(await read(router, "master-a")).toBe(3);
  });

  it("rejects, as a lost request does, when no stand-in answers the token", async () => {
    await expect(read(new FetchRouter(), "nobody")).rejects.toThrow(TypeError);
  });

  it("takes a request with no token to be a guest's", async () => {
    const router = new FetchRouter();
    router.route("guest", new StandInServer({ timing: instant }));
    const response = await router.fetch("http://stand-in.invalid/configurations/x");
    expect(response.status).toBe(200);
  });
});

describe("random ids made from a count", () => {
  it("are well-formed version 4 ids that the API's batch route takes, and each is its own", () => {
    const counter = new UuidCounter();
    const made = Array.from({ length: 20 }, () => counter.next());
    expect(new Set(made).size).toBe(20);
    expect(new Set(made.map((id) => id.slice(0, 8))).size).toBe(20);
    for (const id of made) expect(z.uuid().safeParse(id).success).toBe(true);
    expect(made[0]).toBe("00000001-0000-4000-8000-000000000000");
    expect(counter.count).toBe(20);
  });

  it("start again from the first when reset", () => {
    const counter = new UuidCounter();
    const first = counter.next();
    counter.next();
    counter.reset();
    expect(counter.next()).toBe(first);
  });

  it("stand in for the browser's random ids while installed, and give them back", () => {
    const counter = new UuidCounter();
    const restore = counter.install();
    expect(crypto.randomUUID()).toBe("00000001-0000-4000-8000-000000000000");
    expect(crypto.randomUUID()).toBe("00000002-0000-4000-8000-000000000000");
    restore();
    expect(crypto.randomUUID()).not.toMatch(/^0000000[0-9a-f]-0000-4000-8000-000000000000$/u);
  });
});
