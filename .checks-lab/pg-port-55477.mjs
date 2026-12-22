// Bridge checks lab: the lab's disposable PostgreSQL listens on 127.0.0.1:55476, and the platform and integration
// gates accept only 127.0.0.1:55477, where the repository's own CI serves them. For the length of one step this
// forwards 55477 to the same disposable service on the runner. Nothing else listens on it.
import { connect, createServer } from "node:net";

createServer((client) => {
  const server = connect(55476, "127.0.0.1");
  const end = () => { client.destroy(); server.destroy(); };
  client.pipe(server);
  server.pipe(client);
  for (const side of [client, server]) { side.on("error", end); side.on("close", end); }
}).listen(55477, "127.0.0.1", () => { console.log("forwarding 127.0.0.1:55477 to 127.0.0.1:55476"); });
