"""Fetches the survey's inputs into the work directory and checks them.

The Trades Hall twin publishes the Matterport E57 capture of 11 July 2026 as
a manifest (station poses and exposure), the reviewed dollhouse mesh in the
E57 frame, and an equirectangular panorama per station. The Grand Hall is
sweeps 0-48. Every file is checked against the manifest's SHA-256. A download
that is not the manifest's file does not take its name; a file that is already
there is checked and never changed.

Usage (in the work directory): python3 $SURVEY/fetch_inputs.py [base-url]
Writes data/manifest.json, data/dollhouse.glb, data/pano8k/scan_NNN_8192.webp
"""
import hashlib
import json
import os
import sys
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else "https://twin.venviewer.com/trades-hall").rstrip("/")
GRAND_HALL_SWEEPS = range(0, 49)
# The twin's host answers urllib's default agent with 403 (October 2026);
# the survey names itself instead.
USER_AGENT = "venviewer-survey/1.0 (+https://venviewer.com)"


def download(url, part):
    """Writes the whole answer to `part`. A connection that breaks raises only for a whole read()."""
    os.makedirs(os.path.dirname(part), exist_ok=True)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=120) as response, open(part, "wb") as out:
        out.write(response.read())


def fetch(url, path):
    """For data/manifest.json alone: nothing says what its hash should be."""
    if not os.path.exists(path):
        download(url, path + ".part")
        os.replace(path + ".part", path)
    return path


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def fetch_checked(url, path, expected):
    """Fetches `path` unless it is there, and checks it: (status, note for the person or "").
    Only the manifest's file is given the name. A file that is there can be a hard link to
    another work directory's, and is never written to, moved or removed."""
    if expected is None:
        # A file the manifest does not vouch for is not an input.
        return "NO HASH IN MANIFEST", ""
    if os.path.exists(path):
        if sha256(path) == expected:
            return "ok", ""
        return "HASH MISMATCH", (
            f"{path} was here before this run and is not the manifest's file. It has not been changed. "
            "Move it aside and run this again to fetch it afresh. "
            "If it was linked from another work directory, look at that directory's copy too.")
    part = path + ".part"
    download(url, part)
    if sha256(part) != expected:
        return "HASH MISMATCH", (
            f"The download is not the manifest's file. It is kept as {part} and is not used. "
            "Run this again to fetch it afresh. "
            "If it is refused again, data/manifest.json may be older than what the twin serves now.")
    os.replace(part, path)
    return "ok", ""


def main():
    manifest_path = fetch(f"{BASE}/manifest.json", "data/manifest.json")
    manifest = json.load(open(manifest_path))
    hashes = manifest.get("contentHashes", {})
    wanted = [(manifest["mesh"]["path"], "data/dollhouse.glb")]
    for i in GRAND_HALL_SWEEPS:
        sweep = f"scan_{i:03d}"
        wanted.append((f"tiles/{sweep}/equirect_8192.webp", f"data/pano8k/{sweep}_8192.webp"))
    failed = []
    for remote, local in wanted:
        status, note = fetch_checked(f"{BASE}/{remote}", local, hashes.get(remote))
        if status != "ok":
            failed.append(remote)
        print(status, remote)
        if note:
            print(f"  {note}")
    if failed:
        sys.exit(f"{len(failed)} files are not the manifest's")


if __name__ == "__main__":
    main()
