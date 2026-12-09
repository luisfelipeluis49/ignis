// SSO (D-029, D-077) against a real Postgres, with the fake identity service: portal setup,
// sign-in flow, cross-company isolation, sign-in notices and magic-link enforcement.
// Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type CompanySso,
  validateAuthToken,
  validateCompanySso,
  validateErrorBody,
  validateSsoPortalLink,
  validateSsoStarted,
} from "@ignis/contracts";
import { webAppPath } from "../src/gateway/signin.ts";
import { SSO_PER_IP } from "../src/gateway/sso.ts";
import type { Email } from "../src/integrations/email.ts";
import { IdentityError } from "../src/integrations/identity.ts";
import { newUuid } from "../src/storage/index.ts";
import { eventually } from "./helpers.ts";
import {
  codeIn,
  createSsoHarness,
  type SsoHarness,
  ssoEnabled,
  tokenFor,
  URL_OF_WEB_APP,
} from "./sso-helpers.ts";

describe("the web app's SSO paths", () => {
  it("are its own, and the identity service's webhook is not", () => {
    for (const path of ["auth/sso/start", "auth/sso/exchange", "company/sso/portal-link"])
      expect(webAppPath(`/v1/${path}`)).toBe(true);
    expect(webAppPath("/v1/integrations/workos/webhook")).toBe(false);
    expect(webAppPath("/v1/integrations/webhook")).toBe(false);
  });
});

describe.skipIf(!ssoEnabled)("single sign-on", () => {
  let h: SsoHarness;

  beforeAll(async () => {
    h = await createSsoHarness("auth");
  }, 30_000);

  afterAll(async () => {
    await h?.close();
  });

  it("is for admins of Enterprise companies", async () => {
    const { gateway, acme, small, identity, add } = h;
    const member = await add(acme, "plain@acme.test");
    const asks = (auth: string) => [
      gateway.call("GET", "/v1/company/sso", auth),
      gateway.call("PUT", "/v1/company/sso", auth, { required: false }),
      gateway.call("POST", "/v1/company/sso/portal-link", auth, {}),
    ];
    for (const reply of await Promise.all(asks(member.token))) {
      expect(reply.status).toBe(403);
      expect(reply.body).toMatchObject({ code: "admins_only" });
    }
    for (const reply of await Promise.all(asks(tokenFor(small)))) {
      expect(reply.status).toBe(403);
      expect(reply.body).toMatchObject({ code: "enterprise_only" });
    }
    expect((await gateway.call("GET", "/v1/company/sso", null)).status).toBe(401);
    expect(identity.organizations.size).toBe(0);
  });

  it("is set up through a portal link, and required only once it works", async () => {
    const {
      gateway,
      acme,
      globex,
      boss,
      globexBoss,
      orgOf,
      identity,
      secrets,
      ssoStart,
      connection,
    } = h;
    const none = await gateway.call<CompanySso>("GET", "/v1/company/sso", boss);
    expect(none.body).toEqual({ status: "none", required: false, domains: ["acme.test"] });
    expect(validateCompanySso(none.body)).toBe(true);
    const before = await ssoStart("plain@acme.test");
    expect(before.status).toBe(404);
    expect(before.body).toMatchObject({ code: "sso_not_configured" });

    const link = await gateway.call<{ url: string }>(
      "POST",
      "/v1/company/sso/portal-link",
      boss,
      {},
    );
    expect(link.status).toBe(200);
    expect(validateSsoPortalLink(link.body)).toBe(true);
    expect(link.headers.get("cache-control")).toBe("no-store");
    secrets.push(link.body.url);
    expect(identity.organizations.get(orgOf(acme))?.domains).toEqual(["acme.test"]);
    expect(identity.links.at(-1)).toEqual({ organization_id: orgOf(acme), intent: "sso" });
    expect((await gateway.call<CompanySso>("GET", "/v1/company/sso", boss)).body.status).toBe(
      "pending",
    );
    const early = await gateway.call("PUT", "/v1/company/sso", boss, { required: true });
    expect(early.status).toBe(409);
    expect(early.body).toMatchObject({ code: "sso_not_configured" });
    expect((await ssoStart("plain@acme.test")).status).toBe(404);

    expect((await connection(acme, "activated")).status).toBe(204);
    expect((await gateway.call<CompanySso>("GET", "/v1/company/sso", boss)).body.status).toBe(
      "active",
    );
    await gateway.call("POST", "/v1/company/sso/portal-link", boss, {});
    expect(identity.links.at(-1)?.intent).toBe("dsync");
    // Another company sees nothing of it.
    expect((await gateway.call<CompanySso>("GET", "/v1/company/sso", globexBoss)).body).toEqual({
      status: "none",
      required: false,
      domains: ["globex.test"],
    });
    await gateway.call("POST", "/v1/company/sso/portal-link", globexBoss, {});
    expect((await connection(globex, "activated")).status).toBe(204);
  });

  it("signs in a member of the organization's own company, with a state to compare", async () => {
    const { gateway, acme, orgOf, secrets, ssoStart, granted, exchange } = h;
    const started = await ssoStart("anybody@acme.test");
    expect(started.status).toBe(200);
    expect(validateSsoStarted(started.body)).toBe(true);
    const sent = new URL(started.body.redirect_url).searchParams;
    expect(sent.get("organization")).toBe(orgOf(acme));
    expect(sent.get("redirect_uri")).toBe(URL_OF_WEB_APP);
    const state = sent.get("state") as string;
    expect(Buffer.from(state, "base64url").length).toBe(32);
    secrets.push(state, "anybody@acme.test");
    const again = new URL((await ssoStart("anybody@acme.test")).body.redirect_url);
    expect(again.searchParams.get("state")).not.toBe(state);

    const code = granted(acme, "plain@acme.test");
    const signed = await exchange(code);
    expect(signed.status).toBe(200);
    expect(validateAuthToken(signed.body)).toBe(true);
    expect(signed.headers.get("cache-control")).toBe("no-store");
    secrets.push(signed.body.token);
    const me = await gateway.call("GET", "/v1/me", signed.body.token);
    expect(me.body).toMatchObject({ email: "plain@acme.test", company_id: acme.company_id });
    expect((await exchange(code)).status).toBe(401);
    expect((await exchange("made-up")).status).toBe(401);
  });

  it("signs in nobody across companies, by address or by domain", async () => {
    const {
      gateway,
      acme,
      globex,
      boss,
      secrets,
      add,
      person,
      granted,
      exchange,
      query,
      urlFor,
      database,
    } = h;
    await add(acme, "contractor@agency.test");
    secrets.push("guest@acme.test");
    await gateway.call("POST", "/v1/company/guests", boss, {
      email: "guest@acme.test",
      display_name: "Guest",
      native_language: "en",
      learning_language: "pt-BR",
    });
    expect((await person("guest@acme.test"))?.role).toBe("guest");
    await add(globex, "gil@globex.test");
    const members = async () =>
      Number((await query(urlFor(database), "SELECT count(*) AS n FROM users")).rows[0].n);
    const before = await members();
    const refused = [
      // Globex's provider claiming Acme's people.
      granted(globex, "plain@acme.test"),
      granted(globex, "boss@acme.test"),
      // Acme's provider claiming Globex's.
      granted(acme, "gil@globex.test"),
      // Not on a domain of the company, even though the account is its own.
      granted(acme, "contractor@agency.test"),
      granted(acme, "guest@acme.test"),
      // Nobody: sign-in makes no account.
      granted(acme, "stranger@acme.test"),
      granted("org_unknown", "plain@acme.test"),
    ];
    for (const code of refused) expect((await exchange(code)).status).toBe(401);
    // And with a sign-in of the claiming provider's own organization, so that the person is what
    // is refused.
    for (const email of ["plain@acme.test", "boss@acme.test"]) {
      const code = granted(globex, email);
      expect((await exchange(code, "any@globex.test")).status).toBe(401);
    }
    expect(await members()).toBe(before);
  });

  it("needs the state and the flow secret of one sign-in, once", async () => {
    const { acme, secrets, granted, begin, redeem } = h;
    const code = granted(acme, "plain@acme.test");
    const mine = await begin();
    const other = await begin();
    for (const missing of [
      { code },
      { code, state: mine.state },
      { code, flow_secret: mine.flow_secret },
      { code, ...mine, flow_secret: "" },
    ])
      expect((await redeem(missing)).status).toBe(422);
    for (const wrong of [
      { ...mine, flow_secret: other.flow_secret },
      { ...mine, state: other.state },
      { ...mine, state: "made-up" },
      { ...mine, flow_secret: "made-up" },
    ])
      expect((await redeem({ code, ...wrong })).status).toBe(401);
    // None of those spent the sign-in or the code.
    const signed = await redeem({ code, ...mine });
    expect(signed.status).toBe(200);
    secrets.push(signed.body.token);
    const again = { code: granted(acme, "plain@acme.test"), ...mine };
    expect((await redeem(again)).status).toBe(401);
  });

  it("keeps a sign-in ten minutes, as hashes", async () => {
    const { acme, query, urlFor, database, begin, granted, redeem } = h;
    const mine = await begin();
    const rows = await query(
      urlFor(database),
      `SELECT f::text AS row, state_hash = sha256(convert_to($1, 'UTF8')) AS ours,
              extract(epoch FROM expires_at - now())::float8 AS seconds FROM sso_flows f`,
      [mine.state],
    );
    const own = rows.rows.find((row) => row.ours);
    expect(own.seconds).toBeGreaterThan(540);
    expect(own.seconds).toBeLessThanOrEqual(600);
    const all = rows.rows.map((row) => row.row).join();
    expect(all).not.toContain(mine.state);
    expect(all).not.toContain(mine.flow_secret);

    await query(urlFor(database), "UPDATE sso_flows SET expires_at = now() - interval '1 second'");
    const code = granted(acme, "plain@acme.test");
    expect((await redeem({ code, ...mine })).status).toBe(401);
    await begin();
    const left = await query(urlFor(database), "SELECT count(*)::int AS n FROM sso_flows");
    expect(left.rows[0].n).toBe(1);
  });

  it("refuses a code of another organization than the sign-in's", async () => {
    const { acme, globex, begin, granted, redeem } = h;
    const mine = await begin("any@globex.test");
    // A good code for a good person, but the sign-in was Globex's.
    const code = granted(acme, "plain@acme.test");
    expect((await redeem({ code, ...mine })).status).toBe(401);
    const next = { code: granted(globex, "boss@globex.test"), ...mine };
    expect((await redeem(next)).status).toBe(401);
  });

  it("spends the sign-in when the service refuses or cannot be asked", async () => {
    const { acme, identity, begin, granted, redeem } = h;
    const refused = await begin();
    expect((await redeem({ code: "made-up", ...refused })).status).toBe(401);
    const code = granted(acme, "plain@acme.test");
    expect((await redeem({ code, ...refused })).status).toBe(401);

    const failed = await begin();
    const real = identity.exchange;
    identity.exchange = async () => {
      throw new IdentityError("unreachable");
    };
    try {
      expect((await redeem({ code, ...failed })).status).toBe(503);
    } finally {
      identity.exchange = real;
    }
    expect((await redeem({ code, ...failed })).status).toBe(401);
  });

  it("emails the person after each sign-in, in their own language", async () => {
    const {
      acme,
      gateway,
      mail,
      secrets,
      add,
      query,
      urlFor,
      database,
      granted,
      begin,
      redeem,
      exchange,
    } = h;
    const english = await add(acme, "english@acme.test");
    await query(urlFor(database), "UPDATE users SET native_language = 'en' WHERE id = $1", [
      english.user_id,
    ]);
    for (const [email, subject, note] of [
      ["english@acme.test", "New sign-in to Ignis", "contact your company's administrator"],
      ["plain@acme.test", "Novo acesso ao Ignis", "avise o administrador"],
    ] as const) {
      await gateway.signInSettled();
      const sent = mail.length;
      // The provider's spelling of the address is not the one written to.
      const code = granted(acme, email.toUpperCase());
      const flow = await begin();
      const signed = await redeem({ code, ...flow });
      expect(signed.status).toBe(200);
      secrets.push(signed.body.token);
      await gateway.signInSettled();
      expect(mail.length).toBe(sent + 1);
      const message = mail.at(-1) as Email;
      expect(message).toMatchObject({ to: email, subject });
      expect(message.text).toContain(note);
      expect(message.text).toMatch(/\d{4}-\d\d-\d\d \d\d:\d\d UTC/);
      for (const absent of ["http", "@", code, flow.state, flow.flow_secret, signed.body.token])
        expect(message.text).not.toContain(absent);
    }
    // A refused sign-in sends nothing.
    const sent = mail.length;
    expect((await exchange(granted(acme, "stranger@acme.test"))).status).toBe(401);
    await gateway.signInSettled();
    expect(mail.length).toBe(sent);
  });

  it("signs in even when the notice cannot be sent", async () => {
    const { acme, gateway, secrets, granted, exchange, setMailFails } = h;
    setMailFails(true);
    try {
      const signed = await exchange(granted(acme, "plain@acme.test"));
      expect(signed.status).toBe(200);
      secrets.push(signed.body.token);
      await gateway.signInSettled();
      expect(gateway.logs.join("")).toContain("sso_notice_failed");
    } finally {
      setMailFails(false);
    }
  });

  it("limits how often one address may start", async () => {
    const { ssoStart } = h;
    const ip = newUuid();
    for (let i = 0; i < SSO_PER_IP; i++) await ssoStart("plain@acme.test", ip);
    expect((await ssoStart("plain@acme.test", ip)).status).toBe(429);
  });

  it("turns magic links off for the company's domains when SSO is required", async () => {
    const {
      acme,
      gateway,
      storage,
      boss,
      mail,
      secrets,
      magicLink,
      add,
      query,
      urlFor,
      database,
      begin,
      connection,
      ssoStart,
      granted,
      redeem,
    } = h;
    const asked = mail.length;
    expect((await magicLink("plain@acme.test")).status).toBe(202);
    await eventually(() => expect(mail.length).toBe(asked + 1));
    const issued = codeIn(mail.at(-1) as Email);
    secrets.push(issued);

    const saved = await gateway.call<CompanySso>("PUT", "/v1/company/sso", boss, {
      required: true,
    });
    expect(saved.body).toMatchObject({ status: "active", required: true });

    // The same answer whether or not anybody has the address.
    for (const email of ["plain@acme.test", "nobody@acme.test", "PLAIN@ACME.TEST"]) {
      const reply = await magicLink(email);
      expect(reply.status).toBe(403);
      expect(reply.body).toMatchObject({ code: "sso_required" });
      expect(validateErrorBody(reply.body)).toBe(true);
    }
    // D-089: a deactivated person of that domain gets a data link, with the same answer.
    await add(acme, "left@acme.test");
    await query(urlFor(database), "UPDATE users SET status = 'deactivated' WHERE email = $1", [
      "left@acme.test",
    ]);
    const before = mail.length;
    const closed = await magicLink("left@acme.test");
    expect([closed.status, closed.body]).toEqual([403, (await magicLink("no@acme.test")).body]);
    await eventually(() => expect(mail.length).toBe(before + 1));
    expect(mail.at(-1)?.text).toContain("&for=data");
    const data = codeIn(mail.at(-1) as Email);
    secrets.push(data);
    const entered = await gateway.call("POST", "/v1/auth/magic-link/exchange", null, {
      token: data,
    });
    expect(entered.status).toBe(200);

    // A link made before does not work either, and none is made.
    const old = await gateway.call("POST", "/v1/auth/magic-link/exchange", null, { token: issued });
    expect(old.status).toBe(401);
    expect(await storage.signIn.issueSignIn("plain@acme.test", "sa-east-1")).toBeNull();
    // Other domains are not touched.
    const outside = mail.length;
    expect((await magicLink("contractor@agency.test")).status).toBe(202);
    expect((await magicLink("gil@globex.test")).status).toBe(202);
    await eventually(() => expect(mail.length).toBe(outside + 2));

    // Without an active connection nobody is locked out.
    const begun = await begin("plain@acme.test");
    await connection(acme, "deactivated");
    expect((await magicLink("plain@acme.test")).status).toBe(202);
    expect((await ssoStart("plain@acme.test")).status).toBe(404);
    const late = { code: granted(acme, "plain@acme.test"), ...begun };
    expect((await redeem(late)).status).toBe(401);
    await connection(acme, "activated");
    expect((await magicLink("plain@acme.test")).status).toBe(403);
    await gateway.call("PUT", "/v1/company/sso", boss, { required: false });
    expect((await magicLink("other@acme.test")).status).toBe(202);
  });
});
