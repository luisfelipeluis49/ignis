import { expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { Job as DataJob } from "@ignis/contracts";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import type { Email } from "../src/integrations/email.ts";
import { FileObjects } from "../src/integrations/objects.ts";
import { createLog } from "../src/log.ts";
import { newUuid, openStorage, type Scope } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import { dataJobs } from "../src/workers/datajobs.ts";
import type { Job } from "../src/workers/queue.ts";
import { KEY, startGateway } from "./helpers.ts";

export const adminUrl = process.env.DATABASE_URL;
export const datajobsEnabled = Boolean(adminUrl) || process.env.CI === "true";
const PASSWORD = "ignis_test_only";
export const CONFIRM = { confirm: "delete" };

export const FILES = [
  "consents.json",
  "feedback.json",
  "moments.json",
  "my_lines.json",
  "practice.json",
  "profile.json",
  "reports.json",
  "shared_lines.json",
  "words.json",
];

/** The files of a zip, from its central directory. */
export function unzip(bytes: Buffer): Record<string, string> {
  const end = bytes.length - 22;
  const files: Record<string, string> = {};
  let at = bytes.readUInt32LE(end + 16);
  for (let n = 0; n < bytes.readUInt16LE(end + 10); n++) {
    const size = bytes.readUInt32LE(at + 20);
    const length = bytes.readUInt16LE(at + 28);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.toString("utf8", at + 46, at + 46 + length);
    const data = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    files[name] = inflateRawSync(bytes.subarray(data, data + size)).toString("utf8");
    at += 46 + length;
  }
  return files;
}

export async function createDataJobsHarness(prefix: string) {
  const suffix = newUuid().replaceAll("-", "").slice(-12);
  const database = `ignis_test_dj_${prefix}_${suffix}`;
  const login = `ignis_test_dj_app_${prefix}_${suffix}`;

  function urlFor(db: string, user?: string): string {
    const url = new URL(adminUrl as string);
    url.pathname = `/${db}`;
    if (user) {
      url.username = user;
      url.password = PASSWORD;
    }
    return url.toString();
  }

  async function query(url: string, sql: string, values: unknown[] = []) {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      return await client.query(sql, values);
    } finally {
      await client.end();
    }
  }

  expect(Boolean(adminUrl), "DATABASE_URL must be set in CI").toBe(true);
  await query(adminUrl as string, `CREATE DATABASE ${database}`);
  await migrate(urlFor(database));
  await query(
    adminUrl as string,
    `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
  );
  const storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
  const dir = await mkdtemp(join(tmpdir(), "ignis-exports-"));
  const objects = new FileObjects(dir);

  const company = async (name: string): Promise<Scope> => {
    const made = await createCompany(urlFor(database), {
      name,
      plan: "team",
      region: "sa-east-1",
      domains: [`${name}.test`],
      admin: {
        email: `boss@${name}.test`,
        display_name: `Boss of ${name}`,
        native_language: "en",
        learning_language: "pt-BR",
      },
    });
    return { company_id: made.company_id, user_id: made.user_id };
  };

  const boss = await company("acme");
  const globex = await company("globex");

  const person = async (name: string): Promise<Scope> => {
    const added = await storage.forCompany(boss).addMember({
      email: `${name}@acme.test`,
      display_name: name,
      role: "member",
      native_language: "pt-BR",
      learning_language: "en",
    });
    return { company_id: boss.company_id, user_id: added.user_id };
  };

  const ana = await person("ana");
  const ben = await person("ben");
  const mail: Email[] = [];
  const logs: string[] = [];
  const queued: Job[] = [];
  const packs: string[] = [];

  const gateway = await startGateway("dev", undefined, {
    people: storagePeople(storage, "sa-east-1"),
    slow: {
      storage,
      queue: { publish: async () => {}, subscribe: async () => {}, close: async () => {} },
    },
    exports: objects,
  });

  const workers = dataJobs({
    storage,
    caches: {
      dropQueued: async () => queued.map((job) => job.session_id),
      removePack: async (_company, session) => void packs.push(session),
    },
    objects,
    email: { send: async (email) => void mail.push(email) },
    webUrl: "https://app.ignis.test/sign-in",
    log: createLog((line) => logs.push(line)),
  });

  async function call(method: string, path: string, who: Scope, body?: unknown) {
    const response = await fetch(`${gateway.base}/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${signToken({ ...who, role: "member" }, KEY, "sa-east-1", "dev")}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      cache: response.headers.get("cache-control"),
      body: (text ? JSON.parse(text) : null) as Record<string, string> & DataJob,
    };
  }

  /** Something of every kind for this person, in one session of one meeting. */
  async function fill(who: Scope, name: string, meeting_id: string) {
    const repo = storage.forUser(who);
    const privacy = storage.forPrivacy(who);
    const session_id = newUuid();
    const segment_id = newUuid();
    const at = Date.now();
    await privacy.setTranscriptConsent(true);
    await storage.forCompany(who).startSession({ session_id, meeting_id, mode: "meeting" });
    const sentence = {
      segment_id,
      source: "mic" as const,
      user_id: who.user_id,
      text: `${name} said the invoices are late.`,
      language: "en" as const,
      started_at: at - 1000,
      ended_at: at,
      asr_confidence: 0.9,
      meeting_id,
    };
    await repo.saveSentence(session_id, sentence);
    await privacy.shareLine(session_id, { ...sentence, meeting_id, at });
    const intervention_id = newUuid();
    await repo.saveIntervention({
      intervention_id,
      session_id,
      segment_id,
      kind: "word_hint",
      signal: "code_switch",
      target_user_id: who.user_id,
      expression: `${name}word`,
      meaning: "palavra",
      plain: null,
      tier: 1,
      latency_ms: 10,
      shown: true,
      dropped_reason: null,
      created_at: new Date(at).toISOString(),
      card: null,
    });
    await repo.saveFeedback(intervention_id, "helpful");
    const proposal = {
      kind: "hint_shown" as const,
      user_id: who.user_id,
      segment_id,
      expression: `${name}word`,
      meaning: "palavra",
      language: "en" as const,
      signal: "code_switch" as const,
      at: new Date(at).toISOString(),
    };
    await repo.applyLearning(session_id, [proposal]);
    const report = {
      my_sentences: [],
      mistakes: [],
      words_needed: [],
      went_well: [`${name} was clear.`],
      focus_next: "Past tense.",
    };
    await repo.saveReport(session_id, report);
    const scene = {
      session_id,
      language: "en" as const,
      person_name: "Sam",
      person_role: "client",
      topic_id: "t1",
      targets: [`${name}word`],
    };
    await repo.saveScene(scene);
    await storage.forVoice(who).consent("v1");
    await storage.forVoice(who).enrol({ embedding: Buffer.from("x"), model: "m", version: "v1" });
    await storage.forCompany(who).addListenerTime({ meeting_id, seconds: 5, sharedBy: 1 });
    await storage.forCompany(who).startIntegration("me", "google");
    return { session_id, segment_id, sentence, proposal, report, scene };
  }

  /** How many rows hold anything of this person, table by table, the account aside. */
  async function left(who: Scope): Promise<Record<string, number>> {
    const columns = await query(
      urlFor(database),
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public'
          AND column_name IN ('user_id', 'target_user_id', 'owner_user_id')`,
    );
    const found: Record<string, number> = {};
    for (const { table_name, column_name } of columns.rows) {
      // Ids only, kept two days so that nothing comes back, and the jobs that did it.
      if (["users", "erased_sessions", "recognised_lines", "data_jobs"].includes(table_name))
        continue;
      const count = await query(
        urlFor(database),
        `SELECT count(*)::int AS n FROM ${table_name} WHERE ${column_name} = $1`,
        [who.user_id],
      );
      if (count.rows[0].n) found[table_name] = count.rows[0].n;
    }
    return found;
  }

  const drain = async () => {
    while (await workers.runNext());
  };

  const meeting_id = await storage
    .forCompany(ana)
    .meetingFor({ calendar_event_id: "k", profile: "team", language_pair: "en__pt-BR" });
  const hers = await fill(ana, "ana", meeting_id);
  await fill(ben, "ben", meeting_id);

  return {
    database,
    urlFor,
    query,
    storage,
    gateway,
    dir,
    boss,
    globex,
    ana,
    ben,
    mail,
    logs,
    queued,
    packs,
    workers,
    meeting_id,
    hers,
    call,
    person,
    fill,
    left,
    drain,
    close: async () => {
      await gateway?.close();
      await storage?.close();
      if (dir) await rm(dir, { recursive: true, force: true });
      await query(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
    },
  };
}

export type DataJobsHarness = Awaited<ReturnType<typeof createDataJobsHarness>>;
