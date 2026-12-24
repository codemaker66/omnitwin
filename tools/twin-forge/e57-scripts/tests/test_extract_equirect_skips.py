"""A run of the panorama extractor that skipped sweeps says so, and does not end as done.

No scan is read: ``pye57`` and the stage guard are small stand-ins, and the
pictures are made up in a temporary folder.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
from types import ModuleType, SimpleNamespace
from typing import Any
import unittest
from unittest import mock

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))

# Imported before the script is loaded: the patched sys.modules below forgets
# whatever was first imported while it was in place.
import numpy  # noqa: E402,F401
from PIL import Image  # noqa: E402

import e57_stage_guard  # noqa: E402,F401

SCANS = 3
TRUTH_SIZE = (16, 8)


class Value:
    """A leaf of the E57 tree."""

    def __init__(self, value: Any) -> None:
        self._value = value

    def value(self) -> Any:
        return self._value


class Children(list):
    """A vector node of the E57 tree."""

    def childCount(self) -> int:
        return len(self)


def stand_in_pye57() -> ModuleType:
    """A ``pye57`` whose every file holds three scans and not one photograph."""
    rotation = {"w": Value(1.0), "x": Value(0.0), "y": Value(0.0), "z": Value(0.0)}
    root = {
        "data3D": Children({"guid": Value(f"scan-{i}"), "pose": {"rotation": rotation}} for i in range(SCANS)),
        "images2D": Children(),
    }
    module = ModuleType("pye57")
    module.E57 = lambda path: SimpleNamespace(image_file=SimpleNamespace(root=lambda: root))
    return module


def load_script() -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        "_extract_equirect_v2_without_a_scan", SCRIPTS / "extract_equirect_v2.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    with mock.patch.dict(sys.modules, {"pye57": stand_in_pye57()}):
        spec.loader.exec_module(module)
    return module


class SkippedSweepsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.script = load_script()

    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.stage = self.root / "stage"
        self.truth = self.root / "truth"
        self.out = self.root / "equirect"
        self.report_path = self.out / "_equirect_v2_report.json"
        self.stage.mkdir()
        self.truth.mkdir()
        for scan in range(SCANS):
            Image.new("RGB", TRUTH_SIZE, (90, 90, 90)).save(self.truth / f"scan_{scan:03d}.jpg")

        stage = SimpleNamespace(
            root=self.stage,
            plan_sha256="a" * 64,
            primary_e57=SimpleNamespace(
                path=self.stage / "cloud_0.e57",
                target_relative_path="cloud_0.e57",
                size_bytes=21,
                sha256="b" * 64,
            ),
        )
        truth = SimpleNamespace(
            root=self.truth,
            manifest_sha256="c" * 64,
            generator_name="fixture-generator",
            generator_version="1.0.0",
            generator_parameters_sha256="d" * 64,
            panos=tuple(
                SimpleNamespace(
                    scan_index=scan,
                    relative_path=f"scan_{scan:03d}.jpg",
                    width=TRUTH_SIZE[0],
                    height=TRUTH_SIZE[1],
                )
                for scan in range(SCANS)
            ),
        )
        guards = mock.patch.multiple(
            self.script,
            load_stage=lambda root: stage,
            load_truth_panos=lambda stage_context, root, manifest: truth,
            assert_disjoint_output=lambda output, protected: output,
            verify_stage_file=lambda entry: None,
            verify_truth_panos=lambda truth_context, scans: None,
        )
        guards.start()
        self.addCleanup(guards.stop)

    def run_script(self, scans: str) -> tuple[int, str]:
        """The exit status and the last line of one run."""
        argv = [
            "extract_equirect_v2.py",
            "--stage", str(self.stage),
            "--truth-panos", str(self.truth),
            "--truth-manifest", str(self.truth / "truth-manifest.json"),
            "--out", str(self.out),
            "--scans", scans,
        ]
        printed = io.StringIO()
        with mock.patch.object(sys, "argv", argv), contextlib.redirect_stdout(printed):
            status = self.script.main()
        return status, printed.getvalue().splitlines()[-1]

    def report(self) -> dict[str, Any]:
        return json.loads(self.report_path.read_text(encoding="utf-8"))

    def test_a_run_that_skipped_sweeps_does_not_say_done(self) -> None:
        status, last_line = self.run_script("0-1")
        self.assertEqual(
            last_line,
            "INCOMPLETE: 2 of 2 targeted sweeps have no panorama "
            "(scan_000 MISSING_IMAGES, scan_001 MISSING_IMAGES); 0 ambiguous photos",
        )
        self.assertEqual(status, 1)
        self.assertEqual(
            self.report()["sweeps"], {"scan_000": "MISSING_IMAGES", "scan_001": "MISSING_IMAGES"}
        )

    def test_a_skip_of_an_earlier_run_is_not_this_runs(self) -> None:
        self.run_script("0-1")
        for name in ("scan_000.jpg", "scan_000_8192.jpg", "scan_000_preview.jpg"):
            Image.new("RGB", TRUTH_SIZE).save(self.out / name)
        report = self.report()
        report["sweeps"]["scan_000"] = {"sweep_ncc": 0.9, "ambiguous": []}
        self.report_path.write_text(json.dumps(report), encoding="utf-8")

        status, last_line = self.run_script("0")
        self.assertEqual(last_line, "done: 1 targeted, 0 ambiguous photos")
        self.assertEqual(status, 0)
        self.assertEqual(self.report()["sweeps"]["scan_001"], "MISSING_IMAGES")

    def test_the_last_line_counts_every_target_and_not_only_the_skipped(self) -> None:
        self.run_script("0-1")
        for name in ("scan_000.jpg", "scan_000_8192.jpg", "scan_000_preview.jpg"):
            Image.new("RGB", TRUTH_SIZE).save(self.out / name)
        report = self.report()
        report["sweeps"]["scan_000"] = {"sweep_ncc": 0.9, "ambiguous": []}
        self.report_path.write_text(json.dumps(report), encoding="utf-8")

        status, last_line = self.run_script("0-1")
        self.assertEqual(
            last_line,
            "INCOMPLETE: 1 of 2 targeted sweeps have no panorama (scan_001 MISSING_IMAGES); 0 ambiguous photos",
        )
        self.assertEqual(status, 1)

    def test_only_a_target_whose_entry_is_a_reason_was_skipped(self) -> None:
        sweeps = {
            "scan_000": {"sweep_ncc": 0.9, "ambiguous": []},
            "scan_001": "NO_LIDAR_PANO",
            "scan_003": "MISSING_IMAGES",
        }
        # scan_002 has no entry at all, and nobody asked for scan_003.
        self.assertEqual(self.script.skipped_targets(sweeps, [0, 1, 2]), [("scan_001", "NO_LIDAR_PANO")])
        self.assertEqual(self.script.skipped_targets(sweeps, [0]), [])


if __name__ == "__main__":
    unittest.main()
