import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { otherVatOf, type PricingAdvice, type PricingAdviceItem } from "@omnitwin/types";
import * as pricingApi from "../../../api/pricing.js";
import type { CreatePricingRuleInput, PricingRule, UpdatePricingRuleInput } from "../../../api/pricing.js";
import {
  dismissPricingAdvice,
  getPricingAdvice,
  getPricingDesk,
  restorePricingAdvice,
  type DeskRule,
  type PricingDesk as Desk,
} from "../../../api/pricing-desk.js";
import * as watchApi from "../../../api/competitor-watch.js";
import type { CaptureCreateInput, CompetitorCapture, CompetitorCreate, CompetitorUpdate, CompetitorWatch } from "../../../api/competitor-watch.js";
import { ApiError } from "../../../api/client.js";
import { uploadFile } from "../../../api/uploads.js";
import { useMediaQuery } from "../../../hooks/use-media-query.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { ActivityStatus } from "../../shared/Activity.js";
import { answerUnknown } from "../answer-unknown.js";
import { LANDED_SINCE, MAY_STILL_STAND, vatDay } from "../billing-details/billing-details-form.js";
import { amendWords, keepWords, recallWords, useDeskWords, useUnsavedRecords } from "../desk-words.js";
import { deskGreeting } from "../enquiries/enquiry-desk-format.js";
import { tellDeskOnScreen, useLeftSave } from "../left-save.js";
import { NotSavedYet, type NotSaved } from "../NotSavedYet.js";
import { ruleSaveError } from "../pricing-rule-window.js";
import { changeRecord, unsavedChanges } from "../record-changes.js";
import { AdvicePanel, DeskOverview, PanelFrame, RatePanel } from "./PricingPanels.js";
import { CaptureForm, CompetitorForm, CompetitorPanel, WatchOverview, type WatchBusy } from "./CompetitorPanels.js";
import { notChangedWords, notSavedWords, withoutBesideWords } from "../changed-elsewhere.js";
import { CompetitorLedger, type WatchRead } from "./CompetitorWatch.js";
import { MarketContextCard } from "./MarketContext.js";
import { runWords } from "./competitor-watch-format.js";
import { RateForm } from "./RateForm.js";
import {
  captureRecord, captureWordsTitle, competitorRecord, competitorWordsTitle, rateNotSavedWords, rateRecord, rateWordsRefused, rateWordsTitle, withRateAsItStands,
  withSavedRate,
  type LostPress, type PricingEnd, type RateOpened,
} from "./pricing-unsaved.js";
import {
  adviceKindWords,
  basisWords,
  changeOf,
  dateTile,
  datesWords,
  dayWords,
  draftFromAdvice,
  draftOf,
  EMPTY_DRAFT,
  groupAdvice,
  groupRates,
  isThere,
  lastChangeLine,
  mayStillLand,
  moneyWords,
  priceWords,
  putThereByOwn,
  rangeWords,
  roomName,
  seenOf,
  settersWords,
  timeTile,
  timeWords,
  type DeskFilter,
  type RateDraft,
} from "./pricing-desk-format.js";
import { addedToQuoteWords, listVatOf, listVatWords, priceVatMark, wholeBookingsWords, type ListVat } from "./rate-vat.js";
import "../enquiries/EnquiriesDesk.css";
import "./PricingDesk.css";
import "./CompetitorWatch.css";

// ---------------------------------------------------------------------------
// The Pricing desk (Blake, 17 October 2026): "we want the venue admin to be
// able to add/change their pricing on their own, but also we could perhaps
// give them suggestions to pricing like hotels and airways do".
//
// The Enquiries desk's composition: the ivory sheet holds the price list,
// room by room, each rate with who changed it and when; the copper plane's
// counts are its filters; the forest panel beside it opens one rate, one
// suggestion or the rate form, so the list is never lost.
//
// Who sees what follows the API (routes/pricing-desk.ts): the venue's
// commercial team reads the list; only those who set prices see edit
// controls and suggestions, and everyone else is told, by name, who to ask.
// A suggestion is advice: it opens the form filled in, and nothing changes
// until a person saves it.
//
// What is typed in a form stays theirs until it is saved or let go
// (desk-words.ts): another row can be opened beside it, and the sheet lists
// what is not saved yet. An answer that comes after the person has moved on
// is said, and never takes the panel they have turned to.
// ---------------------------------------------------------------------------

const WIDE_DESK = "(min-width: 1180px)";

type DeskRead =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly desk: Desk; readonly refreshing: boolean };

type AdviceRead =
  | { readonly status: "idle" | "loading" | "error" }
  | { readonly status: "ready"; readonly advice: PricingAdvice };

type FormOpen = RateOpened & { readonly kind: "form" };

type Open =
  | { readonly kind: "rate"; readonly id: string }
  | { readonly kind: "advice"; readonly key: string }
  | FormOpen
  // The competitor watch: one venue, the venue form (null: a new one), and
  // the form for a figure (replacing one, or new).
  | { readonly kind: "competitor"; readonly id: string }
  | { readonly kind: "competitor-form"; readonly id: string | null }
  | { readonly kind: "capture-form"; readonly competitorId: string; readonly replaces: CompetitorCapture | null };

type Notice =
  | { readonly kind: "saved"; readonly name: string; readonly rest: string }
  | { readonly kind: "retired"; readonly rule: DeskRule }
  | { readonly kind: "restored"; readonly name: string }
  | { readonly kind: "dismissed"; readonly item: PricingAdviceItem }
  | { readonly kind: "said"; readonly text: string }
  | { readonly kind: "failed"; readonly text: string };

type Busy = "save" | "retire" | "restore" | "dismiss" | "undo" | null;

/** The panel that is open, named so that an answer can tell whether the
 *  person is still at it. The notice's own steps belong to none. */
function placeOf(open: Open | null): string {
  if (open === null) return "";
  if (open.kind === "form") return `form/${open.mode}/${open.ruleId ?? "new"}/${open.adviceKey ?? ""}`;
  if (open.kind === "capture-form") return `capture-form/${open.competitorId}/${open.replaces?.id ?? "new"}`;
  return open.kind === "advice" ? `advice/${open.key}` : `${open.kind}/${open.id ?? "new"}`;
}

const MOVE_KEYS: Readonly<Record<string, (index: number, last: number) => number>> = {
  ArrowDown: (index, last) => Math.min(last, index + 1),
  j: (index, last) => Math.min(last, index + 1),
  ArrowUp: (index) => Math.max(0, index - 1),
  k: (index) => Math.max(0, index - 1),
  Home: () => 0,
  End: (_, last) => last,
};

function errorWords(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() !== "" ? error.message : fallback;
}

/** No answer, or none that says what became of a save. */
function unsureWords(where: string): string {
  return `No answer came, so nobody can tell yet whether this was saved. ${where} is being read again: look there before you save it again.`;
}

/** Once the list has been read again after a save without an answer, and says what it said before. */
const NOT_THERE = "No answer came to that save, and the price list, read again just now, does not have it. What you typed is still here: save again.";

const UNSURE = unsureWords("The price list");

/** What is on the desk is of whoever is signed in: another person starts afresh. */
export function PricingDesk(): ReactElement {
  const person = useAuthStore((state) => state.user?.id ?? "");
  return <PersonsDesk key={person} person={person} />;
}

function PersonsDesk({ person }: { readonly person: string }): ReactElement {
  const venueId = useAuthStore((state) => state.user?.venueId ?? null);
  const userName = useAuthStore((state) => state.user?.name ?? null);
  const addToast = useToastStore((state) => state.addToast);
  const wide = useMediaQuery(WIDE_DESK);
  const titleId = useId();
  const [nowMs] = useState(() => Date.now());
  const [read, setRead] = useState<DeskRead>({ status: "loading" });
  const [adviceRead, setAdviceRead] = useState<AdviceRead>({ status: "idle" });
  const [deskReloads, setDeskReloads] = useState(0);
  const [adviceReloads, setAdviceReloads] = useState(0);
  const [filter, setFilter] = useState<DeskFilter>("in_use");
  const [open, setOpen] = useState<Open | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  /** The panel that the step under way was taken from. */
  const [busyAt, setBusyAt] = useState("");
  const [panelError, setPanelError] = useState<string | null>(null);
  const [watchRead, setWatchRead] = useState<WatchRead>({ status: "idle" });
  const [watchReloads, setWatchReloads] = useState(0);
  const [watchBusy, setWatchBusy] = useState<WatchBusy | null>(null);
  const [watchBusyAt, setWatchBusyAt] = useState("");
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** The row the open panel came from, for focus to return to. */
  const lastRow = useRef<string | null>(null);
  const returning = useRef(false);
  const focusPanelRef = useRef(false);
  const unsavedRates = useUnsavedRecords("rate");
  const unsavedCompetitors = useUnsavedRecords("competitor");
  const unsavedFigures = useUnsavedRecords("figure");

  // Where the person is as an answer lands: null once the desk has gone.
  const place = placeOf(open);
  const placeNow = useRef<string | null>(null);
  useEffect(() => { placeNow.current = place; }, [place]);
  useEffect(() => () => { placeNow.current = null; }, []);

  // The changes that nobody knows the end of, kept beyond this desk: a list asked for since them says it (`settle`).
  const [lost] = useDeskWords("presses", venueId ?? "");
  const settle = useRef<(read: Desk, asked: readonly LostPress[]) => void>(() => undefined);

  // The list. A refresh keeps the list on screen while it is read again.
  useEffect(() => {
    if (venueId === null) return;
    const controller = new AbortController();
    const asked = recallWords(person, "presses", venueId) ?? [];
    setRead((previous) => (previous.status === "ready" ? { ...previous, refreshing: true } : { status: "loading" }));
    getPricingDesk(venueId, controller.signal)
      .then((desk) => {
        setRead({ status: "ready", desk, refreshing: false });
        settle.current(desk, asked);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setRead((previous) => (previous.status === "ready" ? { ...previous, refreshing: false } : { status: "error" }));
        setNotice((current) => (current === null || current.kind !== "failed"
          ? { kind: "failed", text: errorWords(error, "The price list could not be read again. What is shown may be out of date.") }
          : current));
      });
    return () => { controller.abort(); };
  }, [person, venueId, deskReloads]);

  const desk = read.status === "ready" ? read.desk : null;
  const canSetPrices = desk?.canSetPrices ?? false;

  // Suggestions, for the people who set prices only.
  useEffect(() => {
    if (venueId === null || !canSetPrices) return;
    const controller = new AbortController();
    setAdviceRead((previous) => (previous.status === "ready" ? previous : { status: "loading" }));
    getPricingAdvice(venueId, controller.signal)
      .then((advice) => { setAdviceRead({ status: "ready", advice }); })
      .catch(() => { if (!controller.signal.aborted) setAdviceRead({ status: "error" }); });
    return () => { controller.abort(); };
  }, [venueId, canSetPrices, adviceReloads]);

  // The competitor watch, for the same people: kept beside the price list,
  // never read by the suggestions.
  useEffect(() => {
    if (venueId === null || !canSetPrices) return;
    const controller = new AbortController();
    setWatchRead((previous) => (previous.status === "ready" ? { ...previous, refreshing: true } : { status: "loading" }));
    watchApi.getCompetitorWatch(venueId, controller.signal)
      .then((watch) => { setWatchRead({ status: "ready", watch, refreshing: false }); })
      .catch(() => {
        if (controller.signal.aborted) return;
        setWatchRead((previous) => (previous.status === "ready" ? { ...previous, refreshing: false } : { status: "error" }));
      });
    return () => { controller.abort(); };
  }, [venueId, canSetPrices, watchReloads]);

  // A rate's form says the venue's usual VAT, which can change meanwhile, and a save without an answer can still come to
  // be: looked at again, or back on a connection, the list is read again.
  const looksAgain = (open?.kind === "form" || lost !== null) && busy === null;
  useEffect(() => {
    if (!looksAgain) return;
    const onVisible = (): void => { if (document.visibilityState === "visible") setDeskReloads((count) => count + 1); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [looksAgain]);

  // Focus follows the reader into what they opened, and back to its row.
  useEffect(() => {
    if (open !== null && focusPanelRef.current) {
      focusPanelRef.current = false;
      headingRef.current?.focus();
    }
    if (open === null && returning.current) {
      returning.current = false;
      const key = lastRow.current;
      const row = key === null ? null : listRef.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`);
      (row ?? titleRef.current)?.focus();
    }
  }, [open]);

  const advice = adviceRead.status === "ready" ? adviceRead.advice : null;
  const live = desk?.rules ?? [];
  const inUse = live.filter((rule) => rule.isActive);
  const paused = live.filter((rule) => !rule.isActive);
  const retired = desk?.retired ?? [];
  const rooms = desk?.rooms ?? [];
  const timeZone = desk?.venue.timezone ?? "Europe/London";
  const currency = live[0]?.currency ?? "GBP";
  const vat = listVatOf(desk?.vat, vatDay(nowMs));
  const wholeBookings = vat === null ? null : wholeBookingsWords(vat);
  const addedToQuote = vat === null ? null : addedToQuoteWords(vat);

  const openThing = (next: Open, rowKey: string | null): void => {
    focusPanelRef.current = true;
    setPanelError(null);
    lastRow.current = rowKey;
    setOpen(next);
  };

  const close = useCallback((): void => {
    returning.current = true;
    setPanelError(null);
    setOpen(null);
  }, []);

  /** The step taken at `from` is done: on to what comes of it, unless the
   *  person has turned to something else since. */
  const goOn = (from: string, next: Open | null): void => {
    if (placeNow.current !== from) return;
    if (next === null) {
      lastRow.current = null;
      close();
    } else openThing(next, next.kind === "rate" || next.kind === "competitor" ? `${next.kind}:${next.id}` : lastRow.current);
  };

  /** What came of a step, where the person is: under the counts, or as a
   *  notice of their own once they have left the desk. */
  const tell = (said: Notice, away: string): void => {
    if (placeNow.current !== null) setNotice(said);
    else addToast(away, said.kind === "failed" ? "error" : "success", said.kind === "failed" ? { person, stay: true } : { person });
  };

  /** A step that did not happen: said in the panel it was taken from, or by
   *  name to somebody who has moved on, who cannot see what they typed. */
  const notDone = (from: string, about: string, text: string, typed = false): void => {
    if (from !== "" && placeNow.current === from) {
      setPanelError(text);
      return;
    }
    const away = `${about}: ${withoutBesideWords(text)}${typed ? " What you typed is kept on the Pricing desk." : ""}`;
    tell({ kind: "failed", text: away }, away);
  };

  const reloadAll = (): void => {
    setDeskReloads((count) => count + 1);
    if (canSetPrices) setAdviceReloads((count) => count + 1);
  };

  /** A rate just saved, on the list at once: the panel that opens on it has it to show. */
  const showSaved = (saved: PricingRule): void => {
    setRead((current) => current.status !== "ready" ? current
      : { ...current, desk: withSavedRate(current.desk, saved, userName ?? "you", new Date().toISOString()) });
  };

  /** A save has ended. Once this desk has gone, the one on screen is told. */
  const ended = (end: PricingEnd): void => {
    if (placeNow.current === null) tellDeskOnScreen("pricing", { person, venueId }, end);
  };
  // Told of a save that an earlier desk sent, this one reads that list again,
  // and its form goes on to what was saved, as if it had sent it itself.
  useLeftSave("pricing", venueId, (end) => {
    if (end.list === "rates") {
      if (end.saved !== null) {
        showSaved(end.saved);
        goOn(end.from, { kind: "rate", id: end.saved.id });
      }
      reloadAll();
    } else {
      if (end.saved !== null) {
        setWatchRead({ status: "ready", watch: end.saved.watch, refreshing: false });
        goOn(end.from, { kind: "competitor", id: end.saved.id });
      }
      setWatchReloads((count) => count + 1);
    }
    return false;
  });

  const ruleById = (id: string): DeskRule | undefined => live.find((rule) => rule.id === id) ?? retired.find((rule) => rule.id === id);

  // --- Writes -------------------------------------------------------------

  /** The person's changes to rates without an answer, as they are kept at this moment. */
  const lostNow = (): readonly LostPress[] => (venueId === null ? null : recallWords(person, "presses", venueId)) ?? [];
  const keepLost = (presses: readonly LostPress[]): void => {
    if (venueId !== null) keepWords(person, "presses", venueId, presses.length === 0 ? null : presses);
  };

  /** What became of the changes whose answers never came, by a list asked for since. Each is said, however many there are;
   *  one that the list does not have is said once, and is known until a list has it or it can no longer come to be. */
  const settleLost = (next: Desk, asked: readonly LostPress[]): void => {
    const said: { readonly text: string; readonly failed: boolean }[] = [];
    for (const record of new Set(asked.map((press) => press.record))) {
      const presses = lostNow().filter((press) => press.record === record);
      const others = lostNow().filter((press) => press.record !== record);
      const last = presses[presses.length - 1];
      const rule = next.rules.find(({ id }) => id === last?.ruleId);
      const typed = recallWords(person, "rate", record);
      // Pressed again since, it is that press that counts.
      if (last === undefined || rule === undefined || typed?.sending === true || !asked.some(({ sent }) => sent === last.sent)) continue;
      if (typed === null || (typed.unfinished.length === 0 && unsavedChanges(draftOf(rule), typed.changes).length === 0)) {
        keepWords(person, "rate", record, null);
        const there = presses.some(({ sent }) => isThere(rule, sent));
        keepLost(there ? others : [...others, ...presses.filter(({ sent }) => mayStillLand(rule, sent))]);
        if (!there) continue;
        said.push({ text: `Saved “${rule.name}”.`, failed: false });
        goOn(last.from, { kind: "rate", id: rule.id });
        continue;
      }
      // There are words that the list does not have: "Saved" is said of none of them.
      const text = isThere(rule, last.sent) ? LANDED_SINCE : NOT_THERE;
      if (last.told === "" || last.told === text || (text === NOT_THERE && last.told !== undefined)) continue;
      keepLost([...others, ...presses.slice(0, -1), { ...last, told: text }]);
      if (placeNow.current !== last.from) said.push({ text: `“${rule.name}”: ${text}`, failed: true });
      else {
        setPanelError(text);
        setNotice((notice) => (notice?.kind === "failed" && notice.text.includes(NOT_THERE) ? null : notice));
      }
    }
    if (said.length > 0) setNotice({ kind: said.some(({ failed }) => failed) ? "failed" : "said", text: said.map(({ text }) => text).join(" ") });
  };
  useEffect(() => { settle.current = settleLost; });

  /** Kept with the words, so that a desk left and come back to knows of a save
   *  still on its way. Words saved or let go meanwhile are not brought back. */
  const markSending = (form: "rate" | "competitor" | "figure", record: string, sending: boolean): void => {
    amendWords(person, form, record, (words) => ({ ...words, sending }));
  };

  const start = (step: Exclude<Busy, null>, from: string): void => {
    setBusy(step);
    setBusyAt(from);
    setPanelError(null);
  };

  /** A change to a rate goes with what the list showed of it: one a colleague
   *  has changed since is refused, nothing is written, and the form keeps the
   *  person's words beside what was saved. */
  const save = (form: FormOpen, draft: RateDraft, body: CreatePricingRuleInput, standing: RateDraft | null): void => {
    if (venueId === null || busy !== null) return;
    const from = placeOf(form);
    const record = rateRecord(venueId, form);
    start("save", from);
    // What is said in this form from now on is of this press.
    keepLost(lostNow().map((press) => (press.record === record ? { ...press, told: "" } : press)));
    markSending("rate", record, true);
    const followed = form.adviceKey === null ? {} : { adviceKey: form.adviceKey };
    const changed = changeOf(standing ?? form.initial, body, draft);
    const shown = form.ruleId === null ? undefined : ruleById(form.ruleId);
    let sent: UpdatePricingRuleInput = { ...changed, ...(shown === undefined ? {} : { seen: seenOf(shown, changed) }), ...followed };
    /** A change to a rate. What stands in its way may be this person's own
     *  earlier press, whose answer never came: it then goes once more, over it. */
    const update = async (ruleId: string): Promise<PricingRule> => {
      try {
        return await pricingApi.updatePricingRule(venueId, ruleId, sent);
      } catch (error: unknown) {
        const refused = pricingApi.rateChangedSinceSeen(error);
        const own = lostNow().filter((press) => press.ruleId === ruleId).map((press) => press.sent);
        if (refused === null || refused.rule === null || !putThereByOwn(refused.rule, refused.fields, own)) throw error;
        sent = { ...sent, seen: seenOf(refused.rule, changed) };
        return await pricingApi.updatePricingRule(venueId, ruleId, sent);
      }
    };
    const write = form.mode === "edit" && form.ruleId !== null
      ? update(form.ruleId)
      : pricingApi.createPricingRule(venueId, { ...body, ...followed });
    let end: PricingEnd = { list: "rates", from, saved: null };
    write
      .then((saved) => {
        end = { list: "rates", from, saved };
        keepLost(lostNow().filter((press) => press.ruleId !== saved.id || mayStillLand(saved, press.sent)));
        keepWords(person, "rate", record, null);
        // An API from before a rate had a VAT keeps the rate without it.
        const rest = [undefined, saved.vatTreatment ?? null].includes(changed.vatTreatment) ? "" : " The VAT you chose was not saved with it.";
        tell({ kind: "saved", name: saved.name, rest }, `Saved “${saved.name}”.${rest}`);
        showSaved(saved);
        goOn(from, { kind: "rate", id: saved.id });
        reloadAll();
      })
      .catch((error: unknown) => {
        const about = draft.name.trim() === "" ? "The rate" : `“${draft.name.trim()}”`;
        const refused = pricingApi.rateChangedSinceSeen(error);
        const stands = refused?.rule ?? null;
        if (refused !== null && stands !== null) {
          // The form reads the rate from the list, so what was saved stands
          // beside the person's words as soon as the list holds it.
          setRead((current) => current.status !== "ready" ? current : { ...current, desk: withRateAsItStands(current.desk, stands) });
          amendWords(person, "rate", record, (words) => rateWordsRefused(words, refused, standing ?? form.initial));
          notDone(from, about, rateNotSavedWords(refused, stands, changeRecord(standing ?? form.initial, [], draft), Date.now(), timeZone), true);
          reloadAll();
          return;
        }
        const unsure = error instanceof ApiError && answerUnknown(error);
        if (form.ruleId !== null && answerUnknown(error)) keepLost([...lostNow(), { record, from, ruleId: form.ruleId, sent }]);
        notDone(from, about, unsure ? UNSURE : ruleSaveError(error, "The rate could not be saved. Nothing was changed."), true);
        // Read again too when the answer was cut short, when the rate was changed
        // elsewhere in a way the answer could not show, or has gone from the list.
        if (answerUnknown(error) || refused !== null || (error instanceof ApiError && error.status === 404)) reloadAll();
      })
      .finally(() => {
        markSending("rate", record, false);
        setBusy(null);
        ended(end);
      });
  };

  /** The presses sent from a form that no list has had and that can still come to be. */
  const mayStill = (presses: readonly LostPress[], record: string): readonly LostPress[] => presses.filter((press) => {
    const rule = live.find(({ id }) => id === press.ruleId);
    return press.record === record && press.told !== LANDED_SINCE && rule !== undefined && mayStillLand(rule, press.sent);
  });

  /** A rate's form is closed with nothing kept of what was typed. A save of it that nobody answered cannot be called back. */
  const letGo = (form: FormOpen): void => {
    const record = venueId === null ? "" : rateRecord(venueId, form);
    const presses = lostNow().filter((press) => press.record === record);
    const still = mayStill(presses, record);
    if (presses.some(({ told }) => told !== MAY_STILL_STAND)) {
      keepLost([...lostNow().filter((press) => press.record !== record), ...still.map((press) => ({ ...press, told: MAY_STILL_STAND }))]);
      setNotice(still.length === 0 ? null : { kind: "said", text: `“${form.original?.name ?? ""}”: ${MAY_STILL_STAND}` });
    }
    close();
  };

  const retire = (rule: DeskRule): void => {
    if (venueId === null || busy !== null) return;
    const from = place;
    start("retire", from);
    pricingApi.deletePricingRule(venueId, rule.id)
      .then(() => {
        tell({ kind: "retired", rule }, `Retired “${rule.name}”.`);
        goOn(from, null);
        reloadAll();
      })
      .catch((error: unknown) => { notDone(from, `“${rule.name}”`, errorWords(error, "The rate could not be retired. It is still in use.")); })
      .finally(() => { setBusy(null); });
  };

  /** Brings a retired rate back: as it was before it was just retired
   *  (Undo), or not in use from the Retired list, so nothing quotes it
   *  before someone has looked at it. */
  const restore = (rule: DeskRule, isActive: boolean, from: "notice" | "panel"): void => {
    if (venueId === null || busy !== null) return;
    const at = place;
    start("restore", at);
    pricingApi.restorePricingRule(venueId, rule.id, isActive)
      .then((back) => {
        tell({ kind: "restored", name: back.name }, `Brought back “${back.name}”.`);
        goOn(at, { kind: "rate", id: back.id });
        reloadAll();
      })
      .catch((error: unknown) => {
        notDone(from === "notice" ? "" : at, `“${rule.name}”`, errorWords(error, "The rate could not be brought back. It is still retired."));
      })
      .finally(() => { setBusy(null); });
  };

  const dismiss = (item: PricingAdviceItem): void => {
    if (venueId === null || busy !== null) return;
    const from = place;
    start("dismiss", from);
    dismissPricingAdvice(venueId, item.key)
      .then(() => {
        tell({ kind: "dismissed", item }, `Dismissed the suggestion for ${dayWords(item.date)}.`);
        goOn(from, null);
        setAdviceReloads((count) => count + 1);
      })
      .catch((error: unknown) => {
        notDone(from, `The suggestion for ${dayWords(item.date)}`, errorWords(error, "The suggestion could not be dismissed. It is still listed."));
      })
      .finally(() => { setBusy(null); });
  };

  const undoDismiss = (item: PricingAdviceItem): void => {
    if (venueId === null || busy !== null) return;
    start("undo", "");
    restorePricingAdvice(venueId, item.key)
      .then(() => {
        setNotice(null);
        setAdviceReloads((count) => count + 1);
      })
      .catch((error: unknown) => { setNotice({ kind: "failed", text: errorWords(error, "The suggestion could not be brought back.") }); })
      .finally(() => { setBusy(null); });
  };

  /** A rate's form: with what was typed in it before, if that is not saved. */
  const openRateForm = (form: RateOpened, rowKey: string | null): void => {
    const kept = venueId === null ? null : recallWords(person, "rate", rateRecord(venueId, form));
    openThing({ kind: "form", ...(kept?.form ?? form) }, rowKey);
  };

  const acceptAdvice = (item: PricingAdviceItem, rule: DeskRule): void => {
    const opened = draftFromAdvice(item, rule);
    openRateForm({
      mode: opened.mode, ruleId: opened.mode === "edit" ? rule.id : null,
      original: opened.mode === "edit" ? draftOf(rule) : null, initial: opened.draft,
      adviceKey: item.key, fromAdvice: `From a suggestion for ${dayWords(item.date)}`,
    }, lastRow.current);
  };

  const addRate = (): void => {
    openRateForm({
      mode: "create", ruleId: null, original: null,
      initial: { ...EMPTY_DRAFT, spaceId: rooms[0]?.id ?? "" }, adviceKey: null, fromAdvice: null,
    }, null);
  };

  // --- The competitor watch ------------------------------------------------

  const watch: CompetitorWatch | null = watchRead.status === "ready" ? watchRead.watch : null;

  const startWatch = (kind: WatchBusy, from: string): void => {
    setWatchBusy(kind);
    setWatchBusyAt(from);
    setPanelError(null);
  };

  /** One write to the watch: the answer is the watch as it now stands. */
  const watchWrite = (
    kind: WatchBusy,
    /** What it is about, for somebody who has moved on; null for the set itself. */
    about: string | null,
    write: () => Promise<{ readonly watch: CompetitorWatch; readonly said: string | null; readonly then: Open | null | "keep" }>,
    fallback: string,
    /** The words it saves, for a form. */
    typed: { readonly form: "competitor" | "figure"; readonly record: string } | null = null,
  ): void => {
    if (venueId === null || watchBusy !== null) return;
    const from = place;
    startWatch(kind, from);
    if (typed !== null) markSending(typed.form, typed.record, true);
    let end: PricingEnd = { list: "competitors", from, saved: null };
    write()
      .then(({ watch: next, said, then }) => {
        if (then !== "keep" && then?.kind === "competitor") end = { list: "competitors", from, saved: { watch: next, id: then.id } };
        setWatchRead({ status: "ready", watch: next, refreshing: false });
        if (said !== null) tell({ kind: "said", text: said }, said);
        if (then !== "keep") goOn(from, then);
      })
      .catch((error: unknown) => {
        const unsure = (kind === "add" || kind === "capture") && error instanceof ApiError && answerUnknown(error);
        const text = unsure ? unsureWords("The competitor set") : errorWords(error, fallback);
        // Starting the set and checking the pages are pressed from the sheet
        // or the overview, so their failures are said under the counts.
        if (about === null) tell({ kind: "failed", text }, text);
        else notDone(from, about, text, kind === "add" || kind === "capture");
        if (unsure) setWatchReloads((count) => count + 1);
      })
      .finally(() => {
        if (typed !== null) markSending(typed.form, typed.record, false);
        setWatchBusy(null);
        setUploadPercent(null);
        ended(end);
      });
  };

  const competitorById = (id: string): CompetitorWatch["competitors"][number] | undefined => watch?.competitors.find((competitor) => competitor.id === id);

  const startSuggested = (): void => {
    if (venueId === null) return;
    watchWrite("start", null, async () => {
      const next = await watchApi.startSuggestedSet(venueId);
      const added = next.competitors.length === 1 ? "1 venue" : `${String(next.competitors.length)} venues`;
      return { watch: next, said: `Added the suggested set: ${added}, each with its reason.`, then: "keep" };
    }, "The suggested set could not be added. Nothing was changed.");
  };

  const openCompetitorForm = (id: string | null): void => { openThing({ kind: "competitor-form", id }, id === null ? null : `competitor:${id}`); };

  const addCompetitor = (body: CompetitorCreate): void => {
    if (venueId === null) return;
    const record = competitorRecord(venueId, null);
    watchWrite("add", body.name, async () => {
      const added = await watchApi.addCompetitor(venueId, body);
      keepWords(person, "competitor", record, null);
      return { watch: added.watch, said: `Added ${body.name} to the set.`, then: { kind: "competitor", id: added.id } };
    }, "The venue could not be saved. Nothing was changed.", { form: "competitor", record });
  };

  /**
   * A change to a venue in the set: only the fields the person changed, with
   * what they saw of each. Refused because a colleague changed one of them
   * since, nothing is written: the watch is shown as it stands, the form says
   * so and keeps the person's words beside what was saved.
   */
  const changeCompetitor = async (id: string, body: CompetitorUpdate): Promise<void> => {
    if (venueId === null || watchBusy !== null) return;
    const from = place;
    const about = competitorById(id)?.name ?? "The venue";
    const record = competitorRecord(venueId, id);
    startWatch("change", from);
    markSending("competitor", record, true);
    let end: PricingEnd = { list: "competitors", from, saved: null };
    try {
      const changed = await watchApi.changeCompetitorAsSeen(venueId, id, body);
      end = { list: "competitors", from, saved: { watch: changed.watch, id } };
      const name = changed.watch.competitors.find((competitor) => competitor.id === id)?.name ?? body.name ?? "the venue";
      keepWords(person, "competitor", record, null);
      setWatchRead({ status: "ready", watch: changed.watch, refreshing: false });
      const said = changed.checkReset ? `Saved ${name}. Its weekly page check is off until it is allowed again.` : `Saved ${name}.`;
      tell({ kind: "said", text: said }, said);
      goOn(from, { kind: "competitor", id });
    } catch (error: unknown) {
      const refused = await watchApi.competitorChangedSinceSeen(error, venueId, watchApi.getCompetitorWatch).catch(() => null);
      // The form reads the venue from the watch, so what was saved stands
      // beside the person's words as soon as the watch is shown as it is.
      if (refused !== null) {
        setWatchRead({ status: "ready", watch: refused.watch, refreshing: false });
        if (refused.watch.competitors.some((competitor) => competitor.id === id)) {
          notDone(from, about, notSavedWords("venue", refused.changedAt, Date.now(), refused.watch.timezone), true);
          return;
        }
        const text = `${about} is no longer in the set, so nothing was saved.`;
        tell({ kind: "failed", text }, text);
        goOn(from, null);
        return;
      }
      const unsure = error instanceof ApiError && answerUnknown(error);
      notDone(from, about, unsure ? unsureWords("The competitor set") : errorWords(error, "The venue could not be saved. Nothing was changed."), true);
      if (unsure) setWatchReloads((count) => count + 1);
    } finally {
      markSending("competitor", record, false);
      setWatchBusy(null);
      ended(end);
    }
  };

  /**
   * The weekly check, allowed for the website and page the person was shown.
   * Refused because a colleague changed the address since, nothing is
   * allowed: the panel shows the address as it now stands, says so, and the
   * ticks are asked for again, for that site.
   */
  const allowCheck = async (competitor: CompetitorWatch["competitors"][number]): Promise<void> => {
    if (venueId === null || watchBusy !== null) return;
    const from = place;
    startWatch("allow", from);
    try {
      const next = await watchApi.allowPageCheck(venueId, competitor.id, { website: competitor.website, pricePageUrl: competitor.pricePageUrl });
      setWatchRead({ status: "ready", watch: next, refreshing: false });
      const said = `The weekly page check for ${competitor.name} is on, under your name.`;
      tell({ kind: "said", text: said }, said);
    } catch (error: unknown) {
      const refused = await watchApi.competitorChangedSinceSeen(error, venueId, watchApi.getCompetitorWatch).catch(() => null);
      if (refused === null) {
        notDone(from, competitor.name, errorWords(error, "The check could not be turned on. It is still off."));
        return;
      }
      setWatchRead({ status: "ready", watch: refused.watch, refreshing: false });
      notDone(from, competitor.name, notChangedWords("venue", refused.changedAt, Date.now(), refused.watch.timezone));
    } finally {
      setWatchBusy(null);
    }
  };

  /** A step on the open venue; removing it closes the panel. */
  const competitorStep = (kind: WatchBusy, about: string, step: () => Promise<CompetitorWatch>, said: string | null, fallback: string): void => {
    watchWrite(kind, about, async () => ({ watch: await step(), said, then: kind === "remove" ? null : "keep" }), fallback);
  };

  const saveCapture = (competitorId: string, replaces: CompetitorCapture | null, body: CaptureCreateInput, evidence: File | null): void => {
    if (venueId === null) return;
    const name = competitorById(competitorId)?.name ?? "the venue";
    const record = captureRecord(venueId, competitorId, replaces);
    watchWrite("capture", `${body.packageName} at ${name}`, async () => {
      let evidenceFileId: string | null = null;
      if (evidence !== null) {
        setUploadPercent(0);
        try {
          evidenceFileId = (await uploadFile(evidence, "competitor_watch", competitorId, (progress) => { setUploadPercent(progress.percent); })).fileId;
        } catch (error) {
          if (error instanceof ApiError && error.code === "UPLOADS_DISABLED") {
            throw new Error("Screenshots cannot be stored on this system yet. Remove the screenshot to save the figure without one.");
          }
          throw new Error("The screenshot could not be stored, so the figure was not saved. Try again, or save it without the screenshot.");
        } finally {
          setUploadPercent(null);
        }
      }
      const saved = await watchApi.recordCapture(venueId, competitorId, { ...body, evidenceFileId });
      keepWords(person, "figure", record, null);
      return { watch: saved.watch, said: `Recorded ${body.packageName} for ${name}.`, then: { kind: "competitor", id: competitorId } };
    }, "The figure could not be saved. Nothing was recorded.", { form: "figure", record });
  };

  const checkPages = (): void => {
    if (venueId === null) return;
    watchWrite("check", null, async () => {
      const done = await watchApi.checkPagesNow(venueId);
      return { watch: done.watch, said: runWords(done.run), then: "keep" };
    }, "The pages could not be checked. Nothing was changed.");
  };

  // --- Keys ---------------------------------------------------------------

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const move = MOVE_KEYS[event.key];
    if (move === undefined) return;
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-row-key]") ?? [])];
    const index = rows.findIndex((row) => row === document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    rows[move(index, rows.length - 1)]?.focus();
  };

  const onDeskKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || event.defaultPrevented || open === null || busy !== null || watchBusy !== null) return;
    // A form put away this way keeps what was typed in it.
    event.preventDefault();
    close();
  };

  // --- What is shown --------------------------------------------------------

  if (venueId === null) {
    return (
      <div className="enq-desk enq-desk--single pdk-desk" data-register="ivory">
        <section className="enq-sheet" aria-labelledby={titleId}>
          <header className="enq-head"><h1 id={titleId}>Pricing</h1></header>
          <p className="enq-summary">Prices are kept for each venue, and this account is not connected to one. A Venviewer administrator can change any venue's prices from Admin.</p>
        </section>
      </div>
    );
  }

  const greeting = deskGreeting(nowMs, userName);
  const suggestionsTotal = advice?.total ?? null;
  const openRule = open?.kind === "rate" ? ruleById(open.id) ?? null : null;
  const openItem = open?.kind === "advice" ? advice?.items.find((item) => item.key === open.key) ?? null : null;
  const openCompetitor = open?.kind === "competitor" ? competitorById(open.id) ?? null : null;
  const formCompetitor = open?.kind === "competitor-form" && open.id !== null ? competitorById(open.id) ?? null : null;
  const captureCompetitor = open?.kind === "capture-form" ? competitorById(open.competitorId) ?? null : null;
  const showPanel = open !== null && (
    open.kind === "form" || openRule !== null || openItem !== null || openCompetitor !== null
    || (open.kind === "competitor-form" && watch !== null && (open.id === null || formCompetitor !== null))
    || captureCompetitor !== null
  );
  const showSheet = wide || !showPanel;
  const layout = wide ? "wide" as const : "single" as const;
  const savingHere = busy === "save" && busyAt === place;
  const watchSavingHere = watchBusy !== null && watchBusyAt === place;

  // With nothing typed over the rate, there are no words of which these could speak: only that the save may still come to be.
  const formRecord = open?.kind === "form" && open.mode === "edit" ? rateRecord(venueId, open) : null;
  const ofNoWords = formRecord !== null && !unsavedRates.some(({ record }) => record === formRecord)
    && (panelError === UNSURE || panelError === NOT_THERE || panelError === LANDED_SINCE);
  const formError = !ofNoWords ? panelError : mayStill(lost ?? [], formRecord).length > 0 ? MAY_STILL_STAND : null;

  // What is typed and not saved, but for the form that is open now and what is on its way.
  const notSaved: readonly NotSaved[] = !canSetPrices ? [] : [
    ...unsavedRates.filter(({ words }) => words.venueId === venueId && !words.sending && placeOf({ kind: "form", ...words.form }) !== place).map(({ record, words }): NotSaved => {
      const rule = words.form.ruleId === null ? undefined : ruleById(words.form.ruleId);
      const listed = words.form.mode === "create" || (rule !== undefined && rule.deletedAt === null);
      return {
        key: `rate:${record}`, title: rateWordsTitle(words),
        onOpen: listed ? () => { openRateForm(words.form, rule === undefined ? null : `rate:${rule.id}`); } : null,
        ...(rule === undefined ? {} : { gone: "has been retired" }),
        onLetGo: () => { keepWords(person, "rate", record, null); },
      };
    }),
    ...(watch === null ? [] : unsavedCompetitors.filter(({ words }) => words.venueId === venueId && !words.sending && placeOf({ kind: "competitor-form", id: words.id }) !== place)
      .map(({ record, words }): NotSaved => ({
        key: `competitor:${record}`, title: competitorWordsTitle(words),
        onOpen: words.id === null || competitorById(words.id) !== undefined ? () => { openCompetitorForm(words.id); } : null,
        gone: "is no longer in the set",
        onLetGo: () => { keepWords(person, "competitor", record, null); },
      }))),
    ...(watch === null ? [] : unsavedFigures
      .filter(({ words }) => words.venueId === venueId && !words.sending && placeOf({ kind: "capture-form", competitorId: words.competitorId, replaces: words.replaces }) !== place)
      .map(({ record, words }): NotSaved => ({
        key: `figure:${record}`, title: captureWordsTitle(words),
        onOpen: competitorById(words.competitorId) === undefined ? null : () => {
          openThing({ kind: "capture-form", competitorId: words.competitorId, replaces: words.replaces }, `competitor:${words.competitorId}`);
        },
        gone: "is for a venue no longer in the set",
        onLetGo: () => { keepWords(person, "figure", record, null); },
      }))),
  ];

  const stages: readonly { readonly filter: DeskFilter; readonly label: string; readonly count: number | null }[] = [
    { filter: "in_use", label: "In use", count: desk === null ? null : inUse.length },
    { filter: "paused", label: "Not in use", count: desk === null ? null : paused.length },
    ...(canSetPrices ? [{ filter: "suggestions" as const, label: "Suggestions", count: suggestionsTotal }] : []),
    { filter: "retired", label: "Retired", count: desk === null ? null : retired.length },
    ...(canSetPrices ? [{ filter: "competitors" as const, label: "Competitors", count: watch?.competitors.length ?? null }] : []),
  ];

  return (
    <div className={`enq-desk pdk-desk${wide ? "" : " enq-desk--single"}`} data-register="ivory" onKeyDown={onDeskKey}>
      {showSheet && (
        <section className="enq-sheet" aria-labelledby={titleId}>
          <header className="enq-head">
            <p className="enq-greeting">
              <span>{greeting.date}</span>
              <span aria-hidden="true">·</span>
              <span>{greeting.greeting}</span>
            </p>
            <div className="pdk-head">
              <h1 id={titleId} ref={titleRef} tabIndex={-1}>Pricing</h1>
              {canSetPrices && (
                <button type="button" className="enq-button pdk-add" onClick={addRate} disabled={busy !== null}>Add a rate</button>
              )}
            </div>
          </header>
          <div className="enq-summary">
            {read.status === "loading" && <ActivityStatus>Reading the price list…</ActivityStatus>}
            {read.status === "error" && (
              <div className="enq-summary__retry">
                <p>The price list could not be read. Nothing has changed.</p>
                <button type="button" className="enq-button" onClick={() => { setDeskReloads((count) => count + 1); }}>Try again</button>
              </div>
            )}
            {desk !== null && (
              <p data-testid="pricing-summary">
                <strong>{inUse.length === 1 ? "1 rate" : `${inUse.length.toLocaleString("en-GB")} rates`}</strong> in use across{" "}
                <strong>{rooms.length === 1 ? "1 room" : `${rooms.length.toLocaleString("en-GB")} rooms`}</strong>.
                {canSetPrices
                  ? suggestionsTotal !== null && suggestionsTotal > 0
                    ? <> <strong>{suggestionsTotal === 1 ? "1 suggestion" : `${suggestionsTotal.toLocaleString("en-GB")} suggestions`}</strong> to look at.</>
                    : null
                  : <> Prices are set by {settersWords(desk.setters)}.</>}
              </p>
            )}
            {vat !== null && (
              <p className="pdk-vat" data-testid="pricing-vat"><span>{listVatWords(vat)}</span>{canSetPrices && <> <Link to="/dashboard?view=settings">Change this in Venue settings</Link></>}</p>
            )}
            {wholeBookings !== null && <p>{wholeBookings}</p>}
            {addedToQuote !== null && <p>{addedToQuote}</p>}
          </div>

          {desk !== null && (
            <div className="enq-stages pdk-stages" role="group" aria-label="Show rates">
              {stages.map((stage) => {
                const shown = stage.count === null ? "" : stage.count.toLocaleString("en-GB");
                return (
                  <button key={stage.filter} type="button" className="enq-stage" aria-pressed={filter === stage.filter}
                    aria-label={stage.count === null ? stage.label : `${stage.label}, ${shown}`}
                    onClick={() => { setFilter(stage.filter); }}>
                    <span className="enq-stage__count" aria-hidden="true">{shown}</span>
                    <span className="enq-stage__label" aria-hidden="true">{stage.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <NoticeLine notice={notice} busy={busy}
            onUndoRetire={(rule) => { restore(rule, rule.isActive, "notice"); }}
            onUndoDismiss={undoDismiss}
            onDone={() => { setNotice(null); }} />
          <div role="status">
            <NotSavedYet intro="Not saved yet:" items={notSaved} />
          </div>
          {read.status === "ready" && read.refreshing && <ActivityStatus className="enq-sheet__activity">Reading the price list again…</ActivityStatus>}

          {desk !== null && (
            <div className="enq-ledger pdk-ledger" ref={listRef} onKeyDown={moveFocus}>
              {filter === "suggestions" ? (
                <AdviceList read={adviceRead} openKey={open?.kind === "advice" ? open.key : null}
                  onRetry={() => { setAdviceReloads((count) => count + 1); }}
                  onOpen={(item) => { openThing({ kind: "advice", key: item.key }, `advice:${item.key}`); }} />
              ) : filter === "competitors" ? (
                <CompetitorLedger read={watchRead} titleId={titleId} busy={watchBusy}
                  openId={open?.kind === "competitor" ? open.id : open?.kind === "competitor-form" ? open.id : open?.kind === "capture-form" ? open.competitorId : null}
                  onRetry={() => { setWatchReloads((count) => count + 1); }}
                  onOpen={(id) => { openThing({ kind: "competitor", id }, `competitor:${id}`); }}
                  onStart={startSuggested}
                  onAdd={() => { openCompetitorForm(null); }}
                  onCheckPages={checkPages} />
              ) : (
                <RateList
                  rules={filter === "in_use" ? inUse : filter === "paused" ? paused : retired}
                  filter={filter}
                  rooms={rooms}
                  timeZone={timeZone}
                  vat={vat}
                  titleId={titleId}
                  openId={open?.kind === "rate" ? open.id : open?.kind === "form" ? open.ruleId : null}
                  onOpen={(rule) => { openThing({ kind: "rate", id: rule.id }, `rate:${rule.id}`); }}
                />
              )}
            </div>
          )}
        </section>
      )}

      {showPanel && open.kind === "form" && (
        <PanelFrame label={open.mode === "create" ? "Add a rate" : "Change a rate"} layout={layout} onClose={close}>
          <RateForm
            key={place}
            venueId={venueId}
            form={open}
            rule={open.ruleId === null ? null : ruleById(open.ruleId) ?? null}
            rooms={rooms}
            currency={currency}
            others={live.filter((rule) => rule.id !== open.ruleId)}
            vat={vat}
            saving={savingHere}
            waiting={busy !== null && !savingHere}
            error={formError}
            headingRef={headingRef}
            onCancel={() => { letGo(open); }}
            onSave={(draft, body, standing) => { save(open, draft, body, standing); }}
          />
        </PanelFrame>
      )}
      {showPanel && openRule !== null && (
        <RatePanel
          key={openRule.id}
          rule={openRule}
          rooms={rooms}
          timeZone={timeZone}
          canSetPrices={canSetPrices}
          setters={desk?.setters ?? []}
          retired={openRule.deletedAt !== null}
          vat={vat}
          busy={busyAt === place && (busy === "retire" || busy === "restore") ? busy : null}
          error={panelError}
          layout={layout}
          headingRef={headingRef}
          onClose={close}
          onEdit={() => {
            const current = draftOf(openRule);
            openRateForm({ mode: "edit", ruleId: openRule.id, original: current, initial: current, adviceKey: null, fromAdvice: null }, lastRow.current);
          }}
          onRetire={() => { retire(openRule); }}
          onRestore={() => { restore(openRule, false, "panel"); }}
        />
      )}
      {showPanel && openItem !== null && (
        <AdvicePanel
          key={openItem.key}
          item={openItem}
          rule={live.find((rule) => rule.id === openItem.ruleId) ?? null}
          busy={busy === "dismiss"}
          error={panelError}
          layout={layout}
          headingRef={headingRef}
          onClose={close}
          onUse={() => {
            const rule = live.find((candidate) => candidate.id === openItem.ruleId);
            if (rule !== undefined) acceptAdvice(openItem, rule);
          }}
          onDismiss={() => { dismiss(openItem); }}
          context={<MarketContextCard key={openItem.key} venueId={venueId} date={openItem.date} per={openItem.per} />}
        />
      )}
      {showPanel && openCompetitor !== null && watch !== null && (
        <CompetitorPanel
          key={openCompetitor.id}
          competitor={openCompetitor}
          today={watch.today}
          timeZone={watch.timezone}
          busy={watchBusy}
          error={panelError}
          layout={layout}
          headingRef={headingRef}
          onClose={close}
          onRecord={(replaces) => { openThing({ kind: "capture-form", competitorId: openCompetitor.id, replaces }, lastRow.current); }}
          onChange={() => { openCompetitorForm(openCompetitor.id); }}
          onReviewed={() => {
            competitorStep("review", openCompetitor.name, () => watchApi.markReviewed(venueId, openCompetitor.id), `Marked ${openCompetitor.name} reviewed.`, "The review could not be recorded. Nothing was changed.");
          }}
          onRemove={() => {
            competitorStep("remove", openCompetitor.name, () => watchApi.removeCompetitor(venueId, openCompetitor.id), `Removed ${openCompetitor.name} from the set. Its figures are kept.`, "It could not be removed. It is still in the set.");
          }}
          onAllowCheck={() => { void allowCheck(openCompetitor); }}
          onStopCheck={() => {
            competitorStep("stop", openCompetitor.name, () => watchApi.stopPageCheck(venueId, openCompetitor.id), `The weekly page check for ${openCompetitor.name} is off.`, "The check could not be turned off. It is still on.");
          }}
          onDismissChange={() => {
            competitorStep("dismiss", openCompetitor.name, () => watchApi.dismissPageChange(venueId, openCompetitor.id), `Noted: no real change on ${openCompetitor.name}'s page.`, "That could not be recorded. The change still stands.");
          }}
          onSourceGone={(capture) => {
            competitorStep("gone", openCompetitor.name, () => watchApi.markSourceGone(venueId, openCompetitor.id, capture.id), `Marked the source of ${capture.packageName} gone.`, "That could not be recorded. The figure is unchanged.");
          }}
        />
      )}
      {showPanel && open.kind === "competitor-form" && watch !== null && (
        <PanelFrame label={open.id === null ? "Add a venue" : "Change a venue"} layout={layout} onClose={close}>
          <CompetitorForm
            key={open.id ?? "new"}
            venueId={venueId}
            competitor={formCompetitor}
            today={watch.today}
            saving={watchSavingHere}
            waiting={watchBusy !== null && !watchSavingHere}
            error={panelError}
            headingRef={headingRef}
            onCancel={() => {
              if (open.id === null) close();
              else openThing({ kind: "competitor", id: open.id }, lastRow.current);
            }}
            onSave={addCompetitor}
            onChange={(body) => { if (open.id !== null) void changeCompetitor(open.id, body); }}
          />
        </PanelFrame>
      )}
      {showPanel && captureCompetitor !== null && open.kind === "capture-form" && watch !== null && (
        <PanelFrame label={open.replaces === null ? "Record a figure" : "Record a newer figure"} layout={layout} onClose={close}>
          <CaptureForm
            key={`${captureCompetitor.id}:${open.replaces?.id ?? "new"}`}
            venueId={venueId}
            competitor={captureCompetitor}
            replaces={open.replaces}
            today={watch.today}
            saving={watchSavingHere}
            waiting={watchBusy !== null && !watchSavingHere}
            uploadPercent={watchSavingHere ? uploadPercent : null}
            error={panelError}
            headingRef={headingRef}
            onCancel={() => { openThing({ kind: "competitor", id: captureCompetitor.id }, lastRow.current); }}
            onSave={(body, evidence) => { saveCapture(captureCompetitor.id, open.replaces, body, evidence); }}
          />
        </PanelFrame>
      )}
      {!showPanel && wide && filter === "competitors" && watch !== null && (
        <WatchOverview watch={watch} busy={watchBusy} onStart={startSuggested}
          onAdd={() => { openCompetitorForm(null); }} onCheckPages={checkPages} />
      )}
      {!showPanel && wide && desk !== null && (filter !== "competitors" || watch === null) && (
        <DeskOverview
          canSetPrices={canSetPrices}
          setters={desk.setters}
          inUse={inUse.length}
          suggestions={suggestionsTotal}
          onShowSuggestions={() => { setFilter("suggestions"); }}
          onAdd={addRate}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The notice under the counts: what was just done, with its way back.
// ---------------------------------------------------------------------------

function NoticeLine({ notice, busy, onUndoRetire, onUndoDismiss, onDone }: {
  readonly notice: Notice | null;
  readonly busy: Busy;
  readonly onUndoRetire: (rule: DeskRule) => void;
  readonly onUndoDismiss: (item: PricingAdviceItem) => void;
  readonly onDone: () => void;
}): ReactElement {
  return (
    <div className="pdk-notice-slot" role="status" aria-live="polite">
      {notice !== null && (
        <div className={`enq-notice${notice.kind === "failed" ? " enq-notice--alert" : ""}`}>
          {notice.kind === "saved" && <div><p>Saved “{notice.name}”.</p>{notice.rest !== "" && <p>{notice.rest.trim()}</p>}</div>}
          {notice.kind === "said" && <p>{notice.text}</p>}
          {notice.kind === "restored" && <p>Brought back “{notice.name}”.</p>}
          {notice.kind === "retired" && (
            <>
              <p>Retired “{notice.rule.name}”.</p>
              <button type="button" className="enq-button" disabled={busy !== null} onClick={() => { onUndoRetire(notice.rule); }}>Undo</button>
            </>
          )}
          {notice.kind === "dismissed" && (
            <>
              <p>Dismissed the suggestion for {dayWords(notice.item.date)}.</p>
              <button type="button" className="enq-button" disabled={busy !== null} onClick={() => { onUndoDismiss(notice.item); }}>Undo</button>
            </>
          )}
          {notice.kind === "failed" && <p>{notice.text}</p>}
          <button type="button" className="enq-button pdk-notice__done" onClick={onDone}>Done</button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The rates, room by room
// ---------------------------------------------------------------------------

const EMPTY_WORDS: Readonly<Record<Exclude<DeskFilter, "suggestions" | "competitors">, { readonly heading: string; readonly text: string }>> = {
  in_use: { heading: "No rates in use yet", text: "Rates added here are offered in quotes and enquiry estimates." },
  paused: { heading: "Every rate on the list is in use", text: "A rate switched off in its form waits here, kept but not offered." },
  retired: { heading: "Nothing retired", text: "A retired rate waits here, with its history, until it is brought back." },
};

function RateList({ rules, filter, rooms, timeZone, vat, titleId, openId, onOpen }: {
  readonly rules: readonly DeskRule[];
  readonly filter: Exclude<DeskFilter, "suggestions" | "competitors">;
  readonly rooms: readonly { readonly id: string; readonly name: string }[];
  readonly timeZone: string;
  readonly vat: ListVat | null;
  readonly titleId: string;
  readonly openId: string | null;
  readonly onOpen: (rule: DeskRule) => void;
}): ReactElement {
  if (rules.length === 0) {
    return (
      <div className="enq-empty">
        <h2>{EMPTY_WORDS[filter].heading}</h2>
        <p>{EMPTY_WORDS[filter].text}</p>
      </div>
    );
  }
  return (
    <>
      {groupRates(rules, rooms).map((group, index) => (
        <section key={group.key} aria-labelledby={`${titleId}-room-${String(index)}`}>
          <h2 className="enq-group" id={`${titleId}-room-${String(index)}`}>
            {group.heading}
            <span className="enq-group__count"><span className="vv-sr-only">, </span>{group.rules.length.toLocaleString("en-GB")}</span>
          </h2>
          <ul className="enq-rows">
            {group.rules.map((rule) => {
              const tile = timeTile(rule);
              const change = lastChangeLine(rule, timeZone);
              const other = otherVatOf(rule.vatTreatment, vat);
              const mark = other === null || vat === null ? null : priceVatMark(other, vat);
              return (
                <li key={rule.id}>
                  <button type="button" className="enq-row pdk-row" data-row-key={`rate:${rule.id}`}
                    aria-current={openId === rule.id ? "true" : undefined}
                    aria-label={`${rule.name}, ${priceWords(rule)}, ${timeWords(rule)}, ${datesWords(rule)}${mark === null ? "" : `, ${mark}`}. ${change}.`}
                    onClick={() => { onOpen(rule); }}>
                    <span className={`pdk-time${tile.until === null ? " pdk-time--any" : ""}`} aria-hidden="true">
                      <span className="pdk-time__from">{tile.from}</span>
                      <span className="pdk-time__until">{tile.until === null ? "time" : `to ${tile.until}`}</span>
                    </span>
                    <span className="enq-row__main" aria-hidden="true">
                      <span className="enq-row__title">{rule.name}</span>
                      <span className="enq-row__meta">{roomName(rule.spaceId, rooms)} · {datesWords(rule)}{mark !== null && ` · ${mark}`}</span>
                      <span className="pdk-row__change">{change}</span>
                    </span>
                    <span className="enq-row__side" aria-hidden="true">
                      <span className="pdk-price">{priceWords(rule)}</span>
                      {filter === "paused" && <span className="enq-chip pdk-chip" data-state="paused">Not in use</span>}
                      {filter === "retired" && <span className="enq-chip pdk-chip" data-state="retired">Retired</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// The suggestions, month by month
// ---------------------------------------------------------------------------

function AdviceList({ read, openKey, onRetry, onOpen }: {
  readonly read: AdviceRead;
  readonly openKey: string | null;
  readonly onRetry: () => void;
  readonly onOpen: (item: PricingAdviceItem) => void;
}): ReactElement {
  const headingId = useId();
  if (read.status === "error") {
    return (
      <div className="enq-notice enq-notice--alert" role="alert">
        <p>The suggestions could not be worked out. The price list is unaffected.</p>
        <button type="button" className="enq-button" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  if (read.status !== "ready") {
    return <ActivityStatus className="enq-sheet__activity">Working out suggestions from the venue's record…</ActivityStatus>;
  }
  const { advice } = read;
  const looked = `Looked at ${advice.checked.toLocaleString("en-GB")} room, date and time combinations from ${dayWords(advice.from)} to ${dayWords(advice.through)}: the current rate suits ${advice.rateHolds.toLocaleString("en-GB")}, and the record is too thin to judge ${advice.tooLittleHistory.toLocaleString("en-GB")}.`;
  return (
    <>
      <p className="pdk-basis">{basisWords(advice)}</p>
      <p className="pdk-basis pdk-basis--quiet">
        {looked}
        {advice.dismissed > 0 ? ` ${advice.dismissed.toLocaleString("en-GB")} dismissed.` : ""}
        {advice.total > advice.items.length ? ` The first ${advice.items.length.toLocaleString("en-GB")} of ${advice.total.toLocaleString("en-GB")} are listed.` : ""}
      </p>
      {advice.items.length === 0 ? (
        <div className="enq-empty">
          <h2>No change suggested</h2>
          <p>Nothing in the venue's record points to a different rate for the dates ahead.</p>
        </div>
      ) : groupAdvice(advice.items).map((group, index) => (
        <section key={group.key} aria-labelledby={`${headingId}-${String(index)}`}>
          <h2 className="enq-group" id={`${headingId}-${String(index)}`}>
            {group.heading}
            <span className="enq-group__count"><span className="vv-sr-only">, </span>{group.items.length.toLocaleString("en-GB")}</span>
          </h2>
          <ul className="enq-rows">
            {group.items.map((item) => {
              const tile = dateTile(item.date);
              const range = rangeWords(item);
              const now = `Now ${moneyWords(item.currentMinor, item.currency)}`;
              return (
                <li key={item.key}>
                  <button type="button" className="enq-row pdk-row" data-row-key={`advice:${item.key}`}
                    aria-current={openKey === item.key ? "true" : undefined}
                    aria-label={`${dayWords(item.date)}, ${item.ruleName}. ${adviceKindWords(item)}${range === null ? "" : `, ${range}`}. ${now}.`}
                    onClick={() => { onOpen(item); }}>
                    {tile === null ? <span className="enq-date" aria-hidden="true" /> : (
                      <span className="enq-date" aria-hidden="true">
                        <span className="enq-date__weekday">{tile.weekday}</span>
                        <span className="enq-date__day">{tile.day}</span>
                        <span className="enq-date__month">{tile.month}</span>
                      </span>
                    )}
                    <span className="enq-row__main" aria-hidden="true">
                      <span className="enq-row__title">{item.ruleName}</span>
                      <span className="enq-row__meta">{now}{range === null ? "" : ` · suggested ${range}`}</span>
                    </span>
                    <span className="enq-row__side" aria-hidden="true">
                      <span className="enq-chip pdk-chip" data-kind={item.kind}>{adviceKindWords(item)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}
