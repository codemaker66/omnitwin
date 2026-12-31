import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import { Link } from "react-router-dom";
import {
  CAPACITY_FORMATS,
  TRADES_HALL_ROOM_CAPACITIES,
  TRADES_HALL_WEDDING_PRICING,
  formatPriceGBP,
} from "@omnitwin/types";
import {
  FRESH_ADDRESS,
  FRESH_BRAND_NAME,
  FRESH_BRAND_SMALL,
  FRESH_CONTACT_EMAIL,
  FRESH_CONTACT_PHONE_DISPLAY,
  FRESH_CONTACT_PHONE_HREF,
  FRESH_CONTACT_TITLE,
  FRESH_CONTACT_TEL_LABEL,
  FRESH_CONTACT_EMAIL_LABEL,
  FRESH_CONTACT_VISIT_LABEL,
  FRESH_CTA_DATES,
  FRESH_CTA_ROOMS,
  FRESH_CTA_TOUR,
  FRESH_TOUR_CTA,
  FRESH_TOUR_GROUND,
  FRESH_TOUR_GROUND_ALT,
  FRESH_TOUR_GROUND_SIZES,
  FRESH_TOUR_GROUND_SRCSET,
  FRESH_TOUR_HREF,
  FRESH_TOUR_ENABLED,
  FRESH_TOUR_LINE,
  FRESH_TOUR_TITLE,
  FRESH_FOOTER_NOTE,
  FRESH_LEGAL_LINKS,
  FRESH_ARMS,
  FRESH_ARMS_ALT,
  FRESH_ARMS_MARK,
  FRESH_GALLERIES_NOTE,
  FRESH_HEADLINE_AFTER,
  FRESH_HEADLINE_BEFORE,
  FRESH_HEADLINE_KINETIC,
  FRESH_HERITAGE_ART,
  FRESH_HERITAGE_ART_ALT,
  FRESH_HERITAGE_BODY,
  FRESH_HERITAGE_TITLE,
  FRESH_HERO_ALT,
  FRESH_HERO_IMAGE,
  FRESH_LEDE,
  FRESH_MAPS_HREF,
  FRESH_META_TITLE,
  FRESH_MOTTO,
  FRESH_MOTTO_ATTR,
  FRESH_RATES_NOTE,
  FRESH_RATES_TITLE,
  FRESH_ROOMS,
  FRESH_ROOMS_LEDE,
  FRESH_ROOMS_TITLE,
  FRESH_THEME_LABEL,
  FRESH_THEME_OPTIONS,
  FRESH_ENQUIRY_TITLE,
  FRESH_HERO_LADDER,
  FRESH_HERO_PORTRAIT_MEDIA,
  FRESH_HERO_PORTRAIT_SRCSET,
  FRESH_HERO_SIZES,
  FRESH_HERITAGE_LADDER,
  FRESH_HERITAGE_SIZES,
  FRESH_ROOM_SIZES,
  FRESH_DOSSIER_OPEN,
  FRESH_WALK_LEDE,
  FRESH_WALK_TITLE,
  ladderSrcSet,
  type FreshRoom,
} from "./fresh-copy.js";
import { scrollToTarget, useHashTarget } from "../../lib/use-hash-target.js";
import { nextPageOnItsWay, nobodyIsLeaving } from "../../lib/new-page.js";
import { useOneAfterAnother } from "../../lib/one-after-another.js";
import type { OpeningPicture } from "../../lib/picture-ahead.js";
import { bringPlannerPageNow, bringPlannerPictureNow, PUBLIC_PLAN, usePlannerIntent, usePlannerPageAhead } from "../../lib/planner-intent.js";
import { RoomDossier } from "./RoomDossier.js";
// The composer moved to its own module in T-616 so this page and the canonical
// home at `/` render one form rather than two copies that drift apart.
import { FreshEnquiry, type AskedRoom } from "./FreshEnquiry.js";
import { SiteImage, type PictureSource } from "../../components/shared/SiteImage.js";
import "./fresh.css";

// -----------------------------------------------------------------------------
// FreshPage — /fresh: the pictures-only prototype, 2026 grammar.
//
// Light-first and photography-forward, grounded in the building itself:
// blond sandstone paper, bottle-green ink accents (the panelled rooms),
// Robert Adam's elliptical geometry as section dividers, and one bold move —
// the word "lit" in the headline breathes on Fraunces' variable axes like a
// candle. Dark mode follows the system (dark grey, never pure black) with a
// manual override that persists. Micro-interactions are functional only;
// reveals are once-per-visit and vanish under reduced motion. No splats,
// no canvas: photographs, type, and restraint.
// -----------------------------------------------------------------------------

type FreshTheme = "auto" | "light" | "dark";
const THEME_KEY = "fresh-theme.v1";

/** How long the other photographs of the rooms wait for the first. A browser may leave it for whoever comes near it, as Safari
 *  and Firefox do on a phone held sideways, or its answer may never come. */
export const ROOMS_LATE_MS = 5_000;

function loadTheme(): FreshTheme {
  try {
    const raw = window.localStorage.getItem(THEME_KEY);
    return raw === "light" || raw === "dark" ? raw : "auto";
  } catch {
    return "auto";
  }
}

/** Reveal-on-scroll, once, honouring reduced motion by never hiding.
 *  Refs only queue nodes; the effect owns the observer's lifecycle — under
 *  StrictMode the effect teardown/setup cycle rebuilds a live observer,
 *  where a ref-created observer would die at first cleanup. */
function useRevealOnce(): (node: HTMLElement | null) => void {
  const nodesRef = useRef<Set<HTMLElement>>(new Set());
  const observerRef = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observer = new IntersectionObserver(
      (entries, obs) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('fr-revealed');
            obs.unobserve(entry.target);
          }
        }
      },
      { rootMargin: '-64px' },
    );
    observerRef.current = observer;
    for (const node of nodesRef.current) observer.observe(node);
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, []);

  return useCallback((node: HTMLElement | null) => {
    if (node === null) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    node.classList.add('fr-will-reveal');
    nodesRef.current.add(node);
    observerRef.current?.observe(node);
  }, []);
}

/** The dome aperture — the hero's frame-break.
 *
 *  The aerial photograph is top-anchored (object-position 50% 0), so on any
 *  frame wider than the photo's 3:2 the cover crop is width-determined: the
 *  dome sits at a fixed fraction of the frame's width. That makes a
 *  frame-break stable by construction. The photo's top edge is clipped down
 *  to a drawn reveal line — except over the dome, where a fanlight arc lets
 *  the skyline push up through the page. One image, one computed clip:
 *  no cutouts, no second copy, nothing that can drift.
 *
 *  Below APERTURE_MIN_ASPECT the cover crop becomes height-determined and
 *  the width math no longer holds, so the aperture stands down and the
 *  plain top-anchored crop (dome fully in frame) carries the hero. */
/** Pixel-measured from the photograph itself (region-grow over the cap's
 *  patina, 2026-07-12): the 1536×864 source holds the cap centred at
 *  x 0.554, spanning 0.066–0.127 of frame width vertically on screen.
 *  The arch is derived from those measurements — centred on the cap, a
 *  snug halo of its width, apex just clear of the tip — so the dome
 *  fills its aperture instead of drifting inside an oversized one. */
const DOME_X = 0.554; // cap centre, fraction of frame width
const DOME_TIP = 0.0664; // cap tip y, fraction of frame width
const DOME_APERTURE_R = 0.0326; // arch radius: ~1.4× the cap's half-width
const APEX_GAP = 0.007; // clearance between arch apex and cap tip
const DOME_REVEAL = DOME_TIP - APEX_GAP + DOME_APERTURE_R; // spring line
const APERTURE_CORNER = 0.07; // top-right corner sweep on the reveal line
const APERTURE_MIN_ASPECT = 1.85; // photo is 16:9 (1536×864); wider only

interface DomeApertureRefs {
  readonly frameRef: RefObject<HTMLDivElement>;
  readonly imgRef: RefObject<HTMLImageElement>;
  readonly svgRef: RefObject<SVGSVGElement>;
}

function useDomeAperture(): DomeApertureRefs {
  const frame = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const svg = useRef<SVGSVGElement>(null);

  const apply = useCallback(() => {
    const frameEl = frame.current;
    const imgEl = img.current;
    const svgEl = svg.current;
    if (!frameEl || !imgEl || !svgEl) return;
    const w = frameEl.clientWidth;
    const h = frameEl.clientHeight;
    // The aperture's dome fractions are measured on the full aerial. When
    // the art-directed portrait crop is the rendered source (narrow
    // windows), those fractions are meaningless — and the crop centres the
    // dome by design, so the aperture stands down rather than drifting.
    const portraitSource = imgEl.currentSrc.includes("portrait");
    if (w === 0 || h === 0 || portraitSource || w / h < APERTURE_MIN_ASPECT) {
      imgEl.style.clipPath = "";
      svgEl.style.display = "none";
      return;
    }
    const cx = DOME_X * w;
    const reveal = DOME_REVEAL * w;
    const r = DOME_APERTURE_R * w;
    const corner = APERTURE_CORNER * w;
    const edge = [
      `M 0 ${String(reveal)}`,
      `L ${String(cx - r)} ${String(reveal)}`,
      `A ${String(r)} ${String(r)} 0 0 1 ${String(cx + r)} ${String(reveal)}`,
      `L ${String(w - corner)} ${String(reveal)}`,
      `A ${String(corner)} ${String(corner)} 0 0 1 ${String(w)} ${String(reveal + corner)}`,
    ];
    const outline = [...edge, `L ${String(w)} ${String(h)}`, `L 0 ${String(h)}`, "Z"];
    imgEl.style.clipPath = `path("${outline.join(" ")}")`;
    svgEl.style.display = "";
    svgEl.setAttribute("viewBox", `0 0 ${String(w)} ${String(h)}`);
    svgEl.querySelector("[data-fanlight]")?.setAttribute("d", edge.join(" "));
    svgEl
      .querySelector("[data-keystone]")
      ?.setAttribute("d", `M ${String(cx)} ${String(reveal - r - 6)} v 5`);
  }, []);

  // The observer measures in the frame in which the page first shows, after
  // the browser has laid it out and before it paints, so the photograph is
  // never seen without its edge. Measuring here instead would have the page
  // laid out at once, and its typefaces asked for ahead of its pictures.
  useLayoutEffect(() => {
    // The browser can swap <picture> sources without any layout change
    // (crossing the art-direction breakpoint), so the img's load event —
    // not just the ResizeObserver — must re-run the aperture check.
    const imgEl = img.current;
    imgEl?.addEventListener("load", apply);
    const observer = new ResizeObserver(apply);
    if (frame.current) observer.observe(frame.current);
    return () => {
      observer.disconnect();
      imgEl?.removeEventListener("load", apply);
    };
  }, [apply]);

  return { frameRef: frame, imgRef: img, svgRef: svg };
}

/** The word in the headline breathes while it is in sight. Each step of it has the browser make a frame, wherever the page stands. */
function useBreathInSight(): { readonly current: HTMLElement | null } {
  const word = useRef<HTMLElement>(null);
  useEffect(() => {
    const breathing = word.current;
    if (breathing === null) return;
    const inSight = new IntersectionObserver((entries) => { breathing.toggleAttribute("data-rests", entries.at(-1)?.isIntersecting === false); });
    inSight.observe(breathing);
    return () => { inSight.disconnect(); };
  }, []);
  return word;
}

const roomCaps = (slug: keyof typeof TRADES_HALL_ROOM_CAPACITIES): string =>
  CAPACITY_FORMATS.map(
    (f) => `${f.label} ${String(TRADES_HALL_ROOM_CAPACITIES[slug][f.key])}`,
  ).join(" · ");

const HERO_PORTRAIT_SIZES = "calc(100vw - 32px)";
/** Narrow screens: the purpose-cut portrait, dome centred. */
const HERO_PORTRAIT: readonly PictureSource[] = [
  { media: FRESH_HERO_PORTRAIT_MEDIA, srcSet: FRESH_HERO_PORTRAIT_SRCSET, sizes: HERO_PORTRAIT_SIZES, width: 768, height: 864 },
];

/** The photograph this page opens on, for a link that leads here (lib/picture-ahead.ts). */
export function aboutPicture(): OpeningPicture {
  return window.matchMedia(FRESH_HERO_PORTRAIT_MEDIA).matches
    ? { srcSet: FRESH_HERO_PORTRAIT_SRCSET, sizes: HERO_PORTRAIT_SIZES }
    : { src: FRESH_HERO_IMAGE, srcSet: ladderSrcSet(FRESH_HERO_IMAGE, FRESH_HERO_LADDER), sizes: FRESH_HERO_SIZES };
}

interface FreshPageProps {
  /** This page's own photograph is here, or will not come. The rooms' are asked for once what this answers has settled. */
  readonly onHeroSettled?: () => Promise<void>;
}

export function FreshPage({ onHeroSettled }: FreshPageProps): ReactElement {
  const [theme, setTheme] = useState<FreshTheme>(() => loadTheme());
  const [dossierRoom, setDossierRoom] = useState<FreshRoom | null>(null);
  const [askedRoom, setAskedRoom] = useState<AskedRoom | null>(null);
  const reveal = useRevealOnce();
  const aperture = useDomeAperture();
  const breath = useBreathInSight();
  const plannerIntent = usePlannerIntent();
  usePlannerPageAhead(true);

  // One thing after another, as on the front door (RoomsHomePage.tsx, T-1080): the photograph at the top; the light code that
  // `onHeroSettled` brings, with a phone's planner page; the picture that the planner opens on; and then the rooms'
  // photographs, the first of them alone. The browser asks for two of those long before anybody has scrolled to them, 0.4 MB
  // on a phone, and what a press needed came behind both: on a line of 9 Mbit/s Plan took 0.8 seconds when it was pressed as
  // soon as this page stood. Whoever scrolls has all of them at once, and so has a screen that shows the first already.
  const photo = aperture.imgRef;
  const roomFlow = useRef<HTMLDivElement>(null);
  const [roomsAsked, setRoomsAsked] = useState(0);
  const allRooms = roomsAsked >= FRESH_ROOMS.length;
  const bringTheRooms = useCallback(() => { setRoomsAsked(FRESH_ROOMS.length); }, []);
  // Somebody who has pressed for another page meanwhile has the line to it.
  const bringTheOthers = useCallback(() => { if (!nextPageOnItsWay()) bringTheRooms(); }, [bringTheRooms]);
  const oneAfterAnother = useOneAfterAnother();
  const settleHero = useCallback(() => {
    bringPlannerPageNow();
    oneAfterAnother(() => onHeroSettled?.(), bringPlannerPictureNow, nobodyIsLeaving, () => {
      setRoomsAsked((asked) => Math.max(asked, 1));
    });
  }, [onHeroSettled, oneAfterAnother]);
  useEffect(() => {
    // One that the browser had kept can be here before React listens for it.
    if (photo.current?.complete === true) settleHero();
  }, [photo, settleHero]);
  useEffect(() => {
    if (allRooms) return;
    // A page that opens is put to its top (lib/new-page.tsx), and that is a scroll as well.
    const onScroll = (): void => { if (window.scrollY > 0) bringTheRooms(); };
    window.addEventListener("scroll", onScroll, { passive: true });
    // Whether the first is on the screen the browser says by itself once it has laid the page out. Asked where it stands before
    // that, also in an effect, it lays it out there and then, and wants its letters, 0.2 MB, in front of the photograph at the
    // top: that came 0.26 seconds later for it, and 1.1 on a line of 1.6 Mbit/s (29 Dec 2026).
    const seen = new IntersectionObserver((entries) => { if (entries.some(({ isIntersecting }) => isIntersecting)) bringTheRooms(); });
    if (roomFlow.current !== null) seen.observe(roomFlow.current);
    return () => {
      window.removeEventListener("scroll", onScroll);
      seen.disconnect();
    };
  }, [allRooms, bringTheRooms]);
  useEffect(() => {
    if (allRooms || roomsAsked === 0) return;
    // Again and again: they may go back before the page that they have pressed for has come.
    const late = window.setInterval(bringTheOthers, ROOMS_LATE_MS);
    return () => { window.clearInterval(late); };
  }, [allRooms, roomsAsked, bringTheOthers]);

  // A shared /fresh#enquire link resolved its hash before this chunk loaded.
  useHashTarget();

  useEffect(() => {
    document.title = FRESH_META_TITLE;
  }, []);

  /** "Ask about this room" in a room's window: the window closes, and the form
   *  takes the room and the keyboard. The address and the scroll are what the
   *  link itself would have done, had it been able to carry the room. */
  const askAboutRoom = useCallback((slug: FreshRoom["slug"]) => {
    setDossierRoom(null);
    setAskedRoom((asked) => ({ slug, request: (asked?.request ?? 0) + 1 }));
    window.history.pushState(window.history.state, "", "#enquire");
    // One frame: the window has closed by then, and the form has drawn the room.
    requestAnimationFrame(() => {
      scrollToTarget("enquire");
    });
  }, []);

  const applyTheme = useCallback((next: FreshTheme) => {
    setTheme(next);
    try {
      if (next === "auto") window.localStorage.removeItem(THEME_KEY);
      else window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // Session-only preference when storage is unavailable.
    }
  }, []);

  // On narrow screens the three-pill row gives way to one cycling button —
  // the header's prime pixels belong to the photograph, not a preference.
  const cycleTheme = useCallback(() => {
    const order: readonly FreshTheme[] = ["auto", "light", "dark"];
    const next = order[(order.indexOf(theme) + 1) % order.length] ?? "auto";
    applyTheme(next);
  }, [applyTheme, theme]);

  const themeLabel =
    FRESH_THEME_OPTIONS.find((option) => option.key === theme)?.label ?? "Auto";

  return (
    <div className="fr-root" data-theme={theme === "auto" ? undefined : theme}>
      <a className="fr-skip" href="#rooms">
        Skip to the rooms
      </a>

      <header className="fr-header">
        <p className="fr-brand">
          <SiteImage className="fr-brand-mark" src={FRESH_ARMS_MARK} alt="" width={64} height={80} />
          <span>
            <small>{FRESH_BRAND_SMALL}</small>
            <b>{FRESH_BRAND_NAME}</b>
          </span>
        </p>
        <div className="fr-header-side">
          <fieldset className="fr-theme" aria-label={FRESH_THEME_LABEL}>
            {FRESH_THEME_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                aria-pressed={theme === option.key}
                onClick={() => {
                  applyTheme(option.key);
                }}
              >
                {option.label}
              </button>
            ))}
          </fieldset>
          <button
            type="button"
            className="fr-theme-cycle"
            onClick={cycleTheme}
            aria-label={`${FRESH_THEME_LABEL}: ${themeLabel}`}
          >
            {themeLabel}
          </button>
          <a className="fr-header-cta" href="#enquire">
            {FRESH_CTA_DATES}
          </a>
        </div>
        {/* T-616: Dashboard, Diary and Hallkeeper are gone from the public nav.
            Every one of them bounced an anonymous visitor into a Clerk login
            wall, so the page advertised three doors its readers cannot open.
            "Log in" is the one way in for the people who do hold an account,
            and it takes a signed-in person straight to their workspace. */}
        <nav className="fr-primary-nav" aria-label="Primary">
          <a className="fr-primary-plan" href={PUBLIC_PLAN} {...plannerIntent}>Plan an event</a>
          <Link to="/">Rooms</Link>
          <Link className="fr-primary-login" to="/login">Log in</Link>
        </nav>
      </header>

      <main>
        {/* ——— hero: the photograph, and the breathing word ——— */}
        <section className="fr-hero" aria-labelledby="fr-headline">
          <div className="fr-hero-frame" ref={aperture.frameRef}>
            <SiteImage
              className="fr-hero-photo"
              sources={HERO_PORTRAIT}
              src={FRESH_HERO_IMAGE}
              srcSet={ladderSrcSet(FRESH_HERO_IMAGE, FRESH_HERO_LADDER)}
              sizes={FRESH_HERO_SIZES}
              alt={FRESH_HERO_ALT}
              width={1536}
              height={864}
              fetchPriority="high"
              decoding="async"
              ref={aperture.imgRef}
              onLoad={settleHero}
              onError={settleHero}
            />
            {/* The photo's drawn top edge: flat, then a fanlight over the
                real dome, then the corner sweep — with a keystone tick. */}
            <svg className="fr-hero-fanlight" aria-hidden ref={aperture.svgRef}>
              <path data-fanlight d="" />
              <path data-keystone d="" />
            </svg>
          </div>
          <div className="fr-hero-panel">
            <h1 id="fr-headline">
              <span className="fr-w">{FRESH_HEADLINE_BEFORE}</span>{" "}
              <em className="fr-kinetic" data-word={FRESH_HEADLINE_KINETIC} ref={breath}>{FRESH_HEADLINE_KINETIC}</em>{" "}
              <span className="fr-w">{FRESH_HEADLINE_AFTER}</span>
            </h1>
            <p className="fr-lede">{FRESH_LEDE}</p>
            <div className="fr-hero-actions">
              <a className="fr-cta" href="#enquire">
                {FRESH_CTA_DATES}
              </a>
              <a className="fr-cta-quiet" href="#rooms">
                {FRESH_CTA_ROOMS}
              </a>
              {FRESH_TOUR_ENABLED && (
                <Link className="fr-cta-quiet" to={FRESH_TOUR_HREF}>
                  {FRESH_CTA_TOUR}
                </Link>
              )}
            </div>
          </div>
        </section>

        {/* ——— the rooms: asymmetric, alternating, honest capacities ——— */}
        <section className="fr-rooms" id="rooms" aria-labelledby="fr-rooms-title">
          <div className="fr-arch" aria-hidden />
          <h2 id="fr-rooms-title">{FRESH_ROOMS_TITLE}</h2>
          <p className="fr-section-lede">{FRESH_ROOMS_LEDE}</p>
          <div className="fr-room-flow" ref={roomFlow}>
            {FRESH_ROOMS.map((room, index) => (
              <article
                key={room.slug}
                className={`fr-room${index % 2 === 1 ? " is-flipped" : ""}`}
                ref={reveal}
              >
                {/* Without an address it keeps its place, and shows nothing. */}
                <SiteImage
                  className={room.portrait === true ? "is-portrait" : undefined}
                  src={index < roomsAsked ? room.image : undefined}
                  srcSet={index < roomsAsked ? ladderSrcSet(room.image, room.ladder) : undefined}
                  sizes={FRESH_ROOM_SIZES}
                  alt={index < roomsAsked ? room.alt : ""}
                  onLoad={index === 0 ? bringTheOthers : undefined}
                  onError={index === 0 ? bringTheOthers : undefined}
                  loading="lazy"
                  decoding="async"
                  width={room.width}
                  height={room.height}
                  style={
                    room.focus === undefined
                      ? undefined
                      : { objectPosition: room.focus }
                  }
                />
                <div className="fr-room-words">
                  <h3>{room.name}</h3>
                  <p>{room.line}</p>
                  <p className="fr-caps" data-room-caps={room.slug}>
                    {roomCaps(room.slug)}
                  </p>
                  <button
                    type="button"
                    className="fr-room-open"
                    onClick={() => {
                      setDossierRoom(room);
                    }}
                  >
                    {FRESH_DOSSIER_OPEN}
                  </button>
                </div>
              </article>
            ))}
          </div>
          <p className="fr-galleries" ref={reveal}>
            {FRESH_GALLERIES_NOTE}
          </p>
        </section>

        {/* What exists while the 3D room is held back: the panorama tour and
            the photographs. No viewer import, canvas or capture download, and
            no mention of the 3D room. The whole section is hidden while the
            twin bundle is unpublished; see FRESH_TOUR_ENABLED. */}
        {FRESH_TOUR_ENABLED && (
        <section className="fr-walk" id="walk" aria-labelledby="fr-walk-title">
          <div className="fr-arch is-flipped" aria-hidden />
          <h2 id="fr-walk-title">{FRESH_WALK_TITLE}</h2>
          <p className="fr-section-lede">{FRESH_WALK_LEDE}</p>
          {/* The doorway to the whole building — grounded on the
              walkthrough's own dollhouse view of the hall. */}
          <aside className="fr-tour-door" ref={reveal}>
            <SiteImage
              className="fr-tour-ground"
              src={FRESH_TOUR_GROUND}
              srcSet={FRESH_TOUR_GROUND_SRCSET}
              sizes={FRESH_TOUR_GROUND_SIZES}
              alt={FRESH_TOUR_GROUND_ALT}
              loading="lazy"
              decoding="async"
              width={1800}
              height={840}
            />
            <div className="fr-tour-veil">
              <div>
                <h3>{FRESH_TOUR_TITLE}</h3>
                <p>{FRESH_TOUR_LINE}</p>
              </div>
              <Link className="fr-cta" to={FRESH_TOUR_HREF}>
                {FRESH_TOUR_CTA}
              </Link>
            </div>
          </aside>
        </section>
        )}

        {/* ——— rates: the venue's own numbers, plainly ——— */}
        <section className="fr-rates" aria-labelledby="fr-rates-title">
          <div className="fr-arch is-flipped" aria-hidden />
          <h2 id="fr-rates-title">{FRESH_RATES_TITLE}</h2>
          <p className="fr-section-lede">{FRESH_RATES_NOTE}</p>
          <div className="fr-rate-columns">
            {TRADES_HALL_WEDDING_PRICING.seasons.map((season) => (
              <div className="fr-rate-card" key={season.years} ref={reveal}>
                <h3 id={`fr-rates-${season.years}`}>{season.years}</h3>
                <dl aria-labelledby={`fr-rates-${season.years}`}>
                  {season.rates.map((rate) => (
                    <div className="fr-rate" key={rate.packageName} data-rate-row>
                      <dt>{rate.packageName}</dt>
                      <dd className="fr-price">{formatPriceGBP(rate.priceGBP)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
          <p className="fr-scope">{TRADES_HALL_WEDDING_PRICING.scope}.</p>
        </section>

        {/* ——— the enquiry composer: the page answers, then writes the email ——— */}
        <section className="fr-enquiry" id="enquire" aria-labelledby="fr-enquiry-title">
          <div className="fr-arch" aria-hidden />
          <h2 id="fr-enquiry-title">{FRESH_ENQUIRY_TITLE}</h2>
          <FreshEnquiry askedRoom={askedRoom} />
        </section>

        {/* ——— heritage: one photograph, one paragraph ——— */}
        <section className="fr-heritage" aria-labelledby="fr-heritage-title">
          <SiteImage
            className="fr-heritage-art"
            src={FRESH_HERITAGE_ART}
            srcSet={ladderSrcSet(FRESH_HERITAGE_ART, FRESH_HERITAGE_LADDER)}
            sizes={FRESH_HERITAGE_SIZES}
            alt={FRESH_HERITAGE_ART_ALT}
            loading="lazy"
            decoding="async"
            width={1448}
            height={1086}
          />
          <div className="fr-heritage-words" ref={reveal}>
            <h2 id="fr-heritage-title">{FRESH_HERITAGE_TITLE}</h2>
            <p>{FRESH_HERITAGE_BODY}</p>
          </div>
        </section>
      </main>

      <RoomDossier
        room={dossierRoom}
        onClose={() => {
          setDossierRoom(null);
        }}
        onAsk={askAboutRoom}
      />

      <footer className="fr-contact" id="contact" aria-labelledby="fr-contact-title">
        <h2 id="fr-contact-title">{FRESH_CONTACT_TITLE}</h2>
        <div className="fr-contact-grid">
          <div className="fr-contact-ways">
            <p className="fr-contact-way">
              <small>{FRESH_CONTACT_TEL_LABEL}</small>
              <a href={FRESH_CONTACT_PHONE_HREF}>{FRESH_CONTACT_PHONE_DISPLAY}</a>
            </p>
            {/* T-616: this used to be a mailto that pre-filled a message in the
                visitor's own mail app, which reached the venue but left no row
                in `enquiries` and nothing for the team to work from. The
                address stays legible for anyone who prefers to write it
                themselves; the link goes to the composer on this page. */}
            <p className="fr-contact-way">
              <small>{FRESH_CONTACT_EMAIL_LABEL}</small>
              <span className="fr-contact-address">{FRESH_CONTACT_EMAIL}</span>
              <a href="#enquire">{FRESH_CTA_DATES}</a>
            </p>
            <p className="fr-contact-way">
              <small>{FRESH_CONTACT_VISIT_LABEL}</small>
              <a href={FRESH_MAPS_HREF} target="_blank" rel="noreferrer">
                {FRESH_ADDRESS}
              </a>
            </p>
          </div>
          <div className="fr-colophon">
            <SiteImage src={FRESH_ARMS} alt={FRESH_ARMS_ALT} loading="lazy" decoding="async" width={240} height={300} />
            <p className="fr-motto">
              <em>{FRESH_MOTTO}</em>
              <span>{FRESH_MOTTO_ATTR}</span>
            </p>
          </div>
        </div>
        <nav className="fr-legal" aria-label="Legal">
          {FRESH_LEGAL_LINKS.map((link) => (
            <Link key={link.href} to={link.href}>
              {link.label}
            </Link>
          ))}
        </nav>
        <p className="fr-footer-note">{FRESH_FOOTER_NOTE}</p>
      </footer>
    </div>
  );
}

export default FreshPage;
