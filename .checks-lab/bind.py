# bind.py: after one asker was connected to itself, may a server that sets SO_REUSEADDR, as PostgreSQL does, take the port?
import socket, subprocess
def server():
    s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try: s.bind(('0.0.0.0', 55476)); s.listen(); return 'may'
    except OSError as error: return f'may not: {error}'
    finally: s.close()
print('LAB before anybody asks, a server', server(), 'take the port')
c = socket.socket(); c.settimeout(1)
try: c.connect(('127.0.0.1', 55476)); print('LAB the asker is connected from', c.getsockname(), 'to', c.getpeername())
except OSError as error: print('LAB the asker was refused:', error)
print('LAB while it is open, a server', server(), 'take the port'); c.close()
print('LAB once it has hung up, a server', server(), 'take the port;', subprocess.run(['ss', '-tan'], capture_output=True, text=True).stdout.strip().replace('\n', ' / '))
