// ---------------------------------------------------------------------------
// Accio: the Grand Assembly as a summoning.
//
// The room is empty. The hall's five windows take on a light, and out of
// that light, just inside each pane, the pieces come: each is born as a
// point in the window's light and grows to its true size as it leaves the
// reveal, so nothing ever passes through the glass. The rounds come first,
// in waves outward from the top table; each is drawn up and across the hall
// tipped toward the viewer, so it reads as a table and never as a drum, and
// then it is let go above its place and falls the last metres as a leaf
// falls, swinging and rocking, to settle without a sound. Only when a round
// has landed do its chairs come, one window stream at a time, each turning
// into its seat and setting its weight down. The candles light last, table by
// table as each is complete. The camera cranes gently down to a view of the
// whole set room and holds.
//
// Everything moves on springs (engine.ts). Spring parameters are named per
// beat below; the damping ratio is ζ = damping / (2·sqrt(stiffness)).
// ---------------------------------------------------------------------------

import { Matrix4, Vector3 } from "three";
import type { SpringConfig } from "../../lib/springs.js";
import { SPRING_PRESETS } from "../../lib/springs.js";
import {
  HALL_GLAZING,
  HALL_OPENINGS,
  HALL_WALLS,
  wallPoint,
} from "../../components/grand-hall/hall-spec.js";
import { pieceRandom, seatsFromAnchor, type AssemblyPiece, type ChoreographyGraph, type ChoreoNode } from "./choreography.js";
import {
  ASSEMBLY_TICK,
  ASSEMBLY_TICK_RATE,
  REST,
  createMotion,
  emptyPose,
  restPose,
  rests,
  tick,
  type CameraKey,
  type DirectionModel,
  type DirectionPlan,
  type PieceMotion,
  type PiecePose,
  type RevealLight,
  type Vec3,
} from "./engine.js";
import { composePieceMatrix, tiltToward } from "./pose-matrix.js";

/** A spring of natural frequency ω (rad/s) and damping ratio ζ, unit mass. */
export function springOf(omega: number, zeta: number): SpringConfig {
  return { stiffness: omega * omega, damping: 2 * zeta * omega };
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

// --- The windows -----------------------------------------------------------

/** One of the hall's windows, in the planner's frame (metres). */
export interface AccioWindow {
  readonly id: string;
  readonly arched: boolean;
  /** Centre of the glazed light along the hall. */
  readonly x: number;
  /** The glass, and the wall's face where the reveal opens into the hall. */
  readonly glassZ: number;
  readonly faceZ: number;
  /** Clear width of the opening at the wall's face. */
  readonly width: number;
  /** Bottom and top of the glazed light. */
  readonly sill: number;
  readonly top: number;
}

/** The five windows, fireplace end first. */
export function accioWindows(): readonly AccioWindow[] {
  const wall = HALL_WALLS.find((candidate) => candidate.id === "window");
  if (wall === undefined) return [];
  const windows: AccioWindow[] = [];
  for (const glazing of HALL_GLAZING) {
    const opening = HALL_OPENINGS.find((candidate) => candidate.id === glazing.opening);
    if (opening === undefined) continue;
    const glass = wallPoint(wall, glazing.centre, 0, glazing.glassDepth);
    const face = wallPoint(wall, glazing.centre, 0, 0);
    windows.push({
      id: glazing.opening,
      arched: opening.kind === "arched-window",
      x: glass[0],
      glassZ: glass[2],
      faceZ: face[2],
      width: opening.width,
      sill: glazing.sill,
      top: glazing.top,
    });
  }
  return windows.sort((a, b) => a.x - b.x);
}

// --- Springs and beats ---------------------------------------------------------

export const ACCIO_SPRINGS = {
  /** Out of the light: a piece grows from a point, critically damped (ω = 8, 99 % in 0.8 s). */
  emerge: springOf(8, 1),
  /** A round drawn across the hall, progress 0 to 1: critically damped, a strong pull that eases. */
  tableTravel: springOf(5, 1),
  /** Drawn up to where it will be let go. */
  tableRise: springOf(4, 1),
  /** Let go, it comes down: critically damped, so it lands softly. */
  tableFall: springOf(8, 1),
  /** The leaf's swing across its fall: under-damped, ζ = 0.4. */
  leafSwing: springOf(6.5, 0.4),
  /** On the floor the swing stops at once: critically damped. */
  leafRest: springOf(14, 1),
  /** A round tipped toward the viewer while aloft, and level again as it comes down. */
  tableTilt: springOf(6, 0.9),
  /** A round's slow turn in the air: critically damped. */
  tableTurn: springOf(5, 1),
  /** A chair's flight across the hall: critically damped, quick, as a thing summoned to hand. */
  chairTravel: springOf(10, 1),
  /** A chair carried at the height it crosses the hall at. */
  chairRise: springOf(6.5, 1),
  /** Set down into its place: critically damped. */
  chairDrop: springOf(14, 1),
  /** A chair turning into its place: ζ = 0.8, about 1.5 % follow-through. */
  pirouette: springOf(8.5, 0.8),
  lean: SPRING_PRESETS.furnitureLean,
  squash: SPRING_PRESETS.furnitureSquash,
  /** A window's light rising and fading: critically damped. */
  windowLight: springOf(6, 1),
} as const;

export const ACCIO_BEATS = {
  /** The first round leaves its window. */
  anchorStart: 0.35,
  /** Rounds leave in wave order this often, seconds. */
  tableCadence: 0.09,
  /** Rounds leave one window at least this far apart, seconds. */
  tableGap: 0.22,
  /** A round's chairs start this long after it lands, seconds. */
  chairAfterLanding: 0.06,
  /** And follow one another round the table this often. */
  chairStagger: 0.04,
  /** Chairs leave one window at least this far apart, seconds. */
  chairGap: 0.05,
  /** A chair does not leave a window this soon after a round has. */
  tableClear: 0.2,
  /** A table's candles start to light this long after its last chair has landed (before, if negative). */
  candlesAfter: -0.35,
  /** A window's light rises this long before its first piece and fades this long after its last. */
  lightLead: 0.4,
  lightTail: 0.1,
  /** A round is let go above its place once this much of its way across is done. */
  tableRelease: 0.85,
  /** A chair is set down once this much is done. */
  chairRelease: 0.82,
  /**
   * A large piece let out of the window's limit starts to level from this much of its way across, and is let go only
   * once it is over its place: it comes down upright beside a neighbour set end to end with it, never into its side.
   */
  straightLevel: 0.7,
  straightRelease: 0.97,
} as const;

/** Where in the window's light a piece is born: this far in front of the glass, metres. */
export const ACCIO_BIRTH_DEPTH = 0.18;
/** How small a piece is at birth. */
export const ACCIO_BIRTH_SIZE = 0.06;
/** Margin a piece keeps from the sides of a reveal while it is still inside it, metres. */
export const ACCIO_REVEAL_MARGIN = 0.08;
/** A round is tipped toward the viewer this far while it is aloft, radians (about 35°). */
const TABLE_TIP = 0.62;
/** The leaf's swing starts at this speed, metres a second... */
const SWING_KICK = 1.15;
/** ...and the round banks into its swing by this much per metre a second, radians. */
const SWING_BANK = 0.26;
/** A piece has landed once it is this close above its place, metres... */
const LANDED = 0.01;
/** ...and this much of its way across is done (a couple of centimetres left). */
const LANDED_PROGRESS = 0.997;
/** Out of the reveal square to the wall: the route's turn lies this far in front of it, metres. */
const EXIT_DEPTH = 2.2;
/** A chair comes down into its seat from outside its round: from this far out, metres. */
const SEAT_APPROACH = 1.1;
/** A piece whose place is this near the camera (along the floor)... */
const NEAR_LENS = 3;
/** ...crosses the hall at least this far below it, metres: a round, and a chair (with room to spare)... */
const UNDER_LENS = 1.6;
const UNDER_LENS_CHAIR = 1.8;
/** ...but at least this far above anything already down: a round (tipped, it reaches lower), and a chair. */
const CLEAR_ROUND = 0.4;
const CLEAR_CHAIR = 0.2;
/** Choosing a window, a metre further along the hall weighs as much as this long a wait, seconds. */
const WINDOW_DISTANCE_COST = 0.04;
/** Consecutive rounds in the waves' order leave at least this far apart, seconds. */
const WAVE_STEP = 0.03;

// --- The camera ------------------------------------------------------------------

/**
 * Landscape: from the fireplace end, 1.3 m off the door wall and a little
 * above head height, facing the windows the pieces come out of. It opens on
 * all five windows and the empty floor and turns gently down to the set
 * room: the top table near, seventeen of the eighteen rounds, four windows
 * and every chandelier in the top band (phase2/pose_search4.py,
 * pose_eval.py). Both poses lie inside the orbit's limits, so the planner
 * takes over without a jump.
 */
export const ACCIO_CAMERA_LANDSCAPE: readonly CameraKey[] = [
  { at: 0, position: [-9.85, 3.2, 3.9], target: [-4.0, 1.0, -3.0] },
  { at: 0.6, position: [-9.9, 3.3, 4.0], target: [-3.0, 0.0, -1.5] },
];

/** Portrait: down the hall's length from above the east end. */
export const ACCIO_CAMERA_PORTRAIT: readonly CameraKey[] = [
  { at: 0, position: [10.2, 5.4, 0.9], target: [-1.2, 1.0, -0.9] },
  { at: 0.6, position: [10.3, 5.0, 0.6], target: [-1.5, 0.3, -0.5] },
];

/** The camera cranes as a cascade: slow and critically damped, so it is steady. */
const CAMERA_SPRING = springOf(2.6, 1);

// --- Flights -----------------------------------------------------------------------

export interface AccioFlight {
  readonly window: AccioWindow;
  /** Where its base starts (its middle at the birth point). */
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  /** Height its base crosses the hall at before it is let go. */
  readonly cruise: number;
  /** Half its larger plan dimension, metres, for the reveal's growth limit. */
  readonly reach: number;
  /**
   * Whether the reveal's growth limit would keep it from ever coming to rest where it stands: short of its own size
   * there by REST.scale or more (set beside the window wall, along from the opening, or too large for the opening it
   * stands before). Such a piece is held to the limit only while it is in its window's opening. One the limit leaves
   * within REST.scale of its size at its place came to rest before, and flies exactly as it did.
   */
  readonly limitedAtItsPlace: boolean;
  /**
   * How far it reaches behind each of the hall's walls (HALL_WALLS in order, the room in front) where it stands
   * (stored partly in a wall), metres; most often 0. Held only for a piece the limit leaves short of its size there,
   * the one kind that is drawn clear of the walls (no piece the limit leaves alone is: it flies as it always has).
   */
  readonly restBehind: readonly number[];
  /** The route's turn in front of the window: it leaves the reveal square to the wall. */
  readonly turnX: number;
  readonly turnZ: number;
  /** Where a chair's route comes in from, outside its round (its place for other pieces). */
  readonly approachX: number;
  readonly approachZ: number;
  /** Across the camera's view of its place (unit, horizontal), and the way its swing first goes (±1). */
  readonly acrossX: number;
  readonly acrossZ: number;
  readonly swing: number;
}

function isRound(piece: AssemblyPiece): boolean {
  return piece.role !== "chair";
}

/** The piece's middle, metres above its base: what it grows and tips about. */
function pivotOf(piece: AssemblyPiece): number {
  return piece.height / 2;
}

/** Windows by distance along the hall from x, nearest first; a large piece only through one it can pass. */
function nearestWindows(windows: readonly AccioWindow[], x: number, round: boolean, reach: number): AccioWindow[] {
  const usable = windows.filter((window) => !round || window.width / 2 - ACCIO_REVEAL_MARGIN > reach * 0.55);
  return [...(usable.length > 0 ? usable : windows)].sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x) || a.x - b.x);
}

/** The largest growth a window's reveal allows a piece of this reach at (x, z). */
function revealLimit(window: AccioWindow, reach: number, x: number, z: number): number {
  if (z >= window.faceZ + reach) return 1;
  const room = window.width / 2 - ACCIO_REVEAL_MARGIN - Math.abs(x - window.x);
  return clamp(room / Math.max(0.01, reach), ACCIO_BIRTH_SIZE, 1);
}

const drawnPiece = new Matrix4();
const pointOf = new Vector3();
const atRest = emptyPose();
/** Points round a circular plan: enough that its rim between two of them bulges past them by about a millimetre on a 6 ft round. */
const RIM_POINTS = 64;

/**
 * The outline of a piece's plan, before it is turned: the corners of its rectangle, or points round its circle (a
 * round table's square box would reach past its rim by a third of its radius).
 */
export function planOutline(piece: AssemblyPiece): readonly (readonly [number, number])[] {
  if (piece.roundPlan) {
    return Array.from({ length: RIM_POINTS }, (_, index) => {
      const angle = (index / RIM_POINTS) * Math.PI * 2;
      return [Math.cos(angle) * piece.halfWidth, Math.sin(angle) * piece.halfWidth] as const;
    });
  }
  return [[-piece.halfWidth, -piece.halfDepth], [piece.halfWidth, -piece.halfDepth], [piece.halfWidth, piece.halfDepth], [-piece.halfWidth, piece.halfDepth]];
}

/** No wall reached: what a piece the limit leaves alone is held to (it is never drawn clear of the walls). */
const NOT_BEHIND: readonly number[] = HALL_WALLS.map(() => 0);

/**
 * How far behind each of the hall's walls (HALL_WALLS in order; a wall's face, the room in front) the piece as drawn
 * in this pose reaches: the deepest point of its plan's outline at its foot and its top, turned, tipped, grown and
 * squashed as drawn. 0 for a wall it is clear of. A wall's doors and windows are not told from the wall beside them.
 */
function behindTheWalls(piece: AssemblyPiece, pose: PiecePose): number[] {
  // Its half width and depth are as drawn (its scale in them), so the pose is composed at a scale of 1.
  composePieceMatrix(pose, 1, drawnPiece);
  const deepest = HALL_WALLS.map(() => 0);
  for (const [across, along] of planOutline(piece)) {
    for (const up of [0, piece.height]) {
      pointOf.set(across, up, along).applyMatrix4(drawnPiece);
      HALL_WALLS.forEach((wall, index) => {
        const depth = -((pointOf.x - wall.origin[0]) * wall.normal[0] + (pointOf.z - wall.origin[2]) * wall.normal[2]);
        if (depth > (deepest[index] ?? 0)) deepest[index] = depth;
      });
    }
  }
  return deepest;
}

/**
 * Draws a piece clear of every wall's face, along the wall's normal, wherever its swing, tip or turn would take it
 * into the plaster; as far in as it stands where it was stored, which it settles at exactly (`rest`, per wall).
 */
function keepOffTheWalls(piece: AssemblyPiece, pose: PiecePose, rest: readonly number[]): void {
  const behind = behindTheWalls(piece, pose);
  HALL_WALLS.forEach((wall, index) => {
    const into = (behind[index] ?? 0) - (rest[index] ?? 0);
    if (into <= 0) return;
    pose.x += wall.normal[0] * into;
    pose.z += wall.normal[2] * into;
  });
}

/**
 * Whether a window's reveal would keep this piece from ever coming to rest where it stands: short of its own size
 * there by REST.scale or more, as engine.rests reads a growth at rest (within REST.scale of full size, or never).
 */
function limitedThrough(window: AccioWindow, piece: AssemblyPiece): boolean {
  return 1 - revealLimit(window, piece.radius, piece.x, piece.z) >= REST.scale;
}

/** The largest growth the reveal allows at (x, z): a round squeezes through a narrow sash. */
export function accioGrowthLimit(flight: AccioFlight, x: number, z: number): number {
  return revealLimit(flight.window, flight.reach, x, z);
}

export interface AccioOptions {
  /** A portrait view frames the hall down its length. */
  readonly portrait?: boolean;
}

export interface AccioModel extends DirectionModel {
  /** A piece's flight once the plan has chosen its window (null before). */
  flight(id: string): AccioFlight | null;
  /** How many starts the last plan found no moment clear of the pieces in the air for (see AccioPlanRecord). */
  fallbacks(): number;
}

export function accioModel(options: AccioOptions = {}): AccioModel {
  const windows = accioWindows();
  const keys = options.portrait === true ? ACCIO_CAMERA_PORTRAIT : ACCIO_CAMERA_LANDSCAPE;
  const viewer: Vec3 = keys[keys.length - 1]?.position ?? [0, 3, 5];
  /** The window each piece comes through, set by the plan. */
  const sources = new Map<string, AccioWindow>();
  /** Each table's place, for its chairs' approach. */
  const tablePlaces = new Map<string, { readonly x: number; readonly z: number }>();
  const flights = new Map<string, AccioFlight>();
  /**
   * While the plan flies each piece alone through each window it might take, every piece keeps to the reveal's limit
   * as it always has: the plan then makes every choice of window and start it always made, and only the show itself
   * lets a piece out of the limit (step, below).
   */
  let planning = false;
  const record: AccioPlanRecord = { fallbacks: 0 };

  const flightFor = (piece: AssemblyPiece, seed: number): AccioFlight => {
    const window = sources.get(piece.id) ?? nearestWindows(windows, piece.x, isRound(piece), piece.radius)[0];
    if (window === undefined) throw new Error("Accio needs the hall's windows");
    const round = isRound(piece);
    const reach = piece.radius;
    // Spread over the middle of the light, clear of the curtains at its sides.
    const room = Math.max(0, window.width / 2 - ACCIO_REVEAL_MARGIN - reach * ACCIO_BIRTH_SIZE);
    const across = (pieceRandom(seed, piece.id, 4) - 0.5) * Math.min(room, window.width * 0.3) * 2;
    // Near the camera a piece crosses the hall lower, so it never passes across the lens;
    // a chair for a seat by the camera is born in the lower part of the light, so it has less to come down.
    const nearLens = Math.hypot(viewer[0] - piece.x, viewer[2] - piece.z) < NEAR_LENS;
    const band = nearLens && !round ? 0.12 : 0.36;
    const middle = window.sill + (window.top - window.sill) * (0.32 + band * pieceRandom(seed, piece.id, 5));
    const sx = window.x + across;
    const sz = window.glassZ + ACCIO_BIRTH_DEPTH;
    // A round swings across the camera's view of its place, so its bank never
    // turns its top away from the camera while its tip turns it toward it.
    const viewX = viewer[0] - piece.x;
    const viewZ = viewer[2] - piece.z;
    const view = Math.hypot(viewX, viewZ) || 1;
    // A chair is set down into its seat from outside its round, never across it.
    const table = piece.tableId === null ? undefined : tablePlaces.get(piece.tableId);
    const outX = table === undefined ? 0 : piece.x - table.x;
    const outZ = table === undefined ? 0 : piece.z - table.z;
    const out = Math.hypot(outX, outZ);
    const seated = !round && out > 1e-6;
    const crossing = round ? 2.3 + 0.45 * pieceRandom(seed, piece.id, 6) : 1.35 + 0.35 * pieceRandom(seed, piece.id, 6);
    const clear = piece.y + piece.height + (round ? CLEAR_ROUND : CLEAR_CHAIR);
    const under = viewer[1] - (round ? UNDER_LENS : UNDER_LENS_CHAIR) - pivotOf(piece);
    const cruise = nearLens ? Math.min(crossing, Math.max(clear, under)) : crossing;
    const limited = limitedThrough(window, piece);
    return {
      window,
      sx,
      sy: middle - pivotOf(piece),
      sz,
      turnX: sx,
      turnZ: window.faceZ + EXIT_DEPTH,
      approachX: seated ? piece.x + (outX / out) * SEAT_APPROACH : piece.x,
      approachZ: seated ? piece.z + (outZ / out) * SEAT_APPROACH : piece.z,
      cruise,
      reach,
      limitedAtItsPlace: limited,
      restBehind: limited ? behindTheWalls(piece, restPose(piece, atRest)) : NOT_BEHIND,
      acrossX: -viewZ / view,
      acrossZ: viewX / view,
      swing: pieceRandom(seed, piece.id, 7) < 0.5 ? -1 : 1,
    };
  };

  const model: AccioModel = {
    clipSeconds: 8,
    timing: {
      anchorStart: ACCIO_BEATS.anchorStart,
      firstWave: ACCIO_BEATS.anchorStart + ACCIO_BEATS.tableCadence,
      waveSpeed: 6,
      waveRing: 3.4,
      jitter: 0,
      chairDelay: 0.5,
      chairStagger: ACCIO_BEATS.chairStagger,
      dressingAfter: 0.5,
      dressingSpeed: 20,
    },
    seatOrder: seatsFromAnchor,
    camera: { keys, lead: CAMERA_SPRING, follow: CAMERA_SPRING },
    light: ACCIO_SPRINGS.windowLight,
    flight: (id) => flights.get(id) ?? null,
    fallbacks: () => record.fallbacks,
    plan(base, pieces) {
      for (const piece of pieces) if (piece.role === "table") tablePlaces.set(piece.id, { x: piece.x, z: piece.z });
      planning = true;
      try {
        // A piece the chosen window leaves limited at its place is flown once more as the show flies it, let out of
        // the limit, so the plan keeps the pieces flying clear of it as it really flies. It is compared as it settles
        // at its place with every piece it meets in time, so it is followed on there now, flown as the show flies it.
        const asTheShowFliesIt = (piece: AssemblyPiece): FlightPath => {
          planning = false;
          try {
            const path = flyAlone(piece, model, base);
            path.held();
            return path;
          } finally {
            planning = true;
          }
        };
        record.fallbacks = 0;
        return planAccio(base, pieces, windows, sources, model, asTheShowFliesIt, record);
      } finally {
        planning = false;
      }
    },
    init(motion, graph) {
      const { piece } = motion;
      const flight = flightFor(piece, graph.seed);
      flights.set(piece.id, flight);
      motion.px = flight.sx;
      motion.py = flight.sy;
      motion.pz = flight.sz;
      motion.alt.value = flight.sy;
      motion.altTarget = flight.cruise;
      motion.grow.value = ACCIO_BIRTH_SIZE;
      motion.phase = 0;
      if (isRound(piece)) {
        motion.pitch.value = 1;
        motion.pitchTarget = 1;
        motion.yaw.value = piece.rotationY + 0.6 * flight.swing;
      } else {
        motion.yaw.value = piece.rotationY + Math.PI * flight.swing;
      }
    },
    step(motion, dt) {
      const flight = flights.get(motion.piece.id);
      if (flight === undefined) return;
      const { piece } = motion;
      const round = isRound(piece);
      // A round or other large piece let out of the window's limit comes straight down onto its place by the wall.
      // (The plan's trials fly as before.)
      const straight = round && flight.limitedAtItsPlace && !planning;
      tick(motion.travel, 1, round ? ACCIO_SPRINGS.tableTravel : ACCIO_SPRINGS.chairTravel, dt);
      const p = clamp(motion.travel.value, 0, 1);
      const release = straight ? ACCIO_BEATS.straightRelease : round ? ACCIO_BEATS.tableRelease : ACCIO_BEATS.chairRelease;
      if (motion.phase === 0 && p >= release) {
        // Let go above its place.
        motion.phase = 1;
        motion.altTarget = piece.y;
        // Straight down has no leaf's swing, which would carry it into the wall or along it into a neighbour.
        if (round && !straight) motion.sway.velocity += SWING_KICK * flight.swing;
      }
      let altSpring: SpringConfig;
      if (motion.phase === 0) altSpring = round ? ACCIO_SPRINGS.tableRise : ACCIO_SPRINGS.chairRise;
      else altSpring = round ? ACCIO_SPRINGS.tableFall : ACCIO_SPRINGS.chairDrop;
      tick(motion.alt, motion.altTarget, altSpring, dt);
      if (round) {
        tick(motion.sway, 0, motion.landed ? ACCIO_SPRINGS.leafRest : ACCIO_SPRINGS.leafSwing, dt);
        // Tipped toward the viewer while aloft; it levels as it comes down to the floor.
        // One that comes straight down levels on its way, before it is let go.
        const falling = motion.phase === 0 ? 1 : clamp((motion.alt.value - piece.y - 0.25) / 1.1, 0, 1);
        const aloft = straight ? (p < ACCIO_BEATS.straightLevel ? 1 : 0) : falling;
        tick(motion.pitch, motion.pitchTarget * aloft, ACCIO_SPRINGS.tableTilt, dt);
        tick(motion.yaw, piece.rotationY, ACCIO_SPRINGS.tableTurn, dt);
      } else if (p > 0.15) {
        tick(motion.yaw, piece.rotationY, ACCIO_SPRINGS.pirouette, dt);
      }
      // A route through the turn in front of the window, so it leaves the
      // reveal square to the wall, then on to its place: a round's curves
      // straight there (quadratic); a chair's comes in from outside its round
      // (cubic through its approach), so it is never set down across the table.
      // One that comes straight down takes the cubic too, its approach its own
      // place: it is over its place when it is let go, not still moving along the wall.
      const q = 1 - p;
      const curved = round && !straight;
      const x = curved
        ? q * q * flight.sx + 2 * p * q * flight.turnX + p * p * piece.x + flight.acrossX * motion.sway.value
        : q * q * q * flight.sx + 3 * p * q * q * flight.turnX + 3 * p * p * q * flight.approachX + p * p * p * piece.x;
      const z = curved
        ? q * q * flight.sz + 2 * p * q * flight.turnZ + p * p * piece.z + flight.acrossZ * motion.sway.value
        : q * q * q * flight.sz + 3 * p * q * q * flight.turnZ + 3 * p * p * q * flight.approachZ + p * p * p * piece.z;
      const y = motion.alt.value;
      // The reveal's limit is for a piece in its window's opening. A piece that stands clear of it keeps to it
      // wherever it flies, as it always has. One that the limit would keep short of its own size where it stands is
      // out of its opening once its middle has come out from the wall by its own reach, or it has been let go above
      // its place: from there it grows to its size, so it comes to rest and the show ends. (The plan's own flights
      // keep to the limit throughout: see `planning`.)
      if (!planning && flight.limitedAtItsPlace && !motion.cleared
        && (motion.phase === 1 || z >= flight.window.faceZ + flight.reach)) {
        motion.cleared = true;
      }
      const limit = motion.cleared ? 1 : accioGrowthLimit(flight, x, z);
      tick(motion.grow, limit, ACCIO_SPRINGS.emerge, dt);
      // However the spring lags, never wider than the reveal it is passing.
      if (motion.grow.value > limit) motion.grow.value = limit;
      motion.vx = (x - motion.px) / dt;
      motion.vy = (y - motion.py) / dt;
      motion.vz = (z - motion.pz) / dt;
      motion.px = x;
      motion.py = y;
      motion.pz = z;
      if (!motion.landed) {
        if (!round) {
          // The top trails the pull, as anything drawn along by its base;
          // let go above its place, it rights itself as it is set down.
          const pulled = motion.phase === 0 ? 0.03 : 0;
          motion.leanTargetX = clamp(-motion.vx * pulled, -0.18, 0.18);
          motion.leanTargetZ = clamp(-motion.vz * pulled, -0.18, 0.18);
        }
        if (motion.phase === 1 && y - piece.y < LANDED && p > LANDED_PROGRESS) {
          motion.landed = true;
          motion.leanTargetX = 0;
          motion.leanTargetZ = 0;
          // It sets its weight down.
          motion.squash.velocity -= round ? 0.45 : 0.9;
        }
      }
      tick(motion.leanX, motion.leanTargetX, ACCIO_SPRINGS.lean, dt);
      tick(motion.leanZ, motion.leanTargetZ, ACCIO_SPRINGS.lean, dt);
      tick(motion.squash, 0, ACCIO_SPRINGS.squash, dt);
    },
    pose(motion, out) {
      const { piece } = motion;
      const flight = flights.get(piece.id);
      out.x = motion.px;
      out.y = motion.py;
      out.z = motion.pz;
      out.yaw = motion.yaw.value;
      out.leanX = motion.leanX.value;
      out.leanZ = motion.leanZ.value;
      out.pivot = pivotOf(piece);
      out.grow = clamp(motion.grow.value, 0, 1.02);
      out.squash = motion.squash.value;
      if (flight !== undefined && isRound(piece)) {
        // Tipped toward the viewer from wherever it is (it may come through
        // a window far from its place), and banked into its swing like a leaf.
        const tip = clamp(motion.pitch.value, -0.2, 1.2);
        const toward = tiltToward(viewer[0] - motion.px, viewer[2] - motion.pz, TABLE_TIP);
        const bank = tiltToward(flight.acrossX, flight.acrossZ, motion.sway.velocity * SWING_BANK);
        out.tiltX = toward.x * tip + bank.x;
        out.tiltZ = toward.z * tip + bank.z;
      }
      // Its contact shadow gathers as it comes down, wide and faint at first.
      const above = Math.max(0, motion.py - piece.y);
      out.shadow = clamp(1 - above / 1.1, 0, 1) ** 2 * clamp(motion.grow.value, 0, 1);
      out.shadowSpread = 1 + above * 0.5;
      // Out of its opening at its own size, a piece that stands by the window wall (or in a corner of it, by an end
      // wall too) comes down onto its place in front of the walls: as it swings, tips and turns it is drawn clear of
      // each wall's face, never into the plaster. At its place it stands clear already, so this is nothing there.
      // A piece stored partly in a wall may reach as far in as it stands, so it settles exactly where it was placed.
      if (motion.cleared && flight !== undefined) keepOffTheWalls(piece, out, flight.restBehind);
    },
    settled(motion) {
      const { piece } = motion;
      if (!motion.landed || !rests(motion.travel, 1, REST.metres / 12)) return false;
      if (!rests(motion.alt, piece.y, REST.metres) || !rests(motion.grow, 1, REST.scale)) return false;
      if (!rests(motion.leanX, 0, REST.radians) || !rests(motion.leanZ, 0, REST.radians) || !rests(motion.squash, 0, REST.scale)) return false;
      if (!rests(motion.yaw, piece.rotationY, REST.radians)) return false;
      if (isRound(piece)) return rests(motion.sway, 0, REST.metres) && rests(motion.pitch, 0, REST.radians / TABLE_TIP);
      return true;
    },
  };
  return model;
}

// --- The plan -------------------------------------------------------------------------

/** A flight sampled every SAMPLE_TICKS ticks from its start until it lands. */
const SAMPLE_TICKS = 2;
const SAMPLE_SECONDS = SAMPLE_TICKS * ASSEMBLY_TICK;
/** Clear air kept between two pieces in flight, metres. */
const AIR_GAP = 0.03;
/**
 * A start is put back in these steps until its flight is clear of the pieces already flying: at most this far among
 * pieces never let out of the window's limit; where one let out is concerned, as far as the end of the last flight
 * already scheduled if it takes that (see `clearStart`).
 */
const CLEAR_STEP = 0.02;
const CLEAR_LIMIT = 1.5;
/**
 * How long a piece that has just landed may still move at its place, seconds: a round's leaf swing, stopped by
 * ACCIO_SPRINGS.leafRest, coming to rest from the furthest it swings (a little over 0.1 m) to REST.metres. The plan
 * follows each flight on at its place for this long after it lands (see `flyAlone`), and wherever either piece of a
 * pair is let out of the window's limit, keeps each clear of the other until then.
 */
const SETTLING_SECONDS = (() => {
  const swing = { value: 0.12, velocity: 0 };
  let ticks = 0;
  while (!rests(swing, 0, REST.metres) && ticks < ASSEMBLY_TICK_RATE * 5) {
    tick(swing, 0, ACCIO_SPRINGS.leafRest, ASSEMBLY_TICK);
    ticks += 1;
  }
  return ticks * ASSEMBLY_TICK;
})();
/** SETTLING_SECONDS in the plan's samples. */
const SETTLING_SAMPLES = Math.round(SETTLING_SECONDS / SAMPLE_SECONDS);

/** The space a flight sweeps: min x, y, z, then max x, y, z. */
type Box = readonly [number, number, number, number, number, number];

/** What two flights are compared by: their samples, and the space they sweep. */
interface Flown {
  /** Per sample: its middle (x, y, z), then how far it reaches across and up from its middle, swept to its neighbours. */
  readonly samples: Float64Array;
  /** The space the whole flight sweeps, reach included. */
  readonly bounds: Box;
}

interface FlightPath extends Flown {
  /** Samples in the air, until it lands. */
  readonly count: number;
  /** Seconds from its start until it lands. */
  readonly landing: number;
  /** Samples after those, at its place while it settles there (SETTLING_SAMPLES once it has landed, else 0). */
  readonly tail: number;
  /**
   * The whole flight: in the air, then followed on at its place for `tail` samples. Flown the first time it is asked
   * for and kept; only a flight compared with one let out of the window's limit is ever asked for it, and then only
   * where the two meet in time (see `clashes`). It steps the model's piece again, so it is asked for while the model
   * holds the flight it was flown with and in the mode it was flown in (`planning`): a trial flight is compared as
   * soon as it is flown, a flight kept is the chosen window's, and a flight let out is followed on where it is flown.
   */
  readonly held: () => Flown;
}

/** Sweeps samples `from` to `to` (not included) of `values` into `samples`, each by half the way to its neighbours between `first` and `last`, and widens `box`. */
function sweepSamples(
  values: readonly number[], samples: Float64Array, box: [number, number, number, number, number, number],
  from: number, to: number, first: number, last: number,
): void {
  for (let index = from; index < to; index++) {
    let sweep = 0;
    for (const next of [index - 1, index + 1]) {
      if (next < first || next > last) continue;
      const a = index * 5;
      const b = next * 5;
      sweep = Math.max(sweep, Math.hypot((values[a] ?? 0) - (values[b] ?? 0), (values[a + 1] ?? 0) - (values[b + 1] ?? 0), (values[a + 2] ?? 0) - (values[b + 2] ?? 0)) / 2);
    }
    const at = index * 5;
    samples[at + 3] = (values[at + 3] ?? 0) + sweep;
    samples[at + 4] = (values[at + 4] ?? 0) + sweep;
    box[0] = Math.min(box[0], (samples[at] ?? 0) - (samples[at + 3] ?? 0));
    box[1] = Math.min(box[1], (samples[at + 1] ?? 0) - (samples[at + 4] ?? 0));
    box[2] = Math.min(box[2], (samples[at + 2] ?? 0) - (samples[at + 3] ?? 0));
    box[3] = Math.max(box[3], (samples[at] ?? 0) + (samples[at + 3] ?? 0));
    box[4] = Math.max(box[4], (samples[at + 1] ?? 0) + (samples[at + 4] ?? 0));
    box[5] = Math.max(box[5], (samples[at + 2] ?? 0) + (samples[at + 3] ?? 0));
  }
}

/**
 * Flies a piece alone on its own springs: where it is while in the air, and when it lands; and, if asked
 * (`FlightPath.held`), on at its place on the same beat while it settles there.
 */
function flyAlone(piece: AssemblyPiece, model: DirectionModel, graph: ChoreographyGraph): FlightPath {
  const motion: PieceMotion = createMotion(piece, 0);
  model.init(motion, graph);
  motion.started = true;
  const pose = emptyPose();
  const values: number[] = [];
  const sample = (): void => {
    model.pose(motion, pose);
    // A tipped piece reaches further up and less across.
    const tilt = Math.min(Math.hypot(pose.tiltX, pose.tiltZ), Math.PI / 2);
    const across = piece.radius * pose.grow;
    const up = (piece.height / 2) * pose.grow;
    const reach = across * Math.cos(tilt) + up * Math.sin(tilt);
    const rise = up * Math.cos(tilt) + across * Math.sin(tilt);
    const middle = pose.y + pose.pivot;
    values.push(pose.x, middle, pose.z, reach, rise);
  };
  let ticks = 0;
  while (ticks < 20 * 240) {
    ticks += 1;
    motion.elapsed += ASSEMBLY_TICK;
    model.step(motion, ASSEMBLY_TICK);
    if (motion.landed) break;
    if (ticks % SAMPLE_TICKS !== 0) continue;
    sample();
  }
  // Each sample stands for the time to its neighbours: it is swept by half the way to each. One in the air is swept
  // only to those in the air.
  const count = values.length / 5;
  const samples = Float64Array.from(values);
  const bounds: [number, number, number, number, number, number] = [
    Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY,
  ];
  sweepSamples(values, samples, bounds, 0, count, 0, count - 1);
  const landed = motion.landed;
  let whole: Flown | null = null;
  const held = (): Flown => {
    if (whole !== null) return whole;
    if (!landed) {
      whole = { samples, bounds };
      return whole;
    }
    // Sample `count + k` is taken (count + k + 1) samples after its start, as the ones before it.
    let at = ticks;
    while (values.length / 5 < count + SETTLING_SAMPLES) {
      if (at % SAMPLE_TICKS === 0) sample();
      at += 1;
      motion.elapsed += ASSEMBLY_TICK;
      model.step(motion, ASSEMBLY_TICK);
    }
    // One settling is swept to those settling and to the last in the air; those in the air stay as they were.
    const total = values.length / 5;
    const all = Float64Array.from(values);
    all.set(samples);
    const box: [number, number, number, number, number, number] = [...bounds];
    sweepSamples(values, all, box, count, total, count - 1, total - 1);
    whole = { samples: all, bounds: box };
    return whole;
  };
  return { samples, count, landing: ticks * ASSEMBLY_TICK, bounds, tail: landed ? SETTLING_SAMPLES : 0, held };
}

interface Scheduled {
  readonly start: number;
  readonly path: FlightPath;
  /** Let out of the window's limit: it and any piece near it are kept clear of each other while they settle too. */
  readonly letOut: boolean;
}

/**
 * Whether a flight started at `start` meets any piece already flying (as upright cylinders, tipped). Where either
 * piece of a pair is let out of the window's limit (`letOut` for this flight), each is followed on at its place while
 * it settles there after it lands, so neither comes down beside the other while the other still moves; between two
 * pieces never let out, the flights alone, as they always were. A settling tail is flown only for a pair that is
 * compared with it, and only once the two meet in time.
 */
function clashes(path: FlightPath, start: number, flying: readonly Scheduled[], letOut: boolean): boolean {
  for (const other of flying) {
    const held = letOut || other.letOut;
    const mineCount = path.count + (held ? path.tail : 0);
    const theirCount = other.path.count + (held ? other.path.tail : 0);
    const end = start + mineCount * SAMPLE_SECONDS;
    if (other.start >= end || other.start + theirCount * SAMPLE_SECONDS <= start) continue;
    const own: Flown = held ? path.held() : path;
    const theirs: Flown = held ? other.path.held() : other.path;
    if (own.bounds[0] > theirs.bounds[3] + AIR_GAP || theirs.bounds[0] > own.bounds[3] + AIR_GAP) continue;
    if (own.bounds[1] > theirs.bounds[4] + AIR_GAP || theirs.bounds[1] > own.bounds[4] + AIR_GAP) continue;
    if (own.bounds[2] > theirs.bounds[5] + AIR_GAP || theirs.bounds[2] > own.bounds[5] + AIR_GAP) continue;
    const mine = own.samples;
    const them = theirs.samples;
    for (let i = 0; i < mineCount; i++) {
      // Sample i is taken (i + 1) samples after its start.
      const j = Math.round((start + (i + 1) * SAMPLE_SECONDS - other.start) / SAMPLE_SECONDS) - 1;
      if (j < 0) continue;
      if (j >= theirCount) break;
      const a = i * 5;
      const b = j * 5;
      const apart = Math.hypot((mine[a] ?? 0) - (them[b] ?? 0), (mine[a + 2] ?? 0) - (them[b + 2] ?? 0));
      if (apart >= (mine[a + 3] ?? 0) + (them[b + 3] ?? 0) + AIR_GAP) continue;
      if (Math.abs((mine[a + 1] ?? 0) - (them[b + 1] ?? 0)) < (mine[a + 4] ?? 0) + (them[b + 4] ?? 0) + AIR_GAP) return true;
    }
  }
  return false;
}

/**
 * The first start from `earliest`, in CLEAR_STEP steps, at which the flight meets no piece already flying, and whether
 * one was found. Among pieces never let out of the window's limit the search stops at CLEAR_LIMIT and the flight then
 * plays at its earliest, as it always has. Where a piece let out is concerned it goes on until the start is clear.
 * That ends, at the latest, with the first step past the end of the last flight already scheduled (followed on while
 * it settles, as far as it is compared): from there no flight is in the air or settling to meet, so a start there is
 * clear. The search is bounded by that, at most (end - earliest) / CLEAR_STEP + 2 starts tried; and should it ever
 * run out, the piece starts once everything scheduled has come to rest, which meets nothing either.
 */
function clearStart(path: FlightPath, earliest: number, flying: readonly Scheduled[], letOut = false): { readonly start: number; readonly clear: boolean } {
  if (!letOut && !flying.some((other) => other.letOut)) {
    for (let delay = 0; delay <= CLEAR_LIMIT + 1e-9; delay += CLEAR_STEP) {
      if (!clashes(path, earliest + delay, flying, false)) return { start: earliest + delay, clear: true };
    }
    return { start: earliest, clear: false };
  }
  let over = earliest;
  for (const other of flying) {
    over = Math.max(over, other.start + (other.path.count + (letOut || other.letOut ? other.path.tail : 0)) * SAMPLE_SECONDS);
  }
  for (let delay = 0; delay <= over - earliest + 2 * CLEAR_STEP; delay += CLEAR_STEP) {
    if (!clashes(path, earliest + delay, flying, letOut)) return { start: earliest + delay, clear: true };
  }
  return { start: over, clear: true };
}

/** A piece's window and start as the plan chose them, from the earliest moment that window allowed. */
interface Chosen {
  readonly window: AccioWindow;
  readonly earliest: number;
  readonly start: number;
  /** Whether that start is clear of the pieces already flying (false: the search found none clear). */
  readonly clear: boolean;
  readonly path: FlightPath;
  /** Flown let out of the window's limit. */
  readonly letOut: boolean;
}

/** What the last plan could not do cleanly, for the record. */
export interface AccioPlanRecord {
  /** Starts for which no moment clear of the pieces in the air was found within CLEAR_LIMIT (never where one let out is concerned). */
  fallbacks: number;
}

interface Stream {
  /** The last piece of any kind, and the last round, to leave this window. */
  last: number;
  lastRound: number;
  first: number;
}

function planAccio(
  base: ChoreographyGraph,
  pieces: readonly AssemblyPiece[],
  windows: readonly AccioWindow[],
  sources: Map<string, AccioWindow>,
  model: DirectionModel,
  asTheShowFliesIt: (piece: AssemblyPiece) => FlightPath,
  diagnostics: AccioPlanRecord,
): DirectionPlan {
  const byId = new Map(pieces.map((piece) => [piece.id, piece]));
  const streams = new Map<string, Stream>(windows.map((window) => [window.id, {
    last: Number.NEGATIVE_INFINITY, lastRound: Number.NEGATIVE_INFINITY, first: Number.POSITIVE_INFINITY,
  }]));
  const emit = (window: AccioWindow, start: number, round: boolean): void => {
    const stream = streams.get(window.id);
    if (stream === undefined) return;
    stream.last = Math.max(stream.last, start);
    if (round) stream.lastRound = Math.max(stream.lastRound, start);
    stream.first = Math.min(stream.first, start);
  };
  const starts = new Map<string, number>();
  const landings = new Map<string, number>();
  const flying: Scheduled[] = [];
  /** The piece's flight through a window, flown alone. */
  const pathThrough = (piece: AssemblyPiece, window: AccioWindow): FlightPath => {
    sources.set(piece.id, window);
    return flyAlone(piece, model, base);
  };
  /**
   * The window that lets the piece leave soonest once its flight is clear of
   * the pieces already flying, a far one weighed by its longer flight. A
   * window is flown only while it could still beat the best found.
   */
  const choose = (
    piece: AssemblyPiece,
    options: readonly { readonly window: AccioWindow; readonly earliest: number }[],
  ): Chosen | null => {
    const ranked = options
      .map((option) => ({ ...option, bound: option.earliest + WINDOW_DISTANCE_COST * Math.abs(option.window.x - piece.x) }))
      .sort((a, b) => a.bound - b.bound);
    let best: (Chosen & { readonly cost: number }) | null = null;
    for (const option of ranked) {
      if (best !== null && option.bound >= best.cost - 1e-9) break;
      const path = pathThrough(piece, option.window);
      const found = clearStart(path, option.earliest, flying);
      const cost = found.start + WINDOW_DISTANCE_COST * Math.abs(option.window.x - piece.x);
      if (best === null || cost < best.cost - 1e-9) {
        best = { window: option.window, earliest: option.earliest, start: found.start, clear: found.clear, cost, path, letOut: false };
      }
    }
    if (best === null || !limitedThrough(best.window, piece)) {
      if (best !== null && !best.clear) diagnostics.fallbacks += 1;
      return best;
    }
    // Chosen as the show always chose it, from its trial flights. Through this window the show lets it out of the
    // limit, at its full size by the wall: its start is found for that flight, from the same earliest moment, so the
    // pieces already flying are kept clear of it as it really flies; its landing is that flight's own too.
    sources.set(piece.id, best.window);
    const path = asTheShowFliesIt(piece);
    // It is kept clear, too, of a neighbour still settling where it has just landed, and they of it.
    const found = clearStart(path, best.earliest, flying, true);
    return { window: best.window, earliest: best.earliest, start: found.start, clear: found.clear, path, letOut: true };
  };
  const fly = (piece: AssemblyPiece, window: AccioWindow, start: number, path: FlightPath, letOut: boolean): void => {
    sources.set(piece.id, window);
    // The model keeps the flight of the window chosen, not the last one tried.
    model.init(createMotion(piece, 0), base);
    starts.set(piece.id, start);
    emit(window, start, isRound(piece));
    landings.set(piece.id, start + path.landing);
    flying.push({ start, path, letOut });
  };

  // Rounds and other large pieces in the waves' order at a steady cadence,
  // never before a round nearer the top table, each through whichever of its
  // two nearest windows (that it can pass) is free soonest, a far one weighed
  // by its longer flight, and never on the heels of the last round through it.
  // Every piece also waits until its whole flight is clear of the pieces
  // already in the air, so no two ever pass through each other.
  const rounds = base.nodes
    .map((node) => byId.get(node.pieceId))
    .filter((piece): piece is AssemblyPiece => piece !== undefined && isRound(piece));
  let previous = Number.NEGATIVE_INFINITY;
  // A round a whole wave ring further from the top table never leaves before a nearer one, held back or not.
  const top = base.anchorId === null ? undefined : byId.get(base.anchorId);
  const fromTop = (piece: AssemblyPiece): number => (top === undefined ? 0 : Math.hypot(piece.x - top.x, piece.z - top.z));
  const sent: { readonly distance: number; readonly start: number }[] = [];
  rounds.forEach((piece, rank) => {
    const distance = fromTop(piece);
    let ringAfter = Number.NEGATIVE_INFINITY;
    for (const earlier of sent) {
      if (earlier.distance <= distance - model.timing.waveRing) ringAfter = Math.max(ringAfter, earlier.start + WAVE_STEP);
    }
    // The waves keep their cadence: a round held back for clear air does not hold back the rest.
    const wanted = Math.max(ACCIO_BEATS.anchorStart + rank * ACCIO_BEATS.tableCadence, previous + WAVE_STEP, ringAfter);
    const best = choose(piece, nearestWindows(windows, piece.x, true, piece.radius).slice(0, 2).map((window) => ({
      window,
      earliest: Math.max(wanted, (streams.get(window.id)?.lastRound ?? Number.NEGATIVE_INFINITY) + ACCIO_BEATS.tableGap),
    })));
    if (best === null) return;
    previous = wanted;
    sent.push({ distance, start: best.start });
    fly(piece, best.window, best.start, best.path, best.letOut);
  });

  // Chairs: a table's only once it has landed, round it from the top table's
  // side; each through whichever of its two nearest windows is free soonest,
  // spaced along that window's stream. A chair without a table keeps its wave.
  const anchor = base.anchorId === null ? null : byId.get(base.anchorId) ?? null;
  const chairsByTable = new Map<string, AssemblyPiece[]>();
  const wanted: { readonly piece: AssemblyPiece; readonly at: number }[] = [];
  for (const piece of pieces) {
    if (piece.role !== "chair") continue;
    const table = piece.tableId === null ? undefined : byId.get(piece.tableId);
    if (table === undefined || !landings.has(table.id)) {
      wanted.push({ piece, at: base.byPiece.get(piece.id)?.start ?? ACCIO_BEATS.anchorStart });
      continue;
    }
    const list = chairsByTable.get(table.id) ?? [];
    list.push(piece);
    chairsByTable.set(table.id, list);
  }
  for (const [tableId, chairs] of chairsByTable) {
    const table = byId.get(tableId);
    const landed = landings.get(tableId);
    if (table === undefined || landed === undefined) continue;
    const ordered = [...chairs].sort((a, b) => seatsFromAnchor(a, table, anchor) - seatsFromAnchor(b, table, anchor)
      || a.seat - b.seat || (a.id < b.id ? -1 : 1));
    ordered.forEach((chair, index) => {
      wanted.push({ piece: chair, at: landed + ACCIO_BEATS.chairAfterLanding + index * ACCIO_BEATS.chairStagger });
    });
  }
  wanted.sort((a, b) => a.at - b.at || (a.piece.id < b.piece.id ? -1 : 1));
  for (const { piece, at } of wanted) {
    // Whichever of its four nearest windows lets it leave soonest, a far one
    // weighed by its longer flight: a busy end of the hall borrows a quiet window.
    const best = choose(piece, nearestWindows(windows, piece.x, false, piece.radius).slice(0, 4).map((window) => {
      const stream = streams.get(window.id);
      return {
        window,
        earliest: Math.max(at,
          (stream?.last ?? Number.NEGATIVE_INFINITY) + ACCIO_BEATS.chairGap,
          (stream?.lastRound ?? Number.NEGATIVE_INFINITY) + ACCIO_BEATS.tableClear),
      };
    }));
    if (best !== null) fly(piece, best.window, best.start, best.path, best.letOut);
  }

  // The candles on each table once its last chair is down.
  const dressing = new Map<string, number>();
  for (const piece of rounds) {
    if (piece.role !== "table") continue;
    const own = chairsByTable.get(piece.id) ?? [];
    const tableDown = landings.get(piece.id) ?? 0;
    const lastChair = Math.max(tableDown, ...own.map((chair) => landings.get(chair.id) ?? 0));
    // Never before the table itself is down.
    dressing.set(piece.id, Math.max(tableDown, lastChair + ACCIO_BEATS.candlesAfter));
  }

  const nodes: ChoreoNode[] = base.nodes.map((node) => ({ ...node, start: starts.get(node.pieceId) ?? node.start }));
  nodes.sort((a, b) => a.start - b.start || (a.pieceId < b.pieceId ? -1 : 1));
  const lights: RevealLight[] = [];
  for (const window of windows) {
    const stream = streams.get(window.id);
    if (stream === undefined || !Number.isFinite(stream.first)) continue;
    lights.push({ id: window.id, on: Math.max(0, stream.first - ACCIO_BEATS.lightLead), off: stream.last + ACCIO_BEATS.lightTail });
  }
  return {
    graph: { ...base, nodes, byPiece: new Map(nodes.map((node) => [node.pieceId, node])), dressing },
    lights,
  };
}
