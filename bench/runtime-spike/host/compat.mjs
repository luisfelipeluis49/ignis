// Runs every check on every runtime. `./run.sh compat [name...]` reruns only the named checks.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const here = new URL("../", import.meta.url).pathname;
const NET = "t2spike-net";
// [check, hard-failure group (checks sharing one are alternatives), needs the services]
const checks = [
  ["contracts", "contracts"],
  ["silero-native", "onnxruntime-silero"],
  ["silero-wasm", "onnxruntime-silero"],
  ["smartturn-native", "onnxruntime-smartturn"],
  ["smartturn-wasm", "onnxruntime-smartturn"],
  ["opus-native", "opus"],
  ["opus-decoder", "opus"],
  ["opusscript", "opus"],
  ["pg", "postgres", true],
  ["postgres.js", "postgres", true],
  ["iovalkey", "valkey", true],
  ["valkey-glide", "valkey", true],
  ...["aws-s3", "aws-secrets-manager", "aws-sesv2", "aws-bedrock-runtime"].map((n) => [n, n]),
  ...[
    "anthropic",
    "openai",
    "genai",
    "deepgram",
    "soniox",
    "gladia",
    "elevenlabs",
    "assemblyai",
    "cartesia",
    "azure-speech",
    "google-tts",
  ].map((n) => [`sdk-${n}`, `sdk-${n}`]),
  ["fastify", null],
  ["hono", null],
];
const runtimes = {
  node22: ["--entrypoint", "node", "t2spike-node22"],
  deno: ["--entrypoint", "deno", "t2spike-deno", "run", "-A"],
  node24: ["--entrypoint", "node", "t2spike-node24"],
};
const only = process.argv.slice(2);

for (const [runtime, command] of Object.entries(runtimes)) {
  const file = `${here}results/compat-${runtime}.json`;
  const previous = only.length && existsSync(file) ? JSON.parse(readFileSync(file)).checks : [];
  const out = [];
  for (const [name, hard, services] of checks) {
    if (only.length && !only.includes(name)) {
      const kept = previous.find((c) => c.name === name);
      if (kept) out.push(kept);
      continue;
    }
    let record;
    try {
      const stdout = execFileSync(
        "docker",
        [
          "run",
          "--rm",
          "--name",
          "t2spike-compat",
          "--network",
          services ? NET : "none",
          "--cpus=1",
          "--memory=2g",
          "--cpuset-cpus=2,10",
          "-v",
          `${here}models:/models:ro`,
          "-v",
          `${here}certs:/certs:ro`,
          ...command,
          "src/compat.ts",
          name,
        ],
        { encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] },
      );
      record = JSON.parse(stdout.trim().split("\n").at(-1));
    } catch (error) {
      record = {
        name,
        ok: false,
        error: `exit ${error.status}: ${String(error.stderr).slice(-1200)}`,
      };
      try {
        execFileSync("docker", ["rm", "-f", "t2spike-compat"], { stdio: "ignore" });
      } catch {}
    }
    console.log(`${runtime} ${name}: ${record.ok ? "ok" : `FAIL ${record.error.slice(0, 600)}`}`);
    out.push({ ...record, hard });
  }
  const version = execFileSync(
    "docker",
    ["run", "--rm", "--network", "none", ...command.slice(0, 3), "--version"],
    { encoding: "utf8" },
  ).trim();
  writeFileSync(file, `${JSON.stringify({ runtime, version, checks: out }, null, 2)}\n`);
}
