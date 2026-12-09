// Practice WebSocket service and asked-word audio on meeting sockets (AGENTS.md 7.11).
import { describe, expect, it } from "bun:test";
import {
  type ClientMessage,
  decodeFrame,
  FRAME_SOURCE,
  validateSessionCreated,
} from "@ignis/contracts";
import { FakeAsr } from "../src/asr/fake.ts";
import { createLog } from "../src/log.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { createPracticeLog } from "../src/practice/log.ts";
import { MemoryPracticeSessions } from "../src/practice/registry.ts";
import { createPracticeServer } from "../src/practice/server.ts";
import { AskedWordAudio } from "../src/tts/cache.ts";
import { FakeTts } from "../src/tts/fake.ts";
import { ANA, Client, KEY, people, refused, START, startGateway, token } from "./helpers.ts";
import { quiet, request, script, VOICES } from "./practice-helpers.ts";

const PRACTICE_START: ClientMessage = {
  type: "session.start",
  mode: "practice",
  profile: "team",
  meeting_hint: { calendar_event_id: null, join_code: null },
  sources: ["mic"],
  client: { kind: "desktop", version: "1.0.0", os: "linux" },
};

describe("practice service", () => {
  it("runs a session made by POST /v1/me/practice", async () => {
    const sessions = new MemoryPracticeSessions();
    const logs: string[] = [];
    const server = createPracticeServer({
      region: "sa-east-1",
      people,
      env: "dev",
      signingKey: KEY,
      sessions,
      asr: new FakeAsr(),
      model: new ScriptedModel(script),
      tts: new FakeTts(quiet),
      voices: VOICES,
      voiceModels: null,
      scene: async (_identity, session_id) => request(session_id),
      log: createLog((line) => logs.push(line)),
      practiceLog: createPracticeLog((line) => logs.push(line)),
      frameMs: 0,
    });
    const port = server.listen("127.0.0.1", 0);
    const url = `ws://127.0.0.1:${port}`;
    const gateway = await startGateway("dev", undefined, { practice: { sessions, url } });

    expect((await gateway.post("/v1/me/practice", null, "{}")).status).toBe(401);
    expect((await gateway.post("/v1/me/practice", token(), '{"a":1}')).status).toBe(422);
    const created = await (await gateway.post("/v1/me/practice", token(), "{}")).json();
    expect(validateSessionCreated(created)).toBe(true);
    const { session_id, stream_url } = created as { session_id: string; stream_url: string };
    expect(stream_url).toBe(`${url}/v1/practice/stream?session=${session_id}`);

    expect(await refused(stream_url, null)).toBe(401);
    expect(await refused(stream_url, token("usr_ben"))).toBe(403);
    expect(await refused(stream_url, token("usr_ana", "cmp_other"))).toBe(404);

    // A web page offers the token as a subprotocol (D-063).
    const web = new WebSocket(stream_url, ["ignis.v1", `ignis.token.${token()}`]);
    await new Promise((resolve, reject) => {
      web.onopen = resolve;
      web.onerror = reject;
    });
    expect(web.protocol).toBe("ignis.v1");
    web.close();
    expect(logs.join("")).not.toContain("ignis.token");

    const client = await Client.open(stream_url, token());
    client.send(START(["mic"]));
    expect((await client.next("error")).payload.code).toBe("invalid_message");
    client.send(PRACTICE_START);
    const state = await client.next("session.state");
    expect(state.payload).toMatchObject({ status: "active", mode: "practice", profile: "team" });
    await client.next("ignis.speaking");
    expect((await client.next("ignis.speaking.ended")).payload.interrupted).toBe(false);
    await client.next("ignis.speaking.ended");
    expect((await client.next("ignis.speaking")).payload.text).toBe("I have a question.");
    const down = decodeFrame(client.down[0] ?? new Uint8Array());
    expect(down.source).toBe(FRAME_SOURCE.down);

    const say = await fetch(`http://127.0.0.1:${port}/v1/dev/sessions/${session_id}/say`, {
      method: "POST",
      headers: { authorization: `Bearer ${token()}` },
      body: JSON.stringify({ text: "We shipped it late", speaker_user_id: ANA, source: "mic" }),
    });
    expect(say.status).toBe(204);
    expect((await client.next("ignis.speaking")).payload.text).toBe(
      "That sounds like a long afternoon.",
    );

    client.send({ type: "session.stop", reason: "user" });
    for (;;) if ((await client.next("session.state")).payload.status === "stopped") break;
    expect(sessions.all.size).toBe(0);
    expect(logs.join("")).not.toMatch(/shipped|release|afternoon/i);
    client.socket.close();
    await gateway.close();
    await server.close();
  });
});

describe("asked words on a meeting socket", () => {
  const speech = () => new AskedWordAudio(new FakeTts(quiet), VOICES);

  async function ask(
    options: Parameters<typeof startGateway>[2],
    profile = "team",
    kind = "desktop",
  ) {
    const gateway = await startGateway("dev", undefined, options);
    const { session_id, stream_url } = await gateway.createSession(token());
    const client = await Client.open(stream_url, token());
    client.send({
      ...START(["mic"]),
      profile,
      client: { kind, version: "1", os: "linux" },
    } as ClientMessage);
    await client.next("session.state");
    await gateway.post(
      `/v1/dev/sessions/${session_id}/say`,
      token(),
      JSON.stringify({
        text: "Ignis, what's the word for fila?",
        speaker_user_id: ANA,
        source: "mic",
      }),
    );
    await client.next("card.shown");
    return { gateway, client };
  }

  it("sends the audio after the card", async () => {
    const { gateway, client } = await ask({ speech: speech() });
    const speaking = await client.next("ignis.speaking");
    expect(speaking.payload).toEqual({
      text: "queue. queue.",
      language: "en",
      reason: "asked_word",
    });
    const ended = await client.next("ignis.speaking.ended");
    expect(ended.payload).toEqual({ reason: "asked_word", interrupted: false });
    expect(client.down.length).toBeGreaterThan(0);
    expect(decodeFrame(client.down[0] ?? new Uint8Array()).source).toBe(FRAME_SOURCE.down);
    await gateway.close();
  });

  it("says nothing in a boardroom room, nor without speech synthesis", async () => {
    for (const [options, profile, kind] of [
      [{ speech: speech() }, "boardroom", "room"],
      [{}, "team", "desktop"],
    ] as const) {
      const { gateway, client } = await ask(options, profile, kind);
      await Bun.sleep(100);
      expect(client.events.some((e) => e.type === "ignis.speaking")).toBe(false);
      expect(client.down.length).toBe(0);
      await gateway.close();
    }
  });
});
