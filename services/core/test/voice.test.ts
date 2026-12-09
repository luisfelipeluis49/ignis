// Voice consent and enrolment (D-055) through the gateway against a real Postgres, with fake
// voices. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { validateVoiceprint } from "@ignis/contracts";
import pg from "pg";
import { newUuid, type Scope } from "../src/storage/index.ts";
import { VOICE_CONSENT_VERSION } from "../src/voice/index.ts";
import { Client, refused, START, STOP } from "./helpers.ts";
import { createVoiceDb, ENROL, enabled, query } from "./voice-db-helpers.ts";

describe.skipIf(!enabled)("voice consent and enrolment", () => {
  const ctx = createVoiceDb("enrol");

  beforeAll(() => ctx.init());
  afterAll(() => ctx.cleanup());

  it("has no voice route and no enrolment when switched off", async () => {
    for (const method of ["GET", "POST", "DELETE"]) {
      const body = method === "POST" ? { consent_text_version: VOICE_CONSENT_VERSION } : undefined;
      expect((await ctx.call(method, "/me/voiceprint", "ana", body, ctx.off)).status).toBe(404);
    }
    const auth = ctx.tokenFor(ctx.people.ana as Scope);
    const made = (await ctx.call("POST", "/sessions", "ana", undefined, ctx.off)).body;
    const client = await Client.open(made.stream_url, auth);
    client.send(ENROL);
    expect((await client.next("error")).payload.code).toBe("invalid_message");
    client.socket.close();
  });

  it("takes only the current consent text", async () => {
    const made = await ctx.call("POST", "/me/voiceprint", "ana", {
      consent_text_version: "2020-01-01",
    });
    expect(made).toMatchObject({ status: 422, body: { code: "consent_version" } });
    expect(await ctx.rows("consents", ctx.people.ana as Scope)).toHaveLength(0);
  });

  it("keeps an embedding, sealed, and nothing else", async () => {
    const before = await ctx.call("GET", "/me/voiceprint", "gil");
    expect(before.body).toEqual({ enrolled: false, consent_at: null, delete_after: null });
    const enrolment = await ctx.begin("gil");
    await enrolment.say(400, 500);
    enrolment.client.send(STOP);
    expect((await enrolment.client.next("session.state")).payload.status).toBe("stopped");
    const after = await ctx.call("GET", "/me/voiceprint", "gil");
    expect(validateVoiceprint(after.body)).toBe(true);
    expect(after.body.enrolled).toBe(true);
    const years =
      (Date.parse(after.body.delete_after) - Date.parse(after.body.consent_at)) / (365 * 864e5);
    expect(years).toBeCloseTo(3, 1);
    const [print] = await ctx.rows("voiceprints", ctx.people.gil as Scope);
    // 192 floats, the nonce and the tag; not the plain vector.
    expect(print.embedding.length).toBe(192 * 4 + 28);
    expect(await ctx.rows("consents", ctx.people.gil as Scope)).toMatchObject([
      { text_version: VOICE_CONSENT_VERSION, withdrawn_at: null },
    ]);
    // No recogniser line, nothing for the slow path.
    expect(enrolment.client.events.map((e) => e.type)).not.toContain("transcript.line");
    expect(ctx.jobs).toEqual([]);
    enrolment.client.socket.close();
  });

  it("makes nothing of too little speech", async () => {
    const enrolment = await ctx.begin("ana");
    await enrolment.say(400, 50);
    enrolment.client.send(STOP);
    expect((await enrolment.client.next("error")).payload.code).toBe("not_enough_speech");
    await enrolment.client.next("session.state");
    expect((await ctx.call("GET", "/me/voiceprint", "ana")).body.enrolled).toBe(false);
    enrolment.client.socket.close();
  });

  it("keeps an enrolment session to enrolment, and the person's own", async () => {
    const made = await ctx.call("POST", "/me/voiceprint", "gil", {
      consent_text_version: VOICE_CONSENT_VERSION,
    });
    const auth = ctx.tokenFor(ctx.people.gil as Scope);
    const client = await Client.open(made.body.stream_url, auth);
    client.send(START(["mic"]));
    expect((await client.next("error")).payload.code).toBe("invalid_message");
    expect(await refused(made.body.stream_url, ctx.tokenFor(ctx.people.ana as Scope))).toBe(403);
    expect((await ctx.call("POST", `/sessions/${made.body.session_id}/stop`, "gil")).status).toBe(
      204,
    );
    client.socket.close();
    // A guest reaches nobody's other session.
    const other = (await ctx.call("POST", "/sessions", "ana")).body;
    expect(await refused(other.stream_url, auth)).toBe(401);
    expect((await ctx.call("POST", `/sessions/${other.session_id}/stop`, "gil")).status).toBe(401);
  });

  it("forgets on request, even in the middle of an enrolment", async () => {
    const enrolment = await ctx.begin("gil");
    await enrolment.say(400, 500);
    expect((await ctx.call("DELETE", "/me/voiceprint", "gil")).status).toBe(204);
    await enrolment.client.next("session.state");
    expect((await ctx.call("GET", "/me/voiceprint", "gil")).body.enrolled).toBe(false);
    expect(await ctx.rows("voiceprints", ctx.people.gil as Scope)).toHaveLength(0);
    expect((await ctx.rows("consents", ctx.people.gil as Scope)).every((c) => c.withdrawn_at)).toBe(
      true,
    );
    enrolment.client.socket.close();
  });

  it("forgets whoever is deactivated, and what has expired", async () => {
    const voice = ctx.storage.forVoice(ctx.people.ben as Scope);
    const print = { embedding: Buffer.alloc(8), model: "tone", version: VOICE_CONSENT_VERSION };
    // Without a consent there is nothing to keep it under.
    expect(await voice.enrol(print)).toBe(false);
    await voice.consent(VOICE_CONSENT_VERSION);
    expect(await voice.enrol(print)).toBe(true);
    const line = {
      user_id: (ctx.people.ben as Scope).user_id,
      segment_id: newUuid(),
      session_id: newUuid(),
      ended_at: Date.now(),
    };
    expect(await voice.mark(line)).toBe(true);
    await ctx.storage.forUser(ctx.people.ben as Scope).saveSentence(line.session_id, {
      segment_id: line.segment_id,
      source: "room",
      user_id: line.user_id,
      text: "hello",
      language: "en",
      started_at: line.ended_at - 1000,
      ended_at: line.ended_at,
      asr_confidence: 1,
      recognised: true,
    });
    expect(await ctx.rows("utterances", ctx.people.ben as Scope)).toHaveLength(1);
    await ctx.storage.forCompany(ctx.admin).updateMember((ctx.people.ben as Scope).user_id, {
      status: "deactivated",
    });
    expect(await ctx.rows("voiceprints", ctx.people.ben as Scope)).toHaveLength(0);
    expect((await ctx.rows("consents", ctx.people.ben as Scope))[0].withdrawn_at).not.toBeNull();
    expect(await ctx.rows("utterances", ctx.people.ben as Scope)).toHaveLength(0);
    expect(
      (await ctx.rows("recognised_lines", ctx.people.ben as Scope))[0].forgotten_at,
    ).not.toBeNull();

    const mine = ctx.storage.forVoice(ctx.people.ana as Scope);
    await mine.consent(VOICE_CONSENT_VERSION);
    await mine.enrol(print);
    await query(ctx.urlFor(ctx.database), "UPDATE voiceprints SET delete_after = now()");
    expect(await mine.status()).toBeNull();
    await ctx.storage.purgeExpired();
    expect(await ctx.rows("voiceprints", ctx.people.ana as Scope)).toHaveLength(0);
  });

  it("matches nobody whose consent is to an earlier text", async () => {
    const scope = ctx.people.gil as Scope;
    await ctx.storage.forVoice(scope).consent(VOICE_CONSENT_VERSION);
    const samples = Int16Array.from({ length: 32_000 }, (_, i) =>
      Math.round(9000 * Math.sin((2 * Math.PI * 1000 * i) / 16000)),
    );
    const pcm = new Uint8Array(samples.buffer);
    const { createVoice } = await import("../src/voice/index.ts");
    expect(await createVoice(ctx.storage, ctx.options).enrol(scope, pcm)).toBe(true);
    const found = (version: string) =>
      ctx.storage.forVoice(scope).candidates([scope.user_id], [], version);
    expect(await found(VOICE_CONSENT_VERSION)).toHaveLength(1);
    expect(await found("a later text")).toEqual([]);
    await ctx.storage.forVoice(scope).forget();
  });

  it("gives the application no way to read the table", async () => {
    const direct = new pg.Client({ connectionString: ctx.urlFor(ctx.database, ctx.login) });
    await direct.connect();
    await expect(direct.query("SELECT * FROM voiceprints")).rejects.toThrow("permission denied");
    await direct.end();
  });
});
