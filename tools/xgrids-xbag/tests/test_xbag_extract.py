"""Tests for the XBAG command line: what it may write to, and when the old index stays.

Every capture here is made up in a temporary folder from the records that
``test_xbag_records`` encodes; no capture file is read.
"""

from __future__ import annotations

import contextlib
import csv
import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import xbag_extract
from test_xbag_records import access_unit, encode_record

SCRIPT = Path(__file__).resolve().parents[1] / "xbag_extract.py"
OLD_INDEX = b"record_offset,seq\r\n4563,0\r\n9000,1\r\n"


def capture_bytes(frames: int = 3) -> bytes:
    return b"".join(
        encode_record(i, 1780219117818401 + 300000 * i, access_unit(bytes([i]) * 40)) for i in range(frames)
    )


class XbagExtractCase(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name)

    def file(self, name: str, content: bytes) -> Path:
        path = self.folder / name
        path.write_bytes(content)
        return path

    def names(self) -> list[str]:
        return sorted(path.name for path in self.folder.iterdir())


class IndexKeepsTheOldFile(XbagExtractCase):
    def run_main(self, *args: object) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            status = xbag_extract.main([str(arg) for arg in args])
        return status, out.getvalue(), err.getvalue()

    def test_a_capture_without_records_leaves_the_old_index_alone(self) -> None:
        capture = self.file("cut-off.xbin", b"\x00" * 4096)
        index = self.file("keyframes.csv", OLD_INDEX)
        status, out, err = self.run_main("index", capture, index)
        self.assertEqual(index.read_bytes(), OLD_INDEX)
        self.assertEqual(status, 1)
        self.assertEqual(err, f"no keyframe records found in {capture}: {index} was not written\n")
        self.assertEqual(out, "")
        self.assertEqual(self.names(), ["cut-off.xbin", "keyframes.csv"])

    def test_a_good_capture_replaces_the_index(self) -> None:
        capture = self.file("good.xbin", capture_bytes(3))
        index = self.file("keyframes.csv", OLD_INDEX)
        # What a killed run left behind does not stand in the way of the next one.
        self.file("keyframes.csv.part", b"half a li")
        status, out, err = self.run_main("index", capture, index)
        self.assertEqual((status, err), (0, ""))
        self.assertEqual(out, f"3 keyframe records -> {index}\n")
        with open(index, newline="", encoding="utf-8") as handle:
            rows = list(csv.DictReader(handle))
        self.assertEqual([row["seq"] for row in rows], ["0", "1", "2"])
        self.assertEqual(self.names(), ["good.xbin", "keyframes.csv"])
        self.assertEqual(capture.read_bytes(), capture_bytes(3))

    def test_a_search_that_breaks_off_leaves_the_old_index_alone(self) -> None:
        index = self.file("keyframes.csv", OLD_INDEX)
        good = capture_bytes(1)

        def breaks_off(buf: bytes):
            yield from real_scan(buf)
            raise OSError("the drive went away")

        real_scan = xbag_extract.scan_keyframes
        with mock.patch.object(xbag_extract, "scan_keyframes", breaks_off):
            with self.assertRaisesRegex(OSError, "the drive went away"):
                xbag_extract.write_index(good, index)
        self.assertEqual(index.read_bytes(), OLD_INDEX)
        self.assertEqual(self.names(), ["keyframes.csv"])


class CapturesAreNeverWrittenTo(XbagExtractCase):
    """Each run is a process of its own: a capture that shrinks while it is mapped kills the process."""

    def assert_refused(self, capture: Path, output: Path, *args: object) -> None:
        before = {path.name: path.read_bytes() for path in self.folder.iterdir()}
        result = subprocess.run(
            [sys.executable, "-B", str(SCRIPT), *(str(arg) for arg in args)],
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        after = {path.name: path.read_bytes() for path in self.folder.iterdir()}
        self.assertEqual(after[capture.name], before[capture.name], "the capture was written to")
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn(
            f"error: {output} is a capture, and captures are never written to. Nothing was read or written. "
            "The capture comes first, then the file to write.",
            result.stderr,
        )
        self.assertEqual(after, before)

    def test_names_in_the_wrong_order_do_not_touch_the_capture(self) -> None:
        index = self.file("keyframes.csv", OLD_INDEX)
        for name in ("capture.xbin", "CAPTURE.XBIN"):
            with self.subTest(name=name):
                capture = self.file(name, capture_bytes())
                self.assert_refused(capture, capture, "index", index, capture)
                capture.unlink()

    def test_a_capture_with_another_name_is_not_its_own_index(self) -> None:
        capture = self.file("capture.bin", capture_bytes())
        self.assert_refused(capture, capture, "index", capture, capture)

    def test_a_capture_is_not_the_place_where_its_index_is_prepared(self) -> None:
        # The index is written to <index>.part first, so that name may not be the capture either.
        capture = self.file("keyframes.csv.part", capture_bytes())
        self.assert_refused(capture, capture, "index", capture, self.folder / "keyframes.csv")

    def test_extract_does_not_write_into_its_own_capture(self) -> None:
        capture = self.file("capture.bin", capture_bytes())
        offset = capture_bytes().find(access_unit(b""))
        self.assert_refused(capture, capture, "extract", capture, offset, capture)

    def test_extract_knows_its_capture_under_another_name(self) -> None:
        # Two names of one file: writing to either empties both.
        capture = self.file("capture.bin", capture_bytes())
        link = self.folder / "frame.h264"
        os.link(capture, link)
        offset = capture_bytes().find(access_unit(b""))
        self.assert_refused(capture, link, "extract", capture, offset, link)

    def test_extract_does_not_decode_into_its_own_capture(self) -> None:
        capture = self.file("capture.bin", capture_bytes())
        offset = capture_bytes().find(access_unit(b""))
        frame = self.folder / "frame.h264"
        self.assert_refused(capture, capture, "extract", capture, offset, frame, "--png", capture)


if __name__ == "__main__":
    unittest.main()
