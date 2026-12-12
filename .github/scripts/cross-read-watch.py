#!/usr/bin/env python3
"""Throwaway probe. Logs every file or folder under ROOT that any process opens or reads.

usage: cross-read-watch.py ROOT LOG

It asks the kernel (inotify), so it sees every process on the runner, whatever built the path.
A check of whether a path exists (stat) opens nothing and is not seen.
"""
import ctypes
import ctypes.util
import os
import select
import struct
import sys
import time

IN_ACCESS, IN_OPEN, IN_Q_OVERFLOW, IN_ISDIR = 0x1, 0x20, 0x4000, 0x40000000
root, log_path = sys.argv[1], sys.argv[2]
libc = ctypes.CDLL(ctypes.util.find_library('c') or 'libc.so.6', use_errno=True)
fd = libc.inotify_init1(os.O_NONBLOCK)
if fd < 0:
    raise OSError(ctypes.get_errno(), 'inotify_init1')
watches = {}
for directory, names, _ in os.walk(root):
    names[:] = [name for name in names if name not in ('node_modules', '.git')]
    wd = libc.inotify_add_watch(fd, os.fsencode(directory), IN_ACCESS | IN_OPEN)
    if wd < 0:
        raise OSError(ctypes.get_errno(), f'inotify_add_watch {directory}')
    watches[wd] = directory
# What the walk above opened is not a finding.
time.sleep(0.5)
try:
    while os.read(fd, 1 << 16):
        pass
except BlockingIOError:
    pass
seen = set()
with open(log_path, 'a', buffering=1) as log:
    log.write(f'READY {len(watches)} folders under {root}\n')
    while True:
        select.select([fd], [], [])
        try:
            data = os.read(fd, 1 << 20)
        except BlockingIOError:
            continue
        offset = 0
        while offset < len(data):
            wd, mask, _cookie, length = struct.unpack_from('iIII', data, offset)
            name = data[offset + 16:offset + 16 + length].split(b'\0', 1)[0].decode('utf-8', 'replace')
            offset += 16 + length
            if mask & IN_Q_OVERFLOW:
                log.write('OVERFLOW\n')
                continue
            base = watches.get(wd, '?')
            path = f'{base}/{name}' if name else base
            kind = ('folder' if mask & IN_ISDIR else 'file') + (' opened' if mask & IN_OPEN else ' read')
            if (kind, path) not in seen:
                seen.add((kind, path))
                log.write(f'{kind} {path}\n')
