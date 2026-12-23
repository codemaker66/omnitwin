/** A caption written for a loadout's photo and not saved yet, with where it was written. */
export interface CaptionWords {
  readonly words: string;
  readonly filename: string;
  readonly venueId: string;
  readonly spaceId: string;
  readonly loadoutId: string;
  readonly loadoutName: string;
  /** Its save got no answer, and nothing could tell what became of it. */
  readonly unsure?: true;
}
