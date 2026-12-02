// Export and deletion of a person's data (F16, D-018, D-065, D-073, D-078) against a real
// Postgres: who may ask, who may see, what the files hold and that nothing of a deleted person is
// left or comes back. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateJob } from "@ignis/contracts";
import { newUuid } from "../src/storage/index.ts";
import type { Job } from "../src/workers/queue.ts";
import { slowPath } from "../src/workers/slowpath.ts";
import {
  CONFIRM,
  createDataJobsHarness,
  type DataJobsHarness,
  datajobsEnabled,
  FILES,
  unzip,
} from "./datajobs-helpers.ts";

describe.skipIf(!datajobsEnabled)("export and deletion", () => {
  let h: DataJobsHarness;
  let exportJob: string;

  beforeAll(async () => {
    h = await createDataJobsHarness("ed");
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it("exports the person's own data and nobody else's, to that person only", async () => {
    const { ana, ben, boss, globex, mail, logs, call, drain } = h;
    const asked = await call("POST", "/me/export", ana, {});
    expect(asked.status).toBe(202);
    exportJob = asked.body.job_id;
    expect((await call("POST", "/me/export", ana, {})).body.job_id).toBe(exportJob);
    expect((await call("GET", `/me/jobs/${exportJob}`, ana)).body.status).toBe("queued");
    await drain();

    for (const other of [ben, boss, globex]) {
      const refused = await call("GET", `/me/jobs/${exportJob}`, other);
      expect([refused.status, refused.body.code]).toEqual([404, "job_not_found"]);
    }
    const done = await call("GET", `/me/jobs/${exportJob}`, ana);
    expect(validateJob(done.body)).toBe(true);
    expect(done.body.status).toBe("done");
    expect(done.cache).toBe("no-store");
    const hours =
      (Date.parse(done.body.download_expires_at as string) -
        Date.parse(done.body.finished_at as string)) /
      3_600_000;
    expect(Math.round(hours)).toBe(24);

    const files = unzip(await readFile(fileURLToPath(done.body.download_url as string)));
    expect(Object.keys(files).sort()).toEqual(FILES);
    for (const name of FILES.filter((n) => n !== "profile.json"))
      expect(files[name]?.length, name).toBeGreaterThan(5);
    const all = Object.values(files).join("");
    expect(all).toContain("ana said the invoices are late.");
    expect(all).toContain("anaword");
    // Ben was in the meeting and shared: none of it is Ana's to export.
    expect(all).not.toContain("ben said");
    expect(all).not.toContain("benword");
    expect(all).not.toContain(ben.user_id);
    expect(all).not.toContain("embedding");
    expect(JSON.parse(files["profile.json"] as string).email).toBe("ana@acme.test");
    // An admin's own export is only theirs, although they read every account.
    const own = (await call("POST", "/me/export", boss, {})).body.job_id;
    await drain();
    const theirs = (await call("GET", `/me/jobs/${own}`, boss)).body.download_url as string;
    const bossFiles = unzip(await readFile(fileURLToPath(theirs)));
    expect(JSON.parse(bossFiles["profile.json"] as string).email).toBe("boss@acme.test");
    expect(Object.values(bossFiles).join("")).not.toMatch(/ana|ben/);

    expect(mail[0]?.to).toBe("ana@acme.test");
    expect(mail[0]?.text).toContain(`\nhttps://app.ignis.test/?job=${exportJob}\n`);
    expect(mail[0]?.text).not.toMatch(/zip|exports\/|token/);
    expect(logs.join("")).not.toMatch(/invoices|@acme|\.zip/);
  });

  it("deletes only with a confirmation, and only a member of an admin's own company", async () => {
    const { ana, ben, boss, globex, storage, call, left } = h;
    for (const body of [undefined, {}, { confirm: "yes" }]) {
      const refused = await call("DELETE", "/me/data", ana, body);
      expect([refused.status, refused.body.code]).toEqual([422, "confirm_required"]);
    }
    const path = `/company/members/${ana.user_id}/delete-data`;
    expect((await call("POST", path, boss, {})).body.code).toBe("confirm_required");
    expect((await call("POST", path, ben, CONFIRM)).status).toBe(403);
    expect((await call("POST", path, globex, CONFIRM)).status).toBe(404);
    // Not even the database lets a member ask for another's, or an admin for an export.
    await expect(storage.forDataJobs(ben).requestDeletionOf(ana.user_id)).rejects.toThrow();
    expect(Object.keys(await left(ana)).length).toBeGreaterThan(10);
  });

  it("deletes everything of one person, keeps the account, and nothing comes back", async () => {
    const { ana, ben, boss, storage, dir, hers, queued, packs, call, drain, left } = h;
    // Ben was given a card about a sentence of Ana's.
    await storage.forUser(ben).saveIntervention({
      intervention_id: newUuid(),
      session_id: newUuid(),
      segment_id: hers.segment_id,
      kind: "listener_explain",
      signal: "idiom",
      target_user_id: ben.user_id,
      expression: "late",
      meaning: "atrasado",
      plain: null,
      tier: 2,
      latency_ms: 10,
      shown: true,
      dropped_reason: null,
      created_at: new Date().toISOString(),
      card: null,
    });
    const before = await left(ben);
    queued.push({ session_id: newUuid() } as Job);
    const asked = await call("POST", `/company/members/${ana.user_id}/delete-data`, boss, CONFIRM);
    expect(asked.status).toBe(202);
    const job = asked.body.job_id;
    // The admin follows the job they asked for; it holds no data. Ana does not see it.
    expect((await call("GET", `/me/jobs/${job}`, ana)).status).toBe(404);
    await drain();
    const done = (await call("GET", `/me/jobs/${job}`, boss)).body;
    expect([done.kind, done.status, done.download_url]).toEqual(["delete", "done", null]);

    expect(await left(ana)).toEqual({});
    const account = await storage.forCompany(ana).account();
    expect(account?.status).toBe("active");
    expect(packs).toContain(hers.session_id);
    expect(packs).toContain(queued[0]?.session_id as string);
    // The export made before went too, file and job.
    await expect(
      readFile(join(dir, "exports", ana.company_id, `${exportJob}.zip`)),
    ).rejects.toThrow();
    expect((await call("GET", `/me/jobs/${exportJob}`, ana)).status).toBe(404);
    // Ben keeps his own; only the card about her sentence went.
    expect(await left(ben)).toEqual({ ...before, interventions: (before.interventions ?? 0) - 1 });
    const audit = await storage.forAudit(boss).page({ action: "member.data_deleted" });
    expect(audit.items.map((e) => [e.target.id, e.actor.user_id])).toEqual([
      [ana.user_id, boss.user_id],
    ]);

    // What was queued or still being made when it happened writes nothing and asks no model.
    let asks = 0;
    const model = {
      report: async () => {
        asks++;
        return hers.report;
      },
    };
    const handle = slowPath({ storage, model, log: () => {} });
    const base = { scope: ana, session_id: hers.session_id };
    const again: Job[] = [
      { ...base, type: "sentence", sentence: hers.sentence },
      { ...base, type: "learning", proposals: [hers.proposal], heard: [] },
      {
        ...base,
        type: "stopped",
        mode: "meeting",
        native_language: "pt-BR",
        learning_language: "en",
        proposals: [hers.proposal],
        heard: [],
        quotes: true,
        sentences: [],
        words_needed: [],
      },
    ];
    for (const entry of again) await handle(entry, async () => {});
    const repo = storage.forUser(ana);
    await repo.saveSentence(hers.session_id, hers.sentence);
    expect(await repo.applyLearning(hers.session_id, [hers.proposal])).toEqual([]);
    expect((await repo.saveReport(hers.session_id, hers.report)).report_id).toBeNull();
    await repo.saveScene(hers.scene);
    expect(asks).toBe(0);
    expect(await left(ana)).toEqual({});
  });

  it("does the same for the person themselves, as often as asked", async () => {
    const { ben, boss, storage, call, drain, left, query, urlFor, database } = h;
    for (let n = 0; n < 2; n++) {
      const asked = await call("DELETE", "/me/data", ben, CONFIRM);
      expect(asked.status).toBe(202);
      await drain();
      expect((await call("GET", `/me/jobs/${asked.body.job_id}`, ben)).body.status).toBe("done");
      expect(await left(ben)).toEqual({});
    }
    const lines = await query(urlFor(database), "SELECT user_id FROM shared_lines");
    expect(lines.rows.filter((l) => l.user_id !== null)).toEqual([]);
    expect(
      (await storage.forAudit(boss).page({ action: "member.data_deleted" })).items.length,
    ).toBe(1);
  });

  it("drops an export's link and file after 24 hours, and the job after 7 days", async () => {
    const { ana, dir, workers, call, drain, query, urlFor, database } = h;
    const id = (await call("POST", "/me/export", ana, {})).body.job_id;
    await drain();
    const file = join(dir, "exports", ana.company_id, `${id}.zip`);
    expect((await readFile(file)).length).toBeGreaterThan(0);
    await query(
      urlFor(database),
      "UPDATE data_jobs SET download_expires_at = now() WHERE id = $1",
      [id],
    );
    expect((await call("GET", `/me/jobs/${id}`, ana)).body.download_url).toBeNull();
    await workers.sweep();
    await expect(readFile(file)).rejects.toThrow();
    await query(
      urlFor(database),
      "UPDATE data_jobs SET created_at = now() - interval '8 days' WHERE id = $1",
      [id],
    );
    expect((await call("GET", `/me/jobs/${id}`, ana)).status).toBe(404);
    await workers.sweep();
    const rows = await query(urlFor(database), "SELECT 1 FROM data_jobs WHERE id = $1", [id]);
    expect(rows.rowCount).toBe(0);
  });
});
