import type { PlanListedText } from "@omnitwin/types/plan-texts";
import type { ClaimSecretsPort, RequestAuth, SignInState, StudioIssue, StudioPort, TokenAnswer } from "../../ports/index.js";
import { hasOthers } from "../records/guest-merge.js";
import { recordNamed } from "../records/names.js";
import { notAskedAfter } from "../records/own-record.js";
import { NOBODY, scopeOf, type Scope } from "../records/scope.js";
import type { BridgeRecordV1, DeviceLook, DeviceRecords, EventHere, TextEdit, VersionAside } from "../records/types.js";
import { meaningOfLoadAnswer, type Heard } from "./answers.js";
import { takesAlong } from "./begun.js";
import { copyDigest } from "./judge.js";
import { asCopyWasRead, inAnAccount, placesOf } from "./loaded.js";
import { hasUnsent } from "./phase.js";
import { removalFromAside, removalFromCopy, type Removal } from "./removals.js";
import { roomOf } from "./rooms.js";
import type { BridgeEffect, BridgeEvent, LeftBefore } from "./state.js";

// ---------------------------------------------------------------------------
// What an effect comes to, as the event that says so: the device's answers,
// whose request a request is, and what came back. The pages and the made-up
// world the tests judge the machine in run them through these same lines.
// ---------------------------------------------------------------------------

export type Told = BridgeEvent extends infer Event ? (Event extends unknown ? Omit<Event, "at"> : never) : never;
type Effect<Type extends BridgeEffect["type"]> = Extract<BridgeEffect, { readonly type: Type }>;

export interface Around {
  readonly claims: ClaimSecretsPort;
  readonly studio: Pick<StudioPort, "decode">;
}

/** The answer to an effect on the working copy, or null for an effect that is not on it. */
export function onRecords(records: DeviceRecords, effect: BridgeEffect, newId: () => string, { claims, studio }: Around): Told | null {
  switch (effect.type) {
    case "look": {
      const { planId, person } = { planId: effect.scope.layout, person: effect.scope.person };
      const look = records.look(effect.scope);
      return { type: "looked", why: effect.why, save: effect.save, look, beside: records.beside(planId, person), before: leftBefore(records, effect.scope, look),
        // With no answer to go by, what stands here says itself whether this room can show it.
        shown: effect.why === "open" && look.copy?.kind === "document" ? records.shows(look.copy.document, studio) : { ok: true }, spareId: newId() };
    }
    case "record": return { type: "recorded", ok: records.write(effect.scope, effect.record), saveIds: effect.record.unanswered.map((save) => save.saveId), sendKey: effect.record.sending?.key ?? null };
    case "place": return { type: "placed", as: records.place(effect.placing) };
    case "reword": return { type: "placed", as: records.rewrite(effect.scope, effect.over, effect.edits, () => effect.record, false) };
    case "renew": return { type: "renewed", ok: records.renew(effect.scope, effect.ids, newId) };
    // A plan that will belong to nobody is opened as theirs by this browser's secret alone, and its id is the one that secret gives (8.1).
    case "name-new-plan": return { type: "new-plan-named", planId: effect.person === NOBODY ? claims.makeNew() : newId() };
    // Nothing is taken from it: work there that nobody has sent is still whoever made it's to find.
    case "in-an-account": {
      const from = scopeOf(NOBODY, effect.scope.venue, effect.scope.layout), { bridge } = records.look(from);
      if (bridge.kind === "record" && bridge.record.about.class === "preview") records.write(from, { ...bridge.record, about: inAnAccount(bridge.record.about) }, false);
      // Whoever comes back to the planner here finds it still, and whoever is signed in nowhere does not.
      takesAlong(records, effect.scope.person, from.layout);
      return null;
    }
    case "renew-into": return { type: "renewed", ok: records.renewInto(effect.from, effect.to, effect.record, newId) };
    default: return null;
  }
}

/** Work that the platform has not confirmed. Without its room there is none: a sign-out leaves the bridge's record alone, for the versions it names. */
const waits = ({ bridge, copy, mark }: DeviceLook): boolean =>
  copy !== null && !(copy.kind === "fault" && copy.fault === "room-missing") && (bridge.kind !== "record" || hasUnsent({ changed: false, record: bridge.record, copy: { digest: copyDigest(copy), mark, pieces: 0, event: "none", brief: null } }));

/**
 * What stands here of this plan from when nobody was signed in, and this person has not been given. Whose it is nobody can
 * say, on a computer that others use too: not the plan's own secret, which says which browser made the plan, and not a page
 * that somebody signed in from. So it is only named, and they ask for it, which they can while nothing of their own is
 * unsent. Nothing takes the place of a guest list they have, and what nobody can read is left where it is.
 */
function leftBefore(records: DeviceRecords, scope: Scope, own: DeviceLook): LeftBefore | null {
  if (scope.person === NOBODY) return null;
  const from = scopeOf(NOBODY, scope.venue, scope.layout);
  const left = records.look(from);
  if (left.bridge.kind !== "record" || left.copy === null || left.copy.kind === "fault" || own.bridge.kind === "unreadable") return null;
  const mine = own.bridge.kind === "record" ? own.bridge.record : null;
  const before = mine?.fromNobody ?? { plan: null, rest: null, later: false };
  // Work that makes no plan as it stands is known by its own mark: what has none is what nobody has been given yet.
  const now = { plan: copyDigest(left.copy) ?? left.mark, rest: records.restOf(from) };
  const waiting = waits(left) && now.plan !== before.plan;
  const versions = left.bridge.record.setAside.map(({ id }) => id).filter((id) => mine?.setAside.some((note) => note.id === id) !== true);
  // An event that this person has of the plan, or of their own, is named in none of its names when it is the plan's.
  const hasEvent = own.copy !== null && own.copy.kind !== "fault" && own.copy.event !== "none";
  // How the room was asked for is written with every guided layout: nobody would look for that, and it is no work to be named by itself.
  const rest = now.rest !== before.rest && (versions.length > 0 || hasGuestsBefore(records, from, scope, left.bridge.record) || left.names.some((name) => !own.names.includes(name) && !(name === "event" && hasEvent) && recordNamed(name)?.offTheFloor !== true));
  if (!waiting && !rest) return null;
  return { from, plan: waiting, rest, versions, given: waiting ? { ...now, later: rest } : { ...before, rest: now.rest }, over: [left.mark, own.mark] };
}

/** Somebody was written down here whom this person has nowhere, though they have guests of the plan. */
function hasGuestsBefore(records: DeviceRecords, from: Scope, scope: Scope, { about }: BridgeRecordV1): boolean {
  const { slot } = roomOf(about), [there, here] = slot === null ? [] : [records.guests(from, slot).here, records.guests(scope, slot).here];
  return there !== undefined && here !== undefined && there !== "guests-unreadable" && here !== "guests-unreadable" && hasOthers(there, here);
}

/** The versions set aside come with what is beside the plan, and not with the plan. */
export const bringsVersions = ({ plan, versions }: LeftBefore): boolean => !plan && versions.length > 0;

/** Nobody's versions as they come: without the words that have gone from the plan, which nobody's page may not have heard of, and to be asked about like the plan itself when one is brought back. */
export function broughtAside(versions: readonly VersionAside[], { before, server }: Effect<"bring-along">): readonly { readonly id: string; readonly edits: readonly TextEdit[]; readonly record: BridgeRecordV1 }[] {
  return versions.filter(({ id }) => before.versions.includes(id)).map((version) => {
    const cleaned = version.record.base === null ? null : removalFromAside(version, { server, notesRemovedAt: null });
    return { id: version.id, edits: cleaned?.edits ?? [], record: { ...(cleaned?.record ?? version.record), personDecides: "opened" } };
  });
}

/** "Open that work". The versions set aside go first, so that a page that closes halfway leaves everything as it was. One that no record names goes on its day. */
export async function bringAlong(records: DeviceRecords, effect: Effect<"bring-along">, newId: () => string): Promise<Told> {
  const { to, before } = effect;
  const { from, versions, over } = before;
  let ok = !bringsVersions(before) || await records.copyAside(from, to, versions);
  if (ok && bringsVersions(before)) for (const { id, edits, record } of broughtAside(await records.versionsAside(to), effect)) ok = await records.rewriteAside(to, id, edits, record) && ok;
  const left = records.look(from).bridge, slot = left.kind === "record" ? roomOf(left.record.about).slot : null;
  return { type: "brought-along", ok: ok && records.bringInto(from, to, { ...before, guests: slot === null ? null : { slot, newId } }, over) };
}

/** The record once these texts may have been on the server too, or null where it knows that already. */
function mayHaveGone(record: BridgeRecordV1, texts: readonly PlanListedText[]): BridgeRecordV1 | null {
  const { texts: known } = record.dropped;
  const more = notAskedAfter({ ...record, unanswered: [], dropped: { any: false, texts } }).texts.filter((one) => !known.some((other) => other.text === one.text && other.field === one.field));
  return more.length === 0 ? null : { ...record, dropped: { ...record.dropped, texts: [...known, ...more] } };
}

/** Nobody's versions, told the same. */
export function sentAside(versions: readonly VersionAside[], { texts }: Effect<"sent-for-nobody">): readonly { readonly id: string; readonly record: BridgeRecordV1 }[] {
  return versions.flatMap(({ id, record }) => { const now = mayHaveGone(record, texts); return now === null ? [] : [{ id, record: now }]; });
}

/**
 * "Keep mine" sends work that stands with nobody still. What of its words is taken out of the plan later may not come back
 * from there unasked, and nobody's page saw nothing of the save: so it is written down there, before anybody knows
 * whether the save lands. Nothing waits for it.
 */
export function sentForNobody(records: DeviceRecords, { scope, texts }: Effect<"sent-for-nobody">): Scope {
  const from = scopeOf(NOBODY, scope.venue, scope.layout);
  const { bridge } = records.look(from);
  const now = bridge.kind === "record" ? mayHaveGone(bridge.record, texts) : null;
  if (now !== null) records.write(from, now, false);
  return from;
}

/**
 * Each copy is held to the plan as that copy was read: one made by the plan's link never had its notes, and lacks none
 * now. An event of the person's own beside it (`event`) is still their own after it, and no change of the plan's.
 */
const removalFor = ({ read, notesRemovedAt }: Effect<"clean" | "clean-aside">, { base }: BridgeRecordV1, event: EventHere): Removal => ({ server: asCopyWasRead(read, base, event), notesRemovedAt });

/** 4.6 over the versions set aside: the ones it changes, each with its record. They go first, so that a page that closes halfway starts again; and while the working copy's record still says who was named in the plan. */
export function cleanedAside(versions: readonly VersionAside[], look: DeviceLook, effect: Effect<"clean" | "clean-aside">): readonly (NonNullable<ReturnType<typeof removalFromAside>> & { readonly id: string })[] {
  const beside = [...(look.bridge.kind === "record" ? [look.bridge] : []), ...versions].map(({ record }) => record);
  return versions.flatMap((version) => {
    // With no record of the plan here, only what a version says of itself tells how far it was gone through.
    if (effect.type === "clean-aside" && version.record.base === null) return [];
    const cleaned = removalFromAside(version, removalFor(effect, version.record, "none"), beside);
    return cleaned === null ? [] : [{ id: version.id, ...cleaned }];
  });
}

/** 4.6 over the working copy. */
export function cleanCopy(records: DeviceRecords, effect: Effect<"clean">): Told {
  const { scope, fate } = effect;
  const { mark, bridge, copy } = records.look(scope);
  if (bridge.kind !== "record" || copy === null) return { type: "cleaned", ok: false, places: placesOf([]) };
  const { record } = bridge;
  const { edits, record: recordAfter } = removalFromCopy(record, copy, fate, removalFor(effect, record, copy.kind === "fault" ? "none" : copy.event));
  const as = records.rewrite(scope, mark, edits, recordAfter, true);
  return { type: "cleaned", ok: as !== "refused", places: placesOf(as === "placed" ? edits : []) };
}

export type NoToken = Extract<Heard, { readonly kind: "no-token" }>;

/**
 * The secret that goes with a request: of the plan it is about, or, for a new plan, that plan's own, and never the old
 * one's. Somebody who is signed in owns what they make by their token, and sends none for it.
 */
export function secretFor(claims: ClaimSecretsPort, person: string, { ref, what, make }: Pick<Effect<"send">, "ref" | "what" | "make">): string | null {
  if (what !== "make") return claims.forPlan(ref);
  return person === NOBODY && make !== null ? claims.forPlan(make.id) : null;
}

/** Whose request it is, asked anew for each one: `token` is the library's answer. A person's plan is never asked for or saved as a stranger's (row 99). */
export function authOf(person: string, now: SignInState, token: TokenAnswer, claimSecret: string | null): RequestAuth | NoToken {
  if (person === NOBODY) return { token: null, claimSecret };
  // Somebody else has signed in since: the token is theirs, and this page's work is not.
  if (now.kind === "signed-out" || (now.kind === "signed-in" && now.personId !== person)) return { kind: "no-token", signedOut: true };
  return token.kind === "token" ? { token: token.token, claimSecret } : { kind: "no-token", signedOut: token.kind === "signed-out" };
}

/** What came back to a request, for the machine; and what Studio's own reading refuses of a plan it gave. */
export function heard(
  { records, studio, claims }: { readonly records: DeviceRecords; readonly studio: Pick<StudioPort, "decode">; readonly claims: ClaimSecretsPort },
  { request, what }: Pick<Effect<"send">, "request" | "what">, auth: RequestAuth | NoToken, answer: Heard,
): { readonly told: Told; readonly issues: readonly StudioIssue[]; readonly sentence: string | null } {
  const asked = "kind" in auth ? null : auth;
  const withToken = asked !== null && asked.token !== null;
  const read = what === "load" ? meaningOfLoadAnswer(answer, withToken) : null;
  const shown = read?.kind === "whole" ? records.shows(read.envelope.document, studio) : { ok: true as const };
  // This browser made the plan, and was read as a stranger because the code alone did not say which one it is (row 9).
  const better = read?.kind === "whole" && asked?.claimSecret === null && claims.forPlan(read.envelope.plan.id) !== null;
  return { told: { type: "answered", request, answer, withToken, shown, better }, issues: shown.ok ? [] : shown.issues, sentence: read?.kind === "denied" ? read.sentence : null };
}
