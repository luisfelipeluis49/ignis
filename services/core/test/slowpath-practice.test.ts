// Slow path recall in practice against real Postgres and Valkey (infra/compose.yaml).
// Skipped without DATABASE_URL and REDIS_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { FakeAsr } from "../src/asr/fake.ts";
import { devId } from "../src/dev/ids.ts";
import { createLog } from "../src/log.ts";
import { ScriptedModel } from "../src/models/scripted.ts";
import { createPracticeLog } from "../src/practice/log.ts";
import { valkeyPracticeSessions } from "../src/practice/registry.ts";
import { startScene } from "../src/practice/scene.ts";
import { createPracticeServer } from "../src/practice/server.ts";
import { FakeTts } from "../src/tts/fake.ts";
import { createPublisher } from "../src/workers/queue.ts";
import { Client, eventually, KEY, people, startGateway, token } from "./helpers.ts";
import { CHUVA, createSlowPathEnv, enabled, query, redisUrl } from "./slowpath-helpers.ts";

describe.skipIf(!enabled)("slow path and /me", () => {
  const env = createSlowPathEnv("practice");

  beforeAll(() => env.init());
  afterAll(() => env.cleanup());

  it("moves a word recalled in practice, and keeps the person's sentences only", async () => {
    const quiet = createLog(() => {});
    const user = devId("usr_rec");
    const auth = token("usr_rec");
    const earlier = await env.meeting(auth, user);
    await earlier.say(CHUVA);
    await eventually(async () =>
      expect(await env.states(auth)).toEqual({ umbrella: "DISCOVERED" }),
    );

    const sessions = valkeyPracticeSessions(redisUrl as string, quiet);
    const publisher = createPublisher(redisUrl as string, quiet, env.names);
    const server = createPracticeServer({
      region: "sa-east-1",
      people,
      env: "dev",
      signingKey: KEY,
      sessions,
      queue: publisher,
      asr: new FakeAsr(),
      model: new ScriptedModel([]),
      tts: new FakeTts(quiet),
      voices: { en: "fake", "pt-BR": "fake" },
      voiceModels: null,
      scene: (identity, session_id) =>
        startScene(env.storage.forUser(identity), {
          session_id,
          learning_language: "en",
          native_language: "pt-BR",
        }),
      log: quiet,
      practiceLog: createPracticeLog(() => {}),
      frameMs: 0,
    });
    const url = `ws://127.0.0.1:${server.listen("127.0.0.1", 0)}`;
    const api = await startGateway("dev", undefined, { practice: { sessions, url } });
    const create = async () =>
      (await (await api.post("/v1/me/practice", auth, "{}")).json()) as {
        session_id: string;
        stream_url: string;
      };
    const replaced = await create();
    const { session_id, stream_url } = await create();
    // One live practice per person.
    expect(await sessions.find(replaced.session_id)).toBeNull();

    const client = await Client.open(stream_url, auth);
    client.send({
      type: "session.start",
      mode: "practice",
      profile: "team",
      meeting_hint: { calendar_event_id: null, join_code: null },
      sources: ["mic"],
      client: { kind: "desktop", version: "1.0.0", os: "linux" },
    });
    await client.next("session.state");
    await client.next("ignis.speaking.ended");
    await client.next("ignis.speaking.ended");
    const said = "I took my umbrella today.";
    const say = `${url.replace("ws", "http")}/v1/dev/sessions/${session_id}/say`;
    const response = await fetch(say, {
      method: "POST",
      headers: { authorization: `Bearer ${auth}` },
      body: JSON.stringify({ text: said, speaker_user_id: user, source: "mic" }),
    });
    expect(response.status).toBe(204);
    const updated = await client.next("learning_event.updated");
    expect(updated.payload).toMatchObject({ expression: "umbrella", learning_state: "REINFORCED" });
    await env.drained();
    const stored = await query(
      env.urlFor(env.database),
      `SELECT text, mode, extract(day FROM expires_at - ended_at)::int AS days
         FROM utterances WHERE session_id = '${session_id}'`,
    );
    expect(stored.rows).toEqual([{ text: said, mode: "practice", days: 30 }]);

    expect((await api.post(`/v1/sessions/${session_id}/stop`, auth)).status).toBe(204);
    for (;;) if ((await client.next("session.state")).payload.status === "stopped") break;
    client.socket.close();

    // The same on Windows: nothing the person says is stored (D-085).
    const windows = await create();
    const other = await Client.open(windows.stream_url, auth);
    other.send({
      type: "session.start",
      mode: "practice",
      profile: "team",
      meeting_hint: { calendar_event_id: null, join_code: null },
      sources: ["mic"],
      client: { kind: "desktop", version: "1.0.0", os: "windows" },
    });
    await other.next("session.state");
    await other.next("ignis.speaking.ended");
    await other.next("ignis.speaking.ended");
    await fetch(`${url.replace("ws", "http")}/v1/dev/sessions/${windows.session_id}/say`, {
      method: "POST",
      headers: { authorization: `Bearer ${auth}` },
      body: JSON.stringify({ text: said, speaker_user_id: user, source: "mic" }),
    });
    await Bun.sleep(300);
    await Bun.sleep(100);
    await env.drained();
    const none = await query(
      env.urlFor(env.database),
      `SELECT 1 FROM utterances WHERE session_id = '${windows.session_id}'`,
    );
    expect(none.rows).toEqual([]);
    other.socket.close();

    earlier.client.socket.close();
    await api.close();
    await server.close();
    await publisher.close();
    await sessions.close();
  });
});
