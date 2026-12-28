import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { PencilLine } from "lucide-react";
import type { Note } from "@omnitwin/types";
import { readNotes, type NoteThing } from "../../../api/notes.js";
import { correctedNowMs } from "../../../lib/clock-offset.js";
import { mayNoteOn, noteVenueOf } from "../../../lib/role-capabilities.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { takeBack, useNoteChanges, useOnWayBack, useOpenBox, useOpenRecord } from "./note-records.js";
import { alsoOn, noteKindWords, notePlace, noteWhen } from "./note-words.js";
import "./NotesOn.css";

// ---------------------------------------------------------------------------
// The calls and notes on whatever is open (T-1103), read where people look:
// a client's file, an enquiry, a booking in the Diary, a slot on the Day
// Board. Newest first, each with who wrote it, whether it was a call and
// which way, and when on the venue's clock; fifty at a time. Whoever wrote one
// can take it back for ten minutes.
//
// While it is shown, "Write down" in the header is about the same thing, and
// a button here opens that same box: a drawer can lie over the header.
// Nothing at all is drawn for a role that may not read these notes.
// ---------------------------------------------------------------------------

/** How long a read is waited for. */
const READ_LIMIT_MS = 10_000;

/** Somebody's own words: what Venviewer records of itself is no call and no note. */
const isWritten = (note: Note): boolean => note.kind !== "system";

interface Shown {
  readonly notes: readonly Note[];
  readonly older: string | null;
}

export interface NotesOnProps {
  readonly venueId: string;
  readonly thing: NoteThing;
  /** The page's own classes for a section of it and that section's heading. */
  readonly className?: string;
  readonly headingClass?: string;
}

export function NotesOn({ venueId, thing, className, headingClass }: NotesOnProps): ReactElement | null {
  const user = useAuthStore((store) => store.user);
  const allowed = mayNoteOn(thing.kind, user, venueId);
  // The header writes at the person's own venue: a record of another is never what it is about.
  useOpenRecord(allowed && noteVenueOf(user) === venueId ? thing : null);
  if (!allowed || user === null) return null;
  // Another record's notes, or another person's reading of them, begin afresh.
  return <NotesList key={`${user.id} ${venueId} ${thing.kind} ${thing.id}`} person={user.id} venueId={venueId} thing={thing} className={className} headingClass={headingClass} />;
}

function NotesList({ person, venueId, thing, className, headingClass }: NotesOnProps & { readonly person: string }): ReactElement {
  const { kind, id } = thing;
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [unread, setUnread] = useState<"newest" | "older" | null>(null);
  const [readingOlder, setReadingOlder] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const changes = useNoteChanges();
  const openBox = useOpenBox();
  const writesHere = useAuthStore((store) => noteVenueOf(store.user)) === venueId;
  const taking = useOnWayBack(person, venueId);
  const [said, setSaid] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  const addToast = useToastStore((store) => store.addToast);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);

  // Read again when a note is kept or taken back here; what is shown stays until the answer comes.
  useEffect(() => {
    let current = true;
    const reading = new AbortController();
    const limit = window.setTimeout(() => { reading.abort(); }, READ_LIMIT_MS);
    readNotes(venueId, { kind, id }, null, reading.signal)
      .then((first) => {
        if (!current) return;
        setUnread(null);
        setShown({ notes: first.notes.filter(isWritten), older: first.older });
      })
      .catch(() => { if (current) setUnread("newest"); })
      .finally(() => { window.clearTimeout(limit); });
    return () => {
      current = false;
      window.clearTimeout(limit);
      reading.abort();
    };
  }, [venueId, kind, id, attempt, changes]);

  const readOlder = async (): Promise<void> => {
    if (shown === null || shown.older === null || readingOlder) return;
    setReadingOlder(true);
    setUnread(null);
    try {
      const next = await readNotes(venueId, { kind, id }, shown.older, AbortSignal.timeout(READ_LIMIT_MS));
      // Only under the notes it was asked under: a newer read has a place of its own.
      setShown((now) => now === null || now.older !== shown.older ? now : {
        older: next.older, notes: [...now.notes, ...next.notes.filter((note) => isWritten(note) && !now.notes.some((one) => one.id === note.id))],
      });
    } catch {
      setUnread("older");
    } finally {
      setReadingOlder(false);
    }
  };

  // "Take it back" goes when its ten minutes have.
  const [, setTick] = useState(0);
  const nowMs = correctedNowMs();
  const untils = (shown?.notes ?? []).map((note) => Date.parse(note.takeBackUntil ?? "")).filter((at) => at > nowMs);
  const nextMs = untils.length === 0 ? null : Math.min(...untils);
  useEffect(() => {
    if (nextMs === null) return undefined;
    const timer = window.setTimeout(() => { setTick((tick) => tick + 1); }, Math.max(0, nextMs - correctedNowMs()) + 50);
    return () => { window.clearTimeout(timer); };
  }, [nextMs]);

  const take = async (note: Note): Promise<void> => {
    if (taking !== null) return;
    setFailed(null);
    setSaid("");
    const end = await takeBack({
      person, venueId, note, place: notePlace(note), sort: note.kind === "call" ? note.direction ?? "in" : "note", untilMs: Date.parse(note.takeBackUntil ?? ""),
    });
    if (!here.current) {
      addToast(end.away, end.taken ? "success" : "error", { person, stay: !end.taken });
      return;
    }
    if (!end.taken) {
      setFailed(end.says);
      // Its button goes with its time, and the focus would go with the button.
      if (end.over) headingRef.current?.focus();
      return;
    }
    setShown((now) => now === null ? now : { ...now, notes: now.notes.filter((one) => one.id !== note.id) });
    setSaid(end.words ? `${end.says} Its words are in Write down, to go where they belong or to be discarded.` : end.says);
    headingRef.current?.focus();
  };

  return (
    <section className={`notes-on${className === undefined ? "" : ` ${className}`}`} aria-labelledby={headingId}>
      <h3 id={headingId} className={headingClass} ref={headingRef} tabIndex={-1}>Calls and notes</h3>
      <p className="notes-on__quiet" aria-live="polite">{said}</p>
      {failed !== null && <p className="notes-on__problem" role="alert">{failed}</p>}
      {shown === null && unread === null && <p className="notes-on__quiet notes-on__reading"><ActivityIndicator size={16} /> Reading the notes…</p>}
      <div aria-live="polite">
        {unread === "newest" && (
          <p className="notes-on__problem">
            {shown === null ? "The notes could not be read just now." : "The latest notes could not be read, so a newer one may be missing here."}{" "}
            <button type="button" className="notes-on__link" onClick={() => { setUnread(null); setAttempt((count) => count + 1); }}>Read them again</button>
          </p>
        )}
      </div>
      {shown?.notes.length === 0 && <p className="notes-on__quiet">{shown.older === null ? "None yet." : "None among the latest."}</p>}
      {shown !== null && shown.notes.length > 0 && (
        <ol>
          {shown.notes.map((note) => {
            const on = alsoOn(note, { kind, id });
            const mayTakeBack = Date.parse(note.takeBackUntil ?? "") > nowMs;
            return (
              <li key={note.id}>
                <p className="notes-on__head">
                  <strong>{noteKindWords(note.kind, note.direction)}</strong>
                  <span>{note.author}, <time dateTime={note.at}>{noteWhen(note.at)}</time></span>
                </p>
                <p className="notes-on__words" id={`${headingId}-${note.id}`}>{note.words}</p>
                {on !== null && <p className="notes-on__quiet">{on}</p>}
                {mayTakeBack && (
                  <button type="button" className="notes-on__link" aria-describedby={`${headingId}-${note.id}`}
                    aria-disabled={taking !== null} aria-busy={taking === note.id} onClick={() => { void take(note); }}>
                    {taking === note.id && <ActivityIndicator size={14} />}
                    {taking === note.id ? "Taking it back…" : "Take it back"}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <div aria-live="polite">
        {unread === "older" && <p className="notes-on__problem">The older notes could not be read just now. Press Older again.</p>}
      </div>
      {shown !== null && shown.older !== null && (
        <button type="button" className="notes-on__older" aria-disabled={readingOlder} aria-busy={readingOlder} onClick={() => { void readOlder(); }}>
          {readingOlder && <ActivityIndicator size={16} />}
          {readingOlder ? "Reading older notes…" : "Older"}
        </button>
      )}
      {openBox !== null && writesHere && (
        <button type="button" className="notes-on__link notes-on__write" aria-haspopup="dialog" onClick={() => { openBox({ kind, id }); }}>
          <PencilLine size={16} aria-hidden="true" /> Write one down
        </button>
      )}
    </section>
  );
}
