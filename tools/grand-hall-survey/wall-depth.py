"""What the relief step fills and cleans a depth map with (tools/surveyed-rooms/roombuild/relief.py)."""
import numpy as np
from PIL import Image, ImageFilter


def fill(a, passes=60):
    a = a.copy(); valid = np.isfinite(a)
    for _ in range(passes):
        if valid.all():
            break
        acc = np.zeros_like(a); cnt = np.zeros(a.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            sv = np.roll(valid, (dy, dx), (0, 1)); si = np.roll(np.where(valid, a, 0), (dy, dx), (0, 1))
            acc += si * sv; cnt += sv
        grow = (~valid) & (cnt > 0)
        a[grow] = acc[grow] / cnt[grow]
        valid |= grow
    return np.where(valid, a, 0.0)


def denoise(D, keep):
    """Median 5x5 (via 16-bit split), except where `keep` (already clean)."""
    lo, hi = -1.2, 1.2
    q = np.clip((D - lo) / (hi - lo) * 65535, 0, 65535)
    coarse = np.asarray(Image.fromarray((q / 256).astype(np.uint8)).filter(ImageFilter.MedianFilter(5)), np.float32)
    med = lo + (coarse * 256 + 128) / 65535 * (hi - lo)
    out = np.where(np.abs(D - med) < 0.012, D, med)
    return np.where(keep, D, out)
