// An in-process gateway on a free port, with captured logs and a stand-in for Postgres and Valkey.
import { connect } from "node:net";
import { type ClientMessage, type ServerEvent, validateServerEvent } from "@ignis/contracts";
import { FakeAsr } from "../src/asr/fake.ts";
import { signToken } from "../src/auth.ts";
import type { IgnisEnv } from "../src/config.ts";
import { devId } from "../src/dev/ids.ts";
import type { People } from "../src/gateway/auth.ts";
import { createFastLog } from "../src/gateway/fastlog.ts";
import { createGateway, type GatewayOptions } from "../src/gateway/server.ts";
import { createLog } from "../src/log.ts";

export const KEY = "test-only-signing-key-0123456789abcdef";

export const ANA = devId("usr_ana");
export const BEN = devId("usr_ben");

/** Names stand for the development UUIDs. */
export const token = (user = "usr_ana", company = "cmp_dev", env: IgnisEnv = "dev") =>
  signToken(
    { company_id: devId(company), user_id: devId(user), role: "member" },
    KEY,
    "sa-east-1",
    env,
  );

/** Stands in for `users`: every signed identity is an active person, pt-BR learning en. */
export const people: People = async ({ company_id, user_id, role }) => ({
  company_id,
  user_id,
  email: `${user_id}@dev.invalid`,
  display_name: user_id,
  role,
  native_language: "pt-BR",
  learning_language: "en",
  team: null,
  status: "active",
});

export async function startGateway(
  env: IgnisEnv = "dev",
  check = async () => {},
  options: Partial<
    Pick<
      GatewayOptions,
      | "asr"
      | "systemAsr"
      | "limits"
      | "model"
      | "decision"
      | "slow"
      | "pageSize"
      | "speech"
      | "practice"
      | "people"
      | "signIn"
      | "identity"
      | "limiter"
      | "integrations"
      | "calendar"
      | "packs"
      | "voice"
      | "joinWaitMs"
      | "exports"
      | "cluster"
      | "region"
      | "apiUrl"
      | "pragmatics"
      | "revocation"
      | "demoLogin"
    >
  > = {},
) {
  /** Session expiry reads this clock, which only moves when a test moves it. */
  const clock = { now: 0 };
  const logs: string[] = [];
  const gateway = createGateway({
    region: "sa-east-1",
    env,
    signingKey: KEY,
    people,
    dependencies: { check },
    asr: new FakeAsr(),
    ...(options.revocation ? { revocation: options.revocation } : {}),
    ...options,
    log: createLog((line) => logs.push(line)),
    fastLog: createFastLog((line) => logs.push(line)),
    now: () => clock.now,
  });
  const base = `http://127.0.0.1:${gateway.listen("127.0.0.1", 0)}`;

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

  return {
    sessions: gateway.sessions,
    recheck: gateway.recheck,
    integrationsSettled: gateway.integrationsSettled,
    signInSettled: gateway.signInSettled,
    clock,
    logs,
    base,
    post,
    createSession,
    close: () => gateway.close(),
  };
}

export type Gateway = Awaited<ReturnType<typeof startGateway>>;

/** Retries an assertion until it passes, for state that changes after an event. */
export async function eventually(assert: () => unknown, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await assert();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await Bun.sleep(20);
    }
  }
}

type Sources = ("mic" | "system")[];

export const START = (sources: Sources = ["mic", "system"]): ClientMessage => ({
  type: "session.start",
  mode: "meeting",
  profile: "team",
  meeting_hint: { calendar_event_id: null, join_code: null },
  sources,
  client: { kind: "desktop", version: "1.0.0", os: "linux" },
});

export const STOP: ClientMessage = { type: "session.stop", reason: "user" };

/** D-067: presses the room's button on `device` while a join request waits for it. */
export async function admitted<T>(device: Client, asking: Promise<T>): Promise<T> {
  let seen = device.events.length;
  let done = false;
  const reply = asking.finally(() => {
    done = true;
  });
  while (!done) {
    const fresh = device.events.slice(seen);
    seen += fresh.length;
    if (fresh.some((e) => e.type === "join.requested" && e.payload.count > 0))
      device.send({ type: "join.accept" });
    await Promise.race([reply.catch(() => {}), Bun.sleep(10)]);
  }
  return reply;
}

export class Client {
  readonly events: ServerEvent[] = [];
  readonly socket: WebSocket;
  /** The close code, once closed. */
  readonly closed: Promise<number>;
  /** The binary messages: Ignis's voice (13.1). */
  readonly down: Uint8Array[] = [];
  private waiting: (() => void)[] = [];
  private seen = new Set<ServerEvent>();

  private constructor(url: string, auth: string) {
    this.socket = new WebSocket(url, { headers: { authorization: `Bearer ${auth}` } });
    this.socket.binaryType = "arraybuffer";
    this.closed = new Promise((resolve) => {
      this.socket.addEventListener("close", ({ code }) => resolve(code));
    });
    this.socket.addEventListener("message", ({ data }) => {
      if (typeof data !== "string") {
        this.down.push(new Uint8Array(data as ArrayBuffer));
        return;
      }
      const event: unknown = JSON.parse(data);
      if (!validateServerEvent(event)) throw new Error("event breaks the contract");
      this.events.push(event as ServerEvent);
      for (const wake of this.waiting.splice(0)) wake();
    });
  }

  static async open(url: string, auth: string): Promise<Client> {
    const client = new Client(url, auth);
    await new Promise<void>((resolve, reject) => {
      client.socket.addEventListener("open", () => resolve());
      client.socket.addEventListener("error", () => reject(new Error("the socket failed")));
    });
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
    const pong = new Promise<void>((resolve) => {
      this.socket.addEventListener("pong", () => resolve(), { once: true });
    });
    this.socket.ping();
    await pong;
  }

  async start(sources?: Sources) {
    this.send(START(sources));
    return this.next("session.state");
  }
}

export const frame = (source = 0x01, payload = "opus-bytes") =>
  Buffer.concat([Buffer.from([source, 0, 0, 0, 1]), Buffer.from(payload)]);

/**
 * The status with which the server refused an upgrade. Written on a raw socket: the WebSocket
 * client does not tell the status of a refusal.
 */
export function refused(url: string, auth: string | null): Promise<number> {
  const { hostname, port, pathname, search } = new URL(url);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), hostname, () => {
      socket.write(
        [
          `GET ${pathname}${search} HTTP/1.1`,
          `Host: ${hostname}:${port}`,
          "Connection: Upgrade",
          "Upgrade: websocket",
          "Sec-WebSocket-Version: 13",
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
          ...(auth ? [`Authorization: Bearer ${auth}`] : []),
          "",
          "",
        ].join("\r\n"),
      );
    });
    socket.once("data", (data) => {
      socket.destroy();
      const status = Number(String(data).split(" ")[1]);
      if (status === 101) reject(new Error("the upgrade was accepted"));
      else resolve(status);
    });
    socket.on("error", reject);
  });
}
