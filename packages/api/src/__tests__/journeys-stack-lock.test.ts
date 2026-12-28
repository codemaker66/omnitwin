import { afterEach, describe, expect, it } from "vitest";
import { claimStack, runJourneysStack } from "../scripts/journeys-stack.js";
import { CARD_STAND_IN_KEY, JOURNEYS_CONTROL_ORIGIN, JOURNEYS_DATABASE_TARGET, JOURNEYS_DATABASE_VARIABLE } from "../scripts/journeys-stack-target.js";

// ---------------------------------------------------------------------------
// One journeys' stack at a time (scripts/journeys-stack.ts). A stack empties
// its database as it starts, so a second one started beside a running one
// must be refused before it changes anything; and a stack tells the journeys
// it is ready only when it serves them, never while it checks itself. The port
// it holds is also the stand-in mail provider, which answers a key it knows as
// the provider does.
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

describe("the journeys' stack: its stand-in mail provider", () => {
  const LETTER = { from: "Journey House <events@venue.test>", to: "isla.marchbank@example.test", subject: "Your enquiry", html: "<p>Dear Isla,</p>" };

  async function send(message: Readonly<Record<string, string>>, key?: string): Promise<{ readonly status: number; readonly body: unknown }> {
    const answered = await fetch(`${JOURNEYS_CONTROL_ORIGIN}/emails`, {
      method: "POST", headers: { "content-type": "application/json", ...(key === undefined ? {} : { "idempotency-key": key }) }, body: JSON.stringify(message),
    });
    return { status: answered.status, body: await answered.json() };
  }

  it("keeps a message with its words and its key, and hands it back to the journeys", async () => {
    const stack = await claimStack();
    held.push(stack);
    const taken = await send(LETTER, "reply:1");
    expect(taken.status).toBe(200);
    const answered: unknown = await (await fetch(`${JOURNEYS_CONTROL_ORIGIN}/journeys/messages`)).json();
    expect(answered).toEqual({ messages: [expect.objectContaining({ ...LETTER, key: "reply:1" })] });
    expect(taken.body).toEqual({ id: stack.messages[0]?.id });
  });

  it("answers a key it knows with the message it took, and keeps no second one", async () => {
    const stack = await claimStack();
    held.push(stack);
    const first = await send(LETTER, "reply:1");
    expect(await send(LETTER, "reply:1")).toEqual(first);
    expect(stack.messages).toHaveLength(1);
  });

  it("refuses a key it knows with other words, and keeps nothing of them", async () => {
    const stack = await claimStack();
    held.push(stack);
    await send(LETTER, "reply:1");
    const refused = await send({ ...LETTER, html: "<p>Something else</p>" }, "reply:1");
    expect(refused).toMatchObject({ status: 409, body: { statusCode: 409, name: "invalid_idempotent_request" } });
    expect(stack.messages).toHaveLength(1);
  });

  it("takes the same words twice when no key says that they are one message", async () => {
    const stack = await claimStack();
    held.push(stack);
    await send(LETTER);
    await send(LETTER);
    expect(stack.messages.map((message) => message.key)).toEqual([null, null]);
  });
});
