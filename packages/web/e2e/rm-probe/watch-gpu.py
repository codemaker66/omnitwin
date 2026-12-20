"""Every 100 ms: the GPU processes started with the system's OpenGL, the bytes each has read from disk, its major page
faults, and the large files it has newly mapped. It only reads /proc. A measurement's helper, stopped by its caller."""
import glob, os, sys, time
seen = {}
with open(sys.argv[1], "w", buffering=1) as log:
    while True:
        for entry in glob.glob("/proc/[0-9]*/cmdline"):
            pid = entry.split("/")[2]
            try:
                command = open(entry, "rb").read().decode(errors="replace")
                if "--type=gpu-process" not in command or "use-angle=gl" not in command:
                    continue
                io = dict(line.split(": ") for line in open(f"/proc/{pid}/io").read().splitlines())
                faults = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()[9]
                maps = {line.split(None, 5)[5] for line in open(f"/proc/{pid}/maps").read().splitlines() if len(line.split(None, 5)) == 6}
            except (OSError, ValueError, IndexError, KeyError):
                continue
            old = seen.setdefault(pid, {"maps": set(), "read": -1})
            new = [m for m in maps - old["maps"] if m.startswith("/") and os.path.exists(m) and os.path.getsize(m) > 1_000_000]
            read = int(io["read_bytes"])
            if new or read != old["read"]:
                log.write(f"{time.time() * 1000:.0f} pid={pid} readMB={read / 1e6:.1f} majorFaults={faults} newlyMapped={','.join(os.path.basename(m) for m in new) or '-'}\n")
            old["maps"], old["read"] = maps, read
        time.sleep(0.1)
