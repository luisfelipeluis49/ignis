// The client behind scripts/demo-m8.sh. Four members of a company, with backdated meetings; its
// admin reads the team view and the audit log; a member exports and deletes their data, and the
// admin deletes another's. Exits non-zero otherwise.
//
// The gateway and the data jobs run in this process, on the real Postgres and Valkey. Mail and the
// export store are fakes: nothing leaves this machine.
// The team view counts only whole weeks that have ended (D-079), so the meetings and what was
// needed in them are inserted by the database's superuser, as test/insights.test.ts does. That is
// for this demo's throwaway database only: no route or backend code can backdate.
// Environment: IGNIS_ENV (dev), DATABASE_URL (the application's login), REDIS_URL,
// SESSION_SIGNING_KEY, IGNIS_DEV_EXPORT_DIR, IGNIS_DEMO_COMPANY (what the operator script
// printed) and IGNIS_DEMO_SEED_URL (the superuser).
//
// Imports are by path: scripts/ is not a package of the workspace.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import {
  type AuditEvent,
  type CompanyInsights,
  type Job,
  validateCompanyInsights,
} from "../packages/contracts/src/index.js";
import { FakeAsr } from "../services/core/src/asr/fake.ts";
import { signToken } from "../services/core/src/auth.ts";
import { loadSigningKey } from "../services/core/src/config.ts";
import { storagePeople } from "../services/core/src/gateway/auth.ts";
import { createFastLog } from "../services/core/src/gateway/fastlog.ts";
import { valkeyRateLimiter } from "../services/core/src/gateway/ratelimit.ts";
import { createGateway } from "../services/core/src/gateway/server.ts";
import { createObjects } from "../services/core/src/integrations/objects.ts";
import { createLog } from "../services/core/src/log.ts";
import { valkeyPackStore } from "../services/core/src/memory/packstore.ts";
import { ScriptedModel } from "../services/core/src/models/scripted.ts";
import { openStorage } from "../services/core/src/storage/index.ts";
import { connectDependencies } from "../services/core/src/storage/ready.ts";
import { dataJobs } from "../services/core/src/workers/datajobs.ts";
import { createPublisher, dropQueued } from "../services/core/src/workers/queue.ts";

function check(ok: unknown, what: string): asserts ok {
  if (ok) return;
  console.error(`demo: ${what}`);
  process.exit(1);
}

setTimeout(() => check(false, "timed out"), 60_000);

function env(name: string): string {
  const value = process.env[name];
  check(value, `${name} is not set`);
  return value;
}

// Backdating is for a local development database and nothing else.
const seedUrl = env("IGNIS_DEMO_SEED_URL");
check(
  env("IGNIS_ENV") === "dev" && new URL(seedUrl).hostname === "127.0.0.1",
  "the demo only writes to a local development database",
);

// The gateway and the workers' data jobs.
const databaseUrl = env("DATABASE_URL");
const redisUrl = env("REDIS_URL");
const signingKey = loadSigningKey(process.env);
const logs: string[] = [];
const log = createLog((line) => logs.push(line));
const storage = openStorage({ databaseUrl, retentionDays: 30 });
const objects = createObjects(process.env);
check(objects, "there is no export store");
const packs = valkeyPackStore(redisUrl, log);
const gateway = createGateway({
  region: "sa-east-1",
  env: "dev",
  signingKey,
  people: storagePeople(storage, "sa-east-1"),
  dependencies: connectDependencies(databaseUrl, redisUrl, log),
  asr: new FakeAsr(),
  model: new ScriptedModel([]),
  slow: { storage, queue: createPublisher(redisUrl, log) },
  limiter: valkeyRateLimiter(redisUrl, log),
  exports: objects,
  packs,
  log,
  fastLog: createFastLog((line) => logs.push(line)),
});
const base = `http://127.0.0.1:${gateway.listen("127.0.0.1", 0)}`;

const core = createRequire(new URL("../services/core/package.json", import.meta.url));
const { Redis } = core("iovalkey");
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
const mailed: string[] = [];
const jobs = dataJobs({
  storage,
  caches: {
    dropQueued: (scope) => dropQueued(redis, scope),
    removePack: (company_id, session_id) => packs.remove(company_id, session_id),
  },
  objects,
  email: { send: async (email) => void mailed.push(email.text) },
  webUrl: "http://localhost:5173/sign-in",
  log,
});

async function request(method: string, path: string, token: string, body?: object | string) {
  const csv = typeof body === "string";
  const response = await fetch(`${base}/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": csv ? "text/csv" : "application/json" }),
    },
    ...(body === undefined ? {} : { body: csv ? body : JSON.stringify(body) }),
  });
  return { status: response.status, text: await response.text() };
}

async function call<T>(method: string, path: string, token: string, body?: object | string) {
  const { status, text } = await request(method, path, token, body);
  check(status >= 200 && status < 300, `${method} ${path} answered ${status}`);
  return (text ? JSON.parse(text) : null) as T;
}

// The company, its admin and six members.
const { company_id, user_id } = JSON.parse(env("IGNIS_DEMO_COMPANY"));
const token = (id: string) =>
  signToken({ company_id, user_id: id, role: "member" }, signingKey, "sa-east-1", "dev");
const admin = token(user_id);

async function member(name: string) {
  const email = `${name.toLowerCase()}@demo.invalid`;
  const added = await call<{ user_id: string }>("POST", "/company/members", admin, {
    email,
    display_name: name,
    role: "member",
    native_language: "pt-BR",
    learning_language: "en",
  });
  return { user_id: added.user_id, name, email, token: token(added.user_id) };
}
const marina = await member("Marina");
const rafael = await member("Rafael");
const beatriz = await member("Beatriz");
const thiago = await member("Thiago");
const julia = await member("Julia");
const pedro = await member("Pedro");
const people = [marina, rafael, beatriz, thiago, julia, pedro];

const settings = await call<object>("GET", "/company/settings", admin);
await call("PUT", "/company/settings", admin, { ...settings, notice_required: true });
await call(
  "POST",
  "/company/terms/import",
  admin,
  "surface,language,kind,meaning,meaning_language,plain\nZephyr,en,product,o sistema,pt-BR,\n",
);

// Seeded before the team view is first read: reading it freezes the weeks, once and for all.
const pg = core("pg");
const db = new pg.Client({ connectionString: seedUrl });
await db.connect();

/** Midday on the Wednesday of the week `ago` weeks before the last one the team view counts. */
async function wednesday(ago: number): Promise<string> {
  const found = await db.query(
    `SELECT (date_trunc('week', (now() - interval '1 day') AT TIME ZONE 'UTC')
        - make_interval(weeks => $1::int + 1) + interval '2 days 12 hours')
        AT TIME ZONE 'UTC' AS at`,
    [ago],
  );
  return found.rows[0].at.toISOString();
}

/** One meeting of these people; returns each one's session. */
async function met(who: typeof people, at: string): Promise<Map<string, string>> {
  const meeting = crypto.randomUUID();
  await db.query(
    `INSERT INTO meetings (company_id, id, profile, language_pair, started_at, ended_at)
     VALUES ($1, $2, 'team', 'en|pt-BR', $3, $3)`,
    [company_id, meeting, at],
  );
  const sessions = new Map<string, string>();
  for (const person of who) {
    const session = crypto.randomUUID();
    sessions.set(person.user_id, session);
    await db.query(
      `INSERT INTO sessions (company_id, id, meeting_id, user_id, mode, started_at, ended_at)
       VALUES ($1, $2, $3, $4, 'meeting', $5, $5)`,
      [company_id, session, meeting, person.user_id, at],
    );
  }
  return sessions;
}

async function needed(
  sessions: Map<string, string>,
  who: typeof people,
  expression: string,
  meaning: string,
  at: string,
) {
  for (const person of who)
    await db.query(
      `INSERT INTO word_moments (company_id, id, user_id, session_id, segment_id, expression,
         expression_key, meaning, language, signal, at)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, 'en', 'code_switch', $8)`,
      [
        company_id,
        crypto.randomUUID(),
        person.user_id,
        sessions.get(person.user_id),
        crypto.randomUUID(),
        expression,
        meaning,
        at,
      ],
    );
}

const earlier = await wednesday(1);
const first = await met(people, earlier);
await needed(first, [marina, rafael, beatriz], "umbrella", "guarda-chuva", earlier);
const recent = await wednesday(0);
const second = await met(people, recent);
await needed(second, [marina, rafael, beatriz, thiago], "postpone", "adiar", recent);
// All but one of the six: must never be shown (D-086).
await needed(second, [rafael, beatriz, thiago, julia, pedro], "invoice", "boleto", recent);
// Two people only: must never be shown.
await needed(second, [marina, rafael], "receipt", "recibo", recent);
await met([marina, rafael, beatriz], recent);
// A word card each for two of them, for the export and the deletions to find.
for (const person of [marina, rafael])
  await db.query(
    `INSERT INTO learning_events (company_id, id, user_id, expression, expression_key, language,
       meaning, first_signal, learning_state, state_history, last_moment_at)
     VALUES ($1, $2, $3, 'postpone', 'postpone', 'en', 'adiar', 'code_switch', 'DISCOVERED',
       $4, $5)`,
    [
      company_id,
      crypto.randomUUID(),
      person.user_id,
      JSON.stringify([{ learning_state: "DISCOVERED", at: recent }]),
      recent,
    ],
  );
await db.end();
console.log("ok: a company, six members and two weeks of backdated meetings");

// The team view.
const view = await request("GET", "/company/insights?days=30", admin);
check(view.status === 200, `the team view answered ${view.status}`);
const insights = JSON.parse(view.text) as CompanyInsights;
check(validateCompanyInsights(insights), "the team view breaks the contract");
check(!insights.suppressed && insights.meetings === 3, "the month's meetings are not the 3 held");
check(insights.active_seats === 6, "the active seats are wrong");
check(
  insights.needed_expressions.map((e) => `${e.expression} ${e.people}`).join() ===
    "postpone 4,umbrella 3",
  "the most needed expressions are wrong",
);
check(!/receipt|recibo/.test(view.text), "an expression needed by two people is shown");
check(!/invoice|boleto/.test(view.text), "an expression of all but one active person is shown");
for (const person of [{ user_id, name: "Admin", email: "admin@demo.invalid" }, ...people])
  for (const named of [person.name, person.email, person.user_id])
    check(!view.text.includes(named), "the team view names somebody");
check((await request("GET", "/company/insights", marina.token)).status === 403, "not admin only");
const shown = insights.needed_expressions.map((e) => `"${e.expression}" (${e.people} people)`);
console.log(`ok: the admin sees ${insights.meetings} meetings and ${shown.join(", ")}`);
console.log('ok: no names; "receipt" (two people) and "invoice" (five of six) are absent');

// Export: the person's own data and nobody else's.
async function done(job_id: string, who: string): Promise<Job> {
  while (await jobs.runNext());
  const job = await call<Job>("GET", `/me/jobs/${job_id}`, who);
  check(job.status === "done", `a ${job.kind} job is ${job.status}`);
  return job;
}

/** Reads the zip of services/core/src/workers/zip.ts. */
function unzip(bytes: Buffer): Record<string, string> {
  const files: Record<string, string> = {};
  for (let at = 0; bytes.readUInt32LE(at) === 0x04034b50; ) {
    const size = bytes.readUInt32LE(at + 18);
    const nameEnd = at + 30 + bytes.readUInt16LE(at + 26);
    const data = nameEnd + bytes.readUInt16LE(at + 28);
    const name = bytes.toString("utf8", at + 30, nameEnd);
    files[name] = inflateRawSync(bytes.subarray(data, data + size)).toString("utf8");
    at = data + size;
  }
  return files;
}

const asked = await call<{ job_id: string }>("POST", "/me/export", marina.token, {});
const exported = await done(asked.job_id, marina.token);
check(exported.download_url, "the export has no link");
check((await request("GET", `/me/jobs/${asked.job_id}`, admin)).status === 404, "admin saw it");
const files = unzip(await readFile(fileURLToPath(exported.download_url)));
const expected = [
  "consents",
  "feedback",
  "moments",
  "my_lines",
  "practice",
  "profile",
  "reports",
  "shared_lines",
  "words",
].map((name) => `${name}.json`);
check(
  Object.keys(files).sort().join() === expected.join(),
  "the export's files are not those of M8-formats",
);
const moments = JSON.parse(files["moments.json"] as string) as { expression: string }[];
check(
  moments
    .map((m) => m.expression)
    .sort()
    .join() === "postpone,receipt,umbrella",
  "the export's moments are not the person's three",
);
for (const other of [rafael, beatriz, thiago])
  check(!Object.values(files).join().includes(other.user_id), "the export holds another's data");
check(mailed.length === 1 && !mailed[0]?.includes("file:"), "no notice, or it links to the file");
check(
  mailed[0]?.includes(`http://localhost:5173/?job=${asked.job_id}\n`),
  "the notice does not link to the job",
);
console.log("ok: a member exports their own data; the admin cannot see the job");

// Deletion: their own, and a member's by the admin. The accounts stay.
async function words(who: string): Promise<number> {
  return (await call<{ items: unknown[] }>("GET", "/me/words", who)).items.length;
}
check((await words(marina.token)) === 1 && (await words(rafael.token)) === 1, "no word cards");
const unconfirmed = await request("DELETE", "/me/data", marina.token, {});
check(unconfirmed.status === 422, "deletion did not ask for confirmation");
const confirm = { confirm: "delete" };
const mine = await call<{ job_id: string }>("DELETE", "/me/data", marina.token, confirm);
await done(mine.job_id, marina.token);
check((await words(marina.token)) === 0, "the deleted data is still there");
check((await words(rafael.token)) === 1, "deletion took another person's data");
const path = `/company/members/${rafael.user_id}/delete-data`;
const theirs = await call<{ job_id: string }>("POST", path, admin, confirm);
await done(theirs.job_id, admin);
check((await words(rafael.token)) === 0, "the member's data is still there");
await call("GET", "/me", marina.token);
await call("GET", "/me", rafael.token);
const after = await request("GET", "/company/insights?days=30", admin);
check(after.text === view.text, "deletion changed the frozen team view");
console.log("ok: deletion removes personal data, keeps the accounts and the anonymous counts");

// A closed account (D-092): its data link deletes, and exports nothing.
await call("PATCH", `/company/members/${julia.user_id}`, admin, { status: "deactivated" });
const closed = signToken(
  { company_id, user_id: julia.user_id, role: "member" },
  signingKey,
  "sa-east-1",
  "dev",
  600,
  "data",
);
const refused = await request("POST", "/me/export", closed, {});
check(refused.status === 401, "a deactivated person could ask for an export");
const last = await call<{ job_id: string }>("DELETE", "/me/data", closed, confirm);
await done(last.job_id, closed);
console.log("ok: a deactivated member can delete their data, and cannot export it");

// The audit log: what the operator and the admin did, and nothing members did (D-075).
const audit = await call<{ items: AuditEvent[] }>("GET", "/company/audit", admin);
const by = (kind: string) => audit.items.filter((e) => e.actor.kind === kind).map((e) => e.action);
check(by("operator").includes("member.added"), "the operator's action is not in the audit log");
for (const action of [
  "member.added",
  "settings.updated",
  "term.imported",
  "member.data_deleted",
] as const)
  check(by("user").includes(action), `${action} is not in the audit log`);
check(
  audit.items.every((e) => e.actor.kind !== "user" || e.actor.user_id === user_id),
  "the audit log records a member's own action",
);
check((await request("GET", "/company/audit", thiago.token)).status === 403, "not admin only");
console.log(`ok: the audit log shows ${[...new Set(by("user"))].sort().join(", ")}`);

const fault = /"event":"(http_error|data_job_failed|export_notice_failed|queue_error)"/;
check(!logs.some((line) => fault.test(line)), "the backend reported a fault");
process.exit(0);
