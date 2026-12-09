import { expect } from "bun:test";
import type { SocketOptions } from "../src/asr/socket.ts";
import type { AsrAdapter, AsrResult, AsrStream } from "../src/asr/types.ts";
import { createLog } from "../src/log.ts";
import { eventually } from "./helpers.ts";

export const KEY = "test-key-zqxsecret";
export const SENTINEL = "zqxterm";
export const TOKEN = "zqxtoken";
export const PAIR = "en__pt-BR";

export interface Connection {
  url: URL;
  headers: Headers;
  audio: Uint8Array[];
  text: string[];
  closed: boolean;
  send(message: object | string): void;
  drop(): void;
}

export interface Request_ {
  method: string;
  path: string;
  key: string | null;
  body: string;
}

const closers: (() => unknown)[] = [];

export async function cleanupVendors() {
  for (const close of closers.splice(0).reverse()) await close();
}

/** A WebSocket server, which also answers the two HTTP requests Gladia has. */
export function vendor(refuse: () => boolean = () => false) {
  const connections: Connection[] = [];
  const requests: Request_[] = [];
  const deletions: number[] = [];
  const server = Bun.serve<{ connection: Connection }>({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request, bun) {
      const url = new URL(request.url);
      if (refuse()) return new Response(`no ${SENTINEL}`, { status: 401 });
      if (request.headers.get("upgrade") !== "websocket") {
        requests.push({
          method: request.method,
          path: url.pathname,
          key: request.headers.get("x-gladia-key"),
          body: await request.text(),
        });
        if (request.method === "DELETE")
          return new Response(null, { status: deletions.shift() ?? 202 });
        return Response.json(
          { id: `job-${requests.length}`, url: `ws://127.0.0.1:${bun.port}/live?token=${TOKEN}` },
          { status: 201 },
        );
      }
      const connection: Connection = {
        url,
        headers: request.headers,
        audio: [],
        text: [],
        closed: false,
        send: () => {},
        drop: () => {},
      };
      return bun.upgrade(request, { data: { connection } }) ? undefined : new Response("no");
    },
    websocket: {
      open(socket) {
        const { connection } = socket.data;
        connection.send = (message) =>
          void socket.send(typeof message === "string" ? message : JSON.stringify(message));
        connection.drop = () => socket.terminate();
        connections.push(connection);
      },
      message(socket, data) {
        const { connection } = socket.data;
        if (typeof data === "string") connection.text.push(data);
        else connection.audio.push(new Uint8Array(data));
      },
      close(socket) {
        socket.data.connection.closed = true;
      },
    },
  });
  closers.push(() => server.stop(true));
  const nth = async (n: number) => {
    await eventually(() => expect(connections.length).toBeGreaterThan(n));
    return connections[n] as Connection;
  };
  return {
    ws: `ws://127.0.0.1:${server.port}/ws`,
    http: `http://127.0.0.1:${server.port}/v2/live`,
    connections,
    requests,
    deletions,
    nth,
  };
}

export function logged() {
  const lines: string[] = [];
  return { log: createLog((line) => lines.push(line)), all: () => lines.join("") };
}

/** Quiet timers are long unless a test is about them. */
export function base(url: string, log = logged().log, extra: Partial<SocketOptions> = {}) {
  return {
    apiKey: KEY,
    log,
    url,
    retryDelaysMs: [20, 20],
    finalizeIdleMs: 5000,
    ...extra,
  };
}

export async function open(adapter: AsrAdapter, keyterms: string[] = ["Ignis", SENTINEL]) {
  const stream = await adapter.open(PAIR, keyterms);
  closers.push(() => stream.close());
  return stream;
}

export function collect(stream: AsrStream) {
  const seen: { results: AsrResult[]; ended: boolean; error?: unknown } = {
    results: [],
    ended: false,
  };
  void (async () => {
    try {
      for await (const result of stream.results()) seen.results.push(result);
    } catch (error) {
      seen.error = error;
    }
    seen.ended = true;
  })();
  return seen;
}

export const until = (count: number, seen: { results: AsrResult[] }) =>
  eventually(() => expect(seen.results.length).toBeGreaterThanOrEqual(count));

export const brief = (results: AsrResult[]) => results.map((r) => [r.kind, r.text, r.language]);

/** 20 ms of audio. */
export const chunk = () => new Uint8Array(640).fill(1);

export function expectNoSecrets(text: string) {
  expect(text).not.toContain(KEY);
  expect(text).not.toContain(SENTINEL);
  expect(text).not.toContain(TOKEN);
}
