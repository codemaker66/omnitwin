"""Checks a surveyed-room config: against room.schema.json, then for geometric sense.

Usage: python -X utf8 -I check_room.py <room.json> [--manifest <twin manifest.json>]

Schema: a built-in validator for the subset of JSON Schema that room.schema.json uses (it
refuses any other keyword, so the schema stays inside it); when the `jsonschema` package can be
imported (not under -I), the schema is also checked with its Draft 2020-12 validator.
Geometry: a closed, simple outline running counter-clockwise with positive area; unique ids;
a floor-patch's rectangle and its source inside the outline and, in the floor step's whole texels,
inside the floor photograph, the source clear of every floor-patch;
openings inside their walls and not overlapping; edits inside their walls, with their sources;
fittings, occluders, columns, domes and ceiling or floor regions inside the outline; things (what
is cut from the scan's mesh to stand in the room) with their boxes in order, before their walls
and inside the outline, their mirror's plane inside its box, and the legs to rebuild, where a thing
lists them, inside the thing, on the side its mirror keeps and clear of one another; survey views covering the walls. With --manifest, every station must exist, lie inside the outline
(role room) or in its opening's doorway (role doorway), and the mesh hash must match.
Exit status 1 if anything is wrong; warnings do not fail.
"""
import argparse
import datetime
import functools
import json
import math
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import roomlib  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
TOL = 1e-6               # metres: numerical slack for "inside the wall"
DOORWAY_REACH = 2.0      # a doorway station may stand this far beyond its wall's face
DOORWAY_SLACK = 0.1      # and this far past the opening's jambs
ON_WALL = 0.05           # an opening's centreE57 must lie this close to its wall's face
ANCHOR_LIMIT = 0.05      # a survey anchor may sit this far from its corner
GEOMETRIC_GLAZING = ("stained-backlit", "frosted-lower", "sheer")
SIGHT_SAMPLES = (0.1, 0.3, 0.5, 0.7, 0.9)   # along a wall: where a line of sight from a station is tried
SIGHT_INSET = 0.01       # metres in front of the face, so the wall itself is not in the way
SIGHT_BLOCKERS = ("solid", "partition")     # the kinds of wall a station does not see past
FILE_NAME_LIMIT = 128    # characters of a published file's name (the web reader's rule, roombuild/publish.py FILE_NAME)
LEG_WIDEST = 0.3         # metres: the widest square section a thing's `legs` may give a leg (a wider one is no thin leg to rebuild from one face's picture)


# ---------------------------------------------------------------------------
# A small JSON Schema validator for the subset room.schema.json uses.
# ---------------------------------------------------------------------------

ANNOTATIONS = {"$schema", "$id", "$defs", "$comment", "title", "description", "default", "examples"}
KEYWORDS = {"type", "properties", "required", "additionalProperties", "items", "minItems", "maxItems", "enum",
            "const", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "pattern", "minLength", "$ref",
            "anyOf", "oneOf", "format"}
FORMATS = {"date"}   # "format" values this validator asserts (jsonschema only annotates them)


@functools.lru_cache(maxsize=None)
def ecma_pattern(pattern):
    """A schema's `pattern` (an ECMA-262 regular expression, which matches anywhere unless anchored)
    as Python reads it the same way: its `$` outside a [...] class becomes \\Z, since Python's `$`
    also matches before a final newline and ECMA's (no m flag) only at the end; and re.ASCII, since
    Python's \\d and \\w take any script's digits and letters and ECMA's take ASCII only."""
    out, in_class, i = [], False, 0
    while i < len(pattern):
        c = pattern[i]
        if c == "\\":
            out.append(pattern[i:i + 2])
            i += 2
            continue
        if c == "[":
            in_class = True
        elif c == "]":
            in_class = False
        out.append("\\Z" if c == "$" and not in_class else c)
        i += 1
    return re.compile("".join(out), re.ASCII)


def is_calendar_date(value):
    """YYYY-MM-DD in ASCII digits, and a day on the calendar (JSON Schema's "date" format, RFC 3339
    full-date; Zod's z.iso.date(), which the web's reader holds survey.json's `captured` to)."""
    if not ecma_pattern("^[0-9]{4}-[0-9]{2}-[0-9]{2}$").search(value):
        return False
    try:
        datetime.date.fromisoformat(value)
    except ValueError:
        return False
    return True


def _is_type(value, name):
    if name == "object":
        return isinstance(value, dict)
    if name == "array":
        return isinstance(value, list)
    if name == "string":
        return isinstance(value, str)
    if name == "boolean":
        return isinstance(value, bool)
    if name == "null":
        return value is None
    if isinstance(value, bool):
        return False
    if name == "integer":
        return isinstance(value, int) or (isinstance(value, float) and value.is_integer())
    if name == "number":
        return isinstance(value, (int, float))
    raise ValueError(f"unknown type {name}")


def _json_equal(a, b):
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_json_equal(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(_json_equal(a[k], b[k]) for k in a)
    return type(a) is type(b) and a == b


def validate(value, schema, root, path="$"):
    """Errors (path, message) of `value` against `schema`."""
    unknown = set(schema) - KEYWORDS - ANNOTATIONS
    if unknown:
        raise ValueError(f"schema at {path} uses unsupported keywords {sorted(unknown)}")
    if "format" in schema and schema["format"] not in FORMATS:
        raise ValueError(f"schema at {path} uses unsupported format {schema['format']!r}")
    errors = []
    if "$ref" in schema:
        ref = schema["$ref"]
        if not ref.startswith("#/$defs/"):
            raise ValueError(f"unsupported $ref {ref}")
        errors += validate(value, root["$defs"][ref[len("#/$defs/"):]], root, path)
    if "type" in schema:
        names = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        if not any(_is_type(value, n) for n in names):
            return errors + [(path, f"expected {' or '.join(names)}, got {json.dumps(value)[:60]}")]
    if "const" in schema and not _json_equal(value, schema["const"]):
        errors.append((path, f"must be {json.dumps(schema['const'])}"))
    if "enum" in schema and not any(_json_equal(value, e) for e in schema["enum"]):
        errors.append((path, f"{json.dumps(value)[:60]} is not one of {schema['enum']}"))
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            errors.append((path, f"{value} < minimum {schema['minimum']}"))
        if "maximum" in schema and value > schema["maximum"]:
            errors.append((path, f"{value} > maximum {schema['maximum']}"))
        if "exclusiveMinimum" in schema and value <= schema["exclusiveMinimum"]:
            errors.append((path, f"{value} must exceed {schema['exclusiveMinimum']}"))
        if "exclusiveMaximum" in schema and value >= schema["exclusiveMaximum"]:
            errors.append((path, f"{value} must be below {schema['exclusiveMaximum']}"))
    if isinstance(value, str):
        if "minLength" in schema and len(value) < schema["minLength"]:
            errors.append((path, f"shorter than {schema['minLength']}"))
        if "pattern" in schema and not ecma_pattern(schema["pattern"]).search(value):
            errors.append((path, f"{value!r} does not match {schema['pattern']}"))
        elif schema.get("format") == "date" and not is_calendar_date(value):
            errors.append((path, f"{value!r} is not a day on the calendar from the year 0001 (YYYY-MM-DD in ASCII digits)"))
    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            errors.append((path, f"fewer than {schema['minItems']} items"))
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            errors.append((path, f"more than {schema['maxItems']} items"))
        if "items" in schema:
            for i, item in enumerate(value):
                errors += validate(item, schema["items"], root, f"{path}[{i}]")
    if isinstance(value, dict):
        props = schema.get("properties", {})
        for key in schema.get("required", []):
            if key not in value:
                errors.append((path, f"missing {key}"))
        for key, item in value.items():
            if key in props:
                errors += validate(item, props[key], root, f"{path}.{key}")
            elif "additionalProperties" in schema:
                extra = schema["additionalProperties"]
                if extra is False:
                    errors.append((path, f"unexpected property {key}"))
                elif isinstance(extra, dict):
                    errors += validate(item, extra, root, f"{path}.{key}")
    if "anyOf" in schema:
        results = [validate(value, s, root, path) for s in schema["anyOf"]]
        if all(results):
            errors.append((path, "matches none of anyOf: " + "; ".join(r[0][1] for r in results)))
    if "oneOf" in schema:
        results = [validate(value, s, root, path) for s in schema["oneOf"]]
        passed = sum(1 for r in results if not r)
        if passed != 1:
            detail = "; ".join(r[0][1] for r in results if r) if passed == 0 else f"{passed} branches match"
            errors.append((path, f"must match exactly one of oneOf ({detail})"))
    return errors


# ---------------------------------------------------------------------------
# Geometry
# ---------------------------------------------------------------------------

def _segments_cross(p, q, r, s):
    """Whether closed segments pq and rs share a point."""
    def orient(a, b, c):
        v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        return 0 if abs(v) < 1e-12 else (1 if v > 0 else -1)

    def on(a, b, c):
        return min(a[0], b[0]) - 1e-12 <= c[0] <= max(a[0], b[0]) + 1e-12 and min(a[1], b[1]) - 1e-12 <= c[1] <= max(a[1], b[1]) + 1e-12

    o1, o2, o3, o4 = orient(p, q, r), orient(p, q, s), orient(r, s, p), orient(r, s, q)
    if o1 != o2 and o3 != o4:
        return True
    return (o1 == 0 and on(p, q, r)) or (o2 == 0 and on(p, q, s)) or (o3 == 0 and on(r, s, p)) or (o4 == 0 and on(r, s, q))


def out_of_sight(walls, stations, reach, cos_min):
    """The ids of the walls (roomlib.walls frames; an open one has no elevation and is passed over)
    that no station has a clear line to in plan: within `reach` metres, at an incidence whose cosine
    is at least `cos_min`, with no solid wall or partition of the outline between. A station is its
    planner (x, z), followed for a doorway station by the id of the wall it looks through.

    A plan knows nothing of what stands in a room, of a low screen seen over or of a door leaf, so
    this can only warn. The label step is what finds a wall unlabelled, and the build stops there."""
    blockers = [(w["start"], w["end"], w["id"]) for w in walls if w["segment"]["kind"] in SIGHT_BLOCKERS]

    def clear(station, w, point):
        sx, sz, *through = station
        dx, dz = sx - point[0], sz - point[1]
        dist = math.hypot(dx, dz)
        if dist == 0 or dist > reach or (dx * w["normal"][0] + dz * w["normal"][1]) / dist < cos_min:
            return False
        return not any(i != w["id"] and i not in through and _segments_cross((sx, sz), point, a, b)
                       for a, b, i in blockers)

    out = []
    for w in walls:
        if w["segment"]["kind"] == "open":
            continue
        points = [(w["origin"][0] + w["u"][0] * f * w["length"] + w["normal"][0] * SIGHT_INSET,
                   w["origin"][1] + w["u"][1] * f * w["length"] + w["normal"][1] * SIGHT_INSET) for f in SIGHT_SAMPLES]
        if not any(clear(station, w, point) for point in points for station in stations):
            out.append(w["id"])
    return out


class Report:
    def __init__(self):
        self.errors, self.warnings, self.facts = [], [], []

    def error(self, msg):
        self.errors.append(msg)

    def warn(self, msg):
        self.warnings.append(msg)

    def fact(self, msg):
        self.facts.append(msg)


class Unreadable(Exception):
    """The file holds no JSON to check; the message is one plain line saying why."""


def read_config(path):
    """The config as parsed JSON, or Unreadable: a file that is not there, is not UTF-8, is not JSON
    or holds a number Python does not read has nothing to check field by field, so it is named as
    that rather than left to a traceback."""
    try:
        with open(path, "rb") as f:
            text = f.read().decode("utf-8")
    except OSError as exc:
        raise Unreadable(f"{path}: cannot be read ({exc.strerror})") from exc
    except UnicodeDecodeError as exc:
        raise Unreadable(f"{path}: not UTF-8 ({exc.reason} at byte {exc.start})") from exc
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise Unreadable(f"{path}: not JSON ({exc.msg} at line {exc.lineno}, column {exc.colno})") from exc
    except ValueError as exc:
        # Well-formed JSON all the same: Python reads a whole number of 4,300 digits at most (its guard against a
        # text made to stall the reader) and says so with a plain ValueError, which names the limit and the length.
        raise Unreadable(f"{path}: holds a number that cannot be read ({str(exc).split(';')[0]})") from exc


def check_unique(rep, label, items, key="id"):
    seen = set()
    for item in items:
        if item[key] in seen:
            rep.error(f"{label}: duplicate id {item[key]}")
        seen.add(item[key])
    return seen


def check_outline(rep, room):
    verts = room["walls"]["vertices"]
    segs = room["walls"]["segments"]
    n = len(verts)
    if len(segs) != n:
        rep.error(f"walls: {n} vertices but {len(segs)} segments (segment i runs from vertex i to i + 1, the last closes the outline)")
        return False
    for i in range(n):
        a, b = verts[i], verts[(i + 1) % n]
        if math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6:
            rep.error(f"walls: segment {segs[i]['id']} has no length (vertices {i} and {(i + 1) % n} coincide)")
    for i in range(n):
        for j in range(i + 1, n):
            if j == i + 1 or (i == 0 and j == n - 1):
                continue
            if _segments_cross(verts[i], verts[(i + 1) % n], verts[j], verts[(j + 1) % n]):
                rep.error(f"walls: segments {segs[i]['id']} and {segs[j]['id']} cross or touch: the outline is not simple")
    for i in range(n):
        a, b, c = verts[i - 1], verts[i], verts[(i + 1) % n]
        u = (b[0] - a[0], b[1] - a[1])
        v = (c[0] - b[0], c[1] - b[1])
        cross = u[0] * v[1] - u[1] * v[0]
        dot = u[0] * v[0] + u[1] * v[1]
        if abs(cross) < 1e-12 and dot < 0:
            rep.error(f"walls: the outline doubles back at vertex {i}")
    area = roomlib.signed_area(verts)
    if not math.isfinite(area):     # corners so far apart that their products are no numbers: no comparison below holds of such an area
        rep.error(f"walls: the outline's area cannot be worked out ({area}): its corners lie too far apart to measure")
    elif area <= 0:
        rep.error(f"walls: signed area {area:.3f} m2; the outline must run counter-clockwise seen from above (from +x towards -z)")
    perimeter = sum(math.hypot(verts[(i + 1) % n][0] - verts[i][0], verts[(i + 1) % n][1] - verts[i][1]) for i in range(n))
    rep.fact(f"outline: {n} walls, area {abs(area):.3f} m2, perimeter {perimeter:.3f} m")
    return area > 0 and not rep.errors


def inside(room, x, z):
    return roomlib.point_in_polygon(room["walls"]["vertices"], x, z)


def check_openings(rep, room, wmap):
    openings = {o["id"]: o for o in room["openings"]}
    spans = {}
    for o in room["openings"]:
        w = wmap.get(o["wall"])
        if w is None:
            rep.error(f"opening {o['id']}: no wall {o['wall']}")
            continue
        if ("centre" in o) == ("centreE57" in o):
            rep.error(f"opening {o['id']}: give exactly one of centre and centreE57")
            continue
        off = roomlib.opening_offset(room, o, wmap)
        if abs(off) > ON_WALL:
            rep.error(f"opening {o['id']}: centreE57 lies {off:+.3f} m off its wall's face (limit {ON_WALL} m)")
        c = roomlib.opening_centre(room, o, wmap)
        u0, u1 = c - o["width"] / 2, c + o["width"] / 2
        top = roomlib.opening_top(o)
        if u0 < -TOL or u1 > w["length"] + TOL:
            rep.error(f"opening {o['id']}: u {u0:.3f}..{u1:.3f} runs outside wall {w['id']} (0..{w['length']:.3f})")
        if not o["sill"] < o["head"] <= top:
            rep.error(f"opening {o['id']}: sill {o['sill']} must lie below head {o['head']}")
        if top > w["height"] + TOL:
            rep.error(f"opening {o['id']}: top {top:.3f} is above wall {w['id']}'s height {w['height']}")
        if o["headShape"] == "segmental" and "headRise" not in o:
            rep.error(f"opening {o['id']}: a segmental head needs headRise")
        if o["headShape"] != "segmental" and "headRise" in o:
            rep.error(f"opening {o['id']}: headRise applies only to a segmental head")
        if o["kind"] == "window" and o["glazing"] == "none":
            rep.warn(f"opening {o['id']}: a window with glazing none")
        if o["kind"] == "arch" and o["glazing"] != "none":
            rep.warn(f"opening {o['id']}: an open arch with glazing {o['glazing']}")
        reveal = o.get("reveal", {})
        if "sashHalfWidth" in reveal and "sashInset" in reveal:
            rep.error(f"opening {o['id']}: give sashHalfWidth or sashInset, not both")
        if reveal.get("sashHalfWidth", 0) > o["width"] / 2 + TOL:
            rep.error(f"opening {o['id']}: sash half-width {reveal['sashHalfWidth']} exceeds half the opening")
        if reveal.get("sashInset", 0) >= o["width"] / 2:
            rep.error(f"opening {o['id']}: sash inset {reveal['sashInset']} closes the opening")
        twin = reveal.get("glassDepthFrom")
        if twin is not None and (twin not in openings or twin == o["id"]):
            rep.error(f"opening {o['id']}: glassDepthFrom {twin} is not another opening")
        if "glass" in o:
            check_glass(rep, o, c)
        elif o["kind"] == "window" and o["glazing"] in GEOMETRIC_GLAZING:
            rep.warn(f"opening {o['id']}: {o['glazing']} glazing without a glass block; the build needs its planes")
        spans.setdefault(o["wall"], []).append((u0, u1, o["id"]))
        rep.fact(f"opening {o['id']:<17} {o['wall']:<10} u {u0:7.3f}..{u1:7.3f}  v {o['sill']:.3f}..{top:.3f}  {o['kind']}/{o['headShape']}/{o['glazing']}")
    for wall, items in spans.items():
        items.sort()
        for (a0, a1, a), (b0, b1, b) in zip(items, items[1:]):
            if b0 < a1 - TOL:
                rep.error(f"openings {a} and {b} overlap on wall {wall}")
    return openings


def check_glass(rep, o, c):
    """The measured glazing: inside the face opening, planes from the bottom up covering it."""
    g = o["glass"]
    label = f"opening {o['id']} glass"
    width, sill = g.get("width", o["width"]), g.get("sill", o["sill"])
    head, shape = g.get("head", o["head"]), g.get("headShape", o["headShape"])
    rise = g.get("headRise")
    if shape == "segmental" and rise is None:
        rep.error(f"{label}: a segmental head needs headRise")
        return
    if width > o["width"] + TOL:
        rep.error(f"{label}: width {width} exceeds the face opening's {o['width']}")
    if sill < o["sill"] - TOL:
        rep.error(f"{label}: sill {sill} lies below the face opening's {o['sill']}")
    if not sill < head:
        rep.error(f"{label}: sill {sill} must lie below head {head}")
    for k in range(41):
        u = c - width / 2 + width * k / 40
        top = roomlib.outline_top(shape, c, width, head, u, rise)
        face = roomlib.outline_top(o["headShape"], c, o["width"], o["head"], u, o.get("headRise"))
        if top > face + TOL:
            rep.error(f"{label}: its outline rises above the face opening at u {u:.3f} ({top:.3f} > {face:.3f})")
            break
    top = roomlib.outline_top(shape, c, width, head, c, rise)
    planes = g.get("planes", [])
    if not planes:
        rep.warn(f"{label}: no planes")
    previous = sill
    for i, p in enumerate(planes):
        last = i == len(planes) - 1
        if last and "below" in p:
            rep.error(f"{label}: the top plane takes no `below`")
        if not last:
            if "below" not in p:
                rep.error(f"{label}: plane {i} needs `below`, the height where plane {i + 1} takes over")
                continue
            if not previous < p["below"] < top:
                rep.error(f"{label}: plane {i} ends at {p['below']}, not between {previous:.3f} and the glass top {top:.3f}")
            previous = p["below"]
    for b0, b1 in g.get("bars", []):
        if not sill <= b0 < b1 <= top:
            rep.error(f"{label}: bar {b0}..{b1} is not inside the glass ({sill}..{top:.3f})")
    if g.get("frostedBelow") is not None and o["glazing"] != "frosted-lower":
        rep.warn(f"{label}: frostedBelow given for {o['glazing']} glazing")
    rep.fact(f"{label}: {width} wide, v {sill}..{top:.3f}, planes {[p['depth'] for p in planes]}")


def rectangle_in_outline(room, x0, x1, z0, z1):
    """Whether a rectangle of the plan (planner x and z) lies inside the room's outline: its corners inside it
    or on it, no wall of the outline running through it, and its middle inside it.

    The last two decide it; the corners are the plain first look. The outline is one closed line that nowhere
    crosses or touches itself (check_outline refuses any other before this is asked), so it parts the plan into
    the room and what is not the room, and a point can pass from one to the other only across a wall. A
    rectangle no wall runs through is therefore all room or all not, and its middle says which. The corners
    alone do not: a rectangle laid across a pier that stands into the room has all four in the room and the
    pier's walls through its middle, and a rectangle that is exactly a pier's width has all four ON the outline,
    no wall through it (the pier's faces lie along its edges), and its middle in the pier.

    That holds for every outline the schema allows and the checker lets this far, with two limits. A wall
    counts as running through the rectangle when more than TOL of its length lies more than TOL inside every
    edge (so a rectangle may end on a wall), and what gets past both tests is a sliver under TOL wide along an
    edge or across a corner. And the walls are read as straight from vertex to vertex, as everywhere in this
    checker: the schema has a curved wall (`sagitta`), which the build refuses."""
    verts = room["walls"]["vertices"]
    count = len(verts)
    planes = [(1.0, 0.0, x0), (-1.0, 0.0, -x1), (0.0, 1.0, z0), (0.0, -1.0, -z1)]
    if any(not (inside(room, x, z) or roomlib.distance_to_outline(verts, x, z) < TOL) for x in (x0, x1) for z in (z0, z1)):
        return False
    if any(roomlib.length_inside(planes, verts[i], verts[(i + 1) % count], TOL) > TOL for i in range(count)):
        return False
    return inside(room, (x0 + x1) / 2, (z0 + z1) / 2)


def check_floor_patch(rep, room, k, e, rectangles):
    """A `floor-patch` edit (gate B29), edit k of the config.

    In metres: its rectangle of the floor's photograph in order, an offset that is not nothing, the rectangle
    and its source both inside the outline, and the source clear of every floor-patch rectangle, its own among
    them (`rectangles`: each one's edit number and x0, x1, z0, z1). A source that overlapped one would copy the
    mark that patch covers: every patch takes from the floor as it was before any of them.

    In whole texels, worked out by the function the floor step lays them with (roomlib.floor_patch_texels: each
    edge and the offset rounded on its own, so the texels are not the metres): the rectangle and its source
    inside the floor photograph the config lays, and the rectangle wide enough each way for one texel at full
    strength. floor.patch_floor refuses nothing that passes here. Rounding can bring a source's outermost row
    or column onto a rectangle the metres hold it clear of, and no further; a patch takes nothing from its
    source there (its edge's own texels take nothing), so the metres are enough for that test.

    A room without survey.floorPhoto.ppm has no floor photograph. The floor step is what lays a floor-patch, and
    the build's own check refuses a room without survey.floorPhoto whole (Room.build_problems), so nothing would
    lay it: the floor-patch is refused here, as that."""
    label = f"edit {k} ({e['type']})"
    (x0, x1), (z0, z1) = e["x"], e["z"]
    dx, dz = e["from"]["dx"], e["from"]["dz"]
    sound = True
    for axis, a0, a1 in (("x", x0, x1), ("z", z0, z1)):
        if not a0 < a1:
            rep.error(f"{label}: {axis} {a0}..{a1} is not in order")
            sound = False
    if dx == 0 and dz == 0:
        rep.error(f"{label}: from.dx and from.dz are both 0: the rectangle would take itself")
        sound = False
    if not sound:
        return
    s0, s1, t0, t1 = x0 + dx, x1 + dx, z0 + dz, z1 + dz
    in_room = rectangle_in_outline(room, x0, x1, z0, z1)
    source_in_room = rectangle_in_outline(room, s0, s1, t0, t1)
    if not in_room:
        rep.error(f"{label}: x {x0}..{x1}, z {z0}..{z1} is not inside the room's outline")
    if not source_in_room:
        rep.error(f"{label}: its source, x {s0:.3f}..{s1:.3f}, z {t0:.3f}..{t1:.3f}, is not inside the room's outline")
    for other, a0, a1, b0, b1 in rectangles:
        if max(s0, a0) < min(s1, a1) - TOL and max(t0, b0) < min(t1, b1) - TOL:
            whose = "its own rectangle" if other == k else f"the rectangle of edit {other} (floor-patch)"
            rep.error(f"{label}: its source, x {s0:.3f}..{s1:.3f}, z {t0:.3f}..{t1:.3f}, overlaps {whose}: "
                      "it would copy what that rectangle is there to cover")
    if room["survey"].get("floorPhoto", {}).get("ppm") is None:
        rep.error(f"{label}: the room has no survey.floorPhoto.ppm, so no floor photograph to lay it on (the floor step is "
                  "what lays a floor-patch)")
    else:
        ppm = float(room["survey"]["floorPhoto"]["ppm"])
        left, _, _, top = roomlib.bounding_box(room)
        try:
            columns, rows = roomlib.floor_photo_size(room)
            least = roomlib.floor_patch_least(ppm)
        except (OverflowError, ValueError):
            # The photograph itself has no count of texels: a ppm, or a corner of the outline, that is 1e308, an infinity or a NaN.
            rep.error(f"{label}: the floor photograph cannot be counted in texels (survey.floorPhoto.ppm {ppm:g} over the outline's "
                      "box), so there is nothing to lay it on")
            return
        try:
            c0, c1, r0, r1, sc, sr = roomlib.floor_patch_texels(left, top, ppm, x0, x1, z0, z1, dx, dz)
        except (OverflowError, ValueError):
            # A number no photograph holds as texels (1e308, an infinity, a NaN). No such rectangle or source lies in a
            # room, so the metres above have refused it by name; were they ever not to, it is refused here.
            if in_room and source_in_room:
                rep.error(f"{label}: its rectangle or its offset cannot be worked out in texels of the floor photograph")
            return
        photo = (f"the floor photograph (columns 0..{columns - 1}, rows 0..{rows - 1}: {ppm:g} texels a metre from the "
                 "outline's lowest x and highest z)")
        rounded = "each edge and the offset is rounded to a whole texel on its own, and the floor step would refuse it"
        feather = roomlib.FLOOR_PATCH_FEATHER
        for axis, a0, a1, n in (("x", x0, x1, c1 - c0), ("z", z0, z1, r1 - r0)):
            if n < least:
                rep.error(f"{label}: {axis} {a0}..{a1} is {n} texels of the floor photograph ({ppm:g} a metre), and a "
                          f"floor-patch needs {least} or more each way: it is feathered inward over {feather:g} m from each "
                          f"edge, whose own texels take nothing, so with fewer none of it would be laid at full strength")
        # One fault, one line: a rectangle the outline refuses in metres is not named again in texels.
        if in_room and not (0 <= c0 and c1 <= columns and 0 <= r0 and r1 <= rows):
            rep.error(f"{label}: in whole texels it is columns {c0}..{c1 - 1}, rows {r0}..{r1 - 1}, and reaches outside "
                      f"{photo}: {rounded}")
        if source_in_room and not (0 <= c0 + sc and c1 + sc <= columns and 0 <= r0 + sr and r1 + sr <= rows):
            rep.error(f"{label}: in whole texels its source is columns {c0 + sc}..{c1 + sc - 1}, rows {r0 + sr}..{r1 + sr - 1}, "
                      f"and reaches outside {photo}: {rounded}. Move the rectangle or the offset by a texel")
    rep.fact(f"{label} x {x0:7.3f}..{x1:7.3f}  z {z0:7.3f}..{z1:7.3f}  from x {s0:7.3f}..{s1:7.3f}  z {t0:7.3f}..{t1:7.3f}")


def check_edits(rep, room, wmap, openings):
    floor_patches = [(k, *sorted(e["x"]), *sorted(e["z"])) for k, e in enumerate(room["edits"]) if e["type"] == "floor-patch"]
    for k, e in enumerate(room["edits"]):
        label = f"edit {k} ({e['type']})"
        if e["type"] == "floor-refill":
            if not inside(room, *e["centre"]):
                rep.error(f"{label}: centre {e['centre']} is outside the outline")
            continue
        if e["type"] == "floor-patch":
            check_floor_patch(rep, room, k, e, floor_patches)
            continue
        w = wmap.get(e["wall"])
        if w is None:
            rep.error(f"{label}: no wall {e['wall']}")
            continue
        try:
            u0, u1 = (roomlib.resolve_u(room, r, openings, wmap) for r in e["u"])
        except KeyError as missing:
            rep.error(f"{label}: unknown opening {missing}")
            continue
        v0, v1 = e["v"]
        if not (-TOL <= u0 < u1 <= w["length"] + TOL):
            rep.error(f"{label}: u {u0:.3f}..{u1:.3f} is not inside wall {w['id']} (0..{w['length']:.3f})")
        if not (-TOL <= v0 < v1 <= w["height"] + TOL):
            rep.error(f"{label}: v {v0}..{v1} is not inside wall {w['id']} (0..{w['height']})")
        if e["type"] == "canvas":
            rep.fact(f"{label} {w['id']:<10} u {u0:7.3f}..{u1:7.3f}  v {v0}..{v1}  {e['id']}")
            continue
        if e["type"] == "behind":
            # The schema holds the edit to one of `like` and `depth`. The corners step moves texels only on the walls
            # it visits, the elevation order's, and only those whose centres the rectangle holds.
            wv = room["survey"]["wallViews"]
            if w["segment"]["kind"] == "open" or w["id"] not in (wv.get("order") or [s["id"] for s in room["walls"]["segments"]]):
                rep.error(f"{label}: wall {w['id']} has no elevation (survey.wallViews.order leaves it out, or it is open): "
                          "the corners step would never move its texels")
            texel = 1 / wv["ppm"]
            if min(u1 - u0, v1 - v0) < texel - TOL:
                rep.error(f"{label}: u {u0:.3f}..{u1:.3f} by v {v0}..{v1} is smaller than one texel of the wall views "
                          f"({texel * 1000:g} mm a side), so it may hold no texel to move")
            if "like" in e:
                s0, s1 = (u1, u1 + roomlib.BEHIND_STRIP) if e["like"] == "right" else (u0 - roomlib.BEHIND_STRIP, u0)
                if s0 < -TOL or s1 > w["length"] + TOL:
                    rep.error(f"{label}: the strip of wall beyond its {e['like']} (u {s0:.3f}..{s1:.3f}) runs outside wall {w['id']} "
                              f"(0..{w['length']:.3f}): give `depth`, or take the other side")
            else:
                # `depth` is metres before the face (recess.depth is metres behind it). It must lie where the wall can
                # be drawn: the relief's range, or without a relief what the wall views see.
                if "relief" in room["survey"]:
                    (lo, hi), where = room["survey"]["relief"]["depthRange"], "survey.relief.depthRange"
                else:
                    (lo, hi), where = (wv["eyeInset"] - wv["far"], wv["eyeInset"] - wv["near"]), "what the wall views see"
                if not lo - TOL <= e["depth"] <= hi + TOL:
                    rep.error(f"{label}: depth {e['depth']} m before the face (negative: behind it) is outside {where}, "
                              f"{lo:g}..{hi:g} m")
            how = f"like the wall beyond its {e['like']}" if "like" in e else f"at {e['depth']} m before the face"
            rep.fact(f"{label} {w['id']:<10} u {u0:7.3f}..{u1:7.3f}  v {v0}..{v1}  {how}")
            continue
        if e["type"] == "patch":
            src_wall = w
            if e["mode"] == "copy":
                src = e.get("from")
                if src is None or "by" in e or "about" in e:
                    rep.error(f"{label}: a copy patch takes `from`, not `by` or `about`")
                    continue
                src_wall = wmap.get(src["wall"])
                if src_wall is None:
                    rep.error(f"{label}: no source wall {src['wall']}")
                    continue
                if src_wall["id"] == w["id"]:
                    rep.warn(f"{label}: a copy from its own wall (shift or mirror says so)")
                s0, s1 = src["u"], src["u"] + (u1 - u0)
                if v1 > src_wall["height"] + TOL:
                    rep.error(f"{label}: v {v0}..{v1} rises above source wall {src_wall['id']}")
            elif "from" in e:
                rep.error(f"{label}: `from` belongs to a copy patch")
                continue
            elif e["mode"] == "shift":
                if "by" not in e or "about" in e:
                    rep.error(f"{label}: a shift patch takes `by`, not `about`")
                    continue
                try:
                    by = roomlib.resolve_shift(room, e["by"], openings, wmap)
                except KeyError as missing:
                    rep.error(f"{label}: unknown opening {missing}")
                    continue
                s0, s1 = u0 + by, u1 + by
            else:
                if "about" not in e or "by" in e:
                    rep.error(f"{label}: a mirror patch takes `about`, not `by`")
                    continue
                s0, s1 = 2 * e["about"] - u1, 2 * e["about"] - u0
            if s0 < -TOL or s1 > src_wall["length"] + TOL:
                rep.error(f"{label}: its source u {s0:.3f}..{s1:.3f} runs outside wall {src_wall['id']}")
            elif src_wall is w and max(u0, s0) < min(u1, s1) - TOL:
                rep.warn(f"{label}: its source overlaps the area it covers")
            source = "" if src_wall is w else f" on {src_wall['id']}"
            rep.fact(f"{label} {w['id']:<10} u {u0:7.3f}..{u1:7.3f} from {s0:7.3f}..{s1:7.3f}{source}  v {v0}..{v1}")
        else:
            if e.get("leafPlane", 0) > e["depth"] + TOL:
                rep.error(f"{label}: leafPlane {e['leafPlane']} lies behind the recess ({e['depth']})")
            rep.fact(f"{label} {w['id']:<10} u {u0:7.3f}..{u1:7.3f}  v {v0}..{v1}  depth {e['depth']}")


def check_legs(rep, t, label, wmap, sound):
    """A thing's `legs` (the things step's last stage, roombuild/things.py: thin legs rebuilt below
    the thing's body). The wall they are given on is one of the thing's; clearBelow lies under top
    (the schema holds both above the floor), and a leg, which stands from the floor to top, lies
    inside the thing's own heights; no width is wider than LEG_WIDEST; the template is one of the
    legs listed, its heights in order between the floor and top; each leg's clear box is in order,
    the leg as it is drawn stands inside its box at the floor and at top (or the scan's triangles
    where it stands would stay), and the box lies inside the thing's own boxes and, for a mirrored
    thing, on the side its mirror keeps: the other side's legs are reflections; and no two legs
    listed stand in one another at any height from the floor to top (the same leg listed twice
    would be built twice; two that are clear of each other at both ends are found where one
    crosses the other, or leans past it, between them). `sound`: whether the thing's boxes and its mirror passed their own checks; a
    clear box is not held to boxes that did not. Whether the template is one whole picture on a
    face of the scan is the step's to tell, on the mesh (leg_picture); whether top lies under
    the thing's body is the config's author's, on the scan."""
    legs = t["legs"]
    named = [b["wall"] for b in t["walls"]]
    framed = legs["wall"] in named
    if not framed:
        rep.error(f"{label}: its legs name wall {legs['wall']}, which is not one of its walls ({', '.join(named)})")
    top, below = legs["top"], legs["clearBelow"]
    if not below < top:
        rep.error(f"{label}: legs: clearBelow {below} is not under top {top}: a triangle that reaches below clearBelow is a leg's and is cut away below top, "
                  "and one that begins between the two stays whole")
    if t["y"][0] > TOL or top > t["y"][1] + TOL:
        rep.error(f"{label}: legs: a rebuilt leg stands from the floor to top {top}, which is not inside the thing's own y {t['y'][0]}..{t['y'][1]}")
    for where, width in zip(("at the floor", "at top"), legs["width"]):
        if width > LEG_WIDEST:
            rep.error(f"{label}: legs: width {width} {where} is more than {LEG_WIDEST} m: `legs` rebuilds thin legs, each from one face's picture")
    template = legs["template"]
    if template["leg"] >= len(legs["at"]):
        rep.error(f"{label}: legs.template: leg {template['leg']} is not one of legs.at ({len(legs['at'])} listed, counted from 0)")
    y0, y1 = template["y"]
    if not -TOL <= y0 < y1 <= top + TOL:
        rep.error(f"{label}: legs.template: y {y0}..{y1} is not in order between the floor and top {top}")
    mirror = t.get("mirror")
    held = framed and sound
    if held:
        own = [plane for box in t["walls"] for plane in roomlib.box_planes(wmap[box["wall"]], box["u"], box["d"])]
        kept = roomlib.side_plane(wmap[mirror["wall"]], mirror["about"], mirror["keep"]) if mirror else None

    def outside(corners, planes):
        return any(a * x + b * z - c < -TOL for x, z in corners for a, b, c in planes)

    for k, leg in enumerate(legs["at"]):
        clear = leg["clear"]
        said = f"u {clear['u'][0]}..{clear['u'][1]}, d {clear['d'][0]}..{clear['d'][1]}"
        ordered = True
        for axis in ("u", "d"):
            if not clear[axis][0] < clear[axis][1]:
                rep.error(f"{label}: leg {k}: its clear box: {axis} {clear[axis][0]}..{clear[axis][1]} is not in order")
                ordered = False
        if not ordered:
            continue
        for where, middle, width in zip(("at the floor", "at top"), leg["u"], legs["width"]):
            u0, u1, d0, d1 = middle - width / 2, middle + width / 2, leg["d"] - width, leg["d"]
            if u0 < clear["u"][0] - TOL or u1 > clear["u"][1] + TOL or d0 < clear["d"][0] - TOL or d1 > clear["d"][1] + TOL:
                rep.error(f"{label}: leg {k}: {where} it stands at u {u0:.3f}..{u1:.3f}, d {d0:.3f}..{d1:.3f}, not inside its clear box ({said}): "
                          "the scan's triangles where it stands would stay")
        if not held:
            continue
        corners = roomlib.planes_polygon(roomlib.box_planes(wmap[legs["wall"]], clear["u"], clear["d"]))
        if outside(corners, own):
            rep.error(f"{label}: leg {k}: its clear box ({said} on wall {legs['wall']}) reaches outside the thing's own boxes: a leg is a part of the thing")
        elif kept is not None and outside(corners, [kept]):
            rep.error(f"{label}: leg {k}: its clear box ({said} on wall {legs['wall']}) reaches past the mirror's plane u = {mirror['about']} on wall "
                      f"{mirror['wall']}: legs.at lists the legs of the {mirror['keep']} side, which the mirror keeps, and the other side's are their reflections")
    # Two legs of one entry. At any height each is a square of that height's width, its front in its plane d and its
    # middle on its own line along the wall; the two stand in one another there when they overlap both along the
    # wall and in depth. At the floor and at top first, by the entry's own numbers; then between the two.
    def shared(leg, other, share):
        """What two legs both stand on at a share of the way from the floor to top: (u from, u to, d from, d to).
        They stand in one another there where both ranges have a length."""
        width = legs["width"][0] + share * (legs["width"][1] - legs["width"][0])
        a, b = (side["u"][0] + share * (side["u"][1] - side["u"][0]) for side in (leg, other))
        return max(a, b) - width / 2, min(a, b) + width / 2, max(leg["d"], other["d"]) - width, min(leg["d"], other["d"])

    def between(leg, other):
        """The shares of the way up, between the floor and top, at which two legs may stand in one another further
        than they do at either end. Along the wall they overlap by the width less how far apart their middles are;
        in depth by the width less how far apart their fronts are, which is the same all the way up. Where the
        middles are nearer than the fronts, the overlap in depth is the lesser, and it runs straight; where they are
        further apart, the overlap along the wall is the lesser, and it runs straight too. So the lesser of the two
        is greatest at an end or where one stretch gives way to the other: where the middles are as far apart along
        the wall as the fronts are in depth (for fronts in one plane, where the middles pass each other). Legs whose
        middles keep their distance all the way up have no such height."""
        low, high = leg["u"][0] - other["u"][0], leg["u"][1] - other["u"][1]
        if high == low:
            return []
        apart = abs(leg["d"] - other["d"])
        return sorted({share for share in ((level - low) / (high - low) for level in (apart, -apart)) if 0.0 < share < 1.0})

    for k, leg in enumerate(legs["at"]):
        for j in range(k + 1, len(legs["at"])):
            other = legs["at"][j]
            found = False
            for where, a, b, width in zip(("at the floor", "at top"), leg["u"], other["u"], legs["width"]):
                u0, u1 = max(a, b) - width / 2, min(a, b) + width / 2
                d0, d1 = max(leg["d"], other["d"]) - width, min(leg["d"], other["d"])
                if u1 - u0 > TOL and d1 - d0 > TOL:
                    found = True
                    rep.error(f"{label}: legs {k} and {j}: {where} both stand on u {u0:.3f}..{u1:.3f}, d {d0:.3f}..{d1:.3f}: two legs of one entry may not "
                              "stand in one another (a leg listed twice would be built twice)")
            if found:
                continue
            # Clear of each other at both ends: one may still cross the other between them, or lean past it.
            most = max(((min(u1 - u0, d1 - d0), share, u0, u1, d0, d1) for share in between(leg, other) for u0, u1, d0, d1 in [shared(leg, other, share)]), default=None)
            if most is not None and most[0] > TOL:
                _, share, u0, u1, d0, d1 = most
                rep.error(f"{label}: legs {k} and {j}: {share * top:.3f} m above the floor both stand on u {u0:.3f}..{u1:.3f}, d {d0:.3f}..{d1:.3f}: two legs of one "
                          "entry may not stand in one another (a leg listed twice would be built twice)")
    count = len(legs["at"]) * (2 if mirror else 1)
    rep.fact(f"{label}: legs: {count} to rebuild from the floor to {top} on wall {legs['wall']}, the scan's own (those that reach below {below}) cut away below {top}")


def check_rear(rep, t, label, wmap, sound):
    """A thing's `rear` (the things step's stage after the holes, roombuild/things.py: behind a cut the
    thing's triangles are cleared, and the outline it has in the cut's plane is carried back to
    `back` and closed there). The wall it is given on is one of the thing's; back lies behind cut;
    the cut lies inside the thing's own box on that wall (at the box's far end or beyond it the cut
    would meet nothing of the thing, and at its near end nothing would lie behind it), and the back
    no nearer the wall than the box begins, since what is drawn is a part of the thing; the thing's
    own heights begin at the floor, where the drawn sides stand; and the thing has no `legs`: a
    thing on legs has an underside, and a rear's sides stand on the floor. `sound`: whether the
    thing's boxes passed their own checks; the cut and the back are not held to a box that did not.
    Whether the cut meets the thing's skin in one line that stands on the floor is the step's to
    tell, on the mesh (rear_outline), as is whether what it draws stays inside the thing's other
    boxes (rear_in_boxes: the back is held here to the box on the rear's own wall, and a thing
    before two walls has a second, in a frame this check does not carry the outline into);
    whether the skin is whole and true where the cut stands, and how far back the thing reaches,
    are the config's author's, on the scan and the photographs."""
    rear = t["rear"]
    named = [b["wall"] for b in t["walls"]]
    framed = rear["wall"] in named
    if not framed:
        rep.error(f"{label}: its rear names wall {rear['wall']}, which is not one of its walls ({', '.join(named)})")
    cut, back = rear["cut"], rear["back"]
    if not back < cut:
        rep.error(f"{label}: rear: back {back} is not behind cut {cut}: the thing is drawn from the cut back towards the wall")
    if t["y"][0] > TOL:
        rep.error(f"{label}: rear: the drawn sides stand on the floor, which is not inside the thing's own y {t['y'][0]}..{t['y'][1]}")
    if "legs" in t:
        rep.error(f"{label}: it has both `rear` and `legs`: a thing on legs has an underside, and a rear's sides stand on the floor")
    if framed and sound:
        d0, d1 = next(b for b in t["walls"] if b["wall"] == rear["wall"])["d"]
        if not d0 < cut < d1:
            rep.error(f"{label}: rear: cut {cut} is not inside the thing's own box on wall {rear['wall']} (d {d0}..{d1}): at the box's far end or beyond "
                      "it the cut would meet nothing of the thing, and at its near end nothing would lie behind it")
        if back < d0 - TOL:
            rep.error(f"{label}: rear: back {back} lies behind the thing's own box on wall {rear['wall']} (d {d0}..{d1}): what is drawn is a part of the thing")
    rep.fact(f"{label}: rear: its outline at d {cut} on wall {rear['wall']} drawn back to d {back}, the scan's own behind {cut} cut away")


def check_things(rep, room, wmap):
    """The config's `things` (what the things step cuts from the scan's mesh). Each one's ranges are in
    order; its boxes begin at or before no wall's plane (a box that reaches behind one would take the
    wall itself) and end under its walls' tops; together the boxes hold some of the plan, all of it
    inside the outline; a drop box overlaps the first wall's box, or it could drop nothing; a mirror
    names one of the thing's walls, its plane lies inside that wall's box, and the reflection of the
    side it keeps is inside the outline too; its `rear`, where it has one, is held to the thing
    (check_rear); its `legs`, where it has them, are held to each other and to the thing
    (check_legs). The file names an id gives are held to the length a
    published name may have. `closeHoles` is held to nothing here: which loops are holes is the
    step's to tell, on the mesh (roombuild/things.py, close_holes)."""
    verts = room["walls"]["vertices"]
    count = len(verts)

    def leaves_the_room(planes, polygon):
        """A corner of the region outside the outline, or a wall of the outline running through it."""
        if any(not (inside(room, *p) or roomlib.distance_to_outline(verts, *p) < TOL) for p in polygon):
            return True
        return any(roomlib.length_inside(planes, verts[i], verts[(i + 1) % count], TOL) > TOL for i in range(count))

    for t in room.get("things", []):
        label = f"thing {t['id']}"
        for name in roomlib.thing_files(t["id"]):
            if len(name) > FILE_NAME_LIMIT:
                rep.error(f"{label}: its file {name[:24]}... would have a name of {len(name)} characters (limit {FILE_NAME_LIMIT}): give a shorter id")
        named = [b["wall"] for b in t["walls"]]
        unknown = [w for w in named if w not in wmap]
        for w in unknown:
            rep.error(f"{label}: no wall {w}")
        for w in sorted({w for w in named if named.count(w) > 1}):
            rep.error(f"{label}: wall {w} is listed twice")
        if unknown:
            continue
        sound = True
        y0, y1 = t["y"]
        top = min(wmap[w]["height"] for w in named)
        if not -TOL <= y0 < y1 <= top + TOL:
            rep.error(f"{label}: y {y0}..{y1} is not in order inside its walls' height (0..{top})")
            sound = False
        for b in t["walls"]:
            for axis in ("u", "d"):
                if not b[axis][0] < b[axis][1]:
                    rep.error(f"{label}: on wall {b['wall']}, {axis} {b[axis][0]}..{b[axis][1]} is not in order")
                    sound = False
            if b["d"][0] < -TOL:
                rep.error(f"{label}: its box on wall {b['wall']} begins at d {b['d'][0]}, behind the wall's plane: "
                          "a thing stands before its walls (d from 0, and clear of the wall's own mouldings)")
                sound = False
        mirror = t.get("mirror")
        if mirror:
            box = next((b for b in t["walls"] if b["wall"] == mirror["wall"]), None)
            if box is None:
                rep.error(f"{label}: its mirror names wall {mirror['wall']}, which is not one of its walls ({', '.join(named)})")
                sound = False
            elif not box["u"][0] < mirror["about"] < box["u"][1]:
                rep.error(f"{label}: its mirror's plane u = {mirror['about']} is not inside its box on wall {mirror['wall']} "
                          f"(u {box['u'][0]}..{box['u'][1]})")
                sound = False
        first = t["walls"][0]
        for k, drop in enumerate(t.get("drop", [])):
            for axis, (a0, a1), (b0, b1) in (("u", drop["u"], first["u"]), ("d", drop["d"], first["d"]), ("y", drop["y"], t["y"])):
                if not a0 < a1:
                    rep.error(f"{label}: drop box {k}: {axis} {a0}..{a1} is not in order")
                elif a1 <= b0 or a0 >= b1:
                    rep.error(f"{label}: drop box {k}: {axis} {a0}..{a1} lies outside the thing's own {axis} {b0}..{b1} "
                              f"(wall {first['wall']}'s frame): it would drop nothing")
        if "rear" in t:
            check_rear(rep, t, label, wmap, sound)
        if "legs" in t:
            check_legs(rep, t, label, wmap, sound)
        if not sound:
            continue
        for what, planes in roomlib.thing_regions(room, t, wmap):
            polygon = roomlib.planes_polygon(planes)
            if not polygon:
                rep.error(f"{label}: {what}: no area in plan (the boxes do not meet)")
            elif leaves_the_room(planes, polygon):
                rep.error(f"{label}: {what}: outside the room's outline")
            else:
                xs, zs = [p[0] for p in polygon], [p[1] for p in polygon]
                rep.fact(f"{label}: {what}: x {min(xs):.3f}..{max(xs):.3f}  z {min(zs):.3f}..{max(zs):.3f}  y {y0}..{y1}")


def check_stations(rep, room, wmap, openings, manifest):
    if manifest is None:
        rep.warn("stations: not placed (no --manifest)")
        return
    nodes = {n["id"]: n for n in manifest["nodes"]}
    roles = {}
    placed = []
    for s in room["stations"]:
        roles[s["role"]] = roles.get(s["role"], 0) + 1
        node = nodes.get(s["id"])
        if node is None:
            rep.error(f"station {s['id']}: not in the manifest")
            continue
        X, Y, Z = node["pose"]["t"]
        x, y, z = roomlib.to_planner(room, X, Y, Z)
        doorway = openings.get(s.get("opening")) if s["role"] == "doorway" else None
        placed.append((x, z, doorway["wall"]) if doorway else (x, z))
        if not 1.0 <= y <= 2.0:
            rep.warn(f"station {s['id']}: lens {y:.3f} m above this room's floor (a tripod stands 1.4-1.6 m)")
        if s["role"] == "room":
            if not inside(room, x, z):
                d = roomlib.distance_to_outline(room["walls"]["vertices"], x, z)
                rep.error(f"station {s['id']}: at ({x:.3f}, {z:.3f}), {d:.3f} m outside the outline")
            if "opening" in s:
                rep.warn(f"station {s['id']}: a room station names an opening")
        elif s["role"] == "doorway":
            o = openings.get(s.get("opening"))
            if o is None:
                rep.error(f"station {s['id']}: a doorway station must name an opening in this room")
                continue
            w = wmap[o["wall"]]
            cX, cY = w["cornerE57"]
            u = (X - cX) * w["uE57"][0] + (Y - cY) * w["uE57"][1]
            depth = -((X - cX) * w["normalE57"][0] + (Y - cY) * w["normalE57"][1])   # + beyond the face
            c = roomlib.opening_centre(room, o, wmap)
            half = o["width"] / 2
            if abs(u - c) > half + DOORWAY_SLACK or not -ON_WALL <= depth <= DOORWAY_REACH:
                rep.error(f"station {s['id']}: {u - c:+.3f} m along and {depth:.3f} m beyond opening {o['id']}, "
                          f"not in its doorway (half-width {half:.3f} + {DOORWAY_SLACK}, reach {DOORWAY_REACH} m)")
            else:
                rep.fact(f"station {s['id']}: doorway {o['id']}, {u - c:+.3f} m along, {depth:.3f} m beyond the face")
        else:
            if not s.get("note"):
                rep.error(f"station {s['id']}: an outside station needs a note saying why it is kept")
    rep.fact("stations: " + ", ".join(f"{n} {r}" for r, n in sorted(roles.items())))
    limits = room["survey"].get("projection", {}).get("walls", {})
    reach, cos_min = limits.get("maxDist", 16.0), limits.get("cosMin", 0.2)
    order = room["survey"]["wallViews"].get("order") or [s["id"] for s in room["walls"]["segments"]]
    for wall_id in out_of_sight(list(wmap.values()), placed, reach, cos_min):
        if wall_id in order:
            rep.warn(f"wall {wall_id}: no station has a clear line to it in plan (within {reach:g} m, more than "
                     f"{math.degrees(math.asin(cos_min)):.0f} degrees off its face, no solid wall or partition between): "
                     "the label step may find nothing to photograph it from")
    mesh = room["source"].get("mesh")
    want = room["source"].get("meshSha256")
    have = manifest.get("contentHashes", {}).get(mesh)
    if want and have and want != have:
        rep.error(f"source: meshSha256 {want[:12]} differs from the manifest's {have[:12]} for {mesh}")
    elif want and have:
        rep.fact(f"source: mesh hash matches the manifest ({want[:16]})")


def check_room_contents(rep, room, wmap):
    verts = room["walls"]["vertices"]
    top = max(w["height"] for w in wmap.values())
    ceiling = room["ceiling"]
    roof = max([ceiling["height"]] + [r["height"] for r in ceiling.get("regions", [])]
               + [d.get("crownHeight", 0) for d in ceiling.get("domes", [])])
    if top > max(ceiling["height"], max([r["height"] for r in ceiling.get("regions", [])], default=0)) + TOL:
        rep.warn(f"walls: a wall rises to {top} m, above every ceiling field")
    for r in ceiling.get("regions", []):
        if not all(inside(room, *p) or roomlib.distance_to_outline(verts, *p) < TOL for p in r["outline"]):
            rep.error(f"ceiling region {r['id']}: outline leaves the room")
    for d in ceiling.get("domes", []):
        if not inside(room, *d["centre"]):
            rep.error(f"dome {d['id']}: centre outside the outline")
        elif roomlib.distance_to_outline(verts, *d["centre"]) < d["footRadius"]:
            rep.error(f"dome {d['id']}: its foot ring (r {d['footRadius']}) crosses a wall")
        if "plateHeight" in d and "crownHeight" in d and d["plateHeight"] > d["crownHeight"]:
            rep.error(f"dome {d['id']}: plate above the crown")
        if d.get("crownHeight", math.inf) < ceiling["height"]:
            rep.error(f"dome {d['id']}: crown below the ceiling")
        if "axisE57" in d:
            ax, az = roomlib.to_planner(room, *d["axisE57"])
            rep.fact(f"dome {d['id']}: measured axis {math.hypot(ax - d['centre'][0], az - d['centre'][1]) * 1000:.1f} mm from the drawn centre")
    for lvl in room["floor"]["levels"]:
        for p in lvl.get("outline", []):
            if not (inside(room, *p) or roomlib.distance_to_outline(verts, *p) < TOL):
                rep.error(f"floor level {lvl['id']}: outline leaves the room")
    for c in room["freeStanding"]:
        a = math.radians(c.get("rotationDeg", 0.0))
        hx, hz = c["size"][0] / 2, c["size"][1] / 2
        corners = [(c["centre"][0] + sx * hx * math.cos(a) - sz * hz * math.sin(a),
                    c["centre"][1] + sx * hx * math.sin(a) + sz * hz * math.cos(a)) for sx in (-1, 1) for sz in (-1, 1)]
        if not all(inside(room, *p) for p in corners):
            rep.error(f"free-standing {c['id']}: footprint leaves the room")
    for f in room["fittings"]:
        x, y, z = f["position"]
        if not inside(room, x, z):
            rep.error(f"fitting {f['id']}: outside the outline")
        if not f["lowest"] < y:
            rep.error(f"fitting {f['id']}: lowest point {f['lowest']} not below its body ({y})")
        if "suspension" in f and not y <= f["suspension"] <= roof + TOL:
            rep.error(f"fitting {f['id']}: suspension {f['suspension']} not between its body ({y}) and the highest ceiling ({roof})")
        if "radius" in f and roomlib.distance_to_outline(verts, x, z) < f["radius"]:
            rep.warn(f"fitting {f['id']}: its reach touches a wall")
    fitting_ids = {f["id"] for f in room["fittings"]}
    occluded = {oc.get("fitting") for oc in room["occluders"]}
    for f in room["fittings"]:
        if f["id"] not in occluded:
            rep.error(f"fitting {f['id']}: no occluder keeps the projection's rays out of it")
    for oc in room["occluders"]:
        x, z = roomlib.to_planner(room, *oc["centreE57"])
        z0, z1 = oc["zE57"]
        if not inside(room, x, z):
            rep.error(f"occluder {oc['id']}: outside the outline")
        if not z0 < z1 or z0 < room["transform"]["floorZ"]:
            rep.error(f"occluder {oc['id']}: Z span {z0}..{z1} is empty or below the floor")
        if "fitting" in oc and oc["fitting"] not in fitting_ids:
            rep.error(f"occluder {oc['id']}: no fitting {oc['fitting']}")
    levels = room["walls"].get("elevation", {}).get("levels", {})
    for name, h in levels.items():
        if not 0 <= h <= top + TOL:
            rep.error(f"elevation level {name}: {h} is outside the walls' height")
    for light in room.get("concealedLights", []):
        if light["walls"] != "all":
            for wid in light["walls"]:
                if wid not in wmap:
                    rep.error(f"concealed light {light['id']}: no wall {wid}")
        if "level" in light and levels.get(light["level"]) not in (None, light["height"]):
            rep.error(f"concealed light {light['id']}: height {light['height']} differs from level {light['level']} ({levels[light['level']]})")
    if room.get("site", {}).get("daylightChannel") == "windows" and not any(
            o["kind"] == "window" and o["glazing"] in ("clear", "frosted-lower", "sheer") for o in room["openings"]):
        rep.warn("site: daylight through windows, but no window lets daylight in")


def check_survey(rep, room, wmap):
    survey = room["survey"]
    wv = survey["wallViews"]
    order = wv.get("order", [])
    for wid in order:
        if wid not in wmap:
            rep.error(f"survey.wallViews.order: no wall {wid}")
    if order and len(set(order)) != len(order):
        rep.error("survey.wallViews.order: a wall is listed twice")
    missing = [w for w in wmap if order and w not in order and wmap[w]["segment"]["kind"] != "open"]
    if missing:
        rep.warn(f"survey.wallViews.order leaves out {missing}: they get no elevation")
    for w in wmap.values():
        if not w["tiles"] and "tileMaxLength" not in wv:
            rep.error(f"wall {w['id']}: no tile count (survey.tiles or wallViews.tileMaxLength)")
        dx = w["anchorE57"][0] - w["cornerE57"][0]
        dy = w["anchorE57"][1] - w["cornerE57"][1]
        d = math.hypot(dx, dy)
        if d > ANCHOR_LIMIT:
            rep.error(f"wall {w['id']}: survey anchor {d:.4f} m from its corner (limit {ANCHOR_LIMIT} m)")
        elif d > 0:
            along = dx * w["uE57"][0] + dy * w["uE57"][1]
            into = dx * w["normalE57"][0] + dy * w["normalE57"][1]
            rep.fact(f"wall {w['id']}: survey anchor {along * 1000:+.1f} mm along, {into * 1000:+.1f} mm into the room from its corner")
    h0, h1 = wv["heightRange"]
    tallest = max(w["height"] for w in wmap.values())
    if h0 > 0 or h1 < tallest:
        rep.error(f"survey.wallViews.heightRange {h0}..{h1} does not cover the walls (0..{tallest})")
    if not wv["near"] <= wv["eyeInset"] < wv["far"]:
        rep.error("survey.wallViews: the wall face must lie between near and far (near <= eyeInset < far)")
    for oc in room["occluders"]:
        x, z = roomlib.to_planner(room, *oc["centreE57"])
        clear = roomlib.distance_to_outline(room["walls"]["vertices"], x, z) - oc["radius"]
        if clear < wv["eyeInset"]:
            rep.warn(f"occluder {oc['id']}: {clear:.3f} m from a wall face, inside the wall views' reach ({wv['eyeInset']} m): "
                     "the fitting would be drawn as wall relief")
    behind = wv["far"] - wv["eyeInset"]
    needs = [("relief.depthRange", -survey["relief"]["depthRange"][0])] if "relief" in survey else []
    needs += [(f"opening {o['id']}'s glass", p["depth"]) for o in room["openings"] for p in o.get("glass", {}).get("planes", [])]
    for what, depth in needs:
        if behind < depth - TOL:
            rep.error(f"survey.wallViews sees {behind:.3f} m behind the wall face (far - eyeInset), not {what} at {depth} m")
    cv = survey.get("ceilingView")
    if cv:
        ceiling = room["ceiling"]
        lowest = min([ceiling["height"]] + [r["height"] for r in ceiling.get("regions", [])])
        highest = max([ceiling["height"]] + [r["height"] for r in ceiling.get("regions", [])]
                      + [d.get("crownHeight", 0) for d in ceiling.get("domes", [])])
        see_from, see_to = cv["eyeHeight"] + cv["near"], cv["eyeHeight"] + cv["far"]
        if not see_from <= lowest or not see_to >= highest:
            rep.error(f"survey.ceilingView sees {see_from:.3f}..{see_to:.3f} m above the floor, "
                      f"not the whole ceiling ({lowest}..{highest} m)")
    atlas = survey.get("atlas")
    if atlas:
        ppm = atlas["ppm"]["pixels"] / atlas["ppm"]["span"]
        row = math.ceil((atlas["vRange"][1] - atlas["vRange"][0]) * ppm)
        for p in atlas.get("placement", []):
            w = wmap.get(p["wall"])
            if w is None:
                rep.error(f"survey.atlas: no wall {p['wall']}")
                continue
            if p["column"] + math.ceil(w["length"] * ppm) > atlas["size"] or (p["row"] + 1) * row > atlas.get("height", atlas["size"]):
                rep.error(f"survey.atlas: wall {p['wall']} does not fit at column {p['column']}, row {p['row']}")
        rep.fact(f"survey.atlas: {ppm:.3f} px/m, strips {row} px high")
    relief = survey.get("relief")
    if relief:
        for wid in relief.get("order", []):
            if wid not in wmap:
                rep.error(f"survey.relief.order: no wall {wid}")
        ids = {}
        for w in wmap.values():
            rid = w["segment"].get("survey", {}).get("reliefId", w["id"])
            if len(rid.encode("utf-8")) > 12 or not rid.isascii():
                rep.error(f"wall {w['id']}: GHR1 relief id {rid!r} is {len(rid.encode('utf-8'))} bytes (limit 12 ASCII); give survey.reliefId")
            if rid in ids:
                rep.error(f"walls {ids[rid]} and {w['id']}: the same GHR1 relief id {rid!r}")
            ids[rid] = w["id"]
    cr = survey.get("ceilingRelief")
    if cr:
        lo, hi = cr["heightRange"]
        if not lo < room["ceiling"]["height"] < hi:
            rep.error(f"survey.ceilingRelief.heightRange {lo}..{hi} does not hold the ceiling's height {room['ceiling']['height']}")
        if not cv:
            rep.error("survey.ceilingRelief needs survey.ceilingView")
        elif not cv["eyeHeight"] + cv["near"] - TOL <= lo < hi <= cv["eyeHeight"] + cv["far"] + TOL:
            rep.error(f"survey.ceilingRelief.heightRange {lo}..{hi} is not inside what the ceiling view sees "
                      f"({cv['eyeHeight'] + cv['near']:.3f}..{cv['eyeHeight'] + cv['far']:.3f})")
    outputs = survey.get("outputs")
    if outputs:
        names = [o["file"] for key in ("walls", "ceiling", "floor") for o in outputs.get(key, [])]
        names += [o["file"] for files in outputs.get("domes", {}).values() for o in files]
        names += [outputs[key] for key in ("relief", "ceilingRelief", "detail", "manifest") if outputs.get(key)]
        # A thing's two files are published beside these (an id used twice is refused as that, above).
        names += [name for thing_id in sorted({t["id"] for t in room.get("things", [])}) for name in roomlib.thing_files(thing_id)]
        for name in sorted({n for n in names if names.count(n) > 1}):
            rep.error(f"survey.outputs: {name} is named twice")
        for dome in outputs.get("domes", {}):
            if dome not in {d["id"] for d in room["ceiling"].get("domes", [])}:
                rep.error(f"survey.outputs.domes: no dome {dome}")
    if not rep.errors:
        views = roomlib.wall_views(room)
        rep.fact(f"survey: {len(views)} wall tiles, {sum(v['pixels'][0] * v['pixels'][1] for v in views) / 1e6:.1f} Mpx")


def unusable_numbers(node, path="$"):
    """Where a config holds a number that is no finite float, as (path, value): an infinity or a NaN (the
    schema says only "number", and Python's JSON reader takes both words), or a whole number too large to be a
    float (the reader takes one of up to 4,300 digits). The geometry below adds, compares and rounds: with such
    a number it ends in an exception or, worse, in comparisons that are all false. (A true or a false is a
    whole number to Python, 1 or 0, and is never one of these.)

    That is all this holds. A finite float can still be of no use to the geometry (a corner at 1e16, a tile
    length of 5e-324): the schema bounds few of a config's numbers, and such a one is not looked for here."""
    if isinstance(node, (int, float)):
        try:
            finite = math.isfinite(float(node))
        except OverflowError:
            finite = False
        if not finite:
            yield path, node
    elif isinstance(node, dict):
        for key, value in node.items():
            yield from unusable_numbers(value, f"{path}.{key}")
    elif isinstance(node, list):
        for i, value in enumerate(node):
            yield from unusable_numbers(value, f"{path}[{i}]")


def why_unusable(value):
    """What is wrong with a number unusable_numbers() names, said of the number itself: an infinity or a NaN
    is not a finite number; a whole number is finite however long, and is too large to be a float. A long one
    is shown by its first digits and their count."""
    if isinstance(value, float):
        return f"{value!r} is not a finite number"
    try:
        shown = repr(value)
    except ValueError:              # one handed in from Python with more digits than Python writes out (4,300)
        return "a whole number too long to write out is too large to be a float"
    return f"{shown if len(shown) <= 24 else shown[:21] + '...'} ({len(shown.lstrip('-'))} digits) is too large to be a float"


def check(room, schema, manifest):
    rep = Report()
    try:
        problems = validate(room, schema, schema)
    except ValueError as exc:
        rep.error(f"schema: {exc}")
        return rep
    for path, msg in problems:
        rep.error(f"schema {path}: {msg}")
    try:
        import jsonschema  # noqa: PLC0415 - optional second opinion, absent under -I
    except ImportError:
        rep.fact("schema: built-in validator (jsonschema not importable)")
    else:
        jsonschema.Draft202012Validator.check_schema(schema)
        validator = jsonschema.Draft202012Validator(schema)
        for e in sorted(validator.iter_errors(room), key=lambda e: list(map(str, e.absolute_path))):
            rep.error(f"jsonschema {'/'.join(map(str, e.absolute_path))}: {e.message[:120]}")
        from importlib.metadata import version  # noqa: PLC0415
        rep.fact(f"schema: built-in validator and jsonschema {version('jsonschema')} (Draft 2020-12)")
    if rep.errors:
        return rep          # the geometry assumes a well-formed config
    for path, value in unusable_numbers(room):
        rep.error(f"{path}: {why_unusable(value)}")
    if rep.errors:
        return rep          # ... whose numbers are finite floats (the schema's faults are said first, alone)
    for label, items in [("segments", room["walls"]["segments"]), ("openings", room["openings"]),
                         ("stations", room["stations"]), ("fittings", room["fittings"]),
                         ("occluders", room["occluders"]), ("freeStanding", room["freeStanding"]),
                         ("concealedLights", room.get("concealedLights", [])), ("things", room.get("things", [])),
                         ("floor levels", room["floor"]["levels"]), ("domes", room["ceiling"].get("domes", [])),
                         ("ceiling regions", room["ceiling"].get("regions", []))]:
        check_unique(rep, label, items)
    if not check_outline(rep, room):
        return rep
    wmap = roomlib.wall_map(room)
    for w in wmap.values():
        rep.fact(f"wall {w['id']:<10} {w['length']:7.3f} m x {w['height']} m  {w['segment']['kind']}")
    openings = check_openings(rep, room, wmap)
    check_edits(rep, room, wmap, openings)
    check_things(rep, room, wmap)
    check_stations(rep, room, wmap, openings, manifest)
    check_room_contents(rep, room, wmap)
    check_survey(rep, room, wmap)
    return rep


def main():
    ap = argparse.ArgumentParser(description="Validate a surveyed-room config.")
    ap.add_argument("room", help="<slug>.room.json")
    ap.add_argument("--manifest", help="the twin's manifest.json, to place the stations")
    ap.add_argument("--schema", default=os.path.join(HERE, "room.schema.json"))
    ap.add_argument("--quiet", action="store_true", help="print only problems")
    args = ap.parse_args()
    try:
        room = read_config(args.room)
    except Unreadable as exc:
        print(f"ERROR {exc}")
        print(f"{os.path.basename(args.room)}: FAILED (1 errors, 0 warnings)")
        sys.exit(1)
    schema = roomlib.load(args.schema)
    manifest = roomlib.load(args.manifest) if args.manifest else None
    rep = check(room, schema, manifest)
    if not args.quiet:
        for line in rep.facts:
            print("  " + line)
    for line in rep.warnings:
        print("WARNING " + line)
    for line in rep.errors:
        print("ERROR " + line)
    print(f"{os.path.basename(args.room)}: {'FAILED' if rep.errors else 'OK'} "
          f"({len(rep.errors)} errors, {len(rep.warnings)} warnings)")
    sys.exit(1 if rep.errors else 0)


if __name__ == "__main__":
    main()
