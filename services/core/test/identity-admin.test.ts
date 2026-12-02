// Administration, deactivation, and profile/settings enforcement (D-036, D-037, D-043, D-046,
// D-047, D-089, D-092) against a real Postgres and Valkey. Skipped without DATABASE_URL and
// REDIS_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type MembersPage,
  validateCompanySettings,
  validateErrorBody,
  validateMembersPage,
} from "@ignis/contracts";
import { FakeAsr } from "../src/asr/fake.ts";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { createLog } from "../src/log.ts";
import { FakeModel } from "../src/models/fake.ts";
import { MemoryPracticeSessions } from "../src/practice/registry.ts";
import { createPracticeServer } from "../src/practice/server.ts";
import { newUuid } from "../src/storage/index.ts";
import { FakeTts } from "../src/tts/fake.ts";
import type { Job } from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { Client, eventually, KEY, refused } from "./helpers.ts";
import {
  createIdentityHarness,
  type IdentityHarness,
  identityEnabled,
  tokenFor,
} from "./identity-helpers.ts";

describe.skipIf(!identityEnabled)("identity administration and deactivation", () => {
  let h: IdentityHarness;

  beforeAll(async () => {
    h = await createIdentityHarness("admin");
  }, 30_000);

  afterAll(async () => {
    await h?.close();
  });

  it("keeps admin routes to admins, whatever the token claims, and to their company", async () => {
    const { gateway, admin, boss, other, add } = h;
    const mel = await add("mel");
    // A token that claims admin changes nothing: the role is the account's.
    const forged = signToken({ ...mel.scope, role: "admin" }, KEY, "sa-east-1", "dev");
    const settings = (await gateway.call("GET", "/v1/company/settings", admin)).body;
    expect(validateCompanySettings(settings)).toBe(true);
    for (const [method, path, body] of [
      ["GET", "/v1/company/members"],
      ["POST", "/v1/company/members", {}],
      ["PATCH", `/v1/company/members/${boss.user_id}`, { role: "member" }],
      ["GET", "/v1/company/settings"],
      ["PUT", "/v1/company/settings", settings],
    ] as const) {
      const forbidden = await gateway.call(method, path, forged, body);
      expect(forbidden.status).toBe(403);
      expect(validateErrorBody(forbidden.body)).toBe(true);
      expect((await gateway.call(method, path, null, body)).status).toBe(401);
    }

    const list = await gateway.call<MembersPage>("GET", "/v1/company/members", admin);
    expect(validateMembersPage(list.body)).toBe(true);
    expect(list.body.items.map((m) => m.user_id)).toContain(mel.scope.user_id);
    expect(list.body.items.map((m) => m.user_id)).not.toContain(other.user_id);

    const theirs = `/v1/company/members/${mel.scope.user_id}`;
    const outsider = tokenFor(other);
    expect((await gateway.call("PATCH", theirs, outsider, { role: "admin" })).status).toBe(404);
    // A token of one company for a person of another is nobody's.
    const crossed = tokenFor({ company_id: other.company_id, user_id: boss.user_id });
    expect((await gateway.call("GET", "/v1/me", crossed)).status).toBe(401);

    const last = await gateway.call("PATCH", `/v1/company/members/${boss.user_id}`, admin, {
      role: "member",
    });
    expect(last.status).toBe(409);
    expect(validateErrorBody(last.body)).toBe(true);
    expect(last.body).toMatchObject({ code: "last_admin" });
    const taken = await gateway.call("POST", "/v1/company/members", admin, {
      email: "boss@acme.test",
      display_name: "x",
      role: "member",
      native_language: "en",
      learning_language: "pt-BR",
    });
    expect(taken.status).toBe(409);
    expect(validateErrorBody(taken.body)).toBe(true);
    expect(taken.body).toMatchObject({ code: "email_taken" });
    // Outside the company's domains (D-047), whether or not another company has the address.
    for (const email of ["boss@other.test", "x@elsewhere.test", "x@sub.acme.test"]) {
      const outside = await gateway.call("POST", "/v1/company/members", admin, {
        email,
        display_name: "x",
        role: "member",
        native_language: "en",
        learning_language: "pt-BR",
      });
      expect(outside.status).toBe(422);
      expect(validateErrorBody(outside.body)).toBe(true);
      expect(outside.body).toMatchObject({ code: "domain_not_allowed" });
      expect(JSON.stringify(outside.body)).not.toContain(email);
    }
    expect((await gateway.call("PUT", "/v1/company/settings", admin, {})).status).toBe(422);
  });

  it("refuses a deactivated person everywhere, and closes what they had open", async () => {
    const { gateway, storage, boss, mail, add, deactivate, link, exchange } = h;
    const dan = await add("dan");
    const code = await link(dan.email);
    const session = await gateway.createSession(dan.token);
    const client = await Client.open(session.stream_url, dan.token);
    await client.start();
    const second = await gateway.createSession(dan.token);

    expect((await deactivate(dan.scope.user_id)).status).toBe(200);
    expect(await client.closed).toBe(1000);
    expect((await gateway.call("GET", "/v1/me", dan.token)).status).toBe(401);
    expect((await gateway.call("GET", "/v1/me/words", dan.token)).status).toBe(401);
    expect((await gateway.post("/v1/sessions", dan.token)).status).toBe(401);
    expect(await refused(second.stream_url, dan.token)).toBe(401);
    expect((await exchange(code)).status).toBe(401);

    // D-089: a link for their data and nothing else, with the same answer as for anybody.
    const data = await link(dan.email);
    expect(mail.at(-1)?.text).toContain("&for=data");
    expect(mail.at(-1)?.text).not.toContain("desktop");
    const closed = (await exchange(data)).body.token;
    for (const [method, path, body] of [
      ["GET", "/v1/me"],
      ["PATCH", "/v1/me", { display_name: "x" }],
      ["GET", "/v1/me/words"],
      ["GET", "/v1/me/reports"],
      ["GET", "/v1/me/digest"],
      ["GET", "/v1/me/meetings"],
      ["GET", `/v1/meetings/${newUuid()}/transcript`],
      ["GET", "/v1/me/consents/shared_transcript"],
      ["GET", "/v1/me/integrations"],
      ["GET", "/v1/company/members"],
      ["POST", "/v1/company/guests", {}],
      ["POST", `/v1/company/members/${boss.user_id}/delete-data`, { confirm: "delete" }],
      ["POST", "/v1/sessions"],
    ] as const)
      expect([path, (await gateway.call(method, path, closed, body)).status]).toEqual([path, 401]);
    expect(await refused(second.stream_url, closed)).toBe(401);
    // Their own deletion and its job are open; a token from before the deactivation is not.
    const erase = { confirm: "delete" };
    expect((await gateway.call("DELETE", "/v1/me/data", dan.token, erase)).status).toBe(401);
    const accepted = await gateway.call<{ job_id: string }>("DELETE", "/v1/me/data", closed, erase);
    expect(accepted.status).toBe(202);
    const job = `/v1/me/jobs/${accepted.body.job_id}`;
    expect((await gateway.call("GET", job, closed)).status).toBe(200);
    expect((await gateway.call("GET", job, dan.token)).status).toBe(401);
    // No export (D-092).
    expect((await gateway.call("POST", "/v1/me/export", closed, {})).status).toBe(401);

    const practice = createPracticeServer({
      region: "sa-east-1",
      env: "dev",
      signingKey: KEY,
      people: storagePeople(storage, "sa-east-1"),
      sessions: new MemoryPracticeSessions(),
      asr: new FakeAsr(),
      model: new FakeModel(),
      tts: new FakeTts(createLog(() => {})),
      voices: {},
      voiceModels: null,
      scene: async () => {
        throw new Error("not reached");
      },
      log: createLog(() => {}),
      practiceLog: () => {},
    });
    const port = practice.listen("127.0.0.1", 0);
    const stream = `ws://127.0.0.1:${port}/v1/practice/stream?session=x`;
    expect(await refused(stream, dan.token)).toBe(401);
    expect(await refused(stream, closed)).toBe(401);
    await practice.close();
  });

  it("closes the sockets of a person deactivated by another task", async () => {
    const { gateway, storage, boss, add } = h;
    const eva = await add("eva");
    const session = await gateway.createSession(eva.token);
    const client = await Client.open(session.stream_url, eva.token);
    await storage.forCompany(boss).updateMember(eva.scope.user_id, { status: "deactivated" });
    await gateway.recheck();
    expect(await client.closed).toBe(1000);
  });

  it("ends the practice of a person who is deactivated while it runs", async () => {
    const { storage, boss, add } = h;
    const pia = await add("pia");
    const sessions = new MemoryPracticeSessions();
    const practice = createPracticeServer({
      region: "sa-east-1",
      env: "dev",
      signingKey: KEY,
      people: storagePeople(storage, "sa-east-1"),
      sessions,
      asr: new FakeAsr(),
      model: new FakeModel(),
      tts: new FakeTts(createLog(() => {})),
      voices: {},
      voiceModels: null,
      scene: async () => {
        throw new Error("not reached");
      },
      log: createLog(() => {}),
      practiceLog: () => {},
    });
    const port = practice.listen("127.0.0.1", 0);
    const session_id = newUuid();
    await sessions.create(session_id, pia.scope);
    const url = `ws://127.0.0.1:${port}/v1/practice/stream?session=${session_id}`;
    const client = await Client.open(url, pia.token);

    await practice.recheck();
    expect(await sessions.find(session_id)).not.toBeNull();
    expect(client.socket.readyState).toBe(WebSocket.OPEN);
    await storage.forCompany(boss).updateMember(pia.scope.user_id, { status: "deactivated" });
    await practice.recheck();
    expect(await client.closed).toBe(1000);
    expect(client.events.at(-1)).toMatchObject({
      type: "session.state",
      payload: { status: "stopped" },
    });
    await practice.close();
  });

  it("uses the person's name and languages, and their changes", async () => {
    const { gateway, admin, jobs, add } = h;
    const kim = await add("kim", { native_language: "en", learning_language: "pt-BR" });
    const patched = await gateway.call("PATCH", "/v1/me", kim.token, { display_name: "Kim K" });
    expect(patched.body).toMatchObject({ display_name: "Kim K", native_language: "en" });
    expect((await gateway.call("PATCH", "/v1/me", kim.token, { role: "admin" })).status).toBe(422);

    const digest = await gateway.call<{ encouragement: string }>("GET", "/v1/me/digest", kim.token);
    const theirs = await gateway.call<{ encouragement: string }>("GET", "/v1/me/digest", admin);
    expect(digest.body.encouragement).not.toBe(theirs.body.encouragement);

    const session = await gateway.createSession(kim.token);
    const client = await Client.open(session.stream_url, kim.token);
    const state = await client.start();
    expect(state.payload.participants[0]?.display_name).toBe("Kim K");
    jobs.length = 0;
    await gateway.post(`/v1/sessions/${session.session_id}/stop`, kim.token);
    await eventually(() => expect(jobs.at(-1)?.type).toBe("stopped"));
    expect(jobs.at(-1)).toMatchObject({ native_language: "en", learning_language: "pt-BR" });
  });

  it("tells each person whether the chat notice is mandatory (D-046)", async () => {
    const { gateway, admin, add } = h;
    const nina = await add("nina");
    const token = tokenFor(nina.scope);
    const settings = (await gateway.call("GET", "/v1/company/settings", admin)).body;
    const notice = async (required: boolean) => {
      const body = { ...(settings as object), notice_required: required };
      expect((await gateway.call("PUT", "/v1/company/settings", admin, body)).status).toBe(200);
      const read = await gateway.call("GET", "/v1/me", token);
      const patched = await gateway.call("PATCH", "/v1/me", token, { display_name: "Nina" });
      for (const reply of [read, patched])
        expect((reply.body as { notice_required: boolean }).notice_required).toBe(required);
    };
    await notice(true);
    await notice(false);
  });

  it("has the workers honour the company's settings", async () => {
    const { gateway, storage, admin, add } = h;
    const lia = await add("lia");
    let asked = 0;
    const handle = slowPath({
      storage,
      model: {
        report: async () => {
          asked++;
          return null;
        },
      },
      log: createLog(() => {}),
    });
    const said = (n: number) => ({
      segment_id: newUuid(),
      text: `I finish the slides yesterday ${n}.`,
      language: "en" as const,
    });
    const stopped = (): Job => ({
      type: "stopped",
      scope: lia.scope,
      session_id: newUuid(),
      mode: "meeting",
      learning_language: "en",
      native_language: "pt-BR",
      proposals: [],
      heard: [],
      quotes: true,
      sentences: [1, 2, 3].map((n) => ({ ...said(n), words: [] })),
      words_needed: [],
    });
    const settings = {
      reports_enabled: true,
      notice_required: false,
      retention_days: 30,
      listener_help_enabled: false,
      listener_help_hours_cap: null,
      report_retention_months: 12,
      audit_retention_months: 24,
    };
    const save = (change: Partial<typeof settings>) =>
      gateway.call("PUT", "/v1/company/settings", admin, { ...settings, ...change });

    expect((await save({ reports_enabled: false, retention_days: 0 })).status).toBe(200);
    await handle(stopped(), async () => {});
    expect(asked).toBe(0);
    const sentence = {
      ...said(1),
      source: "mic" as const,
      user_id: lia.scope.user_id,
      started_at: Date.now(),
      ended_at: Date.now(),
      asr_confidence: null,
      mode: "meeting" as const,
    };
    const session_id = newUuid();
    await handle({ type: "sentence", scope: lia.scope, session_id, sentence }, async () => {});
    expect(await storage.forUser(lia.scope).sentences(session_id)).toEqual([]);

    expect((await save({})).status).toBe(200);
    await handle(stopped(), async () => {});
    expect(asked).toBe(1);
  });
});
