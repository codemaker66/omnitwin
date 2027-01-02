import { LAYOUT_LIVE_SUPPORT_NAME } from "@omnitwin/types/layout-live";
import type { Line, LineHears } from "../../ports/index.js";
import type { ServerState } from "./server.js";

// ---------------------------------------------------------------------------
// The platform's live channel, made up as it is built (packages/api/src/ws/
// layout-socket.ts and layout-live.ts): the first word is the sign-in, whoever
// may not be told is told nothing at all, and a name is the platform's own.
// Its own people go by one name there, and by no other.
// ---------------------------------------------------------------------------

/** One page's line, as the platform has it. `isCut`: nothing goes over it any more, and neither end has been told. */
interface Connection { readonly id: string; readonly planId: string; readonly hears: LineHears; readonly from: string; person: string | null; isIn: boolean; isCut: boolean; since: number; heardAt: number }

/** The platform lets a line go that it has heard nothing on for so long. */
const STALE_MS = 65_000;

export interface LiveWorld {
  readonly now: () => number;
  readonly server: () => ServerState;
  /** Who is signed in by this token. */
  readonly personOf: (token: string) => string | null;
  /** Said a moment later, as all that comes over a line is. */
  readonly later: (does: () => void) => void;
}

export class LiveRoom {
  private connections: readonly Connection[] = [];
  private count = 0;
  /** The platform is being released: nobody gets a line. */
  isDown = false;
  /** It has had a fault as somebody came in, and says nothing of it: they are signed in and hear nobody. */
  isSilent = false;
  /** How many lines were ever asked for, and by whom. */
  readonly asked: { readonly from: string; readonly planId: string }[] = [];
  constructor(private readonly world: LiveWorld) {}

  /** Whoever has this plan open, by what the platform knows. */
  here(planId: string): readonly string[] {
    return [...new Set(this.inRoom(planId).map(({ person }) => person ?? ""))];
  }

  open(from: string, isOnline: () => boolean, planId: string, hears: LineHears): Line {
    this.count += 1;
    this.asked.push({ from, planId });
    const now = this.world.now(), one: Connection = { id: `line-${String(this.count)}`, planId, hears, from, person: null, isIn: false, isCut: false, since: now, heardAt: now };
    if (this.isDown || !isOnline()) this.world.later(() => { hears.closed(); });
    else {
      this.connections = [...this.connections, one];
      this.world.later(() => { hears.opened(); });
    }
    return {
      say: (what) => { if (!one.isCut && isOnline()) this.world.later(() => { this.takes(one, what); }); },
      close: () => {
        if (one.isCut) return;
        // Without a connection the platform is not told of it either.
        if (isOnline()) this.world.later(() => { this.goes(one); });
        else one.isCut = true;
      },
    };
  }

  /** Every line ends: a release of the platform, or its process begun anew. */
  restarts(isDown = false): void {
    this.isDown = isDown;
    const gone = this.connections;
    this.connections = [];
    for (const one of gone) if (!one.isCut) this.world.later(() => { one.hears.closed(); });
  }

  /** The line between that page and the platform is dead, and nobody has said so. */
  cut(from: string): void {
    for (const one of this.connections) if (one.from === from) one.isCut = true;
  }

  /** The page has gone, and its lines with it. */
  left(from: string, isOnline: boolean): void {
    for (const one of this.connections) if (one.from === from) {
      if (isOnline && !one.isCut) this.goes(one);
      else one.isCut = true;
    }
  }

  /** Whether the platform has told this page who is here. */
  isIn(from: string): boolean { return this.connections.some((one) => one.from === from && one.isIn && !one.isCut); }

  /** What the platform does by itself every so often: lets go of lines it hears nothing on, and of whoever may not be told any more. */
  sweeps(): void {
    for (const one of this.connections) {
      if (this.world.now() - one.heardAt > STALE_MS) this.goes(one, true);
      else if (one.isIn && !this.mayJoin(one)) {
        this.says(one, { type: "live.revoked", serverNowMs: 1 });
        one.isIn = false;
        this.tells(one.planId);
      }
    }
  }

  private inRoom(planId: string): readonly Connection[] { return this.connections.filter((one) => one.planId === planId && one.isIn); }

  private mayJoin({ person, planId }: Connection): boolean {
    const server = this.world.server(), plan = server.plans[planId];
    return person !== null && plan !== undefined && (server.staff.includes(person) || server.platform?.includes(person) === true);
  }

  private says(one: Connection, what: unknown): void {
    if (!one.isCut) this.world.later(() => { if (!one.isCut) one.hears.heard(what); });
  }

  private takes(one: Connection, what: Readonly<Record<string, unknown>>): void {
    if (!this.connections.includes(one)) return;
    one.heardAt = this.world.now();
    if (one.person === null) {
      const person = what["type"] === "auth" && typeof what["token"] === "string" ? this.world.personOf(what["token"]) : null;
      if (person === null) {
        this.says(one, { type: "error", code: "UNAUTHORIZED", message: "Invalid token" });
        this.goes(one, true);
        return;
      }
      one.person = person;
      this.says(one, { type: "authenticated" });
      if (this.isSilent || !this.mayJoin(one)) return;
      one.isIn = true;
      one.since = this.world.now();
      this.says(one, { type: "live.hello", connectionId: one.id, participants: this.participants(one.planId), seq: 0, serverNowMs: 1 });
      this.tells(one.planId, one);
    } else if (what["type"] === "ping") this.says(one, { type: "pong" });
  }

  private goes(one: Connection, isItsOwn = false): void {
    const was = this.connections.length;
    this.connections = this.connections.filter((other) => other !== one);
    if (isItsOwn && !one.isCut) this.world.later(() => { one.hears.closed(); });
    if (was !== this.connections.length && one.isIn) this.tells(one.planId);
  }

  private participants(planId: string): readonly unknown[] {
    const { names, staff } = this.world.server(), nameOf = (person: string): string => (staff.includes(person) ? names[person] ?? "Colleague" : LAYOUT_LIVE_SUPPORT_NAME);
    return this.inRoom(planId).map(({ id, person, since }) => ({ connectionId: id, userId: `user of ${person ?? ""}`, name: nameOf(person ?? ""), role: "staff", view: null, joinedAtMs: since }));
  }

  private tells(planId: string, except?: Connection): void {
    for (const one of this.inRoom(planId)) if (one !== except) this.says(one, { type: "live.presence", participants: this.participants(planId), serverNowMs: 1 });
  }
}
