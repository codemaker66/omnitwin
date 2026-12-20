"""Puts files out of the machine's page cache, so that the next reader finds them on disk. A measurement's helper."""
import os, sys
total = 0
for name in sys.argv[1:]:
    try:
        path = os.path.realpath(name)
        fd = os.open(path, os.O_RDONLY)
        try:
            os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)
            total += os.fstat(fd).st_size
        finally:
            os.close(fd)
    except OSError as error:
        print(f"   not evicted: {name}: {error}")
print(f"   evicted {len(sys.argv) - 1} files, {total / 1e6:.0f} MB")
