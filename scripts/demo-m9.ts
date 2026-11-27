// The client behind scripts/demo-m9.sh: region refusal, the region directory and retention.
// Exits non-zero otherwise.
//
// Two gateways, of sa-east-1 and us-east-1, and the directory run in this process. The gateways
// share one real Postgres and Valkey, and a signing key (real stacks share neither), so that the
// region alone refuses. Reports and audit rows older than the retention are inserted by the
// database's superuser, as test/retention.test.ts does: that is for this demo's throwaway database
// only. Nothing leaves this machine.
// Environment: IGNIS_ENV (dev), DATABASE_URL (the application's login), REDIS_URL,
// SESSION_SIGNING_KEY, IGNIS_DEMO_SEED_URL (the superuser) and IGNIS_DEMO_ENTERPRISE, _TEAM and
// _FAR (what the operator script printed).
//
// Imports are by path: scripts/ is not a package of the workspace.
import { createRequire } from "node:module";
import {
  type AuditEvent,
  type CompanySettings,
  validateDirectoryEntry,
} from "../packages/contracts/src/index.js";
import { FakeAsr } from "../services/core/src/asr/fake.ts";
import { signToken } from "../services/core/src/auth.ts";
import { loadSigningKey } from "../services/core/src/config.ts";
import { storagePeople } from "../services/core/src/gateway/auth.ts";
import { createFastLog } from "../services/core/src/gateway/fastlog.ts";
import { valkeyRateLimiter } from "../services/core/src/gateway/ratelimit.ts";
import { createGateway } from "../services/core/src/gateway/server.ts";
import { createLog } from "../services/core/src/log.ts";
import { valkeyPackStore } from "../services/core/src/memory/packstore.ts";
import { ScriptedModel } from "../services/core/src/models/scripted.ts";
import { openStorage } from "../services/core/src/storage/index.ts";
import { connectDependencies } from "../services/core/src/storage/ready.ts";
import { createPublisher } from "../services/core/src/workers/queue.ts";
import { parseEntries } from "../services/directory/src/entries.ts";
import { serve } from "../services/directory/src/server.ts";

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

const databaseUrl = env("DATABASE_URL");
const redisUrl = env("REDIS_URL");
const signingKey = loadSigningKey(process.env);
const logs: string[] = [];
const log = createLog((line) => logs.push(line));
const storage = openStorage({ databaseUrl, retentionDays: 30 });

function deployment(region: string): string {
  const gateway = createGateway({
    region,
    env: "dev",
    signingKey,
    people: storagePeople(storage, region),
    dependencies: connectDependencies(databaseUrl, redisUrl, log),
    asr: new FakeAsr(),
    model: new ScriptedModel([]),
    slow: { storage, queue: createPublisher(redisUrl, log) },
    limiter: valkeyRateLimiter(redisUrl, log),
    packs: valkeyPackStore(redisUrl, log),
    log,
    fastLog: createFastLog((line) => logs.push(line)),
  });
  return `http://127.0.0.1:${gateway.listen("127.0.0.1", 0)}`;
}

interface Scope {
  company_id: string;
  user_id: string;
}
const made = (name: string) => JSON.parse(env(name)) as Scope;
const enterprise = made("IGNIS_DEMO_ENTERPRISE");
const team = made("IGNIS_DEMO_TEAM");
const far = made("IGNIS_DEMO_FAR");
const token = (scope: Scope, region: string) =>
  signToken({ ...scope, role: "member" }, signingKey, region, "dev");

const here = deployment("sa-east-1");
const there = deployment("us-east-1");

async function request(base: string, method: string, path: string, auth: string, body?: unknown) {
  const response = await fetch(`${base}/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${auth}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {} };
}

// Regions (D-099). A token that names this region, for a company of another.
const stray = token(far, "sa-east-1");
for (const [method, path] of [
  ["GET", "/me"],
  ["POST", "/sessions"],
] as const) {
  const refused = await request(here, method, path, stray);
  check(
    refused.status === 403 && refused.body.code === "wrong_region",
    `${method} ${path} answered ${refused.status} to another region's company`,
  );
}
const stream = await fetch(`${here}/v1/stream?session=${crypto.randomUUID()}`, {
  headers: {
    authorization: `Bearer ${stray}`,
    connection: "Upgrade",
    upgrade: "websocket",
    "sec-websocket-version": "13",
    "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
  },
});
const streamBody = (await stream.json()) as { code?: string };
check(stream.status === 403 && streamBody.code === "wrong_region", "the stream was not refused");
console.log("ok: sa-east-1 refuses a us-east-1 company, requests and stream: 403 wrong_region");

const theirs = token(far, "us-east-1");
check((await request(here, "GET", "/me", theirs)).status === 401, "another region's token counted");
check((await request(there, "GET", "/me", theirs)).status === 200, "it fails at home too");
const mine = token(enterprise, "sa-east-1");
check((await request(there, "GET", "/me", mine)).status === 401, "our token counted elsewhere");
console.log("ok: a token counts only in its own region (401 elsewhere, even with the same key)");

// The region directory (D-095).
const entry = { region: "sa-east-1", api_url: "https://api.sa-east-1.example.com" };
const directory = serve({
  directory: parseEntries(JSON.stringify([{ domain: "enterprise.invalid", ...entry }])),
  origins: new Set(),
  proxyHops: 0,
  rateLimit: 100,
  port: 0,
  hostname: "127.0.0.1",
});
async function lookup(domain: string) {
  const query = `domain=${encodeURIComponent(domain)}`;
  const response = await fetch(`http://127.0.0.1:${directory.port}/v1/directory?${query}`);
  return { status: response.status, body: (await response.json()) as Record<string, string> };
}
const listed = await lookup("enterprise.invalid");
check(listed.status === 200 && validateDirectoryEntry(listed.body), "a listed domain got no entry");
check(
  listed.body.region === entry.region && listed.body.api_url === entry.api_url,
  "the directory answered the wrong entry",
);
const unknown = await lookup("team.invalid");
check(unknown.status === 404 && unknown.body.code === "domain_unknown", "not 404 domain_unknown");
check((await lookup("admin@enterprise.invalid")).status === 400, "an email address was looked up");
console.log("ok: the directory answers for a listed domain, 404s others and refuses an address");

// Retention (D-096). Rows on both sides of the periods about to be chosen, 3 and 12 months.
const core = createRequire(new URL("../services/core/package.json", import.meta.url));
const pg = core("pg");
const db = new pg.Client({ connectionString: seedUrl });
await db.connect();

async function report(scope: Scope, months: number): Promise<string> {
  const id = crypto.randomUUID();
  await db.query(
    `INSERT INTO conversation_reports (company_id, id, user_id, session_id, body, created_at)
     VALUES ($1, $2, $3, $4, '{}', now() - make_interval(months => $5))`,
    [scope.company_id, id, scope.user_id, crypto.randomUUID(), months],
  );
  return id;
}

async function audited(scope: Scope, months: number): Promise<string> {
  const id = crypto.randomUUID();
  await db.query(
    `INSERT INTO audit_events (company_id, id, at, actor_kind, action, target_type, target_id)
     VALUES ($1, $2, now() - make_interval(months => $3), 'operator', 'member.added', 'member', $4)`,
    [scope.company_id, id, months, id],
  );
  return id;
}

/** Which of these rows are still there, for example "true,false". */
async function kept(table: "conversation_reports" | "audit_events", ids: string[]) {
  const found = await db.query(`SELECT id FROM ${table} WHERE id = ANY ($1)`, [ids]);
  const left = new Set(found.rows.map((row: { id: string }) => row.id));
  return ids.map((id) => left.has(id)).join();
}

// Within the defaults (12 and 24 months): only the chosen periods can remove the older of each.
const reports = [await report(enterprise, 1), await report(enterprise, 6)];
const entries = [await audited(enterprise, 6), await audited(enterprise, 18)];
const teamReport = await report(team, 6);
const teamEntry = await audited(team, 18);

async function save(scope: Scope, change: Partial<CompanySettings>) {
  const auth = token(scope, "sa-east-1");
  const now = await request(here, "GET", "/company/settings", auth);
  check(now.status === 200, "the settings cannot be read");
  return request(here, "PUT", "/company/settings", auth, { ...now.body, ...change });
}

const chosen = { report_retention_months: 3, audit_retention_months: 12 };
const refused = await save(team, chosen);
check(
  refused.status === 403 && refused.body.code === "enterprise_only",
  "a Team company could set retention",
);
console.log("ok: a Team company is refused (403 enterprise_only)");

check((await save(enterprise, chosen)).status === 200, "an Enterprise company could not set it");
await storage.purgeExpired();
check((await kept("conversation_reports", reports)) === "true,false", "the report purge is wrong");
// D-102: a shorter audit period waits 30 days.
check((await kept("audit_events", entries)) === "true,true", "a shorter audit period took at once");
console.log("ok: shortening audit retention removes nothing for 30 days");
// As if the change had been made 31 days ago.
await db.query(
  "UPDATE audit_retention_changes SET replaced_at = now() - interval '31 days' WHERE company_id = $1",
  [enterprise.company_id],
);
await storage.purgeExpired();
check((await kept("audit_events", entries)) === "true,false", "the audit purge is wrong");
check((await kept("conversation_reports", [teamReport])) === "true", "another's report went");
check((await kept("audit_events", [teamEntry])) === "true", "another's audit row went");
await db.end();
const audit = await request(here, "GET", "/company/audit", token(enterprise, "sa-east-1"));
check(
  (audit.body.items as AuditEvent[]).some((e) => e.action === "settings.updated"),
  "the change is not in the audit log",
);
console.log(
  "ok: Enterprise keeps reports 3 and, after 30 days, audit 12 months; only older ones go",
);

// The refusals above are logged as http_error too: only a server's own fault counts.
const fault = /"event":"queue_error"|"event":"http_error".*"status":5/;
check(!logs.some((line) => fault.test(line)), "the backend reported a fault");
process.exit(0);
