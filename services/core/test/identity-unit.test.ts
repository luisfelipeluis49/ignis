import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { loadSignInOrigins } from "../src/config.ts";
import { rateKey } from "../src/gateway/ratelimit.ts";
import { createEmail, FileEmail } from "../src/integrations/email.ts";
import { SesEmail } from "../src/integrations/ses.ts";
import { KEY } from "./helpers.ts";

describe("rate limit keys", () => {
  it("are keyed with the server's key, and carry nothing of the value", () => {
    const made = rateKey(KEY, "link-email", "ana@acme.test");
    expect(made).toMatch(/^link-email:[0-9a-f]{64}$/);
    expect(rateKey(KEY, "link-email", "ana@acme.test")).toBe(made);
    expect(rateKey(`${KEY}x`, "link-email", "ana@acme.test")).not.toBe(made);
    const bare = createHash("sha256").update("ana@acme.test").digest("hex");
    expect(made).not.toContain(bare);
  });
});

describe("other regions' sign-in origins", () => {
  it("are empty by default, and exact https origins otherwise", () => {
    expect(loadSignInOrigins({}).size).toBe(0);
    const two = "https://app.br.test, https://app.eu.test:8443,";
    expect([...loadSignInOrigins({ IGNIS_SIGN_IN_ORIGINS: two })]).toEqual([
      "https://app.br.test",
      "https://app.eu.test:8443",
    ]);
    for (const bad of [
      "*",
      "null",
      "https://*.ignis.test",
      "http://app.br.test",
      "https://app.br.test/",
      "https://app.br.test/sign-in",
      "https://App.br.test",
      "https://app.br.test:443",
      "https://user@app.br.test",
      "app.br.test",
    ])
      expect(() => loadSignInOrigins({ IGNIS_SIGN_IN_ORIGINS: bad })).toThrow(
        "IGNIS_SIGN_IN_ORIGINS",
      );
  });
});

describe("the mail sender", () => {
  const file = { IGNIS_DEV_MAIL_FILE: "mail.jsonl" };
  const ses = {
    IGNIS_EMAIL_FROM: "no-reply@ignis.invalid",
    AWS_REGION: "sa-east-1",
    IGNIS_EMAIL_CONFIGURATION_SET: "ignis-test-mail",
  };

  it("only writes to a file in dev, whatever else is set", () => {
    expect(createEmail({ IGNIS_ENV: "dev", ...file, ...ses })).toBeInstanceOf(FileEmail);
    expect(createEmail({ IGNIS_ENV: "dev", ...ses })).toBeNull();
  });

  it("is SES outside dev, once it has a sender, a region and a configuration set", () => {
    for (const IGNIS_ENV of ["staging", "prod"]) {
      expect(createEmail({ IGNIS_ENV, ...ses })).toBeInstanceOf(SesEmail);
      expect(createEmail({ IGNIS_ENV, ...file })).toBeNull();
      // Without the set that requires TLS, as without the rest, nothing is sent.
      for (const missing of Object.keys(ses))
        expect(createEmail({ IGNIS_ENV, ...ses, [missing]: undefined })).toBeNull();
    }
    expect(createEmail({ ...ses })).toBeNull();
  });

  it("asks SES to send as its API describes, against a local imitation", async () => {
    const asked: { method: string; path: string; signed: string; body: unknown }[] = [];
    let status = 200;
    const imitation = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        asked.push({
          method: request.method,
          path: new URL(request.url).pathname,
          signed: request.headers.get("authorization") ?? "",
          body: await request.json(),
        });
        return status === 200
          ? Response.json({ MessageId: "m-1" })
          : Response.json(
              { message: "no" },
              { status, headers: { "x-amzn-errortype": "MessageRejected" } },
            );
      },
    });
    const set = ses.IGNIS_EMAIL_CONFIGURATION_SET;
    const sender = new SesEmail(ses.IGNIS_EMAIL_FROM, ses.AWS_REGION, set, {
      endpoint: `http://127.0.0.1:${imitation.port}`,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
      maxAttempts: 1,
    });
    const email = { to: "ana@acme.invalid", subject: "Entrar", text: "link" };
    await sender.send(email);
    expect(asked[0]).toMatchObject({
      method: "POST",
      path: "/v2/email/outbound-emails",
      body: {
        FromEmailAddress: ses.IGNIS_EMAIL_FROM,
        ConfigurationSetName: set,
        Destination: { ToAddresses: [email.to] },
        Content: {
          Simple: {
            Subject: { Data: "Entrar", Charset: "UTF-8" },
            Body: { Text: { Data: "link", Charset: "UTF-8" } },
          },
        },
      },
    });
    expect(asked[0]?.signed).toContain("/sa-east-1/ses/aws4_request");
    status = 400;
    await expect(sender.send(email)).rejects.toMatchObject({ name: "MessageRejected" });
    await imitation.stop(true);
  });
});
