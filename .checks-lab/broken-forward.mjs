// node broken-forward.mjs <port that is asked for> <port that answers> : some suites ask for their database at 55476, others at 55477; a lane has one PostgreSQL.
import { createServer, connect } from 'node:net'; const [from, to] = process.argv.slice(2).map(Number);
createServer((a) => { const b = connect(to, '127.0.0.1'); a.setNoDelay(true); b.setNoDelay(true); a.pipe(b); b.pipe(a); const end = () => { a.destroy(); b.destroy(); }; for (const s of [a, b]) { s.on('error', end); s.on('close', end); } }).listen(from, '127.0.0.1', () => console.log(`${from} -> ${to}`));
