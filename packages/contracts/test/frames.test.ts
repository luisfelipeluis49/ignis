import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  decodeFrame,
  encodeFrame,
  FRAME_SOURCE,
  FrameError,
  type FrameSourceByte,
} from "../src/index.js";

interface Vectors {
  valid: {
    name: string;
    source: FrameSourceByte;
    sequence: number;
    packet: string;
    frame: string;
  }[];
  invalid: { name: string; frame: string; error: string }[];
}

// The vectors shared with the Rust codec.
const vectors: Vectors = JSON.parse(
  readFileSync(new URL("../vectors/frames.json", import.meta.url), "utf8"),
);

const hex = (text: string) => new Uint8Array(Buffer.from(text, "hex"));
const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

function errorCode(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof FrameError) return error.code;
    throw error;
  }
  return undefined;
}

describe("frame codec", () => {
  it.each(vectors.valid)("decodes and encodes: $name", (vector) => {
    const frame = decodeFrame(hex(vector.frame));
    expect(frame.source).toBe(vector.source);
    expect(frame.sequence).toBe(vector.sequence);
    expect(toHex(frame.packet)).toBe(vector.packet);
    const encoded = encodeFrame(vector.source, vector.sequence, hex(vector.packet));
    expect(toHex(encoded)).toBe(vector.frame);
  });

  it.each(vectors.invalid)("rejects: $name", (vector) => {
    expect(errorCode(() => decodeFrame(hex(vector.frame)))).toBe(vector.error);
  });

  it("has a vector for every source", () => {
    expect(new Set(vectors.valid.map((v) => v.source))).toEqual(
      new Set(Object.values(FRAME_SOURCE)),
    );
  });

  it("reads a view that does not start at the beginning of its buffer", () => {
    const pool = hex("eeeeee0201020304abcdee");
    const frame = decodeFrame(pool.subarray(3, 10));
    expect(frame).toMatchObject({ source: 2, sequence: 0x01020304 });
    expect(toHex(frame.packet)).toBe("abcd");
  });

  it("refuses to encode what it would not decode", () => {
    const packet = hex("f8");
    expect(errorCode(() => encodeFrame(4 as FrameSourceByte, 0, packet))).toBe("unknown_source");
    expect(errorCode(() => encodeFrame(FRAME_SOURCE.mic, 0, hex("")))).toBe("too_short");
    for (const sequence of [-1, 1.5, 0x1_0000_0000, Number.NaN]) {
      expect(() => encodeFrame(FRAME_SOURCE.mic, sequence, packet)).toThrow(RangeError);
    }
  });
});
