// One compatibility check per process (a crashing add-on then takes down only its own check).
// Usage: compat.ts <name>. Prints one JSON line. Vendor SDKs are only imported and constructed,
// with placeholder strings and no network.
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createH2Server } from "node:http2";
import { createRequire } from "node:module";
import process from "node:process";

const require = createRequire(import.meta.url);
const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};
const percentiles = (values: number[]) => {
  values.sort((a, b) => a - b);
  return {
    p50Ms: values[Math.floor(values.length * 0.5)],
    p95Ms: values[Math.floor(values.length * 0.95)],
  };
};
async function time(runs: number, fn: () => Promise<unknown>) {
  for (let i = 0; i < 5; i++) await fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    await fn();
    times.push(performance.now() - t);
  }
  return percentiles(times);
}

// ---- contracts ----
async function contracts() {
  const c: any = await import("@ignis/contracts");
  const example = (path: string) =>
    JSON.parse(
      readFileSync(new URL(import.meta.resolve(`@ignis/contracts/examples/${path}`)), "utf8"),
    );
  let n = 0;
  for (const type of c.CLIENT_MESSAGE_TYPES) {
    assert(c.validateClientMessage(example(`client/${type}.json`)), type);
    n++;
  }
  for (const type of c.SERVER_EVENT_TYPES) {
    assert(c.validateServerEvent(example(`events/${type}.json`)), type);
    n++;
  }
  assert(!c.validateClientMessage({ type: "nope" }), "invalid accepted");
  return { examplesValidated: n };
}

// ---- onnxruntime ----
const MODELS = "/models";
async function loadOrt(flavour: "native" | "wasm") {
  if (flavour === "native") {
    const ort: any = require("onnxruntime-node");
    return {
      ort,
      create: (file: string) => ort.InferenceSession.create(`${MODELS}/${file}`, opts),
    };
  }
  const ort: any = await import("onnxruntime-web");
  ort.env.wasm.numThreads = 1;
  return {
    ort,
    create: (file: string) =>
      ort.InferenceSession.create(new Uint8Array(readFileSync(`${MODELS}/${file}`)), opts),
  };
}
const opts = { intraOpNumThreads: 1, interOpNumThreads: 1 };

async function silero(flavour: "native" | "wasm") {
  const { ort, create } = await loadOrt(flavour);
  const t = performance.now();
  const session = await create("silero_vad.onnx");
  const loadMs = performance.now() - t;
  // 32 ms at 16 kHz: 64 samples of context + 512 new samples.
  const input = Float32Array.from({ length: 576 }, (_, i) => 0.3 * Math.sin(i / 5));
  let state = new ort.Tensor("float32", new Float32Array(256), [2, 1, 128]);
  let probability = -1;
  const latency = await time(1000, async () => {
    const out = await session.run({
      input: new ort.Tensor("float32", input, [1, 576]),
      state,
      sr: new ort.Tensor("int64", BigInt64Array.from([16000n]), []),
    });
    state = out.stateN;
    probability = out.output.data[0];
  });
  assert(probability >= 0 && probability <= 1, `probability ${probability}`);
  return { loadMs, ...latency, inputs: session.inputNames };
}

async function smartTurn(flavour: "native" | "wasm") {
  const { ort, create } = await loadOrt(flavour);
  const t = performance.now();
  const session = await create("smart-turn-v3.2-cpu.onnx");
  const loadMs = performance.now() - t;
  // Correct shape (80 mel bins x 800 frames), synthetic values: feature extraction is not built.
  const features = Float32Array.from({ length: 80 * 800 }, (_, i) => Math.sin(i / 11) * 0.5);
  let out: any;
  const latency = await time(50, async () => {
    out = await session.run({
      [session.inputNames[0]]: new ort.Tensor("float32", features, [1, 80, 800]),
    });
  });
  const value = (Object.values(out)[0] as any).data[0];
  assert(Number.isFinite(value), "no output");
  return { loadMs, ...latency, inputs: session.inputNames };
}

// ---- opus ----
async function opus(impl: "native" | "opus-decoder" | "opusscript") {
  const { decoderFactory, encodeCorpus } = await import("./opus.ts");
  const decoder = await (await decoderFactory(impl))();
  let samples = 0;
  for (const packet of encodeCorpus(50)) samples += decoder.decode(packet);
  assert(samples === 50 * 320, `decoded ${samples}`);
  return { samples };
}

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

async function pgDriver() {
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

async function postgresJs() {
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
async function iovalkey() {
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

async function glide() {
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

async function awsS3() {
  const { S3Client, PutObjectCommand }: any = await import("@aws-sdk/client-s3");
  const s = await stub("", "application/xml");
  const out = await new S3Client({ ...s.config, forcePathStyle: true }).send(
    new PutObjectCommand({ Bucket: "b", Key: "k", Body: "x" }),
  );
  s.signed();
  return { status: out.$metadata.httpStatusCode };
}
async function awsSecrets() {
  const m: any = await import("@aws-sdk/client-secrets-manager");
  const s = await stub('{"SecretString":"v"}', "application/x-amz-json-1.1");
  const out = await new m.SecretsManagerClient(s.config).send(
    new m.GetSecretValueCommand({ SecretId: "x" }),
  );
  s.signed();
  assert(out.SecretString === "v", "body");
  return {};
}
async function awsSes() {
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
async function awsBedrock() {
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

// ---- vendor SDKs: import and construct only ----
const KEY = "placeholder";
const sdks: Record<string, [string, (m: any) => unknown]> = {
  anthropic: ["@anthropic-ai/sdk", (m) => new m.default({ apiKey: KEY }).messages.stream],
  openai: ["openai", (m) => new m.default({ apiKey: KEY }).chat.completions.create],
  genai: ["@google/genai", (m) => new m.GoogleGenAI({ apiKey: KEY }).models.generateContentStream],
  deepgram: ["@deepgram/sdk", (m) => new m.DeepgramClient({ apiKey: KEY }).listen],
  soniox: ["@soniox/node", (m) => new m.SonioxNodeClient({ api_key: KEY }).realtime],
  gladia: ["@gladiaio/sdk", (m) => new m.GladiaClient({ apiKey: KEY }).liveV2],
  elevenlabs: [
    "@elevenlabs/elevenlabs-js",
    (m) => new m.ElevenLabsClient({ apiKey: KEY }).textToSpeech,
  ],
  assemblyai: ["assemblyai", (m) => new m.AssemblyAI({ apiKey: KEY }).streaming],
  cartesia: ["@cartesia/cartesia-js", (m) => new m.default({ apiKey: KEY }).tts],
  "azure-speech": [
    "microsoft-cognitiveservices-speech-sdk",
    (m) => (m.default ?? m).SpeechConfig.fromSubscription(KEY, "brazilsouth"),
  ],
  "google-tts": [
    "@google-cloud/text-to-speech",
    (m) => new (m.default ?? m).TextToSpeechClient({ apiKey: KEY }).synthesizeSpeech,
  ],
};
async function sdk(name: string) {
  const [pkg, construct] = sdks[name]!;
  const loaded = await import(pkg);
  assert(construct(loaded), `${pkg}: expected member missing`);
  return { pkg };
}

// ---- HTTP frameworks (library choice, not a hard failure) ----
async function fastify() {
  const { default: Fastify }: any = await import("fastify");
  const app = Fastify();
  app.get("/health", async () => ({ status: "ok" }));
  const address = await app.listen({ port: 0, host: "127.0.0.1" });
  assert((await (await fetch(`${address}/health`)).json()).status === "ok", "body");
  await app.close();
  return {};
}
async function hono() {
  const { Hono }: any = await import("hono");
  const { serve }: any = await import("@hono/node-server");
  const app = new Hono();
  app.get("/health", (c: any) => c.json({ status: "ok" }));
  const server: any = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${server.address().port}/health`;
  assert((await (await fetch(url)).json()).status === "ok", "body");
  server.close();
  server.closeAllConnections?.();
  return {};
}

const checks: Record<string, () => Promise<object>> = {
  contracts,
  "silero-native": () => silero("native"),
  "silero-wasm": () => silero("wasm"),
  "smartturn-native": () => smartTurn("native"),
  "smartturn-wasm": () => smartTurn("wasm"),
  "opus-native": () => opus("native"),
  "opus-decoder": () => opus("opus-decoder"),
  opusscript: () => opus("opusscript"),
  pg: pgDriver,
  "postgres.js": postgresJs,
  iovalkey,
  "valkey-glide": glide,
  "aws-s3": awsS3,
  "aws-secrets-manager": awsSecrets,
  "aws-sesv2": awsSes,
  "aws-bedrock-runtime": awsBedrock,
  fastify,
  hono,
  ...Object.fromEntries(Object.keys(sdks).map((n) => [`sdk-${n}`, () => sdk(n)])),
};

const name = process.argv[2]!;
const t = performance.now();
try {
  const detail = await checks[name]!();
  console.log(JSON.stringify({ name, ok: true, ms: performance.now() - t, detail }));
} catch (error: any) {
  console.log(
    JSON.stringify({
      name,
      ok: false,
      ms: performance.now() - t,
      error: String(error?.stack ?? error).slice(0, 1200),
    }),
  );
}
process.exit(0);
