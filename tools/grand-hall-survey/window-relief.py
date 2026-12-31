"""What the windows step works its masks and depths with (tools/surveyed-rooms/roombuild/windows.py)."""
import numpy as np
from PIL import Image, ImageFilter


def top_at(kind, centre, width, head, u):
    if kind != 'arched-window':
        return head
    half = width / 2
    return head + np.sqrt(np.maximum(0.0, half * half - (u - centre) ** 2))


def median(a, size, lo, hi):
    """Median filter of a float map via an 8-bit image."""
    q = np.clip((np.nan_to_num(a, nan=lo) - lo) / (hi - lo) * 255, 0, 255).astype(np.uint8)
    f = np.asarray(Image.fromarray(q).filter(ImageFilter.MedianFilter(size)), np.float32)
    return lo + f / 255 * (hi - lo)


def morph(mask, op, size):
    im = Image.fromarray((mask * 255).astype(np.uint8))
    im = im.filter(ImageFilter.MaxFilter(size) if op == 'grow' else ImageFilter.MinFilter(size))
    return np.asarray(im) > 127


def row_intervals(mask, bounds, smooth=61):
    """The glazing between the curtains, row by row (rows run down the window).

    Each row keeps its longest run; the runs' ends are median-smoothed up the
    window, then only ever widen going down (curtains part from the head and
    are tied back low), and stay within the sash's own jambs."""
    h, w = mask.shape
    lo = np.full(h, -1.0)
    hi = np.full(h, -1.0)
    for y in range(h):
        row = mask[y]
        if not row.any():
            continue
        padded = np.concatenate([[0], row.astype(np.int8), [0]])
        edges = np.flatnonzero(np.diff(padded))
        starts, ends = edges[::2], edges[1::2]
        k = int(np.argmax(ends - starts))
        if ends[k] - starts[k] >= 20:
            lo[y], hi[y] = starts[k], ends[k]
    have = lo >= 0
    if not have.any():
        return np.zeros_like(mask)
    half = smooth // 2
    s_lo = np.full(h, np.nan)
    s_hi = np.full(h, np.nan)
    for y in range(h):
        window = slice(max(0, y - half), min(h, y + half + 1))
        sel = have[window]
        if sel.sum() >= 5:
            s_lo[y] = np.median(lo[window][sel])
            s_hi[y] = np.median(hi[window][sel])
    first = int(np.argmax(np.isfinite(s_lo)))
    out = np.zeros_like(mask)
    a, b = np.inf, -np.inf
    for y in range(first, h):
        if np.isfinite(s_lo[y]):
            a, b = min(a, s_lo[y]), max(b, s_hi[y])
        if not np.isfinite(a):
            continue
        a0, b0 = int(max(a, bounds[0])), int(min(b, bounds[1]))
        if b0 > a0:
            out[y, a0:b0] = True
    return out


def fill_from(a, passes=400):
    """Fills NaNs from their nearest measured neighbours (4-neighbour growth)."""
    a = a.copy()
    valid = np.isfinite(a)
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
    return np.where(valid, a, np.nanmean(a) if valid.any() else 0.0)


def blur(a, radius):
    """Box blur of a float map (edge-clamped), applied twice for a soft kernel."""
    out = a.astype(np.float32)
    for _ in range(2):
        for axis in (0, 1):
            pad = [(0, 0), (0, 0)]
            pad[axis] = (radius, radius)
            p = np.pad(out, pad, mode='edge')
            c = np.cumsum(p, axis=axis, dtype=np.float64)
            c = np.concatenate([np.zeros_like(np.take(c, [0], axis=axis)), c], axis=axis)
            n = out.shape[axis]
            hi = np.take(c, np.arange(2 * radius + 1, 2 * radius + 1 + n), axis=axis)
            lo = np.take(c, np.arange(0, n), axis=axis)
            out = ((hi - lo) / (2 * radius + 1)).astype(np.float32)
    return out
