// Load test of the real gateway (AGENTS.md 10.1, M1 row): the backend image on 1 CPU and 2 GB, the
// load generator in another container on other CPUs. Run it with nothing else building.
//
//   corepack pnpm install && node bench/gateway-load/run.mjs
//
// Needs Docker, Linux and Node 22 or newer. Optional: SESSIONS (200), WARMUP (30), DURATION (300),
// SERVER_CPUS ("2,10": one physical core), LOADGEN_CPUS ("4-7,12-15"), LABEL (result file name),
// AWS_REGION (sa-east-1). It migrates the database and seeds usr_load_* members before starting.
// Server memory and CPU are read from the host's /proc and cgroup, so sampling costs the server
// nothing. Only containers, networks and images named t6load-* are created or removed.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, homedir, loadavg } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const results = new URL("./results/", import.meta.url);
// The defaults assume 16 threads (one physical core for the server, others for the load); on a
// smaller host the server takes CPU 0 and the load the rest, unless the variables say otherwise.
const THREADS = cpus().length;
const SERVER_CPUS = process.env.SERVER_CPUS ?? (THREADS >= 16 ? "2,10" : "0");
const LOADGEN_CPUS =
  process.env.LOADGEN_CPUS ??
  (THREADS >= 16 ? "4-7,12-15" : THREADS >= 2 ? `1-${THREADS - 1}` : "0");
if (THREADS < 2 && !process.env.LOADGEN_CPUS) {
  console.warn("gateway-load: single-CPU host; server and loadgen share CPU 0");
}
const REGION = process.env.AWS_REGION || "sa-east-1";
// The owner login migrates and seeds; the gateway uses the non-owner login that `--dev-login`
// creates, so row-level security applies to it as in production (D-102, M6).
const OWNER_URL = "postgresql://ignis:ignis_dev_only@t6load-pg:5432/ignis";
const APP_URL = "postgresql://ignis_app_dev:ignis_app_dev_only@t6load-pg:5432/ignis";
const PER_USER = 5;
const UID_GID = `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`;
const SESSIONS = Number(process.env.SESSIONS ?? 200);
if (!Number.isInteger(SESSIONS) || SESSIONS < 1) {
  throw new Error("SESSIONS must be a positive integer");
}
const WARMUP = Number(process.env.WARMUP ?? 30);
const DURATION = Number(process.env.DURATION ?? 300);
const SOURCES = Number(process.env.SOURCES ?? 1);
if (SOURCES !== 1 && SOURCES !== 2) throw new Error("SOURCES must be 1 or 2");
const TLS = process.env.TLS === "1" || process.env.TLS === "true";
const VENDOR = process.env.VENDOR ?? "fake";
if (VENDOR !== "fake" && VENDOR !== "deepgram") throw new Error("VENDOR must be fake or deepgram");
const LABEL = process.env.LABEL ?? `load-bun-${SESSIONS}`;
const NET = "t6load-net";
const IMAGE = "t6load-core";
const BUN_IMAGE = "oven/bun:1.4.5";
const CONTAINERS = [
  "t6load-loadgen",
  "t6load-gateway",
  "t6load-vendor",
  "t6load-pg",
  "t6load-valkey",
];
let certDir = null;

const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 }).trim();
const quiet = (...args) => {
  try {
    execFileSync("docker", args, { stdio: "ignore" });
  } catch {}
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanup = () => {
  quiet("rm", "-f", "-v", ...CONTAINERS);
  quiet("network", "rm", NET);
  if (certDir) {
    rmSync(certDir, { recursive: true, force: true });
    certDir = null;
  }
};

function createEphemeralCerts() {
  const base = join(homedir(), ".ignis");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "t6load-certs-"));
  const ext = join(dir, "ext.cnf");
  writeFileSync(
    ext,
    [
      "subjectAltName=DNS:t6load-gateway,DNS:t6load-vendor,DNS:localhost,IP:127.0.0.1",
      "basicConstraints=CA:FALSE",
      "keyUsage=digitalSignature,keyEncipherment",
      "extendedKeyUsage=serverAuth",
    ].join("\n"),
  );
  execFileSync("openssl", [
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
    "-keyout",
    join(dir, "ca.key"),
    "-out",
    join(dir, "ca.pem"),
    "-days",
    "1",
    "-subj",
    "/CN=Ignis Load Test CA",
  ]);
  execFileSync("openssl", [
    "req",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
    "-keyout",
    join(dir, "server.key"),
    "-out",
    join(dir, "server.csr"),
    "-subj",
    "/CN=t6load-gateway",
  ]);
  execFileSync("openssl", [
    "x509",
    "-req",
    "-in",
    join(dir, "server.csr"),
    "-CA",
    join(dir, "ca.pem"),
    "-CAkey",
    join(dir, "ca.key"),
    "-CAcreateserial",
    "-out",
    join(dir, "server.pem"),
    "-days",
    "1",
    "-extfile",
    ext,
  ]);
  // Non-root container user (1000:1000) reads mounted certs read-only.
  execFileSync("chmod", [
    "644",
    join(dir, "ca.pem"),
    join(dir, "server.pem"),
    join(dir, "server.key"),
  ]);
  return dir;
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    cleanup();
    process.exit(1);
  });
}

async function until(what, test) {
  for (let i = 0; i < 300; i++) {
    if (test()) return;
    await sleep(200);
  }
  throw new Error(`${what} did not become ready`);
}

function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? null;
  return { n: sorted.length, p50: at(50), p95: at(95), p99: at(99), max: sorted.at(-1) ?? null };
}

mkdirSync(results, { recursive: true });
cleanup();
try {
  docker("build", "-q", "-f", `${root}/infra/docker/Dockerfile`, "-t", IMAGE, root);
  docker("network", "create", NET);
  const key = randomBytes(32).toString("hex");
  const run = (name, ...args) => docker("run", "-d", "--name", name, "--network", NET, ...args);
  run(
    "t6load-pg",
    `--cpuset-cpus=${LOADGEN_CPUS}`,
    ...["-e", "POSTGRES_USER=ignis", "-e", "POSTGRES_PASSWORD=ignis_dev_only"],
    "pgvector/pgvector:pg17",
  );
  run("t6load-valkey", `--cpuset-cpus=${LOADGEN_CPUS}`, "valkey/valkey:8.1");
  await until("postgres", () => {
    try {
      docker("exec", "t6load-pg", "pg_isready", "-h", "127.0.0.1", "-U", "ignis");
      return true;
    } catch {
      return false;
    }
  });
  // Migrations, the backend's login and the development company (scripts/dev.sh does the same).
  docker(
    ...["run", "--rm", "--network", NET, "--user", UID_GID],
    ...["-v", `${root}:/repo:ro`, "-w", "/repo/services/core"],
    ...["-e", `DATABASE_URL=${OWNER_URL}`, "-e", "IGNIS_ENV=dev", "-e", `AWS_REGION=${REGION}`],
    ...["-e", "DO_NOT_TRACK=1"],
    ...[BUN_IMAGE, "bun", "--no-env-file", "--no-install", "src/storage/migrate.ts", "--dev-login"],
  );
  // Seed the load generator's users using `devId` from the core package with parameterized SQL.
  const seedScript = `
    import { Client } from "pg";
    import { devId } from "./src/dev/ids.ts";
    const count = Math.ceil(Number(process.env.SESSIONS) / Number(process.env.PER_USER));
    const company = devId("cmp_dev");
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      for (let i = 0; i < count; i++) {
        const name = \`usr_load_\${i}\`;
        await client.query(
          \`INSERT INTO users (company_id, id, email, display_name, native_language, learning_language, role)
           VALUES ($1, $2, $3, $4, 'pt-BR', 'en', 'member')
           ON CONFLICT (id) DO UPDATE SET status = 'active'\`,
          [company, devId(name), \`\${name}@dev.invalid\`, \`Load \${i}\`],
        );
      }
    } finally {
      await client.end();
    }
  `;
  docker(
    ...["run", "--rm", "--network", NET, "--user", UID_GID],
    ...["-v", `${root}:/repo:ro`, "-w", "/repo/services/core"],
    ...[
      "-e",
      `DATABASE_URL=${OWNER_URL}`,
      "-e",
      `SESSIONS=${SESSIONS}`,
      "-e",
      `PER_USER=${PER_USER}`,
    ],
    ...["-e", "DO_NOT_TRACK=1"],
    ...[BUN_IMAGE, "bun", "--no-env-file", "--no-install", "-e", seedScript],
  );
  if (TLS || VENDOR === "deepgram") certDir = createEphemeralCerts();

  if (VENDOR === "deepgram") {
    run(
      "t6load-vendor",
      `--cpuset-cpus=${LOADGEN_CPUS}`,
      "--user",
      UID_GID,
      "-v",
      `${root}:/repo:ro`,
      "-v",
      `${certDir}:/certs:ro`,
      "-w",
      "/repo/bench/gateway-load",
      ...["-e", "PORT=8443", "-e", "TLS_CERT=/certs/server.pem", "-e", "TLS_KEY=/certs/server.key"],
      ...["-e", "DO_NOT_TRACK=1"],
      BUN_IMAGE,
      "bun",
      "--no-env-file",
      "--no-install",
      "/repo/bench/gateway-load/mock-deepgram.ts",
    );
    await until("vendor", () => docker("logs", "t6load-vendor").includes('"listening"'));
  }

  run(
    "t6load-gateway",
    "--cpus=1",
    "--memory=2g",
    "--memory-swap=2g",
    `--cpuset-cpus=${SERVER_CPUS}`,
    ...(certDir ? ["-v", `${certDir}:/certs:ro`] : []),
    ...["-e", "IGNIS_ENV=dev", `-e`, `AWS_REGION=${REGION}`],
    ...(VENDOR === "deepgram"
      ? [
          "-e",
          "IGNIS_ASR_ENGINE=deepgram",
          "-e",
          "DEEPGRAM_API_KEY=load-test-token",
          "-e",
          "IGNIS_DEEPGRAM_URL=wss://t6load-vendor:8443/v1/listen",
          "-e",
          "NODE_EXTRA_CA_CERTS=/certs/ca.pem",
        ]
      : ["-e", "IGNIS_ASR_ENGINE=fake"]),
    ...(TLS
      ? [
          "-e",
          "IGNIS_DEV_TLS_CERT=/certs/server.pem",
          "-e",
          "IGNIS_DEV_TLS_KEY=/certs/server.key",
          "-e",
          "IGNIS_API_URL=https://t6load-gateway:8080",
        ]
      : []),
    ...["-e", `SESSION_SIGNING_KEY=${key}`],
    ...["-e", `DATABASE_URL=${APP_URL}`],
    ...["-e", "REDIS_URL=redis://t6load-valkey:6379"],
    IMAGE,
  );
  await until("gateway", () => docker("logs", "t6load-gateway").includes('"listening"'));

  const pid = docker("inspect", "-f", "{{.State.Pid}}", "t6load-gateway");
  const cgroup = `/sys/fs/cgroup${readFileSync(`/proc/${pid}/cgroup`, "utf8").trim().split("::")[1]}`;
  const read = (file) => readFileSync(`${cgroup}/${file}`, "utf8");
  const stat = (text, name) => Number(new RegExp(`^${name} (\\d+)`, "m").exec(text)?.[1] ?? 0);

  const samples = [];
  const sample = () => {
    try {
      const status = readFileSync(`/proc/${pid}/status`, "utf8");
      const cpu = read("cpu.stat");
      samples.push({
        t: Date.now(),
        rssMiB: Number(/VmRSS:\s+(\d+)/.exec(status)[1]) / 1024,
        cgroupMiB: Number(read("memory.current")) / 1024 / 1024,
        usageUsec: stat(cpu, "usage_usec"),
        periods: stat(cpu, "nr_periods"),
        throttled: stat(cpu, "nr_throttled"),
        load1: loadavg()[0],
      });
    } catch {}
  };
  sample();
  const idleRssMiB = samples.at(-1)?.rssMiB;
  const timer = setInterval(sample, 2000);
  const hostLoadBefore = loadavg();
  const otherContainers = docker("ps", "--format", "{{.Names}}")
    .split("\n")
    .filter((name) => !CONTAINERS.includes(name));

  const child = spawn("docker", [
    ...["run", "--rm", "--name", "t6load-loadgen", "--network", NET],
    `--cpuset-cpus=${LOADGEN_CPUS}`,
    ...(certDir ? ["-v", `${certDir}:/certs:ro`] : []),
    ...["--user", UID_GID, "-v", `${root}:/repo:ro`, "-w", "/repo/services/core"],
    ...[
      "-e",
      `API=${TLS ? "https://t6load-gateway:8080" : "http://t6load-gateway:8080"}`,
      "-e",
      `SESSION_SIGNING_KEY=${key}`,
    ],
    ...(TLS ? ["-e", "NODE_EXTRA_CA_CERTS=/certs/ca.pem"] : []),
    ...[
      "-e",
      `SESSIONS=${SESSIONS}`,
      "-e",
      `SOURCES=${SOURCES}`,
      "-e",
      `VENDOR=${VENDOR}`,
      "-e",
      `WARMUP=${WARMUP}`,
      "-e",
      `DURATION=${DURATION}`,
    ],
    ...["-e", "DO_NOT_TRACK=1", "-e", `AWS_REGION=${REGION}`],
    ...[BUN_IMAGE, "bun", "--no-env-file", "--no-install", "/repo/bench/gateway-load/loadgen.ts"],
  ]);
  let out = "";
  let err = "";
  child.stdout.on("data", (data) => (out += data));
  child.stderr.on("data", (data) => (err += data));
  const code = await new Promise((resolve) => child.on("close", resolve));
  clearInterval(timer);

  let result;
  try {
    result = JSON.parse(out.trim().split("\n").at(-1));
  } catch {
    result = { failed: true, code, stderr: err.slice(-3000) };
  }
  const [oomKilled, running] = docker(
    "inspect",
    "-f",
    "{{.State.OOMKilled}} {{.State.Running}}",
    "t6load-gateway",
  ).split(" ");

  // The gateway's own log: events counted by name and code; its stage timings (16.3).
  const logCounts = {};
  const stageMs = { asr_partial: [], asr_final: [] };
  for (const line of docker("logs", "t6load-gateway").split("\n")) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      logCounts.unparsed = (logCounts.unparsed ?? 0) + 1;
      continue;
    }
    const name = entry.code ? `${entry.event}:${entry.code}` : entry.event;
    logCounts[name] = (logCounts[name] ?? 0) + 1;
    const at = Date.parse(entry.at);
    if (entry.ms !== undefined && at >= result.windowStart && at <= result.windowEnd)
      stageMs[entry.event]?.push(entry.ms);
  }

  const window = samples.filter((s) => s.t >= result.windowStart && s.t <= result.windowEnd);
  const first = window[0];
  const last = window.at(-1);
  const spread = (key) => {
    const sorted = window.map((s) => s[key]).sort((a, b) => a - b);
    const round = (v) => Math.round(v * 10) / 10;
    return sorted.length
      ? {
          median: round(sorted[Math.floor(sorted.length / 2)]),
          min: round(sorted[0]),
          max: round(sorted.at(-1)),
          first: round(first[key]),
          last: round(last[key]),
        }
      : null;
  };

  const reasons = [];
  if (result.failed) reasons.push("load generator failed");
  else {
    if (result.sendLatenessMs.p99 > 10) reasons.push("send lateness p99 above 10 ms");
    if (result.disconnects) reasons.push("disconnects");
    if (result.lostEvents) reasons.push("events lost");
    if (result.mismatchedEvents || result.unexpectedEvents) reasons.push("wrong events");
    if (result.invalidEvents) reasons.push("invalid events");
    if (Object.keys(result.errorEvents).length) reasons.push("error events");
  }
  if (running !== "true" || oomKilled === "true") reasons.push("gateway died");

  let vendorServer = null;
  if (VENDOR === "deepgram") {
    quiet("kill", "--signal=SIGTERM", "t6load-vendor");
    await sleep(300);
    for (const line of docker("logs", "t6load-vendor").split("\n")) {
      try {
        const parsed = JSON.parse(line);
        if (parsed.event === "mock_vendor_summary") vendorServer = parsed;
      } catch {}
    }
  }

  const record = {
    label: LABEL,
    startedAt: new Date(result.windowStart || Date.now()).toISOString(),
    gitCommit: execFileSync("git", ["-C", root, "rev-parse", "--short", "HEAD"], {
      encoding: "utf8",
    }).trim(),
    valid: reasons.length === 0,
    invalidBecause: reasons,
    tls: TLS,
    vendor: VENDOR,
    latencyDefinition:
      `send of the 20 ms frame that triggers a ${VENDOR} recogniser result to receipt of its ` +
      `transcript.line, on the load generator's clock; same host, Docker bridge, ${TLS ? "TLS (https/wss)" : "no TLS"}; ` +
      `excludes capture, VAD, encoding, ${VENDOR === "deepgram" ? "real internet RTT/ASR" : "real recognition"} and the end-of-sentence wait`,
    setup: {
      host: `${cpus()[0].model}, ${cpus().length} threads (a developer machine in desktop use)`,
      server: `infra/docker/Dockerfile, --cpus=1 --memory=2g, cpuset ${SERVER_CPUS}`,
      loadgen: `${BUN_IMAGE}, cpuset ${LOADGEN_CPUS} (also Postgres and Valkey)`,
      bun: docker("run", "--rm", BUN_IMAGE, "bun", "--version"),
    },
    ...result,
    server: {
      idleRssMiB: idleRssMiB === undefined ? null : Math.round(idleRssMiB * 10) / 10,
      rssMiB: spread("rssMiB"),
      // Every 30 s of the measured window, to show whether memory keeps growing.
      rssSeriesMiB: window.filter((_, i) => i % 15 === 0).map((s) => Math.round(s.rssMiB)),
      cgroupMemoryMiB: spread("cgroupMiB"),
      cpuPercentOfOneCpu:
        first && last
          ? Math.round((last.usageUsec - first.usageUsec) / (last.t - first.t)) / 10
          : null,
      throttledPeriodsPercent:
        first && last && last.periods > first.periods
          ? Math.round(
              ((last.throttled - first.throttled) / (last.periods - first.periods)) * 1000,
            ) / 10
          : null,
      // From frame arrival to the line, whole milliseconds, as the gateway logs it.
      stageMs: {
        firstPartial: percentiles(stageMs.asr_partial),
        final: percentiles(stageMs.asr_final),
      },
      logCounts,
      oomKilled: oomKilled === "true",
      runningAtEnd: running === "true",
    },
    ...(vendorServer ? { vendorServer } : {}),
    environment: {
      hostLoadBefore,
      hostLoad1Max: window.length ? Math.max(...window.map((s) => s.load1)) : null,
      otherContainers: otherContainers.filter(Boolean).length,
    },
  };
  writeFileSync(new URL(`${LABEL}.json`, results), `${JSON.stringify(record, null, 2)}\n`);
  console.log(JSON.stringify(record, null, 2));
  if (!record.valid) process.exitCode = 1;
} finally {
  cleanup();
}
