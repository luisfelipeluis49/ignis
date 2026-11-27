// The process as the container runs it: what it prints, and that it refuses a bad list.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("..", import.meta.url));

async function withList(list: unknown, work: (env: Record<string, string>) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "ignis-directory-"));
  const file = join(dir, "directory.json");
  writeFileSync(file, JSON.stringify(list));
  try {
    await work({ IGNIS_DIRECTORY_FILE: file, PORT: "0" });
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const run = (env: Record<string, string>) =>
  Bun.spawn([process.execPath, "--no-env-file", "--no-install", "src/main.ts"], {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });

const entry = {
  domain: "acme.example",
  region: "sa-east-1",
  api_url: "https://api.br.example.test",
};

describe("main", () => {
  test("refuses a bad list, naming no domain", async () => {
    await withList([entry, entry], async (env) => {
      const child = run(env);
      expect(await child.exited).toBe(1);
      const stdout = await new Response(child.stdout).text();
      const stderr = await new Response(child.stderr).text();
      expect(stdout).toContain('"code":"duplicate_domain","index":1');
      expect(stdout + stderr).not.toContain("acme");
    });
  });

  test("logs no domain or address, and stops on SIGTERM", async () => {
    await withList([entry], async (env) => {
      const child = run(env);
      const reader = child.stdout.getReader();
      const decoder = new TextDecoder();
      let output = "";
      while (!output.includes("\n")) output += decoder.decode((await reader.read()).value);
      const { port } = JSON.parse(output.split("\n")[0] as string) as { port: number };
      for (const domain of ["acme.example", "other.example", "ana@acme.example"])
        await fetch(`http://127.0.0.1:${port}/v1/directory?domain=${domain}`, {
          headers: { "x-forwarded-for": "203.0.113.7" },
        });
      child.kill("SIGTERM");
      expect(await child.exited).toBe(0);
      for (let part = await reader.read(); !part.done; part = await reader.read())
        output += decoder.decode(part.value);
      output += await new Response(child.stderr).text();
      for (const secret of ["acme", "other.example", "ana@", "203.0.113.7", "127.0.0.1"])
        expect(output).not.toContain(secret);
    });
  });
});
