"""A room config as the survey build reads it: walls, tiles, stations, occluders, edits, and the
gates that open code paths the Grand Hall never used.

Every room fact the build needs comes from here. Method constants (tolerances, fill passes,
encodings) stay in the step modules, as in tools/grand-hall-survey.
"""
import hashlib
import json
import os

import numpy as np

import roomlib

# Gates: code paths the Grand Hall never opens. For grand-hall.room.json the ledger is empty.
GATES = {
    "B4": "wall not axis-aligned in E57: depth by dot product, fins moved along the normal",
    "B5": "wall shorter than 2 x 0.55 m: no corner fin search",
    "B6": "reflex corner: no fin search at that end",
    "B7": "method revision 2: corner statistics ignore openings",
    "B8": "wall shorter than 2.0 m: corner intrusions take reference 0",
    "B9": "reflex corner: no intrusion clearing at that end",
    "B10": "glazing other than clear: glass mask from the measured outline and planes; every detail tile kept",
    "B11": "segmental head in the clear colour test",
    "B14": "no atlas placement: strips packed on shelves",
    "B16": "ceiling relief from the view up at the ceiling",
    "B17": "floor refills skipped: no refill.shift",
    "B18": "outline not a rectangle: floor texels outside it masked",
    "B19": "boards run along z: refills roll along rows",
    "B29": "a rectangle of the floor's photograph taken from the same floor a stated way off",
    "B20": "patch copied from another wall (the atlas and the detail tiles)",
    "B23": "elevation tiles narrower than the wall's rounded length: the wall ends at its tiles' last column",
    "B24": "stray texels allowed: a covered texel the renderer placed off its own centre is left out of its tile",
    "B25": "occluder margin: a station's view of a wall texel is left out within that margin of an occluder's outline",
    "B26": "the wall behind what stood before it: a region's texels are moved back to the wall before the labels are chosen",
    "B28": "a thing cut from the scan's mesh and published beside the survey (the things step)",
    "B21": "test-only depth-map size (SURVEYED_ROOMS_TEST_DEPTH_SIZE)",
    "B22": "node modules from another checkout (SURVEYED_ROOMS_NODE_ROOT): its meshoptimizer meshes the relief",
}
NODE_ENV = "SURVEYED_ROOMS_NODE_ROOT"
FIN_REF_END = 0.55          # fix-corners.py REF[1]: a wall needs 2 x this for its fin search
INTRUSION_REACH = 2.0       # wall-depth.py: a wall shorter than this has no clean "beyond" band
GEOMETRIC_GLAZING = ("stained-backlit", "frosted-lower", "sheer")
SUPPORTED_DOME_PROFILES = ("cap-on-elliptic-band",)


class BuildRefused(Exception):
    """The config asks for something this stage of the build cannot do."""


def _to_e57_np(k):
    """Planner (x, z) -> E57 offsets (dX, dY) on arrays: roomlib's quarter-turn table."""
    return {
        0: lambda x, z: (x, -z),
        1: lambda x, z: (-z, -x),
        2: lambda x, z: (-x, z),
        3: lambda x, z: (z, x),
    }[k]


class Room:
    def __init__(self, path, work=None):
        with open(path, "rb") as f:
            # LF whatever the checkout's line endings, so configSha256 names the content, not the
            # platform (a CRLF only ever ends a line in JSON text).
            self.raw = f.read().replace(b"\r\n", b"\n")
        self.path = os.path.abspath(path)
        self.sha256 = hashlib.sha256(self.raw).hexdigest()
        self.cfg = json.loads(self.raw.decode("utf-8"))
        self.work = os.path.abspath(work) if work else os.getcwd()
        cfg = self.cfg
        self.survey = cfg["survey"]
        self.revision = self.survey.get("methodRevision", 1)
        self.turns = cfg["transform"]["quarterTurns"]
        self.walls = roomlib.walls(cfg)
        self.wmap = {w["id"]: w for w in self.walls}
        self.by_name = {w["name"]: w for w in self.walls}
        self.openings = {o["id"]: o for o in cfg["openings"]}
        self.convex = roomlib.corner_convex(cfg)
        wv = self.survey["wallViews"]
        order = wv.get("order") or [s["id"] for s in cfg["walls"]["segments"]]
        self.order = [self.wmap[i] for i in order if self.wmap[i]["segment"]["kind"] != "open"]
        self.lod = cfg["source"]["panoramas"]["size"]
        self._views = None
        self._stations = None
        self._columns = None

    # --- geometry -------------------------------------------------------------------------
    def to_e57_np(self, x, z):
        return _to_e57_np(self.turns)(x, z)

    def bbox(self):
        return roomlib.bounding_box(self.cfg)

    def is_rectangle(self):
        v = self.cfg["walls"]["vertices"]
        if len(v) != 4:
            return False
        xs, zs = {p[0] for p in v}, {p[1] for p in v}
        return len(xs) == 2 and len(zs) == 2

    def ends_reflex(self, w):
        """(left, right): whether the wall's u = 0 end (vertex i + 1) and u = length end
        (vertex i) are reflex corners."""
        i, n = w["index"], len(self.convex)
        return (not self.convex[(i + 1) % n], not self.convex[i])

    def aligned(self, w):
        """(axis, plane, sign) for a wall whose E57 normal is an axis, else None. plane and sign
        are Python floats, as fix-corners.py's PLANES are (numpy keeps float32 arithmetic)."""
        nX, nY = w["normalE57"]
        if abs(nX) == 1.0 and nY == 0:
            axis = 0
        elif abs(nY) == 1.0 and nX == 0:
            axis = 1
        else:
            return None
        return axis, float(w["cornerE57"][axis]), float(w["normalE57"][axis])

    def depth(self, w, P):
        """Depth in front of (+) the wall's face at positions P (..., >= 3), as the old scripts
        compute it: (P[..., axis] - plane) * sign for an axis-aligned wall."""
        a = self.aligned(w)
        if a is not None:
            axis, plane, sign = a
            return (P[..., axis] - plane) * sign
        cX, cY = w["cornerE57"]
        nX, nY = w["normalE57"]
        return (P[..., 0] - cX) * nX + (P[..., 1] - cY) * nY

    def normal3(self, w):
        """The wall's inward normal as a (1, 3) float array, with no -0.0."""
        nX, nY = w["normalE57"]
        return np.array([[nX + 0.0, nY + 0.0, 0.0]])

    def tile_columns(self, w):
        """Texel columns of a wall's elevation: its tiles' widths added up (each tile's width is
        rounded on its own, so the sum can fall short of the wall's rounded length)."""
        if self._columns is None:
            self._columns = {}
            for v in roomlib.wall_views(self.cfg):
                self._columns[v["wall"]] = self._columns.get(v["wall"], 0) + v["pixels"][0]
        return self._columns[w["name"]]

    def rounded_columns(self, w):
        """A wall's length in elevation texels as the Grand Hall's scripts count it: int(round(length x ppm))."""
        return int(round(w["length"] * float(self.survey["wallViews"]["ppm"])))

    def narrow_walls(self):
        """{survey name: tile columns} of the walls whose tiles are narrower than their rounded length (gate B23)."""
        return {w["name"]: self.tile_columns(w) for w in self.order if self.tile_columns(w) < self.rounded_columns(w)}

    def stray_texels(self):
        """The most covered texels of one elevation tile that may lie off their own centres and are
        then left out of the tile (survey.wallViews.strayTexels, gate B24); 0 when the config allows
        none, as the Grand Hall's."""
        return int(self.survey["wallViews"].get("strayTexels", 0))

    def occluder_margin(self):
        """How far beyond the mesh's outline of an occluder a station's view of a wall is not trusted, in
        metres at the occluder (survey.projection.walls.occluderMargin, gate B25); 0.0 when the config
        gives none, as the Grand Hall's."""
        return float(self.survey.get("projection", {}).get("walls", {}).get("occluderMargin", 0.0))

    def wall_frames(self):
        """bestview.WALLS for this room, by survey name: where each wall's elevation starts (the
        views' anchor), its u axis and its inward normal in the E57 plan (no -0.0), its length."""
        out = {}
        for w in self.order:
            (aX, aY), (uX, uY), (nX, nY) = w["anchorE57"], w["uE57"], w["normalE57"]
            out[w["name"]] = dict(start=(aX + 0.0, aY + 0.0), u=(uX + 0.0, uY + 0.0), n=(nX + 0.0, nY + 0.0), length=w["length"])
        return out

    def canvases(self):
        """canvasveil.CANVASES for this room: the `canvas` edits by wall (survey name), in config
        order, each (id, (u0, u1, v0, v1), whether the veil is taken off)."""
        out = {}
        for e in self.cfg["edits"]:
            if e["type"] == "canvas":
                box = (e["u"][0], e["u"][1], e["v"][0], e["v"][1])
                out.setdefault(self.wmap[e["wall"]]["name"], []).append((e["id"], box, bool(e.get("veil", True))))
        return out

    # --- survey files ------------------------------------------------------------------------
    def views(self):
        if self._views is None:
            with open(os.path.join(self.work, "views", "views-walls.json"), encoding="utf-8") as f:
                self._views = json.load(f)
        return self._views

    def tiles(self, w):
        """The wall's elevation tiles in the views file's order."""
        return [v for v in self.views() if v["wall"] == w["name"]]

    def ceiling_view(self):
        with open(os.path.join(self.work, "views", "views-ceiling.json"), encoding="utf-8") as f:
            return json.load(f)[0]

    def station_ids(self):
        return [s["id"] for s in self.cfg["stations"]]

    def stations(self, manifest_path=None):
        """The room's stations as project.stations() builds them, in the manifest's order
        (data/manifest.json in the work directory unless a manifest is named)."""
        if manifest_path is not None:
            self._stations = None
        if self._stations is None:
            with open(manifest_path or os.path.join(self.work, "data", "manifest.json"), encoding="utf-8") as f:
                m = json.load(f)
            wanted = set(self.station_ids())
            out = []
            for n in m["nodes"]:
                if n["id"] in wanted:
                    g = n["exposure"]["gain"]
                    wb = n["exposure"]["wb"]
                    out.append(dict(id=n["id"], t=np.array(n["pose"]["t"], float), gain=np.array([g * wb[0], g * wb[1], g * wb[2]])))
            self._stations = out
        return self._stations

    def occluder_tuples(self):
        return [((o["centreE57"][0], o["centreE57"][1]), o["radius"], (o["zE57"][0], o["zE57"][1])) for o in self.cfg["occluders"]]

    def projection(self, surface):
        """project()'s keyword arguments for a surface."""
        p = self.survey["projection"][surface]
        kw = dict(lod=self.lod)
        for key, arg in (("cosMin", "cos_min"), ("pCos", "p_cos"), ("qDist", "q_dist"), ("maxDist", "max_dist"),
                         ("nadir", "nadir"), ("glare", "glare")):
            if key in p:
                kw[arg] = p[key]
        return kw

    # --- openings and edits --------------------------------------------------------------------
    def openings_on(self, w):
        return [o for o in self.cfg["openings"] if o["wall"] == w["id"]]

    def opening_centre(self, o):
        return roomlib.opening_centre(self.cfg, o, self.wmap)

    def patches(self, applies):
        """Patch edits that apply to `applies` ('photo' or 'relief'), resolved, in config order:
        (wall, u0, u1, v0, v1, mode, arg) with arg = shift, mirror axis, or for a copy
        (source wall, source u0, mirror)."""
        out = []
        for e in self.cfg["edits"]:
            if e["type"] != "patch" or applies not in e["applies"]:
                continue
            u0, u1 = (roomlib.resolve_u(self.cfg, r, self.openings, self.wmap) for r in e["u"])
            if e["mode"] == "shift":
                arg = roomlib.resolve_shift(self.cfg, e["by"], self.openings, self.wmap)
            elif e["mode"] == "mirror":
                arg = e["about"]
            else:
                src = e["from"]
                arg = (self.wmap[src["wall"]], src["u"], bool(src.get("mirror", False)))
            out.append((self.wmap[e["wall"]], u0, u1, e["v"][0], e["v"][1], e["mode"], arg))
        return out

    def recesses(self, applies):
        out = []
        for e in self.cfg["edits"]:
            if e["type"] == "recess" and applies in e["applies"]:
                u0, u1 = (roomlib.resolve_u(self.cfg, r, self.openings, self.wmap) for r in e["u"])
                out.append((self.wmap[e["wall"]], u0, u1, e["v"][0], e["v"][1], e["depth"]))
        return out

    def behinds(self):
        """`behind` edits, resolved, in config order (gate B26): (wall, u0, u1, v0, v1, like, depth). What
        the elevation shows in the rectangle stood before the wall when it was scanned (an open door's
        leaf, a plant). `like` is 'left' or 'right': each row takes its depth from the strip of wall just
        beyond the rectangle on that side; or `like` is None and `depth` is one depth for every row,
        metres before the wall's face."""
        out = []
        for e in self.cfg["edits"]:
            if e["type"] == "behind":
                u0, u1 = (roomlib.resolve_u(self.cfg, r, self.openings, self.wmap) for r in e["u"])
                out.append((self.wmap[e["wall"]], u0, u1, e["v"][0], e["v"][1], e.get("like"), e.get("depth")))
        return out

    def floor_refills(self):
        return [e for e in self.cfg["edits"] if e["type"] == "floor-refill"]

    def floor_patches(self):
        """`floor-patch` edits in config order (gate B29): (x0, x1, z0, z1, dx, dz), planner metres. The
        rectangle x0..x1 by z0..z1 of the floor's photograph takes the same floor dx along x and dz
        along z from it (floor.patch_floor), and where two rectangles overlap the later lies over the
        earlier, so the order is the config's. An empty list for a room with none, as the Grand Hall."""
        return [(e["x"][0], e["x"][1], e["z"][0], e["z"][1], e["from"]["dx"], e["from"]["dz"])
                for e in self.cfg["edits"] if e["type"] == "floor-patch"]

    def things(self):
        """The config's `things` (gate B28): what stands in the room and is cut from the scan's mesh to stay
        in its picture. An empty list for a room without the key, as the Grand Hall."""
        return self.cfg.get("things", [])

    def relief_id(self, w):
        return w["segment"].get("survey", {}).get("reliefId", w["id"])

    def relief_order(self):
        order = self.survey.get("relief", {}).get("order")
        return [self.wmap[i] for i in order] if order else list(self.order)

    def glazed_walls(self):
        """Walls with a window whose glazing the build reads (anything but none)."""
        return [w for w in self.order if any(o["kind"] == "window" and o["glazing"] != "none" for o in self.openings_on(w))]

    # --- gates ---------------------------------------------------------------------------------
    def ledger(self):
        """Every gate this config opens, before any work is done."""
        rows = []

        def add(gate, where, note=""):
            rows.append(dict(gate=gate, what=GATES[gate], where=where, note=note))

        for w in self.order:
            if self.aligned(w) is None:
                add("B4", f"wall {w['id']}")
            if w["length"] < 2 * FIN_REF_END:
                add("B5", f"wall {w['id']}", f"{w['length']:.3f} m")
            if w["length"] < INTRUSION_REACH:
                add("B8", f"wall {w['id']}", f"{w['length']:.3f} m")
            if self.tile_columns(w) < self.rounded_columns(w):
                add("B23", f"wall {w['id']}", f"{self.tile_columns(w)} columns, {self.rounded_columns(w)} rounded")
            left, right = self.ends_reflex(w)
            for end, reflex in (("left", left), ("right", right)):
                if reflex:
                    add("B6", f"wall {w['id']} {end} end")
                    add("B9", f"wall {w['id']} {end} end")
        if self.revision >= 2:
            add("B7", "room", f"methodRevision {self.revision}")
        if self.stray_texels():
            add("B24", "wall views", f"up to {self.stray_texels()} a tile")
        if self.occluder_margin():
            add("B25", "walls", f"{self.occluder_margin() * 1000:g} mm")
        for o in self.cfg["openings"]:
            if o["kind"] != "window" or o["glazing"] == "none":
                continue
            if o["glazing"] in GEOMETRIC_GLAZING:
                add("B10", f"opening {o['id']}", o["glazing"])
            elif o["headShape"] == "segmental":
                add("B11", f"opening {o['id']}")
        atlas = self.survey.get("atlas", {})
        if "placement" not in atlas:
            add("B14", "atlas")
        if "ceilingRelief" in self.survey:
            add("B16", "ceiling")
        refill = self.survey.get("floorPhoto", {}).get("refill", {})
        if "floorPhoto" in self.survey and "shift" not in refill:
            add("B17", "floor", "the boards' repeat along their run is not measured")
        if not self.is_rectangle():
            add("B18", "floor")
        if self.cfg["floor"].get("boardsRun", "x") == "z" and "shift" in refill:
            add("B19", "floor")
        for x0, x1, z0, z1, dx, dz in self.floor_patches():
            add("B29", f"floor x {x0:g}..{x1:g}, z {z0:g}..{z1:g}",
                f"from {dx:+g} m along x and {dz:+g} m along z: x {x0 + dx:g}..{x1 + dx:g}, z {z0 + dz:g}..{z1 + dz:g}")
        for e in self.cfg["edits"]:
            if e["type"] == "patch" and e["mode"] == "copy":
                add("B20", f"wall {e['wall']}", f"from {e['from']['wall']}")
        for wall, u0, u1, v0, v1, like, depth in self.behinds():
            add("B26", f"wall {wall['id']}", f"u {u0:.3f}..{u1:.3f}, v {v0}..{v1}, "
                + (f"each row's depth from the wall beyond its {like}" if like else f"at {depth:g} m before the face"))
        for thing in self.things():
            repairs = [f"mirrored about u {thing['mirror']['about']:g} on {thing['mirror']['wall']}"] if "mirror" in thing else []
            repairs += [f"holes to {thing['closeHoles']:g} m round closed"] if "closeHoles" in thing else []
            repairs += [f"rear drawn from {thing['rear']['cut']:g} to {thing['rear']['back']:g} m before {thing['rear']['wall']}"] if "rear" in thing else []
            if "legs" in thing:     # a mirrored thing lists the legs of the side it keeps, and each is built again as its reflection
                count = len(thing["legs"]["at"]) * (2 if "mirror" in thing else 1)
                repairs += [f"{count} {'leg' if count == 1 else 'legs'} rebuilt below {thing['legs']['top']:g} m"]
            add("B28", f"thing {thing['id']}", "; ".join([f"before {', '.join(b['wall'] for b in thing['walls'])}"] + repairs))
        if os.environ.get("SURVEYED_ROOMS_TEST_DEPTH_SIZE"):
            add("B21", "projection", os.environ["SURVEYED_ROOMS_TEST_DEPTH_SIZE"])
        if os.environ.get(NODE_ENV):
            add("B22", "relief", os.environ[NODE_ENV])
        return rows

    # --- build checks beyond check_room ----------------------------------------------------------
    def build_problems(self):
        """What this stage of the build cannot do with the config (each refuses the build)."""
        cfg, survey, out = self.cfg, self.survey, []
        if cfg["source"]["kind"] != "matterport-e57-twin":
            out.append(f"source.kind {cfg['source']['kind']}: only the Matterport E57 twin is supported")
        if cfg["source"].get("panoramas", {}).get("size") != 8192:
            out.append("source.panoramas.size must be 8192 (project.load_pano reads data/pano8k/<id>_8192.webp)")
        if any("sagitta" in s for s in cfg["walls"]["segments"]):
            out.append("a curved wall (sagitta) is not supported yet")
        if cfg["freeStanding"]:
            out.append("free-standing elements are not supported yet")
        if len(cfg["floor"]["levels"]) > 1:
            out.append("more than one floor level is not supported yet")
        for d in cfg["ceiling"].get("domes", []):
            if d["profile"] not in SUPPORTED_DOME_PROFILES:
                out.append(f"dome {d['id']}: profile {d['profile']} is not supported")
        for name in ("walls", "ceiling"):
            if name not in survey.get("projection", {}):
                out.append(f"survey.projection.{name} is missing")
        for name, settings in survey.get("projection", {}).items():
            if name != "walls" and "occluderMargin" in settings:
                out.append(f"survey.projection.{name}.occluderMargin: the margin is read for the walls only (their best-view labels)")
        if cfg["ceiling"].get("domes") and "dome" not in survey.get("projection", {}):
            out.append("survey.projection.dome is missing")
        if cfg["ceiling"].get("domes") and "domePhoto" not in survey:
            out.append("survey.domePhoto is missing")
        for name in ("floorPhoto", "atlas", "relief", "detail", "outputs", "publish", "ceilingView"):
            if name not in survey:
                out.append(f"survey.{name} is missing")
        detail = survey.get("detail")
        if detail and detail["tile"] <= 2 * detail["gutter"]:
            out.append(f"survey.detail: a tile of {detail['tile']} texels leaves nothing inside two gutters of {detail['gutter']}")
        if "atlas" in survey and survey["atlas"].get("alphaFrom") and "placement" not in survey["atlas"]:
            out.append("survey.atlas.alphaFrom keeps a published atlas's alpha, so the strips need survey.atlas.placement (where they were published)")
        ids = [e["id"] for e in cfg["edits"] if e["type"] == "canvas"]
        if len(ids) != len(set(ids)):
            out.append("canvas edits: an id is used twice (canvas-<wall>.npz keys its fields by id)")
        if "floorPhoto" in survey and "floor" not in survey.get("projection", {}):
            out.append("survey.projection.floor is missing")
        if "relief" in survey:
            rel = survey["relief"]
            if rel.get("ppm") != survey["wallViews"]["ppm"] / 2:
                out.append(f"survey.relief.ppm {rel.get('ppm')} must be half the wall views' {survey['wallViews']['ppm']} (2 x 2 mean)")
            for key in ("vRange", "depthRange", "simplifyError", "holdFloor", "holdCeiling"):
                if key not in rel:
                    out.append(f"survey.relief.{key} is missing")
        for w in self.walls:
            rid = self.relief_id(w)
            if len(rid.encode("utf-8")) > 12 or not rid.isascii():
                out.append(f"wall {w['id']}: GHR1 id {rid!r} is longer than 12 ASCII bytes")
        for o in cfg["openings"]:
            if o["kind"] == "window" and o["glazing"] in GEOMETRIC_GLAZING and not o.get("glass", {}).get("planes"):
                out.append(f"opening {o['id']}: {o['glazing']} glazing needs glass.planes")
            if "glass" in o and not (o["kind"] == "window" and o["glazing"] in GEOMETRIC_GLAZING):
                out.append(f"opening {o['id']}: its glass block is read only for {', '.join(GEOMETRIC_GLAZING)} windows; "
                           f"{o['kind']} with glazing {o['glazing']} would ignore it (clear glass takes the colour test)")
        for i, e in enumerate(cfg["edits"]):
            if e["type"] == "recess" and "photo" in e["applies"]:
                out.append(f"edit {i} (recess on {e['wall']}): a recess changes the relief only; drop 'photo' from applies")
        outputs = survey.get("outputs", {})
        if outputs:
            domes = {d["id"] for d in cfg["ceiling"].get("domes", [])}
            if set(outputs.get("domes", {})) != domes:
                out.append(f"survey.outputs.domes {sorted(outputs.get('domes', {}))} must name every dome {sorted(domes)}")
            if "ceilingRelief" in survey and not outputs.get("ceilingRelief"):
                out.append("survey.outputs.ceilingRelief is missing")
            if not outputs.get("relief"):
                out.append("survey.outputs.relief is missing")
            if not outputs.get("detail"):
                out.append("survey.outputs.detail is missing")
        if outputs.get("manifest"):
            out += self.record_problems()
        return out

    def record_problems(self):
        """For a room that publishes its record (survey.outputs.manifest): what in the config the web's
        reader would refuse in survey.json, found here rather than at publish, after the whole build."""
        from . import publish   # noqa: PLC0415 - the record's own rules; Room stays light to import
        out = []
        if "revision" not in self.survey.get("publish", {}):
            out.append("survey.publish.revision is missing: survey.json's revision is that, and the web's reader needs one from 1")
        if "floorPhoto" in self.survey:
            # The floor's extent is laid in whole texels (publish.floor_extent), so it can stop half a
            # texel short of the outline; the reader allows OVERHEAD_EXTENT_TOLERANCE (5 mm). The extent
            # depends on nothing but the outline and floorPhoto.ppm, so publish's verdict is known now.
            ppm = self.survey["floorPhoto"]["ppm"]
            out += [f"survey.floorPhoto.ppm {ppm:g}: {fault}, and the web's reader would refuse the record. The floor is laid in "
                    f"whole texels of 1 / ppm metres, so it can stop half a texel short of the outline, and half a texel is under "
                    f"{publish.OVERHEAD_EXTENT_TOLERANCE * 1000:g} mm only above 100 texels per metre (and just above 100 the extent's "
                    f"rounding to a micrometre can still lose it): give floorPhoto.ppm 101 or more"
                    for fault in publish.overhead_reach_faults("floor", publish.floor_extent(self), self.cfg["walls"]["vertices"])]
        return out
