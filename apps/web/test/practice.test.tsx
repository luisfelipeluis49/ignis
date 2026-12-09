import { decodeFrame, encodeFrame, FRAME_SOURCE } from "@ignis/contracts";
import { expect, it, vi } from "vitest";
import { type PracticeDevices, type PracticeSocketEvents, practise } from "../src/practice.ts";

const event = (type: string, payload: unknown) =>
  JSON.stringify({
    v: "1.0",
    event_id: "evt_1",
    seq: 1,
    type,
    session_id: "ses_1",
    at: "2026-12-02T12:00:00.000Z",
    payload,
  });

it("sends the microphone, plays Ignis, interrupts and closes both when it ends", async () => {
  const sent: (string | Uint8Array)[] = [];
  const heard: number[] = [];
  let events: PracticeSocketEvents | undefined;
  let packet: ((opus: Uint8Array) => void) | undefined;
  const stop = vi.fn();
  const hush = vi.fn();
  const close = vi.fn();
  const devices: PracticeDevices = {
    socket: (_url, _token, given) => {
      events = given;
      return { send: (data) => sent.push(data), close: () => {} };
    },
    mic: async (given) => {
      packet = given;
      return { stop };
    },
    speaker: () => ({ play: (opus) => heard.push(opus.length), hush, close }),
  };
  const phases: string[] = [];
  const said: string[] = [];
  const running = practise({
    created: { session_id: "ses_1", stream_url: "wss://api.test/s" },
    token: "t",
    version: "web",
    devices,
    phase: (phase) => phases.push(phase),
    said: (text) => said.push(text),
    failed: () => {},
  });
  events?.open();
  expect(JSON.parse(sent[0] as string)).toMatchObject({ type: "session.start", mode: "practice" });
  events?.message(
    event("session.state", {
      status: "active",
      mode: "practice",
      profile: "team",
      meeting_id: null,
      participants: [],
    }),
  );
  await Promise.resolve();
  packet?.(new Uint8Array([1, 2, 3]));
  expect(decodeFrame(sent.at(-1) as Uint8Array).source).toBe(FRAME_SOURCE.mic);
  events?.message(event("ignis.speaking", { text: "Hello", language: "en", reason: "practice" }));
  events?.audio(encodeFrame(FRAME_SOURCE.down, 1, new Uint8Array([9, 9])));
  expect(said).toEqual(["Hello"]);
  expect(heard).toEqual([2]);
  running.interrupt();
  expect(hush).toHaveBeenCalled();
  expect(JSON.parse(sent.at(-1) as string)).toEqual({ type: "interrupt" });
  running.end();
  expect(stop).toHaveBeenCalled();
  expect(close).toHaveBeenCalled();
  expect(phases.at(-1)).toBe("over");
});

it("cleans up when ended while connecting and ignores a later open event", async () => {
  const sent: (string | Uint8Array)[] = [];
  let events: PracticeSocketEvents | undefined;
  let isOpen = false;
  const socketClose = vi.fn();
  const speakerClose = vi.fn();
  const micSpy = vi.fn(async () => ({ stop: vi.fn() }));
  const devices: PracticeDevices = {
    socket: (_url, _token, given) => {
      events = given;
      return {
        send: (data) => {
          if (!isOpen) {
            throw new DOMException(
              "Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.",
              "InvalidStateError",
            );
          }
          sent.push(data);
        },
        close: socketClose,
      };
    },
    mic: micSpy,
    speaker: () => ({ play: vi.fn(), hush: vi.fn(), close: speakerClose }),
  };
  const phases: string[] = [];
  const running = practise({
    created: { session_id: "ses_1", stream_url: "wss://api.test/s" },
    token: "t",
    version: "web",
    devices,
    phase: (phase) => phases.push(phase),
    said: () => {},
    failed: () => {},
  });

  expect(() => running.end()).not.toThrow();
  expect(socketClose).toHaveBeenCalledTimes(1);
  expect(speakerClose).toHaveBeenCalledTimes(1);
  expect(phases.at(-1)).toBe("over");

  // Even if the socket fires open afterwards, it must not start the session or acquire the mic.
  isOpen = true;
  events?.open();
  await Promise.resolve();
  expect(sent).toEqual([]);
  expect(micSpy).not.toHaveBeenCalled();
});
