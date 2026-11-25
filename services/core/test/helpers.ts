// An in-process gateway on a free port, with captured logs and a stand-in for Postgres and Valkey.
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { type ClientMessage, type ServerEvent, validateServerEvent } from "@ignis/contracts";
import WebSocket from "ws";
import { FakeAsr } from "../src/asr/fake.ts";
import { signToken } from "../src/auth.ts";
import type { IgnisEnv } from "../src/config.ts";
import { createGateway } from "../src/gateway/server.ts";
import { createLog } from "../src/log.ts";

export const KEY = "test-only-signing-key-0123456789abcdef";

export const token = (user = "usr_ana", company = "cmp_dev") =>
  signToken({ company_id: company, user_id: user, role: "member" }, KEY);

export async function startGateway(env: IgnisEnv = "dev", check = async () => {}) {
  const logs: string[] = [];
  const { app, sessions } = createGateway({
    env,
    signingKey: KEY,
    dependencies: { check },
    asr: new FakeAsr(),
    log: createLog((line) => logs.push(line)),
  });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const { port } = app.server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  const post = (path: string, auth: string | null, body?: string) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        ...(auth ? { authorization: `Bearer ${auth}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body }),
    });

  const createSession = async (auth: string) =>
    (await (await post("/v1/sessions", auth)).json()) as {
      session_id: string;
      stream_url: string;
    };

  return { app, sessions, logs, base, post, createSession, close: () => app.close() };
}

export type Gateway = Awaited<ReturnType<typeof startGateway>>;

type Sources = ("mic" | "system")[];

export const START = (sources: Sources = ["mic", "system"]): ClientMessage => ({
  type: "session.start",
  mode: "meeting",
  profile: "team",
  meeting_hint: { calendar_event_id: null, join_code: null },
  sources,
  client: { kind: "desktop", version: "1.0.0", os: "test" },
});

export const STOP: ClientMessage = { type: "session.stop", reason: "user" };

export class Client {
  readonly events: ServerEvent[] = [];
  readonly socket: WebSocket;
  private waiting: (() => void)[] = [];
  private seen = new Set<ServerEvent>();

  private constructor(url: string, auth: string) {
    this.socket = new WebSocket(url, { headers: { authorization: `Bearer ${auth}` } });
    this.socket.on("message", (data) => {
      const event: unknown = JSON.parse(data.toString());
      if (!validateServerEvent(event)) throw new Error("event breaks the contract");
      this.events.push(event as ServerEvent);
      for (const wake of this.waiting.splice(0)) wake();
    });
  }

  static async open(url: string, auth: string): Promise<Client> {
    const client = new Client(url, auth);
    await once(client.socket, "open");
    return client;
  }

  send(message: ClientMessage | string): void {
    this.socket.send(typeof message === "string" ? message : JSON.stringify(message));
  }

  async next<T extends ServerEvent["type"]>(type: T) {
    for (;;) {
      const found = this.events.find((event) => event.type === type && !this.seen.has(event));
      if (found) {
        this.seen.add(found);
        return found as Extract<ServerEvent, { type: T }>;
      }
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
  }

  /** Resolves once the server has processed everything sent before this call. */
  async settled(): Promise<void> {
    this.socket.ping();
    await once(this.socket, "pong");
  }

  async start(sources?: Sources) {
    this.send(START(sources));
    return this.next("session.state");
  }
}

export const frame = (source = 0x01, payload = "opus-bytes") =>
  Buffer.concat([Buffer.from([source, 0, 0, 0, 1]), Buffer.from(payload)]);

/** The status with which the server refused an upgrade. */
export function refused(url: string, auth: string | null): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, {
      headers: auth ? { authorization: `Bearer ${auth}` } : {},
    });
    socket.on("unexpected-response", (request, response) => {
      resolve(response.statusCode ?? 0);
      request.destroy();
    });
    socket.on("open", () => reject(new Error("the upgrade was accepted")));
    socket.on("error", () => {});
  });
}
