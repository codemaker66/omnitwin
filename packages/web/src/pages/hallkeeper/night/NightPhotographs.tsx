import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactElement } from "react";
import { NIGHT_ITEM_PHOTOS_MAX } from "@omnitwin/types";
import { ActivityStatus } from "../../../components/shared/Activity.js";
import { SiteImage } from "../../../components/shared/SiteImage.js";
import { useReadAddress } from "../../../hooks/use-read-address.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import type { NightPhotoKept } from "../../../lib/night-kept.js";
import { makeNightPhoto, NIGHT_PHOTO_WAIT_MS, NOT_READY_IN_TIME, type NightPhotoMade } from "../../../lib/night-photo.js";

// ---------------------------------------------------------------------------
// The photographs of a thing damaged, or of a note about the building: taken
// or chosen, shown small, and taken off again before it is added. A phone's
// own camera opens; what it took is made small on the device first.
// ---------------------------------------------------------------------------

/** An address for a picture on this device, for as long as it is shown. */
function usePictureAddress(picture: Blob | null): string | null {
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    if (picture === null) return;
    const made = URL.createObjectURL(picture);
    setAddress(made);
    return () => {
      setAddress(null);
      URL.revokeObjectURL(made);
    };
  }, [picture]);
  return address;
}

function Photograph({ photo, number, still, readUrl, onRemove }: {
  readonly photo: NightPhotoKept;
  readonly number: number;
  readonly still: boolean;
  /** Where the venue's own is read. */
  readonly readUrl: string | null;
  readonly onRemove: () => void;
}): ReactElement {
  const here = usePictureAddress(photo.picture);
  const kept = useReadAddress(readUrl);
  const address = here ?? kept.address;
  const name = `Photograph ${String(number)}`;
  return (
    <li className="night-photo">
      {address === null
        ? <span className="night-photo-name">{name}</span>
        : <SiteImage src={address} alt={name} onError={kept.failed} />}
      <button type="button" className="night-photo-remove" aria-label={`Take off ${name.toLowerCase()}`} aria-disabled={still} onClick={() => { if (!still) onRemove(); }}>Take off</button>
    </li>
  );
}

/** Said while a photograph is made small, in its form and beside a press that waits for it. */
export const MAKING_SMALL = "Making the photograph small enough to send…";

export function NightPhotographs({ photos, readUrls, making, still, problem, onChosen, onMade, onRemove }: {
  readonly photos: readonly NightPhotoKept[];
  readonly readUrls: ReadonlyMap<string, string | null>;
  /** How many are being made small now, and why not all could be taken. */
  readonly making: number;
  readonly problem: string;
  /** Its thing is on its way with these: none is added to them or taken off. */
  readonly still: boolean;
  /** So many are being made small from now, and so many were more than one thing can have. */
  readonly onChosen: (count: number, left: number) => void;
  /** One is made, or could not be: told also where the form has been put away since. */
  readonly onMade: (made: NightPhotoMade) => void;
  readonly onRemove: (id: string) => void;
}): ReactElement {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const room = NIGHT_ITEM_PHOTOS_MAX - photos.length - making;
  const full = room <= 0;
  const shut = full || still;

  const take = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const chosen = [...(event.target.files ?? [])];
    // The same picture chosen again is a choice again.
    event.target.value = "";
    if (chosen.length === 0) return;
    const taken = chosen.slice(0, Math.max(0, room));
    onChosen(taken.length, chosen.length - taken.length);
    // One after another: a phone's memory holds one large picture, not six.
    for (const picture of taken) {
      const made = await answeredWithin(makeNightPhoto(picture), NIGHT_PHOTO_WAIT_MS);
      onMade(made.answered ? made.value : { ok: false, words: NOT_READY_IN_TIME });
    }
  };

  return (
    <div className="night-photos">
      {photos.length > 0 && (
        <ul className="night-photo-list" aria-label="Photographs">
          {photos.map((photo, index) => (
            <Photograph
              key={photo.id}
              photo={photo}
              number={index + 1}
              still={still}
              readUrl={photo.fileId === null ? null : readUrls.get(photo.fileId) ?? null}
              onRemove={() => {
                onRemove(photo.id);
                // Its button goes with it: the keyboard's place stays among the photographs.
                inputRef.current?.focus();
              }}
            />
          ))}
        </ul>
      )}
      <div className="night-photo-take">
        <input
          ref={inputRef}
          id={inputId}
          className="night-sr"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          multiple
          aria-describedby={`${inputId}-most`}
          aria-disabled={shut}
          onClick={(event) => { if (shut) event.preventDefault(); }}
          onChange={(event) => { void take(event); }}
        />
        <label htmlFor={inputId} className="night-button" data-full={shut ? "true" : undefined}>{photos.length === 0 ? "Take a photograph" : "Take another"}</label>
        <span id={`${inputId}-most`} className="night-hint">
          {full ? `That is ${String(NIGHT_ITEM_PHOTOS_MAX)}, the most one thing can have.` : `Up to ${String(NIGHT_ITEM_PHOTOS_MAX)}.`}
        </span>
      </div>
      {making > 0 && <ActivityStatus>{MAKING_SMALL}</ActivityStatus>}
      <p className="night-problem" role="status">{problem}</p>
    </div>
  );
}
