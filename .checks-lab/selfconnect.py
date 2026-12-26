# selfconnect.py <port> <times>: asks a loopback port that nobody listens on, again and again, as pg_isready does while a lane's PostgreSQL is
# still setting itself up; counts how often the kernel hands the asker that very port, so that it is connected to itself.
import socket, sys, time
port, times = int(sys.argv[1]), int(sys.argv[2]); met = 0; ports = set(); began = time.time(); example = None
for n in range(times):
    s = socket.socket(); s.settimeout(1)
    try:
        s.connect(('127.0.0.1', port)); met += 1
        if example is None: example = (n + 1, s.getsockname(), s.getpeername())
    except ConnectionRefusedError: pass
    finally: s.close()
print(f'LAB port {port}: {times} askings in {time.time() - began:.0f} s, connected to themselves {met} times' + (f' (the first at asking {example[0]}: from {example[1]} to {example[2]})' if example else ''), flush=True)
