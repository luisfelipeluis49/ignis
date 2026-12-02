// Export zip writer, S3 object store imitation, and Valkey queue scrub.
import { describe, expect, it } from "bun:test";
import { Redis } from "iovalkey";
import { createObjects, FileObjects } from "../src/integrations/objects.ts";
import { S3Objects } from "../src/integrations/s3.ts";
import { newUuid } from "../src/storage/index.ts";
import { dropQueued, queueNames } from "../src/workers/queue.ts";
import { zip } from "../src/workers/zip.ts";
import { unzip } from "./datajobs-helpers.ts";

const suffix = newUuid().replaceAll("-", "").slice(-12);

describe("the export's zip and store", () => {
  it("writes a zip whose files read back", () => {
    const files = { "a.json": "[]\n", "ação.json": "é".repeat(5000) };
    expect(unzip(Buffer.from(zip(files)))).toEqual(files);
  });

  it("has no store in dev without a directory, nor elsewhere without a bucket", () => {
    expect(createObjects({ IGNIS_ENV: "dev" })).toBeNull();
    expect(createObjects({ IGNIS_ENV: "dev", IGNIS_DEV_EXPORT_DIR: "x" })).toBeInstanceOf(
      FileObjects,
    );
    expect(createObjects({ IGNIS_ENV: "staging", AWS_REGION: "sa-east-1" })).toBeNull();
    const env = { IGNIS_ENV: "staging", AWS_REGION: "sa-east-1", IGNIS_EXPORTS_BUCKET: "b" };
    expect(createObjects(env)).toBeInstanceOf(S3Objects);
  });

  it("puts, deletes and presigns with S3, against a local imitation", async () => {
    const asked: string[] = [];
    const imitation = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        await request.arrayBuffer();
        asked.push(`${request.method} ${new URL(request.url).pathname}`);
        return new Response(null, { status: request.method === "DELETE" ? 204 : 200 });
      },
    });
    const store = new S3Objects("exports-bucket", "sa-east-1", {
      endpoint: `http://127.0.0.1:${imitation.port}`,
      forcePathStyle: true,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
      maxAttempts: 1,
    });
    await store.put("exports/c/j.zip", new Uint8Array([1]));
    await store.delete("exports/c/j.zip");
    expect(asked).toEqual([
      "PUT /exports-bucket/exports/c/j.zip",
      "DELETE /exports-bucket/exports/c/j.zip",
    ]);
    const link = new URL(await store.link("exports/c/j.zip", 100_000, "ignis-data.zip"));
    expect(link.searchParams.get("X-Amz-Expires")).toBe("86400");
    expect(link.searchParams.get("response-content-disposition")).toContain("ignis-data.zip");
    expect(link.searchParams.get("X-Amz-Signature")).toBeTruthy();
    await imitation.stop(true);
  });
});

describe.skipIf(!process.env.REDIS_URL)("what is still queued of a person", () => {
  it("is deleted, and nobody else's", async () => {
    const names = queueNames(`ignis-test-${suffix}`);
    const redis = new Redis(process.env.REDIS_URL as string);
    const mine = { company_id: newUuid(), user_id: newUuid() };
    const theirs = { company_id: mine.company_id, user_id: newUuid() };
    const session_id = newUuid();
    for (let n = 0; n < 1100; n++) {
      const scope = n % 2 ? mine : theirs;
      const job = { scope, session_id, type: "learning", proposals: [], heard: [] };
      await redis.xadd(names.stream, "*", "job", JSON.stringify(job));
    }
    expect(await dropQueued(redis, mine, names)).toEqual([session_id]);
    expect(await redis.xlen(names.stream)).toBe(550);
    expect(await dropQueued(redis, mine, names)).toEqual([]);
    await redis.del(names.stream);
    await redis.quit();
  });
});
