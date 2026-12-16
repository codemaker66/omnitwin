"""Puts the watch of the GPU process beside the page's own clock. usage: gpu-story.py watch.log it.txt"""
import re, sys
text = open(sys.argv[2], errors="replace").read()
origin = re.search(r"origin=(\d+)", text)
held = re.search(r"the main thread was held for (\d+) ms", text)
if not origin:
    print("GPUSTORY no page clock"); sys.exit()
start = int(origin.group(1))
rows = [line.split(" ", 1) for line in open(sys.argv[1]) if " " in line]
rows = [(int(at) - start, rest.strip()) for at, rest in rows]
rows = [row for row in rows if row[0] > -15_000]
print(f"GPUSTORY page clock 0 = navigation start; the page's thread was held for {held.group(1) if held else 'under 1500'} ms; {len(rows)} changes seen")
step = max(1, len(rows) // 14)
for at, rest in [row for i, row in enumerate(rows) if i % step == 0 or "newlyMapped=-" not in row[1]][:26]:
    print(f"GPUSTORY   {at:>7} ms {rest[:260]}")
if rows:
    print(f"GPUSTORY   last {rows[-1][0]} ms {rows[-1][1][:120]}")
