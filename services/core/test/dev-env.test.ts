import { afterEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const LOADER = resolve(import.meta.dirname, "../../../scripts/load-dotenv.sh");
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function runLoader(envFile: string, extraEnv: Record<string, string | undefined>, probe: string[]) {
  const script = `
    set -euo pipefail
    . "${LOADER}"
    load_dotenv "$1"
    for k in ${probe.join(" ")}; do
      if [[ -v "$k" ]]; then
        printf '%s=%s\\n' "$k" "\${!k}"
      else
        printf '%s=__UNSET__\\n' "$k"
      fi
    done
  `;
  const result = spawnSync("bash", ["-c", script, "bash", envFile], {
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", ...extraEnv },
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  const out: Record<string, string> = {};
  for (const line of result.stdout.trimEnd().split("\n")) {
    if (!line) continue;
    const eq = line.indexOf("=");
    out[line.slice(0, eq)] = line.slice(eq + 1);
  }
  return out;
}

describe("load_dotenv", () => {
  it("loads values, quotes, export prefixes, and CRLF without executing shell syntax", () => {
    const dir = mkdtempSync(join(tmpdir(), "ignis-dotenv-"));
    dirs.push(dir);
    const file = join(dir, ".env");
    writeFileSync(
      file,
      [
        "# comment",
        "",
        "PLAIN=hello",
        'DOUBLE="two words"',
        "SINGLE='literal $HOME'",
        "export EXPORTED = spaced-eq ",
        "CRLF=windows\r",
        "EMPTY=",
        'QUOTED_EMPTY=""',
        "INJECTION=$(echo pwned)",
        "IGNIS_ASR_ENGINE=deepgram",
        "IGNIS_JUDGE_FALLBACK_MODEL=openai:gpt-4o-mini",
      ].join("\n"),
    );

    const got = runLoader(file, { IGNIS_ASR_ENGINE: "fake", IGNIS_JUDGE_FALLBACK_MODEL: "" }, [
      "PLAIN",
      "DOUBLE",
      "SINGLE",
      "EXPORTED",
      "CRLF",
      "EMPTY",
      "QUOTED_EMPTY",
      "INJECTION",
      "IGNIS_ASR_ENGINE",
      "IGNIS_JUDGE_FALLBACK_MODEL",
    ]);

    expect(got).toEqual({
      PLAIN: "hello",
      DOUBLE: "two words",
      SINGLE: "literal $HOME",
      EXPORTED: "spaced-eq",
      CRLF: "windows",
      EMPTY: "__UNSET__",
      QUOTED_EMPTY: "__UNSET__",
      INJECTION: "$(echo pwned)",
      // Caller env vars (non-empty and explicitly empty) win over .env.
      IGNIS_ASR_ENGINE: "fake",
      IGNIS_JUDGE_FALLBACK_MODEL: "",
    });
  });

  it("succeeds when the .env file is absent", () => {
    const dir = mkdtempSync(join(tmpdir(), "ignis-dotenv-"));
    dirs.push(dir);
    const got = runLoader(join(dir, "missing.env"), {}, ["PLAIN"]);
    expect(got).toEqual({ PLAIN: "__UNSET__" });
  });
});
