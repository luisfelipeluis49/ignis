// scripts/say.sh against an in-process gateway.
import { execFile } from "node:child_process";
import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { validateServerEvent } from "@ignis/contracts";
import { describe, expect, it } from "vitest";
import { KEY, startGateway } from "./helpers.ts";

const script = fileURLToPath(new URL("../../../scripts/say.sh", import.meta.url));

function say(base: string, ...args: string[]) {
  return run(base, {}, args);
}

function run(base: string, extra: Record<string, string>, args: string[]) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(
      "bash",
      [script, ...args],
      { env: { ...process.env, SESSION_SIGNING_KEY: KEY, IGNIS_API_URL: base, ...extra } },
      (error, stdout, stderr) => resolve({ code: Number(error?.code ?? 0), stdout, stderr }),
    );
  });
}

describe("say.sh", { timeout: 20_000 }, () => {
  it("prints the transcript.line", async () => {
    const gateway = await startGateway();
    const result = await say(gateway.base, "hello", "--as", "usr_ben", "--source", "system");
    await gateway.close();
    expect(result).toMatchObject({ code: 0 });
    const event = JSON.parse(result.stdout);
    expect(validateServerEvent(event)).toBe(true);
    expect(event).toMatchObject({
      type: "transcript.line",
      payload: { text: "hello", speaker: { user_id: "usr_ben" } },
    });
  });

  it("exits non-zero when it cannot get a line", async () => {
    const staging = await startGateway("staging"); // no say route
    expect((await say(staging.base, "hello")).code).toBe(1);
    await staging.close();
    expect((await say("http://127.0.0.1:1", "hello")).code).toBe(1);
    expect((await say("http://127.0.0.1:1")).code).toBe(2);
  });

  it("times out on a server that never answers", async () => {
    const silent = createServer(() => {}).listen(0, "127.0.0.1");
    await once(silent, "listening");
    const { port } = silent.address() as AddressInfo;
    const result = await run(`http://127.0.0.1:${port}`, { IGNIS_SAY_TIMEOUT_MS: "300" }, ["hi"]);
    silent.close();
    expect(result.code).toBe(1);
  });
});
