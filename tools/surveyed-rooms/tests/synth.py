"""Synthetic survey inputs for the tests: a manifest, distance cubemaps and panoramas.

Conventions are project.py's and the measuring page's: cubemap faces as project.FACES with rows
from the bottom; equirectangular panoramas as project.sample_pano reads them.
"""
import json
import os

import numpy as np
from PIL import Image

FACES = [((1, 0, 0), (0, 0, 1)), ((-1, 0, 0), (0, 0, 1)), ((0, 1, 0), (0, 0, 1)),
         ((0, -1, 0), (0, 0, 1)), ((0, 0, 1), (0, 1, 0)), ((0, 0, -1), (0, 1, 0))]
# The Grand Hall's interior box in E57 (hall-spec.ts faces; floor and ceiling).
GH_BOX = (-1.7725, 19.3625, -10.258, 0.332, 0.045, 6.745)
# Five stations in the hall and one outside it (the Saloon), which the build must drop.
GH_STATIONS = [
    dict(id="scan_000", t=[0.5, -5.0, 1.5], gain=1.0),
    dict(id="scan_001", t=[8.8, -5.0, 1.55], gain=1.1),
    dict(id="scan_002", t=[17.0, -2.0, 1.5], gain=0.95),
    dict(id="scan_003", t=[5.0, -7.5, 1.6], gain=1.05),
    dict(id="scan_004", t=[12.0, -3.0, 1.45], gain=0.9),
    dict(id="scan_049", t=[-6.0, 7.0, 1.5], gain=1.0),
]


def _basis(d, up):
    z = -np.array(d, float)
    x = np.cross(np.array(up, float), z)
    x /= np.linalg.norm(x)
    y = np.cross(z, x)
    return x, y, z


def cube_directions(size):
    """(6, size, size, 3) unit directions of every cubemap texel centre (rows from the bottom),
    as project.depth_lookup indexes them."""
    n = (np.arange(size) + 0.5) / size * 2 - 1
    NY, NX = np.meshgrid(n, n, indexing="ij")
    out = np.empty((6, size, size, 3))
    for f, (d, up) in enumerate(FACES):
        x, y, z = _basis(d, up)
        v = NX[..., None] * x + NY[..., None] * y - z
        out[f] = v / np.linalg.norm(v, axis=-1, keepdims=True)
    return out


def pano_directions(W, H):
    """(H, W, 3) unit directions of every equirectangular texel centre (project.sample_pano)."""
    az = (np.arange(W) + 0.5) / W * 2 * np.pi
    el = np.pi / 2 - (np.arange(H) + 0.5) / H * np.pi
    AZ, EL = np.meshgrid(az, el)
    return np.stack([np.cos(EL) * np.cos(AZ), np.cos(EL) * np.sin(AZ), np.sin(EL)], -1)


def box_distance(origin, dirs, box):
    """Distance from origin (inside the box) to its walls along unit dirs (..., 3)."""
    x0, x1, y0, y1, z0, z1 = box
    lo, hi = np.array([x0, y0, z0]), np.array([x1, y1, z1])
    o = np.asarray(origin, float)
    with np.errstate(divide="ignore", invalid="ignore"):
        t_hi = (hi - o) / dirs
        t_lo = (lo - o) / dirs
    t = np.where(dirs > 0, t_hi, np.where(dirs < 0, t_lo, np.inf))
    return t.min(axis=-1)


def write_manifest(data, stations, wb=(1.01, 1, 1.03)):
    nodes = [dict(id=s["id"], index=int(s["id"][5:]), pose=dict(t=list(s["t"])), exposure=dict(gain=s["gain"], wb=list(wb)))
             for s in stations]
    os.makedirs(data, exist_ok=True)
    with open(os.path.join(data, "manifest.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(dict(nodes=nodes, mesh=dict(path="mesh/dollhouse.glb"), contentHashes={}), f, indent=1)


def write_depth_maps(data, stations, size, distance):
    """distance(origin, dirs) -> distances; one data/depth1024/<id>.f32 per station."""
    dirs = cube_directions(size)
    os.makedirs(os.path.join(data, "depth1024"), exist_ok=True)
    for s in stations:
        D = distance(np.asarray(s["t"], float), dirs).astype(np.float32)
        D.tofile(os.path.join(data, "depth1024", f"{s['id']}.f32"))


def srgb8(linear):
    c = np.clip(linear, 0, 1)
    s = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)
    return np.clip(np.round(s * 255), 0, 255).astype(np.uint8)


def write_panoramas(data, stations, W, H, colour):
    """colour(station, dirs) -> linear RGB (H, W, 3); saved as lossless WebP, divided by the
    station's gain so that project()'s exposure correction gives the scene's colour back."""
    dirs = pano_directions(W, H)
    os.makedirs(os.path.join(data, "pano8k"), exist_ok=True)
    for s in stations:
        rgb = colour(s, dirs) / (s["gain"] * np.array([1.01, 1.0, 1.03]))
        Image.fromarray(srgb8(rgb)).save(os.path.join(data, "pano8k", f"{s['id']}_8192.webp"), lossless=True)


def gh_sky(s, dirs):
    """A panorama of no scene (only the code paths matter): smooth light with
    a grain of its own per station, so that blocks have texture to rank, sweep and level."""
    az = np.arctan2(dirs[..., 1], dirs[..., 0])
    el = np.arcsin(np.clip(dirs[..., 2], -1, 1))
    k = int(s["id"][5:])
    smooth = np.stack([0.35 + 0.2 * np.sin(3 * az + k), 0.3 + 0.15 * np.cos(2 * el), 0.25 + 0.1 * np.sin(az + el)], -1)
    grain = np.random.default_rng(20261113 + k).random(az.shape) - 0.5
    return smooth * (1 + (0.5 - 0.06 * (k % 5)) * grain[..., None])


def write_gh_inputs(data, depth_size=64, pano=(2048, 1024)):
    write_manifest(data, GH_STATIONS)
    write_depth_maps(data, GH_STATIONS, depth_size, lambda o, d: box_distance(o, d, GH_BOX))
    write_panoramas(data, GH_STATIONS, *pano, gh_sky)
