"""Proves grand-hall.room.json carries today's Grand Hall exactly.

1. Values: every Grand Hall constant that also stands in the web app's modules or in the survey's scripts, read from
   there and compared with the config's with == (exact doubles, no tolerance).
2. Diagnostics: what changes without the survey anchors or the explicit tile counts.

Usage: python -X utf8 -I prove-grand-hall.py [--repo <worktree>]
Reads only. Exit status 1 on any mismatch.
"""
import argparse
import ast
import builtins
import json
import math
import os
import re
import sys
import types

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import roomlib  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
SAFE_BUILTINS = {name: getattr(builtins, name)
                 for name in ("dict", "int", "float", "round", "len", "range", "list", "tuple", "abs", "max", "min", "zip")}
NP_SHIM = types.SimpleNamespace(ceil=math.ceil, sqrt=math.sqrt, radians=math.radians, tan=math.tan, pi=math.pi)


def py_constants(path):
    """Top-level assignments of a survey script, each evaluated on its own with only plain
    builtins (no open, no imports): the ones that build arrays or read files fail and are
    skipped; the constants survive."""
    with open(path, encoding="utf-8") as f:
        tree = ast.parse(f.read(), path)
    ns = {"__builtins__": SAFE_BUILTINS, "np": NP_SHIM, "sys": types.SimpleNamespace(argv=["prove"])}
    for node in tree.body:
        if isinstance(node, ast.Assign):
            try:
                exec(compile(ast.Module([node], []), path, "exec"), ns)  # noqa: S102 - the repo's own constants
            except Exception:  # noqa: BLE001 - array and file statements are expected to fail
                pass
    return ns


def text(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def ts_number(src, name):
    m = re.search(rf"\b{re.escape(name)}\s*[:=]\s*(-?[0-9.]+)", src)
    if m is None:
        raise KeyError(name)
    return float(m.group(1))


class Ledger:
    def __init__(self):
        self.rows = []

    def same(self, label, source, config):
        ok = self._equal(source, config)
        self.rows.append((ok, label, source, config))
        return ok

    @staticmethod
    def _equal(a, b):
        if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
            return len(a) == len(b) and all(Ledger._equal(x, y) for x, y in zip(a, b))
        if isinstance(a, dict) and isinstance(b, dict):
            return a.keys() == b.keys() and all(Ledger._equal(a[k], b[k]) for k in a)
        return a == b

    def print(self):
        for ok, label, source, config in self.rows:
            s = source if isinstance(source, str) else json.dumps(source)
            c = config if isinstance(config, str) else json.dumps(config)
            detail = s if ok else f"source {s} | config {c}"
            print(f"  {'ok  ' if ok else 'DIFF'} {label:<62} {detail[:120]}")
        bad = sum(1 for r in self.rows if not r[0])
        print(f"  {len(self.rows)} comparisons, {bad} differ")
        return bad == 0


def prove_values(room, repo):
    print("Values (exact ==)")
    led = Ledger()
    gh = os.path.join(repo, "tools", "grand-hall-survey")
    web = os.path.join(repo, "packages", "web", "src", "components", "grand-hall")
    wmap = roomlib.wall_map(room)
    openings = {o["id"]: o for o in room["openings"]}
    t = room["transform"]
    seg = {s["id"]: s for s in room["walls"]["segments"]}
    proj = room["survey"]["projection"]
    atlas = room["survey"]["atlas"]
    dome = room["ceiling"]["domes"][0]
    lattice = room["ceiling"]["lattice"]

    # --- hall-spec.ts -------------------------------------------------------
    spec = text(os.path.join(web, "hall-spec.ts"))
    L, W, Hh = ts_number(spec, "HALL_LENGTH"), ts_number(spec, "HALL_WIDTH"), ts_number(spec, "HALL_HEIGHT")
    hl, hw = L / 2, W / 2
    m = re.search(r"centre: \[(-?[0-9.]+), (-?[0-9.]+)\] as const,\s*/\*\*[^*]*\*/\s*floor: (-?[0-9.]+)", spec)
    centre, floor = [float(m.group(1)), float(m.group(2))], float(m.group(3))
    led.same("hall-spec HALL_SURVEY.centre", centre, t["centre"])
    led.same("hall-spec HALL_SURVEY.floor", floor, t["floorZ"])
    X, Y, Z = 17.83, -10.0, 3.0
    led.same("hall-spec fromSurvey(X, Y, Z) = config transform", [centre[0] - X, Z - floor, Y - centre[1]],
             list(roomlib.to_planner(room, X, Y, Z)))
    env = {"HALL_LENGTH": L, "HALL_WIDTH": W, "HALL_HALF_LENGTH": hl, "HALL_HALF_WIDTH": hw}
    walls_re = r'\{ id: "(\w+)", length: (HALL_\w+), origin: \[([^\]]+)\], tangent: \[([^\]]+)\], normal: \[([^\]]+)\] \}'
    for wall in re.finditer(walls_re, spec):
        wid = wall.group(1)
        w = wmap[wid]

        def vec(s):
            out = []
            for part in s.split(","):
                part = part.strip()
                sign = -1 if part.startswith("-") else 1
                out.append(sign * env[part.lstrip("-")] if part.lstrip("-") in env else float(part))
            return out
        origin, tangent, normal = vec(wall.group(3)), vec(wall.group(4)), vec(wall.group(5))
        led.same(f"hall-spec HALL_WALLS {wid}: length", env[wall.group(2)], w["length"])
        led.same(f"hall-spec HALL_WALLS {wid}: origin, tangent, normal (x, z)",
                 [origin[0], origin[2], tangent[0], tangent[2], normal[0], normal[2]],
                 [w["origin"][0], w["origin"][1], w["u"][0], w["u"][1], w["normal"][0], w["normal"][1]])
        led.same(f"hall-spec HALL_WALLS {wid}: height = HALL_HEIGHT", Hh, seg[wid]["height"])
    led.same("hall-spec HALL_WALLS count", len(re.findall(walls_re, spec)), len(room["walls"]["segments"]))
    led.same("hall-spec HALL_HEIGHT = ceiling.height", Hh, room["ceiling"]["height"])
    block = re.search(r"HALL_ELEVATION = \{(.*?)\} as const", spec, re.S).group(1)
    elev = room["walls"]["elevation"]
    found = re.findall(r"(\w+): (-?[0-9.]+|HALL_HEIGHT)", block)
    for name, value in found:
        led.same(f"hall-spec HALL_ELEVATION.{name}", Hh if value == "HALL_HEIGHT" else float(value),
                 elev["levels"].get(name, elev["offsets"].get(name)))
    led.same("hall-spec HALL_ELEVATION count", len(found), len(elev["levels"]) + len(elev["offsets"]))
    window_u = lambda x: hl + centre[0] - x      # noqa: E731 - hall-spec windowU, same order of operations
    door_u = lambda x: hl - centre[0] + x        # noqa: E731 - hall-spec doorU
    kinds = {"arched-window": ["window", "semicircular"], "window": ["window", "square"], "door": ["door", "square"]}
    open_re = (r'\{ id: "([\w-]+)", kind: "([\w-]+)", wall: "(\w+)", centre: (windowU|doorU)\((-?[0-9.]+)\), '
               r"width: ([0-9.]+), sill: ([0-9.]+), head: ([0-9.]+) \}")
    for o in re.finditer(open_re, spec):
        oid, kind, wall, fn, x = o.group(1), o.group(2), o.group(3), o.group(4), float(o.group(5))
        c = openings[oid]
        led.same(f"hall-spec HALL_OPENINGS {oid}: centre = {fn}({x})", window_u(x) if fn == "windowU" else door_u(x),
                 roomlib.opening_centre(room, c, wmap))
        led.same(f"hall-spec HALL_OPENINGS {oid}: kind, wall, width, sill, head",
                 kinds[kind] + [wall, float(o.group(6)), float(o.group(7)), float(o.group(8))],
                 [c["kind"], c["headShape"], c["wall"], c["width"], c["sill"], c["head"]])
    led.same("hall-spec HALL_OPENINGS count", len(re.findall(open_re, spec)), len(room["openings"]))
    for const, target in (("HALL_DOME", dome), ("HALL_COFFERS", lattice)):
        block = re.search(rf"{const} = \{{(.*?)\}} as const", spec, re.S).group(1)
        for name, value in re.findall(r"(\w+): (-?[0-9.]+)", block):
            led.same(f"hall-spec {const}.{name}", float(value), target.get(name))
    rose = {"ROSE_X": 6.5 * lattice["pitch"], "ROSE_Z": 3 * lattice["rowPitch"]}
    fittings = {f["id"]: f for f in room["fittings"]}
    ch_re = (r'\{ id: "([\w-]+)", style: "([\w-]+)", position: \[([^\]]+)\], suspension: ([\w.]+), '
             r"bottom: ([0-9.]+), radius: ([0-9.]+), glowRadius: ([0-9.]+) \}")
    for c in re.finditer(ch_re, spec):
        f = fittings[c.group(1)]
        pos = []
        for part in c.group(3).split(","):
            part = part.strip()
            sign = -1 if part.startswith("-") else 1
            pos.append(sign * rose[part.lstrip("-")] if part.lstrip("-") in rose else float(part))
        susp = {"HALL_DOME.plateHeight": dome["plateHeight"], "HALL_HEIGHT": Hh}[c.group(4)]
        led.same(f"hall-spec HALL_CHANDELIERS {c.group(1)}: position", pos, f["position"])
        if "latticeCell" in f:
            led.same(f"  lattice cell of {c.group(1)}", pos[0::2], [f["latticeCell"][0] * lattice["pitch"], f["latticeCell"][1] * lattice["rowPitch"]])
        led.same(f"hall-spec HALL_CHANDELIERS {c.group(1)}: style, suspension, bottom, radius, glow",
                 [c.group(2), susp, float(c.group(5)), float(c.group(6)), float(c.group(7))],
                 [f["style"], f["suspension"], f["lowest"], f["radius"], f["glowRadius"]])
    led.same("hall-spec HALL_CHANDELIERS count", len(re.findall(ch_re, spec)), len(room["fittings"]))

    # --- projection ---------------------------------------------------------
    pj = py_constants(os.path.join(gh, "project.py"))
    pj_text = text(os.path.join(gh, "project.py"))
    led.same("project.py CHANDELIERS = occluders (centre, radius, Z span)",
             [[list(c), r, list(z)] for c, r, z in pj["CHANDELIERS"]],
             [[o["centreE57"], o["radius"], o["zE57"]] for o in room["occluders"]])
    m = re.search(r"def project\(points, normals, station_list=None, lod=8192, cos_min=([0-9.]+), p_cos=([0-9.]+), "
                  r"q_dist=([0-9.]+), max_dist=([0-9.]+)", pj_text)
    defaults = [float(g) for g in m.groups()]
    for surface in ("walls", "ceiling", "dome", "floor"):
        p = proj[surface]
        led.same(f"project.py default max_dist used by {surface}", defaults[3], p["maxDist"])
    led.same("project.py default cos_min, p_cos, q_dist = walls", defaults[:3], [proj["walls"]["cosMin"], proj["walls"]["pCos"], proj["walls"]["qDist"]])
    for surface in ("ceiling", "dome"):
        led.same(f"project.py default p_cos, q_dist = {surface}", defaults[1:3], [proj[surface]["pCos"], proj[surface]["qDist"]])
    max_index = int(re.search(r"def stations\(max_index=(\d+)\)", pj_text).group(1))
    sweeps = list(py_constants(os.path.join(gh, "fetch_inputs.py"))["GRAND_HALL_SWEEPS"])
    station_numbers = [int(s["id"][5:]) for s in room["stations"]]
    led.same("project.py stations(max_index)", max_index, max(station_numbers))
    led.same("fetch_inputs.py GRAND_HALL_SWEEPS = stations", sweeps, station_numbers)
    led.same("fetch_inputs.py panorama path and size", "equirect_8192.webp" in text(os.path.join(gh, "fetch_inputs.py")),
             room["source"]["panoramas"]["path"].endswith("equirect_8192.webp") and room["source"]["panoramas"]["size"] == 8192)

    # --- the web modules beside hall-spec.ts --------------------------------
    site = room["site"]
    st = text(os.path.join(web, "hall-site.ts"))
    led.same("hall-site.ts observer, window bearing, pavement",
             [float(re.search(r"latitude: (-?[0-9.]+)", st).group(1)), float(re.search(r"longitude: (-?[0-9.]+)", st).group(1)),
              ts_number(st, "HALL_WINDOW_BEARING"), ts_number(st, "HALL_PAVEMENT_Y")],
             [site["observer"]["latitude"], site["observer"]["longitude"], site["minusZBearingTrue"], site["pavementY"]])
    # No longer compared, because master's web model no longer holds the number: reveal.sunLimitDeg
    # (hall-sun-times.ts now works each window's limit out, windowRevealLimit) and the main door
    # recess's leafPlane and opening (hall-walls.ts no longer has DOOR_RECESS, LEAF_PLANE,
    # MODELLED_DOOR). The survey build reads neither.
    depth = float(re.search(r"REVEAL_DEPTH=([0-9.]+)", text(os.path.join(gh, "skyline", "final.py"))).group(1))
    led.same("skyline/final.py REVEAL_DEPTH = each window's reveal depth", [depth] * 5,
             [o["reveal"]["depth"] for o in room["openings"] if o["kind"] == "window"])
    led.same("hall-spec.ts HALL_WALL_THICKNESS.window = window wall thickness",
             float(re.search(r"HALL_WALL_THICKNESS\b.*?\bwindow: \{\s*thickness: ([0-9.]+)", spec, re.S).group(1)), seg["window"]["thickness"])
    sk = text(os.path.join(gh, "skyline", "skyline.py"))
    led.same("skyline.py Z_OUT = window face - thickness (to 1 um)", float(re.search(r"Z_OUT = (-?[0-9.]+)", sk).group(1)),
             round(wmap["window"]["origin"][1] - seg["window"]["thickness"], 6))
    led.same("skyline.py PZN grid bearing, GRID_MINUS_TRUE",
             [float(re.search(r"PZN = ub\(([0-9.]+)\)", sk).group(1)), float(re.search(r"GRID_MINUS_TRUE = ([0-9.]+)", sk).group(1))],
             [site["minusZBearingGrid"], site["gridMinusTrueDeg"]])
    led.same("hall-site.ts HALL_WINDOW_BEARING = grid - convergence, to 0.1 deg", ts_number(st, "HALL_WINDOW_BEARING"),
             round(site["minusZBearingGrid"] - site["gridMinusTrueDeg"], 1))
    fl = text(os.path.join(web, "hall-floor.ts"))
    led.same("hall-floor.ts FLOOR_BOARD_WIDTH, FLOOR_SEAM", [ts_number(fl, "FLOOR_BOARD_WIDTH"), ts_number(fl, "FLOOR_SEAM")],
             [room["floor"]["boardWidth"], room["floor"]["seam"]])
    at = text(os.path.join(web, "hall-atlas.ts"))
    led.same("hall-atlas.ts WALL_ATLAS_SIZE, V_MIN, V_MAX",
             [ts_number(at, "WALL_ATLAS_SIZE"), ts_number(at, "WALL_ATLAS_V_MIN"), ts_number(at, "WALL_ATLAS_V_MAX")],
             [atlas["size"]] + atlas["vRange"])
    ppm = "WALL_ATLAS_PPM = (WALL_ATLAS_SIZE / 2) / (HALL_HALF_WIDTH * 2);" in at and (ts_number(at, "WALL_ATLAS_SIZE") / 2) / (hw * 2)
    led.same("hall-atlas.ts WALL_ATLAS_PPM", ppm, atlas["ppm"]["pixels"] / atlas["ppm"]["span"])
    half = {"0": 0, "WALL_ATLAS_SIZE / 2": atlas["size"] // 2}
    row = {"0": 0, "WALL_ATLAS_ROW": 1, "WALL_ATLAS_ROW * 2": 2}
    led.same("hall-atlas.ts WALL_ATLAS_ORIGIN = placement (column, row)",
             {w: [half.get(x), row.get(y)] for w, x, y in re.findall(r"^  (\w+): \[([^,\]]+), ([^\]]+)\],$", at, re.M)},
             {p["wall"]: [p["column"], p["row"]] for p in atlas["placement"]})
    ph = text(os.path.join(web, "hall-survey-files.ts"))
    led.same("hall-survey-files.ts HALL_PHOTO_BASE, HALL_SURVEY_REVISION",
             ["packages/web/public" + re.search(r'HALL_PHOTO_BASE = "([^"]+)"', ph).group(1), int(ts_number(ph, "HALL_SURVEY_REVISION"))],
             [room["survey"]["publish"]["folder"], room["survey"]["publish"]["revision"]])
    outputs = room["survey"]["outputs"]
    names = {kind: [f"{kind}-{full}.webp", f"{kind}-{small}.webp"]
             for kind, full, small in re.findall(r'hallSurveyUrl\(`(\w+)-\$\{full \? "(\d+)" : "(\d+)"\}\.webp`\)', ph)}
    led.same("hall-survey-files.ts names the walls, the ceiling, the dome and the relief",
             {**names, "relief": re.search(r'WALL_RELIEF_URL = hallSurveyUrl\("([^"]+)"\)', ph).group(1)},
             {"walls": [o["file"] for o in outputs["walls"]], "ceiling": [o["file"] for o in outputs["ceiling"]],
              "dome": [o["file"] for o in outputs["domes"]["dome"]], "relief": outputs["relief"]})
    led.same("survey.outputs.manifest: no survey.json in the Grand Hall's folder", None, outputs.get("manifest"))

    # --- the walls' best view: the canvases, the detail tiles, the patches --------------------
    cv = py_constants(os.path.join(gh, "canvasveil.py"))
    canvases = {}
    for e in room["edits"]:
        if e["type"] == "canvas":
            canvases.setdefault(wmap[e["wall"]]["name"], []).append([e["id"], e["u"] + e["v"], e.get("veil", True)])
    led.same("canvasveil.py CANVASES = canvas edits", {k: [[n, list(box), on] for n, box, on in v] for k, v in cv["CANVASES"].items()}, canvases)
    pd = py_constants(os.path.join(gh, "project-detail.py"))
    pk = py_constants(os.path.join(gh, "pack-detail.py"))
    detail = room["survey"]["detail"]
    for name, consts in (("project-detail.py", pd), ("pack-detail.py", pk)):
        led.same(f"{name} TEXEL, TILE, GUTTER", [consts["TEXEL"], consts["TILE"], consts["GUTTER"]], [detail["texel"], detail["tile"], detail["gutter"]])
    led.same("pack-detail.py QUALITY", pk["QUALITY"], detail["quality"])
    resolved = []
    for e in room["edits"]:
        if e["type"] == "patch":
            u0, u1 = (roomlib.resolve_u(room, r, openings, wmap) for r in e["u"])
            arg = roomlib.resolve_shift(room, e["by"], openings, wmap) if e["mode"] == "shift" else e["about"]
            resolved.append([wmap[e["wall"]]["name"], u0, u1, e["v"][0], e["v"][1], e["mode"], arg])
            if e["applies"] != ["photo", "relief"]:
                resolved[-1].append("applies differs")
    led.same("project-detail.py PATCHES = patch edits, resolved", [list(p) for p in pd["PATCHES"]], resolved)
    return led.print()


def diagnostics(room):
    print("Diagnostics")
    plain = json.loads(json.dumps(room))
    for s in plain["walls"]["segments"]:
        s["survey"].pop("anchorE57", None)
    base, moved = roomlib.wall_views(room), roomlib.wall_views(plain)
    shift = max(math.hypot(a["eye"][0] - b["eye"][0], a["eye"][1] - b["eye"][1]) for a, b in zip(base, moved))
    same = roomlib.wall_views_bytes(plain) == roomlib.wall_views_bytes(room)
    print(f"  without the survey anchors (views from the outline's corners): {'identical' if same else 'different'} bytes, "
          f"views move up to {shift * 1000:.1f} mm")
    ruled = json.loads(json.dumps(room))
    for s in ruled["walls"]["segments"]:
        s["survey"].pop("tiles", None)
    same = roomlib.wall_views_bytes(ruled) == roomlib.wall_views_bytes(room)
    print(f"  without explicit tile counts (ceil(length / {room['survey']['wallViews']['tileMaxLength']} m)): "
          f"{'identical' if same else 'different'} bytes")


def main():
    ap = argparse.ArgumentParser(description="Prove grand-hall.room.json against the Grand Hall's sources.")
    ap.add_argument("--repo", default=os.path.dirname(os.path.dirname(HERE)), help="the worktree (default: this file's)")
    ap.add_argument("--room", default=os.path.join(HERE, "grand-hall.room.json"))
    args = ap.parse_args()
    room = roomlib.load(args.room)
    ok = prove_values(room, args.repo)
    diagnostics(room)
    print("PROVED" if ok else "NOT PROVED")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
