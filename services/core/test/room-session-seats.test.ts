// Room seat attribution and DOA tracking (AGENTS.md F15, 7.3, D-053, D-060, D-061).
import { describe, expect, it } from "bun:test";
import type { Heard } from "../src/gateway/fastpath.ts";
import { RoomMeeting } from "../src/gateway/room.ts";
import { Seats } from "../src/gateway/seats.ts";

/** A final sentence whose words carry these speaker numbers, with no time for its audio. */
const sentence = (segment_id: string, speakers: number[], final = true): Heard => ({
  line: {
    segment_id,
    speaker: { user_id: null, label: "Other speaker 1" },
    text: "hello there",
    language: "en",
    at: new Date().toISOString(),
    final,
  },
  source: "room",
  words: speakers.map((speaker, i) => ({
    text: "hello",
    confidence: 1,
    startMs: i * 300,
    endMs: (i + 1) * 300,
    speaker,
  })),
  ago: () => undefined,
});

describe("whose sentence it is", () => {
  it("is nobody's with two voices in it, or once it changed hands", () => {
    const room = new RoomMeeting({
      companyId: "c",
      roomId: "r",
      roomName: "Atlantic",
      meetingId: "m",
      profile: "team",
    });
    const got: string[] = [];
    room.listen({
      session_id: "phone",
      participant: {
        user_id: "ana",
        display_name: "Ana",
        native_language: "pt-BR",
        learning_language: "en",
        on_ignis: true,
      },
      invitees: new Set(["ana@acme.test"]),
      places: ["Atlantic"],
      own: (heard) => got.push(heard.line.segment_id),
      context: () => {
        throw new Error("nobody else spoke");
      },
      changed: () => {},
    });
    // Only a calendar event that names the room says who was invited (D-060).
    expect(room.invitees()).toEqual(new Set(["ana@acme.test"]));
    const unnamed = new RoomMeeting({
      companyId: "c",
      roomId: "r",
      roomName: "Pacific",
      meetingId: "m",
      profile: "team",
    });
    unnamed.listen({
      session_id: "phone",
      participant: {
        user_id: "ana",
        display_name: "Ana",
        native_language: "pt-BR",
        learning_language: "en",
        on_ignis: true,
      },
      invitees: new Set(["ana@acme.test"]),
      places: ["Atlantic"],
      own: () => {},
      context: () => {},
      changed: () => {},
    });
    expect(unnamed.invitees()).toEqual(new Set());
    const voice = (angle: number) => {
      room.seats.quiet();
      for (let i = 0; i < 3; i++) room.seats.hear(angle, 0.6, performance.now());
    };
    voice(10);
    room.seats.claim("ana", performance.now());
    room.heard(sentence("one", [0, 0]));
    room.heard(sentence("two voices", [0, 1]));
    room.heard(sentence("moved", [0], false));
    voice(180);
    room.heard(sentence("moved", [0], false));
    voice(10);
    room.heard(sentence("moved", [0]));
    expect(got).toEqual(["one", "moved"]);
  });
});

describe("seats", () => {
  /** Readings of one voice, 100 ms apart. */
  const speak = (seats: Seats, angle: number, from: number, count = 10) => {
    for (let i = 0; i < count; i++) seats.hear(angle + (i % 3) - 1, 0.6, from + i * 100);
  };

  it("keeps a track across jitter and the turn of the circle", () => {
    const seats = new Seats();
    for (const [i, angle] of [355, 4, 358, 7, 1].entries()) seats.hear(angle, 0.5, i * 100);
    expect(seats.claim("ana", 500)).toEqual({ bound: true, released: null });
    const angle = seats.angleOf("ana") as number;
    expect(angle > 350 || angle < 10).toBe(true);
    speak(seats, 3, 10_000);
    expect(seats.owner(seats.during(10_000, 11_000))).toBe("ana");
  });

  it("tells two seats apart, and gives an overlap to nobody", () => {
    const seats = new Seats();
    speak(seats, 40, 0);
    expect(seats.claim("ana", 1000).bound).toBe(true);
    speak(seats, 200, 5000);
    expect(seats.claim("ben", 6000).bound).toBe(true);
    expect(seats.owner(seats.during(0, 1000))).toBe("ana");
    expect(seats.owner(seats.during(5000, 6000))).toBe("ben");
    for (let i = 0; i < 10; i++) seats.hear(i % 2 ? 40 : 200, 0.6, 9000 + i * 100);
    expect(seats.during(9000, 10_000)).toBeNull();
    // A direction nobody claimed.
    speak(seats, 120, 20_000);
    expect(seats.owner(seats.during(20_000, 21_000))).toBeNull();
  });

  it("binds nothing without a live voice, and releases a seat two people claim", () => {
    const seats = new Seats();
    expect(seats.claim("ana", 0).bound).toBe(false);
    seats.hear(90, 0.01, 100);
    seats.hear(90, 0.6, 200);
    // Too quiet, and then a single reading.
    expect(seats.claim("ana", 300).bound).toBe(false);
    speak(seats, 90, 1000);
    expect(seats.claim("ana", 2000).bound).toBe(true);
    expect(seats.claim("ben", 2100)).toEqual({ bound: false, released: "ana" });
    expect(seats.angleOf("ana")).toBeNull();
    expect(seats.angleOf("ben")).toBeNull();
    // Long after, what was heard is not live.
    expect(seats.claim("ana", 60_000).bound).toBe(false);
  });
});
