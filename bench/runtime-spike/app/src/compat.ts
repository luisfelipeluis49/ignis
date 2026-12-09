// One compatibility check per process (a crashing add-on then takes down only its own check).
// Usage: compat.ts <name>. Prints one JSON line. Vendor SDKs are only imported and constructed,
// with placeholder strings and no network.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import process from "node:process";
import {
  assert,
  awsBedrock,
  awsS3,
  awsSecrets,
  awsSes,
  glide,
  iovalkey,
  pgDriver,
  postgresJs,
} from "./compat-services.ts";

const require = createRequire(import.meta.url);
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
