/**
 * The planner's kit: the guest list pages' state.
 *
 * Holds the list being worked on, saves it to the planner's own device a
 * moment after each change, and keeps a short undo history. This is the only
 * caller of the device store (`lib/guest-list/store.ts`); nothing here talks
 * to a server. No action rejects or throws to its caller, and nothing here
 * logs or puts a guest's text into an error.
 */

import { create, type StoreApi, type UseBoundStore } from "zustand";
import { emptyGuestList, type GuestList } from "../lib/guest-list/model.js";
import {
  anotherSheet,
  sameStamp,
  stampOf,
  type GuestListStore,
  type Opened,
  type Saved,
  type SaveOptions,
  type Stamp,
  type ListView,
} from "../lib/guest-list/store.js";

/** A change is written to the device within this long of being made. */
export const AUTOSAVE_MS = 600;
/** How many changes undo can step back through. */
export const UNDO_STEPS = 30;

export type KitPhase = "opening" | "ready" | "unreadable";

export type KitNotice =
  | null
  | { readonly kind: "repaired"; readonly unseated: number }
  /** A save here went over a copy another tab had kept. */
  | { readonly kind: "other-tab" }
  /** The list this page held is no longer stored: an empty one was taken, and nothing was written back. */
  | { readonly kind: "removed-elsewhere" }
  /**
   * The list this page held was deleted in another tab, and a list started there since is stored: the
   * page took that one up in its place, and its own last change, made to the deleted list, was not kept.
   */
  | { readonly kind: "replaced-elsewhere" }
  /** The list was deleted in this tab, and a list another tab stored since has been taken up. */
  | { readonly kind: "added-after-delete" }
  /** This page's own sweep removed the list, past its removal day: an empty one was taken. */
  | { readonly kind: "removed-by-rule" }
  /**
   * A print's save gave way to another tab's list: the sheet printed was of an older copy. With
   * `byBrowserPrint`, it is said after a dialog of the Print button during whose press the
   * browser's own Print command printed too: that printout is the one meant, not the dialog's.
   */
  | { readonly kind: "print-of-older-copy"; readonly byBrowserPrint?: boolean }
  /** The device refused a delete asked for here: the list is still kept, and still on the page. */
  | { readonly kind: "not-deleted" }
  /**
   * Another tab is at work on the list: a change here is not kept yet. It is tried again while a
   * kit page is open. With `printHeld`, a press of the Print button was stopped by it as well:
   * nothing was printed. That form is said only when the planner's own change waits, no print's
   * record waits with it and no save is on its way.
   */
  | { readonly kind: "other-tab-busy"; readonly printHeld?: boolean }
  /** The Print button stopped before the dialog, as another tab was busy with the list or kept changing it, or a delete asked for here was still going: nothing was printed, and nothing of the press is left waiting. */
  | { readonly kind: "print-held" }
  /** The page left this plan with a change waiting while another tab was busy with the list: that change was not kept. */
  | { readonly kind: "last-change-not-kept" };

export interface ApplyOptions {
  /** False for a change undo does not step back through. */
  readonly undo?: boolean;
  /**
   * For a change that gives way to another tab: while every change waiting is
   * such a change, the save writes nothing over a copy another tab has kept.
   * The page takes their list up instead and says so, and what this change
   * means on their list (this function's answer) is saved in its place: it
   * gives way in its turn to any copy stored since, until it lands.
   */
  readonly ifOtherCopy?: (theirs: GuestList) => GuestList;
}

/**
 * What a kit page tells the page state each time it mounts: whether the sweep
 * that mount ran first removed this plan's list (it was past its removal day).
 */
export interface MountRead {
  readonly sweptHere: boolean;
}

/**
 * One press of the Print button: what it recorded, what it met, and what it saw just before it
 * recorded. The page state makes one as the press begins (`beginPrint`), sets `otherPrint` when
 * the browser's own Print command prints meanwhile (`browserPrinting`), and reads it as the press
 * ends.
 */
export interface PrintPress {
  /** The page's list just before the press last recorded its print, and just after. Null until it records. */
  before: GuestList | null;
  recorded: GuestList | null;
  /** A change was already waiting to be kept, or being kept, when the press recorded a print. */
  waitingBefore: boolean;
  /** The word that a printout was made from an older copy was already showing when the press first recorded: it is an earlier print's. */
  olderCopySaid: boolean;
  /** The browser's own Print command recorded a print while the press was running: that sheet did go out. */
  otherPrint: boolean;
}

/**
 * How a run of saves ended. `busy` is true only when it ended on another tab
 * being busy with the list: the run's last save wrote nothing, and the change
 * still waits. Earlier saves of the same run may have landed: a run saves
 * again when a change is made while one of its saves is on its way. It is
 * false at every other end: kept, not kept, the list found gone, nothing to
 * save, or the list being erased.
 */
interface SaveEnd {
  readonly busy: boolean;
}

/** What `flush` answers: how the last run of saves it waited for ended. */
export type Flushed = SaveEnd;

/**
 * What `compareWithKept` answers. "same": the list on the page is the copy the
 * device holds, or the device holds none. "busy": another tab is at work on the
 * lists, and a change here still waits. "not-seen": the device could not be
 * read just now, or it refuses the change that waits here and holds a copy this
 * page has not loaded.
 */
export type Compared = "same" | "busy" | "not-seen";

const NOT_BUSY: SaveEnd = { busy: false };
const BUSY: SaveEnd = { busy: true };

export interface GuestListState {
  readonly planId: string | null;
  readonly phase: KitPhase;
  readonly list: GuestList | null;
  /** False while the device is not keeping the list. */
  readonly kept: boolean;
  /**
   * Means something only while `kept` is false: a copy this page opened or saved earlier is still
   * stored, without the changes the device refused since. Names removed since are still in it.
   */
  readonly earlierKept: boolean;
  /** A delete asked for here is going. The page takes no change and no Undo until it has ended. */
  readonly deleting: boolean;
  /**
   * The device could not be read when this plan was opened, so a list may be
   * kept there that this page has not seen. Until a read succeeds, nothing
   * here writes to the device or erases it.
   */
  readonly unread: boolean;
  readonly notice: KitNotice;
  readonly canUndo: boolean;
  /**
   * Counts the lists `refresh` has taken up from another tab (an empty one
   * included), so a page can clear what it was saying about the list before.
   */
  readonly takeUps: number;
  /** Counts the saves of this page that went over a copy another tab had kept: that copy is no longer stored. */
  readonly keptOver: number;
  /**
   * Opens a plan's list from the device. A page passes `mount` when its own
   * sweep ran first: when that sweep removed this plan's list and nothing is
   * stored, the empty list comes with a notice that the rule removed it.
   */
  open(planId: string, store: GuestListStore, now?: () => string, mount?: MountRead): Promise<void>;
  apply(change: (list: GuestList) => GuestList, opts?: ApplyOptions): void;
  undo(): void;
  dismissNotice(): void;
  /**
   * For "unreadable": removes the stored value that cannot be read and begins
   * a new list. A list another tab has stored there since is never erased: it
   * is taken up instead.
   */
  startAgain(): Promise<void>;
  /**
   * Deletes the list from the device and answers whether it is gone. Only a
   * delete that took leaves an empty list on the page. When the device refuses
   * it, the list is still kept: the page shows what is kept, never an empty
   * list over it, and says it could not be deleted. While it goes, no change is taken (`deleting`).
   *
   * Only the copy this page loaded or saved last is deleted. When another tab's
   * list is found stored in its place, nothing is deleted: that list is taken
   * up as `refresh` takes it (`takeUps`), and the answer is false.
   */
  eraseList(): Promise<boolean>;
  /**
   * Before a delete: keeps what waits here, then reads the device again, so
   * that what goes is the list the question was asked about. Another tab's
   * list is taken up (`takeUps`), or has been saved over by what waited here
   * (`keptOver`). Anything but "same" says that this could not be seen, and
   * nothing is to be deleted. A device that refuses to keep a change can still
   * be asked to delete the copy it holds, so there the change is left waiting.
   */
  compareWithKept(): Promise<Compared>;
  /**
   * Saves now if anything is unsaved, and answers how the last run of saves
   * this call waited for ended: the run already going when it was called, then
   * the run it started itself, if it started one. With no run to wait for, the
   * answer is not busy. It is that run's own answer, never read from the page
   * state afterwards, so a try another caller starts as the run ends cannot
   * change it.
   */
  flush(): Promise<Flushed>;
  /**
   * Whether anything is still waiting: a change waiting to be kept or being
   * kept (true from a change until its save has finished), or a delete asked
   * for here still going (true from the asking until the delete has ended,
   * done or refused). While it is, the page state asks the browser to confirm
   * before the tab is closed or reloaded, whatever page of the app is showing:
   * but for a list the planner has downloaded on a device that is not keeping
   * it (`listDownloaded`), which changes what is asked and not this answer.
   */
  changeWaiting(): boolean;
  /**
   * The planner has just downloaded the list as a file. The file holds the
   * guests' names, their parties, table numbers and seats; it does not hold
   * the event's name, its date or the tables' own names. On a device that is
   * not keeping the list (it refuses to, or could not be read), the file
   * stands in for the list, so the browser is no longer asked before the tab
   * goes over a change that only waits there. That stands only while the
   * device is not keeping the list, and only until the next ordinary change
   * (a print's record is not one: it changes nothing the file holds). It
   * ends where the page finds the device keeping a list after all: a save
   * of its own lands, it takes up a list another tab has kept (as a save
   * gives way to it, or on a later read), the list is found removed, a
   * later read finds nothing stored on a device that could not be read, or
   * a delete is refused. A read alone does not end it: a device can answer
   * reads and refuse this tab's writes. Where the device is keeping the
   * list, nothing changes.
   */
  listDownloaded(): void;
  /**
   * A press of the Print button begins: a press with nothing recorded and
   * every flag false. It belongs to the plan open at this moment.
   */
  beginPrint(): PrintPress;
  /**
   * Records the press's print by `record` (the page's own), and notes on the
   * press what it saw just before: on its first record, whether the word that
   * a printout was made from an older copy was already showing; on every
   * record, whether a change was already waiting to be kept or being kept
   * (once noted, that stands), and the page's list just before and just after.
   */
  recordPress(press: PrintPress, record: () => void): void;
  /**
   * The browser's own Print command is about to record a print: a sheet is
   * going out now. Every press of the Print button still going on this plan
   * is told so (`otherPrint`), wherever the planner is by then: a press
   * outlives the paper it was pressed on. And a showing word that nothing was
   * printed stops being so: alone, it is put away; said with the busy words,
   * it leaves the plain busy words.
   */
  browserPrinting(): void;
  /**
   * The press's dialog is about to open. The sheet it prints is the one to
   * use, so a showing word that a printout was made from an older copy is put
   * away. Unless the browser's own Print command printed during this press:
   * that sheet may be the one the word speaks of, so the word stays, in the
   * form that names it (`byBrowserPrint`). And busy words that also say
   * nothing was printed (`printHeld`) become the plain busy words: a sheet is
   * going out now, and what still waits is still said. Nothing for a press
   * begun on another plan.
   */
  printMade(press: PrintPress): void;
  /**
   * The press ended and no dialog opened. `held` is true when the button
   * stopped with the paper still on the screen (a save of the press found
   * another tab busy, something still waited behind a delete asked for in
   * this tab, or the press reached its limit of records); false when the
   * planner left the paper or the list was found gone. `busy` is whether the
   * press's last flush was answered busy.
   *
   * Nothing was printed, so what this press alone left is taken back or put
   * away. Alone means: it recorded a print, nothing was waiting when it did,
   * and the browser's own Print command recorded none meanwhile. There are
   * two cases, both for a record still waiting to be kept.
   *
   * The press's record is all that waits: the page's list is the one from
   * before the press again; or, when that record gave way to another tab's
   * list and is waiting on it, their list as the device answered it then.
   * Nothing is left waiting or scheduled, so no later save speaks of a
   * printout that never left.
   *
   * A change was made on top of the record and waits with it (the planner
   * left the paper and typed before the press's last save was answered): only
   * the print is taken out. The page's list keeps that change, with the
   * number and print day of the copy this page last loaded or was answered
   * (the list from before the press, or their list after a give-way), marked
   * changed since its print; the change stays waiting and is tried again as
   * any change is. That copy is not always what the device holds by then:
   * another tab may have kept a later one, which the next save here meets.
   *
   * A record the device has kept by then is not taken back in either case:
   * that number went to no sheet. A word of an older printout that this press
   * alone caused is put away too. Whatever the press did not leave alone
   * stays as it was: a change that was waiting before the press, a print the
   * browser's own command recorded (that sheet did go out), an earlier
   * print's word.
   *
   * What a held press then says. With nothing left waiting: that nothing was
   * printed. With the planner's own change waiting after a busy answer, no
   * print's record waiting with it and no save on its way: the busy words in
   * the form that says both (`printHeld`). With a save on its way, nothing is
   * said here: a print's record may be in it. The word already showing
   * stands until that save is answered, and its answer decides what is said
   * then. When the browser's own Print command printed during the
   * press, or an earlier print's word of an older copy is showing, no word
   * is changed. A press the planner left says nothing of the print. Either
   * way, when the press's own word of an older copy is put away while
   * something still waits after a busy answer, the plain busy words take its
   * place at once. Nothing at all for a press begun on another plan.
   */
  printNotMade(press: PrintPress, held: boolean, busy: boolean): Promise<void>;
  /**
   * Takes up another tab's changes. When nothing here is unsaved and no save
   * is running, reads the device again and takes the stored list if it is not
   * the copy last opened or saved here, whichever way the two clocks point;
   * undo is cleared then, as its steps belong to the list before. A list that
   * is found stored after it was deleted in this tab is taken up with a
   * notice. When nothing is stored any more and this session had opened or
   * saved a list, it was removed elsewhere: an empty list is taken, undo is
   * cleared and the page says so, so the names are not written back. With a
   * change unsaved, nothing is read: the save says if it went over another
   * tab's copy, and writes nothing where the list has been removed.
   *
   * A kit page calls it on every mount over a list the page state already
   * holds, and passes `mount`: when that mount's own sweep removed the list,
   * the empty list's notice says the rule removed it, whether this read or a
   * later save is what finds it gone.
   *
   * Answers whether the device was read and what it holds is now on the page:
   * false when nothing was read, or the read failed or was thrown away.
   */
  refresh(mount?: MountRead): Promise<boolean>;
  /**
   * A kit page is on the screen: it has mounted, or the browser has brought it
   * back from its back-forward cache. A change still waiting to be kept, with
   * no save scheduled or running for it, is saved shortly.
   */
  pageHere(): void;
  /**
   * A kit page has gone: it has unmounted, or the browser is hiding it as it is
   * left. Once no kit page is there, nothing stays scheduled, and a change still
   * waiting is tried once, at once; a save that finds another tab busy is then
   * not tried again until a page is back or the next change. Until then the
   * change waits in this tab's memory, and the browser is asked before the
   * tab is closed or reloaded over it.
   */
  pageGone(): void;
  reset(): void;
}

/**
 * One opened plan. A session is replaced by the next `open` and ended by
 * `reset`; an answer that arrives for a session no longer current changes
 * nothing on the page.
 */
interface Session {
  readonly planId: string;
  readonly store: GuestListStore;
  readonly now: () => string;
  /** Lists before each recorded change, oldest first. */
  undo: GuestList[];
  /**
   * The stamp of the stored copy this session last opened, took up or saved,
   * or null when it holds none: what the device compares its stored copy with.
   * It comes from the device's answers only, never from the page's list.
   */
  loaded: Stamp | null;
  /** A change has been made that the device has not yet been asked to keep. */
  unsaved: boolean;
  /** An ordinary change is among those waiting: the next save keeps this tab's list over any other. */
  ordinary: boolean;
  /** The latest waiting change that gives way to another tab's copy: what it means on their list. */
  ifOther: ((theirs: GuestList) => GuestList) | null;
  /**
   * The last time a save here gave way to another tab's list: `theirs` is that
   * list as the device answered it, and `shown` the very list the page took in
   * its place (theirs, with what the waiting change means on it). It is only
   * ever compared by identity with the page's list, so a stale one does no
   * harm; it is dropped when the list is deleted here or found gone, so that
   * it keeps no name of a removed list in memory.
   */
  gaveWay: { readonly theirs: GuestList; readonly shown: GuestList } | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** The run of saves going now, if any: it answers how it ended. */
  running: Promise<SaveEnd> | null;
  /** While erasing, nothing is saved. */
  erasing: boolean;
  /**
   * The planner downloaded the list while this device was not keeping it, and
   * has not changed it since: the file stands in for the list, so the browser
   * is not asked over a change that only waits. The file holds the guests'
   * names, their parties, table numbers and seats; it does not hold the
   * event's name, its date or the tables' own names. It stands in only while
   * this device is not keeping the list: this is cleared where the page finds
   * the device keeping a list after all (a save of its own that lands, a list
   * another tab has kept that the page takes up, a list found removed, a
   * later read that finds nothing stored on a device that could not be read,
   * a delete the device refuses, a new list started), and what waits
   * afterwards is to be kept there. A read alone does not clear it: a device
   * can answer reads and refuse this tab's writes. An ordinary change ends
   * it too; a print's record does not (it changes nothing the file holds).
   */
  downloaded: boolean;
  /**
   * The list was deleted from the device in this tab, and this session has
   * stored none since. A list found stored while this stands was put there by
   * another tab after the delete, and the page says so when it takes it up.
   */
  erasedHere: boolean;
  /**
   * A mount's own sweep removed this plan's list, and the page has not yet
   * said so: when the list is next found gone, the rule is the reason given.
   */
  sweptHere: boolean;
  /** False once replaced or reset. */
  live: boolean;
  /** For a session replaced with a change unsaved: the list still to be saved. */
  final: GuestList | null;
  /**
   * The device could not be read when this plan was opened, so a list may be
   * stored that this session has never seen. Before writing, the device is read
   * again; while anything is stored there, nothing is written over it.
   */
  unread: boolean;
}

const INITIAL = {
  planId: null,
  phase: "opening",
  list: null,
  kept: true,
  earlierKept: false,
  deleting: false,
  unread: false,
  notice: null,
  canUndo: false,
  takeUps: 0,
  keptOver: 0,
} as const satisfies Partial<GuestListState>;

const systemNow = (): string => new Date().toISOString();

let current: Session | null = null;
/** The save still running for a session that has been replaced, if any. */
let retiring: Promise<SaveEnd> | null = null;
/**
 * The plans whose last change was kept, after the page had left them, over a
 * copy another tab had stored. Nobody was on the page to be told, so the plan
 * says so when it is next opened.
 */
const wentOverAnother = new Set<string>();
/**
 * The plans whose last change was not kept, after the page had left them,
 * because another tab was busy with the list. Nobody was on the page to be
 * told, so the plan says so when it is next opened.
 */
const notKeptOnLeaving = new Set<string>();
/**
 * How many kit pages are on the screen. A save that found another tab busy is
 * tried again only while one is, so no timer outlives the page.
 */
let pagesHere = 0;
/**
 * The plan each press of the Print button began on. A press says nothing and
 * takes nothing back on a plan it did not begin on.
 */
const pressSession = new WeakMap<PrintPress, Session>();
/**
 * The presses of the Print button begun and not yet ended. A press outlives
 * the paper it was pressed on (the planner can leave and come back while its
 * save waits), so they are kept here, where every mount of the paper reaches
 * them through `browserPrinting`.
 */
const pressesGoing = new Set<PrintPress>();
/**
 * What the device held, as the press's plan last saw it, just before the press
 * last recorded its print: the stamp of the copy loaded, and the last give-way
 * known then. By these a press that ends with no dialog can tell whether its
 * record has been kept since, and which list the device holds if not.
 */
const sawAtRecord = new WeakMap<PrintPress, { readonly loaded: Stamp | null; readonly gaveWay: Session["gaveWay"] }>();
/**
 * The deletes asked for in this tab that are still going, on the page's plan
 * or on one it has left: one token each, there from the moment the delete is
 * asked for until it has ended, whichever way. A set and not the page's own
 * plan: a delete still going when another plan's list is opened is still a
 * delete in flight.
 */
const deletesGoing = new Set<object>();

/**
 * Whether anything is waiting: a change waiting to be kept or being kept, or a
 * delete asked for here still going, on the page's plan or on one the page
 * has left. This is the one definition of what waits: `changeWaiting()`
 * answers it. Whether the browser is asked is `asksOnLeaving()`, which
 * differs from it in one case.
 */
function waitingNow(): boolean {
  return retiring !== null || deletesGoing.size > 0 || (current !== null && (current.unsaved || current.running !== null));
}

/**
 * Whether the browser is asked to confirm as the tab is closed or reloaded:
 * while anything waits, but for one case. On a device that is not keeping the
 * list, a change waits for as long as the tab lives, and the page says to
 * download the list before leaving. Once the planner has, and until the list
 * next changes or the device is found to be keeping it after all, the file
 * stands in for the list, so a change that only waits there (no save of it
 * is running) is not asked about: the question could never be satisfied.
 * (The file holds the guests' names, their parties, table numbers and seats;
 * not the event's name, its date or the tables' own names.)
 */
function asksOnLeaving(): boolean {
  return retiring !== null || deletesGoing.size > 0 || (current !== null && (current.running !== null || (current.unsaved && !current.downloaded)));
}

/**
 * The browser's question as the tab is closed or reloaded: it is asked to
 * confirm only when `asksOnLeaving()` holds at that moment.
 */
function onLeaving(event: BeforeUnloadEvent): void {
  if (!asksOnLeaving()) return;
  event.preventDefault();
  // Current engines go by preventDefault. Engines from before that rule ask only when the return
  // value is set to something truthy: an empty string, the value it starts with, asks nothing.
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- set for those older engines only
  event.returnValue = true;
}

/** Whether the one listener for the browser's question is there now. */
let listensForLeaving = false;

/**
 * Keeps the one listener for the browser's question there while the browser
 * is to be asked (`asksOnLeaving()`: a change that waits, or a delete still
 * going), and only then: a listener kept for ever can cost a page its place
 * in a browser's back-forward cache. The listener is the page state's, not a
 * page's, so the browser is asked whatever page of the app is showing: a
 * change another tab was busy over waits here, in this tab's memory, after
 * the kit's pages have gone. It only asks. No timer and no save is started
 * here, so nothing tries again once those pages have gone.
 *
 * Called wherever asking can begin or end. A removal missed does no harm
 * (the listener asks only while there is something to ask about); an add
 * must not be missed.
 */
function watchLeaving(): void {
  if (typeof window === "undefined") return;
  const asks = asksOnLeaving();
  if (asks === listensForLeaving) return;
  listensForLeaving = asks;
  if (asks) window.addEventListener("beforeunload", onLeaving);
  else window.removeEventListener("beforeunload", onLeaving);
}

async function openSafely(store: GuestListStore, planId: string): Promise<Opened> {
  try {
    return await store.open(planId);
  } catch {
    return { kind: "not-kept" };
  }
}

async function saveSafely(store: GuestListStore, list: GuestList, loaded: Stamp | null, opts: SaveOptions): Promise<Saved> {
  try {
    return await store.save(list, loaded, opts);
  } catch {
    return { kind: "not-kept" };
  }
}

/** Takes a view with a list the page takes up. A store that refuses costs the view, never the action. */
function adoptSafely(store: GuestListStore, planId: string, view: ListView | undefined): void {
  try {
    store.adoptView(planId, view);
  } catch {
    // The page keeps its list; its portraits last for the visit until it takes up another view.
  }
}

/** Removes the portraits a removed list named. Best effort: a refusal leaves them to the tidy-up. */
async function forgetSafely(store: GuestListStore, planId: string, photoIds: ReadonlySet<string>): Promise<void> {
  try {
    await store.forgetPortraits(planId, photoIds);
  } catch {
    // Storage refused: the boot sweep removes them once their grace has passed.
  }
}

async function eraseSafely(store: GuestListStore, planId: string, asked: Stamp | null | undefined): Promise<void> {
  try {
    await store.erase(planId, asked);
  } catch {
    // Storage refused; there is nothing more to do here.
  }
}

async function eraseUnreadableSafely(store: GuestListStore, planId: string): Promise<void> {
  try {
    await store.eraseUnreadable(planId);
  } catch {
    // Storage refused; what is stored stays as it was.
  }
}

/** Drops whatever was waiting to be kept. */
function nothingWaiting(session: Session): void {
  session.unsaved = false;
  session.ordinary = false;
  session.ifOther = null;
  watchLeaving();
}

function clearTimer(session: Session): void {
  if (session.timer !== null) {
    clearTimeout(session.timer);
    session.timer = null;
  }
}

export const useGuestListStore: UseBoundStore<StoreApi<GuestListState>> = create<GuestListState>()(
  (set, get) => {
    const isCurrent = (session: Session): boolean => session.live && current === session;
    /** Nothing here is waiting to be kept, being kept or being erased. */
    const quiet = (session: Session): boolean => !session.unsaved && session.running === null && !session.erasing;
    /** What kind of change is waiting now, read afresh after a wait: a change made meanwhile sets these again. */
    const whatWaits = (session: Session): Pick<Session, "ordinary" | "ifOther"> => ({ ordinary: session.ordinary, ifOther: session.ifOther });

    /**
     * The page takes up the removal of a list that is no longer stored, and
     * says why: this page's own sweep removed it under the rule, or it was
     * removed elsewhere. In its place the page takes the list another tab has
     * started since (`startedThere`, from a save's answer), so its next change
     * is saved over that list as the copy it loaded; or, with none, an empty
     * one. Undo goes too: its steps belong to the list that was removed.
     * Nothing is left to save, so the names are not written back.
     */
    function takeRemoval(session: Session, view: ListView | undefined, startedThere?: GuestList): void {
      let notice: KitNotice = session.sweptHere ? { kind: "removed-by-rule" } : { kind: "removed-elsewhere" };
      if (startedThere !== undefined) notice = { kind: "replaced-elsewhere" };
      // The removed list's portraits leave the device now, not after a grace: its Undo goes with it, so
      // nothing can bring them back. Those of the page's list, its Undo and the copies of the last give-way;
      // never one the list stored now names, which the store keeps back.
      const named = new Set<string>();
      for (const list of [get().list, ...session.undo, session.gaveWay?.theirs, session.gaveWay?.shown]) {
        for (const guest of list?.guests ?? []) {
          if (guest.photoId !== undefined && guest.photoId !== null) named.add(guest.photoId);
        }
      }
      if (named.size > 0) void forgetSafely(session.store, session.planId, named);
      session.sweptHere = false;
      // The device has answered for this plan, and can keep a list: a downloaded file no longer stands in for it.
      session.downloaded = false;
      clearTimer(session);
      nothingWaiting(session);
      // The lists remembered from the last give-way go too: no name of a removed list stays in memory here.
      session.gaveWay = null;
      session.undo = [];
      // The list started since is the copy this page has loaded now; with none, the page has loaded none.
      session.loaded = startedThere === undefined ? null : stampOf(startedThere);
      if (startedThere !== undefined) session.erasedHere = false;
      // The page takes the removal up, and with it the mark as read with it.
      adoptSafely(session.store, session.planId, view);
      set({
        list: startedThere ?? emptyGuestList(session.planId, session.now()),
        kept: true,
        canUndo: false,
        notice,
        takeUps: get().takeUps + 1,
      });
    }

    /**
     * Saves one at a time, in order, always the latest list, until nothing is
     * unsaved. A "not-kept" answer stops the loop; the next change tries again.
     * A "busy" answer stops it too: the change waits, and is tried again
     * shortly while a kit page is there; a session no longer on the page drops
     * it, and its plan says so when it is next opened.
     * An unread session reads the device first and writes only when nothing is
     * stored; otherwise the change stays unsaved and the list is not kept.
     * When the list has been removed from the device since this session loaded
     * it, nothing is written: the page takes up the list another tab has started
     * since, or an empty one, and says so, and a session no longer on the page
     * drops its change.
     * The run answers how it ended: busy only when it stopped on a busy answer
     * with the change still waiting on the page.
     */
    function saveLoop(session: Session): Promise<SaveEnd> {
      if (session.running !== null) return session.running;
      const run = (async (): Promise<SaveEnd> => {
        while (session.unsaved && !session.erasing) {
          clearTimer(session);
          if (session.unread) {
            const again = await openSafely(session.store, session.planId);
            if (again.kind !== "new") {
              if (isCurrent(session)) set({ kept: false });
              return NOT_BUSY;
            }
            session.unread = false;
            session.loaded = null;
            if (isCurrent(session)) set({ unread: false });
            // Check again what may have changed while reading (an erase, a reset).
            continue;
          }
          const list = isCurrent(session) ? get().list : session.final;
          // What is waiting, taken with the list: the save gives way to another tab's copy only
          // while every change waiting is one that asked to.
          const waiting = whatWaits(session);
          const givesWay = waiting.ordinary ? null : waiting.ifOther;
          session.unsaved = false;
          session.ordinary = false;
          session.ifOther = null;
          if (list === null) return NOT_BUSY;
          const answer = await saveSafely(session.store, list, session.loaded, { yieldToOther: givesWay !== null });
          const since = whatWaits(session);
          if (answer.kind === "not-kept") {
            // What was waiting is waiting again, with whatever has been changed since.
            session.unsaved = true;
            session.ordinary = since.ordinary || waiting.ordinary;
            session.ifOther = since.ifOther ?? waiting.ifOther;
            if (isCurrent(session)) set({ kept: false, earlierKept: session.loaded !== null });
            return NOT_BUSY;
          }
          if (answer.kind === "busy") {
            // Another tab is at work on the lists and did not finish in time. Nothing was written.
            if (!isCurrent(session)) {
              // The page has gone to another plan: nothing waits on that tab for it. The change is
              // dropped, and the plan says so when it is next opened. Nothing is left waiting, so
              // the run does not answer busy.
              nothingWaiting(session);
              notKeptOnLeaving.add(session.planId);
              return NOT_BUSY;
            }
            // The change stays on the page, and the page says so. It is tried again shortly while a
            // kit page is there; with none, it waits here for a page to come back, or the next change.
            session.unsaved = true;
            session.ordinary = since.ordinary || waiting.ordinary;
            session.ifOther = since.ifOther ?? waiting.ifOther;
            // The word that a printout was made from an older copy is never put away for this one:
            // the planner still has that sheet in hand. Nor are the busy words in the form that
            // also says nothing was printed: they say the same, and more. Every other word gives
            // way to it, the word that nothing was printed (alone) included: that one is said only
            // when nothing waits, so this answer is about a later change, which is not kept yet.
            const showing = get().notice;
            const saysMore = showing?.kind === "print-of-older-copy" || (showing?.kind === "other-tab-busy" && showing.printHeld === true);
            if (!saysMore) set({ notice: { kind: "other-tab-busy" } });
            if (pagesHere > 0) scheduleSave(session);
            return BUSY;
          }
          if (answer.kind === "removed-elsewhere") {
            // A change made while this save ran belongs to the removed list, and goes with it. The page takes
            // up the list another tab started since, when one is stored, or an empty one.
            if (isCurrent(session)) takeRemoval(session, answer.view, answer.list);
            else nothingWaiting(session);
            return NOT_BUSY;
          }
          if (answer.kind === "other-kept") {
            const theirs = answer.list;
            const onTheirs = since.ifOther ?? givesWay;
            // An ordinary change was made here while this save ran (or the answer was not asked for):
            // this tab's list is kept after all, by an ordinary save that says so. A download's mark
            // is left as it is: the list is still the one that file was made from, and the
            // ordinary save ends the mark if it lands.
            if (since.ordinary || onTheirs === null) {
              session.unsaved = true;
              session.ordinary = true;
              continue;
            }
            // Their list stands. This tab takes it up, and what its change means on their list is
            // saved by the next turn of the loop, still as a change that gives way: a copy a third
            // tab has stored by then is taken up in its turn, with the same change made on it, and
            // so on until the save lands. Only an ordinary change made here meanwhile makes that
            // save an ordinary one.
            let next: GuestList;
            try {
              next = onTheirs(theirs);
            } catch {
              next = theirs;
            }
            next = { ...next, updatedAt: session.now() };
            session.loaded = stampOf(theirs);
            session.undo = [];
            session.erasedHere = false;
            session.sweptHere = false;
            // Their list is taken up, which the device holds: a file downloaded before was made from
            // another list, and no longer stands in for this one. What still
            // waits is asked about again.
            session.downloaded = false;
            session.unsaved = true;
            session.ordinary = false;
            session.ifOther = onTheirs;
            if (isCurrent(session)) {
              // Remembered for a press of the Print button that ends with no dialog opened.
              session.gaveWay = { theirs, shown: next };
              // Their list is taken up, and with it the mark as the save read it.
              adoptSafely(session.store, session.planId, answer.view);
              set({
                list: next,
                kept: true,
                canUndo: false,
                notice: { kind: "print-of-older-copy" },
                takeUps: get().takeUps + 1,
              });
            } else {
              session.final = next;
            }
            continue;
          }
          session.loaded = answer.stamp;
          // This session has stored a list itself since any delete here, or any sweep.
          session.erasedHere = false;
          session.sweptHere = false;
          // The device is keeping the list: a file downloaded while it was not no longer stands in for it.
          session.downloaded = false;
          if (isCurrent(session)) {
            // The page's list is the stored one: it takes the mark as the save read it.
            adoptSafely(session.store, session.planId, answer.view);
            set({ kept: true });
            // The change that was waiting on another tab is kept now, and the busy words go. When
            // they also said that nothing was printed, that half still holds: the word that a print
            // was held takes their place, so the cue to press Print again is kept. Unless a press
            // of this plan is going now: it is about to print. The word that a print was held, when
            // it is the one showing, is left: it still says what to do, and the next print puts it away.
            // Either way that word gives place, just below, when this save went over another tab's
            // copy: the words that this tab's version was kept are said then.
            const said = get().notice;
            if (said?.kind === "other-tab-busy") {
              const pressGoing = Array.from(pressesGoing).some((press) => pressSession.get(press) === session);
              set({ notice: said.printHeld === true && !pressGoing ? { kind: "print-held" } : null });
            }
            // This save went over a copy another tab had kept, and the page says so. The word that
            // a printout was made from an older copy is never put away for it: it still holds, and
            // it is the one that asks something of the planner.
            if (answer.kind === "saved-over-other") {
              set({ keptOver: get().keptOver + 1 });
              if (get().notice?.kind !== "print-of-older-copy") set({ notice: { kind: "other-tab" } });
            }
            // The device kept another tab's print record with this list: its sheet has a larger
            // number, or the same number printed at another moment. The page takes that record too,
            // marked changed since, so its next print takes the next number and no later sheet is
            // given one a sheet has carried.
            const onPage = get().list;
            if (answer.paper !== undefined && onPage !== null && anotherSheet(answer.paper, onPage)) {
              set({ list: { ...onPage, ...answer.paper } });
            }
          } else if (answer.kind === "saved-over-other") {
            // Nobody is on this plan's page to be told: it is said when the plan is next opened.
            wentOverAnother.add(session.planId);
          }
        }
        return NOT_BUSY;
      })();
      session.running = run.finally(() => {
        session.running = null;
        watchLeaving();
      });
      watchLeaving();
      return session.running;
    }

    function scheduleSave(session: Session): void {
      session.unsaved = true;
      watchLeaving();
      if (session.timer !== null || session.erasing) return;
      session.timer = setTimeout(() => {
        session.timer = null;
        void saveLoop(session);
      }, AUTOSAVE_MS);
    }

    /** Stops a session: a change still unsaved is saved (when asked), nothing reaches the page. */
    function retire(session: Session, saveWhatIsLeft: boolean): void {
      clearTimer(session);
      if (saveWhatIsLeft && session.unsaved) session.final = get().list;
      else nothingWaiting(session);
      session.live = false;
      const running = session.unsaved ? saveLoop(session) : session.running;
      if (running !== null) {
        retiring = running;
        void running.then(() => {
          if (retiring === running) retiring = null;
          watchLeaving();
        });
      }
      watchLeaving();
    }

    /**
     * Puts the session's list in place, stamped now, and asks for a save: an
     * ordinary one, unless the change is one that gives way to another tab.
     */
    function setChanged(session: Session, list: GuestList, ifOtherCopy?: (theirs: GuestList) => GuestList): void {
      set({ list: { ...list, updatedAt: session.now() }, canUndo: session.undo.length > 0 });
      if (ifOtherCopy === undefined) {
        session.ordinary = true;
        // The list is no longer what a file downloaded earlier holds.
        session.downloaded = false;
      } else {
        session.ifOther = ifOtherCopy;
      }
      scheduleSave(session);
    }

    /** A repair made on reading is kept at once, as an ordinary change. */
    function saveRepair(session: Session): void {
      session.unsaved = true;
      session.ordinary = true;
      void saveLoop(session);
    }

    return {
      ...INITIAL,

      async open(planId, store, now = systemNow, mount) {
        const previous = current;
        const session: Session = {
          planId,
          store,
          now,
          undo: [],
          loaded: null,
          unsaved: false,
          ordinary: false,
          ifOther: null,
          gaveWay: null,
          timer: null,
          running: null,
          erasing: false,
          downloaded: false,
          erasedHere: false,
          sweptHere: false,
          live: true,
          final: null,
          unread: false,
        };
        if (previous !== null) retire(previous, true);
        current = session;
        watchLeaving();
        set({ ...INITIAL, planId });

        // A change the previous session still had unsaved is written before this plan is read.
        if (retiring !== null) await retiring;
        if (!isCurrent(session)) return;
        const opened = await openSafely(store, planId);
        if (!isCurrent(session)) return;

        switch (opened.kind) {
          case "ready": {
            session.loaded = stampOf(opened.list);
            // The page takes the list up, and with it the mark as read with it.
            adoptSafely(store, planId, opened.view);
            // A change left waiting when the page last went from this plan was kept over another tab's copy,
            // or was not kept at all, as another tab was busy with the list. A repair is said before either.
            const keptOverAnother = wentOverAnother.delete(planId);
            const notKept = notKeptOnLeaving.delete(planId);
            let notice: KitNotice = keptOverAnother ? { kind: "other-tab" } : null;
            if (notKept) notice = { kind: "last-change-not-kept" };
            if (opened.repaired > 0) notice = { kind: "repaired", unseated: opened.repaired };
            set({
              phase: "ready",
              list: opened.list,
              kept: true,
              notice,
            });
            if (opened.repaired > 0) {
              saveRepair(session);
            }
            return;
          }
          case "new": {
            // The first change made to this plan's list was not kept when the page left it.
            const notKept = notKeptOnLeaving.delete(planId);
            let notice: KitNotice = notKept ? { kind: "last-change-not-kept" } : null;
            // The page's own sweep removed the list just before this read, and nothing is stored: say why.
            if (mount?.sweptHere === true) notice = { kind: "removed-by-rule" };
            adoptSafely(store, planId, opened.view);
            set({ phase: "ready", list: emptyGuestList(planId, now()), kept: true, notice });
            return;
          }
          case "unreadable":
            adoptSafely(store, planId, undefined);
            set({ phase: "unreadable", list: null });
            return;
          case "not-kept":
            // The device was not read: where its list stands is not known, and portraits last for the visit.
            adoptSafely(store, planId, undefined);
            session.unread = true;
            set({ phase: "ready", list: emptyGuestList(planId, now()), kept: false, unread: true });
            return;
          case "no-storage":
            // Nothing can be stored here, so nothing stored has gone unseen.
            set({ phase: "ready", list: emptyGuestList(planId, now()), kept: false });
            return;
        }
      },

      apply(change, opts) {
        const session = current;
        const list = get().list;
        // A change made while the list is being deleted would go with it, or be lost when the delete is refused.
        if (session === null || list === null || session.erasing) return;
        let next: GuestList;
        try {
          next = change(list);
        } catch {
          return;
        }
        if (next === list) return;
        if (opts?.undo !== false) {
          session.undo.push(list);
          if (session.undo.length > UNDO_STEPS) session.undo.shift();
        }
        setChanged(session, next, opts?.ifOtherCopy);
      },

      undo() {
        const session = current;
        const list = get().list;
        if (session === null || list === null || session.erasing) return;
        const previous = session.undo.pop();
        if (previous === undefined) return;
        setChanged(session, {
          ...list,
          guests: previous.guests,
          tables: previous.tables,
          title: previous.title,
          eventDate: previous.eventDate,
          sortBy: previous.sortBy,
          changedSincePrint: true,
        });
      },

      dismissNotice() {
        set({ notice: null });
      },

      async startAgain() {
        const session = current;
        if (session === null || get().phase !== "unreadable") return;
        /** The mark as read after the device's read, when it found no list: the new list's view. */
        let newView: ListView | undefined;
        /** Whether the device answered that it cannot be read, or that nothing can be stored in it. */
        let refused: "not-kept" | "no-storage" | null = null;
        // A session that has not read the device clears the page only.
        if (!session.unread) {
          // Only a value that still cannot be read is removed, compared and deleted in one step of
          // the device: another tab may have started a list here since this page found a value it
          // could not read, and a list is never erased. The device is read after that, so such a
          // list is taken up.
          // This removal is a delete too: it waits for the lock another tab may hold, and a tab
          // closed in that wait would keep the value, which may hold names. So it counts as a
          // delete still going, and the browser is asked, until the read after it has returned.
          const going = {};
          deletesGoing.add(going);
          watchLeaving();
          let now: Opened;
          try {
            await eraseUnreadableSafely(session.store, session.planId);
            now = await openSafely(session.store, session.planId);
          } finally {
            // After a reset its token is gone already, and this takes nothing out.
            deletesGoing.delete(going);
            watchLeaving();
          }
          if (!isCurrent(session) || get().phase !== "unreadable") return;
          if (now.kind === "new") newView = now.view;
          if (now.kind === "not-kept" || now.kind === "no-storage") refused = now.kind;
          if (now.kind === "ready") {
            session.undo = [];
            session.loaded = stampOf(now.list);
            // The device holds a list: a downloaded file does not stand in for it.
            session.downloaded = false;
            adoptSafely(session.store, session.planId, now.view);
            set({
              phase: "ready",
              list: now.list,
              kept: true,
              notice: now.repaired > 0 ? { kind: "repaired", unseated: now.repaired } : null,
              canUndo: false,
              takeUps: get().takeUps + 1,
            });
            if (now.repaired > 0) saveRepair(session);
            return;
          }
        }
        if (!isCurrent(session) || get().phase !== "unreadable") return;
        session.undo = [];
        session.loaded = null;
        // A new list, which the device is taken to keep: a downloaded file does not stand in for it.
        session.downloaded = false;
        // Nothing is stored for it to protect: the mark as read after the device's read, when it was read.
        adoptSafely(session.store, session.planId, newView);
        // As when a plan is opened: where the device could not be read, another tab may have stored a list
        // there that this page has not seen, so nothing is written until a read succeeds.
        if (refused === "not-kept") session.unread = true;
        set({
          phase: "ready",
          list: emptyGuestList(session.planId, session.now()),
          kept: refused === null && !session.unread,
          earlierKept: false,
          unread: session.unread,
          notice: null,
          canUndo: false,
        });
      },

      async eraseList() {
        const session = current;
        if (session === null || get().phase === "opening") return false;
        session.erasing = true;
        set({ deleting: true });
        // From here until the delete has ended the browser is asked before the tab goes: closed
        // while the delete waits for another tab, the tab would leave the names on the device.
        const going = {};
        deletesGoing.add(going);
        watchLeaving();
        try {
          clearTimer(session);
          nothingWaiting(session);
          if (session.running !== null) await session.running;
          // A list this session never read is not erased unseen: only the page is cleared.
          let gone = true;
          let stillKept: GuestList | null = null;
          /** Another tab's list is stored in place of the one this page had loaded. */
          let anothers = false;
          /** The mark as read with the read after the delete: the page takes it with what it shows next. */
          let afterView: ListView | undefined;
          if (!session.unread) {
            // A value that cannot be read as a list has no stamp to be known by.
            await eraseSafely(session.store, session.planId, get().phase === "unreadable" ? undefined : session.loaded);
            // The device is read again: only a delete seen to have taken is remembered, and only that
            // empties the page. A device that refused it still holds the list.
            const after = await openSafely(session.store, session.planId);
            gone = after.kind === "new" || after.kind === "no-storage";
            session.erasedHere = after.kind === "new";
            if (after.kind === "ready") {
              stillKept = after.list;
              anothers = session.loaded === null || !sameStamp(stampOf(after.list), session.loaded);
            }
            if (after.kind === "new" || after.kind === "ready") afterView = after.view;
          }
          // Anything changed while erasing is dropped with the rest of the list, and so are the lists
          // remembered from the last give-way: no name of a deleted list stays in memory here.
          clearTimer(session);
          nothingWaiting(session);
          session.gaveWay = null;
          session.erasing = false;
          if (!isCurrent(session)) return gone;
          set({ deleting: false });
          session.undo = [];
          // Not a refusal: the delete was of another copy. The list there now is taken up, as on any other read.
          if (anothers && get().phase === "ready" && await get().refresh()) return false;
          if (!gone) {
            // The delete was refused, or could not be seen to have taken. A list stays on the page
            // (what the device still holds, when that could be read) and the page says so.
            if (stillKept !== null) {
              session.loaded = stampOf(stillKept);
              // The device holds the list: a file downloaded while it was not keeping it no longer stands in for it.
              session.downloaded = false;
              adoptSafely(session.store, session.planId, afterView);
              set({ phase: "ready", list: stillKept, kept: true, notice: { kind: "not-deleted" }, canUndo: false });
            } else {
              set({ notice: { kind: "not-deleted" }, canUndo: false });
            }
            return false;
          }
          session.loaded = null;
          adoptSafely(session.store, session.planId, afterView);
          set({
            phase: "ready",
            list: emptyGuestList(session.planId, session.now()),
            earlierKept: false,
            notice: null,
            canUndo: false,
          });
          return true;
        } finally {
          // The delete has ended, whichever way this returned. After a reset its token is gone
          // already, and this takes nothing out.
          deletesGoing.delete(going);
          watchLeaving();
        }
      },

      async flush() {
        if (retiring !== null) await retiring;
        const session = current;
        if (session === null) return NOT_BUSY;
        clearTimer(session);
        // Each answer is taken from the run's own promise: by the time it is read here, another
        // caller may have started the next try, and the session would speak of that one.
        let end = NOT_BUSY;
        if (session.running !== null) end = await session.running;
        if (session.unsaved) end = await saveLoop(session);
        return end;
      },

      async compareWithKept() {
        const { busy } = await get().flush();
        const session = current;
        if (session === null) return "not-seen";
        if (busy) return "busy";
        if (quiet(session)) return (await get().refresh()) ? "same" : "not-seen";
        // The device refuses the change that waits here, and a take-up would drop it: the copies are only compared.
        const opened = await openSafely(session.store, session.planId);
        if (!isCurrent(session)) return "not-seen";
        if (opened.kind === "new" || opened.kind === "no-storage") return "same";
        return opened.kind === "ready" && session.loaded !== null && sameStamp(stampOf(opened.list), session.loaded) ? "same" : "not-seen";
      },

      changeWaiting() {
        return waitingNow();
      },

      listDownloaded() {
        const session = current;
        if (session === null) return;
        // Only where the device is not keeping the list. Where it is, a change that waits is still
        // to be kept, and the browser goes on being asked.
        if (get().kept && !get().unread) return;
        session.downloaded = true;
        watchLeaving();
      },

      beginPrint() {
        const press: PrintPress = { before: null, recorded: null, waitingBefore: false, olderCopySaid: false, otherPrint: false };
        if (current !== null) pressSession.set(press, current);
        pressesGoing.add(press);
        return press;
      },

      browserPrinting() {
        const session = current;
        if (session === null) return;
        for (const press of pressesGoing) {
          if (pressSession.get(press) === session) press.otherPrint = true;
        }
        // A sheet is going out now, so "nothing was printed" stops being so: said alone, it is put
        // away; said with the busy words, it leaves the plain busy words.
        const said = get().notice;
        if (said?.kind === "print-held") set({ notice: null });
        else if (said?.kind === "other-tab-busy" && said.printHeld === true) set({ notice: { kind: "other-tab-busy" } });
      },

      recordPress(press, record) {
        // On the press's first record only: a word of an older printout showing now is an earlier print's.
        if (press.recorded === null) press.olderCopySaid = get().notice?.kind === "print-of-older-copy";
        if (get().changeWaiting()) press.waitingBefore = true;
        press.before = get().list;
        // Noted for a press that ends with no dialog and a change typed on top of this record.
        const session = current;
        if (session !== null && pressSession.get(press) === session) {
          sawAtRecord.set(press, { loaded: session.loaded, gaveWay: session.gaveWay });
        }
        record();
        press.recorded = get().list;
      },

      printMade(press) {
        try {
          const session = current;
          if (session === null || pressSession.get(press) !== session) return;
          const said = get().notice;
          if (said?.kind === "print-of-older-copy") {
            // The sheet about to go out is the one to use. A printout the browser's own command made
            // during this press may be the one the word speaks of: then the word stays, and names it.
            set({ notice: press.otherPrint ? { kind: "print-of-older-copy", byBrowserPrint: true } : null });
          } else if (said?.kind === "other-tab-busy" && said.printHeld === true) {
            // A sheet is going out now, so "nothing was printed" stops being so. What still waits is
            // still said: the plain busy words are left.
            set({ notice: { kind: "other-tab-busy" } });
          }
        } finally {
          // The press has ended, whichever way this returned.
          pressesGoing.delete(press);
        }
      },

      async printNotMade(press, held, lastFlushBusy) {
        try {
          const session = current;
          if (session === null || pressSession.get(press) !== session) return;
          /** Whether the last try this press knows of was answered busy: its own last flush, then any try waited for here. */
          let busy = lastFlushBusy;
          // Only what this press alone left can be taken back or put away.
          const isAlone = (): boolean => press.recorded !== null && !press.waitingBefore && !press.otherPrint;
          if (isAlone()) {
            // A try another caller started just as this press's own answered is waited for: what it
            // leaves is what counts, and so is how it was answered.
            while (session.running !== null) busy = (await session.running).busy;
            if (!isCurrent(session)) return;
          }
          // Read again, and everything below goes by this reading: the browser's own Print command
          // may have recorded a print during that wait.
          const alone = isAlone();
          let tookBack = false;
          if (alone && session.unsaved && session.running === null) {
            const onPage = get().list;
            const gaveWay = session.gaveWay;
            if (!session.ordinary) {
              let back: GuestList | null = null;
              if (onPage === press.recorded) {
                // The record is all that waits: the list from before the press is the page's list again.
                back = press.before;
              } else if (gaveWay !== null && onPage === gaveWay.shown) {
                // Or the record gave way and is waiting on their list: their list, as the device holds it.
                back = gaveWay.theirs;
              }
              if (back !== null) {
                clearTimer(session);
                nothingWaiting(session);
                set({ list: back });
                tookBack = true;
              }
            } else {
              // A change was made on top of the record and waits with it, so the record cannot be
              // taken back whole. The list the device holds, as this plan last saw it, gives the
              // paper its number and print day back: provided the record has not been kept.
              const seen = sawAtRecord.get(press);
              let base: GuestList | null = null;
              if (seen !== undefined) {
                if (gaveWay !== null && gaveWay !== seen.gaveWay) {
                  // A save since the record gave way, so the device holds their list: unless something has been kept since.
                  if (session.loaded !== null && sameStamp(session.loaded, stampOf(gaveWay.theirs))) base = gaveWay.theirs;
                } else if (session.loaded === seen.loaded || (session.loaded !== null && seen.loaded !== null && sameStamp(session.loaded, seen.loaded))) {
                  // Nothing has been kept since the record: the device holds the list from before it.
                  base = press.before;
                }
              }
              if (base !== null && onPage !== null) {
                // Only the print is taken out. The planner's change stays on the page and stays waiting.
                session.ifOther = null;
                set({ list: { ...onPage, paperVersion: base.paperVersion, printedAt: base.printedAt, changedSincePrint: true } });
              }
            }
          }
          const showing = get().notice?.kind;
          // The older-copy word is of no printout when this press alone caused it.
          const ownOlderCopy = showing === "print-of-older-copy" && alone && !press.olderCopySaid;
          const waits = session.unsaved || session.running !== null;
          // What takes the place of a word this press puts away: the busy word, while something still waits after a busy answer.
          const inItsPlace: KitNotice = waits && busy ? { kind: "other-tab-busy" } : null;
          if (held) {
            // An earlier print's word, or one a sheet of the browser's own command may be owed, is never put away.
            if (showing === "print-of-older-copy" && !ownOlderCopy) return;
            // The browser's own Print printed during the press: a sheet did go out, and the word the save set stands.
            if (press.otherPrint) return;
            // "Nothing was printed" is said alone only when nothing is left waiting.
            if (!waits) set({ notice: { kind: "print-held" } });
            // The planner's own change waits on a busy tab: no print's record waits with it, and no save
            // is on its way. One sentence says both. Not while a save is on its way: a try takes what
            // waits as it starts, so `ifOther` reads null from then though a print's record may be in
            // that save. Nothing is said here then: the word already showing stands until that save
            // is answered.
            else if (busy && session.running === null && session.ifOther === null) set({ notice: { kind: "other-tab-busy", printHeld: true } });
            else if (ownOlderCopy) set({ notice: inItsPlace });
          } else if (ownOlderCopy) {
            // The planner left the paper: nothing is said of the print; a change that still waits is said.
            set({ notice: tookBack ? null : inItsPlace });
          } else if (tookBack && showing === "other-tab-busy") {
            // And a word about what no longer waits is put away.
            set({ notice: null });
          }
        } finally {
          // The press has ended, whichever way this returned.
          pressesGoing.delete(press);
        }
      },

      async refresh(mount) {
        const session = current;
        if (session === null) return false;
        // Remembered even when nothing is read now: a change still unsaved goes first, and its save finds the list gone.
        if (mount?.sweptHere === true) session.sweptHere = true;
        if (get().phase !== "ready" || !quiet(session)) return false;
        const opened = await openSafely(session.store, session.planId);
        // A change made here while reading goes first; so do a reset and another plan. The read is thrown
        // away, and so is the mark read with it: the page's view stays that of the list it shows.
        if (!isCurrent(session) || get().phase !== "ready" || !quiet(session)) return false;
        if (opened.kind === "new") {
          if (session.unread) {
            // Nothing is stored: the device has been read after all, and can keep the list. A file
            // downloaded while it could not be read no longer stands in for it.
            session.unread = false;
            session.loaded = null;
            session.downloaded = false;
            set({ unread: false, kept: true });
          }
          // This session opened or saved a list that is no longer stored, or this page's sweep has just removed one.
          if (session.loaded !== null || session.sweptHere) takeRemoval(session, opened.view);
          // Nothing is stored, and the page keeps its list, which is not stored either: the mark read after
          // the read is taken, with no stored list for it to protect.
          else adoptSafely(session.store, session.planId, opened.view);
          return true;
        }
        if (opened.kind !== "ready") return opened.kind === "no-storage";
        const stored = stampOf(opened.list);
        // The stored copy is the one this session loaded: there is nothing to take but the mark read with it.
        if (session.loaded !== null && sameStamp(stored, session.loaded)) {
          adoptSafely(session.store, session.planId, opened.view);
          return true;
        }
        // A list is stored after all: whatever the sweep removed, this one was stored since.
        session.sweptHere = false;
        // Deleted in this tab, and stored again since: another tab added these names.
        const addedAfterDelete = session.erasedHere;
        session.erasedHere = false;
        session.unread = false;
        session.loaded = stored;
        session.undo = [];
        // The device holds this list: a file downloaded while it was not keeping one no longer stands in for it.
        session.downloaded = false;
        // What the page was saying belonged to the copy before, and goes with it. Only the word that
        // a printout was made from an older copy still holds over the list now taken up.
        const before = get().notice;
        let notice: KitNotice = before?.kind === "print-of-older-copy" ? before : null;
        if (addedAfterDelete) notice = { kind: "added-after-delete" };
        else if (opened.repaired > 0) notice = { kind: "repaired", unseated: opened.repaired };
        // The page takes the list up, and with it the mark as read with it.
        adoptSafely(session.store, session.planId, opened.view);
        set({
          list: opened.list,
          kept: true,
          unread: false,
          canUndo: false,
          notice,
          takeUps: get().takeUps + 1,
        });
        if (opened.repaired > 0) {
          saveRepair(session);
        }
        return true;
      },

      pageHere() {
        pagesHere += 1;
        const session = current;
        // A change left waiting while no page was here (another tab was busy) is tried again shortly.
        if (session !== null && session.unsaved && session.timer === null && session.running === null && !session.erasing) {
          scheduleSave(session);
        }
      },

      pageGone() {
        pagesHere = Math.max(0, pagesHere - 1);
        const session = current;
        if (pagesHere > 0 || session === null) return;
        // No page is left to wait on: nothing stays scheduled, and a change still waiting is tried
        // once, now. An ordinary change made a moment before leaving is kept so.
        clearTimer(session);
        if (session.unsaved && !session.erasing) void saveLoop(session);
      },

      reset() {
        if (current !== null) retire(current, false);
        current = null;
        // A delete still going is no longer this page state's to ask about.
        deletesGoing.clear();
        watchLeaving();
        pressesGoing.clear();
        pagesHere = 0;
        wentOverAnother.clear();
        notKeptOnLeaving.clear();
        set({ ...INITIAL });
      },
    };
  },
);
