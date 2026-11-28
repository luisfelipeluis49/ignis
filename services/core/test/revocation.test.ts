import { afterEach, describe, expect, it } from "bun:test";
import { FakeAsr } from "../src/asr/fake.ts";
import { signToken, verifyTokenDetails } from "../src/auth.ts";
import { devId } from "../src/dev/ids.ts";
import { memoryTokenRevocation, valkeyTokenRevocation } from "../src/gateway/revocation.ts";
import { webAppPath } from "../src/gateway/signin.ts";
import { createLog } from "../src/log.ts";
import { FakeModel } from "../src/models/fake.ts";
import { createPracticeLog } from "../src/practice/log.ts";
import { MemoryPracticeSessions } from "../src/practice/registry.ts";
import { buildScene } from "../src/practice/scene.ts";
import { createPracticeServer } from "../src/practice/server.ts";
import { FakeTts } from "../src/tts/fake.ts";
import { KEY, people, startGateway, token } from "./helpers.ts";

const close: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (close.length) await close.pop()?.();
});

describe("memoryTokenRevocation", () => {
  it("revokes until the token TTL expires and ignores non-positive TTLs", async () => {
    let now = 1_000_000;
    const store = memoryTokenRevocation(() => now);
    await store.revoke("jti-zero", 0);
    await store.revoke("jti-neg", -5);
    expect(await store.isRevoked("jti-zero")).toBe(false);
    expect(await store.isRevoked("jti-neg")).toBe(false);

    await store.revoke("jti-live", 10);
    expect(await store.isRevoked("jti-live")).toBe(true);
    now += 9_999;
    expect(await store.isRevoked("jti-live")).toBe(true);
    now += 1;
    expect(await store.isRevoked("jti-live")).toBe(false);
  });
});

describe("POST /v1/auth/sign-out & gateway revocation", () => {
  it("revokes only the signed-out token on HTTP and WebSocket routes and allows web CORS", async () => {
    expect(webAppPath("/v1/auth/sign-out")).toBe(true);
    const revocation = memoryTokenRevocation();
    const gw = await startGateway("dev", undefined, {
      revocation,
      signIn: {
        email: null,
        url: "https://app.example.test",
        limiter: { take: async () => true, close: async () => {} },
      },
    });
    close.push(() => gw.close());

    const tokenA = token("usr_ana");
    const tokenB = token("usr_ana");

    const before = await gw.post("/v1/sessions", tokenA);
    expect(before.status).toBe(200);

    const signOut = await fetch(`${gw.base}/v1/auth/sign-out`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokenA}`,
        origin: "https://app.example.test",
      },
    });
    expect(signOut.status).toBe(204);
    expect(signOut.headers.get("access-control-allow-origin")).toBe("https://app.example.test");

    const afterHttp = await gw.post("/v1/sessions", tokenA);
    expect(afterHttp.status).toBe(401);

    const secondSignOut = await fetch(`${gw.base}/v1/auth/sign-out`, {
      method: "POST",
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(secondSignOut.status).toBe(401);

    const otherTokenSession = await gw.post("/v1/sessions", tokenB);
    expect(otherTokenSession.status).toBe(200);

    // WebSocket session stream rejects revoked tokenA on upgrade.
    const { session_id } = await gw.createSession(tokenB);
    const wsStatus = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(
        `${gw.base.replace("http", "ws")}/v1/sessions/${session_id}/stream`,
        ["ignis.v1", `ignis.token.${tokenA}`],
      );
      ws.addEventListener("open", () => {
        ws.close();
        reject(new Error("revoked token should not open socket"));
      });
      ws.addEventListener("error", () => resolve(401));
    });
    expect(wsStatus).toBe(401);
  });

  it("supports data-only tokens for sign-out and fails closed (503) when store throws", async () => {
    const gw = await startGateway("dev", undefined, {
      people: async ({ company_id, user_id, role }) => ({
        company_id,
        user_id,
        email: `${user_id}@dev.invalid`,
        display_name: user_id,
        role,
        native_language: "pt-BR",
        learning_language: "en",
        team: null,
        status: "deactivated",
      }),
    });
    close.push(() => gw.close());

    const dataToken = signToken(
      { company_id: devId("cmp_dev"), user_id: devId("usr_ana"), role: "member" },
      KEY,
      "sa-east-1",
      "dev",
      600,
      "data",
    );
    const first = await gw.post("/v1/auth/sign-out", dataToken);
    expect(first.status).toBe(204);
    const second = await gw.post("/v1/auth/sign-out", dataToken);
    expect(second.status).toBe(401);

    const brokenGw = await startGateway("dev", undefined, {
      revocation: {
        async revoke() {
          throw new Error("valkey down");
        },
        async isRevoked() {
          throw new Error("valkey down");
        },
        async close() {},
      },
    });
    close.push(() => brokenGw.close());
    const errRes = await brokenGw.post("/v1/sessions", token("usr_ana"));
    expect(errRes.status).toBe(503);
  });
});

describe("practice server revocation", () => {
  it("rejects revoked bearer tokens on practice HTTP routes", async () => {
    const revocation = memoryTokenRevocation();
    const quiet = createLog(() => {});
    const server = createPracticeServer({
      region: "sa-east-1",
      env: "dev",
      signingKey: KEY,
      people,
      sessions: new MemoryPracticeSessions(),
      revocation,
      asr: new FakeAsr(),
      model: new FakeModel(),
      tts: new FakeTts(quiet),
      voices: { en: "fake", "pt-BR": "fake" },
      voiceModels: null,
      scene: async (_identity, session_id) => ({
        session_id,
        native_language: "pt-BR",
        learning_language: "en",
        ...buildScene({ learning_language: "en", cards: [], moments: [], mistakes: [], past: [] }),
        history: [],
        phase: "scene",
        said_targets: [],
      }),
      log: quiet,
      practiceLog: createPracticeLog(() => {}),
      frameMs: 0,
    });
    const port = server.listen("127.0.0.1", 0);
    close.push(() => server.close());

    const revocable = token("usr_ana");
    const jti = verifyTokenDetails(revocable, KEY, "sa-east-1", "dev")?.jti;
    if (!jti) throw new Error("missing jti");
    await revocation.revoke(jti, 600);
    const res = await fetch(
      `http://127.0.0.1:${port}/v1/dev/sessions/00000000-0000-7000-8000-000000000001/say`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${revocable}`, "content-type": "application/json" },
        body: JSON.stringify({ text: "hello" }),
      },
    );
    expect(res.status).toBe(401);
  });
});

const redisUrl = process.env.REDIS_URL;
describe.skipIf(!redisUrl)("valkeyTokenRevocation", () => {
  it("persists revoked jti in Valkey with TTL", async () => {
    const quiet = createLog(() => {});
    const prefix = `ignis-test-${Date.now()}`;
    const store = valkeyTokenRevocation(redisUrl as string, quiet, prefix);
    close.push(() => store.close());
    const id = "00000000-0000-7000-8000-000000000abc";
    expect(await store.isRevoked(id)).toBe(false);
    await store.revoke(id, 30);
    expect(await store.isRevoked(id)).toBe(true);
  });
});
