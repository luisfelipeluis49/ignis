// Export and deletion jobs (AGENTS.md F16, D-073, D-078), taken from the database one at a time.
// Every step is safe to run again. Nothing here logs content, a link or an address: ids, counts
// and codes only.
import { dataExportEmail, type EmailPort } from "../integrations/email.ts";
import { exportKey, type ObjectStore } from "../integrations/objects.ts";
import { errorCode, type Log } from "../log.ts";
import type { Scope } from "../storage/db.ts";
import type { Storage } from "../storage/index.ts";
import { zip } from "./zip.ts";

/** What of a person lives outside Postgres (9.1). */
export interface Caches {
  /**
   * Deletes the person's entries still queued for the slow path, and returns the sessions they
   * were of.
   */
  dropQueued(scope: Scope): Promise<string[]>;
  removePack(company_id: string, session_id: string): Promise<void>;
}

export interface DataJobDeps {
  storage: Storage;
  caches: Caches;
  /** Null: exports fail. */
  objects: ObjectStore | null;
  /** Null: no notice. */
  email: EmailPort | null;
  /** The web app's address, for the notice. */
  webUrl: string;
  log: Log;
}

export function dataJobs({ storage, caches, objects, email, webUrl, log }: DataJobDeps) {
  async function exported(scope: Scope, job_id: string): Promise<void> {
    if (!objects) throw Object.assign(new Error("no store"), { code: "no_export_store" });
    const repo = storage.forDataJobs(scope);
    const owner = () => storage.forCompany(scope).account();
    // D-092: nothing is made for a person since deactivated.
    if ((await owner())?.status !== "active") return repo.finish(job_id, "failed");
    const files = await repo.exportFiles();
    const text = Object.entries(files).map(
      ([name, content]) => [name, `${JSON.stringify(content, null, 2)}\n`] as const,
    );
    await objects.put(exportKey(scope.company_id, job_id), zip(Object.fromEntries(text)));
    await repo.finish(job_id, "done");
    // The notice carries no link to the file (a presigned one would be anybody's who reads it).
    try {
      // Read again: deactivated while it ran, they get no notice (D-092).
      const account = await owner();
      if (email && account?.status === "active" && account.email)
        await email.send(dataExportEmail(account.email, account.native_language, webUrl, job_id));
    } catch (error) {
      log("export_notice_failed", { company_id: scope.company_id, code: errorCode(error) });
    }
  }

  async function deleted(scope: Scope, job_id: string): Promise<void> {
    const repo = storage.forDataJobs(scope);
    const queued = await caches.dropQueued(scope);
    const gone = await repo.erase(job_id, queued);
    // Whatever arrived meanwhile writes nothing (0018), but still carries words.
    await caches.dropQueued(scope);
    for (const session of gone.sessions) await caches.removePack(scope.company_id, session);
    if (gone.exports.length) {
      if (!objects) throw Object.assign(new Error("no store"), { code: "no_export_store" });
      for (const id of gone.exports) await objects.delete(exportKey(scope.company_id, id));
      await repo.dropExports(gone.exports);
    }
    await repo.finish(job_id, "done");
  }

  /** Files left by a closed account (D-066). One that fails is tried again a minute later. */
  async function orphans(): Promise<void> {
    if (!objects) return;
    for (const { company_id, job_id } of await storage.dataJobs.orphanedExports()) {
      try {
        await objects.delete(exportKey(company_id, job_id));
        await storage.dataJobs.orphanDeleted(job_id);
      } catch (error) {
        log("data_job_failed", { company_id, code: errorCode(error) });
      }
    }
  }

  return {
    /** Takes one job and does it. False when none is waiting. */
    async runNext(): Promise<boolean> {
      const job = await storage.dataJobs.claim();
      if (!job) return false;
      const { company_id, user_id, job_id, kind } = job;
      const scope = { company_id, user_id };
      try {
        await (kind === "export" ? exported(scope, job_id) : deleted(scope, job_id));
        log("data_job_done", { company_id, count: 1 });
      } catch (error) {
        log("data_job_failed", { company_id, code: errorCode(error) });
        // Tried again later, five times in all.
        await storage.forDataJobs(scope).finish(job_id, "queued");
      }
      return true;
    },

    /** Deletes export files past their 24 hours or without a job, and jobs past their 7 days. */
    async sweep(): Promise<void> {
      await orphans();
      for (const { company_id, job_id } of objects ? await storage.dataJobs.staleExports() : []) {
        await objects?.delete(exportKey(company_id, job_id));
        await storage.dataJobs.swept(job_id);
      }
      await storage.dataJobs.purge();
    },
  };
}
