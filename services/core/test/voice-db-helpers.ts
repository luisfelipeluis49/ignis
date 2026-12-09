import { expect } from "bun:test";
import { type ClientMessage, validateSessionCreated } from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import { memoryRateLimiter } from "../src/gateway/ratelimit.ts";
import { FakeIntegrations } from "../src/integrations/fake.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import { VOICE_CONSENT_VERSION } from "../src/voice/index.ts";
import type { Job } from "../src/workers/queue.ts";
import { Client, type Gateway, KEY, START, startGateway } from "./helpers.ts";
import { ToneEmbedder, tone } from "./voice-helpers.ts";

export const adminUrl = process.env.DATABASE_URL;
export const enabled = Boolean(adminUrl) || process.env.CI === "true";
export const PASSWORD = "ignis_test_only";

export const ENROL = {
  ...(START(["mic"]) as object),
  mode: "voice_enrol",
} as ClientMessage;

export const person = (email: string) => ({
  email,
  display_name: email.split("@")[0] as string,
  native_language: "pt-BR" as const,
  learning_language: "en" as const,
});

export async function query(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

export function createVoiceDb(tag: string) {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_test_voice_${tag}_${suffix}`;
  const login = `ignis_test_voice_${tag}_app_${suffix}`;

  function urlFor(db: string, user?: string): string {
    const url = new URL(adminUrl as string);
    url.pathname = `/${db}`;
    if (user) {
      url.username = user;
      url.password = PASSWORD;
    }
    return url.toString();
  }

  let storage: Storage;
  let gateway: Gateway;
  let off: Gateway;
  let admin: Scope;
  const people: Record<string, Scope> = {};
  const embedder = new ToneEmbedder();
  const jobs: Job[] = [];
  const calendar = new FakeIntegrations();
  const options = { embedder, key: Buffer.alloc(32, 7), threshold: 0.75 };
  const tokenFor = (scope: Scope) =>
    signToken({ ...scope, role: "member" }, KEY, "sa-east-1", "dev");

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
        client.socket.send(encodeMicFrame(i + 1, packet));
      });
      await client.settled();
    };
    return { client, say, ...(made.body as { session_id: string; stream_url: string }) };
  }

  async function init() {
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
    const gatewayOptions = {
      people: storagePeople(storage, "sa-east-1"),
      calendar,
      slow: {
        storage,
        queue: {
          publish: async (job: Job) => void jobs.push(job),
          subscribe: async () => {},
          close: async () => {},
        },
      },
      limiter: memoryRateLimiter(),
    };
    gateway = await startGateway("dev", undefined, { ...gatewayOptions, voice: options });
    off = await startGateway("dev", undefined, gatewayOptions);
  }

  async function cleanup() {
    await gateway?.close();
    await off?.close();
    await storage?.close();
    if (!adminUrl) return;
    await query(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl, `DROP ROLE IF EXISTS ${login}`);
  }

  return {
    database,
    login,
    urlFor,
    get storage() {
      return storage;
    },
    get gateway() {
      return gateway;
    },
    get off() {
      return off;
    },
    get admin() {
      return admin;
    },
    people,
    embedder,
    jobs,
    calendar,
    options,
    tokenFor,
    rows,
    call,
    begin,
    init,
    cleanup,
  };
}

function encodeMicFrame(seq: number, payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(5 + payload.length);
  frame[0] = 0x01;
  new DataView(frame.buffer).setUint32(1, seq, false);
  frame.set(payload, 5);
  return frame;
}
