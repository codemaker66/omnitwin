import { PLAN_VIEW_LINK_LIMIT, PlanViewLinkSchema, type MakePlanLink, type PlanViewLink } from "@omnitwin/types";
import { isRecord, refusalOf, type Heard } from "./answers.js";

// ---------------------------------------------------------------------------
// Links that only show the plan (contract 6.5): a machine of its own, beside
// the one that saves, for it writes nothing of the plan and nothing on the
// device. One thing is asked at a time. What comes back is the only thing that
// says a link was made or stopped; where nothing comes back it is asked again,
// for the same link, and then nobody is told more than is known.
//
// The page chooses a link's address, and the platform keeps only its mark. So
// the address stands in this page for as long as it is open, and nowhere else:
// not on the device, and in nothing that is written down.
// ---------------------------------------------------------------------------

/** The waits before a second and a third asking. After that the person is told, and presses again if they like. */
const WAITS_MS = [1_000, 3_000] as const;

export type ShareWhat = "read" | "make" | "stop";

/** Why the last thing asked for came to nothing. "no-answer": nobody can tell whether it did. */
export type ShareTrouble =
  | { readonly why: "offline" | "no-answer"; readonly what: ShareWhat; readonly link: string | null }
  | { readonly why: "busy"; readonly what: ShareWhat; readonly link: string | null; readonly seconds: number | null }
  | { readonly why: "not-stopped"; readonly link: string | null }
  | { readonly why: "limit" | "room-gone" | "not-made" | "taken" | "signed-out" | "not-theirs" };

export interface ShareAsk {
  readonly request: number;
  readonly what: ShareWhat;
  /** The link it is about; `make` is the one to be made, with its address. */
  readonly link: string | null;
  readonly make: MakePlanLink | null;
  /** How often it has been asked. */
  readonly tries: number;
  /** A sign-in that was not taken is shown once more with a new token. */
  readonly fresh: boolean;
}

export interface ShareState {
  readonly isOpen: boolean;
  /** The ones that work, as last read; null before that. */
  readonly links: readonly PlanViewLink[] | null;
  /** The secret part of the addresses that this page chose, by link. */
  readonly tokens: Readonly<Record<string, string>>;
  readonly ask: ShareAsk | null;
  /** What stands above is to be read again as soon as nothing else is asked. */
  readonly isStale: boolean;
  /** The last reading of the list came to nothing: what stands in it may not be all. */
  readonly isUnread: boolean;
  /** Whether the venue uses the plan's room, as last read. No link opens anything while it does not. */
  readonly roomInUse: boolean;
  readonly trouble: ShareTrouble | null;
  /** What the last press came to, until the next. `made`: when a link that has been stopped was made, by which it is told from the others. */
  readonly done: { readonly what: "made"; readonly link: string } | { readonly what: "stopped"; readonly link: string; readonly made: string | null } | null;
  /** The link last asked for, while nobody can tell whether it was made: the next press is for that one, and never for a second. */
  readonly unsure: MakePlanLink | null;
  /** The last asking had no answer, and the next one comes by itself. */
  readonly waits: boolean;
  readonly requests: number;
}

export const NOT_SHARING: ShareState = { isOpen: false, links: null, tokens: {}, ask: null, isStale: false, isUnread: false, roomInUse: true, trouble: null, done: null, unsure: null, waits: false, requests: 0 };

/** The platform has said that the plan is not theirs to share, and nothing it said since takes that back. */
export const isRefused = ({ trouble }: ShareState): boolean => trouble?.why === "not-theirs";

/** An address stands in the open sheet, or is on its way there. The page is where it is, and the only place. */
export const holdsAnAddress = ({ isOpen, tokens, ask, unsure }: ShareState): boolean => isOpen && (Object.keys(tokens).length > 0 || ask?.what === "make" || unsure !== null);

export type ShareEvent =
  | { readonly type: "opened" | "shut" | "looked-again" | "waited" }
  | { readonly type: "make"; readonly spare: MakePlanLink; readonly online: boolean }
  | { readonly type: "stop"; readonly link: string; readonly online: boolean }
  | { readonly type: "answered"; readonly request: number; readonly answer: Heard };

export type ShareEffect =
  | { readonly type: "ask"; readonly ask: ShareAsk }
  | { readonly type: "wait"; readonly afterMs: number }
  /** The plan's own machine finds out how it stands with whoever is here, and says so at the plan's line. */
  | { readonly type: "check-plan" };

export interface Shared { readonly state: ShareState; readonly effects: readonly ShareEffect[] }

const still = (state: ShareState): Shared => ({ state, effects: [] });

function asks(state: ShareState, of: Pick<ShareAsk, "what" | "link" | "make">, tries = 1, fresh = false): Shared {
  const { what, link, make } = of;
  const ask: ShareAsk = { request: state.requests + 1, what, link, make, tries, fresh };
  return { state: { ...state, ask, requests: ask.request, waits: false, ...(what === "read" ? { isStale: false } : {}) }, effects: [{ type: "ask", ask }] };
}

const READ = { what: "read", link: null, make: null } as const;

const madeAt = ({ links }: ShareState, link: string): string | null => links?.find(({ id }) => id === link)?.createdAt ?? null;

/** A press does not wait for a list that is being read: that is read again after it. */
const isPressed = ({ ask }: ShareState): boolean => ask !== null && ask.what !== "read";
const setsAside = (state: ShareState): ShareState => ({ ...state, ask: null, isStale: state.isStale || state.isUnread || state.ask !== null, trouble: null, done: null });

/** Nothing is asked any more: what is to be read again is read now, for a sheet that somebody looks at. */
function rests(state: ShareState): Shared {
  const now = { ...state, ask: null };
  return now.isStale && now.isOpen ? asks(now, READ) : still(now);
}

export function share(state: ShareState, event: ShareEvent): Shared {
  switch (event.type) {
    case "opened":
    case "looked-again": {
      if (event.type === "looked-again" && !state.isOpen) return still(state);
      const now = { ...state, isOpen: true, isStale: true };
      return state.ask === null ? rests(now) : still(now);
    }
    // What has been asked for goes on, and stands there when the sheet is opened again. What they have read does not; but
    // a plan that is not theirs to share does not become so because they shut the sheet.
    case "shut": return still({ ...state, isOpen: false, ...(state.ask === null && !isRefused(state) ? { trouble: null, done: null } : {}) });
    case "waited": return state.ask === null || !state.waits ? still(state) : asks(state, state.ask, state.ask.tries + 1);
    case "make": {
      if (isPressed(state) || !state.isOpen) return still(state);
      if (!event.online) return still({ ...state, done: null, trouble: { why: "offline", what: "make", link: null } });
      const make = state.unsure ?? event.spare;
      return asks({ ...setsAside(state), unsure: make }, { what: "make", link: make.id, make });
    }
    case "stop":
      if (isPressed(state) || !state.isOpen || state.links?.some(({ id }) => id === event.link) !== true) return still(state);
      if (!event.online) return still({ ...state, done: null, trouble: { why: "offline", what: "stop", link: event.link } });
      return asks(setsAside(state), { what: "stop", link: event.link, make: null });
    case "answered": return state.ask?.request === event.request ? answered(state, state.ask, meaningOf(state.ask, event.answer)) : still(state);
  }
}

type Meaning =
  | { readonly kind: "read"; readonly links: readonly PlanViewLink[]; readonly roomInUse: boolean }
  | { readonly kind: "made"; readonly link: PlanViewLink }
  | { readonly kind: "stopped" | "taken" | "lost" }
  | { readonly kind: "trouble"; readonly trouble: ShareTrouble };

/** Like every answer it speaks only when it is ours; anything else has said nothing about the link. */
function meaningOf({ what, link }: ShareAsk, answer: Heard): Meaning {
  const trouble = (of: ShareTrouble): Meaning => ({ kind: "trouble", trouble: of });
  if (answer.kind === "no-token") return answer.signedOut ? trouble({ why: "signed-out" }) : { kind: "lost" };
  if (answer.kind === "none") return { kind: "lost" };
  // An answer with no body has none to be cut short.
  if (what === "stop" && answer.status === 204) return { kind: "stopped" };
  const data = answer.isJson && isRecord(answer.json) ? answer.json["data"] : undefined;
  if (what === "read" && answer.status === 200) {
    const read = PlanViewLinkSchema.array().safeParse(data);
    return read.success ? { kind: "read", links: read.data, roomInUse: !isRecord(answer.json) || answer.json["roomInUse"] !== false } : { kind: "lost" };
  }
  if (what === "make" && answer.status === 201) {
    const read = PlanViewLinkSchema.safeParse(data);
    return read.success && read.data.id === link ? { kind: "made", link: read.data } : { kind: "lost" };
  }
  const refusal = refusalOf(answer);
  if (refusal === null) return { kind: "lost" };
  switch (`${String(refusal.status)} ${refusal.code}`) {
    case "409 VIEW_LINK_LIMIT": return trouble({ why: "limit" });
    case "409 PLAN_ROOM_NOT_IN_USE": return trouble({ why: "room-gone" });
    case "409 PLAN_LINK_ID_TAKEN": return { kind: "taken" };
    // It is not one of this plan's, so nobody opens the plan by it.
    case "404 PLAN_LINK_NOT_FOUND": return { kind: "stopped" };
    case "403 PLAN_NOT_YOURS_TO_SHARE":
    case "403 PLAN_NOT_YOURS":
    case "404 PLAN_NOT_FOUND": return trouble({ why: "not-theirs" });
    default:
  }
  if (refusal.status === 401) return trouble({ why: "signed-out" });
  if (refusal.status === 403) return trouble({ why: "not-theirs" });
  return refusal.status === 429 ? trouble({ why: "busy", what, link, seconds: refusal.seconds }) : { kind: "lost" };
}

function answered(state: ShareState, ask: ShareAsk, meaning: Meaning): Shared {
  const { trouble, unsure } = state;
  const without = (link: string | null): Pick<ShareState, "links" | "tokens"> => ({
    links: state.links?.filter(({ id }) => id !== link) ?? null,
    tokens: Object.fromEntries(Object.entries(state.tokens).filter(([id]) => id !== link)),
  });
  switch (meaning.kind) {
    case "read": {
      const { links, roomInUse } = meaning;
      const works = (link: string | null): boolean => links.some(({ id }) => id === link);
      // The answer to the press was lost, and the list has the link: it was made, and this page has its address.
      const wasMade = unsure !== null && works(unsure.id);
      const tokens = Object.fromEntries(Object.entries({ ...state.tokens, ...(wasMade ? { [unsure.id]: unsure.token } : {}) }).filter(([id]) => works(id)));
      // As for a stop, whatever became of it: the link is not among those that work.
      const wasToStop = linkToStop(trouble);
      const stopped = works(wasToStop) ? null : wasToStop;
      const done: ShareState["done"] = wasMade ? { what: "made", link: unsure.id } : stopped !== null ? { what: "stopped", link: stopped, made: madeAt(state, stopped) }
        : state.done?.what === "made" && !works(state.done.link) ? null : state.done;
      return rests({ ...state, links, roomInUse, tokens, done, isUnread: false, unsure: wasMade ? null : unsure, trouble: afterReading(trouble, wasMade, unsure, links) });
    }
    case "made": {
      const { link } = meaning;
      const { links, tokens } = without(link.id);
      return rests({
        ...state, links: [link, ...links ?? []], tokens: { ...tokens, ...(ask.make === null ? {} : { [link.id]: ask.make.token }) },
        isStale: state.isStale || links === null, unsure: null, trouble: null, done: { what: "made", link: link.id },
      });
    }
    case "stopped": return rests({ ...state, ...without(ask.link), trouble: null, done: ask.link === null ? null : { what: "stopped", link: ask.link, made: madeAt(state, ask.link) } });
    // It was made, and has been stopped since from another page. The next press asks for a new one.
    case "taken": return rests({ ...state, isStale: true, unsure: null, trouble: { why: "taken" } });
    case "trouble": {
      const { why } = meaning.trouble;
      if (why === "signed-out" && !ask.fresh) return asks(state, ask, ask.tries, true);
      // Whoever may not see the plan any more is shown no link to it.
      if (why === "signed-out" || why === "not-theirs") {
        return { state: { ...NOT_SHARING, isOpen: state.isOpen, requests: state.requests, trouble: meaning.trouble }, effects: [{ type: "check-plan" }] };
      }
      // An earlier asking may still be on its way. So the next press is for the same link, whatever this one was told.
      // What became of a press stands over what became of reading the list after it.
      return rests(ask.what === "read" ? unread(state, meaning.trouble) : { ...state, trouble: meaning.trouble, isStale: state.isStale || why === "limit" || why === "room-gone" });
    }
    case "lost": {
      const wait = WAITS_MS[ask.tries - 1];
      if (wait !== undefined) return { state: { ...state, waits: true }, effects: [{ type: "wait", afterMs: wait }] };
      if (ask.what === "read") return rests(unread(state, { why: "no-answer", what: "read", link: null }));
      // The list is asked for after it, and says what it can.
      return rests({ ...state, isStale: true, trouble: { why: "no-answer", what: ask.what, link: ask.link } });
    }
  }
}

/** Read again when they ask for it, come back to it or press something: never by itself, one time after another. */
const unread = (state: ShareState, trouble: ShareTrouble): ShareState => ({ ...state, isStale: false, isUnread: true, trouble: state.trouble ?? trouble });

/** The link that they pressed to stop, and that nobody has said is stopped. */
const linkToStop = (trouble: ShareTrouble | null): string | null => (trouble?.why === "not-stopped" || (trouble !== null && "what" in trouble && trouble.what === "stop") ? trouble.link : null);

/**
 * What the list settles. It is given to whoever may share the plan, and to nobody whose sign-in has ended. A link that was
 * asked for and is not in it may still be made by a request that is on its way. A press with no connection did nothing,
 * and that is still so once the connection is back.
 */
function afterReading(trouble: ShareTrouble | null, wasMade: boolean, unsure: MakePlanLink | null, links: readonly PlanViewLink[]): ShareTrouble | null {
  if (trouble === null || wasMade || trouble.why === "signed-out" || trouble.why === "not-theirs") return null;
  const wasToStop = linkToStop(trouble);
  if (wasToStop !== null && !links.some(({ id }) => id === wasToStop)) return null;
  if (trouble.why === "offline") {
    if (trouble.what === "make") return unsure === null ? { why: "not-made" } : { why: "no-answer", what: "make", link: unsure.id };
    return trouble.what === "stop" ? { why: "not-stopped", link: trouble.link } : null;
  }
  if (trouble.why === "no-answer" || trouble.why === "busy") return trouble.what === "read" ? null : trouble;
  // Whether the room is in use now, the list has just said.
  if (trouble.why === "room-gone") return null;
  // One of them has stopped meanwhile. The press made none all the same.
  return trouble.why === "limit" && links.length < PLAN_VIEW_LINK_LIMIT ? { why: "not-made" } : trouble;
}
