"""T0: the proofs that need no build (seconds).

- prove-build-identity.py --static on the Grand Hall: every config-derived table equals the old
  scripts' literals; and it notices a changed value.
- prove-grand-hall.py still PROVED after the roomlib and survey.outputs changes.
- build-room.py --plan: the Grand Hall opens no gate; the Saloon opens exactly the expected ones;
  --expect-legacy refuses the Saloon; a config missing survey blocks is refused by name.
- a config that is missing, not JSON or not well-formed is refused by what is wrong with it, in
  every mode and before anything is written, never by a traceback; so is a config without the
  survey block a publish reads.
- check_room.py's new checks fire (relief ids, view depth, glass outline, outputs, occluders), and
  it holds the config's `things` to the room (their boxes, their mirror, their drop boxes, and
  the legs to rebuild: to each other, to the thing's boxes and to the side its mirror keeps).
- the record's `things` block: what the Saloon's says (from the things step run on a stand-in scan),
  none for a room without things, each spoiled block refused, and a publish refused when the files
  are not the step's own.
- the prover's self-test (including a linked depth map reported as linked, not identical).
- the survey's hand-run scripts say what stopped them, and a trial on part of a wall leaves the
  build's labels alone.
- the driver's refusals before anything is written (--reuse-depth without --inputs-from, --publish
  with another checkout's node modules, a pinned atlas with nothing published to take the alpha
  from), publishing a pinned atlas as build.sh does, the canvases' walls,
  the config refusals (a recess on the photo, a glass block the build would ignore), the inputs
  link (depth maps only with --reuse-depth, every link recorded), publishing refused on a glass
  disagreement, and a CRLF checkout of a config hashing as its LF one.
The --static proofs and the manifest check need the twin's manifest (SURVEYED_ROOMS_MANIFEST);
without it they are skipped and say so.
"""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOMS = os.path.dirname(HERE)
sys.path.insert(0, ROOMS)
import check_room  # noqa: E402
import roomlib  # noqa: E402
from roombuild import legacy  # noqa: E402
from roombuild.context import Room  # noqa: E402

SCRATCH = os.environ.get("SURVEYED_ROOMS_TEST_SCRATCH", os.path.join(tempfile.gettempdir(), "surveyed-rooms-tests"))
T0 = os.path.join(SCRATCH, "t0")
GH = os.path.join(ROOMS, "grand-hall.room.json")
SALOON = os.path.join(ROOMS, "saloon.room.json")
MANIFEST = os.environ.get("SURVEYED_ROOMS_MANIFEST")
ENV = {k: v for k, v in os.environ.items() if k not in ("SURVEYED_ROOMS_TEST_DEPTH_SIZE", "SURVEYED_ROOMS_NODE_ROOT")}


def need_manifest(test):
    return unittest.skipUnless(MANIFEST and os.path.exists(MANIFEST), "SURVEYED_ROOMS_MANIFEST (the twin's manifest.json) is not set")(test)


def py(*args, cwd=ROOMS, env=ENV):
    return subprocess.run([sys.executable, "-X", "utf8", *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8", env=env)


def variant(path, name, change):
    with open(path, encoding="utf-8") as f:
        room = json.load(f)
    change(room)
    os.makedirs(T0, exist_ok=True)
    out = os.path.join(T0, name)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(room, f, indent=1)
    return out, room


def check(room, manifest=True):
    schema = roomlib.load(os.path.join(ROOMS, "room.schema.json"))
    return check_room.check(room, schema, roomlib.load(MANIFEST) if manifest and MANIFEST and os.path.exists(MANIFEST) else None)


class StaticProof(unittest.TestCase):
    @need_manifest
    def test_grand_hall_static_identity(self):
        r = py("prove-build-identity.py", "--static", GH, "--manifest", MANIFEST)
        self.assertEqual(r.returncode, 0, r.stdout[-4000:] + r.stderr[-2000:])
        self.assertRegex(r.stdout, r"\n  \d+ checks, 0 differ")
        self.assertGreaterEqual(int(re.search(r"(\d+) checks", r.stdout).group(1)), 80)

    @need_manifest
    def test_static_notices_a_changed_value(self):
        changes = {
            "occluder": lambda r: r["occluders"][3].__setitem__("radius", 0.121),
            "patch": lambda r: next(e for e in r["edits"] if e["type"] == "patch").__setitem__("about", 10.567),
            "floor": lambda r: r["survey"]["floorPhoto"].__setitem__("ppm", 121),
            "atlas": lambda r: r["survey"]["atlas"]["placement"].reverse(),
            "relief": lambda r: r["survey"]["relief"].__setitem__("order", ["window", "door", "end", "fireplace"]),
            "projection": lambda r: r["survey"]["projection"]["dome"].__setitem__("cosMin", 0.11),
            "wall visibility": lambda r: r["survey"]["projection"]["walls"].__setitem__("maxDist", 15.0),
            "canvas": lambda r: next(e for e in r["edits"] if e["type"] == "canvas")["u"].__setitem__(0, 4.5),
            "detail": lambda r: r["survey"]["detail"].__setitem__("gutter", 4),
            "station": lambda r: r["stations"].pop(),
            "top": lambda r: r["survey"]["wallViews"]["heightRange"].__setitem__(1, 7.05),
        }
        for name, change in changes.items():
            path, _ = variant(GH, f"gh-{name}.room.json", change)
            r = py("prove-build-identity.py", "--static", path, "--manifest", MANIFEST)
            self.assertEqual(r.returncode, 1, f"--static missed a changed {name}")

    def test_prove_grand_hall_still_proved(self):
        r = py("prove-grand-hall.py", "--scratch", os.path.join(T0, "prove"))
        self.assertEqual(r.returncode, 0, r.stdout[-3000:])
        self.assertIn("PROVED", r.stdout)

    def test_the_grand_halls_views_are_the_ones_it_was_photographed_from(self):
        """The wall tiles and the ceiling's view, byte for byte: the digests are those of the two files the hall was first
        built from (views-walls.json and views-ceiling.json), taken down before the files went."""
        room = Room(GH, T0).cfg
        self.assertEqual(hashlib.sha256(roomlib.wall_views_bytes(room)).hexdigest(), "11526451315ed5e58abf50214cf27c9ced41920d175748e163032ad779a40a61")
        self.assertEqual(hashlib.sha256(roomlib.ceiling_view_bytes(room)).hexdigest(), "bc4968021199e06d2298baf05d4995db68cdaa72461685a1f0e8219bb53814c9")

    def test_the_survey_scripts_are_written_with_the_grand_halls_own_values(self):
        """The build points these scripts at a room's values before it runs them (roombuild/legacy.py). What stands in them
        is what it gives them for the Grand Hall, so that one run by hand, as their README has it, works on the same hall."""
        spec = importlib.util.spec_from_file_location("prove_grand_hall", os.path.join(ROOMS, "prove-grand-hall.py"))
        proof = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(proof)
        room = Room(GH, T0)
        for script, values in (("bestview.py", legacy.best_view_values(room)["bestview"]), ("canvasveil.py", legacy.canvasveil_values(room)),
                               ("project-walls.py", dict(NORMALS={w["name"]: tuple(room.normal3(w)[0]) for w in room.order})),
                               ("project-detail.py", legacy.project_detail_values(room)), ("pack-detail.py", legacy.pack_detail_values(room))):
            written = proof.py_constants(legacy.survey_path(script))
            self.assertEqual({name: written.get(name) for name in values}, values, script)

    def test_the_grand_hall_keeps_the_numbers_its_first_scripts_had(self):
        """Settings that neither the web app nor another case here has a number of its own for, as they stood in the scripts
        the hall was first built with (flatten-floor.py, wall-depth.py, relief-mesh.mjs, window-relief.py, pack-*.py)."""
        room = roomlib.load(GH)
        survey = room["survey"]
        self.assertEqual([(e["centre"], e["radius"]) for e in room["edits"] if e["type"] == "floor-refill"],
                         [([-0.13, -4.41], 0.85), ([9.02, -4.10], 0.85), ([-0.13, 4.93], 0.7), ([8.85, 4.93], 0.7)])
        self.assertEqual(survey["floorPhoto"]["refill"], dict(shift=1.8, innerFraction=0.75, easeDeg=4))
        self.assertEqual([survey["relief"][k] for k in ("simplifyError", "holdFloor", "holdCeiling")], [0.005, 0.04, 6.66])
        arch, square = dict(sashHalfWidth=0.55), dict(sashInset=0.1)
        self.assertEqual({o["id"]: (o["glazing"], {k: v for k, v in o["reveal"].items() if k not in ("depth", "sunLimitDeg")})
                          for o in room["openings"] if o["kind"] == "window"},
                         {"arch-fireplace": ("clear", arch), "arch-centre": ("clear", arch), "arch-end": ("clear", dict(arch, glassDepthFrom="arch-fireplace")),
                          "window-fireplace": ("clear", square), "window-end": ("clear", square)})
        out = survey["outputs"]
        self.assertEqual([(f["file"], *f["size"]) for f in out["walls"] + out["ceiling"] + out["domes"]["dome"] + out["floor"]],
                         [("walls-4096.webp", 4096, 4096), ("walls-2048.webp", 2048, 2048), ("ceiling-3072.webp", 3072, 1536),
                          ("ceiling-1536.webp", 1536, 768), ("dome-4096.webp", 4096, 768), ("dome-2048.webp", 2048, 384),
                          ("floor-2560.webp", 2560, 1280), ("floor-1280.webp", 1280, 640)])
        self.assertEqual(out["detail"], "detail")

    def test_prover_self_test(self):
        r = py("prove-build-identity.py", "--self-test", T0)
        self.assertEqual(r.returncode, 0, r.stdout[-3000:])
        self.assertIn("SELF-TEST PASSED", r.stdout)


class Plans(unittest.TestCase):
    def test_grand_hall_opens_no_gate(self):
        r = py("build-room.py", GH, os.path.join(T0, "plan-gh"), "--plan")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("ledger: empty", r.stdout)
        self.assertFalse(os.path.exists(os.path.join(T0, "plan-gh")), "--plan wrote files")

    def test_saloon_gates(self):
        r = py("build-room.py", SALOON, os.path.join(T0, "plan-saloon"), "--plan")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        gates = Counter(re.findall(r"^    (B\d+) ", r.stdout, re.M))
        # Off the floor's photograph: the band under the lobby door's open leaf, in three rectangles (the field's from the
        # field towards the room, the border's from along the wall, and one of both under the sideboard's end). The rows
        # come in the order of the config's edits, which is the order the rectangles are laid in, and where two overlap
        # the later lies over the earlier: the border's over the field's, and the last over the two before it. So the
        # order is part of the Saloon's floor, and it is held here with the rows. No rectangle lies where the loudspeaker
        # stands under the sideboard (three did until 3 December 2026): it is kept, and the floor there is as scanned.
        self.assertEqual(gates.pop("B29"), 3)
        self.assertEqual(re.findall(r"^    B29 +floor (x \S+, z \S+) .*\((from [^()]+)\)$", r.stdout, re.M),
                         [("x 5.02..5.73, z -1.35..-0.71", "from -0.8167 m along x and +0 m along z: x 4.2033..4.9133, z -1.35..-0.71"),
                          ("x 5.63..6.095, z -1.56..-0.98", "from +0 m along x and +3.5 m along z: x 5.63..6.095, z 1.94..2.52"),
                          ("x 5.45..6.095, z -1.08..-0.6", "from +0 m along x and +1.3833 m along z: x 5.45..6.095, z 0.3033..0.7833")])
        self.assertEqual(gates, Counter({"B5": 4, "B8": 4, "B6": 8, "B9": 8, "B7": 1, "B10": 3, "B14": 1, "B16": 1, "B17": 1, "B18": 1, "B20": 3,
                                         "B23": 1, "B24": 1, "B25": 1, "B26": 2, "B28": 3}))
        # What stands in the room and stays in its picture, cut from the scan's mesh: the piano with its small holes closed, the
        # counter mirrored too and its legs rebuilt (the three its config lists, and their reflections), and the loudspeaker
        # under the counter as the scan has it (no mirror, no hole closed).
        self.assertRegex(r.stdout, r"B28 +thing piano .*\(before rear, fireplace-rear-end; holes to 0\.9 m round closed\)")
        self.assertRegex(r.stdout, r"B28 +thing counter .*\(before front; mirrored about u 3\.55 on front; holes to 0\.75 m round closed; 6 legs rebuilt below 0\.52 m\)")
        self.assertRegex(r.stdout, r"B28 +thing loudspeaker .*\(before front\)")
        self.assertEqual(re.findall(r"^    B28 +thing (\S+) ", r.stdout, re.M), ["piano", "counter", "loudspeaker"])
        self.assertRegex(r.stdout, r"outputs: .*ceiling-relief\.bin, thing-piano\.bin, thing-piano\.webp, thing-counter\.bin, thing-counter\.webp, "
                                   r"thing-loudspeaker\.bin, thing-loudspeaker\.webp, detail/")
        self.assertRegex(r.stdout, r"\n  detail:13 .*pack-detail\n  things:1 +roombuild.step\.py things\n  publish:1 ")
        # The room's movable things and open doors, patched from their twins on other walls.
        for target, source in (("front", "rear"), ("fireplace-rear-end", "fireplace-front-end"), ("window-front-end", "window-rear-end")):
            self.assertRegex(r.stdout, rf"B20 +wall {target} .*from {source}\b")
        # The lobby door's open leaf, moved back whole, and behind it the first lettered board, each row at its own depth.
        self.assertRegex(r.stdout, r"B26 +wall front .*u 1\.940\.\.2\.675, v 0\.0\.\.2\.5, each row's depth from the wall beyond its left")
        self.assertRegex(r.stdout, r"B26 +wall front .*u 2\.240\.\.2\.680, v 1\.13\.\.2\.5, each row's depth from the wall beyond its right")
        self.assertRegex(r.stdout, r"B23 +wall fireplace .*1556 columns, 1557 rounded")
        self.assertRegex(r.stdout, r"B24 +wall views .*up to 8 a tile")
        self.assertRegex(r.stdout, r"B25 +walls .*\(50 mm\)")
        self.assertIn("atlas 4096 x 2304, strips 1111 high", r.stdout)
        for wall in ("window-front-return", "window-rear-return", "fireplace-rear-return", "fireplace-front-return"):
            self.assertRegex(r.stdout, rf"B5 +wall {wall} ")

    def test_the_plan_prints_the_checkers_warnings(self):
        """--plan is the look before a build, so it shows what the checker warns of: with the stations
        placed (a manifest in the work directory), the walls no station has a line to in plan; with
        none, that the stations were not placed. It still writes nothing."""
        # The Saloon with its room stations only, every one of them standing at one place in the
        # room, from which three walls are out of sight.
        path, cfg = variant(SALOON, "saloon-one-place.room.json",
                            lambda r: r.__setitem__("stations", [s for s in r["stations"] if s["role"] == "room"]))
        spot = (-5.0, 2.0)
        unseen = check_room.out_of_sight(roomlib.walls(cfg), [spot], 16.0, 0.2)
        self.assertEqual(unseen, ["window-rear-return", "fireplace-rear-return", "fireplace-front-end"])
        X, Y = roomlib.to_e57(cfg, *spot)
        work = os.path.join(T0, "plan-warn")
        shutil.rmtree(work, ignore_errors=True)
        os.makedirs(os.path.join(work, "data"))
        manifest = {"nodes": [{"id": s["id"], "pose": {"t": [X, Y, cfg["transform"]["floorZ"] + 1.5]}} for s in cfg["stations"]],
                    "contentHashes": {}}
        with open(os.path.join(work, "data", "manifest.json"), "w", encoding="utf-8") as f:
            json.dump(manifest, f)
        r = py("build-room.py", path, work, "--plan")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        warned = re.findall(r"^  WARNING wall (\S+): no station has a clear line to it in plan", r.stdout, re.M)
        self.assertEqual(warned, unseen, r.stdout[-3000:])
        self.assertLess(r.stdout.index("  ledger:"), r.stdout.index("  WARNING"))
        self.assertEqual(os.listdir(work), ["data"], "--plan wrote files")
        self.assertEqual(os.listdir(os.path.join(work, "data")), ["manifest.json"], "--plan wrote files")
        r = py("build-room.py", SALOON, os.path.join(T0, "plan-unplaced"), "--plan")
        self.assertIn("  WARNING stations: not placed (no --manifest)", r.stdout)

    def test_expect_legacy_refuses_the_saloon(self):
        r = py("build-room.py", SALOON, os.path.join(T0, "legacy-saloon"), "--to", "check", "--expect-legacy")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("--expect-legacy, but the config opens gate B5", r.stdout + r.stderr)

    def test_missing_survey_blocks_are_named(self):
        def strip(room):
            for key in ("relief", "outputs", "floorPhoto", "ceilingRelief", "detail"):
                room["survey"].pop(key)
            # The Saloon's floor patches go with its floor photograph: the checker refuses a floor patch that has none to
            # be laid on, in its own words and before the build's checks name the blocks (MalformedConfigs, CheckRoom).
            room["edits"] = [e for e in room["edits"] if e["type"] != "floor-patch"]
        path, _ = variant(SALOON, "saloon-unready.room.json", strip)
        r = py("build-room.py", path, os.path.join(T0, "plan-unready"), "--plan")
        self.assertEqual(r.returncode, 1)
        for name in ("survey.relief is missing", "survey.outputs is missing", "survey.floorPhoto is missing", "survey.detail is missing"):
            self.assertIn(name, r.stdout)

    def test_publish_must_be_the_configs_folder(self):
        r = py("build-room.py", GH, os.path.join(T0, "publish-gh"), "--to", "check", "--publish", os.path.join(T0, "elsewhere"))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("is not the config's survey.publish.folder", r.stdout + r.stderr)


class MalformedConfigs(unittest.TestCase):
    """A config that is missing, is not JSON or is not well-formed is refused by what is wrong with
    it, in every mode and before anything is written: never by a traceback from wherever the build
    first reached for the missing part (Room indexes the config's blocks as it is built)."""

    WORK = os.path.join(T0, "malformed-work")
    CASES = (
        ("no wall views", lambda room: room["survey"].pop("wallViews"), "schema $.survey: missing wallViews"),
        ("a wall that is not there", lambda room: room["survey"]["wallViews"].__setitem__("order", ["nope"]), "survey.wallViews.order: no wall nope"),
        ("no transform", lambda room: room.pop("transform"), "schema $: missing transform"),
        ("no survey", lambda room: room.pop("survey"), "schema $: missing survey"),
        ("no panorama size", lambda room: room["source"]["panoramas"].pop("size"), "schema $.source.panoramas: missing size"),
        # Room does not read this one, but the plan's first lines multiply by it.
        ("a word for a number", lambda room: room["survey"]["wallViews"].__setitem__("ppm", "fine"), "schema $.survey.wallViews.ppm: expected number"),
        # The ledger reads a floor patch's offset for its row (B29).
        ("a floor patch with no offset", lambda room: room["edits"].insert(0, {"type": "floor-patch", "x": [0.0, 0.5], "z": [0.0, 0.5]}),
         "schema $.edits[0]: must match exactly one of oneOf"),
        # The floor step lays a floor patch, and reads floorPhoto.ppm to do it: the Saloon's three with no floor photograph.
        ("floor patches and no floor photograph", lambda room: room["survey"].pop("floorPhoto"),
         "(floor-patch): the room has no survey.floorPhoto.ppm, so no floor photograph to lay it on"),
        # The ledger counts a thing's legs for its row (B28): the Saloon's counter with no list of them.
        ("legs and no list of them", lambda room: room["things"][1]["legs"].pop("at"), "schema $.things[1].legs: missing at"),
    )

    @classmethod
    def setUpClass(cls):
        cls.drv = load_driver()
        with open(SALOON, "rb") as f:
            saloon = f.read()
        cls.truncated = cls.raw("saloon-truncated.room.json", saloon[: len(saloon) // 2])
        cls.missing = os.path.join(T0, "no-such.room.json")
        # Well-formed JSON whose one number has more digits than Python reads (4,300, where it has that guard:
        # a Python without it reads the number, and the schema refuses what it finds).
        cls.digits = cls.raw("saloon-digits.room.json", b'{"schemaVersion": ' + b"1" * 4301 + b"}\n")
        cls.digits_said = "holds a number that cannot be read (" if hasattr(sys, "get_int_max_str_digits") else "schema $"

    @staticmethod
    def raw(name, data):
        os.makedirs(T0, exist_ok=True)
        path = os.path.join(T0, name)
        with open(path, "wb") as f:
            f.write(data)
        return path

    def refusal(self, path):
        with self.assertRaises(self.drv.Refused) as caught:
            self.drv.open_room(path, self.WORK, None)
        return str(caught.exception)

    def test_each_fault_is_named(self):
        for label, change, want in self.CASES:
            path, _ = variant(SALOON, "saloon-malformed.room.json", change)
            self.assertIn(want, self.refusal(path), label)
        self.assertIn("not JSON (", self.refusal(self.truncated))
        self.assertIn("schema $: expected object", self.refusal(self.raw("saloon-array.room.json", b"[1, 2, 3]\n")))
        self.assertIn("not UTF-8 (", self.refusal(self.raw("saloon-latin.room.json", b'{"name": "Caf\xe9"}\n')))
        self.assertIn("cannot be read (", self.refusal(self.missing))
        self.assertIn(self.digits_said, self.refusal(self.digits))

    def test_a_good_config_opens_with_its_report(self):
        for path in (GH, SALOON):
            room, rep = self.drv.open_room(path, self.WORK, None)
            self.assertEqual((room.sha256, rep.errors), (Room(path, self.WORK).sha256, []), path)

    def test_the_driver_refuses_in_every_mode_and_writes_nothing(self):
        no_transform, _ = variant(SALOON, "saloon-no-transform.room.json", lambda room: room.pop("transform"))
        for path, want in ((no_transform, "schema $: missing transform"), (self.truncated, "not JSON ("), (self.digits, self.digits_said)):
            for mode in (("--plan",), ("--list",), ("--only", "check:1"), ()):
                shutil.rmtree(self.WORK, ignore_errors=True)
                r = py("build-room.py", path, self.WORK, *mode)
                said = r.stdout + r.stderr
                self.assertEqual(r.returncode, 1, f"{mode}: {said[-800:]}")
                self.assertIn(want, said, mode)
                self.assertNotIn("Traceback", said, mode)
                self.assertFalse(os.path.exists(self.WORK), f"{mode}: the refusal wrote files")

    def test_a_missing_survey_block_is_named_before_a_publish_reads_it(self):
        # survey.publish and survey.outputs are optional in the schema, and the refusals that guard
        # a publish read them: the build's own problems are found before those refusals run.
        no_publish, _ = variant(SALOON, "saloon-no-publish.room.json", lambda room: room["survey"].pop("publish"))
        no_outputs, hall = variant(GH, "gh-no-outputs.room.json", lambda room: room["survey"].pop("outputs"))
        published = os.path.join(os.path.dirname(os.path.dirname(ROOMS)), hall["survey"]["publish"]["folder"])
        for path, dest, want in ((no_publish, os.path.join(T0, "nowhere"), "survey.publish is missing"),
                                 (no_outputs, published, "survey.outputs is missing")):
            shutil.rmtree(self.WORK, ignore_errors=True)
            r = py("build-room.py", path, self.WORK, "--to", "check", "--publish", dest)
            said = r.stdout + r.stderr
            self.assertEqual(r.returncode, 1, said[-800:])
            self.assertIn(want, said)
            self.assertNotIn("Traceback", said)
            self.assertFalse(os.path.exists(self.WORK), "the refusal wrote files")

    def test_the_checker_names_a_file_it_cannot_read(self):
        for path, want in ((self.truncated, "not JSON ("), (self.missing, "cannot be read ("), (self.digits, self.digits_said)):
            r = py("check_room.py", path)
            self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
            self.assertIn(want, r.stdout)
            self.assertIn("FAILED (", r.stdout)
            if want != "schema $":
                self.assertIn("FAILED (1 errors, 0 warnings)", r.stdout)
            self.assertNotIn("Traceback", r.stderr)


class CheckRoom(unittest.TestCase):
    def test_both_configs_pass(self):
        for path in (GH, SALOON):
            rep = check(roomlib.load(path), manifest=False)
            self.assertEqual((rep.errors, rep.warnings), ([], ["stations: not placed (no --manifest)"]), path)

    @need_manifest
    def test_both_configs_pass_with_the_manifest(self):
        for path in (GH, SALOON):
            rep = check(roomlib.load(path))
            self.assertEqual((rep.errors, rep.warnings), ([], []), path)

    def test_walls_no_station_has_a_line_to(self):
        """In plan: a room 6 m by 4 m with a dead-end nook 2 m deep and 1 m wide opening off one corner."""
        verts = [[3, 2], [3, -1], [5, -1], [5, -2], [-3, -2], [-3, 2]]
        ids = ["east", "nook-north", "nook-end", "south", "west", "north"]
        room = {"walls": {"vertices": verts, "segments": [{"id": i, "kind": "solid", "height": 3.0} for i in ids]},
                "transform": {"centre": [0, 0], "floorZ": 0, "quarterTurns": 0}}
        self.assertGreater(roomlib.signed_area(verts), 0)
        walls = roomlib.walls(room)
        across = [(0.0, 1.5)]            # across the room from the nook's mouth
        # The nook's north wall faces away from it, and the room's east wall stands before the nook's end.
        self.assertEqual(check_room.out_of_sight(walls, across, 16.0, 0.2), ["nook-north", "nook-end"])
        # One looking straight down the nook sees its end; its north wall is in front of that one, but too edge-on.
        self.assertEqual(check_room.out_of_sight(walls, across + [(0.0, -1.5)], 16.0, 0.2), ["nook-north"])
        self.assertEqual(check_room.out_of_sight(walls, across + [(4.0, -1.5)], 16.0, 0.2), [])     # one inside the nook
        self.assertEqual(check_room.out_of_sight(walls, [(0.0, 0.0)], 1.0, 0.2), ids)             # nothing within a metre
        self.assertEqual(check_room.out_of_sight(walls, [], 16.0, 0.2), ids)
        # A wall that is open has no elevation to be seen, and one that is a screen is seen past.
        room["walls"]["segments"][0]["kind"] = "screen"
        room["walls"]["segments"][1]["kind"] = "open"
        self.assertEqual(check_room.out_of_sight(roomlib.walls(room), across, 16.0, 0.2), [])

    def errors(self, change, manifest=False):
        _, room = variant(SALOON, "saloon-check.room.json", change)
        return "\n".join(check(room, manifest).errors)

    def test_every_config_passes(self):
        for name in ("grand-hall", "saloon", "reception-room", "robert-adam-room"):
            rep = check(roomlib.load(os.path.join(ROOMS, f"{name}.room.json")), manifest=False)
            self.assertEqual(rep.errors, [], name)

    def test_a_number_that_is_no_finite_float_is_refused_by_its_place(self):
        """Python's reader takes Infinity and NaN as numbers, and a whole number of up to 4,300 digits; the
        schema passes all three. The geometry adds, compares and rounds, so each is refused by where it stands,
        before any of the geometry is looked at: not by a traceback, and not by an OK because every comparison
        with a NaN is false. Only that is held here. A finite float can still be of no use to the geometry (a
        corner at 1e16), and nothing says such a one is refused."""
        def long(sign=""):                                                    # a whole number of 401 digits, as far as it is shown
            return f"{(sign + '1' + '0' * 400)[:21]}... (401 digits) is too large to be a float"
        for change, want in (
                (lambda r: r["survey"]["floorPhoto"].__setitem__("ppm", 10 ** 400), "$.survey.floorPhoto.ppm: " + long()),
                (lambda r: r["walls"]["vertices"][0].__setitem__(1, float("nan")), "$.walls.vertices[0][1]: nan is not a finite number"),
                (lambda r: r["walls"]["vertices"][3].__setitem__(0, -10 ** 400), "$.walls.vertices[3][0]: " + long("-")),
                (lambda r: r["edits"][-1]["from"].__setitem__("dx", float("inf")), ".from.dx: inf is not a finite number"),
                (lambda r: r["edits"][-1]["x"].__setitem__(1, 10 ** 400), ".x[1]: " + long()),
                (lambda r: r["things"][0]["walls"][0]["u"].__setitem__(1, float("-inf")), "$.things[0].walls[0].u[1]: -inf is not a finite number")):
            said = self.errors(change)
            self.assertIn(want, said)
            self.assertEqual(said.count("\n"), 0, said)                       # that line and no other: nothing else was looked at

        def two(r):                                                           # every such number is named, not the first alone
            r["walls"]["vertices"][0][1] = float("nan")
            r["things"][0]["y"][1] = float("inf")
        self.assertEqual(sorted(self.errors(two).split("\n")),
                         ["$.things[0].y[1]: inf is not a finite number", "$.walls.vertices[0][1]: nan is not a finite number"])

        def both(r):                                                          # the schema's faults are said first, and alone
            r["transform"]["quarterTurns"] = 7
            r["walls"]["vertices"][0][1] = float("nan")
        said = self.errors(both)
        self.assertIn("$.transform.quarterTurns", said)
        self.assertNotIn("is not a finite number", said)
        # A whole number handed in from Python with more digits than Python writes out is named without being
        # written out (the reader takes none so long: MalformedConfigs).
        room = roomlib.load(SALOON)
        room["survey"]["floorPhoto"]["ppm"] = 10 ** 5000
        self.assertEqual(check(room, manifest=False).errors,
                         ["$.survey.floorPhoto.ppm: a whole number too long to write out is too large to be a float"])
        # A float so large that the outline's area overflows (one corner of the Saloon at 1e308 or -1e308): the
        # area is then no number (the corner's z) or an endless one (its x), and the outline is refused as
        # that. Before, "area <= 0" was false of a NaN and of an endless area, and the outline passed.
        for k, value, area in ((1, 1e308, "nan"), (0, 1e308, "inf"), (0, -1e308, "-inf")):
            said = self.errors(lambda r, k=k, value=value: r["walls"]["vertices"][0].__setitem__(k, value))
            self.assertIn(f"walls: the outline's area cannot be worked out ({area})", said)
            self.assertNotIn("counter-clockwise", said)                       # it is not said to run the wrong way round
        # the configs as they stand hold none; a true or a false is 1 or 0 to Python, and is none either
        for name in ("grand-hall", "saloon", "reception-room", "robert-adam-room"):
            self.assertEqual(list(check_room.unusable_numbers(roomlib.load(os.path.join(ROOMS, f"{name}.room.json")))), [], name)
        self.assertEqual(list(check_room.unusable_numbers(dict(a=True, b=[1, 2.5, "x", None, {"c": False}]))), [])
        self.assertEqual([path for path, _ in check_room.unusable_numbers(dict(a=[1, {"b": float("nan")}], c=10 ** 400, d=-10 ** 400))],
                         ["$.a[1].b", "$.c", "$.d"])

    def test_a_capture_date_not_on_the_calendar_fails_at_check(self):
        """survey.json's captured is source.captured, and the web's reader refuses a date that is not
        on the calendar: so does the check, before any build (day and month swapped, a 30 February,
        a final newline, digits of another script)."""
        for value in ("2026-18-11", "2026-02-30", "2026-13-45", "2026-07-11\n", "２０２６-07-11", "0000-01-01"):
            said = self.errors(lambda r: r["source"].__setitem__("captured", value))
            self.assertIn("schema $.source.captured", said, repr(value))
            # A well-formed date that is on no calendar gets the calendar's message, which says what is asked
            # and does not speak for the reader: the reader takes the year 0000, refused here and by publish
            # alone (the safe side). The others fail the pattern first and are told so.
            if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
                self.assertIn("from the year 0001", said, repr(value))
            self.assertNotIn("refuses any other", said, repr(value))
        self.assertEqual(self.errors(lambda r: r["source"].__setitem__("captured", "2024-02-29")), "")

    def test_a_revision_the_reader_refuses_fails_before_a_build(self):
        """survey.json's revision is survey.publish.revision, which the reader needs from 1: 0 fails
        at check, and for a room that publishes its record so does none at all (the build's own
        check). The Grand Hall publishes no record, and its config is as it was."""
        self.assertIn("schema $.survey.publish.revision: 0 < minimum 1", self.errors(lambda r: r["survey"]["publish"].__setitem__("revision", 0)))
        self.assertEqual(self.errors(lambda r: r["survey"]["publish"].__setitem__("revision", 1)), "")
        path, _ = variant(SALOON, "saloon-no-revision.room.json", lambda r: r["survey"]["publish"].pop("revision"))
        self.assertIn("survey.publish.revision is missing", "\n".join(Room(path, T0).build_problems()))
        path, _ = variant(GH, "gh-no-revision.room.json", lambda r: r["survey"]["publish"].pop("revision"))
        self.assertEqual(Room(path, T0).build_problems(), [])

    def test_a_floor_photograph_the_reader_would_refuse_fails_before_a_build(self):
        """The floor is laid in whole texels of 1 / floorPhoto.ppm, so its photograph can stop half a
        texel short of the outline, and the reader allows 5 mm: half a texel is under that only above
        100 texels per metre. The build's check lays the floor's extent as publish will and refuses,
        for a room that publishes its record, a floor the reader would refuse, before any build."""
        def ppm(value, high_x=None):
            def change(r):
                r["survey"]["floorPhoto"]["ppm"] = value
                if high_x is not None:
                    top = max(p[0] for p in r["walls"]["vertices"])
                    for p in r["walls"]["vertices"]:
                        if p[0] == top:
                            p[0] = high_x
            return change

        def problems(config, change, name):
            path, _ = variant(config, name, change)
            return "\n".join(Room(path, T0).build_problems())

        # At exactly 100 half a texel is 5.000 mm, and float rounding then decides: an outline 12.185 m
        # wide comes out 5.0000000000008 mm short, which the reader refuses (6.089 - 6.084 > 0.005).
        said = problems(SALOON, ppm(100, 6.089), "saloon-ppm100.room.json")
        self.assertIn("survey.floorPhoto.ppm 100", said)
        self.assertIn("floor.extent.x", said)
        # The advice names a resolution that is always enough: just above 100 the extent's rounding to a
        # micrometre can still lose the half texel (the review found outlines refused at 100.0001 and 100.001).
        self.assertIn("101 or more", said)
        self.assertNotIn("give floorPhoto.ppm more than 100", said)
        self.assertEqual(problems(SALOON, ppm(101, 6.089), "saloon-ppm101.room.json"), "")
        self.assertIn("survey.floorPhoto.ppm 60", problems(SALOON, ppm(60), "saloon-ppm60.room.json"))    # 7.67 mm short
        # A floor that happens to fit is no fault at any resolution (the Saloon's own outline at 100: 1 mm and 3 mm).
        self.assertEqual(problems(SALOON, ppm(100), "saloon-ppm100-fits.room.json"), "")
        # The Grand Hall publishes no record: at 60 its floor would fall 6.67 mm short, and nothing reads it.
        self.assertEqual(problems(GH, ppm(60), "gh-ppm60.room.json"), "")

    def test_a_schema_pattern_matches_the_whole_string_as_json_schema_reads_it(self):
        """A pattern is an ECMA-262 expression: its `$` is the string's end (Python's also matches
        before a final newline) and its \\d is ASCII (Python's takes any script's digits). A pattern
        still matches anywhere unless anchored, and a `$` inside a class is a dollar."""
        slug = {"type": "string", "pattern": "^[a-z0-9]+(-[a-z0-9]+)*$"}
        self.assertEqual(check_room.validate("saloon", slug, {}), [])
        for value in ("saloon\n", "saloon\n\n", "Saloon"):
            self.assertEqual(len(check_room.validate(value, slug, {})), 1, repr(value))
        self.assertEqual(len(check_room.validate("１", {"type": "string", "pattern": "^\\d$"}, {})), 1)
        self.assertEqual(check_room.validate("https://example.org/x", {"type": "string", "pattern": "^https://"}, {}), [])
        self.assertEqual(check_room.validate("a$", {"type": "string", "pattern": "^a[$]$"}, {}), [])
        self.assertIn("schema $.slug", self.errors(lambda r: r.__setitem__("slug", "saloon\n")))
        self.assertIn("schema $.venue", self.errors(lambda r: r.__setitem__("venue", "trades-hall\n")))

    def test_long_relief_id(self):
        def drop(room):
            room["walls"]["segments"][1].pop("survey")
        self.assertIn("GHR1 relief id 'window-front-end' is 16 bytes", self.errors(drop))

    def test_views_too_shallow_for_the_relief(self):
        self.assertIn("not relief.depthRange", self.errors(lambda r: r["survey"]["wallViews"].__setitem__("far", 1.25)))

    def test_glass_outside_the_face_opening(self):
        def wide(room):
            room["openings"][0]["glass"]["width"] = 2.0
        self.assertIn("exceeds the face opening", self.errors(wide))

    def test_glass_planes_out_of_order(self):
        def bad(room):
            room["openings"][0]["glass"]["planes"][0]["below"] = 6.0
        self.assertIn("plane 0 ends at 6.0", self.errors(bad))

    def test_ceiling_relief_outside_the_view(self):
        self.assertIn("not inside what the ceiling view sees",
                      self.errors(lambda r: r["survey"]["ceilingRelief"].__setitem__("heightRange", [5.0, 5.9])))

    def test_outputs_named_twice(self):
        def twice(room):
            room["survey"]["outputs"]["floor"][1]["file"] = "walls-4096.webp"
        self.assertIn("walls-4096.webp is named twice", self.errors(twice))

    def test_fitting_without_occluder(self):
        def strip(room):
            room["occluders"] = [o for o in room["occluders"] if o["fitting"] != "electrolier-rear"]
        self.assertIn("fitting electrolier-rear: no occluder", self.errors(strip))

    def test_a_floor_patch_is_held_to_the_floor(self):
        """A `floor-patch` edit (gate B29): the schema closes it, and the checker holds its rectangle and its source to
        the outline and its source clear of every floor-patch rectangle, its own among them. The patches here are
        added after the Saloon's own edits, in the middle of its floor."""
        count = len(roomlib.load(SALOON)["edits"])
        label = f"edit {count} (floor-patch)"

        def patch(**changes):
            return dict(dict(type="floor-patch", x=[-1.0, -0.5], z=[0.0, 0.5], **{"from": dict(dx=1.0, dz=0.0)}), **changes)

        def add(*edits):
            return lambda r: r["edits"].extend(edits)

        for change, want in (
                (add(patch(x=[-0.5, -1.0])), f"{label}: x -0.5..-1.0 is not in order"),
                (add(patch(z=[0.5, 0.5])), f"{label}: z 0.5..0.5 is not in order"),
                (add(patch(**{"from": dict(dx=0.0, dz=0)})), f"{label}: from.dx and from.dz are both 0: the rectangle would take itself"),
                (add(patch(x=[5.9, 6.3])), f"{label}: x 5.9..6.3, z 0.0..0.5 is not inside the room's outline"),
                # in the window wall's recess and on past its end, where the room is 24 cm shallower
                (add(patch(x=[3.5, 4.2], z=[-3.7, -3.55])), f"{label}: x 3.5..4.2, z -3.7..-3.55 is not inside the room's outline"),
                # by the front wall: the rectangle is in the room and its source, a metre on, is behind the wall
                (add(patch(x=[5.0, 5.5])), f"{label}: its source, x 6.000..6.500, z 0.000..0.500, is not inside the room's outline"),
                (add(patch(**{"from": dict(dx=0.3, dz=0.2)})), f"{label}: its source, x -0.700..-0.200, z 0.200..0.700, overlaps its own rectangle"),
                (add(patch(), patch(x=[-3.0, -2.5], **{"from": dict(dx=1.8, dz=0.3)})),
                 f"edit {count + 1} (floor-patch): its source, x -1.200..-0.700, z 0.300..0.800, overlaps the rectangle of edit {count} (floor-patch)")):
            self.assertIn(want, self.errors(change))
        # the schema's own refusals: the edit matches no edit type, and the floor patch's branch says why
        for edit, want in ((dict(type="floor-patch", x=[-1.0, -0.5], z=[0.0, 0.5]), "missing from"),
                           (patch(radius=0.4), "unexpected property radius"),
                           (patch(x=[0.0, 0.5, 1.0]), "more than 2 items"),
                           (patch(**{"from": dict(dx="left", dz=0.0)}), 'expected number, got "left"'),
                           (patch(**{"from": dict(dx=1.0)}), "missing dz"),
                           (patch(**{"from": dict(dx=1.0, dz=0.0, mirror=True)}), "unexpected property mirror")):
            said = self.errors(add(edit))
            self.assertIn(f"schema $.edits[{count}]: must match exactly one of oneOf (", said)
            self.assertIn(want, said)
        # what passes: a patch with its note; two patches whose sources overlap each other; a rectangle that ends on the front wall
        self.assertEqual(self.errors(add(patch(note="A made-up mark."))), "")
        self.assertEqual(self.errors(add(patch(), patch(z=[1.0, 1.5], **{"from": dict(dx=1.2, dz=-0.9)}))), "")
        self.assertEqual(self.errors(add(patch(x=[5.6, 6.095], z=[2.8, 3.2], **{"from": dict(dx=0.0, dz=-0.5)}))), "")
        _, room = variant(SALOON, "saloon-check.room.json", add(patch()))
        self.assertIn(f"{label} x  -1.000.. -0.500  z   0.000..  0.500  from x   0.000..  0.500  z   0.000..  0.500", check(room, manifest=False).facts)
        # A room with a fin 10 cm thick standing 3 m into it from its south wall: a rectangle across the fin has all four
        # corners in the room and two walls through it.
        fin = dict(walls=dict(vertices=[[3.0, 2.0], [3.0, -2.0], [0.05, -2.0], [0.05, 1.0], [-0.05, 1.0], [-0.05, -2.0], [-3.0, -2.0], [-3.0, 2.0]]))
        self.assertFalse(check_room.rectangle_in_outline(fin, -0.5, 0.5, 0.0, 0.5))
        self.assertTrue(check_room.rectangle_in_outline(fin, -0.5, 0.5, 1.2, 1.8))             # past the fin's tip
        self.assertTrue(check_room.rectangle_in_outline(fin, 0.05, 3.0, -2.0, 2.0))            # the whole room east of the fin, its edges on the walls
        self.assertTrue(check_room.rectangle_in_outline(fin, -3.0, -0.05, -2.0, 2.0))          # and the whole room west of it
        self.assertFalse(check_room.rectangle_in_outline(fin, 2.5, 3.5, 0.0, 1.0))
        # A rectangle that is the fin itself, or a stretch of it exactly as wide: every corner ON the outline and no wall
        # through it (the fin's faces lie along its edges), and none of it in the room. Its middle says so.
        for z0, z1 in ((-2.0, 1.0), (-2.0, 0.0), (-1.5, 0.5)):
            self.assertFalse(check_room.rectangle_in_outline(fin, -0.05, 0.05, z0, z1), (z0, z1))
        self.assertEqual(self.said(fin["walls"]["vertices"], 100, patch(x=[-0.05, 0.05], z=[-1.5, 0.5]))[0],
                         "edit 0 (floor-patch): x -0.05..0.05, z -1.5..0.5 is not inside the room's outline")

    @staticmethod
    def said(vertices, ppm, edit):
        """What check_floor_patch says of one floor patch in a made-up room with that outline and floor photograph."""
        room = dict(walls=dict(vertices=vertices), edits=[edit], survey=dict(floorPhoto=dict(ppm=ppm)))
        rep = check_room.Report()
        check_room.check_floor_patch(rep, room, 0, edit, [(0, *sorted(edit["x"]), *sorted(edit["z"]))])
        return rep.errors

    def test_a_floor_patch_is_held_to_the_floor_photographs_texels(self):
        """The floor step lays a floor patch in whole texels, each edge of the rectangle and the offset rounded on its
        own, so the checker holds those texels, worked out by the same function, to the photograph the config lays:
        a source that is in the room in metres and a texel off the photograph is refused here, not by the floor step
        after a build. It holds the rectangle to one texel at full strength each way, counted in texels. And a room
        with no floor photograph has nothing to lay a floor patch on."""
        count = len(roomlib.load(SALOON)["edits"])
        label = f"edit {count} (floor-patch)"

        def patch(**changes):
            return dict(dict(type="floor-patch", x=[-1.0, -0.5], z=[0.0, 0.5], **{"from": dict(dx=1.0, dz=0.0)}), **changes)

        def add(*edits):
            return lambda r: r["edits"].extend(edits)

        # The second review's room, x -1.5..1.502 at 100 texels a metre: 300 columns, so the photograph stops 2 mm short
        # of the wall. The source ends on that wall (0.506 + 0.996 = 1.502 m) and, in texels, on column 300 of 0..299.
        box = [[1.502, 1.0], [1.502, -1.0], [-1.5, -1.0], [-1.5, 1.0]]
        self.assertEqual(self.said(box, 100, patch(x=[0.006, 0.506], z=[-0.2, 0.2], **{"from": dict(dx=0.996, dz=0.0)})),
                         ["edit 0 (floor-patch): in whole texels its source is columns 251..300, rows 80..119, and reaches outside the "
                          "floor photograph (columns 0..299, rows 0..199: 100 texels a metre from the outline's lowest x and highest z): "
                          "each edge and the offset is rounded to a whole texel on its own, and the floor step would refuse it. "
                          "Move the rectangle or the offset by a texel"])
        self.assertEqual(self.said(box, 100, patch(x=[0.006, 0.506], z=[-0.2, 0.2], **{"from": dict(dx=0.986, dz=0.0)})), [])
        # One fault, one line: a source past the wall in metres is refused as that, and not again for its texels.
        self.assertEqual(self.said(box, 100, patch(x=[0.006, 0.506], z=[-0.2, 0.2], **{"from": dict(dx=1.1, dz=0.0)})),
                         ["edit 0 (floor-patch): its source, x 1.106..1.606, z -0.200..0.200, is not inside the room's outline"])
        # Numbers no photograph holds as texels (JSON holds 1e308, and Python reads Infinity): the metres refuse them in
        # words, and the texels are not worked out at all (there is no whole number to round an infinity to).
        for change in (dict(**{"from": dict(dx=1e308, dz=0.0)}), dict(**{"from": dict(dx=0.5, dz=-1e308)}), dict(x=[0.006, 1e308]),
                       dict(**{"from": dict(dx=float("inf"), dz=0.0)}), dict(z=[-0.2, float("inf")])):
            said = self.said(box, 100, patch(**dict(dict(x=[0.006, 0.506], z=[-0.2, 0.2]), **change)))
            self.assertTrue(any(line.endswith("is not inside the room's outline") for line in said), (change, [line[:80] for line in said]))
            self.assertFalse(any("texels" in line for line in said), change)
        # a NaN is no number at all: an offset of one is refused in words too (it is in no room)
        said = self.said(box, 100, patch(x=[0.006, 0.506], z=[-0.2, 0.2], **{"from": dict(dx=float("nan"), dz=0.0)}))
        self.assertTrue(said and not any("texels" in line for line in said), said)
        # And the photograph itself may have no count of texels: a ppm of 1e308, an infinity or a NaN, or an outline
        # with a corner at 1e308. Each is one line about the photograph, not a traceback from counting it.
        cannot = "edit 0 (floor-patch): the floor photograph cannot be counted in texels"
        sound = patch(x=[0.006, 0.506], z=[-0.2, 0.2], **{"from": dict(dx=0.5, dz=0.0)})         # in the room, and its source too
        self.assertEqual(self.said(box, 100, sound), [])
        for ppm in (1e308, float("inf"), float("nan")):
            said = self.said(box, ppm, sound)
            self.assertEqual([line[:len(cannot)] for line in said], [cannot], ppm)
        huge = [[1e308, 1.0], [1e308, -1.0], [-1.5, -1.0], [-1.5, 1.0]]
        self.assertIn(cannot, [line[:len(cannot)] for line in self.said(huge, 100, sound)])
        # The narrowest rectangle. At the Saloon's 120 texels a metre the feather is 6 texels, counted from the edge's own
        # texel, which takes nothing: 13 texels have one at full strength, and 0.10 m (twice the feather) is 12, whose
        # strongest texel would take five sixths of its source.
        for change, want in ((add(patch(z=[0.0, 0.1])), f"{label}: z 0.0..0.1 is 12 texels of the floor photograph (120 a metre), and a "
                              "floor-patch needs 13 or more each way: it is feathered inward over 0.05 m from each edge, whose own texels "
                              "take nothing, so with fewer none of it would be laid at full strength"),
                             (add(patch(x=[-1.0, -0.9])), f"{label}: x -1.0..-0.9 is 12 texels of the floor photograph (120 a metre)"),
                             (add(patch(z=[0.0, 0.08])), f"{label}: z 0.0..0.08 is 10 texels of the floor photograph (120 a metre)")):
            self.assertIn(want, self.errors(change))
        self.assertEqual(self.errors(add(patch(z=[0.0, 0.105]))), "")                          # 13 texels
        self.assertIn("z 0..0.1 is 2 texels of the floor photograph (20 a metre), and a floor-patch needs 3 or more each way",
                      self.said(box, 20, patch(x=[0, 0.5], z=[0, 0.1]))[0])
        self.assertEqual(self.said(box, 20, patch(x=[0, 0.5], z=[0, 0.15])), [])
        # No floor photograph (or one with no ppm, which the schema allows): each floor patch is refused by name, the
        # Saloon's own three among them. The same room without floor patches passes: the checker asks for a floor
        # photograph only to hold a floor patch to (the build's own check names the missing block, Plans).
        for strip in (lambda r: r["survey"].pop("floorPhoto"), lambda r: r["survey"]["floorPhoto"].pop("ppm")):
            said = self.errors(lambda r: (strip(r), add(patch())(r)))
            self.assertEqual(said.count("(floor-patch): the room has no survey.floorPhoto.ppm, so no floor photograph to lay it on"), 4, said)
            self.assertIn(f"{label}: the room has no survey.floorPhoto.ppm", said)

        def bare(room):
            room["survey"].pop("floorPhoto")
            room["edits"] = [e for e in room["edits"] if e["type"] != "floor-patch"]
        self.assertEqual(self.errors(bare), "")

    def test_copy_patch_source_must_fit(self):
        def copy(room):
            room["edits"].append(dict(type="patch", wall="fireplace-rear-end", u=[0.2, 1.4], v=[0.0, 1.0], mode="copy",
                                      **{"from": dict(wall="fireplace-front-end", u=1.2)}, applies=["photo"]))
        self.assertIn("runs outside wall fireplace-front-end", self.errors(copy))

    def test_things_are_held_to_the_room(self):
        """The config's `things` (what the things step cuts from the scan's mesh): the schema closes each entry,
        and the checker holds its boxes to its walls and the outline, its mirror to its box and its drop boxes to
        itself. Things 0 and 1 are the Saloon's piano (two walls' boxes) and its counter (drop boxes, a mirror)."""
        def thing(index, key, value):
            return lambda r: r["things"][index].__setitem__(key, value)

        def box(index, wall, key, value):
            return lambda r: r["things"][index]["walls"][wall].__setitem__(key, value)

        for change, want in (
                (lambda r: r["things"].append(dict(r["things"][0])), "things: duplicate id piano"),
                (box(0, 0, "wall", "nowhere"), "thing piano: no wall nowhere"),
                (lambda r: r["things"][0]["walls"].append(dict(r["things"][0]["walls"][0])), "thing piano: wall rear is listed twice"),
                (box(1, 0, "u", [4.95, 2.66]), "thing counter: on wall front, u 4.95..2.66 is not in order"),
                (box(1, 0, "d", [-0.05, 1.2]), "thing counter: its box on wall front begins at d -0.05, behind the wall's plane"),
                (thing(1, "y", [0.0, 6.0]), "thing counter: y 0.0..6.0 is not in order inside its walls' height (0..5.515)"),
                (thing(1, "y", [1.3, 1.3]), "thing counter: y 1.3..1.3 is not in order"),
                # the piano's two boxes no longer share any of the plan; the counter's runs past the front wall's end
                (box(0, 1, "d", [3.0, 3.5]), "thing piano: its walls' boxes: no area in plan (the boxes do not meet)"),
                (box(1, 0, "u", [2.66, 7.5]), "thing counter: its walls' boxes: outside the room's outline"),
                # a box that runs on past the fireplace wall's end, across the step where its recess ends
                (lambda r: r["things"][0].__setitem__("walls", [dict(wall="fireplace", u=[7.5, 8.2], d=[0.07, 0.3])]),
                 "thing piano: its walls' boxes: outside the room's outline"),
                (lambda r: r["things"][1]["mirror"].__setitem__("wall", "rear"), "thing counter: its mirror names wall rear, which is not one of its walls (front)"),
                (lambda r: r["things"][1]["mirror"].__setitem__("about", 5.2), "thing counter: its mirror's plane u = 5.2 is not inside its box on wall front (u 2.66..4.95)"),
                (lambda r: r["things"][1]["mirror"].__setitem__("about", 2.66), "is not inside its box on wall front"),
                (lambda r: r["things"][1]["drop"][0].__setitem__("u", [6.0, 6.5]),
                 "thing counter: drop box 0: u 6.0..6.5 lies outside the thing's own u 2.66..4.95 (wall front's frame): it would drop nothing"),
                (lambda r: r["things"][1]["drop"][1].__setitem__("y", [0.2, 0.0]), "thing counter: drop box 1: y 0.2..0.0 is not in order"),
                (thing(0, "id", "p" * 130), "characters (limit 128): give a shorter id"),
                (lambda r: r["survey"]["outputs"].__setitem__("relief", "thing-piano.bin"), "survey.outputs: thing-piano.bin is named twice"),
                # the schema's own refusals
                (thing(0, "colour", "brown"), "schema $.things[0]: unexpected property colour"),
                (thing(0, "id", "Grand Piano"), "schema $.things[0].id: 'Grand Piano' does not match"),
                (lambda r: r["things"][0].pop("leastArea"), "schema $.things[0]: missing leastArea"),
                (thing(0, "walls", []), "schema $.things[0].walls: fewer than 1 items"),
                (thing(1, "closeHoles", 0), "schema $.things[1].closeHoles: 0 must exceed 0"),
                (lambda r: r["things"][1]["mirror"].__setitem__("keep", "middle"), "schema $.things[1].mirror.keep: \"middle\" is not one of ['left', 'right']"),
                (lambda r: r["things"][1]["drop"][0].pop("y"), "schema $.things[1].drop[0]: missing y"),
                (box(0, 0, "u", [0.0, 1.0, 2.0]), "schema $.things[0].walls[0].u: more than 2 items")):
            self.assertIn(want, self.errors(change))
        # the reflection of the side a mirror keeps must stand in the room too: a counter moved to the wall's far end
        def far_end(r):
            r["things"][1].update(walls=[dict(wall="front", u=[5.0, 6.9], d=[0.07, 1.2])], mirror=dict(wall="front", about=6.8, keep="left"), drop=[])
        said = self.errors(far_end)
        self.assertIn("thing counter: the reflection of its left side: outside the room's outline", said)
        self.assertNotIn("its walls' boxes", said)
        # closeHoles and leastArea are held to nothing between them: the step itself leaves open a loop that may
        # be its own part's outline (roombuild/things.py, close_holes), whatever the two are
        self.assertEqual(self.errors(thing(1, "leastArea", 0.001)), "")
        self.assertEqual(self.errors(thing(0, "closeHoles", 2.0)), "")
        # a room without the key, and one with an empty list, are as before
        self.assertEqual(self.errors(lambda r: r.pop("things")), "")
        self.assertEqual(self.errors(lambda r: r.__setitem__("things", [])), "")
        # what the Saloon's own three are held to be, in plan
        facts = "\n".join(check(roomlib.load(SALOON), manifest=False).facts)
        self.assertIn("thing piano: its walls' boxes: x -6.026..-3.897  z 0.961..3.491  y 0.0..1.3", facts)
        self.assertIn("thing counter: its walls' boxes: x 4.895..6.025  z -0.834..1.456  y 0.0..1.3", facts)
        self.assertIn("thing counter: the reflection of its right side: x 4.895..6.025  z -1.344..0.056  y 0.0..1.3", facts)
        self.assertIn("thing loudspeaker: its walls' boxes: x 5.375..6.025  z -0.144..0.286  y 0.0..0.67", facts)
        # and what each leaves to the walls, the floor and one another, in drop boxes that each say what they take: the piano's
        # two walls' slivers and the floor at two of its stool's legs (three boxes); the counter's loudspeaker, its wall's
        # skirting and the floor at three of its legs; the floor at the loudspeaker's front corner
        saloon = roomlib.load(SALOON)["things"]
        self.assertEqual([len(t.get("drop", [])) for t in saloon], [5, 5, 1])
        self.assertTrue(all(len(box.get("note", "")) > 80 for t in saloon for box in t["drop"]))

    def test_the_saloons_loudspeaker_is_a_thing_of_its_own_under_its_counter(self):
        """A loudspeaker stood under the Saloon's sideboard when it was scanned, and it is kept in the room (the founder's
        answer of 3 December 2026). The counter is mirrored and the loudspeaker stands across its mirror's plane, so the
        loudspeaker is a third thing with a box of its own, as scanned: no mirror, and no hole closed. The counter's first
        drop box leaves the loudspeaker's triangles out of the counter by their centres, and the loudspeaker's box lies
        inside that drop box: a cut takes a triangle whose three corners lie in its box, so the triangle's centre lies
        there too, and no triangle of any scan can be in both things. And the floor's photograph is as scanned where it
        stands: no floor patch lies over its plan."""
        room = roomlib.load(SALOON)
        things = {t["id"]: t for t in room["things"]}
        self.assertEqual(list(things), ["piano", "counter", "loudspeaker"])
        counter, speaker = things["counter"], things["loudspeaker"]
        (own,), away = speaker["walls"], counter["drop"][0]
        self.assertEqual((own["wall"], counter["walls"][0]["wall"], len(counter["walls"])), ("front", "front", 1))       # one frame for the two boxes
        for axis, inner in (("u", own["u"]), ("d", own["d"]), ("y", speaker["y"])):
            self.assertTrue(away[axis][0] <= inner[0] < inner[1] <= away[axis][1], f"{axis}: {inner} is not inside the counter's first drop box {away[axis]}")
        self.assertTrue(own["u"][0] < counter["mirror"]["about"] < own["u"][1])
        self.assertTrue("mirror" not in speaker and "closeHoles" not in speaker)
        wmap = roomlib.wall_map(room)
        plan = roomlib.planes_polygon(roomlib.thing_regions(room, speaker, wmap)[0][1])
        x0, x1, z0, z1 = (f(p[k] for p in plan) for k in (0, 1) for f in (min, max))
        patches = [e for e in room["edits"] if e["type"] == "floor-patch"]
        self.assertEqual(len(patches), 3)
        for e in patches:
            (a0, a1), (b0, b1) = sorted(e["x"]), sorted(e["z"])
            self.assertFalse(max(x0, a0) < min(x1, a1) and max(z0, b0) < min(z1, b1), f"a floor patch (x {e['x']}, z {e['z']}) lies over the loudspeaker's plan")
        self.assertEqual(room["survey"]["publish"]["revision"], 2)                   # raised by one with the counter's legs, whose files change in place (README)

    def test_a_things_legs_are_held_to_the_thing(self):
        """A thing's `legs` (thin legs the things step rebuilds below the thing's body): the schema closes the entry
        and holds its heights and widths above nothing; the checker holds the numbers to each other and to the
        thing. Thing 1 is the Saloon's counter: three legs before the front wall, on the right of its mirror at
        u 3.55, the first of them the template."""
        def legs(key, value):
            return lambda r: r["things"][1]["legs"].__setitem__(key, value)

        def leg(index, key, value):
            return lambda r: r["things"][1]["legs"]["at"][index].__setitem__(key, value)

        def left_of_the_mirror(r):                                        # the inner front leg given where its reflection stands
            r["things"][1]["legs"]["at"][0].update(u=[2.812, 2.802], clear=dict(u=[2.74, 2.87], d=[0.695, 0.825]))

        def again(index):                                                 # a leg listed a second time, as the entry's fourth
            return lambda r: r["things"][1]["legs"]["at"].append(dict(r["things"][1]["legs"]["at"][index]))

        def fourth(middle, clear_to=4.36):                                # an upright leg beside the inner front leg, in its plane and in a clear box like its own
            return lambda r: r["things"][1]["legs"]["at"].append(dict(u=[middle, middle], d=0.807, clear=dict(u=[4.23, clear_to], d=[0.695, 0.825])))

        beside = fourth(4.33)

        def crossing(r):                                                  # a leg that leans across the inner front leg, in its plane
            r["things"][1]["legs"]["at"].append(dict(u=[4.328, 4.238], d=0.807, clear=dict(u=[4.19, 4.36], d=[0.695, 0.825])))

        for change, want in (
                (legs("wall", "rear"), "thing counter: its legs name wall rear, which is not one of its walls (front)"),
                (legs("wall", "nowhere"), "thing counter: its legs name wall nowhere, which is not one of its walls (front)"),
                (legs("clearBelow", 0.52), "thing counter: legs: clearBelow 0.52 is not under top 0.52: a triangle that reaches below clearBelow is a leg's and is cut away below top, "
                                            "and one that begins between the two stays whole"),
                (legs("clearBelow", 0.6), "thing counter: legs: clearBelow 0.6 is not under top 0.52"),
                (legs("top", 1.4), "thing counter: legs: a rebuilt leg stands from the floor to top 1.4, which is not inside the thing's own y 0.0..1.3"),
                (lambda r: r["things"][1].__setitem__("y", [0.1, 1.3]), "thing counter: legs: a rebuilt leg stands from the floor to top 0.52, which is not inside the thing's own y 0.1..1.3"),
                (legs("width", [0.024, 0.31]), "thing counter: legs: width 0.31 at top is more than 0.3 m: `legs` rebuilds thin legs, each from one face's picture"),
                (legs("width", [0.4, 0.058]), "thing counter: legs: width 0.4 at the floor is more than 0.3 m"),
                (legs("template", dict(leg=3, y=[0.1, 0.47])), "thing counter: legs.template: leg 3 is not one of legs.at (3 listed, counted from 0)"),
                (legs("template", dict(leg=0, y=[0.47, 0.1])), "thing counter: legs.template: y 0.47..0.1 is not in order between the floor and top 0.52"),
                (legs("template", dict(leg=0, y=[0.1, 0.6])), "thing counter: legs.template: y 0.1..0.6 is not in order between the floor and top 0.52"),
                (legs("template", dict(leg=0, y=[-0.1, 0.47])), "thing counter: legs.template: y -0.1..0.47 is not in order between the floor and top 0.52"),
                (legs("template", dict(leg=0, y=[0.3, 0.3])), "thing counter: legs.template: y 0.3..0.3 is not in order"),
                (lambda r: r["things"][1]["legs"]["at"][1]["clear"].__setitem__("u", [4.72, 4.57]), "thing counter: leg 1: its clear box: u 4.72..4.57 is not in order"),
                (lambda r: r["things"][1]["legs"]["at"][2]["clear"].__setitem__("d", [0.21, 0.21]), "thing counter: leg 2: its clear box: d 0.21..0.21 is not in order"),
                # a leg that does not stand in its own clear box: its front 9 cm before the box, or one of its sides past it at its top alone
                (leg(2, "d", 0.3), "thing counter: leg 2: at the floor it stands at u 4.624..4.648, d 0.276..0.300, not inside its clear box "
                                   "(u 4.598..4.71, d 0.07..0.21): the scan's triangles where it stands would stay"),
                (leg(2, "d", 0.3), "thing counter: leg 2: at top it stands at u 4.607..4.665, d 0.242..0.300, not inside its clear box"),
                (leg(1, "u", [4.641, 4.7]), "thing counter: leg 1: at top it stands at u 4.671..4.729, d 0.618..0.676, not inside its clear box (u 4.57..4.72, d 0.565..0.715)"),
                (leg(0, "u", [4.24, 4.298]), "thing counter: leg 0: at the floor it stands at u 4.228..4.252, d 0.783..0.807, not inside its clear box"),
                # a clear box that reaches out of the thing's own box (it begins 7 cm before the wall), or past its end along the wall
                (lambda r: r["things"][1]["legs"]["at"][2]["clear"].__setitem__("d", [0.02, 0.21]),
                 "thing counter: leg 2: its clear box (u 4.598..4.71, d 0.02..0.21 on wall front) reaches outside the thing's own boxes: a leg is a part of the thing"),
                (lambda r: r["things"][1]["legs"]["at"][1]["clear"].__setitem__("u", [4.57, 5.0]), "thing counter: leg 1: its clear box (u 4.57..5.0, d 0.565..0.715 on wall front) reaches outside the thing's own boxes"),
                # a leg on the side the mirror does not keep, and a box that lies across its plane
                (left_of_the_mirror, "thing counter: leg 0: its clear box (u 2.74..2.87, d 0.695..0.825 on wall front) reaches past the mirror's plane u = 3.55 on wall "
                                     "front: legs.at lists the legs of the right side, which the mirror keeps, and the other side's are their reflections"),
                (lambda r: r["things"][1]["legs"]["at"][0]["clear"].__setitem__("u", [3.5, 4.36]), "reaches past the mirror's plane u = 3.55 on wall front"),
                # two legs that stand in one another: the outer front leg listed a second time, at the floor and at top
                (again(1), "thing counter: legs 1 and 3: at the floor both stand on u 4.619..4.643, d 0.652..0.676: two legs of one entry may not stand in one another "
                           "(a leg listed twice would be built twice)"),
                (again(1), "thing counter: legs 1 and 3: at top both stand on u 4.609..4.667, d 0.618..0.676: two legs of one entry may not stand in one another"),
                # ... and a leg 4 cm along the wall from the inner front leg's foot: clear of it at the floor, where both are 2.4 cm wide, and in it at top (5.8 cm)
                (beside, "thing counter: legs 0 and 3: at top both stand on u 4.301..4.327, d 0.749..0.807: two legs of one entry may not stand in one another"),
                # ... and one that crosses the inner front leg BETWEEN the floor and top: 4 cm along the wall from its foot and 6 cm the
                # other way from its top, clear of it at both, and through it 0.21 m up, where each is 3.8 cm wide
                (crossing, "thing counter: legs 0 and 3: 0.208 m above the floor both stand on u 4.273..4.311, d 0.769..0.807: two legs of one entry may not "
                           "stand in one another (a leg listed twice would be built twice)"),
                # a number that is none, by its place
                (lambda r: r["things"][1]["legs"]["at"][0]["u"].__setitem__(1, float("nan")), "$.things[1].legs.at[0].u[1]: nan is not a finite number"),
                (legs("top", float("inf")), "$.things[1].legs.top: inf is not a finite number"),
                # the schema's own refusals
                (legs("top", 0), "schema $.things[1].legs.top: 0 must exceed 0"),
                (legs("clearBelow", -0.1), "schema $.things[1].legs.clearBelow: -0.1 must exceed 0"),
                (legs("width", [0.024]), "schema $.things[1].legs.width: fewer than 2 items"),
                (legs("width", [0.024, 0.04, 0.058]), "schema $.things[1].legs.width: more than 2 items"),
                (legs("width", [0.024, 0]), "schema $.things[1].legs.width[1]: 0 must exceed 0"),
                (legs("template", 0), "schema $.things[1].legs.template: expected object"),
                (legs("template", dict(leg=0.5, y=[0.1, 0.47])), "schema $.things[1].legs.template.leg: expected integer"),
                (legs("template", dict(leg=-1, y=[0.1, 0.47])), "schema $.things[1].legs.template.leg: -1 < minimum 0"),
                (legs("template", dict(leg=0)), "schema $.things[1].legs.template: missing y"),
                (legs("at", []), "schema $.things[1].legs.at: fewer than 1 items"),
                (legs("seen", [0.1, 0.47]), "schema $.things[1].legs: unexpected property seen"),
                (leg(0, "d", [0.8, 0.81]), "schema $.things[1].legs.at[0].d: expected number"),
                (leg(0, "u", 4.288), "schema $.things[1].legs.at[0].u: expected array"),
                (lambda r: r["things"][1]["legs"]["at"][0].pop("clear"), "schema $.things[1].legs.at[0]: missing clear"),
                (lambda r: r["things"][1]["legs"]["at"][0]["clear"].__setitem__("y", [0.0, 0.5]), "schema $.things[1].legs.at[0].clear: unexpected property y"),
                (lambda r: r["things"][1]["legs"].pop("wall"), "schema $.things[1].legs: missing wall"),
                (lambda r: r["things"][1]["legs"].pop("clearBelow"), "schema $.things[1].legs: missing clearBelow"),
                (lambda r: r["things"][1].__setitem__("legs", []), "schema $.things[1].legs: expected object")):
            self.assertIn(want, self.errors(change))
        # each of these is the one thing wrong: the leg that leans too far, the box that begins behind the thing's, the leg left of the mirror,
        # the leg that stands in another at top alone, the leg that crosses another between the floor and top
        for change in (leg(1, "u", [4.641, 4.7]), lambda r: r["things"][1]["legs"]["at"][2]["clear"].__setitem__("d", [0.02, 0.21]), left_of_the_mirror, beside, crossing):
            self.assertEqual(self.errors(change).count("\n"), 0, self.errors(change))
        self.assertEqual(self.errors(again(1)).count("\n"), 1, self.errors(again(1)))           # at the floor and at top, and of no other two legs
        # ... and these are nothing wrong: the picture read from the floor to top itself, and a width of the widest a leg may have
        self.assertEqual(self.errors(legs("template", dict(leg=2, y=[0.0, 0.52]))), "")
        self.assertNotIn("is more than", self.errors(legs("width", [0.024, 0.3])))
        # nor a fourth leg whose side at top just touches the inner front leg's (one width, 5.8 cm, along the wall from it);
        # nor the counter's own outer front and back legs, which stand in line, one behind the other, half a metre apart
        self.assertEqual(self.errors(fourth(4.356, clear_to=4.39)), "")
        self.assertIn("legs 0 and 3: at top both stand on u 4.326..4.327, ", self.errors(fourth(4.355, clear_to=4.39)))
        # nor the template's leg written as a whole number with a point: the schema's integer takes 2.0, and the step reads it as leg 2
        self.assertEqual(self.errors(legs("template", dict(leg=2.0, y=[0.1, 0.47]))), "")
        self.assertIn("legs.template: leg 3.0 is not one of legs.at (3 listed, counted from 0)", self.errors(legs("template", dict(leg=3.0, y=[0.1, 0.47]))))
        # a thing whose own box is out of order is told so, and its legs are not held to that box (nor does the check fall over)
        said = self.errors(lambda r: r["things"][1]["walls"][0].__setitem__("u", [4.95, 2.66]))
        self.assertIn("thing counter: on wall front, u 4.95..2.66 is not in order", said)
        self.assertNotIn("leg ", said)
        # the Saloon's own: three legs listed, six to rebuild; without the entry the counter is checked as it was, and the piano has none
        facts = "\n".join(check(roomlib.load(SALOON), manifest=False).facts)
        self.assertIn("thing counter: legs: 6 to rebuild from the floor to 0.52 on wall front, the scan's own (those that reach below 0.5) cut away below 0.52", facts)
        self.assertEqual(facts.count(": legs: "), 1)
        _, plain = variant(SALOON, "saloon-no-legs.room.json", lambda r: r["things"][1].pop("legs"))
        rep = check(plain, manifest=False)
        self.assertEqual((rep.errors, [f for f in rep.facts if "legs" in f]), ([], []))
        self.assertEqual([f for f in rep.facts if "thing " in f], [f for f in facts.split("\n") if "thing " in f and ": legs: " not in f])
        # a thing that is not mirrored: the legs listed are all there are
        _, single = variant(SALOON, "saloon-legs-no-mirror.room.json", lambda r: r["things"][1].pop("mirror"))
        self.assertIn("thing counter: legs: 3 to rebuild from the floor to 0.52 on wall front", "\n".join(check(single, manifest=False).facts))

    def test_legs_before_one_wall_of_a_thing_before_two_are_held_to_both_its_boxes_and_to_its_mirror(self):
        """A thing in a corner, before two walls, its legs given in the SECOND wall's frame and its mirror on the
        first: a leg's clear box is held, in plan, inside both walls' boxes and to the side the mirror keeps."""
        room = dict(transform=dict(centre=[0.0, 0.0], floorZ=0.0, quarterTurns=0),
                    walls=dict(vertices=[[3.0, 2.0], [3.0, -2.0], [-3.0, -2.0], [-3.0, 2.0]],
                               segments=[dict(id=i, kind="solid", height=3.0) for i in ("east", "south", "west", "north")]))
        # In the south wall's frame (u from the south-west corner, d before the south wall) the west wall's d is that u,
        # and its u is 4 less that d. The two boxes share u 0.07..1.0 and d 0.07..1.5 of the south's frame; the mirror
        # keeps what is left of the south's u 0.8.
        thing = dict(id="stand", name="Stand", y=[0.0, 1.0], leastArea=0.01,
                     walls=[dict(wall="south", u=[0.0, 1.5], d=[0.07, 1.5]), dict(wall="west", u=[2.5, 4.0], d=[0.07, 1.0])],
                     mirror=dict(wall="south", about=0.8, keep="left"),
                     legs=dict(wall="west", top=0.5, clearBelow=0.45, width=[0.02, 0.06], template=dict(leg=0, y=[0.1, 0.4]),
                               at=[dict(u=[3.0, 3.0], d=0.5, clear=dict(u=[2.9, 3.1], d=[0.3, 0.6]))]))

        def said(leg=None, **clear):
            stand = json.loads(json.dumps(thing))
            stand["legs"]["at"][0]["clear"].update(clear)
            stand["legs"]["at"][0]["u"] = leg or stand["legs"]["at"][0]["u"]
            rep = check_room.Report()
            check_room.check_things(rep, dict(room, things=[stand]), roomlib.wall_map(room))
            return rep

        rep = said()
        self.assertEqual((rep.errors, rep.facts[0]), ([], "thing stand: legs: 2 to rebuild from the floor to 0.5 on wall west, the scan's own (those that reach below 0.45) cut away below 0.5"))
        # 1.2 m before the west wall is past the west's own box (to 1.0), though inside the south's (u to 1.5)
        self.assertEqual(said(d=[0.3, 1.2]).errors, ["thing stand: leg 0: its clear box (u 2.9..3.1, d 0.3..1.2 on wall west) reaches outside the thing's own boxes: a leg is a part of the thing"])
        # u 2.3 of the west wall is 1.7 m before the south wall: past the south's box (d to 1.5), and before the west's own (u from 2.5)
        self.assertEqual(said(u=[2.3, 3.1]).errors, ["thing stand: leg 0: its clear box (u 2.3..3.1, d 0.3..0.6 on wall west) reaches outside the thing's own boxes: a leg is a part of the thing"])
        # EVERY wall's box, not the one on the wall the legs' numbers are in alone: u 3.97 of the west wall is inside the
        # west's own box (u to 4.0) and 3 cm before the south wall, where the south's box begins 7 cm before it
        self.assertEqual(said(leg=[3.9, 3.9], u=[3.8, 3.97]).errors,
                         ["thing stand: leg 0: its clear box (u 3.8..3.97, d 0.3..0.6 on wall west) reaches outside the thing's own boxes: a leg is a part of the thing"])
        self.assertEqual(said(leg=[3.88, 3.88], u=[3.8, 3.93]).errors, [])     # up to where the south's box begins
        # 0.9 m before the west wall is inside both boxes and past the mirror's plane, the south wall's u 0.8
        self.assertEqual(said(d=[0.3, 0.9]).errors,
                         ["thing stand: leg 0: its clear box (u 2.9..3.1, d 0.3..0.9 on wall west) reaches past the mirror's plane u = 0.8 on wall south: "
                          "legs.at lists the legs of the left side, which the mirror keeps, and the other side's are their reflections"])
        self.assertEqual(said(d=[0.3, 0.8]).errors, [])                     # up to the plane itself
        # a leg stands INSIDE its clear box: a box that is the leg's own section at its top is enough, and one a centimetre short of it is not
        self.assertEqual(said(u=[2.97, 3.03], d=[0.44, 0.5]).errors, [])
        self.assertEqual(said(u=[2.98, 3.03]).errors,
                         ["thing stand: leg 0: at top it stands at u 2.970..3.030, d 0.440..0.500, not inside its clear box (u 2.98..3.03, d 0.3..0.6): "
                          "the scan's triangles where it stands would stay"])

        # NO TWO LEGS STAND IN ONE ANOTHER. The stand's leg is upright at u 3.0 with its front 0.5 m before the west wall,
        # 2 cm square at the floor and 6 cm square at top; a second leg is listed with it, in the same clear box.
        def two(u, d):
            stand = json.loads(json.dumps(thing))
            stand["legs"]["at"].append(dict(u=u, d=d, clear=dict(u=[2.9, 3.1], d=[0.3, 0.6])))
            rep = check_room.Report()
            check_room.check_things(rep, dict(room, things=[stand]), roomlib.wall_map(room))
            return rep.errors

        why = ": two legs of one entry may not stand in one another (a leg listed twice would be built twice)"
        # the same leg twice: at the floor and at top
        self.assertEqual(two([3.0, 3.0], 0.5), ["thing stand: legs 0 and 1: at the floor both stand on u 2.990..3.010, d 0.480..0.500" + why,
                                                "thing stand: legs 0 and 1: at top both stand on u 2.970..3.030, d 0.440..0.500" + why])
        # 3 cm along the wall from it: clear of it at the floor and in it at top
        self.assertEqual(two([3.03, 3.03], 0.5), ["thing stand: legs 0 and 1: at top both stand on u 3.000..3.030, d 0.440..0.500" + why])
        # leaning away from it, from 1 cm off at the floor to 6.5 cm off at top: in it at the floor alone
        self.assertEqual(two([3.01, 3.065], 0.5), ["thing stand: legs 0 and 1: at the floor both stand on u 3.000..3.010, d 0.480..0.500" + why])
        # 5 cm behind it (nearer the wall): clear of it at the floor and in it at top, in depth
        self.assertEqual(two([3.0, 3.0], 0.45), ["thing stand: legs 0 and 1: at top both stand on u 2.970..3.030, d 0.440..0.450" + why])
        # BETWEEN the floor and top, where neither end shows it. A leg that crosses it: 3 cm along the wall from it at the
        # floor and 6 cm the other way at top (clear of it at the floor, touching it at top), through it a third of the way up
        self.assertEqual(two([3.03, 2.94], 0.5), ["thing stand: legs 0 and 1: 0.167 m above the floor both stand on u 2.983..3.017, d 0.467..0.500" + why])
        # ... and one that never crosses it but leans past it: in line with it and 3 cm behind it at the floor (apart in
        # depth), 6 cm along the wall from it at top (touching), and in it by a centimetre each way half way up
        self.assertEqual(two([3.0, 3.06], 0.47), ["thing stand: legs 0 and 1: 0.250 m above the floor both stand on u 3.010..3.020, d 0.460..0.470" + why])
        # ... or leans past it the other way
        self.assertEqual(two([3.0, 2.94], 0.47), ["thing stand: legs 0 and 1: 0.250 m above the floor both stand on u 2.980..2.990, d 0.460..0.470" + why])
        # A leg that crosses it 5 cm behind it, from 7 cm along the wall at the floor to 7 cm the other way at top (clear
        # of it at both): where their middles pass, 0.25 m up, they are 3.4 cm wide and clear; higher, where the middles
        # are 5 cm apart again, they are 5.4 cm wide and in one another by 4 mm each way. The height found is that one.
        self.assertEqual(two([3.07, 2.93], 0.45), ["thing stand: legs 0 and 1: 0.429 m above the floor both stand on u 2.973..2.977, d 0.446..0.450" + why])
        # ... and 5.7 cm behind it they are never as wide as they are apart: two legs
        self.assertEqual(two([3.07, 2.93], 0.443), [])
        # two that cross where they are further apart in depth than they are wide, all the way up, do not
        self.assertEqual(two([3.03, 2.94], 0.42), [])
        # a pair found at an end is told of once, there: one that is in it at the floor and crosses it just above
        self.assertEqual(two([3.005, 2.94], 0.5), ["thing stand: legs 0 and 1: at the floor both stand on u 2.995..3.010, d 0.480..0.500" + why])
        # Legs that only touch are two legs: one width along the wall at top, or one width behind. So are legs in line along
        # the wall but apart in depth, and in line in depth but apart along the wall: both must overlap.
        self.assertEqual(two([3.06, 3.06], 0.5), [])
        self.assertEqual(two([3.0, 3.0], 0.44), [])
        self.assertEqual(two([3.0, 3.0], 0.4), [])
        self.assertEqual(two([2.93, 2.93], 0.5), [])
        self.assertEqual(two([2.94, 2.94], 0.38), [])

    def test_a_region_of_the_plan_is_tried_against_every_wall_of_the_outline(self):
        """roomlib's plan regions (half-planes): a thing's boxes together are a convex region, and a region lies in
        a room only if no wall of the outline runs through it, which its corners alone do not show."""
        room = dict(transform=dict(centre=[0.0, 0.0], floorZ=0.0, quarterTurns=0),
                    walls=dict(vertices=[[3.0, 2.0], [3.0, -2.0], [-3.0, -2.0], [-3.0, 2.0]],
                               segments=[dict(id=i, kind="solid", height=3.0) for i in ("east", "south", "west", "north")]))
        south = roomlib.wall_map(room)["south"]
        planes = roomlib.box_planes(south, [1.0, 2.0], [0.5, 1.5])               # u from x -3, d from z -2
        self.assertEqual(sorted((round(x, 9), round(z, 9)) for x, z in roomlib.planes_polygon(planes)),
                         [(-2.0, -1.5), (-2.0, -0.5), (-1.0, -1.5), (-1.0, -0.5)])
        self.assertEqual(roomlib.planes_polygon(planes + roomlib.box_planes(south, [2.5, 3.0], [0.5, 1.5])), [])       # two boxes apart
        self.assertEqual(roomlib.planes_polygon(planes + roomlib.box_planes(south, [2.0, 3.0], [0.5, 1.5])), [])       # two that only touch
        # a segment through the region, one along its edge, one outside it, one that ends inside it
        self.assertAlmostEqual(roomlib.length_inside(planes, (-5.0, -1.0), (5.0, -1.0), 1e-6), 1.0, places=5)
        self.assertEqual(roomlib.length_inside(planes, (-5.0, -1.5), (5.0, -1.5), 1e-6), 0.0)
        self.assertEqual(roomlib.length_inside(planes, (-5.0, 0.0), (5.0, 0.0), 1e-6), 0.0)
        self.assertAlmostEqual(roomlib.length_inside(planes, (-1.5, -1.0), (-1.5, 5.0), 1e-6), 0.5, places=5)
        # the side a mirror keeps, and its reflection: right of u 1.8 is x -1.2 to -1.0, which comes back as x -1.4 to -1.2
        kept = planes + [roomlib.side_plane(south, 1.8, "right")]
        mirrored = [roomlib.reflect_plane(plane, south, 1.8) for plane in kept]
        self.assertEqual(sorted({round(x, 9) for x, _ in roomlib.planes_polygon(kept)}), [-1.2, -1.0])
        self.assertEqual(sorted({round(x, 9) for x, _ in roomlib.planes_polygon(mirrored)}), [-1.4, -1.2])
        self.assertEqual(sorted({round(x, 9) for x, _ in roomlib.planes_polygon(planes + [roomlib.side_plane(south, 1.8, "left")])}), [-2.0, -1.2])
        thing = dict(walls=[dict(wall="south", u=[1.0, 2.0], d=[0.5, 1.5])], mirror=dict(wall="south", about=1.8, keep="right"))
        self.assertEqual([what for what, _ in roomlib.thing_regions(room, thing)], ["its walls' boxes", "the reflection of its right side"])
        self.assertEqual(roomlib.thing_files("piano"), ("thing-piano.bin", "thing-piano.webp"))
        # A room with a fin 10 cm thick standing 3 m into it from its south wall, and a box before the north wall that
        # straddles the fin: all four of the box's corners are inside the room, and the fin runs through it.
        fin = dict(room, walls=dict(vertices=[[3.0, 2.0], [3.0, -2.0], [0.05, -2.0], [0.05, 1.0], [-0.05, 1.0], [-0.05, -2.0], [-3.0, -2.0], [-3.0, 2.0]],
                                    segments=[dict(id=i, kind="solid", height=3.0)
                                              for i in ("east", "south-a", "fin-a", "fin-tip", "fin-b", "south-b", "west", "north")]),
                   things=[dict(id="chest", name="Chest", walls=[dict(wall="north", u=[2.0, 4.0], d=[1.5, 3.0])], y=[0.0, 1.0], leastArea=0)])
        rep = check_room.Report()
        check_room.check_things(rep, fin, roomlib.wall_map(fin))
        self.assertEqual(rep.errors, ["thing chest: its walls' boxes: outside the room's outline"])
        fin["things"][0]["walls"][0]["u"] = [0.5, 2.5]                           # beside the fin
        rep = check_room.Report()
        check_room.check_things(rep, fin, roomlib.wall_map(fin))
        self.assertEqual((rep.errors, rep.facts), ([], ["thing chest: its walls' boxes: x 0.500..2.500  z -1.000..0.500  y 0.0..1.0"]))


def load_driver():
    spec = importlib.util.spec_from_file_location("build_room", os.path.join(ROOMS, "build-room.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Refusals(unittest.TestCase):
    def fresh(self, name):
        work = os.path.join(T0, name)
        shutil.rmtree(work, ignore_errors=True)
        return work

    def test_publishing_a_pinned_atlas_follows_build_sh(self):
        """survey.atlas.alphaFrom "published" (the Grand Hall): with a publish folder the atlas takes
        that folder's alpha, the published relief stands and check-atlas.py runs; --relief rebuild
        meshes the relief and tells check-atlas.py so. Without a folder, and for any other room,
        the commands are the plain ones."""
        drv = load_driver()
        gh, saloon = Room(GH, T0), Room(SALOON, T0)
        plain = drv.commands(gh)
        self.assertEqual(plain["atlas"][0][-1], "room.json")
        self.assertEqual([os.path.basename(c[1]) if c[0] == "node" else c[4] for c in plain["relief"]], ["wall-depth", "relief-mesh-room.mjs"])
        keep = drv.commands(gh, "DIR")
        self.assertEqual(keep["atlas"][0][-2:], ["--alpha-from", "DIR"])
        self.assertEqual([os.path.basename(c[3]) for c in keep["relief"]], ["check-atlas.py"])
        self.assertEqual(keep["relief"][0][4:], ["proj", "DIR", "--json", "proj/check-atlas.json", "--alpha-pinned"])
        rebuild = drv.commands(gh, "DIR", "rebuild")
        self.assertEqual(len(rebuild["relief"]), 3)
        self.assertEqual(rebuild["relief"][-1][-2:], ["--alpha-pinned", "--relief-changed"])
        self.assertEqual(drv.commands(saloon, "DIR"), drv.commands(saloon))
        for step in ("corners", "labels", "walls", "detail"):
            self.assertEqual(keep[step], plain[step])

    def test_publishing_a_pinned_atlas_needs_the_published_atlas(self):
        work = self.fresh("publish-pinned")
        variant_path, room = variant(GH, "gh-elsewhere.room.json", lambda r: r["survey"]["publish"].__setitem__("folder", "tools/surveyed-rooms/tests"))
        folder = os.path.join(os.path.dirname(os.path.dirname(ROOMS)), room["survey"]["publish"]["folder"])
        r = py("build-room.py", variant_path, work, "--to", "check", "--publish", folder)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("holds no walls-4096.webp to take the alpha from", r.stdout + r.stderr)
        self.assertFalse(os.path.exists(work), "the refusal wrote files")

    def test_a_canvas_edit_adds_its_wall_to_the_walls_step(self):
        drv = load_driver()
        self.assertEqual([c[6] for c in drv.commands(Room(GH, T0))["walls"] if c[4] == "canvases"], ["end", "fire"])
        self.assertEqual([c for c in drv.commands(Room(SALOON, T0))["walls"] if c[4] == "canvases"], [])
        self.assertEqual(Room(GH, T0).canvases(), {"fire": [("fire-portrait", (4.489, 6.116, 1.911, 4.364), True)],
                                                   "end": [("end-portrait", (4.569, 6.069, 2.226, 4.521), True)]})

    def test_reuse_depth_needs_inputs_from(self):
        work = self.fresh("reuse-depth")
        r = py("build-room.py", GH, work, "--reuse-depth", "--to", "check")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("--reuse-depth needs --inputs-from", r.stdout + r.stderr)
        self.assertFalse(os.path.exists(work))

    def test_publish_refuses_another_checkouts_node_modules(self):
        work = self.fresh("publish-node-root")
        folder = os.path.join(os.path.dirname(os.path.dirname(ROOMS)), roomlib.load(GH)["survey"]["publish"]["folder"])
        r = subprocess.run([sys.executable, "-X", "utf8", "build-room.py", GH, work, "--to", "check", "--publish", folder],
                           cwd=ROOMS, capture_output=True, text=True, encoding="utf-8", env=dict(ENV, SURVEYED_ROOMS_NODE_ROOT=ROOMS))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("SURVEYED_ROOMS_NODE_ROOT is set", r.stdout + r.stderr)
        self.assertFalse(os.path.exists(work))

    def test_ledger_records_borrowed_node_modules(self):
        saved = {k: os.environ.pop(k, None) for k in ("SURVEYED_ROOMS_NODE_ROOT", "SURVEYED_ROOMS_TEST_DEPTH_SIZE")}
        os.environ["SURVEYED_ROOMS_NODE_ROOT"] = ROOMS
        try:
            self.assertEqual([(r["gate"], r["where"]) for r in Room(GH, T0).ledger()], [("B22", "relief")])
        finally:
            os.environ.pop("SURVEYED_ROOMS_NODE_ROOT")
            os.environ.update({k: v for k, v in saved.items() if v is not None})

    def test_config_refusals(self):
        def recess_on_photo(room):
            next(e for e in room["edits"] if e["type"] == "recess")["applies"].append("photo")

        def glass_on_clear(room):
            room["openings"][0]["glass"] = dict(planes=[dict(depth=0.9)])
        for change, want in ((recess_on_photo, "a recess changes the relief only"),
                             (glass_on_clear, "its glass block is read only for")):
            path, _ = variant(GH, "gh-refused.room.json", change)
            problems = "\n".join(Room(path, T0).build_problems())
            self.assertIn(want, problems)
        for path in (GH, SALOON):
            self.assertEqual(Room(path, T0).build_problems(), [], path)

    def test_crlf_checkout_hashes_as_lf(self):
        with open(GH, "rb") as f:
            raw = f.read()
        os.makedirs(T0, exist_ok=True)
        path = os.path.join(T0, "gh-crlf.room.json")
        with open(path, "wb") as f:
            f.write(raw.replace(b"\n", b"\r\n"))
        self.assertEqual(Room(path, T0).sha256, Room(GH, T0).sha256)

    def test_inputs_link_depth_maps_only_when_asked(self):
        drv = load_driver()
        src = self.fresh("link-src")
        files = ["data/manifest.json", "data/dollhouse.glb", "data/mesh/indices.u32"]
        for sid in ("scan_000", "scan_001"):
            files += [f"data/pano8k/{sid}_8192.webp", f"data/depth1024/{sid}.f32"]
        for rel in files:
            os.makedirs(os.path.dirname(os.path.join(src, rel)), exist_ok=True)
            with open(os.path.join(src, rel), "wb") as f:
                f.write(rel.encode())
        room = Room(GH, T0)
        for reuse in (False, True):
            work = self.fresh(f"link-{reuse}")
            os.makedirs(os.path.join(work, "build"))
            drv.link_inputs(room, work, src, reuse)
            with open(os.path.join(work, "build", "linked.json"), encoding="utf-8") as f:
                record = json.load(f)
            depth = sorted(r for r in record if r.startswith("data/depth"))
            self.assertEqual(depth, ["data/depth1024/scan_000.f32", "data/depth1024/scan_001.f32"] if reuse else [])
            self.assertEqual(os.path.exists(os.path.join(work, "data", "depth1024", "scan_000.f32")), reuse)
            self.assertIn("data/pano8k/scan_001_8192.webp", record)
            self.assertIn(record["data/manifest.json"]["how"], ("hard link", "copy"))

    def test_publish_refused_on_a_glass_disagreement_or_borrowed_node_modules(self):
        from roombuild import publish
        clean = dict(glassScan=dict(disagreements=[], openings={}), tools=dict(relief={"walls": dict(nodeRoot=None)}))
        self.assertEqual(publish.publish_problems(clean), [])
        glass = dict(clean, glassScan=dict(disagreements=["window-front: plane 0 -> 1 changes at v 3.600..3.605 in the scan, 3.52 in the config"]))
        self.assertEqual(len(publish.publish_problems(glass)), 1)
        node = dict(clean, tools=dict(relief={"walls": dict(nodeRoot="C:/elsewhere")}))
        self.assertIn("SURVEYED_ROOMS_NODE_ROOT", publish.publish_problems(node)[0])


class SurveyRecord(unittest.TestCase):
    """build/survey.json, schema version 2: what the web's reader takes (survey-record.ts on the
    web's side holds the contract; publish.record_faults repeats its refusals). The files here are
    stand-ins of a few bytes, each size's file larger than the next size's."""

    @staticmethod
    def staged(config, name):
        """A work directory holding a stand-in for every output and a detail index; (room, work)."""
        from roombuild import publish
        work = os.path.join(T0, name)
        shutil.rmtree(work, ignore_errors=True)
        os.makedirs(os.path.join(work, "proj", "detail"))
        os.makedirs(os.path.join(work, "build"))
        room = Room(config, work)
        outputs = room.survey["outputs"]
        images = outputs["walls"] + outputs.get("ceiling", []) + outputs.get("floor", []) + [f for d in outputs.get("domes", {}).values() for f in d]
        pixels = {f["file"]: f["size"][0] * f["size"][1] for f in images}
        for fname in publish.output_files(room):
            with open(os.path.join(work, "proj", fname), "wb") as f:
                f.write(fname.encode() + b"." * (pixels.get(fname, 0) // 4096))
        with open(os.path.join(work, "proj", "detail", "index.json"), "w", encoding="utf-8") as f:
            json.dump(dict(texelMetres=0.002, tileTexels=512, gutterTexels=8, tiles=3, totalBytes=30), f)
        if room.things():
            SurveyRecord.stand_in_things(room, work)
        return room, work

    @staticmethod
    def stand_in_things(room, work):
        """For a room with things, the things step's own files and report in place of the stand-ins: the step is
        run on a made-up scan (data/mesh, one small texture page) that holds a box open underneath, 0.6 m square
        and 0.3 m high, in the middle of each thing's plan and 0.2 m under the top of its height range. A thing
        whose plan is narrower than 0.75 m either way (the Saloon's loudspeaker: 0.43 m along its wall) gets a box
        0.8 of that across, so that the box lies in the thing's own. For a thing
        with `legs` it also holds the face they take their picture from: a board that looks into the room in the
        plane of the template leg's front, as wide as that leg's clear box, from the floor to the box's top. The
        boxes have every corner on one texel; the board wears the middle of the page laid flat over it, since a
        template without a picture is refused."""
        import numpy as np
        from PIL import Image
        from roombuild import things
        P, UV, tris = [], [], []
        for thing in room.things():
            wall = room.wmap[thing["walls"][0]["wall"]]
            polygon = roomlib.planes_polygon(roomlib.thing_regions(room.cfg, thing, room.wmap)[0][1])
            x, z = (sum(p[k] for p in polygon) / len(polygon) for k in (0, 1))
            u = (x - wall["origin"][0]) * wall["u"][0] + (z - wall["origin"][1]) * wall["u"][1]
            d = (x - wall["origin"][0]) * wall["normal"][0] + (z - wall["origin"][1]) * wall["normal"][1]
            top = thing["y"][1] - 0.2
            spans = [[(p[0] - wall["origin"][0]) * wall[axis][0] + (p[1] - wall["origin"][1]) * wall[axis][1] for p in polygon] for axis in ("u", "normal")]
            h = min(0.3, 0.4 * min(max(span) - min(span) for span in spans))
            corners = [(u + a, d + b, y) for y in (top - 0.3, top) for a, b in ((-h, -h), (h, -h), (h, h), (-h, h))]
            (cX, cY), (uX, uY), (nX, nY) = wall["cornerE57"], wall["uE57"], wall["normalE57"]
            tris += [[len(P) + k for k in t] for t in ((4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (2, 3, 7), (2, 7, 6), (0, 4, 7), (0, 7, 3), (1, 2, 6), (1, 6, 5))]
            P += [(cX + a * uX + b * nX, cY + a * uY + b * nY, room.cfg["transform"]["floorZ"] + y) for a, b, y in corners]
            UV += [(0.5, 0.5)] * len(corners)
            if "legs" in thing:
                legs = thing["legs"]
                leg = legs["at"][legs["template"]["leg"]]
                (cX, cY), (uX, uY), (nX, nY) = (room.wmap[legs["wall"]][key] for key in ("cornerE57", "uE57", "normalE57"))
                (u0, u1), d = leg["clear"]["u"], leg["d"]
                tris += [[len(P) + k for k in t] for t in ((0, 1, 2), (0, 2, 3))]         # from the lower u round to the upper: it looks into the room
                P += [(cX + a * uX + d * nX, cY + a * uY + d * nY, room.cfg["transform"]["floorZ"] + y) for a, y in ((u0, 0.0), (u1, 0.0), (u1, top), (u0, top))]
                UV += [(0.25, 0.75), (0.75, 0.75), (0.75, 0.25), (0.25, 0.25)]            # u from the left, v from the top: the floor's edge lowest in the page
        folder = os.path.join(work, "data", "mesh")
        os.makedirs(os.path.join(folder, "tex"))
        np.array(P, np.float32).tofile(os.path.join(folder, "positions.f32"))
        np.array(tris, np.uint32).tofile(os.path.join(folder, "indices.u32"))
        np.array(UV, np.float32).tofile(os.path.join(folder, "uvs.f32"))
        np.zeros(len(P), np.uint16).tofile(os.path.join(folder, "chunks.u16"))
        Image.fromarray(np.full((8, 8, 3), 120, np.uint8)).save(os.path.join(folder, "tex", "000.webp"), "WEBP", lossless=True)
        with contextlib.redirect_stdout(io.StringIO()):
            SurveyRecord.inside(work, lambda: things.run(room))

    @staticmethod
    def inside(work, call):
        cwd = os.getcwd()
        os.chdir(work)
        try:
            return call()
        finally:
            os.chdir(cwd)

    def record(self, config, name):
        from roombuild import publish
        room, work = self.staged(config, name)
        return room, work, self.inside(work, lambda: publish.survey_record(room))

    def test_the_saloons_record_is_what_the_reader_takes(self):
        from roombuild import publish, surfaces
        room, work, record = self.record(SALOON, "record-saloon")
        cfg = room.cfg
        self.assertEqual(record["schemaVersion"], 2)
        self.assertEqual(record["room"], dict(name="Saloon", venue="trades-hall", ceilingHeight=5.515, outline=cfg["walls"]["vertices"]))
        self.assertEqual([(w["id"], w["height"], w["kind"]) for w in record["walls"]],
                         [(s["id"], s["height"], s["kind"]) for s in cfg["walls"]["segments"]])
        self.assertEqual(record["atlas"]["files"], ["walls-4096.webp", "walls-2048.webp"])
        self.assertEqual(record["ceiling"]["files"], ["ceiling-1829.webp", "ceiling-915.webp"])
        self.assertEqual(record["floor"]["files"], ["floor-1463.webp", "floor-732.webp"])
        self.assertEqual(record["floor"]["orientation"], "columns planner +x, rows from planner +z")
        self.assertEqual(record["ceiling"]["orientation"], record["floor"]["orientation"])
        # The floor's extent is the rectangle project-floor's texels cover: whole texels from the
        # bounding box's lowest x and highest z.
        pts, w, h, ppm = surfaces.floor_grid(room)
        x0, x1, z0, z1 = room.bbox()
        extent = record["floor"]["extent"]
        self.assertEqual((extent["x"][0], extent["z"][1]), (x0, z1))
        self.assertAlmostEqual(extent["x"][1] - extent["x"][0], w / ppm, places=6)
        self.assertAlmostEqual(extent["z"][1] - extent["z"][0], h / ppm, places=6)
        self.assertLess(max(abs(extent["x"][1] - x1), abs(extent["z"][0] - z0)), 0.5 / ppm + 1e-9)
        self.assertEqual(record["ceiling"]["extent"], dict(x=[x0, x1], z=[z0, z1]))
        # The detail tiles' index is in the detail block; every key of `files` is a plain name.
        index = os.path.join(work, "proj", "detail", "index.json")
        self.assertEqual(record["detail"]["index"], dict(file="index.json", bytes=os.path.getsize(index), sha256=publish.sha256(index)))
        self.assertEqual(sorted(record["files"]), sorted(publish.output_files(room)))
        self.assertTrue(all(publish.FILE_NAME.fullmatch(name) for name in record["files"]))
        # Everything version 1 said is still said.
        for key in ("slug", "revision", "captured", "configSha256", "methodRevision", "tools", "linkedInputs", "glassScan", "openings", "relief"):
            self.assertIn(key, record)
        for key in ("size", "ppm", "vRange", "row", "alpha", "alphaFrom", "packing"):
            self.assertIn(key, record["atlas"])
        for key in ("folder", "texelMetres", "tileTexels", "gutterTexels", "tiles", "totalBytes"):
            self.assertIn(key, record["detail"])
        self.assertEqual(record["ceiling"]["relief"]["id"], "ceiling")
        self.assertEqual(publish.record_faults(record), [])
        json.dumps(record)

    def test_the_things_block_says_what_stands_in_the_room(self):
        """A room whose config has `things` records each one: its id and name, the names of its mesh and its
        picture (both in `files`), its corners and triangles, its bounds in the planner frame, where its triangles
        came from and what was repaired. The block is the things step's own report of the files beside it; the
        record stays schema version 2, and a room without things has no such key (its record is as it was)."""
        from roombuild import publish, things
        room, work, record = self.record(SALOON, "record-things")
        self.assertEqual(record["schemaVersion"], 2)
        self.assertEqual(list(record)[-2:], ["things", "files"])
        self.assertEqual([t["id"] for t in record["things"]], ["piano", "counter", "loudspeaker"])
        self.assertEqual(publish.output_files(room)[-6:], ["thing-piano.bin", "thing-piano.webp", "thing-counter.bin", "thing-counter.webp",
                                                           "thing-loudspeaker.bin", "thing-loudspeaker.webp"])
        for t in record["things"]:
            self.assertEqual(list(t), ["id", "name", "mesh", "picture", "vertices", "triangles", "bounds", "source", "repair"])
            self.assertEqual((t["mesh"], t["picture"], t["source"]), (f"thing-{t['id']}.bin", f"thing-{t['id']}.webp", "scan-mesh"))
            with open(os.path.join(work, "proj", t["mesh"]), "rb") as f:
                data = f.read()
            positions, uv, tris = things.read_mesh(data)                     # the reader's own refusals pass
            self.assertEqual((t["vertices"], t["triangles"]), (len(positions), len(tris)))
            self.assertEqual(record["files"][t["mesh"]], dict(bytes=things.mesh_length(len(positions), len(tris)), sha256=things.sha256(data)))
            self.assertIn(t["picture"], record["files"])
            self.assertEqual(t["bounds"], dict(min=[float(v) for v in positions.min(axis=0)], max=[float(v) for v in positions.max(axis=0)]))
        piano, counter, speaker = record["things"]
        self.assertEqual((piano["name"], piano["repair"]["mirror"], piano["repair"]["holes"]["longest"]), ("Grand piano", None, 0.9))
        self.assertEqual([counter["repair"]["mirror"][k] for k in ("wall", "about", "keep")], ["front", 3.55, "right"])
        self.assertEqual(counter["repair"]["holes"]["longest"], 0.75)
        # The counter's legs are rebuilt, the piano's are the scan's own, and the record says which: six legs (the three
        # the config lists and their reflections, 48 triangles on 56 corners each), for which the stand-in board's two
        # triangles and their two twins were cut at the legs' top, 0.52 m. A thing without legs has no such key: its block is as it was.
        self.assertEqual(counter["repair"]["legs"], dict(wall="front", top=0.52, clearBelow=0.5, built=6, trianglesCleared=4, trianglesCut=4,
                                                         trianglesAdded=6 * 48, cornersAdded=6 * 56))
        self.assertEqual((sorted(piano["repair"]), sorted(counter["repair"])), (["holes", "mirror"], ["holes", "legs", "mirror"]))
        self.assertEqual(counter["bounds"]["min"][1], 0.0)                      # they stand on the floor a reader draws
        # The stand-in box (0.6 m along the wall) straddles the counter's plane at u 3.55, and the legs stand further
        # out than it: along the wall the counter is the outer front leg's outer face at its top, and its reflection.
        legs = room.cfg["things"][1]["legs"]
        reach = max(leg["u"][1] + legs["width"][1] / 2 for leg in legs["at"])
        self.assertGreater(reach, 3.805 + 0.3)
        self.assertAlmostEqual(counter["bounds"]["max"][2] - counter["bounds"]["min"][2], 2 * (reach - 3.55), places=5)
        # The loudspeaker stands under the counter, across the plane the counter is mirrored about: its stand-in box (0.344 m
        # square, from 0.17 to 0.47 m up) lies in the counter's own box, and the counter's first drop box leaves it to the
        # thing it is. So the counter's lowest corner but its rebuilt legs' (the file's last six times 56) is its own
        # stand-in board's, cut at 0.52 m for the legs, and not the loudspeaker's; and the loudspeaker is its whole box,
        # as the scan has it: ten triangles on eight corners, not mirrored, no hole closed, no legs.
        with open(os.path.join(work, "proj", counter["mesh"]), "rb") as f:
            own = things.read_mesh(f.read())[0]
        self.assertAlmostEqual(float(own[:-6 * 56, 1].min()), legs["top"], places=5)
        self.assertEqual((speaker["name"], speaker["vertices"], speaker["triangles"], speaker["repair"]), ("Loudspeaker", 8, 10, dict(mirror=None, holes=None)))
        self.assertTrue(all(abs(a - b) < 1e-5 for a, b in zip([speaker["bounds"]["min"][1], speaker["bounds"]["max"][1]], [0.67 - 0.2 - 0.3, 0.67 - 0.2])))
        self.assertAlmostEqual(speaker["bounds"]["max"][2] - speaker["bounds"]["min"][2], 0.8 * (3.78 - 3.35), places=5)
        self.assertEqual(publish.record_faults(json.loads(json.dumps(record))), [])
        self.assertEqual(self.inside(work, lambda: publish.things_problems(room)), [])
        # a room without things: no key, no files of theirs, and nothing for a publish to ask
        gh_room, gh_work, gh = self.record(GH, "record-gh-things")
        self.assertNotIn("things", gh)
        self.assertEqual((len(publish.output_files(gh_room)), self.inside(gh_work, lambda: publish.things_problems(gh_room))), (9, []))
        path, _ = variant(SALOON, "saloon-no-things.room.json", lambda r: r.pop("things"))
        plain_room, _, plain = self.record(path, "record-no-things")
        self.assertNotIn("things", plain)
        self.assertEqual(publish.output_files(plain_room), publish.output_files(room)[:-6])
        self.assertEqual({k: v for k, v in record.items() if k not in ("things", "files", "configSha256")},
                         {k: v for k, v in plain.items() if k not in ("files", "configSha256")})
        self.assertEqual(publish.record_faults(plain), [])

    def test_record_faults_refuse_a_spoiled_things_block(self):
        import copy
        from roombuild import publish
        _, _, good = self.record(SALOON, "record-thing-faults")
        good = json.loads(json.dumps(good))
        self.assertEqual(publish.record_faults(good), [])

        def first(key, value):
            return lambda r: r["things"][0].__setitem__(key, value)

        cases = [
            # shapes
            (lambda r: r.__setitem__("things", None), "things is None, not a list (the things step has not run)"),
            (lambda r: r.__setitem__("things", {}), "things is {}, not a list"),
            (lambda r: r["things"].__setitem__(0, "piano"), "things[0] is 'piano', not an object"),
            (first("id", "Grand Piano"), "things[0].id is 'Grand Piano'; it must be lower-case words joined by '-'"),
            (first("name", ""), "thing 'piano': name is ''; it must be a string that is not empty"),
            (first("mesh", "proj/thing-piano.bin"), "thing 'piano': mesh 'proj/thing-piano.bin' is not a plain file name"),
            (first("picture", None), "thing 'piano': picture None is not a plain file name"),
            (first("vertices", 2), "thing 'piano': vertices is 2; it must be a whole number from 3"),
            (first("triangles", 1.5), "thing 'piano': triangles is 1.5; it must be a whole number from 1"),
            (first("bounds", dict(min=[0, 0], max=[1, 1, 1])), "thing 'piano': bounds is {'min': [0, 0], 'max': [1, 1, 1]}; it must be min and max"),
            (lambda r: r["things"][0]["bounds"]["min"].__setitem__(1, 9.0), "has a min above its max"),
            (first("source", "model"), "thing 'piano': source is 'model'; it must be 'scan-mesh'"),
            (first("repair", "mirrored"), "thing 'piano': repair is 'mirrored', not an object"),
            (lambda r: r["things"][0].pop("repair"), "thing 'piano': repair is None, not an object"),
            # against the rest of the record
            (lambda r: r["things"][1].__setitem__("id", "piano"), "things: id 'piano' is used twice"),
            (lambda r: r["files"].pop("thing-piano.webp"), "thing 'piano': picture names 'thing-piano.webp', which is missing from files (not built?)"),
            (lambda r: r["things"][1].__setitem__("mesh", "thing-piano.bin"), "thing 'counter': mesh names 'thing-piano.bin', which another part of the record names too"),
            (first("picture", "floor-1463.webp"), "thing 'piano': picture names 'floor-1463.webp', which another part of the record names too"),
            (lambda r: r["things"][0].__setitem__("triangles", r["things"][0]["triangles"] + 1), "triangles make a file of"),
            (lambda r: r["files"]["thing-piano.bin"].__setitem__("bytes", 16), "'thing-piano.bin' is 16 bytes, but 8 corners and 10 triangles make a file of 236"),
            (lambda r: r["things"][0]["bounds"]["max"].__setitem__(0, 7.0), "along x, outside the room (-6.096 m to 6.095 m)"),
            (lambda r: r["things"][0]["bounds"]["max"].__setitem__(1, 6.0), "along y, outside the room (0.0 m to 5.515 m)"),
            (lambda r: r["things"][0]["bounds"]["min"].__setitem__(2, -4.0), "along z, outside the room (-3.734 m to 3.739 m)"),
        ]
        for change, want in cases:
            record = copy.deepcopy(good)
            change(record)
            faults = publish.record_faults(record)
            self.assertTrue(any(want in fault for fault in faults), f"{want!r} not among {faults}")
        # an empty list is a block that holds nothing, and is no fault
        empty = copy.deepcopy(good)
        empty["things"] = []
        self.assertEqual(publish.record_faults(empty), [])

    def test_publishing_refuses_things_that_are_not_the_steps_own(self):
        """The record's block is the things step's report, so a publish first holds the files to it: a file changed
        since the step ran, a config whose entry changed, or no report at all stops it, with nothing copied."""
        from roombuild import publish
        dest = os.path.join(T0, "published-things")

        def refused(room, work):
            shutil.rmtree(dest, ignore_errors=True)
            with self.assertRaises(SystemExit) as caught:
                self.inside(work, lambda: publish.publish(room, dest))
            self.assertFalse(os.path.exists(dest), "a refused publish copied files")
            return str(caught.exception)

        room, work = self.staged(SALOON, "publish-things-changed")
        with open(os.path.join(work, "proj", "thing-counter.bin"), "ab") as f:
            f.write(b"\0\0\0\0")
        said = refused(room, work)
        self.assertIn("thing counter: proj/thing-counter.bin is not the file the things step wrote: run that step again", said)
        self.assertIn("survey.json: thing 'counter': 'thing-counter.bin' is", said)          # and the record no longer fits the file

        _, work = self.staged(SALOON, "publish-things-moved")
        path, _ = variant(SALOON, "saloon-things-moved.room.json", lambda r: r["things"][0].__setitem__("leastArea", 0.08))
        self.assertIn("thing piano: proj/things.json holds it as cut for another version of its config entry (a box, a repair or a note changed since the things step ran): run the things step again", refused(Room(path, work), work))

        room, work = self.staged(SALOON, "publish-things-unbuilt")
        os.remove(os.path.join(work, "proj", "things.json"))
        said = refused(room, work)
        self.assertIn("things: proj/things.json is missing (the things step has not run)", said)
        self.assertIn("survey.json: things is None, not a list (the things step has not run)", said)

        # the room moved under the things: the same boxes would now hold another part of the scan
        _, work = self.staged(SALOON, "publish-things-frame")
        for name, change in (("floor", lambda r: r["transform"].__setitem__("floorZ", r["transform"]["floorZ"] + 0.05)),
                             ("centre", lambda r: r["transform"]["centre"].__setitem__(0, r["transform"]["centre"][0] + 0.1))):
            path, _ = variant(SALOON, f"saloon-things-frame-{name}.room.json", change)
            said = refused(Room(path, work), work)
            self.assertIn("thing piano: proj/things.json holds it as cut in another frame (the room's transform or one of its walls changed since the things step ran): run the things step again", said)
            self.assertIn("thing counter: proj/things.json holds it as cut in another frame", said)
        # ... and a note on the transform is not a move
        path, _ = variant(SALOON, "saloon-things-frame-note.room.json", lambda r: r["transform"].__setitem__("note", "said another way"))
        self.assertEqual(self.inside(work, lambda: publish.things_problems(Room(path, work))), [])
        # A wall moved under a thing with the transform as it was: the front wall's own corner (where its u is 0) 5 cm
        # off. The counter and the loudspeaker were cut before that wall and are refused; the piano's two walls are where they were.
        def front_moved(r):
            segments, vertices = r["walls"]["segments"], r["walls"]["vertices"]
            corner = vertices[([s["id"] for s in segments].index("front") + 1) % len(vertices)]
            corner[0], corner[1] = corner[0] + 0.05, corner[1] + 0.05
        path, _ = variant(SALOON, "saloon-things-frame-wall.room.json", front_moved)
        self.assertEqual(self.inside(work, lambda: publish.things_problems(Room(path, work))),
                         [f"thing {name}: proj/things.json holds it as cut in another frame (the room's transform or one of its walls "
                          "changed since the things step ran): run the things step again" for name in ("counter", "loudspeaker")])

        # a report an older step wrote, or one with a file's facts missing, is refused in words and not by a traceback
        room, work = self.staged(SALOON, "publish-things-cut-short")
        with open(os.path.join(work, "proj", "things.json"), encoding="utf-8") as f:
            whole = f.read()
        good = json.loads(whole)
        without_frame = dict(things=[{key: value for key, value in entry.items() if key != "frame"} for entry in good["things"]])
        no_files = dict(things=[dict(entry, files={}) for entry in good["things"]])
        one_file = dict(things=[dict(entry, files={entry["mesh"]: entry["files"][entry["mesh"]]}) for entry in good["things"]])
        no_name = dict(things=[dict(entry, mesh=None) for entry in good["things"]])
        other_name = dict(things=[dict(entry, picture="walls-4096.webp") for entry in good["things"]])
        for spoiled in (dict(things=[dict(id="piano", name="Grand piano")]), dict(things="none"), ["piano"], without_frame, no_files, one_file,
                        no_name, other_name):
            with open(os.path.join(work, "proj", "things.json"), "w", encoding="utf-8") as f:
                json.dump(spoiled, f)
            self.assertIn("things: proj/things.json is not a report of the things step as it now is: run that step again", refused(room, work))
        # and so is a file that is no JSON at all: one cut short half way (a write that was stopped), an empty one, one that is not text
        for spoiled in (whole[:len(whole) // 2].encode(), b"", b"\xff\xfe\x00"):
            with open(os.path.join(work, "proj", "things.json"), "wb") as f:
                f.write(spoiled)
            self.assertIn("things: proj/things.json is not a report of the things step as it now is: run that step again", refused(room, work))
            self.assertIsNone(self.inside(work, publish.things_report))
        # the whole report again, and nothing stands in the way
        with open(os.path.join(work, "proj", "things.json"), "w", encoding="utf-8", newline="\n") as f:
            f.write(whole)
        self.assertEqual(self.inside(work, lambda: publish.things_problems(room)), [])

    def test_walls_follow_the_outline_and_images_their_sizes(self):
        """A reader pairs walls with outline segments by position, so the record's walls are in
        outline order whatever order the atlas was written in; and each photograph's sizes are
        listed largest first whatever order the config gives them in."""
        from roombuild import publish
        room, _, record = self.record(GH, "record-gh")
        self.assertEqual([w["id"] for w in record["walls"]], ["window", "fireplace", "door", "end"])
        self.assertEqual(record["atlas"]["writeOrder"], ["window", "door", "end", "fireplace"])
        self.assertEqual(publish.record_faults(record), [])
        path, _ = variant(SALOON, "saloon-sizes.room.json", lambda r: [r["survey"]["outputs"][k].reverse() for k in ("walls", "ceiling", "floor")])
        _, _, record = self.record(path, "record-sizes")
        self.assertEqual(record["atlas"]["files"], ["walls-4096.webp", "walls-2048.webp"])
        self.assertEqual(record["floor"]["files"], ["floor-1463.webp", "floor-732.webp"])
        self.assertEqual(publish.record_faults(record), [])

    def test_record_faults_are_the_readers_refusals(self):
        import copy
        from roombuild import publish
        _, _, good = self.record(SALOON, "record-faults")
        self.assertEqual(publish.record_faults(good), [])

        def faults(change):
            record = copy.deepcopy(good)
            change(record)
            return " | ".join(publish.record_faults(record))

        self.assertIn("schemaVersion", faults(lambda r: r.__setitem__("schemaVersion", 1)))
        self.assertIn("revision", faults(lambda r: r.__setitem__("revision", 0)))
        self.assertIn("revision", faults(lambda r: r.__setitem__("revision", None)))
        self.assertIn("venue", faults(lambda r: r["room"].__setitem__("venue", "Trades Hall")))
        self.assertIn("clockwise", faults(lambda r: r["room"]["outline"].reverse()))
        self.assertIn("not a plain file name", faults(lambda r: r["files"].__setitem__("detail/index.json", dict(bytes=1, sha256="0" * 64))))
        self.assertIn("missing from files", faults(lambda r: r["files"].pop("floor-732.webp")))
        self.assertIn("missing from files", faults(lambda r: r["files"].pop("ceiling-relief.bin")))
        self.assertIn("largest image first", faults(lambda r: r["atlas"]["files"].reverse()))
        self.assertIn("names no atlas image", faults(lambda r: r["atlas"].__setitem__("files", [])))
        self.assertIn("overlaps", faults(lambda r: r["walls"][1].__setitem__("atlas", list(r["walls"][0]["atlas"]))))
        self.assertIn("leaves the", faults(lambda r: r["walls"][5]["atlas"].__setitem__(0, 4000)))
        self.assertIn("wider than", faults(lambda r: r["walls"][0]["atlas"].__setitem__(2, 1401)))
        self.assertIn("atlas.row", faults(lambda r: r["atlas"].__setitem__("ppm", 100.0)))
        self.assertIn("outline segment 0", faults(lambda r: r["walls"].reverse()))
        self.assertIn("for an outline of 12", faults(lambda r: r["walls"].pop()))
        self.assertIn("relief.order", faults(lambda r: r["relief"]["order"].pop()))
        self.assertIn("used twice", faults(lambda r: r["walls"][1].__setitem__("reliefId", "front")))
        self.assertIn("kind", faults(lambda r: r["walls"][0].__setitem__("kind", "glass")))
        self.assertIn("orientation", faults(lambda r: r["floor"].__setitem__("orientation", "rows from planner -z")))
        self.assertIn("does not increase", faults(lambda r: r["floor"]["extent"]["x"].reverse()))
        # A vertex past any room is a fault like any other and never a traceback: Python's `**` raises on a
        # float that overflows, where the reader's Math.hypot gives a number and refuses the record.
        for far in (1e160, 1e200):
            self.assertIn("outline segment", faults(lambda r, far=far: r["room"]["outline"][0].__setitem__(0, far)), far)

    def test_record_faults_refuse_what_the_readers_shapes_refuse(self):
        """The reader's Zod shapes, value by value: a whole-string match (JavaScript's `$` is the
        string's end and its `\\d` is ASCII; Python's `$` also matches before a final newline and its
        `\\d` takes any script's digits), a date that is on the calendar, a string that is a string, a
        number that is a finite number and not a bool (True is an int in Python), whole texels from 0
        and positive integers from 1. Each change is refused for its own reason, alone."""
        import copy
        from roombuild import publish
        _, _, good = self.record(SALOON, "record-shapes")
        self.assertEqual(publish.record_faults(good), [])

        def faults(change):
            record = copy.deepcopy(good)
            change(record)
            return publish.record_faults(json.loads(json.dumps(record)))

        def relief_id(value):
            return lambda r: r["walls"][0].__setitem__("reliefId", value)

        def order_entry(value):
            return lambda r: r["relief"]["order"].__setitem__(0, value)

        strip = good["walls"][0]["atlas"]
        cases = (
            # captured: z.iso.date()
            ("captured month 13", lambda r: r.__setitem__("captured", "2026-13-45"), "captured"),
            ("captured 30 February", lambda r: r.__setitem__("captured", "2026-02-30"), "captured"),
            ("captured day and month swapped", lambda r: r.__setitem__("captured", "2026-18-11"), "captured"),
            ("captured with a final newline", lambda r: r.__setitem__("captured", "2026-07-11\n"), "captured"),
            ("captured in fullwidth digits", lambda r: r.__setitem__("captured", "２０２６-07-11"), "captured"),
            ("captured a number", lambda r: r.__setitem__("captured", 20260711), "captured"),
            # slugs, names and ids
            ("slug with a final newline", lambda r: r.__setitem__("slug", "saloon\n"), "slug"),
            ("slug a number", lambda r: r.__setitem__("slug", 5), "slug"),
            ("venue with a final newline", lambda r: r["room"].__setitem__("venue", "trades-hall\n"), "room.venue"),
            ("room name a number", lambda r: r["room"].__setitem__("name", 5), "room.name"),
            ("room name empty", lambda r: r["room"].__setitem__("name", ""), "room.name"),
            ("relief id with a final newline", relief_id(good["walls"][0]["reliefId"] + "\n"), "relief id"),
            ("relief id in fullwidth letters", relief_id("ｆｒｏｎｔ"), "relief id"),
            ("relief order entry with a final newline", order_entry(good["relief"]["order"][0] + "\n"), "relief.order[0]"),
            ("wall id empty", lambda r: r["walls"][0].__setitem__("id", ""), "walls[0].id"),
            ("ceiling relief id with a space", lambda r: r["ceiling"]["relief"].__setitem__("id", "ceil ing"), "ceiling.relief.id"),
            ("ceiling relief id of 13 characters", lambda r: r["ceiling"]["relief"].__setitem__("id", "ceiling-relie"), "ceiling.relief.id"),
            ("file name with a final newline", lambda r: r["files"].__setitem__("walls-4096.webp\n", r["files"]["walls-4096.webp"]), "not a plain file name"),
            ("SHA-256 with a final newline", lambda r: r["files"]["walls-4096.webp"].__setitem__("sha256", r["files"]["walls-4096.webp"]["sha256"] + "\n"), "SHA-256"),
            ("SHA-256 in capitals", lambda r: r["files"]["walls-4096.webp"].__setitem__("sha256", r["files"]["walls-4096.webp"]["sha256"].upper()), "SHA-256"),
            # numbers: finite, not a bool
            ("ceiling height true", lambda r: r["room"].__setitem__("ceilingHeight", True), "room.ceilingHeight"),
            ("ceiling height a string", lambda r: r["room"].__setitem__("ceilingHeight", "5.515"), "room.ceilingHeight"),
            ("ceiling height infinite", lambda r: r["room"].__setitem__("ceilingHeight", float("inf")), "room.ceilingHeight"),
            ("wall height true", lambda r: r["walls"][0].__setitem__("height", True), "height"),
            ("wall length a string", lambda r: r["walls"][0].__setitem__("length", str(r["walls"][0]["length"])), "length"),
            ("wall length 0", lambda r: r["walls"][0].__setitem__("length", 0), "length"),
            ("atlas ppm true", lambda r: r["atlas"].__setitem__("ppm", True), "atlas.ppm"),
            ("atlas vRange decreasing", lambda r: r["atlas"]["vRange"].reverse(), "atlas.vRange"),
            ("ceiling relief reference a string", lambda r: r["ceiling"]["relief"].__setitem__("reference", "5.515"), "ceiling.relief.reference"),
            ("ceiling relief heightRange decreasing", lambda r: r["ceiling"]["relief"]["heightRange"].reverse(), "ceiling.relief.heightRange"),
            ("an outline vertex a string", lambda r: r["room"]["outline"][0].__setitem__(0, "6.095"), "room.outline"),
            ("an outline vertex of three numbers", lambda r: r["room"]["outline"][0].append(0.0), "room.outline"),
            ("an outline segment of no length", lambda r: r["room"]["outline"].insert(1, list(r["room"]["outline"][1])), "no length"),
            ("extent of one number", lambda r: r["floor"]["extent"].__setitem__("x", [0.0]), "floor.extent"),
            # integers: texels from 0, sizes and counts from 1
            ("strip x of -1", lambda r: r["walls"][0]["atlas"].__setitem__(0, -1), "walls[0].atlas"),
            ("strip x and a half", lambda r: r["walls"][0]["atlas"].__setitem__(0, strip[0] + 0.5), "walls[0].atlas"),
            ("strip y true", lambda r: r["walls"][0]["atlas"].__setitem__(1, True), "walls[0].atlas"),
            ("strip width 0", lambda r: r["walls"][0]["atlas"].__setitem__(2, 0), "walls[0].atlas"),
            ("strip of three numbers", lambda r: r["walls"][0]["atlas"].pop(), "walls[0].atlas"),
            ("atlas size fractional", lambda r: r["atlas"]["size"].__setitem__(0, r["atlas"]["size"][0] + 0.5), "atlas.size"),
            ("atlas row 0", lambda r: r["atlas"].__setitem__("row", 0), "atlas.row"),
            ("revision true", lambda r: r.__setitem__("revision", True), "revision"),
            ("file bytes negative", lambda r: r["files"]["walls-4096.webp"].__setitem__("bytes", -1), "bytes"),
            ("file bytes fractional", lambda r: r["files"]["walls-4096.webp"].__setitem__("bytes", 1.5), "bytes"),
            ("file bytes past 2^53", lambda r: r["files"]["walls-4096.webp"].__setitem__("bytes", 2 ** 53), "bytes"),
        )
        for label, change, want in cases:
            with self.subTest(label):
                found = faults(change)
                self.assertEqual(len(found), 1, found)
                self.assertIn(want, found[0])
        # A whole number written with a point is the integer JSON.parse reads it as, so the reader takes it.
        self.assertEqual(faults(lambda r: r.__setitem__("revision", 1.0)), [])
        self.assertEqual(faults(lambda r: r["walls"][0]["atlas"].__setitem__(1, float(strip[1]))), [])
        # A record that is not an object is refused as that, not by a traceback.
        self.assertIn("not a JSON object", " | ".join(publish.record_faults([good])))

    def test_every_rooms_record_is_what_the_reader_takes(self):
        """The four configured rooms' records, built over stand-in files, are fault-free (the Grand
        Hall publishes none, but its record is still written to build/ and must stay readable)."""
        from roombuild import publish
        for name in ("grand-hall", "saloon", "reception-room", "robert-adam-room"):
            _, _, record = self.record(os.path.join(ROOMS, f"{name}.room.json"), f"record-room-{name}")
            self.assertEqual(publish.record_faults(json.loads(json.dumps(record))), [], name)

    def test_record_faults_hold_the_photographs_and_heights_to_the_room(self):
        """The reader's later refusals (its SR1 and SR3): an overhead photograph covers the outline, a
        wall stands no higher than the atlas's strips, and a ceiling drawn flat meets the walls' tops."""
        import copy
        from roombuild import publish
        _, _, good = self.record(SALOON, "record-reach")
        self.assertEqual(publish.record_faults(good), [])

        def faults(change):
            record = copy.deepcopy(good)
            change(record)
            return " | ".join(publish.record_faults(record))

        def extent(part, axis, low, high):
            return lambda r: r[part]["extent"].__setitem__(axis, [low, high])

        xs, zs = [p[0] for p in good["room"]["outline"]], [p[1] for p in good["room"]["outline"]]
        # The floor's photograph is laid in whole texels of 1/120 m, so a true extent can stop up to
        # 4.17 mm short of the outline's box: 5 mm is allowed, and no more.
        self.assertEqual(faults(extent("floor", "z", min(zs) + 0.004, max(zs) - 0.004)), "")
        self.assertIn("floor.extent.z", faults(extent("floor", "z", min(zs) + 0.006, max(zs))))
        self.assertIn("floor.extent.x", faults(extent("floor", "x", min(xs), max(xs) - 0.006)))
        # A floor photograph cropped to the room's main rectangle, its bays left off.
        cropped = faults(extent("floor", "z", min(zs) + 0.24, max(zs) - 0.225))
        self.assertIn("floor.extent.z", cropped)
        self.assertIn("outline runs from", cropped)
        self.assertEqual(faults(extent("floor", "x", min(xs) - 1.0, max(xs) + 1.0)), "")        # larger is no fault
        self.assertIn("ceiling.extent.x", faults(extent("ceiling", "x", min(xs) + 0.006, max(xs))))
        self.assertEqual(faults(extent("ceiling", "x", min(xs) + 0.004, max(xs))), "")
        # An extent that does not increase has its own fault, and only that one.
        self.assertEqual(faults(lambda r: r["floor"]["extent"]["z"].reverse()).count("floor.extent"), 1)

        top = good["atlas"]["vRange"][1]
        self.assertEqual(faults(lambda r: r["walls"][0].__setitem__("height", top + 0.004)), "")
        taller = faults(lambda r: r["walls"][0].__setitem__("height", top + 0.006))
        self.assertIn(f"wall {good['walls'][0]['id']!r}", taller)
        self.assertIn("vRange", taller)

        def flat(height):
            def change(r):
                r["ceiling"].pop("relief")
                r["room"]["ceilingHeight"] = height
            return change

        tallest = max(w["height"] for w in good["walls"])
        self.assertEqual(faults(flat(tallest + 0.004)), "")
        self.assertIn("room.ceilingHeight", faults(flat(tallest + 0.006)))
        self.assertIn("room.ceilingHeight", faults(flat(tallest - 0.3)))
        # With a relief the ceiling is drawn from its measured heights, and the room's height is only its reference.
        self.assertEqual(faults(lambda r: r["room"].__setitem__("ceilingHeight", tallest - 0.3)), "")

    @staticmethod
    def machine_paths(record):
        """Every string key or value anywhere in a record that is a path on some machine: a drive
        letter and a slash or backslash (at its start or inside it), a UNC start, or a leading '/' and
        a name (the shapes the fault looks for, written out again so the test does not trust the
        fault's own pattern)."""
        found = []

        def walk(node, where):
            if isinstance(node, dict):
                for key, value in node.items():
                    walk(key, where + [f"key {key!r}"])
                    walk(value, where + [str(key)])
            elif isinstance(node, list):
                for i, value in enumerate(node):
                    walk(value, where + [str(i)])
            elif isinstance(node, str) and (re.search(r"(?:^|[^A-Za-z])[A-Za-z]:[/\\]", node) or node.startswith("\\\\") or re.match(r"^/[^\s/]", node)):
                found.append((".".join(where), node))
        walk(record, [])
        return found

    def test_the_record_names_each_linked_input_by_its_relative_name_and_how(self):
        """linked.json (local provenance, read by prove-build-identity.py) keeps the source tree's
        absolute path; the published record must not: it says which inputs were linked, and how."""
        elsewhere = "X:/elsewhere/tree"
        linked = {
            "data/manifest.json": dict(source=elsewhere, how="hard link"),
            "data/mesh/tex/000.webp": dict(source=elsewhere, how="copy", sha256="ab" * 32),
            "data/depth1024/scan_000.f32": dict(source="\\\\host\\share\\tree", how="hard link"),
        }
        room, work = self.staged(SALOON, "record-linked")
        path = os.path.join(work, "build", "linked.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(linked, f, indent=1)
        with open(path, "rb") as f:
            before = f.read()
        from roombuild import publish
        record = self.inside(work, lambda: publish.survey_record(room))
        self.assertEqual(record["linkedInputs"], {
            "data/manifest.json": dict(how="hard link"),
            "data/mesh/tex/000.webp": dict(how="copy", sha256="ab" * 32),
            "data/depth1024/scan_000.f32": dict(how="hard link"),
        })
        self.assertEqual(self.machine_paths(record), [])
        self.assertEqual(publish.record_faults(record), [])
        # The work tree's own record is untouched, so the prover still reads each source.
        with open(path, "rb") as f:
            self.assertEqual(f.read(), before)
        self.assertEqual(json.loads(before)["data/manifest.json"]["source"], elsewhere)
        # A work directory that linked nothing has no linked.json: no entries.
        os.remove(path)
        self.assertEqual(self.inside(work, lambda: publish.survey_record(room))["linkedInputs"], {})

    def test_a_record_with_a_machine_path_anywhere_is_a_fault_naming_where(self):
        import copy
        from roombuild import publish
        _, _, good = self.record(SALOON, "record-paths")
        good["linkedInputs"] = {"data/manifest.json": dict(how="hard link")}
        self.assertEqual(publish.record_faults(good), [])

        def faults(change):
            record = copy.deepcopy(good)
            change(record)
            return publish.record_faults(record)

        planted = faults(lambda r: r["linkedInputs"]["data/manifest.json"].__setitem__("source", "X:/elsewhere/tree"))
        self.assertEqual(len(planted), 1, planted)
        self.assertIn("linkedInputs", planted[0])
        self.assertIn("data/manifest.json", planted[0])
        self.assertIn("source", planted[0])
        self.assertIn("absolute path", planted[0])
        # Every shape: drive letter with either slash (either case), UNC, a leading slash and a name,
        # in a list, in a nested object, and as a key.
        for value in ("X:\\elsewhere\\tree", "x:/elsewhere", "\\\\host\\share", "/srv/elsewhere/tree", "/tmp"):
            found = faults(lambda r: r["tools"].__setitem__("where", value))
            self.assertEqual(len(found), 1, (value, found))
            self.assertIn("tools.where", found[0])
        self.assertIn("relief.order[", " | ".join(faults(lambda r: r["relief"]["order"].append("X:/elsewhere"))))
        self.assertIn("openings", " | ".join(faults(lambda r: r["openings"].append(dict(id="a", deep=["/srv/a"])))))
        self.assertIn("linkedInputs", " | ".join(faults(lambda r: r["linkedInputs"].__setitem__("X:/elsewhere/tree/a", dict(how="copy")))))
        # A drive path inside a longer string is one too: a note, a command line, a file URL.
        for value in ("linked from X:/elsewhere/tree", "python X:\\elsewhere\\build.py --out y", "file:///X:/elsewhere/a.json",
                      "(x:/elsewhere)", "two: X:/elsewhere and Y:/other"):
            found = faults(lambda r: r["tools"].__setitem__("where", value))
            self.assertEqual(len(found), 1, (value, found))
            self.assertIn("tools.where", found[0])
            self.assertIn("absolute path", found[0])
        # Ordinary values are not machine paths: URLs (alone or in a sentence), relative names, text
        # that merely contains a slash or a colon, a lone slash, and a leading slash before a space.
        for value in ("https://example.org/a/b", "http://localhost:3000/x", "detail/index.json", "data/mesh/tex/000.webp",
                      "a:b", "AB:/x", "255 - 127 * glass", "u = planner x, v = planner z, y = reference - depth", "/", "/ 2", "", "scheme:rest",
                      "see https://example.org/a and http://localhost:3000/b", "at 1:/2 scale", "rows 3:\\4"):
            found = faults(lambda r: r["tools"].__setitem__("where", value))
            self.assertEqual(found, [], (value, found))

    def test_publishing_refuses_a_machine_path_in_the_record_and_copies_nothing(self):
        from roombuild import publish
        path, _ = variant(SALOON, "saloon-path.room.json", lambda r: r.__setitem__("name", "X:/elsewhere/tree"))
        room, work = self.staged(path, "publish-path")
        dest = os.path.join(T0, "published-path")
        shutil.rmtree(dest, ignore_errors=True)
        with self.assertRaises(SystemExit) as refused:
            self.inside(work, lambda: publish.publish(room, dest))
        self.assertIn("survey.json:", str(refused.exception))
        self.assertIn("room.name", str(refused.exception))
        self.assertIn("absolute path", str(refused.exception))
        self.assertFalse(os.path.exists(dest))

    def test_an_open_segment_is_recorded_and_named_as_unreadable(self):
        """An open segment has no elevation: the record keeps its place in the outline with no strip
        and no relief id, and says the reader cannot take it (the reader wants both for every segment)."""
        from roombuild import publish
        path, _ = variant(SALOON, "saloon-open.room.json", lambda r: r["walls"]["segments"][2].__setitem__("kind", "open"))
        _, _, record = self.record(path, "record-open")
        self.assertEqual(len(record["walls"]), 12)
        self.assertEqual((record["walls"][2]["kind"], record["walls"][2]["atlas"], record["walls"][2]["reliefId"]), ("open", None, None))
        self.assertNotIn("win-f-ret", record["relief"]["order"])
        faults = publish.record_faults(record)
        self.assertEqual(len(faults), 1, faults)
        self.assertIn("'window-front-return' has no strip in the atlas and no relief", faults[0])

    def test_publishing_copies_the_record_only_for_a_room_that_names_one(self):
        """The Saloon's folder gets survey.json, byte for byte the build's; the Grand Hall's gets its
        nine files and its detail folder and no record, as build.sh leaves it. A record the reader
        would refuse stops the Saloon publishing, with nothing copied."""
        from roombuild import publish
        room, work = self.staged(SALOON, "publish-saloon")
        dest = os.path.join(T0, "published-saloon")
        shutil.rmtree(dest, ignore_errors=True)
        self.inside(work, lambda: publish.publish(room, dest))
        with open(os.path.join(dest, "survey.json"), "rb") as a, open(os.path.join(work, "build", "survey.json"), "rb") as b:
            published = a.read()
            self.assertEqual(published, b.read())
        self.assertNotIn(b"\r", published)
        self.assertEqual(publish.record_faults(json.loads(published)), [])
        self.assertEqual(sorted(os.listdir(dest)), sorted(publish.output_files(room) + ["detail", "survey.json"]))

        room, work = self.staged(GH, "publish-gh-record")
        dest = os.path.join(T0, "published-gh")
        shutil.rmtree(dest, ignore_errors=True)
        self.inside(work, lambda: publish.publish(room, dest))
        self.assertEqual(sorted(os.listdir(dest)), sorted(publish.output_files(room) + ["detail"]))
        self.assertEqual(len(publish.output_files(room)), 9)
        self.assertTrue(os.path.exists(os.path.join(work, "build", "survey.json")))

        path, _ = variant(SALOON, "saloon-revision.room.json", lambda r: r["survey"]["publish"].__setitem__("revision", 0))
        room, work = self.staged(path, "publish-refused")
        dest = os.path.join(T0, "published-refused")
        shutil.rmtree(dest, ignore_errors=True)
        with self.assertRaises(SystemExit) as refused:
            self.inside(work, lambda: publish.publish(room, dest))
        self.assertIn("survey.json: revision is 0", str(refused.exception))
        self.assertFalse(os.path.exists(dest))


READER = os.environ.get("SURVEYED_ROOMS_READER") or os.path.join(
    os.path.dirname(os.path.dirname(ROOMS)), "packages", "web", "src", "components", "surveyed-room", "survey-record.ts")
TOLERANCES = ("WALL_LENGTH_TOLERANCE", "ATLAS_ROW_TOLERANCE", "OVERHEAD_EXTENT_TOLERANCE", "HEIGHT_TOLERANCE")


def reader_tolerances(text):
    """{name: value} of each of TOLERANCES that the reader's source exports as a plain number, on the one line of
    the file that assigns the name. A name assigned on two lines is not taken, whatever the lines say and comments
    included: this reads text, not TypeScript, and cannot tell an old value parked in a comment from the export
    below it. Nor is a name whose one assigning line is not the plain export from its first column (a type
    annotation, a doc comment before it on the line, a second name declared with it, an indent)."""
    found = {}
    for name in TOLERANCES:
        assigns = re.compile(rf"(?<![\w$]){name}(?![\w$])[ \t]*(?::[^=]*)?=(?![=>])")      # NAME = or NAME: type =, never == or =>
        assigned = [line for line in text.splitlines() if assigns.search(line)]
        m = re.match(rf"export const {name} = ([0-9]+(?:\.[0-9]+)?(?:e-?[0-9]+)?);", assigned[0]) if len(assigned) == 1 else None
        if m:
            found[name] = float(m.group(1))
    return found


class ReaderTolerances(unittest.TestCase):
    """publish.py copies the web reader's tolerances (survey-record.ts), and no compiler ties the two
    languages together: the reader must export each one as a plain number, and each must be publish's,
    or records that one side takes the other refuses. Nothing here skips: a reader that is not
    there, or that no longer exports one of them (a rename, a dropped rule, a value written as a
    sum), or that assigns one on two lines, fails, because the reader lives in this tree. CI's Survey
    tools job runs when the reader changes as well as when the tools do, so a drift that starts on
    either side is seen. SURVEYED_ROOMS_READER names another copy of the reader to compare with.

    Only these four are tied. publish.py's other copies of the reader's rules (the schema version;
    the patterns for a file's name, a slug and a hash; the twelve bytes of a relief's id, which is
    relief-container.ts's) are compared by no test here: a change to one of them in the reader alone
    shows only when a record the tools wrote is read by the web's own parser."""

    def test_publish_holds_the_readers_tolerances(self):
        from roombuild import publish
        self.assertTrue(os.path.exists(READER), f"no reader at {READER}")
        with open(READER, encoding="utf-8") as f:
            text = f.read()
        found = reader_tolerances(text)
        absent = [name for name in TOLERANCES if name not in found]
        self.assertEqual(absent, [], "the reader must export each of these as `export const NAME = number;` from the first column "
                                     "of one line, and assign the name on no other line, not even in a comment "
                                     "(publish.py holds a copy of each: change the two together)")
        for name, value in found.items():
            self.assertEqual(getattr(publish, name), value, name)

    def test_a_name_assigned_on_two_lines_is_not_taken(self):
        real = "export const HEIGHT_TOLERANCE = 0.005;"
        plain = "".join(f"export const {name} = 0.005;\n" for name in TOLERANCES)
        every = dict.fromkeys(TOLERANCES, 0.005)
        others = {name: 0.005 for name in TOLERANCES if name != "HEIGHT_TOLERANCE"}
        self.assertEqual(reader_tolerances(plain), every)
        self.assertEqual(reader_tolerances(plain.replace("\n", "\r\n")), every)       # as Windows may check the file out
        self.assertEqual(reader_tolerances(plain.replace(real, real + " // metres")), every)
        # Found in review: the old value parked in a block comment above the real export, which now says 50 mm.
        # TypeScript compiles the second line; the first matching line used to be taken, and the drift went unseen.
        parked = f"/*\n{real}\n*/\n"
        self.assertEqual(reader_tolerances(parked + plain.replace(real, "export const HEIGHT_TOLERANCE = 0.05;")), others)
        # The same where the real export is written in a way the plain pattern does not see, so that the parked copy
        # was the one match and the wrong one; and each of those alone is not taken either, not being the plain form.
        for drifted in ("export const HEIGHT_TOLERANCE = 5 / 100;", "/** metres */ export const HEIGHT_TOLERANCE = 0.05;",
                        "export const A = 1, HEIGHT_TOLERANCE = 0.05;", "  export const HEIGHT_TOLERANCE = 0.05;",
                        "export const HEIGHT_TOLERANCE: number = 0.05;"):
            self.assertEqual(reader_tolerances(parked + plain.replace(real, drifted)), others, drifted)
            self.assertEqual(reader_tolerances(plain.replace(real, drifted)), others, drifted)
        self.assertEqual(reader_tolerances(plain + "  const HEIGHT_TOLERANCE = 0.05;\n"), others)   # or shadowed in a block
        # A comment that quotes the assignment is a second line too: text cannot tell which one TypeScript compiles.
        self.assertEqual(reader_tolerances("// export const HEIGHT_TOLERANCE = 0.05;\n" + plain), others)
        self.assertEqual(reader_tolerances("/**\n * HEIGHT_TOLERANCE = 0.05 until the floor is laid again\n */\n" + plain), others)
        # A line that only uses the name assigns nothing, and a longer name that holds it is another name.
        used = ("if (gap > HEIGHT_TOLERANCE) fail();\nconst ok = gap <= HEIGHT_TOLERANCE;\nconst same = HEIGHT_TOLERANCE === 0.005;\n"
                "const check = (HEIGHT_TOLERANCE) => 1;\nexport const HEIGHT_TOLERANCE_MM = 5;\nexport const $HEIGHT_TOLERANCE = 5;\n"
                "// within HEIGHT_TOLERANCE of the tallest wall\n")
        self.assertEqual(reader_tolerances(used + plain), every)


class OneBlasThread(unittest.TestCase):
    """The labels' band threads each call BLAS, and BLAS threads of its own under them deadlocked: every
    entry point holds BLAS to one thread for that step, before numpy loads."""
    NAMES = ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS")

    @staticmethod
    def source(*parts):
        with open(os.path.join(ROOMS, *parts), encoding="utf-8") as f:
            return f.read()

    def test_the_step_runner_sets_it_for_labels_before_numpy_loads(self):
        path = os.path.join(ROOMS, "roombuild", "step.py")
        spec = importlib.util.spec_from_file_location("roombuild_step", path)
        step = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(step)
        env = {"OPENBLAS_NUM_THREADS": "4"}
        self.assertEqual(step.hold_blas("labels", env), {n: "1" for n in self.NAMES})
        self.assertEqual(env, {n: "1" for n in self.NAMES})
        env = {"OPENBLAS_NUM_THREADS": "4"}
        self.assertEqual(step.hold_blas("atlas", env), {})
        self.assertEqual(env, {"OPENBLAS_NUM_THREADS": "4"})
        src = self.source("roombuild", "step.py")
        self.assertLess(src.index("hold_blas(sys.argv[1])"), src.index("from roombuild import"))

    def test_the_old_script_its_build_and_its_test_runner_set_it_too(self):
        script = self.source("..", "grand-hall-survey", "label-views.py")
        self.assertLess(script.index("os.environ[_name] = '1'"), script.index("import numpy"))
        build_sh = self.source("..", "grand-hall-survey", "build.sh")
        self.assertIn('OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 python3 "$SURVEY/label-views.py"', build_sh)
        runner = self.source("tests", "run_old.py")
        self.assertLess(runner.index('os.environ[name] = "1"'), runner.index("import project"))


class SurveyScripts(unittest.TestCase):
    """The survey's scripts that a person runs by hand say what stopped them, and a trial on part of a wall leaves
    the build's labels alone. Every work folder here is made up, in T0."""
    SURVEY = os.path.join(os.path.dirname(ROOMS), "grand-hall-survey")
    PART_OF_A_WALL = "--region labels only part of a wall, and proj/ holds the build's own labels. Name another folder with --out."

    def test_a_trial_on_part_of_a_wall_does_not_write_over_the_builds_labels(self):
        work = os.path.join(T0, "label-trial")
        shutil.rmtree(work, ignore_errors=True)
        os.makedirs(os.path.join(work, "proj"))
        labels = os.path.join(work, "proj", "labels-end.npz")
        with open(labels, "wb") as f:
            f.write(b"the whole wall's labels, hours of work")

        def run(*args):
            r = py(os.path.join(self.SURVEY, "label-views.py"), "end", *args, cwd=work)
            with open(labels, "rb") as f:
                self.assertEqual(f.read(), b"the whole wall's labels, hours of work", args)
            self.assertEqual((os.listdir(work), os.listdir(os.path.dirname(labels))), (["proj"], ["labels-end.npz"]), args)
            return r
        trial = ("--region", "1", "2", "1", "2")
        for out in ((), ("--out", "proj/"), ("--out", "./proj"), ("--out", os.path.join(work, "proj"))):
            r = run(*trial, *out)
            self.assertEqual(r.returncode, 2, f"{out}: {r.stderr[-800:]}")
            # The error line itself: the usage above it names --out whatever the error is.
            self.assertEqual(r.stderr.splitlines()[-1], f"label-views.py: error: {self.PART_OF_A_WALL}", out)
        # Another folder for the trial, or the whole wall into proj/, is no such mistake: both get past the refusal, and
        # end only because this work folder holds nothing of the capture.
        for args in ((*trial, "--out", "trial"), ()):
            r = run(*args)
            self.assertEqual(r.returncode, 1, f"{args}: {r.stderr[-800:]}")
            self.assertNotIn(self.PART_OF_A_WALL, r.stdout + r.stderr, args)
            self.assertIn("FileNotFoundError", r.stderr, args)

    def test_the_skyline_script_names_the_line_it_cannot_find(self):
        spec = importlib.util.spec_from_file_location("gh_skyline", os.path.join(self.SURVEY, "skyline", "skyline.py"))
        skyline = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(skyline)
        os.makedirs(T0, exist_ok=True)
        for name, text, what, pattern in (
                ("no-length.ts", "export const HALL_WIDTH = 10.59;\n", "HALL_LENGTH", r"HALL_LENGTH = ([\d.]+)"),
                ("no-centre.ts", "export const HALL_LENGTH = 21.135;\n", "centre: [x, z] as const",
                 r"centre: \[([\d.]+), (-?[\d.]+)\] as const")):
            path = os.path.join(T0, name)
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)
            with self.assertRaises(SystemExit) as caught:
                skyline.read_openings(path)
            self.assertEqual(str(caught.exception), f"{path}: expected {what}, found no match for {pattern}")
        self.assertEqual(len(skyline.read_openings()), 5)       # the repository's own hall-spec.ts
        # And a made-up hall whose numbers can be checked by hand: the centre's x less the window's own place.
        made_up = os.path.join(T0, "made-up-hall.ts")
        with open(made_up, "w", encoding="utf-8") as f:
            f.write("export const HALL_LENGTH = 20;\ncentre: [3, -4] as const\n")
            for i in range(5):
                f.write(f'{{ id: "w-{i}", kind: "window", wall: "window", centre: windowU({i}), width: 1, sill: 1, head: 2 }}\n')
        self.assertEqual([round(o["centreX"], 9) for o in skyline.read_openings(made_up)], [3, 2, 1, 0, -1])

    @unittest.skipUnless(os.path.exists(os.path.join(ROOMS, "..", "..", ".git")), "not a git checkout: nothing to ask")
    def test_every_shell_script_is_checked_out_with_line_ends_bash_can_read(self):
        def git(*args):
            return subprocess.run(["git", *args], cwd=os.path.dirname(os.path.dirname(ROOMS)), capture_output=True, text=True, check=True).stdout.splitlines()
        scripts = git("ls-files", "tools/grand-hall-survey/*.sh", "tools/surveyed-rooms/*.sh")
        self.assertIn("tools/grand-hall-survey/build.sh", scripts)
        self.assertEqual(git("check-attr", "eol", "--", *scripts), [f"{script}: eol: lf" for script in scripts])

    def test_the_saloons_first_check_runs_without_a_second_dump(self):
        work = os.path.join(T0, "saloon-check")
        shutil.rmtree(work, ignore_errors=True)
        second = os.path.join(work, "research", "pipeline-anatomy", "mesh", "positions.f32")
        os.makedirs(os.path.join(work, "mesh"))
        triangle = (0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.5)
        gltf = {"nodes": [{"mesh": 0}], "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
                "accessors": [{"count": 3, "componentType": 5126, "min": [0, 0, 0], "max": [1, 1, 0.5]}, {"count": 3, "componentType": 5125}]}
        doc = json.dumps(gltf).encode("utf-8")
        glb = b"glTF" + struct.pack("<II", 2, 20 + len(doc)) + struct.pack("<II", len(doc), 0x4E4F534A) + doc
        manifest = {"contentHashes": {"mesh/dollhouse.glb": hashlib.sha256(glb).hexdigest()}, "mesh": {"bytes": len(glb)}}
        for name, data in (("mesh/positions.f32", struct.pack("<9f", *triangle)), ("mesh/indices.u32", struct.pack("<3I", 0, 1, 2)),
                           ("mesh/chunks.u16", struct.pack("<3H", 0, 0, 0)), ("dollhouse.glb", glb),
                           ("manifest.json", json.dumps(manifest).encode("utf-8"))):
            with open(os.path.join(work, name), "wb") as f:
                f.write(data)
        for dump, said in ((None, "second dump not present, not compared"), (triangle, "two dumps identical: True"),
                           ((*triangle[:-1], 0.25), "two dumps identical: False")):
            if dump is not None:
                os.makedirs(os.path.dirname(second), exist_ok=True)
                with open(second, "wb") as f:
                    f.write(struct.pack("<9f", *dump))
            r = py(os.path.join("measure", "saloon", "01_check.py"), env={**ENV, "ROOMS_SURVEY_WORK": work})
            self.assertEqual(r.returncode, 0, f"{said}: {r.stdout[-800:]}{r.stderr[-800:]}")
            self.assertIn("nodes with matching vertex count 1 of 1 ", r.stdout)
            self.assertEqual(r.stdout.splitlines()[-1], said)


class SubCommands(unittest.TestCase):
    """--list, --only and --resume: a caller can run one sub-command at a time (taking whatever
    lock it must round each), and a stopped build picks up where it left off."""

    def work(self, name):
        work = os.path.join(T0, name)
        shutil.rmtree(work, ignore_errors=True)
        os.makedirs(os.path.join(work, "proj"))
        os.makedirs(os.path.join(work, "build"))
        return work

    @staticmethod
    def writes(rel, text):
        return [sys.executable, "-c", f"open({rel!r}, 'a').write({text!r})"]

    def subs(self):
        """A four-step build of small files: b's two sub-commands stand apart from each other, c reads both."""
        return [dict(id="a:1", step="a", argv=self.writes("proj/a.txt", "a"), apart=False),
                dict(id="b:1", step="b", argv=self.writes("proj/b1.txt", "b"), apart=True),
                dict(id="b:2", step="b", argv=self.writes("proj/b2.txt", "b"), apart=True),
                dict(id="c:1", step="c", argv=self.writes("proj/c.txt", "c"), apart=False),
                dict(id="publish:1", step="publish", argv=None, apart=False)]

    def test_list_names_every_sub_command_and_writes_nothing(self):
        work = os.path.join(T0, "list-gh")
        shutil.rmtree(work, ignore_errors=True)
        r = py("build-room.py", GH, work, "--list")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        rows = dict(line.split(None, 1) for line in r.stdout.splitlines())
        self.assertEqual(rows["inputs:2"].split()[1], os.path.join("..", "grand-hall-survey", "dump-mesh.mjs"))
        self.assertEqual(rows["labels:3"], os.path.join("roombuild", "step.py") + " labels end")
        self.assertEqual(rows["walls:5"], os.path.join("roombuild", "step.py") + " canvases end")
        self.assertEqual(rows["detail:5"], os.path.join("roombuild", "step.py") + " pack-detail")
        self.assertIn("publish:1", rows)
        self.assertEqual(len(rows), 32)
        self.assertFalse(os.path.exists(work), "--list wrote files")
        drv = load_driver()
        self.assertEqual([s["id"] for s in drv.sub_commands(Room(GH, T0))], list(rows))
        saloon = [s["id"] for s in drv.sub_commands(Room(SALOON, T0))]
        self.assertEqual(sum(1 for i in saloon if i.startswith("labels:")), 12)
        self.assertEqual(len(saloon), len(set(saloon)))
        # The things step is a sub-command only of a room that has things: the Saloon's one, last before the record, and
        # none in the Grand Hall's list (its 32 rows and their ids are as they were) or in a Saloon without them.
        self.assertEqual(saloon[-3:], ["detail:13", "things:1", "publish:1"])
        self.assertEqual([i for i in rows if i.startswith("things")], [])
        self.assertEqual((drv.commands(Room(GH, T0))["things"], drv.STEPS[-2:]), ([], ["things", "publish"]))
        path, _ = variant(SALOON, "saloon-thingless.room.json", lambda r: r.pop("things"))
        self.assertEqual([s["id"] for s in drv.sub_commands(Room(path, T0))], saloon[:-2] + ["publish:1"])
        (argv,) = drv.commands(Room(SALOON, T0))["things"]
        self.assertEqual(argv[-3:], [drv.STEP_PY, "things", "room.json"])

    def test_only_refuses_an_unknown_id_and_a_span(self):
        work = os.path.join(T0, "only-gh")
        shutil.rmtree(work, ignore_errors=True)
        for args, want in ((("--only", "labels:9"), "no such sub-command"), (("--only", "labels:1", "--from", "labels"), "leave --from and --to out")):
            r = py("build-room.py", GH, work, *args)
            self.assertNotEqual(r.returncode, 0)
            self.assertIn(want, r.stdout + r.stderr)
            self.assertFalse(os.path.exists(work), "the refusal wrote files")

    def test_one_sub_command_runs_alone_and_is_recorded(self):
        drv = load_driver()
        work, subs = self.work("only"), self.subs()
        rec = drv.Recorder(work)
        prepared = []
        ran, skipped = drv.run_subs(rec, subs, [subs[2]], "cfg", prepare=prepared.append)
        self.assertEqual((ran, skipped, prepared), (["b:2"], [], ["b"]))
        self.assertEqual(sorted(os.listdir(os.path.join(work, "proj"))), ["b2.txt"])
        with open(os.path.join(work, "build", "steps.json"), encoding="utf-8") as f:
            (row,) = json.load(f)
        self.assertEqual((row["id"], row["step"], row["exit"], row["config"], list(row["outputs"])), ("b:2", "b", 0, "cfg", ["proj/b2.txt"]))
        self.assertEqual(row["outputs"]["proj/b2.txt"]["bytes"], 1)

    def test_resume_skips_what_is_done_and_reruns_what_is_stale(self):
        drv = load_driver()
        work, subs = self.work("resume"), self.subs()
        published = []
        run = lambda selected=None, config="cfg": drv.run_subs(drv.Recorder(work), subs, selected or subs, config, resume=True,  # noqa: E731
                                                                 publish=lambda: published.append(1))
        self.assertEqual(run(subs[:2]), (["a:1", "b:1"], []))                    # a build stopped after b:1
        self.assertEqual(run(), (["b:2", "c:1", "publish:1"], ["a:1", "b:1"]))    # picks up at b:2
        self.assertEqual(run(), (["publish:1"], ["a:1", "b:1", "b:2", "c:1"]))    # nothing left but the record
        self.assertEqual(len(published), 2)
        with open(os.path.join(work, "proj", "b1.txt"), "a") as f:                # a file changed under a finished sub-command
            f.write("x")
        self.assertEqual(run(), (["b:1", "c:1", "publish:1"], ["a:1", "b:2"]))    # it runs again, and what reads it; b:2 stands apart
        os.remove(os.path.join(work, "proj", "a.txt"))                            # an earlier step's file is gone
        self.assertEqual(run()[0], ["a:1", "b:1", "b:2", "c:1", "publish:1"])     # everything after it is stale
        self.assertEqual(run()[1], ["a:1", "b:1", "b:2", "c:1"])
        self.assertEqual(run(config="other")[0], ["a:1", "b:1", "b:2", "c:1", "publish:1"])   # another config: nothing is taken on trust
        rec = drv.Recorder(work)
        self.assertEqual(drv.fresh(rec, subs, 3, "cfg"), (False, "the config changed since it ran"))
        changed = [dict(s, argv=s["argv"] + ["x"]) if s["id"] == "c:1" else s for s in subs]
        self.assertEqual(drv.fresh(rec, changed, 3, "other"), (False, "its command changed"))

    def test_resume_knows_a_command_however_its_paths_are_spelt(self):
        """Windows names one interpreter python.exe to one shell and python.EXE to another. A build begun
        from the first and picked up from the second has not changed its commands, and must not run again
        from its start; on a file system that tells the two spellings apart, it has."""
        drv = load_driver()
        work, subs = self.work("resume-spelling"), self.subs()
        self.assertEqual(drv.run_subs(drv.Recorder(work), subs, subs, "cfg", resume=True)[0], ["a:1", "b:1", "b:2", "c:1", "publish:1"])

        def with_argv(change):
            return [dict(s, argv=change(s["argv"])) if s["argv"] else s for s in subs]

        respelt = sys.executable.swapcase()
        self.assertNotEqual(respelt, sys.executable)
        same_file = os.path.normcase(respelt) == os.path.normcase(sys.executable)      # Windows: yes. Linux: no
        again = with_argv(lambda argv: [respelt, *argv[1:]])
        for index in range(4):
            self.assertEqual(drv.fresh(drv.Recorder(work), again, index, "cfg"),
                             (True, "") if same_file else (False, "its command changed"), again[index]["id"])
        if same_file:
            self.assertEqual(drv.run_subs(drv.Recorder(work), again, again, "cfg", resume=True), (["publish:1"], ["a:1", "b:1", "b:2", "c:1"]))
        # Another program is another command on any file system, and so is a word that is no path, however like.
        other = with_argv(lambda argv: [sys.executable + "-other", *argv[1:]])
        self.assertEqual(drv.fresh(drv.Recorder(work), other, 0, "cfg"), (False, "its command changed"))
        shouted = with_argv(lambda argv: [*argv[:-1], argv[-1].upper()])
        self.assertNotEqual(shouted[0]["argv"], subs[0]["argv"])
        self.assertEqual(drv.fresh(drv.Recorder(work), shouted, 0, "cfg"), (False, "its command changed"))
        shorter = with_argv(lambda argv: argv[:-1])
        self.assertEqual(drv.fresh(drv.Recorder(work), shorter, 0, "cfg"), (False, "its command changed"))

    def test_a_failed_sub_command_stops_the_build_and_runs_again(self):
        drv = load_driver()
        work, subs = self.work("failed"), self.subs()
        subs[1] = dict(subs[1], argv=[sys.executable, "-c", "import os, sys; sys.exit(0 if os.path.exists('proj/ok') else 3)"])
        with self.assertRaises(SystemExit) as caught:
            drv.run_subs(drv.Recorder(work), subs, subs, "cfg", resume=True)
        self.assertIn("b:1 failed (exit 3)", str(caught.exception))
        open(os.path.join(work, "proj", "ok"), "w").close()
        ran, skipped = drv.run_subs(drv.Recorder(work), subs, subs, "cfg", resume=True)
        self.assertEqual((ran, skipped), (["b:1", "b:2", "c:1", "publish:1"], ["a:1"]))


if __name__ == "__main__":
    unittest.main()
