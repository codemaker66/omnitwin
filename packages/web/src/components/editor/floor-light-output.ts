import { output, vec4 } from "three/tsl";
import type { MRTNode } from "three/webgpu";
import { targetSafeMrt } from "../../lib/target-safe-mrt.js";

/**
 * The planner's pass output for a mark laid on the floor (a door's clear
 * space, a clearance line and its end dots, a piece's contact shade): light,
 * not a surface. It leaves the normal and motion of what lies behind in the
 * pipeline's targets (alpha 0, as the hall's panes do, hall-glazing.ts).
 * Written there at full weight, the door edge's clear gaps were read as a
 * strip above the floor and darkened by the occlusion; and a shade's plane
 * reaching past a table's edge, which writes no depth, handed the occlusion
 * its upward normal at the depth of the cloth behind it. In a snapshot's
 * target the mark writes its colour alone (lib/target-safe-mrt.ts).
 */
export function floorLightOutput(): MRTNode {
  return targetSafeMrt({ output, normal: vec4(0, 0, 0, 0), velocity: vec4(0, 0, 0, 0) });
}
