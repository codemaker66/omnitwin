"""Things: what stands in a room and stays in its picture (a grand piano, a sideboard), cut from
the scan's own textured mesh (gate B28).

The walls' photographs put the wall back behind such a thing (the `patch` and `behind` edits), so
the survey's own files hold no trace of it. This step publishes the thing itself beside them: its
triangles as the scan's mesh has them (data/mesh, the dump the inputs step writes: positions,
indices, a texture position and a texture page for every corner, the pages as pictures), in the
room's planner frame, with the pages it uses packed into one picture. A reader draws it where it
stood. The config's `things` say where each one stands; nothing here knows a piano from a chair.

For each thing, in this order:
  settle   a corner of the scan that lies below the floor's plane, by UNDER_FLOOR at most, is laid
           on the plane. The plane is one height for the whole room, where a reader draws the
           floor, and the scan's own floor lies a centimetre or two either side of it. A leg's
           faces reach down to the scan's floor: a cut that began at the plane would leave each
           of them out whole, and a thing may not reach under the floor a reader draws.
  cut      the triangles whose three corners lie in every named wall's box (u along the wall from
           its left end, d before its plane) and in the height range. The config starts each box
           some centimetres before the wall's plane: what stands nearer is the wall's own (a dado's
           mouldings, its rail), and the wall's relief already carries it.
  floor    a triangle wholly within FLOOR of the floor is the floor's; so is one that touches the
           floor (a corner within FLOOR) and lies within 45.6 degrees of level (LEVEL: the upright
           part of its unit normal is 0.7 or more): the floor as the mesh draws it up to a foot or
           a frame that stands on it. A leg's own faces stand steeper than that and stay, down to
           the floor. So does the floor where the mesh draws it up round a thin leg as a tent
           steeper than that: a low frame's own faces and a leaning leg's stand no steeper, so a
           config names such a tent in a `drop` box.
  seen     a triangle the scan has no picture of is left out. The mesh gives a face it
           photographed a steady number of texels a metre (the Saloon's, about 83) and a face it
           never saw one texel or a sliver, which draws as a shard of one colour. A triangle with
           less than NO_PICTURE of the scan's usual density (the median of its whole mesh, by
           area) is such a face.
  drop     a triangle whose centre lies in one of the `drop` boxes is left out: something else
           that stood inside the thing's box (boxes in the first wall's frame).
  twice    where the scan gives a face twice, as two triangles on the same three corners that run
           opposite ways round, the first stays and the second is left out. A reader draws a
           thing's faces from both sides, so the second shows nothing the first does not; and the
           two cancel in the normal a reader works out for a corner, so that a corner only they
           use has no direction at all.
  pieces   corners within WELD of each other are one, triangles with a side in common (two
           corners) are one piece, and a piece of less than `leastArea` is left out: a scrap of
           something else the box caught, one the drop boxes cut loose, or one left hanging by a
           corner where its neighbours were the floor's or had no picture.
  mirror   where the scan saw only one side of a symmetrical thing: the thing is cut on the plane
           u = about of a named wall, the named side is kept, and its reflection stands in for the
           other. A triangle that crosses the plane is cut ON it, its new corners taking a
           position and a texture position along the edge they lie on, and an edge two triangles
           share is cut once; the reflection uses those very corners, so the two halves meet with
           no gap and no doubled corner. The reflection's triangles run the other way round, so
           that both halves face outwards.
  holes    an open loop of edges no longer round than `closeHoles` is closed with a fan to its
           middle, each triangle coloured along the edge it stands on. A longer loop is left open:
           the back a thing turns to its wall and its underside were never scanned. So is a loop
           that may be its own sheet's outline (the sheet no larger than a circle that long
           round): closed, it would lie on the sheet as a second skin.
  rear     where the scan holds only the front of a thing that stands with its back to a wall (a
           cabinet under a table: no station saw its back; of the halves of its sides by the
           wall the scan made too little, in the shade and at a slant, so that the mesh draws
           them caved in, in shards, or not at all; and its top, seen only at a slant, is
           coarse and of uncertain height), a `rear` entry has the thing drawn behind a cut: the plane
           d = `cut` of one wall's frame, set where the scan's skin is still whole. Every
           triangle of the thing that reaches behind the cut is cut ON it and only its part
           before it kept, so that behind the cut nothing of the scan is left. What the kept
           part has in the cut's plane is the thing's outline there: the sides of its triangles
           that lie in the plane, each a side of the outline however short, two of them joined
           where they share a corner of the mesh. The step refuses an outline that is not
           one line with an end near the floor on either side: one that forks (a second skin of
           the mesh stands in the cut, or the skin folds on itself), one in pieces (the skin has
           a hole where the cut crosses it) and a closed ring. Where the mesh has two corners
           for one (a texture cut's two copies of a corner), two runs of sides end on corners
           that no side joins: two such loose ends within WELD of each other are one place of
           the outline, and where they stand apart a side of its own joins the two, so that
           the line is unbroken. A run no longer than WELD between two such places (a strip
           of texture that tapers to nothing at the cut) is walked through like any other,
           and so are several in a row (no more than REAR_ENDS loose ends tied to one another
           are paired); only three runs that end at one place are a fork. So a join is never longer
           than WELD, and nothing else is
           welded: corners that stand close along a finely made curve stay the corners they
           are. An end the scan left above the
           floor's plane, by no more than REAR_FOOT, is taken straight down to the plane, so
           that the drawn sides stand on the floor; one left higher is refused. Then the outline
           is drawn straight back, square to the wall, to d = `back`: one flat strip on each of
           its sides, which begins ON the scan's own corners in the cut's plane (none is moved;
           a join and a foot each have one corner of their own there), and a fan that closes
           the outline in the plane d = `back`, one triangle on each side, meeting on the
           floor's plane midway between the outline's two feet. Seen from that place the
           outline must run one way round: up, over and down. A scan's skin wanders by
           millimetres, so a corner may stand back from the way the outline has come round by
           REAR_KINK and no more, and there the fan lies over itself by that much; further
           back, the outline hangs over itself and is refused, as is a side that lies in the
           floor's own plane. No underside is drawn, and nothing in the cut's own plane. The
           corners drawn are held to where the checker held the thing to the room: its
           boxes and, for a mirrored thing, the reflection of the side its mirror keeps
           (rear_in_boxes).
           So the drawn part is the thing's own outline where the scan last saw it whole,
           carried back: it has no measure of its own but `back`, and it begins without a step.
           It wears the picture the scan's skin has along the cut, drawn out: a strip's two
           corners at the back wear what its two in the cut's plane do, and a fan triangle's
           third corner wears the middle of its side's two, so every drawn triangle reads one
           line of the picture, on its own side's page. It comes after the holes, as the legs
           do: the outline's open foot is a loop of edges with the thing's own, and closed it
           would be a cap lying in the floor's own plane. A drawn face is not the scan's own
           triangles, and the report says what was done (repair.rear).
  legs     where the scan drew a thing's thin legs badly (a few large triangles each, their sides
           smeared wide, ending in ragged points at the floor), a `legs` entry has each one rebuilt
           below the thing's body as a square leg that tapers to the floor. The entry says where
           each leg stands, in one wall's frame, on the side a mirror keeps: the other side's are
           their reflections in the mirror's plane. The picture all four faces of every leg wear
           is that of the one leg face the scan holds whole (the template: the scan's own
           triangles that look into the room on one leg's front), read off the mesh before
           anything is cleared. The step refuses a template that is not one whole picture between
           the heights the entry gives: the face is read at the places the legs wear and every
           LEG_GRID of height between, at three shares of its width, and every point must lie on
           the face, all on one texture page, and no further than ONE_PICTURE from one flat
           picture of the face (a scan's texture cut across the face, or a second skin of the
           mesh, would give the legs a smear). Then the thing's triangles of each leg are
           cleared, as the stages before left them (the scan's own, the mirror's reflections of
           them, and what the hole closing laid among them): one whose centre lies in a leg's
           `clear` box and whose lowest corner is below `clearBelow` is the leg's, and is cut at
           `top`, only its part above kept; nothing else is touched. Then each leg is built from
           the floor's plane to `top`: four faces on LEG_RINGS rings of corners, open at the floor
           and at the top. So from the floor to `top` a rebuilt leg stands alone where the
           thing's own leg stood: nothing of that leg is left in it or beside it. `clearBelow`
           lies a little under `top`, so that what begins between the two in a clear box (the
           foot of an apron) is no leg's and stays whole. A rebuilt leg is upright in depth (its
           front in one plane `d`, measured where the leg meets the body), whichever way the
           scan's own leans, and nothing looks whether `top` lies under the thing's body. It is
           the last stage, after the holes: an open end of a rebuilt leg is a short loop, and
           closed, the one at the floor would be a cap lying in the floor's own plane. A rebuilt
           leg is not the scan's own triangles, and the report says what was done (repair.legs;
           the triangles it counts as cleared are the thing's, reflections and the hole closing's
           among them).
  picture  the texture pages the thing uses, side by side in one picture. Of each page only the
           texels the thing's triangles read are kept as the scan has them (those within
           OWN_REACH of a triangle's place in the page: a page of the scan holds many parts of
           the room), and every other texel takes the colour of the nearest kept one. Each page
           has GUTTER texels of its own edge repeated round it: the scan's mesh draws each page
           on its own, and a face that reaches its page's edge would otherwise be coloured from
           the page beside it wherever the picture is drawn smaller or at a slant. That holds
           down to a sixteenth of its size where a page's side is a multiple of 16 texels (its
           cell is then a whole number of 16-texel blocks, and five mip levels keep to it);
           smaller than that, a page's edge takes some of its neighbour's colour.
  files    proj/thing-<id>.bin and proj/thing-<id>.webp, and proj/things.json for all of them:
           what was cut, kept, left out and repaired, and each file's size and SHA-256.

The mesh file is "VTH1", then three little-endian uint32 (the corners, the triangles, and the
bytes of an index: 2 for 65,535 corners or fewer, else 4), the corners' positions (float32 x y z
in the planner frame, metres), their texture positions (float32 u v, v UP from the picture's
bottom), then the triangles' indices, and zero bytes up to a multiple of four. read_mesh() refuses
what the web's reader refuses (a wrong magic, a file that is not padded or runs on past its end,
an index past the corners, a position or a texture position that is not a finite number), and a
mesh with no corners or no triangles, which the web refuses by the record's counts (whole numbers
from 1) and not in its mesh reader. The step reads back each file it writes.

Nothing here draws on a clock, a random number or the order of a folder: the same mesh and the
same config give the same bytes. The mesh file's are numpy's and scipy's arithmetic alone; the
picture's also hang on the build of Pillow that encodes it, and on scipy's choice between two
kept texels equally near a texel it fills.
"""
import collections
import hashlib
import json
import os
import struct

import numpy as np
from PIL import Image

import roomlib

MAGIC = b"VTH1"
HEADER = 16                 # the magic and three uint32
SOURCE = "scan-mesh"        # the record's word for where a thing's triangles came from
REPORT = "things.json"      # in proj/, beside the files it describes
SCAN = os.path.join("data", "mesh")
WELD = 0.002                # metres: corners nearer than this are one corner (the mesh repeats a corner where its texture is cut)
ON_PAGE = 1e-6              # how far past its page's edge (0 and 1) a texture position may lie and still be on it
UNDER_FLOOR = 0.05          # metres: a corner of the scan no further than this below the floor's plane is laid on the plane
FLOOR = 0.02                # metres: a triangle wholly below this is the floor's own
LEVEL = 0.7                 # the upright part of a unit normal from which a face counts as level: within 45.6 degrees of it (arccos 0.7; cos 45 is 0.707)
NO_PICTURE = 0.3            # a triangle with less than this share of the scan's usual texels a metre has no picture of its own
ON_PLANE = 1e-9             # metres: a corner this near a mirror's plane lies on it
LEG_RINGS = 7               # rings of corners up a rebuilt leg, the one on the floor and the one at its top among them
LEG_SHARES = (0.12, 0.88)   # how far across the template face a rebuilt face's left and right edges read their picture: a little inside its edges, where the scan's face frays
FACING = 0.7                # the part of a face's unit normal along a wall's own from which the face looks into the room: within 45.6 degrees of straight out (arccos 0.7; cos 45 is 0.707)
ON_FACE = 0.01              # metres: how far from the plane of a leg's front a corner of its template face may stand
INSIDE = 1e-9               # how far outside a triangle (a share of it) a point may lie and still be read on it
LEG_GRID = 0.01             # metres: the heights at which a template face is asked to be whole lie no further apart than this
LEG_ASKED = (LEG_SHARES[0], 0.5, LEG_SHARES[1])   # the shares of its width at which it is asked at each: the two the legs read, and the middle
ONE_PICTURE = 0.02          # metres on the face: how far a texture position read on a template may lie from one flat picture of the face. A scan lays a face's picture over its triangles to within a texel (a texel of the Saloon's is 12 mm on its legs, and its template's positions lie within 5 mm); where its texture is cut across the face, or a second skin is read, a position lies several texels to a whole page away
REAR_FOOT = 0.05            # metres: an end of a thing's outline in a `rear` cut's plane that the scan left no higher than this above the floor's plane is taken down to the plane
REAR_KINK = 0.005           # metres: how far a corner of that outline may stand back from the way the outline has come round, seen from the middle of its foot: a scan's skin wanders by millimetres, and what hangs over is centimetres
IN_BOX = 2e-6               # metres: how far outside where its thing may stand a corner that a `rear` draws may be and still be in it: twice check_room's own slack for `back`, so that a back the checker takes at the very edge of a box is not refused here on rounding
REAR_ENDS = 8               # how many loose ends of a `rear`'s outline may be tied to one another (each within WELD of another, or the two ends of a run no longer than that) and still be paired: the search for their pairing grows steeply with their number, and a cut through more short pieces of the skin than that in a row is refused, in words of its own
GUTTER = 8                  # texels of a page's own edge repeated round it in the packed picture (the atlas's and the detail tiles' gutter)
OWN_REACH = 1.0             # texels: a texel whose centre lies this near a triangle's place in its page, each way, is one a sample on the triangle reads
PICTURE_QUALITY = 90        # WebP, as the page pictures were encoded once already

# A mesh: for every corner a position (E57, metres), a texture position in its page (u from the
# left, v from the TOP, as the dump has them) and the page's number; and the triangles' corners.
Mesh = collections.namedtuple("Mesh", "P UV page tris")


# --- cutting -------------------------------------------------------------------------------------------

def wall_coordinates(wall, P):
    """(u, d) of E57 positions in a wall's frame (roomlib.walls): u metres along the wall from its
    left end as seen from inside, d metres before its plane, into the room. Each is a plain sum of
    two products, in this order, and not a matrix product: a BLAS routine may add them in another
    order or in one fused step, and on a wall that does not lie along an axis the last bit of a
    corner's place would then depend on the machine (it decides which side of a box's edge the
    corner is on)."""
    x, y = P[:, 0] - float(wall["cornerE57"][0]), P[:, 1] - float(wall["cornerE57"][1])
    (ux, uy), (nx, ny) = wall["uE57"], wall["normalE57"]
    return x * float(ux) + y * float(uy), x * float(nx) + y * float(ny)


def settled(P, floor_z):
    """Positions with every corner that lies below the floor's plane, by UNDER_FLOOR at most, laid
    on the plane; and which corners those were. The plane is one height for the whole room,
    where a reader draws the floor, and a scan's own floor lies a centimetre or two either side
    of it (under the Saloon's sideboard, 13 mm below). A leg's faces reach down to the scan's
    floor: a cut that began at the plane would leave each of them out whole, since a triangle
    is cut by its three corners; and a thing may not reach under the floor a reader draws. A
    corner further down than UNDER_FLOOR is not the floor's, and stays where it is, below
    every height range."""
    below = (P[:, 2] < floor_z) & (P[:, 2] >= floor_z - UNDER_FLOOR)
    out = P.copy()
    out[below, 2] = floor_z
    return out, below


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
    those that touch it (a corner within FLOOR) and lie within 45.6 degrees of level (LEVEL, the
    upright part of the unit normal: arccos 0.7): where a foot or a frame stands on the floor the
    mesh draws the floor up to it, in the floor's own picture. A face that stands (a leg's side)
    stays, down to the floor.

    What this leaves in: round a thin leg the mesh draws the floor up as a tent whose sides are
    steeper than that (52 to 86 degrees round the legs of the Saloon's sideboard). Steepness
    alone does not tell such a side from a low frame's own faces or a leaning leg's, so no rule
    here takes it: a config names it in a `drop` box."""
    low = (P[:, 2] - floor_z)[tris] < FLOOR
    return tris[~(low.all(axis=1) | (low.any(axis=1) & (upright(P, tris) >= LEVEL)))]


def picture_density(P, UV, tris):
    """Each triangle's texels a metre, as a share of a page's side: the square root of its
    picture's area (in its page, whose side is 1) over its own area. A triangle without area has
    none."""
    area = triangle_areas(P, tris)
    a, b, c = UV[tris[:, 0]], UV[tris[:, 1]], UV[tris[:, 2]]
    picture = np.abs((b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1])) / 2
    return np.sqrt(picture / np.where(area > 0, area, np.inf))


def usual_density(P, UV, tris):
    """The texels a metre a scan gives a face it photographed (as picture_density has them): the
    median over ALL its mesh's triangles, by area, so that many small triangles do not outvote a
    few large ones. A scan gives every face it saw about the same (half the Saloon's scan, by
    area, lies between 82.3 and 83.4 texels a metre) and a face it never saw next to none.
    It is the whole mesh's and not a thing's own cut's: half a cut may be faces no station saw,
    and its own median would then be nothing. 0 for a mesh with no area or no picture."""
    area = triangle_areas(P, tris)
    total = float(area.sum())
    if total <= 0:
        return 0.0
    density = picture_density(P, UV, tris)
    order = np.lexsort((np.arange(len(tris)), density))             # by density; equal ones in the order given
    return float(density[order][np.searchsorted(np.cumsum(area[order]), total / 2)])


def pictured(P, UV, tris, usual):
    """Which triangles the scan has a picture of: those with NO_PICTURE of the scan's usual texels
    a metre (usual_density) or more. A face the scan never saw has its corners on one texel, or
    along a line of them. Where `usual` is nothing (a mesh with no picture at all) every
    triangle is kept: there is nothing to measure against."""
    return picture_density(P, UV, tris) >= NO_PICTURE * usual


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
    # 64 bits: a side is numbered from its two corners' numbers multiplied (pieces, open_loops), and scipy's 32 would wrap past 65,536 corners
    return joined[place].reshape(-1, 3).astype(np.int64)


def pieces(P, tris, plain=False):
    """The connected pieces of some triangles, joined wherever two share a side (the same two
    corners, welded): each triangle's piece, and each piece's area in square metres, the largest
    piece first. Two parts that only touch at a corner are two pieces. A surface does not run on
    through a point, and what hangs on a thing by one corner is mostly a scrap its neighbours
    were cut from (the floor's triangles, those without a picture, a drop box's); joined by its
    corner it would count as part of the thing, and its own outline would be one more open loop.
    A side whose two corners are one corner (a triangle the weld has closed up) has no length,
    is a point, and joins nothing either.

    `plain` joins two triangles only through a side that the two of them alone have: a side that
    three or more share (a sheet standing on another sheet's inner side) then joins none of
    them, and each sheet is a piece of its own. close_holes judges a loop by such pieces. A
    triangle the weld has closed up (two of its corners one corner) is a line: in this mode it is
    not counted among a side's triangles and is joined to nothing, as open_loops leaves it out."""
    from scipy.sparse import coo_matrix  # noqa: PLC0415 - only this step needs scipy
    from scipy.sparse.csgraph import connected_components  # noqa: PLC0415
    joined = welded(P, tris)
    count = len(tris)
    onward = joined[:, [1, 2, 0]]
    side = np.minimum(joined, onward) * (int(joined.max()) + 1) + np.maximum(joined, onward)     # one number for each two corners
    _, which = np.unique(side.reshape(-1), return_inverse=True)
    which = which.reshape(-1)
    whose = np.repeat(np.arange(count), 3)
    ties = (joined != onward).reshape(-1)
    if plain:
        whole = (joined[:, 0] != joined[:, 1]) & (joined[:, 1] != joined[:, 2]) & (joined[:, 2] != joined[:, 0])
        ties &= whole[whose]
        # a whole triangle has its three sides once each, so the sides counted are the triangles that have them
        ties &= np.bincount(which[ties], minlength=int(which.max()) + 1)[which] == 2
    # A graph of the triangles and the sides: each triangle is tied to its sides, so two triangles with a side in common are tied.
    size = count + int(which.max()) + 1
    _, of_node = connected_components(coo_matrix((np.ones(int(ties.sum()), bool), (whose[ties], count + which[ties])), shape=(size, size)), directed=False)
    _, label = np.unique(of_node[:count], return_inverse=True)      # the triangles' own parts of the graph: a side that ties nothing is no piece
    label = label.reshape(-1)
    area = np.bincount(label, weights=triangle_areas(P, tris))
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


def given_twice(tris):
    """Which triangles are a face the list has already given, the other way round: a triangle on
    the same three corners as the FIRST one on them (the same corner numbers, not corners a weld would
    join) that runs them in the opposite order. A scan's mesh gives some faces so, one triangle
    for each side: the Saloon's has 23 such pairs among its 330,200 triangles, each pair listed
    one after the other, and one of them is in the piano. The first of a pair stays. A reader
    draws a thing's faces from both sides, so either shows the same; and the list's order is the
    scan's own, so the same scan keeps the same one. Left in, the two cancel in the normal a
    reader works out for a corner (the sum of its triangles' normals), and a corner only they use
    gets no direction at all.

    That is all this rule reaches. A face given twice on COPIES of its corners (the scan repeats a
    corner wherever its texture is cut) is left as it is: the Saloon's mesh has 323 such groups
    more, every one run both ways round, 93 of them on two texture pages, where keeping one would
    be a choice between two pictures. One is in the piano: its two triangles share no corner, so
    no corner there loses its direction.

    A face given twice the SAME way round is no such pair, and both stay: their normals add (this
    scan has none). So does a triangle that names a corner twice: it is a line, and no face."""
    count = len(tris)
    corners = np.sort(tris, axis=1)
    whole = (corners[:, 0] != corners[:, 1]) & (corners[:, 1] != corners[:, 2])
    rows = np.arange(count)
    lowest = np.argmin(tris, axis=1)
    rising = tris[rows, (lowest + 1) % 3] < tris[rows, (lowest + 2) % 3]        # the way round, read from its lowest corner
    by = np.lexsort((rows, corners[:, 2], corners[:, 1], corners[:, 0]))        # the triangles of one three corners together, in the order given
    again = np.zeros(count, bool)
    again[1:] = (corners[by][1:] == corners[by][:-1]).all(axis=1)
    first = np.maximum.accumulate(np.where(again, 0, rows))                     # for each, where its three corners' first triangle stands in `by`
    twice = np.zeros(count, bool)
    twice[by] = again & (rising[by] != rising[by[first]])
    return twice & whole


def compact(mesh):
    """The mesh with only the corners its triangles use, in their old order, and which they were."""
    used, inverse = np.unique(mesh.tris, return_inverse=True)
    return Mesh(mesh.P[used], mesh.UV[used], mesh.page[used], inverse.reshape(-1, 3).astype(np.int64)), used


# --- the mirror ----------------------------------------------------------------------------------------

def clip(mesh, s, only=None):
    """The part of a mesh on the side of a plane where `s` is not negative (`s`: every corner's
    distance from the plane, metres). A triangle that crosses the plane is cut on it: one or two
    triangles are left, with a new corner where each of its edges crosses, whose position and
    texture position are the edge's own at that point. An edge is cut once however many triangles
    share it (and always from its lower-numbered corner, so the cut does not depend on which
    triangle came first). A triangle that only touches the plane from the far side is left out.
    Returns the clipped mesh and which of its corners lie on the plane.

    With `only` (which triangles, one true or false each) the plane is held to those triangles
    alone, and every other triangle stays whole wherever it lies: a corner they share with a cut
    one is still one corner. An `only` that is anything else (one value for them all, a list of
    numbers, a list of another length) is refused, a ValueError: numpy would spread one value
    over every triangle and say nothing."""
    s = np.where(np.abs(s) <= ON_PLANE, 0.0, np.asarray(s, float))
    side = s[mesh.tris]
    whole = (side >= 0).all(axis=1)
    if only is not None:
        only = np.asarray(only)
        if only.dtype != bool or only.shape != (len(mesh.tris),):
            raise ValueError(f"clip: `only` says which triangles the plane is held to, one true or false for each of the mesh's {len(mesh.tris)}; "
                             f"it was given as {only.dtype} values of shape {only.shape}")
        whole |= ~only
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


def before_plane(P, origin, direction):
    """How far each position stands from a plane, on the side its unit normal `direction` points
    to (`origin` is a point of the plane). Three products added in this order, for the reason
    wall_coordinates() gives."""
    return ((P[:, 0] - origin[0]) * direction[0] + (P[:, 1] - origin[1]) * direction[1]) + (P[:, 2] - origin[2]) * direction[2]


def reflect(mesh, on_plane, origin, direction):
    """A mesh that ends on a plane, together with its reflection in it. `origin` is a point of the
    plane and `direction` its unit normal. A corner on the plane is its own reflection, so both
    halves use it; every other corner gets a twin with the same texture position. The reflected
    triangles run the other way round (a reflection turns a triangle's face inside out). A
    triangle that lies in the plane is its own reflection and is kept once."""
    count = len(mesh.P)
    off = before_plane(mesh.P, origin, direction)
    twin = np.where(on_plane, np.arange(count), count + np.cumsum(~on_plane) - 1)
    turned = twin[mesh.tris][:, [0, 2, 1]]
    flat = on_plane[mesh.tris].all(axis=1)
    return Mesh(np.concatenate([mesh.P, (mesh.P - 2.0 * off[:, None] * direction)[~on_plane]]),
                np.concatenate([mesh.UV, mesh.UV[~on_plane]]),
                np.concatenate([mesh.page, mesh.page[~on_plane]]),
                np.concatenate([mesh.tris, turned[~flat]]))


def mirror_plane(wall, about):
    """The plane u = about of a wall's frame: a point of it and its unit normal, which points along the wall's u."""
    direction = np.array([wall["uE57"][0], wall["uE57"][1], 0.0])
    origin = np.array([wall["cornerE57"][0], wall["cornerE57"][1], 0.0]) + about * direction
    return origin, direction


def mirror(mesh, wall, about, keep):
    """The mesh's `keep` side ('left' or 'right', seen from inside the room) of the plane u = about
    in a wall's frame, with its reflection for the other side; and what was done, in numbers."""
    origin, direction = mirror_plane(wall, about)
    s = before_plane(mesh.P, origin, direction)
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
    its rim and no triangle reaches across the picture from one page to another.

    A loop of open edges is a hole in a surface or the outline of one, and the edges alone do
    not say which: closed, an outline's fan lies flat on its own sheet, facing the other way. So
    a loop is left open where the sheets its edges are on have, together, no more area than a
    circle that long round (the loop's length squared over 4 pi). A sheet is the triangles
    joined through sides two triangles have and no more (pieces(), plain): what stands on a
    sheet's inner side is another sheet, and its area says nothing of this one's outline. No
    flat shape has an outline shorter than the circle's of its own area, so the outline of a
    flat sheet is not closed, however small the sheet and however large `longest`. That is as
    far as the rule goes: it measures area, and a sheet that is all but flat and all but round
    can pass it by a hair. And it errs towards leaving open: a sheet that small with a real
    hole in it keeps its hole, and so does one that sides of three triangles cut up small."""
    loops, loose = open_loops(mesh.P, mesh.tris)
    if loops:
        piece, area = pieces(mesh.P, mesh.tris, plain=True)
        joined = welded(mesh.P, mesh.tris)
        whole = (joined[:, 0] != joined[:, 1]) & (joined[:, 1] != joined[:, 2]) & (joined[:, 2] != joined[:, 0])
        # An open edge is one whole triangle's (open_loops counts no other), so the way that triangle runs it names the
        # triangle. A triangle the weld has closed up may run the same two corners: it is a line, and is not asked.
        whose = {(int(tri[k]), int(tri[(k + 1) % 3])): i for i, tri in enumerate(mesh.tris) if whole[i] for k in range(3)}
    P, UV, page, tris = [], [], [], []
    closed, left, outlines = [], [], []
    for ring in loops:
        a, b = np.array([e[0] for e in ring]), np.array([e[1] for e in ring])
        round_it = float(np.linalg.norm(mesh.P[b] - mesh.P[a], axis=1).sum())
        if round_it > longest:
            left.append(round_it)
            continue
        sheets = sorted({int(piece[whose[edge]]) for edge in ring})       # every edge's, so the answer does not hang on where the loop is begun
        if sum(float(area[sheet]) for sheet in sheets) <= round_it * round_it / (4 * np.pi):
            outlines.append(round_it)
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
                     leftOpen=len(left), shortestLeftOpen=round(min(left), 3) if left else None,
                     outlinesLeft=len(outlines), looseEdges=loose)


# --- legs ------------------------------------------------------------------------------------------------

def from_wall(wall, floor_z, u, d, y):
    """E57 positions of points given in a wall's frame (wall_coordinates the other way round): u
    metres along the wall, d metres before its plane, y metres above the floor's plane. Plain sums
    of products, in this order, for the reason wall_coordinates() gives."""
    u, d, y = (np.asarray(v, float) for v in (u, d, y))
    (cx, cy), (ux, uy), (nx, ny) = wall["cornerE57"], wall["uE57"], wall["normalE57"]
    return np.stack([(float(cx) + u * float(ux)) + d * float(nx), (float(cy) + u * float(uy)) + d * float(ny), floor_z + y], axis=-1)


def leg_heights(legs):
    """The heights of a rebuilt leg's rings of corners above the floor's plane: LEG_RINGS of them, evenly, from the floor to `top`."""
    return np.linspace(0.0, legs["top"], LEG_RINGS)


def leg_section(legs, leg, y):
    """A leg at a height y (metres above the floor's plane): the middle of its front face along
    the wall (u) and its width there. Both run straight from the floor to `top`: the middle from
    the leg's u[0] to its u[1], the width from width[0] to width[1]."""
    share = np.asarray(y, float) / legs["top"]
    return leg["u"][0] + share * (leg["u"][1] - leg["u"][0]), legs["width"][0] + share * (legs["width"][1] - legs["width"][0])


def in_plan(u, d, box):
    """Which points (u, d in a wall's frame) lie in a box of that frame ({u, d}, each a range)."""
    (u0, u1), (d0, d1) = box["u"], box["d"]
    return (u >= u0) & (u <= u1) & (d >= d0) & (d <= d1)


def facing(P, tris, wall):
    """How far each triangle looks into the room from a wall: the part of its unit normal along
    the wall's own, 1 for a face turned straight to the room, -1 for one turned to the wall. A
    triangle without area looks nowhere (0)."""
    a, b, c = P[tris[:, 0]], P[tris[:, 1]], P[tris[:, 2]]
    normal = np.cross(b - a, c - a)
    length = np.linalg.norm(normal, axis=1)
    return (normal[:, 0] * float(wall["normalE57"][0]) + normal[:, 1] * float(wall["normalE57"][1])) / np.where(length > 0, length, np.inf)


def template_face(mesh, wall, leg):
    """The triangles of a mesh that are the front of a leg as the scan has it: those whose centre
    lies in the leg's `clear` box, that look into the room (FACING) and whose three corners stand
    within ON_FACE of the plane the leg's front is given in (d = the leg's `d`). The legs take
    their picture from these."""
    u, d = wall_coordinates(wall, mesh.P)
    centred = in_plan(u[mesh.tris].mean(axis=1), d[mesh.tris].mean(axis=1), leg["clear"])
    return mesh.tris[centred & (facing(mesh.P, mesh.tris, wall) >= FACING) & (np.abs(d[mesh.tris] - leg["d"]) <= ON_FACE).all(axis=1)]


def read_on(mesh, tris, across, up, points):
    """Points read on some triangles of a mesh, as those triangles lie in two coordinates
    (`across` and `up`: every corner's; `points`: one row a point). A point takes the texture
    position its place on the triangle gives it, between the three corners' own, and the
    triangle's page; it is read on the first triangle, in the mesh's order, that it lies on
    (within INSIDE). A triangle those coordinates draw without area holds no point. Returns
    (texture positions, pages, which points lay on a triangle)."""
    points = np.asarray(points, float).reshape(-1, 2)
    uv, page, found = np.zeros((len(points), 2)), np.zeros(len(points), mesh.page.dtype), np.zeros(len(points), bool)
    (ax, ay), (bx, by), (cx, cy) = ((across[tris[:, k]], up[tris[:, k]]) for k in range(3))
    span = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)               # twice each triangle's area as the two coordinates draw it, signed
    drawn = span != 0
    over = np.where(drawn, span, 1.0)
    for i, (x, y) in enumerate(points):
        wa = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / over      # each corner's share of the point
        wb = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / over
        wc = 1.0 - wa - wb
        on = drawn & (np.minimum(np.minimum(wa, wb), wc) >= -INSIDE)
        if on.any():
            k = int(np.argmax(on))
            uv[i] = wa[k] * mesh.UV[tris[k, 0]] + wb[k] * mesh.UV[tris[k, 1]] + wc[k] * mesh.UV[tris[k, 2]]
            page[i], found[i] = mesh.page[tris[k, 0]], True
    return uv, page, found


def flat_picture(across, up, uv):
    """How far texture positions read on a face lie from one flat picture of it. `across` and
    `up` say where each was read (metres along the wall, metres above the floor) and `uv` what
    was read there. The flat picture is the one nearest them all: each of the two texture
    coordinates a constant, so much a metre across and so much a metre up (least squares).
    Returns (scale, apart): the picture's scale, which is the fewest texture units it gives a
    metre of the face whichever way the metre lies on it, and how far each position lies from
    the picture, in texture units. A picture without scale (0) is one point of its page or a
    line across it; so is one read at places that all lie on one line of the face, which say
    nothing of the rest of it.

    The sums are taken one after the other about the middle of the places and of what was
    read, and the two equations are solved as they stand, by no library's solver: whether a
    template is refused then hangs on the same arithmetic as the bytes do."""
    a, y = across - across.mean(), up - up.mean()
    saa, say, syy = float((a * a).sum()), float((a * y).sum()), float((y * y).sum())
    spread = saa * syy - say * say
    if not spread > 1e-12 * saa * syy:       # the places lie on one line, to the sums' own rounding
        return 0.0, np.zeros(len(uv))
    rows, off = [], np.zeros((len(uv), 2))
    for j in range(2):
        t = uv[:, j] - uv[:, j].mean()
        sat, syt = float((a * t).sum()), float((y * t).sum())
        rows.append(((sat * syy - syt * say) / spread, (syt * saa - sat * say) / spread))       # that coordinate's change a metre across, and a metre up
        off[:, j] = t - (rows[j][0] * a + rows[j][1] * y)
    (p, q), (r, s) = rows
    size, area = p * p + q * q + r * r + s * s, abs(p * s - q * r)
    most = float(np.sqrt((size + np.sqrt(max(size * size - 4.0 * area * area, 0.0))) / 2.0))    # the most it gives a metre; the fewest is the area it gives a square metre, over that
    return (area / most if most > 0 else 0.0), np.sqrt(off[:, 0] ** 2 + off[:, 1] ** 2)


def leg_picture(mesh, wall, floor_z, legs, name):
    """The texture positions a rebuilt leg wears, read off the template: the face the scan holds
    whole on the front of one leg (legs.template.leg; template_face). Every face of every leg
    wears it from edge to edge. A corner at a height y and at a share of its face's width (its
    left edge at LEG_SHARES[0] of the way across, its right at LEG_SHARES[1]) takes the texture
    position of the point at that share of the template's width at that height: the template's
    width and middle there are the leg's own as the entry draws it (leg_section), the left being
    the lower u, as one who looks at the front from the room sees it. A height outside
    legs.template.y, where the scan's face is not whole, takes the nearest height inside it.

    The template has to be one whole picture between those heights, or every face of every leg
    wears a smear. So, for the refusal alone, the face is read at more places than the legs
    wear: at heights no further apart than LEG_GRID, evenly from legs.template.y[0] to [1], at
    the LEG_ASKED shares of the leg's width there. Each of those places, and each the legs wear,
    must lie on a triangle of the face; all must be read on one texture page (a triangle is
    drawn from one); and no position read may lie further than ONE_PICTURE, on the face, from
    the one flat picture nearest them all (flat_picture). Where the scan's texture is cut
    across the face, though both parts lie on one page, or where two skins of the mesh lie on
    it and each is read in part, the positions read jump by far more.

    Returns (positions, page): positions[ring][0] and [1] for the left and the right corner of
    each of the LEG_RINGS rings, and the one texture page they are on. Refuses, by the thing's
    id and the place in its entry, a template the scan has no face for, a face that does not
    cover one of the places read, places read on more than one page, and a face whose
    positions are not one flat picture or are none at all."""
    k = int(legs["template"]["leg"])         # the schema's integer takes a whole number written as a float (0.0), and a list takes no such index
    leg = legs["at"][k]
    face = template_face(mesh, wall, leg)
    if not len(face):
        raise SystemExit(f"thing {name}: legs.template: the scan's mesh has no face on the front of leg {k} to take the legs' picture from: none of its "
                         f"triangles looks into the room within {ON_FACE * 100:g} cm of d = {leg['d']:g} on wall {legs['wall']} with its centre in that "
                         f"leg's clear box (legs.at[{k}])")
    heights = np.clip(leg_heights(legs), legs["template"]["y"][0], legs["template"]["y"][1])
    middle, width = leg_section(legs, leg, heights)
    shares = np.array(LEG_SHARES)
    across = (middle[:, None] + (shares[None, :] - 0.5) * width[:, None]).reshape(-1)
    up = np.repeat(heights, len(shares))
    u, _ = wall_coordinates(wall, mesh.P)
    uv, page, found = read_on(mesh, face, u, mesh.P[:, 2] - floor_z, np.stack([across, up], axis=1))
    # What the legs wear is read; the rest is asked only to tell a template that is not one whole picture.
    low, high = legs["template"]["y"]
    grid = np.linspace(low, high, max(1, int(np.ceil((high - low) / LEG_GRID - 1e-9))) + 1)
    grid_middle, grid_width = leg_section(legs, leg, grid)
    asked = np.array(LEG_ASKED)
    grid_across = (grid_middle[:, None] + (asked[None, :] - 0.5) * grid_width[:, None]).reshape(-1)
    grid_up = np.repeat(grid, len(asked))
    grid_uv, grid_page, grid_found = read_on(mesh, face, u, mesh.P[:, 2] - floor_z, np.stack([grid_across, grid_up], axis=1))
    all_across, all_up = np.concatenate([across, grid_across]), np.concatenate([up, grid_up])
    all_share = np.concatenate([np.tile(shares, len(heights)), np.tile(asked, len(grid))])
    all_uv, all_page, all_found = np.concatenate([uv, grid_uv]), np.concatenate([page, grid_page]), np.concatenate([found, grid_found])
    if not all_found.all():
        i = int(np.argmin(all_found))
        raise SystemExit(f"thing {name}: legs.template: the scan's face on the front of leg {k} does not cover u {all_across[i]:.4f} at {all_up[i]:g} m above the "
                         f"floor, {all_share[i]:g} of the way across the leg as legs.at[{k}].u and legs.width draw it there: the face is not "
                         "whole at that height (legs.template.y), or the leg is not drawn where it stands")
    pages = sorted({int(p) for p in all_page})
    if len(pages) > 1:
        raise SystemExit(f"thing {name}: legs.template: the scan's face on the front of leg {k} is read on texture pages {', '.join(map(str, pages))} "
                         f"between {low:g} and {high:g} m above the floor (legs.template.y): a rebuilt leg takes its picture from one page")
    scale, apart = flat_picture(all_across, all_up, all_uv)
    if ONE_PICTURE * scale <= ON_PAGE:       # the limit, in texture units, would lie within a texture position's own rounding: there is no scale to measure by
        raise SystemExit(f"thing {name}: legs.template: the scan's face on the front of leg {k} holds no picture between {low:g} and {high:g} m above the "
                         "floor (legs.template.y): the texture positions read on it are one point of their page, or lie along one line of it, as on a "
                         "face the scan never saw")
    if (apart > ONE_PICTURE * scale).any():
        i = int(np.argmax(apart))
        raise SystemExit(f"thing {name}: legs.template: the scan's face on the front of leg {k} is not one picture between {low:g} and {high:g} m above the "
                         f"floor (legs.template.y): what is read at u {all_across[i]:.4f}, {all_up[i]:g} m up, lies {apart[i] / scale * 100:.1f} cm on the face "
                         f"from where one flat picture of the face has it (the limit is {ONE_PICTURE * 100:g} cm). The scan's texture is cut across the "
                         "face, or two skins of the mesh lie on it, and every rebuilt leg would wear the break")
    return uv.reshape(LEG_RINGS, len(shares), 2), pages[0]


def clear_legs(mesh, wall, floor_z, legs, plane=None):
    """The mesh without its own triangles of the legs. A triangle is a leg's when its centre
    lies in that leg's `clear` box (in the wall's frame) and its lowest corner is below
    `clearBelow`. It is cut at `top`, the height a rebuilt leg rises to, and only its part above
    kept (clip): from the floor to `top` nothing of it is left, in the rebuilt leg or beside it.
    Nothing else is touched: not a triangle that reaches into a box from outside, and not one in
    a box whose lowest corner is at `clearBelow` or above it, though it begins under `top`.
    A corner counts as ON the cut only within ON_PLANE of it (as in clip), and a scan's
    positions are float32, rounded by tenths of a micrometre: a corner that stands above `top`
    by less than that is not on the cut, its triangle is cut, and what stays is a sliver that
    thin, counted among the triangles cut and kept in part. So `top` is set clear of the
    scan's own corners, never at a height read off one of them.
    The mesh is the thing as the stages before left it, so what is taken is the scan's
    triangles and, with them, the mirror's reflections and the hole closing's fans that lie
    there: the count says how many triangles, not how many of the scan's.
    With `plane` (a mirror's: a point of it and its unit normal) each box is also taken as it
    is reflected in that plane, for the legs of the other side. Returns (the mesh, how many
    triangles were taken, how many of those were cut and kept in part)."""
    reflected = [] if plane is None else [mesh.P - 2.0 * before_plane(mesh.P, *plane)[:, None] * plane[1]]
    boxed = np.zeros(len(mesh.tris), bool)
    for P in [mesh.P] + reflected:
        u, d = wall_coordinates(wall, P)
        cu, cd = u[mesh.tris].mean(axis=1), d[mesh.tris].mean(axis=1)
        for leg in legs["at"]:
            boxed |= in_plan(cu, cd, leg["clear"])
    height = mesh.P[:, 2] - floor_z
    low = height - legs["clearBelow"]
    low = np.where(np.abs(low) <= ON_PLANE, 0.0, low)                  # as clip() takes a corner on the plane
    taken = boxed & (low[mesh.tris] < 0).any(axis=1)
    s = height - legs["top"]
    s = np.where(np.abs(s) <= ON_PLANE, 0.0, s)
    cleared, _ = clip(mesh, s, only=taken)
    return cleared, int(taken.sum()), int((taken & (s[mesh.tris] > 0).any(axis=1)).sum())


def leg_mesh(wall, floor_z, legs, uv, page):
    """The legs of a `legs` entry, built: each a square leg from the floor's plane to `top` that
    stands in the wall's frame as leg_section gives it. Its front face lies in the plane d = the
    leg's `d` and looks into the room, its middle on the line from u[0] at the floor to u[1] at
    `top`; it is as deep as it is wide, from its front towards the wall. Four faces and no ends.
    A ring of corners at each of leg_heights holds eight: each face's own two, so that every
    face wears the template from edge to edge (uv[ring][0] at its left corner, uv[ring][1] at
    its right, as one who faces it from outside sees them), all on one page. Two triangles for
    each face between two rings, wound so that the face looks outwards. The mesh is in the scan's
    frame, the legs in the entry's order."""
    heights = leg_heights(legs)
    corners, tris = [], []
    for leg in legs["at"]:
        first = len(corners)
        for y in heights:
            middle, width = (float(v) for v in leg_section(legs, leg, y))
            left, right, front, back = middle - width / 2, middle + width / 2, float(leg["d"]), leg["d"] - width
            # The faces in turn, each from its left to its right as seen from outside it: the front (from the room, where
            # u runs left to right), the side at the higher u, the back, the side at the lower u.
            corners += [(left, front, y), (right, front, y), (right, front, y), (right, back, y),
                        (right, back, y), (left, back, y), (left, back, y), (left, front, y)]
        for ring in range(LEG_RINGS - 1):
            for face in range(4):
                low = first + 8 * ring + 2 * face
                high = low + 8
                tris += [(low, low + 1, high + 1), (low, high + 1, high)]
    corners = np.array(corners, float).reshape(-1, 3)
    return Mesh(from_wall(wall, floor_z, corners[:, 0], corners[:, 1], corners[:, 2]),
                np.tile(np.tile(uv[:, None, :, :], (1, 4, 1, 1)).reshape(-1, 2), (len(legs["at"]), 1)),
                np.full(len(corners), page, np.int64), np.array(tris, np.int64).reshape(-1, 3))


def rebuild_legs(mesh, thing, wmap, floor_z):
    """A thing's mesh with the legs of its `legs` entry rebuilt, and what was done, in numbers.
    In this order: the legs' picture is read off the template face (leg_picture) on the mesh as
    it stands, since the template's triangles are among those the clear takes; the thing's
    triangles of every leg are cleared (clear_legs); the legs are built (leg_mesh) and added. A
    mirrored thing's entry gives the legs of the side its mirror keeps, and each is cleared and
    built again as it is reflected in the mirror's plane, with its twin's picture and its
    triangles the other way round, as the mirror itself does it (reflect)."""
    legs = thing["legs"]
    wall = wmap[legs["wall"]]
    plane = mirror_plane(wmap[thing["mirror"]["wall"]], thing["mirror"]["about"]) if "mirror" in thing else None
    uv, page = leg_picture(mesh, wall, floor_z, legs, thing["id"])
    cleared, taken, parted = clear_legs(mesh, wall, floor_z, legs, plane)
    built = leg_mesh(wall, floor_z, legs, uv, page)
    if plane is not None:
        built = reflect(built, np.zeros(len(built.P), bool), *plane)
    out = Mesh(np.concatenate([cleared.P, built.P]), np.concatenate([cleared.UV, built.UV]),
               np.concatenate([cleared.page, built.page.astype(cleared.page.dtype)]), np.concatenate([cleared.tris, built.tris + len(cleared.P)]))
    return out, dict(wall=legs["wall"], top=legs["top"], clearBelow=legs["clearBelow"], built=len(legs["at"]) * (1 if plane is None else 2),
                     trianglesCleared=taken, trianglesCut=parted, trianglesAdded=int(len(built.tris)), cornersAdded=int(len(built.P)))


# --- the rear --------------------------------------------------------------------------------------------

def clear_rear(mesh, wall, rear):
    """The mesh without what lies behind a `rear` entry's cut. Every triangle with a corner
    behind the plane d = cut of the wall's frame is cut ON the plane and only its part before
    it, towards the room, is kept (clip); one that lies wholly behind it goes whole. The mesh is
    the thing as the stages before left it, so what is taken is the scan's triangles and, with
    them, a mirror's reflections and the hole closing's fans that lie there. Returns (the mesh,
    which of its corners lie on the cut's plane, how many triangles were taken, how many of
    those were cut and kept in part)."""
    _, d = wall_coordinates(wall, mesh.P)
    s = d - float(rear["cut"])
    s = np.where(np.abs(s) <= ON_PLANE, 0.0, s)                        # as clip() takes a corner on the plane
    taken = (s[mesh.tris] < 0).any(axis=1)
    cleared, on = clip(mesh, s)
    return cleared, on, int(taken.sum()), int((taken & (s[mesh.tris] > 0).any(axis=1)).sum())


def rear_outline(mesh, on, wall, floor_z, rear, name):
    """The thing's outline in the plane of a `rear` entry's cut, read off the cleared mesh (`on`:
    which of its corners lie on the plane; clear_rear), made one unbroken line and stood on the
    floor.

    The outline is made of the sides the mesh's triangles have in the plane (both corners on
    it). Each is a side of the outline however short, and two of them are joined where they
    share a corner of the mesh; a side of no length (its two corners at one place, to within
    ON_PLANE) is left out. So the sides are runs, each from one loose end (a corner with one
    side) to another. Where the mesh has two corners for one (a scan repeats a corner wherever
    its texture is cut, each page's copy rounded on that page's own steps), two runs end on
    corners that no side joins. Loose ends within WELD of each other are one place of the
    outline, and it runs on from the one into the other; where the two stand apart (further
    than ON_PLANE), a side of its own joins them: from the first, to a new corner at the
    second's place that wears the first's picture, so that the join's triangles read one page.
    So a join is never longer than WELD, and nothing else is welded: corners that stand close
    along the outline (a finely made curve) stay the corners they are, each side between them
    a side.

    Which loose end runs on into which: a run no longer than WELD (a strip of texture that
    tapers to nothing at the cut) has both its ends at one place, and they are never each
    other's. Loose ends are tied where they stand within WELD of each other, or are the two
    ends of such a short run; of the ends tied to one another as many are paired as can be.
    Where that can be done in more ways than one, a way that closes the fewest of their runs
    into rings of their own is taken (two short runs in a row are a line through both, not a
    ring beside the line), and of those the way with the least to bridge; of ways equal in
    all three, the first found, in the order of the ends' places and then of their numbers
    in the mesh. No more than REAR_ENDS ends tied to one another are paired: more are
    refused, in words of their own. An end left over is the outline's own end where every
    loose end beside it lies on its own way out: over its run to that run's other end and,
    for as long as that end is tied to it and runs on, into the next run and over that (the
    outline's last sides, each short and on a page of its own). Otherwise three runs end at
    one place, and the skin forks. So does it where a loose end has no other by it but
    stands within WELD of a corner of another part of the skin (its own run counts as its
    own for as far as it stays within WELD of the end, straight: a bend by the end is no
    other part). A second skin that only crosses the outline between its corners is not
    found so: it shows as pieces, or in the run one way round below.

    What this does not tell apart. A part of the skin thinner than WELD whose two faces are
    each cut by a seam (a fin, a fold) may be walked with its faces taken for each other:
    the nearest ends are then across it, not along it. A second sheet that lies within
    REAR_KINK of the skin, seen from the middle of the foot, passes for the skin's own
    wandering. And where two ways of pairing are equal to the last bit, the one taken goes
    by the numbers of the mesh's corners; a scan's order is fixed, so a build is the same
    each time.

    The loose ends that are left are the outline's ends, and there must be two. It is walked
    from the one with the lesser u to the other. An end that lies above the floor's plane, by
    no more than REAR_FOOT, gets a new corner straight below it on the plane, with its own
    picture, and a side down to it.

    Seen from the place on the floor midway between its feet, where the fan that closes it at
    the back meets, the outline must run one way round: up, over and down. A scan's skin
    wanders by millimetres, so a corner may stand back from the way the outline has come round
    so far, but by no more than REAR_KINK: its distance from the line of sight to the corner
    furthest round before it (from the middle itself, where it stands more than a quarter turn
    back). There the fan's triangles lie over one another by that much. A corner at the very
    middle of the foot is no direction to have come round to, and is passed over.

    Returns (the mesh with the new corners added: the joins' in the order walked, then the
    feet's; the outline as a list of sides (a, b), corners of that mesh, in the order walked,
    each side run that way; how many ends were taken down; how many joins were made; how far
    the corner that stands furthest back does, metres). Refuses, by the thing's id: a cut that
    meets nothing of the thing, or has one of its triangles lying in its plane; an outline
    that forks (three sides or more of the mesh at one corner; a loose end within WELD of a
    corner of another part of the skin, with no other loose end by it; three runs that end at
    one place); more than REAR_ENDS loose ends tied to one another; one in pieces, and a
    closed ring, alone or beside the line; an end under the floor's plane or more than
    REAR_FOOT above it; two ends at one place along the wall; a side that lies in the floor's
    own plane; and an outline that hangs over itself, a corner of it standing further back
    than REAR_KINK."""
    from scipy.spatial import cKDTree  # noqa: PLC0415 - only this step needs scipy
    said = f"thing {name}: rear: the cut (d {float(rear['cut']):g} on wall {rear['wall']})"
    lies = on[mesh.tris]
    if lies.all(axis=1).any():
        raise SystemExit(f"{said} has {int(lies.all(axis=1).sum())} of the thing's triangles lying in its own plane: the thing's outline there is not a line. Move the cut a millimetre")
    found = [(int(mesh.tris[i, k]), int(mesh.tris[i, (k + 1) % 3])) for k in range(3) for i in np.flatnonzero(lies[:, k] & lies[:, (k + 1) % 3])]
    if not found:
        raise SystemExit(f"{said} meets none of the thing's skin: the thing lies wholly before it, or wholly behind")
    sides = [(a, b) for a, b in found if np.abs(mesh.P[a] - mesh.P[b]).max() > ON_PLANE]
    if not sides:
        raise SystemExit(f"{said} meets the thing's skin only in sides of no length ({len(found)}): there is no outline there to carry back. Move the cut")
    u, _ = wall_coordinates(wall, mesh.P)
    y = mesh.P[:, 2] - floor_z

    def place(corner):
        return f"u {u[corner]:.3f}, {y[corner]:.3f} m above the floor"

    def by_place(corner):
        return (float(u[corner]), float(y[corner]), corner)

    def apart(a, b):
        """How far apart two corners stand: plain sums and one root, as wall_coordinates() gives its reason."""
        dx, dy, dz = (float(v) for v in mesh.P[a] - mesh.P[b])
        return float(np.sqrt(dx * dx + dy * dy + dz * dz))

    at = collections.defaultdict(list)                                  # each corner's sides, by their numbers
    for k, (a, b) in enumerate(sides):
        at[a].append(k)
        at[b].append(k)
    corners = sorted(at)
    loose = [corner for corner in corners if len(at[corner]) == 1]

    def forked(first, beside_it):
        meet = len({k for corner in [first] + beside_it for k in at[corner]})
        raise SystemExit(f"{said}: the thing's skin forks in the cut's plane at {place(first)} ({meet} sides meet there): a second skin "
                         "of the mesh stands in the cut, or the skin folds on itself. Move the cut to where the skin is one sheet")

    branching = [corner for corner in corners if len(at[corner]) > 2]
    if branching:
        forked(min(branching, key=by_place), [])
    # No corner has more than two sides, so the sides are runs: each from one loose end to another, or a ring.
    run, far = {}, {}                                                   # for each loose end: its run's corners in order from it and the run's length along its sides; and the run's other end
    for end in loose:
        path, gone, came = [end], 0.0, None
        while True:
            onward = [k for k in at[path[-1]] if k != came]
            if not onward:
                break
            came = onward[0]
            a, b = sides[came]
            there = b if a == path[-1] else a
            gone += apart(path[-1], there)
            path.append(there)
        run[end], far[end] = (path, gone), path[-1]
    tree = cKDTree(mesh.P[corners])
    strangers, beside = {}, {}                                          # for each loose end: the corners of other parts of the skin within WELD of it; and the loose ends it may run on into
    for end in loose:
        mine = set()                                                    # its own run, for as far as that stays within WELD of it, straight: no other part of the skin
        for corner in run[end][0]:
            if apart(end, corner) > WELD:
                break
            mine.add(corner)
        near = [corners[i] for i in sorted(tree.query_ball_point(mesh.P[end], WELD)) if corners[i] != end]
        strangers[end] = [corner for corner in near if len(at[corner]) != 1 and corner not in mine]
        # another loose end within WELD of it; but never the other end of its own run where that run is no longer than WELD: such a run has both its ends at one place
        beside[end] = [corner for corner in near if len(at[corner]) == 1 and not (corner == far[end] and run[end][1] <= WELD)]

    def rings_closed(pairs):
        """How many rings a pairing closes among its own runs: from an end over its run to that run's other end,
        on into the end that one is paired with, over that one's run, and so back to where it began."""
        into = {}
        for a, b in pairs:
            into[a], into[b] = b, a
        closed, seen = 0, set()
        for start in into:
            here = start
            while here not in seen:
                seen.add(here)
                there = far[here]
                seen.add(there)
                if there not in into:
                    break
                here = into[there]
                if here == start:
                    closed += 1
        return closed

    def paired(group):
        """Of a group of loose ends (in the order of their places), the pairing that joins the most of them; of
        those, one that closes the fewest of their runs into rings of their own (two short runs in a row are a
        line through both, not a ring beside the line); of those, the one with the least to bridge; of equal
        ones, the first found."""
        best = [None, []]

        def go(k, used, pairs, total):
            while k < len(group) and group[k] in used:
                k += 1
            if k == len(group):
                key = (-len(pairs), rings_closed(pairs), total)
                if best[0] is None or key < best[0]:
                    best[0], best[1] = key, pairs
                return
            end = group[k]
            for other in group[k + 1:]:
                if other not in used and other in beside[end]:
                    go(k + 1, used | {end, other}, pairs + [(end, other)], total + apart(end, other))
            go(k + 1, used | {end}, pairs, total)

        go(0, frozenset(), [], 0.0)
        return best[1]

    joined, tied = {}, {}                                               # for each loose end: the one it runs on into; and its group, itself in it
    for first in sorted(loose, key=by_place):
        if first in tied:
            continue
        group, waiting = [], [first]                                    # the loose ends tied to this one: beside one another, or the two ends of one short run
        while waiting:
            end = waiting.pop()
            if end not in tied:
                tied[end] = group
                group.append(end)
                waiting += beside[end] + ([far[end]] if run[end][1] <= WELD else [])
        group.sort(key=by_place)
        if len(group) > REAR_ENDS:
            raise SystemExit(f"{said}: {len(group)} loose ends of the thing's skin are tied to one another (each within {WELD * 1000:g} mm of another, or the "
                             f"two ends of a run no longer than that), from {place(group[0])} to {place(group[-1])}, and no more than {REAR_ENDS} are paired: "
                             "the scan's skin is cut into too many short pieces in a row there. Move the cut")
        for a, b in paired(group):
            joined[a], joined[b] = b, a
    for end in sorted(loose, key=by_place):
        if end in joined:
            continue
        if strangers[end] and not beside[end]:
            forked(end, strangers[end])
        # Left over beside other loose ends. It is the outline's own end where each of them lies on its own way out: over
        # its run to that run's other end and, for as long as that end is tied to it and runs on, into the next run and
        # over that (the outline's last sides, each short and on a page of its own). Otherwise three runs meet here.
        way, here = {end}, end
        for _ in tied[end]:                                             # no more runs than there are ends tied here
            there = far[here]
            if there not in tied[end]:
                break
            way.add(there)
            if there not in joined:
                break
            here = joined[there]
            way.add(here)
        if any(other not in way for other in beside[end]):
            forked(end, beside[end])
    ends = sorted((corner for corner in loose if corner not in joined), key=by_place)
    piece = {corner: corner for corner in corners}                      # the pieces the skin is in, in the cut's plane: two corners a side or a join ties are in one

    def of(corner):
        while piece[corner] != corner:
            piece[corner] = piece[piece[corner]]
            corner = piece[corner]
        return corner

    for a, b in sides + sorted(joined.items()):
        piece[of(a)] = of(b)
    whole = len({of(corner) for corner in corners})
    if not ends:
        ring = f"a closed ring of {len(sides)} sides" if whole == 1 else f"{whole} closed rings, of {len(sides)} sides together"
        raise SystemExit(f"{said}: the thing's skin in the cut's plane is {ring}, with no end at the floor: `rear` draws a thing "
                         "that stands on the floor and has no underside")
    if len(ends) != 2:
        raise SystemExit(f"{said}: the thing's skin in the cut's plane is in {len(ends) // 2} pieces (it ends at {'; at '.join(place(corner) for corner in ends)}): "
                         "the skin has a hole where the cut crosses it, or a second sheet of the mesh stands in the cut. Move the cut to where "
                         "the skin is whole, and one sheet")
    walk, walked, here = [], set(), ends[0]
    while True:
        onward = [k for k in at[here] if k not in walked]
        if not onward:
            break
        walked.add(onward[0])
        a, b = sides[onward[0]]
        there = b if a == here else a
        walk.append((here, there))
        here = joined.get(there, there)                                 # from a loose end the outline runs on into the one beside it
    if len(walk) != len(sides):
        rings = "a ring" if whole == 2 else f"{whole - 1} rings"
        raise SystemExit(f"{said}: the thing's skin in the cut's plane is in more than one piece: beside the line from the floor to the floor, "
                         f"{len(sides) - len(walk)} sides make {rings} joined to nothing. Move the cut to where the skin is one sheet")
    low, high = walk[0][0], walk[-1][1]
    if not u[high] - u[low] > WELD:
        raise SystemExit(f"{said}: the outline's two ends stand at one place along the wall ({place(low)}; {place(high)}): it encloses nothing to draw back")
    P, UV, page = [mesh.P], [mesh.UV], [mesh.page]

    def new(position, like):
        """A new corner at a place, wearing the picture of one of the mesh's own corners: its number."""
        P.append(np.array([[float(v) for v in position]]))
        UV.append(mesh.UV[like][None])
        page.append(mesh.page[like][None])
        return len(mesh.P) + len(P) - 2

    line, joins = [], 0
    for k, (a, b) in enumerate(walk):
        line.append((a, b))
        if k + 1 < len(walk) and walk[k + 1][0] != b and np.abs(mesh.P[walk[k + 1][0]] - mesh.P[b]).max() > ON_PLANE:
            line.append((b, new(mesh.P[walk[k + 1][0]], b)))
            joins += 1
    feet = 0
    for end in (low, high):
        if y[end] < -ON_PLANE:
            raise SystemExit(f"{said}: the outline's end at u {u[end]:.3f} lies {-y[end] * 100:.1f} cm under the floor's plane: a drawn side stands on that plane")
        if y[end] > REAR_FOOT:
            raise SystemExit(f"{said}: the outline's end at {place(end)} is more than {REAR_FOOT * 100:g} cm above the floor's plane: the scan's skin stops "
                             "short of the floor there, and a drawn side stands on it. Move the cut to where the skin reaches the floor")
        if y[end] > ON_PLANE:
            feet += 1
            foot = new((mesh.P[end, 0], mesh.P[end, 1], floor_z), end)
            line = [(foot, end)] + line if end == low else line + [(end, foot)]
    stood = Mesh(np.concatenate(P), np.concatenate(UV), np.concatenate(page), mesh.tris)
    u, _ = wall_coordinates(wall, stood.P)
    y = stood.P[:, 2] - floor_z
    middle = (u[line[0][0]] + u[line[-1][1]]) / 2

    def sight(corner):
        """Where a corner stands from the middle of the foot: along the wall, and above the floor (never under it)."""
        return float(u[corner] - middle), max(float(y[corner]), 0.0)

    # Walked from the lesser u, the outline runs up, over and down: seen from the middle of its foot, each corner
    # stands further round than the one before. `furthest` is the corner furthest round so far.
    furthest, kink = line[0][0], 0.0
    for a, b in line:
        if abs(y[a]) <= ON_PLANE and abs(y[b]) <= ON_PLANE:
            raise SystemExit(f"{said}: the outline's side from {place(a)} to {place(b)} lies in the floor's own plane: the thing's skin runs along the floor "
                             "there, and a side drawn back from it would lie in the floor. Move the cut to where the skin stands up from the floor")
        (fu, fy), (bu, by) = sight(furthest), sight(b)
        turn = fu * by - fy * bu                                        # twice the area of the triangle from the middle of the foot to the two, signed: more than nothing where b stands back
        if not turn > 0:
            if bu != 0.0 or by != 0.0:                                  # a corner at the very middle of the foot is no direction to have come round to
                furthest = b
            continue
        # how far b stands from the line of sight to `furthest`; a corner more than a quarter turn back, its whole distance from the middle
        back_by = turn / float(np.sqrt(fu * fu + fy * fy)) if fu * bu + fy * by > 0 else float(np.sqrt(bu * bu + by * by))
        kink = max(kink, back_by)
        if back_by > REAR_KINK:
            shown = max(round(back_by * 1e5), round(REAR_KINK * 1e5) + 1) / 100         # to a hundredth of a millimetre, and never the limit itself: this corner is past it
            raise SystemExit(f"{said}: the outline cannot be closed at the back from the middle of its foot (u {middle:.3f} on the floor): seen from there its corner at "
                             f"{place(b)} stands {shown:.2f} mm back from where the outline had come round to, at {place(furthest)}, and no more than "
                             f"{REAR_KINK * 1000:g} mm is taken for a scan's own wandering. The outline hangs over itself")
    return stood, line, feet, joins, kink


def rear_mesh(mesh, line, wall, floor_z, rear):
    """What a `rear` entry draws behind its cut: the outline (rear_outline: `line`, on the mesh
    that holds its corners) carried straight back to the plane d = back, and closed there. For
    each side of the outline, in order: a strip of two triangles from the side to its copy in
    the plane d = back, looking out of the outline (to the left of the side as it is walked); a
    corner of the outline that two sides share has one copy there, which their strips share.
    Then, for each side in order, one triangle of the fan that closes the outline at the back,
    looking towards the wall: its side's two corners, on copies of their own (the back is
    another face than the strips: it shares no corner with them), and a third on the floor's
    plane midway between the outline's feet. A copy wears its corner's picture, and a fan
    triangle's third corner the middle of its side's two, on that side's page. Returns the new
    corners and the triangles as a mesh whose triangles number the corners after `mesh`'s own:
    the strips' copies, then the fan's, each in the order the outline is walked, then the fan's
    third corners, one a side; the strips' triangles, then the fan's."""
    u, _ = wall_coordinates(wall, mesh.P)
    y = mesh.P[:, 2] - floor_z
    back = float(rear["back"])
    along = np.array([float(wall["uE57"][0]), float(wall["uE57"][1]), 0.0])
    into = np.array([float(wall["normalE57"][0]), float(wall["normalE57"][1]), 0.0])
    P, UV, page, tris = [], [], [], []

    def add(position, picture, on_page):
        P.append(position)
        UV.append(picture)
        page.append(on_page)
        return len(mesh.P) + len(P) - 1

    def copy(corner, of):
        if corner not in of:
            of[corner] = add(from_wall(wall, floor_z, u[corner], back, y[corner]), mesh.UV[corner], mesh.page[corner])
        return of[corner]

    def where(corner):
        return mesh.P[corner] if corner < len(mesh.P) else P[corner - len(mesh.P)]

    def wound(a, b, c, want):
        """The triangle, turned where it looks away from `want`."""
        return (a, b, c) if float(np.cross(where(b) - where(a), where(c) - where(a)) @ want) >= 0 else (a, c, b)

    behind = {}
    for a, b in line:
        outward = (u[b] - u[a]) * np.array([0.0, 0.0, 1.0]) - (y[b] - y[a]) * along      # the outline runs up, over and down from its lesser u: out of it is on a side's left
        a_back, b_back = copy(a, behind), copy(b, behind)
        tris += [wound(a, b, b_back, outward), wound(a, b_back, a_back, outward)]
    centre = from_wall(wall, floor_z, (u[line[0][0]] + u[line[-1][1]]) / 2, back, 0.0)
    closing = {}
    for a, b in line:
        copy(a, closing)
        copy(b, closing)
    for a, b in line:
        tris.append(wound(closing[a], closing[b], add(centre, (mesh.UV[a] + mesh.UV[b]) / 2, mesh.page[a]), -into))
    return Mesh(np.array(P, float).reshape(-1, 3), np.array(UV, float).reshape(-1, 2), np.array(page, mesh.page.dtype), np.array(tris, np.int64).reshape(-1, 3))


def draw_rear(mesh, thing, wmap, floor_z):
    """A thing's mesh with its rear drawn (its `rear` entry), and what was done, in numbers. In
    this order: everything behind the cut is cleared (clear_rear); the outline the kept part has
    in the cut's plane is read, made one line and stood on the floor (rear_outline); it is
    carried back and closed (rear_mesh). `sides` counts the outline's sides, the joins' and the
    feet's among them; `feet` its ends taken down to the floor; `joins` the places where two of
    the scan's corners that stand apart were joined; `kink` how far the corner of the outline
    that stands furthest back does, seen from the middle of its foot, to a tenth of a
    millimetre (0.0 where none stands back by as much as half of that); `u` and `top` say
    where the outline stands, to the millimetre. The corners added are the mesh's last
    `cornersAdded`: the joins', the feet's, then rear_mesh's."""
    rear = thing["rear"]
    wall = wmap[rear["wall"]]
    cleared, on, taken, parted = clear_rear(mesh, wall, rear)
    stood, line, feet, joins, kink = rear_outline(cleared, on, wall, floor_z, rear, thing["id"])
    built = rear_mesh(stood, line, wall, floor_z, rear)
    out = Mesh(np.concatenate([stood.P, built.P]), np.concatenate([stood.UV, built.UV]), np.concatenate([stood.page, built.page]), np.concatenate([stood.tris, built.tris]))
    corners = sorted({corner for side in line for corner in side})
    u, _ = wall_coordinates(wall, stood.P[corners])
    return out, dict(wall=rear["wall"], cut=rear["cut"], back=rear["back"], trianglesCleared=taken, trianglesCut=parted, sides=len(line), feet=feet, joins=joins,
                     kink=round(kink, 4), u=[round(float(u.min()), 3), round(float(u.max()), 3)], top=round(float((stood.P[corners, 2] - floor_z).max()), 3),
                     trianglesAdded=int(len(built.tris)), cornersAdded=feet + joins + int(len(built.P)))


def rear_in_boxes(drawn, thing, wmap, floor_z):
    """Refuses a `rear` whose drawn corners (`drawn`: their positions) leave the thing's own
    heights, or leave where check_room held the thing to the room in plan
    (roomlib.thing_regions): its walls' boxes together and, for a mirrored thing, the
    reflection of the side of them its mirror keeps. The stage comes after the mirror, so a
    mirrored thing's rear is drawn on both sides of the mirror's plane, and on the far side it
    lies outside the boxes, as the thing's own mesh does there. A corner may stand IN_BOX
    outside. What is drawn is a part of the thing. The checker holds `back` to the box on the
    rear's own wall; where the outline stands in a box on another wall it cannot know (a thing
    before two walls: carried back, a corner of the outline may pass that box's end)."""
    said = f"thing {thing['id']}: rear:"
    y = drawn[:, 2] - floor_z
    low, high = thing["y"]
    off = (y < low - IN_BOX) | (y > high + IN_BOX)
    if off.any():
        raise SystemExit(f"{said} what it draws leaves the thing's own heights (y {low:g}..{high:g}): {int(off.sum())} of its corners, one at {float(y[off][0]):.3f} m "
                         "above the floor. What is drawn is a part of the thing")

    def missed(P):
        """For each of the thing's boxes: which positions it does not hold, and where they stand in its wall's frame."""
        found = []
        for box in thing["walls"]:
            u, d = wall_coordinates(wmap[box["wall"]], P)
            (u0, u1), (d0, d1) = box["u"], box["d"]
            found.append(((u < u0 - IN_BOX) | (u > u1 + IN_BOX) | (d < d0 - IN_BOX) | (d > d1 + IN_BOX), u, d))
        return found

    own = missed(drawn)
    out = np.zeros(len(drawn), bool)
    for miss, _, _ in own:
        out |= miss
    mirror = thing.get("mirror")
    if mirror and out.any():
        origin, direction = mirror_plane(wmap[mirror["wall"]], mirror["about"])
        s = before_plane(drawn, origin, direction)                      # how far past the mirror's plane each corner stands, along its wall: its twin stands as far before it
        twin_kept = (-s >= -IN_BOX) if mirror["keep"] == "right" else (-s <= IN_BOX)
        twin_out = np.zeros(len(drawn), bool)
        for miss, _, _ in missed(drawn - 2.0 * s[:, None] * direction):
            twin_out |= miss
        out &= twin_out | ~twin_kept                                    # held after all where its twin stands in every box, on the side the mirror keeps
    for box, (miss, u, d) in zip(thing["walls"], own):
        bad = miss & out
        if bad.any():
            raise SystemExit(f"{said} what it draws leaves the thing's own box on wall {box['wall']} (u {box['u'][0]:g}..{box['u'][1]:g}, d {box['d'][0]:g}..{box['d'][1]:g})"
                             f"{' and the reflection of the side its mirror keeps' if mirror else ''}: {int(bad.sum())} of its corners, "
                             f"one at u {float(u[bad][0]):.3f}, d {float(d[bad][0]):.3f}. What is drawn is a part of the thing, and its boxes are what was held to "
                             "the room's outline. Widen that box, or move `back`")


# --- one thing -------------------------------------------------------------------------------------------

def build(cfg, scan, thing, usual=None):
    """One of a config's things out of the scan's mesh: (mesh, facts). The mesh is in the scan's
    frame, standing on the floor's plane (settled), with each corner's texture position in its
    own page; `facts` counts what each stage took and left. `usual` is the scan's usual texels
    a metre (usual_density), worked out here when it is not given. Refuses, by the thing's id,
    a box that holds none of the mesh, a thing none of whose pieces is as large as its
    `leastArea`, a `rear` entry whose cut does not meet the thing's skin in one line that stands
    on the floor (rear_outline) or whose drawn corners leave the thing's own boxes
    (rear_in_boxes), and a `legs` entry whose template is not one whole picture on a face of
    the scan (leg_picture)."""
    wmap = roomlib.wall_map(cfg)
    floor_z = cfg["transform"]["floorZ"]
    if usual is None:
        usual = usual_density(scan.P, scan.UV, scan.tris)
    scanned = scan.P
    on_plane, laid = settled(scan.P, floor_z)
    scan = scan._replace(P=on_plane)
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
    seen = pictured(scanned, scan.UV, tris, usual)        # as the scan has them: laid on the plane a triangle is shorter, and its picture would read finer than it is
    tris = tris[seen]
    drops = thing.get("drop", [])
    keep = outside_boxes(scan.P, tris, floor_z, boxes[0][0], drops)
    facts = dict(cut=dict(triangles=int(in_box), ofTheFloor=int(floor_count), withoutPicture=int((~seen).sum())),
                 drop=dict(boxes=len(drops), triangles=int((~keep).sum())))
    tris = tris[keep]
    if not len(tris):
        raise SystemExit(f"thing {thing['id']}: its drop boxes leave nothing of it")
    twice = given_twice(tris)             # before the pieces, so that a piece's area counts each of its faces once
    facts["twice"] = dict(triangles=int(twice.sum()))
    tris = tris[~twice]
    label, area = pieces(scan.P, tris)
    large = area >= thing["leastArea"]
    if not large.any():
        raise SystemExit(f"thing {thing['id']}: its largest piece is {area[0]:.3f} m2, less than its leastArea {thing['leastArea']:g}")
    tris = tris[large[label]]
    facts["pieces"] = dict(leastArea=thing["leastArea"], kept=int(large.sum()), dropped=int((~large).sum()),
                           keptArea=round(float(area[large].sum()), 4), droppedArea=round(float(area[~large].sum()), 4),
                           largestDropped=round(float(area[~large].max()), 4) if (~large).any() else None)
    used = np.unique(tris)
    facts["floor"] = dict(cornersLaid=int(laid[used].sum()), lowest=round(float((scanned[used, 2] - floor_z).min()), 4))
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
    if "rear" in thing:           # after the holes, and only for a thing that asks: a thing without one has no such key in its report, which is as it was
        mesh, repair["rear"] = draw_rear(mesh, thing, wmap, floor_z)
        rear_in_boxes(mesh.P[len(mesh.P) - repair["rear"]["cornersAdded"]:], thing, wmap, floor_z)
    if "legs" in thing:           # last, and only for a thing that asks: a thing without legs has no such key in its report, which is as it was
        mesh, repair["legs"] = rebuild_legs(mesh, thing, wmap, floor_z)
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
    page read: every texel whose centre lies within OWN_REACH texels, each way, of a triangle's
    place in the page. A sample taken anywhere on a triangle reads the four texels whose centres
    stand round it, and over the whole triangle those are these texels and no others. It is
    worked out on the triangle itself and not by filling its outline: a triangle thinner than a
    texel passes between the texels' centres, and a fill gives it none of them, or a few apart.

    A texel is one of them when the square of OWN_REACH texels each way round its centre meets
    the triangle. Two such shapes are apart only where a straight line parts them, and where one
    does, one of five does: a line along the columns, one along the rows (the columns and rows
    looked at below are those neither of these parts from the triangle), or one along a side of
    the triangle. A triangle whose corners lie on one line, or on one point, is held to the same
    test and comes out as that line or point."""
    own = np.zeros((side, side), bool)
    for tri in mesh.tris[mesh.page[mesh.tris[:, 0]] == number]:
        at = np.clip(mesh.UV[tri], 0, 1) * side                     # its corners in texels: column (u), row (v from the top)
        first = np.maximum(np.ceil(at.min(axis=0) - OWN_REACH - 0.5), 0).astype(np.int64)
        last = np.minimum(np.floor(at.max(axis=0) + OWN_REACH - 0.5), side - 1).astype(np.int64)
        if (last < first).any():
            continue
        column, row = np.meshgrid(np.arange(first[0], last[0] + 1) + 0.5, np.arange(first[1], last[1] + 1) + 0.5)
        near = np.ones(column.shape, bool)
        for k in range(3):
            a, b = at[k], at[(k + 1) % 3]
            nc, nr = a[1] - b[1], b[0] - a[0]                       # square to the side a-b: its part along the columns, and along the rows
            corners = at[:, 0] * nc + at[:, 1] * nr                 # how far along that direction the triangle lies,
            centre = column * nc + row * nr                         # each texel's centre,
            reach = OWN_REACH * (abs(nc) + abs(nr))                 # and how far its square reaches either side of it
            near &= (centre + reach >= corners.min()) & (centre - reach <= corners.max())
        own[first[1]:last[1] + 1, first[0]:last[0] + 1] |= near
    return own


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
    wrong. The refusals are the web reader's (thing-mesh.ts), and one more: a mesh with no corners
    or no triangles. The web's mesh reader would take such a file; it is the record that refuses
    it there, whose counts are whole numbers from 1 and are held to the file's. Here it is refused
    as a file, so that nothing downstream (a publish working out its bounds) is handed arrays of
    nothing."""
    if len(data) < HEADER or data[:4] != MAGIC:
        raise ValueError(f"not a {MAGIC.decode()} file")
    count, triangles, width = struct.unpack_from("<3I", data, 4)
    if width not in (2, 4):
        raise ValueError(f"an index of {width} bytes (2 or 4)")
    if not count or not triangles:
        raise ValueError(f"{count} corners and {triangles} triangles: a mesh has at least one of each")
    if len(data) != mesh_length(count, triangles, width):
        raise ValueError(f"{len(data)} bytes, but {count} corners and {triangles} triangles of {width}-byte indices take {mesh_length(count, triangles, width)}")
    positions = np.frombuffer(data, "<f4", count * 3, HEADER).reshape(count, 3)
    uvs = np.frombuffer(data, "<f4", count * 2, HEADER + 12 * count).reshape(count, 2)
    tris = np.frombuffer(data, "<u2" if width == 2 else "<u4", triangles * 3, HEADER + 20 * count).reshape(triangles, 3)
    if int(tris.max()) >= count:
        raise ValueError(f"an index {int(tris.max())} past the last of {count} corners")
    if not np.isfinite(positions).all():
        raise ValueError("a position that is not a finite number")
    if not np.isfinite(uvs).all():
        raise ValueError("a texture position that is not a finite number")
    return positions, uvs, tris


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def frame(cfg, thing):
    """What a thing's cut hangs on besides its own config entry: where the floor's plane is and how
    the planner's frame lies in the scan's (the room's transform, less its note), and each of its
    walls' frames in the scan (roomlib.walls: they follow from the transform and the outline). The
    report keeps it, so that a publish can tell a file cut before the room, or a wall, was moved."""
    wmap = roomlib.wall_map(cfg)
    return dict(transform={key: value for key, value in cfg["transform"].items() if key != "note"},
                walls={box["wall"]: {key: list(wmap[box["wall"]][key]) for key in ("cornerE57", "uE57", "normalE57")} for box in thing["walls"]})


def entry(thing, positions, tris, facts, files):
    """One thing's entry in proj/things.json. Its first keys are the record's (survey.json's
    `things` block takes them as they stand); then what each stage did (`facts`, among them the
    step's `frame`); `config` is the thing as the config gave it, so a later publish can tell a
    file cut for another box; `files` is each file's size and SHA-256."""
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
    """The things step: writes each thing's two files and proj/things.json (cwd: the work directory).
    The report is taken away first and written last, whole or not at all (through a file beside
    it that is then given its name): a step that is stopped half way leaves no report, and a
    publish says the step has not run."""
    things = room.things()
    report = os.path.join(out, REPORT)
    if os.path.exists(report):
        os.remove(report)
    scan = load_scan() if things else None
    usual = usual_density(scan.P, scan.UV, scan.tris) if things else None
    entries = []
    for thing in things:
        mesh, facts = build(room.cfg, scan, thing, usual)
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
        facts = dict(facts, pages=pages, pictureSize=[int(picture.shape[1]), int(picture.shape[0])], usualDensity=usual, frame=frame(room.cfg, thing))
        entries.append(entry(thing, positions, mesh.tris, facts, files))
        low, high = entries[-1]["bounds"]["min"], entries[-1]["bounds"]["max"]
        print(f"thing {thing['id']}: {len(positions)} corners, {len(mesh.tris)} triangles, {facts['area']} m2, {len(pages)} pages, "
              f"x {low[0]:.3f}..{high[0]:.3f} y {low[1]:.3f}..{high[1]:.3f} z {low[2]:.3f}..{high[2]:.3f}; "
              f"pieces kept {facts['pieces']['kept']}, dropped {facts['pieces']['dropped']}")
    with open(report + ".part", "w", encoding="utf-8", newline="\n") as f:
        json.dump(dict(things=entries), f, indent=1)
        f.write("\n")
    os.replace(report + ".part", report)
    print(f"things: {len(entries)} written")
