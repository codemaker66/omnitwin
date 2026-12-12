import type { ReactElement } from "react";
import { guestMonogram, partyTone, type PartyTone } from "../../lib/guest-list/table-ring-layout.js";

// ---------------------------------------------------------------------------
// GuestAvatar — circular guest portrait or editorial monogram medallion.
//
// When no photo is attached, the medallion renders crisp uppercase initials
// inside a warm circular crest with a subtle party-cohesion halo so every
// seated table looks finished and intentional with zero photos uploaded.
// Never uses guest text in any DOM attribute.
// ---------------------------------------------------------------------------

export type AvatarSize = "xs" | "sm" | "md" | "lg";

export interface GuestAvatarProps {
  readonly guestName: string;
  readonly party?: string;
  /** Local `blob:` URL from `useGuestPhotos`, or undefined when no photo is set. */
  readonly photoUrl?: string | undefined;
  readonly size?: AvatarSize;
  /** Decorative inside an already-labelled button or row. */
  readonly decorative?: boolean;
}

function toneToken(party: string): PartyTone {
  return partyTone(party);
}

export function GuestAvatar({
  guestName,
  party = "",
  photoUrl,
  size = "md",
  decorative = true,
}: GuestAvatarProps): ReactElement {
  const tone = toneToken(party);
  const monogram = guestMonogram(guestName);

  return (
    <span
      className="gl-avatar"
      data-size={size === "xs" ? "xs" : size === "sm" ? "sm" : size === "lg" ? "lg" : "md"}
      data-party-tone={
        tone === "forest" ? "forest"
          : tone === "copper" ? "copper"
            : tone === "sage" ? "sage"
              : tone === "slate" ? "slate"
                : tone === "heather" ? "heather"
                  : tone === "brick" ? "brick"
                    : "none"
      }
      data-has-photo={photoUrl !== undefined ? "true" : undefined}
      aria-hidden={decorative ? "true" : undefined}
    >
      {photoUrl !== undefined ? (
        <img className="gl-avatar__img" src={photoUrl} alt={decorative ? "" : guestName} decoding="async" draggable={false} />
      ) : (
        <span className="gl-avatar__monogram">{monogram}</span>
      )}
    </span>
  );
}
