"""T1: the new steps' functions against the old scripts' own, on random and synthetic arrays.

Old functions are taken from the old scripts' source (legacy.old_function) or imported
(window-relief.py, wall-depth.py), so each comparison runs the old code itself. Everything must be
bit for bit equal. The GHR1 comparison runs the old relief-mesh.mjs (copied byte for byte beside
a shim modules.mjs) against relief-mesh-room.mjs; it needs a node install with meshoptimizer
(SURVEYED_ROOMS_NODE_ROOT, default: the checkout these tools are in) and is skipped without one.
"""
import collections
import contextlib
import io
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOMS = os.path.dirname(HERE)
sys.path.insert(0, ROOMS)
sys.path.insert(0, HERE)
import ghr1  # noqa: E402
import roomlib  # noqa: E402
import synth  # noqa: E402
from roombuild import atlas, corners, floor, legacy, overhead, relief, things, windows  # noqa: E402
from roombuild.context import Room  # noqa: E402

SCRATCH = os.environ.get("SURVEYED_ROOMS_TEST_SCRATCH", os.path.join(tempfile.gettempdir(), "surveyed-rooms-tests"))
T1 = os.path.join(SCRATCH, "t1")
NODE_ROOT = os.environ.get("SURVEYED_ROOMS_NODE_ROOT", os.path.dirname(os.path.dirname(ROOMS)))
GH = Room(os.path.join(ROOMS, "grand-hall.room.json"), work=ROOMS)
SALOON = Room(os.path.join(ROOMS, "saloon.room.json"), work=ROOMS)


def old(script, names, **extra):
    ns = dict(np=np, Image=Image, ImageFilter=ImageFilter, os=os, json=json, **extra)
    return legacy.old_function(legacy.survey_path(script), names, ns)


def same(a, b):
    a, b = np.asarray(a), np.asarray(b)
    return a.shape == b.shape and a.dtype == b.dtype and np.ascontiguousarray(a).tobytes() == np.ascontiguousarray(b).tobytes()


def node_ready():
    return os.path.isdir(os.path.join(NODE_ROOT, "packages", "reconstruction-foundry", "node_modules", "meshoptimizer"))


class Atlas(unittest.TestCase):
    def test_fills_are_pack_atlas_own_and_patches_match(self):
        pa = old("pack-atlas.py", ["SRC_PPM", "SRC_TOP", "fill", "fill_sparse", "px", "patch"])
        own = legacy.pack_atlas_functions()
        rng = np.random.default_rng(1)
        img = (rng.random((1410, 4228, 3)) * 255).astype(np.float32)
        valid = rng.random((1410, 4228)) > 0.01
        valid[:, 100:140] = False
        a = pa["fill"](img, valid)
        self.assertTrue(same(a, own["fill"](img, valid, atlas.FILL_PASSES)))
        self.assertTrue(same(pa["fill_sparse"](img, valid, 80), own["fill_sparse"](img, valid, 2 * atlas.FILL_PASSES)))
        self.assertFalse(same(a, img), "the fill changed nothing")
        for wall, u0, u1, v0, v1, mode, arg in GH.patches("photo"):
            x, y = a.copy(), a.copy()
            x = pa["patch"](x, u0, u1, v0, v1, mode, arg, wall["length"])
            y = atlas.patch(y, u0, u1, v0, v1, mode, arg, wall["length"], 10, 200.0, 7.0)
            self.assertTrue(same(x, y), f"patch on {wall['id']} {mode}")
            self.assertFalse(same(x, a), "the patch changed nothing")
        # at the 2.5 mm orthophoto's scale, as pack-atlas.py calls it (feather and ppm doubled), on the shorter walls
        fine = (rng.random((2820, 4236, 3)) * 255).astype(np.float32)
        for wall, u0, u1, v0, v1, mode, arg in GH.patches("photo"):
            if wall["length"] < 15:
                x = pa["patch"](fine.copy(), u0, u1, v0, v1, mode, arg, wall["length"], feather=20, ppm=400.0)
                y = atlas.patch(fine.copy(), u0, u1, v0, v1, mode, arg, wall["length"], 20, 400.0, 7.0)
                self.assertTrue(same(x, y), f"2.5 mm patch on {wall['id']} {mode}")
                self.assertFalse(same(x, fine), "the patch changed nothing")

    def test_copy_patch_takes_the_other_wall(self):
        rng = np.random.default_rng(2)
        target = np.zeros((400, 600, 3), np.float32)
        source = (rng.random((400, 600, 3)) * 255).astype(np.float32)
        for mirror in (False, True):
            out = atlas.patch(target.copy(), 0.0, 1.0, 0.0, 1.0, "copy", (None, 1.5, mirror), 3.0, 0, 200.0, 2.0, source=source)
            want = source[200:400, 300:500]
            self.assertTrue(np.array_equal(out[200:400, 0:200], want[:, ::-1] if mirror else want))

    def test_overhead_fill_matches_pack_overhead(self):
        po = old("pack-overhead.py", ["fill"])
        rng = np.random.default_rng(3)
        img = rng.random((300, 500, 3)).astype(np.float32)
        valid = rng.random((300, 500)) > 0.3
        self.assertTrue(same(po["fill"](img, valid), overhead.fill(img, valid)))

    def test_shelf_packing_of_the_saloon(self):
        lay = atlas.layout(SALOON)
        self.assertEqual((lay["width"], lay["height"], lay["row"], lay["packing"]), (4096, 2304, 1111, "next-fit"))
        self.assertEqual(len(lay["strips"]), 12)
        boxes = [(s["x"], s["y"], s["x"] + s["w"], s["y"] + lay["row"]) for s in lay["strips"]]
        for i, a in enumerate(boxes):
            self.assertTrue(a[2] <= 4096 and a[3] <= 2304)
            for b in boxes[i + 1:]:
                self.assertFalse(a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3], f"{a} overlaps {b}")
        for s in lay["strips"]:
            self.assertEqual(s["w"], int(np.ceil(s["wall"]["length"] * 200)))

    def test_gutters_repeat_the_edges(self):
        lay = dict(row=4, strips=[dict(x=0, y=0, w=3), dict(x=5, y=0, w=2), dict(x=0, y=6, w=4)])
        rgb = np.zeros((12, 10, 3), np.float32)
        alpha = np.zeros((12, 10), np.float32)
        rgb[0:4, 0:3] = 1; rgb[0:4, 5:7] = 2; rgb[6:10, 0:4] = 3
        atlas._fill_gutters(rgb, alpha, lay)
        self.assertTrue((rgb[0:4, 3, 0] == 1).all() and (rgb[0:4, 4, 0] == 2).all() and (rgb[0:4, 7:, 0] == 2).all())
        self.assertTrue((rgb[4, :, 0] == rgb[3, :, 0]).all() and (rgb[5, :, 0] == rgb[6, :, 0]).all())
        self.assertTrue((rgb[6:10, 4:, 0] == 3).all())


class Relief(unittest.TestCase):
    def setUp(self):
        self.wd = old("wall-depth.py", ["PPM", "TOP", "px", "patch", "CORNER_ZONE", "INTRUSION", "clear_corner_intrusions", "fill", "denoise"])
        rng = np.random.default_rng(4)
        D = (rng.normal(size=(1410, 2118)) * 0.05).astype(np.float32)
        D[rng.random(D.shape) < 0.01] = np.nan
        D[200:400, 10:150] = 0.85            # a neighbour's bench end-on in the left corner zone
        D[600:700, 2000:2100] = 0.95
        self.D = D

    def test_fill_and_denoise_are_wall_depths_own(self):
        wd = legacy.wall_depth()
        filled = wd.fill(self.D)
        self.assertTrue(same(self.wd["fill"](self.D), filled))
        keep = np.zeros(self.D.shape, bool); keep[:, :500] = True
        self.assertTrue(same(self.wd["denoise"](filled, keep), relief.denoise_range(filled, keep, -1.2, 1.2)))

    def test_corner_intrusions_match(self):
        filled = np.clip(self.wd["fill"](self.D), -1.0, 0.9)
        a = self.wd["clear_corner_intrusions"](filled.copy(), 10.59)
        b = relief.clear_corner_intrusions(filled.copy(), 10.59, 200.0)
        self.assertTrue(same(a, b))
        self.assertFalse(same(a, filled))
        left_kept = relief.clear_corner_intrusions(filled.copy(), 10.59, 200.0, skip=(True, False))
        self.assertTrue(same(left_kept[:, :180], filled[:, :180]))           # B9: that end untouched
        short = relief.clear_corner_intrusions(filled.copy(), 10.59, 200.0, short=True)
        self.assertTrue((short[200:400, 10:150] == 0).all())                  # B8: reference 0

    def test_patches_and_recess_match(self):
        filled = self.wd["fill"](self.D)
        D = np.concatenate([filled, filled], 1)[:, :4228]
        for wall, u0, u1, v0, v1, mode, arg in GH.patches("relief"):
            x, y = D.copy(), D.copy()
            self.wd["patch"](x, u0, u1, v0, v1, mode, arg)
            relief.patch(y, u0, u1, v0, v1, mode, arg, 200.0, 7.0)
            self.assertTrue(same(x, y), f"relief patch on {wall['id']}")
        (wall, u0, u1, v0, v1, depth), = GH.recesses("relief")
        self.assertEqual([self.wd["px"](u0, v0), self.wd["px"](u1, v1)], [relief.px(u0, v0, 200.0, 7.0), relief.px(u1, v1, 200.0, 7.0)])


class Floor(unittest.TestCase):
    def test_blurs_match_flatten_floor(self):
        ff = old("flatten-floor.py", ["gauss1d", "blur", "masked_blur"])
        rng = np.random.default_rng(5)
        a = rng.random((127, 254, 3))
        m = (rng.random((127, 254)) > 0.2).astype(np.float64)
        for s in (0.7, 3.0, 9.5):
            self.assertTrue(same(ff["gauss1d"](s), floor.gauss1d(s)))
            self.assertTrue(same(ff["blur"](a, s), floor.blur(a, s)))
            self.assertTrue(same(ff["blur"](m, s), floor.blur(m, s)))
            self.assertTrue(same(ff["masked_blur"](a, m, s), floor.masked_blur(a, m, s)))

    def test_flatten_and_pack_floor_match_the_scripts(self):
        work = os.path.join(T1, "floor")
        shutil.rmtree(work, ignore_errors=True)
        for side in ("old", "new"):
            os.makedirs(os.path.join(work, side, "proj"))
        rng = np.random.default_rng(6)
        h, w = 127, 254
        rgb = (0.3 + 0.1 * rng.random((h, w, 3))).astype(np.float32)
        weight = (rng.random((h, w)) > 0.05).astype(np.float32)
        for side in ("old", "new"):
            np.savez_compressed(os.path.join(work, side, "proj", "floor.npz"), rgb=rgb, weight=weight)
            with open(os.path.join(work, side, "proj", "floor-patches.json"), "w") as f:
                json.dump([dict(id="scan_001", x=-2.0, z=1.0, height=1.5, radius_deg=12.0)], f, indent=1)
        cmd = [sys.executable, "-X", "utf8", os.path.join(HERE, "run_old.py")]
        subprocess.run(cmd + [legacy.survey_path("flatten-floor.py"), "proj/floor.npz", "proj/floor-flat.npz", "12"], cwd=os.path.join(work, "old"), check=True, capture_output=True)
        subprocess.run(cmd + [legacy.survey_path("pack-floor.py"), "proj/floor-flat.npz", "proj"], cwd=os.path.join(work, "old"), check=True, capture_output=True)
        here = os.getcwd()
        os.chdir(os.path.join(work, "new"))
        try:
            floor.flatten(GH, "proj/floor.npz", "proj/floor-flat.npz", 12.0)
            floor.pack(GH, "proj/floor-flat.npz", "proj")
        finally:
            os.chdir(here)
        a, b = np.load(os.path.join(work, "old", "proj", "floor-flat.npz")), np.load(os.path.join(work, "new", "proj", "floor-flat.npz"))
        self.assertTrue(same(a["rgb"], b["rgb"]) and same(a["weight"], b["weight"]))
        self.assertFalse(same(a["rgb"], rgb), "flatten changed nothing")
        for name in ("floor-2560.webp", "floor-1280.webp"):
            with open(os.path.join(work, "old", "proj", name), "rb") as f1, open(os.path.join(work, "new", "proj", name), "rb") as f2:
                self.assertEqual(f1.read(), f2.read(), name)

    # floor.patch_floor (gate B29) on a made-up floor of 3 x 2 m from x -1.5 and z 1.0: column j is x -1.5 + (j + 0.5) / ppm,
    # row i is z 1.0 - (i + 0.5) / ppm.
    X0, Z1 = -1.5, 1.0

    def made_up_floor(self, ppm, seed=29):
        return np.random.default_rng(seed).random((2 * ppm, 3 * ppm, 3))

    def test_a_floor_patch_is_the_floor_a_stated_way_off_feathered_inward(self):
        """The rectangle x 0.0..0.5 by z -0.2..0.2 takes the floor 0.6 m towards -x and 0.3 m towards +z. Inside the
        rectangle less its feather the result is the source's texels exactly; outside it nothing changes, exactly;
        between, each texel is a blend of what lay there and the source, as far in from the nearest edge as
        atlas.patch's ramp says: nothing on the edge's own texels, everything from 5 cm in."""
        for ppm in (100, 120, 20):
            F = self.made_up_floor(ppm)
            before = F.copy()
            out = floor.patch_floor(F, [(0.0, 0.5, -0.2, 0.2, -0.6, 0.3)], self.X0, self.Z1, float(ppm))
            self.assertTrue(same(F, before), "the floor handed in was changed")
            r0, r1, c0, c1 = round(0.8 * ppm), round(1.2 * ppm), round(1.5 * ppm), round(2.0 * ppm)
            up, left = round(0.3 * ppm), round(0.6 * ppm)                  # + z is up the image
            was, src, got = F[r0:r1, c0:c1], F[r0 - up:r1 - up, c0 - left:c1 - left], out[r0:r1, c0:c1]
            feather = round(0.05 * ppm)                                     # 5, 6 and 1 texels
            self.assertEqual(feather, roomlib.FLOOR_PATCH_FEATHER * ppm)
            # how many texels in from the rectangle's nearest edge each texel lies (0 along the edge itself)
            depth = np.minimum.outer(np.minimum(np.arange(r1 - r0), np.arange(r1 - r0)[::-1]),
                                     np.minimum(np.arange(c1 - c0), np.arange(c1 - c0)[::-1]))
            inside, edge = depth >= feather, depth == 0
            self.assertTrue(inside.any() and edge.any())
            self.assertTrue(same(got[inside], src[inside]), f"{ppm} px/m: not the source's texels inside the feather")
            self.assertTrue(same(got[edge], was[edge]), f"{ppm} px/m: the edge's own texels changed")
            outside = np.ones(F.shape[:2], bool)
            outside[r0:r1, c0:c1] = False
            self.assertTrue(same(out[outside], F[outside]), f"{ppm} px/m: a texel outside the rectangle changed")
            alpha = np.clip(depth / feather, 0, 1)[..., None]
            self.assertTrue(np.allclose(got, was * (1 - alpha) + src * alpha, rtol=0, atol=1e-15))
            band = ~inside & ~edge
            if ppm > 20:                                                     # at 20 px/m the feather is the edge's texels alone
                self.assertTrue(band.any())
                low, high = np.minimum(was, src)[band], np.maximum(was, src)[band]
                self.assertTrue(np.all((got[band] > low) & (got[band] < high)), "a texel of the feather is not between the two")
                # one texel further in, a texel holds more of the source: 1/5 a texel at 100 px/m, 1/6 at 120
                row = (r1 - r0) // 2
                share = (got[row, :feather + 1, 0] - was[row, :feather + 1, 0]) / (src[row, :feather + 1, 0] - was[row, :feather + 1, 0])
                self.assertTrue(np.allclose(share, np.arange(feather + 1) / feather))

    def test_floor_patches_take_from_the_floor_as_it_was(self):
        """Every patch takes from the floor as it was handed in. A patch whose source is another patch's rectangle
        gets what lay there before, whichever is listed first; where two rectangles overlap, the later lies over
        the earlier; and the edges and the offset are rounded to whole texels."""
        ppm = 100
        F = self.made_up_floor(ppm)
        a = (0.0, 0.5, -0.2, 0.2, -0.6, 0.3)         # takes from x -0.6..-0.1, z 0.1..0.5
        b = (-1.2, -0.7, -0.6, -0.2, 1.2, 0.4)       # takes from a's own rectangle
        inner = (slice(5, -5), slice(5, -5))
        for order in ([a, b], [b, a]):
            out = floor.patch_floor(F, order, self.X0, self.Z1, float(ppm))
            self.assertTrue(same(out[120:160, 30:80][inner], F[80:120, 150:200][inner]), "b took a's work, not the floor as it was")
            self.assertTrue(same(out[80:120, 150:200][inner], F[50:90, 90:140][inner]))
        self.assertTrue(same(floor.patch_floor(F, [a, b], self.X0, self.Z1, float(ppm)), floor.patch_floor(F, [b, a], self.X0, self.Z1, float(ppm))))
        # c overlaps a's right half and takes from elsewhere: listed after a it lies over a there, listed before it a lies over c
        c = (0.25, 0.75, -0.2, 0.2, 0.0, -0.5)
        over = (slice(85, 115), slice(180, 195))      # full strength in both: 5 texels inside each one's edges
        self.assertTrue(same(floor.patch_floor(F, [a, c], self.X0, self.Z1, float(ppm))[over], F[135:165, 180:195]))
        self.assertTrue(same(floor.patch_floor(F, [c, a], self.X0, self.Z1, float(ppm))[over], F[55:85, 120:135]))
        # x 0.004..0.496 is columns 150 to 200 still, and 0.604 m is 60 texels
        rounded = floor.patch_floor(F, [(0.004, 0.496, -0.204, 0.196, -0.604, 0.296)], self.X0, self.Z1, float(ppm))
        self.assertTrue(same(rounded, floor.patch_floor(F, [a], self.X0, self.Z1, float(ppm))))
        self.assertTrue(same(floor.patch_floor(F, [], self.X0, self.Z1, float(ppm)), F))

    def test_a_floor_patch_off_the_photograph_is_refused(self):
        """check_room holds a patch's texels and its source's inside the photograph; the function itself stops at the
        photograph's edge rather than wrap round it or copy less than it was asked."""
        F = self.made_up_floor(100)
        for patch, want in (((1.2, 1.7, -0.2, 0.2, -0.6, 0.0), "floor-patch x 1.2..1.7, z -0.2..0.2: not a rectangle of the floor photograph"),
                            ((0.0, 0.5, -0.2, 0.2, 0.0, -1.0), "its source, +0 m along x and -1 m along z, reaches outside the floor photograph"),
                            ((0.0, 0.5, -0.2, 0.2, 1.2, 0.0), "its source, +1.2 m along x and +0 m along z, reaches outside the floor photograph"),
                            ((0.5, 0.0, -0.2, 0.2, -0.6, 0.0), "not a rectangle of the floor photograph")):
            with self.assertRaises(ValueError) as caught:
                floor.patch_floor(F, [patch], self.X0, self.Z1, 100.0)
            self.assertIn(want, str(caught.exception))

    def test_a_floor_patchs_texels_are_worked_out_in_one_place(self):
        """roomlib.floor_patch_texels rounds each edge of the rectangle and each part of the offset to a whole texel
        on its own, and patch_floor lays exactly the texels it gives: nothing outside them changes, and inside their
        feather they are the floor the texel offset away. The metres do not say which texels: from x -1.5 at 100
        texels a metre, x 0.006..0.506 is columns 151 to 200 and 0.996 m is 100 columns, so the source's last column
        is 300, though 0.506 + 0.996 m is 300.2 columns from x -1.5 and its last would be 299."""
        self.assertEqual(roomlib.floor_patch_texels(self.X0, self.Z1, 100.0, 0.0, 0.5, -0.2, 0.2, -0.6, 0.3), (150, 200, 80, 120, -60, -30))
        self.assertEqual(roomlib.floor_patch_texels(self.X0, self.Z1, 100.0, 0.006, 0.506, -0.2, 0.2, 0.996, 0.0), (151, 201, 80, 120, 100, 0))
        rng = np.random.default_rng(31)
        laid = 0
        for ppm in (100.0, 120.0, 133.3, 20.0):
            F = self.made_up_floor(int(ppm))                         # 3 x 2 m at 100, 120 and 20; a texel short of it at 133.3
            h, w = F.shape[:2]
            for _ in range(60):
                xa, za = rng.uniform(-1.4, 0.6), rng.uniform(-0.9, 0.2)
                patch = (xa, xa + rng.uniform(0.15, 0.7), za, za + rng.uniform(0.15, 0.7), rng.uniform(-0.9, 0.9), rng.uniform(-0.6, 0.6))
                c0, c1, r0, r1, sc, sr = roomlib.floor_patch_texels(self.X0, self.Z1, ppm, *patch)
                if not (0 <= c0 and c1 <= w and 0 <= r0 and r1 <= h and 0 <= c0 + sc and c1 + sc <= w and 0 <= r0 + sr and r1 + sr <= h):
                    with self.assertRaises(ValueError):
                        floor.patch_floor(F, [patch], self.X0, self.Z1, ppm)
                    continue
                out = floor.patch_floor(F, [patch], self.X0, self.Z1, ppm)
                outside = np.ones((h, w), bool)
                outside[r0 + 1:r1 - 1, c0 + 1:c1 - 1] = False           # the edge's own texels take nothing
                self.assertTrue(same(out[outside], F[outside]), f"{ppm} px/m {patch}: a texel outside the helper's rectangle changed")
                inner = int(np.ceil(roomlib.FLOOR_PATCH_FEATHER * ppm))
                if min(c1 - c0, r1 - r0) >= roomlib.floor_patch_least(ppm):
                    self.assertTrue(same(out[r0 + inner:r1 - inner, c0 + inner:c1 - inner],
                                         F[r0 + sr + inner:r1 + sr - inner, c0 + sc + inner:c1 + sc - inner]), f"{ppm} px/m {patch}")
                    laid += 1
        self.assertGreater(laid, 60)

    def test_the_least_floor_patch_has_one_texel_at_full_strength(self):
        """roomlib.floor_patch_least is the fewest texels across that patch_floor lays one of at full strength, each
        way: with one fewer the strongest texel takes less than all of its source. At 120 texels a metre that is 13,
        and a rectangle of 12 (0.10 m, twice the feather) takes five sixths at most."""
        self.assertEqual([roomlib.floor_patch_least(ppm) for ppm in (20, 100, 101, 120)], [3, 11, 13, 13])
        for ppm in (7.0, 20.0, 50.0, 100.0, 101.0, 120.0, 133.3, 240.0):
            least = roomlib.floor_patch_least(ppm)
            for n in range(1, least + 3):
                # a floor of n texels of nothing beside n of 1.0, long enough the other way: the first n take the second
                long = 2 * least + 5
                F = np.zeros((long, 2 * n, 1))
                F[:, n:] = 1.0
                across = floor.patch_floor(F, [(0.0, n / ppm, 0.0, long / ppm, n / ppm, 0.0)], 0.0, long / ppm, ppm)[:, :n]
                # and the same floor turned: the top n rows take the n below them
                down = floor.patch_floor(F.transpose(1, 0, 2), [(0.0, long / ppm, n / ppm, 2 * n / ppm, 0.0, -n / ppm)], 0.0, 2 * n / ppm, ppm)[:n]
                for strongest in (float(across.max()), float(down.max())):
                    self.assertEqual(strongest == 1.0, n >= least, f"{ppm} px/m, {n} texels: {strongest}")
                    if ppm == 120.0 and n == 12:
                        self.assertAlmostEqual(strongest, 5 / 6)

    @staticmethod
    def made_up_room(vertices, ppm, *patches):
        """As much of a config as check_room.check_floor_patch reads, with (x0, x1, z0, z1, dx, dz) floor patches."""
        edits = [dict(type="floor-patch", x=[xa, xb], z=[za, zb], **{"from": dict(dx=dx, dz=dz)}) for xa, xb, za, zb, dx, dz in patches]
        return dict(walls=dict(vertices=vertices), edits=edits, survey=dict(floorPhoto=dict(ppm=ppm)))

    def checked_and_laid(self, room):
        """(what check_room says of the room's first floor patch, what patch_floor says of it on the room's own
        photograph: None when it is laid)."""
        import check_room  # noqa: PLC0415
        rep = check_room.Report()
        e = room["edits"][0]
        check_room.check_floor_patch(rep, room, 0, e, [(k, *sorted(o["x"]), *sorted(o["z"])) for k, o in enumerate(room["edits"])])
        x0, _, _, z1 = roomlib.bounding_box(room)
        w, h = roomlib.floor_photo_size(room)
        try:
            floor.patch_floor(np.zeros((h, w, 1)), [(*e["x"], *e["z"], e["from"]["dx"], e["from"]["dz"])], x0, z1,
                              float(room["survey"]["floorPhoto"]["ppm"]))
        except ValueError as refused:
            return rep.errors, str(refused)
        return rep.errors, None

    def test_the_checker_passes_no_floor_patch_the_function_refuses(self):
        """check_room works a floor patch's texels out with the function patch_floor lays them with, and holds them
        to the photograph the config lays, so the function refuses nothing the checker passes. First the second
        review's case: a room x -1.5..1.502 at 100 texels a metre, whose photograph is 300 columns and stops 2 mm
        short of the wall, and a source that ends on that wall in metres and a column past the photograph in texels.
        Then random patches at the edges of rooms whose photographs stop a part of a texel short of the outline or
        past it."""
        room = self.made_up_room([[1.502, 1.0], [1.502, -1.0], [-1.5, -1.0], [-1.5, 1.0]], 100, (0.006, 0.506, -0.2, 0.2, 0.996, 0.0))
        self.assertEqual(roomlib.floor_photo_size(room), (300, 200))
        said, refused = self.checked_and_laid(room)
        self.assertIn("reaches outside the floor photograph", refused)
        self.assertEqual(len(said), 1)
        self.assertIn("edit 0 (floor-patch): in whole texels its source is columns 251..300, rows 80..119, and reaches outside "
                      "the floor photograph (columns 0..299, rows 0..199: 100 texels a metre", said[0])
        # one texel less of offset, or of rectangle, and both take it
        for patch in ((0.006, 0.506, -0.2, 0.2, 0.986, 0.0), (0.004, 0.504, -0.2, 0.2, 0.996, 0.0)):
            self.assertEqual(self.checked_and_laid(self.made_up_room(room["walls"]["vertices"], 100, patch)), ([], None))
        # The rectangle's own texels: one that ends under a micrometre past the wall counts as ending on it, and here
        # that is the far side of a texel's middle, where the photograph's 301 columns stop just short of it.
        room = self.made_up_room([[1.5149995, 1.0], [1.5149995, -1.0], [-1.5, -1.0], [-1.5, 1.0]], 100, (1.0, 1.5150004, -0.2, 0.2, -1.0, 0.0))
        said, refused = self.checked_and_laid(room)
        self.assertIn("not a rectangle of the floor photograph (301 x 200 texels", refused)
        self.assertEqual(len(said), 1)
        self.assertIn("edit 0 (floor-patch): in whole texels it is columns 250..301, rows 80..119, and reaches outside the floor "
                      "photograph (columns 0..300, rows 0..199", said[0])
        rng = random.Random(662)                                     # the standard library's: a config's numbers are Python's own
        both, neither = 0, 0
        for _ in range(3000):
            ppm = rng.choice([20, 60, 100, 101, 120, 133.3])
            x1, z0 = round(rng.uniform(1.0, 2.0), 4), -round(rng.uniform(0.8, 1.6), 4)
            wx, wz = rng.uniform(0.02, 0.6), rng.uniform(0.02, 0.6)
            xa = round(rng.choice([-1.5, x1 - wx, rng.uniform(-1.5, x1 - wx)]), 4)
            za = round(rng.choice([z0, 1.0 - wz, rng.uniform(z0, 1.0 - wz)]), 4)
            xb, zb = round(xa + wx, 4), round(za + wz, 4)
            # the source at an edge of the room as often as not, and a part of a texel past it or short of it
            dx = rng.choice([0.0, -1.5 - xa, x1 - xb, rng.uniform(-1.5 - xa, x1 - xb)]) + rng.choice([0, 0, 1, -1, 0.4, -0.4, 0.6, -0.6]) / ppm
            dz = rng.choice([0.0, z0 - za, 1.0 - zb, rng.uniform(z0 - za, 1.0 - zb)]) + rng.choice([0, 0, 1, -1, 0.4, -0.4, 0.6, -0.6]) / ppm
            room = self.made_up_room([[x1, 1.0], [x1, z0], [-1.5, z0], [-1.5, 1.0]], ppm, (xa, xb, za, zb, round(dx, 6), round(dz, 6)))
            said, refused = self.checked_and_laid(room)
            self.assertFalse(refused and not said, f"the checker passed what the function refuses: {room}: {refused}")
            both += not said
            neither += bool(said and refused)
        self.assertGreater(min(both, neither), 300, (both, neither))       # enough laid, and enough refused by both, to mean something
        # The review's kind alone: a rectangle well inside the room whose source ends on the far wall along x or the low
        # wall along z, in metres. The metres are in the room every time, so the texels alone decide, and the checker
        # refuses exactly the ones the function refuses: the rounded edge and the rounded offset add up to a texel past
        # the photograph in about one of eight.
        laid, texels = 0, 0
        for _ in range(1500):
            ppm = rng.choice([20, 60, 100, 101, 120, 133.3])
            x1, z0 = round(rng.uniform(1.0, 2.0), 4), -round(rng.uniform(0.8, 1.6), 4)
            wx, wz = rng.uniform(0.2, 0.5), rng.uniform(0.2, 0.5)
            xa, za = round(rng.uniform(-1.4, x1 - 2 * wx - 0.1), 4), round(rng.uniform(z0 + wz + 0.1, 0.9 - wz), 4)
            xb, zb = round(xa + wx, 4), round(za + wz, 4)
            dx, dz = rng.choice([(x1 - xb, 0.0), (0.0, z0 - za), (x1 - xb, z0 - za)])
            room = self.made_up_room([[x1, 1.0], [x1, z0], [-1.5, z0], [-1.5, 1.0]], ppm, (xa, xb, za, zb, dx, dz))
            said, refused = self.checked_and_laid(room)
            self.assertEqual(bool(said), bool(refused), f"{room}: the checker {said}, the function {refused}")
            self.assertTrue(all("in whole texels its source is columns" in line for line in said), said)
            laid += not said
            texels += bool(said)
        self.assertGreater(min(laid, texels), 100, (laid, texels))

    def test_the_floor_photographs_size_is_the_one_the_floor_is_laid_at(self):
        """roomlib.floor_photo_size, which check_room holds a floor patch's texels to, is the size the floor is
        projected at (surfaces.floor_grid), published at (publish.floor_extent) and, for the Saloon, packed at."""
        from roombuild import publish, surfaces  # noqa: PLC0415
        self.assertEqual(roomlib.floor_photo_size(SALOON.cfg), surfaces.floor_grid(SALOON)[1:3])
        self.assertEqual(list(roomlib.floor_photo_size(SALOON.cfg)), SALOON.survey["outputs"]["floor"][0]["size"])
        for name in ("grand-hall", "saloon", "reception-room", "robert-adam-room"):
            room = Room(os.path.join(ROOMS, f"{name}.room.json"), work=ROOMS)
            (x0, _, _, z1), ppm, (w, h) = room.bbox(), float(room.survey["floorPhoto"]["ppm"]), roomlib.floor_photo_size(room.cfg)
            self.assertEqual(publish.floor_extent(room), dict(x=[x0, round(x0 + w / ppm, 6)], z=[round(z1 - h / ppm, 6), z1]), name)

    def test_floor_patches_come_in_the_configs_order(self):
        """Room.floor_patches is the config's floor patches in the order of its edits, which is the order they are
        laid in (the later over the earlier where they overlap); and an empty list for a room with none."""
        self.assertEqual(GH.floor_patches(), [])
        edits = [e for e in SALOON.cfg["edits"] if e["type"] == "floor-patch"]
        self.assertEqual(len(edits), 3)                    # the three of the lobby door's leaf (the loudspeaker's three went on 3 December 2026)
        self.assertEqual(SALOON.floor_patches(), [(*e["x"], *e["z"], e["from"]["dx"], e["from"]["dz"]) for e in edits])


class Projection(unittest.TestCase):
    """project.project with use_occluders(config) is the untouched module: identical for the Grand
    Hall's occluders; a ray through a Saloon electrolier is blocked."""

    def test_grand_hall_occluders_change_nothing(self):
        data = os.path.join(T1, "proj", "data")
        shutil.rmtree(os.path.dirname(data), ignore_errors=True)
        synth.write_gh_inputs(data, depth_size=32, pano=(128, 64))
        pj = legacy.project()
        saved = (pj.DATA, pj.DEPTH_SIZE, list(pj.CHANDELIERS))
        try:
            pj.DATA, pj.DEPTH_SIZE = data, 32
            rng = np.random.default_rng(7)
            pts = np.stack([np.full(3000, -1.7725), rng.uniform(-10.2, 0.3, 3000), rng.uniform(0.1, 6.6, 3000)], -1)
            nrm = np.tile(np.array([[1.0, 0.0, 0.0]]), (3000, 1))
            stations_old = pj.stations()
            rgb1, w1 = pj.project(pts, nrm, stations_old)
            legacy.use_occluders(GH.occluder_tuples())
            stations_new = GH.stations(os.path.join(data, "manifest.json"))
            rgb2, w2 = pj.project(pts, nrm, stations_new, **GH.projection("walls"))
            self.assertTrue(same(rgb1, rgb2) and same(w1, w2))
            self.assertGreater(int((w1 > 0).sum()), 300)
        finally:
            pj.DATA, pj.DEPTH_SIZE, pj.CHANDELIERS = saved[0], saved[1], saved[2]

    def test_a_ray_through_an_electrolier_is_blocked(self):
        pj = legacy.project()
        saved = list(pj.CHANDELIERS)
        try:
            legacy.use_occluders(SALOON.occluder_tuples())
            (cx, cy), r, (z0, z1) = SALOON.occluder_tuples()[0]
            S = np.array([cx - 2.0, cy, 4.0])
            P = np.array([[cx + 2.0, cy, 4.2], [cx + 2.0, cy, 2.0], [cx + 2.0, cy + 2.5, 4.2]])
            self.assertEqual(pj.blocked_by_chandelier(S, P).tolist(), [True, False, False])
            # Below the body. (An exactly horizontal segment, |vz| <= 1e-9, counts as inside every
            # cylinder's height span in project.py: a quirk of the old code, kept, never met in data.)
            S_low = np.array([cx - 2.0, cy, 2.0])
            self.assertEqual(pj.blocked_by_chandelier(S_low, np.array([[cx + 2.0, cy, 2.1]])).tolist(), [False])
        finally:
            pj.CHANDELIERS = saved


class MarginViews(unittest.TestCase):
    """Gate B25's own functions (bestview.py, label-views.py) on small arrays: how far a ray passes from its nearest
    occluder, and which station a texel takes when none of its block's ranked stations saw it clear."""

    @classmethod
    def setUpClass(cls):
        legacy.project()
        import bestview  # noqa: PLC0415 - after project.py, as the steps import it
        cls.B = bestview
        blas = {k: os.environ.get(k) for k in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS")}
        cls.lv = legacy.label_views()               # sets one BLAS thread for its own process: not this one's children
        for k, v in blas.items():
            os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)

    def margin(self, metres):
        return mock.patch.object(self.B, "OCCLUDER_MARGIN", metres)

    @staticmethod
    def old_order(D, keep, cover, label):
        """One block's order in the first form of the first step (whole_order, now gone), by the key ranked_lists
        uses: the label, the other candidates by data cost, then the other stations by how much of the block they
        saw clear; a block without a label, every station by how much of it it saw clear. D, keep and cover are the
        block's (stations,) arrays. Here only to show that a test tells the two rules apart."""
        if label < 0:
            key = np.where(cover > 0, -cover, np.inf)
        else:
            key = np.minimum(np.where(keep, D, np.inf), np.where(~keep & (cover > 0), 100 + (1 - cover), np.inf))
            key[label] = -1.0
        return [int(s) for s in np.argsort(key, kind="stable") if np.isfinite(key[s])]

    def first_step(self, D, keep, label, seen, clear):
        """The labels' chain on (stations, H, W) views: ranked_lists (clear cover from `clear`), texel_labels,
        block_sequence and clear_views. Returns the ranking, the sequence, the ranking's texel labels and the step's."""
        lv, B = self.lv, self.B
        S, H, W = clear.shape
        nby, nbx = label.shape
        cover = np.moveaxis(B.block_sum(np.moveaxis(clear, 0, -1).astype(np.float32), nby, nbx), -1, 0) / B.BLOCK ** 2
        ranked = lv.ranked_lists(D, label, keep, cover)
        tlab = lv.texel_labels(ranked, B.pack_bits(clear), np.ones((H, W), bool), (0, nby, 0, nbx))
        sequence = lv.block_sequence(ranked, label, B.pack_bits(seen), W)
        out, _ = lv.clear_views(sequence, tlab, B.pack_bits(clear))
        return ranked, sequence, tlab, out

    def doubtful(self, tlab, seen, clear, sequence):
        """doubtful_views on (stations, H, W) views, every view's clearance 0 (it is reported and decides nothing).
        Returns the texel labels and the bits to colour from, unpacked."""
        lv, B = self.lv, self.B
        S, H, W = seen.shape
        grid = mock.Mock(depth=np.zeros((H, W), np.float32), n=np.array([0.0, 0.0, 1.0]),
                         points=lambda r, c, d: np.stack([r, c, d], -1).astype(np.float64))
        stats = dict(visbits=B.pack_bits(clear), seenbits=B.pack_bits(seen))
        with mock.patch.object(lv.P, "load_depth", lambda sid: sid), \
                mock.patch.object(B, "occluder_clearance", lambda cube, v, dist, cos: np.zeros(len(v), np.float32)):
            out, bits, _ = lv.doubtful_views(grid, [dict(id=k, t=np.zeros(3)) for k in range(S)], tlab, stats, sequence)
        return out, B.unpack_bits(bits, W)

    def ranked_six(self, S=8):
        """One block and S stations. Stations 0 to 5 are candidates (station s: data cost 0.1 s) that saw the whole
        block, all of it clear but texel (0, 0), which they saw within a margin: they are its ranking, and (0, 0)
        asks the block's sequence. The other stations saw nothing yet."""
        n = self.B.BLOCK
        D = (0.1 * np.arange(S)).reshape(S, 1, 1)
        keep = np.zeros((S, 1, 1), bool)
        keep[:6] = True
        seen = np.zeros((S, n, n), bool)
        seen[:6] = True
        clear = seen.copy()
        clear[:6, 0, 0] = False
        return D, keep, np.array([[0]]), seen, clear

    def random_wall(self, seed):
        """Three rows of four blocks and seven stations, each seeing a random share of each block at all and about
        60% of that clear; one block no station saw. keep stands in for candidates() (a clear cover of 0.4 or more),
        the label is the kept station of least data cost, and two blocks a station saw clear are left without one."""
        rng = np.random.default_rng(seed)
        S, nby, nbx, n = 7, 3, 4, self.B.BLOCK
        share = rng.choice([0.0, 0.2, 0.6, 1.0], size=(S, nby, nbx))
        share[:, 1, 2] = 0.0
        seen = rng.random((S, nby * n, nbx * n)) < np.kron(share, np.ones((n, n)))
        clear = seen & (rng.random(seen.shape) < 0.6)
        cover = np.moveaxis(self.B.block_sum(np.moveaxis(clear, 0, -1).astype(np.float32), nby, nbx), -1, 0) / n ** 2
        keep = cover >= 0.4
        D = rng.uniform(0.0, 2.0, (S, nby, nbx))
        label = np.where(keep.any(axis=0), np.argmin(np.where(keep, D, np.inf), axis=0), -1)
        label[0, 1] = label[2, 3] = -1
        return D, keep, label, seen, clear

    def test_clearance_says_what_the_gate_says(self):
        B = self.B
        rng = np.random.default_rng(452)
        size = 64
        cube = rng.uniform(0.5, 6.0, (6, size, size)).astype(np.float32)
        cube[0, 20:30, 20:40] = 0.8
        cube[2, 40:44, 10:60] = 1.1
        v = rng.normal(size=(20000, 3))
        dist, cos = rng.uniform(0.6, 6.0, 20000), rng.uniform(0.2, 1.0, 20000)
        for metres in (0.01, 0.03, 0.05, 0.2):
            with self.margin(metres):
                clear = B.clear_of_occluders(B.occluder_cube(cube), v, dist, cos)
                away = B.occluder_clearance(cube, v, dist, cos)
            self.assertEqual(away.dtype, np.float32)
            self.assertGreater(int(clear.sum()), 200, metres)
            self.assertGreater(int((~clear).sum()), 200, metres)
            # clear of the margin exactly where the nearest occluder stands farther off than the margin
            self.assertTrue(np.array_equal(clear, away > np.float32(metres)), metres)
        with self.margin(0.05):                                     # points on the only surface there is: no occluder
            flat = B.occluder_clearance(np.full((6, size, size), 3.0, np.float32), v, np.full(20000, 3.0), np.ones(20000))
        self.assertTrue(np.all(np.isinf(flat)))

    def test_clearance_is_the_distance_from_the_occluders_outline(self):
        B = self.B
        size = 64
        cube = np.full((6, size, size), 3.0, np.float32)
        cube[0, :, :30] = 2.0                                       # an occluder 2 m off over one face's columns 0 to 29
        dirs = synth.cube_directions(size)[0, 32, 30:50]            # rays through row 32, 1 to 20 texels beyond its edge
        self.assertEqual(B.cube_texel(np.broadcast_to(np.arange(size, dtype=np.float32), (6, size, size)), dirs).tolist(),
                         list(range(30, 50)))
        dist, cos = np.full(20, 3.0), np.ones(20)                   # the wall behind, seen head-on
        with self.margin(0.05):
            away = B.occluder_clearance(cube, dirs, dist, cos)
        texels = np.arange(1, 21)
        expected = 2.0 * texels * B.texel_angle(size)[32, 30:50]    # its distance x texels from the ray x the texel's angle
        self.assertTrue(np.allclose(away[:16], expected[:16], rtol=1e-6, atol=0))
        self.assertTrue(np.all(np.diff(away[:16]) > 0))             # the farther from the outline, the more clearance
        self.assertTrue(np.all(np.isinf(away[16:])))                # beyond MARGIN_TEXELS nothing is looked for
        self.assertEqual(B.MARGIN_TEXELS, 16)
        # Where the margin is capped. Sixteen 1/32 rad texels span half the surface's distance: 0.4 m at an occluder
        # 0.8 m off, less than a margin of 0.5 m; beyond them the nearest surface is the wall, 3 m off (1.5 m).
        cube[0, :, :30] = 0.8
        with self.margin(0.5):
            self.assertEqual(B.margin_capped(B.occluder_cube(cube), dirs).tolist(), [True] * 16 + [False] * 4)
        with self.margin(0.05):                                     # 0.4 m is far more than 50 mm
            self.assertFalse(B.margin_capped(B.occluder_cube(cube), dirs).any())
        self.assertFalse(B.margin_capped(np.full((6, size, size), np.inf, np.float32), dirs).any())    # no surface within the margin

    def test_a_clear_view_is_taken_from_the_first_station_of_the_blocks_sequence_that_has_one(self):
        """T-739. One sequence serves both steps. A texel none of its block's ranked stations saw clear takes the
        first station of the block's sequence that saw it clear, and beyond the ranking the sequence goes by how
        much of the block a station saw at all, not by its data cost or by how much it saw clear. One sequence is
        the simpler code and the closest to the first build; the Saloon does not tell the two orders apart (of the
        209 texels whose clear view had changed station, the lean was one wall's, and it does not fail after Holm's
        correction over the 24 tests, p 0.94)."""
        lv, B = self.lv, self.B
        S, n = 9, 2 * B.BLOCK
        self.assertGreater(S, lv.RANKED)
        D = np.tile((0.1 * np.arange(S)).reshape(S, 1, 1), (1, 1, 2))        # one row of two blocks; station 0 the best, 8 the worst
        keep = np.ones((S, 1, 2), bool)
        keep[:, 0, 1] = False                                        # the second block: no station passed for a candidate
        cover = np.full((S, 1, 2), 0.97, np.float32)
        cover[:, 0, 1] = 0.0
        cover[3, 0, 1], cover[7, 0, 1] = 5 / 8, 7 / 8                # what stations 3 and 7 saw of it clear (below)
        label = np.array([[0, -1]])                                  # so it has no label, and ranked_lists gives it no list
        ranked = lv.ranked_lists(D, label, keep, cover)
        self.assertEqual(ranked[0, 0].tolist(), [0, 1, 2, 3, 4, 5])
        self.assertTrue(np.all(ranked[0, 1] == -1))
        clear = np.zeros((S, B.BLOCK, n), bool)
        clear[:, :, :2] = True                                       # columns 0 and 1: every station
        clear[6:, :, 2:4] = True                                     # columns 2 and 3: stations 6, 7 and 8, none of them ranked
        clear[8, :, 4:6] = True                                      # columns 4 and 5: station 8 alone
        second = B.BLOCK                                             # the block without a label begins at this column
        clear[3, :, second:second + 5] = True                        # its columns 0 to 4: station 3
        clear[7, :, second + 2:second + 7] = True                    # its columns 2 to 6: station 7
        seen = clear.copy()
        seen[8, :, 6:8] = True                                       # station 8 saw the rest of the first block too, within a margin
        seen[3, :, second:second + 8] = True                         # and station 3 the whole of the second
        bits = B.pack_bits(clear)
        sequence = lv.block_sequence(ranked, label, B.pack_bits(seen), n)
        # The first block: its ranking, then every station by how much of the block it saw at all. Station 8 saw all
        # of it; 6 and 7 four columns each, the earlier first; the ranked six two columns each.
        self.assertEqual(sequence[0, 0].tolist(), [0, 1, 2, 3, 4, 5] + [8, 6, 7, 0, 1, 2, 3, 4, 5])
        # The second has no ranking and borrows its neighbour's; then the two stations that saw any of it.
        self.assertEqual(sequence[0, 1].tolist(), [0, 1, 2, 3, 4, 5] + [3, 7] + [-1] * (S - 2))
        self.assertEqual(sequence.dtype, np.int16)
        valid = np.ones((B.BLOCK, n), bool)
        tlab = lv.texel_labels(ranked, bits, valid, (0, 1, 0, 2))
        self.assertEqual(sorted(np.unique(tlab).tolist()), [-1, 0])
        self.assertTrue(np.all(tlab[:, second:] == -1))              # the ranking alone leaves the whole second block without a station
        out, outside = lv.clear_views(sequence, tlab, bits)
        # Columns 2 and 3: three stations outside the ranking saw them clear. The one that saw most of the block at
        # all is taken (8), not the one with the least data cost (6), which the first form of this step took: its
        # order went on past the ranked six with the block's other candidates by data cost.
        self.assertTrue(np.all(out[:, :2] == 0) and np.all(out[:, 2:4] == 8) and np.all(out[:, 4:6] == 8))
        self.assertTrue(np.all(out[:, 6:second] == -1))              # no station saw the first block's other columns clear
        # The block without a label: a texel a station saw clear takes one all the same, a station of the borrowed
        # ranking first (3 stands in it), then the sequence's other half. What no station saw clear stays as it was.
        # The first form of this step ordered such a block by how much of it each station saw clear, so it gave
        # columns 2 to 4 station 7 (seven columns clear, against station 3's five); now the borrowed ranking leads.
        self.assertTrue(np.all(out[:, second:second + 5] == 3) and np.all(out[:, second + 5:second + 7] == 7))
        old = [self.old_order(D[:, 0, b], keep[:, 0, b], cover[:, 0, b], label[0, b]) for b in (0, 1)]
        self.assertEqual(old[0], list(range(S)))                     # the label, then every other candidate by data cost
        self.assertEqual(old[1], [7, 3])                             # without a label: by clear cover, most first
        self.assertEqual(next(s for s in old[0] if clear[s, 0, 2]), 6)
        self.assertEqual(next(s for s in old[1] if clear[s, 0, second + 2]), 7)
        self.assertTrue(np.all(out[:, second + 7:] == -1))
        self.assertEqual(outside, 4 * B.BLOCK + 7 * B.BLOCK)
        self.assertTrue(np.array_equal(tlab, lv.texel_labels(ranked, bits, valid, (0, 1, 0, 2))))   # the input is not written to

    def test_a_doubtful_view_is_the_first_of_the_blocks_sequence_that_saw_the_texel(self):
        """T-739. A texel that stations saw, and none clear, takes the first station of its block's sequence that
        saw it: the block's own stations first, never the station that merely passes farthest from the occluder
        (the rule this replaced, which the Saloon's real walls did not bear out)."""
        lv, B = self.lv, self.B
        H = W = B.BLOCK
        S = 4
        seen, clear = np.zeros((S, H, W), bool), np.zeros((S, H, W), bool)
        away = np.zeros((S, H, W), np.float32)
        sequence = np.array([[[2, 0, 1, -1, 2, 3, -1]]], np.int16)   # the block's own station is 2; 3 comes last, 2 twice
        seen[:, 0, 0] = True; away[:, 0, 0] = (0.035, 0.045, 0.010, 0.049)   # the block's own saw it: taken, though 3 passes farthest
        seen[(1, 3), 0, 1] = True; away[(1, 3), 0, 1] = (0.020, 0.049)       # its own did not see it: the next of the sequence that did
        seen[3, 0, 2] = True; away[3, 0, 2] = 0.004                  # only the last of the sequence saw it
        seen[(0, 1), 0, 3] = True; clear[1, 0, 3] = True            # station 1 saw it clear, and it has that label
        seen[(0, 2), 0, 4] = True; clear[2, 0, 4] = True            # a station saw it clear: no doubtful view, whatever its label
        tlab = np.full((H, W), -1, np.int16)
        tlab[0, 3] = 1
        grid = mock.Mock(depth=np.zeros((H, W), np.float32), n=np.array([0.0, 0.0, 1.0]),
                         points=lambda r, c, d: np.stack([r, c, d], -1).astype(np.float64))
        stations = [dict(id=k, t=np.zeros(3)) for k in range(S)]

        def clearance(cube, v, dist, cos):                           # `cube` is the station (load_depth below); v is (row, column, 0)
            return away[cube, v[:, 0].astype(int), v[:, 1].astype(int)]

        stats = dict(visbits=B.pack_bits(clear), seenbits=B.pack_bits(seen))
        with mock.patch.object(lv.P, "load_depth", lambda sid: sid), mock.patch.object(B, "occluder_clearance", clearance):
            out, bits, given = lv.doubtful_views(grid, stations, tlab, stats, sequence)
        self.assertEqual(out[0, :6].tolist(), [2, 1, 3, 1, -1, -1])
        self.assertTrue(np.all(out[1:] == -1))
        self.assertTrue(np.allclose(given, [0.010, 0.020, 0.004]))  # reported for each view given; it decides nothing
        self.assertEqual(given.dtype, np.float32)
        used = B.unpack_bits(bits, W)
        self.assertTrue(np.all(clear <= used))
        self.assertEqual(sorted(zip(*(a.tolist() for a in np.nonzero(used & ~clear)))), [(1, 0, 1), (2, 0, 0), (3, 0, 2)])   # station, row, column
        self.assertTrue(np.array_equal(stats["visbits"], B.pack_bits(clear)))     # the clear views are not written to

    def test_the_blocks_sequence_is_the_ranking_then_every_station_by_what_it_saw(self):
        """T-739. Per block: its ranked stations (a block without a label borrows the nearest labelled block's),
        then every station that saw any of the block at all, most first, so that a texel a station saw always
        finds a view; none that saw nothing of it."""
        lv, B = self.lv, self.B
        S, n = 9, 3 * B.BLOCK
        ranked = np.full((1, 3, lv.RANKED), -1, np.int16)
        ranked[0, 0] = [4, 1, 0, 2, 3, 5]
        ranked[0, 2] = [7, 8, -1, -1, -1, -1]
        label = np.array([[4, -1, 7]])                               # the middle block has no label: it borrows a neighbour's ranking
        seen = np.zeros((S, B.BLOCK, n), bool)
        seen[6, :, :5] = True                                        # block 0: station 6 saw five columns of it,
        seen[8, :, :2] = True                                        # station 8 two,
        seen[4, :, :1] = True                                        # its own station one (it stands in both halves),
        seen[2, :, :2] = True                                        # and station 2 two as well: of equals, the earlier station
        seen[3, :, B.BLOCK:B.BLOCK + 3] = True                       # block 1: station 3 alone
        seq = lv.block_sequence(ranked, label, B.pack_bits(seen), n)
        self.assertEqual(seq.shape, (1, 3, lv.RANKED + S))
        self.assertEqual(seq.dtype, np.int16)
        self.assertEqual(seq[0, 0].tolist(), [4, 1, 0, 2, 3, 5] + [6, 2, 8, 4] + [-1] * 5)
        self.assertIn(seq[0, 1, :lv.RANKED].tolist(), ([4, 1, 0, 2, 3, 5], [7, 8, -1, -1, -1, -1]))   # the nearest labelled block's
        self.assertEqual(seq[0, 1, lv.RANKED:].tolist(), [3] + [-1] * 8)
        self.assertEqual(seq[0, 2].tolist(), [7, 8] + [-1] * 13)     # nobody saw any of it at all: the ranking alone
        # More stations than the ranking holds saw the block: every one of them is in the sequence.
        many = np.zeros((S, B.BLOCK, n), bool)
        for s in range(S):
            many[s, :, :s] = True                                    # station s saw s columns of block 0; station 0 none
        self.assertGreater(S - 1, lv.RANKED)
        seq = lv.block_sequence(ranked, label, B.pack_bits(many), n)
        self.assertEqual(seq[0, 0, lv.RANKED:].tolist(), [8, 7, 6, 5, 4, 3, 2, 1, -1])
        # The middle block is as near to block 0 as to block 2, and which ranking it borrows is SciPy's choice
        # (block_sequence's docstring): not pinned here, so either is accepted above.

    def test_past_the_ranking_a_clear_view_goes_by_what_a_station_saw_at_all_not_by_data_cost(self):
        """T-739, (1). A seventh candidate (station 6, data cost 0.6) and a station that is no candidate (7) both saw
        texel (0, 0) clear. The first form of this step asked the block's remaining candidates by data cost and took
        6; the one sequence asks by how much of the block each saw at all and takes 7, which saw all of it."""
        lv, B = self.lv, self.B
        for six_saw in (3, 62):     # 6 saw 3 texels (keep is given, as in the review's case), or 62: a candidate by COVER_MIN
            D, keep, label, seen, clear = self.ranked_six()
            keep[6] = True
            seen[6].flat[:six_saw] = clear[6].flat[:six_saw] = True      # texels (0, 0) onwards, all of them clear
            seen[7] = True                                               # 7 saw the whole block at all,
            clear[7, 0, :6] = True                                       # and about a tenth of it clear (6 of 64)
            ranked, sequence, tlab, out = self.first_step(D, keep, label, seen, clear)
            self.assertEqual(ranked[0, 0].tolist(), [0, 1, 2, 3, 4, 5])
            self.assertEqual(sequence[0, 0].tolist(), [0, 1, 2, 3, 4, 5] + [0, 1, 2, 3, 4, 5, 7, 6], six_saw)
            self.assertEqual(tlab[0, 0], -1)                             # no ranked station saw it clear
            self.assertEqual(out[0, 0], 7, six_saw)
            cover = clear.reshape(len(clear), -1).mean(axis=1)
            old = self.old_order(D[:, 0, 0], keep[:, 0, 0], cover, 0)
            self.assertEqual(old, list(range(8)))
            self.assertEqual(next(s for s in old if clear[s, 0, 0]), 6, six_saw)      # the old order took 6
            self.assertTrue(np.all(out.ravel()[1:] == tlab.ravel()[1:]))              # the rest kept its ranked station

    def test_past_the_ranking_a_clear_view_goes_by_what_a_station_saw_at_all_not_by_what_it_saw_clear(self):
        """T-739, (2). Two stations that are no candidates saw texel (0, 0) clear. Station 6 saw more of the block
        clear (20 texels against 5), station 7 more of it at all (64 against 20): 7 is taken; the old order, by
        clear cover, took 6."""
        D, keep, label, seen, clear = self.ranked_six()
        seen[6].flat[:20] = clear[6].flat[:20] = True
        seen[7] = True
        clear[7, 0, :5] = True
        _, sequence, _, out = self.first_step(D, keep, label, seen, clear)
        self.assertEqual(sequence[0, 0, self.lv.RANKED:].tolist(), [0, 1, 2, 3, 4, 5, 7, 6])
        self.assertEqual(out[0, 0], 7)
        cover = clear.reshape(len(clear), -1).mean(axis=1)
        old = self.old_order(D[:, 0, 0], keep[:, 0, 0], cover, 0)
        self.assertEqual(old, [0, 1, 2, 3, 4, 5, 6, 7])
        self.assertEqual(next(s for s in old if clear[s, 0, 0]), 6)

    def test_a_texel_a_ranked_station_saw_only_within_a_margin_takes_the_clear_view_of_another(self):
        """T-739, (3). Station 0 leads the block's sequence and saw texel (0, 0), but within a margin; station 7,
        outside the ranking, saw it clear. clear_views gives it 7 (asking for a clear view, not for any view), and
        doubtful_views then leaves it alone: it gives a doubtful view only where no station saw the texel clear."""
        D, keep, label, seen, clear = self.ranked_six()
        seen[7, 0, :2] = True
        clear[7, 0, 0] = True                                        # 7 saw (0, 0) clear and (0, 1) within a margin,
        clear[:6, 0, 1] = False                                      # as did the ranked six: no station saw (0, 1) clear
        _, sequence, tlab, out = self.first_step(D, keep, label, seen, clear)
        self.assertEqual(sequence[0, 0, 0], 0)
        self.assertTrue(seen[0, 0, 0])                               # the first of the sequence saw it at all ...
        self.assertEqual(out[0, :2].tolist(), [7, -1])               # ... yet the clear view is taken
        final, used = self.doubtful(out, seen, clear, sequence)
        self.assertEqual(final[0, :2].tolist(), [7, 0])              # (0, 0) is left alone; (0, 1) takes a doubtful view
        self.assertTrue(np.array_equal(final[1:], out[1:]) and np.array_equal(final[0, 2:], out[0, 2:]))
        self.assertEqual(sorted(zip(*(a.tolist() for a in np.nonzero(used & ~clear)))), [(0, 0, 1)])   # station, row, column

    def test_of_stations_that_saw_as_much_of_the_block_the_earlier_is_asked_first(self):
        """T-739, (4). Stations 6 and 7, no candidates, saw 32 texels of the block each at all, and both saw texel
        (0, 0) clear: the earlier station, 6, is taken, though 7 saw far more of the block clear (32 against 1),
        which the old order went by."""
        D, keep, label, seen, clear = self.ranked_six()
        seen[6, :4, :] = True                                        # rows 0 to 3,
        seen[7, :, :4] = True                                        # columns 0 to 3: both hold (0, 0)
        clear[6, 0, 0] = True
        clear[7, :, :4] = True
        _, sequence, _, out = self.first_step(D, keep, label, seen, clear)
        self.assertEqual(sequence[0, 0, self.lv.RANKED:].tolist(), [0, 1, 2, 3, 4, 5, 6, 7])
        self.assertEqual(out[0, 0], 6)
        cover = clear.reshape(len(clear), -1).mean(axis=1)
        self.assertEqual(self.old_order(D[:, 0, 0], keep[:, 0, 0], cover, 0)[6:], [7, 6])

    def test_a_ranked_station_asked_again_in_the_second_half_changes_no_view(self):
        """T-739, (5). A ranked station that saw much of its block stands in both halves of the sequence; asking it
        again changes nothing, because the first place counts. (In a labelled block clear_views finds no clear view
        among the ranked stations at all, since a texel comes to it only when none saw it clear; but in a block
        without a label the borrowed stations were never asked by texel_labels and can give one, so there, as in
        doubtful_views, the first place is what keeps the repeat from mattering.) Checked on random walls against
        the same sequences with every repeated station struck from the second half."""
        lv = self.lv
        R = lv.RANKED
        for seed in (5, 6, 7):
            D, keep, label, seen, clear = self.random_wall(seed)
            _, sequence, tlab, out = self.first_step(D, keep, label, seen, clear)
            again = (sequence[..., R:, None] == sequence[..., None, :R]).any(-1) & (sequence[..., R:] >= 0)
            self.assertGreater(int(again.sum()), 0, seed)            # ranked stations do stand in both halves
            struck = sequence.copy()
            struck[..., R:][again] = -1
            out_struck, _ = lv.clear_views(struck, tlab, self.B.pack_bits(clear))
            self.assertTrue(np.array_equal(out, out_struck), seed)
            self.assertGreater(int(((tlab < 0) & (out >= 0)).sum()), 0, seed)        # the step gave views
            final, used = self.doubtful(out, seen, clear, sequence)
            final_struck, used_struck = self.doubtful(out, seen, clear, struck)
            self.assertTrue(np.array_equal(final, final_struck) and np.array_equal(used, used_struck), seed)
            self.assertGreater(int(((out < 0) & (final >= 0)).sum()), 0, seed)       # so did the doubtful step

    def test_every_texel_a_station_saw_clear_takes_a_clear_view(self):
        """T-739, (6). With no guard of its own: after the ranking and clear_views, a texel has a station exactly
        where some station saw it clear, on random walls with blocks that have no label, and on one where no block
        has a label. A block without a label is served because it borrows the nearest labelled block's ranking, and
        because the sequence's second half lists every station that saw any of the block, which every station that
        saw a texel of it clear did."""
        lv, B = self.lv, self.B
        for seed in (1, 2, 3, 4):
            D, keep, label, seen, clear = self.random_wall(seed)
            for labels in (label, np.full_like(label, -1)):
                _, sequence, tlab, out = self.first_step(D, keep, labels, seen, clear)
                served = np.kron((sequence >= 0).any(axis=-1), np.ones((B.BLOCK, B.BLOCK))).astype(bool)
                any_clear = clear.any(axis=0)
                self.assertTrue(np.all(served[any_clear]), seed)                         # the sequence serves every such block
                self.assertTrue(np.array_equal(out >= 0, any_clear & served), seed)
                r, c = np.nonzero(out >= 0)
                self.assertTrue(np.all(clear[out[r, c], r, c]), seed)                    # each from a station that saw it clear
                none = np.kron(labels < 0, np.ones((B.BLOCK, B.BLOCK))).astype(bool)
                self.assertGreater(int((none & any_clear).sum()), 0, seed)
                self.assertTrue(np.all(out[none & any_clear] >= 0), seed)               # blocks without a label among them

    def test_main_hands_both_steps_the_blocks_sequence(self):
        """T-739, (7). main() itself, where the tests above build the chain themselves: the step that gives a clear
        view to a texel none of its block's ranked stations saw clear asks block_sequence's sequence, and so does the
        doubtful step. The statistics come in by main()'s own --stats-cache; the grid, the stations, candidates(),
        solve_labels() and the depth sweep are stood in for; ranked_lists, texel_labels, block_sequence, clear_views,
        doubtful_views and the labels file are main()'s. One row of two blocks and eight stations. On its two texels
        that only stations beyond the ranking saw clear, the first form of the first step (whole_order: past the
        ranking by data cost in the first block, as in (1), and by clear cover in the second, as in (2)) takes
        station 6 and the one sequence takes 7; on its doubtful texel the old order would take 6, an order by clear
        cover 6 as well, and the ranking alone none. So main() handing either step another order fails here. No gate room parts the two orders of
        the first step: the box's room gives no clear view from outside a ranking, and in the pier's room every
        texel that only stations beyond its block's ranking saw clear was seen clear by one station alone."""
        lv, B = self.lv, self.B
        n = B.BLOCK
        S, H, W = 8, n, 2 * n
        second = n                                                   # the second block begins at this column
        seen = np.zeros((S, H, W), bool)
        seen[:6] = True                                              # stations 0 to 5 saw both blocks
        seen[:6, n - 1, n - 1] = False                               # but texel (7, 7),
        clear = seen.copy()
        clear[:6, 0, 0] = clear[:6, 0, second] = False               # and each block's (0, 0) only within a margin
        # The first block. Station 6, a seventh candidate (data cost 0.6), saw three texels from (0, 0) on, all clear,
        # and (7, 7) within a margin; station 7, no candidate, saw the whole block, six texels of it clear.
        seen[6, 0, :3] = clear[6, 0, :3] = seen[6, n - 1, n - 1] = True
        seen[7, :, :n] = True
        clear[7, 0, :6] = True
        # Station 6 also saw the block's second row, clear: it saw more of the block clear than 7 (11 texels to 6) and
        # far less of it at all (12 to 64), so an order by clear cover and the one sequence part on the doubtful texel.
        seen[6, 1, :n] = clear[6, 1, :n] = True
        # The second block, where neither is a candidate. Station 6 saw 20 texels from (0, 0) on, all clear; station
        # 7 saw the whole block, five texels of it clear.
        seen[6, :2, second:] = clear[6, :2, second:] = True
        seen[6, 2, second:second + 4] = clear[6, 2, second:second + 4] = True
        seen[7, :, second:] = True
        clear[7, 0, second:second + 5] = True
        keep = np.zeros((S, 1, 2), bool)
        keep[:6] = True
        keep[6, 0, 0] = True
        D = np.where(keep, 0.1 * np.arange(S).reshape(S, 1, 1), np.inf)
        cover = np.moveaxis(B.block_sum(np.moveaxis(clear, 0, -1).astype(np.float32), 1, 2), -1, 0) / n ** 2
        work = os.path.join(T1, "label-views-main")
        shutil.rmtree(work, ignore_errors=True)
        os.makedirs(work)
        cache = os.path.join(work, "stats.npz")
        np.savez(cache, cover=cover, rgb=np.zeros((S, 1, 2, 3), np.float32), lap=np.zeros((S, 1, 2), np.float32),
                 lum2=np.zeros((S, 1, 2), np.float32), foot=np.full((S, 1, 2), np.inf, np.float32),
                 visbits=B.pack_bits(clear), seenbits=B.pack_bits(seen), nvalid=np.full((1, 2), n * n, np.float32),
                 views_left_out=np.array([int((seen & ~clear).sum()), 0]), occluder_margin=np.float64(0.05))
        grid = mock.Mock(depth=np.zeros((H, W), np.float32), valid=np.ones((H, W), bool), n=np.array([0.0, 0.0, 1.0]),
                         points=lambda r, c, d: np.stack([r, c, d], -1).astype(np.float64))
        args = mock.Mock(wall="south", data=work, region=None, out=os.path.join(work, "proj"), stats_cache=cache)
        no = np.zeros((S, 1, 2), bool)
        cand = dict(D=D, keep=keep, glare=no, occl=no, glare_changed=np.zeros((1, 2), bool))
        stand_ins = [(lv, "parse", lambda: args), (B, "below_normal_priority", lambda: None), (B, "use_data", lambda path: None),
                     (B, "Grid", lambda wall: grid), (lv.P, "stations", lambda: [dict(id=k, t=np.zeros(3)) for k in range(S)]),
                     (lv, "candidates", lambda stats: cand),
                     (lv, "solve_labels", lambda D, wr, wd: (np.zeros((1, 2), np.int64), "stood in", [])),
                     (lv, "sweep", lambda grid, sts, ranked, keep, stats, rb: (np.zeros((1, 2, len(lv.DEPTHS)), np.float32), np.zeros((1, 2), bool))),
                     (B, "wait_while_quiet", lambda: None), (lv.P, "load_depth", lambda sid: sid),
                     (B, "occluder_clearance", lambda cube, v, dist, cos: np.full(len(v), 0.01, np.float32))]
        with contextlib.ExitStack() as stack:
            for target, name, value in stand_ins:
                stack.enter_context(mock.patch.object(target, name, value))
            stack.enter_context(self.margin(0.05))
            stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
            lv.main()
        with np.load(os.path.join(work, "proj", "labels-south.npz")) as lb:
            tl, ranked, label, seenbits, clearbits = (lb[k] for k in ("texel_label", "ranked", "label", "seenbits", "clearbits"))
        with open(os.path.join(work, "proj", "labels-south.json"), encoding="utf-8") as f:
            margin = json.load(f)["occluder_margin"]
        self.assertTrue(np.array_equal(B.unpack_bits(clearbits, W), clear) and np.array_equal(B.unpack_bits(seenbits, W), seen))
        self.assertEqual(ranked.reshape(2, -1).tolist(), [[0, 1, 2, 3, 4, 5]] * 2)
        sequence = lv.block_sequence(ranked, label, seenbits, W)    # from the labels file's own arrays
        self.assertEqual(sequence[0, 0, lv.RANKED:].tolist(), [7, 0, 1, 2, 3, 4, 5, 6])    # 7 saw all 64 texels, 0 to 5 all but (7, 7)
        self.assertEqual(sequence[0, 1, lv.RANKED:].tolist(), [0, 1, 2, 3, 4, 5, 7, 6])
        expected = np.zeros((H, W), np.int16)                        # station 0, the label, saw every other texel clear
        expected[0, 0] = expected[0, second] = 7                     # the first of the sequence that saw it clear
        expected[n - 1, n - 1] = 7                                   # the first of the sequence that saw it at all
        self.assertEqual(tl.tolist(), expected.tolist())
        old = [self.old_order(D[:, 0, b], keep[:, 0, b], cover[:, 0, b], 0) for b in (0, 1)]
        self.assertEqual(old, [list(range(S))] * 2)                  # the label, the other candidates by data cost, then by clear cover
        for c in (0, second):
            self.assertEqual(next(int(s) for s in sequence[0, c // n] if s >= 0 and clear[s, 0, c]), tl[0, c])
            self.assertEqual(next(s for s in old[c // n] if clear[s, 0, c]), 6)  # the old order took 6
        self.assertEqual(next(s for s in old[0] if seen[s, n - 1, n - 1]), 6)    # so would it for the doubtful texel,
        self.assertFalse(seen[ranked[0, 0], n - 1, n - 1].any())                 # and the ranking alone gives it none
        self.assertEqual((margin["texels_given_a_clear_view_from_outside_the_ranking"], margin["texels_given_a_doubtful_view"]), (2, 1))

    def test_a_statistics_cache_is_good_for_its_own_margin_alone(self):
        lv = self.lv
        bits = np.zeros((1, 1, 1), np.uint8)
        plain = dict(visbits=bits)                                                # made without a margin: none of its arrays
        made_at_50 = dict(visbits=bits, seenbits=bits, occluder_margin=np.float64(0.05))
        unrecorded = dict(visbits=bits, seenbits=bits)                            # the margin's arrays, from before it was recorded
        with self.margin(0.0):
            lv.same_margin("X:/elsewhere/stats.npz", plain)
            with self.assertRaisesRegex(SystemExit, r"stats\.npz: these statistics were made with an occluder margin of 0\.05 m; this run's is 0 m"):
                lv.same_margin("X:/elsewhere/stats.npz", made_at_50)
            with self.assertRaisesRegex(SystemExit, "an occluder margin they do not record; this run's is 0 m"):
                lv.same_margin("X:/elsewhere/stats.npz", unrecorded)
        with self.margin(0.05):
            lv.same_margin("X:/elsewhere/stats.npz", made_at_50)
            with self.assertRaisesRegex(SystemExit, r"an occluder margin of 0 m; this run's is 0\.05 m\. Remove the file"):
                lv.same_margin("X:/elsewhere/stats.npz", plain)                   # no margin's arrays, and a margin is set
            with self.assertRaisesRegex(SystemExit, "do not record"):
                lv.same_margin("X:/elsewhere/stats.npz", unrecorded)
        with self.margin(0.08):
            with self.assertRaisesRegex(SystemExit, r"an occluder margin of 0\.05 m; this run's is 0\.08 m"):
                lv.same_margin("X:/elsewhere/stats.npz", made_at_50)


class WallMeasure(unittest.TestCase):
    """measure/walls/wallviews.py: the measure the wall scripts share, on a small wall. A texel is set against the
    clean texels within reach on its own surface, and against nothing else."""

    @classmethod
    def setUpClass(cls):
        import importlib.util  # noqa: PLC0415
        blas = {k: os.environ.get(k) for k in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS")}
        spec = importlib.util.spec_from_file_location("wallviews", os.path.join(ROOMS, "measure", "walls", "wallviews.py"))
        cls.wv = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.wv)
        for k, v in blas.items():                                   # it asks for one BLAS thread for its own runs: not this process's
            os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)

    def test_a_texel_is_set_against_its_clean_neighbours_on_its_own_surface(self):
        wv = self.wv
        H = W = 3 * wv.REACH
        L = np.full((H, W), 100.0, np.float32)
        depth = np.zeros((H, W), np.float32)
        depth[:, W // 2:] = 0.05                                    # a thing 5 cm proud over the right half
        L[:, W // 2:] = 40.0                                        # and darker
        clean = np.ones((H, W), bool)
        mid = H // 2
        clean[mid, :] = False                                       # the row under test is not its own surroundings
        r = np.array([mid, mid, mid])
        c = np.array([W // 2 - 1, W // 2, 2])                       # the last plaster column, the thing's first, and one near the wall's end
        ref, count = wv.surroundings(L, clean, depth, r, c)
        self.assertEqual(ref.tolist(), [100.0, 40.0, 100.0])        # each against its own surface, though the other is a texel away
        self.assertEqual(ref.dtype, np.float32)
        rows = 2 * wv.REACH                                         # the rows within reach, less the texel's own
        self.assertEqual(count.tolist(), [rows * (wv.REACH + 1), rows * (wv.REACH + 1), rows * (2 + wv.REACH + 1)])
        # A neighbour that is not clean, or lies another surface away, never counts; a texel with none is not judged.
        ref, count = wv.surroundings(L, np.zeros((H, W), bool), depth, r, c)
        self.assertTrue(np.all(np.isnan(ref)) and np.all(count == 0))
        depth[mid, 5] = 0.02                                        # a texel alone on its own level: nothing within 10 mm of it
        ref, count = wv.surroundings(L, clean, depth, np.array([mid]), np.array([5]))
        self.assertEqual(count.tolist(), [0])
        self.assertLess(wv.NEAR_DEPTH, 0.02)

    def test_luminance_is_in_srgb_levels(self):
        wv = self.wv
        rgb = np.array([[[0.0, 0.0, 0.0], [1.0, 1.0, 1.0], [0.2140, 0.2140, 0.2140]]], np.float32)
        out = wv.levels(rgb)
        self.assertEqual(out.shape, (1, 3))
        self.assertTrue(np.allclose(out[0], [0.0, 255.0, 127.5], atol=0.3))   # linear 0.214 is sRGB's mid grey
        bits = np.zeros((2, 1, 1), np.uint8)
        bits[1, 0, 0] = 0b01000000                                  # station 1 saw column 1
        self.assertEqual(wv.bit(bits, np.array([0, 1, 1]), np.array([0, 0, 0]), np.array([1, 1, 0])).tolist(), [False, True, False])

    def test_a_clean_texel_is_not_its_own_surroundings(self):
        # A changed texel is never among the clean ones, so it never votes on its own surroundings. A clean texel
        # judged as a control must be judged the same way, or the control flatters itself (found in review).
        wv = self.wv
        H = W = 2 * wv.REACH + 1
        mid = wv.REACH
        L = np.full((H, W), 100.0, np.float32)
        L[mid, mid] = 10.0                                          # one clean texel far darker than the wall round it
        depth = np.zeros((H, W), np.float32)
        ref, count = wv.surroundings(L, np.ones((H, W), bool), depth, np.array([mid]), np.array([mid]))
        self.assertEqual((float(ref[0]), int(count[0])), (100.0, H * W - 1))
        clean = np.zeros((H, W), bool)
        clean[mid, mid - 1:mid + 2] = True                          # the texel and one clean neighbour on each side
        L[mid, mid - 1], L[mid, mid + 1] = 0.0, 100.0
        ref, count = wv.surroundings(L, clean, depth, np.array([mid]), np.array([mid]))
        self.assertEqual((float(ref[0]), int(count[0])), (50.0, 2))  # of 0 and 100; with itself it would be its own 10

    def test_two_builds_are_counted_as_pairs_with_an_exact_sign_test(self):
        from fractions import Fraction  # noqa: PLC0415
        from math import comb  # noqa: PLC0415
        wv = self.wv

        def exact(worse, better):                                   # the definition, in fractions: twice the smaller tail of a fair coin
            n, k = worse + better, min(worse, better)
            return float(min(Fraction(1), Fraction(2 * sum(comb(n, i) for i in range(k + 1)), 2 ** n)))

        self.assertEqual(wv.sign_test(0, 0), 1.0)                   # nothing changed: no evidence either way
        self.assertEqual(wv.sign_test(5, 5), 1.0)                   # as many each way
        self.assertEqual(wv.sign_test(0, 5), 2 / 32)                # all five one way: both tails of (1/2)^5
        self.assertEqual(wv.sign_test(9, 1), 2 * (1 + 10) / 1024)   # C(10, 0) + C(10, 1) of 2^10, both tails
        self.assertEqual(wv.sign_test(1, 9), wv.sign_test(9, 1))    # which build is called worse does not change it
        # Exact to the float, far out in a tail and near an even split: a normal curve is out by ten times in the first.
        for worse, better in ((841, 367), (300, 330), (2, 61), (33, 30)):
            self.assertEqual(wv.sign_test(worse, better), exact(worse, better), (worse, better))
        self.assertTrue(2e-43 < wv.sign_test(841, 367) < 4e-43)     # the Saloon's second build, its dark texels: not chance
        self.assertTrue(0.3 < wv.sign_test(6000, 6100) < 0.4)       # twelve thousand pairs neither overflow nor take long
        self.assertEqual(wv.sign_test(0, 1200), 0.0)                # under the smallest float: nought, and no error
        # A count straight from numpy: its integers wrap round where Python's grow, and gave a p below nought.
        self.assertEqual(wv.sign_test(np.int64(30), np.int64(33)), exact(30, 33))
        self.assertEqual(wv.sign_test(np.array([5]).sum(), np.int32(70)), exact(5, 70))
        among = np.array([True] * 8 + [False] * 2)
        worse = np.array([True] * 6 + [False] * 2 + [True, False])  # the ninth is worse, and is not among the texels counted
        better = np.array([False] * 9 + [True])                     # nor is the tenth, which is better
        self.assertEqual(wv.paired_counts(worse, better, among), dict(worse=6, better=0, unchanged=2, p_exact=2 / 64, p_worse=1 / 64))
        better[6] = True                                            # one of the eight turns better
        self.assertEqual(wv.paired_counts(worse, better, among),
                         dict(worse=6, better=1, unchanged=1, p_exact=2 * (1 + 7) / 128, p_worse=(1 + 7) / 128))

    def test_is_it_worse_is_one_sided_and_a_family_of_tests_is_corrected(self):
        from fractions import Fraction  # noqa: PLC0415
        from math import comb  # noqa: PLC0415
        wv = self.wv

        def tail(worse, better):                                    # the definition: at least `worse` heads of a fair coin
            n = worse + better
            return float(Fraction(sum(comb(n, i) for i in range(worse, n + 1)), 2 ** n))

        self.assertEqual(wv.sign_test_worse(0, 0), 1.0)
        self.assertEqual(wv.sign_test_worse(8, 1), 10 / 512)        # C(9, 8) + C(9, 9) of 2^9
        self.assertEqual(wv.sign_test_worse(1, 8), 1 - 1 / 512)     # the better build is not called worse
        self.assertEqual(wv.sign_test_worse(5, 5), tail(5, 5))      # an even split: a little over a half, not 1
        for worse, better in ((841, 367), (30, 33), (0, 7), (7, 0), (13, 4)):
            self.assertEqual(wv.sign_test_worse(worse, better), tail(worse, better), (worse, better))
            if worse > better:                                      # where it is the worse, the two-sided p is twice the one-sided
                self.assertEqual(wv.sign_test(worse, better), min(1.0, 2 * tail(worse, better)), (worse, better))
        self.assertEqual(wv.sign_test_worse(np.int64(30), np.int64(33)), tail(30, 33))     # numpy's integers, as in sign_test
        # Holm: the smallest p times the number of tests, the next times one fewer, never below the one before, each
        # in its own place.
        self.assertEqual(wv.holm([]), [])
        self.assertEqual(wv.holm([0.03]), [0.03])
        self.assertEqual(wv.holm([0.04, 0.01, 0.03]), [0.06, 0.03, 0.06])       # 0.01 x 3; 0.03 x 2; 0.04 x 1, raised to 0.06
        self.assertEqual(wv.holm([0.5, 0.9, 0.001]), [1.0, 1.0, 0.003])         # capped at 1
        raw = [0.039] + [0.5] * 23                                  # one wall of eight, on one judgement of three, at 0.039
        self.assertGreater(wv.holm(raw)[0], 0.9)                    # is no finding among twenty-four tests

    def test_is_it_worse_against_the_control_s_own_share(self):
        # Guards sign_test_worse_against, with which compare_builds reads a wall's patches against its control's own
        # split (SG6): the exact binomial tail, at least `worse` of `worse + better` turning worse each with the
        # control's share of worse, against its definition in fractions; at an even share, or where the control has
        # no changed pair, it is sign_test_worse itself.
        from fractions import Fraction  # noqa: PLC0415
        from math import comb  # noqa: PLC0415
        wv = self.wv

        def tail(worse, better, control_worse, control_better):     # the definition
            q = Fraction(control_worse, control_worse + control_better) if control_worse + control_better else Fraction(1, 2)
            n = worse + better
            return float(sum(comb(n, i) * q ** i * (1 - q) ** (n - i) for i in range(worse, n + 1)))

        f = wv.sign_test_worse_against
        for case in ((8, 1, 61, 183), (8, 1, 183, 61), (13, 4, 88, 122), (0, 7, 3, 9), (7, 0, 3, 9), (30, 33, 311, 473), (1, 0, 1, 20000)):
            self.assertEqual(f(*case), tail(*case), case)
        # The review's case: fireplace-front-end, off, 8 patches worse and 1 better against a control of 61/183 (a
        # share of 0.25): about 1.1e-4, where an even split gives 10/512.
        self.assertTrue(1.0e-4 < f(8, 1, 61, 183) < 1.1e-4)
        for worse, better in ((8, 1), (0, 0), (5, 5), (13, 4), (1, 8), (0, 3)):
            self.assertEqual(f(worse, better, 0, 0), wv.sign_test_worse(worse, better), (worse, better))
            self.assertEqual(f(worse, better, 7, 7), wv.sign_test_worse(worse, better), (worse, better))
        self.assertEqual((f(1, 3, 0, 9), f(0, 3, 0, 9), f(4, 0, 9, 0)), (0.0, 1.0, 1.0))     # a control all one way
        self.assertEqual(f(np.int64(8), np.int64(1), np.int64(61), np.int64(183)), tail(8, 1, 61, 183))   # numpy's integers

    def test_the_chance_that_a_family_of_raw_tests_names_some_wall(self):
        # Guards chance_of_reaching and chance_of_any, behind the records' chance that the per-wall tests, taken
        # raw at 0.05, name some wall by chance alone (TM4): a sign test on 5 patches or fewer cannot reach 0.05;
        # on 6 only all six one way does, either way; a family's chance is one less the product of each one's
        # chance of not reaching it, which for few patches is far below 1 - 0.95^k.
        from fractions import Fraction  # noqa: PLC0415
        from math import comb  # noqa: PLC0415
        wv = self.wv
        self.assertEqual([wv.chance_of_reaching(n) for n in range(6)], [0.0] * 6)
        self.assertEqual(wv.chance_of_reaching(6), 2 / 64)
        self.assertEqual(wv.chance_of_reaching(np.int64(6)), 2 / 64)            # a count straight from numpy
        for n in (9, 17, 38):                                       # against the definition, in fractions
            want = Fraction(sum(comb(n, w) for w in range(n + 1) if wv.sign_test(w, n - w) < 0.05), 2 ** n)
            self.assertEqual(wv.chance_of_reaching(n), float(want), n)
            self.assertLess(wv.chance_of_reaching(n), 0.05)         # the exact test is conservative
        self.assertEqual(wv.chance_of_any([]), 0.0)
        self.assertEqual(wv.chance_of_any([6, 6]), 1 - (1 - 2 / 64) ** 2)
        self.assertEqual(wv.chance_of_any([5, 0, 3]), 0.0)
        saloon = [4, 9, 26, 0, 9, 12, 1, 1, 1, 4, 9, 17, 2, 4, 11, 2, 4, 11, 1, 0, 3, 5, 21, 38]    # the first build against the third
        self.assertTrue(0.27 < wv.chance_of_any(saloon) < 0.28 < 0.70 < 1 - 0.95 ** 24)

    def test_a_patch_is_one_unit_whatever_is_left_out_of_it(self):
        wv = self.wv
        mask = np.zeros((40, 74), bool)
        for k in range(10):                                         # ten patches of 3 x 5 texels, two columns apart
            mask[10:13, 2 + 7 * k:7 + 7 * k] = True
        lab, n = wv.patch_image(mask)
        self.assertEqual(n, 10)
        corner = np.zeros((3, 3), bool)
        corner[0, 0] = corner[1, 1] = True
        self.assertEqual(wv.patch_image(corner)[1], 1)              # texels that touch at a corner are one patch
        r, c = np.nonzero(mask)
        patch = lab[r, c]
        k, i = (c - 2) // 7, (r - 10) * 5 + (c - 2) % 7             # which patch a texel is in, and which of its fifteen it is
        every, none = np.ones(len(r), bool), np.zeros(len(r), bool)
        ten = dict(patches=10, worse=10, better=0, unchanged=0, p_exact=2 / 1024, p_worse=1 / 1024)
        self.assertEqual(wv.patch_counts(patch, every, none, every), ten)          # every texel turned worse
        # Each patch's middle column is left out (not judged): still ten patches, not twenty halves. Found in review:
        # patches made of the counted texels alone gave twenty units and a p a thousand times smaller.
        judged = (c - 2) % 7 != 2
        self.assertEqual(int(judged.sum()), 10 * 12)
        self.assertEqual(wv.patch_counts(patch, every, none, judged), ten)
        self.assertEqual(wv.patch_counts(patch, every, none, k < 3), dict(patches=3, worse=3, better=0, unchanged=0, p_exact=2 / 8, p_worse=1 / 8))
        self.assertEqual(wv.patch_counts(patch, every, none, none), dict(patches=0, worse=0, better=0, unchanged=0, p_exact=1.0, p_worse=1.0))
        # A patch is worse where more of its texels turned worse than better: 8 against 7 is worse, 7 against 8 better,
        # 7 against 7 with one as it was is neither.
        worse = np.where(k == 0, i < 8, np.where(k <= 2, i < 7, True))
        better = np.where(k == 0, i >= 8, np.where(k == 1, i >= 7, np.where(k == 2, (i >= 7) & (i < 14), False)))
        self.assertEqual(wv.patch_counts(patch, worse, better, every), dict(patches=10, worse=8, better=1, unchanged=1, p_exact=2 * (1 + 9) / 512, p_worse=(1 + 9) / 512))


class CompareBuilds(unittest.TestCase):
    """measure/walls/compare_builds.py: its per-wall computation (compare_wall) and its bar (wall_tests), on tiny
    made-up walls. Each wall starts as grey plaster at 100 levels on one surface, every texel on station 0 in both
    builds, seen clear by it and coloured in both photographs; each test changes what it needs. And
    labels_diff.py's check of a build's labels against the forecast written before it (against_forecast)."""

    @classmethod
    def setUpClass(cls):
        import importlib.util  # noqa: PLC0415
        walls = os.path.join(ROOMS, "measure", "walls")
        blas = {k: os.environ.get(k) for k in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS")}
        spec = importlib.util.spec_from_file_location("wallviews", os.path.join(walls, "wallviews.py"))
        cls.wv = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.wv)
        before = sys.modules.get("wallviews")
        sys.modules["wallviews"] = cls.wv                           # compare_builds imports it by name, as it does beside it
        try:
            spec = importlib.util.spec_from_file_location("compare_builds", os.path.join(walls, "compare_builds.py"))
            cls.cb = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(cls.cb)                         # reads no argument and no file: that is all main()'s
            spec = importlib.util.spec_from_file_location("labels_diff", os.path.join(walls, "labels_diff.py"))
            cls.ld = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(cls.ld)                         # likewise
        finally:
            if before is None:
                sys.modules.pop("wallviews", None)
            else:
                sys.modules["wallviews"] = before
        for k, v in blas.items():                                   # wallviews asks for one BLAS thread for its own runs: not this process's
            os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)

    @staticmethod
    def wall(H, W, stations=3):
        return dict(old=np.zeros((H, W), np.int32), new=np.zeros((H, W), np.int32),
                    clear1=np.ones((stations, H, W), bool), clear2=np.ones((stations, H, W), bool),
                    L1=np.full((H, W), 100.0, np.float32), L2=np.full((H, W), 100.0, np.float32),
                    ok1=np.ones((H, W), bool), ok2=np.ones((H, W), bool), valid=np.ones((H, W), bool),
                    depth=np.zeros((H, W), np.float32), covered=np.zeros((H, W), bool), reference=None, filled1=None)

    @staticmethod
    def copy(w):
        return {k: v.copy() if isinstance(v, np.ndarray) else v for k, v in w.items()}

    def compare(self, w):
        H, W = w["old"].shape
        return self.cb.compare_wall("made-up", w["old"], w["new"], np.packbits(w["clear2"], axis=-1), np.packbits(w["clear1"], axis=-1),
                                    w["L1"], w["L2"], w["ok1"], w["ok2"], w["valid"], w["depth"], w["covered"],
                                    0.005 * np.arange(W), 3.0 - 0.005 * np.arange(H), np.random.default_rng(7), w["reference"], w["filled1"])

    def test_a_changed_patch_is_one_unit_where_its_middle_cannot_be_judged(self):
        # Guards 37266a83 through the whole computation: patches made of the counted texels alone cut this patch in
        # two at its middle column (two units, and a p too small). By patch it is one patch of every texel whose
        # label differs; by own patch, one patch of every texel of its class, judged or not.
        one = dict(worse=1, better=0, unchanged=0, p_exact=1.0, p_worse=0.5)
        for how in ("under a photo patch", "not coloured in the first build"):
            with self.subTest(how):
                w = self.wall(48, 48)
                w["new"][20:23, 20:25] = 1                          # one patch of 3 x 5 texels takes station 1
                w["L2"][20:23, 20:25] = 40.0                        # and every texel of it turns dark
                if how == "under a photo patch":
                    w["covered"][20:23, 22] = True
                else:
                    w["ok1"][20:23, 22] = False
                row, masks = self.compare(w)
                part = row["left_to_be_seen"]
                self.assertEqual(part["texels"], 12)                # the middle column is not judged
                self.assertFalse(masks["left_to_be_seen"][:, 22].any())
                self.assertEqual(part["paired"]["dark"], dict(worse=12, better=0, unchanged=0, p_exact=2 / 4096, p_worse=1 / 4096))
                for unit in ("paired_by_patch", "paired_by_own_patch"):
                    self.assertEqual(part[unit]["patches"], 1, unit)
                    self.assertEqual(part[unit]["dark"], one, unit)

    def test_a_class_s_own_patches_do_not_move_with_another_class(self):
        # Guards the own patch, the unit of a test stated in advance on one class (SG4): the connected patches of
        # every texel of that class, judged or not. Two blobs of doubtful-to-clear texels a column apart are two own
        # patches whether or not the column between them changes station as another class (clear to clear), which
        # joins them into one patch of all the changed texels; on the Saloon the same texels gave 8 or 42 units by
        # what else changed. A column of the class itself that cannot be judged (under a photo patch) does join
        # them: it is kept in its component.
        alone = self.wall(40, 48)
        blobs = np.zeros((40, 48), bool)
        blobs[18:21, 20:23] = blobs[18:21, 24:27] = True
        gap = np.zeros((40, 48), bool)
        gap[18:21, 23] = True
        alone["new"][blobs] = 1
        alone["L2"][blobs] = 40.0                                   # every texel of both blobs turns dark
        alone["clear1"][0][blobs] = False                           # the first build's station saw them doubtfully: doubtful to clear

        def units(w):
            row, masks = self.compare(w)
            self.assertTrue(np.array_equal(masks["doubtful_to_clear"], blobs))      # the same judged texels every time
            part = row["doubtful_to_clear"]
            return part["paired_by_own_patch"], part["paired_by_patch"]

        own, shared = units(alone)
        two = dict(worse=2, better=0, unchanged=0, p_exact=0.5, p_worse=0.25)
        self.assertEqual((own["patches"], own["dark"]), (2, two))
        self.assertEqual(shared["patches"], 2)
        beside = self.copy(alone)
        beside["new"][gap] = 2                                      # clear to clear: both builds' stations saw it clear
        own_beside, shared_beside = units(beside)
        self.assertEqual(own_beside, own)                           # the own unit and every verdict by it: unchanged
        self.assertEqual(shared_beside["patches"], 1)               # the shared unit moves with the other class
        hidden = self.copy(alone)
        hidden["new"][gap] = 1
        hidden["clear1"][0][gap] = False                            # the class's own, doubtful to clear
        hidden["covered"][gap] = True                               # and not to be seen: not judged
        own_hidden, _ = units(hidden)
        self.assertEqual((own_hidden["patches"], own_hidden["dark"]), (1, dict(worse=1, better=0, unchanged=0, p_exact=1.0, p_worse=0.5)))
        # Pooled over walls, the own patches are summed as the patches are, and printed beside them with p_worse.
        rows = [self.compare(w)[0] for w in (alone, beside)]
        pooled = self.cb.pairs_over_the_walls(rows, "doubtful_to_clear", "paired_by_own_patch")
        self.assertEqual(self.cb.total(rows, "doubtful_to_clear", "paired_by_own_patch", "patches"), 4)
        self.assertEqual(pooled["dark"], dict(worse=4, better=0, unchanged=0, p_exact=2 / 16, p_worse=1 / 16))

    def test_a_control_texel_is_not_among_its_own_surroundings(self):
        # Guards the control through the whole computation (found in review, 37266a83): a clean texel judged as a
        # control is set against its clean neighbours without itself, as a changed texel is. Control texel T has
        # exactly FEW clean neighbours on its own surface, all beyond the control's reach, half at 40 levels and
        # half at 100 (median 70); T is 100 in the first build and 40 in the second, so it turns dark (40 < 0.85 x
        # 70) and is off in both. Among its own surroundings it would make their median 100 and then 40, and be
        # neither. Every other control texel is plaster at 100 on the other surface.
        wv = self.wv
        R, few = wv.REACH, wv.FEW
        self.assertEqual(few % 2, 0)
        H, W = 2 * R + 2, 2 * R + few // 2 + 10
        w = self.wall(H, W)
        w["depth"][:] = 0.05                                        # the plaster
        c0, t = 5, 5 + R
        w["new"][R, c0] = 1                                         # the one changed texel, judged, on the plaster
        w["depth"][R, t] = 0.0                                      # T, at the edge of the control's reach of it
        w["depth"][R:R + 2, t + 1:t + 1 + few // 2] = 0.0           # T's surface: FEW texels, out of that reach
        w["L1"][R, t + 1:t + 1 + few // 2] = w["L2"][R, t + 1:t + 1 + few // 2] = 40.0
        w["L2"][R, t] = 40.0
        control = self.compare(w)[0]["clean_texels_beside"]
        self.assertGreater(control["texels"], 1)
        self.assertEqual((control["dark"], control["off"]), (1, 1))     # T alone, in the second build
        self.assertEqual(control["paired"]["dark"], dict(worse=1, better=0, unchanged=control["texels"] - 1, p_exact=1.0, p_worse=0.5))
        self.assertEqual((control["paired"]["off"]["worse"], control["paired"]["off"]["better"]), (0, 0))   # off in both builds
        w["L2"][R, t] = 100.0                                       # T as it was: then no control texel is dark
        self.assertEqual(self.compare(w)[0]["clean_texels_beside"]["dark"], 0)

    def test_the_changed_texels_split_into_their_classes(self):
        # Guards the split by what the change did (SG7): a view the first build's station saw doubtfully or clear,
        # to one the second build's station saw doubtfully or clear; a former hole judged against the first build's
        # photograph as the atlas fills it, in all_left_to_be_seen and never in left_to_be_seen; a texel the second
        # build left without a station in no class; a former hole under a photo patch counted in all, not seen.
        H, W = 40, 90
        w = self.wall(H, W)
        expect = {}
        for kind, c0 in (("doubtful_to_clear", 10), ("doubtful_to_doubtful", 20), ("clear_to_clear", 30), ("clear_to_doubtful", 40), ("former_holes", 50)):
            m = np.zeros((H, W), bool)
            m[18:20, c0:c0 + 2] = True
            expect[kind] = m
            w["new"][m] = 1
            w["L2"][m] = 40.0                                       # each turns dark in the second build
        w["clear1"][0][expect["doubtful_to_clear"] | expect["doubtful_to_doubtful"]] = False     # the first build's station saw them doubtfully
        w["clear2"][1][expect["doubtful_to_doubtful"] | expect["clear_to_doubtful"]] = False     # the second build's did
        hidden = np.zeros((H, W), bool)
        hidden[18:20, 60:62] = True                                 # a former hole under a photo patch
        w["new"][hidden] = 1
        w["covered"][hidden] = True
        holes = expect["former_holes"] | hidden
        w["old"][holes] = -1                                        # the first build left them without a station
        w["ok1"][holes] = False                                     # and coloured nothing there
        w["L1"][holes] = 0.0                                        # what its photograph holds there is not what it shows
        w["filled1"] = np.full((H, W), 100.0, np.float32)           # the atlas fills them from the plaster round them
        w["new"][18, 70] = -1                                       # a texel the second build left without a station
        w["ok2"][18, 70] = False
        row, masks = self.compare(w)
        kept = expect["doubtful_to_clear"] | expect["doubtful_to_doubtful"] | expect["clear_to_clear"] | expect["clear_to_doubtful"]
        four = dict(worse=4, better=0, unchanged=0, p_exact=2 / 16, p_worse=1 / 16)
        for kind, m in expect.items():
            self.assertTrue(np.array_equal(masks[kind], m), kind)
            self.assertEqual(row[kind]["texels"], 4, kind)
            self.assertEqual(row[kind]["paired"]["dark"], four, kind)     # a former hole too: against the fill, not the empty photograph
            self.assertEqual((row[kind]["paired_by_patch"]["patches"], row[kind]["paired_by_own_patch"]["patches"]), (1, 1), kind)
        self.assertTrue(np.array_equal(masks["left_to_be_seen"], kept))
        self.assertTrue(np.array_equal(masks["all_left_to_be_seen"], kept | expect["former_holes"]))
        self.assertTrue(np.array_equal(masks["changed"], kept | holes))   # the texel without a station is not compared
        self.assertEqual((row["station_changed"], row["left_to_be_seen"]["texels"], row["all_left_to_be_seen"]["texels"]), (16, 16, 20))
        self.assertEqual({k: row["former_holes"][k] for k in ("in_all", "under_a_patch", "took_a_clear_view")},
                         dict(in_all=8, under_a_patch=4, took_a_clear_view=8))
        w["filled1"] = None                                         # without the fill a former hole is refused, not read from the empty photograph
        with self.assertRaisesRegex(ValueError, "former hole"):
            self.compare(w)

    def test_the_bar_is_holm_over_the_walls_and_judgements(self):
        # Guards the bar (wall_tests): the family is every judgement of every wall with a judged changed texel left
        # to be seen, and no other; Holm's correction runs over that family; a wall fails only where more of its
        # patches turned worse AND Holm p is under 0.05. The one-sided p at the control's own share is reported
        # beside it and decides nothing (SG6).
        wv, cb = self.wv, self.cb

        def counts(worse, better, unchanged):
            return dict(worse=worse, better=better, unchanged=unchanged, p_exact=wv.sign_test(worse, better), p_worse=wv.sign_test_worse(worse, better))

        def row(wall, splits, control=None, texels=10):
            judged = dict(texels=texels, paired_by_patch=dict(patches=12, **{k: counts(*splits.get(k, (1, 1, 10))) for k in cb.JUDGEMENTS})) if texels else dict(texels=0)
            return dict(wall=wall, all_left_to_be_seen=judged,
                        clean_texels_beside=dict(paired={k: counts(*(control or {}).get(k, (0, 0, 100))) for k in cb.JUDGEMENTS}))

        rows = [row("a", dict(dark=(12, 0, 0))),                    # every patch worse: p 2/4096
                row("b", dict(off=(0, 12, 0))),                     # every patch better: as small a p, and no failure
                row("c", dict(off=(8, 1, 3)), control=dict(off=(61, 183, 3299))),     # raw p 0.039; its control leans better
                row("d", {}, texels=0)]                             # nothing judged: not in the family
        rows += [row(f"e{i}", {}) for i in range(4)]
        tests = cb.wall_tests(rows)
        self.assertEqual(len(tests), 7 * 3)
        self.assertNotIn("d", {x["wall"] for x in tests})
        by = {(x["wall"], x["judgement"]): x for x in tests}
        p = 2 / 4096
        self.assertEqual((by["a", "dark"]["p_holm"], by["b", "off"]["p_holm"]), (21 * p, 21 * p))   # the smallest two: x 21, and x 20 raised to it
        self.assertEqual((by["c", "off"]["p_exact"], by["c", "off"]["p_holm"]), (20 / 512, 19 * 20 / 512))
        self.assertEqual(by["e0", "dark"]["p_holm"], 1.0)
        self.assertEqual([(x["wall"], x["judgement"]) for x in tests if x["fails"]], [("a", "dark")])
        c = by["c", "off"]
        self.assertEqual((c["control_share_worse"], c["p_worse"]), (0.25, wv.sign_test_worse(8, 1)))
        self.assertEqual(c["p_worse_at_control_share"], wv.sign_test_worse_against(8, 1, 61, 183))
        self.assertLess(c["p_worse_at_control_share"], 0.05 / 21)  # it would pass Holm's first step, and does not make c fail
        a = by["a", "dark"]
        self.assertEqual((a["control_share_worse"], a["p_worse_at_control_share"]), (0.5, a["p_worse"]))     # no control pair: an even share

    def test_apart_from_isolates_the_texels_on_neither_build_s_station(self):
        # Guards --apart-from (SG3): comparing a third build (old) with a fourth (new), the first as the reference,
        # unlike_the_reference is exactly the texels the fourth gives a station that is neither the third's nor the
        # first's, and as_the_reference those it gives the first's. Neither holds a texel that did not change, nor
        # one the fourth left without a station; one under a photo patch is counted in all, not left to be seen.
        H, W = 30, 130                                              # not square: rows and columns cannot be swapped unseen
        w = self.wall(H, W)
        first = np.zeros((H, W), np.int32)
        groups = dict(back=(2, 0, 0), back_from_a_third_station=(1, 2, 2), new=(2, 1, 0), new_where_the_third_was_the_first=(0, 1, 0),
                      hole_back=(-1, 0, 0), hole_new=(-1, 2, 0), the_first_had_a_hole=(0, 1, -1), lost=(0, -1, 0),
                      unchanged_unlike_the_first=(1, 1, 0), new_under_a_photo_patch=(2, 1, 0))     # (third's, fourth's, first's)
        at = {}
        for k, (name, (third, fourth, first_s)) in enumerate(groups.items()):
            m = np.zeros((H, W), bool)
            m[14:16, 5 + 12 * k:7 + 12 * k] = True
            at[name] = m
            w["old"][m], w["new"][m], first[m] = third, fourth, first_s
        w["ok2"][at["lost"]] = False
        w["ok1"][at["hole_back"] | at["hole_new"]] = False
        w["covered"][at["new_under_a_photo_patch"]] = True
        w["filled1"] = np.full((H, W), 100.0, np.float32)
        w["reference"] = first
        row, masks = self.compare(w)

        def union(*names):
            return np.logical_or.reduce([at[n] for n in names])

        unlike = union("new", "new_where_the_third_was_the_first", "hole_new", "the_first_had_a_hole", "new_under_a_photo_patch")
        like = union("back", "back_from_a_third_station", "hole_back")
        old, new = w["old"], w["new"]
        self.assertTrue(np.array_equal(unlike, (new >= 0) & (new != old) & (new != first)))      # the groups are the definition
        self.assertTrue(np.array_equal(like, (new >= 0) & (new != old) & (new == first)))
        self.assertTrue(np.array_equal(masks["unlike_the_reference_in_all"], unlike))
        self.assertTrue(np.array_equal(masks["as_the_reference_in_all"], like))
        self.assertTrue(np.array_equal(masks["unlike_the_reference"], unlike & ~at["new_under_a_photo_patch"]))
        self.assertTrue(np.array_equal(masks["as_the_reference"], like))
        self.assertEqual((row["as_the_reference_in_all"], row["unlike_the_reference_in_all"]), (12, 20))
        self.assertEqual((row["as_the_reference"]["texels"], row["unlike_the_reference"]["texels"]), (12, 16))
        self.assertEqual(row["unlike_the_reference"]["paired_by_own_patch"]["patches"], 4)    # its own patches: one a group judged

    def test_apart_from_s_own_patches_are_its_own_texels_judged_or_not(self):
        # Guards the unit of the test stated before the Saloon's fourth build (TM3): unlike_the_reference's own
        # patches are the connected patches of every changed texel whose station is the reference's neither, judged
        # or not, and of nothing else. Two blobs of such texels, a column apart, are joined at one texel. Where that
        # texel went back to the reference's station they are two own patches (numbered by all the changed texels
        # they would be one); where it is of their own kind but under a photo patch, not judged, they are one
        # (numbered by the judged texels alone they would be two); and where it is of their own kind but the earlier
        # build left it uncoloured, so that it is not among the texels compared at all, they are one still (numbered
        # by the compared texels alone they would be two: TP2). By patch, every texel whose label differs, they are
        # one each time. The texel that went back is the one own patch of as_the_reference.
        H, W = 30, 60
        blobs, joint = np.zeros((H, W), bool), np.zeros((H, W), bool)
        blobs[14:17, 20:23] = blobs[14:17, 24:27] = True
        joint[15, 23] = True                                        # touches both blobs; nothing else does
        base = self.wall(H, W)                                      # the third build (old) and the reference: station 0 everywhere
        base["reference"] = np.zeros((H, W), np.int32)
        base["new"][blobs] = 1                                      # the fourth build: neither the third's station nor the first's
        base["L2"][blobs] = 40.0                                    # and every texel of both blobs turns dark
        back = self.copy(base)
        back["old"][joint] = 2                                      # the third build had another station there
        back["new"][joint] = 0                                      # and the fourth went back to the reference's
        hidden = self.copy(base)
        hidden["new"][joint] = 1                                    # of the blobs' own kind
        hidden["covered"][joint] = True                             # under a photo patch: not judged
        uncoloured = self.copy(base)
        uncoloured["new"][joint] = 1                                # of the blobs' own kind
        uncoloured["ok1"][joint] = False                            # the third build left it uncoloured: not compared
        one = dict(worse=1, better=0, unchanged=0, p_exact=1.0, p_worse=0.5)
        two = dict(worse=2, better=0, unchanged=0, p_exact=0.5, p_worse=0.25)
        for name, w, own, in_all, like in (("joined by a texel back on the reference's station", back, two, 18, 1),
                                           ("joined by an unjudged texel of their own kind", hidden, one, 19, 0),
                                           ("joined by a texel of their own kind that one build left uncoloured", uncoloured, one, 18, 0)):
            with self.subTest(name):
                row, masks = self.compare(w)
                part = row["unlike_the_reference"]
                self.assertTrue(np.array_equal(masks["unlike_the_reference"], blobs))       # the same 18 judged texels each time
                self.assertEqual((row["unlike_the_reference_in_all"], row["as_the_reference_in_all"]), (in_all, like))
                self.assertEqual(part["paired_by_own_patch"]["patches"], own["worse"])
                for key in self.cb.JUDGEMENTS:                      # dark, off and farther: every texel of both blobs turned worse
                    self.assertEqual(part["paired_by_own_patch"][key], own, key)
                    self.assertEqual(part["paired_by_patch"][key], one, key)
                self.assertEqual(part["paired_by_patch"]["patches"], 1)
                self.assertEqual(row["as_the_reference"]["texels"], like)                    # the texel that went back, alone
                if like:
                    self.assertEqual(row["as_the_reference"]["paired_by_own_patch"]["patches"], 1)   # and it is one own patch

    def test_labels_diff_checks_every_count_a_forecast_names(self):
        # Guards labels_diff.py --expect (TM6), with which a build's labels are checked against the forecast written
        # before it was made: every total and every per-wall count the forecast names is compared, so a build whose
        # totals match while a wall's count does not is refused, and so is a count the build does not make.
        rows = [dict(wall="front", differ=3, doubtful_to_clear=2, hole_to_clear=1, unexplained=0),
                dict(wall="rear", differ=1, doubtful_to_clear=1, hole_to_clear=0, unexplained=0)]
        total = dict(differ=4, doubtful_to_clear=3, hole_to_clear=1, unexplained=0)
        forecast = dict(total=dict(differ=4, doubtful_to_clear=3, hole_to_clear=1),
                        walls=dict(front=dict(differ=3, doubtful_to_clear=2), rear=dict(hole_to_clear=0)))
        self.assertEqual(self.ld.against_forecast(total, rows, forecast), [])
        # The same totals, and the texels on the wrong walls: one each way.
        moved = dict(forecast, walls=dict(front=dict(doubtful_to_clear=1), rear=dict(doubtful_to_clear=2)))
        self.assertEqual(self.ld.against_forecast(total, rows, moved),
                         ["front doubtful_to_clear: expected 1, found 2", "rear doubtful_to_clear: expected 2, found 1"])
        # A count the build does not make, and a wall it does not have, are differences, not matches.
        absent = dict(total=dict(clear_to_doubtful=0), walls=dict(window=dict(differ=0)))
        self.assertEqual(self.ld.against_forecast(total, rows, absent),
                         ["total clear_to_doubtful: expected 0, found None", "window differ: expected 0, found None"])

    def test_labels_diff_compares_every_array_of_a_wall_s_photographs(self):
        # Guards labels_diff.py --photographs: every file the walls step wrote for the wall (its tiles and their
        # 2.5 mm .fine files, never another wall's whose name begins with this one's), and every array in them, by
        # dtype, shape and bytes, so that the same bytes read as another dtype or shape are not the same array.
        import tempfile  # noqa: PLC0415
        rgb = np.arange(24, dtype=np.float32).reshape(2, 4, 3)
        arrays = {"wall-w-0.npz": dict(rgb=rgb, weight=np.ones((2, 4), np.float32), valid=np.ones((2, 4), bool)),
                  "wall-w-0.fine.npz": dict(rgb8=np.zeros((4, 8, 3), np.uint8), valid=np.ones((4, 8), bool)),
                  "wall-w-front-0.npz": dict(rgb=rgb)}                  # another wall, which must not be counted
        with tempfile.TemporaryDirectory() as root:
            works = [os.path.join(root, k) for k in ("a", "b")]
            for work in works:
                os.makedirs(os.path.join(work, "proj"))
                for name, content in arrays.items():
                    np.savez(os.path.join(work, "proj", name), **content)
            self.assertEqual(self.ld.same_photographs(*works, "w"), dict(files=2, arrays=5, identical=5, differ=[]))
            np.savez(os.path.join(works[1], "proj", "wall-w-front-0.npz"), rgb=rgb + 1)
            self.assertEqual(self.ld.same_photographs(*works, "w")["identical"], 5)
            np.savez(os.path.join(works[1], "proj", "wall-w-0.npz"), **dict(arrays["wall-w-0.npz"], rgb=rgb.view(np.int32)))
            self.assertEqual(self.ld.same_photographs(*works, "w")["differ"], ["wall-w-0.npz: rgb"])     # the same bytes, another dtype
            np.savez(os.path.join(works[1], "proj", "wall-w-1.npz"), rgb=rgb)
            got = self.ld.same_photographs(*works, "w")
            self.assertEqual((got["files"], got["identical"]), (3, 4))
            self.assertEqual(got["differ"], ["wall-w-1.npz: in one build only", "wall-w-0.npz: rgb"])


class PatchSeams(unittest.TestCase):
    """measure/walls/patch_seams.py: what its replay of the atlas step's patches counts (replay), and where it takes
    a patch's feathered edges to be (bands), on made-up walls a metre long and a metre high at 100 texels a metre,
    flat at their own planes, with a feather of 5 texels. "w" is the wall patched: a thing stands before it over
    rows 30 to 49 and columns 40 to 59 (v 0.5 to 0.7, u 0.4 to 0.6). "clean" has nothing before it, to copy from. For
    the fill's counts the same rows and columns are instead a place no station coloured, with nothing standing there."""
    PPM, TOP, F = 100.0, 1.0, 5
    A = ("w", 1.0, 0.2, 0.8, 0.0, 0.6, "copy", ("clean", 0.2, False))      # rows 40 to 99, columns 20 to 79: its top band crosses the thing

    @classmethod
    def setUpClass(cls):
        import importlib.util  # noqa: PLC0415
        walls = os.path.join(ROOMS, "measure", "walls")
        blas = {k: os.environ.get(k) for k in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS")}
        before = sys.modules.get("wallviews")
        spec = importlib.util.spec_from_file_location("wallviews", os.path.join(walls, "wallviews.py"))
        sys.modules["wallviews"] = importlib.util.module_from_spec(spec)   # patch_seams imports it by name, as it does beside it
        try:
            spec.loader.exec_module(sys.modules["wallviews"])
            spec = importlib.util.spec_from_file_location("patch_seams", os.path.join(walls, "patch_seams.py"))
            cls.ps = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(cls.ps)                             # reads no argument and no file: that is all main()'s
        finally:
            if before is None:
                sys.modules.pop("wallviews", None)
            else:
                sys.modules["wallviews"] = before
        for k, v in blas.items():                                       # wallviews asks for one BLAS thread for its own runs: not this process's
            os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)

    def seams(self, thing, *patches, **walls):
        """replay's rows for `patches` with the thing `thing` metres before "w", and wall by wall how many texels
        still show a thing's photograph."""
        w = np.zeros((100, 100), np.float32)
        w[30:50, 40:60] = thing
        raw = dict(w=w, clean=np.zeros((100, 100), np.float32), **walls)
        rows, left, _ = self.ps.replay(raw, list(patches), self.PPM, self.TOP, self.F, atlas.patch)
        return rows, {i: int((t > self.ps.SHOWS).sum()) for i, t in left.items()}

    @staticmethod
    def counts(row):
        return {edge: (e["beneath"], e["shows"]) for edge, e in row["edges"].items()}

    def fills(self, *patches, blank_on=("w",), walls=()):
        """replay's rows for `patches` on flat walls with nothing before them, where no station coloured rows 30 to
        49 and columns 40 to 59 of each wall of `blank_on`, and wall by wall how many texels under a patch still
        show fill."""
        raw = {i: np.zeros((100, 100), np.float32) for i in ("w", "clean", *walls)}
        blank = {i: np.zeros((100, 100), bool) for i in raw}
        for i in blank_on:
            blank[i][30:50, 40:60] = True
        rows, left, spilt = self.ps.replay(raw, list(patches), self.PPM, self.TOP, self.F, atlas.patch, blank=blank)
        self.assertEqual({i: int((t > self.ps.SHOWS).sum()) for i, t in left.items()}, {i: 0 for i in raw})     # fill is no thing
        return rows, {i: int((t > self.ps.SHOWS).sum()) for i, t in spilt.items()}

    @staticmethod
    def fill_counts(row):
        return {edge: (e["unseen"], e["fill_shows"]) for edge, e in row["edges"].items()}

    def test_the_bands_are_where_the_atlas_step_feathers(self):
        # the atlas step's own weights, read as replay reads them (ones laid over zeros), are under 1 on the bands and nowhere else
        zeros, ones = np.zeros((100, 100, 1), np.float32), np.ones((100, 100, 1), np.float32)
        cases = (((0.2, 0.7, 0.2, 0.6), {"top", "left", "right", "bottom"}), ((0.0, 0.5, 0.2, 0.6), {"top", "right", "bottom"}),
                 ((0.5, 1.0, 0.2, 0.6), {"top", "left", "bottom"}), ((0.2, 0.7, 0.0, 0.6), {"top", "left", "right"}),
                 ((0.0, 1.0, 0.0, 0.5), {"top"}))
        for (u0, u1, v0, v1), edges in cases:
            r0, r1, c0, c1 = int(round((1 - v1) * 100)), int(round((1 - v0) * 100)), int(round(u0 * 100)), int(round(u1 * 100))
            weight = atlas.patch(zeros.copy(), u0, u1, v0, v1, "copy", (None, u0, False), 1.0, self.F, self.PPM, self.TOP,
                                 source=ones)[r0:r1, c0:c1, 0]
            cut = self.ps.bands(u0, u1, v0, 1.0, r1 - r0, c1 - c0, self.F)
            self.assertEqual(set(cut), edges, (u0, u1, v0, v1))
            banded = np.zeros(weight.shape, bool)
            for sel in cut.values():
                banded[sel] = True
            self.assertTrue(np.array_equal(banded, weight < 1), (u0, u1, v0, v1))
            self.assertTrue((weight[~banded] == 1).all() and weight.min() == 0)

    def test_a_thing_under_a_seam_shows(self):
        rows, showing = self.seams(0.30, self.A)
        top = rows[0]["edges"]["top"]
        self.assertEqual((top["texels"], top["beneath"], top["most_m"], top["shows"], top["most_share"]), (300, 100, 0.3, 100, 1.0))
        self.assertEqual(top["at"], dict(u=[0.405, 0.595], v=[0.555, 0.595]))
        self.assertEqual(self.counts(rows[0]), dict(top=(100, 100), left=(0, 0), right=(0, 0)))       # on the floor: no bottom edge
        self.assertNotIn("at", rows[0]["edges"]["left"])
        self.assertEqual(showing, dict(w=100, clean=0))

    def test_what_is_not_a_thing_does_not_count(self):
        # moved back to the wall (as a `behind` edit leaves it), within the margin, and an opening
        for thing in (0.0, 0.05, self.ps.NOTHING):
            rows, showing = self.seams(thing, self.A)
            self.assertEqual(self.counts(rows[0]), dict(top=(0, 0), left=(0, 0), right=(0, 0)), thing)
            self.assertEqual(showing, dict(w=0, clean=0), thing)
        # nor a thing wholly inside a patch, which the likeness covers at its whole weight
        inside = ("w", 1.0, 0.2, 0.8, 0.0, 0.8, "copy", ("clean", 0.2, False))        # rows 20 to 99: its top band ends above the thing
        rows, showing = self.seams(0.30, inside)
        self.assertEqual(self.counts(rows[0]), dict(top=(0, 0), left=(0, 0), right=(0, 0)))
        self.assertEqual(showing, dict(w=0, clean=0))
        # nor anything beneath a likeness that is itself of an opening: there is nothing to measure it from
        gap = np.full((100, 100), self.ps.NOTHING, np.float32)
        rows, showing = self.seams(0.30, ("w", 1.0, 0.2, 0.8, 0.0, 0.6, "copy", ("gap", 0.2, False)), gap=gap)
        self.assertEqual(self.counts(rows[0]), dict(top=(0, 0), left=(0, 0), right=(0, 0)))
        self.assertEqual(showing, dict(w=0, clean=0, gap=0))

    def test_a_later_patch_over_a_seam_takes_it_off(self):
        over = ("w", 1.0, 0.3, 0.7, 0.4, 0.8, "copy", ("clean", 0.3, False))          # rows 20 to 59, columns 30 to 69: the thing whole, inside its bands
        rows, showing = self.seams(0.30, self.A, over)
        self.assertEqual(self.counts(rows[0])["top"], (100, 0))                       # beneath it when it was laid; not showing in the end
        self.assertEqual(self.counts(rows[1]), dict(top=(0, 0), left=(0, 0), right=(0, 0), bottom=(0, 0)))
        self.assertEqual(showing, dict(w=0, clean=0))
        # laid the other way round, the first patch's likeness beneath the second's seam is not a thing
        rows, showing = self.seams(0.30, over, self.A)
        self.assertEqual(self.counts(rows[1]), dict(top=(0, 0), left=(0, 0), right=(0, 0)))
        self.assertEqual(showing, dict(w=0, clean=0))

    def test_a_patch_that_only_feathers_across_leaves_its_share(self):
        # the same patch twice: the photograph beneath keeps (1 - weight) squared: 1, 0.64, 0.36, 0.16 and 0.04 down the band
        rows, showing = self.seams(0.30, self.A, self.A)
        self.assertEqual([self.counts(row)["top"] for row in rows], [(100, 80), (60, 80)])    # the second finds it at over half on three rows
        self.assertEqual(showing, dict(w=80, clean=0))

    def test_a_copy_brings_what_its_source_shows(self):
        onward = ("x", 1.0, 0.2, 0.8, 0.0, 0.8, "copy", ("w", 0.2, False))            # the patched part of "w", seam and all, laid on "x"
        rows, showing = self.seams(0.30, self.A, onward, x=np.zeros((100, 100), np.float32))
        self.assertEqual(self.counts(rows[1]), dict(top=(0, 0), left=(0, 0), right=(0, 0)))   # inside the copy, not on its seams
        self.assertEqual(showing, dict(w=100, clean=0, x=100))
        # a clean likeness laid over that part of "x" afterwards takes it off again
        over = ("x", 1.0, 0.3, 0.7, 0.4, 0.8, "copy", ("clean", 0.3, False))
        rows, showing = self.seams(0.30, self.A, onward, over, x=np.zeros((100, 100), np.float32))
        self.assertEqual(showing, dict(w=100, clean=0, x=0))

    def test_a_copied_likeness_stands_where_its_source_was_patched_to(self):
        # "x" has the same thing. The likeness copied from "w" after its patch stands at the wall there, so the thing
        # on "x" is before it; read from "w" as scanned, the likeness would stand where the thing does and hide it.
        x = np.zeros((100, 100), np.float32)
        x[30:50, 40:60] = 0.30
        rows, showing = self.seams(0.30, self.A, ("x", 1.0, 0.2, 0.8, 0.0, 0.6, "copy", ("w", 0.2, False)), x=x)
        self.assertEqual(self.counts(rows[1])["top"], (100, 100))
        self.assertEqual(showing, dict(w=100, clean=0, x=100))

    def test_a_mirrored_likeness_is_measured_from_where_it_stood(self):
        rows, showing = self.seams(0.30, ("w", 1.0, 0.5, 0.9, 0.0, 0.6, "mirror", 0.45))      # columns 50 to 89, drawn from the clean columns 39 to 0
        self.assertEqual(self.counts(rows[0]), dict(top=(50, 50), left=(50, 50), right=(0, 0)))
        self.assertEqual(showing, dict(w=75, clean=0))                                        # the two bands share their corner
        # drawn from the thing's own other half, the likeness stands where the thing does: the measure is from the
        # likeness, and it finds nothing (the module's docstring says so)
        rows, showing = self.seams(0.30, ("w", 1.0, 0.5, 0.9, 0.0, 0.6, "mirror", 0.5))
        self.assertEqual(showing, dict(w=0, clean=0))

    def test_a_place_no_station_coloured_under_a_seam_shows_its_fill(self):
        rows, showing = self.fills(self.A)
        self.assertEqual(self.fill_counts(rows[0]), dict(top=(100, 100), left=(0, 0), right=(0, 0)))
        self.assertEqual(self.counts(rows[0]), dict(top=(0, 0), left=(0, 0), right=(0, 0)))           # and it is not counted as a thing
        self.assertEqual(showing, dict(w=100, clean=0))                 # the rows of the place above the patch are not under a patch
        # without the photographs' word on which texels are coloured, the fill is not counted at all
        flat = dict(w=np.zeros((100, 100), np.float32), clean=np.zeros((100, 100), np.float32))
        rows, _, spilt = self.ps.replay(flat, [self.A], self.PPM, self.TOP, self.F, atlas.patch)
        self.assertIsNone(spilt)
        self.assertEqual(set(rows[0]["edges"]["top"]), {"texels", "beneath", "most_m", "shows", "most_share"})

    def test_a_later_patch_over_the_fill_takes_it_off(self):
        over = ("w", 1.0, 0.3, 0.7, 0.4, 0.8, "copy", ("clean", 0.3, False))          # rows 20 to 59, columns 30 to 69: the place whole, inside its bands
        rows, showing = self.fills(self.A, over)
        self.assertEqual(self.fill_counts(rows[0])["top"], (100, 0))                   # beneath the seam when it was laid; covered in the end
        self.assertEqual(showing, dict(w=0, clean=0))
        # laid the other way round, what lies beneath the second patch's seam is the first's likeness, not fill
        rows, showing = self.fills(over, self.A)
        self.assertEqual(self.fill_counts(rows[1]), dict(top=(0, 0), left=(0, 0), right=(0, 0)))
        self.assertEqual(showing, dict(w=0, clean=0))
        # and a patch that only feathers across it leaves the fill its share, as it leaves a thing's
        rows, showing = self.fills(self.A, self.A)
        self.assertEqual([self.fill_counts(row)["top"] for row in rows], [(100, 80), (60, 80)])
        self.assertEqual(showing, dict(w=80, clean=0))

    def test_a_likeness_brings_the_fill_of_its_source(self):
        # "x" is coloured throughout. It takes its likeness from the part of "w" that holds the place no station
        # coloured, which no patch covers: the fill arrives inside the patch, at its whole weight.
        onward = ("x", 1.0, 0.2, 0.8, 0.0, 0.8, "copy", ("w", 0.2, False))
        rows, showing = self.fills(onward, walls=("x",))
        self.assertEqual(self.fill_counts(rows[0]), dict(top=(0, 0), left=(0, 0), right=(0, 0)))       # not on its seams
        self.assertEqual(showing, dict(w=0, clean=0, x=400))            # "w" has no patch: its own fill is not a patch's
        # a coloured likeness laid over that part of "x" afterwards takes it off again
        over = ("x", 1.0, 0.3, 0.7, 0.4, 0.8, "copy", ("clean", 0.3, False))
        rows, showing = self.fills(onward, over, walls=("x",))
        self.assertEqual(showing, dict(w=0, clean=0, x=0))
        # a mirrored likeness drawn from the place brings it too: columns 60 to 89 from 59 to 30, so the place lands
        # on columns 60 to 79, the first of them at no weight and the next four under the patch's left seam
        rows, showing = self.fills(("w", 1.0, 0.6, 0.9, 0.0, 0.8, "mirror", 0.6))
        self.assertEqual(self.fill_counts(rows[0]), dict(top=(0, 0), left=(0, 80), right=(0, 0)))
        self.assertEqual(showing, dict(w=380, clean=0))


class Windows(unittest.TestCase):
    def test_tops_match_window_relief(self):
        wr = legacy.window_relief()
        U = np.linspace(0, 4, 401)[None, :]
        for shape, kind in (("semicircular", "arched-window"), ("square", "window")):
            self.assertTrue(same(np.broadcast_to(wr.top_at(kind, 2.0, 2.7, 3.76, U), U.shape),
                                 np.broadcast_to(windows._top(shape, 2.0, 2.7, 3.76, None, U), U.shape)))
        seg = windows._top("segmental", 2.0, 2.0, 3.0, 0.4, np.array([1.0, 2.0, 3.0]))
        self.assertTrue(np.allclose(seg, [3.0, 3.4, 3.0]))
        for u in (1.2, 2.0, 2.7):
            self.assertAlmostEqual(roomlib.outline_top("segmental", 2.0, 2.0, 3.0, u, 0.4), float(windows._top("segmental", 2.0, 2.0, 3.0, 0.4, np.array(u))))

    def test_two_planes_and_bars(self):
        glass = SALOON.openings["window-centre"]["glass"]
        V = np.array([[1.4], [3.4], [3.5], [3.53], [5.0]])
        self.assertEqual(windows.plane_depths(glass, V)[:, 0].tolist(), [-0.546, -0.546, -0.546, -0.596, -0.596])
        self.assertEqual(windows.bar_rows(glass, V)[:, 0].tolist(), [False, False, True, False, False])


class Geometry(unittest.TestCase):
    def test_saloon_walls(self):
        for w in SALOON.walls:
            self.assertIsNotNone(SALOON.aligned(w), w["id"])
            self.assertLessEqual(len(SALOON.relief_id(w)), 12)
        reflex = {w["id"]: SALOON.ends_reflex(w) for w in SALOON.walls}
        self.assertEqual(reflex["window-front-end"], (True, False))
        self.assertEqual(reflex["window-front-return"], (False, True))
        self.assertEqual(reflex["front"], (False, False))
        self.assertEqual(sum(a + b for a, b in reflex.values()), 8)

    def test_grand_hall_walls(self):
        self.assertEqual([GH.ends_reflex(w) for w in GH.walls], [(False, False)] * 4)
        self.assertEqual([w["name"] for w in GH.order], ["window", "door", "end", "fire"])

    def test_open_mask_covers_bays_and_open_doors(self):
        wall = SALOON.wmap["front"]
        mask = corners.open_mask(SALOON, wall, (1130, 1402), 200.0, 5.6)
        self.assertTrue(mask[1100, int(1.434 * 200)])              # in the open lobby door
        self.assertFalse(mask[1100, int(4.0 * 200)])               # panelling (the store door is closed anyway)

    def test_old_function_refuses_missing_names(self):
        with self.assertRaises(KeyError):
            old("pack-atlas.py", ["fill", "no_such_function"])


class Things(unittest.TestCase):
    """The things step's functions (roombuild/things.py) on small made-up meshes, placed by a wall's
    frame in a 6 x 4 m room at quarter turn 1: u along the south wall, d before it, y above the floor."""
    CFG = dict(transform=dict(centre=[10.0, 20.0], floorZ=0.5, quarterTurns=1),
               walls=dict(vertices=[[3.0, 2.0], [3.0, -2.0], [-3.0, -2.0], [-3.0, 2.0]],
                          segments=[dict(id=i, kind="solid", height=3.0) for i in ("east", "south", "west", "north")]))

    def setUp(self):
        self.walls = roomlib.wall_map(self.CFG)
        self.south = self.walls["south"]

    def in_frame(self, points, wall="south"):
        """(u, d, y) points in a wall's frame as E57 positions."""
        p = np.asarray(points, float).reshape(-1, 3)
        w = self.walls[wall]
        (cX, cY), (uX, uY), (nX, nY) = w["cornerE57"], w["uE57"], w["normalE57"]
        return np.stack([cX + p[:, 0] * uX + p[:, 1] * nX, cY + p[:, 0] * uY + p[:, 1] * nY, 0.5 + p[:, 2]], axis=1)

    def sheet(self, start, a, b, na, nb, page=0):
        """A rectangle of na x nb squares, two triangles each, from `start` along `a` then `b` (all (u, d, y) in the
        south wall's frame). Square (i, j) is triangles i * nb + j and na * nb + i * nb + j."""
        start, a, b = (np.asarray(v, float) for v in (start, a, b))
        i, j = (g.reshape(-1) for g in np.meshgrid(np.arange(na + 1), np.arange(nb + 1), indexing="ij"))
        points = start + (i[:, None] / na) * a + (j[:, None] / nb) * b
        uv = np.stack([0.1 + 0.8 * i / na, 0.1 + 0.8 * j / nb], axis=1)
        k = (i * (nb + 1) + j).reshape(na + 1, nb + 1)[:-1, :-1].reshape(-1)
        tris = np.concatenate([np.stack([k, k + nb + 1, k + nb + 2], axis=1), np.stack([k, k + nb + 2, k + 1], axis=1)])
        return things.Mesh(self.in_frame(points), uv, np.full(len(points), page), tris)

    def box(self, u, d, y, page=0):
        """A closed box of twelve triangles on eight corners, every face turned one way (outwards in u, d, y)."""
        (u0, u1), (d0, d1), (y0, y1) = u, d, y
        corners_ = [(u0, d0, y0), (u1, d0, y0), (u1, d1, y0), (u0, d1, y0), (u0, d0, y1), (u1, d0, y1), (u1, d1, y1), (u0, d1, y1)]
        tris = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (2, 3, 7), (2, 7, 6), (0, 4, 7), (0, 7, 3), (1, 2, 6), (1, 6, 5)]
        uv = np.array([[0.25 + 0.5 * (c[0] - u0) / (u1 - u0), 0.25 + 0.5 * (c[2] - y0) / (y1 - y0)] for c in corners_])
        return things.Mesh(self.in_frame(corners_), uv, np.full(8, page), np.array(tris, np.int64))

    @staticmethod
    def join(*parts):
        offsets = np.cumsum([0] + [len(m.P) for m in parts[:-1]])
        return things.Mesh(np.concatenate([m.P for m in parts]), np.concatenate([m.UV for m in parts]),
                           np.concatenate([m.page for m in parts]), np.concatenate([m.tris + o for m, o in zip(parts, offsets)]))

    @staticmethod
    def without(mesh, triangles):
        return mesh._replace(tris=np.delete(mesh.tris, triangles, axis=0))

    @staticmethod
    def area(mesh):
        return float(things.triangle_areas(mesh.P, mesh.tris).sum())

    @staticmethod
    def volume(mesh):
        """Six times nothing: the signed volume a closed mesh encloses (its sign says which way its faces turn)."""
        a, b, c = (mesh.P[mesh.tris[:, k]] for k in range(3))
        return float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6)

    def scan(self):
        """A table before the south wall (a top and a front that meet along an edge, on two texture pages), the
        floor under it, the wall's own face 3 cm out, a scrap beside it and something standing under it."""
        return self.join(
            self.sheet((1.0, 0.2, 0.8), (1.0, 0, 0), (0, 0.5, 0), 4, 2, page=3),         # the top: 0.5 m2
            self.sheet((1.0, 0.7, 0.0), (1.0, 0, 0), (0, 0, 0.8), 4, 4, page=5),         # the front, floor to top: 0.8 m2
            self.sheet((0.5, 0.0, 0.005), (2.0, 0, 0), (0, 1.5, 0), 4, 3, page=1),       # the floor, 5 mm up
            self.sheet((0.5, 0.03, 0.0), (2.0, 0, 0), (0, 0, 1.0), 2, 2, page=2),        # the wall's own, 3 cm before its plane
            self.sheet((2.2, 0.3, 0.5), (0.1, 0, 0), (0, 0.1, 0), 1, 1, page=4),         # a scrap: 0.01 m2
            self.sheet((1.3, 0.3, 0.3), (0.4, 0, 0), (0, 0.3, 0), 2, 2, page=6))         # something else under the table

    THING = dict(id="table", name="Table", walls=[dict(wall="south", u=[0.8, 2.4], d=[0.07, 1.2])], y=[0.0, 1.5], leastArea=0.05,
                 drop=[dict(u=[1.2, 1.8], d=[0.2, 0.6], y=[0.0, 0.5])])

    def test_a_walls_frame(self):
        u, d = things.wall_coordinates(self.south, self.in_frame([(0.0, 0.0, 0.0), (1.5, 0.25, 0.8), (6.0, 4.0, 3.0)]))
        self.assertTrue(np.allclose(u, [0.0, 1.5, 6.0], atol=1e-12) and np.allclose(d, [0.0, 0.25, 4.0], atol=1e-12))
        # u = 0 is the wall's left end seen from inside, and d runs into the room: planner (x, y, z) of the three points
        self.assertTrue(np.allclose(things.planner_positions(self.CFG, self.in_frame([(0.0, 0.0, 0.0), (1.5, 0.25, 0.8), (6.0, 4.0, 3.0)])),
                                    [(-3.0, 0.0, -2.0), (-1.5, 0.8, -1.75), (3.0, 3.0, 2.0)], atol=1e-6))
        self.assertEqual(things.planner_positions(self.CFG, self.in_frame([(0, 0, 0)])).dtype, np.float32)

    def test_a_walls_frame_is_plain_sums_on_a_wall_off_the_axes(self):
        """wall_coordinates and before_plane add their products one after the other, as Python does: a BLAS
        product may add them in another order or in one fused step, and the last bit of a corner's place (which
        side of a box's edge it lies on) would then depend on the machine. Along an axis there is no last bit to
        lose; this wall lies off both."""
        corner, along, out = [12.3456789, -7.654321], [0.6, 0.8], [-0.8, 0.6]
        P = np.random.default_rng(3).normal(size=(4000, 3)) * 7
        u, d = things.wall_coordinates(dict(cornerE57=corner, uE57=along, normalE57=out), P)
        rows = [(float(x) - corner[0], float(y) - corner[1]) for x, y, _ in P]
        self.assertEqual(u.tolist(), [x * along[0] + y * along[1] for x, y in rows])
        self.assertEqual(d.tolist(), [x * out[0] + y * out[1] for x, y in rows])
        origin, direction = np.array([1.25, -3.5, 0.75]), np.array([0.48, 0.6, 0.64])
        self.assertEqual(things.before_plane(P, origin, direction).tolist(),
                         [((float(x) - 1.25) * 0.48 + (float(y) + 3.5) * 0.6) + (float(z) - 0.75) * 0.64 for x, y, z in P])

    def test_cut_floor_drop_boxes_and_pieces(self):
        mesh, facts = things.build(self.CFG, self.scan(), self.THING)
        # In the box: the top (16), the front (32), the floor's two squares wholly inside (4), the scrap (2), the other thing (8).
        self.assertEqual(facts["cut"], dict(triangles=62, ofTheFloor=4, withoutPicture=0))
        self.assertEqual(facts["drop"], dict(boxes=1, triangles=8))
        self.assertEqual(facts["twice"], dict(triangles=0))                    # no face of this scan is given twice
        self.assertEqual(facts["pieces"], dict(leastArea=0.05, kept=1, dropped=1, keptArea=1.3, droppedArea=0.01, largestDropped=0.01))
        self.assertEqual(facts["repair"], dict(mirror=None, holes=None))
        self.assertEqual((len(mesh.tris), len(mesh.P), sorted(set(mesh.page.tolist()))), (48, 15 + 25, [3, 5]))
        self.assertAlmostEqual(self.area(mesh), 1.3, places=9)
        self.assertEqual(facts["area"], 1.3)
        u, d = things.wall_coordinates(self.south, mesh.P)
        self.assertTrue(np.allclose([u.min(), u.max(), d.min(), d.max()], [1.0, 2.0, 0.2, 0.7], atol=1e-9))
        # the same triangles whatever the order the scan lists them in
        scan = self.scan()
        again, _ = things.build(self.CFG, scan._replace(tris=scan.tris[::-1]), self.THING)
        self.assertEqual(len(again.tris), 48)

    def test_the_floor_drawn_up_to_a_foot_is_the_floors_and_a_leg_is_not(self):
        """off_floor: a triangle wholly within 2 cm of the floor, or one that touches it and lies within 45.6
        degrees of level (LEVEL), is the floor's; one that stands on the floor is the thing's, down to the floor."""
        P = self.in_frame([
            (1.0, 0.5, 0.005), (1.2, 0.5, 0.005), (1.1, 0.6, 0.015),        # 0: wholly within 2 cm of the floor
            (1.0, 0.7, 0.0), (1.2, 0.7, 0.0), (1.1, 0.8, 0.05),             # 1: touches it and rises 5 cm in 10 (27 degrees)
            (1.2, 0.9, 0.0), (1.0, 0.9, 0.0), (1.1, 1.0, 0.05),             # 2: the same, wound the other way
            (1.0, 1.1, 0.0), (1.2, 1.1, 0.0), (1.1, 1.1, 0.3),              # 3: touches it and stands (a leg's side)
            (1.0, 1.3, 0.0), (1.2, 1.3, 0.0), (1.1, 1.4, 0.1732),           # 4: touches it at 60 degrees
            (1.0, 1.5, 0.3), (1.2, 1.5, 0.3), (1.1, 1.6, 0.3),              # 5: level, 30 cm up
            (1.0, 1.7, 0.03), (1.2, 1.7, 0.03), (1.1, 1.8, 0.04),           # 6: all but level, 3 cm up: it touches nothing
            (1.0, 1.9, 0.0), (1.0, 1.9, 0.0), (1.0, 1.9, 0.5)])             # 7: touches it and has no area (no way to lie)
        tris = np.arange(24).reshape(8, 3)
        self.assertTrue(np.allclose(things.upright(P, tris), [0.995, 0.894, 0.894, 0.0, 0.5, 1.0, 0.995, 0.0], atol=1e-3))
        self.assertEqual(things.off_floor(P, tris, 0.5)[:, 0].tolist(), [9, 12, 15, 18, 21])
        # the limit is 45.6 degrees (LEVEL 0.7): a rise of 9 cm in 10 is the floor's still, one of 11 cm in 10 is not
        for rise, floors in ((0.09, True), (0.11, False)):
            one = self.in_frame([(1.0, 0.7, 0.0), (1.2, 0.7, 0.0), (1.1, 0.8, rise)])
            self.assertEqual(len(things.off_floor(one, np.array([(0, 1, 2)]), 0.5)), 0 if floors else 1)

    def test_a_thing_stands_on_the_floors_plane_wherever_the_scan_has_its_floor(self):
        """The floor's plane is one height for the whole room, and a scan's floor lies a little to either side
        of it. Here it is 13 mm BELOW the plane, and a leg's two faces reach down to it. A cut that began at the
        plane would lose the leg's lowest triangles whole (a triangle is cut by its three corners); instead every
        corner up to 5 cm under the plane is laid on it, so the leg is whole and ends on the plane."""
        heights = [-0.0501, -0.05, -0.013, 0.0, 0.004, 0.8]
        P = self.in_frame([(1.0, 0.5, h) for h in heights])
        on_plane, laid = things.settled(P, 0.5)
        self.assertEqual(laid.tolist(), [False, True, True, False, False, False])
        self.assertTrue(np.array_equal(on_plane[:, :2], P[:, :2]) and np.array_equal(on_plane[~laid], P[~laid]))
        self.assertEqual(on_plane[laid, 2].tolist(), [0.5, 0.5])
        self.assertTrue(np.array_equal(P, self.in_frame([(1.0, 0.5, h) for h in heights])))        # the scan's own positions are not touched

        floor = self.sheet((0.5, 0.0, -0.013), (2.0, 0, 0), (0, 1.5, 0), 4, 3, page=1)             # the scan's floor, 13 mm under the plane
        face = self.sheet((1.2, 0.5, -0.013), (0.1, 0, 0), (0, 0, 0.813), 1, 4, page=2)            # the leg's face to the room, floor to 0.8 m
        flank = self.sheet((1.2, 0.4, -0.013), (0, 0.1, 0), (0, 0, 0.813), 1, 4, page=3)           # and one side, meeting it down the edge at u 1.2
        deep = self.sheet((1.6, 0.5, -0.2), (0.1, 0, 0), (0, 0, 0.5), 1, 1, page=4)                # something that reaches 20 cm under the plane: not the floor's
        scan = self.join(floor, face, flank, deep)
        thing = dict(id="leg", name="Leg", walls=[dict(wall="south", u=[0.8, 2.4], d=[0.07, 1.2])], y=[0.0, 1.5], leastArea=0.05)
        mesh, facts = things.build(self.CFG, scan, thing)
        # in the box: the floor's two squares wholly inside (4 triangles, the floor's own) and the leg's sixteen; nothing of what reaches deeper
        self.assertEqual((facts["cut"], facts["pieces"]["kept"], len(mesh.tris)), (dict(triangles=20, ofTheFloor=4, withoutPicture=0), 1, 16))
        self.assertEqual(facts["floor"], dict(cornersLaid=4, lowest=-0.013))
        height = mesh.P[:, 2] - 0.5
        self.assertEqual((float(height.min()), int((height == 0).sum())), (0.0, 4))
        self.assertAlmostEqual(float(height.max()), 0.8, places=12)
        self.assertAlmostEqual(self.area(mesh), 2 * 0.1 * 0.8, places=12)                           # each face from the plane to its top
        self.assertEqual(float(things.planner_positions(self.CFG, mesh.P)[:, 1].min()), 0.0)        # a reader's floor is at y 0: nothing under it
        self.assertAlmostEqual(float(scan.P[:, 2].min()), 0.3, places=12)                           # and the scan given is as it was
        # a scan whose floor lies ABOVE the plane is left as it is: the thing's feet end where the scan has them
        raised = self.join(self.sheet((1.2, 0.5, 0.006), (0.1, 0, 0), (0, 0, 0.794), 1, 4, page=2), self.sheet((1.2, 0.4, 0.006), (0, 0.1, 0), (0, 0, 0.794), 1, 4, page=3))
        mesh, facts = things.build(self.CFG, raised, thing)
        self.assertEqual((len(mesh.tris), facts["floor"]), (16, dict(cornersLaid=0, lowest=0.006)))
        self.assertAlmostEqual(float((mesh.P[:, 2] - 0.5).min()), 0.006, places=12)

        # What the settle lets in with a leg: round a thin leg the mesh draws its floor up as a tent, steeper
        # than LEVEL takes and in the floor's picture. Here one side of such a tent runs from a corner of the
        # scan's floor, 10 cm before the leg's face, up to the face's first row of corners at 0.19 m (62 degrees
        # from level). Its floor corner is laid on the plane like the leg's own, and it stays: steepness alone
        # does not tell it from a low frame's faces or a leaning leg's, wherever the floor lies.
        tent = things.Mesh(self.in_frame([(1.2, 0.5, 0.19025), (1.3, 0.5, 0.19025), (1.25, 0.6, -0.013)]),
                           np.array([(0.2, 0.6), (0.6, 0.6), (0.4, 0.2)]), np.full(3, 5), np.array([(0, 1, 2)]))
        on_plane, laid = things.settled(tent.P, 0.5)
        self.assertEqual(laid.tolist(), [False, False, True])
        self.assertAlmostEqual(float(things.upright(on_plane, tent.tris)[0]), 0.1 / np.hypot(0.1, 0.19025), places=9)       # 0.465: 62 degrees from level
        self.assertEqual(len(things.off_floor(on_plane, tent.tris, 0.5)), 1)
        mesh, facts = things.build(self.CFG, self.join(scan, tent), thing)
        self.assertEqual((facts["cut"], len(mesh.tris), facts["floor"]), (dict(triangles=21, ofTheFloor=4, withoutPicture=0), 17, dict(cornersLaid=5, lowest=-0.013)))
        # A config names it in a drop box, which takes it by its centre ((1.25, 0.533, 0.127) once its corner is laid) and nothing of the leg.
        box = dict(u=[1.2, 1.3], d=[0.52, 0.56], y=[0.1, 0.15])
        mesh, facts = things.build(self.CFG, self.join(scan, tent), dict(thing, drop=[box]))
        self.assertEqual((facts["drop"], len(mesh.tris), facts["floor"]), (dict(boxes=1, triangles=1), 16, dict(cornersLaid=4, lowest=-0.013)))
        # Its centre is taken as it stands on the plane, not as scanned: as scanned it lies 4 mm lower (0.1225), and a box from 0.125 would miss it.
        self.assertEqual(things.build(self.CFG, self.join(scan, tent), dict(thing, drop=[dict(box, y=[0.125, 0.15])]))[1]["drop"]["triangles"], 1)
        # A shallower side of such a tent, 50 degrees from level (its floor corner 16 cm out), stays as well:
        # nothing between 45.6 degrees and upright is taken because a corner of it was laid on the plane.
        shallow = things.Mesh(self.in_frame([(1.2, 0.5, 0.19025), (1.3, 0.5, 0.19025), (1.25, 0.66, -0.013)]),
                              np.array([(0.2, 0.6), (0.6, 0.6), (0.4, 0.2)]), np.full(3, 6), np.array([(0, 1, 2)]))
        on_plane, _ = things.settled(shallow.P, 0.5)
        self.assertAlmostEqual(float(np.degrees(np.arccos(things.upright(on_plane, shallow.tris)[0]))), 49.9, places=1)
        mesh, facts = things.build(self.CFG, self.join(scan, shallow), thing)
        self.assertEqual((facts["cut"]["ofTheFloor"], len(mesh.tris)), (4, 17))
        # ... and so at every lean between: such a side stays from 46 degrees from level to 89 (the Saloon's
        # piano keeps three with a laid corner, at 49, 50 and 52 degrees; its legs' own faces stand at 88 and more).
        for lean in range(46, 90):
            out = 0.19025 / np.tan(np.radians(lean))                                                   # how far before the face its floor corner lies
            on_plane, laid = things.settled(self.in_frame([(1.2, 0.5, 0.19025), (1.3, 0.5, 0.19025), (1.25, 0.5 + out, -0.013)]), 0.5)
            self.assertAlmostEqual(float(np.degrees(np.arccos(things.upright(on_plane, tent.tris)[0]))), lean, places=6)
            self.assertEqual((laid.tolist(), len(things.off_floor(on_plane, tent.tris, 0.5))), ([False, False, True], 1), lean)
        # How a face lies is judged as it stands once its corners are laid, which is how it is drawn. This one
        # runs from two corners 4 cm under the plane, 5 cm before the leg's face, up to 3 cm on the face: as
        # scanned it rises 7 cm in 5 (54 degrees, a face that stands); laid, 3 cm in 5 (31 degrees): the floor's.
        skirt = things.Mesh(self.in_frame([(1.2, 0.55, -0.04), (1.3, 0.55, -0.04), (1.25, 0.5, 0.03)]),
                            np.array([(0.2, 0.2), (0.6, 0.2), (0.4, 0.6)]), np.full(3, 7), np.array([(0, 1, 2)]))
        self.assertEqual(len(things.off_floor(skirt.P, skirt.tris, 0.5)), 1)                           # as scanned it would stay
        self.assertEqual(len(things.off_floor(things.settled(skirt.P, 0.5)[0], skirt.tris, 0.5)), 0)
        mesh, facts = things.build(self.CFG, self.join(scan, skirt), thing)
        self.assertEqual((facts["cut"], len(mesh.tris)), (dict(triangles=21, ofTheFloor=5, withoutPicture=0), 16))

    def test_a_face_the_scan_has_no_picture_of_is_left_out(self):
        """pictured: a triangle whose picture is thinner than NO_PICTURE of the scan's usual (usual_density:
        the median of the whole mesh, by area)."""
        sheet = self.sheet((1.0, 0.5, 0.2), (1.0, 0, 0), (0, 0, 1.0), 4, 4)        # 1 m2 on 0.8 x 0.8 of its page: 32 triangles alike
        usual = things.usual_density(sheet.P, sheet.UV, sheet.tris)
        self.assertAlmostEqual(usual, 0.8, places=12)                               # 0.8 of a page's side to the metre

        def own(mesh, triangle, uv):
            """The mesh with one triangle on three corners of its own, at these texture positions."""
            corners_ = mesh.tris[triangle]
            tris = mesh.tris.copy()
            tris[triangle] = len(mesh.P) + np.arange(3)
            return things.Mesh(np.concatenate([mesh.P, mesh.P[corners_]]), np.concatenate([mesh.UV, np.asarray(uv, float)]),
                               np.concatenate([mesh.page, mesh.page[corners_]]), tris)

        def shrunk(mesh, triangle, by):
            uv = mesh.UV[mesh.tris[triangle]]
            return own(mesh, triangle, uv.mean(axis=0) + by * (uv - uv.mean(axis=0)))

        self.assertTrue(things.pictured(sheet.P, sheet.UV, sheet.tris, usual).all())
        spoiled = own(sheet, 3, [(0.5, 0.5)] * 3)                                   # its three corners on one texel
        spoiled = own(spoiled, 9, [(0.1, 0.1), (0.5, 0.1), (0.9, 0.1)])             # along a line of them
        spoiled = shrunk(spoiled, 17, 0.25)                                         # a quarter of the others' texels a metre
        spoiled = shrunk(spoiled, 26, 0.35)                                         # a third and more: a picture, if a thin one
        self.assertAlmostEqual(things.usual_density(spoiled.P, spoiled.UV, spoiled.tris), 0.8, places=12)
        seen = things.pictured(spoiled.P, spoiled.UV, spoiled.tris, usual)
        self.assertEqual(np.nonzero(~seen)[0].tolist(), [3, 9, 17])
        # whatever the order of the triangles
        self.assertEqual(np.nonzero(~things.pictured(spoiled.P, spoiled.UV, spoiled.tris[::-1], usual))[0].tolist(), [31 - 17, 31 - 9, 31 - 3])
        self.assertEqual(things.usual_density(spoiled.P, spoiled.UV, spoiled.tris[::-1]), things.usual_density(spoiled.P, spoiled.UV, spoiled.tris))
        # a mesh with no picture at all has nothing to be measured against: every triangle stays
        blank = np.full_like(sheet.UV, 0.5)
        self.assertEqual(things.usual_density(sheet.P, blank, sheet.tris), 0.0)
        self.assertTrue(things.pictured(sheet.P, blank, sheet.tris, 0.0).all())
        self.assertEqual(things.usual_density(sheet.P, sheet.UV, sheet.tris[:0]), 0.0)                  # and so has one with no triangle
        # The median is by AREA. A scan of one photographed wall (2 triangles, 12 m2) and two hundred slivers no
        # station saw (0.02 m2 together): by count the slivers are the usual face and their density, nothing, the
        # measure; by area the wall is, and every sliver is left out.
        wall = self.sheet((0.0, 0.0, 0.0), (4.0, 0, 0), (0, 0, 3.0), 1, 1, page=1)
        slivers = self.sheet((0.5, 0.5, 0.2), (0.1, 0, 0), (0, 0, 0.2), 10, 10, page=2)
        scan = self.join(wall, slivers._replace(UV=np.full_like(slivers.UV, 0.5)))
        usual = things.usual_density(scan.P, scan.UV, scan.tris)
        self.assertAlmostEqual(usual, 0.8 / np.sqrt(12), places=12)
        self.assertEqual(things.pictured(scan.P, scan.UV, scan.tris, usual).tolist(), [True] * 2 + [False] * 200)
        # The measure is the whole scan's, not the cut's: a cut MOSTLY of faces no station saw (here 60% of its
        # area) still loses them. Its own median would be nothing, and nothing would then be left out.
        front = self.sheet((1.0, 0.5, 0.2), (0.4, 0, 0), (0, 0, 1.0), 4, 4, page=3)                  # 0.4 m2 the scan saw
        back = self.sheet((1.4, 0.5, 0.2), (0.6, 0, 0), (0, 0, 1.0), 6, 4, page=4)                   # 0.6 m2 it did not
        cut_ = self.join(front, back._replace(UV=np.full_like(back.UV, 0.5)))
        self.assertEqual(things.usual_density(cut_.P, cut_.UV, cut_.tris), 0.0)
        whole = self.join(wall, cut_)
        usual = things.usual_density(whole.P, whole.UV, whole.tris)
        self.assertEqual(things.pictured(cut_.P, cut_.UV, cut_.tris, usual).tolist(), [True] * 32 + [False] * 48)
        # ... and build measures against the scan it is given, whole: the wall is outside the thing's box, and the
        # unseen 60% of what is inside goes. (Measured against its own cut, nothing would.)
        panel = dict(id="panel", name="Panel", walls=[dict(wall="south", u=[0.8, 2.4], d=[0.07, 1.2])], y=[0.0, 1.5], leastArea=0.05)
        mesh, facts = things.build(self.CFG, whole, panel)
        self.assertEqual((facts["cut"], len(mesh.tris)), (dict(triangles=80, ofTheFloor=0, withoutPicture=48), 32))
        self.assertEqual(len(things.build(self.CFG, whole, panel, usual=0.0)[0].tris), 80)             # a measure handed in is the one used
        # A face is measured as the scan has it, not as it stands once its corners are laid on the floor's plane:
        # laid, a triangle is shorter and the same picture reads finer. This one stands from 4.5 cm under the plane
        # to 3 cm above it with a quarter of the usual texels a metre (no picture); laid, it would read 0.4 of it.
        stub = things.Mesh(self.in_frame([(1.5, 0.9, -0.045), (1.7, 0.9, -0.045), (1.6, 0.9, 0.03)]),
                           np.array([(0.5, 0.5), (0.51, 0.5), (0.505, 0.505)]), np.full(3, 6), np.array([(0, 1, 2)]))
        self.assertAlmostEqual(float(things.picture_density(stub.P, stub.UV, stub.tris)[0]) / usual, 0.25, places=6)
        mesh, facts = things.build(self.CFG, self.join(whole, stub), panel)
        self.assertEqual((facts["cut"], len(mesh.tris)), (dict(triangles=81, ofTheFloor=0, withoutPicture=49), 32))
        # The median is the MIDDLE of the area: of three sheets drawn at an eighth, a quarter and a half of a
        # page's side to the metre (0.3, 0.4 and 0.3 m2), the usual is the second's.
        def drawn(start, width, scale, page):
            sheet = self.sheet(start, (width, 0, 0), (0, 0, 1.0), 1, 1, page=page)
            return sheet._replace(UV=np.array([(0.1, 0.1), (0.1, 0.1 + scale * 1.0), (0.1 + scale * width, 0.1), (0.1 + scale * width, 0.1 + scale * 1.0)]) / 4)
        three = self.join(drawn((0.0, 1.0, 0.0), 0.3, 0.5, 1), drawn((1.0, 1.0, 0.0), 0.4, 1.0, 2), drawn((2.0, 1.0, 0.0), 0.3, 2.0, 3))
        self.assertTrue(np.allclose(things.picture_density(three.P, three.UV, three.tris), np.repeat([0.125, 0.25, 0.5], 2)))
        self.assertAlmostEqual(things.usual_density(three.P, three.UV, three.tris), 0.25, places=12)
        # through build: the thing under the table (its nine corners follow the first 73) has no picture, so it is
        # left out before the drop box that used to take it, and the table comes out the same
        scan = self.scan()
        scan.UV[73:82] = 0.5
        mesh, facts = things.build(self.CFG, scan, self.THING)
        self.assertEqual((facts["cut"], facts["drop"]["triangles"], len(mesh.tris)), (dict(triangles=62, ofTheFloor=4, withoutPicture=8), 0, 48))

    def test_corners_are_joined_by_distance_wherever_the_mesh_stands(self):
        """welded: a texture seam's two copies of a corner, each rounded on its own page's steps, are one corner
        when they stand within WELD of each other. A grid of 2 mm cells from the origin would part these two
        pairs (0.9 mm and 1.1 mm lie either side of a cell's edge) and join them again were the mesh 1 mm along."""
        P = np.array([(0.0009, 0, 0), (0.0009, 1, 0), (-1, 0.5, 0), (0.0011, 0, 0), (0.0011, 1, 0), (1, 0.5, 0)], float)
        tris = np.array([(0, 1, 2), (3, 5, 4)])                             # both wound the same way; they share the edge at x = 1 mm
        for moved in (0.0, 0.0005, 0.001, 0.0015, 123.4567):
            Q = P + moved
            joined = things.welded(Q, tris)
            self.assertEqual((joined[0, 0], joined[0, 1], len(set(joined.reshape(-1).tolist()))), (joined[1, 0], joined[1, 2], 4), moved)
            _, area = things.pieces(Q, tris)
            self.assertTrue(len(area) == 1 and abs(area[0] - 1.0) < 1e-3, (moved, area))      # one piece, not two halves
            loops, loose = things.open_loops(Q, tris)
            self.assertEqual(([len(ring) for ring in loops], loose), ([4], 0), moved)      # its rim alone is open: the seam is no edge
        # 3.1 mm apart is two corners, though no coordinate differs by 2 mm (one cell of such a grid would hold both)
        apart = np.array([(0.0011, 0.0011, 0.0011), (0.0029, 0.0029, 0.0029), (1, 0, 0), (0, 1, 0)], float)
        self.assertEqual(len(set(things.welded(apart, np.array([(0, 2, 3), (1, 3, 2)])).reshape(-1).tolist())), 4)
        # and corners in a row 1.5 mm apart are one, the ends through the middle
        row = np.array([(0, 0, 0), (0.0015, 0, 0), (0.003, 0, 0), (1, 0, 0), (0, 1, 0)], float)
        joined = things.welded(row, np.array([(0, 3, 4), (1, 3, 4), (2, 3, 4)]))
        self.assertEqual(len(set(joined[:, 0].tolist())), 1)
        # a corner no triangle uses is not looked at, however near it stands
        self.assertEqual(len(set(things.welded(np.array([(0, 0, 0), (1, 0, 0), (0, 1, 0), (0.0001, 0, 0)], float), np.array([(0, 1, 2)])).reshape(-1).tolist())), 3)

    def test_a_thing_before_two_walls_is_cut_dropped_and_mirrored_in_the_right_frames(self):
        """A thing in the corner of two walls: it is what lies in BOTH walls' boxes; its drop boxes are read in
        its FIRST wall's frame; and its mirror stands on the wall the mirror names, here the second."""
        # In the south wall's frame (u from the south-west corner, d before the south wall) the west wall's own
        # d is this u, and its u is 4 less this d (it is 4 m long and its left end is its north end).
        inside = self.sheet((0.5, 0.5, 0.5), (0.4, 0, 0), (0, 0.4, 0), 4, 4, page=1)           # in both boxes
        beyond = self.sheet((1.1, 0.5, 0.5), (0.3, 0, 0), (0, 0.4, 0), 3, 4, page=2)           # in the south's box, past the west's (1 m out)
        other = self.sheet((0.2, 1.0, 0.5), (0.1, 0, 0), (0, 0.2, 0), 1, 2, page=3)            # in both boxes: something else, to be dropped
        scan = self.join(inside, beyond, other)
        thing = dict(id="stand", name="Stand", y=[0.0, 1.0], leastArea=0.01,
                     walls=[dict(wall="south", u=[0.0, 1.5], d=[0.07, 1.5]), dict(wall="west", u=[2.5, 4.0], d=[0.07, 1.0])],
                     drop=[dict(u=[0.15, 0.35], d=[0.95, 1.25], y=[0.4, 0.6])])
        mesh, facts = things.build(self.CFG, scan, thing)
        self.assertEqual((facts["cut"]["triangles"], facts["drop"]["triangles"], facts["pieces"]["kept"], len(mesh.tris)), (32 + 4, 4, 1, 32))
        u, d = things.wall_coordinates(self.south, mesh.P)
        self.assertTrue(np.allclose([u.min(), u.max(), d.min(), d.max()], [0.5, 0.9, 0.5, 0.9], atol=1e-9))
        # the same numbers read in the west wall's frame would be a box that holds nothing: the drop box is the south's
        uw, dw = things.wall_coordinates(self.walls["west"], other.P)
        self.assertTrue(np.allclose([uw.min(), uw.max(), dw.min(), dw.max()], [2.8, 3.0, 0.2, 0.3], atol=1e-9))
        # mirrored on the WEST wall about its u 3.4 (0.6 m before the south wall), keeping its right (towards the corner):
        # what lies from 0.5 to 0.6 m before the south wall, and its reflection from 0.6 to 0.7
        mirrored, facts = things.build(self.CFG, scan, dict(thing, mirror=dict(wall="west", about=3.4, keep="right")))
        u, d = things.wall_coordinates(self.south, mirrored.P)
        self.assertTrue(np.allclose([u.min(), u.max(), d.min(), d.max()], [0.5, 0.9, 0.5, 0.7], atol=1e-9))
        self.assertAlmostEqual(self.area(mirrored), 0.4 * 0.2, places=9)
        self.assertEqual((facts["repair"]["mirror"]["wall"], facts["repair"]["mirror"]["trianglesBefore"]), ("west", 32))

    def test_a_texture_position_off_its_page_is_refused(self):
        scan = self.scan()
        scan.UV[3] = (1.5, 0.5)                                             # a corner of the top: the scan would repeat its page there
        with self.assertRaises(SystemExit) as refused:
            things.build(self.CFG, scan, self.THING)
        self.assertIn("thing table: a corner's texture position lies outside its page", str(refused.exception))
        scan = self.scan()
        scan.UV[:15, 0] *= (1.0 + 1e-7) / scan.UV[:15, 0].max()             # the top's picture stretched to end a float's breadth past the edge: on the page
        self.assertGreater(float(scan.UV[:15, 0].max()), 1.0)
        self.assertEqual(len(things.build(self.CFG, scan, self.THING)[0].tris), 48)

    def test_pieces_are_joined_across_a_texture_seam_and_listed_largest_first(self):
        scan = self.scan()
        label, area = things.pieces(scan.P, scan.tris[:16 + 32 + 24])       # top, front, floor
        self.assertTrue(np.allclose(area, [3.0, 1.3]))                      # the floor, then the table (two sheets, one piece)
        self.assertEqual((sorted(set(label[:48].tolist())), sorted(set(label[48:].tolist()))), ([1], [0]))
        # two sheets that touch at one corner only are two pieces: a surface does not run on through a point
        low = self.sheet((1.0, 0.5, 0.2), (0.3, 0, 0), (0, 0, 0.3), 3, 3)
        high = self.sheet((1.3, 0.5, 0.5), (0.2, 0, 0), (0, 0, 0.2), 2, 2)       # from the first one's top right corner, up and along
        both = self.join(low, high)
        label, area = things.pieces(both.P, both.tris)
        self.assertTrue(np.allclose(area, [0.09, 0.04]))
        self.assertEqual((sorted(set(label[:18].tolist())), sorted(set(label[18:].tolist()))), ([0], [1]))
        # and they are one where they share a whole side of a triangle
        beside = self.join(low, self.sheet((1.3, 0.5, 0.4), (0.2, 0, 0), (0, 0, 0.2), 2, 2))      # its lower left square's side lies on the first one's right edge
        self.assertTrue(np.allclose(things.pieces(beside.P, beside.tris)[1], [0.13]))
        # A side whose two corners the weld has made one has no length: it is a point, and joins nothing. Here a
        # needle (two of its corners half a millimetre apart) stands at the two sheets' common corner on each of
        # them; the two needles have that "side" in common and no other.
        corner = (1.3, 0.5, 0.5)
        needles = things.Mesh(self.in_frame([corner, (1.3, 0.5, 0.5005), (1.2, 0.5, 0.5),             # on the lower sheet: its side from the corner to (1.2, 0.5, 0.5)
                                             corner, (1.3005, 0.5, 0.5), (1.3, 0.5, 0.6)]),          # on the upper one: its side from the corner to (1.3, 0.5, 0.6)
                              np.full((6, 2), 0.5), np.full(6, 9), np.array([(0, 1, 2), (3, 4, 5)]))
        needled = self.join(low, high, needles)
        label, area = things.pieces(needled.P, needled.tris)
        self.assertTrue(np.allclose(area, [0.09, 0.04], atol=1e-4), area)
        self.assertEqual((label[18 + 8], label[18 + 8 + 1]), (0, 1))                 # each needle with the sheet whose side it lies on
        # `plain`: a side three triangles have joins none of them (a sheet standing on another's inner side is
        # another sheet); a side two have joins them as before
        plate = self.sheet((1.0, 0.5, 0.2), (0.3, 0, 0), (0, 0, 0.3), 3, 3)
        fin = self.sheet((1.1, 0.5, 0.3), (0.1, 0, 0), (0, 0.4, 0), 1, 4)             # stands out from the plate's inner side u 1.1..1.2 at y 0.3
        tee = self.join(plate, fin)
        self.assertTrue(np.allclose(things.pieces(tee.P, tee.tris)[1], [0.13]))
        self.assertTrue(np.allclose(things.pieces(tee.P, tee.tris, plain=True)[1], [0.09, 0.04]))
        self.assertTrue(np.allclose(things.pieces(beside.P, beside.tris, plain=True)[1], [0.13]))
        # ... and so does a side four have: a sheet that passes THROUGH the plate along one of its inner sides
        through = self.join(plate, self.sheet((1.1, 0.3, 0.3), (0.1, 0, 0), (0, 0.4, 0), 1, 4))       # from 20 cm behind the plate to 20 cm before it
        self.assertTrue(np.allclose(things.pieces(through.P, through.tris)[1], [0.13]))
        self.assertTrue(np.allclose(things.pieces(through.P, through.tris, plain=True)[1], [0.09, 0.02, 0.02]))
        # A triangle the weld has closed up is a line, not a third triangle: a needle lying along the side two
        # triangles of a sheet share (two of its corners half a millimetre apart at one end) leaves them one sheet.
        halves = things.Mesh(self.in_frame([(1.0, 0.5, 0.2), (2.0, 0.5, 0.2), (2.0, 0.5, 1.2), (1.0, 0.5, 1.2),      # a square of two triangles on its diagonal
                                            (1.0, 0.5, 0.2), (1.0, 0.5, 0.2005), (2.0, 0.5, 1.2)]),                  # the needle, along that diagonal
                             np.full((7, 2), 0.5), np.full(7, 9), np.array([(0, 1, 2), (0, 2, 3), (4, 5, 6)]))
        for needle in ((4, 5, 6), (6, 4, 5), (5, 6, 4)):                                  # whichever two of its corners the weld makes one
            turned = halves._replace(tris=np.array([(0, 1, 2), (0, 2, 3), needle]))
            label, area = things.pieces(turned.P, turned.tris, plain=True)
            self.assertEqual((label[0], label[1], len(area)), (0, 0, 2), needle)
            self.assertTrue(abs(area[0] - 1.0) < 1e-9 and area[1] < 1e-3, area)
        self.assertEqual(len(things.pieces(halves.P, halves.tris)[1]), 1)                 # joined side to side, the needle is the sheet's
        # More corners than 16 bits count: a side's number is made of its two corners' numbers multiplied, and
        # in 32 bits the side of corners 61,400 and 69,000 would have the number of the side of 46 and 4,412.
        count = 70002
        index = np.arange(count)
        far = np.stack([0.01 * index, 0.013 * (index % 7), 0.017 * (index % 5)], axis=1)                     # every corner a centimetre or more from the next
        lone = [(46, 4412, 5), (61400, 69000, 70001)]
        rest = np.setdiff1d(index, np.array(lone).reshape(-1))
        many = np.concatenate([np.array(lone), rest.reshape(-1, 3)])
        label, area = things.pieces(far, many)
        self.assertEqual((len(area), len(set(label.tolist()))), (len(many), len(many)))             # no two of these triangles share a side
        self.assertEqual(things.welded(far, many).dtype, np.int64)
        # `leastArea` leaves out what is SMALLER: a piece of exactly that area stays (half a metre square is 0.25 m2 to the last bit)
        exact = self.sheet((1.0, 0.5, 0.25), (0.5, 0, 0), (0, 0, 0.5), 1, 1)
        self.assertEqual(things.pieces(exact.P, exact.tris)[1].tolist(), [0.25])
        thing = dict(id="panel", name="Panel", walls=[dict(wall="south", u=[0.5, 2.5], d=[0.07, 1.0])], y=[0.0, 1.5], leastArea=0.25)
        mesh, facts = things.build(self.CFG, exact, thing)
        self.assertEqual((len(mesh.tris), facts["pieces"]["kept"], facts["pieces"]["dropped"]), (2, 1, 0))
        with self.assertRaises(SystemExit) as refused:
            things.build(self.CFG, exact, dict(thing, leastArea=0.26))
        self.assertIn("thing panel: its largest piece is 0.250 m2, less than its leastArea 0.26", str(refused.exception))

    def test_a_drop_box_takes_a_triangle_by_its_centre(self):
        """outside_boxes: a triangle is a drop box's when its CENTRE lies in the box, in the first wall's frame.
        One that reaches into the box from outside stays, and one that reaches out of it from inside goes."""
        P = self.in_frame([(1.9, 0.4, 0.3), (2.3, 0.4, 0.3), (2.3, 0.4, 0.4),          # 0: a corner in the box, its centre (u 2.17) past the box's end
                           (1.5, 0.4, 0.2), (2.2, 0.4, 0.2), (1.6, 0.4, 0.4),          # 1: a corner past the box's end, its centre (u 1.77) inside
                           (1.2, 0.4, 0.3), (1.4, 0.4, 0.3), (1.3, 0.4, 0.6),          # 2: its top above the box, its centre (y 0.4) inside
                           (1.2, 0.5, 0.45), (1.4, 0.5, 0.45), (1.3, 0.5, 0.75),       # 3: the same 15 cm higher: its centre (y 0.55) above the box
                           (1.2, 0.7, 0.1), (1.4, 0.7, 0.1), (1.3, 0.7, 0.2)])         # 4: wholly inside in u and y, and 10 cm past the box in d
        tris = np.arange(15).reshape(5, 3)
        box = dict(u=[1.0, 2.0], d=[0.2, 0.6], y=[0.0, 0.5])
        self.assertEqual(things.outside_boxes(P, tris, 0.5, self.south, [box]).tolist(), [True, False, False, True, True])
        # two boxes: a triangle in either is left out; no box, nothing is
        other = dict(u=[1.0, 2.0], d=[0.6, 0.8], y=[0.0, 0.5])
        self.assertEqual(things.outside_boxes(P, tris, 0.5, self.south, [box, other]).tolist(), [True, False, False, True, False])
        self.assertTrue(things.outside_boxes(P, tris, 0.5, self.south, []).all())

    def test_a_face_given_twice_the_other_way_round_is_kept_once(self):
        """given_twice: of two triangles on the same three corners that run opposite ways round, the later in the
        list is left out. A face repeated the same way round, and a triangle that names a corner twice, are no
        such pair. build() leaves the second out before it sorts the pieces, and counts it."""
        tris = np.array([(0, 1, 2), (0, 2, 1),                 # a pair: the second goes
                         (3, 4, 5), (5, 4, 3), (4, 3, 5),      # a face given twice more the other way round, begun from other corners: both go
                         (6, 7, 8), (7, 8, 6),                 # the same way round twice: no pair
                         (9, 9, 10), (9, 10, 9),               # a corner named twice: a line, no face
                         (2, 1, 0)])                           # the first pair's face a third time, the other way round
        self.assertEqual(things.given_twice(tris).tolist(), [False, True, False, True, True, False, False, False, False, True])
        # the first in the list stays, whichever way round it runs: the same list the other way about keeps the others
        self.assertEqual(things.given_twice(tris[::-1])[::-1].tolist(), [True, False, True, False, False, False, False, False, False, False])
        # each is held to the FIRST on its corners: the first one's way round a second time stays with it
        self.assertEqual(things.given_twice(np.array([(0, 1, 2), (0, 2, 1), (1, 2, 0)])).tolist(), [False, True, False])
        self.assertEqual((things.given_twice(tris[:1]).tolist(), things.given_twice(tris[:0]).tolist()), ([False], []))

        def fin(width):
            """A triangle standing above the table's top on three corners of its own, given once for each of its sides."""
            return things.Mesh(self.in_frame([(1.2, 0.3, 0.9), (1.2 + width, 0.3, 0.9), (1.2, 0.3, 1.2)]), np.array([(0.2, 0.2), (0.6, 0.2), (0.2, 0.5)]),
                               np.full(3, 3), np.array([(0, 1, 2), (0, 2, 1)]))

        # 0.06 m2: a piece of its own, kept, and its face counted once (two would be 0.12 m2)
        mesh, facts = things.build(self.CFG, self.join(self.scan(), fin(0.4)), self.THING)
        self.assertEqual(facts["twice"], dict(triangles=1))
        self.assertEqual((len(mesh.tris), facts["pieces"]["kept"], facts["pieces"]["keptArea"], facts["area"]), (48 + 1, 2, 1.36, 1.36))
        # no corner is left without a direction: a reader's normal for a corner is the sum of its triangles'
        face = np.cross(mesh.P[mesh.tris[:, 1]] - mesh.P[mesh.tris[:, 0]], mesh.P[mesh.tris[:, 2]] - mesh.P[mesh.tris[:, 0]])
        normals = np.zeros_like(mesh.P)
        for k in range(3):
            np.add.at(normals, mesh.tris[:, k], face)
        self.assertGreater(float(np.linalg.norm(normals, axis=1).min()), 1e-6)
        # the one that stays is the first: it runs its three corners in the order the scan first gave them
        above = mesh.tris[(mesh.P[mesh.tris][:, :, 2] > 0.5 + 0.85).all(axis=1)]
        self.assertEqual(len(above), 1)
        self.assertTrue(np.allclose(mesh.P[above[0]], fin(0.4).P, atol=1e-12))
        # 0.03 m2, under the least area: a scrap. Counted twice it would be 0.06 m2 and stay, so the pieces come after.
        mesh, facts = things.build(self.CFG, self.join(self.scan(), fin(0.2)), self.THING)
        self.assertEqual((facts["twice"], len(mesh.tris), facts["pieces"]["kept"], facts["pieces"]["dropped"], facts["pieces"]["droppedArea"]),
                         (dict(triangles=1), 48, 1, 2, 0.04))

    def test_a_thing_that_is_not_there_is_refused_by_name(self):
        for change, want in ((dict(walls=[dict(wall="south", u=[4.0, 5.0], d=[0.07, 1.2])]), "thing table: its box holds no triangle of the scan's mesh"),
                             (dict(y=[0.0, 0.01]), "thing table: its box holds only the floor"),
                             (dict(leastArea=5.0), "thing table: its largest piece is 1.300 m2, less than its leastArea 5"),
                             (dict(drop=[dict(u=[0.0, 6.0], d=[0.0, 4.0], y=[0.0, 3.0])]), "thing table: its drop boxes leave nothing of it")):
            with self.assertRaises(SystemExit) as refused:
                things.build(self.CFG, self.scan(), dict(self.THING, **change))
            self.assertIn(want, str(refused.exception))
        two_pages = self.scan()
        two_pages.page[1] = 9                                              # one corner of the top on another page
        with self.assertRaises(SystemExit) as refused:
            things.build(self.CFG, two_pages, self.THING)
        self.assertIn("two texture pages", str(refused.exception))

    def test_a_triangle_across_a_plane_is_cut_on_it(self):
        P = np.array([(0, 0, 0), (1, 0, 0), (0, 1, 0), (1, 1, 0),             # A = 0 1 2 and B = 1 3 2 share the edge 1-2
                      (2, 0, 0), (3, 0, 0), (2, 1, 0),                         # C, wholly on the kept side
                      (-2, 0, 0), (-1, 0, 0), (-2, 1, 0),                      # D, wholly on the other
                      (0.5, 3, 0), (0.2, 4, 0), (0.3, 3, 1),                   # E touches the plane from the far side
                      (0.5, 5, 0), (0.7, 5, 0), (0.8, 6, 0),                   # F touches it from the kept side
                      (1.0, 7, 0), (0.5, 8, 0), (0.0, 7, 0)], float)           # G: one corner on it, one each side
        tris = np.array([(0, 1, 2), (1, 3, 2), (4, 5, 6), (7, 8, 9), (10, 11, 12), (13, 14, 15), (16, 17, 18)])
        page = np.array([20] * 4 + [21] * 3 + [22] * 3 + [23] * 3 + [25] * 3 + [26] * 3)
        mesh = things.Mesh(P, 0.25 + 0.5 * P[:, :2] / 8, page, tris)
        clipped, on_plane = things.clip(mesh, P[:, 0] - 0.5)
        self.assertEqual(len(clipped.tris), 1 + 2 + 1 + 0 + 0 + 1 + 1)
        # A and B are cut at three places, not four (their shared edge once), and G at one
        self.assertEqual(int(on_plane.sum()), 3 + 1 + 1 + 1)                # the cuts, F's corner and G's corner on the plane
        self.assertTrue((np.abs(clipped.P[on_plane, 0] - 0.5) < 1e-12).all())
        self.assertTrue((clipped.P[:, 0] >= 0.5 - 1e-12).all())
        self.assertEqual(len(clipped.P), len(np.unique(clipped.P, axis=0)))
        # a new corner's texture position is its edge's own at that point (here the texture is one plane over the mesh)
        self.assertTrue(np.allclose(clipped.UV, 0.25 + 0.5 * clipped.P[:, :2] / 8, atol=1e-12))
        kept_ab = clipped.tris[(clipped.P[clipped.tris][:, :, 0].max(axis=1) <= 1.0) & (clipped.P[clipped.tris][:, :, 1].max(axis=1) <= 1.0)]
        self.assertAlmostEqual(float(things.triangle_areas(clipped.P, kept_ab).sum()), 0.5, places=12)       # half the unit square
        a, b, c = (clipped.P[kept_ab[:, k]] for k in range(3))
        self.assertTrue((np.cross(b - a, c - a)[:, 2] > 0).all(), "a cut triangle was turned over")
        self.assertEqual(sorted(set(clipped.page.tolist())), [20, 21, 25, 26])                               # each new corner on its triangle's page
        # the other side of the same plane keeps the rest: nothing is lost and nothing doubled
        other, _ = things.clip(mesh, 0.5 - P[:, 0])
        self.assertAlmostEqual(self.area(clipped) + self.area(other), self.area(mesh), places=12)
        # the cut does not depend on the order of the triangles
        shuffled, _ = things.clip(mesh._replace(tris=tris[::-1]), P[:, 0] - 0.5)
        self.assertEqual(sorted(map(tuple, np.round(shuffled.P, 12).tolist())), sorted(map(tuple, np.round(clipped.P, 12).tolist())))

    def test_a_mirrored_thing_is_whole_and_its_halves_share_the_seam(self):
        box = self.box((1.0, 2.0), (0.2, 0.6), (0.1, 0.5))                  # closed; the plane u = 1.6 passes through it off its middle
        self.assertEqual(things.open_loops(box.P, box.tris), ([], 0))
        both, did = things.mirror(box, self.south, 1.6, "right")
        u, d = things.wall_coordinates(self.south, both.P)
        self.assertTrue(np.allclose([u.min(), u.max()], [1.2, 2.0], atol=1e-12))                 # the right 0.4 m, and its reflection
        self.assertEqual(did, dict(trianglesBefore=12, trianglesKept=len(both.tris) // 2, cornersOnThePlane=8))
        # the plane meets four faces: their four long edges and their four diagonals are cut once each
        on_plane = np.abs(u - 1.6) < 1e-12
        self.assertEqual((int(on_plane.sum()), len(both.P)), (8, 2 * (4 + 8) - 8))
        self.assertEqual(len(both.P), len(np.unique(np.round(both.P, 9), axis=0)), "a corner on the plane is doubled")
        # closed again (no edge is open along the seam), with every face turned outwards: the volume is the box's
        self.assertEqual(things.open_loops(both.P, both.tris), ([], 0))
        self.assertAlmostEqual(self.area(both), 2 * (0.8 * 0.4 + 0.8 * 0.4 + 0.4 * 0.4), places=12)
        self.assertAlmostEqual(self.volume(both), np.sign(self.volume(box)) * 0.8 * 0.4 * 0.4, places=12)
        # each reflected corner has its twin's texture position and page
        kept = (len(both.P) + 8) // 2                                   # the kept half's corners come first, then their twins
        twins = np.nonzero(~on_plane[:kept])[0]
        self.assertTrue(np.array_equal(both.UV[kept:], both.UV[twins]) and np.array_equal(both.page[kept:], both.page[twins]))
        self.assertTrue(np.allclose(u[kept:], 3.2 - u[twins], atol=1e-12) and np.allclose(d[kept:], d[twins], atol=1e-12))
        self.assertTrue(np.allclose(both.P[kept:, 2], both.P[twins, 2]))
        # keeping the left instead
        left, _ = things.mirror(box, self.south, 1.6, "left")
        u, _ = things.wall_coordinates(self.south, left.P)
        self.assertTrue(np.allclose([u.min(), u.max()], [1.0, 2.2], atol=1e-12))
        self.assertEqual(things.open_loops(left.P, left.tris), ([], 0))
        self.assertAlmostEqual(self.volume(left), np.sign(self.volume(box)) * 1.2 * 0.4 * 0.4, places=12)
        # a sheet lying in the plane is its own reflection, and is kept once
        flat = self.sheet((1.6, 0.2, 0.1), (0, 0.4, 0), (0, 0, 0.4), 2, 2)
        once, did = things.mirror(flat, self.south, 1.6, "right")
        self.assertEqual((len(once.tris), len(once.P), did["cornersOnThePlane"]), (8, 9, 9))

    def test_small_holes_are_closed_and_the_open_back_is_not(self):
        sheet = self.sheet((1.0, 0.5, 0.0), (1.0, 0, 0), (0, 0, 1.0), 10, 10, page=7)      # 1 m2 standing before the wall, open all round
        holed = self.without(sheet, [45, 100 + 45])                                          # one square out of its middle
        loops, loose = things.open_loops(holed.P, holed.tris)
        rounds = sorted(round(sum(float(np.linalg.norm(holed.P[b] - holed.P[a])) for a, b in ring), 9) for ring in loops)
        self.assertEqual((rounds, loose), ([0.4, 4.0], 0))
        closed, did = things.close_holes(holed, 0.5)
        self.assertEqual(did, dict(longest=0.5, closed=1, trianglesAdded=4, longestClosed=0.4, leftOpen=1, shortestLeftOpen=4.0, outlinesLeft=0, looseEdges=0))
        self.assertAlmostEqual(self.area(closed), 1.0, places=12)
        self.assertEqual([len(ring) for ring in things.open_loops(closed.P, closed.tris)[0]], [40])       # only the rim is open now
        fan = closed.tris[-4:]
        a, b, c = (closed.P[fan[:, k]] for k in range(3))
        whole = np.cross(sheet.P[sheet.tris[0, 1]] - sheet.P[sheet.tris[0, 0]], sheet.P[sheet.tris[0, 2]] - sheet.P[sheet.tris[0, 0]])
        self.assertTrue((np.cross(b - a, c - a) @ whole > 0).all(), "a fan triangle faces the other way from the sheet")
        # each fan triangle is coloured along its own edge: its new corner's texture position is that edge's middle
        self.assertTrue(np.allclose(closed.UV[fan[:, 2]], (closed.UV[fan[:, 0]] + closed.UV[fan[:, 1]]) / 2))
        self.assertTrue((closed.page[fan[:, 2]] == 7).all() and np.allclose(closed.P[fan[:, 2]], closed.P[fan[:, 2]][0]))
        # a hole no longer than the limit is closed, one longer is left, and nothing is closed with a limit under both
        self.assertEqual(things.close_holes(holed, 0.41)[1]["closed"], 1)
        untouched, did = things.close_holes(holed, 0.39)
        self.assertEqual((did["closed"], did["leftOpen"], did["shortestLeftOpen"], len(untouched.tris)), (0, 2, 0.4, len(holed.tris)))
        # two holes that meet at a corner: their open edges fork there, and they are counted and left alone
        forked = self.without(sheet, [45, 100 + 45, 56, 100 + 56])
        self.assertEqual((len(things.open_loops(forked.P, forked.tris)[0]), things.open_loops(forked.P, forked.tris)[1]), (1, 8))
        self.assertEqual(things.close_holes(forked, 0.5)[1]["closed"], 0)
        # two sheets that meet along an edge, each with its own corners there (a texture seam), are one surface
        pair = self.join(self.sheet((1.0, 0.5, 0.0), (0.5, 0, 0), (0, 0, 1.0), 5, 10, page=1), self.sheet((1.5, 0.5, 0.0), (0.5, 0, 0), (0, 0, 1.0), 5, 10, page=2))
        self.assertEqual([len(ring) for ring in things.open_loops(pair.P, pair.tris)[0]], [40])

    def test_a_parts_own_outline_is_not_closed_as_a_hole(self):
        """A loop of open edges is a hole or an outline. One that may be its own part's outline (the part no
        larger than a circle that long round) is left open: closed, its fan would lie on the part, facing the
        other way, and a reader that draws both sides would draw the part twice."""
        sheet = self.sheet((1.0, 0.5, 0.2), (1.0, 0, 0), (0, 0, 1.0), 10, 10, page=7)      # 1 m2 standing before the wall
        # a flap of 0.005 m2 that stands out from a corner in the sheet's middle, (1.5, 0.5, 0.7), and shares no side with it
        flap = things.Mesh(self.in_frame([(1.5, 0.5, 0.7), (1.5, 0.6, 0.7), (1.5, 0.6, 0.8)]), np.array([(0.2, 0.2), (0.3, 0.2), (0.3, 0.3)]), np.full(3, 8), np.array([(0, 1, 2)]))
        both = self.join(sheet, flap)
        # joined by a corner is not joined: two pieces, and the flap's three sides are a plain loop of their own
        label, area = things.pieces(both.P, both.tris)
        self.assertTrue(np.allclose(area, [1.0, 0.005]) and label[-1] == 1 and not label[:-1].any(), (area, label[-1]))
        loops, loose = things.open_loops(both.P, both.tris)
        self.assertEqual((sorted(len(ring) for ring in loops), loose), ([3, 40], 0))
        closed, did = things.close_holes(both, 0.5)                            # the flap is 0.34 m round: short enough, were it a hole
        self.assertEqual((did["closed"], did["trianglesAdded"], did["outlinesLeft"], len(closed.tris)), (0, 0, 1, len(both.tris)))
        # through build, a piece that small is a scrap and is gone before any hole is looked for
        thing = dict(id="sheet", name="Sheet", walls=[dict(wall="south", u=[0.5, 2.5], d=[0.07, 1.0])], y=[0.0, 1.5], leastArea=0.05, closeHoles=0.5)
        mesh, facts = things.build(self.CFG, both, thing)
        self.assertEqual((facts["pieces"]["kept"], facts["pieces"]["dropped"], facts["pieces"]["droppedArea"], len(mesh.tris)), (1, 1, 0.005, 200))
        self.assertEqual((facts["repair"]["holes"]["closed"], facts["repair"]["holes"]["outlinesLeft"]), (0, 0))
        # ... and where the least area lets it stay, its outline is still not closed
        mesh, facts = things.build(self.CFG, both, dict(thing, leastArea=0.001))
        self.assertEqual((facts["pieces"]["kept"], len(mesh.tris), facts["repair"]["holes"]["closed"], facts["repair"]["holes"]["outlinesLeft"]), (2, 201, 0, 1))
        # A flat part of any size: a square of 0.3 m is 0.09 m2 with an outline 1.2 m round, and a circle that
        # long holds 0.115 m2. However large the limit, its outline is no hole.
        square = self.sheet((1.0, 0.5, 0.2), (0.3, 0, 0), (0, 0, 0.3), 3, 3)
        self.assertEqual([things.close_holes(square, limit)[1][key] for limit in (1.0, 1.5, 99.0) for key in ("closed", "outlinesLeft", "leftOpen")],
                         [0, 0, 1, 0, 1, 0, 0, 1, 0])
        # A part that is NOT flat may have a mouth shorter than that, and it is closed: a box of 0.2 m open at
        # the top is 0.2 m2 with a mouth 0.8 m round (a circle that long holds 0.051 m2).
        box = self.box((1.0, 1.2), (0.3, 0.5), (0.1, 0.3))
        open_box = self.without(box, [2, 3])                                 # its top's two triangles
        lidded, did = things.close_holes(open_box, 1.0)
        self.assertEqual((did["closed"], did["trianglesAdded"], did["outlinesLeft"], did["longestClosed"]), (1, 4, 0, 0.8))
        self.assertEqual(things.open_loops(lidded.P, lidded.tris), ([], 0))
        self.assertAlmostEqual(abs(self.volume(lidded)), 0.2 ** 3, places=12)             # closed again, and the lid faces outwards
        # A sheet is judged by itself. With a fin of 0.04 m2 standing on one of its inner sides the two are one
        # piece of 0.13 m2, more than the circle's 0.115: the square's outline is still its own, and stays open.
        fin = self.sheet((1.1, 0.5, 0.3), (0.1, 0, 0), (0, 0.4, 0), 1, 4)
        tee = self.join(square, fin)
        self.assertTrue(np.allclose(things.pieces(tee.P, tee.tris)[1], [0.13]))
        closed, did = things.close_holes(tee, 1.5)
        self.assertEqual((did["closed"], did["trianglesAdded"], did["outlinesLeft"], len(closed.tris)), (0, 0, 1, len(tee.tris)))
        # ... and with a sheet passing THROUGH it along that side (four triangles on the side): still its own.
        # The sheet that passes through has an outline of its own, 1 m round, on its two halves (0.02 m2 each,
        # together less than the circle's 0.08): that is left open too.
        through = self.join(square, self.sheet((1.1, 0.3, 0.3), (0.1, 0, 0), (0, 0.4, 0), 1, 4))
        self.assertEqual([things.close_holes(through, 1.5)[1][key] for key in ("closed", "outlinesLeft", "leftOpen")], [0, 2, 0])
        # A loop is judged by the sheets ALL its edges are on, taken together, so the answer does not hang on
        # which edge the loop is begun at. Here the sheets are handed in: the triangle that has the hole's first
        # edge is called a sheet of its own (0.005 m2), the rest another (0.975 m2). A hole 0.4 m round in that
        # much sheet is closed; judged by its first edge alone it would be left as a sliver's outline.
        from unittest import mock  # noqa: PLC0415
        holed = self.without(sheet, [45, 100 + 45])
        (ring,) = [ring for ring in things.open_loops(holed.P, holed.tris)[0] if len(ring) == 4]
        for edge in ring:                                                    # whichever of the hole's four edges the lone triangle has
            lone = next(i for i, tri in enumerate(holed.tris) for k in range(3) if (int(tri[k]), int(tri[(k + 1) % 3])) == edge)
            label = np.zeros(len(holed.tris), np.int64)
            label[lone] = 1
            with mock.patch.object(things, "pieces", lambda P, tris, plain=False: (label, np.array([0.975, 0.005]))):
                self.assertEqual([things.close_holes(holed, 0.5)[1][key] for key in ("closed", "outlinesLeft")], [1, 0], edge)
        # and where the sheets its edges are on are small together, it is an outline whatever the piece's size
        with mock.patch.object(things, "pieces", lambda P, tris, plain=False: (label, np.array([0.004, 0.005]))):
            self.assertEqual([things.close_holes(holed, 0.5)[1][key] for key in ("closed", "outlinesLeft")], [0, 1])
        # Their areas are ADDED, every edge's: here each of the hole's four edges is on a sheet of its own of
        # 0.0035 m2. Any three of them make 0.0105, under the circle's 0.0127; the four make 0.014, and it is closed.
        label = np.zeros(len(holed.tris), np.int64)
        for k, edge in enumerate(ring):
            label[next(i for i, tri in enumerate(holed.tris) for j in range(3) if (int(tri[j]), int(tri[(j + 1) % 3])) == edge)] = k + 1
        with mock.patch.object(things, "pieces", lambda P, tris, plain=False: (label, np.array([0.966, 0.0035, 0.0035, 0.0035, 0.0035]))):
            self.assertEqual([things.close_holes(holed, 0.5)[1][key] for key in ("closed", "outlinesLeft")], [1, 0])
        with mock.patch.object(things, "pieces", lambda P, tris, plain=False: (label, np.array([0.966, 0.0035, 0.0035, 0.0035, 0.002]))):
            self.assertEqual([things.close_holes(holed, 0.5)[1][key] for key in ("closed", "outlinesLeft")], [0, 1])       # 0.0125 together
        # An open edge is asked of the whole triangle that has it. A triangle the weld has closed up may run the
        # same two corners (here one lies along each side of a three-sided hole): it is a line, and whether it is
        # listed before or after the sheet, and whichever two of its corners the weld makes one, the hole is the
        # sheet's and is closed.
        three = self.without(sheet, [45])                                    # one triangle out: a hole 0.341 m round
        (rim,) = [ring_ for ring_ in things.open_loops(three.P, three.tris)[0] if len(ring_) == 3]
        extra = np.array([three.P[a] + (0.0, 0.0, 0.0005) for a, _ in rim])  # a second corner half a millimetre from each edge's first
        for turn in range(3):                                                # (a, b, a'), (a', a, b), (b, a', a): each runs its edge from a to b
            needles = np.array([np.roll((a, b, len(three.P) + k), turn) for k, (a, b) in enumerate(rim)])
            for order in (np.concatenate([three.tris, needles]), np.concatenate([needles, three.tris])):
                needled = things.Mesh(np.concatenate([three.P, extra]), np.concatenate([three.UV, three.UV[[a for a, _ in rim]]]),
                                      np.concatenate([three.page, three.page[[a for a, _ in rim]]]), order)
                self.assertEqual([things.close_holes(needled, 0.5)[1][key] for key in ("closed", "trianglesAdded", "outlinesLeft")], [1, 3, 0], turn)
        # A hole in a flat part is closed where the part is larger than the hole's circle: 0.08 m2 round a hole 0.4 m round (0.013 m2).
        ring = self.without(self.sheet((1.0, 0.5, 0.2), (0.3, 0, 0), (0, 0, 0.3), 3, 3), [4, 9 + 4])
        self.assertEqual([things.close_holes(ring, 0.5)[1][key] for key in ("closed", "outlinesLeft", "leftOpen")], [1, 0, 1])
        # The rule's cost: a frame too thin to be told from an outline keeps its hole. A frame 5 cm wide round a hole of
        # 0.2 m is 0.05 m2, and a circle 0.8 m round holds 0.051 m2.
        inner = [i * 6 + j for i in range(1, 5) for j in range(1, 5)]
        frame = self.without(self.sheet((1.0, 0.5, 0.2), (0.3, 0, 0), (0, 0, 0.3), 6, 6), inner + [36 + k for k in inner])
        self.assertAlmostEqual(self.area(frame), 0.05, places=12)
        self.assertEqual([things.close_holes(frame, 1.0)[1][key] for key in ("closed", "outlinesLeft", "leftOpen")], [0, 1, 1])

    # --- legs: thin legs rebuilt below a thing's body ------------------------------------------------------------
    # Two legs of a table before the south wall, as a `legs` entry gives them: the front one leans 2 cm along the
    # wall and is the template, the back one stands upright. Both taper from 2 cm at the floor to 6 cm at 0.5 m.
    LEGS = dict(wall="south", top=0.5, clearBelow=0.45, width=[0.02, 0.06], template=dict(leg=0, y=[0.1, 0.4]),
                at=[dict(u=[1.1, 1.12], d=0.7, clear=dict(u=[1.05, 1.2], d=[0.6, 0.72])),
                    dict(u=[1.1, 1.1], d=0.3, clear=dict(u=[1.02, 1.18], d=[0.2, 0.34]))])

    @staticmethod
    def picture(u, y):
        """A made-up picture laid flat over the south wall's (u, y): the texture position of a point, v from the top."""
        return np.stack([0.2 + 0.5 * (np.asarray(u, float) - 1.0), 0.9 - 0.8 * np.asarray(y, float)], axis=-1)

    def leg_front(self, legs, leg, rows, page=7, d=None, low=0.0, high=None):
        """The front of a leg as a scan that saw it whole has it: a strip of `rows` squares, two triangles each, in the
        plane of the leg's front (or at `d`), from `low` to `high` above the floor, its edges where the entry draws
        them, wearing `picture`. It looks into the room."""
        high = legs["top"] if high is None else high
        strip = self.sheet((0.0, 0.0, 0.0), (1.0, 0, 0), (0, 0, 1.0), 1, rows, page=page)
        side, level = np.repeat([0.0, 1.0], rows + 1), np.tile(np.arange(rows + 1) / rows, 2)       # the sheet's corners: (i, j) is corner i * (rows + 1) + j
        y = low + (high - low) * level
        share = y / legs["top"]
        u = leg["u"][0] + share * (leg["u"][1] - leg["u"][0]) + (side - 0.5) * (legs["width"][0] + share * (legs["width"][1] - legs["width"][0]))
        return strip._replace(P=self.in_frame(np.stack([u, np.full(len(u), leg["d"] if d is None else d), y], axis=1)), UV=self.picture(u, y))

    def test_a_plane_held_to_some_triangles_cuts_those_and_no_others(self):
        """clip with `only`: the legs' clear cuts the triangles it takes on a level plane and leaves every other one
        whole, though it crosses the same plane; a corner that a cut triangle and a whole one share stays one corner."""
        sheet = self.sheet((1.0, 0.5, 0.0), (0.4, 0, 0), (0, 0, 0.4), 2, 2)                # a square of 0.4 m standing on the floor, four squares of 0.2
        s = sheet.P[:, 2] - 0.5 - 0.1                                                      # every corner's height above a plane 0.1 m up: it crosses the lower two squares
        only = np.zeros(8, bool)
        only[[0, 4]] = True                                                                # the lower left square's two triangles
        part, on_plane = things.clip(sheet, s, only=only)
        # the lower left square from 0.1 m up (a triangle of one of its two, a quadrilateral of the other), and the other six whole
        self.assertEqual((len(part.tris), len(part.P), int(on_plane.sum())), (6 + 3, 9 - 1 + 3, 3))
        self.assertAlmostEqual(self.area(part), 0.16 - 0.2 * 0.1, places=12)
        self.assertEqual(len(part.P), len(np.unique(np.round(part.P, 9), axis=0)), "a corner is doubled")
        u, d = things.wall_coordinates(self.south, part.P)
        height = part.P[:, 2] - 0.5
        self.assertTrue(np.allclose(sorted(u[on_plane]), [1.0, 1.1, 1.2], atol=1e-12) and np.allclose(height[on_plane], 0.1, atol=1e-12))
        self.assertTrue(np.allclose(part.UV[on_plane], 0.1 + 0.8 * np.stack([(u[on_plane] - 1.0) / 0.4, height[on_plane] / 0.4], axis=1), atol=1e-12))
        # the other lower square still reaches the floor: the plane was not held to it
        self.assertEqual(sorted(np.round(u[height == 0], 12).tolist()), [1.2, 1.4])
        whole = {tuple(np.round(sheet.P[tri], 12).reshape(-1).tolist()) for tri in sheet.tris[~only]}
        self.assertTrue(whole <= {tuple(np.round(part.P[tri], 12).reshape(-1).tolist()) for tri in part.tris})
        # held to every triangle, or to none in particular, it is the cut the mirror makes; held to no triangle, nothing is cut
        plain, plain_on = things.clip(sheet, s)
        for mask in (None, np.ones(8, bool)):
            again, again_on = things.clip(sheet, s, only=mask)
            self.assertTrue(all(np.array_equal(a, b) for a, b in zip(again, plain)) and np.array_equal(again_on, plain_on))
        self.assertAlmostEqual(self.area(plain), 0.4 * 0.3, places=12)
        none, _ = things.clip(sheet, s, only=np.zeros(8, bool))
        self.assertTrue(np.array_equal(none.tris, sheet.tris) and np.array_equal(none.P, sheet.P))
        # `only` is one true or false for each triangle, and a plain list of them is that
        listed, listed_on = things.clip(sheet, s, only=only.tolist())
        self.assertTrue(all(np.array_equal(a, b) for a, b in zip(listed, part)) and np.array_equal(listed_on, on_plane))
        # ... and anything else is refused in words: one value (numpy would hold the plane to every triangle, or to none,
        # and say nothing), the triangles' numbers, ones and noughts, a list too short or too long, or of another shape
        for other in (True, np.array([True]), np.array([False]), [0, 4], [1, 0, 0, 0, 1, 0, 0, 0], np.ones(3, bool), np.ones(9, bool), np.zeros(0, bool),
                      np.ones((8, 1), bool), np.ones(8)):
            with self.assertRaises(ValueError) as refused:
                things.clip(sheet, s, only=other)
            self.assertIn("clip: `only` says which triangles the plane is held to, one true or false for each of the mesh's 8; it was given as ", str(refused.exception))
        with self.assertRaises(ValueError) as refused:
            things.clip(sheet, s, only=[0, 4])
        self.assertIn("int", str(refused.exception))
        self.assertIn("values of shape (2,)", str(refused.exception))

    def test_a_legs_own_triangles_are_cleared_by_their_centre_and_their_lowest_corner(self):
        """clear_legs: a triangle whose CENTRE lies in a leg's clear box and whose LOWEST corner is below clearBelow
        is the leg's: it is cut at TOP and its part above kept; nothing else is touched."""
        corners_ = [(1.05, 0.5, 0.1), (1.15, 0.5, 0.1), (1.1, 0.5, 0.3),          # 0: in the box, wholly below: gone
                    (1.05, 0.5, 0.25), (1.15, 0.5, 0.25), (1.1, 0.5, 0.65),        # 1: in the box, from under clearBelow to above top: cut at top, its part above kept
                    (1.05, 0.5, 0.5), (1.15, 0.5, 0.5), (1.1, 0.5, 0.7),           # 2: in the box, wholly at top or above: stays
                    (1.05, 0.45, 0.45), (1.15, 0.45, 0.45), (1.1, 0.45, 0.6),      # 3: in the box, its lowest corners AT clearBelow, under top: no leg's, stays whole
                    (1.15, 0.5, 0.1), (1.45, 0.5, 0.1), (1.3, 0.5, 0.3),           # 4: reaches into the box, its centre (u 1.3) outside: stays
                    (1.05, 0.7, 0.1), (1.15, 0.7, 0.1), (1.1, 0.7, 0.3),           # 5: in the box along the wall, 10 cm before it: stays
                    (1.1, 0.5, 0.05), (1.19, 0.5, 0.05), (1.25, 0.5, 0.2),         # 6: reaches out of the box, its centre (u 1.18) inside: gone
                    (1.85, 0.5, 0.1), (1.95, 0.5, 0.1), (1.9, 0.5, 0.3)]           # 7: where the box is as reflected about u 1.5
        mesh = things.Mesh(self.in_frame(corners_), self.picture([c[0] for c in corners_], [c[2] for c in corners_]), np.repeat(np.arange(8), 3) + 20,
                           np.arange(24).reshape(8, 3))
        legs = dict(top=0.5, clearBelow=0.45, at=[dict(clear=dict(u=[1.0, 1.2], d=[0.4, 0.6]))])

        def left(cleared):
            """The triangles left, each by its page (one a triangle of the scan here) with its corners' heights."""
            return {int(cleared.page[tri[0]]) - 20: sorted(np.round(cleared.P[tri, 2] - 0.5, 9).tolist()) for tri in cleared.tris}

        cleared, taken, parted = things.clear_legs(mesh, self.south, 0.5, legs)
        self.assertEqual((taken, parted, len(cleared.tris)), (3, 1, 6))
        self.assertEqual(left(cleared), {1: [0.5, 0.5, 0.65], 2: [0.5, 0.5, 0.7], 3: [0.45, 0.45, 0.6], 4: [0.1, 0.1, 0.3], 5: [0.1, 0.1, 0.3], 7: [0.1, 0.1, 0.3]})
        self.assertAlmostEqual(self.area(cleared), self.area(mesh) - 0.01 - (0.02 - 0.0028125) - 0.5 * 0.09 * 0.15, places=12)       # less 0, all of 1 but its top above 0.5 m, and 6
        # the cut triangle's new corners take the picture at the place they stand at, as the mirror's cut gives it
        u, _ = things.wall_coordinates(self.south, cleared.P)
        self.assertTrue(np.allclose(cleared.UV, self.picture(u, cleared.P[:, 2] - 0.5), atol=1e-12))
        # nothing else is touched: every other triangle has its own three corners, positions and picture, as they were
        before = {tuple(np.concatenate([mesh.P[tri], mesh.UV[tri]], axis=1).reshape(-1).tolist()) for tri in mesh.tris[[2, 3, 4, 5, 7]]}
        self.assertTrue(before <= {tuple(np.concatenate([cleared.P[tri], cleared.UV[tri]], axis=1).reshape(-1).tolist()) for tri in cleared.tris})
        # A leg's triangle that ends under top goes whole, though it reaches above clearBelow: from the floor to top
        # nothing of a leg is left, and a mesh that was that triangle alone is left with none.
        short = [(1.05, 0.5, 0.3), (1.15, 0.5, 0.3), (1.1, 0.5, 0.49)]
        alone = things.Mesh(self.in_frame(short), self.picture([c[0] for c in short], [c[2] for c in short]), np.full(3, 20), np.arange(3).reshape(1, 3))
        nothing, taken, parted = things.clear_legs(alone, self.south, 0.5, legs)
        self.assertEqual((taken, parted, len(nothing.tris), len(nothing.P)), (1, 0, 0, 0))
        # with a mirror's plane the box is also taken as it is reflected: the leg of the other side
        plane = things.mirror_plane(self.south, 1.5)
        cleared, taken, parted = things.clear_legs(mesh, self.south, 0.5, legs, plane)
        self.assertEqual((taken, parted, sorted(left(cleared))), (4, 1, [1, 2, 3, 4, 5]))
        # a second leg's box is taken too, and a box that holds nothing takes nothing
        two = dict(legs, at=legs["at"] + [dict(clear=dict(u=[1.0, 1.2], d=[0.65, 0.75]))])
        self.assertEqual(things.clear_legs(mesh, self.south, 0.5, two)[1:], (4, 1))
        untouched, taken, parted = things.clear_legs(mesh, self.south, 0.5, dict(legs, at=[dict(clear=dict(u=[2.5, 2.6], d=[0.4, 0.6]))]))
        self.assertTrue((taken, parted) == (0, 0) and np.array_equal(untouched.tris, mesh.tris) and np.array_equal(untouched.P, mesh.P))
        # A centre exactly ON an edge of a box is in the box, at each of its four edges. The edge's number is the
        # centre's own, as the stage works it out, so this does not hang on how a decimal is rounded.
        u, d = things.wall_coordinates(self.south, mesh.P)
        cu, cd = float(u[mesh.tris].mean(axis=1)[0]), float(d[mesh.tris].mean(axis=1)[0])            # triangle 0's, the one wholly below the height
        for box in (dict(u=[cu, cu + 0.1], d=[cd - 0.1, cd + 0.1]), dict(u=[cu - 0.1, cu], d=[cd - 0.1, cd + 0.1]),
                    dict(u=[cu - 0.1, cu + 0.1], d=[cd, cd + 0.1]), dict(u=[cu - 0.1, cu + 0.1], d=[cd - 0.1, cd])):
            self.assertTrue(bool(things.in_plan(np.array([cu]), np.array([cd]), box)[0]), box)
            on_edge, taken, _ = things.clear_legs(mesh, self.south, 0.5, dict(top=0.5, clearBelow=0.45, at=[dict(clear=box)]))
            self.assertTrue(taken >= 1 and 20 not in on_edge.page.tolist(), box)                     # triangle 0 (page 20) is gone
        # ... and a hair outside it, it is not
        for box in (dict(u=[np.nextafter(cu, 9.0), cu + 0.1], d=[cd - 0.1, cd + 0.1]), dict(u=[cu - 0.1, np.nextafter(cu, 0.0)], d=[cd - 0.1, cd + 0.1]),
                    dict(u=[cu - 0.1, cu + 0.1], d=[np.nextafter(cd, 9.0), cd + 0.1]), dict(u=[cu - 0.1, cu + 0.1], d=[cd - 0.1, np.nextafter(cd, 0.0)])):
            self.assertFalse(bool(things.in_plan(np.array([cu]), np.array([cd]), box)[0]), box)

    def test_a_rebuilt_leg_is_a_square_tube_that_tapers_to_the_floor_and_looks_outwards(self):
        """leg_mesh: each leg a square prism from the floor's plane to `top`. Its front lies in the plane d = its `d`
        and looks into the room, its middle on the line from u[0] at the floor to u[1] at top; its width runs straight
        from width[0] to width[1]; it is as deep as it is wide, towards the wall. Four faces on LEG_RINGS rings of
        corners, no ends, every face wound to look outwards and with its own corners, left then right as seen from
        outside it."""
        self.assertEqual((things.LEG_RINGS, things.LEG_SHARES), (7, (0.12, 0.88)))
        rings = things.LEG_RINGS
        marks = np.stack(np.meshgrid(np.arange(rings), [0.25, 0.75], indexing="ij"), axis=-1).astype(float)     # each ring's left and right texture positions: (ring, 0.25), (ring, 0.75)
        built = things.leg_mesh(self.south, 0.5, self.LEGS, marks, 91)
        self.assertEqual((len(built.P), len(built.tris), built.tris.dtype, sorted(set(built.page.tolist()))), (2 * 8 * rings, 2 * 4 * 2 * (rings - 1), np.int64, [91]))
        u, d = things.wall_coordinates(self.south, built.P)
        height = built.P[:, 2] - 0.5
        up = np.array([0.0, 0.0, 1.0])
        for k, leg in enumerate(self.LEGS["at"]):
            first = k * 8 * rings
            for ring in range(rings):
                share = ring / (rings - 1)
                middle, width = leg["u"][0] + share * (leg["u"][1] - leg["u"][0]), 0.02 + share * 0.04
                eight = slice(first + 8 * ring, first + 8 * ring + 8)
                self.assertTrue(np.allclose(height[eight], 0.5 * share, atol=1e-12))
                # the front's two, the higher side's, the back's, the lower side's: each from its left to its right, seen from outside
                want = [(middle - width / 2, leg["d"]), (middle + width / 2, leg["d"]), (middle + width / 2, leg["d"]), (middle + width / 2, leg["d"] - width),
                        (middle + width / 2, leg["d"] - width), (middle - width / 2, leg["d"] - width), (middle - width / 2, leg["d"] - width), (middle - width / 2, leg["d"])]
                self.assertTrue(np.allclose(np.stack([u[eight], d[eight]], axis=1), want, atol=1e-12), (k, ring))
                self.assertTrue(np.array_equal(built.UV[eight], np.tile([(ring, 0.25), (ring, 0.75)], (4, 1))), (k, ring))
            self.assertEqual(float(height[first:first + 8].min()), 0.0)                    # it stands on the floor's plane
            tris = built.tris[k * 8 * (rings - 1):(k + 1) * 8 * (rings - 1)]
            self.assertTrue((tris >= first).all() and (tris < first + 8 * rings).all())
            # no ends: every triangle stands on two rings next to each other, and none lies level
            on_ring = (tris - first) // 8
            self.assertTrue((on_ring.max(axis=1) - on_ring.min(axis=1) == 1).all())
            # every face looks outwards: away from the leg's own middle line at its height
            a, b, c = (built.P[tris[:, i]] for i in range(3))
            normal = np.cross(b - a, c - a)
            centre = (a + b + c) / 3
            share = (centre[:, 2] - 0.5) / 0.5
            axis = self.in_frame(np.stack([leg["u"][0] + share * (leg["u"][1] - leg["u"][0]), leg["d"] - (0.02 + share * 0.04) / 2, centre[:, 2] - 0.5], axis=1))
            self.assertTrue((np.einsum("ij,ij->i", normal, centre - axis) > 0).all(), k)
            # ... the front straight into the room, as the scan's own faces that look into it are wound, and the back to the wall
            face = ((tris[:, 0] - first) % 8) // 2
            self.assertTrue(np.allclose(things.facing(built.P, tris[face == 0], self.south), 1.0, atol=1e-12))
            self.assertTrue((things.facing(built.P, tris[face == 2], self.south) < -0.99).all())
            self.assertTrue((np.abs(things.facing(built.P, tris[(face == 1) | (face == 3)], self.south)) < 0.1).all())
            # each face's first corner is its LEFT as one who faces it from outside sees it (to the right of one looking along -normal is -normal x up)
            for f in range(4):
                tri = tris[face == f][0]
                out = np.cross(built.P[tri[1]] - built.P[tri[0]], built.P[tri[2]] - built.P[tri[0]])
                right = np.cross(-out, up)
                for ring in range(rings):
                    lone, rone = first + 8 * ring + 2 * f, first + 8 * ring + 2 * f + 1
                    self.assertGreater(float((built.P[rone] - built.P[lone]) @ right), 0.0, (k, f, ring))
            # its front is a flat trapezoid of the two widths; open at the floor and at the top, and nowhere else
            self.assertAlmostEqual(float(things.triangle_areas(built.P, tris[face == 0]).sum()), (0.02 + 0.06) / 2 * 0.5, places=12)
            loops, loose = things.open_loops(built.P, tris)
            ends = sorted(round(float(np.mean([built.P[a_, 2] for a_, _ in ring])) - 0.5, 9) for ring in loops)
            self.assertEqual(([len(ring) for ring in loops], ends, loose), ([4, 4], [0.0, 0.5], 0), k)
        # the scan's frame, by plain sums as the wall's frame is read: from_wall is wall_coordinates the other way round
        corner, along, out = [12.3456789, -7.654321], [0.6, 0.8], [-0.8, 0.6]
        wall = dict(cornerE57=corner, uE57=along, normalE57=out)
        points = np.random.default_rng(5).normal(size=(500, 3)) * 3
        P = things.from_wall(wall, 0.25, points[:, 0], points[:, 1], points[:, 2])
        self.assertEqual(P.tolist(), [[(corner[0] + float(a) * along[0]) + float(b) * out[0], (corner[1] + float(a) * along[1]) + float(b) * out[1], 0.25 + float(c)]
                                      for a, b, c in points])
        back = things.wall_coordinates(wall, P)
        self.assertTrue(np.allclose(back[0], points[:, 0], atol=1e-12) and np.allclose(back[1], points[:, 1], atol=1e-12))

    def test_every_rebuilt_leg_wears_the_one_face_the_scan_holds_whole(self):
        """leg_picture: the template is the scan's own triangles that look into the room on one leg's front. A leg's
        corner at a height and at a share of its face's width takes the texture position of the point at that share
        of the template's width at that height, read on the template's own triangles; a height outside
        legs.template.y takes the nearest inside it. A template the scan has no whole face for is refused in words."""
        legs = self.LEGS
        leg = legs["at"][0]
        front = self.leg_front(legs, leg, 5)                                                # the front as the scan has it, floor to top, on page 7
        self.assertTrue(np.allclose(things.facing(front.P, front.tris, self.south), 1.0, atol=1e-12))
        # Three faces that are NOT the template, each listed before it and each covering the points read: the same
        # face 3 cm nearer the wall; the same face turned to the wall; and a wide board in the front's own plane
        # whose two triangles have their centres outside the leg's clear box. Each wears another picture.
        behind = self.leg_front(legs, leg, 5, page=8, d=0.67)
        turned = self.leg_front(legs, leg, 5, page=9)
        turned = turned._replace(tris=turned.tris[:, [0, 2, 1]])
        board = self.sheet((0.9, 0.7, 0.0), (1.0, 0, 0), (0, 0, 0.5), 1, 1, page=10)
        scan = self.join(behind, turned, board, front)
        for other in (behind, turned, board):
            other.UV[:] = 0.05
        face = things.template_face(scan, self.south, leg)
        self.assertTrue(np.array_equal(face, front.tris + len(behind.P) + len(turned.P) + len(board.P)))
        self.assertTrue(np.allclose(things.facing(turned.P, turned.tris, self.south), -1.0, atol=1e-12))
        # Nor is a triangle the template that only leans on the front's plane: this one looks into the room, has its
        # centre in the clear box and two of its corners in the plane, and its third stands 3 cm behind it. ALL three
        # corners of a template triangle stand within ON_FACE of the plane.
        leaning = things.Mesh(self.in_frame([(1.07, 0.7, 0.1), (1.15, 0.7, 0.1), (1.11, 0.67, 0.4)]), np.full((3, 2), 0.05), np.full(3, 11), np.array([(0, 1, 2)]))
        self.assertGreater(float(things.facing(leaning.P, leaning.tris, self.south)[0]), 0.99)

        # Nor one that stands on the plane and looks aside: a triangle 2 cm wide, every corner within a centimetre of
        # the plane, turned so many degrees from it about an upright line. Within 45.6 degrees it looks into the room.
        def aside(degrees, page_):
            along = 0.01 * np.array([np.cos(np.radians(degrees)), np.sin(np.radians(degrees))])
            corners_ = [(1.11 - along[0], 0.7 - along[1], 0.2), (1.11 + along[0], 0.7 + along[1], 0.2), (1.11 + along[0], 0.7 + along[1], 0.23)]
            return things.Mesh(self.in_frame(corners_), np.full((3, 2), 0.05), np.full(3, page_), np.array([(0, 1, 2)]))

        forty, fifty, sixty = aside(40, 12), aside(50, 13), aside(60, 14)
        crowd = self.join(leaning, fifty, sixty, forty, front)
        self.assertTrue(np.allclose(things.facing(crowd.P, crowd.tris[1:4], self.south), np.cos(np.radians([50, 60, 40])), atol=1e-12))
        u_, d_ = things.wall_coordinates(self.south, crowd.P)
        self.assertTrue(bool(things.in_plan(u_[crowd.tris[:4]].mean(axis=1), d_[crowd.tris[:4]].mean(axis=1), leg["clear"]).all()))
        self.assertLess(float(np.abs(d_[crowd.tris[1:4]] - 0.7).max()), things.ON_FACE)
        self.assertEqual((things.FACING, things.ON_FACE), (0.7, 0.01))
        self.assertTrue(np.array_equal(things.template_face(crowd, self.south, leg), np.concatenate([forty.tris + 9, front.tris + 12])))
        uv, page = things.leg_picture(scan, self.south, 0.5, legs, "table")
        self.assertEqual((uv.shape, page), ((things.LEG_RINGS, 2, 2), 7))
        heights = np.clip(np.linspace(0.0, 0.5, things.LEG_RINGS), 0.1, 0.4)                # outside 0.1..0.4 the nearest height inside
        middle, width = 1.1 + 0.02 * heights / 0.5, 0.02 + 0.04 * heights / 0.5
        self.assertTrue(np.allclose(uv[:, 0], self.picture(middle - 0.38 * width, heights), atol=1e-12))     # 0.12 of the way across, from the lower u
        self.assertTrue(np.allclose(uv[:, 1], self.picture(middle + 0.38 * width, heights), atol=1e-12))     # and 0.88
        self.assertTrue(np.array_equal(uv[0], uv[1]) and np.array_equal(uv[5], uv[6]) and not np.array_equal(uv[1], uv[2]))
        # the heights are the template's own: read over 0.2..0.3 instead, every ring below takes the row at 0.2 and every ring above the row at 0.3
        narrow, _ = things.leg_picture(scan, self.south, 0.5, dict(legs, template=dict(leg=0, y=[0.2, 0.3])), "table")
        self.assertTrue(np.allclose(narrow[:3, :, 1], 0.9 - 0.8 * 0.2, atol=1e-12) and np.allclose(narrow[4:, :, 1], 0.9 - 0.8 * 0.3, atol=1e-12))
        self.assertAlmostEqual(float(narrow[3, 0, 1]), 0.9 - 0.8 * 0.25, places=12)
        # read_on: a point takes its texture position between its triangle's three corners, and the triangle's page
        one = things.Mesh(np.zeros((6, 3)), np.array([(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)]), np.array([4, 4, 4, 6, 6, 6]),
                          np.array([(0, 1, 2), (3, 4, 5)]))
        across, up = np.array([0.0, 2.0, 0.0, 0.0, 2.0, 4.0]), np.array([0.0, 0.0, 4.0, 5.0, 5.0, 5.0])        # the second triangle is a line as these two draw it
        got, pages, found = things.read_on(one, one.tris, across, up, [(0.6, 2.0), (1.0, 2.0), (1.5, 2.0), (2.0, 5.0), (0.0, 0.0), (-0.1, 1.0)])
        self.assertEqual(found.tolist(), [True, True, False, False, True, False])           # on it, on its edge, past its edge, on the line, on its corner, beside it
        self.assertTrue(np.allclose(got[[0, 1, 4]], [(0.3, 0.5), (0.5, 0.5), (0.0, 0.0)], atol=1e-12) and pages[[0, 1, 4]].tolist() == [4, 4, 4])
        # a point a rounding's breadth past an edge is still on the triangle (the edge two triangles share must not fall
        # between them), and one a thousandth of a millimetre past it is not
        self.assertEqual(things.read_on(one, one.tris, across, up, [(1.0 + 1e-10, 2.0), (1.0 + 1e-6, 2.0)])[2].tolist(), [True, False])
        # ... and of two triangles that both hold a point, the first in the mesh's order gives it
        both = self.join(self.leg_front(legs, leg, 1, page=3), self.leg_front(legs, leg, 1, page=5))
        both.UV[4:] = 0.6
        u, _ = things.wall_coordinates(self.south, both.P)
        for order, want in ((both.tris, 3), (both.tris[::-1], 5)):
            self.assertEqual(things.read_on(both, order, u, both.P[:, 2] - 0.5, [(1.11, 0.25)])[1].tolist(), [want])

        def refused(scan, legs):
            with self.assertRaises(SystemExit) as caught:
                things.leg_picture(scan, self.south, 0.5, legs, "table")
            return str(caught.exception)

        # no face of the scan where the entry puts the leg's front: 3 cm further out than any triangle stands
        self.assertEqual(refused(scan, dict(legs, at=[dict(leg, d=0.74, clear=dict(u=[1.05, 1.2], d=[0.6, 0.76]))] + legs["at"][1:])),
                         "thing table: legs.template: the scan's mesh has no face on the front of leg 0 to take the legs' picture from: none of its "
                         "triangles looks into the room within 1 cm of d = 0.74 on wall south with its centre in that leg's clear box (legs.at[0])")
        # The template's leg may be written as a whole number with a point (0.0): the schema's integer takes it, and
        # so does the checker. It is that leg, in what is read and in what is said, and no index a list refuses.
        floated, _ = things.leg_picture(scan, self.south, 0.5, dict(legs, template=dict(leg=0.0, y=[0.1, 0.4])), "table")
        self.assertTrue(np.array_equal(floated, uv))
        self.assertIn("has no face on the front of leg 1 to take the legs' picture from: none of its triangles looks into the room within 1 cm of d = 0.3 on wall "
                      "south with its centre in that leg's clear box (legs.at[1])", refused(scan, dict(legs, template=dict(leg=1.0, y=[0.1, 0.4]))))
        # ... or the leg's clear box is somewhere else
        self.assertIn("has no face on the front of leg 0", refused(scan, dict(legs, at=[dict(leg, clear=dict(u=[1.3, 1.4], d=[0.6, 0.72]))])))
        # a face that is not whole where the picture is read: this one begins 0.2 m up, and the legs read it from 0.1
        ragged = self.leg_front(legs, leg, 3, low=0.2)
        self.assertEqual(refused(ragged, legs),
                         "thing table: legs.template: the scan's face on the front of leg 0 does not cover u 1.0934 at 0.1 m above the floor, "
                         "0.12 of the way across the leg as legs.at[0].u and legs.width draw it there: the face is not whole at that height "
                         "(legs.template.y), or the leg is not drawn where it stands")
        self.assertEqual(things.leg_picture(ragged, self.south, 0.5, dict(legs, template=dict(leg=0, y=[0.2, 0.4])), "table")[1], 7)
        # a leg drawn wider than the scan's face (9 cm at top, the face 6): from 0.25 m up its points lie past the face's edges
        self.assertIn("does not cover u 1.0891 at 0.25 m above the floor, 0.12 of the way across", refused(scan, dict(legs, width=[0.02, 0.09])))
        # ... or drawn 1 cm along the wall from where it stands: its far edge's points lie past the face's edge
        self.assertIn("does not cover u 1.1246 at 0.1 m above the floor, 0.88 of the way across",
                      refused(scan, dict(legs, at=[dict(leg, u=[1.11, 1.13])] + legs["at"][1:])))
        # a face read on two texture pages (the scan's texture is cut across it at 0.25 m): a leg's triangles are drawn from one
        low, high = self.leg_front(legs, leg, 2, page=7, high=0.25), self.leg_front(legs, leg, 2, page=8, low=0.25)
        self.assertEqual(refused(self.join(low, high), legs),
                         "thing table: legs.template: the scan's face on the front of leg 0 is read on texture pages 7, 8 between 0.1 and 0.4 m above "
                         "the floor (legs.template.y): a rebuilt leg takes its picture from one page")
        self.assertEqual(things.leg_picture(self.join(low, high), self.south, 0.5, dict(legs, template=dict(leg=0, y=[0.1, 0.2])), "table")[1], 7)

    def test_a_template_that_is_not_one_whole_picture_is_refused(self):
        """leg_picture reads the template at more places than the legs wear, to refuse one that is not one whole
        picture between legs.template.y: at heights a centimetre apart, at three shares of the leg's width (the two
        the legs read and the middle). A place off the face, places read on two texture pages, and texture
        positions that are not one flat picture of the face, or are none, are each refused in words. What the
        legs wear is what was read before there was such a refusal."""
        self.assertEqual((things.LEG_GRID, things.LEG_ASKED, things.ONE_PICTURE, things.ON_PAGE), (0.01, (0.12, 0.5, 0.88), 0.02, 1e-6))
        legs = self.LEGS
        leg = legs["at"][0]
        whole = self.leg_front(legs, leg, 5)
        worn, page = things.leg_picture(whole, self.south, 0.5, legs, "table")
        self.assertEqual(page, 7)

        def refused(scan, entry=legs):
            with self.assertRaises(SystemExit) as caught:
                things.leg_picture(scan, self.south, 0.5, entry, "table")
            return str(caught.exception)

        def strip(share0, share1, low, high, page_=7):
            """The leg's front between two shares of its width and two heights, as the scan would have that part of it."""
            level, share = np.array([low, low, high, high]), np.array([share0, share1, share1, share0])
            u = 1.1 + 0.02 * level / 0.5 + (share - 0.5) * (0.02 + 0.04 * level / 0.5)
            return things.Mesh(self.in_frame(np.stack([u, np.full(4, leg["d"]), level], axis=1)), self.picture(u, level), np.full(4, page_), np.array([(0, 1, 2), (0, 2, 3)]))

        self.assertTrue(np.allclose(things.facing(strip(0, 1, 0.1, 0.2).P, strip(0, 1, 0.1, 0.2).tris, self.south), 1.0, atol=1e-12))
        # The legs wear the picture at seven heights (0.1, 0.167, 0.25, 0.333 and 0.4 m here), and each of the faces
        # below is whole at all of them, at both shares read.
        # A face with nothing from 0.19 to 0.24 m, between two of those heights:
        gap = self.join(self.leg_front(legs, leg, 2, high=0.19), self.leg_front(legs, leg, 3, low=0.24))
        self.assertEqual(refused(gap), "thing table: legs.template: the scan's face on the front of leg 0 does not cover u 1.0943 at 0.2 m above the floor, "
                                       "0.12 of the way across the leg as legs.at[0].u and legs.width draw it there: the face is not whole at that height "
                                       "(legs.template.y), or the leg is not drawn where it stands")
        # ... or with nothing for a centimetre and a half: a height is asked every centimetre, so one of them falls in it
        self.assertIn("does not cover u 1.0944 at 0.21 m above the floor, 0.12 of the way across", refused(self.join(self.leg_front(legs, leg, 2, high=0.203),
                                                                                                                 self.leg_front(legs, leg, 3, low=0.218))))
        # a face that narrows to a fifth of its width between two of those heights (its edges frayed to a waist)
        waist = self.join(self.leg_front(legs, leg, 2, high=0.17), strip(0.4, 0.6, 0.17, 0.25), self.leg_front(legs, leg, 3, low=0.25))
        self.assertIn("does not cover u 1.0941 at 0.18 m above the floor, 0.12 of the way across", refused(waist))
        # a face whole along both edges and open up its middle, from 0.2 to 0.3 m: the middle is asked too
        slit = self.join(self.leg_front(legs, leg, 2, high=0.2), strip(0.0, 0.33, 0.2, 0.3), strip(0.67, 1.0, 0.2, 0.3), self.leg_front(legs, leg, 2, low=0.3))
        self.assertIn("does not cover u 1.1084 at 0.21 m above the floor, 0.5 of the way across", refused(slit))
        # a part of the face on another texture page, between two of those heights: all the places asked are read on one page
        patch = self.join(self.leg_front(legs, leg, 2, high=0.19), self.leg_front(legs, leg, 1, page=8, low=0.19, high=0.24), self.leg_front(legs, leg, 3, low=0.24))
        self.assertEqual(refused(patch), "thing table: legs.template: the scan's face on the front of leg 0 is read on texture pages 7, 8 between 0.1 and 0.4 m "
                                         "above the floor (legs.template.y): a rebuilt leg takes its picture from one page")
        # ONE PICTURE. The scan's texture cut across the face at 0.25 m, both parts on one page, the upper one elsewhere
        # on it: every place is on the face and on page 7, and between two rings the texture position jumps half a page.
        low, high = self.leg_front(legs, leg, 2, high=0.25), self.leg_front(legs, leg, 2, low=0.25)
        high.UV[:] += (0.5, -0.4)
        said = refused(self.join(low, high))
        found = re.fullmatch(r"thing table: legs\.template: the scan's face on the front of leg 0 is not one picture between 0\.1 and 0\.4 m above the floor "
                             r"\(legs\.template\.y\): what is read at u (1\.\d{4}), (0\.\d+) m up, lies (\d+\.\d) cm on the face from where one flat picture of "
                             r"the face has it \(the limit is 2 cm\)\. The scan's texture is cut across the face, or two skins of the mesh lie on it, and every "
                             r"rebuilt leg would wear the break", said)
        self.assertTrue(found, said)
        self.assertGreater(float(found.group(3)), 20.0)
        # Two skins of the mesh on the face, on one page, the first listed over its lower half only: the places below
        # 0.25 m are read on it and those above on the other, which wears another part of the page.
        first, second = self.leg_front(legs, leg, 2, high=0.25), self.leg_front(legs, leg, 4)
        second.UV[:] += (0.5, -0.4)
        self.assertIn("is not one picture between 0.1 and 0.4 m above the floor", refused(self.join(first, second)))
        # (listed the other way round, every place is read on the whole skin, and that is one picture: the same one, moved)
        moved, _ = things.leg_picture(self.join(second, first), self.south, 0.5, legs, "table")
        self.assertTrue(np.allclose(moved, worn + (0.5, -0.4), atol=1e-12))
        # The places the legs wear are among those held to the one picture: a band 6 mm high that wears another part
        # of the page, at a ring's height (0.1667 m) and between two of the heights asked every centimetre.
        band = self.join(self.leg_front(legs, leg, 2, high=0.163), self.leg_front(legs, leg, 1, low=0.163, high=0.169), self.leg_front(legs, leg, 3, low=0.169))
        band.UV[6:10] += (0.3, -0.2)
        self.assertRegex(refused(band), r"is not one picture between 0\.1 and 0\.4 m above the floor \(legs\.template\.y\): what is read at u 1\.\d{4}, 0\.166667 m up, ")
        # A picture that is bent a little is one picture still: the upper half of the face 5 mm of the picture aside
        # (a quarter of the limit) passes, and the legs wear what is read.
        low, high = self.leg_front(legs, leg, 2, high=0.25), self.leg_front(legs, leg, 2, low=0.25)
        high.UV[:, 0] += 0.5 * 0.005
        bent, _ = things.leg_picture(self.join(low, high), self.south, 0.5, legs, "table")
        self.assertTrue(np.allclose(bent[:4], worn[:4], atol=1e-12) and np.allclose(bent[4:], worn[4:] + (0.0025, 0.0), atol=1e-12))
        # NO PICTURE: every corner on one texel, or along one line of the page (a face the scan never saw)
        for spoil in (lambda uv: 0.5 + 0 * uv, lambda uv: np.stack([0.5 + 0 * uv[:, 1], uv[:, 1]], axis=1), lambda uv: np.stack([1.2 - uv[:, 1], uv[:, 1]], axis=1)):
            blank = self.leg_front(legs, leg, 5)
            blank.UV[:] = spoil(blank.UV)
            self.assertEqual(refused(blank), "thing table: legs.template: the scan's face on the front of leg 0 holds no picture between 0.1 and 0.4 m above the "
                                             "floor (legs.template.y): the texture positions read on it are one point of their page, or lie along one line of "
                                             "it, as on a face the scan never saw")

        # The limit is ONE_PICTURE on the face, through the picture's own scale. With a picture of 0.5 texture units a
        # metre, 2 cm is 0.01 of a page: a position that far from the flat picture passes, and one further is refused,
        # named by where it was read. What is asked is the 14 places the legs wear and then 31 heights at 3 shares.
        asked = []

        def flat(scale, furthest):
            def stand_in(across, up, uv):
                asked.append(len(uv))
                apart = np.zeros(len(uv))
                apart[5] = furthest                                                         # the third ring's right place
                return scale, apart
            return stand_in

        with mock.patch.object(things, "flat_picture", flat(0.5, 0.01)):
            self.assertTrue(np.array_equal(things.leg_picture(whole, self.south, 0.5, legs, "table")[0], worn))
        self.assertEqual(asked, [14 + 31 * 3])
        with mock.patch.object(things, "flat_picture", flat(0.5, 0.0125)):
            self.assertIn("what is read at u 1.1193, 0.166667 m up, lies 2.5 cm on the face from where one flat picture of the face has it (the limit is 2 cm)", refused(whole))
        with mock.patch.object(things, "flat_picture", flat(0.25, 0.0075)):                 # the same 0.0075 of a page is 3 cm of a coarser picture, and 1.5 cm of this one
            self.assertIn("lies 3.0 cm on the face", refused(whole))
        with mock.patch.object(things, "flat_picture", flat(0.5, 0.0075)):
            things.leg_picture(whole, self.south, 0.5, legs, "table")
        # A picture so small that the limit would be a texture position's own rounding (ON_PAGE) has no scale to measure by.
        with mock.patch.object(things, "flat_picture", flat(0.99 * things.ON_PAGE / things.ONE_PICTURE, 0.0)):
            self.assertIn("holds no picture between 0.1 and 0.4 m above the floor", refused(whole))
        with mock.patch.object(things, "flat_picture", flat(1.01 * things.ON_PAGE / things.ONE_PICTURE, 0.0)):
            things.leg_picture(whole, self.south, 0.5, legs, "table")

        # flat_picture: the flat picture nearest some positions, its scale and how far each position lies from it.
        rng = np.random.default_rng(17)
        across, up = 1.0 + 0.1 * rng.random(60), 0.5 * rng.random(60)
        places = np.stack([across, up, np.ones(60)], axis=1)
        for stretch in ([[0.5, 0.0], [0.0, -0.8]], [[0.3, 0.4], [-0.4, 0.3]], [[0.6, 0.2], [0.1, -0.7]], [[0.02, 0.9], [0.5, 0.01]]):
            stretch = np.array(stretch)
            exact = places[:, :2] @ stretch.T + (0.2, 0.7)
            scale, apart = things.flat_picture(across, up, exact)
            # its scale is the FEWEST texture units it gives a metre, whichever way the metre lies (0.5 for the first: not 0.8, and not their mean)
            self.assertAlmostEqual(scale, float(np.linalg.svd(stretch, compute_uv=False).min()), places=12)
            self.assertLess(float(apart.max()), 1e-12)
            rough = exact + 0.01 * rng.normal(size=exact.shape)
            scale, apart = things.flat_picture(across, up, rough)
            fit, *_ = np.linalg.lstsq(places, rough, rcond=None)                            # numpy's own least squares, for comparison
            self.assertTrue(np.allclose(apart, np.linalg.norm(rough - places @ fit, axis=1), atol=1e-12))
            self.assertAlmostEqual(scale, float(np.linalg.svd(fit[:2].T, compute_uv=False).min()), places=10)
        self.assertAlmostEqual(things.flat_picture(across, up, places[:, :2] @ np.array([[0.5, 0.0], [0.0, -0.8]]))[0], 0.5, places=12)
        # without scale: one point of the page, a line across it, and places that all lie on one line of the face
        self.assertEqual(things.flat_picture(across, up, np.full((60, 2), 0.5))[0], 0.0)
        self.assertLess(things.flat_picture(across, up, np.stack([0.3 + 0.4 * up, 0.9 - 0.8 * up], axis=1))[0], 1e-12)
        self.assertEqual(things.flat_picture(across, 3.0 * across - 2.0, exact)[0], 0.0)
        self.assertEqual(things.flat_picture(across, np.full(60, 0.25), exact)[0], 0.0)

    def table_with_legs(self):
        """A table before the south wall whose legs the scan drew badly, and the entry that rebuilds them. A top
        0.6 m up with a small hole in its left half, and an apron under its front edge down to 0.45 m; of its two
        left legs, the front one's front (whole, in the apron's plane: the template) with a side smeared 8 cm back
        from its left edge, and of the back one a single triangle that reaches up past the apron's foot. The
        config keeps the left half and mirrors it about u 1.5."""
        top = self.without(self.sheet((1.0, 0.2, 0.6), (1.0, 0, 0), (0, 0.5, 0), 10, 5, page=3), [2 * 5 + 2, 50 + 2 * 5 + 2])
        apron = self.sheet((1.0, 0.7, 0.45), (1.0, 0, 0), (0, 0, 0.15), 10, 1, page=5)
        front = self.leg_front(self.LEGS, self.LEGS["at"][0], 2)
        smear = self.sheet((1.09, 0.62, 0.0), (0, 0.08, 0), (0, 0, 0.5), 1, 2, page=7)
        back_ = [(1.07, 0.3, 0.02), (1.13, 0.3, 0.02), (1.1, 0.3, 0.55)]
        back = things.Mesh(self.in_frame(back_), self.picture([c[0] for c in back_], [c[2] for c in back_]), np.full(3, 7), np.array([(0, 1, 2)]))
        thing = dict(id="table", name="Table", walls=[dict(wall="south", u=[0.8, 2.4], d=[0.07, 1.2])], y=[0.0, 1.5], leastArea=0.001,
                     mirror=dict(wall="south", about=1.5, keep="left"), closeHoles=0.5, legs=self.LEGS)
        return self.join(top, apron, front, smear, back), thing

    def test_legs_are_rebuilt_last_on_both_sides_of_a_mirror_and_the_report_says_so(self):
        scan, thing = self.table_with_legs()
        plain = {key: value for key, value in thing.items() if key != "legs"}
        bare, was = things.build(self.CFG, scan, plain)
        mesh, facts = things.build(self.CFG, scan, thing)
        rings = things.LEG_RINGS
        # Four legs: the entry's two and their reflections. Of the scan's, on each side: the front's four triangles
        # and the smear's four, which end at the legs' top (0.5 m) and go whole, and the back leg's one, which
        # reaches 0.55 m and is cut at the top.
        self.assertEqual(facts["repair"]["legs"], dict(wall="south", top=0.5, clearBelow=0.45, built=4, trianglesCleared=18, trianglesCut=2,
                                                       trianglesAdded=4 * 8 * (rings - 1), cornersAdded=4 * 8 * rings))
        json.dumps(facts)
        # LAST: the mirror and the hole closing did what they do to the thing without legs (the hole in the top and
        # its twin closed), and what the legs step is handed is that thing whole.
        self.assertEqual((facts["repair"]["mirror"], facts["repair"]["holes"]), (was["repair"]["mirror"], was["repair"]["holes"]))
        self.assertEqual((was["repair"]["holes"]["closed"], was["repair"]["holes"]["trianglesAdded"]), (2, 8))
        self.assertEqual({key: value for key, value in facts.items() if key not in ("repair", "area")}, {key: value for key, value in was.items() if key not in ("repair", "area")})
        added, corners_ = facts["repair"]["legs"]["trianglesAdded"], facts["repair"]["legs"]["cornersAdded"]
        plane = things.mirror_plane(self.south, 1.5)
        cleared, taken, parted = things.clear_legs(bare, self.south, 0.5, self.LEGS, plane)
        self.assertEqual((taken, parted), (18, 2))
        self.assertTrue(np.array_equal(mesh.P[:-corners_], cleared.P) and np.array_equal(mesh.UV[:-corners_], cleared.UV)
                        and np.array_equal(mesh.page[:-corners_], cleared.page) and np.array_equal(mesh.tris[:-added], cleared.tris))
        # So no leg's open end is closed: a leg is open at the floor and at its top (loops 8 and 24 cm round, well
        # within the 0.5 m this thing's holes are closed to), and no triangle lies in the floor's plane.
        height = mesh.P[:, 2] - 0.5
        self.assertFalse((height[mesh.tris] == 0).all(axis=1).any(), "a leg is capped in the floor's plane")
        legs_tris = mesh.tris[-added:]
        self.assertTrue((legs_tris >= len(mesh.P) - corners_).all())
        loops, loose = things.open_loops(mesh.P, legs_tris)
        self.assertEqual((sorted(len(ring) for ring in loops), loose), ([4] * 8, 0))
        rounds = sorted(round(sum(float(np.linalg.norm(mesh.P[b] - mesh.P[a])) for a, b in ring), 9) for ring in loops)
        self.assertEqual(rounds, [0.08] * 4 + [0.24] * 4)
        # The picture is the template's, read BEFORE the clear took the template's own triangles: nothing of the
        # scan's legs is left below their top (0.5 m) in a clear box, on either side, and the legs wear what
        # leg_picture reads on the thing as it stood.
        uv, page = things.leg_picture(bare, self.south, 0.5, self.LEGS, "table")
        with self.assertRaises(SystemExit) as gone:
            things.leg_picture(cleared, self.south, 0.5, self.LEGS, "table")
        self.assertIn("does not cover u 1.0934 at 0.1 m above the floor", str(gone.exception))
        self.assertTrue(np.array_equal(mesh.UV[-corners_:], np.tile(np.tile(uv[:, None], (1, 4, 1, 1)).reshape(-1, 2), (4, 1))))
        self.assertTrue((mesh.page[-corners_:] == page).all() and page == 7)
        u, d = things.wall_coordinates(self.south, mesh.P)
        old = mesh.tris[:-added]
        cu, cd = u[old].mean(axis=1), d[old].mean(axis=1)
        lowest = []
        for leg in self.LEGS["at"]:
            for side in (cu, 3.0 - cu):                                                    # the box, and the box as reflected about u 1.5
                boxed = things.in_plan(side, cd, leg["clear"])
                self.assertTrue(boxed.any())
                lowest.append(round(float(height[old[boxed]].min()), 9))
        # In the front leg's box the lowest thing left is the apron's foot: it begins AT clearBelow (0.45 m), under the
        # legs' top, so it is no leg's and stays whole. In the back leg's it is the top of that leg's one triangle, from 0.5 m.
        self.assertEqual(lowest, [0.45, 0.45, 0.5, 0.5])
        # the thing above the legs is as it was: every triangle of the scan's that lay wholly at or above 0.45 m
        def above(m, tris):
            return sorted(tuple(np.round(m.P[tri], 9).reshape(-1).tolist()) for tri in tris if (m.P[tri, 2] - 0.5 >= 0.45 - 1e-12).all())
        self.assertEqual([t for t in above(mesh, old) if t in set(above(bare, bare.tris))], above(bare, bare.tris))
        # MIRRORED with the thing: the second two legs are the first two reflected about u 1.5, each corner with its
        # twin's picture, their triangles the other way round, so that they too look outwards.
        half = corners_ // 2
        first, twins = slice(len(mesh.P) - corners_, len(mesh.P) - half), slice(len(mesh.P) - half, len(mesh.P))
        self.assertTrue(np.allclose(u[twins], 3.0 - u[first], atol=1e-12) and np.allclose(d[twins], d[first], atol=1e-12) and np.array_equal(height[twins], height[first]))
        self.assertTrue(np.array_equal(mesh.UV[twins], mesh.UV[first]) and np.array_equal(mesh.page[twins], mesh.page[first]))
        self.assertTrue(np.array_equal(legs_tris[added // 2:], (legs_tris[:added // 2] + half)[:, [0, 2, 1]]))
        own = things.leg_mesh(self.south, 0.5, self.LEGS, uv, page)
        self.assertTrue(np.array_equal(mesh.P[first], own.P) and np.array_equal(legs_tris[:added // 2] - (len(mesh.P) - corners_), own.tris))
        for k, (leg, sign) in enumerate([(leg, sign) for sign in (1, -1) for leg in self.LEGS["at"]]):
            tris = legs_tris[k * 8 * (rings - 1):(k + 1) * 8 * (rings - 1)]
            a, b, c = (mesh.P[tris[:, i]] for i in range(3))
            centre = (a + b + c) / 3
            share = (centre[:, 2] - 0.5) / 0.5
            along = leg["u"][0] + share * (leg["u"][1] - leg["u"][0])
            axis = self.in_frame(np.stack([along if sign == 1 else 3.0 - along, leg["d"] - (0.02 + share * 0.04) / 2, centre[:, 2] - 0.5], axis=1))
            self.assertTrue((np.einsum("ij,ij->i", np.cross(b - a, c - a), centre - axis) > 0).all(), k)
        # the legs stand on the floor a reader draws, inside the thing's box, and the file says so
        positions = things.planner_positions(self.CFG, mesh.P)
        self.assertEqual((float(positions[:, 1].min()), int((positions[-corners_:, 1] == 0).sum())), (0.0, 4 * 8))
        entry = json.loads(json.dumps(things.entry(thing, positions, mesh.tris, facts, {})))
        # (of the eighteen taken, one on each side is cut and its top left: the back leg's)
        self.assertEqual((entry["repair"]["legs"]["built"], entry["config"]["legs"], entry["triangles"]), (4, self.LEGS, len(bare.tris) - 18 + 2 * 1 + added))
        # the scan handed in is not touched, and the same scan gives the same thing again
        self.assertTrue(all(np.array_equal(a_, b_) for a_, b_ in zip(scan, self.table_with_legs()[0])))
        again, _ = things.build(self.CFG, scan, thing)
        self.assertTrue(all(np.array_equal(a_, b_) for a_, b_ in zip(again, mesh)))
        # the template's leg written as a whole number with a point (0.0) is leg 0: the same thing, and no index a list refuses
        floated, _ = things.build(self.CFG, scan, dict(thing, legs=dict(self.LEGS, template=dict(leg=0.0, y=[0.1, 0.4]))))
        self.assertTrue(all(np.array_equal(a_, b_) for a_, b_ in zip(floated, mesh)))
        # WITHOUT a mirror the entry's own legs are built and no others, and the scan is cleared in their boxes only
        single = {key: value for key, value in thing.items() if key != "mirror"}
        lone, did = things.build(self.CFG, scan, single)
        self.assertEqual([did["repair"]["legs"][key] for key in ("built", "trianglesCleared", "trianglesCut", "trianglesAdded", "cornersAdded")],
                         [2, 9, 1, 2 * 8 * (rings - 1), 2 * 8 * rings])
        self.assertTrue(np.array_equal(lone.P[-2 * 8 * rings:], own.P))

    def test_legs_given_before_one_wall_are_reflected_in_a_mirror_on_another(self):
        """A thing in the corner of two walls, its legs given in the FIRST wall's frame and its mirror on the SECOND:
        the other side's leg, and the box its scan is cleared in, are the reflections in the mirror's own plane."""
        legs = dict(wall="south", top=0.5, clearBelow=0.45, width=[0.02, 0.06], template=dict(leg=0, y=[0.1, 0.4]),
                    at=[dict(u=[0.7, 0.7], d=0.5, clear=dict(u=[0.6, 0.8], d=[0.4, 0.55]))])
        # The west wall's u 3.4 is the plane 0.6 m before the south wall, and its right is the side towards the corner.
        # A top 0.6 m up from 0.2 to 1.0 m before the south wall, and the scan's whole front of the one leg, 0.5 m before it.
        scan = self.join(self.sheet((0.5, 0.2, 0.6), (0.4, 0, 0), (0, 0.8, 0), 4, 8, page=1), self.leg_front(legs, legs["at"][0], 2))
        thing = dict(id="stand", name="Stand", y=[0.0, 1.0], leastArea=0.001, mirror=dict(wall="west", about=3.4, keep="right"), legs=legs,
                     walls=[dict(wall="south", u=[0.0, 1.5], d=[0.07, 1.5]), dict(wall="west", u=[2.5, 4.0], d=[0.07, 1.0])])
        mesh, facts = things.build(self.CFG, scan, thing)
        rings = things.LEG_RINGS
        # the front's four triangles on the kept side and their four twins beyond the plane: all end at the leg's top and go whole
        self.assertEqual(facts["repair"]["legs"], dict(wall="south", top=0.5, clearBelow=0.45, built=2, trianglesCleared=8, trianglesCut=0,
                                                       trianglesAdded=2 * 8 * (rings - 1), cornersAdded=2 * 8 * rings))
        u, d = things.wall_coordinates(self.south, mesh.P)
        own, twin = slice(len(mesh.P) - 2 * 8 * rings, len(mesh.P) - 8 * rings), slice(len(mesh.P) - 8 * rings, len(mesh.P))
        self.assertTrue(np.allclose([d[own].min(), d[own].max(), u[own].min(), u[own].max()], [0.5 - 0.06, 0.5, 0.67, 0.73], atol=1e-12))
        # reflected about the plane 0.6 m before the south wall: as far beyond it as its twin stands before it, at the same place along the wall
        self.assertTrue(np.allclose(d[twin], 1.2 - d[own], atol=1e-12) and np.allclose(u[twin], u[own], atol=1e-12) and np.array_equal(mesh.P[twin, 2], mesh.P[own, 2]))
        self.assertTrue(np.array_equal(mesh.UV[twin], mesh.UV[own]))
        tris = mesh.tris[-8 * (rings - 1):]                                                 # the twin's: its faces look outwards too
        a, b, c = (mesh.P[tris[:, i]] for i in range(3))
        centre = (a + b + c) / 3
        share = (centre[:, 2] - 0.5) / 0.5
        axis = self.in_frame(np.stack([np.full(len(tris), 0.7), 1.2 - (0.5 - (0.02 + share * 0.04) / 2), centre[:, 2] - 0.5], axis=1))
        self.assertTrue((np.einsum("ij,ij->i", np.cross(b - a, c - a), centre - axis) > 0).all())
        # nothing of the scan's leg, or of its twin, is left: what is left of the thing is its top, 0.6 m up
        old = mesh.tris[:-2 * 8 * (rings - 1)]
        low = old[(mesh.P[old, 2] - 0.5 < 0.6 - 1e-12).any(axis=1)]
        self.assertEqual(len(low), 0)

    def test_a_thing_without_legs_is_as_it_was(self):
        """The legs step runs for a thing that asks and for no other: a thing without `legs` is built without it,
        its report has no such key, and its mesh is the one the stages before give."""
        scan, thing = self.table_with_legs()
        plain = {key: value for key, value in thing.items() if key != "legs"}

        def never(*_args, **_kwargs):
            raise AssertionError("the legs step ran for a thing without legs")

        with mock.patch.object(things, "rebuild_legs", never):
            bare, was = things.build(self.CFG, scan, plain)
            for other in (self.THING, dict(self.THING, mirror=dict(wall="south", about=1.6, keep="right"), closeHoles=0.5)):
                self.assertNotIn("legs", things.build(self.CFG, self.scan(), other)[1]["repair"])
            with self.assertRaises(AssertionError):
                things.build(self.CFG, scan, thing)
        self.assertEqual(sorted(was["repair"]), ["holes", "mirror"])
        # what the mirror and the holes leave: the top's hole and its twin closed, the kept half's legs as the scan drew them
        self.assertEqual((was["repair"]["mirror"]["trianglesKept"], was["repair"]["holes"]["closed"], len(bare.tris)), (48 + 10 + 4 + 4 + 1, 2, 2 * 67 + 8))

    # --- the rear: a thing drawn behind a cut, as its own outline there carried back ---

    REAR = dict(wall="south", cut=0.45, back=0.1)

    def cabinet_parts(self, foot=0.02):
        """A cabinet before the south wall as a scan holds one that stands with its back to the wall: its front,
        0.7 m out, whole, and of its two sides and its top what could be seen from the room, from the front back
        to 0.3 m; of its back, nothing. The sides stand at u 1.0 and 1.4 and the top 0.6 m up; the side at u 1.4
        begins `foot` above the floor. Four sheets on four texture pages, each with corners of its own: they
        meet by place alone, as a scan's sheets do where its texture is cut."""
        return [self.sheet((1.0, 0.7, 0.0), (0.4, 0, 0), (0, 0, 0.6), 2, 3, page=4),              # the front
                self.sheet((1.0, 0.3, 0.0), (0, 0.4, 0), (0, 0, 0.6), 4, 3, page=5),              # the side at u 1.0
                self.sheet((1.0, 0.3, 0.6), (0.4, 0, 0), (0, 0.4, 0), 2, 4, page=3),              # the top
                self.sheet((1.4, 0.3, foot), (0, 0.4, 0), (0, 0, 0.6 - foot), 4, 3, page=6)]      # the side at u 1.4

    def cabinet(self, foot=0.02):
        return self.join(*self.cabinet_parts(foot))

    def swept(self, outline, d=(0.3, 0.7), page=0, wall=None):
        """A skin with the same outline in every plane square to the south wall (or to `wall`, a frame of the
        test's own) from d[0] to d[1]: the line through `outline`, a list of (u, y). A quad of two triangles on
        each of its sides, corners shared from side to side; a plane between d[0] and d[1] meets each quad in
        two sides, either side of its diagonal."""
        points = [(u, depth, y) for u, y in outline for depth in d]
        uv = [(0.1 + 0.8 * k / (len(outline) - 1), 0.2 + 0.6 * j) for k in range(len(outline)) for j in range(2)]
        tris = [quad for k in range(len(outline) - 1) for quad in ((2 * k, 2 * k + 2, 2 * k + 3), (2 * k, 2 * k + 3, 2 * k + 1))]
        placed = self.in_frame(points) if wall is None else things.from_wall(wall, 0.5, *np.array(points, float).T)
        return things.Mesh(placed, np.array(uv), np.full(len(points), page), np.array(tris, np.int64))

    @staticmethod
    def lone_sides(mesh, tris):
        """Of some triangles' sides, those no second triangle of the mesh has, by where their two ends stand."""
        def side(a, b):
            return frozenset((tuple(np.round(mesh.P[a], 9)), tuple(np.round(mesh.P[b], 9))))

        uses = collections.Counter(side(tri[k], tri[(k + 1) % 3]) for tri in mesh.tris for k in range(3))
        return [(int(tri[k]), int(tri[(k + 1) % 3])) for tri in tris for k in range(3) if uses[side(tri[k], tri[(k + 1) % 3])] == 1]

    def looks_out(self, mesh, tris, foot_u, wall=None):
        """Whether each of some drawn strips' triangles looks out of its outline: away from the place on the floor
        at `foot_u` along the wall (the south wall, or `wall`), in the triangle's own plane square to the wall."""
        wall = self.south if wall is None else wall
        normal = np.cross(mesh.P[tris[:, 1]] - mesh.P[tris[:, 0]], mesh.P[tris[:, 2]] - mesh.P[tris[:, 0]])
        centre = mesh.P[tris].mean(axis=1)
        foot = things.from_wall(wall, 0.5, np.full(len(tris), foot_u), things.wall_coordinates(wall, centre)[1], np.zeros(len(tris)))
        return np.einsum("ij,ij->i", normal, centre - foot) > 0

    def test_a_rear_is_the_things_own_outline_at_the_cut_carried_back_and_closed(self):
        cabinet, rear = self.cabinet(), self.REAR
        thing = dict(id="cabinet", rear=rear)
        mesh, did = things.draw_rear(cabinet, thing, self.walls, 0.5)
        # Behind the cut, 0.45 m before the wall: of each side its three squares from 0.3 to 0.4 m, whole, and the three
        # the cut crosses (twelve triangles a side), and of the top two squares and two (eight). The outline the rest
        # has in the cut's plane: six sides up the side at u 1.0 (a crossed square gives two, either side of its
        # diagonal), four across the top, six down the side at u 1.4 and, from where that side stops 2 cm up, one more
        # to the floor. Twenty corners: seven, five and seven of the scan's own (each sheet has its own where two
        # meet), and the foot.
        self.assertEqual(did, dict(wall="south", cut=0.45, back=0.1, trianglesCleared=32, trianglesCut=16, sides=17, feet=1, joins=0, kink=0.0, u=[1.0, 1.4], top=0.6,
                                   trianglesAdded=3 * 17, cornersAdded=1 + 2 * 20 + 17))
        json.dumps(did)
        self.assertEqual(things.REAR_FOOT, 0.05)
        self.assertEqual(list(did), ["wall", "cut", "back", "trianglesCleared", "trianglesCut", "sides", "feet", "joins", "kink", "u", "top", "trianglesAdded", "cornersAdded"])
        cleared, on, taken, parted = things.clear_rear(cabinet, self.south, rear)
        self.assertEqual((taken, parted, int(on.sum())), (32, 16, 19))
        own, added = len(cleared.P), did["trianglesAdded"]
        # THE SCAN'S OWN PART is what the clear leaves, to the last bit and in its order: none of its corners is moved,
        # and nothing of it lies behind the cut
        self.assertTrue(np.array_equal(mesh.P[:own], cleared.P) and np.array_equal(mesh.UV[:own], cleared.UV) and np.array_equal(mesh.page[:own], cleared.page)
                        and np.array_equal(mesh.tris[:-added], cleared.tris))
        u, d = things.wall_coordinates(self.south, mesh.P)
        y = mesh.P[:, 2] - 0.5
        self.assertTrue((d[:own] >= 0.45 - 1e-12).all() and np.allclose(d[:own][on], 0.45, atol=1e-12))
        # THE FOOT: one corner on the floor's plane straight below the outline's end at u 1.4, in the cut's plane, with that end's picture
        (end,) = np.flatnonzero(on & (np.abs(u[:own] - 1.4) < 1e-9) & (np.abs(y[:own] - 0.02) < 1e-9)).tolist()
        self.assertTrue(np.allclose([u[own], d[own]], [1.4, 0.45], atol=1e-12) and y[own] == 0.0)
        self.assertTrue(np.array_equal(mesh.UV[own], mesh.UV[end]) and mesh.page[own] == mesh.page[end] == 6)
        # EVERY OTHER DRAWN CORNER stands in the plane 0.1 m before the wall
        self.assertTrue(np.allclose(d[own + 1:], 0.1, atol=1e-12))
        strips, fan = mesh.tris[-added:-17].reshape(17, 2, 3), mesh.tris[-17:]
        # THE STRIPS, two triangles a side, in the order the outline is walked from its end with the lesser u. Each
        # begins on two corners of the scan's own in the cut's plane (the last on one of them and the foot): none is
        # repeated there.
        line = []
        for pair in strips:
            a = int(pair[0, 0])
            (b,) = sorted(set(pair[pair <= own].tolist()) - {a})
            self.assertTrue(bool(on[[corner for corner in (a, b) if corner < own]].all()))
            line.append((a, b))
        place = np.stack([u, y], axis=1)
        self.assertTrue(np.allclose(place[line[0][0]], (1.0, 0.0), atol=1e-12))
        self.assertEqual(line[-1], (end, own))
        self.assertTrue(all(np.allclose(place[line[k][1]], place[line[k + 1][0]], atol=1e-12) for k in range(16)))
        # up the side at u 1.0, across the top, down the side at u 1.4, and its foot: where each side of the outline ends
        self.assertTrue(np.allclose([place[b] for _, b in line], [(1.0, 0.1 * k) for k in range(1, 7)] + [(1.0 + 0.1 * k, 0.6) for k in range(1, 5)]
                                    + [(1.4, 0.6 - 0.58 / 6 * k) for k in range(1, 7)] + [(1.4, 0.0)], atol=1e-12))
        # Each strip ends on copies of its two corners in the plane of the back, each at its corner's own place along
        # the wall and its own height, with its picture. Two sides that share a corner share its copy; where two
        # sheets of the scan meet (twice here) each has a corner of its own at that place, and so a copy of its own.
        copies = {}
        for (a, b), pair in zip(line, strips):
            behind = sorted(set(pair[pair > own].tolist()))
            self.assertEqual(len(behind), 2)
            for corner in (a, b):
                (copy,) = [c for c in behind if np.allclose(place[c], place[corner], atol=1e-12)]
                self.assertTrue(np.array_equal(mesh.UV[copy], mesh.UV[corner]) and mesh.page[copy] == mesh.page[corner])
                self.assertEqual(copies.setdefault(corner, copy), copy)
        self.assertEqual((len(copies), len(set(copies.values()))), (20, 20))
        flat = strips.reshape(-1, 3)
        normal = np.cross(mesh.P[flat[:, 1]] - mesh.P[flat[:, 0]], mesh.P[flat[:, 2]] - mesh.P[flat[:, 0]])
        into = np.array([*self.south["normalE57"], 0.0], float)
        self.assertTrue(np.allclose(normal @ into, 0.0, atol=1e-12))                       # every strip is square to the wall,
        self.assertTrue(self.looks_out(mesh, flat, 1.2).all())                             # looks out of the outline,
        self.assertAlmostEqual(float(np.linalg.norm(normal, axis=1).sum() / 2), (0.6 + 0.4 + 0.6) * 0.35, places=12)     # and they are the outline's length by the depth drawn
        # THE FAN closes the outline in the back's plane: one triangle a side, looking towards the wall, on copies of
        # its side's two corners that are its own (the back is another face than the strips) and a third corner on
        # the floor midway between the outline's feet (u 1.2), which wears the middle of its side's two pictures
        normal = np.cross(mesh.P[fan[:, 1]] - mesh.P[fan[:, 0]], mesh.P[fan[:, 2]] - mesh.P[fan[:, 0]])
        self.assertTrue((normal @ into < 0).all() and np.allclose(d[fan], 0.1, atol=1e-12))
        self.assertAlmostEqual(float(np.linalg.norm(normal, axis=1).sum() / 2), 0.4 * 0.6, places=12)      # the whole of the outline's inside, down to the floor
        self.assertFalse(set(fan.reshape(-1).tolist()) & set(strips.reshape(-1).tolist()))
        closing = {}
        for (a, b), tri in zip(line, fan):
            third = int(tri.max())
            self.assertTrue(np.allclose(place[third], (1.2, 0.0), atol=1e-12) and y[third] == 0.0)
            self.assertTrue(np.array_equal(mesh.UV[third], (mesh.UV[a] + mesh.UV[b]) / 2) and mesh.page[third] == mesh.page[a] == mesh.page[b])
            for corner in (a, b):
                (copy,) = [int(c) for c in tri if c != third and np.allclose(place[c], place[corner], atol=1e-12)]
                self.assertTrue(np.array_equal(mesh.UV[copy], mesh.UV[corner]) and mesh.page[copy] == mesh.page[corner])
                self.assertEqual(closing.setdefault(corner, copy), copy)
        self.assertEqual((len(closing), len(set(closing.values()))), (20, 20))
        # THE PICTURE is the scan's own along the cut, drawn out: each side's triangles on that side's page
        self.assertEqual([int(mesh.page[a]) for a, _ in line], [5] * 6 + [3] * 4 + [6] * 7)
        drawn = mesh.tris[-added:]
        self.assertTrue((mesh.page[drawn] == mesh.page[drawn][:, :1]).all())
        # CLOSED: of the drawn triangles' sides, only those along the floor are no second triangle's (the open foot:
        # one of each end's strip and two of the fan), and the foot's own upright side, beside which the scan's
        # side stops short of the floor
        lone = self.lone_sides(mesh, drawn)
        self.assertEqual(sorted(tuple(sorted((round(float(y[a]), 9), round(float(y[b]), 9)))) for a, b in lone), [(0.0, 0.0)] * 4 + [(0.0, 0.02)])
        # the scan handed in is not touched, and the same scan gives the same thing again
        self.assertTrue(all(np.array_equal(p, q) for p, q in zip(cabinet, self.cabinet())))
        again, same = things.draw_rear(self.cabinet(), thing, self.walls, 0.5)
        self.assertTrue(all(np.array_equal(p, q) for p, q in zip(again, mesh)) and same == did)
        # an end 4.9 cm above the floor is taken down as one 2 cm above it is; with both ends on the floor there is no foot to add
        self.assertEqual(things.draw_rear(self.cabinet(foot=0.049), thing, self.walls, 0.5)[1]["feet"], 1)
        on_floor = things.draw_rear(self.cabinet(foot=0.0), thing, self.walls, 0.5)[1]
        self.assertEqual((on_floor["feet"], on_floor["sides"], on_floor["cornersAdded"]), (0, 16, 2 * 19 + 16))

    def test_a_rear_has_no_shape_of_its_own_and_takes_a_cut_on_the_scans_own_corners(self):
        """What is drawn is the outline the thing has where it is cut, whatever that is: a skin with shoulders and
        a leaning side is carried back as it stands, corner for corner, and closed over the whole of its inside
        and no more. The scan's own winding does not matter. And a cut that passes through corners of the mesh
        cuts nothing: the triangles that touch it from behind go whole, and the sides the others have in it are
        the outline."""
        outline = [(1.0, 0.0), (1.02, 0.5), (1.06, 0.6), (1.34, 0.62), (1.4, 0.55), (1.38, 0.0)]
        rear = dict(wall="south", cut=0.5, back=0.12)
        walk = [point for a, b in zip(outline, outline[1:]) for point in (a, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2))] + [outline[-1]]
        ring = outline + [outline[0]]
        inside = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:]))) / 2
        length = sum(float(np.hypot(b[0] - a[0], b[1] - a[1])) for a, b in zip(outline, outline[1:]))
        for listed in (outline, outline[::-1]):                                    # the scan's triangles one way round, and the other
            mesh, did = things.draw_rear(self.swept(listed, page=7), dict(id="skin", rear=rear), self.walls, 0.5)
            # every quad is crossed: ten triangles, each cut; two sides a quad, eleven corners, both ends on the floor
            self.assertEqual(did, dict(wall="south", cut=0.5, back=0.12, trianglesCleared=10, trianglesCut=10, sides=10, feet=0, joins=0, kink=0.0, u=[1.0, 1.4], top=0.62,
                                       trianglesAdded=30, cornersAdded=2 * 11 + 10))
            u, d = things.wall_coordinates(self.south, mesh.P)
            y = mesh.P[:, 2] - 0.5
            own = len(mesh.P) - did["cornersAdded"]
            # the strips' copies, then the fan's, each in the order walked from the end with the lesser u: every corner
            # of the outline (the skin's own and the middle of each side, where its quad's diagonal is cut) at its own place
            for first in (own, own + 11):
                self.assertTrue(np.allclose(np.stack([u[first:first + 11], y[first:first + 11]], axis=1), walk, atol=1e-12))
            self.assertTrue(np.allclose(d[own:], 0.12, atol=1e-12))
            self.assertTrue(np.allclose(np.stack([u[own + 22:], y[own + 22:]], axis=1), (1.19, 0.0), atol=1e-12))       # the fan meets midway between the feet
            strips, fan = mesh.tris[-30:-10], mesh.tris[-10:]
            self.assertAlmostEqual(float(things.triangle_areas(mesh.P, strips).sum()), length * (0.5 - 0.12), places=12)
            self.assertAlmostEqual(float(things.triangle_areas(mesh.P, fan).sum()), inside, places=12)                   # the outline's inside, once
            self.assertTrue(self.looks_out(mesh, strips, 1.19).all())
            normal = np.cross(mesh.P[fan[:, 1]] - mesh.P[fan[:, 0]], mesh.P[fan[:, 2]] - mesh.P[fan[:, 0]])
            self.assertTrue((normal @ np.array([*self.south["normalE57"], 0.0], float) < 0).all())
            self.assertEqual(len(self.lone_sides(mesh, mesh.tris[-30:])), 4)                                           # open along the floor and nowhere else
        # A CUT ON THE SCAN'S OWN CORNERS: two rings of quads that meet in the plane 0.5 m before the wall
        before = self.swept(outline, d=(0.5, 0.7), page=7)
        mesh, did = things.draw_rear(self.join(self.swept(outline, d=(0.3, 0.5), page=7), before), dict(id="skin", rear=rear), self.walls, 0.5)
        self.assertEqual(did, dict(wall="south", cut=0.5, back=0.12, trianglesCleared=10, trianglesCut=0, sides=5, feet=0, joins=0, kink=0.0, u=[1.0, 1.4], top=0.62,
                                   trianglesAdded=15, cornersAdded=2 * 6 + 5))
        self.assertTrue(np.array_equal(mesh.P[:12], before.P) and np.array_equal(mesh.tris[:10], before.tris))             # the ring before the cut, whole and as it was
        u, _ = things.wall_coordinates(self.south, mesh.P)
        self.assertTrue(np.allclose(np.stack([u[12:18], mesh.P[12:18, 2] - 0.5], axis=1), outline, atol=1e-12))

    def test_a_rear_joins_two_corners_of_the_scan_that_stand_apart_at_one_place_of_its_outline(self):
        """Where two runs of the outline's sides end on two corners of the scan that stand apart within the
        weld (here two sheets whose edges miss each other by 0.4 mm, as a texture cut's two copies of a corner
        do), the outline would break: the strips either side would end on two corners, and a hairline would
        run back between them. A side of its own joins the two, on a new corner at the second one's place that
        wears the first one's picture. Seen from the middle of the foot both of these run the wrong way round:
        each join's new corner stands 0.4 mm x 0.6 / 0.6325 = 0.38 mm back from the line of sight to the corner
        it left. That is within what a scan wanders by, and the report says it (kink)."""
        parts = self.cabinet_parts()
        parts[2] = self.sheet((0.9996, 0.3, 0.6), (0.4008, 0, 0), (0, 0.4, 0), 2, 4, page=3)       # the top, 0.4 mm past the sides' own tops at either end
        cabinet = self.join(*parts)
        mesh, did = things.draw_rear(cabinet, dict(id="cabinet", rear=self.REAR), self.walls, 0.5)
        # nineteen sides: the seventeen of the cabinet whose sheets meet, and a join at each end of the top; of new
        # corners in the cut's plane one for each join and the foot's, and 22 corners on the outline with them
        self.assertEqual(did, dict(wall="south", cut=0.45, back=0.1, trianglesCleared=32, trianglesCut=16, sides=19, feet=1, joins=2, kink=0.0004, u=[1.0, 1.4], top=0.6,
                                   trianglesAdded=3 * 19, cornersAdded=3 + 2 * 22 + 19))
        cleared, on, _, _ = things.clear_rear(cabinet, self.south, self.REAR)
        own, added = len(cleared.P), did["trianglesAdded"]
        u, d = things.wall_coordinates(self.south, mesh.P)
        y = mesh.P[:, 2] - 0.5
        (left,) = np.flatnonzero(on & (np.abs(u[:own] - 1.0) < 1e-9) & (np.abs(y[:own] - 0.6) < 1e-9)).tolist()         # the top corner of the side at u 1.0,
        (top_left,) = np.flatnonzero(on & (np.abs(u[:own] - 0.9996) < 1e-9)).tolist()                                 # the top's own corner 0.4 mm beside it,
        (top_right,) = np.flatnonzero(on & (np.abs(u[:own] - 1.4004) < 1e-9)).tolist()                                # and the same at the other end
        (right,) = np.flatnonzero(on & (np.abs(u[:own] - 1.4) < 1e-9) & (np.abs(y[:own] - 0.6) < 1e-9)).tolist()
        # The joins' corners are the first of the new ones, in the order walked, and the foot's the last: each join's in
        # the cut's plane at the very place of the corner the outline goes on from, with the picture of the one it came from
        for corner, came_from, goes_on in ((own, left, top_left), (own + 1, top_right, right)):
            self.assertTrue(np.array_equal(mesh.P[corner], mesh.P[goes_on]) and np.array_equal(mesh.UV[corner], mesh.UV[came_from]) and mesh.page[corner] == mesh.page[came_from])
        self.assertTrue(y[own + 2] == 0.0 and np.allclose([u[own + 2], d[own + 2]], [1.4, 0.45], atol=1e-12))
        strips = mesh.tris[-added:-19].reshape(19, 2, 3)
        line = []
        for pair in strips:
            a = int(pair[0, 0])
            (b,) = sorted(set(pair[pair < own + 3].tolist()) - {a})
            line.append((a, b))
        # six sides up, the join, four across, the join, six down, the foot: a join's strip and its fan triangle on the page of the corner it came from
        self.assertEqual((line[6], line[11], line[18][1]), ((left, own), (top_right, own + 1), own + 2))
        self.assertEqual([int(mesh.page[a]) for a, _ in line], [5] * 7 + [3] * 5 + [6] * 7)
        drawn = mesh.tris[-added:]
        self.assertTrue((mesh.page[drawn] == mesh.page[drawn][:, :1]).all())
        # CLOSED behind the cut: the only sides of the drawn triangles that no second triangle has are those along the
        # floor, the foot's upright side, and the two joins' own sides in the cut's plane, where the scan's own sheets
        # miss each other
        lone = self.lone_sides(mesh, drawn)
        self.assertEqual(sorted(tuple(sorted((round(float(y[a]), 9), round(float(y[b]), 9)))) for a, b in lone), [(0.0, 0.0)] * 4 + [(0.0, 0.02)] + [(0.6, 0.6)] * 2)
        self.assertTrue(all(abs(d[a] - 0.45) < 1e-12 and abs(d[b] - 0.45) < 1e-12 for a, b in lone if y[a] > 0.5))
        # corners no further apart than a nanometre are one place, and nothing joins them: the cabinet whose sheets meet
        self.assertEqual(things.draw_rear(self.cabinet(), dict(id="cabinet", rear=self.REAR), self.walls, 0.5)[1]["joins"], 0)
        # a join is as long as its two loose ends stand apart, 0.4 mm here: never longer than the weld, since two ends
        # further apart than that are not joined (a gap of 3 mm is a hole: the refusals)
        for corner, came_from in ((own, left), (own + 1, top_right)):
            self.assertAlmostEqual(float(np.linalg.norm(mesh.P[corner] - mesh.P[came_from])), 0.0004, places=12)
        # A RUN SHORTER THAN THE WELD BETWEEN TWO SEAMS: a strip of texture that tapers to under 2 mm where the cut
        # crosses it. Three sheets, each on a page and corners of its own: the left side's lower part, a side 1.0 mm
        # long, and the rest. The short side's ends stand 0.5 mm and 0.58 mm from its neighbours' ends, and those 1.9 mm
        # from each other: four loose ends at one place. The short side's two are never each other's; the four pair the
        # way that joins most and bridges least (1.08 mm in all, against 2.96 mm the other way round), so the outline
        # walks through the short side on two joins. Seven sides on ten corners: one, a join, the short one, a join, three.
        def rings(outline, page):
            return self.join(self.swept(outline, d=(0.3, 0.5), page=page), self.swept(outline, d=(0.5, 0.7), page=page))

        strip = self.join(rings([(1.0, 0.0), (1.0, 0.3)], 5), rings([(1.0003, 0.3004), (1.0003, 0.3014)], 6),
                          rings([(1.0, 0.3019), (1.0, 0.6), (1.4, 0.6), (1.4, 0.0)], 7))
        mesh, did = things.draw_rear(strip, dict(id="skin", rear=dict(wall="south", cut=0.5, back=0.12)), self.walls, 0.5)
        self.assertEqual(did, dict(wall="south", cut=0.5, back=0.12, trianglesCleared=10, trianglesCut=0, sides=7, feet=0, joins=2, kink=0.0, u=[1.0, 1.4], top=0.6,
                                   trianglesAdded=21, cornersAdded=2 + 2 * 10 + 7))
        own = len(mesh.P) - did["cornersAdded"]
        u, _ = things.wall_coordinates(self.south, mesh.P)
        y = mesh.P[:, 2] - 0.5
        # the joins' two new corners, in the order walked: at the short side's lower end with the left side's picture
        # (page 5), and at the rest's first corner with the short side's (page 6)
        self.assertTrue(np.allclose([(u[own], y[own]), (u[own + 1], y[own + 1])], [(1.0003, 0.3004), (1.0, 0.3019)], atol=1e-12))
        self.assertEqual([int(mesh.page[own]), int(mesh.page[own + 1])], [5, 6])
        self.assertEqual([int(mesh.page[tri[0]]) for tri in mesh.tris[-7:]], [5, 5, 6, 6, 7, 7, 7])          # the fan, side by side: each on its side's page
        self.assertEqual(len(self.lone_sides(mesh, mesh.tris[-21:])), 4 + 2)                                # the floor's four, and the two joins' own sides
        # THE OUTLINE'S LAST SIDE ON A PAGE OF ITS OWN, 0.3 mm long: three loose ends at one place. The short side's two
        # stand nearer each other (0.3 mm) than the long run's end does to either (1.24 and 1.53 mm), and are still
        # never each other's: they are one side's two ends. The long run's end takes the nearer of them, and the
        # other is the outline's own end, on the floor. Five sides on seven corners: three, a join, the short one.
        last = self.join(rings([(1.0, 0.0), (1.0, 0.6), (1.4, 0.6), (1.4, 0.0015)], 5), rings([(1.4003, 0.0003), (1.4003, 0.0)], 6))
        mesh, did = things.draw_rear(last, dict(id="skin", rear=dict(wall="south", cut=0.5, back=0.12)), self.walls, 0.5)
        self.assertEqual(did, dict(wall="south", cut=0.5, back=0.12, trianglesCleared=8, trianglesCut=0, sides=5, feet=0, joins=1, kink=0.0, u=[1.0, 1.4], top=0.6,
                                   trianglesAdded=15, cornersAdded=1 + 2 * 7 + 5))
        self.assertEqual(len(self.lone_sides(mesh, mesh.tris[-15:])), 4 + 1)
        # TWO SHORT RUNS IN A ROW AT AN END OF THE OUTLINE ARE REFUSED. The last 1.6 mm of the side at u 1.4 on two pages
        # of their own, 0.5 and 0.6 mm long, after gaps of 0.3 and 0.2 mm: five loose ends at one place. Paired by what
        # is nearest they are one line (0.5 mm bridged in all), and the end left over is on the floor. But two loose
        # ends by it run on elsewhere than into its own run's other end: which of the three runs is the outline's last
        # is not told at that scale, and the words say what stands there.
        rest = [(1.0, 0.0), (1.0, 0.6), (1.4, 0.6)]
        rear = dict(id="skin", rear=dict(wall="south", cut=0.5, back=0.12))

        def fork(mesh):
            with self.assertRaises(SystemExit) as caught:
                things.draw_rear(mesh, rear, self.walls, 0.5)
            return str(caught.exception)

        strips_told = ("a second skin of the mesh stands in the cut, or the skin folds on itself; or the scan's texture is cut into short strips there (2 runs of the skin "
                       "no longer than 2 mm), and which end runs on into which cannot be told. Move the cut to where the skin is one sheet")
        two = self.join(rings(rest + [(1.4, 0.0016)], 5), rings([(1.4, 0.0013), (1.4, 0.0008)], 6), rings([(1.4, 0.0006), (1.4, 0.0)], 7))
        self.assertEqual(fork(two), "thing skin: rear: the cut (d 0.5 on wall south): the thing's skin forks in the cut's plane at u 1.400, 0.000 m above the floor "
                         "(3 sides meet there): " + strips_told)
        # ... the same at the outline's first sides
        first = self.join(rings([(1.0, 0.0), (1.0, 0.0006)], 7), rings([(1.0, 0.0008), (1.0, 0.0013)], 6), rings([(1.0, 0.0016), (1.0, 0.6), (1.4, 0.6), (1.4, 0.0)], 5))
        self.assertEqual(fork(first), "thing skin: rear: the cut (d 0.5 on wall south): the thing's skin forks in the cut's plane at u 1.000, 0.000 m above the floor "
                         "(3 sides meet there): " + strips_told)
        # ... and where the two lie SIDE BY SIDE: a speck on the floor, 0.1 mm long, and a strip from 0.2 to 1.0 mm up,
        # 0.3 mm further along the wall; the side's own end stands 2.7 mm up, within the weld of the strip's top alone
        # (1.73 mm). The nearest ends are the speck's and the strip's (0.95 and 0.36 mm, against 1.73 and 0.32 mm as one
        # line): paired so they are a ring of their own, and the side's end is left with a loose end by it that runs on
        # elsewhere. Taken through as one line instead, a separate ring that stands by a seam would be taken into the
        # outline the same way; so this is refused.
        beside = self.join(rings(rest + [(1.4, 0.0027)], 5), rings([(1.4003, 0.0010), (1.4003, 0.0002)], 6), rings([(1.4, 0.0001), (1.4, 0.0)], 7))
        self.assertEqual(fork(beside), "thing skin: rear: the cut (d 0.5 on wall south): the thing's skin forks in the cut's plane at u 1.400, 0.003 m above the floor "
                         "(2 sides meet there): " + strips_told)
        # A LAST RUN THAT CURLS back to within the weld of where it began is refused too: 2.8 mm along its three sides
        # (no short run: the words name none), its two ends 0.8 mm apart, on a page of its own. The side runs on into
        # its nearer end, and its far end is left over with its own run's other end by it.
        curl = self.join(rings(rest + [(1.4, 0.0015)], 5), rings([(1.4, 0.0012), (1.4, 0.0002), (1.4008, 0.0001), (1.4008, 0.0011)], 6))
        self.assertEqual(fork(curl), "thing skin: rear: the cut (d 0.5 on wall south): the thing's skin forks in the cut's plane at u 1.401, 0.001 m above the floor "
                         "(3 sides meet there): a second skin of the mesh stands in the cut, or the skin folds on itself. Move the cut to where the skin is one sheet")
        # A SEPARATE SHEET BY A SEAM IS A RING BESIDE THE LINE, not a part of it. The top has a seam at u 1.2; a closed
        # sheet of three sides begins and ends 1 mm above it and stands 15 cm up. Four loose ends at one place. The
        # seam's two are each other's and the sheet's two are each other's, with nothing to bridge: that is taken, and
        # the sheet is a ring joined to nothing. (Through the sheet, over two joins of a millimetre, the top would be
        # drawn 15 cm higher than it is.)
        sheet = self.join(rings([(1.0, 0.0), (1.0, 0.6), (1.2, 0.6)], 5), rings([(1.2, 0.601), (1.197, 0.75), (1.203, 0.75), (1.2, 0.601)], 6),
                          rings([(1.2, 0.6), (1.4, 0.6), (1.4, 0.0)], 7))
        self.assertEqual(fork(sheet), "thing skin: rear: the cut (d 0.5 on wall south): the thing's skin in the cut's plane is in more than one piece: beside the line "
                         "from the floor to the floor, 3 sides make a ring joined to nothing. Move the cut to where the skin is one sheet")
        # A SEAM HALF A MILLIMETRE BEFORE A CORNER OF THE OUTLINE. The left side's top end has a corner of another run
        # within the weld of it (the outline's own corner, 1.0 mm on). That is no second skin standing by it: the end
        # runs on into that very run. Five sides (one, a join, the rest's three) on seven corners.
        near = self.join(rings([(1.0, 0.0), (1.0, 0.599)], 5), rings([(1.0, 0.5995), (1.0, 0.6), (1.4, 0.6), (1.4, 0.0)], 6))
        self.assertEqual(things.draw_rear(near, rear, self.walls, 0.5)[1],
                         dict(wall="south", cut=0.5, back=0.12, trianglesCleared=8, trianglesCut=0, sides=5, feet=0, joins=1, kink=0.0, u=[1.0, 1.4], top=0.6,
                              trianglesAdded=15, cornersAdded=1 + 2 * 7 + 5))
        # NO MORE THAN REAR_ENDS LOOSE ENDS TIED TO ONE ANOTHER ARE PAIRED. Three strips of 0.8 mm in a row, 0.3 mm
        # apart, half way up the side at u 1.0: eight loose ends, each within the weld of the next. They pair in a row
        # (four joins of 0.3 mm) and the outline walks through all three: eleven sides on sixteen corners.
        def strips(count):
            parts = [rings([(1.0, 0.0), (1.0, 0.3)], 5)]
            parts += [rings([(1.0, 0.3003 + 0.0011 * k), (1.0, 0.3011 + 0.0011 * k)], 6 + k) for k in range(count)]
            return self.join(*parts, rings([(1.0, 0.3003 + 0.0011 * count), (1.0, 0.6), (1.4, 0.6), (1.4, 0.0)], 6 + count))

        self.assertEqual(things.REAR_ENDS, 8)
        self.assertEqual(things.draw_rear(strips(3), rear, self.walls, 0.5)[1],
                         dict(wall="south", cut=0.5, back=0.12, trianglesCleared=14, trianglesCut=0, sides=11, feet=0, joins=4, kink=0.0, u=[1.0, 1.4], top=0.6,
                              trianglesAdded=33, cornersAdded=4 + 2 * 16 + 11))
        # four strips make ten ends: refused, in words that say what was found
        with self.assertRaises(SystemExit) as caught:
            things.draw_rear(strips(4), rear, self.walls, 0.5)
        self.assertEqual(str(caught.exception), "thing skin: rear: the cut (d 0.5 on wall south): 10 loose ends of the thing's skin are tied to one another (each within "
                         "2 mm of another, or the two ends of a run no longer than that), from u 1.000, 0.300 m above the floor to u 1.000, 0.305 m above the floor, "
                         "and no more than 8 are paired. Move the cut")
        # ... and ends are tied THROUGH a short run as well as by standing close: four strips of 1.9 mm, 0.3 mm apart.
        # No end of one stands within the weld of the far end of the next (2.2 mm), so by closeness alone these are
        # five seams of two ends each; a strip's two ends being one place, they are ten ends tied to one another.
        def long_strips(count):
            parts = [rings([(1.0, 0.0), (1.0, 0.3)], 5)]
            parts += [rings([(1.0, 0.3003 + 0.0022 * k), (1.0, 0.3022 + 0.0022 * k)], 6 + k) for k in range(count)]
            return self.join(*parts, rings([(1.0, 0.3003 + 0.0022 * count), (1.0, 0.6), (1.4, 0.6), (1.4, 0.0)], 6 + count))

        self.assertEqual(things.draw_rear(long_strips(3), rear, self.walls, 0.5)[1],
                         dict(wall="south", cut=0.5, back=0.12, trianglesCleared=14, trianglesCut=0, sides=11, feet=0, joins=4, kink=0.0, u=[1.0, 1.4], top=0.6,
                              trianglesAdded=33, cornersAdded=4 + 2 * 16 + 11))
        self.assertEqual(fork(long_strips(4)), "thing skin: rear: the cut (d 0.5 on wall south): 10 loose ends of the thing's skin are tied to one another (each within "
                         "2 mm of another, or the two ends of a run no longer than that), from u 1.000, 0.300 m above the floor to u 1.000, 0.309 m above the floor, "
                         "and no more than 8 are paired. Move the cut")
        # AN EXACT TIE. A spike on the top, 0.4 mm wide and 10 cm high, on a page of its own, both of whose ends stand
        # on the very place where the top's two runs end and begin: four loose ends at one place, and every pairing of
        # two pairs bridges nothing: two of them walk the spike, one way round and the other, and the third leaves it a
        # ring of its own. The first found is taken, in the order of the ends' numbers in the mesh: here the side's end
        # with the spike's first, so the spike in its own order, up its side at u 1.1998 first. Seen from the middle of the foot (u 1.2) that
        # corner stands 0.2 mm back from the way the outline has come round. Eight sides on eleven corners, no join.
        tie = self.join(rings([(1.0, 0.0), (1.0, 0.6), (1.2, 0.6)], 5), rings([(1.2, 0.6), (1.1998, 0.65), (1.2, 0.7), (1.2002, 0.65), (1.2, 0.6)], 6),
                        rings([(1.2, 0.6), (1.4, 0.6), (1.4, 0.0)], 7))
        mesh, did = things.draw_rear(tie, rear, self.walls, 0.5)
        self.assertEqual(did, dict(wall="south", cut=0.5, back=0.12, trianglesCleared=16, trianglesCut=0, sides=8, feet=0, joins=0, kink=0.0002, u=[1.0, 1.4], top=0.7,
                                   trianglesAdded=24, cornersAdded=2 * 11 + 8))
        own = len(mesh.P) - did["cornersAdded"]
        u, _ = things.wall_coordinates(self.south, mesh.P)
        self.assertTrue(np.allclose(u[own:own + 11], [1.0, 1.0, 1.2, 1.2, 1.1998, 1.2, 1.2002, 1.2, 1.2, 1.4, 1.4], atol=1e-12))

    def test_a_rear_follows_a_finely_made_outline_side_by_side_and_joins_nothing_but_loose_ends(self):
        """Corners that stand closer than the weld along the outline are still the outline's corners. A shoulder
        rounded in sides of 2 mm (1 mm each in the cut's plane, where a quad's diagonal is cut) is followed side
        by side. Welded as the pieces step welds, the whole shoulder would be one place and the drawn part
        would begin on a chord across it, a step of 1.5 cm with an open slit beside it. Only two loose ends are
        ever joined: a run of sides that stops on a corner of the mesh, beside another that does."""
        steps = 40
        shoulder = [(1.05 - 0.05 * float(np.cos(np.pi / 2 * k / steps)), 0.5 + 0.05 * float(np.sin(np.pi / 2 * k / steps))) for k in range(steps + 1)]
        outline = [(1.0, 0.0)] + shoulder + [(1.4, 0.55), (1.4, 0.0)]
        self.assertLess(max(float(np.hypot(b[0] - a[0], b[1] - a[1])) for a, b in zip(shoulder, shoulder[1:])), things.WELD)
        rear = dict(wall="south", cut=0.5, back=0.12)
        mesh, did = things.draw_rear(self.swept(outline, page=7), dict(id="skin", rear=rear), self.walls, 0.5)
        # 43 sides of the skin (one up, forty round the shoulder, one across, one down), each a quad of two triangles,
        # each triangle cut and giving one side of the outline: 86 sides on 87 corners, nothing joined, nothing standing back
        self.assertEqual(did, dict(wall="south", cut=0.5, back=0.12, trianglesCleared=86, trianglesCut=86, sides=86, feet=0, joins=0, kink=0.0, u=[1.0, 1.4], top=0.55,
                                   trianglesAdded=3 * 86, cornersAdded=2 * 87 + 86))
        own = len(mesh.P) - did["cornersAdded"]
        u, _ = things.wall_coordinates(self.south, mesh.P)
        y = mesh.P[:, 2] - 0.5
        walk = [point for a, b in zip(outline, outline[1:]) for point in (a, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2))] + [outline[-1]]
        # the strips' copies stand where the outline's own corners do, one for one: every corner of the shoulder
        self.assertTrue(np.allclose(np.stack([u[own:own + 87], y[own:own + 87]], axis=1), walk, atol=1e-12))
        ring = outline + [outline[0]]
        inside = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:]))) / 2
        length = sum(float(np.hypot(b[0] - a[0], b[1] - a[1])) for a, b in zip(outline, outline[1:]))
        strips, fan = mesh.tris[-3 * 86:-86], mesh.tris[-86:]
        self.assertAlmostEqual(float(things.triangle_areas(mesh.P, strips).sum()), length * (0.5 - 0.12), places=12)
        self.assertAlmostEqual(float(things.triangle_areas(mesh.P, fan).sum()), inside, places=12)                       # the outline's inside, once
        self.assertEqual(len(self.lone_sides(mesh, mesh.tris[-3 * 86:])), 4)                                            # open along the floor and nowhere else
        # A SIDE SHORTER THAN THE WELD is a side like any other. Two rings of quads that meet in the cut's plane, one
        # of whose sides there is 1.6 mm long: the outline has it, a strip 1.6 mm wide stands on it, nothing is joined.
        short = [(1.0, 0.0), (1.0, 0.3), (1.001, 0.3012), (1.0, 0.6), (1.4, 0.6), (1.4, 0.0)]
        rings = self.join(self.swept(short, d=(0.3, 0.5), page=7), self.swept(short, d=(0.5, 0.7), page=7))
        mesh, did = things.draw_rear(rings, dict(id="skin", rear=rear), self.walls, 0.5)
        self.assertEqual(did, dict(wall="south", cut=0.5, back=0.12, trianglesCleared=10, trianglesCut=0, sides=5, feet=0, joins=0, kink=0.0, u=[1.0, 1.4], top=0.6,
                                   trianglesAdded=15, cornersAdded=2 * 6 + 5))
        u, _ = things.wall_coordinates(self.south, mesh.P)
        # A LOOSE END'S OWN RUN. The skin's first side from the floor is 1.6 mm long, so the outline's end has two
        # corners of its own run within the weld of it (0.8 and 1.6 mm up). They are its own, not another part of the
        # skin standing on it: nothing forks. Four sides of the skin, eight of the outline on nine corners.
        low = [(1.0, 0.0), (1.0, 0.0016), (1.0, 0.6), (1.4, 0.6), (1.4, 0.0)]
        self.assertEqual(things.draw_rear(self.swept(low, page=7), dict(id="skin", rear=rear), self.walls, 0.5)[1],
                         dict(wall="south", cut=0.5, back=0.12, trianglesCleared=8, trianglesCut=8, sides=8, feet=0, joins=0, kink=0.0, u=[1.0, 1.4], top=0.6,
                              trianglesAdded=24, cornersAdded=2 * 9 + 8))
        # A BEND BY AN END. The first two sides from the floor are 1.2 mm each and meet at a right angle: the corner
        # after the bend stands 2.4 mm from the end along the run and 1.7 mm from it straight. It is the end's own run
        # all the same, not another part of the skin standing by it. Five sides of the skin, ten of the outline.
        bent = [(1.0, 0.0), (1.0, 0.0012), (1.0012, 0.0012), (1.0012, 0.6), (1.4, 0.6), (1.4, 0.0)]
        self.assertEqual(things.draw_rear(self.swept(bent, page=7), dict(id="skin", rear=rear), self.walls, 0.5)[1],
                         dict(wall="south", cut=0.5, back=0.12, trianglesCleared=10, trianglesCut=10, sides=10, feet=0, joins=0, kink=0.0, u=[1.0, 1.4], top=0.6,
                              trianglesAdded=30, cornersAdded=2 * 11 + 10))
        # the strips' copies: the ring's six corners in the cut's plane, the short side's two among them
        self.assertTrue(np.allclose(np.stack([u[12:18], mesh.P[12:18, 2] - 0.5], axis=1), short, atol=1e-12))
        self.assertEqual(len(self.lone_sides(mesh, mesh.tris[-15:])), 4)

    def test_a_rear_takes_a_scans_own_wandering_and_no_more(self):
        """Seen from the middle of its foot the outline must run one way round. A scan's skin wanders by
        millimetres, so a corner may stand back from the way the outline has come round by REAR_KINK and no
        more: a notch of a few millimetres in a side is drawn as it stands and told in the report, and a deeper
        one is an overhang, refused. No side is let off: a join's own run is in the report too (the test of
        the joins has two that run back by the 0.4 mm they are long)."""
        self.assertEqual(things.REAR_KINK, 0.005)
        rear = dict(wall="south", cut=0.5, back=0.12)

        def notched(depth):
            """A skin whose side at u 1.4 steps in by `depth` between 0.4 and 0.392 m up, on its way down."""
            return [(1.0, 0.0), (1.0, 0.6), (1.4, 0.6), (1.4, 0.4), (1.4 - depth, 0.396), (1.4, 0.392), (1.4, 0.0)]

        # From the middle of the foot (u 1.2) the line of sight to the corner 0.4 m up runs 0.2 along and 0.4 up,
        # 0.4472 m. The notch's corner, 6 mm in and 4 mm down from it, stands (0.4 x 0.006 - 0.2 x 0.004) / 0.4472 =
        # 3.6 mm back from that line.
        outline = notched(0.006)
        mesh, did = things.draw_rear(self.swept(outline, page=7), dict(id="skin", rear=rear), self.walls, 0.5)
        self.assertEqual(did, dict(wall="south", cut=0.5, back=0.12, trianglesCleared=12, trianglesCut=12, sides=12, feet=0, joins=0, kink=0.0036, u=[1.0, 1.4], top=0.6,
                                   trianglesAdded=36, cornersAdded=2 * 13 + 12))
        # The drawn part is the outline as it stands, notch and all. Its two sides into the notch run the other way
        # round, each under a fan triangle of 4 cm2 (half of 0.2 x 0.398 - 0.4 x 0.197, and of 0.197 x 0.396 -
        # 0.398 x 0.194): there the fan lies over itself, and its triangles together are the outline's inside and
        # twice those 8 cm2.
        ring = outline + [outline[0]]
        inside = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:]))) / 2
        self.assertAlmostEqual(float(things.triangle_areas(mesh.P, mesh.tris[-12:]).sum()), inside + 2 * 0.0008, places=12)
        self.assertEqual(len(self.lone_sides(mesh, mesh.tris[-36:])), 4)
        # 8 mm in, the corner stands (0.4 x 0.008 - 0.2 x 0.004) / 0.4472 = 5.37 mm back: more than a scan wanders by
        with self.assertRaises(SystemExit) as caught:
            things.draw_rear(self.swept(notched(0.008), page=7), dict(id="skin", rear=rear), self.walls, 0.5)
        self.assertEqual(str(caught.exception), "thing skin: rear: the cut (d 0.5 on wall south): the outline cannot be closed at the back from the middle of its foot "
                         "(u 1.200 on the floor): seen from there its corner at u 1.392, 0.396 m above the floor stands 5.37 mm back from where the outline had come round "
                         "to, at u 1.400, 0.400 m above the floor, and no more than 5 mm is taken for a scan's own wandering. The outline hangs over itself")
        # the edge itself, to two hundredths of a millimetre: a notch whose corner stands 4.99 mm back is drawn (its kink
        # reads 0.005), and one whose corner stands 5.01 mm back is refused, in a number that says which side of 5 it is
        self.assertEqual(things.draw_rear(self.swept(notched(0.007579), page=7), dict(id="skin", rear=rear), self.walls, 0.5)[1]["kink"], 0.005)
        with self.assertRaises(SystemExit) as caught:
            things.draw_rear(self.swept(notched(0.0076013), page=7), dict(id="skin", rear=rear), self.walls, 0.5)
        self.assertIn("stands 5.01 mm back from where the outline had come round to", str(caught.exception))
        # ... and a corner refused is never shown as the limit itself: one that stands 5.002 mm back, which to the
        # hundredth is 5.00, is told as 5.01 (0.4 x 0.0075924 - 0.0008 = 0.00223696, over 0.4472136)
        with self.assertRaises(SystemExit) as caught:
            things.draw_rear(self.swept(notched(0.0075924), page=7), dict(id="skin", rear=rear), self.walls, 0.5)
        self.assertIn("its corner at u 1.392, 0.396 m above the floor stands 5.01 mm back from where the outline had come round to", str(caught.exception))

    def test_a_rear_is_drawn_alike_before_a_wall_off_the_axes_whichever_way_its_frame_turns(self):
        """The stage works in the frame of the wall it is given, and nothing in it leans on that frame lying
        along an axis or on the hand it has. The same skin before a wall turned 0.6 rad off the axes, the
        wall's normal on the one side of its run (as roomlib's walls have it: along, before and up are a
        left-handed frame) or on the other (the same room seen in a mirror), listed one way round or the
        other, gives the same report, strips that look out of the outline and a fan turned to the wall."""
        outline = [(1.0, 0.0), (1.02, 0.5), (1.06, 0.6), (1.34, 0.62), (1.4, 0.55), (1.38, 0.0)]
        rear = dict(wall="slant", cut=0.5, back=0.12)
        walk = [point for a, b in zip(outline, outline[1:]) for point in (a, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2))] + [outline[-1]]
        ring = outline + [outline[0]]
        inside = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:]))) / 2
        length = sum(float(np.hypot(b[0] - a[0], b[1] - a[1])) for a, b in zip(outline, outline[1:]))
        run = (float(np.cos(0.6)), float(np.sin(0.6)))
        # roomlib's own walls are of the first hand: (along x before) . up is -1 for the south wall of this room
        self.assertEqual(round(self.south["uE57"][0] * self.south["normalE57"][1] - self.south["uE57"][1] * self.south["normalE57"][0], 12), -1.0)
        for hand in (-1.0, 1.0):
            wall = dict(cornerE57=[12.3, -4.5], uE57=list(run), normalE57=[-hand * run[1], hand * run[0]])
            self.assertEqual(round(run[0] * wall["normalE57"][1] - run[1] * wall["normalE57"][0], 12), hand)
            into = np.array([*wall["normalE57"], 0.0], float)
            for listed in (outline, outline[::-1]):
                mesh, did = things.draw_rear(self.swept(listed, page=7, wall=wall), dict(id="skin", rear=rear), dict(slant=wall), 0.5)
                self.assertEqual(did, dict(wall="slant", cut=0.5, back=0.12, trianglesCleared=10, trianglesCut=10, sides=10, feet=0, joins=0, kink=0.0, u=[1.0, 1.4],
                                           top=0.62, trianglesAdded=30, cornersAdded=2 * 11 + 10))
                u, d = things.wall_coordinates(wall, mesh.P)
                y = mesh.P[:, 2] - 0.5
                own = len(mesh.P) - did["cornersAdded"]
                self.assertTrue((d[:own] >= 0.5 - 1e-12).all() and np.allclose(d[own:], 0.12, atol=1e-12))
                for first in (own, own + 11):
                    self.assertTrue(np.allclose(np.stack([u[first:first + 11], y[first:first + 11]], axis=1), walk, atol=1e-12))
                strips, fan = mesh.tris[-30:-10], mesh.tris[-10:]
                normal = np.cross(mesh.P[strips[:, 1]] - mesh.P[strips[:, 0]], mesh.P[strips[:, 2]] - mesh.P[strips[:, 0]])
                self.assertTrue(np.allclose(normal @ into, 0.0, atol=1e-12) and self.looks_out(mesh, strips, 1.19, wall).all())
                self.assertAlmostEqual(float(things.triangle_areas(mesh.P, strips).sum()), length * (0.5 - 0.12), places=12)
                normal = np.cross(mesh.P[fan[:, 1]] - mesh.P[fan[:, 0]], mesh.P[fan[:, 2]] - mesh.P[fan[:, 0]])
                self.assertTrue((normal @ into < 0).all())
                self.assertAlmostEqual(float(things.triangle_areas(mesh.P, fan).sum()), inside, places=12)
                self.assertEqual(len(self.lone_sides(mesh, mesh.tris[-30:])), 4)

    def test_a_rears_drawn_corners_are_held_to_the_things_own_boxes(self):
        """What a rear draws is a part of the thing, and the thing's boxes are what the checker held to the
        room's outline. The checker holds `back` to the box on the rear's own wall. A thing before two walls
        has a second box, in another wall's frame, and carried back the outline can pass that box's end: the
        build refuses it, by the wall and the box."""
        scan = self.join(self.cabinet(), self.sheet((0.5, 0.0, 0.005), (2.0, 0, 0), (0, 1.5, 0), 4, 3, page=1),        # the floor, 5 mm up
                         self.sheet((0.5, 0.03, 0.0), (2.0, 0, 0), (0, 0, 1.0), 2, 2, page=2))                         # the wall's own, 3 cm before its plane
        south = dict(wall="south", u=[0.8, 1.6], d=[0.07, 1.2])
        thing = dict(id="cabinet", name="Cabinet", walls=[south], y=[0.0, 1.5], leastArea=0.05, rear=self.REAR)
        alone, was = things.build(self.CFG, scan, thing)
        self.assertEqual(was["repair"]["rear"]["cornersAdded"], 58)
        for other in ("east", "west"):
            # the cabinet's own place in the other wall's frame, with 5 cm to spare: the scan's sides stop 0.3 m before the
            # south wall, and the back is drawn 0.1 m before it, 0.2 m further on
            along, before = things.wall_coordinates(self.walls[other], self.cabinet().P)
            snug = dict(wall=other, u=[round(float(along.min()) - 0.05, 3), round(float(along.max()) + 0.05, 3)], d=[round(float(before.min()) - 0.05, 3), round(float(before.max()) + 0.05, 3)])
            with self.assertRaises(SystemExit) as caught:
                things.build(self.CFG, scan, dict(thing, walls=[south, snug]))
            # every drawn corner but the foot's, which stands in the cut's plane: 20 and 20 copies and the fan's 17 third corners
            self.assertIn(f"thing cabinet: rear: what it draws leaves the thing's own box on wall {other} (u {snug['u'][0]:g}..{snug['u'][1]:g}, "
                          f"d {snug['d'][0]:g}..{snug['d'][1]:g}): 57 of its corners, one at u ", str(caught.exception))
            self.assertTrue(str(caught.exception).endswith(". What is drawn is a part of the thing, and its boxes are what was held to the room's outline. Widen that box, or move `back`"))
            # a second box with room for the back: the thing is what it is with one wall
            roomy = dict(wall=other, u=[snug["u"][0] - 0.2, snug["u"][1] + 0.2], d=[snug["d"][0] - 0.2, snug["d"][1] + 0.2])
            mesh, facts = things.build(self.CFG, scan, dict(thing, walls=[south, roomy]))
            self.assertTrue(all(np.array_equal(p, q) for p, q in zip(mesh, alone)) and facts["repair"]["rear"] == was["repair"]["rear"])
        # THE RULE ITSELF, on corners handed to it. A corner a micrometre past a box's edge is in the box (IN_BOX is
        # twice the checker's own slack for `back`, so that a back the checker takes at a box's very edge is not
        # refused here on rounding); three micrometres past, it is not. And the heights are held as the boxes are.
        self.assertEqual(things.IN_BOX, 2e-6)
        things.rear_in_boxes(self.in_frame([(1.2, 0.07 - 1e-6, 0.0), (1.6 + 1e-6, 0.1, 0.3)]), thing, self.walls, 0.5)
        with self.assertRaises(SystemExit) as caught:
            things.rear_in_boxes(self.in_frame([(1.2, 0.1, 0.0), (1.2, 0.07 - 3e-6, 0.1), (1.6 + 3e-6, 0.1, 0.3)]), thing, self.walls, 0.5)
        self.assertEqual(str(caught.exception), "thing cabinet: rear: what it draws leaves the thing's own box on wall south (u 0.8..1.6, d 0.07..1.2): 2 of its corners, "
                         "one at u 1.200, d 0.070. What is drawn is a part of the thing, and its boxes are what was held to the room's outline. Widen that box, or move `back`")
        # each edge of the box by itself, and the thing's lowest and highest: one corner three micrometres past it is
        # refused, and one micrometre past it is in
        for u, d, y in ((0.8, 0.1, 0.1), (1.6, 0.1, 0.1), (1.2, 0.07, 0.1), (1.2, 1.2, 0.1), (1.2, 0.1, 0.0), (1.2, 0.1, 1.5)):
            away = (-1.0 if (u, d, y) in ((0.8, 0.1, 0.1), (1.2, 0.07, 0.1), (1.2, 0.1, 0.0)) else 1.0)
            axis = 0 if u in (0.8, 1.6) else 1 if d in (0.07, 1.2) else 2
            past = [u, d, y]
            past[axis] += away * 3e-6
            with self.assertRaises(SystemExit):
                things.rear_in_boxes(self.in_frame([(1.2, 0.1, 0.1), tuple(past)]), thing, self.walls, 0.5)
            past[axis] -= away * 2e-6
            things.rear_in_boxes(self.in_frame([(1.2, 0.1, 0.1), tuple(past)]), thing, self.walls, 0.5)
        with self.assertRaises(SystemExit) as caught:
            things.rear_in_boxes(self.in_frame([(1.2, 0.1, 0.0), (1.2, 0.1, 0.3)]), dict(thing, y=[0.01, 1.5]), self.walls, 0.5)
        self.assertEqual(str(caught.exception), "thing cabinet: rear: what it draws leaves the thing's own heights (y 0.01..1.5): 1 of its corners, one at 0.000 m "
                         "above the floor. What is drawn is a part of the thing")
        # A BACK AT THE CHECKER'S OWN EDGE. check_room takes a back up to a micrometre behind the thing's box (its own
        # slack), and the build draws it; ten micrometres behind, the build refuses every corner at the back.
        edge = things.build(self.CFG, scan, dict(thing, rear=dict(self.REAR, back=0.07 - 1e-6)))[1]["repair"]["rear"]
        self.assertEqual((edge["back"], edge["cornersAdded"]), (0.07 - 1e-6, 58))
        with self.assertRaises(SystemExit) as caught:
            things.build(self.CFG, scan, dict(thing, rear=dict(self.REAR, back=0.07 - 1e-5)))
        self.assertIn("thing cabinet: rear: what it draws leaves the thing's own box on wall south (u 0.8..1.6, d 0.07..1.2): 57 of its corners, one at u 1.000, d 0.070",
                      str(caught.exception))
        # A MIRRORED THING. The stage comes after the mirror, so the rear is drawn on both sides of the mirror's plane,
        # and on the far side it lies outside the thing's box, as the thing's own mesh does there: the checker holds
        # the reflection of the kept side to the room, and so does this rule. The box holds the cabinet from u 1.1; it
        # is mirrored about u 1.2 and its right side kept. Its outline at the cut: the side at u 1.4 and its reflection
        # at u 1.0 (six sides each, each ending 2 cm above the floor: two feet) and the kept half of the top with its
        # reflection (four): eighteen sides on twenty-one corners. Cleared and cut as the whole cabinet is.
        mirrored = dict(thing, walls=[dict(south, u=[1.1, 1.6])], mirror=dict(wall="south", about=1.2, keep="right"))
        mesh, facts = things.build(self.CFG, scan, mirrored)
        self.assertEqual(facts["repair"]["rear"], dict(wall="south", cut=0.45, back=0.1, trianglesCleared=32, trianglesCut=16, sides=18, feet=2, joins=0, kink=0.0,
                                                       u=[1.0, 1.4], top=0.6, trianglesAdded=54, cornersAdded=2 + 2 * 21 + 18))
        along, _ = things.wall_coordinates(self.south, mesh.P[-62:])
        # of the 62 corners added, 19 stand outside the box, on the far side: the left foot, and the strips' and the fan's
        # copies of it, of the reflected side's seven corners and of the top's corner at u 1.0
        self.assertEqual((int((along < 1.1 - 1e-9).sum()), round(float(along.min()), 9), round(float(along.max()), 9)), (1 + 2 * 9, 1.0, 1.4))
        # ... what leaves both the box and the reflection is refused, in words that name both: the back 0.1 m out, the box from 0.2 m
        with self.assertRaises(SystemExit) as caught:
            things.build(self.CFG, scan, dict(mirrored, walls=[dict(south, u=[1.1, 1.6], d=[0.2, 1.2])]))
        self.assertIn("thing cabinet: rear: what it draws leaves the thing's own box on wall south (u 1.1..1.6, d 0.2..1.2) and the reflection of the side its mirror keeps: "
                      "60 of its corners, one at u 1.000, d 0.100.", str(caught.exception))
        # ... and a corner on the far side is held by its twin: with the box ending at u 1.35, a corner at u 1.08 (its twin
        # at 1.32) is in, and one at u 1.02 (its twin at 1.38) is not
        narrow = dict(mirrored, walls=[dict(south, u=[1.1, 1.35])])
        things.rear_in_boxes(self.in_frame([(1.08, 0.1, 0.1)]), narrow, self.walls, 0.5)
        with self.assertRaises(SystemExit) as caught:
            things.rear_in_boxes(self.in_frame([(1.08, 0.1, 0.1), (1.02, 0.1, 0.1)]), narrow, self.walls, 0.5)
        self.assertIn("and the reflection of the side its mirror keeps: 1 of its corners, one at u 1.020, d 0.100.", str(caught.exception))
        # ... but only by a twin on the side the mirror KEEPS: with the box from u 0.9 to 1.35, a corner at u 1.4 is past
        # the box on the kept side, and its twin at u 1.0, though in the box, stands on the side the mirror throws away
        with self.assertRaises(SystemExit) as caught:
            things.rear_in_boxes(self.in_frame([(1.4, 0.1, 0.1)]), dict(mirrored, walls=[dict(south, u=[0.9, 1.35])]), self.walls, 0.5)
        self.assertIn("(u 0.9..1.35, d 0.07..1.2) and the reflection of the side its mirror keeps: 1 of its corners, one at u 1.400, d 0.100.", str(caught.exception))
        # ... and the side kept may be the LEFT: the box from u 1.05 to 1.3, mirrored about u 1.2. A corner at u 1.32 is
        # past the box, and its twin at u 1.08 is in it, on the side kept. One at u 1.38 has its twin at u 1.02, outside.
        kept_left = dict(mirrored, walls=[dict(south, u=[1.05, 1.3])], mirror=dict(wall="south", about=1.2, keep="left"))
        things.rear_in_boxes(self.in_frame([(1.32, 0.1, 0.1)]), kept_left, self.walls, 0.5)
        with self.assertRaises(SystemExit) as caught:
            things.rear_in_boxes(self.in_frame([(1.32, 0.1, 0.1), (1.38, 0.1, 0.1)]), kept_left, self.walls, 0.5)
        self.assertIn("(u 1.05..1.3, d 0.07..1.2) and the reflection of the side its mirror keeps: 1 of its corners, one at u 1.380, d 0.100.", str(caught.exception))
        # (a corner at u 1.0, left of a box from u 1.05 to 1.5: its twin at u 1.4 is in the box, on the side thrown away)
        with self.assertRaises(SystemExit) as caught:
            things.rear_in_boxes(self.in_frame([(1.0, 0.1, 0.1)]), dict(kept_left, walls=[dict(south, u=[1.05, 1.5])]), self.walls, 0.5)
        self.assertIn("(u 1.05..1.5, d 0.07..1.2) and the reflection of the side its mirror keeps: 1 of its corners, one at u 1.000, d 0.100.", str(caught.exception))
        # ... and the mirror's plane is its OWN wall's, not the rear's. A thing held by a box on the west wall (u 0.3 to
        # 0.6 along it, 4.4 to 5.2 m before it), mirrored about u 0.6 of that wall with its left side kept, its rear on
        # the south wall. A corner at u 0.85 along the west wall is past the box, and its twin at u 0.35 is in it. One at
        # u 0.95 has its twin at u 0.25, outside.
        west = dict(mirrored, walls=[dict(wall="west", u=[0.3, 0.6], d=[4.4, 5.2])], mirror=dict(wall="west", about=0.6, keep="left"))
        things.rear_in_boxes(self.in_frame([(0.85, 4.8, 0.1)], wall="west"), west, self.walls, 0.5)
        with self.assertRaises(SystemExit) as caught:
            things.rear_in_boxes(self.in_frame([(0.85, 4.8, 0.1), (0.95, 4.8, 0.1)], wall="west"), west, self.walls, 0.5)
        self.assertIn("thing cabinet: rear: what it draws leaves the thing's own box on wall west (u 0.3..0.6, d 4.4..5.2) and the reflection of the side its mirror "
                      "keeps: 1 of its corners, one at u 0.950, d 4.800.", str(caught.exception))

    def test_a_rear_refuses_a_cut_that_does_not_meet_the_thing_in_one_line_standing_on_the_floor(self):
        """rear_outline's refusals, each in its own words, by the thing's id and the cut."""
        def refused(mesh, **changes):
            with self.assertRaises(SystemExit) as caught:
                things.draw_rear(mesh, dict(id="cabinet", rear=dict(self.REAR, **changes)), self.walls, 0.5)
            return str(caught.exception)

        cabinet = self.cabinet()
        # nothing of the thing at the cut: the whole of it behind (0.75 m), or the whole of it before (0.25 m)
        for cut in (0.75, 0.25):
            self.assertEqual(refused(cabinet, cut=cut), f"thing cabinet: rear: the cut (d {cut} on wall south) meets none of the thing's skin: the thing lies "
                                                        "wholly before it, or wholly behind")
        # the thing at the cut only as a side of no length: a triangle two of whose corners are one place, in the cut's plane
        closed_up = things.Mesh(self.in_frame([(1.1, 0.45, 0.2), (1.1, 0.45, 0.2), (1.2, 0.6, 0.3)]), np.array([(0.5, 0.5), (0.6, 0.5), (0.55, 0.6)]), np.full(3, 5), np.array([(0, 1, 2)]))
        self.assertEqual(refused(closed_up), "thing cabinet: rear: the cut (d 0.45 on wall south) meets the thing's skin only in sides of no length (1): there is no "
                                             "outline there to carry back. Move the cut")
        # (beside a skin that the cut does meet, such a side is left out and nothing is said: the cabinet is drawn as it is alone)
        self.assertEqual(things.draw_rear(self.join(cabinet, closed_up), dict(id="cabinet", rear=self.REAR), self.walls, 0.5)[1],
                         things.draw_rear(cabinet, dict(id="cabinet", rear=self.REAR), self.walls, 0.5)[1])
        # a triangle lying in the cut's own plane
        level = things.Mesh(self.in_frame([(1.1, 0.45, 0.2), (1.3, 0.45, 0.2), (1.2, 0.45, 0.4)]), np.array([(0.5, 0.5), (0.6, 0.5), (0.55, 0.6)]), np.full(3, 5), np.array([(0, 1, 2)]))
        self.assertEqual(refused(self.join(cabinet, level)), "thing cabinet: rear: the cut (d 0.45 on wall south) has 1 of the thing's triangles lying in its own plane: "
                                                              "the thing's outline there is not a line. Move the cut a millimetre")
        # A FORK: a shelf inside it, 0.3 m up, from side to side. It meets the side at u 1.0 at a corner of that side's
        # outline; at the other side, whose corners stand elsewhere, it ends in the air (and the fork is told first).
        shelf = self.sheet((1.0, 0.3, 0.3), (0.4, 0, 0), (0, 0.4, 0), 2, 4, page=3)
        self.assertEqual(refused(self.join(cabinet, shelf)), "thing cabinet: rear: the cut (d 0.45 on wall south): the thing's skin forks in the cut's plane at u 1.000, 0.300 m "
                                                              "above the floor (3 sides meet there): a second skin of the mesh stands in the cut, or the skin folds on itself. "
                                                              "Move the cut to where the skin is one sheet")
        # ... a fork of another kind: three loose ends at one place. A flap that leaves the cabinet's top corner at u 1.0,
        # a sheet of its own as the side and the top are: which of the three runs on into which cannot be told.
        flap = self.sheet((1.0, 0.3, 0.6), (-0.1, 0, 0.1), (0, 0.4, 0), 1, 4, page=2)
        self.assertEqual(refused(self.join(cabinet, flap)), "thing cabinet: rear: the cut (d 0.45 on wall south): the thing's skin forks in the cut's plane at u 1.000, 0.600 m "
                                                             "above the floor (3 sides meet there): a second skin of the mesh stands in the cut, or the skin folds on itself. "
                                                             "Move the cut to where the skin is one sheet")
        # ... and a fork on ONE corner of the mesh: a fin that leaves a skin along one of its own edges, on that edge's two
        # corners. Where the cut crosses the edge, three sides of the outline meet on one corner.
        skin = self.swept([(1.0, 0.0), (1.0, 0.5), (1.4, 0.5), (1.4, 0.0)])
        finned = things.Mesh(np.concatenate([skin.P, self.in_frame([(0.9, 0.3, 0.6), (0.9, 0.7, 0.6)])]), np.concatenate([skin.UV, [(0.2, 0.2), (0.2, 0.8)]]),
                             np.concatenate([skin.page, [0, 0]]), np.concatenate([skin.tris, [(2, 8, 9), (2, 9, 3)]]))
        self.assertEqual(refused(finned, cut=0.5), "thing cabinet: rear: the cut (d 0.5 on wall south): the thing's skin forks in the cut's plane at u 1.000, 0.500 m "
                                                   "above the floor (3 sides meet there): a second skin of the mesh stands in the cut, or the skin folds on itself. "
                                                   "Move the cut to where the skin is one sheet")
        # ... and a run that comes back by its own end is another part of the skin there, though it is the same run: its
        # own run is the end's own only for as far as it stays within the weld of it. The outline goes up, over and
        # down into a pocket whose corner stands 1.1 mm from where it began (two rings of quads that meet in the cut's
        # plane, so that the outline has the skin's own corners and no others).
        pocket = [(1.0, 0.0), (1.0, 0.3), (1.1, 0.3), (1.1, 0.0008), (1.0008, 0.0008), (1.0008, 0.2), (1.4, 0.2), (1.4, 0.0)]
        self.assertEqual(refused(self.join(self.swept(pocket, d=(0.3, 0.5)), self.swept(pocket, d=(0.5, 0.7))), cut=0.5),
                         "thing cabinet: rear: the cut (d 0.5 on wall south): the thing's skin forks in the cut's plane at u 1.000, 0.000 m above the floor (3 sides meet "
                         "there): a second skin of the mesh stands in the cut, or the skin folds on itself. Move the cut to where the skin is one sheet")
        # ... and three runs at one place are a fork whichever of them an end left over belongs to. Half way up the side
        # at u 1.0 the skin is cut: its lower part ends 0.3 m up; a strip 0.8 mm long on a page of its own follows, from
        # 0.1 mm on; its upper part begins 1.5 mm on; and a shelf of the mesh leaves the skin there too, from 0.1 mm
        # beside the upper part's first corner. Five loose ends at one place. The lower part runs on into the strip and
        # the upper part into the shelf (0.1 mm each), and the strip's upper end is left over. The lower part's end is
        # by it and runs on into its own run's other end; the upper part's and the shelf's are by it too, and run on into
        # each other. (Four sides of the mesh end at those four loose ends, the strip's own among them; and the words
        # name the one short run tied there.)
        def ring_at(outline, page):
            return self.join(self.swept(outline, d=(0.3, 0.5), page=page), self.swept(outline, d=(0.5, 0.7), page=page))

        three = self.join(ring_at([(1.0, 0.0), (1.0, 0.3)], 5), ring_at([(1.0, 0.3001), (1.0, 0.3009)], 6),
                          ring_at([(1.0, 0.3015), (1.0, 0.6), (1.4, 0.6), (1.4, 0.0)], 7), ring_at([(1.0001, 0.3015), (1.2, 0.3015)], 8))
        self.assertEqual(refused(three, cut=0.5), "thing cabinet: rear: the cut (d 0.5 on wall south): the thing's skin forks in the cut's plane at u 1.000, 0.301 m above "
                         "the floor (4 sides meet there): a second skin of the mesh stands in the cut, or the skin folds on itself; or the scan's texture is cut into "
                         "short strips there (1 run of the skin no longer than 2 mm), and which end runs on into which cannot be told. Move the cut to where the skin is "
                         "one sheet")
        # ... and a loop that leaves the side 0.3 m up and comes back to where it left, in two pieces of its own with a
        # seam at its far corner: three loose ends at one place. The side runs on into the loop's first piece, and the
        # end of its second is left over. Followed all the way round the three are one line; but at this place three
        # runs end, and the end left over has two loose ends by it that run on into each other.
        loop = self.join(ring_at([(1.0, 0.0), (1.0, 0.3)], 5), ring_at([(1.0, 0.3), (1.1, 0.3), (1.1, 0.4)], 6), ring_at([(1.1, 0.4), (1.0, 0.4), (1.0, 0.3)], 7))
        self.assertEqual(refused(loop, cut=0.5), "thing cabinet: rear: the cut (d 0.5 on wall south): the thing's skin forks in the cut's plane at u 1.000, 0.300 m above "
                         "the floor (3 sides meet there): a second skin of the mesh stands in the cut, or the skin folds on itself. Move the cut to where the skin is one sheet")
        # IN PIECES: the top has a hole where the cut crosses it (its two squares from 0.4 to 0.5 m)
        parts = self.cabinet_parts()
        parts[2] = self.without(parts[2], [1, 5, 9, 13])
        self.assertEqual(refused(self.join(*parts)), "thing cabinet: rear: the cut (d 0.45 on wall south): the thing's skin in the cut's plane is in 2 pieces (it ends at "
                                                      "u 1.000, 0.000 m above the floor; at u 1.000, 0.600 m above the floor; at u 1.400, 0.020 m above the floor; at "
                                                      "u 1.400, 0.600 m above the floor): the skin has a hole where the cut crosses it, or a second sheet of the mesh "
                                                      "stands in the cut. Move the cut to where the skin is whole, and one sheet")
        # ... and a gap wider than the weld is a hole, which nothing joins across: the top 3 mm past the sides' own tops at either end
        parts = self.cabinet_parts()
        parts[2] = self.sheet((0.997, 0.3, 0.6), (0.406, 0, 0), (0, 0.4, 0), 2, 4, page=3)
        self.assertEqual(refused(self.join(*parts)), "thing cabinet: rear: the cut (d 0.45 on wall south): the thing's skin in the cut's plane is in 3 pieces (it ends at "
                                                      "u 0.997, 0.600 m above the floor; at u 1.000, 0.000 m above the floor; at u 1.000, 0.600 m above the floor; at "
                                                      "u 1.400, 0.020 m above the floor; at u 1.400, 0.600 m above the floor; at u 1.403, 0.600 m above the floor): the skin "
                                                      "has a hole where the cut crosses it, or a second sheet of the mesh stands in the cut. Move the cut to where the skin "
                                                      "is whole, and one sheet")
        # ... and a fleck of skin a millimetre long, alone in the cut, is a piece too. Its two ends stand within the weld of
        # each other and are never each other's (they are one run's): paired, it would be told as a ring of one side.
        fleck = self.join(ring_at([(1.0, 0.0), (1.0, 0.6), (1.4, 0.6), (1.4, 0.0)], 5), ring_at([(1.2, 0.3), (1.2, 0.301)], 6))
        self.assertEqual(refused(fleck, cut=0.5), "thing cabinet: rear: the cut (d 0.5 on wall south): the thing's skin in the cut's plane is in 2 pieces (it ends at "
                         "u 1.000, 0.000 m above the floor; at u 1.200, 0.300 m above the floor; at u 1.200, 0.301 m above the floor; at u 1.400, 0.000 m above the floor): "
                         "the skin has a hole where the cut crosses it, or a second sheet of the mesh stands in the cut. Move the cut to where the skin is whole, and one sheet")
        # ... and a ring is counted among the pieces: the cabinet whose top has a hole where the cut crosses it, and a
        # closed box inside it that touches nothing. Two sides that end, and a ring.
        parts = self.cabinet_parts()
        parts[2] = self.without(parts[2], [1, 5, 9, 13])
        self.assertEqual(refused(self.join(*parts, self.box((1.1, 1.3), (0.3, 0.7), (0.2, 0.4)))),
                         "thing cabinet: rear: the cut (d 0.45 on wall south): the thing's skin in the cut's plane is in 3 pieces (it ends at u 1.000, 0.000 m above the "
                         "floor; at u 1.000, 0.600 m above the floor; at u 1.400, 0.020 m above the floor; at u 1.400, 0.600 m above the floor): the skin has a hole "
                         "where the cut crosses it, or a second sheet of the mesh stands in the cut. Move the cut to where the skin is whole, and one sheet")
        # A RING: a closed box clear of the floor, and nothing else
        self.assertEqual(refused(self.box((1.0, 1.4), (0.3, 0.7), (0.1, 0.5))), "thing cabinet: rear: the cut (d 0.45 on wall south): the thing's skin in the cut's plane is "
                                                                                  "a closed ring of 8 sides, with no end at the floor: `rear` draws a thing that stands on "
                                                                                  "the floor and has no underside")
        # ... a ring is a ring still where a texture seam cuts its skin: its two ends, 1 mm apart, are one place, and the
        # outline runs on from the one into the other (four sides of the skin, eight of the outline)
        self.assertEqual(refused(self.swept([(1.0, 0.1), (1.0, 0.5), (1.4, 0.5), (1.4, 0.1), (1.001, 0.1)]), cut=0.5),
                         "thing cabinet: rear: the cut (d 0.5 on wall south): the thing's skin in the cut's plane is a closed ring of 8 sides, with no end at the floor: "
                         "`rear` draws a thing that stands on the floor and has no underside")
        # ... two of them are counted as two
        self.assertEqual(refused(self.join(self.box((1.0, 1.1), (0.3, 0.7), (0.1, 0.5)), self.box((1.3, 1.4), (0.3, 0.7), (0.1, 0.5)))),
                         "thing cabinet: rear: the cut (d 0.45 on wall south): the thing's skin in the cut's plane is 2 closed rings, of 16 sides together, with no end at the "
                         "floor: `rear` draws a thing that stands on the floor and has no underside")
        self.assertEqual(refused(self.join(cabinet, self.box((1.05, 1.15), (0.3, 0.7), (0.2, 0.4)), self.box((1.25, 1.35), (0.3, 0.7), (0.2, 0.4)))),
                         "thing cabinet: rear: the cut (d 0.45 on wall south): the thing's skin in the cut's plane is in more than one piece: beside the line from the floor "
                         "to the floor, 16 sides make 2 rings joined to nothing. Move the cut to where the skin is one sheet")
        # ... and a ring beside the line: a closed box inside the cabinet, touching nothing
        self.assertEqual(refused(self.join(cabinet, self.box((1.1, 1.3), (0.3, 0.7), (0.2, 0.4)))),
                         "thing cabinet: rear: the cut (d 0.45 on wall south): the thing's skin in the cut's plane is in more than one piece: beside the line from the floor "
                         "to the floor, 8 sides make a ring joined to nothing. Move the cut to where the skin is one sheet")
        # AN END THAT STOPS SHORT OF THE FLOOR, by more than 5 cm (4.9 cm is taken down: the test before this one)
        self.assertEqual(refused(self.cabinet(foot=0.08)), "thing cabinet: rear: the cut (d 0.45 on wall south): the outline's end at u 1.400, 0.080 m above the floor is more "
                                                            "than 5 cm above the floor's plane: the scan's skin stops short of the floor there, and a drawn side stands on it. "
                                                            "Move the cut to where the skin reaches the floor")
        self.assertIn("the outline's end at u 1.400, 0.051 m above the floor is more than 5 cm above the floor's plane", refused(self.cabinet(foot=0.051)))
        # ... and one under the floor's plane
        self.assertEqual(refused(self.swept([(1.0, -0.01), (1.0, 0.5), (1.4, 0.5), (1.4, 0.0)]), cut=0.5),
                         "thing cabinet: rear: the cut (d 0.5 on wall south): the outline's end at u 1.000 lies 1.0 cm under the floor's plane: a drawn side stands on that plane")
        # TWO ENDS AT ONE PLACE ALONG THE WALL (1 mm apart along it, 3 cm in height): there is nothing between them to close
        self.assertEqual(refused(self.swept([(1.0, 0.0), (0.9, 0.3), (1.2, 0.5), (1.3, 0.2), (1.001, 0.03)]), cut=0.5),
                         "thing cabinet: rear: the cut (d 0.5 on wall south): the outline's two ends stand at one place along the wall (u 1.000, 0.000 m above the floor; "
                         "u 1.001, 0.030 m above the floor): it encloses nothing to draw back")
        # AN OUTLINE THAT HANGS OVER ITSELF: a head wider than its stem. The underside of the head cannot be seen from the
        # middle of the foot, and a fan from there would lie outside the outline. Its first corner, 0.1 m along the
        # underside, stands (0.3 x 0.2 - 0.1 x 0.3) / 0.3162 = 94.9 mm back from the line of sight to the stem's top.
        head = [(1.1, 0.0), (1.1, 0.3), (0.9, 0.3), (0.9, 0.5), (1.5, 0.5), (1.5, 0.3), (1.3, 0.3), (1.3, 0.0)]
        self.assertEqual(refused(self.swept(head), cut=0.5),
                         "thing cabinet: rear: the cut (d 0.5 on wall south): the outline cannot be closed at the back from the middle of its foot (u 1.200 on the floor): "
                         "seen from there its corner at u 1.000, 0.300 m above the floor stands 94.87 mm back from where the outline had come round to, at u 1.100, 0.300 m "
                         "above the floor, and no more than 5 mm is taken for a scan's own wandering. The outline hangs over itself")
        # ... a fold made of steps shorter than the weld is a fold all the same: the top runs on to u 1.3 and then back 4 cm
        # in steps of 1.6 mm, rising, before it goes on. Each step is two sides of 0.8 mm, and the seventh corner back,
        # 5.6 mm along and 0.7 mm up, is the first to stand more than 5 mm back: (0.6 x 0.0056 + 0.1 x 0.0007) / 0.6083 = 5.6 mm
        fold = [(1.0, 0.0), (1.0, 0.6), (1.3, 0.6)] + [(1.3 - 0.0016 * k, 0.6 + 0.0002 * k) for k in range(1, 26)] + [(1.4, 0.62), (1.4, 0.0)]
        self.assertIn("seen from there its corner at u 1.294, 0.601 m above the floor stands 5.64 mm back from where the outline had come round to, at u 1.300, 0.600 m "
                      "above the floor, and no more than 5 mm is taken for a scan's own wandering. The outline hangs over itself", refused(self.swept(fold), cut=0.5))
        # ... as it is in one side: the corner midway along it stands (0.6 x 0.02 + 0.1 x 0.003) / 0.6083 = 20.2 mm back
        self.assertIn("seen from there its corner at u 1.280, 0.603 m above the floor stands 20.22 mm back from where the outline had come round to, at u 1.300, 0.600 m",
                      refused(self.swept([(1.0, 0.0), (1.0, 0.6), (1.3, 0.6), (1.26, 0.606), (1.4, 0.62), (1.4, 0.0)]), cut=0.5))
        # ... and a fold of more than a quarter turn. The outline comes down to the floor at u 1.5 and runs back along it, a
        # millimetre up, to u 0.9. From the middle of the foot (u 1.3) that corner stands almost ON the line of sight
        # to the corner at u 1.5, the other way: so it is measured from the middle itself, 0.4 m (two rings of quads
        # that meet in the cut's plane, so that the outline has the skin's own corners and no others).
        back_along = [(1.0, 0.0), (1.0, 0.5), (1.5, 0.5), (1.5, 0.0), (0.9, 0.001), (1.6, 0.0)]
        self.assertIn("seen from there its corner at u 0.900, 0.001 m above the floor stands 400.00 mm back from where the outline had come round to, at u 1.500, 0.000 m "
                      "above the floor", refused(self.join(self.swept(back_along, d=(0.3, 0.5)), self.swept(back_along, d=(0.5, 0.7))), cut=0.5))
        # ... and a corner at the very middle of the foot (here to the last bit: a wall whose frame is the scan's own)
        # is no direction to have come round to. The outline touches the floor there and runs back across itself: its
        # next corner is measured from where the outline had come round to BEFORE the touch, (0.1 x 0.3 + 0.5 x 0.1) /
        # 0.5099 = 156.89 mm back. Taken for the furthest round, the touch would let every corner after it through.
        plain = dict(cornerE57=[0.0, 0.0], uE57=[1.0, 0.0], normalE57=[0.0, 1.0])
        crossed = [(1.0, 0.0), (1.0, 0.5), (1.3, 0.5), (1.2, 0.0), (1.1, 0.3), (1.4, 0.0)]
        with self.assertRaises(SystemExit) as caught:
            things.draw_rear(self.join(self.swept(crossed, d=(0.3, 0.5), wall=plain), self.swept(crossed, d=(0.5, 0.7), wall=plain)),
                             dict(id="cabinet", rear=dict(wall="plain", cut=0.5, back=0.1)), dict(plain=plain), 0.5)
        self.assertIn("seen from there its corner at u 1.100, 0.300 m above the floor stands 156.89 mm back from where the outline had come round to, at u 1.300, 0.500 m "
                      "above the floor", str(caught.exception))
        # A SIDE IN THE FLOOR'S OWN PLANE: the skin runs along the floor before it stands up
        self.assertEqual(refused(self.swept([(1.0, 0.0), (1.1, 0.0), (1.1, 0.5), (1.4, 0.5), (1.4, 0.0)]), cut=0.5),
                         "thing cabinet: rear: the cut (d 0.5 on wall south): the outline's side from u 1.000, 0.000 m above the floor to u 1.050, 0.000 m above the floor "
                         "lies in the floor's own plane: the thing's skin runs along the floor there, and a side drawn back from it would lie in the floor. Move the cut to "
                         "where the skin stands up from the floor")
        # nothing is touched by a refusal, and the cabinet as it stands is drawn
        self.assertTrue(all(np.array_equal(p, q) for p, q in zip(cabinet, self.cabinet())))
        things.draw_rear(cabinet, dict(id="cabinet", rear=self.REAR), self.walls, 0.5)

    def test_a_rear_is_drawn_after_the_holes_and_before_the_legs_and_a_thing_without_one_is_as_it_was(self):
        """Through the build: the rear step is handed the thing as the stages before it left it, the mirror's and
        the holes' own reports are what they are without it, the legs come after it, and it runs for a thing that
        asks and for no other: a thing without `rear` is built without the stage and its report has no such key."""
        scan = self.join(self.cabinet(), self.sheet((0.5, 0.0, 0.005), (2.0, 0, 0), (0, 1.5, 0), 4, 3, page=1),        # the floor, 5 mm up
                         self.sheet((0.5, 0.03, 0.0), (2.0, 0, 0), (0, 0, 1.0), 2, 2, page=2))                         # the wall's own, 3 cm before its plane
        thing = dict(id="cabinet", name="Cabinet", walls=[dict(wall="south", u=[0.8, 1.6], d=[0.07, 1.2])], y=[0.0, 1.5], leastArea=0.05, closeHoles=0.5, rear=self.REAR)
        plain = {key: value for key, value in thing.items() if key != "rear"}
        bare, was = things.build(self.CFG, scan, plain)
        mesh, facts = things.build(self.CFG, scan, thing)
        expected, did = things.draw_rear(bare, thing, self.walls, 0.5)
        self.assertEqual((facts["repair"]["rear"], list(facts["repair"])), (did, ["mirror", "holes", "rear"]))
        self.assertTrue(all(np.array_equal(p, q) for p, q in zip(mesh, expected)))
        self.assertEqual((did["trianglesCleared"], did["trianglesCut"], did["sides"], did["feet"]), (32, 16, 17, 1))
        self.assertEqual((facts["repair"]["mirror"], facts["repair"]["holes"]), (was["repair"]["mirror"], was["repair"]["holes"]))
        self.assertEqual({key: value for key, value in facts.items() if key not in ("repair", "area")}, {key: value for key, value in was.items() if key not in ("repair", "area")})
        json.dumps(facts)
        # no triangle lies in the floor's plane: the open foot is not capped
        self.assertFalse((mesh.P[mesh.tris, 2] == 0.5).all(axis=1).any())
        # the file's entry carries the report and the config's own entry; the back stands 0.1 m before the south wall, whose plane is the planner's z = -2
        positions = things.planner_positions(self.CFG, mesh.P)
        entry = json.loads(json.dumps(things.entry(thing, positions, mesh.tris, facts, {})))
        self.assertEqual((entry["repair"]["rear"], entry["config"]["rear"], entry["triangles"], entry["vertices"]), (did, self.REAR, len(mesh.tris), len(mesh.P)))
        self.assertAlmostEqual(entry["bounds"]["min"][2], -1.9, places=6)
        # THE ORDER: after the holes, before the legs (the checker refuses a thing with both; the build would run them so)
        order = []

        def stage(name, real):
            def run(mesh_, *rest, **named):
                order.append(name)
                return real(mesh_, *rest, **named) if real else (mesh_, {})
            return run

        with mock.patch.object(things, "close_holes", stage("holes", things.close_holes)), mock.patch.object(things, "draw_rear", stage("rear", things.draw_rear)):
            with mock.patch.object(things, "rebuild_legs", stage("legs", None)):
                things.build(self.CFG, scan, dict(thing, legs={}))
        self.assertEqual(order, ["holes", "rear", "legs"])
        # a refusal comes through the build by the thing's id
        with self.assertRaises(SystemExit) as caught:
            things.build(self.CFG, scan, dict(thing, rear=dict(self.REAR, cut=0.25)))
        self.assertIn("thing cabinet: rear: the cut (d 0.25 on wall south) meets none of the thing's skin", str(caught.exception))

        # WITHOUT THE ENTRY the stage does not run, and the thing is what the stages before it give
        def never(*_args, **_kwargs):
            raise AssertionError("the rear step ran for a thing without a rear")

        with mock.patch.object(things, "draw_rear", never):
            again, same = things.build(self.CFG, scan, plain)
            self.assertNotIn("rear", things.build(self.CFG, self.scan(), self.THING)[1]["repair"])
            with self.assertRaises(AssertionError):
                things.build(self.CFG, scan, thing)
        self.assertTrue(all(np.array_equal(p, q) for p, q in zip(again, bare)) and same == was and sorted(was["repair"]) == ["holes", "mirror"])

    def test_the_pages_are_packed_side_by_side_each_in_a_gutter_of_its_own_edge(self):
        colours = {3: (200, 10, 10), 7: (10, 200, 10), 12: (10, 10, 200)}

        def load_page(number):
            return np.full((4, 4, 3), colours[number], np.uint8)

        P = np.zeros((4, 3))
        mesh = things.Mesh(P, np.array([(0.25, 0.25), (0.75, 0.75), (0.0, 1.0), (1.5, -0.5)]), np.array([7, 12, 3, 3]), np.array([(0, 1, 2), (1, 2, 3)]))
        picture, uv, pages = things.pack(mesh, load_page)
        g = things.GUTTER
        self.assertEqual(g, 8)                                              # the README's eight texels: half a 16-texel block, so five mip levels keep to a cell
        cell = 4 + 2 * g                                                    # a page and its gutter on every side
        side = 2 * cell
        self.assertEqual((pages, picture.shape, things.page_grid(3), things.page_grid(4), things.page_grid(5), things.page_grid(1)),
                         ([3, 7, 12], (side, side, 3), (2, 2), (2, 2), (3, 2), (1, 1)))
        # in page order, a row from the left and rows from the top, each page GUTTER in from its cell's corner; the cell no page fills is black
        self.assertEqual([tuple(picture[r, c]) for r, c in ((g, g), (g, cell + g), (cell + g, g), (cell + g, cell + g))],
                         [colours[3], colours[7], colours[12], (0, 0, 0)])
        # u from the left, v UP from the bottom: page 7's corner a quarter in from its own top left, and so on;
        # the last is held to its page's edge, which is not its cell's
        self.assertTrue(np.allclose(uv, [((cell + g + 1) / side, 1 - (g + 1) / side), ((g + 3) / side, 1 - (cell + g + 3) / side),
                                         (g / side, 1 - (g + 4) / side), ((g + 4) / side, 1 - g / side)]))
        for (u, v), page in zip(uv[:2], (7, 12)):
            self.assertEqual(tuple(picture[int((1 - v) * side), int(u * side)]), colours[page])

        # the gutter round a page is that page's own edge, its corners too, so a sample at the edge finds no other page
        def patterned(number):
            return (np.arange(16).reshape(4, 4, 1) * 10 + number + np.arange(3)).astype(np.uint8)

        whole = things.Mesh(np.zeros((4, 3)), np.array([(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0)]), np.array([3, 3, 3, 3]), np.array([(0, 1, 2), (1, 3, 2)]))
        framed, _, _ = things.pack(whole, patterned)                        # a mesh that lies over the whole of its page
        page = patterned(3)
        self.assertEqual(framed.shape, (cell, cell, 3))
        self.assertTrue(np.array_equal(framed[g:g + 4, g:g + 4], page))
        self.assertTrue((framed[:g, g:g + 4] == page[0]).all() and (framed[g + 4:, g:g + 4] == page[3]).all())             # above and below
        self.assertTrue((framed[g:g + 4, :g] == page[:, :1]).all() and (framed[g:g + 4, g + 4:] == page[:, 3:]).all())      # left and right
        self.assertTrue((framed[:g, :g] == page[0, 0]).all() and (framed[g + 4:, g + 4:] == page[3, 3]).all())              # two of its corners
        with self.assertRaises(SystemExit) as refused:
            things.pack(mesh, lambda number: np.zeros((4, 4, 3) if number != 12 else (8, 8, 3), np.uint8))
        self.assertIn("texture page 12 is 8 x 8, not 4 x 4", str(refused.exception))

    def test_a_things_picture_holds_only_its_own_texels(self):
        """A page of the scan holds many parts of the room; of it a thing's picture keeps the texels a sample
        taken on its own triangles reads (those whose centres lie within one texel of a triangle, each way)
        and gives every other the nearest of those colours."""
        side = 64
        page = np.zeros((side, side, 3), np.uint8)
        page[..., 0] = np.arange(side)[None, :] * 3                         # red rises to the right, green downwards
        page[..., 1] = np.arange(side)[:, None] * 3
        page[40:, 40:] = (9, 9, 250)                                        # another part of the room, blue, in the far corner
        # one triangle over the page's top left: texture positions (u from the left, v from the TOP, as the dump has
        # them); in texels its corners are (6.4, 6.4), (25.6, 6.4) and (6.4, 25.6)
        mesh = things.Mesh(np.zeros((3, 3)), np.array([(0.1, 0.1), (0.4, 0.1), (0.1, 0.4)]), np.array([5, 5, 5]), np.array([(0, 1, 2)]))
        own = things.own_texels(mesh, 5, side)
        self.assertTrue(own[10, 10] and own[7, 7] and own[6, 20] and own[20, 6])        # under it
        self.assertFalse(own[3, 3] or own[30, 30] or own[50, 50] or own[10, 40])
        # one texel round it and no more: texel 5's centre stands 0.9 of a texel from its edge at 6.4, texel 4's 1.9
        self.assertTrue(own[5, 10] and own[10, 5] and own[5, 5])
        self.assertFalse(own[4, 10] or own[10, 4] or own[4, 4])
        # and past its long side (column + row = 32): the square round texel (16, 16) reaches back to it, that round (17, 17) does not
        self.assertTrue(own[16, 16] and not own[17, 17])

        def reads(at, n=48):
            """The texels that samples taken all over a triangle read (its corners in texels, column then row): for
            each sample the four whose centres stand round it, less any it gives no weight; and the samples."""
            i, j = (g.reshape(-1) for g in np.meshgrid(np.arange(n + 1), np.arange(n + 1), indexing="ij"))
            i, j = i[i + j <= n], j[i + j <= n]
            at = np.asarray(at, float)
            p = (i[:, None] * at[0] + j[:, None] * at[1] + (n - i - j)[:, None] * at[2]) / n
            first = np.floor(p - 0.5).astype(int)
            part = p - 0.5 - first
            out = np.zeros((side, side), bool)
            for dc in (0, 1):
                for dr in (0, 1):
                    weight = (part[:, 0] if dc else 1 - part[:, 0]) * (part[:, 1] if dr else 1 - part[:, 1])
                    column, row = first[:, 0] + dc, first[:, 1] + dr
                    on = (weight > 0) & (column >= 0) & (column < side) & (row >= 0) & (row < side)
                    out[row[on], column[on]] = True
            return out, p

        def held(at):
            """own_texels for one triangle: none of the texels its samples read is missing, and none it has is
            further than a texel, each way, from a sample (a little more, for the samples stand apart)."""
            one = things.Mesh(np.zeros((3, 3)), np.asarray(at, float) / side, np.array([5, 5, 5]), np.array([(0, 1, 2)]))
            mask = things.own_texels(one, 5, side)
            read, p = reads(at)
            self.assertFalse((read & ~mask).any(), (at, np.argwhere(read & ~mask).tolist()))
            rows, columns = np.nonzero(mask)
            apart = np.abs(np.stack([columns + 0.5, rows + 0.5], axis=1)[:, None, :] - p[None, :, :]).max(axis=2).min(axis=1)
            step = float(np.abs(np.diff(np.asarray(at, float)[[0, 1, 2, 0]], axis=0)).max()) / 48
            self.assertLessEqual(float(apart.max()), 1.0 + step + 1e-9, at)
            return mask

        held([(6.4, 6.4), (25.6, 6.4), (6.4, 25.6)])
        # A triangle thinner than a texel passes between the texels' centres. This one (the second review's) lies
        # over 22 texels, and a fill of its outline gave it 13 of them with gaps a sample fell into.
        thin = held([(3.474, 20.868), (4.326, 20.018), (16.899, 18.78)])
        self.assertTrue(thin[19, 6] and thin[19, 7] and thin[20, 7] and thin[20, 8])
        # u is the column and v the row: a triangle long in u and short in v, and not the other way about
        long_ = held([(6.4, 6.4), (57.6, 6.4), (6.4, 12.8)])
        self.assertTrue(long_[8, 40] and not long_[40, 8])
        # a triangle with no area in its page (three corners in a line, or on a point) is that line or point
        line = held([(10.2, 30.3), (20.7, 33.9), (31.2, 37.5)])
        self.assertTrue(line[31, 15] and line[36, 26] and not line[36, 15])
        self.assertEqual(int(held([(40.5, 40.5)] * 3).sum()), 9)             # a texel's centre: that texel and the eight round it
        rng = np.random.default_rng(11)
        for trial in range(120):
            a = rng.random(2) * side
            b = a + (rng.random(2) - 0.5) * 40
            c = a + (b - a) * rng.random() + (rng.random(2) - 0.5) * (0.8 if trial % 2 else 30)       # every other one under a texel from the line a-b
            held(np.clip([a, b, c], 0, side))
        kept = things.only_its_own(page, own)
        self.assertTrue(np.array_equal(kept[own], page[own]))                # its own texels are as they were
        self.assertFalse((kept[..., 2] == 250).any())                        # nothing of the other part of the room is left
        # every other texel has the colour of an own texel no further from it than any other
        rows, columns = np.nonzero(own)
        for r, c in ((0, 0), (63, 0), (0, 63), (50, 50), (30, 30)):
            nearest = np.hypot(rows - r, columns - c)
            best = [tuple(page[rows[i], columns[i]]) for i in np.nonzero(nearest == nearest.min())[0]]
            self.assertIn(tuple(kept[r, c]), best)
        # through pack: the cell holds the kept page, and its gutter that page's edge
        picture, _, _ = things.pack(mesh, lambda number: page)
        g = things.GUTTER
        self.assertTrue(np.array_equal(picture[g:g + side, g:g + side], kept))
        self.assertTrue(np.array_equal(picture[0, 0], kept[0, 0]) and np.array_equal(picture[-1, -1], kept[-1, -1]))
        # a page the mesh lies wholly over, and one none of its triangles is on, are left as they are
        self.assertTrue(np.array_equal(things.only_its_own(page, np.ones((side, side), bool)), page))
        self.assertTrue(np.array_equal(things.only_its_own(page, np.zeros((side, side), bool)), page))

    def test_the_mesh_file_round_trips_and_a_reader_s_refusals(self):
        rng = np.random.default_rng(29)
        positions = rng.normal(size=(7, 3)).astype(np.float32)
        uvs = rng.random((7, 2)).astype(np.float32)
        tris = np.array([(0, 1, 2), (2, 3, 4), (4, 5, 6)])
        data = things.mesh_bytes(positions, uvs, tris)
        self.assertEqual((data[:4], np.frombuffer(data, "<u4", 3, 4).tolist(), len(data), len(data) % 4),
                         (b"VTH1", [7, 3, 2], 16 + 7 * 12 + 7 * 8 + 18 + 2, 0))
        self.assertEqual(len(data), things.mesh_length(7, 3))
        self.assertEqual(data[-2:], b"\0\0")                                 # nine 16-bit indices are padded to a multiple of four bytes
        back = things.read_mesh(data)
        self.assertTrue(same(back[0], positions) and same(back[1], uvs) and np.array_equal(back[2], tris))
        self.assertEqual(len(things.mesh_bytes(positions, uvs, tris[:2])), 16 + 7 * 20 + 12)       # six indices need no padding
        # more corners than 16 bits count: indices of four bytes
        many = np.zeros((65537, 3), np.float32)
        wide = things.mesh_bytes(many, many[:, :2], np.array([(0, 1, 65536)]))
        self.assertEqual((np.frombuffer(wide, "<u4", 3, 4).tolist(), len(wide)), ([65537, 1, 4], things.mesh_length(65537, 1)))
        self.assertEqual(int(things.read_mesh(wide)[2].max()), 65536)
        # the reader's rule: 16-bit indices for 65,535 corners or fewer, so that none is 0xFFFF
        self.assertEqual((things.index_width(65535), things.index_width(65536)), (2, 4))
        self.assertEqual(things.mesh_length(65536, 1), 16 + 65536 * 20 + 12)
        refused = [
            ("not a VTH1 file", b"VTH2" + data[4:]),
            ("not a VTH1 file", data[:10]),
            ("172 bytes, but 7 corners and 3 triangles of 2-byte indices take 176", data[:-4]),
            ("180 bytes, but 7 corners and 3 triangles of 2-byte indices take 176", data + b"\0\0\0\0"),
            ("an index of 3 bytes", data[:12] + (3).to_bytes(4, "little") + data[16:]),
            ("an index 7 past the last of 7 corners", things.mesh_bytes(positions, uvs, np.array([(0, 1, 7)]))),
            ("a position that is not a finite number", things.mesh_bytes(np.where(np.arange(21).reshape(7, 3) == 4, np.nan, positions), uvs, tris)),
            ("a texture position that is not a finite number", things.mesh_bytes(positions, np.where(np.arange(14).reshape(7, 2) == 9, np.inf, uvs), tris)),
            # a mesh with no corners or no triangles: a header alone, whole and well padded, and the two halves of one
            ("0 corners and 0 triangles: a mesh has at least one of each", b"VTH1" + bytes(8) + (2).to_bytes(4, "little")),
            ("7 corners and 0 triangles: a mesh has at least one of each", things.mesh_bytes(positions, uvs, tris[:0])),
            ("0 corners and 1 triangles: a mesh has at least one of each", things.mesh_bytes(positions[:0], uvs[:0], np.array([(0, 0, 0)]))),
        ]
        for want, spoiled in refused:
            with self.assertRaises(ValueError) as caught:
                things.read_mesh(spoiled)
            self.assertIn(want, str(caught.exception))

    def test_the_same_scan_gives_the_same_bytes(self):
        thing = dict(self.THING, mirror=dict(wall="south", about=1.6, keep="right"), closeHoles=0.5)

        def made():
            mesh, facts = things.build(self.CFG, self.scan(), thing)
            picture, uv, pages = things.pack(mesh, lambda number: np.full((8, 8, 3), number, np.uint8))
            positions = things.planner_positions(self.CFG, mesh.P)
            return things.mesh_bytes(positions, uv, mesh.tris), picture.tobytes(), json.dumps(things.entry(thing, positions, mesh.tris, facts, {}))

        first, second = made(), made()
        self.assertEqual(first, second)
        positions, uv, tris = things.read_mesh(first[0])
        self.assertTrue((uv >= 0).all() and (uv <= 1).all() and len(tris) > 48)
        entry = json.loads(first[2])
        self.assertEqual([entry[k] for k in ("id", "name", "mesh", "picture", "source")], ["table", "Table", "thing-table.bin", "thing-table.webp", "scan-mesh"])
        self.assertEqual((entry["vertices"], entry["triangles"]), (len(positions), len(tris)))
        # the bounds are the file's own float32 positions, so a reader that works them out finds the same numbers
        self.assertEqual(entry["bounds"], dict(min=[float(v) for v in positions.min(axis=0)], max=[float(v) for v in positions.max(axis=0)]))
        self.assertEqual(entry["repair"]["mirror"]["keep"], "right")
        self.assertEqual(entry["config"], thing)
        # mirrored about u 1.6, keeping u 1.6 to 2.0: planner x from -3 + 1.2 to -3 + 2.0
        self.assertTrue(np.allclose([positions[:, 0].min(), positions[:, 0].max()], [-1.8, -1.0], atol=1e-6))


class Inputs(unittest.TestCase):
    """The inputs step against a twin on disk (file://): fetch_inputs.py's own fetch and hashes."""

    def setUp(self):
        import hashlib
        self.base = os.path.join(T1, "inputs")
        shutil.rmtree(self.base, ignore_errors=True)
        twin, self.work = os.path.join(self.base, "twin"), os.path.join(self.base, "work")
        files = {"mesh/dollhouse.glb": b"glTF fake mesh", "tiles/scan_000/equirect_8192.webp": b"pano 0",
                 "tiles/scan_001/equirect_8192.webp": b"pano 1"}
        for rel, data in files.items():
            os.makedirs(os.path.dirname(os.path.join(twin, rel)), exist_ok=True)
            with open(os.path.join(twin, rel), "wb") as f:
                f.write(data)
        self.hashes = {rel: hashlib.sha256(data).hexdigest() for rel, data in files.items()}
        nodes = [dict(id=f"scan_00{i}", pose=dict(t=[0, 0, 1.5]), exposure=dict(gain=1.0, wb=[1, 1, 1])) for i in range(3)]
        with open(os.path.join(twin, "manifest.json"), "w") as f:
            json.dump(dict(nodes=nodes, mesh=dict(path="mesh/dollhouse.glb"), contentHashes=self.hashes), f)
        with open(os.path.join(ROOMS, "grand-hall.room.json"), encoding="utf-8") as f:
            room = json.load(f)
        room["stations"] = room["stations"][:2]
        room["source"]["meshSha256"] = self.hashes["mesh/dollhouse.glb"]
        os.makedirs(self.work)
        with open(os.path.join(self.work, "room.json"), "w", encoding="utf-8") as f:
            json.dump(room, f)
        self.url = "file:///" + twin.replace(os.sep, "/").lstrip("/")

    def step(self):
        return subprocess.run([sys.executable, "-X", "utf8", os.path.join(ROOMS, "roombuild", "step.py"), "inputs", "room.json", self.url],
                              cwd=self.work, capture_output=True, text=True)

    def test_fetches_and_checks_every_file(self):
        r = self.step()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(r.stdout.count("ok "), 3)
        for name in ("manifest.json", "dollhouse.glb", "pano8k/scan_000_8192.webp", "pano8k/scan_001_8192.webp"):
            self.assertTrue(os.path.exists(os.path.join(self.work, "data", name)), name)
        self.assertFalse(os.path.exists(os.path.join(self.work, "data", "pano8k", "scan_002_8192.webp")))

    def test_refuses_a_file_that_is_not_the_manifests(self):
        os.makedirs(os.path.join(self.work, "data", "pano8k"))
        with open(os.path.join(self.work, "data", "pano8k", "scan_001_8192.webp"), "wb") as f:
            f.write(b"something else")
        r = self.step()
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("HASH MISMATCH tiles/scan_001/equirect_8192.webp", r.stdout)


class ReliefMesh(unittest.TestCase):
    """The old relief-mesh.mjs and relief-mesh-room.mjs on the same synthetic depth maps."""

    @classmethod
    def setUpClass(cls):
        if not node_ready():
            raise unittest.SkipTest(f"no meshoptimizer under {NODE_ROOT}")
        cls.work = os.path.join(T1, "mesh")
        shutil.rmtree(cls.work, ignore_errors=True)
        os.makedirs(os.path.join(cls.work, "relief"))
        os.makedirs(os.path.join(cls.work, "proj"))
        os.makedirs(os.path.join(cls.work, "shim"))
        shutil.copyfile(legacy.survey_path("relief-mesh.mjs"), os.path.join(cls.work, "shim", "relief-mesh.mjs"))
        with open(os.path.join(cls.work, "shim", "modules.mjs"), "w", encoding="utf-8", newline="\n") as f:
            f.write('import { createRequire } from "node:module";\nimport { join } from "node:path";\nimport { pathToFileURL } from "node:url";\n'
                    'const foundry = createRequire(pathToFileURL(join(process.env.SURVEYED_ROOMS_NODE_ROOT, "packages", "reconstruction-foundry", "package.json")));\n'
                    'export const meshoptimizer = () => import(pathToFileURL(foundry.resolve("meshoptimizer")).href);\n')
        rng = np.random.default_rng(8)
        for name, width in (("window", 420), ("end", 300), ("door", 420), ("fire", 300)):
            yy, xx = np.mgrid[0:700, 0:width]
            D = (0.05 * np.sin(xx / 13.0) * (yy % 97 < 60) + 0.002 * rng.normal(size=(700, width))).astype(np.float32)
            D[100:300, 50:120] = -0.6
            D.tofile(os.path.join(cls.work, "relief", f"{name}.f32"))
            with open(os.path.join(cls.work, "relief", f"{name}.json"), "w") as f:
                json.dump({"width": width, "height": 700, "ppm": 100.0, "top": 7.0, "length": width / 100}, f)
        cls.env = dict(os.environ, SURVEYED_ROOMS_NODE_ROOT=NODE_ROOT)

    def node(self, *args, check=True):
        return subprocess.run(["node", *args], cwd=self.work, env=self.env, capture_output=True, text=True, check=check)

    def test_walls_identical_to_relief_mesh(self):
        self.node(os.path.join(self.work, "shim", "relief-mesh.mjs"), "proj/old.bin")
        job = relief.walls_job(GH)
        job["out"] = "proj/new.bin"
        with open(os.path.join(self.work, "job.json"), "w") as f:
            json.dump(job, f)
        self.node(os.path.join(ROOMS, "relief-mesh-room.mjs"), "job.json")
        with open(os.path.join(self.work, "proj", "old.bin"), "rb") as f1, open(os.path.join(self.work, "proj", "new.bin"), "rb") as f2:
            a, b = f1.read(), f2.read()
        self.assertEqual(a, b)
        entries = ghr1.parse(b, known_ids={"window", "end", "door", "fireplace"})
        self.assertEqual([e["id"] for e in entries], ["window", "end", "door", "fireplace"])
        for e in entries:
            # Counter-clockwise seen from the room: the signed (u, v) area is the whole wall's.
            u0, u1, v0, v1 = e["ranges"][:4]
            self.assertAlmostEqual(ghr1.triangle_normals(e)[:, 2].sum() / 2 / ((u1 - u0) * (v1 - v0)), 1.0, places=3)

    def test_offset_entry_and_long_ids(self):
        job = dict(out="proj/offset.bin", error=0.005, entries=[dict(id="ceiling", file="relief/end", u0=-3.0, vRange=[0, 7.0], dRange=[-1, 0.9])])
        with open(os.path.join(self.work, "offset.json"), "w") as f:
            json.dump(job, f)
        self.node(os.path.join(ROOMS, "relief-mesh-room.mjs"), "offset.json")
        with open(os.path.join(self.work, "proj", "offset.bin"), "rb") as f:
            (entry,) = ghr1.parse(f.read())
        self.assertAlmostEqual(entry["ranges"][0], -3.0, places=6)
        self.assertAlmostEqual(entry["ranges"][1], 0.0, places=6)
        self.assertGreaterEqual(entry["positions"][:, 0].min(), -3.0 - 1e-6)
        job["entries"][0]["id"] = "fireplace-front-return"
        with open(os.path.join(self.work, "long.json"), "w") as f:
            json.dump(job, f)
        result = self.node(os.path.join(ROOMS, "relief-mesh-room.mjs"), "long.json", check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("1-12 ASCII", result.stderr)


if __name__ == "__main__":
    unittest.main()
