// Hands a server of this machine on to another room: node pass-on.mjs <address>:<port> <port on 127.0.0.1>. Bytes pass untouched; a slow reader is waited for.
import net from "node:net"; const [here, there] = process.argv.slice(2); const [host, port] = here.split(":");
net.createServer({ noDelay: true }, (near) => { const far = net.connect({ host: "127.0.0.1", port: Number(there), noDelay: true }); near.pipe(far); far.pipe(near); for (const x of [near, far]) x.on("error", () => { near.destroy(); far.destroy(); }); }).listen(Number(port), host, () => { console.log("ready"); });
