"""Per-room floor census of the staged SOG tiles: where the finest-level Gaussians' floor sits
against the manifest's floor (scene y = 0).

The viewer draws Gaussians, not the vendor mesh, so this is the datum that matters. Decodes each
tile exactly as Spark's spark-lib/src/sogs.rs does (means: 16-bit from means_l + means_u<<8,
min/max, then sign(m)*(exp|m|-1)), moves the centres into the scene frame with the manifest
transform (rotation [-pi/2, 0, 0] then position), and prints the densest 2 cm slab per room.

  python tools/xgrids-lcc2/scripts/sog-floor-census.py [--manifest <generated .ts>] [--root D:/claude/splats/trades-hall]

Measured 2026-09-04 (offsets above the manifest floor): grand-hall +0.55, reception-room +0.51,
north-gallery +0.61, south-gallery +0.47, deacon-conveners +0.07, saloon +0.05, lady-convenors +0.05,
robert-adam-room +0.01. Requires numpy and Pillow (WebP support).
"""
import io, json, math, os, sys, zipfile
import numpy as np
from PIL import Image


def load_img(z, name):
    return np.asarray(Image.open(io.BytesIO(z.read(name))).convert("RGBA"), dtype=np.uint8)

def decode_tile(path):
    z = zipfile.ZipFile(path)
    meta = json.loads(z.read("meta.json"))
    assert meta["version"] == 2, meta.get("version")
    n = int(meta["count"])
    ml = load_img(z, meta["means"]["files"][0]).reshape(-1, 4)[:n]
    mu = load_img(z, meta["means"]["files"][1]).reshape(-1, 4)[:n]
    mins = np.array(meta["means"]["mins"], dtype=np.float64)
    maxs = np.array(meta["means"]["maxs"], dtype=np.float64)
    v = (ml[:, :3].astype(np.uint32) | (mu[:, :3].astype(np.uint32) << 8)).astype(np.float64) / 65535.0
    m = mins + (maxs - mins) * v
    centers = np.sign(m) * (np.exp(np.abs(m)) - 1.0)
    sc_img = load_img(z, meta["scales"]["files"][0]).reshape(-1, 4)[:n]
    codebook = np.exp(np.array(meta["scales"]["codebook"], dtype=np.float64))
    scales = codebook[sc_img[:, :3]]
    q_img = load_img(z, meta["quats"]["files"][0]).reshape(-1, 4)[:n]
    lut = (np.arange(256, dtype=np.float64) / 255.0 - 0.5) * math.sqrt(2)
    r0, r1, r2 = lut[q_img[:, 0]], lut[q_img[:, 1]], lut[q_img[:, 2]]
    rr = np.sqrt(np.maximum(0.0, 1.0 - (r0 * r0 + r1 * r1 + r2 * r2)))
    order = q_img[:, 3].astype(np.int32) - 252
    qx = np.where(order == 0, r0, np.where(order == 1, rr, r1))
    qy = np.where(order <= 1, r1, np.where(order == 2, rr, r2))
    qz = np.where(order <= 2, r2, rr)
    qw = np.where(order == 0, rr, r0)
    quats = np.stack([qx, qy, qz, qw], axis=1)
    sh0 = load_img(z, meta["sh0"]["files"][0]).reshape(-1, 4)[:n]
    opacity = sh0[:, 3].astype(np.float64) / 255.0
    return centers, scales, quats, opacity, meta


def main() -> int:
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", default=os.path.join(os.path.dirname(__file__), "..", "..", "..", "packages", "web", "src", "data", "generated", "trades-hall-splat-bundles.ts"))
    parser.add_argument("--root", default="D:/claude/splats/trades-hall")
    parser.add_argument("--room", default=None)
    args = parser.parse_args()
    text = open(args.manifest, encoding="utf-8").read()
    decl = text.index("GeneratedRoomSplatBundle[] =")
    data = json.loads(text[text.index("[", decl + 30):text.rindex("]") + 1])
    rotate = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], dtype=float)   # three.js Euler (-pi/2, 0, 0)
    for room in data:
        slug = room["roomSlug"]
        if args.room and slug != args.room:
            continue
        position = np.array(room["transform"]["position"], dtype=float)
        finest = room["finestLevel"]
        heights = []
        for tile in room["tiles"]:
            if tile["lodLevel"] != finest or tile["isEnvironment"]:
                continue
            path = os.path.join(args.root, slug, tile["file"])
            if not os.path.exists(path):
                continue
            decoded = decode_tile(path)
            means = decoded["means"] if isinstance(decoded, dict) else decoded[0]
            scene = (rotate @ np.asarray(means, dtype=float).T).T + position
            heights.append(scene[:, 1])
        if not heights:
            print(f"{slug:24s} no finest tiles under {args.root}")
            continue
        y = np.concatenate(heights)
        counts, edges = np.histogram(y, bins=np.arange(-1.5, 3.0, 0.02))
        peak = int(np.argmax(counts))
        print(f"{slug:24s} finest {len(y):9d} centres | densest 2 cm slab at scene y = {edges[peak] + 0.01:+.2f} m (n={counts[peak]})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
