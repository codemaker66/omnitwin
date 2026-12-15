// A way to the job's database with a delay in each direction, as a database in another country has. Everything
// that arrives is handed on unchanged and in order, `oneWayMs` later.
import net from "node:net";

export interface SlowLink { readonly url: string; readonly close: () => Promise<void> }

export async function slowLink(target: string, oneWayMs: number): Promise<SlowLink> {
  const to = new URL(target);
  const open = new Set<net.Socket>();
  const server = net.createServer((near) => {
    const far = net.connect(Number(to.port), to.hostname);
    near.setNoDelay(true);
    far.setNoDelay(true);
    open.add(near);
    open.add(far);
    const join = (from: net.Socket, into: net.Socket): void => {
      from.on("data", (chunk: Buffer) => { setTimeout(() => { if (!into.destroyed) into.write(chunk); }, oneWayMs); });
      from.on("error", () => { into.destroy(); });
      from.on("close", () => { open.delete(from); setTimeout(() => { into.destroy(); }, oneWayMs); });
    };
    join(near, far);
    join(far, near);
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", () => { resolve(); }); });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the slow link has no port");
  const url = new URL(target);
  url.port = String(address.port);
  return {
    url: url.href,
    close: async () => {
      for (const socket of open) socket.destroy();
      await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
    },
  };
}
