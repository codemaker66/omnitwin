import { describe, expect, it } from "vitest";
import { browserLine } from "../../browser/line.js";

/** What was put off for a moment has happened. */
const settledSoon = (): Promise<void> => new Promise((over) => { setTimeout(over, 0); });
const socketOf = (one: object): WebSocket => one as WebSocket;

/** A socket of a made-up browser: it opens, says and closes when the test says so. */
class MadeUpSocket extends EventTarget {
  readyState = 0;
  readonly sent: string[] = [];
  constructor(readonly address: string) { super(); }
  send(text: string): void { this.sent.push(text); }
  close(): void { this.ends(); }
  opens(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  says(data: unknown): void { this.dispatchEvent(Object.assign(new Event("message"), { data })); }
  ends(error = false): void {
    this.readyState = 3;
    if (error) this.dispatchEvent(new Event("error"));
    this.dispatchEvent(new Event("close"));
  }
}

function lineTo(api: string, planId = "plan-1") {
  const sockets: MadeUpSocket[] = [], told: unknown[] = [];
  const port = browserLine(api, (address) => {
    const socket = new MadeUpSocket(address);
    sockets.push(socket);
    return socketOf(socket);
  }, (bytes) => { bytes.fill(255); });
  const line = port.open(planId, { opened: () => { told.push("opened"); }, heard: (said) => { told.push(said); }, closed: () => { told.push("closed"); } });
  const [socket] = sockets;
  if (socket === undefined) throw new Error("No socket was asked for");
  return { port, line, socket, told };
}

describe("a line to the platform", () => {
  it.each([
    ["https://api.example", "wss://api.example/ws/configurations/plan-1"],
    ["http://localhost:3001", "ws://localhost:3001/ws/configurations/plan-1"],
  ])("goes where the platform is, as safely as everything else goes there: %s", (api, address) => {
    expect(lineTo(api).socket.address).toBe(address);
  });

  it("carries nothing in its address but the plan's own", () => {
    expect(lineTo("https://api.example", "a/b?c").socket.address).toBe("wss://api.example/ws/configurations/a%2Fb%3Fc");
  });

  it("says what it is given once it is open, hears what is said, and passes over what is no such thing", () => {
    const { line, socket, told } = lineTo("https://api.example");
    line.say({ type: "too early" });
    socket.opens();
    line.say({ type: "auth", token: "t" });
    for (const data of ['{"type":"authenticated"}', "no JSON", new ArrayBuffer(1), "null"]) socket.says(data);
    expect([socket.sent, told]).toEqual([['{"type":"auth","token":"t"}'], ["opened", { type: "authenticated" }, null]]);
  });

  it("ends once, however often the browser says so, and is silent after that", () => {
    const { line, socket, told } = lineTo("https://api.example");
    socket.opens();
    socket.ends(true);
    socket.says("{}");
    line.say({ type: "ping" });
    line.close();
    expect([told, socket.sent]).toEqual([["opened", "closed"], []]);
  });

  it("says nothing more once the page has closed it, not even that it ended", () => {
    const { line, socket, told } = lineTo("https://api.example");
    line.close();
    socket.opens();
    socket.says("{}");
    expect([told, socket.readyState]).toEqual([[], 1]);
  });

  it("that the browser refuses to give has ended, a moment after it was asked for", async () => {
    const told: string[] = [];
    const port = browserLine("https://api.example", () => { throw new Error("no"); }, () => undefined);
    const line = port.open("plan-1", { opened: () => { told.push("opened"); }, heard: () => { told.push("heard"); }, closed: () => { told.push("closed"); } });
    line.say({ type: "ping" });
    expect(told).toEqual([]);
    await settledSoon();
    line.close();
    expect(told).toEqual(["closed"]);
  });

  it("to where nobody answers ends, with the real thing", async () => {
    const told: string[] = [];
    await new Promise<void>((over) => {
      browserLine("http://127.0.0.1:9", (address) => new WebSocket(address), () => undefined)
        .open("plan-1", { opened: () => { told.push("opened"); }, heard: () => undefined, closed: () => { told.push("closed"); over(); } });
    });
    await settledSoon();
    expect(told).toEqual(["closed"]);
  });

  it("gives a chance from 0 to 1", () => {
    const give = (value: number): number => browserLine("https://api.example", () => { throw new Error("no"); }, (bytes) => { bytes.fill(value); }).chance();
    expect([give(0), give(255), give(51)]).toEqual([0, 1, 0.2]);
  });
});
