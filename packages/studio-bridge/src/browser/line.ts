import type { LinePort } from "../ports/index.js";

/** The line to the platform's own live channel. The sign-in goes in its first word and never in its address. */
export function browserLine(api: string, connect: (address: string) => WebSocket, random: (bytes: Uint8Array) => void): LinePort {
  return {
    open: (planId, hears) => {
      let isOver = false, socket: WebSocket | null = null;
      const ends = (): void => {
        if (isOver) return;
        isOver = true;
        hears.closed();
      };
      try {
        socket = connect(`${api.replace(/^http/u, "ws")}/ws/configurations/${encodeURIComponent(planId)}`);
      } catch {
        // A browser without one, or a page that may not ask for it. Said after this has come back, as any other end.
        queueMicrotask(ends);
      }
      socket?.addEventListener("open", () => { if (!isOver) hears.opened(); });
      socket?.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
        if (isOver || typeof data !== "string") return;
        let said: unknown;
        try {
          said = JSON.parse(data);
        } catch {
          return;
        }
        hears.heard(said);
      });
      socket?.addEventListener("close", ends);
      socket?.addEventListener("error", ends);
      return {
        say: (what) => { if (!isOver && socket?.readyState === 1) socket.send(JSON.stringify(what)); },
        close: () => {
          isOver = true;
          socket?.close();
        },
      };
    },
    chance: () => {
      const bytes = new Uint8Array(1);
      random(bytes);
      return (bytes[0] ?? 0) / 255;
    },
  };
}
