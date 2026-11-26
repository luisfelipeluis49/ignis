import { describe, expect, it } from "bun:test";
import { SessionRecord } from "../src/gateway/record.ts";
import type { Intervention } from "../src/intelligence/types.ts";
import { createLog } from "../src/log.ts";
import type { Job } from "../src/workers/queue.ts";

describe("session record", () => {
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
