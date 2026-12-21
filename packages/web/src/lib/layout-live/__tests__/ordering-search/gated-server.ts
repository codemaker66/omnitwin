import { vi } from "vitest";
import type { Configuration } from "../../../../api/configurations.js";
import type { PlannerModules, SaveFate, SaveRequest, StandInGate, StandInServer } from "../stand-in-layout.js";

// ---------------------------------------------------------------------------
// The pieces of the rig that decide when things happen, built on the seams of the
// stand-in (stand-in-layout.ts): a gate that holds each save until a move releases it
// with a fate, a gate that holds the live client's read, one fetch that sends each
// request to the stand-in of the person who made it, a counter in place of random
// ids, and a loader that makes a page's modules from a source tree of the caller's
// choosing (master's, beside this head's). Nothing here is a move of the search; the
// twin builds them into moves.
// ---------------------------------------------------------------------------

/** How a held save ends, told against what the server finds when it reaches it. */
export type GateFate = "answer" | "answer-lost" | "vanish" | "twice";

export const GATE_FATES: readonly GateFate[] = ["answer", "answer-lost", "vanish", "twice"];

/**
 * The stand-in's fate for each: the answer is stored (or refused, if the revision moved on) and arrives; stored or refused and the
 * answer is lost; never stored and never answered; stored, and the browser's own second copy is refused for the revision the first made.
 */
export const STAND_IN_FATE: Readonly<Record<GateFate, SaveFate>> = {
  answer: "answered",
  "answer-lost": "dropped-after-commit",
  vanish: "dropped-before-commit",
  twice: "sent-twice-after-commit",
};

export type Phase = "held" | "committed" | "answering" | "ended";

/** A save the gate has seen: what it carried, and how far it has come. */
export interface HeldSave extends SaveRequest {
  readonly id: number;
  phase: Phase;
  fate: GateFate | null;
}

interface Pending {
  readonly held: HeldSave;
  readonly resolveCommit: (fate: SaveFate) => void;
  resolveAnswer: (() => void) | null;
}

/** Holds each save of a stand-in at two instants, the store taking it and the answer going, until a move lets it go. */
export class SaveGate implements StandInGate {
  readonly #byRequest = new Map<SaveRequest, Pending>();
  #next = 1;
  /** Every save that has reached the gate, in the order it arrived. */
  readonly arrived: HeldSave[] = [];

  readonly commit = (request: SaveRequest): Promise<SaveFate> => new Promise<SaveFate>((resolve) => {
    const held: HeldSave = { ...request, id: this.#next, phase: "held", fate: null };
    this.#next += 1;
    this.arrived.push(held);
    this.#byRequest.set(request, { held, resolveCommit: resolve, resolveAnswer: null });
  });

  readonly answer = (request: SaveRequest): Promise<void> => new Promise<void>((resolve) => {
    const pending = this.#byRequest.get(request);
    if (pending === undefined) {
      resolve();
      return;
    }
    pending.held.phase = "answering";
    pending.resolveAnswer = resolve;
  });

  /** The saves waiting for the store to take them, oldest first. */
  held(): readonly HeldSave[] {
    return this.arrived.filter((save) => save.phase === "held");
  }

  /** The saves the store has decided on, waiting for their answer to go, oldest first. */
  awaiting(): readonly HeldSave[] {
    return this.arrived.filter((save) => save.phase === "answering");
  }

  #find(id: number): Pending {
    for (const pending of this.#byRequest.values()) if (pending.held.id === id) return pending;
    throw new RangeError(`no save ${String(id)} has reached the gate`);
  }

  /** Lets a held save reach the store, ending as the fate says. */
  release(id: number, fate: GateFate): void {
    const pending = this.#find(id);
    if (pending.held.phase !== "held") throw new RangeError(`save ${String(id)} is not held at the store: it is ${pending.held.phase}`);
    pending.held.phase = "committed";
    pending.held.fate = fate;
    pending.resolveCommit(STAND_IN_FATE[fate]);
  }

  /** Lets the answer of a save the store has decided on go (or be lost, as its fate says). */
  deliver(id: number): void {
    const pending = this.#find(id);
    const resolve = pending.resolveAnswer;
    if (pending.held.phase !== "answering" || resolve === null) throw new RangeError(`save ${String(id)} has no answer waiting: it is ${pending.held.phase}`);
    pending.held.phase = "ended";
    pending.resolveAnswer = null;
    resolve();
  }
}

/** The copy of the layout a read is served, and who asked: held until a move serves it. */
interface HeldRead {
  readonly issued: Configuration;
  readonly resolve: (copy: Configuration) => void;
}

/** What the signed-in read hands back: the layout, with the word that its notes are included. */
function copyOf(server: StandInServer): Configuration {
  return { ...server.config(), notesIncluded: true };
}

/** Holds the live client's read of the layout until a move serves it, as the copy was when issued or as the server is now. */
export class ReadGate {
  readonly #server: StandInServer;
  readonly #held: HeldRead[] = [];

  constructor(server: StandInServer) {
    this.#server = server;
  }

  /** What a page's live client reads through (the readGate of a Planner): the copy as the server holds it at this instant. */
  readonly fetch = (): Promise<Configuration> => new Promise<Configuration>((resolve) => {
    this.#held.push({ issued: copyOf(this.#server), resolve });
  });

  /** How many reads are waiting. */
  get holding(): number {
    return this.#held.length;
  }

  /** Serves the oldest read waiting; false when none is. */
  serve(at: "issued" | "now"): boolean {
    const read = this.#held.shift();
    if (read === undefined) return false;
    read.resolve(at === "issued" ? read.issued : copyOf(this.#server));
    return true;
  }
}

/** One global fetch for a process of several pages: each request goes to the stand-in registered for the bearer token it carries. */
export class FetchRouter {
  readonly #routes = new Map<string, StandInServer>();

  route(token: string, server: StandInServer): void {
    this.#routes.set(token, server);
  }

  readonly fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const token = new Headers(init?.headers).get("Authorization")?.replace(/^Bearer /u, "") ?? "guest";
    const server = this.#routes.get(token);
    if (server === undefined) return Promise.reject(new TypeError(`no stand-in answers ${token}`));
    return server.fetch(input, init);
  };
}

type Uuid = `${string}-${string}-${string}-${string}-${string}`;

/**
 * Random ids made from a count, so that a string of moves replayed makes the same ids. The count is in the first eight characters, as the
 * planner takes the first eight of an id for a mark, so that two marks are two. Each is a well-formed version 4 id, as the API's batch route requires.
 */
export class UuidCounter {
  #count = 0;

  reset(): void {
    this.#count = 0;
  }

  get count(): number {
    return this.#count;
  }

  next(): Uuid {
    this.#count += 1;
    const first: string = this.#count.toString(16).padStart(8, "0");
    return `${first}-0000-4000-8000-000000000000`;
  }

  /** Makes `crypto.randomUUID` answer from this count; the function it gives back puts the real one back. */
  install(): () => void {
    const spy = vi.spyOn(crypto, "randomUUID").mockImplementation(() => this.next());
    return () => { spy.mockRestore(); };
  }
}

/**
 * A page's modules made from the source tree under `root`, a path to the folder of the web package's source as the specifier of an import from
 * this file goes ("../../../.." for this head's own). Every module is made afresh, as `loadPlannerPage` does.
 */
export async function loadPlannerPageAt(root: string): Promise<PlannerModules> {
  vi.resetModules();
  const at = (path: string): Promise<unknown> => import(/* @vite-ignore */ `${root}/${path}`);
  return {
    store: (await at("stores/editor-store.js")) as PlannerModules["store"],
    bridge: (await at("components/editor/EditorBridge.js")) as PlannerModules["bridge"],
    live: (await at("lib/layout-live/live-client.js")) as PlannerModules["live"],
    liveDocument: (await at("lib/layout-live/live-document.js")) as PlannerModules["liveDocument"],
    liveStore: (await at("stores/layout-live-store.js")) as PlannerModules["liveStore"],
    selection: (await at("stores/selection-store.js")) as PlannerModules["selection"],
    actionLog: (await at("stores/action-log-store.js")) as PlannerModules["actionLog"],
    authBridge: (await at("api/auth-bridge.js")) as PlannerModules["authBridge"],
    auth: (await at("stores/auth-store.js")) as PlannerModules["auth"],
    configurations: (await at("api/configurations.js")) as PlannerModules["configurations"],
  };
}

/** Lets what is waiting on a settled promise run: a few turns of the microtask queue. */
export async function flushMicrotasks(turns = 12): Promise<void> {
  for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
}
