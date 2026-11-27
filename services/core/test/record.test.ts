import { describe, expect, it } from "bun:test";
import { keepsText } from "../src/gateway/client.ts";
import { SessionRecord } from "../src/gateway/record.ts";
import type { Intervention } from "../src/intelligence/types.ts";
import { createLog } from "../src/log.ts";
import type { Job } from "../src/workers/queue.ts";

describe("session record", () => {
  it("keeps text only of a client known to cancel echo, or without call audio (D-085)", () => {
    const keeps = (kind: string, os: string) => keepsText({ kind, os, version: "1" });
    for (const os of ["macos", "macos-15.2", "linux"]) expect(keeps("desktop", os)).toBe(true);
    for (const os of ["windows", "Windows 11", "win32", "", "unknown", "macosx-like", "darwin"])
      expect(keeps("desktop", os)).toBe(false);
    expect([keeps("phone", "web"), keeps("room", "linux")]).toEqual([true, true]);
    expect([keeps("phone", "windows"), keeps("", "linux"), keeps("tablet", "linux")]).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("never queues a card with no target (8.4)", () => {
    const jobs: Job[] = [];
    const queue = { publish: async (job: Job) => void jobs.push(job), close: async () => {} };
    const record = new SessionRecord(
      { queue: queue as never, storage: {} as never },
      createLog(() => {}),
      { company_id: "c", user_id: "u" },
      "s",
      () => ({
        user_id: "u",
        display_name: "u",
        native_language: "pt-BR",
        learning_language: "en",
      }),
    );
    record.begin("meeting");
    const card = (target_user_id: string | null) =>
      ({ segment_id: "g", target_user_id, card: null }) as Intervention;
    record.intervention(card(null));
    expect(jobs).toEqual([]);
    record.intervention(card("u"));
    expect(jobs).toMatchObject([{ type: "intervention", intervention: { target_user_id: "u" } }]);
  });
});
