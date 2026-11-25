import { validateClientMessage } from "@ignis/contracts";
import { expect, test } from "vitest";
import { parseHeader } from "../src/gateway.ts";

test("parses the 13.1 frame header", () => {
  expect(parseHeader(new Uint8Array([1, 0, 0, 1, 2, 9]))).toEqual({ source: 1, sequence: 258 });
  expect(parseHeader(new Uint8Array([16, 0, 0, 0, 0, 9]))).toBeNull();
  expect(parseHeader(new Uint8Array([1, 0, 0, 0, 0]))).toBeNull();
});

test("validates client messages", () => {
  expect(validateClientMessage({ type: "interrupt" })).toBe(true);
  expect(validateClientMessage({ type: "interrupt", extra: 1 })).toBe(false);
});
