import type { LineHears, LinePort } from "../ports/index.js";

/** Who else has the plan open, for a page that is tried out: as the platform's live channel says it, in the same words. */
export class KitCompany {
  private others: readonly string[] = [];
  private hears: LineHears | null = null;

  /** `later`: what comes over a line comes after whatever asked for it. */
  constructor(private readonly later: (does: () => void) => void) {}

  /** These people have it open from now on, in the order in which they came. */
  are(names: readonly string[]): void {
    this.others = names;
    this.says("live.presence");
  }

  readonly port: LinePort = {
    chance: () => 1,
    open: (_planId, hears) => {
      this.hears = hears;
      this.later(() => { if (this.hears === hears) hears.opened(); });
      return {
        say: ({ type }) => {
          if (type === "auth") {
            this.says("authenticated");
            this.says("live.hello");
          } else this.says("pong");
        },
        close: () => { if (this.hears === hears) this.hears = null; },
      };
    },
  };

  private says(type: string): void {
    const { hears } = this;
    const participants = ["Whoever sits here", ...this.others].map((name, at) => ({ connectionId: `line-${String(at)}`, userId: `user-${String(at)}`, name, role: "staff", view: null, joinedAtMs: at }));
    this.later(() => { if (hears !== null && this.hears === hears) hears.heard({ type, connectionId: "line-0", participants, seq: 0, serverNowMs: 1 }); });
  }
}
