import { useCallback } from "react";
import { useSectionStore } from "../stores/section-store.js";
import { isLayoutTimelineMutationLocked } from "../lib/layout-timeline-preview-lock.js";

/**
 * Converts a slider percentage (0–100) to a section height in meters.
 * 0% = floor only (height 0), 100% = full room (height = maxHeight).
 */
export function sliderPercentToHeight(percent: number, maxHeight: number): number {
  return (percent / 100) * maxHeight;
}

/**
 * Converts a section height in meters to a slider percentage (0–100).
 */
export function heightToSliderPercent(height: number, maxHeight: number): number {
  if (maxHeight <= 0) return 100;
  return (height / maxHeight) * 100;
}

/**
 * Slider in the scene settings.
 *
 * Controls the section plane height: lower it to slice away walls/ceiling
 * from the top, revealing a clean planning view. Raise it to restore full
 * 3D architectural view with walls and dome.
 */
export function SectionSlider(): React.ReactElement {
  const height = useSectionStore((s) => s.height);
  const maxHeight = useSectionStore((s) => s.maxHeight);
  const setHeight = useSectionStore((s) => s.setHeight);

  const percent = heightToSliderPercent(height, maxHeight);

  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      if (isLayoutTimelineMutationLocked()) return;
      const newPercent = Number(event.target.value);
      setHeight(sliderPercentToHeight(newPercent, maxHeight));
    },
    [setHeight, maxHeight],
  );

  const displayHeight = height.toFixed(1);

  return (
    <div style={{ display: "grid", gap: 9, minWidth: 0 }}>
      <span style={{ color: "#c9b993", fontVariantNumeric: "tabular-nums" }}>{displayHeight} m / {maxHeight.toFixed(1)} m</span>
      <input type="range" min={0} max={100} step={0.5} value={percent} onChange={handleChange}
        aria-label="Section plane height" aria-valuetext={`${displayHeight} metres of ${maxHeight.toFixed(1)} metres`}
        style={{ width: "100%", margin: 0, accentColor: "#c98a5b", cursor: "ew-resize" }} />
      <button type="button" onClick={() => { if (!isLayoutTimelineMutationLocked()) setHeight(maxHeight); }}
        style={{ padding: "6px 8px", borderRadius: 4, background: "#29251e", border: "1px solid #514633", color: "#e5d5b5", font: "inherit", cursor: "pointer" }}>
        Show full model height
      </button>
    </div>
  );
}
