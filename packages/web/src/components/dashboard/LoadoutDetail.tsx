import { useCallback, useEffect, useRef, useState } from "react";
import * as loadoutsApi from "../../api/loadouts.js";
import type { LoadoutDetail as LoadoutDetailData } from "../../api/loadouts.js";
import { FileUploader } from "../shared/FileUploader.js";
import { ConfirmModal } from "../shared/ConfirmModal.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { ApiError, reachedButUnread, withoutAnotherGo } from "../../api/client.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { answeredWithin } from "../../lib/device-answer.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import type { CaptionWords, LoadoutEnd } from "./loadout-captions.js";
import { amendWords, keepWords, recallWords, unsavedRecords, useUnsavedRecords } from "./desk-words.js";
import { tellDeskOnScreen, useLeftSave } from "./left-save.js";
import { SiteImage } from "../shared/SiteImage.js";

// ---------------------------------------------------------------------------
// LoadoutDetail — photos, upload, reorder, captions
// ---------------------------------------------------------------------------

interface LoadoutDetailProps {
  readonly venueId: string;
  readonly spaceId: string;
  readonly loadoutId: string;
  readonly onBack: () => void;
  readonly onDeleted: () => void;
}

type DetailLoadState = "loading" | "loaded" | "error";

const panelStyle: React.CSSProperties = {
  background:
    "linear-gradient(135deg, rgba(255,255,255,0.055), rgba(255,255,255,0.018)), rgba(9,14,16,0.94)",
  border: "1px solid rgba(201, 138, 91, 0.24)",
  borderRadius: 12,
  boxShadow: "0 22px 70px rgba(0,0,0,0.28)",
  color: "#fff7e8",
};

const alertStyle: React.CSSProperties = {
  padding: "12px 14px",
  borderRadius: 8,
  border: "1px solid rgba(255, 181, 82, 0.38)",
  background: "rgba(255, 181, 82, 0.09)",
  color: "#ffd89a",
  fontSize: 13,
  lineHeight: 1.45,
};

const primaryButtonStyle: React.CSSProperties = {
  minHeight: 40,
  padding: "8px 16px",
  borderRadius: 8,
  border: "1px solid rgba(255,224,154,0.52)",
  background: "linear-gradient(135deg, #c98a5b, #dca475)",
  backgroundColor: "#c98a5b",
  color: "#0a0b0b",
  cursor: "pointer",
  fontSize: 13,
  fontWeight: 700,
  fontFamily: "inherit",
};

const linkButtonStyle: React.CSSProperties = {
  color: "#68d8d2",
  background: "none",
  border: "none",
  cursor: "pointer",
  padding: 0,
  fontFamily: "inherit",
};

// The preview box of a photo with no usable image: its filename, 150px tall.
function PreviewFallback({ filename }: { readonly filename: string }): React.ReactElement {
  return (
    <div style={{ height: 150, background: "#f3f4f6", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: "#999" }}>
      {filename}
    </div>
  );
}

// Said in a confirm that is open while another change saves (an upload
// linking, a reorder, a caption): the confirm waits instead of being dropped.
const OTHER_CHANGE_SAVING = "Waiting for the other change to save";

/** A change that no clear answer came to, and that the loadout read again does not show: it may land yet, or have been
 *  made while the loadout could not be read. Every such change is only made once, however often it is sent, so what is
 *  said of it can ask for another go. */
class InDoubt extends Error {
  /** The same as a notice, naming the loadout, for when the page that would have said it has been left. */
  readonly afterLeaving: string;
  constructor(what: string, again: string, whether: string) {
    super(`No clear answer came, so ${what} may or may not be ${again}`);
    this.name = "InDoubt";
    this.afterLeaving = `No clear answer came to say whether ${whether}`;
  }
}

/** A change waits for the read after the one before it, so a read that gives no answer is waited for this long. */
const READ_LIMIT_MS = 15_000;

/** The account signed in at this moment, whatever the page was drawn for. */
const signedIn = (): string => useAuthStore.getState().user?.id ?? "";

/** No answer came to a caption's save, and none to the read that would have told. */
class NobodyCanTell extends Error {}

/** No answer came to a caption's save, and the photo now has another, written elsewhere since. */
class WrittenElsewhere extends Error {
  constructor(readonly caption: string) { super(); }
}

/** The API no longer has what was to be removed: a removal before this one landed unanswered, or a colleague's did. */
function isGone(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404 && error.code === "NOT_FOUND";
}

const reasonOf = (error: unknown): string => (error instanceof Error ? withoutAnotherGo(error.message) : "It was refused.");

export function LoadoutDetail({ venueId, spaceId, loadoutId, onBack, onDeleted }: LoadoutDetailProps): React.ReactElement {
  const [loadout, setLoadout] = useState<LoadoutDetailData | null>(null);
  const [loadState, setLoadState] = useState<DetailLoadState>("loading");
  const [loadErrorMessage, setLoadErrorMessage] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameValue, setNameValue] = useState("");
  // The name the field was opened with. It is forgotten once a name is sent:
  // the answer can be lost, and this name typed again is then a change.
  const [openedName, setOpenedName] = useState<string | null>(null);
  const [editingCaption, setEditingCaption] = useState<string | null>(null);
  // Captions written and not saved yet are kept by photo (desk-words.ts), so a
  // caption opened after another, or a page that is left, takes none of them.
  const person = useAuthStore((s) => s.user?.id ?? "");
  const captionsWritten = useUnsavedRecords("caption");
  // The last save given for a photo that is on its way, or waiting its turn:
  // the save itself, since two of them can hold the same words with others
  // between them. The ref is for the code that runs before a render.
  const captionsOut = useRef<Map<string, { readonly words: string }>>(new Map());
  const [captionsSaving, setCaptionsSaving] = useState(0);
  const showCaptionsOut = (): void => { setCaptionsSaving(captionsOut.current.size); };
  const [showDelete, setShowDelete] = useState(false);
  const [showDeletePhoto, setShowDeletePhoto] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Uploaded photos being put on the loadout or waiting their turn for it.
  // The ref is for the code that runs between two of them, before a render.
  const [adding, setAdding] = useState(0);
  const photosAdding = useRef(0);
  const busy = busyAction !== null || adding > 0 || captionsSaving > 0;
  // The page was not read again after a change, so it may be behind it.
  const [behind, setBehind] = useState(false);
  // Photos whose preview failed even with a fresh signed URL: they show the
  // filename instead.
  const [brokenPhotoIds, setBrokenPhotoIds] = useState<ReadonlySet<string>>(() => new Set());
  const addToast = useToastStore((s) => s.addToast);

  // The signed read URLs last five minutes and a lazy image can be scrolled
  // into view long after that, so a failed preview re-reads the loadout once
  // for fresh URLs. One read per detail load, however many images fail
  // together: "idle" -> "refreshing" (failures wait) -> "spent" (failures are
  // final). `loadGeneration` drops a read that a newer detail load overtook.
  const urlRefresh = useRef<"idle" | "refreshing" | "spent">("idle");
  const waitingPhotoUrls = useRef<Map<string, string>>(new Map());
  const loadGeneration = useRef(0);
  // The loadout the grid shows, for judging a late image error against the
  // photo's current URL before React has committed the new one.
  const shownLoadout = useRef<LoadoutDetailData | null>(null);

  // The loadout this page is open on; none once it has been left.
  const openOn = useRef<string | null>(null);
  const shownTo = useRef(person);
  shownTo.current = person;
  // Every change to the loadout waits for the one before it to end, and for
  // the page to have been read again after it.
  const lastChange = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = (change: () => Promise<void>): Promise<void> => {
    const turn = lastChange.current.then(change);
    lastChange.current = turn.catch(() => undefined);
    return turn;
  };

  // Makes a change in its turn and reads the loadout again, which shows it. A
  // change the API answered 2xx is made, though its answer could not be read.
  // One that no clear answer came to may be made: it is looked for in that
  // reading, and in doubt when it is not there.
  const changeAndRead = (send: () => Promise<unknown>, isMade: (now: LoadoutDetailData) => boolean, inDoubt: InDoubt): Promise<void> => inTurn(async () => {
    const unheard = await send().then(() => false, (error: unknown) => {
      if (reachedButUnread(error)) return false;
      if (saveMayHaveLanded(error)) return true;
      throw error;
    });
    const readAgain = await refresh();
    if (!unheard) return;
    // A page that has been left does not read itself again: the loadout is read for this alone. One that is open and
    // could not be read again still shows what it had before the change, which tells nothing of it.
    const now = openOn.current !== loadoutId ? await readNow() : readAgain ? shownLoadout.current : null;
    if (now === null || !isMade(now)) throw inDoubt;
  });

  // The loadout and a photo of it by name, as a change starts, for such a notice.
  const named = `“${loadout?.name ?? "this loadout"}”`;
  const fileOf = (photoId: string): string => shownLoadout.current?.photos.find((photo) => photo.id === photoId)?.filename ?? "a photo";
  // The notice of a change that failed, beside what the page says of it. One
  // in doubt has none while the page is open to say so. Back works while a
  // change is saving, though: once the page is left, only a notice is read,
  // by the person who made the change and nobody else.
  const notifyFailure = (error: unknown, failed: string): void => {
    if (!(error instanceof InDoubt)) addToast(failed, "error");
    else if (openOn.current !== loadoutId) addToast(error.afterLeaving, "error", { person, stay: true });
  };

  // Reads the loadout. "Loading" is for a page with nothing on it yet: after a
  // change the page stays as it is until the answer is here, with its uploads,
  // whatever is being typed and what was said of a change that failed. After a
  // change that ended once its page was left, the page now open on the loadout
  // reads it instead, and shows the caption that was saved until it has. Tells
  // whether this reading is now what the page shows.
  const refresh = useCallback(async (caption: LoadoutEnd["caption"] = null): Promise<boolean> => {
    if (openOn.current !== loadoutId) {
      tellDeskOnScreen("loadout", { person: shownTo.current, venueId }, { loadoutId, caption });
      return false;
    }
    loadGeneration.current += 1;
    const generation = loadGeneration.current;
    // A preview that fails while this read is out waits for its fresh URL.
    urlRefresh.current = "refreshing";
    if (shownLoadout.current === null) {
      setLoadState("loading");
      setLoadErrorMessage(null);
      setActionError(null);
    }
    const show = (data: LoadoutDetailData): boolean => {
      if (generation !== loadGeneration.current) return false;
      const sameUrl = data.photos.filter((photo) => photo.readUrl !== null && photo.readUrl === waitingPhotoUrls.current.get(photo.id));
      urlRefresh.current = "idle";
      waitingPhotoUrls.current = new Map();
      shownLoadout.current = data;
      setLoadout(data);
      setBrokenPhotoIds(new Set(sameUrl.map((photo) => photo.id)));
      setBehind(false);
      setLoadState("loaded");
      return true;
    };
    const sayFailed = (error: unknown): boolean => {
      if (generation !== loadGeneration.current) return false;
      if (shownLoadout.current !== null) {
        const waiting = [...waitingPhotoUrls.current.keys()];
        urlRefresh.current = "spent";
        waitingPhotoUrls.current = new Map();
        setBrokenPhotoIds((prev) => new Set([...prev, ...waiting]));
        setBehind(true);
        return false;
      }
      setLoadout(null);
      setLoadState("error");
      setLoadErrorMessage(error instanceof Error ? error.message : "Loadout unavailable.");
      addToast("Failed to load loadout", "error");
      return false;
    };
    // An answer that comes after the limit is shown all the same.
    const read = await answeredWithin(loadoutsApi.getLoadout(venueId, spaceId, loadoutId).then(show, sayFailed), READ_LIMIT_MS);
    return read.answered ? read.value : sayFailed(new Error("No answer has come yet."));
  }, [venueId, spaceId, loadoutId, addToast]);

  useEffect(() => {
    openOn.current = loadoutId;
    shownLoadout.current = null;
    waitingPhotoUrls.current = new Map();
    setLoadout(null);
    void refresh();
    return () => { openOn.current = null; };
  }, [refresh, loadoutId]);

  useLeftSave("loadout", venueId, (end) => {
    if (end.loadoutId !== loadoutId) return false;
    const { caption } = end;
    if (caption !== null && shownLoadout.current !== null) {
      shownLoadout.current = {
        ...shownLoadout.current,
        photos: shownLoadout.current.photos.map((photo) => (photo.id === caption.photoId ? { ...photo, caption: caption.words } : photo)),
      };
      setLoadout(shownLoadout.current);
      closeCaption(caption.photoId, caption.words);
    }
    void refresh();
    return false;
  });

  /** What the server has now, to tell what became of a change that got no answer; null when that cannot be read either. */
  const readNow = async (): Promise<LoadoutDetailData | null> => {
    const read = await answeredWithin(loadoutsApi.getLoadout(venueId, spaceId, loadoutId).catch(() => null), READ_LIMIT_MS);
    return read.answered ? read.value : null;
  };

  // A caption kept for a photo that has since gone from the loadout has nowhere
  // to go: it is said once, with its words, and let go.
  useEffect(() => {
    if (loadout === null) return;
    const gone = unsavedRecords(person, "caption").filter(({ record, words }) => words.loadoutId === loadout.id
      && !words.sending && !captionsOut.current.has(record) && !loadout.photos.some((photo) => photo.id === record));
    if (gone.length === 0) return;
    setActionError(gone.map(({ words }) => `${words.filename} is no longer on this loadout, so the caption written for it was not saved: “${words.words}”`).join(" "));
    for (const { record } of gone) keepWords(person, "caption", record, null);
  }, [loadout, person]);

  // A preview failed to load. The first failure of a detail load re-reads the
  // loadout quietly (the grid stays mounted) so fresh URLs replace expired
  // ones; a failure after that, or a photo whose fresh URL is the same, is
  // final and shows the filename.
  const handlePreviewError = (photoId: string, failedUrl: string): void => {
    if (urlRefresh.current === "spent") {
      // A late error from an older URL says nothing of the photo's current one.
      const current = shownLoadout.current?.photos.find((photo) => photo.id === photoId)?.readUrl;
      if (current !== failedUrl) return;
      setBrokenPhotoIds((prev) => new Set(prev).add(photoId));
      return;
    }
    waitingPhotoUrls.current.set(photoId, failedUrl);
    if (urlRefresh.current === "refreshing") return;
    urlRefresh.current = "refreshing";
    const generation = loadGeneration.current;
    void loadoutsApi.getLoadout(venueId, spaceId, loadoutId).then((data) => {
      if (generation !== loadGeneration.current) return;
      const stillBroken = data.photos.filter((photo) => {
        const failed = waitingPhotoUrls.current.get(photo.id);
        return failed !== undefined && photo.readUrl === failed;
      }).map((photo) => photo.id);
      urlRefresh.current = "spent";
      waitingPhotoUrls.current = new Map();
      shownLoadout.current = data;
      setLoadout(data);
      if (stillBroken.length > 0) setBrokenPhotoIds((prev) => new Set([...prev, ...stillBroken]));
    }).catch(() => {
      if (generation !== loadGeneration.current) return;
      const waiting = [...waitingPhotoUrls.current.keys()];
      urlRefresh.current = "spent";
      waitingPhotoUrls.current = new Map();
      setBrokenPhotoIds((prev) => new Set([...prev, ...waiting]));
    });
  };

  const saveName = async (): Promise<void> => {
    const name = nameValue.trim();
    if (name === "" || loadout === null || busy) return;
    // Nobody changed it, and a colleague may have since: nothing is sent, and the page shows the name it last read.
    if (name === openedName?.trim()) {
      setActionError(null);
      setEditingName(false);
      return;
    }
    setOpenedName(null);
    setBusyAction("name");
    setActionError(null);
    try {
      await changeAndRead(() => loadoutsApi.updateLoadout(venueId, spaceId, loadoutId, { name }), (now) => now.name === name,
        new InDoubt("this name", "saved. You can save it again.", `${named} was renamed “${name}”`));
      setEditingName(false);
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : "Could not update this loadout name.");
      notifyFailure(error, "Failed to update name");
    } finally {
      setBusyAction(null);
    }
  };

  // Puts an uploaded photo on the loadout, in its turn. It ends once the photo
  // is on it, and fails with what to tell the person when it is not, or when
  // nobody can tell. The uploader keeps the function it was given as the photo
  // was dropped, so nothing here may go by what the page showed then.
  const handlePhotoUploaded = async (fileId: string, _filename: string, person: string | null): Promise<void> => {
    photosAdding.current += 1;
    setAdding(photosAdding.current);
    try {
      await inTurn(async () => {
        try {
          if ((useAuthStore.getState().user?.id ?? null) !== person) {
            throw new Error("Uploaded, but not on this loadout: the person who gave it is no longer signed in.");
          }
          await loadoutsApi.addPhoto(loadoutId, fileId).then(() => undefined, async (error: unknown) => {
            const refused = new Error(`Uploaded, but not on this loadout. ${reasonOf(error)}`);
            if (!saveMayHaveLanded(error)) throw refused;
            const now = await readNow();
            if (now === null) throw new Error("No answer came, so this photo may or may not be on this loadout. Trying again adds it only once.");
            if (!now.photos.some((photo) => photo.fileId === fileId)) throw refused;
          });
          addToast("Photo added", "success");
        } finally {
          // The page is read once, after the last of those given together.
          if (photosAdding.current === 1) await refresh();
        }
      });
    } finally {
      photosAdding.current -= 1;
      setAdding(photosAdding.current);
    }
  };

  const writeCaption = (photoId: string, filename: string, onRecord: string, words: string): void => {
    // While a save is out, the words on record are about to change: whatever is typed is kept until it ends.
    const same = words === onRecord && !captionsOut.current.has(photoId);
    keepWords(person, "caption", photoId, same ? null
      : { words, filename, venueId, spaceId, loadoutId, loadoutName: loadout?.name ?? "", sending: captionsOut.current.get(photoId)?.words === words });
  };

  /** Closes the caption's field, unless another has been opened since or it holds words other than those just saved. */
  const closeCaption = (photoId: string, saved: string | null = null): void => {
    const kept = recallWords(person, "caption", photoId)?.words ?? null;
    if (kept === null || kept === saved) setEditingCaption((open) => (open === photoId ? null : open));
  };

  // Saves what is kept for the photo, in its turn. The words stay kept until
  // they are on record, whatever is opened, typed or left meanwhile, and are
  // marked as on their way, for this page and for one opened on it since.
  const saveCaption = async (photoId: string): Promise<void> => {
    const written = recallWords(person, "caption", photoId);
    if (written === null) { closeCaption(photoId); return; }
    const { words, filename } = written;
    if (written.sending) return;
    const save = { words };
    captionsOut.current.set(photoId, save);
    // What is kept for the photo is this save's to settle only while none has been given after it.
    const isLast = (): boolean => captionsOut.current.get(photoId) === save;
    keepWords(person, "caption", photoId, { ...written, sending: true });
    showCaptionsOut();
    setActionError(null);
    try {
      await inTurn(async () => {
        if (signedIn() !== person) throw new Error("The person who wrote it is no longer signed in.");
        // This page was left while the caption waited its turn, and it has been written again or let go since.
        if (openOn.current !== loadoutId && recallWords(person, "caption", photoId)?.words !== words) return;
        const before = shownLoadout.current?.photos.find((photo) => photo.id === photoId)?.caption ?? "";
        await loadoutsApi.updatePhoto(loadoutId, photoId, { caption: words }).then(() => undefined, async (error: unknown) => {
          if (reachedButUnread(error)) return;
          if (!saveMayHaveLanded(error)) throw error;
          const now = await readNow();
          if (now === null) throw new NobodyCanTell();
          const standing = now.photos.find((photo) => photo.id === photoId);
          const caption = standing?.caption ?? "";
          if (caption === words) return;
          throw standing === undefined || caption === before ? error : new WrittenElsewhere(caption);
        });
        await refresh({ photoId, words });
      });
      if (isLast() && recallWords(person, "caption", photoId)?.words === words) keepWords(person, "caption", photoId, null);
      closeCaption(photoId);
    } catch (error: unknown) {
      // Nobody else is shown what this person wrote.
      if (signedIn() !== person) return;
      if (error instanceof NobodyCanTell) amendWords(person, "caption", photoId, (kept) => kept.words === words ? { ...kept, unsure: true } : kept);
      setActionError(error instanceof NobodyCanTell
        ? `No answer came, so the caption “${words}” for ${filename} may or may not be saved. You can save it again.`
        : error instanceof WrittenElsewhere
          ? `No answer came about the caption “${words}” for ${filename}. It was changed elsewhere and ${error.caption === "" ? "is now blank" : `now says “${error.caption}”`}. Yours is kept here, and saving it again replaces that.`
          : `The caption “${words}” for ${filename} is not saved. ${reasonOf(error)}`);
      addToast(error instanceof NobodyCanTell || error instanceof WrittenElsewhere ? `No answer about the caption for ${filename}` : `The caption for ${filename} is not saved`, "error");
      if (error instanceof WrittenElsewhere || openOn.current !== loadoutId) void refresh();
    } finally {
      if (isLast()) {
        captionsOut.current.delete(photoId);
        amendWords(person, "caption", photoId, (kept) => (kept.words === words ? { ...kept, sending: false } : kept));
      }
      showCaptionsOut();
    }
  };

  const keptFor = (photoId: string): CaptionWords | null => captionsWritten.find(({ record }) => record === photoId)?.words ?? null;
  const writtenFor = (photoId: string): string | null => keptFor(photoId)?.words ?? null;
  /** Whether the words now in the photo's caption are being saved. */
  const isCaptionOut = (photoId: string): boolean => keptFor(photoId)?.sending === true;

  const handleDeletePhoto = async (photoId: string): Promise<void> => {
    if (busy) return;
    setBusyAction(`delete-photo:${photoId}`);
    setActionError(null);
    try {
      let said = false;
      const removed = (): void => {
        if (said) return;
        said = true;
        keepWords(person, "caption", photoId, null);
        addToast("Photo removed", "success");
        setShowDeletePhoto(null);
      };
      const inDoubt = new InDoubt("this photo", "removed. You can remove it again.", `${fileOf(photoId)} was removed from ${named}`);
      await changeAndRead(() => loadoutsApi.deletePhoto(loadoutId, photoId).then(removed, async (error: unknown) => {
        if (!isGone(error)) throw error;
        // The API answers the same for a photo that is gone and for a loadout that is, and a deleted loadout keeps its photos.
        const read = await answeredWithin(loadoutsApi.getLoadout(venueId, spaceId, loadoutId)
          .then(() => "here" as const, (failed: unknown) => (isGone(failed) ? "gone" as const : "unread" as const)), READ_LIMIT_MS);
        if (read.answered && read.value === "gone") throw error;
        if (!read.answered || read.value === "unread") throw inDoubt;
        removed();
      }), (now) => !now.photos.some((photo) => photo.id === photoId), inDoubt);
      // No clear answer came, and the loadout read again no longer has it.
      removed();
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : "Could not remove this photo from the loadout.");
      notifyFailure(error, "Failed to delete photo");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteLoadout = async (): Promise<void> => {
    if (busy) return;
    setBusyAction("delete-loadout");
    setActionError(null);
    try {
      await inTurn(() => loadoutsApi.deleteLoadout(venueId, spaceId, loadoutId).catch(async (error: unknown) => {
        if (isGone(error)) return;
        if (!saveMayHaveLanded(error)) throw error;
        // No clear answer came: it is deleted if the API no longer has it.
        const read = await answeredWithin(loadoutsApi.getLoadout(venueId, spaceId, loadoutId).then(() => false, isGone), READ_LIMIT_MS);
        if (!read.answered || !read.value) {
          throw new InDoubt("this loadout", "deleted. You can delete it again.", `${named} was deleted`);
        }
      }));
      for (const { record, words } of unsavedRecords(person, "caption")) if (words.loadoutId === loadoutId) keepWords(person, "caption", record, null);
      addToast("Loadout deleted", "success");
      onDeleted();
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : "Could not delete this loadout.");
      notifyFailure(error, "Failed to delete loadout");
    } finally {
      setBusyAction(null);
    }
  };

  /** Sends the photos' new order. */
  const saveOrder = async (orderedIds: readonly string[]): Promise<void> => {
    setBusyAction("reorder");
    setActionError(null);
    try {
      await changeAndRead(() => loadoutsApi.reorderPhotos(loadoutId, orderedIds),
        (now) => now.photos.length === orderedIds.length && now.photos.every((photo, index) => photo.id === orderedIds[index]),
        new InDoubt("the new order", "saved. You can move the photo again.", `the new photo order of ${named} was saved`));
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : "Could not save the new photo order.");
      notifyFailure(error, "Failed to reorder");
    } finally {
      setBusyAction(null);
    }
  };

  // Punch list #26: native HTML5 drag-and-drop reorder. Dragging a photo card
  // onto another card swaps their positions and persists via reorderPhotos API.
  const handleDrop = (targetId: string): void => {
    if (loadout === null || dragId === null || dragId === targetId || busy) {
      setDragId(null);
      setDragOverId(null);
      return;
    }
    const photos = [...loadout.photos];
    const fromIdx = photos.findIndex((p) => p.id === dragId);
    const toIdx = photos.findIndex((p) => p.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = photos.splice(fromIdx, 1);
    if (moved === undefined) return;
    photos.splice(toIdx, 0, moved);
    const orderedIds = photos.map((p) => p.id);
    void saveOrder(orderedIds);
    setDragId(null);
    setDragOverId(null);
  };

  // Punch list #37: move a photo up or down in the sort order, then call
  // the reorderPhotos API with the new ordered array of IDs.
  const handleMove = (photoId: string, direction: "up" | "down"): void => {
    if (loadout === null || busy) return;
    const photos = [...loadout.photos];
    const idx = photos.findIndex((p) => p.id === photoId);
    if (idx < 0) return;
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= photos.length) return;
    const swapTarget = photos[swapIdx];
    const current = photos[idx];
    if (swapTarget === undefined || current === undefined) return;
    photos[swapIdx] = current;
    photos[idx] = swapTarget;
    const orderedIds = photos.map((p) => p.id);
    void saveOrder(orderedIds);
  };

  if (loadState === "error") {
    const writtenHere = captionsWritten.filter(({ words }) => words.loadoutId === loadoutId && !words.sending);
    return (
      <div style={{ display: "grid", gap: 14, color: "#fff7e8" }}>
        <button type="button" onClick={onBack}
          style={{ ...linkButtonStyle, fontSize: 13, marginBottom: 4 }}>
          &larr; Back to loadouts
        </button>
        <section style={{ ...panelStyle, padding: 24 }} role="alert" data-testid="loadout-detail-error">
          <h2 style={{ margin: "8px 0", fontSize: 24, fontFamily: "var(--house-serif)", lineHeight: 1.2, letterSpacing: 0 }}>Loadout unavailable</h2>
          <p style={{ color: "rgba(246,241,232,0.72)", lineHeight: 1.55 }}>
            {loadErrorMessage ?? "Failed to load this reference setup pack."}
          </p>
          {writtenHere.length > 0 && (
            <div style={{ color: "rgba(246,241,232,0.88)", lineHeight: 1.55 }}>
              Captions written here and not confirmed as saved:
              <ul style={{ margin: "6px 0 10px", paddingLeft: 18, overflowWrap: "anywhere" }}>
                {writtenHere.map(({ record, words }) => <li key={record}>{`${words.filename}: “${words.words}”`}</li>)}
              </ul>
              <button type="button" style={{ ...linkButtonStyle, fontSize: 13, textDecoration: "underline" }}
                onClick={() => { for (const { record } of writtenHere) keepWords(person, "caption", record, null); }}>
                Discard these captions
              </button>
            </div>
          )}
        </section>
        <button type="button" onClick={() => { void refresh(); }}
          style={{ ...primaryButtonStyle, justifySelf: "start" }}>
          Retry
        </button>
      </div>
    );
  }
  if (loadState === "loading" || loadout === null) {
    return <ActivityStatus variant="panel" style={{ ...panelStyle, padding: 24 }}>Loading reference loadout…</ActivityStatus>;
  }

  return (
    // minmax(0, …): one long file name must not make the page wider than a phone.
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 18, color: "#fff7e8" }}>
      <button type="button" onClick={onBack}
        style={{ ...linkButtonStyle, fontSize: 13, justifySelf: "start" }}>
        &larr; Back to loadouts
      </button>

      {actionError !== null && (
        <div role="alert" data-testid="loadout-action-error" style={alertStyle}>
          {actionError}
        </div>
      )}
      {behind && (
        <div role="alert" style={alertStyle}>
          This page could not be read again, so it may not show your last change.{" "}
          <button type="button" onClick={() => { void refresh(); }} style={{ ...linkButtonStyle, fontSize: 13, textDecoration: "underline" }}>Read it again</button>
        </div>
      )}

      {/* Name */}
      <div style={{ ...panelStyle, padding: 20 }}>
        {editingName ? (
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="text"
              aria-label="Loadout name"
              value={nameValue}
              onChange={(e) => { setNameValue(e.target.value); }}
              readOnly={busyAction === "name"}
              style={{
                fontSize: 20,
                fontWeight: 700,
                border: "1px solid rgba(201, 138, 91,0.28)",
                borderRadius: 8,
                padding: "6px 10px",
                color: "#fff7e8",
                background: "rgba(255,247,232,0.08)",
              }}
              onKeyDown={(e) => { if (e.key === "Enter") void saveName(); if (e.key === "Escape") setEditingName(false); }}
            />
            <button type="button" onClick={() => { void saveName(); }}
              disabled={busy || nameValue.trim() === ""}
              style={{ ...linkButtonStyle, fontSize: 12 }}>{busyAction === "name" && <ActivityIndicator size={16} />} {busyAction === "name" ? "Saving…" : "Save"}</button>
          </div>
        ) : (
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
            <h2 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>
              {loadout.name}
            </h2>
            <button
              type="button"
              onClick={() => { setNameValue(loadout.name); setOpenedName(loadout.name); setEditingName(true); }}
              style={{
                fontSize: 12,
                color: "#68d8d2",
                background: "none",
                border: "none",
                cursor: "pointer",
                padding: 0,
                fontFamily: "inherit",
              }}
            >
              Edit name
            </button>
          </div>
        )}
        {loadout.description !== null && (
          <p style={{ fontSize: 13, color: "rgba(246,241,232,0.66)", marginTop: 4 }}>{loadout.description}</p>
        )}
      </div>

      {/* Upload */}
      <div style={{ ...panelStyle, padding: 18 }}>
        <FileUploader context="loadout" contextId={loadoutId} onUploaded={handlePhotoUploaded} />
      </div>

      {/* Photos grid */}
      {busyAction === "reorder" && <ActivityStatus>Saving photo order…</ActivityStatus>}
      {loadout.photos.length === 0 && (
        <section style={{ ...panelStyle, padding: 20, color: "rgba(246,241,232,0.72)" }}>
          Add setup photos for hallkeeper preparation.
        </section>
      )}

      {loadout.photos.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 12 }}>
          {loadout.photos.map((p, idx) => (
            <div key={p.id}
              draggable
              onDragStart={() => { setDragId(p.id); }}
              onDragEnd={() => { setDragId(null); setDragOverId(null); }}
              onDragOver={(e) => { e.preventDefault(); setDragOverId(p.id); }}
              onDragLeave={() => { setDragOverId(null); }}
              onDrop={(e) => { e.preventDefault(); handleDrop(p.id); }}
              style={{
                background: "rgba(255,247,232,0.05)", borderRadius: 8, overflow: "hidden", cursor: "grab",
                border: "1px solid rgba(201, 138, 91,0.22)",
                outline: dragOverId === p.id && dragId !== p.id ? "2px solid #68d8d2" : "none",
                outlineOffset: "-2px",
                opacity: dragId === p.id ? 0.5 : 1,
                transition: "border-color 0.15s, opacity 0.15s",
              }}>
              {/* Punch list #38: preview through the API's short-lived signed
                  URL (photos are private uploads; their bucket has no public
                  URL), and fall back to the filename when there is none or
                  the preview still fails after one fresh read. */}
              {p.readUrl !== null ? (
                brokenPhotoIds.has(p.id) ? (
                  <PreviewFallback filename={p.filename} />
                ) : (
                  <SiteImage
                    src={p.readUrl}
                    alt={p.caption ?? p.filename}
                    loading="lazy"
                    style={{ width: "100%", height: 150, objectFit: "cover", display: "block" }}
                    onError={(e) => { handlePreviewError(p.id, e.currentTarget.getAttribute("src") ?? ""); }}
                  />
                )
              ) : (
                <PreviewFallback filename={p.filename} />
              )}
              <div style={{ padding: 8 }}>
                {editingCaption === p.id ? (
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="text"
                      aria-label={`Caption for ${p.filename}`}
                      value={writtenFor(p.id) ?? p.caption ?? ""}
                      onChange={(e) => { writeCaption(p.id, p.filename, p.caption ?? "", e.target.value); }}
                      // minWidth 0 lets the field shrink inside the card
                      // instead of pushing Save out of it.
                      style={{ flex: 1, minWidth: 0, fontSize: 12, padding: 6, border: "1px solid rgba(201, 138, 91,0.28)", borderRadius: 6, color: "#fff7e8", background: "rgba(255,247,232,0.08)" }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void saveCaption(p.id);
                        if (e.key === "Escape") { keepWords(person, "caption", p.id, null); setEditingCaption(null); }
                      }}
                      // Clicking away keeps what was typed: it saves, as
                      // Enter does. Moving to this caption's Save button
                      // leaves the save to that press.
                      onBlur={(e) => {
                        if (e.relatedTarget instanceof HTMLElement && e.relatedTarget.dataset["captionSave"] === p.id) return;
                        void saveCaption(p.id);
                      }}
                    />
                    <button type="button" data-caption-save={p.id} onClick={() => { void saveCaption(p.id); }}
                      disabled={isCaptionOut(p.id)}
                      style={{ ...linkButtonStyle, fontSize: 12 }}>{isCaptionOut(p.id) && <ActivityIndicator size={16} />} {isCaptionOut(p.id) ? "Saving…" : "Save"}</button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      style={{
                        fontSize: 12,
                        color: "rgba(246,241,232,0.66)",
                        cursor: "pointer",
                        background: "none",
                        border: "none",
                        padding: 0,
                        textAlign: "left",
                        fontFamily: "inherit",
                      }}
                      onClick={() => { setEditingCaption(p.id); }}
                    >
                      {(writtenFor(p.id) ?? p.caption ?? "") === "" ? "Add caption…" : writtenFor(p.id) ?? p.caption}
                    </button>
                    {writtenFor(p.id) !== null && (
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, fontSize: 12, color: "#ffd89a" }}>
                        {isCaptionOut(p.id) ? <><ActivityIndicator size={16} /> Saving…</> : keptFor(p.id)?.unsure === true ? "May not be saved" : "Not saved yet"}
                      </div>
                    )}
                  </>
                )}
                {/* Punch list #37: move up/down buttons for reordering */}
                <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                  <button type="button" disabled={idx === 0 || busy}
                    aria-label={`Move up ${p.filename}`}
                    onClick={() => { handleMove(p.id, "up"); }}
                    style={{ fontSize: 12, color: idx === 0 ? "rgba(246,241,232,0.34)" : "#68d8d2", background: "none", border: "none", cursor: idx === 0 || busy ? "default" : "pointer", padding: 0 }}>
                    Move Up
                  </button>
                  <button type="button" disabled={idx === loadout.photos.length - 1 || busy}
                    aria-label={`Move down ${p.filename}`}
                    onClick={() => { handleMove(p.id, "down"); }}
                    style={{ fontSize: 12, color: idx === loadout.photos.length - 1 ? "rgba(246,241,232,0.34)" : "#68d8d2", background: "none", border: "none", cursor: idx === loadout.photos.length - 1 || busy ? "default" : "pointer", padding: 0 }}>
                    Move Down
                  </button>
                  {/* Held while another change saves, like Move Up and Down:
                      handleDeletePhoto drops a confirm made mid-save. */}
                  <button type="button" disabled={busy}
                    aria-label={`Remove ${p.filename}`} onClick={() => { setShowDeletePhoto(p.id); }}
                    style={{ fontSize: 12, color: "#ff8a75", background: "none", border: "none", cursor: busy ? "default" : "pointer", padding: 0, marginLeft: "auto" }}>
                    Remove
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Delete loadout */}
      <div style={{ ...panelStyle, padding: 18 }}>
        <button type="button" onClick={() => { setShowDelete(true); }}
          disabled={busy}
          style={{ padding: "8px 16px", minHeight: 40, fontSize: 13, fontWeight: 700, background: "rgba(255,91,71,0.14)", color: "#ffd2bd", border: "1px solid rgba(255,125,91,0.42)", borderRadius: 8, cursor: "pointer" }}>
          Delete Loadout
        </button>
      </div>

      {showDelete && (
        <ConfirmModal
          title="Delete Loadout"
          message={`Delete "${loadout.name}"? It stops showing among this room's loadouts. Its photos are kept, not erased.`}
          confirmLabel="Delete"
          inFlight={busyAction === "delete-loadout"}
          waitingMessage={busy && busyAction !== "delete-loadout" ? OTHER_CHANGE_SAVING : null}
          errorMessage={actionError}
          onConfirm={() => { void handleDeleteLoadout(); }}
          onCancel={() => { setShowDelete(false); }}
        />
      )}

      {showDeletePhoto !== null && (
        <ConfirmModal
          title="Remove Photo"
          message="Remove this photo from the loadout? Its file is then deleted for good, within a few days."
          confirmLabel="Remove"
          inFlight={busyAction?.startsWith("delete-photo:") === true}
          waitingMessage={busy && busyAction?.startsWith("delete-photo:") !== true ? OTHER_CHANGE_SAVING : null}
          errorMessage={actionError}
          onConfirm={() => { void handleDeletePhoto(showDeletePhoto); }}
          onCancel={() => { setShowDeletePhoto(null); }}
        />
      )}
    </div>
  );
}
