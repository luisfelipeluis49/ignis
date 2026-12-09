// Multi-instance gateway coordination for room seat binding and shared calendar meeting lifecycle (D-048 / #91).
import { describe, expect, it } from "bun:test";
import type { ClientMessage } from "@ignis/contracts";
import { signToken } from "../src/auth.ts";
import { MemoryClusterHub } from "../src/gateway/cluster.ts";
import type { SlowPathDeps } from "../src/gateway/record.ts";
import { LIVE_MS } from "../src/gateway/seats.ts";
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
});
