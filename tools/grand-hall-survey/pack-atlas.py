"""The atlas's fills: colour grown into the texels no panorama saw (tools/surveyed-rooms/roombuild/atlas.py)."""
import numpy as np


def fill_sparse(img, valid, passes):
    """fill(), visiting only the texels still empty (the fine orthophoto is too large to copy whole
    each pass); edges do not wrap."""
    H, W = valid.shape
    img = img.copy(); valid = valid.copy()
    for _ in range(passes):
        ys, xs = np.nonzero(~valid)
        if not len(ys): break
        acc = np.zeros((len(ys), 3), np.float32); cnt = np.zeros(len(ys), np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = ys - dy, xs - dx
            ok = (ny >= 0) & (ny < H) & (nx >= 0) & (nx < W)
            ny, nx = np.clip(ny, 0, H - 1), np.clip(nx, 0, W - 1)
            sv = ok & valid[ny, nx]
            acc += img[ny, nx] * sv[:, None]; cnt += sv
        grow = cnt > 0
        img[ys[grow], xs[grow]] = acc[grow] / cnt[grow][:, None]
        valid[ys[grow], xs[grow]] = True
    if not valid.all():
        img[~valid] = img[valid].mean(axis=0)
    return img


def fill(img, valid, passes=40):
    """Grow valid colour into invalid texels (simple 4-neighbour dilation)."""
    img = img.copy(); valid = valid.copy()
    for _ in range(passes):
        if valid.all(): break
        acc = np.zeros_like(img); cnt = np.zeros(valid.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            sv = np.roll(valid, (dy, dx), (0, 1)); si = np.roll(img, (dy, dx), (0, 1))
            acc += si * sv[..., None]; cnt += sv
        grow = (~valid) & (cnt > 0)
        img[grow] = acc[grow] / cnt[grow][:, None]
        valid = valid | grow
    if not valid.all():
        img[~valid] = img[valid].mean(axis=0)
    return img
