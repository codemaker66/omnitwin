"""How much of the listed files is in the machine's page cache, by fincore. A measurement's helper."""
import os, subprocess, sys
names = [line.strip() for line in open(sys.argv[1]) if line.strip()]
paths = sorted({os.path.realpath(name) for name in names})
out = subprocess.run(["fincore", "--bytes", "--noheadings", "--output", "RES,SIZE,FILE", *paths], capture_output=True, text=True).stdout
rows = [line.split(None, 2) for line in out.splitlines() if line.strip()]
res, size = sum(int(r[0]) for r in rows), sum(int(r[1]) for r in rows)
top = ", ".join(f"{os.path.basename(r[2])} {int(r[0]) / 1e6:.0f} of {int(r[1]) / 1e6:.0f}" for r in sorted(rows, key=lambda r: -int(r[1]))[:3])
print(f"RESIDENT {sys.argv[2]}: {res / 1e6:.1f} of {size / 1e6:.1f} MB in {len(rows)} files ({top})")
