import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type ReactElement } from "react";
import { GuestListSchema, oneLine, type Guest, type GuestList } from "../../lib/guest-list/model.js";
import { groupAZ, planLabel, sortKey } from "../../lib/guest-list/paper.js";
import type { CropAdjust, PhotoRefusalReason } from "../../lib/guest-list/photo-normalize.js";
import { removeGuest, renameGuest } from "../../lib/guest-list/seating.js";
import type { PhotoSaveOutcome } from "../../lib/guest-list/use-guest-photos.js";
import { ActivityStatus } from "../shared/Activity.js";
import { GuestAvatar } from "./GuestAvatar.js";
import { EDITED_GUEST_CHANGED, EDITED_GUEST_GONE } from "./words.js";

const EMPTY_PHOTO_URLS: ReadonlyMap<string, string> = new Map();
const PHOTO_REFUSAL_WORDS: Readonly<Record<PhotoRefusalReason, string>> = {
  "too-large": "That photo is over 15 MB. Choose a smaller image.",
  "not-an-image": "Choose a JPEG, PNG, WebP, AVIF or GIF picture.",
  "decode-failed": "That image could not be opened on this device.",
  "encode-failed": "That photograph could not be prepared. Try another image.",
};

// ---------------------------------------------------------------------------
// The ledger by guest, A to Z under their letters: every guest, the seated or
// those still to seat. A name is a button that chooses the guest to be moved
// (a seat or a table is then chosen in the tables view); each guest can be
// edited in place (name and party only) or removed.
//
// The list can change while a guest is being edited: another tab's copy is
// taken up as this tab is looked at again, and Undo works from the panel. What
// is typed is therefore held by the page, not in the row, which goes when the
// guest moves to another letter, nor here, which goes when the tables are
// looked at; only what the planner typed is saved; and where the list's own
// value has changed too, both are shown and the planner chooses. Edit on
// another guest closes a form nothing was typed in, and leaves the others open.
// ---------------------------------------------------------------------------

export type GuestFilter = "all" | "seated" | "to-seat";

type Change = (list: GuestList) => GuestList;

export interface GuestRowsProps {
  readonly list: GuestList;
  readonly filter: GuestFilter;
  readonly moving: string | null;
  readonly onChoose: (guestId: string) => void;
  readonly onChange: (change: Change) => void;
  /** The guests being edited and what is typed for each: the page's, so that it outlasts a look at the tables. */
  readonly edits: readonly Editing[];
  readonly onEdits: (change: (was: readonly Editing[]) => readonly Editing[]) => void;
  readonly photoUrls?: ReadonlyMap<string, string>;
  readonly onAttachPhoto?: (guestId: string, file: Blob, adjust?: CropAdjust) => Promise<PhotoSaveOutcome>;
  readonly onRemovePhoto?: (guestId: string) => Promise<void>;
  /** A removal left no row in this view to take the focus. */
  readonly onFocusHead: () => void;
}

const EMPTY: Readonly<Record<GuestFilter, string>> = {
  all: "There are no guests on this list yet.",
  seated: "No one has a seat yet.",
  "to-seat": "Everyone has a seat.",
};

const PARTY_MAX = GuestListSchema.shape.guests.element.shape.party.maxLength ?? 60;

/** A field the planner has typed in: their words, and what the list held when they began. */
interface Typed {
  readonly text: string;
  readonly from: string;
}

/** A guest being edited. A field not typed in is null, and shows what the list holds now. */
export interface Editing {
  readonly guestId: string;
  readonly name: Typed | null;
  readonly party: Typed | null;
}

const FIELDS = ["name", "party"] as const;
type Field = (typeof FIELDS)[number];

/** What one field holds after Save: the planner's words where they typed, else what the list holds now. */
function textOf(editing: Editing, guest: Guest, field: Field): string {
  return editing[field]?.text ?? guest[field];
}

/** Whether the planner typed in this field, the list's own value has changed since, and the two differ. */
function differs(editing: Editing, guest: Guest, field: Field): boolean {
  const typed = editing[field];
  return typed !== null && guest[field] !== typed.from && oneLine(typed.text) !== guest[field];
}

interface Entry {
  readonly guest: Guest;
  readonly key: string;
  readonly label: string;
  /** "Table 7, seat 3", or null with no seat. */
  readonly seat: string | null;
  /** What is typed for them, while they are being edited. */
  readonly editing: Editing | null;
}

/** The rows `filter` shows, and always the guests being edited: their form does not go because they were given a seat meanwhile. */
function entriesOf(list: GuestList, filter: GuestFilter, editing: ReadonlyMap<string, Editing>): readonly { readonly letter: string; readonly entries: readonly Entry[] }[] {
  const numbers = new Map(list.tables.map((t) => [t.id, t.number]));
  const entries: Entry[] = [];
  for (const guest of list.guests) {
    const number = guest.tableId === null ? undefined : numbers.get(guest.tableId);
    const seat = number === undefined || guest.seat === null ? null : `Table ${String(number)}, seat ${String(guest.seat)}`;
    if (filter === "seated" && seat === null && !editing.has(guest.id)) continue;
    if (filter === "to-seat" && seat !== null && !editing.has(guest.id)) continue;
    entries.push({ guest, key: sortKey(guest.name, list.sortBy), label: planLabel(guest.name, list.sortBy), seat, editing: editing.get(guest.id) ?? null });
  }
  // The table plan's own A to Z: the same order and the same letters, one section a letter.
  return groupAZ(entries);
}

/** Keeps an element per guest id while it is mounted, for moving the focus to it. */
function keep(into: Map<string, HTMLButtonElement>, guestId: string) {
  return (node: HTMLButtonElement | null): void => {
    if (node === null) into.delete(guestId);
    else into.set(guestId, node);
  };
}

export function GuestRows({ list, filter, moving, onChoose, onChange, edits: editing, onEdits, photoUrls = EMPTY_PHOTO_URLS, onAttachPhoto, onRemovePhoto, onFocusHead }: GuestRowsProps): ReactElement {
  const id = useId();
  const names = useRef(new Map<string, HTMLButtonElement>());
  const editButtons = useRef(new Map<string, HTMLButtonElement>());
  /** The guest whose form the keyboard was last in: the one that takes it as it is drawn. None at first, so coming back from the tables moves nothing. */
  const formInUse = useRef<string | null>(null);
  /** Where the focus goes once the rows have drawn again: a guest's name or their Edit button. */
  const [focusAsk, setFocusAsk] = useState<{ readonly on: "name" | "edit"; readonly guestId: string; readonly n: number } | null>(null);

  useEffect(() => {
    if (focusAsk === null) return;
    (focusAsk.on === "name" ? names : editButtons).current.get(focusAsk.guestId)?.focus();
  }, [focusAsk]);

  const focusLater = (on: "name" | "edit", guestId: string): void => {
    setFocusAsk((was) => ({ on, guestId, n: (was?.n ?? 0) + 1 }));
  };

  const listed = new Set(list.guests.map((guest) => guest.id));
  const goneEdits = editing.filter((one) => !listed.has(one.guestId));
  const gone = goneEdits.length > 0;
  /** What had been typed for a guest who is no longer on the list. */
  const typedForGone = goneEdits.flatMap((one) => FIELDS.map((field) => oneLine(one[field]?.text ?? "")).filter((text) => text !== ""));
  // The form went with its guest, and the keyboard with the form: it goes to the ledger's head, once, as the guest goes.
  useEffect(() => {
    if (gone && (document.activeElement === null || document.activeElement === document.body)) onFocusHead();
  }, [gone]);

  /** Opens a guest's form. One that nothing was typed in closes; words typed for another guest stay, open where they are. */
  const open = (guestId: string): void => {
    formInUse.current = guestId;
    onEdits((was) => [...was.filter((one) => FIELDS.some((field) => one[field] !== null)), { guestId, name: null, party: null }]);
  };
  const close = (guestId: string): void => { onEdits((was) => was.filter((one) => one.guestId !== guestId)); };

  const groups = entriesOf(list, filter, new Map(editing.map((one) => [one.guestId, one])));
  const order = groups.flatMap((group) => group.entries.map((entry) => entry.guest.id));

  // The focus goes to the next row, or the row before when this was the last; with none left, to the ledger's head.
  const remove = (guestId: string): void => {
    const at = order.indexOf(guestId);
    const next = order[at + 1] ?? (at > 0 ? order[at - 1] : undefined);
    onChange((l) => removeGuest(l, guestId));
    if (next === undefined) onFocusHead();
    else focusLater("name", next);
  };

  return (
    <div className="gl-guests" translate="no">
      {/* Always on the page, so that what appears in it is read out. Fixed words: what was typed stands beside it. */}
      <p className="gl-guests__gone" role="status">{typedForGone.length > 0 ? EDITED_GUEST_GONE : ""}</p>
      {typedForGone.length > 0 && (
        <div className="gl-guests__typed">
          {typedForGone.map((text, at) => <p key={at}>{text}</p>)}
          <button type="button" className="gl-button gl-button--quiet" onClick={() => { onEdits((was) => was.filter((one) => listed.has(one.guestId))); onFocusHead(); }}>Close</button>
        </div>
      )}
      {groups.length === 0 && <p className="gl-empty">{EMPTY[filter]}</p>}
      <p className="gl-sr-only" id={`${id}-how`}>Choose a name, then a free seat or a table.</p>
      {groups.map(({ letter, entries }, at) => (
        <section key={letter} className="gl-letter" aria-labelledby={`${id}-letter-${String(at)}`}>
          <h3 className="gl-group" id={`${id}-letter-${String(at)}`}>
            {letter}<span className="gl-group__count">{String(entries.length)}</span>
          </h3>
          <ul className="gl-guest-list">
            {entries.map((entry) => (
              <li key={entry.guest.id} className="gl-guest">
                {entry.editing !== null ? (
                  <GuestEdit
                    list={list}
                    guest={entry.guest}
                    editing={entry.editing}
                    onEditing={(next) => { onEdits((was) => was.map((one) => (one.guestId === next.guestId ? next : one))); }}
                    takesFocus={formInUse.current === entry.guest.id}
                    onInUse={() => { formInUse.current = entry.guest.id; }}
                    photoUrl={entry.guest.photoId !== undefined && entry.guest.photoId !== null ? photoUrls.get(entry.guest.photoId) : undefined}
                    onAttachPhoto={onAttachPhoto}
                    onRemovePhoto={onRemovePhoto}
                    onChange={onChange}
                    onDone={() => {
                      close(entry.guest.id);
                      focusLater("edit", entry.guest.id);
                    }}
                  />
                ) : (
                  <>
                    <div className="gl-guest__main">
                      <GuestAvatar
                        guestName={entry.guest.name}
                        party={entry.guest.party}
                        photoUrl={entry.guest.photoId !== undefined && entry.guest.photoId !== null ? photoUrls.get(entry.guest.photoId) : undefined}
                        size="sm"
                      />
                      <button
                        ref={keep(names.current, entry.guest.id)}
                        type="button"
                        className="gl-guest__name"
                        aria-pressed={moving === entry.guest.id}
                        aria-describedby={`${id}-how`}
                        onClick={() => { onChoose(entry.guest.id); }}
                      >
                        {entry.label}
                      </button>
                      {entry.guest.party !== "" && <span className="gl-guest__party">{entry.guest.party}</span>}
                    </div>
                    <span className="gl-guest__seat" data-none={entry.seat === null ? "true" : undefined}>
                      {entry.seat ?? "No seat yet"}
                    </span>
                    <div className="gl-guest__actions">
                      <button ref={keep(editButtons.current, entry.guest.id)} type="button" className="gl-button gl-button--quiet" onClick={() => { open(entry.guest.id); }}>
                        Edit<span className="gl-sr-only">{` ${entry.guest.name}`}</span>
                      </button>
                      <button type="button" className="gl-button gl-button--quiet" onClick={() => { remove(entry.guest.id); }}>
                        Remove<span className="gl-sr-only">{` ${entry.guest.name}`}</span>
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

interface GuestEditProps {
  readonly list: GuestList;
  readonly guest: Guest;
  readonly editing: Editing;
  readonly onEditing: (editing: Editing) => void;
  /** This form was opened just now, or the keyboard was in it when its row was drawn anew. */
  readonly takesFocus: boolean;
  readonly onInUse: () => void;
  readonly photoUrl?: string | undefined;
  readonly onAttachPhoto?: (guestId: string, file: Blob, adjust?: CropAdjust) => Promise<PhotoSaveOutcome>;
  readonly onRemovePhoto?: (guestId: string) => Promise<void>;
  readonly onChange: (change: Change) => void;
  readonly onDone: () => void;
}

/** A guest's name, party and optional portrait, edited in place. A refused name is said in fixed words, never with the name in them. */
function GuestEdit({ list, guest, editing, onEditing, takesFocus, onInUse, photoUrl, onAttachPhoto, onRemovePhoto, onChange, onDone }: GuestEditProps): ReactElement {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const photoButtonRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [refused, setRefused] = useState(false);
  /** The list's own values as they were shown to the planner beside theirs, to choose between. Null: nothing to choose. */
  const [shown, setShown] = useState<Pick<Guest, Field> | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  /** Said once a portrait is attached that this browser will not keep after the visit. */
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const [workingPhoto, setWorkingPhoto] = useState(false);

  const onPhotoPick = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.item(0) ?? null;
    event.target.value = "";
    if (file === null || onAttachPhoto === undefined) return;
    setWorkingPhoto(true);
    setPhotoError(null);
    setPhotoNote(null);
    try {
      const outcome = await onAttachPhoto(guest.id, file);
      // Stopped by the desk (a delete began, or the page went): there is nothing to say here.
      if (!outcome.ok) {
        if (outcome.reason !== "stopped") setPhotoError(PHOTO_REFUSAL_WORDS[outcome.reason]);
      } else if (!outcome.kept) {
        setPhotoNote("Portrait added for this visit only: it could not be kept on this device.");
      }
    } finally {
      setWorkingPhoto(false);
    }
  };

  // The Edit button went as this form came: the keyboard goes on in it.
  useEffect(() => { if (takesFocus) nameRef.current?.focus(); }, []);

  const clash = FIELDS.filter((field) => differs(editing, guest, field));

  const type = (field: Field, text: string): void => {
    onEditing({ ...editing, [field]: { text, from: editing[field]?.from ?? guest[field] } });
    setShown(null);
    if (field === "name") setRefused(false);
  };

  /** Saves `next`'s words where it has some, else the list's own. */
  const saveAs = (next: Editing): void => {
    if ("refused" in renameGuest(list, guest.id, textOf(next, guest, "name"), textOf(next, guest, "party"))) {
      setRefused(true);
      return;
    }
    onChange((l) => {
      const now = l.guests.find((g) => g.id === guest.id);
      if (now === undefined) return l;
      const renamed = renameGuest(l, guest.id, textOf(next, now, "name"), textOf(next, now, "party"));
      return "refused" in renamed ? l : renamed;
    });
    onDone();
  };

  const save = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (clash.length === 0) saveAs(editing);
    else setShown({ name: guest.name, party: guest.party });
  };

  /** The planner has read the list's value and theirs. A value that has changed yet again is shown before anything is saved. */
  const keepTyped = (): void => {
    if (shown !== null && clash.every((field) => shown[field] === guest[field])) saveAs(editing);
    else setShown({ name: guest.name, party: guest.party });
  };

  const keepListed = (): void => {
    saveAs({ ...editing, ...Object.fromEntries(clash.map((field) => [field, null])) });
  };

  const choosing = shown !== null && clash.length > 0;

  return (
    <form className="gl-guest__edit" aria-label="Edit a guest" onSubmit={save} onFocus={onInUse}>
      <div className="gl-field">
        <label className="gl-field__label" htmlFor={`${id}-name`}>Name</label>
        <input
          ref={nameRef}
          id={`${id}-name`}
          className="gl-input"
          value={textOf(editing, guest, "name")}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={refused}
          aria-describedby={refused ? `${id}-refused` : undefined}
          onChange={(event) => { type("name", event.target.value); }}
        />
      </div>
      <div className="gl-field">
        <label className="gl-field__label" htmlFor={`${id}-party`}>Party</label>
        <input
          id={`${id}-party`}
          className="gl-input"
          value={textOf(editing, guest, "party")}
          maxLength={PARTY_MAX}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => { type("party", event.target.value); }}
        />
      </div>
      {refused && <p className="gl-field__error" id={`${id}-refused`} role="alert">A name needs 1 to 80 characters.</p>}
      {choosing && (
        <div className="gl-guest__clash">
          <p className="gl-field__error" role="alert">{EDITED_GUEST_CHANGED}</p>
          <dl id={`${id}-listed`}>
            {clash.map((field) => (
              <div key={field}>
                <dt>{field === "name" ? "Name on the list now" : "Party on the list now"}</dt>
                <dd>{guest[field] === "" ? "no party" : guest[field]}</dd>
              </div>
            ))}
          </dl>
          <div className="gl-guest__edit-actions">
            <button type="button" className="gl-button" aria-describedby={`${id}-listed`} onClick={keepTyped}>Save what I typed</button>
            <button type="button" className="gl-button" aria-describedby={`${id}-listed`} onClick={keepListed}>Keep what is on the list</button>
          </div>
        </div>
      )}
      {photoError !== null && <p className="gl-field__error" role="alert">{photoError}</p>}
      {workingPhoto && <ActivityStatus>Preparing portrait…</ActivityStatus>}
      {photoNote !== null && <p className="gl-field__hint" role="status">{photoNote}</p>}
      {onAttachPhoto !== undefined && (
        <div className="gl-guest__photo-edit">
          <GuestAvatar guestName={guest.name} party={guest.party} photoUrl={photoUrl} size="md" />
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
            className="gl-sr-only"
            tabIndex={-1}
            aria-label={`Choose portrait for ${guest.name}`}
            onChange={(event) => { void onPhotoPick(event); }}
          />
          <button
            ref={photoButtonRef}
            type="button"
            className="gl-button gl-button--quiet"
            disabled={workingPhoto}
            onClick={() => { fileRef.current?.click(); }}
          >
            {photoUrl !== undefined ? "Change photo" : "Add photo"}
          </button>
          {photoUrl !== undefined && onRemovePhoto !== undefined && (
            <button
              type="button"
              className="gl-button gl-button--quiet"
              disabled={workingPhoto}
              onClick={() => {
                void onRemovePhoto(guest.id);
                // This button goes with the picture: the keyboard moves to the one that adds a photo.
                photoButtonRef.current?.focus();
              }}
            >
              Remove photo
            </button>
          )}
        </div>
      )}
      <div className="gl-guest__edit-actions">
        {/* Stays where it is while the planner chooses, and then only shows the choice again: a second press answers nothing. */}
        <button type="submit" className="gl-button gl-button--primary">Save</button>
        <button type="button" className="gl-button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}
