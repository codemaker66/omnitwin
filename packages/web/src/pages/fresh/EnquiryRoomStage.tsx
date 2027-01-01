import { useEffect, useReducer, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Inked, useRewritten } from "./letter-ink.js";
import { ENQUIRY_ROOM_NAMES } from "./enquiry-fit.js";
import type { EnquiryPhoto } from "./enquiry-photos.js";
import { SiteImage } from "../../components/shared/SiteImage.js";

// -----------------------------------------------------------------------------
// EnquiryRoomStage — the room that answers.
//
// One picture of the hall, and over its foot the room's name and what the
// page answers. The name is always the room the answer speaks of, and no other
// room's picture stands behind it: when the answer moves to another room the
// one before it goes dark at once, and the new one's lights come up when its
// picture has arrived. If it never does, the page has the dark hall, the
// right name and the answer.
//
// The same view with other light is laid over the one before it, so that its
// lights seem to come up. Two views are never seen through each other: they are
// neither room.
// -----------------------------------------------------------------------------

/** How long a room is left to come up before the ones under it are put away. */
const LIGHTS_UP_MS = 1500;

/** How wide the picture is drawn on each layout, which is wider than its
 *  frame: the frame is tall, so the picture fills its height and is cropped at
 *  the sides (fresh.css). A phone's is drawn wider still than this says, and
 *  takes the smaller file: a size up is twice the weight for no more to see. */
const PHOTO_SIZES = "(min-width: 1200px) max(62vw, 1500px), (min-width: 760px) 940px, 150vw";

interface Pile {
  readonly photos: readonly EnquiryPhoto[];
  readonly arrived: ReadonlySet<string>;
  readonly wanted: EnquiryPhoto;
}

type PileChange =
  | { readonly type: "want"; readonly photo: EnquiryPhoto }
  | { readonly type: "arrive"; readonly id: string }
  | { readonly type: "tidy" };

function pileOf(photo: EnquiryPhoto): Pile {
  return { photos: [photo], arrived: new Set(), wanted: photo };
}

function changePile(pile: Pile, change: PileChange): Pile {
  switch (change.type) {
    case "want": {
      if (pile.wanted.id === change.photo.id) return pile;
      // One still on its way and wanted no longer is let go: it cannot take the
      // page late, and one that failed is asked for afresh the next time.
      const kept = pile.photos.filter((photo) => pile.arrived.has(photo.id));
      const has = kept.some((photo) => photo.id === change.photo.id);
      return { ...pile, wanted: change.photo, photos: has ? kept : [...kept, change.photo] };
    }
    case "arrive":
      return { ...pile, arrived: new Set([...pile.arrived, change.id]) };
    case "tidy":
      return pile.photos.length === 1 || !pile.arrived.has(pile.wanted.id)
        ? pile
        : { ...pile, photos: pile.photos.filter((photo) => photo.id === pile.wanted.id), arrived: new Set([pile.wanted.id]) };
  }
}

/** The picture on the page: the wanted one; until it has come, another of
 *  the same room; else none, and the hall is dark. */
function shownPhoto({ photos, arrived, wanted }: Pile): EnquiryPhoto | null {
  const came = photos.filter((photo) => arrived.has(photo.id));
  return came.find((photo) => photo.id === wanted.id) ?? came.filter((photo) => photo.room === wanted.room).at(-1) ?? null;
}

interface EnquiryRoomStageProps {
  readonly photo: EnquiryPhoto;
  /** Whether the picture may be asked for by now. Until then the hall is dark, with the room's name and the answer. */
  readonly mayCome?: boolean;
  /** What the page answers, over the picture's foot. */
  readonly children: ReactNode;
}

export function EnquiryRoomStage({ photo, mayCome = true, children }: EnquiryRoomStageProps): ReactElement {
  const [pile, change] = useReducer(changePile, photo, pileOf);
  // Taken up while rendering, so that the name is never drawn once over another room.
  if (pile.wanted.id !== photo.id) change({ type: "want", photo });

  const settled = pile.arrived.has(photo.id);
  useEffect(() => {
    if (!settled) return;
    const timer = window.setTimeout(() => {
      change({ type: "tidy" });
    }, LIGHTS_UP_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [settled, photo.id]);

  const { photos, arrived } = pile;
  const shown = shownPhoto(pile);
  const top = shown === null ? -1 : photos.indexOf(shown);
  const named = ENQUIRY_ROOM_NAMES[photo.room];
  const renamed = useRewritten(named);
  return (
    <div className="fr-enq-room">
      <figure className="fr-enq-photo">
        {(mayCome ? photos : []).map((each, index) => {
          const sameView = each.view === shown?.view;
          return (
            <span
              key={each.id}
              className="fr-enq-layer"
              data-up={sameView && index <= top && arrived.has(each.id)}
              // Over or under the same view it comes and goes as light does, and not through the dark.
              data-relit={sameView && photos.some((other) => other !== each && other.view === each.view && arrived.has(other.id))}
              style={{ "--fr-photo-wide": each.wide, "--fr-photo-narrow": each.narrow } as CSSProperties}
            >
              {/* The room's name is beside it, so the picture is not described
                  twice. */}
              <SiteImage
                alt=""
                loading="lazy"
                decoding="async"
                onLoad={() => {
                  change({ type: "arrive", id: each.id });
                }}
                sizes={PHOTO_SIZES}
                srcSet={each.srcSet}
                src={each.src}
              />
            </span>
          );
        })}
      </figure>
      <div className="fr-enq-words">
        <p className="fr-enq-room-name"><Inked key={named} rewritten={renamed}>{named}</Inked></p>
        {children}
      </div>
    </div>
  );
}
