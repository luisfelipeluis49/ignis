// Integration over a real socket.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { validateErrorBody } from "@ignis/contracts";
import {
  MAX_LIVE_SESSIONS_PER_USER,
  MAX_STOPPED_SESSIONS_PER_USER,
  STOPPED_SESSION_TTL_MS,
  UNCONNECTED_SESSION_TTL_MS,
} from "../src/gateway/sessions.ts";
import {
  ANA,
  BEN,
  Client,
  eventually,
  frame,
  type Gateway,
  KEY,
  refused,
  START,
  STOP,
  startGateway,
  token,
} from "./helpers.ts";

const ana = token("usr_ana");
const ben = token("usr_ben");
const outsider = token("usr_eve", "cmp_other");

let gateway: Gateway;
beforeEach(async () => {
  gateway = await startGateway();
});
afterEach(async () => {
  await gateway.close();
});

const say = (id: string, auth: string, speaker = ANA, text = "hello", source = "mic") =>
  gateway.post(
    `/v1/dev/sessions/${id}/say`,
    auth,
    JSON.stringify({ text, speaker_user_id: speaker, source }),
  );

async function open(auth = ana) {
  const session = await gateway.createSession(auth);
  return { session, client: await Client.open(session.stream_url, auth) };
}

describe("M7 contract values a desktop session does not get", () => {
  it("refuses a desktop voice_enrol, the room source and seat.claim", async () => {
    const { client } = await open();
    const unserved = [
      { ...START(), mode: "voice_enrol" },
      { ...START(), sources: ["room"] },
      { type: "seat.claim" },
    ];
    for (const message of unserved) {
      client.send(JSON.stringify(message));
      expect((await client.next("error")).payload.code).toBe("invalid_message");
    }
    await client.start();
  });
});

describe("HTTP", () => {
  it("answers health and ready", async () => {
    expect((await fetch(`${gateway.base}/v1/health`)).status).toBe(200);
    expect((await fetch(`${gateway.base}/v1/ready`)).status).toBe(200);
  });

  it("answers 503 when a dependency is down", async () => {
    const down = await startGateway("dev", async () => {
      throw new Error("down");
    });
    expect((await fetch(`${down.base}/v1/ready`)).status).toBe(503);
    await down.close();
  });

  it("creates a session and returns its stream URL", async () => {
    const session = await gateway.createSession(ana);
    expect(session.stream_url).toBe(
      `${gateway.base.replace("http", "ws")}/v1/stream?session=${session.session_id}`,
    );
    expect((await gateway.post("/v1/sessions", ana, "")).status).toBe(200);
    expect((await gateway.post("/v1/sessions", ana, '{"mode":"meeting"}')).status).toBe(422);
    expect((await gateway.post("/v1/sessions", null)).status).toBe(401);
    expect((await gateway.post("/v1/sessions", `${ana}x`)).status).toBe(401);
  });

  it("keeps a session to its company and user", async () => {
    const { session_id, stream_url } = await gateway.createSession(ana);
    const stop = `/v1/sessions/${session_id}/stop`;
    expect((await gateway.post(stop, ben)).status).toBe(403);
    expect((await gateway.post(stop, outsider)).status).toBe(404);
    expect((await say(session_id, ben)).status).toBe(403);
    expect((await say(session_id, outsider)).status).toBe(404);
    expect(await refused(stream_url, null)).toBe(401);
    expect(await refused(stream_url, ben)).toBe(403);
    expect(await refused(stream_url, outsider)).toBe(404);
    expect((await gateway.post(stop, ana)).status).toBe(204);
    expect(await refused(stream_url, ana)).toBe(409);
  });

  it("has no say route outside dev", async () => {
    for (const env of ["staging", "prod"] as const) {
      const other = await startGateway(env);
      const own = token("usr_ana", "cmp_dev", env);
      const { session_id, stream_url } = await other.createSession(own);
      expect(stream_url.startsWith("wss://")).toBe(true);
      const response = await other.post(`/v1/dev/sessions/${session_id}/say`, own, "{}");
      expect(response.status).toBe(404);
      await other.close();
    }
  });
});

describe("stream URL scheme", () => {
  it("follows X-Forwarded-Proto, and the environment without it", async () => {
    for (const [env, proto, scheme] of [
      ["dev", null, "ws"],
      ["dev", "https", "wss"],
      ["staging", null, "wss"],
      ["staging", "http", "ws"],
      ["staging", "https", "wss"],
      ["prod", "http, https", "wss"],
      ["prod", "nonsense", "wss"],
    ] as const) {
      const other = await startGateway(env);
      const response = await fetch(`${other.base}/v1/sessions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token("usr_ana", "cmp_dev", env)}`,
          ...(proto ? { "x-forwarded-proto": proto } : {}),
        },
      });
      const { stream_url } = (await response.json()) as { stream_url: string };
      expect([env, proto, stream_url.split(":")[0]]).toEqual([env, proto, scheme]);
      await other.close();
    }
  });
});

describe("another environment's token", () => {
  it("is refused, on the API and on the stream, with the same key and region", async () => {
    const staging = await startGateway("staging");
    for (const env of ["dev", "prod"] as const) {
      const other = token("usr_ana", "cmp_dev", env);
      expect((await staging.post("/v1/sessions", other)).status).toBe(401);
    }
    const own = token("usr_ana", "cmp_dev", "staging");
    const { stream_url } = await staging.createSession(own);
    const url = stream_url.replace(/^wss:/, "ws:");
    expect(await refused(url, ana)).toBe(401);
    await staging.close();
  });
});

describe("stream URL with IGNIS_API_URL", () => {
  /** What the gateway answers to a request that names another host. */
  async function urls(apiUrl: string | undefined, practiceUrl?: string): Promise<string[]> {
    const other = await startGateway("dev", undefined, {
      ...(apiUrl ? { apiUrl } : {}),
      practice: {
        sessions: { create: async () => {} } as never,
        ...(practiceUrl ? { url: practiceUrl } : {}),
      },
    });
    const found: string[] = [];
    for (const path of ["/v1/sessions", "/v1/me/practice"]) {
      const response = await fetch(`${other.base}${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${ana}`,
          host: "evil.example.test",
          "x-forwarded-proto": "http",
        },
      });
      found.push(
        ((await response.json()) as { stream_url: string }).stream_url.split("?")[0] ?? "",
      );
    }
    await other.close();
    return found;
  }

  it("is built from it, never from what the client sends", async () => {
    expect(await urls("https://api.example.test")).toEqual([
      "wss://api.example.test/v1/stream",
      "wss://api.example.test/v1/practice/stream",
    ]);
    expect(await urls("http://127.0.0.1:9")).toEqual([
      "ws://127.0.0.1:9/v1/stream",
      "ws://127.0.0.1:9/v1/practice/stream",
    ]);
    expect((await urls("https://api.example.test", "wss://practice.example.test"))[1]).toBe(
      "wss://practice.example.test/v1/practice/stream",
    );
  });

  it("follows the Host header without it, as before", async () => {
    expect(await urls(undefined)).toEqual([
      "ws://evil.example.test/v1/stream",
      "ws://evil.example.test/v1/practice/stream",
    ]);
  });
});

describe("session limits", () => {
  const create = (auth = ana) => gateway.post("/v1/sessions", auth);
  const stop = (id: string) => gateway.post(`/v1/sessions/${id}/stop`, ana);
  const fill = async () => {
    const all = [];
    for (let i = 0; i < MAX_LIVE_SESSIONS_PER_USER; i++) all.push(await gateway.createSession(ana));
    return all;
  };

  it("caps the live sessions of each user", async () => {
    const [first] = await fill();
    const refusal = await create();
    expect(refusal.status).toBe(429);
    expect(validateErrorBody(await refusal.json())).toBe(true);
    expect((await create(ben)).status).toBe(200);
    expect((await create(token("usr_ana", "cmp_other"))).status).toBe(200);
    await stop(first?.session_id ?? "");
    expect((await create()).status).toBe(200);
  });

  it("keeps only a few stopped sessions of a user, closing their sockets", async () => {
    const oldest = await open();
    await stop(oldest.session.session_id);
    for (let i = 0; i < 20; i++) {
      gateway.clock.now += 1;
      await stop((await gateway.createSession(ana)).session_id);
    }
    expect(await oldest.client.closed).toBe(1000);
    expect(gateway.sessions.size).toBeLessThanOrEqual(MAX_STOPPED_SESSIONS_PER_USER + 1);
    expect((await stop(oldest.session.session_id)).status).toBe(404);
  });

  it("evicts a stopped session after its time limit", async () => {
    const { session, client } = await open();
    await client.start();
    client.send(STOP); // stopped over the socket
    await client.next("session.state");
    gateway.clock.now += STOPPED_SESSION_TTL_MS - 1;
    gateway.sessions.sweep();
    expect(gateway.sessions.size).toBe(1);
    gateway.clock.now += 1;
    gateway.sessions.sweep();
    expect(gateway.sessions.size).toBe(0);
    expect(await client.closed).toBe(1000);
    expect((await stop(session.session_id)).status).toBe(404);
  });

  it("evicts a session never connected, which frees the cap", async () => {
    const [first] = await fill();
    gateway.clock.now += UNCONNECTED_SESSION_TTL_MS - 1;
    expect((await create()).status).toBe(429);
    gateway.clock.now += 1;
    expect(await refused(first?.stream_url ?? "", ana)).toBe(404);
    expect((await create()).status).toBe(200);
    expect(gateway.sessions.size).toBe(1);
  });

  it("keeps a connected session, and evicts it only some time after its socket is gone", async () => {
    const { client } = await open();
    gateway.clock.now += UNCONNECTED_SESSION_TTL_MS * 10;
    gateway.sessions.sweep();
    expect(gateway.sessions.size).toBe(1);
    client.socket.close();
    await eventually(() => expect(gateway.logs.join("")).toContain("socket_closed"));
    gateway.clock.now += UNCONNECTED_SESSION_TTL_MS - 1;
    gateway.sessions.sweep();
    expect(gateway.sessions.size).toBe(1);
    gateway.clock.now += 1;
    gateway.sessions.sweep();
    expect(gateway.sessions.size).toBe(0);
  });
});

describe("stream", () => {
  it("starts, transcribes what was said and stops, counting seq by one", async () => {
    const { session, client } = await open();
    const state = await client.start();
    expect(state.payload).toMatchObject({ status: "active", mode: "meeting", profile: "team" });

    expect((await say(session.session_id, ana)).status).toBe(204);
    const line = await client.next("transcript.line");
    expect(line.payload).toMatchObject({
      text: "hello",
      final: true,
      speaker: { user_id: ANA },
    });

    client.send(STOP);
    expect((await client.next("session.state")).payload.status).toBe("stopped");
    expect(client.events.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect((await say(session.session_id, ana)).status).toBe(409);
  });

  it("refuses say before start, for an undeclared source and with a bad body", async () => {
    const { session, client } = await open();
    expect((await say(session.session_id, ana)).status).toBe(409);
    await client.start(["mic"]);
    expect((await say(session.session_id, ana, ANA, "hi", "system")).status).toBe(409);
    const path = `/v1/dev/sessions/${session.session_id}/say`;
    expect((await gateway.post(path, ana, "{}")).status).toBe(422);
  });

  it("sends session.state to the socket on an HTTP stop", async () => {
    const { session, client } = await open();
    await client.start();
    await gateway.post(`/v1/sessions/${session.session_id}/stop`, ana);
    expect((await client.next("session.state")).payload.status).toBe("stopped");
    client.send(START());
    expect((await client.next("error")).payload.code).toBe("session_stopped");
  });

  it("gives a second user nothing of the first user's transcript", async () => {
    const first = await open(ana);
    const second = await open(ben);
    await first.client.start();
    await second.client.start();
    // A sentence attributed to someone else reaches neither of them.
    await say(first.session.session_id, ana, BEN, "ben said this");
    await say(first.session.session_id, ana, ANA, "only for ana");
    await first.client.next("transcript.line");
    await first.client.settled();
    await second.client.settled();
    expect(second.client.events.map((event) => event.type)).toEqual(["session.state"]);
    const lines = first.client.events.filter((event) => event.type === "transcript.line");
    expect(lines.map((event) => event.payload)).toMatchObject([{ text: "only for ana" }]);
  });

  it("does not attribute system audio to the session user, and keeps it nowhere", async () => {
    const { session, client } = await open();
    await client.start();
    // Whoever the request names as the speaker.
    for (const speaker of [ANA, BEN]) {
      const text = `zqxother ${speaker}`;
      expect((await say(session.session_id, ana, speaker, text, "system")).status).toBe(204);
      expect((await client.next("transcript.line")).payload).toMatchObject({
        text,
        speaker: { user_id: null, label: "Other speaker 1" },
      });
    }
    expect(gateway.logs.join("")).not.toContain("zqxother");
  });

  it("accepts frames only between start and stop, from declared sources", async () => {
    const { client } = await open();
    const { frames } = gateway.sessions;
    client.socket.send(frame());
    client.socket.send(frame());
    expect((await client.next("error")).payload.code).toBe("not_active");
    await client.settled();
    expect(frames).toEqual({ accepted: 0, rejected: 2 });
    // Reported once, not once per frame.
    expect(client.events).toHaveLength(1);

    await client.start(["mic"]);
    client.socket.send(frame(0x01));
    client.socket.send(frame(0x02)); // not declared
    client.socket.send(frame(0x10)); // downstream only
    client.socket.send(Buffer.from([0x01, 0, 0])); // shorter than the header
    expect((await client.next("error")).payload.code).toBe("invalid_frame");
    await client.settled();
    expect(frames).toEqual({ accepted: 1, rejected: 5 });

    client.send(STOP);
    client.socket.send(frame());
    await client.settled();
    expect(frames).toEqual({ accepted: 1, rejected: 6 });
  });

  it("does not stay active after its socket closes", async () => {
    const { session, client } = await open();
    await client.start();
    client.socket.close();
    await client.closed;
    await eventually(async () => expect((await say(session.session_id, ana)).status).toBe(409));
    const again = await Client.open(session.stream_url, ana);
    again.socket.send(frame());
    expect((await again.next("error")).payload.code).toBe("not_active");
  });

  it("closes a socket that sends an oversized message", async () => {
    const { client } = await open();
    await client.start();
    client.socket.send(Buffer.alloc(64 * 1024, 1));
    expect(await client.closed).toBe(1009);
  });
});

describe("privacy", () => {
  const SENTINEL = "zqxsentinelzqx";

  it("writes no user text to any log, on success or error paths", async () => {
    const written: string[] = [];
    const originals = [process.stdout.write, process.stderr.write] as const;
    const capture = (chunk: unknown) => {
      written.push(String(chunk));
      return true;
    };
    process.stdout.write = capture as typeof process.stdout.write;
    process.stderr.write = capture as typeof process.stderr.write;
    // Bun's console does not go through process.stdout.write.
    const methods = ["log", "info", "warn", "error", "debug", "trace"] as const;
    const consoles = methods.map((name) => console[name]);
    for (const name of methods)
      console[name] = (...args: unknown[]) => void capture(args.join(" "));
    try {
      const { session, client } = await open();
      const id = session.session_id;
      const path = `/v1/dev/sessions/${id}/say`;
      client.socket.send(frame(0x01, SENTINEL)); // before start
      await client.start();
      client.socket.send(frame(0x01, SENTINEL)); // accepted
      client.socket.send(frame(0x77, SENTINEL)); // invalid
      await say(id, ana, ANA, SENTINEL);
      await client.next("transcript.line");
      await say(id, ana, SENTINEL, SENTINEL);
      await gateway.post(path, ana, `{"text": "${SENTINEL}`); // malformed
      await gateway.post(path, ana, SENTINEL);
      await gateway.post(path, ana, JSON.stringify({ [SENTINEL]: SENTINEL })); // invalid
      await gateway.post(path, ana, JSON.stringify({ text: SENTINEL.repeat(2000) })); // too large
      await gateway.post(path, SENTINEL, "{}");
      await gateway.post("/v1/sessions", ana, JSON.stringify({ [SENTINEL]: 1 }));
      await gateway.post(`/v1/sessions/${SENTINEL}/stop`, ana);
      await fetch(`${gateway.base}/${SENTINEL}?q=${SENTINEL}`);
      await fetch(`${gateway.base}/v1/health`, { method: "POST", body: SENTINEL });
      await refused(`${session.stream_url}${SENTINEL}`, ana);
      client.send(SENTINEL); // not JSON
      client.send(JSON.stringify({ type: SENTINEL }));
      client.send(JSON.stringify({ type: "session.stop", reason: "x", [SENTINEL]: 1 }));
      client.send({ type: "session.stop", reason: SENTINEL });
      client.socket.send(frame(0x01, SENTINEL)); // after stop
      await client.settled();
      // Nothing the client sent comes back in an error event either.
      const errors = client.events.filter((event) => event.type === "error");
      expect(errors.length).toBeGreaterThan(0);
      expect(JSON.stringify(errors)).not.toContain(SENTINEL);
    } finally {
      [process.stdout.write, process.stderr.write] = originals;
      methods.forEach((name, i) => {
        console[name] = consoles[i] as typeof console.log;
      });
    }
    const all = [...gateway.logs, ...written].join("");
    expect(gateway.logs.length).toBeGreaterThan(10);
    expect(all).not.toContain(SENTINEL);
    expect(all).not.toContain(Buffer.from(SENTINEL).toString("base64"));
    expect(all).not.toContain([...Buffer.from(SENTINEL)].join(","));
    expect(all).not.toContain(ana);
  });

  // Bun can print from native code, which no capture inside the process sees: this runs the real
  // entry point and reads everything it writes.
  it("prints no user text from the running gateway, which starts and stops", async () => {
    const child = Bun.spawn(
      [process.execPath, "--no-env-file", "--no-install", "src/gateway/main.ts"],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        env: {
          PATH: process.env.PATH ?? "",
          IGNIS_ENV: "dev",
          HOST: "127.0.0.1",
          PORT: "0",
          DATABASE_URL: `postgresql://u:${SENTINEL}@127.0.0.1:1/db`,
          REDIS_URL: "redis://127.0.0.1:1",
          SESSION_SIGNING_KEY: KEY,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const errors = new Response(child.stderr).text();
    const reader = child.stdout.getReader();
    let output = "";
    const readUntil = async (found: () => boolean) => {
      while (!found()) {
        const { done, value } = await reader.read();
        if (done) return;
        output += new TextDecoder().decode(value);
      }
    };
    await readUntil(() => /"listening".*\n/.test(output));
    const port = Number(/"port":(\d+)/.exec(output)?.[1]);
    const base = `http://127.0.0.1:${port}`;

    const headers = { authorization: `Bearer ${ana}`, "content-type": "application/json" };
    const post = (path: string, body: string) =>
      fetch(`${base}${path}`, { method: "POST", headers, body });
    expect((await fetch(`${base}/v1/ready`)).status).toBe(503);
    expect((await post("/v1/sessions", `{"a": "${SENTINEL}`)).status).toBe(400);
    expect((await post("/v1/sessions", SENTINEL.repeat(2000))).status).toBe(413);
    expect((await post("/v1/sessions", SENTINEL.repeat(100_000))).status).toBe(413);
    // No database, so nobody can be looked up: refused, and the failure is logged by code. What a
    // signed-in person sends the running gateway is in identity.test.ts.
    expect((await post("/v1/sessions", "")).status).toBe(503);
    const raw = connect(port, "127.0.0.1", () =>
      raw.write(`GET /${SENTINEL} HTTP/1.1\r\nHost: ${SENTINEL} x\r\nConnection: close\r\n\r\n`),
    );
    await new Promise((resolve) => raw.on("data", () => {}).on("close", resolve));

    child.kill("SIGTERM");
    await readUntil(() => false);
    expect(await child.exited).toBe(0);
    const all = output + (await errors);
    expect(all).toContain('"stopped"');
    expect(all).not.toContain(SENTINEL);
    expect(all).toContain('"auth_unavailable"');
    expect(all).not.toContain(ana);
  });

  it("does not start outside dev with the fake recogniser, and says why without values", async () => {
    const child = Bun.spawn(
      [process.execPath, "--no-env-file", "--no-install", "src/gateway/main.ts"],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        env: {
          PATH: process.env.PATH ?? "",
          IGNIS_ENV: "staging",
          PORT: "0",
          DATABASE_URL: `postgresql://u:${SENTINEL}@127.0.0.1:1/db`,
          REDIS_URL: "redis://127.0.0.1:1",
          SESSION_SIGNING_KEY: KEY,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [output, errors, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect(code).toBe(1);
    expect(errors).toContain("IGNIS_ASR_ENGINE");
    expect(output + errors).not.toContain(SENTINEL);
    expect(output + errors).not.toContain(KEY);
    expect(output).not.toContain('"listening"');
  });

  it("gives the audio path no way to write to disk or the console", () => {
    const src = new URL("../src/", import.meta.url);
    const files = ["gateway", "asr"].flatMap((dir) =>
      readdirSync(new URL(`${dir}/`, src)).map((name) => new URL(`${dir}/${name}`, src)),
    );
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      expect(readFileSync(file, "utf8")).not.toMatch(
        /node:fs|["']fs(\/promises)?["']|console\.|\bBun\.(write|file|stdout|stderr)\b|from ["']bun["']/,
      );
    }
    // The one exception on that path: it filters console.error and prints nothing of its own.
    const filter = readFileSync(new URL("libopus.ts", src), "utf8");
    expect(filter).not.toMatch(/node:fs|["']fs(\/promises)?["']|\bBun\.|console\.(?!error\b)/);
    expect(filter).not.toMatch(/console\.error\(/);
  });
});

describe("a web page's socket (13.1, D-063)", () => {
  /** The first event after session.start, or null when the upgrade is refused. */
  const connect = async (protocols: string[]) => {
    const { stream_url } = await gateway.createSession(ana);
    const socket = new WebSocket(stream_url, protocols);
    const first = await new Promise<{ type: string } | null>((resolve) => {
      socket.addEventListener("open", () => socket.send(JSON.stringify(START(["mic"]))));
      socket.addEventListener("message", ({ data }) => resolve(JSON.parse(String(data))));
      socket.addEventListener("close", () => resolve(null));
    });
    return { socket, first };
  };

  it("takes the token from a subprotocol, answers ignis.v1 and logs neither", async () => {
    for (const protocols of [
      ["ignis.v1", `ignis.token.${ana}`],
      [`ignis.token.${ana}`, "ignis.v1"],
    ]) {
      const { socket, first } = await connect(protocols);
      expect(first?.type).toBe("session.state");
      expect(socket.protocol).toBe("ignis.v1");
      socket.close();
    }
    await eventually(() => expect(gateway.logs.join("")).toContain("socket_closed"));
    const logs = gateway.logs.join("");
    expect(logs).not.toContain(ana);
    expect(logs).not.toContain("ignis.token");
  });

  it("refuses a bad token, an outsider's, and one offered without the version", async () => {
    for (const protocols of [
      ["ignis.v1", "ignis.token.nonsense"],
      ["ignis.v1", `ignis.token.${outsider}`],
      [`ignis.token.${ana}`],
      ["ignis.v1"],
    ]) {
      expect((await connect(protocols)).first).toBeNull();
    }
    expect(gateway.logs.join("")).not.toContain(ana);
  });
});
