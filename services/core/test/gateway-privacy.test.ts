// Gateway privacy: no user text in logs, spawned process output, or audio path disk/console access.
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { ana, setupGateway } from "./gateway-helpers.ts";
import { ANA, frame, KEY, refused } from "./helpers.ts";

const { state, say, open } = setupGateway();

describe("privacy", () => {
  const SENTINEL = "zqxsentinelzqx";

  it("writes no user text to any log, on success or error paths", async () => {
    const written: string[] = [];
    const originals = [process.stdout.write, process.stderr.write] as const;
    const capture = (chunk: unknown) => {
      written.push(String(chunk));
      return true;
    };
    process.stdout.write = capture as typeof process.stdout.write;
    process.stderr.write = capture as typeof process.stderr.write;
    // Bun's console does not go through process.stdout.write.
    const methods = ["log", "info", "warn", "error", "debug", "trace"] as const;
    const consoles = methods.map((name) => console[name]);
    for (const name of methods)
      console[name] = (...args: unknown[]) => void capture(args.join(" "));
    try {
      const { session, client } = await open();
      const id = session.session_id;
      const path = `/v1/dev/sessions/${id}/say`;
      client.socket.send(frame(0x01, SENTINEL)); // before start
      await client.start();
      client.socket.send(frame(0x01, SENTINEL)); // accepted
      client.socket.send(frame(0x77, SENTINEL)); // invalid
      await say(id, ana, ANA, SENTINEL);
      await client.next("transcript.line");
      await say(id, ana, SENTINEL, SENTINEL);
      await state.gateway.post(path, ana, `{"text": "${SENTINEL}`); // malformed
      await state.gateway.post(path, ana, SENTINEL);
      await state.gateway.post(path, ana, JSON.stringify({ [SENTINEL]: SENTINEL })); // invalid
      await state.gateway.post(path, ana, JSON.stringify({ text: SENTINEL.repeat(2000) })); // too large
      await state.gateway.post(path, SENTINEL, "{}");
      await state.gateway.post("/v1/sessions", ana, JSON.stringify({ [SENTINEL]: 1 }));
      await state.gateway.post(`/v1/sessions/${SENTINEL}/stop`, ana);
      await fetch(`${state.gateway.base}/${SENTINEL}?q=${SENTINEL}`);
      await fetch(`${state.gateway.base}/v1/health`, { method: "POST", body: SENTINEL });
      await refused(`${session.stream_url}${SENTINEL}`, ana);
      client.send(SENTINEL); // not JSON
      client.send(JSON.stringify({ type: SENTINEL }));
      client.send(JSON.stringify({ type: "session.stop", reason: "x", [SENTINEL]: 1 }));
      client.send({ type: "session.stop", reason: SENTINEL });
      client.socket.send(frame(0x01, SENTINEL)); // after stop
      await client.settled();
      // Nothing the client sent comes back in an error event either.
      const errors = client.events.filter((event) => event.type === "error");
      expect(errors.length).toBeGreaterThan(0);
      expect(JSON.stringify(errors)).not.toContain(SENTINEL);
    } finally {
      [process.stdout.write, process.stderr.write] = originals;
      methods.forEach((name, i) => {
        console[name] = consoles[i] as typeof console.log;
      });
    }
    const all = [...state.gateway.logs, ...written].join("");
    expect(state.gateway.logs.length).toBeGreaterThan(10);
    expect(all).not.toContain(SENTINEL);
    expect(all).not.toContain(Buffer.from(SENTINEL).toString("base64"));
    expect(all).not.toContain([...Buffer.from(SENTINEL)].join(","));
    expect(all).not.toContain(ana);
  });

  // Bun can print from native code, which no capture inside the process sees: this runs the real
  // entry point and reads everything it writes.
  it("prints no user text from the running gateway, which starts and stops", async () => {
    const child = Bun.spawn(
      [process.execPath, "--no-env-file", "--no-install", "src/gateway/main.ts"],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        env: {
          PATH: process.env.PATH ?? "",
          IGNIS_ENV: "dev",
          HOST: "127.0.0.1",
          PORT: "0",
          DATABASE_URL: `postgresql://u:${SENTINEL}@127.0.0.1:1/db`,
          REDIS_URL: "redis://127.0.0.1:1",
          SESSION_SIGNING_KEY: KEY,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const errors = new Response(child.stderr).text();
    const reader = child.stdout.getReader();
    let output = "";
    const readUntil = async (found: () => boolean) => {
      while (!found()) {
        const { done, value } = await reader.read();
        if (done) return;
        output += new TextDecoder().decode(value);
      }
    };
    await readUntil(() => /"listening".*\n/.test(output));
    const port = Number(/"port":(\d+)/.exec(output)?.[1]);
    const base = `http://127.0.0.1:${port}`;

    const headers = { authorization: `Bearer ${ana}`, "content-type": "application/json" };
    const post = (path: string, body: string) =>
      fetch(`${base}${path}`, { method: "POST", headers, body });
    expect((await fetch(`${base}/v1/ready`)).status).toBe(503);
    expect((await post("/v1/sessions", `{"a": "${SENTINEL}`)).status).toBe(400);
    expect((await post("/v1/sessions", SENTINEL.repeat(2000))).status).toBe(413);
    expect((await post("/v1/sessions", SENTINEL.repeat(100_000))).status).toBe(413);
    // No database, so nobody can be looked up: refused, and the failure is logged by code. What a
    // signed-in person sends the running gateway is in identity.test.ts.
    expect((await post("/v1/sessions", "")).status).toBe(503);
    const raw = connect(port, "127.0.0.1", () =>
      raw.write(`GET /${SENTINEL} HTTP/1.1\r\nHost: ${SENTINEL} x\r\nConnection: close\r\n\r\n`),
    );
    await new Promise((resolve) => raw.on("data", () => {}).on("close", resolve));

    child.kill("SIGTERM");
    await readUntil(() => false);
    expect(await child.exited).toBe(0);
    const all = output + (await errors);
    expect(all).toContain('"stopped"');
    expect(all).not.toContain(SENTINEL);
    expect(all).toContain('"auth_unavailable"');
    expect(all).not.toContain(ana);
  });

  it("does not start outside dev with the fake recogniser, and says why without values", async () => {
    const child = Bun.spawn(
      [process.execPath, "--no-env-file", "--no-install", "src/gateway/main.ts"],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        env: {
          PATH: process.env.PATH ?? "",
          IGNIS_ENV: "staging",
          PORT: "0",
          DATABASE_URL: `postgresql://u:${SENTINEL}@127.0.0.1:1/db`,
          REDIS_URL: "redis://127.0.0.1:1",
          SESSION_SIGNING_KEY: KEY,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [output, errors, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect(code).toBe(1);
    expect(errors).toContain("IGNIS_ASR_ENGINE");
    expect(output + errors).not.toContain(SENTINEL);
    expect(output + errors).not.toContain(KEY);
    expect(output).not.toContain('"listening"');
  });

  it("gives the audio path no way to write to disk or the console", () => {
    const src = new URL("../src/", import.meta.url);
    const files = ["gateway", "asr"].flatMap((dir) =>
      readdirSync(new URL(`${dir}/`, src)).map((name) => new URL(`${dir}/${name}`, src)),
    );
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      expect(readFileSync(file, "utf8")).not.toMatch(
        /node:fs|["']fs(\/promises)?["']|console\.|\bBun\.(write|file|stdout|stderr)\b|from ["']bun["']/,
      );
    }
    // The one exception on that path: it filters console.error and prints nothing of its own.
    const filter = readFileSync(new URL("libopus.ts", src), "utf8");
    expect(filter).not.toMatch(/node:fs|["']fs(\/promises)?["']|\bBun\.|console\.(?!error\b)/);
    expect(filter).not.toMatch(/console\.error\(/);
  });
});
