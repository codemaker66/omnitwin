"""Shared geometry for surveyed-room configs (<slug>.room.json). Standard library only.

Frames (README.md): E57 is the capture's frame, Z up, metres. The planner frame is y up with
its origin at the centre of the room's floor. transform.quarterTurns k maps E57 offsets
X' = X - centre[0], Y' = Y - centre[1] to planner (x, z):
    k = 0: ( X', -Y')    k = 1: (-Y', -X')    k = 2: (-X',  Y')    k = 3: ( Y',  X')
and y = Z - floorZ. The tables below are exact (no trigonometry), so axis-aligned walls give
exact unit vectors and the Grand Hall's views come out bit for bit.

Walls: the outline's vertices run counter-clockwise seen from above; segment i runs from
vertex i to vertex i + 1 with the room on its left. Seen from inside, a wall's u runs left to
right, so u = 0 is at the segment's END vertex and u runs back towards its start.
"""
import json
import math

# (X', Y') from planner (x, z), and planner (x, z) from (X', Y'), per quarter turn.
_TO_E57 = {
    0: lambda x, z: (x, -z),
    1: lambda x, z: (-z, -x),
    2: lambda x, z: (-x, z),
    3: lambda x, z: (z, x),
}
_TO_PLANNER = {
    0: lambda X, Y: (X, -Y),
    1: lambda X, Y: (-Y, -X),
    2: lambda X, Y: (-X, Y),
    3: lambda X, Y: (Y, X),
}

# A `behind` edit with `like`: the width (metres) of the strip of wall, just beyond the edit's
# rectangle on the named side, whose median depth each row of the rectangle takes (the corners
# step, gate B26). check_room holds the strip to the wall.
BEHIND_STRIP = 0.10

# A `floor-patch` edit: how far inside its rectangle's edge (metres) the patch reaches full strength
# (the floor step, gate B29), as a wall's patch does over survey.atlas.featherTexels. check_room
# holds the rectangle, in whole texels, to one texel at full strength each way (floor_patch_least).
FLOOR_PATCH_FEATHER = 0.05


def thing_files(thing_id):
    """The two published files of one of the config's `things`: its mesh and its picture."""
    return f"thing-{thing_id}.bin", f"thing-{thing_id}.webp"


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def turns(room):
    return room["transform"]["quarterTurns"]


def to_planner(room, X, Y, Z=None):
    """Planner (x, z), or (x, y, z) when Z is given, of an E57 point."""
    t = room["transform"]
    x, z = _TO_PLANNER[turns(room)](X - t["centre"][0], Y - t["centre"][1])
    return (x, z) if Z is None else (x, Z - t["floorZ"], z)


def to_e57(room, x, z):
    """E57 (X, Y) of a planner (x, z) point."""
    t = room["transform"]
    dX, dY = _TO_E57[turns(room)](x, z)
    return (t["centre"][0] + dX, t["centre"][1] + dY)


def to_e57_dir(room, dx, dz):
    """E57 (X, Y) of a planner (x, z) direction."""
    return _TO_E57[turns(room)](dx, dz)


def walls(room):
    """Each segment as a wall frame: planner and E57 u axis, inward normal, length, anchors."""
    verts = room["walls"]["vertices"]
    segs = room["walls"]["segments"]
    n = len(verts)
    out = []
    for i, seg in enumerate(segs):
        a = verts[i]
        b = verts[(i + 1) % n]
        dx, dz = a[0] - b[0], a[1] - b[1]          # left to right seen from inside: b -> a
        length = math.hypot(dx, dz)
        u = (dx / length, dz / length) if length > 0 else (0.0, 0.0)
        normal = (-u[1], u[0])                     # left of the travel a -> b: into the room
        survey = seg.get("survey", {})
        corner = to_e57(room, b[0], b[1])
        out.append(dict(
            id=seg["id"], index=i, segment=seg, start=a, end=b, length=length, height=seg["height"],
            origin=b, u=u, normal=normal,
            cornerE57=corner, uE57=to_e57_dir(room, *u), normalE57=to_e57_dir(room, *normal),
            anchorE57=tuple(survey["anchorE57"]) if "anchorE57" in survey else corner,
            name=survey.get("name", seg["id"]), tiles=survey.get("tiles"),
        ))
    return out


def wall_map(room):
    return {w["id"]: w for w in walls(room)}


def opening_centre(room, opening, wmap=None):
    """u of an opening's centre on its wall: `centre`, or the projection of `centreE57` from
    the wall's corner (the outline's, not the survey anchor)."""
    if "centre" in opening:
        return opening["centre"]
    w = (wmap or wall_map(room))[opening["wall"]]
    X, Y = opening["centreE57"]
    cX, cY = w["cornerE57"]
    return (X - cX) * w["uE57"][0] + (Y - cY) * w["uE57"][1]


def opening_offset(room, opening, wmap=None):
    """Distance of `centreE57` in front of (+) or behind (-) its wall face; 0 for `centre`."""
    if "centre" in opening:
        return 0.0
    w = (wmap or wall_map(room))[opening["wall"]]
    X, Y = opening["centreE57"]
    cX, cY = w["cornerE57"]
    return (X - cX) * w["normalE57"][0] + (Y - cY) * w["normalE57"][1]


def opening_top(opening):
    shape = opening["headShape"]
    if shape == "semicircular":
        return opening["head"] + opening["width"] / 2
    if shape == "segmental":
        return opening["head"] + opening.get("headRise", 0.0)
    return opening["head"]


def outline_top(shape, centre, width, head, u, rise=None):
    """Height of an opening's (or glazed outline's) top at u: `head` for a square head; for a
    semicircular one the circle on the springing line; for a segmental one the circular arc
    through both springings that rises `rise` at the centre."""
    half = width / 2
    if shape == "semicircular":
        return head + math.sqrt(max(0.0, half * half - (u - centre) ** 2))
    if shape == "segmental":
        radius = (rise * rise + half * half) / (2 * rise)
        return head + rise - radius + math.sqrt(max(0.0, radius * radius - (u - centre) ** 2))
    return head


def resolve_u(room, ref, openings=None, wmap=None):
    """A uRef: a number, or {opening, offset} = that opening's centre + offset."""
    if isinstance(ref, (int, float)):
        return ref
    openings = openings or {o["id"]: o for o in room["openings"]}
    return opening_centre(room, openings[ref["opening"]], wmap) + ref["offset"]


def resolve_shift(room, ref, openings=None, wmap=None):
    """A shiftRef: a number, or {openingDelta: [a, b]} = centre(b) - centre(a)."""
    if isinstance(ref, (int, float)):
        return ref
    openings = openings or {o["id"]: o for o in room["openings"]}
    a, b = ref["openingDelta"]
    return opening_centre(room, openings[b], wmap) - opening_centre(room, openings[a], wmap)


def signed_area(vertices):
    """Area of the outline, positive when it runs counter-clockwise seen from above
    (from +x towards -z in the planner frame)."""
    s = 0.0
    n = len(vertices)
    for i in range(n):
        x0, z0 = vertices[i]
        x1, z1 = vertices[(i + 1) % n]
        s += x0 * z1 - x1 * z0
    return -0.5 * s


def point_in_polygon(vertices, x, z):
    """Strictly inside by ray casting (points on an edge may go either way)."""
    inside = False
    n = len(vertices)
    for i in range(n):
        x0, z0 = vertices[i]
        x1, z1 = vertices[(i + 1) % n]
        if (z0 > z) != (z1 > z):
            xc = x0 + (z - z0) * (x1 - x0) / (z1 - z0)
            if x < xc:
                inside = not inside
    return inside


def distance_to_outline(vertices, x, z):
    best = math.inf
    n = len(vertices)
    for i in range(n):
        x0, z0 = vertices[i]
        x1, z1 = vertices[(i + 1) % n]
        dx, dz = x1 - x0, z1 - z0
        L2 = dx * dx + dz * dz
        t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((x - x0) * dx + (z - z0) * dz) / L2))
        best = min(best, math.hypot(x - (x0 + t * dx), z - (z0 + t * dz)))
    return best


def box_planes(wall, u, d):
    """A box in a wall's frame (u metres along the wall from its left end, d metres before its
    plane) as four half-planes of the plan. A half-plane (a, b, c) holds the planner points with
    a * x + b * z >= c; (a, b) is a unit vector, so a point's a * x + b * z - c is its distance
    inside."""
    (ox, oz), (ux, uz), (nx, nz) = wall["origin"], wall["u"], wall["normal"]
    along, before = ox * ux + oz * uz, ox * nx + oz * nz
    return [(ux, uz, along + u[0]), (-ux, -uz, -(along + u[1])), (nx, nz, before + d[0]), (-nx, -nz, -(before + d[1]))]


def side_plane(wall, about, keep):
    """The half-plane on the `keep` side ('left' or 'right', seen from inside the room) of u = about in a wall's frame."""
    (ox, oz), (ux, uz) = wall["origin"], wall["u"]
    at = ox * ux + oz * uz + about
    return (ux, uz, at) if keep == "right" else (-ux, -uz, -at)


def reflect_plane(plane, wall, about):
    """A half-plane reflected in the line u = about of a wall's frame."""
    a, b, c = plane
    (ox, oz), (ux, uz) = wall["origin"], wall["u"]
    dot = a * ux + b * uz
    return (a - 2 * dot * ux, b - 2 * dot * uz, c - 2 * dot * (ox * ux + oz * uz + about))


def clip_polygon(polygon, plane):
    """The part of a convex polygon (planner x, z) inside a half-plane."""
    a, b, c = plane
    out = []
    for i, p in enumerate(polygon):
        q = polygon[(i + 1) % len(polygon)]
        sp, sq = a * p[0] + b * p[1] - c, a * q[0] + b * q[1] - c
        if sp >= 0:
            out.append(p)
        if (sp > 0 > sq) or (sp < 0 < sq):
            t = sp / (sp - sq)
            out.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
    return out


def planes_polygon(planes, reach=1000.0):
    """The convex polygon that half-planes bound together (within `reach` metres of the origin),
    or [] where they share no area."""
    polygon = [(-reach, -reach), (reach, -reach), (reach, reach), (-reach, reach)]
    for plane in planes:
        polygon = clip_polygon(polygon, plane)
        if len(polygon) < 3:
            return []
    area = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(polygon, polygon[1:] + polygon[:1])) / 2
    return polygon if abs(area) > 1e-9 else []


def length_inside(planes, p, q, margin):
    """The length of the part of segment pq that lies more than `margin` inside every half-plane."""
    t0, t1 = 0.0, 1.0
    for a, b, c in planes:
        sp, sq = a * p[0] + b * p[1] - c - margin, a * q[0] + b * q[1] - c - margin
        if sp <= 0 and sq <= 0:
            return 0.0
        if sp < 0:
            t0 = max(t0, sp / (sp - sq))
        elif sq < 0:
            t1 = min(t1, sp / (sp - sq))
    return max(0.0, t1 - t0) * math.hypot(q[0] - p[0], q[1] - p[1])


def thing_regions(room, thing, wmap=None):
    """Where in plan one of the config's `things` may stand, as (what, half-planes): its walls'
    boxes together; and with a mirror, the reflection of the side of them it keeps."""
    wmap = wmap or wall_map(room)
    planes = [plane for box in thing["walls"] for plane in box_planes(wmap[box["wall"]], box["u"], box["d"])]
    out = [("its walls' boxes", planes)]
    mirror = thing.get("mirror")
    if mirror:
        wall = wmap[mirror["wall"]]
        kept = planes + [side_plane(wall, mirror["about"], mirror["keep"])]
        out.append((f"the reflection of its {mirror['keep']} side", [reflect_plane(plane, wall, mirror["about"]) for plane in kept]))
    return out


def half_up(value):
    """Pixel count: nearest integer, halves up. Matches round() on the Grand Hall's wall
    tiles (none is a half) and the hand-set ceiling view (1588.5 -> 1589)."""
    return int(math.floor(value + 0.5))


def wall_views(room):
    """The orthographic elevation tiles render.mjs draws for each wall (views-walls.json).
    The arithmetic follows tools/grand-hall-survey/wall-views.py operation for operation, so
    the Grand Hall's file is reproduced bit for bit."""
    wv = room["survey"]["wallViews"]
    ppm = wv["ppm"]
    h0, h1 = wv["heightRange"]
    inset = wv["eyeInset"]
    floor = room["transform"]["floorZ"]
    wmap = wall_map(room)
    order = wv.get("order") or [s["id"] for s in room["walls"]["segments"]]
    views = []
    for wall_id in order:
        w = wmap[wall_id]
        tiles = w["tiles"] or max(1, math.ceil(w["length"] / wv["tileMaxLength"]))
        tile_len = w["length"] / tiles
        start, u, normal = w["anchorE57"], w["uE57"], w["normalE57"]
        for t in range(tiles):
            u0 = t * tile_len
            uc = u0 + tile_len / 2
            cx = start[0] + u[0] * uc
            cy = start[1] + u[1] * uc
            zc = floor + (h0 + h1) / 2
            # camera `inset` metres inside the room, looking at the wall
            ex = cx + normal[0] * inset
            ey = cy + normal[1] * inset
            views.append(dict(name=f"wall-{w['name']}-{t}", eye=[ex, ey, zc], target=[cx, cy, zc], up=[0, 0, 1],
                              size=[tile_len, h1 - h0], pixels=[half_up(tile_len * ppm), half_up((h1 - h0) * ppm)],
                              near=wv["near"], far=wv["far"], modes=list(wv["modes"]), wall=w["name"], tile=t,
                              tiles=tiles, u0=u0))
    return views


def bounding_box(room):
    """(x0, x1, z0, z1) of the outline in the planner frame."""
    verts = room["walls"]["vertices"]
    xs = [v[0] for v in verts]
    zs = [v[1] for v in verts]
    return min(xs), max(xs), min(zs), max(zs)


def floor_photo_size(room):
    """(columns, rows) of the floor photograph a config with survey.floorPhoto.ppm lays: whole texels
    of 1 / ppm metres over the outline's bounding box, the columns along planner +x from the box's
    lowest x and the rows from its highest z down, so the photograph ends up to half a texel short
    of or past the box's other two sides (surfaces.floor_grid's count, which the tests hold this to)."""
    ppm = float(room["survey"]["floorPhoto"]["ppm"])
    x0, x1, z0, z1 = bounding_box(room)
    return int(round((x1 - x0) * ppm)), int(round((z1 - z0) * ppm))


def floor_patch_texels(x0, z1, ppm, xa, xb, za, zb, dx, dz):
    """A `floor-patch` in whole texels of a floor photograph whose columns run along planner +x from
    x0 and whose rows run from planner z1 down, ppm texels a metre: (c0, c1, r0, r1, sc, sr). The
    rectangle xa..xb by za..zb (planner metres) is columns c0 up to c1 and rows r0 up to r1, the
    second of each not counted, and its texel at (row, column) takes the one at (row + sr,
    column + sc): the offset dx along x and dz along z.

    Each of the four edges and each part of the offset is rounded to a whole texel on its own, so
    the texels can be one wider or narrower than the metres say and their source one nearer or
    further. floor.patch_floor lays these texels and check_room holds these to the photograph: this
    is the one working out of them, so the two never differ about which texels a patch is."""
    c0, c1 = int(round((xa - x0) * ppm)), int(round((xb - x0) * ppm))
    r0, r1 = int(round((z1 - zb) * ppm)), int(round((z1 - za) * ppm))
    return c0, c1, r0, r1, int(round(dx * ppm)), -int(round(dz * ppm))    # rows run from +z: + dz is up the image


def floor_patch_least(ppm):
    """The fewest texels across (each way) a `floor-patch` rectangle can have and still lay one of
    them at full strength. Texel i of n across takes min(i, n - 1 - i) / (FLOOR_PATCH_FEATHER x ppm)
    of its source, and never more than all of it (floor.patch_floor's ramp): nothing on the edge's
    own texel. So the middle texel takes all of its source from n = 2 x (the feather in texels,
    rounded up to a whole one) + 1: 13 texels at 120 a metre, 11 at 100, 3 at 20."""
    return 2 * math.ceil(FLOOR_PATCH_FEATHER * ppm) + 1


def _plain(value):
    """A direction component as JSON writes it: an integral value as an int (never -0)."""
    return int(value) if float(value).is_integer() else value


def ceiling_view(room):
    """One view looking straight up over the outline's bounding box (views-ceiling.json).
    The camera's up is planner +z, so every room's image has the Grand Hall's orientation:
    image right is planner +x and image up planner +z (for the Grand Hall, E57 -X and E57 +Y).
    The view's size is therefore (x span, z span) whatever the room's quarter turns."""
    cv = room["survey"]["ceilingView"]
    x0, x1, z0, z1 = bounding_box(room)
    X, Y = to_e57(room, (x0 + x1) / 2, (z0 + z1) / 2)
    span_x, span_z = x1 - x0, z1 - z0
    size = [span_x, span_z]
    up = [_plain(c) for c in to_e57_dir(room, 0, 1)] + [0]
    eye_z = room["transform"]["floorZ"] + cv["eyeHeight"]
    ppm = cv["ppm"]
    return dict(name=cv["name"], eye=[X, Y, eye_z], target=[X, Y, eye_z + 1.0], up=up, size=size,
                pixels=[half_up(size[0] * ppm), half_up(size[1] * ppm)], near=cv["near"], far=cv["far"],
                modes=list(cv["modes"]))


def corner_convex(room):
    """Per outline vertex: True at a convex corner (every corner of a rectangle), False at a
    reflex one, where the outline steps out of the room (into a bay or recess). The outline runs
    counter-clockwise seen from above (signed_area > 0), so a vertex is reflex when the cross
    product of its incoming and outgoing edges, in (x, z), is positive. A straight-through
    vertex counts as convex. Vertex i is the right end (u = length) of segment i and the left
    end (u = 0) of segment i - 1."""
    verts = room["walls"]["vertices"]
    n = len(verts)
    out = []
    for i in range(n):
        a, b, c = verts[i - 1], verts[i], verts[(i + 1) % n]
        e1 = (b[0] - a[0], b[1] - a[1])
        e2 = (c[0] - b[0], c[1] - b[1])
        out.append(e1[0] * e2[1] - e1[1] * e2[0] <= 0)
    return out


def wall_views_bytes(room):
    """views-walls.json as the Grand Hall's generator writes it: indent 1, no final newline, LF."""
    return json.dumps(wall_views(room), indent=1).encode("utf-8")


def ceiling_view_bytes(room):
    """views-ceiling.json as committed: one compact line and a final newline, LF."""
    return (json.dumps([ceiling_view(room)], separators=(",", ":")) + "\n").encode("utf-8")
