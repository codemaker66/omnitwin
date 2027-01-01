import { PLAN_DOCUMENT_LIMITS, planDocumentDigest, type PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { planListedTexts } from "@omnitwin/types/plan-texts";
import { expect } from "vitest";
import { heldIdsOf, newRecord } from "../../core/protocol/loaded.js";
import { createDeviceRecords } from "../../core/records/device-records.js";
import { deviceKey, scopeOf, type Scope } from "../../core/records/scope.js";
import type { BridgeRecordV1, DeviceLook, DeviceRecords, PlanAbout, PlanBase, StoreOptions } from "../../core/records/types.js";
import { PLAN } from "../../model/protocol/made-up.js";
import { VENUE } from "../../model/protocol/server.js";
import type { Device, Tab } from "../../model/records/device.js";
import type { ClockPort } from "../../ports/index.js";
import type { PlanStore, StoreCalls, StoreRefusalReason } from "../../ports/studio-surface.js";

// ---------------------------------------------------------------------------
// One page at a plan, as far as its records go: a tab, its two clocks, and all
// that the bridge and Studio were told by the store that Studio has.
// ---------------------------------------------------------------------------

export const SAVED = "2026-12-24T09:30:00.000Z";
/** Studio's record of an event of which nobody has given anything, with a note for themselves. */
export const NOTED_EVENT = JSON.stringify({ plan: { draftId: PLAN, entries: [], date: "", guests: "", title: "", notes: "Ask the band", questions: "", exclusive: false }, stops: [], linen: true, reduced: null });
export const DAY = 86_400_000;
export const ANNAS = scopeOf("anna", VENUE.id, PLAN);

export const ABOUT: PlanAbout = {
  id: PLAN, code: "event2", name: "Anna's dinner", class: "owned", revision: 7, format: 2, guestCount: 80, venue: { id: VENUE.id, slug: VENUE.slug, name: "Trades Hall" },
  space: { slug: "grand-hall", name: "Grand Hall", widthM: 21.14, lengthM: 10.59, heightM: 7, outline: null },
  reader: "owner", mode: "edit", viewReason: null, reviewStatus: "draft", canWithdraw: false, canSend: null, changesUnderReview: false, canShare: false, answeredAt: null, sentAt: null, savedSinceSent: null, sentVersion: null, approvedVersion: null, enquiry: null, canClaim: false, removedAfterHours: null,
  limits: { pieces: PLAN_DOCUMENT_LIMITS.pieces, bodyBytes: 900_000 }, decisions: [], olderTableNumbers: [], tableNumbering: "none",
};

/** The bridge's record of a plan that was just read, as this document. */
export function recordOf(document: PlanDocumentV1, more: Partial<PlanBase> = {}): BridgeRecordV1 {
  const heldIds = heldIdsOf(document);
  return newRecord(ABOUT, {
    revision: 7, digest: planDocumentDigest(document), layout: planDocumentDigest(document), removals: 1, withheld: heldIds.length > 0 ? ["notes"] : [], texts: planListedTexts(document),
    heldIds, heldToken: heldIds.join() || "none", savedAt: SAVED, checkedAt: SAVED, ownLastSave: false, ...more,
  });
}

export class Page {
  readonly tab: Tab;
  /** The device's clock, and the one that never goes back. */
  wall = Date.parse(SAVED) + 60_000;
  passed = 0;
  readonly records: DeviceRecords;
  /** What the bridge was told, and Studio's own listeners, in the order it came. */
  readonly told: (readonly [string, ...unknown[]])[] = [];
  readonly studio: unknown[] = [];

  constructor(readonly device: Device, tab: Tab | null = null) {
    this.tab = tab ?? device.tab();
    const clock = { wallNow: () => this.wall, monotonicNow: () => this.passed } as ClockPort;
    this.records = createDeviceRecords({ device: this.tab, large: this.tab.large, clock });
  }

  look(scope: Scope = ANNAS): DeviceLook {
    return this.records.look(scope);
  }

  /** The bridge puts a plan it has read under Studio. */
  place(document: PlanDocumentV1, more: Partial<PlanBase> = {}, scope: Scope = ANNAS): this {
    expect(this.records.place({ scope, over: this.look(scope).mark, put: { kind: "document", document, savedAt: SAVED }, record: recordOf(document, more), orInTab: true })).toBe("placed");
    return this;
  }

  /** Studio is handed its store, by what the bridge has just looked at. */
  start(more: Partial<StoreOptions> = {}, { bridge }: Pick<DeviceLook, "bridge"> = this.look(more.scope)): PlanStore & { readonly tab: PlanStore; readonly catchUp: () => boolean; readonly end: () => void } {
    const base = bridge.kind === "record" ? bridge.record.base : null;
    const opened = this.records.openStore({
      scope: ANNAS, held: { token: base?.heldToken ?? "", ids: base?.heldIds ?? [] }, readOnly: () => false,
      onCommit: (names) => { this.told.push(["commit", ...names]); },
      onKeptOn: (keptOn) => { this.told.push(["kept on", keptOn]); },
      onOtherTab: (names, cleared) => { this.told.push(["other tab", ...names, ...(cleared ? ["cleared"] : [])]); },
      onSaid: (what, text) => { this.told.push([what, text]); },
      ...more,
    });
    const { store, tab } = opened;
    store.subscribe((change) => { this.studio.push(change); });
    store.onKeptOn((keptOn) => { this.studio.push(keptOn); });
    return Object.assign(store, { tab, catchUp: () => opened.catchUp(), end: () => { opened.end(); } });
  }

  /** What there is under a name on the device itself. */
  kept(name: string, scope: Scope = ANNAS): string | null {
    return this.device.kept.get(deviceKey(scope, "studio", name)) ?? null;
  }
}

type Room = Record<string, unknown> & { readonly objects: readonly Record<string, unknown>[]; readonly rev: number };
/** A change as Studio writes one: the room with one more on its counter. */
export function changed(room: string | null, change: (objects: readonly Record<string, unknown>[]) => readonly Record<string, unknown>[] = (objects) => objects.map((one, index) => (index === 0 ? { ...one, positionX: Number(one["positionX"]) + 1 } : one))): string {
  const now = JSON.parse(room ?? "null") as Room;
  return JSON.stringify({ ...now, objects: change(now.objects), rev: now.rev + 1, when: "2026-12-24T09:31:00.000Z" });
}

/** The change is made in the store, as Studio's room makes one. */
export const edit = (store: StoreCalls, change?: Parameters<typeof changed>[1]): unknown => store.write("room", changed(store.read("room"), change));

/** Why the store refused it; "nothing" when it did not. */
export function refusal(act: () => unknown): StoreRefusalReason | "nothing" {
  try {
    act();
    return "nothing";
  } catch (error) {
    if (error instanceof Error && error.name === "StoreRefusal" && "reason" in error) return error.reason as StoreRefusalReason;
    throw error;
  }
}
