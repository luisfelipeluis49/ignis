// Multi-instance gateway coordination across independent processes/servers (D-048 / #91).
// Uses two real HTTP + WebSocket gateways wired to one MemoryClusterHub offline, plus a
// Valkey-backed check when REDIS_URL is set.
import { describe, expect, it } from "bun:test";
import {
  GatewayCluster,
  MemoryClusterHub,
  valkeyClusterTransport,
} from "../src/gateway/cluster.ts";
import { Meetings } from "../src/gateway/meetings.ts";
import { SESSION_RENEW_MS } from "../src/gateway/sessions.ts";
import { Client, eventually, startGateway, token } from "./helpers.ts";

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
