// Voice matching in calls and rooms (D-014, D-056) and withdrawal of recognised lines (D-065)
// through the gateway against a real Postgres, with fake voices. Skipped without DATABASE_URL,
// except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { type ClientMessage, encodeFrame, FRAME_SOURCE, type Room } from "@ignis/contracts";
import { newUuid, type Scope } from "../src/storage/index.ts";
import { registerRoomUnit } from "../src/storage/operator.ts";
import { createVoice, VOICE_CONSENT_VERSION } from "../src/voice/index.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import { admitted, Client, eventually, START, STOP } from "./helpers.ts";
import { createVoiceDb, enabled } from "./voice-db-helpers.ts";
import { tone } from "./voice-helpers.ts";

describe.skipIf(!enabled)("voice matching and withdrawal", () => {
  const ctx = createVoiceDb("match");

  beforeAll(() => ctx.init());
  afterAll(() => ctx.cleanup());

  /** 2 s of a tone as the recogniser gets it. */
  const pcm = (hz: number) => {
    const samples = Int16Array.from({ length: 32_000 }, (_, i) =>
      Math.round(9000 * Math.sin((2 * Math.PI * hz * i) / 16000)),
    );
    return new Uint8Array(samples.buffer);
  };

  async function enrolled(who: string, hz: number) {
    const scope = ctx.people[who] as Scope;
    await ctx.storage.forVoice(scope).consent(VOICE_CONSENT_VERSION);
    expect(await createVoice(ctx.storage, ctx.options).enrol(scope, pcm(hz))).toBe(true);
  }

  const kept = () =>
    ctx.jobs.flatMap((job) =>
      job.type === "sentence" && job.sentence.recognised
        ? [{ ...job, who: job.scope.user_id }]
        : [],
    );

  /** Ana's calendar: a meeting with these people invited. */
  async function invite(...names: string[]) {
    const ana = ctx.people.ana as Scope;
    const id = await ctx.storage.forCompany(ana).startIntegration("me", "google");
    await ctx.storage.signIn.integrationEvent(
      id,
      ana.company_id,
      ana.user_id,
      "conn-ana",
      "connected",
    );
    const start = Date.now() - 60_000;
    const addresses = ["ana", ...names].map((name) =>
      name === "gil" ? "gil@outside.test" : `${name}@acme.test`,
    );
    ctx.calendar.events.set("conn-ana", [
      {
        event_id: "evt-1",
        uid: `${newUuid()}@calendar.test`,
        occurrence_start: new Date(start).toISOString(),
        start,
        end: start + 3_600_000,
        title: "Sync",
        places: ["sala  (8)"],
        invitees: addresses.map((email, i) => ({ email, declined: false, self: i === 0 })),
        owner_declined: false,
      },
    ]);
  }

  /** One sentence in this voice: 2 s of its tone, then the quiet that ends it. */
  async function speak(client: Client, source: 2 | 3, hz: number, from: number) {
    tone(hz, 100).forEach((packet, i) => {
      client.socket.send(encodeFrame(source, from + i, packet));
    });
    await client.settled();
    await Bun.sleep(500);
  }

  it("keeps a recognised voice of the call for that person only", async () => {
    await enrolled("gil", 1000);
    await enrolled("boss", 1600); // not invited
    await invite("gil", "ben");
    ctx.jobs.length = 0;
    const auth = ctx.tokenFor(ctx.people.ana as Scope);
    const made = (await ctx.call("POST", "/sessions", "ana")).body;
    const client = await Client.open(made.stream_url, auth);
    client.send(START(["mic", "system"]));
    await client.next("session.state");

    // An enrolled person who was not invited, and a voice nobody enrolled.
    await speak(client, FRAME_SOURCE.system, 1600, 1);
    await speak(client, FRAME_SOURCE.system, 2400, 101);
    expect(kept()).toEqual([]);

    await speak(client, FRAME_SOURCE.system, 1000, 201);
    await eventually(() => expect(kept()).toHaveLength(1));
    const [job] = kept();
    expect(job?.who).toBe((ctx.people.gil as Scope).user_id);
    expect(job).toMatchObject({ session_id: made.session_id, sentence: { source: "system" } });
    // Never a card or a word of it, and nothing in the owner's name.
    // Beside them, only the markers of the shared transcript, which have no words (D-069).
    expect(ctx.jobs.filter((j) => j.type !== "sentence" && j.type !== "other_spoke")).toEqual([]);
    expect(client.events.map((e) => e.type)).not.toContain("card.shown");

    const gil = ctx.storage.forUser(ctx.people.gil as Scope);
    if (job?.type !== "sentence") throw new Error("no sentence");
    expect(await gil.saveSentence(job.session_id, job.sentence)).toBe("stored");
    expect(await gil.sentences(job.session_id)).toHaveLength(1);
    expect(await ctx.rows("utterances", ctx.people.gil as Scope)).toMatchObject([
      { recognised: true },
    ]);
    expect(await ctx.storage.forUser(ctx.people.ana as Scope).sentences(job.session_id)).toEqual(
      [],
    );

    // Withdrawn: a sentence still queued is not written, and the voice is not matched again.
    expect((await ctx.call("DELETE", "/me/voiceprint", "gil")).status).toBe(204);
    const late = { ...job.sentence, segment_id: newUuid() };
    expect(await gil.saveSentence(job.session_id, late)).toBe("not_stored");
    const analysed = ctx.embedder.heard;
    await speak(client, FRAME_SOURCE.system, 1000, 301);
    expect(kept()).toHaveLength(1);
    // Nobody invited consents: the voice is not even analysed.
    expect(ctx.embedder.heard).toBe(analysed);
    client.send(STOP);
    client.socket.close();
  });

  it("recognises voices of a room among the joined and the invited", async () => {
    await enrolled("gil", 1000);
    await enrolled("ana", 400);
    await invite("gil");
    ctx.jobs.length = 0;
    const room = (await ctx.call("POST", "/rooms", "boss", { name: "Sala" })).body as Room;
    const unit = await registerRoomUnit(ctx.urlFor(ctx.database), `IGN-${newUuid()}`);
    await ctx.call("POST", "/devices/room/pair", "boss", {
      room_id: room.room_id,
      pairing_code: unit.pairing_code,
    });
    const post = async (path: string, auth: string, body: unknown) =>
      (
        await fetch(`${ctx.gateway.base}/v1${path}`, {
          method: "POST",
          headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      ).json() as Promise<Record<string, string>>;
    const issued = await post("/devices/room/token", "", {
      serial: unit.serial,
      secret: unit.secret,
    });
    const token = issued.device_token as string;
    const made = await post("/sessions", token, { mode: "meeting" });
    const device = await Client.open(made.stream_url as string, token);
    device.send({ ...(START([]) as object), sources: ["room"] } as ClientMessage);
    await device.next("session.state");

    // Nobody has joined: nobody's calendar says who was invited.
    await speak(device, FRAME_SOURCE.room, 1000, 1);
    expect(kept()).toEqual([]);

    const auth = ctx.tokenFor(ctx.people.ana as Scope);
    const asking = ctx.call("POST", `/rooms/${room.join_code}/join`, "ana", {});
    const joined = (await admitted(device, asking)).body;
    const phone = await Client.open(joined.stream_url, auth);
    phone.send(START([]));
    await phone.next("session.state");
    const lines = () => phone.events.filter((e) => e.type === "transcript.line").length;

    await speak(device, FRAME_SOURCE.room, 2400, 101); // nobody's
    await speak(device, FRAME_SOURCE.room, 1000, 201); // the invited guest
    await eventually(() => expect(kept()).toHaveLength(1));
    expect(kept()[0]?.who).toBe((ctx.people.gil as Scope).user_id);
    expect(kept()[0]).toMatchObject({ sentence: { source: "room" } });
    expect(lines()).toBe(0);

    await speak(device, FRAME_SOURCE.room, 400, 301); // Ana, who joined: as from her seat
    await eventually(() => expect(lines()).toBe(1));
    // Nothing goes back to the room's own socket.
    expect(device.events.map((e) => e.type)).not.toContain("transcript.line");
    // Kept from her phone, and marked as recognised, so that she can take it back (D-065).
    await eventually(() => expect(kept()).toHaveLength(2));
    expect(kept()[1]).toMatchObject({
      who: (ctx.people.ana as Scope).user_id,
      session_id: joined.session_id,
      sentence: { source: "room", recognised: true },
    });
    expect(await ctx.rows("recognised_lines", ctx.people.ana as Scope)).toMatchObject([
      { session_id: joined.session_id, forgotten_at: null },
    ]);
    device.send(STOP);
    phone.socket.close();
    device.socket.close();
  }, 20_000);

  it("takes back what came of recognising a voice, and nothing else (D-065)", async () => {
    const scope = ctx.people.boss as Scope;
    const mine = ctx.storage.forUser(scope);
    await enrolled("boss", 1600);
    const [session, other] = [newUuid(), newUuid()];
    const now = Date.now();
    const sentence = (recognised: boolean, ended_at: number) => ({
      segment_id: newUuid(),
      source: recognised ? ("room" as const) : ("mic" as const),
      user_id: scope.user_id,
      text: "umbrella",
      language: "en" as const,
      started_at: ended_at - 1000,
      ended_at,
      asr_confidence: 1,
      ...(recognised ? { recognised: true } : {}),
    });
    const own = sentence(false, now - 60_000);
    const heard = sentence(true, now);
    const used = sentence(true, now + 5000);
    for (const line of [heard, used])
      expect(
        await ctx.storage.forVoice(scope).mark({
          user_id: scope.user_id,
          segment_id: line.segment_id,
          session_id: session,
          ended_at: line.ended_at,
        }),
      ).toBe(true);
    await mine.saveSentence(other, own);
    for (const line of [heard, used]) await mine.saveSentence(session, line);

    const hint = (segment_id: string, expression: string, at: number) => ({
      kind: "hint_shown" as const,
      user_id: scope.user_id,
      segment_id,
      language: "en" as const,
      expression,
      meaning: "x",
      signal: "code_switch" as const,
      at: new Date(at).toISOString(),
    });
    // One card of the user's own, moved on by a recognised line; one that came of such a line.
    await mine.applyLearning(other, [hint(own.segment_id, "receipt", own.ended_at)]);
    await mine.applyLearning(session, [
      { ...hint(used.segment_id, "receipt", used.ended_at), kind: "used_on_your_own" },
      hint(heard.segment_id, "umbrella", heard.ended_at),
    ]);
    const report = {
      my_sentences: [],
      mistakes: [],
      words_needed: [],
      went_well: ["ok"],
      focus_next: "x",
    };
    await mine.saveReport(session, report);
    await mine.saveReport(other, report);
    const scene = {
      language: "en" as const,
      person_name: "P",
      person_role: "r",
      topic_id: "t",
    };
    await mine.saveScene({ ...scene, session_id: session, targets: ["umbrella"] });
    await mine.saveScene({ ...scene, session_id: other, targets: ["receipt"] });
    expect((await mine.cards()).map((c) => c.learning_state).sort()).toEqual([
      "DISCOVERED",
      "USED_INDEPENDENTLY",
    ]);

    expect((await ctx.call("DELETE", "/me/voiceprint", "boss")).status).toBe(204);

    expect((await ctx.rows("utterances", scope)).map((r) => r.id)).toEqual([own.segment_id]);
    expect(await mine.cards()).toMatchObject([
      { expression: "receipt", learning_state: "DISCOVERED", moments: 1 },
    ]);
    expect((await mine.moments()).map((m) => m.segment_id)).toEqual([own.segment_id]);
    expect((await mine.reports()).map((r) => r.session_id)).toEqual([other]);
    expect((await mine.recentScenes()).map((s) => s.session_id)).toEqual([other]);

    // Still queued when it was withdrawn: nothing comes back.
    expect(await mine.forgotten([own.segment_id, heard.segment_id])).toEqual(
      new Set([heard.segment_id]),
    );
    const jobsLeft = slowPath({
      storage: ctx.storage,
      model: { report: async () => report },
      log: () => {},
    });
    await jobsLeft(
      {
        scope,
        session_id: session,
        type: "stopped",
        mode: "meeting",
        native_language: "pt-BR",
        learning_language: "en",
        proposals: [hint(heard.segment_id, "umbrella", heard.ended_at)],
        heard: [],
        quotes: true,
        sentences: [{ segment_id: heard.segment_id, text: "x", language: "en", words: [] }],
        words_needed: [],
      },
      async () => {},
    );
    await mine.saveSentence(session, { ...heard, recognised: false, source: "mic" });
    expect(await mine.cards()).toHaveLength(1);
    expect(await mine.reports()).toHaveLength(1);
    expect(await ctx.rows("utterances", scope)).toHaveLength(1);
    // And without a consent nothing more is marked.
    expect(
      await ctx.storage.forVoice(scope).mark({
        user_id: scope.user_id,
        segment_id: newUuid(),
        session_id: session,
        ended_at: now,
      }),
    ).toBe(false);
  });
});
