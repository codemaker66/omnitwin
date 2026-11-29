"""Things: what stands in a room and stays in its picture (a grand piano, a sideboard), cut from
the scan's own textured mesh (gate B28).

The walls' photographs put the wall back behind such a thing (the `patch` and `behind` edits), so
the survey's own files hold no trace of it. This step publishes the thing itself beside them: its
triangles as the scan's mesh has them (data/mesh, the dump the inputs step writes: positions,
indices, a texture position and a texture page for every corner, the pages as pictures), in the
room's planner frame, with the pages it uses packed into one picture. A reader draws it where it
stood. The config's `things` say where each one stands; nothing here knows a piano from a chair.

For each thing, in this order:
  cut      the triangles whose three corners lie in every named wall's box (u along the wall from
           its left end, d before its plane) and in the height range. The config starts each box
           some centimetres before the wall's plane: what stands nearer is the wall's own (a dado's
           mouldings, its rail), and the wall's relief already carries it.
  floor    a triangle wholly within FLOOR of the floor is the floor's; so is one that touches the
           floor (a corner within FLOOR) and lies within 45 degrees of level: the floor as the
           mesh draws it up to a foot or a frame that stands on it. A leg's own faces stand
           steeper than that and stay, down to the floor.
  seen     a triangle the scan has no picture of is left out. The mesh gives a face it
           photographed a steady number of texels a metre (the Saloon's, about 83) and a face it
           never saw one texel or a sliver, which draws as a shard of one colour. A triangle with
           less than NO_PICTURE of the cut's own density (its median by area) is such a face.
  drop     a triangle whose centre lies in one of the `drop` boxes is left out: something else
           that stood inside the thing's box (boxes in the first wall's frame).
  pieces   corners within WELD of each other are one, and a connected piece of less than
           `leastArea` is left out: a scrap of something else the box caught, or one the drop
           boxes cut loose.
  mirror   where the scan saw only one side of a symmetrical thing: the thing is cut on the plane
           u = about of a named wall, the named side is kept, and its reflection stands in for the
           other. A triangle that crosses the plane is cut ON it, its new corners taking a
           position and a texture position along the edge they lie on, and an edge two triangles
           share is cut once; the reflection uses those very corners, so the two halves meet with
           no gap and no doubled corner. The reflection's triangles run the other way round, so
           that both halves face outwards.
  holes    an open loop of edges no longer round than `closeHoles` is closed with a fan to its
           middle, each triangle coloured along the edge it stands on. A longer loop is left open:
           the back a thing turns to its wall and its underside were never scanned.
  picture  the texture pages the thing uses, side by side in one picture. Of each page only the
           thing's own texels are kept (a page of the scan holds many parts of the room; the
           rest takes the nearest of the thing's own colours), and each page has GUTTER texels
           of its own edge repeated round it: the scan's mesh draws each page on its own, and a
           face that reaches its page's edge would otherwise be coloured from the page beside it
           wherever the picture is drawn smaller or at a slant.
  files    proj/thing-<id>.bin and proj/thing-<id>.webp, and proj/things.json for all of them:
           what was cut, kept, left out and repaired, and each file's size and SHA-256.

The mesh file is "VTH1", then three little-endian uint32 (the corners, the triangles, and the
bytes of an index: 2 for 65,535 corners or fewer, else 4), the corners' positions (float32 x y z
in the planner frame, metres), their texture positions (float32 u v, v UP from the picture's
bottom), then the triangles' indices, and zero bytes up to a multiple of four. read_mesh() refuses
what the web's reader refuses (a wrong magic, a file that is not padded or runs on past its end,
an index past the corners, a position or a texture position that is not a finite number), and the
step reads back each file it writes.

Nothing here draws on a clock, a random number or the order of a folder: the same mesh and the
same config give the same bytes (the picture's, for one build of Pillow).
"""
import collections
import hashlib
import json
import os
import struct

import numpy as np
from PIL import Image, ImageDraw

import roomlib

MAGIC = b"VTH1"
HEADER = 16                 # the magic and three uint32
SOURCE = "scan-mesh"        # the record's word for where a thing's triangles came from
REPORT = "things.json"      # in proj/, beside the files it describes
SCAN = os.path.join("data", "mesh")
WELD = 0.002                # metres: corners nearer than this are one corner (the mesh repeats a corner where its texture is cut)
ON_PAGE = 1e-6              # how far past its page's edge (0 and 1) a texture position may lie and still be on it
FLOOR = 0.02                # metres: a triangle wholly below this is the floor's own
LEVEL = 0.7                 # the upright part of a unit normal from which a face lies within 45 degrees of level (cos 45 is 0.707)
NO_PICTURE = 0.3            # a triangle with less than this share of the cut's own texels a metre has no picture of its own
ON_PLANE = 1e-9             # metres: a corner this near a mirror's plane lies on it
GUTTER = 8                  # texels of a page's own edge repeated round it in the packed picture (the atlas's and the detail tiles' gutter)
OWN_MARGIN = 2              # texels round a triangle's place in its page that count as the mesh's own
PICTURE_QUALITY = 90        # WebP, as the page pictures were encoded once already

# A mesh: for every corner a position (E57, metres), a texture position in its page (u from the
# left, v from the TOP, as the dump has them) and the page's number; and the triangles' corners.
Mesh = collections.namedtuple("Mesh", "P UV page tris")


# --- cutting -------------------------------------------------------------------------------------------

def wall_coordinates(wall, P):
    """(u, d) of E57 positions in a wall's frame (roomlib.walls): u metres along the wall from its
    left end as seen from inside, d metres before its plane, into the room."""
    rel = P[:, :2] - np.array(wall["cornerE57"], float)
    return rel @ np.array(wall["uE57"], float), rel @ np.array(wall["normalE57"], float)


def in_boxes(P, floor_z, boxes, y_range):
    """Which positions lie in every wall's box and in the height range. A box is (wall, (u0, u1), (d0, d1))."""
    y = P[:, 2] - floor_z
    keep = (y >= y_range[0]) & (y <= y_range[1])
    for wall, (u0, u1), (d0, d1) in boxes:
        u, d = wall_coordinates(wall, P)
        keep &= (u >= u0) & (u <= u1) & (d >= d0) & (d <= d1)
    return keep


def cut(P, tris, floor_z, boxes, y_range):
    """The triangles whose three corners all lie in the boxes."""
    return tris[in_boxes(P, floor_z, boxes, y_range)[tris].all(axis=1)]


def triangle_areas(P, tris):
    a, b, c = P[tris[:, 0]], P[tris[:, 1]], P[tris[:, 2]]
    return np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2


def upright(P, tris):
    """How far each triangle lies from standing: the size of its unit normal's upward part, 1 for a
    level face (whichever way up it is wound) and 0 for one that stands. A triangle without area
    counts as standing."""
    a, b, c = P[tris[:, 0]], P[tris[:, 1]], P[tris[:, 2]]
    normal = np.cross(b - a, c - a)
    length = np.linalg.norm(normal, axis=1)
    return np.abs(normal[:, 2]) / np.where(length > 0, length, np.inf)


def off_floor(P, tris, floor_z):
    """The triangles that are not the floor's. The floor's are those wholly within FLOOR of it, and
    those that touch it (a corner within FLOOR) and lie within 45 degrees of level (LEVEL): where a
    foot or a frame stands on the floor the mesh draws the floor up to it, in the floor's own
    picture. A face that stands (a leg's side) stays, down to the floor."""
    low = (P[:, 2] - floor_z)[tris] < FLOOR
    return tris[~(low.all(axis=1) | (low.any(axis=1) & (upright(P, tris) >= LEVEL)))]


def pictured(P, UV, tris):
    """Which triangles the scan has a picture of. A triangle's texels a metre are the square root
    of its picture's area (in its page, whose side is 1) over its own area; the scan gives every
    face it photographed about the same, and a face it never saw next to none (its corners share
    a texel, or lie along a line of them). A triangle with less than NO_PICTURE of the median of
    them all (by area, so that many small triangles do not outvote a few large ones) has none.
    Where the median itself is nothing (a mesh with no picture at all, or one whose triangles
    have no area), every triangle is kept: there is nothing to measure against."""
    area = triangle_areas(P, tris)
    a, b, c = UV[tris[:, 0]], UV[tris[:, 1]], UV[tris[:, 2]]
    picture = np.abs((b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1])) / 2
    density = np.sqrt(picture / np.where(area > 0, area, np.inf))
    order = np.lexsort((np.arange(len(tris)), density))             # by density; equal ones in the order given
    total = float(area.sum())
    if total <= 0:
        return np.ones(len(tris), bool)
    median = float(density[order][np.searchsorted(np.cumsum(area[order]), total / 2)])
    return density >= NO_PICTURE * median


def welded(P, tris):
    """Each triangle's corners as joined corners: two corners within WELD of each other are one, and
    so are two joined through others between them. It is a distance, not a grid: the scan repeats
    a corner wherever its texture is cut, each page's copy rounded on that page's own steps (the
    Saloon's copies stand up to 1.4 mm apart), and copies sorted into cells of a grid would be
    parted wherever a cell's edge fell between them, a different seam for every place the mesh
    might stand. Only the corners the triangles use are looked at."""
    from scipy.sparse import coo_matrix  # noqa: PLC0415 - only this step needs scipy
    from scipy.sparse.csgraph import connected_components  # noqa: PLC0415
    from scipy.spatial import cKDTree  # noqa: PLC0415
    used, place = np.unique(tris.reshape(-1), return_inverse=True)
    near = cKDTree(P[used]).query_pairs(WELD, output_type="ndarray")
    _, joined = connected_components(coo_matrix((np.ones(len(near), bool), (near[:, 0], near[:, 1])), shape=(len(used), len(used))), directed=False)
    return joined[place].reshape(-1, 3)


def pieces(P, tris):
    """The connected pieces of some triangles, joined wherever two share a corner (welded): each
    triangle's piece, and each piece's area in square metres, the largest piece first."""
    from scipy.sparse import coo_matrix  # noqa: PLC0415 - only this step needs scipy
    from scipy.sparse.csgraph import connected_components  # noqa: PLC0415
    joined = welded(P, tris)
    count = int(joined.max()) + 1
    rows = np.concatenate([joined[:, 0], joined[:, 0]])
    cols = np.concatenate([joined[:, 1], joined[:, 2]])
    _, of_corner = connected_components(coo_matrix((np.ones(len(rows), bool), (rows, cols)), shape=(count, count)), directed=False)
    label = of_corner[joined[:, 0]]
    area = np.bincount(label, weights=triangle_areas(P, tris), minlength=int(of_corner.max()) + 1)
    order = np.lexsort((np.arange(len(area)), -area))          # largest first; equal areas in the order scipy found them
    rank = np.empty(len(order), np.int64)
    rank[order] = np.arange(len(order))
    return rank[label], area[order]


def outside_boxes(P, tris, floor_z, wall, drops):
    """Which triangles have their centre in none of the drop boxes ({u, d, y} in the wall's frame)."""
    u, d = wall_coordinates(wall, P)
    cu, cd, cy = u[tris].mean(axis=1), d[tris].mean(axis=1), (P[:, 2] - floor_z)[tris].mean(axis=1)
    keep = np.ones(len(tris), bool)
    for box in drops:
        (u0, u1), (d0, d1), (y0, y1) = box["u"], box["d"], box["y"]
        keep &= ~((cu >= u0) & (cu <= u1) & (cd >= d0) & (cd <= d1) & (cy >= y0) & (cy <= y1))
    return keep


def compact(mesh):
    """The mesh with only the corners its triangles use, in their old order, and which they were."""
    used, inverse = np.unique(mesh.tris, return_inverse=True)
    return Mesh(mesh.P[used], mesh.UV[used], mesh.page[used], inverse.reshape(-1, 3).astype(np.int64)), used


# --- the mirror ----------------------------------------------------------------------------------------

def clip(mesh, s):
    """The part of a mesh on the side of a plane where `s` is not negative (`s`: every corner's
    distance from the plane, metres). A triangle that crosses the plane is cut on it: one or two
    triangles are left, with a new corner where each of its edges crosses, whose position and
    texture position are the edge's own at that point. An edge is cut once however many triangles
    share it (and always from its lower-numbered corner, so the cut does not depend on which
    triangle came first). A triangle that only touches the plane from the far side is left out.
    Returns the clipped mesh and which of its corners lie on the plane."""
    s = np.where(np.abs(s) <= ON_PLANE, 0.0, np.asarray(s, float))
    side = s[mesh.tris]
    whole = (side >= 0).all(axis=1)
    crossing = ~whole & (side > 0).any(axis=1)
    count = len(mesh.P)
    new_P, new_UV, new_page, cuts = [], [], [], {}

    def cut_edge(a, b):
        low, high = (a, b) if a < b else (b, a)
        if (low, high) not in cuts:
            t = s[low] / (s[low] - s[high])
            cuts[(low, high)] = count + len(new_P)
            new_P.append(mesh.P[low] + t * (mesh.P[high] - mesh.P[low]))
            new_UV.append(mesh.UV[low] + t * (mesh.UV[high] - mesh.UV[low]))
            new_page.append(mesh.page[low])
        return cuts[(low, high)]

    made = []
    for tri in mesh.tris[crossing]:
        ring = []
        for k in range(3):
            a, b = int(tri[k]), int(tri[(k + 1) % 3])
            if s[a] >= 0:
                ring.append(a)
            if s[a] * s[b] < 0:
                ring.append(cut_edge(a, b))
        made += [[ring[0], ring[i], ring[i + 1]] for i in range(1, len(ring) - 1)]
    on_plane = np.concatenate([s == 0, np.ones(len(new_P), bool)])
    whole_mesh = Mesh(np.concatenate([mesh.P, np.array(new_P, float).reshape(-1, 3)]),
                      np.concatenate([mesh.UV, np.array(new_UV, float).reshape(-1, 2)]),
                      np.concatenate([mesh.page, np.array(new_page, mesh.page.dtype)]),
                      np.concatenate([mesh.tris[whole], np.array(made, np.int64).reshape(-1, 3)]))
    clipped, used = compact(whole_mesh)
    return clipped, on_plane[used]


def reflect(mesh, on_plane, origin, direction):
    """A mesh that ends on a plane, together with its reflection in it. `origin` is a point of the
    plane and `direction` its unit normal. A corner on the plane is its own reflection, so both
    halves use it; every other corner gets a twin with the same texture position. The reflected
    triangles run the other way round (a reflection turns a triangle's face inside out). A
    triangle that lies in the plane is its own reflection and is kept once."""
    count = len(mesh.P)
    off = (mesh.P - origin) @ direction
    twin = np.where(on_plane, np.arange(count), count + np.cumsum(~on_plane) - 1)
    turned = twin[mesh.tris][:, [0, 2, 1]]
    flat = on_plane[mesh.tris].all(axis=1)
    return Mesh(np.concatenate([mesh.P, (mesh.P - 2.0 * off[:, None] * direction)[~on_plane]]),
                np.concatenate([mesh.UV, mesh.UV[~on_plane]]),
                np.concatenate([mesh.page, mesh.page[~on_plane]]),
                np.concatenate([mesh.tris, turned[~flat]]))


def mirror(mesh, wall, about, keep):
    """The mesh's `keep` side ('left' or 'right', seen from inside the room) of the plane u = about
    in a wall's frame, with its reflection for the other side; and what was done, in numbers."""
    direction = np.array([wall["uE57"][0], wall["uE57"][1], 0.0])
    origin = np.array([wall["cornerE57"][0], wall["cornerE57"][1], 0.0]) + about * direction
    s = (mesh.P - origin) @ direction
    half, on_plane = clip(mesh, s if keep == "right" else -s)
    both = reflect(half, on_plane, origin, direction)
    return both, dict(trianglesBefore=int(len(mesh.tris)), trianglesKept=int(len(half.tris)), cornersOnThePlane=int(on_plane.sum()))


# --- small holes -----------------------------------------------------------------------------------------

def open_loops(P, tris):
    """The closed loops of open edges (an edge only one triangle has, corners welded) and how many
    open edges are in no such loop. A loop is a list of edges (a, b), each as its own triangle
    runs it, so the hole lies on the edge's right seen from outside. A loop is taken only where
    it is plain: at every corner on it one open edge arrives and one leaves. Where open edges
    fork, meet or stop (the mesh folds on itself, or triangles face opposite ways), they are
    counted and left alone."""
    joined = welded(P, tris)
    proper = (joined[:, 0] != joined[:, 1]) & (joined[:, 1] != joined[:, 2]) & (joined[:, 2] != joined[:, 0])
    ja, jb = joined[proper].reshape(-1), joined[proper][:, [1, 2, 0]].reshape(-1)
    ca, cb = tris[proper].reshape(-1), tris[proper][:, [1, 2, 0]].reshape(-1)
    key = np.minimum(ja, jb) * (int(joined.max()) + 1) + np.maximum(ja, jb)
    _, inverse, uses = np.unique(key, return_inverse=True, return_counts=True)
    is_open = uses[inverse.reshape(-1)] == 1
    ja, jb, ca, cb = ja[is_open], jb[is_open], ca[is_open], cb[is_open]
    leaves, arrives = collections.Counter(ja.tolist()), collections.Counter(jb.tolist())
    onward = {int(a): i for i, a in enumerate(ja) if leaves[int(a)] == 1 and arrives.get(int(a), 0) == 1}
    seen = np.zeros(len(ja), bool)
    loops, in_loops = [], 0
    for first in range(len(ja)):
        ring, i = [], first
        while i is not None and not seen[i]:
            seen[i] = True
            ring.append(i)
            i = onward.get(int(jb[i]))
        if ring and i == first:
            loops.append([(int(ca[k]), int(cb[k])) for k in ring])
            in_loops += len(ring)
    return loops, int(len(ja) - in_loops)


def close_holes(mesh, longest):
    """The mesh with every plain open loop of at most `longest` metres round closed, and what was
    done. A loop is closed with a fan: one triangle on each of its edges, meeting at the middle of
    the loop's corners. Each triangle takes its colour from its own edge (its third corner's
    texture position is the middle of the edge's two), so the hole is filled with the colours of
    its rim and no triangle reaches across the picture from one page to another."""
    loops, loose = open_loops(mesh.P, mesh.tris)
    P, UV, page, tris = [], [], [], []
    closed, left = [], []
    for ring in loops:
        a, b = np.array([e[0] for e in ring]), np.array([e[1] for e in ring])
        round_it = float(np.linalg.norm(mesh.P[b] - mesh.P[a], axis=1).sum())
        if round_it > longest:
            left.append(round_it)
            continue
        closed.append(round_it)
        middle = mesh.P[a].mean(axis=0)
        for ea, eb in ring:
            tris.append([eb, ea, len(mesh.P) + len(P)])
            P.append(middle)
            UV.append((mesh.UV[ea] + mesh.UV[eb]) / 2)
            page.append(mesh.page[ea])
    out = Mesh(np.concatenate([mesh.P, np.array(P, float).reshape(-1, 3)]),
               np.concatenate([mesh.UV, np.array(UV, float).reshape(-1, 2)]),
               np.concatenate([mesh.page, np.array(page, mesh.page.dtype)]),
               np.concatenate([mesh.tris, np.array(tris, np.int64).reshape(-1, 3)]))
    return out, dict(longest=longest, closed=len(closed), trianglesAdded=len(tris),
                     longestClosed=round(max(closed), 3) if closed else None,
                     leftOpen=len(left), shortestLeftOpen=round(min(left), 3) if left else None, looseEdges=loose)


# --- one thing -------------------------------------------------------------------------------------------

def build(cfg, scan, thing):
    """One of a config's things out of the scan's mesh: (mesh, facts). The mesh is in the scan's
    frame with each corner's texture position in its own page; `facts` counts what each stage
    took and left. Refuses, by the thing's id, a box that holds none of the mesh and a thing none
    of whose pieces is as large as its `leastArea`."""
    wmap = roomlib.wall_map(cfg)
    floor_z = cfg["transform"]["floorZ"]
    boxes = [(wmap[b["wall"]], b["u"], b["d"]) for b in thing["walls"]]
    tris = cut(scan.P, scan.tris, floor_z, boxes, thing["y"])
    if not len(tris):
        raise SystemExit(f"thing {thing['id']}: its box holds no triangle of the scan's mesh (walls "
                         f"{', '.join(b['wall'] for b in thing['walls'])}, y {thing['y'][0]:g}..{thing['y'][1]:g}): nothing to cut")
    in_box = len(tris)
    tris = off_floor(scan.P, tris, floor_z)
    floor_count = in_box - len(tris)
    if not len(tris):
        raise SystemExit(f"thing {thing['id']}: its box holds only the floor (every triangle lies within {FLOOR * 100:g} cm of it, or touches it and lies level)")
    seen = pictured(scan.P, scan.UV, tris)
    tris = tris[seen]
    drops = thing.get("drop", [])
    keep = outside_boxes(scan.P, tris, floor_z, boxes[0][0], drops)
    facts = dict(cut=dict(triangles=int(in_box), ofTheFloor=int(floor_count), withoutPicture=int((~seen).sum())),
                 drop=dict(boxes=len(drops), triangles=int((~keep).sum())))
    tris = tris[keep]
    if not len(tris):
        raise SystemExit(f"thing {thing['id']}: its drop boxes leave nothing of it")
    label, area = pieces(scan.P, tris)
    large = area >= thing["leastArea"]
    if not large.any():
        raise SystemExit(f"thing {thing['id']}: its largest piece is {area[0]:.3f} m2, less than its leastArea {thing['leastArea']:g}")
    tris = tris[large[label]]
    facts["pieces"] = dict(leastArea=thing["leastArea"], kept=int(large.sum()), dropped=int((~large).sum()),
                           keptArea=round(float(area[large].sum()), 4), droppedArea=round(float(area[~large].sum()), 4),
                           largestDropped=round(float(area[~large].max()), 4) if (~large).any() else None)
    across = scan.page[tris]
    if (across.min(axis=1) != across.max(axis=1)).any():
        raise SystemExit(f"thing {thing['id']}: a triangle's corners lie on two texture pages: the mesh dump is not one this step can colour")
    mesh, _ = compact(Mesh(scan.P, scan.UV, scan.page, tris))
    if ((mesh.UV < -ON_PAGE) | (mesh.UV > 1 + ON_PAGE)).any():
        raise SystemExit(f"thing {thing['id']}: a corner's texture position lies outside its page (u and v from 0 to 1): the scan's mesh "
                         "repeats a page there, and this step packs each page once")
    repair = dict(mirror=None, holes=None)
    if "mirror" in thing:
        m = thing["mirror"]
        mesh, did = mirror(mesh, wmap[m["wall"]], m["about"], m["keep"])
        repair["mirror"] = dict(wall=m["wall"], about=m["about"], keep=m["keep"], **did)
        if not len(mesh.tris):
            raise SystemExit(f"thing {thing['id']}: nothing of it lies on the {m['keep']} of u = {m['about']:g} on wall {m['wall']}")
    if "closeHoles" in thing:
        mesh, repair["holes"] = close_holes(mesh, thing["closeHoles"])
    facts["repair"] = repair
    facts["area"] = round(float(triangle_areas(mesh.P, mesh.tris).sum()), 4)
    return mesh, facts


# --- the picture and the file ------------------------------------------------------------------------------

def page_grid(count):
    """(columns, rows) of the picture that holds `count` pages: as square as it comes."""
    columns = int(np.ceil(np.sqrt(count)))
    return columns, int(np.ceil(count / columns))


def own_texels(mesh, number, side):
    """Which texels of one texture page (a square of `side` texels) the mesh's triangles on that
    page lie over: each triangle's place in the page with its outline, and OWN_MARGIN texels
    round it (a sample between texels reads its neighbours too)."""
    from scipy.ndimage import binary_dilation  # noqa: PLC0415 - only this step needs scipy
    mask = Image.new("1", (side, side), 0)
    draw = ImageDraw.Draw(mask)
    for tri in mesh.tris[mesh.page[mesh.tris[:, 0]] == number]:
        draw.polygon([(float(u) * side, float(v) * side) for u, v in np.clip(mesh.UV[tri], 0, 1)], fill=1, outline=1)
    return binary_dilation(np.asarray(mask, bool), iterations=OWN_MARGIN)


def only_its_own(image, own):
    """A page with every texel that is not the mesh's own given the colour of the nearest one that
    is. A page of the scan holds many parts of the room side by side, and a thing uses a few
    patches of it: the rest is not the thing's to publish, and its colours would run into the
    thing's wherever the picture is drawn smaller. The mesh's own texels are not changed."""
    from scipy.ndimage import distance_transform_edt  # noqa: PLC0415
    if own.all() or not own.any():
        return image
    _, (rows, columns) = distance_transform_edt(~own, return_indices=True)
    return image[rows, columns]


def pack(mesh, load_page):
    """The pages a mesh uses, side by side in one picture in page order (a row fills from the left,
    rows from the top), and every corner's place in it: u from the left, v UP from the bottom,
    each 0 to 1. Of each page only the mesh's own texels are kept (own_texels, only_its_own).
    Each page lies in a cell GUTTER texels wider all round, the gutter filled with the page's
    own nearest edge texel, so that a sample taken at a page's edge (the picture drawn smaller,
    or at a slant) finds that page's colour and not its neighbour's. `load_page(number)` gives a
    page as an (h, w, 3) uint8 array; the pages must be squares of one size. Returns (picture,
    uv, the pages in picture order)."""
    used = sorted({int(p) for p in mesh.page})
    columns, rows = page_grid(len(used))
    side = load_page(used[0]).shape[0]
    cell = side + 2 * GUTTER
    picture = np.zeros((rows * cell, columns * cell, 3), np.uint8)
    place = {}
    for i, number in enumerate(used):
        image = load_page(number)
        if image.shape != (side, side, 3):
            raise SystemExit(f"texture page {number} is {image.shape[1]} x {image.shape[0]}, not {side} x {side} like page {used[0]}")
        image = only_its_own(image, own_texels(mesh, number, side))
        row, column = divmod(i, columns)
        picture[row * cell:(row + 1) * cell, column * cell:(column + 1) * cell] = np.pad(image, ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0)), mode="edge")
        place[number] = (row, column)
    at = np.array([place[int(p)] for p in mesh.page], float).reshape(-1, 2)
    uv = np.empty((len(mesh.P), 2))
    uv[:, 0] = (at[:, 1] * cell + GUTTER + np.clip(mesh.UV[:, 0], 0, 1) * side) / (columns * cell)
    uv[:, 1] = 1 - (at[:, 0] * cell + GUTTER + np.clip(mesh.UV[:, 1], 0, 1) * side) / (rows * cell)
    return picture, uv, used


def planner_positions(cfg, P):
    """E57 positions in the room's planner frame (x, y up, z), as the file's float32."""
    x, y, z = roomlib.to_planner(cfg, P[:, 0], P[:, 1], P[:, 2])
    return np.stack([x, y, z], axis=1).astype(np.float32)


def index_width(vertices):
    """Bytes an index takes: 2 for 65,535 corners or fewer, as the web's reader asks (so no index is
    0xFFFF, which a 16-bit index buffer may not hold as a corner's number), else 4."""
    return 2 if vertices <= 65535 else 4


def mesh_length(vertices, triangles, width=None):
    """The length in bytes of the mesh file of that many corners and triangles."""
    width = width or index_width(vertices)
    return HEADER + 20 * vertices + -(-3 * triangles * width // 4) * 4


def mesh_bytes(positions, uvs, tris):
    """The mesh file (see the module's note): positions (n, 3) and uvs (n, 2) as float32, triangles (m, 3)."""
    count = len(positions)
    width = index_width(count)
    data = (MAGIC + struct.pack("<3I", count, len(tris), width) + np.asarray(positions, "<f4").tobytes()
            + np.asarray(uvs, "<f4").tobytes() + np.asarray(tris, "<u2" if width == 2 else "<u4").tobytes())
    return data + b"\0" * (-len(data) % 4)


def read_mesh(data):
    """A mesh file as a reader takes it: (positions, uvs, triangles), or ValueError with what is
    wrong. The refusals are the web reader's (thing-mesh.ts)."""
    if len(data) < HEADER or data[:4] != MAGIC:
        raise ValueError(f"not a {MAGIC.decode()} file")
    count, triangles, width = struct.unpack_from("<3I", data, 4)
    if width not in (2, 4):
        raise ValueError(f"an index of {width} bytes (2 or 4)")
    if len(data) != mesh_length(count, triangles, width):
        raise ValueError(f"{len(data)} bytes, but {count} corners and {triangles} triangles of {width}-byte indices take {mesh_length(count, triangles, width)}")
    positions = np.frombuffer(data, "<f4", count * 3, HEADER).reshape(count, 3)
    uvs = np.frombuffer(data, "<f4", count * 2, HEADER + 12 * count).reshape(count, 2)
    tris = np.frombuffer(data, "<u2" if width == 2 else "<u4", triangles * 3, HEADER + 20 * count).reshape(triangles, 3)
    if triangles and int(tris.max()) >= count:
        raise ValueError(f"an index {int(tris.max())} past the last of {count} corners")
    if not np.isfinite(positions).all():
        raise ValueError("a position that is not a finite number")
    if not np.isfinite(uvs).all():
        raise ValueError("a texture position that is not a finite number")
    return positions, uvs, tris


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def entry(thing, positions, tris, facts, files):
    """One thing's entry in proj/things.json. Its first keys are the record's (survey.json's
    `things` block takes them as they stand); `config` is the thing as the config gave it, so a
    later publish can tell a file cut for another box; `files` is each file's size and SHA-256."""
    mesh_name, picture_name = roomlib.thing_files(thing["id"])
    return dict(id=thing["id"], name=thing["name"], mesh=mesh_name, picture=picture_name,
                vertices=int(len(positions)), triangles=int(len(tris)),
                bounds=dict(min=[float(v) for v in positions.min(axis=0)], max=[float(v) for v in positions.max(axis=0)]),
                source=SOURCE, **facts, config=thing, files=files)


# --- the step ------------------------------------------------------------------------------------------------

def load_scan(folder=SCAN):
    """The scan's mesh as dump-mesh.mjs writes it."""
    P = np.fromfile(os.path.join(folder, "positions.f32"), np.float32).reshape(-1, 3).astype(np.float64)
    tris = np.fromfile(os.path.join(folder, "indices.u32"), np.uint32).reshape(-1, 3).astype(np.int64)
    UV = np.fromfile(os.path.join(folder, "uvs.f32"), np.float32).reshape(-1, 2).astype(np.float64)
    page = np.fromfile(os.path.join(folder, "chunks.u16"), np.uint16).astype(np.int64)
    if not len(P) == len(UV) == len(page) or (len(tris) and int(tris.max()) >= len(P)):
        raise SystemExit(f"{folder}: {len(P)} positions, {len(UV)} texture positions, {len(page)} pages and an index up to "
                         f"{int(tris.max()) if len(tris) else 0}: not one mesh")
    return Mesh(P, UV, page, tris)


def load_page(number, folder=SCAN):
    """A texture page of the scan's mesh as dump-mesh.mjs names it (a part of the mesh without a
    picture has no page, and a thing cannot be coloured from one)."""
    path = os.path.join(folder, "tex", f"{number:03d}.webp")
    if not os.path.exists(path):
        raise SystemExit(f"{path} is missing: the scan's mesh has no picture for texture page {number}")
    with Image.open(path) as image:
        return np.asarray(image.convert("RGB"))


def run(room, out="proj"):
    """The things step: writes each thing's two files and proj/things.json (cwd: the work directory)."""
    things = room.things()
    scan = load_scan() if things else None
    entries = []
    for thing in things:
        mesh, facts = build(room.cfg, scan, thing)
        picture, uv, pages = pack(mesh, load_page)
        positions = planner_positions(room.cfg, mesh.P)
        data = mesh_bytes(positions, uv, mesh.tris)
        mesh_name, picture_name = roomlib.thing_files(thing["id"])
        with open(os.path.join(out, mesh_name), "wb") as f:
            f.write(data)
        with open(os.path.join(out, mesh_name), "rb") as f:
            read_mesh(f.read())                                   # read back: what a reader would refuse stops the build here
        picture_path = os.path.join(out, picture_name)
        Image.fromarray(picture).save(picture_path, "WEBP", quality=PICTURE_QUALITY, method=6)
        with open(picture_path, "rb") as f:
            encoded = f.read()
        files = {mesh_name: dict(bytes=len(data), sha256=sha256(data)), picture_name: dict(bytes=len(encoded), sha256=sha256(encoded))}
        facts = dict(facts, pages=pages, pictureSize=[int(picture.shape[1]), int(picture.shape[0])])
        entries.append(entry(thing, positions, mesh.tris, facts, files))
        low, high = entries[-1]["bounds"]["min"], entries[-1]["bounds"]["max"]
        print(f"thing {thing['id']}: {len(positions)} corners, {len(mesh.tris)} triangles, {facts['area']} m2, {len(pages)} pages, "
              f"x {low[0]:.3f}..{high[0]:.3f} y {low[1]:.3f}..{high[1]:.3f} z {low[2]:.3f}..{high[2]:.3f}; "
              f"pieces kept {facts['pieces']['kept']}, dropped {facts['pieces']['dropped']}")
    with open(os.path.join(out, REPORT), "w", encoding="utf-8", newline="\n") as f:
        json.dump(dict(things=entries), f, indent=1)
        f.write("\n")
    print(f"things: {len(entries)} written")
