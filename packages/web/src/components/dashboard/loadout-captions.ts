/** A caption written for a loadout's photo and not saved yet, with where it was written. */
export interface CaptionWords {
  readonly words: string;
  readonly filename: string;
  readonly venueId: string;
  readonly spaceId: string;
  readonly loadoutId: string;
  readonly loadoutName: string;
  /** On its way to be saved: shown as that, and not sent a second time. */
  readonly sending: boolean;
  /** Its save got no answer, and nothing could tell what became of it. */
  readonly unsure?: true;
}

/** A change to a loadout that ended after its page was left: the loadout, and the caption it saved, if it was one. */
export interface LoadoutEnd {
  readonly loadoutId: string;
  readonly caption: { readonly photoId: string; readonly words: string } | null;
}
