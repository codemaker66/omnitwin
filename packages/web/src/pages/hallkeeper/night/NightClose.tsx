import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { Link } from "react-router-dom";
import type { NightRoom } from "@omnitwin/types";
import { ActivityIndicator, ActivityStatus } from "../../../components/shared/Activity.js";
import { useKeptFocus } from "../../../components/requests/use-kept-focus.js";
import { authRouteWithReturnTo } from "../../../lib/auth-return.js";
import { theirWords } from "../../../lib/kept-work.js";
import { nightAccount, notSaidYet, type NightAccountInput } from "../../../lib/night-account.js";
import { nightOnDevice } from "../../../lib/night-kept.js";
import { nightKey, nightOutbox } from "../../../lib/night-outbox.js";
import { nightNoonMs } from "../../../lib/night-rooms.js";
import { DEVICE_WORDS, HOLD_WORDS } from "../../../lib/night-words.js";
import { formatWallTime } from "../../diary/lib/board-time.js";
import { boardDayRange } from "../lib/board-day.js";
import type { BuildingChecksApi } from "../lib/use-building-checks.js";
import { useSlotObservations, type SlotObservationsApi } from "../lib/use-slot-observations.js";
import type { SupplierArrivalsApi } from "../lib/use-supplier-arrivals.js";
import { NightAccount } from "./NightAccount.js";
import { NightOthersWork, NightRefused } from "./NightDeviceWork.js";
import { MAKING_SMALL } from "./NightPhotographs.js";
import { NightPress } from "./NightPress.js";
import { leaveForm, NightAdd, NightFormAt, sendForm } from "./NightThings.js";
import { draftOfRow, type DraftKey, type ThingDraft } from "./night-drafts.js";
import { arrivalsKnown, seeNight, unreadNight, type NightClock } from "./night-facts.js";
import { closeOf, isReviewed, type NightWork } from "./night-work.js";
import { useNightForms } from "./use-night-forms.js";
import { usePresses } from "./use-presses.js";
import { useNights, type NightRead, type NightsApi } from "./use-nights.js";
import "./night-close.css";

// ---------------------------------------------------------------------------
// Closing the night: the night in sentences, as the office will read it, and
// under each sentence that lacks something the one press that completes it.
// Nothing is asked for twice, and nothing holds the close back.
//
// The rooms, the lock-up and the suppliers are recorded in the board's own
// ways; everything else goes through the outbox, which keeps it on the
// device first. The night is the one the panel was opened on: the board may
// go on to the next day while somebody is still typing.
// ---------------------------------------------------------------------------

/** What the board has read by itself, where it is of this night. Null: the board has nothing of it. */
export interface NightBoard {
  readonly observations: SlotObservationsApi | null;
  readonly checks: BuildingChecksApi | null;
  readonly suppliers: SupplierArrivalsApi | null;
  /** The venue's rooms by id: something can be damaged in one that nobody booked. */
  readonly roomNames: ReadonlyMap<string, string>;
}

export interface NightCloseProps {
  readonly venueId: string;
  readonly day: string;
  /** The board has gone on to the next day. */
  readonly last: boolean;
  readonly nights: NightsApi;
  readonly person: { readonly id: string; readonly name: string };
  /** The office, beside being on the floor: it may open anybody's close again and change anybody's words. */
  readonly office: boolean;
  readonly clock: NightClock;
  readonly nowMs: number;
  readonly board: NightBoard;
}

const NO_ROOMS: readonly NightRoom[] = [];

/**
 * What brings the close to where a finger has just pressed: opening the night
 * again, and a form that goes, with what was added or left out. The second tap
 * of that finger does not close the night.
 */
function makesWayForTheClose(before: string): boolean {
  return before === "reopen" || before.startsWith("add:") || before.startsWith("leave:");
}

/** What is typed in a form, short enough to be said beside the close. */
function typedWords({ words, photos, making, notTaken }: ThingDraft): string {
  if (words.trim() !== "") return theirWords(words.trim());
  const count = photos.length + making;
  if (count > 0) return `${count === 1 ? "a photograph" : `${String(count)} photographs`}, with no words yet`;
  if (notTaken !== "") return "a photograph that could not be kept";
  return "a number, with no words yet";
}

/** How each kind of form is spoken of once it is not the one before the person's eyes. */
function unaddedWords(key: DraftKey): { readonly said: string; readonly send: string } {
  if (key.startsWith("item:")) return { said: "You have not saved your change", send: "Save it" };
  if (key.startsWith("row:")) return { said: "You have not sent again", send: "Send it" };
  return { said: "You have not added", send: "Add it" };
}

/** What is typed and not added, said beside the close and after it. */
function NotAdded({ work, closed }: { readonly work: NightWork; readonly closed: boolean }): ReactElement | null {
  const { forms, presses } = work;
  const guest = closed && forms.drafts.guest !== null && forms.drafts.guest.typed !== "" ? forms.drafts.guest.typed : null;
  if (forms.unadded.length === 0 && guest === null) return null;
  return (
    <div className="night-unadded" role="group" aria-label="Not added yet">
      {forms.unadded.map(([key, draft]) => {
        const typed = typedWords(draft);
        const { said, send } = unaddedWords(key);
        const at = `add:${key}`;
        return (
          <div key={key}>
            <p>{said}: {typed}</p>
            {draft.making > 0 && forms.drafts.open !== key && <ActivityStatus>{MAKING_SMALL}</ActivityStatus>}
            <div className="night-actions">
              <NightPress
                presses={presses}
                at={at}
                label={send}
                name={`${send}: ${typed}`}
                // The open form says it itself.
                problem={forms.drafts.open === key ? "" : undefined}
                onPress={() => { sendForm(work, key); }}
              />
              <button type="button" className="night-quiet" aria-label={`Leave it out: ${typed}`} onClick={() => { leaveForm(work, key, "Left out."); }}>Leave it out</button>
            </div>
          </div>
        );
      })}
      {guest !== null && <p>You have not saved when the last guest left: {guest}.</p>}
    </div>
  );
}

/** The close, or once the night is closed, the way back. */
function NightEnd({ work, last }: { readonly work: NightWork; readonly last: boolean }): ReactElement | null {
  const { ref, night, unread, input, outbox, forms, presses, focusNext, office, person } = work;
  const stands = closeOf(work);
  if (stands === null) {
    const missing = unread ? null : notSaidYet(input);
    return (
      <div className="night-end">
        <p>{missing ?? (last ? "The office reads this next." : "The office reads this in the morning.")}</p>
        {/* A button of its own, and not the way back under another name: the keyboard goes on to the stamp. */}
        <NightPress
          key="close"
          presses={presses}
          at="close"
          label="Close the night"
          focus="close-button"
          kind="close"
          onPress={() => {
            focusNext.current = "stamp";
            presses.press("close", async () => {
              const pressed = await outbox.close(ref);
              if (!pressed.ok) return pressed.words;
              forms.closing();
              return null;
            }, {
              here: "Closed here, not sent yet.",
              there: "The night is closed.",
              about: (row) => row.day === ref.day && row.kind === "close",
              on: (now) => now.close !== null,
            }, makesWayForTheClose);
          }}
        />
      </div>
    );
  }
  if (!stands.here && night.review !== null) return null;
  if (!stands.here && !office && stands.close.closedByUserId !== person.id) {
    return <div className="night-end"><p>{stands.close.closedByName}, or the office, can open it again.</p></div>;
  }
  const closeId = stands.here ? null : stands.close.id;
  return (
    <div className="night-end">
      <p>Opened again, the night counts as not closed until somebody closes it. Everything written stays.</p>
      <NightPress
        key="reopen"
        presses={presses}
        at="reopen"
        label="Open it again"
        name="Open the night again"
        focus="reopen"
        onPress={() => {
          focusNext.current = "close-button";
          presses.press("reopen", async () => {
            const pressed = await outbox.reopen(ref, closeId);
            return pressed.ok ? null : pressed.words;
          }, {
            here: "Opened again here, not sent yet.",
            there: "The night is open again.",
            about: (row) => row.day === ref.day && row.kind === "reopen",
            on: (now) => now.close === null,
          }, (before) => before === "close");
        }}
      />
    </div>
  );
}

export function NightClose({ venueId, day, last, nights, person, office, clock, nowMs, board }: NightCloseProps): ReactElement {
  const outbox = nightOutbox();
  const state = useSyncExternalStore(outbox.subscribe, outbox.state);
  const { timeZone, dayBoundaryHour } = clock;
  const ref = useMemo(() => ({ venueId, day }), [venueId, day]);
  const place = nightKey(ref);
  const read = nights.of(day);
  const here = useMemo(() => nightOnDevice(state.rows, ref, person.id), [state.rows, ref, person.id]);
  const forms = useNightForms(person.id, place);
  const mine = useMemo(() => state.rows.filter((row) => row.venueId === venueId && row.authorUserId === person.id), [state.rows, venueId, person.id]);
  const presses = usePresses(read.night, mine);

  // The rooms of a night that the board has gone on from are read here, in the board's own way.
  const range = useMemo(() => boardDayRange(nightNoonMs(day, timeZone), dayBoundaryHour, timeZone), [day, dayBoundaryHour, timeZone]);
  const own = useSlotObservations(board.observations === null ? venueId : null, range, true, person.name);
  const observations = board.observations ?? own;
  const { checks, suppliers, roomNames } = board;
  const checksDay = checks?.day?.day === day ? checks.day : null;
  const arrivals = useMemo(() => arrivalsKnown(suppliers), [suppliers]);
  const seen = useMemo(
    () => (read.night === null ? null : seeNight(read.night, { observations: observations.observations, checks: checksDay, suppliers: arrivals }, clock)),
    [read.night, observations.observations, checksDay, arrivals, clock],
  );
  const unread = seen === null;
  const night = seen?.night ?? unreadNight(day);
  // The checks not ticked stand under the count as boxes, so the sentence only counts them.
  const input: NightAccountInput = { night, timeZone, roomNames, stillIn: seen?.stillIn ?? null, waiting: here.waiting, roomsWaiting: seen?.roomsWaiting };

  // A press can take its own button away: the keyboard goes on to where the work is.
  const focusNext = useRef<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLHeadingElement>(null);
  const marked = (name: string | null): HTMLElement | undefined => {
    if (name === null) return undefined;
    const places = [...(contentRef.current?.querySelectorAll<HTMLElement>("[data-focus]") ?? [])];
    // A room that wants nothing more is told with the others that are finished.
    return places.find((element) => element.dataset["focus"] === name)
      ?? (name.startsWith("room:") ? places.find((element) => element.dataset["focus"]?.startsWith("rooms:") === true) : undefined);
  };
  const kept = useKeptFocus(() => marked(focusNext.current) ?? accountRef.current);

  const work: NightWork = {
    ref, night, unread, input, here, outbox, forms, presses, focusNext, person, office, clock, nowMs,
    refresh: () => { nights.refresh(day); },
  };
  const closed = closeOf(work) !== null;
  // Of a night that is not read, only what waits here is known.
  const lines = nightAccount(input).filter((line) => !unread || line.waiting);
  const stamp = closed ? lines.find((line) => line.kind === "close") : undefined;

  // What the venue did not take of other nights is chosen over with those nights before one's eyes.
  const otherDays = useMemo(() => [...new Set(here.refused.flatMap((row) => (row.day === day ? [] : [row.day])))], [here.refused, day]);
  const others = useNights(venueId, otherDays, true);
  useEffect(() => outbox.onNight((about, answered) => {
    if (about.venueId !== venueId || about.day === day) return;
    if (answered !== null) others.put(about.day, answered);
    others.refresh(about.day);
  }), [outbox, others, venueId, day]);
  const readOf = (other: string): NightRead => (other === day ? read : others.of(other));
  const inputOf = (other: string): NightAccountInput => (other === day ? input : { night: others.of(other).night ?? unreadNight(other), timeZone, roomNames });
  const correcting = forms.drafts.open?.startsWith("row:") === true ? forms.drafts.open : null;
  const corrected = correcting === null ? undefined : here.refused.find(({ id }) => `row:${id}` === correcting);

  const hold = here.rows.length === 0 ? undefined : state.holds.get(place);
  const heldPhoto = hold !== "photograph" ? undefined : here.rows.find((row) => row.kind === "thing" && row.photos.some((photo) => photo.fileId === null));
  const sending = hold === undefined && here.rows.some((row) => row.id === state.sending);
  const device = DEVICE_WORDS[state.device];

  return (
    <div ref={contentRef} className="night" onFocus={() => { focusNext.current = null; kept.onFocus(); }} onBlur={kept.onBlur}>
      <h3 ref={accountRef} className="night-sr" tabIndex={-1}>The night so far</h3>
      {unread && read.status === "loading" && <ActivityStatus>Reading the night…</ActivityStatus>}
      {/* Three places that are there before their words: a place that comes with them is not read aloud by every screen reader. */}
      <div role="status">
        {read.status === "failed" && (
          <div className="night-note">
            <p>{unread
              ? "This night could not be read. What you press here is kept, and goes with the night all the same."
              : `As read at ${formatWallTime(read.asOfMs ?? nowMs, timeZone)}. It could not be read since.`}</p>
            <button type="button" className="night-button" aria-busy={read.reading} aria-disabled={read.reading} onClick={() => { if (!read.reading) nights.refresh(day); }}>
              {read.reading && <ActivityIndicator size={14} />}
              Try again
            </button>
          </div>
        )}
      </div>
      <div role="status">{device !== null && <p className="night-note">{device}</p>}</div>
      <div role="status">
        {hold !== undefined && (
          <div className="night-note">
            <p>{HOLD_WORDS[hold]}</p>
            {hold === "signed-out" && <Link className="night-button" to={authRouteWithReturnTo("/login", `${window.location.pathname}${window.location.search}`)}>Sign in again</Link>}
            {heldPhoto !== undefined && (
              <NightPress
                presses={presses}
                at={`without:${heldPhoto.id}`}
                label="Send it without photographs"
                onPress={() => {
                  presses.press(`without:${heldPhoto.id}`, async () => {
                    const pressed = await outbox.withoutPhotographs(heldPhoto.id);
                    return pressed.ok ? null : pressed.words;
                  }, "It goes without its photographs.");
                }}
              />
            )}
          </div>
        )}
      </div>
      <NightRefused
        here={here}
        outbox={outbox}
        venueId={venueId}
        day={day}
        office={office}
        inputOf={inputOf}
        readOf={readOf}
        onCorrect={(row) => { if (forms.drafts.open !== `row:${row.id}`) forms.toggle(`row:${row.id}`, () => draftOfRow(row)); }}
        onCorrectGuest={(leftAt) => {
          const shown = here.waiting.lastGuest === null ? night.lastGuest?.leftAt ?? null : here.waiting.lastGuest.leftAt;
          flushSync(() => { forms.guest(() => ({ typed: leftAt === null ? "" : formatWallTime(Date.parse(leftAt), timeZone), shown })); });
          marked("guest-time")?.focus();
        }}
      />
      {correcting !== null && (
        <NightFormAt
          work={work}
          at={correcting}
          rooms={corrected === undefined || corrected.day === day ? night.rooms : others.of(corrected.day).night?.rooms ?? NO_ROOMS}
          submit="Send it again"
          leave="Leave it as it was"
          mayLeave
        />
      )}

      {stamp !== undefined && <p className="night-stamp" data-focus="stamp" tabIndex={-1}>{stamp.words}</p>}
      {isReviewed(night) && <p className="night-reviewed">The office has looked through it.</p>}
      <NightAccount work={work} lines={lines.filter((line) => line !== stamp)} observations={observations} checks={checks} suppliers={suppliers} />
      <NightAdd work={work} closed={closed} />
      <NotAdded work={work} closed={closed} />
      <NightEnd work={work} last={last} />
      {/* At the foot, where its coming and going moves no button. */}
      {sending && <div className="night-sending"><ActivityStatus>Sending what you pressed…</ActivityStatus></div>}
      <NightOthersWork here={here} outbox={outbox} nowMs={nowMs} timeZone={timeZone} />
      <p className="night-sr" role="status">{presses.said}</p>
    </div>
  );
}
