// Export expiry, closed guest exports, guest self-deletion, and deactivated-account jobs
// (D-066, D-080, D-092) against a real Postgres. Skipped without DATABASE_URL, except in CI.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Job as DataJob } from "@ignis/contracts";
import { signToken } from "../src/auth.ts";
import { createLog } from "../src/log.ts";
import { newUuid } from "../src/storage/index.ts";
import { dataJobs } from "../src/workers/datajobs.ts";
import {
  CONFIRM,
  createDataJobsHarness,
  type DataJobsHarness,
  datajobsEnabled,
  unzip,
} from "./datajobs-helpers.ts";
import { KEY } from "./helpers.ts";

describe.skipIf(!datajobsEnabled)("data job expiry, guests, and deactivated accounts", () => {
  let h: DataJobsHarness;

  beforeAll(async () => {
    h = await createDataJobsHarness("life");
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it("deletes a closed guest account's export file too, trying until it can (D-066)", async () => {
    const { ana, globex, dir, storage, workers, logs, call, drain, query, urlFor, database } = h;
    const email = "zed@globex.test";
    const { user_id } = await storage.forCompany(ana).addGuest({
      email,
      display_name: "zed",
      native_language: "pt-BR",
      learning_language: "en",
    });
    const zed = { company_id: ana.company_id, user_id };
    const id = (await call("POST", "/me/export", zed, {})).body.job_id;
    await drain();
    const file = join(dir, "exports", zed.company_id, `${id}.zip`);
    expect((await readFile(file)).length).toBeGreaterThan(0);

    // The company that owns the domain adds the person: the guest account closes.
    await storage.forCompany(globex).addMember({
      email,
      display_name: "zed",
      role: "member",
      native_language: "pt-BR",
      learning_language: "en",
    });
    const jobRows = await query(urlFor(database), "SELECT 1 FROM data_jobs WHERE id = $1", [id]);
    expect(jobRows.rowCount).toBe(0);
    const orphan = async () =>
      (await query(urlFor(database), "SELECT 1 FROM orphaned_exports WHERE job_id = $1", [id]))
        .rowCount;
    /** As if a minute and then `age` had gone by. */
    const later = (age = "1 minute") =>
      query(
        urlFor(database),
        `UPDATE orphaned_exports SET tried_at = tried_at - interval '2 minutes',
           orphaned_at = orphaned_at - $2::interval WHERE job_id = $1`,
        [id, age],
      );

    // The store fails: the file and what remembers it stay.
    const failing = dataJobs({
      storage,
      caches: { dropQueued: async () => [], removePack: async () => {} },
      objects: {
        put: async () => {},
        delete: async () => Promise.reject(new Error("down")),
        link: async () => "",
      },
      email: null,
      webUrl: "",
      log: createLog((line) => logs.push(line)),
    });
    await failing.sweep();
    expect((await readFile(file)).length).toBeGreaterThan(0);
    expect(await orphan()).toBe(1);

    await later();
    await workers.sweep();
    await expect(readFile(file)).rejects.toThrow();
    // Kept a while: an export that was running may still write its file.
    expect(await orphan()).toBe(1);
    await writeFile(file, "late");
    await later("1 hour");
    await workers.sweep();
    await expect(readFile(file)).rejects.toThrow();
    expect(await orphan()).toBe(0);
  });

  it("lets a guest export and delete their own data, and opens nothing else (D-080)", async () => {
    const { ana, storage, hers, call, drain, left } = h;
    const { user_id } = await storage.forCompany(ana).addGuest({
      email: "gil@outside.test",
      display_name: "gil",
      native_language: "pt-BR",
      learning_language: "en",
    });
    const gil = { company_id: ana.company_id, user_id };
    await storage.forVoice(gil).consent("v1");
    await storage.forUser(gil).saveSentence(newUuid(), {
      ...hers.sentence,
      segment_id: newUuid(),
      user_id,
      text: "gil said hello.",
      meeting_id: null,
    });

    const asked = await call("POST", "/me/export", gil, {});
    expect(asked.status).toBe(202);
    await drain();
    const done = (await call("GET", `/me/jobs/${asked.body.job_id}`, gil)).body;
    expect(done.status).toBe("done");
    const files = unzip(await readFile(fileURLToPath(done.download_url as string)));
    expect(files["my_lines.json"]).toContain("gil said hello.");
    expect(files["consents.json"]).toContain("v1");
    expect(Object.values(files).join("")).not.toMatch(/invoices|anaword|benword/);

    const refused: [string, string, unknown?][] = [
      ["GET", "/me/words"],
      ["GET", "/me/reports"],
      ["GET", "/me/meetings"],
      ["GET", "/me/consents/shared_transcript"],
      ["PUT", "/me/consents/shared_transcript", { granted: true, text_version: "v" }],
      ["POST", `/company/members/${ana.user_id}/delete-data`, CONFIRM],
    ];
    for (const [method, path, body] of refused) {
      const status = (await call(method, path, gil, body)).status;
      expect(status, path).toBe(401);
    }
    await expect(storage.forDataJobs(gil).requestDeletionOf(ana.user_id)).rejects.toThrow();
    expect((await call("GET", `/me/jobs/${asked.body.job_id}`, ana)).status).toBe(404);

    const gone = await call("DELETE", "/me/data", gil, CONFIRM);
    expect(gone.status).toBe(202);
    await drain();
    expect((await call("GET", `/me/jobs/${gone.body.job_id}`, gil)).body.status).toBe("done");
    expect(await left(gil)).toEqual({});
  });

  it("lets a deactivated person delete from their data link, and export nothing (D-092)", async () => {
    const {
      boss,
      gateway,
      storage,
      mail,
      workers,
      meeting_id,
      person,
      fill,
      call,
      drain,
      left,
      query,
      urlFor,
      database,
    } = h;
    const lia = await person("lia");
    await fill(lia, "lia", meeting_id);
    const auth = signToken({ ...lia, role: "member" }, KEY, "sa-east-1", "dev", 600, "data");
    const as = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(`${gateway.base}/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${auth}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      return { status: response.status, body: (text ? JSON.parse(text) : null) as DataJob };
    };
    const repo = storage.forDataJobs(lia);
    const stored = async (id: string) =>
      (
        await query(
          urlFor(database),
          "SELECT status, download_expires_at > now() AS open, swept FROM data_jobs WHERE id = $1",
          [id],
        )
      ).rows[0];

    // One finished and one still waiting when the account closes.
    const finished = await repo.request("export");
    await drain();
    const url = (await call("GET", `/me/jobs/${finished}`, lia)).body.download_url as string;
    const file = fileURLToPath(url);
    expect((await readFile(file)).length).toBeGreaterThan(0);
    const waiting = await repo.request("export");
    const mails = mail.length;
    await storage.forCompany(boss).updateMember(lia.user_id, { status: "deactivated" });

    expect((await as("POST", "/me/export", {})).status).toBe(401);
    await expect(repo.request("export")).rejects.toThrow();
    for (const id of [finished, waiting]) {
      expect((await as("GET", `/me/jobs/${id}`)).status).toBe(404);
      expect(await repo.job(id)).toBeNull();
    }
    expect(await stored(waiting)).toMatchObject({ status: "failed" });
    expect((await stored(finished)).open).toBe(false);
    await drain();
    await workers.sweep();
    expect((await stored(finished)).swept).toBe(true);
    await expect(readFile(file)).rejects.toThrow();
    await expect(readFile(file.replace(finished, waiting))).rejects.toThrow();
    expect(mail.length).toBe(mails);

    const gone = await as("DELETE", "/me/data", CONFIRM);
    expect(gone.status).toBe(202);
    const { job_id } = gone.body;
    expect((await as("GET", `/me/jobs/${job_id}`)).body.status).toBe("queued");
    await drain();
    const done = (await as("GET", `/me/jobs/${job_id}`)).body;
    expect(done).toMatchObject({ kind: "delete", status: "done", download_url: null });
    expect(await left(lia)).toEqual({});
    expect(mail.length).toBe(mails);
  });

  it("neither delivers nor announces an export running when the account closes (D-092)", async () => {
    const { boss, storage, person, query, urlFor, database } = h;
    const rui = await person("rui");
    const repo = storage.forDataJobs(rui);
    const id = await repo.request("export");
    expect(await storage.dataJobs.claim()).toMatchObject({ job_id: id });
    await storage.forCompany(boss).updateMember(rui.user_id, { status: "deactivated" });
    // As the worker that had already read the files would.
    await repo.finish(id, "done");
    const row = await query(
      urlFor(database),
      "SELECT status, download_expires_at FROM data_jobs WHERE id = $1",
      [id],
    );
    expect(row.rows[0]).toEqual({ status: "failed", download_expires_at: null });
    // Not revived by reactivation.
    await storage.forCompany(boss).updateMember(rui.user_id, { status: "active" });
    expect((await repo.job(id))?.status).toBe("failed");
  });

  it("sends nothing for a deactivated person's export, however it was queued (D-092)", async () => {
    const { boss, storage, mail, person, drain, query, urlFor, database } = h;
    const eva = await person("eva");
    const id = await storage.forDataJobs(eva).request("export");
    await storage.forCompany(boss).updateMember(eva.user_id, { status: "deactivated" });
    // Past the trigger: the worker itself refuses.
    await query(urlFor(database), "UPDATE data_jobs SET status = 'queued' WHERE id = $1", [id]);
    const mails = mail.length;
    await drain();
    const row = await query(urlFor(database), "SELECT status FROM data_jobs WHERE id = $1", [id]);
    expect(row.rows[0].status).toBe("failed");
    expect(mail.length).toBe(mails);
  });
});
