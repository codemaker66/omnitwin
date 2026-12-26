// ---------------------------------------------------------------------------
// night-photo: a photograph made small enough to keep and to send.
//
// A phone's picture is several megabytes, and it says where it was taken and
// on whose phone. Here it is drawn again, the right way up and at most 2048
// pixels on its longest side, before it is kept on the device: the size of the
// picture stays legible to an office deciding what is charged for, and the
// place and the phone are left out. A browser that cannot draw it hands on the
// picture as it is, where the venue's store takes one like it; where it does
// not, the person is told so, in words.
// ---------------------------------------------------------------------------

/** The longest side a photograph of the night is kept at. */
export const NIGHT_PHOTO_SIDE_PX = 2048;
const JPEG_QUALITY = 0.85;
/** The most the venue's store takes for one picture. */
export const NIGHT_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
/** How long one is waited for while it is made. A browser can be asked for a picture and never answer, and its thing waits for it. */
export const NIGHT_PHOTO_WAIT_MS = 30_000;

export type NightPhotoMade =
  | { readonly ok: true; readonly photo: Blob }
  /** `words` say why, and what to do. */
  | { readonly ok: false; readonly words: string };

export const NOT_A_PHOTOGRAPH = "That is not a photograph this page can keep. Choose a JPEG, PNG or WebP.";
export const TOO_LARGE_A_PHOTOGRAPH = "That photograph is over 10 MB, and this browser could not make it smaller. Take it again at a smaller size.";
export const NOT_READY_IN_TIME = "That photograph was not ready after half a minute, so it was left out. Take it again, or choose another.";

/** A picture opened to be drawn: the right way up, as its own note of that says. */
interface OpenedPicture {
  readonly width: number;
  readonly height: number;
  readonly source: CanvasImageSource;
  readonly close: () => void;
}

/** What the page needs of the browser. */
export interface PhotoTools {
  readonly open: (picture: Blob) => Promise<OpenedPicture>;
  /** Drawn at that size as a JPEG, or null where the browser could not. */
  readonly draw: (picture: OpenedPicture, width: number, height: number) => Promise<Blob | null>;
}

/** A browser without createImageBitmap, or one that would not open this picture with it, may still show it. */
function openAsImage(picture: Blob): Promise<OpenedPicture> {
  const address = URL.createObjectURL(picture);
  return new Promise<OpenedPicture>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      resolve({ width: image.naturalWidth, height: image.naturalHeight, source: image, close: () => { URL.revokeObjectURL(address); } });
    };
    image.onerror = () => {
      URL.revokeObjectURL(address);
      reject(new Error("The picture could not be opened."));
    };
    image.src = address;
  });
}

const BROWSER: PhotoTools = {
  open: async (picture) => {
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(picture, { imageOrientation: "from-image" });
        return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => { bitmap.close(); } };
      } catch {
        // Tried again as a picture on a page.
      }
    }
    return openAsImage(picture);
  },
  draw: (picture, width, height) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (context === null) return Promise.resolve(null);
    // A JPEG has no clear parts: they would come out black.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(picture.source, 0, 0, width, height);
    return new Promise((resolve) => { canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY); });
  },
};

/** The size a picture is drawn at: as it is, or with its longest side at the limit. */
export function drawnSize(width: number, height: number): { readonly width: number; readonly height: number } {
  const scale = Math.min(1, NIGHT_PHOTO_SIDE_PX / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function drawnSmaller(picture: Blob, tools: PhotoTools): Promise<Blob | null> {
  let opened: OpenedPicture | null = null;
  try {
    opened = await tools.open(picture);
    if (opened.width < 1 || opened.height < 1) return null;
    const size = drawnSize(opened.width, opened.height);
    const drawn = await tools.draw(opened, size.width, size.height);
    // A browser out of memory can hand back an empty picture, or another kind.
    return drawn !== null && drawn.size > 0 && drawn.type === "image/jpeg" ? drawn : null;
  } catch {
    return null;
  } finally {
    opened?.close();
  }
}

/** What a picture is by its first bytes: its name and its stated kind can both be wrong. */
async function kindOf(picture: Blob): Promise<"image/jpeg" | "image/png" | "image/webp" | null> {
  const bytes = new Uint8Array(await picture.slice(0, 12).arrayBuffer());
  const starts = (from: number, wanted: readonly number[]): boolean => wanted.every((byte, index) => bytes[from + index] === byte);
  if (starts(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  return starts(0, [0x52, 0x49, 0x46, 0x46]) && starts(8, [0x57, 0x45, 0x42, 0x50]) ? "image/webp" : null;
}

/** One photograph as it is kept on the device and sent, or why it cannot be. Never rejects. */
export async function makeNightPhoto(picture: Blob, tools: PhotoTools = BROWSER): Promise<NightPhotoMade> {
  const smaller = await drawnSmaller(picture, tools);
  if (smaller !== null) return { ok: true, photo: smaller };
  const kind = await kindOf(picture).catch(() => null);
  if (kind === null) return { ok: false, words: NOT_A_PHOTOGRAPH };
  if (picture.size > NIGHT_PHOTO_MAX_BYTES) return { ok: false, words: TOO_LARGE_A_PHOTOGRAPH };
  return { ok: true, photo: picture.type === kind ? picture : new Blob([picture], { type: kind }) };
}
