// ---------------------------------------------------------------------------
// How much of the hall's finish a device carries
//
// Computers and tablets get everything. Phones take the half-size
// photographs: a quarter of the download and of the texture memory. A
// software rasteriser (a virtual machine, a headless browser) takes them too,
// and leaves out the reflection map and the chandeliers' lights, whose large
// shaders it would compile and run on the CPU: a soft fill lights the
// furniture instead. The walls' two-millimetre detail (hall-detail.ts) keeps
// as many tiles on the GPU as the device's slots: 64 on a computer (89 MB),
// 32 on a tablet (45 MB), 16 on a phone (22 MB), none on a software
// rasteriser. useHallFinish (hall-finish.ts) reads the device from the user
// agent and from the canvas's own context; no probe context is created. The
// rules live here, free of three.js, so the planner's route start chooses the
// same photographs before the canvas exists (T-685).
// ---------------------------------------------------------------------------

import { classifyDevice, type DeviceFormFactor } from "../../lib/device-tier.js";
import type { GpuReading } from "../../lib/gpu-class.js";

export interface HallFinish {
  /** Photograph resolution: 1 for the full set, 0.5 for the half-size set. */
  readonly photoQuality: number;
  /** The reflection environment and the chandeliers' own lights; otherwise a soft fill. */
  readonly liveLight: boolean;
  /** Tiles of the walls' 2 mm detail held on the GPU (hall-detail.ts); 0 for none. */
  readonly detailSlots: number;
}

/** Detail slots by device: each holds a 512 px tile and its mips, 1.39 MB. */
export const HALL_DETAIL_SLOTS = { desktop: 64, tablet: 32, phone: 16 } as const;

export const FULL_HALL_FINISH: HallFinish = { photoQuality: 1, liveLight: true, detailSlots: HALL_DETAIL_SLOTS.desktop };

/**
 * Whether a GPU renderer string names a software rasteriser. Only the WebGL2
 * renderer gives a string (lib/native-renderer.ts), and only SwiftShader's,
 * llvmpipe's and "Software Rasterizer" are known (lib/device-tier.ts): WARP
 * ("Microsoft Basic Render Driver") and WebGPU's software adapters are taken
 * for GPUs and draw the hall's live light, the floor's included. A follow-up
 * (#513's first review).
 */
export function isSoftwareRenderer(gpu: string | null): boolean {
  return gpu !== null && gpu.trim() !== "" && classifyDevice(gpu) === "poster";
}

export function hallFinish(formFactor: DeviceFormFactor, software: boolean): HallFinish {
  if (software) return { photoQuality: 0.5, liveLight: false, detailSlots: 0 };
  if (formFactor === "phone") return { photoQuality: 0.5, liveLight: true, detailSlots: HALL_DETAIL_SLOTS.phone };
  if (formFactor === "tablet") return { photoQuality: 1, liveLight: true, detailSlots: HALL_DETAIL_SLOTS.tablet };
  return FULL_HALL_FINISH;
}

/**
 * The photograph quality useHallFinish will choose, when it can be known
 * before the canvas exists; null when it cannot. A phone takes the half-size
 * set whatever draws it. Elsewhere, a browser with a WebGPU adapter draws
 * through WebGPU (NativeCanvas), whose renderer string is never read
 * (nativeRendererGpuString), so the device is never taken for a software
 * rasteriser; on WebGL2 that string decides, and only the canvas's own
 * context can read it.
 */
export function earlyHallPhotoQuality(formFactor: DeviceFormFactor, reading: GpuReading | null): number | null {
  if (formFactor === "phone") return hallFinish("phone", false).photoQuality;
  return reading?.api === "webgpu" ? hallFinish(formFactor, false).photoQuality : null;
}
