import type { ConfigurationReviewStatus, PlanDocumentV1 } from "@omnitwin/types";
import type { PlanBrief } from "@omnitwin/types/plan-brief";
import type { PlanNewRequest, PlanSaveRequest, PreviousSaveLanded } from "@omnitwin/types/plan-save";
import type { PlanSendRequest } from "@omnitwin/types/plan-send";
import type { PlanListedText } from "@omnitwin/types/plan-texts";
import type { PageTarget, SignInState, TimerId } from "../../ports/index.js";
import type { ActionId, OutcomeCode, OutcomeKind, ReadOnlyReason, Status, TableSign } from "../../ports/studio-surface.js";
import type { Beside, BridgeRecordV1, Brings, DeviceLook, EventHere, KnownPlan, Placing, PlanAbout, PlanBase, SetAsideNote, Shown, TextEdit } from "../records/types.js";
import type { Scope } from "../records/scope.js";
import type { Heard, WithVenue } from "./answers.js";
import type { BegunHere } from "./beginning.js";
import type { OtherPlan } from "./begun.js";
import type { Fate } from "./judge.js";

// ---------------------------------------------------------------------------
// The save machine's state, what can happen to it, and what it asks for.
// All of it is plain data, so two states can be compared, kept and searched.
// ---------------------------------------------------------------------------

export type Phase = Status["state"];

/** Why unsent work cannot be saved now (5.1), and the two ways a plan can have changed elsewhere. */
export type Cause =
  | "offline" | "unreachable" | "paused" | "signed-out" | "sign-in-or-not-found" | "no-access" | "gone"
  | "refused" | "words-in-doubt" | "too-large" | "saving-not-open"
  | "newer" | "sent";

/** What the reason line speaks of, where the cause alone does not say it. */
export type Reason =
  | { readonly kind: "placement"; readonly pieces: number }
  | { readonly kind: "held" }
  /** The version that "Keep mine" would replace has somebody else's note, which this reader is not shown. */
  | { readonly kind: "note-there" }
  | { readonly kind: "document" }
  | { readonly kind: "pieces"; readonly pieces: number; readonly limit: number }
  | { readonly kind: "size"; readonly bytes: number; readonly limit: number }
  /** A piece's id is another plan's: renewed before the room next starts. */
  | { readonly kind: "identity"; readonly ids: readonly string[] }
  /** A record of the plan's is gone or cannot be read: nothing is sent from a guess. */
  | { readonly kind: "fault" }
  | { readonly kind: "earlier-planner" }
  | { readonly kind: "words-removed" }
  | { readonly kind: "not-furnished" }
  /** The document is of a shape this page cannot read. */
  | { readonly kind: "newer-document" }
  /** A choice stands, and the sign-in has ended. */
  | { readonly kind: "sign-in" }
  /** The server's own sentence, for a sign-in it refused. */
  | { readonly kind: "said"; readonly sentence: string };

/** Where in a plan some of its words stand: on so many of its pieces, and in the details of its event. */
export interface Places { readonly pieces: number; readonly event: boolean }

/** The server's version as one load gave it. */
export interface Loaded {
  readonly about: PlanAbout;
  readonly base: PlanBase;
  readonly document: PlanDocumentV1;
}

/**
 * What the venue wrote when it asked for changes or turned the plan down. It is free text and may name somebody, so a page
 * that has read it keeps it to itself: it is in no record on the device, and in nothing that one tab leaves there for another.
 */
export interface VenuesAnswer {
  readonly status: ConfigurationReviewStatus;
  readonly at: string | null;
  readonly note: string | null;
}

/** What is asked beside the one request that a page has under way. "note": the plan, for the venue's answer alone. "enquiry": the plan, for what became of an enquiry. */
export type AskedBeside = "state" | "new-open" | "note" | "enquiry";

export interface SaveInFlight {
  readonly saveId: string;
  readonly body: PlanSaveRequest;
  readonly chosen: boolean;
  /** An earlier save is asked after, with every listed text left out: it can only be refused (4.6). */
  readonly asksOnly: boolean;
}

/** A send as it leaves: letter for letter the same each time it is asked for, under the one key of its press. */
export interface SendInFlight { readonly key: string; readonly body: PlanSendRequest }

/** The one request that matters now. A state read, or the question whether a new plan can be made, goes beside it. */
export interface Flight {
  /** Its number, or null while it is not on its way. */
  readonly request: number | null;
  /** What it waits for before it goes: the device to keep its id, or its next turn. */
  readonly waits: "record" | "turn" | null;
  readonly what: "load" | "save" | "make" | "withdraw" | "claim" | "send";
  readonly save: SaveInFlight | null;
  readonly send: SendInFlight | null;
  /** How many sendings of it had no answer. */
  readonly tries: number;
  /** How many times in a row it has waited its turn: how long the next wait is. */
  readonly waited: number;
  /** How many times in a row it was told to try again at once. */
  readonly atOnce: number;
  /** Whether a fresh token was asked for already. */
  readonly fresh: boolean;
  /** Whether it was sent once more already, after an answer that said it had been altered. */
  readonly again: boolean;
}

/** A press being carried out. Until it is done, another is not taken. */
export type Pressing = "comes-in" | "mine" | "theirs" | "open-saved-version" | "show-sent-plan" | "restore" | "words-go" | "keep-as-new-plan" | "withdraw-and-keep" | "withdraw" | "bring-along" | "to-account";

/** Why a plan did not go to its venue, or why nobody can say that it did (6.1). The first two are of the name that was typed. */
export type SendStop =
  | "no-name" | "long-name"
  | "not-saved" | "empty" | "moved" | "words-removed" | "words-in-doubt" | "already-there" | "not-open" | "signed-out" | "no-access" | "gone" | "busy"
  /** A fault of this side's: the platform could not take what was sent as a send. */
  | "failed"
  /** The plan is not with the venue, and one press of theirs was never answered. */
  | "not-finished"
  /** The same, and the plan had been with the venue before: nobody can tell from what is read. */
  | "not-known"
  /** It went, and has been taken back or answered since. */
  | "taken-back";

/** One press of "Send it now", for the one send that it is. */
export interface SendPress {
  readonly key: string;
  /** Null when the plan keeps the name it has. */
  readonly name: string | null;
  /** Of the plan as it was on screen then. Null until the device has been looked at since. */
  readonly digest: string | null;
  /** Of the pieces that the plan had then and that cannot be shown here: a person is told of them as a page opens. */
  readonly held: string | null;
  readonly at: string;
}

/** Sending the plan to its venue, as far as this page knows of it. The phase stays the plan's own: a send that fails takes nothing from "Saved". */
export interface SendState {
  /** "asking": the form is open. "passing-on": pressed here, for the tab that sends. The next two are under way with it; the last two are to be read. */
  readonly step: "asking" | "passing-on" | "saving-first" | "sending" | "sent" | "stopped";
  readonly why: SendStop | null;
  readonly press: SendPress | null;
  /** A sending of it had no answer: the venue may have the plan, and nobody here can say. */
  readonly unsaid: boolean;
  /** When the plan went, and the name it went by where the answer has said so. */
  readonly sent: { readonly at: string | null; readonly name: string | null } | null;
  /** The form was shut while it was under way. */
  readonly shut: boolean;
}

/** One line about something that has happened, shown until the next one. */
export type Notice =
  | { readonly kind: "restored"; readonly at: string | null }
  | { readonly kind: "not-checked"; readonly since: string }
  | { readonly kind: "brought-in" }
  /** The same, and it came while the page stood open. */
  | { readonly kind: "came-in" }
  /** They brought an earlier version back, and the page has opened on it: when that one was saved. */
  | { readonly kind: "brought-back"; readonly from: string }
  /** It was not, or nobody can say, and they had shut the sheet that says why. */
  | { readonly kind: "not-brought-back"; readonly known: boolean }
  | { readonly kind: "loaded-again" }
  | { readonly kind: "words-changed"; readonly places: Places }
  /** A version could not be set aside, so nothing was replaced. `full`: the device keeps ten already. */
  | { readonly kind: "not-set-aside"; readonly whose: "mine" | "theirs"; readonly full: boolean }
  /** Theirs was set aside, and the other version did not take its place: something was changed here meanwhile, or the device would not take it. */
  | { readonly kind: "not-replaced"; readonly why: "changed" | "device" }
  | { readonly kind: "saved-version-unread" }
  /** `known`: the server said so. Otherwise nobody can say whether it was. */
  /** Of the send of that time and of no other: `sentAt` is when the plan had gone. */
  | { readonly kind: "not-withdrawn"; readonly known: boolean; readonly sentAt: string | null }
  | { readonly kind: "in-account" }
  | { readonly kind: "not-in-account"; readonly known: boolean; readonly isAtWork?: boolean }
  /** `after`: when it can be asked for again, where the server said so. */
  | { readonly kind: "not-made"; readonly known: boolean; readonly after: string | null }
  | { readonly kind: "words-not-removed" }
  | { readonly kind: "not-restored" }
  | { readonly kind: "not-brought" };

export interface BridgeState {
  readonly phase: Phase;
  readonly cause: Cause | null;
  readonly reason: Reason | null;
  /** When the phase or its cause last changed, for a line of text. The three before it are worked out from what follows (phase.ts). */
  readonly since: string;

  readonly ref: string;
  /** The account's id, or NOBODY. One page holds one person for its life. */
  readonly person: string;
  readonly scope: Scope | null;
  readonly client: { readonly bridge: string; readonly studio: string };
  /** Studio has been given its records. From here on nothing is written to them but just before a reload. */
  readonly started: boolean;
  /** This page is over: another person, or a reload under way. Nothing more is sent. */
  readonly ended: boolean;
  /** The sign-in library has said that this page's person is signed out. */
  readonly personGone: boolean;
  /** Opened with nobody signed in, and somebody has signed in since. The page is nobody's still, for as long as only it has their work. */
  readonly signedInSince: boolean;

  readonly online: boolean;
  readonly visible: boolean;
  readonly keptOn: "device" | "tab";
  /** "held": this tab sends for the scope. "waiting": another does. "alone": the browser has no lock to give, or this tab holds work that no other can send. */
  readonly sender: "held" | "waiting" | "alone";
  /** The lock has been asked for: this tab has it, or waits for it. */
  readonly queued: boolean;
  /** Looked at again while another tab sent, or that tab was found asleep, or opened on records that say something else of the venue than what was read: once this one sends, it asks whether the plan has moved. */
  readonly asksOnceItSends: boolean;

  /** The bridge's own record as it stands on the device. Null until the plan is known. */
  readonly record: BridgeRecordV1 | null;
  /** Of the look the copy was last judged by. `brief`: what of the event would go with it. `counts`: how many there are of each piece. `room`: the room alone, as `PlanBase.layout` has it of a version, for those who are told which version a part of the day goes by (6.8). */
  readonly copy: { readonly digest: string | null; readonly mark: string; readonly pieces: number; readonly event: EventHere; readonly brief: PlanBrief | null; readonly counts?: Readonly<Record<string, number>>; readonly room?: string | null } | null;
  /** A committed change that no look has seen yet. */
  readonly changed: boolean;
  readonly names: readonly string[];
  /** Of those that are never sent, the ones changed since only this tab keeps anything: nobody else has them. */
  readonly onlyHere: readonly string[];
  /** Of the guests, whom a machine of their own keeps (guests.ts). `owes`: something of them is still to go to the platform. `isKept`: nothing of them, nor of what stands beside them, is on this page alone. */
  readonly guests: { readonly owes: boolean; readonly isKept: boolean };
  /** The held set this page's Studio was given. */
  readonly pageToken: string | null;
  readonly beside: Beside;
  /** Work on this plan from when nobody was signed in stands here beside this person's own, and they have not been given it as it is now. */
  readonly nobodys: boolean;
  /** Their own last save that was set aside before they saved from here again: old news by the time this page opened. It is kept until its day, and the page speaks of it no more. */
  readonly pastAside: string | null;
  /** The person has said to go on here, over the earlier planner's draft. */
  readonly goOnHere: boolean;

  readonly flight: Flight | null;
  /** The request beside it. Any other answer to one is an old one. */
  readonly side: { readonly request: number; readonly what: AskedBeside } | null;
  /** The plan is to be read for an enquiry, and waits for the answer to what is asked beside already. */
  readonly enquiryWaits: boolean;
  /** What went with an enquiry last, by any reading of the plan that this page has had. One that was overtaken before it was judged, or that a waiting tab leaves to the one that saves, says so as truly. */
  readonly went: PlanAbout["enquiry"];
  /** What this page has read of the venue's answer. It is said while the plan's record tells of the same one. */
  readonly answer: VenuesAnswer | null;
  /** The answer that was asked for beside, until a minute has gone by. */
  readonly noteAsked: string | null;
  readonly requests: number;
  /** Sending has stopped until the person acts, the plan changes, or the server says otherwise. */
  readonly stopped: { readonly cause: Cause; readonly reason: Reason | null } | null;
  /** The server asked for a wait, and it is not over. */
  readonly paused: boolean;
  /** Ten seconds went by with nothing confirmed. `lastLoss` is how the last answer failed to come. */
  readonly silent: boolean;
  readonly lastLoss: "offline" | "unreachable";
  /** The plan was not given at opening because nobody could say who asks (3.1), or because too many were asked for from here. */
  readonly notGiven: "sign-in" | "too-many" | null;
  /** Opened from the device: no server has been heard on this page. */
  readonly unchecked: boolean;
  /** The last load, until it has been judged. */
  readonly read: Loaded | null;
  /** The revision this device had recorded when a load came back with an older one, and was asked for again. */
  readonly readAgainFor: number | null;
  /** How the plan stood with its venue, as far as this page knew when it asked for it last. Null: it knew nothing yet. */
  readonly askedKnowing: WithVenue | null;
  readonly shown: Shown;
  /** What the last conflict said of the unanswered saves, for the judging that follows it. */
  readonly landed: PreviousSaveLanded | null;
  /** Of the newest version this page knows of: as much of when and by whom it was saved as this reader is told. */
  readonly told: { readonly revision: number; readonly at: string | null; readonly by: string | null } | null;
  /** When the notes were last taken out, as the server told it, and how many removals it then counted: with another count it says nothing. */
  readonly removal: { readonly count: number; readonly notesAt: number } | null;
  /** The server's version a choice is asked about, or the one a press brings in. */
  readonly theirs: Loaded | null;
  readonly pressing: Pressing | null;
  readonly send: SendState | null;
  /** A send that has ended here, for as long as the plan's record on the device does not say so: the key to take out of it, and how the answer said the plan stands. */
  readonly over: { readonly key: string | null; readonly stands: WithVenue | null } | null;
  /** The version being set aside, and whether the device gave it back; or the one being brought back. */
  /** `instead`: the versions that it takes the place of, once the record names it. */
  readonly aside: { readonly note: SetAsideNote; readonly kept: boolean; readonly instead: readonly string[] } | null;
  /** The document the server would not take, and why. The same one is not sent again: brought back by an undo, it is still refused. */
  readonly refused: { readonly digest: string; readonly why: NonNullable<BridgeState["stopped"]> } | null;
  readonly newOpen: boolean | null;
  /** The new plan being made, or asked for and never said to be: pressed again, it is the same one. `unsaid`: an asking of it had no answer. */
  readonly making: { readonly planId: string; readonly unsaid: boolean } | null;
  /** The new plan this page has made, for the tab that was pressed in. */
  readonly made: string | null;
  /** "Keep it as a new plan" was pressed here, and another tab carries it out: where that one goes, this one goes. */
  readonly goesAlong: boolean;

  readonly readOnly: ReadOnlyReason | null;
  /** What Studio last said that its signs say, and the room it said so of. Of any other room they say nothing. */
  readonly signs: { readonly said: readonly TableSign[]; readonly of: string | null } | null;
  /** What a page that was closed for its table numbers was closed with: the newest version known of then, and the room that stood here. */
  readonly numbersOf: { readonly revision: number; readonly digest: string | null } | null;
  /** Something that only a reload can bring in is waiting for one. */
  readonly reload: "newer" | "opened" | "removed" | "held" | "notes" | "fault" | "identity" | null;
  /** The newer version that waits for the page to be at rest, where it can come in with no reload. */
  readonly comes: Loaded | null;
  /** What this page was given of its plan as it opened, and goes by until it is loaded again. */
  readonly fixed: string | null;
  /** They took back what a clash was about. It was saved nowhere, and only this page can do it again: a newer version is offered here, and does not come by itself. */
  readonly tookBack: boolean;
  readonly notice: Notice | null;
  /** The plan that is to be put in an account, by its id: pressed here while a change was being saved, or on the page before this one, ahead of the sign-in. And since when this page has known of it. */
  readonly takes: { readonly plan: string; readonly at: string } | null;
  /** The tab that sends for the plan has been told of that press, and has not said what became of it. */
  readonly passedOn: boolean;
  /** As the account of whoever is signed in here has their name. */
  readonly called: string | null;
  /** The page before this one was left to open on this revision, which was made from the version saved at `from`. */
  readonly broughtBack: BroughtBack | null;
  /** On a page whose address named no plan: when this one was begun here, and which other one was. Said until they change something. */
  readonly begunHere: BegunHere | null;
  readonly askedToKeep: boolean;
  readonly timers: Readonly<Partial<Record<TimerId, number>>>;
}

/** An earlier version that was brought back: the revision it stands as, and when the one it was made from was saved. */
export interface BroughtBack { readonly plan: string; readonly revision: number; readonly from: string }

/** Why the device was looked at. "placed" is the first look at a version just placed; "took-over" is this tab's when it becomes the one that sends; "answered" comes before anything is done about a save's answer; "peek" reads and decides nothing. */
export type LookWhy = "open" | "placed" | "judge" | "send" | "mine" | "let-go" | "restore" | "bring" | "words-stay" | "words-go" | "took-over" | "answered" | "comes-in" | "came-in" | "peek";

/** What a save was answered. */
export interface SaveAnswer { readonly answer: Heard; readonly withToken: boolean }

/**
 * What was made here at this plan with nobody signed in, and that this person would not see (row 60): work that the
 * platform has not confirmed, versions set aside, and records that are never sent and that they have none of. `plan`:
 * the work itself is there to be given. `rest`: what is beside it. With the marks of what stood under both scopes.
 */
export interface LeftBefore extends Brings { readonly from: Scope; readonly rest: boolean; readonly versions: readonly string[]; readonly over: readonly [string, string] }

export type BridgeEvent = { readonly at: string } & (
  | { readonly type: "looked"; readonly why: LookWhy; readonly save: SaveAnswer | null; readonly look: DeviceLook; readonly beside: BridgeState["beside"]; readonly before: LeftBefore | null; readonly shown: Shown; readonly spareId: string }
  /** A copy of what was made here with nobody signed in stands under this person's own scope now, or could not be put there. */
  | { readonly type: "brought-along"; readonly ok: boolean }
  | { readonly type: "committed"; readonly names: readonly string[]; readonly present: readonly string[] }
  | { readonly type: "recorded"; readonly ok: boolean; readonly saveIds: readonly string[]; readonly sendKey: string | null }
  | { readonly type: "placed"; readonly as: "placed" | "moved" | "refused" }
  /** The version of this id is set aside, or could not be: `mark` is then null. */
  /** `isAtRest`: as Studio says it at that moment. */
  | { readonly type: "set-aside"; readonly id: string; readonly mark: string | null; readonly isAtRest: boolean }
  | { readonly type: "found-aside"; readonly record: BridgeRecordV1 | null }
  /** `ok` is false when the device would not take it: the words are there still, and nothing of the copy is sent. */
  | { readonly type: "cleaned"; readonly ok: boolean; readonly places: Places }
  | { readonly type: "renewed"; readonly ok: boolean }
  /** Null when this browser would not keep the new plan's secret. */
  | { readonly type: "new-plan-named"; readonly planId: string | null }
  | { readonly type: "timer"; readonly id: TimerId }
  /** `better`: this browser holds the plan's own secret, and the request went without it. */
  | { readonly type: "answered"; readonly request: number; readonly answer: Heard; readonly withToken: boolean; readonly shown: Shown; readonly better: boolean }
  | { readonly type: "page"; readonly what: "visible" | "hidden" | "online" | "offline" | "restored" }
  | { readonly type: "sign-in"; readonly state: SignInState }
  /** `about`: for a press made in another tab, the version its choice was about when it was pressed. */
  | { readonly type: "chosen"; readonly action: ActionId; readonly spareId: string; readonly about?: string | null }
  /** The form of a send is opened, or shut. */
  | { readonly type: "send-form"; readonly open: boolean }
  /** "Send it now": the name as it stands in the field, and the key this press goes by. `isBehind`: another tab had changed the plan, and the screen it was pressed at did not show it yet. */
  | { readonly type: "send-pressed"; readonly key: string; readonly name: string; readonly isBehind: boolean }
  /** The same, pressed in another tab at this plan. */
  | { readonly type: "send-passed-on"; readonly press: SendPress }
  | { readonly type: "kept-on"; readonly keptOn: "device" | "tab" }
  | { readonly type: "guests-stand"; readonly guests: BridgeState["guests"] }
  | { readonly type: "other-tab"; readonly names: readonly string[]; readonly cleared: boolean }
  /** What the sending tab says it knows. */
  | { readonly type: "told"; readonly facts: TabFacts }
  /** This tab holds the plan's lock now, or has lost it. */
  | { readonly type: "sender"; readonly has: boolean }
  /** Another tab asks the one that sends for what it knows. */
  | { readonly type: "asked" }
  /** What Studio's own signs say, of the room that stands here now. */
  | { readonly type: "signs"; readonly signs: readonly TableSign[] }
  /** Studio's busy signal says that nothing is under way. */
  | { readonly type: "idle" }
  /** Nobody can say what became of an enquiry, or the platform takes none. */
  | { readonly type: "reads-of-enquiry" }
  /** An earlier version stands at the platform, as they asked: this page is one behind. */
  | { readonly type: "brought-back"; readonly atRest: boolean }
  /** What became of one while the sheet was shut. Null: they have opened it, and read it there. */
  | { readonly type: "not-brought-back"; readonly known: boolean | null }
);

/** What the tab that sends knows of the saving and the others cannot read off the device. Each tab works its state out from it by the same rule. */
export type TabFacts = Pick<BridgeState, "stopped" | "paused" | "silent" | "lastLoss" | "unchecked" | "told" | "newOpen" | "readOnly" | "notice" | "made" | "send">;

export type BridgeEffect =
  /** Read what stands under the scope, and compose it. Answered at once, as every effect on the device's records but the ones on versions set aside is. */
  | { readonly type: "look"; readonly scope: Scope; readonly why: LookWhy; readonly save: SaveAnswer | null }
  | { readonly type: "record"; readonly scope: Scope; readonly record: BridgeRecordV1 }
  | { readonly type: "send"; readonly request: number; readonly what: Flight["what"] | AskedBeside; readonly ref: string; readonly fresh: boolean; readonly save: SaveInFlight | null; readonly make: PlanNewRequest | null; readonly send: SendInFlight | null }
  | { readonly type: "timer"; readonly id: TimerId; readonly afterMs: number | null }
  | { readonly type: "set-aside"; readonly scope: Scope; readonly note: SetAsideNote; readonly version: "copy" | Loaded }
  | { readonly type: "find-aside"; readonly scope: Scope; readonly id: string }
  | { readonly type: "forget-aside"; readonly scope: Scope; readonly id: string }
  | { readonly type: "place"; readonly placing: Placing }
  /** 4.6, over the copy and every version set aside. */
  | { readonly type: "clean"; readonly scope: Scope; readonly read: Pick<Loaded, "base" | "document">; readonly notesRemovedAt: number; readonly fate: Fate }
  /** 4.6, over the versions set aside alone: a tab that had the only record of them has gone. */
  | { readonly type: "clean-aside"; readonly scope: Scope; readonly read: Pick<Loaded, "base" | "document">; readonly notesRemovedAt: number | null }
  /** The words in doubt go. Then a reload. */
  | { readonly type: "reword"; readonly scope: Scope; readonly over: string; readonly edits: readonly TextEdit[]; readonly record: BridgeRecordV1 }
  | { readonly type: "renew"; readonly scope: Scope; readonly ids: readonly string[] }
  /** An id for a plan that this person is about to make. */
  | { readonly type: "name-new-plan"; readonly person: string }
  /** A plan that was to be made and was not: its copy goes. */
  | { readonly type: "drop"; readonly scope: Scope }
  /** `server`: the version this person's own copy is, whose words have gone where nobody's versions may have them still. */
  | { readonly type: "bring-along"; readonly to: Scope; readonly before: LeftBefore; readonly server: PlanBase }
  /** Work of nobody's goes to the server in this person's name, with these texts. */
  | { readonly type: "sent-for-nobody"; readonly scope: Scope; readonly texts: readonly PlanListedText[] }
  | { readonly type: "renew-into"; readonly from: Scope; readonly to: Scope; readonly record: BridgeRecordV1 }
  /** The one sender's lock is asked for, or taken from a tab that does not answer. */
  | { readonly type: "hold"; readonly scope: Scope; readonly take: boolean }
  /** It is given back, or not waited for any more. */
  | { readonly type: "release" }
  /** Studio may start, or may not. Once for each page. */
  | { readonly type: "start"; readonly kind: OutcomeKind; readonly code: OutcomeCode }
  | { readonly type: "remember"; readonly plan: KnownPlan; /** Who has made it by "Keep it as a new plan": it is one that they have begun. `insteadOf`: the plan it was made of, where that is out of their reach. */ readonly begunBy?: { readonly person: string; readonly insteadOf: string | null } }
  | { readonly type: "reload"; readonly as: "itself" | "nobody" | "without-sign-in" }
  /** `takes`: the plan that the page they come back to is to put in their account, and for whom: null for whoever signs in now, where nobody was. */
  | { readonly type: "go"; readonly to: PageTarget; readonly takes?: { readonly plan: string; readonly for: string | null } }
  /** Another plan that was begun here, which this page has named. */
  | { readonly type: "open-other"; readonly other: OtherPlan }
  /** The plan is in somebody's account: the copy that was made here with nobody signed in is not for whoever comes next (8.7). */
  | { readonly type: "in-an-account"; readonly scope: Scope }
  /** For the tab that sends: a press made in this one, or the wish of one that has just opened to be told what it knows. */
  | { readonly type: "ask-sender"; readonly action: ActionId | "facts"; readonly about: string | null }
  /** "Send it now" was pressed in this tab: the one that sends carries it out. */
  | { readonly type: "pass-on"; readonly press: SendPress }
  | { readonly type: "keep-storage" };

/** What a page knows before it has asked anybody anything. */
export interface Opened {
  /** Told by the page before this one, where they had brought an earlier version back in it. */
  readonly broughtBack?: BroughtBack | null;
  /** And where they had pressed "Save to an account" in it, and somebody is signed in now: the plan's id. */
  readonly takes?: string | null;
  readonly called?: string | null;
  readonly begunHere?: BegunHere | null;
  readonly ref: string;
  readonly person: string;
  readonly known: KnownPlan | null;
  readonly online: boolean;
  readonly visible: boolean;
  readonly client: BridgeState["client"];
  readonly locks: boolean;
}
