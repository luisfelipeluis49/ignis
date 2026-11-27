// The identity port (D-029): webhook signatures, what events are read, the WorkOS adapter against
// an injected fetch, and who gets which adapter. No vendor is called, except in the live test,
// which is skipped without keys.
import { describe, expect, it } from "bun:test";
import {
  address,
  FakeIdentity,
  IdentityError,
  identityEvent,
  SIGNATURE_TOLERANCE_MS,
  signWebhook,
  webhookSigned,
} from "../src/integrations/identity.ts";
import { createIdentity } from "../src/integrations/identity-factory.ts";
import { WorkOs } from "../src/integrations/workos.ts";

const KEY = "test-only-webhook-secret";
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

describe("webhook signatures", () => {
  const raw = bytes({ id: "event_1" });
  const now = 1_800_000_000_000;

  it("accepts a fresh one made with the key, and nothing else", () => {
    const header = signWebhook(raw, KEY, now);
    expect(webhookSigned(raw, header, KEY, now)).toBe(true);
    expect(webhookSigned(raw, header.replace(", ", ","), KEY, now)).toBe(true);
    expect(webhookSigned(raw, header, `${KEY}x`, now)).toBe(false);
    expect(webhookSigned(raw, header, null, now)).toBe(false);
    expect(webhookSigned(bytes({ id: "event_2" }), header, KEY, now)).toBe(false);
    expect(webhookSigned(raw, null, KEY, now)).toBe(false);
    expect(webhookSigned(raw, "t=1, v1=zz", KEY, now)).toBe(false);
    // The time is signed too.
    expect(webhookSigned(raw, header.replace(`t=${now}`, `t=${now + 1}`), KEY, now)).toBe(false);
  });

  it("refuses one that is too old or too early", () => {
    for (const at of [now - SIGNATURE_TOLERANCE_MS - 1, now + SIGNATURE_TOLERANCE_MS + 1])
      expect(webhookSigned(raw, signWebhook(raw, KEY, at), KEY, now)).toBe(false);
  });
});

describe("webhook events", () => {
  const event = (name: string, data: Record<string, unknown>) =>
    identityEvent(
      bytes({
        event: name,
        id: "event_1",
        created_at: "2026-11-26T10:00:00.000Z",
        data: { id: "obj_1", organization_id: "org_1", ...data },
      }),
    );

  it("reads a directory user, and nothing of roles or groups", () => {
    const found = event("dsync.user.created", {
      state: "active",
      email: " Ana@Acme.Test ",
      first_name: "Ana",
      last_name: "Souza",
      role: { slug: "admin" },
      updated_at: "2026-11-26T11:00:00.000Z",
    });
    expect(found).toEqual({
      kind: "directory_user",
      event_id: "event_1",
      organization_id: "org_1",
      directory_user_id: "obj_1",
      active: true,
      deleted: false,
      email: "ana@acme.test",
      display_name: "Ana Souza",
      at: new Date("2026-11-26T11:00:00.000Z"),
    });
    for (const state of ["inactive", "suspended"])
      expect(event("dsync.user.updated", { state })).toMatchObject({ active: false });
    expect(event("dsync.user.deleted", { state: "active" })).toMatchObject({
      active: false,
      deleted: true,
    });
  });

  it("ignores what it does not know", () => {
    expect(event("dsync.group.user_added", { state: "active" })).toBe("ignored");
    expect(event("dsync.user.updated", { state: "new_state" })).toBe("ignored");
    expect(event("organization.updated", {})).toBe("ignored");
    expect(event("connection.activated", { organization_id: undefined })).toBe("ignored");
    expect(identityEvent(new TextEncoder().encode("not json"))).toBe("ignored");
    expect(identityEvent(new TextEncoder().encode("null"))).toBe("ignored");
  });

  it("takes as an address only what can be one", () => {
    for (const bad of ["a@b@c.test", "ana", "a b@c.test", "a@b\u0000.test", 7, undefined])
      expect(address(bad)).toBeNull();
  });
});

describe("the WorkOS adapter, against an injected fetch", () => {
  const company = "0199a000-0000-7000-8000-000000000001";
  function adapter(answers: (path: string) => Response) {
    const asked: { url: URL; init: RequestInit }[] = [];
    const port = new WorkOs({
      apiKey: "sk_test_only",
      clientId: "client_test",
      webhookKey: KEY,
      fetch: async (url, init) => {
        asked.push({ url: new URL(url), init });
        return answers(new URL(url).pathname);
      },
    });
    return { port, asked };
  }
  const body = (init: RequestInit) => JSON.parse(init.body as string);

  it("builds the authorization address without an address of anybody", () => {
    const { port, asked } = adapter(() => new Response(null, { status: 500 }));
    const url = new URL(
      port.authorizationUrl({
        organization_id: "org_1",
        redirect: "https://app.test/sign-in",
        state: "s1",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://api.workos.com/sso/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "client_test",
      organization: "org_1",
      redirect_uri: "https://app.test/sign-in",
      state: "s1",
    });
    expect(asked).toEqual([]);
  });

  it("exchanges a code, and tells a bad code from a failure", async () => {
    let status = 200;
    const { port, asked } = adapter(() =>
      Response.json({ profile: { organization_id: "org_1", email: "Ana@acme.test" } }, { status }),
    );
    expect(await port.exchange("c1")).toEqual({
      organization_id: "org_1",
      email: "ana@acme.test",
    });
    expect(asked[0]?.url.pathname).toBe("/sso/token");
    expect(asked[0]?.init.redirect).toBe("error");
    expect(body(asked[0]?.init as RequestInit)).toEqual({
      client_id: "client_test",
      client_secret: "sk_test_only",
      grant_type: "authorization_code",
      code: "c1",
    });
    status = 400;
    expect(await port.exchange("c2")).toBeNull();
    for (status of [401, 500])
      await expect(port.exchange("c3")).rejects.toBeInstanceOf(IdentityError);
  });

  it("refuses a profile without an organization", async () => {
    const { port } = adapter(() => Response.json({ profile: { email: "ana@acme.test" } }));
    expect(await port.exchange("c1")).toBeNull();
  });

  it("makes an organization once, with ids and domains only", async () => {
    const { port, asked } = adapter((path) =>
      path.startsWith("/organizations/external_id/")
        ? new Response(null, { status: 404 })
        : Response.json({ id: "org_1", external_id: company }),
    );
    expect(await port.ensureOrganization(company, ["acme.test"])).toBe("org_1");
    expect(body(asked[1]?.init as RequestInit)).toEqual({
      name: company,
      external_id: company,
      domain_data: [{ domain: "acme.test", state: "verified" }],
    });
    expect(new Headers(asked[1]?.init.headers).get("authorization")).toBe("Bearer sk_test_only");
  });

  it("never takes an organization that is not marked as the company's", async () => {
    const { port } = adapter(() => Response.json({ id: "org_2", external_id: "another" }));
    await expect(port.ensureOrganization(company, ["acme.test"])).rejects.toMatchObject({
      code: "wrong_organization",
    });
  });

  it("asks for a portal link with one intent, and takes only https", async () => {
    let link = "https://setup.workos.test/x";
    const { port, asked } = adapter(() => Response.json({ link }));
    expect(await port.portalLink("org_1", "dsync")).toBe(link);
    expect(asked[0]?.url.pathname).toBe("/portal/generate_link");
    expect(body(asked[0]?.init as RequestInit)).toEqual({
      organization: "org_1",
      intent: "dsync",
    });
    link = "http://setup.workos.test/x";
    await expect(port.portalLink("org_1", "sso")).rejects.toBeInstanceOf(IdentityError);
  });
});

describe("which adapter", () => {
  const keys = { WORKOS_API_KEY: "sk_test_only", WORKOS_CLIENT_ID: "client_test" };

  it("is WorkOS with both keys, the fake in dev, and nothing otherwise", async () => {
    expect(createIdentity({ IGNIS_ENV: "prod", ...keys })).toBeInstanceOf(WorkOs);
    expect(createIdentity({ IGNIS_ENV: "dev" })).toBeInstanceOf(FakeIdentity);
    for (const IGNIS_ENV of ["staging", "prod", undefined]) {
      expect(createIdentity({ IGNIS_ENV })).toBeNull();
      expect(createIdentity({ IGNIS_ENV, WORKOS_API_KEY: "sk_test_only" })).toBeNull();
    }
    // Without a secret every webhook is refused; no code is good unless a test granted it.
    const fake = createIdentity({ IGNIS_ENV: "dev" }) as FakeIdentity;
    const raw = bytes({});
    expect(fake.webhook(raw, signWebhook(raw, KEY))).toBeNull();
    expect(await fake.exchange("anything")).toBeNull();
  });
});

// Live: reaches WorkOS. Skipped without keys. It changes nothing there.
describe("WorkOS, live", () => {
  const apiKey = process.env.WORKOS_API_KEY;
  const clientId = process.env.WORKOS_CLIENT_ID;
  it.skipIf(!apiKey || !clientId)("refuses a made-up code", async () => {
    const options = { apiKey: apiKey as string, clientId: clientId as string, webhookKey: null };
    expect(await new WorkOs(options).exchange("not-a-code")).toBeNull();
  });
});
