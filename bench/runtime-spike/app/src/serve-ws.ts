// Transport adapter on node:http + npm:ws. Identical on Node 22, Node 24 and Deno.
import { createServer } from "node:http";
import process from "node:process";
import { WebSocketServer } from "ws";
import { connection, counters } from "./gateway.ts";
import { decoderFactory, type OpusImpl } from "./opus.ts";

const port = Number(process.env.PORT ?? 8080);
const newDecoder = await decoderFactory((process.env.OPUS ?? "native") as OpusImpl);

const http = createServer((request, response) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(
    request.url === "/stats" ? JSON.stringify(counters) : JSON.stringify({ status: "ok" }),
  );
});
const wss = new WebSocketServer({ server: http, maxPayload: 4096, perMessageDeflate: false });
let sessions = 0;
wss.on("connection", async (socket) => {
  // Listen at once: the client may send before the decoder is ready.
  const early: [Buffer, boolean][] = [];
  let deliver = (data: Buffer, isBinary: boolean) => {
    early.push([data, isBinary]);
  };
  socket.on("message", (data, isBinary) => deliver(data as Buffer, isBinary));
  const conn = connection(`ses_${++sessions}`, (m) => socket.send(m), await newDecoder());
  deliver = (data, isBinary) => (isBinary ? conn.binary(data) : conn.text(data.toString()));
  for (const [data, isBinary] of early) deliver(data, isBinary);
  socket.on("close", () => conn.close());
  socket.on("error", () => socket.terminate());
});
http.listen(port, "0.0.0.0", () => {
  console.log(JSON.stringify({ listening: port, uptimeMs: Math.round(process.uptime() * 1000) }));
});
process.on("SIGTERM", () => process.exit(0));
