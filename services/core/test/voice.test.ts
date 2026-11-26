// Voice consent and enrolment (D-055) through the gateway against a real Postgres, with fake
// voices. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  type ClientMessage,
  encodeFrame,
  FRAME_SOURCE,
  validateSessionCreated,
  validateVoiceprint,
} from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import { VOICE_CONSENT_VERSION } from "../src/voice/index.ts";
import { Client, type Gateway, KEY, refused, START, startGateway, STOP } from "./helpers.ts";
import { tone, ToneEmbedder } from "./voice-helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_voice_${suffix}`;
const login = `ignis_test_voice_app_${suffix}`;
const PASSWORD = "ignis_test_only";

function urlFor(db: string, user?: string): string {
  const url = new URL(adminUrl as string);
  url.pathname = `/${db}`;
  if (user) {
    url.username = user;
    url.password = PASSWORD;
  }
  return url.toString();
}

async function query(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

const ENROL = {
  ...(START(["mic"]) as object),
  mode: "voice_enrol",
} as ClientMessage;
const person = (email: string) => ({
  email,
  display_name: email.split("@")[0] as string,
  native_language: "pt-BR" as const,
  learning_language: "en" as const,
});

describe.skipIf(!enabled)("voice consent and enrolment", () => {
  let storage: Storage;
  let gateway: Gateway;
  let off: Gateway;
  let admin: Scope;
  const people: Record<string, Scope> = {};
  const embedder = new ToneEmbedder();
  const jobs: unknown[] = [];
  const tokenFor = (scope: Scope) => signToken({ ...scope, role: "member" }, KEY);
  const rows = async (table: string, user: Scope) =>
    (
      await query(
        urlFor(database),
        `SELECT * FROM ${table} WHERE user_id = '${user.user_id}' ORDER BY 1, 2`,
      )
    ).rows;

  async function call(method: string, path: string, who: string, body?: unknown, on = gateway) {
    const response = await fetch(`${on.base}/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${tokenFor(people[who] as Scope)}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  async function begin(who: string) {
    const made = await call("POST", "/me/voiceprint", who, {
      consent_text_version: VOICE_CONSENT_VERSION,
    });
    expect(made.status).toBe(200);
    expect(validateSessionCreated(made.body)).toBe(true);
    const client = await Client.open(made.body.stream_url, tokenFor(people[who] as Scope));
    client.send(ENROL);
    const state = await client.next("session.state");
    expect(state.payload).toMatchObject({ status: "active", mode: "voice_enrol" });
    const say = async (hz: number, frames: number) => {
      tone(hz, frames).forEach((packet, i) => {
        client.socket.send(encodeFrame(FRAME_SOURCE.mic, i + 1, packet));
      });
      await client.settled();
    };
    return { client, say, ...(made.body as { session_id: string; stream_url: string }) };
  }

  beforeAll(async () => {
    expect(Boolean(adminUrl), "DATABASE_URL must be set in CI").toBe(true);
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
    admin = await createCompany(urlFor(database), {
      name: "acme",
      plan: "team",
      region: "sa-east-1",
      domains: ["acme.test"],
      admin: person("boss@acme.test"),
    });
    people.boss = admin;
    for (const name of ["ana", "ben"]) {
      const added = await storage
        .forCompany(admin)
        .addMember({ ...person(`${name}@acme.test`), role: "member" });
      people[name] = { company_id: admin.company_id, user_id: added.user_id };
    }
    const guest = await storage.forCompany(admin).addGuest(person("gil@outside.test"));
    people.gil = { company_id: admin.company_id, user_id: guest.user_id };
    const options = {
      people: storagePeople(storage),
      slow: {
        storage,
        queue: {
          publish: async (job: unknown) => void jobs.push(job),
          subscribe: async () => {},
          close: async () => {},
        },
      },
      limiter: memoryRateLimiter(),
    };
    gateway = await startGateway("dev", undefined, {
      ...options,
      voice: { embedder, key: Buffer.alloc(32, 7), threshold: 0.75 },
    });
    off = await startGateway("dev", undefined, options);
  });

  afterAll(async () => {
    await gateway?.close();
    await off?.close();
    await storage?.close();
    if (!adminUrl) return;
    await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
  });

  it("has no voice route and no enrolment when switched off", async () => {
    for (const method of ["GET", "POST", "DELETE"]) {
      const body = method === "POST" ? { consent_text_version: VOICE_CONSENT_VERSION } : undefined;
      expect((await call(method, "/me/voiceprint", "ana", body, off)).status).toBe(404);
    }
    const auth = tokenFor(people.ana as Scope);
    const made = (await call("POST", "/sessions", "ana", undefined, off)).body;
    const client = await Client.open(made.stream_url, auth);
    client.send(ENROL);
    expect((await client.next("error")).payload.code).toBe("invalid_message");
    client.socket.close();
  });

  it("takes only the current consent text", async () => {
    const made = await call("POST", "/me/voiceprint", "ana", { consent_text_version: "2020-01-01" });
    expect(made).toMatchObject({ status: 422, body: { code: "consent_version" } });
    expect(await rows("consents", people.ana as Scope)).toHaveLength(0);
  });

  it("keeps an embedding, sealed, and nothing else", async () => {
    const before = await call("GET", "/me/voiceprint", "gil");
    expect(before.body).toEqual({ enrolled: false, consent_at: null, delete_after: null });
    const enrolment = await begin("gil");
    await enrolment.say(400, 500);
    enrolment.client.send(STOP);
    expect((await enrolment.client.next("session.state")).payload.status).toBe("stopped");
    const after = await call("GET", "/me/voiceprint", "gil");
    expect(validateVoiceprint(after.body)).toBe(true);
    expect(after.body.enrolled).toBe(true);
    const years =
      (Date.parse(after.body.delete_after) - Date.parse(after.body.consent_at)) / (365 * 864e5);
    expect(years).toBeCloseTo(3, 1);
    const [print] = await rows("voiceprints", people.gil as Scope);
    // 192 floats, the nonce and the tag; not the plain vector.
    expect(print.embedding.length).toBe(192 * 4 + 28);
    expect(await rows("consents", people.gil as Scope)).toMatchObject([
      { text_version: VOICE_CONSENT_VERSION, withdrawn_at: null },
    ]);
    // No recogniser line, nothing for the slow path.
    expect(enrolment.client.events.map((e) => e.type)).not.toContain("transcript.line");
    expect(jobs).toEqual([]);
    enrolment.client.socket.close();
  });

  it("makes nothing of too little speech", async () => {
    const enrolment = await begin("ana");
    await enrolment.say(400, 50);
    enrolment.client.send(STOP);
    expect((await enrolment.client.next("error")).payload.code).toBe("not_enough_speech");
    await enrolment.client.next("session.state");
    expect((await call("GET", "/me/voiceprint", "ana")).body.enrolled).toBe(false);
    enrolment.client.socket.close();
  });

  it("keeps an enrolment session to enrolment, and the person's own", async () => {
    const made = await call("POST", "/me/voiceprint", "gil", {
      consent_text_version: VOICE_CONSENT_VERSION,
    });
    const auth = tokenFor(people.gil as Scope);
    const client = await Client.open(made.body.stream_url, auth);
    client.send(START(["mic"]));
    expect((await client.next("error")).payload.code).toBe("invalid_message");
    expect(await refused(made.body.stream_url, tokenFor(people.ana as Scope))).toBe(403);
    expect((await call("POST", `/sessions/${made.body.session_id}/stop`, "gil")).status).toBe(204);
    client.socket.close();
    // A guest reaches nobody's other session.
    const other = (await call("POST", "/sessions", "ana")).body;
    expect(await refused(other.stream_url, auth)).toBe(401);
    expect((await call("POST", `/sessions/${other.session_id}/stop`, "gil")).status).toBe(401);
  });

  it("forgets on request, even in the middle of an enrolment", async () => {
    const enrolment = await begin("gil");
    await enrolment.say(400, 500);
    expect((await call("DELETE", "/me/voiceprint", "gil")).status).toBe(204);
    await enrolment.client.next("session.state");
    expect((await call("GET", "/me/voiceprint", "gil")).body.enrolled).toBe(false);
    expect(await rows("voiceprints", people.gil as Scope)).toHaveLength(0);
    expect((await rows("consents", people.gil as Scope)).every((c) => c.withdrawn_at)).toBe(true);
    enrolment.client.socket.close();
  });

  it("forgets whoever is deactivated, and what has expired", async () => {
    const voice = storage.forVoice(people.ben as Scope);
    const print = { embedding: Buffer.alloc(8), model: "tone", version: VOICE_CONSENT_VERSION };
    // Without a consent there is nothing to keep it under.
    expect(await voice.enrol(print)).toBe(false);
    await voice.consent(VOICE_CONSENT_VERSION);
    expect(await voice.enrol(print)).toBe(true);
    await storage.forCompany(admin).updateMember((people.ben as Scope).user_id, {
      status: "deactivated",
    });
    expect(await rows("voiceprints", people.ben as Scope)).toHaveLength(0);
    expect((await rows("consents", people.ben as Scope))[0].withdrawn_at).not.toBeNull();

    const mine = storage.forVoice(people.ana as Scope);
    await mine.consent(VOICE_CONSENT_VERSION);
    await mine.enrol(print);
    await query(urlFor(database), "UPDATE voiceprints SET delete_after = now()");
    expect(await mine.status()).toBeNull();
    await storage.purgeExpired();
    expect(await rows("voiceprints", people.ana as Scope)).toHaveLength(0);
  });

  it("gives the application no way to read the table", async () => {
    const direct = new pg.Client({ connectionString: urlFor(database, login) });
    await direct.connect();
    await expect(direct.query("SELECT * FROM voiceprints")).rejects.toThrow("permission denied");
    await direct.end();
  });
});
