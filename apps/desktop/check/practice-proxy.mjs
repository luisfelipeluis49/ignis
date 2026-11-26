// A stand-in for the load balancer of D-021 and D-035, for this machine only: one port for the
// gateway and the practice service. dev.sh gives practice its own port, and the desktop app
// refuses a stream URL on another port than the server it holds the token for.
//   node practice-proxy.mjs <listen port> <gateway port> <practice port>
import { createServer, request } from "node:http";
import { connect } from "node:net";

const [listen, gateway, practice] = process.argv.slice(2).map(Number);
const host = "127.0.0.1";

const server = createServer((incoming, outgoing) => {
  const { method, url, headers } = incoming;
  const upstream = request({ host, port: gateway, method, path: url, headers }, (reply) => {
    const chunks = [];
    reply.on("data", (chunk) => chunks.push(chunk));
    reply.on("end", () => {
      // The one rewrite: the practice stream's address becomes this port's.
      const body = Buffer.from(
        Buffer.concat(chunks)
          .toString()
          .replace(`ws://${host}:${practice}/`, `ws://${host}:${listen}/`),
      );
      const { "transfer-encoding": _, ...rest } = reply.headers;
      outgoing.writeHead(reply.statusCode, { ...rest, "content-length": body.length });
      outgoing.end(body);
    });
  });
  upstream.on("error", () => outgoing.writeHead(502).end());
  incoming.pipe(upstream);
});

server.on("upgrade", (incoming, socket, head) => {
  const port = incoming.url.startsWith("/v1/practice/stream") ? practice : gateway;
  const upstream = connect(port, host, () => {
    const lines = [`${incoming.method} ${incoming.url} HTTP/1.1`];
    for (let i = 0; i < incoming.rawHeaders.length; i += 2)
      lines.push(`${incoming.rawHeaders[i]}: ${incoming.rawHeaders[i + 1]}`);
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

server.listen(listen, host, () => console.log(`proxy: http://${host}:${listen}`));
