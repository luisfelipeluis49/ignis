// Developer-facing numbers: type-check time, test runners, image size, cold start. None decides.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const results = new URL("../results/", import.meta.url);
const OPUS = JSON.parse(readFileSync(new URL("opus-pick.json", results))).pick;
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const median = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const out = { typecheckMs: {}, tests: {}, images: {}, coldStartMs: {} };

/** Times a shell command inside a fresh container (container start-up excluded). */
function timed(image, command, repeats) {
  const times = [];
  let status = 0;
  let output = "";
  for (let i = 0; i < repeats; i++) {
    const run = spawnSync(
      "docker",
      [
        "run",
        "--rm",
        "--name",
        "t2spike-dev",
        "--network",
        "none",
        "--cpus=4",
        "--cpuset-cpus=4-7",
        "--entrypoint",
        "sh",
        image,
        "-c",
        `S=$(date +%s%N); ${command} 2>&1; C=$?; E=$(date +%s%N); echo "@@$(( (E-S)/1000000 )) $C"`,
      ],
      { encoding: "utf8", timeout: 180_000 },
    );
    const match = /@@(\d+) (\d+)/.exec(run.stdout);
    times.push(Number(match?.[1]));
    status = Number(match?.[2] ?? 1);
    output = run.stdout.replace(/@@.*\n?/, "").slice(-700);
  }
  return { medianMs: median(times), ok: status === 0, ...(status ? { output } : {}) };
}

const files = "src/gateway.ts src/serve-ws.ts src/opus.ts src/loadgen.ts test/*.ts";
for (const [name, image, command] of [
  ["node22 tsc --noEmit", "t2spike-node22-dev", "npx tsc -p tsconfig.json"],
  ["node24 tsc --noEmit", "t2spike-node24-dev", "npx tsc -p tsconfig.json"],
  ["deno check", "t2spike-deno-dev", `deno check ${files}`],
]) {
  out.typecheckMs[name] = timed(image, command, 5);
  console.log(name, JSON.stringify(out.typecheckMs[name]));
}

const nodeTest = "node --test test/header.node.test.ts";
const vitest = "node node_modules/vitest/vitest.mjs run header.vitest";
for (const [name, image, command] of [
  ["node22 node:test", "t2spike-node22-dev", nodeTest],
  ["node22 vitest", "t2spike-node22-dev", vitest],
  ["node24 node:test", "t2spike-node24-dev", nodeTest],
  ["node24 vitest", "t2spike-node24-dev", vitest],
  ["deno test", "t2spike-deno-dev", "deno test -A test/header.node.test.ts"],
  [
    "deno vitest",
    "t2spike-deno-dev",
    "deno run -A node_modules/vitest/vitest.mjs run header.vitest",
  ],
]) {
  out.tests[name] = timed(image, command, 5);
  console.log(name, JSON.stringify(out.tests[name]));
}

for (const image of [
  "node:22-slim",
  "node:24-slim",
  "denoland/deno:2.9.8",
  "t2spike-node22",
  "t2spike-node24",
  "t2spike-deno",
]) {
  const bytes = Number(docker("image", "inspect", "-f", "{{.Size}}", image));
  const listed = docker("image", "ls", "--format", "{{.Size}}", image).split("\n")[0];
  out.images[image] = { inspectBytes: bytes, listed };
  console.log(image, bytes, listed);
}
out.images.nodeModules = docker(
  "run",
  "--rm",
  "--network",
  "none",
  "--entrypoint",
  "du",
  "t2spike-node22",
  "-sm",
  "node_modules",
).split("\t")[0];

for (const [config, image, entry, args] of [
  ["node22", "t2spike-node22", "node", ["src/serve-ws.ts"]],
  ["deno-ws", "t2spike-deno", "deno", ["run", "-A", "src/serve-ws.ts"]],
  ["deno-serve", "t2spike-deno", "deno", ["run", "-A", "src/serve-deno.ts"]],
  ["node24", "t2spike-node24", "node", ["src/serve-ws.ts"]],
]) {
  const wall = [];
  const inside = [];
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    docker(
      "run",
      "-d",
      "--name",
      "t2spike-cold",
      "-p",
      "127.0.0.1::8080",
      "--cpus=1",
      "--memory=2g",
      "--cpuset-cpus=2,10",
      "-e",
      `OPUS=${OPUS}`,
      "--entrypoint",
      entry,
      image,
      ...args,
    );
    const port = docker("port", "t2spike-cold", "8080").split(":").pop();
    for (;;) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break;
      } catch {}
      if (performance.now() - start > 30_000) throw new Error(`${config} did not start`);
      await new Promise((r) => setTimeout(r, 5));
    }
    wall.push(performance.now() - start);
    // The container's own clock: from its start to the line the server logs when it listens.
    const started = Date.parse(docker("inspect", "-f", "{{.State.StartedAt}}", "t2spike-cold"));
    const line = docker("logs", "-t", "t2spike-cold")
      .split("\n")
      .find((l) => l.includes("listening"));
    inside.push(Date.parse(line.split(" ")[0]) - started);
    docker("rm", "-f", "t2spike-cold");
  }
  out.coldStartMs[config] = {
    dockerRunToHealth: median(wall),
    containerStartToListening: median(inside),
  };
  console.log(config, JSON.stringify(out.coldStartMs[config]));
}

writeFileSync(new URL("dev.json", results), `${JSON.stringify(out, null, 2)}\n`);
