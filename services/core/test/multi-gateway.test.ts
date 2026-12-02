// Multi-instance gateway coordination across independent processes/servers (D-048 / #91).
// Uses two real HTTP + WebSocket gateways wired to one MemoryClusterHub offline, plus a
// Valkey-backed check when REDIS_URL is set.
import { describe, expect, it } from "bun:test";
import type { ClientMessage } from "@ignis/contracts";
import { signToken } from "../src/auth.ts";
import {
  GatewayCluster,
  MemoryClusterHub,
  valkeyClusterTransport,
} from "../src/gateway/cluster.ts";
import { Meetings } from "../src/gateway/meetings.ts";
import type { SlowPathDeps } from "../src/gateway/record.ts";
import { LIVE_MS } from "../src/gateway/seats.ts";
import { SESSION_RENEW_MS } from "../src/gateway/sessions.ts";
import { FakeIntegrations } from "../src/integrations/fake.ts";
import { FakeModel } from "../src/models/fake.ts";
import type { Storage } from "../src/storage/index.ts";
import {
  ANA,
  admitted,
  BEN,
  Client,
  eventually,
  KEY,
  START,
  STOP,
  startGateway,
  token,
} from "./helpers.ts";

function stubRoomStorage(options: {
  company_id: string;
  user_id: string;
  room_id: string;
  device_id: string;
  joinCode: string;
  deviceToken: string;
}) {
  let seq = 0;
  const storage = {
    forCompany: ({ user_id }: { company_id: string; user_id: string }) => ({
      company: async () => ({ region: "sa-east-1" }),
      approvedTerms: async () => [],
      termUses: async () => new Map(),
      colleaguesByEmail: async (emails: string[]) =>
        emails
          .filter((e) => e !== `${user_id}@dev.invalid`)
          .map((e) => ({
            user_id: e.split("@")[0] ?? e,
            display_name: e,
            native_language: "en" as const,
            learning_language: "pt-BR" as const,
          })),
      meetingFor: async () => `00000000-0000-4000-8000-00000000000${++seq}`,
      startSession: async () => {},
      endSession: async () => {},
      utterance: async () => {},
      intervention: async () => {},
      endMeeting: async () => {},
      settings: async () => ({ listener_help_enabled: false, listener_help_hours_cap: null }),
      listenerSeconds: async () => 0,
      addListenerTime: async () => {},
      integrations: async () => [],
    }),
    forUser: () => ({
      cards: async () => [],
      personalKeyterms: async () => [],
    }),
    forRooms: () => ({
      byJoinCode: async (code: string) => (code === options.joinCode ? options.room_id : null),
    }),
    devices: {
      identify: async (tok: string) =>
        tok === options.deviceToken
          ? {
              company_id: options.company_id,
              device_id: options.device_id,
              room_id: options.room_id,
            }
          : null,
      startSession: async () => ({
        name: "Boardroom One",
        profile: "team" as const,
        interpreter_allowed: true,
        greeting_on: false,
      }),
      endSession: async () => {},
      active: async () => true,
    },
  };
  return storage as unknown as Storage;
}

const silentQueue = {
  publish: async () => {},
  subscribe: async () => () => Promise.resolve(),
  close: async () => {},
};

describe("multi-instance gateway coordination", () => {
  it("opens, stops and revokes sessions created on another gateway instance", async () => {
    const hub = new MemoryClusterHub();
    const gwA = await startGateway("dev", async () => {}, { cluster: hub.connect() });
    const gwB = await startGateway("dev", async () => {}, { cluster: hub.connect() });
    try {
      const ana = token("usr_ana");
      const { session_id } = await gwA.createSession(ana);
      // Connect WebSocket directly to gwB even though session was created on gwA.
      const wsBUrl = `${gwB.base.replace("http", "ws")}/v1/stream?session=${session_id}`;
      const client = await Client.open(wsBUrl, ana);
      const started = await client.start(["mic"]);
      expect(started.payload.status).toBe("active");

      // Stopping via HTTP on gwA stops the open WebSocket on gwB.
      const stopRes = await gwA.post(`/v1/sessions/${session_id}/stop`, ana);
      expect(stopRes.status).toBe(204);
      const stopped = await client.next("session.state");
      expect(stopped.payload.status).toBe("stopped");
      client.socket.close();

      // Immediate cross-instance revocation.
      const created2 = await gwA.createSession(ana);
      const client2 = await Client.open(
        `${gwB.base.replace("http", "ws")}/v1/stream?session=${created2.session_id}`,
        ana,
      );
      await client2.start(["mic"]);

      const connected = gwB.sessions.connected()[0];
      expect(connected).toBeDefined();
      if (connected) gwA.sessions.revoke(connected.company_id, connected.user_id);
      const revoked = await client2.next("session.state");
      expect(revoked.payload.status).toBe("stopped");
      client2.socket.close();
    } finally {
      await gwA.close();
      await gwB.close();
    }
  });

  it("shares calendar meeting ids, live presence, acoustic exclusion and colleague sentences across instances", async () => {
    const hub = new MemoryClusterHub();
    const clusterA = new GatewayCluster(hub.connect());
    const clusterB = new GatewayCluster(hub.connect());
    await Promise.all([clusterA.ensureStarted(), clusterB.ensureStarted()]);
    const meetingsA = new Meetings(clusterA);
    const meetingsB = new Meetings(clusterB);

    const common = {
      company_id: "cmp_1",
      key: "mtg_key_1",
      invitees: new Set(["ana@example.com", "ben@example.com"]),
    };

    expect(
      await meetingsA.row({ ...common, user_id: "ana", email: "ana@example.com" }),
    ).toBeUndefined();

    let anaChanged = 0;
    const benHeard: string[] = [];
    const mA = await meetingsA.join({
      ...common,
      meeting_id: "mtg_row_1",
      user_id: "ana",
      email: "ana@example.com",
      changed: () => {
        anaChanged++;
      },
      colleague: () => {},
    });

    // Instance B sees the mutual live meeting row before joining.
    expect(await meetingsB.row({ ...common, user_id: "ben", email: "ben@example.com" })).toBe(
      "mtg_row_1",
    );
    // Non-invited outsider gets null (separate meeting row required).
    expect(
      await meetingsB.row({
        company_id: "cmp_1",
        key: "mtg_key_1",
        user_id: "carol",
        email: "carol@example.com",
        invitees: new Set(["carol@example.com"]),
      }),
    ).toBeNull();

    const mB = await meetingsB.join({
      ...common,
      meeting_id: "mtg_row_1",
      user_id: "ben",
      email: "ben@example.com",
      changed: () => {},
      colleague: (heard) => {
        benHeard.push(heard.line.text);
      },
    });

    expect(anaChanged).toBeGreaterThanOrEqual(1);
    expect([...mA.users()].sort()).toEqual(["ana", "ben"]);
    expect([...mB.users()].sort()).toEqual(["ana", "ben"]);

    // Mic activity on instance A excludes duplicate system speech on instance B.
    expect(mB.covered(1000)).toBe(false);
    mA.speaking(1000);
    expect(mB.covered(1100)).toBe(true);
    expect(mB.covered(2000)).toBe(false);

    // Finished sentence on instance A reaches colleague fast path on instance B.
    mA.said({
      source: "mic",
      words: [],
      ago: () => undefined,
      line: {
        segment_id: "seg_1",
        speaker: { label: "ana", user_id: "ana" },
        text: "We can push this to next week.",
        language: "en",
        at: new Date().toISOString(),
        final: true,
      },
    });
    expect(benHeard).toEqual(["We can push this to next week."]);

    mA.leave();
    await eventually(() => expect([...mB.users()]).toEqual(["ben"]));
    mB.leave();
    await clusterA.shutdown();
    await clusterB.shutdown();
  });

  it("admits a phone, binds its seat, delivers seat updates and stops it when device and phone are on different instances", async () => {
    const hub = new MemoryClusterHub();
    const cmpUuid = "11111111-1111-4111-8111-111111111111";
    const usrUuid = "22222222-2222-4222-8222-222222222222";
    const devUuid = "33333333-3333-4333-8333-333333333333";
    const roomUuid = "44444444-4444-4444-8444-444444444444";
    // deviceBearer requires exactly 43 URL-safe base64 characters.
    const deviceToken = "devtok_room_one_123456789012345678901234567";
    const storage = stubRoomStorage({
      company_id: cmpUuid,
      user_id: usrUuid,
      room_id: roomUuid,
      device_id: devUuid,
      joinCode: "ROOM-1234",
      deviceToken,
    });

    const slow = { storage, queue: silentQueue } as unknown as SlowPathDeps;
    const gwDevice = await startGateway("dev", async () => {}, {
      cluster: hub.connect(),
      slow,
      model: new FakeModel(),
    });
    const gwPhone = await startGateway("dev", async () => {}, {
      cluster: hub.connect(),
      slow,
      model: new FakeModel(),
      joinWaitMs: 3000,
    });

    try {
      // 1. Device creates and connects on gwDevice.
      const devRes = await gwDevice.post(
        "/v1/sessions",
        deviceToken,
        JSON.stringify({ mode: "meeting" }),
      );
      expect(devRes.status).toBe(200);
      const devCreated = (await devRes.json()) as {
        session_id: string;
        stream_url: string;
        meeting_id: string;
      };
      const devClient = await Client.open(devCreated.stream_url, deviceToken);
      devClient.send({ ...(START([]) as object), sources: ["room"] } as ClientMessage);
      expect((await devClient.next("session.state")).payload.status).toBe("active");

      // 2. Phone knocks via HTTP on gwPhone while device holds room on gwDevice.
      const signedPhone = signToken(
        { company_id: cmpUuid, user_id: usrUuid, role: "member" },
        KEY,
        "sa-east-1",
        "dev",
      );
      const joinRes = await admitted(
        devClient,
        gwPhone.post("/v1/rooms/ROOM-1234/join", signedPhone, "{}"),
      );
      expect(joinRes.status).toBe(200);
      const joined = (await joinRes.json()) as { session_id: string; stream_url: string };

      // 3. Phone opens WebSocket on gwPhone.
      const phoneClient = await Client.open(joined.stream_url, signedPhone);
      const activeState = await phoneClient.start([]);
      expect(activeState.payload.status).toBe("active");
      expect(activeState.payload.participants.some((p) => p.user_id === usrUuid)).toBe(true);

      // 4. Device hears DOA on gwDevice -> phone claims seat via gwPhone -> binds seat on gwDevice.
      for (let i = 0; i < 4; i++) {
        devClient.send({ type: "doa", angle_deg: 65, energy: 0.8, at_ms: i });
      }
      await devClient.settled();
      phoneClient.send({ type: "seat.claim" });
      const seatEvent = await phoneClient.next("seat.state");
      expect(seatEvent.payload.bound).toBe(true);

      // Keep audio active on seat, say a sentence via device ASR on peer gateway, and verify phone on gwPhone gets it.
      for (let i = 0; i < 4; i++) {
        devClient.send({ type: "doa", angle_deg: 65, energy: 0.8, at_ms: 100 + i });
      }
      await devClient.settled();
      const sayRes = await gwPhone.post(
        `/v1/dev/sessions/${devCreated.session_id}/say`,
        deviceToken,
        JSON.stringify({
          text: "We should adiar the release",
          source: "room",
          speaker_user_id: devUuid,
        }),
      );
      expect(sayRes.status).toBe(204);
      await devClient.settled();
      const line = await phoneClient.next("transcript.line");
      expect(line.payload.text).toBe("We should adiar the release");
      await Bun.sleep(Math.min(50, LIVE_MS));

      // 5. Device stops room on gwDevice -> phone on gwPhone stops automatically.
      devClient.send({ type: "session.stop", reason: "user" });
      await eventually(() =>
        expect(
          phoneClient.events.some(
            (e) => e.type === "session.state" && e.payload.status === "stopped",
          ),
        ).toBe(true),
      );
      phoneClient.socket.close();
      devClient.socket.close();
    } finally {
      await gwDevice.close();
      await gwPhone.close();
    }
  });

  it("closes a calendar meeting when the last participant stops (same gateway and cross-gateway)", async () => {
    const hub = new MemoryClusterHub();
    const calendar = new FakeIntegrations();
    const endedMeetings: string[] = [];
    let meetingSeq = 0;
    const storage = {
      forCompany: ({ user_id }: { company_id: string; user_id: string }) => ({
        company: async () => ({ region: "sa-east-1" }),
        approvedTerms: async () => [],
        termUses: async () => new Map(),
        countTerms: async () => {},
        colleaguesByEmail: async (emails: string[]) =>
          emails
            .filter((e) => e !== `${user_id}@dev.invalid`)
            .map((e) => ({
              user_id: e.startsWith(ANA) ? ANA : BEN,
              email: e,
              display_name: e,
              native_language: "pt-BR" as const,
              learning_language: "en" as const,
            })),
        meetingFor: async () => `00000000-0000-4000-8000-00000000000${++meetingSeq}`,
        startSession: async () => {},
        endSession: async () => {},
        utterance: async () => {},
        intervention: async () => {},
        endMeeting: async (id: string) => {
          endedMeetings.push(id);
        },
        settings: async () => ({ listener_help_enabled: false, listener_help_hours_cap: null }),
        listenerSeconds: async () => 0,
        addListenerTime: async () => {},
        myIntegrations: async () => [
          { external_id: `conn-${user_id}`, provider: "google" as const, status: "connected" },
        ],
        teamCalendars: async () => [],
      }),
      forUser: () => ({
        cards: async () => [],
        personalKeyterms: async () => [],
      }),
      devices: { active: async () => true },
    } as unknown as Storage;

    const gwA = await startGateway("dev", async () => {}, {
      cluster: hub.connect(),
      slow: { storage, queue: silentQueue } as unknown as SlowPathDeps,
      calendar,
    });
    const gwB = await startGateway("dev", async () => {}, {
      cluster: hub.connect(),
      slow: { storage, queue: silentQueue } as unknown as SlowPathDeps,
      calendar,
    });

    try {
      const anaTok = token("usr_ana");
      const benTok = token("usr_ben");
      const setCalendarEvent = (uid: string) => {
        const start = Date.now() - 60_000;
        const emails = [`${ANA}@dev.invalid`, `${BEN}@dev.invalid`];
        for (const [uidSelf, emailSelf] of [
          [ANA, `${ANA}@dev.invalid`],
          [BEN, `${BEN}@dev.invalid`],
        ] as const) {
          calendar.events.set(`conn-${uidSelf}`, [
            {
              event_id: `evt-${uid}`,
              uid,
              occurrence_start: new Date(start).toISOString(),
              start,
              end: start + 3_600_000,
              title: "Standup",
              invitees: emails.map((email) => ({
                email,
                declined: false,
                self: email === emailSelf,
              })),
              owner_declined: false,
            },
          ]);
        }
      };

      // 1. Two sessions on the same gateway (gwA).
      setCalendarEvent("uid-same-gw");
      const a1 = await gwA.createSession(anaTok);
      const b1 = await gwA.createSession(benTok);
      const cA1 = await Client.open(a1.stream_url, anaTok);
      const cB1 = await Client.open(b1.stream_url, benTok);
      const sA1 = await cA1.start(["mic"]);
      const sB1 = await cB1.start(["mic"]);
      expect(sA1.payload.meeting_id).toBeTruthy();
      expect(sB1.payload.meeting_id).toBe(sA1.payload.meeting_id);

      cA1.send(STOP);
      await cA1.next("session.state");
      await Bun.sleep(30);
      expect(endedMeetings).toEqual([]);

      cB1.send(STOP);
      await cB1.next("session.state");
      await eventually(() => expect(endedMeetings).toEqual([sA1.payload.meeting_id as string]));
      cA1.socket.close();
      cB1.socket.close();

      // 2. Two sessions across different gateways (gwA and gwB).
      setCalendarEvent("uid-cross-gw");
      const a2 = await gwA.createSession(anaTok);
      const b2 = await gwB.createSession(benTok);
      const cA2 = await Client.open(a2.stream_url, anaTok);
      const cB2 = await Client.open(b2.stream_url, benTok);
      const sA2 = await cA2.start(["mic"]);
      const sB2 = await cB2.start(["mic"]);
      expect(sA2.payload.meeting_id).toBeTruthy();
      expect(sB2.payload.meeting_id).toBe(sA2.payload.meeting_id);

      cA2.send(STOP);
      await cA2.next("session.state");
      await Bun.sleep(30);
      expect(endedMeetings).toHaveLength(1);

      cB2.send(STOP);
      await cB2.next("session.state");
      await eventually(() =>
        expect(endedMeetings).toEqual([
          sA1.payload.meeting_id as string,
          sA2.payload.meeting_id as string,
        ]),
      );
      cA2.socket.close();
      cB2.socket.close();
    } finally {
      await gwA.close();
      await gwB.close();
    }
  });

  it("renews live session cluster routing records during sweep past the 1-hour TTL", async () => {
    let nowMs = 0;
    const hub = new MemoryClusterHub(() => nowMs);
    const gwA = await startGateway("dev", async () => {}, { cluster: hub.connect() });
    const gwB = await startGateway("dev", async () => {}, { cluster: hub.connect() });
    try {
      const anaTok = token("usr_ana");
      const created = await gwA.createSession(anaTok);
      const client = await Client.open(created.stream_url, anaTok);
      await client.start(["mic"]);

      // Advance past the 1-hour cluster TTL (75 min) in sweep intervals.
      for (let step = 0; step < 5; step++) {
        nowMs += SESSION_RENEW_MS;
        gwA.clock.now = nowMs;
        gwB.clock.now = nowMs;
        gwA.sessions.sweep();
        gwB.sessions.sweep();
      }
      await eventually(async () => {
        const stopRes = await gwB.post(`/v1/sessions/${created.session_id}/stop`, anaTok);
        expect(stopRes.status).toBe(204);
      });
      const stopped = await client.next("session.state");
      expect(stopped.payload.status).toBe("stopped");
      client.socket.close();
    } finally {
      await gwA.close();
      await gwB.close();
    }
  });
});

const redisUrl = process.env.REDIS_URL;

describe.skipIf(!redisUrl)("multi-instance gateway over real Valkey", () => {
  it("coordinates meeting grouping and session tickets across two valkeyClusterTransport instances", async () => {
    const prefix = `ignis:test:mg:${Date.now()}`;
    const noop = () => {};
    const tA = valkeyClusterTransport(redisUrl as string, noop, prefix);
    const tB = valkeyClusterTransport(redisUrl as string, noop, prefix);
    const cA = new GatewayCluster(tA);
    const cB = new GatewayCluster(tB);
    try {
      await Promise.all([cA.ensureStarted(), cB.ensureStarted()]);
      const mA = new Meetings(cA, noop);
      const mB = new Meetings(cB, noop);
      const spec = {
        company_id: "cmp_vk",
        key: "mtg_vk_1",
        invitees: new Set(["a@vk.test", "b@vk.test"]),
      };

      const heard: string[] = [];
      const jA = await mA.join({
        ...spec,
        meeting_id: "mtg_row_vk",
        user_id: "usr_a",
        email: "a@vk.test",
        changed: noop,
        colleague: noop,
      });

      expect(await mB.row({ ...spec, user_id: "usr_b", email: "b@vk.test" })).toBe("mtg_row_vk");

      const jB = await mB.join({
        ...spec,
        meeting_id: "mtg_row_vk",
        user_id: "usr_b",
        email: "b@vk.test",
        changed: noop,
        colleague: (h) => heard.push(h.line.text),
      });

      jA.speaking(1000);
      await eventually(() => expect(jB.covered(1100)).toBe(true));

      jA.said({
        source: "mic",
        words: [],
        ago: () => undefined,
        line: {
          segment_id: "seg_vk",
          speaker: { label: "usr_a", user_id: "usr_a" },
          text: "Let us circle back tomorrow.",
          language: "en",
          at: new Date().toISOString(),
          final: true,
        },
      });
      await eventually(() => expect(heard).toEqual(["Let us circle back tomorrow."]));

      jA.leave();
      jB.leave();
    } finally {
      await cA.shutdown();
      await cB.shutdown();
      await tA.close();
      await tB.close();
    }
  });
});
