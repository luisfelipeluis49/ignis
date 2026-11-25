// Runs under `node --test` and `deno test`: the same assertions as header.vitest.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { validateClientMessage } from "@ignis/contracts";
import { parseHeader } from "../src/gateway.ts";

test("parses the 13.1 frame header", () => {
  assert.deepEqual(parseHeader(new Uint8Array([1, 0, 0, 1, 2, 9])), { source: 1, sequence: 258 });
  assert.equal(parseHeader(new Uint8Array([16, 0, 0, 0, 0, 9])), null);
  assert.equal(parseHeader(new Uint8Array([1, 0, 0, 0, 0])), null);
});

test("validates client messages", () => {
  assert.equal(validateClientMessage({ type: "interrupt" }), true);
  assert.equal(validateClientMessage({ type: "interrupt", extra: 1 }), false);
});
