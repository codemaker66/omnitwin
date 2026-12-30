import { useEffect, useRef, type ReactElement } from "react";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { usePlannerEventStore, type PlannerEventKind } from "../../stores/planner-event-store.js";
import { usePlannerHudStore } from "../../stores/planner-hud-store.js";
import { tellTheEvent, useTheLayoutsQuestion } from "./event-answer.js";
import { useHudFacts } from "./hud-facts.js";
import { useKeyboardHandOff } from "./keyboard-hand-off.js";
import { SiteImage } from "../shared/SiteImage.js";
import "./hud-first-open.css";

// ---------------------------------------------------------------------------
// The first screen: "What are you planning?" (design spec, "The rule every
// choice answers to").
//
// An empty hall and a full hand ask a newcomer to know where to begin. So the
// first thing shown, while the floor is empty and nothing is known of the
// event, is one question with three large answers, each a photograph of what
// it leads to. An answer says what the day is and opens Your event, so the
// guest count is the next thing asked; the quiet words under them leave the
// hall empty for someone who would rather begin with their own hands. Either
// way it is not asked again: the answer, or the wish not to give one yet, is
// kept with the layout (event-answer.ts), where the default planner's own
// question keeps it, so neither planner asks a layout the other has asked.
//
// It is the shelf, risen (the HUD's design note, "Sheets are the shelf, grown"): the
// same surface over the shelf's own contents, which stand aside while it
// shows (the frame's data-first-open, hud-first-open.css). The top bar stays,
// so the screen still says where you are and what follows.
// ---------------------------------------------------------------------------

const TITLE_ID = "hud-first-open-title";

interface FirstAnswer {
  readonly kind: PlannerEventKind;
  readonly name: string;
  readonly line: string;
  /** A rendered photograph of what this kind of day is built from, on its seamless ground. */
  readonly art: string;
}

// Three of one family: the set-ups' own renders, which share one camera, one light and one ground, so the
// three read as a set (a single piece's close portrait beside two of them outweighed both).
const ANSWERS: readonly FirstAnswer[] = [
  { kind: "wedding", name: "Wedding", line: "Ceremony, dinner and dancing", art: "/models/furniture/setup-round/setup-v2/white-chiavari.webp" },
  { kind: "corporate", name: "Corporate", line: "Conference, dinner or awards", art: "/models/furniture/setup-long-table/setup-v2/black-set-chiavari.webp" },
  { kind: "other", name: "Something else", line: "Tell us what you have in mind", art: "/models/furniture/setup-dance-floor/setup-v2/floor.webp" },
];

/**
 * Whether the first screen is showing: an empty floor, no kind of event, no
 * guest count, not yet answered or put aside on this page, no sheet open (a
 * step pressed on the journey, or the view's tools, is answered first), and a
 * layout the question is asked of (event-answer.ts: one that has been asked
 * already, here or in the default planner, is not asked again).
 */
export function useFirstOpenShowing(): boolean {
  const { plane } = useHudFacts();
  // The saved layout reaches the floor an effect after the first paint (EditorBridge), so its own objects are asked too.
  const placedNone = usePlacementStore((state) => state.placedItems.length === 0);
  const savedNone = useEditorStore((state) => state.objects.length === 0);
  const floorEmpty = placedNone && savedNone;
  const kindUnknown = usePlannerEventStore((state) => state.eventKind === null);
  const done = usePlannerHudStore((state) => state.firstOpenDone);
  const sheetOpen = usePlannerHudStore((state) => state.sheet !== null);
  const guestsUnknown = plane.guests === null || plane.guests === 0;
  const layoutAsks = useTheLayoutsQuestion(floorEmpty);
  return floorEmpty && kindUnknown && guestsUnknown && !done && !sheetOpen && layoutAsks;
}

function answer(kind: PlannerEventKind): void {
  tellTheEvent(kind);
  const hud = usePlannerHudStore.getState();
  hud.finishFirstOpen();
  hud.openSheet("event");
}

/** Put aside is an answer too: not sure yet. Kept, so the same layout does not ask again on its next opening. */
function putAside(): void {
  tellTheEvent(null);
  usePlannerHudStore.getState().finishFirstOpen();
}

/**
 * Where the keyboard goes when the first screen leaves with the keyboard in
 * it. Put aside, it gives the shelf back to someone who would rather begin
 * with their own hands: so into the hand, a card already taken by its digit
 * first, then the first card; failing those the current step, then the one
 * primary key. An answer opens Your event, which takes the keyboard to its own
 * title, and this then does nothing.
 */
function afterTheFirstScreen(screen: HTMLElement): readonly (HTMLElement | null)[] {
  return [
    screen.querySelector<HTMLElement>('.hud-card[data-armed="true"]'),
    screen.querySelector<HTMLElement>(".hud-card"),
    screen.querySelector<HTMLElement>('.hud-step[aria-current="step"]'),
    screen.querySelector<HTMLElement>(".hud-shelf__act .hud-act"),
  ];
}

export function FirstOpen(): ReactElement {
  const partRef = useRef<HTMLDivElement>(null);
  useKeyboardHandOff(partRef, afterTheFirstScreen);
  // Escape is "Start with an empty hall": the question never holds anyone.
  useEscapeLayer("panel", { open: true, onEscape: putAside });
  // A card taken by its digit while the hand stands aside: they have begun with their own hands.
  useEffect(() => useCatalogueStore.subscribe((state, previous) => {
    if (state.armedCardId !== null && previous.armedCardId === null) putAside();
  }), []);
  return (
    <div ref={partRef} className="hud-first-open" data-testid="hud-first-open">
      <section className="hud-first-open__stage" aria-labelledby={TITLE_ID}>
        <h2 className="hud-first-open__title" id={TITLE_ID}>What are you planning?</h2>
        {/* Three plain keys under the question: an answer is an act that moves on, not a setting that stays chosen. */}
        <div className="hud-first-open__answers" role="group" aria-labelledby={TITLE_ID}>
          {ANSWERS.map((option) => (
            <button
              key={option.kind}
              type="button"
              className="hud-first-open__answer"
              data-kind={option.kind}
              onClick={() => { answer(option.kind); }}
            >
              <span className="hud-first-open__art">
                <SiteImage src={option.art} alt="" draggable={false} decoding="async" />
              </span>
              <span className="hud-first-open__words">
                <span className="hud-first-open__name">{option.name}</span>
                <span className="hud-first-open__line">{option.line}</span>
              </span>
            </button>
          ))}
        </div>
        <button type="button" className="hud-word hud-first-open__aside" onClick={putAside}>
          Start with an empty hall
        </button>
      </section>
    </div>
  );
}
