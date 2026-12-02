// Postgres, Valkey Streams, and AWS SDK v3 compatibility checks for compat.ts.
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createH2Server } from "node:http2";

export const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};

// ---- Postgres ----
const ca = () => readFileSync("/certs/ca.crt", "utf8");
const otherCa = () => readFileSync("/certs/other-ca.crt", "utf8");
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const SETUP = `
  create extension if not exists vector;
  drop table if exists notes;
  create table notes (id serial primary key, company_id uuid not null, body text, embedding vector(3));
  alter table notes enable row level security;
  alter table notes force row level security;
  create policy company on notes using (company_id = current_setting('app.company_id')::uuid)
    with check (company_id = current_setting('app.company_id')::uuid);
  drop role if exists app;
  create role app login password 'app' nobypassrls;
  grant select, insert on notes to app;
  grant usage on sequence notes_id_seq to app;
  insert into notes (company_id, body, embedding) values
    ('${A}', 'a', '[1,0,0]'), ('${B}', 'b', '[0,1,0]'), ('${B}', 'b2', '[0,0,1]');
`;
type Query = (text: string, values?: unknown[]) => Promise<any[]>;
interface Driver {
  admin(sql: string): Promise<void>;
  /** Runs fn on one connection inside one transaction. */
  tx<T>(fn: (q: Query) => Promise<T>): Promise<T>;
  plain: Query;
  rejectsOtherCa(): Promise<boolean>;
  end(): Promise<void>;
}

async function rls(driver: Driver) {
  await driver.admin(SETUP);
  const scoped = (company: string) =>
    driver.tx(async (q) => {
      await q("select set_config('app.company_id', $1, true)", [company]);
      const rows = await q("select company_id from notes");
      assert(
        rows.every((r) => r.company_id === company),
        "saw another company",
      );
      return rows.length;
    });
  assert((await scoped(A)) === 1, "A rows");
  assert((await scoped(B)) === 2, "B rows");
  const counts = await Promise.all(Array.from({ length: 200 }, (_, i) => scoped(i % 2 ? B : A)));
  assert(
    counts.every((n, i) => n === (i % 2 ? 2 : 1)),
    "concurrent isolation",
  );
  let crossInsert = "accepted";
  await driver
    .tx(async (q) => {
      await q("select set_config('app.company_id', $1, true)", [A]);
      await q("insert into notes (company_id, body) values ($1, 'x')", [B]);
    })
    .catch((e) => {
      crossInsert = e.code;
    });
  assert(crossInsert === "42501", `cross-company insert: ${crossInsert}`);
  // After the transaction, the same pooled connection must not keep the company.
  let unscoped = "";
  try {
    unscoped = `${(await driver.plain("select 1 from notes")).length} rows`;
  } catch (e: any) {
    unscoped = `error ${e.code}`;
  }
  assert(unscoped === "0 rows" || unscoped.startsWith("error"), unscoped);
  const nearest = await driver.tx(async (q) => {
    await q("select set_config('app.company_id', $1, true)", [B]);
    return q("select body from notes order by embedding <-> $1::vector limit 1", ["[0,0,0.9]"]);
  });
  assert(nearest[0].body === "b2", "pgvector");
  const [tls] = await driver.plain(
    "select ssl, version from pg_stat_ssl where pid = pg_backend_pid()",
  );
  assert(tls.ssl === true, "not TLS");
  assert(await driver.rejectsOtherCa(), "accepted a certificate from the wrong CA");
  await driver.end();
  return { tls: tls.version, unscopedAfterTransaction: unscoped };
}

export async function pgDriver() {
  const { default: pg }: any = await import("pg");
  const config = (user: string, password: string, trust = ca()) => ({
    host: "t2spike-pg",
    database: "postgres",
    user,
    password,
    ssl: { ca: trust, rejectUnauthorized: true },
  });
  let pool: any;
  return rls({
    async admin(sql) {
      const client = new pg.Client(config("postgres", "spike"));
      await client.connect();
      await client.query(sql);
      await client.end();
      pool = new pg.Pool({ ...config("app", "app"), max: 5 });
    },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await fn(async (t, v) => (await client.query(t, v)).rows);
        await client.query("commit");
        return result;
      } catch (e) {
        await client.query("rollback");
        throw e;
      } finally {
        client.release();
      }
    },
    plain: async (t, v) => (await pool.query(t, v)).rows,
    async rejectsOtherCa() {
      const client = new pg.Client(config("app", "app", otherCa()));
      return client.connect().then(
        () => client.end().then(() => false),
        () => true,
      );
    },
    end: () => pool.end(),
  });
}

export async function postgresJs() {
  const { default: postgres }: any = await import("postgres");
  const open = (user: string, password: string, max: number, trust = ca()) =>
    postgres({
      host: "t2spike-pg",
      database: "postgres",
      username: user,
      password,
      max,
      ssl: { ca: trust, rejectUnauthorized: true },
      connect_timeout: 5,
      onnotice: () => {},
    });
  let sql: any;
  return rls({
    async admin(text) {
      const admin = open("postgres", "spike", 1);
      await admin.unsafe(text);
      await admin.end();
      sql = open("app", "app", 5);
    },
    tx: (fn) => sql.begin((s: any) => fn((t, v) => s.unsafe(t, v ?? []))),
    plain: (t, v) => sql.unsafe(t, v ?? []),
    async rejectsOtherCa() {
      const bad = open("app", "app", 1, otherCa());
      const rejected = await bad`select 1`.then(
        () => false,
        () => true,
      );
      await bad.end({ timeout: 1 });
      return rejected;
    },
    end: () => sql.end(),
  });
}

// ---- Valkey Streams over TLS ----
export async function iovalkey() {
  const { default: Valkey }: any = await import("iovalkey");
  const open = () =>
    new Valkey({ host: "t2spike-valkey", port: 6380, tls: { ca: ca() }, maxRetriesPerRequest: 1 });
  const reader = open();
  const writer = open();
  const key = "spike:iovalkey";
  await writer.del(key);
  await reader.xgroup("CREATE", key, "g", "$", "MKSTREAM");
  const blocked = reader.xreadgroup("GROUP", "g", "c1", "BLOCK", 3000, "STREAMS", key, ">");
  setTimeout(() => writer.xadd(key, "*", "segment_id", "seg_1"), 100);
  const got = await blocked;
  const id = got[0][1][0][0];
  assert(got[0][1][0][1][1] === "seg_1", "payload");
  assert((await writer.xpending(key, "g"))[0] === 1, "pending");
  const claimed = await writer.xautoclaim(key, "g", "c2", 0, "0");
  assert(claimed[1].length === 1, "autoclaim");
  assert((await writer.xack(key, "g", id)) === 1, "ack");
  await reader.quit();
  await writer.quit();
  return { streams: "xgroup, blocking xreadgroup, xpending, xautoclaim, xack" };
}

export async function glide() {
  const { GlideClient, TimeUnit }: any = await import("@valkey/valkey-glide");
  void TimeUnit;
  const open = () =>
    GlideClient.createClient({
      addresses: [{ host: "t2spike-valkey", port: 6380 }],
      useTLS: true,
      advancedConfiguration: { tlsAdvancedConfiguration: { rootCertificates: Buffer.from(ca()) } },
      requestTimeout: 5000,
    });
  const reader = await open();
  const writer = await open();
  const key = "spike:glide";
  await writer.del([key]);
  await reader.xgroupCreate(key, "g", "$", { mkStream: true });
  const blocked = reader.xreadgroup("g", "c1", { [key]: ">" }, { block: 3000 });
  setTimeout(() => writer.xadd(key, [["segment_id", "seg_1"]]), 100);
  const got = await blocked;
  assert(got?.length === 1, "no entry");
  const id = Object.keys(got[0].value)[0]!;
  assert((await writer.xpending(key, "g"))[0] === 1, "pending");
  const claimed = await writer.xautoclaim(key, "g", "c2", 0, "0");
  assert(Object.keys(claimed[1]).length === 1, "autoclaim");
  assert((await writer.xack(key, "g", [id])) === 1, "ack");
  reader.close();
  writer.close();
  return { streams: "xgroup, blocking xreadgroup, xpending, xautoclaim, xack" };
}

// ---- AWS SDK v3 against a local stub ----
async function stub(body: string, type: string, h2 = false) {
  let authorization = "";
  const handler = (request: any, response: any) => {
    authorization = String(request.headers.authorization);
    request.resume();
    request.on("end", () => {
      response.writeHead(200, { "content-type": type, etag: '"0"' });
      response.end(body);
    });
  };
  const server: any = h2 ? createH2Server(handler) : createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    config: {
      region: "sa-east-1",
      endpoint: `http://127.0.0.1:${server.address().port}`,
      credentials: { accessKeyId: "placeholder", secretAccessKey: "placeholder" },
      maxAttempts: 1,
    },
    signed: () => assert(authorization.startsWith("AWS4-HMAC-SHA256"), "unsigned request"),
  };
}

export async function awsS3() {
  const { S3Client, PutObjectCommand }: any = await import("@aws-sdk/client-s3");
  const s = await stub("", "application/xml");
  const out = await new S3Client({ ...s.config, forcePathStyle: true }).send(
    new PutObjectCommand({ Bucket: "b", Key: "k", Body: "x" }),
  );
  s.signed();
  return { status: out.$metadata.httpStatusCode };
}

export async function awsSecrets() {
  const m: any = await import("@aws-sdk/client-secrets-manager");
  const s = await stub('{"SecretString":"v"}', "application/x-amz-json-1.1");
  const out = await new m.SecretsManagerClient(s.config).send(
    new m.GetSecretValueCommand({ SecretId: "x" }),
  );
  s.signed();
  assert(out.SecretString === "v", "body");
  return {};
}

export async function awsSes() {
  const m: any = await import("@aws-sdk/client-sesv2");
  const s = await stub('{"MessageId":"m1"}', "application/json");
  const out = await new m.SESv2Client(s.config).send(
    new m.SendEmailCommand({
      FromEmailAddress: "a@example.com",
      Destination: { ToAddresses: ["b@example.com"] },
      Content: { Simple: { Subject: { Data: "s" }, Body: { Text: { Data: "t" } } } },
    }),
  );
  s.signed();
  assert(out.MessageId === "m1", "body");
  return {};
}

export async function awsBedrock() {
  const m: any = await import("@aws-sdk/client-bedrock-runtime");
  // The client's default handler is HTTP/2, so the stub is HTTP/2 too.
  const s = await stub(
    JSON.stringify({
      output: { message: { role: "assistant", content: [{ text: "ok" }] } },
      stopReason: "end_turn",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      metrics: { latencyMs: 1 },
    }),
    "application/json",
    true,
  );
  const client = new m.BedrockRuntimeClient(s.config);
  const out = await client.send(
    new m.ConverseCommand({
      modelId: "stub",
      messages: [{ role: "user", content: [{ text: "x" }] }],
    }),
  );
  s.signed();
  assert(out.output.message.content[0].text === "ok", "body");
  client.destroy();
  return { http: 2 };
}
