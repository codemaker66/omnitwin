import type { PlanDocumentV1, PlanReader } from "@omnitwin/types";
import { control, open } from "../../kit/index.js";
import type { FakeControl, ServedPlan, Standing } from "../../kit/surface.js";
import type { OpenRequest } from "../../browser/open.js";
import type { Outcome, Plan, ReadOnlyReason, StoreCalls } from "../../ports/studio-surface.js";
import { beside, storageOver } from "../records/beside.js";

// ---------------------------------------------------------------------------
// A small page that keeps what the interface asks of Studio, written from the
// interface and with nothing of Studio's in it. The checks are tried on it, as
// it is and with one thing wrong at a time.
// ---------------------------------------------------------------------------

interface Samples {
  readonly SAMPLE_PLAN_NAMES: readonly string[];
  readonly FIRST_PLAN_NAMES: readonly string[];
  samplePlan(name: string): ServedPlan;
  firstPlan(name: string): ServedPlan;
}
const samples = await beside<Samples>("types/src/__tests__/plan-fixtures-s2/plans.ts");
export const { SAMPLE_PLAN_NAMES, FIRST_PLAN_NAMES } = samples;
export const planNamed = (name: string): ServedPlan => (SAMPLE_PLAN_NAMES.includes(name) ? samples.samplePlan(name) : samples.firstPlan(name));

type Stored = PlanDocumentV1["room"]["pieces"][number];
export interface Room { readonly objects: readonly Stored[]; readonly rev: number; readonly when: string; readonly selected: string | null; readonly groups?: readonly unknown[] }
interface Groups { readonly version: 1; readonly current: readonly (readonly string[])[]; readonly prior: readonly (readonly string[])[] }

/** What the newest Studio says of a piece it cannot draw, for the few reasons that the sample plans have. */
function wrong({ scale, positionX, positionZ }: Stored): string | null {
  if (scale <= 0 || scale > 100) return "scale";
  return Math.abs(positionX) > 10.571 || Math.abs(positionZ) > 5.296 ? "outside" : null;
}
export const decode: OpenRequest["decode"] = (record, issues) => {
  const { objects } = record as Room;
  const found = objects.flatMap((object, index) => {
    const reason = wrong(object);
    return reason === null ? [] : [{ index, id: object.id, reason }];
  });
  issues?.push(...found);
  return found.length === 0 ? objects : null;
};

export interface Opening { readonly as?: PlanReader; readonly readOnly?: ReadOnlyReason | null; readonly before?: (kit: FakeControl) => void; readonly request?: Partial<OpenRequest> }
export const REF = "event2";

/** A browser of its own, and this page open in it at a plan. */
export async function pageAt(name: string | null, { as = "owner", readOnly = null, before, request = {} }: Opening = {}): Promise<Studio> {
  const kept = new Map<string, string>();
  for (const area of ["localStorage", "sessionStorage"]) Object.defineProperty(globalThis, area, { configurable: true, value: storageOver(kept) });
  const kit = control();
  if (name !== null) kit.serve(planNamed(name), as);
  kit.readOnly(readOnly);
  before?.(kit);
  return new Studio(kit, await open({ ref: REF, page: "3d", decode, ...request }));
}

export class Studio {
  constructor(readonly kit: FakeControl, readonly outcome: Outcome) {}

  get plan(): Plan {
    if (this.outcome.plan === null) throw new Error("No plan is open on this page");
    return this.outcome.plan;
  }

  room(calls: StoreCalls = this.plan.store): Room {
    return JSON.parse(calls.read("room") ?? "null") as Room;
  }

  groups(calls: StoreCalls = this.plan.store): Groups {
    return JSON.parse(calls.read("groups") ?? '{"version":1,"current":[],"prior":[]}') as Groups;
  }

  /** One change, whole or not at all: Studio's own counter goes up by one with it. */
  change(label: string, work: (tx: StoreCalls) => void): boolean {
    try {
      return this.plan.store.transaction(label, work) !== null;
    } catch {
      return false;
    }
  }

  put(tx: StoreCalls, objects: (now: readonly Stored[]) => readonly Stored[], rev?: number): void {
    const room = this.room(tx);
    tx.write("room", JSON.stringify({ ...room, objects: objects(room.objects), rev: rev ?? room.rev + 1, when: "2026-12-25T12:00:00.000Z" }));
  }

  /** The room alone, in one change. */
  edit(label: string, objects: (now: readonly Stored[]) => readonly Stored[]): boolean {
    return this.change(label, (tx) => { this.put(tx, objects); });
  }

  /** The first pieces move as one from now on, and stand a little to the side. */
  group(tx: StoreCalls): void {
    const [a, b] = this.room(tx).objects;
    if (a === undefined || b === undefined) throw new Error("Two pieces are wanted");
    const { current, prior } = this.groups(tx);
    this.put(tx, (now) => now.map((one) => (one.id === a.id ? moved(one) : one)));
    tx.write("groups", JSON.stringify({ version: 1, current: [...current.filter((row) => !row.includes(a.id) && !row.includes(b.id)), [a.id, b.id]], prior }));
  }

  save(cards: string): (tx: StoreCalls) => void {
    return (tx) => {
      this.put(tx, (now) => now.map((one, index) => (index === 1 ? moved(one) : one)));
      tx.write("list", '{"rows":2}');
      tx.write("cards", cards);
    };
  }

  /** What is on screen of the bridge's own lines. */
  status(): readonly string[] {
    const { words, detail, deviceOnly, actions } = this.plan.status.get();
    return [words, ...(detail === null ? [] : [detail]), ...deviceOnly, ...actions.map(({ label }) => label)];
  }

  /** The button and the form of a send, as this page draws them: what the bridge gives, and nothing of its own. */
  send(): { readonly answer: readonly string[]; readonly button: string | null; readonly form: readonly string[]; readonly name: string | null; readonly works: boolean; readonly asked?: readonly { readonly label: string; readonly text: string }[] } {
    const { answer: given, button, form } = this.plan.sending.get();
    const answer = given === null ? [] : [given.words, given.note, given.missing].filter((text) => text !== null);
    if (form === null) return { answer, button, form: [], name: null, works: false };
    const { title, lines, name, ask, working, sendWords, putRight, closeWords, actions } = form;
    const texts = [title, ...lines, name?.label, name?.problem, ...(ask ?? []).flatMap(({ label, problem }) => [label, problem]), working, sendWords, putRight, closeWords, ...actions.map(({ label }) => label)];
    return { answer, button, form: texts.filter((text) => typeof text === "string"), name: name?.value ?? null, works: working !== null, ...(ask === null ? {} : { asked: ask.map(({ label, value }) => ({ label, text: value })) }) };
  }

  /** Every piece at the place that it is stored at, as a view draws it. */
  poses(): readonly { readonly id: string; readonly x: number; readonly z: number; readonly angle: number }[] {
    return this.kit.report().pieces.filter(({ base }) => base === null).map(({ id, positionX: x, positionZ: z, rotationY: angle }: Standing) => ({ id, x, z, angle }));
  }

  drawing(): { readonly pieces: readonly string[]; readonly tables: readonly string[] } {
    const { pieces, expect } = this.kit.report();
    return { pieces: pieces.map(({ id }) => id), tables: Object.keys(expect?.draw.tableNumbers ?? {}) };
  }
}

export const moved = (one: Stored): Stored => ({ ...one, positionX: one.positionX + (one.positionX > 0 ? -0.05 : 0.05) });
let made = 0;
/** An id for a piece that was put down here. */
export const newId = (): string => `f1c7a000-0000-4000-8000-${String((made += 1)).padStart(12, "0")}`;
/** The same stack, every one of its pieces new. */
export const renewed = (one: Stored): Stored => ({ ...one, id: newId(), ...(one.stacked === undefined ? {} : { stacked: one.stacked.map((above) => ({ ...above, id: newId() })) }) });
