import type { PictureSource } from "../components/shared/SiteImage.js";
import type { OpeningPicture } from "./picture-ahead.js";
import { roomPosterSources } from "./room-posters.js";

// ---------------------------------------------------------------------------
// The photograph of the Grand Hall that the front door opens on, in the files
// that suit the screen it is shown on (public/images/venue/front-door).
//
// - An upright phone shows the middle of it at its full height, so it gets that
//   middle and no more. The widest such screen is three by four and gives the
//   hall 62 % of its height (front-door/first-screen.css): a piece 1.21 times as
//   wide as it is high, which is how these two are cut.
// - They are AVIF, nearer to the photograph than the WebP copies beside them at
//   two thirds of their weight. A browser that cannot read it takes the <img>'s
//   own file, as before.
//
// index.html asks for the same files before the app is there, and its first
// screen holds the same <picture>. Where one of the three named another file, the
// hall would come twice: RoomsHomePage.test.tsx and front-door-first-screen.test.tsx
// hold them together.
// ---------------------------------------------------------------------------

const FILES = "/images/venue/front-door/grand-hall";
const AVIF = "image/avif";
const WHOLE_WIDTH = "100vw";

const SOURCES: readonly PictureSource[] = [
  { type: AVIF, media: "(max-width: 640px) and (max-aspect-ratio: 3/4)", srcSet: `${FILES}-upright-929.avif 2x, ${FILES}-upright-1239.avif 3x` },
  { type: AVIF, srcSet: [768, 1120, 1535].map((width) => `${FILES}-${String(width)}.avif ${String(width)}w`).join(", "), sizes: WHOLE_WIDTH },
];

export const FRONT_DOOR_PHOTO = { ...roomPosterSources("grand-hall"), sizes: WHOLE_WIDTH, sources: SOURCES } satisfies OpeningPicture;
