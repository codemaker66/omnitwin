"""How much of the listed files is in the machine's page cache, asked of the kernel (mincore). It never fails its caller.
A measurement's helper. usage: resident.py list.txt label"""
import ctypes, mmap, os, sys
libc = ctypes.CDLL(None, use_errno=True)
libc.mmap.restype = ctypes.c_void_p
libc.mmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_long]
libc.mincore.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p]
libc.munmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
def resident(path):
    size = os.path.getsize(path)
    fd = os.open(path, os.O_RDONLY)
    try:
        at = libc.mmap(None, size, mmap.PROT_READ, mmap.MAP_SHARED, fd, 0)
        if at in (None, ctypes.c_void_p(-1).value): raise OSError("mmap")
        pages = (size + mmap.PAGESIZE - 1) // mmap.PAGESIZE
        seen = (ctypes.c_ubyte * pages)()
        if libc.mincore(at, size, seen) != 0: raise OSError(ctypes.get_errno(), "mincore")
        libc.munmap(at, size)
        return min(size, sum(page & 1 for page in seen) * mmap.PAGESIZE), size
    finally:
        os.close(fd)
rows = []
for path in sorted({os.path.realpath(line.strip()) for line in open(sys.argv[1]) if line.strip()}):
    try: rows.append((*resident(path), os.path.basename(path)))
    except (OSError, ValueError) as error: print(f"RESIDENT could not ask about {path}: {error}")
top = ", ".join(f"{name} {r / 1e6:.0f} of {s / 1e6:.0f}" for r, s, name in sorted(rows, key=lambda row: -row[1])[:3])
print(f"RESIDENT {sys.argv[2]}: {sum(r[0] for r in rows) / 1e6:.1f} of {sum(r[1] for r in rows) / 1e6:.1f} MB in {len(rows)} files ({top})")
