// Dev only: stands in for the load balancer of D-021 and D-035 on this machine, so that the
// gateway and the practice service answer on one host and port. Started by dev.sh:
//   node dev-proxy.mjs <listen port> <gateway port> <practice port>
import { createServer, request } from "node:http";
import { connect } from "node:net";

const [listen, gateway, practice] = process.argv.slice(2).map(Number);
const host = "127.0.0.1";

// Headers go through unchanged: the gateway builds stream_url from Host.
const server = createServer((incoming, outgoing) => {
  const { method, url: path, headers } = incoming;
  const upstream = request({ host, port: gateway, method, path, headers }, (reply) => {
    outgoing.writeHead(reply.statusCode, reply.headers);
    reply.pipe(outgoing);
  });
  upstream.on("error", () => {
    if (!outgoing.headersSent) outgoing.writeHead(502);
    outgoing.end();
  });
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
  upstream.on("close", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
  socket.on("close", () => upstream.destroy());
});

server.listen(listen, host);
