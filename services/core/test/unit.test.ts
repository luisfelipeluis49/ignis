import { describe, expect, it } from "bun:test";
import { FakeAsr } from "../src/asr/fake.ts";
import { bearerDetails, signToken, verifyToken, verifyTokenDetails } from "../src/auth.ts";
import {
  loadApiUrl,
  loadDevTls,
  loadGatewayConfig,
  requireTrainingOff,
  TRAINING_OFF_VARIABLES,
} from "../src/config.ts";
import { devId } from "../src/dev/ids.ts";
import { createLog } from "../src/log.ts";
import { FakeModel } from "../src/models/fake.ts";
import { connectDependencies } from "../src/storage/ready.ts";
import { eventually, KEY } from "./helpers.ts";

const identity = {
  company_id: devId("cmp_dev"),
  user_id: devId("usr_ana"),
  role: "member",
} as const;

describe("tokens", () => {
  it("round-trips an identity with unique UUID jti claims", () => {
    const first = signToken(identity, KEY, "sa-east-1", "dev");
    const second = signToken(identity, KEY, "sa-east-1", "dev");
    expect(verifyToken(first, KEY, "sa-east-1", "dev")).toEqual(identity);
    const detailsA = verifyTokenDetails(first, KEY, "sa-east-1", "dev");
    const detailsB = verifyTokenDetails(second, KEY, "sa-east-1", "dev");
    expect(detailsA?.identity).toEqual(identity);
    expect(detailsA?.jti).toMatch(/^[0-9a-f-]{36}$/);
    expect(detailsB?.jti).not.toBe(detailsA?.jti);
    expect(bearerDetails(`Bearer ${first}`, KEY, "sa-east-1", "dev")).toEqual(detailsA);
  });
  it("rejects another key, a changed body, an expired token, invalid jti and noise", () => {
    const good = signToken(identity, KEY, "sa-east-1", "dev");
    const forged = Buffer.from(JSON.stringify({ ...identity, role: "admin", exp: 9e9 }));
    expect(verifyToken(good, `${KEY}x`, "sa-east-1", "dev")).toBeNull();
    expect(
      verifyToken(`${forged.toString("base64url")}.${good.split(".")[1]}`, KEY, "sa-east-1", "dev"),
    ).toBeNull();
    expect(
      verifyToken(signToken(identity, KEY, "sa-east-1", "dev", -1), KEY, "sa-east-1", "dev"),
    ).toBeNull();
    expect(verifyToken("nonsense", KEY, "sa-east-1", "dev")).toBeNull();
  });
});

describe("IGNIS_API_URL", () => {
  const load = (url: string, env: "dev" | "prod") => loadApiUrl({ IGNIS_API_URL: url }, env);

  it("is https with no port and no path outside dev; unset is nothing", () => {
    expect(loadApiUrl({}, "prod")).toBeUndefined();
    expect(load("", "prod")).toBeUndefined();
    expect(load("https://api.example.test", "prod")).toBe("https://api.example.test");
    expect(load("http://127.0.0.1:8080", "dev")).toBe("http://127.0.0.1:8080");
    for (const url of [
      "http://api.example.test",
      "https://api.example.test:8443",
      "https://api.example.test:443",
      "https://api.example.test/",
      "https://user@api.example.test",
      "wss://api.example.test",
    ])
      expect(() => load(url, "prod")).toThrow("IGNIS_API_URL");
  });
});

describe("IGNIS_DEV_TLS_*", () => {
  it("allows cert+key in dev only and rejects partial or non-dev configs", () => {
    expect(loadDevTls({}, "prod")).toBeUndefined();
    expect(
      loadDevTls({ IGNIS_DEV_TLS_CERT: "/a.pem", IGNIS_DEV_TLS_KEY: "/a.key" }, "dev"),
    ).toEqual({ certPath: "/a.pem", keyPath: "/a.key" });
    expect(() =>
      loadDevTls({ IGNIS_DEV_TLS_CERT: "/a.pem", IGNIS_DEV_TLS_KEY: "/a.key" }, "prod"),
    ).toThrow("allowed in dev only");
    expect(() =>
      loadDevTls({ IGNIS_DEV_TLS_CERT: "/a.pem", IGNIS_DEV_TLS_KEY: "/a.key" }, "staging"),
    ).toThrow("allowed in dev only");
    expect(() => loadDevTls({ IGNIS_DEV_TLS_CERT: "/a.pem" }, "dev")).toThrow("must both be set");
    expect(() => loadDevTls({ IGNIS_DEV_TLS_KEY: "/a.key" }, "dev")).toThrow("must both be set");
  });
});

describe("config", () => {
  const env = {
    IGNIS_ENV: "dev",
    DATABASE_URL: "postgresql://x",
    REDIS_URL: "redis://x",
    SESSION_SIGNING_KEY: KEY,
    AWS_REGION: "sa-east-1",
  };
  it("defaults to port 8080", () => {
    expect(loadGatewayConfig(env).port).toBe(8080);
  });
  it("names the variable that is wrong", () => {
    expect(() => loadGatewayConfig({ ...env, IGNIS_ENV: undefined })).toThrow("IGNIS_ENV");
    expect(() => loadGatewayConfig({ ...env, SESSION_SIGNING_KEY: "short" })).toThrow(
      "SESSION_SIGNING_KEY must be at least 32 characters",
    );
    expect(() => loadGatewayConfig({ ...env, IGNIS_ASR_ENGINE: "whisper" })).toThrow(
      "IGNIS_ASR_ENGINE",
    );
    expect(() => loadGatewayConfig({ ...env, IGNIS_ASR_ENGINE: "soniox" })).toThrow(
      "SONIOX_API_KEY",
    );
    expect(() => loadGatewayConfig({ ...env, IGNIS_ASR_ENGINE: "deepgram" })).toThrow(
      "DEEPGRAM_API_KEY",
    );
    expect(() => loadGatewayConfig({ ...env, IGNIS_SESSION_MAX_MINUTES: "0" })).toThrow(
      "IGNIS_SESSION_MAX_MINUTES",
    );
  });
  it.each(["staging", "prod"])("refuses the fake or no recogniser in %s", (IGNIS_ENV) => {
    for (const IGNIS_ASR_ENGINE of [undefined, "", "fake"])
      expect(() => loadGatewayConfig({ ...env, IGNIS_ENV, IGNIS_ASR_ENGINE })).toThrow(
        'IGNIS_ASR_ENGINE must be "deepgram" unless IGNIS_ENV is dev',
      );
    const deepgram = { ...env, IGNIS_ENV, IGNIS_ASR_ENGINE: "deepgram" };
    expect(() => loadGatewayConfig(deepgram)).toThrow("DEEPGRAM_API_KEY");
    expect(loadGatewayConfig({ ...deepgram, DEEPGRAM_API_KEY: "k" }).asr).toEqual({
      engine: "deepgram",
      apiKey: "k",
    });
  });
  it.each(["soniox", "gladia", "elevenlabs", "assemblyai"] as const)(
    "takes %s in dev only, while no engine is chosen",
    (engine) => {
      const keys = { [`${engine.toUpperCase()}_API_KEY`]: "k" };
      const chosen = { ...env, ...keys, IGNIS_ASR_ENGINE: engine };
      expect(loadGatewayConfig(chosen).asr).toEqual({ engine, apiKey: "k" });
      expect(() => loadGatewayConfig({ ...chosen, IGNIS_ENV: "prod" })).toThrow("deepgram");
      // Saying that training is off does not choose an engine.
      const confirmed = Object.fromEntries(
        Object.values(TRAINING_OFF_VARIABLES).map((name) => [name, "confirmed"]),
      );
      expect(() => loadGatewayConfig({ ...chosen, ...confirmed, IGNIS_ENV: "prod" })).toThrow(
        "deepgram",
      );
    },
  );
  it.each(Object.entries(TRAINING_OFF_VARIABLES))(
    "needs a person's word that %s does not train on our data, outside dev",
    (vendor, variable) => {
      expect(() => requireTrainingOff({}, "dev", vendor)).not.toThrow();
      for (const stage of ["staging", "prod"] as const) {
        for (const value of [undefined, "", "true", "false"])
          expect(() => requireTrainingOff({ [variable]: value }, stage, vendor)).toThrow(variable);
        expect(() => requireTrainingOff({ [variable]: "confirmed" }, stage, vendor)).not.toThrow();
      }
    },
  );
  it("reads the recogniser and the session limits", () => {
    expect(loadGatewayConfig(env)).toMatchObject({
      asr: { engine: "fake" },
      limits: { maxMs: 180 * 60_000, silencePauseMs: 10 * 60_000 },
    });
    const config = loadGatewayConfig({
      ...env,
      IGNIS_ASR_ENGINE: "deepgram",
      DEEPGRAM_API_KEY: "k",
      IGNIS_SESSION_MAX_MINUTES: "60",
      IGNIS_SILENCE_PAUSE_MINUTES: "5",
    });
    expect(config).toMatchObject({
      asr: { engine: "deepgram", apiKey: "k" },
      limits: { maxMs: 3_600_000, silencePauseMs: 300_000 },
    });
  });
});

describe("log", () => {
  it("writes only the allowed fields", () => {
    const lines: string[] = [];
    createLog((line) => lines.push(line))("event", { chars: 3, text: "secret" } as never);
    expect(lines.join()).toContain('"chars":3');
    expect(lines.join()).not.toContain("secret");
  });
});

describe("fakes", () => {
  it("fake ASR yields an injected final result and ends on close", async () => {
    const stream = await new FakeAsr().open("en__pt-BR", []);
    const results = stream.results()[Symbol.asyncIterator]();
    stream.inject("hello there");
    expect((await results.next()).value).toMatchObject({ kind: "final", text: "hello there" });
    const end = results.next();
    await stream.close();
    expect((await end).done).toBe(true);
  });
  it("fake model never intervenes", async () => {
    expect((await new FakeModel().judge({}, 100)).intervene).toBe(false);
  });
});

describe("readiness", () => {
  it("fails quickly when Postgres and Valkey are not there", async () => {
    const dependencies = connectDependencies(
      "postgresql://u:p@127.0.0.1:1/db",
      "redis://127.0.0.1:1",
      createLog(() => {}),
    );
    await expect(dependencies.check()).rejects.toThrow();
    await dependencies.close();
  });

  // Skipped only outside CI, where the services may not be there. In CI it must run.
  const configured = Boolean(process.env.DATABASE_URL && process.env.REDIS_URL);
  it.skipIf(!configured && process.env.CI !== "true")(
    "succeeds against real Postgres and Valkey",
    async () => {
      expect(Boolean(process.env.DATABASE_URL), "DATABASE_URL must be set in CI").toBe(true);
      expect(Boolean(process.env.REDIS_URL), "REDIS_URL must be set in CI").toBe(true);
      const dependencies = connectDependencies(
        process.env.DATABASE_URL as string,
        process.env.REDIS_URL as string,
        createLog(() => {}),
      );
      await eventually(() => dependencies.check());
      await dependencies.close();
    },
  );
});

describe("token ids (D-011)", () => {
  const key = "test-only-signing-key-0123456789abcdef";
  const sign = (company_id: string, user_id: string) =>
    signToken({ company_id, user_id, role: "member" }, key, "sa-east-1", "dev");

  it("refuses ids that are not UUIDs", () => {
    expect(verifyToken(sign("cmp_dev", identity.user_id), key, "sa-east-1", "dev")).toBeNull();
    expect(verifyToken(sign(identity.company_id, "usr_ana"), key, "sa-east-1", "dev")).toBeNull();
  });

  it("reads a UUID in any case as lower case", () => {
    const token = sign(identity.company_id.toUpperCase(), identity.user_id.toUpperCase());
    expect(verifyToken(token, key, "sa-east-1", "dev")).toEqual(identity);
  });
});
