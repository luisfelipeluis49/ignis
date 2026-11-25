import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const runtimes = {
  node22: ["--entrypoint", "node", "t2spike-node22"],
  deno: ["--entrypoint", "deno", "t2spike-deno", "run", "-A"],
  node24: ["--entrypoint", "node", "t2spike-node24"],
};
const all = [];
for (const [runtime, command] of Object.entries(runtimes)) {
  for (const impl of ["native", "opus-decoder", "opusscript"]) {
    let record;
    try {
      const out = execFileSync(
        "docker",
        [
          "run",
          "--rm",
          "--name",
          "t2spike-opus",
          "--network",
          "none",
          "--cpus=1",
          "--memory=2g",
          "--cpuset-cpus=2,10",
          ...command,
          "src/opusbench.ts",
          impl,
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
      record = { runtime, ...JSON.parse(out.trim().split("\n").at(-1)) };
    } catch (error) {
      record = { runtime, impl, ok: false, error: String(error.stderr ?? error).slice(-400) };
    }
    console.log(JSON.stringify(record));
    all.push(record);
  }
}
// The rule: native only if more than 20% faster than the best WASM library, judged on Node 22.
const node = all.filter((r) => r.runtime === "node22" && r.ok);
const wasm = node.filter((r) => r.impl !== "native").sort((a, b) => a.usPerFrame - b.usPerFrame)[0];
const native = node.find((r) => r.impl === "native");
const pick = native && (!wasm || native.usPerFrame <= 0.8 * wasm.usPerFrame) ? "native" : wasm.impl;
console.log("pick:", pick);
writeFileSync(
  new URL("../results/opus-bench.json", import.meta.url),
  `${JSON.stringify(all, null, 2)}\n`,
);
writeFileSync(
  new URL("../results/opus-pick.json", import.meta.url),
  `${JSON.stringify({ pick })}\n`,
);
