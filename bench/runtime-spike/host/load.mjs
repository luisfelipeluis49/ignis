// Host orchestrator of the load test. Reads the server's memory and CPU from the host's /proc, so
// that sampling takes nothing from the server's CPU quota.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";

// One physical core (both threads, quota of 1 CPU) for the server; the other CCX for the generator.
const SERVER_CPUS = process.env.SERVER_CPUS ?? "2,10";
const LOADGEN_CPUS = process.env.LOADGEN_CPUS ?? "4-7,12-15";
const OPUS =
  process.env.OPUS ??
  JSON.parse(readFileSync(new URL("../results/opus-pick.json", import.meta.url))).pick;
const NET = "t2spike-load";
const results = new URL("../results/", import.meta.url);
mkdirSync(results, { recursive: true });

export const CONFIGS = {
  node22: { image: "t2spike-node22", entry: "node", args: ["src/serve-ws.ts"] },
  "deno-ws": { image: "t2spike-deno", entry: "deno", args: ["run", "-A", "src/serve-ws.ts"] },
  "deno-serve": { image: "t2spike-deno", entry: "deno", args: ["run", "-A", "src/serve-deno.ts"] },
  node24: { image: "t2spike-node24", entry: "node", args: ["src/serve-ws.ts"] },
};

const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const quiet = (...args) => {
  try {
    execFileSync("docker", args, { stdio: "ignore" });
  } catch {}
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(config, label, { streams, warmup, duration }) {
  const { image, entry, args } = CONFIGS[config];
  quiet("rm", "-f", "t2spike-server", "t2spike-loadgen");
  docker(
    "run",
    "-d",
    "--name",
    "t2spike-server",
    "--network",
    NET,
    "--cpus=1",
    "--memory=2g",
    "--memory-swap=2g",
    `--cpuset-cpus=${SERVER_CPUS}`,
    "-e",
    `OPUS=${OPUS}`,
    "--entrypoint",
    entry,
    image,
    ...args,
  );
  for (let i = 0; !docker("logs", "t2spike-server").includes("listening"); i++) {
    if (i > 100) throw new Error(`${config} did not start: ${docker("logs", "t2spike-server")}`);
    await sleep(100);
  }
  const pid = docker("inspect", "-f", "{{.State.Pid}}", "t2spike-server");
  const samples = [];
  const sample = () => {
    try {
      const status = readFileSync(`/proc/${pid}/status`, "utf8");
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ");
      samples.push({
        t: Date.now(),
        rssKb: Number(/VmRSS:\s+(\d+)/.exec(status)[1]),
        ticks: Number(stat[11]) + Number(stat[12]), // utime + stime, 100 Hz
        load1: loadavg()[0],
      });
    } catch {}
  };
  const timer = setInterval(sample, 2000);
  const child = spawn("docker", [
    "run",
    "--rm",
    "--name",
    "t2spike-loadgen",
    "--network",
    NET,
    `--cpuset-cpus=${LOADGEN_CPUS}`,
    "-e",
    "URL=ws://t2spike-server:8080",
    "-e",
    `STREAMS=${streams}`,
    "-e",
    `WARMUP=${warmup}`,
    "-e",
    `DURATION=${duration}`,
    "--entrypoint",
    "node",
    "t2spike-node22",
    "src/loadgen.ts",
  ]);
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  const code = await new Promise((r) => child.on("close", r));
  clearInterval(timer);
  const oom = docker("inspect", "-f", "{{.State.OOMKilled}} {{.State.Running}}", "t2spike-server");
  const serverLog = docker("logs", "t2spike-server").slice(-2000);
  quiet("rm", "-f", "t2spike-server");
  let result;
  try {
    result = JSON.parse(out.trim().split("\n").at(-1));
  } catch {
    result = { failed: true, code, stderr: err.slice(-2000), latencyMs: {} };
  }
  const window = samples.filter((s) => s.t >= result.windowStart && s.t <= result.windowEnd);
  const rss = window.map((s) => s.rssKb / 1024).sort((a, b) => a - b);
  const first = window[0];
  const last = window.at(-1);
  const reasons = [];
  if (result.failed) reasons.push("load generator failed");
  else {
    if (result.sendLatenessMs.p99 > 10) reasons.push("send lateness p99 above 10 ms");
    if (result.disconnects) reasons.push("disconnects");
    if (result.framesSent !== result.framesDecoded) reasons.push("frames lost");
    if (result.lostEvents) reasons.push("events lost");
    if (result.invalidEvents || result.serverErrors)
      reasons.push("invalid events or server errors");
  }
  const record = {
    config,
    opus: OPUS,
    valid: reasons.length === 0,
    invalidBecause: reasons,
    ...result,
    rssMiB: { median: rss[Math.floor(rss.length / 2)], min: rss[0], max: rss.at(-1) },
    serverCpuPercent: first ? ((last.ticks - first.ticks) * 10 * 100) / (last.t - first.t) : null,
    hostLoad1: window.length ? Math.max(...window.map((s) => s.load1)) : null,
    serverState: oom,
    ...(reasons.length ? { serverLog } : {}),
    startedAt: new Date(result.windowStart || Date.now()).toISOString(),
  };
  writeFileSync(new URL(`${label}.json`, results), `${JSON.stringify(record, null, 2)}\n`);
  console.log(
    `${label}: valid=${record.valid} ${reasons.join(",")} p50=${record.latencyMs.p50?.toFixed(2)} ` +
      `p95=${record.latencyMs.p95?.toFixed(2)} p99=${record.latencyMs.p99?.toFixed(2)} ` +
      `rss=${record.rssMiB.median?.toFixed(1)} cpu=${record.serverCpuPercent?.toFixed(1)} ` +
      `lgcpu=${record.loadgenCpuPercent?.toFixed(0)} load=${record.hostLoad1}`,
  );
  return record;
}

quiet("network", "rm", NET);
docker("network", "create", NET);
try {
  if (process.argv[2] === "ramp") {
    // Exploratory only (not part of the decision rule). One 60 s run per point.
    for (const streams of [400, 800, 1200]) {
      for (const config of Object.keys(CONFIGS)) {
        await run(config, `ramp-${config}-${streams}`, { streams, warmup: 15, duration: 60 });
      }
    }
  } else {
    const duration = Number(process.env.DURATION ?? 300);
    // Interleaved, so that drift of the host affects every configuration alike.
    for (let repeat = 1; repeat <= 3; repeat++) {
      for (const config of Object.keys(CONFIGS)) {
        for (let attempt = 1; attempt <= 3; attempt++) {
          const label = `load-${config}-r${repeat}${attempt > 1 ? `-retry${attempt - 1}` : ""}`;
          const record = await run(config, label, {
            streams: 200,
            warmup: Number(process.env.WARMUP ?? 30),
            duration,
          });
          if (record.valid) break;
        }
      }
    }
  }
} finally {
  quiet("rm", "-f", "t2spike-server", "t2spike-loadgen");
  quiet("network", "rm", NET);
}
