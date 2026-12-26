import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { NIGHT_ITEM_QUANTITY_MAX, NIGHT_ITEM_WORDS_MAX, type NightItemKind, type NightRoom } from "@omnitwin/types";
import { ActivityIndicator } from "../../../components/shared/Activity.js";
import { NightPhotographs } from "./NightPhotographs.js";
import { readDraft, takesPhotographs, withChosen, withMade, type ThingDraft } from "./night-drafts.js";

// ---------------------------------------------------------------------------
// The short form for one thing used, damaged or to be told about the
// building. What is typed is kept above it (night-drafts.ts); it asks for a
// booking only where the night had more than one, or where the one it was
// written with is not the night's now or came back with a refusal.
// ---------------------------------------------------------------------------

const ASKS: Readonly<Record<NightItemKind, string>> = {
  used: "What was used",
  damage: "What was damaged",
  building: "What the office should know",
};

function QuantityField({ id, value, wrong, onChange }: {
  readonly id: string;
  readonly value: string;
  /** The id of what is wrong with it, where something is. */
  readonly wrong: string | null;
  readonly onChange: (value: string) => void;
}): ReactElement {
  const number = value === "" ? 0 : Number(value);
  const step = (by: 1 | -1): void => {
    const next = Math.min(NIGHT_ITEM_QUANTITY_MAX, number + by);
    onChange(next <= 0 ? "" : String(next));
  };
  return (
    <div className="night-field">
      <label htmlFor={id}>How many <span className="night-hint">or leave it empty</span></label>
      <div className="night-quantity">
        <button type="button" className="night-step" aria-label="One fewer" aria-disabled={number === 0} onClick={() => { step(-1); }}>−</button>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={String(NIGHT_ITEM_QUANTITY_MAX).length}
          value={value}
          aria-invalid={wrong !== null}
          aria-describedby={wrong ?? undefined}
          onChange={(event) => { onChange(event.target.value.replace(/\D/gu, "")); }}
        />
        <button type="button" className="night-step" aria-label="One more" aria-disabled={number >= NIGHT_ITEM_QUANTITY_MAX} onClick={() => { step(1); }}>+</button>
      </div>
    </div>
  );
}

export interface NightThingFormProps {
  readonly draft: ThingDraft;
  /** The night's uses of its rooms; none where that night has not been read. */
  readonly rooms: readonly NightRoom[];
  /** Where the venue's own photographs are read, by their ids. */
  readonly readUrls: ReadonlyMap<string, string | null>;
  /** The press that opened it takes the keyboard to its words. */
  readonly takesFocus: boolean;
  readonly submit: string;
  readonly leave: string;
  /** Leaving it is offered even with nothing typed: the form changes something that stands. */
  readonly mayLeave: boolean;
  readonly busy: boolean;
  /** Why it was not kept, when it was not. */
  readonly refused: string | null;
  readonly onChange: (next: (draft: ThingDraft) => ThingDraft) => void;
  readonly onSubmit: () => void;
  readonly onLeave: () => void;
}

export function NightThingForm({
  draft, rooms, readUrls, takesFocus, submit, leave, mayLeave, busy, refused, onChange, onSubmit, onLeave,
}: NightThingFormProps): ReactElement {
  const id = useId();
  const wordsRef = useRef<HTMLTextAreaElement>(null);
  const quantityId = `${id}-quantity`;
  const problemId = `${id}-problem`;
  const [asked, setAsked] = useState(false);
  // Before the paint and inside the press, so that a phone brings up its keyboard with the form.
  useLayoutEffect(() => {
    if (takesFocus) wordsRef.current?.focus();
    // Only as it opens: later it would take the keyboard from wherever the person has gone.
  }, []);

  const read = readDraft(draft);
  const wrong = asked && !read.ok ? read : null;
  const press = (event: FormEvent): void => {
    event.preventDefault();
    if (busy) return;
    if (read.ok) {
      setAsked(false);
      onSubmit();
      return;
    }
    setAsked(true);
    if (read.field === "words") wordsRef.current?.focus();
    else document.getElementById(quantityId)?.focus();
  };
  const problem = wrong?.words ?? refused ?? "";
  // A booking the night no longer has still stands on the thing until another is chosen.
  const elsewhere = draft.bookingId !== null && !rooms.some((room) => room.bookingId === draft.bookingId);
  // By what it named as the form opened, so that the question does not go as soon as "None of them" is the answer.
  const [named] = useState(draft.bookingId);
  const asksBooking = rooms.length > 1 || (named !== null && (draft.corrects !== null || !rooms.some((room) => room.bookingId === named)));

  return (
    <form className="night-form" onSubmit={press} noValidate>
      <div className="night-field">
        <label htmlFor={`${id}-words`}>{ASKS[draft.kind]}</label>
        <textarea
          ref={wordsRef}
          id={`${id}-words`}
          rows={2}
          maxLength={NIGHT_ITEM_WORDS_MAX}
          value={draft.words}
          aria-invalid={wrong?.field === "words"}
          aria-describedby={wrong?.field === "words" ? problemId : undefined}
          onChange={(event) => { const words = event.target.value; onChange((now) => ({ ...now, words })); }}
        />
      </div>
      {draft.kind === "used" && (
        <QuantityField
          id={quantityId}
          value={draft.quantity}
          wrong={wrong?.field === "quantity" ? problemId : null}
          onChange={(quantity) => { onChange((now) => ({ ...now, quantity })); }}
        />
      )}
      {asksBooking && (
        <div className="night-field">
          <label htmlFor={`${id}-booking`}>Which booking</label>
          <select
            id={`${id}-booking`}
            value={draft.bookingId ?? ""}
            onChange={(event) => {
              const room = rooms.find((one) => one.bookingId === event.target.value) ?? null;
              onChange((now) => ({ ...now, bookingId: room?.bookingId ?? null, spaceId: room?.spaceId ?? null }));
            }}
          >
            {rooms.map((room) => <option key={room.bookingId} value={room.bookingId}>{`${room.title}, ${room.spaceName}`}</option>)}
            {elsewhere && <option value={draft.bookingId ?? ""}>As it was written</option>}
            <option value="">None of them</option>
          </select>
        </div>
      )}
      {takesPhotographs(draft) && (
        <NightPhotographs
          photos={draft.photos}
          readUrls={readUrls}
          making={draft.making}
          problem={draft.notTaken}
          onChosen={(count, left) => { onChange((now) => withChosen(now, count, left)); }}
          onMade={(made) => { onChange((now) => withMade(now, made)); }}
          onRemove={(photoId) => { onChange((now) => ({ ...now, photos: now.photos.filter((photo) => photo.id !== photoId) })); }}
        />
      )}
      <p id={problemId} className="night-problem" role="status">{problem}</p>
      <div className="night-actions">
        <button type="submit" className="night-button is-solid" aria-busy={busy} aria-disabled={busy}>
          {busy && <ActivityIndicator size={14} />}
          {submit}
        </button>
        {(mayLeave || draft.words !== "" || draft.quantity !== "" || draft.photos.length + draft.making > 0 || draft.notTaken !== "") && (
          <button type="button" className="night-quiet" onClick={onLeave}>{leave}</button>
        )}
      </div>
    </form>
  );
}
