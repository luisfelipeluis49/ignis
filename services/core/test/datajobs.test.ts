// Export and deletion of a person's data (F16, D-018, D-065, D-073, D-078) against a real
// Postgres: who may ask, who may see, what the files hold and that nothing of a deleted person is
// left or comes back. The queue scrub needs Valkey, the S3 adapter a local imitation only.
// Setup as audit.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { type Job as DataJob, validateJob } from "@ignis/contracts";
import { Redis } from "iovalkey";
import pg from "pg";
import { signToken } from "../src/auth.ts";
import { storagePeople } from "../src/gateway/auth.ts";
import type { Email } from "../src/integrations/email.ts";
import { createObjects, FileObjects } from "../src/integrations/objects.ts";
import { S3Objects } from "../src/integrations/s3.ts";
import { createLog } from "../src/log.ts";
import { newUuid, openStorage, type Scope, type Storage } from "../src/storage/index.ts";
import { migrate } from "../src/storage/migrate.ts";
import { createCompany } from "../src/storage/operator.ts";
import { dataJobs } from "../src/workers/datajobs.ts";
import { dropQueued, type Job, queueNames } from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { zip } from "../src/workers/zip.ts";
import { KEY, startGateway } from "./helpers.ts";

const adminUrl = process.env.DATABASE_URL;
const enabled = Boolean(adminUrl) || process.env.CI === "true";
const suffix = newUuid().replaceAll("-", "").slice(-12);
const database = `ignis_test_dj_${suffix}`;
const login = `ignis_test_dj_app_${suffix}`;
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

async function query(url: string, sql: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql, values);
  } finally {
    await client.end();
  }
}

/** The files of a zip, from its central directory. */
function unzip(bytes: Buffer): Record<string, string> {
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

const FILES = [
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

describe("the export's zip and store", () => {
  it("writes a zip whose files read back", () => {
    const files = { "a.json": "[]\n", "ação.json": "é".repeat(5000) };
    expect(unzip(Buffer.from(zip(files)))).toEqual(files);
  });

  it("has no store in dev without a directory, nor elsewhere without a bucket", () => {
    expect(createObjects({ IGNIS_ENV: "dev" })).toBeNull();
    expect(createObjects({ IGNIS_ENV: "dev", IGNIS_DEV_EXPORT_DIR: "x" })).toBeInstanceOf(
      FileObjects,
    );
    expect(createObjects({ IGNIS_ENV: "staging", AWS_REGION: "sa-east-1" })).toBeNull();
    const env = { IGNIS_ENV: "staging", AWS_REGION: "sa-east-1", IGNIS_EXPORTS_BUCKET: "b" };
    expect(createObjects(env)).toBeInstanceOf(S3Objects);
  });

  it("puts, deletes and presigns with S3, against a local imitation", async () => {
    const asked: string[] = [];
    const imitation = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        await request.arrayBuffer();
        asked.push(`${request.method} ${new URL(request.url).pathname}`);
        return new Response(null, { status: request.method === "DELETE" ? 204 : 200 });
      },
    });
    const store = new S3Objects("exports-bucket", "sa-east-1", {
      endpoint: `http://127.0.0.1:${imitation.port}`,
      forcePathStyle: true,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
      maxAttempts: 1,
    });
    await store.put("exports/c/j.zip", new Uint8Array([1]));
    await store.delete("exports/c/j.zip");
    expect(asked).toEqual([
      "PUT /exports-bucket/exports/c/j.zip",
      "DELETE /exports-bucket/exports/c/j.zip",
    ]);
    const link = new URL(await store.link("exports/c/j.zip", 100_000, "ignis-data.zip"));
    expect(link.searchParams.get("X-Amz-Expires")).toBe("86400");
    expect(link.searchParams.get("response-content-disposition")).toContain("ignis-data.zip");
    expect(link.searchParams.get("X-Amz-Signature")).toBeTruthy();
    await imitation.stop(true);
  });
});

describe.skipIf(!process.env.REDIS_URL)("what is still queued of a person", () => {
  it("is deleted, and nobody else's", async () => {
    const names = queueNames(`ignis-test-${suffix}`);
    const redis = new Redis(process.env.REDIS_URL as string);
    const mine = { company_id: newUuid(), user_id: newUuid() };
    const theirs = { company_id: mine.company_id, user_id: newUuid() };
    const session_id = newUuid();
    for (let n = 0; n < 1100; n++) {
      const scope = n % 2 ? mine : theirs;
      const job = { scope, session_id, type: "learning", proposals: [], heard: [] };
      await redis.xadd(names.stream, "*", "job", JSON.stringify(job));
    }
    expect(await dropQueued(redis, mine, names)).toEqual([session_id]);
    expect(await redis.xlen(names.stream)).toBe(550);
    expect(await dropQueued(redis, mine, names)).toEqual([]);
    await redis.del(names.stream);
    await redis.quit();
  });
});

describe.skipIf(!enabled)("export and deletion", () => {
  let storage: Storage;
  let gateway: Awaited<ReturnType<typeof startGateway>>;
  let dir: string;
  let boss: Scope;
  let globex: Scope;
  let ana: Scope;
  let ben: Scope;
  const mail: Email[] = [];
  const logs: string[] = [];
  const queued: Job[] = [];
  const packs: string[] = [];
  let workers: ReturnType<typeof dataJobs>;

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

  const CONFIRM = { confirm: "delete" };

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
    await privacy.shareLine(session_id, {
      ...sentence,
      meeting_id,
      at,
    });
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

  let meeting_id: string;
  let hers: Awaited<ReturnType<typeof fill>>;

  beforeAll(async () => {
    expect(Boolean(adminUrl), "DATABASE_URL must be set in CI").toBe(true);
    await query(adminUrl as string, `CREATE DATABASE ${database}`);
    await migrate(urlFor(database));
    await query(
      adminUrl as string,
      `CREATE ROLE ${login} LOGIN PASSWORD '${PASSWORD}' IN ROLE ignis_app`,
    );
    storage = openStorage({ databaseUrl: urlFor(database, login), retentionDays: 30, max: 6 });
    dir = await mkdtemp(join(tmpdir(), "ignis-exports-"));
    const objects = new FileObjects(dir);
    boss = await company("acme");
    globex = await company("globex");
    ana = await person("ana");
    ben = await person("ben");
    gateway = await startGateway("dev", undefined, {
      people: storagePeople(storage, "sa-east-1"),
      slow: {
        storage,
        queue: { publish: async () => {}, subscribe: async () => {}, close: async () => {} },
      },
      exports: objects,
    });
    workers = dataJobs({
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
    meeting_id = await storage
      .forCompany(ana)
      .meetingFor({ calendar_event_id: "k", profile: "team", language_pair: "en__pt-BR" });
    hers = await fill(ana, "ana", meeting_id);
    await fill(ben, "ben", meeting_id);
  }, 60_000);

  afterAll(async () => {
    await gateway?.close();
    await storage?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
    await query(adminUrl as string, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await query(adminUrl as string, `DROP ROLE IF EXISTS ${login}`);
  });

  let exportJob: string;

  it("exports the person's own data and nobody else's, to that person only", async () => {
    const asked = await call("POST", "/me/export", ana, {});
    expect(asked.status).toBe(202);
    exportJob = asked.body.job_id;
    expect((await call("POST", "/me/export", ana, {})).body.job_id).toBe(exportJob);
    expect((await call("GET", `/me/jobs/${exportJob}`, ana)).body.status).toBe("queued");
    await drain();

    for (const other of [ben, boss, globex]) {
      const refused = await call("GET", `/me/jobs/${exportJob}`, other);
      expect([refused.status, refused.body.code]).toEqual([404, "job_not_found"]);
    }
    const done = await call("GET", `/me/jobs/${exportJob}`, ana);
    expect(validateJob(done.body)).toBe(true);
    expect(done.body.status).toBe("done");
    expect(done.cache).toBe("no-store");
    const hours =
      (Date.parse(done.body.download_expires_at as string) -
        Date.parse(done.body.finished_at as string)) /
      3_600_000;
    expect(Math.round(hours)).toBe(24);

    const files = unzip(await readFile(fileURLToPath(done.body.download_url as string)));
    expect(Object.keys(files).sort()).toEqual(FILES);
    for (const name of FILES.filter((n) => n !== "profile.json"))
      expect(files[name]?.length, name).toBeGreaterThan(5);
    const all = Object.values(files).join("");
    expect(all).toContain("ana said the invoices are late.");
    expect(all).toContain("anaword");
    // Ben was in the meeting and shared: none of it is Ana's to export.
    expect(all).not.toContain("ben said");
    expect(all).not.toContain("benword");
    expect(all).not.toContain(ben.user_id);
    expect(all).not.toContain("embedding");
    expect(JSON.parse(files["profile.json"] as string).email).toBe("ana@acme.test");
    // An admin's own export is only theirs, although they read every account.
    const own = (await call("POST", "/me/export", boss, {})).body.job_id;
    await drain();
    const theirs = (await call("GET", `/me/jobs/${own}`, boss)).body.download_url as string;
    const bossFiles = unzip(await readFile(fileURLToPath(theirs)));
    expect(JSON.parse(bossFiles["profile.json"] as string).email).toBe("boss@acme.test");
    expect(Object.values(bossFiles).join("")).not.toMatch(/ana|ben/);

    expect(mail[0]?.to).toBe("ana@acme.test");
    expect(mail[0]?.text).toContain(`\nhttps://app.ignis.test/?job=${exportJob}\n`);
    expect(mail[0]?.text).not.toMatch(/zip|exports\/|token/);
    expect(logs.join("")).not.toMatch(/invoices|@acme|\.zip/);
  });

  it("deletes only with a confirmation, and only a member of an admin's own company", async () => {
    for (const body of [undefined, {}, { confirm: "yes" }]) {
      const refused = await call("DELETE", "/me/data", ana, body);
      expect([refused.status, refused.body.code]).toEqual([422, "confirm_required"]);
    }
    const path = `/company/members/${ana.user_id}/delete-data`;
    expect((await call("POST", path, boss, {})).body.code).toBe("confirm_required");
    expect((await call("POST", path, ben, CONFIRM)).status).toBe(403);
    expect((await call("POST", path, globex, CONFIRM)).status).toBe(404);
    // Not even the database lets a member ask for another's, or an admin for an export.
    await expect(storage.forDataJobs(ben).requestDeletionOf(ana.user_id)).rejects.toThrow();
    expect(Object.keys(await left(ana)).length).toBeGreaterThan(10);
  });

  it("deletes everything of one person, keeps the account, and nothing comes back", async () => {
    // Ben was given a card about a sentence of Ana's.
    await storage.forUser(ben).saveIntervention({
      intervention_id: newUuid(),
      session_id: newUuid(),
      segment_id: hers.segment_id,
      kind: "listener_explain",
      signal: "idiom",
      target_user_id: ben.user_id,
      expression: "late",
      meaning: "atrasado",
      plain: null,
      tier: 2,
      latency_ms: 10,
      shown: true,
      dropped_reason: null,
      created_at: new Date().toISOString(),
      card: null,
    });
    const before = await left(ben);
    queued.push({ session_id: newUuid() } as Job);
    const asked = await call("POST", `/company/members/${ana.user_id}/delete-data`, boss, CONFIRM);
    expect(asked.status).toBe(202);
    const job = asked.body.job_id;
    // The admin follows the job they asked for; it holds no data. Ana does not see it.
    expect((await call("GET", `/me/jobs/${job}`, ana)).status).toBe(404);
    await drain();
    const done = (await call("GET", `/me/jobs/${job}`, boss)).body;
    expect([done.kind, done.status, done.download_url]).toEqual(["delete", "done", null]);

    expect(await left(ana)).toEqual({});
    const account = await storage.forCompany(ana).account();
    expect(account?.status).toBe("active");
    expect(packs).toContain(hers.session_id);
    expect(packs).toContain(queued[0]?.session_id as string);
    // The export made before went too, file and job.
    await expect(
      readFile(join(dir, "exports", ana.company_id, `${exportJob}.zip`)),
    ).rejects.toThrow();
    expect((await call("GET", `/me/jobs/${exportJob}`, ana)).status).toBe(404);
    // Ben keeps his own; only the card about her sentence went.
    expect(await left(ben)).toEqual({ ...before, interventions: (before.interventions ?? 0) - 1 });
    const audit = await storage.forAudit(boss).page({ action: "member.data_deleted" });
    expect(audit.items.map((e) => [e.target.id, e.actor.user_id])).toEqual([
      [ana.user_id, boss.user_id],
    ]);

    // What was queued or still being made when it happened writes nothing and asks no model.
    let asks = 0;
    const model = {
      report: async () => {
        asks++;
        return hers.report;
      },
    };
    const handle = slowPath({ storage, model, log: () => {} });
    const base = { scope: ana, session_id: hers.session_id };
    const again: Job[] = [
      { ...base, type: "sentence", sentence: hers.sentence },
      { ...base, type: "learning", proposals: [hers.proposal], heard: [] },
      {
        ...base,
        type: "stopped",
        mode: "meeting",
        native_language: "pt-BR",
        learning_language: "en",
        proposals: [hers.proposal],
        heard: [],
        quotes: true,
        sentences: [],
        words_needed: [],
      },
    ];
    for (const entry of again) await handle(entry, async () => {});
    const repo = storage.forUser(ana);
    await repo.saveSentence(hers.session_id, hers.sentence);
    expect(await repo.applyLearning(hers.session_id, [hers.proposal])).toEqual([]);
    expect((await repo.saveReport(hers.session_id, hers.report)).report_id).toBeNull();
    await repo.saveScene(hers.scene);
    expect(asks).toBe(0);
    expect(await left(ana)).toEqual({});
  });

  it("does the same for the person themselves, as often as asked", async () => {
    for (let n = 0; n < 2; n++) {
      const asked = await call("DELETE", "/me/data", ben, CONFIRM);
      expect(asked.status).toBe(202);
      await drain();
      expect((await call("GET", `/me/jobs/${asked.body.job_id}`, ben)).body.status).toBe("done");
      expect(await left(ben)).toEqual({});
    }
    const lines = await query(urlFor(database), "SELECT user_id FROM shared_lines");
    expect(lines.rows.filter((l) => l.user_id !== null)).toEqual([]);
    expect(
      (await storage.forAudit(boss).page({ action: "member.data_deleted" })).items.length,
    ).toBe(1);
  });

  it("drops an export's link and file after 24 hours, and the job after 7 days", async () => {
    const id = (await call("POST", "/me/export", ana, {})).body.job_id;
    await drain();
    const file = join(dir, "exports", ana.company_id, `${id}.zip`);
    expect((await readFile(file)).length).toBeGreaterThan(0);
    await query(
      urlFor(database),
      "UPDATE data_jobs SET download_expires_at = now() WHERE id = $1",
      [id],
    );
    expect((await call("GET", `/me/jobs/${id}`, ana)).body.download_url).toBeNull();
    await workers.sweep();
    await expect(readFile(file)).rejects.toThrow();
    await query(
      urlFor(database),
      "UPDATE data_jobs SET created_at = now() - interval '8 days' WHERE id = $1",
      [id],
    );
    expect((await call("GET", `/me/jobs/${id}`, ana)).status).toBe(404);
    await workers.sweep();
    const rows = await query(urlFor(database), "SELECT 1 FROM data_jobs WHERE id = $1", [id]);
    expect(rows.rowCount).toBe(0);
  });

  it("deletes a closed guest account's export file too, trying until it can (D-066)", async () => {
    const email = "zed@globex.test";
    const { user_id } = await storage.forCompany(ana).addGuest({
      email,
      display_name: "zed",
      native_language: "pt-BR",
      learning_language: "en",
    });
    const zed = { company_id: ana.company_id, user_id };
    const id = (await call("POST", "/me/export", zed, {})).body.job_id;
    await drain();
    const file = join(dir, "exports", zed.company_id, `${id}.zip`);
    expect((await readFile(file)).length).toBeGreaterThan(0);

    // The company that owns the domain adds the person: the guest account closes.
    await storage.forCompany(globex).addMember({
      email,
      display_name: "zed",
      role: "member",
      native_language: "pt-BR",
      learning_language: "en",
    });
    const jobRows = await query(urlFor(database), "SELECT 1 FROM data_jobs WHERE id = $1", [id]);
    expect(jobRows.rowCount).toBe(0);
    const orphan = async () =>
      (await query(urlFor(database), "SELECT 1 FROM orphaned_exports WHERE job_id = $1", [id]))
        .rowCount;
    /** As if a minute and then `age` had gone by. */
    const later = (age = "1 minute") =>
      query(
        urlFor(database),
        `UPDATE orphaned_exports SET tried_at = tried_at - interval '2 minutes',
           orphaned_at = orphaned_at - $2::interval WHERE job_id = $1`,
        [id, age],
      );

    // The store fails: the file and what remembers it stay.
    const failing = dataJobs({
      storage,
      caches: { dropQueued: async () => [], removePack: async () => {} },
      objects: {
        put: async () => {},
        delete: async () => Promise.reject(new Error("down")),
        link: async () => "",
      },
      email: null,
      webUrl: "",
      log: createLog((line) => logs.push(line)),
    });
    await failing.sweep();
    expect((await readFile(file)).length).toBeGreaterThan(0);
    expect(await orphan()).toBe(1);

    await later();
    await workers.sweep();
    await expect(readFile(file)).rejects.toThrow();
    // Kept a while: an export that was running may still write its file.
    expect(await orphan()).toBe(1);
    await writeFile(file, "late");
    await later("1 hour");
    await workers.sweep();
    await expect(readFile(file)).rejects.toThrow();
    expect(await orphan()).toBe(0);
  });

  it("lets a guest export and delete their own data, and opens nothing else (D-080)", async () => {
    const { user_id } = await storage.forCompany(ana).addGuest({
      email: "gil@outside.test",
      display_name: "gil",
      native_language: "pt-BR",
      learning_language: "en",
    });
    const gil = { company_id: ana.company_id, user_id };
    await storage.forVoice(gil).consent("v1");
    await storage.forUser(gil).saveSentence(newUuid(), {
      ...hers.sentence,
      segment_id: newUuid(),
      user_id,
      text: "gil said hello.",
      meeting_id: null,
    });

    const asked = await call("POST", "/me/export", gil, {});
    expect(asked.status).toBe(202);
    await drain();
    const done = (await call("GET", `/me/jobs/${asked.body.job_id}`, gil)).body;
    expect(done.status).toBe("done");
    const files = unzip(await readFile(fileURLToPath(done.download_url as string)));
    expect(files["my_lines.json"]).toContain("gil said hello.");
    expect(files["consents.json"]).toContain("v1");
    expect(Object.values(files).join("")).not.toMatch(/invoices|anaword|benword/);

    const refused: [string, string, unknown?][] = [
      ["GET", "/me/words"],
      ["GET", "/me/reports"],
      ["GET", "/me/meetings"],
      ["GET", "/me/consents/shared_transcript"],
      ["PUT", "/me/consents/shared_transcript", { granted: true, text_version: "v" }],
      ["POST", `/company/members/${ana.user_id}/delete-data`, CONFIRM],
    ];
    for (const [method, path, body] of refused) {
      const status = (await call(method, path, gil, body)).status;
      expect(status, path).toBe(401);
    }
    await expect(storage.forDataJobs(gil).requestDeletionOf(ana.user_id)).rejects.toThrow();
    expect((await call("GET", `/me/jobs/${asked.body.job_id}`, ana)).status).toBe(404);

    const gone = await call("DELETE", "/me/data", gil, CONFIRM);
    expect(gone.status).toBe(202);
    await drain();
    expect((await call("GET", `/me/jobs/${gone.body.job_id}`, gil)).body.status).toBe("done");
    expect(await left(gil)).toEqual({});
  });

  it("lets a deactivated person delete from their data link, and export nothing (D-092)", async () => {
    const lia = await person("lia");
    await fill(lia, "lia", meeting_id);
    const auth = signToken({ ...lia, role: "member" }, KEY, "sa-east-1", "dev", 600, "data");
    const as = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(`${gateway.base}/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${auth}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return { status: response.status, body: (text ? JSON.parse(text) : null) as DataJob };
    };
    const repo = storage.forDataJobs(lia);
    const stored = async (id: string) =>
      (
        await query(
          urlFor(database),
          "SELECT status, download_expires_at > now() AS open, swept FROM data_jobs WHERE id = $1",
          [id],
        )
      ).rows[0];

    // One finished and one still waiting when the account closes.
    const finished = await repo.request("export");
    await drain();
    const url = (await call("GET", `/me/jobs/${finished}`, lia)).body.download_url as string;
    const file = fileURLToPath(url);
    expect((await readFile(file)).length).toBeGreaterThan(0);
    const waiting = await repo.request("export");
    const mails = mail.length;
    await storage.forCompany(boss).updateMember(lia.user_id, { status: "deactivated" });

    expect((await as("POST", "/me/export", {})).status).toBe(401);
    await expect(repo.request("export")).rejects.toThrow();
    for (const id of [finished, waiting]) {
      expect((await as("GET", `/me/jobs/${id}`)).status).toBe(404);
      expect(await repo.job(id)).toBeNull();
    }
    expect(await stored(waiting)).toMatchObject({ status: "failed" });
    expect((await stored(finished)).open).toBe(false);
    await drain();
    await workers.sweep();
    expect((await stored(finished)).swept).toBe(true);
    await expect(readFile(file)).rejects.toThrow();
    await expect(readFile(file.replace(finished, waiting))).rejects.toThrow();
    expect(mail.length).toBe(mails);

    const gone = await as("DELETE", "/me/data", CONFIRM);
    expect(gone.status).toBe(202);
    const { job_id } = gone.body;
    expect((await as("GET", `/me/jobs/${job_id}`)).body.status).toBe("queued");
    await drain();
    const done = (await as("GET", `/me/jobs/${job_id}`)).body;
    expect(done).toMatchObject({ kind: "delete", status: "done", download_url: null });
    expect(await left(lia)).toEqual({});
    expect(mail.length).toBe(mails);
  });

  it("neither delivers nor announces an export running when the account closes (D-092)", async () => {
    const rui = await person("rui");
    const repo = storage.forDataJobs(rui);
    const id = await repo.request("export");
    expect(await storage.dataJobs.claim()).toMatchObject({ job_id: id });
    await storage.forCompany(boss).updateMember(rui.user_id, { status: "deactivated" });
    // As the worker that had already read the files would.
    await repo.finish(id, "done");
    const row = await query(
      urlFor(database),
      "SELECT status, download_expires_at FROM data_jobs WHERE id = $1",
      [id],
    );
    expect(row.rows[0]).toEqual({ status: "failed", download_expires_at: null });
    // Not revived by reactivation.
    await storage.forCompany(boss).updateMember(rui.user_id, { status: "active" });
    expect((await repo.job(id))?.status).toBe("failed");
  });

  it("sends nothing for a deactivated person's export, however it was queued (D-092)", async () => {
    const eva = await person("eva");
    const id = await storage.forDataJobs(eva).request("export");
    await storage.forCompany(boss).updateMember(eva.user_id, { status: "deactivated" });
    // Past the trigger: the worker itself refuses.
    await query(urlFor(database), "UPDATE data_jobs SET status = 'queued' WHERE id = $1", [id]);
    const mails = mail.length;
    await drain();
    const row = await query(urlFor(database), "SELECT status FROM data_jobs WHERE id = $1", [id]);
    expect(row.rows[0].status).toBe("failed");
    expect(mail.length).toBe(mails);
  });
});
