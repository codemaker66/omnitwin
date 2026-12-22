import { emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import { AS_FIRST_ADDED, isRecord, readsTheSame, readsTheSameAt, sameValue } from "../lib/event-details-saved-values.js";

// A stand-in for one layout behind GET and PATCH /configurations/:id, for tests
// of the Event details sheet. It keeps the whole row, so that a reading says when
// the layout was last written and what else of it changed, and it merges a save
// as the API does (packages/api/src/lib/event-instructions-merge.ts, which a web
// test cannot import): a field the save left alone keeps what is stored, one
// changed on one side only takes that side's value, and one changed on both to
// different values refuses the save unless the person chose theirs over exactly
// that. Every copy goes through JSON, as a request does.

interface Collision { readonly at: string; readonly stored?: unknown }
interface SaveOptions { readonly instructionsBase?: EventInstructions; readonly instructionsToReplace?: readonly Collision[] }
type Save = (id: string, body: { readonly instructions: EventInstructions }, signal?: AbortSignal, options?: SaveOptions) => Promise<object>;
type Row = Readonly<Record<string, unknown>> & { readonly metadata: Readonly<Record<string, unknown>> };

const json = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const isBlock = (value: unknown): value is Readonly<Record<string, unknown>> | undefined => value === undefined || isRecord(value);
const LOST = (): ApiError => new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");

function merged(base: unknown, mine: unknown, current: unknown, path: readonly string[], collisions: Collision[]): unknown {
  if (sameValue(mine, base)) return current;
  if (sameValue(current, base) || sameValue(current, mine)) return mine;
  const was = base === null && isRecord(mine) && isRecord(current) ? AS_FIRST_ADDED[path[0] ?? ""] : base;
  if (isBlock(was) && isBlock(mine) && isBlock(current) && readsTheSame(mine?.["name"], current?.["name"])) {
    const keys = [...new Set([was, mine, current].flatMap((copy) => Object.keys(copy ?? {})))];
    return Object.fromEntries(keys.map((key) => [key, merged(was?.[key], mine?.[key], current?.[key], [...path, key], collisions)]).filter(([, value]) => value !== undefined));
  }
  if (readsTheSameAt(path, current, base) || readsTheSameAt(path, current, mine)) return mine;
  if (readsTheSameAt(path, mine, base)) return current;
  collisions.push({ at: path.join("."), stored: current });
  return mine;
}

export interface LayoutStandIn {
  /** The event details it holds now. */
  readonly details: () => EventInstructions;
  readonly read: () => Promise<object>;
  /** Somebody else saves event details: these fields, over what is there. */
  readonly colleague: (change: Partial<EventInstructions>) => void;
  /** Something else of the layout is written: its row, or another part of its metadata. */
  readonly written: (row: Readonly<Record<string, unknown>>, metadata?: Readonly<Record<string, unknown>>) => void;
  /** A save that lands and is answered; one that lands and whose answer is lost; one that never arrives. */
  readonly lands: Save;
  readonly storedButLost: Save;
  readonly neverArrives: Save;
}

export function layoutStandIn(opening: Partial<EventInstructions>): LayoutStandIn {
  let clock = Date.UTC(2026, 11, 12, 9, 0, 0);
  let row: Row = {
    id: "cfg-evt", spaceId: "space-1", venueId: "venue-1", userId: null, name: "Winter dinner", isPublicPreview: false,
    revision: 4, reviewStatus: "draft", submittedAt: null, guestCount: 80, updatedAt: new Date(clock).toISOString(),
    metadata: { instructions: json({ ...emptyEventInstructions(), ...opening }) },
  };
  const written = (changes: Readonly<Record<string, unknown>>, metadata: Readonly<Record<string, unknown>> = {}): void => {
    clock += 60_000;
    row = { ...row, ...changes, updatedAt: new Date(clock).toISOString(), metadata: { ...row.metadata, ...json(metadata) } };
  };
  const details = (): EventInstructions => row.metadata["instructions"] as EventInstructions;
  const lands: Save = async (_id, body, _signal, options) => {
    await Promise.resolve();
    const collisions: Collision[] = [];
    const next = merged(json(options?.instructionsBase), json(body.instructions), json(details()), [], collisions);
    const told = collisions.every(({ at, stored }) => (options?.instructionsToReplace ?? []).some((one) => one.at === at && readsTheSame(one.stored, stored)));
    if (!told) throw new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED", { sections: [...new Set(collisions.map(({ at }) => at.split(".")[0]))], collisions });
    written({}, { instructions: next });
    return json(row);
  };
  return {
    details,
    read: () => Promise.resolve(json(row)),
    colleague: (change) => { written({}, { instructions: { ...details(), ...change } }); },
    written,
    lands,
    storedButLost: async (...save) => { await lands(...save); throw LOST(); },
    neverArrives: async () => { await Promise.resolve(); throw LOST(); },
  };
}
