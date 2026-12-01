import { afterEach, describe, expect, it } from "bun:test";
import { validateAuthToken } from "@ignis/contracts";
import { bearerDetails } from "../src/auth.ts";
import { ConfigError, loadDemoLoginConfig } from "../src/config.ts";
import { devId } from "../src/dev/ids.ts";
import { type Gateway, KEY, startGateway } from "./helpers.ts";

let gateway: Gateway | undefined;
afterEach(async () => {
  await gateway?.close();
  gateway = undefined;
});

describe("dev-only static demo credential login (D-144)", () => {
  it("loads only in dev and throws outside dev", () => {
    expect(loadDemoLoginConfig({}, "dev")).toBeUndefined();
    expect(loadDemoLoginConfig({}, "prod")).toBeUndefined();
    expect(
      loadDemoLoginConfig({ IGNIS_DEMO_LOGIN_PASSWORD: "secret-demo-password" }, "dev"),
    ).toEqual({ email: "demo_ana@ycombinator.com", password: "secret-demo-password" });
    expect(
      loadDemoLoginConfig(
        { IGNIS_DEMO_LOGIN_EMAIL: "Demo@Example.Test", IGNIS_DEMO_LOGIN_PASSWORD: "p" },
        "dev",
      ),
    ).toEqual({ email: "demo@example.test", password: "p" });
    expect(() => loadDemoLoginConfig({ IGNIS_DEMO_LOGIN_PASSWORD: "p" }, "staging")).toThrow(
      ConfigError,
    );
    expect(() => loadDemoLoginConfig({ IGNIS_DEMO_LOGIN_PASSWORD: "p" }, "prod")).toThrow(
      ConfigError,
    );
  });

  it("answers 404 when unconfigured or outside dev", async () => {
    gateway = await startGateway("dev");
    const off = await gateway.post(
      "/v1/auth/demo",
      null,
      JSON.stringify({ email: "usr_ana@dev.invalid", password: "secret" }),
    );
    expect(off.status).toBe(404);
    await gateway.close();

    gateway = await startGateway("prod", undefined, {
      demoLogin: { email: "usr_ana@dev.invalid", password: "secret" },
    });
    const prod = await gateway.post(
      "/v1/auth/demo",
      null,
      JSON.stringify({ email: "usr_ana@dev.invalid", password: "secret" }),
    );
    expect(prod.status).toBe(404);
  });

  it("issues an admin session token only for matching credentials", async () => {
    gateway = await startGateway("dev", undefined, {
      demoLogin: { email: "usr_ana@dev.invalid", password: "demo-pass-123" },
    });

    const badPass = await gateway.post(
      "/v1/auth/demo",
      null,
      JSON.stringify({ email: "usr_ana@dev.invalid", password: "wrong" }),
    );
    expect(badPass.status).toBe(401);
    expect(await badPass.json()).toEqual({
      code: "invalid_credentials",
      message: "invalid credentials",
    });

    const badEmail = await gateway.post(
      "/v1/auth/demo",
      null,
      JSON.stringify({ email: "other@dev.invalid", password: "demo-pass-123" }),
    );
    expect(badEmail.status).toBe(401);

    const ok = await gateway.post(
      "/v1/auth/demo",
      null,
      JSON.stringify({ email: " USR_ANA@DEV.INVALID ", password: "demo-pass-123" }),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    const body = (await ok.json()) as { token: string; expires_at: string };
    expect(validateAuthToken(body)).toBe(true);
    const claimed = bearerDetails(`Bearer ${body.token}`, KEY, "sa-east-1", "dev");
    expect(claimed?.identity).toEqual({
      company_id: devId("cmp_dev"),
      user_id: devId("usr_ana"),
      role: "admin",
    });
  });

  it("supports CORS preflight and header for /v1/auth/demo from web app origin", async () => {
    gateway = await startGateway("dev", undefined, {
      demoLogin: { email: "usr_ana@dev.invalid", password: "demo-pass-123" },
      signIn: {
        url: "https://ignis.example.test/sign-in",
        email: null,
        limiter: { take: async () => true, close: async () => {} },
      },
    });
    const preflight = await fetch(`${gateway.base}/v1/auth/demo`, {
      method: "OPTIONS",
      headers: { origin: "https://ignis.example.test" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("https://ignis.example.test");
  });
});
