import { afterEach, describe, expect, it } from "vitest";
import { claimStack, runJourneysStack } from "../scripts/journeys-stack.js";
import { CARD_STAND_IN_KEY, JOURNEYS_CONTROL_ORIGIN, JOURNEYS_DATABASE_TARGET, JOURNEYS_DATABASE_VARIABLE } from "../scripts/journeys-stack-target.js";

// ---------------------------------------------------------------------------
// One journeys' stack at a time (scripts/journeys-stack.ts). A stack empties
// its database as it starts, so a second one started beside a running one
// must be refused before it changes anything; and a stack tells the journeys
// it is ready only when it serves them, never while it checks itself.
//
// None of this reaches a database: the refusals come before any connection.
// ---------------------------------------------------------------------------

const held: { close: () => Promise<void> }[] = [];

afterEach(async () => {
  for (const one of held.splice(0)) await one.close();
});

describe("the journeys' stack: one at a time", () => {
  it("a second claim is refused while the first stack holds its control port, and allowed once it is let go", async () => {
    const first = await claimStack();
    held.push(first);
    await expect(claimStack()).rejects.toThrow("Another journeys' stack, or another program, holds http://127.0.0.1:3184");
    await held.splice(0)[0]?.close();
    const again = await claimStack();
    held.push(again);
  });

  it("a stack started beside a running one stops before it adopts its environment or touches a database", async () => {
    held.push(await claimStack());
    const before = { ...process.env };
    process.env[JOURNEYS_DATABASE_VARIABLE] = JOURNEYS_DATABASE_TARGET;
    try {
      await expect(runJourneysStack(["--check"])).rejects.toThrow("Another journeys' stack, or another program, holds");
      // The stack's environment would have replaced this process's whole environment, this variable with it.
      expect(process.env[JOURNEYS_DATABASE_VARIABLE]).toBe(JOURNEYS_DATABASE_TARGET);
      expect(process.env["NODE_ENV"]).toBe(before["NODE_ENV"]);
      expect(process.env["DATABASE_URL"]).toBe(before["DATABASE_URL"]);
    } finally {
      if (before[JOURNEYS_DATABASE_VARIABLE] === undefined) Reflect.deleteProperty(process.env, JOURNEYS_DATABASE_VARIABLE);
      else process.env[JOURNEYS_DATABASE_VARIABLE] = before[JOURNEYS_DATABASE_VARIABLE];
    }
  });

  it("a stack refuses a stray argument before it claims anything", async () => {
    await expect(runJourneysStack(["--check", "dotenv_config_path=/home/someone/.env"])).rejects.toThrow("takes no argument but --check");
    const claimed = await claimStack();
    held.push(claimed);
  });
});

describe("the journeys' stack: ready only when it serves", () => {
  it("a claimed stack tells the journeys it is not ready, and hands out no manifest, until it serves", async () => {
    held.push(await claimStack());
    const ready = await fetch(`${JOURNEYS_CONTROL_ORIGIN}/journeys/ready`);
    expect(ready.status).toBe(503);
    expect(await ready.json()).toEqual({ ready: false });
    const manifest = await fetch(`${JOURNEYS_CONTROL_ORIGIN}/journeys/manifest`);
    expect(manifest.status).toBe(503);
  });

  it("the same port answers for the card provider, to its own key and to no other", async () => {
    held.push(await claimStack());
    const ask = (key: string): Promise<Response> =>
      fetch(`${JOURNEYS_CONTROL_ORIGIN}/v1/checkout/sessions/cs_test_none`, { headers: { authorization: `Bearer ${key}` } });
    expect((await ask("another-key")).status).toBe(401);
    expect((await ask(CARD_STAND_IN_KEY)).status).toBe(404);
  });
});
