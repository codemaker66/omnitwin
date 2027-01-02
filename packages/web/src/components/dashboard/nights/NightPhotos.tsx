import { useId, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import type { NightPhoto } from "@omnitwin/types";
import { useReadAddress } from "../../../hooks/use-read-address.js";
import { useEscapeToClose, useFocusTrap } from "../../../lib/use-focus-trap.js";
import { SiteImage } from "../../shared/SiteImage.js";

// ---------------------------------------------------------------------------
// The photographs of a thing on a night, small under its sentence. A press
// opens one large over the page; Escape or a press puts it away, and the
// keyboard is back on the one that was pressed.
// ---------------------------------------------------------------------------

/** What the one photograph of a thing is called. */
const ONLY = "Photograph";

function PhotoLarge({ address, name, caption, onFailed, onClose }: {
  readonly address: string | null; readonly name: string; readonly caption: string; readonly onFailed: () => void; readonly onClose: () => void;
}): ReactElement {
  const captionId = useId();
  // Takes the keyboard, and gives it back to the small one when this goes.
  const trap = useFocusTrap<HTMLDivElement>();
  useEscapeToClose(onClose);
  return createPortal(
    <div
      ref={trap}
      className="nights-large"
      data-register="forest"
      role="dialog"
      aria-modal="true"
      aria-label={name}
      aria-describedby={captionId}
      // A press anywhere puts it away: there is nothing on it but the picture.
      onClick={onClose}
      // The desk under it hears its keys too, through React: this Escape is spent here.
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        onClose();
      }}
    >
      <button type="button" className="nights-large-close" onClick={onClose}>Close</button>
      {address === null
        ? <p className="nights-large-none">This photograph cannot be shown just now.</p>
        : <SiteImage src={address} alt={name} onError={onFailed} />}
      <p id={captionId} className="nights-large-caption">{caption}</p>
    </div>,
    document.body,
  );
}

function Photo({ photo, name, caption }: { readonly photo: NightPhoto; readonly name: string; readonly caption: string }): ReactElement {
  const { address, failed } = useReadAddress(photo.readUrl);
  const [large, setLarge] = useState(false);
  return (
    <li>
      {address === null && !large
        ? <p className="nights-photo-none">{name === ONLY ? "The photograph" : name} cannot be shown just now.</p>
        : (
          <button
            type="button"
            className="nights-photo"
            aria-haspopup="dialog"
            aria-label={`Open ${name.charAt(0).toLocaleLowerCase("en-GB")}${name.slice(1)}, large`}
            onClick={() => { setLarge(true); }}
            // The keyboard comes to the large one a moment after it opens. An Escape
            // pressed before that is the picture's too, and does not put the night away.
            onKeyDown={(event) => {
              if (!large || event.key !== "Escape") return;
              event.preventDefault();
              setLarge(false);
            }}
          >
            {address !== null && <SiteImage src={address} alt="" onError={failed} />}
          </button>
        )}
      {large && <PhotoLarge address={address} name={name} caption={caption} onFailed={failed} onClose={() => { setLarge(false); }} />}
    </li>
  );
}

/** `of` is the thing in its own words. */
export function NightPhotos({ photos, of }: { readonly photos: readonly NightPhoto[]; readonly of: string }): ReactElement | null {
  if (photos.length === 0) return null;
  return (
    <ul className="nights-photos" aria-label={`Photographs of ${of}`}>
      {photos.map((photo, index) => {
        const name = photos.length === 1 ? ONLY : `Photograph ${String(index + 1)} of ${String(photos.length)}`;
        return <Photo key={photo.id} photo={photo} name={name} caption={of} />;
      })}
    </ul>
  );
}
