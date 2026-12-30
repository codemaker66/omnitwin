import { type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { catalogueIcon } from "../../lib/catalogue.js";
import { railName } from "../../lib/card-defaults.js";
import { setupCardPreviewUrl } from "../../lib/setup-card-previews.js";
import { cardMainItem, cardParamsFor, describeCard, type CardId } from "../../lib/setup-cards.js";
import { useCardsStore } from "../../stores/cards-store.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import type { StoreFace } from "./store-figures.js";
import { useTooltip } from "./Tooltip.js";
import { SiteImage } from "../shared/SiteImage.js";

// ---------------------------------------------------------------------------
// A mini-card on the rail (card-dock spec §4.1–4.2): a paper mat with the
// piece's render (or its line icon), the short name, the seats or the size,
// and the "×N" pip once the room holds one. Its digit is in the tooltip, not
// on the card. Armed: raised with a copper notch, aria-pressed. Hover only
// colours it; it never opens anything.
// ---------------------------------------------------------------------------

export interface RailCardProps {
  readonly card: CardId;
  /** Its slot, 1–8: the digit that arms it. */
  readonly slot: number;
  readonly armed: boolean;
  readonly inFlight: boolean;
  /** How many of it the room holds now. */
  readonly placed: number;
  /** What the store says, for staff; null for everyone else. */
  readonly store: StoreFace | null;
  /** The rail's one Tab stop is 0; the arrows reach the rest. */
  readonly tabIndex: 0 | -1;
  readonly onPress: (card: CardId) => void;
  readonly onPointerDown: (card: CardId, event: ReactPointerEvent<HTMLButtonElement>) => void;
}

function iconSource(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function RailCard({ card, slot, armed, inFlight, placed, store, tabIndex, onPress, onPointerDown }: RailCardProps): ReactElement {
  const remembered = useCatalogueStore((state) => state.rememberedSeats);
  const inHand = useCatalogueStore((state) => (armed ? state.cardParams : null));
  const style = useCardsStore((state) => state.style);
  const params = cardParamsFor(card, {}, remembered);
  const face = params === null ? null : describeCard(params);
  const item = params === null ? undefined : cardMainItem(params);
  const name = card === "round" && face !== null ? face.name : railName(card, style);
  const meta = face === null ? "Not in the catalogue" : face.seats > 0 ? `${String(face.seats)} seats` : face.size;
  const tooltip = useTooltip({ text: [name, face?.size ?? meta, String(slot)].filter((part) => part !== "").join(" · "), side: "above" });
  // A setup card shows its look (Q-21): the one in hand while armed, so a colourway change shows; a piece card shows its piece.
  const look = inHand ?? params;
  const art = (look === null ? null : setupCardPreviewUrl(look)) ?? (item === undefined ? null : item.thumbnailUrl ?? iconSource(catalogueIcon(item)));
  if (face === null) {
    // A card that names nothing the catalogue holds stays in its slot, dimmed, and says why.
    return (
      <button {...tooltip} type="button" className="pc-railcard is-missing" tabIndex={tabIndex} aria-disabled="true" aria-label={`${name}: ${meta}`}>
        <span className="pc-railcard__mat" aria-hidden="true" />
        <span className="pc-railcard__words">
          <span className="pc-railcard__name">{name}</span>
          <span className="pc-railcard__meta">{meta}</span>
        </span>
      </button>
    );
  }
  return (
    <button
      {...tooltip}
      type="button"
      className={["pc-railcard", armed ? "is-armed" : "", inFlight ? "is-in-flight" : "", store?.refused === true ? "is-empty" : ""].filter(Boolean).join(" ")}
      tabIndex={tabIndex}
      aria-pressed={armed}
      aria-disabled={store?.refused === true ? true : undefined}
      aria-label={[name, meta, placed > 0 ? `${String(placed)} in the room` : "", store?.spoken ?? ""].filter((part) => part !== "").join(", ")}
      aria-keyshortcuts={String(slot)}
      data-card={card}
      onClick={() => { onPress(card); }}
      onPointerDown={(event) => {
        tooltip.onPointerDown(event);
        onPointerDown(card, event);
      }}
    >
      <span className="pc-railcard__art" aria-hidden="true">
        <span className="pc-railcard__mat">
          {art !== null ? <SiteImage src={art} alt="" draggable={false} /> : null}
        </span>
        {placed > 0 ? <span className="pc-railcard__pip">×{placed}</span> : null}
      </span>
      <span className="pc-railcard__words">
        <span className="pc-railcard__name">{name}</span>
        <span className="pc-railcard__meta">{meta}</span>
        {store !== null ? <span className="pc-railcard__store">{store.line}</span> : null}
      </span>
    </button>
  );
}
