// Transport adapter on Deno.serve. Same gateway.ts; only this file differs from serve-ws.ts.
import process from "node:process";
import { connection, counters } from "./gateway.ts";
import { decoderFactory, type OpusImpl } from "./opus.ts";

declare const Deno: any;

const port = Number(process.env.PORT ?? 8080);
const newDecoder = await decoderFactory((process.env.OPUS ?? "native") as OpusImpl);
let sessions = 0;

Deno.serve(
  {
    port,
    hostname: "0.0.0.0",
    onListen: () =>
      console.log(
        JSON.stringify({ listening: port, uptimeMs: Math.round(process.uptime() * 1000) }),
      ),
  },
  async (request: Request) => {
    if (request.headers.get("upgrade") !== "websocket") {
      return Response.json(request.url.endsWith("/stats") ? counters : { status: "ok" });
    }
    const decoder = await newDecoder();
    const { socket, response } = Deno.upgradeWebSocket(request);
    socket.binaryType = "arraybuffer";
    const conn = connection(`ses_${++sessions}`, (m) => socket.send(m), decoder);
    socket.onmessage = (event: MessageEvent) => {
      if (typeof event.data === "string") conn.text(event.data);
      else conn.binary(new Uint8Array(event.data));
    };
    socket.onclose = () => conn.close();
    return response;
  },
);
process.on("SIGTERM", () => process.exit(0));
