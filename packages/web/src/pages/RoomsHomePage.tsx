import { roomPosterSources } from "../lib/room-posters.js";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Link, NavigationType, useNavigationType } from "react-router-dom";
import {
  roomCardFacts,
  roomsWithCardFacts,
  type RoomCardFacts,
} from "../data/room-card-facts.js";
import { isRoomWalkable } from "../data/room-walk-exposure.js";
import { footprint, stateLine } from "../lib/room-card-copy.js";
import { gaussianSplatsAvailable } from "../lib/splat-access.js";
import { pressedOnFirstScreen, standingFirstScreen, takeOverFirstScreen, whenLetGo } from "../lib/front-door-block.js";
import { FRONT_DOOR_PHOTO } from "../lib/front-door-photo.js";
import { useHashTarget } from "../lib/use-hash-target.js";
import { nextPageOnItsWay, nobodyIsLeaving } from "../lib/new-page.js";
import { useOneAfterAnother } from "../lib/one-after-another.js";
import type { OpeningPicture } from "../lib/picture-ahead.js";
import {
  bringPhonePictureNow, bringPlannerPageNow, bringPlannerPictureNow, PUBLIC_PLAN, usePlannerIdlePrefetch, usePlannerIntent,
  usePlannerPageAhead,
} from "../lib/planner-intent.js";
import {
  TRADES_HALL_ROOM_CAPACITIES,
  TRADES_HALL_WEDDING_PRICING,
  formatPriceGBP,
  weddingSeasonsFrom,
  type PublishedRoomSlug,
} from "@omnitwin/types";
import { FreshEnquiry } from "./fresh/FreshEnquiry.js";
import { FRESH_TOUR_ENABLED } from "./fresh/fresh-copy.js";
import {
  HOME_CAPACITY_LEDE,
  HOME_CAPACITY_NOTE,
  HOME_CAPACITY_RANGE_HEADING,
  HOME_CAPACITY_ROOM_HEADING,
  HOME_CAPACITY_TITLE,
  HOME_ENQUIRY_LEDE,
  HOME_ENQUIRY_TITLE,
  HOME_FOOT_ABOUT,
  HOME_FOOT_ENQUIRE,
  HOME_FOOT_NOTE,
  HOME_FOOT_SCAN_NOTE,
  HOME_FOOT_TWIN,
  HOME_FOOT_TWIN_HREF,
  HOME_HERO_ALT,
  HOME_HERO_LEDE,
  HOME_HERO_PLAN,
  HOME_HERO_TOUR,
  HOME_HERO_WALK,
  HOME_LEGAL_LINKS,
  HOME_META_DESCRIPTION,
  HOME_META_TITLE,
  HOME_NAV_ENQUIRE,
  HOME_NAV_LOGIN,
  HOME_NAV_PLAN,
  HOME_RATES_NOTE,
  HOME_RATES_PROVENANCE,
  HOME_RATES_TITLE,
  HOME_ROOMS_TITLE,
  HOME_ROOM_NAMES,
  HOME_SKIP_LABEL,
  HOME_VENUE,
  HOME_WORDMARK,
  capacityEnvelopes,
  envelopeLine,
  roomCapacityLine,
} from "./home-copy.js";
import { SiteImage } from "../components/shared/SiteImage.js";
import "./fresh/fresh.css";
import "./front-door/first-screen.css";
import "./front-door/walk.css";
import "./RoomsHomePage.css";

// ---------------------------------------------------------------------------
// The front door — the one public home of Trades Hall (T-616).
//
// It opens on the building's famous room, photographed by the venue, and the
// rooms beside it: a poster board, not eight players. Streaming every room at
// once would be roughly a gigabyte, so each card carries a still and the room
// itself streams only when someone picks it. Below that the page settles onto
// the ivory sheet a booking is made on: what each room holds by layout, the
// wedding rates, and the enquiry composer — the same one /fresh renders, so the
// two pages cannot drift apart.
//
// House rules this page follows: the room is the light source (chrome stays
// out of the way), numbers are instruments (the measured line and the
// capacity table are the point, not decoration), and nothing enters — cards
// resolve from soft to sharp rather than sliding or popping.
// ---------------------------------------------------------------------------

/** Rendered rail card width (see .rooms__track in RoomsHomePage.css). */
export const ROOM_CARD_SIZES = "(min-width: 1800px) 19rem, 15rem";
/** What one takes up beside another, in pixels: 15rem and the gap of 1rem. Up to 640 px wide it is 2rem less, which
 *  changes the count of none that fit on a phone held upright. */
const ROOM_CARD_MIN_PX = 256;
/** How long the posters out of sight wait for those on the screen and for the planner's picture, should one of these never be answered. */
export const POSTERS_LATE_MS = 5_000;

/** The building's signature room leads, as it does in life. */
const HERO_ROOM = "grand-hall";

function displayName(slug: string): string {
  return roomCardFacts(slug)?.displayName ?? slug;
}

// Poster resolution lives in lib/room-posters.ts (shared with the
// Command Centre's lane rails) — the same two-tier fallback as before.

interface CardProps {
  readonly slug: string;
  readonly bundle: RoomCardFacts;
  /** Something in front of its photograph is still loading: the plate waits, on its own ground. */
  readonly posterDeferred: boolean;
  /** Its photograph is here, or will not come. */
  readonly onPosterSettled: () => void;
}

/**
 * A room's plate.
 *
 * Not every scan has a poster: some rooms are whole-floor captures still being
 * aligned, and a still of one of those is a smear, not a room. Rather than show
 * that, the plate falls back to the room's own name and numbers set in type —
 * which looks deliberate and needs no per-room bookkeeping: if the poster file
 * is missing the image simply fails and the type takes over.
 */
function RoomCard({ slug, bundle, posterDeferred, onPosterSettled }: CardProps): ReactElement {
  const still = roomPosterSources(slug);
  const [posterFailed, setPosterFailed] = useState(false);
  const onPosterError = useCallback(() => { setPosterFailed(true); onPosterSettled(); }, [onPosterSettled]);
  const showType = posterFailed;
  const walkable = isRoomWalkable(slug);
  // While the founder hold stands the card says what the venue publishes
  // about the room; a room with no published figures shows no line.
  const state = gaussianSplatsAvailable() ? stateLine(bundle, walkable) : roomCapacityLine(slug);

  const face = (
    <>
      <span className={`rooms__plate${showType ? " rooms__plate--type" : ""}`}>
        {showType
          ? (
            <span className="rooms__plateType" aria-hidden="true">
              <span className="rooms__plateNumber">
                {bundle.alignmentConfidence === "confident" && walkable ? footprint(bundle) : displayName(slug)}
              </span>
            </span>
          )
          : posterDeferred ? null : (
            <SiteImage
              className="rooms__poster"
              src={still.src}
              srcSet={still.srcSet}
              // The scrolling rail keeps its columns at their 15rem minimum
              // until the viewport is wide enough for 19rem columns.
              sizes={ROOM_CARD_SIZES}
              alt={displayName(slug)}
              loading="lazy"
              decoding="async"
              width={1280}
              height={720}
              onLoad={onPosterSettled}
              onError={onPosterError}
            />
          )}
      </span>
      <span className="rooms__cardName">{displayName(slug)}</span>
      {bundle.alignmentConfidence === "confident" && walkable && <span className="rooms__measure">{footprint(bundle)}</span>}
      {state !== null && <span className="rooms__state">{state}</span>}
    </>
  );

  // A closed room is a card, not a door: same face, no link, nothing to click.
  return walkable
    ? (
      <Link className="rooms__card" to={`/room/${slug}`} data-testid={`room-card-${slug}`}>
        {face}
      </Link>
    )
    : (
      <div className="rooms__card rooms__card--closed" data-testid={`room-card-${slug}`}>
        {face}
      </div>
    );
}

/**
 * What each room holds, by layout.
 *
 * Every figure comes from trades-hall-venue-truth. The last row is each
 * layout's range across the rooms — "40 to 250" — never one number: a single
 * figure reads as the building's capacity when it is only the largest room's.
 *
 * On a phone the five columns do not fit, so each room becomes a block of its
 * own with the layout named over each figure (RoomsHomePage.css). Those
 * visible labels are aria-hidden, because the column headers already name
 * every cell; and the table states its roles outright, because a browser may
 * drop a table's semantics once CSS changes how its rows display.
 */
function CapacityTable(): ReactElement {
  const envelopes = capacityEnvelopes();
  const slugs = Object.keys(HOME_ROOM_NAMES) as readonly PublishedRoomSlug[];
  const cell = (label: string, value: string | number, key: string): ReactElement => (
    <td role="cell" key={key}>
      <span className="rooms__capacityLabel" aria-hidden="true">{label}</span>
      {value}
    </td>
  );

  return (
    <table className="rooms__capacity" role="table">
      <caption className="rooms__capacityCaption">{HOME_CAPACITY_LEDE}</caption>
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">{HOME_CAPACITY_ROOM_HEADING}</th>
          {envelopes.map((envelope) => (
            <th scope="col" role="columnheader" key={envelope.key}>{envelope.label}</th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {slugs.map((slug) => (
          <tr role="row" key={slug}>
            <th scope="row" role="rowheader">{HOME_ROOM_NAMES[slug]}</th>
            {envelopes.map((envelope) => cell(envelope.label, TRADES_HALL_ROOM_CAPACITIES[slug][envelope.key], envelope.key))}
          </tr>
        ))}
      </tbody>
      <tfoot role="rowgroup">
        <tr role="row">
          <th scope="row" role="rowheader">{HOME_CAPACITY_RANGE_HEADING}</th>
          {envelopes.map((envelope) => cell(envelope.label, envelopeLine(envelope), envelope.key))}
        </tr>
      </tfoot>
    </table>
  );
}

/** The photograph this page opens on, for a link that leads here (lib/picture-ahead.ts). */
export function frontDoorPicture(): OpeningPicture {
  return FRONT_DOOR_PHOTO;
}

/** Whether this visit has had the front door on the screen already. */
let frontDoorShown = false;

interface RoomsHomePageProps {
  /** The hall's photograph is here, or will not come. The rooms' own are asked for once what this answers has settled. */
  readonly onHeroSettled?: () => Promise<void>;
  /** Somebody has begun to go down the page. The pictures on their way are asked for once what this answers has settled. */
  readonly onGoingDown?: () => Promise<void>;
}

/**
 * The page. On a whole load its first screen is there already (index.html
 * carries it, lib/front-door-block-plugin.ts), and the page takes its place. If
 * somebody is pressing a link of it just then, the page waits for their press.
 */
export function RoomsHomePage({ onHeroSettled, onGoingDown }: RoomsHomePageProps): ReactElement | null {
  const [held, setHeld] = useState(pressedOnFirstScreen);
  useEffect(() => { if (held) whenLetGo(() => { setHeld(false); }); }, [held]);
  const wait = useCallback(() => { setHeld(true); }, []);
  return held ? null : <FrontDoor onHeld={wait} onHeroSettled={onHeroSettled} onGoingDown={onGoingDown} />;
}

function FrontDoor({ onHeld, onHeroSettled, onGoingDown }: RoomsHomePageProps & { readonly onHeld: () => void }): ReactElement {
  const page = useRef<HTMLDivElement>(null);
  const [stood] = useState(() => standingFirstScreen() !== null);
  useLayoutEffect(() => {
    if (page.current !== null && !takeOverFirstScreen(page.current)) onHeld();
  }, [onHeld]);

  const slugs = useMemo(() => roomsWithCardFacts(), []);
  const heroBundle = roomCardFacts(HERO_ROOM);
  const rest = useMemo(() => slugs.filter((slug) => slug !== HERO_ROOM), [slugs]);
  const heroWalkable = isRoomWalkable(HERO_ROOM);

  // The hero photograph is the page's largest paint, and on a phone's link
  // every byte in flight shares the line with it (X Engineering found the same
  // of scripts racing their stylesheet; T-685). The site's host hands out all
  // that it is asked for in one moment as it likes, whether anybody sees it or
  // not. So one thing is asked for after another (T-1080): the hero; the light
  // code that `onHeroSettled` brings, and with it a phone's planner page; on a
  // phone, the picture that the planner opens on, or beside that code already where
  // the line is quick; as many of the rail's posters as stand side by side on this
  // screen; once those have loaded or failed, that picture elsewhere too; and then
  // the others. Whoever moves the rail has all of them at once, behind nothing but
  // the hero. Whoever goes down the page has the code of the pages that its links
  // open first, those at the foot too (`onGoingDown`), and then those on the
  // screen and the picture beside the enquiry form, 0.4 MB on a phone.
  const heroImage = useRef<HTMLImageElement>(null);
  const [heroHere, setHeroHere] = useState(false);
  const [postersTurn, setPostersTurn] = useState(false);
  const [wentDown, setWentDown] = useState(false);
  const oneAfterAnother = useOneAfterAnother();
  const settleHero = useCallback(() => {
    bringPlannerPageNow();
    setHeroHere(true);
    const before = onHeroSettled?.();
    if (before === undefined) setPostersTurn(true);
    else oneAfterAnother(() => before, bringPhonePictureNow, nobodyIsLeaving, () => { setPostersTurn(true); });
  }, [onHeroSettled, oneAfterAnother]);
  useEffect(() => {
    const onScroll = (): void => {
      // A page that opens is put to its top (lib/new-page.tsx), and that is a scroll as well.
      if (window.scrollY <= 0) return;
      window.removeEventListener("scroll", onScroll);
      oneAfterAnother(() => onGoingDown?.(), nobodyIsLeaving, () => { setPostersTurn(true); setWentDown(true); });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    // They may have gone down before this page's code was here.
    onScroll();
    return () => { window.removeEventListener("scroll", onScroll); };
  }, [onGoingDown, oneAfterAnother]);
  // One at the least: the browser inside some apps gives its width as 0 at first.
  const [sideBySide] = useState(() => Math.min(rest.length, Math.max(1, Math.ceil(window.innerWidth / ROOM_CARD_MIN_PX))));
  const postersSettled = useRef(0);
  const [othersToo, setOthersToo] = useState(false);
  // Somebody who has pressed for another page meanwhile sees this one until that one's code is here, and has the line to it.
  const bringTheOthers = useCallback(() => { if (!nextPageOnItsWay()) setOthersToo(true); }, []);
  const onPosterSettled = useCallback(() => {
    postersSettled.current += 1;
    if (postersSettled.current === sideBySide) oneAfterAnother(bringPlannerPictureNow, bringTheOthers);
  }, [sideBySide, bringTheOthers, oneAfterAnother]);
  useEffect(() => {
    if (!postersTurn || othersToo) return;
    // Again and again: they may go back before that page has come.
    const late = window.setInterval(bringTheOthers, POSTERS_LATE_MS);
    return () => { window.clearInterval(late); };
  }, [postersTurn, othersToo, bringTheOthers]);
  // Reaching for a Plan link fetches the planner's code for the next page; on
  // a phone it also comes by itself once this page has finished, the hero
  // first (T-685). The page it runs on comes before it. Neither counts this page
  // as finished before the last of its photographs has been asked for.
  const plannerIntent = usePlannerIntent();
  usePlannerPageAhead(othersToo, true);
  usePlannerIdlePrefetch(othersToo);
  useEffect(() => {
    // A cached hero can finish before React listens for its load.
    if (heroImage.current?.complete === true) settleHero();
  }, [settleHero]);

  // #enquire arrives from the room walk, the not-found page, the legal pages
  // and the craft quiz. The browser gave up on it before this chunk existed,
  // so the page looks again.
  useHashTarget();

  // Per-route metadata. index.html carries the same two strings statically for
  // link scrapers, which never run this effect.
  useEffect(() => {
    document.title = HOME_META_TITLE;
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute("content", HOME_META_DESCRIPTION);
  }, []);

  // Resolve the page in once, as the visit begins: the house motion rule is
  // that things resolve in place rather than arriving from somewhere. Someone
  // who comes here from another page, or comes back, gets it at once: the fade
  // would hold a finished page back for half a second each time. So does whoever
  // has its first screen before them already: that must not fade a second time.
  const cameFromAPage = useNavigationType() !== NavigationType.Pop;
  const [resolved, setResolved] = useState(() => frontDoorShown || cameFromAPage || stood);
  useEffect(() => {
    frontDoorShown = true;
    const frame = requestAnimationFrame(() => { setResolved(true); });
    return () => { cancelAnimationFrame(frame); };
  }, []);

  return (
    // The Fresh paper (fresh.css) supplies the sheet's tokens and the composer's
    // grammar. It is pinned to its light theme: the page's one dark element is
    // the photographed hall, and the browser chrome takes the same ivory.
    <div
      ref={page}
      className={`rooms fr-root${resolved ? " rooms--resolved" : ""}`}
      data-theme="light"
      data-testid="rooms-home"
    >
      {/* The skip link the accessibility statement promises: first in the tab
          order, hidden until focused (global.css .vv-skip-link). */}
      <a className="vv-skip-link" href="#main-content">{HOME_SKIP_LABEL}</a>
      <header className="rooms__masthead">
        <div className="rooms__identity">
          <span className="rooms__wordmark">{HOME_WORDMARK}</span>
          <span className="rooms__venue">{HOME_VENUE}</span>
        </div>
        {/* T-616: Dashboard, Diary and Hallkeeper are gone. Each one bounced an
            anonymous visitor into a login wall, so the front door advertised
            three doors its readers cannot open. Log in takes staff to their
            workspace. */}
        <nav className="rooms__primaryNav" aria-label="Primary">
          <a className="rooms__navPlan" href={PUBLIC_PLAN} {...plannerIntent}>{HOME_NAV_PLAN}</a>
          <a href="#enquire">{HOME_NAV_ENQUIRE}</a>
          <Link className="rooms__navLogin" to="/login">{HOME_NAV_LOGIN}</Link>
        </nav>
      </header>

      {/* tabIndex -1 so the skip link moves focus here, not only the scroll:
          the next Tab then lands on the hero's first action. */}
      <main id="main-content" className="rooms__main" tabIndex={-1}>
        <div className="rooms__stage">
          <section className="rooms__hero" aria-labelledby="rooms-hero-name">
            <SiteImage
              {...FRONT_DOOR_PHOTO}
              ref={heroImage}
              className="rooms__heroPoster"
              onLoad={settleHero}
              onError={settleHero}
              alt={HOME_HERO_ALT}
              width={1280}
              height={720}
              // The page's largest paint.
              fetchPriority="high"
              // Drawn in the same frame as the words around it, as in index.html's first screen, not whenever the
              // browser likes.
              decoding="sync"
            />
            <div className="rooms__heroInk" aria-hidden="true" />
            <div className="rooms__heroText">
              <h1 className="rooms__heroName" id="rooms-hero-name">{displayName(HERO_ROOM)}</h1>
              {heroBundle !== null && heroBundle.alignmentConfidence === "confident" && heroWalkable
                && <p className="rooms__measure rooms__measure--hero">{footprint(heroBundle)}</p>}
              <p className="rooms__heroLede">{HOME_HERO_LEDE}</p>
              <div className="rooms__heroActions">
                <a className="rooms__enter rooms__enter--plan" href={PUBLIC_PLAN} {...plannerIntent}>{HOME_HERO_PLAN}</a>
                {heroWalkable
                  && <Link className="rooms__enter" to={`/room/${HERO_ROOM}`}>{HOME_HERO_WALK}</Link>}
                {!gaussianSplatsAvailable() && <Link className="rooms__enter" to="/tour">{HOME_HERO_TOUR}</Link>}
              </div>
            </div>
          </section>

          {/* Named once, on the rail a keyboard stops on, not again on its section. */}
          <section className="rooms__rail">
            <div className="rooms__railHead">
              <h2 className="rooms__railTitle" id="rooms-rail-title">{HOME_ROOMS_TITLE}</h2>
            </div>
            {/* The rail scrolls sideways where the rooms outrun the window, so a
                keyboard can reach it, and the arrow keys then scroll it. */}
            <div className="rooms__track" onScroll={() => { setOthersToo(true); }} tabIndex={0} role="group" aria-labelledby="rooms-rail-title">
              {rest.map((slug, place) => {
                const bundle = roomCardFacts(slug);
                const deferred = !heroHere || !(othersToo || (postersTurn && place < sideBySide));
                return bundle === null ? null
                  : <RoomCard key={slug} slug={slug} bundle={bundle} posterDeferred={deferred} onPosterSettled={onPosterSettled} />;
              })}
            </div>
          </section>
        </div>

        {/* ——— what each room holds ——— */}
        <section className="fr-rooms rooms__capacitySection" aria-labelledby="rooms-capacity-title">
          <div className="fr-arch" aria-hidden />
          <h2 id="rooms-capacity-title">{HOME_CAPACITY_TITLE}</h2>
          <CapacityTable />
          <p className="fr-scope">{HOME_CAPACITY_NOTE}</p>
        </section>

        {/* ——— rates: the venue's own numbers, plainly ——— */}
        <section className="fr-rates" aria-labelledby="rooms-rates-title">
          <div className="fr-arch is-flipped" aria-hidden />
          <h2 id="rooms-rates-title">{HOME_RATES_TITLE}</h2>
          <p className="fr-section-lede">{HOME_RATES_NOTE}</p>
          <div className="fr-rate-columns">
            {weddingSeasonsFrom(new Date().getFullYear()).map((season) => (
              <div className="fr-rate-card" key={season.years}>
                <h3 id={`rooms-rates-${season.years}`}>{season.years}</h3>
                <dl aria-labelledby={`rooms-rates-${season.years}`}>
                  {season.rates.map((rate) => (
                    <div className="fr-rate" key={rate.packageName}>
                      <dt>{rate.packageName}</dt>
                      <dd className="fr-price">{formatPriceGBP(rate.priceGBP)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
          <p className="fr-scope">{TRADES_HALL_WEDDING_PRICING.scope}. {HOME_RATES_PROVENANCE}</p>
        </section>

        {/* ——— the composer: the one form that reaches the venue ——— */}
        <section className="fr-enquiry" id="enquire" aria-labelledby="rooms-enquiry-title">
          <div className="fr-arch" aria-hidden />
          <h2 id="rooms-enquiry-title">{HOME_ENQUIRY_TITLE}</h2>
          <p className="fr-section-lede">{HOME_ENQUIRY_LEDE}</p>
          {/* A screen may be so tall that nobody has to go down to the form: its picture then comes behind the rooms'. */}
          <FreshEnquiry pictureMayCome={wentDown || othersToo} />
        </section>
      </main>

      <footer className="rooms__foot">
        <nav className="rooms__footLinks" aria-label="More">
          <Link to="/fresh">{HOME_FOOT_ABOUT}</Link>
          {FRESH_TOUR_ENABLED && <Link to={HOME_FOOT_TWIN_HREF}>{HOME_FOOT_TWIN}</Link>}
          <a href="#enquire">{HOME_FOOT_ENQUIRE}</a>
        </nav>
        <nav className="rooms__footLegal" aria-label="Legal">
          {HOME_LEGAL_LINKS.map((link) => (
            <Link key={link.href} to={link.href}>{link.label}</Link>
          ))}
        </nav>
        <p className="rooms__footNote">{HOME_FOOT_SCAN_NOTE}</p>
        <p className="rooms__footNote">{HOME_FOOT_NOTE}</p>
      </footer>
    </div>
  );
}
