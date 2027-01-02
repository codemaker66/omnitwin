import { useRef, useState, type MouseEvent, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { describeObservationKind, type BuildingChecksDay, type NightRoom, type SupplierArrival } from "@omnitwin/types";
import { ActivityIndicator } from "../../../components/shared/Activity.js";
import type { NightLine } from "../../../lib/night-account.js";
import { formatWallTime } from "../../diary/lib/board-time.js";
import type { BuildingChecksApi } from "../lib/use-building-checks.js";
import type { SlotObservationsApi } from "../lib/use-slot-observations.js";
import type { SupplierArrivalsApi } from "../lib/use-supplier-arrivals.js";
import { NightLastGuest } from "./NightLastGuest.js";
import { NightPress } from "./NightPress.js";
import { NightFormAt } from "./NightThings.js";
import { offeredGuestTime, readGuestTime } from "./last-guest-time.js";
import { draftOfItem, draftOfRow, type DraftKey } from "./night-drafts.js";
import { isAboutThing, isReviewed, waitingRow, type NightWork } from "./night-work.js";
import "../../../components/shared/ForestTick.css";

// ---------------------------------------------------------------------------
// The night in sentences, each with what completes it right under it, and
// nowhere else: a room's Done and then its Cleaned, the checks not ticked, a
// supplier's Gone, the last guest's time. A sentence that lacks nothing
// stands alone; one that somebody wrote can be changed or taken away by them.
// ---------------------------------------------------------------------------

/** "Couldn’t record done: the server refused it." */
function notRecorded(what: string, error: unknown): string {
  const words = error instanceof Error ? error.message.trim().replace(/[.\s]+$/u, "") : "";
  return `Couldn’t record ${what.toLowerCase()}: ${words === "" ? "the server refused it" : words}.`;
}

/** Draws what a press inside a line opens or puts away, and takes the keyboard to `target` in that line. */
function swap(event: MouseEvent<HTMLElement>, change: () => void, target: string): void {
  const place = event.currentTarget.closest("li");
  flushSync(change);
  place?.querySelector<HTMLElement>(target)?.focus();
}

function RoomPress({ work, room, observations }: { readonly work: NightWork; readonly room: NightRoom; readonly observations: SlotObservationsApi }): ReactElement {
  const { presses, focusNext, refresh } = work;
  const kind = room.doneAt === null ? "done" : "cleaned";
  const what = describeObservationKind(kind);
  const said = `${room.spaceName}: ${what.toLowerCase()}`;
  return (
    <NightPress
      // Cleaned comes where Done was, and is a button of its own.
      key={kind}
      presses={presses}
      at={`${kind}:${room.bookingId}`}
      label={what}
      name={said}
      onPress={() => {
        focusNext.current = `room:${room.spaceId}`;
        let queued = false;
        presses.press(`${kind}:${room.bookingId}`, async () => {
          try {
            queued = await observations.record(room.bookingId, kind) === "queued";
          } catch (error) {
            return notRecorded(what, error);
          }
          refresh();
          return null;
        }, () => (!queued ? `${said}.` : {
          here: `${said} here, not sent yet.`,
          there: `${said}.`,
          // It waits in the board's own queue: that it has arrived, the venue's own night shows.
          about: () => false,
          on: (now) => now.rooms.some((one) => one.bookingId === room.bookingId && (kind === "done" ? one.doneAt : one.cleanedAt) !== null),
        }), (before) => before === `done:${room.bookingId}`);
      }}
    />
  );
}

function SupplierPress({ work, arrival, suppliers }: { readonly work: NightWork; readonly arrival: SupplierArrival; readonly suppliers: SupplierArrivalsApi }): ReactElement {
  const { presses, focusNext, refresh } = work;
  return (
    <NightPress
      presses={presses}
      at={`gone:${arrival.id}`}
      label="Gone"
      name={`${arrival.supplierName}: gone`}
      problem={suppliers.failures.get(arrival.id)}
      onPress={() => {
        focusNext.current = null;
        presses.press(`gone:${arrival.id}`, async () => {
          const outcome = await suppliers.step(arrival, "left");
          refresh();
          return outcome === "saved" ? null : "That was not recorded.";
          // The next supplier's button moves up to where this one was.
        }, `${arrival.supplierName}: marked gone.`, (before) => before.startsWith("gone:"));
      }}
    />
  );
}

function LockupChecks({ work, day, checks }: { readonly work: NightWork; readonly day: BuildingChecksDay; readonly checks: BuildingChecksApi }): ReactElement {
  const { presses, focusNext, refresh } = work;
  // A check ticked here keeps its place until the last is: nothing moves up under the thumb, and a slip is put right where it was made.
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const shown = day.lockup.filter((check) => (check.mark === null && !check.retired) || touched.has(check.id));
  return (
    <ul className="night-checks" aria-label="Lock-up checks">
      {shown.map((check) => {
        const key = `check:${check.id}`;
        const busy = presses.busy.has(key) || checks.busy.has(check.id);
        const done = check.mark === null;
        return (
          <li key={check.id}>
            <label>
              <input
                type="checkbox"
                className="forest-tick"
                checked={!done}
                aria-busy={busy}
                onChange={() => {
                  if (busy) return;
                  focusNext.current = "lockup";
                  setTouched((known) => new Set([...known, check.id]));
                  presses.press(key, async () => {
                    const outcome = await checks.tick(check, done);
                    refresh();
                    return outcome === "saved" ? null : "That was not recorded.";
                  }, `${check.label}: ${done ? "ticked" : "no longer ticked"}.`);
                }}
              />
              <span>{check.label}</span>
              {busy && <ActivityIndicator size={14} />}
            </label>
            <p className="night-problem" role="status">{checks.failures.get(check.id) ?? presses.problems.get(key) ?? ""}</p>
          </li>
        );
      })}
    </ul>
  );
}

function LastGuest({ work, line }: { readonly work: NightWork; readonly line: NightLine }): ReactElement {
  const { ref, night, here, unread, outbox, forms, presses, focusNext, clock, nowMs } = work;
  const { timeZone } = clock;
  const said = here.waiting.lastGuest === null ? night.lastGuest?.leftAt ?? null : here.waiting.lastGuest.leftAt;
  // What was on screen when somebody came to the field. It stays under their hands, whatever comes in meanwhile.
  const [reached, setReached] = useState<{ readonly shown: string | null } | null>(null);
  const { guest } = forms.drafts;
  const typed = guest?.typed ?? null;
  const saved = said === null ? null : formatWallTime(Date.parse(said), timeZone);
  const offered = said !== null || unread ? null : offeredGuestTime(night, nowMs, timeZone);
  const reach = (): void => { setReached((known) => known ?? { shown: said }); };
  const placeRef = useRef<HTMLDivElement>(null);
  const leave = (): void => {
    const place = placeRef.current?.closest("li");
    flushSync(() => {
      setReached(null);
      forms.guest(() => null);
    });
    place?.focus({ preventScroll: true });
  };
  // No empty box: where there is no time to offer yet, the field comes when it is asked for.
  if (guest === null && reached === null && (!line.missing || offered === null)) {
    return (
      <button
        type="button"
        className="night-quiet"
        aria-label={line.missing ? "Write when the last guest left" : "Change when the last guest left"}
        onClick={(event) => { swap(event, reach, "input"); }}
      >{line.missing ? "Write the time" : "Change"}</button>
    );
  }
  const save = (): void => {
    // The field holds what is saved already: there is nothing to say.
    if (typed === null && said !== null) {
      leave();
      return;
    }
    const shown = guest !== null ? guest.shown : reached !== null ? reached.shown : said;
    focusNext.current = "guest";
    presses.press("guest", async () => {
      const read = typed !== null ? readGuestTime(typed, night, nowMs, clock)
        : offered === null ? { ok: false as const, words: "Write a time, such as 23:45." }
          : { ok: true as const, leftAt: new Date(offered.ms).toISOString() };
      if (!read.ok) return read.words;
      const pressed = await outbox.lastGuest(ref, read.leftAt, shown);
      if (!pressed.ok) return pressed.words;
      setReached(null);
      // Typed again since it set out: that is not saved yet.
      forms.guest((now) => (now === null || now.typed === typed ? null : { ...now, shown: read.leftAt }));
      return null;
    }, {
      here: "When the last guest left: kept here, not sent yet.",
      there: "When the last guest left: saved.",
      about: (row) => row.day === ref.day && row.kind === "guest",
      // The venue's answer to it takes it off this device: there is no other sign to wait for.
      on: () => true,
    });
  };
  return (
    <div ref={placeRef}>
      <NightLastGuest
        typed={typed}
        offered={offered}
        saved={saved}
        busy={presses.busy.has("guest")}
        problem={presses.problems.get("guest") ?? ""}
        onType={(next) => { forms.guest((now) => ({ typed: next, shown: now !== null ? now.shown : reached !== null ? reached.shown : said })); }}
        onReach={reach}
        onSave={save}
        onLeave={line.missing && typed === null && offered !== null ? null : leave}
      />
    </div>
  );
}

/** Whether this person may change a thing or take it away: whoever wrote it until the office has decided on it, and the office. */
function mayChange({ night, here, office, person }: NightWork, itemId: string): boolean {
  if (isReviewed(night) || here.waiting.takenAway.includes(itemId)) return false;
  const item = night.items.find(({ id }) => id === itemId);
  if (item === undefined) return waitingRow(here, itemId) !== undefined;
  return office || (!item.decided && item.writtenByUserId === person.id);
}

function ThingPresses({ work, line, itemId }: { readonly work: NightWork; readonly line: NightLine; readonly itemId: string }): ReactElement {
  const { ref, night, here, outbox, forms, presses, focusNext } = work;
  const [asking, setAsking] = useState(false);
  const key: DraftKey = `item:${itemId}`;
  const item = night.items.find(({ id }) => id === itemId);
  const row = waitingRow(here, itemId);
  if (forms.drafts.open === key) return <NightFormAt work={work} at={key} submit="Save the change" leave="Leave it as it was" mayLeave />;
  if (asking) {
    return (
      <div className="night-ask" role="group" aria-label={line.words}>
        <p>Take this away?</p>
        {/* The answer that changes nothing comes first, where the finger still is. */}
        <button type="button" className="night-button night-keep" onClick={(event) => { swap(event, () => { setAsking(false); }, ".night-away"); }}>Keep it</button>
        <NightPress
          presses={presses}
          at={`away:${itemId}`}
          label="Take it away"
          onPress={() => {
            focusNext.current = key;
            presses.press(`away:${itemId}`, async () => {
              // One that waits here is known to the outbox by what it was made from.
              const pressed = await outbox.takeAway(ref, { itemId, from: row === undefined ? item?.revision ?? null : null, words: row?.thing.words ?? item?.words ?? "" });
              if (!pressed.ok) return pressed.words;
              setAsking(false);
              return null;
            }, { here: "Taken away here, not sent yet.", there: "Taken away.", about: isAboutThing(itemId), on: (now) => !now.items.some(({ id }) => id === itemId) });
          }}
        />
      </div>
    );
  }
  return (
    <div className="night-quiets">
      <button
        type="button"
        className="night-quiet"
        aria-label={`Change: ${line.words}`}
        onClick={() => { forms.toggle(key, () => (row !== undefined ? draftOfRow(row) : item === undefined ? null : draftOfItem(item))); }}
      >Change</button>
      <button type="button" className="night-quiet night-away" aria-label={`Take away: ${line.words}`} onClick={(event) => { swap(event, () => { setAsking(true); }, ".night-keep"); }}>Take away</button>
    </div>
  );
}

export function NightAccount({ work, lines, observations, checks, suppliers }: {
  readonly work: NightWork;
  readonly lines: readonly NightLine[];
  readonly observations: SlotObservationsApi;
  /** That night's own checks, and the suppliers the board knows of. Null where the board has gone past them. */
  readonly checks: BuildingChecksApi | null;
  readonly suppliers: SupplierArrivalsApi | null;
}): ReactElement {
  const { night, forms } = work;
  const reviewed = isReviewed(night);

  const under = (line: NightLine): ReactElement | null => {
    const [about] = line.refs;
    switch (line.kind) {
      case "guest": return reviewed ? null : <LastGuest work={work} line={line} />;
      case "room": {
        const room = night.rooms.find(({ bookingId }) => bookingId === about);
        return !line.missing || reviewed || room === undefined ? null : <RoomPress work={work} room={room} observations={observations} />;
      }
      case "lockup": return !line.missing || reviewed || checks === null || checks.day?.day !== night.day ? null : <LockupChecks work={work} day={checks.day} checks={checks} />;
      case "supplier": {
        const arrival = suppliers === null ? undefined : [...suppliers.earlier, ...suppliers.arrivals].find(({ id }) => id === about);
        return suppliers === null || arrival === undefined || reviewed ? null : <SupplierPress work={work} arrival={arrival} suppliers={suppliers} />;
      }
      case "close": return null;
      case "used":
      case "damage":
      case "building": return about === undefined || !mayChange(work, about) ? null : <ThingPresses work={work} line={line} itemId={about} />;
    }
  };

  // A thing whose change is being typed, and that is not on the night any more: the form stays, and its Save says what became of it.
  const { open } = forms.drafts;
  const changing = open?.startsWith("item:") === true ? open : null;
  const left = changing !== null && !lines.some((line) => line.key === changing && mayChange(work, changing.slice("item:".length))) ? changing : null;

  return (
    <ul className="night-account" aria-label="The night so far">
      {lines.map((line) => (
        <li key={line.key} data-focus={line.key} data-missing={line.missing ? "true" : undefined} data-waiting={line.waiting ? "true" : undefined} tabIndex={-1}>
          <p className="night-words">{line.words}</p>
          {under(line)}
        </li>
      ))}
      {left !== null && (
        <li key={left}>
          <p className="night-words">This is not on the night any more, or not yours to change now. What you typed is still here.</p>
          <NightFormAt work={work} at={left} submit="Save the change" leave="Leave it out" mayLeave />
        </li>
      )}
    </ul>
  );
}
