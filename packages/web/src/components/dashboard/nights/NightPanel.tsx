import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, X } from "lucide-react";
import type { Night, NightItem } from "@omnitwin/types";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { nightAccount } from "../../../lib/night-account.js";
import { formatWallTime } from "../../../pages/diary/lib/board-time.js";
import type { NightRead } from "../../../pages/hallkeeper/night/use-nights.js";
import { PRESS_SETTLES_MS } from "../../../pages/hallkeeper/night/use-presses.js";
import { useKeptFocus } from "../../requests/use-kept-focus.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { chargeOf, keepThing, readAmount, readReview, reviewBody, type NightReviewWords, type ReviewRead, type ThingRead } from "./night-review-draft.js";
import { notReadWords, type Trouble } from "./night-trouble.js";
import { NightPhotos } from "./NightPhotos.js";
import { keptWords, nightsCounted, reviewedWords, thingName } from "./nights-format.js";
import { ThingDecision } from "./ThingDecision.js";
import type { NightVenueFacts } from "./use-night-venue.js";
import type { NightPresses } from "./use-night-presses.js";

// ---------------------------------------------------------------------------
// One night on the forest panel: the sentences the floor wrote and closed on,
// made by the same function, and under each thing used or damaged what is
// charged for it. One press says that the whole night has been looked
// through; it says before it is pressed that it charges nobody.
//
// The night is read again under the person's hands. What came in since they
// opened it is marked where it stands, and nothing they typed is moved.
// ---------------------------------------------------------------------------

/** Where the night stands to today: only one that is over can be closed from here. */
export type NightWhen = "over" | "too-old" | "tonight" | "ahead";

export interface PanelSteps {
  readonly layout: "wide" | "single";
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly onStep: (direction: 1 | -1) => void;
  readonly onClose: () => void;
}

export interface NightPanelProps {
  readonly venueId: string;
  readonly day: string;
  /** "Saturday 5 June" */
  readonly title: string;
  readonly when: NightWhen;
  readonly read: NightRead;
  /** Why the venue could last not be read, where that is known. */
  readonly trouble: Trouble;
  readonly facts: NightVenueFacts;
  readonly nowMs: number;
  /** What is typed on this night and not saved. */
  readonly words: NightReviewWords | null;
  readonly onWords: (words: NightReviewWords | null) => void;
  readonly presses: NightPresses;
  readonly steps: PanelSteps;
  readonly headingRef: RefObject<HTMLHeadingElement>;
  readonly onReadAgain: () => void;
  /** The newest night still to look through, other than this one. */
  readonly next: { readonly day: string; readonly title: string } | null;
  /** How many the venue has still to look through; null while that is not known. */
  readonly remaining: number | null;
  /** What is said once none is. */
  readonly noneWaits: string;
  readonly earlier: "idle" | "reading" | "failed";
  readonly onOpen: (day: string) => void;
  readonly onEarlier: () => void;
}

export function NightPanel(props: NightPanelProps): ReactElement {
  const { day, title, read, trouble, facts, steps, headingRef, onReadAgain } = props;
  const titleId = useId();
  const { night } = read;
  // A press that goes through may take its own button away. What stands under it says where the keyboard goes, and else it is the night's date.
  // To another night the desk sends it, for that brings the night's beginning into view as well.
  const lastDay = useRef(day);
  const keptFocus = useKeptFocus(() => (lastDay.current === day ? headingRef.current : null));
  useEffect(() => { lastDay.current = day; }, [day]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
    if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [role='dialog']") !== null) return;
    if (event.key === "j" && steps.canNext) steps.onStep(1);
    else if (event.key === "k" && steps.canPrevious) steps.onStep(-1);
    else return;
    event.preventDefault();
  };
  return (
    <section className="enq-panel nights-panel" data-register="forest" aria-labelledby={titleId} onKeyDown={onKeyDown} {...keptFocus}>
      <div className="enq-panel__body">
        <PanelBar steps={steps} />
        <h2 id={titleId} ref={headingRef} className="enq-panel__name" tabIndex={-1}>{title}</h2>
        {night === null || !facts.settled ? (
          read.status === "failed" ? (
            <div className="nights-unread" role="alert">
              <p>{notReadWords(trouble, "This night")}</p>
              <button type="button" className="enq-quiet" aria-disabled={read.reading} onClick={() => { if (!read.reading) onReadAgain(); }}>
                {read.reading ? <><ActivityIndicator size={16} /> Reading it again…</> : "Try again"}
              </button>
            </div>
          ) : <ActivityStatus className="enq-panel__activity">Reading the night…</ActivityStatus>
        ) : <TheNight key={day} {...props} night={night} />}
      </div>
    </section>
  );
}

function PanelBar({ steps }: { readonly steps: PanelSteps }): ReactElement {
  return (
    <div className="enq-panel__bar">
      {steps.layout === "single" ? (
        <button type="button" className="enq-back" onClick={steps.onClose}><ArrowLeft size={16} aria-hidden="true" /> Back to the nights</button>
      ) : (
        <>
          <div className="enq-steps">
            <button type="button" className="enq-back" disabled={!steps.canPrevious} aria-keyshortcuts="k" onClick={() => { steps.onStep(-1); }}>
              <ChevronUp size={16} aria-hidden="true" /> Previous
            </button>
            <button type="button" className="enq-back" disabled={!steps.canNext} aria-keyshortcuts="j" onClick={() => { steps.onStep(1); }}>
              <ChevronDown size={16} aria-hidden="true" /> Next
            </button>
          </div>
          {/* "Close this night" is what the press on a night that nobody closed says: this one only puts it away. */}
          <button type="button" className="enq-close" aria-label="Put this night away" aria-keyshortcuts="Escape" onClick={steps.onClose}><X size={18} aria-hidden="true" /></button>
        </>
      )}
    </div>
  );
}

/** What has come in or changed on the night since the person opened it, by thing. */
function useSinceOpened(items: readonly NightItem[]): ReadonlyMap<string, string> {
  const [opened] = useState(() => new Map(items.map((item) => [item.id, item.revision])));
  const since = new Map<string, string>();
  for (const item of items) {
    const revision = opened.get(item.id);
    if (revision === undefined) since.set(item.id, "New since you opened this night");
    else if (revision !== item.revision) since.set(item.id, "Changed since you opened this night");
  }
  return since;
}

function TheNight(props: NightPanelProps & { readonly night: Night }): ReactElement {
  const { venueId, day, night, when, read, facts, nowMs, words, onWords, presses, onReadAgain } = props;
  const bodyRef = useRef<HTMLDivElement>(null);
  const ids = useId();
  const [refused, setRefused] = useState(0);
  const since = useSinceOpened(night.items);
  const review = readReview(night, thingName, words);
  const items = new Map(night.items.map((item) => [item.id, item]));
  const lines = nightAccount({ night, timeZone: facts.timeZone, roomNames: facts.roomNames });
  const outcome = presses.outcomeOf(day);
  // While the night is read again after a lost answer, what is typed can be changed; it cannot be sent.
  const locked = presses.busy?.day === day && outcome?.kind !== "asking";
  const decides = night.close !== null;

  const goTo = (id: string): void => {
    const thing = [...(bodyRef.current?.querySelectorAll<HTMLElement>("[data-thing]") ?? [])].find((one) => one.dataset.thing === id);
    thing?.querySelector<HTMLElement>("[data-first], .saved-or-yours")?.focus();
  };
  /** From one thing on to the next that lacks something, and from the last to the press. */
  const goOn = (from: string): void => {
    const order = [...review.things.keys()];
    const after = order.slice(order.indexOf(from) + 1);
    const lacks = (id: string): boolean => review.things.get(id)?.lacks !== null;
    const next = after.find(lacks) ?? order.find((id) => id !== from && lacks(id));
    if (next !== undefined) goTo(next);
    else bodyRef.current?.querySelector<HTMLElement>("button[data-primary]")?.focus();
  };
  const said = [
    ...[...since].map(([id, mark]) => {
      const item = items.get(id);
      return item === undefined ? "" : `${mark}: ${thingName(item)}.`;
    }),
    ...review.lacking.filter((one) => one.lacks === "settle").map((one) => `A colleague has decided on this while you typed: ${one.words}.`),
  ].join(" ");

  // What was typed and has come to be what is saved is not waiting to be saved: a colleague chose the same.
  const lookedAt = night.review?.at ?? null;
  const kept = words !== null && !review.mine && review.lacking.length === 0 && review.gone.length === 0;
  useEffect(() => {
    if (lookedAt !== null && kept) onWords(null);
    // Asked when a look lands, and not as somebody types: a space after what is saved is not yet a change.
  }, [lookedAt]);

  return (
    <div ref={bodyRef}>
      <Standing night={night} nowMs={nowMs} timeZone={facts.timeZone} />
      {/* What came in while the night is open here is heard once, wherever the keyboard is. */}
      <p className="vv-sr-only" role="status">{said}</p>
      {read.status === "failed" && read.asOfMs !== null && (
        <div className="nights-unread" role="status">
          <p>This night could not be read again, so this is how it stood at {formatWallTime(read.asOfMs, facts.timeZone)}.</p>
          <button type="button" className="enq-quiet" aria-disabled={read.reading} onClick={() => { if (!read.reading) onReadAgain(); }}>
            {read.reading ? <><ActivityIndicator size={16} /> Reading it again…</> : "Read it again"}
          </button>
        </div>
      )}
      <ul className="nights-account">
        {when !== "ahead" && lines.map((line) => {
          const id = line.refs[0] ?? "";
          const item = line.kind === "used" || line.kind === "damage" || line.kind === "building" ? items.get(id) : undefined;
          const thing = item === undefined ? undefined : review.things.get(item.id);
          const mark = item === undefined ? undefined : since.get(item.id);
          const sentenceId = `${ids}-${line.key}`;
          return (
            <li key={line.key} data-kind={line.kind}>
              <p id={sentenceId} className="nights-words">{line.words}</p>
              {mark !== undefined && <p className="nights-mark">{mark}</p>}
              {item !== undefined && <NightPhotos photos={item.photos} of={line.words} />}
              {thing !== undefined && decides && (
                <ThingDecision
                  read={thing}
                  sentenceId={sentenceId}
                  look={night.review}
                  locked={locked}
                  refused={refused}
                  onDraft={(draft) => { onWords(keepThing(words, { venueId, day }, thing.item.id, draft)); }}
                  onNext={() => { goOn(thing.item.id); }}
                />
              )}
            </li>
          );
        })}
      </ul>
      {night.review !== null && night.review.note !== null && <p className="nights-whole-note">Noted on the whole night: {night.review.note}</p>}
      <Gone
        review={review}
        locked={locked}
        onLetGo={(id) => {
          // Its button goes with it: the keyboard is sent on before that.
          bodyRef.current?.querySelector<HTMLElement>("button[data-primary], .nights-outcome")?.focus();
          onWords(keepThing(words, { venueId, day }, id, null));
        }}
      />
      {decides ? (
        <LookThrough
          {...props}
          review={review}
          onGoTo={goTo}
          onHeldBack={(first) => {
            setRefused((count) => count + 1);
            goTo(first.item.id);
          }}
        />
      ) : <NotClosed {...props} typed={review.mine} />}
    </div>
  );
}

/** How the night stands with the office, under its date. */
function Standing({ night, nowMs, timeZone }: { readonly night: Night; readonly nowMs: number; readonly timeZone: string }): ReactElement | null {
  const { standing, review } = night;
  if (standing === "open") return null;
  if (standing === "reviewed" && review !== null) return <p className="nights-standing" data-tone="settled">{reviewedWords(review, nowMs, timeZone)}</p>;
  return (
    <div className="nights-standing" data-tone="waits">
      <p>To look through</p>
      {review !== null && <p className="nights-standing-why">{reviewedWords(review, nowMs, timeZone)} Something came in or was changed after that.</p>}
    </div>
  );
}

/** What was typed for a thing that has been taken away since: said, and let go by a press. */
function Gone({ review, locked, onLetGo }: { readonly review: ReviewRead; readonly locked: boolean; readonly onLetGo: (id: string) => void }): ReactElement | null {
  if (review.gone.length === 0) return null;
  return (
    <ul className="nights-gone">
      {review.gone.map(({ id, draft }) => {
        const typed = [chargeOf(draft), draft.note.trim()].filter((part) => part !== "").join(", ");
        return (
          <li key={id}>
            <p>{draft.words} has been taken away from this night.{typed === "" ? "" : ` You had typed: ${typed}.`}</p>
            <button type="button" className="nights-text" aria-label={`Let it go: ${draft.words}`} aria-disabled={locked} onClick={() => { if (!locked) onLetGo(id); }}>Let it go</button>
          </li>
        );
      })}
    </ul>
  );
}

/** Whether a press lands on a button that has only just come where another was pressed. */
function useSettled(outcomeKind: string | undefined): () => boolean {
  const cameAt = useRef(Number.NEGATIVE_INFINITY);
  useLayoutEffect(() => { if (outcomeKind === "done") cameAt.current = performance.now(); }, [outcomeKind]);
  return () => performance.now() - cameAt.current >= PRESS_SETTLES_MS;
}

/** More names than this are counted. */
const NAMED = 4;

function LookThrough({ day, night, words, presses, headingRef, review, next, remaining, noneWaits, earlier, onOpen, onEarlier, onGoTo, onHeldBack }: NightPanelProps & {
  readonly night: Night;
  readonly review: ReviewRead;
  readonly onGoTo: (id: string) => void;
  readonly onHeldBack: (first: ThingRead) => void;
}): ReactElement {
  const hintId = useId();
  const endRef = useRef<HTMLParagraphElement>(null);
  const outcome = presses.outcomeOf(day);
  const settled = useSettled(outcome?.kind);
  const reviewed = night.standing === "reviewed";
  const asks = !reviewed || review.mine || review.lacking.length > 0;
  const busy = presses.busy?.day === day && presses.busy.press === "look";
  const waits = presses.busy !== null;
  const justDone = outcome?.kind === "done" ? outcome : null;

  // The press has gone from under the keyboard: on to what came of it.
  useLayoutEffect(() => {
    if (justDone === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.closest(".nights-panel") === null) return;
    (justDone.press === "look" ? endRef.current : headingRef.current)?.focus();
  }, [justDone, headingRef]);

  const press = (): void => {
    if (waits || !settled()) return;
    const [first] = review.lacking;
    if (first !== undefined) {
      onHeldBack(first);
      return;
    }
    const body = reviewBody(night, review);
    if (body !== null) presses.lookThrough(day, body, words);
  };

  const named = review.lacking.slice(0, NAMED);
  const charged = [...review.things.values()].map(({ draft }) => (draft.nothing ? 0 : readAmount(draft.amount) ?? 0)).filter((minor) => minor > 0);
  return (
    <div className="nights-end">
      {reviewed && !asks && (
        <p ref={endRef} className="nights-outcome" tabIndex={-1}>{justDone?.press === "look" ? "Looked through. " : ""}{keptWords(night)}</p>
      )}
      {asks && (
        <>
          {named.length > 0 && (
            <div className="nights-lacking">
              <p>Still to choose:</p>
              <ul>
                {named.map(({ item, words: name }) => (
                  <li key={item.id}><button type="button" className="nights-text" onClick={() => { onGoTo(item.id); }}>{name}</button></li>
                ))}
                {review.lacking.length > named.length && <li>and {String(review.lacking.length - named.length)} more</li>}
              </ul>
            </div>
          )}
          {named.length === 0 && charged.length > 1 && <p className="nights-sum">{formatMinorAsCurrency(charged.reduce((sum, minor) => sum + minor, 0))} in all.</p>}
          <button type="button" className="enq-cta nights-press" data-primary aria-disabled={waits} aria-describedby={hintId} onClick={press}>
            {busy ? <><ActivityIndicator size={18} /> Saving…</> : reviewed ? "Save what you changed" : "Looked through"}
          </button>
          <p id={hintId} className="nights-hint">This charges nobody and sends nothing. It is kept here for the invoice.</p>
        </>
      )}
      <div role="alert">
        {outcome?.kind === "failed" && outcome.press === "look" && asks && <p className="nights-problem">{outcome.words}</p>}
        {outcome?.kind === "asking" && <p className="nights-problem">{outcome.words}</p>}
      </div>
      {outcome?.kind === "asking" && <ActivityStatus className="enq-panel__activity">Reading the night again…</ActivityStatus>}
      {justDone?.press === "look" && !asks && (
        <Onward next={next} remaining={remaining} noneWaits={noneWaits} earlier={earlier} onEarlier={onEarlier} onOpen={(to) => { if (settled()) onOpen(to); }} />
      )}
    </div>
  );
}

/** After one night the next: the newest still to look through, or that there is none. */
function Onward({ next, remaining, noneWaits, earlier, onOpen, onEarlier }: Pick<NightPanelProps, "next" | "remaining" | "noneWaits" | "earlier" | "onOpen" | "onEarlier">): ReactElement | null {
  const rootRef = useRef<HTMLDivElement>(null);
  // Once earlier nights have been read, the night to open stands where they were asked for.
  const keptFocus = useKeptFocus(() => rootRef.current?.querySelector<HTMLElement>("button, .nights-all") ?? null);
  if (next === null && remaining === null) return null;
  return (
    <div ref={rootRef} className="nights-onward" {...keptFocus}>
      {next !== null ? (
        <>
          <p>{remaining === null || remaining < 2 ? "One more night is" : `${nightsCounted(remaining)} are`} still to look through.</p>
          <button key="open" type="button" className="enq-cta nights-press" onClick={() => { onOpen(next.day); }}>Open {next.title}</button>
        </>
      ) : remaining === null || remaining === 0 ? <p className="nights-all" tabIndex={-1}>{noneWaits}</p> : (
        <>
          <p>{nightsCounted(remaining)} further back {remaining === 1 ? "is" : "are"} still to look through.</p>
          <button key="earlier" type="button" className="enq-quiet" aria-disabled={earlier === "reading"} onClick={() => { if (earlier !== "reading") onEarlier(); }}>
            {earlier === "reading" ? <><ActivityIndicator size={16} /> Reading earlier nights…</>
              : earlier === "failed" ? "Earlier nights could not be read. Try again" : "Earlier nights"}
          </button>
        </>
      )}
    </div>
  );
}

/** A night that no close has reached: one may still wait on the phone it was pressed on. The office can close one that is over, and then look through it. */
function NotClosed({ day, when, presses, typed }: NightPanelProps & { readonly typed: boolean }): ReactElement {
  const outcome = presses.outcomeOf(day);
  const busy = presses.busy?.day === day && presses.busy.press === "close";
  const kept = typed ? " What you typed is kept for when it is." : "";
  const [words, canClose] = ((): readonly [string, boolean] => {
    switch (when) {
      case "tonight": return [`Tonight can be looked through once it is closed.${kept}`, false];
      case "ahead": return ["This night has not come yet.", false];
      case "too-old": return ["No close has reached the venue for this night, and it is too long ago to close now.", false];
      case "over": return [`No close has reached the venue for this night. It can be looked through once it is closed.${kept}`, true];
    }
  })();
  const hintId = useId();
  const pressRef = useRef<HTMLButtonElement>(null);
  const focusAfterFailure = outcome?.kind === "failed";
  // Before the paint, and before the panel sends the keyboard to the night's date.
  useLayoutEffect(() => {
    // The press may have been put back in place of the night's fields, after somebody opened the night again.
    if (focusAfterFailure && document.activeElement === document.body) pressRef.current?.focus();
  }, [focusAfterFailure]);
  return (
    <div className="nights-end">
      <p>{words}</p>
      {canClose && (
        <>
          <button ref={pressRef} type="button" className="enq-cta nights-press" data-primary aria-disabled={presses.busy !== null} aria-describedby={hintId} onClick={() => { if (presses.busy === null) presses.closeIt(day); }}>
            {busy ? <><ActivityIndicator size={18} /> Closing the night…</> : "Close this night"}
          </button>
          <p id={hintId} className="nights-hint">A close may still wait on somebody’s phone. It is sent once they open the Day Board there.</p>
        </>
      )}
      <div role="alert">
        {outcome !== null && outcome.kind !== "done" && <p className="nights-problem">{outcome.words}</p>}
      </div>
      {outcome?.kind === "asking" && <ActivityStatus className="enq-panel__activity">Reading the night again…</ActivityStatus>}
    </div>
  );
}
