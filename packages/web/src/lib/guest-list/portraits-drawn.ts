// ---------------------------------------------------------------------------
// The Host & VIP guide's wait before Print: its portraits read from this
// device, drawn and decoded, for at most a few seconds. Nothing leaves the
// device; a portrait that is not drawn in time prints as its monogram.
// ---------------------------------------------------------------------------

/** At most this long a press of Print waits for the Host & VIP guide's portraits. */
export const PORTRAITS_WAIT_MS = 4000;

/** True once a portrait is decoded; false for one that cannot be, which prints as its monogram. */
async function decoded(picture: HTMLImageElement): Promise<boolean> {
  if (typeof picture.decode !== "function") return true;
  try {
    await picture.decode();
    return true;
  } catch {
    return false;
  }
}

/**
 * The portraits read from the device, drawn on the next frames and decoded, or the wait's bound,
 * whichever comes first: true when every portrait on the guide was decoded in time. Never throws.
 */
export async function portraitsDrawn(settled: () => Promise<void>): Promise<boolean> {
  const drawn = async (): Promise<boolean> => {
    await settled();
    if (typeof requestAnimationFrame === "function") {
      await new Promise<void>((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve(); }); }); });
    }
    const pictures = [...document.querySelectorAll<HTMLImageElement>(".gp-ring__img")];
    const each = await Promise.all(pictures.map(decoded));
    return each.every((drawnInTime) => drawnInTime);
  };
  let bound: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([drawn(), new Promise<boolean>((resolve) => { bound = setTimeout(() => { resolve(false); }, PORTRAITS_WAIT_MS); })]);
  } catch {
    return false;
  } finally {
    clearTimeout(bound);
  }
}
