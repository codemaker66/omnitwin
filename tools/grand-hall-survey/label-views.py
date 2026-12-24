"""Chooses, for every 40 mm block of a wall, the station whose panorama photographed it most sharply
(its label), and the depth at which the best views of it agree. project-walls.py --labels then
colours the wall from those labels.

1. Statistics. Every station in front of the wall is tested texel by texel as project.py tests it
   (in front of the surface, nearer than 16 m, clear of the chandeliers, nothing nearer in its
   distance cubemap). Per block: the share of the block it saw, its mean colour (one sample a
   texel), its local Laplacian energy (mean |Laplacian| of luminance sampled at 2.5 mm, 2 x 2 a
   texel) and the projected size of a panorama pixel there (distance x pixel angle / cos incidence).
2. Rejection. Among the stations that saw at least 95% of a block: an occluder the depth maps
   missed shows as a view darker than the block's darker views, or of another hue, by more than
   project.py's consensus tolerance (glare lifts many views of varnish, so the plain consensus made
   the few clear views look like outliers); glare as a luminance more than 2.5 median absolute
   deviations above the median view (the deviation floored at 1.5 levels + 6%, so exposure
   differences on matte walls do not trip it).
3. Labels. Data cost = log(best score / score) + glare lift, score = Laplacian energy x (2 mm / pixel
   size), its log averaged over the blocks around (Gaussian, one block): the measured sharpness of
   the station's view of the region, weighted towards near, head-on views. Glare is a smooth veil
   the Laplacian does not see, so a view also pays GLARE_W for each unit it is brighter than the
   block's darker quarter of views, beyond GLARE_FREE. Smoothness: a Potts cost between 4-neighbour
   blocks, halved where the relief steps between them (a board's or frame's edge, where a seam
   hides; a seam through lettering is the worst place for one). Minimised by alpha-expansion
   (Boykov, Veksler and Zabih 2001) with SciPy's max-flow (Dinic); ICM from the best data term
   with three sweeps only if no max-flow is available.
4. Depth. For each textured block, the projection depth is swept from -1 to +5 cm along the wall's
   normal in 2 mm steps from the mesh's relief, sampling the block's three best stations at its
   64 texel centres; the depth where their exposure-normalised luminances agree best, refined
   between steps by a parabola, is fitted with a membrane weighted by how clear each minimum was,
   so the offset varies smoothly over the wall. It is recorded (delta, sweep_cost) as a measure of
   where the views agree; project-walls.py samples at the relief unless asked to use it, because
   with one station per block it bent lettering between blocks and lifted cornices' lit edges.

With bestview.OCCLUDER_MARGIN set (tools/surveyed-rooms sets it for a room; the Grand Hall leaves it at 0, and nothing
here changes), a station's view of a texel counts in all of the above only where no occluder stands within that margin
of its ray. The mesh outlines a thing standing proud of a wall smaller than the panoramas show it, so along the edge of
the zone it hides, a station's picture of the thing reaches onto the wall the mesh says is in view; with one station a
block that rim is printed sharply, and the Laplacian even prefers it on plain wall. A texel none of its block's RANKED
stations saw clear asks the block's one sequence (block_sequence: the block's ranked stations, a block without a label
borrowing the nearest labelled block's, then every station by how much of the block it saw at all, most first and of
equals the earlier station). It takes the first station of the sequence that saw it clear (clear_views): a clear view
like any other. (That step first had an order of its own, whole_order, now gone: past the ranked six, the block's
remaining candidates by data cost, then the other stations by how much of the block they saw clear.) Where stations
saw it, but none of them clear, it takes the first station of the same sequence that saw it at all (doubtful_views): a
doubtful view, so that it does not become a hole. A texel no station saw stays one, as without the margin. The npz then
also holds seenbits (seen at all) and clearbits (seen clear); visbits is clearbits plus the doubtful views given.

Memory stays under 1.5 GB: statistics run in bands of 64 texel rows (one row of overlap each side,
so the Laplacian is whole), the sweep in passes of at most 40,000 blocks, and one panorama is held
at a time. A station's bands run on SURVEY_THREADS threads (default 4) at below-normal priority, with
BLAS held to one thread (below), and the run pauses between stations while the file SURVEY_PAUSE_FILE
names exists.

Usage (in the work directory): python3 $SURVEY/label-views.py <window|door|end|fire>
    [--data DIR] [--out proj] [--region U0 U1 V0 V1] [--stats-cache FILE]
(--region and --stats-cache are for development: one part of a wall, statistics kept between runs; statistics kept
with one occluder margin are refused with another. --region needs an --out of its own: proj/ holds the build's labels of
the whole wall, and a trial is refused there.)
Writes <out>/labels-<wall>.npz and <out>/labels-<wall>.json."""
import os

# One BLAS thread. The statistics run on SURVEY_THREADS band threads, and every band calls numpy's BLAS (the matrix
# products in project.depth_lookup and bestview.visibility). With BLAS running threads of its own as well, those
# concurrent calls deadlocked or crashed on Windows (OpenBLAS 0.3.31, 13-14 November 2026: three runs of four on the
# end wall; the stall was inside depth_lookup's `v @ DIRS.T`). The band threads are the parallelism; BLAS threads only
# oversubscribed the cores. OpenBLAS reads these when numpy first loads, so they are set before numpy is imported;
# a caller that loads numpy before this file (tools/surveyed-rooms: roombuild/step.py, tests/run_old.py) sets them itself.
for _name in ('OPENBLAS_NUM_THREADS', 'OMP_NUM_THREADS', 'MKL_NUM_THREADS'):
    os.environ[_name] = '1'

import argparse  # noqa: E402
import json  # noqa: E402
import sys  # noqa: E402
import time
import warnings
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from scipy import ndimage

warnings.filterwarnings('ignore', category=RuntimeWarning)   # all-NaN medians of blocks no station saw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bestview as B  # noqa: E402
P = B.P

COVER_MIN = 0.95          # a candidate saw at least this share of the block's texels
GLARE_MAD = 2.5           # glare: brighter than the consensus median by this many deviations
FOOT_REF_MM = 2.0
SCORE_SIGMA = 1.0         # blocks: a station's sharpness is judged over its view of the region
GLARE_W = 3.0             # data cost per unit of lift above the block's darker candidates
GLARE_FREE = 0.10         # lift within which views count as the same (matte walls, exposure, noise)
DEPTH_SMOOTH = 10.0       # the depth field's membrane weight between neighbouring blocks
POTTS = 1.2               # smoothness cost of a seam in uniform wall (data costs are log score ratios)
POTTS_EDGE = 0.5          # share of it left where the two blocks' colours differ strongly
EDGE_STEP = 0.01          # metres of relief step between blocks at which a seam costs ~POTTS_EDGE
D_MAX = 4.0               # data costs are clipped here (a 55x worse score)
SCALE = 1000              # integer capacities for the max-flow
RANKED = 6
DEPTHS = np.round(np.arange(-0.010, 0.0501, 0.002), 4)
K0 = int(np.argmin(np.abs(DEPTHS)))
TEXTURE_STD = 4.0         # sRGB levels of luminance spread that make a block worth sweeping
PASS_BLOCKS = 40000       # blocks per sweep pass
CHUNK = 64                # texel rows per band in the statistics


def real_path(path):
    """One spelling of a folder, whichever way it was written: proj, proj/, ./proj, its absolute path or a link to it."""
    return os.path.normcase(os.path.realpath(path))


def parse():
    a = argparse.ArgumentParser()
    a.add_argument('wall', choices=list(B.WALLS))
    a.add_argument('--data', default='data')
    a.add_argument('--region', type=float, nargs=4, default=None, metavar=('U0', 'U1', 'V0', 'V1'))
    a.add_argument('--out', default='proj')
    a.add_argument('--stats-cache', default=None, help='development: reuse (or write) the statistics here')
    args = a.parse_args()
    # The scripts that read proj/labels-<wall>.npz do not check that it covers the whole wall.
    if args.region is not None and real_path(args.out) == real_path('proj'):
        a.error("--region labels only part of a wall, and proj/ holds the build's own labels. Name another folder with --out.")
    return args


def region_blocks(args, grid):
    H, Wd = grid.depth.shape
    nby, nbx = B.blocks_shape(H, Wd)
    if args.region is None:
        return 0, nby, 0, nbx
    ru0, ru1, rv0, rv1 = args.region
    c0 = int(np.floor(grid.col_at(ru0) / B.BLOCK)); c1 = int(np.ceil(grid.col_at(ru1) / B.BLOCK))
    r0 = int(np.floor(grid.row_at(rv1) / B.BLOCK)); r1 = int(np.ceil(grid.row_at(rv0) / B.BLOCK))
    return max(r0, 0), min(r1, nby), max(c0, 0), min(c1, nbx)


# ---------------------------------------------------------------- 1. statistics

SUBS = ((-0.25, -0.25), (-0.25, 0.25), (0.25, -0.25), (0.25, 0.25))


def band_stats(grid, st, cube, pano, r0, r1, C0, C1, nb_c0, nb_c1, near=None):
    """One band's per-block sums for one station (rows r0..r1, columns C0..C1). With `near` (the station's
    bestview.occluder_cube: bestview.OCCLUDER_MARGIN is set) the sums count only the texels clear of every
    occluder's margin, and the result ends with the band's texels the station saw at all (rows, columns), how many
    of those views the margin left out, and for how many of them the margin was capped (bestview.margin_capped)."""
    depth, valid = grid.depth, grid.valid
    H = depth.shape[0]
    e0, e1 = max(r0 - 1, 0), min(r1 + 1, H)
    rr, cc = np.nonzero(valid[e0:e1, C0:C1])
    if not len(rr):
        return None
    rr = rr + e0
    cc = cc + C0
    pts = grid.points(rr, cc, depth[rr, cc])
    vis, dist, cos = B.visibility(st, cube, pts, grid.n)
    seen = ()
    if near is not None:
        at_all = vis & (rr >= r0) & (rr < r1)
        v = pts - st['t']
        vis = vis & B.clear_of_occluders(near, v, dist, cos)
        out = at_all & ~vis
        seen = ((rr[at_all], cc[at_all], int(out.sum()), int(B.margin_capped(near, v[out]).sum())),)
        if not vis.any():
            return seen if at_all.any() else None
    if not vis.any():
        return None
    rv, cv = rr[vis], cc[vis]
    inside = (rv >= r0) & (rv < r1)
    h, w = r1 - r0, C1 - C0
    ri, ci = rv[inside], cv[inside]
    col = pano.rgb(grid.points(ri, ci, depth[ri, ci]))
    he = e1 - e0
    dense = np.full((2 * he, 2 * w), np.nan, np.float32)
    for fr, fc in SUBS:
        dd = B.sub_depth(depth, valid, rv, cv, np.float32(fr), np.float32(fc))
        dense[2 * (rv - e0) + (fr > 0), 2 * (cv - C0) + (fc > 0)] = pano.lum(grid.points(rv, cv, dd, fr, fc))
    lp = np.full(dense.shape, np.nan, np.float32)
    lp[1:-1, 1:-1] = np.abs(4 * dense[1:-1, 1:-1] - dense[:-2, 1:-1] - dense[2:, 1:-1] - dense[1:-1, :-2] - dense[1:-1, 2:])
    k0 = 2 * (r0 - e0)
    lp = lp[k0:k0 + 2 * h].reshape(h, 2, w, 2).transpose(0, 2, 1, 3).reshape(h, w, 4)
    lok = np.isfinite(lp)
    a0, a1 = r0 // B.BLOCK, (r1 + B.BLOCK - 1) // B.BLOCK
    bnby, bnbx = a1 - a0, nb_c1 - nb_c0

    def bs(x):
        return B.block_sum(x, bnby, bnbx)

    t = np.zeros((h, w, 6), np.float32)
    t[ri - r0, ci - C0, 0] = 1
    t[ri - r0, ci - C0, 1:4] = col
    t[ri - r0, ci - C0, 4] = (col @ B.LUMA) ** 2
    t[ri - r0, ci - C0, 5] = (dist[vis] * B.PIX_RAD / cos[vis] * 1000.0)[inside]
    sums = bs(t)
    lap_sum = bs(np.where(lok, lp, 0).sum(axis=2))
    lap_n = bs(lok.sum(axis=2).astype(np.float32))
    return (a0, a1, sums, lap_sum, lap_n, ri, ci) + seen


def statistics(grid, sts, rb):
    wall, depth, valid = grid.wall, grid.depth, grid.valid
    H, Wd = depth.shape
    nby, nbx = B.blocks_shape(H, Wd)
    br0, br1, bc0, bc1 = rb
    R0, R1 = br0 * B.BLOCK, min(br1 * B.BLOCK, H)
    C0, C1 = bc0 * B.BLOCK, min(bc1 * B.BLOCK, Wd)
    S = len(sts)
    cover = np.zeros((S, nby, nbx), np.float32)
    rgb = np.zeros((S, nby, nbx, 3), np.float32)
    lap = np.zeros((S, nby, nbx), np.float32)
    lum2 = np.zeros((S, nby, nbx), np.float32)
    foot = np.full((S, nby, nbx), np.inf, np.float32)
    visbits = np.zeros((S, H, (Wd + 7) // 8), np.uint8)
    nvalid = B.block_sum(valid.astype(np.float32), nby, nbx)
    bands = list(range(R0, R1, CHUNK))
    margin = B.OCCLUDER_MARGIN > 0          # then visbits holds the texels seen clear of occluders, seenbits those seen at all
    seenbits = np.zeros_like(visbits) if margin else None
    left_out = np.zeros(2, np.int64) if margin else None        # views the margin left out, and those of them for which it was capped
    with ThreadPoolExecutor(B.threads()) as pool:
        for si, st in enumerate(sts):
            if not B.station_faces_wall(st, wall):
                continue
            B.wait_while_quiet()
            t0 = time.time()
            cube = P.load_depth(st['id'])
            near = B.occluder_cube(cube) if margin else None
            pano = B.Pano(st)
            pano.lum16()
            vis_all = np.zeros((H, Wd), bool)
            seen_all = np.zeros((H, Wd), bool) if margin else None
            results = list(pool.map(lambda r0: band_stats(grid, st, cube, pano, r0, min(r0 + CHUNK, R1), C0, C1, bc0, bc1, near), bands))
            seen = 0
            for res in results:
                if res is None:
                    continue
                if margin:
                    seen_all[res[-1][:2]] = True
                    left_out += res[-1][2:]
                    res = res[:-1]
                    if not res:
                        continue
                a0, a1, sums, lap_sum, lap_n, ri, ci = res
                vis_all[ri, ci] = True
                seen += len(ri)
                nv = sums[..., 0]
                cover[si, a0:a1, bc0:bc1] = nv / np.maximum(nvalid[a0:a1, bc0:bc1], 1)
                rgb[si, a0:a1, bc0:bc1] = sums[..., 1:4] / np.maximum(nv, 1)[..., None]
                lum2[si, a0:a1, bc0:bc1] = sums[..., 4] / np.maximum(nv, 1)
                foot[si, a0:a1, bc0:bc1] = np.where(nv > 0, sums[..., 5] / np.maximum(nv, 1), np.inf)
                lap[si, a0:a1, bc0:bc1] = lap_sum / np.maximum(lap_n, 1)
            visbits[si] = B.pack_bits(vis_all)
            if margin:
                seenbits[si] = B.pack_bits(seen_all)
            pano.close()
            print(f'  {st["id"]}: {seen} texels seen, {time.time() - t0:.1f} s', flush=True)
    stats = dict(cover=cover, rgb=rgb, lap=lap, lum2=lum2, foot=foot, visbits=visbits, nvalid=nvalid)
    if margin:
        stats['seenbits'] = seenbits
        stats['views_left_out'] = left_out
        stats['occluder_margin'] = np.float64(B.OCCLUDER_MARGIN)     # a --stats-cache is good for this margin alone
    return stats


# ---------------------------------------------------------------- 2. rejection and labels

def srgb_to_lin(x):
    return P.srgb_to_linear(np.clip(x, 0, 255))


def candidates(stats):
    cover, rgb, lap, foot = stats['cover'], stats['rgb'], stats['lap'], stats['foot']
    lum = rgb @ B.LUMA
    covering = cover >= COVER_MIN
    # blocks no station saw whole fall back to the stations that saw most of them
    anyfull = covering.any(axis=0)
    best_cover = cover.max(axis=0)
    covering = np.where(anyfull[None], covering, (cover >= 0.5 * best_cover[None]) & (cover > 0))
    used = np.where(covering, lum, np.nan)
    med = np.nanmedian(used, axis=0)
    mad = np.nanmedian(np.abs(used - med[None]), axis=0)
    med_rgb = np.stack([np.nanmedian(np.where(covering, rgb[..., c], np.nan), axis=0) for c in range(3)], -1)
    floor = 1.5 + 0.06 * med
    glare = covering & (lum > (med + GLARE_MAD * np.maximum(mad, floor))[None])
    # Occluders the depth maps missed: project.py's consensus test on block means in linear light,
    # but against the darker half of the views (glare lifts many views of a varnished surface, and
    # against the plain consensus the few clear views looked like outliers) and only for views
    # darker than that or of another hue; a brighter view is glare's to judge.
    lin = srgb_to_lin(rgb)
    dark = covering & (lum <= med[None])
    ref = np.stack([np.nanmedian(np.where(dark, lin[..., c], np.nan), axis=0) for c in range(3)], -1)
    ref = np.where(np.isfinite(ref), ref, srgb_to_lin(np.nan_to_num(med_rgb)))
    dl = lin - ref[None]
    dlum = dl @ B.LUMA
    hue = np.abs(dl - dlum[..., None]).max(axis=-1)
    sigma = (0.03 + 0.3 * (ref @ B.LUMA))[None]
    occl = covering & ~glare & ((-dlum > 2 * sigma) | (hue > 2 * sigma))
    keep = covering & ~glare & ~occl
    # never leave a block without a candidate: keep the covering station nearest the consensus
    none = covering.any(axis=0) & ~keep.any(axis=0)
    if none.any():
        d = np.where(covering, np.abs(lum - med[None]), np.inf)
        pick = np.argmin(d, axis=0)
        ii, jj = np.nonzero(none)
        keep[pick[ii, jj], ii, jj] = True
    raw = lap * (FOOT_REF_MM / np.maximum(foot, 0.1))
    eps = 1e-3 * float(np.nanmedian(np.where(keep, raw, np.nan))) if keep.any() else 1e-6
    # A station's sharpness is a property of its view of a region more than of one block's content:
    # the log score is averaged over the blocks around (Gaussian, SCORE_SIGMA blocks) that it saw.
    logs = np.log(raw + eps)
    smooth = np.empty_like(logs)
    for s in range(logs.shape[0]):
        m = covering[s].astype(np.float32)
        if not m.any():
            smooth[s] = logs[s]
            continue
        num = ndimage.gaussian_filter(np.where(covering[s], logs[s], 0).astype(np.float32), SCORE_SIGMA)
        den = ndimage.gaussian_filter(m, SCORE_SIGMA)
        smooth[s] = np.where(den > 1e-3, num / np.maximum(den, 1e-6), logs[s])
    score = np.where(keep, np.exp(smooth), 0)
    best = np.where(keep, smooth, -np.inf).max(axis=0)
    # Glare only ever adds light, as a smooth veil the Laplacian does not see: a candidate brighter than
    # the block's darker candidates (their lower quartile) pays in proportion to the lift.
    ref = np.nanpercentile(np.where(keep, lum, np.nan), 25, axis=0)
    lift = np.clip((lum - ref[None]) / np.maximum(ref, 8.0)[None] - GLARE_FREE, 0, None)
    D = np.full(score.shape, np.inf)
    sharp = np.broadcast_to(best[None], score.shape)[keep] - smooth[keep]
    D[keep] = np.clip(sharp + GLARE_W * lift[keep], 0, D_MAX)
    # where glare changed the choice: the sharpest covering station was rejected as glare or paid for it
    sharpest = np.argmax(np.where(covering, smooth, -np.inf), axis=0)
    paid = np.where(covering, GLARE_W * lift, 0) > 0.5
    glare_changed = (np.take_along_axis(glare | paid, sharpest[None], 0)[0]) & covering.any(axis=0)
    return dict(D=D, keep=keep, covering=covering, glare=glare, occl=occl, score=score, med_rgb=med_rgb, med=med, mad=mad,
                glare_changed=glare_changed, lift=lift)


def potts_weights(grid, has):
    """The Potts cost of a seam between neighbouring blocks: POTTS on a flat wall, less where the
    relief steps between them (a board's or frame's edge), where a seam hides. (A seam through
    lettering is the worst place for one, so colour contrast does not lower it.)"""
    H, Wd = grid.depth.shape
    nby, nbx = has.shape
    n = B.block_sum(grid.valid.astype(np.float32), nby, nbx)
    mean = B.block_sum(np.where(grid.valid, grid.depth, 0).astype(np.float32), nby, nbx) / np.maximum(n, 1)

    def w(a, b, ha, hb):
        step = np.abs(a - b) / EDGE_STEP
        return np.where(ha & hb, POTTS * (POTTS_EDGE + (1 - POTTS_EDGE) * np.exp(-step ** 2)), 0.0)
    return w(mean[:, :-1], mean[:, 1:], has[:, :-1], has[:, 1:]), w(mean[:-1], mean[1:], has[:-1], has[1:])


def energy(Di, wr, wd, label):
    has = label >= 0
    lab = np.where(has, label, 0)
    e = int(np.where(has, np.take_along_axis(Di, lab[None], 0)[0], 0).sum())
    e += int((wr * (label[:, :-1] != label[:, 1:])).sum())
    e += int((wd * (label[:-1] != label[1:])).sum())
    return e


def expand(Di, wr, wd, label, a, big):
    """One alpha-expansion move: the labelling within one swap to `a` of the lowest energy, by a
    minimum cut (Kolmogorov and Zabih's construction; the Potts term is a metric, so the move's
    energy is submodular). Returns the new labelling, or None if no block can take `a`."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import maximum_flow, breadth_first_order
    ny, nx = label.shape
    free = (Di[a] < big) & (label != a) & (label >= 0)
    n = int(free.sum())
    if n == 0:
        return None
    idx = np.full((ny, nx), -1, np.int64)
    idx[free] = np.arange(n)
    lab = np.where(label >= 0, label, 0)
    U0 = np.take_along_axis(Di, lab[None], 0)[0][free].astype(np.int64)
    U1 = Di[a][free].astype(np.int64)
    rows, cols, caps = [], [], []

    def pairs(w, lp, lq, fp, fq, ip, iq):
        A = w * (lp != lq)
        Bc = w * (lp != a)          # x_p = 0, x_q = 1: labels (lp, a)
        C = w * (lq != a)           # x_p = 1, x_q = 0: labels (a, lq)
        both = fp & fq
        # E = A + (C - A) x_p - C x_q + (B + C - A)(1 - x_p) x_q
        t = (C - A)[both]
        np.add.at(U1, ip[both][t >= 0], t[t >= 0])
        np.add.at(U0, ip[both][t < 0], -t[t < 0])
        np.add.at(U0, iq[both], C[both])
        cap = (Bc + C - A)[both]
        m = cap > 0
        rows.append(ip[both][m]); cols.append(iq[both][m]); caps.append(cap[m])
        # one end fixed (its label stays)
        pf = fp & ~fq & (lq >= 0)
        np.add.at(U0, ip[pf], A[pf]); np.add.at(U1, ip[pf], C[pf])
        qf = fq & ~fp & (lp >= 0)
        np.add.at(U0, iq[qf], A[qf]); np.add.at(U1, iq[qf], Bc[qf])

    pairs(wr, label[:, :-1], label[:, 1:], free[:, :-1], free[:, 1:], idx[:, :-1], idx[:, 1:])
    pairs(wd, label[:-1], label[1:], free[:-1], free[1:], idx[:-1], idx[1:])
    m = np.minimum(U0, U1)
    U0 -= m
    U1 -= m
    s, t = n, n + 1
    nodes = np.arange(n)
    r = np.concatenate([np.full(n, s)[U1 > 0], nodes[U0 > 0]] + rows)
    c = np.concatenate([nodes[U1 > 0], np.full(n, t)[U0 > 0]] + cols)
    k = np.concatenate([U1[U1 > 0], U0[U0 > 0]] + caps)
    G = coo_matrix((k.astype(np.int32), (r, c)), shape=(n + 2, n + 2)).tocsr()
    G.sum_duplicates()
    res = maximum_flow(G, s, t, method='dinic')
    R = (G - res.flow).tocsr()
    R.data = (R.data > 0).astype(np.int8)
    R.eliminate_zeros()
    reach = breadth_first_order(R, s, directed=True, return_predecessors=False)
    inS = np.zeros(n + 2, bool)
    inS[reach] = True
    new = label.copy()
    sw = np.zeros((ny, nx), bool)
    sw[free] = ~inS[:n]
    new[sw] = a
    return new


def solve_labels(D, wr, wd):
    S, ny, nx = D.shape
    big = 10 * SCALE * (D_MAX + 10)
    Di = np.where(np.isfinite(D), np.round(D * SCALE), big).astype(np.int64)
    wri = np.round(wr * SCALE).astype(np.int64)
    wdi = np.round(wd * SCALE).astype(np.int64)
    has = np.isfinite(D).any(axis=0)
    label = np.where(has, np.argmin(Di, axis=0), -1)
    e = energy(Di, wri, wdi, label)
    log = [dict(cycle=0, energy=e)]
    try:
        from scipy.sparse.csgraph import maximum_flow  # noqa: F401
        method = 'alpha-expansion (scipy.sparse.csgraph.maximum_flow, Dinic)'
    except ImportError:
        method = 'ICM from the best data term, three sweeps'
    if method.startswith('ICM'):
        for sweep_i in range(3):
            cost = Di.astype(np.float64).copy()
            for dy, dx, w in ((0, 1, wri), (0, -1, wri), (1, 0, wdi), (-1, 0, wdi)):
                nb = np.full((ny, nx), -2)
                ww = np.zeros((ny, nx))
                if dx == 1:
                    nb[:, :-1] = label[:, 1:]; ww[:, :-1] = w
                elif dx == -1:
                    nb[:, 1:] = label[:, :-1]; ww[:, 1:] = w
                elif dy == 1:
                    nb[:-1] = label[1:]; ww[:-1] = w
                else:
                    nb[1:] = label[:-1]; ww[1:] = w
                for s in range(S):
                    cost[s] += ww * ((nb != s) & (nb >= 0))
            label = np.where(has, np.argmin(cost, axis=0), -1)
            log.append(dict(cycle=sweep_i + 1, energy=energy(Di, wri, wdi, label)))
        return label, method, log
    order = np.argsort(-(Di < big).sum(axis=(1, 2)), kind='stable')
    for cycle in range(1, 6):
        changed = False
        for a in order:
            if not (Di[a] < big).any():
                continue
            new = expand(Di, wri, wdi, label, int(a), big)
            if new is None:
                continue
            en = energy(Di, wri, wdi, new)
            if en > e:
                raise SystemExit(f'expansion raised the energy ({e} -> {en}): the graph is wrong')
            if en < e:
                label, e, changed = new, en, True
        log.append(dict(cycle=cycle, energy=e))
        print(f'  cycle {cycle}: energy {e}', flush=True)
        if not changed:
            break
    return label, method, log


def ranked_lists(D, label, keep, cover):
    """Per block, the stations to colour it from in order: its label, the other candidates by data
    cost, then stations that saw some of it, most first."""
    key = np.where(keep, D, np.inf)
    key = np.minimum(key, np.where(~keep & (cover > 0), 100 + (1 - cover), np.inf))
    lab = np.where(label >= 0, label, 0)
    np.put_along_axis(key, lab[None], -1.0, 0)
    order = np.argsort(key, axis=0, kind='stable')[:RANKED]
    fin = np.isfinite(np.take_along_axis(key, order, 0))
    out = np.where(fin, order, -1).astype(np.int16)
    out[:, label < 0] = -1
    return np.moveaxis(out, 0, -1)


def texel_labels(ranked, visbits, valid, rb):
    """Each texel's station: the first in its block's ranking that saw that texel."""
    H, Wd = valid.shape
    br0, br1, bc0, bc1 = rb
    lab = np.full((H, Wd), -1, np.int16)
    R0, R1 = br0 * B.BLOCK, min(br1 * B.BLOCK, H)
    C0, C1 = bc0 * B.BLOCK, min(bc1 * B.BLOCK, Wd)
    for r0 in range(R0, R1, CHUNK):
        r1 = min(r0 + CHUNK, R1)
        rows = np.arange(r0, r1)
        cols = np.arange(C0, C1)
        rk = ranked[(rows // B.BLOCK)[:, None], (cols // B.BLOCK)[None, :]]
        vis = B.unpack_bits(visbits[:, r0:r1], Wd)[:, :, C0:C1]
        out = np.full((r1 - r0, C1 - C0), -1, np.int16)
        for k in range(rk.shape[-1]):
            s = rk[..., k]
            sv = np.where(s >= 0, s, 0)
            seen = np.take_along_axis(vis, sv[None].astype(np.int64), 0)[0]
            out = np.where((s >= 0) & (out < 0) & seen, s, out)
        out[~valid[r0:r1, C0:C1]] = -1
        lab[r0:r1, C0:C1] = out
    return lab


def clear_views(sequence, tlab, clearbits):
    """With bestview.OCCLUDER_MARGIN set: a texel none of its block's RANKED stations saw clear of an occluder's
    margin takes the first station of the block's sequence that did (`sequence`: block_sequence, every station
    that saw any of the block). Beside a thing that stands proud, the near, sharp stations that lead a block's
    ranking are the ones whose view of the wall passes within its margin, and a station outside the ranking,
    farther off or on the thing's other side, often saw the same texels clear. Such a view is a clear view like
    any other. The sequence is the one doubtful_views asks, so past the ranked six a station comes by how much of
    the block it saw AT ALL. This step first had an order of its own (whole_order, now gone): past the ranked six,
    the block's remaining candidates by data cost, then the other stations by how much of the block they saw
    clear. One sequence replaced it because it is the simpler code and the closest to the first build, not because
    the Saloon's walls showed that order worse (T-739): on the 209 texels where it took another clear station than
    the first build had, the lean towards the first build's view was one wall's, which does not fail after Holm's
    correction over the 24 tests (p 0.94), and the study cannot tell the two orders apart
    (tools/surveyed-rooms/README.md has the figures).
    A block without a label: the borrowed ranking (the nearest labelled block's ranked stations) leads, then the
    at-all half, so a texel a station saw clear there does not become a hole. On a real wall that is not reached.
    A clear texel counts in its station's cover of the block; candidates() keeps, wherever any station's cover is
    above 0, at least one covering station (the best-covering station always covers, and a block left with none
    kept keeps the covering station nearest the consensus); and solve_labels labels every block in which a kept
    station has a finite data cost. The one way found to reach it is degenerate: where more than half of a wall's
    kept views have no Laplacian energy at all (a flat synthetic picture), candidates()' eps is 0, a zero score's
    log is -inf, the Gaussian average carries it to the blocks around, and their data costs come out NaN, so
    blocks every station saw clear go without a label.
    Returns the texel labels and how many texels took a station from outside their block's ranking."""
    r, c = np.nonzero((tlab < 0) & B.unpack_bits(np.bitwise_or.reduce(clearbits, axis=0), tlab.shape[1]))
    out = tlab.copy()
    if len(r):
        o = sequence[r // B.BLOCK, c // B.BLOCK]                 # (n, places): each texel's block's sequence
        first = np.full(len(r), -1, np.int16)
        for k in range(o.shape[1]):                              # the ranked ones again (none of them saw it clear), then the rest
            s = o[:, k]
            sv = np.where(s >= 0, s, 0).astype(np.int64)
            clear = ((clearbits[sv, r, c >> 3] >> (7 - (c & 7))) & 1).astype(bool)
            first = np.where((first < 0) & (s >= 0) & clear, s, first)
        out[r, c] = first
    return out, int((out[r, c] >= 0).sum())


def block_sequence(ranked, label, seenbits, width):
    """With bestview.OCCLUDER_MARGIN set: per block, the stations to ask, in sequence, for a view of a texel that
    none of the block's ranked stations saw clear: first for a clear view (clear_views), and where no station has
    one, for a doubtful view (doubtful_views). First the block's ranked stations, its own first (a block without
    a label has no ranking, and borrows the nearest labelled block's). Then every station by how much of the
    block it saw at all, most first (of equals, the earlier station), and none that saw nothing of it: the
    ranking is of clear views, and beside a thing that stands proud a station can have seen part of a block only
    within the thing's margin. A station may stand in both halves; the first place counts. (Past the ranked six,
    the first step once asked an order of its own; clear_views says what it was.)
    The nearest labelled block is SciPy's (ndimage.distance_transform_edt with return_indices, an exact Euclidean
    transform). Among labelled blocks equally near, which one is borrowed is SciPy's choice: deterministic for a
    given SciPy, but no simple rule (SciPy 1.17 reports the lowest block index on some such ties and not on
    others) and not pinned by this code, so another SciPy could borrow another ranking on those blocks."""
    has = label >= 0
    filled = ranked
    if has.any() and not has.all():
        ii, jj = ndimage.distance_transform_edt(~has, return_distances=False, return_indices=True)
        filled = ranked[ii, jj]
    nby, nbx = label.shape
    seen = np.stack([B.block_sum(B.unpack_bits(bits, width).astype(np.float32), nby, nbx) for bits in seenbits])
    most = np.argsort(-seen, axis=0, kind='stable')
    most = np.moveaxis(np.where(np.take_along_axis(seen, most, 0) > 0, most, -1).astype(np.int16), 0, -1)
    return np.concatenate([filled, most], axis=-1)


def doubtful_views(grid, sts, tlab, stats, sequence):
    """With bestview.OCCLUDER_MARGIN set: a texel that stations saw, but none of them clear of an occluder's margin,
    takes a doubtful view instead of becoming a hole, and counts as seen by that station: the first station of its
    block's sequence that saw it (block_sequence: the block's own stations first, then every station by how much
    of the block it saw at all; clear_views asks the same sequence for a clear view). Every station that saw the
    texel saw some of its block, so each such texel finds one.
    The block's own stations come first because real walls bear that out (T-739; tools/surveyed-rooms/README.md
    has the measurement). Whichever doubtful view is taken, its photograph shows the occluder's edge about as
    often: on the Saloon, about 50 to 52 in 1,000 for this sequence, for the view that passes farthest from the
    occluder, and for either behind a floor of clearance. What the rules measurably differ in is how many texels
    come from a station other than their block's own (texel-sized islands of another station's picture, not
    levelled with their neighbours): taking the farthest view more than doubled them. That those islands are what
    showed, as specks and as a dark band on plaster the block's own station showed even, is the reading the
    README records; it is not proved.
    Only these texels take a doubtful view: one that any station saw clear has a clear view (clear_views), and one
    no station saw at all stays without a label, as it does without the margin.
    Returns the texel labels, the stations' bits to colour from (the clear views and the doubtful views given), and
    how far each doubtful view given passes from the occluder's outline (bestview.occluder_clearance, metres): that
    is reported, and decides nothing."""
    clearbits, seenbits = stats['visbits'], stats['seenbits']
    none_clear = np.bitwise_or.reduce(seenbits, axis=0) & ~np.bitwise_or.reduce(clearbits, axis=0)
    r, c = np.nonzero(B.unpack_bits(none_clear, tlab.shape[1]) & (tlab < 0))
    pick = np.full(len(r), -1, np.int64)
    if len(r):
        o = sequence[r // B.BLOCK, c // B.BLOCK]                # (n, places): the ranking, then every station by how much of the block it saw
        for k in range(o.shape[1]):
            s = o[:, k]
            sv = np.where(s >= 0, s, 0).astype(np.int64)
            saw = (s >= 0) & ((seenbits[sv, r, c >> 3] >> (7 - (c & 7))) & 1).astype(bool)
            pick = np.where((pick < 0) & saw, sv, pick)
    given = pick >= 0                                           # every one of them: each was seen by a station
    r, c, pick = r[given], c[given], pick[given]
    clearance = np.zeros(len(r), np.float32)
    if len(r):
        pts = grid.points(r, c, grid.depth[r, c])
        for si in np.unique(pick):
            k = np.nonzero(pick == si)[0]
            B.wait_while_quiet()
            v = pts[k] - sts[si]['t']
            dist = np.linalg.norm(v, axis=1)
            cos = -(v @ grid.n) / np.maximum(dist, 1e-6)
            clearance[k] = B.occluder_clearance(P.load_depth(sts[si]['id']), v, dist, cos)
    out, bits = tlab.copy(), clearbits.copy()
    out[r, c] = pick
    np.bitwise_or.at(bits, (pick, r, c >> 3), (128 >> (c & 7)).astype(np.uint8))
    return out, bits, clearance


# ---------------------------------------------------------------- 4. depth

def best_three(ranked, keep):
    nby, nbx, K = ranked.shape
    top = np.full((nby, nbx, 3), -1, np.int16)
    slot = np.zeros((nby, nbx), np.int64)
    ii, jj = np.meshgrid(np.arange(nby), np.arange(nbx), indexing='ij')
    for k in range(K):
        s = ranked[..., k].astype(np.int64)
        kept = (s >= 0) & keep[np.where(s >= 0, s, 0), ii, jj]
        put = kept & (slot < 3)
        top[ii[put], jj[put], slot[put]] = s[put]
        slot += put
    return top


def sweep_station(grid, pano, blk_bi, blk_bj, depths):
    """Raw luminance of blocks' 64 texel centres at each swept depth: (n, D, 64) uint8."""
    depth = grid.depth
    H, Wd = depth.shape
    ti = np.repeat(np.arange(B.BLOCK), B.BLOCK)
    tj = np.tile(np.arange(B.BLOCK), B.BLOCK)
    r = np.clip(B.BLOCK * blk_bi[:, None] + ti[None], 0, H - 1).ravel()
    c = np.clip(B.BLOCK * blk_bj[:, None] + tj[None], 0, Wd - 1).ravel()
    d0 = depth[r, c]
    out = np.empty((len(blk_bi), len(depths), B.BLOCK * B.BLOCK), np.uint8)
    for di, dz in enumerate(depths):
        L = pano.lum(grid.points(r, c, d0 + dz), corrected=False)
        out[:, di] = np.clip(np.round(L), 0, 255).astype(np.uint8).reshape(len(blk_bi), -1)
    return out, r, c


def sweep(grid, sts, ranked, keep, stats, rb):
    depth, valid = grid.depth, grid.valid
    H, Wd = depth.shape
    nby, nbx = B.blocks_shape(H, Wd)
    br0, br1, bc0, bc1 = rb
    lum = stats['rgb'] @ B.LUMA
    var = np.maximum(stats['lum2'] - lum ** 2, 0)
    top = best_three(ranked, keep)
    lab0 = np.where(top[..., 0] >= 0, top[..., 0], 0).astype(np.int64)
    tex_std = np.sqrt(np.take_along_axis(var, lab0[None], 0)[0])
    todo = (top[..., 1] >= 0) & (tex_std >= TEXTURE_STD)
    mask = np.zeros((nby, nbx), bool)
    mask[br0:br1, bc0:bc1] = True
    todo &= mask
    cost = np.full((nby, nbx, len(DEPTHS)), np.nan, np.float32)
    bi_all, bj_all = np.nonzero(todo)
    passes = max(1, int(np.ceil(len(bi_all) / PASS_BLOCKS)))
    edges = np.quantile(bj_all, np.linspace(0, 1, passes + 1)) if len(bj_all) else [0, 0]
    for p in range(passes):
        sel = (bj_all >= edges[p]) & ((bj_all < edges[p + 1]) if p < passes - 1 else (bj_all <= edges[p + 1]))
        bi, bj = bi_all[sel], bj_all[sel]
        nb = len(bi)
        if nb == 0:
            continue
        t0 = time.time()
        tops = top[bi, bj]
        samples = np.zeros((nb, 3, len(DEPTHS), B.BLOCK * B.BLOCK), np.uint8)
        okm = np.zeros((nb, 3, B.BLOCK * B.BLOCK), bool)
        need = [int(s) for s in np.unique(tops[tops >= 0])]
        with ThreadPoolExecutor(B.threads()) as pool:
            for s in need:
                B.wait_while_quiet()
                blk, rank = np.nonzero(tops == s)
                pano = B.Pano(sts[s])
                pano.lum16()
                parts = np.array_split(np.arange(len(blk)), max(1, int(np.ceil(len(blk) / 2000))))

                def work(ix):
                    out, r, c = sweep_station(grid, pano, bi[blk[ix]], bj[blk[ix]], DEPTHS)
                    seen = ((stats['visbits'][s, r, c >> 3] >> (7 - (c & 7))) & 1).astype(bool) & valid[r, c]
                    samples[blk[ix], rank[ix]] = out
                    okm[blk[ix], rank[ix]] = seen.reshape(len(ix), -1)
                list(pool.map(work, parts))
                pano.close()
        for k0 in range(0, nb, 2000):
            k1 = min(k0 + 2000, nb)
            x = samples[k0:k1].astype(np.float32)                 # (b, 3, D, n)
            have = tops[k0:k1] >= 0                               # (b, 3)
            ok = okm[k0:k1] & have[..., None]
            allok = ok.sum(axis=1) == have.sum(axis=1)[:, None]  # texels every used station saw
            w = (ok & allok[:, None, :]).astype(np.float32)
            mu = (x[:, :, K0] * w).sum(-1) / np.maximum(w.sum(-1), 1)
            xn = x / np.maximum(mu, 1.0)[:, :, None, None]
            wn = w[:, :, None, :]
            cnt = np.maximum(wn.sum(axis=1), 1)
            m = (xn * wn).sum(axis=1) / cnt
            v = (((xn - m[:, None]) ** 2) * wn).sum(axis=1) / cnt
            a = allok.astype(np.float32)[:, None, :]
            disagree = (v * a).sum(-1) / np.maximum(a.sum(-1), 1)
            tm = (xn[:, :, K0] * w).sum(-1) / np.maximum(w.sum(-1), 1)
            tv = (((xn[:, :, K0] - tm[..., None]) ** 2) * w).sum(-1) / np.maximum(w.sum(-1), 1)
            tex = np.nanmean(np.where(have, tv, np.nan), axis=1)
            cost[bi[k0:k1], bj[k0:k1]] = disagree / np.maximum(tex, 1e-6)[:, None]
        print(f'  depth pass {p + 1}/{passes}: {nb} blocks, {len(need)} stations, {time.time() - t0:.1f} s', flush=True)
    return cost, todo


def depth_field(cost, todo):
    """The chosen depth offset per block. Where the sweep has a clear minimum, it is located between
    the 2 mm steps by a parabola through its neighbours; those measurements, weighted by how clear
    they are, are fitted with a membrane (DEPTH_SMOOTH between neighbouring blocks, drawn weakly to
    the wall's median), so the offset varies smoothly over the relief: a jump between neighbouring
    blocks would warp the photograph between them."""
    from scipy.sparse import coo_matrix, diags
    from scipy.sparse.linalg import spsolve
    nby, nbx, nd = cost.shape
    c = np.where(np.isfinite(cost), cost, np.inf)
    kmin = np.argmin(c, axis=-1)
    cmin = np.nanmin(cost, axis=-1)
    cmed = np.nanmedian(cost, axis=-1)
    contrast = np.where(todo, (cmed - cmin) / np.maximum(cmed, 1e-6), 0)
    reliable = todo & (contrast >= 0.2) & (cmin <= 0.6)
    if not reliable.any():
        return np.zeros((nby, nbx), np.float32), reliable, contrast, 0.0
    k = np.clip(kmin, 1, nd - 2)
    cl = np.take_along_axis(c, (k - 1)[..., None], -1)[..., 0]
    c0 = np.take_along_axis(c, k[..., None], -1)[..., 0]
    cr = np.take_along_axis(c, (k + 1)[..., None], -1)[..., 0]
    curv = cl - 2 * c0 + cr
    off = np.where((curv > 1e-9) & np.isfinite(curv) & (kmin == k), 0.5 * (cl - cr) / np.maximum(curv, 1e-9), 0.0)
    step = float(DEPTHS[1] - DEPTHS[0])
    meas = DEPTHS[kmin] + np.clip(off, -0.5, 0.5) * step
    w = np.where(reliable, np.clip(contrast / 0.5, 0, 1), 0.0)
    base = float(np.median(meas[reliable]))
    n = nby * nbx
    idx = np.arange(n).reshape(nby, nbx)
    a = np.concatenate([idx[:, :-1].ravel(), idx[:-1].ravel()])
    b = np.concatenate([idx[:, 1:].ravel(), idx[1:].ravel()])
    L = coo_matrix((np.full(len(a), -DEPTH_SMOOTH), (a, b)), shape=(n, n))
    L = L + L.T
    deg = -np.asarray(L.sum(axis=1)).ravel()
    eps = 1e-3
    M = (L + diags(deg + w.ravel() + eps)).tocsc()
    rhs = w.ravel() * meas.ravel() + eps * base
    delta = spsolve(M, rhs).reshape(nby, nbx)
    return delta.astype(np.float32), reliable, contrast, base


# ---------------------------------------------------------------- main

def same_margin(path, stats):
    """Refuses a --stats-cache made with another occluder margin than this run's: its views were counted by another
    rule. Statistics made with a margin record it; statistics made without one hold none of the margin's arrays."""
    made = float(stats['occluder_margin']) if 'occluder_margin' in stats else None if 'seenbits' in stats else 0.0
    if made != B.OCCLUDER_MARGIN:
        was = 'an occluder margin they do not record' if made is None else f'an occluder margin of {made:g} m'
        raise SystemExit(f"{path}: these statistics were made with {was}; this run's is {B.OCCLUDER_MARGIN:g} m. "
                         'Remove the file to have them made again.')


def main():
    args = parse()
    B.below_normal_priority()
    B.use_data(args.data)
    t0 = time.time()
    wall = args.wall
    grid = B.Grid(wall)
    depth, valid = grid.depth, grid.valid
    H, Wd = depth.shape
    sts = B.P.stations()
    rb = region_blocks(args, grid)
    print(f'{wall}: {H} x {Wd} texels, blocks {rb}', flush=True)
    if args.stats_cache and os.path.exists(args.stats_cache):
        z = np.load(args.stats_cache)
        stats = {k: z[k] for k in z.files}
        same_margin(args.stats_cache, stats)
    else:
        stats = statistics(grid, sts, rb)
        if args.stats_cache:
            np.savez(args.stats_cache, **stats)
    t1 = time.time()
    cand = candidates(stats)
    wr, wd = potts_weights(grid, np.isfinite(cand['D']).any(axis=0))
    label, method, log = solve_labels(cand['D'], wr, wd)
    ranked = ranked_lists(cand['D'], label, cand['keep'], stats['cover'])
    tlab = texel_labels(ranked, stats['visbits'], valid, rb)
    extra, margin = {}, None
    if B.OCCLUDER_MARGIN > 0:               # then stats['visbits'] holds the clear views, and same_margin() has vouched for a cache
        sequence = block_sequence(ranked, label, stats['seenbits'], valid.shape[1])        # one sequence for both steps
        tlab, outside = clear_views(sequence, tlab, stats['visbits'])
        clear = int((tlab >= 0).sum())
        tlab, bits, clearance = doubtful_views(grid, sts, tlab, stats, sequence)
        extra = dict(seenbits=stats['seenbits'], clearbits=stats['visbits'])
        stats['visbits'] = bits
        left_out, capped = (int(x) for x in stats['views_left_out'])
        mm = dict(least=float(clearance.min()), median=float(np.median(clearance)), greatest=float(clearance.max())) if len(clearance) else {}
        margin = dict(metres=B.OCCLUDER_MARGIN, cubemap_texels_at_most=B.MARGIN_TEXELS,
                      views_left_out=left_out, views_left_out_where_the_margin_was_capped=capped,
                      texels_labelled_clear=clear, texels_given_a_clear_view_from_outside_the_ranking=outside,
                      texels_given_a_doubtful_view=len(clearance),
                      doubtful_view_clearance_mm={k: round(x * 1000, 1) for k, x in mm.items()})
    t2 = time.time()
    cost, todo = sweep(grid, sts, ranked, cand['keep'], stats, rb)
    delta, reliable, contrast, base = depth_field(cost, todo)
    t3 = time.time()
    os.makedirs(args.out, exist_ok=True)
    ids = [s['id'] for s in sts]
    np.savez_compressed(os.path.join(args.out, f'labels-{wall}.npz'),
                        stations=np.array(ids), label=label.astype(np.int16), ranked=ranked, texel_label=tlab,
                        delta=delta, reliable=reliable, todo=todo, sweep_cost=cost.astype(np.float16),
                        cover=stats['cover'].astype(np.float16), rgb=stats['rgb'].astype(np.float32), lum2=stats['lum2'].astype(np.float32),
                        lap=stats['lap'], foot=np.where(np.isfinite(stats['foot']), stats['foot'], 0).astype(np.float32),
                        visbits=stats['visbits'], glare=cand['glare'], occl=cand['occl'], keep=cand['keep'], glare_changed=cand['glare_changed'],
                        D=np.where(np.isfinite(cand['D']), cand['D'], -1).astype(np.float32),
                        region=np.array(rb), depths=DEPTHS, **extra)
    has = label >= 0
    share = {ids[s]: round(float((label[has] == s).mean()), 4) for s in np.unique(label[has])}
    share = dict(sorted(share.items(), key=lambda kv: -kv[1]))
    lab_d = np.take_along_axis(np.where(np.isfinite(cand['D']), cand['D'], 0), np.where(has, label, 0)[None], 0)[0]
    seams = int((label[:, :-1] != label[:, 1:])[has[:, :-1] & has[:, 1:]].sum() + (label[:-1] != label[1:])[has[:-1] & has[1:]].sum())
    report = dict(wall=wall, blocks=[int(x) for x in label.shape], region_blocks=[int(x) for x in rb], method=method, energy=log,
                  params=dict(cover_min=COVER_MIN, glare_mad=GLARE_MAD, potts=POTTS, potts_edge=POTTS_EDGE, edge_step_m=EDGE_STEP, score_sigma=SCORE_SIGMA, glare_w=GLARE_W, glare_free=GLARE_FREE, depth_smooth=DEPTH_SMOOTH,
                              foot_ref_mm=FOOT_REF_MM, d_max=D_MAX, depths_m=[float(x) for x in DEPTHS], texture_std=TEXTURE_STD),
                  labelled_blocks=int(has.sum()), label_share=share,
                  candidates_per_block_median=float(np.median(cand['keep'].sum(axis=0)[has])) if has.any() else 0,
                  glare_rejections=int(cand['glare'].sum()), occluder_rejections=int(cand['occl'].sum()),
                  blocks_where_glare_changed_the_choice=int((cand['glare_changed'] & has).sum()),
                  label_data_cost_median=float(np.median(lab_d[has])) if has.any() else 0,
                  label_data_cost_p90=float(np.percentile(lab_d[has], 90)) if has.any() else 0,
                  seams=seams, texels_labelled=int((tlab >= 0).sum()), texels_valid=int(valid.sum()),
                  sweep=dict(blocks=int(todo.sum()), reliable=int(reliable.sum()), base_m=round(float(base), 4),
                             delta_mm_percentiles={p: round(float(np.percentile(delta[todo], p) * 1000), 1) for p in (5, 25, 50, 75, 95)} if todo.any() else {}),
                  seconds=dict(statistics=round(t1 - t0, 1), labels=round(t2 - t1, 1), depth=round(t3 - t2, 1)), peak_mb=B.peak_mb())
    if margin is not None:
        report['occluder_margin'] = margin
    B.save_json(os.path.join(args.out, f'labels-{wall}.json'), report)
    print(json.dumps({k: report[k] for k in ('labelled_blocks', 'glare_rejections', 'occluder_rejections', 'blocks_where_glare_changed_the_choice',
                                             'label_data_cost_median', 'seams', 'sweep', 'seconds', 'peak_mb')}), flush=True)


if __name__ == '__main__':
    main()
