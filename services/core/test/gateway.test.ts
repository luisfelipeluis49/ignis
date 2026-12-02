// Integration over a real socket: HTTP routes, stream URLs and session limits.
import { describe, expect, it } from "bun:test";
import { validateErrorBody } from "@ignis/contracts";
import {
  MAX_LIVE_SESSIONS_PER_USER,
  MAX_STOPPED_SESSIONS_PER_USER,
  STOPPED_SESSION_TTL_MS,
  UNCONNECTED_SESSION_TTL_MS,
} from "../src/gateway/sessions.ts";
import { ana, ben, outsider, setupGateway } from "./gateway-helpers.ts";
import { eventually, refused, START, STOP, startGateway, token } from "./helpers.ts";

const { state, say, open } = setupGateway();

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
    expect((await fetch(`${state.gateway.base}/v1/health`)).status).toBe(200);
    expect((await fetch(`${state.gateway.base}/v1/ready`)).status).toBe(200);
  });

  it("answers 503 when a dependency is down", async () => {
    const down = await startGateway("dev", async () => {
      throw new Error("down");
    });
    expect((await fetch(`${down.base}/v1/ready`)).status).toBe(503);
    await down.close();
  });

  it("creates a session and returns its stream URL", async () => {
    const session = await state.gateway.createSession(ana);
    expect(session.stream_url).toBe(
      `${state.gateway.base.replace("http", "ws")}/v1/stream?session=${session.session_id}`,
    );
    expect((await state.gateway.post("/v1/sessions", ana, "")).status).toBe(200);
    expect((await state.gateway.post("/v1/sessions", ana, '{"mode":"meeting"}')).status).toBe(422);
    expect((await state.gateway.post("/v1/sessions", null)).status).toBe(401);
    expect((await state.gateway.post("/v1/sessions", `${ana}x`)).status).toBe(401);
  });

  it("keeps a session to its company and user", async () => {
    const { session_id, stream_url } = await state.gateway.createSession(ana);
    const stop = `/v1/sessions/${session_id}/stop`;
    expect((await state.gateway.post(stop, ben)).status).toBe(403);
    expect((await state.gateway.post(stop, outsider)).status).toBe(404);
    expect((await say(session_id, ben)).status).toBe(403);
    expect((await say(session_id, outsider)).status).toBe(404);
    expect(await refused(stream_url, null)).toBe(401);
    expect(await refused(stream_url, ben)).toBe(403);
    expect(await refused(stream_url, outsider)).toBe(404);
    expect((await state.gateway.post(stop, ana)).status).toBe(204);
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
  const create = (auth = ana) => state.gateway.post("/v1/sessions", auth);
  const stop = (id: string) => state.gateway.post(`/v1/sessions/${id}/stop`, ana);
  const fill = async () => {
    const all = [];
    for (let i = 0; i < MAX_LIVE_SESSIONS_PER_USER; i++)
      all.push(await state.gateway.createSession(ana));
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
      state.gateway.clock.now += 1;
      await stop((await state.gateway.createSession(ana)).session_id);
    }
    expect(await oldest.client.closed).toBe(1000);
    expect(state.gateway.sessions.size).toBeLessThanOrEqual(MAX_STOPPED_SESSIONS_PER_USER + 1);
    expect((await stop(oldest.session.session_id)).status).toBe(404);
  });

  it("evicts a stopped session after its time limit", async () => {
    const { session, client } = await open();
    await client.start();
    client.send(STOP); // stopped over the socket
    await client.next("session.state");
    state.gateway.clock.now += STOPPED_SESSION_TTL_MS - 1;
    state.gateway.sessions.sweep();
    expect(state.gateway.sessions.size).toBe(1);
    state.gateway.clock.now += 1;
    state.gateway.sessions.sweep();
    expect(state.gateway.sessions.size).toBe(0);
    expect(await client.closed).toBe(1000);
    expect((await stop(session.session_id)).status).toBe(404);
  });

  it("evicts a session never connected, which frees the cap", async () => {
    const [first] = await fill();
    state.gateway.clock.now += UNCONNECTED_SESSION_TTL_MS - 1;
    expect((await create()).status).toBe(429);
    state.gateway.clock.now += 1;
    expect(await refused(first?.stream_url ?? "", ana)).toBe(404);
    expect((await create()).status).toBe(200);
    expect(state.gateway.sessions.size).toBe(1);
  });

  it("keeps a connected session, and evicts it only some time after its socket is gone", async () => {
    const { client } = await open();
    state.gateway.clock.now += UNCONNECTED_SESSION_TTL_MS * 10;
    state.gateway.sessions.sweep();
    expect(state.gateway.sessions.size).toBe(1);
    client.socket.close();
    await eventually(() => expect(state.gateway.logs.join("")).toContain("socket_closed"));
    state.gateway.clock.now += UNCONNECTED_SESSION_TTL_MS - 1;
    state.gateway.sessions.sweep();
    expect(state.gateway.sessions.size).toBe(1);
    state.gateway.clock.now += 1;
    state.gateway.sessions.sweep();
    expect(state.gateway.sessions.size).toBe(0);
  });
});
