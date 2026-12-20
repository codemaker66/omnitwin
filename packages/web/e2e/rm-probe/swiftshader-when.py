"""When, on the page's clock, the capture browser's GPU process mapped SwiftShader's Vulkan library, if at all.
usage: swiftshader-when.py watch.log it.txt arm"""
import re, sys
text = open(sys.argv[2], errors="replace").read()
origin = re.search(r"origin=(\d+)", text)
hits = [line for line in open(sys.argv[1], errors="replace") if "vk_swiftshader" in line]
if not hits:
    print(f"SWIFTSHADER {sys.argv[3]}: never mapped")
elif origin:
    print(f"SWIFTSHADER {sys.argv[3]}: mapped at {int(hits[0].split()[0]) - int(origin.group(1))} ms on the page's clock")
else:
    print(f"SWIFTSHADER {sys.argv[3]}: mapped (no page clock)")
