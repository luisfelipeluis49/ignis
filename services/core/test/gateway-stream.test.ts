// Integration over a real socket: stream lifecycle, audio frames and subprotocol auth (D-063).
import { describe, expect, it } from "bun:test";
import { ana, ben, outsider, setupGateway } from "./gateway-helpers.ts";
import { ANA, BEN, Client, eventually, frame, START, STOP } from "./helpers.ts";

const { state, say, open } = setupGateway();

describe("stream", () => {
  it("starts, transcribes what was said and stops, counting seq by one", async () => {
    const { session, client } = await open();
    const stateEvent = await client.start();
    expect(stateEvent.payload).toMatchObject({
      status: "active",
      mode: "meeting",
      profile: "team",
    });

    expect((await say(session.session_id, ana)).status).toBe(204);
    const line = await client.next("transcript.line");
    expect(line.payload).toMatchObject({
      text: "hello",
      final: true,
      speaker: { user_id: ANA },
    });

    client.send(STOP);
    expect((await client.next("session.state")).payload.status).toBe("stopped");
    expect(client.events.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect((await say(session.session_id, ana)).status).toBe(409);
  });

  it("refuses say before start, for an undeclared source and with a bad body", async () => {
    const { session, client } = await open();
    expect((await say(session.session_id, ana)).status).toBe(409);
    await client.start(["mic"]);
    expect((await say(session.session_id, ana, ANA, "hi", "system")).status).toBe(409);
    const path = `/v1/dev/sessions/${session.session_id}/say`;
    expect((await state.gateway.post(path, ana, "{}")).status).toBe(422);
  });

  it("sends session.state to the socket on an HTTP stop", async () => {
    const { session, client } = await open();
    await client.start();
    await state.gateway.post(`/v1/sessions/${session.session_id}/stop`, ana);
    expect((await client.next("session.state")).payload.status).toBe("stopped");
    client.send(START());
    expect((await client.next("error")).payload.code).toBe("session_stopped");
  });

  it("gives a second user nothing of the first user's transcript", async () => {
    const first = await open(ana);
    const second = await open(ben);
    await first.client.start();
    await second.client.start();
    // A sentence attributed to someone else reaches neither of them.
    await say(first.session.session_id, ana, BEN, "ben said this");
    await say(first.session.session_id, ana, ANA, "only for ana");
    await first.client.next("transcript.line");
    await first.client.settled();
    await second.client.settled();
    expect(second.client.events.map((event) => event.type)).toEqual(["session.state"]);
    const lines = first.client.events.filter((event) => event.type === "transcript.line");
    expect(lines.map((event) => event.payload)).toMatchObject([{ text: "only for ana" }]);
  });

  it("does not attribute system audio to the session user, and keeps it nowhere", async () => {
    const { session, client } = await open();
    await client.start();
    // Whoever the request names as the speaker.
    for (const speaker of [ANA, BEN]) {
      const text = `zqxother ${speaker}`;
      expect((await say(session.session_id, ana, speaker, text, "system")).status).toBe(204);
      expect((await client.next("transcript.line")).payload).toMatchObject({
        text,
        speaker: { user_id: null, label: "Other speaker 1" },
      });
    }
    expect(state.gateway.logs.join("")).not.toContain("zqxother");
  });

  it("accepts frames only between start and stop, from declared sources", async () => {
    const { client } = await open();
    const { frames } = state.gateway.sessions;
    client.socket.send(frame());
    client.socket.send(frame());
    expect((await client.next("error")).payload.code).toBe("not_active");
    await client.settled();
    expect(frames).toEqual({ accepted: 0, rejected: 2 });
    // Reported once, not once per frame.
    expect(client.events).toHaveLength(1);

    await client.start(["mic"]);
    client.socket.send(frame(0x01));
    client.socket.send(frame(0x02)); // not declared
    client.socket.send(frame(0x10)); // downstream only
    client.socket.send(Buffer.from([0x01, 0, 0])); // shorter than the header
    expect((await client.next("error")).payload.code).toBe("invalid_frame");
    await client.settled();
    expect(frames).toEqual({ accepted: 1, rejected: 5 });

    client.send(STOP);
    client.socket.send(frame());
    await client.settled();
    expect(frames).toEqual({ accepted: 1, rejected: 6 });
  });

  it("does not stay active after its socket closes", async () => {
    const { session, client } = await open();
    await client.start();
    client.socket.close();
    await client.closed;
    await eventually(async () => expect((await say(session.session_id, ana)).status).toBe(409));
    const again = await Client.open(session.stream_url, ana);
    again.socket.send(frame());
    expect((await again.next("error")).payload.code).toBe("not_active");
  });

  it("closes a socket that sends an oversized message", async () => {
    const { client } = await open();
    await client.start();
    client.socket.send(Buffer.alloc(64 * 1024, 1));
    expect(await client.closed).toBe(1009);
  });
});

describe("a web page's socket (13.1, D-063)", () => {
  /** The first event after session.start, or null when the upgrade is refused. */
  const connect = async (protocols: string[]) => {
    const { stream_url } = await state.gateway.createSession(ana);
    const socket = new WebSocket(stream_url, protocols);
    const first = await new Promise<{ type: string } | null>((resolve) => {
      socket.addEventListener("open", () => socket.send(JSON.stringify(START(["mic"]))));
      socket.addEventListener("message", ({ data }) => resolve(JSON.parse(String(data))));
      socket.addEventListener("close", () => resolve(null));
    });
    return { socket, first };
  };

  it("takes the token from a subprotocol, answers ignis.v1 and logs neither", async () => {
    for (const protocols of [
      ["ignis.v1", `ignis.token.${ana}`],
      [`ignis.token.${ana}`, "ignis.v1"],
    ]) {
      const { socket, first } = await connect(protocols);
      expect(first?.type).toBe("session.state");
      expect(socket.protocol).toBe("ignis.v1");
      socket.close();
    }
    await eventually(() => expect(state.gateway.logs.join("")).toContain("socket_closed"));
    const logs = state.gateway.logs.join("");
    expect(logs).not.toContain(ana);
    expect(logs).not.toContain("ignis.token");
  });

  it("refuses a bad token, an outsider's, and one offered without the version", async () => {
    for (const protocols of [
      ["ignis.v1", "ignis.token.nonsense"],
      ["ignis.v1", `ignis.token.${outsider}`],
      [`ignis.token.${ana}`],
      ["ignis.v1"],
    ]) {
      expect((await connect(protocols)).first).toBeNull();
    }
    expect(state.gateway.logs.join("")).not.toContain(ana);
  });
});
